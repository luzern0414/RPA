import test from 'node:test';
import assert from 'node:assert/strict';
import {readXhsAuthorNotes,advanceXhsAuthorNotes} from '../src/xhs-author-notes.mjs';
const host='https://www.xiaohongshu.com',home=host+'/explore',seed={id:'xhs:'+'b'.repeat(24),url:home+'/'+'b'.repeat(24)};
const profile={platform:'xhs'},owner='a'.repeat(24),authorURL=host+'/user/profile/'+owner,other=authorURL.replace(owner,'c'.repeat(24));
const card={id:'d'.repeat(24),title:'笔记',url:authorURL+'/'+'d'.repeat(24)};
const signal=new AbortController().signal;
function reader({source=seed.url,arrival=[authorURL],first=authorURL,gate,afterCard,empty=false}={}){
 const visits=[];let step=0,current=source,doc=1,reads=0;
 return {visits,config:{browseDelayMs:0},get reads(){return reads;},async open(_p,url){visits.push(url);if(visits.length===2){current=arrival[0];doc++;}return {url:visits.length===1?home:first};},
  async evaluate(_p,_fn,{kind}){
   if(!kind)return {gate,url:current,documentTime:doc};
   if(kind==='author')return {url:source,documentTime:doc,authorURL};
   if(kind==='advance')return {url:current,documentTime:doc};
   const data={url:current,documentTime:doc,empty,posts:empty?[]:[card]};
   reads++;
   if(current===authorURL&&afterCard==='gate')gate='verification_required';
   if(current===authorURL&&afterCard==='reload')doc++;
   if(step+1<arrival.length)current=arrival[++step];
   return data;
  }};
}
const read=b=>readXhsAuthorNotes(b,profile,seed,signal);
test('作者主页跳转首帧仍是原帖，读取当前窗口核实到达作者主页，不重复导航',async()=>{
 const b=reader({first:seed.url,arrival:[seed.url,authorURL]});assert.equal((await read(b)).posts[0].id,card.id);assert.deepEqual(b.visits,[seed.url,authorURL]);
});
test('跳转到其他原帖、其他作者和出现验证时停止',async()=>{
 for(const [opts,code,count] of [[{source:home+'/'+'c'.repeat(24)},'page_changed',1],[{arrival:[other]},'page_changed',2],[{gate:'verification_required'},'verification_required',1]]){
  const b=reader(opts);await assert.rejects(read(b),{code});assert.equal(b.visits.length,count);
 }
});
test('读到卡片后同时出现验证或当前文档重载，丢弃该批',async()=>{
 for(const [afterCard,code] of [['gate','verification_required'],['reload','page_changed']])await assert.rejects(read(reader({afterCard})),{code});
});
test('确认空列表需要同一主页两次相符的空态',async()=>{
 const b=reader({empty:true});assert.deepEqual((await read(b)).posts,[]);assert.equal(b.reads,2);
});
test('翻页途中出现验证或换页，不返回第二批',async()=>{
 for(const [afterCard,code] of [['gate','verification_required'],['reload','page_changed']]){
  const b=reader({afterCard});await b.open(profile,seed.url);await b.open(profile,authorURL);
  await assert.rejects(advanceXhsAuthorNotes(b,profile,{url:authorURL,authorId:owner,authorDocumentTime:2},signal),{code});
 }
});
