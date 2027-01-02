<script setup>
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { attachCardTilt } from '../composables/useCardFx.js';
import { gsap } from 'gsap';

const props=defineProps({visible:Boolean,src:{type:String,default:''},preview:{type:String,default:''},date:{type:String,default:''},sourceEl:{type:Object,default:null}});
const emit=defineEmits(['close','flight-ready']);
const rootEl=ref(null),fullEl=ref(null),visual=ref(null),glitchEl=ref(null);
const displaySrc=ref(''),loaded=ref(false),loading=ref(false),progress=ref(0),loadState=ref('idle'),phase=ref('idle');
const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let generation=0,controller=null,objectUrl='',frame=0,lastDraw=0,detachTilt=null,tween=null,scratch=null,origin=null,ratio=1;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
function rectOf(el){const r=el?.getBoundingClientRect?.();return r?.width&&r?.height?{left:r.left,top:r.top,width:r.width,height:r.height}:null;}
function sourceImage(){return props.sourceEl?.matches?.('img')?props.sourceEl:props.sourceEl?.querySelector?.('img');}
function previewUrl(){return sourceImage()?.currentSrc||props.preview||props.src;}
function stopGlitch(){cancelAnimationFrame(frame);frame=0;lastDraw=0;}
function resetLoad(){
  generation++;controller?.abort();controller=null;stopGlitch();
  if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl='';}
}
function decodeImage(url){
  return new Promise((resolve,reject)=>{
    const img=new Image();img.crossOrigin='anonymous';img.decoding='async';
    img.onload=()=>{if(img.decode)img.decode().then(()=>resolve(img),()=>resolve(img));else resolve(img);};
    img.onerror=reject;img.src=url;
  });
}
async function loadFull(url,id,signal){
  try{
    const response=await fetch(url,{mode:'cors',credentials:'omit',signal});
    if(!response.ok)throw Error('Photo request failed');
    const total=Number(response.headers.get('content-length'))||0;
    const reader=response.body?.getReader();let blob;
    if(reader){
      const chunks=[];let received=0;
      while(true){
        const part=await reader.read();if(part.done)break;
        if(id!==generation||signal.aborted){await reader.cancel();return;}
        chunks.push(part.value);received+=part.value.byteLength;
        if(total>0)progress.value=Math.max(progress.value,Math.min(.92,received/total*.92));
      }
      blob=new Blob(chunks,{type:response.headers.get('content-type')||'image/jpeg'});
    }else blob=await response.blob();
    if(id!==generation||signal.aborted)return;
    progress.value=Math.max(progress.value,.94);loadState.value='decoding';
    const blobUrl=URL.createObjectURL(blob);
    try{await decodeImage(blobUrl);}catch(error){URL.revokeObjectURL(blobUrl);throw error;}
    if(id!==generation||signal.aborted){URL.revokeObjectURL(blobUrl);return;}
    objectUrl=blobUrl;finish(blobUrl,id);
  }catch(error){
    if(signal.aborted||id!==generation)return;
    // A native image load is the fallback when streaming/CORS is unavailable.
    try{await decodeImage(url);finish(url,id);}
    catch{if(id===generation){loading.value=false;loadState.value='preview';progress.value=1;stopGlitch();}}
  }
}
function finish(url,id){
  if(id!==generation||!props.visible)return;
  // Never launch a reveal after decoding. The actual high-resolution source
  // takes over on the same frame that the monochrome loading layer disappears.
  displaySrc.value=url;loaded.value=true;progress.value=1;loading.value=false;
  loadState.value='ready';stopGlitch();
}
function drawGlitch(time){
  if(!props.visible||!loading.value||reducedMotion){frame=0;return;}
  frame=requestAnimationFrame(drawGlitch);
  if(phase.value!=='open'||time-lastDraw<65)return;
  const img=fullEl.value,canvas=glitchEl.value;
  if(!canvas||!img?.naturalWidth||!img.complete||!img.offsetWidth||!img.offsetHeight)return;
  lastDraw=time;
  const intensity=1-clamp(progress.value,0,.96);
  const step=2+intensity*14;
  const w=Math.max(18,Math.min(384,Math.round(img.offsetWidth/step)));
  const h=Math.max(18,Math.min(512,Math.round(img.offsetHeight/step)));
  if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;
  scratch??=document.createElement('canvas');
  if(scratch.width!==w)scratch.width=w;if(scratch.height!==h)scratch.height=h;
  const source=scratch.getContext('2d'),ctx=canvas.getContext('2d');
  if(!source||!ctx)return;
  source.clearRect(0,0,w,h);source.imageSmoothingEnabled=false;source.filter='grayscale(1) contrast(1.08)';
  source.drawImage(img,0,0,w,h);source.filter='none';
  ctx.clearRect(0,0,w,h);ctx.imageSmoothingEnabled=false;ctx.drawImage(scratch,0,0);
  // Restrained monochrome displacement, strongest only while bytes are pending.
  const bands=Math.ceil(1+intensity*4);
  for(let i=0;i<bands;i++){
    const y=Math.floor(Math.random()*h),band=Math.max(1,Math.round(h*(.012+Math.random()*.032)));
    const shift=Math.round((Math.random()-.5)*w*.13*intensity);
    ctx.drawImage(scratch,0,y,w,Math.min(band,h-y),shift,y,w,Math.min(band,h-y));
  }
  ctx.fillStyle='rgba(255,255,255,'+(.08*intensity)+')';
  for(let i=0;i<8;i++)ctx.fillRect(Math.floor(Math.random()*w),Math.floor(Math.random()*h),Math.max(1,w*.045),1);
}
function ensureGlitch(){if(!frame&&loading.value&&!reducedMotion)frame=requestAnimationFrame(drawGlitch);}
function fitRect(){
  const w=Math.min(innerWidth*.9,innerHeight*.88*ratio),h=w/ratio;
  return {left:(innerWidth-w)/2,top:(innerHeight-h)/2,width:w,height:h};
}
function stopFlight(){tween?.kill();tween=null;}
function flyTo(rect,done,duration=.78){
  stopFlight();
  if(!visual.value){done();return;}
  if(reducedMotion){gsap.set(visual.value,rect);done();return;}
  tween=gsap.to(visual.value,{...rect,duration,ease:'power2.inOut',overwrite:true,onComplete:()=>{tween=null;done();}});
}
function startFlight(){
  if(!props.visible||phase.value!=='preparing'||!visual.value||!fullEl.value?.naturalWidth)return;
  const id=generation;
  // Exactly one stable visual box: crop while small, then reveal the whole image
  // as its aspect ratio changes. A higher-resolution decode never changes geometry.
  ratio=fullEl.value.naturalWidth/fullEl.value.naturalHeight;
  gsap.set(visual.value,origin||fitRect());
  phase.value='entering';emit('flight-ready');
  flyTo(fitRect(),()=>{if(id!==generation||phase.value!=='entering')return;phase.value='open';ensureGlitch();});
}
function onImageLoad(){loaded.value=true;startFlight();ensureGlitch();}
function onImageError(){if(loading.value&&displaySrc.value!==props.src)displaySrc.value=props.src;}
watch(()=>[props.visible,props.src],async([visible,src])=>{
  stopFlight();resetLoad();const id=generation;
  if(!visible){loading.value=false;loadState.value='idle';phase.value='idle';return;}
  origin=rectOf(sourceImage()||props.sourceEl);ratio=sourceImage()?.naturalWidth/sourceImage()?.naturalHeight||1;
  phase.value='preparing';displaySrc.value=previewUrl();loaded.value=false;progress.value=0;loading.value=true;loadState.value='downloading';
  controller=new AbortController();const signal=controller.signal;
  if(src)loadFull(src,id,signal);
  await nextTick();if(id!==generation||!props.visible)return;
  if(fullEl.value?.complete&&fullEl.value?.naturalWidth)onImageLoad();
});
function requestClose(){
  if(!props.visible||phase.value==='closing')return;
  if(phase.value==='preparing'||phase.value==='idle'){emit('close');return;}
  const end=rectOf(sourceImage()||props.sourceEl)||origin;
  phase.value='closing';controller?.abort();stopGlitch();
  if(!end){stopFlight();emit('close');return;}
  flyTo(end,()=>{if(phase.value==='closing')emit('close');});
}
defineExpose({requestClose});
function onResize(){
  if(phase.value==='open')gsap.set(visual.value,fitRect());
  else if(phase.value==='entering')flyTo(fitRect(),()=>{if(phase.value==='entering'){phase.value='open';ensureGlitch();}});
}
const route=useRoute();
watch(()=>route.fullPath,()=>{if(props.visible){stopFlight();emit('close');}});
onMounted(()=>{detachTilt=attachCardTilt(rootEl.value,{card:'.me-photo-frame',maxX:6,maxY:9});window.addEventListener('resize',onResize);});
onUnmounted(()=>{stopFlight();resetLoad();detachTilt?.();window.removeEventListener('resize',onResize);});
</script>

