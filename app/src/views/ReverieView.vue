<script setup>
import { siteDarkBackground } from '../composables/useTheme.js';
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import * as THREE from 'three';
import { gsap } from 'gsap';
import { registerPageAnchor } from '../composables/usePageTransition.js';
import { reverieFragments } from '../data/fragments.js';

const fragments = reverieFragments;
const count = fragments.length;
function chooseHero(){
  if(count<2)return 0;
  let previous=-1;
  try{previous=fragments.findIndex(f=>String(f.id)===sessionStorage.getItem('reverie:last-hero'));}catch{}
  let index=Math.floor(Math.random()*(previous<0?count:count-1));
  if(previous>=0&&index>=previous)index++;
  try{sessionStorage.setItem('reverie:last-hero',String(fragments[index].id));}catch{}
  return index;
}
const heroIndex=chooseHero();
const track = ref(null);
const stage = ref(null);
const gl = ref(null);
const focused = ref(false);
const scrollHintOpacity = ref(1);
const focusSpeech = ref('' );
const fallback = ref(false);
const serial = i => String(count - i).padStart(2, '0');
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const mix = (a, b, t) => a + (b - a) * t;
const damping = (a,b,rate,dt) => mix(a,b,1-Math.exp(-rate*dt));
const eased = (p, start, duration, name) => gsap.parseEase(name)(clamp((p - start) / duration));

// The reference uses a progressively bent 20×9 cylindrical wall.
// Retain the same scene scale and timing, but render original writings.
const config = { radius: 5.4, centerDepth: 2.2, columns: 20, rows: 9,
  rowGap: 2.2, width: .9, height: .675, rise: 5.6, tilt: -.3 };
const tau = Math.PI * 2;
const FOLD_END = .46, DOCK_START = .13, DOCK_DURATION = .28;
const pointer = new THREE.Vector2();
const pointerSmooth = new THREE.Vector2();
const raycaster = new THREE.Raycaster();
const fogColor = new THREE.Color();
const uniforms = { fogColor: { value: fogColor }, fogStart: { value: 40 },
  fogEnd: { value: 60 } };
const vertexShader = `
  varying vec2 sampleUV;
  varying float cameraDepth;
  void main() {
    sampleUV = uv;
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    cameraDepth = -viewPosition.z;
    gl_Position = projectionMatrix * viewPosition;
  }
`;
const fragmentShader = `
  uniform sampler2D literaryTexture;
  uniform vec2 crop;
  uniform vec3 fogColor;
  uniform float fogStart;
  uniform float fogEnd;
  varying vec2 sampleUV;
  varying float cameraDepth;
  void main() {
    vec2 center = (sampleUV - .5) * crop + .5;
    vec3 ink = texture2D(literaryTexture, center).rgb;
    float outside = step(center.x,0.0)+step(1.0,center.x)+step(center.y,0.0)+step(1.0,center.y);
    ink = mix(ink,fogColor,clamp(outside,0.0,1.0));
    float depthFade = smoothstep(fogStart, fogEnd, cameraDepth);
    gl_FragColor = vec4(mix(ink, fogColor, depthFade), 1.0);
    #include <colorspace_fragment>
  }
`;

let renderer, scene, camera, root, ring, geometry, hero, textures = [], pieces = [];
let frame = 0, target = 0, current = 0, lastTime = 0, scrollVelocity = 0, lastScroll = 0, lastScrollTime = 0;
let running = false, intersecting = true, themeObserver, resizeObserver, visibilityObserver;
let warmHandle=0,warmIdle=false,warmQueue=[],textureUsers=new Map(),renderDirty=true;
let pointerInside = false, themeKey = '', palette = null;
let scrollBase=0;
let focus=null, sceneTime=0;
let dragging=false, moved=false, suppressClick=false, dragPointer=-1;
let dragLastX=0, dragLastY=0, dragLastTime=0, dragDistance=0;
let dragYaw=0, dragY=0, yawTarget=0, yTarget=0, velocityYaw=0, velocityY=0;
const loopY=v=>{const period=config.rows*config.rowGap;return ((v+period/2)%period+period)%period-period/2;};
const debug=typeof window!=='undefined'&&new URLSearchParams(window.location.search).has('debug');

function getPalette() {
  const dark = document.documentElement.classList.contains('dark');
  return dark ? { key:'dark', bg:siteDarkBackground(), paper:'#101010', text:'#eeeeee', muted:'#a1a1a1' }
    : { key:'light', bg:'#fafafa', paper:'#ededed', text:'#171717', muted:'#626262' };
}

function plainBody(html) {
  const parsed = new DOMParser().parseFromString(
    String(html || '').replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/p\s*>/gi, '\n\n'), 'text/html');
  return (parsed.body.textContent || '').replace(/\r/g, '').trim();
}

