import {setTimeout as delay} from 'node:timers/promises';
import {ensure} from './policy.mjs';
import {platformAccess} from './platform-pause.mjs';

const homes={xhs:'https://www.xiaohongshu.com/user/profile/',douyin:'https://www.douyin.com/user/'};
const absent=/^(?:0+|unknown|undefined|null|none|anonymous|deleted|uid|sec_uid|user_id)$/iu;
export function cleanPublicAccount(value,authorId){
 const text=typeof value==='string'?value.trim():Number.isSafeInteger(value)&&value>0?String(value):'';
 return /^[A-Za-z\d][A-Za-z\d_.-]{0,63}$/u.test(text)&&!absent.test(text)&&text!==authorId?text:null;
}
function matchingHome(value,platform,authorId){
 try{
  const url=new URL(value),host=new URL(homes[platform]).hostname;
  if(url.protocol!=='https:'||url.username||url.password||url.port||![host,host.slice(4)].includes(url.hostname))return null;
  const prefix=platform==='xhs'?'/user/profile/':'/user/';
  if(url.pathname.replace(/\/$/u,'')!==prefix+authorId)return null;
  return homes[platform]+authorId;
 }catch{return null;}
}
const recordKey=(customerId,platform,authorId)=>JSON.stringify([customerId,platform,authorId]);
function verifiedRecords(records){
 const byCustomer=new Map();
 for(const row of Array.isArray(records)?records:[]){
  if(!row?.authorId||!Object.hasOwn(homes,row.platform)||row.source!=='profile_dom'||row.status!=='verified')continue;
  const at=Date.parse(row.observedAt);
  if(!Number.isFinite(at)||!row.customerId||!matchingHome(row.sourceURL,row.platform,row.authorId)||!cleanPublicAccount(row.account,row.authorId))continue;
  const key=recordKey(row.customerId,row.platform,row.authorId);
  const previous=byCustomer.get(key);
  if(!previous||Date.parse(previous.observedAt)<at)byCustomer.set(key,row);
 }
 return byCustomer;
}

export function peopleWithVerifiedAccounts(people,records){
 const result={...people};
 for(const row of verifiedRecords(records).values()){
  const key=row.platform+':'+row.authorId;
  if(row.customerId!==key)continue;
  const saved=result[key];
  if(saved?.publicAccount&&Date.parse(saved.verifiedAt)>=Date.parse(row.observedAt))continue;
  result[key]={...saved,key,platform:row.platform,authorId:row.authorId,publicAccount:cleanPublicAccount(row.account,row.authorId),verifiedAt:row.observedAt};
 }
 return result;
}

export function applyCustomerAccounts(customers,records=[]){
 const latest=verifiedRecords(records);
 return customers.map(customer=>{
  const base=cleanPublicAccount(customer.platform==='xhs'?customer.xhsNumber:customer.douyinNumber,customer.authorId);
  const record=latest.get(recordKey(customer.id,customer.platform,customer.authorId));
  const account=record?cleanPublicAccount(record.account,customer.authorId):base;
  return {...customer,publicAccount:account,xhsNumber:customer.platform==='xhs'?account:null,
   douyinNumber:customer.platform==='douyin'?account:null,accountSource:record?{sourceURL:record.sourceURL,observedAt:record.observedAt}:null};
 });
}

