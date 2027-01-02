using System.Security.Cryptography;
using System.Text.Json;
using MensLink.Core;
using Microsoft.Data.Sqlite;

namespace MensLink.Sqlite;

public sealed partial class Catalog
{
    // A project name is a display label, never an access check. Only the paired reader
    // can present its identity. The default (legacy) channel is a separate principal.
    private sealed record Reader(string Id,string Name,string File,string Hash);
    private static Reader FindReader(Workspace w,string? id) =>
        w.Readers.Find(r=>r.Id==id) ?? throw new ContractException("pair_required");

    private static Binding WithoutReader(Binding b,string id) => b with
    {
        Readers=b.Readers?.Where(x=>x!=id).ToArray()
    };

    private string? ManageReaders(SqliteConnection c,SqliteTransaction tx,Workspace w,KnowledgeRequest q)
    {
        if(q.Action is not ("pair" or "unpair") && q.Expected!=w.Sequence.ToString())
            throw new ContractException("workspace_changed");
        string? retired=null;
        switch(q.Action)
        {
            case "connect":
            case "pair":
            {
                bool named=q.Action=="connect";
                string name=named?RequiredText(q.Project,80):"";
                if(named && (name.Any(char.IsControl) || w.Readers.Count>=32 ||
                    w.Readers.Any(r=>string.Equals(r.Name,name,StringComparison.OrdinalIgnoreCase))))
                    throw new ContractException("reader_conflict");
                if(!named) retired=PairPath(w);
                string value=Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
                string fileName="pair-"+Guid.NewGuid().ToString("N")+".json";
                using var file=new FileStream(Path.Combine(Root,fileName),FileMode.CreateNew,FileAccess.Write,FileShare.None);
                JsonSerializer.Serialize(file,new {library_id=Meta(c,"library_id",tx),pair=value},Wire.Json);
                if(named) w.Readers.Add(new(Guid.NewGuid().ToString(),name,fileName,InPlace.Digest(value)));
                else {w.PairHash=InPlace.Digest(value);w.PairFile=fileName;}
                break;
            }
            case "unpair":
                retired=PairPath(w);w.PairHash=null;w.PairFile=null;
                break;
            case "disconnect":
            {
                Reader reader=FindReader(w,q.Id);
                retired=PairPath(w,reader);
                w.Readers.Remove(reader);
                foreach(var b in w.Items.Values.Where(b=>b.Readers?.Contains(reader.Id)==true).ToArray())
                    w.Items[b.SourceId]=WithoutReader(b,reader.Id);
                break;
            }
            case "autostart":
                if(q.Enabled==true && !w.Readers.Any(r=>PairPath(w,r)!=null)) throw new ContractException("pair_required");
                w.AutoStart=q.Enabled??throw new ContractException("invalid_argument");
                break;
            case "allow_reader":
            case "deny_reader":
            {
                bool allow=q.Action=="allow_reader";
                Reader reader=FindReader(w,q.Id);
                var b=RequireBinding(w,q,allow);
                if(allow && PairPath(w,reader)==null) throw new ContractException("pair_required");
                if(allow && b.Replacement!=null) throw new ContractException("replacement_conflict");
                w.Items[b.SourceId]=allow ? b with {Readers=(b.Readers??[]).Append(reader.Id).Distinct().ToArray()} : WithoutReader(b,reader.Id);
                break;
            }
        }
        if(w.Readers.Count==0) w.AutoStart=false;
        return retired;
    }
}
