"use strict";
// 确定性本地提炼：只组合可定位原文与显式标签，不声称语义推理。
const {createHash}=require("node:crypto");
const digest=s=>createHash("sha256").update(s).digest("hex");
const kinds={synthesis:"综合报告",lessons:"经验教训",relations:"关联与发现",memory:"记忆候选"};
function evidence(path,text,quote){
  const offset=text.indexOf(quote);
  if(offset<0||!quote)throw Error("原文定位失败，请重新提炼。");
  const start=Array.from(text.slice(0,offset)).length;
  return {path,sha256:digest(text),quote,start_codepoint:start,end_codepoint:start+Array.from(quote).length};
}
function extract(path,text){
  const body=text.replace(/^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/,"");
  const lines=body.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!/^(#|>|\x60|来源：|范围：|\- \[\[)/.test(s));
  const excerpts=lines.slice(0,4).map(s=>evidence(path,text,Array.from(s).slice(0,500).join("")));
  const lessons=lines.filter(s=>/问题|原因|教训|经验|措施|建议|失败|避免|应该|必须|确认|回滚/.test(s)).slice(0,8).map(s=>evidence(path,text,Array.from(s).slice(0,800).join("")));
  const tags=[...new Set([...body.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]{2,50})/gu)].map(m=>m[1]))].slice(0,30);
  const front=text.match(/^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---/);
  if(front)for(const m of front[1].matchAll(/^(?:tags|menslink_category):\s*(.+)$/gm))for(const tag of m[1].replace(/[\[\]"']/g,"").split(/[,，]/).map(s=>s.trim()).filter(Boolean))if(!tags.includes(tag))tags.push(tag);
  return {path,sha256:digest(text),quote:lines.join("\n").slice(0,1600),category:"未分类",reason:"本地摘录",excerpts,lessons,tags};
}
function build(items,action){
  const result=[];
  const add=(title,text,sources,scope="")=>{
    if(result.length>=100)return;
    const id="item-"+digest(JSON.stringify([action,title,sources.map(s=>[s.path,s.sha256,s.start_codepoint,s.end_codepoint])])).slice(0,20);
    if(!result.some(c=>c.id===id))result.push({id,kind:action,title,text,version:digest(text),sources,scope,decision:"pending",reviewed_at:null});
  };
  if(action==="synthesis"){
    for(const item of items)if(item.excerpts?.length)add(item.path.split("/").pop().replace(/\.md$/i,""),item.excerpts.map(e=>e.quote).join("\n\n"),item.excerpts);
  }else if(action==="lessons"||action==="memory"){
    for(const item of items)for(const e of item.lessons||[])add((action==="memory"?"待确认记忆":"经验原文")+" · "+item.path.split("/").pop(),e.quote,[e]);
  }else if(action==="relations"){
    const groups=new Map();
    for(const item of items)for(const tag of item.tags||[]){const key="标签 #"+tag;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item);}
    for(const [key,group]of groups)if(group.length>=2){
      const sources=group.flatMap(i=>(i.excerpts||[]).slice(0,1));
      if(new Set(sources.map(s=>s.path)).size>=2)add("共同"+key,"这 "+group.length+" 份报告包含相同显式标签。它仅表示共同分类线索，请结合原文判断关联。\n\n"+sources.map(e=>e.path+"："+e.quote).join("\n\n"),sources);
    }
    const repeated=new Map();for(const item of items)for(const e of item.lessons||[])if(Array.from(e.quote).length>=12){if(!repeated.has(e.quote))repeated.set(e.quote,[]);repeated.get(e.quote).push(e);}
    for(const [quote,all]of repeated){const sources=[...new Map(all.map(e=>[e.path,e])).values()];if(sources.length>=2)add("重复出现的经验语句",quote,sources);}
  }
  return result;
}
function body(candidates){return candidates.filter(c=>c.decision==="accepted").map(c=>"## "+c.title+"\n\n"+c.text+"\n\n"+c.sources.map(e=>"来源：[["+e.path.replace(/\.md$/i,"")+"]] · code point "+e.start_codepoint+"–"+e.end_codepoint+" · SHA256 "+e.sha256).join("\n")).join("\n\n");}
module.exports={kinds,evidence,extract,build,body,digest};
