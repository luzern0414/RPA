import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {journeyFixture} from './journey-fixture.mjs';
import {recordActivity} from '../src/acquisition-activity.mjs';

// Exercise the shipped workbench through its HTTP/SSE UI. Only search responses are local samples.
const root=path.resolve('.cache');
const report={cases:[]};
const installed=await fs.access(chromium.executablePath()).then(()=>true,()=>false);
const browser=await chromium.launch({channel:installed?'chromium':'msedge'});
try {
 for (const width of [1440,960,714,418,390,320]) {
  if(process.argv.some(v=>v.startsWith('--width='))&&!process.argv.includes('--width='+width))continue;
  const dir=await fs.mkdtemp(path.join(root,'layout-search-'));
  const fixture=await journeyFixture(dir);
  const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
  const page=await context.newPage();
  const entered=Promise.withResolvers(), release=Promise.withResolvers();
  const {store,service}=fixture, data=store.data.acquisition;
  const originalExecute=service.execute.bind(service);
  let job, versions=0;
  const postTemplate=data.posts[0];
  Object.assign(postTemplate.comments[0],{
   author:'国内首批研究预约流程并提供运营服务的团队'.repeat(3),
   publicAccount:'a_long_official_account_for_layout_verification'
  });
  function addPost(i){data.posts.unshift({...postTemplate,id:'layout-'+i,createdAt:new Date(1796256000000+i*1000).toISOString(),title:'串行搜索样本 '+i,comments:[]});}
  for(let i=1;i<=26;i++)addPost(i);
  service.execute=async (name,args)=>{
   if(name!=='campaign_search')return originalExecute(name,args);
   assert.equal(args.scope,'account');
   job={id:'layout-job',requestId:args.requestId,kind:'search',campaignId:'coffee',status:'running',startedAt:new Date().toISOString(),
    progress:{phase:'verify',collectRequested:true,postsFound:0,postsAdded:0,commentsRead:0,commentsAdded:0,queriesTotal:0,queriesDone:0},
    platforms:[{profileId:'fixture-xhs',platform:'xhs',session:'checking',status:'running'}]};
   data.jobs.unshift(job);service.changed();entered.resolve();await release.promise;
   return {status:job.status,platforms:job.platforms,batchId:job.id};
  };
  const read=()=>page.evaluate(()=>{
   const rect=selector=>document.querySelector(selector).getBoundingClientRect();
   const list=document.querySelector('.journey-table-scroll');
   const glyph=(parent,text)=>{
    const node=[...parent.querySelectorAll('span, strong')].find(el=>el.firstChild?.nodeType===3 && el.firstChild.data.startsWith(text));
    if(!node) return null;
    const r=new Range();r.setStart(node.firstChild,0);r.setEnd(node.firstChild,Math.min(text.length,node.firstChild.length));
    const box=r.getBoundingClientRect();return [box.x,box.y];
   };
   const region=document.querySelector('.acquisition-progress');
   const steps=[...region.querySelectorAll('.ap-steps li')],listBox=rect('.ap-steps');
   const stageOverflow=steps.some(step=>{
    const slot=step.getBoundingClientRect(),label=step.lastElementChild.getBoundingClientRect();
    return label.right>Math.min(slot.right,listBox.right)+1||label.bottom>listBox.bottom+1;
   });
   return {glyphs:{posts:glyph(region.querySelector('.ap-counts'),'帖子 '),comments:glyph(region.querySelector('.ap-counts'),'评论 '),
    verify:glyph(region.querySelector('.ap-steps'),'获取账号状态'),search:glyph(region.querySelector('.ap-steps'),'读取帖子'),
    read:glyph(region.querySelector('.ap-steps'),'读取评论'),intent:glyph(region.querySelector('.ap-steps'),'识别意向'),
    intentCount:glyph(region.querySelector('.ap-counts'),'意向 ')},
    panel:rect('.acquisition-progress').height, heading:rect('.ap-line strong').top,
    list:rect('.journey-table-scroll').top, first:list?.querySelector('[data-post-id]')?.dataset.postId,
    scroll:list?.scrollTop??0, outer:document.querySelector('#workspace-main').scrollTop,
    selected:document.querySelector('.journey-pagination .is-active')?.textContent?.trim(),
    rows:[...(list?.querySelectorAll('[data-post-id]')||[])].map(el=>el.dataset.postId),
    overflow:stageOverflow||document.documentElement.scrollWidth>innerWidth+1};
  });
  try {
   await page.goto(fixture.api.uiUrl);
   for (const [label,value] of [['用户名','layout-tester'],['密码','layout-local-only'],['确认密码','layout-local-only']]) await page.getByRole('textbox',{name:label,exact:true}).fill(value);
   await page.getByRole('button',{name:'创建并登录'}).click();
   const themes=page.getByRole('list',{name:'获客主题列表'});
   const coffee=themes.getByRole('button',{name:'创业合伙人',exact:true});
   const salon=themes.getByRole('button',{name:'美容院预约管理',exact:true});
   const getPosts=page.getByRole('button',{name:'获取帖子',exact:true});
   const back=page.getByRole('button',{name:'全部主题',exact:true});
   await coffee.waitFor();
   assert.equal(await getPosts.count(),0);
   assert.match(await coffee.innerText(),/\d+ 篇帖子\s+\d+ 条评论/u);
   const intentOn=card=>card.locator('.theme-entry-intent');
   await coffee.getByText('意向客户 0',{exact:true}).waitFor({timeout:3000});
   assert.equal(await intentOn(coffee).count(),1,'每张卡片应只显示一个意向客户指标');
   const original=postTemplate.comments[0],anotherPost=data.posts.find(p=>p!==postTemplate&&p.platform===postTemplate.platform&&p.campaignIds.includes('coffee')&&!p.id.startsWith('layout-'));
   const secondNeed={...original,id:'layout-second-need',author:'同一账号的新昵称',text:'可以一起了解系统的费用吗？'};
   anotherPost.comments.push(secondNeed);
   for(const [post,comment] of [[postTemplate,original],[anotherPost,secondNeed]]){
    data.leads.push({id:'layout-lead-'+comment.id,postId:post.id,platform:post.platform,commentId:comment.id,comment:comment.text,
     authorId:comment.author_id,sourceURL:post.url,campaignIds:['coffee'],intent:'需要了解'});
   }
   service.changed();
   await coffee.getByText('意向客户 1',{exact:true}).waitFor();
   assert.equal(await intentOn(salon).innerText(),'意向客户 0');
   const cards=await themes.evaluate(list=>{
    const entries=[...list.querySelectorAll('.journey-theme-entry')];
    const rects=entries.map(entry=>entry.getBoundingClientRect());
    const columns=rects.filter(rect=>Math.abs(rect.top-rects[0].top)<=1).length;
    const separateContent=entries.every(entry=>entry.querySelector('.theme-entry-info').getBoundingClientRect().top>
     entry.querySelector('.theme-entry-name').getBoundingClientRect().bottom);
    const background=getComputedStyle(entries[0]).backgroundColor;
    const intentStyle=entries.every(entry=>{
     const metric=getComputedStyle(entry.querySelector('.theme-entry-intent'));
     return metric.fontSize===getComputedStyle(entry.querySelector('.theme-entry-info')).fontSize&&
      metric.backgroundColor!=='rgba(0, 0, 0, 0)'&&metric.backgroundColor!==background;
    });
    const maxHeight=Math.round(Math.max(...rects.map(rect=>rect.height)));
    const metricsFit=entries.every((entry,i)=>[...entry.querySelectorAll('.theme-entry-count')].every(metric=>{
     const rect=metric.getBoundingClientRect();
     return rect.left>=rects[i].left&&rect.right<=rects[i].right&&rect.top>=rects[i].top&&rect.bottom<=rects[i].bottom;
    }));
    return {columns,separateContent,background,maxHeight,metricsFit,intentStyle};
   });
   if(width>=960)assert.equal(cards.columns,2,'宽屏应并排显示独立主题卡片');
   if(width<=418)assert.equal(cards.columns,1,'窄屏应改为单列主题卡片');
   assert.ok(cards.separateContent,'主题卡片的名称和数据应在不同区域');
   assert.ok(cards.metricsFit,'卡片的帖子、评论和意向数须完整显示');
   assert.ok(cards.intentStyle,'意向客户指标用独立底色及相同字号');
   assert.notEqual(cards.background,'rgb(255, 255, 255)','主题卡片应使用浅色背景');
   assert.ok(cards.maxHeight<=104,`主题卡片留白过多：${cards.maxHeight}px`);
   await coffee.press('Enter');
   await page.getByRole('heading',{name:'创业合伙人',exact:true}).waitFor();
   await page.locator('.journey-tabs').getByRole('button',{name:'意向客户 1',exact:true}).waitFor();
   assert.equal(job,undefined,'进入主题不应自动检索');
   const topicRows=await page.evaluate(()=>{
    const header=document.querySelector('.journey-topic-header'), toolbar=document.querySelector('.topic-collection-toolbar');
    const actions=[...toolbar.children].map(control=>control.getBoundingClientRect());
    const first=header.getBoundingClientRect();
    return actions.length===3&&actions.every(rect=>rect.top>=first.bottom&&Math.abs(rect.top-actions[0].top)<3&&rect.left>=0&&rect.right<=innerWidth);
   });
   assert.ok(topicRows,'详情第二行的账号、获取和更新按钮应同排且在窗口内');
   assert.equal(await page.getByRole('button',{name:'分析意向',exact:true}).count(),0);
   await page.locator('.topic-collection-toolbar .el-select').click();
   await page.getByRole('option',{name:/仅小红书/}).click();
   await page.locator('.journey-pagination .btn-next').click();
   const oldRows=await page.locator('.journey-table-scroll [data-post-id]').evaluateAll(els=>els.map(el=>el.dataset.postId));
   await getPosts.click();await entered.promise;
   const panel=page.getByRole('region',{name:'本次获取进度'});
   await panel.locator('.ap-steps [data-state="working"]').waitFor();
   await page.evaluate(()=>{const list=document.querySelector('.journey-table-scroll');list.scrollTop=37;list.focus({preventScroll:true});});
   const frames=[await read()];
   async function tick(phase,props,row){
    Object.assign(job.progress,props,{phase});Object.assign(job.platforms[0],row);
    service.changed();
    await page.waitForFunction(([phase,count])=>document.querySelector('.acquisition-progress')?.dataset.phase===phase&&document.querySelector('.ap-counts')?.innerText.includes('帖子 '+count),[phase,job.progress.postsFound]);
    frames.push(await read());versions++;
   }
   await tick('search',{postsFound:0,queriesTotal:10},{session:'ready',searchStarted:true,queryStartedAt:new Date().toISOString(),query:'预约'});
   for(let i=0;i<3;i++)addPost(100+i);
   await tick('search',{postsFound:3,postsAdded:2,firstPostAt:new Date().toISOString()},{query:'一组用于检测搜索进度长短变化与自然换行的关键词'.repeat(3),posts:3});
   const at=new Date().toISOString(),subject='咖啡店选址时，怎么判断早高峰客流？';
   const activity=[
    {type:'task',subject:'读取评论',detail:'咖啡店选址'},
    {type:'post',postId:'example:1',platform:'xhs',subject,detail:'已在库'},
    {type:'open',postId:'example:1',platform:'xhs',subject,detail:'正在核对原帖'},
    {type:'source',postId:'example:1',platform:'xhs',subject,method:'网页读取',rounds:6,seconds:12},
    {type:'read',postId:'example:1',platform:'xhs',subject,detail:'本轮读到 17 条 · 新增 8 条',brief:'评论 17 条（新增 8）'}
   ].map((r,i)=>({...r,seq:i+1,at}));
   const activityState={activity,activityTotal:activity.length};
   const longTitle='酒店客房保洁工作记录，核对设施和交接事项。'.repeat(33)+'完整标题末尾';
   const longDetail='https://example.test/'+('DetailedResult'.repeat(36))+' 完整说明末尾';
   recordActivity(activityState,'post',{post:{id:'example:full',title:longTitle},detail:'新增入库'});
   recordActivity(activityState,'issue',{subject:'读帖结果',detail:longDetail});
   const legacyTitle='旧批次保存的完整作品标题'.repeat(26)+'旧标题末尾';
   data.posts.find(p=>p.id==='layout-1').title=legacyTitle;
   recordActivity(activityState,'post',{post:{id:'layout-1',title:legacyTitle},subject:legacyTitle.slice(0,191)+'…',detail:'已在库'});
   await tick('comments',{queriesDone:10,postsTotal:3,postsDone:1,rounds:6,commentsRead:17,commentsAdded:8,intentMode:'model',intentChecked:12,commentTypesChecked:12,intentCustomers:1,...activityState},{searchFinished:true,reading:{title:subject}});
   assert.equal(await panel.locator('[data-key="post:example:1"]').count(),1);
   assert.equal(await panel.locator(':scope > *').count(),3);
   assert.equal(await panel.locator('progress,.ap-platforms,.ap-extras').count(),0);
   assert.ok(frames.every(f=>f.panel<=224),'进度区高度超标');
   assert.equal(await panel.locator('.ap-steps li').count(),4);
   const fonts=await panel.evaluate(el=>[...new Set([...el.querySelectorAll('*')].filter(n=>n.getClientRects().length&&!n.closest('.sr-only,.ap-marker')&&[...n.childNodes].some(c=>c.nodeType===3&&c.textContent.trim())).map(n=>getComputedStyle(n).fontSize))]);
   assert.deepEqual(fonts,['16px'],'采集面板可见文字字号 '+width);
   assert.equal(await panel.locator('.ap-feed time').count(),0);
   assert.doesNotMatch(await panel.locator('.ap-feed').innerText(),/第 6 轮|12 秒|已到末条|跟随最新/);
   for(const [locator,value] of [[panel.locator('[data-key="post:example:full"] .ap-feed-subject'),longTitle],
    [panel.locator('.ap-feed-data').filter({hasText:'完整说明末尾'}),longDetail],
    [panel.locator('[data-key="post:layout-1"] .ap-feed-subject'),legacyTitle]]){
    assert.equal(await locator.textContent(),value);
    assert.ok(await locator.evaluate(element=>{
     const range=new Range();range.selectNodeContents(element);
     const box=element.getBoundingClientRect(),feed=element.closest('.ap-feed');
     const lines=[...range.getClientRects()];
     return lines.length>1&&feed.scrollHeight>feed.clientHeight&&lines.every(line=>line.left>=box.left-1&&line.right<=box.right+1&&line.bottom<=box.bottom+1);
    }),'实时动态正文跨行，全部文本在滚动区域内');
   }
   if(process.argv.includes('--preview')&&[390,960].includes(width)){
    const version=JSON.parse(await fs.readFile('package.json','utf8')).version;
    await panel.screenshot({path:path.join(root,'dealer-'+version+'-results-'+width+'.png')});
   }
   await tick('intent',{postsFound:3,intentChecked:12},{reading:null,status:'completed'});
   job.status='completed';job.finishedAt=new Date().toISOString();service.changed();release.resolve();
   await panel.locator('.ap-line [role="status"]').filter({hasText:'获取完成'}).waitFor();await page.getByRole('button',{name:'获取帖子',exact:true}).waitFor();
   await page.waitForFunction(()=>!document.querySelector('.topic-collection-toolbar button.el-button--primary')?.disabled);
   frames.push(await read());
   const range=key=>Math.max(...frames.map(x=>x[key]))-Math.min(...frames.map(x=>x[key]));
   const samePage=frames.every(f=>JSON.stringify(f.rows)===JSON.stringify(oldRows));
   const item={width,height:frames[0].panel,updates:versions,panelShift:range('panel'),listShift:range('list'),headingShift:range('heading'),scrollShift:range('scroll'),outerShift:range('outer'),samePage,overflow:frames.some(f=>f.overflow)};
   item.textShift=Object.fromEntries(Object.keys(frames[0].glyphs).map(key=>{
    const points=frames.map(f=>f.glyphs[key]);
    if(points.some(p=>!p))return [key,null];
    return [key,Math.max(...[0,1].map(axis=>Math.max(...points.map(p=>p[axis]))-Math.min(...points.map(p=>p[axis]))))];
   }));
   const refresh=page.getByRole('button',{name:'查看新帖子',exact:true});
   if(await refresh.count()){
    await refresh.click();await page.waitForFunction(()=>document.querySelector('.journey-post-title')?.dataset.postId==='layout-102');item.newPostsReachable=true;
   }
   await page.locator('.journey-tabs').getByRole('button',{name:/^评论/}).click();
   const commentTable=page.getByRole('table',{name:'相关评论'});
   const longName=postTemplate.comments[0].author;
   const commentRow=commentTable.locator('tbody tr').filter({hasText:longName});
   item.commentColumns=await commentRow.evaluate(row=>{
    const user=row.cells[3],account=row.cells[4];
    const right=account.getBoundingClientRect().left;
    const b=user.getBoundingClientRect();
    const nested=[...user.querySelectorAll('button,a,img,span')];
    return Math.round(b.right)<=Math.round(right)&&nested.every(n=>n.getBoundingClientRect().right<=right+1)&&
     document.documentElement.scrollWidth<=innerWidth+1;
   });
   await back.click();
   await page.waitForFunction(()=>document.activeElement?.dataset.themeId==='coffee');
   await themes.waitFor();
   assert.equal(await panel.count(),0);
   const measureRows=()=>themes.locator('.journey-theme-entry').evaluateAll(rows=>rows.flatMap(row=>{
    const {x,y,width,height}=row.getBoundingClientRect();return [x,y,width,height];
   }));
   const idleRows=await measureRows();
   job={id:'overview',kind:'search',campaignId:'coffee',status:'running',startedAt:new Date().toISOString(),progress:{phase:'verify',collectRequested:false,postsFound:0,commentsRead:0},platforms:[{platform:'douyin',profileId:'fixture-dy',session:'checking',status:'running'}]};
   data.jobs.unshift(job);service.changed();
   await coffee.locator('.theme-entry-current.active').waitFor();
   assert.equal(await salon.locator('.theme-entry-current.active').count(),0);
   assert.equal(await panel.count(),0);
   assert.equal(await getPosts.count(),0);
   const activeRows=await measureRows();
   await salon.press('Space');
   await page.getByRole('heading',{name:'美容院预约管理',exact:true}).waitFor();
   assert.equal(await panel.count(),0);
   assert.ok(await getPosts.isDisabled(),'其他主题运行期间仍应保持串行');
   await back.click();
   await page.waitForFunction(()=>document.activeElement?.dataset.themeId==='salon');
   await coffee.click();
   await panel.locator('.ap-line [role="status"]').filter({hasText:'正在核对平台登录'}).waitFor();
   job.progress.phase='search';Object.assign(job.progress,{queriesTotal:1,queriesDone:0});
   Object.assign(job.platforms[0],{session:'ready',searchStarted:true,query:'工程进度验收',queryStartedAt:new Date().toISOString()});service.changed();
   await panel.getByText('工程进度验收',{exact:true}).waitFor();
   Object.assign(job.platforms[0],{searchStep:'video_tab'});service.changed();
   await panel.getByText('读取视频分栏',{exact:true}).waitFor();
   Object.assign(job.platforms[0],{searchStep:'verify_cover'});service.changed();
   await panel.getByText('核实原帖地址',{exact:true}).waitFor();
   await back.click();
   await coffee.locator('.theme-entry-current.active').waitFor();
   job.status='completed';job.platforms[0].status='completed';service.changed();
   await coffee.locator('.theme-entry-current.active').waitFor({state:'hidden'});
   const finishedRows=await measureRows();
   item.overviewShift=Math.max(...activeRows.map((value,i)=>Math.max(Math.abs(idleRows[i]-value),Math.abs(idleRows[i]-finishedRows[i]))));
   await coffee.click();
   await panel.locator('.ap-line [role="status"]').filter({hasText:'获取完成'}).waitFor();
   item.cards=cards;report.cases.push(item);console.log(JSON.stringify(item));
  } finally {
   release.resolve();await context.close();await fixture.close();
   if(path.dirname(dir)===root&&path.basename(dir).startsWith('layout-search-'))await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
  }
 }
} finally {await browser.close();}
await fs.writeFile(path.join(root,'dealer-search-layout.json'),JSON.stringify(report));
assert.ok(report.cases.every(c=>c.panelShift<=1&&c.listShift<=1&&c.headingShift<=1&&c.scrollShift<=1&&c.outerShift<=1&&Object.values(c.textShift).every(v=>v!==null&&v<=1)&&c.overviewShift<=1&&c.samePage&&!c.overflow&&c.newPostsReachable&&c.commentColumns),'搜索期间阅读位置应稳定，用户可以查看新增帖子');
