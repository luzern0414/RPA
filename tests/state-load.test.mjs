import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {EventEmitter} from 'node:events';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {Store} from '../src/store.mjs';
import {Creator} from '../src/creator.mjs';
import {startServer} from '../src/server.mjs';

async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dealer-store-test-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));return Store.open(dir);
}
test('coalesced snapshots keep call-time values, write order and per-batch acknowledgements',async t=>{
 const store=await fixture(t),writes=[],gates=[],started=[];
 const write=fs.writeFile;
 t.mock.method(fs,'writeFile',async function(file,data,...args){
   if(file!==store.file+'.tmp')return write.call(this,file,data,...args);
   writes.push(JSON.parse(data).marker);const gate=Promise.withResolvers();gates.push(gate);
   started.shift()?.resolve();await gate.promise;return write.call(this,file,data,...args);
 });
 const firstStarted=Promise.withResolvers(),secondStarted=Promise.withResolvers();started.push(firstStarted,secondStarted);
 store.data.marker='first';const first=store.save();await firstStarted.promise;
 store.data.marker='intermediate';const middle=store.save();store.data.marker='last';const last=store.save();
 let acknowledged=false;last.then(()=>{acknowledged=true;});store.data.marker='unsaved';
 gates[0].resolve();await first;await secondStarted.promise;
 assert.equal(acknowledged,false);assert.equal(JSON.parse(await fs.readFile(store.file)).marker,'first');
 gates[1].resolve();await Promise.all([middle,last]);assert.deepEqual(writes,['first','last']);
 assert.equal(JSON.parse(await fs.readFile(store.file)).marker,'last');
});
test('failed grouped writes preserve the last complete JSON file and the next save recovers',async t=>{
 const store=await fixture(t);store.data.marker='committed';await store.save();
 await fs.mkdir(store.file+'.tmp');store.data.marker='failed';
 const results=await Promise.allSettled([store.save(),store.save(),store.save()]);
 assert.ok(results.every(r=>r.status==='rejected'));
 assert.equal(JSON.parse(await fs.readFile(store.file)).marker,'committed');
 await fs.rmdir(store.file+'.tmp');store.data.marker='recovered';await store.save();
 assert.equal(JSON.parse(await fs.readFile(store.file)).marker,'recovered');
});
test('state read bursts reuse the packet until a store revision, an event or an account switch',async t=>{
 const make=name=>{const s=new EventEmitter();s.store={revision:0};s.name=name;s.reads=0;s.state=()=>({name:s.name,reads:++s.reads});return s;};
 const old=make('first'),second=make('second');let current=old;
 const api=await startServer(old,path.resolve('ui'),{port:0,getService:()=>current});t.after(()=>api.close());
 const get=async()=>{const r=await fetch(api.origin+'/api/state',{headers:{Authorization:'Bearer '+api.token}});assert.equal(r.status,200);return r.json();};
 const first=await Promise.all(Array.from({length:8},get));assert.equal(first.every(s=>s.name==='first'),true);assert.ok(old.reads<8);
 old.name='after-event';old.emit('changed');assert.equal((await get()).name,old.name);
 old.name='after-save';old.store.revision++;assert.equal((await get()).name,old.name);
 current=second;api.rebind();assert.equal(old.listenerCount('changed'),0);assert.deepEqual(await get(),{name:'second',reads:1});
});
test('active acquisition progress reuses the loaded data revision and falls back after a save or workspace change',async t=>{
 const make=owner=>{
  const service=new EventEmitter(),job={id:'live',status:'running',progress:{commentsRead:0}};
  const acquisition={jobs:[job,{id:'old',status:'completed',progress:{commentsRead:5}}],posts:[{id:'post',body:'x'.repeat(1024*1024)}]};
  service.store={revision:0,data:{acquisition}};service.reads=0;
  service.state=()=>{service.reads++;return {owner,acquisition};};return {service,job,acquisition};
 };
 const a=make('first'),b=make('second');let current=a.service;
 const api=await startServer(a.service,path.resolve('ui'),{port:0,getService:()=>current});t.after(()=>api.close());
 const get=async base=>{
  const headers={Authorization:'Bearer '+api.token,...(base?{'X-Dealer-Progress-Base':base}:{})};
  const r=await fetch(api.origin+'/api/state',{headers});assert.equal(r.status,200);
  const text=await r.text();return {revision:r.headers.get('x-dealer-data-revision'),scope:r.headers.get('x-dealer-state-scope'),body:JSON.parse(text),bytes:Buffer.byteLength(text)};
 };
 const initial=await get();assert.ok(initial.revision);assert.ok(initial.body.acquisition.posts.length);
 a.job.progress.commentsRead=12;a.service.emit('changed','acquisition-progress');
 const partial=await get(initial.revision);
 assert.equal(partial.scope,'acquisition-progress');assert.equal(partial.revision,initial.revision);
 assert.deepEqual(partial.body,{jobs:[a.job]});assert.ok(partial.bytes*100<initial.bytes);assert.equal(a.service.reads,1);
 a.acquisition.posts.push({id:'new-post'});a.service.store.revision++;
 const afterSave=await get(initial.revision);assert.notEqual(afterSave.revision,initial.revision);
 assert.equal(afterSave.body.acquisition.posts.at(-1).id,'new-post');
 a.job.status='completed';a.service.emit('changed');a.service.emit('changed','acquisition-progress');
 const afterFinish=await get(afterSave.revision);assert.equal(afterFinish.body.acquisition.jobs[0].status,'completed');
 current=b.service;api.rebind();const switched=await get(afterFinish.revision);
 assert.equal(switched.body.owner,'second');assert.notEqual(switched.revision,afterFinish.revision);
});
test('repeat activation runs only one creator scheduler and stop releases it',async()=>{
 const c=new Creator({store:{dir:'.',data:{}}});c.start();const timer=c.timer;
 try{c.start();assert.equal(c.timer,timer);await c.stop();assert.equal(c.timer,null);c.start();assert.notEqual(c.timer,timer);}
 finally{clearInterval(timer);await c.stop();}
});

