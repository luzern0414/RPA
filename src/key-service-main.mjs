import './runtime-output.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DesktopDirectory} from './desktop-directory.mjs';
import {startKeyServer} from './key-server.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const config=JSON.parse(await fs.readFile(path.join(root,'config/key-service.json'),'utf8'));
const dir=path.resolve(process.env.DEALER_KEY_DATA||path.join(root,'data/account-service'));
try{
 let directory;
 if(await fs.stat(path.join(dir,'local-workspace.json')).then(()=>true,()=>false)){
  const desk=path.dirname(dir),defaults=JSON.parse(await fs.readFile(path.join(root,'config/config.json'),'utf8'));
  const override=await fs.readFile(path.join(desk,'config.json'),'utf8').then(JSON.parse).catch(e=>{if(e.code!=='ENOENT')throw e;return {};});directory=new DesktopDirectory(desk,{...defaults.ai,...override.ai});
 }
 const server=await startKeyServer({dir,directory,uiDir:path.join(root,'ui'),port:Number(process.env.DEALER_KEY_PORT||config.accountPort||config.port),publicOrigin:config.publicOrigin||undefined,requestsPerMinute:config.requestsPerMinute});
 await fs.writeFile(path.join(dir,'service.json'),JSON.stringify({pid:process.pid,origin:server.origin,startedAt:new Date().toISOString()},null,2));
 console.log('Dealer 密钥管理：'+server.origin);
 let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;await server.close();await fs.rm(path.join(dir,'service.json'),{force:true});};
 process.on('SIGINT',()=>stop().then(()=>process.exit()));process.on('SIGTERM',()=>stop().then(()=>process.exit()));
}catch(e){console.error(e.code==='EADDRINUSE'?'密钥管理端口已被占用，请检查已有服务。':e.message);process.exitCode=1;}
