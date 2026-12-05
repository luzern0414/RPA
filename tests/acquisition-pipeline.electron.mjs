import {app,BrowserWindow,session} from 'electron';
import fs from 'node:fs/promises';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {RpaService} from '../src/service.mjs';
import {Store} from '../src/store.mjs';
import {partitionFor} from '../src/policy.mjs';

const dir=process.env.RPA_PIPELINE_FIXTURE;
if(!dir||!path.isAbsolute(dir))throw Error('An isolated test directory is required');
mkdirSync(dir,{recursive:true});for(const key of ['userData','sessionData','temp'])app.setPath(key,dir);
app.on('window-all-closed',()=>{});
app.whenReady().then(run);
async function run(){
let reader,ses,exitCode=0;
try{
 const config=JSON.parse(await fs.readFile(new URL('../config/config.json',import.meta.url)));
 config.browseDelayMs=50;config.acquisition.collectionStallRounds=2;
 const store=await Store.open(dir),profile={id:'pipeline-fixture',platform:'xhs',publicId:'111111111111111111111111'};
 store.data.profiles=[profile];store.data.acquisition.campaigns=[{id:'topic',name:'预约系统',keywords:[]}];
 const posts=store.data.acquisition.posts=Array.from({length:6},(_,i)=>({id:'xhs:'+String(i+1).padStart(24,'0'),platform:'xhs',url:'https://www.xiaohongshu.com/explore/'+String(i+1).padStart(24,'0'),title:'预约系统 '+i,campaignIds:['topic'],comments:[]}));
 reader=new EmbeddedBrowser(null,config,()=>{},{background:true});
 const service=new RpaService(store,reader,config);service.collector={status:()=>({available:false})};
 ses=session.fromPartition(partitionFor(profile));let peak=0,requests=0;
 ses.protocol.handle('https',async request=>{
  const post=posts.find(p=>p.url===request.url);if(!post)return new Response('',{status:404});
  requests++;peak=Math.max(peak,BrowserWindow.getAllWindows().length);
  await new Promise(resolve=>setTimeout(resolve,80));
  return new Response('<!doctype html><meta charset=utf-8><nav><a href="/explore">发现</a><a href="/notification">通知</a><a href="/user/profile/'+profile.publicId+'">我</a></nav><main id="noteContainer"><div id="detail-desc">'+post.title+'</div><div class="comments-container"><div class="comment-item" data-comment-id="'+post.id+'"><span class="note-text">怎么买？</span></div><p>没有更多评论了</p></div></main>',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
 });
 const result=await service.acquisition.execute('campaign_collect_comments',{campaignId:'topic',profileId:profile.id,scope:'account',engine:'browser',identifyIntent:true,requestId:'isolated-pipeline'});
 const record=store.data.acquisition.history[0];
 assert.equal(result.status,'completed',result.message);assert.equal(record.comments,6);assert.equal(record.intentChecked,6);
 assert.equal(new Set(record.commentRefs.map(r=>r.commentId)).size,6);
 for(const post of posts){assert.equal(post.comments.length,1);assert.equal(post.comments[0].native_id||post.comments[0].id,post.id);}
 assert.equal(peak,2);assert.equal(BrowserWindow.getAllWindows().length,0);
 await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({status:result.status,comments:record.comments,checked:record.intentChecked,requests,peakReaders:peak,readersAfter:BrowserWindow.getAllWindows().length,identityIsolation:true},null,2));
}catch(error){await fs.writeFile(path.join(dir,'error.txt'),error.stack);exitCode=1;}
finally{if(ses)ses.protocol.unhandle('https');await reader?.closeAll();app.exit(exitCode);}
}
