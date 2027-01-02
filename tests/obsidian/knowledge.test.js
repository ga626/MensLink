"use strict";
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{spawnSync,spawn}=require('node:child_process');
const {createHash}=require('node:crypto');
const repo=path.resolve(__dirname,'../..'),runtime=process.env.DOTNET_ROOT||path.join(repo,'local/toolchains/dotnet');
const sdk=path.join(runtime,'dotnet.exe');
const cli=process.env.MENSLINK_SELECTION_CLI||path.join(repo,'apps/MensLink.Cli/bin/Debug/net10.0/menslink.dll');
const mcp=process.env.MENSLINK_MCP||path.join(repo,'integrations/codex/MensLink.Mcp/bin/Debug/net10.0/menslink-mcp.dll');
const env={...process.env,DOTNET_ROOT:runtime,DOTNET_ROOT_X64:runtime};
const bind=b=>({source_id:b.source_id,revision_id:b.revision_id});
const pine='松针样本：仅正式员工，不含实习生';
function setup(t){
 const local=path.join(repo,'local');fs.mkdirSync(local,{recursive:true});
 const root=fs.mkdtempSync(path.join(local,'knowledge-')),data=path.join(root,'data'),dir=path.join(root,'notes');fs.mkdirSync(dir);
 t.diagnostic(root);
 const write=(name,value)=>{let p=path.join(dir,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,value);return p;};
 function call(command,payload){
  const r=spawnSync(sdk,[cli,command,'--data-root',data,...(payload?['--request','-']:[])],{windowsHide:true,encoding:'utf8',env,input:payload&&JSON.stringify(payload),timeout:30000,maxBuffer:32*1024*1024});
  assert.ok(r.stdout,r.stderr||String(r.error));const result=JSON.parse(r.stdout);assert.equal(r.status,result.error?2:0,r.stderr);return result;
 }
 const lib=call('init').library_id;
 function run(action,o={}){let r=call('knowledge',{action,...o});assert.ok(!r.error,action+': '+r.error);return r;}
 function index(p=dir,o={}){let {token}=run('preview',{path:p,...o});return run('confirm',{path:p,token,...o}).items;}
 const read=(operation,o={})=>call('knowledge',{action:'read',read:{operation,library_id:lib,...o}});
 return {root,dir,data,write,call,run,index,lib,read};
}
test('目录范围、同名、变更冲突、原地更新、旧版与跨目录改名',t=>{
 const {dir,write,call,run,index,read}=setup(t);
 const first=write('甲/同名.md',pine);write('乙/同名.md','灰鲸草稿');write('MensLink/收集/回流.md',pine);write('坏.md',Buffer.from([255]));
 const p=run('preview',{path:dir});assert.equal(p.files.length,3);assert.ok(p.files.some(x=>x.error==='encoding_not_supported'));
 write('另.md','其他');assert.equal(call('knowledge',{action:'confirm',path:dir,token:p.token}).error,'changed_since_preview');
 const items=index();assert.equal(items.length,3);const b=items.find(x=>x.path===first);assert.equal(index().find(x=>x.path===first).revision_id,b.revision_id);
 const hit=read('search',{query:'松针'}).hits[0];const old={...bind(hit),chunk_id:hit.chunk_id};
 run('grant',bind(b));fs.writeFileSync(first,'新版更正');assert.equal(read('search',{query:'松针'}).hits.length,0);
 const newer=index().find(x=>x.path===first);assert.notEqual(newer.revision_id,b.revision_id);assert.equal(newer.grant,null);
 assert.equal(read('fetch',old).hit.excerpt,pine);assert.equal(read('fetch',old).hit.is_current,false);
 const dest=path.join(dir,'乙','改名.md');fs.renameSync(first,dest);const moved=index(dest,bind(newer)).find(x=>x.path===dest);assert.equal(moved.source_id,b.source_id);
 run('pause',{id:moved.shelf_id});assert.equal(read('search',{query:'新版'}).hits.length,0);run('resume',{id:moved.shelf_id});
 fs.unlinkSync(dest);run('refresh');assert.ok(read('fetch',old).error);assert.equal(fs.readdirSync(dir).length,5);
});
function segment(file,prefix,text,id,raw=0){
 const n=Buffer.byteLength(prefix),length=Buffer.byteLength(text);
 return {file,source_id:id,version_id:'v-1',text_version_id:'txt-1',export_start:n,export_end:n+length,raw_start:raw,raw_end:raw+length,
  part_sha256:createHash('sha256').update(text).digest('hex'),captured_at:'2027-01-01T00:00:00Z',extra:'ignored'};
}
const navigation=rows=>'# 导航\r\n```kr-source-map-v1\r\n'+rows.map(r=>JSON.stringify(r)).join('\r\n')+'\r\n```\r\n';
test('导航先到、多来源合卷、跨卷同源、表情换行、冲突和人改降级',t=>{
 const {index,write,read,run}=setup(t);const lead='\uFEFF# 🌲\r\n',tail='长文末尾例外',other='另一篇原件';
 const a=segment('一.md',lead,pine,'S1'),b=segment('一.md',lead+pine+'\r\n',other,'S2'),d=segment('二.md','',tail,'S1',a.raw_end);
 const nav=write('导航.md',navigation([a,b,d]));assert.equal(index()[0].map_issue,'map_unresolved');
 const file=write('一.md',lead+pine+'\r\n'+other);write('二.md',tail);const items=index();
 const first=items.find(x=>x.path===file);assert.equal(first.links.length,2);assert.equal(first.links[0].start_char,4);
 assert.equal(read('search',{query:'长文末尾例外',mode:'lexical'}).hits[0].source_ranges[0].raw_start,a.raw_end);
 assert.equal(read('search',{query:'松针',mode:'lexical'}).hits[0].source_ranges[0].source_id,'S1');
 const firstHit=read('search',{query:'松针',mode:'lexical'}).hits[0];
 const link=read('fetch',{...bind(firstHit),chunk_id:firstHit.chunk_id,start_char:0}).hit.continuations[0];
 assert.equal(read('fetch',{...bind(link),chunk_id:link.chunk_id,start_char:link.start_char}).hit.excerpt,tail);
 fs.writeFileSync(nav,navigation([a,{...a,source_id:'S3'}]));assert.deepEqual(read('search',{query:'松针'}).hits[0].source_ranges,[]);
 assert.equal(index().find(x=>x.path===file).map_issue,'map_conflict');
 for(const bad of [{...a,file:'../一.md'},{...a,export_end:a.export_end-1},{...a,part_sha256:'0'.repeat(64)}]){
  fs.writeFileSync(nav,navigation([bad]));assert.ok(!index().find(x=>x.path===file).links);
 }
 fs.writeFileSync(nav,navigation([a,b,d]));index();fs.appendFileSync(file,'我的批注');run('refresh');
 assert.equal(read('search',{query:'松针'}).hits.length,0);assert.ok(fs.readFileSync(file,'utf8').endsWith('我的批注'));
});
function processFor(t,args){
 const p=spawn(sdk,args,{windowsHide:true,env,stdio:'pipe'});p.stderr.resume();t.after(()=>{if(p.exitCode==null&&!p.killed)p.kill();});return p;
}
async function client(t,pair,inspect){
 const p=processFor(t,[mcp,...(pair?['--pair-file',pair]:[])]);
 const lines=require('node:readline').createInterface({input:p.stdout});let seq=0;
 const send=value=>p.stdin.write(JSON.stringify({jsonrpc:'2.0',...value})+'\n');
 async function rpc(method,params){const id=++seq;return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{lines.off('line',handle);reject(Error('MCP timeout: '+method));},14000);
  function handle(line){const msg=JSON.parse(line);if(msg.id!==id)return;clearTimeout(timer);lines.off('line',handle);if(msg.error) reject(Error(msg.error.message));else resolve(msg.result);}
  lines.on('line',handle);send({method,params,id});
 });}
 await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'local-test',version:'1'}});send({method:'notifications/initialized'});
 const {tools}=await rpc('tools/list',{});
 assert.deepEqual(tools.map(x=>x.name).sort(),['fetch','search','status']);
 if(inspect)inspect(Object.fromEntries(tools.map(x=>[x.name,x.inputSchema])));
 for(const {name,annotations} of tools){
  assert.equal(annotations?.readOnlyHint,true,`${name}: readOnlyHint`);
  assert.equal(annotations.destructiveHint,false,`${name}: destructiveHint`);
  assert.equal(annotations.idempotentHint,true,`${name}: idempotentHint`);
  assert.equal(annotations.openWorldHint,false,`${name}: openWorldHint`);
 }
 return async (name,args)=>JSON.parse((await rpc('tools/call',{name,arguments:args})).content[0].text);
}
test('MCP 参数发现与纠错：默认、边界、无回显及撤权',async t=>{
 const {run,index,write,lib,data}=setup(t);write('样本.md',pine+'\n'+'达'.repeat(1400));const [item]=index();
 const pair=run('pair');t.after(()=>run('unpair'));processFor(t,[cli,'serve','--data-root',data]);
 const tool=await client(t,pair.pair_file,({search,fetch,status})=>{
  assert.deepEqual(status.required??[],[]);assert.deepEqual(search.required.sort(),['library_id','query']);
  assert.deepEqual(fetch.required.sort(),['chunk_id','library_id','revision_id','source_id']);
  for(const [schema,name,min,max,def] of [[search,'limit',1,20,8],[search,'max_chars',1024,24000,6000],[fetch,'max_chars',1024,24000,8000]]){
   const prop=schema.properties[name];assert.deepEqual([prop.minimum,prop.maximum,prop.default],[min,max,def]);
   assert.match(prop.description,/省略/);
  }
  assert.equal(search.properties.query.maxLength,500);assert.equal(fetch.properties.start_char.minimum,0);
 });
 const q={library_id:lib,query:'松针'},secret='不应回显的样本词';
 async function invalid(name,args,...hints){
  const result=await tool(name,args);assert.equal(result.error,'invalid_argument');assert.equal(result.result_status,'unavailable');
  assert.equal(result.schema_version,'menslink-p1/v1');for(const hint of hints)assert.match(result.hint,hint);
  for(const text of [lib,secret,item.path,item.source_id,pair.pair_file])assert.ok(!JSON.stringify(result).includes(text));
 }
 const limit=/limit.*1.*20.*默认 8.*省略/,budget=/max_chars.*1024.*24000.*默认 6000.*省略/;
 await invalid('search',{...q,query:secret,limit:30,max_chars:300},limit,budget);
 for(const value of [0,21,30])await invalid('search',{...q,limit:value},limit);
 for(const value of [300,1023,24001])await invalid('search',{...q,max_chars:value},budget);
 await invalid('search',{...q,query:'🌲'.repeat(501)},/query.*500/);
 await invalid('search',{...q,[secret]:secret},/移除/);
 const wrong=await tool('search',{...q,library_id:'00000000-0000-0000-0000-000000000000',limit:30});
 assert.equal(wrong.error,'not_authorized');assert.equal(wrong.hint,undefined);
 for(const [limit,max_chars] of [[1,1024],[20,24000]])assert.deepEqual((await tool('search',{...q,limit,max_chars})).hits,[]);
 run('grant',bind(item));const hit=(await tool('search',q)).hits[0];const f={library_id:lib,...bind(hit),chunk_id:hit.chunk_id};
 assert.ok((await tool('fetch',f)).hit.excerpt.startsWith(pine));
 const small=await tool('fetch',{...f,start_char:0,end_char:1250,max_chars:1024});
 assert.equal(small.error,'budget_too_small');assert.match(small.hint,/增大预算.*省略 end_char/);
 await invalid('fetch',{...f,max_chars:300},/max_chars.*1024.*24000.*默认 8000.*省略/);
 await invalid('fetch',{...f,end_char:3},/start_char/);
 assert.ok((await tool('fetch',{...f,max_chars:24000})).hit.excerpt.startsWith(pine));
 run('deny',bind(item));const revoked=await tool('fetch',f);assert.equal(revoked.error,'version_not_found_or_not_authorized');assert.equal(revoked.hint,undefined);
});
test('独立 MCP：空库、灰鲸拒绝、松针、分页、固定续读、撤权、断线与重连',async t=>{
 const {run,index,write,lib,data,read}=setup(t);const pair=run('pair');const id={library_id:lib};
 const serve=()=>processFor(t,[cli,'serve','--data-root',data]);let host=serve();
 const tool=await client(t,pair.pair_file);const unpaired=await client(t);assert.equal((await tool('status',{})).library_id,lib);
 assert.equal((await unpaired('status',id)).error,'pair_required');assert.equal((await tool('status',id)).index_state,'not_indexed');
 const body='# 条件\n'+pine+'\n'+('松针🌲正文\n'.repeat(650))+'## 更正\n只有末尾例外';
 const a=write('报告.md',body);write('灰鲸.md','灰鲸草稿');const items=index();const b=items.find(x=>x.path===a),privateFile=items.find(x=>x!==b);
 const secret=read('search',{query:'灰鲸'}).hits[0];assert.equal(secret.source_id,privateFile.source_id);
 assert.equal((await tool('status',id)).index_state,'no_visible_sources');run('grant',bind(b));
 assert.equal((await tool('search',{...id,query:'灰鲸'})).hits.length,0);
 assert.ok((await tool('fetch',{...id,...bind(secret),chunk_id:secret.chunk_id})).error);
 const q={...id,query:'松针',limit:1,mode:'lexical'};const page=await tool('search',q);assert.ok(page.next_cursor);const first=page.hits[0];
 assert.ok(first.excerpt.includes('不含实习生'));assert.notEqual((await tool('search',{...q,cursor:page.next_cursor})).hits[0].chunk_id,first.chunk_id);
 const f={...id,...bind(first),chunk_id:first.chunk_id,start_char:0,outline_page:0,max_chars:3200};let text='',cursor;
 do{const page=await tool('fetch',{...f,...(cursor?{cursor}:{})});assert.equal(page.heading_count,2,JSON.stringify(page.error));assert.equal(page.hit.locator.start_char,[...text].length);text+=page.hit.excerpt;cursor=page.next_cursor;}while(cursor);
 assert.equal(text,body);run('deny',bind(b));assert.ok((await tool('fetch',f)).error);run('grant',bind(b));assert.equal((await tool('search',{...q,cursor:page.next_cursor})).error,'cursor_expired');
 host.kill();await new Promise(resolve=>host.once('exit',resolve));assert.equal((await tool('status',id)).error,'service_unavailable');assert.equal(read('search',{query:'灰鲸'}).hits.length,1);
 host=serve();assert.equal((await tool('status',id)).source_count,1);run('withdraw',bind(b));assert.ok((await tool('fetch',f)).error);
 run('unpair');assert.equal((await tool('status',id)).error,'pair_required');
});
test('中文改述、人工主题优先、关联分歧、记忆证据、替代及回退不恢复权限',t=>{
 const {run,call,index,write,read}=setup(t);
 const p=write('需求.md','面试时谈到工资。只面向全职人员，不含实习生。');write('补充.md','新口径包括实习生。');
 const items=index();const b=items.find(i=>i.path===p),other=items.find(i=>i!==b);
 assert.equal(read('search',{query:'薪酬',mode:'lexical'}).hits.length,0);
 assert.equal(read('search',{query:'薪酬',mode:'semantic'}).hits[0].source_id,b.source_id);
 run('alias',{text:'试用对象',topics:['全职人员']});assert.equal(read('search',{query:'试用对象'}).hits[0].matched_by,'alias');
 const version=()=>String(run('list').sequence);
 const organize=(args)=>run('organize',{...bind(b),expected:version(),...args});
 organize({project:'工作',topics:['人事','范围'],kind:'人工复核',enabled:true,text:'手写注解'});
 const query={query:'工资',topic:'人事',project:'工作',mode:'lexical'};
 const hit=read('search',query).hits[0];assert.equal(hit.source_id,b.source_id);assert.equal(read('search',{...query,until:'2000-01-01'}).hits.length,0);
 const rel=kind=>run('relate',{...bind(b),other_id:other.source_id,other_revision:other.revision_id,kind});
 assert.equal(rel('conflict').edges[0].current,true);
 const memory=run('extract',{...bind(b),chunk_id:hit.chunk_id}).insights[0].entry;const id=memory.id;
 assert.ok(memory.quote.includes('不含实习生'));assert.equal(call('knowledge',{action:'approve',id,expected:version(),scope:'工作'}).error,'memory_review_required');
 run('review',{id,expected:version(),text:'个人笔记：不含实习生'});
 assert.equal(call('knowledge',{action:'approve',id,expected:version(),scope:'工作',expires_at:'2000-01-01'}).error,'expiry_invalid');
 assert.equal(run('approve',{id,expected:version(),scope:'工作'}).insights[0].validity,'current');
 assert.equal(read('search',{query:'个人笔记',project:'工作'}).memories.length,1);
 assert.equal(read('search',{query:'个人笔记',project:'其他'}).memories.length,0);
 run('grant',bind(b));const backup=call('backup',{operation:'create'}).backup;
 run('deny',bind(b));organize({text:'新批注'});run('rollback',{id:backup.id,expected:version()});
 const restored=run('list').items.find(i=>i.source_id===b.source_id);assert.equal(restored.note,'手写注解');assert.equal(restored.grant,null);
 assert.equal(rel('replaced_by').insights[0].validity,'stale');assert.equal(read('search',query).hits.length,0);
 rel('remove');fs.appendFileSync(p,'手改');assert.equal(run('list').insights[0].validity,'stale');
 const current=index().find(x=>x.path===p);assert.equal(current.category,'人工复核');assert.equal(current.note,'手写注解');assert.equal(current.note_revision,b.revision_id);
 assert.equal(run('revoke',{id}).insights[0].validity,'revoked');run('enable',{enabled:false});assert.equal(read('search',query).error,'search_disabled');
});
test('语料分布相似度、范围过滤与副本恢复隔离',t=>{
 const {run,call,index,write,read,root}=setup(t);
 const a=write('甲.md','蓝泉计划储存的夜光藻，全部采用恒温箱运输。');
 write('乙.md','紫山计划储存的夜光藻，全部采用恒温箱运输。');
 write('丙.md','艺术史笔记，文艺复兴。');const items=index();const b=items.find(x=>x.path===a);
 assert.equal(read('search',{mode:'lexical',query:'蓝泉'}).hits.length,1);
 const hits=read('search',{mode:'hybrid',query:'蓝泉'}).hits;assert.equal(hits.length,2);assert.equal(hits[1].matched_by,'shared_context');
 assert.equal(read('search',{mode:'hybrid',query:'蓝泉',source_id:hits[1].source_id}).hits.length,0);
 run('pair');run('grant',bind(b));const {backup}=call('backup',{operation:'create'});run('withdraw',bind(b));
 const target=path.join(root,'detached');assert.equal(call('backup',{operation:'restore-copy',id:backup.id,target_root:target}).activated,false);
 const r=spawnSync(sdk,[cli,'knowledge','--data-root',target,'--request','-'],{input:'{"action":"list"}',windowsHide:true,env,encoding:'utf8'});
 const restored=JSON.parse(r.stdout);assert.equal(restored.pair_file,null);assert.equal(restored.search_enabled,false);assert.ok(restored.items.every(b=>!b.grant&&b.state==='withdrawn'));
});
test('确认中进程中断，重新启动后没有半份索引，可用原预览恢复',async t=>{
 const {write,dir,run,data,read}=setup(t);
 for(let i=0;i<32;i++)write(`${i}.md`,'重开恢复 片段 '+i+'\n'+'银杏'.repeat(3000));
 const {token}=run('preview',{path:dir});const request={action:'confirm',token,path:dir};
 const p=processFor(t,[cli,'knowledge','--data-root',data,'--request','-']);const exited=new Promise(resolve=>p.once('exit',resolve));
 p.stdin.end(JSON.stringify(request));
 const deadline=Date.now()+10000;while(!fs.existsSync(path.join(data,'index.active')) && Date.now()<deadline && p.exitCode==null)await new Promise(r=>setTimeout(r,4));
 assert.ok(fs.existsSync(path.join(data,'index.active')));assert.equal(p.kill(),true);await exited;
 assert.equal(run('list').items.length,0);assert.equal(run('confirm',{path:dir,token}).items.length,32);
 assert.equal(read('search',{query:'重开恢复',mode:'lexical'}).source_count,32);assert.equal(fs.existsSync(path.join(data,'index.active')),false);
});
function workbench(plugin){
 const ui=require('../../integrations/obsidian/knowledge');
 const doc={createElement:tag=>({tag,children:[],events:{},dataset:{},ownerDocument:doc,append(child){this.children.push(child);},setAttribute(k,v){this[k]=v;},addEventListener(k,fn){this.events[k]=fn;}})};
 let root;const draw=()=>{root=doc.createElement('main');ui.render(root,plugin,draw);};draw();
 const nodes=n=>[n,...n.children.flatMap(nodes)];
 const click=async label=>{const button=nodes(root).find(x=>x.tag==='button'&&x.textContent===label);assert.ok(button,label);await button.events.click();};
 const fill=(key,value)=>{const n=nodes(root).find(x=>x.dataset.focus==='k-'+key);assert.ok(n,key);n.value=value;n.events.input();};
 return {click,fill,has:label=>nodes(root).some(x=>x.tag==='button'&&x.textContent===label)};
}
test('读服务：配对文件失效后可停止，解除配对不丢失停止失败的子进程',async()=>{
 const data={pair_file:'pair.json',items:[],sequence:1};let attempts=0;
 const child={kill(){return ++attempts>1;}};
 const state={data,page:'连接',fields:{},server:child,online:true,visible:1};
 const plugin={config:{runtimeRoot:'runtime',candidateRoot:'candidate'},knowledgeState:state,
  Host:{async knowledge(q){assert.ok(['list','unpair'].includes(q.action));return {...data,pair_file:null};}}};
 const {click,has}=workbench(plugin);
 await click('重新读取');assert.ok(has('停止读服务'));assert.ok(!has('创建配对文件'));
 assert.equal(state.online,false);assert.equal(state.visible,null);
 state.data=data;await click('连接');await click('解除配对');assert.equal(attempts,0);
 await click('确认解除配对');assert.equal(attempts,1);assert.equal(state.data.pair_file,null);
 assert.equal(state.server,child);assert.match(state.feedback,/停止/);assert.ok(has('停止读服务'));
 await click('停止读服务');assert.equal(attempts,2);assert.equal(state.server,null);assert.ok(has('创建配对文件'));
 state.data=data;await click('连接');await click('解除配对');await click('确认解除配对');
 assert.equal(attempts,2);assert.ok(!has('停止读服务'));
});
test('工作台控件连真实 CLI：预览、索引、收藏与授权分开、复核、配对检查',async t=>{
 const {write,run,call,dir,data}=setup(t);const source=write('案例.md',pine);
 const plugin={config:{dataRoot:data,runtimeRoot:runtime,candidateRoot:path.dirname(path.dirname(cli))},Host:{async knowledge(q){const r=call('knowledge',q);if(r.error)throw Error(r.error);return r;}},knowledgeState:{data:run('list'),page:'资料与批注',fields:{},feedback:''}};
 const {click,fill}=workbench(plugin);
 fill('path',dir);await click('预览范围');assert.ok(plugin.knowledgeState.plan);
 fill('path',source);await click('确认就地索引');assert.equal(run('list').items.length,0);
 await click('预览范围');await click('确认就地索引');await click('收藏');const b=run('list').items[0];assert.ok(b.starred&&!b.grant);
 await click('授权助手读取此版');assert.equal(run('list').items[0].grant,null);await click('确认授权助手读取此版');assert.equal(run('list').items[0].grant,b.revision_id);
 await click('查找');fill('query','松针');await click('检索');await click('提炼候选');await click('提炼复核');await click('复核并保留');
 const entry=run('list').insights[0].entry;fill('scope'+entry.id,'工作');await click('批准为本机记忆');assert.equal(run('list').insights[0].validity,'current');
 await click('连接');await click('创建配对文件');assert.ok(plugin.knowledgeState.data.pair_file);
 if(process.env.MENSLINK_SELECTION_CLI){
  t.after(()=>plugin.knowledgeState.server?.kill());await click('启动读服务');assert.equal(plugin.knowledgeState.online,true,plugin.knowledgeState.feedback);
  await click('检查服务');assert.equal(plugin.knowledgeState.visible,1);await click('停止读服务');
 }
 await click('解除配对');await click('确认解除配对');assert.equal(run('list').pair_file,null);
});
test('范围外文件链接和目录联接均不参与索引',t=>{
 const {index,run,dir,root,read}=setup(t);const outside=path.join(root,'outside');fs.mkdirSync(outside);
 const file=path.join(outside,'不公开.md');fs.writeFileSync(file,'范围外字样');
 fs.linkSync(file,path.join(dir,'link.md'));fs.symlinkSync(outside,path.join(dir,'dirlink'),'junction');
 const preview=run('preview',{path:dir});assert.equal(preview.files.length,2);assert.ok(preview.files.every(f=>f.error==='links_not_allowed'));
 assert.deepEqual(index(),[]);assert.equal(read('search',{query:'范围外字样'}).hits.length,0);
});
test('10001 来源、约 6 MB 的导航：完整校验和首尾定位，超限保留普通正文并报错',async t=>{
 const {write,index,read,dir,run,lib,data}=setup(t);const rows=[],parts=[];let offset=0;
 for(let i=0;i<10001;i++){
  const text=`第${i}篇🌲正文和末尾例外\r\n`;
  const r=segment('合卷.md','',text,'origin-'+i);r.export_start+=offset;r.export_end+=offset;offset=r.export_end;
  rows.push({...r,extra:'z'.repeat(342)});parts.push(text);
 }
 const nav=navigation(rows);t.diagnostic(`navigation_bytes=${Buffer.byteLength(nav)}`);
 assert.ok(Buffer.byteLength(nav)>=6000000);write('合卷.md',parts.join(''));write('导航.md',nav);
 const start=Date.now(),items=index();t.diagnostic(`preview_confirm_ms=${Date.now()-start}`);
 const b=items.find(x=>x.path.endsWith('合卷.md'));assert.equal(b.links?.length,10001,items.find(x=>x.path.endsWith('导航.md')).map_issue);
 for(const i of [0,5000,10000]){
  const top=Date.now();const r=read('search',{query:`第${i}篇`,mode:'lexical'});assert.equal(r.hits?.[0]?.source_ranges?.[0]?.source_id,'origin-'+i,r.error);
  assert.equal(r.hits[0].match_char,b.links[i].start_char);t.diagnostic(`lookup_${i}_ms=${Date.now()-top}`);
 }
 for(const entry of items)run('grant',bind(entry));
 const pair=run('pair');const host=processFor(t,[cli,'serve','--data-root',data]);const tool=await client(t,pair.pair_file);
 const tick=Date.now(),result=await tool('search',{library_id:lib,query:'第10000篇'});
 assert.equal(result.hits?.[0]?.source_ranges?.[0]?.source_id,'origin-10000',result.error);t.diagnostic(`mcp_hybrid_ms=${Date.now()-tick}`);
 const last=result.hits[0];const page=await tool('fetch',{library_id:lib,...bind(last),chunk_id:last.chunk_id,start_char:last.match_char});
 assert.ok(page.hit?.excerpt.startsWith('第10000篇'),page.error);host.kill();
 const tooMany=Array(16385).fill(segment('合卷.md','',parts[0],'S'));write('导航.md',navigation(tooMany));
 const failed=index();assert.equal(failed.find(x=>x.path.endsWith('导航.md')).map_issue,'map_row_limit');assert.equal(failed.find(x=>x.path.endsWith('合卷.md')).links,null);
 assert.equal(read('search',{query:'第10000篇',mode:'lexical'}).hits.length,1);
});

