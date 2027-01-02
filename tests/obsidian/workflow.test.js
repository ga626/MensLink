"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const ui=require("../../integrations/obsidian/assistant");
const {renderSettings}=require("../../integrations/obsidian/workflow");
const RefinementUI=require("../../integrations/obsidian/refinement");

function surface(){
 const doc={createElement:tag=>({tag,children:[],events:{},dataset:{},style:{setProperty(){}},ownerDocument:doc,classList:{add(){}},append(n){n.parent=this;this.children.push(n);},replaceChildren(...items){this.children=[];items.forEach(n=>this.append(n));},setAttribute(k,v){this[k]=v;},addEventListener(k,f){this.events[k]=f;},contains(n){return nodes(this).includes(n);},closest(){return this.dataset.id?this:this.parent?.closest()||null;},querySelectorAll(selector){return nodes(this).filter(n=>selector==='[data-focus]'?n.dataset.focus:selector.startsWith('.')?(n.className||'').split(' ').includes(selector.slice(1)):false);},querySelector(selector){return this.querySelectorAll(selector)[0];},focus(){doc.activeElement=this;},remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}})};
 return doc.createElement("section");
}
const nodes=root=>[root,...root.children.flatMap(nodes)];
const button=(root,label)=>{const b=nodes(root).find(n=>n.tag==="button"&&n.textContent===label);assert(b,label);return b;};
const text=root=>nodes(root).map(n=>n.textContent||"").join("\n");

test("AI 入口可打开，未接通模型只显示状态，设置入口真实跳转",async()=>{
 const root=surface();let settings=0;const state=ui.createState();
 ui.mount(root,{state,host:{collectItems:async()=>{}},plugin:{openSettings(){settings++;}}});
 await button(root,"AI 助手").events.click();
 assert.match(text(root),/暂不可用/);assert.match(text(root),/尚未接入模型/);
 assert.doesNotMatch(text(root),/生成.*草稿|示例|体验流程|全部暂停/);
 await button(root,"查看连接状态").events.click();assert.equal(settings,1);
 await button(root,"收集资料").events.click();assert.match(text(root),/浏览电脑资料/);
});

test("空仓库不注入预置资料，粘贴来源保留用户输入并交给真实收集接口",async()=>{
 const root=surface(),state=ui.createState();let saved=[];
 ui.mount(root,{state,host:{async collectItems(items){saved=items;}},plugin:{openSettings(){}}});
 assert.equal(state.items.length,0);assert.doesNotMatch(text(root),/示例|体验流程/);
 await button(root,"粘贴文字").events.click();
 const fields=nodes(root).filter(n=>["input","textarea"].includes(n.tag));
 fields[0].value="我的整理资料";fields[0].events.input();
 fields[1].value="我明确粘贴的内容。";fields[1].events.input();
 await button(root,"加入整理清单").events.click();
 assert.equal(state.items.length,1);assert.equal(state.items[0].text,"我明确粘贴的内容。");
 await button(root,"加入并整理").events.click();
 assert.equal(saved.length,1);assert.equal(saved[0].name,"我的整理资料");assert.equal(state.items.length,0);
});

test("设置仅为已实现的自动草稿提供配置，模型和Codex不伪造连接",()=>{
 const root=surface();let writes=0;renderSettings(root,{config:{},RefinementUI,Refinement:{autoSettings:()=>({enabled:false,folder:"",action:"experience",maxFiles:20})},saveData(){writes++;}});
 assert.match(text(root),/尚未接入模型/);assert.ok(text(root).includes("MensLink/收集/已整理"));
 assert.ok(button(root,"保存自动草稿设置"));assert.doesNotMatch(text(root),/连接成功|API Key/);
 assert.equal(writes,0);
});

test("中栏添加复用正常收集接口，完成后才返回；不出现重复导航",async()=>{
 const root=surface(),state=ui.createState();state.source="粘贴文字";state.items=[{name:"真实摘录",kind:"paste",path:"paste/test",text:"合成测试正文",selected:true}];let saved=[],returned=false;
 ui.mount(root,{state,embedded:true,host:{async collectItems(items){saved=items;}},onCollected(){assert.equal(state.busy,false);returned=true;}});
 assert.doesNotMatch(text(root),/AI 助手|打开收集仓库|交互原型/);
 await button(root,"加入并整理").events.click();assert.equal(saved[0].text,"合成测试正文");assert.equal(returned,true);
});

