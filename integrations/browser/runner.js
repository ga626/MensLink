"use strict";
const $=id=>document.getElementById(id);
const tabId=Number(new URL(location.href).searchParams.get('tab'));
let checked=null,inspecting=false,running=false,stopped=false,detailTab=null,connection=null,run=null;
const reasons={wrong_site:"请从小红书本人收藏页点击扩展。",open_profile_favorites:"请在原标签打开「我 → 收藏」。",select_favorites_tab:"请切换到「收藏」，不能采集发布页。",self_identity_unavailable:"无法核对当前页面属于登录的本人账号，请打开「我」的个人页。",collection_panel_changed:"没有识别到收藏列表，请保持原页面，联系开发者核对页面结构。",account_changed:"账号或页面已切换，本次已停止。",page_changed:"页面身份改变，本次已停止。",login_required:"需要你在原页面完成登录后重新开始。",captcha_required:"需要你在原页面完成验证后重新开始。",no_progress:"连续滚动没有新条目，本次只保存已观察部分。",range_limit:"已达到本次30条上限。",page_end:"观察到页面结束提示；内容覆盖以逐项结果为准。",cancelled:"已停止，已保存卡片保留。",browser_closed:"原页面或浏览器已关闭。",failed:"本次未完成，请查看原因。"};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const captionIssues={body_unavailable:'页面未提供可见配文',body_too_large:'配文超过本次上限',detail_timeout:'详情加载超时',detail_unavailable:'详情不可用'};
reasons.rate_limited='小红书提示访问频繁，本次已停止。请稍后再发起。';
function show(message){$('status').textContent=message;}
function update(){ $('inspect').disabled=running||inspecting;$('start').disabled=running||inspecting||!checked||!$('consent').checked;$('stop').disabled=!running;$('pair').disabled=running||inspecting;$('consent').disabled=running||inspecting||!checked; }
function parseConnection(value){const match=/^menslink-sync-v1:(\d{1,5}):([a-f0-9]{64})$/.exec(value.trim());if(!match||+match[1]<1024||+match[1]>65535)throw Error("连接码格式不正确，请从 Obsidian 重新复制。");return {port:+match[1],token:match[2]};}
async function request(payload){const r=await fetch(`http://127.0.0.1:${connection.port}/sync`,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+connection.token,'X-MensLink-Client':chrome.runtime.id},body:JSON.stringify(payload),signal:AbortSignal.timeout(45000)});const value=await r.json();if(!r.ok||value.error)throw Error(value.message||value.error||"本地接收未完成");return value;}
async function page(operation,account,id,target=tabId){
 let results;
 try{results=await chrome.scripting.executeScript({target:{tabId:target},func:menslinkPage,args:[operation,account||null,id||null]});}
 catch{
  const exists=await chrome.tabs.get(target).catch(()=>null);
  const reason=exists?'page_changed':'browser_closed';
  throw Object.assign(Error(exists?'无法读取此页面，请核对小红书标签及扩展权限。':reasons.browser_closed),{reason});
 }
 const result=results?.[0]?.result;
 if(!result)throw Object.assign(Error(reasons.page_changed),{reason:'page_changed'});
 if(result.error){
  const reason=['login_required','captcha_required','rate_limited'].includes(result.error)?result.error:'page_changed';
  throw Object.assign(Error(reasons[result.error]||result.error),{reason});
 }
 return result;
}
async function inspect(){if(running||inspecting)return;inspecting=true;checked=null;$('consent').checked=false;update();try{
 connection=parseConnection($('pair').value);
 const granted=await chrome.permissions.request({origins:['https://www.xiaohongshu.com/*']});if(!granted)throw Error("没有授予小红书页面读取权限，本次未开始。");
 const paired=await request({operation:'scope'});
 if(![5,15,30].includes(paired.limit))throw Error('请在 Obsidian 重新开启接收，再复制连接码。');
 checked=await page('probe');checked.limit=paired.limit;if(checked.scroll.top>120)throw Error("请先把原收藏页滚回顶部，然后重新检查。");
 $('scope').textContent=`已识别本人收藏页 · 账号 ${checked.account_id} · 最多 ${checked.limit} 条 · 标题和可见配文`;
 show("页面检查完成。确认范围后点击开始。");
 }catch(e){checked=null;connection=null;$('scope').textContent=e.message;}finally{inspecting=false;update();}}
