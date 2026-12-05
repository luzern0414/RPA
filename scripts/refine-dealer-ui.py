from pathlib import Path
import re,json
root=Path(__file__).resolve().parents[1]
def edit(name,fn):
 p=root/name;s=p.read_text(encoding='utf-8');p.write_text(fn(s),encoding='utf-8')
def acquisition(s):
 s=s.replace('<div class="wb-card-head"><div><h2>{{section===\'获客计划\'?\'计划与搜索\':\'当前计划\'}}</h2><p>{{campaign?.goal || \'从目标与行业生成检索关键词\'}}</p></div></div>','')
 s=s.replace("message.value = '计划已创建，关键词已生成';","message.value = ''; addingPlan.value=false;")
 s=s.replace('<div class="acquisition-feedback" :class="{error}" role="status">','<div v-if="error || job?.status===\'running\' || [\'failed\',\'blocked\',\'partial\',\'empty\'].includes(job?.status)" class="acquisition-feedback" :class="{error}" role="status">')
 s=s.replace('<span v-if="tab===\'leads\'">按最近原评论时间从新到旧 · 北京时间</span>','').replace('<span v-if="tab===\'comments\' && !selected">按原评论时间从新到旧</span>','')
 s=re.sub(r'<span>全部计划待分类.*?</span>\s*<span v-if="categoryState.message">.*?</span>','',s)
 s=re.sub(r'<p v-if="selected" class="collection-note">.*?</p>','',s)
 s=s.replace("<th scope=\"col\">标题</th><th scope=\"col\">正文</th><th scope=\"col\">平台</th><th scope=\"col\">时间</th><th scope=\"col\">类型</th><th scope=\"col\">打开笔记</th>",'<th scope="col">平台 / 时间</th><th scope="col">标题</th><th scope="col">正文</th><th scope="col">类型</th><th scope="col">评论</th>')
 s=s.replace('<col class="post-title-col"/><col class="post-body-col"/><col class="post-platform-col"/><col class="post-time-col"/><col class="post-type-col"/><col class="post-open-col"/>','<col class="platform-time-col"/><col class="post-title-col"/><col class="post-body-col"/><col class="post-type-col"/><col class="post-open-col"/>')
 s=s.replace('<td><button class="post-title" :aria-expanded="expanded===post.id" @click="expanded=expanded===post.id?\'\':post.id"><ui-icon name="chevron" :class="{expanded:expanded===post.id}"/>{{post.title || \'未获取标题\'}}</button></td>', '<td><span>{{platform(post.platform)}}</span><time class="table-subtext" :datetime="postTimestamp(post)||post.created_at||post.createdAt">{{postTimeText(post)}}</time></td><td><a v-if="safeURL(post.url,post.platform)" :href="safeURL(post.url,post.platform)" @click.prevent="open(post)">{{post.title || \'查看原帖\'}}</a><span v-else>{{post.title || \'未获取标题\'}}</span></td>')
 s=s.replace('<td>{{platform(post.platform)}}</td>\n                <td><time :datetime="postTimestamp(post)||post.created_at||post.createdAt">{{postTimeText(post)}}</time></td>','')
 s=s.replace('colspan="6"><div class="analysis-note"','colspan="5"><div class="analysis-note"').replace('colspan="6"><div class="post-expanded"','colspan="5"><div class="post-expanded"')
 s=s.replace('<a v-if="safeURL(post.url,post.platform)" :href="safeURL(post.url,post.platform)" @click.prevent="open(post)">打开笔记</a><span v-else>链接未获取</span>', '<el-button text :aria-expanded="expanded===post.id" @click="expanded=expanded===post.id?\'\':post.id">查看评论 {{post.comments?.length||0}}</el-button>')
 s=s.replace('<col class="comment-post-col"/><col class="comment-text-col"/><col class="comment-time-col"/>','<col class="platform-time-col"/><col class="comment-post-col"/><col class="comment-text-col"/>')
 s=s.replace('<th scope="col">原帖</th><th scope="col">评论内容</th><th scope="col">时间</th><th scope="col">账号 ID</th>','<th scope="col">平台 / 时间</th><th scope="col">原帖</th><th scope="col">评论内容</th><th scope="col">用户</th>')
 s=s.replace('<tr v-for="{post,comment:c} in pagedComments" :key="post.id+\'|\'+c.id">','<tr v-for="{post,comment:c} in pagedComments" :key="post.id+\'|\'+c.id"><td>{{platform(post.platform)}}<time class="table-subtext" :datetime="c.publishedAt||c.time">{{commentTimeText(c)}}</time></td>')
 s=s.replace('<small class="table-subtext">{{platform(post.platform)}}</small>','').replace('<td><time :datetime="c.publishedAt||c.time">{{commentTimeText(c)}}</time></td>','')
 s=s.replace('<div>{{c.text}}</div></td>','<a href="#browser" @click.prevent="locate(post,c)">{{c.text}}</a></td>')
 s=s.replace('<td class="table-id">{{commentAuthorId(c) || \'未获取\'}}</td>','<td class="table-id">{{c.author || \'未获取昵称\'}}</td>')
 s=s.replace('<p>{{c.text}}</p>','<p><a href="#browser" @click.prevent="locate(post,c)">{{c.text}}</a></p>')
 s=s.replace('<col class="customer-name-col"/><col class="customer-platform-col"/><col class="customer-account-col"/><col class="customer-time-col"/>','<col class="platform-time-col"/><col class="customer-name-col"/><col class="customer-account-col"/>')
 s=s.replace('<th scope="col">客户</th><th scope="col">平台</th><th scope="col">原帖与意向内容</th><th scope="col">时间</th>','<th scope="col">平台 / 时间</th><th scope="col">客户</th><th scope="col">原帖与意向内容</th>')
 s=s.replace('<tr class="customer-row" @click="toggleCustomer(c)">','<tr class="customer-row" @click="toggleCustomer(c)"><td>{{platform(c.platform)}}<time class="table-subtext" :datetime="primary.commentPublishedAt || primary.commentTime">{{leadTimeText(primary)}}</time></td>')
 s=s.replace('<td>{{platform(c.platform)}}</td>','').replace('<td><time :datetime="primary.commentPublishedAt || primary.commentTime">{{leadTimeText(primary)}}</time></td>','').replace('colspan="7"','colspan="6"')
 s=s.replace('<span class="customer-source-text">{{primary.comment}}</span>','<a class="customer-source-text" href="#browser" @click.stop.prevent="locate(postMap.get(primary.postId),{id:primary.commentId})">{{primary.comment}}</a>')
 s=s.replace('    async function stop() {', '''    const locate = (post,c) => act(async()=>{
      const p=accountFor(post||{});if(!post||!p)throw Error('原帖或平台账号不可用');
      if(p.id!==profile.value?.id)await props.call('profile_select',{profileId:p.id});
      emit('navigate','browser');
      window.dispatchEvent(new CustomEvent('comment-location',{detail:{message:'正在定位原评论…'}}));
      try {const result=await props.call('browse_locate_comment',{profileId:p.id,postId:post.id,commentId:c.id});window.dispatchEvent(new CustomEvent('comment-location',{detail:result}));}
      catch(e){window.dispatchEvent(new CustomEvent('comment-location',{detail:{status:'failed',message:e.message}}));throw e;}
    });
    async function stop() {''')
 s=s.replace('postTimestamp,postTimeText,postBody,','locate,postTimestamp,postTimeText,postBody,')
 return s
