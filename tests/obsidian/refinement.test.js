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
  const processing={catalog:async request=>call("catalog",request),refinement:async request=>call("refinement",request),memory:async request=>call("memory",request),organization:async()=>{throw Error("未授权模型");}};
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
  const s=setup(t);await s.seed();await s.vault.create("MensLink/草稿/旧报告.md","不得再提炼的输出");await s.vault.create("MensLink/收藏/合成来源卡.md","仅标题和卡片提示，不能当原文提炼");
  const pre=await s.host.preflight({kind:"vault",label:"整个库"});assert.equal(pre.manifest.length,2);assert.equal(pre.skipped.length,2);assert.equal(s.reads.length,0);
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

async function modern(s,action,paths){
  await s.host.init();
  const pre=await s.host.preflight({kind:"selection",paths,includeReports:true,distillation:true,label:"合成报告"});
  const task=await s.host.create(pre,{action,provider:"local",output:"MensLink/提炼成果",rules:""});
  await until(()=>s.host.tasks.find(t=>t.id===task.id).state==="review");
  return task.id;
}
test("报告输入显式预检才读取，派生成果防循环；跨报告标签和重复原句真实定位",async t=>{
  const s=setup(t);const common="经验：发布前必须核对实际源码与制品身份。";
  for(const name of ["甲","乙"])await s.vault.create("MensLink/报告/"+name+".md","# 合成报告 "+name+"\n\n#发布复核\n\n😀 "+common+"\n");
  await s.vault.create("MensLink/提炼成果/自身.md","不得递归");
  const pre=await s.host.preflight({kind:"vault",includeReports:true,distillation:true,label:"合成"});assert.equal(pre.manifest.length,2);assert.equal(pre.skipped.length,1);assert.equal(s.reads.length,0);
  const id=await modern(s,"relations",pre.manifest.map(f=>f.path)),p=s.host.tasks.find(t=>t.id===id).payload;
  assert.ok(p.candidates.length>=1);assert.ok(p.candidates.some(c=>c.sources.length===2));assert.ok(p.candidates.every(c=>c.decision==="pending"));
  for(const c of p.candidates)for(const e of c.sources){const text=await s.vault.read(s.notes.get(e.path));assert.equal(Array.from(text).slice(e.start_codepoint,e.end_codepoint).join(""),e.quote);assert.equal(e.sha256,hash(text));}
  await assert.rejects(s.host.publish(id),/每条/);assert.equal(s.call("memory",{operation:"list"}).entries.length,0);
  assert.ok(!s.host.notes("",true).some(f=>f.path.includes("提炼成果")));
});
test("逐条复核、保存成果与正式记忆三步分离；具体版本、范围、过期和撤销耐久保留",async t=>{
  const s=setup(t);await s.vault.create("项目/合成.md","# 合成\n\n问题：先前未核对原件。\n措施：发布前确认实际身份。\n");
  const id=await modern(s,"memory",["项目/合成.md"]),items=s.host.tasks.find(t=>t.id===id).payload.candidates;
  assert.equal(items.length,2);
  await assert.rejects(s.host.approveMemory(id,items[0].id,{scope:"发布"}),/先逐条复核/);
  await s.host.reviewCandidate(id,items[0].id,"accepted","人工复核：发布前核对实际原件。");
  await assert.rejects(s.host.publish(id),/每条/);
  await s.host.reviewCandidate(id,items[1].id,"rejected");
  const report=await s.host.publish(id);assert.ok(s.notes.has(report));assert.equal(s.host.memories.length,0);
  assert.match(await s.vault.read(s.notes.get(report)),/人工复核：发布前核对实际原件/);
  assert.doesNotMatch(await s.vault.read(s.notes.get(report)),/措施：发布前确认实际身份/);
  await assert.rejects(s.host.approveMemory(id,items[0].id,{scope:""}),/适用范围/);
  await assert.rejects(s.host.approveMemory(id,items[1].id,{scope:"发布"}),/先逐条复核/);
  await s.host.approveMemory(id,items[0].id,{scope:"本项目发布前",expiresAt:"2099-01-01T00:00:00.000Z"});
  await s.host.approveMemory(id,items[0].id,{scope:"本项目发布前",expiresAt:"2099-01-01T00:00:00.000Z"});
  assert.throws(()=>s.call("memory",{operation:"approve",task_id:id,candidate_id:items[0].id,scope:"项目",expires_at:"2000-01-01T00:00:00Z"}),/invalid_argument/);
  assert.equal(s.host.memories.length,1);assert.equal(s.host.memories[0].agent_allowed,false);
  let restored=await s.restart();const m=restored.memories[0];assert.equal(m.version,hash("人工复核：发布前核对实际原件。"));assert.equal((await restored.checkMemory(m.id)).state,"current");
  await restored.revokeMemory(m.id);assert.equal(restored.memories[0].state,"revoked");
  assert.throws(()=>s.call("memory",{operation:"revoke",id:m.id,expected_revision:1}),/memory_changed/);
  restored=await s.restart();assert.equal(restored.memories[0].state,"revoked");assert.equal((await restored.checkMemory(m.id)).state,"revoked");
  await assert.rejects(restored.approveMemory(id,items[0].id,{scope:"本项目发布前",expiresAt:"2099-01-01T00:00:00.000Z"}),/memory_changed/);
  assert.ok(s.notes.has(report));
});
test("没有关联时不虚构；来源及成果人改阻止正式记忆批准并能检测旧记忆失效",async t=>{
  const s=setup(t);await s.vault.create("项目/一.md","# 合成\n\n经验：先核对来源再发布。\n");
  const empty=await modern(s,"relations",["项目/一.md"]);assert.equal(s.host.tasks.find(t=>t.id===empty).payload.candidates.length,0);
  await assert.rejects(s.host.publish(empty),/没有已保留/);
  const id=await modern(s,"lessons",["项目/一.md"]),c=s.host.tasks.find(t=>t.id===id).payload.candidates[0];
  await s.host.reviewCandidate(id,c.id,"accepted");const report=await s.host.publish(id);
  await s.host.approveMemory(id,c.id,{scope:"合成发布"});
  await s.vault.process(s.notes.get("项目/一.md"),text=>text+"\n😀 来源更新");
  assert.equal((await s.host.checkMemory(s.host.memories[0].id)).state,"stale");
  await assert.rejects(s.host.approveMemory(id,c.id,{scope:"合成发布"}),/来源已变化/);
  const second=await modern(s,"lessons",["项目/一.md"]),d=s.host.tasks.find(t=>t.id===second).payload.candidates[0];
  await s.host.reviewCandidate(second,d.id,"accepted");const newer=await s.host.publish(second);
  await s.vault.process(s.notes.get(newer),text=>text+"\n人工编辑");
  await assert.rejects(s.host.approveMemory(second,d.id,{scope:"合成发布"}),/成果已被修改/);
  assert.ok(s.notes.has(report));
});
test("本地综合四类均有真实候选；小批量上限及自动时段、每日上限生效",async t=>{
  const s=setup(t);await s.vault.create("输入/合成.md","# 合成\n\n问题：必须先核对资料。\n结果：避免覆盖原件。\n");
  const id=await modern(s,"synthesis",["输入/合成.md"]);assert.equal(s.host.tasks.find(t=>t.id===id).payload.candidates.length,1);
  const pre=await s.host.preflight({kind:"folder",folder:"输入",distillation:true,label:"输入"});
  await assert.rejects(s.host.create({...pre,manifest:Array(51).fill(pre.manifest[0])},{action:"memory",provider:"local",output:"MensLink/提炼成果"}),/50份/);
  await assert.rejects(s.host.configureAuto({enabled:true,folder:"输入",startHour:20,endHour:10}),/结束时刻/);
  await s.host.configureAuto({enabled:true,folder:"输入",action:"memory",dailyLimit:1,startHour:0,endHour:24,maxFiles:1,waitSeconds:8});
  assert.equal(s.host.autoSettings().dailyLimit,1);s.host.changed(s.notes.get("输入/合成.md"));
  await until(()=>s.host.tasks.some(t=>t.payload.automatic&&t.state==="review"));
  assert.equal(s.host.tasks.filter(t=>t.payload.automatic).length,1);assert.equal(s.host.memories.length,0);
  await s.vault.process(s.notes.get("输入/合成.md"),x=>x+"\n经验：第二次变更。");s.host.changed(s.notes.get("输入/合成.md"));
  await until(()=>/今日自动草稿/.test(s.plugin.refinementAutoError||""));assert.equal(s.host.tasks.filter(t=>t.payload.automatic).length,1);assert.equal(s.host.autoSettings().pendingPaths.length,1);
  await s.host.configureAuto({enabled:false,folder:"输入"});
  const hour=new Date().getHours(),startHour=hour===0?1:0,endHour=hour===0?2:hour;
  await s.host.configureAuto({enabled:true,folder:"输入",action:"memory",startHour,endHour});
  s.host.changed(s.notes.get("输入/合成.md"));await until(()=>/不在自动草稿运行时段/.test(s.plugin.refinementAutoError||""));
  assert.equal(s.host.tasks.filter(t=>t.payload.automatic).length,1);
});
test("后端独立复核：来源撤销使已批准记忆失效，跳过插件不能批准",async t=>{
 const s=setup(t);await s.vault.create("项目/证据.md","# 真实修订测试\n问题：必须复核原文证据。\n措施：先验证再批准。\n");
 const id=await modern(s,"memory",["项目/证据.md"]),task=s.host.tasks.find(x=>x.id===id),candidate=task.payload.candidates[0];
 assert.ok(candidate.sources[0].source_id);assert.ok(candidate.sources[0].revision_id);
 for(const c of task.payload.candidates)await s.host.reviewCandidate(id,c.id,c.id===candidate.id?"accepted":"rejected");await s.host.publish(id);
 await s.host.approveMemory(id,candidate.id,{scope:"合成测试"});assert.equal(s.host.memories[0].validity,"current");
 s.call("catalog",{operation:"withdraw",source_id:candidate.sources[0].source_id});
 const memory=s.call("memory",{operation:"list"}).entries[0];assert.equal(memory.state,"approved");assert.equal(memory.validity,"stale");
 assert.throws(()=>s.call("memory",{operation:"approve",task_id:id,candidate_id:candidate.id,scope:"合成测试"}),/memory_source_changed/);
 assert.equal((await s.host.checkMemory(memory.id)).state,"stale");
});
test("后端独立复核：人改成果和证据定位不能绕过页面直接晋升",async t=>{
 const s=setup(t);await s.vault.create("项目/证据.md","问题：需要核对😀原文。\n措施：保留固定版本。\n");
 const id=await modern(s,"memory",["项目/证据.md"]),task=s.host.tasks.find(x=>x.id===id),candidate=task.payload.candidates[0];
 for(const c of task.payload.candidates)await s.host.reviewCandidate(id,c.id,c.id===candidate.id?"accepted":"rejected");const report=await s.host.publish(id);
 await s.vault.process(s.notes.get(report),x=>x+"\n人改成果");
 assert.throws(()=>s.call("memory",{operation:"approve",task_id:id,candidate_id:candidate.id,scope:"合成测试"}),/memory_source_changed/);assert.equal(s.call("memory",{operation:"list"}).entries.length,0);
});
