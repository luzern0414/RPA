import fs from 'node:fs/promises';
import path from 'node:path';
import writeExcelFile from 'write-excel-file/node';
import {unzipSync,zipSync,strFromU8,strToU8} from 'fflate';
import {ensure,id} from './policy.mjs';
import {categoryOptions} from './acquisition-categories.mjs';
import {manualStatuses} from './customer-ledger.mjs';
import {commentTimestamp} from './comment-time.mjs';
import {orderRecords,intentSentence} from '../ui/shared/record-order.mjs';

const platformName=p=>p==='xhs'?'小红书':'抖音';
const deliveryName=s=>({prepared:'待发送',sending:'发送中',unknown:'待核实',confirmed:'已核实',failed:'失败',stale:'已失效'})[s] || '未发送';
const eventName=e=>e.identityChanged?'历史身份待核对':({note:'跟进备注',status:'状态变更',reply:'回复记录',legacy:'历史记录'})[e.type] || '跟进记录';
const numberFor=c=>c.publicAccount || '未获取';
const accountType=c=>c.platform==='xhs'?'小红书号':'抖音号';
const contains=(values,query)=>values.join(' ').toLowerCase().includes(query);

function scopeFor(acquisition,{campaignId,category,intent,status,query='',platform}={}){
 const campaign=campaignId?acquisition.campaign(campaignId):null;
 ensure(!category || category==='待分类' || categoryOptions.leads.includes(category),'invalid_category','请选择有效的客户类别。');
 ensure(!intent || ['明确需求','需要了解'].includes(intent),'invalid_intent','请选择有效的需求判断。');
 ensure(!status || [...manualStatuses,'已回复'].includes(status),'invalid_status','请选择有效的跟进状态。');
 ensure(!platform || ['xhs','douyin'].includes(platform),'invalid_platform','请选择小红书或抖音。');
 ensure(query.length<=500,'invalid_query','客户检索词最多 500 字。');
 const view=acquisition.publicState(), search=query.trim().toLowerCase();
 const byLead=new Map(view.customers.flatMap(c=>c.leadIds.map(id=>[id,c]))), groups=new Map();
 for(const lead of view.leads){
  if(campaignId && !lead.campaignIds?.includes(campaignId))continue;
  const customer=byLead.get(lead.id);
  if(!customer || platform && customer.platform!==platform || status && customer.status!==status)continue;
  if(!groups.has(customer.id))groups.set(customer.id,{customer,records:[],matches:[]});
  const group=groups.get(customer.id);group.records.push(lead);
  if((!category || (lead.customerCategory||'待分类')===category) && (!intent || lead.intent===intent) &&
    (!search || contains([customer.author,customer.publicAccount,customer.authorId,customer.xhsUserId,customer.xhsNumber,customer.douyinNumber,customer.ipLocation],search) ||
     contains([lead.author,lead.comment,lead.need],search)))group.matches.push(lead);
 }
 const selected=[...groups.values()].filter(g=>g.matches.length).map(g=>{
  const ids=new Set(g.records.map(l=>l.id));
  return {...g,history:g.customer.followups.filter(e=>e.retiredSource ?
    !campaignId || (e.sourceCampaignIds || []).includes(campaignId) : !e.leadId || ids.has(e.leadId))};
 });
 return {view,selected,campaign};
}

