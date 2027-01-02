using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MensLink.Core;

public sealed record KnowledgeRequest(string Action, string? Path = null, string? Token = null,
    string? SourceId = null, string? RevisionId = null, string? Id = null, string? Project = null,
    string[]? Topics = null, string? Text = null, string? Scope = null, string? ExpiresAt = null,
    string? OtherId = null, string? Kind = null, string? ChunkId = null, bool? Enabled = null,
    ReadRequest? Read = null, string? Expected = null, string? OtherRevision = null, bool Compact = false);

public sealed record FileStamp(string Path, long Size, long Modified, string? Hash, string? Error);
public sealed record RangeLink(string SourceId, string VersionId, string TextVersionId, string File,
    int ExportStart, int ExportEnd, long RawStart, long RawEnd, string PartSha256, string CapturedAt,
    int StartChar, int EndChar, string NavigationId, string NavigationRevision);

public static class InPlace
{
    public static string Digest(string text) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
    public static bool Same(string a, string b) => string.Equals(a,b,StringComparison.OrdinalIgnoreCase);
    public static bool Under(string path, string root) => Same(path,root) || path.StartsWith(root + Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase);
    public static string Location(string? path)
    {
        if (string.IsNullOrWhiteSpace(path) || !Path.IsPathFullyQualified(path) || path.StartsWith(@"\\") || path[2..].Contains(':'))
            throw new ContractException("path_unsupported");
        string full = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
        if (Path.GetDirectoryName(full) is not string parent || full.Split(Path.DirectorySeparatorChar).Any(x=>x.StartsWith('.')) ||
            Regex.IsMatch(full,@"[\\/]MensLink[\\/](收集|收藏|提炼|提炼成果|成果|记忆|报告|整理记录|资料|草稿)([\\/]|$)",RegexOptions.IgnoreCase))
            throw new ContractException("outside_scope");
        TextFiles.Guard(parent,full);
        return full;
    }
    private static bool Excluded(string name) => name.StartsWith('.') || Same(name,"MensLink") || Same(name,"node_modules");
    public static FileStamp Inspect(string path)
    {
        try
        {
            var preview = TextFiles.Preview(Path.GetDirectoryName(Location(path))!,path);
            var snapshot = TextFiles.Read(preview);
            return new(path,preview.Size,preview.ModifiedTicks,snapshot.RawHash,null);
        }
        catch (Exception e) when (e is ContractException or IOException or UnauthorizedAccessException)
        { return new(path,0,0,null,e is ContractException ce ? ce.Code : "source_unavailable"); }
    }
    public static FileStamp[] Scan(string root,bool markdownOnly=false)
    {
        var list = new List<FileStamp>(); long size = 0; int visited = 0;
        void Visit(string entry, int depth)
        {
            if (++visited > 20000 || depth > 64) throw new ContractException("scope_too_large");
            string name=Path.GetFileName(entry);
            if (depth != 0 && (Excluded(name) || markdownOnly && (name.StartsWith('~') || name.EndsWith(".tmp.md",StringComparison.OrdinalIgnoreCase) || name.EndsWith(".part.md",StringComparison.OrdinalIgnoreCase)))) return;
            var attr = File.GetAttributes(entry);
            if ((attr & FileAttributes.ReparsePoint) != 0) { list.Add(new(entry,0,0,null,"links_not_allowed")); return; }
            if ((attr & FileAttributes.Directory) != 0)
            {
                TextFiles.Guard(Path.GetDirectoryName(entry)!,entry);
                foreach (string child in Directory.EnumerateFileSystemEntries(entry)) Visit(child,depth+1);
            }
            else if (Path.GetExtension(entry).ToLowerInvariant() is ".md" or ".txt")
            {
                if(markdownOnly && !Same(Path.GetExtension(entry),".md")) return;
                var item = Inspect(entry); list.Add(item); size += item.Size;
                if (size > 128L*1024*1024 || list.Count > 2000) throw new ContractException("scope_too_large");
            }
            else if (depth == 0) throw new ContractException("format_not_supported");
        }
        Visit(Location(root),0);
        return list.OrderBy(x=>x.Path,StringComparer.Ordinal).ToArray();
    }

