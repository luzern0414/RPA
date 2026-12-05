// Exercise both platform parsers with in-memory page responses and real merge/limit logic.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {MediaCrawler} from '../src/mediacrawler.mjs';

const dir=await fs.mkdtemp(path.resolve('.cache/collection-capacity-'));
const config={maxCollectedComments:3000,collectionTimeoutMs:60000,collectionMaxRounds:100};
const report={at:new Date().toISOString(),runs:[]},perPage=100;
try{
 for(const platform of ['xhs','douyin']){
  const engine=new MediaCrawler({collectionPause:async()=>{}}),profile={id:platform,platform};
  const post={id:platform+':100000000000000000000001',url:'https://example.invalid/post',comments:[]};
  for(const pass of [1,2]){
   let requests=0;
   engine.request=async(_profile,op,{cursor})=>{
    assert.equal(op,'comments');requests++;
    const begin=Number(cursor)||0;
    const row=i=>({id:String(i+1),cid:String(i+1),content:'隔离评论 '+i+(pass===2?'，重新读取补全正文。':''),create_time:platform==='xhs'?1700000000000:1700000000,user:{nickname:'测试用户'}});
    const comments=Array.from({length:perPage},(_,j)=>row(begin+j));
    if(begin)comments.unshift(row(begin-1));
    return {comments,cursor:begin+perPage,has_more:begin+perPage<3000};
   };
   const start=performance.now();const r=await engine.collect({profile,post,limit:3000,config,onProgress:async()=>{}});
   const elapsedMs=Math.round(performance.now()-start);
   assert.equal(requests,30);assert.equal(r.reason,'limit');assert.equal(r.comments.length,3000);assert.equal(new Set(r.observedIds).size,3000);
   assert.equal(new Set(r.comments.map(c=>c.id)).size,3000);if(pass===2)assert.ok(r.comments.every(c=>c.text.endsWith('补全正文。')));
   post.comments=r.comments;report.runs.push({platform,pass,requests,observed:r.observedIds.length,stored:r.comments.length,elapsedMs});
  }
 }
 report.ok=true;
}catch(e){report.ok=false;report.error=e.stack;process.exitCode=1;}
finally{const file=path.join(dir,'result.json');await fs.writeFile(file,JSON.stringify(report,null,2));console.log(JSON.stringify({file,...report}));}

