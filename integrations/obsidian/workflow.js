"use strict";

// 未实现的设置显示状态，不提供保存后也不会生效的输入项。
function renderSettings(container,plugin){
  const doc=container.ownerDocument;
  const e=(p,t,c,text)=>{const n=doc.createElement(t);if(c)n.className=c;if(text!==undefined)n.textContent=text;p.append(n);return n;};
  container.replaceChildren();container.classList.add("mlf-settings");
  e(container,"h2","","MensLink 开发版");
  e(container,"p","mlf-muted","显示当前版本的保存方式与连接状态。");
  const section=title=>{const n=e(container,"section","mlf-settings-group");e(n,"h3","",title);return n;};
  let n=section("保存与收集");
  e(n,"p","","正文保存在 MensLink/收集/已整理；待整理和整理失败目录保存任务说明。原件保持原位，已有笔记不覆盖。");
  e(n,"p","mlf-muted","当前可整理 UTF-8 MD/TXT 和粘贴文字；网页、媒体等未接通的格式进入整理失败并显示原因。仅处理你点击“加入并整理”的范围。");
  const background=e(n,"label","mlf-background-toggle"),toggle=e(background,"input");toggle.type="checkbox";toggle.checked=plugin.config?.collectionBackground!==false;
  e(background,"span","","后台读取电脑资料（下次任务生效）");
  toggle.addEventListener("change",async()=>{const previous=plugin.config.collectionBackground;toggle.disabled=true;try{plugin.config.collectionBackground=toggle.checked;await plugin.saveData(plugin.config);}catch(error){plugin.config.collectionBackground=previous;toggle.checked=previous!==false;status.textContent="设置未保存："+error.message;}finally{toggle.disabled=false;}});
  e(n,"p","mlf-muted","仅处理已确认的收集范围；关闭 Obsidian 后，已开始的后台读取可完成并暂存，未开始的任务等待重开。重新打开后点击继续，核对原件再写入笔记。暂停会取消本次读取；关闭此开关可回到前台模式。");
  plugin.RefinementUI.renderSettings(container,plugin);
  n=section("AI 模型");e(n,"p","mlf-muted",plugin.config?.organizationProvider==="scenario"?"尚未接入模型。当前开发版仅为内容匹配的场景资料提供预置响应，不发送网络请求，不处理其他资料。":"尚未接入模型。可使用本地原文整理；模型语义分类和推理尚未提供。");
  n=section("Codex 只读接入");e(n,"p","","未接入。后续需单独授权 search / fetch / status。");
  n=section("收藏来源与同步");e(n,"p","","小红书支持本地收藏清单导入、去重与更新，入口在右侧“收集资料 → 平台收藏”。平台账号与在线同步尚未接入。");
  n=section("隐私与维护");e(n,"p","","仅读取你明确选择的资料，不自动扫描其他内容。原件保持原位。");
  e(n,"p","mlf-muted","数据库快照包含来源修订、任务和记忆；原件、Vault 笔记与设置需要另行备份。当前支持校验和恢复到新的本地副本，尚无切换当前库的界面。");
  const status=e(n,"p","mlf-muted");status.setAttribute("role","status");
  const backup=e(n,"button","","创建并核对数据库快照");backup.type="button";
  backup.addEventListener("click",async()=>{backup.disabled=true;status.textContent="正在创建一致快照…";try{const result=await plugin.Host.backup({operation:"create"});await plugin.Host.backup({operation:"verify",id:result.backup.id});status.textContent="快照已创建并校验 · "+new Date(result.backup.created_at).toLocaleString()+" · 编号 "+result.backup.id;}catch(error){status.textContent="快照未完成："+error.message;}finally{backup.disabled=false;}});
}
module.exports={renderSettings};
