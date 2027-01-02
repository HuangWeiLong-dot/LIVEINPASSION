<script setup>
import { onMounted,onActivated,onDeactivated,onBeforeUnmount,ref,watch } from 'vue';
import { useTheme } from '../composables/useTheme.js';
import cutout from '../assets/portrait/individuation-cutout.png';
import {registerPageAnchor,sharedFlight} from '../composables/usePageTransition.js';

const props=defineProps({visible:Boolean});
const emit=defineEmits(['ready','unavailable']);
const { isDark }=useTheme();
const host=ref(null),canvas=ref(null),loaded=ref(false);
let points=[],buckets=[],ctx=null,observer,frame=0,active=false,disposed=false,initialized=false,birth=0,last=0,w=1,h=1,dpr=1;
const pointer={x:-10000,y:-10000};
let releaseAnchor=null;
const rand=(()=>{let n=1729331;return()=>{n=(Math.imul(1664525,n)+1013904223)>>>0;return n/4294967296;};})();
function resize(){
  if(!canvas.value||!host.value)return;
  const width=host.value.clientWidth,height=host.value.clientHeight;
  if(!width||!height)return;
  w=width;h=height;dpr=Math.min(devicePixelRatio||1,2);
  canvas.value.width=Math.round(w*dpr);canvas.value.height=Math.round(h*dpr);
  ctx=canvas.value.getContext('2d');
}
async function load(){
  if(initialized)return;initialized=true;
  const image=new Image();image.src=cutout;
  try{await image.decode();}catch{if(!disposed)emit('unavailable');return;}
  if(disposed)return;
  // Rebuild the historical planar portrait from the exact transparent
  // cutout. Alpha and photo luminance, not a GLB or a depth map, determine
  // which pixels become particles (as in the original HeroConcept).
  const c=document.createElement('canvas');c.width=90;c.height=Math.round(90*image.naturalHeight/image.naturalWidth);
  const source=c.getContext('2d',{willReadFrequently:true});source.drawImage(image,0,0,c.width,c.height);
  const pixels=source.getImageData(0,0,c.width,c.height).data;
  for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
    const i=(y*c.width+x)*4,alpha=pixels[i+3]/255,luma=(.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2])/255;
    if(alpha<.5||luma<26/255)continue;
    const shade=Math.min(11,Math.floor(luma*12));
    points.push({x:(x+.5)/c.width,y:(y+.5)/c.height,luma,shade,seed:rand(),angle:rand()*Math.PI*2,drift:.45+rand()*1.4,range:rand()});
  }
  points.sort((a,b)=>a.shade-b.shade);
  for(let i=0;i<points.length;){let j=i+1;while(j<points.length&&points[j].shade===points[i].shade)j++;buckets.push({start:i,end:j,level:points[i].shade/11});i=j;}
  loaded.value=true;birth=performance.now()-(sharedFlight.value?.name==='me'?1900:0);resize();emit('ready');
}
function motion(event){
  const r=host.value?.getBoundingClientRect();if(!r||event.pointerType==='touch')return;
  pointer.x=event.clientX-r.left;pointer.y=event.clientY-r.top;
}
function clearPointer(){pointer.x=pointer.y=-10000;}
function draw(now){
  if(!active||disposed)return;
  if(props.visible&&loaded.value&&ctx&&now-last>29){
    last=now;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    const imgW=Math.min(w,h*.75),imgH=imgW*4/3,ox=(w-imgW)/2,oy=(h-imgH)/2;
    const t=Math.max(0,Math.min(1,(now-birth)/1900)),gather=t*t*(3-2*t),phase=now*.0007;
    const radius=imgW*.22;
    for(const bucket of buckets){
      const l=bucket.level,gray=Math.round(Math.min(242,38+l*215)),v=isDark.value?gray:255-gray;
      ctx.fillStyle='rgb('+v+','+v+','+v+')';
      const path=new Path2D();
      for(let i=bucket.start;i<bucket.end;i++){
        const p=points[i],tx=ox+p.x*imgW,ty=oy+p.y*imgH;
        const d=Math.hypot(tx-pointer.x,ty-pointer.y);
        const focus=Math.pow(Math.max(0,1-d/radius),2);
        const sway=(1-focus)*(1.9*p.drift);
        const edge=Math.min(p.x,1-p.x,p.y,1-p.y);
        const fade=Math.max(0,Math.min(1,edge/.07));if(p.seed>fade*fade*(3-2*fade))continue;
        const spread=(1-gather)*(55+p.range*150);
        const x=tx+Math.sin(phase+p.angle*2)*sway+Math.cos(p.angle)*spread;
        const y=ty+Math.cos(phase*.84+p.angle*3)*sway+Math.sin(p.angle)*spread;
        const r=(w<250?.65:.83)+(l*.38)+(focus*.25);
        path.moveTo(x+r,y);path.arc(x,y,r,0,Math.PI*2);
      }
      ctx.globalAlpha=(.54+l*.44)*(.3+.7*gather);
      ctx.fill(path);
    }
    ctx.globalAlpha=1;
  }
  frame=requestAnimationFrame(draw);
}
function actualPlanarAnchor(){
  if(!active||!loaded.value||!props.visible||!ctx||!canvas.value||Number(getComputedStyle(host.value).opacity)<.98)return null;
  const r=canvas.value.getBoundingClientRect(),cw=canvas.value.width,ch=canvas.value.height;
  const pixels=ctx.getImageData(0,0,cw,ch).data;
  let minX=cw,minY=ch,maxX=-1,maxY=-1;
  for(let y=0;y<ch;y++)for(let x=0;x<cw;x++)if(pixels[(y*cw+x)*4+3]>18){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
  if(maxX<minX)return null;
  return {kind:'me-portrait',x:r.x+minX/cw*r.width,y:r.y+minY/ch*r.height,width:(maxX-minX+1)/cw*r.width,height:(maxY-minY+1)/ch*r.height};
}
function activate(){if(active)return;active=true;releaseAnchor=registerPageAnchor('me',actualPlanarAnchor);load();resize();if(!observer&&host.value){observer=new ResizeObserver(resize);observer.observe(host.value);}window.addEventListener('pointermove',motion,{passive:true});window.addEventListener('blur',clearPointer);frame=requestAnimationFrame(draw);}
function deactivate(){releaseAnchor?.();releaseAnchor=null;active=false;cancelAnimationFrame(frame);window.removeEventListener('pointermove',motion);window.removeEventListener('blur',clearPointer);clearPointer();}
watch(()=>props.visible,v=>{if(v)birth=performance.now()-(sharedFlight.value?.name==='me'?1900:0);});
onMounted(activate);onActivated(activate);onDeactivated(deactivate);onBeforeUnmount(()=>{disposed=true;deactivate();observer?.disconnect();});
</script>

<template>
  <div ref="host" class="me-planar-portrait" :class="{'is-visible':visible&&loaded}" role="img" aria-label="Individuation, a planar particle self-portrait">
    <canvas ref="canvas" aria-hidden="true"></canvas>
  </div>
</template>

<style scoped>
.me-planar-portrait{position:absolute;left:50%;top:43%;width:min(390px,33vw);height:min(430px,48vh);transform:translate3d(calc(-50% + var(--dx,0px)*.89),calc(-50% + var(--dy,0px)*.89),0);z-index:2;opacity:0;transition:opacity 1.4s ease;pointer-events:none}
.me-planar-portrait.is-visible{opacity:1}
.me-planar-portrait canvas{display:block;width:100%;height:100%}
@media(max-width:720px){.me-planar-portrait{top:36%;width:62vw;height:32vh}}
@media(prefers-reduced-motion:reduce){.me-planar-portrait{transition:none}}
</style>