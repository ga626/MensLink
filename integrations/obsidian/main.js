"use strict";

const { Plugin, PluginSettingTab, ItemView, setIcon, TFile, TFolder } = require("obsidian");
const VIEW = "menslink-dev-workbench";
const COLLECTION_VIEW = "menslink-dev-collection";

class PrototypeWorkbench extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; }
  getViewType() { return VIEW; }
  getDisplayText() { return "MensLink 开发版 · 整理助手"; }
  getIcon() { return "folder-input"; }
  async onOpen() {
    this.contentEl.style.padding = "0";
    this.prototype = this.plugin.Prototype.mountWorkbench(this.contentEl, this.plugin);
  }
  async onClose() { this.prototype?.dispose(); }
}

class MensLinkSettings extends PluginSettingTab {
  display(){this.plugin.Flow.renderSettings(this.containerEl,this.plugin);}
}

class CollectionView extends ItemView {
  constructor(leaf,plugin){super(leaf);this.plugin=plugin;}
  getViewType(){return COLLECTION_VIEW;}
  getDisplayText(){return "收集仓库 · MensLink 开发版";}
  getIcon(){return "library";}
  async onOpen(){this.contentEl.style.padding="0";this.collection=this.plugin.Collection.mount(this.contentEl,this.plugin,setIcon);await this.plugin.refreshCollection();}
  async onClose(){this.collection?.dispose();}
}

