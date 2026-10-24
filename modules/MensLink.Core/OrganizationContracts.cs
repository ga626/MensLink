namespace MensLink.Core;

// 模型与场景适配器共用数据合同；产品入口不根据名称伪造结果。
public sealed record OrganizationSource(string Id, string Name, string Path, string Text);
public sealed record OrganizationRequest(string Action, string Provider, OrganizationSource[] Sources);
public sealed record OrganizationSuggestion(string SourceId, string Category, string Reason);
public sealed record OrganizationEvidence(string SourceId, string Path, string Quote, string ContentSha256);
public sealed record OrganizationSection(string Heading, string Body);
public sealed record OrganizationProposal(string Action, string Provider, string Disclosure,
    OrganizationSuggestion[] Suggestions, string Title, OrganizationSection[] Sections, OrganizationEvidence[] Evidence);

public static class OrganizationRules
{
    public static void Validate(OrganizationRequest request)
    {
        if (request is null || request.Action is not ("classify" or "experience" or "summary")
            || request.Sources is null || request.Sources.Length is < 1 or > 20
            || request.Sources.Any(s => s is null || string.IsNullOrWhiteSpace(s.Id) || s.Id.Length > 100
                || string.IsNullOrWhiteSpace(s.Name) || s.Name.Length > 300 || string.IsNullOrWhiteSpace(s.Path)
                || s.Path.Length > 32768 || string.IsNullOrWhiteSpace(s.Text) || s.Text.Length > 1000000)
            || request.Sources.Select(s => s.Id).Distinct().Count() != request.Sources.Length
            || request.Sources.Sum(s => (long)s.Text.Length) > 2000000) throw new ContractException("invalid_argument");
        if (request.Provider != "scenario") throw new ContractException("model_not_connected");
    }
}
