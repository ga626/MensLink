namespace MensLink.Core;

// 本机管理合同。只读 MCP 不接受此请求；来源范围由已确认的收集记录约束。
public sealed record CatalogRequest(string Operation, string? CollectionId = null, string? Origin = null,
    string? VaultRoot = null, string? NotePath = null, string? ExpectedSha256 = null,
    string? Query = null, string? SourceId = null, string? RevisionId = null, string? ChunkId = null, string? TaskId = null, string? PreviousNotePath = null, int? StartChar = null, int? EndChar = null);

public static class CatalogRules
{
    public static string NoteFile(string vaultRoot, string notePath)
    {
        if (!CollectionRules.ValidNote(notePath)) throw new ContractException("invalid_argument");
        string full = Path.GetFullPath(Path.Combine(vaultRoot, notePath.Replace('/', Path.DirectorySeparatorChar)));
        TextFiles.Guard(vaultRoot, full);
        return full;
    }
}
