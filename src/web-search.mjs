import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const endpoint='https://mcp.exa.ai/mcp';
export function exaCandidates(result){
  if(result.isError)throw Error('Exa 搜索服务未完成查询，请稍后重试。');
  const entries=result.structuredContent?.results;
  if(Array.isArray(entries))return entries.map(({url,title})=>({url,title})).filter(e=>typeof e.url==='string');
  const links=[];
  for(const block of result.content||[]){
    if(block.type!=='text')continue;
    for(const match of block.text.matchAll(/^Title:[ \t]*([^\r\n]*)\r?\nURL:[ \t]*(https?:\/\/\S+)[ \t]*\r?$/gm))links.push({title:match[1].trim(),url:match[2]});
  }
  return links;
}

export async function searchExa(network,query,limit,signal){
  await network.allow(endpoint);
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(30000)]);
  const transport=new StreamableHTTPClientTransport(new URL(endpoint),{
    fetch:async(input,init={})=>{
      const url=new URL(input instanceof Request?input.url:input);
      if(url.href!==endpoint)throw Error('搜索服务试图转向其他地址。');
      const abort=init.signal?AbortSignal.any([deadline,init.signal]):deadline;
      const result=await network.ses.fetch(url.href,{...init,credentials:'omit',redirect:'error',signal:abort});
      if(!result.body)return result;
      let bytes=0;
      const body=result.body.pipeThrough(new TransformStream({transform(chunk,controller){
        bytes+=chunk.length;if(bytes>3*1024*1024)throw Error('搜索服务返回内容过大。');controller.enqueue(chunk);
      }}));
      return new Response(body,{status:result.status,statusText:result.statusText,headers:result.headers});
    }
  });
  const client=new Client({name:'luz-web-workbench',version:'0.4.0'});
  try{
    await client.connect(transport);
    const result=await client.callTool({name:'web_search_exa',arguments:{query,numResults:Math.min(30,limit*2+2),objective:'查找与查询直接相关的公开原始网页，返回标题和网址。'}},undefined,{signal:deadline,timeout:30000});
    return exaCandidates(result);
  }finally{await client.close();}
}
