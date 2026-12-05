import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {ensureAllowedDirectory} from './storage.mjs';

const maxBytes=64*1024*1024;
const mimeTypes=new Map(Object.entries({
  'application/pdf':'pdf','text/csv':'csv','text/plain':'txt','application/json':'json',
  'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif',
  'audio/mpeg':'mp3','video/mp4':'mp4','video/webm':'webm','audio/webm':'webm',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':'pptx'
}));

const safePart=value=>String(value||'附件').replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,'_').trim().replace(/[. ]+$/g,'').slice(0,80);
export function checkedExtension(mime,filename){
  const type=String(mime).toLowerCase().split(';')[0];
  const ext=mimeTypes.get(type);
  if(!ext)throw Error('此文件类型不在支持的文档、图片或媒体格式中。');
  const suffix=path.extname(filename).toLowerCase();
  if(suffix && [ext==='jpg'?'.jpeg':'.'+ext,'.'+ext].indexOf(suffix)<0)throw Error('服务器文件名与返回的内容类型不一致。');
  return ext;
}

async function verifyFile(file,ext){
  const size=(await fs.stat(file)).size;
  if(!size || size>maxBytes)throw Error('附件为空或超过 64 MB。');
  const fd=await fs.open(file,'r'),buf=Buffer.alloc(Math.min(size,512));try{await fd.read(buf,0,buf.length,0);}finally{await fd.close();}
  const ascii=buf.toString('latin1');
  const signatures={pdf:ascii.startsWith('%PDF-'),png:buf.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),jpg:buf[0]===0xff&&buf[1]===0xd8,gif:/^GIF8[79]a/.test(ascii),webp:ascii.startsWith('RIFF')&&ascii.slice(8,12)==='WEBP',docx:ascii.startsWith('PK\x03\x04'),pptx:ascii.startsWith('PK\x03\x04'),xlsx:ascii.startsWith('PK\x03\x04')};
  if(signatures[ext]===false||ascii.startsWith('MZ')||/^\s*(?:<!doctype html|<html\b)/i.test(ascii))throw Error('附件内容与预期格式不符。');
  if(ext==='mp4'&&ascii.slice(4,8)!=='ftyp'||ext==='mp3'&&!ascii.startsWith('ID3')&&!(buf[0]===0xff&&(buf[1]&0xe0)===0xe0)||ext==='webm'&&buf.subarray(0,4).toString('hex')!=='1a45dfa3')throw Error('媒体文件头与扩展名不一致。');
  if(['txt','json','csv'].includes(ext)&&buf.includes(0)&&!(buf[0]===0xff&&buf[1]===0xfe||buf[0]===0xfe&&buf[1]===0xff))throw Error('文本附件含有二进制数据。');
  if(ext==='json'){const data=await fs.readFile(file,'utf8');JSON.parse(data.replace(/^\uFEFF/,''));}
  const office={docx:'word/document.xml',xlsx:'xl/workbook.xml',pptx:'ppt/presentation.xml'}[ext];
  if(office){const data=await fs.readFile(file);if(!data.includes(Buffer.from('[Content_Types].xml'))||!data.includes(Buffer.from(office))||data.includes(Buffer.from('vbaProject.bin')))throw Error('附件不符合所选文档格式。');}
  return size;
}

// All other browser-initiated downloads are denied, including downloads from a verification page.
export class WebDownloads {
  constructor(ses,validate){this.pending=null;this.validate=validate;this.listener=(event,item,wc)=>this.receive(event,item,wc);this.ses=ses;ses.on('will-download',this.listener);}
  async cleanup(directory){
    ensureAllowedDirectory(directory);
    for(const file of await fs.readdir(directory,{withFileTypes:true})){
      if(file.isFile()&&/^\.luz-web-[a-f\d-]{36}\.part$/i.test(file.name))await fs.rm(path.join(directory,file.name),{force:true});
    }
  }
  async get(wc,url,directory){
    if(this.pending)throw Error('上一份附件正在下载。');
    ensureAllowedDirectory(directory);
    const key=randomUUID(),temp=path.join(directory,'.luz-web-'+key+'.part');
    const op={wc,url,directory,temp,key,item:null};
    const promise=new Promise((resolve,reject)=>{op.resolve=resolve;op.reject=reject;});
    this.pending=op;
    op.timer=setTimeout(()=>this.fail(op,'附件下载超时。'),90000);
    try{wc.downloadURL(url);}catch(error){this.fail(op,error.message);}
    return promise;
  }
  clear(op){clearTimeout(op.timer);if(this.pending===op)this.pending=null;}
  fail(op,message){
    if(this.pending!==op)return;
    this.clear(op);
    try{op.item?.cancel();}catch{}
    fs.rm(op.temp,{force:true}).catch(()=>{});
    op.reject(Error(message));
  }
  receive(event,item,wc){
    const op=this.pending,chain=item.getURLChain();
    if(!op||op.item||wc?.id!==op.wc.id||chain[0]!==op.url){event.preventDefault();return;}
    let ext;
    try{
      ext=checkedExtension(item.getMimeType(),item.getFilename());
      if(item.getTotalBytes()>maxBytes)throw Error('单个附件最多 64 MB。');
    }catch(error){event.preventDefault();this.fail(op,error.message);return;}
    op.item=item;item.setSavePath(op.temp);
    item.on('updated',()=>{if(item.getReceivedBytes()>maxBytes)this.fail(op,'附件超过 64 MB，已停止下载。');});
    const name=op.key.slice(0,12)+'-'+safePart(path.parse(item.getFilename()).name)+'.'+ext;
    item.once('done',async(_event,state)=>{
      if(this.pending!==op){await fs.rm(op.temp,{force:true}).catch(()=>{});return;}
      try{
        if(state!=='completed')throw Error('附件下载'+(state==='cancelled'?'已取消':'中断')+'。');
        for(const location of chain)await this.validate(location);
        const size=await verifyFile(op.temp,ext),file=path.join(op.directory,name);
        if(this.pending!==op)throw Error('下载已停止。');
        await fs.rename(op.temp,file);this.clear(op);op.resolve({name,path:file,size});
      }catch(error){this.fail(op,error.message);}
    });
  }
  close(){if(this.pending)this.fail(this.pending,'应用已关闭。');this.ses.removeListener('will-download',this.listener);}
}
