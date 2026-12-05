// Exercise the default 20,000-post limit, full HTTP response, customer projection and cold reopen.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {journeyFixture} from './journey-fixture.mjs';
import {populateCapacity} from './stability-fixture.mjs';
import {Store} from '../src/store.mjs';

const dir=await fs.mkdtemp(path.resolve('.cache/store-capacity-'));
const fixture=await journeyFixture(dir),report={at:new Date().toISOString()},n=20000;
try{
 const {store,service,api}=fixture;populateCapacity(store.data);
 let t=performance.now();await store.save();service.changed();report.saveMs=Math.round(performance.now()-t);
 t=performance.now();const res=await fetch(api.origin+'/api/state',{headers:{Authorization:'Bearer '+api.token},signal:AbortSignal.timeout(30000)});
 assert.equal(res.status,200);const bytes=await res.arrayBuffer();report.bytes=bytes.byteLength;
 const state=JSON.parse(new TextDecoder().decode(bytes)),projection=state.acquisition;
 report.fullReadAndParseMs=Math.round(performance.now()-t);report.version=state.version;
 report.posts=projection.posts.length;report.comments=projection.posts.reduce((s,p)=>s+p.comments.length,0);
 report.leads=projection.leads.length;report.customers=projection.customers.length;
 assert.equal(report.posts,n);assert.equal(report.comments,2*n);assert.equal(report.leads,n/8);assert.equal(report.customers,n/8);
 assert.equal(new Set(projection.posts.map(p=>p.id)).size,n);
 assert.equal(new Set(projection.customers.flatMap(c=>c.leadIds)).size,n/8);
 t=performance.now();const reopened=await Store.open(dir);report.reopenMs=Math.round(performance.now()-t);
 assert.equal(reopened.data.acquisition.posts.length,n);assert.equal(reopened.data.acquisition.leads.length,n/8);
 assert.equal(reopened.data.acquisition.posts.at(-1).comments.at(-1).id,'c-19999-1');
 assert.equal(reopened.data.acquisition.posts.at(-1).comments.at(-1).parent_id,'c-19999-0');
 report.maxResidentMiB=Math.round(process.resourceUsage().maxRSS/1024);report.ok=true;
}catch(e){report.ok=false;report.error=e.stack;process.exitCode=1;}
finally{await fixture.close();const file=path.join(dir,'result.json');await fs.writeFile(file,JSON.stringify(report,null,2));console.log(JSON.stringify({file,...report}));}

