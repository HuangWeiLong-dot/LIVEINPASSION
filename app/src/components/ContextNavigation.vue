<script setup>
import { computed,nextTick,onBeforeUnmount,onMounted,reactive,ref,watch } from 'vue';
import { useRoute,useRouter } from 'vue-router';
import gsap from 'gsap';
import { useBrandOverlay } from '../composables/useBrandOverlay.js';
import { useTheme } from '../composables/useTheme.js';
import { prepareSharedNavigation } from '../composables/usePageTransition.js';
import { RouteModuleError } from '../router/routeModules.js';
import { useMusicPlayer } from '../composables/useMusicPlayer.js';

const route=useRoute(),router=useRouter();
const {uiReady,visible:brandVisible,switchTheme}=useBrandOverlay();
const {isDark}=useTheme();
const {togglePlayer,playerVisible}=useMusicPlayer();
const entries=[{label:'THRESHOLD',to:'/threshold'},{label:'ECHOES',to:'/echoes'},{label:'REVERIE',to:'/reverie'},{label:'AFTERIMAGE',to:'/afterimage'},{label:'CONTINUUM',to:'/continuum'},{label:'INDIVIDUATION',to:'/individuation'},{label:'MARGINALIA',to:'/marginalia'}];
const STEP=360/entries.length;
const photoIndex=entries.findIndex(item=>item.to==='/afterimage');
const open=ref(false),selected=ref(0),darkroom=ref(false);
const size=ref(176);
const center=reactive({x:0,y:0});
const wheel=reactive({turn:0,radius:0,alpha:0});
const menu=ref(null),trigger=ref(null);
let focused=null,closing=false,holdTimer=0,scrollTotal=0,lastScroll=0,lastStep=0;
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const activeIndex=computed(()=>{
  if(route.name==='not-found')return 0;
  const p=route.path;
  return Math.max(0,entries.findIndex(item=>p===item.to||p.startsWith(item.to+'/')));
});
const positions=computed(()=>entries.map((_,i)=>{
  const a=(i*STEP+wheel.turn)*Math.PI/180,r=size.value*wheel.radius;
  return {x:Math.sin(a)*r,y:-Math.cos(a)*r};
}));
function fit(x,y){
  size.value=Math.max(56,Math.min(176,(innerHeight-176)/2,(innerWidth-214)/2));
  const mx=size.value+85,top=size.value+52,bottom=size.value+80;
  return {x:Math.max(mx,Math.min(innerWidth-mx,x)),y:Math.max(top,Math.min(innerHeight-bottom,y))};
}
function resetHold(){clearTimeout(holdTimer);holdTimer=0;darkroom.value=false;}
function startHold(){resetHold();if(selected.value===photoIndex)holdTimer=setTimeout(()=>{if(open.value&&selected.value===photoIndex)darkroom.value=true;},3000);}
function select(i,keyboard=false){
  i=(i+entries.length)%entries.length;
  if(i!==selected.value){
    selected.value=i;startHold();
    const desired=-i*STEP;
    const nearest=desired+360*Math.round((wheel.turn-desired)/360);
    gsap.to(wheel,{turn:nearest,duration:reduced()?0:.58,ease:'power3.out',overwrite:'auto'});
  }
  if(keyboard)nextTick(()=>menu.value?.querySelector('[data-orbit-index="'+i+'"]')?.focus({preventScroll:true}));
}
function show(x,y,keyboard=false){
  if(!uiReady.value||brandVisible.value||document.documentElement.dataset.themeTransition)return;
  gsap.killTweensOf(wheel);gsap.killTweensOf(center);clearTimeout(holdTimer);
  focused=document.activeElement;closing=false;darkroom.value=false;
  const pos=fit(x,y);
  center.x=x;center.y=y;selected.value=activeIndex.value;
  wheel.turn=-selected.value*STEP-360;wheel.radius=0;wheel.alpha=0;
  scrollTotal=0;lastScroll=0;lastStep=0;open.value=true;
  document.documentElement.classList.add('nav-curtain-open');
  gsap.to(center,{x:pos.x,y:pos.y,duration:reduced()?0:.53,ease:'power3.out'});
  gsap.to(wheel,{turn:-selected.value*STEP,radius:1,alpha:1,duration:reduced()?0:.88,ease:'power3.out'});
  if(keyboard)nextTick(()=>menu.value?.querySelector('[data-orbit-index="'+selected.value+'"]')?.focus({preventScroll:true}));
}
function finish(restore=true){
  open.value=false;closing=false;resetHold();scrollTotal=0;lastScroll=0;lastStep=0;
  document.documentElement.classList.remove('nav-curtain-open');
  if(restore&&focused?.isConnected)focused.focus?.({preventScroll:true});
  focused=null;
}
function close(immediate=false,restore=true){
  if(!open.value)return;gsap.killTweensOf(wheel);gsap.killTweensOf(center);
  if(immediate||reduced()){finish(restore);return;}
  closing=true;gsap.to(wheel,{radius:0,alpha:0,duration:.25,ease:'power2.in',onComplete:()=>finish(restore)});
}
function choose(i=selected.value){
  if(!open.value||closing)return;
  const destination=i===photoIndex&&darkroom.value?'/afterimage/undeveloped':entries[i].to;
  const source=menu.value?.querySelector('[data-orbit-index="'+i+'"]');
  if(destination!==route.path)prepareSharedNavigation(source,i===photoIndex&&darkroom.value?'UNDEVELOPED':entries[i].label);
  close(true,false);router.push(destination).catch(error=>{if(!(error instanceof RouteModuleError))console.error(error);});
}
function tool(which,event=null){
  const r=which==='theme'?menu.value?.querySelector('[data-orbit-tool=theme]')?.getBoundingClientRect():null;
  close(true,false);
  if(which==='back'){if(window.history.state?.back)router.back();else router.push('/threshold');}
  if(which==='theme')switchTheme(event?.detail?{x:event.clientX,y:event.clientY}:r?{x:r.left+r.width/2,y:r.top+r.height/2}:{x:center.x,y:center.y});
  if(which==='player')togglePlayer();
}
function isNativeTarget(e){
  return e.shiftKey||e.target?.closest?.('input,textarea,select,[contenteditable=true]')||!!window.getSelection()?.toString().trim();
}
function context(e){
  if(!uiReady.value||brandVisible.value||isNativeTarget(e))return;
  e.preventDefault();e.stopPropagation();
  if(open.value){if(!closing)close();return;}
  show(e.clientX,e.clientY);
}
function suppressRight(e){
  if(e.button===2&&uiReady.value&&!brandVisible.value&&!isNativeTarget(e))e.stopPropagation();
}
function blankClick(e){
  if(closing)return;
  if(e.target.closest?.('.orbit-entry,.orbit-tools'))return;
  const distance=Math.hypot(e.clientX-center.x,e.clientY-center.y);
  if(distance>=37&&distance<=size.value+85)choose();else close();
}
function scroll(e){
  e.preventDefault();e.stopPropagation();
  if(closing||wheel.radius<.85||!e.deltaY)return;
  const now=performance.now();
  const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?innerHeight:1);
  if(now-lastScroll>160||Math.sign(delta)!==Math.sign(scrollTotal))scrollTotal=0;
  lastScroll=now;
  if(now-lastStep<240)return;
  scrollTotal+=delta;
  if(Math.abs(scrollTotal)<36)return;
  select(selected.value+Math.sign(scrollTotal));scrollTotal=0;lastStep=now;
}
function key(e){
  if(!open.value){
    if((e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))&&!e.target?.closest?.('input,textarea,select,[contenteditable=true]')){e.preventDefault();e.stopPropagation();const r=document.activeElement?.getBoundingClientRect();show(r&&r.width?Math.max(0,r.x+r.width/2):innerWidth/2,r&&r.height?Math.max(0,r.y+r.height/2):innerHeight/2,true);}
    return;
  }
  if(!['Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter',' ','Tab'].includes(e.key))return;
  if(e.key==='Tab'){
    const targets=[...menu.value.querySelectorAll('button')];const i=targets.indexOf(document.activeElement);e.preventDefault();e.stopPropagation();targets[(i+(e.shiftKey?-1:1)+targets.length)%targets.length]?.focus({preventScroll:true});return;
  }
  e.preventDefault();e.stopPropagation();
  if(e.key==='Escape'){close();return;}
  if(e.key==='Enter'||e.key===' '){const action=document.activeElement?.dataset.orbitTool;if(action)tool(action);else choose();return;}
  select(selected.value+(['ArrowDown','ArrowRight'].includes(e.key)?1:-1),true);
}
function showKeyboard(){show(innerWidth/2,innerHeight/2,true);}
function resize(){if(open.value){const pos=fit(center.x,center.y);center.x=pos.x;center.y=pos.y;}}
watch(()=>route.fullPath,()=>close(true,false));
watch(brandVisible,v=>{if(v)close(true,false);});
onMounted(()=>{
  document.addEventListener('contextmenu',context,true);
  document.addEventListener('pointerdown',suppressRight,true);
  document.addEventListener('pointerup',suppressRight,true);
  document.addEventListener('keydown',key,true);
  window.addEventListener('resize',resize);
});
onBeforeUnmount(()=>{
  close(true,false);gsap.killTweensOf(wheel);gsap.killTweensOf(center);resetHold();
  document.removeEventListener('contextmenu',context,true);
  document.removeEventListener('pointerdown',suppressRight,true);
  document.removeEventListener('pointerup',suppressRight,true);
  document.removeEventListener('keydown',key,true);
  window.removeEventListener('resize',resize);
});
</script>
<template>
  <button ref="trigger" class="orbit-access" type="button" @click="showKeyboard">Navigation · right click</button>
  <Teleport to="body">
    <div v-if="open" class="orbit-overlay" :style="{opacity:wheel.alpha}" @click="blankClick" @wheel.prevent="scroll">
      <div ref="menu" class="orbit-wheel" role="menu" aria-label="Site navigation wheel" :style="{left:center.x+'px',top:center.y+'px'}">
        <span class="orbit-origin" aria-hidden="true"></span>
        <span class="orbit-hint" aria-hidden="true">Scroll / click</span>
        <button v-for="(item,i) in entries" :key="item.to" class="orbit-entry" :class="{'is-selected':i===selected,'is-current':i===activeIndex}" :data-orbit-index="i" :tabindex="i===selected?0:-1" :style="{left:positions[i].x+'px',top:positions[i].y+'px'}" :aria-current="i===activeIndex?'page':null" role="menuitem" type="button" @click.stop="choose($event.detail ? selected : i)">{{ i===photoIndex&&darkroom?'UNDEVELOPED':item.label }}</button>
        <nav class="orbit-tools" :style="{top:(size*wheel.radius+48)+'px'}" aria-label="Tools" @click.stop>
          <button data-orbit-tool="back" type="button" @click="tool('back')">BACK</button>
          <button data-orbit-tool="theme" type="button" @click="tool('theme',$event)">{{isDark?'LIGHT':'DARK'}}</button>
          <button data-orbit-tool="player" type="button" :aria-pressed="playerVisible" @click="tool('player')">PLAYER</button>
        </nav>
      </div>
    </div>
  </Teleport>
