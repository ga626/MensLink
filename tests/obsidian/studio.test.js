"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const studio=require("../../integrations/obsidian/studio");
test("原型任务：检查点暂停、终态不继续、失败重试和取消互斥",()=>{
  const s=studio.createState(),id=s.jobs[0].id;
  assert(studio.taskAction(s,id,"pause"));assert.equal(s.jobs[0].status,"pausing");
  assert.equal(studio.taskAction(s,id,"resume"),false);
  assert(studio.taskAction(s,id,"checkpoint"));assert.equal(s.jobs[0].status,"paused");
  assert(studio.taskAction(s,id,"resume"));assert(studio.taskAction(s,id,"cancel"));
  assert.equal(studio.taskAction(s,id,"resume"),false);assert.equal(studio.taskAction(s,id,"advance"),false);
  const failed=s.jobs.find(x=>x.status==="failed");assert(studio.taskAction(s,failed.id,"retry"));assert.equal(failed.status,"queued");assert(studio.taskAction(s,failed.id,"start"));
});
test("经验审批与权限保持独立，示例状态不跨实例或变成真实授权",()=>{
  const s=studio.createState();assert(studio.decide(s,"memory","accepted"));assert.equal(studio.decide(s,"memory","rejected"),false);
  assert.equal(s.agentAllowed,false);assert.equal(s.model.cloud,false);assert.equal(s.model.key,false);
  assert.equal(studio.createState().pending.find(x=>x.id==="memory").state,"pending");
});
test("全部暂停抵达检查点后可继续，等待期间取消不会被重新暂停",async()=>{
  const doc={createElement:tag=>({tag,children:[],events:{},ownerDocument:doc,append(n){this.children.push(n);},addEventListener(name,fn){this.events[name]=fn;}})};
  const state=studio.createState();state.jobs[1].status="running";
  function draw(){const body=doc.createElement("main");studio.renderTasks(body,state,{onChange(){},onError(message){throw Error(message);}});return body;}
  function nodes(root){return [root,...root.children.flatMap(nodes)];}
  const pause=nodes(draw()).find(n=>n.tag==="button"&&n.textContent==="全部暂停").events.click();
  await Promise.resolve();assert.equal(state.jobs[0].status,"pausing");assert.equal(state.jobs[1].status,"pausing");
  studio.taskAction(state,state.jobs[1].id,"cancel");await pause;
  assert.equal(state.jobs[0].status,"paused");assert.equal(state.jobs[1].status,"cancelled");
  await nodes(draw()).find(n=>n.tag==="button"&&n.textContent==="继续").events.click();assert.equal(state.jobs[0].status,"running");
});
test("报告保留结构与示例身份，摘要不冒充真实提取、正式经验或规则写入",()=>{
  for(const kind of ["report","experience","rules"]){const draft=studio.report(kind,"表格分析"),md=studio.reportMarkdown(draft);assert.equal(draft.sections.length,7);assert(md.includes("frontend_sample_report"));assert(md.includes("agent_allowed: false"));assert(md.includes("未调用模型"));}
  assert(studio.reportMarkdown(studio.report("report","表格分析")).includes("未执行公式计算"));
  assert(studio.PAGES.includes("models")&&studio.PAGES.includes("codex")&&studio.PAGES.includes("sync"));
});
test("所有原型入口在默认及展开状态都可渲染，报告生成仍需明确保存",async()=>{
  const doc={createElement:tag=>({tag,children:[],events:{},ownerDocument:doc,append(n){this.children.push(n);},setAttribute(name,value){this[name]=value;},addEventListener(name,fn){this.events[name]=fn;}})};
  const state=studio.createState();let published=0;
  const host={async publish(){published++;return {items:[{path:"MensLink 演示/报告/示例.md"}]};},async openNote(){}};
  function draw(page){const body=doc.createElement("main");studio.render({body,state,page,host,navigate(){},redraw(){},say(){}});return body;}
  function nodes(root){return [root,...root.children.flatMap(nodes)];}
  for(const page of studio.PAGES)assert(nodes(draw(page)).some(n=>n.tag==="button"),page);
  Object.assign(state,{intakePreview:true,focusPending:"memory",permissionPreview:true,diagnostics:true,forgetPreview:true,detected:true,reconciled:true,searched:true,hitOpen:true,paired:true});Object.assign(state.sync,{authorized:true,preview:true});Object.assign(state.backup,{plan:true,created:true,restore:true,upgrade:true,uninstall:true});
  for(const page of studio.PAGES)assert.doesNotThrow(()=>draw(page),page);
  await nodes(draw("ai")).find(n=>n.tag==="button"&&n.textContent==="生成整理草稿").events.click();
  assert(state.draft);assert.equal(published,0);
  await nodes(draw("ai")).find(n=>n.tag==="button"&&n.textContent==="确认保存到 Obsidian").events.click();
  assert.equal(published,1);assert.equal(state.saved,"MensLink 演示/报告/示例.md");assert.equal(state.jobs.find(x=>x.id===state.activeJob).status,"completed");
});
