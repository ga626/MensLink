using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

// 独立来源清单；不混入可供 Agent 检索的 sources/publication。
public sealed class CollectionStore(string root)
{
    internal const string Schema = "CREATE TABLE IF NOT EXISTS collection_items(id TEXT PRIMARY KEY,identity_key TEXT UNIQUE NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL,revision INTEGER NOT NULL,state TEXT NOT NULL,note_paths TEXT NOT NULL)";

    public CollectionSnapshot Execute(CollectionRequest request)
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
        Run(Schema);
        var entries = new List<CollectionEntry>(); var keys = new HashSet<string>(StringComparer.Ordinal);
        using (var cmd = c.CreateCommand())
        {
            cmd.Transaction = tx; cmd.CommandText = "SELECT id,identity_key,payload,created_at,revision,state,note_paths FROM collection_items ORDER BY created_at DESC,id";
            using var reader = cmd.ExecuteReader();
            while (reader.Read())
            {
                keys.Add(reader.GetString(1));
                entries.Add(new(reader.GetString(0), Wire.Parse<CollectionInput>(reader.GetString(2)), reader.GetString(3), reader.GetInt64(4), reader.GetString(5), Wire.Parse<string[]>(reader.GetString(6))));
            }
        }
        switch (request.Operation)
        {
            case "list": break;
            case "add":
                if (request.Items is null || request.Items.Length is < 1 or > 100) throw new ContractException("invalid_argument");
                foreach (var item in request.Items)
                {
                    // 稳定位置只由重新关联事务设置，新增来源不能冒用历史身份。
                    if (item is null || item.IdentityPath is not null || item.Favorite is not null || item.CategoryOverride is not null || item.Kind == "favorite") throw new ContractException("invalid_argument");
                    string key = CollectionRules.Key(item);
                    if (!keys.Add(key)) continue;
                    if (entries.Count >= CollectionRules.MaxEntries) throw new ContractException("collection_limit");
                    var entry = new CollectionEntry(Guid.NewGuid().ToString(), item, DateTimeOffset.UtcNow.ToString("O"), 1, "collected", []);
                    entries.Insert(0, entry);
                    Run("INSERT INTO collection_items VALUES($id,$key,$payload,$at,1,'collected','[]')", ("$id", entry.Id), ("$key", key), ("$payload", Wire.Serialize(item)), ("$at", entry.CreatedAt));
                }
                if (entries.Sum(x => (long)(x.Input.Text?.Length ?? 0)) > CollectionRules.MaxTotalTextChars) throw new ContractException("collection_limit");
                break;
            case "favorite-category":
                string? category = request.Category?.Trim();
                if (category is not { Length: >= 1 and <= 60 } || category.Any(char.IsControl))
                    throw new ContractException("invalid_argument");
                int index = entries.FindIndex(entry => entry.Id == request.Id);
                if (index < 0 || entries[index].Input.Favorite is null || entries[index].Revision != request.ExpectedRevision)
                    throw new ContractException("collection_changed");
                var old = entries[index];
                if (CollectionQueueStore.IsActive(c, tx, old.Id)) throw new ContractException("collection_changed");
                if (old.Input.CategoryOverride == category) break;
                var changed = old with { Input = old.Input with { CategoryOverride = category }, Revision = old.Revision + 1 };
                Run("UPDATE collection_items SET revision=$rev,payload=$payload WHERE id=$id", ("$id", old.Id),
                    ("$rev", changed.Revision), ("$payload", Wire.Serialize(changed.Input)));
                entries[index] = changed;
                break;
            case "remove":
                if (request.Ids is null || request.Ids.Length is < 1 or > 100) throw new ContractException("invalid_argument");
                foreach (string id in request.Ids)
                {
                    if (!Guid.TryParse(id, out _)) throw new ContractException("invalid_argument");
                    Run("DELETE FROM collection_items WHERE id=$id", ("$id", id)); entries.RemoveAll(x => x.Id == id);
                }
                break;
            case "complete":
                if (request.Updates is null || request.Updates.Length is < 1 or > 100) throw new ContractException("invalid_argument");
                foreach (var update in request.Updates)
                {
                    if (update is null) throw new ContractException("invalid_argument");
                    int i = entries.FindIndex(x => x.Id == update.Id);
                    if (i < 0 || entries[i].Revision != update.ExpectedRevision) throw new ContractException("collection_changed");
                    if (update.NotePaths is null || update.NotePaths.Length is < 1 or > 100 || update.NotePaths.Any(x => !CollectionRules.ValidNote(x))) throw new ContractException("invalid_argument");
                    if (entries[i].Input.Favorite is { } favorite)
                    {
                        if (!favorite.HasBody || update.NotePaths.Length != 1 || update.NotePaths[0] != favorite.NotePath)
                            throw new ContractException("outside_scope");
                        using var source = c.CreateCommand();
                        source.Transaction = tx;
                        source.CommandText = "SELECT withdrawn,revision_id FROM sources WHERE id=$id";
                        source.Parameters.AddWithValue("$id", favorite.SourceId);
                        using var current = source.ExecuteReader();
                        if (!current.Read()) throw new ContractException("favorite_changed");
                        if (current.GetBoolean(0)) throw new ContractException("source_withdrawn");
                        if (current.IsDBNull(1) || current.GetString(1) != favorite.RevisionId) throw new ContractException("favorite_changed");
                    }
                    var value = entries[i] with { Revision = entries[i].Revision + 1, State = "organized", NotePaths = update.NotePaths.Distinct().ToArray() };
                    entries[i] = value;
                    Run("UPDATE collection_items SET revision=$rev,state='organized',note_paths=$paths WHERE id=$id", ("$id", value.Id), ("$rev", value.Revision), ("$paths", Wire.Serialize(value.NotePaths)));
                }
                break;
            default: throw new ContractException("invalid_argument");
        }
        tx.Commit(); return new(entries.ToArray());
    }
}
