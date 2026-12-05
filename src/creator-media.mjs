import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ensure} from './policy.mjs';

export const maxImageBytes=32*1024*1024;
const types={png:'image/png',jpeg:'image/jpeg',webp:'image/webp'};
function format(b) {
  if(b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return 'png';
  if(b[0]===255&&b[1]===216&&b[2]===255)return 'jpeg';
  if(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return 'webp';
}
export class CreatorMedia {
  constructor(store){this.store=store;}
  directory(profile){ensure(profile.platform==='xhs'&&!profile.temporary&&/^[a-zA-Z0-9_-]{1,80}$/.test(profile.id),'creator_profile','请选择持久小红书账号。');return path.join(this.store.dir,'creator-media',profile.id);}
  async import(profile,buffer,name) {
    const dir=this.directory(profile),ext=format(buffer);
    ensure(ext&&buffer.length>12&&buffer.length<=maxImageBytes,'creator_image','图片需为 PNG、JPEG 或 WebP，每张不超过 32 MB。');
    const id=createHash('sha256').update(buffer).digest('hex')+'.'+ext;
    await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,id),buffer,{flag:'wx',mode:0o600}).catch(e=>{if(e.code!=='EEXIST')throw e;});
    return {id,name:path.basename(name||id).slice(0,120),type:types[ext],size:buffer.length};
  }
  async file(profile,id) {
    ensure(/^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(id),'creator_image','图片标识无效。');
    const file=path.join(this.directory(profile),id);let st;try{st=await fs.stat(file);}catch{throw Error('当前账号的本地图片不存在，请重新选择。');}
    ensure(st.isFile()&&st.size>12&&st.size<=maxImageBytes,'creator_image','图片文件不可用。');
    return {file,type:types[id.split('.')[1]],size:st.size};
  }
}

