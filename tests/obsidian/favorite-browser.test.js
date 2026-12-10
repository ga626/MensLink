"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),crypto=require('node:crypto');
const {menslinkPage}=require('../../integrations/browser/page');
const id='000000000000000000000001',note='000000000000000000000002';
function element(text='',children={}){return {innerText:text,textContent:text,getClientRects:()=>[{}],getAttribute:()=>'',querySelector:s=>children[s]||null,querySelectorAll:s=>children[s]||[],scrollTop:0,scrollHeight:1000,clientHeight:500,parentElement:null};}
function run(op,{self=true,selected=true,panel=true,origin='https://www.xiaohongshu.com',pathname='/user/profile/'+id,detail=null,expected=id}={}){
 const root=element();const me=element('我');me.href=origin+'/user/profile/'+id;
 const tab=element(selected?'收藏':'笔记');const caption=element(detail||'');
 const doc={body:element(),scrollingElement:element(),querySelectorAll:s=>s==='a[href*="/user/profile/"]'?(self?[me]:[]):s==='#userCollectedNotes'?(panel?[root]:[]):s.includes('[role="tab"]')?[tab]:s==='#detail-desc'?(detail?[caption]:[]):[]};
 const context={document:doc,location:{origin,pathname,href:origin+pathname},getComputedStyle:()=>({visibility:'visible',overflowY:'visible'}),URL};
 return vm.runInNewContext('('+menslinkPage.toString()+')('+JSON.stringify(op)+','+JSON.stringify(expected)+','+JSON.stringify(note)+')',context);
}
test('browser extractor requires own identity, selected favorites and exact collection panel',()=>{assert.equal(run('probe').account_id,id);assert.equal(run('probe',{self:false}).error,'self_identity_unavailable');assert.equal(run('probe',{selected:false}).error,'select_favorites_tab');assert.equal(run('probe',{panel:false}).error,'collection_panel_changed');assert.equal(run('probe',{expected:note}).error,'account_changed');});
test('browser caption never falls back to entire page or mismatched note',()=>{assert.equal(run('detail',{pathname:'/explore/'+note,detail:'可见配文'}).body,'可见配文');assert.equal(run('detail',{pathname:'/explore/'+note}).body,'');const wrong=run('detail',{pathname:'/explore/'+id,detail:'错误笔记'});assert.equal(wrong.reason,'detail_unavailable');assert.equal(wrong.body,'');});
test('unpacked extension key has fixed identity and narrow permissions',()=>{const manifest=JSON.parse(fs.readFileSync('integrations/browser/manifest.json','utf8'));const digest=crypto.createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest().subarray(0,16);const ext=[...digest].map(x=>String.fromCharCode(97+(x>>4),97+(x&15))).join('');assert.equal(ext,require('../../integrations/obsidian/favorite-sync').EXTENSION_ID);assert.deepEqual(manifest.permissions,['activeTab','scripting']);assert.deepEqual(manifest.optional_host_permissions,['https://www.xiaohongshu.com/*']);assert.deepEqual(manifest.host_permissions,['http://127.0.0.1/*']);});

test('扩展从已配对的真实本地端口读取本次上限，确认前不启动，换码需重新确认',async t=>{
 const {listenSync,EXTENSION_ID}=require('../../integrations/obsidian/favorite-sync');
 const calls=[],operations=[],fsrc=fs.readFileSync('integrations/browser/runner.js','utf8');
 const server=await listenSync({limit:15,execute:async payload=>{
  calls.push(payload);
  return {run:{run_id:'synthetic-run',state:payload.operation==='finish'?'completed_observation':'running',limit:15,observed_count:0,body_count:0,title_count:0}};
 }});t.after(()=>server.close());
 const fields={};const byId=name=>fields[name]??={listeners:{},checked:false,value:'',textContent:'',addEventListener(type,fn){this.listeners[type]=fn;},replaceChildren(){}};
 const chrome={runtime:{id:EXTENSION_ID},permissions:{request:async()=>true},scripting:{executeScript:async ({args:[operation]})=>{
  operations.push(operation);return [{result:operation==='list'?{items:[],end_observed:true}:{account_id:id,scroll:{top:0}}}];
 }}};
 const context={document:{getElementById:byId},chrome,window:{addEventListener(){}},location:{href:'chrome-extension://'+EXTENSION_ID+'/runner.html?tab=12'},menslinkPage,URL,AbortSignal,fetch,setTimeout};
 vm.runInNewContext(fsrc,context);const click=async name=>byId(name).listeners.click();
 byId('pair').value=server.code;await click('inspect');assert.match(byId('scope').textContent,/最多 15 条/);
 assert.equal(byId('start').disabled,true);assert.deepEqual(calls,[]);
 byId('consent').checked=true;byId('consent').listeners.change();assert.equal(byId('start').disabled,false);
 byId('pair').listeners.input();assert.equal(byId('start').disabled,true);assert.equal(byId('consent').checked,false);
 await click('inspect');byId('consent').checked=true;byId('consent').listeners.change();await click('start');
 assert.deepEqual(calls.map(call=>call.operation),['begin','finish']);assert.equal(calls[0].limit,15);
 assert.equal(calls[1].reason,'page_end');assert.deepEqual(operations,['probe','probe','probe','list']);assert.equal(byId('pair').value,'');
});
