using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed partial class Catalog
{
    private sealed record FavoriteSyncState(FavoriteSyncRun Run, string[] ObservedIds, string[] BodyIds);
    private const string FavoriteSyncSchema = """
        CREATE TABLE IF NOT EXISTS favorite_sync_runs(id TEXT PRIMARY KEY,scope TEXT NOT NULL,
          payload TEXT NOT NULL,created_at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS favorite_sync_scope ON favorite_sync_runs(scope,created_at);
        CREATE TABLE IF NOT EXISTS favorite_sync_batches(run_id TEXT NOT NULL REFERENCES favorite_sync_runs(id),
          batch_id INTEGER NOT NULL,payload_hash TEXT NOT NULL,ids TEXT NOT NULL,PRIMARY KEY(run_id,batch_id));
        """;

    public object FavoriteSync(FavoriteSyncRequest request)
    {
        if (request.Operation is not ("begin" or "batch" or "finish" or "status" or "list") ||
            (request.Enqueue && request.Operation != "batch") ||
            string.IsNullOrWhiteSpace(request.VaultRoot) || !Path.IsPathFullyQualified(request.VaultRoot) ||
            request.Limit is < 1 or > FavoriteSyncRules.MaxItems)
            throw new ContractException("invalid_argument");
        string accountId = FavoriteSyncRules.Identity(request.AccountId), account = "小红书:" + accountId;
        string vault = Path.GetFullPath(request.VaultRoot).TrimEnd(Path.DirectorySeparatorChar);
        if (!Directory.Exists(vault)) throw new ContractException("source_unavailable");
        TextFiles.Guard(vault, Path.Combine(vault, "favorite-sync-check"));
        string scope = FavoriteHash(vault.ToUpperInvariant() + "\n" + account);
        if (request.Operation is "begin" or "list")
        {
            if (request.RunId != null || request.BatchId != null || request.Rows != null || request.Reason != null)
                throw new ContractException("invalid_argument");
        }
        else if (!Guid.TryParseExact(request.RunId, "D", out _) ||
            (request.Operation != "batch" && (request.BatchId != null || request.Rows != null)) ||
            (request.Operation != "finish" && request.Reason != null))
            throw new ContractException("invalid_argument");
        if (request.Operation == "finish") _ = FavoriteSyncRules.FinishState(request.Reason);
        FavoriteRow[]? rows = request.Operation == "batch" ? FavoriteSyncRules.Normalize(request.Rows) : null;
        if (request.CaptionIssue != null &&
            (rows is not { Length: 1 } || rows[0].Body.Length != 0 ||
             request.CaptionIssue is not ("body_unavailable" or "body_too_large" or "detail_timeout" or "detail_unavailable")))
            throw new ContractException("invalid_argument");
        if (request.Operation == "batch" && request.BatchId is not (>= 1 and <= FavoriteSyncRules.MaxBatches))
            throw new ContractException("favorite_sync_batch_limit");

        using var writer = new FileStream(Path.Combine(Root, "writer.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        using var c = Open();
        if (Scalar(c, null, "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('favorite_cards','favorite_previews','favorite_evidence','favorite_sync_runs','favorite_sync_batches')") != "5")
        {
            if (request.Operation == "list" && Scalar(c, null, "SELECT name FROM sqlite_master WHERE name='favorite_sync_runs'") == null)
                return new { runs = Array.Empty<FavoriteSyncRun>(), account };
            if (request.Operation == "status" && Scalar(c, null, "SELECT name FROM sqlite_master WHERE name='favorite_sync_runs'") == null)
                throw new ContractException("favorite_sync_not_found");
            new CatalogBackup(Root).Create();
            using var migration = c.BeginTransaction();
            Run(c, migration, FavoriteSchema);
            Run(c, migration, FavoriteSyncSchema);
            migration.Commit();
        }
        using var tx = c.BeginTransaction();
        if (request.Operation == "list")
        {
            using var command = Command(c, tx, "SELECT payload FROM favorite_sync_runs WHERE scope=$scope ORDER BY created_at DESC,rowid DESC LIMIT 20");
            command.Parameters.AddWithValue("$scope", scope);
            using var reader = command.ExecuteReader();
            var runs = new List<FavoriteSyncRun>();
            while (reader.Read()) runs.Add(Wire.Parse<FavoriteSyncState>(reader.GetString(0)).Run);
            return new { runs, account };
        }
        var now = DateTimeOffset.UtcNow;
        if (request.Operation == "begin")
        {
            int history = int.Parse(Scalar(c, tx, "SELECT COUNT(*) FROM favorite_sync_runs WHERE scope=$scope", ("$scope", scope))!);
            if (history == 0 && FavoriteCards(c, tx, scope).Count > 0)
                throw new ContractException("favorite_sync_scope_conflict");
            if (history >= FavoriteSyncRules.MaxRuns) throw new ContractException("favorite_sync_history_limit");
            var run = new FavoriteSyncRun(Guid.NewGuid().ToString(), accountId, account, "running", request.Limit,
                0, 0, 0, 0, now.ToString("O"), now.ToString("O"), now.AddMinutes(30).ToString("O"));
            var created = new FavoriteSyncState(run, [], []);
            Run(c, tx, "INSERT INTO favorite_sync_runs VALUES($id,$scope,$payload,$at)",
                ("$id", run.RunId), ("$scope", scope), ("$payload", Wire.Serialize(created)), ("$at", now.ToUnixTimeSeconds()));
            tx.Commit();
            return new { run, cards = Array.Empty<FavoriteCard>(), account };
        }
        string json = Scalar(c, tx, "SELECT payload FROM favorite_sync_runs WHERE id=$id AND scope=$scope",
            ("$id", request.RunId!), ("$scope", scope)) ?? throw new ContractException("favorite_sync_not_found");
        var state = Wire.Parse<FavoriteSyncState>(json);
        if (request.Operation == "status") return new { run = state.Run, cards = Array.Empty<FavoriteCard>(), account };
        if (request.Operation == "finish")
        {
            if (state.Run.State != "running" && state.Run.Reason != request.Reason)
                throw new ContractException("favorite_sync_finished");
            if (state.Run.State == "running")
            {
                state = state with { Run = state.Run with { State = FavoriteSyncRules.FinishState(request.Reason), Reason = request.Reason, UpdatedAt = now.ToString("O") } };
                SaveFavoriteSyncRun(c, tx, state);
            }
            tx.Commit();
            return new { run = state.Run, cards = Array.Empty<FavoriteCard>(), account };
        }
        string digest = FavoriteHash(request.CaptionIssue == null
            ? Wire.Serialize(rows!)
            : Wire.Serialize(new { rows, request.CaptionIssue }));
        if (request.Enqueue) digest = FavoriteHash("enqueue:" + digest);
        string? replayHash = Scalar(c, tx, "SELECT payload_hash FROM favorite_sync_batches WHERE run_id=$run AND batch_id=$batch",
            ("$run", request.RunId!), ("$batch", request.BatchId!.Value));
        if (replayHash != null)
        {
            if (replayHash != digest) throw new ContractException("favorite_sync_batch_conflict");
            var ids = rows!.Select(x => x.Id).ToHashSet(StringComparer.Ordinal);
            // 重试只取回当前卡片状态，不回退较新版本、不重复计数或复活撤销来源。
            var replayCards = FavoriteCards(c, tx, scope).Where(x => ids.Contains(x.Id)).ToArray();
            if (request.Enqueue)
            {
                // Replaying a receipt cannot recreate an entry that the user removed in the meantime.
                var existing = replayCards.Where(card => !card.Withdrawn).Select(card => FindFavoriteEntry(c,tx,card.SourceId)).OfType<CollectionEntry>();
                return new { run = state.Run, cards = replayCards, account, entries=existing.ToArray() };
            }
            return new { run = state.Run, cards = replayCards, account };
        }
        if (state.Run.State != "running") throw new ContractException("favorite_sync_finished");
        if (now >= DateTimeOffset.Parse(state.Run.ExpiresAt)) throw new ContractException("favorite_sync_expired");
        if (request.BatchId != state.Run.LastBatchId + 1) throw new ContractException("favorite_sync_batch_order");
        var observedIds = state.ObservedIds.Concat(rows!.Select(x => x.Id)).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        if (observedIds.Length > state.Run.Limit) throw new ContractException("favorite_sync_range_limit");
        var bodyIds = state.BodyIds.Concat(rows!.Where(x => x.Body.Length > 0).Select(x => x.Id)).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        var current = FavoriteCards(c, tx, scope);
        var proposed = new List<FavoriteCard>();
        foreach (var group in rows!.GroupBy(x => x.Id))
        {
            var row = group.First();
            var prior = current.SingleOrDefault(x => x.Id == row.Id);
            if (prior?.Withdrawn == true) throw new ContractException("source_withdrawn");
            var card = ProposeFavoriteCard(row, group.Select(x => x.Album), prior, scope, preserveBody: true);
            if (prior?.Pending == true && prior.CardVersion != card.CardVersion && !(card.Body.Length > 0 && CanReplaceUnwrittenTitle(c,tx,vault,prior))) throw new ContractException("favorite_changed");
            proposed.Add(card);
        }
        ValidateFavoriteCapacity(current, proposed);
        var cards = PersistFavoriteCards(c, tx, scope, proposed, "browser_visible_text");
        Run(c, tx, "INSERT INTO favorite_sync_batches VALUES($run,$batch,$hash,$ids)",
            ("$run", request.RunId!), ("$batch", request.BatchId!.Value), ("$hash", digest), ("$ids", Wire.Serialize(rows!.Select(x => x.Id).Distinct().ToArray())));
        var issues = (state.Run.CaptionIssues ?? []).Where(issue => !bodyIds.Contains(issue.Id)).ToDictionary(issue => issue.Id);
        if (request.CaptionIssue is string issue && !bodyIds.Contains(rows![0].Id))
            issues[rows[0].Id] = new FavoriteCaptionIssue(rows[0].Id, rows[0].Title, issue);
        state = state with { ObservedIds = observedIds, BodyIds = bodyIds, Run = state.Run with {
            ObservedCount = observedIds.Length, BodyCount = bodyIds.Length, TitleCount = observedIds.Length - bodyIds.Length,
            LastBatchId = request.BatchId.Value, UpdatedAt = now.ToString("O"), CaptionIssues = issues.Values.ToArray() } };
        SaveFavoriteSyncRun(c, tx, state);
        var entries = UpdateFavoriteEntries(c,tx,cards,account,request.Enqueue);
        tx.Commit();
        return request.Enqueue ? new { run=state.Run, cards, account, entries } : new { run=state.Run, cards, account };
    }

    private static void SaveFavoriteSyncRun(SqliteConnection c, SqliteTransaction tx, FavoriteSyncState state) =>
        Run(c, tx, "UPDATE favorite_sync_runs SET payload=$payload WHERE id=$id", ("$payload", Wire.Serialize(state)), ("$id", state.Run.RunId));
}