function linesFor(ctx, text, width, maxLines) {
  const lines = [];
  for (const para of text.split('\n')) {
    if (!para.trim()) continue;
    let line = '';
    const tokens = para.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|\s+/gu) || [];
    for (const token of tokens) {
      if (ctx.measureText(line + token).width > width && line.trim()) {
        lines.push(line.trimEnd()); line = token.trimStart();
        if (lines.length >= maxLines) return lines;
      } else line += token;
    }
    lines.push(line.trimEnd());
    if (lines.length >= maxLines) break;
  }
  return lines.slice(0,maxLines);
}

const layouts=new Map();
function layoutFor(ctx,fragment,index){
  if(layouts.has(index))return layouts.get(index);
  const font='Georgia, "Microsoft YaHei", "Yu Gothic", serif';
  const fontSize=32,lineHeight=43,padX=72,padY=62;
  const width=800-padX*2,height=600-padY*2;
  const title=String(fragment.title||'').trim();
  ctx.font='italic '+fontSize+'px '+font;
  const titleLines=title?linesFor(ctx,title,width,Infinity):[];
  ctx.font=fontSize+'px '+font;
  const body=linesFor(ctx,plainBody(fragment.body),width,Infinity);
  const titleHeight=titleLines.length?titleLines.length*lineHeight+13:0;
  const total=titleHeight+body.length*lineHeight;
  const layout={font,fontSize,lineHeight,padX,padY,width,height,titleLines,body,titleHeight,total,
    center:total<=height,maxOffset:Math.max(0,total-height)};
  layouts.set(index,layout);
  return layout;
}
// Word objects are recorded only for the hero canvas while painting it.
const wordBoundsByCanvas=new WeakMap();
function recordLineWords(ctx,line,x,baseline,l,font,words){
  if(!words)return;
  ctx.save();ctx.font=font;ctx.textAlign='left';
  const measured=ctx.measureText(line).width,squeeze=Math.min(1,l.width/Math.max(1,measured));
  const left=x-(l.center?measured*squeeze/2:0);
  const segments=typeof Intl.Segmenter==='function'
    ?[...new Intl.Segmenter(undefined,{granularity:'word'}).segment(line)].filter(w=>w.isWordLike).map(w=>({text:w.segment,index:w.index}))
    :[...line.matchAll(/\S+/gu)].map(w=>({text:w[0],index:w.index}));
  for(const word of segments){
    if(word.text.length<2)continue;
    const m=ctx.measureText(word.text),end=ctx.measureText(line.slice(0,word.index+word.text.length)).width;
    const origin=left+(end-m.width)*squeeze;
    const x0=origin-m.actualBoundingBoxLeft*squeeze-3,x1=origin+m.actualBoundingBoxRight*squeeze+3;
    const y0=baseline-m.actualBoundingBoxAscent-3,y1=baseline+m.actualBoundingBoxDescent+3;
    if(x0>=l.padX&&x1<=l.padX+l.width&&y0>=l.padY&&y1<=l.padY+l.height)
      words.push({text:word.text,x:x0,y:y0,width:x1-x0,height:y1-y0});
  }
  ctx.restore();
}
function drawPiece(canvas,fragment,index,offset=0){
  const ctx=canvas.getContext('2d'),scale=canvas.width/800;
  ctx.setTransform(scale,0,0,scale,0,0);
  ctx.fillStyle=index===heroIndex?palette.bg:palette.paper;
  ctx.fillRect(0,0,800,600);
  const l=layoutFor(ctx,fragment,index);
  const x=l.center?400:l.padX;
  const wordObjects=index===heroIndex?[]:null;
  let y=l.padY+(l.center?(l.height-l.total)/2:0)+l.fontSize-clamp(offset,0,l.maxOffset);
  ctx.save();ctx.beginPath();ctx.rect(l.padX,l.padY,l.width,l.height);ctx.clip();
  ctx.textAlign=l.center?'center':'left';ctx.fillStyle=palette.text;
  ctx.font='italic '+l.fontSize+'px '+l.font;
  for(const line of l.titleLines){ctx.fillText(line,x,y,l.width);recordLineWords(ctx,line,x,y,l,ctx.font,wordObjects);y+=l.lineHeight;}
  if(l.titleLines.length)y+=13;
  ctx.font=l.fontSize+'px '+l.font;
  for(const line of l.body){
    if(y>l.padY-l.fontSize&&y<600-l.padY+l.lineHeight){ctx.fillText(line,x,y,l.width);recordLineWords(ctx,line,x,y,l,ctx.font,wordObjects);}
    y+=l.lineHeight;
  }
  ctx.restore();
  if(wordObjects)wordBoundsByCanvas.set(canvas,wordObjects);
  const rawDate=String(fragment.date||'').split('·')[0].trim();
  if(rawDate){
    const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
    const m=rawDate.match(/^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/);
    const mi=m?months.indexOf(m[1]):-1;
    const date=mi>=0?m[3]+'.'+String(mi+1).padStart(2,'0')+'.'+m[2].padStart(2,'0'):rawDate;
    ctx.textAlign='right';ctx.font='14px "JetBrains Mono", monospace';ctx.fillStyle=palette.muted;
    ctx.fillText(date,728,556,300);
  }
  return l.maxOffset;
}

