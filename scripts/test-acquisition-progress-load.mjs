import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {setImmediate} from 'node:timers/promises';
import {journeyFixture} from './journey-fixture.mjs';

// Run the production acquisition pipeline with two local, independently paged accounts.
const dir=await fs.mkdtemp(path.resolve('.cache/acquisition-load-'));
const {service,store,close}=await journeyFixture(dir);
const urls={
  xhs:'https://www.xiaohongshu.com/explore/abcdef0123456789abcdef01',
  douyin:'https://www.douyin.com/video/7190000000000012345'
};
const positions=new Map();
const snapshot=url=>({url,title:'门店预约系统',text:'门店预约系统',posts:[],comments:[],gate:null});
const total=3000,chunkSize=100,report={runs:[],peak:0};
const active=new Set();
let redOffset=0;
service.config.acquisition.collectionMaxRounds=total/chunkSize+1;
const row=i=>({id:String(i),author_id:'reader-'+(i%100),author:'顾客 '+(i%100),text:i%20===0?'这套门店系统怎么收费？':'谢谢'});
function start(profile){assert.ok(!active.has(profile.id));active.add(profile.id);report.peak=Math.max(report.peak,active.size);}
service.browser.open=async(profile,url)=>{
  positions.set(profile.id,url);
  if(url===urls[profile.platform]){if(profile.platform==='xhs')redOffset=0;return snapshot(url);}
  return {...snapshot(url),posts:[{title:'门店预约系统',url:urls[profile.platform]}]};
};
service.browser.read=async profile=>{
  const url=positions.get(profile.id),page=snapshot(url);
  if(profile.platform==='xhs'&&url===urls.xhs){
    page.comments=Array.from({length:chunkSize},(_,i)=>row(redOffset+i));page.capturedAt=new Date().toISOString();
    if(redOffset+chunkSize>=total)active.delete(profile.id);
  }
  return page;
};
service.browser.comments=async profile=>{assert.equal(profile.platform,'xhs');start(profile);return service.browser.read(profile);};
service.browser.scroll=async profile=>{assert.equal(profile.platform,'xhs');redOffset+=chunkSize;await setImmediate();return service.browser.read(profile);};
service.browser.collectionControls=async()=>({expanded:false,end:false});
service.collector={
  status:()=>({available:true}),
  search:async profile=>{assert.equal(profile.platform,'douyin');return {posts:[{title:'门店预约系统',url:urls.douyin}]};},
  async collect({profile,post,signal,onProgress}){
    assert.equal(profile.platform,'douyin');start(profile);
    const known=new Map(post.comments.map(row=>[row.id,row]));
    const observed=[];
    try{
      for(let offset=0;offset<total;offset+=chunkSize){
        signal.throwIfAborted();
        for(let i=offset;i<offset+chunkSize;i++){
          const id=String(i);
          if(!known.has(id))known.set(id,row(i));
          observed.push(id);
        }
        await setImmediate();
        await onProgress({comments:[...known.values()],observedIds:[...observed],coverage:{loaded:known.size,rounds:observed.length/chunkSize}});
      }
      return {reason:'limit',observedIds:observed};
    }finally{active.delete(profile.id);}
  }
};
try{
  let originalLeadIds;
  for(let run=0;run<2;run++){
    const start=performance.now();
    const result=await service.call('campaign_search',{campaignId:'salon',profileId:'fixture-xhs',parallelProfileId:'fixture-dy',query:'门店预约',limit:total,collect:true,identifyIntent:true});
    const job=store.data.acquisition.jobs[0],{progress}=job;
    const posts=store.data.acquisition.posts.filter(p=>p.url===urls[p.platform]);
    const matched=store.data.acquisition.leads.filter(l=>posts.some(p=>p.id===l.postId));
    const ids=matched.map(l=>l.id).sort();
    assert.equal(result.status,'limited');
    assert.ok(result.platforms.every(p=>p.status==='limited'));
    assert.equal(result.posts,2);assert.equal(result.comments,2*total);assert.equal(result.intentCustomers,10);
    assert.equal(progress.intentMode,'rules');assert.equal(progress.intentChecked,2*total);
    assert.equal(posts.length,2);assert.equal(matched.length,300);
    assert.ok(posts.every(p=>p.comments.length===total&&p.analysisResults.length===total));
    const samples=store.data.acquisition.campaigns.find(c=>c.id==='salon').searches.filter(sample=>sample.batchId===result.batchId);
    assert.deepEqual(samples.map(sample=>sample.platform).sort(),['douyin','xhs']);
    for(const sample of samples)assert.deepEqual([sample.posts,sample.matched,sample.comments,sample.customers],[1,1,total,5]);
    const firstPostMs=Date.parse(progress.firstPostAt)-Date.parse(job.startedAt);
    assert.ok(firstPostMs>=0&&Date.parse(progress.firstPostAt)<=Date.parse(job.finishedAt));
    if(run)assert.deepEqual(ids,originalLeadIds);
    originalLeadIds=ids;
    report.runs.push({elapsedMs:Math.round(performance.now()-start),firstPostMs,posts:result.posts,comments:result.comments,customers:result.intentCustomers,checked:progress.intentChecked,leads:matched.length});
  }
  assert.equal(report.peak,2);
  report.ok=true;
}catch(error){
  report.ok=false;report.error=error.message;process.exitCode=1;
}finally{
  await close();
  await fs.writeFile(path.join(dir,'result.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({dir,...report}));
}
