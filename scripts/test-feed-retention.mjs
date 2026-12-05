import {access} from 'node:fs/promises';
import {chromium} from 'playwright';
import {serveFeed} from './preview-feed-retention.mjs';
import {treeMemory} from './active-search-check.mjs';
import {activityWindow} from '../src/acquisition-activity.mjs';

const fixture=await serveFeed(),cases=[];
let rejectedExternalRequests=0;
let server,browser,page;
try{
 server=await chromium.launchServer({channel:await access(chromium.executablePath()).then(()=>'chromium',()=>'msedge')});
 browser=await chromium.connect(server.wsEndpoint());
 page=await browser.newPage({reducedMotion:'no-preference'});
 await page.route('**/*',r=>{
  if(new URL(r.request().url()).origin===new URL(fixture.url).origin)return r.continue();
  rejectedExternalRequests++;return r.abort();
 });
 for(const width of [960,390]){
  await page.setViewportSize({width,height:680});await page.goto(fixture.url);
  const feed=page.getByRole('region',{name:'执行明细列表'}),first=feed.locator('li').first();
  const timed=feed.locator('li[data-key="post:xhs:qa-1"]');
  const follows=async key=>feed.evaluate((viewport,k)=>{
   const last=Array.from(viewport.querySelectorAll('li')).at(-1);
   const frame=viewport.getBoundingClientRect(),row=last.getBoundingClientRect();
   return last.dataset.key===k&&last.querySelector('.ap-row-spinner')!==null&&
    row.top>=frame.top-1&&row.bottom<=frame.bottom+1;
  },key);
  await page.waitForFunction(()=>{const feed=document.querySelector('.ap-feed');return feed.scrollHeight-feed.clientHeight-feed.scrollTop<=2;});
  const activeAtStart=await follows('post:xhs:qa-1');
  await feed.press('Home');await page.getByRole('button',{name:'回到最新'}).waitFor();
  await page.waitForFunction(()=>document.querySelector('.ap-feed').scrollTop===0);
  const anchor=()=>first.evaluate(e=>({key:e.dataset.key,y:e.getBoundingClientRect().y}));
  const snap=()=>timed.evaluate(e=>({key:e.dataset.key,y:e.getBoundingClientRect().y,
   clock:e.querySelector('.ap-row-clock')?.innerText??null,spin:e.querySelector('.ap-row-spinner')?getComputedStyle(e.querySelector('.ap-row-spinner')).animationName:null}));
  const stat=key=>page.locator('[data-stat="'+key+'"] b').innerText();
  await page.waitForFunction(()=>{const t=document.querySelector('[data-operation="读取首篇"]');return t&&t.innerText.trim()!=='0:00';});
  const initial=await snap(),readingAnchor=await anchor();
  await page.getByRole('button',{name:'完成首篇并开始下一篇'}).click();
  const ended=await snap(),oneActive=await feed.locator('.ap-row-spinner').count()===1,
   nextActive=await feed.locator('li[data-key="post:xhs:qa-2"]').locator('.ap-row-spinner').count()===1,firstCount=await stat('comments');
  await page.waitForFunction(()=>document.querySelector('[data-operation="读取下一篇"]')?.innerText.trim()!=='0:00' && !!document.querySelector('[data-operation="读取下一篇"]'));
  const endedLater=await snap();
  await page.getByRole('button',{name:'继续读取，滚过事件窗口'}).click();
  const after=await snap(),frozenCount=await feed.locator('li').count(),allStopped=await feed.locator('.ap-row-spinner').count()===0;
  const finalAnchor=await anchor();
  const posts=await stat('posts'),comments=await stat('comments');
  await page.getByRole('button',{name:/回到最新/}).click();
  const latest=await feed.evaluate(e=>{const rows=Array.from(e.querySelectorAll('li'));return {n:rows.length,unique:new Set(rows.map(r=>r.dataset.key)).size,endKey:rows.at(-1).dataset.key,gap:e.scrollHeight-e.clientHeight-e.scrollTop};});
  await page.getByRole('button',{name:'新批次'}).click();
  const reset=(await stat('comments'))==='0'&&await feed.locator('li').count()===24&&await page.getByRole('button',{name:/回到最新/}).count()===0;
  await page.getByRole('button',{name:'完成首篇并开始下一篇'}).click();
  const followsNext=await follows('post:xhs:qa-2');
  await feed.press('Home');await page.getByRole('button',{name:'回到最新'}).waitFor();
  await page.waitForFunction(()=>document.querySelector('.ap-feed').scrollTop===0);
  const paused=await anchor();
  await page.getByRole('button',{name:'识别首篇意向'}).click();
  const pausedAfter=await anchor();
  const remainsPaused=paused.key===pausedAfter.key&&paused.y===pausedAfter.y;
  await page.getByRole('button',{name:/回到最新/}).click();
  const followsIntent=await follows('post:xhs:qa-1');
  const current=feed.locator('li[data-key="post:xhs:qa-1"]');
  const intentLabel=(await current.locator('.ap-feed-data').innerText())==='识别意向中';
  const oneRow=await current.count()===1&&await feed.locator('.ap-row-spinner').count()===1&&await feed.locator('li').count()===24;
  const stillShowsPriorIssue=(await current.locator('.ap-feed-content').getAttribute('title'))?.includes('部分评论尚未加载')===true;
  cases.push({width,frozenCount,firstCount,posts,comments,ended:ended.clock,after:after.clock,latest,
   browserTreeSampleMiB:await treeMemory(server.process().pid),
   checks:{spinner:initial.spin==='ap-spin'&&oneActive&&nextActive&&allStopped,stop:ended.spin===null&&ended.clock!==null&&ended.clock===endedLater.clock,
    anchor:readingAnchor.key===finalAnchor.key&&readingAnchor.y===finalAnchor.y&&initial.key===after.key&&initial.y===ended.y&&initial.y===after.y,
    retention:after.clock!==null&&after.clock===ended.clock,counts:firstCount==='2'&&posts===String(24+activityWindow)&&comments==='3',
    bounded:frozenCount===24&&latest.n===activityWindow&&latest.unique===latest.n,
    follow:latest.gap<=1&&latest.endKey==='post:xhs:qa-'+(24+activityWindow),reset,
    activeAtStart,followsNext,remainsPaused,followsIntent,intentLabel,oneRow,stillShowsPriorIssue}});
 }
}finally{await page?.close();await browser?.close();await server?.close();await fixture.close();}
console.log(JSON.stringify({fixture:'synthetic-component',rejectedExternalRequests,cases},null,2));
if(rejectedExternalRequests||cases.some(c=>Object.values(c.checks).some(v=>!v)))process.exitCode=1;
