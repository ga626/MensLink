"use strict";
const {labels,states}=require("./refinement-host");
const defaults=()=>({page:"tasks",filter:"review",action:"experience",provider:"local",scope:"notes",folder:"MensLink/收集/已整理",paths:[],query:"",title:"",rules:"项目复盘：复盘,教训,问题\n操作方法：步骤,教程,配置\n学习资料：学习,课程,知识",output:"MensLink/报告",preflight:null,error:"",feedback:"",busy:false,taskId:null,edits:null,approvals:[]});
function element(doc,parent,tag,text,cls=""){const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;parent.append(n);return n;}
function render(parent,plugin){
  const doc=parent.ownerDocument,e=(p,t,text,c)=>element(doc,p,t,text,c),state=plugin.refinementUI||(plugin.refinementUI=defaults()),host=plugin.Refinement;
  const root=e(parent,"section",undefined,"mlr");
  const refresh=()=>plugin.notifyCollection();
  function button(p,label,fn,primary=false,disabled=false){const b=e(p,"button",label,"mlc-button"+(primary?" mod-cta":""));b.type="button";b.dataset.focus="refinement-"+label;b.disabled=state.busy||disabled;b.addEventListener("click",()=>{void act(fn);});return b;}
  async function act(fn){if(state.busy)return;state.busy=true;state.error="";refresh();try{await fn();}catch(err){state.error=err.message;}finally{state.busy=false;refresh();}}
  function field(p,label,value,oninput,multi=false){const l=e(p,"label",undefined,"mlf-field");e(l,"span",label);const n=e(l,multi?"textarea":"input");n.dataset.focus="refinement-"+label;n.value=value||"";n.disabled=state.busy;n.addEventListener("input",()=>oninput(n.value));return n;}
  function choose(p,label,value,items,onchange){const l=e(p,"label",undefined,"mlf-field");e(l,"span",label);const s=e(l,"select");s.dataset.focus="refinement-"+label;for(const[v,t]of items){const o=e(s,"option",t);o.value=v;}s.value=value;s.disabled=state.busy;s.addEventListener("change",()=>{onchange(s.value);refresh();});return s;}
  const note=(text,p=root)=>e(p,"p",text,"mlf-muted");
  if(state.error){const alert=e(root,"p",state.error,"mlf-error");alert.setAttribute("role","alert");}
  if(state.feedback){const feedback=e(root,"p",state.feedback,"mlr-feedback");feedback.setAttribute("role","status");}
  if(plugin.refinementLoadError){e(root,"p",plugin.refinementLoadError,"mlf-error");button(root,"重新读取任务",async()=>{await host.init();plugin.refinementLoadError="";});return;}
  if(state.page==="new")return newTask();
  if(state.page==="detail")return detail();
  tasks();
  function tasks(){
    const head=e(root,"div",undefined,"mlr-heading");e(head,"h2","提炼整理");button(head,"新建任务",()=>{state.page="new";state.preflight=null;state.edits=null;state.feedback="";},true);
    note("把库内笔记分类、汇总，或提取成经验报告。先选范围，再审阅结果。");
    const tabs=e(root,"div",undefined,"mlf-tabs");
    const groups={review:t=>t.state==="review",active:t=>["queued","running","paused","failed"].includes(t.state),completed:t=>["completed","cancelled"].includes(t.state)};
    for(const[id,title]of[["review","需要审阅"],["active","进行中"],["completed","已完成"]]){const b=button(tabs,title+" "+host.tasks.filter(groups[id]).length,()=>state.filter=id);b.setAttribute("aria-pressed",String(state.filter===id));}
    const visible=host.tasks.filter(groups[state.filter]);
    if(state.filter==="active"&&visible.length){const actions=e(root,"div",undefined,"mlr-actions");button(actions,"全部暂停",async()=>{for(const t of host.tasks.filter(x=>["queued","running"].includes(x.state)))await host.control(t.id,"pause");});button(actions,"全部继续",async()=>{for(const t of host.tasks.filter(x=>["paused","failed"].includes(x.state)))await host.control(t.id,"resume");});button(actions,"全部取消",()=>{state.confirmCancel=true;});}
    if(state.confirmCancel){const n=e(root,"div",undefined,"mlc-confirm");e(n,"span","取消所有未完成任务？现有笔记和已保存报告保留。");button(n,"确认取消",async()=>{for(const t of host.tasks.filter(x=>!["completed","cancelled"].includes(x.state)))await host.control(t.id,"cancel");state.confirmCancel=false;});button(n,"返回",()=>state.confirmCancel=false);}
    for(const t of visible){const p=t.payload,row=e(root,"article",undefined,"mlr-task"),info=e(row,"div",undefined,"mlr-task-info");
      const title=button(info,p.title,()=>plugin.openRefinementTask(t.id));title.classList.add("mlr-task-title");
      note(labels[p.action]+" · "+(p.automatic?"自动草稿 · ":"")+p.scope.label+" · "+new Date(p.created_at).toLocaleString("zh-CN"),info);
      const progress=e(info,"progress");progress.max=p.manifest.length||1;progress.value=p.index;progress.setAttribute("aria-label",`已处理 ${p.index} / ${p.manifest.length} 份`);
      e(row,"span",states[t.state]+" · "+p.index+"/"+p.manifest.length,"mlr-state");
      const actions=e(row,"div",undefined,"mlr-actions");if(["running","queued"].includes(t.state))button(actions,"暂停",()=>host.control(t.id,"pause"));if(["paused","failed"].includes(t.state))button(actions,"继续",()=>host.control(t.id,"resume"));if(t.state==="completed")button(actions,"打开报告",()=>host.open(p.report_path));
    }
    if(!visible.length){const empty=e(root,"div",undefined,"mlr-empty");e(empty,"h3",state.filter==="review"?"还没有待审阅的草稿":state.filter==="active"?"当前没有进行中的任务":"完成的任务与报告会保留在这里");note("新建任务可以直接选择已有笔记，无需先经过收集仓库。",empty);}
    const auto=host.autoSettings();note(auto.enabled?"自动草稿已开启："+auto.folder+"；仅在 Obsidian 运行时处理变更，结果需你审阅。":"自动草稿未开启。可在 MensLink 设置中限定目录后启用。");
  }
  function newTask(){
    const heading=e(root,"div",undefined,"mlr-heading");button(heading,"返回任务",()=>{state.page="tasks";});e(heading,"h2","新建提炼任务");
    const form=e(root,"div",undefined,"mlr-form");
    const invalidate=()=>{state.preflight=null;};
    const pair=e(form,"div",undefined,"mlr-pair");
    choose(pair,"要做什么",state.action,Object.entries(labels),value=>{state.action=value;invalidate();});
    choose(pair,"处理方式",state.provider,[["local","本地原文整理"],...(plugin.config.organizationProvider==="scenario"?[["scenario","场景预置响应"]]:[])],value=>{state.provider=value;invalidate();});
    note(state.provider==="local"?"无需模型：按关键词建议主类，提取原文和经验语句，不作语义推理。":"仅用于已有合成案例；不向真实资料套用预置结果。",form);
    choose(form,"处理范围",state.scope,[["current","当前笔记"],["selection","仓库所选笔记"],["notes","选择库内笔记"],["folder","指定目录"],["vault","整个 Obsidian 库"]],value=>{state.scope=value;state.paths=[];invalidate();});
    if(state.scope==="current")note("当前笔记："+(plugin.refinementContextPath||"请先在 Obsidian 打开一篇笔记。"),form);
    if(state.scope==="selection"){
      const paths=selectedPaths(plugin);note("已选 "+paths.length+" 份已整理笔记。",form);for(const p of paths.slice(0,12))e(form,"p",p,"mlf-source");
    }
    if(state.scope==="folder")field(form,"库内目录",state.folder,value=>{state.folder=value;invalidate();}).placeholder="例如：项目资料";
    if(state.scope==="vault")note("按清单逐份读取全部普通 Markdown；排除隐藏目录、链接、输出报告和大文件。每批最多500份 / 8 MiB，超过时需缩小范围。",form);
    if(state.scope==="notes"){
      const search=field(form,"搜索笔记路径",state.query,value=>{state.query=value;renderNotes();});search.type="search";
      const count=e(form,"p","已选 "+state.paths.length+" 份","mlf-muted"),list=e(form,"div",undefined,"mlr-note-picker");
      function renderNotes(){list.replaceChildren();const notes=host.notes(state.query);for(const file of notes.slice(0,100)){const l=e(list,"label",undefined,"mlr-check"),c=e(l,"input");c.type="checkbox";c.checked=state.paths.includes(file.path);e(l,"span",file.path);c.addEventListener("change",()=>{state.paths=c.checked?[...state.paths,file.path]:state.paths.filter(x=>x!==file.path);count.textContent="已选 "+state.paths.length+" 份";invalidate();});}if(notes.length>100)note("只显示前100项，请搜索缩小列表。",list);if(!notes.length)note("没有匹配笔记。",list);}
      renderNotes();
    }
    const advanced=e(form,"details",undefined,"mlr-template");advanced.open=state.action==="classify";e(advanced,"summary","模板与输出");
    field(advanced,"报告标题（可选）",state.title,value=>state.title=value);
    note("模板："+(state.action==="experience"?"原文经验语句 → 来源版本 → 人工批准；无依据时不编造经验。":state.action==="summary"?"逐篇摘录 → 来源链接 → 完整覆盖清单。":"关键词 → 单一主类 → 属性变更预览；保留笔记位置。"),advanced);
    if(state.action==="classify")field(advanced,"分类规则 · 每行 主类：关键词,关键词",state.rules,value=>{state.rules=value;invalidate();},true);
    choose(advanced,"报告保存目录",state.output,[["MensLink/报告","MensLink/报告"],["MensLink/草稿","MensLink/草稿"]],value=>state.output=value);
    button(form,"预检范围",async()=>{
      const scope={kind:state.scope,label:""};
      if(state.scope==="current"){scope.kind="selection";scope.paths=plugin.refinementContextPath?[plugin.refinementContextPath]:[];scope.label="当前笔记";}
      else if(state.scope==="selection"){scope.paths=selectedPaths(plugin);scope.label="仓库所选笔记";}
      else if(state.scope==="notes"){scope.kind="selection";scope.paths=state.paths;scope.label="已选笔记";}
      else if(state.scope==="folder"){scope.folder=state.folder.trim().replace(/\/$/,"");scope.label=scope.folder;}
      else scope.label="整个 Obsidian 库";
      state.preflight=await host.preflight(scope);
    },!state.preflight);
    if(state.preflight){const pre=state.preflight,box=e(form,"section",undefined,"mlr-preflight");e(box,"h3","确认处理范围");note(`${pre.manifest.length} 份 · ${(pre.bytes/1024).toFixed(1)} KiB · 排除 ${pre.skipped.length} 项`,box);note(pre.message,box);
      const d=e(box,"details");e(d,"summary","查看文件清单与排除原因");const paths=e(d,"div",undefined,"mlr-manifest");for(const f of pre.manifest)e(paths,"p",f.path,"mlf-source");for(const f of pre.skipped)e(paths,"p",f.path+" · "+f.reason,"mlf-source");
      if(pre.blocked)e(box,"p","范围超出本批上限。请改选目录或部分笔记，不会偷偷截断成“全库完成”。","mlf-error");
      button(box,"确认范围并开始",async()=>{if(state.preflight!==pre)throw Error("范围或处理方式已变化，请重新预检。 ");const t=await host.create(pre,{action:state.action,provider:state.provider,output:state.output,title:state.title,rules:state.rules});state.taskId=t.id;state.page="detail";state.edits=null;if(plugin.assistantUI){plugin.assistantUI.taskId=t.id;plugin.assistantUI.page="ai";}state.feedback="任务已创建。结果会保存在任务中，离开页面不会丢失。";},true,pre.blocked||!pre.manifest.length);
    }
  }
  function detail(){
    const t=host.tasks.find(x=>x.id===state.taskId);if(!t){state.page="tasks";tasks();return;}
    const p=t.payload,head=e(root,"div",undefined,"mlr-heading");button(head,"返回任务",()=>{state.page="tasks";state.filter=t.state==="review"?"review":t.state==="completed"||t.state==="cancelled"?"completed":"active";});e(head,"h2",p.title);
    note(labels[p.action]+" · "+states[t.state]+" · "+p.scope.label);note(p.disclosure);
    const progress=e(root,"progress");progress.max=p.manifest.length||1;progress.value=p.index;progress.setAttribute("aria-label","任务处理进度");note(`已读取 ${p.index} / ${p.manifest.length} 份，排除 ${p.excluded} 项。`);
    if(p.error)e(root,"p",p.error,"mlf-error");
    const actions=e(root,"div",undefined,"mlr-actions");
    if(["queued","running"].includes(t.state))button(actions,"暂停任务",()=>host.control(t.id,"pause"));
    if(["paused","failed"].includes(t.state))button(actions,"继续任务",()=>host.control(t.id,"resume"));
    if(!["completed","cancelled"].includes(t.state))button(actions,"取消任务",()=>{state.cancelTask=true;});
    if(state.cancelTask){const n=e(root,"div",undefined,"mlc-confirm");note("取消后保留已有笔记和任务记录，不再继续处理。",n);button(n,"确认取消",async()=>{await host.control(t.id,"cancel");state.cancelTask=false;});button(n,"保留任务",()=>state.cancelTask=false);}
    const coverage=e(root,"details",undefined,"mlr-coverage");e(coverage,"summary","处理清单与来源");for(const f of p.manifest){const row=e(coverage,"div",undefined,"mlr-source-row");e(row,"span",f.path+(p.items.some(i=>i.path===f.path)?" · 已读取":" · 未读取"));button(row,"打开",()=>host.open(f.path));}
    if(t.state==="review"){
      if(!state.edits||state.edits.id!==t.id)state.edits={id:t.id,title:p.title,body:p.body,categories:Object.fromEntries(p.items.map(x=>[x.path,x.category]))};
      const edit=state.edits;
      if(p.report_path){note("报告保存意图已记录。请重试保存完成本次操作；已有笔记不会被覆盖。");}
      else{
        field(root,"报告标题",edit.title,value=>edit.title=value);
        if(p.action==="classify"){
          e(root,"h3","分类变更预览");note("在笔记属性中写入 menslink_category 和 menslink_tags；保留正文与文件位置。你可以修改每篇的主类。");
          for(const item of p.items){field(root,item.path,edit.categories[item.path],value=>edit.categories[item.path]=value);note(item.reason);}
        }
        if(p.action!=="classify")field(root,p.action==="experience"?"经验报告草稿（原文候选，待你复核）":"报告草稿",edit.body,value=>edit.body=value,true).classList.add("mlr-report-editor");
      }
      const save=e(root,"div",undefined,"mlr-actions");
      if(!p.report_path)button(save,"保存草稿",async()=>{await host.edit(t.id,edit);state.feedback="草稿已保存，下次可继续审阅。";});
      button(save,p.action==="classify"?"确认分类并保存报告":"保存报告到 Obsidian",async()=>{if(!p.report_path)await host.edit(t.id,edit);const result=p.action==="classify"?await host.classify(t.id):await host.publish(t.id);state.feedback="已保存："+result+"。打开报告可在 Obsidian 中阅读。";state.edits=null;},true);
    }
    if(t.state==="completed"){
      button(actions,"打开报告",()=>host.open(p.report_path),true);note("报告位置："+p.report_path);
      if(p.action==="experience"){
        e(root,"h3","经验候选");note("保存报告后仍是候选。只批准你核对过的具体条目；正文或来源改变后需要重新提炼。批准记录留在本地任务中，尚不向 Codex 开放。");
        const candidates=p.items.filter(x=>x.candidate);if(!candidates.length)note("没有明确的经验候选。不会为了填满页面而编造内容。");
        for(const item of candidates){const c=item.candidate,approved=p.approvals.some(a=>a.id===c.id),row=e(root,"section",undefined,"mlr-candidate");const l=e(row,"label",undefined,"mlr-check"),check=e(l,"input");check.type="checkbox";check.disabled=approved||state.busy;check.checked=approved||state.approvals.includes(c.id);check.addEventListener("change",()=>{state.approvals=check.checked?[...state.approvals,c.id]:state.approvals.filter(x=>x!==c.id);});e(l,"span",c.id+" · "+(approved?"已批准此版本":"待批准"));e(row,"p",c.text,"mlr-quote");note(item.path,row);}
        if(candidates.length)button(root,"批准所选经验",async()=>{if(!state.approvals.length)throw Error("请先勾选已经核对的经验。");const n=await host.approve(t.id,state.approvals);state.approvals=[];state.feedback="本任务已批准 "+n+" 条具体版本。来源或报告变化后需重新复核。";});
      }
      const report=e(root,"details");e(report,"summary","查看保存的报告内容");e(report,"pre",p.body,"mlr-quote");
    }
  }
}
function selectedPaths(plugin){return [...new Set(plugin.collectionEntries.filter(x=>x.state==="organized"&&plugin.collectionSelection.has(x.id)).flatMap(x=>x.note_paths||[]))];}
function renderAssistant(body,plugin){
  const doc=body.ownerDocument,e=(p,t,text,c)=>element(doc,p,t,text,c);e(body,"h3","AI 助手");e(body,"p","选定范围、按模板整理，结果在中栏“提炼整理”审阅。","mla-muted");
  e(body,"p","模型尚未连接 · 可先用本地原文整理完成流程。","mla-muted");
  for(const[action,label]of Object.entries(labels)){const b=e(body,"button",label,"mla-button");b.type="button";b.addEventListener("click",()=>{const s=plugin.refinementUI||(plugin.refinementUI=defaults());Object.assign(s,{page:"new",action,scope:selectedPaths(plugin).length?"selection":"folder",preflight:null,error:"",feedback:""});void plugin.openRefinement();});}
  e(body,"p","分类按你的关键词规则建议主类；经验和摘要来自原文摘录，未经确认不改笔记。","mla-muted");
  const b=e(body,"button","查看任务与报告","mla-button");b.type="button";b.addEventListener("click",()=>{plugin.refinementUI=plugin.refinementUI||defaults();plugin.refinementUI.page="tasks";void plugin.openRefinement();});
}
function renderSettings(container,plugin){
  const doc=container.ownerDocument,e=(p,t,text,c)=>element(doc,p,t,text,c),a=plugin.Refinement.autoSettings();
  const section=e(container,"section",undefined,"mlf-settings-group");e(section,"h3","自动草稿");e(section,"p","开启后只处理指定目录中新建或修改的 Markdown。等待8秒稳定后合批，结果在“提炼整理 → 需要审阅”。不自动写回分类或批准经验；关闭 Obsidian 后暂停。","mlf-muted");
  const l=e(section,"label",undefined,"mlr-check"),enabled=e(l,"input");enabled.type="checkbox";enabled.checked=a.enabled;e(l,"span","启用自动生成草稿");
  const field=(label,value)=>{const l=e(section,"label",undefined,"mlf-field");e(l,"span",label);const n=e(l,"input");n.value=value;return n;};
  const folder=field("输入目录（只处理之后的变更）",a.folder);folder.placeholder="例如：项目资料";
  const actionLabel=e(section,"label",undefined,"mlf-field");e(actionLabel,"span","草稿模板");const action=e(actionLabel,"select");for(const[v,t]of[["experience","经验原文提炼"],["summary","逐篇摘录汇总"]]){const o=e(action,"option",t);o.value=v;}action.value=a.action;
  const limit=field("每批最多笔记数（1–20）",a.maxFiles);limit.type="number";limit.min="1";limit.max="20";
  const status=e(section,"p",plugin.refinementAutoError||"当前："+(a.enabled?"已开启":"已关闭"),"mlf-muted");status.setAttribute("role","status");
  const b=e(section,"button","保存自动草稿设置","mlc-button");b.addEventListener("click",async()=>{b.disabled=true;try{await plugin.Refinement.configureAuto({enabled:enabled.checked,folder:folder.value.trim(),action:action.value,maxFiles:limit.value});status.textContent="已保存 · "+(enabled.checked?"只监听指定目录之后的变更":"自动草稿已关闭");}catch(err){status.textContent=err.message;}finally{b.disabled=false;}});
}
module.exports={render,renderAssistant,renderSettings,defaults};
