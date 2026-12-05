import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Acquisition} from '../src/acquisition.mjs';
import {AiClient} from '../src/ai.mjs';
import {digest} from '../src/policy.mjs';
import {RpaService} from '../src/service.mjs';
import {Store} from '../src/store.mjs';

const firstId='7444444444444444441', secondId='7444444444444444442';
const comment=(id,text)=>({id,text,author:'测试商户'});
const model=(items,finishReason='stop')=>({message:{content:JSON.stringify({items})},model:'test-model',finishReason});

function setup(comments,answer,batchSize=20){
 const post={id:'test-post',platform:'douyin',profileId:'test-profile',campaignIds:[],title:'测试门店管理',comments};
 const data={acquisition:{campaigns:[],posts:[post],leads:[],jobs:[]}};
 const progress=[],calls=[];
 const ai={status:()=>({configured:true}),complete:async(messages,options)=>{
  const input=JSON.parse(messages.at(-1).content);
  calls.push({input,options});
  return answer(input.comments,options,calls.length);
 }};
 const store={data,save:async()=>{if(post.analysisProgress)progress.push({...post.analysisProgress});}};
 const service={store,ai,config:{acquisition:{analysisBatchSize:batchSize,taskTimeoutMs:30000}},changed(){}};
 return {acquisition:new Acquisition(service),state:data.acquisition,post,calls,progress};
}

test('图片评论保留待复核，只把有正文的评论交给模型',async()=>{
 const image={...comment('image','[图片评论]'),attachmentOnly:true};
 const x=setup([image,comment('text','后续怎么排班？')],items=>model(items.map(row=>({row:row.row,intent:'无关'}))));
 const result=await x.acquisition.reanalyze({postId:x.post.id});
 assert.deepEqual(x.calls.flatMap(c=>c.input.comments.map(row=>row.text)),['后续怎么排班？']);
 assert.equal(result.status,'partial');assert.equal(result.pending,1);
 assert.deepEqual(x.post.analysisResults.map(row=>row.commentId),['text']);
});

test('analysis maps short row numbers to distinct opaque source IDs and keeps original evidence',async()=>{
 const rows=[comment(firstId,'我们两家店想做统一预约小程序'),comment(secondId,'库存总是对不上，有没有适合门店的进销存？'),comment('like','👍 点赞！'),comment('vendor','我们专做小程序开发，有需要可以找我。')];
 const x=setup(rows,items=>model(items.map(c=>({row:c.row,intent:'明确需求',quote:c.text,need:'门店系统'}))));
 const result=await x.acquisition.reanalyze({postId:x.post.id});
 assert.equal(result.status,'completed');
 assert.equal(result.analyzed,4);
 assert.equal(result.leads,2);
 assert.equal(x.calls[0].options.json,true);
 assert.equal(JSON.stringify(x.calls[0].input).includes(firstId),false);
 assert.equal(JSON.stringify(x.calls[0].input).includes('测试商户'),false);
 assert.deepEqual(x.post.analysisResults.map(r=>r.intent),['明确需求','明确需求','无关','同行推广']);
 assert.deepEqual(x.state.leads.map(l=>l.commentId).sort(),[firstId,secondId]);
 assert.ok(x.state.leads.every(l=>l.comment.includes(l.quote)));
 await x.acquisition.reanalyze({postId:x.post.id});
 assert.equal(x.calls.length,1);
 assert.equal(x.state.leads.length,2);
 assert.deepEqual(x.progress.at(-1).pending,0);
});

test('truncated JSON causes smaller retries while checked rows from a partial response are retained',async()=>{
 const rows=Array.from({length:20},(_,i)=>comment(String(i),'样本'+i));
 const x=setup(rows,items=>{
  if(items.length===20)return {message:{content:'{"items":['},finishReason:'length',model:'test-model'};
  return model(items.map(c=>({row:c.row,intent:'无关'})));
 });
 await x.acquisition.reanalyze({postId:x.post.id});
 assert.deepEqual(x.calls.map(c=>c.input.comments.length),[20,10,10]);
 assert.ok(x.progress.some(p=>p.analyzed>0&&p.pending>0));
 assert.equal(x.post.analysisResults.length,20);
});

