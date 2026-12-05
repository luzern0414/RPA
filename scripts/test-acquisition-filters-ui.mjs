import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {startServer} from '../src/server.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const postCategories = ['产品介绍','问题解决','营销推广','测评对比','案例分享','经验科普','需求求助','行业资讯','其他内容'];
const leadCategories = ['了解产品','方案咨询','价格咨询','选型比较','预约试用','购买下单','定制开发','售后咨询','其他意向'];

function sampleState() {
  const posts = [], leads = [];
  for (let i = 0; i < 52; i++) {
    const serial = String(i + 1).padStart(2,'0');
    const platform = Math.floor(i / 2) % 2 === 0 ? 'xhs' : 'douyin';
    const id = platform + ':sample-' + serial;
    const category = ['产品介绍','问题解决','营销推广','案例分享','待分类'][i % 5];
    const customer = ['价格咨询','方案咨询','了解产品','待分类','定制开发'][i % 5];
    const ms = Date.UTC(2026,10,28) - ((i * 17) % 53) * 3600000;
    const rootTime = i === 36 ? null : new Date(ms).toISOString();
    const comment = {id:'root',author:'测试商户 '+serial,text:'门店 '+serial+' 咨询线上预约',publishedAt:rootTime,
      sortTime:rootTime ? ms : null,commentCategory:i < 37 ? customer : '待分析'};
    const child = {id:'reply',parent_id:'root',author:'测试读者 '+serial,text:'第 '+serial+' 篇作品的回复',
      publishedAt:new Date(ms+600000).toISOString(),sortTime:ms+600000,commentCategory:i % 2 ? '同行推广' : '非意向互动'};
    posts.push({id,title:'门店预约 '+serial,platform,contentCategory:category,keywords:['预约',i % 2 ? '经营' : '系统'],
      campaignIds:['main'],comments:[comment,child],coverage:{message:'已读到末页',roots:1,replies:1}});
    if (i < 37) {
      leads.push({id:'lead-'+serial,postId:id,commentId:comment.id,campaignIds:['main'],author:comment.author,
        platform,comment:comment.text,need:i % 2 ? '咨询门店' : '预约 Service',intent:i % 2 ? '需要了解' : '明确需求',
        status:['待跟进','已联系','暂不跟进','已回复'][Math.floor(i/2) % 4],customerCategory:customer,
        commentPublishedAt:rootTime,firstSeenAt:new Date(Date.UTC(2026,10,29)+i * 60000).toISOString(),replyText:'请问是门店预约吗？'});
    }
  }
  // Public lead snapshots arrive in original-comment order. Capture dates deliberately follow a different order.
  leads.sort((a,b) => (Date.parse(b.commentPublishedAt)||0) - (Date.parse(a.commentPublishedAt)||0));
  posts.push({...posts[0],id:'other-post',title:'其他计划的作品',comments:[],campaignIds:['other']});
  leads.push({...leads[0],id:'other-lead',postId:'other-post',author:'其他计划的商户',campaignIds:['other']});
  const customers = leads.map((l,i) => {
    const authorId = (l.platform === 'xhs' ? 'xhs-user-' : 'douyin-user-') + (10000+i);
    return {id:'customer-'+l.id,platform:l.platform,author:l.author,authorId,
      xhsUserId:l.platform === 'xhs' ? authorId : null,xhsNumber:l.platform === 'xhs' && i % 3 === 0 ? '000'+(20700+i) : null,
      publicAccount:l.platform==='xhs'?(i%3===0?'000'+(20700+i):null):'DY_PUBLIC_'+(10000+i),
      douyinNumber:l.platform==='douyin'?'DY_PUBLIC_'+(10000+i):null,
      authorURL:l.platform === 'xhs' ? 'https://www.xiaohongshu.com/user/profile/'+authorId : null,
      leadIds:[l.id],campaignIds:l.campaignIds,status:l.status,followups:[]};
  });
  return {
    profiles:[{id:'fixture',name:'测试账号',platform:'xhs',temporary:false}],activeProfileId:'fixture',
    ai:{configured:true,model:'local-fixture'},collector:{available:false},snapshots:{},drafts:[],runs:[],logs:[],
    acquisition:{campaigns:[{id:'main',industry:'美容院',goal:'预约管理',keywords:[]},{id:'other',industry:'另一计划',goal:'独立统计',keywords:[]}],
      posts,leads,customers,jobs:[],categoryOptions:{posts:postCategories,leads:leadCategories},
      categorization:{status:'partial',pendingPosts:10,pendingLeads:7,message:'上次分类未完成，可继续处理。'}}
  };
}

