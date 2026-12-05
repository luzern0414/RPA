(() => {
  const civilDay = at => {
    if (!at) return '';
    const date = new Date(at);
    return Number.isFinite(+date) ? new Date(+date + 8*3600000).toISOString().slice(0,10) : '';
  };
  function lastMeasurements(owner,key,fallback,at) {
    const rows=new Map((owner?.metricHistory?.[key]||[]).map(r=>[r.day,r.value]));
    if(Number.isFinite(fallback)&&civilDay(at))rows.set(civilDay(at),fallback);
    return rows;
  }
  window.dealerDashboardData = function(state, selection, period, now=Date.now()){
    const profiles=(state.profiles||[]).filter(p=>!p.temporary&&!p.archived&&['xhs','douyin'].includes(p.platform)&&(!selection||p.id===selection));
    const dates=Array.from({length:period},(_,i)=>civilDay(now-(period-i-1)*86400000));
    const days=new Map(dates.map(day=>[day,{day,posts:0,comments:0,replies:0,leads:0,messages:0,reads:null,followers:null}]));
    const acquisition=state.acquisition||{},accepted=new Set(profiles.map(p=>p.id));
    const rows=new Map(profiles.map(p=>[p.id,{p,posts:0,comments:0,replies:0,leads:0,messages:0,reads:null,followers:null,works:null}]));
    const totals={posts:0,comments:0,replies:0,leads:0,messages:0,reads:null,followers:null,works:null};
    function event(field,by){
      const hits=Object.entries(by||{}).filter(([pid,at])=>accepted.has(pid)&&civilDay(at));
      if(!hits.length)return;
      for(const [pid,at] of hits)if(days.has(civilDay(at)))rows.get(pid)[field]++;
      const first=hits.map(([,at])=>civilDay(at)).sort()[0];
      if(days.has(first)){days.get(first)[field]++;totals[field]++;}
    }
    for(const p of acquisition.posts||[]){
      event('posts',p.firstSeenBy||{[p.profileId]:p.createdAt});
      for(const c of p.comments||[])event('comments',c.firstSeenBy||{[c.profileId||p.profileId]:c.firstSeenAt});
    }
    const people=new Map();
    for(const l of acquisition.leads||[]){
      if(l.intent&&!['明确需求','需要了解'].includes(l.intent))continue;
      const identity=l.platform+'|'+(l.authorId||l.authorURL||l.id);
      const seen=people.get(identity)||{};if(!seen[l.profileId]||l.createdAt<seen[l.profileId])seen[l.profileId]=l.createdAt;people.set(identity,seen);
    }
    for(const seen of people.values())event('leads',seen);
    const replies=new Set();
    for(const d of state.drafts||[])if(d.status==='confirmed'){
      const key=[d.profileId,d.acquisitionPostId||String(d.url||'').split('?')[0],d.commentId||d.id].join('|');
      if(!replies.has(key)){event('replies',{[d.profileId]:d.sentAt||d.verifiedAt||d.createdAt});replies.add(key);}
    }
    for(const a of state.messages?.attempts||[])if(a.status==='confirmed')event('messages',{[a.profileId]:a.at});
    for(const row of rows.values()){
      const p=row.p,a=state.creator?.accounts?.[p.id],listed=(a?.notes||[]).filter(n=>n.listed!==false);
      const values=listed.map(n=>n.metrics?.reads).filter(Number.isFinite);
      row.reads=values.length?values.reduce((x,y)=>x+y,0):null;
      row.works=Number.isFinite(p.works)?p.works:(a?.coverage?.complete?listed.length:null);
      row.followers=Number.isFinite(p.followers)?p.followers:null;
      for(const f of ['reads','followers','works'])if(row[f]!==null)totals[f]=(totals[f]??0)+row[f];
      const reads=lastMeasurements(a,'reads',row.reads,a?.syncedAt);
      const followers=lastMeasurements(p,'followers',row.followers,p.profileSyncedAt);
      for(const [field,history] of [['reads',reads],['followers',followers]])for(const [day,value] of history){
        if(days.has(day)&&Number.isFinite(value))days.get(day)[field]=(days.get(day)[field]??0)+value;
      }
    }
    return {rows:[...rows.values()],totals,days:[...days.values()]};
  };
})();