function collectionSurface(filter="pending"){
 const root=surface(),calls=[],listeners=new Set();
 const entry={id:"old",input:{name:"旧记录.md",path:"D:/synthetic/旧记录.md",kind:"file"},created_at:"2026-10-20",note_paths:["MensLink/资料/旧记录.md"]};
 const plugin={collectionPrefs:{filter,sort:"time",group:"none",layout:"list",size:160},collectionSelection:new Set(),collectionEntries:[entry],collectionListeners:listeners,prototypeState:ui.createState(),saveCollectionPrefs(){},Refinement:{tasks:[]},CollectionQueue:{tasks:[],state:()=>filter==="organized"?"completed":"legacy_pending",latest:()=>null,request:()=>null,states:{},async all(action){calls.push(action);},async start(){calls.push("start");}},async beginRefinement(action){calls.push(action);}};
 const mounted=require("../../integrations/obsidian/collection").mount(root,plugin,()=>{});
 const find=label=>nodes(root).find(n=>n.tag==="button"&&nodes(n).map(x=>x.textContent||"").join("")===label);
 return {root,plugin,calls,mounted,find,listeners};
}
test("全部继续只恢复执行队列，不隐式读取旧收集记录",async()=>{
 const {find,calls,plugin,mounted}=collectionSurface();plugin.CollectionQueue.paused=true;mounted.render();await find("全部继续").events.click();assert.deepEqual(calls,["resume"]);
});

test("原件关联先核对再确认；通知保留新位置，编辑后旧预览作废",async()=>{
 const {root,plugin,mounted,find,listeners}=collectionSurface("organized");const calls=[];
 plugin.Host={async previewRelink(entry,p){calls.push(["preview",p]);return {collection_id:entry.id,new_path:p};},async confirmRelink(plan){calls.push(["confirm",plan.new_path]);}};
 await find("旧记录.md").events.click();await find("重新关联原件").events.click();assert.equal(calls.length,0);assert.equal(find("确认关联"),undefined);
 let input=nodes(root).find(n=>n.dataset.focus==="relink-path-old");input.value="D:/synthetic/新位置.md";input.events.input();for(const fn of listeners)fn();input=nodes(root).find(n=>n.dataset.focus==="relink-path-old");assert.equal(input.value,"D:/synthetic/新位置.md");
 await find("核对新文件").events.click();assert.deepEqual(calls,[["preview","D:/synthetic/新位置.md"]]);assert(find("确认关联"));
 input=nodes(root).find(n=>n.dataset.focus==="relink-path-old");input.value="D:/synthetic/再选位置.md";input.events.input();assert.equal(find("确认关联"),undefined);
 await find("核对新文件").events.click();await find("确认关联").events.click();assert.deepEqual(calls[2],["confirm","D:/synthetic/再选位置.md"]);assert.match(text(root),/原件位置已更新/);
});

test("关联拒绝在行内显示并移走旧确认；取消保留收集记录",async()=>{
 const {root,plugin,find}=collectionSurface("organized");let writes=0;plugin.Host={async previewRelink(){throw Error("新文件与已入库原件的字节内容不同");},async confirmRelink(){writes++;}};
 await find("旧记录.md").events.click();await find("重新关联原件").events.click();const input=nodes(root).find(n=>n.dataset.focus==="relink-path-old");input.value="D:/synthetic/错误.md";input.events.input();await find("核对新文件").events.click();assert.match(text(root),/字节内容不同/);assert(nodes(root).some(n=>n.role==="alert"));assert.equal(find("确认关联"),undefined);
 await find("取消关联").events.click();assert.equal(writes,0);assert.equal(plugin.collectionEntries.length,1);assert.equal(find("核对新文件"),undefined);
});
test("已整理笔记快捷进入共享提炼创建器，显示设置收起到视图菜单",async()=>{
 const {root,plugin,calls,mounted,find}=collectionSurface("organized");plugin.collectionSelection.add("old");mounted.render();await find("提炼经验").events.click();assert.deepEqual(calls,["experience"]);assert.equal(find("全部继续"),undefined);assert(nodes(root).some(n=>n.tag==="details"&&n.className==="mlc-view-menu"));
});
test("队列通知不重建添加表单，保留未提交输入和光标",()=>{
 const {root,plugin,mounted,listeners}=collectionSurface();let mounts=0;plugin.Prototype={mount(container){mounts++;const input=container.ownerDocument.createElement("textarea");container.append(input);return{dispose(){}};}};plugin.collectionAdding=true;mounted.render();const field=nodes(root).find(n=>n.tag==="textarea");field.value="尚未加入的摘录";field.focus();for(const listener of listeners)listener();assert.equal(mounts,1);assert.equal(root.ownerDocument.activeElement,field);assert.equal(field.value,"尚未加入的摘录");
});

