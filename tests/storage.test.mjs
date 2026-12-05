import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {assertAllowedPath,storagePaths,storageEnvironment,ensureAllowedDirectory} from '../src/storage.mjs';

test('storage permits project D and E paths; rejects C, other D projects and traversal',()=>{
  for(const value of ['D:\\Codes\\RPA','D:\\Codes\\RPA\\data','E:\\RPA\\data'])assert.equal(assertAllowedPath(value,{platform:'win32'}),value);
  for(const value of ['C:\\Temp\\RPA','D:\\Other','D:\\Codes\\RPA-other','D:\\Codes\\RPA\\..\\outside','\\\\server\\share'])assert.throws(()=>assertAllowedPath(value,{platform:'win32'}));
});
test('source and packaged app share project data and never inherit AppData',()=>{
  const source=storagePaths({root:'D:\\Codes\\RPA',env:{APPDATA:'C:\\AppData'}});
  const packaged=storagePaths({root:'D:\\Codes\\RPA\\release\\win-unpacked\\resources\\app.asar',packaged:true,exeDir:'D:\\Codes\\RPA\\release\\win-unpacked',env:{}});
  assert.equal(source.data,'D:\\Codes\\RPA\\data');assert.equal(packaged.data,source.data);
  assert.throws(()=>storagePaths({root:'D:\\Codes\\RPA',env:{RPA_DATA_DIR:'C:\\bad'}}));
});
test('E disk folder distribution keeps storage beside program',()=>{
  const p=storagePaths({packaged:true,exeDir:'E:\\RPA\\app',env:{}});
  assert.equal(p.home,'E:\\RPA');assert.equal(p.data,'E:\\RPA\\data');
  const env=storageEnvironment(p,{TEMP:'C:\\Temp',APPDATA:'C:\\Roaming'});
  for(const key of ['TEMP','TMP','TMPDIR','APPDATA','LOCALAPPDATA','ELECTRON_CACHE','ELECTRON_BUILDER_CACHE','npm_config_cache','ELECTRON_LOG_FILE'])assert.ok(env[key].startsWith('E:\\RPA\\'),key);
});
test('allowed directories are verified after creation',()=>{
  assert.equal(ensureAllowedDirectory(path.resolve('test-results/storage-path-check')),path.resolve('test-results/storage-path-check'));
});

function installedFixture(t) {
  const parent = fs.realpathSync.native(ensureAllowedDirectory(path.resolve('test-results')));
  const root = fs.mkdtempSync(path.join(parent, '安装路径-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync.native(root)), parent);
    fs.rmSync(root, {recursive: true});
  });
  const exeDir = path.join(root, '安装 程序');
  const data = path.join(root, '工作台 数据');
  fs.mkdirSync(exeDir);
  fs.mkdirSync(data);
  const config = path.join(exeDir, 'luz-storage.ini');
  const writeConfig = value => fs.writeFileSync(config, `\ufeff[storage]\r\ndataDir=${value}\r\n`, 'utf16le');
  return {exeDir, data, writeConfig};
}

test('installed EXE uses the selected Unicode data directory and session path', t => {
  const {exeDir, data, writeConfig} = installedFixture(t);
  writeConfig(data);
  const paths = storagePaths({packaged: true, exeDir, env: {RPA_DATA_DIR: path.join(exeDir, 'old-default')}});
  assert.equal(paths.data, data);
  assert.equal(paths.browser, path.join(data, 'browser'));
});

test('installed EXE reports an invalid or missing configured directory', t => {
  const {exeDir, data, writeConfig} = installedFixture(t);
  writeConfig('relative-data');
  assert.throws(() => storagePaths({packaged: true, exeDir, env: {}}), /数据目录/);
  writeConfig(path.join(data, 'unavailable'));
  assert.throws(() => storagePaths({packaged: true, exeDir, env: {}}), /数据目录/);
});

test('installed EXE refuses data inside the program folder or its parent', t => {
  const {exeDir, writeConfig} = installedFixture(t);
  const inside = path.join(exeDir, 'data');
  fs.mkdirSync(inside);
  for (const overlap of [inside, exeDir, path.dirname(exeDir)]) {
    writeConfig(overlap);
    assert.throws(() => storagePaths({packaged: true, exeDir, env: {}}), /程序目录.*数据目录/);
  }
});
