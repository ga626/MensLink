"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const ui = require("../../integrations/obsidian/assistant");
const {createHost, describePath,collectionReferences} = require("../../integrations/obsidian/host");

test("来源匹配兼容斜杠和大小写，文件夹不匹配同名前缀目录",{skip:process.platform!=="win32"},()=>{
  const inputs=[{path:"D:/fixture/topic/",isFolder:true,collectionId:"folder",collectionRevision:2},{path:"d:/FIXTURE/topic/a.md",collectionId:"file",collectionRevision:4}];
  assert.deepEqual(collectionReferences({path:"D:\\fixture\\topic\\a.md"},inputs),[{id:"folder",revision:2},{id:"file",revision:4}]);
  assert.deepEqual(collectionReferences({path:"D:\\fixture\\topic-other\\a.md"},inputs),[]);
});

function setup(t) {
  const root = fs.mkdtempSync(path.join(__dirname, "../../local/assistant-test-"));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  class TFile { constructor(name) { this.path=name; } }
  class TFolder {}
  const entries=new Map(), opened=[];
  const vault={adapter:{getBasePath:()=>root},getAbstractFileByPath:p=>entries.get(p),
    async createFolder(p){fs.mkdirSync(path.join(root,p));entries.set(p,new TFolder());},
    async create(p,content){fs.writeFileSync(path.join(root,p),content,{flag:"wx"});const f=new TFile(p);entries.set(p,f);return f;}
  };
  const host=createHost({app:{vault,workspace:{getLeaf:()=>({openFile:async f=>opened.push(f.path)}),getLeavesOfType:()=>[],revealLeaf:async()=>{}}},register:()=>{}},root,{TFile,TFolder});
  return {host,root,entries,opened};
}

const testItem = () => ({name:"测试资料.md",path:"synthetic/test.md",category:"项目报告",text:"测试正文"});

test("元数据来源明确缺正文；粘贴文字可生成正文；危险标题不会越界",()=>{
  const [file,folder,paste]=ui.plan([{name:"报告.pdf",path:"synthetic/report.pdf"},{name:"资料目录",path:"synthetic/folder",isFolder:true},{name:"../con.md",path:"用户粘贴",kind:"paste",text:"人工提供的文字"}]);
  assert.match(ui.markdown(file),/未读正文/);assert.match(ui.markdown(folder),/未展开子文件/);
  assert.match(ui.markdown(paste),/人工提供的文字/);assert.match(ui.markdown(paste),/agent_allowed: false/);
  assert.ok(ui.target(paste).startsWith(ui.ROOT+"/"));assert.ok(!ui.target(paste).split("/").includes(".."));
  assert.equal(ui.safeName("somecmd"),"somecmd");assert.equal(ui.safeName("con.md"),"资料-con");
});

test("同标题再次整理不覆盖人工笔记；记录链接绑定实际后缀路径",async t=>{
  const {host,root,opened}=setup(t);const p=ui.plan([testItem()])[0];const plans=[{...p,target:ui.target(p),markdown:ui.markdown(p)}];
  const first=await host.publish(plans);fs.appendFileSync(path.join(root,first.items[0].path),"人工笔记保留");
  const before=fs.readFileSync(path.join(root,first.items[0].path));const second=await host.publish(plans);
  assert.notEqual(second.items[0].path,first.items[0].path);assert.deepEqual(fs.readFileSync(path.join(root,first.items[0].path)),before);
  assert.ok(fs.readFileSync(path.join(root,second.record),"utf8").includes(second.items[0].path.slice(0,-3)));
  assert.equal(second.items[0].sha256,createHash("sha256").update(plans[0].markdown).digest("hex"));
  assert.equal(opened.at(-1),second.record);
});

test("仓库保存保持中栏，用户点击后才原生打开成果",async t=>{
  const {host,opened}=setup(t),p=ui.plan([testItem()])[0];
  const result=await host.publish([{...p,target:ui.target(p),markdown:ui.markdown(p)}],{openRecord:false});
  assert.equal(opened.length,0);await host.openNote(result.items[0].path);
  assert.equal(opened.at(-1),result.items[0].path);
});

test("输出越界、目录链接和未生成笔记不能由助手写入或打开",async t=>{
  const {host,root}=setup(t);
  for(const target of ["private.md",ui.ROOT+"/../private.md",ui.ROOT+"/x.txt"])await assert.rejects(host.publish([{target,markdown:"x"}]));
  await assert.rejects(host.openNote(ui.ROOT+"/missing.md"));
  const outside=path.join(root,"outside");fs.mkdirSync(outside);fs.symlinkSync(outside,path.join(root,ui.ROOT),process.platform==="win32"?"junction":"dir");
  await assert.rejects(host.publish([{target:ui.ROOT+"/资料/测试.md",markdown:"x"}]),/链接/);
  assert.deepEqual(fs.readdirSync(outside),[]);
});

test("选中文件与目录只返回元数据，凭据与联接路径拒绝",{skip:process.platform!=="win32"},t=>{
  const {root}=setup(t);fs.writeFileSync(path.join(root,"资料.txt"),"不读取的正文");fs.mkdirSync(path.join(root,"文件夹"));
  assert.equal(describePath(path.join(root,"资料.txt")).isFolder,false);assert.equal(describePath(path.join(root,"文件夹")).isFolder,true);
  fs.writeFileSync(path.join(root,".env.local"),"synthetic");assert.throws(()=>describePath(path.join(root,".env.local")));
  fs.symlinkSync(path.join(root,"文件夹"),path.join(root,"联接"),"junction");assert.throws(()=>describePath(path.join(root,"联接")),/链接/);
});
