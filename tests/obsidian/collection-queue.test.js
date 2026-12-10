"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process");
const {createCollectionQueue,hash}=require("../../integrations/obsidian/collection-queue");
const {createFavoritesHost}=require("../../integrations/obsidian/favorites");
const repo=path.resolve(__dirname,"../.."),runtime=process.env.DOTNET_ROOT||path.join(repo,"local/toolchains/dotnet"),cli=process.env.MENSLINK_SELECTION_CLI||path.join(repo,"apps/MensLink.Cli/bin/Debug/net10.0/menslink.dll");
function setup(t){
 const root=fs.mkdtempSync(path.join(repo,"local/queue-check-")),base=path.join(root,"vault"),data=path.join(root,"data");fs.mkdirSync(base);
 function call(op,request){const r=spawnSync(cli.endsWith(".dll")?path.join(runtime,"dotnet.exe"):cli,[...(cli.endsWith(".dll")?[cli]:[]),op,...(["prepare-selection","verify-selection"].includes(op)?[]:["--data-root",data]),...(request?["--request","-"]:[])],{input:request?JSON.stringify(request):undefined,encoding:"utf8",windowsHide:true,timeout:15000,maxBuffer:32*1024*1024,env:{...process.env,DOTNET_ROOT:runtime,DOTNET_ROOT_X64:runtime}});assert.ifError(r.error);const value=JSON.parse(r.stdout);if(value.error)throw Object.assign(Error(value.error),{code:value.error});assert.equal(r.status,0);return value;}
 call("init");class TFile{constructor(p){this.path=p;}get stat(){const s=fs.statSync(path.join(base,this.path));return {size:s.size,mtime:s.mtimeMs};}}
 const files=new Map(),notes=()=>[...files.keys()].filter(x=>x.startsWith("MensLink/收集/已整理"));
 const vault={getMarkdownFiles:()=>[...files.values()],adapter:{getBasePath:()=>base},getAbstractFileByPath:p=>files.get(p),async read(f){return fs.readFileSync(path.join(base,f.path),"utf8");},async create(p,text){fs.mkdirSync(path.dirname(path.join(base,p)),{recursive:true});fs.writeFileSync(path.join(base,p),text,{flag:"wx"});const f=new TFile(p);files.set(p,f);return f;},async process(f,fn){fs.writeFileSync(path.join(base,f.path),fn(await this.read(f)));},async delete(f){fs.unlinkSync(path.join(base,f.path));files.delete(f.path);}};
 const processing={favorites:async x=>call("favorites",x),refinement:async x=>call("refinement",x),memory:async x=>call("memory",x),catalog:async x=>call("catalog",x),queue:async x=>call("collection-queue",x),collection:async x=>call("collection",x),prepare:async paths=>call("prepare-selection",{paths}),verify:async sources=>call("verify-selection",{sources})};
 const plugin={app:{vault},config:{},register:()=>{},notifyCollection:()=>{},setCollection:s=>plugin.entries=s.entries,refreshCollection:async()=>{plugin.entries=call("collection",{operation:"list"}).entries;}};
 let favorites;
 const make=()=>{
  const dependencies={TFile,processing,checked:p=>assert.ok(p.startsWith("MensLink/")),ensureFolder:async p=>fs.mkdirSync(path.join(base,p),{recursive:true}),openNote:async p=>assert.ok(files.has(p))};
  const queue=createCollectionQueue(plugin,{...dependencies,projectFavorite:(input,stop)=>favorites.projectArticle(input,stop),verifyFavorite:input=>favorites.verifyArticle(input)});
  favorites=createFavoritesHost(plugin,{...dependencies,queue});return queue;
 };
 let host=make();t.after(async()=>{host.dispose();await host.waitIdle();fs.rmSync(root,{recursive:true,force:true});});
 async function add(input){const entries=call("collection",{operation:"add",items:[input]}).entries;plugin.entries=entries;return entries.find(x=>x.input.path===input.path);}
 async function seed(name,text){const full=path.join(root,name);fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,text);return add({name:path.basename(name),path:full,kind:"file",is_folder:false});}
 const paste=(text="真实接口合成正文",suffix="1")=>add({name:"合成摘录"+suffix,path:"paste:"+suffix,kind:"paste",text});
 return {root,base,call,processing,plugin,vault,files,notes,add,seed,paste,make,TFile,get favorites(){return favorites;},get host(){return host;},async restart(){host.dispose();await host.waitIdle();host=make();await host.init();return host;}};
}
async function until(fn){const end=Date.now()+20000;while(!fn()){if(Date.now()>end)throw Error("队列未在限定时间完成");await new Promise(r=>setTimeout(r,10));}}

