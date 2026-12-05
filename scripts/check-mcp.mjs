import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';
const client=new Client({name:'rpa-smoke-test',version:'0.1.0'});
try{await client.connect(new StdioClientTransport({command:process.execPath,args:[path.resolve('src/mcp.mjs')],env:process.env}));const listed=await client.listTools();const result=await client.callTool({name:'app_state',arguments:{}});if(result.isError)throw Error(result.content[0].text);const state=JSON.parse(result.content[0].text);console.log(JSON.stringify({mcpConnected:true,tools:listed.tools.length,version:state.version,profiles:state.profiles.length,aiConfigured:state.ai.configured}));}finally{await client.close();}
