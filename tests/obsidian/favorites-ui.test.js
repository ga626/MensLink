"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const UI=require("../../integrations/obsidian/favorites");
function surface(){const doc={createElement:tag=>({tag,children:[],events:{},dataset:{},ownerDocument:doc,append(n){this.children.push(n);},setAttribute(k,v){this[k]=v;},addEventListener(k,f){this.events[k]=f;}})};return doc.createElement("div");}
const nodes=root=>[root,...root.children.flatMap(nodes)];
const button=(root,label)=>{const n=nodes(root).find(n=>n.tag==="button"&&n.textContent===label);assert(n,label);return n;};
const field=(root,label)=>nodes(root).find(n=>n.tag==="input"&&n["aria-label"]===label);
const text=root=>nodes(root).map(n=>n.textContent||"").join("\n");
function mountImport(plan){
 const root=surface(),actions=[],sync={state:{active:false},async start(limit){actions.push(['start',limit]);this.state={active:true,limit};},copyCode(){actions.push(['copy']);},async stop(){this.state={active:false};}};
 let previews=0,commits=0;
 const state={favorites:{path:"D:/synthetic/list.tsv",account:"测试",legacyFolder:"",plan:null}};
 const plugin={config:{},collectionPrefs:{},Host:{sync,favorites:{async preview(){previews++;return plan;},async confirm(){commits++;return{written:1,queued:0,awaitingBody:1,failures:[],cancelled:false};},async list(a){actions.push(['list',a]);return[];}}},async saveData(){},async openCollection(){actions.push(['collection']);},notifyCollection(){}};
 const render=()=>{root.children=[];UI.renderImport(root,plugin,state,render);};render();
 return {root,state,plugin,render,actions,get counts(){return[previews,commits];}};
}
const plan=()=>({token:"preview",rows:[{id:"x",title:"同名收藏",coverage:"title_only",body:"",note_path:"MensLink/收藏/合成.md",action:"新增"}],errors:[],duplicates:1,legacy:{matches:[]}});
function tool(root,label){const n=nodes(root).find(n=>n.tag==='button'&&n['aria-label']===label);assert(n,label);return n;}
function sheet(m){tool(m.root,'同步设置').events.click();button(m.root,'导入已有清单').events.click();}
test('平台默认只呈现同步，按需添加平台并区分未接入状态',async()=>{
 const m=mountImport(plan());
 assert.doesNotMatch(text(m.root),/账号备注|旧卡所在目录|UTF-8|选择收藏清单/);
 assert.equal(button(m.root,'同步收藏').disabled,false);
 tool(m.root,'添加平台').events.click();await button(m.root,'添加B站标签').events.click();
 assert.deepEqual(m.plugin.config.favoritePlatforms,['bilibili']);assert.match(text(m.root),/B站收藏同步尚未接入/);
 assert.equal(button(m.root,'B站')['aria-pressed'],'true');assert.doesNotMatch(text(m.root),/同步我的收藏|本次最多同步/);
 button(m.root,'小红书').events.click();assert.equal(button(m.root,'小红书')['aria-pressed'],'true');
 assert.equal(button(m.root,'同步收藏').disabled,false);
 tool(m.root,'同步设置').events.click();button(m.root,'历史收藏与重试').events.click();assert.deepEqual(m.actions,[]);
 await button(m.root,'查看此账号收藏').events.click();assert.deepEqual(m.actions,[['list','本人']]);
});
test('选定条数保存后开始并复制连接，接收期间锁定数量',async()=>{
 const m=mountImport(plan());const count=()=>nodes(m.root).find(n=>n.tag==='select'&&n['aria-label']==='本次最多同步');
 assert.equal(count().value,'5');count().value='15';await count().events.change();
 assert.equal(m.plugin.config.favoriteSyncLimit,15);await button(m.root,'同步收藏').events.click();
 assert.deepEqual(m.actions,[['start',15],['copy']]);assert.equal(count().disabled,true);
 assert.match(text(m.root),/连接码已复制/);await button(m.root,'停止接收').events.click();
 assert.equal(count().disabled,false);assert.equal(count().value,'15');
});
test("收藏先预览才确认，修改输入废弃旧预览，正常确认打开待整理",async()=>{
 const m=mountImport(plan());sheet(m);assert.equal(nodes(m.root).some(n=>n.textContent==="确认导入收藏"),false);
 await button(m.root,"预览收藏清单").events.click();assert.deepEqual(m.counts,[1,0]);assert.match(text(m.root),/仅标题/);assert.match(text(m.root),/MensLink\/收藏\/合成/);
 const f=field(m.root,"账号备注");f.value="另一个范围";f.events.input();assert.equal(m.state.favorites.plan,null);
 await button(m.root,"预览收藏清单").events.click();await button(m.root,"确认导入收藏").events.click();assert.deepEqual(m.counts,[2,1]);
 assert.equal(m.plugin.collectionPrefs.filter,"pending");assert.deepEqual(m.actions,[['collection']]);assert.equal(m.plugin.favoriteListUI.account,"另一个范围");assert.equal(m.state.busy,false);assert.match(text(m.root),/待补正文 1 条/);
});
test("错误与历史卡命中显示原因并禁用确认",async()=>{for(const p of [{...plan(),token:null,errors:["重复ID的配文冲突"]},{...plan(),legacy:{matches:[{id:"x",paths:["旧卡/xhs-x.md"]}]}}]){const m=mountImport(p);sheet(m);await button(m.root,"预览收藏清单").events.click();assert.equal(button(m.root,"确认导入收藏").disabled,true);assert.deepEqual(m.counts,[1,0]);}});
test("收藏账号输入保持当前列表身份，点击切换才加载；撤销待写卡没有继续按钮",async()=>{const root=surface(),seen=[],plugin={config:{},favoriteListUI:{account:"甲",cards:[{id:"x",title:"甲的卡",body:"",albums:[],category:"",pending:true,withdrawn:true,url:"https://example.invalid"}]},Host:{favorites:{async list(a){seen.push(a);return[];}}},async saveData(){}};const render=()=>{root.children=[];UI.renderList(root,plugin,render);};render();const f=field(root,"切换账号备注");f.value="乙";f.events.input();assert.equal(plugin.favoriteListUI.account,"甲");assert.match(text(root),/当前账号备注：甲/);assert.equal(nodes(root).some(n=>n.textContent==="继续写入待完成的卡片"),false);await button(root,"查看此账号收藏").events.click();assert.deepEqual(seen,["乙"]);assert.equal(plugin.favoriteListUI.account,"乙");assert.doesNotMatch(text(root),/甲的卡/);});

test('指定单条历史卡才加入收集仓库，并回报已整理的重复项',async()=>{
 const root=surface(),calls=[];const card={id:'x',title:'历史收藏',body:'配文',albums:[],category:'',url:'https://example.invalid'};
 const plugin={config:{},favoriteListUI:{account:'甲',cards:[card]},Host:{favorites:{async receive(cards,account){calls.push([cards,account]);return{written:0,queued:0,awaitingBody:0,failures:[]};}}}};
 const render=()=>{root.children=[];UI.renderList(root,plugin,render);};render();assert.deepEqual(calls,[]);
 await button(root,'加入收集仓库').events.click();assert.deepEqual(calls,[[[card],'甲']]);assert.match(text(root),/收集仓库中已有这条收藏/);
});
