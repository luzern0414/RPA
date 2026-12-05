import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {journeyFixture} from './journey-fixture.mjs';

const dir=path.resolve('.cache/journey-ui-'+Date.now());
const fixture=await journeyFixture(dir);let browser,page;const checks=[],errors=[];
const historicHandle='coffee_reader';
const longComment=fixture.store.data.acquisition.posts[0].comments.find(c=>c.id==='c-one');
longComment.text+=' 👨‍👩‍👧‍👦 先确认预算、门店位置以及合伙人的具体分工。'.repeat(8)+'末尾长评论检查';
const topicData=fixture.service.state().acquisition;
const coffeeLeads=new Set(topicData.leads.filter(lead=>lead.campaignIds.includes('coffee')).map(lead=>lead.id));
const coffeeCustomers=topicData.customers.filter(customer=>customer.leadIds.some(id=>coffeeLeads.has(id))).length;
const coffeeComments=topicData.posts.filter(post=>post.campaignIds.includes('coffee')).reduce((sum,post)=>sum+(post.comments?.length||0),0);
fixture.store.data.acquisition.customerAccounts.push({customerId:'xhs:reader-one',platform:'xhs',authorId:'reader-one',
 account:historicHandle,sourceURL:'https://www.xiaohongshu.com/user/profile/reader-one',observedAt:'2026-11-30T12:00:00Z',status:'verified',source:'profile_dom'});
