import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,randomUUID,scrypt as derive,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {ensure} from './policy.mjs';
import {resolveOnlineKey,aiConfiguration} from './key-code.mjs';
const scrypt=promisify(derive),now=()=>new Date().toISOString();
const publicUser=u=>({id:u.id,username:u.username,role:u.role,enabled:u.enabled,createdAt:u.createdAt,managed:!!u.managedId,localLogin:!!u.localLogin,hasApiKey:!!(u.ai?.sealed||u.ai?.sealedCode),ai:{mode:u.managedId?'account':u.ai?.sealedCode?'managed':'manual',baseUrl:u.ai?.baseUrl||'',model:u.ai?.model||'',name:u.ai?.name||'',managedBy:u.ai?.managedBy||''}});
const passwordValid=p=>ensure(typeof p==='string'&&p.length>=12&&p.length<=128,'password_policy','密码需为 12–128 个字符。');
async function passwordHash(password){passwordValid(password);const salt=randomBytes(16).toString('hex');const hash=(await scrypt(password,salt,64,{N:131072,r:8,p:1,maxmem:192*1024*1024})).toString('hex');return {salt,hash};}
async function passwordMatches(password,saved){if(typeof password!=='string'||password.length>128||!saved)return false;const actual=await scrypt(password,saved.salt,64,{N:131072,r:8,p:1,maxmem:192*1024*1024});return actual.length===64&&timingSafeEqual(actual,Buffer.from(saved.hash,'hex'));}
export class AccessControl{
 constructor(dir,{seal,unseal,activate,deactivate,applyAI,manager,localDirectory=false,cookieName='dealer_login'}={}){this.dir=dir;this.file=path.join(dir,'access.json');Object.assign(this,{seal,unseal,activate,deactivate,applyAI,manager,localDirectory,cookieName});this.sessions=new Map();this.failures=new Map();this.credentials=new Map();this.credentialErrors=new Map();this.tail=Promise.resolve();}
 static async open(dir,options){const a=new AccessControl(dir,options);await fs.mkdir(dir,{recursive:true});try{a.data=JSON.parse(await fs.readFile(a.file,'utf8'));ensure(a.data.version===1&&Array.isArray(a.data.users),'access_file','用户配置无法读取。');}catch(e){if(e.code!=='ENOENT')throw e;a.data={version:1,users:[]};}if(a.localDirectory)for(const u of a.data.users)if(!u.managedId&&u.password){Object.defineProperties(u,{managedId:{value:'desktop-'+u.id},localLogin:{value:true}});}return a;}
 serialized(fn){const task=this.tail.catch(()=>{}).then(fn);this.tail=task;return task;}
 async save(){await fs.writeFile(this.file+'.tmp',JSON.stringify(this.data,null,2),{mode:0o600});await fs.rename(this.file+'.tmp',this.file);}
 user(req){const prefix=this.cookieName+'=',token=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(prefix))?.slice(prefix.length);const s=this.sessions.get(token);if(!s)return null;const u=this.data.users.find(x=>x.id===s.uid&&x.enabled);if(!u||s.expires<Date.now()){this.sessions.delete(token);return null;}return u;}
 require(req){const user=this.user(req);ensure(user,'login_required','请登录 Dealer。');return user;}
 admin(req){const u=this.require(req);ensure(u.role==='admin','forbidden','仅管理员可操作。');return u;}
 async authorized(req){const u=this.require(req);if(u.managedId)await this.manager.verify(u.managedId);return u;}
 view(u){const info=u.managedId&&this.manager?.sessions.get(u.managedId)?.info;return {...publicUser(u),...(info?{accountUsage:info,hasApiKey:info.configured||!!(u.localLogin&&info.localFallback),ai:{mode:'account',model:info.model||(u.localLogin&&info.localFallback?u.ai?.model:''),name:info.name||(u.localLogin&&info.localFallback?'原有个人配置':'')}}:{})};}
 async credential(user,{refresh=false,signal}={}){
  if(user.managedId&&!(user.localLogin&&this.manager.sessions.get(user.managedId)?.info.localFallback))return this.manager.provider(user.managedId)();
  const ai=user.ai;
  if(!ai?.sealed&&!ai?.sealedCode){this.credentials.delete(user.id);return null;}
  if(!refresh&&this.credentials.has(user.id))return this.credentials.get(user.id);
  try{
   const value=ai.sealedCode?await resolveOnlineKey(await this.unseal(Buffer.from(ai.sealedCode,'base64')),{signal}):{key:await this.unseal(Buffer.from(ai.sealed,'base64')),baseUrl:ai.baseUrl,model:ai.model,source:'assigned'};
   if(user.ai!==ai)return this.credential(user,{refresh:true,signal});
   if(ai.sealedCode)Object.assign(ai,{baseUrl:value.baseUrl,model:value.model,name:value.name,managedBy:value.managedBy});
   this.credentials.set(user.id,value);this.credentialErrors.delete(user.id);return value;
  }catch(e){if(user.ai!==ai)return this.credential(user,{refresh:true,signal});this.credentials.delete(user.id);this.credentialErrors.set(user.id,e);throw e;}
 }
 provider(user){
  if(user.managedId){const managed=this.manager.provider(user.managedId);const read=()=>user.localLogin&&this.manager.sessions.get(user.managedId)?.info.localFallback?this.credentials.get(user.id)||null:managed();read.resolve=async({signal}={})=>{await this.manager.verify(user.managedId);return this.credential(user,{refresh:!!user.ai?.sealedCode,signal});};return read;}
  const cached=()=>{if(this.credentialErrors.has(user.id))throw this.credentialErrors.get(user.id);return this.credentials.get(user.id)||null;};
  cached.resolve=({signal}={})=>this.credential(user,{refresh:!!user.ai?.sealedCode,signal});return cached;
 }
 async session(user,res){let credential;try{credential=await this.credential(user,{refresh:true});}catch(e){if(!user.ai?.sealedCode)throw e;}await this.activate?.(user,credential);this.sessions.clear();const token=randomBytes(32).toString('hex');this.sessions.set(token,{uid:user.id,expires:Date.now()+12*60*60*1000});res.setHeader('Set-Cookie',`${this.cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`);return {user:this.view(user)};}
 async handle(req,res,route,input={}){return this.serialized(async()=>{
  if(route==='status'){const u=this.user(req);if(u?.managedId){try{await this.authorized(req);}catch{return {required:true,setup:false,user:null};}}return {required:true,setup:!this.data.users.length,user:u?this.view(u):null};}
  ensure(req.method==='POST','method_not_allowed','请使用提交操作。');
  if(route==='setup'){
   ensure(!this.data.users.length,'setup_complete','管理员已经创建，请登录。');
   const username=this.username(input.username);const user={id:randomUUID(),username,role:'admin',enabled:true,legacy:true,createdAt:now(),password:await passwordHash(input.password)};
   this.data.users.push(user);try{await this.save();}catch(e){this.data.users.pop();throw e;}return this.session(user,res);
  }
  if(route==='login'){
   const key=String(input.username||'').toLowerCase();const failures=this.failures.get(key)||{count:0,until:0};ensure(failures.until<Date.now(),'login_limited','尝试过于频繁，请 5 分钟后重试。');
   const user=this.data.users.find(x=>x.username.toLowerCase()===key&&x.enabled);
   if(this.manager&&(user?.managedId||!this.data.users.some(x=>x.username.toLowerCase()===key))){
    this.username(input.username);
    const info=await this.manager.login(input.username,input.password,user?.managedId);
    let local=user;
    if(!local){
     ensure(!this.data.users.some(x=>x.managedId===info.id),'account_identity','后台账号关联冲突。');
     local={id:randomUUID(),managedId:info.id,username:info.username,role:'member',enabled:true,createdAt:now()};
     this.data.users.push(local);try{await this.save();}catch(e){this.data.users.pop();throw e;}
    }
    return this.session(local,res);
   }
   const valid=await passwordMatches(input.password,user?.password||{salt:'00000000000000000000000000000000',hash:'00'.repeat(64)});
   if(!user||!valid){failures.count++;if(failures.count>=5)failures.until=Date.now()+300000;if(this.failures.size>=500)this.failures.clear();this.failures.set(key,failures);throw Object.assign(Error('用户名或密码不正确。'),{code:'login_invalid'});}
   this.failures.delete(key);return this.session(user,res);
  }
  const actor=this.require(req);
  if(route==='logout'){await this.deactivate?.();if(actor.managedId)this.manager.sessions.delete(actor.managedId);this.sessions.clear();res.setHeader('Set-Cookie',this.cookieName+'=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return {ok:true};}
  if(actor.managedId&&!actor.localLogin&&route==='password'){
   await this.authorized(req);const session=this.manager.sessions.get(actor.managedId);
   await this.manager.request('password',{currentPassword:input.currentPassword,password:input.password},session.token);
   await this.manager.login(actor.username,input.password,actor.managedId);return this.session(actor,res);
  }
  if(actor.managedId&&route==='key_save'&&(!input.userId||input.userId===actor.id)&&!input.clear){
   const s=this.manager.sessions.get(actor.managedId);ensure(s,'login_required','请重新登录。');s.info=await this.manager.request('key_save',{apiKey:input.apiKey,baseUrl:input.baseUrl,model:input.model},s.token);await this.applyAI?.(actor,this.manager.provider(actor.managedId)());return {user:this.view(actor)};
  }
  if(actor.managedId){await this.authorized(req);ensure(route==='password'&&actor.localLogin||!['password','user_create','user_update','key_save','code_save'].includes(route),'managed_account','请在账号管理后台修改。');}
  if(route==='password'){
   ensure(await passwordMatches(input.currentPassword,actor.password),'password_invalid','当前密码不正确。');
   const next=await passwordHash(input.password),old=actor.password;actor.password=next;try{await this.save();}catch(e){actor.password=old;throw e;}if(actor.localLogin)await this.manager.login(actor.username,input.password,actor.managedId);return this.session(actor,res);
  }
  if(route==='settings')return {user:this.view(actor)};
  if(route==='users'){this.admin(req);return {users:this.data.users.map(publicUser)};}
  if(route==='user_create'){
   this.admin(req);const username=this.username(input.username);ensure(!this.data.users.some(u=>u.username.toLowerCase()===username.toLowerCase()),'user_exists','用户名已存在。');
   ensure(['admin','member'].includes(input.role),'role_invalid','请选择有效角色。');const user={id:randomUUID(),username,role:input.role,enabled:true,createdAt:now(),password:await passwordHash(input.password)};
   this.data.users.push(user);try{await this.save();}catch(e){this.data.users.pop();throw e;}return {user:publicUser(user)};
  }
  if(route==='user_update'){
   this.admin(req);const user=this.data.users.find(u=>u.id===input.id);ensure(user,'user_missing','用户不存在。');
   const enabled=input.enabled===undefined?user.enabled:input.enabled,role=input.role||user.role;
   ensure(typeof enabled==='boolean'&&['admin','member'].includes(role),'user_invalid','用户配置无效。');
   ensure(user.id!==actor.id||(enabled&&role==='admin'),'self_disable','不能禁用或降级当前管理员。');
   ensure(!user.enabled||user.role!=='admin'||(enabled&&role==='admin')||this.data.users.some(u=>u.id!==user.id&&u.enabled&&u.role==='admin'),'last_admin','至少保留一位启用的管理员。');
   ensure(!user.managedId,'managed_account','请在账号管理后台修改。');
   const before=structuredClone(user);Object.assign(user,{enabled,role});try{if(input.password)user.password=await passwordHash(input.password);await this.save();}catch(e){Object.assign(user,before);throw e;}
   for(const [token,s]of this.sessions)if(s.uid===user.id&&(input.password||!enabled))this.sessions.delete(token);return {user:publicUser(user)};
  }
  if(route==='code_save'){
   const user=input.userId&&input.userId!==actor.id?(this.admin(req),this.data.users.find(u=>u.id===input.userId)):actor;
   ensure(user,'user_missing','用户不存在。');ensure(!user.managedId,'managed_account','请在账号管理后台修改。');
   const code=typeof input.code==='string'?input.code.trim():input.code,value=await resolveOnlineKey(code);
   const ai={sealedCode:(await this.seal(code)).toString('base64'),baseUrl:value.baseUrl,model:value.model,name:value.name,managedBy:value.managedBy};
   const old=user.ai;user.ai=ai;try{await this.save();}catch(e){user.ai=old;throw e;}
   this.credentials.set(user.id,value);this.credentialErrors.delete(user.id);await this.applyAI?.(user,value);return {user:publicUser(user)};
  }
  if(route==='key_save'){
   const user=input.userId&&input.userId!==actor.id?(this.admin(req),this.data.users.find(u=>u.id===input.userId)):actor;
   ensure(user,'user_missing','用户不存在。');ensure(!user.managedId,'managed_account','请在账号管理后台修改。');
   let ai={mode:'none'};if(!input.clear){
    const config=aiConfiguration(input,{requireKey:!user.ai?.sealed});
    if(input.apiKey)ai={sealed:(await this.seal(input.apiKey)).toString('base64'),baseUrl:config.baseUrl,model:config.model};
    else {ensure(user.ai?.sealed,'ai_key','请填写 API Key。');ai={...user.ai,baseUrl:config.baseUrl,model:config.model};}
   }
   const old=user.ai;user.ai=ai;try{await this.save();}catch(e){user.ai=old;throw e;}this.credentials.delete(user.id);this.credentialErrors.delete(user.id);await this.applyAI?.(user,await this.credential(user));return {user:publicUser(user)};
  }
  throw Object.assign(Error('未知操作'),{code:'not_found'});
 });}
 username(value){ensure(typeof value==='string'&&/^[\p{L}\p{N}_.-]{2,40}$/u.test(value),'username_invalid','用户名需为 2–40 个中文、字母、数字或 _ . -。');return value;}
}
export {passwordHash,passwordMatches};
