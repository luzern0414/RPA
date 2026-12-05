import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {scenario} from '../tests/acquisition-pipeline.fixture.mjs';

const runs=[];
for(const concurrency of [1,3]){
 const x=scenario({count:8,commentConcurrency:concurrency,perProfile:2,intentConcurrency:concurrency});
 let readers=0,models=0,peakReaders=0,peakModels=0;
 x.controls.reading=async()=>{peakReaders=Math.max(peakReaders,++readers);await delay(100);readers--;};
 x.acq.s.ai={status:()=>({configured:true}),complete:async messages=>{
  peakModels=Math.max(peakModels,++models);await delay(160);models--;
  const input=JSON.parse(messages.at(-1).content);
  return {model:'isolated-latency-fixture',message:{content:JSON.stringify({items:input.comments.map(c=>({row:c.row,intent:'需要了解',whole:true}))})}};
 }};
 const began=performance.now();
 await x.acq.execute('campaign_collect_comments',{campaignId:'topic',profileId:'reader',scope:'account',engine:'browser',identifyIntent:true});
 const record=x.data.history[0];
 assert.equal(record.comments,8);assert.equal(record.intentChecked,8);assert.equal(record.pendingJudgments,0);
 runs.push({concurrency,elapsedMs:Math.round(performance.now()-began),peakReaders,peakModels,comments:record.comments,checked:record.intentChecked,windowsClosed:x.workers.slice(1).every(w=>w.closed)});
}
assert.ok(runs[1].elapsedMs<runs[0].elapsedMs*0.8,'overlap should improve the controlled latency workload');
const result={scenario:'8 local fixture posts; each read 100 ms; each model response 160 ms; same account; excludes live platform latency',runs,speedup:Number((runs[0].elapsedMs/runs[1].elapsedMs).toFixed(2))};
if(process.argv[2])await fs.writeFile(process.argv[2],JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
