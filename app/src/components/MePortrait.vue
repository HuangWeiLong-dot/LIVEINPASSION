<script setup>
import { onActivated,onBeforeUnmount,onDeactivated,onMounted,ref } from 'vue';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import bustUrl from '../assets/portrait/bust.glb?url';
import {registerPageAnchor} from '../composables/usePageTransition.js';


const props=defineProps({visible:Boolean});
const emit=defineEmits(['ready','unavailable']);
const host=ref(null),loaded=ref(false);
let renderer,scene,camera,rig,model,resizeObserver,frame=0,active=false,disposed=false,started=false;
let last=0,nod=-10000,releaseAnchor=null;
const aim=new THREE.Vector2(),rotation=new THREE.Vector2();
function point(event){
  if(event.pointerType==='touch')return;
  aim.set((event.clientX/innerWidth-.5)*2,(event.clientY/innerHeight-.5)*2);
}
function reset(){aim.set(0,0);}
function doNod(){nod=performance.now();}
function size(){
  if(!renderer||!host.value)return;
  const w=host.value.clientWidth,h=host.value.clientHeight;
  if(w<1||h<1)return;
  // Deliberate coarse pixel-rendering, not a blur over the full-resolution face.
  renderer.setPixelRatio(1);
  renderer.setSize(Math.max(16,Math.round(w/8)),Math.max(16,Math.round(h/8)),false);
  camera.aspect=w/h;camera.updateProjectionMatrix();
}
function loop(now){
  if(!active||disposed||!renderer)return;
  const dt=Math.min(.04,(now-last)/1000||.016);last=now;
  if(props.visible&&loaded.value){
    rotation.x=THREE.MathUtils.damp(rotation.x,aim.x*.25,4.6,dt);
    rotation.y=THREE.MathUtils.damp(rotation.y,aim.y*.13,4.6,dt);
    const age=(now-nod)/1000,n=age>=0&&age<1.2?Math.sin(age/1.2*Math.PI)*.13:0;
    rig.rotation.y=rotation.x;
    rig.rotation.x=rotation.y+n;
    rig.position.y=.006*Math.sin(now*.001);
    renderer.render(scene,camera);
  }
  frame=requestAnimationFrame(loop);
}
async function init(){
  if(started||!host.value)return;
  started=true;
  try{
    renderer=new THREE.WebGLRenderer({alpha:true,antialias:false,powerPreference:'high-performance'});
    renderer.setClearColor(0,0);renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.toneMapping=THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure=.95;
    host.value.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-hidden','true');
    scene=new THREE.Scene();
    camera=new THREE.PerspectiveCamera(28,1,.01,20);
    camera.position.set(0,.035,2.65);camera.lookAt(0,.02,0);
    const ambient=new THREE.HemisphereLight(0xe5ebf5,0x252527,1.12);scene.add(ambient);
    const key=new THREE.DirectionalLight(0xf1f2f5,2.1);key.position.set(-2.2,2.2,3.4);scene.add(key);
    const fill=new THREE.DirectionalLight(0xa4adc0,.45);fill.position.set(2,0,3);scene.add(fill);
    const rim=new THREE.DirectionalLight(0xc2d0e8,2.6);rim.position.set(1.1,2.5,-2.3);scene.add(rim);
    rig=new THREE.Group();scene.add(rig);
    model=new THREE.Group();rig.add(model);
    size();resizeObserver=new ResizeObserver(size);resizeObserver.observe(host.value);
    const loader=new GLTFLoader();
    const bust=await loader.loadAsync(bustUrl);
    if(disposed)return;
    bust.scene.rotation.y=-Math.PI/2;model.add(bust.scene);
    model.traverse(o=>{
      if(!o.isMesh)return;
      o.material=o.material.clone();
      o.material.roughness=.85;o.material.metalness=0;
      o.material.onBeforeCompile=shader=>{
        shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\n diffuseColor.rgb=vec3(dot(diffuseColor.rgb,vec3(.299,.587,.114)));');
      };
    });
    const box=new THREE.Box3().setFromObject(model),center=box.getCenter(new THREE.Vector3()),dim=box.getSize(new THREE.Vector3());
    const fit=.90/Math.max(dim.y,dim.x);
    model.scale.setScalar(fit);
    model.position.copy(center).multiplyScalar(-fit);
    camera.position.z=2.05;camera.lookAt(0,.015,0);
    loaded.value=true;size();emit('ready');
  }catch(err){console.warn('Portrait asset unavailable',err);if(!disposed)emit('unavailable');}
}
function actualPortraitAnchor(){
  if(!active||!loaded.value||!props.visible||!renderer||!host.value||Number(getComputedStyle(host.value).opacity)<.98)return null;
  // The portrait is intentionally rendered at low resolution. Reading its
  // alpha once for a handoff is tiny and gives the real silhouette rather than
  // the padded host rectangle, in CSS pixels at any DPR or viewport size.
  renderer.render(scene,camera);
  const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  if(!w||!h)return null;
  const pixels=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  let minX=w,minY=h,maxX=-1,maxY=-1;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(pixels[(y*w+x)*4+3]>18){
    minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
  }
  if(maxX<minX)return null;
  const r=renderer.domElement.getBoundingClientRect();
  return {kind:'me-portrait',x:r.left+minX/w*r.width,y:r.top+(h-1-maxY)/h*r.height,
    width:(maxX-minX+1)/w*r.width,height:(maxY-minY+1)/h*r.height};
}
function activate(){
  if(active)return;active=true;releaseAnchor=registerPageAnchor('me',actualPortraitAnchor);init();last=performance.now();cancelAnimationFrame(frame);frame=requestAnimationFrame(loop);
  window.addEventListener('pointermove',point,{passive:true});
  window.addEventListener('blur',reset);
}
function deactivate(){releaseAnchor?.();releaseAnchor=null;active=false;cancelAnimationFrame(frame);window.removeEventListener('pointermove',point);window.removeEventListener('blur',reset);reset();}
function dispose(){
  disposed=true;deactivate();resizeObserver?.disconnect();
  model?.traverse(o=>{if(o.isMesh){o.geometry?.dispose();o.material?.map?.dispose();o.material?.dispose();}});
  renderer?.forceContextLoss();renderer?.dispose();renderer?.domElement.remove();
}
onMounted(activate);onActivated(activate);onDeactivated(deactivate);onBeforeUnmount(dispose);
</script>

<template>
  <button ref="host" class="me-portrait" :class="{'is-visible':visible&&loaded}" type="button" aria-label="Interactive 3D self-portrait" @click="doNod"></button>
</template>

<style scoped>
.me-portrait{position:absolute;display:block;left:50%;top:43%;width:min(380px,32vw);height:min(420px,47vh);transform:translate3d(calc(-50% + var(--dx,0px)*.89),calc(-50% + var(--dy,0px)*.89),0);z-index:2;border:0;padding:0;background:none;cursor:pointer;opacity:0;transition:opacity .35s ease;pointer-events:none;filter:grayscale(1);mask-image:linear-gradient(to bottom,#000 0%,#000 calc(100% - clamp(5px,1vh,9px)),transparent 100%);}
.me-portrait.is-visible{opacity:1;pointer-events:auto}
.me-portrait :deep(canvas){display:block;width:100%;height:100%;image-rendering:pixelated;image-rendering:crisp-edges;image-rendering:pixelated}
.me-portrait:focus-visible{outline:1px solid color-mix(in srgb,var(--text-primary) 35%,transparent)}
@media(max-width:720px){.me-portrait{top:36%;width:60vw;height:32vh}}
@media(prefers-reduced-motion:reduce){.me-portrait{transition:none}}
</style>