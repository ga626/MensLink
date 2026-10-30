using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

// 只存暂存正文，绝不写Vault或发布Catalog。持久代次阻止取消后的晚到结果提交。
public sealed class CollectionReadStore(string root)
{
    private string Root => Path.GetFullPath(root);
    private sealed class Session(SqliteConnection connection) : IDisposable
    {
        public SqliteConnection Connection { get; } = connection;
        public SqliteTransaction? Transaction { get; private set; }
        public void Begin() => Transaction = Connection.BeginTransaction();
        public void Commit() { Transaction!.Commit(); Transaction.Dispose(); Transaction = null; }
        public void Dispose() { Transaction?.Dispose(); Connection.Dispose(); }
    }
    private Session Open()
    {
        string db = Path.Combine(Root, "catalog.sqlite");
        if (!File.Exists(db)) throw new ContractException("library_not_initialized");
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = db,
            Mode = SqliteOpenMode.ReadWrite, Pooling = false, DefaultTimeout = 5 }.ToString());
        connection.Open();
        var c = new Session(connection);
        try
        {
            if ((string?)Scalar(c, "SELECT value FROM meta WHERE key='schema'") != "p1-v1")
                throw new ContractException("incompatible_schema");
            if (Scalar(c, "SELECT name FROM sqlite_master WHERE type='table' AND name='collection_reads'") is null)
                new CatalogBackup(Root).Create();
            Run(c, """
                CREATE TABLE IF NOT EXISTS collection_reads(
                  job_id TEXT PRIMARY KEY, generation INTEGER NOT NULL, state TEXT NOT NULL,
                  attempt INTEGER NOT NULL, owner TEXT, updated_at TEXT NOT NULL, result TEXT, error TEXT,
                  input TEXT NOT NULL);
                """);
            return c;
        }
        catch { c.Dispose(); throw; }
    }
    private static void Run(Session c, string sql, params (string, object?)[] values)
    {
        using var cmd = Command(c, sql, values); cmd.ExecuteNonQuery();
    }
    private static object? Scalar(Session c, string sql, params (string, object?)[] values)
    {
        using var cmd = Command(c, sql, values); return cmd.ExecuteScalar();
    }
    private static SqliteCommand Command(Session c, string sql, params (string, object?)[] values)
    {
        var cmd = c.Connection.CreateCommand(); cmd.Transaction = c.Transaction; cmd.CommandText = sql;
        foreach (var (key, value) in values) cmd.Parameters.AddWithValue(key, value ?? DBNull.Value);
        return cmd;
    }
    private static string Now => DateTimeOffset.UtcNow.ToString("O");
    private static CollectionReadState? Find(Session c, string id)
    {
        using var cmd = Command(c, "SELECT job_id,generation,state,attempt,owner,updated_at,result,error FROM collection_reads WHERE job_id=$id", ("$id", id));
        using var r = cmd.ExecuteReader();
        return !r.Read() ? null : new(r.GetString(0), r.GetInt64(1), r.GetString(2), r.GetInt32(3),
            r.IsDBNull(4) ? null : r.GetString(4), r.GetString(5),
            r.IsDBNull(6) ? null : Wire.Parse<SelectionResult>(r.GetString(6)), r.IsDBNull(7) ? null : r.GetString(7));
    }
    private static bool Allowed(Session c, string id) => (long)(Scalar(c, """
        SELECT COUNT(*) FROM collection_jobs j WHERE id=$id AND state IN ('queued','running')
        AND EXISTS(SELECT 1 FROM collection_items i WHERE i.id=j.collection_id)
        AND COALESCE((SELECT value FROM meta WHERE key='collection_queue_paused'),'false')='false'
        """, ("$id", id)) ?? 0L) == 1;

    public object Execute(CollectionReadRequest request)
    {
        if (!Guid.TryParse(request.JobId, out _)) throw new ContractException("invalid_argument");
        using var c = Open(); c.Begin();
        var old = Find(c, request.JobId);
        if (request.Operation == "request")
        {
            if (!Allowed(c, request.JobId)) throw new ContractException("collection_changed");
            string payload = (string?)Scalar(c, "SELECT payload FROM collection_jobs WHERE id=$id", ("$id", request.JobId))
                ?? throw new ContractException("collection_changed");
            var input = Wire.Parse<System.Text.Json.JsonElement>(payload).GetProperty("input").GetRawText();
            string collectionId = (string)Scalar(c, "SELECT collection_id FROM collection_jobs WHERE id=$id", ("$id", request.JobId))!;
            // 清单与任务分别持久化；以用户实际确认的清单为范围权威。
            string confirmed = (string?)Scalar(c, "SELECT payload FROM collection_items WHERE id=$id", ("$id", collectionId))
                ?? throw new ContractException("collection_changed");
            CollectionReadRules.Confirm(Wire.Parse<CollectionInput>(confirmed), Wire.Parse<CollectionInput>(input));
            if (old is null || old.State == "cancelled")
            {
                long total = (long)(Scalar(c, "SELECT COALESCE(SUM(length(result)),0) FROM collection_reads") ?? 0L);
                if (total > 32_000_000) throw new ContractException("collection_read_limit");
                Run(c, """
                    INSERT INTO collection_reads VALUES($id,1,'pending',0,NULL,$now,NULL,NULL,$input)
                    ON CONFLICT(job_id) DO UPDATE SET generation=generation+1,state='pending',owner=NULL,updated_at=$now,result=NULL,error=NULL,input=$input
                    """, ("$id", request.JobId), ("$now", Now), ("$input", confirmed));
            }
        }
        else if (request.Operation is "cancel" or "release")
        {
            Run(c, "UPDATE collection_reads SET generation=generation+1,state='cancelled',owner=NULL,updated_at=$now,result=NULL,error=NULL WHERE job_id=$id",
                ("$id", request.JobId), ("$now", Now));
        }
        else if (request.Operation != "status") throw new ContractException("invalid_argument");
        var state = Find(c, request.JobId); c.Commit(); return new { read = state };
    }

    // 内核文件锁是活性租约，不以时钟超时抢走仍活着的worker。进程退出立即释放，
    // reading记录保留，下一所有者带新token重做并以generation/owner CAS提交。
    public int Drain(CancellationToken cancellation = default)
    {
        using var c = Open();
        FileStream lease;
        try { lease = new FileStream(Path.Combine(Root, "collection-worker.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
        catch (IOException) { return 0; }
        using (lease)
        {
            string owner = Guid.NewGuid().ToString(); int processed = 0;
            while (!cancellation.IsCancellationRequested)
            {
                CollectionReadState? task; string path;
                {
                    c.Begin();
                    // 暂停/终止也使在途代次失效，且释放已准备正文；发布仍由宿主重新复核。
                    Run(c, """
                        UPDATE collection_reads SET state='cancelled',generation=generation+1,owner=NULL,result=NULL,updated_at=$now
                        WHERE state IN ('pending','reading') AND NOT EXISTS(
                          SELECT 1 FROM collection_jobs j WHERE j.id=job_id AND j.state IN ('queued','running')
                          AND COALESCE((SELECT value FROM meta WHERE key='collection_queue_paused'),'false')='false')
                        """, ("$now", Now));
                    string? id = (string?)Scalar(c, "SELECT job_id FROM collection_reads WHERE state IN ('pending','reading') ORDER BY rowid LIMIT 1");
                    if (id is null) { c.Commit(); break; }
                    task = Find(c, id)!;
                    string confirmed = (string)Scalar(c, "SELECT input FROM collection_reads WHERE job_id=$id", ("$id", id))!;
                    path = Wire.Parse<CollectionInput>(confirmed).Path;
                    Run(c, "UPDATE collection_reads SET state='reading',attempt=attempt+1,owner=$owner,updated_at=$now WHERE job_id=$id", ("$owner", owner), ("$now", Now), ("$id", id));
                    c.Commit();
                }
                SelectionResult? result = null; string? error = null;
                try { result = SelectionPreparation.Prepare(new([path])); }
                catch (Exception e) when (e is ContractException or IOException or UnauthorizedAccessException)
                { error = e is ContractException ce ? ce.Code : "source_unavailable"; }
                {
                    c.Begin();
                    bool allowed = Allowed(c, task.JobId) && !cancellation.IsCancellationRequested;
                    if (result is not null && (long)(Scalar(c, "SELECT COALESCE(SUM(length(result)),0) FROM collection_reads") ?? 0L) + Wire.Serialize(result).Length > 40_000_000)
                    { result = null; error = "collection_read_limit"; }
                    Run(c, """
                        UPDATE collection_reads SET state=$state,owner=NULL,updated_at=$now,result=$result,error=$error
                        WHERE job_id=$id AND generation=$generation AND owner=$owner AND state='reading'
                        """, ("$state", !allowed ? "cancelled" : error is null ? "ready" : "failed"),
                        ("$now", Now), ("$result", allowed && result is not null ? Wire.Serialize(result) : null),
                        ("$error", allowed ? error : null), ("$id", task.JobId), ("$generation", task.Generation), ("$owner", owner));
                    c.Commit();
                }
                processed++;
            }
            return processed;
        }
    }
}

