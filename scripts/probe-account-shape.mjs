// Local diagnostic: only reads the existing owner's self-profile response.
// Emits field names and presence flags, never cookies, tokens or field values.
import {app,BrowserWindow} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {MediaCrawler} from '../src/mediacrawler.mjs';
import {prepareStorage,storagePaths} from '../src/storage.mjs';
const root=path.resolve('.'),paths=prepareStorage(storagePaths({root}));
app.setPath('userData',paths.browser);app.setPath('sessionData',paths.browser);
app.whenReady().then(async()=>{const win=new BrowserWindow({show:false});
const config=JSON.parse(await fs.readFile('config/config.json','utf8'));
const browser=new EmbeddedBrowser(win,config,()=>{},{background:true});
const shape=(value,depth=0)=>Array.isArray(value)?{array:value.length,item:value[0]?shape(value[0],depth+1):null}:value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,depth<3?shape(v,depth+1):typeof v])):typeof value==='boolean'?value:value==null?null:typeof value==='string'?{type:'string',present:!!value}:typeof value;
try{
 const state=JSON.parse(await fs.readFile(path.join(paths.data,'state.json'),'utf8'));
 const p=state.profiles.find(p=>p.platform==='xhs'&&!p.archived);
 const data=await new MediaCrawler(browser).request(p,'user_info');
 const result={at:new Date().toISOString(),platform:'xhs',shape:shape(data)};
 await fs.writeFile('.cache/account-shape.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(e){console.log(JSON.stringify({error:e.code||e.message}));process.exitCode=1;}
finally{await browser.closeAll();win.destroy();app.quit();}
});
