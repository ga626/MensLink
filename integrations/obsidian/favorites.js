"use strict";
const {createHash}=require("node:crypto");
const {inspectLegacyFavorites}=require("./favorites-legacy");
const hash=x=>createHash("sha256").update(x).digest("hex");
const escape=x=>String(x||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/([\\`*_[\]{}()#!|~])/g,"\\$1");
const END="<!-- /menslink-favorite -->\n";
function managed(card,format=2){
 const content=format===1?["# "+escape(card.title),"",`[打开小红书原链接](${card.url})`,"",
  "> "+(card.body?"已有导入配文 · 未核验图片或视频内容":"仅标题 · 尚未取得正文"),
  "> 原链接按笔记 ID 生成，未验证是否可打开。","",
  "- 专辑："+escape(card.albums.join("、")||"未提供"),"- 分类："+escape(card.category||"待分类"),
  "- 使用范围：仅本地","","## 导入配文","",card.body?escape(card.body):"尚无配文，不能据此总结教程。",""]:
  ["# "+escape(card.title),"",card.body?escape(card.body):"尚未取得正文。下次同步可以补全。","",
   `来源：[小红书原文](${card.url})`,...(card.albums.length?["专辑："+escape(card.albums.join("、"))]:[]),""];
 const text=content.join("\n");
 return `<!-- menslink-favorite v${format} id=${card.id} version=${card.card_version} hash=${hash(text)} -->\n`+text+END;
}
function cardConflict(message){return Object.assign(Error(message),{code:"favorite_note_changed"});}
function mergeCard(existing,card){
 if(existing===null)return managed(card)+"\n## 我的笔记\n\n";
 const header=/^<!-- menslink-favorite v([12]) id=([a-f0-9]{24}) version=([a-f0-9]{64}) hash=([a-f0-9]{64}) -->\n/.exec(existing);
 const end=existing.indexOf(END);
 if(!header||header[2]!==card.id||end<header[0].length||hash(existing.slice(header[0].length,end))!==header[4])throw cardConflict("来源区已被修改或目标文件被占用，已保留原文件。请核对后重试。");
 const current=existing.slice(0,end+END.length);
 if(header[3]===card.card_version){if(current!==managed(card,Number(header[1])))throw cardConflict("来源卡内容与本次版本不符，已保留原文件。");return existing;}
 if(header[3]!==card.previous_version)throw cardConflict("来源卡版本不匹配，已保留原文件。请先核对上次写入状态。");
 return managed(card)+existing.slice(end+END.length);
}
function createFavoritesHost(plugin,{TFile,processing,checked,ensureFolder,openNote,queue}){
 const vault=plugin.app.vault;let busy=false,stopped=false;
 const api=(operation,fields={},account="本人")=>processing.favorites({operation,vault_root:vault.adapter.getBasePath(),account,...fields});
 async function writeCard(card,account,interrupted){
  const key={id:card.id,card_version:card.card_version};
  if(interrupted())return null;
  await api("check",key,account);
  if(interrupted())return null;
  checked(card.note_path);await ensureFolder(card.note_path.slice(0,card.note_path.lastIndexOf("/")));
  if(interrupted())return null;
  const file=vault.getAbstractFileByPath(card.note_path);
  if(file){
   if(!(file instanceof TFile))throw cardConflict("目标位置被目录占用。");
   const before=await vault.read(file);
   if(interrupted())return null;
   if(mergeCard(before,card)!==before)await vault.process(file,text=>interrupted()?text:mergeCard(text,card));
  }else{
   if(card.previous_version)throw cardConflict("原来源卡已移动或删除，请恢复原位置后继续。");
   await vault.create(card.note_path,mergeCard(null,card));
  }
  if(interrupted())return null;
  const text=await vault.read(vault.getAbstractFileByPath(card.note_path));
  if(mergeCard(text,card)!==text)throw cardConflict("写入后核对未通过。");
  if(interrupted())return null;
  if(card.pending)await api("ack",key,account);
  return {path:card.note_path,sha256:hash(text),source_id:card.source_id,revision_id:card.revision_id,indexed:true};
 }
 async function readArticle(ref){
  const {card}=await api("get",{id:ref.id,card_version:ref.card_version},ref.account);
  if(!card.body||!ref.has_body)throw Object.assign(Error("等待收藏正文"),{code:"empty_text"});
  if(card.note_path!==ref.note_path||card.revision_id!==ref.revision_id||card.source_id!==ref.source_id)throw Object.assign(Error("收藏版本已经更新"),{code:"favorite_changed"});
  return card;
 }
 async function verifyArticle(input){
  const card=await readArticle(input.favorite);
  checked(card.note_path);const file=vault.getAbstractFileByPath(card.note_path);
  if(!(file instanceof TFile))throw cardConflict("未找到生成的收藏文章，请恢复原位置后重试。");
  const text=await vault.read(file);
  if(mergeCard(text,card)!==text)throw cardConflict("文章的来源区与当前收藏版本不符。");
  return hash(text);
 }
 async function projectArticle(input,interrupted){
  const card=await readArticle(input.favorite);
  const output=await writeCard(card,input.favorite.account,interrupted);
  if(output)output.suggested_category=require("./refinement-host").suggestCategory(card.title,card.body,require("./refinement").defaults().rules);
  return output;
 }
 async function project(cards,account,entries){
  const failures=[];let written=0,queued=0,awaitingBody=0;
  const byId=entries&&new Map(entries.map(entry=>[entry.input.favorite.id,entry]));
  for(const card of cards){
   if(stopped)break;
   if(card.withdrawn)continue;
   try{
    const entry=byId?byId.get(card.id):(await api("enqueue",{id:card.id,card_version:card.card_version},account)).entry;
    // 重放回执会省略已从收集仓库移除的记录。
    if(byId&&!entry)continue;
    if(entry?.input.favorite.card_version!==card.card_version||entry.input.favorite.account!==account)throw Error("收藏已更新，请重新核对。");
    if(stopped)break;
    if(card.body){queued+=await queue.start([entry],{observed:true});continue;}
    awaitingBody++;
    if(card.pending&&await writeCard(card,account,()=>stopped))written++;
   }catch(error){failures.push({id:card.id,title:card.title,message:error.message});}
  }
  await plugin.refreshCollection?.();
  return {written,queued,awaitingBody,failures,cancelled:stopped};
 }
 async function run(action){if(busy)throw Error("收藏写入正在进行。");busy=true;stopped=false;try{return await action();}finally{busy=false;}}
 return {
  projectArticle,verifyArticle,
  async preview(path,account,legacyFolder){const plan=await api("preview",{path},account);plan.legacy=inspectLegacyFavorites(vault,legacyFolder,plan.rows);return plan;},
  confirm(path,account,plan,legacyFolder){return run(async()=>{
   if(plan.errors.length)throw Error("请先修正清单错误。");
   const legacy=inspectLegacyFavorites(vault,legacyFolder,plan.rows);
   if(legacy.matches.length)throw Error("所选目录存在同 ID 的历史来源卡。请先核对旧卡。");
   const result=await api("commit",{path,token:plan.token,enqueue:true},account);return project(result.cards,account,result.entries);
  });},
  receive(cards,account,entries){return run(()=>project(cards,account,entries));},
  async list(account){return (await api("list",{},account)).cards;},
  retry(account){return run(async()=>project((await api("list",{},account)).cards.filter(c=>c.pending),account));},
  async open(card){checked(card.note_path);return openNote(card.note_path);},
  async original(card){const expected="https://www.xiaohongshu.com/explore/"+card.id;if(card.url!==expected||!/^[a-f0-9]{24}$/.test(card.id))throw Error("来源地址无效。");return require("electron").shell.openExternal(expected);},
  cancel(){stopped=true;},
  get busy(){return busy;}
 };
}
function ui(parent){const doc=parent.ownerDocument;return {
 e(p,t,text,cls){const n=doc.createElement(t);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;p.append(n);return n;},
 button(p,label,action,disabled=false){const n=this.e(p,"button",label,"mla-button");n.type="button";n.disabled=disabled;n.dataset.focus="favorite-"+label;n.addEventListener("click",action);return n;},
 field(p,label,value,change,disabled){const l=this.e(p,"label",undefined,"mla-field");this.e(l,"span",label);const n=this.e(l,"input");n.value=value||"";n.disabled=disabled;n.setAttribute("aria-label",label);n.dataset.focus="favorite-"+label;n.addEventListener("input",()=>change(n.value));return n;}
 };}
// Platform tabs describe available surfaces; only a connector can start a sync.
const platforms=[{id:"xiaohongshu",label:"小红书",available:true},{id:"bilibili",label:"B站",available:false}];
function renderImport(parent,plugin,state,redraw){
 const u=ui(parent);
 const draft=state.favorites||(state.favorites={path:"",account:plugin.config?.favoriteImportAccount||plugin.config?.favoriteAccount||"本人",legacyFolder:"",plan:null,feedback:""});
 const saved=Array.isArray(plugin.config.favoritePlatforms)?plugin.config.favoritePlatforms:[];
 const enabled=platforms.filter(p=>p.available||saved.includes(p.id));
 const selected=enabled.find(p=>p.id===draft.platform)||enabled[0];
 const panel=u.e(parent,"section",undefined,"mlf-platform");panel.setAttribute("aria-label","平台收藏");
 const toolbar=u.e(panel,"div",undefined,"mlf-platform-bar"),tabs=u.e(toolbar,"nav",undefined,"mlf-platform-tabs");tabs.setAttribute("aria-label","收藏平台");
 for(const p of enabled){const tab=u.button(tabs,p.label,()=>{draft.platform=p.id;draft.view="";redraw();},state.busy||draft.syncBusy);tab.setAttribute("aria-pressed",String(p===selected));}
 function toggle(label,icon,view,fallback){const expanded=draft.view===view||(view==="settings"&&["sheet","history"].includes(draft.view));const b=u.button(toolbar,label,()=>{draft.view=expanded?"":view;redraw();},state.busy||draft.syncBusy);b.className+=" mlf-platform-tool";b.title=label;b.setAttribute("aria-label",label);b.setAttribute("aria-expanded",String(expanded));b.textContent="";if(plugin.setIcon)plugin.setIcon(b,icon);else b.textContent=fallback;return b;}
 toggle("添加平台","plus","platforms","+");
 if(selected.available)toggle("同步设置","settings","settings","设置");
 if(draft.view==="platforms"){
  u.e(panel,"h3","添加平台");const options=platforms.filter(p=>!enabled.includes(p));
  if(!options.length)u.e(panel,"p","所有已登记的平台都在上方。","mla-muted");
  for(const p of options){const add=u.button(panel,"添加"+p.label+"标签",async()=>{
   if(draft.savingPlatforms)return;draft.savingPlatforms=true;draft.syncError="";const previous=plugin.config.favoritePlatforms;
   try{plugin.config.favoritePlatforms=[...saved,p.id];await plugin.saveData(plugin.config);draft.platform=p.id;draft.view="";}
   catch(e){plugin.config.favoritePlatforms=previous;draft.syncError=e.message;}finally{draft.savingPlatforms=false;redraw();}
  },draft.savingPlatforms);add.title=p.available?"可同步":"只添加标签，连接器尚未接入";
  if(!p.available)u.e(panel,"p",p.label+"收藏同步尚未接入，可先将它加入标签栏。","mla-muted");}
  if(draft.syncError)u.e(panel,"p",draft.syncError,"mla-error");return;
 }
 if(!selected.available){u.e(panel,"h3",selected.label+"收藏");u.e(panel,"p",selected.label+"收藏同步尚未接入。","mla-muted");return;}
 if(draft.view==="settings"||draft.view==="sheet"||draft.view==="history"){
  toggleSettings();return;
 }
 u.e(panel,"h3","同步我的收藏");require("./favorite-sync").renderSync(panel,plugin,draft,redraw,u);
 function toggleSettings(){
  const header=u.e(panel,"div",undefined,"mlf-settings-heading");
  const labels={settings:"同步设置",sheet:"导入已有清单",history:"历史收藏"};u.e(header,"h3",labels[draft.view]);
  u.button(header,"返回",()=>{draft.view=draft.view==="settings"?"":"settings";redraw();},state.busy).setAttribute("aria-label","返回上一级");
  if(draft.view==="sheet"){renderSheet(panel,plugin,state,draft,redraw);return;}
  if(draft.view==="history"){renderList(panel,plugin,redraw);return;}
  const guide=u.e(panel,"details",undefined,"mlf-install");u.e(guide,"summary","首次连接浏览器");
  u.e(guide,"p","在 Chrome 或 Edge 的扩展管理页开启开发者模式，选择“加载已解压的扩展程序”，载入下列文件夹。","mla-muted");
  const folder=require("node:path").join(plugin.config.candidateRoot||"", "browser");u.e(guide,"p",folder,"mla-path");
  u.e(guide,"p","打开小红书「我 → 收藏」后点击 MensLink 扩展。每次同步都在扩展里确认本人账号和条数。","mla-muted");
  for(const [key,label] of [["sheet","导入已有清单"],["history","历史收藏与重试"]])u.button(panel,label,()=>{draft.view=key;redraw();}).className+=" mlf-settings-option";
 }
}
function renderSheet(parent,plugin,state,draft,redraw){
 const u=ui(parent);
 const host=plugin.Host.favorites;
 u.e(parent,"p","选择 UTF-8 TSV 清单，预览标题和配文后加入收集仓库。","mla-muted");
 const invalidate=()=>{draft.plan=null;draft.feedback="";draft.page=0;redraw();};
 u.field(parent,"账号备注",draft.account,v=>{draft.account=v;invalidate();},state.busy);
 u.e(parent,"p","此备注区分本地清单，未登录平台。以后更新同一批收藏请保持相同备注。","mla-muted");
 u.field(parent,"清单文件位置",draft.path,v=>{draft.path=v;invalidate();},state.busy);
 u.field(parent,"旧卡所在目录（可选，库内相对路径）",draft.legacyFolder,v=>{draft.legacyFolder=v;invalidate();},state.busy);
 u.e(parent,"p","已存在旧卡时填入其目录，只检查文件名以避免重复。暂不自动迁移旧卡。","mla-muted");
 async function act(fn,operation="favorites_preview"){if(state.busy)return;state.busy=true;state.operation=operation;redraw();try{await fn();}catch(error){draft.feedback=error.message;}finally{state.busy=false;state.operation="";redraw();}}
 u.button(parent,"选择收藏清单",()=>act(async()=>{const picked=await plugin.Host.pickItems();if(!picked.length)return;if(picked.length!==1||picked[0].isFolder||!picked[0].path.toLowerCase().endsWith(".tsv"))throw Error("请选择一份 TSV 文件。");draft.path=picked[0].path;invalidate();},"pick"),state.busy);
 u.button(parent,"预览收藏清单",()=>act(async()=>{draft.plan=await host.preview(draft.path.trim(),draft.account.trim(),draft.legacyFolder);draft.page=0;draft.feedback="";}),state.busy||!draft.path.trim()||!draft.account.trim());
 u.e(parent,"p","必需列：笔记ID、标题；兼容旧三列“序号、笔记ID、标题”。可选：配文、专辑、分类、链接。每次最多 1000 行、2 MiB。","mla-muted");
 if(draft.plan){const p=draft.plan;
  u.e(parent,"p",`预览 ${p.rows.length} 条不同收藏 · 清单内重复 ${p.duplicates} 条`);
  const page=Math.min(draft.page||0,Math.max(0,Math.ceil(p.rows.length/30)-1));
  for(const row of p.rows.slice(page*30,(page+1)*30)){const item=u.e(parent,"div",undefined,"mla-selection mlf-preview-row");u.e(item,"span",row.title);u.e(item,"small",`${row.action} · ${row.coverage==="title_only"?"仅标题":"已有配文"}`);const details=u.e(item,"details");u.e(details,"summary","查看文字和保存位置");u.e(details,"p",row.body||"只有标题，尚无配文。","mlc-wrap");u.e(details,"p",row.note_path,"mla-path");}
  if(p.rows.length>30){u.e(parent,"p",`第 ${page+1} / ${Math.ceil(p.rows.length/30)} 页 · 确认会导入全部 ${p.rows.length} 条`,"mla-muted");u.button(parent,"上一页",()=>{draft.page=page-1;redraw();},state.busy||page===0);u.button(parent,"下一页",()=>{draft.page=page+1;redraw();},state.busy||(page+1)*30>=p.rows.length);}
  for(const error of p.errors)u.e(parent,"p",error,"mlf-error");
  if(p.legacy?.matches.length){u.e(parent,"p","检测到历史卡片，本版暂不覆盖或重复建卡：","mlf-error");for(const m of p.legacy.matches.slice(0,10))for(const path of m.paths)u.e(parent,"p",path,"mla-path");}
  u.button(parent,"确认导入收藏",()=>act(async()=>{const result=await host.confirm(draft.path.trim(),draft.account.trim(),p,draft.legacyFolder);draft.plan=null;draft.feedback=(result.cancelled?"已停止本次导入。":"已处理本次清单。")+`已排队 ${result.queued||0} 条，待补正文 ${result.awaitingBody||0} 条。`+result.failures.map(x=>x.title+"："+x.message).join("；");plugin.config.favoriteImportAccount=plugin.config.favoriteAccount=draft.account.trim();await plugin.saveData(plugin.config);plugin.favoriteListUI={account:draft.account.trim(),cards:null};plugin.collectionPrefs.filter="pending";plugin.saveCollectionPrefs?.();await plugin.openCollection();plugin.notifyCollection();},"favorites_write"),state.busy||!p.token||!!p.errors.length||!!p.legacy?.matches.length);
 }
 if(draft.feedback){const message=u.e(parent,"p",draft.feedback,"mla-muted");message.setAttribute("role","status");}
}
function renderList(parent,plugin,redraw){
 const u=ui(parent),state=plugin.favoriteListUI||(plugin.favoriteListUI={account:"本人",cards:null}),host=plugin.Host.favorites;

 const reload=async()=>{if(state.busy)return;state.busy=true;state.error="";const account=(state.draftAccount??state.account).trim();redraw();try{if(!account)throw Error("请填写账号备注。");const cards=await host.list(account);state.account=account;state.cards=cards;state.page=0;plugin.config.favoriteAccount=account;await plugin.saveData(plugin.config);}catch(e){state.error=e.message;state.cards=[];}finally{state.busy=false;redraw();}};
 u.field(parent,"切换账号备注",state.draftAccount??state.account,v=>{state.draftAccount=v;},state.busy);
 u.button(parent,"查看此账号收藏",reload,state.busy);

 if(state.busy)u.e(parent,"p",host.busy?"正在保存来源卡…":"正在读取本地收藏…");
 if(state.busy&&state.writing)u.button(parent,"停止后续写卡",()=>host.cancel());
 if(state.error)u.e(parent,"p",state.error,"mlf-error");
 if(state.feedback){const m=u.e(parent,"p",state.feedback,"mla-muted");m.setAttribute("role","status");}
 if(!state.cards){if(!state.busy)u.e(parent,"p","输入此前使用的账号备注，查看已保存的收藏。","mla-muted");return;}
 const cards=state.cards;
 const filter=u.e(parent,"label",undefined,"mla-field");u.e(filter,"span","文字范围");const select=u.e(filter,"select");select.setAttribute("aria-label","文字范围");
 for(const [value,label]of [["all","全部"],["title","仅标题"],["body","已有配文"],["pending","待写入"]]){const o=u.e(select,"option",label);o.value=value;}select.value=state.coverage||"all";select.addEventListener("change",()=>{state.coverage=select.value;state.page=0;redraw();});
 u.e(parent,"p",`当前账号备注：${state.account} · ${cards.length} 张来源卡 · ${cards.filter(c=>!c.body).length} 张仅标题 · ${cards.filter(c=>c.pending&&!c.withdrawn).length} 张待写入`,"mlc-muted");
 u.field(parent,"搜索标题、专辑或分类",state.query,v=>{state.query=v;state.page=0;redraw();},state.busy);
 if(cards.some(c=>c.pending&&!c.withdrawn))u.button(parent,"继续写入待完成的卡片",async()=>{state.busy=true;state.writing=true;redraw();try{const r=await host.retry(state.account);state.error=(r.cancelled?"已停止，剩余卡片可稍后继续。":"")+r.failures.map(x=>x.title+"："+x.message).join("；");if(!state.account)throw Error("请填写账号备注。");state.cards=await host.list(state.account);plugin.config.favoriteAccount=state.account;await plugin.saveData(plugin.config);}catch(e){state.error=e.message;}finally{state.busy=false;state.writing=false;redraw();}},state.busy);
 const visible=cards.filter(c=>(!state.coverage||state.coverage==="all"||state.coverage==="title"&&!c.body||state.coverage==="body"&&!!c.body||state.coverage==="pending"&&c.pending&&!c.withdrawn)&&(!state.query||(c.title+" "+c.albums.join(" ")+" "+c.category).includes(state.query)));
 const page=Math.min(state.page||0,Math.max(0,Math.ceil(visible.length/50)-1));
 if(visible.length>50){u.e(parent,"p",`第 ${page+1} / ${Math.ceil(visible.length/50)} 页 · ${visible.length} 条匹配`,"mlc-muted");u.button(parent,"上一页",()=>{state.page=page-1;redraw();},page===0);u.button(parent,"下一页",()=>{state.page=page+1;redraw();},(page+1)*50>=visible.length);}
 for(const card of visible.slice(page*50,(page+1)*50)){
  const row=u.e(parent,"article",undefined,"mlc-favorite");const title=u.e(row,"h3");const link=u.e(title,"a",card.title);link.href=card.url;link.addEventListener("click",event=>{event.preventDefault();void host.original(card).catch(e=>{state.error=e.message;redraw();});});u.e(row,"p",`${card.withdrawn?"检索已撤销 · 停止写卡":card.pending?"待写入":"已保存"} · ${card.body?"已有配文":"仅标题"} · ${card.category||"待分类"}`,"mlc-muted");
  if(card.albums.length)u.e(row,"p",card.albums.join("、"),"mlc-muted");
  const action=fn=>async()=>{try{await fn();}catch(e){state.error=e.message;redraw();}};
  u.button(row,"打开原链接",action(()=>host.original(card)));u.button(row,"打开本地卡片",action(()=>host.open(card)));
  if(!card.withdrawn&&!card.pending)u.button(row,"加入收集仓库",async()=>{
   if(state.busy)return;state.busy=true;state.feedback=state.error="";redraw();
   try{const r=await host.receive([card],state.account);state.error=r.failures.map(x=>x.message).join("；");
    if(!state.error)state.feedback=r.awaitingBody?"已加入待整理，等待补充正文。":r.queued?"已加入整理队列。":"收集仓库中已有这条收藏。";
   }catch(e){state.error=e.message;}finally{state.busy=false;redraw();}
  },state.busy);
 }
}
module.exports={createFavoritesHost,mergeCard,managed,renderImport,renderList};