function createTexture(fragment,index){
  const canvas=document.createElement('canvas');
  canvas.width=index===heroIndex?1600:768;
  canvas.height=canvas.width*.75;
  drawPiece(canvas,fragment,index);
  const tex=new THREE.CanvasTexture(canvas);
  tex.colorSpace=THREE.SRGBColorSpace;
  tex.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  tex.minFilter=THREE.LinearMipmapLinearFilter;
  tex.magFilter=THREE.LinearFilter;
  return tex;
}

function ensureTexture(index){
  if(!textures[index]){
    const texture=createTexture(fragments[index],index);textures[index]=texture;
    for(const mat of textureUsers.get(index)||[])mat.uniforms.literaryTexture.value=texture;
  }
  return textures[index];
}
function cancelTextureWarmup(){
  if(warmHandle){if(warmIdle)window.cancelIdleCallback?.(warmHandle);else clearTimeout(warmHandle);}
  warmHandle=0;
}
function warmTextures(){
  if(warmHandle||!warmQueue.length||!running)return;
  const run=deadline=>{
    warmHandle=0;if(!running)return;
    const start=performance.now();
    do{ensureTexture(warmQueue.shift());}while(warmQueue.length&&performance.now()-start<5&&(!deadline||deadline.timeRemaining()>1));
    warmTextures();
  };
  warmIdle=typeof window.requestIdleCallback==='function';
  warmHandle=warmIdle?window.requestIdleCallback(run,{timeout:120}):setTimeout(()=>run(null),16);
}
function finishRingTextures(){
  cancelTextureWarmup();
  for(const i of warmQueue)ensureTexture(i);
  warmQueue=[];
}
function materialFor(index) {
  const material=new THREE.ShaderMaterial({
    vertexShader, fragmentShader, side: THREE.DoubleSide,
    uniforms: { literaryTexture: { value: textures[index] }, crop: { value: new THREE.Vector2(1,1) },
      ...uniforms },
    toneMapped: false,
  });
  if(!textureUsers.has(index))textureUsers.set(index,[]);
  textureUsers.get(index).push(material);
  return material;
}
function applyTheme() {
  if (!scene) return;
  const next = getPalette();
  if (themeKey === next.key) return;
  palette = next; themeKey = next.key;
  scene.background.set(palette.bg); fogColor.set(palette.bg);
  textures.forEach((t,i) => { drawPiece(t.image,fragments[i],i); t.needsUpdate = true; });if(focus)renderReading(focus);renderDirty=true;
}

