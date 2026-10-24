"use strict";
// 交互示例与真实收集分开。此状态机不执行模型、媒体提取、文件移动或记忆晋升。
const ACTIVE = new Set(["queued", "running", "pausing", "paused", "review", "failed"]);
const LABELS = {queued:"排队",running:"处理中",pausing:"等待暂停点",paused:"已暂停",review:"待确认",failed:"失败",completed:"已完成",cancelled:"已取消"};
const STAGES = ["取得内容", "处理内容", "核对依据", "等待确认"];
const GOALS={category:"按项目主题分类，沿用现有分类；不确定的先保留。",experience:"提炼有结果依据、适用条件和反例的可复用经验；没有依据的保留待验证。"};
function createState() { return {jobs:[], paused:false, serial:0, tick:0, mode:"category", goals:{...GOALS},goal:GOALS.category, message:"", conversation:[], focus:null}; }
function setMode(state,mode){
  if(!Object.hasOwn(GOALS,mode))return;
  state.goals??={...GOALS};state.goals[state.mode]=state.goal;
  state.mode=mode;state.goal=state.goals[mode];
}
function add(state, kind, entries=[]) {
  const id="prototype-"+(++state.serial), names=entries.map(x=>x.input?.name||x.name).slice(0,100);
  const titles={category:"分类建议",experience:"经验提炼",report:"摘要与综合报告",rules:"规则建议"};
  const job={id,kind,name:titles[kind]||"内容处理",names,status:state.paused?"paused":"queued",pauseOrigin:state.paused?"global":null,stage:0,goal:state.goal,coverage:"内置示例，未读取所选资料正文",draft:null};
  state.jobs.push(job); return job;
}
function seed(state) {
  if(state.jobs.some(x=>x.id==="prototype-example-category"))return;
  state.jobs.push(
    {id:"prototype-example-category",kind:"category",name:"项目资料 · 分类建议",names:["示例：项目复盘.md","示例：整理教程.md"],status:"review",stage:3,coverage:"内置分类示例，不应用到真实目录"},
    {id:"prototype-example-memory",kind:"experience",name:"项目复盘 · 提炼经验",names:["内置示例：项目复盘"],status:"review",stage:3,coverage:"示例依据；批准不写正式记忆"},
    {id:"prototype-example-audio",kind:"report",name:"访谈录音 · 转写与整理",names:[],status:state.paused?"paused":"running",pauseOrigin:state.paused?"global":null,stage:0,coverage:"转写进度演示；未读取真实音频"},
    {id:"prototype-example-video",kind:"report",name:"课程视频 · 字幕整理",names:[],status:"paused",pauseOrigin:"manual",stage:1,coverage:"仅演示字幕处理，不分析真实画面"},
    {id:"prototype-example-web",kind:"report",name:"收藏网页 · 获取正文",names:[],status:"failed",stage:0,coverage:"示例错误：来源需要重新授权"}
  );
}
function action(state,id,op) {
  const j=state.jobs.find(x=>x.id===id); if(!j)return false;
  if(op==="pause"&&["queued","running"].includes(j.status)){j.pauseOrigin="manual";j.status=j.status==="running"?"pausing":"paused";return true;}
  if(op==="resume"&&j.status==="paused"&&!state.paused){j.pauseOrigin=null;j.status="queued";return true;}
  if(op==="cancel"&&ACTIVE.has(j.status)){j.status="cancelled";j.pauseOrigin=null;return true;}
  if(op==="retry"&&["failed","cancelled"].includes(j.status)){const retry={...j,id:"prototype-"+(++state.serial),status:state.paused?"paused":"queued",pauseOrigin:state.paused?"global":null,stage:0,previousJobId:j.id,draft:null};state.jobs.push(retry);return true;}
  return false;
}
function pauseAll(state) {
  state.paused=true;
  for(const j of state.jobs)if(["queued","running"].includes(j.status)){j.pauseOrigin="global";j.status=j.status==="running"?"pausing":"paused";}
}
function resumeAll(state) {
  if(state.jobs.some(j=>j.status==="pausing"))return false;
  state.paused=false;
  for(const j of state.jobs)if(j.pauseOrigin==="global"&&["pausing","paused"].includes(j.status)){j.status="queued";j.pauseOrigin=null;}
}
function tick(state) {
  state.tick++;
  let changed=false;
  for(const j of state.jobs){
    if(j.status==="pausing"){j.status="paused";changed=true;continue;}
    if(state.paused)continue;
    if(j.status==="queued"){j.status="running";changed=true;continue;}
    if(j.status==="running"&&state.tick%3===0){j.stage=Math.min(3,j.stage+1);if(j.stage===3)j.status="review";changed=true;}
  }
  return changed;
}
function decide(state,id,accepted) {
  const j=state.jobs.find(x=>x.id===id);if(!j||j.status!=="review")return false;
  j.status=accepted?"completed":"cancelled";j.decision=accepted?"accepted":"rejected";return true;
}
function view(state,tab,filter="",query="") {
  return state.jobs.filter(j=>(tab==="organized"?j.status==="completed":j.status!=="completed"&&j.status!=="cancelled")&&(!filter||j.status===filter||filter==="paused"&&j.status==="pausing")&&(!query||[j.name,...j.names].join(" ").toLocaleLowerCase().includes(query.toLocaleLowerCase())));
}
function ui(container) {
  const d=container.ownerDocument;
  function e(p,t,c,text){const n=d.createElement(t);if(c)n.className=c;if(text!==undefined)n.textContent=text;p.append(n);return n;}
  function button(p,label,fn,disabled=false,primary=false){const b=e(p,"button","mlf-button"+(primary?" mod-cta":""),label);b.type="button";b.disabled=disabled;b.addEventListener("click",()=>Promise.resolve().then(fn).catch(error=>{const n=e(p,"p","mlf-error",error.message);n.setAttribute("role","alert");}));return b;}
  function field(p,label,value,change,multi=false){const l=e(p,"label","mlf-field");e(l,"span","",label);const n=e(l,multi?"textarea":"input");n.value=value;n.addEventListener("input",()=>change(n.value));return n;}
  return {e,button,field};
}
function renderAI(body,plugin) {
  const {e,button,field}=ui(body),s=plugin.flowState;
  e(body,"h3","","AI 助手");e(body,"p","mlf-muted","只围绕选定资料分类、提炼和生成报告。");
  const modes=e(body,"div","mlf-tabs");for(const [id,label] of [["category","分类整理"],["experience","提炼经验"]]){const b=button(modes,label,()=>{setMode(s,id);plugin.updateStudio();});b.setAttribute("aria-pressed",String(s.mode===id));}
  const scope=plugin.collectionEntries.filter(x=>plugin.collectionSelection.has(x.id));
  e(body,"p","mlf-scope",scope.length?`仓库已选 ${scope.length} 项` :"尚未选资料 · 可直接用内置示例体验");
  for(const x of scope.slice(0,4))e(body,"div","mlf-source",x.input.name);if(scope.length>4)e(body,"small","mlf-muted",`另 ${scope.length-4} 项`);
  button(body,"到仓库选择资料",()=>plugin.openCollection());
  field(body,s.mode==="category"?"希望怎样分类？":"希望提炼什么经验？",s.goal,v=>s.goal=v,true).placeholder=s.mode==="category"?"例如：按项目分，教程只加标签；不确定的先留着":"例如：提炼这次复盘中有结果依据、可复用的做法";
  const conversation=e(body,"div","mlf-conversation");
  for(const m of s.conversation.filter(m=>m.mode===s.mode).slice(-4)){e(conversation,"strong","",m.role==="user"?"你的要求":"助手 · 示例回复");e(conversation,"p","",m.text);}
  button(body,"更新本次整理要求",()=>{
    if(!s.goal.trim())throw Error("先写下这次的分类或提炼要求。");
    s.conversation.push({mode:s.mode,role:"user",text:s.goal},{mode:s.mode,role:"assistant",text:s.mode==="category"?"示例：将按你描述的要求展示分类草案，优先已有分类；无法判断的保留待确认。未读取资料或调用模型。":"示例：先核对问题、做法与结果依据，再提出经验候选；没有结果依据的只记为待验证建议。"});plugin.updateStudio();
  });
  const actions=e(body,"div","mlf-actions");
  button(actions,s.mode==="category"?"生成分类建议（示例）":"生成经验候选（示例）",async()=>{
    if(!s.goal.trim())throw Error("请填写本次要求。");const currentScope=plugin.collectionEntries.filter(x=>plugin.collectionSelection.has(x.id));const j=add(s,s.mode,currentScope);
    s.focus=j.id;plugin.collectionPrefs.filter="pending";plugin.collectionStatus="";plugin.notifyCollection();await plugin.openCollection();s.message="示例任务已加入仓库，完成后在中栏确认。";plugin.updateStudio();
  },false,true);
  button(actions,"查看仓库待确认",()=>plugin.showReviews());
  const advanced=e(body,"details","mlf-section");e(advanced,"summary","","摘要与规则建议");
  e(advanced,"p","mlf-muted","摘要保留来源；规则只生成建议报告，不改 AGENTS，不自动晋升记忆。");
  for(const [kind,label]of [["report","生成综合报告示例"],["rules","生成规则建议示例"]])button(advanced,label,async()=>{const j=add(s,kind,scope);s.focus=j.id;await plugin.showReviews("");plugin.notifyCollection();});
  e(body,"p","mlf-muted","当前使用内置示例，不读取所选正文、不外发、不移动文件。正式接入后也由程序校验建议，再由你确认。");
  button(body,"模型与 Codex 设置",()=>plugin.openSettings());
  if(s.message){const status=e(body,"p","mlf-muted",s.message);status.setAttribute("role","status");}
}
function renderReview(body,plugin,j) {
  const {e,button}=ui(body), s=plugin.flowState;
  e(body,"h3","",j.name);e(body,"p","mlf-muted","交互示例 · 未调用模型，确认只更新示例状态。");
  if(j.names.length)e(body,"p","",`范围：${j.names.join("、")}`);
  if(j.kind==="category"){
    const table=e(body,"table","mlf-diff");const head=e(table,"tr");for(const title of ["资料","当前","建议"])e(head,"th","",title);
    const names=j.names.length?j.names:["示例：项目复盘.md","示例：整理教程.md"];
    for(const [i,name]of names.entries()){const tr=e(table,"tr");e(tr,"td","",name);e(tr,"td","","未分类");e(tr,"td","",i%3===2?"暂不分类 · 待补依据":"项目资料 · 标签：项目复盘");}
    e(body,"p","mlf-muted","此表演示建议的形式，不是对所选正文的分析；不会真的创建目录或移动笔记。");
  }else{
    j.draft??=plugin.Studio.report(j.kind==="experience"?"experience":j.kind==="rules"?"rules":"report","项目复盘");
    for(const [title,text]of j.draft.sections){const a=e(body,"details","mlf-report-section");a.open=["背景与问题","结果与依据","可复用经验","摘要","整理范围"].includes(title);e(a,"summary","",title);e(a,"p","",text);}
    if(j.kind==="experience")e(body,"p","mlf-muted","可读经验报告与正式记忆是两件事。本原型的批准不会写入正式 MemoryEntry。");
  }
  const a=e(body,"div","mlf-actions");
  if(j.status==="review"){
    button(a,j.kind==="experience"?"批准示例候选":"接受示例建议",()=>{decide(s,j.id,true);s.focus=null;plugin.notifyCollection();},false,true);
    button(a,"暂不接受",()=>{decide(s,j.id,false);s.focus=null;plugin.notifyCollection();});
  }
  if(j.draft){
    button(a,j.saved?"打开已保存报告":"确认保存示例报告",async()=>{
      if(j.saved){await plugin.Host.openNote(j.saved);return;}
      if(j.saving)return;j.saving=true;plugin.notifyCollection();
      try{const title=plugin.Prototype.safeName(j.draft.title),r=await plugin.Host.publish([{title:"示例-"+title,target:"MensLink 演示/报告/示例-"+title+".md",markdown:plugin.Studio.reportMarkdown(j.draft)}],{openRecord:false});j.saved=r.items[0].path;plugin.collectionFeedback="示例报告已保存，可点击打开；未创建正式记忆。";}
      finally{j.saving=false;plugin.notifyCollection();}
    },!!j.saving);
  }
  button(a,"收起详情",()=>{s.focus=null;plugin.notifyCollection();});
}
function renderSettings(container,plugin) {
  const {e,button,field}=ui(container);container.replaceChildren();container.classList.add("mlf-settings");
  e(container,"h2","","MensLink 开发版");e(container,"p","mlf-muted","连接和策略集中在这里；收集、分类、提炼在工作区进行。当前连接项为原型配置，不产生真实连接。");
  const settings=plugin.config.prototypePreferences={provider:"OpenAI 兼容接口",model:"",endpoint:"",budget:"5",include:"md, txt, pdf, 图片, 音视频, 表格",exclude:".env, 凭据文件, node_modules, .obsidian",...plugin.config.prototypePreferences};
  const save=()=>plugin.saveData(plugin.config);
  function section(title){const n=e(container,"section","mlf-settings-group");e(n,"h3","",title);return n;}
  let n=section("保存与收集");e(n,"p","","本轮固定保存到 MensLink 演示/资料；经验示例在 MensLink 演示/报告。原件保持原位，已有笔记不覆盖。");
  field(n,"包含类型（原型偏好）",settings.include,v=>settings.include=v);
  field(n,"排除项（原型偏好）",settings.exclude,v=>settings.exclude=v);e(n,"p","mlf-muted","范围选择仍以实际预览为准；此处偏好尚未驱动后端过滤。");
  n=section("AI 模型");field(n,"提供方",settings.provider,v=>settings.provider=v);field(n,"接口地址",settings.endpoint,v=>settings.endpoint=v).placeholder="https://你的提供方/v1";
  field(n,"模型名称",settings.model,v=>settings.model=v);field(n,"单任务预算（原型偏好）",settings.budget,v=>settings.budget=v);
  e(n,"p","mlf-muted","未连接模型。本原型不接收或保存 API 密钥，也不借用 Codex 登录。资料外发默认关闭。");
  n=section("Codex 只读接入");e(n,"p","","未接入。后续仅 search / fetch / status；授权范围与工具内 AI 分开，不自动开放整个 Vault。");
  n=section("收藏来源与同步");e(n,"p","","来源连接可选；当前未登录任何平台。新增收藏统一进入仓库；暂不配置定时联网。");
  n=section("隐私与维护");e(n,"p","","本地资料默认不外发；经验批准与规则应用分开。原型没有真实备份、恢复或删除操作。");
  e(n,"small","mlf-muted",`开发候选：${plugin.config.sourceSha?.slice(0,12)||"未绑定"} · 稳定版独立安装`);
  const status=e(container,"p","mlf-muted");status.setAttribute("role","status");
  button(container,"保存原型偏好",async()=>{await save();status.textContent="原型偏好已保存在本开发版；未建立连接或改变实际导入过滤。";},false,true);
}
module.exports={createState,setMode,add,seed,action,pauseAll,resumeAll,tick,decide,view,LABELS,STAGES,ACTIVE,renderAI,renderReview,renderSettings};
