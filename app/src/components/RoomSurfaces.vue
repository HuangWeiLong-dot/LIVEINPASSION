<script setup>
import {onMounted,onBeforeUnmount,ref,nextTick} from 'vue';
// The wall and desk shared a single solid paper color. Rendering two identical
// planes every camera frame offered no pixels that CSS cannot provide, but
// introduced a separate GPU frame and repeated synchronous layout reads.
const surface=ref(null);
const BASE_Z=6,FOV=38,halfTan=Math.tan(FOV*Math.PI/360);
let root=null,observer=null,geometry=null,deskTarget=null,progress=0,deskProgress=0;
function px(el,property,fallback){const n=parseFloat(getComputedStyle(el)[property]);return Number.isFinite(n)?n:fallback;}
function measure(){
  if(!surface.value||!root)return;
  const w=surface.value.clientWidth,h=surface.value.clientHeight,board=root.querySelector('.cb3-stage');
  if(!w||!h||!board)return;
  const height=2*BASE_Z*halfTan,aspect=w/h,mobile=aspect<=1;
  const bw=px(board,'width',board.offsetWidth),bh=px(board,'height',board.offsetHeight),bt=px(board,'top',board.offsetTop);
  const magnification=Math.min(w*.9/Math.max(1,bw),h*.8/Math.max(1,bh));
  const centerY=(.5-(bt+bh/2)/h)*height;
  const depth=BASE_Z*(1-(mobile?.25:.22)/(mobile?.37:.39));
  geometry={w,h,height,aspect,depth,boardScale:magnification,boardY:centerY+.02*height/magnification};
  deskTarget=null;
  if(deskProgress>0)measureDesk();
  draw();
}
function measureDesk(){
  if(!geometry)return;
  const screen=root.querySelector('.screen-anchor'),plate=screen?.offsetParent;if(!screen||!plate)return;
  const {w,h,height,aspect,depth}=geometry,trans=new DOMMatrixReadOnly(getComputedStyle(plate).transform);
  const sw=px(screen,'width',screen.offsetWidth),sh=px(screen,'height',screen.offsetHeight);
  const left=px(plate,'left',plate.offsetLeft)+trans.e+px(screen,'left',screen.offsetLeft);
  const top=px(plate,'top',plate.offsetTop)+trans.f+px(screen,'top',screen.offsetTop);
  const cx=left+sw/2,cy=top+sh/2,scale=Math.min(w*.86/sw,h*.77/sh),worldH=height*(BASE_Z-depth)/BASE_Z;
  deskTarget={x:(cx/w-.5)*worldH*aspect,y:(.5-cy/h)*worldH,scale};
}
function projection(z,cam){
  const denom=Math.max(.03,cam.z-z),f=geometry.h/(2*halfTan*denom),scale=(BASE_Z-z)/denom;
  return `translate3d(${-cam.x*f}px,${cam.y*f}px,0) scale(${scale})`;
}
function draw(){
  if(!geometry||!root)return;
  const {depth,boardScale,boardY}=geometry;
  let cam;
  // Ease in projected scale rather than world Z. A linear world-Z dolly
  // accelerates dramatically near its destination and exposes raster jitter.
  if(deskProgress>0&&deskTarget){
    const {x,y,scale:targetScale}=deskTarget,scale=1+(targetScale-1)*deskProgress;
    const fraction=deskProgress*targetScale/scale;
    cam={x:x*fraction,y:y*fraction,z:depth+(BASE_Z-depth)/scale};
  }else{
    const scale=1+(boardScale-1)*progress;
    cam={x:0,y:boardY*progress*boardScale/scale,z:BASE_Z/scale};
  }
  root.style.setProperty('--wall-view',projection(0,cam));
  root.style.setProperty('--desk-view',projection(depth,cam));
  const deskDenom=Math.max(.03,cam.z-depth),deskF=geometry.h/(2*halfTan*deskDenom);
  root.style.setProperty('--desk-scale',(BASE_Z-depth)/deskDenom);
  root.style.setProperty('--desk-x',(-cam.x*deskF)+'px');
  root.style.setProperty('--desk-y',(cam.y*deskF)+'px');
  root.style.setProperty('--desk-visible',cam.z>depth+.03?'visible':'hidden');
}
function travelDesk(amount){
  if(deskProgress===0&&amount>0){if(!geometry)measure();measureDesk();}
  deskProgress=amount;progress=0;draw();if(amount===0)deskTarget=null;
}
function travel(amount){progress=amount;deskProgress=0;deskTarget=null;draw();}
defineExpose({travel,travelDesk});
onMounted(async()=>{await nextTick();root=surface.value?.parentElement;if(!root)return;observer=new ResizeObserver(measure);observer.observe(surface.value);const board=root.querySelector('.cb3-stage');if(board)observer.observe(board);measure();});
onBeforeUnmount(()=>{observer?.disconnect();root=null;});
</script>
<template><div ref="surface" class="surfaces" aria-hidden="true" /></template>
<style scoped>
.is-dark .surfaces{opacity:0}
.surfaces{transition:opacity var(--room-fade,1.5s cubic-bezier(.45,0,.25,1));background:#f6f6f6;display:block;position:fixed;inset:0;width:100%;height:100%;pointer-events:none}
@media(prefers-reduced-motion:reduce){.surfaces{transition:none}}
</style>