test('跨页复制和旧入口回放使用同一字符区间；重开、失效替代和记忆独立命中',t=>{
 const {call,write,read,index,run}=setup(t);
 const text='甲🌲'.repeat(2300)+'最后一段明确更正';const file=write('甲.md',text);write('乙.md','替代口径');
 const items=index(),a=items.find(x=>x.path===file),b=items.find(x=>x!==a);
 const q={query:'最后一段',mode:'lexical'},hit=read('search',q).hits[0];
 const ref={...bind(hit),chunk_id:hit.chunk_id};const args={...ref,start_char:0,max_chars:3000};const first=read('fetch',args);
 const before=run('list').sequence;assert.equal(run('refresh').sequence,before);
 const second=read('fetch',{...args,cursor:first.next_cursor}).hit;
 const replay={operation:'fetch',...ref,start_char:second.locator.start_char,end_char:second.locator.end_char};
 assert.equal(call('catalog',replay).hit.excerpt,second.excerpt);assert.equal(call('catalog',{...replay,end_char:999999}).error,'invalid_argument');
 const mem=run('extract',ref).insights[0].entry;
 const v=run('review',{id:mem.id,expected:String(run('list').sequence),text:'仅记忆可见文字'});
 run('approve',{id:mem.id,expected:String(v.sequence),scope:a.project});
 const result=read('search',{query:'仅记忆可见文字',mode:'lexical',project:a.project});
 assert.equal(result.total_hits,0);assert.equal(result.result_status,'evidence_candidates');assert.ok(result.memories[0].start_char>1000);
 const edge={...bind(a),other_id:b.source_id,other_revision:b.revision_id};run('relate',{...edge,kind:'replaced_by'});run('withdraw',bind(b));
 assert.equal(run('relate',{...edge,kind:'remove'}).insights[0].validity,'stale');assert.equal(read('search',q).hits.length,1);
 call('catalog',{operation:'withdraw',source_id:a.source_id});assert.ok(call('catalog',replay).error);assert.equal(run('list').items.find(x=>x.source_id===a.source_id).state,'withdrawn');
});

