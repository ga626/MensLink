"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process");
const {createRefinementHost,hash}=require("../../integrations/obsidian/refinement-host");
const repo=path.resolve(__dirname,"../.."),runtime=process.env.DOTNET_ROOT||path.join(repo,"local/toolchains/dotnet"),cli=process.env.MENSLINK_SELECTION_CLI||path.join(repo,"apps/MensLink.Cli/bin/Debug/net10.0/menslink.dll");
function setup(t,count=2){
  fs.mkdirSync(path.join(repo,"local"),{recursive:true});
  const root=fs.mkdtempSync(path.join(repo,"local/refinement-check-")),vaultRoot=path.join(root,"vault"),data=path.join(root,"data");fs.mkdirSync(vaultRoot);
  function call(operation,request){const args=[...(cli.endsWith(".dll")?[cli]:[]),operation,"--data-root",data,...(request?["--request","-"]:[])];const r=spawnSync(cli.endsWith(".dll")?path.join(runtime,"dotnet.exe"):cli,args,{input:request?JSON.stringify(request):undefined,encoding:"utf8",windowsHide:true,timeout:15000,env:{...process.env,DOTNET_ROOT:runtime,DOTNET_ROOT_X64:runtime}});assert.ifError(r.error);const value=JSON.parse(r.stdout);if(value.error)throw Object.assign(Error(value.error),{code:value.error});assert.equal(r.status,0);return value;}
  call("init");
  class TFile{constructor(p){this.path=p;this.basename=path.basename(p,".md");}get stat(){const s=fs.statSync(path.join(vaultRoot,this.path));return {size:s.size,mtime:s.mtimeMs};}}
  const notes=new Map(),reads=[];
  const vault={adapter:{getBasePath:()=>vaultRoot},getMarkdownFiles:()=>[...notes.values()],getAbstractFileByPath:p=>notes.get(p)||(fs.existsSync(path.join(vaultRoot,p))?{path:p}:undefined),
    async read(file){reads.push(file.path);return fs.readFileSync(path.join(vaultRoot,file.path),"utf8");},
    async create(p,text){fs.mkdirSync(path.dirname(path.join(vaultRoot,p)),{recursive:true});fs.writeFileSync(path.join(vaultRoot,p),text,{flag:"wx"});const file=new TFile(p);notes.set(p,file);return file;},
    async process(file,fn){const original=await this.read(file);const next=fn(original);fs.writeFileSync(path.join(vaultRoot,file.path),next,"utf8");return next;}};
  const processing={refinement:async request=>call("refinement",request),organization:async()=>{throw Error("未授权模型");}};
  const plugin={config:{},register:()=>{},notifyCollection:()=>{},saveData:async()=>{},app:{vault,workspace:{getLeaf:()=>({openFile:async()=>{}}),revealLeaf:async()=>{}}}};
  const make=()=>createRefinementHost(plugin,{TFile,processing,checked:p=>assert.ok(p.startsWith("MensLink/")),settleMs:30,ensureFolder:async p=>fs.mkdirSync(path.join(vaultRoot,p),{recursive:true})});
  let host=make();t.after(()=>{host.dispose();fs.rmSync(root,{recursive:true,force:true});});
  const start=async(action="experience",paths=["工作/资料1.md"])=>{await host.init();const pre=await host.preflight({kind:"selection",paths,label:"所选笔记"});return host.create(pre,{action,provider:"local",rules:"项目复盘：问题,教训",output:"MensLink/报告"});};
  return {root,vault,notes,reads,call,plugin,make,start,get host(){return host;},restart:async()=>{host.dispose();host=make();await host.init();return host;},seed:async()=>{for(let i=1;i<=count;i++)await vault.create(`工作/资料${i}.md`,`# 项目复盘 ${i}\n\n问题：上次未复核原件。\n措施：先预览再保存。\n结果：避免覆盖。\n`);}};
}
async function until(fn){const end=Date.now()+12000;while(!fn()){if(Date.now()>end)throw Error("任务未在边界内完成");await new Promise(r=>setTimeout(r,10));}}
test("真实SQLite任务修订拒绝旧保存，终态不复活；旧collection数据保留",async t=>{
  const s=setup(t);const old=s.call("collection",{operation:"add",items:[{name:"文字",path:"paste:test",kind:"paste",text:"合成文字"}]}).entries[0];
  const task=s.call("refinement",{operation:"create",state:"queued",payload:{test:true}}).tasks[0];
  s.call("refinement",{operation:"save",id:task.id,expected_revision:1,state:"running",payload:{test:true}});
  assert.throws(()=>s.call("refinement",{operation:"save",id:task.id,expected_revision:1,state:"paused",payload:{test:true}}),/refinement_changed/);
  s.call("refinement",{operation:"save",id:task.id,expected_revision:2,state:"cancelled",payload:{test:true}});
  assert.throws(()=>s.call("refinement",{operation:"save",id:task.id,expected_revision:3,state:"running",payload:{test:true}}),/invalid_transition/);
  assert.equal(s.call("collection",{operation:"list"}).entries[0].id,old.id);
});
test("预检不读正文；真实提炼保存普通报告，批准与保存分离，来源变化拒绝沿用批准",async t=>{
  const s=setup(t);await s.seed();await s.vault.create("MensLink/草稿/旧报告.md","不得再提炼的输出");
  const pre=await s.host.preflight({kind:"vault",label:"整个库"});assert.equal(pre.manifest.length,2);assert.equal(pre.skipped.length,1);assert.equal(s.reads.length,0);
  const task=await s.start();await until(()=>s.host.tasks[0].state==="review");
  assert.equal(s.host.tasks[0].payload.items.length,1);assert.match(s.host.tasks[0].payload.body,/原件/);
  assert.deepEqual(s.host.tasks[0].payload.approvals,[]);
  const report=await s.host.publish(task.id);assert.ok(s.notes.has(report));assert.equal(s.host.tasks[0].state,"completed");assert.deepEqual(s.host.tasks[0].payload.approvals,[]);
  const candidate=s.host.tasks[0].payload.items[0].candidate;await s.host.approve(task.id,[candidate.id]);assert.equal(s.host.tasks[0].payload.approvals[0].version,hash(candidate.text));
  const restored=await s.restart();assert.equal(restored.tasks[0].payload.approvals.length,1);
  await s.vault.process(s.notes.get("工作/资料1.md"),text=>text+"\n人工修改");await assert.rejects(restored.approve(task.id,[candidate.id]),/来源已变化/);
});
test("分类真实写属性，保留原位正文；取消不能保存；人改冲突不覆盖",async t=>{
  const s=setup(t);await s.seed();const task=await s.start("classify");await until(()=>s.host.tasks[0].state==="review");
  const original=await s.vault.read(s.notes.get("工作/资料1.md"));await s.host.classify(task.id);const after=await s.vault.read(s.notes.get("工作/资料1.md"));assert.ok(after.includes(original));assert.match(after,/menslink_category: "项目复盘"/);assert.ok(s.notes.has("工作/资料1.md"));
  const conflict=await s.start("summary");await until(()=>s.host.tasks[0].state==="review");await s.vault.process(s.notes.get("工作/资料1.md"),text=>text+"\n用户改动");await assert.rejects(s.host.publish(conflict.id),/来源.*变化/);
  await s.host.control(conflict.id,"cancel");await assert.rejects(s.host.publish(conflict.id),/等待任务/);
});
test("暂停和重新加载保留检查点，取消终止后续读取且不产生报告",async t=>{
  const s=setup(t,12);await s.seed();const paths=[...s.notes.keys()];const task=await s.start("summary",paths);await s.host.control(task.id,"pause");
  await until(()=>s.host.tasks[0].state==="paused");const checkpoint=s.host.tasks[0].payload.index;assert.ok(checkpoint<paths.length);
  const restored=await s.restart();assert.equal(restored.tasks[0].payload.index,checkpoint);await restored.control(task.id,"resume");await until(()=>restored.tasks[0].state==="review");assert.equal(restored.tasks[0].payload.items.length,paths.length);assert.equal(new Set(restored.tasks[0].payload.items.map(x=>x.path)).size,paths.length);
  await restored.control(task.id,"cancel");assert.ok(![...s.notes.keys()].some(x=>x.startsWith("MensLink/报告/")));
});
test("分类写入检查点恢复与报告写入重试幂等，拒绝报告被人改后的批准",async t=>{
  const s=setup(t);await s.seed();const task=await s.start("experience");await until(()=>s.host.tasks[0].state==="review");
  const report=await s.host.publish(task.id);assert.equal(await s.host.publish(task.id),report);assert.equal([...s.notes.keys()].filter(x=>x.startsWith("MensLink/报告/")).length,1);
  await s.vault.process(s.notes.get(report),text=>text+"\n人工改报告");await assert.rejects(s.host.approve(task.id,[s.host.tasks[0].payload.items[0].candidate.id]),/报告已.*修改/);
  assert.equal(s.host.autoSettings().enabled,false);await assert.rejects(s.host.configureAuto({enabled:true,folder:"MensLink/报告"}),/有效输入/);
});

