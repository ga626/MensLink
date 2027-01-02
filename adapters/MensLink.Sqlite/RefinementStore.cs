using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed class RefinementStore(string root)
{
    public RefinementSnapshot Execute(RefinementRequest request)
    {
        if (request is null) throw new ContractException("invalid_argument");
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
        Run("CREATE TABLE IF NOT EXISTS refinement_tasks(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,state TEXT NOT NULL,payload TEXT NOT NULL)");
        var tasks = new List<RefinementTask>();
        using (var cmd = c.CreateCommand())
        {
            cmd.Transaction = tx; cmd.CommandText = "SELECT id,revision,state,payload FROM refinement_tasks ORDER BY rowid DESC";
            using var r = cmd.ExecuteReader();
            while (r.Read()) tasks.Add(new(r.GetString(0), r.GetInt64(1), r.GetString(2), System.Text.Json.JsonSerializer.Deserialize<System.Text.Json.JsonElement>(r.GetString(3))));
        }
        if (request.Operation != "list")
        {
            if (request.Payload.ValueKind != System.Text.Json.JsonValueKind.Object || request.Payload.GetRawText().Length > 4_000_000
                || request.State is null || !RefinementRules.States.Contains(request.State)) throw new ContractException("invalid_argument");
            if (request.Operation == "create")
            {
                if (tasks.Count >= 200 || request.State != "queued") throw new ContractException("refinement_limit");
                var task = new RefinementTask(Guid.NewGuid().ToString(), 1, "queued", request.Payload);
                tasks.Insert(0, task);
                Run("INSERT INTO refinement_tasks VALUES($id,1,'queued',$payload)", ("$id", task.Id), ("$payload", task.Payload.GetRawText()));
            }
            else if (request.Operation == "save")
            {
                int i = tasks.FindIndex(t => t.Id == request.Id);
                if (i < 0 || tasks[i].Revision != request.ExpectedRevision) throw new ContractException("refinement_changed");
                if (!RefinementRules.Transition(tasks[i].State, request.State)) throw new ContractException("invalid_transition");
                var task = new RefinementTask(tasks[i].Id, tasks[i].Revision + 1, request.State, request.Payload);
                tasks[i] = task;
                Run("UPDATE refinement_tasks SET revision=$revision,state=$state,payload=$payload WHERE id=$id", ("$id", task.Id), ("$revision", task.Revision), ("$state", task.State), ("$payload", task.Payload.GetRawText()));
            }
            else throw new ContractException("invalid_argument");
            if (tasks.Sum(t => (long)t.Payload.GetRawText().Length) > 6_000_000) throw new ContractException("refinement_limit");
        }
        tx.Commit(); return new(tasks.ToArray());
    }
}
