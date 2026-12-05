import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const current=new URL('../src/collection.mjs',import.meta.url);
let source=current;
if(process.argv[2]){
 const baseline=await readFile(pathToFileURL(resolve(process.argv[2])),'utf8');
 const module=baseline.replace(/from '(\.\/[^']+)'/g,(_,name)=>"from '"+new URL(name,current).href+"'");
 source='data:text/javascript;base64,'+Buffer.from(module).toString('base64');
}
const {collectComments}=await import(source);
const work='a'.repeat(24),postId='xhs:'+work,url='https://www.xiaohongshu.com/explore/'+work;
const profile={id:'fixture-reader',platform:'xhs'},capturedAt='2026-12-03T00:00:00.000Z';
const comment=(id,i)=>({id,text:'样例 '+i,author:'读者 '+i,author_id:'reader-'+i,publishedAt:capturedAt});
const old=4800,pageSize=160,pages=48;
const existing=Array.from({length:old},(_,i)=>comment('old-'+i,i));
existing.push({...comment('dom:legacy-reply',old),parent_id:'old-0'});
const snapshots=Array.from({length:pages},(_,index)=>{
 const start=index*pageSize;
 const comments=Array.from({length:pageSize},(_,i)=>comment('new-'+(start+i),old+1+start+i));
 if(index)comments.unshift(comment('new-'+(start-1),old+start));
 if(index===pages-2)comments.push({...existing.at(-1),id:'native-reply',native_id:'native-reply'});
 if(index===pages-1)comments.push({...existing.at(-1),id:'native-reply',native_id:'native-reply'});
 return {url,capturedAt,comments};
});
const times=[];
for(let attempt=0;attempt<6;attempt++){
 let index=0,notifications=0,replies=0;
 const read=async()=>snapshots[index];
 const browser={comments:read,read,preferLatest:async()=>({}),collectionPause:async()=>{},
  collectionControls:async()=>({visible:true,end:index===pages-1,canScrollForward:index!==pages-1}),
  scroll:async()=>snapshots[++index]};
 const start=performance.now();
 const result=await collectComments({profile,postId,browser,existing,limit:Infinity,
  config:{maxCollectedComments:3000,collectionMaxRounds:pages+2,collectionTimeoutMs:30000,collectionStallRounds:4},
  onProgress:async event=>{notifications++;replies=event.coverage.replies;}});
 const elapsed=performance.now()-start;
 assert.equal(result.reason,'end_observed');assert.equal(notifications,pages+1);
 assert.equal(result.comments.length,old+pageSize*pages+1);
 assert.equal(result.observedIds.length,pageSize*pages+1);
 assert.equal(result.comments.find(c=>c.id==='dom:legacy-reply')?.native_id,'native-reply');
 assert.equal(replies,1);
 if(attempt)times.push(elapsed);
}
times.sort((a,b)=>a-b);
console.log(JSON.stringify({kind:'synthetic-comment-page-replay',pages,old,final:old+pages*pageSize+1,
 medianMs:Math.round(times[2]),rangeMs:[Math.round(times[0]),Math.round(times.at(-1))],
 nodePeakMiB:Math.round(process.resourceUsage().maxRSS/1024)}));
