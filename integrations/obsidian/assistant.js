/* Obsidian 负责阅读与编辑，本模块只选择、预览整理并发布新笔记。 */
(function (scope) {
  "use strict";
  const ROOT = "MensLink 演示";
  const createState = () => ({page: "import", source: "电脑资料", items: [], plans: [], results: [], step: 0, busy: false, url: "", title: "", text: "", memory: "待审核", feedback: "先选资料，再看它们会怎样出现在 Obsidian 里。"});
  const samples = () => [
    {name: "项目复盘.md", path: "示例资料/项目报告/项目复盘.md", category: "项目报告", demo: true, text: "先让资料在 Obsidian 里找得到、读得懂，再增加处理能力。\n\n文件可以来自不同磁盘，但整理后的笔记应在同一个知识库里。分类、标签和来源帮助日后查找，不必另建独立阅读界面。"},
    {name: "检索方法.pdf", path: "示例资料/阅读/检索方法.pdf", category: "阅读资料", demo: true, text: "示例文字摘录：关键词适合找名称、原句和错误信息，结果需要回到原文核对。\n\n覆盖示例：8 页中 6 页有文字层，其余待识别。这是手工示例，不是本次解析结果。"},
    {name: "收藏教程", path: "https://example.com/saved/tutorial", category: "网页收藏", demo: true, kind: "url", text: ""}
  ];
  function safeName(value) {
    let name = String(value || "资料").replace(/\.(md|txt|pdf)$/i, "").replace(/[\\/:*?"<>|#^[\]\r\n]/g, "-").replace(/[. ]+$/g, "").trim().slice(0,90);
    return !name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name) ? "资料-" + (name || "未命名") : name;
  }
  function plan(items) {return items.filter(x => x.selected !== false).map(x => ({...x,title:safeName(x.name),category:x.category || "待整理",coverage:x.coverage || (x.demo ? (x.text ? "演示文字" : "仅标题") : x.kind === "paste" ? "用户粘贴的文字" : x.isFolder ? "目录登记 · 未展开子文件" : "仅登记 · 未读正文")}));}
  function target(p) {return `${ROOT}/资料/${safeName(p.category)}/${safeName(p.title)}.md`;}
  function markdown(p) {return ["---","menslink_channel: dev","menslink_kind: "+(p.demo?"demonstration":p.preview?"imported_text":"metadata_or_user_text"),"source_origin: "+JSON.stringify(p.path),...(p.raw_hash?["source_raw_sha256: "+p.raw_hash]:[]),"coverage: "+JSON.stringify(p.coverage),"agent_allowed: false","tags: [menslink-dev]","---","","# "+safeName(p.title),"","> 开发版 · "+(p.demo?"手工编写的示例内容":p.preview?"已读取原文件正文，确认生成前复核了文件变化":p.kind==="paste"?"用户主动粘贴的文字":"仅登记来源位置，尚无正文"),"","## 来源与整理","","原始位置见上方 source_origin 属性。原件保持原位。","","- 分类："+safeName(p.category),"- 覆盖："+p.coverage,"- Agent 使用：仅本地","","## 正文或摘录","",p.text || "尚无正文，不能据此总结原件内容。","","## 我的笔记","","在 Obsidian 中直接编辑这一节，写下你的理解。插件不会自动覆盖已有笔记。",""].join("\n");}
  function mount(container,options={}) {
    const doc=container.ownerDocument, state=options.state || createState(), host=options.host || {}; let disposed=false;
    const root=doc.createElement("div");root.className="mla";container.replaceChildren(root);
    const e=(p,t,c,text)=>{const n=doc.createElement(t);if(c)n.className=c;if(text!==undefined)n.textContent=text;p.append(n);return n;};
    function say(text){state.feedback=text;if(!disposed)feedback.textContent=text;}
    function button(p,text,fn,cls=""){const b=e(p,"button","mla-button "+cls,text);b.type="button";b.disabled=state.busy;b.addEventListener("click",()=>Promise.resolve().then(fn).catch(err=>say(err.message || "操作未完成，请重试。")));return b;}
    function input(p,label,value,fn,multi=false){const l=e(p,"label","mla-field");e(l,"span","",label);const n=e(l,multi?"textarea":"input","");n.value=value;n.addEventListener("input",()=>fn(n.value));return n;}
    function notice(p,title,text){const n=e(p,"div","mla-notice");e(n,"strong","",title);e(n,"p","",text);return n;}
    function tabs(p,values,current,fn){const bar=e(p,"div","mla-tabs");values.forEach(v=>{const b=button(bar,v,()=>fn(v),v===current?"is-active":"");b.setAttribute("aria-pressed",String(v===current));});}
    const header=e(root,"header","mla-header"), title=e(header,"div","");e(title,"h2","","MensLink 整理助手");e(title,"p","","把资料整理进 Obsidian，回到笔记里使用。");e(header,"span","mla-dev","开发原型");
    const nav=e(root,"nav","mla-nav"), body=e(root,"main","mla-body"),feedback=e(root,"footer","mla-feedback",state.feedback);nav.setAttribute("aria-label","整理助手");feedback.setAttribute("role","status");feedback.setAttribute("aria-live","polite");
    function render(){if(disposed)return;host.changed?.();nav.replaceChildren();body.replaceChildren();for(const [id,label] of [["import","整理进库"],["pending","待确认"],["sync","收藏同步"],["more","更多"]])button(nav,label,()=>{state.page=id;render();},state.page===id?"is-active":"");if(state.busy&&state.operation!=="publish"){notice(body,state.operation==="pick"?"请在选择窗口中操作":state.operation==="collect"?"正在保存收集清单":"正在读取本次选择",state.operation==="pick"?"可切换磁盘并多选。找不到窗口或想换一种方式，可取消后直接拖入资料。":state.operation==="collect"?"只登记所选来源，保存后可在中栏继续整理。":"MD/TXT 读取正文，文件夹在限定范围内展开；可以随时取消。");const cancel=button(body,"取消本次操作",()=>host.cancelOperation?.());cancel.disabled=false;}({import:importPage,pending:pendingPage,sync:syncPage,more:morePage})[state.page]();}
    function merge(items){const seen=new Set(state.items.map(x=>x.path));for(const x of items)if(!seen.has(x.path)){state.items.push({...x,selected:true});seen.add(x.path);}state.step=0;render();say(`已选 ${state.items.length} 项，只取得位置和类型，尚未读取文件正文。`);}
    async function pick(){if(!host.pickItems){say("电脑资料选择请在 Obsidian 开发版使用，浏览器可预览示例。");return;}state.busy=true;state.operation="pick";render();say("正在打开选择窗口。Ctrl/Shift 混选文件和文件夹，选完后返回这里预览。");try{const items=await host.pickItems();if(!disposed)merge(items);if(!items.length)say("未选择资料，可以重新浏览或直接拖入。");}finally{state.busy=false;state.operation="";if(!disposed)render();}}
    async function collect(){if(state.busy)return;const chosen=state.items.filter(x=>x.selected!==false);if(!chosen.length){say("请先选择至少一项资料。");return;}state.busy=true;state.operation="collect";render();try{await host.collectItems(chosen);state.items=[];say("已加入中栏收集仓库。选择条目后即可预览整理。");}finally{state.busy=false;state.operation="";if(!disposed)render();}}
    async function prepare(){const chosen=state.items.filter(x=>x.selected!==false);if(!chosen.length){say("请先选择至少一项资料。");return;}state.busy=true;state.operation="prepare";host.task?.({phase:"读取与准备预览",status:"running",count:chosen.length});render();say("正在读取所选范围，原件不会改动…");try{const result=host.prepareItems?await host.prepareItems(chosen):{items:chosen,warnings:[],truncated:false};if(disposed)return;state.plans=plan(result.items);state.warnings=result.warnings||[];state.truncated=result.truncated;if(!state.plans.length){say("没有可整理的文件。"+(state.warnings[0]||"所选目录为空。"));host.task?.({phase:"没有可整理的文件",status:"failed"});return;}state.step=1;host.task?.({phase:"预览已就绪，等待确认生成",status:"review",count:state.plans.length});say("预览已准备好："+state.plans.length+" 份；请核对正文、目录及未读取项。");}catch(err){host.task?.({phase:err.message,status:"failed"});throw err;}finally{state.busy=false;state.operation="";if(!disposed)render();}}
    function importPage(){
      const flow=e(body,"ol","mla-steps");["选择资料","确认整理","在库中打开"].forEach((t,i)=>e(flow,"li",state.step===i?"is-current":"",t));
      if(state.step===1){previewPage();return;}if(state.step===2){resultPage();return;}
      if(host.collectItems){button(body,"打开中栏收集仓库",()=>options.openCollection?.(),"mla-link");e(body,"p","mla-muted","先收集到同一清单，再到中栏多选整理。文件、链接和文字都放在一起。");}
      tabs(body,["电脑资料","网页链接","粘贴文字"],state.source,v=>{state.source=v;render();});
      if(state.source==="电脑资料"){
        const drop=e(body,"div","mla-drop");e(drop,"h3","","选择文件和文件夹");e(drop,"p","","可浏览 D 盘、E 盘，混合多选、跨目录追加。");const b=button(drop,state.operation==="pick"?"正在选择…":"浏览电脑资料",pick,"mod-cta");b.disabled=state.busy;e(drop,"p","mla-muted","也可从资源管理器拖入。下一步会展开所选文件夹、读取 MD/TXT 正文；每批最多 100 份。");
        drop.addEventListener("dragover",ev=>{ev.preventDefault();drop.classList.add("is-dragging");});drop.addEventListener("dragleave",()=>drop.classList.remove("is-dragging"));
        drop.addEventListener("drop",async ev=>{ev.preventDefault();drop.classList.remove("is-dragging");if(state.busy)return;try{if(!host.droppedItems)throw Error("请在 Obsidian 中拖入电脑资料。");merge(await host.droppedItems([...ev.dataTransfer.files]));}catch(err){say(err.message);}});
        button(body,"先用三份示例看整理效果",()=>{state.items=samples().map(x=>({...x,selected:true}));render();say("示例已准备好。下一步可修改标题和归类，查看将生成的笔记。");},"mla-link");
      }else if(state.source==="网页链接"){input(body,"文章地址",state.url,v=>state.url=v);button(body,"加入整理清单",()=>{let u;try{u=new URL(state.url);}catch{say("请输入完整网页地址。");return;}if(!["http:","https:"].includes(u.protocol)){say("仅支持 http/https 地址。");return;}merge([{name:u.hostname+"的网页",path:u.href,kind:"url",category:"网页收藏"}]);});e(body,"p","mla-muted","本轮仅登记链接，不请求网页。缺正文会在笔记中标明。");
      }else{input(body,"标题",state.title,v=>state.title=v);input(body,"粘贴文字",state.text,v=>state.text=v,true);button(body,"加入整理清单",()=>{if(!state.title.trim()||!state.text.trim()){say("请填写标题与文字。");return;}const text=state.text;state.text="";merge([{name:state.title,path:"用户粘贴/"+crypto.randomUUID(),kind:"paste",text,category:"文字摘录"}]);});}
      e(body,"h3","mla-section-title",`本次准备整理 · ${state.items.length} 项`);
      if(!state.items.length)e(body,"p","mla-muted","选中的资料列在这里，不必区分文件和文件夹入口。");
      for(const x of state.items){const l=e(body,"label","mla-selection"),c=e(l,"input","");c.type="checkbox";c.checked=x.selected;c.disabled=state.busy;c.addEventListener("change",()=>x.selected=c.checked);const t=e(l,"div","");e(t,"strong","",x.name);e(t,"small","",x.isFolder?"文件夹 · 下一步展开并预览":x.demo?"示例资料":x.kind==="paste"?"用户粘贴文字":"已选位置 · 下一步读取支持的正文");e(t,"span","mla-path",x.path);}
      const a=e(body,"div","mla-actions");button(a,host.collectItems?"加入收集仓库":"预览如何整理进 Obsidian",host.collectItems?collect:prepare,"mod-cta");if(state.items.length)button(a,"清空本次选择",()=>{state.items=[];render();});
    }
    function previewPage(){
      if(state.truncated)notice(body,"本次只处理了部分范围","达到数量、层级或大小上限。下面只生成已预览文件，其余请分批整理。");
      if(state.warnings?.length){const d=e(body,"details","mla-note-preview");e(d,"summary","","查看未读取或跳过的项目（"+state.warnings.length+"）");for(const text of state.warnings)e(d,"p","mla-muted",text);}
      e(body,"h3","","先看整理结果，再确认写入");notice(body,"生成到当前 Obsidian 库",`只在“${ROOT}”下新建普通 Markdown 笔记。原件保留；不覆盖已有文件，不改变原有目录。`);
      for(const p of state.plans){const s=e(body,"section","mla-plan");e(s,"p","mla-origin","来自："+p.path);input(s,"笔记标题",p.title,v=>{p.title=v;update();});const l=e(s,"label","mla-field");e(l,"span","","归到哪个目录");const select=e(l,"select","");
        for(const name of [...new Set([p.category,"待整理","项目报告","阅读资料","网页收藏","文字摘录"])]){const o=e(select,"option","",name);o.value=name;o.selected=name===p.category;}
        const dest=e(s,"p","mla-target");function update(){dest.textContent="将在文件树中显示："+target(p);}select.addEventListener("change",()=>{p.category=select.value;update();});update();e(s,"p","mla-muted","覆盖："+p.coverage+"；Agent 默认不能读取。");
        const details=e(s,"details","mla-note-preview");e(details,"summary","","展开查看这份笔记的内容");const pre=e(details,"pre","");details.addEventListener("toggle",()=>{if(details.open)pre.textContent=markdown(p);});for(const event of ["input","change"])s.addEventListener(event,()=>{if(details.open)pre.textContent=markdown(p);});}
      notice(body,"之后在哪里阅读？","左侧原生文件树 → MensLink 演示 → 资料。点开即为 Obsidian 原生笔记；本次整理记录用链接串起它们。");
      const a=e(body,"div","mla-actions");const confirm=button(a,state.busy?"正在生成…":"确认生成到 Obsidian",publish,"mod-cta");confirm.disabled=state.busy;button(a,"返回修改选择",()=>{state.step=0;render();});
    }
    async function publish(){
      if(state.busy)return;if(!host.publish){say("请在 Obsidian 中确认生成；浏览器只预览整理方案。");return;}state.busy=true;state.operation="publish";host.task?.({phase:"复核原件并保存笔记",status:"running",count:state.plans.length});render();say("正在复核原文件并生成笔记…");
      try{const result=await host.publish(state.plans.map(p=>({...p,target:target(p),markdown:markdown(p)})));state.results=result.items;state.record=result.record;state.step=2;host.task?.({phase:"已生成笔记",status:"completed",count:result.items.length});render();say("已在 Obsidian 新建笔记，点文件即可原生打开。"+(result.warning||""));}catch(err){host.task?.({phase:err.message,status:"failed"});say(err.message||"生成未完成。");}finally{state.busy=false;state.operation="";if(!disposed)render();}
    }
    function resultPage(){e(body,"h3","","已整理进 Obsidian");e(body,"p","mla-muted","下面是新建的真实 Markdown 文件，在中间原生编辑器中阅读和编辑。");for(const x of state.results){button(body,x.title,()=>host.openNote(x.path),"mla-file-link");e(body,"p","mla-path",x.path);}if(state.record)button(body,"打开本次整理记录",()=>host.openNote(state.record),"mod-cta");e(body,"p","mla-muted","继续用 Obsidian 文件树、搜索、双向链接和编辑器。插件关闭后笔记仍然可读。");button(body,"继续整理下一批",()=>{state.items=[];state.plans=[];state.step=0;render();});}
    function pendingPage(){if(host.collectItems){e(body,"h3","","待整理资料");button(body,"到中栏查看待整理",()=>options.openCollection?.("pending"),"mod-cta");e(body,"p","mla-muted","来源更新与人改冲突的自动检测尚未接入。当前请从收集仓库选中资料，预览后确认生成。");return;}e(body,"h3","","需要你确认的变化");for(const [t,d] of [["来源有更新","展示差异后再更新笔记，保留人工内容。当前未检测真实文件变化。"],["只有标题或目录位置","可先在文件树找到来源卡；正文未收录时，不产生摘要。"],["人工修改与机器建议冲突","保留双方版本，确认后再应用；不自动覆盖笔记。"]])notice(body,t,d);if(state.record)button(body,"打开最近的整理记录",()=>host.openNote(state.record));}
    function syncPage(){e(body,"h3","","收藏同步到当前库");e(body,"p","mla-muted","账号授权 → 本次范围 → 整理预览 → 生成到 Obsidian。真实连接器尚未接入。");for(const platform of ["小红书","B 站"]){const s=e(body,"section","mla-plan");e(s,"h4","",platform);e(s,"p","mla-muted","实际权限和覆盖待验证，当前用示例收藏演示整理。");button(s,"用示例收藏预览入库",()=>{state.items=samples().filter(x=>x.kind==="url");state.plans=plan(state.items);state.step=1;state.page="import";render();});}notice(body,"列表与正文分开","找到链接不等于取得正文，图片/视频另计。由你主动触发，缺正文的卡片在库内明确标识。");}
    function morePage(){
      e(body,"h3","","辅助功能");e(body,"p","mla-muted","原计划的能力保留在这里，资料阅读与编辑交给 Obsidian。");
      const sections=[
        ["处理任务","本次读取、预览、生成的状态已放在中栏收集仓库底部。读取时可取消；持久后台队列和暂停续传尚未接入。"],
        ["经验报告","后续从所选资料生成普通 Obsidian 经验报告，记录问题、做法、结果、适用条件和依据；具体经验经人工批准后才进入正式记忆。工具内 AI 尚未接入。"],
        ["规则整理","独立查看项目/通用规则、版本和冲突，只输出建议差异，不自动修改 AGENTS。规则不加权。"],
        ["AI 整理与 Codex 接入","AI 整理负责按要求处理资料、生成报告；Codex 接入负责让外部 Codex 只读使用已授权的知识。两种权限分开；本轮均未新增连接或借用登录。"],
        ["数据、备份与版本",`开发原型只在“${ROOT}”下新建文件。备份保留人工笔记、来源版本、经验与规则；成品支持恢复、升级与回退。开发/稳定渠道独立，尚无稳定发布。`]
      ];
      for(const [title,text] of sections){const d=e(body,"details","mla-more-item");e(d,"summary","",title);const p=e(d,"div","mla-more-body");e(p,"p","",text);
        if(title==="经验记忆"){const status=e(p,"p","mla-muted",state.memory);button(p,"批准示例候选",()=>{state.memory="已模拟批准（没有写入正式记忆）";status.textContent=state.memory;});button(p,"拒绝 / 撤销",()=>{state.memory="已拒绝或撤销";status.textContent=state.memory;});}
        if(title==="规则整理"){e(p,"pre","mla-diff","- 每次修改都执行全部检查。\n+ 按改动影响执行必要检查。");button(p,"保留示例建议",()=>say("已模拟保留建议；没有改动任何规则文件。"));}
        if(title==="数据、备份与版本")e(p,"code","mla-path",options.sourceSha?.slice(0,12)||"浏览器预览");}
    }
    render();return {state,prepare,render,dispose(){disposed=true;if(state.busy)host.cancelOperation?.();root.remove();}};
  }
  const api={mount,createState,samples,plan,markdown,target,safeName,ROOT};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else scope.MensLinkPrototype=api;
})(globalThis);
