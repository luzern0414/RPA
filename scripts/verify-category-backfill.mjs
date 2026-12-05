import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {callTool} from '../src/client.mjs';
import {categoryInput,categoryOptions} from '../src/acquisition-categories.mjs';
import {digest} from '../src/policy.mjs';

// Compare the running workbench to its pre-upgrade backup. Emit counts only.
const backupPath=process.argv[2];
if (!backupPath) throw Error('请传入升级前备份的 state.json 路径。');
const before=JSON.parse(await fs.readFile(backupPath,'utf8'));
const after=JSON.parse(await fs.readFile('data/state.json','utf8'));
const state=await callTool('app_state');
const {acquisition:view}=state;
const withoutAssessment=({categoryAssessment,...record})=>record;
for (const group of ['posts','leads']) {
  assert.deepEqual(after.acquisition[group].map(withoutAssessment),before.acquisition[group].map(withoutAssessment));
}
assert.deepEqual(after.acquisition.campaigns,before.acquisition.campaigns);
assert.deepEqual(after.profiles.map(p=>p.id),before.profiles.map(p=>p.id));
assert.deepEqual(after.drafts,before.drafts);
assert.deepEqual(after.creator.drafts,before.creator.drafts);
for(const [key,account] of Object.entries(before.creator.accounts)) {
  assert.deepEqual(after.creator.accounts[key].settings,account.settings);
}

function histogram(rows,property,options=[]) {
  const counts=Object.fromEntries(options.map(x=>[x,0]));
  for(const row of rows) counts[row[property]]=(counts[row[property]]||0)+1;
  return counts;
}
const posts=new Map(view.posts.map(p=>[p.id,p]));
const leads=new Map(view.leads.map(l=>[l.postId+'|'+l.commentId,l]));
assert.equal(posts.size,view.posts.length);
assert.equal(leads.size,view.leads.length);
let verifiedPosts=0,verifiedLeads=0,verifiedComments=0,shortPostTexts=0;
const models=new Set();
function verifyEvidence(row,input,label){
  if (label==='待分类') return false;
  const a=row.categoryAssessment;
  assert.equal(a.label,label);
  assert.equal(a.fingerprint,input.fingerprint);
  assert.ok(a.evidence.trim()&&input.source.includes(a.evidence));
  assert.ok(a.model);
  models.add(a.model);
  return true;
}
for(const post of view.posts) {
  const input=categoryInput('posts',post);
  if(input.source.length<=30)shortPostTexts++;
  if(verifyEvidence(post,input,post.contentCategory))verifiedPosts++;
  const judgments=new Map((post.analysisResults||[]).map(r=>[r.commentId,r]));
  for (const comment of post.comments) {
    const judgment=judgments.get(comment.id);
    const lead=leads.get(post.id+'|'+comment.id);
    if (judgment?.fingerprint!==digest([comment.id,comment.text])) continue;
    const expected=lead?.customerCategory || ({'同行推广':'同行推广','无关':'非意向互动'})[judgment.intent];
    assert.equal(comment.commentCategory,expected);
    verifiedComments++;
  }
}
for(const [i,lead] of view.leads.entries()) {
  if(i)assert.ok((view.leads[i-1].commentPublishedAt||'') >= (lead.commentPublishedAt||''));
  const post=posts.get(lead.postId);
  const comment=post.comments.find(c=>c.id===lead.commentId);
  assert.equal(comment?.text,lead.comment);
  const parent=post.comments.find(c=>c.id===(comment.parent_id||comment.thread_id));
  if(verifyEvidence(lead,categoryInput('leads',lead,{post,parent}),lead.customerCategory))verifiedLeads++;
}
const literalCases={};
for(const text of ['怎么收费','怎么买','了解一下','想了解']) {
  const rows=view.leads.filter(l=>l.comment.trim()===text);
  if(rows.length)literalCases[text]=histogram(rows,'customerCategory');
}
const comments=view.posts.flatMap(p=>p.comments);
const report={
  checkedAt:new Date().toISOString(),version:state.version,status:view.categorization.status,
  counts:{posts:view.posts.length,leads:view.leads.length,comments:comments.length},
  postCategories:histogram(view.posts,'contentCategory',categoryOptions.posts),
  leadCategories:histogram(view.leads,'customerCategory',categoryOptions.leads),
  commentCategories:histogram(comments,'commentCategory'),
  postPlatforms:histogram(view.posts,'platform'),leadPlatforms:histogram(view.leads,'platform'),
  uniqueNonemptyAuthorIDs:new Set(view.leads.map(l=>l.authorId).filter(Boolean)).size,
  leadsWithoutAuthorID:view.leads.filter(l=>!l.authorId).length,
  pending:{posts:view.categorization.pendingPosts,leads:view.categorization.pendingLeads},
  checkedEvidence:{posts:verifiedPosts,leads:verifiedLeads,commentsWithExactIntentSource:verifiedComments,models:[...models]},
  shortPostTextsAtMost30Characters:shortPostTexts, literalCommentExamples:literalCases,
  acquisitionHistoryExceptAssessmentsPreserved:true,followUpAndDraftsPreserved:true,
  accountIDsAndCreatorSettingsPreserved:true,descendingOriginalCommentTimes:true,
  leadsWithoutCommentDate:view.leads.filter(l=>!l.commentPublishedAt).length
};
const file=path.join('docs','04-工程记录','acquisition-backfill-'+state.version+'.json');
await fs.writeFile(file,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
