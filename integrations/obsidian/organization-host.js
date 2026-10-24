"use strict";
const path=require("node:path"),{createHash}=require("node:crypto"),{safeName}=require("./assistant");
const hash=text=>createHash("sha256").update(text).digest("hex");
function createOrganizationHost(plugin,{TFile,checked,createNote,ensureFolder,processing}){
 const vault=plugin.app.vault;
 async function read(relative){checked(relative);const file=vault.getAbstractFileByPath(relative);if(!(file instanceof TFile))throw Error("所选笔记不存在，请刷新仓库。");return {file,text:await vault.read(file)};}
 async function verify(review){
  const snapshot=await processing.collection({operation:"list"});
  for(const entry of review.entries){const current=snapshot.entries.find(x=>x.id===entry.id);if(!current||current.revision!==entry.revision)throw Error("仓库记录已变化，请重新生成建议。");}
  for(const source of review.sources){const current=await read(source.path);const evidence=review.proposal.evidence.find(e=>e.source_id===source.id);if(!evidence||hash(current.text)!==evidence.content_sha256)throw Error("来源笔记已修改，请重新生成建议。");}
 }
 return {
  async organizationProposal(entries,action){
   if(!entries.length||entries.length>20||entries.some(x=>x.state!=="organized"||x.note_paths.length!==1))throw Error("请选择1–20份已整理的单份笔记；目录批次请先分别整理。");
   const sources=[];for(const entry of entries){const value=await read(entry.note_paths[0]);if(value.text.length>1000000)throw Error("单份笔记过大，请缩小范围。");sources.push({id:entry.id,name:entry.input.name,path:entry.note_paths[0],text:value.text});}
   const proposal=await processing.organization({action,provider:plugin.config.organizationProvider||"none",sources});
   return {proposal,sources,entries:entries.map(x=>({...x,note_paths:[...x.note_paths]})),saving:false};
  },
  async applyClassification(review){
   if(review.proposal.action!=="classify"||review.proposal.suggestions.length!==review.entries.length)throw Error("分类建议与资料范围不一致。");
   await verify(review);const moves=[],updates=[];
   try{
    for(const suggestion of review.proposal.suggestions){const entry=review.entries.find(x=>x.id===suggestion.source_id);if(!entry)throw Error("分类范围不一致。");
     const category=suggestion.category.trim();if(!category||safeName(category)!==category)throw Error("分类名称不能包含路径符号或特殊字符。");
     const original=entry.note_paths[0],directory="MensLink/资料/"+category;let target=directory+"/"+path.posix.basename(original);checked(target);
     if(target!==original){await ensureFolder(directory);const stem=target.slice(0,-3);let index=2;while(vault.getAbstractFileByPath(target))target=stem+"-"+(index++)+".md";const {file}=await read(original);await plugin.app.fileManager.renameFile(file,target);moves.push({file,original,target});}
     updates.push({id:entry.id,expected_revision:entry.revision,note_paths:[target]});
    }
    const snapshot=await processing.collection({operation:"complete",updates});plugin.setCollection(snapshot);return {message:`已应用 ${updates.length} 份笔记的分类。电脑原件保留原位。`};
   }catch(error){
    const failures=[];for(const move of moves.reverse())try{await plugin.app.fileManager.renameFile(move.file,move.original);}catch{failures.push(move.target);}
    throw Error(error.message+(failures.length?"；部分笔记保留在："+failures.join("、"): "；未应用本次分类。"));
   }
  },
  async saveOrganizationReport(review,markdown){
   if(!["experience","summary"].includes(review.proposal.action))throw Error("报告类型无效。");
   await verify(review);const title=safeName(review.proposal.title);const folder=review.proposal.action==="experience"?"经验报告":"摘要报告";
   const file=await createNote(`MensLink/资料/${folder}/${title}.md`,markdown);
   try{const location=path.join(vault.adapter.getBasePath(),...file.path.split("/"));const snapshot=await processing.collection({operation:"add",items:[{name:title,path:location,kind:"file",category:folder}]});const entry=snapshot.entries.find(x=>x.input.path===location);
    const complete=await processing.collection({operation:"complete",updates:[{id:entry.id,expected_revision:entry.revision,note_paths:[file.path]}]});plugin.setCollection(complete);
   }catch(error){throw Error("报告已保存在 "+file.path+"；仓库登记未完成："+error.message);}
   return {message:"已保存报告："+file.path+"。经验候选尚未批准为正式记忆。",path:file.path};
  }
 };
}
module.exports={createOrganizationHost};
