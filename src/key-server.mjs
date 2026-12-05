import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {AccessControl} from './access.mjs';
import {openKeyVault} from './key-vault.mjs';
import {aiConfiguration} from './key-code.mjs';
import {ensure,RpaError} from './policy.mjs';
import {ManagedAccounts} from './managed-accounts.mjs';
const now=()=>new Date().toISOString(),hash=value=>createHash('sha256').update(value).digest('hex');
const visible=r=>({id:r.id,name:r.name,ownerAccountId:r.ownerAccountId||null,baseUrl:r.baseUrl,model:r.model,enabled:r.enabled,hasCode:!!r.tokenHash,createdAt:r.createdAt,updatedAt:r.updatedAt});
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};

export async function startKeyServer({dir,uiDir,port=19867,publicOrigin,requestsPerMinute=120,upstream,directory}={}){
 const vault=await openKeyVault(dir),access=await AccessControl.open(path.join(dir,'admin'),{...vault,cookieName:'dealer_keys_login'}),file=path.join(dir,'keys.json');
 let data;try{data=JSON.parse(await fs.readFile(file,'utf8'));ensure(data.version===1&&Array.isArray(data.records),'key_storage','密钥配置文件无法读取。');}catch(e){if(e.code!=='ENOENT')throw e;data={version:1,records:[]};}
 let origin,tail=Promise.resolve();const attempts=new Map();
 const serialized=fn=>{const pending=tail.catch(()=>{}).then(fn);tail=pending;return pending;};
 const save=async()=>{await fs.writeFile(file+'.tmp',JSON.stringify(data,null,2),{mode:0o600});await fs.rename(file+'.tmp',file);};
 const change=async fn=>serialized(async()=>{const before=structuredClone(data);try{const value=await fn();await save();return value;}catch(e){data=before;throw e;}});
 const record=id=>{const r=data.records.find(r=>r.id===id);ensure(r,'key_missing','此 API 配置不存在。');return r;};
 const assigned=id=>id?.startsWith('desktop-key-')?directory?.configuration(id)||{id,enabled:false,name:'本机模型配置不可用'}:record(id);
 const managed=new ManagedAccounts({data:()=>data,change,config:assigned,unseal:vault.unseal,upstream,directory});
 const limitAttempt=ip=>{const bucket=attempts.get(ip)||{count:0,at:Date.now()};if(Date.now()-bucket.at>60000){bucket.at=Date.now();bucket.count=0;}attempts.set(ip,bucket);ensure(++bucket.count<=requestsPerMinute,'rate_limited','请求过于频繁，请稍后再试。');};
 const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
 const server=http.createServer(async(req,res)=>{
  try{
   res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
   res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
   const allowedOrigins=[origin,...(publicOrigin?[new URL(publicOrigin).origin]:[])];
   if(!allowedOrigins.some(o=>new URL(o).host===req.headers.host)||req.headers.origin&&!allowedOrigins.includes(req.headers.origin)||req.headers['sec-fetch-site']==='cross-site')return json(res,403,{error:'invalid_origin',message:'请求来源无效。'});
   const url=new URL(req.url,origin);
   if(url.pathname==='/health'&&req.method==='GET')return json(res,200,{ok:true,service:'dealer-keys',version:2});
   if(url.pathname.startsWith('/api/')){
    if(directory){await directory.refresh();await managed.discoverLocal();}
    const consoleAccess=!access.data.users.length&&directory?.admin.data.users.some(u=>u.enabled)?directory.admin:access;
    let input={};
    if(req.method==='POST'){
     ensure(req.headers['content-type']?.startsWith('application/json'),'json_required','请提交 JSON 数据。');
     const maxBytes=url.pathname==='/api/model/chat/completions'?1024*1024:16384;
     const chunks=[];let length=0;for await(const part of req){length+=part.length;ensure(length<=maxBytes,'body_too_large','提交内容过大。');chunks.push(part);}
     try{input=JSON.parse(Buffer.concat(chunks).toString()||'{}');}catch{throw new RpaError('invalid_json','提交内容无效。');}
     ensure(input&&typeof input==='object'&&!Array.isArray(input),'invalid_json','提交内容无效。');
    }
    if(url.pathname.startsWith('/api/access/')){
     const route=url.pathname.slice(12);if(!['status','setup','login','logout','password','settings'].includes(route))return json(res,404,{error:'not_found'});
     if(consoleAccess!==access)ensure(!['setup','password'].includes(route),'local_password','请在客户端设置修改本机账号密码。');
     return json(res,200,await consoleAccess.handle(req,res,route,input));
    }
    ensure(req.method==='POST','method_not_allowed','请使用提交操作。');
    if(url.pathname==='/api/client/login'){limitAttempt(req.socket.remoteAddress);return json(res,200,await managed.login(input));}
    const token=req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if(url.pathname==='/api/client/password'){limitAttempt(req.socket.remoteAddress);return json(res,200,await managed.changePassword(token,input));}
    if(url.pathname==='/api/client/key_save'){
      const summary=await change(async()=>{
       const a=managed.authenticated(token),old=a.configId?assigned(a.configId):null;ensure(!old||old.ownerAccountId===a.id,'managed_account','此账号由管理员统一分配 API。');
       const privateConfig=data.records.find(r=>r.ownerAccountId===a.id),config=aiConfiguration(input,{requireKey:!old||old.localSource});
       const r=privateConfig||{id:randomUUID(),ownerAccountId:a.id,name:a.username+' · 自配',createdAt:now()};
       Object.assign(r,{enabled:true,updatedAt:now(),model:config.model,baseUrl:config.baseUrl,sealed:config.key?(await vault.seal(config.key)).toString('base64'):old.sealed});
       if(!privateConfig)data.records.unshift(r);a.configId=r.id;return managed.summary(a);
      });return json(res,200,summary);
    }
    if(url.pathname==='/api/client/session')return json(res,200,managed.summary(managed.authenticated(token)));
    if(url.pathname==='/api/model/chat/completions')return json(res,200,await managed.complete(token,input));
    if(url.pathname==='/api/keys/redeem'){
     const ip=req.socket.remoteAddress,bucket=attempts.get(ip)||{count:0,at:Date.now()};if(Date.now()-bucket.at>60000){bucket.at=Date.now();bucket.count=0;}attempts.set(ip,bucket);ensure(++bucket.count<=requestsPerMinute,'rate_limited','兑换过于频繁。');
     const value=await serialized(async()=>{
      let payload;try{ensure(typeof input.token==='string'&&/^[A-Za-z0-9_-]{40,4096}$/.test(input.token),'key_code_invalid','配置码已失效。');payload=JSON.parse(await vault.unseal(Buffer.from(input.token,'base64url'),'dealer-key-token-v1'));}catch{throw new RpaError('key_code_invalid','配置码已失效。');}
      const r=data.records.find(r=>r.id===payload.id),actual=hash(String(payload.nonce));
      ensure(r&&typeof r.tokenHash==='string'&&r.tokenHash.length===actual.length&&timingSafeEqual(Buffer.from(actual),Buffer.from(r.tokenHash)),'key_code_invalid','配置码已失效。');
      ensure(r.enabled,'key_disabled','配置码已停用。');
      return {name:r.name,ownerAccountId:r.ownerAccountId||null,baseUrl:r.baseUrl,model:r.model,key:await vault.unseal(Buffer.from(r.sealed,'base64'))};
     });return json(res,200,value);
    }
    const actor=consoleAccess.admin(req);let result;
    if(url.pathname==='/api/keys/accounts')return json(res,200,{accounts:managed.list()});
    if(['/api/keys/account_save','/api/keys/account_settle'].includes(url.pathname)){
      const account=url.pathname.endsWith('_save')?await managed.edit(input):await managed.reconcile(input);
      await fs.appendFile(path.join(dir,'audit.jsonl'),JSON.stringify({at:now(),action:url.pathname.split('/').at(-1),id:account.id,actor:actor.id})+'\n');
      return json(res,200,{account});
    }
    if(url.pathname==='/api/keys/list')return json(res,200,{records:data.records.map(visible)});
    if(url.pathname==='/api/keys/save')result=await change(async()=>{
     ensure(typeof input.name==='string'&&input.name.trim().length>0&&input.name.trim().length<=80,'key_name','名称需为 1–80 个字符。');
     const old=input.id?record(input.id):null,config=aiConfiguration(input,{requireKey:!old});
     const sealed=config.key?(await vault.seal(config.key)).toString('base64'):old.sealed;
     const r=old||{id:randomUUID(),createdAt:now(),enabled:true};Object.assign(r,{name:input.name.trim(),baseUrl:config.baseUrl,model:config.model,sealed,updatedAt:now()});if(!old)data.records.unshift(r);return {record:visible(r)};
    });
    else if(url.pathname==='/api/keys/toggle')result=await change(async()=>{ensure(typeof input.enabled==='boolean','key_state','启用状态无效。');const r=record(input.id);r.enabled=input.enabled;r.updatedAt=now();return {record:visible(r)};});
    else if(url.pathname==='/api/keys/issue')result=await change(async()=>{
     const r=record(input.id);ensure(r.enabled,'key_disabled','请先启用此 API 配置。');const nonce=randomBytes(32).toString('base64url');r.tokenHash=hash(nonce);r.updatedAt=now();
     const token=(await vault.seal(JSON.stringify({id:r.id,nonce}),'dealer-key-token-v1')).toString('base64url');
     return {code:'DLR1.'+Buffer.from(JSON.stringify({server:publicOrigin||origin,token})).toString('base64url'),record:visible(r)};
    });
    else return json(res,404,{error:'not_found'});
    await fs.appendFile(path.join(dir,'audit.jsonl'),JSON.stringify({at:now(),action:url.pathname.split('/').at(-1),id:result.record.id,actor:actor.id})+'\n');
    return json(res,200,result);
   }
   if(req.method!=='GET')return json(res,405,{error:'method_not_allowed'});
   const member=url.pathname==='/'?'key-admin.html':decodeURIComponent(url.pathname.slice(1));
   const permitted=['key-admin.html','key-admin.js','key-admin-accounts.js','key-admin.css','cockpit.css','access.js','dealer.css','workbench.css','brand.svg','brand.png','vendor/vue.global.prod.js','vendor/element-plus.js','vendor/element-plus-zh-cn.js','vendor/element-plus.css'];
   if(!permitted.includes(member))return json(res,404,{error:'not_found'});
   const bytes=await fs.readFile(path.join(uiDir,member));res.setHeader('Content-Type',mime[path.extname(member)]||'application/octet-stream');res.end(bytes);
  }catch(e){if(res.headersSent){res.end();return;}const status=e.code==='login_required'?401:e.code==='forbidden'?403:e.code==='quota_exhausted'?402:e.code==='rate_limited'?429:e.code==='body_too_large'?413:400;json(res,status,{error:e.code||'key_service_error',message:e instanceof RpaError?e.message:'操作失败，请检查管理服务。'});}
 });
 server.requestTimeout=15000;server.headersTimeout=15000;
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});origin=`http://127.0.0.1:${server.address().port}`;
 return {origin,vault,close:async()=>{const done=new Promise(r=>server.close(r));server.closeAllConnections();await done;await tail.catch(()=>{});}};
}
