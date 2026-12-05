import assert from 'node:assert/strict';
// Record a platform gate as an unverified read. Never infer zero candidates or provenance from it.
export function authorRunResult({batch,source,sample,record}){
 if(record.postIds.length)return 'has_posts';
 assert.equal(record.newPostIds.length,0);
 if(['skipped','failed','blocked','cancelled','partial','interrupted'].includes(batch.status))return 'not_verified';
 assert.equal(source.searchAction,'public_author_notes');
 assert.equal(sample?.source,'public_author_notes');
 assert.ok(['empty','unmatched','completed'].includes(sample.status)&&sample.posts===0);
 return 'verified_empty';
}
