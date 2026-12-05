import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import {journeyFixture} from './journey-fixture.mjs';
const root=path.resolve('.cache');const dir=await fs.mkdtemp(path.join(root,'topic-ui-'));
let fixture,browser;
const allowIntent=Promise.withResolvers();
const releaseProgress=Promise.withResolvers();
try{
 fixture=await journeyFixture(dir);
 const {store,service}=fixture, first=store.data.acquisition.posts[0];
 fixture.comments[0].text='请问门店预约系统怎么收费？';
 const long='国内首批unity工程师，一对一保密项目_超长昵称'.repeat(3);
 Object.assign(first.comments[0],{author:long,red_id:'public_account_'.repeat(15),ipLocation:'中国上海'});
 browser=await chromium.launch({channel:await fs.access(chromium.executablePath()).then(()=>'chromium',()=>'msedge')});
 const page=await browser.newPage({viewport:{width:1464,height:921}});page.setDefaultTimeout(7000);
 await page.goto(fixture.api.uiUrl);for(const [label,value] of [['用户名','topic-tester'],['密码','topic-local-only'],['确认密码','topic-local-only']])await page.getByRole('textbox',{name:label,exact:true}).fill(value);
 await page.getByRole('button',{name:'创建并登录'}).click();await page.locator('.journey-theme-entry').filter({hasText:'创业合伙人'}).click();
 await page.locator('.journey-tabs button').filter({hasText:'评论'}).first().click();
 const row=page.locator('.comment-row').filter({has:page.getByTitle(long,{exact:true})}).first();await row.waitFor();
 const cases=[];
 for(const width of [1464,960,390]){
  await page.setViewportSize({width,height:921});
  const geometry=await row.evaluate(tr=>{
   const cells=tr.querySelectorAll('td');const box=(i,sel)=>{const el=cells[i].querySelector(sel),r=el.getBoundingClientRect(),c=cells[i].getBoundingClientRect();return {over:Math.max(0,r.right-c.right,c.left-r.left),clipped:el.scrollWidth>el.clientWidth,ellipsis:getComputedStyle(el).textOverflow==='ellipsis'};};
   return {name:box(3,'.person-name'),handle:box(4,'.table-single-line'),ip:box(5,'.table-single-line'),outerOverflow:document.documentElement.scrollWidth>innerWidth};
  });cases.push({width,...geometry});
 }
 const getPosts=page.getByRole('button',{name:'获取帖子',exact:true}),getComments=page.getByRole('button',{name:'更新评论',exact:true});
 const result={cases,posts:await getPosts.count(),comments:await getComments.count(),banner:await page.locator('.platform-pause-notice:visible').count()};console.log(JSON.stringify(result));
 assert.ok(cases.every(c=>!c.outerOverflow&&[c.name,c.handle,c.ip].every(x=>x.over<1)&&c.name.clipped&&c.name.ellipsis&&c.handle.clipped));assert.equal(result.banner,0);assert.equal(result.posts,1);assert.equal(result.comments,1);
 await page.setViewportSize({width:1464,height:921});
 await getPosts.click();await page.waitForFunction(()=>!document.querySelector('.topic-collection-toolbar button.el-button--primary')?.disabled);
 const search=fixture.calls.find(c=>c.name==='campaign_search');assert.equal(search.args.collect,true);assert.equal(search.args.identifyIntent,true);assert.notEqual(search.args.serial,true);
 // Start the real collection service on the fixture account home, with no current original open.
 const original=service.browser.read.bind(service.browser);let onHome=true;service.browser.read=async(p,...args)=>onHome?(onHome=false,{url:'https://www.xiaohongshu.com/explore',comments:[]}):original(p,...args);
 const analyze=service.acquisition.analyze.bind(service.acquisition);
 let activePost;
 service.acquisition.analyze=async(post,...args)=>{
  if(activePost===undefined){activePost=post.id;await allowIntent.promise;}
  return analyze(post,...args);
 };
 await getComments.click();
 const progress=page.locator('.acquisition-progress[data-kind=comments]');
 const activeClock=progress.locator('[data-operation="识别意向"][data-active="true"]');
 await activeClock.first().waitFor();
 await service.acquisition.running.commentReaders.idle();
 await page.waitForFunction(()=>document.querySelectorAll('.acquisition-progress[data-kind=comments] [data-active="true"]').length===1);
 const current=await progress.locator('.ap-feed').evaluate(el=>{
  const rows=Array.from(el.querySelectorAll('li')),last=rows.at(-1),box=last.getBoundingClientRect(),viewport=el.getBoundingClientRect();
  return {row:last.dataset.key,clock:last.querySelector('[data-active="true"]')?.dataset.operation,
   gap:el.scrollHeight-el.clientHeight-el.scrollTop,visible:box.top>=viewport.top-1&&box.bottom<=viewport.bottom+1,
   distinct:new Set(rows.map(r=>r.dataset.key)).size===rows.length,rows:rows.length};
 });
 assert.equal(current.row,'post:'+activePost);assert.equal(current.clock,'识别意向');
 assert.ok(current.gap<=2&&current.visible&&current.distinct&&current.rows>3);
 allowIntent.resolve();
 await page.waitForFunction(()=>['completed','limited','partial'].includes(document.querySelector('.acquisition-progress[data-kind=comments]')?.dataset.status));
 const job=store.data.acquisition.jobs[0],record=store.data.acquisition.history[0];assert.equal(job.kind,'comments');assert.equal(job.id,record.id);assert.ok(job.progress.commentsRead>0);assert.ok(record.intentChecked>0&&record.intentChecked<record.comments);assert.equal(job.progress.intentChecked,record.intentChecked);
 assert.equal(Number(await progress.locator('[data-stat=comments] b').innerText()),record.comments);
 assert.equal(Number(await progress.locator('[data-stat=intent] b').innerText()),job.progress.intentCustomers);
 const notes=await progress.locator('li[data-type=post]').evaluateAll(rs=>rs.map(r=>({key:r.dataset.key,brief:r.querySelector('.ap-feed-data')?.textContent||''})));
 assert.equal(new Set(notes.map(r=>r.key)).size,notes.length);
 assert.equal(notes.reduce((n,r)=>n+Number(/待识别 (\d+) 条/u.exec(r.brief)?.[1]||0),0),record.comments-record.intentChecked);
 const firstText=await page.locator('.comment-row .table-body-preview').first().innerText();
 const ongoing={id:'anchor-run',kind:'comments',status:'running',campaignId:'coffee',progress:{phase:'comments',postsDone:0,postsTotal:1,commentsRead:0}};
 const full=page.waitForResponse(r=>r.url().endsWith('/api/state')&&!r.headers()['x-dealer-state-scope']);
 store.data.acquisition.jobs.unshift(ongoing);service.changed();
 const fullBytes=(await (await full).body()).length;
 await page.locator('.acquisition-progress[data-status=running]').waitFor();
 const partial=page.waitForResponse(r=>r.url().endsWith('/api/state')&&r.headers()['x-dealer-state-scope']==='acquisition-progress');
 ongoing.progress.commentsRead=2;service.changed('acquisition-progress');
 const progressBytes=(await (await partial).body()).length;
 await page.waitForFunction(()=>document.querySelector('.acquisition-progress[data-status=running] [data-stat=comments] b')?.textContent==='2');
 assert.ok(progressBytes<fullBytes/5);assert.equal(await page.locator('.comment-row .table-body-preview').first().innerText(),firstText);
 const heldProgress=Promise.withResolvers(),deliveredProgress=Promise.withResolvers();
 const holdProgress=async route=>{
  if(!route.request().headers()['x-dealer-progress-base'])return route.continue();
  const oldResponse=await route.fetch();heldProgress.resolve();await releaseProgress.promise;
  await route.fulfill({response:oldResponse});deliveredProgress.resolve();
 };
 await page.route('**/api/state',holdProgress);
 ongoing.progress.commentsRead=3;service.changed('acquisition-progress');
 await Promise.race([heldProgress.promise,delay(7000,null,{ref:false}).then(()=>{throw Error('Progress response was not intercepted');})]);
 ongoing.progress.commentsRead=4;fixture.api.rebind();
 const visibleCount=()=>document.querySelector('.acquisition-progress[data-status=running] [data-stat=comments] b')?.textContent;
 await page.waitForFunction(()=>document.querySelector('.acquisition-progress[data-status=running] [data-stat=comments] b')?.textContent==='4',{}, {timeout:7000});
 releaseProgress.resolve();await deliveredProgress.promise;
 await page.unroute('**/api/state',holdProgress);
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(await page.evaluate(visibleCount),'4','a progress response captured before reconnection must not overwrite the fresh state');
 first.comments.unshift({id:'anchor-new',author:'新读者',text:'最新观测',publishedAt:'2030-01-01T00:00:00Z'});
 await store.save();service.changed();service.changed('acquisition-progress');
 const refresh=page.getByRole('button',{name:'查看新评论',exact:true});await refresh.waitFor();assert.equal(await page.locator('.comment-row .table-body-preview').first().innerText(),firstText);
 ongoing.status='completed';service.changed();await page.locator('.acquisition-progress[data-status=completed]').waitFor();await refresh.click();await page.waitForFunction(()=>document.querySelector('.comment-row .table-body-preview')?.textContent==='最新观测');
 console.log(JSON.stringify({posts:record.posts,comments:record.comments,checked:record.intentChecked,current:{...current,row:undefined},stateBytes:{full:fullBytes,progress:progressBytes},reconnectedCount:4}));
}finally{allowIntent.resolve();releaseProgress.resolve();await browser?.close();await fixture?.close();if(path.dirname(dir)===root&&path.basename(dir).startsWith('topic-ui-'))await fs.rm(dir,{recursive:true,force:true,maxRetries:3});}
