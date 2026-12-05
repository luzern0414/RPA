import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {Acquisition} from '../src/acquisition.mjs';
import {Store} from '../src/store.mjs';
import {collectCampaignComments} from '../src/campaign-comments.mjs';

// No platform or model connection. Compare just the campaign scheduling change
// using recorded IDs/text, real collection, identical stop point and disk store.
const asar=createRequire(import.meta.url)('@electron/asar');
const baselineFile=process.argv[3]||'.cache/read-order-0.16.26-baseline.mjs';
const key=process.argv[2]||'9a73aec9-c23d-400f-a44f-03fdcd8aa997';
const previousVersion='0.16.26';
const baselineBytes=baselineFile.endsWith('.asar')?asar.extractFile(baselineFile,'src/campaign-comments.mjs'):await fs.readFile(baselineFile);
assert.equal(createHash('sha256').update(baselineBytes).digest('hex'),'eaeff741b1bf76f753ec91771dc950792fadc7ab0fa3b5e69fd91b45d5f633b4','expected the verified original 0.16.26 scheduler');
const source=baselineBytes.toString().replace(/from '(\.\/[^']+)'/g,(_,s)=>"from '"+new URL('../src/'+s,import.meta.url).href+"'");
const previous=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).collectCampaignComments;
async function load(){
 const {acquisition}=JSON.parse(await fs.readFile('data/state.json','utf8'));
 const h=acquisition.history.find(h=>h.id===key);assert.ok(h?.commentRefs.length);
 const rows=h.postIds.map(id=>{
  const post=acquisition.posts.find(p=>p.id===id),byId=new Map(post.comments.map(c=>[c.id,c]));
  const comments=h.commentRefs.filter(r=>r.postId===id).map(r=>{
   const c=byId.get(r.commentId);assert.ok(c?.text);
   return {id:c.id,text:c.text};
  });
  return {id,url:post.url,platform:post.platform,comments};
 });
 assert.equal(rows.reduce((n,r)=>n+r.comments.length,0),h.commentRefs.length);
 return rows;
}
const rows=await load(),cache=path.resolve('.cache');
async function run(handler){
 const dir=await fs.mkdtemp(path.join(cache,'read-order-'));
 try{
  const store=await Store.open(dir),profiles=[...new Set(rows.map(r=>r.platform))].map(platform=>({id:platform,platform}));
  store.data.profiles=profiles;const data=store.data.acquisition;
  data.campaigns=[{id:'replay',name:'回放'}];
  data.posts=rows.map(({id,url,platform},i)=>({id,url,platform,title:'回放 '+i,campaignIds:['replay'],comments:[]}));
  let current,checkpoint,opens=0,closes=0;
  const snap=()=>({url:current?.url||'about:blank',comments:current?.comments||[],capturedAt:new Date().toISOString()});
  const browser={background:true,read:async()=>snap(),open:async(_,url)=>{current=rows.find(r=>r.url===url);assert.ok(current);opens++;return snap();},
   close:async()=>{current=null;closes++;},comments:async()=>snap(),preferLatest:async()=>({}),collectionControls:async()=>({end:true,visible:true}),collectionPause:async()=>{},scroll:async()=>{}};
  const acq=new Acquisition({store,browser,config:{acquisition:{collectionMaxRounds:3,maxCollectedComments:3000,collectionStallRounds:2,collectionTimeoutMs:30000,taskTimeoutMs:120000}},profile:id=>profiles.find(p=>p.id===id),changed(){},snapshot:async()=>{}});
  acq.analyze=async()=>{
   const h=JSON.parse(await fs.readFile(store.file,'utf8')).acquisition.history[0];
   checkpoint={opened:opens,saved:h.commentRefs.length,readerOpen:!!acq.running.reader};
   acq.cancel();
  };
  const r=await handler(acq,{campaignId:'replay',scope:profiles.length===1?'account':'both',profileId:profiles[0].id,engine:'browser',untilEnd:true,identifyIntent:true,requestId:'replay'});
  assert.equal(r.status,'cancelled');assert.ok(checkpoint);
  const saved=(await Store.open(dir)).data.acquisition,h=saved.history[0];
  const pair=r=>r.postId+'/'+r.commentId;
  const expected=new Set(rows.slice(0,opens).flatMap(r=>r.comments.map(c=>r.id+'/'+c.id)));
  assert.deepEqual(new Set(h.commentRefs.map(pair)),expected);assert.equal(h.commentRefs.length,expected.size);
  for(const p of saved.posts)for(const c of p.comments)assert.ok(expected.has(p.id+'/'+c.id));
  assert.equal(saved.posts.reduce((n,p)=>n+p.comments.length,0),expected.size);
  assert.equal(h.pendingJudgments,expected.size);assert.equal(h.intentChecked,0);assert.ok(closes>0&&!current);
  return {...checkpoint,reopened:h.commentRefs.length,pending:h.pendingJudgments};
 }finally{
  assert.equal(path.dirname(dir),cache);assert.ok(path.basename(dir).startsWith('read-order-'));
  await fs.rm(dir,{recursive:true});
 }
}
const baseline=await run(previous),candidate=await run(collectCampaignComments);
assert.equal(baseline.opened,1);assert.equal(baseline.readerOpen,true);
assert.equal(candidate.opened,rows.length);assert.equal(candidate.readerOpen,false);
console.log(JSON.stringify({previousVersion,sourcePosts:rows.length,commentsByPost:rows.map(r=>r.comments.length),baseline,candidate,nodePeakMiB:Math.round(process.resourceUsage().maxRSS/1024)},null,2));