test('部分授权和导航变更不泄漏原始映射；失去配对文件立即拒绝现有桥',async t=>{
 const {run,index,write,lib,data,dir,read}=setup(t);const nav=write('导航.md',navigation([segment('正文.md','',pine,'私有原始编号')]));write('正文.md',pine);
 const items=index(),a=items.find(x=>x.path===nav),b=items.find(x=>x!==a);
 const pair=run('pair');processFor(t,[cli,'serve','--data-root',data]);const tool=await client(t,pair.pair_file);
 run('grant',bind(a));const found=await tool('search',{library_id:lib,query:'导航'});assert.equal(found.hits.length,1);assert.ok(!JSON.stringify(found).includes('私有原始编号'));
 const h=found.hits[0];const body=await tool('fetch',{library_id:lib,...bind(h),chunk_id:h.chunk_id,start_char:0});assert.equal(body.hit.excerpt,'# 导航\n');
 run('grant',bind(b));assert.equal((await tool('search',{library_id:lib,query:'松针'})).hits[0].source_ranges.length,1);
 run('deny',bind(a));assert.equal((await tool('search',{library_id:lib,query:'松针'})).hits[0].source_ranges.length,0);
 fs.appendFileSync(nav,'变化');assert.ok(!run('list',{compact:true}).items.find(x=>x.path===b.path).link_count);
 fs.unlinkSync(pair.pair_file);assert.equal((await tool('status',{library_id:lib})).error,'pair_required');assert.equal(run('list').pair_file,null);
 assert.equal(read('search',{query:'松针'}).hits.length,1);
});

