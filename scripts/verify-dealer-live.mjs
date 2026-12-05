// Read-only platform verification. Never start background publication/reply workers.
import {app,BrowserWindow} from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {storagePaths,prepareStorage,storageEnvironment} from '../src/storage.mjs';
import {Store} from '../src/store.mjs';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {RpaService} from '../src/service.mjs';
import {CreatorBrowser} from '../src/creator-browser.mjs';
import '../src/runtime-output.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),storage=prepareStorage(storagePaths({root}));
Object.assign(process.env,storageEnvironment(storage));for(const [key,value]of Object.entries({userData:storage.browser,sessionData:storage.browser,temp:storage.temp,crashDumps:storage.crashDumps,downloads:storage.downloads}))app.setPath(key,value);
app.setAppLogsPath(storage.logs);app.commandLine.appendSwitch('log-file',path.join(storage.logs,'dealer-live-check.log'));
const results=[];let win,browser,service,store;
app.whenReady().then(async()=>{
 store=await Store.open(storage.data);const config=JSON.parse(await fs.readFile(path.join(root,'config/config.json'),'utf8'));
 config.acquisition={...config.acquisition,keywordsPerRun:1,searchScrolls:1,taskTimeoutMs:90000};
 win=new BrowserWindow({width:1200,height:820,show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
 browser=new EmbeddedBrowser(win,config);service=new RpaService(store,browser,config,{creatorDriver:new CreatorBrowser(win)});service.acquisition.categories.schedule=()=>{};service.credentialProvider=()=>null;
 const profiles=store.data.profiles.filter(p=>!p.archived&&!p.temporary&&['xhs','douyin'].includes(p.platform));
 for(const p of profiles){
  try{const r=await service.call('profile_sync',{profileId:p.id});results.push({check:'profile',platform:p.platform,status:'passed',nickname:r.nickname,followers:r.followers,works:r.works,avatar:!!p.avatarMime});}
  catch(e){results.push({check:'profile',platform:p.platform,status:'failed',code:e.code,message:String(e.message).replace(/https?:\/\/\S+/g,'[页面链接]')});}
  console.log(JSON.stringify(results.at(-1)));
 }
 const campaign=store.data.acquisition.campaigns.find(c=>c.id==='77749b69-55ad-41a0-9aea-713d10a96ce1');
 if(campaign)for(const p of profiles){
  try{const r=await service.call('campaign_search',{campaignId:campaign.id,profileId:p.id,query:'创业合伙人',collect:false});results.push({check:'campaign_search',platform:p.platform,status:r.status,posts:r.posts,platforms:r.platforms?.map(x=>({platform:x.platform,status:x.status,posts:x.posts,message:x.message?.replace(/https?:\/\/\S+/g,'[页面链接]')}))});}
  catch(e){results.push({check:'campaign_search',platform:p.platform,status:'failed',code:e.code,message:String(e.message).replace(/https?:\/\/\S+/g,'[页面链接]')});}
  console.log(JSON.stringify(results.at(-1)));
 }
 await fs.writeFile(path.join(root,'.cache/dealer-live-result.json'),JSON.stringify({at:new Date().toISOString(),results},null,2));
}).catch(e=>console.error(e.message)).finally(async()=>{await service?.creator.stop();await browser?.closeAll();await store?.save();win?.destroy();app.quit();});