test("真实助手首次挂载同步通知父工作台时不会递归重建",()=>{
 const {root,plugin,mounted,listeners}=collectionSurface();let notifications=0;plugin.Prototype=ui;plugin.Host={collectItems:async()=>{},changed(){notifications++;for(const listener of listeners)listener();}};plugin.collectionAdding=true;mounted.render();assert.equal(notifications,1);assert.match(text(root),/浏览电脑资料/);assert.equal(nodes(root).filter(n=>(n.className||'').includes('is-embedded')).length,1);
});

function assistantSurface(page="ai"){
 const root=surface(),calls=[],listeners=new Set();
 const plugin={RefinementUI,refinementContextPath:"测试资料/笔记.md",collectionEntries:[],collectionSelection:new Set(),collectionListeners:listeners,CollectionQueue:{tasks:[]},
  Refinement:{tasks:[],async preflight(scope){calls.push(["preflight",scope]);return {scope,manifest:scope.paths.map(path=>({path})),bytes:80,skipped:[],blocked:false,message:"只检查范围，尚未读取正文。"};},async create(pre,options){calls.push(["create",pre,options]);const t={id:"shared-task",state:"review",payload:{...options,scope:pre.scope,title:"真实任务",manifest:pre.manifest,index:pre.manifest.length}};this.tasks.push(t);return t;},async control(id,action){calls.push([action,id]);}},
  async openRefinementTask(id){calls.push(["open-task",id]);},async beginCollect(){calls.push(["collect"]);},async openCollection(){calls.push(["collection"]);},openSettings(){calls.push(["settings"]);},async openRefinement(){calls.push(["refinement"]);}};
 const mounted=ui.mountWorkbench(root,plugin);
 mounted.state.page=page;mounted.render();
 return {root,plugin,calls,mounted,listeners};
}

test("右侧助手默认不读取资料，未接通能力可发现，显式确认才创建共享任务",async()=>{
 const {root,plugin,calls,mounted}=assistantSurface();
 assert.deepEqual(calls,[]);assert.match(text(root),/测试资料\/笔记.md/);assert.match(text(root),/收藏同步|独立规则整理|备份恢复|Codex/);
 await button(root,"预检范围").events.click();assert.equal(calls.length,1);assert.equal(calls[0][0],"preflight");assert.equal(plugin.Refinement.tasks.length,0);
 const confirm=button(root,"确认范围并创建任务");await Promise.all([confirm.events.click(),confirm.events.click()]);assert.equal(plugin.Refinement.tasks.length,1);
 assert.equal(calls.filter(x=>x[0]==="create").length,1);assert.equal(calls.find(x=>x[0]==="create")[2].provider,"local");
 await button(root,"在中栏审阅草稿").events.click();assert.deepEqual(calls.at(-1),["open-task","shared-task"]);assert.equal(plugin.Refinement.tasks.length,1);
 plugin.Refinement.tasks[0].state="paused";mounted.render();await button(root,"继续任务").events.click();assert.deepEqual(calls.at(-1),["resume","shared-task"]);
});

