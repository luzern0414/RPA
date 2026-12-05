import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {prepareStorage,storagePaths,storageEnvironment} from '../src/storage.mjs';
const root=path.resolve('.'),require=createRequire(import.meta.url),dir=path.join(root,'test-results/acquisition-'+Date.now());
await fs.mkdir(dir,{recursive:true});
const keyFile=path.join(dir,'fixture-key.txt');
const paths=prepareStorage(storagePaths({root,env:{...process.env,RPA_HOME:dir,RPA_DATA_DIR:dir}}));
for(const key of ['TEMP','TMP','TMPDIR'])process.env[key]=paths.temp;
const env={...storageEnvironment(paths),RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:'http://127.0.0.1:1',RPA_PORT:'0',RPA_AI_KEY_FILE:keyFile};
delete env.ELECTRON_RUN_AS_NODE;
const gateway=http.createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;
 const body=JSON.parse(raw), input=JSON.parse(body.messages[1].content);
 const output={'情感共鸣':'今天先给自己留一小段发呆的时间也挺好。','需求澄清':'三家店现在分别用什么表记预约？','提问钩子':'你会先对哪家店的预约表？'};
 let content;
 if(['posts','leads'].includes(input.kind)&&Array.isArray(input.items)){
  content=JSON.stringify({items:input.items.map(({row,source})=>({row,label:input.kind==='posts'?'问题解决':'定制开发',quote:source.slice(0,32)}))});
 }else{
  const category=input.原评论.includes('难过')?'empathy':'clarify';
  content=body.response_format?.type==='json_object'?JSON.stringify({category}):output[input.类别];
 }
 res.setHeader('Content-Type','application/json');
 res.end(JSON.stringify({model:'ui-fixture',choices:[{message:{content}}]}));
});
await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
await fs.writeFile(keyFile,'fixture-only');
await fs.writeFile(path.join(dir,'config.json'),JSON.stringify({ai:{keyFile,model:'ui-fixture',baseUrl:'http://127.0.0.1:'+gateway.address().port}}));
let app,failure;const checks=[],observed={};try{
 app=await electron.launch({executablePath:require('electron'),args:[root],env});const page=await app.firstWindow();await page.getByRole('button',{name:'获客工作台',exact:true}).click();await page.getByRole('heading',{name:'获客主题',exact:true}).waitFor();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const issued=[];
 page.on('request',req=>{if(req.method()==='POST' && req.url().endsWith('/api/tool'))issued.push(req.postDataJSON());});
 async function invoke(name,button){
  const response=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/tool') && r.request().postDataJSON().name===name);
  await button.click();
  const payload=await (await response).json();assert.ok(payload.ok,JSON.stringify(payload.error));
  return payload.result;
 }
 const diskState=async()=>JSON.parse(await fs.readFile(path.join(dir,'state.json'),'utf8'));
 await app.evaluate(async()=>{for(let i=0;!globalThis.rpaTest&&i<200;i++)await new Promise(r=>setTimeout(r,25));const {store,service}=globalThis.rpaTest;const postId='xhs:1234567890abcdef12345678',url='https://www.xiaohongshu.com/explore/1234567890abcdef12345678';store.data.acquisition={campaigns:[{id:'c',industry:'美容院',goal:'预约管理',keywords:[{query:'美容院 预约系统',reason:'具体需求'}]}],posts:[{id:postId,url,title:'美容院预约怎么安排',platform:'xhs',campaignIds:['c'],keywords:['美容院 预约系统'],comments:[{id:'a',author:'测试商户',text:'想做个预约小程序，三家店都能用吗？',publishedAt:'2026-11-29T10:00:00Z',sortTime:2},{id:'b',author:'另一位读者',text:'这是完整楼中楼内容。'.repeat(250),parent_id:'a',sortTime:1}],coverage:{message:'已读到本次可访问末页',roots:1,replies:1}}],leads:[{id:'lead',author:'测试商户',platform:'xhs',campaignIds:['c'],postId,commentId:'a',sourceURL:url,comment:'想做个预约小程序，三家店都能用吗？',quote:'想做个预约小程序',need:'多门店预约',intent:'明确需求',status:'待跟进',replyText:'三家店需要统一看预约，还是各店分开管？'}],jobs:[]};await store.save();service.changed();});
 const fixtureHtml=(await fs.readFile('tests/fixture.html','utf8')).replaceAll('fixture-parent','a')
  .replace('新项目应该从哪里开始梳理需求？','想做个预约小程序，三家店都能用吗？')
  .replace('测试读者','测试商户').replace('placeholder="回复评论"','placeholder="回复 测试商户"');
 await app.evaluate(async({},html)=>{
  const {store,service,browser}=globalThis.rpaTest;
  const profiles=[{id:'x-fixture',name:'小红书测试账号',platform:'xhs',temporary:false},{id:'d-fixture',name:'抖音测试账号',platform:'douyin',temporary:false}];
  const post=store.data.acquisition.posts[0];
  for(const p of profiles){
   const {ses}=await browser.get(p);
   // All HTTPS in these two isolated test partitions is served locally, including the canonical post URL.
   ses.protocol.handle('https',req=>new Response(req.url===post.url?html:'<!doctype html><title>本地测试账号首页</title>',{headers:{'Content-Type':'text/html; charset=utf-8'}}));
  }
  store.data.profiles.push(...profiles);store.data.activeProfileId=profiles[0].id;
  post.profileId=profiles[0].id;store.data.acquisition.leads[0].profileId=post.profileId;
  post.comments[0].author_id='fixture-reader';post.comments[0].author_url='https://www.xiaohongshu.com/user/profile/fixture-reader';
  store.data.acquisition.leads[0].authorURL=post.comments[0].author_url;
  await store.save();service.changed();service.acquisition.categories.schedule();
 },fixtureHtml);
 await page.locator('.post-meta .el-tag').getByText('问题解决',{exact:true}).waitFor();
 await page.getByRole('button',{name:/^意向用户 1$/}).click();
 await page.locator('.customer-row .el-tag').getByText('定制开发',{exact:true}).waitFor();
 await page.getByRole('button',{name:/^相关帖子 1$/}).click();
 const labeled=(await diskState()).acquisition;
 assert.equal(labeled.posts[0].categoryAssessment.label,'问题解决');
 assert.equal(labeled.leads[0].categoryAssessment.label,'定制开发');
 checks.push('local model classifies fixture inputs and projected tags match persisted post and lead assessments');
 await page.getByRole('button',{name:'美容院预约怎么安排',exact:true}).click();await page.getByText('想做个预约小程序，三家店都能用吗？',{exact:true}).first().waitFor();checks.push('post expands inline with real stored comments');
 await page.getByRole('button',{name:'查看全部已读评论',exact:true}).click();assert.equal(await page.locator('.all-comments .collected-comment').count(),2);assert.equal((await page.locator('.all-comments .collected-comment p').last().innerText()).length,'这是完整楼中楼内容。'.repeat(250).length);checks.push('full comment text and parent context render without truncation');
 await page.getByRole('textbox',{name:'筛选当前列表',exact:true}).fill('三家店');assert.equal(await page.locator('.all-comments .collected-comment').count(),1);await page.getByRole('textbox',{name:'筛选当前列表',exact:true}).fill('');
 await page.getByRole('button',{name:/^意向用户 1$/}).click();
 await page.locator('.customer-row').getByText('多门店预约',{exact:true}).waitFor();
 assert.equal(await page.locator('.customer-row .customer-identifier').innerText(),'未获取');
 await page.getByRole('button',{name:'展开测试商户的客户详情',exact:true}).click();
 await page.getByRole('textbox',{name:'给测试商户的回复',exact:true}).fill('三家店的预约需要统一管理吗？');
 await page.locator('.customer-followup-form .el-select__wrapper').click();await page.getByRole('option',{name:'已联系',exact:true}).click();
 await page.getByRole('textbox',{name:'客户跟进备注'}).fill('已约本周核对三家店的需求');
 const changed=await invoke('customer_followup',page.getByRole('button',{name:'保存跟进',exact:true}));
 await page.locator('.customer-history').getByText('已约本周核对三家店的需求',{exact:true}).waitFor();
 assert.equal(await page.locator('.customer-status').innerText(),'已联系');
 assert.ok(changed);checks.push('source-specific editable reply and dated customer-level follow-up note and status persist');
 await page.getByRole('button',{name:'导出全部线索',exact:true}).click();await page.getByText(/已导出 1 条/).waitFor();const files=await fs.readdir(path.join(dir,'exports'));assert.ok((await fs.readFile(path.join(dir,'exports',files[0]),'utf8')).includes('想做个预约小程序'));checks.push('business export includes source and evidence');
 const customerFile=await invoke('customer_export',page.getByRole('button',{name:'导出客户表',exact:true}));
 assert.equal(customerFile.count,1);assert.equal(customerFile.leadCount,1);assert.ok(customerFile.followupCount>=1);
 assert.equal(path.extname(customerFile.path),'.xlsx');assert.equal((await fs.readFile(customerFile.path)).subarray(0,2).toString(),'PK');
 checks.push('customer export writes an XLSX for the filtered customer, source and follow-up');
 await page.screenshot({path:path.join(dir,'acquisition-desktop.png')});

 const goLibrary=page.getByRole('button',{name:'回复话术',exact:true});
 const scene=page.getByRole('group',{name:'使用场景'});
 const kinds=page.getByRole('group',{name:'话术类别'});
 const phraseInput=page.locator('#phrase-edit');
 const original=page.locator('#phrase-comment');
 const preview=page.getByRole('button',{name:'自动匹配试写',exact:true});
 const byCategory=page.getByRole('button',{name:'按本类试写',exact:true});
 const personal=page.locator('.phrase-personal');
 const sampleCount=new Set();
 let exampleTotal=0;
 const position=async locator=>{const box=await locator.boundingBox();return [box.x,box.y,box.width,box.height].map(Math.round);};
 await goLibrary.click();
 await page.getByRole('heading',{name:'试写回复',exact:true}).waitFor();
 assert.equal(await original.inputValue(),'');assert.equal(await phraseInput.inputValue(),'');assert.ok(await preview.isDisabled());
 await page.getByText('当前范例账号 · 小红书测试账号',{exact:true}).waitFor();
 const names=['日常闲聊','搞笑幽默','情感共鸣','感谢认可','祝贺鼓励','礼貌收尾','需求澄清','解决问题','产品推荐','价格与顾虑','售后反馈','分歧沟通','提问钩子','推荐种草','共鸣补充','资源引导'];
 assert.deepEqual((await kinds.getByRole('button').allTextContents()).sort(),[...names].sort());
 for(const s of ['自己作品 · 回复与置顶','他人作品 · 评论交流']){
   const sceneButton=scene.getByRole('button',{name:s});const beforeScene=await position(sceneButton);
   await sceneButton.click();assert.deepEqual(await position(sceneButton),beforeScene);
   for(const k of names){
     const kind=kinds.getByRole('button',{name:k,exact:true});const before=await position(kind);
     await kind.click();await page.locator('.phrase-examples').getByRole('heading',{name:k,exact:true}).waitFor();
     assert.deepEqual(await position(kind),before);
     const rows=page.locator('.phrase-examples > .phrase-example');assert.ok((await rows.count())>=3);
     for(const item of await rows.locator('p').allTextContents()){exampleTotal++;sampleCount.add(item);}
     await rows.first().getByRole('button').click();
     assert.equal(await phraseInput.inputValue(),await rows.first().locator('p').innerText());
   }
 }
 assert.equal(exampleTotal,106);assert.equal(sampleCount.size,106);
 observed.library={scenes:2,categories:names.length,examples:exampleTotal,uniqueReplies:sampleCount.size};
 checks.push('first library visit, two scenarios, 16 categories and 106 unique selectable replies; control geometry stable');
 await phraseInput.fill('第一步要查的，是两个门店的会员卡能不能互用。');
 await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.clipboardFixture=text;}}}));
 await page.getByRole('button',{name:'复制文案',exact:true}).click();assert.equal(await page.evaluate(()=>window.clipboardFixture),await phraseInput.inputValue());
 checks.push('edited practice text is passed to the clipboard adapter');
 await original.fill('今天有点难过，下雨又没赶上末班车。');
 const firstPreview=await invoke('reply_preview',preview);
 assert.equal(firstPreview.category,'empathy');assert.equal(firstPreview.categoryName,'情感共鸣');
 await page.getByText('试写采用「情感共鸣」。',{exact:true}).waitFor();
 assert.equal(await phraseInput.inputValue(),firstPreview.text);
 assert.equal(await kinds.getByRole('button',{name:'情感共鸣',exact:true}).getAttribute('aria-pressed'),'true');
 await page.screenshot({path:path.join(dir,'phrases-desktop.png')});
 await kinds.getByRole('button',{name:'需求澄清',exact:true}).click();
 const ownComment='两家门店都用预约表，怎样才能一起核对？', ownReply='两家店记预约时，用的门店编号能对上吗？';
 await original.fill(ownComment);
 const explicit=await invoke('reply_preview',byCategory);
 assert.equal(explicit.category,'clarify');assert.equal(explicit.categoryName,'需求澄清');
 await page.getByText('试写采用「需求澄清」。',{exact:true}).waitFor();
 assert.equal(await phraseInput.inputValue(),explicit.text);
 await phraseInput.fill(ownReply);
 const sample=await invoke('phrase_save',page.getByRole('button',{name:'存为我的范例',exact:true}));
 assert.ok(sample.id);assert.equal(sample.profileId,'x-fixture');assert.equal(sample.category,'clarify');
 await personal.getByText(ownReply,{exact:true}).waitFor();
 assert.ok((await diskState()).replySamples.some(s=>s.id===sample.id&&s.text===ownReply&&s.scene==='other'));
 const switchAccount=name=>invoke('profile_select',page.locator('.account-row').filter({hasText:name}));
 await switchAccount('抖音测试账号');await page.getByText('当前范例账号 · 抖音测试账号',{exact:true}).waitFor();
 assert.equal(await personal.count(),0);assert.equal(await original.inputValue(),'');assert.equal(await phraseInput.inputValue(),'');
 await switchAccount('小红书测试账号');
 await personal.getByRole('button',{name:'选用',exact:true}).click();
 assert.equal(await original.inputValue(),ownComment);assert.equal(await phraseInput.inputValue(),ownReply);
 const referenced=await invoke('reply_preview',byCategory);assert.equal(referenced.sampleCount,1);
 await page.getByText('试写采用「需求澄清」，参考了 1 条我的范例。',{exact:true}).waitFor();
 const removed=await invoke('phrase_remove',personal.getByRole('button',{name:/移除范例/}));
 assert.equal(removed.removed,true);await personal.waitFor({state:'detached'});
 assert.ok(!(await diskState()).replySamples.some(s=>s.id===sample.id));
 assert.equal((await diskState()).drafts.length,0);
 checks.push('desktop model preview and category feedback; save, select, reference and delete a persisted sample under its own account');
 await page.getByRole('button',{name:'获客工作台',exact:true}).click();
 const leadInput=page.getByRole('textbox',{name:'给测试商户的回复',exact:true});const oldDraft=await leadInput.inputValue();
 const trigger=page.locator('.lead-actions').getByRole('button',{name:'选用话术'});const tabButton=page.getByRole('button',{name:/^意向用户 1$/});
 const tabPosition=await position(tabButton);
 await trigger.click();await page.getByRole('heading',{name:'给测试商户的草稿'}).waitFor();
 assert.equal(await phraseInput.inputValue(),oldDraft);await phraseInput.fill('不会带回去的改写');
 await page.getByRole('button',{name:'返回原处'}).click();assert.equal(await leadInput.inputValue(),oldDraft);
 await trigger.click();await phraseInput.fill('账号 A 尚未采用的内容。');
 await switchAccount('抖音测试账号');
 await page.getByRole('heading',{name:'试写回复',exact:true}).waitFor();
 assert.equal(await original.inputValue(),'');assert.equal(await phraseInput.inputValue(),'');
 assert.equal(await page.getByRole('button',{name:'带回草稿',exact:true}).count(),0);
 assert.ok(await page.getByRole('button',{name:'存为我的范例',exact:true}).isDisabled());
 await switchAccount('小红书测试账号');await page.getByRole('button',{name:'获客工作台',exact:true}).click();
 assert.equal(await leadInput.inputValue(),oldDraft);
 await trigger.click();assert.equal(await original.inputValue(),'想做个预约小程序，三家店都能用吗？');
 assert.ok(await original.evaluate(el=>el.readOnly));
 await page.locator('.phrase-example').first().getByRole('button').click();
 const inContext=await invoke('reply_preview',preview);
 assert.equal(inContext.category,'clarify');await page.getByText('试写采用「需求澄清」。',{exact:true}).waitFor();
 await phraseInput.fill('三家门店要共用会员余额吗？');
 await page.getByRole('button',{name:'带回草稿'}).click();assert.equal(await leadInput.inputValue(),'三家门店要共用会员余额吗？');
 await app.evaluate(()=>globalThis.rpaTest.service.changed());await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='选用话术');
 assert.deepEqual(await position(tabButton),tabPosition);
 assert.equal(await app.evaluate(()=>globalThis.rpaTest.store.data.drafts.length),0);
 checks.push('cancel preserves draft; apply returns to the same lead, control and scroll position without sending');
 await goLibrary.click();

 await app.evaluate(({BrowserWindow})=>{const w=globalThis.rpaTest.window;w.setMinimumSize(300,600);w.setContentSize(390,844);});
 await page.waitForFunction(()=>innerWidth===390);
 await kinds.getByRole('button',{name:'提问钩子',exact:true}).click();
 await page.locator('.phrase-examples > article').first().getByRole('button').click();
 await original.fill('今天碰上几件不顺的事，有点难过。');
 const mobile=await invoke('reply_preview',preview);
 assert.equal(mobile.category,'empathy');assert.equal(mobile.categoryName,'情感共鸣');
 await page.getByText('试写采用「情感共鸣」。',{exact:true}).waitFor();
 assert.equal(await phraseInput.inputValue(),mobile.text);
 observed.preview={desktop:firstPreview.categoryName,selected:explicit.categoryName,matchedAccountSamples:referenced.sampleCount,
  mobile:mobile.categoryName,mobileWidth:await page.evaluate(()=>innerWidth)};
 await page.locator('.phrase-editor [role="status"]').scrollIntoViewIfNeeded();
 await page.screenshot({path:path.join(dir,'phrases-narrow.png')});
 await phraseInput.fill('这几件事凑在一起，确实挺难熬。');
 const mobileSample=await invoke('phrase_save',page.getByRole('button',{name:'存为我的范例',exact:true}));
 await personal.getByRole('button',{name:'选用',exact:true}).waitFor();
 await phraseInput.fill('临时改写');
 await personal.getByRole('button',{name:'选用',exact:true}).click();
 assert.equal(await phraseInput.inputValue(),mobileSample.text);
 await invoke('phrase_remove',personal.getByRole('button',{name:/移除范例/}));await personal.waitFor({state:'detached'});
 assert.ok(!(await diskState()).replySamples.some(row=>row.id===mobileSample.id));
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.ok((await phraseInput.boundingBox()).width<390);
 await page.getByRole('button',{name:'切换账号侧栏'}).click();
 await page.getByRole('button',{name:'获客工作台',exact:true}).click();await leadInput.waitFor();
 await page.screenshot({path:path.join(dir,'acquisition-narrow.png')});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 checks.push('390px automatic preview, saved sample selection and removal, menu return and business results without document overflow');

 await app.evaluate(({BrowserWindow})=>globalThis.rpaTest.window.setSize(1400,900));
 await page.waitForFunction(()=>innerWidth>1200);
 await app.evaluate(async()=>{
   const {store,service}=globalThis.rpaTest;
   const source=store.data.acquisition.posts[0];
   for(let i=0;i<23;i++)store.data.acquisition.posts.push({...source,id:'fixture-'+i,title:'门店问题 '+i,comments:[]});
   await store.save();service.changed();
 });
 await page.getByRole('button',{name:/^相关帖子 24$/}).click();
 const viewport=page.locator('.result-pane');await viewport.evaluate(el=>{el.scrollTop=520});
 const priorScroll=await viewport.evaluate(el=>el.scrollTop);assert.ok(priorScroll>150);
 assert.ok((await page.locator('.scope-picker .el-select__selected-item').allTextContents()).some(t=>t.includes('小红书 + 抖音')));await page.locator('.scope-picker .el-select__wrapper').click();await page.getByRole('option',{name:/双平台/}).click();
 let receive,releaseSearch;const started=new Promise(resolve=>{receive=resolve});const release=new Promise(resolve=>{releaseSearch=resolve});
 await page.route('**/api/tool',async route=>{
   const request=route.request().postDataJSON();
   if(request.name!=='campaign_search')return route.continue();
   receive(request.arguments);await release;
   await route.fulfill({json:{ok:true,result:{posts:2,platforms:[{platform:'xhs',posts:1,status:'completed'},{platform:'douyin',posts:1,status:'completed'}]}}});
 });
 await page.getByRole('button',{name:'开始搜索',exact:true}).click();
 const args=await started;assert.equal(args.profileId,'x-fixture');assert.equal(args.parallelProfileId,'d-fixture');
 const stay=page.getByRole('button',{name:/^意向用户 1$/});await stay.click();
 const stable=await position(stay);releaseSearch();
 await page.getByText(/小红书 1 篇 · 已完成.*抖音 1 篇 · 已完成/).waitFor();
 assert.equal(await stay.getAttribute('aria-pressed'),'true');assert.deepEqual(await position(stay),stable);
 await page.getByRole('button',{name:/^相关帖子 24$/}).click();assert.equal(await viewport.evaluate(el=>el.scrollTop),priorScroll);
 checks.push('search UI supplies two distinct profile IDs; delayed completion preserves open tab, button position and deep list scroll');
 const visibility=await app.evaluate(()=>globalThis.rpaTest.browser.bounds.visible);assert.equal(visibility,false);checks.push('embedded browser stays hidden in business view');
 await stay.click();
 const leadDraft=await invoke('lead_draft',page.getByRole('button',{name:'生成短回复',exact:true}));
 assert.equal(leadDraft.category,'clarify');assert.equal(leadDraft.categoryName,'需求澄清');
 await page.getByText('已按「需求澄清」生成短回复，可继续修改',{exact:true}).waitFor();
 assert.equal(await leadInput.inputValue(),leadDraft.text);
 const drafted=(await diskState()).acquisition.leads[0];
 assert.equal(drafted.replyCategory,leadDraft.category);assert.equal(drafted.replyText,leadDraft.text);
 const auto=page.getByRole('button',{name:'自动回复此条',exact:true});
 const foreground=()=>app.evaluate(async()=>{
  const {browser,service}=globalThis.rpaTest;
  return {url:(await browser.get(service.profile('x-fixture'))).wc.getURL(),active:browser.active,visible:browser.bounds.visible};
 });
 const originalPage=await foreground();
 await auto.click();await page.locator('.lead-confirm').getByRole('button',{name:'取消',exact:true}).click();
 await auto.waitFor();
 assert.equal(issued.filter(i=>i.name==='lead_auto_reply').length,0);assert.equal((await diskState()).drafts.length,0);
 await auto.click();await page.screenshot({path:path.join(dir,'lead-auto-confirm.png')});
 const delivery=await invoke('lead_auto_reply',page.getByRole('button',{name:'确认自动回复',exact:true}));
 if(delivery.status!=='confirmed'){
  const layout=await app.evaluate(async()=>{
   const {service}=globalThis.rpaTest,profile=service.profile('x-fixture'),browser=service.backgroundReplies.browser;
   const {view,worker}=await browser.get(profile);
   return {bounds:browser.bounds,view:(view||worker).getBounds(),dom:await browser.evaluate(profile,()=>({
    viewport:[innerWidth,innerHeight], controls:[...document.querySelectorAll('button,textarea')].map(el=>{
     const box=el.getBoundingClientRect(),hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
     return {kind:el.id||el.className||el.tagName,rect:[box.x,box.y,box.width,box.height].map(Math.round),hit:hit?.id||hit?.className||hit?.tagName};
    })
   }))};
  });
  assert.fail('Fixture delivery '+delivery.status+' '+delivery.error+' '+JSON.stringify(layout));
 }
 assert.equal(delivery.status,'confirmed');assert.equal(delivery.category,'clarify');assert.equal(delivery.categoryName,'需求澄清');
 await page.locator('.lead-confirm').getByText('已核实发送',{exact:true}).waitFor();
 const stored=await diskState(),lead=stored.acquisition.leads[0];
 assert.equal(lead.replyCategory,'clarify');assert.equal(lead.status,'已回复');assert.equal(lead.replyStatus,'confirmed');
 assert.equal(stored.drafts.length,1);assert.equal(stored.drafts[0].text,lead.replyText);assert.equal(stored.drafts[0].commentId,lead.commentId);
 const childCount=await app.evaluate(async()=>{
  const {service}=globalThis.rpaTest;
  const after=await service.backgroundReplies.browser.read(service.profile('x-fixture'));
  return after.comments.filter(c=>c.parent_id==='a'&&c.author_id==='fixture-self').length;
 });
 assert.equal(childCount,1);assert.deepEqual(await foreground(),originalPage);
 assert.ok(await auto.isDisabled());assert.equal(issued.filter(i=>i.name==='lead_auto_reply').length,1);
 observed.delivery={cancelledRequests:0,confirmedRequests:issued.filter(i=>i.name==='lead_auto_reply').length,verifiedChildren:childCount,
  category:delivery.category,categoryName:delivery.categoryName,persistedStatus:lead.replyStatus,foregroundPreserved:true};
 await page.screenshot({path:path.join(dir,'lead-auto-delivered.png')});
 checks.push('lead draft returns and persists its matched category; cancelling sends zero, confirming sends one local DOM reply and persists the verified ledger');
 await app.evaluate(async()=>{
  const {browser,service}=globalThis.rpaTest;
  const {ses}=await browser.get(service.profile('x-fixture'));
  ses.protocol.unhandle('https');
  ses.protocol.handle('https',()=>new Response('<!doctype html><meta charset="utf-8"><main id="userPageContainer"><div class="user-info"><div class="user-name">测试商户</div><span class="user-redId">小红书号：00012345</span></div></main>',{headers:{'Content-Type':'text/html; charset=utf-8'}}));
 });
 await page.getByRole('columnheader',{name:'可搜索账号',exact:true}).waitFor();
 const accounts=await invoke('customer_accounts',page.getByRole('button',{name:'读取平台账号',exact:true}));
 assert.equal(accounts.resolved,1);
 await page.locator('.customer-row .customer-identifier').getByText('00012345',{exact:true}).waitFor();
 assert.deepEqual(await foreground(),originalPage);
 const customerSearch=page.getByRole('textbox',{name:'筛选当前列表',exact:true});
 await customerSearch.fill('00012345');assert.equal(await page.locator('.customer-row').count(),1);
 const searchableExport=await invoke('customer_export',page.getByRole('button',{name:'导出客户表',exact:true}));
 assert.equal(searchableExport.count,1);assert.equal(searchableExport.leadCount,1);
 await page.getByRole('button',{name:'清除筛选',exact:true}).click();
 observed.publicAccount={account:'00012345',resolved:accounts.resolved,foregroundPreserved:true,exportedCustomers:searchableExport.count};
 checks.push('real independent browser reads public account label, leading zeros render and search/export match without moving the foreground browser');
 const customerToggle=page.getByRole('button',{name:'展开测试商户的客户详情',exact:true});
 if(await customerToggle.count())await customerToggle.click();
 const accountRead=page.getByRole('button',{name:'读取账号 · 测试商户',exact:true});
 await accountRead.scrollIntoViewIfNeeded();
 const beforeRead=await accountRead.boundingBox();
 const reread=await invoke('customer_accounts',accountRead);
 assert.equal(reread.resolved,1);
 const afterRead=await accountRead.boundingBox();assert.ok(Math.abs(beforeRead.y-afterRead.y)<2);
 await page.setViewportSize({width:390,height:844});
 assert.ok(await page.locator('.customer-table-scroll').isVisible());
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 checks.push('per-customer public account reread keeps its button position and 390px table stays locally scrollable');
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({ok:true,checks,evidence:dir}));
}catch(e){
 console.error(e);failure=e.message;process.exitCode=1;
 if(app){const page=await app.firstWindow();await page.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});console.error('Evidence:',dir);}
}finally{await fs.writeFile(path.join(dir,'results.json'),JSON.stringify({checks,observed,passed:!process.exitCode,failure},null,2));await app?.close();await new Promise(resolve=>gateway.close(resolve));}
