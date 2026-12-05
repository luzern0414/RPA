import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {journeyFixture} from './journey-fixture.mjs';
import {topicPresets} from '../src/topic-presets.mjs';

const root=await fs.realpath('.cache');
const dir=await fs.mkdtemp(path.join(root,'topic-discovery-'));
const checks=[], submissions=[], loaded=Promise.withResolvers();
const newTopics=[
 {name:'民宿布草交接',query:'民宿布草洗涤费用',yes:'民宿月底怎样核算布草的洗涤费用',no:'医院布草的洗涤费用明细'},
 {name:'花店订单配送',query:'花店配送费用',yes:'花店同城配送，费用怎么算',no:'蛋糕店同城配送费用'},
 {name:'会议室预约管理',query:'会议室预约流程',yes:'会议室预约的整个过程',no:'会议结束后才看到办公室预约的整个过程'},
 {name:'烘焙原料损耗',query:'烘焙原料验收流程',yes:'今天带你看烘焙原料验收全过程',no:'烘焙原料验收完成，记录搬家全过程'},
 {name:'书店库存盘点',query:'书店盘点软件',yes:'书店的同行用过吗？#盘点系统 #书店管理软件',no:'书店装修安排上了 #盘点系统 #书店管理软件'},
];
let fixture,browser;
try {
  fixture=await journeyFixture(dir);
  const {api,service,store}=fixture;
  store.data.acquisition.campaigns.push({id:'manual-only',name:'剧院设备',industry:'剧院',goal:'了解设备需求',keywords:[],searches:[]});
  service.browser.searchPlatformPage=async (profile,query,signal,options,onActivity)=>{
    if(query==='剧院耳机借用登记'){
      submissions.push({platform:profile.platform,query});
      const title='剧院怎样登记耳机借用记录';
      return {source:'live_browser_dom',url:'https://www.xiaohongshu.com/search_result?keyword='+encodeURIComponent(query),
        searchState:'results',searchAction:'button',
        posts:[{title,description:title,url:'https://www.xiaohongshu.com/explore/'+'a'.repeat(24)}],comments:[]};
    }
    const index=newTopics.findIndex(t=>t.query===query);
    if(index>=0){
      const t=newTopics[index];
      return {source:'live_browser_dom',url:'https://www.douyin.com/search/'+encodeURIComponent(query),searchState:'results',searchAction:'button',
        posts:[t.no,t.yes,t.yes].map((title,i)=>({title,description:title,url:'https://www.douyin.com/video/73100000000000004'+index+Number(i>0)})),comments:[]};
    }
    submissions.push({platform:profile.platform,query});
    if(submissions.length===1){
      onActivity({stage:'form_loading'});onActivity({stage:'form_loading'});await loaded.promise;onActivity({stage:'submitted',method:'button'});
    }
    if(submissions.length===3){
      throw Object.assign(new Error('平台跳转后未打开本次关键词的结果页。'),{code:'search_navigation_failed'});
    }
    const matched=submissions.length===1;
    return {source:'live_browser_dom',url:'https://www.douyin.com/search/'+encodeURIComponent(query),
      title:'隔离搜索',text:'',comments:[],searchAction:'button',searchState:matched?'results':'unmatched',
      posts:matched?[{title:'咖啡店选址客流怎么看',url:'https://www.douyin.com/video/7310000000000000321'}]:[],
      quality:{observedPosts:6,observedMatched:matched?1:0,...(matched?{observedUnreadable:2}:{})}};
  };
  const installed=await fs.access(chromium.executablePath()).then(()=>true,()=>false);
  browser=await chromium.launch({channel:installed?'chromium':'msedge'});
  const page=await browser.newPage({viewport:{width:1280,height:860}});
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(api.uiUrl);
  await page.getByRole('textbox',{name:'用户名',exact:true}).fill('topic-test');
  await page.getByRole('textbox',{name:'密码',exact:true}).fill('topic-fixture-only');
  await page.getByRole('textbox',{name:'确认密码',exact:true}).fill('topic-fixture-only');
  await page.getByRole('button',{name:'创建并登录'}).click();

  await page.getByRole('button',{name:'主题模板',exact:true}).click();
  const catalogue=page.getByRole('dialog',{name:'获客主题模板'});
  await catalogue.waitFor();
  assert.equal(await catalogue.locator('.journey-preset-list>li').count(),topicPresets.length);
  for(const t of newTopics){
    const add=catalogue.getByRole('button',{name:'添加'+t.name,exact:true});await add.click();
    await add.getByText('已添加',{exact:true}).waitFor();
  }
  const property=catalogue.getByRole('button',{name:'添加物业报修工单',exact:true});
  await property.click();
  await property.getByText('已添加',{exact:true}).waitFor();
  const savedProperty=store.data.acquisition.campaigns.find(c=>c.presetId==='property-repairs');
  assert.ok(savedProperty.keywords.some(word=>word.query==='物业报修单'));
  const add=catalogue.getByRole('button',{name:'添加咖啡店选址',exact:true});
  await add.click({trial:true});
  const before=await add.boundingBox();
  await add.click();
  await add.getByText('已添加',{exact:true}).waitFor();
  assert.ok(await add.isDisabled());
  assert.deepEqual(await add.boundingBox(),before);
  await page.setViewportSize({width:390,height:860});
  assert.ok(await catalogue.evaluate(dialog=>dialog.getBoundingClientRect().width<=innerWidth));
  await catalogue.getByRole('button',{name:'关闭',exact:true}).click();
  await catalogue.waitFor({state:'hidden'});
  checks.push('主题模板添加幂等，反馈位置稳定，窄屏对话框无横溢');

  const settingsButton=page.getByRole('button',{name:'主题设置',exact:true});
  const settingsDialog=page.getByRole('dialog',{name:'主题设置',exact:true});
  async function selectWord(query){
   await settingsButton.click();
   await settingsDialog.getByRole('combobox',{name:'搜索关键词'}).click();
   await page.getByRole('option',{name:query,exact:true}).click();
   await settingsDialog.getByRole('button',{name:'保存',exact:true}).click();
   await settingsDialog.waitFor({state:'hidden'});
  }

  for(const t of newTopics){
    await page.getByRole('textbox',{name:'筛选主题'}).fill(t.query);
    await page.getByRole('button',{name:t.name,exact:true}).click();
    await page.locator('.topic-collection-toolbar .el-select').click();
    await page.getByRole('option',{name:/^仅抖音/}).click();
    await selectWord(t.query);
    await page.getByRole('button',{name:'获取帖子',exact:true}).click();
    await page.getByRole('status').filter({hasText:'获取完成'}).first().waitFor();
    const topic=store.data.acquisition.campaigns.find(c=>c.name===t.name),s=topic.searches.at(-1);
    assert.deepEqual([s.query,s.observedPosts,s.observedMatched,s.posts],[t.query,2,1,1]);
    assert.deepEqual(store.data.acquisition.posts.filter(p=>p.campaignIds?.includes(topic.id)).map(p=>p.title),[t.yes]);
    await page.getByRole('button',{name:'全部主题',exact:true}).click();
  }
  checks.push('民宿、花店、会议室、烘焙和书店主题从模板添加并按备选词读取，重复卡片和偏题卡片未进入帖子列表');

  await page.getByRole('textbox',{name:'筛选主题'}).fill('咖啡店商圈选址');
  const card=page.locator('.journey-theme-entry').filter({hasText:'咖啡店选址'});
  await card.click();
  await page.locator('.topic-collection-toolbar .el-select').click();
  await page.getByRole('option',{name:/^仅抖音/}).click();
  const run=page.getByRole('button',{name:'获取帖子',exact:true});
  for (const [query,label] of [['咖啡店选址客流','获取完成'],['咖啡店商圈选址','搜索完成，未找到相关帖子'],['咖啡店怎么选址','获取失败']]) {
    await selectWord(query);
    await run.click();
    if(query==='咖啡店选址客流'){
      await page.getByText('等待首页加载',{exact:true}).waitFor();
      const live=page.locator('.acquisition-progress[data-status="running"]');
      assert.equal(await live.getByText('等待首页加载',{exact:true}).count(),1);
      assert.equal(await page.getByText('等待读取结果',{exact:true}).count(),1);
      assert.equal(await page.getByText('尚未获取帖子',{exact:true}).count(),0);
      assert.equal(await live.locator('.ap-feed li[data-type="query"]').count(),1);
      assert.equal(await live.locator('.ap-row-clock[data-active="true"][data-operation="搜索帖子"]').count(),1);
      loaded.resolve();
      checks.push('等待首页加载只更新一条关键词明细，并保持同一步骤计时');
    }
    await page.getByRole('status').filter({hasText:label}).first().waitFor();
  }
  assert.deepEqual(submissions,['咖啡店选址客流','咖啡店商圈选址','咖啡店怎么选址'].map(query=>({platform:'douyin',query})));
  const coffee=store.data.acquisition.campaigns.filter(c=>c.name==='咖啡店选址');
  assert.equal(coffee.length,1);
  const historyId='legacy-blocked-search',query='咖啡店租金预算',when=new Date().toISOString();
  coffee[0].searches.push({query,platform:'douyin',batchId:historyId,status:'blocked',reason:'verification_required',at:when});
  store.data.acquisition.history.unshift({id:historyId,kind:'search',startedAt:when,campaignIds:[coffee[0].id],status:'blocked',postIds:[],
   platforms:[{query,platform:'douyin',status:'blocked',message:'平台要求完成安全验证',searchCounts:{query,candidates:525,matched:0,unreadable:86}}]});
  service.changed();
  checks.push('首页按已保存关键词查找主题，实际搜索提交选中平台和关键词');

  await page.locator('.journey-tabs').getByRole('button',{name:/^获取记录/}).click();
  const records=page.getByRole('region',{name:'按日获取记录'});
  const miss=records.locator('.journey-trials li').filter({hasText:'咖啡店商圈选址'});
  await miss.getByText('有候选，未命中',{exact:true}).waitFor();
  await miss.getByText('候选 6 篇 · 相关 0 篇',{exact:true}).waitFor();
  const match=records.locator('.journey-trials li').filter({hasText:'咖啡店选址客流'});
  await match.getByText('候选 6 篇 · 相关 1 篇 · 待判断 2 篇',{exact:true}).waitFor();
  await match.getByText('收录 1 篇',{exact:true}).waitFor();
  const failed=records.locator('.journey-trials li').filter({hasText:'咖啡店怎么选址'});
  await failed.getByText('平台跳转后未打开本次关键词的结果页。',{exact:true}).waitFor();
  assert.equal(await failed.locator('.trial-counts').innerText(),await failed.locator('.trial-counts span').last().innerText());
  const blocked=records.locator('.journey-trials li').filter({hasText:query});
  await blocked.getByText('需要处理',{exact:true}).waitFor();
  await blocked.getByText('候选 525 篇 · 相关 0 篇 · 待判断 86 篇',{exact:true}).waitFor();
  assert.equal(await blocked.getByText(/^收录/).count(),0);
  for(const width of [390,760,1280]){
    await page.setViewportSize({width,height:860});
    assert.ok(await records.evaluate(element=>element.scrollWidth<=element.clientWidth+1),String(width));
  }
  await records.getByRole('button',{name:'1 帖子',exact:true}).click();
  assert.match(await page.locator('.journey-post-title').first().innerText(),/咖啡店选址客流/);
  await page.getByRole('button',{name:'全部主题',exact:true}).click();
  const filter=page.getByRole('textbox',{name:'筛选主题'});
  await filter.fill('剧院设备');
  await page.locator('.journey-theme-entry').filter({hasText:'剧院设备'}).click();
  await page.locator('.topic-collection-toolbar .el-select').click();
  await page.getByRole('option',{name:/^仅小红书/}).click();
  await settingsButton.click();
  await settingsDialog.getByRole('textbox',{name:'主题名称'}).fill('剧院设备借用');
  await settingsDialog.getByRole('textbox',{name:'主题关键词'}).fill('剧院耳机借用登记\n剧院耳机借用登记');
  const manual=settingsDialog.getByRole('combobox',{name:'搜索关键词'});
  await manual.fill('剧院耳机借用登记');
  await page.getByRole('option',{name:'剧院耳机借用登记',exact:true}).click();
  await settingsDialog.getByRole('button',{name:'保存',exact:true}).click();
  await page.getByRole('heading',{name:'剧院设备借用',exact:true}).waitFor();
  const persisted=JSON.parse(await fs.readFile(path.join(dir,'state.json'),'utf8')).acquisition.campaigns.find(c=>c.id==='manual-only');
  assert.deepEqual([persisted.name,persisted.keywords.map(w=>w.query)],['剧院设备借用',['剧院耳机借用登记']]);
  await run.click();
  const manualProgress=page.locator('.acquisition-progress[data-status]:not([data-status="running"]):not([data-status="queued"])');
  await manualProgress.waitFor();
  assert.equal(await manualProgress.getAttribute('data-status'),'completed');
  assert.deepEqual(submissions.at(-1),{platform:'xhs',query:'剧院耳机借用登记'});
  const lastManual=store.data.acquisition.campaigns.find(c=>c.id==='manual-only').searches.at(-1);
  assert.deepEqual([lastManual.query,lastManual.posts],['剧院耳机借用登记',1]);
  checks.push('无已保存词的主题支持手动输入，按原词提交并保留获取记录');
  assert.deepEqual(errors,[]);
  checks.push('获取记录回读逐词候选、命中、收录和原帖，三种宽度无横溢');
  console.log(JSON.stringify({checks,submissions}));
}finally{
  loaded.resolve();
  await browser?.close();
  await fixture?.close();
  const target=await fs.realpath(dir);
  if(path.dirname(target)!==root||!path.basename(target).startsWith('topic-discovery-'))throw Error('Unexpected test directory');
  await fs.rm(target,{recursive:true,force:true,maxRetries:4,retryDelay:120});
}
