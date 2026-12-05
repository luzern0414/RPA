import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import http from 'node:http';
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';
import {ProfileQueue} from '../src/queue.mjs';
import {startServer} from '../src/server.mjs';
const config=JSON.parse(await fs.readFile(new URL('../config/config.json',import.meta.url)));
async function setup(t){const testRoot=fileURLToPath(new URL('../test-results/',import.meta.url));await fs.mkdir(testRoot,{recursive:true});const dir=await fs.mkdtemp(path.join(testRoot,'service-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const store=await Store.open(dir);let sends=0;const p={id:'p',platform:'douyin',name:'Fixture',temporary:true};store.data.profiles.push(p);let page={url:'https://www.douyin.com/video/999999999',text:'正文',comments:[{id:'c1',text:'怎么做',author:'评论人',author_id:'u1',parent_id:null,replySelector:'#reply'}],accountId:'me',gate:null};const browser={read:async()=>structuredClone(page),comments:async()=>structuredClone(page),select:async()=>{},focusReply:async()=>{},fill:async()=>({selector:'#send'}),prepareSubmit:async()=>{},submit:async()=>{sends++;page.comments.push({id:'new',text:'从需求开始',author_id:'me',parent_id:'c1'});return structuredClone(page);},close:async()=>{}};const service=new RpaService(store,browser,config);return {service,store,browser,p,page,sends:()=>sends};}
test('prepare does not send, send is single-shot and confirmed reply prevents duplication',async t=>{const x=await setup(t);const d=await x.service.call('reply_prepare',{profileId:'p',commentId:'c1',text:'从需求开始'});assert.equal(x.sends(),0);assert.equal((await x.service.call('reply_send',{draftId:d.id,confirm:true})).status,'confirmed');assert.equal(x.sends(),1);await assert.rejects(x.service.call('reply_send',{draftId:d.id,confirm:true}),/仅待发送/);await assert.rejects(x.service.call('reply_prepare',{profileId:'p',commentId:'c1',text:'另一个回复'}),/已有/);});
test('changed account invalidates draft before clicking',async t=>{const x=await setup(t);const d=await x.service.call('reply_prepare',{profileId:'p',commentId:'c1',text:'从需求开始'});x.page.accountId='other';assert.equal((await x.service.call('reply_send',{draftId:d.id,confirm:true})).status,'stale');assert.equal(x.sends(),0);});
test('obscured submit fails before sending and leaves no submission timestamp',async t=>{const x=await setup(t);x.browser.prepareSubmit=async()=>{throw Error('target obscured');};const d=await x.service.call('reply_prepare',{profileId:'p',commentId:'c1',text:'从需求开始'});const result=await x.service.call('reply_send',{draftId:d.id,confirm:true});assert.equal(result.status,'failed');assert.equal(result.sentAt,undefined);assert.equal(x.sends(),0);});
test('uncertain send stays unknown and verify never submits again',async t=>{const x=await setup(t);x.browser.submit=async()=>{throw Error('navigation interrupted');};const d=await x.service.call('reply_prepare',{profileId:'p',commentId:'c1',text:'从需求开始'});assert.equal((await x.service.call('reply_send',{draftId:d.id,confirm:true})).status,'unknown');await assert.rejects(x.service.call('reply_prepare',{profileId:'p',commentId:'c1',text:'重发'}),/已有/);assert.equal((await x.service.call('reply_verify',{draftId:d.id})).status,'unknown');});
test('temporary comments and drafts never reach persistent state',async t=>{const x=await setup(t);await x.service.call('reply_prepare',{profileId:'p',commentId:'c1',text:'从需求开始'});const saved=JSON.parse(await fs.readFile(x.store.file));assert.equal(saved.profiles.length,0);assert.deepEqual(saved.snapshots,{});assert.equal(saved.drafts.length,0);await x.service.call('profile_close',{profileId:'p'});assert.equal(x.store.data.profiles.length,0);assert.equal(x.store.data.drafts.length,0);});
test('queue executes only one operation across all profiles',async()=>{const q=new ProfileQueue(10,()=>{});let active=0,max=0;const wait=()=>new Promise(r=>setTimeout(r,10));const first=q.run('a','test',async()=>{max=Math.max(max,++active);await wait();active--;});const second=q.run('b','test',async()=>{max=Math.max(max,++active);await wait();active--;});await first;await second;assert.equal(max,1);});
test('local API rejects unauthorized, cross-origin and deceptive host requests',async t=>{const x=await setup(t);const server=await startServer(x.service,path.resolve('ui'),{port:0});t.after(()=>server.close());assert.equal((await fetch(server.origin+'/api/state')).status,401);const headers={Authorization:`Bearer ${server.token}`};assert.equal((await fetch(server.origin+'/api/state',{headers})).status,200);assert.equal((await fetch(server.origin+'/api/state',{headers:{...headers,Origin:'https://www.douyin.com'}})).status,403);const hostile=await new Promise(resolve=>http.get(server.origin+'/api/state',{headers:{...headers,Host:'evil.test'}},res=>{res.resume();resolve(res.statusCode);}));assert.equal(hostile,403);});
function useFixtureCredentials(t){
 const keys=['RPA_AI_KEY_FILE','RPA_AI_API_KEY','DEEPSEEK_API_KEY'];
 const existing=keys.map(key=>[key,process.env[key]]);
 for(const key of keys)delete process.env[key];
 t.after(()=>{for(const [key,value] of existing){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
}
test('AI missing configuration is explicit and never returns template text',async t=>{useFixtureCredentials(t);const x=await setup(t);await assert.rejects(x.service.call('ai_draft',{profileId:'p',commentId:'c1'}),/AI 尚未配置/);});
test('AI gateway contract routes a comment and returns its category and provider draft without sending', async t => {
 useFixtureCredentials(t);
 const x=await setup(t), bodies=[];
 const gateway=http.createServer(async(q,r)=>{
  let raw='';for await(const chunk of q)raw+=chunk;
  const body=JSON.parse(raw);bodies.push(body);
  const content=body.response_format?.type==='json_object'?JSON.stringify({category:'direct'}):'目前还不确定具体流程。';
  r.setHeader('Content-Type','application/json');r.end(JSON.stringify({choices:[{message:{content}}]}));
 });
 await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>gateway.close(resolve)));
 const keyFile=path.join(x.store.dir,'fixture-key.txt');await fs.writeFile(keyFile,'fixture-only');
 x.service.config={...config,ai:{...config.ai,baseUrl:'http://127.0.0.1:'+gateway.address().port+'/v1',model:'fixture-model',keyFile}};
 const result=await x.service.call('ai_draft',{profileId:'p',commentId:'c1'});
 assert.equal(result.text,'目前还不确定具体流程。');
 assert.equal(result.category,'direct');assert.equal(result.categoryName,'直接回答');
 assert.deepEqual(bodies.map(b=>b.response_format?.type),['json_object',undefined]);
 assert.ok(bodies.every(b=>b.model==='fixture-model'&&JSON.parse(b.messages[1].content).原评论==='怎么做'));
 assert.equal(JSON.parse(bodies[1].messages[1].content).类别,'直接回答');
 assert.equal(x.sends(),0);assert.equal(x.store.data.drafts.length,0);
});
