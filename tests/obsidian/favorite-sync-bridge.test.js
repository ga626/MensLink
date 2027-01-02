"use strict";
const test=require('node:test'),assert=require('node:assert/strict');
const {listenSync,EXTENSION_ID}=require('../../integrations/obsidian/favorite-sync');
const id='000000000000000000000001';
async function fixture(t,execute,limit=30){const calls=[];const server=await listenSync({limit,execute:async p=>{calls.push(p);return execute?execute(p):{run:{run_id:'one',state:p.operation==='finish'?'cancelled':'running'},account:'小红书:'+id,cards:[]};}});t.after(()=>server.close());
 const token=server.code.split(':')[2],url=`http://127.0.0.1:${server.port}/sync`;
 async function send(value={},headers={}){const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token,'X-MensLink-Client':EXTENSION_ID,...headers},body:JSON.stringify(value)});return {status:res.status,value:await res.json()};}
 return {server,calls,send,url};}
test('local bridge requires pairing and rejects website origin before executing',async t=>{const s=await fixture(t);for(const headers of [{'Authorization':'Bearer wrong'},{Origin:'https://www.xiaohongshu.com'},{'X-MensLink-Client':'other'},{Authorization:'Bearer '+'中'.repeat(64)}]){if(headers.Authorization?.includes('中'))continue;const r=await s.send({operation:'begin',account_id:id,limit:30},headers);assert.equal(r.status,403);}assert.equal(s.calls.length,0);});
test('local bridge fixes account and run, rejects arbitrary input paths',async t=>{const s=await fixture(t);assert.equal((await s.send({operation:'begin',account_id:id,limit:30})).status,200);for(const fields of [{operation:'begin',limit:30},{operation:'batch',account_id:'000000000000000000000002',run_id:'one',rows:[{}]},{operation:'batch',run_id:'other',rows:[{}]},{operation:'status',run_id:'one',path:'C:/private'}]){assert.equal((await s.send({account_id:id,...fields})).status,400);}assert.equal(s.calls.length,1);await s.server.close();assert.equal(s.calls.at(-1).reason,'cancelled');});
test('local bridge accepts only fixed extension CORS and limits payload',async t=>{const s=await fixture(t);const r=await fetch(s.url,{method:'OPTIONS',headers:{Origin:'chrome-extension://'+EXTENSION_ID,'Access-Control-Request-Method':'POST'}});assert.equal(r.status,200);assert.equal(r.headers.get('access-control-allow-origin'),'chrome-extension://'+EXTENSION_ID);const denied=await fetch(s.url,{method:'OPTIONS',headers:{Origin:'https://example.org'}});assert.equal(denied.status,403);const huge=await s.send({operation:'begin',account_id:id,limit:30,padding:'a'.repeat(1024*1024)});assert.equal(huge.status,400);assert.equal(s.calls.length,0);});
test('concurrent posts cannot cross begin or batch acknowledgement',async t=>{let release;const waiting=new Promise(r=>release=r);const s=await fixture(t,async p=>{await waiting;return{run:{run_id:'one',state:'running'}};});const first=s.send({operation:'begin',account_id:id,limit:30});while(!s.calls.length)await new Promise(r=>setTimeout(r,5));assert.equal((await s.send({operation:'begin',account_id:id,limit:30})).status,409);release();assert.equal((await first).status,200);});
test('finish closes the receiver and the response carries no Vault content or paths',async t=>{
 const s=await fixture(t,p=>({run:{run_id:'one',state:p.operation==='finish'?'partial':'running'},cards:[{note_path:'private',body:'private'}],projection:{failures:[{message:'private'}]}}),5);
 assert.equal((await s.send({operation:'begin',account_id:id,limit:7})).status,400);
 assert.equal((await s.send({operation:'begin',account_id:id,limit:5})).status,200);
 const result=await s.send({operation:'finish',account_id:id,run_id:'one',reason:'page_end'});
 assert.deepEqual(result.value,{run:{run_id:'one',state:'partial'},projection:{failures:1}});
 assert.equal(s.server.closed,true);
 assert.equal(s.server.code,'');
});

test('read-only paired scope binds the same count to this receiver',async t=>{
 const s=await fixture(t,undefined,15);
 assert.equal((await s.send({operation:'scope'},{Authorization:'Bearer wrong'})).status,403);
 assert.equal((await s.send({operation:'scope',account_id:id})).status,400);
 assert.deepEqual(await s.send({operation:'scope'}),{status:200,value:{limit:15}});
 for(const limit of [5,30])assert.equal((await s.send({operation:'begin',account_id:id,limit})).status,400);
 assert.equal(s.calls.length,0);
 assert.equal((await s.send({operation:'begin',account_id:id,limit:15})).status,200);
 assert.equal(s.calls[0].limit,15);
});
