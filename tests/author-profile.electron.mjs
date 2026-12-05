import {runElectronFixture} from './reader-electron.fixture-runner.mjs';
const result=await runElectronFixture(new URL('./author-profile.fixture.mjs',import.meta.url));
console.log(JSON.stringify(result));