function resize() {
  if (!stage.value || !renderer) return;
  const w=stage.value.clientWidth,h=stage.value.clientHeight;
  if (!w || !h) return;
  camera.aspect=w/h; camera.updateProjectionMatrix(); renderer.setSize(w,h,false);renderDirty=true;
  onScroll();
}
function onScroll() {
  if (!track.value || !stage.value || focus || menuOpen()) return;
  const distance=track.value.offsetHeight-stage.value.offsetHeight;
  if(distance<=0)return;
  const rect=track.value.getBoundingClientRect();
  const origin=window.scrollY+rect.top;
  let physical=clamp(-rect.top,0,distance);
  const now=performance.now(), scroll=window.scrollY;
  if(lastScrollTime) scrollVelocity=clamp((scroll-lastScroll)/Math.max(1,now-lastScrollTime),-3,3);
  lastScroll=scroll; lastScrollTime=now;

  // Rebase the finite browser scrollbar, preserving the logical distance.
  // The scene never restarts or jumps back to its introduction.
  const center=distance*.42;
  if(physical>distance*.84){
    scrollBase+=physical-center;
    physical=center;
    lastScroll=origin+physical;
    window.scrollTo({top:origin+physical,behavior:'instant'});
  }else if(physical<distance*.14&&scrollBase>0){
    const shift=Math.min(scrollBase,center-physical);
    scrollBase-=shift;physical+=shift;
    lastScroll=origin+physical;
    window.scrollTo({top:origin+physical,behavior:'instant'});
  }
  target=Math.max(0,(scrollBase+physical)/distance);
}
function updatePointer(event) {
  if (!gl.value) return;
  const r=gl.value.getBoundingClientRect();
  pointer.set((event.clientX-r.left)/r.width*2-1,-((event.clientY-r.top)/r.height)*2+1);
  pointerInside=true;
  if(focus){if(focus.phase==='read'&&focus.readStart!==null&&event.pointerType==='touch'){focus.offsetTarget=clamp(focus.offsetTarget+focus.readStart-event.clientY,0,focus.maxOffset);focus.readStart=event.clientY;}return;}
  if(!dragging||event.pointerId!==dragPointer)return;
  const dx=event.clientX-dragLastX,dy=event.clientY-dragLastY;
  const dt=Math.max(.012,Math.min(.06,(event.timeStamp-dragLastTime)/1000));
  dragDistance+=Math.hypot(dx,dy);if(dragDistance>3)moved=true;
  if(moved){
    yawTarget-=dx*.0018;
    yTarget-=dy*.0042;
    velocityYaw=mix(velocityYaw,clamp((-dx*.0018)/dt,-1.35,1.35),.38);
    velocityY=mix(velocityY,clamp((-dy*.0042)/dt,-2.4,2.4),.38);
  }
  dragLastX=event.clientX;dragLastY=event.clientY;dragLastTime=event.timeStamp;
}
function galleryReady(){
  // The first fullscreen fragment is the scroll-driven introduction, not a
  // reading card. Both the requested and rendered positions must be docked.
  return Math.min(current,target)>=Math.max(FOLD_END,DOCK_START+DOCK_DURATION);
}
function beginDrag(event){
  if(focus&&event.pointerType==='touch'){focus.readStart=event.clientY;return;}
  if(focus||menuOpen()||!galleryReady()||event.pointerType==='touch'||event.button!==0)return;
  dragging=true;moved=false;dragDistance=0;suppressClick=false;dragPointer=event.pointerId;
  dragLastX=event.clientX;dragLastY=event.clientY;dragLastTime=event.timeStamp;
  velocityYaw=velocityY=0;
  gl.value?.setPointerCapture(event.pointerId);
}
function endDrag(event){
  if(focus){focus.readStart=null;return;}
  if(focus){if(focus.phase==='read'&&focus.readStart!==null&&event.pointerType==='touch'){focus.offsetTarget=clamp(focus.offsetTarget+focus.readStart-event.clientY,0,focus.maxOffset);focus.readStart=event.clientY;}return;}
  if(!dragging||event.pointerId!==dragPointer)return;
  if(event.timeStamp-dragLastTime>90){velocityYaw=velocityY=0;}
  dragging=false;suppressClick=moved;
  gl.value?.releasePointerCapture(event.pointerId);
  dragPointer=-1;
}
function leavePointer(){if(dragging)return;pointerInside=false;pointer.set(0,0);}
function pickMesh() {
  if(!camera||!pointerInside)return null;
  if(!focus&&!galleryReady())return null;
  raycaster.setFromCamera(pointer,camera);
  return raycaster.intersectObjects([hero,...pieces.map(p=>p.mesh)],false)[0]?.object||null;
}
function pick(){return pickMesh()?.userData.index??-1;}
function clickScene(event){
  if(suppressClick){suppressClick=false;return;}
  updatePointer(event);
  const mesh=pickMesh();
  if(focus){
    if(focus.phase==='read'&&mesh!==focus.mesh)leaveFocus();
    return;
  }
  if(mesh)enterFocus(mesh);
}
function keyboardOpen(){
  if(!scene||focus||!galleryReady()||menuOpen())return;
  pointer.set(0,0);pointerInside=true;
  const mesh=pickMesh();if(mesh)enterFocus(mesh);
}
function menuOpen(){return document.documentElement.classList.contains('nav-curtain-open')||!!document.querySelector('.nav-curtain.is-open');}

function newReadingTexture(){
  const canvas=document.createElement('canvas');
  canvas.width=1600;canvas.height=1200;
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  return texture;
}
function renderReading(f){
  const index=f.mesh.userData.index;
  f.maxOffset=drawPiece(f.texture.image,fragments[index],index,f.offset);
  f.offsetTarget=clamp(f.offsetTarget,0,f.maxOffset);
  f.offset=clamp(f.offset,0,f.maxOffset);
  f.texture.needsUpdate=true;
}