test("右侧预检绑定笔记范围；切换笔记或仓库选择后旧确认不能提交",async()=>{
 const {root,plugin,calls,listeners}=assistantSurface();
 await button(root,"预检范围").events.click();const stale=button(root,"确认范围并创建任务");
 plugin.refinementContextPath="测试资料/另一篇.md";for(const listener of listeners)listener();
 assert.equal(plugin.assistantUI.preflight,null);await stale.events.click();assert.match(text(root),/范围已变化/);assert.equal(calls.filter(x=>x[0]==="create").length,0);
 const select=nodes(root).find(n=>n.tag==="select"&&n.dataset.focus==="assistant-处理范围");select.value="selection";select.events.change();assert.equal(button(root,"预检范围").disabled,true);
 plugin.collectionEntries=[{id:"one",state:"organized",note_paths:["测试资料/已整理.md"]}];plugin.collectionSelection.add("one");for(const listener of listeners)listener();
 await button(root,"预检范围").events.click();assert.deepEqual(calls.at(-1)[1].paths,["测试资料/已整理.md"]);
 plugin.collectionSelection.clear();for(const listener of listeners)listener();assert.equal(plugin.assistantUI.preflight,null);
});

test("异步预检期间范围变化不会接受旧结果；失败可重试，卸载移除订阅",async()=>{
 const {root,plugin,mounted,listeners}=assistantSurface();let release;
 plugin.Refinement.preflight=()=>new Promise(resolve=>release=resolve);
 const pending=button(root,"预检范围").events.click();plugin.refinementContextPath="测试资料/新笔记.md";release({manifest:[],skipped:[],bytes:0});await pending;
 assert.equal(plugin.assistantUI.preflight,null);assert.match(text(root),/重新预检范围/);assert.equal(plugin.assistantUI.busy,false);
 assert.equal(listeners.size,2);mounted.dispose();assert.equal(listeners.size,0);
});

test("双入口默认显示三类收集来源，切页及队列通知保留未提交正文与焦点",async()=>{
 const {root,plugin,calls,listeners,mounted}=assistantSurface("import");
 plugin.Host={};
 await button(root,"粘贴文字").events.click();
 const field=nodes(root).find(n=>n.tag==="textarea"&&n.dataset.focus==="collect-粘贴文字");
 field.value="尚未提交的真实输入";field.events.input();field.focus();
 for(const listener of listeners)listener();
 assert.equal(root.ownerDocument.activeElement,field);assert.equal(plugin.prototypeState.text,field.value);
 await button(root,"AI 助手").events.click();assert.equal(plugin.assistantUI.page,"ai");
 await button(root,"收集资料").events.click();assert.equal(plugin.assistantUI.page,"import");
 assert.equal(nodes(root).find(n=>n.dataset.focus==="collect-粘贴文字"),field);
 assert.equal(field.value,"尚未提交的真实输入");assert.deepEqual(calls,[]);
 assert.match(text(root),/电脑资料|网页链接|粘贴文字/);mounted.dispose();assert.equal(listeners.size,0);
});

test("两个收集表单共用清单与未提交输入；逐项移除同步且保留未勾选项",async()=>{
 const root=surface(),state=ui.createState(),listeners=new Set();
 const plugin={collectionListeners:listeners};const host={changed(){for(const fn of listeners)fn();},async collectItems(){}};
 const first=ui.mount(root,{state,host,plugin,embedded:true});const other=surface();const second=ui.mount(other,{state,host,plugin,embedded:true});
 await button(root,"粘贴文字").events.click();
 const title=nodes(root).find(n=>n.dataset.focus==="collect-标题"),body=nodes(root).find(n=>n.dataset.focus==="collect-粘贴文字");
 title.value="共享摘录";title.events.input();body.value="两个入口共用同一份输入。";body.events.input();
 assert.equal(nodes(other).find(n=>n.dataset.focus==="collect-粘贴文字").value,body.value);
 await button(root,"加入整理清单").events.click();assert.equal(state.items.length,1);assert.match(text(other),/共享摘录/);
 const check=nodes(other).find(n=>n.type==="checkbox");check.checked=false;check.events.change();assert.equal(state.items[0].selected,false);
 await button(root,"移除").events.click();assert.equal(state.items.length,0);assert.doesNotMatch(text(other),/共享摘录/);
 first.dispose();second.dispose();assert.equal(listeners.size,0);
});

