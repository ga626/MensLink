using System.Text.Json;
using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed partial class Catalog
{
    private sealed record Shelf(string Id, string Path, string Project, bool Paused = false, bool Follow = false, bool MarkdownOnly = false, string? DirectoryId = null);
    private sealed record Binding(string SourceId, string RevisionId, string ShelfId, string Path, string Hash,
        string State, string Project, string[] Topics, string? Category = null, bool Starred = false,
        string? Grant = null, RangeLink[]? Links = null, string? MapIssue = null, string? Replacement = null,
        string? Note = null, string? NoteRevision = null, string? PriorRevision = null, bool ManualTopics = false, int LinkCount = 0, string[]? Readers = null);
    private sealed record Insight(string Id, string SourceId, string RevisionId, string ChunkId, string Quote,
        string Text, string State, string? Scope = null, DateTimeOffset? ExpiresAt = null, DateTimeOffset? ApprovedAt = null,
        string? Supersedes = null, bool Invalidated = false);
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
        public List<Reader> Readers { get; init; } = [];
        public bool AutoStart { get; set; }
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
    internal static bool AvailableEvidence(SqliteConnection c,SqliteTransaction tx,string source,string revision)
    {
        var item=LoadWorkspace(c,tx)?.Items.GetValueOrDefault(source);
        return item==null || item.RevisionId==revision && item.Replacement==null && Current(item);
    }
    private static bool Current(Binding b) => b.State=="ready" && InPlace.Inspect(b.Path).Hash==b.Hash;
    private static string RequiredText(string? s,int max=100) => !string.IsNullOrWhiteSpace(s) && s.Length<=max ? s.Trim() : throw new ContractException("invalid_argument");
    private static string[] Tags(string[]? values) => (values??[]).Length<=24 ? (values??[]).Select(x=>RequiredText(x)).Distinct().ToArray() : throw new ContractException("invalid_argument");
    private static bool Withdrawn(SqliteConnection c,SqliteTransaction tx,string id) => Scalar(c,tx,"SELECT withdrawn FROM sources WHERE id=$id",("$id",id))!="0";

    private string? PairPath(Workspace w,Reader? reader=null)
    {
        if((reader?.File??w.PairFile) is not string name || name.Length!=42 || !name.StartsWith("pair-",StringComparison.Ordinal) ||
            !name.EndsWith(".json",StringComparison.Ordinal) || !Guid.TryParseExact(name[5..^5],"N",out _)) return null;
        string file=Path.Combine(Root,name);
        try
        {
            TextFiles.Guard(Root,file);
            if(!File.Exists(file) || new FileInfo(file).Length>1024) return null;
            var json=Wire.Parse<JsonElement>(File.ReadAllText(file,System.Text.Encoding.UTF8));
            return json.TryGetProperty("pair",out var key) && key.GetString() is string secret && InPlace.Digest(secret)==(reader?.Hash??w.PairHash) ? file : null;
        }
        catch(Exception e) when(e is IOException or UnauthorizedAccessException or JsonException or ContractException or InvalidOperationException) { return null; }
    }

    private static void Invalidate(Workspace w,string source)
    {
        foreach(var x in w.Insights.Values.Where(x=>x.SourceId==source).ToArray()) w.Insights[x.Id]=x with {Invalidated=true};
    }

    public async Task<string> Probe(string? id=null)
    {
        using var c=Open(readOnly:true);using var tx=c.BeginTransaction();
        var workspace=LoadWorkspace(c,tx)??new();
        string file=PairPath(workspace,id==null?null:FindReader(workspace,id))??throw new ContractException("pair_required");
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
            new FileStream(Path.Combine(Root,"index.active"),FileMode.Create,FileAccess.Write,FileShare.Read|FileShare.Delete,1,FileOptions.DeleteOnClose) : null;
        var loaded=LoadWorkspace(c,tx);
        if(q.Action=="refresh" && loaded==null) return Describe(c,tx,new());
        var w=loaded??new();
        string? previousPair=null;
        var prior=q.Action=="refresh" ? Wire.Serialize(w) : null;
        foreach (var b in w.Items.Values.ToArray())
            if (b.State!="withdrawn" && Withdrawn(c,tx,b.SourceId)) w.Items[b.SourceId]=b with {State="withdrawn", Grant=null,Readers=null};
        if(q.Expected!=null && q.Expected!=w.Sequence.ToString()) throw new ContractException("workspace_changed");
        if(q.Action is "refresh" or "check_archive")
        {
            foreach(var archive in w.Shelves.Where(x=>x.Follow && !x.Paused && (q.Action=="refresh" || x.Id==q.Scope)).ToArray())
            {
                if(ArchivePresent(archive)) continue;
                w.Shelves[w.Shelves.IndexOf(archive)]=archive with {Follow=false,Paused=true};
                Recheck(w,archive.Id);
                if(q.Action=="check_archive")
                {
                    StoreWorkspace(c,tx,w);tx.Commit();
                    return new {stopped=true};
                }
            }
        }
        if(q.Action=="check_archive") return new {stopped=!w.Shelves.Any(x=>x.Follow && !x.Paused && x.Id==q.Scope)};
        if(q.Action is "preview" or "confirm")
        {
            string path=InPlace.Location(q.Path);
            if(q.Id!=null) return MoveDirectory(c,tx,w,q,path);
            if (InPlace.Under(path,Root)||InPlace.Under(Root,path)) throw new ContractException("outside_scope");
            var shelf=w.Shelves.Find(x=>InPlace.Same(x.Path,path) || q.SourceId!=null && InPlace.Under(path,x.Path));
            if (shelf==null && w.Shelves.Any(x=>InPlace.Under(path,x.Path)||InPlace.Under(x.Path,path))) throw new ContractException("overlapping_scope");
            if (shelf?.Paused==true) throw new ContractException("scope_paused");
            bool follow=q.Kind=="follow",sync=q.Kind=="sync";
            if((follow || sync) && (q.SourceId!=null || !Directory.Exists(path) || Directory.Exists(Path.Combine(path,".obsidian"))))
                throw new ContractException("archive_directory_required");
            if(sync && (shelf==null || !shelf.Follow || shelf.Id!=q.Scope)) throw new ContractException("scope_inactive");
            if(follow && shelf!=null && w.Items.Values.Any(x=>x.ShelfId==shelf.Id && !InPlace.Same(Path.GetExtension(x.Path),".md")))
                throw new ContractException("archive_directory_required");
            var directoryId=follow || sync ? TextFiles.DirectoryIdentity(path) : null;
            if(sync && directoryId!=shelf!.DirectoryId) throw new ContractException("scope_inactive");
            bool markdownOnly=follow || shelf?.MarkdownOnly==true;
            var files=InPlace.Scan(path,markdownOnly);
            var existing=w.Items.Values.ToDictionary(b=>b.Path,StringComparer.OrdinalIgnoreCase);
            var scanned=files.Select(f=>f.Path).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var legacy=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
            using(var cmd=Command(c,tx,"SELECT uri FROM sources WHERE uri LIKE 'file:%'"))
            using(var rows=cmd.ExecuteReader())
                while(rows.Read())
                {
                    var uri=new Uri(rows.GetString(0));
                    if(scanned.Contains(uri.LocalPath) && !legacy.TryAdd(uri.LocalPath,uri.AbsoluteUri)) throw new ContractException("source_identity_conflict");
                }
            var token=InPlace.Digest(Wire.Serialize(new { library=Meta(c,"library_id",tx), w.Sequence,path,files,directoryId,q.Kind,q.Scope,q.Project,q.SourceId,q.RevisionId }));
            var missing=w.Items.Values.Where(b=>q.SourceId==null && b.ShelfId==shelf?.Id && !scanned.Contains(b.Path)).ToArray();
            // Never claim a moved source automatically. A manual relink preserves its identity.
            var missingHashes=missing.Select(b=>b.Hash).ToHashSet();
            bool NeedsReview(FileStamp f)=>sync && !existing.ContainsKey(f.Path) && (legacy.ContainsKey(f.Path) || f.Hash!=null && missingHashes.Contains(f.Hash));
            bool Changed(FileStamp f)
            {
                var b=existing.GetValueOrDefault(f.Path);
                if(b==null) return f.Error==null && !NeedsReview(f);
                return b.State!="withdrawn" && (f.Error!=null ? b.State!=f.Error : b.State!="ready" || b.Hash!=f.Hash);
            }
            if(q.Action=="preview") return new {token,files, missing=missing.Select(b=>b.Path),
                pending=files.Count(Changed)+missing.Count(b=>b.State is not ("withdrawn" or "source_unavailable")),
                review=files.Count(f=>f.Error!=null || NeedsReview(f)),
                changes=files.Select(f=>new {f.Path,change=existing.GetValueOrDefault(f.Path) is Binding b ? b.State=="withdrawn"?"withdrawn":b.Hash==f.Hash?"unchanged":"modified":"new"})};
            if(q.SourceId!=null && (files.Length!=1 || Directory.Exists(path))) throw new ContractException("relink_conflict");
            if (q.Token!=token) throw new ContractException("changed_since_preview");
            if(shelf==null)
            {
                shelf=new(Guid.NewGuid().ToString(),path,string.IsNullOrWhiteSpace(q.Project)?Path.GetFileName(path):RequiredText(q.Project));
                w.Shelves.Add(shelf);
            }
            if(follow)
            {
                int index=w.Shelves.IndexOf(shelf);
                shelf=shelf with {Follow=true,MarkdownOnly=true,DirectoryId=directoryId};
                w.Shelves[index]=shelf;
            }
            if(q.SourceId!=null)
            {
                var moved=RequireBinding(w,q,false);
                var target=files.Length==1?files[0]:null;
                if(target==null || target.Hash!=moved.Hash || File.Exists(moved.Path) || Directory.Exists(moved.Path)
                    || w.Items.Values.Any(b=>InPlace.Same(b.Path,target.Path))) throw new ContractException("relink_conflict");
                w.Items[moved.SourceId]=moved with {Path=target.Path,ShelfId=shelf.Id,State="ready",Grant=null,Readers=null,Links=null};
                Run(c,tx,"UPDATE sources SET title=$title WHERE id=$id",("$title",Path.GetFileName(target.Path)),("$id",moved.SourceId));
            }
            Recheck(w,shelf.Id);
            existing=w.Items.Values.ToDictionary(b=>b.Path,StringComparer.OrdinalIgnoreCase);
            Run(c,tx,"CREATE INDEX IF NOT EXISTS ix_chunk_range ON chunks(revision_id,start_char,end_char)");
            int completed=0;
            foreach(var f in files)
            {
                if(progress!=null)
                {
                    progress.Position=0;
                    progress.Write(BitConverter.GetBytes(completed++));progress.Write(BitConverter.GetBytes(files.Length));progress.Flush();
                }
                if(f.Error!=null || NeedsReview(f)) continue;
                var old=existing.GetValueOrDefault(f.Path);
                if(old?.State=="withdrawn" || old?.Hash==f.Hash) continue;
                var snap=TextFiles.Read(TextFiles.Preview(Path.GetDirectoryName(f.Path)!,f.Path));
                if(snap.RawHash!=f.Hash) throw new ContractException("changed_since_preview");
                string uri=old==null ? legacy.GetValueOrDefault(f.Path)??"indexed:"+Guid.NewGuid() : Scalar(c,tx,"SELECT uri FROM sources WHERE id=$id",("$id",old.SourceId))!;
                if(old==null && legacy.ContainsKey(f.Path))
                {
                    var priorId=Scalar(c,tx,"SELECT id FROM sources WHERE uri=$uri",("$uri",uri))!;
                    if(w.Items.ContainsKey(priorId)) throw new ContractException("source_identity_conflict");
                    Run(c,tx,"UPDATE sources SET agent_allowed=0 WHERE id=$id",("$id",priorId));
                }
                if(old!=null) Invalidate(w,old.SourceId);
                var saved=SaveSnapshot(c,tx,snap,uri,Path.GetFileName(f.Path),false);
                string id=(string)saved["source_id"]!,rev=(string)saved["revision_id"]!;
                w.Items[id]=old==null ? new(id,rev,shelf.Id,f.Path,f.Hash!,"ready",shelf.Project,KnowledgeText.Topics(snap.Text)) :
                    old with {RevisionId=rev,Hash=f.Hash!,Topics=old.ManualTopics||old.Category!=null?old.Topics:KnowledgeText.Topics(snap.Text),State="ready",Grant=null,Readers=null,PriorRevision=old.RevisionId,Links=null};
            }
            if(directoryId!=null && directoryId!=TextFiles.DirectoryIdentity(path)) throw new ContractException("changed_since_preview");
            if(!files.SequenceEqual(InPlace.Scan(path,markdownOnly))) throw new ContractException("changed_since_preview");
            MapWorkspace(w);
            StoreWorkspace(c,tx,w); tx.Commit();
            if(q.Compact) return new {shelf,w.Sequence};
            return new {files,items=w.Items.Values.Where(x=>x.ShelfId==shelf.Id),shelf,w.Sequence};
        }
        if(q.Action=="list") return Describe(c,tx,w,q.Compact);
        if(q.Action is "pause" or "resume" or "forget")
        {
            int pos=w.Shelves.FindIndex(s=>s.Id==q.Id);
            if(pos<0) throw new ContractException("scope_missing");
            w.Shelves[pos]=w.Shelves[pos] with {Paused=q.Action!="resume",Follow=q.Action=="forget"?false:w.Shelves[pos].Follow};
            if(q.Action=="forget") foreach(var b in w.Items.Values.Where(b=>b.ShelfId==q.Id).ToArray()) Revoke(c,tx,w,b);
            else Recheck(w,q.Id);
        }
        else if(q.Action=="refresh") Recheck(w,null);
        else if(q.Action is "pair" or "unpair" or "connect" or "disconnect" or "autostart" or "allow_reader" or "deny_reader")
            previousPair=ManageReaders(c,tx,w,q);
        else if(q.Action=="unfollow")
        {
            int pos=w.Shelves.FindIndex(x=>x.Id==q.Id && x.Follow);
            if(pos<0 || q.Expected!=w.Sequence.ToString()) throw new ContractException("workspace_changed");
            w.Shelves[pos]=w.Shelves[pos] with {Follow=false};
        }
        else if(q.Action=="enable") w.SearchEnabled=q.Enabled??throw new ContractException("invalid_argument");
        else if(q.Action=="alias")
        {
            string key=RequiredText(q.Text);var tags=Tags(q.Topics);
            if(tags.Length==0) w.Aliases.Remove(key); else w.Aliases[key]=tags;
        }
        else EditKnowledge(c,tx,w,q);
        if (q.Action is "refresh" or "resume" or "forget" or "withdraw" or "pause") MapWorkspace(w);
        if(prior==null || prior!=Wire.Serialize(w)) StoreWorkspace(c,tx,w);
        object result=Describe(c,tx,w,q.Compact);tx.Commit();
        if(previousPair!=null)
        {
            try { File.Delete(previousPair); }
            catch(Exception e) when(e is IOException or UnauthorizedAccessException) { /* Superseded credential is already invalid. */ }
        }
        return result;
    }

    private object MoveDirectory(SqliteConnection c,SqliteTransaction tx,Workspace w,KnowledgeRequest q,string path)
    {
        int pos=w.Shelves.FindIndex(s=>s.Id==q.Id);
        if(pos<0 || w.Shelves[pos].Paused || q.SourceId!=null || !Directory.Exists(path) ||
           InPlace.Under(path,Root) || InPlace.Under(Root,path) || w.Shelves.Any(s=>InPlace.Under(path,s.Path)||InPlace.Under(s.Path,path)))
            throw new ContractException("relink_conflict");
        var shelf=w.Shelves[pos];
        var before=w.Items.Values.Where(b=>b.ShelfId==q.Id).ToArray();
        if(before.Length==0 || before.Any(b=>!InPlace.Under(b.Path,shelf.Path)||InPlace.Same(b.Path,shelf.Path)))
            throw new ContractException("relink_conflict");
        void CheckOld()
        {
            try { File.GetAttributes(shelf.Path);throw new ContractException("relink_conflict"); }
            catch(FileNotFoundException) { }
            catch(DirectoryNotFoundException) { }
        }
        CheckOld();
        var files=InPlace.Scan(path,shelf.MarkdownOnly);
        var targets=files.ToDictionary(x=>x.Path,StringComparer.OrdinalIgnoreCase);
        if(files.Length!=before.Length || files.Any(f=>f.Error!=null)) throw new ContractException("relink_conflict");
        foreach(var b in before)
        {
            string next=Path.Combine(path,Path.GetRelativePath(shelf.Path,b.Path));
            if(!targets.TryGetValue(next,out var f) || f.Hash!=b.Hash) throw new ContractException("relink_conflict");
            w.Items[b.SourceId]=b with {Path=f.Path,Grant=null,Readers=null,Links=null,State=b.State=="withdrawn"?b.State:"ready"};
        }
        string token=InPlace.Digest(Wire.Serialize(new { library=Meta(c,"library_id",tx),w.Sequence,path,files,q.Id }));
        if(q.Action=="preview") return new {token,files,missing=Array.Empty<string>(),changes=files.Select(f=>new {f.Path,change="moved"})};
        if(q.Token!=token || !files.SequenceEqual(InPlace.Scan(path,shelf.MarkdownOnly))) throw new ContractException("changed_since_preview");
        CheckOld();w.Shelves[pos]=shelf with {Path=path,Follow=false,DirectoryId=null};
        MapWorkspace(w);StoreWorkspace(c,tx,w);tx.Commit();return new {w.Sequence,moved=files.Length};
    }

    private static bool ArchivePresent(Shelf archive)
    {
        string root=archive.Path;
        try
        {
            return Directory.Exists(root) && InPlace.Same(InPlace.Location(root),root)
                && !Directory.Exists(Path.Combine(root,".obsidian")) && archive.DirectoryId==TextFiles.DirectoryIdentity(root);
        }
        catch(Exception e) when(e is ContractException or IOException or UnauthorizedAccessException) { return false; }
    }

    private static void Recheck(Workspace w,string? shelf)
    {
        foreach(var b in w.Items.Values.Where(b=>b.State!="withdrawn" && (shelf==null || b.ShelfId==shelf)).ToArray())
        {
            bool paused=w.Shelves.First(s=>s.Id==b.ShelfId).Paused;
            var stamp=paused ? null : InPlace.Inspect(b.Path);
            string state=paused?"paused":stamp!.Error??(stamp.Hash==b.Hash?"ready":"changed");
            w.Items[b.SourceId]=b with {State=state,Grant=state=="ready" ? b.Grant : null,Readers=state=="ready" ? b.Readers : null};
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
        Invalidate(w,b.SourceId);
        w.Items[b.SourceId]=b with {Grant=null,Readers=null,State="withdrawn",Links=null};
        foreach(var target in w.Items.Values.Where(x=>x.Links?.Any(l=>l.NavigationId==b.SourceId)==true).ToArray())
            w.Items[target.SourceId]=target with {Links=target.Links!.Where(l=>l.NavigationId!=b.SourceId).ToArray()};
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
                w.Items[b.SourceId]=b with {Category=before.Category,Topics=before.Topics,Project=before.Project,Starred=before.Starred,Note=before.Note,ManualTopics=before.ManualTopics,NoteRevision=before.NoteRevision};restored++;
            }
        StoreWorkspace(c,tx,w);tx.Commit();return new {restored, skipped=w.Items.Count-restored};
    }
}
