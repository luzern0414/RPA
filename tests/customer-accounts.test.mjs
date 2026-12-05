import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {normalizeComment} from '../src/mediacrawler.mjs';
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';

const home=(platform,id)=>platform==='xhs'?'https://www.xiaohongshu.com/user/profile/'+id:'https://www.douyin.com/user/'+id;
const row=(platform,id)=>({id:platform+':'+id,platform,authorId:id,authorURL:home(platform,id),author:'客户',xhsNumber:null,douyinNumber:null});
const account=(platform,id,value)=>({customerId:platform+':'+id,platform,authorId:id,account:value,sourceURL:home(platform,id),observedAt:'2026-11-30T01:00:00Z',status:'verified',source:'profile_dom'});

test('评论保留可搜索抖音号原文，内部主页标识继续用于身份',()=>{
  const c=normalizeComment('douyin',{cid:'c',text:'多少钱',create_time:1,user:{nickname:'客户',sec_uid:'MS4Customer',uid:'987654321',unique_id:'001234.abc',short_id:'999'}});
  assert.equal(c.author_id,'MS4Customer');
  assert.equal(c.douyin_number,'001234.abc');
  const missing=normalizeComment('douyin',{cid:'c',text:'多少钱',create_time:1,user:{sec_uid:'MS4Customer',uid:'987654321',unique_id:'',short_id:0}});
  assert.equal(missing.douyin_number,null);
});

test('公开账号缓存按平台、内部身份与真实主页匹配，保留前导零',async()=>{
  const {applyCustomerAccounts}=await import('../src/customer-accounts.mjs');
  const customers=[row('xhs','reader'),row('douyin','reader')];
  const result=applyCustomerAccounts(customers,[account('xhs','reader','001234'),account('douyin','reader','abc.001')]);
  assert.deepEqual(result.map(c=>[c.id,c.publicAccount]),[['xhs:reader','001234'],['douyin:reader','abc.001']]);
  assert.equal(customers[0].publicAccount,undefined);
  for(const change of [{platform:'douyin'},{authorId:'other'},{sourceURL:home('xhs','other')},{sourceURL:'https://other.example/user/profile/reader'},{status:'missing'}]){
    const output=applyCustomerAccounts([row('xhs','reader')],[{...account('xhs','reader','001234'),...change}]);
    assert.equal(output[0].publicAccount,null);
  }
});

test('不从内部标识生成公开账号，也不按相同公开号合并客户',async()=>{
  const {applyCustomerAccounts}=await import('../src/customer-accounts.mjs');
  const customers=[row('douyin','MS4Customer'),row('douyin','other')];
  assert.equal(applyCustomerAccounts(customers,[])[0].publicAccount,null);
  assert.equal(applyCustomerAccounts(customers,[account('douyin','MS4Customer','MS4Customer')])[0].publicAccount,null);
  const output=applyCustomerAccounts(customers,[account('douyin','MS4Customer','same'),account('douyin','other','same')]);
  assert.equal(output.length,2);
  assert.deepEqual(output.map(c=>c.publicAccount),['same','same']);
});