test("收集按钮连点只入队一次，失败保留输入，操作结束才允许切页",async()=>{
 const {root,plugin,mounted}=assistantSurface("import");let releases,calls=0;
 // 挂载独立表单，模拟真实异步收集边界。
 const r=surface(),state=ui.createState();state.items=[{name:"合成资料",path:"paste/one",kind:"paste",text:"正文",selected:true}];
 const m=ui.mount(r,{state,host:{collectItems(){calls++;return new Promise((resolve,reject)=>{releases=reject;});}}});
 const collect=button(r,"加入并整理");const a=collect.events.click(),b=collect.events.click();await Promise.resolve();await Promise.resolve();
 assert.equal(state.busy,true);assert.equal(calls,1);releases(Error("合成失败，请重试"));await Promise.all([a,b]);
 assert.equal(state.busy,false);assert.equal(state.items.length,1);assert.match(text(r),/合成失败/);
 plugin.prototypeState.busy=true;mounted.render();await button(root,"AI 助手").events.click();assert.equal(plugin.assistantUI.page,"import");
 m.dispose();plugin.prototypeState.busy=false;mounted.dispose();
});

test("提交仅移走已勾选清单，未勾选来源留待下一批，不因成功而丢失",async()=>{
 const root=surface(),state=ui.createState(),chosen={name:"本批",path:"paste/yes",kind:"paste",text:"合成正文",selected:true},later={name:"下一批",path:"paste/no",kind:"paste",text:"保留内容",selected:false};state.items=[chosen,later];let received;
 ui.mount(root,{state,embedded:true,host:{async collectItems(items){received=items;}}});
 await button(root,"加入并整理").events.click();assert.deepEqual(received,[chosen]);assert.deepEqual(state.items,[later]);assert.match(text(root),/下一批/);
});

function mainPlugin(){
 const vm=require("node:vm"),fs=require("node:fs");const sandbox={module:{exports:{}},require(id){assert.equal(id,"obsidian");return {Plugin:class{},PluginSettingTab:class{},ItemView:class{}};},setTimeout,clearTimeout};
 vm.runInNewContext(fs.readFileSync(require.resolve("../../integrations/obsidian/main"),"utf8"),sandbox);return new sandbox.module.exports();
}
test("打开整理助手创建独立右栏叶，重复打开复用；工作台同时保留中栏入口",async()=>{
 const p=mainPlugin(),leaves=[],calls=[];p.app={workspace:{getLeavesOfType:()=>leaves,getRightLeaf(split){assert.equal(split,false);const leaf={async setViewState(state){calls.push(state.type);leaves.push(this);}};return leaf;},async revealLeaf(leaf){assert.equal(leaf,leaves[0]);}}};
 p.beginCollect=()=>assert.fail("不能把打开整理助手重定向为添加资料");p.openCollection=async()=>calls.push("collection");
 await p.openAssistant();await p.openAssistant();assert.equal(leaves.length,1);assert.deepEqual(calls,["menslink-dev-workbench"]);
 await p.openWorkbench();assert.deepEqual(calls,["menslink-dev-workbench","collection"]);
});
test("打开共享任务清除添加面板，保持相同任务的未保存审阅；不创建第二份任务",async()=>{
 const p=mainPlugin();p.Refinement={tasks:[{id:"existing"}]};p.RefinementUI=RefinementUI;p.refinementUI={taskId:"existing",page:"detail",edits:{body:"未保存草稿"}};p.assistantUI={};p.collectionAdding=true;p.collectionPrefs={};p.collectionListeners=new Set();p.saveCollectionPrefs=()=>{};let opens=0;p.openCollection=async()=>opens++;
 await p.openRefinementTask("existing");assert.equal(p.refinementUI.edits.body,"未保存草稿");assert.equal(p.collectionAdding,false);assert.equal(p.assistantUI.taskId,"existing");assert.equal(p.collectionPrefs.filter,"refinement");assert.equal(opens,1);
 await assert.rejects(()=>p.openRefinementTask("missing"),/任务已不存在/);assert.equal(opens,1);
});