test('旧导入与原地登记复用来源；目录整体改名需复核每份原文，保留批注和撤销',t=>{
 const {run,call,write,index,read,dir,root,data}=setup(t);
 const file=write('原件.md',pine);write('夹/同名.md','灰鲸');
 function legacy(command,args){const r=spawnSync(sdk,[cli,command,'--data-root',data,...args],{windowsHide:true,env,encoding:'utf8'});return command==='preview'?r.stdout:JSON.parse(r.stdout);}
 const manifest=path.join(root,'manifest.json');fs.writeFileSync(manifest,legacy('preview',['--root',dir,'--file',file]));
 const old=legacy('import',['--manifest',manifest]);const items=index(),a=items.find(x=>x.path===file),b=items.find(x=>x!==a);
 assert.ok(old.source_id);assert.equal(old.source_id,a.source_id);assert.equal(read('search',{query:'松针'}).source_count,1);
 assert.equal(legacy('import',['--manifest',manifest]).source_id,a.source_id);
 run('organize',{...bind(a),text:'原批注',expected:String(run('list').sequence)});run('grant',bind(a));run('withdraw',bind(b));
 const moved=path.join(root,'迁移');const input={id:a.shelf_id,path:moved};fs.mkdirSync(path.join(moved,'夹'),{recursive:true});for(const b of items)fs.copyFileSync(b.path,path.join(moved,path.relative(dir,b.path)));
 assert.equal(call('knowledge',{action:'preview',...input}).error,'relink_conflict');fs.renameSync(dir,path.join(root,'归档'));
 const preview=run('preview',input);fs.writeFileSync(path.join(moved,'原件.md'),'被改动');
 assert.equal(call('knowledge',{action:'confirm',...input,token:preview.token}).error,'relink_conflict');
 fs.writeFileSync(path.join(moved,'原件.md'),pine);const check=run('preview',input);run('confirm',{...input,token:check.token});
 const current=run('list').items.find(x=>x.source_id===a.source_id);assert.equal(current.note,'原批注');assert.equal(current.grant,null);
 assert.equal(read('search',{query:'松针'}).hits[0].revision_id,a.revision_id);assert.equal(read('search',{query:'灰鲸'}).hits.length,0);
});

