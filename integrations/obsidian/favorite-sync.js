"use strict";
const http=require('node:http');
const {randomBytes,timingSafeEqual}=require('node:crypto');
const EXTENSION_ID='jcfeeidegmdghpdhlnpefhhnpbjomlfh';
const ORIGIN='chrome-extension://'+EXTENSION_ID;
// A bounded local input channel; no paths, cookies, remote fetch or arbitrary commands.
async function listenSync({execute,onChange=()=>{},lifetime=30*60*1000}){
 let secret=randomBytes(32).toString('hex');
 let closed=false,inflight=false,account=null,runId=null,last=null,port,pending=Promise.resolve();
 const expires=Date.now()+lifetime;
 const server=http.createServer(async(req,res)=>{
  const reply=(code,value)=>{if(res.destroyed)return;res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
  const origin=req.headers.origin;
  if(req.headers.host!==`127.0.0.1:${port}`||req.url!=='/sync'||(origin&&origin!==ORIGIN)){reply(403,{error:'origin_rejected'});return;}
  if(origin===ORIGIN){res.setHeader('Access-Control-Allow-Origin',ORIGIN);res.setHeader('Vary','Origin');}
  if(req.method==='OPTIONS'){
   if(origin!==ORIGIN){reply(403,{error:'origin_rejected'});return;}
   res.setHeader('Access-Control-Allow-Methods','POST');res.setHeader('Access-Control-Allow-Headers','authorization,content-type,x-menslink-client');res.setHeader('Access-Control-Allow-Private-Network','true');reply(200,{});return;
  }
  const auth=req.headers.authorization||'',expected='Bearer '+secret;
  if(closed||Date.now()>expires){reply(410,{error:'pairing_expired'});return;}
  if(req.method!=='POST'||req.headers['x-menslink-client']!==EXTENSION_ID||!/^Bearer [a-f0-9]{64}$/.test(auth)||!timingSafeEqual(Buffer.from(auth),Buffer.from(expected))){reply(403,{error:'pairing_required'});return;}
  if(inflight){reply(409,{error:'request_in_progress'});return;}
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')){reply(415,{error:'json_required'});return;}
  inflight=true;let size=0,parts=[];
  try{
   for await(const chunk of req){size+=chunk.length;if(size>1024*1024)throw Error('request_too_large');parts.push(chunk);}
   const input=JSON.parse(Buffer.concat(parts).toString('utf8'));
   if(!input||Array.isArray(input)||typeof input!=='object'||!['begin','batch','finish','status'].includes(input.operation))throw Error('operation_rejected');
   const permitted=['operation','account_id','run_id','batch_id','rows','reason','limit','caption_issue'];
   if(Object.keys(input).some(k=>!permitted.includes(k)))throw Error('field_rejected');
   if(!/^[a-f0-9]{24}$/.test(input.account_id||''))throw Error('account_invalid');
   if(account&&input.account_id!==account)throw Error('account_changed');
   if(runId&&input.operation==='begin')throw Error('already_started');
   if(!runId&&input.operation!=='begin')throw Error('begin_required');
   if(runId&&input.run_id!==runId)throw Error('run_mismatch');
   if(input.operation==='begin'&&![5,15,30].includes(input.limit))throw Error('limit_invalid');
   if(input.operation==='batch'&&(!Array.isArray(input.rows)||input.rows.length<1||input.rows.length>5))throw Error('rows_invalid');
   if(closed)throw Error('pairing_expired');
   pending=execute(input);const result=await pending;account=input.account_id;runId=result.run?.run_id||runId;last=result;
   reply(200,{run:result.run,projection:result.projection?{failures:result.projection.failures.length}:undefined});
   if(input.operation==='finish')void close();
   notify();
  }catch(error){reply(400,{error:error.code||'sync_rejected',message:error.message||'同步未完成'});}
  finally{inflight=false;}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;server.keepAliveTimeout=1000;
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.removeListener('error',reject);port=server.address().port;resolve();});});
 const timer=setTimeout(()=>void close('browser_closed'),lifetime);timer.unref?.();
 function notify(){try{onChange(last);}catch{}}
 async function close(reason='cancelled'){
  if(closed)return;closed=true;secret='';clearTimeout(timer);server.close();server.closeIdleConnections?.();
  // Requests already inside the Core transaction may complete; no later request is admitted.
  try{await pending;}catch{}
  if(runId&&last?.run?.state==='running'){try{last=await execute({operation:'finish',account_id:account,run_id:runId,reason});}catch{}}
  notify();
 }
 return {get code(){return closed?'':`menslink-sync-v1:${port}:${secret}`;},port,expires,get last(){return last;},get closed(){return closed;},close};
}
function createSyncHost(plugin,{processing,favorites}){
 let connection=null,error='',saved=null,starting=null;
 const api=payload=>processing.favoriteSync({vault_root:plugin.app.vault.adapter.getBasePath(),...payload});
 async function execute(payload){const result=await api(payload);if(payload.operation==='batch'){
   try{result.projection=await favorites.receive(result.cards,result.account);}
   catch(err){result.projection={failures:result.cards.map(card=>({id:card.id,title:card.title,message:err.message}))};}
   plugin.config.favoriteImportAccount??=plugin.config.favoriteAccount||'本人';
   plugin.favoriteListUI={account:result.account,cards:null};plugin.config.favoriteAccount=result.account;
  }
  plugin.config.favoriteSyncLast={accountId:payload.account_id,runId:result.run.run_id};
  saved=result;
  try{await plugin.saveData(plugin.config);}catch(err){error='同步内容已入库，但工作台设置未保存。'+err.message;}
  return result;
 }
 plugin.register(()=>{void connection?.close('browser_closed');});
 return {
  async start(){if(starting)return starting;if(connection&&!connection.closed&&(!connection.last||connection.last.run.state==='running'))return connection;starting=(async()=>{await connection?.close();error='';saved=null;connection=await listenSync({execute,onChange:()=>plugin.notifyCollection?.()});return connection;})();try{return await starting;}finally{starting=null;}},
  async stop(){await connection?.close();plugin.notifyCollection?.();},
  async refresh(accountId,runId){const ref=plugin.config.favoriteSyncLast;if(!accountId&&!ref)throw Error('还没有同步记录。');saved=await api({operation:'status',account_id:accountId||ref.accountId,run_id:runId||ref.runId});plugin.notifyCollection?.();return saved;},
  get state(){return {active:!!connection&&!connection.closed&&(!connection.last||connection.last.run.state==='running'),code:connection?.closed?'':connection?.code||'',expires:connection?.expires,run:connection?.last?.run||saved?.run,projection:connection?.last?.projection||saved?.projection,error};}
 };
}
function renderSync(parent,plugin,redraw){
 const host=plugin.Host.sync;if(!host)return;
 const doc=parent.ownerDocument,e=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;parent.append(n);return n;};
 const state=host.state;
 e('h3','从小红书同步');e('p','先在这里开启接收，再到浏览器的本人收藏页点击 MensLink 扩展。每次最多 30 条，保存标题和可见配文。').className='mla-muted';
 const act=async fn=>{try{await fn();plugin.favoriteSyncError='';}catch(err){plugin.favoriteSyncError=err.message;}redraw();};
 const button=(label,fn)=>{const b=e('button',label);b.type='button';b.className='mla-button';b.dataset.focus='sync-'+label;b.addEventListener('click',()=>void act(fn));return b;};
 if(!state.active)button('开启本次同步接收',()=>host.start());
 else{
  e('p','接收已开启，有效 30 分钟。复制连接码后，在浏览器扩展里粘贴并确认范围。').className='mla-muted';
  button('复制本次连接码',()=>require('electron').clipboard.writeText(host.state.code));
  button('停止接收',()=>host.stop());
 }
 if(plugin.config.favoriteSyncLast)button('查看最近一次同步结果',()=>host.refresh());
 const details=e('details');const summary=doc.createElement('summary');summary.textContent='首次使用：安装浏览器扩展';details.append(summary);const p=doc.createElement('p');p.className='mla-path';p.textContent='在 Chrome 或 Edge 的扩展管理页开启开发者模式，点击“加载已解压的扩展程序”，选择下列目录。扩展仅请求本机连接与小红书页面读取，不索取密码或 Cookie。';details.append(p);const location=doc.createElement('p');location.className='mla-path';location.textContent=require('node:path').join(plugin.config.candidateRoot||'', 'browser');details.append(location);
 if(state.run){const r=state.run;const states={running:'采集中',completed_observation:'已观察到页尾',partial:'部分完成',blocked:'等待本人操作',cancelled:'已停止',failed:'未完成'};const message=e('p',`本次：${states[r.state]||r.state} · 观察 ${r.observed_count} 条 · 配文 ${r.body_count} · 仅标题 ${r.title_count} · 总量未知${r.reason?' · '+({range_limit:'达到本次上限',no_progress:'滚动未出现新条目',page_end:'观察到页尾',page_changed:'页面变化',login_required:'需要登录',captcha_required:'需要验证',browser_closed:'连接已关闭',cancelled:'用户停止',failed:'运行错误'}[r.reason]||r.reason):''}`);message.className='mla-muted';message.setAttribute('role','status');if(r.state==='running'&&!state.active)e('p','上次运行未收到结束回执，可能是页面或宿主关闭。不会自动恢复访问；重新开启接收后手动发起，已保存条目会去重。').className='mla-muted';}
 if(state.projection?.failures?.length)e('p','部分卡片待写入，请到中栏“平台收藏”继续写入。').className='mlf-error';
 if(state.run?.caption_issues?.length){
  const issues=e('details');const title=doc.createElement('summary');title.textContent='本次缺少配文的条目';issues.append(title);
  for(const issue of state.run.caption_issues){const item=doc.createElement('p');
   item.textContent=issue.title+' · '+({body_unavailable:'页面未提供可见配文',body_too_large:'配文超过本次上限',detail_timeout:'详情加载超时',detail_unavailable:'详情不可用'}[issue.reason]||'未取得配文');
   item.className='mla-path';issues.append(item);}
 }
 if(state.error)e('p',state.error).className='mlf-error';
 if(plugin.favoriteSyncError)e('p',plugin.favoriteSyncError).className='mlf-error';
 e('hr');
}
module.exports={listenSync,createSyncHost,renderSync,EXTENSION_ID};