test("默认添加回到右栏收集，显式中栏入口保留同一份待加入内容",async()=>{
 const p=mainPlugin(),calls=[];p.prototypeState=ui.createState();p.prototypeState.items=[{name:"未加入资料"}];p.assistantUI={page:"ai",taskId:"keep"};p.notifyCollection=()=>{};
 p.openAssistant=async()=>calls.push("assistant");p.openCollection=async()=>calls.push("collection");
 await p.beginCollect();assert.equal(p.assistantUI.page,"import");assert.equal(p.collectionAdding,false);assert.equal(p.assistantUI.taskId,"keep");
 await p.beginCollect("center");assert.equal(p.collectionAdding,true);assert.equal(p.prototypeState.items[0].name,"未加入资料");assert.deepEqual(calls,["assistant","collection"]);
});

test("提炼与记忆建议发现先预检再创建，修改目录后旧确认失效",async()=>{
 const root=surface(),calls=[],state=RefinementUI.defaults();
 const plugin={refinementUI:state,config:{},Refinement:{tasks:[],memories:[],autoSettings:()=>({enabled:false}),async preflight(scope){calls.push(["preflight",scope]);return {scope,manifest:[{path:"MensLink/报告/合成.md"}],bytes:100,skipped:[],message:"不读正文",blocked:false};},async create(pre,options){calls.push(["create",pre,options]);return {id:"new-memory-task"};}},notifyCollection(){root.replaceChildren();RefinementUI.render(root,this);}};
 plugin.notifyCollection();assert.equal(calls.length,0);assert.match(text(root),/建议发现|待复核|成果|记忆/);
 await button(root,"预检报告范围").events.click();assert.equal(calls[0][1].includeReports,true);assert.equal(calls.length,1);
 const stale=button(root,"确认范围，生成待复核草稿");
 const folder=nodes(root).find(n=>n.tag==="input"&&n.dataset.focus==="refinement-报告所在目录");folder.value="另一组";folder.events.input();
 await stale.events.click();assert.match(text(root),/范围已变化/);assert.equal(calls.length,1);
 await button(root,"预检报告范围").events.click();await button(root,"确认范围，生成待复核草稿").events.click();
 assert.equal(calls.filter(c=>c[0]==="create").length,1);assert.equal(calls.at(-1)[2].provider,"local");assert.equal(calls.at(-1)[2].output,"MensLink/提炼成果");
});
test("每条复核独立持久化；未确认编辑不能保存，成果保存后不自动批准记忆",async()=>{
 const root=surface(),calls=[],state=RefinementUI.defaults(),task={id:"review-one",state:"review",payload:{workflow:"memory-v1",action:"memory",title:"合成候选",scope:{label:"合成范围"},manifest:[{path:"测试.md"}],items:[{path:"测试.md"}],index:1,excluded:0,disclosure:"本地处理",candidates:[{id:"c1",kind:"memory",title:"经验",text:"原文经验",decision:"pending",sources:[{path:"测试.md",quote:"原文经验",start_codepoint:0,end_codepoint:4}]}]}};
 Object.assign(state,{page:"detail",taskId:task.id});
 const plugin={refinementUI:state,config:{},Refinement:{tasks:[task],memories:[],async reviewCandidate(id,cid,decision,text){calls.push(["review",cid,decision,text]);task.payload.candidates[0]={...task.payload.candidates[0],decision,text};},async publish(){calls.push(["publish"]);task.state="completed";task.payload.report_path="MensLink/提炼成果/合成.md";return task.payload.report_path;}},notifyCollection(){root.replaceChildren();RefinementUI.render(root,this);}};
 plugin.notifyCollection();assert.equal(button(root,"保存已复核成果到 Obsidian").disabled,true);
 await button(root,"保留此条").events.click();assert.deepEqual(calls[0],["review","c1","accepted","原文经验"]);
 const editor=nodes(root).find(n=>n.tag==="textarea");editor.value="尚未确认的修改";editor.events.input();
 await button(root,"保存已复核成果到 Obsidian").events.click();assert.equal(calls.length,1);assert.match(text(root),/请先确认每条编辑/);
 await button(root,"保留此条").events.click();await button(root,"保存已复核成果到 Obsidian").events.click();
 assert.equal(task.state,"completed");assert.equal(plugin.Refinement.memories.length,0);assert.match(text(root),/把此条加入正式记忆/);assert.ok(button(root,"确认批准这条记忆"));assert.equal(calls.filter(c=>c[0]==="publish").length,1);
});
test("助手状态对象恢复后跟随当前任务，暂停不显示为处理中",()=>{
 const {root,plugin,mounted,listeners}=assistantSurface();
 plugin.Refinement.tasks=[{id:"new",state:"review",payload:{title:"新任务状态",action:"memory",scope:{label:"限定资料"},manifest:[],index:0,provider:"local"}}];
 plugin.assistantUI={...plugin.assistantUI,page:"ai",taskId:"new"};plugin.CollectionQueue.tasks=[{state:"paused"}];for(const f of listeners)f();
 assert.equal(mounted.state,plugin.assistantUI);assert.match(text(root),/新任务状态/);assert.match(text(root),/0 项处理中；0 项等待；1 项暂停/);mounted.dispose();
});
test("跨任务切换保存各自未提交草稿",async()=>{
 const p=mainPlugin();p.Refinement={tasks:[{id:"a"},{id:"b"}]};p.RefinementUI=RefinementUI;p.refinementUI={taskId:"a",edits:{body:"a的草稿"},approvals:[]};p.assistantUI={};p.collectionPrefs={};p.saveCollectionPrefs=()=>{};p.notifyCollection=()=>{};p.openCollection=async()=>{};
 await p.openRefinementTask("b");p.refinementUI.edits={body:"b的草稿"};await p.openRefinementTask("a");assert.equal(p.refinementUI.edits.body,"a的草稿");await p.openRefinementTask("b");assert.equal(p.refinementUI.edits.body,"b的草稿");
});
test("有效记忆默认排除撤销与过期，历史仍可显式找回",()=>{
 const root=surface(),state=RefinementUI.defaults();state.filter="memory";
 const base={title:"记忆",scope:"合成",sources:[],approved_at:"2026-01-01",state:"approved"};
 const plugin={refinementUI:state,Refinement:{tasks:[],memories:[{...base,id:"a",text:"有效内容"},{...base,id:"b",state:"revoked",text:"撤销内容"},{...base,id:"c",expires_at:"2000-01-01",text:"过期内容"}],autoSettings:()=>({enabled:false})},notifyCollection(){root.replaceChildren();RefinementUI.render(root,this);}};
 plugin.notifyCollection();assert.match(text(root),/有效记忆 1/);assert.match(text(root),/有效内容/);assert.doesNotMatch(text(root),/撤销内容|过期内容/);
 const select=nodes(root).find(n=>n.tag==="select");select.value="history";select.events.change();assert.match(text(root),/撤销内容/);assert.match(text(root),/过期内容/);assert.doesNotMatch(text(root),/有效内容/);
});
test("搜索正文使用真实管理合同，固定旧引用单独fetch，不复用当前命中",async()=>{
 const s=collectionSurface("search"),calls=[];const hit={title:"新输入正文",excerpt:"唯一短句",source_id:"11111111-1111-1111-1111-111111111111",revision_id:"22222222-2222-2222-2222-222222222222",chunk_id:"33333333-3333-3333-3333-333333333333",locator:{line_start:1,line_end:2},is_current:true};hit.citation=`menslink:${hit.source_id}/${hit.revision_id}/${hit.chunk_id}#chars=0-4`;
 s.plugin.Host={async catalog(req){calls.push(req);return req.operation==="search"?{hits:[hit],truncated:false}:{hit:{...hit,is_current:false}};}};
 const input=()=>nodes(s.root).find(n=>n.tag==="input"&&n.dataset.focus==="catalog-query");input().value="唯一短句";input().events.input();await s.find("搜索").events.click();assert.equal(calls[0].operation,"search");assert.match(text(s.root),/新输入正文/);
 await s.find("查看固定版本证据").events.click();assert.equal(calls[1].revision_id,hit.revision_id);assert.match(text(s.root),/历史版本证据/);
 input().value=hit.citation;input().events.input();await s.find("搜索").events.click();assert.equal(calls.at(-1).operation,"fetch");assert.equal(calls.at(-1).chunk_id,hit.chunk_id);s.mounted.dispose();
});