test('真实浏览器只读本人主页的账号标签，忽略签名和推荐中的账号',async t=>{
  const {inspectCustomerAccount}=await import('../src/customer-accounts.mjs');
  const candidates=[chromium.executablePath(),path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')];
  const available=await Promise.all(candidates.map(p=>fs.access(p).then(()=>p,()=>null)));
  assert.ok(available.some(Boolean),'需要已安装的 Chromium 或 Edge');
  const browser=await chromium.launch({executablePath:available.find(Boolean),headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  let html='';
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  const read=async(platform,id,body)=>{html=body;await page.goto(home(platform,id));return page.evaluate(inspectCustomerAccount,{platform,authorId:id});};
  const x=await read('xhs','reader','<div>登录即可查看 Ta 的笔记</div><main id="userPageContainer"><div class="user-info"><div class="user-name">客户</div><span class="user-redId">小红书号：001234</span><div class="user-desc">小红书号：FAKE</div></div></main><aside class="user-info"><span class="user-redId">小红书号：OTHER</span></aside>');
  assert.equal(x.status,'verified',JSON.stringify(x));assert.equal(x.account,'001234');
  const d=await read('douyin','reader','<div data-e2e="user-detail"><h1>客户</h1><p><span>抖音号：abc.001</span><span>IP属地：广东</span></p><div class="user-desc"><p>抖音号：FAKE</p></div></div><aside><span>抖音号：OTHER</span></aside>');
  assert.equal(d.status,'verified');assert.equal(d.account,'abc.001');
  const absent=await read('douyin','reader','<div data-e2e="user-detail"><h1>客户</h1><div class="user-desc"><p>抖音号：FAKE</p></div></div>');
  assert.equal(absent.account,null);
  const wrong=await page.evaluate(inspectCustomerAccount,{platform:'douyin',authorId:'different'});
  assert.equal(wrong.account,null);
  const operator=await read('xhs','reader','<header><div class="user-info"><span class="user-redId">小红书号：OPERATOR</span></div></header><main id="userPageContainer"><p>目标主页暂未显示资料</p></main>');
  assert.equal(operator.account,null,'登录操作者的资料不能归属于目标客户');
  const blocked=await read('xhs','reader','<div>请完成安全验证</div>');
  assert.equal(blocked.status,'blocked');
});

async function fixture(t){
  const base=path.resolve('test-results');await fs.mkdir(base,{recursive:true});const dir=await fs.mkdtemp(path.join(base,'public-account-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const store=await Store.open(dir);
  store.data.profiles=[{id:'x',platform:'xhs',name:'小红书',temporary:false},{id:'d',platform:'douyin',name:'抖音',temporary:false}];
  const leads=[],posts=[];
  for(const [platform,id] of [['xhs','a'],['xhs','b'],['douyin','c']]){
    const postId=platform+':'+(platform==='xhs'?'2'.repeat(24):'123');
    const comment={id:'msg-'+id,text:'多少钱',author:'客户',author_id:id};
    posts.push({id:postId+'-'+id,platform,title:'系统',url:platform==='xhs'?'https://www.xiaohongshu.com/explore/'+'2'.repeat(24):'https://www.douyin.com/video/123',comments:[comment],campaignIds:['A']});
    leads.push({id,platform,author:'客户',authorId:id,authorURL:home(platform,id),postId:posts.at(-1).id,commentId:comment.id,comment:'多少钱',need:'询价',intent:'需要了解',status:'待跟进',campaignIds:['A']});
  }
  Object.assign(store.data.acquisition,{leads,posts,campaigns:[{id:'A'}]});await store.save();
  const reads=[];let current;
  const worker={async open(profile,url){current={platform:profile.platform,authorId:url.split('/').at(-1)};reads.push(url);return {url};},async evaluate(_profile,_fn){return {status:'verified',...current,account:'00'+current.authorId,sourceURL:home(current.platform,current.authorId)};},async closeAll(){worker.closed=true;}};
  const browser={replyWorker:()=>worker};
  const service=new RpaService(store,browser,{maxQueue:20,ai:{},acquisition:{taskTimeoutMs:10000},browseDelayMs:0});
  return {store,service,worker,reads,dir};
}

test('计划账号补读逐条持久化，重启回读且重复计划读取跳过已核实账号',async t=>{
  const {store,service,reads,dir}=await fixture(t);
  const result=await service.call('customer_accounts',{campaignId:'A'});
  assert.equal(result.resolved,3);assert.equal(reads.length,3);
  assert.ok(service.state().acquisition.customers.every(c=>c.publicAccount));
  const reopened=await Store.open(dir);
  const second=new RpaService(reopened,{replyWorker(){throw Error('已有账号不应重新打开');}},{maxQueue:20,ai:{},acquisition:{taskTimeoutMs:10000}});
  await second.call('customer_accounts',{campaignId:'A'});
  assert.ok(second.state().acquisition.customers.every(c=>c.publicAccount));
  assert.equal(second.state().people?.['xhs:a']?.publicAccount,'00a');
  assert.equal(store.data.acquisition.leads.length,3);
});

test('同一作者的历史账号可在评论中复用，保留后来的改号、备注和平台隔离',async t=>{
  const {store,service}=await fixture(t);
  store.data.people={'xhs:a':{publicAccount:'new_handle',verifiedAt:'2026-12-01T00:00:00Z',favorite:true,note:'跟进'}};
  store.data.acquisition.customerAccounts=[account('xhs','a','old_handle'),account('douyin','a','dy_a'),
    {...account('xhs','untrusted','bad'),sourceURL:home('xhs','another')},
    {...account('xhs','conflict','bad'),customerId:'xhs:another'}];
  const people=service.state().people;
  assert.deepEqual(people['xhs:a'],store.data.people['xhs:a']);
  assert.equal(people['douyin:a']?.publicAccount,'dy_a');
  assert.equal(people['xhs:untrusted'],undefined);assert.equal(people['xhs:conflict'],undefined);
  assert.equal(store.data.people['douyin:a'],undefined);
});

test('写盘失败回滚缓存，不把未保存的账号留在状态中',async t=>{
  const {store,service}=await fixture(t);const save=store.save.bind(store);
  store.save=async()=>{if(store.data.acquisition.customerAccounts?.length)throw Error('磁盘失败');return save();};
  await assert.rejects(service.call('customer_accounts',{campaignId:'A'}),/磁盘失败/);
  assert.equal(store.data.acquisition.customerAccounts,undefined);
  assert.ok(service.state().acquisition.customers.every(c=>!c.publicAccount));
});

test('平台验证停止该平台，另一平台仍可读取',async t=>{
  const {service,worker,reads}=await fixture(t);
  const open=worker.open;worker.open=async(profile,url)=>{const result=await open(profile,url);return profile.platform==='xhs'?{...result,gate:'verification_required'}:result;};
  const result=await service.call('customer_accounts',{campaignId:'A'});
  assert.equal(reads.filter(url=>url.includes('xiaohongshu')).length,1);
  assert.equal(result.resolved,1);assert.equal(result.blocked,2);
  assert.ok(service.state().acquisition.customers.find(c=>c.platform==='douyin').publicAccount);
});

test('单个账号重读受阻时保留原已核实账号和来源时间',async t=>{
  const {service,worker}=await fixture(t);
  await service.call('customer_accounts',{campaignId:'A'});
  const before=service.state().acquisition.customers.find(c=>c.id==='xhs:a');
  worker.open=async()=>({gate:'verification_required'});
  const result=await service.call('customer_accounts',{customerId:'xhs:a'});
  const after=service.state().acquisition.customers.find(c=>c.id==='xhs:a');
  assert.equal(result.blocked,1);assert.equal(after.publicAccount,before.publicAccount);
  assert.deepEqual(after.accountSource,before.accountSource);
});

test('取消立即关闭独立读取浏览器，保留已完成账号并停止后续主页',{timeout:3000},async t=>{
  const {service,worker,reads}=await fixture(t);
  const open=worker.open;let rejectPending;let began;
  const pending=new Promise(resolve=>{began=resolve;});
  worker.open=async(profile,url)=>{
    if(url.endsWith('/b')){reads.push(url);return new Promise((_resolve,reject)=>{rejectPending=reject;began();});}
    return open(profile,url);
  };
  worker.closeAll=async()=>{worker.closed=true;rejectPending?.(Error('浏览器已关闭'));};
  t.after(()=>worker.closeAll());
  const running=service.call('customer_accounts',{campaignId:'A'});
  await pending;await service.call('collection_cancel',{});
  const result=await running;
  assert.equal(result.status,'cancelled');assert.equal(result.resolved,1);assert.equal(reads.length,2);
  assert.equal(worker.closed,true);
  const customers=service.state().acquisition.customers;
  assert.equal(customers.find(c=>c.id==='xhs:a').publicAccount,'00a');
  assert.equal(customers.find(c=>c.id==='xhs:b').publicAccount,null);
  assert.equal(customers.find(c=>c.platform==='douyin').publicAccount,null);
});
