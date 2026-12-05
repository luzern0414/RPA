import fs from 'node:fs';
const patch=(file,changes)=>{let text=fs.readFileSync(file,'utf8');for(const [from,to] of changes){if(!text.includes(from))throw Error('Missing target in '+file+': '+from.slice(0,60));text=text.replaceAll(from,to);}fs.writeFileSync(file,text);};
patch('ui/app.js',[
 ["location.hash.slice(1)||'browser'","location.hash.slice(1)||'acquisition'"],
 ["route.value!=='records'","['browser','comments'].includes(route.value)"],
 ["v?.message||JSON.stringify(v)","v?.message||'查看操作结果'"],
 ['return {state,aiAllowReply','return {tool,state,aiAllowReply'],
 ["app.use(ElementPlus);app.mount('#app');","app.component('acquisition-workbench',window.AcquisitionWorkbench);app.use(ElementPlus);app.mount('#app');"]
]);
patch('ui/index.html',[
 ['<link rel="stylesheet" href="style.css">','<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="acquisition.css">'],
 ['<script src="app.js"></script>','<script src="acquisition.js"></script><script src="app.js"></script>'],
 ["v-show=\"route!=='records'\"","v-show=\"route==='browser'||route==='comments'\""],
 ["{{route==='records'?'操作记录':(activeProfile?.name || '浏览器工作台')}}","{{route==='acquisition'?'获客工作台':route==='records'?'操作记录':(activeProfile?.name || '浏览器工作台')}}"],
 ["<button type=\"button\" :class=\"{selected:route!=='records'}\" :aria-current=\"route!=='records'?'page':undefined\" @click=\"go('browser')\"><ui-icon name=\"browser\"></ui-icon><span>工作台</span></button>",
  "<button type=\"button\" :class=\"{selected:route==='acquisition'}\" @click=\"go('acquisition')\"><ui-icon name=\"search\"></ui-icon><span>获客工作台</span></button><button type=\"button\" :class=\"{selected:route==='browser'||route==='comments'}\" @click=\"go('browser')\"><ui-icon name=\"browser\"></ui-icon><span>内置浏览器</span></button>"],
 ['<section class="workbench"','<acquisition-workbench v-show="route===\'acquisition\'" :state="state" :call="tool" @navigate="go" @create-account="openCreate"></acquisition-workbench>\n        <section class="workbench"'],
 ['导出 JSON','导出评论表格'],
 ['<p>Luz RPA {{state.version || \'0.1.0\'}}</p>','<p>Luz RPA {{state.version || \'0.2.0\'}}</p><p>MediaCrawler © relakkes@gmail.com<br>非商业学习使用许可证 1.1<br>完整许可见程序目录 NOTICE.md</p>']
]);
patch('ui/acquisition.js',[["{{c.time || '时间未提供'}}","{{c.publishedAt?time(c.publishedAt):(c.time || '时间未提供')}}"]]);
patch('scripts/test-electron.mjs',[["await page.getByRole('heading',{name:'浏览器工作台'}).waitFor();","await page.getByRole('heading',{name:'获客工作台'}).waitFor();await page.getByRole('button',{name:'内置浏览器',exact:true}).click();await page.getByRole('heading',{name:'浏览器工作台'}).waitFor();"]]);
const pkg=JSON.parse(fs.readFileSync('package.json'));pkg.version='0.2.0';pkg.description='行业需求搜索、评论采集与短回复工作台';delete pkg.build.portable;
pkg.build.extraResources=[{from:'integrations/MediaCrawler',to:'collector/integrations/MediaCrawler',filter:['**/*','!.git/**','!**/__pycache__/**','!data/**','!browser_data/**']},{from:'.runtime/python/cpython-3.11.15-windows-x86_64-none',to:'collector/.runtime/python/cpython-3.11.15-windows-x86_64-none',filter:['**/*','!**/__pycache__/**']},{from:'.runtime/site-packages',to:'collector/.runtime/site-packages',filter:['**/*','!**/__pycache__/**']},{from:'.runtime/node',to:'collector/.runtime/node'},{from:'scripts/mediacrawler-worker.py',to:'collector/scripts/mediacrawler-worker.py'}];
fs.writeFileSync('package.json',JSON.stringify(pkg,null,2)+'\n');
const lock=JSON.parse(fs.readFileSync('package-lock.json'));lock.version=pkg.version;lock.packages[''].version=pkg.version;fs.writeFileSync('package-lock.json',JSON.stringify(lock,null,2)+'\n');
