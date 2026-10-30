using System.Text.RegularExpressions;
using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed class CollectionRelinkStore(string root)
{
    public object Execute(CollectionRelinkRequest request)
    {
        if (request.Operation is not ("preview" or "confirm")) throw new ContractException("invalid_argument");
        var plan = request.Plan;
        string? id = request.Operation == "confirm" ? plan?.CollectionId : request.CollectionId;
        string? newPath = request.Operation == "confirm" ? plan?.NewPath : request.NewPath;
        string? vault = request.Operation == "confirm" ? plan?.VaultRoot : request.VaultRoot;
        long revision = request.Operation == "confirm" ? plan?.ExpectedRevision ?? 0 : request.ExpectedRevision;
        if (!Guid.TryParse(id, out _) || revision < 1 || string.IsNullOrWhiteSpace(newPath)
            || !Path.IsPathFullyQualified(newPath) || newPath.StartsWith(@"\\")
            || string.IsNullOrWhiteSpace(vault) || !Path.IsPathFullyQualified(vault)) throw new ContractException("invalid_argument");
        string data = Path.GetFullPath(root), db = Path.Combine(data, "catalog.sqlite");
        if (!File.Exists(db)) throw new ContractException("library_not_initialized");
        // 与Catalog写操作串行；队列的SQLite事务仍在同一库内提供排他提交。
        using var writer = request.Operation == "confirm"
            ? new FileStream(Path.Combine(data, "writer.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None) : null;
        using var c = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = db,
            Mode = request.Operation == "confirm" ? SqliteOpenMode.ReadWrite : SqliteOpenMode.ReadOnly,
            Pooling = false, DefaultTimeout = 5 }.ToString());
        c.Open();
        SqliteTransaction? activeTransaction = null;
        object? Scalar(string sql, params (string, object)[] values)
        {
            using var cmd = c.CreateCommand(); cmd.Transaction = activeTransaction; cmd.CommandText = sql;
            foreach (var (key, value) in values) cmd.Parameters.AddWithValue(key, value);
            return cmd.ExecuteScalar();
        }
        if ((string?)Scalar("SELECT value FROM meta WHERE key='schema'") != "p1-v1") throw new ContractException("incompatible_schema");
        bool Has(string table) => Scalar("SELECT name FROM sqlite_master WHERE type='table' AND name=$table", ("$table", table)) is not null;
        if (!Has("collection_items") || !Has("source_publications")) throw new ContractException("relink_baseline_missing");
        bool needsBackup = request.Operation == "confirm" && !Has("collection_relinks");
        using var tx = c.BeginTransaction(deferred: request.Operation == "preview");
        activeTransaction = tx;
        void Run(string sql, params (string, object)[] values)
        {
            using var cmd = c.CreateCommand(); cmd.Transaction = tx; cmd.CommandText = sql;
            foreach (var (key, value) in values) cmd.Parameters.AddWithValue(key, value);
            cmd.ExecuteNonQuery();
        }
        string inputJson; long actualRevision;
        using (var cmd = c.CreateCommand())
        {
            cmd.Transaction = tx; cmd.CommandText = "SELECT payload,revision FROM collection_items WHERE id=$id"; cmd.Parameters.AddWithValue("$id", id);
            using var row = cmd.ExecuteReader();
            if (!row.Read()) throw new ContractException("collection_changed");
            inputJson = row.GetString(0); actualRevision = row.GetInt64(1);
        }
        if (actualRevision != revision) throw new ContractException("collection_changed");
        var input = Wire.Parse<CollectionInput>(inputJson);
        if (input.Kind != "file" || input.IsFolder) throw new ContractException("relink_single_file_only");
        if (Has("collection_jobs") && (long)Scalar("SELECT COUNT(*) FROM collection_jobs WHERE collection_id=$id AND state NOT IN ('completed','failed','stopped')", ("$id", id!))! != 0)
            throw new ContractException("relink_task_active");
        // File.Exists会把无权限也当作不存在；只有明确的不存在才允许迁移。
        void RequireMissing()
        {
            try { File.GetAttributes(input.Path); }
            catch (FileNotFoundException) { return; }
            catch (DirectoryNotFoundException) { return; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { throw new ContractException("source_unavailable"); }
            throw new ContractException("relink_old_path_present");
        }
        RequireMissing();
        newPath = Path.GetFullPath(newPath); vault = Path.GetFullPath(vault).TrimEnd(Path.DirectorySeparatorChar);
        if (Directory.Exists(newPath)) throw new ContractException("relink_single_file_only");
        TextFiles.Guard(Path.GetDirectoryName(newPath)!, newPath);
        var next = input with { Path = newPath, IdentityPath = input.IdentityPath ?? input.Path };
        string key = CollectionRules.Key(next);
        if (Scalar("SELECT id FROM collection_items WHERE identity_key=$key AND id<>$id", ("$key", key), ("$id", id!)) is not null)
            throw new ContractException("relink_location_conflict");
        string sourceId, revisionId, text;
        using (var cmd = c.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = """
                SELECT s.id,s.revision_id,r.text FROM sources s JOIN revisions r ON r.id=s.revision_id
                WHERE s.uri=$uri AND EXISTS(SELECT 1 FROM source_publications p
                  WHERE p.source_id=s.id AND p.revision_id=s.revision_id AND p.vault_root=$vault AND p.collection_id=$id)
                """;
            cmd.Parameters.AddWithValue("$uri", CollectionRelinkRules.SourceUri(vault, id!, next.IdentityPath!, true));
            cmd.Parameters.AddWithValue("$vault", vault); cmd.Parameters.AddWithValue("$id", id);
            using var row = cmd.ExecuteReader();
            if (!row.Read()) throw new ContractException("relink_baseline_missing");
            sourceId = row.GetString(0); revisionId = row.GetString(1); text = row.GetString(2);
        }
        // hash取自已入库不可变修订的完整生成头，不信任前端传来的hash或普通正文中的同名字段。
        var match = Regex.Match(text, "\\A---\\nmenslink_kind: collected_text\\nsource_origin: [^\\n]*\\nsource_raw_sha256: ([0-9a-f]{64})\\nagent_allowed: false\\n---(?:\\n|$)");
        if (!match.Success) throw new ContractException("relink_baseline_missing");
        var prepared = SelectionPreparation.Prepare(new([newPath]));
        var candidate = prepared.Entries.SingleOrDefault();
        if (prepared.Truncated || prepared.Warnings.Length != 0 || candidate?.Preview is null || candidate.Error is not null)
            throw new ContractException(candidate?.Error ?? "source_unavailable");
        if (candidate.RawHash != match.Groups[1].Value) throw new ContractException("relink_content_mismatch");
        var actual = new CollectionRelinkPlan(id!, revision, input.Path, newPath, vault, sourceId, revisionId, candidate.RawHash!, candidate.Preview);
        if (request.Operation == "preview") { tx.Commit(); return new { plan = actual }; }
        if (actual != plan) throw new ContractException("changed_since_preview");
        SelectionPreparation.Verify(new([new(candidate.Preview, candidate.RawHash!)]));
        RequireMissing();
        if (needsBackup) new CatalogBackup(data).Create();
        Run("CREATE TABLE IF NOT EXISTS collection_relinks(id TEXT PRIMARY KEY,collection_id TEXT NOT NULL,created_at TEXT NOT NULL,previous_input TEXT NOT NULL,next_input TEXT NOT NULL,plan TEXT NOT NULL)");
        Run("UPDATE collection_items SET identity_key=$key,payload=$input,revision=revision+1 WHERE id=$id",
            ("$key", key), ("$input", Wire.Serialize(next with { Size = candidate.Preview.Size })), ("$id", id!));
        Run("INSERT INTO collection_relinks VALUES($event,$id,$at,$old,$new,$plan)", ("$event", Guid.NewGuid().ToString()),
            ("$id", id!), ("$at", DateTimeOffset.UtcNow.ToString("O")), ("$old", inputJson), ("$new", Wire.Serialize(next with { Size = candidate.Preview.Size })), ("$plan", Wire.Serialize(actual)));
        // 历史任务保留原路径；遗留后台暂存作废，不能以旧代次继续发布。
        if (Has("collection_reads")) Run("UPDATE collection_reads SET generation=generation+1,state='cancelled',owner=NULL,result=NULL,error=NULL WHERE job_id IN (SELECT id FROM collection_jobs WHERE collection_id=$id)", ("$id", id!));
        tx.Commit();
        return new { relinked = true, source_id = sourceId, revision_id = revisionId };
    }
}
