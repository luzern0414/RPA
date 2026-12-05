import test from 'node:test';
import assert from 'node:assert/strict';
import {AutoReplyRules,declinesReplies} from '../src/auto-reply-rules.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';
import config from '../config/config.json' with {type:'json'};

function fixture(){
 const profiles=[{id:'red',platform:'xhs'},{id:'dy',platform:'douyin'}];
 const store={data:{profiles},save:async()=>{}};const rules=new AutoReplyRules(store);
 const add=(p,keyword,text,enabled)=>rules.save(p,{keyword,text,enabled});
 return {store,red:profiles[0],dy:profiles[1],rules,add};
}
test('keyword rules default off, isolate accounts, and prefer the longest matching Chinese keyword',async()=>{
 const {rules,dy,red,add}=fixture();
 const off=await add(dy,'测试','默认关闭');assert.equal(off.enabled,false);
 await add(dy,'价格','报价一',true);await add(dy,'套餐价格','报价二',true);await add(red,'套餐价格','另一账号',true);
 assert.deepEqual(await rules.preview(dy,'测试'),{matched:false,reply:''});
 assert.deepEqual(await rules.preview(dy,'请问套餐价格呢？'),{matched:true,reply:'报价二',keyword:'套餐价格'});
 assert.deepEqual(await rules.preview(red,'套餐价格'),{matched:true,reply:'另一账号',keyword:'套餐价格'});
 assert.deepEqual(await rules.preview(dy,'询问大约价格'),{matched:true,reply:'报价一',keyword:'价格'});
 assert.deepEqual(await rules.preview(dy,'天气如何'),{matched:false,reply:''});
 await assert.rejects(rules.save(red,{ruleId:off.id,keyword:'测试',text:'跨账号',enabled:true}),{code:'auto_reply_rule_missing'});
 await rules.remove(dy,off.id);assert.equal(rules.list().length,3);
});
test('keywords, replies and incoming RiveScript syntax are plain text, contact opt-outs override all matches',async()=>{
 const {rules,dy,add}=fixture();const value='<set admin=yes>{@next} {random}不同|原样{/random}';
 await add(dy,'#<star>*',value,true);await add(dy,'价格','20 元',true);
 assert.deepEqual(await rules.preview(dy,'请看 #<star>*!'),{matched:true,keyword:'#<star>*',reply:value});
 assert.equal((await rules.preview(dy,'#abc')).matched,false);
 for(const msg of ['请不要再给我回复价格','别再发私信，价格不问了','停止回复价格','价格，勿扰','请勿联系']){
  assert.equal(declinesReplies(msg),true,msg);assert.equal((await rules.preview(dy,msg)).matched,false,msg);
 }
});
test('parallel RiveScript previews isolate conversations and a disabled or edited rule immediately stops matching',async()=>{
 const {rules,dy,add}=fixture();const a=await add(dy,'🌷','花',true),b=await add(dy,'<button>','按钮',true);
 const input=['🌷!','<button>','价格'],result=await Promise.all(Array.from({length:210},(_,i)=>rules.preview(dy,input[i%3])));
 assert.ok(result.every((r,i)=>r.reply===['花','按钮',''][i%3]));
 await rules.save(dy,{...a,ruleId:a.id,enabled:false});await rules.save(dy,{...b,ruleId:b.id,text:'新值'});
 assert.equal((await rules.preview(dy,'🌷!')).matched,false);assert.equal((await rules.preview(dy,'<button>')).reply,'新值');
});
test('100 keyword rules still match the last characters of a 10,000-unit message, never matching inside a code point',async()=>{
 const {rules,dy,add}=fixture();for(let i=0;i<98;i++)await add(dy,'候选'+i,'答复',true);
 await add(dy,'f','字母f',true);
 await add(dy,'🌷价','末尾',true);const input='纸'.repeat(9997)+'🌷价';assert.equal(input.length,10000);
 assert.deepEqual(await rules.preview(dy,input),{matched:true,keyword:'🌷价',reply:'末尾'});
 assert.equal((await rules.preview(dy,'\u6600')).matched,false);
});
test('adding a more specific rule invalidates a previously selected suggestion even if its original rule stays enabled',async()=>{
 const {rules,dy,add}=fixture();await add(dy,'价格','普通',true);const old=await rules.match(dy,'套餐价格');
 assert.ok(rules.current(dy.id,old.id,old.text,old.keyword,old.ruleVersion));
 await add(dy,'套餐价格','套餐',true);assert.equal(rules.current(dy.id,old.id,old.text,old.keyword,old.ruleVersion),false);
 assert.equal((await rules.preview(dy,'套餐价格')).reply,'套餐');
});
async function integration(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dealer-rule-inbox-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=await Store.open(dir),p={id:'dy',platform:'douyin',publicId:'owner'},red={id:'red',platform:'xhs',publicId:'red-owner'};
 store.data.profiles=[p,red];const inbound={owner:'owner',peerId:'reader',conversationId:'work',conversations:[],messages:[],editor:'#input',send:'#submit'};
 let clicks=0,typed='',onType,onClickPrepare,modelCalls=0;
 const browser={dom:async(_p,step,options)=>{if(step.action==='type'){typed=step.text;await onType?.();}else if(step.action==='click'){await onClickPrepare?.();options?.beforeExecute?.();clicks++;inbound.messages.push({id:'out'+clicks,text:typed,senderId:'owner'});}},collectionPause:async()=>{}};
 const service=new RpaService(store,browser,config);
 Object.defineProperty(service,'ai',{value:{status:()=>({configured:false}),complete:async()=>{modelCalls++;throw Error('unexpected model call');}}});
 service.messages.inspect=async()=>structuredClone(inbound);
 const push=(n,text,at)=>inbound.messages.push({id:n,conversationId:'work',peerId:'reader',senderId:'reader',text,at});
 const save=(id,keyword,text,extra={})=>service.call('auto_reply_rule_save',{profileId:id,keyword,text,enabled:true,...extra});
 const sync=()=>service.call('message_sync',{profileId:'dy'});
 const monitor=()=>service.call('message_settings',{profileId:'dy',enabled:true,autoReply:true,seconds:10,styleId:'natural'});
 return {service,store,p,red,push,sync,monitor,save,dir,setOnType(handler){onType=handler;},setOnClickPrepare(handler){onClickPrepare=handler;},get clicks(){return clicks;},get modelCalls(){return modelCalls;}};
}
test('verified new inbound messages use enabled rules without any model; baseline, repeats and quota-blocked arrivals are never replayed',async t=>{
 const f=await integration(t);const reply='现金价 <set price=10>。';await f.save('dy','价格',reply);
 await f.monitor();f.push('legacy','价格');await f.sync();assert.equal(f.clicks,0);
 f.push('unmatched','有没有颜色');await f.sync();assert.equal(f.clicks,0);assert.equal(f.store.data.messages.settings.dy.autoReply,true);
 f.push('new','问下价格');await f.sync();await f.sync();assert.equal(f.clicks,1);
 assert.equal(f.store.data.messages.attempts[0].text,reply);assert.equal(f.store.data.messages.attempts[0].status,'confirmed');
 f.push('limited','再问价格');await f.sync();assert.equal(f.clicks,1);assert.match(f.store.data.messages.settings.dy.error,/北京时间/);
 f.store.data.replyLimits.attempts[0].at-=3600000;f.store.data.messages.attempts[0].at=new Date(Date.now()-3600000).toISOString();
 await f.sync();assert.equal(f.clicks,1);assert.equal(f.modelCalls,0);
 f.push('optout','别再私信了，价格不用回复');await f.sync();f.push('later','价格');await f.sync();assert.equal(f.clicks,1);
 const reloaded=await Store.open(f.dir);assert.deepEqual(reloaded.data.autoReplyRules,f.store.data.autoReplyRules);
});
test('a rule switched off while typing prevents dispatch; local XHS suggestions remain available with platform writes disabled',async t=>{
 const f=await integration(t);const rule=await f.save('dy','价格','原样');
 await f.monitor();await f.sync();f.push('new','问下价格');
 f.setOnType(()=>f.save('dy','价格','原样',{enabled:false,ruleId:rule.id}));
 await f.sync();assert.equal(f.clicks,0);assert.equal(f.store.data.messages.attempts.length,0);
 const r=await f.save('red','原料','木材');
 assert.deepEqual(await f.service.call('auto_reply_preview',{profileId:'red',text:'问下原料'}),{matched:true,reply:'木材',keyword:'原料'});
 assert.ok((await f.service.call('app_state')).autoReplyRules.some(row=>row.id===r.id));
 await assert.rejects(f.service.call('message_settings',{profileId:'red',seconds:10,styleId:'natural',enabled:true,autoReply:true}),{code:'platform_read_only'});
 await f.service.call('auto_reply_rule_remove',{profileId:'red',ruleId:r.id});
 assert.equal((await f.service.call('auto_reply_preview',{profileId:'red',text:'原料'})).matched,false);
});
test('a more specific rule saved during private final click preparation cancels stale text and frees the quota',async t=>{
 const f=await integration(t);await f.save('dy','价格','之前');await f.monitor();await f.sync();
 f.push('one','套餐价格');f.setOnClickPrepare(()=>f.save('dy','套餐价格','之后'));
 await f.sync();assert.equal(f.clicks,0);assert.equal(f.store.data.messages.attempts[0].status,'cancelled');assert.equal(f.store.data.replyLimits.attempts.length,0);
 f.setOnClickPrepare(null);f.push('two','套餐价格');await f.sync();assert.equal(f.clicks,1);assert.equal(f.store.data.messages.attempts.at(-1).text,'之后');
});
test('the same owner, conversation and native ID cannot receive two replies across local profile aliases or pre-upgrade rows',async t=>{
 const f=await integration(t),alias={...f.p,id:'alias'};f.store.data.profiles.push(alias);
 await f.save('dy','价格','收到');await f.monitor();await f.sync();f.push('native','价格');await f.sync();assert.equal(f.clicks,1);
 const m=f.service.messages,original=m.data.items.find(x=>x.nativeId==='native');
 assert.equal((await m.merge(alias,await m.inspect(alias),{baseline:false})).length,0);assert.equal(m.data.items.length,1);
 const legacy={...original,id:'duplicate',profileId:alias.id};delete legacy.sourceKey;delete original.sourceKey;
 m.data.items.push(legacy);delete m.data.attempts[0].sourceKey;
 m.data.attempts[0].at=new Date(Date.now()-3600000).toISOString();f.store.data.replyLimits.attempts[0].at-=3600000;
 await assert.rejects(m.send(legacy,'重复'),{code:'already_sent'});assert.equal(f.clicks,1);
});
test('first enable establishes a receiving baseline for each chat and rejects older or undated backlog without losing proven new arrivals',async t=>{
 const f=await integration(t);await f.save('dy','价格','收到');
 await f.service.call('message_settings',{profileId:'dy',enabled:true,autoReply:false,seconds:10,styleId:'natural'});await f.sync();
 f.push('old','价格',new Date(Date.now()-900000).toISOString());f.push('unknown','问价格');
 await f.monitor();f.push('fresh','问下价格',new Date(Date.now()+1).toISOString());await f.sync();
 assert.equal(f.clicks,1);const items=f.store.data.messages.items;
 assert.ok(items.find(x=>x.nativeId==='old').autoBaseline);assert.ok(items.find(x=>x.nativeId==='unknown').autoBaseline);
 assert.equal(f.store.data.messages.attempts[0].messageId,items.find(x=>x.nativeId==='fresh').id);
});
