import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {unzipSync,strFromU8} from 'fflate';
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';

async function fixture(t){
 const base=path.resolve('test-results');await fs.mkdir(base,{recursive:true});const dir=await fs.mkdtemp(path.join(base,'account-export-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:3}));const store=await Store.open(dir);
 const rows=[['xhs','1234567890abcdef12345678','00012345'],['douyin','MS4Customer','account.001']];
 const posts=[],leads=[],customerAccounts=[];
 for(const [platform,authorId,number] of rows){
  const postId=platform+':'+(platform==='xhs'?'2'.repeat(24):'12345');
  const authorURL=platform==='xhs'?'https://www.xiaohongshu.com/user/profile/'+authorId:'https://www.douyin.com/user/'+authorId;
  const comment={id:'comment-'+platform,text:'请问怎么收费？',author:'商户',author_id:authorId,publishedAt:'2026-11-29T01:00:00Z'};
  const url=platform==='xhs'?'https://www.xiaohongshu.com/explore/'+'2'.repeat(24):'https://www.douyin.com/video/12345';
  posts.push({id:postId,platform,url,title:'门店系统',campaignIds:['A'],comments:[comment]});
  leads.push({id:'lead-'+platform,postId,commentId:comment.id,platform,author:'商户',authorId,authorURL,comment:comment.text,need:'了解价格',intent:'需要了解',status:'待跟进',campaignIds:['A'],sourceURL:url});
  customerAccounts.push({customerId:platform+':'+authorId,platform,authorId,account:number,sourceURL:authorURL,observedAt:'2026-11-30T00:00:00Z',status:'verified',source:'profile_dom'});
 }
 Object.assign(store.data.acquisition,{posts,leads,customerAccounts,campaigns:[{id:'A'}]});await store.save();
 return new RpaService(store,{}, {maxQueue:20,ai:{}});
}
function workbook(bytes){
 const zip=unzipSync(bytes);const strings=[...strFromU8(zip['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/gu)].map(m=>[...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)].map(v=>v[1]).join(''));
 const cell=(sheet,ref)=>{const xml=strFromU8(zip['xl/worksheets/sheet'+sheet+'.xml']);const match=new RegExp('<c\\b[^>]*r="'+ref+'"[^>]*>([\\s\\S]*?)</c>','u').exec(xml);const value=/<v>(.*?)<\/v>/u.exec(match?.[1]||'')?.[1];return value===undefined?null:strings[Number(value)];};
 return {zip,cell};
}
test('三张导出表使用相同的可搜索账号原文和平台账号类型',async t=>{
 const service=await fixture(t);
 await service.call('customer_followup',{customerId:'xhs:1234567890abcdef12345678',requestId:'account-export-followup',text:'下周回访'});
 const result=await service.call('customer_export',{});const {cell}=workbook(await fs.readFile(result.path));
 const expected=new Map(service.state().acquisition.customers.map(c=>[c.id,[c.publicAccount,c.platform==='xhs'?'小红书号':'抖音号']]));
 for(const n of [4,5]){
  assert.deepEqual([cell(1,'C'+n),cell(1,'D'+n)],expected.get(cell(1,'K'+n)));
  assert.deepEqual([cell(2,'C'+n),cell(2,'D'+n)],expected.get(cell(2,'L'+n)));
 }
 assert.equal(cell(3,'C4'),'00012345');
 assert.equal(result.followupCount,1);
});
test('按公开抖音号检索导出，保持当前计划和完整需求范围',async t=>{
 const service=await fixture(t);const result=await service.call('customer_export',{campaignId:'A',query:'account.001',platform:'douyin'});
 assert.equal(result.count,1);assert.equal(result.leadCount,1);
 const {cell}=workbook(await fs.readFile(result.path));assert.equal(cell(1,'C4'),'account.001');
});
