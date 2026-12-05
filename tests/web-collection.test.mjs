import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {WebDownloads,checkedExtension} from '../src/web-downloads.mjs';
import {WebNetwork,isPublicAddress,webUrl} from '../src/web-network.mjs';

test('only public HTTPS websites and globally routed DNS results may be read',async()=>{
  for(const url of ['http://example.com','https://localhost/','file:///C:/','https://name:pass@example.com/','https://example.com:8443/'])assert.throws(()=>webUrl(url));
  for(const ip of ['127.0.0.1','10.0.0.1','169.254.169.254','::1','::ffff:192.168.2.2','fc00::1','224.1.1.1'])assert.equal(isPublicAddress(ip),false);
  assert.equal(webUrl('https://example.com/doc#a'),'https://example.com/doc');
  const net=new WebNetwork({resolveHost:async()=>({endpoints:[{address:'1.1.1.1'},{address:'192.168.1.5'}]})});
  await assert.rejects(net.allow('https://example.com/'),/公网/);
});
test('download handler denies unarmed and mismatched request origins',()=>{
  const ses=new EventEmitter(),downloads=new WebDownloads(ses,async()=>{});
  let blocked=0;
  const event={preventDefault:()=>{blocked++;}},item={getURLChain:()=>['https://example.com/a.png']};
  ses.emit('will-download',event,item,{id:42});
  downloads.pending={wc:{id:12},url:'https://example.com/a.png'};
  ses.emit('will-download',event,item,{id:42});
  downloads.pending.url='https://example.com/another.png';
  ses.emit('will-download',event,item,{id:12});
  assert.equal(blocked,3);downloads.pending=null;downloads.close();
  assert.throws(()=>checkedExtension('application/octet-stream','setup.exe'));
  assert.throws(()=>checkedExtension('image/png','photo.cmd'));
  assert.equal(checkedExtension('image/jpeg','image.jpeg'),'jpg');
});