const mark=name=>{checks.push({name,status:'passed'});console.log('PASS '+name);};
const shot=async name=>page.screenshot({path:path.join(dir,name+'.png'),fullPage:true});
const nav=async name=>page.locator('.main-navigation').getByRole('button',{name,exact:true}).click();
async function assertTextFits(locator){
 const spills=await locator.evaluateAll(cells=>cells.flatMap(cell=>{
  const box=cell.getBoundingClientRect(),nodes=document.createTreeWalker(cell,NodeFilter.SHOW_TEXT),outside=[];
  if(!box.width||!box.height)return outside;
  for(let node;node=nodes.nextNode();){
   if(!node.data.trim())continue;
   const range=document.createRange();range.selectNodeContents(node);
   for(const rect of range.getClientRects()){
    let left=rect.left,right=rect.right,top=rect.top,bottom=rect.bottom;
    for(let p=node.parentElement;p&&p!==cell;p=p.parentElement){
     const frame=p.getBoundingClientRect(), style=getComputedStyle(p);
     if(['hidden','clip','auto','scroll'].includes(style.overflowX)){left=Math.max(left,frame.left);right=Math.min(right,frame.right);}
     if(['hidden','clip','auto','scroll'].includes(style.overflowY)){top=Math.max(top,frame.top);bottom=Math.min(bottom,frame.bottom);}
    }
    if(right-left>1&&bottom-top>1&&(left<box.left-1||right>box.right+1||top<box.top-2||bottom>box.bottom+2))outside.push(node.data.trim().slice(0,48));
   }
  }
  return outside;
 }));
 assert.deepEqual(spills,[],'文字越过所属表格单元格或筛选项');
}
try{
 const hasChromium=await fs.access(chromium.executablePath()).then(()=>true,()=>false);
 browser=await chromium.launch(hasChromium?{channel:'chromium'}:{channel:'msedge'});
 page=await browser.newPage({viewport:{width:1440,height:960}});page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(fixture.api.uiUrl);await page.getByRole('textbox',{name:'用户名',exact:true}).fill('journey-review');await page.getByRole('textbox',{name:'密码',exact:true}).fill('fixture-password-only');await page.getByRole('textbox',{name:'确认密码',exact:true}).fill('fixture-password-only');await page.getByRole('button',{name:'创建并登录'}).click();
 await page.getByRole('heading',{name:'获客主题',exact:true}).waitFor();await nav('获客工作台');await page.getByRole('heading',{name:'获客主题',exact:true}).waitFor();assert.equal(await page.locator('.journey-theme-entry').count(),2);await shot('01-themes');mark('真实隔离登录后按主题展示原有业务');
 await page.locator('.journey-theme-entry').filter({hasText:'创业合伙人'}).click();assert.equal(await page.locator('.journey-post-table tbody tr').count(),10);
 await assertTextFits(page.locator('.journey-post-table :is(th,td)'));
 await page.locator('.journey-tabs').getByRole('button',{name:'评论 '+coffeeComments,exact:true}).waitFor({timeout:2000});
 await page.locator('.journey-tabs').getByRole('button',{name:'意向客户 '+coffeeCustomers,exact:true}).waitFor({timeout:2000});
 mark('主题标签显示全部评论和去重后的意向客户数');
 const link=page.locator('.journey-post-title').first();
 const linkTarget=new URL(await link.getAttribute('href'));
 await link.hover();
 const geom=await page.locator('.journey-filters').evaluate(el=>({bottom:el.getBoundingClientRect().bottom,tab:document.querySelector('.journey-tabs').getBoundingClientRect().top,centers:[...el.querySelectorAll('.journey-date-filter > .el-select,.el-date-editor,.journey-query-filter > div')].filter(n=>n.offsetWidth).map(n=>{const r=n.getBoundingClientRect();return r.y+r.height/2;})}));assert.ok(geom.bottom<=geom.tab+1);assert.ok(Math.max(...geom.centers)-Math.min(...geom.centers)<3);
 const hover=page.locator('#hover-address');await hover.waitFor();
 assert.equal(await hover.textContent(),linkTarget.origin+linkTarget.pathname);
 const statusBox=await hover.boundingBox();assert.ok(statusBox.x<10&&statusBox.y+statusBox.height>950);
 await page.mouse.move(0,0);await hover.waitFor({state:'hidden'});
 await link.focus();await hover.waitFor();await link.blur();await hover.waitFor({state:'hidden'});
 mark('鼠标悬浮和键盘聚焦均在左下显示链接，移开收起');
 await page.getByPlaceholder('开始日期',{exact:true}).fill('2026-12-01');await page.getByPlaceholder('开始日期',{exact:true}).press('Enter');await page.getByPlaceholder('结束日期',{exact:true}).fill('2026-12-01');await page.getByPlaceholder('结束日期',{exact:true}).press('Enter');await page.waitForTimeout(150);assert.equal(await page.locator('.journey-post-table tbody tr').count(),4);mark('北京时间获取日期筛选保留本批次四篇帖子');
 await page.getByPlaceholder('开始日期',{exact:true}).fill('2026-12-02');await page.getByPlaceholder('开始日期',{exact:true}).press('Enter');await page.getByRole('alert').filter({hasText:'开始日期不能晚于结束日期'}).waitFor();assert.equal(await page.locator('.journey-post-table tbody tr').count(),0);await page.getByPlaceholder('开始日期',{exact:true}).fill('2026-12-01');await page.getByPlaceholder('开始日期',{exact:true}).press('Enter');mark('日期范围倒置时显示明确错误，不误展示结果');
 await page.getByRole('button',{name:/获取记录 5/}).click();assert.equal(await page.locator('.journey-record').count(),2);await shot('02-history');
 await page.getByRole('button',{name:'全部日期',exact:true}).click();assert.equal(await page.locator('.journey-record').count(),5);assert.equal(await page.locator('.journey-day').filter({hasText:'2026-11-28'}).getByRole('button',{name:'12 帖子'}).isDisabled(),true);
 for(const width of [1024,390]){
  await page.setViewportSize({width,height:960});
  await assertTextFits(page.locator('.journey-record-main > *'));
 }
 await page.setViewportSize({width:1440,height:960});
 await page.getByRole('button',{name:'2 评论',exact:true}).click();await page.getByRole('table',{name:'相关评论'}).waitFor();
 assert.deepEqual(await page.locator('.comment-table thead th').allTextContents(),['发表时间','原帖','评论内容','用户','公开账号','IP 属地','层级','类型','操作']);assert.equal(await page.locator('.comment-table tbody tr').count(),2);
 await page.locator('.comment-table tbody tr td:nth-child(5)').filter({hasText:historicHandle}).waitFor();
 for(const row of await page.locator('.comment-table tbody tr').all()){
  const source=row.locator('td.post-identity-cell'),logo=source.locator('.platform-logo');
  assert.equal(await logo.count(),1);assert.equal(await source.getByRole('link').count(),1);
  const [link,l]=await Promise.all([source.getByRole('link').boundingBox(),logo.boundingBox()]);
  const lineHeight=await source.getByRole('link').evaluate(el=>parseFloat(getComputedStyle(el).lineHeight));
  assert.ok(Math.abs(link.y+lineHeight/2-l.y-l.height/2)<2);
  assert.ok(await row.locator('td').evaluateAll(cells=>cells.every(cell=>getComputedStyle(cell).verticalAlign==='top')));
 }
 const longPreview=page.locator('.comment-table .table-comment-text a').filter({hasText:'目前准备开一家咖啡店'});
 assert.equal(await longPreview.getAttribute('title'),longComment.text);
 assert.equal([...new Intl.Segmenter('zh-CN',{granularity:'grapheme'}).segment((await longPreview.textContent()).trim())].length,60);
 assert.ok(!(await longPreview.textContent()).includes('末尾长评论检查'));
 assert.equal(await page.locator('.comment-table .user-avatar:visible').count(),0);mark('评论各列顶对齐，图标与首行居中，长评论预览保留 60 字且原文可查看');
 for(const width of [1440,1024,768,390,320]){
  await page.setViewportSize({width,height:960});
  await assertTextFits(page.locator('.comment-table :is(th,td),.comment-filter-row > *'));
  if(width===390){
   const scroll=page.getByRole('region',{name:'评论列表，可横向浏览'});
   assert.ok(await scroll.evaluate(el=>{
    el.scrollLeft=el.scrollWidth;
    return el.scrollLeft>0&&el.querySelector('thead th:last-child').getBoundingClientRect().right<=el.getBoundingClientRect().right+1;
   }));
   await shot('02a-comment-types-mobile');
   await scroll.evaluate(el=>{el.scrollLeft=0;});
  }
 }
 await page.setViewportSize({width:1440,height:960});
 mark('评论列和筛选控件在 320 至 1440 像素无文字串位');
 const batchFilter=page.getByPlaceholder('筛选评论或作者',{exact:true});
 await batchFilter.fill(historicHandle);assert.equal(await page.locator('.comment-table tbody tr').count(),1);
 await batchFilter.fill('');assert.equal(await page.locator('.comment-table tbody tr').count(),2);
 await page.getByRole('combobox',{name:'评论类别'}).press('Enter');
 await page.getByRole('option',{name:'价格咨询（1）',exact:true}).click();
 assert.equal(await page.locator('.comment-table .comment-row').count(),1);
 assert.equal(await page.locator('.comment-table .comment-type').textContent(),'价格咨询');
 await page.getByRole('button',{name:'清除筛选',exact:true}).click();
 assert.equal(await page.locator('.comment-table .comment-row').count(),2);
 mark('评论列表显示具体类型，可按类型筛选并准确计数');
 const rowY=await page.locator('.comment-filter-row').evaluate(n=>[...n.children].filter(e=>e.offsetWidth).map(e=>e.getBoundingClientRect().y+e.getBoundingClientRect().height/2));
 assert.ok(Math.max(...rowY)-Math.min(...rowY)<3,JSON.stringify(rowY));
 await page.getByRole('combobox',{name:'查看哪篇作品的评论'}).click();await page.locator('.el-popper.work-options:visible').waitFor();assert.ok(await page.locator('.el-popper.work-options:visible').evaluate(e=>e.getBoundingClientRect().width<=360));await page.keyboard.press('Escape');
 await page.locator('.el-popper.work-options:visible').waitFor({state:'hidden'});
 assert.ok(await page.locator('.comment-table tbody tr').first().locator('td').last().evaluate(td=>[...td.querySelectorAll('button')].every(b=>b.getBoundingClientRect().right<=td.getBoundingClientRect().right)));
 await shot('02-batch-comments');mark('点击批次评论数精确汇总两帖的两条评论，筛选单行且下拉框宽度受限');
 let releaseLink;const held=new Promise(r=>releaseLink=r);await page.route('**/api/tool',async route=>{const body=route.request().postDataJSON();if(body.name==='browse_link')await held;await route.continue();});
 await page.locator('.comment-table .table-comment-text a').first().click();await page.locator('#browser-host:visible').waitFor({timeout:1500});assert.equal(new URL(page.url()).hash,'#browser');assert.match(await page.locator('#page-url').inputValue(),/xiaohongshu|douyin/);releaseLink();await page.waitForFunction(()=>!document.querySelector('.browser-placeholder[role=status]'));await page.unroute('**/api/tool');
 assert.ok(fixture.calls.some(c=>c.name==='browse_link'&&c.args.commentId));await nav('获客工作台');await page.getByRole('button',{name:'返回获取记录'}).click();mark('目标请求仍在等待时已切换到网页并显示正确原帖地址');
 await page.locator('.journey-day').filter({hasText:'2026-11-30'}).locator('.journey-record').filter({hasText:'9 帖子'}).getByRole('button',{name:'9 帖子'}).click();assert.equal(await page.locator('.journey-post-table tbody tr').count(),9);assert.ok((await page.locator('.journey-post-table').innerText()).includes('店主 5'));mark('记录保留失败及历史状态，按批次只显示九篇关联帖子');
 await page.getByRole('button',{name:'查看全部帖子'}).click();await page.locator('button[data-comments-for]').first().click();await page.getByRole('heading',{name:/评论 3/}).waitFor();
 const inside=page.getByRole('textbox',{name:'搜索帖子评论'});
 await inside.fill(historicHandle);assert.equal(await page.locator('.journey-comment').count(),1);
 await page.locator('.journey-comment .public-handle').filter({hasText:historicHandle}).waitFor();await inside.fill('');
 mark('客户表已核实的账号可在历史和帖子评论中显示并搜索');
 await page.locator('.journey-comment').filter({hasText:'筹备小店的阿宁'}).locator('.el-checkbox').click();await page.getByRole('textbox',{name:'选中评论的回复内容'}).fill('可以先对齐预算和分工，再一起评估合适的选址。');await shot('03-post-comments');
 await page.getByRole('button',{name:'选用话术',exact:true}).click();await page.locator('#phrase-edit').fill('具体的分工和预算还需要双方共同确认。');await page.getByRole('button',{name:'带回草稿',exact:true}).click();assert.equal(await page.getByRole('textbox',{name:'选中评论的回复内容'}).inputValue(),'具体的分工和预算还需要双方共同确认。');assert.equal(await page.locator('.journey-comment.selected').count(),1);mark('话术带回保持主题、帖子和所选评论');
 assert.equal(await page.getByRole('button',{name:'发送此条',exact:true}).count(),0);
 await page.getByText('平台只读 · 仅起草',{exact:true}).waitFor();
 assert.ok(await page.getByRole('button',{name:'点赞',exact:true}).isDisabled());
 await page.getByRole('button',{name:'返回帖子',exact:true}).click();
 await page.locator('button[data-comments-for="'+fixture.store.data.acquisition.posts[2].id+'"]').click();
 await page.locator('.journey-comment').filter({hasText:'读者乙'}).locator('.el-checkbox').click();
 await page.getByRole('textbox',{name:'选中评论的回复内容'}).fill('可以一起确认所需功能及预算。');
 await page.getByRole('button',{name:'发送此条',exact:true}).click();assert.equal(fixture.calls.filter(c=>c.name==='reply_send').length,0);await page.getByRole('textbox',{name:'选中评论的回复内容'}).fill('先对齐各自负责的工作，再讨论合作预算。');assert.equal(await page.getByRole('button',{name:'发送此条',exact:true}).count(),1);await page.getByRole('button',{name:'发送此条',exact:true}).click();await page.getByRole('button',{name:'确认发送此条',exact:true}).click();await page.getByRole('button',{name:'回查回复',exact:true}).waitFor();assert.equal(fixture.calls.filter(c=>c.name==='reply_send').length,1);assert.equal(fixture.store.data.acquisition.leads.length,0);mark('勾选、编辑使确认失效，逐条确认只发送一次且不伪造线索');
 await page.getByRole('button',{name:'返回帖子',exact:true}).click();assert.equal(await page.locator('.journey-post-table tbody tr').count(),10);await shot('04-posts');
 await page.locator('button[data-comments-for]').first().click();const person=page.locator('.journey-comment').filter({hasText:'筹备小店的阿宁'});await person.getByRole('button',{name:'收藏 筹备小店的阿宁'}).click();await person.getByRole('button',{name:'取消收藏 筹备小店的阿宁'}).waitFor();
 const favoriteNote='下周确认合作分工 '+('booking-confirmation-document-reference-20261201'.repeat(6));
 await person.getByRole('button',{name:'备注',exact:true}).click();await person.getByRole('textbox',{name:'用户备注'}).fill(favoriteNote);await person.getByRole('button',{name:'保存',exact:true}).click();
 await page.getByRole('button',{name:'返回帖子',exact:true}).click();await page.getByRole('button',{name:'收藏用户',exact:true}).click();
 const note=page.locator('.favorite-note').filter({hasText:'下周确认合作分工'});
 await note.waitFor();assert.equal(await note.getAttribute('title'),favoriteNote);
 for(const width of [1440,1024,390]){
  await page.setViewportSize({width,height:960});
  await assertTextFits(page.locator('.favorites-list :is(th,td)'));
 }
 const favoritesTable=page.getByRole('region',{name:'收藏用户列表，可横向浏览'});
 await favoritesTable.focus();assert.ok(await favoritesTable.evaluate(el=>el===document.activeElement&&el.scrollWidth>el.clientWidth));
 await favoritesTable.getByRole('button',{name:'更多',exact:true}).click();
 assert.equal(await favoritesTable.getByRole('textbox',{name:'用户备注'}).inputValue(),favoriteNote);
 await page.setViewportSize({width:1440,height:960});
 await page.getByRole('button',{name:/^帖子 13/}).click();mark('收藏用户表的长备注在窄屏不串列，可滚动打开完整内容');
 await nav('回复风格');assert.equal(await page.locator('.style-choice').count(),4);assert.equal(await page.locator('.style-editor:visible').count(),0);assert.equal(await page.locator('.phrase-page:visible').count(),0);await shot('05-style-cards');await page.locator('.style-choice').first().click();await page.locator('.style-editor:visible').waitFor();await shot('06-style-detail');await page.getByRole('button',{name:'全部风格',exact:true}).click();assert.equal(await page.locator('.style-editor:visible').count(),0);mark('风格首页仅卡片，点击详情编辑并返回');
 const dock=page.locator('.account-dock');
 assert.deepEqual(await dock.locator(':scope > button').evaluateAll(nodes=>nodes.map(b=>b.getAttribute('aria-label').split(' ')[0])),['消息','设置','账号信息']);
 await dock.getByRole('button',{name:'消息',exact:true}).click();await page.getByRole('heading',{name:'消息'}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);
 await page.locator('.current-user-card').click();const identity=page.getByRole('dialog',{name:'账号信息',exact:true});await identity.waitFor();await identity.getByRole('button',{name:'修改密码'}).waitFor();await identity.getByRole('button',{name:'退出登录'}).waitFor();assert.equal(await identity.getByRole('button',{name:'定时任务'}).count(),0);await identity.getByRole('button',{name:'关闭',exact:true}).click();
 await dock.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'API 配置',exact:true}).click();await page.getByRole('textbox',{name:'接口地址'}).waitFor();await page.getByText('配置码',{exact:true}).click();await page.getByRole('textbox',{name:'加密配置码'}).waitFor();await shot('07-settings');mark('消息和设置各有页面，个人头像弹窗可改密和退出，软件设置保留 API 两种配置');
 await page.getByRole('button',{name:'平台账号',exact:true}).click();assert.ok((await page.locator('.account-grid').innerText()).includes('12,860'));await shot('08-accounts');assert.equal(await page.locator('.sidebar-profile .platform-logo').count(),2);mark('平台资料和两个平台标识可见');
 await page.getByRole('button',{name:'定时任务',exact:true}).click();await page.getByRole('button',{name:'新建任务'}).click();
 await page.getByRole('textbox',{name:'任务名称'}).fill('隔离持续任务');await page.getByRole('combobox',{name:'任务主题'}).press('Enter');await page.getByRole('option',{name:'创业合伙人'}).click();await page.getByRole('combobox',{name:'运行方式'}).press('Enter');await page.getByRole('option',{name:'无限火力'}).click();await page.getByRole('switch',{name:'定时回复'}).locator('..').click();
 await page.getByRole('combobox',{name:'回复对象'}).press('Enter');await page.getByRole('option',{name:'询价评论'}).click();await page.getByRole('button',{name:'保存任务'}).click();await page.locator('.automation-task').getByRole('button',{name:'隔离持续任务'}).click();assert.equal(fixture.store.data.automation.tasks[0].enabled,false);assert.equal(fixture.store.data.automation.tasks[0].audience,'inquiry');assert.equal(fixture.store.data.automation.tasks[0].send,false);
 await page.getByRole('switch',{name:'定时回复'}).locator('..').click();await page.getByRole('button',{name:'保存任务'}).click();await page.getByRole('switch',{name:'隔离持续任务启用'}).locator('..').click();await page.waitForFunction(()=>document.querySelector('.automation-task [role=switch]')?.getAttribute('aria-checked')==='true');
 await page.getByText('无限火力已开启',{exact:true}).waitFor();assert.equal(await page.locator('.fire-particles').count(),1);
 await page.getByRole('button',{name:'停止',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.automation-task [role=switch]')?.getAttribute('aria-checked')==='false');await page.getByRole('button',{name:'执行一轮'}).click();await page.locator('.task-runs').getByText('完成',{exact:true}).waitFor();assert.equal(fixture.store.data.automation.runs[0].status,'completed');await shot('08a-tasks');mark('持续任务经设置创建、读回、编辑、启停、手动运行并记录结果');
 await page.getByRole('button',{name:'收起侧栏',exact:true}).click();await page.waitForTimeout(300);const centers=await page.evaluate(()=>['.sidebar-toggle','.main-navigation .nav-icon','.account-dock .login-avatar','.dock-action .nav-icon','.sidebar-profile .platform-logo'].map(s=>[...document.querySelectorAll(s)].filter(e=>e.getBoundingClientRect().width).map(e=>{const r=e.getBoundingClientRect();return r.x+r.width/2;})).flat());assert.ok(Math.max(...centers)-Math.min(...centers)<2,JSON.stringify(centers));mark('折叠后切换按钮、导航和账号图标及底部头像中心线一致');
 await nav('内置浏览器');const width=await page.locator('#page-url').evaluate(e=>e.getBoundingClientRect().width);assert.ok(width>500,String(width));await shot('09-browser');mark('桌面地址栏展开为独立宽行');
 const tabProfile=fixture.store.data.activeProfileId;
 const tabURL=fixture.store.data.acquisition.posts.find(post=>post.profileId===tabProfile).url;
 const tabs=[];
 let tabNumber=0;
 function openFixtureTab(){
  for(const tab of tabs)tab.active=false;
  const newTab={id:'layout-tab-'+(++tabNumber),profileId:tabProfile,title:'本地标签 '+tabNumber+' · 长作品标题与关闭按钮对齐',url:tabURL,active:true};
  tabs.push(newTab);
  return newTab.id;
 }
 const fakeBrowser=fixture.service.browser;
 fakeBrowser.tabState=()=>tabs;
 fakeBrowser.newTab=async()=>openFixtureTab();
 fakeBrowser.closeTab=async(_,id)=>{
  const index=tabs.findIndex(t=>t.id===id);
  assert.ok(index>=0);
  const [removed]=tabs.splice(index,1);
  if(removed.active&&tabs.length)tabs.at(-1).active=true;
  return {url:tabURL,title:'本地标签',comments:[]};
 };
 openFixtureTab();fixture.service.changed();
 const tabList=page.getByRole('tablist',{name:'浏览器标签'}),addTab=page.getByRole('button',{name:'新建浏览器标签',exact:true});
 await tabList.getByRole('tab').first().waitFor();
 async function tabGeometry(){
  return page.locator('.browser-tabs').evaluate(bar=>{
   const list=bar.querySelector('.browser-tab-list'),selected=bar.querySelector('.browser-tab.selected');
   const item=selected.getBoundingClientRect(),viewport=list.getBoundingClientRect();
   const buttons=[selected.querySelector('.browser-tab-title'),selected.querySelector('.browser-tab-close'),bar.querySelector('.browser-tab-new')];
   const boxes=buttons.map(button=>button.getBoundingClientRect());
   return {centers:boxes.map(box=>box.top+box.height/2),overflow:list.scrollWidth>list.clientWidth,
    selectedVisible:item.left>=viewport.left-1&&item.right<=viewport.right+1,
    addVisible:boxes.at(-1).right<=bar.getBoundingClientRect().right};
  });
 }
 let tabLayout=await tabGeometry();
 assert.ok(Math.max(...tabLayout.centers)-Math.min(...tabLayout.centers)<1,JSON.stringify(tabLayout));
 await page.setViewportSize({width:1024,height:900});
 for(let i=1;i<5;i++){await addTab.click();await tabList.getByRole('tab').nth(i).waitFor();}
 await page.waitForFunction(()=>{const list=document.querySelector('.browser-tab-list');return list?.scrollLeft>0;});
 tabLayout=await tabGeometry();
 assert.ok(tabLayout.overflow&&tabLayout.selectedVisible&&tabLayout.addVisible,JSON.stringify(tabLayout));
 assert.ok(Math.max(...tabLayout.centers)-Math.min(...tabLayout.centers)<1,JSON.stringify(tabLayout));
 await tabList.locator('.browser-tab.selected .browser-tab-close').click();
 await tabList.getByRole('tab',{name:/^本地标签 5/}).waitFor({state:'hidden'});
 assert.equal(await tabList.getByRole('tab').count(),4);
 await shot('09-browser-tabs-narrow');mark('浏览器标题、关闭和新建共用中心线，窄窗口仅标签区滚动且可正常增删');
 for(const width of [1024,390]){await page.setViewportSize({width,height:900});await nav('获客工作台').catch(async()=>{await page.getByRole('button',{name:'打开导航'}).click();await nav('获客工作台');});await page.waitForTimeout(300);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),width+' page overflow');await shot('10-posts-'+width);if(width===390){await page.locator('button[data-comments-for]').first().click();await page.locator('.journey-comment .el-checkbox').first().click();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await shot('11-comments-mobile');}}mark('1024 和 390 像素帖子及评论布局无整页横溢');
 await page.setViewportSize({width:1440,height:960});await page.getByRole('button',{name:'返回帖子',exact:true}).click();await page.locator('button[data-comments-for]').nth(1).click();assert.equal(await page.locator('.journey-comment').count(),0);const beforeHistory=fixture.store.data.acquisition.history.length;await page.getByRole('button',{name:'获取评论',exact:true}).click();await page.getByRole('heading',{name:/评论 3/}).waitFor();assert.equal(fixture.store.data.acquisition.history.length,beforeHistory+1);assert.equal(fixture.store.data.acquisition.history[0].kind,'comments');assert.equal(fixture.store.data.acquisition.history[0].postIds.length,1);mark('未获取的帖子先获取评论，并保存独立批次与精确帖子关联');
 await page.getByRole('button',{name:'返回帖子',exact:true}).click();
 const stored=fixture.store.data.acquisition,sourcePost=stored.posts[0],original=sourcePost.comments.find(c=>c.id==='c-one');
 const secondNeed={...original,id:'another-need',text:'还有一个问题，合作预算应该如何分配？'};
 sourcePost.comments.push(secondNeed);
 for(const comment of [original,secondNeed])stored.leads.push({id:'lead-'+comment.id,postId:sourcePost.id,platform:sourcePost.platform,
  commentId:comment.id,comment:comment.text,authorId:comment.author_id,author:comment.author,sourceURL:sourcePost.url,
  campaignIds:['coffee'],intent:'明确需求',status:'待跟进'});
 await fixture.store.save();fixture.service.changed();
 await page.locator('.journey-tabs').getByRole('button',{name:'意向客户 1',exact:true}).click();
 await page.getByRole('table',{name:'意向客户表'}).waitFor();
 assert.equal(await page.locator('.customer-table .customer-row').count(),1);
 for(const width of [1440,1024,390]){
  await page.setViewportSize({width,height:960});
  await assertTextFits(page.locator('.customer-table :is(th,td),.result-filters > *'));
 }
 await page.setViewportSize({width:1440,height:960});
 assert.equal(await page.locator('.acquisition-plan:visible').count(),0);
 mark('同一用户的两条线索只计一位客户，主题内可查看来源和跟进');
 assert.deepEqual(errors,[]);mark('前端无运行异常');
}catch(e){checks.push({name:'execution',status:'failed',error:e.stack});if(page)await shot('failure').catch(()=>{});console.error(e);process.exitCode=1;
}finally{await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({checks,errors},null,2));const escape=s=>String(s).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));await fs.writeFile(path.join(dir,'junit.xml'),`<testsuite name="Dealer journey" tests="${checks.length}" failures="${checks.filter(c=>c.status==='failed').length}">${checks.map(c=>`<testcase name="${escape(c.name)}">${c.status==='failed'?`<failure>${escape(c.error)}</failure>`:''}</testcase>`).join('')}</testsuite>`);await browser?.close();await fixture.close();console.log('EVIDENCE '+dir);}
