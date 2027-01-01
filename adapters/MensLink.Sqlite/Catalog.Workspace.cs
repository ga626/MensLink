using System.Security.Cryptography;
using System.Text.Json;
using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed partial class Catalog
{
    private sealed record Shelf(string Id, string Path, string Project, bool Paused = false);
    private sealed record Binding(string SourceId, string RevisionId, string ShelfId, string Path, string Hash,
        string State, string Project, string[] Topics, string? Category = null, bool Starred = false,
        string? Grant = null, RangeLink[]? Links = null, string? MapIssue = null, string? Replacement = null,
        string? Note = null, string? NoteRevision = null, string? PriorRevision = null);
    private sealed record Insight(string Id, string SourceId, string RevisionId, string ChunkId, string Quote,
        string Text, string State, string? Scope = null, DateTimeOffset? ExpiresAt = null, DateTimeOffset? ApprovedAt = null,
        string? Supersedes = null);
    private sealed record Edge(string SourceId,string RevisionId,string OtherId,string OtherRevision,string Kind);
    private sealed class Workspace
    {
        public List<Shelf> Shelves { get; init; } = [];
        public Dictionary<string,Binding> Items { get; init; } = [];
        public Dictionary<string,Insight> Insights { get; init; } = [];
        public List<Edge> Edges { get; init; } = [];
        public Dictionary<string,string[]> Aliases { get; init; } = [];
        public bool SearchEnabled { get; set; } = true;
        public string? PairHash { get; set; }
        public string? PairFile { get; set; }
        public Dictionary<string,string> MappedHashes { get; init; } = [];
        public long Sequence { get; set; }
    }
    private static Workspace? LoadWorkspace(SqliteConnection c, SqliteTransaction tx) =>
        Scalar(c,tx,"SELECT value FROM meta WHERE key='workspace_v1'") is string json ? Wire.Parse<Workspace>(json) : null;
    private static void StoreWorkspace(SqliteConnection c, SqliteTransaction tx, Workspace w)
    {
        w.Sequence++;
        Run(c,tx,"INSERT OR REPLACE INTO meta VALUES('workspace_v1',$value)",("$value",Wire.Serialize(w)));
        Run(c,tx,"UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key IN ('generation','policy_epoch')");
    }
    private static bool Current(Binding b) => b.State=="ready" && InPlace.Inspect(b.Path).Hash==b.Hash;
    private static string RequiredText(string? s,int max=100) => !string.IsNullOrWhiteSpace(s) && s.Length<=max ? s.Trim() : throw new ContractException("invalid_argument");
    private static string[] Tags(string[]? values) => (values??[]).Length<=24 ? (values??[]).Select(x=>RequiredText(x)).Distinct().ToArray() : throw new ContractException("invalid_argument");
    private static bool Withdrawn(SqliteConnection c,SqliteTransaction tx,string id) => Scalar(c,tx,"SELECT withdrawn FROM sources WHERE id=$id",("$id",id))!="0";

    public async Task<string> Probe()
    {
        using var c=Open(readOnly:true);using var tx=c.BeginTransaction();
        string name=LoadWorkspace(c,tx)?.PairFile??throw new ContractException("pair_required");
        string file=Path.Combine(Root,name);TextFiles.Guard(Root,file);
        string? secret=Wire.Parse<JsonElement>(File.ReadAllText(file,System.Text.Encoding.UTF8)).GetProperty("pair").GetString();
        tx.Commit();return await ReadPipe.Call(new("status",LibraryId,Pair:secret));
    }

    public object Knowledge(KnowledgeRequest q)
    {
        if (q.Action=="read" && q.Read is not null) return Wire.Parse<JsonElement>(Read(q.Read,agent:false));
        if (q.Action=="rollback") return Rollback(q);
        using var writer=new FileStream(Path.Combine(Root,"writer.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
        using var c=Open(); using var tx=c.BeginTransaction();
        using var progress=q.Action is "confirm" or "refresh" or "resume" ?
            new FileStream(Path.Combine(Root,"index.active"),FileMode.Create,FileAccess.Write,FileShare.Read,1,FileOptions.DeleteOnClose) : null;
        var loaded=LoadWorkspace(c,tx);
        if(q.Action=="refresh" && loaded==null) return Describe(c,tx,new());
        var w=loaded??new();
        foreach (var b in w.Items.Values.ToArray())
            if (b.State!="withdrawn" && Withdrawn(c,tx,b.SourceId)) w.Items[b.SourceId]=b with {State="withdrawn", Grant=null};
        if(q.Expected!=null && q.Expected!=w.Sequence.ToString()) throw new ContractException("workspace_changed");
        if(q.Action is "preview" or "confirm")
        {
            string path=InPlace.Location(q.Path);
            if (InPlace.Under(path,Root)||InPlace.Under(Root,path)) throw new ContractException("outside_scope");
            var shelf=w.Shelves.Find(x=>InPlace.Same(x.Path,path) || q.SourceId!=null && InPlace.Under(path,x.Path));
            if (shelf==null && w.Shelves.Any(x=>InPlace.Under(path,x.Path)||InPlace.Under(x.Path,path))) throw new ContractException("overlapping_scope");
            if (shelf?.Paused==true) throw new ContractException("scope_paused");
            var files=InPlace.Scan(path);
            var token=InPlace.Digest(Wire.Serialize(new { library=Meta(c,"library_id",tx), w.Sequence,path,files, q.Project,q.SourceId,q.RevisionId }));
            if(q.Action=="preview") return new {token,files, missing=w.Items.Values.Where(b=>q.SourceId==null && b.ShelfId==shelf?.Id && !files.Any(f=>InPlace.Same(f.Path,b.Path))).Select(b=>b.Path),
                changes=files.Select(f=>new {f.Path,change=w.Items.Values.FirstOrDefault(b=>InPlace.Same(b.Path,f.Path)) is Binding b ? b.State=="withdrawn"?"withdrawn":b.Hash==f.Hash?"unchanged":"modified":"new"})};
            if(q.SourceId!=null && (files.Length!=1 || Directory.Exists(path))) throw new ContractException("relink_conflict");
            if (q.Token!=token) throw new ContractException("changed_since_preview");
            if(shelf==null)
            {
                shelf=new(Guid.NewGuid().ToString(),path,string.IsNullOrWhiteSpace(q.Project)?Path.GetFileName(path):RequiredText(q.Project));
                w.Shelves.Add(shelf);
            }
            if(q.SourceId!=null)
            {
                var moved=RequireBinding(w,q,false);
                var target=files.Length==1?files[0]:null;
                if(target==null || target.Hash!=moved.Hash || File.Exists(moved.Path) || Directory.Exists(moved.Path)
                    || w.Items.Values.Any(b=>InPlace.Same(b.Path,target.Path))) throw new ContractException("relink_conflict");
                w.Items[moved.SourceId]=moved with {Path=target.Path,ShelfId=shelf.Id,State="ready",Grant=null,Links=null};
                Run(c,tx,"UPDATE sources SET title=$title WHERE id=$id",("$title",Path.GetFileName(target.Path)),("$id",moved.SourceId));
            }
            Recheck(w,shelf.Id);
            Run(c,tx,"CREATE INDEX IF NOT EXISTS ix_chunk_range ON chunks(revision_id,start_char,end_char)");
            foreach(var f in files.Where(f=>f.Error==null))
            {
                var old=w.Items.Values.FirstOrDefault(b=>InPlace.Same(b.Path,f.Path));
                if(old?.State=="withdrawn" || old?.Hash==f.Hash) continue;
                var snap=TextFiles.Read(TextFiles.Preview(Path.GetDirectoryName(f.Path)!,f.Path));
                if(snap.RawHash!=f.Hash) throw new ContractException("changed_since_preview");
                string uri=old==null ? "indexed:"+Guid.NewGuid() : Scalar(c,tx,"SELECT uri FROM sources WHERE id=$id",("$id",old.SourceId))!;
                var saved=SaveSnapshot(c,tx,snap,uri,Path.GetFileName(f.Path),false);
                string id=(string)saved["source_id"]!,rev=(string)saved["revision_id"]!;
                w.Items[id]=old==null ? new(id,rev,shelf.Id,f.Path,f.Hash!,"ready",shelf.Project,KnowledgeText.Topics(snap.Text)) :
                    old with {RevisionId=rev,Hash=f.Hash!,State="ready",Grant=null,PriorRevision=old.RevisionId,Links=null};
            }
            if(!files.SequenceEqual(InPlace.Scan(path))) throw new ContractException("changed_since_preview");
            MapWorkspace(w);
            StoreWorkspace(c,tx,w); tx.Commit();
            return new {files,items=w.Items.Values.Where(x=>x.ShelfId==shelf.Id),shelf,w.Sequence};
        }
        if(q.Action=="list") return Describe(c,tx,w);
        if(q.Action is "pause" or "resume" or "forget")
        {
            int pos=w.Shelves.FindIndex(s=>s.Id==q.Id);
            if(pos<0) throw new ContractException("scope_missing");
            w.Shelves[pos]=w.Shelves[pos] with {Paused=q.Action!="resume"};
            if(q.Action=="forget") foreach(var b in w.Items.Values.Where(b=>b.ShelfId==q.Id).ToArray()) Revoke(c,tx,w,b);
            else Recheck(w,q.Id);
        }
        else if(q.Action=="refresh") Recheck(w,null);
        else if(q.Action=="pair")
        {
            string value=Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
            string name="pair-"+Guid.NewGuid().ToString("N")+".json";
            using var file=new FileStream(Path.Combine(Root,name),FileMode.CreateNew,FileAccess.Write,FileShare.None);
            JsonSerializer.Serialize(file,new {library_id=Meta(c,"library_id",tx),pair=value},Wire.Json);
            w.PairHash=InPlace.Digest(value);w.PairFile=name;
        }
        else if(q.Action=="unpair") {w.PairHash=null; w.PairFile=null;}
        else if(q.Action=="enable") w.SearchEnabled=q.Enabled??throw new ContractException("invalid_argument");
        else if(q.Action=="alias")
        {
            string key=RequiredText(q.Text);var tags=Tags(q.Topics);
            if(tags.Length==0) w.Aliases.Remove(key); else w.Aliases[key]=tags;
        }
        else EditKnowledge(c,tx,w,q);
        if (q.Action is "refresh" or "resume" or "forget" or "withdraw" or "pause") MapWorkspace(w);
        StoreWorkspace(c,tx,w);
        object result=Describe(c,tx,w);tx.Commit();return result;
    }

    private static void Recheck(Workspace w,string? shelf)
    {
        foreach(var b in w.Items.Values.Where(b=>b.State!="withdrawn" && (shelf==null || b.ShelfId==shelf)).ToArray())
        {
            bool paused=w.Shelves.First(s=>s.Id==b.ShelfId).Paused;
            var stamp=paused ? null : InPlace.Inspect(b.Path);
            string state=paused?"paused":stamp!.Error??(stamp.Hash==b.Hash?"ready":"changed");
            w.Items[b.SourceId]=b with {State=state,Grant=state=="ready" ? b.Grant : null};
        }
    }
    private static Binding RequireBinding(Workspace w,KnowledgeRequest q,bool verify=true)
    {
        if(!w.Items.TryGetValue(q.SourceId??"",out var b) || b.RevisionId!=q.RevisionId || b.State=="withdrawn" || verify && !Current(b))
            throw new ContractException("source_changed");
        return b;
    }
    private static void Revoke(SqliteConnection c,SqliteTransaction tx,Workspace w,Binding b)
    {
        Run(c,tx,"UPDATE sources SET withdrawn=1 WHERE id=$id",("$id",b.SourceId));
        w.Items[b.SourceId]=b with {Grant=null,State="withdrawn",Links=null};
    }
    private static void MapWorkspace(Workspace w)
    {
        var active=w.Items.Values.Where(Current).ToArray();
        var byPath=active.ToDictionary(b=>b.Path,StringComparer.OrdinalIgnoreCase);
        var links=new List<(string Id,RangeLink Link)>();
        foreach(var b in w.Items.Values.ToArray()) w.Items[b.SourceId]=b with {Links=null,MapIssue=null};
        foreach(var nav in active.Where(x=>x.Path.EndsWith(".md",StringComparison.OrdinalIgnoreCase)))
        {
            string dir=Path.GetDirectoryName(nav.Path)!;
            try
            {
                var source=TextFiles.Read(TextFiles.Preview(dir,nav.Path));
                if(source.RawHash!=nav.Hash) continue;
                var cache=new Dictionary<string,InPlace.BytePositions>();
                long remaining=128L*1024*1024,remainingInput=128L*1024*1024;
                foreach(var row in InPlace.MapRows(source.Text))
                {
                    string file=row.GetProperty("file").GetString()??"";
                    if(file.Length==0 || file.IndexOfAny(Path.GetInvalidFileNameChars())>=0 || !byPath.TryGetValue(Path.Combine(dir,file),out var target))
                        throw new ContractException("map_unresolved");
                    if(!cache.TryGetValue(target.Path,out var positions))
                    {
                        if(TextFiles.ReadOriginal(TextFiles.Preview(dir,target.Path),out var bytes).RawHash!=target.Hash) throw new ContractException("map_stale");
                        if((remainingInput-=bytes.Length)<0) throw new ContractException("map_target_limit");
                        cache[target.Path]=positions=new InPlace.BytePositions(bytes);
                    }
                    long length=(long)row.GetProperty("export_end").GetInt32()-row.GetProperty("export_start").GetInt32();
                    if(length<=0 || (remaining-=length)<0) throw new ContractException("map_byte_limit");
                    var link=InPlace.Map(row,positions,nav.SourceId,nav.RevisionId)??throw new ContractException("map_invalid");
                    links.Add((target.SourceId,link));
                }
            }
            catch(Exception e) when(e is ContractException or IOException or UnauthorizedAccessException or JsonException or KeyNotFoundException or InvalidOperationException or FormatException or ArgumentException)
            {
                links.RemoveAll(x=>x.Link.NavigationId==nav.SourceId);
                w.Items[nav.SourceId]=w.Items[nav.SourceId] with {MapIssue=e is ContractException ce?ce.Code:"map_invalid"};
            }
        }
        var rejected=new HashSet<string>();
        foreach(var group in links.GroupBy(x=>x.Id))
        {
            int last=0;
            foreach(var (_,p) in group.Distinct().OrderBy(x=>x.Link.ExportStart))
            {
                if(p.ExportStart<last) rejected.Add(group.Key);
                last=p.ExportEnd;
            }
        }
        foreach(var group in links.GroupBy(x=>(x.Link.SourceId,x.Link.VersionId,x.Link.TextVersionId)))
        {
            long last=0;
            foreach(var (_,p) in group.Distinct().OrderBy(x=>x.Link.RawStart))
            {
                if(p.RawStart<last) {foreach(var x in group) rejected.Add(x.Id);break;}
                last=p.RawEnd;
            }
        }
        foreach(var (id,p) in links)
        {
            string key=InPlace.Digest(Wire.Serialize(new {p.SourceId,p.VersionId,p.TextVersionId,p.RawStart,p.RawEnd}));
            if(w.MappedHashes.TryGetValue(key,out var oldHash) && oldHash!=p.PartSha256) rejected.Add(id);
            else if(!rejected.Contains(id)) w.MappedHashes[key]=p.PartSha256;
        }
        foreach(var group in links.GroupBy(x=>x.Id)) w.Items[group.Key]=rejected.Contains(group.Key)?
            w.Items[group.Key] with {MapIssue="map_conflict"}:w.Items[group.Key] with {Links=group.Select(x=>x.Link).Distinct().ToArray()};
    }

    // Restore overlays only for matching live versions. No grant, pairing, withdrawal or approval is restored.
    private object Rollback(KnowledgeRequest q)
    {
        _=new CatalogBackup(Root).Execute(new("verify",q.Id));
        using var writer=new FileStream(Path.Combine(Root,"writer.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
        using var old=new Catalog(Path.Combine(Root,"backups",q.Id!)).Open(readOnly:true);
        using var snapshot=old.BeginTransaction();using var c=Open();using var tx=c.BeginTransaction();
        if(Meta(old,"library_id",snapshot)!=Meta(c,"library_id",tx)) throw new ContractException("backup_invalid");
        var previous=LoadWorkspace(old,snapshot)??throw new ContractException("backup_invalid");
        var w=LoadWorkspace(c,tx)??throw new ContractException("workspace_changed");
        if(q.Expected!=w.Sequence.ToString()) throw new ContractException("workspace_changed");
        int restored=0;
        foreach(var b in w.Items.Values.ToArray())
            if(previous.Items.TryGetValue(b.SourceId,out var before) && before.RevisionId==b.RevisionId && Current(b) && !Withdrawn(c,tx,b.SourceId))
            {
                w.Items[b.SourceId]=b with {Category=before.Category,Topics=before.Topics,Project=before.Project,Starred=before.Starred,Note=before.Note,NoteRevision=before.NoteRevision};restored++;
            }
        StoreWorkspace(c,tx,w);tx.Commit();return new {restored, skipped=w.Items.Count-restored};
    }
}