const state = sampleState();
const calls = [];
const receipts = new Map();
let loseFollowupResponse = false;
const service = new EventEmitter();
service.state = () => state;
service.call = async (name,args) => {
  calls.push({name,args});
  if (name === 'lead_export') return {count:state.acquisition.leads.length,path:'测试导出.csv'};
  if (name === 'customer_export') return {count:1,leadCount:2,followupCount:1,path:'筛选客户.xlsx'};
  if (name === 'customer_followup') {
    if (receipts.has(args.requestId)) return receipts.get(args.requestId);
    const c = state.acquisition.customers.find(x => x.id === args.customerId);
    const event = {id:'ev-'+args.requestId,at:new Date().toISOString(),type:args.status?'status':'note',status:args.status || null,text:args.text || ''};
    if (args.status) c.status = args.status;
    c.followups.unshift(event); receipts.set(args.requestId,event); service.emit('changed');
    if (loseFollowupResponse) {loseFollowupResponse = false;throw Error('测试回执中断，请重试');}
    return event;
  }
  if (name === 'acquisition_categorize') {
    for (const post of state.acquisition.posts) {
      if (post.contentCategory === '待分类') post.contentCategory = '需求求助';
      for (const comment of post.comments) if (comment.commentCategory === '待分类') comment.commentCategory = '预约试用';
    }
    for (const lead of state.acquisition.leads) if (lead.customerCategory === '待分类') lead.customerCategory = '预约试用';
    state.acquisition.categorization = {status:'completed',pendingPosts:0,pendingLeads:0,message:'分类已完成'};
    service.emit('changed');
    return state.acquisition.categorization;
  }
  throw Error('隔离用例未实现操作 '+name);
};