function enterFocus(mesh){
  if(focus||!mesh||!galleryReady()||menuOpen())return;
  finishRingTextures();ring.visible=true;renderDirty=true;
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const center=mesh.getWorldPosition(new THREE.Vector3());
  const dimensions=mesh.getWorldScale(new THREE.Vector3());
  const worldRotation=mesh.getWorldQuaternion(new THREE.Quaternion());
  const normal=new THREE.Vector3(0,0,1).applyQuaternion(worldRotation).normalize();
  if(normal.dot(camera.position.clone().sub(center))<0)normal.negate();
  const halfFov=Math.tan(THREE.MathUtils.degToRad(camera.fov/2));
  const fit=Math.max(dimensions.y/(2*halfFov),dimensions.x/(2*halfFov*camera.aspect))*1.12;
  const distance=fit;
  const dest=center.clone().addScaledVector(normal,distance);
  const look=camera.clone();look.position.copy(dest);look.lookAt(center);
  const texture=newReadingTexture(mesh);
  focus={mesh,texture,from:camera.position.clone(),fromQ:camera.quaternion.clone(),
    to:dest,toQ:look.quaternion.clone(),originalTexture:mesh.material.uniforms.literaryTexture.value,
    originalCrop:mesh.material.uniforms.crop.value.clone(),
    originalDepth:mesh.material.depthTest,originalOrder:mesh.renderOrder,phase:'enter',t:0,
    offset:0,offsetTarget:0,maxOffset:0,swapped:false,readStart:null};
  focused.value=true;
  target=current;velocityYaw=velocityY=0;yawTarget=dragYaw;yTarget=dragY;
  renderReading(focus);
  focus.mesh.material.uniforms.literaryTexture.value=focus.texture;
  focus.mesh.material.depthTest=false;focus.mesh.renderOrder=20;focus.swapped=true;
  focusSpeech.value=plainBody(fragments[mesh.userData.index].body);
  window.addEventListener('wheel',readingWheel,{passive:false});
}
function returnTexture(f){
  f.mesh.material.uniforms.literaryTexture.value=f.originalTexture;
  f.mesh.material.uniforms.crop.value.copy(f.originalCrop);
  f.mesh.material.depthTest=f.originalDepth;f.mesh.renderOrder=f.originalOrder;
  f.swapped=false;
}
function clearFocus(){
  if(!focus)return;
  returnTexture(focus);focus.texture.dispose();focus=null;
  focused.value=false;focusSpeech.value='';
  window.removeEventListener('wheel',readingWheel);
}
function leaveFocus(){
  if(!focus||focus.phase==='exit')return;
  focus.phase='exit';focus.t=0;
  focus.exitFrom=camera.position.clone();focus.exitFromQ=camera.quaternion.clone();
}
function readingWheel(event){
  if(!focus||menuOpen())return;
  event.preventDefault();
  if(focus.phase==='read')focus.offsetTarget=clamp(focus.offsetTarget+event.deltaY*.85,0,focus.maxOffset);
}
function readingKey(event){
  if(!focus||menuOpen())return;
  if(event.key==='Escape'){event.preventDefault();leaveFocus();return;}
  const deltas={ArrowDown:45,ArrowUp:-45,PageDown:360,PageUp:-360,' ':360,Home:-1e6,End:1e6};
  if(Object.hasOwn(deltas,event.key)){
    event.preventDefault();
    focus.offsetTarget=clamp(focus.offsetTarget+deltas[event.key],0,focus.maxOffset);
  }
}
function updateFocus(dt){
  const f=focus;
  if(!f)return;
  if(f.phase==='enter'){
    f.t=clamp(f.t+dt/1.25);
    const t=gsap.parseEase('power3.inOut')(f.t);
    camera.position.lerpVectors(f.from,f.to,t);
    camera.quaternion.slerpQuaternions(f.fromQ,f.toQ,t);
    if(f.t===1)f.phase='read';
  }else if(f.phase==='exit'){
    f.t=clamp(f.t+dt/1.15);
    const t=gsap.parseEase('power3.inOut')(f.t);
    camera.position.lerpVectors(f.exitFrom,f.from,t);
    camera.quaternion.slerpQuaternions(f.exitFromQ,f.fromQ,t);
    if(f.offset>0){f.offset=damping(f.offset,0,12,dt);renderReading(f);}
    if(f.t===1){clearFocus();onScroll();}
  }else{
    const previous=f.offset;
    f.offset=damping(f.offset,f.offsetTarget,13,dt);
    if(Math.abs(f.offset-f.offsetTarget)<.1)f.offset=f.offsetTarget;
    if(Math.abs(previous-f.offset)>.01)renderReading(f);
  }
  camera.updateMatrixWorld();
}

