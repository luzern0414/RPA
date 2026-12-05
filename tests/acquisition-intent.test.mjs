import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {AcquisitionIntent} from '../src/acquisition-intent.mjs';

const deferred=()=>Promise.withResolvers();
function fixture(analyze,concurrency=3){
 const controller=new AbortController(),job={progress:{intentChecked:0,intentCustomers:0}};
 const acquisition={s:{config:{acquisition:{intentConcurrency:concurrency}},ai:{status:()=>({configured:true})},changed(){}},analyze};
 return {intent:new AcquisitionIntent(acquisition,job,controller.signal),controller,job};
}

test('independent posts classify concurrently within the configured limit',async()=>{
 const gates=Array.from({length:4},deferred),started=[];
 let active=0,peak=0;
 const {intent,job}=fixture(async post=>{started.push(post.id);peak=Math.max(peak,++active);await gates[post.id].promise;active--;},2);
 for(let i=0;i<4;i++)intent.observe({id:i,platform:'xhs'},['c']);
 await tick();
 try{assert.deepEqual(started,[0,1]);assert.equal(peak,2);assert.equal(job.progress.intentActive,true);}
 finally{for(const gate of gates)gate.resolve();await intent.tail;}
 assert.equal(started.length,4);assert.equal(intent.pending,0);assert.equal(job.progress.intentActive,false);
});

test('new batches for one post wait for its current write while another post runs',async()=>{
 const gate=deferred(),calls=[];
 const {intent}=fixture(async(post,_signal,_job,{selected})=>{calls.push([post.id,[...selected]]);if(calls.length===1)await gate.promise;});
 const a={id:'a',platform:'xhs'},b={id:'b',platform:'douyin'};
 intent.observe(a,['one']);await tick();
 intent.observe(a,['one','two']);intent.observe(b,['three']);await tick();
 try{assert.deepEqual(calls,[['a',['one']],['b',['three']]]);}
 finally{gate.resolve();await intent.tail;}
 assert.deepEqual(calls,[['a',['one']],['b',['three']],['a',['two']]]);
});

test('cancelling drops queued recognition and waits for the active classifier to exit',async()=>{
 const gate=deferred(),calls=[];
 const {intent,controller}=fixture(async post=>{calls.push(post.id);await gate.promise;},1);
 intent.observe({id:'a'},['one']);intent.observe({id:'b'},['two']);await tick();controller.abort();
 gate.resolve();await intent.tail;
 assert.deepEqual(calls,['a']);assert.equal(intent.pending,0);
});

test('each in-flight model failure still falls back after another worker disables the model',async()=>{
 const gates={a:deferred(),b:deferred()},fallback=[];
 const {intent,job}=fixture(async(post,_signal,_job,options)=>{
  if(options.rulesOnly){fallback.push(post.id);return;}
  await gates[post.id].promise;throw Object.assign(Error('HTTP 503'),{code:'model_upstream'});
 },2);
 intent.observe({id:'a'},['one']);intent.observe({id:'b'},['two']);await tick();
 gates.a.resolve();await tick();gates.b.resolve();await intent.tail;
 assert.deepEqual(fallback,['a','b']);assert.equal(job.progress.intentIssue,undefined);
});
