"use strict";

const { Plugin, PluginSettingTab, ItemView, Notice, setIcon, TFile, TFolder } = require("obsidian");
const VIEW = "menslink-dev-workbench";
const TECH_VIEW = "menslink-dev-technical-workbench";
const COLLECTION_VIEW = "menslink-dev-collection";

const MESSAGES = {
  invalid_argument: "请输入 1–500 个字符的字面查询。",
  preview_not_configured: "开发版尚未配置，请重新安装开发候选。",
  unexpected_vault: "开发版配置与当前库不匹配，请重新安装到此库。",
  candidate_mismatch: "预览文件与冻结源码不一致，请重新生成预览。",
  incompatible_library: "资料库身份或协议不一致，请重新打开项目预览。",
  library_not_initialized: "测试资料库不存在，请从预览入口重新创建。",
  service_unavailable: "本地查询程序未响应。检查预览文件后点击“重新连接”。",
  version_not_found_or_not_authorized: "这个版本已不可读取，请重新检索。",
  policy_changed: "资料权限已变化，请重新检索。",
  index_unavailable: "资料库暂时不可读取，请稍后重新连接。",
  budget_too_small: "命中超过读取预算，请缩短查询或选择更具体的词。",
};
const message = e => MESSAGES[e.code] || "读取未完成，请重新连接后再试。";