function previewRelink(s,entry,newPath){return s.call("collection-relink",{operation:"preview",collection_id:entry.id,expected_revision:entry.revision,new_path:newPath,vault_root:s.base}).plan;}
function currentEntry(s,id){return s.call("collection",{operation:"list"}).entries.find(x=>x.id===id);}
test("原件两次移动：只确认指定同字节文件，保持身份/旧引用，更新复用原笔记",async t=>{
 const s=setup(t),entry=await s.seed("移动前😀.md","# 原件迁移\n原件移动唯一标记😀");await s.host.start([entry]);await s.host.waitIdle();
 const original=currentEntry(s,entry.id),first=s.call("catalog",{operation:"search",query:"原件移动唯一标记"}).hits[0],output=s.notes()[0],oldText=await s.vault.read(s.files.get(output));
 const moved=path.join(s.root,"移动后😀.txt");fs.renameSync(entry.input.path,moved);const plan=previewRelink(s,original,moved);
 assert.equal(currentEntry(s,entry.id).revision,original.revision);assert.equal(currentEntry(s,entry.id).input.path,entry.input.path);
 s.call("collection-relink",{operation:"confirm",plan});let linked=currentEntry(s,entry.id);assert.equal(linked.id,entry.id);assert.equal(linked.input.identity_path,entry.input.path);assert.equal(linked.revision,original.revision+1);
 assert.equal(s.call("catalog",{operation:"lookup",collection_id:entry.id,origin:moved,vault_root:s.base}).publication.source_id,first.source_id);
 assert.equal(s.call("catalog",{operation:"search",query:"原件移动唯一标记"}).hits[0].revision_id,first.revision_id);assert.equal(await s.vault.read(s.files.get(output)),oldText);
 assert.throws(()=>s.call("collection-queue",{operation:"create",collection_id:entry.id,state:"queued",payload:{input:original.input}}),/outside_scope/);
 fs.writeFileSync(moved,"# 原件迁移\n原件迁移后的新标记😀");await s.host.start([linked]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"completed");
 const next=s.call("catalog",{operation:"search",query:"迁移后的新标记"}).hits[0];assert.equal(next.source_id,first.source_id);assert.notEqual(next.revision_id,first.revision_id);assert.deepEqual(s.notes(),[output]);
 const old=s.call("catalog",{operation:"fetch",source_id:first.source_id,revision_id:first.revision_id,chunk_id:first.chunk_id}).hit;assert.equal(old.citation,first.citation);assert.match(old.excerpt,/原件移动唯一标记/);
 const second=path.join(s.root,"再次移动.md");fs.renameSync(moved,second);linked=currentEntry(s,entry.id);s.call("collection-relink",{operation:"confirm",plan:previewRelink(s,linked,second)});
 const final=currentEntry(s,entry.id);assert.equal(final.input.identity_path,entry.input.path);assert.equal(s.call("catalog",{operation:"lookup",collection_id:entry.id,origin:second,vault_root:s.base}).publication.source_id,first.source_id);
 const restored=path.join(s.root,"relink-restored"),backup=s.call("backup",{operation:"create"}).backup;
 assert(backup);s.call("backup",{operation:"restore-copy",id:backup.id,target_root:restored});
 const {DatabaseSync}=require("node:sqlite"),db=new DatabaseSync(path.join(restored,"catalog.sqlite"),{readOnly:true});try{assert.equal(db.prepare("SELECT count(*) AS n FROM collection_relinks").get().n,2);assert.equal(JSON.parse(db.prepare("SELECT payload FROM collection_items WHERE id=?").get(entry.id).payload).identity_path,entry.input.path);}finally{db.close();}
});
test("重新关联拒绝副本、内容不同、路径占用、目录和无历史依据；不合并来源",async t=>{
 const s=setup(t),entry=await s.seed("有依据.md","# 同一原件\n相同内容不等于同一来源");await s.host.start([entry]);await s.host.waitIdle();const old=currentEntry(s,entry.id),copy=path.join(s.root,"副本.md");fs.copyFileSync(entry.input.path,copy);
 assert.throws(()=>previewRelink(s,old,copy),/relink_old_path_present/);fs.unlinkSync(entry.input.path);fs.writeFileSync(copy,"改变过的内容");assert.throws(()=>previewRelink(s,old,copy),/relink_content_mismatch/);
 fs.writeFileSync(copy,"# 同一原件\n相同内容不等于同一来源");const occupied=await s.add({name:"已收集副本.md",path:copy,kind:"file"});assert.notEqual(occupied.id,entry.id);assert.throws(()=>previewRelink(s,old,copy),/relink_location_conflict/);
 const folder=path.join(s.root,"目录不能冒充文件");fs.mkdirSync(folder);assert.throws(()=>previewRelink(s,old,folder),/relink_single_file_only/);
 const unsupported=await s.seed("未入库.md","无依据的原文");const fresh=path.join(s.root,"无依据新位置.md");fs.renameSync(unsupported.input.path,fresh);assert.throws(()=>previewRelink(s,unsupported,fresh),/relink_baseline_missing/);
 assert.equal(currentEntry(s,old.id).revision,old.revision);assert.equal(s.call("catalog",{operation:"search",query:"相同内容不等于同一来源"}).hits.length,1);
});
test("重新关联的预览过期、伪造、活动任务和旧位置重现均拒绝；撤销不复活",async t=>{
 const s=setup(t),entry=await s.seed("受控迁移.md","# 受控迁移\n撤销后不能重新发布");await s.host.start([entry]);await s.host.waitIdle();let old=currentEntry(s,entry.id);const moved=path.join(s.root,"受控新位置.md");fs.renameSync(entry.input.path,moved);let plan=previewRelink(s,old,moved);
 assert.throws(()=>s.call("collection-relink",{operation:"confirm",plan:{...plan,source_id:require("node:crypto").randomUUID()}}),/changed_since_preview/);
 const time=fs.statSync(moved).mtimeMs;fs.utimesSync(moved,new Date(time+20000),new Date(time+20000));assert.throws(()=>s.call("collection-relink",{operation:"confirm",plan}),/changed_since_preview/);
 plan=previewRelink(s,old,moved);fs.writeFileSync(entry.input.path,"旧位置重新出现");assert.throws(()=>s.call("collection-relink",{operation:"confirm",plan}),/relink_old_path_present/);fs.unlinkSync(entry.input.path);
 const job=s.call("collection-queue",{operation:"create",collection_id:entry.id,state:"queued",payload:{input:old.input}}).tasks[0];assert.throws(()=>previewRelink(s,old,moved),/relink_task_active/);
 s.call("collection-queue",{operation:"save",id:job.id,expected_revision:job.revision,state:"paused",payload:job.payload});assert.throws(()=>previewRelink(s,old,moved),/relink_task_active/);
 const paused=s.call("collection-queue",{operation:"list"}).tasks[0];s.call("collection-queue",{operation:"save",id:job.id,expected_revision:paused.revision,state:"stopped",payload:job.payload});
 plan=previewRelink(s,old,moved);s.call("catalog",{operation:"withdraw",source_id:plan.source_id});s.call("collection-relink",{operation:"confirm",plan});assert.equal(s.call("catalog",{operation:"search",query:"撤销后不能重新发布"}).hits.length,0);
 assert.throws(()=>s.call("collection-relink",{operation:"confirm",plan}),/collection_changed/);old=currentEntry(s,entry.id);await s.restart();await s.host.start([old]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).payload.failures[0].code,"source_withdrawn");
});
test("重新关联不触碰人工笔记；后续更新继续受人改保护",async t=>{
 const s=setup(t),entry=await s.seed("人改迁移.md","# 人改迁移\n原件仍可核对");await s.host.start([entry]);await s.host.waitIdle();const note=s.files.get(s.notes()[0]);await s.vault.process(note,text=>text+"\n人工批注不可覆盖");
 const moved=path.join(s.root,"人改新位置.md");fs.renameSync(entry.input.path,moved);s.call("collection-relink",{operation:"confirm",plan:previewRelink(s,currentEntry(s,entry.id),moved)});assert.match(await s.vault.read(note),/人工批注不可覆盖/);
 fs.writeFileSync(moved,"# 原件已改\n更新仍应保护批注");await s.host.start([currentEntry(s,entry.id)]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).payload.failures[0].code,"output_changed");assert.match(await s.vault.read(note),/人工批注不可覆盖/);assert.equal(s.notes().length,1);
});
test("队列分表、CAS、终态不能复活，旧清单不自动读取",async t=>{
 const s=setup(t),entry=await s.paste();await s.host.init();assert.equal(s.host.tasks.length,0);
 const old=s.call("refinement",{operation:"create",state:"queued",payload:{title:"原有提炼"}}).tasks[0];
 const q=s.call("collection-queue",{operation:"create",collection_id:entry.id,state:"queued",payload:{test:true}}).tasks[0];
 assert.throws(()=>s.call("collection-queue",{operation:"create",collection_id:entry.id,state:"queued",payload:{test:true}}),/collection_changed/);
 s.call("collection-queue",{operation:"save",id:q.id,expected_revision:1,state:"running",payload:{test:true}});
 assert.throws(()=>s.call("collection-queue",{operation:"save",id:q.id,expected_revision:1,state:"paused",payload:{test:true}}),/collection_changed/);
 s.call("collection-queue",{operation:"save",id:q.id,expected_revision:2,state:"stopped",payload:{test:true}});
 assert.throws(()=>s.call("collection-queue",{operation:"save",id:q.id,expected_revision:3,state:"running",payload:{test:true}}),/invalid_transition/);
 assert.equal(s.call("refinement",{operation:"list"}).tasks[0].id,old.id);assert.equal(s.notes().length,0);
});
test("正文才成功：MD/TXT与粘贴生成真实MD，空白/媒体/网页均有失败原因",async t=>{
 const s=setup(t),entries=[await s.seed("原文.md","# 原文\n\n保留完整中文与😀"),await s.paste(),await s.seed("空.txt"," \n"),await s.seed("视频.mp4","not-video"),await s.add({name:"网页",path:"https://example.com/article",kind:"url"})];
 await s.host.start(entries);await s.host.waitIdle();
 assert.equal(s.host.tasks.filter(x=>x.state==="completed").length,2);assert.equal(s.host.tasks.filter(x=>x.state==="failed").length,3);assert.equal(s.notes().length,2);
 for(const p of s.notes())assert.match(await s.vault.read(s.files.get(p)),/collected_text/);
 const markdown=s.host.latest(entries[0].id),body=await s.vault.read(s.files.get(markdown.payload.outputs[0].path));assert.equal((body.match(/^# /gm)||[]).length,1);assert.match(body,/# 原文\n\n保留完整中文与😀/);
 for(const failed of s.host.tasks.filter(x=>x.state==="failed"))assert.equal(failed.payload.stage,"整理失败；未生成正文");
 assert.equal(fs.readFileSync(entries[0].input.path,"utf8"),"# 原文\n\n保留完整中文与😀");
 const web=s.host.latest(entries[4].id);assert.equal(s.host.canRetry(web),false);assert.match(web.payload.failures[0].next,/粘贴文字/);
 assert.equal(s.call("status").source_count,2);assert.equal([...s.files.keys()].filter(x=>x.includes("整理失败/")).length,3);
});
test("全部暂停持久化，暂停期间新任务不读取；重开后继续",async t=>{
 const s=setup(t),entry=await s.paste();await s.host.all("pause");let reads=0;const read=s.processing.prepare;s.processing.prepare=async p=>{reads++;return read(p);};
 await s.host.start([entry]);assert.equal(s.host.latest(entry.id).state,"paused");assert.equal(s.notes().length,0);
 await s.restart();assert.equal(s.host.paused,true);assert.equal(reads,0);await s.host.all("resume");await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"completed");
});
test("读取中暂停/停止阻止后续发布，不杀共享提炼进程；停止后新建尝试",async t=>{
 const s=setup(t),entry=await s.seed("资料.txt","暂停前的原文");
 let release,entered=false;const real=s.processing.prepare;
 s.processing.prepare=async p=>{entered=true;await new Promise(r=>release=r);return real(p);};
 await s.host.start([entry]);await until(()=>entered);const pause=s.host.control(s.host.latest(entry.id).id,"pause");release();await pause;await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"paused");assert.equal(s.notes().length,0);
 entered=false;await s.host.control(s.host.latest(entry.id).id,"resume");await until(()=>entered);const id=s.host.latest(entry.id).id,stop=s.host.control(id,"stop");release();await stop;await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"stopped");assert.equal(s.notes().length,0);
 s.processing.prepare=real;await s.host.start([entry]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"completed");assert.notEqual(s.host.latest(entry.id).id,id);assert.equal(s.host.latest(entry.id).payload.previous_job_id,id);
});
test("目录部分成功不报全部成功；修复编码后重试复用既有成果",async t=>{
 const s=setup(t),folder=path.join(s.root,"一组资料");fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,"a.md"),"# 完整正文");fs.writeFileSync(path.join(folder,"b.txt"),Buffer.from([0xff,0xfe,0x11]));
 const entry=await s.add({name:"一组资料",path:folder,is_folder:true});await s.host.start([entry]);await s.host.waitIdle();const first=s.host.latest(entry.id);assert.equal(first.state,"failed");assert.equal(first.payload.outputs.length,1);assert.equal(first.payload.stage,"整理失败；已生成的正文保留");assert.equal(s.host.canRetry(first),true);
 fs.writeFileSync(path.join(folder,"b.txt"),"修复后的正文");await s.host.start([entry]);await s.host.waitIdle();const second=s.host.latest(entry.id);assert.equal(second.state,"completed");assert.equal(s.notes().length,2);assert.equal(second.payload.attempt,2);assert.equal(second.payload.previous_job_id,first.id);
});
test("发布后中断可幂等恢复；人工修改的正文及任务说明均保留",async t=>{
 const s=setup(t),entry=await s.paste();await s.host.all("pause");await s.host.start([entry]);const queued=s.host.latest(entry.id),projection=Object.keys(queued.payload.projections)[0];await s.vault.process(s.files.get(projection),text=>text+"\n人工任务备注");
 await s.host.all("resume");await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"completed");assert.match(await s.vault.read(s.files.get(projection)),/人工任务备注/);
 const complete=s.host.latest(entry.id),payload=structuredClone(complete.payload),output=payload.outputs[0];payload.cursor=0;payload.outputs=[];payload.intent=output;
 const replay=s.call("collection-queue",{operation:"create",collection_id:entry.id,state:"queued",payload}).tasks[0];await s.restart();assert.equal(s.host.latest(entry.id).state,"paused");await s.host.control(replay.id,"resume");await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"completed");assert.equal(s.notes().length,1);
 await s.vault.process(s.files.get(output.path),text=>text+"\n人工成果备注");const again=s.call("collection-queue",{operation:"create",collection_id:entry.id,state:"queued",payload}).tasks[0];await s.restart();await s.host.control(again.id,"resume");await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"failed");assert.equal(s.host.latest(entry.id).payload.failures[0].code,"output_changed");assert.match(await s.vault.read(s.files.get(output.path)),/人工成果备注/);
 await s.host.forget(entry);assert.equal(s.host.tasks.length,0);assert.equal(s.notes().length,1);
});
test("收集到真实索引：重复幂等、更新修订、旧引用和撤销、默认不外发",async t=>{
 const s=setup(t),entry=await s.seed("真实更新.md","# 新写资料\n独特短句旧版本😀");
 await s.host.start([entry]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"completed");
 const first=s.call("catalog",{operation:"search",query:"独特短句旧版本"}).hits[0];assert(first);assert.equal(first.is_current,true);
 const output=s.host.latest(entry.id).payload.outputs[0];assert.equal(output.source_id,first.source_id);assert.equal(output.indexed,true);
 await s.host.start([entry]);await s.host.waitIdle();const duplicate=s.call("catalog",{operation:"search",query:"独特短句旧版本"}).hits[0];assert.equal(duplicate.revision_id,first.revision_id);assert.equal(s.notes().length,1);
 fs.writeFileSync(entry.input.path,"# 新写资料\n独特短句新版本😀");await s.host.start([entry]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"completed");
 const next=s.call("catalog",{operation:"search",query:"独特短句新版本"}).hits[0];assert.equal(next.source_id,first.source_id);assert.notEqual(next.revision_id,first.revision_id);assert.equal(s.call("catalog",{operation:"search",query:"独特短句旧版本"}).hits.length,0);assert.equal(s.notes().length,1);
 const identity={operation:"fetch",source_id:first.source_id,revision_id:first.revision_id,chunk_id:first.chunk_id};const old=s.call("catalog",identity).hit;assert.equal(old.is_current,false);assert.match(old.excerpt,/旧版本/);assert.equal(old.citation,first.citation);
 s.call("catalog",{operation:"withdraw",source_id:first.source_id});assert.equal(s.call("catalog",{operation:"search",query:"独特短句"}).hits.length,0);assert.throws(()=>s.call("catalog",identity),/version_not_found_or_not_authorized/);
 await s.host.start([entry]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"failed");assert.equal(s.host.latest(entry.id).payload.failures[0].code,"source_withdrawn");assert.equal(s.notes().length,1);
});
test("正文后索引失败保留成果；重试不重复，拒绝越界发布和人改覆盖",async t=>{
 const s=setup(t),entry=await s.seed("恢复索引.md","索引恢复唯一正文");const real=s.processing.catalog;let fail=true;
 s.processing.catalog=async x=>{if(x.operation==="publish"&&fail){fail=false;throw Error("injected indexing failure");}return real(x);};
 await s.host.start([entry]);await s.host.waitIdle();const failed=s.host.latest(entry.id);assert.equal(failed.state,"failed");assert.equal(failed.payload.failures[0].code,"index_unavailable");assert.equal(s.notes().length,1);assert.equal(s.call("status").source_count,0);
 await s.host.start([entry]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"completed");assert.equal(s.notes().length,1);assert.equal(s.call("status").source_count,1);
 const o=s.host.latest(entry.id).payload.outputs[0],req={operation:"publish",collection_id:entry.id,origin:entry.input.path,vault_root:s.base,note_path:o.path,expected_sha256:o.sha256};
 assert.throws(()=>s.call("catalog",{...req,origin:path.join(s.root,"other.md")}),/outside_scope/);assert.throws(()=>s.call("catalog",{...req,note_path:"../outside.md"}),/invalid_argument/);assert.throws(()=>s.call("catalog",{...req,expected_sha256:"wrong"}),/output_changed/);
 await s.vault.process(s.files.get(o.path),text=>text+"\n人工备注不可覆盖");fs.writeFileSync(entry.input.path,"原件更新内容");await s.host.start([entry]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).payload.failures[0].code,"output_changed");assert.match(await s.vault.read(s.files.get(o.path)),/人工备注不可覆盖/);
});
test("生成笔记改名保留来源身份，随后更新仍写同一笔记",async t=>{
 const s=setup(t),entry=await s.seed("改名来源.md","改名前的唯一短句");await s.host.start([entry]);await s.host.waitIdle();
 const first=s.host.latest(entry.id).payload.outputs[0],oldPath=first.path,newPath="MensLink/收集/已整理/我命名的资料.md";
 fs.renameSync(path.join(s.base,oldPath),path.join(s.base,newPath));const f=s.files.get(oldPath);s.files.delete(oldPath);f.path=newPath;s.files.set(newPath,f);
 const moved=s.call("catalog",{operation:"relocate",vault_root:s.base,previous_note_path:oldPath,note_path:newPath});assert.equal(moved.source_id,first.source_id);await s.host.relocate(oldPath,newPath);
 assert.equal(s.host.latest(entry.id).payload.outputs[0].path,newPath);fs.writeFileSync(entry.input.path,"改名后的更新短句");await s.host.start([entry]);await s.host.waitIdle();
 assert.equal(s.host.latest(entry.id).state,"completed");const next=s.call("catalog",{operation:"search",query:"改名后的更新短句"}).hits[0];assert.equal(next.source_id,first.source_id);assert.notEqual(next.revision_id,first.revision_id);assert.deepEqual(s.notes(),[newPath]);
});
test("同一真实来源贯穿收集、检索、提炼、人工批准与撤销失效",async t=>{
 const s=setup(t),entry=await s.paste("# 跨链合成报告\n问题：必须核对同一来源修订。\n措施：逐条复核后批准。","cross-chain");await s.host.start([entry]);await s.host.waitIdle();const output=s.host.latest(entry.id).payload.outputs[0];
 const refinement=require("../../integrations/obsidian/refinement-host").createRefinementHost(s.plugin,{TFile:s.TFile,processing:s.processing,checked:p=>assert.ok(p.startsWith("MensLink/")),ensureFolder:async p=>fs.mkdirSync(path.join(s.base,p),{recursive:true})});t.after(()=>refinement.dispose());
 await refinement.init();const pre=await refinement.preflight({kind:"selection",paths:[output.path],distillation:true,label:"新收集合成报告"});const task=await refinement.create(pre,{action:"memory",provider:"local",output:"MensLink/提炼成果",rules:""});await until(()=>refinement.tasks.find(x=>x.id===task.id).state==="review");
 const candidates=refinement.tasks.find(x=>x.id===task.id).payload.candidates;assert.ok(candidates.length);assert.equal(candidates[0].sources[0].source_id,output.source_id);assert.equal(candidates[0].sources[0].revision_id,output.revision_id);
 for(const c of candidates)await refinement.reviewCandidate(task.id,c.id,c.id===candidates[0].id?"accepted":"rejected");await refinement.publish(task.id);await refinement.approveMemory(task.id,candidates[0].id,{scope:"跨链合成验证"});assert.equal(refinement.memories.length,1);assert.equal(refinement.memories[0].validity,"current");assert.equal(refinement.memories[0].agent_allowed,false);
 s.call("catalog",{operation:"withdraw",source_id:output.source_id});await refinement.refreshMemories();assert.equal(refinement.memories[0].validity,"stale");assert.equal(s.call("catalog",{operation:"search",query:"同一来源修订"}).hits.length,0);
});

