import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ensureAllowedDirectory, prepareStorage, storageEnvironment, storagePaths} from '../src/storage.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const builder = 'node_modules/electron-builder/cli.js';
const mode = process.argv[2] || 'start';

function run(exe, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {cwd: root, env, stdio: 'inherit', windowsHide: true});
    child.once('error', reject);
    child.once('exit', code => resolve(code ?? 1));
  });
}

async function buildSetup() {
  if (process.platform !== 'win32') throw new Error('Run the Windows installer build on Windows.');
  const {version, build} = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const buildRoot = ensureAllowedDirectory(path.join(root, '.cache', 'setup-build'));
  const staging = fs.mkdtempSync(path.join(buildRoot, version + '-'));
  const buildEnv = {...process.env, RPA_HOME: root, RPA_DATA_DIR: path.join(buildRoot, 'runtime')};
  const paths = prepareStorage(storagePaths({root, env: buildEnv}));
  const env = storageEnvironment(paths, buildEnv);
  delete env.ELECTRON_RUN_AS_NODE;

  // Keep electron-builder's intermediate archives outside the installer delivery directory.
  const prepackaged=path.join(root,'release','win-unpacked');
  if(!fs.existsSync(path.join(prepackaged,build.productName+'.exe')))throw new Error('Run scripts/build-directory.ps1 before building the installer.');
  const code = await run(process.execPath, [builder, '--win', 'nsis', '--x64', '--publish', 'never',
    '--prepackaged='+prepackaged,
    '--config.directories.output=' + staging], env);
  if (code !== 0) return code;

  const name = build.productName + ' Setup ' + version + '.exe';
  const target = ensureAllowedDirectory(path.join(root, 'release', 'installers', version));
  const installer = path.join(target, name);
  fs.renameSync(path.join(staging, name), installer);
  console.log('Installer: ' + installer);
  return 0;
}

async function main() {
  if (mode === 'dist:setup' || mode === 'dist' || mode === 'test:search-contract') {
    const code=await run(process.execPath,['--test','--test-concurrency=1','tests/search-contract.test.mjs',
      'tests/search-precision.test.mjs','tests/search-experience.test.mjs','tests/search-corroboration.test.mjs','tests/search-authored-evidence.test.mjs'],process.env);
    if(code || mode==='test:search-contract')return code;
    if(mode==='dist:setup')return buildSetup();
  }
  const paths = prepareStorage(storagePaths({root}));
  const env = storageEnvironment(paths);
  delete env.ELECTRON_RUN_AS_NODE;
  if (mode === 'start') return run(path.join(root, 'node_modules/electron/dist/electron.exe'), [root], env);
  if (mode === 'test') return run(process.execPath, ['--test', '--test-concurrency=1', 'tests/*.test.mjs'], env);
  if (mode === 'test:electron') return run(process.execPath, ['scripts/test-electron.mjs'], env);
  if (mode === 'dist') {
    const {version}=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
    const stage=process.argv.includes('--stage')?['--config.directories.output='+path.join(root,'.cache','dealer-stage-'+version,'release')]:[];
    return run(process.execPath,[builder,'--win','--x64','--dir',...stage],env);
  }
  throw new Error('Unknown command: ' + mode);
}

main().then(code => { process.exitCode = code; }).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
