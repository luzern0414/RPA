import fs from 'node:fs';
import path from 'node:path';

// This project intentionally has no AppData or system-temp fallback.
export function assertAllowedPath(value, {platform=process.platform}={}) {
  const p = platform==='win32' ? path.win32 : path;
  const absolute=p.resolve(value);
  if(platform==='win32') {
    const normal=absolute.replace(/^\\\\\?\\/, '').toLowerCase();
    if(!(normal==='d:\\codes\\rpa'||normal.startsWith('d:\\codes\\rpa\\')||/^e:\\/.test(normal)))
      throw new Error('RPA 文件只允许保存在 D:\\Codes\\RPA 或 E 盘，请移动程序或修改 RPA_DATA_DIR。');
  }
  return absolute;
}

export function ensureAllowedDirectory(value) {
  const absolute=assertAllowedPath(value);
  // Check existing ancestors too: a D/E junction must not silently lead to C.
  let ancestor=absolute;
  while(!fs.existsSync(ancestor)) {const parent=path.dirname(ancestor);if(parent===ancestor)break;ancestor=parent;}
  if(fs.existsSync(ancestor))assertAllowedPath(path.join(fs.realpathSync.native(ancestor),path.relative(ancestor,absolute)));
  fs.mkdirSync(absolute,{recursive:true});
  assertAllowedPath(fs.realpathSync.native(absolute));
  return absolute;
}

function foldersOverlap(first, second) {
  const isWithin = (parent, child) => {
    const relative = path.relative(parent, child);
    return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
  };
  return isWithin(first, second) || isWithin(second, first);
}

function installedDataDirectory(exeDir, exeName) {
  const config = path.join(exeDir, 'luz-storage.ini');
  let bytes;
  try {
    bytes = fs.readFileSync(config);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new Error('无法读取安装时保存的数据目录。请重新运行安装程序。', {cause: error});
    }
    const uninstaller = exeName && path.join(exeDir, 'Uninstall ' + path.parse(exeName).name + '.exe');
    if (uninstaller && fs.existsSync(uninstaller)) {
      throw new Error('找不到安装时保存的数据目录配置。请重新运行安装程序。');
    }
    return undefined;
  }

  const match = bytes.subarray(0, 2).equals(Buffer.from([0xff, 0xfe])) &&
    /^\[storage\]\r?\ndataDir=([^\r\n\0]+)(?:\r?\n)?$/.exec(bytes.subarray(2).toString('utf16le'));
  if (bytes.length % 2 !== 0 || !match || !/^[A-Za-z]:[\\/]/.test(match[1])) {
    throw new Error('安装时保存的数据目录配置无效。请重新运行安装程序并选择数据位置。');
  }
  const data = assertAllowedPath(match[1]);
  let realData;
  try {
    if (!fs.statSync(data).isDirectory()) throw new Error('Not a directory');
    realData = fs.realpathSync.native(data);
  } catch (error) {
    throw new Error('无法打开数据目录：' + data + '。请检查磁盘连接，或重新运行安装程序选择目录。', {cause: error});
  }
  assertAllowedPath(realData);
  const realProgram = assertAllowedPath(fs.realpathSync.native(exeDir));
  if (foldersOverlap(realProgram, realData)) {
    throw new Error('程序目录与数据目录不能相同或互相包含。请重新运行安装程序选择位置。');
  }
  return data;
}

export function storagePaths({root,packaged=false,exeDir,exeName,env=process.env}) {
  const selected = packaged && process.platform === 'win32' ? installedDataDirectory(exeDir, exeName) : undefined;
  let home=selected ? undefined : env.RPA_HOME;
  if(!home) {
    home=packaged?exeDir:root;
    if(packaged&&!selected&&['app','win-unpacked'].includes(path.basename(home).toLowerCase()))home=path.dirname(home);
    if(process.platform==='win32'&&/^d:\\codes\\rpa(?:\\|$)/i.test(home))home='D:\\Codes\\RPA';
  }
  home=assertAllowedPath(home);
  const data=assertAllowedPath(selected||env.RPA_DATA_DIR||path.join(home,'data'));
  const runtime=path.join(data,'runtime');
  const cache = selected ? path.join(runtime, 'cache') : path.join(home, '.cache');
  return {home,data,browser:path.join(data,'browser'),temp:path.join(runtime,'temp'),appData:path.join(runtime,'appdata'),localAppData:path.join(runtime,'localappdata'),logs:path.join(runtime,'logs'),crashDumps:path.join(runtime,'crashes'),downloads:path.join(data,'downloads'),cache};
}

export function storageEnvironment(paths,base=process.env) {
  return {...base,RPA_HOME:paths.home,RPA_DATA_DIR:paths.data,TEMP:paths.temp,TMP:paths.temp,TMPDIR:paths.temp,
    APPDATA:paths.appData,LOCALAPPDATA:paths.localAppData,ELECTRON_CACHE:path.join(paths.cache,'electron'),
    ELECTRON_BUILDER_CACHE:path.join(paths.cache,'electron-builder'),npm_config_cache:path.join(paths.cache,'npm'),
    ELECTRON_LOG_FILE:path.join(paths.logs,'chromium.log')};
}

export function prepareStorage(paths) {
  for(const value of Object.values(paths))ensureAllowedDirectory(value);
  return paths;
}