// Runs in the platform page; only the requested profile's own account label is evidence.
export function inspectCustomerAccount({platform,authorId}){
 const origin=platform==='xhs'?'https://www.xiaohongshu.com':'https://www.douyin.com';
 const prefix=platform==='xhs'?'/user/profile/':'/user/';
 const result={status:'missing',platform,authorId,account:null,sourceURL:origin+prefix+authorId,message:'主页未显示公开账号'};
 const url=new URL(location.href);
 if(url.protocol!=='https:'||url.username||url.password||url.port||![new URL(origin).hostname,new URL(origin).hostname.slice(4)].includes(url.hostname)||url.pathname.replace(/\/$/u,'')!==prefix+authorId)return {...result,message:'当前主页与客户身份不一致'};
 const visible=n=>Boolean(n?.getClientRects().length&&getComputedStyle(n).visibility!=='hidden'&&getComputedStyle(n).display!=='none');
 const scope=platform==='xhs'?document.querySelector('#userPageContainer'):document;
 const roots=[...(scope?.querySelectorAll(platform==='xhs'?'.user-info':'[data-e2e="user-detail"]')||[])]
  .filter(n=>visible(n)&&!n.closest('aside,nav,[class*="recommend"]'));
 if(roots.length!==1){
  const body=document.body?.innerText||'';
  const blocked=/请完成.{0,8}验证|安全验证|滑块验证|访问过于频繁|访问受限|暂时无法访问/u.test(body);
  return {...result,status:blocked?'blocked':'missing',message:blocked?'平台要求验证或暂缓访问':'未找到唯一的本人资料区'};
 }
 const root=roots[0];
 const nodes=[...root.querySelectorAll(platform==='xhs'?'.user-redId':'p > span:first-child')]
  .filter(n=>visible(n)&&!n.closest('.user-desc,[data-e2e="user-desc"],[class*="signature"],[class*="recommend"]'));
 const pattern=platform==='xhs'?/^小红书号\s*[：:]\s*([A-Za-z\d][A-Za-z\d_.-]{0,63})\s*$/u:/^抖音号\s*[：:]\s*([A-Za-z\d][A-Za-z\d_.-]{0,63})\s*$/u;
 const values=new Set(nodes.map(n=>pattern.exec((n.innerText||'').trim())?.[1]).filter(v=>v&&v!==authorId&&!/^(?:0+|unknown|undefined|null|sec_uid|user_id)$/iu.test(v)));
 if(values.size!==1)return {...result,message:values.size?'本人资料区账号不唯一':'主页未显示公开账号'};
 const images=[...root.querySelectorAll('.avatar img,img.avatar,.user-image img,[data-e2e="user-avatar"] img')].filter(visible);
 const urls=new Set(images.map(img=>img.currentSrc||img.getAttribute('data-src')||img.src).filter(Boolean));
 return {...result,status:'verified',account:[...values][0],...(urls.size===1?{avatar:[...urls][0]}:{}),message:'已读取公开账号'};
}

async function saveAccount(acquisition,customer,result){
 const previous=acquisition.data.customerAccounts;
 const rows=Array.isArray(previous)?previous:[];
 const old=rows.find(r=>r.customerId===customer.id&&r.authorId===customer.authorId&&r.platform===customer.platform);
 const at=new Date().toISOString();
 const entry=result.status!=='verified'&&old?.status==='verified'?{...old,lastAttemptAt:at,lastAttemptStatus:result.status,lastAttemptMessage:result.message}:
  {customerId:customer.id,platform:customer.platform,authorId:customer.authorId,account:result.status==='verified'?result.account:null,
   sourceURL:customer.authorURL,observedAt:at,status:result.status,source:'profile_dom',message:result.message};
 acquisition.data.customerAccounts=[...rows.filter(r=>r.customerId!==customer.id),entry];
 try{await acquisition.save();}catch(error){if(previous===undefined)delete acquisition.data.customerAccounts;else acquisition.data.customerAccounts=previous;throw error;}
}

