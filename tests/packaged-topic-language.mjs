import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import * as asar from '@electron/asar';
import {cards,scores} from './topic-language-audit.mjs';

// Only release language/planning modules enter the temp directory. No user state
// or Electron account is opened. A differing plan builder limits the comparison
// to scoring the captured plan inputs and must not imply release planner parity.
export async function withPackagedRules(run){
 const archive='release/win-unpacked/resources/app.asar';
 const extract=name=>asar.extractFile(archive,path.normalize(name)).toString('utf8');
 const version=JSON.parse(extract('package.json')).version;
 const source=(await fs.readFile('src/acquisition.mjs','utf8')).replaceAll('\r',''),packed=extract('src/acquisition.mjs').replaceAll('\r','');
 function block(s,a,b){const start=s.indexOf(a),end=s.indexOf(b,start+1);assert.ok(start>=0&&end>start);return s.slice(start,end).trim();}
 const samePlanBuilder=[['async plan(','async addPreset('],['const seeds=','const stamp=']].every(([begin,end])=>block(source,begin,end)===block(packed,begin,end));
 const root=await fs.realpath('.cache'),dir=await fs.mkdtemp(path.join(root,'topic-rules-')),files=[];
 try{
  const names=['search-language.mjs','search-query.mjs','search-experience.mjs'];
  if(names.some(name=>extract('src/'+name).includes('./search-operations.mjs')))names.push('search-operations.mjs');
  for(const name of names){
   const file=path.join(dir,name);await fs.writeFile(file,extract('src/'+name),{flag:'wx'});files.push(file);
  }
  const {searchPlan}=await import(pathToFileURL(files[2])),{compileSearchQuery}=await import(pathToFileURL(files[1]));
  return await run((topic,initial,partition)=>{
   const [query]=searchPlan(initial,'xhs',1);assert.ok(query);
   const items=cards(topic,partition),rule=compileSearchQuery(query);
   return {version,samePlanBuilder,query,...scores(items,items.filter(p=>rule.matchesPost(p)).map(p=>p.id))};
  });
 }finally{
  assert.equal(path.dirname(await fs.realpath(dir)),root);
  for(const file of files)await fs.unlink(file);await fs.rmdir(dir);
 }
}
