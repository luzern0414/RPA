// Real packaged desktop. Creates both ends of every connection under a fresh test directory.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {_electron as electron} from 'playwright';
import {Store} from '../src/store.mjs';
import {startKeyServer} from '../src/key-server.mjs';
import {populate,populateCapacity,postCount,commentCount,largeThread,stats,validateCounts} from './stability-fixture.mjs';

const dir=await fs.mkdtemp(path.resolve('.cache/desktop-load-'));
const manager=await startKeyServer({dir:path.join(dir,'manager'),uiDir:path.resolve('ui'),port:0});
const executablePath=path.resolve('release/win-unpacked/Dealer.exe');
const env={...process.env,RPA_HOME:dir,RPA_DATA_DIR:dir,RPA_PORT:'0',DEALER_MANAGER_URL:manager.origin};
for(const k of ['RPA_TEST_MODE','ELECTRON_RUN_AS_NODE','RPA_TEST_ORIGIN','RPA_AI_API_KEY'])delete env[k];
const username='load-fixture',password=randomBytes(24).toString('base64url');
const baseline=process.argv.includes('--baseline'),capacity=process.argv.includes('--capacity'),switchOnly=process.argv.includes('--switch');
const report={at:new Date().toISOString(),postCount:capacity?20000:postCount,commentCount:capacity?largeThread+19999*2:commentCount,mode:capacity?'capacity':baseline?'baseline':switchOnly?'switch':'soak',errors:[],samples:[],queue:{},streams:[]};
const created=[];let app,page,api,ownerPid,fixtureUserData,stopping=false;const soakMs=300000;
async function open(setup){
  app=await electron.launch({executablePath,args:[],env,timeout:45000});
  const identity=await app.evaluate(({app})=>({dir:app.getPath('userData'),pid:process.pid,exe:app.getPath('exe'),version:app.getVersion()}));
  const childDir=path.relative(dir,identity.dir);
  assert.ok(childDir&&!childDir.startsWith('..')&&!path.isAbsolute(childDir));assert.equal(path.normalize(identity.exe),executablePath);ownerPid=identity.pid;fixtureUserData=identity.dir;
  report.version=identity.version;
  page=await app.firstWindow();page.setDefaultTimeout(45000);
  page.on('pageerror',e=>report.errors.push(e.message));page.on('crash',()=>{if(!stopping)report.errors.push('Renderer crashed');});
  const field=name=>page.getByRole('textbox',{name,exact:true});
  await field('用户名').fill(username);await field('密码').fill(password);
  if(setup)await field('确认密码').fill(password);
  await page.getByRole('button',{name:setup?'创建并登录':'登录',exact:true}).click();await page.locator('.current-user-card').waitFor();
  api=JSON.parse(await fs.readFile(path.join(dir,'connection.json'),'utf8'));
  assert.equal(new URL(api.url).hostname,'127.0.0.1');assert.equal(api.pid,ownerPid);
}
function request(route,input,signal){
  return fetch(api.url+route,{method:input?'POST':'GET',headers:{Authorization:'Bearer '+api.token,'Content-Type':'application/json'},...(input?{body:JSON.stringify(input)}:{}),signal:signal||AbortSignal.timeout(45000)});
}
async function state(){const res=await request('/api/state');assert.equal(res.status,200);return res.json();}
async function saveResource(title){
  const res=await request('/api/tool',{name:'resource_save',arguments:{kind:'knowledge',title,body:'隔离测试内容',enabled:false}});
  const data=await res.json();
  if(res.status===429){assert.equal(res.headers.get('retry-after'),'5');assert.equal(data.error.code,'queue_full');return false;}
  assert.equal(res.status,200,JSON.stringify(data.error));assert.equal(data.result.title,title);created.push(data.result.id);return true;
}
async function sample(stage){
  const rows=await app.evaluate(({app})=>app.getAppMetrics().map(p=>({type:p.type,kb:p.memory.workingSetSize,cpu:p.cpu.percentCPUUsage})));
  report.samples.push({stage,workingMiB:Math.round(rows.reduce((s,p)=>s+p.kb,0)/1024),rendererMiB:Math.round(rows.filter(p=>p.type==='Tab').reduce((s,p)=>s+p.kb,0)/1024),cpuPct:Number(rows.reduce((s,p)=>s+p.cpu,0).toFixed(1)),processes:rows.length});
}
async function retainedHeap(label){
  await navigate('消息');await delay(350);
  const cdp=await page.context().newCDPSession(page);
  try{
    await cdp.send('HeapProfiler.collectGarbage');
    const heap=await cdp.send('Runtime.getHeapUsage'),dom=await cdp.send('Memory.getDOMCounters');
    (report.retained??=[]).push({label,usedMiB:Number((heap.usedSize/1048576).toFixed(1)),nodes:dom.nodes,listeners:dom.jsEventListeners});
  }finally{await cdp.detach();}
}
async function stream(){
  const controller=new AbortController();let notify,initial='';const first=new Promise(resolve=>{notify=resolve;});
  const counts={initial:false,changes:0};const task=(async()=>{
    const r=await request('/api/events',null,controller.signal);assert.equal(r.status,200);
    const decoder=new TextDecoder();
    for await(const chunk of r.body){
      initial+=decoder.decode(chunk,{stream:true});
      let at;while((at=initial.indexOf('\n\n'))>=0){
        const msg=initial.slice(0,at);initial=initial.slice(at+2);
        if(msg.startsWith('event: state\n')){validateCounts(JSON.parse(msg.slice(msg.indexOf('data: ')+6)));counts.initial=true;notify();}
        if(msg.startsWith('event: changed\n'))counts.changes++;
      }
    }
  })();
  task.catch(()=>{});
  try{await Promise.race([first,task.then(()=>{throw Error('stream ended');}),delay(10000,null,{ref:false}).then(()=>{throw Error('stream not ready');})]);}
  catch(e){controller.abort();throw e;}
  return {counts,close:async()=>{controller.abort();await task.catch(e=>{if(e.name!=='AbortError')throw e;});}};
}
const streams=[];
const navigate=async label=>page.getByRole('button',{name:label,exact:true}).first().click();
try{
  const store=await Store.open(dir);if(capacity)populateCapacity(store.data,{first:largeThread});else populate(store.data);
  store.data.drafts=[{id:'interrupted-draft',profileId:'load-local',status:'sending',createdAt:'2026-11-29T01:00:00Z'}];
  store.data.acquisition.jobs=[{id:'interrupted-collection',status:'running',platforms:[{status:'running'}]}];
  await store.save();await fs.writeFile(path.join(dir,'config.json'),JSON.stringify({ai:{baseUrl:manager.origin}}));
  await open(true);
  const initial=await state();validateCounts(initial,report.postCount,report.commentCount);
  if(capacity){assert.equal(initial.acquisition.customers.length,2500);report.customers=initial.acquisition.customers.length;}
  assert.equal(initial.drafts.find(d=>d.id==='interrupted-draft').status,'unknown');
  assert.equal(initial.acquisition.jobs[0].status,'interrupted');
  await sample('login');
  await page.locator('.journey-theme-entry').filter({hasText:'隔离测试主题'}).click();
  const t=performance.now();await page.locator('[data-comments-for]').first().click();
  await page.locator('.journey-comment').first().waitFor();await page.evaluate(()=>new Promise(requestAnimationFrame));
  report.largeThread={total:largeThread,firstPaintMs:Math.round(performance.now()-t),mounted:await page.locator('.journey-comment').count()};
  if(!baseline)assert.equal(await page.locator('.journey-comments-heading').getByText('尚未获取评论',{exact:true}).count(),0,'older collected threads must not be labelled empty');
  await sample('large-thread');await page.screenshot({path:path.join(dir,'large-thread.png')});
  if(!baseline){
    assert.ok(report.largeThread.mounted<=100,'the long list must bound rendered rows');
    const choose=page.locator('.journey-comment .el-checkbox').first();
    await choose.click();await page.locator('[aria-label="评论分页"] .btn-next').click();
    assert.equal(await page.locator('.journey-comment input:checked').count(),0);
    await page.locator('[aria-label="评论分页"] .btn-prev').click();assert.equal(await page.locator('.journey-comment input:checked').count(),1);
    await page.getByRole('textbox',{name:'搜索帖子评论'}).fill('0 / 2999');await page.waitForFunction(()=>document.querySelectorAll('.journey-comment').length===1);assert.match(await page.locator('.journey-comment').innerText(),/2999/);
  }
  await page.getByRole('button',{name:'返回帖子',exact:true}).click();
  if(capacity){
    const t=performance.now();await page.getByRole('textbox',{name:'筛选帖子'}).fill('本地测试作品 19999');
    await page.waitForFunction(()=>document.querySelectorAll('.journey-post-table tbody tr').length===1);
    assert.match(await page.locator('.journey-post-title').innerText(),/19999/);report.lastPostLookupMs=Math.round(performance.now()-t);
    await page.locator('.journey-tabs button').filter({hasText:'意向客户'}).click();await page.locator('.journey-page table tbody tr').first().waitFor();
    await sample('customer-list');
  }
  await navigate('资源库');
  if(!baseline&&!capacity&&!switchOnly){
    for(let i=0;i<8;i++)streams.push(await stream());
    const burst=await Promise.all(Array.from({length:64},(_,i)=>saveResource('queued-'+i)));
    report.queue={submitted:burst.length,accepted:burst.filter(Boolean).length,backpressure:burst.filter(x=>!x).length};
    assert.ok(report.queue.accepted>0&&report.queue.backpressure>0);assert.equal(await saveResource('after-burst'),true);
    for(const s of streams){assert.ok(s.counts.changes>0);await s.close();report.streams.push(s.counts);}
    streams.length=0;
    const labels=['设置','操作记录','消息','回复风格','获客工作台','资源库'];
    for(const name of labels)await navigate(name);await retainedHeap('warm');
    const navTimes=[],readTimes=[],healthTimes=[];let actions=0;const begin=performance.now();
    await Promise.all([
      (async()=>{while(performance.now()-begin<soakMs){const t=performance.now();await navigate(labels[actions++%labels.length]);await page.evaluate(()=>new Promise(requestAnimationFrame));navTimes.push(performance.now()-t);await delay(180);}})(),
      (async()=>{while(performance.now()-begin<soakMs){const t=performance.now();const v=await state();assert.equal(v.acquisition.posts.length,postCount);readTimes.push(performance.now()-t);await delay(230);}})(),
      (async()=>{while(performance.now()-begin<soakMs){const t=performance.now();const r=await request('/health');assert.equal((await r.json()).ok,true);healthTimes.push(performance.now()-t);await delay(200);}})(),
      (async()=>{let i=0;while(performance.now()-begin<soakMs){assert.equal(await saveResource('soak-'+i++),true);await sample('soak');await delay(5000);}})()
    ]);
    report.soak={durationMs:Math.round(performance.now()-begin),navigation:stats(navTimes),state:stats(readTimes),health:stats(healthTimes)};
    await retainedHeap('after-soak');await sample('idle');validateCounts(await state());
    assert.ok(created.length===new Set(created).size);
    const beforeCrash=created.length;
    const crashTitles=Array.from({length:12},(_,i)=>'interrupt-'+i);
    const firstAck=Promise.withResolvers();
    const inFlight=crashTitles.map(title=>saveResource(title).then(accepted=>{if(accepted)firstAck.resolve();return accepted;}));
    const outcomes=Promise.allSettled(inFlight);await Promise.race([firstAck.promise,delay(15000,null,{ref:false}).then(()=>{throw Error('No write acknowledged before interruption');})]);
    stopping=true;const closed=once(app.process(),'exit');
    await app.evaluate(({app},{pid,userData})=>{if(process.pid!==pid||app.getPath('userData')!==userData)throw Error('Fixture identity mismatch');process.kill(process.pid,'SIGKILL');},{pid:ownerPid,userData:fixtureUserData}).catch(e=>{if(!/closed|disconnected|destroyed/i.test(e.message))throw e;});
    await closed;app=null;const attempts=await outcomes;
    stopping=false;await open(false);const recovered=await state();validateCounts(recovered);
    const ids=new Set(recovered.resources.map(r=>r.id));assert.equal(ids.size,recovered.resources.length);assert.ok(created.every(id=>ids.has(id)));
    const interrupted=recovered.resources.filter(r=>r.title.startsWith('interrupt-'));
    assert.ok(interrupted.every(r=>crashTitles.includes(r.title)));assert.equal(new Set(interrupted.map(r=>r.title)).size,interrupted.length);
    assert.equal(ids.size,beforeCrash+interrupted.length);
    report.crash={issued:crashTitles.length,acknowledged:created.length-beforeCrash,persisted:interrupted.length,connectionInterrupted:attempts.filter(a=>a.status==='rejected').length};
    assert.ok(report.crash.connectionInterrupted>0,'interruption must occur during the write burst');
    for(const a of attempts.filter(r=>r.status==='rejected'))assert.match(String(a.reason),/fetch failed|socket|aborted|reset/i);
    assert.equal(recovered.drafts.find(d=>d.id==='interrupted-draft').status,'unknown');
    assert.equal(recovered.acquisition.jobs.find(j=>j.id==='interrupted-collection').status,'interrupted');
    report.recoveredWrites=created.length;assert.equal(await saveResource('after-restart'),true);
    const disk=JSON.parse(await fs.readFile(path.join(dir,'state.json'),'utf8'));validateCounts(disk);assert.equal(disk.resources.length,ids.size+1);
    await sample('restarted');
  }
  if(switchOnly||(!baseline&&!capacity)){
    const member={username:'fixture-member',password:randomBytes(18).toString('base64url'),role:'member'};
    const made=await page.evaluate(async u=>{const r=await fetch('/api/access/user_create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(u)});return {status:r.status,data:await r.json()};},member);
    assert.equal(made.status,200);assert.equal(made.data.user.username,member.username);
    await saveResource('account-bound-note');await navigate('资源库');
    await page.getByText('account-bound-note',{exact:true}).waitFor();
    await page.locator('.current-user-card').click();await page.getByRole('dialog',{name:'账号信息'}).getByRole('button',{name:'退出登录',exact:true}).click();
    await page.getByRole('textbox',{name:'用户名',exact:true}).fill(member.username);await page.getByRole('textbox',{name:'密码',exact:true}).fill(member.password);
    await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('.current-user-card').filter({hasText:member.username}).waitFor();
    await navigate('资源库');await page.getByRole('heading',{name:'资源库',exact:true}).waitFor();
    const memberState=await state();assert.equal(memberState.profiles.length,0);assert.equal(memberState.resources?.length||0,0);
    assert.equal(await page.locator('.resource-page').getByText('account-bound-note',{exact:true}).count(),0,'fresh member must have an empty library in the renderer');
    report.accountSwitch=true;
    if(switchOnly){
      let switches=1;
      for(let i=0;i<10;i++){
        const isAdmin=i%2===0,login=isAdmin?{username,password}:member;
        await page.locator('.current-user-card').click();await page.getByRole('dialog',{name:'账号信息'}).getByRole('button',{name:'退出登录',exact:true}).click();
        await page.getByRole('textbox',{name:'用户名',exact:true}).fill(login.username);await page.getByRole('textbox',{name:'密码',exact:true}).fill(login.password);
        await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('.current-user-card').filter({hasText:login.username}).waitFor();
        await navigate('资源库');await page.getByRole('heading',{name:'资源库',exact:true}).waitFor();
        const owned=await state();assert.equal(owned.profiles.length,isAdmin?1:0);
        const marker=page.locator('.resource-page').getByText('account-bound-note',{exact:true});
        if(isAdmin)await marker.waitFor();else assert.equal(await marker.count(),0);
        switches++;
      }
      report.accountSwitchCount=switches;
    }
  }
  assert.deepEqual(report.errors,[]);report.ok=true;
}catch(e){report.ok=false;report.error=e.stack;process.exitCode=1;}
finally{
  stopping=true;for(const s of streams)await s.close().catch(()=>{});if(app)await app.close().catch(()=>{});
  await manager.close();const file=path.join(dir,'result.json');await fs.writeFile(file,JSON.stringify(report,null,2));console.log(JSON.stringify({file,version:report.version,ok:report.ok,largeThread:report.largeThread,queue:report.queue,soak:report.soak,recovered:report.recoveredWrites,error:report.error}));
}

