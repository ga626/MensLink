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
test("已整理笔记快捷进入共享提炼创建器，显示设置收起到视图菜单",async()=>{
 const {root,plugin,calls,mounted,find}=collectionSurface("organized");plugin.collectionSelection.add("old");mounted.render();await find("提炼经验").events.click();assert.deepEqual(calls,["experience"]);assert.equal(find("全部继续"),undefined);assert(nodes(root).some(n=>n.tag==="details"&&n.className==="mlc-view-menu"));
});
test("队列通知不重建添加表单，保留未提交输入和光标",()=>{
 const {root,plugin,mounted,listeners}=collectionSurface();let mounts=0;plugin.Prototype={mount(container){mounts++;const input=container.ownerDocument.createElement("textarea");container.append(input);return{dispose(){}};}};plugin.collectionAdding=true;mounted.render();const field=nodes(root).find(n=>n.tag==="textarea");field.value="尚未加入的摘录";field.focus();for(const listener of listeners)listener();assert.equal(mounts,1);assert.equal(root.ownerDocument.activeElement,field);assert.equal(field.value,"尚未加入的摘录");
});

test("真实助手首次挂载同步通知父工作台时不会递归重建",()=>{
 const {root,plugin,mounted,listeners}=collectionSurface();let notifications=0;plugin.Prototype=ui;plugin.Host={collectItems:async()=>{},changed(){notifications++;for(const listener of listeners)listener();}};plugin.collectionAdding=true;mounted.render();assert.equal(notifications,1);assert.match(text(root),/浏览电脑资料/);assert.equal(nodes(root).filter(n=>(n.className||'').includes('is-embedded')).length,1);
});

function assistantSurface(){
 const root=surface(),calls=[],listeners=new Set();
 const plugin={RefinementUI,refinementContextPath:"测试资料/笔记.md",collectionEntries:[],collectionSelection:new Set(),collectionListeners:listeners,CollectionQueue:{tasks:[]},
  Refinement:{tasks:[],async preflight(scope){calls.push(["preflight",scope]);return {scope,manifest:scope.paths.map(path=>({path})),bytes:80,skipped:[],blocked:false,message:"只检查范围，尚未读取正文。"};},async create(pre,options){calls.push(["create",pre,options]);const t={id:"shared-task",state:"review",payload:{...options,scope:pre.scope,title:"真实任务",manifest:pre.manifest,index:pre.manifest.length}};this.tasks.push(t);return t;},async control(id,action){calls.push([action,id]);}},
  async openRefinementTask(id){calls.push(["open-task",id]);},async beginCollect(){calls.push(["collect"]);},async openCollection(){calls.push(["collection"]);},openSettings(){calls.push(["settings"]);},async openRefinement(){calls.push(["refinement"]);}};
 const mounted=ui.mountWorkbench(root,plugin);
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
 assert.equal(listeners.size,1);mounted.dispose();assert.equal(listeners.size,0);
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
