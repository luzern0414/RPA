import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {storagePaths,prepareStorage,storageEnvironment} from '../src/storage.mjs';
const require=createRequire(import.meta.url),root=path.resolve('.');
const paths=prepareStorage(storagePaths({root}));
const before=JSON.parse(await fs.readFile(path.join(paths.data,'state.json'),'utf8'));
const env={...storageEnvironment(paths),RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:'http://127.0.0.1:1'};delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  app=await electron.launch({executablePath:require('electron'),args:[root],env});
  await app.firstWindow();
  const result=await app.evaluate(async({app})=>{
    for(let i=0;!globalThis.rpaTest&&i<200;i++)await new Promise(resolve=>setTimeout(resolve,25));
    const r=globalThis.rpaTest;if(!r)throw Error('Application did not finish starting');
    const profiles=[];
    for(const p of r.store.data.profiles){const {ses}=await r.browser.get(p);profiles.push({id:p.id,platform:p.platform,cookies:(await ses.cookies.get({})).length,storagePath:ses.storagePath});}
    return {windowURL:r.window.webContents.getURL(),paths:Object.fromEntries(['userData','sessionData','temp','logs','crashDumps','downloads'].map(k=>[k,app.getPath(k)])),profiles,drafts:r.store.data.drafts.map(d=>({id:d.id,status:d.status,replyId:d.replyId})),runs:r.store.data.runs.length};
  });
  for(const [k,v] of Object.entries(result.paths))assert.ok(v.startsWith(paths.data+path.sep),k);
  assert.equal(result.profiles.length,before.profiles.length);
  for(const p of result.profiles){assert.ok(p.cookies>0,p.platform+' cookies preserved');assert.ok(p.storagePath.startsWith(paths.browser+path.sep));}
  for(const d of before.drafts){const after=result.drafts.find(x=>x.id===d.id);assert.ok(after);assert.equal(after.status,d.status==='sending'?'unknown':d.status);assert.equal(after.replyId,d.replyId);}
  assert.equal(result.runs,before.runs.length);
  await fs.writeFile('docs/04-工程记录/storage-runtime-verified.json',JSON.stringify({at:new Date().toISOString(),passed:true,...result},null,2));
  console.log(JSON.stringify({passed:true,profiles:result.profiles.map(p=>({platform:p.platform,cookies:p.cookies})),drafts:result.drafts.length,runs:result.runs,allRuntimePathsOnD:true}));
} finally {await app?.close();}
