<script setup>
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { gsap } from 'gsap';
import { sharedFlight, completeSharedFlight, LOCAL_TRANSITION_SPEED } from '../composables/usePageTransition.js';

const veil=ref(null),seed=ref(null),word=ref(null),hexSvg=ref(null),hexHole=ref(null),hexCover=ref(null),hexSeed=ref(null);
let timeline=null,activeId=0,polygon=null,waitingId=0;
const motion={x:0,y:0,wordScale:1,wordAlpha:1,seedAlpha:0,seedW:7,seedH:7,seedFill:1,cover:0,holeW:0,holeH:0,ax:0,ay:0};
function polygonPoints(cx,cy,w,h){
  return polygon.map(p=>((cx+(p.x-.5)*w).toFixed(2)+','+(cy+(p.y-.5)*h).toFixed(2))).join(' ');
}
function paint(){
  if(!veil.value||!seed.value||!word.value)return;
  const hex=!!polygon;
  veil.value.style.opacity=hex?'0':String(motion.cover);
  veil.value.style.setProperty('--hole-x',(motion.ax-motion.holeW/2)+'px');
  veil.value.style.setProperty('--hole-y',(motion.ay-motion.holeH/2)+'px');
  veil.value.style.setProperty('--hole-w',motion.holeW+'px');
  veil.value.style.setProperty('--hole-h',motion.holeH+'px');
  const pose='translate3d('+motion.x+'px,'+motion.y+'px,0) translate(-50%,-50%)';
  seed.value.style.transform=pose;
  seed.value.style.width=motion.seedW+'px';seed.value.style.height=motion.seedH+'px';
  seed.value.style.opacity=hex?'0':String(motion.seedAlpha);
  seed.value.style.background='color-mix(in srgb, var(--flight-ink,var(--text-primary)) '+(motion.seedFill*100)+'%, transparent)';
  word.value.style.transform=pose+' scale('+motion.wordScale+')';
  word.value.style.opacity=String(motion.wordAlpha);
  if(hexSvg.value){
    hexSvg.value.style.display=hex?'block':'none';
    if(hex){
      hexCover.value.style.opacity=String(motion.cover);
      hexHole.value.setAttribute('points',polygonPoints(motion.ax,motion.ay,motion.holeW,motion.holeH));
      hexSeed.value.setAttribute('points',polygonPoints(motion.x,motion.y,motion.seedW,motion.seedH));
      hexSeed.value.style.opacity=String(motion.seedAlpha);
      hexSeed.value.style.fillOpacity=String(motion.seedFill);
    }
  }
}
function stop(){timeline?.kill();timeline=null;}
async function depart(flight){
  stop();activeId=flight.id;polygon=null;
  const from=flight.source;
  Object.assign(motion,{x:from.x,y:from.y,ax:from.x,ay:from.y,wordScale:1,
    wordAlpha:from.text?1:0,seedAlpha:from.text?0:1,seedW:7,seedH:7,seedFill:1,
    cover:from.navigation ? .84 : 0,holeW:0,holeH:0});
  await nextTick();if(sharedFlight.value?.id!==flight.id)return;
  paint();
  // Retain the exact label and cursor coordinate for the first frame.
  const midX=from.x+(innerWidth/2-from.x)*.21,midY=from.y+(innerHeight/2-from.y)*.21;
  timeline=gsap.timeline({onUpdate:paint}).timeScale(LOCAL_TRANSITION_SPEED)
    .to(motion,{cover:1,duration:.29,ease:'power2.inOut'},0)
    .to(motion,{x:midX,y:midY,duration:.30,ease:'power2.inOut'},0)
    .to(motion,{wordAlpha:0,wordScale:.44,duration:.26,ease:'power3.in'},0)
    .to(motion,{seedAlpha:1,duration:.18,ease:'power2.out'},.12);
}
async function focusWait(flight){
  stop();await nextTick();if(sharedFlight.value?.id!==flight.id)return;
  const to=flight.target;
  if(waitingId!==flight.id&&flight.boot){motion.x=motion.ax=innerWidth/2;motion.y=motion.ay=innerHeight/2;motion.seedW=motion.seedH=6;}
  waitingId=flight.id;polygon=null;motion.cover=1;motion.holeW=motion.holeH=0;motion.seedFill=0;motion.seedAlpha=1;motion.wordAlpha=0;paint();
  // The visible border marks the already-chosen cover, but remains opaque
  // inside until the renderer acknowledges the actual image.
  timeline=gsap.timeline({onUpdate:paint}).timeScale(LOCAL_TRANSITION_SPEED)
    .to(motion,{x:to.x,y:to.y,ax:to.x,ay:to.y,seedW:to.width,seedH:to.height,duration:.52,ease:'power3.inOut'});
}
async function arriveFocused(flight){
  stop();await nextTick();if(sharedFlight.value?.id!==flight.id)return;
  const to=flight.target,w=to.width,h=to.height;
  const fullW=2*Math.max(to.x,innerWidth-to.x)+8,fullH=2*Math.max(to.y,innerHeight-to.y)+8;
  polygon=null;motion.cover=1;motion.holeW=motion.holeH=0;motion.seedFill=0;motion.seedAlpha=1;motion.wordAlpha=0;paint();
  timeline=gsap.timeline({onUpdate:paint,onComplete:()=>completeSharedFlight(flight.id)}).timeScale(LOCAL_TRANSITION_SPEED)
    .to(motion,{x:to.x,y:to.y,ax:to.x,ay:to.y,seedW:w,seedH:h,duration:.28,ease:'power3.out'},0)
    .to(motion,{holeW:w,holeH:h,duration:.38,ease:'power3.inOut'},.28)
    .to(motion,{seedAlpha:0,duration:.26,ease:'sine.out'},.64)
    .to(motion,{holeW:fullW,holeH:fullH,duration:.75,ease:'power3.inOut'},.70)
    .to(motion,{cover:0,duration:.18,ease:'sine.out'},1.35);
}
async function arrive(flight){
  if(waitingId===flight.id)return arriveFocused(flight);
  stop();await nextTick();
  if(sharedFlight.value?.id!==flight.id)return;
  const to=flight.target;
  polygon=to.shape==='hexagon'&&to.points?.length>=6?to.points:null;
  const factor=polygon?1.8:1;
  const w=to.width,h=to.height;
  const fullW=(2*Math.max(to.x,innerWidth-to.x)+8)*factor,fullH=(2*Math.max(to.y,innerHeight-to.y)+8)*factor;
  motion.ax=motion.x;motion.ay=motion.y;motion.wordAlpha=0;motion.cover=1;
  motion.holeW=7;motion.holeH=7;paint();
  if(['reverie-word','marginalia-heading','not-found-heading'].includes(to.kind)){
    // Keep the page covered until the complete text is framed. Real glyphs
    // appear together, never through a partial cut.
    motion.holeW=0;motion.holeH=0;paint();
    timeline=gsap.timeline({onUpdate:paint,onComplete:()=>completeSharedFlight(flight.id)}).timeScale(LOCAL_TRANSITION_SPEED)
      .to(motion,{x:to.x,y:to.y,ax:to.x,ay:to.y,duration:.38,ease:'power3.inOut'},0)
      .to(motion,{seedW:w,seedH:h,duration:.28,ease:'power3.out'},.32)
      .set(motion,{holeW:w,holeH:h,seedFill:0},.60)
      .to(motion,{seedAlpha:0,duration:.23,ease:'sine.out'},.66)
      .to(motion,{holeW:fullW,holeH:fullH,duration:.64,ease:'power3.inOut'},.78)
      .to(motion,{cover:0,duration:.24,ease:'power2.out'},1.18);
    return;
  }
  // One continuous moving seed aligns with the real destination bounds.
  // An expanding aperture reveals the destination scene rather than zooming
  // or rasterizing its full viewport.
  timeline=gsap.timeline({onUpdate:paint,onComplete:()=>completeSharedFlight(flight.id)}).timeScale(LOCAL_TRANSITION_SPEED)
    .to(motion,{x:to.x,y:to.y,ax:to.x,ay:to.y,duration:.38,ease:'power3.inOut'},0)
    .to(motion,{seedFill:0,holeW:20,holeH:20,seedW:20,seedH:20,duration:.25,ease:'power2.out'},.06)
    .to(motion,{holeW:Math.max(20,w),holeH:Math.max(20,h),seedW:Math.max(20,w),seedH:Math.max(20,h),duration:.36,ease:'power3.out'},.34)
    .to(motion,{holeW:fullW,holeH:fullH,duration:.64,ease:'power3.inOut'},.67)
    .to(motion,{seedAlpha:0,duration:.28,ease:'power2.out'},.61)
    .to(motion,{cover:0,duration:.24,ease:'power2.out'},1.07);
}
function revealPage(flight){
  stop();polygon=null;motion.cover=1;motion.holeW=motion.holeH=0;motion.seedAlpha=0;motion.wordAlpha=0;paint();
  timeline=gsap.timeline({onUpdate:paint,onComplete:()=>completeSharedFlight(flight.id)}).timeScale(LOCAL_TRANSITION_SPEED)
    .to(motion,{cover:0,duration:.65,ease:'sine.inOut'});
}
function bootCover(flight){
  stop(); activeId=flight.id; polygon=null;
  Object.assign(motion,{x:innerWidth/2,y:innerHeight/2,ax:innerWidth/2,ay:innerHeight/2,
    wordAlpha:0,seedAlpha:0,seedW:0,seedH:0,seedFill:0,cover:1,holeW:0,holeH:0});
  paint();
}
async function bootArrive(flight){
  if(waitingId===flight.id)return arriveFocused(flight);
  stop(); await nextTick();if(sharedFlight.value?.id!==flight.id)return;
  const to=flight.target;
  polygon=to.shape==='hexagon'&&to.points?.length>=6?to.points:null;
  const factor=polygon?1.8:1;
  const question=to.kind==='home-wordmark'&&to.word!=='LIVEINPASSION';
  const pad=question?Math.max(11,Math.min(20,Math.min(innerWidth,innerHeight)*.023)):to.kind==='home-wordmark'?12:0;
  const w=Math.min(innerWidth,to.width+pad*2),h=Math.min(innerHeight,to.height+(question?pad*2:to.kind==='home-wordmark'?6:pad*2));
  const fullW=(2*Math.max(to.x,innerWidth-to.x)+8)*factor,fullH=(2*Math.max(to.y,innerHeight-to.y)+8)*factor;
  Object.assign(motion,{x:to.x,y:to.y,ax:to.x,ay:to.y,wordAlpha:0,seedAlpha:1,seedW:5,seedH:5,seedFill:0,cover:1,holeW:0,holeH:0});
  paint();
  // Draw a frame around the entire real focal element while the scene is still
  // covered. Reveal the whole word/image together, then expand to the viewport.
  timeline=gsap.timeline({onUpdate:paint,onComplete:()=>completeSharedFlight(flight.id)}).timeScale(LOCAL_TRANSITION_SPEED)
    .to(motion,{seedW:w,seedH:h,duration:.38,ease:'power3.inOut'},0)
    .set(motion,{holeW:w,holeH:h},.38)
    .to(motion,{seedAlpha:0,duration:.22,ease:'sine.out'},.45)
    .to(motion,{holeW:fullW,holeH:fullH,duration:.78,ease:'power3.inOut'},.54)
    .to(motion,{cover:0,duration:.12,ease:'none'},1.30);
}
watch(sharedFlight,flight=>{
  if(!flight){stop();activeId=0;waitingId=0;return;}
  if(flight.phase==='depart')depart(flight);
  else if(flight.phase==='arrive')arrive(flight);
  else if(flight.phase==='focus-wait')focusWait(flight);
  else if(flight.phase==='boot-cover')bootCover(flight);
  else if(flight.phase==='boot-arrive')bootArrive(flight);
  else if(flight.phase==='reveal-page')revealPage(flight);
},{flush:'post'});
onBeforeUnmount(stop);
</script>

