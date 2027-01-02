"use strict";
const path=require('node:path');
const daily=require('./daily');
const connected=d=>!!d.pair_file||d.readers?.some(r=>r.pair_file);
const {spawn}=require('node:child_process');
const bind=b=>({source_id:b.source_id,revision_id:b.revision_id});
const ref=b=>({...bind(b),chunk_id:b.chunk_id});
const tags=x=>x.split(/[,，、]/).map(t=>t.trim()).filter(Boolean);
const states={ready:'已索引',needs_check:'需要复核',changed:'正文有变化',paused:'已暂停',withdrawn:'已撤销',source_unavailable:'原件不在原处',current:'有效',stale:'依据已变',approved:'已批准',reviewed:'已复核',expired:'已过期',rejected:'已排除',revoked:'已撤回',candidate:'待复核',superseded:'已替代',map_row_limit:'映射超过 16,384 行，请拆分导航',map_line_limit:'映射单行超过 8 KiB',map_multiple_blocks:'导航含多个映射块',map_incomplete:'映射为空或未闭合',map_unsupported_version:'未知映射版本',map_not_terminal:'映射不在文件末尾',map_target_limit:'映射目标超过 128 MiB',map_byte_limit:'映射范围超限或无效',map_conflict:'映射冲突',map_unresolved:'等待同目录正文',map_invalid:'映射未通过校验',encoding_not_supported:'需要 UTF-8',links_not_allowed:'已跳过链接',related:'关联',conflict:'存在分歧',replaced_by:'已被替代',no_hits:'没有命中',not_indexed:'尚未索引',no_visible_sources:'本次范围没有可读来源'};
const explain=x=>states[x]||x;
function init(plugin){
 const s=plugin.knowledgeState={page:'查找',data:null,fields:{},feedback:'正在复核已授权文件…',busy:true};
 plugin.register(()=>{s.closed=true;stopOwned(s);});
 s.ready=plugin.Host.knowledge({action:'refresh'}).then(async data=>{
  s.data=data;s.feedback='';if(s.closed)return;
  daily.schedule(plugin,s);
  const reader=data.readers?.find(r=>r.pair_file);
  if(data.auto_start&&reader){
   try{await start(plugin,s,reader.id);s.feedback='项目读服务已恢复。';}
   catch{s.feedback='未能恢复项目读服务，请到连接页检查。';}
  }
 }).catch(e=>s.feedback=e.message).finally(()=>{s.busy=false;if(!s.closed)plugin.notifyCollection();});
}
function stopOwned(s){
 s.online=false;s.visible=null;
 const child=s.server;if(!child)return true;
 try{if(!child.kill())return false;}catch{return false;}
 if(s.server===child)s.server=null;
 return true;
}
async function start(plugin,s,id=null){
 if(s.server)throw Error('此窗口已经启动了服务。');
 const config=plugin.config;
 const latest=await plugin.Host.knowledge({action:'list'});
 if(s.closed||!connected(latest)||id&&!latest.readers?.some(r=>r.id===id&&r.pair_file))throw Error('请核对配对状态。');
 const child=spawn(path.join(config.candidateRoot,'cli/menslink.exe'),['serve','--data-root',config.dataRoot],{windowsHide:true,env:{...process.env,DOTNET_ROOT:config.runtimeRoot,DOTNET_ROOT_X64:config.runtimeRoot},stdio:'ignore'});
 s.server=child;
 const exited=()=>{if(s.server===child){s.server=null;s.online=false;s.feedback='读服务已停止，请检查是否有其他实例。';if(!s.closed)plugin.notifyCollection();}};
 child.on('error',()=>{if(!child.pid)exited();});child.once('exit',exited);
 let result;
 try{result=await plugin.Host.knowledge({action:'probe',id});}catch(error){if(s.server===child)stopOwned(s);throw error;}
 if(s.server!==child)throw Error('未能启动独立实例。');
 if(id&&result.connection_id!==id){stopOwned(s);throw Error('连接标识不匹配。');}
 s.online=true;s.probed=id;return result;
}
function render(parent,plugin,draw){
 const s=plugin.knowledgeState,f=s.fields,d=s.data,doc=parent.ownerDocument;
 const el=(p,t,text,cls)=>{const n=doc.createElement(t);if(text!=null)n.textContent=text;if(cls)n.className=cls;p.append(n);return n;};
 const bar=p=>el(p,'div',null,'mlk-bar'),note=(p,text)=>el(p,'p',text,'mlc-muted');
 const row=(title)=>{const n=el(parent,'section',null,'mlk-item');el(n,'h3',title);return n;};
 const action=(action,args={})=>plugin.Host.knowledge({action,...args});
 const busy=async(fn,message='已更新')=>{if(s.busy)return;s.busy=true;s.feedback='正在处理…';draw();try{await fn();s.feedback=message;}catch(e){s.feedback=e.message;s.result=s.detail=null;}finally{s.busy=false;draw();}};
 function button(p,title,fn,primary=false){const n=el(p,'button',title,'mlc-button'+(primary?' mod-cta':''));n.type='button';n.disabled=s.busy;n.dataset.focus='k-'+title+'-'+(p.dataset.id||'');n.addEventListener('click',fn);return n;}
 function field(p,label,key,initial='',multi=false){
  const l=el(p,'label',null,'mlk-field');el(l,'span',label);const n=el(l,multi?'textarea':'input');n.value=f[key]??initial;n.dataset.focus='k-'+key;
  n.addEventListener('input',()=>{f[key]=n.value;if(['path','project'].includes(key))s.plan=null;if(key==='readerName'&&s.confirm){s.confirm=null;draw();}});return n;
 }
 function pick(p,label,key,values){const l=el(p,'label',null,'mlk-field');el(l,'span',label);const n=el(l,'select');n.dataset.focus='k-'+key;
  for(const [v,t] of values)el(n,'option',t).value=v;n.value=f[key]??values[0][0];n.addEventListener('change',()=>{f[key]=n.value;draw();});return n;}
 const refresh=async()=>{s.data=await action('list');if(!connected(s.data))s.online=false;s.result=s.detail=null;s.visible=null;
  if(plugin.collectionUI?.catalog){plugin.collectionUI.catalog.hits=[];plugin.collectionUI.catalog.hit=null;}
 };
 const mutate=(name,args={},message)=>busy(async()=>{
  const result=await action(name,{expected:String(d.sequence),...args});
  if(result.items){s.data=result;s.result=s.detail=s.plan=null;s.visible=null;
   if(plugin.collectionUI?.catalog)Object.assign(plugin.collectionUI.catalog,{hits:[],hit:null,searched:false});
  }else await refresh();
  if(['withdraw','forget','pause','resume','relate'].includes(name))await plugin.Refinement?.refreshMemories?.();
  s.confirm=null;
  if(['unpair','disconnect'].includes(name)&&!connected(s.data)&&!stopOwned(s))throw Error('已解除配对，读服务停止失败，请重试停止。');
  if(name==='rollback'||name==='organize')for(const key of ['p','t','c','n'])for(const item of d.items)if(name==='rollback'||args.source_id===item.source_id)delete f[key+item.source_id];
 },message);
 const confirm=(p,key,title,fn)=>{if(s.confirm===key){button(p,'确认'+title,fn,true);button(p,'取消',()=>{s.confirm=null;draw();});}else button(p,title,()=>{s.confirm=key;draw();});};
 const tabs=el(parent,'nav',null,'mlc-filters');tabs.setAttribute('aria-label','本地知识');
 for(const page of ['查找','资料与批注','提炼复核','连接']) button(tabs,page,()=>{s.page=page;s.confirm=null;s.feedback='';draw();}).setAttribute('aria-pressed',String(s.page===page));
 const status=note(parent,s.feedback);status.setAttribute('role','status');
 if(!s.busy)button(tabs,'重新读取',()=>busy(refresh));if(!d)return;
 const titleOf=id=>d.items.find(x=>x.source_id===id)?.path||id;
 const open=async b=>{const relative=path.relative(plugin.config.vaultRoot,b.path).replaceAll('\\','/');
  const file=!relative.startsWith('..')&&!path.isAbsolute(relative)&&plugin.app.vault.getAbstractFileByPath(relative);
  if(file)await plugin.app.workspace.getLeaf('tab').openFile(file);else require('electron').shell.showItemInFolder(b.path);};
 if(s.page==='查找'){
  const controls=bar(parent),query=field(controls,'查找正文','query');
  pick(controls,'检索方式','mode',[['hybrid','融合排序'],['lexical','精确字面'],['semantic','本地概念']]);
  const request=(operation,params)=>action('read',{read:{operation,library_id:d.library_id,max_chars:10000,...params}});
  const search=cursor=>busy(async()=>{
   const params=cursor?s.search:{query:query.value,mode:f.mode||'hybrid',project:f.projectFilter||null,topic:f.topic||null,source_id:f.source||null,since:f.since||null,until:f.until||null};
   s.result=await request('search',{...params,cursor});s.search=params;s.detail=null;
   s.reportMatches=[];
   if(!cursor&&params.project&&!params.topic&&!params.since&&!params.until&&!params.source_id&&plugin.Refinement){
    await plugin.Refinement.refreshMemories();
    s.reportMatches=plugin.Refinement.memories.filter(m=>m.validity==='current'&&m.scope===params.project&&m.text.toLowerCase().includes(params.query.trim().toLowerCase())).map(m=>m.id);
   }
  },'');
  button(controls,'检索',()=>search(),true);query.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)void search();});
  const filters=el(parent,'details');el(filters,'summary','限定项目、主题、时间和来源');filters.open=!!s.filters;filters.addEventListener('toggle',()=>{s.filters=filters.open;});
  const choices=bar(filters);field(choices,'项目','projectFilter');field(choices,'主题或分类','topic');field(choices,'索引起始日期','since').type='date';field(choices,'截止时刻','until').type='datetime-local';
  pick(choices,'来源','source',[['','所有可用来源'],...d.items.map(b=>[b.source_id,b.path])]);
  if(!d.search_enabled)note(parent,'检索已关闭，可在“连接”单独启用。');
  if(!d.items.length)button(parent,'预览本地文件或目录',()=>{s.page='资料与批注';draw();});
  const fetch=(hit,start=0,outline=0,cursor)=>busy(async()=>{s.detail=await request('fetch',{...ref(hit),start_char:start,outline_page:outline,cursor});s.start=start;s.outline=outline;},'');
  if(s.detail){const x=s.detail,h=x.hit,n=row(h.title);note(n,`${x.section?.title||'正文'} · 字符 ${h.locator.start_char} 至 ${h.locator.end_char} / ${x.total_chars}`);
   const toc=bar(n);for(const heading of x.headings||[])button(toc,heading.title,()=>fetch(h,heading.start_char,s.outline));
   if(x.next_outline_page!=null)button(toc,'更多章节',()=>fetch(h,h.locator.start_char,x.next_outline_page));
   el(n,'div',h.excerpt,'mlk-text');note(n,h.citation);
   for(const r of h.source_ranges||[])note(n,`映射 ${r.source_id} · ${r.version_id} · 原文字节 ${r.raw_start}–${r.raw_end}，需回来源核实`);
   for(const next of h.continuations||[])button(n,'接读下一卷 · '+next.origin,()=>fetch(next,next.start_char));
   const a=bar(n);if(x.has_more)button(a,'继续阅读',()=>fetch(h,s.start,s.outline,x.next_cursor),true);
   button(a,'复制固定引用',()=>busy(async()=>{
    const checked=await request('fetch',{...ref(h),start_char:h.locator.start_char,end_char:h.locator.end_char,max_chars:24000});
    await navigator.clipboard.writeText(checked.hit.citation);
   },'已复制当前段的固定引用。'));
   button(a,'从头读',()=>fetch(h));button(a,'返回命中',()=>{s.detail=null;draw();});
  }else if(s.result){
   const r=s.result;note(parent,r.total_hits==null?'当前返回的片段':`${r.total_hits} 个命中片段 · ${r.source_count} 份文件（不代表独立来源数）`);
   if(!r.hits.length&&!r.memories?.length&&!s.reportMatches?.length)note(parent,explain(r.reason_codes?.[0]||'no_hits'));
   for(const id of s.reportMatches||[]){
    const m=plugin.Refinement.memories.find(x=>x.id===id&&x.validity==='current');if(!m)continue;
    const n=row('已批准报告记忆 · '+m.scope);el(n,'p',m.text);
    button(n,'核对报告与原句',()=>busy(async()=>{
     const checked=await plugin.Refinement.checkMemory(m.id);if(checked.state!=='current')throw Error(checked.message);
     await plugin.app.workspace.openLinkText(m.report_path,'',true);
    },'已核对来源与报告版本。'));
    confirm(n,'old'+id,'撤回报告记忆',()=>busy(async()=>{await plugin.Refinement.revokeMemory(id);s.result=null;}));
   }
   for(const m of r.memories||[]){const n=row('已批准记忆 · '+m.scope);el(n,'p',m.excerpt);button(n,'核对依据',()=>fetch(m,m.start_char));}
   for(const h of r.hits){const n=row(h.title),b=d.items.find(x=>x.source_id===h.source_id);note(n,[h.project,h.section?.title,h.captured_at?.slice(0,10)].filter(Boolean).join(' · '));
    for(const id of h.conflicts||[])note(n,'存在分歧：'+titleOf(id));
    el(n,'div',h.excerpt,'mlk-snippet');const a=bar(n);a.dataset.id=h.chunk_id;
    button(a,'定位原文',()=>fetch(h,h.match_char??h.locator.start_char));button(a,'目录与全文',()=>fetch(h));
    if(b){button(a,'查看来源',()=>busy(()=>open(b),''));button(a,'提炼候选',()=>mutate('extract',ref(h),'已加入“提炼复核”'));}
   }
   if(r.next_cursor)button(parent,'下一页',()=>search(r.next_cursor));
  }
  const block=el(parent,'details');el(block,'summary','本机检索别名');const a=bar(block);field(a,'原词','term');field(a,'别名，逗号分隔','aliases');
  button(a,'保存别名',()=>mutate('alias',{text:f.term,topics:tags(f.aliases||'')}));
  for(const [k,v] of Object.entries(d.aliases))button(block,k+'：'+v.join('、'),()=>{f.term=k;f.aliases=v.join('、');draw();});
 }
 if(s.page==='资料与批注'){
  note(parent,'预览会只读核对所选范围的 MD / TXT 字节。确认后在本机保存索引和修订，不改写原件。');
  const form=bar(parent);field(form,s.move?.id?'移动后的目录路径':s.move?'移动后的文件路径':'文件或文件夹路径','path');field(form,'新项目名称（可选）','project');
  button(form,'浏览',()=>busy(async()=>{const files=await plugin.Host.pickItems();if(files.length!==1)throw Error('请一次选择一项。');f.path=files[0].path;s.plan=null;},''));
  const params=()=>({path:f.path,project:f.project||null,kind:s.follow?'follow':null,...(s.move?.id?{id:s.move.id}:s.move?bind(s.move):{})});
  button(form,'预览范围',()=>busy(async()=>{s.plan=null;s.follow=false;s.plan=await action('preview',params());},''),true);
  if(!s.move)button(form,'预览持续归档',()=>busy(async()=>{
   s.plan=null;s.follow=true;
   const root=plugin.config.vaultRoot;
   if(root&&f.path){const relative=path.relative(f.path,root);if(!relative||(!relative.startsWith('..')&&!path.isAbsolute(relative)))throw Error('请只选择库内专用归档子目录或独立目录。');}
   s.plan=await action('preview',params());
  },''));
  if(s.move?.id)note(parent,'请先核实原目录已移走，目录结构与所有已登记文件内容须一致。确认后需重新授权助手。');
  if(s.move)button(form,'取消移动关联',()=>{s.move=s.plan=null;draw();});
  if(s.plan){const p=s.plan,n=row('核对范围 · '+p.files.length+' 项');
   if(s.follow)note(n,'持续跟踪此目录及子目录的 Markdown。今后新增和改动将自动存为本机修订，不授予助手、不批准记忆。请排除私人笔记。');
   for(const [i,x] of p.files.entries())note(n,`${explain(x.error)||({moved:'位置变更',new:'新增',modified:'修订',unchanged:'未变',withdrawn:'已撤销'})[p.changes[i].change]} · ${x.path}`);
   for(const name of p.missing)note(n,'未见原件 · '+name);
   button(n,s.move?'确认移动关联':s.follow?'确认并持续索引':'确认就地索引',()=>busy(async()=>{if(!s.plan)throw Error('范围已变化，请重新预览。');await action('confirm',{...params(),token:p.token});s.plan=s.move=null;await refresh();},'已核对所选范围。'),true);
  }
  for(const shelf of d.shelves){const n=row(shelf.project);note(n,shelf.path);const a=bar(n);a.dataset.id=shelf.id;
   if(shelf.markdown_only&&!shelf.follow&&shelf.paused)note(n,'已停止跟踪。请核对路径后再恢复，持续归档需重新确认。');
   if(shelf.follow){
    note(n,shelf.paused?'持续归档已暂停':'持续归档 · '+(s.archiveStatus?.[shelf.id]||'等待核对'));
    if(!shelf.paused)button(a,'立即核对归档',()=>busy(()=>daily.reconcile(plugin,s),'已检查持续归档状态。'));
    button(a,'停止跟踪',()=>mutate('unfollow',{id:shelf.id},'已停止跟踪，保留已索引原件和已有许可。'));
   }
   if(!shelf.paused)button(a,'预览更新',()=>{f.path=shelf.path;f.project=shelf.project;s.move=s.plan=null;draw();});
   if(!shelf.paused&&d.items.some(b=>b.shelf_id===shelf.id&&b.path!==shelf.path&&b.state!=='ready'))button(a,'关联移动后的目录',()=>{s.move=shelf;f.path='';s.plan=null;parent.scrollTop=0;draw();});
   button(a,shelf.paused?'继续复核':'暂停索引',()=>mutate(shelf.paused?'resume':'pause',{id:shelf.id}));
   confirm(a,shelf.id,'撤销整个范围',()=>mutate('forget',{id:shelf.id}));
  }
  const tools=bar(parent);pick(tools,'显示','view',[['all','全部资料'],['starred','我的收藏'],['attention','需要复核']]);button(tools,'检查原件',()=>busy(async()=>{s.data=await action('refresh');s.result=s.detail=null;s.plan=null;s.visible=null;if(plugin.collectionUI?.catalog)Object.assign(plugin.collectionUI.catalog,{hits:[],hit:null,searched:false});}));
  for(const b of d.items){const id=b.source_id;if(f.view==='starred'&&!b.starred||f.view==='attention'&&b.state==='ready'&&!b.map_issue)continue;
   const n=row(path.basename(b.path));note(n,`${explain(b.state)} · ${[...(b.grant?['默认连接']:[]),...(d.readers||[]).filter(r=>b.readers?.includes(r.id)).map(r=>r.name)].join('、')||'仅本机'} · ${b.project} · ${b.category||b.topics.join('、')||'待分类'}`);note(n,b.path);
   if(b.map_issue)note(n,explain(b.map_issue));if(b.link_count||b.links?.length)note(n,`已核对 ${b.link_count||b.links.length} 段原始字节映射`);
   if(b.note)note(n,(b.note_revision!==b.revision_id?'上版批注：':'批注：')+b.note);
   if(b.state==='withdrawn')continue;const a=bar(n);a.dataset.id=id;
   if(b.state==='ready'){
    button(a,'打开原件',()=>busy(()=>open(b),''));button(a,b.starred?'取消收藏':'收藏',()=>mutate('organize',{...bind(b),enabled:!b.starred}));
    button(a,s.edit===id?'收起':'分类与批注',()=>{s.edit=s.edit===id?null:id;draw();});
    if(b.replacement)note(n,'已被替代，暂停检索。可在分类与批注中复核关系。');
    if(!b.grant&&!b.replacement)confirm(a,'grant'+id,'授权助手读取此版',()=>mutate('grant',bind(b)));
   }else button(a,'关联移动后的文件',()=>{s.move=b;f.path='';s.plan=null;parent.scrollTop=0;draw();});
   if(b.grant)button(a,'收回助手许可',()=>mutate('deny',bind(b)));
   for(const reader of d.readers||[]){
    const args={...bind(b),id:reader.id};
    if(b.readers?.includes(reader.id))button(a,'收回：'+reader.name,()=>mutate('deny_reader',args));
    else if(reader.pair_file&&b.state==='ready'&&!b.replacement)confirm(a,'allow'+reader.id+id,'授权此版：'+reader.name,()=>mutate('allow_reader',args));
   }
   confirm(a,'withdraw'+id,'撤销检索',()=>mutate('withdraw',bind(b)));
   if(s.edit===id && b.state==='ready'){
    const fields=bar(n),project=field(fields,'项目','p'+id,b.project),topic=field(fields,'主题，逗号分隔','t'+id,b.topics.join('、')),cat=field(fields,'人工分类','c'+id,b.category||'待分类');
    const annotation=field(n,'私人批注','n'+id,b.note||'',true);
    button(n,'保存整理',()=>mutate('organize',{...bind(b),project:project.value,topics:tags(topic.value),kind:cat.value,text:annotation.value}),true);
    const related=d.items.filter(x=>x.source_id!==id&&x.state==='ready');
    if(related.length){const relations=bar(n);const other=pick(relations,'另一份资料','target'+id,related.map(x=>[x.source_id,x.path]));
     const kind=pick(relations,'关系','relation'+id,[['related','关联'],['conflict','存在分歧'],['replaced_by','以另一份替代本份'],['remove','移除关系']]);
     button(relations,'保存关系',()=>mutate('relate',{...bind(b),kind:kind.value,other_id:other.value,other_revision:related.find(x=>x.source_id===other.value)?.revision_id}));}
    for(const {edge,current} of d.edges.filter(x=>x.edge.source_id===id)){
     note(n,`${current?'':'需复核 · '}${explain(edge.kind)}：${titleOf(edge.other_id)}`);
     if(!current)button(n,'解除失效关系',()=>mutate('relate',{...bind(b),kind:'remove',other_id:edge.other_id,other_revision:edge.other_revision}));
    }
    for(const x of related.filter(x=>x.project!==b.project&&x.topics.some(t=>b.topics.includes(t))).slice(0,5))note(n,'跨项目相同主题：'+x.path);
   }
  }
 }
 if(s.page==='提炼复核'){
  if(!d.insights.length)note(parent,'在查找结果中选择“提炼候选”。先核对原句，再决定是否批准为本机记忆。');
  pick(parent,'显示','memView',[['all','所有候选和记录'],['current','仅有效记忆'],['todo','待处理']]);
  for(const {entry:x,validity} of d.insights){if(f.memView==='current'&&validity!=='current'||f.memView==='todo'&&!['reviewed','candidate'].includes(x.state))continue;
   const id=x.id,n=row(explain(validity)+' · '+path.basename(titleOf(x.source_id)));note(n,titleOf(x.source_id)+' · '+x.revision_id);
   const detail=el(n,'details');el(detail,'summary','核对提炼时的原句');el(detail,'div',x.quote,'mlk-text');
   if(x.state==='candidate'||x.state==='reviewed'){
    if(validity==='stale'){button(n,'排除',()=>mutate('reject',{id}));continue;}
    const text=field(n,'记忆内容','m'+id,x.text,true);const a=bar(n);a.dataset.id=id;
    button(a,'复核并保留',()=>mutate('review',{id,text:text.value}));button(a,'排除',()=>mutate('reject',{id}));
    if(x.state==='reviewed'){
     const scope=field(a,'适用范围','scope'+id),until=field(a,'到期时间（可选）','exp'+id);until.type='datetime-local';until.value=f['exp'+id]||'';
     const old=pick(a,'替代记忆','prior'+id,[['','不替代'],...d.insights.filter(i=>i.entry.state==='approved').map(i=>[i.entry.id,i.entry.text.slice(0,40)])]);
     button(a,'批准为本机记忆',()=>text.value.trim()!==x.text?busy(()=>{throw Error('内容已更改，请先重新复核。');}):mutate('approve',{id,scope:scope.value,expires_at:until.value?new Date(until.value).toISOString():null,other_id:old.value||null}),true);
    }
   }else{el(n,'p',x.text);note(n,[x.scope,x.expires_at].filter(Boolean).join(' · '));if(x.state==='approved')button(n,'撤回记忆',()=>mutate('revoke',{id}));}
  }
 }
 if(s.page==='连接'){
  const local=row('本机检索');note(local,'检索可独立使用。关闭后仍能整理资料，已登记的读取权限保留。');
  button(local,d.search_enabled?'关闭检索':'启用检索',()=>mutate('enable',{enabled:!d.search_enabled}));
  const n=row('Codex 项目连接');note(n,`当前库 ${d.library_id}`);
  note(n,'每个项目单独配对，初始可见 0 份。在“资料与批注”按项目授权此版。项目名仅供识别，配置只放在对应的可信项目。');
  const a=bar(n);field(a,'项目名称','readerName');
  confirm(a,'new-reader','创建项目连接',()=>mutate('connect',{project:f.readerName}));
  if(s.server)button(a,'停止读服务',()=>{s.feedback=stopOwned(s)?'已请求停止。':'读服务停止失败，请重试。';draw();});
  const readers=d.readers||[],first=readers.find(r=>r.pair_file);
  if(connected(d)&&!s.server)button(a,'启动读服务',()=>busy(()=>start(plugin,s,d.pair_file?null:first.id),'读服务已响应。'),true);
  if(first||d.auto_start){
   if(d.auto_start)button(a,'关闭自动恢复',()=>mutate('autostart',{enabled:false}));
   else confirm(a,'restart','随工作台恢复读服务',()=>mutate('autostart',{enabled:true}));
   note(n,'自动恢复只在此库加载插件时启动本机服务；停止服务不会撤销许可。');
  }
  function connectionControls(section,container,file,id){
   if(!file){note(section,'配对文件失效，请解除此连接。');return;}
   button(container,'检查服务',()=>busy(async()=>{s.online=false;const x=await action('probe',{id});s.online=true;s.probed=id;s.visible=x.source_count;},'读服务已响应。'));
   if(s.online&&s.probed===id&&s.visible!=null)note(section,`上次检查可见 ${s.visible} 份资料`);
   const box=el(section,'details');el(box,'summary','查看项目配置与启动方式');
   note(box,'仅在该项目的 .codex/config.toml 使用，不要提交。先发现 menslink，调用 status 核对库和可见数。换版或重新配对后请更新配置。');
   const config=daily.connection(plugin.config,file);
   el(box,'pre',config,'mlk-text');button(box,'复制连接配置',()=>busy(()=>navigator.clipboard.writeText(config),'已复制配置。'));
   el(box,'pre',`& "${path.join(plugin.config.runtimeRoot,'dotnet.exe')}" "${path.join(plugin.config.candidateRoot,'cli','menslink.dll')}" serve --data-root "${plugin.config.dataRoot}"`,'mlk-text');
  }
  for(const r of readers){
   const section=row(r.name),buttons=bar(section);buttons.dataset.id=r.id;
   note(section,'连接标识：'+r.id);
   note(section,`已授权 ${d.items.filter(x=>x.readers?.includes(r.id)).length} 份，实际可见数以检查服务为准。`);
   connectionControls(section,buttons,r.pair_file,r.id);
   confirm(buttons,'disconnect'+r.id,'解除项目连接',()=>mutate('disconnect',{id:r.id}));
  }
  const legacy=row('默认连接（兼容旧版）'),legacyBar=bar(legacy);
  note(legacy,'“授权助手读取此版”只给默认连接。多个项目不可共用默认配置来隔离资料。');
  if(d.pair_file||d.has_pair){
   connectionControls(legacy,legacyBar,d.pair_file,null);
   confirm(legacyBar,'unpair','解除配对',()=>mutate('unpair'));
  }else if(s.server&&!first)note(legacy,'配对已失效，请先停止本窗口的读服务。');
  else button(legacyBar,'创建配对文件',()=>mutate('pair'));
  const b=row('数据库快照');note(b,'回退仅恢复相同修订的项目、主题、分类、批注和收藏。不恢复许可或批准。原件需单独备份。');
  const list=async()=>{s.backups=(await plugin.Host.backup({operation:'list'})).backups;};
  const controls=bar(b);button(controls,'创建快照',()=>busy(async()=>{await plugin.Host.backup({operation:'create'});await list();}));button(controls,'查看快照',()=>busy(list,''));
  for(const x of s.backups||[]){const line=bar(b);note(line,new Date(x.created_at).toLocaleString());confirm(line,x.id,'回退整理',()=>mutate('rollback',{id:x.id}));}
 }
}
module.exports={init,render,start};