test('已连接的只读桥：改名不继承权限，删除与恢复快照不能复活旧引用',async t=>{
 const {run,index,write,lib,data,dir,call,read}=setup(t);
 const original=write('网页 - 原始资料.md',pine),dest=path.join(dir,'改名.md');
 const nav=write('资料导航.md',navigation([segment(path.basename(original),'',pine,'S1')]));
 const items=index(),a=items.find(x=>x.path===original),n=items.find(x=>x.path===nav);
 const pair=run('pair');processFor(t,[cli,'serve','--data-root',data]);const tool=await client(t,pair.pair_file);
 const id={library_id:lib},q={...id,query:'松针',mode:'lexical'};
 run('grant',bind(a));run('grant',bind(n));const h=(await tool('search',q)).hits[0];
 assert.equal(h.source_ranges[0].source_id,'S1');const f={...id,...bind(h),chunk_id:h.chunk_id,start_char:0};
 const {backup}=call('backup',{operation:'create'});
 fs.renameSync(original,dest);assert.ok((await tool('fetch',f)).error);
 const moved=index(dest,bind(a)).find(x=>x.path===dest);assert.deepEqual(bind(moved),bind(a));assert.equal(moved.grant,null);
 assert.deepEqual(read('search',q).hits[0].source_ranges,[]);assert.ok((await tool('fetch',f)).error);
 run('grant',bind(moved));assert.equal((await tool('fetch',f)).hit.excerpt,pine);
 fs.unlinkSync(dest);run('refresh');assert.ok((await tool('fetch',f)).error);assert.equal(read('search',q).hits.length,0);
 run('deny',bind(n));run('unpair');assert.equal(fs.existsSync(pair.pair_file),false);
 assert.equal((await tool('status',id)).error,'pair_required');
 run('rollback',{id:backup.id,expected:String(run('list').sequence)});
 const after=run('list');assert.equal(after.pair_file,null);assert.ok(after.items.every(x=>!x.grant));
 assert.equal(fs.existsSync(original)||fs.existsSync(dest),false);assert.equal(read('search',q).hits.length,0);
 const next=run('pair');assert.notEqual(next.pair_file,pair.pair_file);
 assert.equal((await tool('status',id)).error,'pair_required');const fresh=await client(t,next.pair_file);
 assert.equal((await fresh('status',id)).source_count,0);assert.ok((await fresh('fetch',f)).error);
 run('unpair');assert.equal(fs.existsSync(next.pair_file),false);
});

