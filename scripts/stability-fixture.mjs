import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';

export const postCount=256, largeThread=3000, ordinaryThread=10;
export const commentCount=largeThread+(postCount-1)*ordinaryThread;
export function populate(data,{posts=postCount,first=largeThread,rest=ordinaryThread}={}){
  const createdAt='2026-11-29T02:00:00Z', profileId='load-local';
  data.profiles=[{id:profileId,platform:'xhs',name:'压力测试',nickname:'本地测试账号',profileSyncedAt:createdAt}];
  data.activeProfileId=profileId;
  const a=data.acquisition;
  a.campaigns=[{id:'load-theme',name:'隔离测试主题',industry:'本地',goal:'复核大批量评论',keywords:[],searches:[]}];
  a.history=[];a.leads=[];a.jobs=[];
  a.posts=Array.from({length:posts},(_,i)=>{
    const serial=(100000000000000000000000n+BigInt(i)).toString(),id='xhs:'+serial;
    const comments=Array.from({length:i?rest:first},(_,j)=>({
      id:'c-'+i+'-'+j,postId:id,author:'作者 '+j,author_id:'test-author-'+j,text:'用于隔离验证分页、评论上下文及关联记录 '+i+' / '+j,
      ...(j%3===1?{parent_id:'c-'+i+'-'+(j-1)}:{}),publishedAt:createdAt,likes:j%17
    }));
    return {id,platform:'xhs',profileId,author:'测试作者',authorId:'test-'+i,url:'https://www.xiaohongshu.com/explore/'+serial,title:'本地测试作品 '+i,summary:'隔离数据',campaignIds:['load-theme'],keywords:[],createdAt,publishedAt:createdAt,comments};
  });
  return data;
}
export function populateCapacity(data,{first=2}={}){
  const n=20000;populate(data,{posts:n,first,rest:2});
  const a=data.acquisition;
  for(let i=0;i<n;i+=8){
    const p=a.posts[i],c=p.comments[0];c.author_id='stable-'+i;
    a.leads.push({id:'l-'+i,postId:p.id,profileId:p.profileId,platform:p.platform,commentId:c.id,comment:c.text,sourceURL:p.url,author:c.author,authorId:c.author_id,campaignIds:p.campaignIds,intent:'需要了解',need:c.text,status:'待跟进'});
  }
}
export function validateCounts(state,expectedPosts=postCount,expectedComments=commentCount){
  assert.equal(state.acquisition.posts.length,expectedPosts);
  assert.equal(state.acquisition.posts.reduce((sum,p)=>sum+p.comments.length,0),expectedComments);
  assert.equal(new Set(state.acquisition.posts.map(p=>p.id)).size,expectedPosts);
  for(const p of state.acquisition.posts)assert.equal(new Set(p.comments.map(c=>c.id)).size,p.comments.length);
}
export function stats(values){
  const sorted=[...values].sort((a,b)=>a-b);
  const q=p=>Math.round(sorted[Math.max(0,Math.ceil(p*sorted.length)-1)]||0);
  return {n:values.length,p50Ms:q(.50),p95Ms:q(.95),maxMs:q(1)};
}
export async function timedPool(count,concurrency,action){
  const start=performance.now(),durations=[];let next=0;
  await Promise.all(Array.from({length:concurrency},async()=>{
    while(next<count){const i=next++,begin=performance.now();await action(i);durations.push(performance.now()-begin);}
  }));
  const elapsedMs=Math.round(performance.now()-start);
  return {...stats(durations),elapsedMs,concurrency,perSecond:Math.round(10000*count/Math.max(1,elapsedMs))/10};
}
