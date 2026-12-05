import {ensure,RpaError} from './policy.mjs';

export class ManagedClient {
  constructor(value){
    const url=new URL(value);
    ensure(!url.username&&!url.password&&url.pathname==='/'&&!url.hash&&!url.search&&
      (url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)),'account_origin','后台地址无效。');
    this.origin=url.origin;this.sessions=new Map();
  }
  async request(route,body,token){
    let response;
    try{response=await fetch(this.origin+'/api/client/'+route,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(5000)});}
    catch{throw new RpaError('manager_offline','无法连接账号管理后台。');}
    let data;try{data=await response.json();}catch{throw new RpaError('manager_offline','账号管理后台响应无效。');}
    if(!response.ok)throw new RpaError(data.error||'manager_offline',data.message||'账号管理后台不可用。');
    return data;
  }
  async login(username,password,expectedId){
    const {token,...info}=await this.request('login',{username,password});
    ensure(typeof token==='string'&&info.id&&(!expectedId||expectedId===info.id),'account_identity','后台账号身份已改变。');
    this.sessions.set(info.id,{token,info});return info;
  }
  async verify(id){
    const s=this.sessions.get(id);ensure(s,'login_required','请重新登录后台账号。');
    try{s.info=await this.request('session',{},s.token);ensure(s.info.id===id,'login_required','账号身份已变更。');return s.info;}
    catch(e){if(e.code==='login_required')this.sessions.delete(id);throw e;}
  }
  provider(id){
    const value=()=>{const s=this.sessions.get(id);return s?.info.configured?{key:s.token,model:s.info.model,baseUrl:this.origin+'/api/model',source:'account'}:null;};
    value.resolve=async()=>{await this.verify(id);return value();};return value;
  }
}
