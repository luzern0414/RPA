import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {startKeyServer} from '../src/key-server.mjs';
import {ManagedClient} from '../src/managed-client.mjs';
import {DesktopDirectory} from '../src/desktop-directory.mjs';
import {AccessControl} from '../src/access.mjs';
import {AiClient} from '../src/ai.mjs';
import {measuredUsage,reserveForChat} from '../src/token-usage.mjs';

test('供应商计量仅相加顶层输入输出，零值、缓存和推理明细独立',()=>{
  assert.deepEqual(measuredUsage({prompt_tokens:8,completion_tokens:5,prompt_cache_hit_tokens:3,completion_tokens_details:{reasoning_tokens:2}}),{input:8,output:5,total:13,cached:3,reasoning:2});
  assert.equal(measuredUsage({total_tokens:0}).total,0);
  assert.equal(measuredUsage({completion_tokens:5}),null);assert.equal(measuredUsage(null),null);
  assert.equal(measuredUsage({total_tokens:-3}),null);
});
test('本机账号和密钥沿用原存储，后台可直接对已存在账号设置额度和禁用',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dealer-local-identity-'));
  const local=await AccessControl.open(dir),res={setHeader(){}},req={method:'POST',headers:{}},password='legacy-local-test-2026';
  const original=await local.handle(req,res,'setup',{username:'legacy-local',password});
  const oldAccess=await fs.readFile(path.join(dir,'access.json'),'utf8');
  await fs.writeFile(path.join(dir,'apikey.txt'),'just-for-this-local-test');
  const directory=new DesktopDirectory(dir,{model:'fixture',baseUrl:'http://127.0.0.1:9'});
  const server=await startKeyServer({dir:path.join(dir,'account-service'),uiDir:path.resolve('ui'),port:0,directory});
  t.after(async()=>{await server.close();await fs.rm(dir,{recursive:true,force:true});});
  const invoke=(route,payload,cookie='')=>fetch(server.origin+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(payload)});
  const admin=await invoke('access/login',{username:'legacy-local',password});assert.equal(admin.status,200);
  const cookie=admin.headers.get('set-cookie').split(';')[0];
  const manager=new ManagedClient(server.origin),workbench=await AccessControl.open(dir,{manager,localDirectory:true});
  const login=await workbench.handle(req,res,'login',{username:'legacy-local',password});
  assert.equal(login.user.id,original.user.id);assert.equal(login.user.role,'admin');assert.equal(login.user.hasApiKey,true);assert.equal(login.user.ai.mode,'account');
  const [row]=(await (await invoke('keys/accounts',{},cookie)).json()).accounts;
  assert.equal(row.localLogin,true);
  assert.equal((await invoke('keys/account_save',{id:row.id,limit:4000},cookie)).status,200);
  assert.equal((await manager.verify(row.id)).remaining,4000);
  await invoke('keys/account_save',{id:row.id,enabled:false},cookie);await assert.rejects(manager.verify(row.id),{code:'login_required'});
  assert.equal(await fs.readFile(path.join(dir,'access.json'),'utf8'),oldAccess);
  const central=await fs.readFile(path.join(dir,'account-service','keys.json'),'utf8');
  for(const secret of [password,'just-for-this-local-test',local.data.users[0].password.hash])assert.ok(!central.includes(secret));
});
test('后台直配，两台客户端共用限额，实际结算、未知回执、重启和停用',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dealer-quota-'));
  const uiDir=path.resolve('ui'),password='managed-fixture-2026',key='local-fixture-upstream-key';
  let calls=0,gate,started,usage={prompt_tokens:11,completion_tokens:3,total_tokens:14};
  const upstream=async(_url,options)=>{
    calls++;assert.equal(options.headers.Authorization,'Bearer '+key);
    assert.equal(JSON.parse(options.body).model,'fixture-model');
    started?.();if(gate)await gate;
    return Response.json({model:'fixture-model',choices:[{message:{content:'OK'}}],usage});
  };
  let server=await startKeyServer({dir,uiDir,port:0,upstream});
  t.after(async()=>{await server.close();await fs.rm(dir,{recursive:true,force:true});});
  let cookie='';
  async function request(route,body,options={}){
    const response=await fetch(server.origin+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',cookie,...options},body:JSON.stringify(body)});
    return {response,body:await response.json()};
  }
  async function admin(route){const r=await request('access/'+route,{username:'quota-admin',password});cookie=r.response.headers.get('set-cookie').split(';')[0];}
  await admin('setup');
  const config=(await request('keys/save',{name:'本地模型',baseUrl:'http://127.0.0.1:9/v1',model:'fixture-model',apiKey:key})).body.record;
  const messages=[{role:'user',content:'你好'}],limit=reserveForChat({messages,max_tokens:24,stream:false});
  const {account}= (await request('keys/account_save',{username:'managed-user',password,configId:config.id,limit})).body;
  assert.ok(account.id);assert.ok(!JSON.stringify(await fs.readFile(path.join(dir,'keys.json'),'utf8')).includes(key));
  const clients=await Promise.all([1,2].map(async i=>{
    const manager=new ManagedClient(server.origin),local=await AccessControl.open(path.join(dir,'client'+i),{manager});
    const result=await local.handle({method:'POST',headers:{}},{setHeader(){}},'login',{username:'managed-user',password});
    assert.equal(result.user.role,'member');assert.equal(result.user.ai.mode,'account');assert.ok(!JSON.stringify(result).includes(key));
    return new AiClient({timeoutMs:5000},[],local.provider(local.data.users[0]));
  }));
  let release;gate=new Promise(r=>{release=r;});const dispatched=new Promise(r=>{started=r;});
  const first=clients[0].complete(messages,{maxTokens:24});await dispatched;
  await assert.rejects(clients[1].complete(messages,{maxTokens:24}),{code:'quota_exhausted'});assert.equal(calls,1);release();
  assert.equal((await first).message.content,'OK');gate=null;
  let row=(await request('keys/accounts',{})).body.accounts[0];assert.equal(row.used,14);assert.equal(row.reserved,0);
  await request('keys/account_save',{id:row.id,limit:10000});
  usage=undefined;await clients[1].complete(messages,{maxTokens:24});
  row=(await request('keys/accounts',{})).body.accounts[0];assert.equal(row.used,14);assert.equal(row.holds[0].status,'unknown');
  await server.close();server=await startKeyServer({dir,uiDir,port:0,upstream});cookie='';await admin('login');
  row=(await request('keys/accounts',{})).body.accounts[0];assert.equal(row.reserved,limit);
  row=(await request('keys/account_settle',{id:row.id,requestId:row.holds[0].id,total:17})).body.account;assert.equal(row.used,31);assert.equal(row.reserved,0);
  const m=new ManagedClient(server.origin);await m.login('managed-user',password);
  const memberToken=m.sessions.get(row.id).token;
  const changedPassword='updated-fixture-password-only';
  assert.notEqual((await request('client/password',{currentPassword:'incorrect',password:changedPassword},{Authorization:'Bearer '+memberToken})).response.status,200);
  assert.equal((await request('client/password',{currentPassword:password,password:changedPassword},{Authorization:'Bearer '+memberToken})).response.status,200);
  await assert.rejects(m.verify(row.id),{code:'login_required'});await assert.rejects(m.login('managed-user',password),{code:'login_invalid'});
  await m.login('managed-user',changedPassword);await request('keys/account_save',{id:row.id,enabled:false});
  await assert.rejects(m.verify(row.id),{code:'login_required'});await assert.rejects(m.login('managed-user',changedPassword),{code:'login_invalid'});
});
