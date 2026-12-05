import {runElectronFixture} from './reader-electron.fixture-runner.mjs';
const results=[];
for(const platform of ['xhs','douyin']){
 const r=await runElectronFixture(new URL('./comment-identity.fixture.mjs?platform='+platform,import.meta.url));
 results.push(r);
 if(r.runs.some(x=>Object.values(x.checks).includes(false)))process.exitCode=1;
}
console.log(JSON.stringify({scope:'isolated-electron-fixture',results},null,2));
