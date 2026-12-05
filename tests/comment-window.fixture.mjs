import {app,BrowserWindow,session} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {RpaService} from '../src/service.mjs';
import {Store} from '../src/store.mjs';
import {partitionFor} from '../src/policy.mjs';
const dir=process.env.RPA_NAV_FIXTURE;
if(!dir||!path.isAbsolute(dir))throw Error('缺少隔离测试目录');
for(const key of ['userData','sessionData','temp'])app.setPath(key,dir);
app.on('window-all-closed',()=>{});
await app.whenReady();
try{
 const store=await Store.open(dir),config=JSON.parse(await fs.readFile(new URL('../config/config.json',import.meta.url)));
 config.browseDelayMs=80;
 const profile={id:'comment-window-probe',platform:'xhs',publicId:'111111111111111111111111'};
 const id='abc123abc123abc123abc123',url='https://www.xiaohongshu.com/explore/'+id;
 store.data.profiles.push(profile);store.data.activeProfileId=profile.id;
 store.data.acquisition.campaigns.push({id:'hotel',name:'酒店客房保洁',keywords:[]});
 store.data.acquisition.posts.push({id:'xhs:'+id,platform:'xhs',url,title:'酒店客房保洁',campaignIds:['hotel'],comments:[]});
 const reader=new EmbeddedBrowser(null,config,()=>{},{background:true});
 const service=new RpaService(store,reader,config),ses=session.fromPartition(partitionFor(profile));
 const readInRenderer=reader.evaluate.bind(reader);
 let generalReads=0,duplicateRows=0,duplicateBytes=0,largestRead=0,socialRows=0,identityReads=0,displayedTotal;
 let metadataReads=0,commentPayloadHtmlBytes=0;
 reader.evaluate=async(profile,fn,input,options)=>{
  const result=await readInRenderer(profile,fn,input,options);
  if(fn.name==='extractPage'){
   generalReads++;
   if(input.readinessOnly){metadataReads++;commentPayloadHtmlBytes+=Buffer.byteLength(result.html||'');}
   duplicateRows+=result.comments?.length||0;
   if(result.comments?.length)duplicateBytes+=Buffer.byteLength(JSON.stringify(result.comments));
   displayedTotal=result.comments_coverage?.displayed_total??displayedTotal;
  }
  if(fn.name==='inspectSocial'){
   largestRead=Math.max(largestRead,result.comments?.length||0);
   socialRows+=result.comments?.length||0;
   if(input.limit===0)identityReads++;
  }
  return result;
 };
 const body=Array.from({length:336},(_,i)=>'<div class="comment-item" data-comment-id="c'+i+'"><span class="note-text">第 '+i+' 条意见</span></div>').join('');
 let requests=0,peakMiB=0,peakReaders=0;
 const measure=()=>{peakMiB=Math.max(peakMiB,Math.round(app.getAppMetrics().reduce((n,p)=>n+(p.memory?.workingSetSize||0),0)/1024));
  peakReaders=Math.max(peakReaders,BrowserWindow.getAllWindows().length);};
 ses.protocol.handle('https',req=>{
  if(req.url!==url)return new Response('',{status:404});
  requests++;
  const counter='<div class="chat-wrapper"><span class="count">336</span></div>';
  return new Response('<!doctype html><meta charset=utf-8><style>.comments-container{height:200px;overflow:auto}.comment-item{height:20px}</style><nav><a href="/explore">发现</a><a href="/notification">通知</a><a href="/user/profile/'+profile.publicId+'">我</a></nav><main id="noteContainer"><div id="detail-desc">酒店客房保洁交接</div>'+counter+'<div class="comments-container">'+body+'<p>没有更多评论了</p></div></main>',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
 });
 const timer=setInterval(measure,200),runs=[];
 try{
  for(let i=0;i<2;i++){
   const r=await service.acquisition.execute('campaign_collect_comments',{profileId:profile.id,campaignId:'hotel',scope:'account',engine:'browser',untilEnd:true,identifyIntent:false,requestId:'window-test-'+i});
   const db=await Store.open(dir),post=db.data.acquisition.posts[0],h=db.data.acquisition.history.find(s=>s.id===r.batchId);
   const observed=new Set(h.commentRefs.map(x=>x.postId+'/'+x.commentId)).size;
   runs.push({status:r.status,unique:observed,stored:post.comments.length,new:h.addedComments,rounds:post.coverage.rounds,reason:post.coverage.reason,readersAfter:BrowserWindow.getAllWindows().length});
   assert.equal(r.status,'completed',r.message);assert.equal(observed,336);assert.equal(h.commentRefs.length,336);assert.equal(post.comments.length,336);assert.equal(h.addedComments,i?0:336);assert.equal(post.coverage.reason,'end_observed');
   assert.equal(post.reportedComments,336,'平台评论数应来自核对后的原帖');
  }
  measure();assert.equal(peakReaders,1);assert.equal(requests,2);assert.ok(runs.every(r=>r.readersAfter===0));
  assert.equal(displayedTotal,336);
  assert.ok(generalReads>0&&largestRead<=config.maxCommentCount);
  assert.equal(duplicateRows,0,`通用提取器重复读了 ${duplicateRows} 条评论，返回 ${duplicateBytes} 字节`);
  assert.ok(identityReads>=2,`翻页前重复提取正文，需改为只核对页面：已读取 ${socialRows} 条评论节点`);
  assert.ok(metadataReads>0,'评论翻页应跳过完整页面序列化');
  assert.equal(commentPayloadHtmlBytes,0);
  await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({runs,requests,peakReaders,peakMiB,displayedTotal,generalReads,duplicateRows,duplicateBytes,largestRead,socialRows,identityReads,metadataReads,commentPayloadHtmlBytes}));
 }finally{clearInterval(timer);ses.protocol.unhandle('https');await reader.closeProfileTabs(profile);}
 app.exit(0);
}catch(e){await fs.writeFile(path.join(dir,'error.txt'),String(e.stack));app.exit(1);}
