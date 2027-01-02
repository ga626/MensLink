using System.Text;
using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed partial class Catalog
{
    private sealed record Document(string Id,string Revision,string Title,string Captured,string Text,Binding? Binding)
    {
        private Heading[]? outline;
        public Heading[] Headings => outline??=KnowledgeText.Outline(Text);
        public int MapStart {get;}=MapBoundary(Text);
        public int Length {get;}=Wire.Length(Text);
        private static int MapBoundary(string text)
        {
            int pos=text.LastIndexOf("```kr-source-map-v1\n",StringComparison.Ordinal);
            return pos>=0 && text.TrimEnd().EndsWith("```",StringComparison.Ordinal)?Wire.Length(text[..pos]):int.MaxValue;
        }
    }
    private sealed record Passage(Document Doc,Dictionary<string,object?> Hit,int Start,int End,string Text);
    private static string CursorKey(ReadRequest q,string epoch,string generation,bool agent,string scope) =>
        InPlace.Digest(Wire.Serialize(new {request=q with {Cursor=null,Pair=null},epoch,generation,agent,scope}));
    private static int Offset(string? cursor,string key)
    {
        if(cursor==null) return 0;
        string[] parts=cursor.Split(':');
        if(parts.Length!=2 || parts[0]!=key || !int.TryParse(parts[1],out int n) || n<0) throw new ContractException("cursor_expired");
        return n;
    }
    private static DateTimeOffset? Date(string? value) => value==null?null:DateTimeOffset.TryParse(value,out var d)?d:throw new ContractException("invalid_argument");
    private string ReadWorkspace(SqliteConnection c,SqliteTransaction tx,Workspace? workspace,ReadRequest q,bool agent,
        Dictionary<string,object?> response,string select,string epoch)
    {
        var w=workspace??new();
        Reader? reader=null;
        if(agent && (workspace!=null || q.Pair!=null))
        {
            string digest=InPlace.Digest(q.Pair??throw new ContractException("pair_required"));
            if(digest!=w.PairHash)
                reader=w.Readers.Find(r=>r.Hash==digest)??throw new ContractException("pair_required");
            if(PairPath(w,reader)==null) throw new ContractException("pair_required");
        }
        if(q.Operation is not ("status" or "fetch" or "search") || q.Limit is <1 or >Wire.MaxLimit || q.Mode is not (null or "hybrid" or "lexical" or "semantic") || q.OutlinePage<0) throw new ContractException("invalid_argument");
        if(q.EndChar!=null && q.Operation!="fetch") throw new ContractException("invalid_argument");
        if(q.Operation!="status" && !w.SearchEnabled) throw new ContractException("search_disabled");
        if(q.Operation=="fetch" && (!Guid.TryParse(q.SourceId,out _)||!Guid.TryParse(q.RevisionId,out _)||!Guid.TryParse(q.ChunkId,out _))) throw new ContractException("invalid_argument");
        var docs=new Dictionary<string,Document>();var verified=new Dictionary<string,Binding>();int pending=0;
        string generation=Meta(c,"generation",tx);
        var since=Date(q.Since);var until=Date(q.Until);
        if(since>until) throw new ContractException("invalid_argument");
        using(var cmd=Command(c,tx,"""
            SELECT s.id,s.title,s.agent_allowed,r.id,r.captured_at,r.text FROM sources s JOIN revisions r ON r.source_id=s.id
            WHERE s.withdrawn=0 AND (($fetch=0 AND r.id=s.revision_id) OR ($fetch=1 AND (r.id=s.revision_id OR (r.id=$rev AND s.id=$id)))) ORDER BY s.id
            """))
        {
            cmd.Parameters.AddWithValue("$fetch",q.Operation=="fetch"?1:0);cmd.Parameters.AddWithValue("$rev",q.RevisionId??"");cmd.Parameters.AddWithValue("$id",q.SourceId??"");
            using var rows=cmd.ExecuteReader();
            while(rows.Read())
            {
                string id=rows.GetString(0),rev=rows.GetString(3),captured=rows.GetString(4);
                var b=w.Items.GetValueOrDefault(id);
                if(reader!=null)
                {
                    if(b==null || b.RevisionId!=rev || b.Readers?.Contains(reader.Id)!=true) continue;
                }
                else if(agent && (b==null ? !rows.GetBoolean(2) : b.Grant!=rev || rev!=b.RevisionId)) continue;
                if(b!=null)
                {
                    if(!Current(b)) { pending++;continue; }
                    verified[id]=b;
                }
                if(q.SourceId!=null && q.SourceId!=id || q.Operation=="fetch" && rev!=q.RevisionId || q.Operation=="search" && b?.Replacement!=null) continue;
                if(q.Project!=null && b?.Project!=q.Project || q.Topic!=null && b?.Topics.Contains(q.Topic)!=true && b?.Category!=q.Topic || Date(captured)<since || Date(captured)>until) continue;
                string text=q.Operation=="status"?"":rows.GetString(5);
                // A grant to the navigation prose does not grant raw machine metadata for all siblings.
                if(agent && text.Contains("```kr-source-map-",StringComparison.Ordinal))
                {
                    int fence=text.IndexOf("```kr-source-map-",StringComparison.Ordinal);
                    text=text[..fence];
                }
                docs[id]=new(id,rev,rows.GetString(1),captured,text,b);
            }
        }
        string key=CursorKey(q,epoch,generation,agent,InPlace.Digest(reader?.Id+":"+string.Join(',',docs.Keys)));
        response["index_state"]=!w.SearchEnabled?"disabled":pending>0?"needs_check":docs.Count>0?"ready":
            Scalar(c,tx,"SELECT 1 FROM sources WHERE withdrawn=0 LIMIT 1")==null?"not_indexed":"no_visible_sources";
        if(File.Exists(Path.Combine(Root,"index.active")))
        {
            response["index_state"]="indexing";
            if(!agent && q.Operation=="status")
            {
                try
                {
                    using var file=new FileStream(Path.Combine(Root,"index.active"),FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);
                    using var buffer=new BinaryReader(file);
                    response["progress"]=new {processed=buffer.ReadInt32(),total=buffer.ReadInt32()};
                }
                catch(IOException) { /* finalizing, refreshing or already committed */ }
            }
            response["coverage_gaps"]=new[]{"indexing"};
        }
        response["result_status"]="evidence_candidates";
        if(pending>0) response["coverage_gaps"]=new[]{"stale_or_paused"};
        if(q.Operation=="status")
        {
            response["source_count"]=docs.Count;response["pending_count"]=pending;
            response["capabilities"]=new[]{"md_utf8","txt_utf8","lexical","local_concepts","cursor","outline","continuous_text","source_map_v1"};
            response["paired"]=PairPath(w,reader)!=null;
            if(reader!=null) response["connection_id"]=reader.Id;
        }
        else if(q.Operation=="fetch")
        {
            if(!docs.TryGetValue(q.SourceId!,out var doc)) throw new ContractException("version_not_found_or_not_authorized");
            using var cmd=Command(c,tx,select+" WHERE s.id=$id AND r.id=$rev AND ch.id=$chunk");
            cmd.Parameters.AddWithValue("$id",doc.Id);cmd.Parameters.AddWithValue("$rev",doc.Revision);cmd.Parameters.AddWithValue("$chunk",q.ChunkId);
            using var row=cmd.ExecuteReader();if(!row.Read()) throw new ContractException("version_not_found_or_not_authorized");
            var hit=Hit(row); if(agent) hit["source_uri"]="menslink:"+doc.Id;
            FetchPage(c,tx,doc,hit,q,response,key,verified);
        }
        else SearchPage(c,tx,docs,w,q,agent,select,response,key,verified);
        string result=Wire.Budget(response,q.MaxChars);tx.Commit();
        if(verified.Values.Any(b=>!Current(b)) || Meta(c,"policy_epoch")!=epoch || Meta(c,"generation")!=generation) throw new ContractException("policy_changed");
        return result;
    }
    private static RangeLink[] Maps(Document doc,int start,int end,Dictionary<string,Binding> verified) =>
        doc.Binding?.RevisionId==doc.Revision ? (doc.Binding.Links??[]).Where(x=>x.StartChar<end && x.EndChar>start &&
            verified.GetValueOrDefault(x.NavigationId)?.RevisionId==x.NavigationRevision).ToArray() : [];

    private static void FetchPage(SqliteConnection c,SqliteTransaction tx,Document doc,Dictionary<string,object?> hit, ReadRequest q,
        Dictionary<string,object?> response,string key,Dictionary<string,Binding> verified)
    {
        var runes=doc.Text.EnumerateRunes().ToArray();
        int start=q.Cursor!=null?Offset(q.Cursor,key):q.StartChar??System.Text.Json.JsonSerializer.SerializeToElement(hit["locator"]).GetProperty("start_char").GetInt32();
        int stop=q.EndChar??runes.Length;
        if(q.EndChar!=null && q.StartChar==null || stop>runes.Length || start<0 || start>=stop) throw new ContractException("invalid_argument");
        int line=1+runes.AsSpan(0,start).Count(new Rune('\n'));
        response["hit"]=hit;response["total_chars"]=runes.Length;
        response["heading_count"]=doc.Headings.Length;
        if(q.OutlinePage is int page)
        {
            if(page>doc.Headings.Length/12) throw new ContractException("invalid_argument");
            response["headings"]=doc.Headings.Skip(page*12).Take(12).ToArray();
            response["next_outline_page"]=doc.Headings.Length>(page+1)*12?page+1:null;
        }
        response["section"]=doc.Headings.LastOrDefault(h=>h.StartChar<=start);
        int n=q.StartChar==null&&q.Cursor==null?Math.Min(stop-start,Wire.Length((string)hit["excerpt"]!)):Math.Min(q.MaxChars,stop-start);
        var nextParts=verified.Values.SelectMany(b=>(b.Links??[]).Where(x=>verified.GetValueOrDefault(x.NavigationId)?.RevisionId==x.NavigationRevision)
            .Select(x=>(Binding:b,Part:x))).ToLookup(x=>(x.Part.SourceId,x.Part.VersionId,x.Part.TextVersionId,x.Part.RawStart));
        while(n>0)
        {
            string excerpt=string.Concat(runes.Skip(start).Take(n).Select(r=>r.ToString()));int end=start+n;
            hit["excerpt"]=excerpt;hit["locator"]=new {kind="text",start_char=start,end_char=end,line_start=line,line_end=line+excerpt.Count(ch=>ch=='\n')};
            hit["citation"]=$"menslink:{doc.Id}/{doc.Revision}/{q.ChunkId}#chars={start}-{end}";
            var ranges=Maps(doc,start,end,verified);
            hit["source_ranges"]=ranges;
            var continuations=new List<object>();
            foreach(var part in ranges)
            {
                if(part.EndChar>end) continue;
                foreach(var (next,sibling) in nextParts[(part.SourceId,part.VersionId,part.TextVersionId,part.RawEnd)])
                {
                    string? chunk=Scalar(c,tx,"SELECT id FROM chunks WHERE revision_id=$rev AND start_char<=$pos AND end_char>$pos ORDER BY start_char DESC LIMIT 1",("$rev",next.RevisionId),("$pos",sibling.StartChar));
                    if(chunk!=null) continuations.Add(new {origin=part.SourceId,raw_start=sibling.RawStart,next.SourceId,next.RevisionId,chunk_id=chunk,start_char=sibling.StartChar});
                }
            }
            hit["continuations"]=continuations;
            response["has_more"]=response["truncated"]=end<stop;response["next_cursor"]=end<stop?$"{key}:{end}":null;
            int excess=Wire.Length(Wire.Serialize(response))-q.MaxChars;
            if(excess<=0)
            {
                if(q.EndChar!=null && end!=stop) throw new ContractException("budget_too_small");
                return;
            }
            n=Math.Max(n/2,n-excess-5);
        }
        throw new ContractException("budget_too_small");
    }
    private static void SearchPage(SqliteConnection c,SqliteTransaction tx, Dictionary<string,Document> docs,
        Workspace w,ReadRequest q,bool agent,string select,Dictionary<string,object?> response,string key,Dictionary<string,Binding> verified)
    {
        if(string.IsNullOrWhiteSpace(q.Query)||Wire.Length(q.Query)>Wire.MaxQueryCodePoints) throw new ContractException("invalid_argument");
        string query=q.Query.Trim();string mode=q.Mode??"hybrid";
        var terms=KnowledgeText.Words(query);
        var topics=KnowledgeText.Topics(query);
        var aliases=agent?Array.Empty<string>():KnowledgeText.Expand(query,w.Aliases);
        var data=new List<Passage>();
        // Use FTS for exact phrases. A machine navigation appendix can still match
        // literally, but must never train the context vector or swamp the ranking.
        bool useFts=mode=="lexical" && Wire.Length(query)>=3 && !query.Contains('\0');
        string condition=useFts?" AND ch.id IN (SELECT chunk_id FROM chunk_fts WHERE chunk_fts MATCH $phrase)":"";
        using(var cmd=Command(c,tx,select+" WHERE s.withdrawn=0 AND r.id=s.revision_id"+condition+" ORDER BY s.id,ch.start_char"))
        {
            if(useFts) cmd.Parameters.AddWithValue("$phrase","\""+query.Replace("\"","\"\"")+"\"");
            using var row=cmd.ExecuteReader();
            while(row.Read())
            {
                if(!docs.TryGetValue(row.GetString(0),out var d)) continue;
                int start=row.GetInt32(10);string text=row.GetString(9);
                if((mode=="lexical" || start>=d.MapStart) && !text.Contains(query,StringComparison.OrdinalIgnoreCase)) continue;
                var hit=Hit(row);int end=row.GetInt32(11);
                if(agent && end>d.Length)
                {
                    if(start>=d.Length) continue;
                    text=Wire.Slice(text,d.Length-start);end=d.Length;
                    if(mode=="lexical" && !text.Contains(query,StringComparison.OrdinalIgnoreCase)) continue;
                    hit["excerpt"]=text;
                    hit["locator"]=new {kind="text",start_char=start,end_char=end,line_start=row.GetInt32(12),line_end=row.GetInt32(12)+text.Count(ch=>ch=='\n')};
                    hit["citation"]=$"menslink:{d.Id}/{d.Revision}/{row.GetString(8)}#chars={start}-{end}";
                }
                data.Add(new(d,hit,start,end,text));
            }
        }
        bool Has(string body,string term)=>body.Contains(term,StringComparison.OrdinalIgnoreCase);
        var weights=terms.ToDictionary(t=>t,t=>1+Math.Log((data.Count+1.0)/(1+data.Count(p=>Has(p.Text,t)))));
        double total=Math.Max(1,weights.Values.Sum());
        var scored=new List<(Passage P,double Score,int Position,string Reason)>();
        var occurrences=new HashSet<(string,int)>();
        var distribution=mode=="lexical" ? new double[data.Count] : KnowledgeText.Distribution(query,data.Select(p=>p.Start>=p.Doc.MapStart?"":p.Text).ToArray());
        for(int index=0;index<data.Count;index++)
        {
            var p=data[index];
            int first=p.Text.IndexOf(query,StringComparison.OrdinalIgnoreCase);
            int location=p.Start;
            if(first>=0)
            {
                location+=Wire.Length(p.Text[..first]);
                if(!occurrences.Add((p.Doc.Id,location)))
                {
                    int fresh=p.Text.IndexOf(query,first+query.Length,StringComparison.OrdinalIgnoreCase);
                    if(fresh<0) continue;
                    location=p.Start+Wire.Length(p.Text[..fresh]);occurrences.Add((p.Doc.Id,location));
                }
            }
            double token=weights.Where(x=>Has(p.Text,x.Key)).Sum(x=>x.Value)/total;
            var features=mode=="lexical"||topics.Length==0?Array.Empty<string>():KnowledgeText.Topics(p.Text);
            double similarity=topics.Intersect(features).Count()/Math.Sqrt(Math.Max(1,topics.Length*features.Length));
            bool alias=aliases.Any(x=>Has(p.Text,x));
            bool label=p.Doc.Binding is Binding b && (b.Topics.Any(t=>Has(query,t))||b.Category!=null&&Has(query,b.Category));
            double lexical=first>=0?4:token>=0.28?token:0;
            double concept=(alias?1.8:0)+similarity+(label?0.4:0)+0.65*distribution[index];
            double score=mode switch {"lexical"=>first>=0?4:0,"semantic"=>concept,_=>lexical+concept};
            if(score==0) continue;
            if(Has(p.Doc.Title,query)) score+=0.3;
            if(!agent && p.Doc.Binding?.Starred==true) score+=0.15;
            scored.Add((p,score,location,mode!="semantic"&&first>=0?"exact":alias?"alias":similarity>0?"concept":label?"topic":distribution[index]>0?"shared_context":"terms"));
        }
        var ranked=scored.OrderByDescending(x=>x.Score).ThenBy(x=>x.P.Doc.Id,StringComparer.Ordinal).ThenBy(x=>x.P.Start).ToArray();
        int offset=Offset(q.Cursor,key);
        if(offset>ranked.Length) throw new ContractException("cursor_expired");
        int memoryCount=0;
        if(!agent && q.Project!=null)
        {
            var memories=w.Insights.Values.Where(x=>!x.Invalidated && x.State=="approved" && x.Scope==q.Project && (x.ExpiresAt==null || x.ExpiresAt>DateTimeOffset.UtcNow) &&
                docs.GetValueOrDefault(x.SourceId)?.Revision==x.RevisionId && Has(x.Text,query)).Take(5)
                .Select(x=>new {x.Id,x.Scope,x.SourceId,x.RevisionId,x.ChunkId,excerpt=Wire.Slice(x.Text,250),
                    start_char=int.Parse(Scalar(c,tx,"SELECT start_char FROM chunks WHERE id=$id",("$id",x.ChunkId))!)}).ToArray();
            memoryCount=memories.Length;
            response["memories"]=memories;
        }
        response["engine_mode"]=mode;response["ranking"]="literal_idf_local_concepts_v1";
        response["total_hits"]=ranked.Length; response["source_count"]=ranked.Select(x=>x.P.Doc.Id).Distinct().Count();
        var hits=new List<Dictionary<string,object?>>();response["hits"]=hits;
        response["result_status"]=ranked.Length+memoryCount==0?"insufficient_evidence":"evidence_candidates";
        response["reason_codes"]=ranked.Length+memoryCount>0?Array.Empty<string>():new[]{(string)response["index_state"]! =="ready"?"no_hits":(string)response["index_state"]!};
        foreach(var (p,score,pos,reason) in ranked.Skip(offset).Take(q.Limit))
        {
            var hit=p.Hit;
            if(agent) hit["source_uri"]="menslink:"+p.Doc.Id;
            hit["score"]=Math.Round(score,4);hit["matched_by"]=reason;hit["match_char"]=pos;
            hit["section"]=p.Doc.Headings.LastOrDefault(h=>h.StartChar<=pos);
            hit["source_ranges"]=Maps(p.Doc,pos,pos+Math.Max(1,reason=="exact"?Wire.Length(query):1),verified);
            if(!agent && p.Doc.Binding is Binding b)
            {
                hit["project"]=b.Project;
                hit["conflicts"]=w.Edges.Where(e=>e.Kind=="conflict" && (e.SourceId==b.SourceId || e.OtherId==b.SourceId) &&
                    verified.GetValueOrDefault(e.SourceId)?.RevisionId==e.RevisionId && verified.GetValueOrDefault(e.OtherId)?.RevisionId==e.OtherRevision)
                    .Select(e=>e.SourceId==b.SourceId?e.OtherId:e.SourceId).ToArray();
            }
            hits.Add(hit);
        }
        while(true)
        {
            int next=offset+hits.Count;
            response["truncated"]=next<ranked.Length;response["next_cursor"]=next<ranked.Length?$"{key}:{next}":null;
            if(hits.Count==0 && offset<ranked.Length) throw new ContractException("budget_too_small");
            if(Wire.Length(Wire.Serialize(response))<=q.MaxChars || hits.Count==0) break;
            if(hits.Count==1)
            {
                var (passage,_,position,_)=ranked[offset];
                var hit=hits[0];
                int size=Wire.Length((string)hit["excerpt"]!)/2;
                if(size<Math.Max(1,Wire.Length(query))) throw new ContractException("budget_too_small");
                int begin=Math.Clamp(position-passage.Start-(size-Wire.Length(query))/2,0,passage.End-passage.Start-size);
                string prefix=Wire.Slice(passage.Text,begin);
                string slice=Wire.Slice(passage.Text[prefix.Length..],size);
                // Derive line numbers from immutable text even when the budget needs multiple reductions.
                int start=passage.Start+begin,end=start+size;
                int line=1+Wire.Slice(passage.Doc.Text,start).Count(ch=>ch=='\n');
                hit["excerpt"]=slice;hit["excerpt_truncated"]=true;
                hit["locator"]=new {kind="text",start_char=start,end_char=end,line_start=line,line_end=line+slice.Count(ch=>ch=='\n')};
                hit["citation"]=$"menslink:{passage.Doc.Id}/{passage.Doc.Revision}/{hit["chunk_id"]}#chars={start}-{end}";
            }
            else hits.RemoveAt(hits.Count-1);
        }
    }
}