test('项目连接：真实双桥、重启、独立许可、旧引用、默认通道隔离',async t=>{
 const {write,index,lib,data,run,call}=setup(t);
 write('甲.md',pine);write('乙.md','灰鲸资料');const items=index();
 const a=items.find(b=>b.path.endsWith('甲.md')),b=items.find(b=>b!==a);
 run('grant',bind(a));let state=run('pair');
 const change=(action,params={})=>state=run(action,{expected:String(state.sequence),...params});
 const [A]=change('connect',{project:'工程 A'}).readers;
 const [,B]=change('connect',{project:'工程 B'}).readers;
 assert.equal(call('knowledge',{action:'connect',project:'工程 A',expected:String(state.sequence)}).error,'reader_conflict');
 assert.equal(call('knowledge',{action:'allow_reader',id:A.id,...bind(a),expected:'0'}).error,'workspace_changed');
 change('autostart',{enabled:true});assert.ok(state.auto_start);
 const service=()=>processFor(t,[cli,'serve','--data-root',data]);let child=service();
 const first=await client(t,A.pair_file),second=await client(t,B.pair_file),legacy=await client(t,state.pair_file);
 const q={library_id:lib,query:'松针',mode:'lexical'};
 assert.equal((await first('status',{})).source_count,0);assert.equal((await second('search',q)).hits.length,0);
 assert.equal((await legacy('status',{})).source_count,1);
 change('allow_reader',{id:A.id,...bind(a)});change('allow_reader',{id:B.id,...bind(b)});
 assert.equal(run('probe',{id:A.id}).source_count,1);
 assert.equal((await first('status',{})).connection_id,A.id);assert.equal((await second('status',{})).connection_id,B.id);
 const h=(await first('search',q)).hits[0],ref={library_id:lib,...bind(h),chunk_id:h.chunk_id};
 assert.equal((await first('fetch',ref)).hit.excerpt,pine);
 assert.equal((await second('fetch',ref)).error,'version_not_found_or_not_authorized');
 assert.equal((await second('search',{...q,project:'工程 A'})).hits.length,0);
 const exited=new Promise(ok=>child.once('exit',ok));child.kill();await exited;
 child=service();const reload=await client(t,A.pair_file);
 assert.equal((await reload('fetch',ref)).hit.excerpt,pine);assert.equal((await first('status',{})).source_count,1);
 change('deny_reader',{id:A.id,...bind(a)});
 assert.equal((await reload('status',{})).source_count,0);assert.equal((await first('fetch',ref)).error,'version_not_found_or_not_authorized');
 assert.equal((await legacy('fetch',ref)).hit.excerpt,pine);change('unpair');
 assert.equal((await second('search',{...q,query:'灰鲸'})).hits.length,1);
 change('disconnect',{id:A.id});assert.ok(!fs.existsSync(A.pair_file));assert.equal((await first('status',{})).error,'pair_required');
 assert.equal((await second('status',{})).source_count,1);assert.ok(state.auto_start);
 change('disconnect',{id:B.id});assert.equal((await second('status',{})).error,'pair_required');assert.equal(state.auto_start,false);
 assert.ok(state.items.every(x=>!x.readers?.length));child.kill();
});

