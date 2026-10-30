namespace MensLink.Core;

// 管理入口只接受已有任务ID，不接受后台可自由指定的路径。
public sealed record CollectionReadRequest(string Operation, string JobId);
public sealed record CollectionReadState(string JobId, long Generation, string State, int Attempt,
    string? Owner, string UpdatedAt, SelectionResult? Result = null, string? Error = null);

public static class CollectionReadRules
{
    public static void Confirm(CollectionInput confirmed, CollectionInput task)
    {
        if (confirmed.Kind != "file" || Wire.Serialize(confirmed) != Wire.Serialize(task))
            throw new ContractException("outside_scope");
        CollectionRules.Key(confirmed);
    }
}
