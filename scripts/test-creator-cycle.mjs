import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {prepareStorage,storagePaths,storageEnvironment} from '../src/storage.mjs';

const root=path.resolve('.'),dir=path.join(root,'test-results','creator-cycle-'+Date.now()),nid='bbbbbbbbbbbbbbbbbbbbbbbb';
const fixture=await fs.readFile('tests/fixture.html','utf8');
const rootComment=fixture.match(/<div class="comment-item" data-comment-id="fixture-parent"[\s\S]+?<\/button><\/div>/)[0];
const reader=(key,text)=>rootComment.replaceAll('fixture-parent',key).replace('新项目应该从哪里开始梳理需求？',text);
const past='<div class="comment-item" data-comment-id="past-author" data-parent-id="past-reader" data-author-id="fixture-self"><span class="note-text">被催着开心的时候，反而更想一个人坐一会儿。</span></div>';
const publicPost=fixture.replace('<article>','<article id="noteContainer"><div class="author-wrapper"><a class="name" href="/user/profile/fixture-self">本机作者</a></div>')
  .replace(rootComment,reader('humor-reader','今天闹钟响了，我家猫都打卡了，我还在被窝。')+
    reader('empathy-reader','面试又没过，还要跟家里装没事。')+reader('past-reader','越被催着振作，越想歇一会儿。')+past)
  .replace("'fixture-reply-'+(++sent)","'fixture-reply-'+target");
