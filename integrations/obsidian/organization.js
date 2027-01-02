"use strict";
const labels={classify:"分类整理",experience:"提炼经验",summary:"生成摘要"};
function element(doc,parent,tag,text,cls=""){const n=doc.createElement(tag);n.textContent=text;if(cls)n.className=cls;parent.append(n);return n;}
function renderAssistant(body,plugin){return plugin.RefinementUI.renderAssistant(body,plugin);}
function renderLegacyAssistant(body,plugin){
 const doc=body.ownerDocument,e=(p,t,text,c)=>element(doc,p,t,text,c);
 const entries=plugin.collectionEntries.filter(x=>plugin.collectionSelection.has(x.id)&&x.state==="organized");
 e(body,"h3","AI 助手");e(body,"p","选择已整理的资料，再生成分类建议、经验报告或摘要。保存与分类前都由你确认。","mla-muted");
 e(body,"p",plugin.config.organizationProvider==="scenario"?"未连接模型 · 场景资料使用预置响应":"尚未连接模型","mla-muted");
 e(body,"h4",`当前范围 · ${entries.length} 份资料`);
 for(const x of entries)e(body,"p",x.input.name,"mlf-source");
 if(!entries.length)e(body,"p","在中栏“已整理”勾选资料。助手只处理所选范围。","mla-muted");
 const field=e(body,"label","","mla-field");e(field,"span","要做什么");const select=e(field,"select","");
 for(const [value,label]of Object.entries(labels)){const o=e(select,"option",label);o.value=value;}
 select.value=plugin.organizationAction||"classify";select.disabled=!!plugin.aiBusy;select.addEventListener("change",()=>plugin.organizationAction=select.value);
 const b=e(body,"button",plugin.aiBusy?"正在准备建议…":"生成建议","mla-button mod-cta");b.type="button";b.disabled=!entries.length||!!plugin.aiBusy||plugin.config.organizationProvider!=="scenario";
 b.addEventListener("click",()=>plugin.requestOrganization(select.value).catch(err=>{plugin.collectionFeedback=err.message;plugin.notifyCollection();}));
 if(plugin.organizationError)e(body,"p",plugin.organizationError,"mlf-error");
}
function renderReview(parent,plugin){
 const r=plugin.organizationReview,doc=parent.ownerDocument,e=(p,t,text,c)=>element(doc,p,t,text,c);
 const section=e(parent,"section","","mlc-review");e(section,"h2",labels[r.proposal.action]+" · 待确认");
 e(section,"p",r.proposal.disclosure,"mlf-muted");
 if(r.proposal.action==="classify"){
  e(section,"p","只移动所选资料在 MensLink 内的笔记，保留电脑原件。已有同名笔记时自动另取文件名。","mlf-muted");
  for(const s of r.proposal.suggestions){const source=r.sources.find(x=>x.id===s.source_id);const l=e(section,"label","","mlf-field");e(l,"span",source.name+"："+source.path);const input=e(l,"input","");input.value=s.category;input.disabled=r.saving;const dest=e(l,"span","建议位置：MensLink/资料/"+s.category,"mlf-source");input.addEventListener("input",()=>{s.category=input.value;dest.textContent="建议位置：MensLink/资料/"+input.value;});e(section,"p",s.reason,"mlf-muted");}
 }else{
  const title=e(section,"label","","mlf-field");e(title,"span","报告标题");const input=e(title,"input","");input.value=r.proposal.title;input.disabled=r.saving;input.addEventListener("input",()=>r.proposal.title=input.value);
  for(const s of r.proposal.sections){const l=e(section,"label","","mlf-field");e(l,"span",s.heading);const text=e(l,"textarea","");text.value=s.body;text.disabled=r.saving;text.addEventListener("input",()=>s.body=text.value);}
  e(section,"p","保存为普通 Markdown。经验报告不自动成为正式记忆。","mlf-muted");
 }
 const evidence=e(section,"details","");e(evidence,"summary","查看来源与依据");for(const x of r.proposal.evidence){e(evidence,"p",x.path,"mlf-source");e(evidence,"blockquote",x.quote);}
 const actions=e(section,"div","","mlf-actions");
 const button=(label,fn,primary=false)=>{const b=e(actions,"button",label,"mlc-button"+(primary?" mod-cta":""));b.disabled=r.saving;b.addEventListener("click",()=>Promise.resolve().then(fn).catch(err=>{plugin.collectionFeedback=err.message;plugin.notifyCollection();}));};
 button(r.saving?"正在保存…":r.proposal.action==="classify"?"确认应用分类":"保存报告到 Obsidian",()=>plugin.applyOrganization(),true);
 button("放弃本次建议",()=>{plugin.organizationReview=null;plugin.notifyCollection();});
}
function reportMarkdown(review){
 const p=review.proposal;return ["---","menslink_kind: "+p.action,"organization_provider: "+p.provider,"memory_status: candidate","agent_allowed: false","---","","# "+p.title,"","> "+p.disclosure,"",...p.sections.flatMap(s=>["## "+s.heading,"",s.body,""]),"## 来源与依据","",...p.evidence.flatMap(x=>["- [["+x.path.replace(/\.md$/,"")+"]]","  > "+x.quote,""]),"## 我的笔记","",""].join("\n");
}
module.exports={renderAssistant,renderReview,reportMarkdown};
