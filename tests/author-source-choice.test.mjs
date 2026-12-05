import assert from 'node:assert/strict';
import test from 'node:test';
import {chooseAuthorSource,isAuthorSeed} from '../src/author-source-choice.mjs';
import {compileSearchQuery} from '../src/search-query.mjs';
const campaign={id:'salon',name:'美容院',keywords:[]},readerId='one',q='美容院预约冲突',id='a'.repeat(24);
const seed=(title,extra={})=>({id:'xhs:'+id,platform:'xhs',url:'https://www.xiaohongshu.com/explore/'+id,campaignIds:['salon'],title,...extra});
const lookup=(posts,query=q,selected)=>chooseAuthorSource({campaign,posts,selected,query,readerId});
test('工具栏、采集和恢复使用同一标题判据，显式选词不退回行业',()=>{
 const stale=seed('美容院的鲜花',{comments:[{}],keywords:[q]}),valid=seed('美容店约客总撞时间');
 assert.equal(lookup([stale,valid]).title,valid.title);assert.equal(lookup([stale]),null);
 assert.equal(lookup([valid],q,{...valid,campaignIds:['other']}),null);
 assert.equal(lookup([valid],q,stale).title,stale.title);
 assert.equal(lookup([stale,valid],'').term,'美容院');
 const generic=seed(q,{titleSource:'搜索卡片'});assert.equal(lookup([generic]),null);
 assert.equal(lookup([{...generic,keywords:[q]}]).term,q);
});
test('不选外站、错误的作品编号或不能在受检站点展开的原帖',()=>{
 const post=seed(q);assert.ok(isAuthorSeed(post));
 for(const url of [post.url.replace(id,'c'.repeat(24)),post.url+'#dialog',post.url.replace('www.',''),post.url.replace('https:','http:'),post.url.replace('.com/','.com.example/')])
  assert.equal(lookup([{...post,url}]),null,url);
});
test('长词可选到同一事项的作者，仍以完整关键词筛选其作品',()=>{
 const term='美容院预约冲突 用什么系统',source=seed('美容院预约管理'),broad=seed('美容院管理系统使用方法');
 const c=lookup([broad,source],term);assert.equal(c.term,term);assert.equal(c.title,source.title);
 assert.equal(compileSearchQuery(term).matchesPost(source),false);
 assert.equal(lookup([broad,seed('美容院装修。下一条分享预约方法'),seed('周年庆 #美容院 #预约')],term),null);
 const body=seed('一周记录',{body:'美容院怎么用系统避免预约冲突',bodySource:'原帖正文'});
 assert.equal(lookup([source,body],term).title,body.title);
});
test('自动选择时，已配置且有来源的业务词优先于宽泛行业',()=>{
 const p=seed('民宿逐件清点待洗的布草'),c={...campaign,name:'民宿布草交接',industry:'民宿',keywords:[{query:'民宿'},{query:'民宿布草清点'}]};
 const args={campaign:c,posts:[p],readerId};
 assert.equal(chooseAuthorSource(args).term,'民宿布草清点');
 assert.equal(chooseAuthorSource({...args,campaign:{...c,name:'民宿'}}).term,'民宿布草清点');
});
test('空主题只复用已有主题中完整命中业务词的官网原帖',()=>{
 const outside={campaignIds:['other']},valid=seed('美容店约客总撞时间',outside),stale=seed('美容院预约管理',outside);
 const unknown=seed(q,{...outside,titleSource:'搜索卡片'});
 const choose=(posts,fallbackPosts,selected)=>chooseAuthorSource({campaign:{...campaign,name:q},posts,fallbackPosts,selected,readerId});
 assert.equal(choose([], [stale,unknown]),null);
 assert.equal(choose([], [stale,unknown,valid]).title,valid.title);
 assert.equal(choose([seed('美容院预约冲突怎么处理')],[valid]).title,'美容院预约冲突怎么处理');
 assert.equal(choose([], [valid],stale),null);
 assert.equal(choose([], [{...valid,campaignIds:[]}]),null);
});
test('空主题已经读过零命中的署名时，同词优先核对尚未读过的另一位作者',()=>{
 const source=(letter,authorId)=>{const nativeId=letter.repeat(24);return seed('美容院预约冲突怎么处理',{
  id:'xhs:'+nativeId,url:'https://www.xiaohongshu.com/explore/'+nativeId,authorId,campaignIds:['other']
 });};
 const first=source('a','1'.repeat(24)),sameAuthor=source('b',first.authorId),other=source('c','2'.repeat(24));
 const sample={query:q,platform:'xhs',source:'public_author_notes',sourcePostId:first.id,status:'partial',posts:0,observedPosts:10,observedMatched:0};
 const choose=(searches,fallbackPosts=[first,sameAuthor,other])=>chooseAuthorSource({campaign:{...campaign,name:q,searches},posts:[],fallbackPosts,readerId});
 assert.equal(choose([]).id,first.id);
 assert.equal(choose([sample]).id,other.id);
 assert.equal(choose([sample],[first,sameAuthor]).id,first.id);
 assert.equal(choose([{...sample,query:'美容院预约管理'}]).id,first.id);
 assert.equal(choose([{...sample,status:'blocked',observedPosts:undefined,observedMatched:undefined}]).id,first.id);
 assert.equal(choose([sample,{...sample,sourcePostId:sameAuthor.id,posts:1,observedMatched:1}]).id,first.id);
});
test('连续单字组成的物品和操作须有文字关联，保留物品整体和历史版本',()=>{
 for(const [query,yes,no] of [
  ['民宿布草清点','民宿打烊前逐件清点待洗的布草','民宿布草破损，前台清点的是钥匙'],
  ['酒店客衣送洗','酒店员工帮忙送洗这批客衣','酒店客衣登记遗失，另外把工服送洗'],
  ['仓库布卷清点','仓库今天清点库存的布卷','仓库的布卖完了，清点剩余画卷'],
 ]){
  const rule=compileSearchQuery(query);assert.equal(rule.matches(yes),true,query);assert.equal(rule.matches(no),false,query);
 }
 assert.equal(compileSearchQuery('民宿布草清点').minimumVersion,7);assert.equal(compileSearchQuery('酒店客房保洁').minimumVersion,8);
});
