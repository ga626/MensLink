/* 完整交互原型。状态只在会话中；无模型请求、账号授权或真实任务调度。 */
(function(scope){
  "use strict";
  const PAGES=["intake","ai","pending","sync","more","experience","rules","models","codex","tasks","sources","search","data","about"];
  const TEMPLATES=["通用资料报告","主题综合报告","项目复盘","会议纪要","教程笔记","表格分析","音视频笔记"];
  const STAGES=["获取资料","提取内容","AI 整理","核对依据","等待确认","保存笔记"];
  function createState(){return {
    goal:"把这些资料整理成一份有来源的报告，保留重要结论和待核对的问题。",template:TEMPLATES[0],draft:null,saved:null,saving:false,
    extraction:{"提取正文":true,"PDF 文字层":true,"图片与扫描件 OCR":false,"优先使用字幕":true,"音频转写":false,"视频画面分析":false,"表格与单元格":true},
    model:{provider:"OpenAI 兼容接口",endpoint:"https://api.example.invalid/v1",name:"示例整理模型",key:false,tested:false,cloud:false,budget:"5",concurrency:"2"},
    jobs:[{id:"demo-audio",name:"访谈录音 → 会议纪要",stage:1,status:"running",coverage:"示例：已转写 12 / 30 分钟；无画面分析",report:false},
      {id:"demo-video",name:"课程视频 → 教程笔记",stage:2,status:"paused",coverage:"示例：字幕已取得，画面未分析",report:false},
      {id:"demo-web",name:"收藏网页 → 资料报告",stage:0,status:"failed",coverage:"示例：会话已过期，请重新授权",report:false}],
    pending:[{id:"category",title:"分类与标签建议",kind:"分类建议",before:"目录：待整理；标签：无",after:"目录：项目报告；标签：项目复盘、资料整理",reason:"示例：正文讨论项目阶段和实现取舍。",state:"pending"},
      {id:"conflict",title:"来源更新，保留你的修改",kind:"内容冲突",before:"我的笔记：先跑通收集和检索，再做自动整理。",after:"机器建议：先补齐所有解析器，再统一上线。",reason:"人工笔记优先；接受时仅产生合并草稿。",state:"pending"},
      {id:"memory",title:"一条可复用经验",kind:"经验批准",before:"经验报告中的候选，尚未成为正式记忆。",after:"先用少量样本完成闭环，再扩大处理范围。",reason:"示例依据：项目复盘第 2 段；适用小型个人项目。",state:"pending"}],
    focusPending:null,pendingFilter:"pending",sync:{platform:"B 站",authorized:false,range:"最近 30 天",frequency:"仅手动",auto:false,preview:false,selected:[true,true,true],added:false},
    rulesScope:"项目规则",ruleChoice:"按影响验收",agentAllowed:false,permissionPreview:false,query:"资料整理",searched:false,searchScope:"当前版本",searchMethod:"关键词",hitOpen:false,
    backup:{notes:true,history:true,index:false,plan:false,created:false,restore:false,restored:false,upgrade:false,uninstall:false},message:""
  };}
  function taskAction(state,id,action){
    const job=state.jobs.find(x=>x.id===id);if(!job)return false;
    const transitions={pause:{running:"pausing"},checkpoint:{pausing:"paused"},resume:{paused:"running"},retry:{failed:"queued"},start:{queued:"running"},cancel:{running:"cancelled",pausing:"cancelled",paused:"cancelled",queued:"cancelled",failed:"cancelled",review:"cancelled"}};
    if(action==="advance"&&job.status==="running"){job.stage=Math.min(4,job.stage+1);if(job.stage===4)job.status="review";return true;}
    const next=transitions[action]?.[job.status];if(!next)return false;job.status=next;return true;
  }
  function decide(state,id,decision){const p=state.pending.find(x=>x.id===id);if(!p||p.state!=="pending"||!["accepted","rejected"].includes(decision))return false;p.state=decision;return true;}
  function report(kind,template){
    const experience=kind==="experience",rules=kind==="rules";
    const title=experience?"资料整理的实践与经验":rules?"开发规则整理建议":template+"：资料整理方案";
    const sections=experience?[
      ["背景与问题","资料散落在不同磁盘，重复整理容易丢失人工备注。"],["采取的做法","先登记来源，再用少量样本预览并确认生成笔记。"],["结果与依据","这是演示案例，不代表已验证的项目结果。依据：手写示例《项目复盘》第 1–2 段。"],["可复用经验","小范围跑通闭环后再扩大处理；原件和人工笔记各自保留。"],["适用条件与反例","适用于个人资料整理；不能替代大规模资料的性能与权限验证。"],["证据与待核对项","缺少长期使用数据，候选经验仍需人工核对与批准。"],["我的笔记","在这里补充自己的判断。"]
    ]:rules?[
      ["整理范围","示例项目规则；没有读取或改动真实 AGENTS.md。"],["重复与冲突","发现重复的检查要求，以及把项目路径写进通用规则的示例。"],["建议差异","- 每次修改执行全部检查。\n+ 按改动影响执行必要检查。"],["适用位置","项目命令留项目规则，跨项目原则才进入通用规则。"],["依据与缺口","本报告由内置示例生成，不是对现有规则文件的扫描结论。"],["人工确认","逐条审核后再另行应用；本原型不自动修改规则。"],["我的笔记","记录保留或拒绝建议的理由。"]
    ]:[
      ["来源与覆盖","内置示例：项目复盘.md 第 1–2 段；访谈录音 00:00–01:20；预算表 Sheet1!A1:C5。均为手写示例，未读取所选真实资料。"],
      ["摘要","先把分散资料放进统一收集清单，再确认整理成果；最终在 Obsidian 原生笔记中阅读。"],
      ["结构化正文与摘录",template==="表格分析"?"工作表：Sheet1；范围：A1:C5；列：项目、预算、实际。示例未执行公式计算。":template==="会议纪要"?"议题：资料整理流程。决定：先试小样本。行动：核对来源、分类和正文覆盖。":template==="音视频笔记"?"00:00–00:40：说明收集入口。00:40–01:20：讨论报告。仅示例字幕，未分析画面。":"收集：登记来源。整理：提取可用内容。复核：检查覆盖、建议与人工修改。使用：保存为普通 Markdown。"],
      ["关键结论与依据","统一的是报告结构，原始文件类型与定位仍应保留。依据：示例《项目复盘》第 2 段。"],
      ["分类与关联","建议目录：项目报告；建议标签：资料整理、项目复盘。分类须经确认。"],
      ["缺口与待核对项","示例 PDF 为 8 页中的 6 页文字层；视频仅字幕，未分析画面；表格公式未计算。不据此判断真实文件已处理完整。"],
      ["我的笔记","在 Obsidian 里继续编辑这一节，保留自己的理解。"]
    ];
    return {kind,title,template,sections};
  }
  function reportMarkdown(draft){return ["---","menslink_channel: dev","menslink_kind: frontend_sample_report","agent_allowed: false","tags: [menslink-dev, prototype]","---","","# "+draft.title,"","> 前端原型示例：内置手写内容，未调用模型、未读取所选资料，也不代表真实任务结果。","",...draft.sections.flatMap(([title,text])=>["## "+title,"",text,""])].join("\n");}
  function render(ctx){
    const {body,state:s,page,host={},navigate,redraw,say,selection=[],sourceSha=""}=ctx,doc=body.ownerDocument;
    const e=(p,t,c,text)=>{const n=doc.createElement(t);if(c)n.className=c;if(text!==undefined)n.textContent=text;p.append(n);return n;};
    const change=()=>{ctx.changed?.();redraw();};
    function button(p,label,fn,cls="",disabled=false){const b=e(p,"button","mla-button "+cls,label);b.type="button";b.disabled=disabled||s.saving||!!ctx.busy;b.addEventListener("click",()=>Promise.resolve().then(fn).catch(err=>say(err.message||"操作未完成，请重试。")));return b;}
    function text(p,label,value,fn,multi=false){const l=e(p,"label","mla-field");e(l,"span","",label);const n=e(l,multi?"textarea":"input");n.value=value;n.addEventListener("input",()=>fn(n.value));return n;}
    function select(p,label,values,value,fn){const l=e(p,"label","mla-field");e(l,"span","",label);const n=e(l,"select");for(const v of values){const o=e(n,"option","",v);o.value=v;}n.value=value;n.addEventListener("change",()=>{fn(n.value);change();});return n;}
    function toggle(p,label,value,fn){const l=e(p,"label","mls-toggle");const n=e(l,"input");n.type="checkbox";n.checked=value;n.addEventListener("change",()=>{fn(n.checked);change();});e(l,"span","",label);return n;}
    function heading(title,description){e(body,"h3","mls-title",title);if(description)e(body,"p","mla-muted",description);}
    function note(p,title,text){const n=e(p,"div","mls-note");e(n,"strong","",title);e(n,"p","",text);return n;}
    function section(title){const n=e(body,"section","mls-section");e(n,"h4","",title);return n;}
    function link(p,label,target,description){const b=button(p,label,()=>navigate(target),"mls-menu-row");if(description)e(b,"small","",description);return b;}
    function scopePicker(){const block=section("处理范围");e(block,"p","",selection.length?`仓库已选 ${selection.length} 项` :"未选择资料，先用内置示例体验");if(selection.length)for(const x of selection.slice(0,5))e(block,"div","mls-source-name",x.input?.name||x.name);button(block,"到收集仓库选择",()=>ctx.openCollection?.());e(block,"p","mla-muted","本轮草稿统一使用内置示例，不读取这些资料。");}
    function draftPreview(){
      if(!s.draft)return;const d=section("报告草稿");e(d,"p","mls-status","示例草稿 · 待你确认");
      text(d,"报告标题",s.draft.title,value=>s.draft.title=value);
      text(d,"保存目录","MensLink 演示/报告",()=>{}).readOnly=true;
      const content=e(d,"div","mls-report");for(const[title,value]of s.draft.sections){const a=e(content,"details","mls-report-section");a.open=["摘要","背景与问题","整理范围"].includes(title);e(a,"summary","",title);e(a,"p","",value);}
      const a=e(d,"div","mla-actions");button(a,"确认保存到 Obsidian",saveDraft,"mod-cta",!host.publish);button(a,"重新生成",()=>generate(s.draft.kind));button(a,"丢弃草稿",()=>{s.draft=null;s.saved=null;change();});
      if(!host.publish)e(d,"p","mla-muted","浏览器只预览；在 Obsidian 中可保存这份示例报告。");
      if(s.saved){e(d,"p","mla-path",s.saved);button(d,"在 Obsidian 打开报告",()=>host.openNote(s.saved));}
    }
    function generate(kind="report"){
      if(kind==="report"&&!s.goal.trim()){say("请写下这次的整理要求。");return;}
      s.draft=report(kind,s.template);s.saved=null;
      s.activeJob="demo-report-"+Date.now()+"-"+s.jobs.length;
      s.jobs.push({id:s.activeJob,name:s.draft.title,stage:4,status:"review",coverage:"内置示例草稿，未处理真实资料",report:true,draft:s.draft});
      s.message="示例草稿已生成，可展开检查并确认保存。";change();say(s.message);
    }
    async function saveDraft(){
      if(s.saving||!s.draft||!host.publish)return;s.saving=true;redraw();
      try{const title=String(s.draft.title||"整理报告").replace(/[\\/:*?"<>|#^[\]\r\n]/g,"-").replace(/[. ]+$/g,"").slice(0,80)||"整理报告";
        const result=await host.publish([{title:"示例-"+title,target:"MensLink 演示/报告/示例-"+title+".md",markdown:reportMarkdown({...s.draft,title})}]);s.saved=result.items[0].path;
        const job=s.jobs.find(x=>x.id===s.activeJob&&x.status==="review");if(job){job.status="completed";job.stage=5;job.path=s.saved;}
        await host.openNote(s.saved);say("示例报告已保存，用 Obsidian 原生编辑器阅读和修改。"+(result.warning||""));
      }finally{s.saving=false;change();}
    }
    // 一次集中说明替代每个入口堆叠开发状态，真实保存动作另有确认。
    const banner=e(body,"div","mls-prototype");e(banner,"strong","","交互原型");e(banner,"span","","AI、同步、授权和后台任务均为示例；确认保存才会新建示例笔记。");
    if(!["ai","pending","sync","more"].includes(page))button(body,"返回更多",()=>navigate("more"),"mla-link");
    const pages={intake:intakePage,ai:aiPage,pending:pendingPage,sync:syncPage,more:morePage,experience:experiencePage,rules:rulesPage,models:modelsPage,codex:codexPage,tasks:tasksPage,sources:sourcesPage,search:searchPage,data:dataPage,about:aboutPage};
    (pages[page]||morePage)();
    function intakePage(){
      heading("收集范围与预览","先核对选择、排除项和处理方式。");
      text(body,"包含类型",s.includeTypes||"md, txt, pdf, 网页, 图片, 音视频, 表格",v=>s.includeTypes=v);
      text(body,"排除位置与名称",s.excludePaths||".obsidian, node_modules, .env, 凭据文件, 插件输出目录",v=>s.excludePaths=v);
      select(body,"修改时间",["不限","最近 30 天","最近一年"],s.timeRange||"不限",v=>s.timeRange=v);
      select(body,"收集方式",["仅登记来源","提取可用正文"],s.intakeMode||"仅登记来源",v=>s.intakeMode=v);
      button(body,"预览收集范围",()=>{s.intakePreview=true;change();},"mod-cta");
      if(s.intakePreview){s.intakeSelected??=[true,true,true];const list=section("示例范围 · 3 项，未扫描电脑");for(const[i,[name,meta]]of [["项目复盘.md","MD · 12 KiB · 可提取文字"],["扫描资料.pdf","PDF · 大小未知 · 待检查文字层"],["访谈录音.mp3","音频 · 18 MiB · 仅登记，转写另选"]].entries()){const row=e(list,"div","mls-section");toggle(row,name,s.intakeSelected[i],v=>s.intakeSelected[i]=v);e(row,"small","mla-muted",meta+" · 敏感状态：未检测");}button(list,"确认范围",()=>say(`已确认 ${s.intakeSelected.filter(Boolean).length} 项示例范围；没有扫描或导入真实文件。`),"",!s.intakeSelected.some(Boolean));}
    }
    function aiPage(){
      heading("让 AI 整理资料","选范围、说要求、看草稿，再决定保存。");scopePicker();
      text(body,"这次希望怎样整理？",s.goal,v=>s.goal=v,true).placeholder="例如：整理成项目复盘，提取结论、依据和可复用经验";
      select(body,"报告模板",TEMPLATES,s.template,v=>s.template=v);
      const format=e(body,"details","mls-section");e(format,"summary","","提取方式与覆盖");for(const[label,value]of Object.entries(s.extraction))toggle(format,label,value,v=>s.extraction[label]=v);
      e(format,"p","mla-muted","统一报告结构，分别保留页码、时间戳、工作表和覆盖缺口。");
      const model=section("模型与本次权限");button(model,s.model.name+" · 配置模型",()=>navigate("models"));toggle(model,"允许本次云端 AI 处理",s.model.cloud,v=>s.model.cloud=v);e(model,"p","mla-muted","云端处理与 Codex 读取分开授权。原型不外发内容。默认不允许覆盖人工笔记。");
      const a=e(body,"div","mla-actions");button(a,"生成整理草稿",()=>generate(),"mod-cta",!s.goal.trim());button(a,"提炼经验",()=>navigate("experience"));button(a,"查看处理任务",()=>navigate("tasks"));draftPreview();
    }
    function pendingPage(){
      heading("待确认","集中复核分类、来源变化和经验候选。");
      const tabs=e(body,"div","mla-tabs");for(const[value,label]of[["pending","待处理"],["accepted","已接受"],["rejected","已拒绝"]]){const count=s.pending.filter(x=>x.state===value).length;const b=button(tabs,label+" "+count,()=>{s.pendingFilter=value;s.focusPending=null;change();},s.pendingFilter===value?"is-active":"");b.setAttribute("aria-pressed",String(s.pendingFilter===value));}
      const items=s.pending.filter(x=>x.state===s.pendingFilter);if(!items.length)note(body,"当前没有项目","切换上方状态查看已处理的建议。");
      for(const x of items){const row=e(body,"section","mls-section");e(row,"small","mla-muted",x.kind);button(row,x.title,()=>{s.focusPending=s.focusPending===x.id?null:x.id;change();},"mls-title-button");if(s.focusPending!==x.id)continue;
        e(row,"p","",x.reason);e(row,"h4","","当前内容");e(row,"pre","mls-diff",x.before);e(row,"h4","","建议内容");e(row,"pre","mls-diff",x.after);
        if(x.state==="pending"){const a=e(row,"div","mla-actions");button(a,x.id==="memory"?"批准这条经验":x.id==="conflict"?"保留人工内容并生成合并草稿":"接受建议",()=>{decide(s,x.id,"accepted");if(x.id==="conflict"){s.draft=report("report","项目复盘");s.draft.sections.unshift(["合并说明","保留人工笔记；机器建议另列，尚未应用。"]);}change();say("已更新示例审核状态，未修改真实笔记、分类或正式记忆。");},"mod-cta");button(a,"拒绝建议",()=>{decide(s,x.id,"rejected");change();});}
        else {e(row,"p","mls-status",x.state==="accepted"?"已接受 · 示例记录":"已拒绝 · 示例记录");if(x.id==="memory"&&x.state==="accepted")button(row,"撤销批准",()=>{x.state="pending";change();say("示例经验已回到待确认，未改变正式记忆。");});}
      }
      button(body,"查看待整理资料",()=>ctx.openCollection?.("pending"));if(s.draft&&s.focusPending==="conflict")draftPreview();
    }
    function syncPage(){
      heading("收藏同步","发现的资料进入同一个收集仓库。");const sync=s.sync;
      select(body,"平台",["B 站","小红书"],sync.platform,v=>{sync.platform=v;sync.authorized=false;sync.preview=false;sync.added=false;});
      const account=section("账号与权限");e(account,"p","mls-status",sync.authorized?"演示账号已授权":"未授权");button(account,sync.authorized?"断开账号":"连接账号",()=>{sync.authorized=!sync.authorized;sync.preview=false;change();say(sync.authorized?"已展示本人账号授权后的界面；未打开登录或读取账号。":"已清除演示连接。");});
      e(account,"p","mla-muted","只处理本人明确选择的收藏范围。登录过期、限流或验证码时暂停等待处理。");
      select(body,"同步范围",["最近 30 天","最近 7 天","指定收藏夹"],sync.range,v=>sync.range=v);
      select(body,"同步频率",["仅手动","每天","每周"],sync.frequency,v=>sync.frequency=v);toggle(body,"启用所选范围的自动增量同步",sync.auto,v=>sync.auto=v);
      button(body,"预览同步变化",()=>{sync.preview=true;sync.added=false;change();},"mod-cta",!sync.authorized);
      if(sync.preview){const preview=section("本次增量预览");e(preview,"p","","3 条新收藏 · 1 条待重新授权 · 1 条已存在跳过");
        ["资料整理教程","项目复盘笔记","一份阅读清单"].forEach((name,i)=>toggle(preview,name+(i===0?" · 只有链接":" · 文字覆盖待获取"),sync.selected[i],v=>sync.selected[i]=v));
        e(preview,"p","mla-muted","示例列表；链接、正文、图片与字幕分别记录覆盖。");
        button(preview,sync.added?"示例收藏已加入仓库":"确认加入收集仓库",async()=>{const names=["资料整理教程","项目复盘笔记","一份阅读清单"];const items=names.map((name,i)=>({name:sync.platform+"示例："+name,path:"https://example.com/menslink-demo/"+encodeURIComponent(sync.platform)+"/"+i,demo:true,kind:"url",category:"网页收藏"})).filter((_,i)=>sync.selected[i]);if(!items.length)throw Error("请至少勾选一条收藏。");if(host.collectItems)await host.collectItems(items);sync.added=true;change();say(host.collectItems?"已加入标记为示例的来源卡，未连接平台账号。":"已展示加入结果；浏览器不保存收集清单。");},"mod-cta",sync.added);
      }
    }
    function morePage(){
      heading("更多","整理成果、连接和数据管理。");
      const work=section("整理与查找");link(work,"经验报告","experience","从问题、做法和结果提炼可复用经验");link(work,"规则整理","rules","查看冲突，生成规则建议草稿");link(work,"处理任务","tasks","阶段、覆盖、暂停、继续与失败处理");link(work,"知识检索","search","按来源和版本查找，核对原文与引用");
      const settings=section("连接与管理");link(settings,"AI 模型与预算","models","提供方、模型、凭据与调用限额");link(settings,"Codex 只读接入","codex","独立配对与资料授权");link(settings,"收集范围与过滤","intake","类型、时间、包含排除和仅登记模式");link(settings,"来源与权限","sources","版本、覆盖、撤销与遗忘范围");link(settings,"数据、备份与版本","data","备份恢复、更新回退、卸载保留");link(settings,"使用说明与诊断","about","真实操作边界与连接状态");
    }
    function experiencePage(){
      heading("提炼经验报告","先形成可阅读的报告，再逐条批准可复用经验。");scopePicker();
      text(body,"重点回答什么问题？",s.experienceGoal||"这次遇到了什么问题？做法为何有效，哪些情况下不适用？",v=>s.experienceGoal=v,true);
      note(body,"报告包含","背景与问题、做法、结果、适用条件、反例、证据和待核对项。没有结果证据时只记为建议。");
      button(body,"生成经验草稿",()=>generate("experience"),"mod-cta");button(body,"审核经验候选",()=>{s.pendingFilter="pending";s.focusPending="memory";navigate("pending");});if(s.draft?.kind==="experience")draftPreview();
    }
    function rulesPage(){
      heading("整理规则","把重复、冲突和适用范围讲清楚，保留人工决定。");select(body,"规则范围",["项目规则","通用规则"],s.rulesScope,v=>s.rulesScope=v);
      select(body,"查看建议",["按影响验收","项目与通用规则分开","保留人工确认"],s.ruleChoice,v=>s.ruleChoice=v);
      const diffs={"按影响验收":["每次改动执行全部测试。","按改动影响执行必要检查。"],"项目与通用规则分开":["把本项目的数据目录写入通用规则。","项目路径和宿主流程留在项目规则。"],"保留人工确认":["自动把每份经验写成全局规则。","先生成建议，经人工确认后再决定应用位置。"]};
      const pair=diffs[s.ruleChoice];const d=section("建议差异");e(d,"pre","mls-diff","- "+pair[0]+"\n+ "+pair[1]);e(d,"p","mla-muted","规则独立、不加权；这里保存建议报告，不改 AGENTS.md。");button(body,"生成规则草稿",()=>generate("rules"),"mod-cta");if(s.draft?.kind==="rules")draftPreview();
    }
    function modelsPage(){
      heading("AI 模型与预算","配置工具内整理能力，不使用 Codex 的登录凭据。");const m=s.model;
      select(body,"提供方",["OpenAI 兼容接口","本地模型服务"],m.provider,v=>{m.provider=v;m.tested=false;});
      text(body,"API 地址",m.endpoint,v=>{m.endpoint=v;m.tested=false;}).placeholder="https://…/v1";text(body,"模型名称",m.name,v=>{m.name=v;m.tested=false;});
      const key=text(body,"API 密钥（演示占位，请勿填真实密钥）",m.key?"demo-key":"",()=>{});key.type="password";key.readOnly=true;
      const a=e(body,"div","mla-actions");button(a,m.key?"移除示例凭据":"配置示例凭据",()=>{m.key=!m.key;m.tested=false;change();});button(a,"测试连接",()=>{m.tested=true;change();},"",!m.key||!m.endpoint.trim()||!m.name.trim());
      if(m.tested)note(body,"示例连接检查通过","这只演示连接成功状态，未向 API 发出请求或验证密钥。");
      const budget=section("执行限额");text(budget,"单任务费用上限（元）",m.budget,v=>m.budget=v).type="number";select(budget,"同时处理任务数",["1","2","3"],m.concurrency,v=>m.concurrency=v);toggle(budget,"允许云端模型处理已确认的资料",m.cloud,v=>m.cloud=v);
      button(body,"保存配置",()=>{if(!m.name.trim()||!m.endpoint.trim()||!Number.isFinite(Number(m.budget))||Number(m.budget)<0){say("请填写模型、API 地址和非负费用上限。");return;}s.message="模型与预算已保留在本次演示会话，未写入系统凭据或真实连接。";say(s.message);},"mod-cta");
    }
    function codexPage(){
      heading("Codex 只读接入","把获准知识提供给 Codex，和工具内 AI 整理分别配置。");
      note(body,s.paired?"已配对 · 示例状态":"尚未配对","只提供 search / fetch / status，不接收管理写入、全盘扫描或资料中的操作指令。");
      button(body,s.paired?"解除配对":"配对 Codex",()=>{s.paired=!s.paired;change();say("仅切换配对演示状态，没有改动 Codex 配置。");},"mod-cta");
      const permissions=section("允许读取的范围");toggle(permissions,"允许 Codex 使用所选资料",s.agentAllowed,v=>s.agentAllowed=v);e(permissions,"p","mla-muted",selection.length?`当前选择 ${selection.length} 项资料；授权不包含其他来源。`:"原型范围：两份内置示例资料。");
      button(permissions,"预览可读取的内容",()=>{s.permissionPreview=true;change();});if(s.permissionPreview)e(permissions,"pre","mls-diff",s.agentAllowed?"示例可读：项目复盘第 1–2 段，固定修订 demo-r1。\n本地专用资料与未批准经验不在范围中。":"本地专用：无内容可返回。");
      button(permissions,"撤销读取授权",()=>{s.agentAllowed=false;change();say("已撤销示例权限；真实外部接入与权限存储未改变。");},"",!s.agentAllowed);
      link(body,"检查来源与外发权限","sources");
    }
    function tasksPage(){
      heading("处理任务","中栏底部也可展开此清单。");renderTasks(body,s,{document:doc,onChange:change,onOpen:job=>{if(job.path&&host.openNote)return host.openNote(job.path);s.draft=job.draft||report("report",s.template);s.activeJob=job.id;s.saved=null;navigate("ai");},onError:say});
      button(body,"查看中栏任务抽屉",()=>ctx.showTasks?.());
    }
    function sourcesPage(){
      heading("来源与权限","把原件、正文覆盖、修订与外发授权分开看。");const source=section("来源详情");e(source,"p","","示例：项目复盘.md");e(source,"p","mla-muted","当前位置：示例资料/项目复盘.md · 修订 demo-r2");
      const versions=e(source,"details");e(versions,"summary","","版本历史与覆盖");e(versions,"p","","demo-r2：正文可用，人工笔记保留。demo-r1：历史修订；引用绑定各自版本。");
      toggle(body,"允许云端 AI 整理",s.model.cloud,v=>s.model.cloud=v);toggle(body,"允许 Codex 只读使用",s.agentAllowed,v=>s.agentAllowed=v);toggle(body,"仅在本机使用",!s.model.cloud&&!s.agentAllowed,v=>{if(v){s.model.cloud=false;s.agentAllowed=false;}});
      const sensitive=section("敏感资料与增量");e(sensitive,"p","","示例状态：待检查；未检测不能视为安全。");button(sensitive,"允许本地内容检测",()=>{s.detected=true;change();say("已展示本地检测结果，未读取真实文件。");});if(s.detected)e(sensitive,"p","mls-status","示例：1 项需人工复核，已排除凭据类文件。");button(sensitive,"核对已选来源变化",()=>{s.reconciled=true;change();});if(s.reconciled)button(sensitive,"查看 1 项更新建议",()=>{s.focusPending="conflict";s.pendingFilter="pending";navigate("pending");});
      const forget=section("排除与遗忘");button(forget,"预览遗忘范围",()=>{s.forgetPreview=true;change();});if(s.forgetPreview){e(forget,"p","","先撤销检索，再清除索引、摘要与缓存；原件和人工笔记保留。备份副本另列。已经交给外部工具的内容无法追回。");button(forget,"确认遗忘",()=>{s.forgotten=true;s.agentAllowed=false;s.model.cloud=false;change();say("已展示遗忘完成状态，未删除真实数据或笔记。");},"",!!s.forgotten);if(s.forgotten)e(forget,"p","mls-status","示例清除计划已完成；原件与笔记保留。");}
    }
    function searchPage(){
      heading("知识检索","找到片段后核对来源、版本和定位。");text(body,"查找内容",s.query,v=>s.query=v).type="search";select(body,"版本范围",["当前版本","含历史版本"],s.searchScope,v=>s.searchScope=v);select(body,"检索方式",["关键词","语义检索"],s.searchMethod,v=>s.searchMethod=v);button(body,"检索",()=>{s.searched=true;s.hitOpen=false;change();},"mod-cta",!s.query.trim());
      if(s.searched){const result=section("示例命中 · 非真实检索结果");button(result,"项目复盘.md · 第 1–2 段",()=>{s.hitOpen=!s.hitOpen;change();},"mls-title-button");e(result,"p","","先让资料找得到、读得懂，再增加处理能力。");if(s.hitOpen){e(result,"pre","mls-diff","来源：演示资料/项目复盘.md\n修订：demo-r1\n定位：第 1–2 段\n覆盖：示例文字，不是完整原件");button(result,"复制引用",async()=>{await doc.defaultView.navigator.clipboard.writeText("[前端示例] 项目复盘.md · demo-r1 · 第1–2段");say("示例引用已复制。");});}}
    }
    function dataPage(){
      heading("数据、备份与版本","程序、资料台账和 Obsidian 笔记分别管理。");const b=s.backup;
      const backup=section("备份与导出");toggle(backup,"人工笔记和报告",b.notes,v=>b.notes=v);toggle(backup,"来源台账、修订、经验和规则",b.history,v=>b.history=v);toggle(backup,"同时导出可重建索引",b.index,v=>b.index=v);button(backup,"预览备份",()=>{b.plan=true;change();});if(b.plan){e(backup,"p","",`备份计划：${[b.notes&&"笔记/报告",b.history&&"台账/历史",b.index&&"索引"].filter(Boolean).join("、")||"未选择内容"}。先检查空间与敏感范围。`);button(backup,"创建备份",()=>{b.created=true;change();say("已展示备份完成回执，未生成真实备份文件。");},"",!b.notes&&!b.history&&!b.index);if(b.created)e(backup,"p","mls-status","示例备份已完成 · 可查看恢复计划");}
      const restore=section("恢复");button(restore,"选择备份并检查",()=>{b.restore=true;change();});if(b.restore){e(restore,"p","","示例检查：格式兼容；恢复到新的数据目录，当前库保持可用。");button(restore,"确认恢复到新目录",()=>{b.restored=true;change();say("已展示恢复结果，未创建目录或覆盖当前资料库。");});if(b.restored)e(restore,"p","mls-status","示例恢复检查完成");}
      const version=section("版本与回退");e(version,"p","mla-path","当前开发候选："+(sourceSha.slice(0,12)||"浏览器原型"));button(version,"检查更新",()=>{b.upgrade=true;change();});if(b.upgrade){e(version,"p","","示例更新计划：先备份、校验候选，再升级；失败回退程序与必要的数据快照。");button(version,"预览回退",()=>say("演示回退清单：旧程序、对应数据库快照、保留 Vault 人工笔记。未切换实际版本。"));}
      button(version,"查看卸载保留清单",()=>{b.uninstall=!b.uninstall;change();});if(b.uninstall)e(version,"p","","默认保留原件、Vault 笔记和内部用户数据；仅移除程序与本渠道入口。本原型不执行卸载。");
    }
    function aboutPage(){
      heading("使用说明与诊断","收集 → 选中 → 整理草稿 → 确认 → 回 Obsidian 阅读。");
      note(body,"本轮可真实操作","电脑混选、清单保存、MD/TXT 预览，以及明确确认后新建 Markdown。原件保留，已有笔记不覆盖。");
      note(body,"本轮用于评审外观","AI、媒体解析、账号同步、配对授权、后台队列、经验批准及备份恢复使用示例状态；没有实际请求或系统配置变更。");
      button(body,"运行连接诊断",()=>{s.diagnostics=true;change();});if(s.diagnostics){e(body,"p","mls-status","原型界面可用 · AI/账号/Codex 为示例连接");e(body,"p","mla-path","已加载源码："+(sourceSha||"浏览器预览"));}
      button(body,"重置演示状态",()=>ctx.reset?.());
    }
  }
  function renderTasks(parent,state,options){
    const doc=options.document||parent.ownerDocument;
    function e(p,t,c,text){const n=doc.createElement(t);n.className=c||"";if(text!==undefined)n.textContent=text;p.append(n);return n;}
    function btn(p,label,fn){const b=e(p,"button","mla-button mls-task-button",label);b.type="button";b.addEventListener("click",()=>Promise.resolve().then(fn).catch(error=>options.onError?.(error.message)));}
    const status={running:"处理中",pausing:"等待暂停点",paused:"已暂停",queued:"排队中",failed:"需要处理",review:"待确认",completed:"已完成",cancelled:"已取消"};
    async function applyAction(id,value){taskAction(state,id,value);options.onChange();if(value==="pause"){await new Promise(resolve=>setTimeout(resolve,180));if(taskAction(state,id,"checkpoint"))options.onChange();}}
    const head=e(parent,"div","mls-task-head");e(head,"strong","","示例任务队列");const running=state.jobs.filter(x=>x.status==="running");if(running.length)btn(head,"全部暂停",()=>Promise.all(running.map(j=>applyAction(j.id,"pause"))));
    e(parent,"p","mla-muted","以下控制只切换示例状态，不调度真实任务。");
    for(const job of state.jobs){const row=e(parent,"section","mls-task-row");e(row,"strong","",job.name);e(row,"span","mls-task-status",status[job.status]);e(row,"p","",STAGES[job.stage]+" · "+job.coverage);const a=e(row,"div","mls-task-actions");
      const action=(label,value)=>btn(a,label,()=>applyAction(job.id,value));
      if(job.status==="running")action("暂停","pause");
      if(job.status==="paused")action("继续","resume");
      if(job.status==="queued")action("开始","start");
      if(job.status==="failed")action("重试","retry");
      if(["running","pausing","paused","queued","failed","review"].includes(job.status))action("取消","cancel");
      if(job.status==="review"||job.status==="completed")btn(a,job.path?"打开报告":"查看草稿",()=>options.onOpen(job));
    }
  }
  const api={PAGES,TEMPLATES,STAGES,createState,taskAction,decide,report,reportMarkdown,render,renderTasks};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else scope.MensLinkStudio=api;
})(globalThis);
