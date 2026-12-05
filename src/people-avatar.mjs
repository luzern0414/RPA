import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fetchAvatarImage,avatarURL} from './account-profile.mjs';

const formats={png:'image/png',jpg:'image/jpeg',webp:'image/webp'};
const pending=new Map(), ownerUpdates=new Map(), unavailableUntil=new Map(), waiting=[];
let active=0;
async function download(url){
 if(active>=8)await new Promise(resolve=>waiting.push(resolve));
 else active++;
 try{return await fetchAvatarImage(url);}finally{
  const next=waiting.shift();if(next)next();else active--;
 }
}
const digest=s=>createHash('sha256').update(s).digest('hex');
async function cached(base){
 for(const [extension,mime] of Object.entries(formats)){
  const bytes=await fs.readFile(base+'.'+extension).catch(()=>null);
  if(bytes?.length)return {bytes,mime};
 }
 return null;
}
async function write(file,bytes){
 const temp=file+'.'+randomUUID()+'.tmp';
 try{await fs.writeFile(temp,bytes);await fs.rename(temp,file);}
 finally{await fs.rm(temp,{force:true}).catch(()=>{});}
}
async function rememberOwner(file,key){
 const prior=ownerUpdates.get(file);
 if(prior?.key===key)return prior.task;
 const task=(async()=>{
  await prior?.task;
  if(await fs.readFile(file,'utf8').catch(()=>'')!==key)await write(file,key);
 })().catch(()=>{}); // The downloaded image is usable even if the index is busy or read-only.
 ownerUpdates.set(file,{key,task});
 try{await task;}finally{if(ownerUpdates.get(file)?.task===task)ownerUpdates.delete(file);}
}
export async function personAvatar(service,postId,commentId,{profileId,pagePath}={}){
 const data=service.store.data;
 let source,platform,authorId;
 if(profileId){
  const profile=data.profiles.find(p=>p.id===profileId),page=data.snapshots?.[profileId];
  if(!profile||!page?.url||!commentId)return null;
  const pageURL=new URL(page.url);
  if(pageURL.origin+pageURL.pathname!==pagePath)return null;
  platform=profile.platform;source=page.comments?.find(c=>c.id===commentId);authorId=source?.author_id;
 }else{
  const post=data.acquisition?.posts.find(p=>p.id===postId);
  platform=post?.platform;source=commentId?post?.comments?.find(c=>c.id===commentId):post;
  authorId=commentId?source?.author_id:post?.authorId;
 }
 if(!source||source.author_identity_conflict)return null;
 const dir=path.join(service.store.dir,'people-avatars');
 const identity=authorId?platform+':'+authorId:'';
 const url=avatarURL(source.avatar)||avatarURL(identity&&data.people?.[identity]?.avatar);
 const ownerFile=identity&&path.join(dir,'owner-'+digest(identity));
 const previous=async()=>{
  if(!ownerFile)return null;
  const old=await fs.readFile(ownerFile,'utf8').catch(()=>'');
  return /^[a-f0-9]{64}$/.test(old)?cached(path.join(dir,old)):null;
 };
 if(!url)return previous();
 const key=digest(url),base=path.join(dir,key);
 let image=await cached(base);
 if(!image){
  let task=pending.get(base);
  if(!task){
   if((unavailableUntil.get(base)||0)>Date.now()||waiting.length>=250)return previous();
   task=(async()=>{
    const result=await download(url).catch(()=>null);
    if(!result){
     if(unavailableUntil.size>=1024)unavailableUntil.delete(unavailableUntil.keys().next().value);
     unavailableUntil.set(base,Date.now()+60000);return null;
    }
    const extension=Object.keys(formats).find(k=>formats[k]===result.mime);
    await fs.mkdir(dir,{recursive:true});await write(base+'.'+extension,result.bytes);
    return result;
   })().finally(()=>pending.delete(base));
   pending.set(base,task);
  }
  image=await task;
 }
 if(!image)return previous();
 if(ownerFile)await rememberOwner(ownerFile,key);
 return image;
}
