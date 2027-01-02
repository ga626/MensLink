using System.Text.Json;

namespace MensLink.Core;

// 仅本地管理通道使用；正式记忆与报告、历史经验批准及只读 MCP 分离。
public sealed record MemoryEntry(string Id, long Revision, string State, string TaskId, string CandidateId,
    string Title, string Text, string Version, string Scope, string? ExpiresAt, string ApprovedAt,
    string ReportPath, string ReportSha256, JsonElement Sources, bool AgentAllowed = false, string Validity = "legacy_unverified");
public sealed record MemoryRequest(string Operation, string? Id = null, long ExpectedRevision = 0,
    string? TaskId = null, string? CandidateId = null, string? Scope = null, string? ExpiresAt = null);
public sealed record MemorySnapshot(MemoryEntry[] Entries);