function useBackground(s){
 s.processing.read=async request=>s.call("collection-read",request);
 s.processing.wakeWorker=()=>s.call("collection-worker");
}
test("真实后台暂存接入队列，正文再次核对后发布且释放缓存",async t=>{
 const s=setup(t);useBackground(s);const entry=await s.seed("后台.md","后台新资料唯一短句😀");
 let inline=0;const prepare=s.processing.prepare;s.processing.prepare=async p=>{inline++;return prepare(p);};
 await s.host.start([entry]);await s.host.waitIdle();const job=s.host.latest(entry.id);
 assert.equal(job.state,"completed");assert.equal(job.payload.read_mode,"background-v1");assert.equal(inline,0,"已准备正文不再走前台全文读取");
 assert.equal(s.call("collection-read",{operation:"status",job_id:job.id}).read.result,null);
 assert.equal(s.call("catalog",{operation:"search",query:"后台新资料唯一短句"}).hits.length,1);
});
test("后台完成时宿主已退出：暂存可回读，重新打开须继续且不重复",async t=>{
 const s=setup(t);useBackground(s);const entry=await s.seed("关闭宿主.md","宿主关闭期间的合成正文");
 let requested=false;s.processing.wakeWorker=()=>{requested=true;};
 await s.host.start([entry]);await until(()=>requested);const id=s.host.latest(entry.id).id;
 s.host.dispose();await s.host.waitIdle();assert.equal(s.notes().length,0);
 const drained=s.call("collection-worker");assert.equal(drained.prepared_jobs,1);assert.equal(drained.vault_writes,0);
 assert.equal(s.call("collection-read",{operation:"status",job_id:id}).read.state,"ready");
 s.processing.wakeWorker=()=>s.call("collection-worker");await s.restart();assert.equal(s.host.latest(entry.id).state,"paused");
 assert.match(s.host.latest(entry.id).payload.stage,/后台正文已准备/);assert.equal(s.notes().length,0);
 await s.host.control(id,"resume");await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"completed");assert.equal(s.notes().length,1);
});
test("后台读取中暂停、代次取消和前台回退不会偷偷发布",async t=>{
 const s=setup(t);useBackground(s);const entry=await s.seed("暂停后台.md","明确暂停的正文");let requested=false;
 s.processing.wakeWorker=()=>{requested=true;};await s.host.start([entry]);await until(()=>requested);
 const id=s.host.latest(entry.id).id;await s.host.control(id,"pause");await s.host.waitIdle();
 assert.equal(s.call("collection-read",{operation:"status",job_id:id}).read.state,"cancelled");assert.equal(s.call("collection-worker").prepared_jobs,0);assert.equal(s.notes().length,0);
 s.plugin.config.collectionBackground=false;await s.host.control(id,"resume");await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"completed");
});
test("后台完成后原件已变，发布前拒绝旧暂存",async t=>{
 const s=setup(t);useBackground(s);const entry=await s.seed("后台冲突.md","后台旧正文");
 s.processing.wakeWorker=()=>{s.call("collection-worker");fs.writeFileSync(entry.input.path,"后台准备后的新正文");};
 await s.host.start([entry]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"failed");assert.equal(s.notes().length,0);assert.equal(s.call("status").source_count,0);
 assert.equal(s.host.latest(entry.id).payload.failures[0].code,"changed_since_preview");
});


