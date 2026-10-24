"use strict";

// 设置页只保存本地偏好；没有模型、同步、Codex 或后台任务的假状态。
function renderSettings(container,plugin){
  const doc=container.ownerDocument;
  const e=(p,t,c,text)=>{const n=doc.createElement(t);if(c)n.className=c;if(text!==undefined)n.textContent=text;p.append(n);return n;};
  const field=(p,label,key,settings)=>{const l=e(p,"label","mlf-field");e(l,"span","",label);const n=e(l,"input");n.value=settings[key]||"";n.addEventListener("input",()=>settings[key]=n.value);return n;};
  container.replaceChildren();container.classList.add("mlf-settings");
  e(container,"h2","","MensLink 开发版");
  e(container,"p","mlf-muted","这里仅保存本地偏好。当前没有模型、同步或 Codex 连接。");
  const settings=plugin.config.prototypePreferences={provider:"未连接",model:"",endpoint:"",include:"md, txt",exclude:"凭据文件, node_modules, .obsidian",...plugin.config.prototypePreferences};
  const section=title=>{const n=e(container,"section","mlf-settings-group");e(n,"h3","",title);return n;};
  let n=section("保存与收集");
  e(n,"p","","保存位置：MensLink/资料。原件保持原位，已有笔记不覆盖。");field(n,"包含类型","include",settings);field(n,"排除项","exclude",settings);
  n=section("AI 模型");e(n,"p","mlf-muted","未连接模型。保存地址和模型名称不会建立连接。");field(n,"提供方","provider",settings);field(n,"接口地址","endpoint",settings);field(n,"模型名称","model",settings);
  n=section("Codex 只读接入");e(n,"p","","未接入。后续需单独授权 search / fetch / status。");
  n=section("收藏来源与同步");e(n,"p","","未连接平台账号，不显示虚假的同步结果。");
  n=section("隐私与维护");e(n,"p","","本版本不扫描私人资料、不接收密钥、不执行删除或恢复。");
  const status=e(container,"p","mlf-muted");status.setAttribute("role","status");
  const save=e(container,"button","mlf-button mod-cta","保存本地偏好");save.type="button";save.addEventListener("click",async()=>{await plugin.saveData(plugin.config);status.textContent="偏好已保存；没有建立外部连接。";});
}
module.exports={renderSettings};
