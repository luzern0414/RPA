import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ensure,RpaError} from './policy.mjs';

const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
const maxQrBytes=128*1024;
const ownWorksCount=10;
const errors={
 AUTH_REQUIRED:'请扫码授权当前 Dealer 工作台后再查询。',
 AUTH_REFRESH_FAILED:'抖音授权续期暂未完成，请稍后重试。',
 AUTH_DEVICE_UNAVAILABLE:'抖音设备验证暂未完成，请稍后重试。',
};

const fields=record=>Object.fromEntries(Object.entries(record??{}).map(([key,value])=>[key.replaceAll('_','').toLowerCase(),value]));
const textValue=(value,limit=500)=>typeof value==='string'?value.trim().slice(0,limit):'';
function publishedAt(value){
 const timestamp=typeof value==='string'&&/^\d+$/.test(value)?Number(value):value;
 if(typeof timestamp==='number'&&Number.isSafeInteger(timestamp)&&timestamp>0){
  const date=new Date(timestamp<1e12?timestamp*1000:timestamp);
  return Number.isFinite(date.getTime())?date.toISOString():null;
 }
 return typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
}

export class DouyinOpen {
 constructor(workspaceDir,userId){
  // RPA redirects LOCALAPPDATA and TEMP to its workspace. Use the OS profile
  // for the installed CLI and its private per-workspace credential directory.
  const local=path.join(os.homedir(),'AppData','Local');
  const scope=createHash('sha256').update(JSON.stringify([path.resolve(workspaceDir).toLowerCase(),userId])).digest('hex');
  const base=path.join(local,'Dealer','DouyinOpen',scope);
  this.executable=path.join(local,'douyin-open-cli','bin','douyin-open-cli.exe');
  this.tempDir=path.join(base,'temp');
  this.authDir=path.join(base,'auth');
  this.configDir=path.join(base,'config');
 }

 run(action){
  if(this.current?.action===action)return this.current.result;
  ensure(!this.current,'douyin_busy','抖音正在处理上一项操作，请稍后重试。');
  const result=this[action]().finally(()=>{this.current=null;});
  this.current={action,result};
  return result;
 }

