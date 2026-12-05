import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {firstLine,firstConfig,resolveCredential,AiClient,keyCandidates} from '../src/ai.mjs';
import {runBrowserTask} from '../src/agent.mjs';
import {allowedURL} from '../src/policy.mjs';

test('key file reads only first line, refreshes on each call and stays out of status',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rpa-key-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'apikey.txt');await fs.writeFile(file,'\uFEFFsk-first-fixture\r\nnever-use-second-line');
 assert.equal(firstLine(file),'sk-first-fixture');assert.equal(resolveCredential({},[file],{}).key,'sk-first-fixture');
 const ai=new AiClient({model:'fixture',baseUrl:'https://api.deepseek.com'},[file]);assert.equal(ai.status().configured,true);assert.ok(!JSON.stringify(ai.status()).includes('sk-first-fixture'));
 await fs.writeFile(file,'sk-replaced-fixture\n');assert.equal(resolveCredential({},[file],{}).key,'sk-replaced-fixture');await fs.writeFile(file,'\nvalid-key-on-second-line');assert.throws(()=>resolveCredential({},[file],{}),/第一行/);
 const candidates=keyCandidates({portableDir:path.join(dir,'project','release'),root:'/fake/extracted/app.asar',dataDir:dir});assert.equal(candidates[0],path.join(dir,'project','release','apikey.txt'));assert.ok(candidates.includes(file));assert.ok(!candidates.some(p=>p.includes('app.asar')));
});
test('first URL and key group overrides endpoint without consuming later provider secrets',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rpa-key-group-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'apikey.txt');await fs.writeFile(file,'url：https://gateway.example.com/v1\nkey：sk-first-group-fixture\nlangsmith:never-read\n\nDeepSeek\nkey:never-use');
 assert.deepEqual(firstConfig(file),{key:'sk-first-group-fixture',baseUrl:'https://gateway.example.com/v1'});const ai=new AiClient({model:'deepseek-flash',baseUrl:'https://api.deepseek.com'},[file]);assert.equal(ai.status().baseUrl,'https://gateway.example.com/v1');assert.ok(!JSON.stringify(ai.status()).includes('sk-first-group-fixture'));
 await fs.writeFile(file,'url: https://gateway.example.com/v1\n\nkey:second-group');assert.throws(()=>firstConfig(file),/缺少/);
});
test('invalid provider errors never leak response body or credentials',async t=>{
 const gateway=http.createServer((_q,r)=>{r.writeHead(401,{'Content-Type':'application/json'});r.end(JSON.stringify({secret:'do-not-log-provider-secret'}));});await new Promise(r=>gateway.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>gateway.close(r)));
 process.env.RPA_ERROR_TEST_KEY='fixture-key';t.after(()=>delete process.env.RPA_ERROR_TEST_KEY);const ai=new AiClient({model:'fixture',baseUrl:`http://127.0.0.1:${gateway.address().port}`,keyEnv:'RPA_ERROR_TEST_KEY'});
 await assert.rejects(ai.check(),e=>e.code==='ai_http_error'&&e.httpStatus===401&&e.message.includes('401')&&!e.message.includes('do-not-log-provider-secret')&&!e.message.includes('fixture-key'));
});
test('web profiles bind navigation to one public HTTPS origin',()=>{
 const options={homeUrl:'https://api-docs.deepseek.com/'};assert.ok(allowedURL('https://api-docs.deepseek.com/guides/tool_calls/','web',options));
 for(const url of ['file:///C:/Windows/','https://api-docs.deepseek.com.evil.com/','https://localhost/','https://127.0.0.1/','http://api-docs.deepseek.com/'])assert.throws(()=>allowedURL(url,'web',options));
});
test('AI browser executes actual callback, preserves observations and pairs tool results',async()=>{
 let modelCalls=0,actions=0;const s={url:'https://example.com/',title:'真实页面',text:'真实原文',comments:[],links:[],capturedAt:'2026-11-29T12:00:00Z'};
 const run={steps:[],pages:[],status:'running'};const client={complete:async(messages)=>{modelCalls++;if(modelCalls===1)return {message:{tool_calls:[{id:'call1',type:'function',function:{name:'scroll',arguments:'{}'}}]}};assert.equal(messages.at(-1).role,'tool');assert.equal(messages.at(-1).tool_call_id,'call1');assert.match(messages.at(-1).content,/滚动后正文/);return {message:{content:'已读取实际页面。'}};}};
 await runBrowserTask({client,profile:{platform:'web'},task:'向下浏览并总结',maxSteps:2,read:async()=>s,act:async name=>{assert.equal(name,'scroll');actions++;return {...s,text:'滚动后正文'};},update:async()=>{},run});assert.equal(actions,1);assert.equal(run.status,'completed');assert.equal(run.pages[1].source,'live_browser_dom');assert.equal(run.pages[1].text,'滚动后正文');
});
test('AI login gates and forbidden tools cannot trigger posting',async()=>{
 let calls=0,actions=0;const page={url:'https://example.com/',text:'',comments:[],links:[]};const args={profile:{platform:'web'},task:'读取',maxSteps:2,act:async()=>{actions++;},update:async()=>{},run:{steps:[],pages:[]}};
 await runBrowserTask({...args,read:async()=>({...page,gate:'login_required'}),client:{complete:async()=>{calls++;}}});assert.equal(calls,0);assert.equal(actions,0);assert.equal(args.run.status,'blocked');
 await assert.rejects(runBrowserTask({...args,run:{steps:[],pages:[]},read:async()=>page,client:{complete:async()=>({message:{tool_calls:[{id:'bad',function:{name:'reply_send',arguments:'{}'}}]}})}}),/未授权/);assert.equal(actions,0);
});
test('unobserved invented URLs and cancelled AI tasks perform no browser actions',async()=>{
 let actions=0;const args={profile:{platform:'web'},task:'读取页面',read:async()=>({url:'https://example.com/',text:'',comments:[],links:[]}),act:async()=>{actions++;},update:async()=>{},run:{steps:[],pages:[]},client:{complete:async()=>({message:{tool_calls:[{id:'u',function:{name:'open_page',arguments:'{"url":"https://example.com/invented"}'}}]}})}};
 await assert.rejects(runBrowserTask(args),/不在/);assert.equal(actions,0);const controller=new AbortController();controller.abort();await assert.rejects(runBrowserTask({...args,signal:controller.signal,run:{steps:[],pages:[]}}),/停止/);assert.equal(actions,0);
});
test('AI reply needs explicit permission and executes only one observed target',async()=>{
 let sends=0;const read=async()=>({url:'https://www.xiaohongshu.com/explore/a',text:'作品',comments:[{id:'one',author:'用户',text:'如何选型'}],links:[]});const client={complete:async()=>({message:{tool_calls:[{id:'reply1',function:{name:'reply_comment',arguments:JSON.stringify({commentId:'one',text:'先列出需求和预算。'})}}]}})};const base={client,profile:{platform:'xhs'},task:'回复评论',read,act:async()=>assert.fail('unexpected'),update:async()=>{},reply:async()=>{sends++;return {id:'draft1',commentId:'one',text:'先列出需求和预算。',status:'confirmed',replyId:'new1'};}};
 await assert.rejects(runBrowserTask({...base,run:{steps:[],pages:[]}}),/未授权/);assert.equal(sends,0);const run={steps:[],pages:[]};await runBrowserTask({...base,run,allowReply:true});assert.equal(sends,1);assert.equal(run.reply.status,'confirmed');assert.equal(run.status,'completed');assert.equal(run.steps.at(-1).action,'reply_comment');
 const uncertain={steps:[],pages:[]};await runBrowserTask({...base,allowReply:true,run:uncertain,reply:async()=>({id:'draft2',commentId:'one',status:'unknown',error:'待核实'})});assert.equal(uncertain.status,'unknown');
});
