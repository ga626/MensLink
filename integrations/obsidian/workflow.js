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
  plugin.RefinementUI.renderSettings(container,plugin);
  n=section("AI 模型");e(n,"p","mlf-muted",plugin.config?.organizationProvider==="scenario"?"尚未接入模型。当前开发版仅为内容匹配的场景资料提供预置响应，不发送网络请求，不处理其他资料。":"尚未接入模型。可使用本地原文整理；模型语义分类和推理尚未提供。");
  n=section("Codex 只读接入");e(n,"p","","未接入。后续需单独授权 search / fetch / status。");
  n=section("收藏来源与同步");e(n,"p","","尚未接入平台账号或同步服务。");
  n=section("隐私与维护");e(n,"p","","仅读取你明确选择的资料，不自动扫描其他内容。原件保持原位。");
}
module.exports={renderSettings};