 async cli(args){
  ensure(process.platform==='win32','douyin_cli_missing','请先安装 Windows 版抖音开放 CLI。');
  await fs.access(this.executable).catch(()=>{throw new RpaError('douyin_cli_missing','请先安装抖音开放 CLI。');});
  await Promise.all([this.tempDir,this.authDir,this.configDir].map(dir=>fs.mkdir(dir,{recursive:true,mode:0o700})));
  const overrides={TEMP:this.tempDir,TMP:this.tempDir,TMPDIR:this.tempDir,DOUYIN_OPEN_CLI_AUTH_DIR:this.authDir,DOUYIN_OPEN_CLI_CONFIG_DIR:this.configDir};
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!(key.toUpperCase() in overrides)));
  const {error,stdout}=await new Promise(resolve=>{
   execFile(this.executable,args,{env:{...env,...overrides},cwd:this.configDir,windowsHide:true,timeout:20000,maxBuffer:4*1024*1024},
    (error,stdout)=>resolve({error,stdout}));
  });
  if(error?.killed)throw new RpaError('douyin_timeout','抖音响应超时，请重试当前操作。');
  let response;
  // Preserve int64 values until their individual fields have been validated.
  try{response=JSON.parse(stdout,(_key,value,context)=>typeof value==='number'&&!Number.isSafeInteger(value)?context?.source??null:value);}catch{}
  if(response?.ok===false){
   const code=response.error?.code;
   if(Object.hasOwn(errors,code))throw new RpaError(code,errors[code]);
   throw new RpaError('douyin_request_failed',response.error?.retryable?'抖音服务暂时不可用，请稍后重试。':'抖音未完成当前操作，请重试或重新检查授权状态。');
  }
  ensure(!error&&response?.ok===true,'douyin_bad_response','抖音开放 CLI 未返回有效结果，请检查安装后重试。');
  return response.data;
 }

 async status(){
  const data=await this.cli(['auth','status']);
  if(data?.logged_in===true||(data?.token_expired===true&&data?.credential_status==='expired')){
   this.pending=null;
   return {status:'connected'};
  }
  if(this.pending&&Date.parse(this.pending.expiresAt)>Date.now())return this.pending;
  this.pending=null;
  return {status:'disconnected'};
 }

 async begin(){
  const current=await this.status();
  if(current.status!=='disconnected')return current;
  const data=await this.cli(['auth','login','--begin']);
  if(data?.status!=='pending'){
   const connected=await this.status();
   ensure(connected.status==='connected','douyin_login_unconfirmed','抖音暂未确认授权，请重新获取二维码。');
   return connected;
  }
  const expires=Date.parse(data.expires_at);
  ensure(Number.isFinite(expires)&&expires>Date.now(),'douyin_qr_expired','二维码已过期，请重新获取。');
  const qrImage=await this.readQr(data.qr_image_path);
  const retry=Number(data.retry_after_seconds);
  return this.pending={
   status:'pending',qrImage,expiresAt:new Date(expires).toISOString(),
   retryAfterMs:Number.isFinite(retry)?Math.min(10000,Math.max(1000,Math.ceil(retry*1000))):1500,
  };
 }

 async readQr(source){
  const valid=typeof source==='string'&&path.isAbsolute(source)&&/^douyin-login-[0-9]+\.png$/i.test(path.basename(source));
  ensure(valid,'douyin_qr_invalid','二维码生成失败，请重新获取。');
  const [real,root]=await Promise.all([fs.realpath(source),fs.realpath(this.tempDir)]).catch(()=>[]);
  ensure(real&&path.dirname(real).toLowerCase()===root.toLowerCase(),'douyin_qr_invalid','二维码位置无法核验，请重新获取。');
  const file=await fs.open(real,'r').catch(()=>null);
  ensure(file,'douyin_qr_invalid','无法读取二维码，请重新获取。');
  try{
   const stat=await file.stat();
   ensure(stat.isFile()&&stat.size>pngSignature.length&&stat.size<=maxQrBytes,'douyin_qr_invalid','二维码文件无效，请重新获取。');
   const buffer=Buffer.alloc(stat.size);
   const {bytesRead}=await file.read(buffer,0,buffer.length,0);
   ensure(bytesRead===buffer.length&&buffer.subarray(0,pngSignature.length).equals(pngSignature),'douyin_qr_invalid','二维码文件无效，请重新获取。');
   return 'data:image/png;base64,'+buffer.toString('base64');
  }finally{await file.close();}
 }

 async complete(){
  if(this.pending&&Date.parse(this.pending.expiresAt)<=Date.now()){
   this.pending=null;
   return {status:'expired'};
  }
  const current=await this.status();
  if(current.status!=='pending')return current;
  if((this.nextCheckAt??0)>Date.now())return current;
  try{
   const data=await this.cli(['auth','login','--complete']);
   if(data?.status==='pending'){
    const retry=Number(data.retry_after_seconds);
    if(Number.isFinite(retry)&&retry>0)current.retryAfterMs=Math.max(current.retryAfterMs,Math.ceil(retry*1000));
    return current;
   }
   this.pending=null;
   const confirmed=await this.status();
   ensure(confirmed.status==='connected','douyin_login_unconfirmed','抖音未保存本次授权，请重新扫码。');
   return confirmed;
  }finally{this.nextCheckAt=Date.now()+current.retryAfterMs;}
 }

 async profile(){
  const result=fields(await this.cli(['user','profile']));
  const user=fields(result.userinfo);
  ensure(result.userinfo&&typeof result.userinfo==='object'&&!Array.isArray(result.userinfo),'douyin_bad_response','抖音未返回可识别的账号资料。');
  return {nickname:textValue(user.nickname||user.name,100),signature:textValue(user.signature,240)};
 }

 async works(){
  const result=fields(await this.cli(['video','list','--count',String(ownWorksCount)]));
  const rows=result.videolist??result.videoinfolist??result.awemelist??result.videos;
  ensure(Array.isArray(rows)&&rows.every(row=>row&&typeof row==='object'&&!Array.isArray(row)),'douyin_bad_response','抖音未返回可识别的作品列表。');
  return {works:rows.slice(0,ownWorksCount).map(row=>{
   const work=fields(row);
   const stats=fields(work.statistics??work.stats);
   const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
   return {title:textValue(work.title||work.desc||work.caption||work.description),
    publishedAt:publishedAt(work.createtime??work.publishtime),
    likes:count(stats.diggcount??stats.likecount??work.diggcount??work.likecount),
    comments:count(stats.commentcount??work.commentcount),
    favorites:count(stats.collectcount??stats.favoritecount??work.collectcount??work.favoritecount)};
  })};
 }
}