test('持续归档：范围确认、离线补漏、写入竞争、重复事件、改名、停止和恢复隔离',async t=>{
 const {dir,root,call,write,run,read,index}=setup(t);
 const daily=require('../../integrations/obsidian/daily');
 const p=write('公开.md',pine);write('私人.txt','忽略');write('~锁.md','忽略');write('记录.tmp.md','忽略');write('.private/私人.md','忽略');
 const outside=path.join(root,'other');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'private.md'),'忽略');
 fs.symlinkSync(outside,path.join(dir,'linked'),'junction');
 const plugin={config:{vaultRoot:root,runtimeRoot:runtime,candidateRoot:path.dirname(path.dirname(cli))},Host:{async knowledge(q){const r=call('knowledge',q);if(r.error)throw Object.assign(Error(r.error),{code:r.error});return r;}},knowledgeState:{data:run('list'),page:'资料与批注',fields:{}}};
 const {fill,click}=workbench(plugin),s=plugin.knowledgeState;
 fill('path',root);await click('预览持续归档');assert.ok(!s.plan);
 fill('path',dir);await click('预览持续归档');assert.equal(run('list').shelves.length,0);assert.equal(s.plan.files.length,2);
 assert.equal(call('knowledge',{action:'confirm',path:dir,token:s.plan.token}).error,'changed_since_preview');
 await click('确认并持续索引');const shelf=s.data.shelves[0],b=s.data.items[0];assert.ok(shelf.follow);assert.equal(s.data.items.length,1);
 await click('连接');fill('readerName','资料组');await click('创建项目连接');await click('确认创建项目连接');
 const reader=s.data.readers[0];assert.ok(reader.pair_file);
 await click('随工作台恢复读服务');await click('确认随工作台恢复读服务');assert.ok(s.data.auto_start);
 await click('资料与批注');await click('授权此版：资料组');await click('确认授权此版：资料组');
 assert.deepEqual(s.data.items[0].readers,[reader.id]);
 const backup=call('backup',{operation:'create'}).backup;
 write('卷二/新增.md','离线新增');write('公开.md','正在写入');
 const sync=(settle=async()=>{})=>daily.reconcile(plugin,s,settle);
 assert.equal(await sync(()=>write('公开.md','新修订')),false);
 assert.equal(run('list').items.length,1);assert.equal(read('search',{query:'松针'}).hits.length,0);
 assert.ok(await sync());const fresh=s.data.items.find(x=>x.path===p);assert.equal(fresh.source_id,b.source_id);
 assert.notEqual(fresh.revision_id,b.revision_id);assert.ok(s.data.items.every(x=>!x.readers?.length&&!x.grant));
 assert.equal(read('search',{query:'离线新增'}).source_count,1);assert.equal(read('search',{query:'忽略'}).source_count,0);
 const seq=s.data.sequence;assert.equal(await sync(),false);assert.equal(run('list').sequence,seq);
 const next=path.join(dir,'改名.md');fs.renameSync(p,next);assert.ok(await sync());assert.equal(s.data.items.length,2);
 const moved=index(next,bind(fresh)).find(x=>x.path===next);assert.equal(moved.source_id,b.source_id);
 fs.unlinkSync(next);assert.ok(await sync());assert.equal(read('search',{query:'新修订'}).source_count,0);
 await click('资料与批注');await click('停止跟踪');assert.equal(s.data.shelves[0].follow,false);
 write('停止后.md','未授权范围');assert.equal(await sync(),false);
 assert.equal(call('knowledge',{action:'preview',path:dir,scope:shelf.id,kind:'sync'}).error,'scope_inactive');
 const target=path.join(root,'copy');assert.equal(call('backup',{operation:'restore-copy',id:backup.id,target_root:target}).activated,false);
 const detached=spawnSync(sdk,[cli,'knowledge','--data-root',target,'--request','-'],{input:'{"action":"list"}',windowsHide:true,env,encoding:'utf8'});
 const copy=JSON.parse(detached.stdout);assert.deepEqual(copy.readers,[]);assert.equal(copy.auto_start,false);assert.equal(copy.shelves[0].follow,false);assert.ok(!copy.items[0].readers);
 await click('连接');await click('解除项目连接');await click('确认解除项目连接');assert.ok(!fs.existsSync(reader.pair_file));
});

