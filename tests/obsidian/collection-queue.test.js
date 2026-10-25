"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process");
const {createCollectionQueue,hash}=require("../../integrations/obsidian/collection-queue");
const repo=path.resolve(__dirname,"../.."),runtime=process.env.DOTNET_ROOT||path.join(repo,"local/toolchains/dotnet"),cli=process.env.MENSLINK_SELECTION_CLI||path.join(repo,"apps/MensLink.Cli/bin/Debug/net10.0/menslink.dll");
function setup(t){
 const root=fs.mkdtempSync(path.join(repo,"local/queue-check-")),base=path.join(root,"vault"),data=path.join(root,"data");fs.mkdirSync(base);
 function call(op,request){const r=spawnSync(cli.endsWith(".dll")?path.join(runtime,"dotnet.exe"):cli,[...(cli.endsWith(".dll")?[cli]:[]),op,...(["prepare-selection","verify-selection"].includes(op)?[]:["--data-root",data]),...(request?["--request","-"]:[])],{input:request?JSON.stringify(request):undefined,encoding:"utf8",windowsHide:true,timeout:15000,maxBuffer:32*1024*1024,env:{...process.env,DOTNET_ROOT:runtime,DOTNET_ROOT_X64:runtime}});assert.ifError(r.error);const value=JSON.parse(r.stdout);if(value.error)throw Object.assign(Error(value.error),{code:value.error});assert.equal(r.status,0);return value;}
 call("init");class TFile{constructor(p){this.path=p;}}
 const files=new Map(),notes=()=>[...files.keys()].filter(x=>x.startsWith("MensLink/收集/已整理"));
 const vault={adapter:{getBasePath:()=>base},getAbstractFileByPath:p=>files.get(p),async read(f){return fs.readFileSync(path.join(base,f.path),"utf8");},async create(p,text){fs.mkdirSync(path.dirname(path.join(base,p)),{recursive:true});fs.writeFileSync(path.join(base,p),text,{flag:"wx"});const f=new TFile(p);files.set(p,f);return f;},async process(f,fn){fs.writeFileSync(path.join(base,f.path),fn(await this.read(f)));},async delete(f){fs.unlinkSync(path.join(base,f.path));files.delete(f.path);}};
 const processing={queue:async x=>call("collection-queue",x),collection:async x=>call("collection",x),prepare:async paths=>call("prepare-selection",{paths}),verify:async sources=>call("verify-selection",{sources})};
 const plugin={app:{vault},config:{},register:()=>{},notifyCollection:()=>{},setCollection:s=>plugin.entries=s.entries,refreshCollection:async()=>{plugin.entries=call("collection",{operation:"list"}).entries;}};
 const make=()=>createCollectionQueue(plugin,{TFile,processing,checked:p=>assert.ok(p.startsWith("MensLink/")),ensureFolder:async p=>fs.mkdirSync(path.join(base,p),{recursive:true}),openNote:async p=>assert.ok(files.has(p))});
 let host=make();t.after(async()=>{host.dispose();await host.waitIdle();fs.rmSync(root,{recursive:true,force:true});});
 async function add(input){const entries=call("collection",{operation:"add",items:[input]}).entries;plugin.entries=entries;return entries.find(x=>x.input.path===input.path);}
 async function seed(name,text){const full=path.join(root,name);fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,text);return add({name:path.basename(name),path:full,kind:"file",is_folder:false});}
 const paste=(text="真实接口合成正文",suffix="1")=>add({name:"合成摘录"+suffix,path:"paste:"+suffix,kind:"paste",text});
 return {root,base,call,processing,plugin,vault,files,notes,add,seed,paste,make,get host(){return host;},async restart(){host.dispose();await host.waitIdle();host=make();await host.init();return host;}};
}
async function until(fn){const end=Date.now()+20000;while(!fn()){if(Date.now()>end)throw Error("队列未在限定时间完成");await new Promise(r=>setTimeout(r,10));}}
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
 assert.equal(s.call("status").source_count,0);assert.equal([...s.files.keys()].filter(x=>x.includes("整理失败/")).length,3);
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
