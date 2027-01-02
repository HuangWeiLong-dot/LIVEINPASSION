// Route handoff: the actual selected navigation element becomes a travelling
// square, then opens a window on the incoming page's real focal element.
// No whole-page bitmap capture is needed for the WebGL landing scenes.
import { nextTick, shallowRef } from 'vue';
import { echoEngineRef } from './useEchoesEngine.js';

export const sharedFlight = shallowRef(null);
export const LOCAL_TRANSITION_SPEED=.84;
let sequence=0,skipOnce=false,pendingSource=null,lastClick=null;
const pageAnchors=new Map();
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
const validRect=r=>r&&Number.isFinite(r.x??r.left)&&Number.isFinite(r.y??r.top)&&r.width>1&&r.height>1;
function asRect(rect){
  if(!validRect(rect))return null;
  return {x:rect.x??rect.left,y:rect.y??rect.top,width:rect.width,height:rect.height};
}
function visibleRect(element){
  if(!element?.isConnected)return null;
  const r=asRect(element.getBoundingClientRect());
  if(!r||r.x+r.width<=0||r.y+r.height<=0||r.x>=innerWidth||r.y>=innerHeight)return null;
  return r;
}
function centerRect(rect,w,h){
  return {x:rect.x+(rect.width-w)/2,y:rect.y+(rect.height-h)/2,width:w,height:h};
}
function firstRect(selectors){
  for(const selector of selectors){
    for(const element of document.querySelectorAll(selector)){
      const rect=visibleRect(element);if(rect)return rect;
    }
  }
  return null;
}
function viewportAnchor(){
  return {x:innerWidth/2-24,y:innerHeight/2-24,width:48,height:48};
}
function canvasAnchor(selectors,w=.28,h=.28){
  const rect=firstRect(selectors);
  return rect?centerRect(rect,Math.min(rect.width*w,innerWidth*.7),Math.min(rect.height*h,innerHeight*.7)):null;
}
let echoFocalId=0,echoFocalEngine=null,echoFocalSlug=null,echoFocalSince=0,echoFocalRetargeted=false;
function echoAnchor(prepare=false){
  const engine=echoEngineRef.value,base=visibleRect(engine?.canvas);
  if(!base||!engine?.planes?.length||engine.mode!=='layout')return null;
  const W=base.width,H=base.height,metrics=prepare?engine.metrics():null;
  const candidates=engine.planes.flatMap(p=>{
    if(!p.active||!p.work?.slug||!p.textureUrl)return [];
    const u=p.material?.uniforms;
    if(!prepare&&(!p.baseTex||!p.mesh?.visible||u?.uAlpha?.value<=.05||u?.uReveal?.value<=.05))return [];
    const r=prepare?engine.layoutRect(p.index,engine.scroll.current,metrics):p.rect;
    if(!r||r.w<=20||r.h<=20)return [];
    const x=r.x+(prepare?0:p.offsetX),y=r.y+(prepare?0:p.offsetY);
    const coverage=Math.max(0,Math.min(W,x+r.w/2)-Math.max(0,x-r.w/2))*Math.max(0,Math.min(H,y+r.h/2)-Math.max(0,y-r.h/2))/(r.w*r.h);
    if(coverage<.88||Math.abs(x-W/2)>W*.32)return [];
    const score=Math.hypot((x-W/2)/W,(y-H/2)/H)+(1-coverage)*2;
    const status=engine.cache?.map?.get(p.textureUrl)?.status;
    return [{p,x,y,r,score,failed:status==='error',ready:status==='ready'}];
  }).sort((a,b)=>a.score-b.score);
  let focus=candidates[0];
  if(prepare){
    const id=sharedFlight.value?.id;
    if(echoFocalId!==id||echoFocalEngine!==engine){
      echoFocalId=id;echoFocalEngine=engine;echoFocalSlug=null;echoFocalSince=performance.now();echoFocalRetargeted=false;
    }
    // Choose once from real central layout geometry, even if its texture
    // has not arrived. Do not switch to whichever edge card downloaded first.
    const locked=candidates.find(c=>c.p.work.slug===echoFocalSlug&&!c.failed);
    const ready=candidates.find(c=>c.ready);
    focus=locked||ready||candidates.find(c=>!c.failed);
    // Give the intended cover a short head start. If it stalls, use one
    // already decoded central cover instead of holding the visitor hostage.
    if(locked&&!locked.ready&&ready&&!echoFocalRetargeted&&performance.now()-echoFocalSince>=1400){
      focus=ready;echoFocalRetargeted=true;
    }
    if(!focus)return candidates.length?{kind:'echoes-unavailable'}:null;
    echoFocalSlug=focus.p.work.slug;
  }
  if(!focus)return null;
  const painted=!prepare||engine.pinPageFocal(focus.p);
  const r=painted&&prepare?focus.p.rect:focus.r;
  const x=painted&&prepare?r.x:focus.x,y=painted&&prepare?r.y:focus.y;
  return {x:base.x+x-r.w/2,y:base.y+y-r.h/2,width:r.w,height:r.h,photo:focus.p.work.slug,kind:painted?'echoes-card':'echoes-card-pending'};
}
const detailDecode=new WeakMap();
function echoDetailAnchor() {
  const img=document.querySelector('.bd-narrow-wrap .bd-media__inner img');
  if(img){
    const r=visibleRect(img);
    if(r){
      let state=detailDecode.get(img);
      if(!state||state.src!==img.currentSrc){
        state={src:img.currentSrc,ready:false};detailDecode.set(img,state);
        img.decode().then(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{state.ready=img.naturalWidth>0;}))).catch(()=>{});
      }
      return {...r,kind:state.ready?'echo-detail-cover':'echo-detail-cover-pending'};
    }
  }
  const engine=echoEngineRef.value,base=visibleRect(engine?.canvas),hero=engine?.heroPlane;
  if(!base||engine?.mode!=='single'||!hero?.work)return null;
  const slug=decodeURIComponent(location.pathname.split('/').filter(Boolean).at(-1)||'');
  if(hero.work.slug!==slug)return null;
  const r=engine.heroRect(),ready=engine.heroPageReady(hero);
  return {x:base.x+r.x-r.w/2,y:base.y+r.y-r.h/2,width:r.w,height:r.h,photo:slug,kind:ready?'echo-detail-cover':'echo-detail-cover-pending'};
}
let homeFocalFlight=0,homeFocalKind=null;
function homeAnchor(prepare=false){
  const wall=document.querySelector('.cb3.is-ready .wall-frame');
  const candidates=[
    {kind:'home-lamp',rect:firstRect(['.props .hardware-ready .lamp-focal'])},
    {kind:'home-board',rect:wall&&Number(getComputedStyle(wall).opacity)>.95?firstRect(['.cb3.is-ready .archive-frame-trim']):null},
    {kind:'home-computer',rect:firstRect(['.screen-layer.hardware-ready .screen'])},
    {kind:'home-turntable',rect:firstRect(['.props .hardware-ready .deck-focal'])},
  ];
  const flight=sharedFlight.value;
  let choice;
  if(prepare&&flight?.name==='home'&&!flight.boot){
    if(homeFocalFlight!==flight.id){
      homeFocalFlight=flight.id;homeFocalKind=candidates[Math.floor(Math.random()*candidates.length)].kind;
    }
    choice=candidates.find(c=>c.kind===homeFocalKind);
    if(!choice?.rect&&document.querySelector('.cb3.is-failed')&&homeFocalKind==='home-board'){
      choice=candidates.find(c=>c.rect);if(choice)homeFocalKind=choice.kind;
    }
  }else{
    const ready=candidates.filter(c=>c.rect);
    choice=ready[Math.floor(Math.random()*ready.length)];
  }
  if(!choice?.rect)return null;
  const r=choice.rect;
  // A few CSS pixels of breathing room around projected silhouettes, never
  // a percentage of an unrelated viewport. The screen itself is exact.
  const pad=choice.kind==='home-computer'?0:Math.max(2,Math.min(5,Math.min(r.width,r.height)*.015));
  return {x:r.x-pad,y:r.y-pad,width:r.width+pad*2,height:r.height+pad*2,kind:choice.kind};
}
// Components with 3D scenes may provide the actual projected object bounds.
export function registerPageAnchor(name,getRect){
  pageAnchors.set(name,getRect);
  return ()=>{if(pageAnchors.get(name)===getRect)pageAnchors.delete(name);};
}
function resolveAnchor(name,prepare=false){
  try{const raw=pageAnchors.get(name)?.(prepare);const custom=asRect(raw);if(custom)return {...custom,kind:raw.kind||name+'-projected',shape:raw.shape,points:raw.points,word:raw.word,photo:raw.photo};}catch{}
  let rect=null,kind=name;
  if(name==='home'){return homeAnchor(prepare);}
  else if(name==='me'){return null;}
  else if(name==='echo-detail'){return echoDetailAnchor();}
  else if(name==='echoes'){return echoAnchor(prepare);}
  else if(name==='reverie'){rect=canvasAnchor(['.reverie-gl'],.34,.36)||firstRect(['.reverie-static h1']);kind='reverie-fragment';}
  else if(name==='life'||name==='life-archive'){
    const base=firstRect(['.lm-canvas','.matrix-boot-surface','.matrix-page']);
    if(base){const aspect=base.width/base.height,half=7.4/Math.min(1,aspect*1.04),px=base.height/(half*2),extent=.69;
      const width=2*extent*Math.sqrt(2)*px,height=2*extent*Math.sqrt(8/3)*px;
      rect=centerRect(base,width,height);
      return {...rect,kind:'life-hexagon-fallback',shape:'hexagon',points:[{x:.5,y:0},{x:1,y:.25},{x:1,y:.75},{x:.5,y:1},{x:0,y:.75},{x:0,y:.25}]};
    }
  }
  else if(name==='photography'){return null;}
  else if(name?.startsWith('photography')){rect=canvasAnchor(['.ph-grid-box','.ph-grid-canvas','.ph-atlas-layer','.ph-catalog'],.23,.30);kind='photography-window';}
  else if(name==='me-gallery'){rect=firstRect(['.memory-tile'])||canvasAnchor(['.memory-space'],.13,.17);kind='gallery-photo';}
  else if(name==='gallery'){rect=firstRect(['.win--filled'])||canvasAnchor(['.win-wall'],.20,.20);kind='gallery-photo';}
  return rect?{...rect,kind}:null;
}
function normalizeTarget(rect){
  const r=rect||{...viewportAnchor(),kind:'viewport'};
  if(r.shape==='hexagon'){
    const fit=Math.min(1,innerWidth*.95/r.width,innerHeight*.95/r.height);
    return {kind:r.kind,x:clamp(r.x+r.width/2,12,innerWidth-12),y:clamp(r.y+r.height/2,12,innerHeight-12),width:r.width*fit,height:r.height*fit,shape:r.shape,points:r.points,word:r.word,photo:r.photo};
  }
  // A viewport intersection is the real visible focal extent. Do not shrink
  // large portraits/photos to an arbitrary percentage or shift their center.
  const x0=clamp(r.x,0,innerWidth-2),y0=clamp(r.y,0,innerHeight-2);
  const x1=clamp(r.x+r.width,x0+2,innerWidth),y1=clamp(r.y+r.height,y0+2,innerHeight);
  return {kind:r.kind,x:(x0+x1)/2,y:(y0+y1)/2,width:x1-x0,height:y1-y0,shape:r.shape,points:r.points,word:r.word,photo:r.photo};
}
function capture(element,label=null){
  const rect=visibleRect(element);
  if(!rect)return null;
  const style=getComputedStyle(element);
  const labelText=label??element.innerText?.trim().replace(/\s+/g,' ')??'';
  let textRect=rect;
  if(labelText&&labelText.length<36){
    const range=document.createRange();range.selectNodeContents(element);
    const actual=asRect(range.getBoundingClientRect());if(actual)textRect=actual;
  }
  const text=labelText.length<=35?labelText:'';
  const scale=element.offsetWidth>0?rect.width/element.offsetWidth:1;
  return {x:textRect.x+textRect.width/2,y:textRect.y+textRect.height/2,
    text, font:style.fontFamily,fontSize:clamp(parseFloat(style.fontSize)*scale||20,10,90),
    weight:style.fontWeight,spacing:style.letterSpacing,color:style.color,
    navigation:!!element.closest('.orbit-wheel,.nav-curtain')};
}
export function prepareSharedNavigation(element,label){
  pendingSource={capture:capture(element,label),at:performance.now()};
}
export function prepareSharedGeometry(rect){
  const r=asRect(rect);if(!r)return;
  pendingSource={at:performance.now(),capture:{x:r.x+r.width/2,y:r.y+r.height/2,text:'',navigation:false}};
}
function sourceFor(from){
  const now=performance.now();
  const explicit=pendingSource&&now-pendingSource.at<1200?pendingSource.capture:null;
  pendingSource=null;
  if(explicit){lastClick=null;return explicit;}
  if(lastClick&&now-lastClick.at<700&&lastClick.capture){const result=lastClick.capture;lastClick=null;return result;}
  lastClick=null;
  const rect=resolveAnchor(from.name)||viewportAnchor();
  return {x:rect.x+rect.width/2,y:rect.y+rect.height/2,text:'',navigation:false};
}
function resetFooterDrawer(){
  const root=document.documentElement;
  root.style.setProperty('--footer-reveal','0px');
  root.classList.remove('footer-revealed');
}
export function prefersReducedMotion(){
  return typeof window!=='undefined'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
// Spatial theme reveal: the selected square is the boundary between the old
// and new themes, not an opaque wipe. One frozen previous frame and the live
// new frame stay perfectly registered as the thin square travels outward/inward.
let themeTransitionActive=false;
export async function runThemeTransition(swap,origin=null,expand=true){
  if(themeTransitionActive)return;
  if(prefersReducedMotion()||typeof document.startViewTransition!=='function'){await swap();return;}
  themeTransitionActive=true;
  const doc=document.documentElement;
  const x=clamp(origin?.x??innerWidth/2,0,innerWidth),y=clamp(origin?.y??innerHeight/2,0,innerHeight);
  const extent=Math.max(x,innerWidth-x,y,innerHeight-y)+4;
  const small=3.5;
  const clip=r=>`inset(${y-r}px ${innerWidth-x-r}px ${innerHeight-y-r}px ${x-r}px)`;
  const from=expand?small:extent,to=expand?extent:small;
  const frameEl=document.createElement('div');frameEl.className='theme-transition-frame';frameEl.setAttribute('aria-hidden','true');
  Object.assign(frameEl.style,{position:'fixed',inset:'0',zIndex:'90001',pointerEvents:'auto',viewTransitionName:'theme-frame',background:'rgba(0,0,0,.001)'});
  // CSS paints the same one-pixel, square, theme-ink border as the local aperture.
  doc.style.setProperty('--theme-frame-ink',getComputedStyle(doc).getPropertyValue('--text-primary').trim()||'#fff');
  doc.style.setProperty('--theme-old-z',expand?'1':'2');doc.style.setProperty('--theme-new-z',expand?'2':'1');
  // Set the initial clip and the native pseudo-element animation BEFORE the
  // capture. Waiting until vt.ready to attach WAAPI can expose one full new frame.
  const themeVars={
    '--theme-clip-from':clip(from),'--theme-clip-to':clip(to),
    '--theme-old-clip':expand?'none':clip(from),'--theme-new-clip':expand?clip(from):'none',
    '--theme-old-animation':expand?'none':'theme-square-clip','--theme-new-animation':expand?'theme-square-clip':'none',
    '--theme-origin-x':`${x}px`,'--theme-origin-y':`${y}px`,'--theme-radius-from':`${from}px`,'--theme-radius-to':`${to}px`,
  };
  for(const [name,value] of Object.entries(themeVars))doc.style.setProperty(name,value);
  doc.dataset.themeTransition='preparing';document.body.append(frameEl);
  let applied=false;
  try{
    await nextTick();
    const vt=document.startViewTransition(async()=>{
      doc.dataset.themeTransition='capture';await swap();applied=true;await nextTick();
    });
    await vt.ready;
    doc.dataset.themeTransition=expand?'expand':'contract';
    await vt.finished;
  }catch{if(!applied)await swap();}
  finally{frameEl.remove();delete doc.dataset.themeTransition;for(const name of ['--theme-frame-ink','--theme-old-z','--theme-new-z',...Object.keys(themeVars)])doc.style.removeProperty(name);themeTransitionActive=false;}
}
// Initial document entry uses the same aperture renderer as route navigation,
// but starts covered in black; there is no departure or travelling word.
export function beginInitialPageReveal(name){
  if(prefersReducedMotion())return 0;
  const id=++sequence;
  sharedFlight.value={id,phase:'boot-cover',boot:true,source:{x:innerWidth/2,y:innerHeight/2,text:''},name,target:null};
  return id;
}
function initialAnchor(name){
  if(name==='home'){
    const el=document.querySelector('.room .home-wordmark');
    if(el&&Number(getComputedStyle(el).opacity)>.9){
      const r=visibleRect(el);if(r){
        // Tight glyph window rather than the full line box (which can include
        // the lower edge of the archive board above the wordmark).
        const style=getComputedStyle(el),ctx=document.createElement('canvas').getContext('2d');
        if(ctx){
          ctx.font=`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const m=ctx.measureText(el.textContent||'');
          const fontH=(m.fontBoundingBoxAscent||0)+(m.fontBoundingBoxDescent||0);
          if(fontH&&m.actualBoundingBoxAscent){
            const baseline=r.y+(r.height-fontH)/2+m.fontBoundingBoxAscent;
            return {x:r.x,y:baseline-m.actualBoundingBoxAscent,width:r.width,height:m.actualBoundingBoxAscent+m.actualBoundingBoxDescent,kind:'home-wordmark',word:el.textContent};
          }
        }
        return {...r,kind:'home-wordmark',word:el.textContent};
      }
    }
    return null;
  }
  if(name==='me'&&!document.querySelector('.me-portrait.is-visible,.me-planar-portrait.is-visible'))return null;
  return resolveAnchor(name,true);
}
const strictFocals={me:'me-portrait',photography:'photography-photo','me-gallery':'gallery-selfie',reverie:'reverie-word',life:'life-hexagon',echoes:'echoes-card','echo-detail':'echo-detail-cover'};
async function waitForActualFocal(id,name){
  const kind=strictFocals[name];
  // Keep the existing closed aperture alive while the page downloads.
  // In the exceptional case of a failed asset, reveal the real page without
  // inventing a small center crop or leaving a permanent black screen.
  const echoEntry=name==='echoes'||name==='echo-detail';
  const until=performance.now()+(echoEntry?5000:45000);
  while(sharedFlight.value?.id===id&&sharedFlight.value.phase!=='reveal-page'){
    const rect=resolveAnchor(name,true);
    if((name==='home'&&rect?.kind?.startsWith('home-'))||(kind&&rect?.kind===kind))return rect;
    if((name==='echoes'||name==='echo-detail')&&rect?.kind===kind+'-pending'){
      const target=normalizeTarget(rect),previous=sharedFlight.value.target;
      if(sharedFlight.value.phase!=='focus-wait'||previous?.photo!==target.photo||Math.abs(previous.x-target.x)>4||Math.abs(previous.y-target.y)>4||Math.abs(previous.width-target.width)>4||Math.abs(previous.height-target.height)>4){
        sharedFlight.value={...sharedFlight.value,phase:'focus-wait',target};
      }
    }
    if(rect?.kind==='photography-unavailable'||rect?.kind==='echoes-unavailable')return null;
    if((name==='me'&&document.querySelector('.me-particle-page[data-portrait-unavailable="true"]'))||(name==='photography'&&document.querySelector('.ph-empty'))||performance.now()>=until)return null;
    await wait(100);
  }
  return null;
}
function arriveAtFocal(id,phase,rect){
  if(sharedFlight.value?.id!==id||sharedFlight.value.phase==='reveal-page')return;
  sharedFlight.value={...sharedFlight.value,phase:rect?phase:'reveal-page',target:rect?normalizeTarget(rect):null};
}
export async function revealInitialPage(id,name){
  if(!id)return;
  await nextTick();await frame();await frame();
  const expected={home:'home-wordmark',echoes:'echoes-card','echo-detail':'echo-detail-cover',life:'life-hexagon',photography:'photography-photo',reverie:'reverie-word','me-gallery':'gallery-selfie',me:'me-portrait'}[name];
  if(strictFocals[name]){
    const rect=await waitForActualFocal(id,name);
    arriveAtFocal(id,'boot-arrive',rect);
    while(sharedFlight.value?.id===id)await wait(50);
    return;
  }
  let rect=null;
  for(let i=0;i<24;i++){
    if(sharedFlight.value?.id!==id)return;
    const candidate=initialAnchor(name);if(candidate)rect=candidate;
    if(rect&&(!expected||rect.kind===expected))break;
    await wait(50);
  }
  if(sharedFlight.value?.id!==id)return;
  arriveAtFocal(id,'boot-arrive',rect);
  for(let i=0;i<70&&sharedFlight.value?.id===id;i++)await wait(40);
  if(sharedFlight.value?.id===id)completeSharedFlight(id);
}
export function completeSharedFlight(id){
  if(sharedFlight.value?.id===id){if(sharedFlight.value.name==='echoes')echoEngineRef.value?.releasePageFocal?.();sharedFlight.value=null;}
}
export function skipNextPageTransition(){
  skipOnce=true;
  pendingSource=null;
  if(sharedFlight.value)completeSharedFlight(sharedFlight.value.id);
}
const readingFlow=['life','life-archive'];
const photographyFlow=['photography','photography-person','photography-undeveloped','photography-undeveloped-person'];
function within(flow,to,from){return flow.includes(to.name)&&flow.includes(from.name);}
export function installPageTransition(router){
  document.addEventListener('keydown',event=>{
    const flight=sharedFlight.value;
    if(event.key==='Escape'&&flight?.phase==='focus-wait'&&['echoes','echo-detail'].includes(flight.name)){
      event.preventDefault();event.stopImmediatePropagation();arriveAtFocal(flight.id,'arrive',null);
    }
  },true);
  document.addEventListener('click',event=>{
    if(event.button!==0||event.defaultPrevented||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    const element=event.target?.closest?.('a[href],button');
    if(!element)return;
    if(element.tagName==='A'){
      const url=new URL(element.href,location.href);
      if(url.origin!==location.origin||element.target==='_blank')return;
    }
    lastClick={at:performance.now(),capture:capture(element)};
  },true);
  router.beforeEach(async(to,from)=>{
    if(!from.name)return true;
    if(skipOnce){skipOnce=false;pendingSource=null;lastClick=null;resetFooterDrawer();return true;}
    if(to.fullPath===from.fullPath){pendingSource=null;return true;}
    if(prefersReducedMotion()||within(readingFlow,to,from)||within(photographyFlow,to,from)){
      resetFooterDrawer();return true;
    }
    // Start lazy route chunks during the existing departure animation. Vue
    // Router reuses the browser's in-flight module, so no second fetch occurs.
    for(const record of to.matched){
      const load=record.components?.default;
      if(typeof load==='function'&&!load.render&&!load.setup){
        try{Promise.resolve(load()).catch(()=>{});}catch{}
      }
    }
    if(sharedFlight.value?.name==='echoes')echoEngineRef.value?.releasePageFocal?.();
    const id=++sequence,source=sourceFor(from);
    sharedFlight.value={id,phase:'depart',source,destination:to.fullPath,name:to.name,target:null};
    // Capture and depart while the old page is still mounted.
    await wait(Math.ceil(310/LOCAL_TRANSITION_SPEED));
    resetFooterDrawer();
    return true;
  });
  router.onError(()=>{if(sharedFlight.value)completeSharedFlight(sharedFlight.value.id);});
  router.afterEach(async(to,from,failure)=>{
    const flight=sharedFlight.value;
    if(!flight||flight.destination!==to.fullPath)return;
    if(failure){completeSharedFlight(flight.id);return;}
    await nextTick();await frame();await frame();
    if(sharedFlight.value?.id!==flight.id)return;
    if(strictFocals[to.name]||to.name==='home'){
      const rect=await waitForActualFocal(flight.id,to.name);
      arriveAtFocal(flight.id,'arrive',rect);
      return;
    }
    let rect=resolveAnchor(to.name,true);
    // WebGL entry may need its first frame; bound waiting, never lock routing.
    if(!rect){for(let i=0;i<4&&!rect;i++){await frame();rect=resolveAnchor(to.name,true);}}
    if(sharedFlight.value?.id!==flight.id)return;
    arriveAtFocal(flight.id,'arrive',rect);
  });
}