test("搜索展示折叠生成属性但保留完整证据，正文中相同语法不被删除",()=>{
 const generated='---\nmenslink_kind: collected_text\nsource_origin: "sample.md"\nsource_raw_sha256: '+"a".repeat(64)+'\nagent_allowed: false\n---\n\n# 正文\n中文😀保持原样';
 const s=collectionSurface("search"),base={title:"合成证据",excerpt:generated,is_current:true,locator:{start_char:0,end_char:200,line_start:1,line_end:10},citation:"menslink:fixed"};
 const render=hit=>{s.plugin.collectionUI.catalog={query:"正文",hits:[hit],hit,busy:false};s.mounted.render();return nodes(s.root);};
 let all=render(base);assert(all.filter(n=>n.className==="mlc-excerpt").every(n=>n.textContent==="# 正文\n中文😀保持原样"));
 assert.equal(all.find(n=>n.tag==="pre").textContent,generated);assert.equal(all.find(n=>n.className==="mlc-evidence").tag,"details");
 for(const hit of [{...base,locator:{...base.locator,start_char:12}},{...base,excerpt:generated.replace("menslink_kind: collected_text","custom: value")},{...base,excerpt:generated.split("agent_allowed")[0]}]){
  all=render(hit);assert(all.filter(n=>n.className==="mlc-excerpt").every(n=>n.textContent===hit.excerpt));
 }
});