function updateScene(p,dt,time) {
  const fold=eased(p,0,FOLD_END,'power2.inOut');
  const dock=eased(p,DOCK_START,DOCK_DURATION,'power1.inOut');
  const tilt=eased(p,0,1,'power2.in');
  const spin=p;
  if(!dragging){yawTarget+=velocityYaw*dt;yTarget+=velocityY*dt;velocityYaw*=Math.exp(-dt*4.3);velocityY*=Math.exp(-dt*4.3);}
  dragYaw=damping(dragYaw,yawTarget,10,dt);dragY=damping(dragY,yTarget,10,dt);
  ring.visible=fold>0;
  if(ring.visible&&warmQueue.length)finishRingTextures();
  const curvature=Math.max(fold,.0001);
  const bendRadius=config.radius/curvature;
  const angle=(camera.aspect<1?.07:.20)+(spin-.34)*tau+Math.sin(time*.6)*.015+dragYaw;
  const rise=Math.max(0,(spin-.34)/.66)*config.rise+dragY;
  ring.rotation.y=angle; ring.position.y=0;
  uniforms.fogStart.value=7.5+(1-fold)*40;
  uniforms.fogEnd.value=16+(1-fold)*40;
  scrollVelocity=damping(scrollVelocity,0,4,dt);
  for(const item of pieces) {
    const theta=item.theta*curvature;
    item.mesh.position.set(bendRadius*Math.sin(theta),loopY(item.y+rise),bendRadius-config.radius-bendRadius*Math.cos(theta));
    item.mesh.rotation.y=-theta;
  }
  const offset=(1-fold)*.6;
  const planeDepth=config.centerDepth+config.radius-offset;
  const planeH=2*planeDepth*Math.tan(THREE.MathUtils.degToRad(camera.fov/2));
  const planeW=planeH*camera.aspect;
  const cover=1.002+Math.abs(config.tilt)*tilt*2.5;
  const width=mix(planeW*cover,config.width,fold);
  const height=mix(planeH*cover,config.height,fold);
  hero.scale.set(width,height,1);
  hero.position.set(mix(0,-config.radius*Math.sin(angle),dock),mix(0,loopY(rise),dock),
    mix(-config.radius+offset,-config.radius*Math.cos(angle),dock));
  hero.rotation.y=angle*dock;
  const aspect=width/height, sourceAspect=4/3;
  hero.material.uniforms.crop.value.set(Math.max(1,aspect/sourceAspect),Math.max(1,sourceAspect/aspect));
  hero.material.depthTest=dock>.99;
  hero.renderOrder=dock>.99?0:2;

  pointerSmooth.lerp(pointer,1-Math.exp(-dt*4));
  camera.rotation.set(pointerSmooth.y*.0102*fold+tilt*config.tilt,-pointerSmooth.x*.017*fold,0);
  camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);

}

function tick(time){
  if(!running)return;
  const dt=lastTime?Math.min((time-lastTime)/1000,.05):.016;lastTime=time;
  if(intersecting){
    const staticHero=!focus&&current===0&&target===0&&!renderDirty;
    if(staticHero){frame=requestAnimationFrame(tick);return;}
    if(focus)updateFocus(dt);
    else if(!menuOpen()){
      current=damping(current,target,10,dt);
      if(Math.abs(current-target)<.0001)current=target;
      sceneTime+=dt;updateScene(current,dt,sceneTime);
      scrollHintOpacity.value=1-eased(current,0,.045,'sine.out');
    }
    if(debug&&stage.value){
      stage.value.dataset.travel=current.toFixed(4);
      stage.value.dataset.dragYaw=dragYaw.toFixed(4);
      stage.value.dataset.dragY=dragY.toFixed(4);
      stage.value.dataset.heroId=String(fragments[heroIndex]?.id);
      stage.value.dataset.focus=focus?focus.phase:'idle';
      stage.value.dataset.focusId=focus?String(fragments[focus.mesh.userData.index].id):'';
      stage.value.dataset.camera=camera.position.toArray().map(n=>n.toFixed(3)).join(',');
      stage.value.dataset.readOffset=focus?focus.offset.toFixed(2):'';
      stage.value.dataset.dragReady=String(galleryReady());
      stage.value.dataset.readReady=String(galleryReady());
      stage.value.dataset.readLayout=focus?JSON.stringify(layouts.get(focus.mesh.userData.index)):'';
    }
    renderer.render(scene,camera);renderDirty=false;
  }
  frame=requestAnimationFrame(tick);
}

