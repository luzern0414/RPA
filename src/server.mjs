import http from 'node:http';
import pkg from '../package.json' with {type:'json'};
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {maxImageBytes} from './creator-media.mjs';
import {personAvatar} from './people-avatar.mjs';
import {DouyinOpen} from './douyin-open.mjs';
import {RpaError} from './policy.mjs';
const equal=(a,b)=>typeof a==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
// Only these pure modules are shared with the renderer.
const sharedModules=new Map(['author-source-choice','search-query','search-language','search-operations','post-identity','task-actions']
 .map(name=>['/shared/'+name+'.mjs',new URL('./'+name+'.mjs',import.meta.url)]));
const douyinMethods=new Map([['status','GET'],['begin','POST'],['complete','POST'],['profile','GET'],['works','GET']]);
export async function startServer(initialService,uiDir,{port=19866,access,getService=()=>initialService,isWorkspaceChanging=()=>false}={}){
 const token=randomBytes(32).toString('hex'),bootstrap=randomBytes(32).toString('hex');let bootUsed=false;const clients=new Map();let origin;
 const serviceKeys=new WeakMap();
 const douyinClients=new WeakMap();
 let snapshot,changeTimer,queuedChange=null,dataVersion=0;
 function dataRevision(service){
  if(!serviceKeys.has(service))serviceKeys.set(service,randomBytes(12).toString('hex'));
  return `${serviceKeys.get(service)}-${dataVersion}-${service.store?.revision??0}`;
 }
 function stateBody(service){
  // External settings can change between workbench events. Reuse within a
  // short read burst only, and never across a write, service change or login.
  if(snapshot?.service===service&&snapshot.revision===service.store?.revision&&performance.now()<snapshot.until)return snapshot.body;
  const body=Buffer.from(JSON.stringify(service.state()));
  snapshot={service,revision:service.store?.revision,body,until:performance.now()+120};
  return body;
 }
 function sendChange(res,full){
  if(!clients.has(res)||res.destroyed||res.writableEnded)return;
  full=full||clients.get(res)===true;
  if(res.writableNeedDrain){clients.set(res,full);return;}
  clients.set(res,null);
  res.write(full?'event: changed\ndata: {}\n\n':'event: changed\ndata: {"scope":"acquisition-progress"}\n\n');
 }
 function changed(scope){
  const full=scope!=='acquisition-progress';
  if(full)dataVersion++;
  snapshot=null;
  if(!clients.size)return;
  queuedChange=queuedChange===true||full;
  if(changeTimer)return;
  changeTimer=setTimeout(()=>{
   changeTimer=null;
   const fullChange=queuedChange;queuedChange=null;
   for(const res of clients.keys())sendChange(res,fullChange);
  },40);
  changeTimer.unref();
 }
 function disconnect(){
  clearTimeout(changeTimer);changeTimer=null;queuedChange=null;snapshot=null;dataVersion++;
  for(const res of clients.keys())res.end();
  clients.clear();
 }
 const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
 const server=http.createServer(async(req,res)=>{
  try{
   res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options','DENY');
   res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self' data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
   if(req.headers.host!==new URL(origin).host)return json(res,403,{error:'invalid_host'});
   if(req.headers.origin&&req.headers.origin!==origin)return json(res,403,{error:'invalid_origin'});
   if(req.headers['sec-fetch-site']==='cross-site')return json(res,403,{error:'cross_site_denied'});
   const u=new URL(req.url,origin);
   if(u.pathname==='/health'&&req.method==='GET')return json(res,200,{ok:true,version:pkg.version});
   if(u.pathname==='/_session'&&req.method==='GET'&&!bootUsed&&equal(u.searchParams.get('code'),bootstrap)){bootUsed=true;res.writeHead(303,{'Set-Cookie':`rpa_session=${token}; HttpOnly; SameSite=Strict; Path=/`,Location:'/'});return res.end();}
   const bearer=req.headers.authorization?.replace(/^Bearer /,'');const cookie=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('rpa_session='))?.slice(12);
   if(!equal(bearer,token)&&!equal(cookie,token))return json(res,401,{error:'unauthorized',message:'请从桌面程序进入，或使用本机工具令牌。'});
   if(u.pathname.startsWith('/api/access/')){
    if(!access)return json(res,200,{required:false});
    let input={};if(req.method==='POST'){
     if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{error:'json_required'});
     let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>16384)return json(res,413,{error:'body_too_large'});}try{input=JSON.parse(raw||'{}');}catch{return json(res,400,{error:'invalid_json'});}
    }
    try{return json(res,200,await access.handle(req,res,u.pathname.slice('/api/access/'.length),input));}catch(e){return json(res,e.code==='login_required'?401:e.code==='forbidden'?403:e.code==='workspace_busy'?409:400,{error:e.code||'access_error',message:e.message});}
   }
   const service=getService();
   const userId=service.userId,protectedApi=access&&u.pathname.startsWith('/api/');
   function workspaceError(){
    if(!protectedApi)return null;
    if(isWorkspaceChanging())return [409,{error:'workspace_switching',message:'工作台正在切换账号，请稍后再试。'}];
    if(!userId)return [401,{error:'login_required',message:'请先在 Dealer 登录，再使用本机工具。'}];
    if(service!==getService()||service.userId!==userId)return [401,{error:'login_required',message:'会话已切换，请重新登录。'}];
    return null;
   }
   const refused=workspaceError();if(refused)return json(res,...refused);
   if(protectedApi&&!equal(bearer,token)){
    try{const user=await access.authorized(req);if(user.id!==userId)return json(res,401,{error:'login_required',message:'会话已切换，请重新登录。'});}catch(e){return json(res,e.code==='manager_offline'?503:401,{error:e.code,message:e.message});}
    const afterAuth=workspaceError();if(afterAuth)return json(res,...afterAuth);
   }
   if(u.pathname.startsWith('/api/douyin-open/')){
    if(!userId)return json(res,401,{error:'login_required',message:'请先完成 Dealer 登录。'});
    const action=u.pathname.slice('/api/douyin-open/'.length),method=douyinMethods.get(action);
    if(!method)return json(res,404,{error:'not_found'});
    if(req.method!==method){res.setHeader('Allow',method);return json(res,405,{error:'method_not_allowed'});}
    if(method==='POST'&&req.headers.origin!==origin&&!equal(bearer,token))return json(res,403,{error:'invalid_origin'});
    let client=douyinClients.get(service);
    if(!client){client=new DouyinOpen(service.store.dir,userId);douyinClients.set(service,client);}
    try{
     const result=await client.run(action);
     const switched=workspaceError();if(switched)return json(res,...switched);
     return json(res,200,result);
    }catch(error){
     const switched=workspaceError();if(switched)return json(res,...switched);
     if(!(error instanceof RpaError))return json(res,500,{error:'douyin_error',message:'抖音开放 CLI 暂时无法运行，请稍后重试。'});
     const status={douyin_busy:409,douyin_cli_missing:503,douyin_timeout:504,AUTH_REQUIRED:409,douyin_qr_expired:410}[error.code]??502;
     return json(res,status,{error:error.code,message:error.message});
    }
   }
   if(u.pathname==='/api/state'&&req.method==='GET'){
    const base=dataRevision(service);
    res.setHeader('X-Dealer-Data-Revision',base);
    if(req.headers['x-dealer-progress-base']===base){
     const jobs=(service.store?.data?.acquisition?.jobs||[]).filter(job=>job.progress&&job.status==='running');
     res.setHeader('X-Dealer-State-Scope','acquisition-progress');return json(res,200,{jobs});
    }
    const body=stateBody(service);res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});return res.end(body);
   }
   if(u.pathname==='/api/people-avatar'&&req.method==='GET'){
    const image=await personAvatar(service,u.searchParams.get('postId'),u.searchParams.get('commentId'),{profileId:u.searchParams.get('profileId'),pagePath:u.searchParams.get('pagePath')}).catch(()=>null);
    if(!image)return json(res,404,{error:'not_found'});
    res.setHeader('Content-Type',image.mime);return res.end(image.bytes);
   }
   const avatar=u.pathname.match(/^\/api\/avatars\/([a-zA-Z0-9_-]{1,80})$/);
   if(avatar&&req.method==='GET'){
    const p=service.store.data.profiles.find(p=>p.id===avatar[1]);
    if(!p?.avatarMime)return json(res,404,{error:'not_found'});
    res.setHeader('Content-Type',p.avatarMime);return res.end(await fs.readFile(path.join(service.store.dir,'avatars',p.id)));
   }
   if(u.pathname.startsWith('/api/library/images')){
    if(req.method==='POST'&&u.pathname==='/api/library/images'){
     const parts=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>maxImageBytes)return json(res,413,{error:'图片超过 32 MB'});parts.push(chunk);}
     const afterUpload=workspaceError();if(afterUpload)return json(res,...afterUpload);
     return json(res,200,await service.library.image(Buffer.concat(parts),u.searchParams.get('name')));
    }
    const id=u.pathname.match(/^\/api\/library\/images\/([a-zA-Z0-9_-]+)$/)?.[1];
    if(req.method==='GET'&&id){const r=service.library.row(id);if(r.kind==='image'){const f=await service.library.images.file(null,r.file.id);res.setHeader('Content-Type',f.type);return res.end(await fs.readFile(f.file));}}
    return json(res,404,{error:'not_found'});
   }
   const media=u.pathname.match(/^\/api\/creator\/media\/([a-zA-Z0-9_-]{1,80})(?:\/([a-f0-9]{64}\.(?:png|jpeg|webp)))?$/);
   if(media){
    try{const p=service.creator.profile(media[1]);
     if(req.method==='POST'&&!media[2]){
      const parts=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>maxImageBytes)return json(res,413,{error:'图片超过 32 MB'});parts.push(chunk);}
      const afterUpload=workspaceError();if(afterUpload)return json(res,...afterUpload);
      return json(res,200,await service.creator.media.import(p,Buffer.concat(parts),u.searchParams.get('name')));
     }
     if(req.method==='GET'&&media[2]){const f=await service.creator.media.file(p,media[2]);res.setHeader('Content-Type',f.type);return res.end(await fs.readFile(f.file));}
    }catch(e){return json(res,400,{error:e.message});}
    return json(res,405,{error:'method_not_allowed'});
   }
   if(u.pathname==='/api/events'&&req.method==='GET'){
    const body=stateBody(service);res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive'});
    res.write(`event: state\nid: ${dataRevision(service)}\ndata: `);res.write(body);res.write('\n\n');clients.set(res,null);
    res.on('drain',()=>{const pending=clients.get(res);if(pending!=null)sendChange(res,pending);});
    const timer=setInterval(()=>{
     if(access&&!equal(bearer,token)&&!access.user(req)){res.end();return;}
     if(!res.writableNeedDrain&&!res.writableEnded)res.write(': heartbeat\n\n');
    },20000);
    res.once('close',()=>{clearInterval(timer);clients.delete(res);});return;
   }
   if(u.pathname==='/api/tasks'||u.pathname.startsWith('/api/tasks/')){
    try{
     if(req.method==='POST'&&u.pathname==='/api/tasks'){
      if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{error:'json_required',msg:'请使用 JSON 提交任务。'});
      let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>65536)return json(res,413,{error:'body_too_large',msg:'任务参数过长。'});}
      let input;try{input=JSON.parse(raw);}catch{return json(res,400,{error:'invalid_json',msg:'任务参数格式无效。'});}
      const afterBody=workspaceError();if(afterBody)return json(res,...afterBody);
      const {created,task}=await service.tasks.submit(input,req.headers['idempotency-key']);
      res.setHeader('Location',task.statusUrl);
      return json(res,created?202:200,task);
     }
     if(req.method==='GET'){
      const downloadId=/^\/api\/tasks\/([a-f0-9-]{36})\/download$/u.exec(u.pathname)?.[1];
      if(downloadId){
       const task=service.tasks.get({taskId:downloadId});
       const result=task.result;
       if(task.status!=='success'||task.name!=='customer_export'||!result?.downloadUrl)return json(res,404,{error:'not_found'});
       const dir=path.resolve(service.store.dir,'exports'),file=path.resolve(result.path);
       if(path.dirname(file)!==dir||path.extname(file)!=='.xlsx')return json(res,404,{error:'not_found'});
       const body=await fs.readFile(file).catch(()=>null);
       const switched=workspaceError();if(switched)return json(res,...switched);
       if(!body)return json(res,404,{error:'not_found'});
       const filename=encodeURIComponent(path.basename(file)).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
       res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition':`attachment; filename="customers.xlsx"; filename*=UTF-8''${filename}`});
       return res.end(body);
      }
      const taskId=/^\/api\/tasks\/([a-f0-9-]{36})$/u.exec(u.pathname)?.[1];
      const key=u.pathname==='/api/tasks'?u.searchParams.get('requestId'):null;
      if(!taskId&&!key)return json(res,404,{error:'task_not_found',msg:'未找到这个任务。'});
      return json(res,200,service.tasks.get({taskId,key}));
     }
     return json(res,405,{error:'method_not_allowed',msg:'此请求方法不支持任务操作。'});
    }catch(error){
     const code=error.code;
     const status={task_not_found:404,task_expired:410,task_key_conflict:409,queue_full:429,task_unavailable:503,
      invalid_task_action:400,invalid_task_key:400,invalid_task_timeout:400,invalid_arguments:400}[code]||500;
     if(status===429)res.setHeader('Retry-After','5');
     return json(res,status,{error:status===500?'task_store_error':code,msg:status===500?'任务状态暂时无法保存，请使用原请求重试。':error.message});
    }
   }
   if(u.pathname==='/api/tool'&&req.method==='POST'){
    if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{error:'json_required'});
    let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>65536)return json(res,413,{error:'body_too_large'});}
    let input;try{input=JSON.parse(raw);}catch{return json(res,400,{error:'invalid_json'});}
    const afterBody=workspaceError();if(afterBody)return json(res,...afterBody);
    try{return json(res,200,{ok:true,result:await service.call(input.name,input.arguments)});}catch(e){if(e.code==='queue_full')res.setHeader('Retry-After','5');return json(res,e.code==='queue_full'?429:400,{ok:false,error:{code:e.code||'internal',message:e.message}});}
   }
   if(req.method!=='GET')return json(res,405,{error:'method_not_allowed'});
   const pathname=decodeURIComponent(u.pathname);
   if(sharedModules.has(pathname)){
    const body=await fs.readFile(sharedModules.get(pathname));res.setHeader('Content-Type',types['.js']);res.end(body);return;
   }
   const file=path.resolve(uiDir,'.'+(pathname==='/'?'/index.html':pathname));
   if(!file.startsWith(path.resolve(uiDir)+path.sep))return json(res,403,{error:'invalid_path'});
   try{const body=await fs.readFile(file);res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');res.end(body);}catch{return json(res,404,{error:'not_found'});}
  }catch{if(!res.headersSent)json(res,500,{error:'internal'});else res.end();}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});origin=`http://127.0.0.1:${server.address().port}`;
 let observed=initialService;observed.on('changed',changed);
 return {origin,token,uiUrl:`${origin}/_session?code=${bootstrap}`,rebind:()=>{observed.off('changed',changed);disconnect();observed=getService();observed.on('changed',changed);},close:async()=>{observed.off('changed',changed);disconnect();const done=new Promise(r=>server.close(r));server.closeAllConnections();await done;}};
}