test("收藏在浏览器批次丢回执后补全文字，暂停后回放、重开、更新只保留同一来源和文章",async t=>{
 const s=setup(t),accountId="0000000000000000000000aa",id="0000000000000000000000bb";
 const sync=(operation,fields)=>s.call("favorite-sync",{operation,vault_root:s.base,account_id:accountId,...fields});
 const {run}=sync("begin",{limit:5});
 const batch=(n,body)=>sync("batch",{enqueue:true,run_id:run.run_id,batch_id:n,rows:[{id,title:"合成收藏笔记",url:"https://www.xiaohongshu.com/explore/"+id,body,album:"合成专辑",category:""}]});
 const receive=r=>s.favorites.receive(r.cards,r.account,r.entries);
 const lost=batch(1,""); // 持久化成功，模拟扩展没有收到回复，宿主也未写卡。
 const entry=lost.entries[0],dest=lost.cards[0].note_path;
 assert.equal(currentEntry(s,entry.id).state,"collected");assert.equal(await s.host.start([entry]),0);
 assert.equal(s.host.tasks.length,0);assert.equal(s.files.has(dest),false);
 await s.host.all("pause");
 const text="合成配文的第一段😀\n\n配置步骤与正文唯一标记",initial=batch(2,text);
 const first=await receive(initial);assert.equal(first.queued,1);assert.deepEqual(first.failures,[]);
 const replay=await receive(batch(2,text));assert.equal(replay.queued,0);assert.equal(s.host.tasks.length,1);
 assert.equal(s.host.latest(entry.id).state,"paused");assert.equal(s.files.has(dest),false);
 await s.restart();assert.equal(s.host.latest(entry.id).state,"paused");await s.host.all("resume");await s.host.waitIdle();
 let task=s.host.latest(entry.id);assert.equal(task.state,"completed",JSON.stringify(task.payload.failures));
 const output=task.payload.outputs[0],old=s.call("catalog",{operation:"search",query:"正文唯一标记"}).hits[0];
 assert.equal(output.path,dest);assert.equal(output.indexed,true);assert.equal(output.suggested_category,"操作方法");
 assert.equal(output.source_id,old.source_id);assert.equal(output.revision_id,old.revision_id);assert.equal(currentEntry(s,entry.id).state,"organized");
 assert.match(await s.vault.read(s.files.get(dest)),/合成配文的第一段😀\n\n配置步骤与正文唯一标记/);
 const annotation="\n人工批注：保留 [[链接]] 😀\n";await s.vault.process(s.files.get(dest),old=>old+annotation);
 // 即使重复投递的是原先“collected”的回执，也不能创建第二项任务。
 assert.equal((await receive(initial)).queued,0);assert.equal(s.host.tasks.length,1);
 const updated=batch(3,text+"\n\n新增的一段"),second=await receive(updated);assert.equal(second.queued,1);await s.host.waitIdle();
 task=s.host.latest(entry.id);assert.equal(task.state,"completed",JSON.stringify(task.payload.failures));
 const saved=await s.vault.read(s.files.get(dest));assert.ok(saved.includes("新增的一段"));assert.ok(saved.endsWith(annotation));
 assert.equal(task.payload.outputs[0].source_id,old.source_id);assert.notEqual(task.payload.outputs[0].revision_id,old.revision_id);
 assert.deepEqual([...s.files.keys()],[dest]);assert.deepEqual(currentEntry(s,entry.id).note_paths,[dest]);assert.equal(s.call("status").source_count,1);
 const fetched=s.call("catalog",{operation:"fetch",source_id:old.source_id,revision_id:old.revision_id,chunk_id:old.chunk_id}).hit;
 assert.equal(fetched.citation,old.citation);assert.ok(fetched.excerpt.includes("正文唯一标记"));assert.equal(s.host.tasks.length,2);
});