test("自动草稿真实监听指定目录变更、排除输出、幂等合批且默认不批准",async t=>{
  const s=setup(t);await s.seed();await s.host.init();await s.host.configureAuto({enabled:true,folder:"工作",action:"experience",maxFiles:2});
  s.host.changed(s.notes.get("工作/资料1.md"));s.host.changed(s.notes.get("工作/资料1.md"));
  await until(()=>s.host.tasks.length===1&&s.host.tasks[0].state==="review");assert.equal(s.host.tasks[0].payload.manifest.length,1);assert.equal(s.host.tasks[0].payload.automatic,true);assert.deepEqual(s.host.tasks[0].payload.approvals,[]);
  s.host.changed(s.notes.get("工作/资料1.md"));await new Promise(r=>setTimeout(r,250));assert.equal(s.host.tasks.length,1);
  const report=await s.host.publish(s.host.tasks[0].id);s.host.changed(s.notes.get(report));await new Promise(r=>setTimeout(r,60));assert.equal(s.host.tasks.length,1);
  await s.host.configureAuto({enabled:false,folder:"工作"});await s.vault.process(s.notes.get("工作/资料2.md"),text=>text+"\n变更");s.host.changed(s.notes.get("工作/资料2.md"));await new Promise(r=>setTimeout(r,60));assert.equal(s.host.tasks.length,1);
});

