namespace MensLink.Core;

public sealed record BackupRequest(string Operation, string? Id = null, string? TargetRoot = null);
public sealed record BackupManifest(string Id, string LibraryId, string DatabaseSha256, string CreatedAt,
    string Schema = "menslink-database-backup/v1", string Coverage = "database_only");