module.exports = class MensLinkPreview extends Plugin {
  async onload() {
    // Obsidian 的 main.js 在宿主上下文求值，普通相对 require 不以插件目录为根。
    const readerPath = require("node:path").join(this.app.vault.adapter.getBasePath(), this.manifest.dir, "reader.js");
    const nodeRequire = require("node:module").createRequire(readerPath);
    delete nodeRequire.cache[nodeRequire.resolve(readerPath)];
    this.Reader = nodeRequire(readerPath).PreviewReader;
    const pluginRoot = require("node:path").dirname(readerPath);
    const prototypePath = require("node:path").join(pluginRoot, "assistant.js");
    delete nodeRequire.cache[nodeRequire.resolve(prototypePath)];
    this.Prototype = nodeRequire(prototypePath);
    const collectionPath = require("node:path").join(pluginRoot, "collection.js");
    delete nodeRequire.cache[nodeRequire.resolve(collectionPath)];
    this.Collection = nodeRequire(collectionPath);
    const flowPath=require("node:path").join(pluginRoot,"workflow.js");
    delete nodeRequire.cache[nodeRequire.resolve(flowPath)];
    this.Flow=nodeRequire(flowPath);
    const organizationPath=require("node:path").join(pluginRoot,"organization.js");delete nodeRequire.cache[nodeRequire.resolve(organizationPath)];this.Organization=nodeRequire(organizationPath);
    for(const name of ["daily.js","knowledge.js","favorite-sync.js","favorites.js","favorites-legacy.js","distillation.js","refinement-host.js","refinement.js","collection-queue.js"]){const file=require("node:path").join(pluginRoot,name);delete nodeRequire.cache[nodeRequire.resolve(file)];}
    this.Knowledge=nodeRequire(require("node:path").join(pluginRoot,"knowledge.js"));
    this.FavoritesUI=nodeRequire(require("node:path").join(pluginRoot,"favorites.js"));
    this.RefinementUI=nodeRequire(require("node:path").join(pluginRoot,"refinement.js"));
    this.organizationAction="classify";this.organizationReview=null;this.aiBusy=false;this.organizationError="";
    this.collectionReview=null;this.collectionFeedback="";
    this.collectionEntries=[];this.collectionListeners=new Set();this.collectionSelection=new Set();
    this.setIcon=setIcon;
    this.prototypeState=this.Prototype.createState();
    const hostPath = require("node:path").join(pluginRoot, "host.js");
    for (const name of ["picker.js", "processing.js", "organization-host.js"]) {
      const file = require("node:path").join(pluginRoot, name);
      delete nodeRequire.cache[nodeRequire.resolve(file)];
    }
    delete nodeRequire.cache[nodeRequire.resolve(hostPath)];
    this.Host = nodeRequire(hostPath).createHost(this, pluginRoot, { TFile, TFolder });
    const style = document.createElement("style");
    style.dataset.menslinkPrototype = "dev";
    style.textContent = nodeRequire("node:fs").readFileSync(require("node:path").join(pluginRoot, "assistant.css"), "utf8");
    style.textContent += nodeRequire("node:fs").readFileSync(require("node:path").join(pluginRoot, "collection.css"), "utf8");
    style.textContent += nodeRequire("node:fs").readFileSync(require("node:path").join(pluginRoot,"refinement.css"),"utf8");
    document.head.append(style);
    this.register(() => style.remove());
    this.config = await this.loadData() || {};
    this.favoriteListUI={account:this.config.favoriteAccount||"本人",cards:null};
    const p=this.config?.collectionPrefs||{};
    this.collectionPrefs={layout:p.layout==="grid"?"grid":"list",filter:["organized","failed","refinement","search","knowledge"].includes(p.filter)?p.filter:"pending",sort:["time","name","type"].includes(p.sort)?p.sort:"time",group:["none","type","source","category"].includes(p.group)?p.group:"none",size:Math.max(120,Math.min(240,Number(p.size)||160))};
    this.Knowledge.init(this);
    this.CollectionQueue=this.Host.queue;
    void this.CollectionQueue.init().catch(error=>{this.collectionQueueError=error.message;this.notifyCollection();});
    this.Refinement=this.Host.refinement;
    this.refinementContextPath=this.app.workspace.getActiveFile()?.path;
    this.registerEvent(this.app.workspace.on("file-open",file=>{if(file?.extension==="md"){this.refinementContextPath=file.path;this.notifyCollection();}}));
    this.registerEvent(this.app.vault.on("create",file=>this.Refinement.changed(file)));
    this.registerEvent(this.app.vault.on("modify",file=>this.Refinement.changed(file)));
    this.registerEvent(this.app.vault.on("delete",file=>this.Refinement.changed(file)));
    this.registerEvent(this.app.vault.on("rename",(file,oldPath)=>{this.Refinement.changed({path:oldPath});this.Refinement.changed(file);if(oldPath.startsWith("MensLink/收集/已整理/")&&file.path.startsWith("MensLink/收集/已整理/"))void this.Host.catalog({operation:"relocate",vault_root:this.app.vault.adapter.getBasePath(),previous_note_path:oldPath,note_path:file.path}).then(()=>this.CollectionQueue.relocate(oldPath,file.path)).catch(error=>{this.collectionFeedback="笔记已改名；来源映射需核对："+error.message;this.notifyCollection();});}));
    void this.Refinement.init().catch(error=>{this.refinementLoadError=error.message;this.notifyCollection();});
    this.addSettingTab(new MensLinkSettings(this.app,this));
    this.registerView(VIEW, leaf => new PrototypeWorkbench(leaf, this));
    this.registerView(COLLECTION_VIEW, leaf => new CollectionView(leaf,this));
    this.addRibbonIcon("folder-input", "MensLink 开发版：打开整理助手", () => void this.openAssistant());
    this.addCommand({ id: "open-workbench", name: "整理资料到 Obsidian", callback: () => void this.openWorkbench() });
    this.addCommand({id:"local-knowledge",name:"查找和管理本地知识",callback:async()=>{this.collectionPrefs.filter="knowledge";this.collectionAdding=false;await this.openCollection();this.notifyCollection();}});
    this.addCommand({id:"open-refinement",name:"打开提炼与记忆",callback:()=>void this.openRefinement()});
    this.addCommand({ id: "open-collection", name: "打开收集仓库", callback: () => void this.openCollection() });
    this.addCommand({ id: "open-assistant", name: "打开整理助手", callback: () => void this.openAssistant() });
  }

  notifyCollection(){for(const listener of this.collectionListeners)listener();}
  setCollection(snapshot){this.collectionEntries=snapshot.entries;const ids=new Set(snapshot.entries.map(x=>x.id));for(const id of this.collectionSelection)if(!ids.has(id))this.collectionSelection.delete(id);this.collectionError="";this.notifyCollection();}
  async refreshCollection(){
    if(this.collectionRefresh)return this.collectionRefresh;
    this.collectionLoading=true;this.notifyCollection();
    this.collectionRefresh=(async()=>{try{this.setCollection(await this.Host.collection({operation:"list"}));}catch(e){this.collectionError=e.message;}finally{this.collectionLoading=false;this.collectionRefresh=null;this.notifyCollection();}})();
    return this.collectionRefresh;
  }
  saveCollectionPrefs(){clearTimeout(this.prefsTimer);this.prefsTimer=setTimeout(()=>{this.config.collectionPrefs={...this.collectionPrefs};void this.saveData(this.config).catch(()=>{this.collectionError="显示设置未保存，重新打开后可重试。";this.notifyCollection();});},200);}
  async removeCollected(ids){if(this.prototypeState.busy)throw Error("请等待当前整理操作完成。");this.setCollection(await this.Host.collection({operation:"remove",ids}));}
  async organizeCollected(entries){
    if(this.prototypeState.busy||this.organizing||this.collectionReview||this.organizationReview||this.aiBusy)throw Error("请先完成或返回当前预览。");
    if(!entries.length||entries.length>100)throw Error("每批请选择1–100项。");
    this.organizing=true;this.notifyCollection();
    try{const items=entries.map(e=>({...e.input,kind:e.input.kind==="file"?undefined:e.input.kind,isFolder:e.input.is_folder,collectionId:e.id,collectionRevision:e.revision,selected:true}));
    const result=await this.Host.prepareItems(items);
    const plans=this.Prototype.plan(result.items).map(p=>({...p,category:p.category==="待整理"?"收集箱":p.category}));
    if(!plans.length)throw Error("没有可整理的内容。"+(result.warnings?.join("；")||"所选目录可能为空。"));
    this.collectionReview={plans,warnings:result.warnings||[],truncated:!!result.truncated,acceptMetadata:false,saving:false};
    this.collectionPrefs.filter="pending";this.collectionFeedback="预览已准备好，请在中栏确认正文和保存位置。";
    await this.openCollection();
    }catch(error){this.collectionFeedback=error.message;throw error;}finally{this.organizing=false;this.notifyCollection();}
  }
  async publishCollectionReview(){
    const r=this.collectionReview;if(!r||r.saving)return;
    if(r.plans.some(p=>!p.text)&&!r.acceptMetadata)throw Error("请确认接受无正文的来源位置卡。");
    r.saving=true;this.notifyCollection();
    try{const result=await this.Host.publish(r.plans.map(p=>({...p,target:this.Prototype.target(p),markdown:this.Prototype.markdown(p)})),{openRecord:false});
      this.collectionReview=null;this.collectionSelection.clear();this.collectionPrefs.filter="organized";this.saveCollectionPrefs();
      this.collectionFeedback=`已保存 ${result.items.length} 份笔记。点击“打开笔记”阅读；原件保留原位。`+(result.warning||"");await this.refreshCollection();
    }catch(error){this.collectionFeedback=error.message;throw error;}finally{r.saving=false;this.notifyCollection();}
  }
  openSettings(){this.app.setting.open();this.app.setting.openTabById(this.manifest.id);}
  async openRefinement(){this.collectionAdding=false;this.collectionPrefs.filter="refinement";this.saveCollectionPrefs();await this.openCollection();this.notifyCollection();}
  async openRefinementTask(id){
    if(!this.Refinement.tasks.some(t=>t.id===id))throw Error("任务已不存在，请重新打开任务列表。");
    const state=this.refinementUI||(this.refinementUI=this.RefinementUI.defaults());
    if(state.taskId!==id){state.taskDrafts=state.taskDrafts||{};if(state.taskId)state.taskDrafts[state.taskId]={edits:state.edits,approvals:state.approvals};const draft=state.taskDrafts[id];state.edits=draft?.edits||null;state.approvals=draft?.approvals||[];state.feedback="";}
    state.taskId=id;state.page="detail";
    if(this.assistantUI){this.assistantUI.taskId=id;this.assistantUI.page="ai";}
    await this.openRefinement();
  }
  async requestOrganization(action){
    if(this.aiBusy||this.organizing||this.collectionReview||this.organizationReview)throw Error("请先完成或放弃当前预览。");
    const entries=this.collectionEntries.filter(x=>this.collectionSelection.has(x.id));this.aiBusy=true;this.organizationError="";this.updateStudio();
    try{this.organizationReview=await this.Host.organizationProposal(entries,action);this.collectionFeedback="建议已准备好，请在中栏核对并确认。";await this.openCollection();}
    catch(error){this.organizationError=error.message;this.collectionFeedback=error.message;throw error;}finally{this.aiBusy=false;this.updateStudio();}
  }
  async applyOrganization(){
    const r=this.organizationReview;if(!r||r.saving)return;r.saving=true;this.notifyCollection();
    try{const result=r.proposal.action==="classify"?await this.Host.applyClassification(r):await this.Host.saveOrganizationReport(r,this.Organization.reportMarkdown(r));this.organizationReview=null;this.collectionPrefs.filter="organized";this.collectionFeedback=result.message;this.collectionSelection.clear();await this.refreshCollection();}
    catch(error){this.collectionFeedback=error.message;throw error;}finally{r.saving=false;this.updateStudio();}
  }
  async showReviews(){this.collectionPrefs.filter="pending";this.collectionSelection.clear();await this.openCollection();this.notifyCollection();}
  updateStudio(){const v=this.app.workspace.getLeavesOfType(VIEW)[0]?.view;if(v?.prototype)v.prototype.render();this.notifyCollection();}
  async openStudio(page="ai"){
    if(this.prototypeState.busy)throw Error("请等待当前操作完成。");
    await this.openRefinement();
  }
  async openCollection(){
    let leaf=this.app.workspace.getLeavesOfType(COLLECTION_VIEW)[0];
    if(!leaf){leaf=this.app.workspace.getLeaf("tab");await leaf.setViewState({type:COLLECTION_VIEW,active:true});}
    await this.app.workspace.revealLeaf(leaf);
  }
  async beginCollect(location="assistant"){
    if(this.prototypeState.busy)throw Error("请先完成当前操作。");
    Object.assign(this.prototypeState,{page:"import",step:0});
    this.collectionAdding=location==="center";
    if(this.collectionAdding)await this.openCollection();
    else{if(this.assistantUI)this.assistantUI.page="import";await this.openAssistant();}
    this.notifyCollection();
  }
  async beginRefinement(action="experience"){const state=this.refinementUI||(this.refinementUI=this.RefinementUI.defaults());Object.assign(state,{page:"new",action,scope:"selection",preflight:null,edits:null,error:"",feedback:""});this.collectionAdding=false;await this.openRefinement();}
  async openWorkbench(){await this.openCollection();await this.openAssistant();}
  async openAssistant() {
    let leaf=this.app.workspace.getLeavesOfType(VIEW)[0];
    if(!leaf){leaf=this.app.workspace.getRightLeaf(false);if(!leaf)throw Error("无法打开右侧整理助手，请展开 Obsidian 右侧栏后重试。");await leaf.setViewState({type:VIEW,active:true});}
    await this.app.workspace.revealLeaf(leaf);
  }

  onunload() {
    clearTimeout(this.prefsTimer);
    for (const view of [VIEW,COLLECTION_VIEW]) for (const leaf of this.app.workspace.getLeavesOfType(view)) leaf.detach();
  }
};
