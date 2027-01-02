using System.Text.Json;
using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed partial class Catalog
{
    // 新表增量创建；旧 sources/revisions 及固定引用格式不迁移、不重写。
    private const string PublicationSchema = """
        CREATE TABLE IF NOT EXISTS source_publications(
          source_id TEXT NOT NULL REFERENCES sources(id), revision_id TEXT NOT NULL REFERENCES revisions(id),
          collection_id TEXT NOT NULL, origin TEXT NOT NULL, vault_root TEXT NOT NULL,
          note_path TEXT NOT NULL, note_sha256 TEXT NOT NULL,
          PRIMARY KEY(source_id,revision_id));
        """;

    public object Manage(CatalogRequest request)
    {
        if (request.Operation is "search" or "fetch" or "status")
            return Wire.Parse<JsonElement>(Read(new(request.Operation, LibraryId, Query: request.Query,
                SourceId: request.SourceId, RevisionId: request.RevisionId, ChunkId: request.ChunkId, MaxChars: request.Operation=="fetch"?24000:20000,
                Mode:request.Operation=="search"?"lexical":null, StartChar:request.StartChar, EndChar:request.EndChar), agent: false));
        if (request.Operation == "relocate") return Relocate(request);
        if (request.Operation == "capture") return Capture(request);
        if (request.Operation == "validate") return new { current = IsCurrent(request.SourceId,request.RevisionId) };
        if (request.Operation == "withdraw")
        {
            Withdraw(request.SourceId ?? "");
            return new { withdrawn = true };
        }
        if (request.Operation is not ("publish" or "lookup")) throw new ContractException("invalid_argument");
        if (!Guid.TryParse(request.CollectionId, out _) || string.IsNullOrWhiteSpace(request.Origin) || string.IsNullOrWhiteSpace(request.VaultRoot))
            throw new ContractException("invalid_argument");
        var collection = new CollectionStore(Root).Execute(new("list")).Entries.SingleOrDefault(x => x.Id == request.CollectionId)
            ?? throw new ContractException("collection_changed");
        // A favorite already owns its source identity and evidence coverage. Its Vault file is a projection.
        if (collection.Input.Favorite is not null) throw new ContractException("favorite_evidence_requires_review");
        string origin = request.Origin;
        if (collection.Input.Kind == "file")
        {
            origin = Path.GetFullPath(origin);
            if (collection.Input.IsFolder) TextFiles.Guard(collection.Input.Path, origin);
            else if (!string.Equals(Path.GetFullPath(collection.Input.Path), origin, StringComparison.OrdinalIgnoreCase)) throw new ContractException("outside_scope");
        }
        else if (origin != collection.Input.Path) throw new ContractException("outside_scope");
        string vaultRoot = Path.GetFullPath(request.VaultRoot).TrimEnd(Path.DirectorySeparatorChar);
        string identityOrigin = collection.Input.Kind == "file" && !collection.Input.IsFolder
            ? collection.Input.IdentityPath ?? origin : origin;
        string uri = CollectionRelinkRules.SourceUri(vaultRoot, request.CollectionId!, identityOrigin, collection.Input.Kind == "file");
        if (request.Operation == "lookup")
        {
            using var c = Open(readOnly: true);
            if (Scalar(c, null, "SELECT name FROM sqlite_master WHERE name='source_publications'") == null) return new { publication = (object?)null };
            using var cmd = Command(c, null, "SELECT p.source_id,s.revision_id,p.note_path,p.note_sha256,s.withdrawn FROM source_publications p JOIN sources s ON s.id=p.source_id WHERE s.uri=$uri ORDER BY p.rowid DESC LIMIT 1");
            cmd.Parameters.AddWithValue("$uri",uri); using var row=cmd.ExecuteReader();
            return new { publication = row.Read() ? new { source_id=row.GetString(0), revision_id=row.GetString(1), note_path=row.GetString(2), note_sha256=row.GetString(3), withdrawn=row.GetInt32(4)==1 } : null };
        }
        string file = CatalogRules.NoteFile(vaultRoot,request.NotePath ?? "");
        var snapshot=TextFiles.Read(TextFiles.Preview(vaultRoot,file));
        if (snapshot.RawHash != request.ExpectedSha256) throw new ContractException("output_changed");
        return ImportSnapshot(snapshot,uri,Path.GetFileNameWithoutExtension(file),false,
            request with { VaultRoot=vaultRoot, Origin=origin });
    }

    private object Relocate(CatalogRequest request)
    {
        if(string.IsNullOrWhiteSpace(request.VaultRoot)||!CollectionRules.ValidNote(request.PreviousNotePath??""))throw new ContractException("invalid_argument");
        string root=Path.GetFullPath(request.VaultRoot).TrimEnd(Path.DirectorySeparatorChar);
        string full=CatalogRules.NoteFile(root,request.NotePath??"");
        var snapshot=TextFiles.Read(TextFiles.Preview(root,full));
        using var writer=new FileStream(Path.Combine(Root,"writer.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
        using var c=Open();using var tx=c.BeginTransaction();Run(c,tx,PublicationSchema);
        string? source=Scalar(c,tx,"SELECT p.source_id FROM source_publications p JOIN sources s ON s.id=p.source_id JOIN revisions r ON r.id=s.revision_id WHERE p.vault_root=$root AND p.note_path=$old AND r.raw_hash=$sha ORDER BY p.rowid DESC LIMIT 1",("$root",root),("$old",request.PreviousNotePath!),("$sha",snapshot.RawHash));
        if(source==null)throw new ContractException("output_changed");
        if(File.Exists(CatalogRules.NoteFile(root,request.PreviousNotePath!)))throw new ContractException("output_changed");
        Run(c,tx,"UPDATE source_publications SET note_path=$new WHERE source_id=$id AND vault_root=$root AND note_path=$old",("$new",request.NotePath!),("$id",source),("$root",root),("$old",request.PreviousNotePath!));
        tx.Commit();return new { source_id=source,relocated=true };
    }

    public bool IsCurrent(string? sourceId,string? revisionId)
    {
        using var c=Open(readOnly:true);
        return Scalar(c,null,"SELECT id FROM sources WHERE id=$source AND revision_id=$revision AND withdrawn=0",("$source",sourceId??""),("$revision",revisionId??"")) != null;
    }

    private object Capture(CatalogRequest request)
    {
        if(request.NotePath?.StartsWith("MensLink/收藏/",StringComparison.Ordinal)==true) throw new ContractException("favorite_evidence_requires_review");
        if(string.IsNullOrWhiteSpace(request.VaultRoot)||string.IsNullOrWhiteSpace(request.NotePath)||!Guid.TryParse(request.TaskId,out _)) throw new ContractException("invalid_argument");
        using var c=Open(readOnly:true);
        string json=Scalar(c,null,"SELECT payload FROM refinement_tasks WHERE id=$id AND state IN ('queued','running')",("$id",request.TaskId!)) ?? throw new ContractException("refinement_changed");
        var task=Wire.Parse<JsonElement>(json);
        if(!task.TryGetProperty("vault_root",out var root)||root.GetString()!=request.VaultRoot||!task.GetProperty("manifest").EnumerateArray().Any(x=>x.GetProperty("path").GetString()==request.NotePath)) throw new ContractException("outside_scope");
        string full=Path.GetFullPath(Path.Combine(request.VaultRoot,request.NotePath));
        TextFiles.Guard(request.VaultRoot,full);
        var snapshot=TextFiles.Read(TextFiles.Preview(request.VaultRoot,full));
        if(snapshot.RawHash!=request.ExpectedSha256) throw new ContractException("changed_since_preview");
        string uri=new Uri(full).AbsoluteUri;
        if(Scalar(c,null,"SELECT name FROM sqlite_master WHERE name='source_publications'")!=null)
            uri=Scalar(c,null,"SELECT s.uri FROM sources s JOIN source_publications p ON p.source_id=s.id WHERE p.vault_root=$root AND p.note_path=$path ORDER BY p.rowid DESC LIMIT 1",("$root",Path.GetFullPath(request.VaultRoot).TrimEnd(Path.DirectorySeparatorChar)),("$path",request.NotePath))??uri;
        return ImportSnapshot(snapshot,uri,Path.GetFileNameWithoutExtension(full),false);
    }

    private static void SavePublication(SqliteConnection c,SqliteTransaction tx,CatalogRequest request,string sourceId,string revisionId)
    {
        Run(c,tx,PublicationSchema);
        Run(c,tx,"""
            INSERT INTO source_publications VALUES($source,$revision,$collection,$origin,$vault,$note,$sha)
            ON CONFLICT(source_id,revision_id) DO UPDATE SET note_path=excluded.note_path,note_sha256=excluded.note_sha256
            """,("$source",sourceId),("$revision",revisionId),("$collection",request.CollectionId!),
            ("$origin",request.Origin!),("$vault",request.VaultRoot!),("$note",request.NotePath!),("$sha",request.ExpectedSha256!));
    }
}
