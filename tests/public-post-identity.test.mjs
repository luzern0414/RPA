import test from 'node:test';
import assert from 'node:assert/strict';
import {postIdentity} from '../src/collection.mjs';
import {commentKey} from '../src/policy.mjs';
import {publicSearchQuery} from '../src/post-identity.mjs';

test('a displayed Douyin modal link and the original post share the same comment ledger',()=>{
 const direct='https://www.douyin.com/video/7300123';
 const modal='https://www.douyin.com/jingxuan/search/coffee?modal_id=7300123';
 assert.equal(postIdentity('douyin',modal),'douyin:7300123');
 assert.equal(commentKey('douyin',direct,'r1'),commentKey('douyin',modal,'r1'));
 for(const url of [modal+'&modal_id=7300124',direct+'?modal_id=17',modal.replace('www.','creator.'),modal.replace('jingxuan/search/coffee','login'),modal.replace('7300123','1a')]){
  assert.equal(postIdentity('douyin',url),null);
 }
});

test('a search entered from a work detail never identifies the background work as the search result',()=>{
 const url='https://www.douyin.com/video/7123/search/'+encodeURIComponent('美容院预约')+'?type=general';
 assert.equal(publicSearchQuery('douyin',url),'美容院预约');assert.equal(postIdentity('douyin',url),null);
 assert.equal(publicSearchQuery('douyin',url+'&modal_id=7499'),null);assert.equal(postIdentity('douyin',url+'&modal_id=7499'),'douyin:7499');
});

test('a Xiaohongshu share detail and canonical note keep one work and reply identity',()=>{
 const id='abcdef1123456789abcdef12';
 const note='https://www.xiaohongshu.com/explore/'+id;
 const detail='https://www.xiaohongshu.com/discovery/item/'+id;
 assert.equal(postIdentity('xhs',detail),postIdentity('xhs',note));
 assert.equal(commentKey('xhs',detail,'c1'),commentKey('xhs',note,'c1'));
});

test('作者主页中的原帖用笔记编号去重，作者主页本身和歧义路径不入库',()=>{
 const site='https://www.xiaohongshu.com',author='0123456789abcdef01234567',id='9876543210abcdef01234567';
 const owner=`${site}/user/profile/${author}`,note=owner+'/'+id+'?source=profile';
 assert.equal(postIdentity('xhs',note),'xhs:'+id);
 assert.equal(commentKey('xhs',note,'c1'),commentKey('xhs',site+'/explore/'+id,'c1'));
 for(const other of [owner,owner+'/likes',owner+'/'+id+'/extra',note.replace(author,'not-an-owner'),note.replace('www.','other.'),note.replace('www.xiaohongshu.com','example.org')])assert.equal(postIdentity('xhs',other),null);
});