async function readDetail(item){
 if(detailTab===null)detailTab=(await chrome.tabs.create({url:'about:blank',active:false})).id;
 await chrome.tabs.update(detailTab,{url:item.href});
 for(let n=0;n<35;n++){
  if(stopped)return {body:'',reason:'cancelled'};
  await delay(400);
  const tab=await chrome.tabs.get(detailTab).catch(()=>null);
  if(!tab)throw Object.assign(Error('详情标签已关闭，本次已停止。'),{reason:'browser_closed'});
  if(tab.status!=='complete')continue;
  try{
   const result=await page('detail',checked.account_id,item.id,detailTab);
   if(result.body||result.reason==='body_too_large'||n>=12)return result;
  }catch(error){if(error.reason!=='page_changed')throw error;return {body:'',reason:'detail_unavailable'};}
 }
 return {body:'',reason:'detail_timeout'};
}
async function start(){if(running||!checked||!$('consent').checked)return;let reason='failed',failure='';running=true;stopped=false;run=null;update();$('items').replaceChildren();
 try{
  const pageAtStart=await page('probe',checked.account_id);
  if(pageAtStart.scroll.top>120)throw Error('请把收藏页滚回顶部，再检查本次范围。');
  const limit=checked.limit;
  const begin=await request({operation:'begin',account_id:checked.account_id,limit});run=begin.run;const seen=new Set();let batch=0,stall=0;const began=Date.now();
  for(let turn=0;turn<60;turn++){
   if(stopped){reason='cancelled';break;}if(Date.now()-began>25*60*1000){reason='no_progress';break;}
   const result=await page('list',checked.account_id);let added=0;
   for(const item of result.items){
    if(stopped){reason='cancelled';break;}if(seen.has(item.id))continue;if(seen.size>=limit)break;
    show(`正在读取第 ${seen.size+1} 条：${item.title}`);
    await page('probe',checked.account_id);
    const detail=await readDetail(item);if(stopped){reason='cancelled';break;}
    await page('probe',checked.account_id);
    const title=detail.title?.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g,' ').trim().slice(0,1000)||item.title;
    const row={id:item.id,title,url:'https://www.xiaohongshu.com/explore/'+item.id,body:detail.body||'',album:'',category:''};
    const saved=await request({operation:'batch',account_id:checked.account_id,run_id:run.run_id,batch_id:batch+1,rows:[row],caption_issue:row.body?undefined:detail.reason});batch++;run=saved.run;seen.add(item.id);added++;
    const li=document.createElement('li');li.textContent=`${row.title} · ${row.body?'已取得可见配文':'仅标题（'+(captionIssues[detail.reason]||'正文不可用')+'）'}${saved.projection?.failures?' · 请到 Obsidian 查看入队问题':''}`;$('items').append(li);
    show(`已接收 ${seen.size} 条 · 配文 ${run.body_count} · 仅标题 ${run.title_count}。总量未知。`);
    await delay(600);
   }
   if(stopped){reason='cancelled';break;}if(seen.size>=limit){reason='range_limit';break;}
   if(result.end_observed){reason='page_end';break;}
   stall=added?0:stall+1;if(stall>=4){reason='no_progress';break;}
   await page('scroll',checked.account_id);await delay(1400);reason='no_progress';
  }
 }catch(e){reason=e.reason||'failed';failure=e.message;show(e.message+"\n已接收的收藏可在 Obsidian 收集仓库查看。");}
 finally{
  if(run)try{const value=await request({operation:'finish',account_id:checked.account_id,run_id:run.run_id,reason});run=value.run;show((failure?failure+'\n':'')+(reason==='range_limit'?`已达到本次 ${run.limit} 条上限。`:reasons[reason]||reason)+`\n本次观察 ${run.observed_count} 条，配文 ${run.body_count} 条，仅标题 ${run.title_count} 条。总量未知。`);}catch(e){show('本地连接已断开，已接收数据保留。请在 Obsidian 查看运行记录。'+e.message);}
  if(detailTab!==null){try{await chrome.tabs.remove(detailTab);}catch{}detailTab=null;}
  running=false;checked=null;$('pair').value='';connection=null;$('consent').checked=false;update();
 }
}
$('inspect').addEventListener('click',inspect);$('consent').addEventListener('change',update);$('start').addEventListener('click',start);$('stop').addEventListener('click',()=>{stopped=true;show('正在停止，保留已经接收的条目…');});
window.addEventListener('beforeunload',e=>{if(running){e.preventDefault();e.returnValue='';}});
$('pair').addEventListener('input',()=>{checked=null;connection=null;$('consent').checked=false;$('scope').textContent='请检查本次连接与收藏页。';update();});
update();