const col=(name,width=18,type='text')=>({name,width,type});
function topicSheet({view,selected},{sortBy='time',direction='descending'}){
 const posts=new Map(view.posts.map(p=>[p.id,p]));
 const time=({primary:l})=>commentTimestamp({publishedAt:l.commentPublishedAt,time:l.commentTime});
 const fields={time,post:row=>row.post?.title,comment:row=>row.primary.comment,score:row=>row.customer.intentScore,ip:row=>row.ip};
 ensure(Object.hasOwn(fields,sortBy)&&['ascending','descending'].includes(direction),'invalid_arguments','请选择有效的表格排序。');
 const comments=new Map(view.posts.flatMap(p=>(p.comments||[]).map(c=>[p.id+'|'+c.id,c])));
 const groups=[...selected].sort((a,b)=>(time({primary:b.records[0]})||0)-(time({primary:a.records[0]})||0)||
  a.customer.id.localeCompare(b.customer.id));
 const rows=orderRecords(groups.map(({customer, matches:[primary]})=>{
  const post=posts.get(primary.postId),comment=comments.get(primary.postId+'|'+primary.commentId);
  return {customer,primary,post,ip:comment?.ipLocation||customer.ipLocation};
 }),fields[sortBy],time,direction);
 return {name:'意向客户',dateFormat:'yyyy"年"mm"月"dd"日" hh"时"mm"分"ss"秒"',columns:[
  col('发布时间',30,'date'),col('客户',31),col('原帖',48),col('来源留言',48),col('意向',40),
  col('意向度',12,'number'),col('IP 属地',14),col('公开账号',22),col('跟进状态',16)],
 rows:rows.map(row=>{
  const {customer:c,primary:l,post,ip}=row,at=time(row);
  return [at===null?null:new Date(at).toISOString(),[c.author||'未提供昵称',c.authorId].filter(Boolean).join('\n'),
   [platformName(c.platform)+' · '+(post?.title||'原帖'),l.sourceURL||post?.url].filter(Boolean).join('\n'),
   l.comment,intentSentence(l),c.intentScore,ip,c.publicAccount,c.hasUnconfirmedReply?'回复待回查':c.status];
 })};
}
function sheetsFor({view,selected}){
 const groups=new Map(selected.flatMap(g=>g.records.map(l=>[l.id,g]))), posts=new Map(view.posts.map(p=>[p.id,p]));
 const customers={name:'客户表',columns:[col('客户昵称',24),col('平台',10),col('可搜索账号',30),col('账号类型',16),
  col('主要需求',34),col('客户类别',16),col('最近原评论时间（北京时间）',28,'date'),col('留言数',12,'number'),
  col('跟进状态',16),col('近期跟进',48),col('客户标识',54),col('公开主页',54)],rows:[]};
 const demands={name:'需求明细',columns:[col('客户昵称',24),col('平台',10),col('可搜索账号',30),col('账号类型',16),
  col('评论原文',54),col('需求内容',36),col('需求判断',16),col('客户类别',16),col('原评论时间（北京时间）',28,'date'),
  col('原帖标题',54),col('原帖链接',54),col('客户标识',54),col('线索标识',42),col('评论标识',36),col('回复内容',54),col('发送状态',16)],rows:[]};
 const followups={name:'跟进记录',columns:[col('客户昵称',24),col('平台',10),col('可搜索账号',30),col('跟进时间（北京时间）',28,'date'),
  col('记录类型',16),col('跟进状态',16),col('跟进内容',54),col('客户标识',54),col('来源线索',42),col('发送状态',16)],rows:[]};
 for(const {customer:c,records,matches,history} of selected){
  const last=history[0], primary=matches[0];
  customers.rows.push([c.author || '未提供昵称',platformName(c.platform),numberFor(c),accountType(c),primary.need || '未提供',
   primary.customerCategory || '待分类',records[0].commentPublishedAt,records.length,c.status,last?.text || last?.status || '暂无记录',c.id,c.authorURL || '未获取']);
  for(const e of history)followups.rows.push([c.author || '未提供昵称',platformName(c.platform),numberFor(c),e.at,eventName(e),
   e.status || '未变更',e.identityChanged?`历史身份待核对；原客户标识 ${e.previousCustomerId}；原状态 ${e.historicalStatus || '未变更'}；${e.text || ''}`:e.text || '',
   c.id,e.leadId || '客户整体',e.deliveryStatus?deliveryName(e.deliveryStatus):'不适用']);
 }
 for(const l of view.leads){
  const group=groups.get(l.id);if(!group)continue;
  const c=group.customer,p=posts.get(l.postId);
  demands.rows.push([c.author || '未提供昵称',platformName(c.platform),numberFor(c),accountType(c),l.comment,l.need || '未提供',
   l.intent,l.customerCategory || '待分类',l.commentPublishedAt,p?.title || '未提供',l.sourceURL || p?.url || '未获取',c.id,l.id,l.commentId,
   l.replyText || '',deliveryName(l.replyStatus)]);
 }
 followups.rows.sort((a,b)=>(b[3] || '').localeCompare(a[3] || ''));
 return [customers,demands,followups];
}

function dateValue(value){
 const ms=typeof value==='string'?Date.parse(value):NaN;
 // Spreadsheet dates have no timezone. The writer serializes UTC components;
 // store the Beijing wall clock so Excel does not depend on the viewer's locale.
 return Number.isFinite(ms)?new Date(ms+8*3600000):null;
}
const visibleText=value=>value instanceof Date?value.toISOString().slice(0,19).replace('T',' '):String(value ?? '');
const textWidth=s=>[...s].reduce((n,c)=>n+(c.codePointAt(0)>0x2e80?2:1),0);
function rowHeight(row,columns){
 const lines=Math.max(1,...row.map((value,i)=>visibleText(value).split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(textWidth(line)/(columns[i].width-5))),0)));
 return Math.min(409,7+18*lines);
}
function nativeSheet(sheet){
 const common={fontFamily:'宋体',fontSize:12,textColor:'#000000',borderColor:'#000000',borderStyle:'thin',alignVertical:'center',wrap:true};
 const header=sheet.columns.map(c=>({...common,type:String,value:c.name,fontWeight:'bold',backgroundColor:'#ECF0F6',align:'center',height:25}));
 const title=[{...common,type:String,value:sheet.name,fontSize:16,fontWeight:'bold',backgroundColor:'#ECF0F6',align:'center',height:38,columnSpan:sheet.columns.length},...sheet.columns.slice(1).map(()=>null)];
 const rows=sheet.rows.map((row,n)=>{
  const values=row.map((value,i)=>sheet.columns[i].type==='date'?dateValue(value) || '时间未提供':value ?? '');
  const height=rowHeight(values,sheet.columns);
  return values.map((value,i)=>({...common,backgroundColor:n%2?'#F4F7FA':'#FFFFFF',height,
   align:sheet.columns[i].type==='number'?'right':sheet.columns[i].type==='date'||sheet.columns[i].width<=22?'center':'left',
   indent:sheet.columns[i].type==='number'||sheet.columns[i].type==='text'&&sheet.columns[i].width>22?1:0,
   ...(value instanceof Date?{type:Date,value,format:sheet.dateFormat||'yyyy-mm-dd hh:mm:ss'}:
    sheet.columns[i].type==='number'&&Number.isFinite(value)?{type:Number,value,format:'#,##0'}:{type:String,value:String(value),format:'@'})}));
 });
 return {sheet:sheet.name,data:[title,[{...common,type:String,value:'',height:8},...sheet.columns.slice(1).map(()=>null)],header,...rows],
  columns:sheet.columns.map(c=>({width:c.width})),stickyRowsCount:3,stickyColumnsCount:2,showGridLines:false,orientation:'landscape'};
}