async function run() {
  const server = await startServer(service,path.join(root,'ui'),{port:0});
  const dir = path.join(root,'test-results','acquisition-filters-'+Date.now());
  const temp = path.join(dir,'temp');
  await fs.mkdir(temp,{recursive:true});
  for (const key of ['TEMP','TMP','TMPDIR']) process.env[key] = temp;
  let browser, page, failure;
  const checks = [], errors = [];
  try {
    const hasChromium = await fs.access(chromium.executablePath()).then(() => true, () => false);
    browser = await chromium.launch(hasChromium ? {channel:'chromium'} : {channel:'msedge'});
    page = await browser.newPage({viewport:{width:1400,height:900}});
    page.setDefaultTimeout(6000);
    page.on('pageerror',e => errors.push(e.message));
    await page.goto(server.uiUrl);
    const group = page.getByRole('group',{name:'结果视图'});
    const tab = name => group.getByRole('button',{name:new RegExp('^'+name+' ')});
    const input = page.getByRole('textbox',{name:'筛选当前列表',exact:true});
    const clear = page.getByRole('button',{name:'清除筛选',exact:true});
    const pane = page.locator('.result-pane');
    const summary = (n,total,unit) => page.getByText('匹配 '+n+' / '+total+' '+unit,{exact:true}).waitFor();
    async function choose(field,name) {
      await page.locator('.el-select__wrapper').filter({has:page.getByRole('combobox',{name:field,exact:true})}).click();
      await page.getByRole('option',{name,exact:typeof name === 'string'}).click();
      await page.locator('.el-select__popper:visible').first().waitFor({state:'hidden'});
    }
    async function category(field,label,n) {
      await choose(field,label+'（'+n+'）');
    }
    const pageIndex = n => pane.locator('.el-pager').getByText(String(n),{exact:true});
    const activePage = async n => assert.match(await pageIndex(n).getAttribute('class'),/is-active/);
    const capture = name => page.screenshot({path:path.join(dir,name+'.png'),animations:'disabled'});
    const current = state.acquisition;
    const mainPosts = current.posts.filter(p => p.campaignIds.includes('main'));
    const mainLeads = current.leads.filter(l => l.campaignIds.includes('main'));
    const rows = mainPosts.flatMap(post => post.comments.map(comment => ({post,comment})))
      .sort((a,b) => b.comment.sortTime-a.comment.sortTime);
    const postUnit = '篇帖子', commentUnit = '条评论', leadUnit = '位客户';
    await summary(52,52,postUnit);

    await pageIndex(3).click();
    assert.equal(await page.locator('.post-row').count(),4);
    await category('内容类型','问题解决',mainPosts.filter(p => p.contentCategory === '问题解决').length);
    let postSubset = mainPosts.filter(p => p.contentCategory === '问题解决');
    await summary(postSubset.length,52,postUnit);
    assert.equal(await page.locator('.post-title').first().innerText(),postSubset[0].title);
    await choose('帖子平台','抖音');
    postSubset = postSubset.filter(p => p.platform === 'douyin');
    await summary(postSubset.length,52,postUnit);
    assert.deepEqual(await page.locator('.post-title').allInnerTexts(),postSubset.map(p => p.title));
    await input.fill(postSubset[0].title);
    await summary(1,52,postUnit);
    await capture('posts-combined');
    await category('内容类型','行业资讯',0);
    await summary(0,52,postUnit);
    await page.getByRole('heading',{name:'没有匹配的帖子'}).waitFor();
    await clear.click(); await summary(52,52,postUnit);
    await choose('帖子平台','小红书');
    await summary(26,52,postUnit);
    await choose('帖子平台','全部平台'); await input.fill('门店'); await summary(52,52,postUnit);
    await pageIndex(2).click(); await activePage(2);
    checks.push('帖子跨页、类别与平台及关键词组合，零项类别可选，清除恢复首项');

    await tab('评论').click(); await summary(104,104,commentUnit);
    const comments = page.locator('.all-comments .collected-comment');
    assert.deepEqual(await comments.locator('p').allInnerTexts(),rows.slice(0,30).map(r => r.comment.text));
    await pageIndex(4).click(); await activePage(4);
    await choose('评论层级','回复'); await summary(52,104,commentUnit); await activePage(1);
    await category('评论类别','同行推广',26); await summary(26,104,commentUnit);
    const source = mainPosts[3];
    await choose('查看哪篇作品的评论',source.title+'（2 条）'); await summary(1,104,commentUnit);
    assert.equal(await comments.locator('blockquote').innerText(),source.comments[0].author+'：'+source.comments[0].text);
    assert.equal(await comments.locator('p').innerText(),source.comments[1].text);
    await input.fill(source.comments[1].author); await summary(1,104,commentUnit);
    await capture('comments-combined');
    await tab('意向用户').click(); await tab('评论').click(); await summary(1,104,commentUnit);
    assert.equal(await input.inputValue(),source.comments[1].author);
    await input.fill('无匹配评论'); await summary(0,104,commentUnit);
    await page.getByRole('heading',{name:'没有匹配的评论'}).waitFor();
    await clear.click(); await summary(104,104,commentUnit);
    await tab('相关帖子').click(); await activePage(2);
    const title = page.locator('.post-title').last();
    const origin = await title.innerText(); await title.click();
    const originButton = page.getByRole('button',{name:'查看全部已读评论',exact:true});
    await originButton.scrollIntoViewIfNeeded();
    const sourceScroll = await pane.evaluate(el => el.scrollTop);
    assert.ok(sourceScroll > 200);
    await originButton.click(); await summary(2,104,commentUnit);
    await page.getByRole('button',{name:'返回帖子列表'}).click(); await activePage(2);
    assert.equal(await title.innerText(),origin);
    assert.equal(await input.inputValue(),'门店');
    assert.equal(await pane.evaluate(el => el.scrollTop),sourceScroll);
    assert.ok(await originButton.evaluate(el => el === document.activeElement));
    checks.push('评论在全部作品中按原时间排序，跨页和三条件联动，重复评论 ID 的上级归属正确，帖子钻取返回恢复页码、焦点和滚动');

    await tab('意向用户').click(); await summary(37,37,leadUnit);
    const leads = page.locator('.customer-row'), authors = leads.locator('.customer-name');
    const detail = page.locator('.customer-detail');
    assert.deepEqual(await authors.allInnerTexts(),mainLeads.slice(0,16).map(l => l.author));
    await capture('customer-table-desktop');
    await pageIndex(3).click(); await activePage(3);
    assert.deepEqual(await authors.allInnerTexts(),mainLeads.slice(32).map(l => l.author));
    await leads.last().getByText('原评论时间未提供',{exact:true}).waitFor();
    const lead = mainLeads.find(l => l.platform === 'xhs' && l.status === '待跟进' && l.intent === '明确需求');
    await category('客户类别',lead.customerCategory,mainLeads.filter(l => l.customerCategory === lead.customerCategory).length);
    await choose('筛选跟进状态',lead.status); await choose('需求判断',lead.intent); await input.fill(' serVICE ');
    const subset = mainLeads.filter(l => l.customerCategory === lead.customerCategory && l.status === lead.status &&
      l.intent === lead.intent && l.need.includes('Service'));
    await summary(subset.length,37,leadUnit); assert.deepEqual(await authors.allInnerTexts(),subset.map(l => l.author));
    await capture('leads-combined');
    await leads.first().locator('.customer-toggle').click();
    await detail.getByRole('button',{name:'发送回复',exact:true}).click();
    await detail.getByRole('button',{name:'确认发送',exact:true}).waitFor();
    await input.fill('无匹配用户'); await summary(0,37,leadUnit);
    await input.fill(' serVICE '); await summary(subset.length,37,leadUnit);
    assert.equal(await page.getByRole('button',{name:'确认发送',exact:true}).count(),0);
    await tab('相关帖子').click(); await activePage(2);
    await tab('意向用户').click(); await summary(subset.length,37,leadUnit);
    assert.equal(await input.inputValue(),' serVICE ');
    await page.getByRole('button',{name:'导出全部线索'}).click();
    await page.getByText(/已导出 38 条/).waitFor(); assert.deepEqual(calls.at(-1),{name:'lead_export',args:{}});
    await clear.click(); await summary(37,37,leadUnit);
    checks.push('意向客户四条件组合、其他标签独立、缺失原时间排末尾，筛选使确认失效，导出全部保留跨计划兼容');

    await pageIndex(3).click();
    const savedLeads = current.leads;
    current.leads = mainLeads.slice(0,18); service.emit('changed');
    await summary(18,18,leadUnit); await activePage(2);
    assert.deepEqual(await authors.allInnerTexts(),mainLeads.slice(16,18).map(l => l.author));
    current.leads = savedLeads; service.emit('changed'); await summary(37,37,leadUnit);
    await pageIndex(1).click();
    await input.fill(lead.author); await summary(1,37,leadUnit);
    await leads.first().locator('.customer-toggle').click();
    const card = detail.locator('.lead-card');
    await card.getByRole('button',{name:'自动回复此条',exact:true}).click();
    await card.getByRole('button',{name:'确认自动回复',exact:true}).waitFor();
    const origComment = lead.comment; lead.comment += '（原文已更新）';service.emit('changed');
    await card.locator('blockquote').getByText(lead.comment,{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'确认自动回复',exact:true}).count(),0);
    lead.comment = origComment; service.emit('changed');
    await card.locator('blockquote').getByText(origComment,{exact:true}).waitFor();
    await card.getByRole('button',{name:'发送回复',exact:true}).click();
    await card.getByRole('button',{name:'确认发送',exact:true}).waitFor();
    state.profiles.push({id:'second-fixture',name:'另一测试账号',platform:'xhs',temporary:false});
    state.activeProfileId = 'second-fixture'; service.emit('changed');
    await card.getByRole('button',{name:'发送回复',exact:true}).waitFor();
    state.activeProfileId = 'fixture'; service.emit('changed'); await clear.click();
    assert.equal(calls.filter(i => ['lead_send','lead_auto_reply'].includes(i.name)).length,0);
    checks.push('线索异步收缩夹紧页码，更换账号或同 ID 原文变动使确认失效，发送请求为零');

    await tab('相关帖子').click(); await clear.click(); await pageIndex(3).click();
    const savedPosts = current.posts;
    current.posts = mainPosts.slice(0,27); service.emit('changed');
    await summary(27,27,postUnit); await activePage(2);
    assert.deepEqual(await page.locator('.post-title').allInnerTexts(),mainPosts.slice(24,27).map(p => p.title));
    current.posts = savedPosts; service.emit('changed'); await summary(52,52,postUnit);
    await tab('评论').click(); await clear.click(); await pageIndex(4).click();
    current.posts = mainPosts.slice(0,19); service.emit('changed');
    await summary(38,38,commentUnit); await activePage(2); assert.equal(await comments.count(),8);
    current.posts = savedPosts; service.emit('changed'); await summary(104,104,commentUnit);
    await choose('查看哪篇作品的评论',mainPosts.at(-1).title+'（2 条）');
    current.posts = mainPosts.slice(0,-1); service.emit('changed');
    await summary(0,102,commentUnit); await pane.getByText('已移出的作品（0 条）',{exact:true}).waitFor();
    await clear.click(); await summary(102,102,commentUnit);
    current.posts = savedPosts; service.emit('changed'); await summary(104,104,commentUnit);
    checks.push('帖子与评论异步收缩回至最后有效页，已选择的作品退场后可以清除并恢复全部评论');

    await page.setViewportSize({width:390,height:844});
    for (const [name,field,label] of [['意向用户','客户类别','待分类'],['评论','评论类别','待分析'],['相关帖子','内容类型','待分类']]) {
      await tab(name).click();
      if (await clear.isEnabled()) await clear.click();
      await choose(field,new RegExp('^'+label+'（'));
      await pane.locator('.el-tag').first().waitFor();
      await capture('narrow-'+({意向用户:'leads',评论:'comments',相关帖子:'posts'})[name]);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok(await pane.evaluate(el => el.scrollWidth <= el.clientWidth+1));
      assert.ok(await pane.locator('.filter-field').evaluateAll(items => items.every(el => el.getBoundingClientRect().right <= innerWidth)));
    }
    await page.getByText('上次分类未完成，可继续处理。',{exact:true}).waitFor();
    await page.getByRole('button',{name:'补充分类',exact:true}).click();
    await summary(0,52,postUnit); await page.getByText('分类已完成',{exact:true}).waitFor();
    assert.deepEqual(calls.at(-1),{name:'acquisition_categorize',args:{}});
    await clear.click(); await summary(52,52,postUnit);
    await choose('获客计划',/另一计划/); await summary(1,1,postUnit);
    await tab('意向用户').click(); await summary(1,1,leadUnit); assert.deepEqual(await authors.allInnerTexts(),['其他计划的商户']);
    checks.push('390px 三标签可选择并清除，页面与结果无横向溢出；补分类回执及零项更新，切换计划后分母正确');

    await choose('获客计划',/美容院/); await summary(37,37,leadUnit);
    const customer = current.customers.find(c => c.leadIds.includes(lead.id));
    const priorGroup = {...lead, id:'prior-group', postId:mainPosts[4].id, commentId:'source-two', need:'现场试用合同', intent:'需要了解',
      comment:'能安排现场试用合同吗？', customerCategory:'预约试用', commentPublishedAt:'2025-11-01T10:00:00Z'};
    const sameCategory = {...priorGroup, id:'third-group', postId:mainPosts[5].id, commentId:'source-three', comment:'第二个现场试用合同问题'};
    const otherPlan = {...priorGroup,id:'only-other-plan',postId:'other-post',campaignIds:['other'],comment:'另一计划内的原评论',
      commentPublishedAt:'2026-12-01T10:00:00Z'};
    current.leads = [...current.leads,priorGroup,sameCategory,otherPlan].sort((a,b) => (Date.parse(b.commentPublishedAt)||0) - (Date.parse(a.commentPublishedAt)||0));
    customer.leadIds = [otherPlan.id,lead.id,priorGroup.id,sameCategory.id];
    customer.campaignIds = ['main','other'];
    customer.followups = [{id:'unknown-date',at:null,type:'legacy',status:'已联系',text:'历史沟通，日期未提供',leadId:lead.id},
      {id:'other-plan-event',at:'2026-11-28T15:00:00Z',type:'reply',status:null,text:'另一计划的专属回复',leadId:otherPlan.id},
      {id:'retired-shared-id',at:'2026-11-28T14:00:00Z',type:'reply',status:null,text:'旧版本仅属于另一计划',leadId:lead.id,retiredSource:true,sourceCampaignIds:['other']},
      {id:'retired-main',at:'2026-11-28T13:00:00Z',type:'reply',status:null,text:'原计划的历史回复',leadId:'retired-version',retiredSource:true,sourceCampaignIds:['main']}];
    service.emit('changed'); await summary(37,37,leadUnit);
    await input.fill(customer.authorId); await summary(1,37,leadUnit);
    assert.equal(await leads.locator('.customer-identifier').innerText(),customer.publicAccount);
    assert.equal(await leads.locator('.customer-home').innerText(),'打开主页');
    assert.equal(await leads.getByRole('link',{name:customer.author,exact:true}).getAttribute('href'),customer.authorURL);
    assert.equal(await leads.locator('.customer-count').innerText(),'3');
    assert.equal(await leads.locator('time').first().getAttribute('datetime'),lead.commentPublishedAt);
    await input.fill(customer.xhsNumber); await summary(1,37,leadUnit);
    await choose('客户平台','抖音'); await summary(0,37,leadUnit);
    await clear.click(); await input.fill(customer.authorId);
    await category('客户类别','预约试用',1); await choose('需求判断','明确需求'); await summary(0,37,leadUnit);
    await choose('需求判断','需要了解'); await input.fill('现场试用合同'); await summary(1,37,leadUnit);
    await leads.locator('.customer-toggle').click();
    assert.equal(await detail.locator('.lead-card').count(),3);
    assert.deepEqual(await detail.locator('.lead-card blockquote').allInnerTexts(),[lead.comment,priorGroup.comment,sameCategory.comment]);
    assert.equal(await detail.getByText(otherPlan.comment,{exact:true}).count(),0);
    assert.equal(await detail.getByText('另一计划的专属回复',{exact:true}).count(),0);
    assert.equal(await detail.getByText('旧版本仅属于另一计划',{exact:true}).count(),0);
    await detail.getByText('原计划的历史回复',{exact:true}).waitFor();
    await detail.locator('.customer-history').getByText('时间未提供',{exact:true}).waitFor();
    assert.ok(await detail.getByRole('button',{name:'保存跟进',exact:true}).isDisabled());
    await category('客户类别','全部',1); await choose('客户平台','小红书');
    await category('客户类别','预约试用',1);
    await page.getByRole('button',{name:'导出客户表',exact:true}).click();
    await page.getByText('已导出 1 位客户 · 筛选客户.xlsx',{exact:true}).waitFor();
    assert.deepEqual(calls.at(-1),{name:'customer_export',args:{campaignId:'main',query:'现场试用合同',category:'预约试用',intent:'需要了解',platform:'xhs'}});
    checks.push('跨计划多来源合并，客户平台 ID 和带前导零的公开号独立搜索，类别按客户计数、同留言复合匹配；历史版本共享线索 ID 仍按原计划隔离，导出使用当前筛选');

    const note = '下周三核对试用合同，确认多门店预约、会员卡核销及员工提成的演示安排。'.repeat(3);
    await choose('客户跟进状态','已联系');
    await detail.getByRole('textbox',{name:'客户跟进备注'}).fill(note);
    const followupSave = detail.getByRole('button',{name:'保存跟进',exact:true});
    await followupSave.scrollIntoViewIfNeeded();
    const followupSaveBefore = await followupSave.boundingBox();
    loseFollowupResponse = true;
    await followupSave.click();
    await detail.getByText('测试回执中断，请重试',{exact:true}).waitFor();
    const followupSaveFailed = await followupSave.boundingBox();
    assert.ok(Math.abs(followupSaveFailed.y-followupSaveBefore.y)<=1,'failed response must preserve the follow-up button position');
    assert.equal(followupSaveFailed.width,followupSaveBefore.width);
    await followupSave.click();
    await detail.getByText('跟进记录已保存',{exact:true}).waitFor();
    const followupSaveAfter = await followupSave.boundingBox();
    assert.ok(Math.abs(followupSaveAfter.y-followupSaveBefore.y)<=1,'saved long note must preserve the follow-up button position');
    assert.equal(followupSaveAfter.width,followupSaveBefore.width);
    const writes = calls.filter(call => call.name === 'customer_followup');
    assert.equal(writes.length,2);assert.deepEqual(writes[0].args,writes[1].args);
    assert.equal(customer.followups.filter(event => event.text === note).length,1);
    assert.equal(await leads.locator('.customer-status').innerText(),'已联系');
    await detail.locator('.customer-history').getByText(note,{exact:true}).waitFor();
    await leads.locator('.customer-latest').getByText(note,{exact:true}).waitFor();
    const ownerArticle = detail.locator('.lead-card').first();
    await ownerArticle.getByRole('button',{name:'自动回复此条',exact:true}).click();
    await ownerArticle.getByRole('button',{name:'确认自动回复',exact:true}).waitFor();
    customer.hasUnconfirmedReply = true;service.emit('changed');
    await ownerArticle.getByRole('button',{name:'自动回复此条',exact:true}).waitFor();
    assert.ok(await ownerArticle.getByRole('button',{name:'自动回复此条',exact:true}).isDisabled());
    assert.ok(await ownerArticle.getByRole('button',{name:'发送回复',exact:true}).isEnabled());
    customer.hasUnconfirmedReply = false;customer.hasConfirmedReply = true;service.emit('changed');
    await detail.getByText('回复待回查',{exact:true}).waitFor({state:'detached'});
    assert.equal(customer.status,'已联系');assert.ok(await ownerArticle.getByRole('button',{name:'自动回复此条',exact:true}).isDisabled());
    const scroller = page.getByRole('region',{name:'客户表，可横向浏览'});
    const width = await scroller.evaluate(el => {
      el.scrollLeft = el.scrollWidth;
      return {inside:el.scrollLeft,outer:el.closest('.result-pane').scrollLeft,body:document.documentElement.scrollWidth,window:innerWidth};
    });
    assert.ok(width.inside > 400 && width.body <= width.window && width.outer === 0);
    await scroller.evaluate(el => {el.scrollLeft=0;}); await detail.getByRole('heading',{name:'客户信息与跟进',exact:true}).scrollIntoViewIfNeeded();
    await capture('customer-detail-narrow');
    await page.reload(); await tab('意向用户').click(); await input.fill(customer.authorId);
    await summary(1,37,leadUnit); await leads.locator('.customer-toggle').click();
    assert.equal(await detail.locator('.customer-history li').count(),3);
    await detail.getByText('原计划的历史回复',{exact:true}).waitFor();
    assert.equal(await detail.getByText('旧版本仅属于另一计划',{exact:true}).count(),0);
    await detail.locator('.customer-history').getByText(note,{exact:true}).waitFor();
    assert.ok(await pane.evaluate(el => el.scrollWidth <= el.clientWidth+1));
    checks.push('390px 仅客户表横向滚动，保存状态与备注回执丢失后复用同一请求 ID；刷新回读一条记录、完整日期历史，待回查客户无法自动回复');
    const otherXhs = current.customers.find(c => c.platform==='xhs' && c.id!==customer.id);
    const otherDouyin = current.customers.find(c => c.platform==='douyin');
    Object.assign(otherXhs,{author:'同昵称的测试用户',authorId:null,xhsUserId:null,xhsNumber:null,publicAccount:null,authorURL:null});
    otherDouyin.author = otherXhs.author;service.emit('changed');
    await input.fill(otherXhs.author);await summary(2,37,leadUnit);
    const xhsRow = leads.filter({hasText:'小红书'}), douyinRow = leads.filter({hasText:'抖音'});
    assert.equal(await xhsRow.locator('.customer-identifier').innerText(),'未获取');
    assert.equal(await xhsRow.locator('.customer-home').innerText(),'未获取');
    assert.equal(await xhsRow.locator('.customer-name').evaluate(el => el.tagName),'SPAN');
    assert.equal(await douyinRow.locator('.customer-identifier').innerText(),otherDouyin.publicAccount);
    assert.equal(await douyinRow.locator('.customer-home').innerText(),'未获取');
    checks.push('同昵称仍按后台给定客户分行，公开账号缺失如实提示，抖音显示可搜索账号原文');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({ok:true,checks,evidence:dir}));
  } catch (e) {
    failure = e.stack; process.exitCode = 1;
    console.error(e,'Evidence:',dir);
    await page?.screenshot({path:path.join(dir,'failure.png')}).catch(() => {});
  } finally {
    await fs.writeFile(path.join(dir,'results.json'),JSON.stringify({passed:!failure,checks,errors,failure},null,2));
    await browser?.close(); await server.close();
  }
}
await run();
