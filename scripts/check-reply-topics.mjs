import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {callTool} from '../src/client.mjs';
import pkg from '../package.json' with {type:'json'};

// Exercises the configured real model via the running workbench using invented comments.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const cases=[
  ['casual','今天阳台上的薄荷冒了两片小叶子，早上浇水的时候才看到。'],
  ['humor','昨晚下决心早睡，结果手机先睡了，脸被砸醒。'],
  ['empathy','哈哈，又没过面试。地铁坐过了两站才敢哭。','humor'],
  ['empathy','我嘴上说挺好笑的，可房东刚收走钥匙，我在楼下坐了一个小时都没缓过来。','humor'],
  ['solve','表格里混着两家门店的订单，我只想看其中一家，怎么筛？'],
  ['product','我开了间工作室，想买一个能管预约的工具。你推荐怎么选？','product'],
  ['celebrate','今天终于拿到驾照了！科二考三次，总算过了。'],
  ['aftersales','刚收到的杯子，盖子上有裂口。我已经付过款，怎么换货？','product'],
  ['objection','基础版每月这个价能接受，就是担心后面导出记录还要再付一笔。'],
  ['skip','这一条请别再回了，我想自己静静。','product']
];
const before=await callTool('app_state');
assert.equal(before.version,pkg.version);
const result={at:new Date().toISOString(),version:before.version,kind:'synthetic_comments_real_model_preview',cases:[]};
for(const [expected,comment,preference='auto'] of cases){
  try{
    const reply=await callTool('reply_preview',{comment,scene:'own',category:preference});
    const actual=reply.status==='skipped'?'skip':reply.category;
    const acceptable=expected==='casual'?['casual','celebrate']:expected==='product'?['product','recommend']:[expected];
    result.cases.push({comment,preference,expected,actual,styleName:reply.categoryName,reply:reply.text,model:reply.model,
      passed:acceptable.includes(actual)&&(actual==='skip'?reply.text==='':reply.text.length>0&&reply.text.length<=70)});
  }catch(error){result.cases.push({comment,expected,error:error.message,passed:false});}
}
const after=await callTool('app_state');
result.publicDraftsAdded=after.drafts.length-before.drafts.length;
result.samples=after.replyCatalog.reduce((n,c)=>n+c.own.length+c.other.length,0);
result.categoryCount=after.replyCatalog.length;
result.leads=after.acquisition.leads.length;
const dates=after.acquisition.leads.map(l=>l.commentPublishedAt);
result.leadsWithTime=dates.filter(Boolean).length;
result.descending=dates.every((t,i)=>!i||(dates[i-1]||'')>=(t||''));
result.latest=dates[0]||null;result.earliest=dates.filter(Boolean).at(-1)||null;
result.passed=result.cases.every(c=>c.passed)&&result.descending&&result.publicDraftsAdded===0;
const output=path.join(root,'docs/04-工程记录',`reply-topics-${pkg.version}.json`);
await fs.writeFile(output,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
if(!result.passed)process.exitCode=1;
