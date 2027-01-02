"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const {ComputerPicker}=require("./picker");
const {createProcessing}=require("./processing");
const ROOT = "MensLink";

function collectionReferences(entry,inputs){
  const normalized=value=>path.resolve(value).toLowerCase().replace(/[\\/]+$/,"");
  const location=normalized(entry.path);
  return inputs.filter(v=>v.collectionId&&(location===normalized(v.path)||(v.isFolder&&location.startsWith(normalized(v.path)+path.sep)))).map(v=>({id:v.collectionId,revision:v.collectionRevision}));
}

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
  let publishing=false; const allowed=new Set();
  const picker=new ComputerPicker(path.join(pluginRoot,"picker.ps1"));
  const processing=createProcessing(plugin);
  const app=plugin.app, vault=app.vault;
  plugin.register(()=>picker.cancel());
  function checked(relative) {
    if (!relative.startsWith(ROOT+"/") || relative.includes("\\") || relative.split("/").some(x=>!x||x==="."||x==="..") || !relative.endsWith(".md")) throw Error("生成路径必须位于 MensLink 独立目录中。");
    const base=vault.adapter.getBasePath(), full=path.join(base,...relative.split("/"));
    for(let p=path.dirname(full);p!==base;p=path.dirname(p)){if(!p.startsWith(base+path.sep))throw Error("路径越界。");if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())throw Error("MensLink 输出目录不能是链接。");}
    if(fs.existsSync(full)&&fs.lstatSync(full).isSymbolicLink())throw Error("MensLink 输出文件不能是链接。");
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
  const queue=require("./collection-queue").createCollectionQueue(plugin,{TFile,processing,checked,ensureFolder,projectFavorite:(input,interrupted)=>favorites.projectArticle(input,interrupted),verifyFavorite:input=>favorites.verifyArticle(input),openNote:relative=>{allowed.add(relative);return openNote(relative);}});
  async function publish(plans, options={}) {
    if(publishing)throw Error("上一批仍在生成，请稍候。");if(!Array.isArray(plans)||plans.length<1||plans.length>100)throw Error("每批请选择 1–100 项。");
    for(const p of plans){checked(p.target);if(typeof p.markdown!=="string"||p.markdown.length>1000000)throw Error("单份内容过大，请缩小范围。");}
    publishing=true;const items=[];plugin.lastOpenWarning="";
    try{
      const sources=plans.filter(p=>p.preview&&p.raw_hash).map(p=>({preview:p.preview,raw_hash:p.raw_hash}));
      if(sources.length)await processing.verify(sources);
      for(const p of plans){const file=await createNote(p.target,p.markdown);items.push({title:p.title,path:file.path,collectionRefs:p.collectionRefs||[],sha256:createHash("sha256").update(p.markdown).digest("hex")});}
      const batch=new Date().toISOString().replace(/[:.]/g,"-")+"-"+require("node:crypto").randomBytes(3).toString("hex");
      const links=items.map(x=>"- [["+x.path.slice(0,-3)+"]]");
      const content=["# 本次整理记录","","记录本次收集、预览和确认保存的笔记。","","## 已生成的资料","",...links,"","## 接下来怎么用","","点击以上链接，用 Obsidian 原生编辑器阅读，也可从左侧 MensLink/资料 找到笔记。","","直接编辑“我的笔记”，用 Obsidian 搜索和双向链接继续整理。停止插件后笔记仍然可读。","","## 边界","","只新建文件，不移动原件，不覆盖已有笔记，不开放给 Agent。MD/TXT 正文经本地读取，确认前复核原件；PDF/网页解析、AI 分类和同步后台尚未接入。",""].join("\n");
      const record=await createNote(ROOT+"/整理记录/"+batch+".md",content);
      if(options.openRecord!==false)try { await openNote(record.path); } catch (err) { plugin.lastOpenWarning=err.message; }
      const updates=new Map();for(const item of items)for(const ref of item.collectionRefs){if(!updates.has(ref.id))updates.set(ref.id,{id:ref.id,expected_revision:ref.revision,note_paths:[]});updates.get(ref.id).note_paths.push(item.path);}
      if(updates.size){try{await processing.collection({operation:"complete",updates:[...updates.values()]});await plugin.refreshCollection?.();}catch(err){plugin.lastOpenWarning="笔记已生成，仓库状态未更新："+err.message;}}
      plugin.lastPublished={items,record:record.path,warning:plugin.lastOpenWarning||""};return plugin.lastPublished;
    }catch(err){const retained=items.map(x=>x.path).join("、");throw Error(err.message+(retained?"；已生成的文件保留，可在文件树查看："+retained:""));}
    finally{publishing=false;}
  }
  const favorites=require("./favorites").createFavoritesHost(plugin,{TFile,processing,checked,ensureFolder,queue,openNote:relative=>{allowed.add(relative);return openNote(relative);}});
  plugin.register(()=>favorites.cancel());
  return {
    ...require("./organization-host").createOrganizationHost(plugin,{TFile,checked,createNote,ensureFolder,processing}),
    refinement:require("./refinement-host").createRefinementHost(plugin,{TFile,processing,checked,ensureFolder}),
    openNote,publish,queue,
    favorites,
    sync:require("./favorite-sync").createSyncHost(plugin,{processing,favorites}),
    knowledge:request=>processing.knowledge(request),
    catalog:request=>processing.catalog(request),
    backup:request=>processing.backup(request),
    async previewRelink(entry,newPath){return (await processing.relink({operation:"preview",collection_id:entry.id,expected_revision:entry.revision,new_path:newPath,vault_root:vault.adapter.getBasePath()})).plan;},
    async confirmRelink(plan){const result=await processing.relink({operation:"confirm",plan});await plugin.refreshCollection();return result;},
    changed:()=>plugin.notifyCollection?.(),
    collection:request=>processing.collection(request),
    async collectItems(items){
      const inputs=items.map(x=>{const local=!x.kind;if(local)describePath(x.path);return {name:x.name,path:x.path,kind:x.kind||"file",text:x.text||null,category:x.category||"待整理",is_folder:!!x.isFolder,size:local&&!x.isFolder?fs.statSync(x.path).size:null};});
      const before=await processing.collection({operation:"list"});
      const result=await processing.collection({operation:"add",items:inputs});
      if(plugin.collectionPrefs)plugin.collectionPrefs.filter="pending";plugin.collectionStatus="";
      const added=result.entries.filter(x=>!before.entries.some(old=>old.id===x.id));
      plugin.collectionFeedback=`新增 ${added.length} 项，${items.length-added.length} 项已在仓库。`;
      plugin.setCollection?.(result);await queue.start(added);await plugin.openCollection?.();return result;
    },
    async openCollectedNote(entry){for(const note of entry.note_paths||[]){checked(note);allowed.add(note);}if(!entry.note_paths?.length)throw Error("尚未生成整理笔记，请先选择整理。");return openNote(entry.note_paths[0]);},
    async openSource(entry){const x=entry.input;if(x.kind==="favorite")return favorites.original({id:x.favorite.id,url:x.path});if(x.kind==="file"){const info=describePath(x.path);if(!info.isFolder&&!/\.(md|txt|pdf|png|jpe?g|gif|webp|mp3|wav|mp4|webm|csv|xlsx)$/i.test(info.path))throw Error("此类型不直接启动，请在资源管理器中打开。");const error=await require("electron").shell.openPath(info.path);if(error)throw Error("无法打开原件，请检查文件是否仍在原位置。");}else if(x.kind==="url"){const url=new URL(x.path);if(!["http:","https:"].includes(url.protocol))throw Error("链接不可用。");await require("electron").shell.openExternal(url.href);}else throw Error("粘贴文字没有独立原件，可整理后查看笔记。");},
    cancelOperation(operation){if(operation==="favorites_write"){favorites.cancel();return;}picker.cancel();if(!["pick","collect"].includes(operation))processing.cancel();},
    async prepareItems(items){
      const local=items.filter(x=>!x.kind);
      if(!local.length)return {items:items.map(x=>({...x,collectionRefs:x.collectionId?[{id:x.collectionId,revision:x.collectionRevision}]:[]})),warnings:[],truncated:false};
      const result=await processing.prepare(local.map(x=>describePath(x.path).path));
      const labels={encoding_not_supported:"编码不支持，请保存为 UTF-8",file_too_large:"单文件超过 512 KiB，请缩小文件",source_unavailable:"文件不可访问，请检查位置或权限",format_not_supported:"此格式暂未解析，只登记位置",empty_text:"文件没有可收录的文字",links_not_allowed:"跳过链接或联接目录"};
      const human=text=>Object.entries(labels).reduce((s,[code,label])=>s.replace(code,label),text);
      const combined=[...result.entries.map(x=>({...x,collectionRefs:collectionReferences(x,local),coverage:x.error?(labels[x.error]||human(x.coverage)):x.coverage,selected:true})),...items.filter(x=>x.kind).map(x=>({...x,collectionRefs:x.collectionId?[{id:x.collectionId,revision:x.collectionRevision}]:[]}))];
      return {items:combined.slice(0,100),warnings:result.warnings.map(human),truncated:result.truncated||combined.length>100};
    },
    async droppedItems(files){const electron=require("electron");return files.map(file=>{const p=electron.webUtils?.getPathForFile(file)||file.path;if(!p)throw Error("无法取得此项的本地位置，请使用浏览按钮。");return describePath(p);});},
    async pickItems(){return (await picker.pick()).map(x=>describePath(x.path));}
  };
}
module.exports={createHost,describePath,collectionReferences};
