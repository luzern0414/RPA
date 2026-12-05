import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {journeyFixture} from './journey-fixture.mjs';
import {searchURL} from '../src/policy.mjs';

const dir=await fs.mkdtemp(path.resolve('.cache/collection-progress-'));
const fixture=await journeyFixture(dir),service=fixture.service;
const queued=Promise.withResolvers(),search=Promise.withResolvers(),pageRead=Promise.withResolvers();
const verification=Promise.withResolvers();
const manual=Promise.withResolvers(),enteredManual=Promise.withResolvers();
const secondPlatform=Promise.withResolvers(),overlapRead=Promise.withResolvers();
const prefix='一二三四五六七八九十甲乙丙丁戊己庚辛壬👨‍👩‍👧‍👦';
const full=prefix+'不应在列表显示的后半段 · 寻找创业合伙人';
const ids=['cab000000000000000000001','cab000000000000000000002'];
const posts=ids.map((id,i)=>({title:full+i,description:'准备开咖啡店，两位创业者想找一位合伙人分担经营。',url:'https://www.xiaohongshu.com/explore/'+id}));
let activeUrl=posts[0].url,mode='automatic',browser,page;
const pageErrors=[],checks=[];
const mark=name=>{checks.push(name);console.log('PASS '+name);};
const snapshot=url=>{
 const post=fixture.store.data.acquisition.posts.find(p=>p.url===url);
 const comments=post?[{id:'new-'+post.id,author:'进度样例读者',author_id:'progress-reader',text:'请问这个门店预约系统怎么收费？'}]:[];
 return {url,title:full,text:'本地平台样例',posts:[],comments,capturedAt:new Date().toISOString(),gate:mode==='gate'?'login_required':null};
};
service.browser.open=async(_,url)=>{activeUrl=url;return snapshot(url);};
service.browser.comments=service.browser.read=async()=>snapshot(activeUrl);
service.browser.searchPlatformPage=async(profile,query)=>{await search.promise;return {...snapshot(searchURL(profile.platform,query)),posts:[...posts,
 {url:'https://www.xiaohongshu.com/explore/cab000000000000000000099',title:'花园修剪日记'}]};};