</template>
<style scoped>
.orbit-access{position:fixed;left:12px;top:12px;z-index:5100;clip-path:inset(50%);height:1px;width:1px;overflow:hidden;border:0;background:var(--bg);color:var(--text-primary);font:12px 'JetBrains Mono',monospace}
.orbit-access:focus-visible{clip-path:none;height:auto;width:auto;padding:10px}
/* Architectural typography, not a dashboard or instrument dial. */
.orbit-overlay{position:fixed;inset:0;z-index:85000;background:color-mix(in srgb,var(--bg) 84%,transparent);backdrop-filter:blur(6px);touch-action:none;overflow:hidden}
.orbit-wheel{position:absolute;width:0;height:0;isolation:isolate;color:var(--text-primary)}
.orbit-origin{position:absolute;width:7px;height:7px;background:var(--text-primary);transform:translate(-50%,-50%);pointer-events:none}
.orbit-hint{position:absolute;left:0;top:21px;transform:translateX(-50%);white-space:nowrap;pointer-events:none;font:400 9px/1.3 'JetBrains Mono',monospace;letter-spacing:.02em;color:color-mix(in srgb,var(--text-primary) 39%,transparent)}
.orbit-entry{position:absolute;transform:translate(-50%,-50%) scale(1);border:0;background:transparent;padding:11px 12px;white-space:nowrap;cursor:pointer;font:400 21px/.94 'Poppins',sans-serif;letter-spacing:-.06em;text-transform:none;color:color-mix(in srgb,var(--text-primary) 35%,transparent);transition:color .42s,transform .46s cubic-bezier(.2,.7,.2,1);outline-offset:4px}
.orbit-entry.is-current{color:color-mix(in srgb,var(--text-primary) 59%,transparent)}
.orbit-entry.is-selected{transform:translate(-50%,-50%) scale(1.95);color:var(--text-primary);z-index:2}
.orbit-entry:focus-visible{outline:1px solid color-mix(in srgb,var(--text-primary) 62%,transparent)}
.orbit-tools{position:absolute;left:0;transform:translateX(-50%);display:flex;gap:24px;white-space:nowrap}
.orbit-tools button{background:none;border:0;color:color-mix(in srgb,var(--text-primary) 42%,transparent);font:400 10px/1 'JetBrains Mono',monospace;letter-spacing:.02em;cursor:pointer;padding:8px;transition:color .25s}
.orbit-tools button:hover,.orbit-tools button:focus-visible{color:var(--text-primary)}
@media(max-height:560px){.orbit-entry{font-size:15px}.orbit-entry.is-selected{transform:translate(-50%,-50%) scale(1.7)}.orbit-tools{gap:12px}}
</style>