edit('ui/acquisition.js',acquisition)
for name in ['ui/index.html','ui/app.js','ui/workbench.js','scripts/launcher.cs','README.md','build/installer.nsh']:
 edit(name,lambda s:s.replace('Luz 采集工作台','Dealer').replace('账号运营','运营助手'))
edit('scripts/launcher.cs',lambda s:s.replace('0.6.0.0','0.8.0.0'))
p=root/'package.json';pkg=json.loads(p.read_text(encoding='utf-8'));pkg['build']['productName']='Dealer';pkg['build']['nsis']['shortcutName']='Dealer';p.write_text(json.dumps(pkg,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
def creator(s):
 s=s.replace("await props.call('operations_sync',{profileId:pid.value});message.value=", "await props.call('operations_sync',{profileId:pid.value});await props.call('profile_sync',{profileId:pid.value});message.value=")
 return s
edit('ui/creator.js',creator)
def html(s):
 s=re.sub(r'<div class="cr-context">.*?</div>','',s)
 s=re.sub(r'<div class="cr-insight" v-if="analysis.total">.*?</div>\s*</div>','',s,flags=re.S)
 s=s.replace('<small>{{analysis.coverage?.[key]||0}} 篇有数据</small>','')
 s=s.replace('<div class="cr-heading"><h2>笔记表现</h2><span class="cr-time">{{account?.syncedAt?\'上次同步 \'+time(account.syncedAt):\'尚未同步\'}}</span></div>','')
 s=s.replace('<div class="cr-msg" role="status" :class="{error}">{{busy ? busy+\'中…\' : message}}</div>','<div v-if="error" class="cr-msg wb-card error" role="alert"><business-text :text="message"/></div>')
 s=s.replace('<div v-show="section===\'分析\'">','<div v-show="section===\'分析\'" class="operations-analysis">')
 s=s.replace('<div class="cr-heading"><h2>历史笔记</h2>','<section class="wb-card"><div class="cr-heading"><h2>作品</h2>')
 s=s.replace('<div v-show="section===\'创作\'','</section><div v-show="section===\'创作\'',1) if False else s
 # Close the notes card before its parent analysis panel.
 s=s.replace('</p>\n      </div>\n      <div v-show="section===\'创作\'', '</p></section>\n      </div>\n      <div v-show="section===\'创作\'')
 s=s.replace('<h3>{{n.title}}</h3>','<h3><named-link :url="n.url || (currentProfile?.platform===\'douyin\'?\'https://www.douyin.com/video/\':\'https://www.xiaohongshu.com/explore/\')+n.id" :label="n.title"/></h3>')
 s=s.replace('<td>{{n.title}}<span','<td><named-link :url="n.url || (currentProfile?.platform===\'douyin\'?\'https://www.douyin.com/video/\':\'https://www.xiaohongshu.com/explore/\')+n.id" :label="n.title"/><span')
 s=s.replace('同步笔记数据','同步最新数据')
 # Single scrollable row; extra panels are separate overlays.
 s=s.replace('<div class="browser-tools"><browser-extras','<div class="browser-tools"><div class="browser-tool-row"><browser-extras')
 s=s.replace('<div class="action-feedback" :class="feedback.browse?.type" role="status">','</div><div v-if="feedback.browse?.type===\'error\' || feedback.browse?.locate" class="action-feedback" :class="feedback.browse?.type" role="status">')
 return s
edit('ui/index.html',html)
edit('src/service.mjs',lambda s:s.replace('return {...data,acquisition:',"return {...data,profiles:data.profiles.map(p=>({...p,displayName:p.nickname||(p.platform==='web'?p.name:'待同步昵称')})),acquisition:"))
for name in ['ui/index.html','ui/app.js','ui/workbench.js','ui/acquisition.js']:
 edit(name,lambda s:re.sub(r'\bp\.name\b', 'p.displayName',s).replace('profile.name','profile.displayName').replace('accountFor(post).name','accountFor(post).displayName'))
edit('ui/app.js',lambda s:s.replace("onMounted(async()=>{syncRoute();", "onMounted(async()=>{window.addEventListener('comment-location',e=>{feedback.browse={type:e.detail.status==='failed'?'error':'info',locate:true,message:e.detail.message};});syncRoute();"))
print('Dealer interface refinements applied')
