import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {CreatorMedia} from './creator-media.mjs';
import {ensure} from './policy.mjs';
import {normalizeCopy} from './creator-content.mjs';
import {assertPlatformAvailable,platformAccess} from './platform-pause.mjs';

class LibraryImages extends CreatorMedia {
  directory(){return path.join(this.store.dir,'library-images');}
}
export const resourceTools=[
  ['resource_save','保存回复知识或运营文案',{resourceId:'string?',kind:'string',title:'string',body:'string',tags:'string?',images:'string?',scope:'string?',enabled:'boolean?'}],
  ['resource_remove','移出资源库',{resourceId:'string'}],
  ['resource_plan','将资源文案和图片存为账号草稿或安排发布',{resourceId:'string',profileId:'string',requestId:'string',at:'string?'}]
];
const tokens=text=>{
  const parts=String(text||'').toLowerCase().match(/[a-z0-9]{2,}|[\p{Script=Han}]+/gu)||[];
  return new Set(parts.flatMap(w=>/^\p{Script=Han}/u.test(w)&&w.length>1?Array.from({length:w.length-1},(_,i)=>w.slice(i,i+2)):[w]));
};
export function replyKnowledge(items,profileId,input){
  const query=tokens([input.post,input.comment,input.parent].filter(Boolean).join(' '));
  return (items||[]).filter(r=>r.kind==='knowledge'&&r.enabled&&(!r.scope||r.scope===profileId))
    .map(r=>({r,score:[...tokens(r.title+' '+r.tags+' '+r.body)].filter(t=>query.has(t)).length}))
    .filter(({r,score})=>score>0||!r.tags)
    .sort((a,b)=>b.score-a.score||b.r.updatedAt.localeCompare(a.r.updatedAt))
    .slice(0,5).map(({r})=>r.title+'\n'+r.body.slice(0,1800)).join('\n\n');
}
export class ResourceLibrary{
  constructor(service){this.service=service;this.store=service.store;this.images=new LibraryImages(this.store);}
  get rows(){return this.store.data.resources??=[];}
  async save(){await this.store.save();this.service.changed();}
  row(id){const r=this.rows.find(x=>x.id===id);ensure(r,'resource_missing','资源不存在。');return r;}
  async image(buffer,name){
    const img=await this.images.import(null,buffer,name);
    const existing=this.rows.find(r=>r.kind==='image'&&r.file.id===img.id);if(existing)return existing;
    const item={id:randomUUID(),kind:'image',title:img.name,file:img,updatedAt:new Date().toISOString()};
    this.rows.unshift(item);await this.save();return item;
  }
  async execute(name,a){
    if(name==='resource_remove'){
      this.row(a.resourceId);this.store.data.resources=this.rows.filter(r=>r.id!==a.resourceId);
      for(const r of this.rows)if(r.images)r.images=r.images.filter(id=>id!==a.resourceId);
      await this.save();return {removed:true};
    }
    if(name==='resource_plan')return this.plan(a);
    ensure(['knowledge','copy'].includes(a.kind)&&a.title.trim()&&a.title.length<=120&&a.body.trim()&&a.body.length<=12000,'resource_input','请填写标题和正文，正文最多 12000 字。');
    if(a.scope)this.service.profile(a.scope);
    const ids=JSON.parse(a.images||'[]');
    ensure(Array.isArray(ids)&&ids.length<=9&&new Set(ids).size===ids.length&&ids.every(id=>this.row(id).kind==='image'),'resource_image','最多选择九张资源库图片。');
    const r=a.resourceId?this.row(a.resourceId):{id:randomUUID()};
    ensure(!r.kind||r.kind===a.kind,'resource_kind','资源类型无法更改。');
    Object.assign(r,{kind:a.kind,title:a.title.trim(),body:a.body.trim(),scope:a.scope||'',images:ids,tags:String(a.tags||'').slice(0,280),enabled:a.enabled!==false,updatedAt:new Date().toISOString()});
    if(!a.resourceId)this.rows.unshift(r);await this.save();return r;
  }
  async plan(a){
    const r=this.row(a.resourceId),creator=this.service.creator,p=creator.profile(a.profileId);
    ensure(r.kind==='copy'&&(!r.scope||r.scope===p.id)&&/^[a-zA-Z0-9_-]{1,100}$/.test(a.requestId),'resource_plan','请选择当前账号的运营文案。');
    const previous=creator.data.drafts.find(d=>d.profileId===p.id&&d.requestId===a.requestId);
    if(previous){ensure(previous.resourceId===r.id&&previous.plannedAt===(a.at||''),'resource_plan','排期请求已绑定其他内容。');return previous;}
    const copy=normalizeCopy(r);ensure(r.images?.length,'creator_image','请选择至少一张配图。');
    const validateTime=()=>ensure(!a.at||Date.parse(a.at)>Date.now(),'creator_schedule','请选择未来的发布时间。');
    validateTime();
    if(a.at)assertPlatformAvailable(this.service.store.data,p,'write');
    const owner=platformAccess(this.service.store.data,p.platform).writeAllowed?await creator.bound(p):creator.data.accounts[p.id];
    const media=[];
    for(const id of r.images){const img=this.row(id),f=await this.images.file(null,img.file.id);media.push(await creator.media.import(p,await fs.readFile(f.file),img.title));}
    validateTime();if(a.at)assertPlatformAvailable(this.service.store.data,p,'write');
    const draft={id:randomUUID(),profileId:p.id,ownerKey:owner?.key||null,requestId:a.requestId,resourceId:r.id,plannedAt:a.at||'',...copy,topic:r.title,media,
      generatedCover:false,createdAt:new Date().toISOString(),scheduleAt:a.at?new Date(a.at).toISOString():null,status:a.at?'scheduled':'draft'};
    creator.data.drafts.unshift(draft);await this.save();return draft;
  }
}
