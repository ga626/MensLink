using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed class MemoryStore(string root)
{
    public MemorySnapshot Execute(MemoryRequest request)
    {
        string db = Path.Combine(Path.GetFullPath(root), "catalog.sqlite");
        if (!File.Exists(db)) throw new ContractException("library_not_initialized");
        using var c = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = db, Mode = SqliteOpenMode.ReadWrite, Pooling = false, DefaultTimeout = 5 }.ToString());
        c.Open();
        using (var schema = c.CreateCommand())
        {
            schema.CommandText = "SELECT value FROM meta WHERE key='schema'";
            if ((string?)schema.ExecuteScalar() != "p1-v1") throw new ContractException("incompatible_schema");
        }
        using var tx = c.BeginTransaction();
        void Run(string sql, params (string, object)[] values)
        {
            using var cmd = c.CreateCommand(); cmd.Transaction = tx; cmd.CommandText = sql;
            foreach (var (key, value) in values) cmd.Parameters.AddWithValue(key, value);
            cmd.ExecuteNonQuery();
        }
        Run("CREATE TABLE IF NOT EXISTS memory_entries(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,state TEXT NOT NULL,payload TEXT NOT NULL)");
        var entries = new List<MemoryEntry>();
        using (var cmd = c.CreateCommand())
        {
            cmd.Transaction = tx; cmd.CommandText = "SELECT payload FROM memory_entries ORDER BY rowid DESC";
            using var reader = cmd.ExecuteReader();
            while (reader.Read()) entries.Add(Wire.Parse<MemoryEntry>(reader.GetString(0)));
        }
        JsonElement TaskPayload(string id)
        {
            using var cmd=c.CreateCommand();cmd.Transaction=tx;cmd.CommandText="SELECT payload FROM refinement_tasks WHERE id=$id AND state='completed'";cmd.Parameters.AddWithValue("$id",id);
            return Wire.Parse<JsonElement>((string?)cmd.ExecuteScalar()??throw new ContractException("memory_review_required"));
        }
        void Verify(JsonElement payload,JsonElement sources)
        {
            if(!payload.TryGetProperty("vault_root",out var vr)||string.IsNullOrWhiteSpace(vr.GetString())) throw new ContractException("memory_legacy_unverified");
            string vaultRoot=vr.GetString()!;
            if(sources.GetArrayLength()==0)throw new ContractException("memory_review_required");
            foreach(var evidence in sources.EnumerateArray())
            {
                if(!evidence.TryGetProperty("source_id",out var sid)||!evidence.TryGetProperty("revision_id",out var rid))throw new ContractException("memory_legacy_unverified");
                using var cmd=c.CreateCommand();cmd.Transaction=tx;cmd.CommandText="SELECT s.id FROM sources s JOIN revisions r ON r.id=s.revision_id WHERE s.id=$source AND r.id=$revision AND r.raw_hash=$sha AND s.withdrawn=0";cmd.Parameters.AddWithValue("$source",sid.GetString());cmd.Parameters.AddWithValue("$revision",rid.GetString());cmd.Parameters.AddWithValue("$sha",evidence.GetProperty("sha256").GetString());
                if(cmd.ExecuteScalar()==null || !Catalog.AvailableEvidence(c,tx,sid.GetString()!,rid.GetString()!))throw new ContractException("memory_source_changed");
                MemoryEvidence.VerifyQuote(vaultRoot,evidence);
            }
            MemoryEvidence.ReadVerified(vaultRoot,payload.GetProperty("report_path").GetString()!,payload.GetProperty("report_sha256").GetString()!);
        }
        if (request.Operation == "approve")
        {
            if (string.IsNullOrWhiteSpace(request.Scope) || request.Scope.Length > 500 || request.Scope.Contains('\n')) throw new ContractException("memory_scope_required");
            if (request.ExpiresAt is not null && (!DateTimeOffset.TryParse(request.ExpiresAt, out var expires) || expires <= DateTimeOffset.UtcNow)) throw new ContractException("invalid_argument");
            JsonElement payload;
            using (var cmd = c.CreateCommand())
            {
                cmd.Transaction = tx; cmd.CommandText = "SELECT payload FROM refinement_tasks WHERE id=$id AND state='completed'";
                cmd.Parameters.AddWithValue("$id", request.TaskId ?? "");
                var raw = cmd.ExecuteScalar() as string ?? throw new ContractException("memory_review_required");
                payload = JsonSerializer.Deserialize<JsonElement>(raw);
            }
            if (!payload.TryGetProperty("workflow", out var workflow) || workflow.GetString() != "memory-v1"
                || !payload.TryGetProperty("candidates", out var candidates)) throw new ContractException("memory_review_required");
            var candidate = candidates.EnumerateArray().FirstOrDefault(x => x.GetProperty("id").GetString() == request.CandidateId);
            if (candidate.ValueKind != JsonValueKind.Object || candidate.GetProperty("decision").GetString() != "accepted") throw new ContractException("memory_review_required");
            Verify(payload,candidate.GetProperty("sources"));
            string content = candidate.GetProperty("text").GetString()!;
            string version = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content))).ToLowerInvariant();
            if (content.Length is < 1 or > 100000 || candidate.GetProperty("version").GetString() != version) throw new ContractException("invalid_argument");
            string id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(request.TaskId + ":" + request.CandidateId))).ToLowerInvariant();
            var existing = entries.FirstOrDefault(x => x.Id == id);
            if (existing is not null)
            {
                if (existing.State != "approved" || existing.Scope != request.Scope || existing.ExpiresAt != request.ExpiresAt) throw new ContractException("memory_changed");
            }
            else
            {
                if (entries.Count >= 2000) throw new ContractException("memory_limit");
                var entry = new MemoryEntry(id, 1, "approved", request.TaskId!, request.CandidateId!, candidate.GetProperty("title").GetString()!, content, version,
                    request.Scope, request.ExpiresAt, DateTimeOffset.UtcNow.ToString("O"), payload.GetProperty("report_path").GetString()!, payload.GetProperty("report_sha256").GetString()!, candidate.GetProperty("sources").Clone());
                Run("INSERT INTO memory_entries VALUES($id,1,'approved',$payload)", ("$id", id), ("$payload", Wire.Serialize(entry)));
                entries.Insert(0, entry);
            }
        }
        else if (request.Operation == "revoke")
        {
            int i = entries.FindIndex(x => x.Id == request.Id);
            if (i < 0 || entries[i].Revision != request.ExpectedRevision) throw new ContractException("memory_changed");
            if (entries[i].State != "revoked")
            {
                var entry = entries[i] with { Revision = entries[i].Revision + 1, State = "revoked" };
                Run("UPDATE memory_entries SET revision=$revision,state='revoked',payload=$payload WHERE id=$id", ("$id", entry.Id), ("$revision", entry.Revision), ("$payload", Wire.Serialize(entry)));
                entries[i] = entry;
            }
        }
        else if (request.Operation != "list") throw new ContractException("invalid_argument");
        // 有效性是当前核对结果，不覆盖批准历史；来源撤销与文件人改在每次列出/批准时复核。
        for(int i=0;i<entries.Count;i++)
        {
            var entry=entries[i];string validity=entry.State=="revoked"?"revoked":entry.ExpiresAt!=null&&DateTimeOffset.Parse(entry.ExpiresAt)<=DateTimeOffset.UtcNow?"expired":"current";
            if(validity=="current")try{Verify(TaskPayload(entry.TaskId),entry.Sources);}
            catch(Exception error) when(error is ContractException or IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or KeyNotFoundException)
            {validity=error is ContractException ce&&ce.Code=="memory_legacy_unverified"?"legacy_unverified":"stale";}
            entries[i]=entry with {Validity=validity};
        }
        tx.Commit(); return new(entries.ToArray());
    }
}
