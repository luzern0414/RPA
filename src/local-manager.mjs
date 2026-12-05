import {spawn} from 'node:child_process';
import {setTimeout as pause} from 'node:timers/promises';
import path from 'node:path';

let starting;
export async function ensureLocalManager({url,root,resources,dataDir,packaged}){
  const target=new URL(url);
  if(target.protocol!=='http:'||target.hostname!=='127.0.0.1')return;
  if(starting)return starting;
  const health=async()=>{try{const r=await fetch(target.origin+'/health',{signal:AbortSignal.timeout(700)});const j=await r.json();return j.service==='dealer-keys';}catch{return false;}};
  starting=(async()=>{
    if(await health())return;
    const base=packaged?path.join(resources,'key-service'):root;
    const executable=path.join(packaged?path.join(resources,'collector'):root,'.runtime','node','node.exe');
    const child=spawn(executable,[path.join(base,'src','key-service-main.mjs')],{cwd:base,windowsHide:true,detached:true,stdio:'ignore',
      env:{...process.env,DEALER_KEY_DATA:path.join(dataDir,'account-service'),DEALER_KEY_PORT:target.port}});
    let failure;child.once('error',e=>{failure=e;});child.unref();
    for(let i=0;i<30;i++){if(await health())return;if(failure)throw failure;await pause(150);}
    throw Error('本机账号管理服务未就绪。');
  })().finally(()=>{starting=null;});
  return starting;
}
