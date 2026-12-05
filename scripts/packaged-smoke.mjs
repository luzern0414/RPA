import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {callTool, connection} from '../src/client.mjs';
import {cleanPublicAccount} from '../src/customer-accounts.mjs';
import pkg from '../package.json' with {type:'json'};

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const report={at:new Date().toISOString(),version:pkg.version,checks:[]};
const file=path.join(root,'docs/04-工程记录','packaged-smoke-'+pkg.version+'.json');
const client=new Client({name:'rpa-local-verification',version:pkg.version});
try {
  const conn=await connection();
  assert.equal((await (await fetch(conn.url+'/health')).json()).version,pkg.version);
  const state=await callTool('app_state');
  assert.equal(state.version,pkg.version);
  assert.equal(state.collector.available,true);
  report.checks.push('packaged health, workbench version and collector');
  const acquisition=state.acquisition;
  assert.ok(Array.isArray(acquisition.customers));
  assert.equal(new Set(acquisition.customers.map(c=>c.id)).size,acquisition.customers.length);
  assert.equal(acquisition.customers.reduce((n,c)=>n+c.leadIds.length,0),acquisition.leads.length);
  for(const customer of acquisition.customers){
    if(customer.authorId)assert.equal(customer.id,customer.platform+':'+customer.authorId);
    if(customer.platform==='xhs')assert.equal(customer.xhsUserId,customer.authorId);
    assert.ok(Object.hasOwn(customer,'publicAccount'));
    if(customer.publicAccount)assert.equal(cleanPublicAccount(customer.publicAccount,customer.authorId),customer.publicAccount);
    assert.equal(customer.platform==='xhs'?customer.xhsNumber:customer.douyinNumber,customer.publicAccount);
    if(customer.accountSource){
      const home=new URL(customer.accountSource.sourceURL);
      assert.equal(home.protocol,'https:');
      assert.equal(home.pathname.replace(/\/$/u,''),(customer.platform==='xhs'?'/user/profile/':'/user/')+customer.authorId);
      assert.ok(Number.isFinite(Date.parse(customer.accountSource.observedAt)));
    }
    assert.ok(Array.isArray(customer.followups));
  }
  report.customerCounts={customers:acquisition.customers.length,leads:acquisition.leads.length,
    xhs:acquisition.customers.filter(c=>c.platform==='xhs').length,douyin:acquisition.customers.filter(c=>c.platform==='douyin').length};
  report.checks.push('packaged customer aggregation, platform IDs and follow-up history');
  report.publicAccountCounts={available:acquisition.customers.filter(c=>c.publicAccount).length,missing:acquisition.customers.filter(c=>!c.publicAccount).length};
  report.checks.push('public account strings and verified profile provenance');
  assert.equal(new Set(acquisition.categoryOptions.posts).size,9);
  assert.equal(new Set(acquisition.categoryOptions.leads).size,9);
  assert.ok(acquisition.categoryOptions.posts.includes('问题解决'));
  assert.ok(acquisition.categoryOptions.leads.includes('购买下单'));
  const postLabels=new Set([...acquisition.categoryOptions.posts,'待分类']);
  const customerLabels=new Set([...acquisition.categoryOptions.leads,'待分类']);
  const commentLabels=new Set([...customerLabels,'同行推广','非意向互动','待分析']);
  assert.ok(acquisition.posts.every(p=>postLabels.has(p.contentCategory) && p.comments.every(c=>commentLabels.has(c.commentCategory))));
  assert.ok(acquisition.leads.every(l=>customerLabels.has(l.customerCategory)));
  assert.equal(acquisition.categorization.pendingPosts,acquisition.posts.filter(p=>p.contentCategory==='待分类').length);
  assert.equal(acquisition.categorization.pendingLeads,acquisition.leads.filter(l=>l.customerCategory==='待分类').length);
  report.checks.push('post, lead and comment categories match published options and pending counts');
  await client.connect(new StdioClientTransport({command:process.execPath,args:[path.join(root,'src/mcp.mjs')],env:process.env}));
  const {tools}=await client.listTools();
  const lookup=name=>tools.find(t=>t.name===name)?.inputSchema;
  assert.ok(lookup('campaign_search')?.properties?.parallelProfileId);
  assert.ok(lookup('post_analyze')?.required?.includes('postId'));
  assert.ok(lookup('lead_send')?.required?.includes('confirm'));
  assert.deepEqual(lookup('acquisition_categorize')?.required,[]);
  assert.equal(lookup('lead_export')?.properties?.category?.type,'string');
  assert.deepEqual(lookup('customer_followup')?.required,['customerId','requestId']);
  assert.equal(lookup('customer_followup')?.properties?.status?.type,'string');
  assert.equal(lookup('customer_export')?.properties?.campaignId?.type,'string');
  assert.equal(lookup('customer_export')?.properties?.query?.type,'string');
  assert.equal(lookup('customer_export')?.properties?.platform?.type,'string');
  assert.deepEqual(lookup('customer_accounts')?.required,[]);
  assert.equal(lookup('customer_accounts')?.properties?.campaignId?.type,'string');
  assert.equal(lookup('customer_accounts')?.properties?.customerId?.type,'string');
  const response=await client.callTool({name:'app_state',arguments:{}});
  assert.ok(!response.isError);
  const mcpState=JSON.parse(response.content[0].text);
  assert.equal(mcpState.version,pkg.version);
  assert.equal(mcpState.acquisition.customers.length,acquisition.customers.length);
  report.tools=tools.length;
  report.checks.push('MCP schemas and packaged readback');
  report.aiConfigured=state.ai.configured;
  report.ok=true;
} catch(error) {
  report.ok=false;
  report.error=error.message;
  process.exitCode=1;
} finally {
  await client.close();
  await fs.writeFile(file,JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
}
