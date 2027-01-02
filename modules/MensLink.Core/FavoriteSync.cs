namespace MensLink.Core;

public sealed record FavoriteSyncRequest(string Operation, string VaultRoot, string AccountId,
    string? RunId = null, int? BatchId = null, FavoriteRow[]? Rows = null, string? Reason = null,
    int Limit = 30, string? CaptionIssue = null, bool Enqueue = false);

public sealed record FavoriteCaptionIssue(string Id, string Title, string Reason);

public sealed record FavoriteSyncRun(string RunId, string AccountId, string Account, string State, int Limit,
    int ObservedCount, int BodyCount, int TitleCount, int LastBatchId, string CreatedAt, string UpdatedAt,
    string ExpiresAt, string? Reason = null, int? Denominator = null, string Completeness = "unknown",
    FavoriteCaptionIssue[]? CaptionIssues = null);

public static class FavoriteSyncRules
{
    public const int MaxBatchRows = 5, MaxItems = 30, MaxBatches = 300, MaxRuns = 200;
    public const int MaxRequestBytes = 1024 * 1024;

    public static string Identity(string? value)
    {
        if (value is null || value.Length != 24 || !value.All(Uri.IsHexDigit))
            throw new ContractException("invalid_argument");
        return value.ToLowerInvariant();
    }

    public static FavoriteRow[] Normalize(FavoriteRow[]? rows)
    {
        if (rows is null || rows.Length is < 1 or > MaxBatchRows)
            throw new ContractException("favorite_sync_batch_limit");
        var normalized = new List<FavoriteRow>();
        var identities = new Dictionary<string, FavoriteRow>(StringComparer.Ordinal);
        foreach (var row in rows)
        {
            if (row is null || row.Title is null || row.Body is null || row.Url is null || row.Album is null || row.Category is null)
                throw new ContractException("invalid_argument");
            string id = Identity(row.Id), title = row.Title.Trim(), body = row.Body.Replace("\r\n", "\n").Replace('\r', '\n').Trim(),
                album = row.Album.Trim(), category = row.Category.Trim();
            if (title.Length is < 1 or > 1000 || title.Any(char.IsControl) || body.Length > 100000 ||
                body.Any(c => char.IsControl(c) && c is not ('\n' or '\t')) ||
                album.Length > 200 || album.Any(char.IsControl) || category.Length > 200 || category.Any(char.IsControl))
                throw new ContractException("invalid_argument");
            string canonical = $"https://www.xiaohongshu.com/explore/{id}";
            if (row.Url.Length != 0 && row.Url != canonical) throw new ContractException("favorite_sync_url_invalid");
            var item = new FavoriteRow(id, title, canonical, body, album, category);
            if (identities.TryGetValue(id, out var prior) &&
                (prior.Title != title || prior.Body != body || prior.Category != category))
                throw new ContractException("favorite_conflict");
            identities.TryAdd(id, item);
            normalized.Add(item);
        }
        if (System.Text.Encoding.UTF8.GetByteCount(Wire.Serialize(normalized)) > MaxRequestBytes)
            throw new ContractException("favorite_sync_batch_limit");
        return normalized.ToArray();
    }

    public static string FinishState(string? reason) => reason switch
    {
        "page_end" => "completed_observation",
        "range_limit" or "no_progress" or "page_changed" or "browser_closed" => "partial",
        "login_required" or "captcha_required" or "rate_limited" => "blocked",
        "cancelled" => "cancelled",
        "failed" => "failed",
        _ => throw new ContractException("invalid_argument")
    };
}
