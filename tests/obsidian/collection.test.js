"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process");
const repo=path.resolve(__dirname,"../.."),runtime=process.env.DOTNET_ROOT||path.join(repo,"local/toolchains/dotnet");
const cli=process.env.MENSLINK_SELECTION_CLI||path.join(repo,"apps/MensLink.Cli/bin/Debug/net10.0/menslink.dll");
test("收集仓库：跨进程保留、幂等、权限分离、事务回滚和移出保护",{skip:process.platform!=="win32"},()=>{
  const root=fs.mkdtempSync(path.join(repo,"local/collection-check-")),data=path.join(root,"data");
  function call(command,value){const r=spawnSync(cli.endsWith(".dll")?path.join(runtime,"dotnet.exe"):cli,[...(cli.endsWith(".dll")?[cli]:[]),command,"--data-root",data,...(value===undefined?[]:["--request","-"])],{input:value===undefined?undefined:JSON.stringify(value),encoding:"utf8",windowsHide:true,timeout:15000,maxBuffer:12*1024*1024,env:{...process.env,DOTNET_ROOT:runtime,DOTNET_ROOT_X64:runtime}});assert.ifError(r.error);return JSON.parse(r.stdout);}
  const collection=x=>call("collection",x);call("init");
  const file=path.join(root,"实际正文.md");fs.writeFileSync(file,"# 合成文字\n保持原件");
  let snapshot=collection({operation:"add",items:[{name:"实际正文.md",path:file},{name:"摘录",path:"paste/1",kind:"paste",text:"主动粘贴的中文😀"},{name:"链接",path:"https://example.com/article",kind:"url"}]});assert.equal(snapshot.entries.length,3);
  assert.equal(collection({operation:"list"}).entries.length,3);
  assert.equal(collection({operation:"add",items:[{name:"重复",path:file.toUpperCase()}]}).entries.length,3);
  assert.equal(call("status").source_count,0,"收集不自动发布到检索与Agent");
  for(const item of [{name:"坏路径",path:"relative.md"},{name:"坏类型",path:"x",kind:"execute"},{name:"旧演示",path:"sample/1",kind:"sample",demo:true},{name:"伪装网页",path:"https://example.com",kind:"url",demo:true},{name:"坏链接",path:"javascript:alert(1)",kind:"url"},{name:"凭据链接",path:"https://a:b@example.com",kind:"url"},null])assert.equal(collection({operation:"add",items:[item]}).error,"invalid_argument");
  const a=snapshot.entries[0],b=snapshot.entries[1];
  assert.equal(collection({operation:"complete",updates:[{id:a.id,expected_revision:1,note_paths:["MensLink/资料/a.md"]},{id:b.id,expected_revision:9,note_paths:["MensLink/资料/b.md"]}]}).error,"collection_changed");
  assert(collection({operation:"list"}).entries.every(x=>x.revision===1),"整个批次回滚");
  for(const note of ["../a.md","MensLink/../a.md","MensLink/资料\\a.md"])assert.equal(collection({operation:"complete",updates:[{id:a.id,expected_revision:1,note_paths:[note]}]}).error,"invalid_argument");
  snapshot=collection({operation:"complete",updates:[{id:a.id,expected_revision:1,note_paths:["MensLink/资料/a.md"]}]});assert.equal(snapshot.entries.find(x=>x.id===a.id).revision,2);
  assert.equal(collection({operation:"complete",updates:[{id:a.id,expected_revision:1,note_paths:["MensLink/资料/a.md"]}]}).error,"collection_changed");
  assert.equal(collection({operation:"remove",ids:[a.id]}).entries.length,2);assert.equal(fs.readFileSync(file,"utf8"),"# 合成文字\n保持原件");
  assert.equal(collection({operation:"remove",ids:[null]}).error,"invalid_argument");
});