test('模型只漏回部分行时一起复核，已验证的行不再发送',async()=>{
 const rows=Array.from({length:20},(_,i)=>comment(String(i),'样本'+i));
 const x=setup(rows,(items,_options,call)=>model((call===1?items.slice(0,12):items).map(c=>({row:c.row,intent:'无关'}))));
 const result=await x.acquisition.reanalyze({postId:x.post.id});
 assert.deepEqual(x.calls.map(c=>c.input.comments.length),[20,8]);
 assert.deepEqual(x.calls[1].input.comments.map(c=>c.text),rows.slice(12).map(c=>c.text));
 assert.equal(result.analyzed,20);
});

test('较大的复核批次仍不可用时，降到四条一批再逐条核验',async()=>{
 const rows=Array.from({length:20},(_,i)=>comment(String(i),'样本'+i));
 const x=setup(rows,items=>items.length>4?model([]):model(items.map(c=>({row:c.row,intent:'无关'}))));
 const result=await x.acquisition.reanalyze({postId:x.post.id});
 assert.deepEqual(x.calls.map(c=>c.input.comments.length),[20,10,4,4,4,4,4]);
 assert.equal(result.analyzed,20);
});

test('短评论明确引用全文时，模型同时返回的空 quote 不会使有效证据进入重试',async()=>{
 const source='我想定制一个库存管理小程序';
 const x=setup([comment('buyer',source)],()=>model([{row:1,intent:'明确需求',quote:'',whole:true}]));
 const result=await x.acquisition.reanalyze({postId:x.post.id});
 assert.equal(x.calls.length,1);
 assert.equal(result.analyzed,1);
 assert.equal(x.state.leads[0].quote,source);
});

test('a merchant can describe their business or use brackets in a genuine purchasing question',async()=>{
 const rows=[comment('a','我们是做美容院的，想做一个预约小程序，有合适的开发团队吗？'),comment('b','[想采购库存软件]')];
 const x=setup(rows,items=>model(items.map(c=>({row:c.row,intent:'明确需求',quote:c.text}))));
 const result=await x.acquisition.reanalyze({postId:x.post.id});
 assert.equal(result.leads,2);
 assert.ok(x.state.leads.every(lead=>lead.need&&lead.quote===lead.comment));
});

test('price or feature questions stay exploratory; an explicit procurement request can also ask the price',async()=>{
 const rows=[comment('a','两家店买这套会员系统怎么收费？'),comment('b','预约系统支持自己改约吗？'),comment('c','准备采购一套库存管理软件，怎么收费？'),
  comment('buy','怎么买'),comment('demo','在哪里可以试用？'),comment('commit','我们准备买一套会员系统，怎么买？')];
 const x=setup(rows,items=>model(items.map(c=>({row:c.row,intent:'明确需求',quote:c.text}))));
 await x.acquisition.reanalyze({postId:x.post.id});
 assert.deepEqual(x.post.analysisResults.map(r=>r.intent),['需要了解','需要了解','明确需求','需要了解','需要了解','明确需求']);
});

test('原文相同的旧购买方式询问能纠正等级，保留跟进并复用已核实的引用',async()=>{
 const row=comment('old-inquiry','怎么买');
 const x=setup([row],()=>assert.fail('可从已核实原文纠正，无需重新问模型'));
 x.post.analysisResults=[{commentId:row.id,fingerprint:digest([row.id,row.text]),intent:'明确需求',quote:row.text,at:'2026-12-02T00:00:00Z'}];
 x.state.leads.push({id:'lead',postId:x.post.id,commentId:row.id,comment:row.text,intent:'明确需求',quote:row.text,status:'已联系'});
 const result=await x.acquisition.reanalyze({postId:x.post.id});
 assert.equal(result.requests,0);assert.equal(result.pending,0);
 assert.equal(x.post.analysisResults[0].intent,'需要了解');
 assert.deepEqual(x.state.leads.map(v=>[v.id,v.intent,v.status]),[['lead','需要了解','已联系']]);
});