test("待整理的收藏单独分组，只有标题时去右栏补正文",async()=>{
 const {root,plugin,mounted,find}=collectionSurface();
 const favorite={id:"fav",revision:1,created_at:"2026-12-10",note_paths:[],input:{kind:"favorite",name:"仅有标题的收藏",path:"https://www.xiaohongshu.com/explore/example",favorite:{has_body:false}}};
 plugin.collectionEntries.push(favorite);
 plugin.prototypeState.favorites={platform:"bilibili",view:"history"};
 let opened=0;plugin.beginCollect=async()=>{opened++;};mounted.render();
 assert(nodes(root).some(n=>n.tag==="h2"&&n.textContent==="平台收藏 · 1"));
 const tabs=nodes(root).find(n=>n.tag==="nav"&&n["aria-label"]==="整理进度");assert.doesNotMatch(text(tabs),/平台收藏/);
 const row=nodes(root).find(n=>n.tag==="article"&&n.dataset.id==="fav");assert.match(text(row),/等待补正文/);assert.doesNotMatch(text(row),/开始整理/);
 await find("补正文").events.click();assert.equal(opened,1);assert.equal(plugin.prototypeState.source,"平台收藏");assert.equal(plugin.prototypeState.favorites.platform,"xiaohongshu");assert.equal(plugin.prototypeState.favorites.view,"");
});

test("收藏按规则分类，用户可以改名，刷新列表保留未提交的输入",async()=>{
 const {root,plugin,mounted,find,listeners}=collectionSurface("organized");
 const entry={id:"fav",revision:7,created_at:"2026-12-10",note_paths:[],input:{kind:"favorite",name:"一篇带配文的收藏",path:"https://www.xiaohongshu.com/explore/example",category:"待整理",favorite:{has_body:true}}};
 plugin.collectionEntries=[entry];plugin.collectionPrefs.group="category";
 plugin.CollectionQueue.latest=()=>({state:"completed",payload:{stage:"已整理",attempt:1,created_at:entry.created_at,outputs:[{path:"MensLink/收藏/原笔记.md",suggested_category:"操作方法"}]}});
 const requests=[];plugin.Host={async collection(request){requests.push(request);return {entries:[{...entry,revision:8,input:{...entry.input,category_override:request.category}}]};}};plugin.setCollection=snapshot=>{plugin.collectionEntries=snapshot.entries;};
 mounted.render();assert(nodes(root).some(n=>n.tag==="h2"&&n.textContent==="操作方法 · 1"));await find(entry.input.name).events.click();
 const edit=()=>nodes(root).find(n=>n.dataset.focus==="favorite-category-fav");assert.equal(edit().value,"操作方法");edit().value="烘焙笔记";edit().events.input();for(const listener of listeners)listener();assert.equal(edit().value,"烘焙笔记");
 await find("确认分类").events.click();assert.deepEqual(requests,[{operation:"favorite-category",id:"fav",expected_revision:7,category:"烘焙笔记"}]);assert(nodes(root).some(n=>n.tag==="h2"&&n.textContent==="烘焙笔记 · 1"));
});
