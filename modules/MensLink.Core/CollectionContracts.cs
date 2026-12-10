namespace MensLink.Core;

public sealed record CollectionFavorite(string Account, string Id, string CardVersion, string SourceId,
    string RevisionId, string NotePath, bool HasBody);

public sealed record CollectionInput(string Name, string Path, string Kind = "file", string? Text = null,
    string Category = "待整理", bool Demo = false, bool IsFolder = false, long? Size = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? IdentityPath = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    CollectionFavorite? Favorite = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? CategoryOverride = null);
public sealed record CollectionEntry(string Id, CollectionInput Input, string CreatedAt, long Revision,
    string State, string[] NotePaths);
public sealed record CollectionUpdate(string Id, long ExpectedRevision, string[] NotePaths);
public sealed record CollectionRequest(string Operation, CollectionInput[]? Items = null,
    string[]? Ids = null, CollectionUpdate[]? Updates = null, string? Id = null,
    long? ExpectedRevision = null, string? Category = null);
public sealed record CollectionSnapshot(CollectionEntry[] Entries);

public static class CollectionRules
{
    public const int MaxEntries = 1000, MaxTextChars = 250000, MaxTotalTextChars = 1000000;
    public static string Key(CollectionInput item)
    {
        if (item is null || string.IsNullOrWhiteSpace(item.Name) || item.Name.Length > 300
            || string.IsNullOrWhiteSpace(item.Path) || item.Path.Length > 32768
            || item.Category is null || item.Category.Length > 100 || item.Size < 0
            || item.Text?.Length > MaxTextChars) throw new ContractException("invalid_argument");
        if (item.Demo || item.Kind is not ("file" or "url" or "paste")) throw new ContractException("invalid_argument");
        if (item.Kind == "file")
        {
            if (!System.IO.Path.IsPathFullyQualified(item.Path) || item.Path.StartsWith(@"\\") || item.Text is not null || item.Demo)
                throw new ContractException("invalid_argument");
            return "file:" + System.IO.Path.GetFullPath(item.Path).TrimEnd('\\', '/').ToUpperInvariant();
        }
        if (item.Kind == "url" && (!Uri.TryCreate(item.Path, UriKind.Absolute, out var uri)
            || uri.Scheme is not ("http" or "https") || !string.IsNullOrEmpty(uri.UserInfo))) throw new ContractException("invalid_argument");
        return item.Kind + ":" + item.Path;
    }
    public static bool ValidNote(string path) => path is not null && path.StartsWith("MensLink/", StringComparison.Ordinal)
        && path.EndsWith(".md", StringComparison.Ordinal) && !path.Contains('\\')
        && !path.Split('/').Any(x => x is "" or "." or "..");
}
