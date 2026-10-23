namespace MensLink.Core;

public sealed record SelectionRequest(string[] Paths);
// JavaScript 无法精确传递 .NET ticks；新入口用字符串，既有 import 合同不变。
public sealed record SelectionPreview(string Root, string Path, long Size, string ModifiedTicks)
{
    public static SelectionPreview From(ImportPreview value) => new(value.Root, value.Path, value.Size, value.ModifiedTicks.ToString(System.Globalization.CultureInfo.InvariantCulture));
    public ImportPreview ToImport() => long.TryParse(ModifiedTicks, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out long ticks)
        ? new(Root, Path, Size, ticks) : throw new ContractException("invalid_argument");
}
public sealed record PreparedSource(string Name, string Path, SelectionPreview? Preview, string? Text,
    string Coverage, string? Error, string? RawHash, string? TextHash);
public sealed record SelectionResult(PreparedSource[] Entries, string[] Warnings, bool Truncated);
public sealed record VerifySource(SelectionPreview Preview, string RawHash);
public sealed record VerifySelection(VerifySource[] Sources);

// 只处理用户明确选择的范围；无数据库、网络、AI 或宿主依赖。
public static class SelectionPreparation
{
    public const int MaxFiles = 100, MaxEntries = 1000, MaxDepth = 8, MaxFileBytes = 512 * 1024, MaxTotalBytes = 4 * 1024 * 1024;
    private static bool Sensitive(string path)
    {
        return path.Split(['\\', '/']).Any(part =>
        {
            string n = part.ToLowerInvariant();
            return n.StartsWith(".env", StringComparison.Ordinal) || n is "auth.json" or "id_rsa" or "id_ed25519"
                or ".git" or ".obsidian" or "node_modules" or "bin" or "obj" || n.StartsWith("credentials", StringComparison.Ordinal);
        });
    }

    public static SelectionResult Prepare(SelectionRequest request)
    {
        if (request.Paths is null || request.Paths.Length is < 1 or > 100) throw new ContractException("invalid_argument");
        var output = new List<PreparedSource>(); var warnings = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var pending = new Stack<(string Path, string Root, int Depth)>();
        foreach (string value in request.Paths.Reverse())
        {
            if (string.IsNullOrWhiteSpace(value) || !System.IO.Path.IsPathFullyQualified(value)) throw new ContractException("path_unsupported");
            string full = System.IO.Path.GetFullPath(value);
            if (full.StartsWith(@"\\") || !System.IO.Path.IsPathFullyQualified(full)) throw new ContractException("path_unsupported");
            string root = Directory.Exists(full) ? full : System.IO.Path.GetDirectoryName(full)!;
            pending.Push((full, root, 0));
        }
        int visited = 0; long bytes = 0; bool truncated = false;
        while (pending.TryPop(out var item))
        {
            if (!seen.Add(item.Path)) continue;
            if (++visited > MaxEntries || output.Count >= MaxFiles) { truncated = true; break; }
            try
            {
                if (Sensitive(item.Path)) { warnings.Add("已跳过凭据或程序目录：" + item.Path); continue; }
                string guardRoot = Directory.Exists(item.Path) ? System.IO.Path.GetDirectoryName(item.Path.TrimEnd(System.IO.Path.DirectorySeparatorChar)) ?? item.Path : item.Root;
                if (!string.Equals(guardRoot.TrimEnd('\\', '/'), item.Path.TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase)) TextFiles.Guard(guardRoot, item.Path);
                if (Directory.Exists(item.Path))
                {
                    if ((File.GetAttributes(item.Path) & FileAttributes.ReparsePoint) != 0) throw new ContractException("links_not_allowed");
                    if (item.Depth >= MaxDepth) { truncated = true; warnings.Add("目录层级达到上限：" + item.Path); continue; }
                    int room = MaxEntries - visited - pending.Count;
                    if (room <= 0) { truncated = true; continue; }
                    var children = new List<string>(); int enumerated = 0;
                    foreach (string child in Directory.EnumerateFileSystemEntries(item.Path))
                    {
                        if (++enumerated > room) { truncated = true; break; }
                        if ((File.GetAttributes(child) & FileAttributes.Hidden) == 0) children.Add(child);
                    }
                    foreach (string child in children.Order(StringComparer.OrdinalIgnoreCase).Reverse()) pending.Push((child, item.Root, item.Depth + 1));
                    continue;
                }
                string ext = System.IO.Path.GetExtension(item.Path).ToLowerInvariant();
                if (!File.Exists(item.Path)) throw new ContractException("source_unavailable");
                if (ext is not ".md" and not ".txt")
                {
                    output.Add(new(System.IO.Path.GetFileName(item.Path), item.Path, null, null, "仅位置 · 此格式暂未解析", "format_not_supported", null, null)); continue;
                }
                if (new FileInfo(item.Path).Length > MaxFileBytes) throw new ContractException("file_too_large");
                var preview = TextFiles.Preview(item.Root, item.Path);
                if (preview.Size > MaxFileBytes) throw new ContractException("file_too_large");
                if (bytes + preview.Size > MaxTotalBytes) { truncated = true; warnings.Add("本批正文总量达到上限，其余文件未读。"); break; }
                var snapshot = TextFiles.Read(preview); bytes += preview.Size;
                output.Add(new(System.IO.Path.GetFileName(item.Path), item.Path, SelectionPreview.From(preview), snapshot.Text, "正文已读取 · UTF-8", null, snapshot.RawHash, snapshot.TextHash));
            }
            catch (Exception error) when (error is ContractException or IOException or UnauthorizedAccessException)
            {
                string code = error is ContractException ce ? ce.Code : "source_unavailable";
                warnings.Add(code + "：" + item.Path);
                if (code is not "links_not_allowed" and not "outside_scope")
                    output.Add(new(System.IO.Path.GetFileName(item.Path), item.Path, null, null, "未读取 · " + code, code, null, null));
            }
        }
        return new(output.ToArray(), warnings.Take(100).ToArray(), truncated);
    }

    public static void Verify(VerifySelection request)
    {
        if (request.Sources is null || request.Sources.Length > MaxFiles) throw new ContractException("invalid_argument");
        long bytes = 0;
        foreach (var source in request.Sources)
        {
            if (source?.Preview is null || source.Preview.Size < 0 || source.Preview.Size > MaxFileBytes || Sensitive(source.Preview.Path)) throw new ContractException("invalid_argument");
            bytes += source.Preview.Size;
            if (bytes > MaxTotalBytes) throw new ContractException("invalid_argument");
            if (TextFiles.Read(source.Preview.ToImport()).RawHash != source.RawHash) throw new ContractException("changed_since_preview");
        }
    }
}
