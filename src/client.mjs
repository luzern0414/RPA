import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {storagePaths} from './storage.mjs';
export async function connection(){const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');const file=path.join(storagePaths({root}).data,'connection.json');try{const c=JSON.parse(await fs.readFile(file,'utf8'));if(new URL(c.url).hostname!=='127.0.0.1')throw Error('非本机服务');return c;}catch(e){if(e.code!=='ENOENT')throw e;}throw Error('请先启动 Luz 采集工作台。');}
export async function callTool(name,args={}){const c=await connection();const res=await fetch(c.url+'/api/tool',{method:'POST',headers:{Authorization:`Bearer ${c.token}`,'Content-Type':'application/json'},body:JSON.stringify({name,arguments:args}),signal:AbortSignal.timeout(1260000)});const value=await res.json();if(!value.ok)throw Object.assign(new Error(value.error?.message||value.message||value.error),{code:typeof value.error==='string'?value.error:value.error?.code});return value.result;}