<template>
  <Teleport to="body">
  <div id="mePhotoLightbox" ref="rootEl" class="me-photo-lightbox" :class="{active:visible,'is-closing':phase==='closing','is-preparing':phase==='preparing'}" :data-flight-phase="phase" :data-load-state="loadState" :data-load-progress="progress.toFixed(3)" @click.self="requestClose">
    <span class="me-photo-lightbox-close" @click="requestClose">&times;</span>
    <div ref="visual" class="me-photo-visual" :class="{'is-settled':phase==='open','is-loading':loading&&!reducedMotion}">
      <div class="me-photo-frame">
      <img ref="fullEl" class="me-photo-lightbox-full" :class="{loaded}" :src="displaySrc||null" alt="" crossorigin="anonymous" @load="onImageLoad" @error="onImageError">
      <canvas v-show="phase==='open'&&loading&&!reducedMotion&&loaded" ref="glitchEl" class="me-photo-glitch" aria-hidden="true"></canvas>
      </div>
    </div>
    <div v-if="date" class="me-photo-lightbox-meta" aria-live="polite">
      <div class="lightbox-date"><transition name="lb-roll"><span :key="date" class="lightbox-date__text">{{ date }}</span></transition></div>
    </div>
  </div>
  </Teleport>
</template>

<style scoped>
.me-photo-lightbox{display:block;background:transparent;opacity:1;padding:0!important;transition:none;pointer-events:none}
.me-photo-lightbox.active{visibility:visible;pointer-events:auto}
.me-photo-lightbox::before{content:'';position:absolute;inset:0;background:rgba(0,0,0,.92);opacity:0;transition:opacity .55s ease;pointer-events:none}
.me-photo-lightbox.active:not(.is-closing):not(.is-preparing)::before{opacity:1}
.me-photo-visual{position:absolute;left:0;top:0;width:0;height:0;visibility:hidden;cursor:default;will-change:left,top,width,height}
.me-photo-lightbox.active:not(.is-preparing) .me-photo-visual{visibility:visible}
.me-photo-frame{position:relative;width:100%;height:100%;overflow:hidden;transform:none;transition:transform .35s ease}
.me-photo-visual.is-settled .me-photo-frame{transform:perspective(1400px) rotateX(var(--fx-tilt-x,0deg)) rotateY(var(--fx-tilt-y,0deg))}
.me-photo-lightbox-full{display:block;width:100%;height:100%;max-width:none!important;max-height:none!important;object-fit:cover;transform:none;opacity:1;transition:filter .18s ease}
.me-photo-visual.is-loading .me-photo-lightbox-full,.me-photo-lightbox.is-closing .me-photo-lightbox-full{filter:grayscale(1)}
.me-photo-glitch{position:absolute;inset:0;width:100%;height:100%;z-index:2;image-rendering:pixelated;pointer-events:none;filter:grayscale(1)}
.me-photo-lightbox-meta,.me-photo-lightbox-close{opacity:0;transition:opacity .3s ease}
.me-photo-lightbox.active:not(.is-preparing):not(.is-closing) .me-photo-lightbox-meta,.me-photo-lightbox.active:not(.is-preparing):not(.is-closing) .me-photo-lightbox-close{opacity:1}
@media(prefers-reduced-motion:reduce){.me-photo-lightbox::before,.me-photo-frame,.me-photo-lightbox-full,.me-photo-lightbox-meta,.me-photo-lightbox-close{transition:none}}
</style>
