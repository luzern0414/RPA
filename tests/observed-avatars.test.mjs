import test from 'node:test';
import assert from 'node:assert/strict';
import {avatarURL, observedAvatar} from '../src/account-profile.mjs';
import {mergeComments} from '../src/collection.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {personAvatar} from '../src/people-avatar.mjs';

test('accepts only platform avatar fields and approved image hosts',()=>{
  assert.equal(observedAvatar({avatar:{url_list:['//p1.douyinpic.com/profile/a.jpg']}}),'https://p1.douyinpic.com/profile/a.jpg');
  assert.equal(observedAvatar({avatar:'bad',image:'http://img.xhscdn.com/observed.jpg'}),'https://img.xhscdn.com/observed.jpg');
  assert.equal(observedAvatar({cover:{url_list:['https://img.xhscdn.com/cover.jpg']}}),'');
  for(const url of ['https://xhscdn.com.invalid.test/a','https://person@img.xhscdn.com/a','https://img.xhscdn.com:234/a'])assert.equal(avatarURL(url),'');
});

test('avatar cache coalesces requests, retains the last image only for its author and binds snapshots to their page',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dealer-avatar-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const post={id:'post',platform:'xhs',authorId:'author1',avatar:'https://img.xhscdn.com/face.png'};
 const row={id:'comment',author_id:'author1',avatar:post.avatar};
 const page='https://www.xiaohongshu.com/explore/aaaaaaaaaaaaaaaaaaaaaaaa';
 const data={acquisition:{posts:[post]},profiles:[{id:'p',platform:'xhs'}],snapshots:{p:{url:page+'?test=1',comments:[row]}}};
 const service={store:{data,dir}};
 const bytes=Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
 let requests=0;
 t.mock.method(globalThis,'fetch',async url=>{requests++;await new Promise(resolve=>setTimeout(resolve,10));return url.endsWith('face.png')?new Response(bytes):new Response(null,{status:404});});
 const images=await Promise.all(Array.from({length:32},()=>personAvatar(service,'post')));
 assert.ok(images.every(image=>image.bytes.equals(bytes)));assert.equal(requests,1);
 row.avatar='https://img.xhscdn.com/expired';const options={profileId:'p',pagePath:page};
 assert.equal((await personAvatar(service,null,row.id,options)).mime,'image/png');
 row.author_id='someone-else';assert.equal(await personAvatar(service,null,row.id,options),null);
 assert.equal(requests,2);assert.equal(await personAvatar(service,null,row.id,{...options,pagePath:page+'b'}),null);
});

test('incomplete refresh retains observed images and conflicting authors lose them',()=>{
  const base={id:'abc',native_id:'abc',text:'原文',author:'读者',author_id:'reader123',avatar:'https://img.xhscdn.com/observed.jpg',ipLocation:'上海'};
  const opts={postId:'xhs:656565656565656565656565',profileId:'profile',capturedAt:new Date().toISOString()};
  const [row]=mergeComments([base],[{...base,avatar:'',ipLocation:''}],opts);
  assert.equal(row.avatar,base.avatar);assert.equal(row.ipLocation,'上海');
  const [conflict]=mergeComments([base],[{...base,author_id:'reader456'}],opts);
  assert.equal(conflict.author_identity_conflict,true);assert.equal(conflict.avatar,'');
});