service.browser.collectionControls=async()=>({end:true});
// Hold the real "read again" interval, whether advancing or confirming a visible end.
service.browser.collectionPause=async()=>{
 if(mode==='manual'){enteredManual.resolve();await manual.promise;}
 else if(mode==='overlap')await overlapRead.promise;
 else if(activeUrl===posts[0].url)await pageRead.promise;
};
service.browser.scroll=async()=>{await service.browser.collectionPause();return snapshot(activeUrl);};
service.browser.verifySearchSession=async profile=>{
  await verification.promise;
  return {status:profile.platform==='douyin'?'logged_out':'ready'};
};
service.collector={
  status:()=>({available:true}),
  search:async()=>assert.fail('小红书搜索不应请求后台采集器'),
  collect:async()=>assert.fail('小红书评论应从普通网页读取')
};
try{
  const installed=await fs.access(chromium.executablePath()).then(()=>true,()=>false);
  browser=await chromium.launch({channel:installed?'chromium':'msedge'});
  page=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'});
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>pageErrors.push(e.message));
  await page.goto(fixture.api.uiUrl);
  await page.getByRole('textbox',{name:'用户名',exact:true}).fill('progress-user');
  await page.getByRole('textbox',{name:'密码',exact:true}).fill('local-progress-fixture');
  await page.getByRole('textbox',{name:'确认密码',exact:true}).fill('local-progress-fixture');
  await page.getByRole('button',{name:'创建并登录'}).click();
  await page.getByRole('heading',{name:'获客主题',exact:true}).waitFor();
  const theme=page.locator('.journey-theme-entry').filter({hasText:'创业合伙人'});
  await theme.click();
  assert.equal(await page.locator('.journey-tabs button').last().innerText(),'获取记录 5');
  await page.getByRole('button',{name:'更新评论',exact:true}).waitFor();
  assert.match(await page.locator('.topic-collection-toolbar .el-select').innerText(),/小红书 \+ 抖音/);
  mark('默认搜索小红书和抖音，获取评论有独立入口，获取记录位于末位');
  const panel=page.getByRole('region',{name:'本次获取进度'});
  const stage=(label,state)=>panel.locator('.ap-steps li[data-state="'+state+'"]').filter({hasText:label});
  const steps=['获取账号状态','读取帖子','读取评论','识别意向'];
  async function assertStageNames(){
    const names=await panel.locator('.ap-steps li>span:last-child').evaluateAll(items=>items.map(item=>item.firstChild.textContent));
    assert.deepEqual(names,steps);
  }
  const platformState=(platform)=>panel.locator('.ap-feed li[data-source="'+platform+'"],.ap-actions[data-platform="'+platform+'"]');
  const hold=service.queue.run('fixture-xhs','fixture_hold',()=>queued.promise);
  await page.getByRole('button',{name:'获取帖子',exact:true}).click();
  await page.emulateMedia({reducedMotion:'no-preference'});
  const busy=panel.locator('.ap-busy');
  await busy.waitFor({timeout:2000});
  const rotation=()=>busy.evaluate(n=>getComputedStyle(n).transform);
  const startAngle=await rotation();
  await page.waitForFunction(angle=>getComputedStyle(document.querySelector('.ap-busy')).transform!==angle,startAngle,{timeout:1300});
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await busy.evaluate(n=>getComputedStyle(n).animationName),'none');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await panel.locator('.ap-line [role="status"]').filter({hasText:'等待开始'}).waitFor();
  await stage('读取帖子','waiting').waitFor();
  await panel.locator('.ap-row-clock[data-active="true"]').getByText(/0:0[1-9]/).waitFor();
  mark('点击立即显示排队，等待计时持续更新');
  queued.resolve();await hold;
  await assertStageNames();
  await stage('获取账号状态','working').waitFor();
  assert.equal(await platformState('douyin').count(),0);
  const clock=(label,active)=>panel.locator('.ap-row-clock[data-operation="'+label+'"][data-active="'+active+'"]');
  const checking=clock('核验账号',true).first();
  await checking.getByText(/0:0[1-9]/).waitFor();
  const ring=checking.locator('.ap-row-spinner');
  const angle=await ring.evaluate(n=>getComputedStyle(n).transform);
  await page.waitForFunction(v=>getComputedStyle(document.querySelector('.ap-row-spinner')).transform!==v,angle);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await ring.evaluate(n=>getComputedStyle(n).animationName),'none');
  await page.emulateMedia({reducedMotion:'no-preference'});
  verification.resolve();
  await panel.locator('.ap-line [role=status]').filter({hasText:'正在搜索帖子'}).waitFor();
  await stage('读取帖子','working').waitFor();
  const queryClock=clock('搜索帖子',true).first();
  await queryClock.getByText('0:00',{exact:true}).waitFor();
  const oldClock=panel.locator('li[data-source="xhs"] .ap-row-clock[data-operation="核验账号"][data-active="false"]').first();
  const oldValue=await oldClock.innerText();
  await queryClock.getByText(/0:0[1-9]/).waitFor();
  assert.match(await queryClock.innerText(),/0:0[1-9]/);
  assert.equal(await oldClock.innerText(),oldValue);
  if(process.argv.includes('--row-preview')){
    const version=JSON.parse(await fs.readFile('package.json','utf8')).version;
    await panel.locator('.ap-activity').screenshot({path:path.resolve('.cache','dealer-'+version+'-row-timers.png'),animations:'allow'});
  }
  if(process.argv.includes('--motion-preview')){
    const box=await panel.locator('.ap-line strong').boundingBox(),version=JSON.parse(await fs.readFile('package.json','utf8')).version;
    const clip={x:Math.floor(box.x),y:Math.floor(box.y),width:Math.min(200,Math.floor(box.width)),height:Math.ceil(box.height)};
    const frames=[],times=[];
    for(let i=0;i<10;i++){
      times.push(performance.now());
      const file=path.join(dir,'motion-'+i+'.png');await page.screenshot({path:file,clip,animations:'allow'});frames.push(file);
      await new Promise(resolve=>setTimeout(resolve,45));
    }
    const delays=times.map((n,i)=>Math.round((times[i+1]??performance.now())-n));
    execFileSync('python',['-c','import sys,json;from PIL import Image;f=[Image.open(p).convert("RGB") for p in sys.argv[3:]];f[0].save(sys.argv[1],save_all=True,append_images=f[1:],loop=0,duration=json.loads(sys.argv[2]))',path.resolve('.cache','dealer-'+version+'-loading.gif'),JSON.stringify(delays),...frames],{windowsHide:true});
  }
  assert.ok(await panel.getByRole('button',{name:'停止获取'}).isEnabled());
  search.resolve();
  await panel.locator('.ap-line [role=status]').filter({hasText:'获取完成'}).waitFor();
  assert.equal(await busy.count(),0);
  assert.equal(await panel.locator('.ap-row-spinner').count(),0);
  assert.match(await clock('搜索帖子',false).innerText(),/0:0[1-9]/);
  mark('账号核验切换到搜索时保留终值，新任务从零计时，结束与减少动态效果时均无旋转');
  await platformState('douyin').getByText('未登录',{exact:true}).waitFor();
  await panel.locator('.ap-counts').getByText('帖子 2',{exact:true}).waitFor();
  await panel.getByText('评论 —',{exact:true}).waitFor();
  await stage('读取帖子','done').waitFor();
  await stage('读取评论','inactive').waitFor();
  assert.equal(await stage('回复评论','inactive').count(),0);
  await page.getByRole('button',{name:'更新评论',exact:true}).click();
  await panel.locator('.ap-line [role=status]').filter({hasText:'正在获取评论'}).waitFor();
  await assertStageNames();
  await stage('读取帖子','done').waitFor();
  assert.equal(await stage('回复评论','inactive').count(),0);
  await panel.locator('.ap-counts').getByText(/^评论 [1-9]\d*$/).waitFor();
  const workId=fixture.store.data.acquisition.jobs[0].progress.postId;
  assert.equal(await panel.locator('[data-key="post:'+workId+'"]').count(),1);
  const readingClock=panel.locator('[data-key="post:'+workId+'"] .ap-row-clock[data-operation="获取评论"][data-active="true"]');
  await readingClock.waitFor();
  const tally=fixture.store.data.acquisition.jobs[0].progress;
  assert.equal(await panel.locator('[data-stat="intent"] b').innerText(),'—');
  assert.equal(await panel.locator('[data-stat="intent"]').getAttribute('title'),'读完评论后识别意向');
  assert.match(await panel.locator('[data-stat="comments"]').getAttribute('title'),new RegExp('新增\\s*'+tally.commentsAdded));
  assert.match(await panel.locator('[data-stat="comments"]').getAttribute('title'),new RegExp('已在库 '+(tally.commentsRead-tally.commentsAdded)));
  if(process.argv.includes('--preview')){
    const {version}=JSON.parse(await fs.readFile(new URL('../package.json',import.meta.url),'utf8'));
    await panel.screenshot({path:path.resolve('.cache','dealer-'+version+'-progress-preview.png'),animations:'disabled'});
  }
  await page.screenshot({path:path.join(dir,'running.png')});
  await page.reload();
  await theme.locator('.theme-entry-current.active').waitFor();
  assert.equal(await panel.count(),0);
  await theme.click();
  await panel.locator('.ap-line [role=status]').filter({hasText:'正在获取评论'}).waitFor();
  await readingClock.waitFor();
  pageRead.resolve();await panel.getByRole('button',{name:'收起',exact:true}).waitFor();
  const tracking=fixture.store.data.acquisition.history[0];assert.ok(tracking.comments>=2);
  assert.equal(Number(await panel.locator('[data-stat="intent"] b').innerText()),tracking.intentCustomers);
  assert.ok(tracking.intentCustomers>0);
  mark('帖子与评论独立获取，刷新保持进度，读取后自动识别并回读批次');
  await page.getByRole('textbox',{name:'筛选帖子'}).fill('不应在列表显示的后半段');
  assert.deepEqual(await page.locator('.journey-post-title').allTextContents(),[prefix,prefix]);
  const target=fixture.store.data.acquisition.posts.find(p=>p.url===posts[0].url);
  assert.equal(target.title,full+'0');
  await page.locator('.journey-tabs').getByRole('button',{name:/^意向客户 \d+$/}).click();
  await page.getByText('进度样例读者',{exact:true}).first().waitFor();
  assert.ok((await page.locator('.acquisition-page table tbody').allTextContents()).every(text=>!text.includes('不应在列表显示的后半段')));
  mark('20 个可见字符完整保留组合表情，可按原文搜索并在意向客户表回读');
  await page.locator('.journey-tabs button').filter({hasText:'帖子'}).first().click();
  await page.locator('[data-comments-for="'+target.id+'"]').click();
  await panel.getByRole('button',{name:'收起'}).click();
  mode='manual';
  await page.getByRole('button',{name:'继续获取评论',exact:true}).click();
  await Promise.race([enteredManual.promise,new Promise((_,reject)=>{setTimeout(()=>reject(new Error('单帖读取未启动')),10000).unref();})]);
  await panel.getByRole('button',{name:'停止获取'}).click();
  await panel.locator('.ap-line [role=status]').filter({hasText:'正在停止，等待当前读取结束'}).waitFor();
  manual.resolve();
  await panel.locator('.ap-line [role=status]').filter({hasText:'获取已停止'}).waitFor();
  mark('单帖继续读取和停止均有反馈，真实退出后显示已停止');
  mode='gate';await page.getByRole('button',{name:'继续获取评论',exact:true}).click();
  await panel.locator('.ap-line [role=status]').filter({hasText:'获取被阻止'}).waitFor();
  await stage('获取账号状态','issue').waitFor();
  await stage('读取评论','skipped').waitFor();
  await panel.locator('.ap-feed [data-issue="true"]').filter({hasText:/登录这个平台/}).waitFor();
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
  await page.screenshot({path:path.join(dir,'gate-mobile.png')});
  mark('平台拦截显示真实原因，窄屏无整页横溢或渲染异常');
  await page.getByRole('button',{name:'返回帖子',exact:true}).click();
  const navBoxes=await page.locator('.journey-tabs button').evaluateAll(items=>items.map(el=>el.getBoundingClientRect().y));
  assert.ok(navBoxes.every(y=>y===navBoxes[0]));
  assert.ok(await page.locator('.journey-tabs').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  const controls=page.locator('.journey-topic-header').getByRole('button');
  for(const button of await controls.all()){
    const box=await button.boundingBox();
    assert.ok(box.x>=0&&box.x+box.width<=390);
  }
  service.browser.verifySearchSession=async profile=>({status:profile.platform==='douyin'?'logged_out':'unverified'});
  let searchReads=0;
  service.browser.searchPlatformPage=async()=>{searchReads++;throw new Error('平台搜索页未就绪，请稍后重试。');};
  await page.getByRole('button',{name:'获取帖子',exact:true}).click();
  await panel.locator('.ap-line [role=status]').filter({hasText:'本次搜索已跳过'}).waitFor();
  await platformState('xhs').getByText('未能核实登录',{exact:true}).waitFor();
  assert.equal(await platformState('xhs').getByRole('link',{name:'打开小红书',exact:true}).getAttribute('href'),'https://www.xiaohongshu.com/explore');
  assert.equal(await platformState('douyin').getByRole('link',{name:'打开抖音',exact:true}).getAttribute('href'),'https://www.douyin.com/');
  await stage('读取帖子','skipped').waitFor();
  assert.equal(searchReads,0);
  mark('双方都无法核实登录时跳过后续步骤，未发起任何平台搜索');
  service.browser.verifySearchSession=async profile=>({status:profile.platform==='douyin'?'logged_out':'ready'});
  await page.getByRole('button',{name:'获取帖子',exact:true}).click();
  await panel.locator('.ap-line [role=status]').filter({hasText:'获取失败'}).waitFor();
  await stage('读取帖子','issue').waitFor();
  await stage('读取评论','inactive').waitFor();
  await platformState('xhs').getByText(/搜索页未就绪/).waitFor();
  const retrySite=platformState('xhs').getByRole('link',{name:'打开小红书',exact:true});
  assert.equal(await retrySite.getAttribute('href',{timeout:2500}),'https://www.xiaohongshu.com/explore');
  await panel.getByRole('button',{name:'用小红书原帖链接获取',exact:true}).click({timeout:2500});
  const original=page.getByRole('textbox',{name:'官方原帖链接',exact:true});
  await original.waitFor();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='官方原帖链接');
  assert.ok(await page.getByRole('button',{name:'读取原帖和评论',exact:true}).isDisabled());
  await page.getByRole('dialog',{name:'从原帖链接获取',exact:true}).getByRole('button',{name:'关闭',exact:true}).last().click();
  assert.equal(searchReads,1);
  await platformState('douyin').getByText('未登录',{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
  await page.screenshot({path:path.join(dir,'search-mobile.png')});
  mark('单个平台搜索页未就绪时显示原因和官方入口，保留另一平台跳过状态和已保存帖子');
  await page.locator('.journey-tabs').getByRole('button',{name:/^获取记录/}).click();
  const trial=page.locator('.journey-trials li').filter({hasText:'获取失败'}).first();
  await trial.waitFor();
  assert.doesNotMatch(await trial.innerText(),/候选\s*0\s*篇/);
  await page.locator('.journey-tabs').getByRole('button',{name:/^帖子/}).click();
  mark('复盘展示每次查询耗时，未就绪的查询保留未知指标');
  await page.setViewportSize({width:1024,height:768});
  service.browser.verifySearchSession=async()=>({status:'ready'});
  service.browser.searchPlatformPage=async(profile,query)=>{
    const url=searchURL(profile.platform,query);
    if(profile.platform==='douyin'){await secondPlatform.promise;return {url,posts:[],comments:[]};}
    return {url,posts:posts.slice(0,1),comments:[]};
  };
  await page.getByRole('button',{name:'获取帖子',exact:true}).click();
  await platformState('douyin').locator('.ap-row-clock[data-active="true"]').waitFor();
  await platformState('xhs').filter({has:page.locator('.ap-feed-data')}).filter({hasText:/候选/}).first().waitFor();
  secondPlatform.resolve();await panel.getByRole('button',{name:'收起',exact:true}).waitFor();
  await platformState('douyin').filter({hasText:/候选 0 篇/}).waitFor();
  assert.equal(await panel.locator('.ap-steps li[data-state="done"]').count(),2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
  mark('双平台逐个读取，前一平台完成后另一平台搜索');
  // The creator and browser share the standalone page reader with no server-side event list.
  await page.evaluate(()=>{
    const host=document.createElement('div');host.id='page-reader-check';document.body.append(host);
    const reader=window.usePageCommentProgress(),wait=Promise.withResolvers();
    const mount=Vue.createApp({setup:()=>({job:reader.current}),components:{AcquisitionProgress:window.AcquisitionProgress},template:'<acquisition-progress v-if="job" :job="job"/>'});
    mount.mount(host);window.finishPageCheck=wait.resolve;reader.read(()=>wait.promise);
    window.clearPageCheck=()=>{mount.unmount();host.remove();};
  });
  const one=page.locator('#page-reader-check');
  assert.equal(await one.locator('[data-stat="comments"] b').innerText(),'—');
  assert.equal(await one.locator('.ap-feed li').count(),1);
  assert.equal(await one.locator('.ap-row-clock[data-active="true"]').count(),1);
  await page.evaluate(()=>window.finishPageCheck({comments:[]}));
  await one.locator('[data-status="completed"]').waitFor();
  assert.equal(await one.locator('[data-stat="comments"] b').innerText(),'0');
  assert.equal(await one.locator('.ap-row-clock[data-active="true"]').count(),0);
  assert.equal(await one.locator('.ap-feed li').count(),1);
  assert.equal(await one.locator('[data-stat="intent"] b').innerText(),'—');
  await page.evaluate(()=>window.clearPageCheck());
  mark('单页读取在返回前显示未知，实际空结果显示零，终态计时停止');
  assert.deepEqual(pageErrors,[]);
}catch(error){
  if(page)console.error((await page.locator('body').innerText().catch(()=>'' )).slice(-900));
  console.error(error);await page?.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});process.exitCode=1;
}finally{
  queued.resolve();verification.resolve();search.resolve();pageRead.resolve();manual.resolve();secondPlatform.resolve();overlapRead.resolve();
  await browser?.close();await fixture.close();
  await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({checks,pageErrors,ok:!process.exitCode},null,2));
  if(path.dirname(dir)===path.resolve('.cache')&&path.basename(dir).startsWith('collection-progress-'))await fs.rm(dir,{recursive:true,force:true,maxRetries:4});
}
