<script setup>
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Quaternion, Vector3 } from 'three';
import { gsap } from 'gsap';
import { createGalleryColorReveal } from '../utils/galleryColorReveal.js';
import { mePhotoByName } from '../data/mePhotos.js';
import { extractDateFromFilename, useMeGallery } from '../composables/useMeGallery.js';
import { clearBlockCursorHot, setBlockCursorHot } from '../composables/useBlockCursor.js';
import MePhotoLightbox from '../components/MePhotoLightbox.vue';
import { thumbUrl } from '../composables/useThumbnails.js';
import { registerPageAnchor, sharedFlight } from '../composables/usePageTransition.js';

const router = useRouter();
const { monthKeys, activeMonth, photosOfMonth } = useMeGallery();
const scene = ref(null);
const set = ref(0);
const selected = ref(null);
const sourceEl = ref(null);
const sourceHidden = ref(false);
const lightbox = ref(null);
let frozenAt=0;
const active = ref(false);
const thumbnails = ref({});
const priorityPhoto=ref(null);
let releasePageAnchor=null,transitionPhoto=null;
const pendingThumbs=new Set();
const hover = ref(null);
const mobile = ref(false);
const perSet = computed(() => mobile.value ? 12 : 20);
const photos = computed(() => photosOfMonth(activeMonth.value).map(filename => {
  const urls = mePhotoByName(filename);
  return urls?.src ? { filename, date: extractDateFromFilename(filename), thumb: urls.src, full: urls.fullSrc } : null;
}).filter(Boolean));
const setCount = computed(() => Math.max(1, Math.ceil(photos.value.length / perSet.value)));
const visiblePhotos = computed(() => photos.value.slice(set.value * perSet.value, (set.value + 1) * perSet.value));
// Spatial gallery: golden-angle sphere, camera-facing image planes, and
// quaternion rotation. Inspired by the public Creative Space interaction:
// https://www.gionatannese.com/_next/static/chunks/3zcdgmynw8elr.js
// Geometry is computed independently; the accessible DOM photos are billboards.
const orientation=new Quaternion(), turn=new Quaternion();
const axisX=new Vector3(1,0,0),axisY=new Vector3(0,1,0),spinAxis=new Vector3(.391,.921,0).normalize();
const point3=new Vector3(),projected=new Vector3();
const goldenAngle=Math.PI*(3-Math.sqrt(5));
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
const reduce=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let frame=0,mq,preloadTimer=0,width=0,height=0;
let aimX=0,aimY=0,x=0,y=0,down=null,ignoreClickUntil=0;
let vx=0,vy=0,angularX=0,angularY=0,appliedX=0,appliedY=0;
let smoothX=0,smoothY=0,interacted=false,startedAt=0,lastFrame=0;
let cachedScene=null,tiles=[];
function tileStyle(index,count){
  return {'--w':mobile.value?'60px':'min(11.5vh, 9vw)','--delay':index*22+'ms'};
}
function resetMotion(){
  vx=vy=angularX=angularY=appliedX=appliedY=smoothX=smoothY=0;
  x=y=aimX=aimY=0;
  orientation.identity();interacted=false;startedAt=performance.now();lastFrame=0;
  cachedScene=null;tiles=[];
}
function interruptIntro(){
  interacted=true;
  startedAt=Math.min(startedAt,performance.now()-3200);
}
function revealPhoto(event){
  const image=event.currentTarget;
  const reveal=()=>image.classList.add('is-decoded');
  if(typeof image.decode==='function')image.decode().then(reveal,reveal);else reveal();
}
async function loadThumb(item){
  if(!item?.thumb||thumbnails.value[item.thumb]||pendingThumbs.has(item.thumb))return;
  pendingThumbs.add(item.thumb);
  try {const url=await thumbUrl(item.thumb,200);
    thumbnails.value={...thumbnails.value,[item.thumb]:url||item.thumb};
  } finally {pendingThumbs.delete(item.thumb);}
}
function preloadNext(){
  clearTimeout(preloadTimer);
  preloadTimer=setTimeout(()=>{
    if(!active.value||setCount.value<2)return;
    const next=(set.value+1)%setCount.value;
    for(const item of photos.value.slice(next*perSet.value,next*perSet.value+perSet.value))loadThumb(item);
  },7500);
}
function updateMobile(){mobile.value=window.matchMedia('(max-width: 720px), (pointer: coarse)').matches;set.value=Math.min(set.value,setCount.value-1);}
function tick(now){
  if(!active.value)return;
  const el=scene.value;
  const dt=lastFrame?clamp((now-lastFrame)/16.667,.25,3):1;
  lastFrame=now;
  // The source billboard must remain at its exact click geometry through both legs.
  if(selected.value){frame=requestAnimationFrame(tick);return;}
  if(el){
    const field=el.querySelector('.memory-constellation');
    if(field!==cachedScene){cachedScene=field;tiles=field?[...field.querySelectorAll('.memory-tile')]:[];}
    width=el.clientWidth;height=el.clientHeight;
    const reduced=reduce(),holding=sharedFlight.value?.name==='me-gallery',frozen=blocked()||holding;
    x+=(aimX-x)*.10;y+=(aimY-y)*.10;
    // During route handoff hold the fully visible initial ring pose so the
    // selected real photograph cannot move away from the aperture.
    if(holding&&!reduced)startedAt=now-1050;
    const elapsed=reduced?3200:holding?1050:now-startedAt;
    const intro=elapsed<2900&&!interacted;
    if(!frozen){
      // Input adds angular impulse; decay and smooth the accumulated angle.
      angularY+=vx*dt;angularX+=vy*dt;
      const friction=Math.pow(.94,dt);
      vx*=friction;vy*=friction;
      const smoothing=1-Math.pow(.89,dt);
      smoothX+=(angularX-smoothX)*smoothing;
      smoothY+=(angularY-smoothY)*smoothing;
      turn.setFromAxisAngle(axisY,smoothY-appliedY);orientation.premultiply(turn);
      turn.setFromAxisAngle(axisX,smoothX-appliedX);orientation.premultiply(turn);
      appliedX=smoothX;appliedY=smoothY;
      if(!intro&&!interacted&&!reduced){
        turn.setFromAxisAngle(spinAxis,.001*dt);orientation.premultiply(turn);
      }
      orientation.normalize();
    }
    const count=tiles.length;
    const radius=mobile.value?Math.max(20,Math.min((width-108)/2,height*.37)):Math.min(width*.33,height*.39,335);
    const distance=Math.max(250,radius*3.5);
    for(const [i,tile] of tiles.entries()){
      if(count===1)point3.set(0,0,0);
      else{
        const h=1-(i+.5)*2/count;
        const radial=Math.sqrt(Math.max(0,1-h*h)),azimuth=i*goldenAngle;
        point3.set(Math.cos(azimuth)*radial,h,Math.sin(azimuth)*radial).multiplyScalar(radius);
      }
      projected.copy(point3).applyQuaternion(orientation);
      let px=projected.x,py=-projected.y,z=projected.z,opacity=1,scale=1;
      if(intro&&count>1){
        const ringAngle=i/count*Math.PI*2-Math.PI/2+elapsed*.003;
        const ringRadius=radius*.89;
        if(elapsed<1050){
          const reveal=smooth((elapsed-i*25)/400);
          px=Math.cos(ringAngle)*ringRadius*reveal;
          py=Math.sin(ringAngle)*ringRadius*reveal;z=0;scale=reveal;opacity=reveal;
        }else if(elapsed<1720){
          const collapse=smooth((elapsed-1050)/670),r=ringRadius*(1-collapse);
          px=Math.cos(ringAngle)*r;py=Math.sin(ringAngle)*r;z=i*.65*collapse;
          scale=1-collapse*.18;
        }else{
          const progress=smooth((elapsed-1720)/1180);
          const bloom=progress*(1+.075*Math.sin(progress*Math.PI));
          px*=bloom;py*=bloom;z=z*bloom+i*.65*(1-progress);scale=.82+.18*progress;
        }
      }
      const perspective=distance/Math.max(distance*.5,distance-z);
      const parallax=reduced||intro?0:(z/radius||0)*.4+.6;
      px=px*perspective+x*parallax;py=py*perspective+y*parallax;
      // All photos face the camera; depth determines size and paint order,
      // so front/back continuously exchange positions instead of 2D wrapping.
      tile.style.transform='translate3d(calc(-50% + '+px.toFixed(2)+'px),calc(-50% + '+py.toFixed(2)+'px),0) scale('+(scale*perspective).toFixed(4)+')';
      tile.style.zIndex=holding&&tile.dataset.photo===transitionPhoto?'9000':String(2000+Math.round(z*4));
      tile.style.setProperty('--edge',String(opacity));
      tile.dataset.depth=z.toFixed(1);
    }
  }
  renderReveals();
  frame=requestAnimationFrame(tick);
}
function blocked(){return !!selected.value||document.documentElement.classList.contains('nav-curtain-open');}
function move(event){
  if(blocked())return;
  if(down&&event.pointerId===down.id){
    const dx=event.clientX-down.lastX,dy=event.clientY-down.lastY;
    const now=performance.now(),dt=Math.max(8,now-down.time);
    down.lastX=event.clientX;down.lastY=event.clientY;down.time=now;
    if(!down.moved&&Math.hypot(event.clientX-down.x,event.clientY-down.y)>7){
      down.moved=true;interruptIntro();scene.value?.classList.add('is-dragging');leave();
    }
    if(down.moved){
      vx+=clamp(dx,-100,100)*.00075;
      vy+=clamp(dy,-100,100)*.00075;
      return;
    }
  }
  if(mobile.value||reduce())return;
  aimX=(event.clientX/innerWidth-.5)*28;aimY=(event.clientY/innerHeight-.5)*22;
}
function resetPointer(){aimX=0;aimY=0;}
function pageBy(direction){
  if(setCount.value<2)return;
  set.value=(set.value+direction+setCount.value)%setCount.value;
  hover.value=null;clearBlockCursorHot();
}
function scroll(event){
  if(blocked()||event.target.closest?.('.memory-control'))return;
  event.preventDefault();interruptIntro();
  const factor=event.deltaMode===1?16:event.deltaMode===2?height:1;
  const horizontal=event.shiftKey?event.deltaY:event.deltaX;
  const vertical=event.shiftKey?0:event.deltaY;
  vx+=clamp(horizontal*factor,-250,250)*.00022;
  vy+=clamp(vertical*factor,-250,250)*.00022;
}
function pointerDown(event){
  if(event.button!==0||event.isPrimary===false||blocked()||down)return;
  // Capture on the pressed tile, not the moving scene. Pointer moves keep
  // bubbling to the same scene even when another billboard crosses the cursor.
  // A short click still belongs to the actual photo button.
  const capture=event.target.closest?.('.memory-tile')||scene.value;
  down={id:event.pointerId,x:event.clientX,y:event.clientY,lastX:event.clientX,lastY:event.clientY,time:performance.now(),moved:false,capture};
  try{capture?.setPointerCapture(event.pointerId);}catch{}
}
function pointerUp(event){
  if(!down||event.pointerId!==down.id)return;
  const state=down;down=null;
  if(state.moved){ignoreClickUntil=performance.now()+300;scene.value?.classList.remove('is-dragging');}
  try{if(state.capture?.hasPointerCapture(event.pointerId))state.capture.releasePointerCapture(event.pointerId);}catch{}
}
function lostCapture(event){if(down?.id===event.pointerId)pointerUp(event);}
// Same noise-driven colour front as ECHOES, from the exact pointer-entry UV.
let colorReveal=null,hoveredTile=null;
const reveals=new Map();
function startReveal(tile,event){
  if(!tile)return;
  if(hoveredTile&&hoveredTile!==tile)endReveal(hoveredTile);
  hoveredTile=tile;
  let state=reveals.get(tile);
  if(!state){state={progress:0,ux:.5,uy:.5,active:false,paintKey:''};reveals.set(tile,state);}
  if(state.progress<.03){
    const r=tile.getBoundingClientRect();
    state.ux=event?.clientX!=null?clamp((event.clientX-r.left)/r.width,0,1):.5;
    state.uy=event?.clientY!=null?1-clamp((event.clientY-r.top)/r.height,0,1):.5;
  }
  state.active=true;
  gsap.to(state,{progress:1,duration:reduce()?0:1.4,ease:'power2.out',overwrite:true});
}
function endReveal(tile){
  const state=reveals.get(tile);
  if(!state)return;
  state.active=false;
  gsap.to(state,{progress:0,duration:reduce()?0:1.4,ease:'power2.out',overwrite:true});
  if(hoveredTile===tile)hoveredTile=null;
}
function renderReveals(){
  for(const [tile,state] of reveals){
    if(!tile.isConnected){gsap.killTweensOf(state);reveals.delete(tile);continue;}
    const canvas=tile.querySelector('canvas'),image=tile.querySelector('img');
    const paintKey=[state.progress.toFixed(3),state.ux,state.uy,image?.currentSrc].join('|');
    if(image?.naturalWidth&&state.paintKey!==paintKey)try{
      colorReveal??=createGalleryColorReveal();
      colorReveal.draw(canvas,image,state.progress,state.ux,state.uy);state.paintKey=paintKey;
    }catch(e){canvas.style.visibility='hidden';}
    if(!state.active&&state.progress<.0005){reveals.delete(tile);}
  }
}
function clearReveals(){
  for(const [tile,state] of reveals){gsap.killTweensOf(state);const canvas=tile.querySelector('canvas');if(canvas)canvas.style.visibility='hidden';}
  reveals.clear();hoveredTile=null;
}
function enter(item,event){if(down?.moved||blocked())return;hover.value=item;setBlockCursorHot(event.currentTarget,true);startReveal(event.currentTarget,event);}
function leave(){hover.value=null;clearBlockCursorHot();if(hoveredTile)endReveal(hoveredTile);}
function open(item,event){
  if(performance.now()<ignoreClickUntil||down?.moved||selected.value)return;
  const image=event.currentTarget.querySelector('img');
  if(!image?.naturalWidth)return;
  frozenAt=performance.now();vx=vy=0;angularX=smoothX=appliedX;angularY=smoothY=appliedY;aimX=x;aimY=y;
  leave();sourceEl.value=event.currentTarget;sourceHidden.value=false;selected.value=item;
}
function takeFlight(){sourceHidden.value=true;clearReveals();}
function close(){
  if(frozenAt){startedAt+=performance.now()-frozenAt;frozenAt=0;}
  aimX=x;aimY=y;sourceHidden.value=false;selected.value=null;sourceEl.value=null;
}
function keys(event){
  if(!active.value||document.documentElement.classList.contains('nav-curtain-open'))return;
  if(selected.value){if(event.key==='Escape'){event.preventDefault();lightbox.value?.requestClose();}return;}
  if(['ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();interruptIntro();if(event.key==='ArrowRight')vx+=.065;if(event.key==='ArrowLeft')vx-=.065;if(event.key==='ArrowDown')vy+=.065;if(event.key==='ArrowUp')vy-=.065;}
}
watch(activeMonth,()=>{set.value=0;hover.value=null;clearBlockCursorHot();});
watch(perSet,()=>set.value=0);
watch([set,activeMonth,perSet],()=>{clearReveals();resetMotion();for(const item of visiblePhotos.value)loadThumb(item);preloadNext();});
function galleryAnchor(){
  if(!active.value||!scene.value?.isConnected)return null;
  const box=scene.value.getBoundingClientRect();
  const candidates=[...scene.value.querySelectorAll('.memory-tile')].flatMap(tile=>{
    const image=tile.querySelector('img'),r=image?.getBoundingClientRect()||tile.getBoundingClientRect();
    if(r.width<15||r.height<15||r.left<box.left||r.top<box.top||r.right>box.right||r.bottom>box.bottom)return [];
    if(Number(getComputedStyle(tile).opacity)<.85)return [];
    // Exclude occluded billboards; the aperture should reveal only the photo
    // actually visible at that screen position.
    const center=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    // The global transition veil covers the scene during handoff; depth order
    // still determines candidates, and the fixed ring pose is non-overlapping.
    if(!sharedFlight.value&&center&&!tile.contains(center))return [];
    return [{x:r.left,y:r.top,width:r.width,height:r.height,photo:tile.dataset.photo,ready:!!image?.naturalWidth&&image.classList.contains('is-decoded')}];
  });
  const ready=candidates.filter(c=>c.ready);
  const selected=ready.find(c=>c.photo===transitionPhoto)||ready.find(c=>c.photo===priorityPhoto.value)||ready[Math.floor(Math.random()*ready.length)];
  if(selected){
    transitionPhoto=selected.photo;
    // During the aperture reveal the selected billboard must paint above
    // every other photograph, regardless of its transient ring depth.
    if(sharedFlight.value?.name==='me-gallery'){
      const tile=[...scene.value.querySelectorAll('.memory-tile')].find(t=>t.dataset.photo===selected.photo);
      if(tile)tile.style.zIndex='9000';
    }
    return {...selected,kind:'gallery-selfie'};
  }
  const pending=candidates.find(c=>c.photo===priorityPhoto.value)||candidates[0];
  return pending?{...pending,kind:'gallery-selfie-pending'}:null;
}
function start(){
  if(active.value)return;active.value=true;updateMobile();resetMotion();
  transitionPhoto=null;
  const photos=visiblePhotos.value;priorityPhoto.value=photos[Math.floor(Math.random()*photos.length)]?.filename||null;
  releasePageAnchor=registerPageAnchor('me-gallery',galleryAnchor);
  frame=requestAnimationFrame(tick);
  for(const item of photos)if(item.filename!==priorityPhoto.value)loadThumb(item);
  preloadNext();
}
function stop(){
  if(down)pointerUp({pointerId:down.id});clearReveals();colorReveal?.dispose();colorReveal=null;resetMotion();
  clearTimeout(preloadTimer);active.value=false;cancelAnimationFrame(frame);close();leave();resetPointer();
  releasePageAnchor?.();releasePageAnchor=null;transitionPhoto=null;
}
onMounted(()=>{mq=window.matchMedia('(max-width: 720px), (pointer: coarse)');mq.addEventListener('change',updateMobile);window.addEventListener('keydown',keys);start();});
onActivated(start);onDeactivated(stop);
onBeforeUnmount(()=>{stop();mq?.removeEventListener('change',updateMobile);window.removeEventListener('keydown',keys);});
</script>

<template>
  <main class="page active memory-gallery" @wheel="scroll">
    <section ref="scene" class="memory-space" aria-label="Personal photo gallery" @pointermove.passive="move" @pointerleave="resetPointer" @pointerdown="pointerDown" @pointerup="pointerUp" @pointercancel="pointerUp" @lostpointercapture="lostCapture" @dragstart.prevent>
      <Transition name="memory-set" mode="out-in">
        <div :key="activeMonth+'-'+set" class="memory-constellation">
          <button v-for="(item,index) in visiblePhotos" :key="item.filename" class="memory-tile" :class="{'is-lightbox-source':sourceHidden&&selected?.filename===item.filename}" :data-photo="item.filename" :style="tileStyle(index,visiblePhotos.length)" type="button"
            :aria-label="'View photo '+(item.date||item.filename)" @click="open(item,$event)" @pointerenter="enter(item,$event)" @pointerleave="leave" @focus="startReveal($event.currentTarget)" @blur="endReveal($event.currentTarget)">
            <img v-if="thumbnails[item.thumb]||item.filename===priorityPhoto" :src="thumbnails[item.thumb]||item.thumb" :alt="item.date||item.filename" decoding="async" draggable="false" @load="revealPhoto" />
            <canvas class="memory-color-reveal" aria-hidden="true"></canvas>
          </button>
        </div>
      </Transition>
      <div class="memory-center" aria-live="polite"><span v-if="hover">{{ hover.date }}</span></div>
    </section>
    <button type="button" class="memory-back" @click="router.push('/individuation')">INDIVIDUATION</button>
    <div class="memory-control">
      <div class="memory-months" aria-label="Filter photos by month">
        <button v-for="month in monthKeys" :key="month" type="button" :class="{current:month===activeMonth}" :aria-pressed="month===activeMonth" @click="activeMonth=month">{{ month }}</button>
      </div>
      <div class="memory-pages" aria-label="Photo groups">
        <button type="button" aria-label="Previous photos" :disabled="setCount<2" @click="pageBy(-1)">←</button>
        <span>{{ String(set+1).padStart(2,'0') }} / {{ String(setCount).padStart(2,'0') }}</span>
        <button type="button" aria-label="Next photos" :disabled="setCount<2" @click="pageBy(1)">→</button>
      </div>
    </div>
    <MePhotoLightbox ref="lightbox" :visible="!!selected" :src="selected?.full||selected?.thumb||''" :preview="selected?(thumbnails[selected.thumb]||selected.thumb):''" :date="selected?.date||''" :source-el="sourceEl" @flight-ready="takeFlight" @close="close" />
  </main>
</template>

<style scoped>
.memory-gallery{position:relative;min-height:100svh;height:100svh;overflow:hidden;background:var(--bg);color:var(--text-primary)}
.memory-space{position:absolute;inset:4% 0 10%;overflow:hidden;--px:0px;--py:0px;touch-action:none;user-select:none;-webkit-user-select:none;cursor:grab;perspective:1200px}
.memory-constellation{position:absolute;inset:0;transform-origin:50% 50%;will-change:transform}
.memory-space.is-dragging,.memory-space.is-dragging .memory-tile{cursor:grabbing}.memory-space.is-dragging .memory-tile img{transform:none}
.memory-tile{position:absolute;left:50%;top:50%;width:clamp(50px,var(--w),200px);aspect-ratio:3/4;transform:translate(-50%,-50%);opacity:var(--edge,0);border:0;background:none;padding:0;cursor:pointer;overflow:visible;will-change:transform;}

.memory-tile img{width:100%;height:100%;object-fit:cover;display:block;filter:grayscale(1);opacity:0;transition:opacity .32s,transform .48s cubic-bezier(.2,.7,.2,1);background:color-mix(in srgb,var(--text-primary) 4%,transparent)}
.memory-tile img.is-decoded{opacity:1}
.memory-tile.is-lightbox-source{visibility:hidden}
.memory-tile:focus-visible{outline:1px solid var(--text-primary)}
.memory-color-reveal{position:absolute;inset:0;width:100%;height:100%;display:block;visibility:hidden;pointer-events:none}
.memory-tile:focus-visible{outline:1px solid var(--text-primary);outline-offset:5px}
.memory-center{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:5000;font:400 10px/1.3 'JetBrains Mono',monospace;letter-spacing:.15em;pointer-events:none;color:var(--text-primary)}
.memory-mark{opacity:.55}
.memory-back,.memory-control button{border:0;background:none;color:var(--text-primary);font:400 10px/1.5 'JetBrains Mono',monospace;letter-spacing:.08em;padding:8px;cursor:pointer}
.memory-back{position:absolute;left:4vw;top:4vh;z-index:7}
.memory-control{position:absolute;left:4vw;right:4vw;bottom:4vh;display:flex;justify-content:space-between;align-items:center}
.memory-months{display:flex;gap:9px;overflow:auto;scrollbar-width:none;max-width:76%}
.memory-months button{opacity:.45;white-space:nowrap}.memory-months button.current,.memory-months button:hover{opacity:1}
.memory-pages{display:flex;align-items:center;gap:8px;font:400 10px/1.5 'JetBrains Mono',monospace;white-space:nowrap}
.memory-pages button:disabled{opacity:.22;cursor:default}
.memory-set-enter-active,.memory-set-leave-active{transition:opacity .42s ease,transform .42s ease}
.memory-set-enter-from{opacity:0;transform:perspective(1200px) rotateY(-35deg) scale(.82)}.memory-set-leave-to{opacity:0;transform:perspective(1200px) rotateY(35deg) scale(.82)}

@media(max-width:720px),(pointer:coarse){.memory-space{inset:12% 2% 15%;touch-action:none}.memory-tile{width:var(--w);max-width:none}.memory-center{display:none}.memory-back{top:9vh}.memory-control{bottom:3vh;display:grid;gap:8px;justify-items:center}.memory-months{max-width:92vw;gap:2px}.memory-pages{justify-self:center}.memory-control button,.memory-back{font-size:9px}}
@media(prefers-reduced-motion:reduce){.memory-constellation,.memory-tile,.memory-tile img,.memory-set-enter-active,.memory-set-leave-active{animation:none;transition:none}}
</style>
