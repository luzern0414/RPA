import {runElectronFixture} from './reader-electron.fixture-runner.mjs';
const result=await runElectronFixture(new URL('./active-search.fixture.mjs',import.meta.url));
console.log(JSON.stringify(result));
if(!result.ordinaryRedirectDistinguished){console.error('未通过：普通表单的真实回跳与只停在首页仍未区分。');process.exitCode=1;}
