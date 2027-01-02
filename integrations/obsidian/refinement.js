"use strict";
const {labels,states}=require("./refinement-host");
const {kinds}=require("./distillation");
const defaults=()=>({page:"tasks",filter:"discover",action:"lessons",provider:"local",scope:"notes",folder:"MensLink/收集/已整理",paths:[],query:"",title:"",rules:"项目复盘：复盘,教训,问题\n操作方法：步骤,教程,配置\n学习资料：学习,课程,知识",output:"MensLink/报告",preflight:null,error:"",feedback:"",busy:false,taskId:null,edits:null,approvals:[],discoveryFolder:"MensLink/报告",discoveryAction:"relations",discoveryPre:null,candidateEdits:{},memoryDrafts:{},memoryChecks:{},memoryQuery:""});
const activeMemory=m=>m.state==="approved"&&(!m.validity||m.validity==="current")&&(!m.expires_at||new Date(m.expires_at)>new Date());
function element(doc,parent,tag,text,cls=""){const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;parent.append(n);return n;}
function render(parent,plugin){
  const doc=parent.ownerDocument,e=(p,t,text,c)=>element(doc,p,t,text,c),state=plugin.refinementUI||(plugin.refinementUI=defaults()),host=plugin.Refinement;
  const root=e(parent,"section",undefined,"mlr");
  const refresh=()=>plugin.notifyCollection();
  function button(p,label,fn,primary=false,disabled=false){const b=e(p,"button",label,"mlc-button"+(primary?" mod-cta":""));b.type="button";let scope=p;while(scope&&!scope.dataset?.candidateId)scope=scope.parentElement||scope.parent;b.dataset.focus="refinement-"+(scope?.dataset.candidateId||"")+"-"+label;b.disabled=state.busy||disabled;b.addEventListener("click",()=>act(fn));return b;}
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
    const head=e(root,"div",undefined,"mlr-heading");e(head,"h2","提炼与记忆");button(head,"新建任务",()=>{state.page="new";state.preflight=null;state.edits=null;state.feedback="";},true);
    note("从已有报告寻找线索，逐条复核后保存成果；值得长期复用的内容，再单独批准为记忆。");
    const tabs=e(root,"div",undefined,"mlf-tabs");
    const groups={review:t=>t.state==="review",active:t=>["queued","running","paused","failed","cancelled"].includes(t.state),completed:t=>t.state==="completed"};
    tabs.setAttribute("aria-label","提炼与记忆工作区");
    for(const[id,title]of[["discover","建议发现"],["review","待复核"],["completed","成果"],["memory","有效记忆"],["active","任务进度"]]){const count=groups[id]?host.tasks.filter(groups[id]).length:id==="memory"?(host.memories||[]).filter(activeMemory).length:null;const b=button(tabs,title+(count===null?"":" "+count),async()=>{state.filter=id;state.feedback="";if(id==="memory")await host.refreshMemories?.();});b.setAttribute("aria-pressed",String(state.filter===id));}
    if(state.filter==="discover"){discovery();return;}
    if(state.filter==="memory"){memories();return;}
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
  function discovery(){
    e(root,"h3","选定一组报告，再找值得保留的内容");
    note("本地模式不会调用付费 AI：汇总原文、筛选经验语句，以及查找共同标签或重复经验。跨报告语义推理将在接通模型后提供。");
    const form=e(root,"div",undefined,"mlr-form"),pair=e(form,"div",undefined,"mlr-pair");
    field(pair,"报告所在目录",state.discoveryFolder||"MensLink/报告",v=>{state.discoveryFolder=v;state.discoveryPre=null;}).placeholder="例如：MensLink/报告 或 项目资料";
    choose(pair,"这次提炼什么",state.discoveryAction||"relations",Object.entries(kinds),v=>{state.discoveryAction=v;state.discoveryPre=null;});
    const descriptions={synthesis:"将每份报告的前几段原文编成综合成果，逐段复核。",lessons:"找出包含问题、教训、措施等关键词的经验原句。",relations:"比较多份报告的显式标签和逐字相同的经验语句；没有线索时如实留空。",memory:"把原文中的经验语句列为记忆候选，保存后仍须单独批准。"};
    note(descriptions[state.discoveryAction||"relations"],form);
    note("只在你确认后读取此目录。可纳入旧报告；草稿、队列说明和本轮提炼成果始终排除，避免循环。每批最多50份 / 2 MiB。",form);
    button(form,"预检报告范围",async()=>{state.discoveryPre=await host.preflight({kind:"folder",folder:(state.discoveryFolder||"MensLink/报告").trim().replace(/\/$/,""),includeReports:true,distillation:true,label:"报告发现 · "+state.discoveryFolder});},true);
    const pre=state.discoveryPre;
    if(pre){
      const box=e(form,"section",undefined,"mlr-preflight");e(box,"h3","即将读取 "+pre.manifest.length+" 份报告");note(pre.message+" 排除 "+pre.skipped.length+" 项。",box);
      const files=e(box,"details");e(files,"summary","核对文件清单");for(const f of pre.manifest)note(f.path,files);for(const f of pre.skipped)note(f.path+" · "+f.reason,files);
      if(pre.blocked)note("范围超出上限，请缩小目录。",box);
      button(box,"确认范围，生成待复核草稿",async()=>{
        if(state.discoveryPre!==pre)throw Error("范围已变化，请重新预检。");
        const t=await host.create(pre,{action:state.discoveryAction||"relations",provider:"local",output:"MensLink/提炼成果",rules:""});
        state.taskId=t.id;state.page="detail";state.edits=null;state.feedback="任务已创建。每条候选需你复核，未自动保存报告或加入记忆。";
      },true,pre.blocked||!pre.manifest.length);
    }
    const auto=host.autoSettings();const section=e(root,"div",undefined,"mlr-coverage");e(section,"h3","自动发现与费用");
    note("付费 AI：关闭。本轮仅本地处理，不产生模型调用费。",section);
    note(auto.enabled?"本地自动草稿已开启："+auto.folder+"。只监听之后的变更，按设置合批；宿主关闭后暂停。":"本地自动草稿：关闭。可以在设置中限定目录、等待时间、每日上限与运行时段。",section);
    button(section,"设置自动草稿",()=>plugin.openSettings());
  }
  function memories(){
    e(root,"h3","经你批准的正式记忆");note("保留具体内容版本、适用范围与原文证据。仅本地使用；不会自动改规则，也不会通过 MCP 开放。");
    choose(root,"记忆范围",state.memoryFilter||"active",[["active","有效记忆"],["history","失效与待核对记录"],["all","全部记录"]],value=>state.memoryFilter=value);
    field(root,"搜索记忆",state.memoryQuery||"",value=>{state.memoryQuery=value;draw();}).type="search";
    const list=e(root,"div");
    function draw(){list.replaceChildren();const entries=(host.memories||[]).filter(m=>state.memoryFilter==="all"||((state.memoryFilter||"active")==="active"?activeMemory(m):!activeMemory(m))).filter(m=>(m.title+" "+m.text+" "+m.scope).toLowerCase().includes((state.memoryQuery||"").toLowerCase()));
      if(!entries.length)note("还没有匹配记忆。先在成果中选择一条内容，填写适用范围，再明确批准。",list);
      for(const m of entries){const row=e(list,"article",undefined,"mlr-memory");e(row,"h3",m.title);e(row,"p",m.text,"mlr-quote");
        const expired=m.expires_at&&new Date(m.expires_at)<=new Date(),check=state.memoryChecks?.[m.id];
        note((m.state==="revoked"?"已撤销":expired?"已过期":m.validity==="stale"?"来源或成果已失效":m.validity==="legacy_unverified"?"历史记录 · 待重新提炼":m.validity==="unchecked"?"来源变更 · 等待核对":"已批准 · 本次来源核对有效")+" · "+m.scope,row);note("批准于 "+new Date(m.approved_at).toLocaleString("zh-CN")+"；有效期："+(m.expires_at?new Date(m.expires_at).toLocaleString("zh-CN"):"长期保留，使用前核对来源"),row);
        if(check)note(check.message,row);
        const actions=e(row,"div",undefined,"mlr-actions");button(actions,"查看成果",()=>host.open(m.report_path));
        if(m.state!=="revoked"){button(actions,"核对来源版本",async()=>{state.memoryChecks=state.memoryChecks||{};state.memoryChecks[m.id]=await host.checkMemory(m.id);});button(actions,"撤销记忆",()=>{state.revokeId=m.id;});}
        const evidence=e(row,"details");e(evidence,"summary","原文证据与版本");for(const source of m.sources){note(source.path+" · "+source.sha256,evidence);e(evidence,"p",source.quote,"mlr-quote");button(evidence,"打开来源",()=>host.open(source.path));}
        if(state.revokeId===m.id){note("撤销后保留审计记录，停止作为有效记忆。已有报告不会被删除。",row);button(row,"确认撤销",async()=>{await host.revokeMemory(m.id);state.revokeId=null;state.feedback="记忆已撤销。";});button(row,"保留记忆",()=>state.revokeId=null);}
      }
    }draw();
  }
  function newTask(){
    const heading=e(root,"div",undefined,"mlr-heading");button(heading,"返回任务",()=>{state.page="tasks";});e(heading,"h2","新建提炼任务");
    const form=e(root,"div",undefined,"mlr-form");
    const invalidate=()=>{state.preflight=null;};
    const pair=e(form,"div",undefined,"mlr-pair");
    choose(pair,"要做什么",state.action,[...Object.entries(kinds),...Object.entries(labels).filter(([id])=>!kinds[id])],value=>{state.action=value;if(kinds[value])state.provider="local";invalidate();});
    choose(pair,"处理方式",state.provider,[["local","本地原文整理"],...(plugin.config.organizationProvider==="scenario"?[["scenario","场景预置响应"]]:[])],value=>{state.provider=value;invalidate();});
    note(state.provider==="local"?"无需模型：按关键词建议主类，提取原文和经验语句，不作语义推理。":"仅用于已有合成案例；不向真实资料套用预置结果。",form);
    choose(form,"处理范围",state.scope,[["current","当前笔记"],["selection","仓库所选笔记"],["notes","选择库内笔记"],["folder","指定目录"],["vault","整个 Obsidian 库"]],value=>{state.scope=value;state.paths=[];invalidate();});
    if(state.scope==="current")note("当前笔记："+(plugin.refinementContextPath||"请先在 Obsidian 打开一篇笔记。"),form);
    if(state.scope==="selection"){
      const paths=selectedPaths(plugin);note("已选 "+paths.length+" 份已整理笔记。",form);for(const p of paths.slice(0,12))e(form,"p",p,"mlf-source");
    }
    if(state.scope==="folder")field(form,"库内目录",state.folder,value=>{state.folder=value;invalidate();}).placeholder="例如：项目资料";
    if(state.scope==="vault")note("按确认清单逐份读取；排除隐藏目录、链接、草稿和派生成果。旧报告可参与本轮提炼，本地提炼每批最多50份 / 2 MiB；旧分类任务上限500份 / 8 MiB。",form);
    if(state.scope==="notes"){
      const search=field(form,"搜索笔记路径",state.query,value=>{state.query=value;renderNotes();});search.type="search";
      const count=e(form,"p","已选 "+state.paths.length+" 份","mlf-muted"),list=e(form,"div",undefined,"mlr-note-picker");
      function renderNotes(){list.replaceChildren();const notes=host.notes(state.query,!!kinds[state.action]);for(const file of notes.slice(0,100)){const l=e(list,"label",undefined,"mlr-check"),c=e(l,"input");c.type="checkbox";c.checked=state.paths.includes(file.path);e(l,"span",file.path);c.addEventListener("change",()=>{state.paths=c.checked?[...state.paths,file.path]:state.paths.filter(x=>x!==file.path);count.textContent="已选 "+state.paths.length+" 份";invalidate();});}if(notes.length>100)note("只显示前100项，请搜索缩小列表。",list);if(!notes.length)note("没有匹配笔记。",list);}
      renderNotes();
    }
    const advanced=e(form,"details",undefined,"mlr-template");advanced.open=state.action==="classify";e(advanced,"summary","模板与输出");
    field(advanced,"报告标题（可选）",state.title,value=>state.title=value);
    note("模板："+(state.action==="experience"?"原文经验语句 → 来源版本 → 人工批准；无依据时不编造经验。":state.action==="summary"?"逐篇摘录 → 来源链接 → 完整覆盖清单。":"关键词 → 单一主类 → 属性变更预览；保留笔记位置。"),advanced);
    if(state.action==="classify")field(advanced,"分类规则 · 每行 主类：关键词,关键词",state.rules,value=>{state.rules=value;invalidate();},true);
    if(kinds[state.action])note("成果保存到 MensLink/提炼成果；每条复核后才保存，不回流为自动输入。",advanced);
    else choose(advanced,"报告保存目录",state.output,[["MensLink/报告","MensLink/报告"],["MensLink/草稿","MensLink/草稿"]],value=>state.output=value);
    button(form,"预检范围",async()=>{
      const scope={kind:state.scope,label:"",includeReports:!!kinds[state.action],distillation:!!kinds[state.action]};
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
      button(box,"确认范围并开始",async()=>{if(state.preflight!==pre)throw Error("范围或处理方式已变化，请重新预检。 ");const t=await host.create(pre,{action:state.action,provider:state.provider,output:kinds[state.action]?"MensLink/提炼成果":state.output,title:state.title,rules:state.rules});state.taskId=t.id;state.page="detail";state.edits=null;if(plugin.assistantUI){plugin.assistantUI.taskId=t.id;plugin.assistantUI.page="ai";}state.feedback="任务已创建。结果会保存在任务中，离开页面不会丢失。";},true,pre.blocked||!pre.manifest.length);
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
    if(p.workflow==="memory-v1"){candidateReview(t);return;}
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
        e(root,"h3","经验候选");note("保存报告后仍是候选。只批准你核对过的具体条目；正文或来源改变后需要重新提炼。这是旧任务的经验复核记录，不会加入正式记忆；如需正式记忆，请新建记忆候选任务。");
        const candidates=p.items.filter(x=>x.candidate);if(!candidates.length)note("没有明确的经验候选。不会为了填满页面而编造内容。");
        for(const item of candidates){const c=item.candidate,approved=p.approvals.some(a=>a.id===c.id),row=e(root,"section",undefined,"mlr-candidate");const l=e(row,"label",undefined,"mlr-check"),check=e(l,"input");check.type="checkbox";check.disabled=approved||state.busy;check.checked=approved||state.approvals.includes(c.id);check.addEventListener("change",()=>{state.approvals=check.checked?[...state.approvals,c.id]:state.approvals.filter(x=>x!==c.id);});e(l,"span",c.id+" · "+(approved?"已批准此版本":"待批准"));e(row,"p",c.text,"mlr-quote");note(item.path,row);}
        if(candidates.length)button(root,"确认所选旧经验（不加入记忆）",async()=>{if(!state.approvals.length)throw Error("请先勾选已经核对的经验。");const n=await host.approve(t.id,state.approvals);state.approvals=[];state.feedback="本任务已批准 "+n+" 条具体版本。来源或报告变化后需重新复核。";});
      }
      const report=e(root,"details");e(report,"summary","查看保存的报告内容");e(report,"pre",p.body,"mlr-quote");
    }
  }
  function candidateReview(t){
    const p=t.payload,candidates=p.candidates||[];
    if(!["review","completed"].includes(t.state))return;
    const accepted=candidates.filter(c=>c.decision==="accepted").length,pending=candidates.filter(c=>c.decision==="pending").length;
    e(root,"h3",t.state==="review"?"逐条复核":"已保存的成果");note("共 "+candidates.length+" 条 · 已保留 "+accepted+" 条 · 待复核 "+pending+" 条。保留仅表示纳入成果；加入正式记忆需要另一次明确批准。");
    if(p.candidate_limit_reached)note("本批已达到100条候选上限。其余线索未纳入，请缩小范围另建任务。");
    if(!candidates.length)note("没有找到符合本地规则的线索。可选择其他类型或范围；本次不会编造内容或生成空成果。");
    state.candidateEdits=state.candidateEdits||{};state.memoryDrafts=state.memoryDrafts||{};
    choose(root,"显示条目",state.candidateFilter||"all",[["all","全部候选"],["pending","仅待复核"],["accepted","已保留"],["rejected","已排除"]],v=>state.candidateFilter=v);
    for(const c of candidates.filter(c=>!state.candidateFilter||state.candidateFilter==="all"||c.decision===state.candidateFilter)){
      const row=e(root,"article",undefined,"mlr-review-item");row.dataset.candidateId=c.id;
      e(row,"h3",c.title);note(kinds[c.kind]+" · "+({pending:"待复核",accepted:"已保留",rejected:"已排除"})[c.decision],row);
      const key=t.id+":"+c.id;
      if(t.state==="review"&&!p.report_path){
        if(state.candidateEdits[key]===undefined)state.candidateEdits[key]=c.text;
        const editor=field(row,"提炼内容",state.candidateEdits[key],v=>state.candidateEdits[key]=v,true);editor.dataset.focus="candidate-"+c.id;editor.classList.add("mlr-item-editor");
        const actions=e(row,"div",undefined,"mlr-actions");
        button(actions,"保留此条",async()=>{await host.reviewCandidate(t.id,c.id,"accepted",state.candidateEdits[key]);},c.decision==="pending");
        button(actions,"排除此条",async()=>{await host.reviewCandidate(t.id,c.id,"rejected",state.candidateEdits[key]);});
        if(c.decision!=="pending")button(actions,"重新复核",()=>host.reviewCandidate(t.id,c.id,"pending"));
      }else e(row,"p",c.text,"mlr-quote");
      const evidence=e(row,"details");e(evidence,"summary","核对原文证据 · "+c.sources.length+" 处");for(const source of c.sources){note(source.path+" · code point "+source.start_codepoint+"–"+source.end_codepoint,evidence);e(evidence,"p",source.quote,"mlr-quote");button(evidence,"打开来源",()=>host.open(source.path));}
      if(t.state==="completed"&&c.decision==="accepted"){
        const existing=(host.memories||[]).find(m=>m.task_id===t.id&&m.candidate_id===c.id);
        if(existing)note(existing.state==="revoked"?"此条记忆已撤销，需新任务复核后再建立。":"已批准为正式记忆 · "+existing.scope,row);
        else{
          const d=e(row,"details",undefined,"mlr-memory-approval");e(d,"summary","把此条加入正式记忆");
          const draft=state.memoryDrafts[key]||(state.memoryDrafts[key]={scope:"",expires:""});
          const scope=field(d,"适用范围",draft.scope,v=>draft.scope=v);scope.dataset.focus="scope-"+c.id;scope.placeholder="例如：本项目发布前的资料复核";
          const expires=field(d,"到期日期（可选）",draft.expires,v=>draft.expires=v);expires.dataset.focus="expires-"+c.id;expires.type="date";
          note("批准具体内容和来源版本，仅限本地；不会授予 Agent 访问权限。",d);
          button(d,"确认批准这条记忆",async()=>{const expiresAt=draft.expires?new Date(draft.expires+"T23:59:59").toISOString():null;await host.approveMemory(t.id,c.id,{scope:draft.scope,expiresAt});state.feedback="这条记忆已独立保存，可以在“记忆”中核对或撤销。";});
        }
      }
    }
    if(t.state==="review"){
      note("编辑后请对该条再次点击保留或排除。逐条复核完成后，保存已保留内容为普通 Markdown。");
      button(root,"保存已复核成果到 Obsidian",async()=>{if(candidates.some(c=>state.candidateEdits[t.id+":"+c.id]!==undefined&&state.candidateEdits[t.id+":"+c.id]!==c.text))throw Error("请先确认每条编辑。");const report=await host.publish(t.id);state.feedback="已保存 "+report+"；没有自动创建正式记忆。";},true,!!pending||!accepted);
    }else button(root,"打开成果笔记",()=>host.open(p.report_path),true);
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
  const section=e(container,"section",undefined,"mlf-settings-group");e(section,"h3","自动草稿");e(section,"p","仅本地处理，不调用付费 AI。开启后只处理指定目录之后新建或修改的 Markdown，按等待时间合批，结果在“提炼与记忆 → 待复核”。不自动保存成果或批准记忆；关闭 Obsidian 后暂停。不回填历史，不监听报告及提炼成果。","mlf-muted");
  const l=e(section,"label",undefined,"mlr-check"),enabled=e(l,"input");enabled.type="checkbox";enabled.checked=a.enabled;e(l,"span","启用自动生成草稿");
  const field=(label,value)=>{const l=e(section,"label",undefined,"mlf-field");e(l,"span",label);const n=e(l,"input");n.value=value;return n;};
  const folder=field("输入目录（只处理之后的变更）",a.folder);folder.placeholder="例如：项目资料";
  const actionLabel=e(section,"label",undefined,"mlf-field");e(actionLabel,"span","草稿模板");const action=e(actionLabel,"select");for(const[v,t]of[...Object.entries(kinds),["experience","旧经验原文提炼"],["summary","旧逐篇摘录汇总"]]){const o=e(action,"option",t);o.value=v;}action.value=a.action;
  const limit=field("每批最多笔记数（1–20）",a.maxFiles);limit.type="number";limit.min="1";limit.max="20";
  const wait=field("变更稳定等待秒数（8–3600）",a.waitSeconds??8);wait.type="number";wait.min="8";wait.max="3600";
  const daily=field("每日最多自动任务（1–20）",a.dailyLimit??20);daily.type="number";daily.min="1";daily.max="20";
  const start=field("本地运行开始时刻（0–23点）",a.startHour??0);start.type="number";start.min="0";start.max="23";
  const end=field("本地运行结束时刻（1–24点）",a.endHour??24);end.type="number";end.min="1";end.max="24";
  e(section,"p","最多保留500份变更待办；达到每日上限后保留至下一天。无常驻服务；本地时间以电脑为准。付费 AI 的金额预算与定时生成本轮不启用。","mlf-muted");
  const status=e(section,"p",plugin.refinementAutoError||"当前："+(a.enabled?"已开启":"已关闭"),"mlf-muted");status.setAttribute("role","status");
  const b=e(section,"button","保存自动草稿设置","mlc-button");b.addEventListener("click",async()=>{b.disabled=true;try{await plugin.Refinement.configureAuto({enabled:enabled.checked,folder:folder.value.trim(),action:action.value,maxFiles:limit.value,waitSeconds:wait.value,dailyLimit:daily.value,startHour:start.value,endHour:end.value});status.textContent="已保存 · "+(enabled.checked?"只监听指定目录之后的变更":"自动草稿已关闭");}catch(err){status.textContent=err.message;}finally{b.disabled=false;}});
}
module.exports={render,renderAssistant,renderSettings,defaults};
