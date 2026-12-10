"use strict";
const http=require('node:http');
const {randomBytes,timingSafeEqual}=require('node:crypto');
const EXTENSION_ID='jcfeeidegmdghpdhlnpefhhnpbjomlfh';
const ORIGIN='chrome-extension://'+EXTENSION_ID;
const limits=[5,15,30];
const defaultLimit=config=>limits.includes(config?.favoriteSyncLimit)?config.favoriteSyncLimit:5;
// A bounded local input channel; no paths, cookies, remote fetch or arbitrary commands.
async function listenSync({execute,onChange=()=>{},lifetime=30*60*1000,limit=5}){
 if(!limits.includes(limit))throw Error('请选择每次同步 5、15 或 30 条。');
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
   if(input?.operation==='scope'&&Object.keys(input).length===1){reply(200,{limit});return;}
   if(!input||Array.isArray(input)||typeof input!=='object'||!['begin','batch','finish','status'].includes(input.operation))throw Error('operation_rejected');
   const permitted=['operation','account_id','run_id','batch_id','rows','reason','limit','caption_issue'];
   if(Object.keys(input).some(k=>!permitted.includes(k)))throw Error('field_rejected');
   if(!/^[a-f0-9]{24}$/.test(input.account_id||''))throw Error('account_invalid');
   if(account&&input.account_id!==account)throw Error('account_changed');
   if(runId&&input.operation==='begin')throw Error('already_started');
   if(!runId&&input.operation!=='begin')throw Error('begin_required');
   if(runId&&input.run_id!==runId)throw Error('run_mismatch');
   if(input.operation==='begin'&&input.limit!==limit)throw Error(`本次范围为 ${limit} 条，请在扩展中使用相同条数。`);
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
 return {get code(){return closed?'':`menslink-sync-v1:${port}:${secret}`;},port,expires,limit,get last(){return last;},get closed(){return closed;},close};
}
function createSyncHost(plugin,{processing,favorites}){
 let connection=null, error='', saved=null, starting=null, revision=0;
 const unresolved=new Set();
 const api=payload=>processing.favoriteSync({vault_root:plugin.app.vault.adapter.getBasePath(),...payload});
 function changed(){revision++;plugin.notifyCollection?.();}
 async function execute(payload){
  const result=await api(payload.operation==='batch'?{...payload,enqueue:true}:payload);
  if(payload.operation==='batch'){
   try{result.projection=await favorites.receive(result.cards,result.account,result.entries);}
   catch(err){result.projection={failures:result.cards.map(card=>({id:card.id,title:card.title,message:err.message}))};}
   for(const card of result.cards)unresolved.delete(card.id);
   for(const failure of result.projection.failures)unresolved.add(failure.id);
   plugin.config.favoriteImportAccount??=plugin.config.favoriteAccount||'本人';
   plugin.favoriteListUI={account:result.account,cards:null};plugin.config.favoriteAccount=result.account;
  }
  plugin.config.favoriteSyncLast={accountId:payload.account_id,runId:result.run.run_id,pendingCount:unresolved.size};
  saved=result;
  try{await plugin.saveData(plugin.config);}catch(err){error='工作台设置保存失败：'+err.message;}
  return result;
 }
 plugin.register(()=>{void connection?.close('browser_closed');});
 return {
  async start(limit=defaultLimit(plugin.config)){
   if(starting)return starting;
   if(connection&&!connection.closed)return connection;
   starting=(async()=>{error='';saved=null;unresolved.clear();connection=await listenSync({execute,limit,onChange:changed});changed();return connection;})();
   try{return await starting;}finally{starting=null;}
  },
  copyCode(){const code=connection?.code;if(!code)throw Error('本次连接已结束。请重新开始同步。');require('electron').clipboard.writeText(code);},
  async stop(){await connection?.close();},
  async refresh(){const ref=plugin.config.favoriteSyncLast;if(!ref)throw Error('还没有同步记录。');saved=await api({operation:'status',account_id:ref.accountId,run_id:ref.runId});changed();return saved;},
  get revision(){return revision;},
  get state(){return {active:!!connection&&!connection.closed,code:connection?.code||'',limit:connection?.limit,expires:connection?.expires,
    run:saved?.run||connection?.last?.run,pendingCount:plugin.config.favoriteSyncLast?.pendingCount||0,error};}
 };
}
function renderSync(parent,plugin,draft,redraw,u){
 const host=plugin.Host.sync;if(!host)return;
 const state=host.state;
 const limit=state.active?state.limit:defaultLimit(plugin.config);
 const field=u.e(parent,'label',undefined,'mlf-sync-limit');
 u.e(field,'span','本次最多同步');const select=u.e(field,'select');select.dataset.focus='favorite-limit';
 select.setAttribute('aria-label','本次最多同步');select.disabled=state.active||!!draft.syncBusy;
 for(const value of limits){const o=u.e(select,'option',value+' 条');o.value=String(value);}select.value=String(limit);
 async function act(fn){if(draft.syncBusy)return;draft.syncBusy=true;draft.syncError='';redraw();try{await fn();}catch(e){draft.syncError=e.message;}finally{draft.syncBusy=false;redraw();}}
 select.addEventListener('change',()=>act(async()=>{
  const value=Number(select.value);if(!limits.includes(value))throw Error('同步条数无效。');
  const previous=plugin.config.favoriteSyncLimit;plugin.config.favoriteSyncLimit=value;
  try{await plugin.saveData(plugin.config);}catch(error){plugin.config.favoriteSyncLimit=previous;throw error;}
 }));
 const copy=()=>{host.copyCode();draft.copied=true;};
 if(state.active){
  const msg=u.e(parent,'p',state.run?.state==='running'?'正在从浏览器接收收藏。':(draft.copied?'连接码已复制。':'接收已开启。')+'在浏览器打开「我 → 收藏」，点击 MensLink 扩展，粘贴连接码并确认。','mla-muted');msg.setAttribute('role','status');
 }else u.e(parent,'p','有配文的收藏整理成笔记，只有标题的留在待整理。','mla-muted');
 const actions=u.e(parent,'div',undefined,'mlf-sync-actions');
 if(!state.active){
  const start=u.button(actions,'同步收藏',()=>act(async()=>{draft.copied=false;await host.start(limit);copy();}),draft.syncBusy);start.className+=' mod-cta';
 }else{
  if(!state.run)u.button(actions,'复制连接码',()=>act(copy),draft.syncBusy);
  u.button(actions,'停止接收',()=>act(()=>host.stop()),draft.syncBusy);
 }
 if(state.run){
  const r=state.run, reasons={range_limit:'达到本次数量',no_progress:'页面暂未出现新收藏',page_end:'已看到页尾',page_changed:'页面已变化',login_required:'请先登录小红书',captcha_required:'请在原页面完成验证',rate_limited:'平台提示访问频繁，请稍后重试',browser_closed:'连接已关闭',cancelled:'已停止',failed:'同步中断'};
  const msg=u.e(parent,'p',`观察到 ${r.observed_count} 条，${r.body_count} 条有配文，${r.title_count} 条仅标题。`+(reasons[r.reason]||(!state.active&&r.state==='running'?'上次同步未收到结束回执。':'')),'mla-muted');msg.setAttribute('role','status');
  if(r.caption_issues?.length){const issues=u.e(parent,'details',undefined,'mla-note-preview');u.e(issues,'summary','查看缺文原因');for(const issue of r.caption_issues)u.e(issues,'p',issue.title+' · '+({body_unavailable:'无可见配文',body_too_large:'配文超过上限',detail_timeout:'详情加载超时',detail_unavailable:'详情不可用'}[issue.reason]||'未取得配文'),'mla-path');}
 }else if(!state.active&&plugin.config.favoriteSyncLast){u.button(parent,'查看上次同步',()=>act(()=>host.refresh()),draft.syncBusy).className+=' mla-link';}
 if(state.pendingCount){const warning=u.e(parent,'p',`有 ${state.pendingCount} 条上次入队未完成。可在同步设置中查看历史收藏并重试。`,'mla-error');warning.setAttribute('role','status');}
 if(state.error||draft.syncError){const error=u.e(parent,'p',draft.syncError||state.error,'mla-error');error.setAttribute('role','alert');}
}
module.exports={listenSync,createSyncHost,renderSync,EXTENSION_ID};