test("TSV 收藏走同一队列，停止和 ACK 中断后的回放都由用户决定何时重试",async t=>{
 const s=setup(t),id="0000000000000000000000cc",account="合成清单",sheet=path.join(s.root,"favorites.tsv");
 const write=body=>fs.writeFileSync(sheet,`笔记ID\t标题\t配文\n${id}\t合成清单收藏\t${body}\n`);
 async function ingest(){const preview=await s.favorites.preview(sheet,account,"");return s.favorites.confirm(sheet,account,preview,"");}
 write("");const link=await ingest();assert.equal(link.awaitingBody,1);assert.equal(link.queued,0);assert.equal(s.host.tasks.length,0);
 const [entry]=s.call("collection",{operation:"list"}).entries,dest=entry.input.favorite.note_path;
 assert.equal(entry.state,"collected");assert.equal(s.files.has(dest),true);
 await s.host.all("pause");write("合成文字与普通段落");assert.equal((await ingest()).queued,1);
 await s.host.control(s.host.latest(entry.id).id,"stop");await s.host.all("resume");assert.equal((await ingest()).queued,0);
 assert.equal(s.host.latest(entry.id).state,"stopped");assert.equal(currentEntry(s,entry.id).state,"collected");
 const original=s.processing.favorites;
 let dropped=false;s.processing.favorites=async req=>{const result=await original(req);if(req.operation==="ack"&&!dropped){dropped=true;throw Error("合成确认响应丢失");}return result;};
 await s.host.start([currentEntry(s,entry.id)]);await s.host.waitIdle();assert.equal(s.host.latest(entry.id).state,"failed");assert.equal(dropped,true);
 await s.vault.process(s.files.get(dest),text=>text+"\n合成手工备注\n");assert.equal((await ingest()).queued,0);
 await s.restart();await s.host.start([currentEntry(s,entry.id)]);await s.host.waitIdle();
 const final=s.host.latest(entry.id);assert.equal(final.state,"completed",JSON.stringify(final.payload.failures));assert.equal(final.payload.outputs[0].suggested_category,"");
 const saved=await s.vault.read(s.files.get(dest));assert.match(saved,/合成文字与普通段落/);assert.ok(saved.endsWith("\n合成手工备注\n"));
 assert.equal(currentEntry(s,entry.id).state,"organized");assert.equal(s.call("status").source_count,1);assert.equal((await ingest()).queued,0);
});


test("收藏进入已整理前核对落盘文件，遗失文章不能冒充成功",async t=>{
 const s=setup(t),account="合成核对",sheet=path.join(s.root,"verified.tsv");
 fs.writeFileSync(sheet,"笔记ID\t标题\t配文\n0000000000000000000000dd\t合成落盘检查\t已索引的合成正文\n");
 const preview=await s.favorites.preview(sheet,account,"");
 const original=s.processing.collection,dest=preview.rows[0].note_path;let retained;
 s.processing.collection=async request=>{
  if(request.operation==="list"&&s.files.has(dest)&&!retained){const file=s.files.get(dest);retained=await s.vault.read(file);await s.vault.delete(file);}
  return original(request);
 };
 await s.favorites.confirm(sheet,account,preview,"");await s.host.waitIdle();
 const [entry]=s.call("collection",{operation:"list"}).entries;assert.equal(entry.state,"collected");
 assert.equal(s.host.latest(entry.id).payload.failures[0].code,"favorite_note_changed");assert.equal(s.files.has(dest),false);
 await s.vault.create(dest,retained);await s.host.start([entry]);await s.host.waitIdle();
 assert.equal(s.host.latest(entry.id).state,"completed");assert.equal(currentEntry(s,entry.id).state,"organized");
});
