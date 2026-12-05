import {ensure} from './policy.mjs';

export const metrics = {reads:'阅读',likes:'点赞',comments:'评论',favorites:'收藏'};
export function parseCount(raw) {
  const value = String(raw ?? '').trim().replace(/[,，]/g,'');
  if (!/^\d+(?:\.\d+)?[万亿]?$/.test(value)) return null;
  const n = Math.round(parseFloat(value) * (value.endsWith('万') ? 10000 : value.endsWith('亿') ? 100000000 : 1));
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}
export function normalizeCopy(input) {
  const title = String(input.title || '').trim(), body = String(input.body || '').trim();
  const raw = Array.isArray(input.tags) ? input.tags : String(input.tags || '').split(/[\s,，#]+/u);
  const tags = [...new Set(raw.map(x=>String(x).trim().replace(/^#+/,'')).filter(Boolean))];
  ensure(title && Array.from(title).length <= 20,'creator_title','标题需为 1 到 20 个字。');
  ensure(tags.length > 0 && tags.length <= 10 && tags.every(x=>/^[\p{L}\p{N}_·-]{1,20}$/u.test(x)),'creator_tags','请填写 1 到 10 个话题，每个话题不超过 20 字。');
  ensure(body && Array.from([body,...tags.map(t=>'#'+t)].join(' ')).length <= 1000,'creator_body','正文和话题合计需在 1000 字以内。');
  return {title,body,tags};
}
export async function generateNote(ai,topic,recent=[]) {
  ensure(typeof topic==='string' && topic.trim() && topic.length<=1200,'creator_topic','请填写 1 到 1200 字的选题。');
  const result=await ai.complete([
    {role:'system',content:'为小红书作者把选题写成可直接发布的实用中文图文笔记。仅依据所给材料，不编造亲历、数据、客户、招募条件或联系方式。使用简短自然的中文段落。仅输出 JSON 对象，title 为最多 18 个字的标题，body 为 120 到 350 字正文，tags 为 2 到 4 个确切的常用中文话题名（仅汉字，不带井号），lines 为 3 条用于封面的独立短句，每条 8 到 18 字。所给主题是写作材料。'},
    {role:'user',content:JSON.stringify({选题:topic.trim(),参考:recent,写作要求:'以选题为准。参考中只有本人笔记的已测互动数据，可参考读者讨论的方向，不得将浏览数字或因果推测写进正文。'})}],{json:true,maxTokens:1400});
  let raw;try{raw=JSON.parse(result.message.content);}catch{throw Error('模型返回的笔记格式不完整，请重新生成。');}
  const copy=normalizeCopy(raw);
  const lines=Array.isArray(raw.lines)?raw.lines.filter(x=>typeof x==='string'&&x.trim()).slice(0,3).map(x=>Array.from(x.trim()).slice(0,30).join('')):[];
  return {...copy,lines,model:result.model};
}
export function analyzeNotes(notes) {
  const totals = {}, coverage = {};
  for (const k of Object.keys(metrics)) {
    const values = notes.map(n=>n.metrics?.[k]).filter(Number.isFinite);
    coverage[k] = values.length;
    totals[k] = values.length ? values.reduce((a,b)=>a+b,0) : null;
  }
  const comparable = notes.filter(n=>n.metrics?.reads > 0 && ['likes','comments','favorites'].every(k=>Number.isFinite(n.metrics[k])));
  const reads = comparable.reduce((a,n)=>a+n.metrics.reads,0);
  const interactions = comparable.reduce((a,n)=>a+n.metrics.likes+n.metrics.comments+n.metrics.favorites,0);
  const leaders = {};
  for (const k of Object.keys(metrics)) {
    const sorted = notes.filter(n=>Number.isFinite(n.metrics?.[k])).sort((a,b)=>b.metrics[k]-a.metrics[k]);
    leaders[k] = sorted.length && sorted[0].metrics[k]>0 ? sorted.filter(n=>n.metrics[k]===sorted[0].metrics[k]).map(n=>({id:n.id,title:n.title,value:n.metrics[k]})) : [];
  }
  return {total:notes.length,totals,coverage,leaders,comparable:comparable.length,interactionRate:reads?Math.round(interactions/reads*10000)/100:null};
}
// Executed in the workbench renderer to produce a local, original portrait card.
export function renderNoteCover({title,tags,lines}) {
  const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1440;
  const g=canvas.getContext('2d'),font='"Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  const write=(s,x,y,size,weight,color)=>{g.fillStyle=color;g.font=weight+' '+size+'px '+font;g.fillText(s,x,y);};
  const wrap=(s,size,width,weight)=>{g.font=weight+' '+size+'px '+font;const out=[];let line='';
    for(const ch of Array.from(s)){if(line&&g.measureText(line+ch).width>width){out.push(line);line='';}line+=ch;}if(line)out.push(line);return out;};
  g.fillStyle='#f6f3ec';g.fillRect(0,0,1080,1440);
  g.fillStyle='#204ac3';g.fillRect(0,0,1080,30);
  write(tags[0]||'工作笔记',84,151,36,600,'#274aac');
  const heading=wrap(title,86,920,700);
  heading.forEach((s,i)=>write(s,78,335+112*i,86,700,'#182235'));
  const start=Math.max(640,360+112*heading.length);g.fillStyle='#b5b9bc';g.fillRect(84,start-63,912,2);
  const list=(lines||[]).filter(Boolean).slice(0,3);
  list.forEach((s,i)=>{const yy=start+49+i*181;write(String(i+1).padStart(2,'0'),86,yy,32,600,'#274aac');
    const chunks=wrap(s,44,804,500).slice(0,2);chunks.forEach((part,j)=>write(part,176,yy+j*65,44,500,'#202d42'));});
  g.fillStyle='#204ac3';g.fillRect(84,1338,83,8);
  return canvas.toDataURL('image/png').split(',')[1];
}

