// A controlled original shows the same two replies before and after their native IDs become available.
import {app,BrowserWindow,session} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {RpaService} from '../src/service.mjs';
import {Store} from '../src/store.mjs';
import {partitionFor} from '../src/policy.mjs';

const dir=process.env.RPA_NAV_FIXTURE;
if(!dir||!path.isAbsolute(dir)||!path.basename(dir).startsWith('reader-test-'))throw Error('请使用隔离目录执行');
for(const key of ['userData','sessionData','temp'])app.setPath(key,dir);
app.on('window-all-closed',()=>{});await app.whenReady();
try{
 const store=await Store.open(dir),config=JSON.parse(await fs.readFile(new URL('../config/config.json',import.meta.url)));
 config.browseDelayMs=80;
 const platform=new URL(import.meta.url).searchParams.get('platform');
 assert.ok(['xhs','douyin'].includes(platform));const red=platform==='xhs';
 const profile={id:'identity-qa',platform,publicId:red?'111111111111111111111111':'MS4fixtureReader'};
 const posts=(red?['a'.repeat(24),'b'.repeat(24)]:['7660000000000000001','7660000000000000002']).map((id,i)=>({id:platform+':'+id,url:(red?'https://www.xiaohongshu.com/explore/':'https://www.douyin.com/video/')+id,platform,title:'酒店客房保洁 '+i,campaignIds:['qa'],comments:[]}));
 store.data.profiles.push(profile);store.data.activeProfileId=profile.id;
 store.data.acquisition.campaigns.push({id:'qa',name:'酒店客房保洁',keywords:[]});store.data.acquisition.posts.push(...posts);
 const reader=new EmbeddedBrowser(null,config,()=>{},{background:true}),service=new RpaService(store,reader,config);
 const ses=session.fromPartition(partitionFor(profile));let phase=0,requests=0,maxReaders=0,sampleMiB=0;
 const sample=()=>{maxReaders=Math.max(maxReaders,BrowserWindow.getAllWindows().length);sampleMiB=Math.max(sampleMiB,Math.round(app.getAppMetrics().reduce((n,p)=>n+(p.memory?.workingSetSize||0),0)/1024));};
 const row=red?'class="comment-item"':'data-e2e="comment-item"',body=red?'class="note-text"':'data-e2e="comment-text"';
 const text='多少钱',reply=parent=>'<div '+row+' data-parent-id="'+parent+'" data-author-id="reader123"'+(phase?' data-comment-id="reply-'+parent+'"':'')+'><span class="user-name">同一读者</span><span '+body+'>'+text+'</span></div>';
 const root=(id,label)=>'<div '+row+' data-comment-id="'+id+'"><span '+body+'>'+label+'</span></div>';
 const nav=red?'<a href="/explore">发现</a><a href="/notification">通知</a><a href="/user/profile/'+profile.publicId+'">我</a>':'<a data-e2e="user-profile-link" href="/user/'+profile.publicId+'">我</a>';
 ses.protocol.handle('https',req=>{
  const i=posts.findIndex(p=>p.url===req.url);if(i<0)return new Response('',{status:404});requests++;
  const rows=i===0?['p1','p2'].map(parent=>'<div class="parent-comment">'+root(parent,'方案 '+parent)+reply(parent)+'</div>').join(''):root('p1','另一作品的评论');
  return new Response('<!doctype html><meta charset="utf-8"><nav>'+nav+'</nav><main '+(red?'id="noteContainer"':'data-e2e="video-detail"')+'><div id="detail-desc">酒店客房保洁</div><div '+(red?'class="comments-container"':'data-e2e="comment-list"')+'>'+rows+'<p>没有更多评论了</p></div></main>',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
 });
 const timer=setInterval(sample,120),runs=[];
 try{
  for(phase=0;phase<4;phase++){
   let stopped=false;
   const onChange=()=>{if(phase===3&&!stopped&&store.data.acquisition.jobs[0]?.progress?.commentsRead>0){stopped=true;service.acquisition.cancel();}};
   service.on('changed',onChange);
   let result;
   try{result=await service.acquisition.execute('campaign_collect_comments',{profileId:profile.id,campaignId:'qa',scope:'account',engine:'browser',untilEnd:true,identifyIntent:false,requestId:'identity-'+phase});}
   finally{service.off('changed',onChange);}
   const a=(await Store.open(dir)).data.acquisition,h=a.history.find(r=>r.id===result.batchId),j=a.jobs.find(r=>r.id===h.id);
   const aPost=a.posts.find(p=>p.id===posts[0].id),bPost=a.posts.find(p=>p.id===posts[1].id);
   const counts={observed:h.commentRefs.length,headline:j.progress.commentsRead,added:h.addedComments,headlineAdded:j.progress.commentsAdded,
    stored:aPost.comments.length+bPost.comments.length,replyParents:aPost.comments.filter(c=>c.text===text).map(c=>c.parent_id).sort(),
    fallback:aPost.comments.filter(c=>!c.native_id).length,sharedIdSeparated:aPost.comments.some(c=>c.id==='p1'&&c.text==='方案 p1')&&bPost.comments.some(c=>c.id==='p1'&&c.text==='另一作品的评论'),
    readersAfter:BrowserWindow.getAllWindows().length};
   const partial=phase===3;
   const touched=h.postIds;const expectedRead=partial?4:5;
   const members=new Set(a.posts.flatMap(p=>p.comments.map(c=>p.id+'|'+c.id)));
   const historyLinked=a.history.every(h=>h.commentRefs.every(c=>members.has(c.postId+'|'+c.commentId)));
   runs.push({phase:['无回复编号','补出回复编号','原样重读','读完首帖即停止'][phase],status:result.status,...counts,expectedRead,expectedStored:5,
    checks:{read:counts.observed===expectedRead&&counts.headline===expectedRead,store:counts.stored===5,new:counts.added===(phase?0:5)&&counts.headlineAdded===counts.added,
     threads:counts.replyParents.join(',')==='p1,p2',crossPost:counts.sharedIdSeparated,historyLinked,end:partial?stopped&&result.status==='cancelled'&&touched.length===1&&touched[0]===posts[0].id:result.status==='completed',closed:counts.readersAfter===0}});
  }
  sample();assert.equal(maxReaders,1,'读取窗口必须串行');
  await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({platform,interceptedOriginalLoads:requests,maxReaders,sampledPeakMiB:sampleMiB,runs}));
 }finally{clearInterval(timer);ses.protocol.unhandle('https');await reader.closeProfileTabs(profile);}
 app.exit(0);
}catch(error){await fs.writeFile(path.join(dir,'error.txt'),String(error.stack));app.exit(1);}
