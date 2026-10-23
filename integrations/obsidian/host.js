"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const ROOT = "MensLink 演示";

function describePath(value) {
  const full = path.resolve(value);
  if (!/^[a-z]:[\\/]/i.test(full)) throw Error("本轮仅选择本地磁盘位置。");
  for (let p=full;;p=path.dirname(p)) {
    if (fs.lstatSync(p).isSymbolicLink()) throw Error("暂不接入链接或联接目录。");
    if (path.dirname(p)===p) break;
  }
  const name=path.basename(full) || full;
  if (/^(\.env(?:\..*)?|auth\.json|credentials(?:\..*)?|id_rsa|id_ed25519)$/i.test(name)) throw Error("已排除可能包含凭据的文件。");
  const info=fs.lstatSync(full);
  if (!info.isFile()&&!info.isDirectory()) throw Error("不是普通文件或文件夹。");
  return {name,path:full,isFolder:info.isDirectory()};
}

function createHost(plugin, pluginRoot, { TFile, TFolder }) {
  let picker=null, publishing=false; const allowed=new Set();
  const app=plugin.app, vault=app.vault;
  plugin.register(()=>{picker?.kill();picker=null;});
  function checked(relative) {
    if (!relative.startsWith(ROOT+"/") || relative.includes("\\") || relative.split("/").some(x=>!x||x==="."||x==="..") || !relative.endsWith(".md")) throw Error("生成路径必须位于独立演示目录中。");
    const base=vault.adapter.getBasePath(), full=path.join(base,...relative.split("/"));
    for(let p=path.dirname(full);p!==base;p=path.dirname(p)){if(!p.startsWith(base+path.sep))throw Error("路径越界。");if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())throw Error("演示输出目录不能是链接。");}
    return relative;
  }
  async function ensureFolder(relative) {
    let built="";
    for(const part of relative.split("/")){built+=(built?"/":"")+part;const old=vault.getAbstractFileByPath(built);if(old){if(!(old instanceof TFolder))throw Error("目标目录位置已有同名文件。");}else await vault.createFolder(built);}
  }
  async function createNote(relative,content) {
    checked(relative);await ensureFolder(relative.slice(0,relative.lastIndexOf("/")));
    const stem=relative.slice(0,-3);let dest=relative,index=2;
    while(vault.getAbstractFileByPath(dest)) dest=stem+"-"+(index++)+".md";
    checked(dest);const file=await vault.create(dest,content);allowed.add(file.path);return file;
  }
  async function openNote(relative) {
    checked(relative);const file=vault.getAbstractFileByPath(relative);if(!(file instanceof TFile))throw Error("生成的笔记不存在。");
    if(!allowed.has(relative))throw Error("只能打开本次助手生成的文件。");
    const leaf=app.workspace.getLeaf("tab");await leaf.openFile(file,{active:true});
    const explorer=app.workspace.getLeavesOfType("file-explorer")[0];
    if(explorer){await app.workspace.revealLeaf(explorer);explorer.view.revealInFolder?.(file);}
    await app.workspace.revealLeaf(leaf);
    return file.path;
  }
  async function publish(plans) {
    if(publishing)throw Error("上一批仍在生成，请稍候。");if(!Array.isArray(plans)||plans.length<1||plans.length>100)throw Error("每批请选择 1–100 项。");
    for(const p of plans){checked(p.target);if(typeof p.markdown!=="string"||p.markdown.length>1000000)throw Error("单份内容过大，请缩小范围。");}
    publishing=true;const items=[];
    try{
      for(const p of plans){const file=await createNote(p.target,p.markdown);items.push({title:p.title,path:file.path,sha256:createHash("sha256").update(p.markdown).digest("hex")});}
      const batch=new Date().toISOString().replace(/[:.]/g,"-")+"-"+require("node:crypto").randomBytes(3).toString("hex");
      const links=items.map(x=>"- [["+x.path.slice(0,-3)+"]]");
      const content=["# 本次整理记录","","> MensLink 开发原型：示例文字或用户确认的位置记录。外部文件尚未解析。","","## 已生成的资料","",...links,"","## 接下来怎么用","","点击以上链接，用 Obsidian 原生编辑器阅读。也可以在左侧文件树的 MensLink 演示/资料 中找到它们。","","直接编辑资料里的“我的笔记”；用 Obsidian 搜索和双向链接继续整理。停止插件后，这些普通笔记仍然可读。","","## 边界","","只新建文件，不移动原件，不覆盖已有笔记，不开放给 Agent。PDF/网页解析、目录子项扫描、AI 分类和同步后台尚未接入。",""].join("\n");
      const record=await createNote(ROOT+"/整理记录/"+batch+".md",content);
      try { await openNote(record.path); } catch (err) { plugin.lastOpenWarning=err.message; }
      plugin.lastPublished={items,record:record.path};return plugin.lastPublished;
    }catch(err){const retained=items.map(x=>x.path).join("、");throw Error(err.message+(retained?"；已生成的文件保留，可在文件树查看："+retained:""));}
    finally{publishing=false;}
  }
  return {
    openNote,publish,
    async droppedItems(files){const electron=require("electron");return files.map(file=>{const p=electron.webUtils?.getPathForFile(file)||file.path;if(!p)throw Error("无法取得此项的本地位置，请使用浏览按钮。");return describePath(p);});},
    async pickItems(){
      if(picker)throw Error("选择窗口已经打开。");
      return new Promise((resolve,reject)=>{picker=execFile("powershell.exe",["-NoProfile","-STA","-ExecutionPolicy","Bypass","-File",path.join(pluginRoot,"picker.ps1")],{windowsHide:true,encoding:"utf8",maxBuffer:512*1024},(error,stdout)=>{picker=null;if(error){reject(Error("资料选择未完成，请重试。"));return;}try{const result=JSON.parse(stdout.replace(/^\uFEFF/,"").trim());resolve((result.items||[]).map(x=>describePath(x.path)));}catch(err){reject(err);}});});
    }
  };
}
module.exports={createHost,describePath};