<template>
  <div v-if="sharedFlight" class="shared-page-flight" :class="{'is-boot':sharedFlight.boot}" aria-hidden="true" :data-phase="sharedFlight.phase" :data-target="sharedFlight.target?.kind||sharedFlight.name" :data-focal-word="sharedFlight.target?.word" :data-focal-photo="sharedFlight.target?.photo" :data-focal-width="sharedFlight.target?.width" :data-focal-height="sharedFlight.target?.height">
    <div ref="veil" class="shared-flight-veil"></div>
    <div ref="seed" class="shared-flight-seed"></div>
    <svg ref="hexSvg" class="local-hex-flight" aria-hidden="true">
      <defs><mask id="lip-local-hex-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
        <rect width="100%" height="100%" fill="white"/>
        <polygon ref="hexHole" fill="black"/>
      </mask></defs>
      <rect ref="hexCover" width="100%" height="100%" fill="var(--flight-bg,var(--bg))" mask="url(#lip-local-hex-mask)"/>
      <polygon ref="hexSeed" fill="var(--flight-ink,var(--text-primary))" stroke="var(--flight-ink,var(--text-primary))" stroke-width="1" vector-effect="non-scaling-stroke"/>
    </svg>
    <div ref="word" class="shared-flight-word" :style="{fontFamily:sharedFlight.source.font||'Poppins',fontSize:(sharedFlight.source.fontSize||21)+'px',fontWeight:sharedFlight.source.weight||400,letterSpacing:sharedFlight.source.spacing||'-.06em',color:sharedFlight.source.color||'var(--text-primary)'}">{{ sharedFlight.source.text }}</div>
  </div>
