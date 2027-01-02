using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using MensLink.Core;

// 开发适配器只重放内容完全匹配的合成场景，不联网、不读取未选文件。
internal static class ScenarioOrganizationProvider
{
    private sealed record Fixture(string Sha256, string Category, string Reason, string Quote,
        string Summary, string Experience, string Conditions, string Limits);
    internal static OrganizationProposal Propose(OrganizationRequest request)
    {
        OrganizationRules.Validate(request);
        using var stream = typeof(ScenarioOrganizationProvider).Assembly.GetManifestResourceStream("MensLink.Scenarios")!;
        var fixtures = JsonSerializer.Deserialize<Fixture[]>(stream, Wire.Json)!;
        var matched = new List<(OrganizationSource Source, Fixture Fixture)>();
        foreach (var source in request.Sources)
        {
            string text = Normalize(source.Text);
            // 普通资料报告保留原文区；人工修改该区后不再匹配预置响应。
            if (text.StartsWith("---\nmenslink_channel:", StringComparison.Ordinal))
            {
                const string start = "## 正文或摘录\n";
                int a = text.IndexOf(start, StringComparison.Ordinal), b = text.LastIndexOf("\n## 我的笔记", StringComparison.Ordinal);
                if (a >= 0 && b > a) text = Normalize(text[(a + start.Length)..b]);
            }
            string sha = Hash(text);
            var fixture = fixtures.SingleOrDefault(f => f.Sha256 == sha);
            if (fixture is null) throw new ContractException("scenario_not_matched");
            if (!text.Contains(fixture.Quote, StringComparison.Ordinal)) throw new ContractException("scenario_not_matched");
            matched.Add((source, fixture));
        }
        var sections = new List<OrganizationSection>();
        if (request.Action != "classify")
        {
            foreach (var (source, fixture) in matched)
                sections.Add(new(source.Name, request.Action == "summary" ? fixture.Summary : fixture.Experience));
            if (request.Action == "experience")
            {
                sections.Add(new("适用条件", string.Join("\n\n", matched.Select(x => x.Fixture.Conditions).Distinct())));
                sections.Add(new("反例与失效条件", string.Join("\n\n", matched.Select(x => x.Fixture.Limits).Distinct())));
                sections.Add(new("待核对项", "这些是合成项目场景中的经验候选，尚未批准为正式记忆；不能据此推断真实项目效果。"));
            }
        }
        return new(request.Action, "scenario", "场景资料预置响应 · 未调用模型",
            matched.Select(x => new OrganizationSuggestion(x.Source.Id, x.Fixture.Category, x.Fixture.Reason)).ToArray(),
            request.Action == "experience" ? "资料归档项目经验报告" : "资料归档项目摘要", sections.ToArray(),
            matched.Select(x => new OrganizationEvidence(x.Source.Id, x.Source.Path, x.Fixture.Quote, Hash(x.Source.Text))).ToArray());
    }
    private static string Normalize(string text) => text.Replace("\r\n", "\n").Trim();
    private static string Hash(string text) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text))).ToLowerInvariant();
}
