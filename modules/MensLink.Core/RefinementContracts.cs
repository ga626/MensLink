using System.Text.Json;

namespace MensLink.Core;

// 管理通道的耐久任务，不进入 search/fetch，也不承载执行指令。
public sealed record RefinementTask(string Id, long Revision, string State, JsonElement Payload);
public sealed record RefinementRequest(string Operation, string? Id = null, long ExpectedRevision = 0,
    string? State = null, JsonElement Payload = default);
public sealed record RefinementSnapshot(RefinementTask[] Tasks);
public static class RefinementRules
{
    public static readonly string[] States = ["queued", "running", "paused", "review", "completed", "cancelled", "failed"];
    public static bool Transition(string old, string next) => old == next || next == "cancelled" && old != "completed"
        || (old, next) is ("queued", "running") or ("queued", "paused") or ("running", "paused")
        or ("running", "review") or ("running", "failed") or ("paused", "running")
        or ("failed", "running") or ("review", "completed");
}
