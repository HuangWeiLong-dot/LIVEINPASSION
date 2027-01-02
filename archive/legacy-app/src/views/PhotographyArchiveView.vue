<script setup>
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import gsap from 'gsap';
import albumContent from '../data/content/albums.json';
import { PHOTO_OWNER, photoDate, photoName } from '../data/photoUtils.js';
import { thumbUrl } from '../composables/useThumbnails.js';
import { useBrandOverlay } from '../composables/useBrandOverlay.js';

const route=useRoute();
const {visible:brandVisible}=useBrandOverlay();
const albums=computed(()=>(albumContent.albums||[]).filter(a=>a.kind==='photography'&&a.photos?.length&&personOf(a)!==PHOTO_OWNER));
function personOf(a){return a.person||String(a.r2Prefix||'').replace(/^photography\//,'');}
const activePerson=computed(()=>String(route.params.person||''));
const visibleAlbums=computed(()=>activePerson.value?albums.value.filter(a=>personOf(a)===activePerson.value):albums.value);
const photos=computed(()=>{
  const list=visibleAlbums.value.flatMap(a=>a.photos.map(p=>({
    key:String(a.id)+'/'+String(p.id||p.filename),src:p.src||p.fullSrc,fullSrc:p.fullSrc,
    author:a.name||personOf(a),person:personOf(a),name:photoName(p.filename),date:photoDate(p.filename),
    cover:p.id===a.coverPhotoId
  }))).filter(p=>p.src);
  const hero=list.findIndex(p=>p.cover);
  if(hero>0){const [p]=list.splice(hero,1);list.unshift(p);}
  return list;
});
const credit=computed(()=>visibleAlbums.value.length===1?visibleAlbums.value[0].name||personOf(visibleAlbums.value[0]):'Through Other Eyes');
const reduced=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const room=ref(null),wall=ref(null),ready=ref(false),entering=ref(true);
const thumbs=ref({}),loaded=ref(new Set());
let active=false,run=0,intro=null,flight=null,resizeTimer=0,oldOverflow=null;
const viewed=ref(-1),focusSource=ref(''),focusRect=ref({left:0,top:0,width:1,height:1}),focusImg=ref(null),shade=ref(null),focusCredit=ref(null),focusControls=ref(null);
const focusItem=computed(()=>photos.value[viewed.value]||null);
const focusOpen=computed(()=>viewed.value>=0);
let sourceEl=null,focusAspect=1,focusReady=false,closing=false,touchX=0;

const slots=[
  [4,2,6,2],[1,1,3,1],[4,1,3,1],[7,1,3,1],[10,1,3,1],
  [1,2,3,1],[10,2,3,1],[1,3,3,1],[10,3,3,1],
  [1,4,2,1],[3,4,3,1],[6,4,2,1],[8,4,3,1],[11,4,2,1]
];
function position(i){
  const p=slots[i];return p?{'--col':String(p[0]),'--row':String(p[1]),'--cols':String(p[2]),'--rows':String(p[3])}:{};
}
function tile(index){return wall.value?.querySelector('[data-photo-index="'+index+'"]');}
function imageOf(index){return tile(index)?.querySelector('img');}
function srcFor(p,i){return thumbs.value[p.key]||(i===0?p.src:'');}
function imageLoaded(p){const next=new Set(loaded.value);next.add(p.key);loaded.value=next;}
function prepareImages(){
  photos.value.forEach((p,i)=>{
    if(i===0||thumbs.value[p.key])return;
    thumbUrl(p.src,720).then(url=>{
      thumbs.value={...thumbs.value,[p.key]:url||p.src};
    }).catch(()=>{thumbs.value={...thumbs.value,[p.key]:p.src};});
  });
}
function containedRect(rect,aspect){
  const safe=aspect>0?aspect:1.5;
  const w=Math.min(rect.width,rect.height*safe),h=w/safe;
  return {left:rect.left+(rect.width-w)/2,top:rect.top+(rect.height-h)/2,width:w,height:h};
}
function originalRect(i){
  const img=imageOf(i),el=tile(i),r=(img||el)?.getBoundingClientRect();
  if(!r)return {left:innerWidth/2,top:innerHeight/2,width:1,height:1};
  const aspect=img?.naturalWidth&&img?.naturalHeight?img.naturalWidth/img.naturalHeight:focusAspect;
  return containedRect(r,aspect);
}
function destination(aspect=focusAspect){
  const mx=innerWidth<640?18:Math.max(45,innerWidth*.065),my=innerWidth<640?68:70;
  return containedRect({left:mx,top:my,width:Math.max(1,innerWidth-mx*2),height:Math.max(1,innerHeight-my*2)},aspect);
}
function clearIntro(){
  intro?.kill();intro=null;
  if(!wall.value)return;
  gsap.killTweensOf(wall.value);
  gsap.set(wall.value,{clearProps:'transform,transformOrigin,opacity,visibility'});
  const tiles=wall.value.querySelectorAll('.archive-window');
  gsap.killTweensOf(tiles);gsap.set(tiles,{clearProps:'opacity,visibility'});
}
function finishIntro(){
  clearIntro();ready.value=true;entering.value=false;
}
async function playIntro(){
  const token=++run;
  entering.value=true;ready.value=false;clearIntro();
  prepareImages();
  await nextTick();
  if(!active||token!==run)return;
  const image=imageOf(0);
  if(image&&!image.complete){
    await Promise.race([image.decode().catch(()=>{}),new Promise(r=>setTimeout(r,2000))]);
  }
  if(!active||token!==run)return;
  const panel=tile(0),host=wall.value;
  if(!panel||!host||reduced()){finishIntro();return;}
  const r=panel.getBoundingClientRect(),wr=host.getBoundingClientRect();
  const real=originalRect(0),left=real.left+real.width/2,top=real.top+real.height/2;
  const scale=Math.max(1.15,Math.min(innerWidth*.9/Math.max(1,real.width),innerHeight*.78/Math.max(1,real.height),5.5));
  const other=Array.from(host.querySelectorAll('.archive-window')).filter(el=>el!==panel);
  const cx=left-wr.left,cy=top-wr.top;
  gsap.set(host,{transformOrigin:cx+'px '+cy+'px',x:innerWidth/2-left,y:innerHeight/2-top,scale});
  gsap.set(panel,{opacity:1});gsap.set(other,{opacity:0});
  ready.value=true;
  intro=gsap.timeline({onComplete:()=>{if(active&&token===run)finishIntro();}});
  intro.to(host,{x:0,y:0,scale:1,duration:2.15,ease:'power3.inOut'},.45);
  const ordered=other.sort((a,b)=>{
    const ra=a.getBoundingClientRect(),rb=b.getBoundingClientRect();
    return Math.hypot(ra.x+ra.width/2-innerWidth/2,ra.y+ra.height/2-innerHeight/2)-Math.hypot(rb.x+rb.width/2-innerWidth/2,rb.y+rb.height/2-innerHeight/2);
  });
  intro.to(ordered,{opacity:1,duration:.85,stagger:.06,ease:'power2.out'},.95);
}
function revealHighRes(index,token){
  const p=photos.value[index],source=p?.src||p?.fullSrc;if(!source||source===focusSource.value)return;
  const img=new Image();
  img.onload=()=>{
    if(!focusOpen.value||viewed.value!==index||closing||token!==run)return;
    if(img.naturalWidth&&img.naturalHeight)focusAspect=img.naturalWidth/img.naturalHeight;
    focusSource.value=source;
  };
  img.src=source;
}
function hideChrome(){
  if(oldOverflow===null){oldOverflow=document.body.style.overflow;document.body.style.overflow='hidden';}
}
function showChrome(){
  if(oldOverflow!==null){document.body.style.overflow=oldOverflow;oldOverflow=null;}
}
async function openPhoto(index,event){
  if(entering.value||focusOpen.value||!photos.value[index])return;
  const image=imageOf(index);
  const p=photos.value[index];
  if(!image?.complete||!image.naturalWidth)return;
  sourceEl=event?.currentTarget||tile(index);
  focusAspect=image.naturalWidth/image.naturalHeight;
  focusRect.value=originalRect(index);
  focusSource.value=image.currentSrc||image.src||p.src;
  viewed.value=index;focusReady=false;closing=false;
  hideChrome();
  await nextTick();
  if(!focusImg.value||!shade.value){resetFocus();return;}
  const target=destination();
  gsap.set(focusImg.value,{...focusRect.value,opacity:1});
  gsap.set(shade.value,{opacity:0});
  gsap.set([focusCredit.value,focusControls.value].filter(Boolean),{opacity:0});
  if(reduced()){
    gsap.set(focusImg.value,target);gsap.set(shade.value,{opacity:1});gsap.set([focusCredit.value,focusControls.value].filter(Boolean),{opacity:1});focusReady=true;focusRect.value=target;revealHighRes(index,run);return;
  }
  flight=gsap.timeline({onComplete:()=>{focusReady=true;focusRect.value=target;revealHighRes(index,run);}});
  flight.to(shade.value,{opacity:1,duration:.65,ease:'power2.out'},0);
  flight.to(focusImg.value,{...target,duration:.85,ease:'power3.inOut'},0);
  flight.to([focusCredit.value,focusControls.value].filter(Boolean),{opacity:1,duration:.45,ease:'power2.out'},.65);
}
async function stepPhoto(delta){
  if(!focusReady||closing||photos.value.length<2)return;
  const next=(viewed.value+delta+photos.value.length)%photos.value.length;
  const nextImg=imageOf(next);if(!nextImg?.naturalWidth)return;
  focusReady=false;flight?.kill();
  await new Promise(resolve=>gsap.to(focusImg.value,{opacity:0,duration:reduced()?0:.18,onComplete:resolve,onInterrupt:resolve}));
  if(closing||!focusOpen.value)return;
  viewed.value=next;sourceEl=tile(next);focusAspect=nextImg.naturalWidth/nextImg.naturalHeight;focusSource.value=nextImg.currentSrc||nextImg.src||photos.value[next].src;
  focusRect.value=destination();await nextTick();
  if(!focusImg.value||closing)return;
  gsap.set(focusImg.value,focusRect.value);
  flight=gsap.to(focusImg.value,{opacity:1,duration:reduced()?0:.32,ease:'power2.out',onComplete:()=>{focusReady=true;revealHighRes(next,run);}});
}
function resetFocus(restore=true){
  flight?.kill();flight=null;closing=false;focusReady=false;
  const el=sourceEl;viewed.value=-1;focusSource.value='';sourceEl=null;
  showChrome();
  if(restore)nextTick(()=>el?.focus?.({preventScroll:true}));
}
function closeFocus(){
  if(!focusOpen.value||closing)return;
  closing=true;flight?.kill();flight=null;
  const index=viewed.value,target=originalRect(index);
  if(!focusImg.value||reduced()){resetFocus();return;}
  // Reverse the exact image flight toward its original window without relaying out the sheet.
  gsap.killTweensOf(focusImg.value);
  flight=gsap.timeline({onComplete:()=>resetFocus()});
  flight.to([focusCredit.value,focusControls.value].filter(Boolean),{opacity:0,duration:.15},0);
  flight.to(focusImg.value,{...target,duration:.7,ease:'power3.inOut'},0);
  flight.to(shade.value,{opacity:0,duration:.65,ease:'power2.inOut'},0);
}
function onKey(e){
  if(!focusOpen.value||document.documentElement.classList.contains('nav-curtain-open'))return;
  if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closeFocus();}
  else if(e.key==='ArrowLeft'){e.preventDefault();stepPhoto(-1);}
  else if(e.key==='ArrowRight'){e.preventDefault();stepPhoto(1);}
}
function touchStart(e){touchX=e.changedTouches[0]?.clientX||0;}
function touchEnd(e){const dx=(e.changedTouches[0]?.clientX||0)-touchX;if(Math.abs(dx)>55)stepPhoto(dx<0?1:-1);}
function onResize(){
  clearTimeout(resizeTimer);
  resizeTimer=setTimeout(()=>{
    if(entering.value)finishIntro();
    if(focusOpen.value&&focusImg.value&&focusReady&&!closing){focusRect.value=destination();gsap.set(focusImg.value,focusRect.value);}
  },130);
}
function start(){
  if(active)return;
  active=true;window.addEventListener('keydown',onKey,true);window.addEventListener('resize',onResize);
  prepareImages();
  if(!brandVisible.value)playIntro();
}
function stop(){
  active=false;run++;clearTimeout(resizeTimer);clearIntro();resetFocus(false);
  window.removeEventListener('keydown',onKey,true);window.removeEventListener('resize',onResize);
}
watch(activePerson,()=>{if(active){resetFocus(false);if(!brandVisible.value)playIntro();else prepareImages();}});
watch(brandVisible,v=>{if(!v&&active&&entering.value&&!ready.value)playIntro();});
onMounted(start);onActivated(start);onDeactivated(stop);onBeforeUnmount(stop);
</script>

<template>
  <main ref="room" class="archive-room" :class="{'is-entering':entering}" aria-label="Through Other Eyes photography archive">
    <div v-if="photos.length" ref="wall" class="archive-wall" :class="{'is-mosaic':photos.length===14,'is-ready':ready}" aria-label="Photographic contact sheet">
      <button v-for="(p,i) in photos" :key="p.key" class="archive-window" :class="{'is-hero':i===0,'is-loaded':loaded.has(p.key),'is-focused':viewed===i}"
        :data-photo-index="i" :style="position(i)" type="button" :aria-label="p.author+' · '+(p.name||'Photograph')" @click="openPhoto(i,$event)">
        <img v-if="srcFor(p,i)" :src="srcFor(p,i)" :alt="p.author+' photograph'" :fetchpriority="i===0?'high':'auto'" decoding="async" draggable="false" @load="imageLoaded(p)">
      </button>
    </div>
    <div v-else class="archive-empty">No photographs available.</div>
    <div v-if="photos.length" class="archive-credit" :class="{'is-ready':!entering}">
      <span>{{credit}}</span><span>{{String(photos.length).padStart(2,'0')}}</span>
    </div>
    <Teleport to="body">
      <div v-if="focusItem" class="archive-viewer" role="dialog" aria-modal="true" :aria-label="focusItem.author+' photograph'" @touchstart.passive="touchStart" @touchend.passive="touchEnd">
        <div ref="shade" class="archive-shade" @click="closeFocus"></div>
        <img ref="focusImg" class="archive-focus-image" :src="focusSource" :alt="focusItem.author+' photograph'" :style="{left:focusRect.left+'px',top:focusRect.top+'px',width:focusRect.width+'px',height:focusRect.height+'px'}" draggable="false">
        <div ref="focusCredit" class="archive-focus-credit"><span>{{focusItem.author}}</span><span v-if="focusItem.date">{{focusItem.date}}</span></div>
        <div ref="focusControls" class="archive-viewer-controls">
          <button class="archive-close" type="button" aria-label="Close photograph" @click="closeFocus">×</button>
          <button class="archive-prev" type="button" aria-label="Previous photograph" @click="stepPhoto(-1)">‹</button>
          <button class="archive-next" type="button" aria-label="Next photograph" @click="stepPhoto(1)">›</button>
        </div>
      </div>
    </Teleport>
  </main>
</template>

<style scoped>
.archive-room{position:relative;min-height:100svh;overflow:hidden;padding:76px clamp(20px,4.7vw,84px) 38px;background:var(--bg);color:var(--text-primary)}
.archive-wall{width:100%;max-width:1540px;margin:0 auto;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:clamp(9px,1.05vw,20px);opacity:0;will-change:transform;transform-origin:center}
.archive-wall.is-ready{opacity:1}
.archive-wall.is-mosaic{grid-template-columns:repeat(12,minmax(0,1fr));grid-template-rows:repeat(4,minmax(0,1fr));height:min(calc(100svh - 156px),740px);min-height:420px}
.archive-window{padding:2px;background:transparent;border:1px solid transparent;min-width:0;min-height:0;position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden;cursor:pointer;outline:none;aspect-ratio:4/3;transition:border-color .25s ease}
.archive-wall.is-mosaic .archive-window{grid-column:var(--col)/span var(--cols);grid-row:var(--row)/span var(--rows);aspect-ratio:auto}
.archive-window img{width:auto;height:auto;max-width:100%;max-height:100%;object-fit:contain;display:block;opacity:0;transition:opacity .45s ease,box-shadow .25s ease;pointer-events:none;box-shadow:0 0 0 1px color-mix(in srgb,var(--text-primary) 14%,var(--bg))}
.archive-window.is-loaded img{opacity:1}
.archive-window:hover img,.archive-window:focus-visible img{box-shadow:0 0 0 1px color-mix(in srgb,var(--text-primary) 62%,var(--bg))}
.archive-window.is-focused img{opacity:0!important;transition:none}
.archive-room.is-entering .archive-window{pointer-events:none}
.archive-credit{max-width:1540px;margin:20px auto 0;display:flex;justify-content:space-between;align-items:center;font:10px/1.4 'JetBrains Mono',monospace;text-transform:uppercase;letter-spacing:.15em;color:var(--text-secondary);opacity:0;transition:opacity .75s ease}
.archive-credit.is-ready{opacity:.75}
.archive-empty{position:absolute;inset:0;display:grid;place-items:center;font:12px 'JetBrains Mono',monospace;color:var(--text-secondary)}
.archive-viewer{position:fixed;inset:0;z-index:40000;overflow:hidden;touch-action:pan-y;isolation:isolate}
.archive-shade{position:absolute;inset:0;background:var(--bg);opacity:0}
.archive-focus-image{position:absolute;display:block;object-fit:contain;max-width:none;max-height:none;will-change:top,left,width,height,opacity;pointer-events:none}
.archive-focus-credit{position:absolute;bottom:24px;left:50%;transform:translateX(-50%);display:flex;gap:14px;color:var(--text-secondary);font:10px 'JetBrains Mono',monospace;letter-spacing:.12em;white-space:nowrap;text-transform:uppercase;opacity:0;pointer-events:none}
.archive-viewer-controls{position:absolute;inset:0;opacity:0;pointer-events:none}
.archive-viewer-controls button{position:absolute;background:none;border:0;color:var(--text-primary);padding:8px 14px;font:28px/1 'Oswald',sans-serif;opacity:.45;cursor:pointer;pointer-events:auto;transition:opacity .2s}
.archive-viewer-controls button:hover,.archive-viewer-controls button:focus-visible{opacity:1}
.archive-close{top:18px;right:24px;font-size:24px!important}
.archive-prev{top:50%;left:12px;transform:translateY(-50%)}
.archive-next{top:50%;right:12px;transform:translateY(-50%)}
:global(body:has(.archive-room.is-entering) #header),:global(body:has(.archive-viewer) #header){opacity:0!important;visibility:hidden!important;pointer-events:none!important}
@media(max-width:900px){.archive-wall.is-mosaic{grid-template-columns:repeat(4,minmax(0,1fr));grid-template-rows:none;height:auto;min-height:0}.archive-wall.is-mosaic .archive-window{grid-column:auto;grid-row:auto;aspect-ratio:4/3}.archive-wall.is-mosaic .archive-window.is-hero{grid-column:span 2;grid-row:span 2;aspect-ratio:auto}.archive-room{padding:68px 20px 34px}}
@media(max-width:580px){.archive-wall,.archive-wall.is-mosaic{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.archive-wall.is-mosaic .archive-window.is-hero{grid-column:span 2;grid-row:auto;aspect-ratio:4/3}.archive-room{padding:65px 12px 24px}.archive-credit{margin-top:12px;font-size:9px}.archive-focus-credit{bottom:18px;font-size:9px}.archive-viewer-controls button{padding:8px}.archive-close{right:12px}.archive-prev{left:0}.archive-next{right:0}}
@media(prefers-reduced-motion:reduce){.archive-window,.archive-window img,.archive-credit{transition:none}}
</style>