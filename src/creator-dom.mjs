// Runs in the normal, signed-in creator page. Only rendered UI and its note cards are read.
export function creatorPage(a={}) {
  const text=e=>(e?.innerText||'').trim();
  const visible=e=>!!e?.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const all=(s,root=document)=>[...root.querySelectorAll(s)];
  const exact=(s,label)=>all(s).find(e=>visible(e)&&text(e)===label);
  const path=location.pathname,body=text(document.body),name=text(document.querySelector('.user-info .name-box'));
  const handle=body.match(/(?:^|\n)小红书账号[ \t]*[:：][ \t]*([A-Za-z0-9][A-Za-z0-9_-]{1,39})[ \t]*(?:\n|$)/)?.[1];
  const identity=handle&&!/^(?:undefined|null|loading)$/i.test(handle)?handle:null;
  const gate=/\/(?:login|captcha)(?:\/|$)/i.test(path)||(!name&&/扫码登录|获取验证码|手机号登录/.test(body))?'请在内置浏览器登录创作服务平台。':
    (/请完成安全验证|请完成下方验证|操作过于频繁|访问频次过高/.test(body.slice(0,800))?'平台要求验证或稍后再试。':'');
  if(gate)return {gate};
  if(a.action==='home')return {name,identity};
  if(a.action==='list'){
    const cards=all('.note-card').filter(visible);
    const notes=cards.map(card=>{
      let id=card.getAttribute('data-note-id')||'';
      try{id ||= JSON.parse(card.getAttribute('data-impression')||'{}').noteTarget?.value?.noteId;}catch{}
      return {id:/^[a-f0-9]{24}$/i.test(id)?id:null,title:text(card.querySelector('.note-card__title')),published:text(card.querySelector('.note-card__time')),status:text(card.querySelector('.note-card__title-group [class*="tag"],.note-card__title-group [class*="status"],.note-card__row--tags'))};
    });
    const total=body.match(/(?:^|\n)全部\s*(\d+)(?:\n|$)/)?.[1];
    const explicitEmpty=body.split(/\n/).some(line=>/^(?:暂无笔记|暂无数据|还没有发布笔记|您还没有发布过笔记)[。！!]?$/.test(line.trim()));
    const loading=all('[aria-busy=true],.d-loading,.note-list-loading').some(visible);
    return {name,notes,total:total===undefined?null:Number(total),empty:explicitEmpty&&!loading,ready:path.includes('note-manager')&&(total!==undefined||cards.length>0||explicitEmpty)};
  }
  if(a.action==='more'){
    const next=all('button,[role=button],.d-pagination__next,.d-pagination-next').find(e=>visible(e)&&!e.disabled&&!e.matches('[aria-disabled=true],[class*=disabled]')&&/下一页/.test(e.getAttribute('aria-label')||e.title||text(e)));
    if(next){next.click();return true;}
    const card=all('.note-card').at(-1);card?.scrollIntoView({block:'end'});
    for(let n=card?.parentElement;n;n=n.parentElement){if(n.scrollHeight>n.clientHeight+3&&/(auto|scroll)/.test(getComputedStyle(n).overflowY)){n.scrollTop=n.scrollHeight;break;}}
    return !!card;
  }
  if(a.action==='detail'){
    const values={};
    for(const block of all('.block-container')){const key=text(block.querySelector('.des'));if(key)values[key]=text(block.querySelector('.content'));}
    return {id:new URLSearchParams(location.search).get('noteId'),name,title:text(document.querySelector('.note-info-content .note-title')),status:body.match(/笔记状态(?:正常|异常)|审核中|未通过审核/)?.[0]||'',values,updated:body.match(/基础数据\s*数据更新至\s*([0-9\-: ]+)/)?.[1]?.trim(),liveInteractions:body.includes('互动数据\n数据实时更新')};
  }
  const title=all('input[placeholder*="标题"]').find(visible),editor=all('.tiptap[contenteditable=true]').find(visible);
  const imageCount=Number(text(document.querySelector('.title-area .status')).split('/')[0])||0;
  // Read the selected control itself. A label in an open menu does not prove visibility.
  function privacy(){
    const privateLabels=['仅自己可见','仅我可见','仅自己'];
    const labels=[...privateLabels,'公开可见','公开','所有人可见','好友可见','仅好友可见'];
    const scoped=all('.permission-card-wrapper .d-select-content').filter(visible);
    if(scoped.length){
      const value=scoped.length===1?text(scoped[0].querySelector('.d-select-description')||scoped[0]):'';
      return labels.includes(value)?{node:scoped[0],value,isPrivate:privateLabels.includes(value),privateLabels}:{};
    }
    const controls=all('select,.d-select,[role=combobox],button[aria-haspopup=listbox],input[type=radio]:checked,[role=radio][aria-checked=true]').filter(visible);
    const matches=controls.map(node=>{
      const value=node.matches('select')?node.selectedOptions[0]?.textContent:
        node.matches('input[type=radio]')?node.labels?.[0]?.textContent:
        (text(node.querySelector('.d-select-description,.d-select-content,.d-select-selected,.d-select-value')||node)||node.querySelector('input')?.value);
      return {node,value:value?.trim()};
    }).filter(row=>labels.includes(row.value));
    const single=matches.filter(({node})=>!matches.some(item=>item.node!==node&&item.node.contains(node)));
    if(single.length!==1)return {};
    return {...single[0],isPrivate:privateLabels.includes(single[0].value),privateLabels};
  }
  if(a.action==='privacy'){
    const picker=all('.permission-card-wrapper .d-select-content').filter(visible);
    if(picker.length===1&&path==='/publish/publish'&&editor&&a.name===name){
      const field=privacy();if(field.isPrivate)return {ok:true};
      if(!field.node)return {};
      const menus=all('.d-popover .d-options-wrapper').filter(menu=>visible(menu)&&
        all('.custom-option',menu).some(o=>text(o)==='公开可见'));
      if(menus.length>1)return {};
      const options=menus.length?all('.custom-option',menus[0]).filter(o=>visible(o)&&field.privateLabels.includes(text(o))):[];
      if(menus.length&&options.length!==1)return {};
      const target=options[0]||picker[0];
      target.scrollIntoView({block:'center',behavior:'instant'});
      const r=target.getBoundingClientRect();
      return {kind:options.length?'option':'picker',x:r.left+r.width/2,y:r.top+r.height/2};
    }
    if(path!=='/publish/publish'||!editor||a.name!==name)return {};
    const field=privacy();if(field.isPrivate)return {ok:true};
    if(!field.node)return {};
    if(field.node.matches('select')){
      const options=[...field.node.options].filter(o=>field.privateLabels.includes(o.text.trim())&&!o.disabled);
      if(options.length===1){field.node.value=options[0].value;field.node.dispatchEvent(new Event('change',{bubbles:true}));}
      return {ok:privacy().isPrivate===true};
    }
    const options=all('[role=option],.d-option-name,.d-option,[role=radio],label').filter(n=>visible(n)&&field.privateLabels.includes(text(n)));
    const optionsOnly=options.filter(n=>!options.some(o=>o!==n&&n.contains(o)));
    if(optionsOnly.length>1)return {};
    const target=optionsOnly[0]||field.node;
    target.scrollIntoView({block:'center'});const r=target.getBoundingClientRect();
    return {kind:optionsOnly.length?'option':'picker',x:r.x+r.width/2,y:r.y+r.height/2};
  }
  const getTags=()=>all('.tiptap-topic',editor||document).map(n=>{try{return JSON.parse(n.getAttribute('data-topic')).name;}catch{return text(n).replace(/^#/,'').replace(/\[话题\]#$/,'');}});
  if(a.action==='editor'){
    const guide=exact('button,span,div','我知道了');
    if(guide&&body.includes('图片可以编辑啦'))guide.click();
    const input=all('input[type=file]').find(n=>n.accept?.includes('png'));
    if(input&&!editor)input.setAttribute('data-rpa-creator-image','1');
    return {name,input:!!input,editor:!!editor,title:!!title,imageCount,error:body.match(/上传失败|图片格式不支持|图片上传出错/)?.[0]};
  }
  if(a.action==='fill'){
    if(!title||!editor)return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(title,a.title);
    title.dispatchEvent(new Event('input',{bubbles:true}));title.dispatchEvent(new Event('change',{bubbles:true}));
    editor.focus();const sel=getSelection(),range=document.createRange();range.selectNodeContents(editor);sel.removeAllRanges();sel.addRange(range);
    document.execCommand('insertText',false,a.body);return true;
  }
  if(a.action==='type-tag'){
    if(!editor)return false;editor.focus();const range=document.createRange();range.selectNodeContents(editor);range.collapse(false);const sel=getSelection();sel.removeAllRanges();sel.addRange(range);
    document.execCommand('insertText',false,' ');document.execCommand('insertText',false,'#');document.execCommand('insertText',false,a.tag);return true;
  }
  if(a.action==='choose-tag'){
    if(getTags().includes(a.tag))return true;
    const opt=all('.items .item,[role=listbox] [role=option]').find(n=>visible(n)&&text(n).split(/\n/)[0].trim()==='#'+a.tag);
    if(opt)opt.click();return getTags().includes(a.tag);
  }
  if(a.action==='ai-select'){
    const label='笔记含AI合成内容';
    if(all('.d-select .d-select-content,.d-select input').some(e=>visible(e)&&(text(e)+' '+(e.value||'')).includes(label)))return {ok:true};
    const opt=all('.d-option-name,[role=option],.d-option').find(e=>visible(e)&&text(e)===label);
    const picker=exact('.d-select-placeholder','添加内容类型声明')?.closest('.d-select');
    const target=opt||picker;
    if(!target)return {};
    target.scrollIntoView({block:'center'});const r=target.getBoundingClientRect();
    return {kind:opt?'option':'picker',x:r.x+r.width/2,y:r.y+r.height/2};
  }
  if(a.action==='check'){
    const shadow=document.querySelector('xhs-publish-btn');
    const bodyText=editor ? text(editor).replace(/#[^\s#]+\[话题\]#/gu,'').replace(/\s+/gu,'').trim() : '';
    return {name,title:title?.value,bodyText,tags:editor?getTags():[],imageCount,path,isPrivate:privacy().isPrivate===true,
      submitLabel:shadow?.getAttribute('submit-text')||text(exact('button','发布')),disabled:shadow?.getAttribute('submit-disabled')==='true',
      aiDeclared:all('.d-select .d-select-content,.d-select input').some(e=>visible(e)&&(text(e)+' '+(e.value||'')).includes('笔记含AI合成内容'))};
  }
  if(a.action==='receipt'){
    const notice=all('[role=alert],.d-message,.d-toast,[class*="toast"]').filter(visible).map(text).find(t=>t.length<=180&&/发布失败|未能发布|提交失败/.test(t));
    return {path,...(notice?{rejection:notice}:{}),success:/(?:^|\n)(?:恭喜你，?发布成功|发布成功|笔记发布成功|提交成功|笔记已提交审核)(?:[\s！!]|$)/.test(body)||/\/publish\/(?:success|publish-success)(?:\/|$)/.test(path),message:body.match(/(?:发布失败|发布成功|提交成功|笔记已提交审核|正在审核|请完成验证|请填写标题)/)?.[0]||''};
  }
}

