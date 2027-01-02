"use strict";
// Runs only in the isolated extension world of the explicitly selected tab.
function menslinkPage(operation, expectedAccount, expectedId) {
 const visible=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=="hidden";
 const text=e=>(e?.innerText??"").trim();
 const seen=s=>[...document.querySelectorAll(s)].filter(visible);
 const locationId=()=>/^\/(?:explore|discovery\/item|search_result)\/([a-f0-9]{24})(?:\/|$)/i.exec(location.pathname)?.[1]?.toLowerCase();
 if(location.origin!=="https://www.xiaohongshu.com")return {error:"wrong_site"};
 if(seen('[class*="captcha"], [id*="captcha"], [class*="geetest"], iframe[src*="captcha"]').length)return {error:"captcha_required"};
 if(seen('.login-container, .login-modal, [class*="login-modal"], [class*="login-mask"]').length)return {error:"login_required"};
 if(seen('[role="alert"], [role="dialog"], .error-message').some(e=>/^(访问频繁|操作频繁|请求过于频繁|请求频繁|请稍后再试)/.test(text(e))))return {error:"rate_limited"};
 if(operation==="detail"){
  if(locationId()!==expectedId)return {id:expectedId,body:"",reason:"detail_unavailable"};
  const body=seen('#detail-desc')[0];
  const title=seen('#detail-title')[0];
  if(!body)return {id:expectedId,body:"",title:text(title),reason:"body_unavailable"};
  const value=text(body);
  if(value.length>100000)return {id:expectedId,body:"",title:text(title),reason:"body_too_large"};
  return {id:expectedId,body:value,title:text(title),reason:value?"visible_caption":"body_unavailable"};
 }
 const account=/^\/user\/profile\/([a-f0-9]{24})(?:\/|$)/i.exec(location.pathname)?.[1]?.toLowerCase();
 if(!account)return {error:"open_profile_favorites"};
 if(expectedAccount&&account!==expectedAccount)return {error:"account_changed"};
 const self=[...document.querySelectorAll('a[href*="/user/profile/"]')].filter(visible).find(a=>/^(我|我的|个人主页)$/.test(text(a))||/^(我|我的|个人主页)$/.test(a.getAttribute('aria-label')||""));
 const selfUrl=self&&new URL(self.href,location.href);
 const own=selfUrl?.origin===location.origin&&/^\/user\/profile\/([a-f0-9]{24})\/?$/i.exec(selfUrl.pathname)?.[1]?.toLowerCase();
 if(!self||own!==account)return {error:"self_identity_unavailable"};
 const selected=seen('[role="tab"][aria-selected="true"], .reds-tab-item.active, .reds-tab-item.selected, [class*="tab-item"][class*="active"], [class*="tab-item"][class*="selected"]');
 if(!selected.some(e=>/^收藏(?:\s*[\d.,万wW]+)?$/.test(text(e))))return {error:"select_favorites_tab"};
 const roots=seen('#userCollectedNotes');
 if(roots.length!==1)return {error:"collection_panel_changed"};
 const root=roots[0];
 let scroll=root;
 while(scroll&&scroll!==document.body){if(scroll.scrollHeight>scroll.clientHeight+8&&/(auto|scroll)/.test(getComputedStyle(scroll).overflowY))break;scroll=scroll.parentElement;}
 if(!scroll||scroll===document.body)scroll=document.scrollingElement;
 if(operation==="scroll")scroll.scrollTop+=Math.max(200,Math.floor(scroll.clientHeight*.8));
 const metrics={top:scroll.scrollTop,height:scroll.scrollHeight,viewport:scroll.clientHeight};
 if(operation==="probe")return {account_id:account,scope:"当前账号的收藏列表",scroll:metrics};
 if(operation==="scroll")return {account_id:account,scroll:metrics};
 const items=[],ids=new Set();
 for(const a of root.querySelectorAll('a[href*="/explore/"], a[href*="/discovery/item/"], a[href*="/search_result/"]')){
  if(!visible(a))continue;let url;try{url=new URL(a.href,location.href);}catch{continue;}
  if(url.origin!==location.origin)continue;
  const id=/^\/(?:explore|discovery\/item|search_result)\/([a-f0-9]{24})(?:\/|$)/i.exec(url.pathname)?.[1]?.toLowerCase();
  if(!id||ids.has(id))continue;
  const card=a.closest('section.note-item, .note-item, section')||a.parentElement;
  const title=(text(card?.querySelector('.title'))||a.getAttribute('title')||a.getAttribute('aria-label')||text(a)||"未提供标题").replace(/\s+/g," ").trim().slice(0,1000);
  ids.add(id);items.push({id,title,href:url.href});
 }
 const ending=[...root.querySelectorAll('.end-container, .end-tip, .no-more, [class*="end-tip"], [class*="no-more"]')].filter(visible).some(e=>/^(没有更多了?|已经到底了?|到底了|THE END)[!！。.\s]*$/i.test(text(e)));
 return {account_id:account,items,scroll:metrics,end_observed:ending};
}
if(typeof module!=="undefined")module.exports={menslinkPage};