test('a paused event subscription catches up with bounded notifications and closes at an account change', {timeout:8000}, async t=>{
 const old=new EventEmitter(),next=new EventEmitter();
 old.state=()=>({owner:'first',sample:'x'.repeat(6*1024*1024)});next.state=()=>({owner:'second'});
 let active=old;
 const api=await startServer(old,path.resolve('ui'),{port:0,getService:()=>active});t.after(()=>api.close());
 const req=http.get(api.origin+'/api/events',{headers:{Authorization:'Bearer '+api.token}});
 t.after(()=>req.destroy());
 const incoming=await new Promise((resolve,reject)=>{req.once('response',resolve);req.once('error',reject);});
 incoming.pause();incoming.setEncoding('utf8');
 for(let i=0;i<6;i++){for(let n=0;n<32;n++)old.emit('changed');await delay(45);}
 const change=Promise.withResolvers(),end=Promise.withResolvers();let data='',initial=false,changes=0;
 incoming.on('error',change.reject);incoming.once('end',end.resolve);
 incoming.on('data',chunk=>{
   data+=chunk;let at;
   while((at=data.indexOf('\n\n'))>=0){
     const event=data.slice(0,at);data=data.slice(at+2);
     if(event.startsWith('event: state\n'))initial=JSON.parse(event.slice(event.indexOf('data: ')+6)).owner==='first';
     if(event.startsWith('event: changed\n')){changes++;change.resolve();}
   }
 });
 incoming.resume();await change.promise;assert.equal(initial,true);
 active=next;api.rebind();await end.promise;
 assert.ok(changes>=1&&changes<=6);
 const read=await fetch(api.origin+'/api/state',{headers:{Authorization:'Bearer '+api.token}});
 assert.deepEqual(await read.json(),{owner:'second'});
});

