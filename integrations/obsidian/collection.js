"use strict";
// 中栏是下载式整理队列；阅读和编辑交给 Obsidian 原生笔记。
function mount(container,plugin,setIcon){
 const doc=container.ownerDocument,prefs=plugin.collectionPrefs,selected=plugin.collectionSelection,Q=plugin.CollectionQueue;
 const ui=plugin.collectionUI||(plugin.collectionUI={query:"",scroll:{}});
 let disposed=false,query=ui.query,feedback="",confirmAll=false,actionBusy=false,adding=null,addingHolder=null,viewOpen=false;
 const expanded=new Set(ui.relink?[ui.relink.id]:[]),deleting=new Set(),root=doc.createElement("div");root.className="mlc";container.replaceChildren(root);
 function el(p,t,c,text){const n=doc.createElement(t);if(c)n.className=c;if(text!==undefined)n.textContent=text;p.append(n);return n;}
 function button(p,label,icon,fn,disabled=false){const b=el(p,"button","mlc-button");b.type="button";b.disabled=disabled;b.dataset.focus=label+"-"+(p.closest("[data-id]")?.dataset.id||"global");if(icon){const i=el(b,"span","mlc-icon");i.setAttribute("aria-hidden","true");setIcon(i,icon);}el(b,"span","",label);b.addEventListener("click",()=>Promise.resolve().then(fn).catch(e=>{feedback=e.message;render();}));return b;}
 const save=()=>plugin.saveCollectionPrefs();
 const type=x=>x.input.favorite?"平台收藏":x.input.is_folder?"文件夹":x.input.kind==="url"?"网页":x.input.kind==="paste"?"文字":(x.input.name.match(/\.([^.]+)$/)?.[1]||"资料").toUpperCase();
 const source=x=>({file:"电脑资料",url:"网页链接",paste:"粘贴文字",favorite:"平台收藏"})[x.input.kind]||"资料";
 const assigned=x=>x.input.category_override||(x.input.category!=="待整理"?x.input.category:"")||"";
 function suggestion(entry){
  const payload=Q.latest(entry.id)?.payload;
  if(payload?.input?.favorite?.card_version!==entry.input.favorite?.card_version)return "";
  return payload?.outputs?.[0]?.suggested_category||"";
 }
 const awaitingBody=x=>!!x.input.favorite&&!x.input.favorite.has_body;
 function group(x){
  if(prefs.group==="type")return type(x);
  if(prefs.group==="source")return source(x);
  if(prefs.group==="category")return x.input.favorite?(assigned(x)||suggestion(x)||"待分类"):(x.input.category||"待分类");
  return prefs.filter==="pending"&&x.input.favorite?"平台收藏":"";
 }
 const category=x=>["completed","legacy_completed"].includes(Q.state(x))?"organized":Q.state(x)==="failed"?"failed":"pending";
 const active=()=>Q.tasks.filter(x=>!["completed","failed","stopped"].includes(x.state));
 async function act(fn){actionBusy=true;render();try{await fn();}finally{actionBusy=false;render();}}
 function choose(p,label,values,key){const l=el(p,"label","mlc-control");el(l,"span","",label);const s=el(l,"select");s.dataset.focus=key;for(const[v,t]of values){const o=el(s,"option","",t);o.value=v;}s.value=prefs[key];s.addEventListener("change",()=>{prefs[key]=s.value;save();render();});}
 function size(value){prefs.size=Math.min(240,Math.max(120,value));root.style.setProperty("--mlc-item-size",prefs.size+"px");save();}
 root.addEventListener("wheel",event=>{if(!event.ctrlKey||prefs.layout!=="grid")return;event.preventDefault();size(prefs.size+(event.deltaY<0?12:-12));const slider=root.querySelector('input[type="range"]');if(slider)slider.value=prefs.size;},{passive:false});
 function entries(){return plugin.collectionEntries.filter(x=>category(x)===prefs.filter&&(!query||(x.input.name+" "+x.input.path+(x.input.favorite?" 小红书 平台收藏 "+assigned(x)+" "+suggestion(x):"")).toLocaleLowerCase().includes(query.toLocaleLowerCase()))).sort((a,b)=>prefs.sort==="name"?a.input.name.localeCompare(b.input.name,"zh-CN"):prefs.sort==="type"?type(a).localeCompare(type(b)):b.created_at.localeCompare(a.created_at));}
 async function startAll(){await Q.all("resume");}
 function render(){if(disposed)return;if(plugin.collectionAdding&&addingHolder&&root.contains(addingHolder)){for(const b of root.querySelectorAll('.mlc-header button,.mlc-add .mlr-heading button'))b.disabled=!!plugin.prototypeState.busy;return;}const previous=root.querySelector(".mlc-content");if(previous)ui.scroll[previous.dataset.page]=previous.scrollTop;const scroll=ui.scroll[prefs.filter]||0,activeElement=root.contains(doc.activeElement)?doc.activeElement:null,focused=activeElement?{key:activeElement.dataset.focus,start:activeElement.selectionStart,end:activeElement.selectionEnd}:null;root.replaceChildren();root.style.setProperty("--mlc-item-size",prefs.size+"px");
  const all=plugin.collectionEntries,visible=entries();
  const header=el(root,"header","mlc-header"),heading=el(header,"div");el(heading,"h1","","MensLink");el(heading,"p","mlc-muted","收集资料，整理成笔记，再从笔记中提炼。");button(header,"添加资料","plus",()=>plugin.beginCollect(),!!plugin.prototypeState.busy).classList.add("mod-cta");
  if(plugin.collectionAdding){const content=el(root,"main","mlc-content mlc-add");content.dataset.page="add";const heading=el(content,"div","mlr-heading");el(heading,"h2","","添加资料");button(heading,"返回列表","arrow-left",()=>{plugin.collectionAdding=false;render();},!!plugin.prototypeState.busy);if(!adding){addingHolder=doc.createElement("div");content.append(addingHolder);adding=plugin.Prototype.mount(addingHolder,{state:plugin.prototypeState,host:plugin.Host,plugin,embedded:true,onCollected:()=>{plugin.collectionAdding=false;prefs.filter="pending";save();render();}});}else content.append(addingHolder);return;}
  if(adding){adding.dispose();adding=null;addingHolder=null;}
  const layers=el(root,"nav","mlc-filters");layers.setAttribute("aria-label","工作层面");
  for(const[v,t]of[["input","外部输入"],["refinement","提炼与记忆"],...(plugin.Knowledge?[["knowledge","本地知识"]]:[])]){const b=button(layers,t,null,()=>{prefs.filter=v==="input"?"pending":v;selected.clear();save();render();});b.setAttribute("aria-pressed",String(v==="input"?!["knowledge","refinement"].includes(prefs.filter):prefs.filter===v));}
  if(prefs.filter==="knowledge"){const content=el(root,"main","mlc-content mlk");content.dataset.page="knowledge";plugin.Knowledge.render(content,plugin,render);content.scrollTop=scroll;restoreFocus(focused);return;}
  if(prefs.filter!=="refinement"){const tabs=el(root,"nav","mlc-filters");tabs.setAttribute("aria-label","整理进度");for(const[v,t]of[["pending","待整理"],["organized","已整理"],["failed","整理失败"],["search","搜索正文"]]){const count=all.filter(x=>category(x)===v).length;const b=button(tabs,t+(v==="search"?"":" "+count),null,()=>{prefs.filter=v;selected.clear();save();render();});b.setAttribute("aria-pressed",String(prefs.filter===v));}}
  if(prefs.filter==="search"){const content=el(root,"main","mlc-content");content.dataset.page="search";renderSearch(content);restoreFocus(focused);return;}
  if(prefs.filter==="refinement"){const content=el(root,"main","mlc-content");content.dataset.page=prefs.filter;plugin.RefinementUI.render(content,plugin);content.scrollTop=scroll;restoreFocus(focused);return;}
  if(prefs.filter==="pending"){const queueBar=el(root,"div","mlc-queue-controls"),n=active().length;
  button(queueBar,"全部继续"+(n?" ("+n+")":""),"play",()=>act(startAll),actionBusy||!n&&!Q.paused);
  button(queueBar,"全部暂停"+(n?" ("+n+")":""),"pause",()=>act(()=>Q.all("pause")),actionBusy||Q.paused);
  button(queueBar,"全部停止"+(n?" ("+n+")":""),"square",()=>{confirmAll=true;render();},actionBusy||!n);
  el(queueBar,"span","mlc-queue-status",Q.paused?"队列已暂停 · 新加入的资料也会等待":"作用于收集队列 · 旧记录需选择后开始");
  if(confirmAll){const c=el(root,"div","mlc-confirm");el(c,"span","",`停止整个队列的 ${n} 个任务？已有笔记保留，再整理会创建新次任务。`);button(c,"确认全部停止",null,()=>act(async()=>{await Q.all("stop");confirmAll=false;}),actionBusy);button(c,"返回",null,()=>{confirmAll=false;render();});}
  }
  const controls=el(root,"div","mlc-controls"),search=el(controls,"input","mlc-search");search.type="search";search.placeholder="搜索当前列表";search.setAttribute("aria-label","搜索当前列表");search.dataset.focus="search";search.value=query;search.addEventListener("input",()=>{query=search.value;ui.query=query;selected.clear();render();});
  const menu=el(controls,"details","mlc-view-menu");menu.open=viewOpen;el(menu,"summary","","视图");menu.addEventListener("toggle",()=>viewOpen=menu.open);const options=el(menu,"div","mlc-view-options");
  button(options,"在中栏添加资料","plus",()=>plugin.beginCollect("center"),!!plugin.prototypeState.busy);
  choose(options,"排序",[["time","最近收集"],["name","名称"],["type","类型"]],"sort");choose(options,"分组",[["none","不分组"],["type","按类型"],["source","按来源"],...(all.some(x=>x.input.favorite)?[["category","按分类"]]:[])],"group");
  const views=el(options,"div","mlc-views");for(const[v,t,i]of[["list","列表","list"],["grid","图标","layout-grid"]]){const b=button(views,t,i,()=>{prefs.layout=v;save();render();});b.setAttribute("aria-pressed",String(prefs.layout===v));}
  if(prefs.layout==="grid"){const l=el(options,"label","mlc-control");el(l,"span","","大小");const s=el(l,"input");s.type="range";s.min=120;s.max=240;s.value=prefs.size;s.setAttribute("aria-label","图标大小，也可 Ctrl 加滚轮");s.addEventListener("input",()=>size(+s.value));}
  const selection=el(root,"div","mlc-selection"),label=el(selection,"label","mlc-check"),check=el(label,"input");check.type="checkbox";check.disabled=actionBusy||!visible.length;check.checked=visible.length>0&&visible.every(x=>selected.has(x.id));check.indeterminate=!check.checked&&visible.some(x=>selected.has(x.id));check.setAttribute("aria-label","全选当前列表，最多100项");el(label,"span","",selected.size?`已选 ${selected.size} 项`:`${visible.length} 项`);check.addEventListener("change",()=>{selected.clear();if(check.checked)visible.slice(0,100).forEach(x=>selected.add(x.id));render();});
  const chosen=all.filter(x=>selected.has(x.id));
  if(chosen.length&&prefs.filter==="pending"){
   const resumable=chosen.filter(x=>!awaitingBody(x)&&["paused","legacy_pending","stopped"].includes(Q.state(x))),pausable=chosen.filter(x=>["queued","running"].includes(Q.state(x)));
   button(selection,"开始所选","play",()=>act(async()=>{for(const x of resumable){const t=Q.latest(x.id);if(t?.state==="paused")await Q.control(t.id,"resume");else await Q.start([x]);}}),actionBusy||!resumable.length||Q.paused);
   button(selection,"暂停所选","pause",()=>act(async()=>{for(const x of pausable)await Q.control(Q.latest(x.id).id,"pause");}),actionBusy||!pausable.length);
  }
  if(chosen.length&&prefs.filter==="failed")button(selection,"重试所选","rotate-ccw",()=>act(()=>Q.start(chosen)),actionBusy||chosen.some(x=>!Q.canRetry(Q.latest(x.id))));
  if(chosen.some(x=>x.input.favorite)&&prefs.filter==="organized"){
   button(selection,"整理收藏分类","tags",()=>{for(const x of chosen.filter(x=>x.input.favorite))expanded.add(x.id);render();});
  }
  if(chosen.some(x=>!x.input.favorite)&&prefs.filter==="organized")for(const[action,label]of[["classify","分类"],["summary","汇总"],["experience","提炼经验"]])button(selection,label,null,()=>plugin.beginRefinement(action),actionBusy);
  const content=el(root,"main","mlc-content");
  content.dataset.page=prefs.filter;
  if(plugin.collectionError||plugin.collectionQueueError){const n=el(content,"div","mlc-confirm");n.setAttribute("role","alert");el(n,"span","",plugin.collectionQueueError||plugin.collectionError);button(n,"重新读取",null,async()=>{await plugin.refreshCollection();});}
  const groups=new Map();for(const x of visible){const g=group(x);if(!groups.has(g))groups.set(g,[]);groups.get(g).push(x);}for(const[g,items]of groups){if(g)el(content,"h2","mlc-group",g+" · "+items.length);const list=el(content,"div","mlc-items is-"+prefs.layout);for(const x of items)row(list,x);}
  if(!visible.length){const empty=el(content,"div","mlc-empty");el(empty,"h2","",plugin.collectionLoading?"正在读取…":query?"没有符合条件的项目":prefs.filter==="pending"?"没有待整理任务":prefs.filter==="failed"?"没有整理失败的任务":"整理好的笔记会出现在这里");el(empty,"p","mlc-muted",prefs.filter==="pending"?"点击上方“添加资料”，加入后自动排队。":prefs.filter==="failed"?"遇到问题时，这里显示失败原因和处理方法。":"整理完成后，点击“打开笔记”用 Obsidian 阅读正文。");}
  const footer=el(root,"footer","mlc-footer");footer.setAttribute("role","status");footer.textContent=feedback||plugin.collectionFeedback||(visible.some(x=>x.input.favorite)?"收藏文章保存在 MensLink/收藏，展开条目可调整分类。":"正文：MensLink/收集/已整理 · 任务说明：待整理／整理失败 · 原件保留原位");
  content.scrollTop=scroll;restoreFocus(focused);
 }
 function restoreFocus(focused){if(focused?.key){const next=[...root.querySelectorAll("[data-focus]")].find(x=>x.dataset.focus===focused.key);next?.focus({preventScroll:true});if(typeof focused.start==="number")next?.setSelectionRange?.(focused.start,focused.end);}}
 function row(parent,x){const job=Q.latest(x.id),s=Q.state(x),p=job?.payload,r=el(parent,"article","mlc-item"+(selected.has(x.id)?" is-selected":""));r.dataset.id=x.id;
  const line=el(r,"div","mlc-task-line"),label=el(line,"label","mlc-item-select"),c=el(label,"input");c.type="checkbox";c.checked=selected.has(x.id);c.disabled=actionBusy;c.setAttribute("aria-label","选择 "+x.input.name);c.addEventListener("change",()=>{if(c.checked&&selected.size>=100)feedback="每批最多选择100项。";else if(c.checked)selected.add(x.id);else selected.delete(x.id);render();});
  const i=el(label,"span","mlc-file-icon");setIcon(i,x.input.favorite?"bookmark":x.input.is_folder?"folder":x.input.kind==="url"?"link":"file-text");
  const text=el(line,"div","mlc-item-text"),title=button(text,x.input.name,null,()=>{expanded.has(x.id)?expanded.delete(x.id):expanded.add(x.id);render();});title.classList.add("mlc-title-button");title.title=x.input.name;title.setAttribute("aria-expanded",String(expanded.has(x.id)));const favorite=x.input.favorite;
  const sourceLine=favorite?["小红书",favorite.has_body?"有配文":"仅标题",assigned(x)|| (suggestion(x)?"自动分类："+suggestion(x):"待分类")].join(" · "):x.input.path;
  el(text,"small","mlc-path",sourceLine).title=x.input.path;
  const status=awaitingBody(x)?"等待补正文":Q.request(job?.id)==="stopped"?"正在停止，等待当前写入结束":Q.request(job?.id)==="paused"?"正在暂停，等待安全检查点":Q.states[s]||(s==="legacy_completed"?"旧记录 · 内容待核验":"尚未开始");
  el(text,"span","mlc-state",status+(p?.manifest?` · ${p.cursor}/${p.manifest.length} 份`:""));
  if(p&&["running","paused","queued"].includes(s)){const progress=el(text,"progress");progress.max=Math.max(1,p.manifest?.length||1);if(p.manifest)progress.value=p.cursor;progress.setAttribute("aria-label",x.input.name+"整理进度");}
  if(s==="failed")el(text,"p","mlc-failure-summary",p.failures[0]?.reason||"处理未完成");
  const actions=el(line,"div","mlc-row-actions");
  if(s==="completed"&&!favorite)button(actions,"检查原件更新","refresh-cw",()=>act(()=>Q.start([x])),actionBusy);
  if(s==="legacy_completed")button(actions,"重新核验并索引","search",()=>act(()=>Q.start([x])),actionBusy);
  if(!awaitingBody(x)&&(s==="legacy_pending"||s==="stopped"))button(actions,s==="stopped"?"重新整理":"开始整理","play",()=>act(()=>Q.start([x])),actionBusy);
  if(["queued","running"].includes(s))button(actions,"暂停","pause",()=>act(()=>Q.control(job.id,"pause")),actionBusy);
  if(s==="paused")button(actions,"继续","play",()=>act(()=>Q.control(job.id,"resume")),actionBusy||Q.paused);
  if(s==="failed")button(actions,Q.canRetry(job)?"重试":"查看原因",Q.canRetry(job)?"rotate-ccw":"info",()=>Q.canRetry(job)?act(()=>Q.start([x])):(expanded.add(x.id),render()),actionBusy);
  const outputs=p?.outputs?.map(v=>v.path)||x.note_paths||[];
  if(outputs.length)button(actions,s==="failed"||s==="stopped"?"已有成果":"打开笔记","file-text",()=>Q.open(outputs[0]));
  if(awaitingBody(x))button(actions,"补正文","refresh-cw",async()=>{
   plugin.prototypeState.source="平台收藏";
   if(plugin.prototypeState.favorites)Object.assign(plugin.prototypeState.favorites,{platform:"xiaohongshu",view:""});
   await plugin.beginCollect();
  });
  if(!expanded.has(x.id))return;
  const detail=el(r,"section","mlc-task-detail");detail.setAttribute("aria-label",x.input.name+"任务详情");
  if(p){const stage=s==="failed"?(outputs.length?"整理失败；已生成的正文保留":"整理失败；未生成正文"):p.stage;el(detail,"p","",`阶段：${stage} · 第 ${p.attempt} 次尝试`);el(detail,"p","mlc-muted","加入时间："+new Date(p.created_at).toLocaleString());}
  else if(favorite)el(detail,"p","mlc-muted",awaitingBody(x)?"再次同步或更新原清单后，这条收藏会在取得配文时进入整理。":"正文已接收，可开始整理。");
  else el(detail,"p","mlc-muted",s==="legacy_completed"?"升级前的历史成果保留，未按本轮正文合同重新核验。":"旧待整理记录保留。点击开始后才读取来源。");
  if(favorite){
   button(detail,"打开小红书原文","external-link",()=>plugin.Host.favorites.original({id:favorite.id,url:x.input.path}));
   if(!job||["completed","failed","stopped"].includes(s))favoriteCategory(detail,x);
  }
  for(const f of p?.failures||[]){const d=el(detail,"div","mlc-failure");el(d,"strong","",f.reason);el(d,"p","mlc-wrap","来源："+f.path);el(d,"p","mlc-muted",`${f.stage} · ${new Date(f.at).toLocaleString()}`);el(d,"p","",f.next);el(d,"p","mlc-muted",f.retry==="none"?"当前不能重试，请先转换资料或等待相应能力接入。":f.retry==="conditional"?"处理上述问题后，可以重试；会建立新次任务。":p.attempt>=3?"已达到有限重试上限，请人工排查。":"可有限重试，最多3次；会建立新次任务。");const log=el(d,"details");el(log,"summary","","诊断信息");el(log,"pre","mlc-log",f.detail);}
  for(const relative of outputs)button(detail,relative.replace("MensLink/收集/已整理/",""),"file-text",()=>Q.open(relative)).classList.add("mlc-output");
  if(p?.projection_warning)el(detail,"p","mlc-muted",p.projection_warning);
  const more=el(detail,"div","mlc-row-actions");if(job&&!['completed','failed','stopped'].includes(s))button(more,"停止任务","square",()=>act(()=>Q.control(job.id,"stop")),actionBusy);if(["file","url"].includes(x.input.kind))button(more,"打开原件","external-link",()=>plugin.Host.openSource(x));
  if(x.input.kind==="file"&&!x.input.is_folder)button(more,"重新关联原件","folder-search",()=>{ui.relink={id:x.id,path:"",plan:null,error:""};render();},actionBusy||!!job&&!['completed','failed','stopped'].includes(s));
  if(ui.relink?.id===x.id)renderRelink(detail,x);
  if(["completed","failed","stopped","legacy_completed"].includes(s))button(more,"删除任务记录","trash-2",()=>{deleting.add(x.id);render();},actionBusy);
  if(deleting.has(x.id)){const confirm=el(detail,"div","mlc-confirm");el(confirm,"span","","只删除任务记录，原件和笔记保留。确定删除？");button(confirm,"确认删除",null,()=>act(async()=>{await Q.forget(x);deleting.delete(x.id);selected.delete(x.id);}),actionBusy);button(confirm,"保留记录",null,()=>{deleting.delete(x.id);render();});}
 }
 function favoriteCategory(parent,entry){
  const box=el(parent,"div","mlc-favorite-category"),key=entry.id;
  const draft=ui.categoryEdits||(ui.categoryEdits={});
  const suggested=suggestion(entry),saved=assigned(entry);
  const label=el(box,"label","mlc-control");el(label,"span","","分类");
  const input=el(label,"input");input.type="text";input.maxLength=60;input.placeholder="填写分类";
  input.dataset.focus="favorite-category-"+key;
  input.value=draft[key]??(saved||suggested);
  const confirm=button(box,saved?"保存分类":"确认分类",null,()=>act(async()=>{
   const value=input.value.trim();
   const snapshot=await plugin.Host.collection({operation:"favorite-category",id:key,expected_revision:entry.revision,category:value});
   delete draft[key];plugin.setCollection(snapshot);feedback="已归入「"+value+"」。";
  }),actionBusy||!input.value.trim()||input.value.trim()===saved);
  input.addEventListener("input",()=>{draft[key]=input.value;confirm.disabled=actionBusy||!input.value.trim()||input.value.trim()===saved;});
 }
 function renderRelink(parent,entry){
  const draft=ui.relink,box=el(parent,"section","mlc-review");box.setAttribute("aria-label","重新关联原件");
  el(box,"h3","","原件移动到哪里了？");
  el(box,"p","mlc-muted","仅核对你指定的这一个 MD/TXT 文件。旧位置须已不存在，内容须与上次入库原件逐字一致；不扫描磁盘、不合并副本。");
  el(box,"p","mlc-wrap","原位置："+entry.input.path);
  const field=el(box,"label","mlf-field");el(field,"span","","新的文件位置");const input=el(field,"input");input.type="text";input.value=draft.path;input.disabled=actionBusy;input.dataset.focus="relink-path-"+entry.id;
  input.addEventListener("input",()=>{draft.path=input.value;draft.plan=null;draft.error="";render();});
  async function run(fn){await act(async()=>{draft.error="";try{await fn();}catch(e){draft.plan=null;draft.error=e.message;}});}
  button(box,"浏览新位置","folder-open",()=>run(async()=>{const picked=await plugin.Host.pickItems();if(!picked.length)return;if(picked.length!==1||picked[0].isFolder)throw Error("请只选择一个 MD/TXT 文件。");draft.path=picked[0].path;draft.plan=null;}),actionBusy);
  button(box,actionBusy?"正在核对…":"核对新文件",null,()=>run(async()=>{draft.plan=await plugin.Host.previewRelink(entry,draft.path.trim());}),actionBusy||!draft.path.trim());
  if(draft.error){const error=el(box,"p","mlf-error",draft.error);error.setAttribute("role","alert");}
  if(draft.plan){const plan=draft.plan;el(box,"p","","新文件与已入库原件逐字一致。确认后只更新位置，来源身份、现有笔记和历史引用保留；不会自动整理或开放给 Agent。");el(box,"p","mlc-wrap","新位置："+plan.new_path);
   button(box,"确认关联",null,()=>run(async()=>{await plugin.Host.confirmRelink(plan);ui.relink=null;feedback="原件位置已更新，来源和旧引用保留。需要收录新变化时，再点击“检查原件更新”。";}),actionBusy);
  }
  button(box,"取消关联",null,()=>{ui.relink=null;render();},actionBusy);
 }
 // 只折叠本产品生成的完整头部；正文、Unicode位置和复制的固定证据保持原样。
 function readableExcerpt(hit){
  const raw=hit.excerpt||"";
  if(hit.locator?.start_char!==0)return raw;
  return raw.replace(/^---\r?\nmenslink_kind: collected_text\r?\nsource_origin: [^\r\n]*\r?\n(?:source_raw_sha256: [0-9a-f]{64}\r?\n)?agent_allowed: false\r?\n---(?:\r?\n|$)/,"").trimStart();
 }
 function renderSearch(parent){
  const coverage=hit=>hit.coverage==="title_only"?"仅标题 · 未取得正文":({
   imported_native_text:"导入配文 · 未核验图片或视频",
   browser_visible_text:"浏览器可见配文 · 未核验图片或视频"
  }[hit.text_kind]);
  const state=ui.catalog||(ui.catalog={query:"",hits:[],hit:null,error:"",busy:false});
  el(parent,"h2","","搜索已入库正文");el(parent,"p","mlc-muted","本地字面检索，不调用 AI。搜索当前版本；固定引用保留原版本，撤销后不可取回。历史收集记录不会自动扫描，需显式重新核验并索引。");
  const form=el(parent,"form","mlc-controls"),input=el(form,"input","mlc-search");input.type="search";input.value=state.query;input.placeholder="输入正文关键词，或粘贴 menslink: 固定引用";input.setAttribute("aria-label","搜索已入库正文");input.dataset.focus="catalog-query";
  async function run(fn){if(state.busy)return;state.busy=true;state.error="";render();try{await fn();}catch(e){state.error=e.message;}finally{state.busy=false;render();}}
  const search=()=>run(async()=>{const reference=state.query.trim().match(/^menslink:([0-9a-f-]{36})\/([0-9a-f-]{36})\/([0-9a-f-]{36})#chars=(\d+)-(\d+)$/i);
   if(reference){const fetched=await plugin.Host.catalog({operation:"fetch",source_id:reference[1],revision_id:reference[2],chunk_id:reference[3],start_char:Number(reference[4]),end_char:Number(reference[5])});if(fetched.error)throw Error(fetched.error);state.hit=fetched.hit;state.hits=[];state.searched=false;return;}
   const result=await plugin.Host.catalog({operation:"search",query:state.query});if(result.error)throw Error(result.error);state.hits=result.hits;state.hit=null;state.searched=true;state.truncated=result.truncated;});
  button(form,state.busy?"正在检索…":"搜索",null,search,state.busy||!state.query.trim());form.addEventListener("submit",ev=>{ev.preventDefault();if(state.query.trim())void search();});
  // Input typing does not rebuild the form or lose cursor focus.
  input.addEventListener("input",()=>{state.query=input.value;const b=form.querySelector("button");if(b)b.disabled=state.busy||!state.query.trim();});
  if(state.error){const n=el(parent,"p","mlf-error",state.error);n.setAttribute("role","alert");}
  if(state.searched&&!state.hits.length)el(parent,"p","mlc-muted","没有匹配的已入库正文。可换短词；“已整理”旧记录未必已加入检索库。");
  if(state.truncated)el(parent,"p","mlc-muted","结果已截断，请缩小关键词范围。");
  for(const hit of state.hits){const row=el(parent,"article","mlr-memory");el(row,"h3","",hit.title);if(coverage(hit))el(row,"p","mlc-muted",coverage(hit));el(row,"div","mlc-excerpt",readableExcerpt(hit)||"本片段只有收集属性，展开完整证据查看。");button(row,"查看固定版本证据",null,()=>run(async()=>{const r=await plugin.Host.catalog({operation:"fetch",source_id:hit.source_id,revision_id:hit.revision_id,chunk_id:hit.chunk_id,start_char:hit.locator?.start_char,end_char:hit.locator?.end_char});if(r.error)throw Error(r.error);state.hit=r.hit;}),state.busy);}
  if(state.hit){const hit=state.hit,box=el(parent,"section","mlr-preflight");el(box,"h3","",hit.is_current?"当前版本证据":"历史版本证据 · 内容未替换");el(box,"p","mlc-muted",hit.title);if(coverage(hit))el(box,"p","mlc-muted",coverage(hit));const readable=readableExcerpt(hit);el(box,"div","mlc-excerpt",readable||"本片段只有收集属性。");
   const original=el(box,"details","mlc-evidence");el(original,"summary","","完整原文与版本信息");el(original,"p","mlc-muted","第 "+hit.locator.line_start+"–"+hit.locator.line_end+" 行 · 字符 "+hit.locator.start_char+"–"+hit.locator.end_char);el(original,"pre","mlc-log",hit.excerpt);el(original,"p","mlc-wrap",hit.citation);
   if(readable!==hit.excerpt)el(box,"p","mlc-muted","收集属性已折叠；复制固定引用仍包含完整原文片段。");
   button(box,"重新核对引用",null,()=>run(async()=>{const r=await plugin.Host.catalog({operation:"fetch",source_id:hit.source_id,revision_id:hit.revision_id,chunk_id:hit.chunk_id,start_char:hit.locator?.start_char,end_char:hit.locator?.end_char});if(r.error){state.hit=null;throw Error(r.error);}state.hit=r.hit;}),state.busy);
   button(box,"撤销此来源的检索",null,()=>{state.withdrawId=hit.source_id;render();},state.busy);
   if(state.withdrawId===hit.source_id){el(box,"p","mlc-muted","撤销后，本地搜索和旧引用都不能返回此来源，依赖它的记忆将失效；原件和笔记保留。当前不能自动恢复发布。");button(box,"确认撤销检索",null,()=>run(async()=>{await plugin.Host.catalog({operation:"withdraw",source_id:hit.source_id});state.hit=null;state.hits=state.hits.filter(x=>x.source_id!==hit.source_id);state.withdrawId=null;
    if(plugin.knowledgeState){const k=plugin.knowledgeState;k.result=k.detail=k.data=k.plan=null;k.visible=null;k.data=await plugin.Host.knowledge({action:"list",compact:true});}
    await plugin.Refinement.refreshMemories?.();}),state.busy);button(box,"保留检索",null,()=>{state.withdrawId=null;render();});}
   button(box,"复制固定引用",null,()=>run(async()=>{const r=await plugin.Host.catalog({operation:"fetch",source_id:hit.source_id,revision_id:hit.revision_id,chunk_id:hit.chunk_id,start_char:hit.locator?.start_char,end_char:hit.locator?.end_char});if(r.error){state.hit=null;throw Error(r.error);}await navigator.clipboard.writeText(r.hit.citation+"\n"+r.hit.excerpt);}),state.busy);
  }
 }
 const listener=()=>render();plugin.collectionListeners.add(listener);render();return{render,dispose(){disposed=true;adding?.dispose();plugin.collectionListeners.delete(listener);root.remove();}};
}
module.exports={mount};