function printSettings(buffer,sheets){
 const entries=unzipSync(new Uint8Array(buffer));
 let styles=strFromU8(entries['xl/styles.xml']);
 if(!/<cellStyleXfs\b/.test(styles))styles=styles.replace('<cellXfs','<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs');
 if(!/<cellStyles\b/.test(styles))styles=styles.replace('</cellXfs>','</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>');
 entries['xl/styles.xml']=strToU8(styles);
 for(let i=0;i<sheets.length;i++){
  const key='xl/worksheets/sheet'+(i+1)+'.xml';let xml=strFromU8(entries[key]);
  if(!/<sheetPr\b/.test(xml))xml=xml.replace(/(<worksheet\b[^>]*>)/,'$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
  xml=xml.replace(/<(?:printOptions|pageMargins|pageSetup)\b[^>]*\/>|<headerFooter\b[^>]*>[\s\S]*?<\/headerFooter>/g,'');
  if(sheets[i].rows.length>20 && !/<autoFilter\b/.test(xml))xml=xml.replace('</sheetData>',`</sheetData><autoFilter ref="A3:${columnName(sheets[i].columns.length)}${sheets[i].rows.length+3}"/>`);
  xml=xml.replace('</worksheet>','<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;C第 &amp;P 页 / 共 &amp;N 页</oddFooter></headerFooter></worksheet>');
  entries[key]=strToU8(xml);
 }
 let workbook=strFromU8(entries['xl/workbook.xml']);
 const names=sheets.map((s,i)=>`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${s.name}'!$1:$3</definedName><definedName name="_xlnm.Print_Area" localSheetId="${i}">'${s.name}'!$A$1:$${columnName(s.columns.length)}$${s.rows.length+3}</definedName>`).join('');
 workbook=/<definedNames>/.test(workbook)?workbook.replace('</definedNames>',names+'</definedNames>'):workbook.replace('</workbook>','<definedNames>'+names+'</definedNames></workbook>');
 entries['xl/workbook.xml']=strToU8(workbook);
 return Buffer.from(zipSync(entries,{level:6}));
}
function columnName(index){let value='';for(;index;index=Math.floor((index-1)/26))value=String.fromCharCode(65+(index-1)%26)+value;return value;}

export async function exportCustomers(acquisition,args={}){
 const topic=args.format==='topic-table';
 ensure(args.format===undefined||topic,'invalid_arguments','请选择有效的导出格式。');
 ensure(!topic||args.campaignId,'invalid_arguments','请选择要导出的获客主题。');
 const scope=scopeFor(acquisition,args),sheets=topic?[topicSheet(scope,args)]:sheetsFor(scope);
 const buffer=await writeExcelFile(sheets.map(nativeSheet),{fontFamily:'宋体',fontSize:12}).toBuffer();
 const dir=path.join(acquisition.s.store.dir,'exports');await fs.mkdir(dir,{recursive:true});
 const label=args.campaignId?'当前计划':'全部计划';
 const filters=[args.platform?platformName(args.platform):'',args.category,args.status].filter(Boolean).join('-') || '全部客户';
 const title=scope.campaign?.name||scope.campaign?.industry||'主题';
 const theme=topic?[...title.replace(/[<>:"/\\|?*\p{Cc}]/gu,' ').trim()].slice(0,48).join('')||'主题':'';
 const prefix=topic?`意向客户-${theme}`:`客户表-${label}-${filters}`;
 const file=path.join(dir,`${prefix}-${Date.now()}-${id().slice(0,8)}.xlsx`);
 args.signal?.throwIfAborted();
 await fs.writeFile(file,printSettings(buffer,sheets),{mode:0o600,flag:'wx'});
 return {path:file,count:sheets[0].rows.length,...(topic?{campaignId:args.campaignId,filename:path.basename(file)}:
  {leadCount:sheets[1].rows.length,followupCount:sheets[2].rows.length})};
}
