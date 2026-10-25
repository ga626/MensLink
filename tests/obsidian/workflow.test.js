"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const ui=require("../../integrations/obsidian/assistant");
const {renderSettings}=require("../../integrations/obsidian/workflow");
const RefinementUI=require("../../integrations/obsidian/refinement");

function surface(){
 const doc={createElement:tag=>({tag,children:[],events:{},ownerDocument:doc,classList:{add(){}},append(n){this.children.push(n);},replaceChildren(...nodes){this.children=nodes;},setAttribute(k,v){this[k]=v;},addEventListener(k,f){this.events[k]=f;},remove(){}})};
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
