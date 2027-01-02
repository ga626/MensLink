"use strict";
const {execFile,spawn}=require("node:child_process");
const path=require("node:path");
const {PreviewReader}=require("./reader");

const messages={reader_conflict:"请使用不同的项目名称，最多 32 个连接。",archive_directory_required:"请选择独立的 Markdown 归档目录，不要选择整个库或混合范围。",scope_inactive:"此目录已停止跟踪，请重新读取。",workspace_changed:"资料状态已改变，请重新读取后再确认。",source_changed:"原件已变化，请先复核来源。",pair_required:"配对已失效，请重新创建连接。",service_unavailable:"读服务离线；本机仍可查找。",replacement_conflict:"请先复核并解除已有替代关系。",source_identity_conflict:"多个来源占用同一路径，请先核对关联。",search_disabled:"请到连接页启用本机检索。",favorite_changed:"收藏状态已改变，请刷新并重新预览。",favorite_preview_expired:"预览已过期，请重新预览收藏清单。",favorite_conflict:"清单存在冲突，请重新预览并核对。",favorite_row_limit:"清单超过1000行，请分批导入。",favorite_quotes_invalid:"清单引号格式无效，请重新导出为UTF-8 TSV。",favorite_columns_invalid:"清单列数过多，请保留所需字段。",favorite_evidence_requires_review:"来源卡尚未接入提炼，请勿把卡片说明当作原文。",source_withdrawn:"此来源的检索已撤销，不能通过重复导入恢复。",memory_source_changed:"来源修订、引用或成果已变化，停止批准，请重新提炼。",memory_legacy_unverified:"旧任务未绑定统一来源修订，请重新提炼；历史记录保留。",collection_queue_limit:"收集任务历史达到存储上限，请先删除不需要的终态任务记录，再重试。",refinement_changed:"任务已被其他操作更新，请刷新后重试。",refinement_limit:"任务存储达到上限，请缩小本次范围。",invalid_transition:"当前任务状态已变化，请刷新。",collection_limit:"收集清单已达本轮容量上限，请移出不需要的条目或减少文字。",collection_changed:"仓库状态已更新，请刷新后重新预览。",changed_since_preview:"原文件在预览后发生了变化，请返回选择页重新预览。",encoding_not_supported:"文件不是严格 UTF-8，请转换后重试。",invalid_argument:"本次范围无法处理，请减少文件数量后重试。"};
const relinkMessages={relink_baseline_missing:"没有可核对的已入库原件版本。请保留旧记录，将新位置作为独立资料添加。",relink_single_file_only:"目前仅支持单个 MD/TXT 原件重新关联；文件夹请保留旧记录并另行收集。",relink_task_active:"请先停止这个收集项尚未结束的任务，再重新关联。",relink_old_path_present:"旧位置仍然存在。请先核对原件是否确实移动，不能将副本合并成同一来源。",relink_location_conflict:"新位置已被其他收集项占用。保留两份记录，不自动合并。",relink_content_mismatch:"新文件与已入库原件的字节内容不同，无法证明是同一份资料。请找回原版，或作为独立资料添加。"};
function createProcessing(plugin) {
  let validated,child,cancelled=false,closed=false,tail=Promise.resolve();
  plugin.register(()=>{closed=true;child?.kill();});
  async function run(operation,payload) {
    if(closed)throw Error("开发版已关闭，请重新打开。");
    if(!validated)validated=new PreviewReader(plugin.config,plugin.app.vault.adapter.getBasePath(),plugin.app.vault.configDir);
    const config=plugin.config;
    return new Promise((resolve,reject)=>{
      cancelled=false;
      const args=[operation,"--request","-"];if(["collection","refinement","collection-queue","collection-read","collection-relink","backup","memory","catalog","knowledge","favorites","favorite-sync"].includes(operation))args.push("--data-root",config.dataRoot);
      const indexing=operation==="knowledge"&&["confirm","refresh","resume"].includes(payload.action);
      const timeout=indexing?180000:30000;
      const running=execFile(path.join(config.candidateRoot,"cli/menslink.exe"),args,{
        windowsHide:true,encoding:"utf8",timeout,maxBuffer:32*1024*1024,
        env:{...process.env,DOTNET_ROOT:config.runtimeRoot,DOTNET_ROOT_X64:config.runtimeRoot}
      },(error,stdout)=>{
        clearInterval(progress);child=null;
        if(cancelled){reject(Error("已取消资料处理；尚未生成笔记。"));return;}
        let value;try{value=JSON.parse(stdout);}catch{reject(Object.assign(Error(error?.killed?`处理超过 ${timeout/1000} 秒已停止，请重新核对范围。`:"本地资料处理未完成，请重试。"),{code:error?.killed?"timeout":"unknown"}));return;}
        if(value.error||error){const organizationErrors={model_not_connected:"尚未连接模型；当前只能处理已提供的场景资料。",scenario_not_matched:"所选内容不属于场景资料，或正文已修改。连接模型后才能为这些资料生成建议。"};reject(Object.assign(Error(messages[value.error]||relinkMessages[value.error]||organizationErrors[value.error]||"本次处理未完成："+(value.error||"本地程序退出")),{code:value.error||"unknown"}));return;}
        resolve(value);
      });
      const progress=indexing?setInterval(()=>{
        if(closed||!plugin.knowledgeState?.busy)return;
        const fs=require("node:fs");let fd;
        try{
          fd=fs.openSync(path.join(config.dataRoot,"index.active"),"r");const bytes=Buffer.alloc(8);
          if(fs.readSync(fd,bytes,0,8,0)!==8)return;
          const count=bytes.readInt32LE(0),total=bytes.readInt32LE(4);
          if(count<0||count>total||total>2000)return;
          plugin.knowledgeState.feedback=`正在核对第 ${count+1} 项，共 ${total} 项，完成后统一提交。`;
          plugin.notifyCollection();
        }catch{/* Worker has not started or is already finalizing. */}finally{if(fd!=null)fs.closeSync(fd);}
      },750):null;
      child=running;running.stdin.on("error",()=>{});running.stdin.end(JSON.stringify(payload),"utf8");
    });
  }
  function enqueue(operation,payload){const next=tail.then(()=>run(operation,payload));tail=next.catch(()=>{});return next;}
  function wakeWorker(){
    if(closed)throw Error("开发版已关闭，请重新打开。");
    if(!validated)validated=new PreviewReader(plugin.config,plugin.app.vault.adapter.getBasePath(),plugin.app.vault.configDir);
    const config=plugin.config,fs=require("node:fs");
    // 独立于宿主生命周期，只处理数据库中已明确请求的读取；无常驻轮询或Vault写入。
    const out=fs.openSync(path.join(config.dataRoot,"collection-worker.stdout.log"),"a"),err=fs.openSync(path.join(config.dataRoot,"collection-worker.stderr.log"),"a");
    try{
      const worker=spawn(path.join(config.candidateRoot,"cli/menslink.exe"),["collection-worker","--data-root",config.dataRoot],{
        windowsHide:true,detached:true,stdio:["ignore",out,err],env:{...process.env,DOTNET_ROOT:config.runtimeRoot,DOTNET_ROOT_X64:config.runtimeRoot}});
      worker.on("error",()=>{});worker.unref();
    }finally{fs.closeSync(out);fs.closeSync(err);}
  }
  return {knowledge:payload=>enqueue("knowledge",{...payload,compact:true}),favoriteSync:payload=>enqueue("favorite-sync",payload),favorites:payload=>enqueue("favorites",payload),relink:payload=>enqueue("collection-relink",payload),backup:payload=>enqueue("backup",payload),read:payload=>enqueue("collection-read",payload),wakeWorker,catalog:payload=>enqueue("catalog",payload),prepare:paths=>enqueue("prepare-selection",{paths}),verify:sources=>enqueue("verify-selection",{sources}),collection:payload=>enqueue("collection",payload),organization:payload=>enqueue("organization-proposal",payload),refinement:payload=>enqueue("refinement",payload),memory:payload=>enqueue("memory",payload),queue:payload=>enqueue("collection-queue",payload),cancel(){cancelled=true;child?.kill();}};
}
module.exports={createProcessing};
