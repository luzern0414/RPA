import {recordMetric} from './metric-history.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {ensure} from './policy.mjs';

export function avatarURL(value){
 if(typeof value!=='string'||value.length>4096)return '';
 try{
  const url=new URL(value.startsWith('//')?'https:'+value:value);
  if(!['https:','http:'].includes(url.protocol)||url.port||url.username||url.password||
     !/(?:^|\.)(?:xhscdn\.com|xiaohongshu\.com|douyinpic\.com|byteimg\.com|pstatp\.com|douyincdn\.com)$/.test(url.hostname))return '';
  url.protocol='https:';return url.href;
 }catch{return '';}
}
export function observedAvatar(user={}){
 for(const field of [user.avatar_thumb,user.image,user.avatar,user.images,user.imageb,user.avatar_medium,user.avatar_larger]){
  const urls=Array.isArray(field)?field:field?.url_list||[field?.url_default,field?.url,field];
  for(const value of urls){const url=avatarURL(value);if(url)return url;}
 }
 return '';
}
const count=value=>{if(value==null||value==='')return null;const raw=String(value).replaceAll(',','').trim(),n=parseFloat(raw);return Number.isFinite(n)?Math.round(n*(raw.includes('亿')?1e8:raw.includes('万')?1e4:1)):null;};
export function normalizeAccountProfile(platform,payload,{authenticatedSelf=false}={}){
 const user=payload?.user||payload?.data||payload||{},base=user.basic_info||user;
 const metric=type=>user.interactions?.find(x=>x.type===type)?.count;
 const id=platform==='douyin'?user.sec_uid:base.user_id||user.user_id;
 const nickname=base.nickname||user.nickname;
 const selfHandle=authenticatedSelf&&platform==='xhs'&&user.result?.success===true&&base.red_id;
 ensure((id||selfHandle)&&nickname,'profile_identity','平台未返回可核实的账号资料。');
 return {publicId:id?String(id):null,nickname:String(nickname).slice(0,100),bio:String(base.desc||user.signature||user.desc||'').slice(0,1000),
  publicHandle:String(user.unique_id||user.short_id||base.red_id||user.red_id||''),
  followers:count(user.follower_count??metric('fans')),following:count(user.following_count??metric('follows')),
  works:count(user.aweme_count??user.note_count??user.posted??metric('notes')),
  avatarURL:observedAvatar(base)||observedAvatar(user)};
}
export async function fetchAvatarImage(url){
 const u=avatarURL(url);if(!u)return;
 const res=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!res.ok)return;
 const chunks=[];let size=0;for await(const part of res.body){size+=part.length;if(size>2*1024*1024)return;chunks.push(part);}
 const bytes=Buffer.concat(chunks);let mime;
 if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))mime='image/png';
 else if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)mime='image/jpeg';
 else if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')mime='image/webp';
 if(!mime)return;
 return {bytes,mime};
}
async function avatar(service,profile,url){
 if(url&&url===profile.syncedAvatarSource&&profile.avatarMime)return;
 const image=await fetchAvatarImage(url);if(!image)return;
 const dir=path.join(service.store.dir,'avatars');await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,profile.id),image.bytes);profile.avatarMime=image.mime;profile.syncedAvatarSource=url;
}
export async function syncProfile(service,profile,observed){
 ensure(!profile.archived&&!profile.temporary&&['xhs','douyin'].includes(profile.platform),'profile_account','请选择保留登录的平台账号。');
 let result;
 if(profile.platform==='douyin'&&service.browser.readDouyinSelf){
  result={...(observed||await service.browser.readDouyinSelf(profile)).profile};
  ensure(result.publicHandle&&result.nickname,'profile_identity','抖音未返回可核实的本人资料。');
 }else{
  const owner=profile.platform==='douyin'?await service.browser.resolveAccount(profile):undefined;
  if(profile.platform==='douyin')ensure(owner,'profile_identity','抖音本人资料尚未加载。');
  result=normalizeAccountProfile(profile.platform,await service.collector.request(profile,'user_info',{...(owner?{owner}:{})}),{authenticatedSelf:profile.platform==='xhs'});
  ensure(!owner||result.publicId===owner,'profile_changed','登录账号与返回资料不一致。');
 }
 if(profile.publicId&&result.publicId)ensure(profile.publicId===result.publicId,'profile_changed','此会话已切换平台账号，请添加独立账号。');
 else if(profile.publicId||profile.publicHandle){
  ensure(profile.publicHandle&&profile.publicHandle===result.publicHandle,'profile_changed','平台未能确认是原账号，请核对登录身份。');
  if(profile.publicId)result.publicId=profile.publicId;
 }
 if(profile.platform==='xhs'&&result.publicId&&(result.followers==null||result.following==null)&&service.browser.profileMetrics){
  try{Object.assign(result,await service.browser.profileMetrics(profile,result.publicId));}catch{/* Preserve verified identity when the public profile is unavailable. */}
 }
 const {avatarURL,...info}=result;
 for(const [field,value] of Object.entries(info)){
  if(value!=null&&value!==''||profile[field]==null)profile[field]=value;
 }
 profile.profileSyncedAt=new Date().toISOString();
 if(Number.isFinite(info.followers))recordMetric(profile,'followers',info.followers,profile.profileSyncedAt);
 try{await avatar(service,profile,avatarURL);}catch{/* A failed image download does not invalidate account data. */}
 await service.store.save();service.changed();return {profileId:profile.id,...info};
}
