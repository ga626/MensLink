using System.Text;
using System.Text.RegularExpressions;

namespace MensLink.Core;

public sealed record Heading(int StartChar, int Line, string Title);
public static class KnowledgeText
{
    // Auditable local concept features. No external models, no private corpus in expansion.
    private static readonly Dictionary<string,string[]> Concepts = new()
    {
        ["招聘"]=["面试","求职","岗位","招聘","应聘","面谈","面经","入职","录用"],
        ["薪酬"]=["报酬","工资","薪资","收入","待遇","薪水","月薪","薪酬","挣多少钱","年薪"],
        ["用工范围"]=["实习生","正式员工","雇员","合同工","全职","兼职","劳务派遣","外包","在职人员"],
        ["工作时间"]=["加班","工时","双休","调休","工作时间","下班","周末上班"],
        ["价格"]=["收费","免费","定价","涨价","费用","价格","付费","花费","成本"],
        ["可靠性"]=["崩溃","闪退","故障","停机","不可用","宕机","报错","异常","中断"],
        ["数据恢复"]=["恢复","备份","回滚","还原","快照","找回","重启","断电"],
        ["交通"]=["通勤","地铁","公交","出行","交通","路程"],
        ["学习"]=["培训","学习","课程","进修","教程","教学"],
        ["研究"]=["证据","研究","调研","论文","核实","调查","文献"],
        ["产品"]=["原型","需求","产品经理","用户体验","竞品","产品设计"],
        ["权限"]=["撤回","授权","撤销","许可","拒绝访问","权限","准入"]
    };
    public static string[] Topics(string text) => Concepts.Where(k=>k.Value.Any(v=>text.Contains(v,StringComparison.OrdinalIgnoreCase)))
        .Select(k=>k.Key).Concat(Regex.Matches(text,@"(?<!\S)#([\p{L}\p{N}_/-]{1,50})").Select(m=>m.Groups[1].Value)).Distinct().Take(24).ToArray();
    public static Heading[] Outline(string text)
    {
        int pos=0,line=0; var list=new List<Heading>();string? fence=null;
        foreach(string value in text.Split('\n'))
        {
            line++;string v=value.TrimStart();
            if(fence!=null) {if(v.StartsWith(fence,StringComparison.Ordinal)) fence=null;}
            else if(v.StartsWith("```")||v.StartsWith("~~~")) fence=v[..3];
            else if(Regex.IsMatch(v,@"^#{1,6}\s+\S")) list.Add(new(pos,line,Wire.Slice(v.TrimStart('#').Trim(),100)));
            pos+=Wire.Length(value)+1;
        }
        return list.ToArray();
    }
    public static string[] Words(string value)
    {
        var terms=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach(Match m in Regex.Matches(value.ToLowerInvariant(),@"[\u3400-\u9fff]+|[a-z0-9_]+"))
        {
            var t=m.Value;
            if(t[0]<'\u3400'||t.Length==1) terms.Add(t);
            else for(int i=0;i<t.Length-1;i++) terms.Add(t.Substring(i,2));
        }
        return terms.Where(t=>!new[]{"什么","怎么","是否","哪些","一个","没有","如何","可以","这次","的是"}.Contains(t)).ToArray();
    }
    // A second-order, corpus-local vector: two passages can be candidates if they
    // share distinctive context with a literal seed. Rebuild after permission filtering.
    public static double[] Distribution(string query, IReadOnlyList<string> texts)
    {
        var scores=new double[texts.Count];
        if(texts.Count<2 || Wire.Length(query)<2) return scores;
        int[] seeds=Enumerable.Range(0,texts.Count).Where(i=>texts[i].Contains(query,StringComparison.OrdinalIgnoreCase)).Take(16).ToArray();
        if(seeds.Length==0) return scores;
        var stop=Words(query).ToHashSet();
        var vectors=texts.Select(t=>Words(t).Where(x=>x.Length>1&&!stop.Contains(x)).Take(256).ToHashSet()).ToArray();
        var weights=vectors.SelectMany(x=>x).GroupBy(x=>x).ToDictionary(g=>g.Key,g=>Math.Pow(1+Math.Log((texts.Count+1.0)/(1+g.Count())),2));
        double[] norms=vectors.Select(v=>Math.Sqrt(v.Sum(x=>weights[x]))).ToArray();
        foreach(int seed in seeds)
        {
            if(norms[seed]==0) continue;
            for(int i=0;i<texts.Count;i++)
            {
                if(i==seed||norms[i]==0)continue;
                var common=vectors[i].Where(vectors[seed].Contains).ToArray();
                if(common.Length<3) continue;
                double cosine=common.Sum(x=>weights[x])/(norms[i]*norms[seed]);
                if(cosine>=0.24) scores[i]=Math.Max(scores[i],cosine);
            }
        }
        return scores;
    }
    public static string[] Expand(string query,Dictionary<string,string[]> aliases) => aliases.Select(x=>x.Value.Append(x.Key))
        .Where(group=>group.Any(term=>query.Contains(term,StringComparison.OrdinalIgnoreCase))).SelectMany(group=>group).Distinct().ToArray();
    public static string Summary(string text) => string.Join("\n", Regex.Split(text,@"(?<=[。！？；])|\n")
        .Select(x=>x.Trim()).Where(x=>x.Length>1&&!x.StartsWith('#')).OrderByDescending(x=>Regex.IsMatch(x,"不含|例外|除外|仅|但是|禁止|更正|限制|不得")).Take(3).Select(x=>Wire.Slice(x,200)));
}
