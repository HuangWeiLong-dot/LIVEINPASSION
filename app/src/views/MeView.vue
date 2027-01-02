<script setup>
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch, nextTick, computed } from 'vue';
import * as THREE from 'three';
import MePortrait from '../components/MePortrait.vue';
import MePlanarPortrait from '../components/MePlanarPortrait.vue';
import { useRoute } from 'vue-router';
import { useBrandOverlay } from '../composables/useBrandOverlay.js';
import { useTheme } from '../composables/useTheme.js';
import {sharedFlight} from '../composables/usePageTransition.js';

const { visible: brandVisible } = useBrandOverlay();
const route=useRoute();
const portraitUnavailable=ref(false),modelUnavailable=ref(false);
const pixelPortrait=computed(()=>route.query.portrait!=='plane'&&!modelUnavailable.value);
const { isDark } = useTheme();
const host = ref(null);
const constellation = ref(null);
const rootDepth=.68;
let driftX=0,driftY=0,goalX=0,goalY=0;
const ready = ref(false);
const portraitLoaded=ref(false);
const contentVisible=computed(()=>ready.value&&(portraitLoaded.value||portraitUnavailable.value)&&sharedFlight.value?.name!=='me');
const portraitMode = ref(false);
const fallback = ref(false);
const current = ref(1);
const identities = [
  { text: 'Huang Wei Long', note: '' },
  { text: 'Vincent Waylon Huang', note: '' },
  { text: 'INFJ-A', note: 'MBTI · Ni – Fe – Ti – Se' },
  { text: '5w4', note: 'Enneagram · 4w5 also considered' },
  { text: '541', note: 'Tritype · Head 5 / Heart 4 / Gut 1' },
  { text: 'Big Five', note: '' },
  { text: 'Introverted Intuitive', note: 'Classic Jungian · Introverted Intuitive Type' },
  { text: 'sx/sp', note: 'Instinctual Variant' },
  { text: 'IEI', note: 'Socionics · Intuitive Ethical Introvert · ILI influence considered' },
  { text: 'LEVF', note: 'Attitudinal Psyche · Logic / Emotion / Volition / Physics' },
  { text: 'Melancholic–Phlegmatic', note: 'Temperament · Self-description' },
  { text: 'Idealist', note: 'Observer · Romantic · Personal archetypes' },
];
const profile = [
  { label: 'MBTI', value: 'INFJ-A', target: 2 },
  { label: 'Classic Jungian', value: 'Introverted Intuitive', target: 6 },
  { label: 'Enneagram', value: '5w4', target: 3 },
  { label: 'Instinctual Variant', value: 'sx/sp', target: 7 },
  { label: 'Tritype', value: '541', target: 4 },
  { label: 'Socionics', value: 'IEI', target: 8 },
  { label: 'AP / PY', value: 'LEVF', target: 9 },
  { label: 'Big Five', value: 'High O · Mid‑high C · Low E · Mid‑high A · High N', target: 5 },
  { label: 'Temperament', value: 'Melancholic–Phlegmatic', target: 10 },
  { label: 'Archetype', value: 'Idealist · Observer · Romantic', target: 11 },
];
const bigFive = [
  ['Openness', 'Very high'],
  ['Conscientiousness', 'Moderately high'],
  ['Extraversion', 'Low'],
  ['Agreeableness', 'Moderately high'],
  ['Neuroticism', 'High'],
];
const bigFiveNuance = 'Outwardly accommodating · Firm inner boundaries';
const typedSegments=computed(()=>current.value===5?bigFive.flat().concat(bigFiveNuance):[identities[current.value].note||'']);
const typingChars=ref(0);
let typingFrame=0;
function stopTyping(){if(typingFrame)cancelAnimationFrame(typingFrame);typingFrame=0;}
function typedPart(index){
  const segments=typedSegments.value;
  const offset=segments.slice(0,index).reduce((n,part)=>n+part.length,0);
  return (segments[index]||'').slice(0,Math.max(0,typingChars.value-offset));
}
function startTyping(){
  stopTyping();typingChars.value=0;
  const count=typedSegments.value.reduce((n,part)=>n+part.length,0);
  if(!count)return;
  if(reduced()){typingChars.value=count;return;}
  const start=performance.now(),interval=current.value===5?15:23;
  function type(now){
    typingChars.value=Math.min(count,Math.max(0,Math.floor((now-start-100)/interval)));
    if(typingChars.value<count)typingFrame=requestAnimationFrame(type);else typingFrame=0;
  }
  typingFrame=requestAnimationFrame(type);
}
watch(current,startTyping);
const projects = [
  { name: 'InputA', href: 'https://huangweilong-dot.github.io/InputA/' },
  { name: 'Lumen Frame', href: 'https://lumenframe.cc/' },
  { name: 'Psyche', href: 'https://huangweilong-dot.github.io/Analysis/' },
  { name: 'LLS', href: 'https://github.com/HuangWeiLong-dot/LIFELOGGING-SYSTEM' },
];

