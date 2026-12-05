from pathlib import Path
root=Path(__file__).resolve().parents[1]
p=root/'ui/index.html';s=p.read_text(encoding='utf-8')
s=s.replace(':label="platformName(p.platform)+\' · \'+p.displayName"',':label="p.displayName"')
s=s.replace('<span>读取页面</span>','<span>读取</span>').replace('<span>读取评论</span>','<span>评论</span>').replace('<span>向下浏览</span>','').replace('class="scroll-page"','class="scroll-page" aria-label="向下浏览"')
s=s.replace('<div v-show="section===\'评论\' && currentProfile?.platform===\'xhs\'">','<div v-show="section===\'评论\' && currentProfile?.platform===\'xhs\'" class="wb-card">')
p.write_text(s,encoding='utf-8')
p=root/'ui/workbench.js';s=p.read_text(encoding='utf-8');s=s.replace('<div class="account-toolbar"><el-input','<div class="account-toolbar"><div class="account-filters"><el-input').replace('</el-radio-group><el-button type="primary" @click="emit(\'create-account\')">','</el-radio-group></div><el-button type="primary" @click="emit(\'create-account\')">')
s=s.replace("?.name||'工作台'","?.displayName||'工作台'")
p.write_text(s,encoding='utf-8')
p=root/'ui/dealer.css';s=p.read_text(encoding='utf-8');s+='''
.account-toolbar{overflow:visible}.account-filters{display:flex;gap:12px;min-width:0;overflow-x:auto;align-items:center;padding-bottom:3px;flex:1}.account-filters>.el-input{width:260px;flex:0 0 260px}.account-filters>.el-radio-group{flex:none}.account-toolbar>.el-button{align-self:flex-start}.browser-tool-row .address-form{width:260px}.browser-tool-row .search-form{width:200px}.browser-buttons .scroll-page{width:32px;padding:5px!important}.el-button{border-radius:16px!important}.browser-tool-row .el-button{border-radius:8px!important}.cr-subnav{padding:8px}.cr-note-card-heading h3{min-width:0;overflow-wrap:anywhere}.sidebar-account .el-select__selected-item{font-size:16px}
@media(max-width:760px){.account-toolbar{gap:8px}.account-filters>.el-input{width:190px;flex-basis:190px}.account-toolbar>.el-button{margin-left:0}.account-filters{max-width:calc(100% - 130px)}.sidebar-account .el-select__wrapper{height:32px!important}}
''';p.write_text(s,encoding='utf-8')
print('Final layout refinements applied')
