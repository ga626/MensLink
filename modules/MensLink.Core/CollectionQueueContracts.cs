using System.Text.Json;

namespace MensLink.Core;

// 收集执行与提炼执行分表，旧清单不自动升级为已授权执行。
public sealed record CollectionJob(string Id, string CollectionId, long Revision, string State, JsonElement Payload);
public sealed record CollectionQueueRequest(string Operation, string? Id = null, string? CollectionId = null,
    long ExpectedRevision = 0, string? State = null, JsonElement Payload = default, bool? Paused = null);
public sealed record CollectionQueueSnapshot(CollectionJob[] Tasks, bool Paused);
public static class CollectionQueueRules
{
    public static bool Terminal(string state) => state is "completed" or "failed" or "stopped";
    public static bool Transition(string old, string next) => old == next || !Terminal(old) && (
        next is "paused" or "stopped" or "failed" || (old, next) is ("queued", "running")
        or ("paused", "queued") or ("running", "completed"));
}
