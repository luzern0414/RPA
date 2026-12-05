import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
const root=await fs.realpath('.'),cache=await fs.realpath('.cache');
const dir=path.join(cache,'preview-test-'+randomUUID().replaceAll('-',''));
await fs.mkdir(dir);
const exe=path.join(root,'node_modules','electron','dist','electron.exe');
const health=async c=>(await fetch(c.url+'/health',{signal:AbortSignal.timeout(2000)})).json();
const connection=async d=>JSON.parse(await fs.readFile(path.join(d,'connection.json'),'utf8'));
const checkLive=id=>{try{process.kill(id,0);return true;}catch{return false;}};
let child;
try{
 execFileSync('powershell.exe',['-NoProfile','-File','scripts/start-workspace-preview.ps1','-IsolatedTestDirectory',dir],{windowsHide:true});
 for(let i=0;i<150&&!child;i++){
  try{child=await connection(dir);}catch{await delay(200);}
 }
 assert.ok(Number.isSafeInteger(child?.pid)&&child.pid>0);
 const state=await health(child);
 const {version}=JSON.parse(await fs.readFile('package.json','utf8'));
 assert.ok(state.ok);assert.equal(state.version,version);
 const signedOut=await fetch(child.url+'/api/tool',{method:'POST',headers:{Authorization:'Bearer '+child.token,'Content-Type':'application/json'},body:JSON.stringify({name:'app_state'})});
 assert.equal(signedOut.status,401);assert.equal((await signedOut.json()).error,'login_required');
 const stored=JSON.parse(await fs.readFile(path.join(dir,'storage-paths.json'),'utf8'));
 assert.equal(path.resolve(stored.dataDir),dir);assert.equal(stored.executable.toLowerCase(),exe.toLowerCase());
 console.log('PASS isolated preview started '+state.version+' with its own data and the existing Electron runtime');
}finally{
 if(child&&checkLive(child.pid)){
  const pid=Number(child.pid);assert.ok(Number.isSafeInteger(pid)&&pid>0);
  const ps='$p=Get-Process -Id '+pid+'; if($p.Path -ne $env:PREVIEW_TEST_EXE){throw "Unexpected process"}; for($i=0;$i -lt 40;$i++){ $p.Refresh(); if($p.MainWindowHandle -ne 0){break}; Start-Sleep -Milliseconds 150 }; if(!$p.CloseMainWindow()){throw "Unable to close preview window"}';
  execFileSync('powershell.exe',['-NoProfile','-Command',ps],{env:{...process.env,PREVIEW_TEST_EXE:exe},windowsHide:true});
  for(let i=0;i<80&&checkLive(pid);i++)await delay(150);
  assert.equal(checkLive(pid),false,'preview process still running');
 }
 if(!child)throw Error('No verified preview handle; inspect temporary directory before cleanup');
 assert.equal(await fs.realpath(dir),dir);assert.equal(path.dirname(dir),cache);
 await fs.rm(dir,{recursive:true,maxRetries:3,retryDelay:250});console.log('PASS preview window closed normally and isolated data removed');
}