test('重载恢复：插件生命周期、离线补漏、已配对桥重连、变更不继承授权',async t=>{
 const {dir,root,data,lib,write,run,index,call,read}=setup(t);
 const ui=require('../../integrations/obsidian/knowledge'),daily=require('../../integrations/obsidian/daily');
 const initial=write('原件.md',pine),[b]=index(dir,{kind:'follow'});
 let st=run('list');const set=(action,args)=>st=run(action,{...args,expected:String(st.sequence)});
 const [reader]=set('connect',{project:'恢复'}).readers;
 set('allow_reader',{id:reader.id,...bind(b)});set('autostart',{enabled:true});
 const fakeRoot=path.join(root,'candidate');fs.mkdirSync(fakeRoot);
 fs.symlinkSync(path.dirname(cli),path.join(fakeRoot,'cli'),'junction');
 const config={candidateRoot:fakeRoot,runtimeRoot:runtime,vaultRoot:root,dataRoot:data};
 const text=daily.connection(config,reader.pair_file);
 assert.match(text,/enabled_tools = \["status", "search", "fetch"\]/);assert.ok(!text.includes(JSON.parse(fs.readFileSync(reader.pair_file)).pair));
 let cleanup=[];const plugin={config,notifyCollection(){},register(fn){cleanup.push(fn);},Host:{async knowledge(q){const r=call('knowledge',q);if(r.error)throw Error(r.error);return r;}}};
 const close=async()=>{const p=plugin.knowledgeState?.server;const exited=p?new Promise(ok=>p.once('exit',ok)):Promise.resolve();for(const fn of cleanup.splice(0))fn();await exited;};t.after(close);
 ui.init(plugin);await plugin.knowledgeState.ready;assert.ok(plugin.knowledgeState.online,plugin.knowledgeState.feedback);
 const tool=await client(t,reader.pair_file),q={library_id:lib,query:'松针',mode:'lexical'};
 const hit=(await tool('search',q)).hits[0],ref={library_id:lib,...bind(hit),chunk_id:hit.chunk_id};
 await close();write('新资料.md','离线补漏');ui.init(plugin);await plugin.knowledgeState.ready;
 assert.equal((await tool('fetch',ref)).hit.excerpt,pine);
 const deadline=Date.now()+18000;
 while(!plugin.knowledgeState.archiveStatus&&Date.now()<deadline)await new Promise(ok=>setTimeout(ok,100));
 assert.equal(read('search',{query:'离线补漏'}).source_count,1);assert.equal((await tool('search',{...q,query:'离线补漏'})).source_count,0);
 fs.appendFileSync(initial,'追加批注');assert.equal((await tool('fetch',ref)).error,'version_not_found_or_not_authorized');
 await daily.reconcile(plugin,plugin.knowledgeState,async()=>{});assert.equal((await tool('status',{})).source_count,0);
 await close();st=run('list');set('disconnect',{id:reader.id});ui.init(plugin);await plugin.knowledgeState.ready;
 assert.ok(!plugin.knowledgeState.server);assert.ok(!fs.existsSync(reader.pair_file));
});

test('目录丢失停止授权，不接管同路径重建的文件夹',async t=>{
 const {dir,root,write,run,index,read}=setup(t);write('例.md',pine);
 const [b]=index(dir,{kind:'follow'});const state=run('grant',bind(b));
 fs.renameSync(dir,path.join(root,'moved'));
 const s={data:state};const daily=require('../../integrations/obsidian/daily');
 const plugin={Host:{knowledge:async q=>run(q.action,q)}};
 assert.ok(await daily.reconcile(plugin,s));assert.ok(s.data.shelves[0].paused);assert.ok(!s.data.shelves[0].follow);
 write('私人.md','私有资料');assert.equal(await daily.reconcile(plugin,s),false);
 assert.ok(!s.data.items[0].grant);assert.equal(read('search',{query:'私有资料'}).source_count,0);
});

test('离线替换同名目录，身份不同，不自动扫描新目录',t=>{
 const {dir,root,write,run,index,call}=setup(t);write('例.md',pine);
 const [b]=index(dir,{kind:'follow'});const shelf=run('grant',bind(b)).shelves[0];
 fs.renameSync(dir,path.join(root,'old'));write('私人.md','不应入库');
 assert.equal(call('knowledge',{action:'preview',kind:'sync',scope:shelf.id,path:dir}).error,'scope_inactive');
 const reloaded=run('refresh');assert.equal(reloaded.shelves[0].follow,false);assert.equal(reloaded.shelves[0].paused,true);
 assert.equal(reloaded.items.length,1);assert.ok(!reloaded.items[0].grant);
});
