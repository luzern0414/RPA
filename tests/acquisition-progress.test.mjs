import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const context={window:{},Vue:{ref:value=>({value}),computed:fn=>({get value(){return fn();}}),inject:()=>null,provide(){},watch(){}}};
vm.runInNewContext(await fs.readFile(new URL('../ui/acquisition-progress.js',import.meta.url),'utf8'),context);
const stages=job=>Object.fromEntries(context.window.AcquisitionProgress.setup({job}).stages.value.map(s=>[s.key,s.state]));

test('search and comment stages stay active while discovery and reading overlap',()=>{
 const job={kind:'search',status:'running',progress:{collectRequested:true,postsTotal:2,postsDone:0},platforms:[{session:'ready',status:'running',searchStarted:true,reading:{title:'原帖'}}]};
 const state=stages(job);assert.equal(state.search,'working');assert.equal(state.comments,'working');
});

test('remaining concurrent readers stay visible after the latest platform reader finishes',()=>{
 const job={kind:'search',status:'running',progress:{collectRequested:true,commentsRunning:1,postsTotal:2,postsDone:1},platforms:[{session:'ready',status:'completed',searchStarted:true,searchFinished:true}]};
 const state=stages(job);assert.equal(state.search,'done');assert.equal(state.comments,'working');
});
