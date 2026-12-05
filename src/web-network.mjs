import ipaddr from 'ipaddr.js';
import robotsParser from 'robots-parser';
import {publicWebsite} from './policy.mjs';

export function webUrl(raw,testOrigin){
  let url;try{url=new URL(raw);}catch{throw Error('请输入完整的网址，例如 https://example.com/。');}
  if(url.href.length>4096 || url.username || url.password)throw Error('网址过长或包含账号凭据。');
  if(!testOrigin || url.origin!==testOrigin) publicWebsite(url.href);
  url.hash='';
  return url.href;
}

export function isPublicAddress(value){
  try{return ipaddr.process(value).range()==='unicast';}catch{return false;}
}

export async function boundedText(response,limit){
  if(!response.body)return '';
  const reader=response.body.getReader(),bytes=[];
  let size=0;
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      const remaining=limit-size;
      bytes.push(value.subarray(0,remaining));size+=Math.min(remaining,value.length);
      if(size===limit){await reader.cancel();break;}
    }
  }finally{reader.releaseLock();}
  return Buffer.concat(bytes,size).toString('utf8');
}

export class WebNetwork {
  constructor(ses,testOrigin){
    this.ses=ses;this.testOrigin=testOrigin;this.resolving=new Map();this.robots=new Map();
  }
  async allow(raw){
    const url=new URL(webUrl(raw,this.testOrigin));
    if(this.testOrigin && url.origin===this.testOrigin)return url.href;
    const host=url.hostname,existing=this.resolving.get(host);
    if(existing && existing.until>Date.now())return existing.check.then(()=>url.href);
    let timer;
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('域名解析超时。')),10000);});
    const check=Promise.race([this.ses.resolveHost(host),timeout]).finally(()=>clearTimeout(timer)).then(({endpoints})=>{
      if(!endpoints?.length || endpoints.some(e=>!isPublicAddress(e.address)))throw Error('此域名未解析到公网地址。');
    });
    this.resolving.set(host,{until:Date.now()+15000,check});
    try{await check;}catch(error){this.resolving.delete(host);throw error;}
    if(this.resolving.size>500)this.resolving.delete(this.resolving.keys().next().value);
    return url.href;
  }
  async loadRules(origin){
    let url=origin+'/robots.txt';
    const signal=AbortSignal.timeout(12000);
    for(let hop=0;hop<=5;hop++){
      url=await this.allow(url);
      const response=await this.ses.fetch(url,{redirect:'manual',credentials:'omit',signal});
      if(response.status>=300 && response.status<400 && response.headers.has('location')){
        url=new URL(response.headers.get('location'),url).href;
        await response.body?.cancel();continue;
      }
      if(response.status===404||response.status===410){await response.body?.cancel();return null;}
      if(!response.ok){await response.body?.cancel();throw Error('网站爬取规则返回 HTTP '+response.status+'。');}
      const text=await boundedText(response,512000);
      return robotsParser(origin+'/robots.txt',text);
    }
    throw Error('网站爬取规则重定向过多。');
  }
  async allowedPath(raw){
    const url=new URL(await this.allow(raw)),origin=url.origin;
    let record=this.robots.get(origin);
    if(!record || record.until<=Date.now()){
      record={until:Date.now()+300000,value:this.loadRules(origin)};
      this.robots.set(origin,record);
      if(this.robots.size>120)this.robots.delete(this.robots.keys().next().value);
    }
    let rules;
    try{rules=await record.value;}catch(error){this.robots.delete(origin);throw Error('无法核实该站点的 robots.txt。'+error.message);}
    if(rules?.isAllowed(url.href,'LuzCrawl')===false)throw Error('网站 robots.txt 禁止采集此路径。');
    const delay=Number(rules?.getCrawlDelay('LuzCrawl'))||0;
    return Math.max(0,delay*1000);
  }
}
