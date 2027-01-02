<script setup>
import {onMounted,onActivated,onDeactivated,onBeforeUnmount,ref,watch} from 'vue';
import ClueBoard3D from '../components/ClueBoard3D.vue';
import {useBrandOverlay} from '../composables/useBrandOverlay.js';
import {sharedFlight} from '../composables/usePageTransition.js';
const {uiReady}=useBrandOverlay();
const active=ref(false),hintVisible=ref(false),hintNode=ref(null);
let pointerX=innerWidth/2,pointerY=innerHeight/2,seenPointer=false,hintRaf=0;
let hintTimer=0,hideTimer=0,hasShown=false;
const desktop=()=>matchMedia('(min-width: 769px) and (not (pointer: coarse))').matches;
function positionHint(){
  hintRaf=0;const node=hintNode.value;if(!node)return;
  if(!seenPointer){const r=document.querySelector('.block-cursor.is-visible')?.getBoundingClientRect();if(r){pointerX=r.x+r.width/2;pointerY=r.y+r.height/2;}}
  const gap=16,w=node.offsetWidth,h=node.offsetHeight;
  const x=pointerX+gap+w<innerWidth-7?pointerX+gap:Math.max(7,pointerX-w-gap);
  const y=pointerY+gap+h<innerHeight-7?pointerY+gap:Math.max(7,pointerY-h-gap);
  node.style.transform=`translate3d(${x}px,${y}px,0)`;
}
function onPointer(e){if(e.pointerType==='touch')return;seenPointer=true;pointerX=e.clientX;pointerY=e.clientY;if(hintVisible.value&&!hintRaf)hintRaf=requestAnimationFrame(positionHint);}
function clearHint(){clearTimeout(hintTimer);clearTimeout(hideTimer);hintTimer=hideTimer=0;hintVisible.value=false;}
function scheduleHint(delay){
  clearTimeout(hintTimer);
  if(!active.value||!uiReady.value||sharedFlight.value||!desktop())return;
  hintTimer=setTimeout(()=>{
    if(!active.value||!uiReady.value||sharedFlight.value||!desktop())return;
    const busy=document.querySelector('.cb3.is-focused,.cb3.is-workstation,.records[open]');
    if(busy){scheduleHint(8000);return;}
    hasShown=true;positionHint();hintVisible.value=true;
    hideTimer=setTimeout(()=>{hintVisible.value=false;scheduleHint(85000+Math.random()*35000);},5200);
  },delay);
}
function onMenu(){if(!active.value)return;hasShown=true;clearHint();scheduleHint(105000);}
watch([active,uiReady,sharedFlight],([on,ready,flight])=>{
  clearHint();if(on&&ready&&!flight)scheduleHint(hasShown?85000:450);
});
function activate(){if(active.value)return;active.value=true;document.addEventListener('contextmenu',onMenu,{capture:true});document.addEventListener('pointermove',onPointer,{capture:true,passive:true});}
function deactivate(){active.value=false;clearHint();document.removeEventListener('contextmenu',onMenu,true);document.removeEventListener('pointermove',onPointer,true);if(hintRaf)cancelAnimationFrame(hintRaf);hintRaf=0;}
onMounted(activate);onActivated(activate);onDeactivated(deactivate);onBeforeUnmount(deactivate);
</script>
<template>
  <main class="page active threshold-home">
    <ClueBoard3D />
    <div ref="hintNode" class="home-nav-hint" :class="{'is-visible':hintVisible}" aria-hidden="true">Right-click to navigate</div>
  </main>
</template>
<style scoped>
.home-nav-hint{position:fixed;left:0;top:0;white-space:nowrap;z-index:6;pointer-events:none;opacity:0;transform:translate3d(50vw,50vh,0);font:400 10px/1.4 'JetBrains Mono',monospace;letter-spacing:.045em;text-transform:uppercase;color:var(--text-primary);transition:opacity .65s}
.home-nav-hint.is-visible{opacity:.65}
.threshold-home:has(.cb3.is-focused,.cb3.is-workstation,.records[open]) .home-nav-hint{opacity:0}
@media(max-width:768px),(pointer:coarse){.home-nav-hint{display:none}}
@media(prefers-reduced-motion:reduce){.home-nav-hint{transition:none}}
</style>