test('手动复核按指定主题和核实的原帖正文理解评论，拒绝主题范围外的作品',async()=>{
 const x=setup([comment('r','需要一套系统')],()=>model([{row:1,intent:'无关'}]));
 x.state.campaigns.push({id:'old',industry:'跨行业',goal:'寻找技术合伙人'},
  {id:'chosen',industry:'门店管理',goal:'核实预约工具的客户需求'}, {id:'unrelated',industry:'仓储'});
 x.post.campaignIds=['old','chosen'];
 Object.assign(x.post,{summary:'搜索卡片摘要',body:'已核对的原帖正文，包含预约工具的工作流程。',bodySource:'原帖正文'});
 await assert.rejects(x.acquisition.reanalyze({postId:x.post.id,campaignId:'unrelated'}),{code:'post_outside_campaign'});
 await x.acquisition.reanalyze({postId:x.post.id,campaignId:'chosen'});
 const input=x.calls[0].input;
 assert.equal(input.goal,'核实预约工具的客户需求');
 assert.equal(input.industry,'门店管理');
 assert.equal(input.post.summary,x.post.body);
});

test('评论类型和意向同批返回，类型原文独立核验且不把询价当成下单',async()=>{
 const rows=[comment('price','这个预约系统多少钱？'),comment('feedback','新版第二处终于和旧版一致了。'),
  comment('invalid','周二的空气正好。'),comment('seller','我们专做小程序开发，有需要可以找我。')];
 const x=setup(rows,()=>model([
  {row:1,intent:'需要了解',whole:true,type:'购买下单',typeQuote:'多少钱'},
  {row:2,intent:'无关',type:'使用反馈',typeQuote:'终于和旧版一致了'},
  {row:3,intent:'无关',type:'价格咨询',typeQuote:'不知道费用'},
  {row:4,intent:'同行推广',type:'定制开发',typeQuote:'专做小程序开发'}
 ]));
 const result=await x.acquisition.reanalyze({postId:x.post.id});
 assert.equal(x.calls.length,1);
 assert.equal(result.categorized,4);
 assert.deepEqual(x.acquisition.categories.view().posts[0].comments.map(c=>c.commentCategory),['价格咨询','使用反馈','非意向互动','同行推广']);
 assert.equal(x.post.comments[1].typeAssessment.evidence,'终于和旧版一致了');
 assert.deepEqual(x.state.leads.map(l=>l.commentId),['price']);
});

test('本地规则可分类无购买意向的评论，并对更新后的原文重新分类',async()=>{
 const rows=[comment('partner','想找合伙人一起开店，方便交流吗？'),comment('tips','去年我在这附近开过店，可以分享踩坑经验。'),
  comment('like','太棒了！'),comment('unknown','换个位置吧。')];
 const x=setup(rows,()=>assert.fail('本地分析不应发模型请求'));
 const analyze=()=>x.acquisition.analyze(x.post,new AbortController().signal,null,{rulesOnly:true});
 const result=await analyze();
 assert.equal(result.categorized,4);
 assert.deepEqual(x.acquisition.categories.view().posts[0].comments.map(c=>c.commentCategory),['合作交流','经验交流','非意向互动','其他评论']);
 assert.equal(x.state.leads.length,0);
 x.post.comments[0].text='请问试用预约系统可以吗？';
 await analyze();
 assert.equal(x.acquisition.categories.view().posts[0].comments[0].commentCategory,'预约试用');
});

test('the public post_analyze tool can finish saved comments without an open account or browser',async()=>{
 const x=setup([comment('c','路过')],items=>model(items.map(c=>({row:c.row,intent:'无关'}))));
 const {store,ai,config}=x.acquisition.s;
 store.data.profiles=[];store.data.drafts=[];store.log=async()=>{};
 const service=new RpaService(store,{}, {...config,maxQueue:4});
 Object.defineProperty(service,'ai',{value:ai});
 assert.equal((await service.call('post_analyze',{postId:x.post.id})).analyzed,1);
 assert.equal((await service.call('post_analyze',{postId:x.post.id})).pending,0);
 assert.equal(x.calls.length,1);
 assert.equal(store.data.drafts.length,0);
});

test('large comments are sent whole in separate batches and a hard provider error preserves previous results',async()=>{
 const long=comment('long','说明'.repeat(9000)+'我在找库存管理系统');
 const other=comment('short','另一条');
 let available=false;
 const x=setup([long,other],items=>{
  if(items[0].text===other.text&&!available)throw Object.assign(new Error('模型连接超时'),{code:'ai_timeout'});
  return model(items.map(c=>c.text===long.text?{row:c.row,intent:'明确需求',quote:'我在找库存管理系统'}:{row:c.row,intent:'无关'}));
 });
 await assert.rejects(x.acquisition.reanalyze({postId:x.post.id}),e=>e.code==='ai_timeout');
 assert.deepEqual(x.calls.map(c=>c.input.comments.map(r=>r.text)),[[long.text],[other.text]]);
 assert.deepEqual(x.post.analysisResults.map(r=>r.commentId),['long']);
 assert.equal(x.post.analysisProgress.pending,1);
 available=true;
 await x.acquisition.reanalyze({postId:x.post.id});
 assert.deepEqual(x.calls[2].input.comments.map(r=>r.text),[other.text]);
});

