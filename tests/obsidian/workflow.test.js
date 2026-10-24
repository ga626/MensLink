"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const f=require("../../integrations/obsidian/workflow");
test("分类和经验的要求分别保留，切换后任务使用对应要求",()=>{
 const s=f.createState();s.goal="按我现有项目分";f.setMode(s,"experience");assert.match(s.goal,/结果依据/);
 s.goal="提炼这次复盘的失败教训";f.setMode(s,"category");assert.equal(s.goal,"按我现有项目分");
 f.setMode(s,"experience");assert.equal(f.add(s,"experience").goal,"提炼这次复盘的失败教训");
});
test("全局暂停经过检查点，恢复不唤醒手动暂停项",()=>{
 const s=f.createState();f.seed(s);f.pauseAll(s);
 assert.equal(s.jobs.find(x=>x.id.endsWith("audio")).status,"pausing");
 f.tick(s);assert.equal(s.jobs.find(x=>x.id.endsWith("audio")).status,"paused");
 const added=f.add(s,"category");assert.equal(added.status,"paused");
 f.resumeAll(s);assert.equal(added.status,"queued");
 assert.equal(s.jobs.find(x=>x.id.endsWith("audio")).status,"queued");
 assert.equal(s.jobs.find(x=>x.id.endsWith("video")).status,"paused");
});
test("取消快照不影响后加入任务，重试创建关联的新任务",()=>{
 const s=f.createState(),a=f.add(s,"category"),ids=s.jobs.map(x=>x.id),b=f.add(s,"experience");
 for(const id of ids)f.action(s,id,"cancel");
 assert.equal(a.status,"cancelled");assert.equal(b.status,"queued");
 f.action(s,a.id,"retry");const retry=s.jobs.at(-1);
 assert.notEqual(retry.id,a.id);assert.equal(retry.previousJobId,a.id);assert.equal(a.status,"cancelled");
});
test("示例任务先待确认，批准后才出现在已整理",()=>{
 const s=f.createState(),j=f.add(s,"category");for(let i=0;i<12;i++)f.tick(s);
 assert.equal(j.status,"review");assert.equal(f.view(s,"organized").length,0);
 assert.equal(f.decide(s,j.id,true),true);assert.equal(f.view(s,"organized")[0],j);
 assert.equal(f.decide(s,j.id,false),false);
});
