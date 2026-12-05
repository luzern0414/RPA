// Keep the native button disabled, with a separate target for hover and focus.
export const AcquisitionAction = {
  inheritAttrs:false,
  props:{disabledReason:String,reasonLabel:String,hintText:String},
  setup(){
    return {hint:Vue.ref(null)};
  },
  template:`<el-tooltip ref="hint" :disabled="!disabledReason&&!hintText" :content="disabledReason||hintText"
    :trigger="['hover','focus']" :show-after="150" placement="top"
    popper-class="dealer-action-hint">
    <span class="dealer-action-trigger" :data-disabled="disabledReason ? 'true' : undefined"
      :tabindex="disabledReason ? 0 : undefined" :role="disabledReason ? 'group' : undefined"
      :aria-label="disabledReason ? reasonLabel + '不可用' : undefined"
      :aria-description="disabledReason || undefined"
      @keydown.esc.stop="hint?.hide()">
      <el-button v-bind="$attrs" :disabled="!!disabledReason"><slot/></el-button>
    </span>
  </el-tooltip>`
};

export function readScopeReason(profiles, access, platformName) {
  if (!profiles.length) return '请先选择可用的小红书或抖音账号';
  const checks = profiles.map(profile => ({profile,state:access(profile)}));
  if (checks.some(({state}) => state.readAllowed)) return '';
  return [...new Set(checks.map(({profile,state}) => {
    const reason = state.reason || '当前已暂停读取';
    return reason.startsWith(platformName(profile.platform)) ? reason : platformName(profile.platform)+'：'+reason;
  }))].join('。');
}

export function acquisitionBusyReason(job, themeName) {
  if (!job || !['queued','running'].includes(job.status)) return '';
  const subject = themeName ? '「'+themeName+'」' : '当前工作区';
  if (job.progress?.stopping) return subject+'正在停止采集，请稍候';
  if (job.progress?.phase==='targetWaiting') return subject+'的获客任务正在等待下一轮搜索，可在实时动态中停止';
  const task = ({search:'搜索帖子',comments:'读取评论',analysis:'识别意向'})[job.kind] || '执行任务';
  return subject+(job.status==='queued'?'正在排队等待':'正在')+task+'，请等待任务结束';
}