function init(){
  if(running||!stage.value||!gl.value||!count)return;
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){fallback.value=true;return;}
  try{
    renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});
    renderer.setPixelRatio(Math.min(Math.max(window.devicePixelRatio||1,1.25),1.75));
    renderer.outputColorSpace=THREE.SRGBColorSpace;
    gl.value.appendChild(renderer.domElement);
    camera=new THREE.PerspectiveCamera(50,1,.05,80);
    scene=new THREE.Scene();palette=getPalette();themeKey=palette.key;
    scene.background=new THREE.Color(palette.bg);fogColor.set(palette.bg);
    root=new THREE.Group();root.position.z=-config.centerDepth;scene.add(root);
    ring=new THREE.Group();root.add(ring);
    geometry=new THREE.PlaneGeometry(1,1);
    textures=new Array(count);textureUsers=new Map();warmQueue=[];
    ensureTexture(heroIndex);
    for(let i=0;i<count;i++)if(i!==heroIndex)warmQueue.push(i);
    const middle=Math.floor(config.rows/2);
    let sequence=1;
    for(let row=0;row<config.rows;row++){
      for(let col=0;col<config.columns;col++){
        if(row===middle&&col===0)continue;
        let theta=(col+(row===middle?0:.5))/config.columns*tau;
        if(theta>Math.PI)theta-=tau;
        const i=sequence++%count;
        const mesh=new THREE.Mesh(geometry,materialFor(i));
        mesh.scale.set(config.width,config.height,1);
        mesh.userData.index=i;
        ring.add(mesh);
        pieces.push({mesh,theta,y:(row-middle)*config.rowGap});
      }
    }
    hero=new THREE.Mesh(geometry,materialFor(heroIndex));
    hero.userData.index=heroIndex;root.add(hero);
    fallback.value=false;running=true;
    themeObserver=new MutationObserver(applyTheme);
    themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
    resizeObserver=new ResizeObserver(resize);resizeObserver.observe(stage.value);
    visibilityObserver=new IntersectionObserver(entries=>{intersecting=entries[0].isIntersecting;});
    visibilityObserver.observe(stage.value);
    window.addEventListener('scroll',onScroll,{passive:true});window.addEventListener('keydown',readingKey,true);
    resize();current=target;updateScene(current,0,sceneTime);renderer.render(scene,camera);renderDirty=false;warmTextures();frame=requestAnimationFrame(tick);
  }catch(error){console.warn('Reverie: WebGL unavailable',error);dispose();fallback.value=true;}
}

function dispose(){
  cancelTextureWarmup();warmQueue=[];textureUsers.clear();renderDirty=true;
  clearFocus();window.removeEventListener('keydown',readingKey,true);sceneTime=0;
  running=false;if(frame)cancelAnimationFrame(frame);frame=0;lastTime=0;scrollBase=target=current=0;dragYaw=dragY=yawTarget=yTarget=velocityYaw=velocityY=0;dragging=false;
  window.removeEventListener('scroll',onScroll);themeObserver?.disconnect();resizeObserver?.disconnect();visibilityObserver?.disconnect();
  pieces.forEach(({mesh})=>mesh.material.dispose());hero?.material.dispose();textures.forEach(t=>t.dispose());geometry?.dispose();
  renderer?.forceContextLoss();renderer?.dispose();renderer?.domElement.remove();
  renderer=scene=camera=root=ring=geometry=hero=null;pieces=[];textures=[];
}
let releaseSharedAnchor=null;
function reverieAnchor(){
  if(!hero||!camera||!stage.value?.isConnected)return null;
  const r=stage.value.getBoundingClientRect();
  const canvas=hero.material.uniforms.literaryTexture.value?.image;
  const words=wordBoundsByCanvas.get(canvas)||[];
  const crop=hero.material.uniforms.crop.value;
  hero.updateWorldMatrix(true,false);camera.updateMatrixWorld();
  const candidates=[];
  for(const word of words){
    const {x,y,width:w,height:h}=word;
    // Invert the exact UV crop used in the fragment shader. Canvas has a
    // top-left origin; Three's UV and world Y point upward.
    const corners=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]].map(([px,py])=>{
      const u=(px/800-.5)/crop.x,v=(.5-py/600)/crop.y;
      if(Math.abs(u)>.5||Math.abs(v)>.5)return null;
      return hero.localToWorld(new THREE.Vector3(u,v,0)).project(camera);
    });
    if(corners.some(p=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)))continue;
    const xs=corners.map(p=>r.left+(p.x+1)*r.width/2),ys=corners.map(p=>r.top+(1-p.y)*r.height/2);
    const left=Math.min(...xs),top=Math.min(...ys),right=Math.max(...xs),bottom=Math.max(...ys);
    if(right-left>12&&bottom-top>7&&left>=8&&top>=8&&right<=innerWidth-8&&bottom<=innerHeight-8)
      candidates.push({x:left,y:top,width:right-left,height:bottom-top,kind:'reverie-word',word:word.text});
  }
  const substantial=candidates.filter(w=>w.word.length>=4);
  const pool=substantial.length?substantial:candidates;
  return pool.length?pool[Math.floor(Math.random()*pool.length)]:null;
}
function enterSharedReverie(){init();if(!releaseSharedAnchor)releaseSharedAnchor=registerPageAnchor('reverie',reverieAnchor);}
function leaveSharedReverie(){releaseSharedAnchor?.();releaseSharedAnchor=null;dispose();}
onMounted(enterSharedReverie);onActivated(enterSharedReverie);
onDeactivated(leaveSharedReverie);onBeforeUnmount(leaveSharedReverie);
</script>

