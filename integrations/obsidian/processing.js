"use strict";
const {execFile}=require("node:child_process");
const path=require("node:path");
const {PreviewReader}=require("./reader");

const messages={collection_limit:"收集清单已达本轮容量上限，请移出不需要的条目或减少文字。",collection_changed:"仓库状态已更新，请刷新后重新预览。",changed_since_preview:"原文件在预览后发生了变化，请返回选择页重新预览。",encoding_not_supported:"文件不是严格 UTF-8，请转换后重试。",invalid_argument:"本次范围无法处理，请减少文件数量后重试。"};
function createProcessing(plugin) {
  let validated,child,cancelled=false,closed=false,tail=Promise.resolve();
  plugin.register(()=>{closed=true;child?.kill();});
  async function run(operation,payload) {
    if(closed)throw Error("开发版已关闭，请重新打开。");
    if(!validated)validated=new PreviewReader(plugin.config,plugin.app.vault.adapter.getBasePath(),plugin.app.vault.configDir);
    const config=plugin.config;
    return new Promise((resolve,reject)=>{
      cancelled=false;
      const args=[operation,"--request","-"];if(operation==="collection")args.push("--data-root",config.dataRoot);
      const running=execFile(path.join(config.candidateRoot,"cli/menslink.exe"),args,{
        windowsHide:true,encoding:"utf8",timeout:30000,maxBuffer:12*1024*1024,
        env:{...process.env,DOTNET_ROOT:config.runtimeRoot,DOTNET_ROOT_X64:config.runtimeRoot}
      },(error,stdout)=>{
        child=null;
        if(cancelled){reject(Error("已取消资料处理；尚未生成笔记。"));return;}
        let value;try{value=JSON.parse(stdout);}catch{reject(Error(error?.killed?"处理超过 30 秒已停止，请缩小范围。":"本地资料处理未完成，请重试。"));return;}
        if(value.error||error){const organizationErrors={model_not_connected:"尚未连接模型；当前只能处理已提供的场景资料。",scenario_not_matched:"所选内容不属于场景资料，或正文已修改。连接模型后才能为这些资料生成建议。"};reject(Error(messages[value.error]||organizationErrors[value.error]||"本次处理未完成："+(value.error||"本地程序退出")));return;}
        resolve(value);
      });
      child=running;running.stdin.on("error",()=>{});running.stdin.end(JSON.stringify(payload),"utf8");
    });
  }
  function enqueue(operation,payload){const next=tail.then(()=>run(operation,payload));tail=next.catch(()=>{});return next;}
  return {prepare:paths=>enqueue("prepare-selection",{paths}),verify:sources=>enqueue("verify-selection",{sources}),collection:payload=>enqueue("collection",payload),organization:payload=>enqueue("organization-proposal",payload),cancel(){cancelled=true;child?.kill();}};
}
module.exports={createProcessing};
