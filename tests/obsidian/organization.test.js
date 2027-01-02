"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process"),{createHash}=require("node:crypto");
const ui=require("../../integrations/obsidian/assistant"),{createOrganizationHost}=require("../../integrations/obsidian/organization-host");
const repo=path.resolve(__dirname,"../.."),runtime=process.env.DOTNET_ROOT||path.join(repo,"local/toolchains/dotnet"),cli=process.env.MENSLINK_SELECTION_CLI||path.join(repo,"apps/MensLink.Cli/bin/Debug/net10.0/menslink.dll");
const hash=text=>createHash("sha256").update(text).digest("hex");
test("场景适配器走真实CLI合同，只匹配选中正文，拒绝私人内容与越界请求",()=>{
 function call(request){const r=spawnSync(cli.endsWith(".dll")?path.join(runtime,"dotnet.exe"):cli,[...(cli.endsWith(".dll")?[cli]:[]),"organization-proposal","--request","-"],{input:JSON.stringify(request),encoding:"utf8",windowsHide:true,timeout:15000,env:{...process.env,DOTNET_ROOT:runtime,DOTNET_ROOT_X64:runtime}});assert.ifError(r.error);return JSON.parse(r.stdout);}
 const text=fs.readFileSync(path.join(repo,"tests/fixtures/scenarios/资料归档项目复盘.md"),"utf8");
 const source={id:"source-1",name:"项目复盘",path:"MensLink/资料/收集箱/项目复盘.md",text};
 for(const action of ["classify","experience","summary"]){const value=call({action,provider:"scenario",sources:[source]});assert.equal(value.provider,"scenario");assert.equal(value.evidence[0].content_sha256,hash(text));assert.ok(text.includes(value.evidence[0].quote));assert.match(value.disclosure,/未调用模型/);assert.equal(value.suggestions[0].source_id,source.id);}
 const plan=ui.plan([{name:source.name,path:"D:/synthetic/report.md",text,category:"收集箱",preview:{},raw_hash:"test"}])[0];
 const report=call({action:"classify",provider:"scenario",sources:[{...source,text:ui.markdown(plan)}]});assert.equal(report.suggestions[0].category,"项目复盘");
 assert.equal(call({action:"summary",provider:"scenario",sources:[{...source,text:text+"已修改正文"}]}).error,"scenario_not_matched");
 assert.equal(call({action:"summary",provider:"scenario",sources:[{...source,text:"私人资料，不可伪造建议"}]}).error,"scenario_not_matched");
 assert.equal(call({action:"summary",provider:"cloud",sources:[source]}).error,"model_not_connected");
 assert.equal(call({action:"execute",provider:"scenario",sources:[source]}).error,"invalid_argument");
});
function setup(t){
 const root=fs.mkdtempSync(path.join(repo,"local/organization-check-"));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 class TFile{constructor(p){this.path=p;}}const notes=new Map(),original="MensLink/资料/收集箱/报告.md";notes.set(original,new TFile(original));
 let text="合成正文",revision=2,fail=false;const changes=[];
 const entry={id:"entry",revision,state:"organized",note_paths:[original],input:{name:"报告"}};
 const plugin={app:{vault:{adapter:{getBasePath:()=>root},getAbstractFileByPath:p=>notes.get(p),read:async()=>text},fileManager:{async renameFile(file,target){notes.delete(file.path);file.path=target;notes.set(target,file);changes.push(target);}}},setCollection:snapshot=>changes.push(snapshot)};
 const processing={async collection(request){if(request.operation==="list")return {entries:[{...entry,revision}]};if(fail)throw Error("事务失败");return {entries:request.updates};}};
 const host=createOrganizationHost(plugin,{TFile,checked:p=>{assert.ok(p.startsWith("MensLink/"));},createNote:async()=>{},ensureFolder:async()=>{},processing});
 const review={entries:[entry],sources:[{id:entry.id,path:original}],proposal:{action:"classify",suggestions:[{source_id:entry.id,category:"项目复盘"}],evidence:[{source_id:entry.id,content_sha256:hash(text)}]}};
 return {host,review,notes,changes,original,edit:()=>text+="人改",conflict:()=>revision++,fail:()=>fail=true};
}
test("分类确认真实移动库内笔记，原件不参与移动；重名保留已有笔记",async t=>{const s=setup(t);s.notes.set("MensLink/资料/项目复盘/报告.md",{});await s.host.applyClassification(s.review);assert.ok(s.notes.has("MensLink/资料/项目复盘/报告-2.md"));assert.ok(s.notes.has("MensLink/资料/项目复盘/报告.md"));assert.ok(!s.notes.has(s.original));});
test("分类拒绝预览后的人改与仓库竞争，台账失败时回退笔记位置",async t=>{
 const a=setup(t);a.edit();await assert.rejects(a.host.applyClassification(a.review),/已修改/);assert.ok(a.notes.has(a.original));
 const b=setup(t);b.conflict();await assert.rejects(b.host.applyClassification(b.review),/已变化/);
 const c=setup(t);c.fail();await assert.rejects(c.host.applyClassification(c.review),/事务失败/);assert.ok(c.notes.has(c.original));
 const d=setup(t);d.review.proposal.suggestions[0].category="../private";await assert.rejects(d.host.applyClassification(d.review),/分类名称/);
});