test("已有属性分类保留其他字段和正文；写文件后中断按精确意图恢复",async t=>{
  const s=setup(t);await s.seed();const file=s.notes.get("工作/资料1.md");await s.vault.process(file,text=>"---\ntags: [原有标签]\nmenslink_category: 旧主类\n---\n"+text);
  const task=await s.start("classify");await until(()=>s.host.tasks[0].state==="review");await s.host.classify(task.id);const saved=await s.vault.read(file);assert.match(saved,/tags: \[原有标签\]/);assert.match(saved,/menslink_category: "项目复盘"/);assert.equal((saved.match(/menslink_category:/g)||[]).length,1);assert.match(saved,/# 项目复盘/);
  const next=await s.start("classify");await until(()=>s.host.tasks[0].state==="review");const current=s.host.tasks[0],payload=structuredClone(current.payload),before=await s.vault.read(file),after=before+"\n精确写入版本";
  payload.pending_classification={path:file.path,before:hash(before),after:hash(after)};
  s.call("refinement",{operation:"save",id:next.id,expected_revision:current.revision,state:"review",payload});await s.vault.process(file,()=>after);
  await s.restart();const restored=s.host.tasks.find(x=>x.id===next.id);assert.equal(restored.payload.pending_classification,undefined);assert.equal(restored.payload.applied[file.path],hash(after));assert.equal(restored.payload.items[0].sha256,hash(after));
});
test("更新前经验草稿迁入独立任务，正文不丢失且重复导入幂等",async t=>{
  const s=setup(t);await s.seed();const text=await s.vault.read(s.notes.get("工作/资料1.md"));
  const review={sources:[{id:"old",path:"工作/资料1.md",text}],proposal:{action:"experience",provider:"scenario",title:"旧草稿",disclosure:"未调用模型",sections:[{heading:"保留编辑",body:"用户修改后的经验内容"}],evidence:[{source_id:"old",content_sha256:hash(text),quote:"问题"}],suggestions:[]}};
  const id=await s.host.importLegacy(review);assert.equal(s.host.tasks[0].state,"review");assert.match(s.host.tasks[0].payload.body,/用户修改后的经验内容/);assert.equal(await s.host.importLegacy(review),id);assert.equal(s.host.tasks.length,1);
});