function el(parent, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

function button(parent, label, icon, handler, className = "") {
  const b = el(parent, "button", className);
  b.type = "button";
  if (icon) { const i = el(b, "span", "mld-icon"); i.setAttribute("aria-hidden", "true"); setIcon(i, icon); }
  el(b, "span", "", label);
  b.addEventListener("click", handler);
  return b;
}

class Workbench extends ItemView {
  getViewType() { return TECH_VIEW; }
  getDisplayText() { return "MensLink 开发版 · 资料工作台"; }
  getIcon() { return "library"; }

  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.hits = [];
    this.sourceId = "";
    this.searchGeneration = 0;
    this.detailGeneration = 0;
    this.activeHit = null;
    this.epoch = null;
    this.closed = false;
  }

  async onOpen() {
    this.contentEl.empty();
    this.root = el(this.contentEl, "div", "mld-workbench");
    const header = el(this.root, "header", "mld-header");
    const title = el(header, "div", "mld-title-group");
    el(title, "h1", "", "资料工作台");
    el(title, "p", "mld-muted", "在来源之间检索，在固定版本中核对。");
    el(header, "span", "mld-preview-label", "开发版 · 演示资料");
    const toolbar = el(this.root, "div", "mld-toolbar");
    const form = el(toolbar, "form", "mld-search-form");
    const label = el(form, "label", "mld-search-label", "检索资料");
    this.input = el(label, "input", "mld-query");
    this.input.type = "search";
    this.input.placeholder = "输入中文短词、原句或代码";
    this.input.value = "引用";
    this.input.autocomplete = "off";
    this.submit = button(form, "检索", "search", () => {} , "mod-cta");
    this.submit.type = "submit";
    form.addEventListener("submit", event => { event.preventDefault(); void this.search(); });
    this.reconnect = button(toolbar, "重新连接", "refresh-cw", () => void this.connect());
    const main = el(this.root, "div", "mld-columns");
    this.sources = el(main, "nav", "mld-sources");
    this.sources.setAttribute("aria-label", "合成资料来源");
    this.results = el(main, "section", "mld-results");
    this.results.setAttribute("aria-label", "检索结果");
    this.details = el(main, "section", "mld-detail");
    this.details.setAttribute("aria-label", "固定版本详情");
    this.details.setAttribute("aria-busy", "false");
    const footer = el(this.root, "footer", "mld-footer");
    this.connection = el(footer, "span", "mld-connection", "正在连接本地资料库…");
    el(footer, "span", "mld-muted", "只读查询 · 不扫描 Vault · 不向 Agent 外发");
    this.live = el(this.root, "p", "mld-feedback");
    this.live.setAttribute("role", "status");
    this.live.setAttribute("aria-live", "polite");
    this.resize = new ResizeObserver(([entry]) => {
      this.root.classList.toggle("mld-narrow", entry.contentRect.width < 900);
      this.root.classList.toggle("mld-compact", entry.contentRect.width < 600);
    });
    this.resize.observe(this.root);
    this.drawSources();
    this.emptyDetail();
    await this.connect();
  }

  async onClose() {
    this.closed = true;
    this.searchGeneration++;
    this.detailGeneration++;
    this.resize?.disconnect();
    this.reader?.close();
  }

  say(text, error = false) {
    if (this.closed) return;
    this.live.textContent = text;
    this.live.classList.toggle("mld-error", error);
  }

  observe(value) {
    if (this.epoch !== null && this.epoch !== value.policy_epoch) {
      this.hits = [];
      this.emptyDetail();
    }
    this.epoch = value.policy_epoch;
  }

  async connect() {
    if (this.connecting) return;
    this.connecting = true;
    this.reconnect.disabled = true;
    this.submit.disabled = true;
    this.searchGeneration++;
    this.detailGeneration++;
    this.reader?.close();
    this.hits = [];
    this.emptyDetail();
    this.drawResults("正在连接本地资料库…");
    try {
      this.reader = new this.plugin.Reader(this.plugin.config, this.app.vault.adapter.getBasePath(), this.app.vault.configDir);
      const status = await this.reader.read("status");
      if (this.closed) return;
      this.observe(status);
      this.connection.textContent = `本地资料库已连接 · ${status.source_count} 个可读来源`;
      this.root.classList.remove("mld-offline");
      this.submit.disabled = false;
      await this.search();
    } catch (error) {
      if (this.closed) return;
      this.root.classList.add("mld-offline");
      this.connection.textContent = "本地资料库未连接";
      this.drawResults("暂时无法检索。检查预览文件，再点击“重新连接”。");
      this.say(message(error), true);
    } finally {
      this.connecting = false;
      if (!this.closed) this.reconnect.disabled = false;
    }
  }

  drawSources() {
    this.sources.replaceChildren();
    el(this.sources, "h2", "mld-pane-title", "资料来源");
    const all = button(this.sources, "全部资料", "library", () => this.filter(""), "mld-source");
    all.setAttribute("aria-pressed", String(!this.sourceId));
    for (const source of this.plugin.config?.sources || []) {
      const b = button(this.sources, source.title, "file-text", () => this.filter(source.source_id), "mld-source");
      b.setAttribute("aria-pressed", String(source.source_id === this.sourceId));
      el(b, "small", "mld-source-note", source.agent_allowed ? "导入时允许 Agent" : "导入时仅本机");
    }
    el(this.sources, "p", "mld-source-help mld-muted", "清单来自本次合成导入回执；点击可筛选已返回命中。完整导入与授权管理仍待接入。");
  }

  filter(sourceId) {
    this.sourceId = sourceId;
    this.drawSources();
    this.emptyDetail();
    this.drawResults();
    const first = this.visibleHits()[0];
    if (first) void this.openHit(first);
  }

  visibleHits() { return this.hits.filter(h => !this.sourceId || h.source_id === this.sourceId); }

  async search() {
    const query = this.input.value.trim();
    if (!query || [...query].length > 500) { this.say(MESSAGES.invalid_argument, true); this.input.focus(); return; }
    if (!this.reader || this.closed) return;
    const generation = ++this.searchGeneration;
    this.detailGeneration++;
    this.hits = [];
    this.emptyDetail();
    this.submit.disabled = true;
    this.results.setAttribute("aria-busy", "true");
    this.drawResults("正在检索固定版本…");
    this.say("正在检索…");
    try {
      const value = await this.reader.read("search", { query });
      if (generation !== this.searchGeneration || this.closed) return;
      this.observe(value);
      this.hits = value.hits;
      this.query = query;
      this.truncated = value.truncated;
      this.drawResults();
      this.say(value.truncated ? "当前只返回部分命中，请收窄查询；来源筛选也只作用于这一批结果。" : `找到 ${this.hits.length} 个片段。选择命中核对固定版本。`);
      const first = this.visibleHits()[0];
      if (first) await this.openHit(first);
    } catch (error) {
      if (generation !== this.searchGeneration || this.closed) return;
      this.drawResults("本次检索未完成，可重新检索或重新连接。");
      this.say(message(error), true);
    } finally {
      if (generation === this.searchGeneration && !this.closed) {
        this.submit.disabled = false;
        this.results.setAttribute("aria-busy", "false");
      }
    }
  }

  drawResults(state) {
    this.results.replaceChildren();
    const head = el(this.results, "div", "mld-results-head");
    el(head, "h2", "mld-pane-title", "检索命中");
    const hits = this.visibleHits();
    if (!state) el(head, "span", "mld-muted", `${hits.length} 个片段${this.truncated ? " · 部分结果" : ""}`);
    if (state || !hits.length) {
      el(this.results, "p", "mld-empty", state || (this.sourceId ? "这个来源没有已返回命中。切回全部资料，或换一个更具体的词。" : "没有找到这个词。试试“引用”“版本”或“本地”。"));
      return;
    }
    for (const hit of hits) {
      const b = el(this.results, "button", "mld-hit");
      b.type = "button";
      b.dataset.chunk = hit.chunk_id;
      b.setAttribute("aria-pressed", String(this.activeHit?.chunk_id === hit.chunk_id));
      el(b, "strong", "mld-hit-title", hit.title.replace(/\.(md|txt)$/i, ""));
      el(b, "span", "mld-hit-location mld-muted", `第 ${hit.locator.line_start}–${hit.locator.line_end} 行 · 固定版本`);
      const excerpt = el(b, "span", "mld-excerpt");
      this.highlight(excerpt, hit.excerpt.replace(/^# /, ""));
      b.addEventListener("click", () => void this.openHit(hit, true));
    }
  }

  highlight(parent, text) {
    const term = this.query || "";
    const at = term ? text.toLocaleLowerCase().indexOf(term.toLocaleLowerCase()) : -1;
    if (at < 0) { parent.textContent = text.slice(0, 200); return; }
    const start = Math.max(0, at - 45);
    parent.append(document.createTextNode((start ? "…" : "") + text.slice(start, at)));
    el(parent, "mark", "", text.slice(at, at + term.length));
    parent.append(document.createTextNode(text.slice(at + term.length, at + term.length + 130) + (text.length > at + term.length + 130 ? "…" : "")));
  }

  emptyDetail() {
    this.detailGeneration++;
    this.activeHit = null;
    if (!this.details) return;
    this.details.replaceChildren();
    this.details.setAttribute("aria-busy", "false");
    el(this.details, "h2", "mld-pane-title", "版本详情");
    el(this.details, "p", "mld-empty", "选择一个命中，查看固定版本、正文定位和可复制引用。");
  }

  async openHit(hit, reveal = false) {
    const generation = ++this.detailGeneration;
    this.activeHit = null;
    this.details.replaceChildren();
    this.details.setAttribute("aria-busy", "true");
    el(this.details, "p", "mld-empty", "正在读取这个固定版本…");
    try {
      const value = await this.reader.read("fetch", hit);
      if (generation !== this.detailGeneration || this.closed) return;
      this.observe(value);
      this.activeHit = value.hit;
      this.drawDetail(value.hit);
      this.drawResults();
      if (reveal && this.root.clientWidth < 600) {
        this.details.scrollIntoView({ block: "start", behavior: "instant" });
        this.details.tabIndex = -1;
        this.details.focus({ preventScroll: true });
      }
    } catch (error) {
      if (generation !== this.detailGeneration || this.closed) return;
      this.hits = [];
      this.emptyDetail();
      this.drawResults("旧命中已清除，请重新检索。");
      this.say(message(error), true);
    } finally {
      if (generation === this.detailGeneration && !this.closed) this.details.setAttribute("aria-busy", "false");
    }
  }

  drawDetail(hit) {
    this.details.replaceChildren();
    const head = el(this.details, "div", "mld-detail-head");
    el(head, "h2", "mld-pane-title", "版本详情");
    this.copyButton = button(head, "复制引用", "copy", () => void this.copyCitation());
    el(this.details, "h3", "mld-document-title", hit.title.replace(/\.(md|txt)$/i, ""));
    const meta = el(this.details, "dl", "mld-metadata");
    const field = (name, value, mono = false) => {
      el(meta, "dt", "", name);
      el(meta, "dd", mono ? "mld-mono" : "", value);
    };
    field("修订", hit.revision_id.slice(0, 8), true);
    field("采集时间", new Date(hit.captured_at).toLocaleString("zh-CN", { hour12: false }));
    field("定位", `第 ${hit.locator.line_start}–${hit.locator.line_end} 行 · 字符 [${hit.locator.start_char}, ${hit.locator.end_char})`);
    el(this.details, "p", "mld-reading-note mld-muted", "以下为命中片段的规范化正文；定位按 Unicode 字符计数，引用始终绑定这个修订。");
    const article = el(this.details, "pre", "mld-document", hit.excerpt);
    article.tabIndex = 0;
    el(this.details, "h3", "mld-subheading", "引用与来源");
    el(this.details, "code", "mld-citation", hit.citation);
    el(this.details, "p", "mld-uri mld-muted", hit.source_uri);
    const identity = el(this.details, "details", "mld-identity");
    el(identity, "summary", "", "查看完整版本身份");
    el(identity, "pre", "mld-identity-data", JSON.stringify({ source_id: hit.source_id, revision_id: hit.revision_id,
      content_version_id: hit.content_version_id, artifact_id: hit.artifact_id, chunk_id: hit.chunk_id,
      artifact_sha256: hit.artifact_sha256, candidate_source_sha: this.plugin.config.sourceSha }, null, 2));
  }

  async copyCitation() {
    const hit = this.activeHit;
    const generation = this.detailGeneration;
    const copyButton = this.copyButton;
    if (!hit || !copyButton) return;
    copyButton.disabled = true;
    try {
      // 复制前重新读取，避免已撤销资料继续通过旧界面外发。
      const value = await this.reader.read("fetch", hit);
      if (this.closed || generation !== this.detailGeneration) return;
      this.observe(value);
      await navigator.clipboard.writeText(value.hit.citation);
      this.say("引用已复制，包含来源、修订、片段和字符范围。");
    } catch (error) {
      if (this.closed || generation !== this.detailGeneration) return;
      if (error.code) {
        this.hits = [];
        this.emptyDetail();
        this.drawResults("旧命中已清除，请重新检索。");
      }
      this.say(error.code ? message(error) : "剪贴板不可用，请选择下方引用手动复制。", true);
    } finally { if (!this.closed) copyButton.disabled = false; }
  }
}

class PrototypeWorkbench extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; }
  getViewType() { return VIEW; }
  getDisplayText() { return "MensLink 开发版 · 整理助手"; }
  getIcon() { return "folder-input"; }
  async onOpen() {
    this.contentEl.style.padding = "0";
    this.prototype = this.plugin.Prototype.mount(this.contentEl, {
      state: this.plugin.prototypeState, host: this.plugin.Host, sourceSha: this.plugin.config?.sourceSha,
      plugin:this.plugin,studio:this.plugin.Studio,studioState:this.plugin.studioState,
      getSelection:()=>this.plugin.collectionEntries.filter(x=>this.plugin.collectionSelection.has(x.id)),
      showTasks:()=>this.plugin.showTasks(),
      openCollection: filter => {if(filter){this.plugin.collectionPrefs.filter=filter;this.plugin.notifyCollection();}return this.plugin.openCollection();}
    });
    this.plugin.prototypeState = this.prototype.state;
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
    const studioPath=require("node:path").join(pluginRoot,"studio.js");
    delete nodeRequire.cache[nodeRequire.resolve(studioPath)];
    this.Studio=nodeRequire(studioPath);this.studioState=this.Studio.createState();
    const collectionPath = require("node:path").join(pluginRoot, "collection.js");
    delete nodeRequire.cache[nodeRequire.resolve(collectionPath)];
    this.Collection = nodeRequire(collectionPath);
    const flowPath=require("node:path").join(pluginRoot,"workflow.js");
    delete nodeRequire.cache[nodeRequire.resolve(flowPath)];
    this.Flow=nodeRequire(flowPath);this.flowState=this.Flow.createState();this.flowSelection=new Set();
    this.collectionReview=null;this.collectionStatus="";this.collectionFeedback="";
    this.collectionEntries=[];this.collectionListeners=new Set();this.collectionSelection=new Set();
    this.prototypeState=this.Prototype.createState();
    const hostPath = require("node:path").join(pluginRoot, "host.js");
    for (const name of ["picker.js", "processing.js"]) {
      const file = require("node:path").join(pluginRoot, name);
      delete nodeRequire.cache[nodeRequire.resolve(file)];
    }
    delete nodeRequire.cache[nodeRequire.resolve(hostPath)];
    this.Host = nodeRequire(hostPath).createHost(this, pluginRoot, { TFile, TFolder });
    const style = document.createElement("style");
    style.dataset.menslinkPrototype = "dev";
    style.textContent = nodeRequire("node:fs").readFileSync(require("node:path").join(pluginRoot, "assistant.css"), "utf8");
    style.textContent += nodeRequire("node:fs").readFileSync(require("node:path").join(pluginRoot, "collection.css"), "utf8");
    style.textContent += nodeRequire("node:fs").readFileSync(require("node:path").join(pluginRoot,"studio.css"),"utf8");
    document.head.append(style);
    this.register(() => style.remove());
    this.config = await this.loadData() || {};
    const p=this.config?.collectionPrefs||{};
    this.collectionPrefs={layout:p.layout==="grid"?"grid":"list",filter:p.filter==="organized"?"organized":"pending",sort:["time","name","type"].includes(p.sort)?p.sort:"time",group:["none","type","source"].includes(p.group)?p.group:"none",size:Math.max(120,Math.min(240,Number(p.size)||160)),tasks:p.tasks!==false};
    this.addSettingTab(new MensLinkSettings(this.app,this));
    this.registerInterval(window.setInterval(()=>{
      // 编辑中不重绘，避免队列推进打断输入或待确认内容。
      if(this.collectionReview||this.organizing||this.prototypeState.busy||this.flowState.jobs.some(j=>j.saving))return;
      const focused=document.activeElement;if(focused?.matches("input,textarea,select")&&focused.closest(".mlc,.mla,.mlf-settings"))return;
      if(this.Flow.tick(this.flowState))this.notifyCollection();
    },1000));
    this.registerView(VIEW, leaf => new PrototypeWorkbench(leaf, this));
    this.registerView(TECH_VIEW, leaf => new Workbench(leaf, this));
    this.registerView(COLLECTION_VIEW, leaf => new CollectionView(leaf,this));
    this.addRibbonIcon("folder-input", "MensLink 开发版：打开收集仓库", () => void this.openCollection());
    this.addCommand({ id: "open-workbench", name: "整理资料到 Obsidian", callback: () => void this.openWorkbench() });
    this.addCommand({ id: "open-collection", name: "打开收集仓库", callback: () => void this.openCollection() });
    this.addCommand({ id: "open-assistant", name: "打开整理助手", callback: () => void this.beginCollect() });
    this.addCommand({ id: "open-technical-workbench", name: "打开旧版真实检索演示（三份资料）", callback: () => void this.openWorkbench(TECH_VIEW) });
  }

  notifyCollection(){for(const listener of this.collectionListeners)listener();}
  setCollection(snapshot){this.collectionEntries=snapshot.entries;const ids=new Set(snapshot.entries.map(x=>x.id));for(const id of this.collectionSelection)if(!ids.has(id))this.collectionSelection.delete(id);this.collectionError="";this.notifyCollection();}
  async refreshCollection(){
    if(this.collectionRefresh)return this.collectionRefresh;
    this.collectionLoading=true;this.notifyCollection();
    this.collectionRefresh=(async()=>{try{this.setCollection(await this.Host.collection({operation:"list"}));}catch(e){this.collectionError=e.message;}finally{this.collectionLoading=false;this.collectionRefresh=null;this.notifyCollection();}})();
    return this.collectionRefresh;
  }
  setCollectionTask(task){this.collectionTask=task;this.notifyCollection();}
  saveCollectionPrefs(){clearTimeout(this.prefsTimer);this.prefsTimer=setTimeout(()=>{this.config.collectionPrefs={...this.collectionPrefs};void this.saveData(this.config).catch(()=>{this.collectionError="显示设置未保存，重新打开后可重试。";this.notifyCollection();});},200);}
  async removeCollected(ids){if(this.prototypeState.busy)throw Error("请等待当前整理操作完成。");this.setCollection(await this.Host.collection({operation:"remove",ids}));}
  async organizeCollected(entries){
    if(this.prototypeState.busy||this.organizing||this.collectionReview)throw Error("请先完成或返回当前预览。");
    if(!entries.length||entries.length>100)throw Error("每批请选择1–100项。");
    this.organizing=true;this.notifyCollection();
    try{const items=entries.map(e=>({...e.input,kind:e.input.kind==="file"||e.input.kind==="sample"?undefined:e.input.kind,isFolder:e.input.is_folder,collectionId:e.id,collectionRevision:e.revision,selected:true}));
    const result=await this.Host.prepareItems(items);
    const plans=this.Prototype.plan(result.items).map(p=>({...p,category:p.category==="待整理"?"收集箱":p.category}));
    if(!plans.length)throw Error("没有可整理的内容。"+(result.warnings?.join("；")||"所选目录可能为空。"));
    this.collectionReview={plans,warnings:result.warnings||[],truncated:!!result.truncated,acceptMetadata:false,saving:false};
    this.collectionPrefs.filter="pending";this.collectionStatus="";this.collectionFeedback="预览已准备好，请在中栏确认正文和保存位置。";
    await this.openCollection();
    }catch(error){this.collectionFeedback=error.message;throw error;}finally{this.organizing=false;this.notifyCollection();}
  }
  async publishCollectionReview(){
    const r=this.collectionReview;if(!r||r.saving)return;
    if(r.plans.some(p=>!p.text)&&!r.acceptMetadata)throw Error("请确认接受无正文的来源位置卡。");
    r.saving=true;this.notifyCollection();
    try{const result=await this.Host.publish(r.plans.map(p=>({...p,target:this.Prototype.target(p),markdown:this.Prototype.markdown(p)})),{openRecord:false});
      this.collectionReview=null;this.collectionSelection.clear();this.collectionPrefs.filter="organized";this.collectionStatus="";this.saveCollectionPrefs();
      this.collectionFeedback=`已保存 ${result.items.length} 份笔记。点击“打开报告”阅读；原件保留原位。`+(result.warning||"");await this.refreshCollection();
    }catch(error){this.collectionFeedback=error.message;throw error;}finally{r.saving=false;this.notifyCollection();}
  }
  openSettings(){this.app.setting.open();this.app.setting.openTabById(this.manifest.id);}
  async showReviews(filter="review"){this.collectionPrefs.filter="pending";this.collectionStatus=filter;this.collectionSelection.clear();await this.openCollection();this.notifyCollection();}
  updateStudio(){const v=this.app.workspace.getLeavesOfType(VIEW)[0]?.view;if(v?.prototype)v.prototype.render();this.notifyCollection();}
  async openStudio(page="ai"){
    if(["pending","tasks"].includes(page))return this.showReviews(page==="pending"?"review":"");
    if(this.prototypeState.busy||this.studioState.saving)throw Error("请等待当前操作完成。");
    this.Flow.setMode(this.flowState,page==="experience"?"experience":"category");
    this.prototypeState.page="ai";await this.openAssistant();const v=this.app.workspace.getLeavesOfType(VIEW)[0].view;if(!v.prototype)await v.onOpen();v.prototype.render();
  }
  async showTasks(){this.collectionPrefs.tasks=true;await this.openCollection();this.notifyCollection();}
  async openCollection(){
    let leaf=this.app.workspace.getLeavesOfType(COLLECTION_VIEW)[0];
    if(!leaf){leaf=this.app.workspace.getLeaf("tab");await leaf.setViewState({type:COLLECTION_VIEW,active:true});}
    await this.app.workspace.revealLeaf(leaf);
  }
  async beginCollect(){if(this.prototypeState.busy)throw Error("请先完成当前操作。");if(this.prototypeState.step>0){this.prototypeState.items=[];this.prototypeState.plans=[];}Object.assign(this.prototypeState,{page:"import",step:0});await this.openAssistant();this.app.workspace.getLeavesOfType(VIEW)[0].view.prototype?.render();}
  async openWorkbench(view = VIEW){if(view===VIEW){await this.openCollection();await this.openAssistant();}else await this.openAssistant(view);}
  async openAssistant(view = VIEW) {
    let leaf = this.app.workspace.getLeavesOfType(view)[0];
    if (!leaf) {
      leaf = view === VIEW ? this.app.workspace.getRightLeaf(false) : this.app.workspace.getLeaf("tab");
      if (!leaf) throw new Error("无法打开整理助手，请从命令面板重试。");
      await leaf.setViewState({ type: view, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (!this.config) new Notice(MESSAGES.preview_not_configured);
  }

  onunload() {
    clearTimeout(this.prefsTimer);
    for (const view of [VIEW, TECH_VIEW,COLLECTION_VIEW]) for (const leaf of this.app.workspace.getLeavesOfType(view)) leaf.detach();
  }
};
