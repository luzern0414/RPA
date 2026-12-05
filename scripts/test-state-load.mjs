// Starts its own loopback workbench. All state and credentials are disposable.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {journeyFixture} from './journey-fixture.mjs';
import {populate,postCount,commentCount,timedPool,validateCounts} from './stability-fixture.mjs';

const dir=await fs.mkdtemp(path.resolve('.cache/state-load-'));
const fixture=await journeyFixture(dir);
const {api,store,service}=fixture;
const report={at:new Date().toISOString(),node:process.version,postCount,commentCount};
const get=route=>fetch(api.origin+route,{headers:{Authorization:'Bearer '+api.token},signal:AbortSignal.timeout(30000)});
try{
  populate(store.data);await store.save();service.changed();
  const state=await (await get('/api/state')).json();validateCounts(state);
  report.version=state.version;
  const write=fs.writeFile;let physicalWrites=0;
  fs.writeFile=async function(file,...args){if(file===store.file+'.tmp')physicalWrites++;return write.call(this,file,...args);};
  try{
    const begin=performance.now(),saves=[];
    for(let i=0;i<48;i++){store.data.resources=[{id:'progress',body:String(i)}];saves.push(store.save());}
    await Promise.all(saves);report.writeBurst={saves:saves.length,physicalWrites,elapsedMs:Math.round(performance.now()-begin),bytes:(await fs.stat(store.file)).size};
  }finally{fs.writeFile=write;}
  let disk=JSON.parse(await fs.readFile(store.file,'utf8'));validateCounts(disk);assert.equal(disk.resources[0].body,'47');
  service.changed();const buf=await (await get('/api/state')).arrayBuffer();report.bytesPerState=buf.byteLength;
  report.readBursts=[];
  for(const concurrency of [1,6,16]){
    await delay(200);
    report.readBursts.push(await timedPool(48,concurrency,async()=>{
      const r=await get('/api/state');assert.equal(r.status,200);const b=await r.arrayBuffer();assert.equal(b.byteLength,buf.byteLength);
    }));
  }
  // State updates must become visible immediately even if the previous read is hot.
  store.data.resources[0].body='updated';await store.save();service.changed();
  const current=await (await get('/api/state')).json();assert.equal(current.resources[0].body,'updated');
  report.ok=true;
}catch(e){report.ok=false;report.error=e.stack;process.exitCode=1;}
finally{await fixture.close();const file=path.join(dir,'result.json');await fs.writeFile(file,JSON.stringify(report,null,2));console.log(JSON.stringify({file,...report}));}