// Each element is a separate typographic plane, with intentionally different
// scales and depth. No connectors, cards, or dashboard grid.
const typePlaneDefinitions=[
  {id:'mbti',p:0,x:15,y:15,size:100,depth:.53,mx:17,my:12,ms:25},
  {id:'jung',p:1,text:'Introverted\nIntuitive',x:42,y:12,size:49,depth:.27,mx:50,my:12,ms:13},
  {id:'socionics',p:5,x:65,y:9,size:87,depth:.40,mx:84,my:12,ms:24},
  {id:'inputa',project:0,x:86,y:15,size:64,depth:.58,mx:18,my:20,ms:20},
  {id:'lumen',project:1,x:81,y:29,size:59,depth:.29,mx:50,my:20,ms:17},
  {id:'psyche',project:2,x:18,y:32,size:76,depth:.62,mx:82,my:20,ms:19},
  {id:'enneagram',p:2,x:11,y:48,size:88,depth:.42,mx:17,my:68,ms:23},
  {id:'instinct',p:3,x:32,y:49,size:57,depth:.24,mx:50,my:68,ms:20},
  {id:'lls',project:3,x:50,y:95,size:52,depth:.46,mx:50,my:96,ms:16},
  {id:'gallery',text:'Likeness',to:'/individuation/likeness',x:88,y:43,size:56,depth:.56,mx:86,my:79,ms:16},
  {id:'ap',p:6,x:83,y:56,size:85,depth:.42,mx:16,my:78,ms:22},
  {id:'tritype',p:4,x:12,y:69,size:102,depth:.56,mx:83,my:68,ms:24},
  {id:'ocean',p:7,text:'Big Five',summary:profile[7].value,x:83,y:73,size:52,depth:.31,mx:53,my:79,ms:16},
  {id:'temperament',p:8,text:'Melancholic–\nPhlegmatic',x:33,y:83,size:48,depth:.33,mx:24,my:88,ms:13},
  {id:'archetype',p:9,text:'Idealist · Observer\n· Romantic',x:64,y:87,size:38,depth:.48,mx:65,my:88,ms:12},
  {id:'x',text:'X',href:'https://x.com/HuangWeiLong525',x:8,y:89,size:68,depth:.65,mx:15,my:96,ms:18},
  {id:'github',text:'GitHub',href:'https://github.com/HuangWeiLong-dot',x:89,y:91,size:54,depth:.60,mx:84,my:96,ms:17},
  {id:'birth',text:'2007.05.25',target:1,x:52,y:19,size:33,depth:.19,mx:50,my:29,ms:11}
  ,{id:'interest-film',text:'Cinema',decor:true,x:27,y:25,size:22,depth:.13,mx:25,my:28,ms:11}
  ,{id:'interest-photography',text:'Photography',decor:true,x:68,y:22,size:27,depth:.19,mx:73,my:30,ms:12}
  ,{id:'interest-poetry',text:'Poetry',decor:true,x:10,y:62,size:20,depth:.10,mx:15,my:45,ms:10}
  ,{id:'interest-literature',text:'Literature',decor:true,x:36,y:37,size:26,depth:.16,mx:23,my:36,ms:10}
  ,{id:'interest-psychology',text:'Psychology',decor:true,x:62,y:37,size:23,depth:.20,mx:79,my:38,ms:11}
  ,{id:'interest-languages',text:'Languages',decor:true,x:22,y:58,size:24,depth:.18,mx:18,my:53,ms:10}
  ,{id:'interest-coding',text:'Creative coding',decor:true,x:73,y:54,size:24,depth:.14,mx:82,my:49,ms:10}
  ,{id:'interest-mythology',text:'Mythology',decor:true,x:40,y:73,size:19,depth:.09,mx:27,my:62,ms:9}
  ,{id:'interest-history',text:'History',decor:true,x:68,y:70,size:22,depth:.11,mx:75,my:60,ms:10}
  ,{id:'interest-data',text:'Data science',decor:true,x:15,y:80,size:21,depth:.17,mx:12,my:85,ms:9}
  ,{id:'interest-drawing',text:'Drawing',decor:true,x:48,y:91,size:19,depth:.12,mx:50,my:91,ms:9}
  ,{id:'interest-music',text:'Music',decor:true,x:74,y:86,size:21,depth:.08,mx:87,my:85,ms:9}
].map(n=>{
  const item=n.p!=null?profile[n.p]:n.project!=null?projects[n.project]:null;
  return {...n,text:(n.text||item?.value||item?.name||''),
    label:n.p!=null?item.label:'',target:n.target??item?.target,href:n.href||item?.href,
    destination:n.project!=null?'project':n.to?'gallery':n.href?'social':''};
});
// Recompose the field on entry, not on every render. Permute content only
// between compatible slots, so long personality names never clip the portrait.
function shuffled(values){
  const result=values.slice();
  for(let i=result.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[result[i],result[j]]=[result[j],result[i]];}
  return result;
}
function composePlanes(){
  const nodes=typePlaneDefinitions.map(n=>({...n}));
  const groups=[
    nodes.filter(n=>n.p!=null&&!['jung','temperament','archetype','ocean'].includes(n.id)),
    nodes.filter(n=>['jung','temperament','archetype','ocean'].includes(n.id)),
    nodes.filter(n=>n.destination),
    nodes.filter(n=>n.decor),
  ];
  for(const group of groups){
    const slots=shuffled(group.map(({x,y,mx,my,size,ms,depth})=>({x,y,mx,my,size,ms,depth})));
    group.forEach((n,i)=>Object.assign(n,slots[i]));
  }
  return nodes;
}
const typePlanes=ref(composePlanes());
function planeStyle(n,i){
  // Keep all foreground typography in the same family and visual weight scale.
  // Long names remain inside a shuffled slot's available horizontal space.
  const fit=(size,x,width)=>Math.min(size,Math.max(13,(2*Math.min(x,100-x)-2)*width/100/(Math.max(3,n.text.length)*.53+1)));
  const lineWidth=Math.max(...n.text.split('\n').map(line=>line.length),1);
  const sideSafe=n.x>75&&n.y>61&&n.y<79?Math.max(23,(n.x-71)*28.8/(lineWidth*.52)):n.size;
  const size=n.destination?fit(n.size,n.x,1440):Math.min(n.size,sideSafe);
  const ms=n.destination?fit(n.ms,n.mx,390):n.ms;
  return {'--x':n.x+'%','--y':n.y+'%','--mx':n.mx+'%','--my':n.my+'%',
    '--depth':n.depth,'--fz':'clamp(13px,'+(size/14.4)+'vw,'+size+'px)','--mobile-size':ms+'px',
    '--type-weight':n.decor||size<37?400:size>=52?600:500,'--mobile-weight':n.decor||ms<13?400:ms>=19?600:500,
    '--tone':(n.decor?.16+n.depth*.34:.29+n.depth*.51).toFixed(2),'--appear':(.07+i*.038)+'s',
    '--detail-opacity':n.y>70&&n.x>24&&n.x<77?.12:1,'--mobile-detail-opacity':n.my>56&&n.my<70&&n.mx>20&&n.mx<80?.13:1};
}
const COUNT = 68000;
let renderer, scene, camera, material, geometry, points, frame = 0, resizeObserver;
let renderTarget, postScene, postCamera, postMaterial, postGeometry;
let active = false, started = false, moveStart = 0, moveLength = 1;
let width = 1, height = 1, lastFrame = 0;
let from = new Float32Array(COUNT * 3), target = new Float32Array(COUNT * 3);
let seeds = new Float32Array(COUNT * 3);
const cache = new Map();
const pointer = new THREE.Vector2(9,9);
const pointerGoal = new THREE.Vector2(9,9);
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function rand() {
  let n = 1729331;
  return () => { n = (Math.imul(1664525,n) + 1013904223) >>> 0; return n / 4294967296; };
}
function startCloud() {
  const rng = rand(), cloud = new Float32Array(COUNT * 3);
  for(let i=0;i<COUNT;i++){
    const a=rng()*Math.PI*2, radius=Math.pow(rng(),.82), f=.68+.32*rng();
    const aspect=width/height;
    cloud[i*3]=Math.cos(a)*radius*.82*f;
    cloud[i*3+1]=Math.sin(a)*radius*Math.min(.76,.48*aspect)*f;
    cloud[i*3+2]=rng()-.5;
    seeds[i*3]=rng();seeds[i*3+1]=rng();seeds[i*3+2]=rng();
  }
  return cloud;
}
function textMask(index) {
  const key=index+':'+width+':'+height+':'+portraitMode.value;
  if(cache.has(key)) return cache.get(key);
  const text=identities[index].text, c=document.createElement('canvas');
  // Rasterize in screen coordinates, then sample the glyph silhouettes.
  const scale=Math.min(1.7,2600/width,1600/height);
  const w=Math.max(1,Math.round(width*scale)), h=Math.max(1,Math.round(height*scale));
  c.width=w;c.height=h;
  const ctx=c.getContext('2d',{willReadFrequently:true});
  const font='"Poppins","Arial",sans-serif';
  const maxW=w*(portraitMode.value?(width<720?.88:.38):(width<720?.86:width<1100?.66:.60));
  let size=portraitMode.value?Math.min(h*.085,w*.073,68*scale):Math.min(h*.30,w*.17,175*scale);
  ctx.font='600 '+size+'px '+font;
  const measured=ctx.measureText(text).width;
  if(measured>maxW)size*=maxW/measured;
  ctx.font='600 '+size+'px '+font;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='white';
  ctx.fillText(text,w*.5,h*(portraitMode.value?(width<720?.565:.70):(width<720?.355:.48)));
  const data=ctx.getImageData(0,0,w,h).data,candidates=[];
  for(let y=0;y<h;y+=1)for(let x=0;x<w;x+=1)if(data[(y*w+x)*4+3]>100)candidates.push([x,y]);
  if(!candidates.length)return startCloud();
  const rng=rand(), out=new Float32Array(COUNT*3);
  for(let i=0;i<COUNT;i++){
    // Stratified and permuted sampling avoids particle clumps and preserves edges.
    const sample=(i*7919)%COUNT;
    const p=candidates[Math.min(candidates.length-1,Math.floor((sample+rng())*candidates.length/COUNT))];
    out[i*3]=((p[0]+rng())/w*2-1);
    out[i*3+1]=1-(p[1]+rng())/h*2;
    out[i*3+2]=(rng()-.5)*.035;
  }
  cache.set(key,out);return out;
}