    // Never open a path supplied by a map. The caller resolves only already approved siblings.
    public const int MaxMapRows=16384;
    public const int MaxMapRowBytes=8192;
    public static IEnumerable<JsonElement> MapRows(string text)
    {
        if(!text.Contains("```kr-source-map-",StringComparison.Ordinal)) yield break;
        using var lines=new StringReader(text);
        bool opened=false,closed=false;
        int count=0;
        while(lines.ReadLine() is string line)
        {
            if(line.StartsWith("```kr-source-map-",StringComparison.Ordinal))
            {
                if(opened) throw new ContractException("map_multiple_blocks");
                if(line.TrimEnd()!="```kr-source-map-v1") throw new ContractException("map_unsupported_version");
                opened=true;continue;
            }
            if(!opened) continue;
            if(closed)
            {
                if(!string.IsNullOrWhiteSpace(line)) throw new ContractException("map_not_terminal");
                continue;
            }
            if(line.TrimEnd()=="```") {closed=true;continue;}
            if(++count>MaxMapRows) throw new ContractException("map_row_limit");
            if(Encoding.UTF8.GetByteCount(line)>MaxMapRowBytes) throw new ContractException("map_line_limit");
            var row=Wire.Parse<JsonElement>(line);
            var names=new HashSet<string>();
            if(row.ValueKind!=JsonValueKind.Object || row.EnumerateObject().Any(p=>!names.Add(p.Name))) throw new ContractException("map_invalid");
            yield return row;
        }
        if(opened && (!closed || count==0)) throw new ContractException("map_incomplete");
    }

    // Input was strictly decoded by TextFiles. Translate each byte boundary once,
    // matching the BOM stripping and CR/LF normalization of the immutable artifact.
    public sealed class BytePositions
    {
        public readonly byte[] Bytes;
        private readonly int[] chars;
        public BytePositions(byte[] bytes)
        {
            Bytes=bytes;chars=new int[bytes.Length+1];
            int i=0,pos=0;
            while(i+3<=bytes.Length && bytes[i]==0xef && bytes[i+1]==0xbb && bytes[i+2]==0xbf) i+=3;
            for(;i<bytes.Length;i++)
            {
                if((bytes[i]&0xc0)!=0x80 && !(bytes[i]==10 && i>0 && bytes[i-1]==13)) pos++;
                chars[i+1]=pos;
            }
        }
        public int At(int offset)=>chars[offset];
    }
    public static RangeLink? Map(JsonElement row,BytePositions positions,string nav,string revision)
    {
        byte[] bytes=positions.Bytes;
        string Field(string key) => row.GetProperty(key).GetString() ?? "";
        string source=Field("source_id"), version=Field("version_id"), text=Field("text_version_id"), file=Field("file"), captured=Field("captured_at");
        int start=row.GetProperty("export_start").GetInt32(), end=row.GetProperty("export_end").GetInt32();
        long a=row.GetProperty("raw_start").GetInt64(), b=row.GetProperty("raw_end").GetInt64();
        if (new[]{source,version,text}.Any(x=>string.IsNullOrWhiteSpace(x)||x.Length>256||x.Any(char.IsControl)) ||
            !DateTimeOffset.TryParse(captured,out _) || start<0 || end<=start || end>bytes.Length || a<0 || b<=a || b-a!=end-start ||
            file is "." or ".." || file.IndexOfAny(Path.GetInvalidFileNameChars())>=0 ||
            (bytes[start]&0xc0)==0x80 || end<bytes.Length && (bytes[end]&0xc0)==0x80) return null;
        string hash=Convert.ToHexStringLower(SHA256.HashData(bytes.AsSpan(start,end-start)));
        if (!Same(hash,Field("part_sha256"))) return null;
        int left=positions.At(start),right=positions.At(end);
        return right>left ? new(source,version,text,file,start,end,a,b,hash,captured,left,right,nav,revision) : null;
    }
}
