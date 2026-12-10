"use strict";
const {createHash}=require("node:crypto");
const hash=text=>createHash("sha256").update(text).digest("hex");
const clone=x=>JSON.parse(JSON.stringify(x));
const terminal=s=>["completed","failed","stopped"].includes(s);
const states={queued:"排队中",running:"正在整理",paused:"已暂停",completed:"已整理",failed:"整理失败",stopped:"已停止"};
const errors={
 background_unavailable:["后台读取尚未完成，已停止本次等待。","暂存结果保留；可重试或关闭后台读取后使用前台模式。","limited"],
 collection_read_limit:["后台暂存达到容量上限。","先处理已有任务，或关闭后台读取后重试。","conditional"],
 index_unavailable:["正文已保留，但尚未进入检索库。","重试时将核对已有正文并继续建索引，不重复生成。","conditional"],
 favorite_note_changed:["来源卡有人工编辑、已移动或写入位置被占用。","请核对诊断信息，保留个人笔记并恢复来源区或原文件位置后重试。","conditional"],
 favorite_changed:["收藏已更新，当前任务的版本已经过期。","重新打开待整理并处理最新版本。","conditional"],
 source_withdrawn:["此来源已撤销，不能自动重新发布。","原件和笔记保留；请核对撤销记录。","none"],
 format_not_supported:["此格式尚未接入正文解析。","先转换为 UTF-8 的 MD/TXT，再重新添加。","none"],
 web_not_connected:["网页正文提取尚未接通。","在浏览器复制正文，使用“粘贴文字”收集。","none"],
 encoding_not_supported:["文件不是严格 UTF-8。","将原件另存为 UTF-8 后重试。","conditional"],
 empty_text:["没有可整理的正文。","补充正文后重试，或停止此任务。","conditional"],
 file_too_large:["单文件超过 512 KiB。","拆分文件，再重新添加。","none"],
 source_unavailable:["来源不存在或无法读取。","检查原路径、读取权限及磁盘连接后重试。","conditional"],
 output_changed:["已生成的文件被修改或同名位置被占用。","保留已有文件，将冲突文件改名后重试。","conditional"],
 changed_since_preview:["处理期间原件发生了变化。","等待原件保存稳定后重试。","conditional"],
 range_incomplete:["所选范围未能完整读取，未把部分结果当作全部成功。","查看下方遗漏原因；缩小范围或处理权限后重新添加。","none"],
 timeout:["本地处理超过时间限制。","检查文件或缩小范围后重试。","limited"],
 output_unavailable:["无法写入目标笔记。","检查当前库的写入权限和目标目录，再重试。","conditional"],
 disk_full:["磁盘空间不足。","释放目标磁盘空间后重试，已有成果保留。","conditional"],
 file_busy:["目标文件正在被其他程序占用。","关闭占用程序后重试。","limited"],
 unknown:["处理未完成，原因需要进一步检查。","查看诊断信息；可有限重试，仍失败时请人工排查。","limited"]
};
function failure(code,path,detail,stage="读取正文"){
 const [reason,next,retry]=errors[code]||errors.unknown;
 return {code,path,reason,next,retry,detail:detail||code,stage,at:new Date().toISOString()};
}
function name(text){return String(text||"资料").replace(/\.(md|txt)$/i,"").replace(/[\\/:*?"<>|#^[\]\r\n]/g,"-").replace(/[. ]+$/g,"").slice(0,65)||"资料";}
function body(input,text,rawHash){return ["---","menslink_kind: collected_text","source_origin: "+JSON.stringify(input.path),...(rawHash?["source_raw_sha256: "+rawHash]:[]),"agent_allowed: false","---","",...(/^#\s+\S/m.test(text)?[]:["# "+name(input.name),""]),text,""].join("\n");}
function createCollectionQueue(plugin,{TFile,processing,checked,ensureFolder,openNote,projectFavorite,verifyFavorite}){
 const vault=plugin.app.vault;
 let tasks=[],paused=false,ready,closed=false,pumping=false,tail=Promise.resolve();
 const requests=new Map();
 const notify=()=>plugin.notifyCollection?.();
 function serial(fn){const p=tail.then(fn);tail=p.catch(()=>{});return p;}
 const current=id=>{const t=tasks.find(x=>x.id===id);if(!t)throw Error("任务不存在，请刷新。");return t;};
 function accept(s){tasks=s.tasks;paused=s.paused;plugin.collectionQueueError="";notify();return s;}
 async function save(t,state=t.state){accept(await processing.queue({operation:"save",id:t.id,expected_revision:t.revision,state,payload:t.payload}));return current(t.id);}
 function managedFile(path){checked(path);const file=vault.getAbstractFileByPath(path);if(file&&!(file instanceof TFile))throw Error("目标位置不是普通笔记。");return file;}
 async function projection(t){
  const p=t.payload,folder=t.state==="failed"?"整理失败":"待整理";
  const dest=`MensLink/收集/${folder}/${name(p.input.name)}-${t.id.slice(0,8)}.md`;
  const text=["---","menslink_kind: collection_task","menslink_job: "+t.id,"---","",`# ${p.input.name} · ${states[t.state]}`,"","> 这是任务说明，不是原件正文。原件保留原位。","",`来源：${p.input.path}`,`状态：${states[t.state]}；第 ${p.attempt} 次尝试`,`阶段：${p.stage||"等待"}`,"",...p.outputs.map(x=>`- 已保留成果：[[${x.path.replace(/\.md$/,"")}]]`),...p.failures.flatMap(x=>["",`## ${x.reason}`,`来源：${x.path}`,`阶段：${x.stage}；时间：${x.at}`,`下一步：${x.next}`,`诊断：${x.detail}`]),""].join("\n");
  try{
   await ensureFolder(dest.slice(0,dest.lastIndexOf("/")));
   const f=managedFile(dest),old=p.projections?.[dest];
   if(f){if(!old||hash(await vault.read(f))!==old)throw Error("任务说明已被人工编辑，保留该文件。");await vault.process(f,value=>{if(hash(value)!==old)throw Error("任务说明已被人工编辑，保留该文件。");return text;});}
   else await vault.create(dest,text);
   p.projections={...p.projections,[dest]:hash(text)};
  }catch(e){p.projection_warning=e.message;}
  if(t.state==="failed")await cleanProjections(t,dest);
  return save(t);
 }
 async function cleanProjections(t,keep){
  for(const [relative,expected]of Object.entries(t.payload.projections||{})){
   if(relative===keep)continue;
   const f=managedFile(relative);if(!f)continue;
   if(hash(await vault.read(f))===expected)await vault.delete(f);
   else t.payload.projection_warning="人工修改的任务说明已保留："+relative;
  }
 }
 async function interrupt(t){
  const request=requests.get(t.id)||(paused?"paused":null);
  if(!request&&!closed)return false;
  if(processing.read&&!closed)await processing.read({operation:"cancel",job_id:t.id});
  t.payload.stage=request==="stopped"?"已停止；已有成果保留":"已暂停；继续时复核原件";
  requests.delete(t.id);t=await save(t,request==="stopped"?"stopped":"paused");
  if(!closed)await projection(clone(t));
  return true;
 }
 async function background(t){
  let read=(await processing.read({operation:"request",job_id:t.id})).read;
  if(!["ready","failed"].includes(read.state))processing.wakeWorker();
  const started=Date.now();let polls=0;
  while(!["ready","failed"].includes(read.state)){
   if(closed)return null;
   if(requests.get(t.id)||paused){await processing.read({operation:"cancel",job_id:t.id});return null;}
   if(Date.now()-started>60000)throw Object.assign(Error("等待后台读取超过60秒"),{code:"background_unavailable"});
   await new Promise(r=>setTimeout(r,100));
   read=(await processing.read({operation:"status",job_id:t.id})).read;
   if(!read||read.state==="cancelled")return null;
   if(++polls%10===0&&read.state==="pending")processing.wakeWorker();
  }
  if(read.state==="failed")throw Object.assign(Error(read.error),{code:read.error});
  return read.result;
 }
 async function step(id){
  let t=clone(current(id)),p=t.payload;
  if(terminal(t.state)||t.state==="paused")return;
  if(await interrupt(t))return;
  t=await save(t,"running");p=t.payload;
  if(p.input.kind==="favorite"&&!p.outputs.length){
   p.stage="保存收藏正文";t=await save(t);p=t.payload;
   const output=await projectFavorite(p.input,()=>closed||paused||!!requests.get(id));
   if(output){p.outputs=[output];p.manifest=[{name:p.input.name,path:p.input.path}];p.cursor=1;t=await save(t);}
   await interrupt(clone(t));return;
  }
  if(!p.manifest){
   p.stage="检查来源范围";t=await save(t);p=t.payload;
   if(p.input.kind==="url")p.failures.push(failure("web_not_connected",p.input.path));
   else if(p.input.kind==="paste")p.manifest=[{name:p.input.name,path:p.input.path,text_hash:hash(p.input.text||"")}];
   else{
    const useBackground=processing.read&&processing.wakeWorker&&plugin.config?.collectionBackground!==false;
    if(useBackground){p.read_mode="background-v1";p.stage="后台读取已确认范围；关闭宿主后继续，写入等待宿主";t=await save(t);p=t.payload;}
    const prepared=useBackground?await background(t):await processing.prepare([p.input.path]);
    if(closed)return;
    if(!prepared){await interrupt(t);return;}
    if(await interrupt(t))return;
    p.manifest=prepared.entries.map(x=>({name:x.name,path:x.path,raw_hash:x.raw_hash,error:x.error}));
    const skipped=prepared.warnings.filter(w=>!prepared.entries.some(x=>x.error&&w.includes(x.path)));
    if(prepared.truncated||skipped.length)p.failures.push(failure("range_incomplete",p.input.path,skipped.join("；")||"数量、层级或总量超过当前限制"));
    if(!p.manifest.length&&!p.failures.length)p.failures.push(failure("empty_text",p.input.path));
   }
   p.manifest=p.manifest||[];p.cursor=0;
   await save(t);return;
  }
  if(p.cursor<p.manifest.length){
   const source=p.manifest[p.cursor];p.stage="读取正文 · "+source.name;t=await save(t);p=t.payload;
   if(source.error){p.failures.push(failure(source.error,source.path));p.cursor++;await save(t);return;}
   let text,raw,preview;
   if(p.input.kind==="paste")text=p.input.text;
   else{
    const staged=p.read_mode&&processing.read?(await processing.read({operation:"status",job_id:t.id})).read:null;
    const cached=staged?.state==="ready"?staged.result.entries.find(x=>x.path===source.path):null;
    const item=cached||(await processing.prepare([source.path])).entries[0];
    if(await interrupt(t))return;
    if(!item||item.error){p.failures.push(failure(item?.error||"source_unavailable",source.path));p.cursor++;await save(t);return;}
    if(item.raw_hash!==source.raw_hash)throw Object.assign(Error("原件内容已变化"),{code:"changed_since_preview"});
    text=item.text;raw=item.raw_hash;preview=item.preview;
   }
   if(!text?.trim()){p.failures.push(failure("empty_text",source.path));p.cursor++;await save(t);return;}
   const content=body({...p.input,name:source.name,path:source.path},text,raw);
   const identity={collection_id:t.collection_id,origin:source.path,vault_root:vault.adapter.getBasePath()};
   const prior=(await processing.catalog({operation:"lookup",...identity})).publication;
   if(prior?.withdrawn)throw Object.assign(Error("来源已撤销"),{code:"source_withdrawn"});
   const dest=prior?.note_path||`MensLink/收集/已整理/${name(source.name)}-${hash(t.collection_id+source.path).slice(0,12)}.md`;
   if(!p.intent)p.intent={path:dest,sha256:hash(content),source:source.path};
   if(p.intent.path!==dest||p.intent.sha256!==hash(content))throw Object.assign(Error("发布意图与当前原文不同"),{code:"changed_since_preview"});
   p.stage="保存 Markdown · "+source.name;t=await save(t);p=t.payload;
   if(preview)await processing.verify([{preview,raw_hash:raw}]);
   if(await interrupt(t))return;
   checked(dest);await ensureFolder(dest.slice(0,dest.lastIndexOf("/")));
   if(await interrupt(t))return;
   const old=managedFile(dest);
   if(old){const actual=hash(await vault.read(old));if(actual!==p.intent.sha256){
     if(!prior||actual!==prior.note_sha256)throw Object.assign(Error(dest),{code:"output_changed"});
     await vault.process(old,value=>{if(hash(value)!==prior.note_sha256)throw Object.assign(Error(dest),{code:"output_changed"});return content;});
   }}else await vault.create(dest,content);
   if(!p.outputs.some(x=>x.path===dest))p.outputs.push({...p.intent});
   p.stage="正文已保存，正在加入检索库";t=await save(t);p=t.payload;
   if(await interrupt(t))return;
   let indexed;try{indexed=await processing.catalog({operation:"publish",...identity,note_path:dest,expected_sha256:hash(content)});}
   catch(e){if(!["output_changed","source_withdrawn"].includes(e.code))e.code="index_unavailable";throw e;}
   Object.assign(p.outputs.find(x=>x.path===dest),indexed,{indexed:true});
   delete p.intent;p.cursor++;t=await save(t);
   await interrupt(clone(t));return;
  }
  if(await interrupt(t))return;
  if(p.failures.length){p.stage=p.outputs.length?"整理失败；已生成的正文保留":"整理失败；未生成正文";t=await save(t,"failed");await projection(clone(t));return;}
  // 先更新来源清单，再提交完成；重载恢复可核对同一组路径，避免重复笔记。
  const list=await processing.collection({operation:"list"}),entry=list.entries.find(x=>x.id===t.collection_id);
  if(!entry)throw Error("收集记录已被删除，保留已生成正文。");
  if(p.input.kind==="favorite"){
   const ref=p.input.favorite;
   if(entry.input.favorite?.card_version!==ref.card_version)throw Object.assign(Error("收藏版本已更新"),{code:"favorite_changed"});
   p.outputs[0].sha256=await verifyFavorite(p.input);
   if(await interrupt(t))return;
  }
  const paths=p.outputs.map(x=>x.path);
  if(!paths.length)throw Object.assign(Error("没有正文成果"),{code:"empty_text"});
  if(entry.state!=="organized"||JSON.stringify(entry.note_paths)!==JSON.stringify(paths))await processing.collection({operation:"complete",updates:[{id:entry.id,expected_revision:entry.revision,note_paths:paths}]});
  if(await interrupt(t))return;
  await cleanProjections(t);p.stage="正文已保存且可检索";
  await save(t,"completed");if(processing.read)await processing.read({operation:"release",job_id:t.id});await plugin.refreshCollection?.();
 }
 function pump(){
  if(pumping||closed)return;pumping=true;
  void (async()=>{try{while(!closed&&!paused){const t=tasks.slice().reverse().find(x=>["queued","running"].includes(x.state));if(!t)break;
   await serial(async()=>{try{await step(t.id);}catch(e){if(closed)return;const now=clone(current(t.id));if(!terminal(now.state)){const code={EACCES:"output_unavailable",EPERM:"output_unavailable",ENOSPC:"disk_full",EBUSY:"file_busy"}[e.code]||e.code||"unknown";now.payload.failures.push(failure(code,now.payload.input.path,e.message,now.payload.stage));now.payload.stage="处理失败";const failed=await save(now,"failed");await projection(clone(failed));}}});
   await new Promise(r=>setTimeout(r,0));
  }}catch(e){plugin.collectionQueueError="队列保存失败，已停止运行："+e.message;notify();}finally{pumping=false;}})();
 }
 const api={
  get tasks(){return tasks;},get paused(){return paused;},states,
  latest(id){return tasks.find(x=>x.collection_id===id);},
  state(entry){
   const task=api.latest(entry.id);
   if(entry.input?.kind==="favorite"&&task?.state==="completed"&&task.payload.input.favorite.card_version!==entry.input.favorite.card_version)return "legacy_pending";
   return task?.state||(entry.state==="organized"?"legacy_completed":"legacy_pending");
  },
  request(id){return requests.get(id);},
  async init(){if(ready)return ready;ready=serial(async()=>{accept(await processing.queue({operation:"list"}));for(const value of tasks.filter(x=>["queued","running"].includes(x.state))){const t=clone(value);const read=t.payload.read_mode&&processing.read?(await processing.read({operation:"status",job_id:t.id})).read:null;t.payload.stage=read?.state==="ready"?"后台正文已准备；点击继续核对并写入笔记":"上次未完成；点击继续恢复";await save(t,"paused");}}).catch(e=>{ready=null;throw e;});return ready;},
  async start(entries,{observed=false}={}){await api.init();let started=0;await serial(async()=>{for(const entry of entries){const prior=api.latest(entry.id);if(prior&&!terminal(prior.state))continue;
   if(entry.input.kind==="favorite"){
    if(!entry.input.favorite.has_body)continue;
    if(observed&&(entry.state==="organized"||prior?.state==="failed"||prior?.state==="stopped"||
     (prior?.state==="completed"&&prior.payload.input.favorite.card_version===entry.input.favorite.card_version)))continue;
   }
   if(prior?.state==="failed"&&!api.canRetry(prior))throw Error("当前条件下不能重试，请按失败原因处理后重新添加。");
   const payload={input:clone(entry.input),created_at:new Date().toISOString(),attempt:(prior?.payload.attempt||0)+1,previous_job_id:prior?.id||null,outputs:[],failures:[],cursor:0,stage:"等待开始"};
   accept(await processing.queue({operation:"create",collection_id:entry.id,state:"queued",payload}));const t=clone(api.latest(entry.id));
   await projection(t);if(paused)await save(clone(api.latest(entry.id)),"paused");started++;
  }});pump();return started;},
  canRetry(t){return t.state==="failed"&&t.payload.failures.length>0&&t.payload.failures.every(x=>x.retry!=="none"&&(x.retry!=="limited"||t.payload.attempt<3));},
  async control(id,action){await api.init();requests.set(id,action==="stop"?"stopped":action==="pause"?"paused":null);notify();
   try{await serial(async()=>{let t=clone(current(id));if(terminal(t.state))return;
    if(action==="resume"){if(paused)throw Error("队列已全部暂停，请先点击“全部继续”。");if(t.state!=="paused")return;requests.delete(id);t.payload.stage="等待继续";await save(t,"queued");}
    else if(action==="pause"||action==="stop"){if(processing.read)await processing.read({operation:"cancel",job_id:id});t.payload.stage=action==="stop"?"已停止；已有成果保留":"已暂停";t=await save(t,action==="stop"?"stopped":"paused");requests.delete(id);await projection(clone(t));}
   });}finally{requests.delete(id);notify();}pump();
  },
  async all(action){await api.init();const active=tasks.filter(x=>!terminal(x.state));for(const t of active)requests.set(t.id,action==="stop"?"stopped":action==="pause"?"paused":null);notify();
   await serial(async()=>{if(action!=="stop")accept(await processing.queue({operation:"pause",paused:action==="pause"}));
    for(const old of active){let t=clone(current(old.id));if(terminal(t.state))continue;requests.delete(t.id);
     if(action==="resume"){if(t.state==="paused")await save(t,"queued");}
     else{if(processing.read)await processing.read({operation:"cancel",job_id:t.id});t.payload.stage=action==="stop"?"已停止；已有成果保留":"已暂停";t=await save(t,action==="stop"?"stopped":"paused");await projection(clone(t));}
    }
   });pump();
  },
  async relocate(oldPath,newPath){await api.init();return serial(async()=>{
    for(const original of tasks.filter(t=>t.payload.outputs?.some(o=>o.path===oldPath))){const t=clone(original);for(const output of t.payload.outputs)if(output.path===oldPath)output.path=newPath;await save(t);}
    const snapshot=await processing.collection({operation:"list"});
    const updates=snapshot.entries.filter(e=>e.note_paths.includes(oldPath)).map(e=>({id:e.id,expected_revision:e.revision,note_paths:e.note_paths.map(p=>p===oldPath?newPath:p)}));
    if(updates.length)plugin.setCollection(await processing.collection({operation:"complete",updates}));
  });},
  async forget(entry){await api.init();await serial(async()=>{const related=tasks.filter(x=>x.collection_id===entry.id);if(related.some(x=>!terminal(x.state)))throw Error("请先停止任务。");
   for(const t of related){if(processing.read)await processing.read({operation:"release",job_id:t.id});accept(await processing.queue({operation:"remove",id:t.id,expected_revision:t.revision}));}
   plugin.setCollection(await processing.collection({operation:"remove",ids:[entry.id]}));
  });},
  async open(relative){checked(relative);return openNote(relative);},
  async waitIdle(){while(pumping)await new Promise(r=>setTimeout(r,10));await tail;},
  dispose(){closed=true;},
 };
 plugin.register(()=>api.dispose());return api;
}
module.exports={createCollectionQueue,hash,failure,terminal,states};