const nav='<nav><ul><li><a href="/explore">发现</a></li><li><a href="/notification">通知</a></li><li><a href="/user/profile/fixture-self">我</a></li></ul></nav>';
const platform=http.createServer((req,res)=>{
  const route=new URL(req.url,'http://localhost').pathname;
  if(route==='/user/profile/fixture-self/'+nid){res.writeHead(302,{Location:'/explore/'+nid});return res.end();}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(route==='/explore/'+nid)return res.end(publicPost);
  res.end('<!doctype html><meta charset="utf-8">'+nav+(route==='/user/profile/fixture-self'?'<section class="note-item"><a class="cover" href="/user/profile/fixture-self/'+nid+'">本人样本作品</a></section>':''));
});
await new Promise(resolve=>platform.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+platform.address().port;
await fs.mkdir(dir,{recursive:true});const env={...storageEnvironment(prepareStorage(storagePaths({root,env:{...process.env,RPA_HOME:dir,RPA_DATA_DIR:dir}}))),RPA_DATA_DIR:dir,RPA_PORT:'0',RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:origin};delete env.ELECTRON_RUN_AS_NODE;
let app;const checks=[];
try{
  app=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[root],env});
  const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.getByRole('button',{name:'运营助手',exact:true}).click();
  const pid=await app.evaluate(async(_,{origin,nid})=>{
    const {service}=globalThis.rpaTest;
    const p=await service.call('profile_create',{name:'本地作者',platform:'xhs'});

    const publications=[{id:nid,title:'本人样本作品',published:'2026-12-01 09:00'}],c=service.creator;
    // Inventory is local. The ordinary post, comment DOM and draft editor use the real app paths.
    c.driver.identity=async()=>({key:'local-author',name:'本地作者'});
    c.driver.inventory=async()=>({notes:publications,total:publications.length,complete:true});
    c.driver.detail=async(_p,_a,n)=>({status:'笔记状态正常',metrics:{reads:5,likes:0,comments:n.id===nid?1:0,favorites:null},measuredAt:new Date().toISOString()});
    c.driver.prepare=c.driver.submit=async()=>{throw Error('只读账号触发了发布驱动');};
    Object.defineProperty(service,'ai',{value:{status:()=>({configured:true}),complete:async(messages,opts)=>{
      const input=JSON.parse(messages[1].content);
      let content;
      if(input.可选类别){
        content=JSON.stringify({category:input.原评论.includes('闹钟')?'humor':'empathy'});
      }else if(input.原评论){
        content=input.类别==='搞笑幽默'?'猫先去全勤打卡，被窝这班就留给你。':'面试已经够累了，在家还得装轻松，难怪你想喘口气。';
      }else{
        content=JSON.stringify({title:'本机测试选题',body:'整理需求需要先确认场景。',tags:['实践'],lines:['记录现状','梳理流程','核对结果']});
      }
      return {message:{content},model:'fixture',provider:'fixture'};
    }}});
    return p.id;
  },{origin,nid});
  const call=(name,args)=>app.evaluate(async(_,{name,args})=>globalThis.rpaTest.service.call(name,args),{name,args:{profileId:pid,...args}});
  await page.getByRole('button',{name:'创作',exact:true}).click();
  await page.getByPlaceholder('写给谁、分享什么、有哪些已知事实').fill('本机测试用，如何整理需求');
  const request=name=>page.waitForResponse(r=>r.url().endsWith('/api/tool')&&r.request().postDataJSON()?.name===name);
  const generated=request('creator_generate');
  await page.getByRole('button',{name:'生成图文草稿',exact:true}).click();
  assert.equal((await (await generated).json()).ok,true);
  const editor=page.locator('.cr-editor:visible');
  const cover=editor.locator('.cr-image img').first();
  await cover.waitFor();assert.ok(await cover.evaluate(async img=>{await img.decode();return img.naturalWidth>0;}));
  const title=editor.getByRole('textbox',{name:'标题',exact:true});
  await title.fill('可编辑的本机测试选题');
  const saved=request('creator_edit');await editor.getByRole('button',{name:'保存修改',exact:true}).click();assert.equal((await (await saved).json()).ok,true);
  const draft=await app.evaluate(()=>globalThis.rpaTest.service.creator.data.drafts[0]);
  assert.equal(draft.title,'可编辑的本机测试选题');assert.equal(draft.status,'draft');checks.push('本地生成图文和 PNG 封面，可编辑保存');
  for(const name of ['加入选题排期','排期发布','发布这篇笔记']){
    assert.ok(await page.getByRole('button',{name,exact:true}).isDisabled(),name);
  }
  const at=new Date(Date.now()+3600000).toISOString();
  for(const [name,args] of [['creator_plan',{topic:'隔离选题',requestId:'local-plan',at}],['creator_schedule',{draftId:draft.id,at}],['creator_publish',{draftId:draft.id,confirm:true}]]){
    await assert.rejects(call(name,args),/只读/);
  }
  checks.push('发布、草稿排期和选题排期在界面停用，服务拒绝直接调用');
  const inventory=await call('creator_sync',{});
  assert.equal(inventory.read,1);
  await page.locator('.cr-subnav').getByRole('button',{name:'评论',exact:true}).click();
  const reading=request('creator_comments');await page.getByRole('button',{name:'读取评论',exact:true}).click();
  assert.equal((await (await reading).json()).ok,true);
  await page.getByRole('button',{name:'选入话术库',exact:true}).click();
  await page.getByRole('heading',{name:'收藏本人历史回复'}).waitFor();
  await page.getByRole('button',{name:'闲聊',exact:true}).click();
  await page.getByRole('button',{name:'存为我的范例'}).click();
  await page.getByText(/已存入/).waitFor();
  await page.getByRole('button',{name:'返回原处'}).click();
  assert.ok(await page.getByRole('button',{name:'生成并发送回复',exact:true}).first().isDisabled());
  checks.push('只读方式获取本人笔记及读者评论，历史回复仍可选入本地话术库');
  await page.locator('.cr-subnav').getByRole('button',{name:'自动运行',exact:true}).click();
  await page.getByText('定时同步笔记并分析',{exact:true}).click();
  assert.ok(await page.getByRole('checkbox',{name:/自动回复评论/}).isDisabled());
  const settings=request('creator_settings');await page.getByRole('button',{name:'保存设置',exact:true}).click();assert.equal((await (await settings).json()).ok,true);
  assert.equal((await call('creator_cycle',{})).responses,0);
  assert.equal((await call('creator_cycle',{})).responses,0);
  const state=await app.evaluate(()=>globalThis.rpaTest.service.state());
  assert.equal(state.creator.accounts[pid].settings.sync,true);assert.equal(state.creator.accounts[pid].settings.reply,false);
  assert.equal(state.creator.drafts.length,1);assert.equal(state.creator.drafts[0].status,'draft');
  assert.equal(state.drafts.length,0);assert.equal(state.replySamples[0].source,'history');
  checks.push('连续两轮运行仅同步本人笔记，零新增回复，原草稿保留');
  await page.locator('.cr-subnav').getByRole('button',{name:'分析',exact:true}).click();
  await page.getByRole('button',{name:'列表',exact:true}).click();
  const row=page.getByRole('row',{name:/本人样本作品/});await row.waitFor();assert.match(await row.innerText(),/—/);
  await page.screenshot({path:path.join(dir,'desktop.png')});await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(dir,'mobile.png')});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);assert.deepEqual(errors,[]);checks.push('运营真实读数和缺失值可区分，390 像素无溢出');
  console.log(JSON.stringify({passed:checks.length,checks,evidence:dir}));await fs.writeFile(path.join(dir,'checks.json'),JSON.stringify({checks},null,2));
}finally{await app?.close();await new Promise(resolve=>platform.close(resolve));}

