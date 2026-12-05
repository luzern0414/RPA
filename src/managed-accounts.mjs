import {randomBytes, randomUUID, createHash} from 'node:crypto';
import {passwordHash, passwordMatches} from './access.mjs';
import {ensure, RpaError} from './policy.mjs';
import {measuredUsage, reserveForChat} from './token-usage.mjs';

const stamp = () => new Date().toISOString();
const digest = value => createHash('sha256').update(value).digest('hex');
const held = a => Object.values(a.holds).reduce((sum, h) => sum + h.amount, 0);
const publicAccount = a => ({id:a.id, username:a.username, enabled:a.enabled, configId:a.configId,localLogin:!!a.localId,
  limit:a.limit, used:a.used, reserved:held(a), remaining:a.limit === null ? null : Math.max(0,a.limit-a.used-held(a)),
  holds:Object.values(a.holds).map(h=>({...h})), recent:a.recent.slice(0,12)});
const validAmount = n => Number.isSafeInteger(n) && n >= 0;
const dummy = {salt:'0'.repeat(32),hash:'0'.repeat(128)};

export class ManagedAccounts {
  constructor({data, change, config, unseal, directory, upstream=fetch}) {
    Object.assign(this,{data,change,config,unseal,directory,upstream});
    this.sessions=new Map();
    this.active=new Set();
  }
  get rows(){return this.data().accounts || [];}
  list(){return this.rows.map(publicAccount);}
  account(id){const a=this.rows.find(a=>a.id===id);ensure(a,'account_missing','客户端账号不存在。');return a;}
  async discoverLocal(){
    if(!this.directory)return;
    const missing=[...this.directory.users.values()].filter(u=>!this.rows.some(a=>a.localId===u.id||a.username.toLowerCase()===u.username.toLowerCase()));
    if(!missing.length)return;
    await this.change(async()=>{const rows=this.data().accounts??=[];for(const u of missing){if(rows.some(a=>a.localId===u.id||a.username.toLowerCase()===u.username.toLowerCase()))continue;
      const configId='desktop-key-'+u.id;rows.push({id:'desktop-'+u.id,localId:u.id,username:u.username,enabled:u.enabled,configId:!u.ai?.sealed&&!u.ai?.sealedCode&&this.directory.configuration(configId)?configId:null,limit:null,used:0,holds:{},recent:[],generation:0});}});
  }
  async edit(input) {
    const password = input.password ? await passwordHash(input.password) : null;
    return this.change(async()=>{
      const rows=this.data().accounts??=[];
      let a;
      if(input.id) a=this.account(input.id);
      else {
        const name=String(input.username||'').trim();
        ensure(/^[\p{L}\p{N}_.-]{2,40}$/u.test(name)&&password,'account_input','请填写有效用户名和至少 12 位密码。');
        ensure(!rows.some(x=>x.username.toLowerCase()===name.toLowerCase()),'user_exists','用户名已存在。');
        a={id:randomUUID(),username:name,enabled:true,configId:null,limit:null,used:0,holds:{},recent:[],generation:0};rows.push(a);
      }
      if(input.configId!==undefined||input.limit!==undefined)a.policyEdited=true;
      if(input.configId!==undefined){if(input.configId){const c=this.config(input.configId);ensure(!c.ownerAccountId||c.ownerAccountId===a.id,'key_owner','个人配置仅可分配给所属账号。');}a.configId=input.configId||null;}
      if(input.limit!==undefined){ensure(input.limit===null||validAmount(input.limit),'quota_invalid','额度需为空或非负整数。');a.limit=input.limit;}
      if(input.enabled!==undefined){ensure(typeof input.enabled==='boolean','account_input','账号状态无效。');if(a.enabled!==input.enabled)a.generation++;a.enabled=input.enabled;}
      if(password){ensure(!a.localId,'local_password','本机账号请从客户端设置修改密码。');a.password=password;a.generation++;}
      return publicAccount(a);
    });
  }
  async login({username,password}) {
    const a=this.rows.find(x=>x.username.toLowerCase()===String(username||'').toLowerCase());
    const source=a?.localId?this.directory?.users.get(a.localId):null;
    const valid=await passwordMatches(password,source?.password||a?.password||dummy);
    ensure(a&&valid&&a.enabled&&(!a.localId||source?.enabled),'login_invalid','用户名或密码不正确，或账号已禁用。');
    const token=randomBytes(32).toString('base64url');
    for(const [key,s] of this.sessions)if(s.expires<=Date.now())this.sessions.delete(key);
    this.sessions.set(digest(token),{id:a.id,generation:a.generation,sourceTag:source?.password.hash,expires:Date.now()+12*3600000});
    return {...this.summary(a),token};
  }
  authenticated(token){
    const session=this.sessions.get(digest(token||''));
    const a=session&&this.rows.find(x=>x.id===session.id);
    const local=a?.localId?this.directory?.users.get(a.localId):null;
    ensure(a?.enabled&&(!a.localId||local?.enabled&&local.password.hash===session.sourceTag)&&a.generation===session.generation&&session.expires>Date.now(),'login_required','后台账号已停用或会话已到期，请重新登录。');
    return a;
  }
  summary(a){
    const c=a.configId?this.config(a.configId):null;
    const original=a.localId&&this.directory?.users.get(a.localId)?.ai;
    const localFallback=!!(original&&!a.configId&&a.limit===null&&!a.policyEdited&&(original.sealed||original.sealedCode));
    return {id:a.id,username:a.username,localFallback,configured:!!c?.enabled,model:c?.model||'',name:c?.name||'',allowPersonal:!c||c.ownerAccountId===a.id,baseUrl:c?.ownerAccountId===a.id?c.baseUrl:'',
      limit:a.limit,used:a.used,reserved:held(a),remaining:a.limit===null?null:Math.max(0,a.limit-a.used-held(a))};
  }
  async changePassword(token,input) {
    const a=this.authenticated(token);
    ensure(!a.localId,'local_password','请在本机账号窗口修改密码。');
    const original=a.password;
    ensure(await passwordMatches(input.currentPassword,original),'password_invalid','当前密码不正确。');
    const password=await passwordHash(input.password);
    return this.change(async()=>{
      const current=this.authenticated(token);
      ensure(current.password?.hash===original.hash,'password_changed','密码已变更，请重新登录。');
      current.password=password;current.generation=(current.generation||0)+1;
      return {updated:true};
    });
  }
  async settle(id,rid,receipt,status){
    return this.change(async()=>{
      const a=this.account(id),h=a.holds[rid];ensure(h,'receipt_missing','此笔用量已经处理。');
      if(status==='unknown'){h.status='unknown';return;}
      a.used+=receipt?.total||0;
      a.recent.unshift({id:rid,at:stamp(),model:h.model,status,usage:receipt});
      a.recent=a.recent.slice(0,100);delete a.holds[rid];
    });
  }
  async reconcile(input){
    ensure(!this.active.has(input.requestId)&&validAmount(input.total),'quota_invalid','请核对上游账单后输入实际 Token 数。');
    await this.settle(input.id,input.requestId,{total:input.total},'reconciled');return publicAccount(this.account(input.id));
  }
  async complete(token,body){
    const amount=reserveForChat(body),rid=randomUUID();
    const {id,c}=await this.change(async()=>{
      const a=this.authenticated(token);ensure(a.configId,'ai_not_configured','管理员尚未分配 API 配置。');
      const config=this.config(a.configId);ensure(config.enabled,'key_disabled','分配的 API 配置已停用。');
      ensure(a.limit===null||a.used+held(a)+amount<=a.limit,'quota_exhausted','剩余 Token 无法覆盖本次请求。');
      a.holds[rid]={id:rid,at:stamp(),amount,model:config.model,status:'pending'};this.active.add(rid);
      return {id:a.id,c:{...config}};
    }).catch(e=>{this.active.delete(rid);throw e;});
    let dispatched=false;
    try{
      const key=c.localSource?this.directory.legacyCredential()?.key:await this.unseal(Buffer.from(c.sealed,'base64'));
      ensure(key,'ai_not_configured','本机模型配置不可用。');
      const payload={model:c.model,messages:body.messages,max_tokens:body.max_tokens,stream:false};
      for(const k of ['tools','tool_choice','temperature','response_format','thinking'])if(body[k]!==undefined)payload[k]=body[k];
      if(body.reasoning_effort==='low'&&/(?:^|\/)deepseek-v4\.1-flash$/iu.test(c.model)){
        const provider=new URL(c.baseUrl).hostname;
        if(provider==='api.deepseek.com')payload.thinking={type:'disabled'};
        else payload.reasoning_effort='low';
      }
      dispatched=true;
      const response=await this.upstream(c.baseUrl.replace(/\/$/,'')+'/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(120000)});
      if(!response.ok){
        // Only a clear request rejection releases the reservation automatically.
        const rejected=[400,401,402,403,404,413,422,429].includes(response.status);
        await this.settle(id,rid,null,rejected?'rejected':'unknown');await response.body?.cancel();
        throw new RpaError('model_upstream','模型服务返回 HTTP '+response.status+'。');
      }
      const result=await response.json(),receipt=measuredUsage(result.usage);
      await this.settle(id,rid,receipt,receipt?'confirmed':'unknown');
      return {model:result.model||c.model,choices:result.choices,usage:result.usage};
    }catch(e){
      if(this.account(id).holds[rid])await this.settle(id,rid,null,dispatched?'unknown':'rejected');
      throw e instanceof RpaError?e:new RpaError('model_upstream','模型服务未返回可核实的结果。');
    }finally{this.active.delete(rid);}
  }
}