test('missing, duplicated, foreign and unquoted rows remain retryable without completing the job',async()=>{
 let healthy=false;
 const rows=['有效','重复','缺失','错引'].map((s,i)=>comment(String(i+1),s));
 const x=setup(rows,items=>{
  if(healthy)return model(items.map(c=>({row:c.row,intent:'无关'})));
  const returned=[{row:99,intent:'无关'}];
  for(const c of items){
   if(c.text==='有效')returned.push({row:c.row,intent:'无关'});
   if(c.text==='重复')returned.push({row:c.row,intent:'无关'},{row:c.row,intent:'同行推广'});
   if(c.text==='错引')returned.push({row:c.row,intent:'明确需求',quote:'原文里没有这句话'});
  }
  return model(returned);
 });
 await assert.rejects(x.acquisition.reanalyze({postId:x.post.id}),e=>e.code==='ai_analysis_incomplete');
 assert.equal(x.post.analysisProgress.status,'partial');
 assert.equal(x.post.analysisProgress.pending,3);
 assert.equal(x.post.analysisResults.length,1);
 assert.equal(x.state.leads.length,0);
 assert.notEqual(x.state.jobs[0].status,'completed');
 assert.ok(x.calls.length<=6);
 assert.equal(x.calls.slice(1).some(c=>c.input.comments.some(r=>r.text==='有效')),false);
 const prior=x.calls.length;
 healthy=true;
 await x.acquisition.reanalyze({postId:x.post.id});
 assert.deepEqual(x.calls[prior].input.comments.map(c=>c.text),['重复','缺失','错引']);
 assert.equal(x.post.analysisError,null);
 assert.equal(x.post.analysisProgress.status,'completed');
});

test('cancellation discards a late model reply and resumes from the last saved batch',async()=>{
 const controller=new AbortController();
 const x=setup([comment('1','第一条'),comment('2','第二条')],(rows,options,call)=>{
  if(call===2)controller.abort();
  return model(rows.map(c=>({row:c.row,intent:'无关'})));
 },1);
 const cancelled=await x.acquisition.analyze(x.post,controller.signal);
 assert.equal(cancelled.status,'cancelled');
 assert.equal(cancelled.pending,1);
 assert.deepEqual(x.post.analysisResults.map(r=>r.commentId),['1']);
 await x.acquisition.reanalyze({postId:x.post.id});
 assert.deepEqual(x.calls.map(c=>c.input.comments[0].text),['第一条','第二条','第二条']);
});

test('a final single-row retry can cite a short comment in full and cannot use that shortcut on long text',async()=>{
 const compact=comment(firstId,'我想做一个库存管理小程序');
 const long=comment(secondId,'背景很多'.repeat(35)+'需要统一会员库存');
 const x=setup([compact,long],(rows,options,n)=>{
  if(n===1)return model([]);
  if(rows[0].text===long.text)return model([{row:1,intent:'明确需求',whole:true}]);
  if(n===2)return model([{row:1,intent:'明确需求',quote:'不存在的原话'}]);
  return model([{row:1,intent:'明确需求',whole:true}]);
 });
 await assert.rejects(x.acquisition.reanalyze({postId:x.post.id}),e=>e.code==='ai_analysis_incomplete');
 assert.equal(x.state.leads.length,1);
 assert.equal(x.state.leads[0].quote,compact.text);
 assert.equal(x.post.analysisProgress.pending,1);
 assert.equal(x.calls.filter(c=>c.input.comments.some(r=>r.text===long.text)).every(c=>c.input.comments.find(r=>r.text===long.text).wholeAllowed===false),true);
});

