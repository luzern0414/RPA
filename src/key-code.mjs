import {ensure,RpaError} from './policy.mjs';

export function aiConfiguration(input,{requireKey=true}={}){
 let base;try{base=new URL(input.baseUrl);}catch{throw new RpaError('ai_url','请填写有效的接口地址。');}
 ensure(!base.username&&!base.password&&!base.search&&!base.hash&&(base.protocol==='https:'||(base.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(base.hostname))),'ai_url','接口需为 HTTPS，或当前电脑的 HTTP 地址。');
 ensure(typeof input.model==='string'&&/^[a-zA-Z0-9_.:/-]{1,100}$/.test(input.model),'ai_model','模型名称无效。');
 if(requireKey||input.apiKey)ensure(typeof input.apiKey==='string'&&/^[\x21-\x7e]{8,2048}$/.test(input.apiKey)&&!input.apiKey.includes('://'),'ai_key','API Key 格式无效。');
 return {baseUrl:base.href.replace(/\/$/,''),model:input.model,...(input.apiKey?{key:input.apiKey}:{})};
}
export function decodeKeyCode(code){
 try{
  ensure(typeof code==='string'&&/^DLR1\.[A-Za-z0-9_-]{40,8000}$/.test(code.trim()),'key_code_invalid','配置码格式无效，请完整复制管理后台生成的配置码。');
  const value=JSON.parse(Buffer.from(code.trim().slice(5),'base64url').toString('utf8'));
  const server=new URL(value.server);
  ensure(!server.username&&!server.password&&!server.search&&!server.hash&&server.pathname==='/'&&(server.protocol==='https:'||(server.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(server.hostname))),'key_code_invalid','配置码中的管理服务地址无效。');
  ensure(typeof value.token==='string'&&/^[A-Za-z0-9_-]{40,4096}$/.test(value.token),'key_code_invalid','配置码不完整。');
  return {server:server.origin,token:value.token};
 }catch(e){if(e instanceof RpaError)throw e;throw new RpaError('key_code_invalid','配置码格式无效，请重新复制。');}
}
export async function resolveOnlineKey(code,{signal,timeoutMs=12000}={}){
 const value=decodeKeyCode(code),timeout=AbortSignal.timeout(timeoutMs);
 try{
  const response=await fetch(value.server+'/api/keys/redeem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:value.token}),redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout});
  const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.length;ensure(size<=16384,'key_service_response','管理服务响应过大。');chunks.push(chunk);}
  let data;try{data=JSON.parse(Buffer.concat(chunks).toString());}catch{throw new RpaError('key_service_response','管理服务未返回有效配置。');}
  if(!response.ok){const messages={key_disabled:'此配置码已停用，请联系管理员或切换为手动配置。',key_code_invalid:'配置码已失效，请重新获取。',rate_limited:'兑换过于频繁，请稍后重试。'};throw new RpaError(messages[data.error]?data.error:'key_service_unavailable',messages[data.error]||'管理服务暂时无法兑换配置，请稍后重试。');}
  return {...aiConfiguration({baseUrl:data.baseUrl,model:data.model,apiKey:data.key}),source:'managed',name:typeof data.name==='string'?data.name.slice(0,80):'',managedBy:value.server};
 }catch(e){if(e instanceof RpaError)throw e;if(signal?.aborted)throw new RpaError('ai_cancelled','已停止 AI 任务。');throw new RpaError('key_service_unavailable','无法连接密钥管理服务，请检查服务是否已启动，或切换为手动配置。');}
}
