(() => {
  const motionQuery=matchMedia('(prefers-reduced-motion: reduce)');
  const allowed=()=>!motionQuery.matches&&!document.hidden;
  const active=new Set();
  function animate(node,frames,ms,id){
    if(!node?.isConnected||!allowed())return;
    for(const previous of node.getAnimations()){
      if(previous.id===id)previous.cancel();
    }
    const animation=node.animate(frames,{id,duration:ms,easing:'cubic-bezier(.2,.8,.25,1)'});
    active.add(animation);
    const forget=()=>active.delete(animation);
    animation.finished.then(forget,forget);
    return animation;
  }
  function stopHiddenMotion(){
    if(!allowed())for(const animation of active)animation.cancel();
  }
  motionQuery.addEventListener('change',stopHiddenMotion);
  document.addEventListener('visibilitychange',stopHiddenMotion);
  function shake(node){animate(node,[0,-7,6,-4,3,0].map(x=>({transform:'translateX('+x+'px)'})),270,'dealer-shake');}
  function enter(node){animate(node,[{opacity:.65},{opacity:1}],160,'dealer-view');}
  function reveal(node){animate(node,[{opacity:.55},{opacity:1}],150,'dealer-disclosure');}
  function updated(){const node=document.getElementById('workspace-main');animate(node,[{boxShadow:'inset 0 2px #5277ea'},{boxShadow:'inset 0 0 transparent'}],320,'dealer-status');}
  let threeModule;
  async function particles(canvas,fire=false){
    if(!canvas||!allowed())return;
    try{
      threeModule??=import('./vendor/three/three.module.js');
      const T=await threeModule;
      if(!canvas.isConnected||!allowed())return;
      const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:false,powerPreference:'low-power'});
      const width=Math.max(1,canvas.clientWidth),height=Math.max(1,canvas.clientHeight);
      renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));renderer.setSize(width,height,false);
      const scene=new T.Scene(),camera=new T.PerspectiveCamera(42,width/height,.1,20);camera.position.z=4;
      const count=fire?82:52,positions=new Float32Array(count*3);
      for(let i=0;i<count;i++){const t=i/count,phi=i*2.39996,r=Math.sqrt(1-(2*t-1)**2);
        positions.set([Math.cos(phi)*r,(2*t-1)*.84,Math.sin(phi)*r],i*3);}
      const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(positions,3));
      const material=new T.PointsMaterial({color:fire?0xf15a32:0x5277e8,size:fire?.065:.072,transparent:true});
      const cloud=new T.Points(geometry,material);scene.add(cloud);
      const start=performance.now(),duration=fire?780:1080;
      function close(){geometry.dispose();material.dispose();renderer.dispose();renderer.forceContextLoss();canvas.style.opacity='0';}
      function frame(now){
        if(!canvas.isConnected||!allowed()){close();return;}
        const t=Math.min(1,(now-start)/duration);cloud.rotation.set(.22+t*.5,t*1.5,.18);
        cloud.scale.setScalar(fire?.35+2*t:1);material.opacity=fire?1-t:Math.min(1,(1-t)*5);renderer.render(scene,camera);
        if(t<1)requestAnimationFrame(frame);else close();
      }
      requestAnimationFrame(frame);
    }catch{/* The form and the confirmation stay available without a graphics context. */}
  }
  function fire(){
    ElementPlus.ElNotification({type:'success',message:'无限火力已开启',duration:2500});
    if(!allowed())return;const canvas=document.createElement('canvas');canvas.className='fire-particles';canvas.setAttribute('aria-hidden','true');
    document.body.append(canvas);particles(canvas,true);setTimeout(()=>canvas.remove(),2200);
  }
  window.DealerMotion={shake,enter,reveal,updated,particles,fire};
  function status(value){
    const node=document.getElementById('hover-address');if(!node)return;
    let display='';try{const url=new URL(value);if(['http:','https:'].includes(url.protocol))display=url.origin+url.pathname;}catch{}
    node.textContent=display;node.hidden=!display;
  }
  const link=e=>e.target?.closest?.('a[href]');
  for(const event of ['pointerover','focusin'])document.addEventListener(event,e=>status(link(e)?.href));
  for(const event of ['pointerout','focusout'])document.addEventListener(event,e=>{if(link(e))status(e.relatedTarget?.closest?.('a[href]')?.href);});
  window.addEventListener('hashchange',()=>status(''));window.addEventListener('blur',()=>status(''));
  window.desktop?.onLinkHover?.(status);
})();