const vertex = `
attribute vec3 aFrom;
attribute vec3 aTo;
attribute vec3 aSeed;
uniform float uMix;
uniform float uTime;
uniform float uPixelRatio;
uniform float uAspect;
uniform vec2 uParallax;
uniform vec2 uPointer;
varying float vAlpha;
varying float vTint;
varying float vBlur;
varying float vSpark;
varying float vWave;
void main(){
  float t=clamp((uMix-aSeed.x*.21)/.79,0.,1.);
  float m=t*t*t*(10.+t*(-15.+6.*t));
  float wave=pow(max(0.,sin(t*3.14159265)),1.5);
  vec3 pos=mix(aFrom,aTo,m);
  float angle=aSeed.y*6.283185+uTime*.12;
  float dist=(.11+.61*aSeed.z)*wave;
  // A smoothly moving divergence-free velocity field gives the dust a
  // coherent wind, while each mote has an independent curved trajectory.
  vec2 q=pos.xy*2.6;
  float tm=uTime*.14;
  vec2 flow=vec2(cos(q.y*2.8+tm)+.43*sin(q.y*6.-tm*.6),-sin(q.x*2.5-tm)+.36*cos(q.x*5.+tm));
  pos.xy+=vec2(cos(angle),sin(angle)*uAspect)*dist+flow*wave*.14;
  pos.z+=wave*(.59*sin(aSeed.y*19.6+aSeed.z*6.2)-.12);
  vec2 noise=vec2(sin(uTime*.53+aSeed.y*81.),cos(uTime*.44+aSeed.z*73.));
  pos.xy+=noise*(.0014+wave*.013);
  float perspective=1./max(.54,1.-pos.z*.47);
  vec2 view=pos.xy*perspective;
  vec2 delta=view-uPointer;
  delta.x*=uAspect;
  float r=length(delta);
  // Continuous bounded displacement: no normalized radial impulse, which
  // previously carved out a ring-shaped gap and artificially dimmed its center.
  float influence=.052*exp(-r*r*36.)*perspective;
  view+=vec2(delta.x/uAspect,delta.y)*influence;
  view+=uParallax;
  gl_Position=vec4(view,0.,1.);
  float base=(.69+aSeed.x*.72)*perspective*mix(.77,1.,smoothstep(.46,1.1,uAspect));
  float coc=min(abs(pos.z)*(.4+wave*4.1),2.4);
  float size=base+coc*.68;
  float flare=step(.995,aSeed.x)*step(.7,aSeed.z)*(1.-smoothstep(.35,2.,coc));
  gl_PointSize=(size+flare*1.5)*uPixelRatio;
  float alpha=(.61+.34*aSeed.y)*clamp(pow(base/max(base,size),.6)*1.22,0.,1.);
  alpha*=.84+.16*sin(uTime*(.7+aSeed.z*.9)+aSeed.y*36.);
  alpha*=1.-wave*.21;
  vAlpha=alpha;
  vTint=aSeed.y;
  vBlur=smoothstep(0.,3.,coc)*.52;
  vSpark=flare;
  vWave=wave;
}
`;
const fragment = `
uniform vec3 uInk;
uniform float uDark;
varying float vAlpha;
varying float vTint;
varying float vBlur;
varying float vSpark;
varying float vWave;
void main(){
  vec2 d=gl_PointCoord-.5;
  float r=length(d);
  float soft=exp(-r*r*16.)*(1.-smoothstep(.36,.5,r));
  float disc=(1.-smoothstep(.41,.5,r))*(.62+.38*smoothstep(.17,.45,r));
  float a=mix(soft,disc,vBlur*.35);
  float flare=exp(-r*r*140.)+(.16*(exp(-abs(d.x)*65.)+exp(-abs(d.y)*65.)))*(1.-smoothstep(.06,.45,r));
  a=mix(a,flare,vSpark);
  vec3 tint=mix(vec3(1.,.93,.83),vec3(.65,.76,1.),smoothstep(.22,.92,vTint));
  vec3 color=mix(uInk,uInk*tint,.22*uDark);
  color=mix(color,vec3(.88,.93,1.),vSpark*uDark);
  gl_FragColor=vec4(color,vAlpha*a);
}
`;
const postVertex=`
varying vec2 vUv;
void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}
`;
const postFragment=`
uniform sampler2D uImage;
uniform vec2 uPixel;
uniform float uDark;
uniform float uTime;
varying vec2 vUv;
float noise(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
vec3 glow(vec2 v){return max(texture2D(uImage,v).rgb-vec3(.09),vec3(0.));}
void main(){
  vec2 p=vUv-.5;
  float radius=length(p);
  vec2 offset=normalize(p+vec2(.0001))*uPixel*(.25+radius*.9);
  vec4 center=texture2D(uImage,vUv);
  vec3 separated=vec3(texture2D(uImage,vUv+offset).r,center.g,texture2D(uImage,vUv-offset).b);
  vec3 halo=glow(vUv)*.18;
  halo+=(glow(vUv+vec2(3.,0.)*uPixel)+glow(vUv-vec2(3.,0.)*uPixel)+glow(vUv+vec2(0.,3.)*uPixel)+glow(vUv-vec2(0.,3.)*uPixel))*.10;
  halo+=(glow(vUv+vec2(4.,4.)*uPixel)+glow(vUv+vec2(-4.,4.)*uPixel)+glow(vUv+vec2(4.,-4.)*uPixel)+glow(vUv-vec2(4.,4.)*uPixel))*.055;
  // Keep the particle ink and halo, but leave the empty canvas transparent.
  // This RGB is already premultiplied by the particle render target's coverage.
  vec3 ink=max(mix(center.rgb,separated,uDark*.43)+halo*.23*uDark,vec3(0.));
  float coverage=clamp(max(center.a,max(ink.r,max(ink.g,ink.b))),0.,1.);
  gl_FragColor=vec4(min(ink,vec3(coverage)),coverage);
}
`;
function initPost(){
  renderTarget=new THREE.WebGLRenderTarget(1,1,{depthBuffer:false,stencilBuffer:false});
  postScene=new THREE.Scene();postCamera=new THREE.Camera();postGeometry=new THREE.PlaneGeometry(2,2);
  postMaterial=new THREE.ShaderMaterial({vertexShader:postVertex,fragmentShader:postFragment,depthTest:false,depthWrite:false,
    uniforms:{uImage:{value:renderTarget.texture},uPixel:{value:new THREE.Vector2(1,1)},uDark:material.uniforms.uDark,uTime:material.uniforms.uTime}});
  const quad=new THREE.Mesh(postGeometry,postMaterial);quad.frustumCulled=false;postScene.add(quad);
}
function setAttribute(name,array) {
  geometry.setAttribute(name,new THREE.BufferAttribute(array,3));
}
function change(index,duration=3400) {
  current.value=index;
  if(!geometry)return;
  // Use the live position as the next source when a reader interrupts a morph.
  const progress=material.uniforms.uMix.value;
  if(progress>=.999)from=target.slice();
  else {
    const intermediate=new Float32Array(COUNT*3);
    for(let i=0;i<COUNT;i++){
      const j=i*3, t=Math.max(0,Math.min(1,(progress-seeds[j]*.21)/.79)), m=t*t*t*(10+t*(-15+6*t)), wave=Math.pow(Math.max(0,Math.sin(t*Math.PI)),1.5);
      const time=material.uniforms.uTime.value, angle=seeds[j+1]*Math.PI*2+time*.12, dist=(.11+.61*seeds[j+2])*wave;
      const x=from[j]+(target[j]-from[j])*m, y=from[j+1]+(target[j+1]-from[j+1])*m, z=from[j+2]+(target[j+2]-from[j+2])*m;
      const tm=time*.14;
      intermediate[j]=x+Math.cos(angle)*dist+(Math.cos(y*2.6*2.8+tm)+.43*Math.sin(y*2.6*6-tm*.6))*wave*.14;
      intermediate[j+1]=y+Math.sin(angle)*(width/height)*dist+(-Math.sin(x*2.6*2.5-tm)+.36*Math.cos(x*2.6*5+tm))*wave*.14;
      intermediate[j+2]=z+wave*(.59*Math.sin(seeds[j+1]*19.6+seeds[j+2]*6.2)-.12);
    }
    from=intermediate;
  }
  target=textMask(index);
  setAttribute('aFrom',from);setAttribute('aTo',target);
  material.uniforms.uMix.value=0;
  moveStart=performance.now();moveLength=duration;
}
function sizeScene(){
  if(!host.value||!renderer)return;
  const box=host.value.getBoundingClientRect();
  const nextWidth=Math.max(1,box.width),nextHeight=Math.max(1,box.height); if(nextWidth===width&&nextHeight===height)return; width=nextWidth;height=nextHeight;cache.clear();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  renderer.setSize(width,height,false);
  material.uniforms.uPixelRatio.value=renderer.getPixelRatio();
  material.uniforms.uAspect.value=width/height;
  if(renderTarget){const dpr=renderer.getPixelRatio();renderTarget.setSize(Math.max(1,Math.round(width*dpr)),Math.max(1,Math.round(height*dpr)));postMaterial.uniforms.uPixel.value.set(1/renderTarget.width,1/renderTarget.height);}
  if(started){
    target=textMask(current.value);from=target.slice();
    setAttribute('aFrom',from);setAttribute('aTo',target);material.uniforms.uMix.value=1;
    moveStart=performance.now()-moveLength;
  }
}
function render(now){
  if(!active||!renderer)return;
  if(now-lastFrame>=1000/60-2){
    lastFrame=now;
    pointer.lerp(pointerGoal,.07);
    driftX+=(goalX-driftX)*.055;driftY+=(goalY-driftY)*.055;
    if(constellation.value){
      constellation.value.style.setProperty('--dx',driftX.toFixed(3)+'px');
      constellation.value.style.setProperty('--dy',driftY.toFixed(3)+'px');
    }
    material.uniforms.uParallax.value.set(driftX*rootDepth*2/width,-driftY*rootDepth*2/height);
    
    material.uniforms.uPointer.value.copy(pointer);
    material.uniforms.uTime.value=now*.001;
    material.uniforms.uMix.value=Math.min(1,(now-moveStart)/moveLength);
    renderer.setRenderTarget(renderTarget);renderer.clear();renderer.render(scene,camera);renderer.setRenderTarget(null);renderer.render(postScene,postCamera);
  }
  frame=requestAnimationFrame(render);
}
function intro(){
  if(!active||started||brandVisible.value)return;
  started=true;current.value=1;portraitMode.value=true;
  if(reduced()||fallback.value){ready.value=true;return;}
  // Start directly in the settled composition. Only user-initiated
  // selection changes morph the caption; no name sequence/load animation.
  startCloud();
  target=textMask(1);from=target.slice();
  setAttribute('aFrom',from);setAttribute('aTo',target);setAttribute('aSeed',seeds);
  material.uniforms.uMix.value=1;
  moveStart=performance.now()-1;moveLength=1;lastFrame=0;
  ready.value=true;frame=requestAnimationFrame(render);
}
function select(index){
  if(!ready.value)return;
  if(reduced()||fallback.value){current.value=index;return;}
  if(current.value!==index)change(index);
}
function onPointer(e){
  if(!host.value)return;
  const r=host.value.getBoundingClientRect();
  pointerGoal.set((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2);
  if(e.pointerType!=='touch'&&!reduced()){
    // Preserve the depth ordering but give the camera substantially more travel.
    // On smaller screens cap the displacement to avoid clipping the labels.
    const mobile=innerWidth<720;
    const travelX=mobile?Math.min(64,innerWidth*.16):Math.min(220,innerWidth*.18);
    const travelY=mobile?Math.min(46,innerHeight*.10):Math.min(150,innerHeight*.19);
    goalX=(e.clientX/innerWidth-.5)*travelX;
    goalY=(e.clientY/innerHeight-.5)*travelY;
  }
}
function leavePointer(){pointerGoal.set(9,9);goalX=0;goalY=0;}
function init(){
  if(renderer||!host.value)return;
  if(reduced()){fallback.value=true;intro();return;}
  try{
    renderer=new THREE.WebGLRenderer({alpha:true,antialias:false,powerPreference:'high-performance'});
    renderer.setClearColor(0,0);host.value.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-hidden','true');
    scene=new THREE.Scene();camera=new THREE.Camera();
    geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(COUNT*3),3));
    setAttribute('aFrom',from);setAttribute('aTo',target);setAttribute('aSeed',seeds);
    material=new THREE.ShaderMaterial({vertexShader:vertex,fragmentShader:fragment,transparent:true,depthWrite:false,depthTest:false,
      uniforms:{uMix:{value:1},uTime:{value:0},uPixelRatio:{value:1},uAspect:{value:1},uParallax:{value:new THREE.Vector2()},uPointer:{value:pointer},uDark:{value:isDark.value?1:0},uInk:{value:new THREE.Color(isDark.value?'#ffffff':'#171719')}},
    });
    points=new THREE.Points(geometry,material);points.frustumCulled=false;scene.add(points);initPost();
    sizeScene();resizeObserver=new ResizeObserver(sizeScene);resizeObserver.observe(host.value);
    intro();
  }catch(error){
    renderer?.dispose();renderer=null;fallback.value=true;intro();
  }
}
function activate(){if(!active)typePlanes.value=composePlanes();active=true;init();intro();}
function deactivate(){stopTyping();active=false;started=false;ready.value=false;portraitMode.value=false;goalX=goalY=driftX=driftY=0;cancelAnimationFrame(frame);frame=0;}
function dispose(){deactivate();resizeObserver?.disconnect();geometry?.dispose();material?.dispose();renderTarget?.dispose();postMaterial?.dispose();postGeometry?.dispose();renderer?.dispose();renderer?.domElement.remove();renderer=null;}
watch(pixelPortrait,()=>{portraitLoaded.value=false;});
watch(brandVisible,value=>{if(!value&&active)intro();});
watch(isDark,value=>{if(material){material.uniforms.uInk.value.set(value?'#ffffff':'#171719');material.uniforms.uDark.value=value?1:0;}});
onMounted(activate);onActivated(activate);onDeactivated(deactivate);onBeforeUnmount(dispose);
</script>

