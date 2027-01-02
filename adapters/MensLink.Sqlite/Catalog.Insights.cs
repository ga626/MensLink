using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed partial class Catalog
{
    private object Describe(SqliteConnection c,SqliteTransaction tx,Workspace w,bool compact=false)
    {
        var valid=w.Items.Values.Where(Current).ToDictionary(b=>b.SourceId);
        Binding Present(Binding b)
        {
            if(!valid.ContainsKey(b.SourceId)) return b with {State=b.State=="ready"?"needs_check":b.State,Links=null};
            var links=b.Links?.Where(x=>valid.GetValueOrDefault(x.NavigationId)?.RevisionId==x.NavigationRevision).ToArray();
            return b with {Links=compact?null:links,LinkCount=links?.Length??0};
        }
        var insights=w.Insights.Values.Select(x=>new {entry=w.Items.GetValueOrDefault(x.SourceId)?.State=="withdrawn" ? x with {Quote="", Text=""} : x,
            validity=x.Invalidated && x.State is ("approved" or "candidate" or "reviewed")?"stale":x.State!="approved"?x.State:
            x.ExpiresAt<=DateTimeOffset.UtcNow?"expired":!valid.TryGetValue(x.SourceId,out var b)||b.RevisionId!=x.RevisionId||b.Replacement!=null?"stale":"current"}).ToArray();
        return new {library_id=Meta(c,"library_id",tx),w.Sequence,w.SearchEnabled,w.Shelves,w.Aliases,
            pair_file=PairPath(w),has_pair=w.PairHash!=null,w.AutoStart,
            readers=w.Readers.Select(r=>new {r.Id,r.Name,pair_file=PairPath(w,r)}).ToArray(),
            items=w.Items.Values.Select(Present).ToArray(),
            insights,edges=w.Edges.Select(e=>new {edge=e,current=valid.GetValueOrDefault(e.SourceId)?.RevisionId==e.RevisionId && valid.GetValueOrDefault(e.OtherId)?.RevisionId==e.OtherRevision}).ToArray()};
    }
    private static void EditKnowledge(SqliteConnection c,SqliteTransaction tx,Workspace w,KnowledgeRequest q)
    {
        if(q.Action is "approve" or "reject" or "revoke" or "review")
        {
            if(!w.Insights.TryGetValue(q.Id??"",out var entry)) throw new ContractException("memory_changed");
            if(q.Action=="revoke" && entry.State=="approved") {w.Insights[entry.Id]=entry with {State="revoked"};return;}
            if(entry.State is not ("candidate" or "reviewed") || q.Expected!=w.Sequence.ToString()) throw new ContractException("memory_changed");
            if(q.Action=="reject") {w.Insights[entry.Id]=entry with {State="rejected"};return;}
            var item=RequireBinding(w,q with {SourceId=entry.SourceId,RevisionId=entry.RevisionId});
            if(entry.Invalidated || item.Replacement!=null) throw new ContractException("memory_source_changed");
            if(q.Action=="review") {w.Insights[entry.Id]=entry with {Text=RequiredText(q.Text,4000),State="reviewed"};return;}
            if(entry.State!="reviewed") throw new ContractException("memory_review_required");
            DateTimeOffset? end=null;
            if(!string.IsNullOrWhiteSpace(q.ExpiresAt))
            {
                if(!DateTimeOffset.TryParse(q.ExpiresAt,out var date)||date<=DateTimeOffset.UtcNow) throw new ContractException("expiry_invalid");
                end=date;
            }
            if(q.OtherId!=null)
            {
                if(!w.Insights.TryGetValue(q.OtherId,out var prior)||prior.State!="approved") throw new ContractException("memory_changed");
                w.Insights[prior.Id]=prior with {State="superseded"};
            }
            w.Insights[entry.Id]=entry with {State="approved",Scope=RequiredText(q.Scope,500),ExpiresAt=end,ApprovedAt=DateTimeOffset.UtcNow,Supersedes=q.OtherId};return;
        }
        var b=RequireBinding(w,q,q.Action is not ("withdraw" or "deny"));
        switch(q.Action)
        {
            case "withdraw": Revoke(c,tx,w,b);return;
            case "grant": if(b.Replacement!=null) throw new ContractException("replacement_conflict"); b=b with {Grant=b.RevisionId};break;
            case "deny": b=b with {Grant=null};break;
            case "organize":
                if(q.Expected!=w.Sequence.ToString()) throw new ContractException("workspace_changed");
                b=b with {ManualTopics=b.ManualTopics || q.Topics!=null,Project=q.Project==null?b.Project:RequiredText(q.Project),Topics=q.Topics==null?b.Topics:Tags(q.Topics),
                    Category=q.Kind==null?b.Category:RequiredText(q.Kind),Starred=q.Enabled??b.Starred,
                    Note=q.Text==null?b.Note:q.Text.Length<=8000?q.Text:throw new ContractException("note_limit"),NoteRevision=q.Text==null?b.NoteRevision:b.RevisionId};break;
            case "relate":
                // Retiring a stale relation must not require re-authorizing the missing endpoint.
                if(q.Kind=="remove")
                {
                    if(w.Edges.RemoveAll(e=>e.SourceId==b.SourceId && e.OtherId==q.OtherId && e.OtherRevision==q.OtherRevision)==0)
                        throw new ContractException("source_changed");
                    if(b.Replacement==q.OtherId) b=b with {Replacement=null};
                    break;
                }
                var other=RequireBinding(w,q with {SourceId=q.OtherId,RevisionId=q.OtherRevision});
                if(other.SourceId==b.SourceId || q.Kind is not ("related" or "conflict" or "replaced_by" or "remove")) throw new ContractException("invalid_argument");
                w.Edges.RemoveAll(e=>e.SourceId==b.SourceId && e.OtherId==other.SourceId);
                if(q.Kind!="remove") w.Edges.Add(new(b.SourceId,b.RevisionId,other.SourceId,other.RevisionId,q.Kind));
                if(q.Kind=="replaced_by")
                {
                    if(other.Replacement!=null || b.Replacement!=null && b.Replacement!=other.SourceId) throw new ContractException("replacement_conflict");
                    Invalidate(w,b.SourceId);
                    b=b with {Replacement=other.SourceId,Grant=null,Readers=null};
                }
                else if(b.Replacement==other.SourceId) b=b with {Replacement=null};
                break;
            case "extract":
                if(b.Replacement!=null) throw new ContractException("memory_source_changed");
                if(w.Insights.Values.Any(x=>x.ChunkId==q.ChunkId && x.SourceId==b.SourceId && !x.Invalidated && x.State is ("candidate" or "reviewed"))) return;
                string quote=Scalar(c,tx,"SELECT text FROM chunks WHERE id=$id AND revision_id=$rev",("$id",q.ChunkId??""),("$rev",b.RevisionId))??throw new ContractException("source_changed");
                string id=Guid.NewGuid().ToString();
                w.Insights[id]=new(id,b.SourceId,b.RevisionId,q.ChunkId!,quote,KnowledgeText.Summary(quote),"candidate");break;
            default:throw new ContractException("invalid_argument");
        }
        w.Items[b.SourceId]=b;
    }
}
