using System.Security.Cryptography;
using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

// 一致快照与新目录恢复。绝不覆盖当前库，不备份/改写原件、Vault、账号或配置。
public sealed class CatalogBackup(string root)
{
    private string Root => Path.GetFullPath(root);
    private static string Digest(string file)
    {
        using var input = File.OpenRead(file); return Convert.ToHexStringLower(SHA256.HashData(input));
    }
    private static SqliteConnection Open(string file, bool create = false)
    {
        var c = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = file, Pooling = false,
            Mode = create ? SqliteOpenMode.ReadWriteCreate : SqliteOpenMode.ReadOnly, DefaultTimeout = 5 }.ToString());
        c.Open(); return c;
    }
    private static string Library(SqliteConnection c)
    {
        using var cmd = c.CreateCommand(); cmd.CommandText = "PRAGMA integrity_check";
        if ((string?)cmd.ExecuteScalar() != "ok") throw new ContractException("backup_invalid");
        cmd.CommandText = "SELECT value FROM meta WHERE key='schema'";
        if ((string?)cmd.ExecuteScalar() != "p1-v1") throw new ContractException("incompatible_schema");
        cmd.CommandText = "SELECT value FROM meta WHERE key='library_id'";
        return (string?)cmd.ExecuteScalar() ?? throw new ContractException("backup_invalid");
    }
    public BackupManifest Create()
    {
        string original = Path.Combine(Root, "catalog.sqlite"); TextFiles.Guard(Root, original);
        using var source = Open(original);
        string id = Guid.NewGuid().ToString(), folder = Path.Combine(Root, "backups", id);
        TextFiles.Guard(Root, folder); Directory.CreateDirectory(folder);
        string temp = Path.Combine(folder, "snapshot.partial"), db = Path.Combine(folder, "catalog.sqlite");
        using (var target = Open(temp, true)) { source.BackupDatabase(target); Library(target); }
        File.Move(temp, db);
        using var check = Open(db);
        var manifest = new BackupManifest(id, Library(check), Digest(db), DateTimeOffset.UtcNow.ToString("O"));
        File.WriteAllText(Path.Combine(folder, "manifest.json"), Wire.Serialize(manifest), new System.Text.UTF8Encoding(false));
        return manifest;
    }
    public object Execute(BackupRequest request)
    {
        if (request.Operation == "create") return new { backup = Create() };
        if (request.Operation == "list")
        {
            string folder = Path.Combine(Root, "backups"); TextFiles.Guard(Root, folder);
            var entries = Directory.Exists(folder) ? Directory.EnumerateDirectories(folder).Take(1000)
                .Where(p => File.Exists(Path.Combine(p, "manifest.json"))).Select(p => Wire.Parse<BackupManifest>(ReadManifest(p))).ToArray() : [];
            return new { backups = entries, coverage = "database_only" };
        }
        if (!Guid.TryParseExact(request.Id, "D", out _)) throw new ContractException("invalid_argument");
        string dir = Path.Combine(Root, "backups", request.Id), file = Path.Combine(dir, "catalog.sqlite");
        TextFiles.Guard(Root, file);
        var manifest = Wire.Parse<BackupManifest>(ReadManifest(dir));
        if (manifest.Schema != "menslink-database-backup/v1" || manifest.Id != request.Id || Digest(file) != manifest.DatabaseSha256)
            throw new ContractException("backup_invalid");
        using var snapshot = Open(file);
        if (Library(snapshot) != manifest.LibraryId) throw new ContractException("backup_invalid");
        if (request.Operation == "verify") return new { verified = true, backup = manifest };
        if (request.Operation != "restore-copy" || string.IsNullOrWhiteSpace(request.TargetRoot) || !Path.IsPathFullyQualified(request.TargetRoot))
            throw new ContractException("invalid_argument");
        string target = Path.GetFullPath(request.TargetRoot).TrimEnd(Path.DirectorySeparatorChar);
        if (Directory.Exists(target) || File.Exists(target)) throw new ContractException("restore_target_exists");
        string parent = Path.GetDirectoryName(target) ?? throw new ContractException("invalid_argument");
        if (!Directory.Exists(parent)) throw new ContractException("source_unavailable");
        TextFiles.Guard(parent, target); Directory.CreateDirectory(target);
        string restoredDatabase = Path.Combine(target, "catalog.sqlite"); TextFiles.Guard(parent, restoredDatabase);
        using (var reservation = new FileStream(restoredDatabase, FileMode.CreateNew, FileAccess.Write, FileShare.None)) { }
        // 只新建副本；不将副本连接宿主，恢复前人工核对源/Vault仍存在。
        using (var destination = Open(restoredDatabase, true))
        {
            snapshot.BackupDatabase(destination);
            if (Library(destination) != manifest.LibraryId) throw new ContractException("backup_invalid");
            using var cmd = destination.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='collection_reads'";
            if ((long)cmd.ExecuteScalar()! != 0)
            { cmd.CommandText = "UPDATE collection_reads SET generation=generation+1,state='cancelled',owner=NULL,result=NULL,error=NULL"; cmd.ExecuteNonQuery(); }
            foreach (string table in new[] { "collection_jobs", "refinement_tasks" })
            {
                cmd.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=$name";
                cmd.Parameters.Clear(); cmd.Parameters.AddWithValue("$name", table);
                if ((long)cmd.ExecuteScalar()! == 0) continue;
                cmd.Parameters.Clear(); cmd.CommandText = $"UPDATE {table} SET revision=revision+1,state='paused' WHERE state IN ('queued','running')"; cmd.ExecuteNonQuery();
            }
            // A recovered workspace is detached. An earlier snapshot cannot reinstate an MCP pairing or memory approval.
            cmd.CommandText="SELECT value FROM meta WHERE key='workspace_v1'";
            if(cmd.ExecuteScalar() is string workspace)
            {
                var state=System.Text.Json.Nodes.JsonNode.Parse(workspace)!.AsObject();
                state["pair_hash"]=null;state["pair_file"]=null;state["search_enabled"]=false;
                state["readers"]=new System.Text.Json.Nodes.JsonArray();state["auto_start"]=false;
                foreach(var shelf in state["shelves"]!.AsArray()) shelf!["follow"]=false;
                foreach(var b in state["items"]!.AsObject()) { b.Value!["readers"]=null;b.Value["grant"]=null;b.Value["state"]="withdrawn"; }
                foreach(var x in state["insights"]!.AsObject()) x.Value!["state"]="revoked";
                cmd.CommandText="UPDATE meta SET value=$state WHERE key='workspace_v1'; UPDATE sources SET withdrawn=1 WHERE uri LIKE 'indexed:%'; UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key IN ('generation','policy_epoch')";
                cmd.Parameters.AddWithValue("$state",state.ToJsonString());cmd.ExecuteNonQuery();cmd.Parameters.Clear();
            }
            cmd.CommandText="UPDATE sources SET agent_allowed=0; UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='policy_epoch'";
            cmd.ExecuteNonQuery();
            cmd.CommandText="SELECT name FROM sqlite_master WHERE type='table' AND name='memory_entries'";
            if(cmd.ExecuteScalar()!=null)
            {
                cmd.CommandText="UPDATE memory_entries SET state='revoked',revision=revision+1,payload=json_set(payload,'$.state','revoked','$.revision',revision+1,'$.validity','revoked') WHERE state='approved'";
                cmd.ExecuteNonQuery();
            }
            cmd.CommandText = "INSERT INTO meta VALUES('collection_queue_paused','true') ON CONFLICT(key) DO UPDATE SET value='true'"; cmd.ExecuteNonQuery();
        }
        return new { restored = true, backup = manifest, target_root = target, activated = false, coverage = "database_only" };
    }
    private string ReadManifest(string directory)
    {
        string file = Path.Combine(directory, "manifest.json"); TextFiles.Guard(Root, file);
        if (new FileInfo(file).Length > 4096) throw new ContractException("backup_invalid");
        return File.ReadAllText(file, System.Text.Encoding.UTF8);
    }
}
