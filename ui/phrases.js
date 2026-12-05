const phraseScenes = [{id:'own', label:'自己作品 · 回复与置顶'}, {id:'other', label:'他人作品 · 评论交流'}];
const phraseCategories = [{id:'direct',name:'直接回答'},{id:'casual',name:'闲聊'}];
const legacyPhraseCategories = {
  clarify:'direct',solve:'direct',product:'direct',objection:'direct',aftersales:'direct',disagree:'direct',recommend:'direct',supplement:'direct',resource:'direct',
  hook:'casual',casual:'casual',humor:'casual',empathy:'casual',thanks:'casual',celebrate:'casual',boundary:'casual'
};
const normalizePhraseCategory = id => ['direct','casual','auto'].includes(id) ? id : legacyPhraseCategories[id] || null;
const advicePattern = /建议|尤其|最好|不妨|推荐|可以先|你可以|可以考虑|可以试试|不如|请先|记得|别忘了|去问|问问|咨询一下|先.{0,16}(?:再|然后)|[^。！？!?]{1,20}前先[^。！？!?]{1,20}/u;

window.ReplyPhrases = {
  normalizeCategory: normalizePhraseCategory,
  props: ['target','feedback','state','call','styleId'],
  emits: ['apply','back'],
  setup(props, {emit}) {
    const {ref, computed, watch} = Vue;
    const scene = ref('own'), category = ref('direct');
    const original = ref(''), editor = ref(''), picked = ref(''), notice = ref(''), error = ref(false), busy = ref('');
    const catalog = computed(() => props.state.replyCatalog || []);
    const selected = computed(() => catalog.value.find(c => c.id === normalizePhraseCategory(category.value)));
    const categories = computed(() => phraseCategories.map(item => catalog.value.find(c => c.id === item.id)).filter(Boolean));
    const examples = computed(() => selected.value?.[scene.value] || []);
    const pid = computed(() => props.target?.profileId || props.state.activeProfileId || '');
    const profile = computed(() => props.state.profiles.find(p => p.id === pid.value));
    const mine = computed(() => (props.state.replySamples || []).filter(s => s.profileId === pid.value &&
      s.scene === scene.value && normalizePhraseCategory(s.category) === category.value && !advicePattern.test(s.text||'')));
    const history = computed(() => props.target?.kind === 'history');
    const limit = computed(() => props.target?.limit || 300);
    const canSave = computed(() => profile.value && !profile.value.temporary && profile.value.platform !== 'web' &&
      original.value.trim() && original.value.trim().length <= 300 && editor.value.trim() && editor.value.trim().length <= 70);
    const canPreview = computed(() => !!props.state.ai?.configured && !!original.value.trim());
    let generation = 0;
    function resetNotice() {generation++; notice.value=''; error.value=false;}
    watch(() => props.target, target => {
      resetNotice();
      picked.value=''; editor.value=target?.draft || ''; original.value=target?.comment || '';
      if (target) scene.value = target.kind === 'history' ? 'own' : 'other';
    }, {immediate:true});
    watch(pid, (next, old) => {resetNotice(); if (!props.target && old) {original.value=''; editor.value=''; picked.value='';}});
    watch(()=>props.styleId,resetNotice);
    function changeCategory(id) {const normalized=normalizePhraseCategory(id);if (normalized !== category.value) {category.value=normalized; picked.value=''; resetNotice();}}
    function changeScene(id) {if (id !== scene.value) {scene.value=id; picked.value=''; resetNotice();}}
    function choose(example) {
      resetNotice(); picked.value=example[1]; editor.value=example[1];
      if (!props.target) original.value=example[0];
      notice.value='已放入编辑框';
    }
    function editOriginal(value) {original.value=value; resetNotice();}
    function edit(value) {editor.value=value; resetNotice();}
    async function copy() {
      try {await navigator.clipboard.writeText(editor.value.trim()); notice.value='已复制';}
      catch {notice.value='请选中编辑框里的文字后复制。';}
    }
    async function preview(preferred) {
      if (busy.value || !canPreview.value) return;
      resetNotice(); const ticket=generation; busy.value='preview';
      try {
        const result=await props.call('reply_preview',{comment:original.value, scene:scene.value, category:preferred,styleId:props.styleId||undefined,
          ...(pid.value ? {profileId:pid.value} : {}), ...(props.target?.post ? {post:props.target.post} : {})});
        if (ticket !== generation) return;
        if (result.status === 'skipped') {editor.value=''; notice.value=result.message; return;}
        category.value=result.category; picked.value=''; editor.value=result.text;
        notice.value='试写采用「'+result.categoryName+'」'+(result.sampleCount?'，参考了 '+result.sampleCount+' 条我的范例。':'。');
      } catch(e) {if (ticket === generation) {notice.value=e.message; error.value=true;}}
      finally {busy.value='';}
    }
    async function saveSample() {
      if (busy.value || !canSave.value) return;
      resetNotice(); const ticket=generation; busy.value='save';
      try {
        const target=props.target;
        await props.call('phrase_save',{profileId:pid.value, category:category.value, scene:scene.value, comment:original.value,
          text:editor.value, ...(history.value ? {noteId:target.noteId,commentId:target.id} : {})});
        if (ticket === generation) notice.value='已存入「'+selected.value.name+'」，本账号生成同类回复时会参考。';
      } catch(e) {if (ticket === generation) {notice.value=e.message; error.value=true;}}
      finally {busy.value='';}
    }
    async function remove(sample) {
      if (busy.value) return;
      resetNotice(); const ticket=generation; busy.value='remove';
      try {await props.call('phrase_remove',{profileId:pid.value,sampleId:sample.id}); if(ticket===generation) notice.value='已移除这条范例。';}
      catch(e) {if(ticket===generation) {notice.value=e.message; error.value=true;}}
      finally {busy.value='';}
    }
    function apply() {if (props.target && !history.value && editor.value.trim() && editor.value.length<=limit.value) emit('apply',editor.value.trim());}
    const sourceName = value => ({manual:'手动录入',history:'本人历史回复',edited_history:'本人历史回复改写'})[value];
    return {phraseScenes,categories,scene,category,selected,examples,picked,original,editor,notice,error,busy,limit,profile,mine,history,normalizeCategory:normalizePhraseCategory,
      canSave,canPreview,changeScene,changeCategory,choose,edit,editOriginal,preview,copy,apply,saveSample,remove,sourceName};
  },
  template: `<section class="phrase-page" aria-label="回复话术库">
    <div class="phrase-filters">
      <div class="phrase-scenes" role="group" aria-label="使用场景">
        <button v-for="item in phraseScenes" :key="item.id" type="button" :disabled="history && item.id!=='own'"
          :aria-pressed="scene===item.id" @click="changeScene(item.id)">{{item.label}}</button>
      </div>
      <div class="phrase-kinds" role="group" aria-label="话术类别">
        <button v-for="item in categories" :key="item.id" type="button"
          :aria-pressed="category===item.id" @click="changeCategory(item.id)">{{item.name}}</button>
      </div>
    </div>
    <div v-if="selected" class="phrase-panes">
      <section class="phrase-examples workspace-data" aria-label="可选话术">
        <h2>{{selected.name}}</h2>
        <div class="workspace-table-scroll" tabindex="0" role="region" aria-label="话术范例表格"><table class="workspace-data-table" style="--workspace-table-min:400px">
          <thead><tr><th scope="col">场景</th><th scope="col">内容</th><th scope="col">操作</th></tr></thead>
          <tbody><tr v-for="example in examples" :key="example[1]"><th scope="row">{{example[0]}}<span v-if="example[2]" class="workspace-row-note">{{example[2]}}</span></th><td>{{example[1]}}</td><td><el-button :aria-label="'选用'+example[0]" :aria-pressed="picked===example[1]" @click="choose(example)">选用</el-button></td></tr></tbody>
        </table></div>
        <section v-if="mine.length" class="workspace-data" aria-label="个人范例"><h3>我的范例 · {{profile?.name}}</h3>
          <div class="workspace-table-scroll" tabindex="0" role="region" aria-label="个人范例表格"><table class="workspace-data-table" style="--workspace-table-min:500px"><thead><tr><th scope="col">评论</th><th scope="col">回复内容</th><th scope="col">来源</th><th scope="col">操作</th></tr></thead>
           <tbody><tr v-for="s in mine" :key="s.id"><th scope="row">{{s.comment}}</th><td>{{s.text}}</td><td>{{sourceName(s.source)}}</td><td><div class="workspace-cell-tools"><el-button link @click="choose([s.comment,s.text])">选用</el-button><el-button link :disabled="!!busy" :aria-label="'移除范例 '+s.comment" @click="remove(s)">移除</el-button></div></td></tr></tbody>
          </table></div>
        </section>
      </section>
      <section class="phrase-editor" aria-label="话术改写">
        <h2>{{history?'收藏本人历史回复':target?'给'+target.author+'的草稿':'试写回复'}}</h2>
        <label for="phrase-comment">原评论</label>
        <el-input id="phrase-comment" type="textarea" :rows="2" resize="none" :maxlength="2000"
          :readonly="!!target && !history" :model-value="original" @update:model-value="editOriginal" placeholder="输入一条想回复的评论"></el-input>
        <div class="phrase-editor-actions"><el-button :disabled="!!busy||!canPreview" @click="preview('auto')">自动匹配试写</el-button>
          <el-button :disabled="!!busy||!canPreview" @click="preview(category)">按本类试写</el-button></div>
        <label for="phrase-edit">回复内容</label>
        <el-input id="phrase-edit" type="textarea" :rows="3" resize="none" :maxlength="limit" show-word-limit
          :model-value="editor" @update:model-value="edit" placeholder="选用例句、自动试写，或填入自己写过的回复"></el-input>
        <div class="phrase-editor-actions">
          <el-button v-if="target && !history" type="primary" :disabled="!!busy||!editor.trim()||editor.length>limit" @click="apply">带回草稿</el-button>
          <el-button :type="target && !history?'default':'primary'" :disabled="!editor.trim()" @click="copy">复制文案</el-button>
          <el-button :disabled="!!busy||!canSave" @click="saveSample">存为我的范例</el-button>
          <el-button v-if="target" text @click="$emit('back')">返回原处</el-button>
        </div>
        <p role="status" :class="{'phrase-error':error}">{{busy==='preview'?'正在匹配语气并试写…':feedback || notice ||
          (!state.ai?.configured?'配置 AI 后可试写回复。':!profile || profile.temporary || profile.platform==='web'?'选中一个社交平台账号后可保存自己的范例。':'当前范例账号 · '+profile.name)}}</p>
      </section>
    </div>
  </section>`
};
