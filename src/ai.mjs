import fs from 'node:fs';
import path from 'node:path';
import {ensure,RpaError} from './policy.mjs';

export function modelObject(content) {
 try {
  const raw=String(content || '').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  const obj=JSON.parse(raw);
  ensure(obj && typeof obj==='object' && !Array.isArray(obj),'ai_format','AI 返回的内容格式不完整，请重试。');
  return obj;
 } catch (error) {
  if(error instanceof RpaError)throw error;
  throw new RpaError('ai_format','AI 返回的内容格式不完整，请重试。');
 }
}

// Read the first physical line only. Credentials never enter application state.
export function firstLine(file){
 let fd;try{fd=fs.openSync(file,'r');const bytes=[];const one=Buffer.alloc(1);while(fs.readSync(fd,one,0,1,null)){if(one[0]===10)break;bytes.push(one[0]);ensure(bytes.length<=2048,'ai_key_invalid','apikey.txt 第一行过长，请仅填写 API 密钥。');}return Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/,'').trim();}finally{if(fd!==undefined)fs.closeSync(fd);}
}
export function firstConfig(file){
 let fd;try{
  fd=fs.openSync(file,'r');const one=Buffer.alloc(1);let baseUrl;
  for(let line=0;line<6;line++){
   const bytes=[];let count;while((count=fs.readSync(fd,one,0,1,null))){if(one[0]===10)break;bytes.push(one[0]);ensure(bytes.length<=2048,'ai_key_invalid','apikey.txt 第一组配置单行过长。');}
   const text=Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/,'').trim();
   if(line===0){const url=text.match(/^(?:url\s*[:：]\s*)?(https?:\/\/\S+)$/i);if(url){baseUrl=url[1];continue;}return {key:text.replace(/^(?:key|api[_ -]?key)\s*[:：]\s*/i,'')};}
   if(!text)throw new RpaError('ai_key_invalid','apikey.txt 第一组网址之后缺少 key 配置。');
   const key=text.match(/^(?:key|api[_ -]?key)\s*[:：]\s*(\S+)$/i);if(key)return {key:key[1],baseUrl};
   throw new RpaError('ai_key_invalid','apikey.txt 第一组格式应为第一行 url: 接口地址，第二行 key: API密钥。');
  }
 }finally{if(fd!==undefined)fs.closeSync(fd);}
 throw new RpaError('ai_key_invalid','apikey.txt 缺少第一组接口密钥。');
}
export function keyCandidates({portableDir,root,dataDir}={}){
 const dirs=[];if(portableDir){let dir=path.resolve(portableDir);for(let i=0;i<3;i++){dirs.push(dir);dir=path.dirname(dir);}}
 if(root&&!portableDir)dirs.push(root,path.dirname(root));if(dataDir)dirs.push(dataDir);
 return [...new Set(dirs.map(dir=>path.join(dir,'apikey.txt')))];
}
export function resolveCredential(config,keyFiles=[],env=process.env){
 const explicit=env.RPA_AI_KEY_FILE||config.keyFile;const files=explicit?[path.resolve(explicit)]:keyFiles;
 for(const file of files){
  let key,baseUrl;try{({key,baseUrl}=firstConfig(file));}catch(e){if(e.code==='ENOENT'&&!explicit)continue;if(e instanceof RpaError)throw e;throw new RpaError('ai_key_file',e.code==='ENOENT'?'指定的 apikey.txt 不存在。':'无法读取 apikey.txt 第一组配置，请检查文件权限与内容。');}
  ensure(key&&key.length>=8&&/^[\x21-\x7e]+$/.test(key)&&!key.includes('://'),'ai_key_invalid','apikey.txt 第一行应只包含 API 密钥，不能填写网址、说明文字或空行。');
  return {key,baseUrl,source:'file',keyFile:file};
 }
 const key=env[config.keyEnv||'RPA_AI_API_KEY']||env.DEEPSEEK_API_KEY;
 if(key){ensure(!/[\s\x00-\x1f\x7f]/.test(key),'ai_key_invalid','API 密钥环境变量格式无效。');return {key,source:'environment'};}
 throw new RpaError('ai_not_configured','AI 尚未配置。请在 EXE 同目录放置 apikey.txt，第一行填写 DeepSeek API 密钥。');
}
export class AiClient{
 constructor(config,keyFiles=[],credentialProvider){this.config=config;this.keyFiles=keyFiles;this.credentialProvider=credentialProvider;}
 credential(){if(this.credentialProvider){const value=this.credentialProvider();ensure(value?.key,'ai_not_configured','请在设置中配置 API Key，或由管理员分配。');return value;}return resolveCredential(this.config,this.keyFiles);}
 status(){const base={provider:this.config.provider||'DeepSeek',model:this.config.model||'',baseUrl:this.config.baseUrl||''};try{const credential=this.credential();const baseUrl=credential.baseUrl||base.baseUrl,model=credential.model||base.model;return {...base,baseUrl,model,configured:!!(model&&baseUrl),source:credential.source};}catch(e){return {...base,configured:false,source:'missing',message:e.message,code:e.code};}}
 async complete(messages,{tools,maxTokens=900,signal,json=false,shortReasoning=false}={}){
  const c=this.config,credential=this.credentialProvider?.resolve?await this.credentialProvider.resolve({signal}):this.credential();ensure(credential?.key,'ai_not_configured','请在设置中配置 API Key，或导入配置码。');const model=credential.model||c.model;ensure(model&&(credential.baseUrl||c.baseUrl),'ai_not_configured','AI 尚未配置模型或接口地址。');
  const baseUrl=credential.baseUrl||c.baseUrl;let base;try{base=new URL(baseUrl);}catch{throw new RpaError('invalid_ai_url','AI 接口地址无效。');}
  ensure(!base.username&&!base.password&&!base.search&&!base.hash&&(base.protocol==='https:'||(['127.0.0.1','localhost','[::1]'].includes(base.hostname)&&base.protocol==='http:')),'invalid_ai_url','AI 接口应使用 HTTPS，本机服务可用 HTTP。');
  const timeout=AbortSignal.timeout(c.timeoutMs||45000);const abort=signal?AbortSignal.any([signal,timeout]):timeout;
  const useLowEffort=shortReasoning&&/(?:^|\/)deepseek-v4\.1-flash$/iu.test(model)&&
   (credential.source==='account'||base.hostname==='openrouter.ai');
  const tuning=useLowEffort?{reasoning_effort:'low'}:/deepseek/i.test(model)?{thinking:{type:'disabled'}}:{temperature:0.4};
  const payload={model,messages,max_tokens:maxTokens,stream:false,...tuning,...(tools?{tools,tool_choice:'auto'}:{})};
  if(json){
   payload.response_format={type:'json_object'};
   if(/deepseek/i.test(model))payload.temperature=0;
  }
  try{
   const response=await fetch(baseUrl.replace(/\/$/,'')+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${credential.key}`},body:JSON.stringify(payload),signal:abort,redirect:'error'});
   const hints={400:'请求格式或模型名称无效',401:'密钥无效，请检查 API 配置',402:'账户余额不足',422:'模型参数无效',429:'调用受限，请稍后再试',500:'模型服务异常',503:'模型服务繁忙',504:'模型服务超时'};
   if(!response.ok){
    if(credential.source==='account'){
     const detail=await response.json().catch(()=>null);
     if(detail?.error&&typeof detail.message==='string')throw new RpaError(detail.error,detail.message);
    }
    const error=new RpaError('ai_http_error',`AI 接口 HTTP ${response.status}：${hints[response.status]||'请求失败，请稍后再试'}。`);
    error.httpStatus=response.status;
    throw error;
   }
   let data;try{data=await response.json();}catch{throw new RpaError('ai_response_invalid','模型接口未返回有效 JSON。');}
   const choice=data.choices?.[0],message=choice?.message;
   if(json&&choice?.finish_reason==='length'&&!message?.content)throw Object.assign(new RpaError('ai_truncated','模型在输出上限内未返回完整 JSON。'),{usage:data.usage});
   if(!message||(typeof message.content!=='string'&&!Array.isArray(message.tool_calls)))
    throw Object.assign(new RpaError('ai_empty','模型没有返回可用文本或工具调用。'),{usage:data.usage});
   return {message,finishReason:choice.finish_reason,model:data.model||model,usage:data.usage,provider:base.hostname};
  }catch(e){if(e instanceof RpaError)throw e;if(signal?.aborted)throw new RpaError('ai_cancelled','已停止 AI 任务。');if(timeout.aborted)throw new RpaError('ai_timeout','AI 请求超时，请稍后重试。');throw new RpaError('ai_network','无法连接 AI 接口，请检查网络和接口地址。');}
 }
 async check(){const started=Date.now();const r=await this.complete([{role:'user',content:'只回复 OK，用于 API 连接测试。'}],{maxTokens:24});return {connected:true,model:r.model,provider:r.provider,latencyMs:Date.now()-started,text:r.message.content,checkedAt:new Date().toISOString()};}
}