<template>
  <main class="page active me-particle-page" :data-portrait-unavailable="portraitUnavailable" :class="{ 'is-ready':ready }" @pointermove="onPointer" @pointerleave="leavePointer">
    <div ref="constellation" class="me-constellation" :class="{'has-detail':current!==1&&current!==0}">
      <div ref="host" class="me-particle-canvas" :class="{'is-revealed':contentVisible}"></div>
      <MePortrait v-if="pixelPortrait" :visible="portraitMode" @ready="portraitLoaded=true" @unavailable="modelUnavailable=true" /><MePlanarPortrait v-else :visible="portraitMode" @ready="portraitLoaded=true" @unavailable="portraitUnavailable=true" />
      <div v-if="fallback&&contentVisible" :class="{ 'is-caption':portraitMode }" class="me-particle-fallback">{{ identities[current].text }}</div>
      <h1 class="me-sr">{{ identities[current].text }}</h1>
      <div v-if="contentVisible" class="me-type-field" aria-label="Personal identity and projects">
        <template v-for="(node,i) in typePlanes" :key="node.id">
          <span v-if="node.decor" class="me-type-plane is-interest" :data-plane="node.id" :style="planeStyle(node,i)"><span class="me-type-value">{{ node.text }}</span></span>
          <router-link v-else-if="node.to" :to="node.to" class="me-type-plane is-destination" :data-plane="node.id" :style="planeStyle(node,i)"><span class="me-type-value">{{ node.text }}<span class="me-destination-arrow" aria-hidden="true"> &#8594;</span></span></router-link>
          <a v-else-if="node.href" :href="node.href" class="me-type-plane is-destination" :class="{'is-social':node.destination==='social'}" :data-plane="node.id" :style="planeStyle(node,i)" target="_blank" rel="noopener noreferrer"><span class="me-type-value">{{ node.text }}<span class="me-destination-arrow" aria-hidden="true"> &#8599;</span></span></a>
          <button v-else type="button" class="me-type-plane" :class="{'is-selected':current===node.target&&node.id!=='birth'}" :data-plane="node.id" :style="planeStyle(node,i)" @click="select(node.target)">
            <span v-if="node.label" class="me-type-label">{{ node.label }}</span>
            <span class="me-type-value">{{ node.text }}</span>
            <span v-if="node.summary" class="me-type-summary">{{ node.summary }}</span>
          </button>
        </template>
      </div>
      <button v-if="ready" class="me-root-hit" type="button" aria-label="Return to Vincent Waylon Huang" title="Return to identity" @click="select(1)"></button>
      <dl v-if="ready && current===5" class="me-big-five" aria-label="Big Five self-assessment">
        <div v-for="(trait,i) in bigFive" :key="trait[0]">
          <dt><span class="me-typing"><span class="me-typing-space">{{ trait[0] }}</span><span class="me-typing-visible" aria-hidden="true">{{ typedPart(i*2) }}</span></span></dt>
          <dd><span class="me-typing"><span class="me-typing-space">{{ trait[1] }}</span><span class="me-typing-visible" aria-hidden="true">{{ typedPart(i*2+1) }}</span></span></dd>
        </div>
        <div class="me-big-five-nuance"><span class="me-typing"><span class="me-typing-space">{{ bigFiveNuance }}</span><span class="me-typing-visible" aria-hidden="true">{{ typedPart(10) }}</span></span></div>
      </dl>
      <div v-else-if="ready && identities[current].note" class="me-note"><span class="me-typing"><span class="me-typing-space">{{ identities[current].note }}</span><span class="me-typing-visible" aria-hidden="true">{{ typedPart(0) }}</span></span></div>
    </div>
  </main>