test('a valid legacy fingerprint is reused; changed comments are analyzed against their current text',async()=>{
 const untouched=comment(firstId,'普通路过'),changed=comment(secondId,'赞');
 const x=setup([untouched,changed],items=>model(items.map(c=>({row:c.row,intent:'无关'}))));
 x.post.analysisResults=[{commentId:firstId,fingerprint:digest([firstId,untouched.text]),intent:'无关'}, {commentId:secondId,fingerprint:digest([secondId,'想做预约管理系统']),intent:'明确需求'}];
 x.state.leads.push({id:digest([x.post.id,secondId]),postId:x.post.id,commentId:secondId,intent:'明确需求',comment:'想做预约管理系统',quote:'预约管理系统',status:'已联系',replyText:'历史回复'});
 await x.acquisition.reanalyze({postId:x.post.id});
 assert.deepEqual(x.calls[0].input.comments.map(c=>c.text),['赞']);
 assert.equal(x.post.analysisResults.length,2);
 assert.equal(x.state.leads.length,0);
 assert.ok(JSON.stringify(x.post).includes('历史回复'));
});

test('reopening a saved running analysis retains its checkpoint and marks it interrupted',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rpa-analysis-checkpoint-'));
 t.after(async()=>{assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep));await fs.rm(dir,{recursive:true,force:true});});
 const store=new Store(dir);
 const first=comment(firstId,'普通路过'),second=comment(secondId,'还有一条');
 const post={id:'p',campaignIds:[],comments:[first,second],analysisProgress:{status:'running',total:2,analyzed:1,pending:1},analysisResults:[{commentId:firstId,fingerprint:digest([firstId,first.text]),intent:'无关'}]};
 store.data.acquisition={campaigns:[],posts:[post],leads:[],jobs:[{kind:'analysis',status:'running'}]};
 await store.save();
 const reopened=await Store.open(dir);
 assert.equal(reopened.data.acquisition.jobs[0].status,'interrupted');
 assert.equal(reopened.data.acquisition.posts[0].analysisProgress.status,'interrupted');
 assert.equal(reopened.data.acquisition.posts[0].analysisResults.length,1);
 let requested;
 const service={store:reopened,config:{acquisition:{analysisBatchSize:20,taskTimeoutMs:30000}},changed(){},ai:{complete:async messages=>{
  requested=JSON.parse(messages.at(-1).content).comments.map(c=>c.text);
  return model([{row:1,intent:'无关'}]);
 }}};
 const acquisition=new Acquisition(service);acquisition.categories.schedule=()=>{};
 const result=await acquisition.reanalyze({postId:'p'});
 assert.deepEqual(requested,[second.text]);assert.equal(result.pending,0);
});

test('conflicting legacy judgments for one fingerprint require one fresh model judgment',async()=>{
 const c=comment(firstId,'我想找库存软件');
 const x=setup([c],items=>model(items.map(r=>({row:r.row,intent:'明确需求',quote:c.text}))));
 const fingerprint=digest([c.id,c.text]);
 x.post.analysisResults=['明确需求','无关'].map(intent=>({commentId:c.id,fingerprint,intent}));
 x.state.leads.push({id:digest([x.post.id,c.id]),postId:x.post.id,commentId:c.id,intent:'明确需求',comment:c.text,quote:c.text,status:'已联系',replyText:'保留已有草稿'});
 await x.acquisition.reanalyze({postId:x.post.id});
 assert.equal(x.calls.length,1);
 assert.equal(x.post.analysisResults.length,1);
 assert.equal(x.state.leads.length,1);
 assert.equal(x.state.leads[0].replyText,'保留已有草稿');
});

test('JSON output is opt-in and the gateway finish reason reaches the classifier',async t=>{
 const bodies=[];
 const server=http.createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  bodies.push(JSON.parse(body));res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({choices:[{finish_reason:'length',message:{content:'{"items":['}}]}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 process.env.RPA_ANALYSIS_TEST_KEY='test-only-key';
 t.after(()=>delete process.env.RPA_ANALYSIS_TEST_KEY);
 const ai=new AiClient({model:'deepseek-fixture',baseUrl:'http://127.0.0.1:'+server.address().port,keyEnv:'RPA_ANALYSIS_TEST_KEY'});
 const result=await ai.complete([{role:'user',content:'json'}],{json:true,maxTokens:2800});
 await ai.complete([{role:'user',content:'text'}]);
 assert.deepEqual(bodies[0].response_format,{type:'json_object'});
 assert.equal(bodies[0].max_tokens,2800);
 assert.equal(bodies[0].temperature,0);
 assert.equal(bodies[1].temperature,undefined);
 assert.equal(bodies[1].response_format,undefined);
 assert.equal(result.finishReason,'length');
});
