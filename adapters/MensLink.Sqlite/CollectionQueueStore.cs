using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed class CollectionQueueStore(string root)
{
    internal static bool IsActive(SqliteConnection c, SqliteTransaction tx, string collectionId)
    {
        using var cmd = c.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = "SELECT 1 FROM sqlite_master WHERE type='table' AND name='collection_jobs'";
        if (cmd.ExecuteScalar() is null) return false;
        cmd.CommandText = "SELECT 1 FROM collection_jobs WHERE collection_id=$id AND state NOT IN ('completed','failed','stopped') LIMIT 1";
        cmd.Parameters.AddWithValue("$id", collectionId);
        return cmd.ExecuteScalar() is not null;
    }

    public CollectionQueueSnapshot Execute(CollectionQueueRequest request)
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
        Run("CREATE TABLE IF NOT EXISTS collection_jobs(id TEXT PRIMARY KEY,collection_id TEXT NOT NULL,revision INTEGER NOT NULL,state TEXT NOT NULL,payload TEXT NOT NULL)");
        Run("INSERT OR IGNORE INTO meta(key,value) VALUES('collection_queue_paused','false')");
        var tasks = new List<CollectionJob>();
        using (var cmd = c.CreateCommand())
        {
            cmd.Transaction = tx; cmd.CommandText = "SELECT id,collection_id,revision,state,payload FROM collection_jobs ORDER BY rowid DESC";
            using var r = cmd.ExecuteReader();
            while (r.Read()) tasks.Add(new(r.GetString(0), r.GetString(1), r.GetInt64(2), r.GetString(3), Wire.Parse<System.Text.Json.JsonElement>(r.GetString(4))));
        }
        bool paused;
        using (var cmd = c.CreateCommand())
        {
            cmd.Transaction = tx; cmd.CommandText = "SELECT value FROM meta WHERE key='collection_queue_paused'";
            paused = (string?)cmd.ExecuteScalar() == "true";
        }
        switch (request.Operation)
        {
            case "list": break;
            case "pause":
                if (request.Paused is null) throw new ContractException("invalid_argument");
                paused = request.Paused.Value;
                Run("UPDATE meta SET value=$value WHERE key='collection_queue_paused'", ("$value", paused ? "true" : "false"));
                break;
            case "create":
            case "save":
                if (request.Payload.ValueKind != System.Text.Json.JsonValueKind.Object || request.Payload.GetRawText().Length > 4_000_000)
                    throw new ContractException("invalid_argument");
                if (request.Operation == "create")
                {
                    if (tasks.Count >= 1000) throw new ContractException("collection_queue_limit");
                    if (!Guid.TryParse(request.CollectionId, out _) || request.State != "queued") throw new ContractException("invalid_argument");
                    if (tasks.Any(t => t.CollectionId == request.CollectionId && !CollectionQueueRules.Terminal(t.State))) throw new ContractException("collection_changed");
                    // 重新关联之后，旧页面/旧任务不能再以旧位置重建执行。
                    using (var confirmed = c.CreateCommand())
                    {
                        confirmed.Transaction = tx; confirmed.CommandText = "SELECT payload FROM collection_items WHERE id=$id";
                        confirmed.Parameters.AddWithValue("$id", request.CollectionId);
                        var input = Wire.Parse<CollectionInput>((string?)confirmed.ExecuteScalar() ?? throw new ContractException("collection_changed"));
                        if (input.Favorite is not null)
                        {
                            if (!request.Payload.TryGetProperty("input", out var supplied)
                                || Wire.Parse<CollectionInput>(supplied.GetRawText()) != input)
                                throw new ContractException("outside_scope");
                            confirmed.CommandText = "SELECT revision_id FROM sources WHERE id=$id AND withdrawn=0";
                            confirmed.Parameters["$id"].Value = input.Favorite.SourceId;
                            if ((string?)confirmed.ExecuteScalar() != input.Favorite.RevisionId)
                                throw new ContractException("favorite_changed");
                        }
                        if (input.IdentityPath is not null)
                        {
                            if (!request.Payload.TryGetProperty("input", out var taskInput)) throw new ContractException("outside_scope");
                            CollectionReadRules.Confirm(input, Wire.Parse<CollectionInput>(taskInput.GetRawText()));
                        }
                    }
                    var item = new CollectionJob(Guid.NewGuid().ToString(), request.CollectionId!, 1, "queued", request.Payload);
                    tasks.Insert(0, item);
                    Run("INSERT INTO collection_jobs VALUES($id,$collection,1,'queued',$payload)", ("$id", item.Id), ("$collection", item.CollectionId), ("$payload", Wire.Serialize(item.Payload)));
                }
                else
                {
                    int i = tasks.FindIndex(t => t.Id == request.Id);
                    if (i < 0 || tasks[i].Revision != request.ExpectedRevision) throw new ContractException("collection_changed");
                    if (request.State is null || !CollectionQueueRules.Transition(tasks[i].State, request.State)) throw new ContractException("invalid_transition");
                    var item = tasks[i] with { Revision = tasks[i].Revision + 1, State = request.State, Payload = request.Payload };
                    tasks[i] = item;
                    Run("UPDATE collection_jobs SET revision=$rev,state=$state,payload=$payload WHERE id=$id", ("$id", item.Id), ("$rev", item.Revision), ("$state", item.State), ("$payload", Wire.Serialize(item.Payload)));
                }
                break;
            case "remove":
                var old = tasks.Find(t => t.Id == request.Id);
                if (old is null || old.Revision != request.ExpectedRevision) throw new ContractException("collection_changed");
                if (!CollectionQueueRules.Terminal(old.State)) throw new ContractException("invalid_transition");
                Run("DELETE FROM collection_jobs WHERE id=$id", ("$id", old.Id)); tasks.Remove(old);
                break;
            default: throw new ContractException("invalid_argument");
        }
        if (tasks.Sum(t => (long)t.Payload.GetRawText().Length) > 6_000_000) throw new ContractException("collection_queue_limit");
        tx.Commit(); return new(tasks.ToArray(), paused);
    }
}
