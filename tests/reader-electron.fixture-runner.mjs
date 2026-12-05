import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
export async function runElectronFixture(url){
const root=path.resolve('.'),folder=await fs.mkdtemp(path.join(root,'.cache','reader-test-'));
try{
 const env={...process.env,RPA_NAV_FIXTURE:folder,TMP:folder,TEMP:folder,APPDATA:folder,LOCALAPPDATA:folder};
 delete env.ELECTRON_RUN_AS_NODE;
 await fs.writeFile(path.join(folder,'package.json'),JSON.stringify({name:'dealer-navigation-test',version:'1.0.0',main:'start.cjs'}));
 await fs.writeFile(path.join(folder,'start.cjs'),"require('node:fs').writeFileSync(require('node:path').join(__dirname,'stage.txt'),'entry');import("+JSON.stringify(url.href)+").catch(e=>{require('node:fs').writeFileSync(require('node:path').join(__dirname,'error.txt'),String(e.stack));require('electron').app.exit(1);});");
 const run=spawnSync(createRequire(import.meta.url)('electron'),['--user-data-dir='+folder,folder],{env,windowsHide:true,timeout:75000,encoding:'utf8'});
 if(run.error||run.status!==0)throw Error(await fs.readFile(path.join(folder,'error.txt'),'utf8').catch(async()=>[run.error||run.stderr||run.status,await fs.readFile(path.join(folder,'stage.txt'),'utf8').catch(()=>'-')].join(' ')));
 return JSON.parse(await fs.readFile(path.join(folder,'result.json'),'utf8'));
}finally{
 await fs.rm(folder,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}
}
