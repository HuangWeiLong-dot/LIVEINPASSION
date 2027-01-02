<script setup>
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { attachCardTilt } from '../composables/useCardFx.js';
import { animateCoverFlightTo, beginCoverFlight, getCoverFlightRect, hideCoverFlight, isCoverFlightActive } from '../composables/useCoverFlight.js';

const props=defineProps({visible:Boolean,src:{type:String,default:''},preview:{type:String,default:''},date:{type:String,default:''},sourceEl:{type:Object,default:null}});
const emit=defineEmits(['close']);
const rootEl=ref(null),fullEl=ref(null),visual=ref(null),glitchEl=ref(null);
const displaySrc=ref(''),loaded=ref(false),loading=ref(false),progress=ref(0),loadState=ref('idle'),flightHidden=ref(false);
const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let generation=0,controller=null,objectUrl='',frame=0,lastDraw=0,detachTilt=null,closingFlight=false,scratch=null;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
function rectOf(el){const r=el?.getBoundingClientRect?.();return r?.width&&r?.height?{left:r.left,top:r.top,width:r.width,height:r.height}:null;}
function sourceImage(){return props.sourceEl?.matches?.('img')?props.sourceEl:props.sourceEl?.querySelector?.('img');}
function previewUrl(){return props.preview||sourceImage()?.currentSrc||props.src;}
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
  if(flightHidden.value||time-lastDraw<65)return;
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
function onImageLoad(){loaded.value=true;ensureGlitch();}
function onImageError(){if(loading.value&&displaySrc.value!==props.src)displaySrc.value=props.src;}
function landFlight(id){if(id!==generation||!props.visible)return;flightHidden.value=false;hideCoverFlight();ensureGlitch();}
watch(()=>[props.visible,props.src],async([visible,src])=>{
  resetLoad();const id=generation;
  if(!visible){
    loading.value=false;loadState.value='idle';flightHidden.value=false;
    if(!closingFlight&&isCoverFlightActive())hideCoverFlight();
    return;
  }
  closingFlight=false;displaySrc.value=previewUrl();loaded.value=false;progress.value=0;loading.value=true;loadState.value='downloading';
  const willFly=!reducedMotion&&!!props.sourceEl&&!!displaySrc.value;flightHidden.value=willFly;
  controller=new AbortController();const signal=controller.signal;
  if(src)loadFull(src,id,signal);
  await nextTick();if(id!==generation||!visible)return;
  if(fullEl.value?.complete&&fullEl.value?.naturalWidth)onImageLoad();
  ensureGlitch();
  const start=rectOf(sourceImage()||props.sourceEl);
  if(!willFly||!start||!beginCoverFlight({src:previewUrl(),mode:'enter',rect:start,sourceEl:props.sourceEl})){
    flightHidden.value=false;return;
  }
  let tries=0;
  const fly=()=>{
    if(id!==generation||!props.visible)return;
    const end=rectOf(visual.value);
    if(end){animateCoverFlightTo(end,{duration:.72,ease:'power2.inOut',onComplete:()=>landFlight(id)});return;}
    if(++tries>50){landFlight(id);return;}requestAnimationFrame(fly);
  };
  requestAnimationFrame(()=>requestAnimationFrame(fly));
});
function requestClose(){
  if(!props.visible||closingFlight)return;
  const end=rectOf(sourceImage()||props.sourceEl),start=(isCoverFlightActive()&&getCoverFlightRect())||rectOf(visual.value);
  if(!reducedMotion&&start&&end&&previewUrl()){
    closingFlight=true;flightHidden.value=true;
    if(!isCoverFlightActive())beginCoverFlight({src:previewUrl(),mode:'exit',rect:start,sourceEl:props.sourceEl});
    animateCoverFlightTo(end,{duration:.72,ease:'power2.inOut',opacity:1,onComplete:()=>{hideCoverFlight();closingFlight=false;}});
  }else hideCoverFlight();
  emit('close');
}
const route=useRoute();
watch(()=>route.fullPath,()=>{if(props.visible){hideCoverFlight();closingFlight=false;emit('close');}});
onMounted(()=>{detachTilt=attachCardTilt(rootEl.value,{card:'.me-photo-visual',maxX:6,maxY:9});});
onUnmounted(()=>{resetLoad();detachTilt?.();});
</script>

<template>
  <div id="mePhotoLightbox" ref="rootEl" class="me-photo-lightbox" :class="{active:visible}" :data-load-state="loadState" :data-load-progress="progress.toFixed(3)" @click.self="requestClose">
    <span class="me-photo-lightbox-close" @click="requestClose">&times;</span>
    <div ref="visual" class="me-photo-visual" :class="{'is-flight-hidden':flightHidden,'is-loading':loading&&!reducedMotion}">
      <img ref="fullEl" class="me-photo-lightbox-full" :class="{loaded}" :src="displaySrc||null" alt="" crossorigin="anonymous" @load="onImageLoad" @error="onImageError">
      <canvas v-show="loading&&!reducedMotion&&loaded" ref="glitchEl" class="me-photo-glitch" aria-hidden="true"></canvas>
    </div>
    <div v-if="date" class="me-photo-lightbox-meta" aria-live="polite">
      <div class="lightbox-date"><transition name="lb-roll"><span :key="date" class="lightbox-date__text">{{ date }}</span></transition></div>
    </div>
  </div>
</template>

<style scoped>
.me-photo-visual{position:relative;display:grid;max-width:90vw;max-height:90vh;transform:perspective(1400px) rotateX(var(--fx-tilt-x,0deg)) rotateY(var(--fx-tilt-y,0deg));transition:transform .35s ease;cursor:default}
.me-photo-visual.is-flight-hidden{opacity:0!important}
.me-photo-lightbox-full{display:block;transform:none;transition:opacity .15s ease}
.me-photo-visual.is-loading .me-photo-lightbox-full{filter:grayscale(1)}
.me-photo-glitch{position:absolute;inset:0;width:100%;height:100%;z-index:2;image-rendering:pixelated;pointer-events:none;filter:grayscale(1)}
@media(prefers-reduced-motion:reduce){.me-photo-visual,.me-photo-lightbox-full{transition:none}}
</style>
