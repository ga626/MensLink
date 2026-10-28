using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace MensLink.Core;

public static class MemoryEvidence
{
    public static string ReadVerified(string root,string relative,string expected)
    {
        if(Path.IsPathRooted(relative)||relative.Split('/', '\\').Any(x=>x is "" or "." or ".."||x.StartsWith('.'))||!relative.EndsWith(".md",StringComparison.OrdinalIgnoreCase)) throw new ContractException("outside_scope");
        string full=Path.GetFullPath(Path.Combine(root,relative));
        var preview=TextFiles.Preview(root,full);
        if(TextFiles.Read(preview).RawHash!=expected) throw new ContractException("memory_source_changed");
        byte[] bytes=File.ReadAllBytes(full);
        if(Convert.ToHexStringLower(SHA256.HashData(bytes))!=expected) throw new ContractException("memory_source_changed");
        return new UTF8Encoding(false,true).GetString(bytes);
    }

    public static void VerifyQuote(string root,JsonElement evidence)
    {
        string text=ReadVerified(root,evidence.GetProperty("path").GetString()!,evidence.GetProperty("sha256").GetString()!);
        int start=evidence.GetProperty("start_codepoint").GetInt32(),end=evidence.GetProperty("end_codepoint").GetInt32();
        if(start<0||end<=start||end>Wire.Length(text)||string.Concat(text.EnumerateRunes().Skip(start).Take(end-start))!=evidence.GetProperty("quote").GetString()) throw new ContractException("memory_source_changed");
    }
}
