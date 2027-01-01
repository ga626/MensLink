/* Obsidian 负责阅读与编辑，本模块只选择、预览整理并发布新笔记。 */
(function (scope) {
  "use strict";
  const ROOT = "MensLink";
  const createState = () => ({page: "import", source: "电脑资料", items: [], plans: [], results: [], step: 0, busy: false, url: "", title: "", text: "", feedback: "选择来源，加入后自动整理成 Obsidian 笔记。"});
  function safeName(value) {
    let name = String(value || "资料").replace(/\.(md|txt|pdf)$/i, "").replace(/[\\/:*?"<>|#^[\]\r\n]/g, "-").replace(/[. ]+$/g, "").trim().slice(0,90);
    return !name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name) ? "资料-" + (name || "未命名") : name;
  }
  function plan(items) {return items.filter(x => x.selected !== false).map(x => ({...x,title:safeName(x.name),category:x.category || "待整理",coverage:x.coverage || (x.kind === "paste" ? "用户粘贴的文字" : x.isFolder ? "目录登记 · 未展开子文件" : "仅登记 · 未读正文")}));}
  function target(p) {return `${ROOT}/资料/${safeName(p.category)}/${safeName(p.title)}.md`;}
  function markdown(p) {return ["---","menslink_channel: dev","menslink_kind: "+(p.preview?"imported_text":"metadata_or_user_text"),"source_origin: "+JSON.stringify(p.path),...(p.raw_hash?["source_raw_sha256: "+p.raw_hash]:[]),"coverage: "+JSON.stringify(p.coverage),"agent_allowed: false","tags: [menslink-dev]","---","","# "+safeName(p.title),"","> 开发版 · "+(p.preview?"已读取原文件正文，确认生成前复核了文件变化":p.kind==="paste"?"用户主动粘贴的文字":"仅登记来源位置，尚无正文"),"","## 来源与整理","","原始位置见上方 source_origin 属性。原件保持原位。","","- 初始归档目录："+safeName(p.category),"- 覆盖："+p.coverage,"- Agent 使用：仅本地","","## 正文或摘录","",p.text || "尚无正文，不能据此总结原件内容。","","## 我的笔记","","在 Obsidian 中直接编辑这一节，写下你的理解。插件不会自动覆盖已有笔记。",""].join("\n");}
  function mount(container,options={}) {
    const doc=container.ownerDocument, state=options.state || createState(), host=options.host || {}; let disposed=false,drawing=false,signature="";let lastPage=null;
    const viewSignature=()=>JSON.stringify(state)+((state.source==="平台收藏"&&options.sidebar)?":"+(host.sync?.revision||0):"");
    const root=doc.createElement("div");root.className="mla"+(options.embedded?" is-embedded":"");container.replaceChildren(root);
    const e=(p,t,c,text)=>{const n=doc.createElement(t);if(c)n.className=c;if(text!==undefined)n.textContent=text;p.append(n);return n;};
    function say(text){state.feedback=text;if(!disposed)feedback.textContent=text;}
    function button(p,text,fn,cls=""){const b=e(p,"button","mla-button "+cls,text);b.type="button";b.disabled=state.busy;b.dataset.focus="collect-button-"+text;b.addEventListener("click",()=>Promise.resolve().then(()=>{if(!state.busy||text==="取消本次操作")return fn();}).catch(err=>say(err.message || "操作未完成，请重试。")));return b;}
    function input(p,label,value,fn,multi=false){const l=e(p,"label","mla-field");e(l,"span","",label);const n=e(l,multi?"textarea":"input","");n.value=value;n.disabled=state.busy;n.dataset.focus="collect-"+label;n.addEventListener("input",()=>{fn(n.value);signature=viewSignature();host.changed?.();});return n;}
    function notice(p,title,text){const n=e(p,"div","mla-notice");e(n,"strong","",title);e(n,"p","",text);return n;}
    function tabs(p,values,current,fn){const bar=e(p,"div","mla-tabs");values.forEach(v=>{const b=button(bar,v,()=>fn(v),v===current?"is-active":"");b.setAttribute("aria-pressed",String(v===current));});}
    if(!options.embedded){const header=e(root,"header","mla-header"), title=e(header,"div","");e(title,"h2","","MensLink 整理助手");e(title,"p","","把资料整理进 Obsidian，回到笔记里使用。");e(header,"span","mla-dev","开发版");const links=e(root,"div","mla-actions mla-shortcuts");button(links,"打开收集仓库",()=>options.openCollection?.());button(links,"设置",()=>options.plugin?.openSettings());}
    const nav=e(root,"nav","mla-nav"), body=e(root,"main","mla-body"),feedback=e(root,"footer","mla-feedback",state.feedback);nav.hidden=!!options.embedded;nav.setAttribute("aria-label","整理助手");feedback.setAttribute("role","status");feedback.setAttribute("aria-live","polite");
    function render(){
      if(disposed||drawing)return;drawing=true;
      const active=doc.activeElement,focus=root.contains(active)?active?.dataset?.focus:null,start=active?.selectionStart,end=active?.selectionEnd,scroll=body.scrollTop;
      try{draw();signature=viewSignature();body.scrollTop=scroll;if(focus){const next=[...root.querySelectorAll("[data-focus]")].find(n=>n.dataset.focus===focus);next?.focus({preventScroll:true});if(typeof start==="number"&&["input","textarea"].includes(next?.tagName?.toLowerCase()))next.setSelectionRange?.(start,end);}host.changed?.();}finally{drawing=false;}
    }
    function draw(){
      nav.replaceChildren();body.replaceChildren();
      if(lastPage!==state.page){lastPage=state.page;state.feedback=state.page==="import"?"选择来源，加入后自动整理成 Obsidian 笔记。":"建议在中栏预览，确认后才修改笔记。";feedback.textContent=state.feedback;}
      const active=state.page==="import"?"import":"ai";
      if(!options.embedded)for(const[id,label]of[["import","收集资料"],["ai","AI 助手"]]){const b=button(nav,label,()=>{state.page=id;render();},active===id?"is-active":"");b.disabled=state.busy;b.setAttribute("aria-current",active===id?"page":"false");}
      if(state.busy&&state.operation==="favorites_write"){notice(body,"正在保存收藏","本批已确认，停止后保留已保存内容，剩余卡片可稍后继续。");const cancel=button(body,"取消本次操作",()=>host.favorites?.cancel());cancel.disabled=false;}
      if(state.busy&&!["publish","favorites_write"].includes(state.operation)){notice(body,state.operation==="pick"?"请在选择窗口中操作":state.operation==="collect"?"正在保存收集清单":"正在读取本次选择",state.operation==="pick"?"可切换磁盘并多选。也可取消后直接拖入资料。":state.operation==="collect"?"加入后在中栏查看进度、暂停、继续和失败原因。":"正在读取所选范围，原件保持不动。");if(state.operation!=="collect"){const cancel=button(body,"取消本次操作",()=>host.cancelOperation?.(state.operation));cancel.disabled=false;}}
      if(state.page==="import"){importPage();return;}
      if(options.plugin){renderAIStatus();return;}
      notice(body,"界面未加载","请重新打开整理助手。");
    }
    function merge(items){const seen=new Set(state.items.map(x=>x.path));for(const x of items)if(!seen.has(x.path)){state.items.push({...x,selected:true});seen.add(x.path);}state.step=0;render();say(`已选 ${state.items.length} 项，只取得位置和类型，尚未读取文件正文。`);}
    async function pick(){if(!host.pickItems){say("电脑资料选择需要在 Obsidian 开发版中操作。");return;}state.busy=true;state.operation="pick";render();say("正在打开选择窗口。Ctrl/Shift 混选文件和文件夹，选完后返回这里加入队列。");try{const items=await host.pickItems();if(!disposed)merge(items);if(!items.length)say("未选择资料，可以重新选择或直接拖入。");}finally{state.busy=false;state.operation="";if(!disposed)render();}}
    async function collect(){if(state.busy)return;const chosen=state.items.filter(x=>x.selected!==false);if(!chosen.length){say("请先选择至少一项资料。");return;}let collected=false;state.busy=true;state.operation="collect";render();try{await host.collectItems(chosen);state.items=state.items.filter(x=>!chosen.includes(x));collected=true;say("已加入整理队列，可查看进度和结果。");}finally{state.busy=false;state.operation="";if(!disposed)render();}if(collected)options.onCollected?.();}
    async function prepare(){const chosen=state.items.filter(x=>x.selected!==false);if(!chosen.length){say("请先选择至少一项资料。");return;}state.busy=true;state.operation="prepare";render();say("正在读取所选范围，原件不会改动…");try{const result=host.prepareItems?await host.prepareItems(chosen):{items:chosen,warnings:[],truncated:false};if(disposed)return;state.plans=plan(result.items);state.warnings=result.warnings||[];state.truncated=result.truncated;if(!state.plans.length){say("没有可整理的文件。"+(state.warnings[0]||"所选目录为空。"));return;}state.step=1;say("预览已准备好："+state.plans.length+" 份；请核对正文、目录及未读取项。");}finally{state.busy=false;state.operation="";if(!disposed)render();}}
    function importPage(){
      if(!host.collectItems){const flow=e(body,"ol","mla-steps");["选择资料","确认整理","在库中打开"].forEach((t,i)=>e(flow,"li",state.step===i?"is-current":"",t));}
      if(state.step===1){previewPage();return;}if(state.step===2){resultPage();return;}
      if(host.collectItems&&state.source!=="平台收藏")e(body,"p","mla-muted","加入后在中栏自动排队。完成的正文保存在 MensLink/收集/已整理。");
      tabs(body,["电脑资料","网页链接","粘贴文字",...(options.plugin?.FavoritesUI?["平台收藏"]:[])],state.source,v=>{state.source=v;if(v==="平台收藏"&&options.embedded&&!options.sidebar)return options.plugin.beginCollect();render();});
      if(state.source==="平台收藏"&&options.plugin?.FavoritesUI){if(options.embedded&&!options.sidebar)button(body,"在右栏打开平台收藏",()=>options.plugin.beginCollect());
        else options.plugin.FavoritesUI.renderImport(body,options.plugin,state,render);return;}
      if(state.source==="电脑资料"){
        const drop=e(body,"div","mla-drop");e(drop,"h3","","选择文件和文件夹");e(drop,"p","","可浏览 D 盘、E 盘，混合多选、跨目录追加。");const b=button(drop,state.operation==="pick"?"正在选择…":"浏览电脑资料",pick,"mod-cta");b.disabled=state.busy;e(drop,"p","mla-muted","也可从资源管理器拖入。点击“加入并整理”后读取所选范围。原件保留原位。");
        drop.addEventListener("dragover",ev=>{ev.preventDefault();drop.classList.add("is-dragging");});drop.addEventListener("dragleave",()=>drop.classList.remove("is-dragging"));
        drop.addEventListener("drop",async ev=>{ev.preventDefault();drop.classList.remove("is-dragging");if(state.busy)return;try{if(!host.droppedItems)throw Error("请在 Obsidian 中拖入电脑资料。");merge(await host.droppedItems([...ev.dataTransfer.files]));}catch(err){say(err.message);}});
      }else if(state.source==="网页链接"){input(body,"文章地址",state.url,v=>state.url=v);button(body,"加入整理清单",()=>{let u;try{u=new URL(state.url);}catch{say("请输入完整网页地址。");return;}if(!["http:","https:"].includes(u.protocol)){say("仅支持 http/https 地址。");return;}merge([{name:u.hostname+"的网页",path:u.href,kind:"url",category:"网页收藏"}]);});e(body,"p","mla-muted","网页正文提取尚未接通，任务会显示原因。可先复制正文，使用“粘贴文字”整理。");
      }else{input(body,"标题",state.title,v=>state.title=v);input(body,"粘贴文字",state.text,v=>state.text=v,true);button(body,"加入整理清单",()=>{if(!state.title.trim()||!state.text.trim()){say("请填写标题与文字。");return;}const text=state.text;state.text="";merge([{name:state.title,path:"用户粘贴/"+crypto.randomUUID(),kind:"paste",text,category:"文字摘录"}]);});}
      if(options.plugin)button(body,"查看保存与连接状态",()=>options.plugin.openSettings(),"mla-link");
      e(body,"h3","mla-section-title",`待加入仓库 · ${state.items.length} 项`);
      if(!state.items.length)e(body,"p","mla-muted","选中的资料列在这里，不必区分文件和文件夹入口。");
      for(const x of state.items){const row=e(body,"div","mla-selection"),l=e(row,"label","mla-selection-label"),c=e(l,"input","");c.type="checkbox";c.checked=x.selected;c.disabled=state.busy;c.dataset.focus="collect-select-"+x.path;c.addEventListener("change",()=>{x.selected=c.checked;render();});const t=e(l,"div","");e(t,"strong","",x.name);e(t,"small","",x.isFolder?"文件夹 · 加入后读取支持的正文":x.kind==="paste"?"用户粘贴文字":x.kind==="url"?"网页位置 · 正文解析未接通":"已选位置 · 加入后读取正文");e(t,"span","mla-path",x.path);const remove=button(row,"移除",()=>{state.items=state.items.filter(item=>item!==x);render();});remove.setAttribute("aria-label","移除 "+x.name);remove.dataset.focus="collect-remove-"+x.path;}
      const a=e(body,"div","mla-actions");button(a,host.collectItems?"加入并整理":"预览如何整理进 Obsidian",host.collectItems?collect:prepare,"mod-cta");if(state.items.length)button(a,"清空本次选择",()=>{state.items=[];render();});
    }
    function previewPage(){
      if(state.truncated)notice(body,"本次只处理了部分范围","达到数量、层级或大小上限。下面只生成已预览文件，其余请分批整理。");
      if(state.warnings?.length){const d=e(body,"details","mla-note-preview");e(d,"summary","","查看未读取或跳过的项目（"+state.warnings.length+"）");for(const text of state.warnings)e(d,"p","mla-muted",text);}
      e(body,"h3","","先看整理结果，再确认写入");notice(body,"生成到当前 Obsidian 库",`只在“${ROOT}”下新建普通 Markdown 笔记。原件保留；不覆盖已有文件，不改变原有目录。`);
      for(const p of state.plans){const s=e(body,"section","mla-plan");e(s,"p","mla-origin","来自："+p.path);input(s,"笔记标题",p.title,v=>{p.title=v;update();});const l=e(s,"label","mla-field");e(l,"span","","归到哪个目录");const select=e(l,"select","");
        for(const name of [...new Set([p.category,"待整理","项目报告","阅读资料","网页收藏","文字摘录"])]){const o=e(select,"option","",name);o.value=name;o.selected=name===p.category;}
        const dest=e(s,"p","mla-target");function update(){dest.textContent="将在文件树中显示："+target(p);}select.addEventListener("change",()=>{p.category=select.value;update();});update();e(s,"p","mla-muted","覆盖："+p.coverage+"；Agent 默认不能读取。");
        const details=e(s,"details","mla-note-preview");e(details,"summary","","展开查看这份笔记的内容");const pre=e(details,"pre","");details.addEventListener("toggle",()=>{if(details.open)pre.textContent=markdown(p);});for(const event of ["input","change"])s.addEventListener(event,()=>{if(details.open)pre.textContent=markdown(p);});}
      notice(body,"之后在哪里阅读？","左侧原生文件树 → MensLink → 资料。点开即为 Obsidian 原生笔记；本次整理记录用链接串起它们。");
      const a=e(body,"div","mla-actions");const confirm=button(a,state.busy?"正在生成…":"确认生成到 Obsidian",publish,"mod-cta");confirm.disabled=state.busy;button(a,"返回修改选择",()=>{state.step=0;render();});
    }
    async function publish(){
      if(state.busy)return;if(!host.publish){say("请在 Obsidian 中确认生成；浏览器只预览整理方案。");return;}state.busy=true;state.operation="publish";render();say("正在复核原文件并生成笔记…");
      try{const result=await host.publish(state.plans.map(p=>({...p,target:target(p),markdown:markdown(p)})));state.results=result.items;state.record=result.record;state.step=2;render();say("已在 Obsidian 新建笔记，点文件即可原生打开。"+(result.warning||""));}catch(err){say(err.message||"生成未完成。");}finally{state.busy=false;state.operation="";if(!disposed)render();}
    }
    function resultPage(){e(body,"h3","","已整理进 Obsidian");e(body,"p","mla-muted","下面是新建的真实 Markdown 文件，在中间原生编辑器中阅读和编辑。");for(const x of state.results){button(body,x.title,()=>host.openNote(x.path),"mla-file-link");e(body,"p","mla-path",x.path);}if(state.record)button(body,"打开本次整理记录",()=>host.openNote(state.record),"mod-cta");e(body,"p","mla-muted","继续用 Obsidian 文件树、搜索、双向链接和编辑器。插件关闭后笔记仍然可读。");button(body,"继续整理下一批",()=>{state.items=[];state.plans=[];state.step=0;render();});}
    function renderAIStatus(){
    if(options.plugin.Organization){options.plugin.Organization.renderAssistant(body,options.plugin);return;}
    e(body,"h3","","AI 助手");
    e(body,"p","mla-muted","AI 只在你连接模型并明确授权后参与分类、整理或经验提炼。收集、读取和保存仍由本地流程完成。");
    notice(body,"暂不可用","本版本尚未接入模型。分类整理和经验提炼将在接入后开放。");
    const actions=e(body,"div","mla-actions");
    button(actions,"查看连接状态",()=>options.plugin?.openSettings(),"mod-cta");
    button(actions,"回到收集仓库",()=>options.openCollection?.());
    }
    const sync=()=>{if(signature!==viewSignature())render();};options.plugin?.collectionListeners?.add(sync);
    render();return {state,prepare,render,dispose(){disposed=true;options.plugin?.collectionListeners?.delete(sync);if(state.busy)host.cancelOperation?.(state.operation);root.remove();}};
  }
  // 双入口复用收集表单与真实提炼任务；切页保留表单，审阅集中在中栏。
  function mountWorkbench(container,plugin){
    const doc=container.ownerDocument,host=plugin.Refinement;
    let state=plugin.assistantUI||(plugin.assistantUI={action:"experience",scope:"current",rules:plugin.RefinementUI.defaults().rules,preflight:null,key:"",error:"",busy:false,taskId:null});
    const root=doc.createElement("section");root.className="mla mla-workbench";container.replaceChildren(root);let disposed=false;
    const e=(p,t,text,c)=>{const n=doc.createElement(t);if(c)n.className=c;if(text!==undefined)n.textContent=text;p.append(n);return n;};
    const note=(p,text)=>e(p,"p",text,"mla-muted");
    const kinds=require("./distillation").kinds;
    const labels={classify:"分类整理",summary:"汇总报告",experience:"经验提炼",...kinds};
    const statuses={queued:"等待中",running:"处理中",paused:"已暂停",review:"需要审阅",completed:"已完成",cancelled:"已取消",failed:"处理失败"};
    state.page=state.page||"import";
    const collectState=plugin.prototypeState||(plugin.prototypeState=createState());
    const head=e(root,"header",undefined,"mla-header"),title=e(head,"div");e(title,"h2","MensLink 整理助手");note(title,"把资料整理进 Obsidian，回到笔记里使用。");e(head,"span","开发版","mla-dev");
    const shortcuts=e(root,"div",undefined,"mla-actions mla-shortcuts");
    const openCollection=e(shortcuts,"button","打开收集仓库","mla-button");openCollection.type="button";openCollection.addEventListener("click",()=>act(()=>plugin.openCollection()));
    const settings=e(shortcuts,"button","设置","mla-button");settings.type="button";settings.addEventListener("click",()=>plugin.openSettings());
    const nav=e(root,"nav",undefined,"mla-nav");nav.setAttribute("aria-label","整理助手");
    const navButtons=[];
    for(const[page,label]of[["import","收集资料"],["ai","AI 助手"]]){const b=e(nav,"button",label,"mla-button");b.type="button";b.dataset.focus="assistant-tab-"+page;b.addEventListener("click",()=>{if(state.busy||collectState.busy)return;state.page=page;render();});navButtons.push([page,b]);}
    const collectPane=e(root,"section",undefined,"mla-collect-pane");collectPane.setAttribute("aria-label","收集资料");
    const aiPane=e(root,"main",undefined,"mla-body mla-ai-pane");aiPane.setAttribute("aria-label","AI 助手");
    const collection=mount(collectPane,{state:collectState,host:plugin.Host||{},plugin,embedded:true,sidebar:true,onCollected:()=>{plugin.collectionAdding=false;plugin.notifyCollection();}});
    function scope(){
      const paths=state.scope==="current"?(plugin.refinementContextPath?[plugin.refinementContextPath]:[]):[...new Set(plugin.collectionEntries.filter(x=>x.state==="organized"&&plugin.collectionSelection.has(x.id)).flatMap(x=>x.note_paths||[]))];
      return {kind:"selection",paths,label:state.scope==="current"?"当前笔记":"仓库所选笔记",includeReports:!!kinds[state.action],distillation:!!kinds[state.action]};
    }
    const key=()=>JSON.stringify([state.action,state.scope,state.rules,[...scope().paths].sort()]);
    function invalidate(){state.preflight=null;state.key="";}
    async function act(fn){if(state.busy||disposed)return;state.busy=true;state.error="";render();try{await fn();}catch(error){state.error=error.message;}finally{state.busy=false;if(!disposed)render();}}
    function button(p,label,fn,primary=false,disabled=false){const b=e(p,"button",label,"mla-button"+(primary?" mod-cta":""));b.type="button";b.disabled=state.busy||disabled;b.dataset.focus="assistant-"+label;b.addEventListener("click",()=>act(fn));return b;}
    function choose(p,label,value,items,change){const l=e(p,"label",undefined,"mla-field");e(l,"span",label);const s=e(l,"select");s.dataset.focus="assistant-"+label;s.disabled=state.busy;for(const[v,t]of items){const o=e(s,"option",t);o.value=v;}s.value=value;s.addEventListener("change",()=>{change(s.value);invalidate();render();});return s;}
    function render(){
      if(disposed)return;
      if(plugin.assistantUI!==state){state=plugin.assistantUI||state;plugin.assistantUI=state;state.page=state.page||"import";}
      for(const[page,b]of navButtons){b.className="mla-button"+(state.page===page?" is-active":"");b.disabled=state.busy||collectState.busy;b.setAttribute("aria-current",state.page===page?"page":"false");}
      collectPane.hidden=state.page!=="import";aiPane.hidden=state.page!=="ai";
      if(state.preflight&&state.key!==key())invalidate();
      if(state.page!=="ai")return;
      const active=doc.activeElement,focus=root.contains(active)?active?.dataset?.focus:null,start=active?.selectionStart,end=active?.selectionEnd;
      const scroll=aiPane.scrollTop||0;
      const detailsOpen=aiPane.querySelector(".mla-capabilities")?.open;
      const expanded=new Set([...aiPane.querySelectorAll("details")].filter(n=>n.open).map(n=>n.querySelector("summary")?.textContent));
      const body=aiPane;body.replaceChildren();
      if(state.busy){const n=note(body,"正在处理，请稍候…");n.setAttribute("role","status");}
      if(state.error){const n=e(body,"p",state.error,"mla-error");n.setAttribute("role","alert");}
      if(plugin.refinementLoadError){note(body,"任务读取失败："+plugin.refinementLoadError);button(body,"重新读取任务",async()=>{await host.init();plugin.refinementLoadError="";});}
      const task=host.tasks.find(t=>t.id===state.taskId);
      if(task){
        e(body,"h3",task.payload.title);const status=e(body,"p",labels[task.payload.action]+" · "+statuses[task.state],"mla-status");status.setAttribute("role","status");
        note(body,"范围："+task.payload.scope.label);const sources=e(body,"details");e(sources,"summary","查看任务来源 · "+task.payload.manifest.length+" 份");for(const f of task.payload.manifest)e(sources,"p",f.path,"mla-path");
        const progress=e(body,"progress");progress.max=task.payload.manifest.length||1;progress.value=task.payload.index;progress.setAttribute("aria-label",`任务进度 ${task.payload.index}/${task.payload.manifest.length}`);
        note(body,`已处理 ${task.payload.index} / ${task.payload.manifest.length} 份 · ${task.payload.provider==="local"?"本地原文整理":"场景预置响应"}，未调用模型`);
        if(task.payload.error)note(body,task.payload.error);
        const actions=e(body,"div",undefined,"mla-actions");
        if(["queued","running"].includes(task.state))button(actions,"暂停任务",()=>host.control(task.id,"pause"));
        if(["paused","failed"].includes(task.state))button(actions,"继续任务",()=>host.control(task.id,"resume"));
        button(actions,task.state==="review"?"在中栏审阅草稿":"在中栏查看任务",()=>plugin.openRefinementTask(task.id),task.state==="review");
        if(task.state==="completed"&&task.payload.report_path)button(actions,"打开报告",()=>host.open(task.payload.report_path));
        button(body,"新建整理",()=>{state.taskId=null;invalidate();});
      }else{
        e(body,"h3","整理笔记");
        choose(body,"处理范围",state.scope,[["current","当前笔记"],["selection","仓库所选笔记"]],v=>state.scope=v);
        const chosen=scope();if(chosen.paths.length){note(body,state.scope==="current"?"最近打开的 Markdown；启动前请核对清单。":"仅处理仓库中勾选的已整理笔记。");for(const path of chosen.paths.slice(0,5))e(body,"p",path,"mla-path");if(chosen.paths.length>5)note(body,"共 "+chosen.paths.length+" 份，预检后查看完整清单。");}else note(body,state.scope==="current"?"先在 Obsidian 打开一篇 Markdown 笔记。":"先在中栏“已整理”勾选笔记。");
        choose(body,"整理方式",state.action,Object.entries(labels),v=>state.action=v);
        note(body,"本地原文整理 · 未调用模型。分类使用关键词，汇总与经验取自原文；结果需要审阅。");
        if(state.action==="classify"){
          const label=e(body,"label",undefined,"mla-field");e(label,"span","分类规则 · 每行 主类：关键词,关键词");const input=e(label,"textarea");input.dataset.focus="assistant-rules";input.value=state.rules;input.disabled=state.busy;input.addEventListener("input",()=>{state.rules=input.value;invalidate();});
        }
        button(body,"预检范围",async()=>{const before=key();const pre=await host.preflight(scope());if(key()!==before)throw Error("笔记或选择已变化，请重新预检范围。");state.preflight=pre;state.key=before;},!state.preflight,!chosen.paths.length||!!plugin.refinementLoadError);
        if(state.preflight){
          const pre=state.preflight,box=e(body,"section",undefined,"mla-notice");e(box,"h4","确认处理范围");note(box,`${pre.manifest.length} 份 · ${(pre.bytes/1024).toFixed(1)} KiB · 排除 ${pre.skipped.length} 项`);note(box,pre.message);
          const files=e(box,"details");e(files,"summary","文件清单与排除原因");for(const f of pre.manifest)e(files,"p",f.path,"mla-path");for(const f of pre.skipped)e(files,"p",f.path+" · "+f.reason,"mla-path");
          note(box,"只创建待复核草稿；不会自动分类写回或批准记忆。"+(kinds[state.action]?"成果需逐条复核，保存到 MensLink/提炼成果。":"报告默认保存在 MensLink/报告。"));
          button(box,"确认范围并创建任务",async()=>{if(state.preflight!==pre||state.key!==key())throw Error("范围已变化，请重新预检。");const t=await host.create(pre,{action:state.action,provider:"local",rules:state.rules,output:kinds[state.action]?"MensLink/提炼成果":"MensLink/报告",title:""});state.taskId=t.id;invalidate();},true,pre.blocked||!pre.manifest.length);
        }
        button(body,"更多范围与模板…",async()=>{await plugin.beginRefinement(state.action);Object.assign(plugin.refinementUI,{scope:state.scope,rules:state.rules,preflight:null});plugin.notifyCollection();});
      }
      const tools=e(body,"section",undefined,"mla-workbench-tools");e(tools,"h3","收集与任务");
      const actions=e(tools,"div",undefined,"mla-actions");button(actions,"收集资料",()=>{state.page="import";});button(actions,"打开收集仓库",()=>plugin.openCollection());button(actions,"查看全部提炼任务",async()=>{const s=plugin.refinementUI||(plugin.refinementUI=plugin.RefinementUI.defaults());s.page="tasks";await plugin.openRefinement();});
      const queue=plugin.CollectionQueue?.tasks||[];note(tools,`收集队列：${queue.filter(t=>t.state==="running").length} 项处理中；${queue.filter(t=>t.state==="queued").length} 项等待；${queue.filter(t=>t.state==="paused").length} 项暂停；${queue.filter(t=>t.state==="failed").length} 项失败。进度与控制在中栏。`);
      const templates=e(body,"details",undefined,"mla-template-coverage");e(templates,"summary","报告模板与内容覆盖");
      note(templates,"当前汇总按原文逐篇摘录，经验提炼保留原文候选；其他模板保留设计范围，尚不能自动生成相应结构。");
      for(const[name,description]of[["通用资料报告","可用逐篇摘录汇总，附来源版本，人工补充结论。"],["主题综合报告","跨篇归纳、结论依据与冲突对照；语义整理待接入。"],["项目复盘","背景、做法、结果、经验与反例；目前可先提取原文经验候选。"],["会议纪要","议题、决定、行动项与负责人；自动结构化待接入。"],["教程笔记","步骤、条件、验证与注意事项；自动结构化待接入。"],["表格分析","工作表、单元格、公式及覆盖；表格解析待接入。"],["音视频笔记","字幕、时间定位与画面覆盖；字幕、ASR 和画面解析待接入。"]]){const section=e(templates,"section",undefined,"mla-more-item");e(section,"h4",name);note(section,description);}
      note(templates,"当前只处理 Markdown 正文。PDF 文字层、OCR、字幕、音频转写与表格不会被标成已读取；本地整理不作模型推理。");
      const capabilities=e(body,"details",undefined,"mla-capabilities");capabilities.open=!!detailsOpen;e(capabilities,"summary","更多功能与连接状态");
      for(const[name,status,flow]of[
        ["模型与受限对话","尚未接入；本地整理可用。","模型接入与 Codex 分别授权；后续需提供方、模型、预算、并发与本次外发范围。"],
        ["自动草稿","可在设置中限定目录后开启，默认关闭。","目录变更 → 合批生成草稿 → 中栏审阅；不自动写回分类或批准经验。"],
        ["收藏同步","小红书浏览器试点，需要本人打开收藏页并确认条数。","从“收集资料 → 平台收藏”开启同步接收。B 站尚未接入。"],
        ["Codex","在中栏“本地知识 → 连接”查看配对和服务状态。","单独配对与范围授权 → search / fetch / status；不会因内部 AI 整理而自动开放私人资料。"],
        ["固定引用与来源权限","CLI 基础已有，工作台管理未整合。","来源 → 不可变修订与定位 → 明确授权 → 撤销；当前仓库搜索仅筛选列表。"],
        ["独立规则整理","尚未实现，不等同于分类关键词。","选择规则范围 → 重复／冲突建议及差异 → 人工决定；不自动改 AGENTS.md。"],
        ["备份恢复与稳定升级","用户流程待实现，开发安装备份另计。","选择原文／历史／索引 → 备份清单 → 恢复复核；升级回退和卸载保数据仍需独立实现。"]
      ]){const d=e(capabilities,"details",undefined,"mla-more-item");e(d,"summary",name);note(d,status);note(d,flow);}
      button(capabilities,"打开设置",()=>plugin.openSettings());
      for(const d of aiPane.querySelectorAll("details"))if(expanded.has(d.querySelector("summary")?.textContent))d.open=true;
      body.scrollTop=scroll;
      if(focus){const next=[...root.querySelectorAll("[data-focus]")].find(n=>n.dataset.focus===focus);next?.focus({preventScroll:true});if(typeof start==="number")next?.setSelectionRange?.(start,end);}
    }
    plugin.collectionListeners.add(render);render();
    return {get state(){return state;},render,dispose(){disposed=true;collection.dispose();plugin.collectionListeners.delete(render);root.remove();}};
  }
  const api={mount,mountWorkbench,createState,plan,markdown,target,safeName,ROOT};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else scope.MensLinkPrototype=api;
})(globalThis);