export async function collectCustomerAccounts(acquisition,{customerId,campaignId,requestId,signal:taskSignal}={}){
 if(campaignId)acquisition.campaign(campaignId);
 let customers=acquisition.publicState().customers.filter(c=>!campaignId||c.campaignIds.includes(campaignId));
 if(customerId){customers=customers.filter(c=>c.id===customerId);ensure(customers.length===1,'customer_missing','找不到当前范围内的客户，请刷新客户表。');}
 const rows=customers.filter(c=>customerId||!c.publicAccount);
 if(!rows.length)return {status:'completed',requested:0,processed:0,resolved:0,missing:0,blocked:0};
 ensure(acquisition.s.browser.replyWorker,'account_browser_unavailable','公开账号读取浏览器尚未就绪。');
 const run=acquisition.job('accounts',async(job,signal)=>{
  const counts={requested:rows.length,processed:0,resolved:0,missing:0,blocked:0};
  const blocked=new Map();
  const worker=acquisition.accountReader=acquisition.s.browser.replyWorker();
  const abort=()=>{Promise.resolve(worker.closeAll()).catch(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  try{
   for(const customer of rows){
    if(signal.aborted)break;
    const access=platformAccess(acquisition.s.store.data,customer.platform);
    if(!access.readAllowed)blocked.set(customer.platform,'该平台已暂停：'+access.reason);
    if(blocked.has(customer.platform)){counts.processed++;counts.blocked++;Object.assign(job,counts,{message:blocked.get(customer.platform)});await acquisition.save();continue;}
    const profiles=acquisition.s.store.data.profiles.filter(p=>p.platform===customer.platform&&!p.temporary);
    const profile=profiles.find(p=>p.id===acquisition.s.store.data.activeProfileId)||profiles[0];
    let result;
    job.message='正在读取 '+(customer.author||'客户')+' 的公开账号';Object.assign(job,counts);await acquisition.save();
    if(!profile||!customer.authorId||!matchingHome(customer.authorURL,customer.platform,customer.authorId)){
     result={status:'missing',account:null,message:!profile?'请添加这个平台的工作账号':'没有可核实的客户主页'};
    }else{
     try{
      const page=await worker.open(profile,customer.authorURL,{activate:false});
      if(signal.aborted)break;
      if(['verification_required','rate_limited','access_denied','account_restricted','browser_crashed'].includes(page.gate)){
       await acquisition.s.observeRestriction?.(customer.platform,page.gate);
       result={status:'blocked',account:null,message:'平台要求验证或暂缓访问，请在内置浏览器处理'};
      }else{
       for(let attempt=0;attempt<6;attempt++){
        result=await worker.evaluate(profile,inspectCustomerAccount,{platform:customer.platform,authorId:customer.authorId});
        if(result.status!=='missing'||signal.aborted)break;
        if(attempt<5)await delay(200,undefined,{signal});
       }
       if(result.status==='verified'&&(!matchingHome(result.sourceURL,customer.platform,customer.authorId)||result.platform!==customer.platform||result.authorId!==customer.authorId||!cleanPublicAccount(result.account,customer.authorId)))result={status:'missing',account:null,message:'读取结果与客户主页不一致'};
       if(result.status==='missing'&&page.gate==='login_required')result={status:'blocked',account:null,message:'平台需要登录，请在内置浏览器处理'};
      }
     }catch(error){if(signal.aborted)break;result={status:error.code==='platform_gate'?'blocked':'missing',account:null,message:error.message||'主页暂时未读到公开账号'};}
    }
    if(signal.aborted)break;
    counts.processed++;counts[result.status==='verified'?'resolved':result.status==='blocked'?'blocked':'missing']++;
    if(result.status==='blocked')blocked.set(customer.platform,result.message);
    Object.assign(job,counts,{message:`公开账号 ${counts.processed}/${counts.requested} · 已读取 ${counts.resolved} · 未获取 ${counts.missing} · 待处理 ${counts.blocked}`});
    await saveAccount(acquisition,customer,result);
   }
   Object.assign(job,counts);
   if(signal.aborted)job.message='已停止账号读取，已读结果已保存';
   else if(counts.blocked)job.message+= '，平台需要处理后可重新读取';
   job.status=signal.aborted?'cancelled':counts.blocked?'partial':'completed';
   return {status:signal.aborted?'cancelled':counts.blocked?'partial':'completed',...counts};
  }finally{signal.removeEventListener('abort',abort);await worker.closeAll();if(acquisition.accountReader===worker)acquisition.accountReader=null;}
 },{requestId,signal:taskSignal});
 acquisition.accountRun=run;
 try{return await run;}finally{if(acquisition.accountRun===run)acquisition.accountRun=null;}
}

export async function stopCustomerAccounts(acquisition){
 if(acquisition.running?.job.kind==='accounts')acquisition.running.controller.abort();
 await acquisition.accountReader?.closeAll();
 await acquisition.accountRun?.catch(()=>{});
}