</template>

<style scoped>
.me-particle-page{position:fixed!important;inset:0;min-height:0!important;height:100dvh!important;padding:0!important;margin:0!important;overflow:hidden;isolation:isolate;background:var(--bg);color:var(--text-primary);font-family:'JetBrains Mono',monospace}
.me-constellation{position:absolute;inset:0;--dx:0px;--dy:0px;isolation:isolate}
.me-particle-canvas{position:absolute;inset:0;z-index:3;pointer-events:none;opacity:0;transition:opacity .65s ease}.me-particle-canvas.is-revealed{opacity:1}
.me-particle-canvas :deep(canvas){display:block;width:100%;height:100%}
.me-type-field{position:absolute;inset:0;z-index:1;pointer-events:none}
.me-type-plane{position:absolute;left:var(--x);top:var(--y);transform:translate3d(calc(-50% + var(--dx)*var(--depth)),calc(-50% + var(--dy)*var(--depth)),0);display:flex;flex-direction:column;align-items:flex-start;text-align:left;gap:3px;width:max-content;max-width:37vw;border:0;padding:0;background:none;color:color-mix(in srgb,var(--text-primary) calc(var(--tone)*100%),transparent);font-family:'Poppins',Arial,sans-serif;font-weight:500;cursor:pointer;text-decoration:none;pointer-events:auto;animation:me-type-in .65s ease var(--appear) backwards;transition:color .3s,opacity .35s;will-change:transform}
.me-type-value{display:block;font-size:var(--fz);font-weight:var(--type-weight,500);line-height:.99;letter-spacing:-.045em;white-space:pre-line;overflow-wrap:normal}
.me-type-label{font:400 10px/1.2 'JetBrains Mono',monospace;letter-spacing:.1em;text-transform:uppercase;opacity:.7}
.me-type-summary{display:block;font:400 13px/1.4 'JetBrains Mono',monospace;letter-spacing:0;max-width:245px;margin-top:5px}
.me-type-plane:hover,.me-type-plane.is-selected{color:var(--text-primary)}
.me-constellation.has-detail .me-type-plane:not(.is-selected){opacity:var(--detail-opacity,1)}
/* Link and identity share the exact typographic hierarchy; only the ink and
   discreet arrow distinguish a navigation destination. */
