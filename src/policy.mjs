import {createHash,randomUUID} from 'node:crypto';
import {publicPostId} from './post-identity.mjs';
export class RpaError extends Error {constructor(code,message){super(message);this.code=code;}}
export function ensure(value,code,message){if(!value)throw new RpaError(code,message);}
export function allowedURL(value,platform,{testOrigin,homeUrl}={}){
 let u;try{u=new URL(value);}catch{throw new RpaError('invalid_url','请输入完整的网址。');}
 ensure(!u.username&&!u.password,'invalid_url','网址不能包含账号凭据。');
 if(testOrigin&&u.origin===testOrigin)return u;
 if(platform==='web'){
  const home=publicWebsite(homeUrl);ensure(u.origin===home.origin,'invalid_url','普通网站账号仅允许打开创建时指定的站点。');return publicWebsite(value);
 }
 const root={xhs:'xiaohongshu.com',douyin:'douyin.com'}[platform];
 ensure(root&&u.protocol==='https:'&&(u.hostname===root||u.hostname.endsWith('.'+root))&&(!u.port||u.port==='443'),'invalid_url','只允许当前平台的 HTTPS 网页。');
 return u;
}
export function publicWebsite(value){
 let u;try{u=new URL(value);}catch{throw new RpaError('invalid_url','请填写完整的 HTTPS 网站首页。');}
 ensure(u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/i.test(u.hostname)&&!/(?:^|\.)(localhost|local|internal|invalid|test)$/i.test(u.hostname),'invalid_url','普通网站需要公开 HTTPS 域名，不支持本机地址或文件链接。');return u;
}
export function partitionFor(p){ensure(/^[a-zA-Z0-9_-]{1,80}$/.test(p.id),'invalid_profile','账号标识无效');return `${p.temporary?'':'persist:'}luz-rpa-${p.id}`;}
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const commentFingerprint=c=>digest([c.id,c.author_id,c.author,c.text,c.parent_id]);
export function commentKey(platform,url,id){return digest([platform,publicPostId(platform,url)||url,id]);}
export const id=()=>randomUUID();
export function verifyReply(draft,rows){
 const found=rows.find(r=>r.id&&!r.id.startsWith('dom:')&&!draft.beforeIds.includes(r.id)&&String(r.parent_id)===String(draft.commentId)&&draft.accountId&&String(r.author_id)===String(draft.accountId)&&r.text.trim()===draft.text.trim());
 return found?{status:'confirmed',replyId:found.id}:{status:'unknown',reason:'尚未同时核实新回复、父评论及发送账号。请在内置浏览器检查，勿重复发送。'};
}
export const platformHome=p=>p==='xhs'?'https://www.xiaohongshu.com/explore':'https://www.douyin.com/';
export function isXhsAiSearchURL(value){
 try{const url=new URL(value);return url.origin==='https://www.xiaohongshu.com'&&/^\/search_result_ai\/?$/u.test(url.pathname);}catch{return false;}
}
export function searchURL(p,q){ensure(typeof q==='string'&&q.trim().length>0&&q.length<=100,'invalid_query','搜索词长度应为 1–100 个字符。');return p==='xhs'?`https://www.xiaohongshu.com/search_result/?keyword=${encodeURIComponent(q.trim())}&source=web_explore_feed`:`https://www.douyin.com/search/${encodeURIComponent(q.trim())}?type=general`;}
