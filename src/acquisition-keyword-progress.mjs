// The job snapshot exposes counts, while identity sets stay in the running job.
export class AcquisitionKeywordProgress {
  constructor(progress) {
    this.rows = progress.keywords = [];
    this.queries = new Map();
    this.posts = new Map();
  }

  plan(platform, query) {
    const key = JSON.stringify([platform, query]);
    let entry = this.queries.get(key);
    if (!entry) {
      const row = {key, platform, query, status:'pending', candidates:0, related:0, posts:0, comments:0, customers:0};
      entry = {row, posts:new Set(), customers:new Set()};
      this.queries.set(key, entry);
      this.rows.push(row);
    }
    return entry;
  }

  quality(entry, candidates, related) {
    const {row} = entry;
    row.related = Math.max(row.related, related, row.posts);
    row.candidates = Math.max(row.candidates, candidates, row.related);
  }

  link(entry, postId) {
    let post = this.posts.get(postId);
    if (!post) {
      post = {entries:new Set(), comments:new Set(), buyers:new Set()};
      this.posts.set(postId, post);
    }
    if (entry.posts.has(post)) return;
    entry.posts.add(post);
    post.entries.add(entry);
    entry.row.posts = entry.posts.size;
    this.quality(entry, 0, 0);
    entry.row.comments += post.comments.size;
    this.updateEntry(entry, post);
  }

  comments(postId, ids) {
    const post = this.posts.get(postId);
    if (!post) return;
    const previous = post.comments.size;
    for (const id of ids) post.comments.add(id);
    for (const {row} of post.entries) row.comments += post.comments.size - previous;
  }

  updatePost(postId, patch, buyers = []) {
    const post = this.posts.get(postId);
    if (!post) return;
    Object.assign(post, patch);
    for (const id of buyers) post.buyers.add(id);
    for (const entry of post.entries) this.updateEntry(entry, post);
  }

  updateEntry(entry, post) {
    for (const id of post.buyers) entry.customers.add(id);
    let reading=false, identifying=false, incomplete=false, limited=false;
    for (const work of entry.posts) {
      reading ||= !!work.reading;
      identifying ||= !!work.identifying;
      incomplete ||= !!(work.readIssue || work.intentIssue);
      limited ||= !!work.readLimited;
    }
    Object.assign(entry.row,{customers:entry.customers.size,reading,identifying,incomplete,limited});
  }
}