.me-type-plane.is-destination{color:color-mix(in srgb,var(--text-primary) 91%,transparent);text-decoration:none}
.me-type-plane.is-destination .me-type-value{white-space:nowrap}
.me-destination-arrow{font-size:.46em;vertical-align:super;margin-left:.14em;letter-spacing:0;opacity:.74}
.me-type-plane.is-destination:hover{color:var(--text-primary)}
.me-type-plane.is-interest{pointer-events:none;z-index:-1;cursor:default}.me-type-plane.is-interest .me-type-value{font-weight:400;letter-spacing:-.025em}
.me-type-plane:focus-visible{outline:1px solid color-mix(in srgb,var(--text-primary) 50%,transparent);outline-offset:5px}
.me-root-hit{position:absolute;z-index:3;top:65.5%;left:29%;right:29%;height:9%;transform:translate3d(calc(var(--dx)*.68),calc(var(--dy)*.68),0);border:0;background:transparent;cursor:pointer}
.me-root-hit:focus-visible{outline:1px solid color-mix(in srgb,var(--text-primary) 40%,transparent);outline-offset:4px}
.me-note,.me-big-five{position:absolute;z-index:4;font-family:'JetBrains Mono',monospace;font-weight:400;line-height:1.4;text-align:center;color:color-mix(in srgb,var(--text-primary) 72%,transparent);pointer-events:none}
.me-note{left:50%;top:76%;transform:translate3d(calc(-50% + var(--dx)*.82),calc(var(--dy)*.82),0);font-size:13px;max-width:44%;width:max-content;white-space:normal}
.me-big-five{top:76%;left:50%;transform:translate3d(calc(-50% + var(--dx)*.82),calc(var(--dy)*.82),0);font-size:13px;width:max-content;max-width:34%;margin:0;display:grid;gap:6px}
.me-big-five div{display:grid;grid-template-columns:1fr auto;gap:20px}.me-big-five dt{text-align:left;color:color-mix(in srgb,var(--text-primary) 68%,transparent);white-space:nowrap}.me-big-five dd{margin:0;text-align:right;color:var(--text-primary)}
.me-typing{display:inline-grid;max-width:100%;vertical-align:top}.me-typing-space,.me-typing-visible{grid-area:1/1}.me-typing-space{opacity:0}.me-typing-visible{white-space:pre-wrap}
.me-big-five .me-big-five-nuance{display:block;text-align:center;font-size:9px;margin-top:4px}
.me-particle-fallback{position:absolute;z-index:3;left:50%;top:70%;transform:translate(-50%,-50%);width:86%;text-align:center;font:600 clamp(20px,3.6vw,54px)/1.1 'Poppins',sans-serif}
.me-sr{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
@keyframes me-type-in{from{opacity:0}to{opacity:1}}
@media(max-width:720px){
  .me-constellation.has-detail .me-type-plane:not(.is-selected){opacity:var(--mobile-detail-opacity,1)}
  .me-type-plane{left:var(--mx);top:var(--my);max-width:32vw;align-items:center;text-align:center;gap:2px}
  .me-type-label{font-size:8px;letter-spacing:.025em}.me-type-value{font-size:var(--mobile-size);font-weight:var(--mobile-weight,500)}
  
  .me-type-summary{font-size:7.6px;max-width:31vw;margin-top:3px}
  .me-root-hit{top:52.5%;left:14%;right:14%;height:8%}
  .me-note{top:61%;font-size:10px;max-width:86%}
  .me-big-five{top:60%;font-size:9px;line-height:1.2;gap:2px;max-width:78%}.me-big-five .me-big-five-nuance{font-size:7px}
  .me-particle-fallback{top:56.5%;font-size:clamp(19px,5.3vw,42px)}
}
@media(max-height:670px) and (max-width:720px){.me-type-value{font-size:calc(var(--mobile-size)*.86)}.me-type-summary{font-size:7px}.me-type-label{font-size:7px}.me-big-five{font-size:8px}.me-big-five .me-big-five-nuance{display:none}}
@media(prefers-reduced-motion:reduce){.me-type-plane{animation:none!important}}
</style>
