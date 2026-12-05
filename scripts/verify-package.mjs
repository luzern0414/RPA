import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import asar from '@electron/asar';
import {firstConfig} from '../src/ai.mjs';
import {isDeepStrictEqual} from 'node:util';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const pkg=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
const staged=process.argv.includes('--stage');
const packageRoot=staged?path.join(root,'.cache','dealer-stage-'+pkg.version):root;
const archive=path.join(packageRoot,'release/win-unpacked/resources/app.asar');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const archiveBytes=await fs.readFile(archive);
const entries=asar.listPackage(archive).map(p=>p.replaceAll('\\','/').replace(/^\//,''));
const mismatches=[];let compared=0;
async function compare(dir){
 for(const entry of await fs.readdir(path.join(root,dir),{withFileTypes:true})){
  const relative=path.posix.join(dir,entry.name);
  if(entry.isDirectory())await compare(relative);
  else if(entry.isFile()){
   compared++;
   if(!entries.includes(relative)||!asar.extractFile(archive,path.normalize(relative)).equals(await fs.readFile(path.join(root,relative))))mismatches.push(relative);
  }
 }
}
for(const dir of ['src','ui','vendor','config'])await compare(dir);
for(const relative of ['NOTICE.md']){
 compared++;
 if(!asar.extractFile(archive,relative).equals(await fs.readFile(path.join(root,relative))))mismatches.push(relative);
}
const packagedManifest=JSON.parse(asar.extractFile(archive,'package.json').toString());
const runtimeManifest=Object.fromEntries(Object.entries(pkg).filter(([key])=>!['scripts','devDependencies','build'].includes(key)));
const runtimeManifestMatches=isDeepStrictEqual(packagedManifest,runtimeManifest);
compared++;
if(!runtimeManifestMatches)mismatches.push('package.json runtime fields');
const customerDependencies={};
for(const name of ['fflate','write-excel-file']){
 const relative='node_modules/'+name+'/package.json';
 const installed=JSON.parse(asar.extractFile(archive,path.normalize(relative)).toString());
 customerDependencies[name]={version:installed.version,license:installed.license};
 if(installed.version!==pkg.dependencies[name])mismatches.push(relative);
 for(const file of (await fs.readdir(path.join(root,'node_modules',name))).filter(p=>/^license(?:\.md|\.txt)?$/i.test(p))){
  const member='node_modules/'+name+'/'+file;
  compared++;
  if(!entries.includes(member)||!asar.extractFile(archive,path.normalize(member)).equals(await fs.readFile(path.join(root,member))))mismatches.push(member);
 }
}
const forbiddenEntries=entries.filter(p=>/(^|\/)(apikey\.txt|\.env(?:\..*)?|connection\.json|state\.json)$/i.test(p));
const keyPath=path.join(root,'../apikey.txt');
const hasTestKey=await fs.access(keyPath).then(()=>true,()=>false);
const secret=hasTestKey?firstConfig(keyPath).key:null;
const executable=path.join(packageRoot,pkg.build.productName+'.exe');
const exeBytes=await fs.readFile(executable);
const resources=path.join(packageRoot,'release/win-unpacked/resources/collector');
const checks=['scripts/mediacrawler-worker.py','integrations/MediaCrawler/LICENSE',
  '.runtime/node/node.exe','.runtime/python/cpython-3.11.15-windows-x86_64-none/python.exe'];
for(const member of checks){
 const source=await fs.readFile(path.join(root,member));
 const inPackage=await fs.readFile(path.join(resources,member));
 if(!source.equals(inPackage))mismatches.push(member);
 compared++;
}
const brand=pkg.build.productName;
const extension='integrations/luzcrawl-extension';
const sourceFiles=await fs.readdir(path.join(root,extension),{recursive:true,withFileTypes:true});
for(const entry of sourceFiles.filter(e=>e.isFile())){
 const relative=path.relative(root,path.join(entry.parentPath,entry.name));
 const data=await fs.readFile(path.join(root,relative));
 if(!data.equals(await fs.readFile(path.join(packageRoot,'release/win-unpacked/resources',relative))))mismatches.push(relative);
 compared++;
}
const args=process.argv.slice(2);
const localOnly=staged||args.includes('--local-only');
const runningArchive=args.find(arg=>!arg.startsWith('--'));
let distribution=null;
if(!localOnly){
 const bundle=path.join(root,`release/${brand}-${pkg.version}-Windows-x64.zip`);
 const {createReadStream}=await import('node:fs');
 const bundleHash=createHash('sha256');
 for await(const chunk of createReadStream(bundle))bundleHash.update(chunk);
 distribution={file:path.basename(bundle),bytes:(await fs.stat(bundle)).size,sha256:bundleHash.digest('hex')};
}
const report={at:new Date().toISOString(),version:pkg.version,comparedFiles:compared,sourceMatches:mismatches.length===0,mismatches,runtimeManifestMatches,customerDependencies,forbiddenEntries,distribution,credentialBytesAbsent:secret?!archiveBytes.includes(Buffer.from(secret)):null,packagedVersion:packagedManifest.version,archiveSha256:hash(archiveBytes),executable:{file:path.relative(root,executable).replaceAll('\\','/'),bytes:exeBytes.length,sha256:hash(exeBytes)}};
if(runningArchive)report.runningArchiveMatches=hash(await fs.readFile(runningArchive))===report.archiveSha256;
report.ok=report.sourceMatches&&forbiddenEntries.length===0&&report.credentialBytesAbsent!==false&&report.packagedVersion===pkg.version&&report.runningArchiveMatches!==false;
await fs.writeFile(path.join(root,`docs/04-工程记录/package-integrity-${pkg.version}${staged?'-stage':''}.json`),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
if(!report.ok)process.exitCode=1;
