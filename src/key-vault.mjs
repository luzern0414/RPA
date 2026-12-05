import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {ensure} from './policy.mjs';
const exec=promisify(execFile);
export async function openKeyVault(dir){
 await fs.mkdir(dir,{recursive:true,mode:0o700});
 // Restrict the service data to this Windows user and SYSTEM before creating secrets.
 if(process.platform==='win32'){
  const owner=[process.env.USERDOMAIN,process.env.USERNAME].filter(Boolean).join('\\');
  ensure(owner,'key_storage','无法确认当前 Windows 用户。');
  await exec('icacls',[dir,'/inheritance:r','/grant:r',owner+':(OI)(CI)F','/grant:r','*S-1-5-18:(OI)(CI)F'],{windowsHide:true});
 }
 const file=path.join(dir,'master.key');let key;
 try{key=await fs.readFile(file);}catch(e){
  if(e.code!=='ENOENT')throw e;
  ensure(!await fs.stat(path.join(dir,'keys.json')).catch(()=>null),'key_storage','密钥库缺少加密主密钥，请从备份恢复整个数据目录。');
  key=randomBytes(32);try{await fs.writeFile(file,key,{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;key=await fs.readFile(file);}
 }
 ensure(key.length===32,'key_storage','密钥管理服务的加密主密钥无效。');
 return {
  seal:async(value,purpose='dealer-key-storage-v1')=>{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(purpose));const bytes=Buffer.concat([c.update(value,'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),bytes]);},
  unseal:async(bytes,purpose='dealer-key-storage-v1')=>{ensure(bytes.length>=28,'key_code_invalid','加密数据不完整。');const c=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));c.setAAD(Buffer.from(purpose));c.setAuthTag(bytes.subarray(12,28));return Buffer.concat([c.update(bytes.subarray(28)),c.final()]).toString('utf8');}
 };
}
