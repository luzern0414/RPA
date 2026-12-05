import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {scenario} from './acquisition-pipeline.fixture.mjs';

const deferred=()=>Promise.withResolvers();

const args={campaignId:'topic',profileId:'reader',scope:'account',engine:'browser',identifyIntent:true};

test('topic readers overlap on isolated pages and recognition starts before all posts finish',async()=>{
 const x=scenario(),hold=deferred();x.controls.reading=post=>post===x.posts[0]?hold.promise:Promise.resolve();
 const run=x.acq.execute('campaign_collect_comments',args);
 for(let i=0;i<15;i++)await tick();
 try{
  assert.ok(x.opened.length>=2,'a slow original must not block another reader');
  assert.ok(x.analyses.some(id=>id!==x.posts[0].id),'observed comments classify while the first original is still reading');
  assert.ok(x.workers.length<=4,'the reader pool must be bounded');
 }finally{hold.resolve();await run;}
 assert.equal(x.data.history[0].commentRefs.length,4);
 assert.equal(x.data.history[0].intentChecked,4);
 assert.ok(x.workers.slice(1).every(w=>w.closed));
});

test('search dispatches discovered posts before reading the next search window',async()=>{
 const x=scenario({count:2}),hold=deferred();x.controls.reading=()=>hold.promise;
 x.controls.advance=async()=>{await tick();assert.ok(x.opened.length>0,'comments must start before search finishes');return null;};
 const run=x.acq.search({...args,collect:true});run.catch(()=>{});
 for(let i=0;i<12;i++)await tick();
 hold.resolve();await run;
 assert.equal(x.data.history[0].commentRefs.length,2);
 assert.equal(x.data.history[0].intentChecked,2);
});

test('cancellation does not open queued originals and closes every active reader',async()=>{
 const x=scenario({count:8}),hold=deferred();x.controls.reading=()=>hold.promise;
 const run=x.acq.execute('campaign_collect_comments',args);
 for(let i=0;i<10;i++)await tick();
 const before=x.opened.length;x.acq.cancel();hold.resolve();const result=await run;
 assert.equal(result.status,'cancelled');assert.ok(before<=2);assert.equal(x.opened.length,before);
 assert.ok(x.workers.slice(1).every(w=>w.closed));
});

test('author-page discovery can immediately collect and classify matching originals',async()=>{
 const x=scenario({count:2}),seed=x.posts[0],author='a'.repeat(24),base='https://www.xiaohongshu.com/user/profile/'+author;
 x.browser.searchPlatformPage=async()=>assert.fail('author route must not submit a keyword search');
 const authorPage=()=>({url:base,posts:x.posts.map(p=>({id:p.id.split(':')[1],url:base+'/'+p.id.split(':')[1],title:p.title})),comments:[],source:'live_browser_dom',searchAction:'public_author_notes',searchState:'author_notes',sourcePostId:seed.id,authorId:author,authorEnd:true});
 x.browser.readXhsAuthorNotes=async()=>authorPage();
 const result=await x.acq.search({...args,collect:true,query:'预约系统',authorSourcePostId:seed.id});
 assert.equal(result.status,'completed');assert.equal(x.data.history[0].commentRefs.length,2);
 assert.equal(x.data.history[0].intentChecked,2);assert.ok(x.workers.slice(1).every(w=>w.closed));
});

test('a parallel search preserves the per-original comment limit outcome',async()=>{
 const x=scenario({count:2});
 const result=await x.acq.search({...args,collect:true,limit:1});
 assert.equal(result.status,'limited');assert.equal(result.comments,2);
});
