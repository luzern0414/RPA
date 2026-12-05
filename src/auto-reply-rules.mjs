import RiveScript from '../vendor/rivescript/index.cjs';
import {ensure,id,digest} from './policy.mjs';
import {postIdentity} from './collection.mjs';

const instances=new WeakMap();
const normalized=text=>text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ');
const empty=()=>({matched:false,reply:''});
// Fixed-width literals keep character boundaries and RiveScript syntax distinct.
// One encoded word also keeps a long message below the engine's word-substitution cap.
const tokens=text=>Array.from(normalized(text),char=>'u'+char.codePointAt(0).toString(16).padStart(6,'0')).join('');
export function declinesReplies(text){
 return typeof text==='string'&&/(?:不要|别|不用|不必|无需|请勿|勿|停止|谢绝|不接受)(?:再|给我|继续|向我|主动|任何|发|发送|你的|回我|来|的|\s){0,7}(?:回复|回覆|回信|发信|发消息|联系|联络|私信|打扰|骚扰|推销)|(?:勿扰|退订|拒收)|请别再回|不要再回我|\b(?:unsubscribe|stop messaging me|do not contact me)\b|^\s*stop[.!\s]*$/iu.test(text.normalize('NFKC'));
}
export function verifiedOwnPost(data,p,post){
 const account=data.creator?.accounts?.[p.id],owner=p.publicId||p.replyOwnerId;
 if(!owner||!account||![account.key,account.publicId].includes(owner)||post.platform!==p.platform||post.authorId&&post.authorId!==owner)return false;
 return (account.notes||[]).some(note=>{
  const canonical=note.url&&postIdentity(p.platform,note.url);
  return note.listed!==false&&(!note.authorId||note.authorId===owner)&&(canonical?canonical===post.id:p.platform+':'+note.id===post.id);
 });
}
export const autoReplyTools=[
 ['auto_reply_rule_save','保存账号的关键词回复',{profileId:'string',keyword:'string',text:'string',enabled:'boolean?',ruleId:'string?'}],
 ['auto_reply_rule_remove','删除账号的关键词回复',{profileId:'string',ruleId:'string'}],
 ['auto_reply_preview','本地预览关键词回复',{profileId:'string',text:'string'}]
];
export class AutoReplyRules{
 constructor(store){this.store=store;this.engines=new Map();this.tail=Promise.resolve();}
 list(){return this.store.data.autoReplyRules||[];}
 hasEnabled(p){return !!p&&this.list().some(row=>row.profileId===p.id&&row.enabled);}
 version(profileId){
  const rows=this.list().filter(r=>r.profileId===profileId&&r.enabled);
  return rows.length?digest(rows.map(r=>[r.id,r.keyword,r.text])):'none';
 }
 current(profileId,ruleId,text,keyword,version){
  if(this.version(profileId)!==(version||'none'))return false;
  return !ruleId||this.list().some(r=>r.id===ruleId&&r.profileId===profileId&&r.enabled&&r.text===text&&r.keyword===keyword);
 }
 edit(change){
  const run=this.tail.then(async()=>{
   const previous=this.list(),{rows,result}=change(previous);
   this.store.data.autoReplyRules=rows;
   try{await this.store.save();}catch(error){this.store.data.autoReplyRules=previous;throw error;}
   this.engines.delete(result.profileId);
   return result;
  });
  this.tail=run.catch(()=>{});return run;
 }
 save(p,{ruleId,keyword,text,enabled}){
  return this.edit(rows=>{
   ensure(!p.archived&&!p.temporary&&['douyin','xhs'].includes(p.platform),'auto_reply_account','请选择有效的平台账号。');
   ensure(typeof keyword==='string'&&keyword.trim()&&Array.from(keyword).length<=64&&!/[\u0000-\u001f\u007f]/u.test(keyword)&&typeof text==='string'&&text.trim()&&text.length<=70,'auto_reply_rule_invalid','关键词限 1–64 个字符，回复限 1–70 字。');
   ensure(enabled===undefined||typeof enabled==='boolean','auto_reply_rule_invalid','请选择规则的启用状态。');
   const old=ruleId?rows.find(r=>r.id===ruleId&&r.profileId===p.id):null;
   ensure(!ruleId||old,'auto_reply_rule_missing','找不到此账号的这条回复规则。');
   const own=rows.filter(r=>r.profileId===p.id);
   ensure(old||own.length<100,'auto_reply_rules_full','每个账号最多保存 100 条规则。');
   ensure(!own.some(r=>r!==old&&normalized(r.keyword)===normalized(keyword)),'auto_reply_keyword_duplicate','该账号已存在相同关键词。');
   const result={id:old?.id||id(),profileId:p.id,keyword:keyword.trim(),text,enabled:enabled??old?.enabled??false};
   return {rows:old?rows.map(r=>r===old?result:r):[...rows,result],result};
  });
 }
 remove(p,ruleId){return this.edit(rows=>{
  const result=rows.find(r=>r.id===ruleId&&r.profileId===p.id);ensure(result,'auto_reply_rule_missing','找不到此账号的这条回复规则。');
  return {rows:rows.filter(r=>r!==result),result};
 });}
 async match(p,text){
  if(!p||typeof text!=='string'||!text.trim()||text.length>10000||declinesReplies(text))return null;
  await this.tail;
  const rows=this.list().filter(row=>row.profileId===p.id&&row.enabled);
  if(!rows.length)return null;
  let bundle=this.engines.get(p.id);
  if(!bundle){
   const engine=new RiveScript({utf8:true});engine.setHandler('javascript',null);
   // Longest keyword wins. For equal lengths, the first saved rule wins.
   const sorted=rows.toSorted((a,b)=>Array.from(normalized(b.keyword)).length-Array.from(normalized(a.keyword)).length);
   const source=sorted.map((row,i)=>'+ *'+tokens(row.keyword)+'* {weight='+(sorted.length-i)+'}\n- rule'+i).join('\n');
   engine.stream(source);engine.sortReplies();bundle={engine,sorted,version:this.version(p.id)};this.engines.set(p.id,bundle);
  }
  const request=id();
  try{
   const result=await bundle.engine.reply(request,'begin'+tokens(text)+'end');
   const index=/^rule(\d+)$/u.exec(result);
   ensure(bundle.version===this.version(p.id),'auto_reply_rule_changed','关键词规则已更新，请重新匹配。');
   return index?{...bundle.sorted[Number(index[1])],ruleVersion:bundle.version}:null;
  }finally{await bundle.engine.clearUservars(request);}
 }
 async preview(p,text){const row=await this.match(p,text);return row?{matched:true,reply:row.text,keyword:row.keyword}:empty();}
}
export function rulesFor(store){if(!instances.has(store))instances.set(store,new AutoReplyRules(store));return instances.get(store);}
