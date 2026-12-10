"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const distill=require("./distillation");
const hash = text => createHash("sha256").update(text).digest("hex");
const clone = value => JSON.parse(JSON.stringify(value));
const labels = {classify:"分类整理", summary:"汇总报告", experience:"经验提炼",...distill.kinds};
const states = {queued:"等待中",running:"处理中",paused:"已暂停",review:"需要审阅",completed:"已完成",cancelled:"已取消",failed:"处理失败"};
const OUTPUTS = ["MensLink/收藏", "MensLink/草稿", "MensLink/报告", "MensLink/整理记录", "MensLink/收集/待整理", "MensLink/收集/整理失败", "MensLink/提炼成果"];
function validPath(value){return typeof value === "string" && value.length < 2000 && !/[\\\r\n\[\]#^:]/.test(value) && !value.split("/").some(s=>!s || s === "." || s === ".." || s.startsWith("."));}
function excluded(p,includeReports=false){return OUTPUTS.filter(root=>!includeReports||root!=="MensLink/报告").some(root=>p===root||p.startsWith(root+"/"));}
function bodyText(text){
  let body=text.replace(/^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  // 旧收集笔记的来源说明不是原文内容。
  if(body.includes("## 正文或摘录"))body=body.split("## 正文或摘录")[1].split("## 我的笔记")[0];
  return body.trim();
}
function suggestCategory(name,text,rules){
  const content=(name+"\n"+text).toLowerCase();
  for(const line of String(rules||"").split(/\r?\n/)){
    const parts=line.split(/[:：]/);
    if(parts.length!==2||!parts[0].trim())continue;
    if(parts[1].split(/[,，|]/).some(word=>word.trim()&&content.includes(word.trim().toLowerCase())))
      return parts[0].trim().slice(0,60);
  }
  return "";
}
function localItem(file,text,task){
  const body=bodyText(text), lines=body.split(/\r?\n/).map(x=>x.trim()).filter(x=>x && !/^(#|>|```)/.test(x));
  const suggestion=suggestCategory(file.path,body,task.rules);
  const category=suggestion||"未分类";
  const quote=(lines.join("\n")||body).slice(0,1600);
  const experience=lines.filter(line=>/问题|原因|教训|经验|措施|结果|建议|验证|失败|避免|应该|必须|确认|回滚/.test(line)).slice(0,6).join("\n").slice(0,1200);
  return {path:file.path,sha256:hash(text),quote,category,tags:["menslink"],
    reason:suggestion?"命中你填写的关键词规则；请复核分类。":"未命中分类规则，保留为未分类。",
    candidate:task.action==="experience" && experience ? {id:"exp-"+hash(file.path).slice(0,12),text:experience,version:hash(experience),status:"candidate"}:null};
}
function reportBody(task){
  const p=task.payload;
  if(p.workflow==="memory-v1")return distill.body(p.candidates||[]);
  return p.items.map(x=>["## "+x.path.split("/").pop().replace(/\.md$/i,""),"", "来源：[["+x.path.replace(/\.md$/i,"")+"]]", "",
    ...(p.action==="experience" ? x.candidate ? ["### 经验候选 · "+x.candidate.id,"", x.candidate.text,"", "适用条件、反例和结论需人工复核。"] : ["未提取到明确的经验语句；保留原文摘录供审阅。","",x.quote]
      : p.action==="classify" ? ["建议主类："+x.category,"",x.reason,"",x.quote] : [x.quote]), ""]).flat().join("\n");
}
function markdown(task){
  const p=task.payload;
  return ["---", "menslink_kind: "+p.action,"menslink_task: "+task.id,"provider: "+p.provider,"memory_status: candidate","agent_allowed: false","---","", "# "+p.title,"", "> "+p.disclosure,"",
    "范围："+p.scope.label+"；已处理 "+p.items.length+" / "+p.manifest.length+" 份。排除 "+p.excluded+" 项。", "",
    p.body,"", "## 来源版本","",...p.items.map(x=>"- [["+x.path.replace(/\.md$/i,"")+"]] · SHA256 `"+x.sha256+"`"),""].join("\n");
}
function createRefinementHost(plugin,{TFile,processing,checked,ensureFolder,settleMs=8000}){
  const vault=plugin.app.vault;
  let tasks=[],memories=[],ready,closed=false,pumping=false,tail=Promise.resolve(),autoTimer;
  const controls=new Map(),activeLocks=new Set(),dirty=new Set();
  function notify(){plugin.notifyCollection?.();}
  function serial(fn){const next=tail.then(fn);tail=next.catch(()=>{});return next;}
  function current(id){const task=tasks.find(x=>x.id===id);if(!task)throw Error("任务不存在，请刷新。");return task;}
  async function save(task,state=task.state){
    const snapshot=await processing.refinement({operation:"save",id:task.id,expected_revision:task.revision,state,payload:task.payload});
    tasks=snapshot.tasks;notify();return current(task.id);
  }
  function safeFile(relative){
    if(!validPath(relative)||!relative.toLowerCase().endsWith(".md"))throw Error("范围只接受库内普通 Markdown 笔记。");
    const base=vault.adapter.getBasePath(),full=path.join(base,...relative.split("/"));
    for(let p=full;p!==base;p=path.dirname(p)){
      if(!p.startsWith(base+path.sep))throw Error("笔记路径越界。");
      if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())throw Error("不读取链接或联接目录中的笔记。");
    }
    const file=vault.getAbstractFileByPath(relative);
    if(!(file instanceof TFile))throw Error("笔记已移走或删除："+relative);
    return file;
  }
  const api={
    get tasks(){return tasks;},get memories(){return memories;},get labels(){return labels;},get states(){return states;},
    async init(){
      if(ready)return ready;
      ready=serial(async()=>{
        tasks=(await processing.refinement({operation:"list"})).tasks;
        if(processing.memory)memories=(await processing.memory({operation:"list"})).entries;
        // 关库后不偷偷继续；保留逐文件检查点，等用户继续。
        for(const value of tasks.filter(x=>["queued","running"].includes(x.state))){const t=clone(value);t.payload.error="上次关闭时任务未完成，点击继续从检查点恢复。";await save(t,"paused");}
        for(const value of tasks.filter(x=>x.payload.pending_classification)){
          const t=clone(value),pending=t.payload.pending_classification;
          let actual;try{actual=hash(await vault.read(safeFile(pending.path)));}catch{t.payload.error="上次分类的来源已移走或删除，请新建任务复核。";await save(t);continue;}
          if(actual===pending.after){t.payload.items.find(x=>x.path===pending.path).sha256=actual;t.payload.applied[pending.path]=actual;delete t.payload.pending_classification;await save(t);}
          else if(actual===pending.before){delete t.payload.pending_classification;await save(t);}
          else {t.payload.error="上次分类写入期间笔记被修改，请保留已有笔记并新建任务复核。";await save(t);}
        }
        const auto=api.autoSettings();
        if(auto.enabled)for(const relative of (auto.pendingPaths||[]))if(validPath(relative)&&relative.startsWith(auto.folder+"/")&&!excluded(relative))dirty.add(relative);
        if(dirty.size)scheduleAuto();
        notify();
      });
      ready.catch(()=>{ready=null;});return ready;
    },
    notes(query="",includeReports=false){return vault.getMarkdownFiles().filter(f=>validPath(f.path)&&!excluded(f.path,includeReports)&&f.path.toLowerCase().includes(query.toLowerCase())).map(f=>({path:f.path,size:f.stat.size,mtime:f.stat.mtime}));},
    async preflight(scope){
      let raw;
      if(scope.kind==="vault")raw=vault.getMarkdownFiles();
      else if(scope.kind==="folder"){
        if(!validPath(scope.folder))throw Error("请选择库内目录，不含隐藏目录或上级路径。");
        raw=vault.getMarkdownFiles().filter(f=>f.path.startsWith(scope.folder+"/"));
      }else{
        const paths=[...new Set(scope.paths||[])];
        if(!paths.length)throw Error("请先选择笔记。");
        raw=paths.map(p=>vault.getAbstractFileByPath(p)).filter(f=>f instanceof TFile);
        if(raw.length!==paths.length)throw Error("部分笔记已移走，请重新选择范围。");
      }
      const manifest=[],skipped=[];
      for(const f of raw){
        if(!validPath(f.path)||excluded(f.path,scope.includeReports===true)){skipped.push({path:f.path,reason:"隐藏、未纳入的报告、派生成果或路径不支持"});continue;}
        try{safeFile(f.path);}catch{skipped.push({path:f.path,reason:"链接或无法访问"});continue;}
        if(f.stat.size>512*1024){skipped.push({path:f.path,reason:"超过单份 512 KiB"});continue;}
        manifest.push({path:f.path,size:f.stat.size,mtime:f.stat.mtime});
      }
      manifest.sort((a,b)=>a.path.localeCompare(b.path,"zh-CN"));
      const bytes=manifest.reduce((n,f)=>n+f.size,0);
      const small=scope.distillation===true;
      return {scope:clone(scope),manifest,skipped,bytes,blocked:manifest.length>(small?50:500)||bytes>(small?2:8)*1024*1024,
        message:"只预检路径与大小，确认开始后才读取正文；不发送到网络。"};
    },
    async create(preflight,options){
      await api.init();
      if(!preflight?.manifest.length||preflight.blocked)throw Error("范围为空或超出每批 500 份 / 8 MiB，请缩小目录。");
      if(!labels[options.action]||!["local","scenario"].includes(options.provider))throw Error("请选择当前可用的处理方式。");
      if(options.provider==="scenario"&&plugin.config.organizationProvider!=="scenario")throw Error("当前未启用场景适配器。");
      const modern=Object.hasOwn(distill.kinds,options.action);
      if(modern&&(preflight.manifest.length>50||preflight.bytes>2*1024*1024))throw Error("本地提炼每批最多50份 / 2 MiB，请缩小范围。");
      if(modern&&options.provider!=="local")throw Error("本轮提炼与记忆只使用本地处理，不调用付费 AI。");
      if(!(modern?["MensLink/提炼成果"]:["MensLink/草稿","MensLink/报告"]).includes(options.output))throw Error("请选择独立的草稿或报告目录。");
      const payload={...clone(options),vault_root:vault.adapter.getBasePath(),scope:preflight.scope,manifest:preflight.manifest,excluded:preflight.skipped.length,skipped:preflight.skipped.slice(0,80),index:0,items:[],approvals:[],applied:{},
        title:options.title?.trim().slice(0,120)||labels[options.action]+" · "+new Date().toLocaleDateString("zh-CN"),rules:String(options.rules||"").slice(0,10000),
        created_at:new Date().toISOString(),disclosure:options.provider==="local"?"本地原文整理 · 未调用模型。每篇最多1600字摘录，经验最多6行／1200字；关键词分类供你审阅，不代表语义推理或已验证经验。":"场景预置响应 · 未调用模型，仅匹配合成资料正文。"};
      if(modern){
        payload.workflow="memory-v1";payload.candidates=[];
        payload.disclosure="本地处理 · 不调用 AI。综合报告每份取前4段、每段最多500字；经验与记忆每份取最多8条关键词语句、每条800字；关联只识别显式共同标签和逐字重复的经验。最多生成100条候选，不能代替语义综合或全文理解。每条须人工复核，保存成果不会自动加入记忆。";
      }
      const task=await serial(async()=>{const s=await processing.refinement({operation:"create",state:"queued",payload});tasks=s.tasks;notify();return tasks[0];});
      void pump();return task;
    },
    async importLegacy(review){
      await api.init();
      if(!review?.proposal||!Array.isArray(review.sources)||!labels[review.proposal.action])throw Error("旧草稿合同不可识别；已保留原始备份。");
      const key=hash(JSON.stringify(review));const existing=tasks.find(t=>t.payload.legacy_key===key);if(existing)return existing.id;
      const pre=await api.preflight({kind:"selection",paths:review.sources.map(x=>x.path),label:"更新前保留的草稿"});
      const p=review.proposal,body=(p.sections||[]).map(s=>"## "+s.heading+"\n\n"+s.body).join("\n\n");
      const payload={action:p.action,provider:p.provider||"scenario",output:"MensLink/报告",title:p.title||labels[p.action],rules:"",scope:pre.scope,manifest:pre.manifest,excluded:pre.skipped.length,skipped:pre.skipped,index:pre.manifest.length,body,created_at:new Date().toISOString(),legacy_key:key,applied:{},approvals:[],disclosure:p.disclosure+"；从更新前草稿恢复，保存时复核原始来源版本。",
        items:review.sources.map((s,i)=>({path:s.path,sha256:(p.evidence||[]).find(e=>e.source_id===s.id)?.content_sha256||hash(s.text),quote:((p.evidence||[]).find(e=>e.source_id===s.id)?.quote||"").slice(0,1600),category:(p.suggestions||[]).find(x=>x.source_id===s.id)?.category||"未分类",reason:"更新前草稿保留",candidate:p.action==="experience"&&i===0?{id:"exp-legacy-"+key.slice(0,12),text:body,version:hash(body),status:"candidate"}:null}))};
      return serial(async()=>{tasks=(await processing.refinement({operation:"create",state:"queued",payload})).tasks;let t=tasks[0];t=await save(t,"running");t=await save(t,"review");return t.id;});
    },
    async control(id,action){
      await api.init();
      const old=current(id);
      if(action==="pause"&&!['queued','running'].includes(old.state))return;
      if(action==="resume"&&!['paused','failed'].includes(old.state))return;
      if(action==="cancel"&&['completed','cancelled'].includes(old.state))return;
      if(action==="cancel"&&activeLocks.has(id))throw Error("正在完成本次确认，请稍候。");
      controls.set(id,action);
      await serial(async()=>{const t=clone(current(id));if(action==="resume"){t.payload.error="";await save(t,"running");}else await save(t,action==="pause"?"paused":"cancelled");});
      if(action==="resume"){controls.delete(id);void pump();}
    },
    async edit(id,changes){return serial(async()=>{const t=clone(current(id));if(t.state!=="review")throw Error("只有待审阅草稿可以修改。");if(typeof changes.body==="string"&&changes.body.length>2_000_000)throw Error("报告过大。");
      if(t.payload.report_path)throw Error("报告保存已开始，请先重试完成保存。");
      if(typeof changes.body==="string")t.payload.body=changes.body;
      if(typeof changes.title==="string")t.payload.title=changes.title.slice(0,120);
      if(changes.categories)for(const x of t.payload.items){if(changes.categories[x.path]!==undefined){const c=changes.categories[x.path].trim();if(!c||c.length>60||/[\r\n]/.test(c))throw Error("主类请填写1–60字。");x.category=c;}}
      return save(t);});},
    async validate(id){
      const t=current(id);const changed=[];
      for(const item of t.payload.items){try{if(hash(await vault.read(safeFile(item.path)))!==item.sha256||(item.source_id&&!(await processing.catalog({operation:"validate",source_id:item.source_id,revision_id:item.revision_id})).current))changed.push(item.path);}catch{changed.push(item.path);}}
      return changed;
    },
    async publish(id){return locked(id,()=>publishTask(id));},
    async reviewCandidate(id,candidateId,decision,text){return locked(id,async()=>{
      const t=clone(current(id)),p=t.payload;
      if(t.state!=="review"||p.workflow!=="memory-v1"||p.report_path)throw Error("只有尚未保存成果的待复核条目可以修改。");
      const c=p.candidates.find(x=>x.id===candidateId);
      if(!c||!["accepted","rejected","pending"].includes(decision))throw Error("请选择具体条目及复核结果。");
      const content=typeof text==="string"?text.trim():c.text;
      if(!content||content.length>100000)throw Error("条目内容须为1–100000字。");
      c.text=content;c.version=hash(content);c.decision=decision;c.reviewed_at=decision==="pending"?null:new Date().toISOString();
      p.body=reportBody(t);return save(t);
    });},
    async approveMemory(id,candidateId,{scope,expiresAt=null}){return locked(id,async()=>{
      const t=current(id),c=t.payload.candidates?.find(x=>x.id===candidateId);
      if(t.state!=="completed"||t.payload.workflow!=="memory-v1"||c?.decision!=="accepted")throw Error("先逐条复核并保存成果，再单独批准正式记忆。");
      if(!scope?.trim())throw Error("请填写这条记忆的适用范围。");
      if((await api.validate(id)).length)throw Error("来源已变化，不能沿用旧条目创建正式记忆；请重新提炼。");
      if(hash(await vault.read(safeFile(t.payload.report_path)))!==t.payload.report_sha256)throw Error("成果已被修改，请重新提炼和复核。");
      memories=(await processing.memory({operation:"approve",task_id:id,candidate_id:candidateId,scope:scope.trim(),expires_at:expiresAt})).entries;notify();return memories;
    });},
    async refreshMemories(){if(processing.memory){const snapshot=await processing.memory({operation:"list"});if(!closed){memories=snapshot.entries;notify();}}},
    async revokeMemory(id){return serial(async()=>{
      const m=memories.find(x=>x.id===id);if(!m)throw Error("记忆不存在，请刷新。");
      memories=(await processing.memory({operation:"revoke",id,expected_revision:m.revision})).entries;notify();
    });},
    async checkMemory(id){
      memories=(await processing.memory({operation:"list"})).entries;notify();
      const m=memories.find(x=>x.id===id);if(!m)throw Error("记忆不存在。");
      if(m.validity==="stale")return {state:"stale",message:"来源修订、授权或成果已失效，需重新提炼。"};
      if(m.validity==="legacy_unverified")return {state:"stale",message:"历史记忆尚未绑定统一修订，请重新提炼；原记录保留。"};
      if(m.state==="revoked")return {state:"revoked",message:"已撤销，保留历史记录。"};
      if(m.expires_at&&new Date(m.expires_at)<=new Date())return {state:"expired",message:"已过期，需重新提炼和复核。"};
      for(const source of m.sources){try{
        const text=await vault.read(safeFile(source.path));
        if(hash(text)!==source.sha256||Array.from(text).slice(source.start_codepoint,source.end_codepoint).join("")!==source.quote)return {state:"stale",message:"来源已变化或引用不匹配，需重新提炼："+source.path};
      }catch{return {state:"stale",message:"来源已移走或删除："+source.path};}}
      try{if(hash(await vault.read(safeFile(m.report_path)))!==m.report_sha256)return {state:"stale",message:"成果已修改，需重新复核。"};}catch{return {state:"stale",message:"成果已移走或删除。"};}
      return {state:"current",message:"本次来源与成果版本一致 · 仍仅限本地使用。"};
    },
    async approve(id,candidateIds){return locked(id,async()=>{
      const t=clone(current(id));if(t.state!=="completed"||t.payload.action!=="experience")throw Error("请先保存经验报告，再选择需要批准的条目。");
      if((await api.validate(id)).length)throw Error("来源已变化，经验需要重新提炼和复核。");
      if(hash(await vault.read(safeFile(t.payload.report_path)))!==t.payload.report_sha256)throw Error("报告已在 Obsidian 中修改，旧批准版本不能沿用。请新建任务复核。");
      for(const item of t.payload.items.filter(x=>x.candidate&&candidateIds.includes(x.candidate.id))){
        if(!t.payload.body.includes(item.candidate.text))throw Error("候选在报告中已被修改；请新建任务复核此版本。");
        if(!t.payload.approvals.some(a=>a.id===item.candidate.id))t.payload.approvals.push({id:item.candidate.id,version:item.candidate.version,source_path:item.path,source_sha256:item.sha256,report_sha256:t.payload.report_sha256,approved_at:new Date().toISOString()});
      }
      await save(t);return t.payload.approvals.length;
    });},
    async classify(id){return locked(id,async()=>{
      let t=clone(current(id));if(t.state!=="review"||t.payload.action!=="classify")throw Error("只有待审阅分类任务可以应用。");
      if(t.payload.pending_classification)throw Error("上次分类写入尚未核对，请重新加载插件恢复检查点后重试。");
      if((await api.validate(id)).length)throw Error("来源已修改，请重新预检和分类。");
      for(const item of t.payload.items){
        if(t.payload.applied[item.path])continue;
        const file=safeFile(item.path),source=await vault.read(file);
        const categoryLine="menslink_category: "+JSON.stringify(item.category),tagsLine="menslink_tags: [menslink]";
        const hasFront=/^(?:\uFEFF)?---\r?\n/.test(source);
        if(hasFront&&!/^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(source))throw Error("笔记属性区没有结束标记，请先修正："+item.path);
        if(hasFront&&/^menslink_(category|tags):\s*[>|]/m.test(source))throw Error("保留属性含多行内容，请先在 Obsidian 调整后再分类："+item.path);
        const updated=hasFront ? source.replace(/^((?:\uFEFF)?---\r?\n)([\s\S]*?)(\r?\n---)/,(_,head,front,end)=>head+front.replace(/^menslink_category:.*(?:\r?\n|$)/gm,"").replace(/^menslink_tags:.*(?:\r?\n|$)/gm,"")+"\n"+categoryLine+"\n"+tagsLine+end) : "---\n"+categoryLine+"\n"+tagsLine+"\n---\n\n"+source;
        // 每项写入意图先持久化，崩溃后只接受精确的新版本。
        t=clone(current(id));t.payload.pending_classification={path:item.path,before:item.sha256,after:hash(updated)};await save(t);
        await vault.process(file,old=>{if(hash(old)!==item.sha256)throw Error("笔记在确认时被修改，停止应用："+item.path);return updated;});
        t=clone(current(id));t.payload.items.find(x=>x.path===item.path).sha256=hash(updated);t.payload.applied[item.path]=hash(updated);delete t.payload.pending_classification;await save(t);
      }
      t=clone(current(id));t.payload.body=reportBody(t);await save(t);return publishTask(id);
    });},
    async open(relative){const file=safeFile(relative);const leaf=plugin.app.workspace.getLeaf("tab");await leaf.openFile(file,{active:true});await plugin.app.workspace.revealLeaf(leaf);},
    async refresh(){await api.init();await serial(async()=>{tasks=(await processing.refinement({operation:"list"})).tasks;if(processing.memory)memories=(await processing.memory({operation:"list"})).entries;notify();});},
    autoSettings(){return {...{enabled:false,folder:"",action:"experience",output:"MensLink/草稿",maxFiles:20,waitSeconds:8,dailyLimit:20,startHour:0,endHour:24},...(plugin.config.refinementAuto||{})};},
    async configureAuto(value){
      if(value.enabled&&(!validPath(value.folder)||value.folder.startsWith("MensLink/草稿")||value.folder.startsWith("MensLink/报告")))throw Error("请选择有效输入目录，且不能是报告或草稿目录。");
      if(value.enabled&&(!vault.getAbstractFileByPath(value.folder)||vault.getAbstractFileByPath(value.folder) instanceof TFile))throw Error("输入目录不存在或选择的是文件。");
      if(value.enabled&&excluded(value.folder+"/probe.md"))throw Error("自动草稿仅监听原始输入目录，不能监听状态、报告或提炼成果。");
      const bounded=(v,min,max,fallback)=>Number.isFinite(Number(v))?Math.max(min,Math.min(max,Math.floor(Number(v)))):fallback;
      const startHour=bounded(value.startHour,0,23,0),endHour=bounded(value.endHour,1,24,24);
      if(startHour>=endHour)throw Error("结束时刻须晚于开始时刻；跨午夜请拆分为白天时段。");
      const pending=api.autoSettings().folder===value.folder?[...new Set([...dirty,...(api.autoSettings().pendingPaths||[])])].slice(0,500):[];
      plugin.config.refinementAuto={enabled:!!value.enabled,folder:value.folder,action:[...Object.keys(distill.kinds),"summary","experience"].includes(value.action)?value.action:"experience",output:Object.hasOwn(distill.kinds,value.action)?"MensLink/提炼成果":"MensLink/草稿",maxFiles:bounded(value.maxFiles,1,20,20),waitSeconds:bounded(value.waitSeconds,8,3600,8),dailyLimit:bounded(value.dailyLimit,1,20,20),startHour,endHour,pendingPaths:pending};
      await plugin.saveData(plugin.config);clearTimeout(autoTimer);dirty.clear();pending.forEach(p=>dirty.add(p));plugin.refinementAutoError="";if(value.enabled&&dirty.size)scheduleAuto();
    },
    changed(file){
      if(!closed&&file?.path&&memories.some(m=>m.state==="approved"&&(m.report_path===file.path||m.sources.some(s=>s.path===file.path)))){
        memories=memories.map(m=>m.state==="approved"?{...m,validity:"unchecked"}:m);notify();
        void api.refreshMemories().catch(e=>{plugin.refinementLoadError="记忆有效性核对失败："+e.message;notify();});
      }
      const a=api.autoSettings();if(closed||!a.enabled||!file?.path?.startsWith(a.folder+"/")||excluded(file.path)||!file.path.endsWith(".md"))return;
      if(!dirty.has(file.path)&&dirty.size>=500){plugin.refinementAutoError="自动草稿积压已达500份，请先处理现有待办；本次变更未纳入。";notify();return;}
      dirty.add(file.path);clearTimeout(autoTimer);scheduleAuto();
      plugin.config.refinementAuto.pendingPaths=[...dirty].slice(0,500);
      void plugin.saveData(plugin.config).catch(e=>{plugin.refinementAutoError="自动草稿范围未保存："+e.message;notify();});
    },
    dispose(){closed=true;clearTimeout(autoTimer);}
  };
  async function publishTask(id){
      let t=clone(current(id));if(!["review","completed"].includes(t.state))throw Error("请等待任务完成并审阅草稿。");
      if(t.payload.workflow==="memory-v1"){
        const candidates=t.payload.candidates||[];
        if(candidates.some(c=>c.decision==="pending"))throw Error("每条结果都需人工复核，请先逐条保留或排除。");
        if(!candidates.some(c=>c.decision==="accepted"))throw Error("没有已保留的条目，不创建空成果；可取消本任务。");
      }
      if((await api.validate(id)).length)throw Error("来源在处理后已变化，请新建任务复核；本次不会保存报告。");
      const target=t.payload.report_path||t.payload.output+"/"+t.payload.title.replace(/[\\/:*?"<>|#^[\]\r\n]/g,"-").slice(0,65)+"-"+id.slice(0,8)+".md";checked(target);
      const content=markdown(t),digest=hash(content);
      if(t.payload.report_path && digest!==t.payload.report_sha256)throw Error("报告保存版本已变化，请保留原文件并新建任务。");
      // 先记录写入意图；文件已写但进程退出时，重试核对同一内容，绝不覆盖用户改动。
      if(!t.payload.report_path){t.payload.report_path=target;t.payload.report_sha256=digest;t=await save(t);}
      const existing=vault.getAbstractFileByPath(target);
      if(existing){if(hash(await vault.read(safeFile(target)))!==t.payload.report_sha256)throw Error("已有报告被修改或同名位置被占用，保留原文件。请另建任务。");}
      else {await ensureFolder(t.payload.output);await vault.create(target,content);}
      t=clone(current(id));t.payload.report_sha256=hash(await vault.read(safeFile(target)));await save(t,"completed");return target;

  }
  async function locked(id,fn){
    if(activeLocks.has(id))throw Error("任务正在保存，请稍候。");activeLocks.add(id);
    try{return await serial(fn);}finally{activeLocks.delete(id);}
  }
  async function pump(){
    if(pumping||closed)return;pumping=true;
    try{
      while(!closed){
        const value=tasks.find(t=>["queued","running"].includes(t.state));if(!value)break;
        try{
          await serial(async()=>{let t=clone(current(value.id));if(t.state==="queued")await save(t,"running");});
          while(!closed){
            let t=current(value.id);if(t.state!=="running")break;
            const p=t.payload;
            if(p.index>=p.manifest.length){await serial(async()=>{const done=clone(current(t.id));if(closed||done.state!=="running")return;
              if(done.payload.workflow==="memory-v1"){done.payload.candidates=distill.build(done.payload.items,done.payload.action);done.payload.candidate_limit_reached=done.payload.candidates.length>=100;}
              done.payload.body=reportBody(done);await save(done,"review");});break;}
            const next=p.manifest[p.index],file=safeFile(next.path);
            if(file.stat.mtime!==next.mtime||file.stat.size!==next.size)throw Error("预检后来源已变化，请取消并重新选择范围："+next.path);
            const text=await vault.read(file);if(Buffer.byteLength(text,"utf8")>512*1024)throw Error("来源超过大小上限。");
            let item=p.workflow==="memory-v1"?distill.extract(file.path,text):localItem(file,text,p);
            if(processing.catalog){
              const snapshot=await processing.catalog({operation:"capture",task_id:t.id,vault_root:vault.adapter.getBasePath(),note_path:file.path,expected_sha256:hash(text)});
              item.source_id=snapshot.source_id;item.revision_id=snapshot.revision_id;
              for(const evidence of [...(item.excerpts||[]),...(item.lessons||[])])Object.assign(evidence,{source_id:snapshot.source_id,revision_id:snapshot.revision_id});
            }
            if(p.provider==="scenario"){
              const response=await processing.organization({action:p.action,provider:"scenario",sources:[{id:hash(file.path),name:file.basename||file.path,path:file.path,text}]});
              const suggestion=response.suggestions[0];item.category=suggestion?.category||"未分类";item.reason=suggestion?.reason||"场景预置分类";
              item.quote=response.sections.map(s=>s.heading+"\n"+s.body).join("\n\n");
              if(p.action==="experience")item.candidate={id:"exp-"+hash(file.path).slice(0,12),text:item.quote,version:hash(item.quote),status:"candidate"};
            }
            await serial(async()=>{const fresh=clone(current(t.id));if(closed||fresh.state!=="running"||controls.has(t.id))return;fresh.payload.items.push(item);fresh.payload.index++;await save(fresh);});
            await new Promise(resolve=>setTimeout(resolve,0));
          }
        }catch(error){if(closed)break;await serial(async()=>{const t=clone(current(value.id));if(t.state!=="running")return;t.payload.error=error.message;await save(t,"failed");});}
      }
    }finally{pumping=false;}
  }
  async function flushAuto(){
    if(closed||!api.autoSettings().enabled)return;
    await api.init();const a=api.autoSettings(),paths=[...dirty].slice(0,a.maxFiles);
    const now=new Date(),hour=now.getHours(),localDay=d=>new Date(d).toLocaleDateString("sv-SE");
    if(hour<a.startHour||hour>=a.endHour){plugin.refinementAutoError="当前不在自动草稿运行时段，待办已保留。";notify();scheduleAuto(60000);return;}
    if(tasks.filter(t=>t.payload.automatic&&localDay(t.payload.created_at)===localDay(now)).length>=a.dailyLimit){plugin.refinementAutoError="今日自动草稿已达 "+a.dailyLimit+" 个任务，待办保留，明日时段内继续。";notify();scheduleAuto(60000);return;}
    if(paths.length){
      const pre=await api.preflight({kind:"selection",paths,distillation:Object.hasOwn(distill.kinds,a.action),label:"自动草稿 · "+a.folder});
      pre.manifest=pre.manifest.filter(f=>!tasks.some(t=>!['failed','cancelled'].includes(t.state)&&t.payload.automatic&&t.payload.manifest.some(old=>old.path===f.path&&old.mtime===f.mtime&&old.size===f.size)));
      if(pre.manifest.length)await api.create(pre,{action:a.action,provider:"local",output:a.output,rules:"",automatic:true});
    }
    paths.forEach(p=>dirty.delete(p));plugin.config.refinementAuto.pendingPaths=[...dirty];await plugin.saveData(plugin.config);
    plugin.refinementAutoError="";notify();if(dirty.size)scheduleAuto();
  }
  function scheduleAuto(delay){
    clearTimeout(autoTimer);
    const wait=delay??(settleMs===8000?api.autoSettings().waitSeconds*1000:settleMs);
    autoTimer=setTimeout(()=>{void flushAuto().catch(e=>{plugin.refinementAutoError=e.message;notify();});},wait);
  }
  plugin.register(()=>api.dispose());return api;
}
module.exports={createRefinementHost,suggestCategory,localItem,reportBody,markdown,validPath,excluded,hash,labels,states};
