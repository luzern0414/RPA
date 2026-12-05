// Exercise actual topic buttons against deterministic local platform responses. One browser, one task, no video or full-page dumps.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {journeyFixture} from './journey-fixture.mjs';
import {searchURL} from '../src/policy.mjs';
import {activityWindow} from '../src/acquisition-activity.mjs';

const root=path.resolve('.cache'),dir=await fs.mkdtemp(path.join(root,'activity-ui-'));
const pending=Promise.withResolvers(),secondAccount=Promise.withResolvers();
let browser,fixture;
try {
 fixture=await journeyFixture(dir);
 const {service,store}=fixture;
 const first=store.data.acquisition.posts[0];
 first.title='在本地找创业合伙人一起开咖啡店';
 const initial=Array.from({length:15},(_,i)=>i===0?{url:first.url,title:first.title}:{url:`https://www.xiaohongshu.com/explore/${(170000000000000000000000n+BigInt(i)).toString()}`,title:`实测笔记 ${i} ｜ 寻找咖啡店创业合伙人`});
 const more=Array.from({length:activityWindow+11},(_,i)=>({url:`https://www.douyin.com/video/${8100000000000000000n+BigInt(i)}`,title:`创业合伙人招募项目第 ${i+1} 篇` }));
 const verify=service.browser.verifySearchSession.bind(service.browser);
 service.browser.verifySearchSession=async(profile,...rest)=>{
  if(profile.platform==='douyin')await secondAccount.promise;
  return verify(profile,...rest);
 };
 let fail=false;
 service.browser.searchPlatformPage=async(profile,query,_signal,_options,onActivity)=>{
  onActivity?.({stage:'submitted'});
  if(profile.platform==='douyin'){
   if(fail)throw Object.assign(new Error('普通搜索返回首页，未核实结果'),{code:'search_navigation_failed'});
   onActivity?.({stage:'candidates',count:14,matched:0});
   await pending.promise;
  }
  return {url:searchURL(profile.platform,query),posts:profile.platform==='xhs'?initial:more,comments:[],title:'本地结果页',searchAction:'enter'};
 };
 browser=await chromium.launch({channel:await fs.access(chromium.executablePath()).then(()=>'chromium',()=>'msedge')});
 const page=await browser.newPage({viewport:{width:1366,height:900},reducedMotion:'reduce'});page.setDefaultTimeout(8000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(fixture.api.uiUrl);
 for(const [name,value] of [['用户名','feed-tester'],['密码','test-activity-local'],['确认密码','test-activity-local']])await page.getByRole('textbox',{name,exact:true}).fill(value);
 await page.getByRole('button',{name:'创建并登录'}).click();
 const topic=page.locator('.journey-theme-entry').filter({hasText:'创业合伙人'});
 await topic.click();
 const getPosts=page.getByRole('button',{name:'获取帖子',exact:true});
 const feed=page.getByRole('region',{name:'执行明细列表',exact:true});
 const atBottom=el=>el.scrollHeight-el.clientHeight-el.scrollTop;
 const geometry=()=>page.evaluate(()=>{
  const feed=document.querySelector('.ap-feed'),outer=document.querySelector('.journey-page');
  const top=el=>el.getBoundingClientRect().top;
  const anchor=Array.from(feed.querySelectorAll('li')).find(el=>top(el)>=top(feed)-0.5);
  return {seq:anchor?.dataset.seq,text:anchor?.textContent,y:anchor&&top(anchor),scroll:feed.scrollTop,page:outer.scrollTop,list:top(document.querySelector('.journey-table-scroll')),overflow:feed.scrollWidth>feed.clientWidth+1||document.documentElement.scrollWidth>innerWidth};
 });
 await getPosts.click();
 await feed.locator('[data-type="verify"][data-source="douyin"]').waitFor();
 assert.equal(await page.locator('.acquisition-progress .ap-line strong').innerText(),'正在核对平台登录');
 assert.equal(await feed.locator('[data-type="ready"][data-source="xhs"]').count(),1);
 assert.equal(await page.locator('.ap-steps li').filter({hasText:'读取帖子'}).getAttribute('data-state'),'waiting');
 secondAccount.resolve();
 await feed.locator('[data-type="candidates"][data-source="douyin"]').waitFor();
 const activePlatform=feed.locator('[data-type="candidates"][data-source="douyin"]');
 assert.match(await activePlatform.innerText(),/候选 14 篇 · 相关 0 篇/);
 assert.equal(await activePlatform.count(),1);
 await feed.locator('[data-type="post"]').first().waitFor();assert.equal(await feed.locator('[data-type="post"]').count(),initial.length);
 const postStats=page.locator('.ap-counts [data-stat="posts"]');
 assert.match(await postStats.getAttribute('title'),/新增\s*14/);assert.match(await postStats.getAttribute('title'),/已在库 1/);
 assert.equal(await feed.locator('[data-key^="query:"][data-source="douyin"]').count(),1);
 for(const p of initial)assert.ok(await feed.getByText(p.title,{exact:true}).count(),p.title);
 assert.match(await feed.locator('[data-type="post"]').first().innerText(),/已在库/);
 assert.match(await feed.locator('[data-type="post"]').last().innerText(),/新增入库/);
 assert.ok(await feed.evaluate(atBottom)<=2);
 await page.reload();await topic.click();await feed.locator('[data-source="douyin"]').first().waitFor();
 await page.setViewportSize({width:390,height:844});
 await feed.evaluate(el=>{el.scrollTop=65;});
 const resume=page.getByRole('button',{name:/回到最新/});await resume.waitFor();
 const before=await geometry();
 pending.resolve();await page.locator('.acquisition-progress[data-status="completed"]').waitFor();
 const after=await geometry();assert.deepEqual(after,before);assert.ok(!after.overflow);
 assert.match(await resume.innerText(),/\+\d+/);
 await resume.click();await feed.locator('[data-type="finish"]').waitFor();
 assert.ok(await feed.evaluate(atBottom)<=2);const keptRows=await feed.locator('li').count();assert.ok(keptRows<=activityWindow&&keptRows>=activityWindow-4);assert.equal(new Set(await feed.locator('li').evaluateAll(rs=>rs.map(r=>r.dataset.key))).size,keptRows);
 const record=store.data.acquisition.history[0];assert.equal(record.posts,initial.length+more.length);assert.equal(record.added,record.posts-1);
 assert.match(await postStats.getAttribute('title'),new RegExp('新增\\s*'+record.added));assert.match(await postStats.getAttribute('title'),/已在库 1/);
 assert.ok(await feed.getByText(more.at(-1).title,{exact:true}).count());
 await page.reload();await topic.click();await feed.locator('[data-type="finish"]').waitFor();
 fail=true;await getPosts.click();await feed.locator('[data-type="issue"]').waitFor();assert.match(await feed.locator('[data-type="issue"]').innerText(),/普通搜索返回首页/);
 assert.ok(!(await feed.locator('[data-type="result"][data-source="douyin"]').count()));
 assert.equal(await page.locator('[data-stat="comments"] b').innerText(),'—');
 await page.getByRole('button',{name:'用抖音原帖链接获取',exact:true}).click();
 assert.ok(await page.getByRole('textbox',{name:'官方原帖链接',exact:true}).evaluate(el=>el===document.activeElement));
 await page.locator('.acquisition-progress[data-status="partial"]').waitFor();
 await page.getByRole('button',{name:'收起',exact:true}).click();await page.reload();await topic.click();assert.equal(await feed.count(),0);
 assert.deepEqual(errors,[]);
 const report={posts:record.posts,newPosts:record.added,keptRows,anchorShift:after.y-before.y,listShift:after.list-before.list,outerScrollShift:after.page-before.page,overflow:after.overflow,refresh:true,failedPlatform:true};
 console.log(JSON.stringify(report));await fs.writeFile(path.join(root,'dealer-activity-ui.json'),JSON.stringify(report));
} finally {
 secondAccount.resolve();pending.resolve();await browser?.close();await fixture?.close();
 if(path.dirname(dir)===root&&path.basename(dir).startsWith('activity-ui-'))await fs.rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});
}
