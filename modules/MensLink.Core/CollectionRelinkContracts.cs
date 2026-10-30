namespace MensLink.Core;

// 本机管理操作；预览仅查看指定的新文件，不枚举磁盘、不更改正文/授权。
public sealed record CollectionRelinkPlan(string CollectionId, long ExpectedRevision, string PreviousPath,
    string NewPath, string VaultRoot, string SourceId, string RevisionId, string RawHash, SelectionPreview Preview);
public sealed record CollectionRelinkRequest(string Operation, string? CollectionId = null,
    long ExpectedRevision = 0, string? NewPath = null, string? VaultRoot = null, CollectionRelinkPlan? Plan = null);

public static class CollectionRelinkRules
{
    public static string SourceUri(string vaultRoot, string collectionId, string origin, bool file)
    {
        if (file) origin = Path.GetFullPath(origin);
        string key = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(
            System.Text.Encoding.UTF8.GetBytes(vaultRoot.ToUpperInvariant() + "\n" + collectionId + "\n" + (file ? origin.ToUpperInvariant() : origin))));
        return "menslink-collection:" + key;
    }
}