<template>
  <main class="page active reverie-page">
    <section v-if="count && !fallback" ref="track" class="reverie-track">
      <div ref="stage" class="reverie-stage">
        <div ref="gl" class="reverie-gl" :class="{ 'is-reading': focused }" tabindex="0" aria-label="Explore writings: scroll, drag, or click a fragment to read"
          @pointerdown="beginDrag" @pointermove="updatePointer" @pointerup="endDrag" @pointercancel="endDrag"
          @pointerleave="leavePointer" @click="clickScene" @keydown.enter.prevent="keyboardOpen"></div>
        <div class="reverie-vignette" aria-hidden="true"></div>
        <div class="reverie-scroll-hint" :style="{ opacity: focused ? 0 : scrollHintOpacity }" aria-hidden="true">SCROLL <span>↓</span></div>
      </div>
    </section>
    <section v-else-if="count" class="reverie-static">
      <h1>REVERIE</h1>
      <article v-for="(fragment, i) in fragments" :key="fragment.id" class="reverie-static-piece">
        <p class="reverie-kicker">{{ serial(i) }} / {{ fragment.date }}</p>
        <h2 v-if="fragment.title">{{ fragment.title }}</h2>
        <div class="reverie-body" v-html="fragment.body"></div>
      </article>
    </section>
    <section v-else class="reverie-static">
      <h1>REVERIE</h1><p>Nothing gathered here yet.</p>
    </section>

    <p v-if="focused" class="sr-only" aria-live="polite">{{ focusSpeech }}</p>

  </main>
</template>

<style scoped>
.reverie-page { overflow-x: clip; overflow-y: visible; }
.reverie-track { position: relative; height: 900svh; overflow: visible; }
.reverie-stage { position: sticky; top: 0; width: 100%; height: 100svh; overflow: hidden; isolation: isolate; background: var(--bg); }
.reverie-gl { position: absolute; inset: 0; touch-action: pan-y; user-select: none; outline: none; }
.reverie-gl.is-reading { touch-action: none; }
:global(html.nav-curtain-open:has(.reverie-page) body) { overflow-x: clip; overflow-y: visible; }
.reverie-gl :deep(canvas) { display: block; width: 100%; height: 100%; }
.reverie-scroll-hint { position: absolute; left: 50%; bottom: max(22px, 3.5svh); z-index: 2; transform: translateX(-50%); pointer-events: none; color: var(--text-secondary); font: 10px/1.5 'JetBrains Mono', monospace; letter-spacing: .20em; white-space: nowrap; transition: opacity .16s linear; }
.reverie-scroll-hint span { margin-left: 4px; }
.reverie-vignette { position: absolute; inset: 0; pointer-events: none; background: radial-gradient(ellipse at center, transparent 58%, color-mix(in srgb, var(--bg) 65%, transparent) 100%); }
.reverie-kicker, .reverie-hud, .reverie-index, .reverie-reader-head, .reverie-reader-nav { font: 10px/1.5 'JetBrains Mono', monospace; letter-spacing: .08em; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.reverie-static-piece h2 { margin: 0 0 .8em; font: 400 clamp(1.6rem, 4vw, 3rem)/1.15 Georgia, serif; }
.reverie-body { font: 400 1.08rem/1.8 Georgia, 'Iowan Old Style', 'Times New Roman', serif; color: var(--text-primary); overflow-wrap: anywhere; }
.reverie-body :deep(p) { margin: 0 0 .9em; }
.reverie-body :deep(img) { max-width: 100%; height: auto; }
.reverie-static { max-width: 800px; margin: auto; padding: 110px 24px 100px; }
.reverie-static h1 { font: 400 4rem Oswald, sans-serif; }
.reverie-static-piece { padding: 36px 0; border-bottom: 1px solid var(--border); }
.reverie-static-piece .reverie-kicker { color: var(--text-secondary); margin-bottom: 12px; }
@media (max-width: 600px) {
  .reverie-intro { top: 16%; }
  .reverie-intro h1 { font-size: 9vw; }
  .reverie-hud { gap: 8px; font-size: 9px; bottom: 22px; }
}
</style>