</template>

<style scoped>
.shared-page-flight{position:fixed;inset:0;z-index:90000;overflow:hidden;pointer-events:auto;isolation:isolate}
.shared-page-flight.is-boot{--flight-bg:#0d0d0c;--flight-ink:#fff}
.shared-page-flight.is-boot[data-phase="boot-cover"] .shared-flight-veil{opacity:1}
.shared-flight-veil{position:absolute;inset:0;opacity:0;background:var(--flight-bg,var(--bg));--hole-x:50vw;--hole-y:50vh;--hole-w:0px;--hole-h:0px;
  mask-image:linear-gradient(#000,#000),linear-gradient(#000,#000);
  mask-size:100% 100%,var(--hole-w) var(--hole-h);
  mask-position:0 0,var(--hole-x) var(--hole-y);
  mask-composite:exclude;mask-repeat:no-repeat;will-change:opacity}
.shared-flight-seed{position:absolute;left:0;top:0;width:7px;height:7px;opacity:0;box-sizing:border-box;border:1px solid var(--flight-ink,var(--text-primary));background:var(--flight-ink,var(--text-primary));transform-origin:center;will-change:transform,width,height,opacity}
.local-hex-flight{position:absolute;inset:0;width:100%;height:100%;display:none;pointer-events:none}
.shared-flight-word{position:absolute;left:0;top:0;opacity:0;line-height:.94;white-space:nowrap;transform-origin:center;will-change:transform,opacity;font-family:'Poppins',sans-serif}
@media(prefers-reduced-motion:reduce){.shared-page-flight{display:none}}
</style>
