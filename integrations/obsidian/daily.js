'use strict';
const path=require('node:path');
const active=shelf=>shelf.follow&&!shelf.paused;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// An event is only a wakeup. Never pass event paths to the importer. The manager
// checks the persisted scope before scanning and again when committing the token.
async function reconcile(plugin,s,settle=()=>pause(1800)){
 const call=q=>plugin.Host.knowledge(q);
 const results={};let changed=false;
 for(const shelf of s.data.shelves.filter(active)){
  if(s.closed)break;
  const params={path:shelf.path,scope:shelf.id,kind:'sync'};
  try{
   const check=await call({action:'check_archive',scope:shelf.id});
   if(check.stopped){changed=true;results[shelf.id]='已停止，请重新核对目录';continue;}
   const plan=await call({...params,action:'preview'});
   if(plan.pending){
    await settle();if(s.closed)break;
    await call({...params,action:'confirm',token:plan.token});changed=true;
   }
   results[shelf.id]=plan.review?`${plan.review} 项需复核，请预览更新`:'已核对';
  }catch(e){results[shelf.id]=e.code==='changed_since_preview'?'文件仍在变化，下次重试':'本次未完成，请检查目录或预览更新';}
 }
 if(!s.closed){
  s.archiveStatus=results;
  if(changed){
   s.result=s.detail=s.plan=s.visible=s.confirm=null;
   if(plugin.collectionUI?.catalog)Object.assign(plugin.collectionUI.catalog,{hits:[],hit:null,searched:false});
   s.data=await call({action:'list'});
  }
 }
 return changed;
}

function schedule(plugin,s){
 let timer;
 const wake=()=>{
  if(s.closed||!s.data?.shelves.some(active))return;
  clearTimeout(timer);timer=setTimeout(tick,2200);
 };
 async function tick(){
  if(s.closed||!s.data?.shelves.some(active))return;
  if(s.busy){wake();return;}
  s.busy=true;
  try{
   const prior=JSON.stringify(s.archiveStatus);
   if(await reconcile(plugin,s)||prior!==JSON.stringify(s.archiveStatus))s.redraw=true;
  }catch{ s.feedback='归档核对未完成，请重新读取。';s.redraw=true; }
  finally{s.busy=false;if(!s.closed&&s.redraw){s.redraw=false;plugin.notifyCollection();}}
 }
 const vault=plugin.app?.vault;
 if(vault?.on&&plugin.registerEvent){
  const inside=relative=>{
   if(!relative)return false;
   const full=path.resolve(plugin.config.vaultRoot,relative);
   return s.data?.shelves.some(x=>active(x)&&full.toLowerCase().startsWith(x.path.toLowerCase()+path.sep));
  };
  for(const event of ['create','modify','delete','rename'])plugin.registerEvent(vault.on(event,(file,old)=>{
   if(inside(file?.path)||inside(old))wake();
  }));
 }
 const periodic=setInterval(tick,120000);
 plugin.register(()=>{clearTimeout(timer);clearInterval(periodic);});
 wake();
}

function connection(config,file){
 const command=path.join(config.runtimeRoot,'dotnet.exe');
 const bridge=path.join(config.candidateRoot,'mcp','menslink-mcp.dll');
 return `[mcp_servers.menslink]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify([bridge,'--pair-file',file])}\nenabled_tools = ["status", "search", "fetch"]`;
}
module.exports={schedule,reconcile,connection};
