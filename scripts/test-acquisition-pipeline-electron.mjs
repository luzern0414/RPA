import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const base=path.resolve(process.argv[2]||path.join(root,'.cache'));
await fs.mkdir(base,{recursive:true});
const dir=await fs.mkdtemp(path.join(base,'pipeline-electron-'));
const require=createRequire(import.meta.url),log=await fs.open(path.join(dir,'runtime.log'),'w');
const env={...process.env,RPA_PIPELINE_FIXTURE:dir,TEMP:dir,TMP:dir};delete env.ELECTRON_RUN_AS_NODE;
let code;
try{
 code=await new Promise((resolve,reject)=>{
  const child=spawn(require('electron'),[path.join(root,'tests/acquisition-pipeline.electron.mjs')],{cwd:root,env,stdio:['ignore',log.fd,log.fd],windowsHide:true,timeout:60000});
  child.once('error',reject);child.once('close',resolve);
 });
}finally{await log.close();}
assert.equal(code,0,'Electron fixture failed; evidence: '+dir);
const result=JSON.parse(await fs.readFile(path.join(dir,'result.json'),'utf8'));
assert.equal(result.identityIsolation,true);assert.equal(result.readersAfter,0);
console.log(JSON.stringify({directory:dir,...result},null,2));
