import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';
import {categoryInput} from '../src/acquisition-categories.mjs';
import {commentFingerprint} from '../src/policy.mjs';
import {unzipSync,strFromU8} from 'fflate';

const authorId='000000000000000000000007';
function makeLead(id,plat,author,source,date,category,group){
  const postId=plat+':'+(plat==='xhs'?(id==='a'?'2':'3').repeat(24):'1234567'+id.charCodeAt(0));
  const link=plat==='xhs'?'https://www.xiaohongshu.com/explore/'+postId.slice(4) :'https://www.douyin.com/video/'+postId.slice(7);
  const comment={id:'comment-'+id,text:source,author,author_id:authorId,publishedAt:date};
  const post={id:postId,url:link,platform:plat,title:'门店工具',campaignIds:[group],comments:[comment]};
  const lead={id,commentId:comment.id,postId,platform:plat,author,authorId,comment:source,need:source,sourceURL:link,campaignIds:[group],intent:'需要了解',status:'待跟进'};
  lead.categoryAssessment={fingerprint:categoryInput('leads',lead,{post}).fingerprint,label:category,evidence:source,model:'fixture'};
  return {lead,post,comment};
}
async function fixture(t,platform='xhs') {
  const base=path.resolve('test-results');
  await fs.mkdir(base,{recursive:true});
  const dir=await fs.mkdtemp(path.join(base,'customer-ledger-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const store=await Store.open(dir);
  const a=makeLead('a',platform,'旧昵称','怎么收费？','2026-11-28T00:00:00Z','价格咨询','A');
  const b=makeLead('b',platform,'新昵称','可预约试用吗？','2026-11-29T00:00:00Z','预约试用','B');
  const d=makeLead('d',platform==='xhs'?'douyin':'xhs','新昵称','怎么买？','2026-11-30T00:00:00Z','购买下单','A');
  const acquisition=store.data.acquisition;
  Object.assign(acquisition,{posts:[a.post,b.post,d.post],leads:[a.lead,b.lead,d.lead],campaigns:[{id:'A'},{id:'B'}]});
  await store.save();
  const service=new RpaService(store,{}, {maxQueue:20,ai:{}});
  return {store,service,dir,a,b,d};
}
test('customer view groups only stable same-platform identities and keeps every source lead and chronology',async t=>{
  const {service,store}=await fixture(t);
  const raw=JSON.stringify(store.data.acquisition);
  const {customers,leads}=service.state().acquisition;
  assert.equal(customers.length,2);
  assert.equal(leads.length,3);
  assert.deepEqual(customers.map(c=>c.platform),['douyin','xhs']);
  const x=customers[1];
  assert.equal(x.xhsUserId,authorId);
  assert.equal(x.xhsNumber,null);
  assert.equal(x.author,'新昵称');
  assert.deepEqual(x.leadIds,['b','a']);
  assert.deepEqual(x.followups,[]);
  assert.equal(JSON.stringify(store.data.acquisition),raw);
});

test('新主题复用原帖时汇总其已核实的意向，同一用户去重且不沿用已变化的评论',async t=>{
 const {service,store,a,b,d}=await fixture(t);
 store.data.acquisition.campaigns.push({id:'C'});
 for(const {post} of [a,b,d])post.campaignIds.push('C');
 d.comment.text='页面已经显示不同的评论';
 const {customers,leads}=service.state().acquisition;
 assert.deepEqual(leads.filter(lead=>lead.campaignIds.includes('C')).map(lead=>lead.id),['b','a']);
 const shown=customers.filter(customer=>customer.campaignIds.includes('C'));
 assert.equal(shown.length,1);
 assert.deepEqual(shown[0].leadIds,['b','a']);
 assert.deepEqual(a.lead.campaignIds,['A']);
 assert.deepEqual(b.lead.campaignIds,['B']);
 const exported=await service.call('customer_export',{campaignId:'C'});
 assert.equal(exported.count,1);assert.equal(exported.leadCount,2);
});

test('one follow-up per request, same target keeps its notes after restart, and legacy status updates are recorded',async t=>{
  const {service,store,dir}=await fixture(t);
  const customerId='xhs:'+authorId;
  const params={customerId,status:'已联系',text:'周五再演示一次',requestId:'follow-1'};
  const [r1,r2]=await Promise.all([service.call('customer_followup',params),service.call('customer_followup',params)]);
  assert.equal(r1.id,r2.id);
  await assert.rejects(service.call('customer_followup',{...params,text:'另一次操作'}),{code:'followup_conflict'});
  await assert.rejects(service.call('customer_followup',{customerId,text:'  ',requestId:'empty'}),{code:'empty_followup'});
  await assert.rejects(service.call('customer_followup',{customerId,status:'已回复',requestId:'false-reply'}),{code:'invalid_status'});
  const reopened=new RpaService(await Store.open(dir),{}, {maxQueue:20,ai:{}});
  let customer=reopened.state().acquisition.customers.find(c=>c.id===customerId);
  assert.equal(customer.followups.length,1);
  assert.equal(customer.status,'已联系');
  assert.ok(Date.parse(customer.followups[0].at));
  assert.equal(customer.followups[0].text,'周五再演示一次');
  await reopened.call('lead_update',{leadId:'a',status:'暂不跟进'});
  await reopened.call('lead_update',{leadId:'a',status:'暂不跟进'});
  customer=reopened.state().acquisition.customers.find(c=>c.id===customerId);
  assert.equal(customer.status,'暂不跟进');
  assert.equal(customer.followups.filter(e=>e.status==='暂不跟进').length,1);
  assert.equal(reopened.state().acquisition.customers.find(c=>c.platform==='douyin').status,'待跟进');
  assert.equal(store.data.drafts.length,0);
});

test('legacy real replies match original account and comment; drafts do not imply contact',async t=>{
  const {service,store,a,b}=await fixture(t);
  store.data.drafts.push(
    {id:'ok',status:'confirmed',url:a.post.url,commentId:a.comment.id,targetFingerprint:commentFingerprint(a.comment),text:'已答复计费方式',sentAt:'2026-11-29T08:15:00Z'},
    {id:'untouched',leadId:b.lead.id,status:'prepared',url:b.post.url,commentId:b.comment.id,text:'草稿'},
    {id:'other-author',status:'confirmed',url:b.post.url,commentId:b.comment.id,targetFingerprint:'different',text:'其他人',sentAt:'2026-11-29T08:16:00Z'});
  const c=service.state().acquisition.customers.find(c=>c.platform==='xhs');
  assert.equal(c.status,'已回复');
  assert.equal(c.followups.length,1);
  assert.equal(c.followups[0].leadId,a.lead.id);
  assert.equal(c.followups[0].status,'已回复');
  assert.match(c.followups[0].text,/已答复计费方式/);
  await assert.rejects(service.call('lead_auto_reply',{leadId:b.lead.id,profileId:'missing',confirm:true}), /账号不存在/);
});

test('history of an unidentified lead follows that exact source when confirmed later',async t=>{
  const {service,store,b}=await fixture(t);
  delete b.lead.authorId;delete b.comment.author_id;
  const before=service.state().acquisition.customers.find(c=>c.leadIds.includes('b'));
  assert.equal(before.authorId,null);
  await service.call('customer_followup',{customerId:before.id,text:'希望周五演示',requestId:'unknown-b'});
  b.comment.author_id=authorId;
  const after=service.state().acquisition.customers.find(c=>c.id==='xhs:'+authorId);
  assert.deepEqual(after.leadIds,['b','a']);
  assert.equal(after.followups[0].text,'希望周五演示');
  assert.equal(store.data.acquisition.leads.length,3);
});

test('customer export scopes leads to one plan and filters category, query and intent on the same source',async t=>{
  const {service}=await fixture(t);
  const params={campaignId:'A',category:'价格咨询',intent:'需要了解',query:authorId};
  const r=await service.call('customer_export',params);
  assert.match(r.path,/\.xlsx$/);
  assert.equal(r.count,1);
  assert.equal(r.leadCount,1);
  assert.equal(r.followupCount,0);
  assert.equal((await fs.readFile(r.path)).readUInt16LE(0),0x4b50);
  const everything=await service.call('customer_export',{});
  assert.equal(everything.count,2);
  assert.equal(everything.leadCount,3);
  assert.equal((await service.call('customer_export',{category:'价格咨询',query:'试用'})).count,0);
  const old=await service.call('lead_export',{});
  assert.equal(old.count,3);
});

test('a failed follow-up save rolls back the event and the same request can succeed once on retry',async t=>{
  const {service,store,dir}=await fixture(t);
  const save=store.save.bind(store);
  let fail=true;
  store.save=async()=>{
    if(fail){fail=false;throw Object.assign(Error('测试写盘失败'),{code:'ENOSPC'});}
    return save();
  };
  const args={customerId:'xhs:'+authorId,requestId:'retry-after-disk-full',text:'回读本次跟进',status:'已联系'};
  await assert.rejects(service.call('customer_followup',args),{code:'ENOSPC'});
  assert.equal(service.state().acquisition.customers.find(c=>c.id===args.customerId).followups.length,0);
  await service.call('customer_followup',args);
  await service.call('customer_followup',args);
  const reopened=new RpaService(await Store.open(dir),{}, {maxQueue:20,ai:{}});
  assert.equal(reopened.state().acquisition.customers.find(c=>c.id===args.customerId).followups.length,1);
});

test('native workbook preserves three linked sheets, text IDs, full source text and Beijing timestamps',async t=>{
  const {service,store,a}=await fixture(t);
  const source='=HYPERLINK("https://example.invalid","原文")';
  a.lead.comment=source;a.lead.need=source;a.comment.text=source;
  a.lead.xhsNumber='000123';a.comment.red_id='000123';
  const file=await service.call('customer_export',{});
  const zip=unzipSync(await fs.readFile(file.path));
  const workbook=strFromU8(zip['xl/workbook.xml']);
  const strings=strFromU8(zip['xl/sharedStrings.xml']);
  const styles=strFromU8(zip['xl/styles.xml']);
  assert.deepEqual(['客户表','需求明细','跟进记录'].map(name=>workbook.includes('name="'+name+'"')),[true,true,true]);
  assert.equal((workbook.match(/name="_xlnm.Print_Titles"/g)||[]).length,3);
  assert.ok(strings.includes(authorId));assert.ok(strings.includes('000123'));
  assert.match(strings,/HYPERLINK/);
  assert.match(styles,/formatCode="@"/);assert.match(styles,/宋体/);
  assert.ok(!styles.includes('Calibri'));
  assert.match(styles,/cellStyle name="Normal"/);
  for(let n=1;n<=3;n++){
    const xml=strFromU8(zip['xl/worksheets/sheet'+n+'.xml']);
    assert.ok(!/<f(?:\s|>)/.test(xml));
    assert.match(xml,/paperSize="9"/);assert.match(xml,/fitToWidth="1"/);
    assert.match(xml,/ySplit="3"/);assert.match(xml,/showGridLines="(?:0|false)"/);
    assert.match(xml,/oddFooter/);
  }
  assert.match(styles,/yyyy-mm-dd hh:mm:ss/);
  assert.equal(store.data.acquisition.leads.length,3);
  assert.equal(file.count,2);assert.equal(file.leadCount,3);
});

test('automatic reply is blocked for another source of the same already-replied customer',async t=>{
  const {service,store,a}=await fixture(t,'douyin');
  store.data.profiles.push({id:'operator',platform:'douyin',name:'测试账号',temporary:false});
  store.data.drafts.push({id:'confirmed-source',status:'confirmed',url:a.post.url,commentId:a.comment.id,
    targetFingerprint:commentFingerprint(a.comment),text:'已经回复',sentAt:'2026-11-29T08:15:00Z'});
  await assert.rejects(service.call('lead_auto_reply',{leadId:'b',profileId:'operator',confirm:true}),{code:'already_sent'});
  assert.equal(store.data.drafts.length,1);
});

for (const delivery of ['confirmed','unknown']) {
  test('retired '+delivery+' reply source still blocks a second source of the same customer',async t=>{
    const {service,store,a,b}=await fixture(t,'douyin');
    store.data.profiles.push({id:'operator',platform:'douyin',name:'测试账号',temporary:false});
    store.data.drafts.push({id:'retired-reply',status:delivery,url:a.post.url,commentId:a.comment.id,
      targetFingerprint:commentFingerprint(a.comment),text:'历史回复',sentAt:'2026-11-29T08:15:00Z'});
    a.lead.replyStatus=delivery;
    if(delivery==='confirmed')a.lead.status='已回复';
    a.post.previousLeads=[a.lead];
    store.data.acquisition.leads=store.data.acquisition.leads.filter(l=>l.id!==a.lead.id);
    a.comment.text='谢谢';
    const customer=service.state().acquisition.customers.find(c=>c.id==='douyin:'+authorId);
    assert.deepEqual(customer.leadIds,[b.lead.id]);
    assert.equal(customer[delivery==='confirmed'?'hasConfirmedReply':'hasUnconfirmedReply'],true);
    await assert.rejects(service.call('lead_auto_reply',{leadId:b.lead.id,profileId:'operator',confirm:true}),{code:'already_sent'});
    assert.equal((await service.call('customer_export',{})).followupCount,1);
    assert.equal((await service.call('customer_export',{campaignId:'B'})).followupCount,0);
  });
}

test('old generic reply with a renamed target remains pending attribution and prevents another automatic reply',async t=>{
  const {service,store,a,b}=await fixture(t,'douyin');
  store.data.profiles.push({id:'operator',platform:'douyin',name:'测试账号',temporary:false});
  const draft={id:'generic-old',status:'confirmed',url:a.post.url,commentId:a.comment.id,
    targetFingerprint:commentFingerprint(a.comment),text:'历史回复',sentAt:'2026-11-29T08:15:00Z'};
  store.data.drafts.push(draft);
  a.lead.author='又改了昵称';a.comment.author='又改了昵称';
  const customer=service.state().acquisition.customers.find(c=>c.id==='douyin:'+authorId);
  assert.equal(customer.hasConfirmedReply,false);
  assert.equal(customer.hasUnconfirmedReply,true);
  assert.equal(customer.followups[0].status,null);
  assert.match(customer.followups[0].text,/待核对/);
  assert.equal(draft.status,'confirmed');
  await assert.rejects(service.call('lead_auto_reply',{leadId:b.lead.id,profileId:'operator',confirm:true}),{code:'already_sent'});
});

test('new reply preparation records immutable target identity and its verified history survives a nickname change',async t=>{
  const {service,store,a}=await fixture(t,'douyin');
  store.data.profiles.push({id:'operator',platform:'douyin',name:'测试账号',temporary:false});
  service.config.maxReplyLength=70;service.config.draftTtlMs=900000;
  a.comment.replySelector='button.reply';
  service.browser.read=async()=>({url:a.post.url,accountId:'sender',comments:[a.comment]});
  const draft=await service.call('reply_prepare',{profileId:'operator',commentId:a.comment.id,text:'已核实的回复'});
  assert.equal(draft.targetAuthorId,authorId);
  assert.equal(draft.targetPlatform,'douyin');
  assert.equal(draft.targetCommentText,a.comment.text);
  draft.status='confirmed';draft.sentAt='2026-11-29T08:15:00Z';
  a.lead.author='修改后的昵称';a.comment.author='修改后的昵称';
  const customer=service.state().acquisition.customers.find(c=>c.id==='douyin:'+authorId);
  assert.equal(customer.hasConfirmedReply,true);
  assert.equal(customer.hasUnconfirmedReply,false);
  assert.equal(customer.status,'已回复');
});

test('identity conflict shows only anchored old-identity notes without applying the old customer status',async t=>{
  const {service,store,dir,a,b}=await fixture(t);
  await service.call('customer_followup',{customerId:'xhs:'+authorId,requestId:'identity-note',text:'旧身份下的演示安排',status:'已联系'});
  await service.call('lead_update',{leadId:a.lead.id,status:'暂不跟进'});
  store.data.acquisition.leads=store.data.acquisition.leads.filter(l=>l.id!==a.lead.id);
  b.lead.author_identity_conflict=true;b.comment.author_identity_conflict=true;
  await store.save();
  const reopened=new RpaService(await Store.open(dir),{}, {maxQueue:20,ai:{}});
  const customer=reopened.state().acquisition.customers.find(c=>c.id==='lead:'+b.lead.id);
  assert.equal(customer.followups.length,1);
  const note=customer.followups[0];
  assert.equal(note.text,'旧身份下的演示安排');
  assert.equal(note.identityChanged,true);
  assert.equal(note.previousCustomerId,'xhs:'+authorId);
  assert.equal(note.historicalStatus,'已联系');
  assert.equal(note.status,null);
  assert.equal(customer.status,'待跟进');
  assert.equal(store.data.acquisition.customerFollowups.length,2);
  const exported=await reopened.call('customer_export',{});
  assert.equal(exported.followupCount,1);
  const strings=strFromU8(unzipSync(await fs.readFile(exported.path))['xl/sharedStrings.xml']);
  assert.match(strings,/历史身份待核对/);
});

test('legacy lead_update changes the customer status even when its raw lead already has that value',async t=>{
  const {service,store}=await fixture(t);
  const customerId='xhs:'+authorId;
  await service.call('customer_followup',{customerId,requestId:'manual-contact',status:'已联系'});
  await service.call('lead_update',{leadId:'a',status:'待跟进'});
  const customer=service.state().acquisition.customers.find(c=>c.id===customerId);
  assert.equal(customer.status,'待跟进');
  assert.equal(customer.followups.length,2);
  await service.call('lead_update',{leadId:'a',status:'待跟进'});
  assert.equal(store.data.acquisition.customerFollowups.length,2);
});

for(const immutable of [true,false]) {
  test((immutable?'immutable':'legacy ambiguous')+' retired reply keeps its historical plan when the new source reuses the lead ID',async t=>{
    const {service,store,a}=await fixture(t);
    a.comment.parent_id='original-parent';
    const old=structuredClone(a.lead);
    const draft={id:'old-version',status:'confirmed',url:a.post.url,commentId:a.comment.id,
      targetFingerprint:commentFingerprint(a.comment),text:'仅属于原计划的回复',sentAt:'2026-11-29T08:15:00Z',
      ...(immutable?{targetAuthorId:authorId,targetPlatform:'xhs',targetCommentText:old.comment}:{})};
    store.data.drafts.push(draft);
    a.post.previousLeads=[old];
    a.lead.comment='新的试用需求';a.lead.need=a.lead.comment;a.comment.text=a.lead.comment;
    a.lead.campaignIds=['A','B'];a.post.campaignIds=['A','B'];
    const customer=service.state().acquisition.customers.find(c=>c.id==='xhs:'+authorId);
    assert.equal(customer.followups[0].retiredSource,true);
    assert.deepEqual(customer.followups[0].sourceCampaignIds,['A']);
    assert.equal((await service.call('customer_export',{campaignId:'A'})).followupCount,1);
    const other=await service.call('customer_export',{campaignId:'B'});
    assert.equal(other.followupCount,0);
    const strings=strFromU8(unzipSync(await fs.readFile(other.path))['xl/sharedStrings.xml']);
    assert.ok(!strings.includes(draft.text));
  });
}

test('a raw legacy status from lead_update cannot restore the old identity status after isolation',async t=>{
  const {service,store,a}=await fixture(t);
  store.data.acquisition.leads=[a.lead];
  await service.call('lead_update',{leadId:a.lead.id,status:'已联系'});
  assert.equal(a.lead.status,'已联系');
  a.lead.author_identity_conflict=true;a.comment.author_identity_conflict=true;
  const isolated=service.state().acquisition.customers[0];
  assert.equal(isolated.status,'待跟进');
  assert.ok(isolated.followups.every(e=>e.status===null));
  assert.equal(isolated.followups.length,1);
  assert.equal(isolated.followups[0].historicalStatus,'已联系');
});
