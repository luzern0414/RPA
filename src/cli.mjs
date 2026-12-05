import fs from 'node:fs/promises';
import {callTool,connection} from './client.mjs';
import {toolDefinitions} from './service.mjs';
try{const [command,name,...rest]=process.argv.slice(2);if(command==='tools')console.log(JSON.stringify(toolDefinitions,null,2));else if(command==='call'){const input=rest[0]==='--file'?await fs.readFile(rest[1],'utf8'):(rest.join(' ')||'{}');console.log(JSON.stringify(await callTool(name,JSON.parse(input)),null,2));}else if(command==='ui-link'){console.log((await connection()).uiUrl);}else console.log('node src/cli.mjs tools\nnode src/cli.mjs call <tool_name> --file arguments.json\nnode src/cli.mjs call app_state\nnode src/cli.mjs ui-link');}catch(e){console.error(JSON.stringify({error:e.code||'error',message:e.message}));process.exitCode=1;}
