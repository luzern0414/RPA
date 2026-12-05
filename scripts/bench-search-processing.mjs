// Compare the real search/storage path on repeatable, overlapping public-author page fixtures.
// All state belongs to a fresh local fixture. No external requests or time delays are simulated.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {journeyFixture} from './journey-fixture.mjs';
const root=await fs.realpath('.cache');
const owner='a'.repeat(24);
const pageCount=12,perPage=24,stride=12;
const query='美容院预约总冲突';
const title='美容院预约总冲突，该怎么安排？';
function note(n){
  const id=n.toString(16).padStart(24,'0');
  return {id,title:title+n,url:`https://www.xiaohongshu.com/user/profile/${owner}/${id}`};
}
async function sample(){
  const dir=await fs.mkdtemp(path.join(root,'precision-run-'));
  let fixture;
  try{
    fixture=await journeyFixture(dir);
    const {store,service}=fixture, data=store.data.acquisition;
    const seed={...note(740001),id:'xhs:'+note(740001).id,platform:'xhs',campaignIds:['coffee'],comments:[],keywords:[]};
    data.posts=[seed,...Array.from({length:1200},(_,i)=>({id:`douyin:${800000+i}`,platform:'douyin',title:'历史笔记',comments:[],keywords:[],campaignIds:[]}))];
    let page=0,writes=0;
    const asPage=()=>({authorId:owner,sourcePostId:seed.id,url:`https://www.xiaohongshu.com/user/profile/${owner}`,source:'live_browser_dom',searchState:'author_notes',searchAction:'public_author_notes',authorEnd:page===pageCount-1,posts:Array.from({length:perPage},(_,i)=>note(1000+page*stride+i))});
    service.browser.searchPlatformPage=()=>{throw Error('作者来源不应调用全站搜索');};
    service.browser.readXhsAuthorNotes=async()=>asPage();
    service.browser.advanceXhsAuthorNotes=async()=>{page++;return asPage();};
    const save=store.save.bind(store);store.save=async()=>{writes++;return save();};
    const start=performance.now();
    const result=await service.acquisition.search({scope:'account',profileId:'fixture-xhs',campaignId:'coffee',authorSourcePostId:seed.id,query,serial:true});
    const ms=Math.round(performance.now()-start);
    const expected=perPage+(pageCount-1)*stride;
    assert.equal(result.status,'completed');assert.equal(result.posts,expected);assert.equal(data.history[0].added,expected);
    const reopened=await store.constructor.open(dir);
    assert.equal(reopened.data.acquisition.history[0].postIds.length,expected);
    assert.equal(reopened.data.acquisition.posts.length,1201+expected);
    return {ms,writes,pages:page+1,uniquePosts:expected,persisted:true};
  }finally{
    await fixture?.close();
    const target=await fs.realpath(dir);
    if(path.dirname(target)!==root||!path.basename(target).startsWith('precision-run-'))throw Error('Unexpected fixture path');
    await fs.rm(target,{recursive:true,force:true,maxRetries:3});
  }
}
// Warm up separately, measure independent cold stores in the same process.
await sample();const runs=[];for(let i=0;i<5;i++)runs.push(await sample());
console.log(JSON.stringify({runs,medianMs:runs.map(r=>r.ms).sort((a,b)=>a-b)[2],writes:runs[0].writes}));
