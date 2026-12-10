using System.Security.Cryptography;
using System.Text;
using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed partial class Catalog
{
    private sealed record FavoriteCard(string Id, string Title, string Url, string Body, string[] Albums,
        string Category, string NotePath, string CardVersion, string? PreviousVersion, bool Pending,
        string Coverage, string SourceId, string RevisionId, bool Withdrawn = false);
    private sealed record FavoritePreview(string Path, string Hash, string Baseline, string[] Ids);
    private const string FavoriteSchema = """
        CREATE TABLE IF NOT EXISTS favorite_cards(scope TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
          PRIMARY KEY(scope,id));
        CREATE TABLE IF NOT EXISTS favorite_previews(token TEXT PRIMARY KEY, scope TEXT NOT NULL,
          payload TEXT NOT NULL, created_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS favorite_evidence(revision_id TEXT PRIMARY KEY REFERENCES revisions(id),
          text_kind TEXT NOT NULL, coverage TEXT NOT NULL);
        """;
    private const string FavoriteSelectHit = """
        SELECT s.id,s.title,s.uri,r.id,r.version_id,r.artifact_id,r.captured_at,r.text_hash,
          ch.id,ch.text,ch.start_char,ch.end_char,ch.line_start,ch.line_end,s.revision_id,e.text_kind,e.coverage
        FROM sources s JOIN revisions r ON r.source_id=s.id JOIN chunks ch ON ch.revision_id=r.id
        LEFT JOIN favorite_evidence e ON e.revision_id=r.id
        """;
    private static string FavoriteHash(string value) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
    private static List<FavoriteCard> FavoriteCards(SqliteConnection c, SqliteTransaction? tx, string scope)
    {
        using var command = Command(c, tx, "SELECT f.payload,COALESCE(s.withdrawn,0) FROM favorite_cards f LEFT JOIN sources s ON s.id=json_extract(f.payload,'$.source_id') WHERE f.scope=$scope ORDER BY f.id");
        command.Parameters.AddWithValue("$scope",scope);
        using var reader = command.ExecuteReader();
        var cards = new List<FavoriteCard>();
        while(reader.Read()) cards.Add(Wire.Parse<FavoriteCard>(reader.GetString(0)) with {Withdrawn=reader.GetInt32(1)==1});
        return cards;
    }
    private static string FavoriteBaseline(SqliteConnection c, SqliteTransaction tx, string scope) =>
        FavoriteHash(Wire.Serialize(FavoriteCards(c,tx,scope)) + ":" + Meta(c,"policy_epoch",tx));

    public object Favorites(FavoriteRequest request)
    {
        if (request.Operation is not ("preview" or "commit" or "list" or "ack" or "check" or "get" or "enqueue") ||
            (request.Enqueue && request.Operation != "commit") ||
            string.IsNullOrWhiteSpace(request.VaultRoot) || !Path.IsPathFullyQualified(request.VaultRoot) ||
            string.IsNullOrWhiteSpace(request.Account) || request.Account.Length > 80 || request.Account.Any(char.IsControl))
            throw new ContractException("invalid_argument");
        string vault = Path.GetFullPath(request.VaultRoot).TrimEnd(Path.DirectorySeparatorChar);
        if(!Directory.Exists(vault)) throw new ContractException("source_unavailable");
        TextFiles.Guard(vault,Path.Combine(vault,"favorite-check"));
        string scope = FavoriteHash(vault.ToUpperInvariant() + "\n" + request.Account.Trim());
        using var writer = new FileStream(Path.Combine(Root,"writer.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
        using var c = Open();
        if(Scalar(c,null,"SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('favorite_cards','favorite_previews','favorite_evidence')")!="3")
        {
            if(request.Operation=="list" && Scalar(c,null,"SELECT name FROM sqlite_master WHERE name='favorite_cards'")==null) return new { cards=Array.Empty<FavoriteCard>() };
            new CatalogBackup(Root).Create();
            using var migration = c.BeginTransaction();
            Run(c,migration,FavoriteSchema);
            migration.Commit();
        }
        using var tx = c.BeginTransaction();
        if (request.Operation is "preview" or "commit" &&
            Scalar(c,tx,"SELECT name FROM sqlite_master WHERE name='favorite_sync_runs'") != null &&
            Scalar(c,tx,"SELECT id FROM favorite_sync_runs WHERE scope=$scope LIMIT 1",("$scope",scope)) != null)
            throw new ContractException("favorite_sync_scope_reserved");
        if(request.Operation is "ack" or "check" or "get" or "enqueue")
        {
            string json = Scalar(c,tx,"SELECT payload FROM favorite_cards WHERE scope=$scope AND id=$id",
                ("$scope",scope),("$id",request.Id??"")) ?? throw new ContractException("favorite_changed");
            var card = Wire.Parse<FavoriteCard>(json);
            if(card.CardVersion!=request.CardVersion) throw new ContractException("favorite_changed");
            // Publication ACK is local bookkeeping, never permission to revive a withdrawn source.
            if(Scalar(c,tx,"SELECT withdrawn FROM sources WHERE id=$id",("$id",card.SourceId))=="1")
                throw new ContractException("source_withdrawn");
            if(request.Operation=="check") return new {ready=true};
            if(request.Operation=="get") return new {card};
            if(request.Operation=="enqueue")
            {
                var entry = EnqueueFavorite(c, tx, card, request.Account.Trim(), FindFavoriteEntry(c,tx,card.SourceId));
                tx.Commit();
                return new {entry};
            }
            SaveFavoriteCard(c,tx,scope,card with {PreviousVersion=card.CardVersion,Pending=false});
            tx.Commit();return new {acknowledged=true};
        }
        var current = FavoriteCards(c,tx,scope);
        if(request.Operation=="list") return new { cards=current };
        FavoritePreview? preview=null;
        string file;
        if(request.Operation=="commit")
        {
            string value=Scalar(c,tx,"SELECT payload FROM favorite_previews WHERE token=$token AND scope=$scope AND created_at>$since",
                ("$token",request.Token??""),("$scope",scope),("$since",DateTimeOffset.UtcNow.AddMinutes(-30).ToUnixTimeSeconds()))??throw new ContractException("favorite_preview_expired");
            preview=Wire.Parse<FavoritePreview>(value);
            file=preview.Path;
            if(request.Path!=null&&!string.Equals(Path.GetFullPath(request.Path),file,StringComparison.OrdinalIgnoreCase))throw new ContractException("changed_since_preview");
            if(FavoriteBaseline(c,tx,scope)!=preview.Baseline)throw new ContractException("favorite_changed");
        }
        else file=Path.GetFullPath(request.Path??throw new ContractException("invalid_argument"));
        var sheet=FavoriteSheet.Read(file);
        if(preview!=null&&sheet.Hash!=preview.Hash)throw new ContractException("changed_since_preview");
        var errors=new List<string>(sheet.Errors);
        var proposed=new List<FavoriteCard>();
        var actions=new List<object>();
        foreach(var group in sheet.Rows.GroupBy(x=>x.Id))
        {
            var row=group.First();var prior=current.SingleOrDefault(x=>x.Id==row.Id);
            var card=ProposeFavoriteCard(row,group.Select(x=>x.Album),prior,scope);
            string body=card.Body, coverage=card.Coverage, version=card.CardVersion;
            if(prior!=null&&Scalar(c,tx,"SELECT withdrawn FROM sources WHERE id=$id",("$id",prior.SourceId))=="1") errors.Add($"{row.Title} 的检索已撤销，不能通过再次导入恢复。");
            if(prior?.Pending==true&&prior.CardVersion!=version&&!(card.Body.Length>0 && CanReplaceUnwrittenTitle(c,tx,vault,prior))) errors.Add($"{row.Title} 上一次写卡尚未完成，请先在平台收藏中继续写入。");
            proposed.Add(card);
            actions.Add(new {id=row.Id,title=row.Title,body=card.Body,albums=card.Albums,category=card.Category,note_path=card.NotePath,action=prior==null?"新增":prior.CardVersion==version?"已存在":body!=prior.Body?"补充或更新文字":"更新资料",coverage});
        }
        if(Encoding.UTF8.GetByteCount(Wire.Serialize(current.Where(x=>proposed.All(y=>y.Id!=x.Id)).Concat(proposed)))>12*1024*1024) errors.Add("此账号收藏内容超过 12 MiB，请拆分到明确的账号范围或缩小本次内容。");
        if(current.Count+proposed.Count(x=>current.All(y=>y.Id!=x.Id))>5000) errors.Add("此账号已达到 5000 条本地收藏上限，请缩小范围。");
        if(request.Operation=="preview")
        {
            string? token=null;
            if(errors.Count==0)
            {
                token=Guid.NewGuid().ToString("N");
                var plan=new FavoritePreview(file,sheet.Hash,FavoriteBaseline(c,tx,scope),proposed.Select(x=>x.Id).ToArray());
                Run(c,tx,"DELETE FROM favorite_previews WHERE scope=$scope",("$scope",scope));
                Run(c,tx,"INSERT INTO favorite_previews VALUES($token,$scope,$payload,$at)",("$token",token),("$scope",scope),("$payload",Wire.Serialize(plan)),("$at",DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
            }
            tx.Commit();return new {token,rows=actions,duplicates=sheet.Duplicates,errors};
        }
        if(errors.Count>0)throw new ContractException("favorite_conflict");
        var output=PersistFavoriteCards(c,tx,scope,proposed,"imported_native_text");
        Run(c,tx,"DELETE FROM favorite_previews WHERE scope=$scope",("$scope",scope));
        var entries = UpdateFavoriteEntries(c,tx,output,request.Account.Trim(),request.Enqueue);
        tx.Commit(); return request.Enqueue ? new {cards=output,entries} : new {cards=output};
    }

    // A title that is already visible in the inbox can acquire its first body before a file is projected.
    // A file actually on disk (including a write interrupted before ACK) keeps the old merge/version guard.
    private static bool CanReplaceUnwrittenTitle(SqliteConnection c, SqliteTransaction tx, string vault, FavoriteCard prior)
    {
        if (prior.Body.Length != 0 || prior.PreviousVersion != null || FindFavoriteEntry(c,tx,prior.SourceId) is not { } entry)
            return false;
        if (entry.Input.Favorite?.CardVersion != prior.CardVersion || CollectionQueueStore.IsActive(c,tx,entry.Id)) return false;
        string path = CatalogRules.NoteFile(vault,prior.NotePath);
        return !File.Exists(path) && !Directory.Exists(path);
    }

    private static CollectionEntry? FindFavoriteEntry(SqliteConnection c, SqliteTransaction tx, string sourceId)
    {
        if (Scalar(c,tx,"SELECT name FROM sqlite_master WHERE type='table' AND name='collection_items'") is null) return null;
        using var command = Command(c,tx,"SELECT id,payload,created_at,revision,state,note_paths FROM collection_items WHERE identity_key=$key");
        command.Parameters.AddWithValue("$key", "favorite:" + sourceId);
        using var row = command.ExecuteReader();
        return row.Read() ? new CollectionEntry(row.GetString(0), Wire.Parse<CollectionInput>(row.GetString(1)),
            row.GetString(2), row.GetInt64(3), row.GetString(4), Wire.Parse<string[]>(row.GetString(5))) : null;
    }

    private static CollectionEntry[] UpdateFavoriteEntries(SqliteConnection c, SqliteTransaction tx, IEnumerable<FavoriteCard> cards, string account, bool enqueue)
    {
        var entries = new List<CollectionEntry>();
        foreach (var card in cards)
        {
            var prior = FindFavoriteEntry(c,tx,card.SourceId);
            if (enqueue || prior is not null) entries.Add(EnqueueFavorite(c,tx,card,account,prior));
        }
        return entries.ToArray();
    }

    private static CollectionEntry EnqueueFavorite(SqliteConnection c, SqliteTransaction tx, FavoriteCard card, string account, CollectionEntry? prior)
    {
        var reference = new CollectionFavorite(account, card.Id, card.CardVersion, card.SourceId, card.RevisionId, card.NotePath, card.Body.Length > 0);
        var input = new CollectionInput(Wire.Slice(card.Title,150), card.Url, Kind:"favorite",
            Category: string.IsNullOrEmpty(card.Category) ? "待整理" : card.Category, Favorite:reference, CategoryOverride:prior?.Input.CategoryOverride);
        if (prior is not null)
        {
            if (prior.Input == input) return prior;
            if (CollectionQueueStore.IsActive(c,tx,prior.Id)) throw new ContractException("collection_changed");
            var changed = prior with { Input=input, Revision=prior.Revision+1, State="collected" };
            Run(c,tx,"UPDATE collection_items SET payload=$payload,revision=$revision,state='collected' WHERE id=$id",
                ("$payload",Wire.Serialize(input)),("$revision",changed.Revision),("$id",changed.Id));
            return changed;
        }
        Run(c,tx,CollectionStore.Schema);
        if (int.Parse(Scalar(c,tx,"SELECT COUNT(*) FROM collection_items")!) >= CollectionRules.MaxEntries)
            throw new ContractException("collection_limit");
        var entry = new CollectionEntry(Guid.NewGuid().ToString(),input,DateTimeOffset.UtcNow.ToString("O"),1,"collected",[]);
        Run(c,tx,"INSERT INTO collection_items VALUES($id,$key,$payload,$at,1,'collected','[]')",
            ("$id",entry.Id),("$key","favorite:"+card.SourceId),("$payload",Wire.Serialize(input)),("$at",entry.CreatedAt));
        return entry;
    }

    private static FavoriteCard ProposeFavoriteCard(FavoriteRow row, IEnumerable<string> incomingAlbums,
        FavoriteCard? prior, string scope, bool preserveBody = false)
    {
        string body = row.Body.Length > 0 ? row.Body : prior?.Body ?? "";
        // 在线观察可能只有列表摘要；只有确实扩展旧文时才替换已有配文。
        if (preserveBody && prior?.Body.Length > 0 && !body.Contains(prior.Body, StringComparison.Ordinal)) body = prior.Body;
        string category = row.Category.Length > 0 ? row.Category : prior?.Category ?? "";
        string[] albums = (prior?.Albums ?? []).Concat(incomingAlbums.Where(x => x.Length > 0)).Distinct().Order(StringComparer.Ordinal).ToArray();
        string coverage = body.Length > 0 ? "native_text_partial" : "title_only";
        string version = FavoriteHash(Wire.Serialize(new {row.Id,row.Title,row.Url,body,category,albums}));
        return new FavoriteCard(row.Id,row.Title,row.Url,body,albums,category,
            prior?.NotePath ?? $"MensLink/收藏/小红书/{scope}/xhs-{row.Id}.md",version,prior?.PreviousVersion,
            prior == null || prior.CardVersion != version || prior.Pending,coverage,prior?.SourceId ?? "",prior?.RevisionId ?? "");
    }

    private static void ValidateFavoriteCapacity(List<FavoriteCard> current, List<FavoriteCard> proposed)
    {
        var merged = current.Where(x => proposed.All(y => y.Id != x.Id)).Concat(proposed).ToArray();
        if (merged.Length > 5000 || Encoding.UTF8.GetByteCount(Wire.Serialize(merged)) > 12 * 1024 * 1024)
            throw new ContractException("favorite_sync_storage_limit");
    }

    private static List<FavoriteCard> PersistFavoriteCards(SqliteConnection c, SqliteTransaction tx, string scope,
        IEnumerable<FavoriteCard> proposed, string bodyKind)
    {
        var output = new List<FavoriteCard>();
        foreach (var card in proposed)
        {
            string text = card.Title + (card.Body.Length == 0 ? "" : "\n\n" + card.Body), digest = FavoriteHash(text);
            var saved = SaveSnapshot(c,tx,new TextSnapshot(text,digest,digest),
                $"menslink-favorite:xiaohongshu/{scope}/{card.Id}",card.Title,false);
            string source = (string)saved["source_id"]!, revision = (string)saved["revision_id"]!;
            Run(c,tx,"UPDATE sources SET title=$title WHERE id=$id",("$title",card.Title),("$id",source));
            Run(c,tx,"INSERT OR IGNORE INTO favorite_evidence VALUES($revision,$kind,$coverage)",
                ("$revision",revision),("$kind",card.Body.Length == 0 ? "title_metadata" : bodyKind),("$coverage",card.Coverage));
            var updated = card with {SourceId=source,RevisionId=revision};
            SaveFavoriteCard(c,tx,scope,updated);
            output.Add(updated);
        }
        return output;
    }
    private static void SaveFavoriteCard(SqliteConnection c,SqliteTransaction tx,string scope,FavoriteCard card) =>
        Run(c,tx,"INSERT INTO favorite_cards VALUES($scope,$id,$payload) ON CONFLICT(scope,id) DO UPDATE SET payload=excluded.payload",
            ("$scope",scope),("$id",card.Id),("$payload",Wire.Serialize(card)));
}
