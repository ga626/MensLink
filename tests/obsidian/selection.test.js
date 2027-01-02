"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process");
const repo=path.resolve(__dirname,"../..");
const runtime=process.env.DOTNET_ROOT||path.join(repo,"local/toolchains/dotnet");
const cli=process.env.MENSLINK_SELECTION_CLI||path.join(repo,"apps/MensLink.Cli/bin/Debug/net10.0/menslink.dll");
function call(command,value){
  const args=cli.endsWith(".dll")?[cli]:[];
  const result=spawnSync(cli.endsWith(".dll")?path.join(runtime,"dotnet.exe"):cli,[...args,command,"--request","-"],{input:JSON.stringify(value),encoding:"utf8",windowsHide:true,timeout:15000,env:{...process.env,DOTNET_ROOT:runtime,DOTNET_ROOT_X64:runtime},maxBuffer:12*1024*1024});
  assert.ifError(result.error);return {code:result.status,value:JSON.parse(result.stdout)};
}
test("选择范围：正文、部分失败、链接排除、数量预算、哈希复核",{skip:process.platform!=="win32"},()=>{
  const root=fs.mkdtempSync(path.join(repo,"local/selection-check-"));
  const dir=path.join(root,"来源");fs.mkdirSync(dir);fs.mkdirSync(path.join(dir,"子目录"));
  const source=path.join(dir,"子目录/中文😀.md");fs.writeFileSync(source,"# 正文😀\r\n人工笔记");
  fs.writeFileSync(path.join(dir,"broken.txt"),Buffer.from([255,254,0]));
  fs.writeFileSync(path.join(dir,"empty.txt")," \n");
  fs.writeFileSync(path.join(dir,"large.txt"),Buffer.alloc(512*1024+1,97));
  fs.writeFileSync(path.join(dir,"scan.pdf"),"%PDF synthetic");
  fs.writeFileSync(path.join(dir,".env"),"SYNTHETIC_SECRET");
  fs.mkdirSync(path.join(dir,".obsidian"));fs.writeFileSync(path.join(dir,".obsidian/secret.txt"),"SYNTHETIC_SECRET");
  const outside=path.join(root,"outside");fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,"outside.txt"),"OUTSIDE");
  fs.symlinkSync(outside,path.join(dir,"linked"),"junction");
  const prepared=call("prepare-selection",{paths:[dir,source]});assert.equal(prepared.code,0);
  const entries=prepared.value.entries;assert.equal(entries.length,5);
  const text=entries.find(x=>x.text);assert.equal(text.text,"# 正文😀\n人工笔记");
  for(const error of ["encoding_not_supported","empty_text","file_too_large","format_not_supported"])assert(entries.some(x=>x.error===error),error);
  assert(!JSON.stringify(entries).includes("SYNTHETIC_SECRET"));assert(!entries.some(x=>x.path.includes("linked")));
  const verify={sources:[{preview:text.preview,raw_hash:text.raw_hash}]};
  assert.equal(call("verify-selection",verify).value.verified,true);
  const stat=fs.statSync(source);fs.writeFileSync(source,"# 正文😀\r\n机器笔记");fs.utimesSync(source,stat.atime,stat.mtime);
  assert.equal(call("verify-selection",verify).value.error,"changed_since_preview");
  // 使用当前精确 mtime 和相同长度，仍必须由旧 hash 拒绝新正文。
  verify.sources[0].preview=call("prepare-selection",{paths:[source]}).value.entries[0].preview;
  assert.equal(call("verify-selection",verify).value.error,"changed_since_preview");
  assert.equal(call("prepare-selection",{paths:["relative.txt"]}).value.error,"path_unsupported");
  const many=path.join(root,"many");fs.mkdirSync(many);for(let i=0;i<101;i++)fs.writeFileSync(path.join(many,i+".txt"),"small");
  const limited=call("prepare-selection",{paths:[many]}).value;assert.equal(limited.entries.length,100);assert.equal(limited.truncated,true);
  const budget=path.join(root,"budget");fs.mkdirSync(budget);for(let i=0;i<9;i++)fs.writeFileSync(path.join(budget,i+".txt"),Buffer.alloc(512*1024,97));
  const bounded=call("prepare-selection",{paths:[budget]}).value;assert.equal(bounded.entries.length,8);assert.equal(bounded.truncated,true);
  const deep=path.join(root,"deep");fs.mkdirSync(deep);let next=deep;for(let i=0;i<9;i++){next=path.join(next,"child");fs.mkdirSync(next);}fs.writeFileSync(path.join(next,"far.txt"),"too deep");
  assert.equal(call("prepare-selection",{paths:[deep]}).value.truncated,true);
});
