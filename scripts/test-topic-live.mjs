// Exercise the packaged, signed-in Dealer workbench. This stores real read-only batches in the selected topic.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {_electron as electron} from 'playwright';
import {prepareStorage,storagePaths,storageEnvironment} from '../src/storage.mjs';
import {callTool} from '../src/client.mjs';
import {publicPostId} from '../src/post-identity.mjs';
import {topicPresets} from '../src/topic-presets.mjs';
import {matchesAuthorSourceQuery} from '../src/author-source-choice.mjs';
import {authorRunResult} from './author-run-result.mjs';
import {inspectCollectionControls} from '../src/social-dom.mjs';
if(!process.argv.includes('--run-live'))throw Error('请显式选择 --run-live。');
const root=path.resolve('.'),paths=prepareStorage(storagePaths({root})),env={...storageEnvironment(paths)};
delete env.ELECTRON_RUN_AS_NODE;
const scenario=process.argv.find(a=>a.startsWith('--case='))?.slice(7)||'partner';
const topicName=topicPresets.find(p=>p.id===scenario)?.name||{partner:'创业合伙人',salon:'美容院'}[scenario];
if(!topicName)throw Error('不支持的主题场景');
const addPreset=process.argv.includes('--add-preset');
if(addPreset&&!topicPresets.some(p=>p.id===scenario))throw Error('新增场景需要使用已知模板。');
const only=process.argv.find(a=>a.startsWith('--only='))?.slice(7);
if(only&&!['xhs','douyin'].includes(only))throw Error('不支持的平台');
const authorSource=process.argv.includes('--author-source');
if(authorSource&&only!=='xhs')throw Error('作者主页验证需要 --only=xhs');
const authorRecheck=authorSource&&process.argv.includes('--recheck');
const authorOnly=authorSource&&(authorRecheck||process.argv.includes('--author-only'));
const authorComments=process.argv.includes('--author-post-comments');
if(authorComments&&only!=='xhs')throw Error('作者笔记评论验证需要 --only=xhs');
const freshOriginal=process.argv.includes('--fresh-original');
if(freshOriginal&&only!=='xhs')throw Error('新原帖验证需要 --only=xhs');
const captureProgress=process.argv.includes('--capture-running');
const auditCoverage=process.argv.includes('--audit-comment-coverage');
if(auditCoverage&&only!=='xhs')throw Error('评论节点核对需要 --only=xhs');
const evidence='dealer-activity'+(scenario==='partner'?'':`-${scenario}`)+(only==='xhs'?'-xhs':'')+(captureProgress?'-running':'')+(freshOriginal?'-new-link':'')+(authorSource?'-author-source':'')+(authorComments?'-author-post-comments':'')+(authorRecheck?'-recheck':authorOnly?'-only':'')+(auditCoverage?'-coverage':'');
const report={at:new Date().toISOString(),topic:topicName,cases:[],peakMiB:0};
const out=path.join(root,'.cache',evidence+'-'+report.at.replace(/[:.]/gu,'-')+'-live.json');
let app,timer;
// Keep only element roles, dimensions and scroll offsets; never retain comment text or page HTML.
function inspectCommentScroll(platform){
 const visible=n=>n.getClientRects().length&&!n.closest('[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(n).visibility==='visible';
 const rows=[...document.querySelectorAll('.comment-item,[data-e2e="comment-item"],[data-e2e="comment-level-1"],[data-e2e="comment-level-2"]')].filter(visible);
 if(!rows.length&&platform!=='xhs')return null;
 const panels='.comments-container,.comments-list,[data-e2e="comment-list"],[data-e2e="comment-panel"]';
 const count=platform==='xhs'&&[...document.querySelectorAll('#noteContainer .chat-wrapper .count,#noteContainer .comment-wrapper .count')].find(visible);
 const digits=count?.textContent?.trim().replaceAll(',','');
 const chain=[];
 for(let n=rows[0];n&&chain.length<22;n=n.parentElement){
  const style=getComputedStyle(n);
  chain.push({tag:n.localName,role:n.getAttribute('data-e2e')||undefined,panel:n.matches(panels)||undefined,
   overflow:style.overflowY,h:n.clientHeight,content:n.scrollHeight,top:Math.round(n.scrollTop)});
 }
 return {rows:rows.length,chain,...(platform==='xhs'?{displayedTotal:digits&&/^\d+$/u.test(digits)?Number(digits):null}:{})};
}
function auditXhsCommentRows(){
 const shown=node=>node.getClientRects().length&&!node.closest('[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(node).visibility==='visible';
 const within=[...document.querySelectorAll('#noteContainer')].filter(shown);
 if(within.length!==1)return null;
 const containers=[...within[0].querySelectorAll('.comments-container,.comments-list')].filter(shown);
 const panels=containers.filter(node=>!containers.some(parent=>parent!==node&&parent.contains(node)));
 if(panels.length!==1)return null;
 const selector='.comment-item';
 const rows=[...panels[0].querySelectorAll(selector)].filter(shown);
 const nativeIds=new Set(),readIds=new Set(),unreadIds=new Set();
 const report={rows:rows.length,keyed:0,withoutNativeId:0,duplicateNativeRows:0,unkeyed:{ownedText:0,mediaOnly:0,placeholder:0,noContent:0},unkeyedShapes:[]};
 for(const row of rows){
  const id=row.getAttribute('data-comment-id')||row.getAttribute('data-id')||row.id||
   [...row.querySelectorAll('[id^="tooltip_"]')].find(node=>node.closest(selector)===row)?.id.slice(8);
  if(id){if(nativeIds.has(id))report.duplicateNativeRows++;nativeIds.add(id);}else report.withoutNativeId++;
  if(row.hasAttribute('data-rpa-key')){report.keyed++;if(id)readIds.add(id);continue;}
  if(id)unreadIds.add(id);
  const owned=node=>shown(node)&&node.closest(selector)===row&&!node.querySelector(selector);
  const bodies=[...row.querySelectorAll('.content,.note-text,.comment-item-content,[data-e2e="comment-text"]')].filter(owned);
  const texts=bodies.map(node=>node.innerText.trim()).filter(Boolean);
  const bodyText=texts.filter(text=>!/^回复\s*[^:：\n]+[:：]$/u.test(text));
  const direct=[...row.childNodes].some(node=>node.nodeType===3&&node.textContent.trim());
  const pictures=[...row.querySelectorAll('img,video,[role="img"],picture')].filter(node=>owned(node)&&!node.closest('.avatar,.author,.author-wrapper,.avatar-container'));
  if(bodyText.some(text=>/^(?:该评论已删除|该评论已被删除|评论已删除|评论不可见|此评论已删除|该评论暂不可见)$/u.test(text)))report.unkeyed.placeholder++;
  else if(bodyText.length||direct)report.unkeyed.ownedText++;
  else if(pictures.length)report.unkeyed.mediaOnly++;
  else report.unkeyed.noContent++;
  if(report.unkeyedShapes.length<8)report.unkeyedShapes.push({bodyFields:bodies.length,textFields:bodyText.length,replyPrefix:texts.length>bodyText.length,direct,
   noteText:bodies.some(node=>node.matches('.note-text')),media:pictures.length,mediaInBody:pictures.filter(node=>bodies.some(body=>body.contains(node))).length});
 }
 return {...report,distinctNativeIds:nativeIds.size,distinctNativeIdsKeyed:readIds.size,distinctNativeIdsOnlyUnkeyed:[...unreadIds].filter(id=>!readIds.has(id)).length};
}
try{
 const source=process.argv.includes('--source');
 report.build=source?'源码运行':'本机目录版';
 app=await electron.launch({executablePath:path.join(root,source?'node_modules/electron/dist/electron.exe':'release/win-unpacked/Dealer.exe'),args:source?[root]:[],cwd:root,env,timeout:50000});
 const page=await app.firstWindow();page.setDefaultTimeout(20000);
 const sample=async()=>{
  const snapshot=await app.evaluate(({app,BrowserWindow})=>({
   mib:Math.round(app.getAppMetrics().reduce((sum,p)=>sum+(p.memory?.workingSetSize||0),0)/1024),
   readers:BrowserWindow.getAllWindows().filter(w=>!w.isVisible()&&/^https:\/\/(?:www\.)?(?:xiaohongshu|douyin)\.com\//u.test(w.webContents.getURL())).length
  }));
  report.peakMiB=Math.max(report.peakMiB,snapshot.mib);
  report.peakHiddenReaders=Math.max(report.peakHiddenReaders||0,snapshot.readers);
  return snapshot;
 };
 report.start=await sample();
 let sampling=false,stoppedForMemory=false,lastScrollProbe=0;
 timer=setInterval(async()=>{
  if(sampling||stoppedForMemory)return;
  sampling=true;
  try{
   const metrics=await sample();
   if(process.argv.includes('--navigation-timing')&&metrics.readers===1&&!report.navigationTiming?.loadMs){
    // The standard navigation entry contains no post text. Keep only numeric durations.
    const timing=await app.evaluate(async({BrowserWindow})=>{
     const w=BrowserWindow.getAllWindows().find(w=>!w.isVisible()&&/^https:\/\/www\.(?:xiaohongshu\.com\/(?:explore|discovery\/item)|douyin\.com\/(?:video|note))\/[^/?#]+/u.test(w.webContents.getURL()));
     if(!w||w.webContents.isDestroyed())return null;
     return w.webContents.mainFrame.executeJavaScript(`(()=>{const n=performance.getEntriesByType('navigation')[0];if(!n)return null;
      return {responseMs:Math.round(n.responseStart),interactiveMs:Math.round(n.domInteractive),domReadyMs:Math.round(n.domContentLoadedEventEnd),loadMs:Math.round(n.loadEventEnd)};})()`).catch(()=>null);
    });
    if(timing)report.navigationTiming=timing;
   }
   if((auditCoverage||process.argv.includes('--inspect-scroll'))&&metrics.readers===1&&performance.now()-lastScrollProbe>3500){
    lastScrollProbe=performance.now();
    const platform=only==='xhs'?'xhs':'douyin';
    const probe=await app.evaluate(async({BrowserWindow},{platform,script})=>{
     const original=platform==='xhs'?/^https:\/\/www\.xiaohongshu\.com\/(?:explore\/|discovery\/item\/|user\/profile\/[a-f\d]+\/)[a-f\d]{24}/iu:/^https:\/\/www\.douyin\.com\/(video|note)\//u;
     const view=BrowserWindow.getAllWindows().find(w=>!w.isVisible()&&original.test(w.webContents.getURL()));
     return view?view.webContents.executeJavaScript(script).catch(()=>null):null;
    },{platform,script:`(()=>{const platform=${JSON.stringify(platform)};const sample=(${inspectCommentScroll})(platform);if(!sample)return null;
     const {visible,loading,empty,end,canScrollForward,pendingReplies}=(${inspectCollectionControls})({platform,expectedURL:location.href,action:'inspect'});
     const rowCoverage=${auditCoverage}&&visible&&!loading&&!canScrollForward&&!pendingReplies?(${auditXhsCommentRows})():undefined;
     return {...sample,visible,loading,empty,end,canScrollForward,pendingReplies,rowCoverage};})()`});
    if(probe){
     if(probe.rowCoverage&&(!report.rowCoverage||probe.rowCoverage.rows>=report.rowCoverage.rows))report.rowCoverage=probe.rowCoverage;
     report.scrollSamples??=[];
     if(report.scrollSamples.length<2||probe.rows!==report.scrollSamples.at(-1).rows||probe.canScrollForward!==report.scrollSamples.at(-1).canScrollForward){
      if(report.scrollSamples.length===3)report.scrollSamples.pop();
      report.scrollSamples.push(probe);
     }
    }
   }
   if(metrics.mib>3400){
    const stop=page.getByRole('button',{name:'停止获取',exact:true});
    if(await stop.isVisible()){await stop.click();stoppedForMemory=true;report.memoryStop=true;}
   }
  }catch{}finally{sampling=false;}
 },1250);timer.unref();
 const login=page.getByRole('button',{name:'登录',exact:true});
 await page.locator('.journey-theme-entry').first().or(login).first().waitFor();
 if(await login.isVisible())await login.click({timeout:20000,noWaitAfter:true});
 const topicCard=page.getByRole('button',{name:topicName,exact:true});
 if(addPreset){
  const templates=page.getByRole('button',{name:'主题模板',exact:true});
  await templates.waitFor();
  if(!await topicCard.isVisible()){
   await templates.click();
   const catalog=page.getByRole('dialog',{name:'获客主题模板'});
   const target=catalog.getByRole('button',{name:'添加'+topicName,exact:true});
   await target.click();await target.getByText('已添加',{exact:true}).waitFor();
   await catalog.getByRole('button',{name:'关闭',exact:true}).click();
   report.addedTopic=true;
  }
 }
 if(addPreset)await topicCard.click();
 else await page.locator('.journey-theme-entry').filter({hasText:topicName}).click();
 await page.locator('.journey-tabs button').filter({hasText:'评论'}).click();
 let state=await callTool('app_state');report.version=state.version;
 const topicId=state.acquisition.campaigns.find(c=>c.name===topicName||c.industry===topicName).id;
 const scope=page.locator('.topic-collection-toolbar .el-select');
 const settings=page.getByRole('button',{name:'主题设置',exact:true});
 async function run(button,tool,platform){
  const match=r=>{if(!r.url().endsWith('/api/tool')||r.method()!=='POST')return false;return r.postDataJSON()?.name===tool;};
  const buttonLocator=page.getByRole('button',{name:button,exact:true});
  await buttonLocator.waitFor();console.log('开始 '+button+' '+platform);
  // Observe what a user can see before the request finishes. Retain counts and step names only.
  if(tool==='campaign_search')await page.evaluate(()=>{
   const steps=new Set(),probe={maxRows:0,steps:[]};
   const observer=new MutationObserver(()=>{
    const live=document.querySelector('.acquisition-progress[data-status="running"][data-kind="search"] .ap-feed');
    if(!live||!live.getClientRects().length)return;
    const rows=live.querySelectorAll('li[data-type]');
    if(!rows.length)return;
    probe.maxRows=Math.max(probe.maxRows,rows.length);
    for(const row of rows)steps.add(row.dataset.type);
    probe.steps=[...steps];
   });
   observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-status']});
   window.finishDealerSearchProbe=()=>{observer.disconnect();delete window.finishDealerSearchProbe;return probe;};
  });
  if(authorRecheck)await app.evaluate(({app,BrowserWindow},seeds)=>{
   const routes=[];globalThis.dealerRouteSamples=routes;
   app.on('web-contents-created',(_event,wc)=>{if(BrowserWindow.fromWebContents(wc)?.isVisible())return;
    const add=(url,status)=>{try{const u=new URL(url);if(u.origin==='https://www.xiaohongshu.com'&&routes.length<24)routes.push([u.pathname.replace(/[a-f\d]{24}/giu,'<id>'),status,seeds.includes(u.pathname.split('/').filter(Boolean).at(-1)),[...u.searchParams.keys()].filter(k=>['xsec_token','xsec_source','redirectPath','keyword'].includes(k))]);}catch{}};
    wc.on('did-navigate',(_e,url,code)=>add(url,code));wc.on('did-navigate-in-page',(_e,url,main)=>{if(main)add(url,'in-page');});
   });
  },state.acquisition.posts.filter(p=>p.campaignIds?.includes(topicId)&&p.platform==='xhs').map(p=>publicPostId('xhs',p.url)));
  const response=page.waitForResponse(r=>match(r.request()),{timeout:1260000});
  if(tool==='campaign_collect_comments')await page.evaluate(()=>{
   let previous='button',since=performance.now();
   const times={},clocks=new Set();
   const mark=next=>{
    if(previous===next)return;
    const now=performance.now();times[previous]=(times[previous]||0)+now-since;since=now;previous=next;
   };
   const observer=new MutationObserver(()=>{
    const panel=document.querySelector('.acquisition-progress');
    if(panel?.dataset.kind==='comments'&&panel.dataset.status==='running'){
     mark(panel.dataset.phase);
     for(const n of panel.querySelectorAll('.ap-row-clock[data-active="true"]'))clocks.add(n.dataset.operation);
    }
    else if(previous!=='button')mark('finished');
   });
   observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-phase','data-status']});
   window.finishDealerCommentProbe=()=>{observer.disconnect();mark('stop');return {
    visiblePhaseMs:Object.fromEntries(Object.entries(times).map(([key,ms])=>[key,Math.round(ms)])),activeClocks:[...clocks]};};
  });
  await buttonLocator.click();
  if(captureProgress&&['campaign_search','campaign_collect_comments'].includes(tool)){
   const withPosts=page.locator('.acquisition-progress[data-status="running"]:has(.ap-feed [data-type="post"])');
   const comments=page.locator('.acquisition-progress[data-status="running"][data-kind="comments"]:has(.ap-feed [data-type="post"])');
   const panel=tool==='campaign_collect_comments'?comments:
    only?withPosts:withPosts.filter({has:page.locator('.ap-line strong').filter({hasText:'正在核对平台登录'})});
   const available=await Promise.race([
    panel.waitFor({state:'visible',timeout:30000}).then(()=>true,()=>false),
    response.then(()=>false)
   ]);
   if(available){
    const state=await panel.evaluate(el=>({
     heading:el.querySelector('.ap-line strong').textContent,
     counters:el.querySelector('.ap-counts').innerText.replace(/\s+/gu,' '),
     steps:[...el.querySelectorAll('.ap-steps li')].map(step=>[step.lastElementChild.firstChild.textContent,step.dataset.state]),
     workingSteps:[...el.querySelectorAll('.ap-steps [data-state="working"]')].map(step=>step.innerText.trim()),
     visibleRows:el.querySelectorAll('.ap-feed li').length
    }));
    const pixels=await panel.screenshot({timeout:1400}).catch(()=>null);
    if(pixels&&await panel.isVisible()){
     await fs.writeFile(path.join(root,'.cache',evidence+'.png'),pixels);
     report.capturedWhileRunning=true;
     report.runningScreen=state;
    }
   }
  }
  if(authorRecheck&&await Promise.race([
   page.locator('.acquisition-progress[data-status="running"] .ap-feed [data-type="post"]').first().waitFor({timeout:50000}).then(()=>true,()=>false),response.then(()=>false)])){
   const list=page.getByRole('region',{name:'执行明细列表',exact:true});
   await list.locator('[data-type="post"]').first().waitFor();
   const readAnchor=async seq=>page.evaluate(seq=>{
    const list=document.querySelector('.ap-feed'),y=el=>el.getBoundingClientRect().top;
    const row=seq?list.querySelector('[data-seq="'+seq+'"]'):[...list.querySelectorAll('li')].find(el=>y(el)>=y(list)-.5);
    return {seq:row.dataset.seq,row:y(row),list:y(list),outer:document.querySelector('.journey-page').scrollTop};
   },seq);
   await list.evaluate(el=>{el.scrollTop=5;});
   const resume=page.getByRole('button',{name:/^回到最新/});await resume.waitFor();
   const before=await readAnchor(null);
   await response;
   await page.waitForFunction(()=>document.querySelector('.acquisition-progress').dataset.status!=='running');
   const after=await readAnchor(before.seq);
   const shifts=Object.fromEntries(['row','list','outer'].map(key=>[key,after[key]-before[key]]));
   assert.deepEqual(shifts,{row:0,list:0,outer:0});
   report.heldScroll={...shifts,pendingAtFinish:await resume.innerText()};
   await resume.click();
  }
  const r=await response;
  if(authorRecheck)report.routes=await app.evaluate(()=>globalThis.dealerRouteSamples);
  const req=r.request().postDataJSON().arguments;
  state=await callTool('app_state');const job=state.acquisition.jobs.find(j=>j.requestId===req.requestId);
  if(!job)throw Error('没有找到本次按钮对应的批次。HTTP '+r.status());
  const rec=state.acquisition.history.find(h=>h.id===job.id),rows=state.acquisition.posts.filter(p=>rec?.postIds.includes(p.id));
  const refs=rec?.commentRefs||[],verified=new Map(rows.map(p=>[p.id,new Map(p.comments.map(c=>[c.id,c]))]));
  const checked=new Map(rows.map(p=>[p.id,new Set(p.analysisResults?.map(a=>a.commentId))]));
  const item={button,platform,status:job.status,posts:rec?.posts||0,newPosts:rec?.added||0,verifiedPosts:rows.filter(p=>publicPostId(p.platform,p.url)).length,comments:refs.length,newComments:rec?.addedComments||0,
   storedRefs:refs.filter(r=>verified.get(r.postId)?.has(r.commentId)).length,checked:job.progress.intentChecked,storedJudgments:refs.filter(r=>checked.get(r.postId)?.has(r.commentId)).length,typed:job.progress.commentTypesChecked,customers:job.progress.intentCustomers,
   engine:job.progress.intentMode,issue:job.progress.intentModelFailure||null,details:job.platforms?.map(p=>({platform:p.platform,status:p.status,session:p.session,posts:p.posts,reason:p.failureCode||p.searchIssue||null,action:p.searchAction||null})),
   reasons:rows.map(p=>p.coverage?.reason).filter((r,i,arr)=>arr.indexOf(r)===i),message:!['completed','empty','limited'].includes(job.status)?String(job.error||job.message||'').slice(0,200):undefined,batch:job.id,sec:Math.round((Date.parse(job.finishedAt)-Date.parse(job.startedAt))/1000)};
  const feed=page.getByRole('region',{name:'执行明细列表',exact:true});
  await page.waitForFunction(([status,seq])=>document.querySelector('.acquisition-progress')?.dataset.status===status&&document.querySelector('.ap-feed [data-type="finish"]')?.dataset.seq===String(seq),[job.status,job.progress.activityTotal]);
  const events=job.progress.activity;
  if(tool==='campaign_collect_comments'){
   Object.assign(item,await page.evaluate(()=>window.finishDealerCommentProbe()));
   item.taskTimeMs={};
   for(const {timer:t} of job.progress.activity||[])if(t){
    assert.ok(Number.isFinite(t.end)&&t.end>=t.start,'终态不应继续累计明细耗时');
    item.taskTimeMs[t.label]=(item.taskTimeMs[t.label]||0)+t.end-t.start;
   }
   item.readSources=events.filter(row=>row.type==='source').map(row=>row.detail);
   if(process.argv.includes('--navigation-timing'))item.navigations=events.filter(row=>row.navigation).map(row=>row.navigation);
   for(const row of events.filter(r=>r.type==='source'&&r.postId&&r.method))assert.equal(await feed.locator('[data-key="post:'+row.postId+'"]').count(),1);
   item.works=rows.map(post=>({rounds:post.coverage?.rounds,collectorMs:post.coverage?.elapsedMs,
    uniqueComments:new Set(post.comments.map(c=>c.id)).size,storedComments:post.comments.length,
    modelRequests:post.analysisProgress?.requests,judgmentCount:post.analysisResults?.length,
    analysisUpdatedInBatch:post.analysisProgress?.updatedAt>=job.startedAt&&post.analysisProgress?.updatedAt<=job.finishedAt}));
  }
  item.activity={total:job.progress.activityTotal,visible:await feed.locator('li').count(),steps:[...new Set(events.map(e=>e.type))],platforms:[...new Set(events.filter(e=>e.platform).map(e=>e.platform))]};
  assert.ok(item.activity.visible<=events.length);
  const displayed=await feed.locator('li').evaluateAll(nodes=>nodes.map(n=>n.dataset.key));
  assert.equal(new Set(displayed).size,displayed.length);
  if(job.progress.postsAdded!=null){
   const panel=page.locator('.acquisition-progress');
   for(const [key,total,added] of [['posts',item.posts,rec.newPostIds.length],['comments',item.comments,item.newComments]]){
    if(key==='comments'&&!job.progress.collectRequested)continue;
    const tile=panel.locator('[data-stat="'+key+'"]');
    assert.equal(Number(await tile.locator('b').innerText()),total);
    assert.equal(await tile.getAttribute('data-added'),String(added));
    assert.ok((await tile.getAttribute('title')).includes('已在库 '+(total-added)));
   }
  }
  if(tool==='campaign_search'){
   item.whileRunning=await page.evaluate(()=>window.finishDealerSearchProbe());
   const panel=page.locator('.acquisition-progress');
   if(!job.progress.collectRequested)assert.equal(await panel.locator('[data-stat="comments"] b').innerText(),'—');
   if(!captureProgress)await panel.screenshot({path:path.join(root,'.cache',evidence+(authorSource&&button==='获取帖子'?'-keyword':'')+'-search.png')});
   const titles=feed.locator('[data-type="post"]');
   if(!captureProgress&&await titles.count()){
    await titles.first().evaluate(el=>{const list=el.closest('.ap-feed');list.scrollTop+=el.getBoundingClientRect().top-list.getBoundingClientRect().top-3;});
    await panel.screenshot({path:path.join(root,'.cache',evidence+(authorSource&&button==='获取帖子'?'-keyword':'')+'-posts.png')});
   }
   if(job.platforms.some(p=>p.searchStarted)&&item.sec>=3)assert.ok(item.whileRunning.maxRows>0,'运行中的界面始终没有展示执行记录');
  }
  const postEvent=events.findLast(e=>e.postId&&rows.some(p=>p.id===e.postId)&&e.subject);
  if(postEvent)assert.equal(await feed.locator('[data-key="post:'+postEvent.postId+'"] .ap-feed-subject').textContent(),postEvent.subject);
  if(tool==='post_collect_current'&&rec?.posts)assert.ok(rows.some(p=>publicPostId(p.platform,p.url)===publicPostId(p.platform,req.url)));
  assert.equal(item.storedRefs,item.comments);
  report.cases.push(item);await fs.writeFile(out,JSON.stringify(report));console.log(JSON.stringify(item));
  await page.waitForFunction(()=>!document.querySelector('.topic-collection-toolbar button.el-button--primary')?.disabled);
  item.after=await sample();
  return job;
 }
 function savedPost(platform){
  const targets=state.acquisition.posts.filter(p=>p.campaignIds?.includes(topicId)&&p.platform===platform&&publicPostId(platform,p.url));
  return targets.find(p=>p.comments?.length>0&&p.reportedComments>0&&p.coverage?.reason==='limit')||targets.find(p=>p.comments?.length>0)||targets[0];
 }
 async function readLink(entry,post,fromIssue){
  if(!fromIssue)await settings.click();
  await entry.click();
  const input=page.getByRole('textbox',{name:'官方原帖链接',exact:true});
  if(fromIssue)await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='官方原帖链接');
  await input.fill(post.url);
  await run('读取原帖和评论','post_collect_current',post.platform);
  report.linkEntry=fromIssue?'search-issue':'topic-settings';
 }
 if(freshOriginal){
  const {newOriginalFromAuthor}=await import('./test-public-original-helper.mjs');
  const seed=savedPost('xhs');assert.ok(seed,'本主题需要一个已核实的原帖作为公开作者入口');
  const originals=new Set(state.acquisition.posts.filter(p=>p.platform==='xhs').map(p=>publicPostId('xhs',p.url)));
  const candidate=await newOriginalFromAuthor({app,seed,originals,topic:scenario});
  await scope.click();await page.getByRole('option',{name:/^仅小红书/}).first().click();
  await readLink(page.getByRole('button',{name:'从原帖链接获取',exact:true}),{platform:'xhs',url:candidate.url},false);
  const match=report.cases.at(-1);
  assert.equal(match.newPosts,1,'新的公开原帖未入库');assert.equal(match.verifiedPosts,1);
  assert.equal(match.storedJudgments,match.comments);
  report.publicOrigin={source:'原帖署名作者的公开笔记',title:candidate.title,previouslyStored:false};
 }else if(!authorComments&&!process.argv.includes('--comments-only')){
  if(only){
   await scope.click();await page.getByRole('option',{name:new RegExp('^仅'+(only==='xhs'?'小红书':'抖音'))}).first().click();
  }
  const job=authorOnly?null:await run('获取帖子','campaign_search',only||'所选双平台');
  if(authorSource){
   const before=new Set(state.acquisition.posts.map(p=>p.id));
   const platform=job?.platforms.find(p=>p.platform==='xhs');
   const fromIssue=platform?.session==='cooldown'||platform?.failureCode==='search_navigation_failed'&&platform.searchDiagnostics?.route==='home';
   if(!fromIssue)await settings.click();
   const action=fromIssue?'从原帖作者找笔记':await page.getByRole('button',{name:/^作者主页内筛选/}).innerText();
   const batch=await run(action.trim(),'campaign_search','xhs');
   const record=state.acquisition.history.find(r=>r.id===batch.id),found=new Set(record.postIds);
   const result=state.acquisition.posts.filter(p=>found.has(p.id));
   const src=batch.platforms[0],seed=state.acquisition.posts.find(p=>p.id===src.sourcePostId);
   const sample=state.acquisition.campaigns.find(c=>c.id===topicId).searches.find(s=>s.batchId===batch.id);
   assert.ok(seed&&(seed.campaignIds.includes(topicId)||matchesAuthorSourceQuery(seed,sample?.query||src.query)));
   const outcome=authorRunResult({batch,source:src,sample,record});
   assert.equal(src.posts,found.size);
   assert.deepEqual(new Set(record.newPostIds),new Set(result.filter(p=>!before.has(p.id)).map(p=>p.id)));
   assert.ok(report.peakHiddenReaders<=1);assert.equal(report.cases.at(-1).after.readers,0);
   report.authorOrigin={entry:fromIssue?'search-issue':'topic-settings',outcome,reason:src.failureCode||src.session,
    candidates:sample?.observedPosts??null,matched:sample?.observedMatched??null,stored:result.length,new:record.newPostIds.length};
   if(outcome==='has_posts'){
    assert.equal(src.searchAction,'public_author_notes');
    assert.ok(result.every(p=>publicPostId('xhs',p.url)&&p.title&&p.authorId===seed.authorId));
    assert.ok(batch.progress.activity.some(r=>r.type==='post'&&r.detail.includes('作者主页')));
    assert.equal(sample.posts,result.length);assert.equal(sample.source,'public_author_notes');
    Object.assign(report.authorOrigin,{query:sample.query,allFromByline:true});
   }
   console.log(JSON.stringify(report.authorOrigin));
  }
  if(process.argv.includes('--with-link')&&!process.argv.includes('--posts-only')&&job?.platforms.some(p=>p.platform==='xhs'&&p.searchIssue==='failed')){
   const post=savedPost('xhs');assert.ok(post,'需要本主题一篇已核实的小红书原帖');
   await readLink(page.getByRole('button',{name:'用小红书原帖链接获取',exact:true}),post,true);
  }
 }
 if(!authorSource&&!freshOriginal&&!process.argv.includes('--posts-only'))for(const platform of only?[only]:['douyin','xhs']){
  const label=platform==='xhs'?'小红书':'抖音';
  await scope.click();await page.getByRole('option',{name:new RegExp('^仅'+label)}).first().click();
  const post=authorComments?state.acquisition.posts.find(p=>p.campaignIds?.includes(topicId)&&p.platform===platform&&p.authorSourcePostId&&!p.comments?.length):savedPost(platform);
  if(!post)throw Error('所选平台没有已核实的原帖。');
  const picker=page.getByRole('combobox',{name:'查看哪篇作品的评论'});await picker.click();
  const labelText=await page.evaluate(t=>window.dealerPostPreview(t),post.title||post.summary);
  await page.locator('.work-options:visible').getByRole('option',{name:labelText+'（'+post.comments.length+' 条）',exact:true}).first().click();
  if(platform==='douyin'&&process.argv.includes('--browser')){
   await settings.click();
   await page.locator('.journey-settings .el-select').filter({has:page.getByRole('combobox',{name:'读取方式'})}).click();
   await page.getByRole('option',{name:/网页滚动读取|双平台网页读取/}).click();
   await page.getByRole('button',{name:'保存',exact:true}).click();
  }
  const commentsJob=await run('更新评论','campaign_collect_comments',platform);
  if(authorComments){
   const stored=state.acquisition.posts.find(p=>p.id===post.id),item=report.cases.at(-1);
   assert.ok(stored.body?.length&&stored.bodySource==='原帖正文','未读取到作者正文');
   assert.ok(item.comments>0||stored.coverage.reason==='empty_observed','应显示已核实评论或官网明确的空评论状态');
   assert.ok(commentsJob.progress.activity.some(r=>r.type==='opened'&&r.detail.includes('正文 ')));
   assert.equal(item.typed,item.comments);assert.equal(item.storedJudgments,item.comments);
   await page.locator('.journey-tabs button').filter({hasText:'帖子'}).first().click();
   await page.getByRole('textbox',{name:'筛选帖子'}).fill(stored.title);
   await page.locator('[data-comments-for="'+stored.id+'"]').click();
   const displayed=await page.getByLabel('作品正文',{exact:true}).innerText();assert.equal(displayed.trim(),stored.body.trim());
   report.originalContent={title:stored.title,characters:[...stored.body].length,displayedInDetail:true,postId:stored.id};
   console.log(JSON.stringify(report.originalContent));
  }
  if(platform==='xhs'&&process.argv.includes('--with-link')&&!report.linkEntry){
   await readLink(page.getByRole('button',{name:'从原帖链接获取',exact:true}),post,false);
  }
 }
}finally{clearInterval(timer);if(app)await app.close();await fs.writeFile(out,JSON.stringify(report));}
