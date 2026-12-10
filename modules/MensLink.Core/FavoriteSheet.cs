using System.Text;
using System.Text.RegularExpressions;

namespace MensLink.Core;

public sealed record FavoriteRequest(string Operation, string VaultRoot, string Account = "本人",
    string? Path = null, string? Token = null, string? Id = null, string? CardVersion = null, bool Enqueue = false);

public sealed record FavoriteRow(string Id, string Title, string Url, string Body, string Album, string Category);

public sealed record FavoriteSheet(string Hash, List<FavoriteRow> Rows, int Duplicates, List<string> Errors)
{
    public const int MaxBytes = 2 * 1024 * 1024;
    private const int RowLimit = 1000;
    private static readonly Dictionary<string,string> Columns = new(StringComparer.OrdinalIgnoreCase)
    {
        ["笔记ID"] = "id", ["笔记 ID"] = "id", ["note_id"] = "id", ["id"] = "id",
        ["标题"] = "title", ["title"] = "title", ["原链接"] = "url", ["链接"] = "url", ["url"] = "url",
        ["配文"] = "body", ["正文"] = "body", ["body"] = "body",
        ["专辑"] = "album", ["album"] = "album", ["分类"] = "category", ["category"] = "category",
        ["序号"] = "ordinal"
    };

    public static FavoriteSheet Read(string path)
    {
        var snapshot = TextFiles.ReadFavoriteFile(path);
        var sheet = new FavoriteSheet(snapshot.RawHash, [], 0, []);
        using var enumerator = ParseRecords(snapshot.Text).GetEnumerator();
        if (!enumerator.MoveNext()) throw new ContractException("empty_text");
        string[] header = enumerator.Current.Select(c => Columns.GetValueOrDefault(c.Trim(), "")).ToArray();
        var known = header.Where(c => c.Length != 0).ToList();
        if (!known.Contains("id") || !known.Contains("title") || known.Distinct().Count() != known.Count)
        {
            sheet.Errors.Add("清单须包含各一列“笔记ID”和“标题”，同名或同义字段不能重复。");
            return sheet;
        }
        var identities = new Dictionary<string,FavoriteRow>(StringComparer.Ordinal);
        var seen = new HashSet<FavoriteRow>();
        int number = 1, duplicates = 0;
        while (enumerator.MoveNext())
        {
            var fields = enumerator.Current;
            if (++number > RowLimit + 1) throw new ContractException("favorite_row_limit");
            if (fields.Count == 1 && string.IsNullOrWhiteSpace(fields[0])) continue;
            if (fields.Count != header.Length) { sheet.Errors.Add($"第 {number} 条记录的列数与表头不一致。"); continue; }
            string Field(string column)
            {
                int index = Array.IndexOf(header,column);
                return index < 0 ? "" : fields[index].Trim();
            }
            string id = Field("id").ToLowerInvariant(), title = Field("title"), body = Field("body"),
                album = Field("album"), category = Field("category");
            if (id.Length != 24 || !id.All(Uri.IsHexDigit))
            { sheet.Errors.Add($"第 {number} 条记录缺少有效的 24 位笔记 ID。"); continue; }
            if (title.Length is 0 or > 1000 || title.Any(char.IsControl) ||
                album.Length > 200 || category.Length > 200 || album.Any(char.IsControl) ||
                category.Any(char.IsControl) || body.Length > 100000)
            { sheet.Errors.Add($"第 {number} 条记录的标题、配文或分类为空、过长或含无效字符。"); continue; }
            string url = $"https://www.xiaohongshu.com/explore/{id}";
            if (Field("url") is string link && link.Length != 0 && !IsOriginalLink(link, id))
            { sheet.Errors.Add($"第 {number} 条记录的链接须指向相同笔记 ID 的小红书原页。"); continue; }
            var row = new FavoriteRow(id, title, url, body, album, category);
            if (!seen.Add(row)) { duplicates++; continue; }
            if (identities.TryGetValue(id, out var previous))
            {
                if (previous.Title != title || previous.Body != body || previous.Category != category)
                { sheet.Errors.Add($"第 {number} 条记录与清单内同一 ID 的标题、配文或分类冲突。"); continue; }
            }
            else identities.Add(id,row);
            sheet.Rows.Add(row);
        }
        if (sheet.Rows.Count == 0 && sheet.Errors.Count == 0) sheet.Errors.Add("清单没有收藏条目。");
        return sheet with { Duplicates = duplicates };
    }

    private static bool IsOriginalLink(string link, string id) =>
        Uri.TryCreate(link, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps &&
        uri.IsDefaultPort && uri.UserInfo.Length == 0 && uri.Host is "www.xiaohongshu.com" or "xiaohongshu.com" &&
        Regex.IsMatch(uri.AbsolutePath.TrimEnd('/'), "^/(explore|discovery/item)/" + id + "$", RegexOptions.IgnoreCase);

    // 支持表格软件导出的双引号字段、双引号转义和多行配文。
    private static IEnumerable<List<string>> ParseRecords(string text)
    {
        var fields = new List<string>();
        var value = new StringBuilder();
        bool quoted = false, closed = false;
        for (int i = 0; i < text.Length; i++)
        {
            char c = text[i];
            if (quoted)
            {
                if (c != '"') value.Append(c);
                else if (i + 1 < text.Length && text[i + 1] == '"') { value.Append(c); i++; }
                else { quoted = false; closed = true; }
                continue;
            }
            if (c is '\t' or '\n')
            {
                fields.Add(value.ToString());
                if (fields.Count > 128) throw new ContractException("favorite_columns_invalid");
                value.Clear(); closed = false;
                if (c == '\n') { yield return fields; fields = []; }
            }
            else if (closed) throw new ContractException("favorite_quotes_invalid");
            else if (c == '"' && value.Length == 0) quoted = true;
            else value.Append(c);
        }
        if (quoted) throw new ContractException("favorite_quotes_invalid");
        if (fields.Count != 0 || value.Length != 0 || closed)
        {
            fields.Add(value.ToString());
            yield return fields;
        }
    }
}
