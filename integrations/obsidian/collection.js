"use strict";
// 仓库管理和审阅共用中栏，正文用 Obsidian 原生阅读。
function mount(container,plugin,setIcon){
 const doc=container.ownerDocument,prefs=plugin.collectionPrefs,selected=plugin.collectionSelection;
 let disposed=false,query="",removeIds=null,feedback="";
 const root=doc.createElement("div");root.className="mlc";container.replaceChildren(root);
 function el(p,t,c,text){const n=doc.createElement(t);if(c)n.className=c;if(text!==undefined)n.textContent=text;p.append(n);return n;}
 function button(p,label,icon,fn,disabled=false){const b=el(p,"button","mlc-button");b.type="button";b.disabled=disabled;if(icon){const i=el(b,"span","mlc-icon");i.setAttribute("aria-hidden","true");setIcon(i,icon);}el(b,"span","",label);b.addEventListener("click",()=>Promise.resolve().then(fn).catch(e=>{feedback=e.message;render();}));return b;}
 const busy=()=>plugin.organizing||plugin.collectionLoading||plugin.collectionReview?.saving||plugin.prototypeState.busy||plugin.aiBusy||plugin.organizationReview?.saving;
 const type=x=>x.input.is_folder?"文件夹":x.input.kind==="url"?"网页":x.input.kind==="paste"?"文字":(x.input.name.match(/\.([^.]+)$/)?.[1]||"资料").toUpperCase();
 const source=x=>({file:"电脑资料",url:"网页链接",paste:"粘贴文字"})[x.input.kind]||"资料";
 const icon=x=>x.input.is_folder?"folder":x.input.kind==="url"?"link":"file-text";
 function clearSelection(){selected.clear();removeIds=null;plugin.updateStudio();}
 function save(){plugin.saveCollectionPrefs();}
 function choose(p,label,values,key){const l=el(p,"label","mlc-control");el(l,"span","",label);const s=el(l,"select");for(const[v,t]of values){const o=el(s,"option","",t);o.value=v;}s.value=prefs[key];s.addEventListener("change",()=>{prefs[key]=s.value;save();render();});}
 function size(value){prefs.size=Math.min(240,Math.max(120,value));root.style.setProperty("--mlc-item-size",prefs.size+"px");save();}
 root.addEventListener("wheel",event=>{if(!event.ctrlKey||prefs.layout!=="grid")return;event.preventDefault();size(prefs.size+(event.deltaY<0?12:-12));const s=root.querySelector('input[type="range"]');if(s)s.value=prefs.size;},{passive:false});
 function entries(){const organized=prefs.filter==="organized";return plugin.collectionEntries.filter(x=>(x.state==="organized")===organized&&(!query||(x.input.name+" "+x.input.path).toLocaleLowerCase().includes(query.toLocaleLowerCase()))).sort((a,b)=>prefs.sort==="name"?a.input.name.localeCompare(b.input.name,"zh-CN"):prefs.sort==="type"?type(a).localeCompare(type(b)):b.created_at.localeCompare(a.created_at));}
 function render(){if(disposed)return;const scroll=root.querySelector(".mlc-content")?.scrollTop||0;root.replaceChildren();root.style.setProperty("--mlc-item-size",prefs.size+"px");
  const all=plugin.collectionEntries,visible=entries();
  const header=el(root,"header","mlc-header"),heading=el(header,"div");el(heading,"h1","","收集仓库");el(heading,"p","mlc-muted","收集资料入库，或把已有笔记分类、汇总成报告。");button(header,"设置","settings",()=>plugin.openSettings());
  const bar=el(root,"div","mlc-toolbar");button(bar,"添加资料","plus",()=>plugin.beginCollect(),busy()).classList.add("mod-cta");button(bar,"刷新","refresh-cw",()=>plugin.refreshCollection(),busy());
  const search=el(bar,"input","mlc-search");search.type="search";search.placeholder="搜索当前列表";search.setAttribute("aria-label","搜索当前列表");search.value=query;search.addEventListener("input",()=>{const start=search.selectionStart;query=search.value;clearSelection();render();const next=root.querySelector('input[type="search"]');next.focus();next.setSelectionRange?.(start,start);});
  const tabs=el(root,"nav","mlc-filters");tabs.setAttribute("aria-label","整理进度");for(const[v,t]of[["pending","待整理"],["organized","已整理"],["refinement","提炼整理"]]){const count=v==="refinement"?plugin.Refinement.tasks.filter(x=>x.state==="review").length:all.filter(x=>(x.state==="organized")===(v==="organized")).length;const b=button(tabs,t+" "+count,null,()=>{prefs.filter=v;clearSelection();save();render();},!!plugin.collectionReview?.saving);b.setAttribute("aria-pressed",String(prefs.filter===v));}
  if(prefs.filter==="refinement"){bar.remove();
    const content=el(root,"main","mlc-content");plugin.RefinementUI.render(content,plugin);content.scrollTop=scroll;return;
  }
  el(root,"p","mlc-boundary","资料由程序收集；预览后由你确认是否保存为 Obsidian 笔记。");
  const controls=el(root,"div","mlc-controls");choose(controls,"排序",[["time","最近收集"],["name","名称"],["type","类型"]],"sort");choose(controls,"分组",[["none","不分组"],["type","按类型"],["source","按来源"]],"group");const views=el(controls,"div","mlc-views");for(const[v,t,i]of[["list","列表","list"],["grid","图标","layout-grid"]]){const b=button(views,t,i,()=>{prefs.layout=v;save();render();});b.setAttribute("aria-pressed",String(prefs.layout===v));}if(prefs.layout==="grid"){const l=el(controls,"label","mlc-control");el(l,"span","","大小");const s=el(l,"input");s.type="range";s.min=120;s.max=240;s.value=prefs.size;s.setAttribute("aria-label","图标大小，也可 Ctrl 加滚轮");s.addEventListener("input",()=>size(+s.value));}
  const selection=el(root,"div","mlc-selection"),label=el(selection,"label","mlc-check"),check=el(label,"input");check.type="checkbox";check.disabled=busy()||!visible.length;check.checked=visible.length>0&&visible.every(x=>selected.has(x.id));check.indeterminate=!check.checked&&visible.some(x=>selected.has(x.id));check.setAttribute("aria-label","全选当前显示的资料，最多100项");el(label,"span","",`资料已选 ${selected.size} 项`);check.addEventListener("change",()=>{selected.clear();if(check.checked)visible.slice(0,100).forEach(x=>selected.add(x.id));plugin.updateStudio();render();});
  if(prefs.filter==="pending")button(selection,plugin.organizing?"正在准备预览…":"预览并整理","folder-input",()=>plugin.organizeCollected(all.filter(x=>selected.has(x.id))),!selected.size||busy()).classList.add("mod-cta");
  else if(selected.size)button(selection,"AI 助手","sparkles",()=>plugin.openStudio(),busy());
  button(selection,"移出清单","list-minus",()=>{removeIds=[...selected];render();},!selected.size||busy());
  if(selected.size)button(selection,"取消选择",null,()=>{clearSelection();render();});
  if(removeIds){const c=el(root,"div","mlc-confirm");el(c,"span","",`移出 ${removeIds.length} 项？原件和笔记保留。`);button(c,"确认移出",null,async()=>{await plugin.removeCollected(removeIds);clearSelection();feedback="已移出清单，原件与笔记保留。";render();},busy());button(c,"保留",null,()=>{removeIds=null;render();});}
  const content=el(root,"main","mlc-content");content.setAttribute("aria-busy",String(!!plugin.organizing||!!plugin.collectionLoading));
  if(prefs.filter==="pending"&&plugin.collectionReview)review(content,plugin.collectionReview);

  if(plugin.organizing){const n=el(content,"div","mlc-confirm");el(n,"span","","正在读取所选范围并准备预览…");button(n,"取消读取","square",()=>plugin.Host.cancelOperation());}
  if(plugin.collectionError){const n=el(content,"div","mlc-empty");el(n,"p","",plugin.collectionError);button(n,"重新读取",null,()=>plugin.refreshCollection());}
  const groups=new Map();for(const x of visible){const group=prefs.group==="type"?type(x):prefs.group==="source"?source(x):"";if(!groups.has(group))groups.set(group,[]);groups.get(group).push(x);}for(const[group,items]of groups){if(group)el(content,"h2","mlc-group",group+" · "+items.length);const list=el(content,"div","mlc-items is-"+prefs.layout);for(const x of items)row(list,x);}
  if(!visible.length&&!plugin.collectionReview&&!plugin.organizing){const empty=el(content,"div","mlc-empty");el(empty,"h2","",plugin.collectionLoading?"正在读取清单…":query?"没有符合条件的项目":prefs.filter==="pending"?"从添加资料开始":"整理好的笔记会出现在这里");el(empty,"p","mlc-muted",prefs.filter==="pending"?"文件和文件夹、网页链接、粘贴文字，都会进入这份待整理清单。":"预览并确认保存后，在这里打开普通 Markdown 笔记。");}
  const footer=el(root,"footer","mlc-footer");footer.setAttribute("role","status");footer.textContent=feedback||plugin.collectionFeedback||"保存位置：MensLink/资料 · 原件保留原位";content.scrollTop=scroll;
 }
  function row(parent,x){const r=el(parent,"article","mlc-item"+(selected.has(x.id)?" is-selected":""));r.dataset.id=x.id;const l=el(r,"label","mlc-item-select"),c=el(l,"input");c.type="checkbox";c.checked=selected.has(x.id);c.disabled=busy();c.setAttribute("aria-label","选择 "+x.input.name);c.addEventListener("change",()=>{if(c.checked&&selected.size>=100)feedback="每批最多选择100项。";else if(c.checked)selected.add(x.id);else selected.delete(x.id);plugin.updateStudio();render();});const i=el(l,"span","mlc-file-icon");setIcon(i,icon(x));const t=el(r,"div","mlc-item-text");el(t,"strong","mlc-name",x.input.name).title=x.input.name;el(t,"small","mlc-path",x.input.path).title=x.input.path;el(r,"span","mlc-type",type(x));el(r,"span","mlc-state",x.state==="organized"?"已保存笔记":"待预览");const a=el(r,"div","mlc-row-actions");if(x.state!=="organized")button(a,"预览整理","eye",()=>plugin.organizeCollected([x]),busy());if(x.note_paths?.length)button(a,"打开笔记","file-text",()=>plugin.Host.openCollectedNote(x));if(["file","url"].includes(x.input.kind))button(a,"原件","external-link",()=>plugin.Host.openSource(x));}
 function review(parent,r){const section=el(parent,"section","mlc-review");el(section,"h2","",`确认本次整理 · ${r.plans.length} 份`);el(section,"p","mlc-muted","核对正文与保存位置。只新建笔记，重名自动加后缀。");for(const w of r.warnings)el(section,"p","mlf-error",w);if(r.truncated)el(section,"p","mlf-error","达到本次读取上限，未包含全部内容。请缩小范围后补充整理。");
  for(const p of r.plans){const d=el(section,"details","mlc-plan");d.open=r.plans.length===1;el(d,"summary","",p.title+" · "+p.coverage);const l=el(d,"label","mlf-field");el(l,"span","","笔记标题");const title=el(l,"input");title.value=p.title;title.disabled=r.saving;const target=el(d,"p","mlc-path",plugin.Prototype.target(p));title.addEventListener("input",()=>{p.title=title.value;target.textContent=plugin.Prototype.target(p);});el(d,"p","mlc-path","来源："+p.path);el(d,"pre","mlc-preview",p.text||"暂无正文，只能保存来源位置卡。");}
  const missing=r.plans.filter(p=>!p.text);if(missing.length){const l=el(section,"label","mlc-check"),c=el(l,"input");c.type="checkbox";c.checked=r.acceptMetadata;c.disabled=r.saving;el(l,"span","",`${missing.length} 份没有正文。我接受只登记位置，不当作完整内容。`);c.addEventListener("change",()=>{r.acceptMetadata=c.checked;render();});}
  const a=el(section,"div","mlf-actions");button(a,r.saving?"正在复核并保存…":"确认保存到 Obsidian","check",()=>plugin.publishCollectionReview(),r.saving||!!missing.length&&!r.acceptMetadata).classList.add("mod-cta");button(a,"返回待整理",null,()=>{plugin.collectionReview=null;render();},r.saving);
 }
 const listener=()=>render();plugin.collectionListeners.add(listener);render();return{render,dispose(){disposed=true;plugin.collectionListeners.delete(listener);root.remove();}};
}
module.exports={mount};
