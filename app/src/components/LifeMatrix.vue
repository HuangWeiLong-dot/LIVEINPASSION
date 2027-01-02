<script setup>
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import * as THREE from 'three';
import { registerPageAnchor } from '../composables/usePageTransition.js';
import { LIFE_CMS_BASE } from '../data/lifeApi.js';
import { useGithubActivity } from '../composables/useGithubActivity.js';
import { liveBranches,trafficBranches,insightBranches,dailyMusicBranch } from '../data/matrixSignals.js';

const props=defineProps({rows:{type:Array,default:()=>[]},clock:{type:String,default:'--:--:--'},updated:{type:String,default:''},alerts:{type:Array,default:()=>[]},recordDay:{type:String,default:''},patterns:{type:Object,default:null}});
const emit=defineEmits(['open-day','switch-view']);
const stage=ref(null),host=ref(null),fallback=ref(false),selected=ref(-1),hovered=ref(-1),dragging=ref(false);
const metrics=[
  {key:'desktop',color:'#729fdf',label:'DESKTOP',unit:'h',read:p=>p?.trackedHours},
  {key:'phone',color:'#b592d8',label:'PHONE',unit:'h',read:p=>p?.phone?.screenMinutes==null?null:p.phone.screenMinutes/60},
  {key:'steps',color:'#75c5a1',label:'MOTION',unit:'steps',read:p=>p?.health?.steps},
  {key:'sleep',color:'#d2ba71',label:'SLEEP EST.',unit:'h',read:p=>p?.sleep?.hours},
  {key:'work',color:'#d88c77',label:'WORK',unit:'h',read:p=>(p?.dimensions||p?.categories)?.Work},
  {key:'study',color:'#7dbdcf',label:'STUDY',unit:'h',read:p=>(p?.dimensions||p?.categories)?.Study},
];
const numeric=v=>v!=null&&v!==''&&Number.isFinite(Number(v))?Math.max(0,Number(v)):null;
const fmt=(v,unit)=>v==null?'—':v.toLocaleString('en-US',{maximumFractionDigits:unit==='steps'?0:1});
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const mix=(a,b,t)=>a+(b-a)*t;
const damp=(a,b,k,dt)=>mix(a,b,1-Math.exp(-k*dt));
const cols=6;
const dataRows=computed(()=>props.rows.slice(-30));
const depthRows=computed(()=>6);
const gridRows=computed(()=>[...dataRows.value,...Array.from({length:Math.max(0,36-dataRows.value.length)},()=>({day:'',payload:null,missing:true,emptySlot:true}))]);
const maxima=computed(()=>metrics.map(m=>Math.max(1,...dataRows.value.map(r=>numeric(m.read(r.payload))||0))));
const latticeNodes=computed(()=>gridRows.value.flatMap((row,dayIndex)=>metrics.map((metric,layer)=>{
  const value=numeric(metric.read(row.payload));
  return {index:dayIndex*metrics.length+layer,dayIndex,layer,day:row.day,metric,value,
    norm:value==null?0:Math.min(1,value/maxima.value[layer]),missing:row.missing||value==null,emptySlot:!!row.emptySlot,
    hasRecord:!!row.payload,x:(dayIndex%cols-(cols-1)/2)*1.38,
    y:((metrics.length-1)/2-layer)*1.38,z:(Math.floor(dayIndex/cols)-(depthRows.value-1)/2)*1.38};
})));
const liveSignal=ref(null),trafficSignal=ref(null),hubLabels=ref([]),branchTrail=ref([]),branchTitle=ref(''),branchValue=ref(null),branchUnit=ref('');
const {data:githubData,load:loadGithub}=useGithubActivity();
const hubs=computed(()=>[
  {index:216,day:'LIVE',metric:{key:'live',label:'LIVE SIGNALS',color:'#b6c2c8',unit:''},value:liveSignal.value?'SNAPSHOT':'UNAVAILABLE',x:-6.05,y:.69,z:.69,hub:true,hasRecord:false},
  {index:217,day:'SITE',metric:{key:'traffic',label:'VISITORS',color:'#c9c0ac',unit:'online'},value:trafficSignal.value?.onlineNow??null,x:6.05,y:.69,z:.69,hub:true,hasRecord:false},
  {index:218,day:"LIFE",metric:{key:"insights",label:"INSIGHTS",color:"#aab4aa",unit:"days"},value:recorded.value,x:.69,y:-5.75,z:.69,hub:true,hasRecord:false}
]);
const activeNodes=computed(()=>[...latticeNodes.value,...hubs.value]);
let hubGroup=null,hubMeshes=[],signalTimers=[],signalController=null;
let recordFrom=null,recordProgress=1,boardAnchorKey="",boardAnchor=null;
const board=ref({x:0,y:0,left:0,top:0,endX:0,endY:0,angle:0,tilt:0,visible:false,scale:1,opacity:1});
let introCancelled=false;
const uiVisible=ref(false);
const INTRO={skeleton:.85,overlap:2.95,unfold:5.1,complete:6.55};
function introPhase(){return reduced||introCancelled||elapsed>=INTRO.complete?"complete":elapsed<INTRO.skeleton?"skeleton":elapsed<INTRO.overlap?"overlap":elapsed<INTRO.unfold?"unfold":"satellites";}
const branchParent=ref(-1),childItems=ref([]),labelPositions=ref([]),hoveredChild=ref(-1),selectedChild=ref(-1);
const active=computed(()=>activeNodes.value[branchParent.value>=0?branchParent.value:selected.value]||null);
const chosenChild=computed(()=>childItems.value[selectedChild.value]||null);
const displayValue=computed(()=>chosenChild.value?chosenChild.value.value:branchTitle.value?branchValue.value:active.value?.value);
const displayUnit=computed(()=>chosenChild.value?chosenChild.value.unit:branchTitle.value?branchUnit.value:active.value?.metric.unit);
const displayLabel=computed(()=>chosenChild.value?.label||branchTitle.value||active.value?.metric.label);
const boardStyle=computed(()=>({left:board.value.left+"px",top:board.value.top+"px", "--board-yaw":board.value.angle+"deg","--board-pitch":board.value.tilt+"deg","--metric-color":active.value?.metric.color||"#999","--board-scale":board.value.scale||1,opacity:board.value.visible?board.value.opacity:0,visibility:board.value.visible?"visible":"hidden"}));
const valueIdentity=computed(()=>[active.value?.index,branchTitle.value,selectedChild.value].join(":"));
const displayNote=computed(()=>chosenChild.value?.note||"");
const valueSize=computed(()=>typeof displayValue.value==="number"?"is-number":String(displayValue.value??"").length>24?"is-long":"is-status");
const displayFormatted=computed(()=>typeof displayValue.value==="number"?fmt(displayValue.value,displayUnit.value):displayValue.value??"—");
const recorded=computed(()=>dataRows.value.filter(r=>!r.missing).length);
const signalCount=computed(()=>activeNodes.value.filter(n=>!n.missing).length);
const reduced=typeof window!=='undefined'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const debug=typeof window!=='undefined'&&new URLSearchParams(window.location.search).has('debug');

let renderer,scene,camera,root,points,lines,selectionLine,resizeObserver,themeObserver;
let frame=0,running=false,lastTime=0,elapsed=0,particleCount=0;
const ISO_TILT=Math.atan(1/Math.sqrt(2));
let yaw=Math.PI/4,tilt=ISO_TILT,yawTarget=Math.PI/4,tiltTarget=ISO_TILT,zoom=1,zoomTarget=1,velYaw=0,velTilt=0;
let downId=-1,lastX=0,lastY=0,lastPointerTime=0,dragDistance=0,moved=false;
let width=1,height=1,pointerIn=false,brush=0,initialized=false;
const pointer=new THREE.Vector2(10,10),brushPointer=new THREE.Vector2(10,10),world=new THREE.Vector3(),projected=new THREE.Vector3();
const ink=new THREE.Color(),background=new THREE.Color();
let branchGroup=null,branchNodes=[],branchLine=null,branchPulse=null,branchProgress=0,zoomBeforeBranch=1;
const focusGoal=new THREE.Vector3(),focusPosition=new THREE.Vector3(),branchOrigin=new THREE.Vector3();
const windVector=new THREE.Vector2(),windImpulse=new THREE.Vector2();
const uniforms={wind:{value:windVector},ink:{value:ink},progress:{value:0},pixelRatio:{value:1},pointer:{value:brushPointer},brush:{value:0},aspect:{value:1},selectedNode:{value:-1},focusStrength:{value:0},time:{value:0}};
const vertexShader=`
 attribute vec3 scatter;
 attribute vec3 nodeColor;
 attribute float sizePx;
 attribute float alpha;
 attribute float nodeId;
 attribute float delay;
 uniform vec3 ink;
 uniform float progress;
 uniform float pixelRatio;
 uniform vec2 pointer;
 uniform float brush;
 uniform float aspect;
 uniform float selectedNode;
 uniform float focusStrength;
 uniform float time;
 uniform vec2 wind;
 varying float opacity;
 varying vec3 particleColor;
 void main(){
   float t=clamp((progress-delay)*1.32,0.,1.);
   t=1.-pow(1.-t,3.);
   vec3 home=mix(scatter,position,t);
   vec4 view=modelViewMatrix*vec4(home,1.);
   vec4 clip=projectionMatrix*view;
   vec2 ndc=clip.xy/max(clip.w,.001);
   vec2 delta=(ndc-pointer)*vec2(aspect,1.);
   float distanceToPointer=length(delta);
   float field=1.-smoothstep(0.,.19,distanceToPointer);
   vec2 direction=normalize(delta+vec2(.00001,.00002));
   view.xy+=direction*field*field*brush*.035*step(nodeId,-3.);
   float driftSeed=fract(sin(dot(position,vec3(12.9898,78.233,37.719)))*43758.5453);
   float driftGain=.12+pow(driftSeed,2.)*1.8;
   float driftWave=sin(time*6.+driftSeed*17.);
   vec2 windCross=vec2(-wind.y,wind.x);

   if(abs(nodeId+2.)>.01){view.xy+=wind*driftGain+windCross*driftWave*.28;}
   gl_Position=projectionMatrix*view;
   float depth=clamp(1.+view.z*.009+.17,.78,1.12);
   float accent=1.-step(.01,abs(nodeId-selectedNode));
   gl_PointSize=max(.85,sizePx*pixelRatio*(1.+accent*.25));
   particleColor=abs(nodeId+2.)<.01?ink:nodeColor; opacity=alpha*depth*(1.+accent*.25)*smoothstep(0.,.33,progress)*mix(1.,mix(.16,1.,accent),focusStrength);
 }
`;
const fragmentShader=`
 uniform vec3 ink;
 varying float opacity;
 varying vec3 particleColor;
 void main(){
   float d=length(gl_PointCoord-.5)*2.;
   float a=1.-smoothstep(.35,1.,d);
   if(a<.04)discard;
   gl_FragColor=vec4(particleColor,clamp(a*opacity,0.,1.));
   #include <colorspace_fragment>
 }
`;
function seed(text){let n=2166136261;for(const c of text)n=Math.imul(n^c.charCodeAt(0),16777619);return n>>>0;}
function randomFrom(n){return()=>{n=(Math.imul(1664525,n)+1013904223)>>>0;return n/4294967296;};}
function palette(){
  const style=getComputedStyle(document.documentElement);
  ink.set(style.getPropertyValue('--text-primary').trim()||'#eaeaea');
  background.set(style.getPropertyValue('--bg').trim()||'#0d0d0c');
  if(scene)scene.background.copy(background);
  if(lines)lines.material.color.copy(ink);
  if(selectionLine)selectionLine.material.color.copy(ink);
}
function freeObject(obj){
  if(!obj)return;root?.remove(obj);obj.geometry?.dispose();obj.material?.dispose();
}
function build(){
  if(!root)return;
  clearBranch(false);freeObject(points);freeObject(lines);freeObject(selectionLine);
  const nodes=latticeNodes.value;
  const pos=[],start=[],sizes=[],alphas=[],indices=[],delays=[],colors=[],edgePositions=[];
  const add=(x,y,z,size,alpha,index,rnd,color,origin=null)=>{
    pos.push(x,y,z);
    start.push(origin?origin.x:x,origin?origin.y:y,origin?origin.z:z);
    sizes.push(size);alphas.push(alpha);indices.push(index);delays.push(rnd()*.28);colors.push(color.r,color.g,color.b);
  };
  // One centrosymmetric particle cloud, repeated at every lattice coordinate.
  // Data availability changes saturation, never the geometry or density.
  const shapeRandom=randomFrom(seed('matrix-symmetric-cluster'));
  const offsets=[];
  for(let k=0;k<24;k++){
    const x=.018+shapeRandom()*.112,y=.018+shapeRandom()*.112,z=.018+shapeRandom()*.112;
    for(const sx of [-1,1])for(const sy of [-1,1])for(const sz of [-1,1])
      offsets.push([x*sx,y*sy,z*sz]);
  }
  const neutral=new THREE.Color('#90949a');
  for(const n of nodes){
    const rnd=randomFrom(seed(n.day+n.dayIndex+n.metric.key));
    const color=new THREE.Color(n.metric.color);
    if(n.missing)color.lerp(neutral,.48);
    for(const [x,y,z] of offsets)
      add(n.x+x,n.y+y,n.z+z,1.55,.8,n.index,rnd,color,n);
  }
  function connect(a,b){
    const rnd=randomFrom(seed(a.day+':'+a.metric.key+':'+b.index));
    edgePositions.push(a.x,a.y,a.z,b.x,b.y,b.z);
    for(let k=0;k<23;k++){
      const t=(k+1)/24;
      add(mix(a.x,b.x,t),mix(a.y,b.y,t),mix(a.z,b.z,t),.9,.22,-2,rnd,ink);
    }
  }
  for(const a of nodes){
    const x=a.dayIndex%cols,z=Math.floor(a.dayIndex/cols),y=a.layer;
    const xEdge=x===0||x===cols-1,zEdge=z===0||z===depthRows.value-1,yEdge=y===0||y===metrics.length-1;
    if(x<cols-1&&a.dayIndex+1<gridRows.value.length&&(yEdge||zEdge))connect(a,nodes[(a.dayIndex+1)*metrics.length+y]);
    if(z<depthRows.value-1&&a.dayIndex+cols<gridRows.value.length&&(xEdge||yEdge))connect(a,nodes[(a.dayIndex+cols)*metrics.length+y]);
    if(y<metrics.length-1&&(xEdge||zEdge))connect(a,nodes[a.index+1]);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('scatter',new THREE.Float32BufferAttribute(start,3));
  geo.setAttribute('nodeColor',new THREE.Float32BufferAttribute(colors,3));
  geo.setAttribute('sizePx',new THREE.Float32BufferAttribute(sizes,1));
  geo.setAttribute('alpha',new THREE.Float32BufferAttribute(alphas,1));
  geo.setAttribute('nodeId',new THREE.Float32BufferAttribute(indices,1));
  geo.setAttribute('delay',new THREE.Float32BufferAttribute(delays,1));
  points=new THREE.Points(geo,new THREE.ShaderMaterial({vertexShader,fragmentShader,uniforms,transparent:true,depthWrite:false,toneMapped:false}));
  points.frustumCulled=false;root.add(points);particleCount=pos.length/3;
  const lineGeo=new THREE.BufferGeometry();lineGeo.setAttribute('position',new THREE.Float32BufferAttribute(edgePositions,3));
  lines=new THREE.LineSegments(lineGeo,new THREE.LineBasicMaterial({color:ink,transparent:true,opacity:0,depthWrite:false}));root.add(lines);
  const highlight=new THREE.BufferGeometry();highlight.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(6),3));
  selectionLine=new THREE.Line(highlight,new THREE.LineBasicMaterial({color:ink,transparent:true,opacity:.32,depthWrite:false}));selectionLine.frustumCulled=false;selectionLine.visible=false;root.add(selectionLine);
  if(selected.value>=activeNodes.value.length||selected.value<0){
    const i=dataRows.value.findLastIndex(r=>!r.missing);
    selected.value=i>=0?i*metrics.length:0;
  }
  if(debug&&stage.value){stage.value.dataset.particles=String(particleCount);stage.value.dataset.grid="6x6x6";stage.value.dataset.nodes=String(nodes.length);}
}
function updateSize(){
  if(!host.value||!camera||!renderer)return;
  width=host.value.clientWidth||1;height=host.value.clientHeight||1;
  camera.aspect=width/height;const half=7.4/Math.min(1,camera.aspect*1.04);camera.left=-half*camera.aspect;camera.right=half*camera.aspect;camera.top=half;camera.bottom=-half;camera.updateProjectionMatrix();
  renderer.setSize(width,height,false);
  uniforms.aspect.value=camera.aspect;
}
function orbit(){
  const a=camera.aspect,base=18.8/Math.min(1,a*1.04),distance=base;camera.zoom=zoom;camera.updateProjectionMatrix();
  camera.position.set(Math.sin(yaw)*Math.cos(tilt)*distance,Math.sin(tilt)*distance,Math.cos(yaw)*Math.cos(tilt)*distance);
  camera.position.add(focusPosition);camera.lookAt(focusPosition);camera.updateMatrixWorld();
}
function childrenFor(n){
  if(n.metric.key==='live')return liveBranches(liveSignal.value,dataRows.value);
  if(n.metric.key==='traffic')return trafficBranches(trafficSignal.value);
  if(n.metric.key==='insights')return insightBranches(dataRows.value,props.patterns,githubData.value);
  const p=dataRows.value[n.dayIndex]?.payload;
  if(!p)return [];
  const children=[];
  const add=(label,value,unit='',targetIndex=null,note='')=>{
    if(value==null||value==='')return;
    if(typeof value==='number'&&!Number.isFinite(value))return;
    children.push({label:String(label),value,unit,targetIndex,note});
  };
  const pairs=(items,unit,limit)=>Array.isArray(items)&&[...items].sort((a,b)=>Number(b[1])-Number(a[1])).slice(0,limit).forEach(([label,value])=>add(label,numeric(value),unit));
  switch(n.metric.key){
    case 'desktop':
      pairs(p.topApps,'h',5);
      if(children.length<5)pairs(p.topSites,'min',5-children.length);
      break;
    case 'phone':
      pairs(p.phone?.topApps,'min',p.phone?.music?3:4);
      add('UNLOCKS',numeric(p.phone?.unlocks),'');
      add('APP SWITCHES',numeric(p.phone?.appSwitches),'');
      if(p.phone?.music)children.push(dailyMusicBranch(p.phone.music));
      break;
    case 'steps':
      add('AVG HEART RATE',numeric(p.health?.hrAvg),'bpm');
      add('RUN DISTANCE',numeric(p.health?.runKm),'km');
      add('RUN TIME',numeric(p.health?.runMinutes),'min');
      add('RUNS',numeric(p.health?.runs),'');
      add('PHONE STEPS',numeric(p.phone?.steps),'steps');
      add('IN TRANSIT',numeric(p.location?.transitMinutes??p.location?.movingMinutes),'min');
      break;
    case 'sleep':
      add('ASLEEP',p.sleep?.onset);
      add('WAKE',p.sleep?.wake);
            if(p.sleep?.basis){
        const basis=String(p.sleep.basis).toLowerCase().replace(/[\s-]+/g,'_');
        const meanings={phone_silence:['PHONE INACTIVITY','Estimated from gaps in phone activity, not measured sleep.'],desktop_silence:['DESKTOP INACTIVITY','Estimated from gaps in desktop activity, not measured sleep.'],manual:['SELF-REPORTED','Manually recorded sleep window.'],phone_desktop_silence:['DEVICE INACTIVITY','Estimated from gaps in phone and desktop activity.'],combined:['DEVICE INACTIVITY','Estimated using multiple activity signals.']};
        const description=meanings[basis]||[basis.replace(/_/g,' ').toUpperCase(),'Sleep estimation source. Not a direct sensor measurement.'];
        add('ESTIMATION METHOD',description[0],'',null,description[1]);
      }
      add('ESTIMATE CONFIDENCE',p.sleep?.confidence==null?null:String(p.sleep.confidence).replace(/_/g,' ').toUpperCase());
      break;
    case 'work':
    case 'study': {
      const metric=n.metric.key==='work'?'Work':'Study';
      add('DESKTOP '+metric.toUpperCase(),numeric(p.categories?.[metric]),'h');
      add('ALL SOURCES',numeric(p.dimensions?.[metric]),'h');
      break;
    }
  }
  // The same measure on adjacent dates is a real relationship, never an invented category.
  for(const offset of [-1,1]){
    const row=dataRows.value[n.dayIndex+offset];
    if(row&&children.length<6){
      const value=numeric(n.metric.read(row.payload));
      add(row.day,value,n.metric.unit,(n.dayIndex+offset)*metrics.length+n.layer);
    }
  }
  return children.slice(0,6);
}
function childMaterial(){
  return new THREE.ShaderMaterial({vertexShader,fragmentShader,transparent:true,depthWrite:false,toneMapped:false,
    uniforms:{...uniforms,progress:{value:1.25},brush:{value:0},focusStrength:{value:0},selectedNode:{value:-1000}}});
}
function cloudFor(seedValue,colorHex){
  const rnd=randomFrom(seed(seedValue)),pos=[],size=[],alpha=[],ids=[],delays=[],colors=[],color=new THREE.Color(colorHex);
  for(let i=0;i<185;i++){
    const z=rnd()*2-1,a=rnd()*Math.PI*2,rr=Math.sqrt(1-z*z),r=.19*Math.pow(rnd(),.7);
    pos.push(r*rr*Math.cos(a),r*z,r*rr*Math.sin(a));size.push(1.2+2*rnd());alpha.push(.65+.3*rnd());ids.push(-3);delays.push(0);colors.push(color.r,color.g,color.b);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('scatter',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('nodeColor',new THREE.Float32BufferAttribute(colors,3));
  geo.setAttribute('sizePx',new THREE.Float32BufferAttribute(size,1));
  geo.setAttribute('alpha',new THREE.Float32BufferAttribute(alpha,1));
  geo.setAttribute('nodeId',new THREE.Float32BufferAttribute(ids,1));
  geo.setAttribute('delay',new THREE.Float32BufferAttribute(delays,1));
  return new THREE.Points(geo,childMaterial());
}
function clearBranch(restore=true){
  if(branchGroup){
    root?.remove(branchGroup);
    branchGroup.traverse(obj=>{obj.geometry?.dispose();obj.material?.dispose();});
  }
  branchGroup=null;branchNodes=[];branchLine=null;branchPulse=null;
  boardAnchorKey="";branchParent.value=-1;childItems.value=[];labelPositions.value=[];hoveredChild.value=-1;selectedChild.value=-1;
  if(restore){zoomTarget=zoomBeforeBranch;branchTrail.value=[];branchTitle.value="";}
  focusGoal.set(0,0,0);
}
function expandBranch(index,nested=null){introCancelled=true;
  const node=activeNodes.value[index];if(!node||(!node.hasRecord&&!node.hub))return;
  if(!nested&&branchParent.value===index){clearBranch();return;}
  if(node.metric.key==="insights"&&!nested)loadGithub();
  const list=nested?.list||childrenFor(node);
  if(!list.length){selected.value=index;hovered.value=-1;emit('open-day',node.day);return;}
  const oldZoom=branchParent.value>=0?zoomBeforeBranch:zoomTarget;clearBranch(false);selected.value=index;hovered.value=-1;
  if(!nested){branchTrail.value=[];branchTitle.value="";}else {branchTitle.value=nested.title;branchValue.value=nested.value;branchUnit.value=nested.unit||"";}
  branchParent.value=index;childItems.value=list;zoomBeforeBranch=oldZoom;
  zoomTarget=Math.max(zoomTarget,1.16);branchProgress=0;
  const origin=nested?.origin?.clone()||new THREE.Vector3(node.x,node.y,node.z);
  branchOrigin.copy(origin);focusGoal.copy(origin).multiplyScalar(.78);
  const right=new THREE.Vector3(1,0,0).applyQuaternion(camera.quaternion);
  const up=new THREE.Vector3(0,1,0).applyQuaternion(camera.quaternion);
  const front=camera.position.clone().sub(origin).normalize();
  branchGroup=new THREE.Group();root.add(branchGroup);
  // Real 3D branches arranged around the parent. Their lines remain attached while the cube turns.
  list.forEach((child,i)=>{
    const angle=-Math.PI/2+i/Math.max(1,list.length)*Math.PI*2;
    const radius=2.45+(i%2)*.25;
    const endpoint=origin.clone().addScaledVector(right,Math.cos(angle)*radius).addScaledVector(up,Math.sin(angle)*radius).addScaledVector(front,1.15+(i%2)*.33);
    const cloud=cloudFor(node.day+node.metric.key+child.label,node.metric.color);
    cloud.position.copy(origin);cloud.scale.setScalar(.05);branchGroup.add(cloud);
    const sx=Math.cos(angle),sy=Math.sin(angle);
    const side=Math.abs(sx)>Math.abs(sy)*.85?(sx<0?"left":"right"):(sy>0?"top":"bottom");
    branchNodes.push({child,endpoint,cloud,position:origin.clone(),index:i,side});
  });
  const segments=16;
  const lineGeo=new THREE.BufferGeometry();
  lineGeo.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(list.length*segments*2*3),3));
  branchLine=new THREE.LineSegments(lineGeo,new THREE.LineBasicMaterial({color:node.metric.color,transparent:true,opacity:.55,depthWrite:false}));branchLine.frustumCulled=false;branchGroup.add(branchLine);
  const pulseGeo=new THREE.BufferGeometry();pulseGeo.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(list.length*3*3),3));
  branchPulse=new THREE.Points(pulseGeo,new THREE.PointsMaterial({color:node.metric.color,size:.035,transparent:true,opacity:.88,depthWrite:false,sizeAttenuation:true}));
  branchPulse.frustumCulled=false;branchGroup.add(branchPulse);
}
function updateBranch(dt,time){

  if(!branchGroup)return;
  branchProgress=Math.min(1,branchProgress+dt*.95);
  const growth=1-Math.pow(1-branchProgress,3);
  const labels=[],linesAttr=branchLine.geometry.attributes.position,pulses=branchPulse.geometry.attributes.position;
  for(const e of branchNodes){
    e.position.lerpVectors(branchOrigin,e.endpoint,growth);
    e.cloud.position.copy(e.position);e.cloud.scale.setScalar(Math.max(.025,growth*(hoveredChild.value===e.index||selectedChild.value===e.index?1.28:1)));
    const control=branchOrigin.clone().lerp(e.position,.48).add(new THREE.Vector3(0,.24*growth,0));
    const path=new THREE.QuadraticBezierCurve3(branchOrigin,control,e.position);
    for(let k=0;k<16;k++){
      const a=path.getPoint(k/16),b=path.getPoint((k+1)/16),j=(e.index*16+k)*2;
      linesAttr.setXYZ(j,a.x,a.y,a.z);linesAttr.setXYZ(j+1,b.x,b.y,b.z);
    }
    for(let k=0;k<3;k++){const p=path.getPoint((time*.31+k/3+e.index*.12)%1);pulses.setXYZ(e.index*3+k,p.x,p.y,p.z);}
    const proj=e.position.clone().project(camera);
    labels.push({index:e.index,left:(proj.x+1)*50,top:(1-proj.y)*50,side:e.side,visible:proj.z<1&&proj.z>-1&&growth>.60});
  }
  linesAttr.needsUpdate=true;pulses.needsUpdate=true;labelPositions.value=labels;
}
function hitChild(x,y){
  if(!branchGroup||branchProgress<.35||!host.value)return-1;
  const r=host.value.getBoundingClientRect(),nx=(x-r.left)/width*2-1,ny=1-(y-r.top)/height*2;
  let best=-1,dist=30;
  for(const e of branchNodes){
    const p=e.position.clone().project(camera),d=Math.hypot((p.x-nx)*width/2,(p.y-ny)*height/2);
    if(d<dist&&p.z<1){dist=d;best=e.index;}
  }
  return best;
}
function activateChild(i){
  const child=childItems.value[i];if(!child)return;
  if(child.targetIndex!=null){expandBranch(child.targetIndex);return;}
  if(child.children?.length){branchTrail.value.push({list:childItems.value,origin:branchOrigin.clone(),title:branchTitle.value,value:branchValue.value,unit:branchUnit.value});expandBranch(branchParent.value,{list:child.children,origin:branchNodes[i].position,title:child.label,value:child.value,unit:child.unit});return;}
  selectedChild.value=i;
}
function backBranch(){
  const previous=branchTrail.value.pop();
  if(previous){expandBranch(branchParent.value,previous);return;}
  clearBranch();
}
function onEscape(event){
  if(props.recordDay)return;
  if(event.key==='Escape'&&branchGroup&&!document.documentElement.classList.contains('nav-curtain-open')&&!document.querySelector('.nav-curtain.is-open')&&!document.body.classList.contains('no-scroll'))backBranch();
}
function hitAt(clientX,clientY){
  if(!host.value||!camera)return -1;
  const rect=host.value.getBoundingClientRect(),nx=(clientX-rect.left)/width*2-1,ny=1-(clientY-rect.top)/height*2;
  let best=-1,score=Infinity;
  for(const node of activeNodes.value){
    if(node.emptySlot||(node.hub&&!uiVisible.value))continue;
    projected.set(node.x,node.y,node.z).project(camera);
    if(projected.z>1||projected.z< -1)continue;
    const distance=Math.hypot((projected.x-nx)*width/2,(projected.y-ny)*height/2);
    const candidate=distance+projected.z*4;
    if(distance<25&&candidate<score){score=candidate;best=node.index;}
  }
  return best;
}
function updatePointer(event){
  const rect=host.value.getBoundingClientRect();
  pointer.set((event.clientX-rect.left)/width*2-1,1-(event.clientY-rect.top)/height*2);pointerIn=true;
  if(!dragging.value){
    hoveredChild.value=hitChild(event.clientX,event.clientY);hovered.value=hoveredChild.value>=0?-1:hitAt(event.clientX,event.clientY);return;
  }
  if(event.pointerId!==downId)return;
  const dx=event.clientX-lastX,dy=event.clientY-lastY,dt=Math.max(.012,Math.min(.06,(event.timeStamp-lastPointerTime)/1000));
  dragDistance+=Math.hypot(dx,dy);moved=dragDistance>4;
  if(moved){if(!reduced){windImpulse.set(dx/dt*.00055,-dy/dt*.00055);if(windImpulse.length()>.62)windImpulse.setLength(.62);}
    yawTarget-=dx*.0026;tiltTarget=clamp(tiltTarget+dy*.0024,-1.12,1.12);
    velYaw=mix(velYaw,clamp(-dx*.0026/dt,-1.2,1.2),.38);
    velTilt=mix(velTilt,clamp(dy*.0024/dt,-.9,.9),.38);}
  lastX=event.clientX;lastY=event.clientY;lastPointerTime=event.timeStamp;
}
function down(event){
  if(event.button!==0&&event.pointerType==='mouse')return;
  introCancelled=true;dragging.value=true;downId=event.pointerId;lastX=event.clientX;lastY=event.clientY;lastPointerTime=event.timeStamp;dragDistance=0;moved=false;velYaw=velTilt=0;
  hovered.value=-1;hoveredChild.value=-1;event.currentTarget.setPointerCapture?.(event.pointerId);
}
function up(event){
  if(!dragging.value||event.pointerId!==downId)return;
  dragging.value=false;
  if(event.timeStamp-lastPointerTime>100||event.type==='pointercancel')velYaw=velTilt=0;
  event.currentTarget.releasePointerCapture?.(event.pointerId);downId=-1;
  if(!moved&&event.type!=='pointercancel'){
    const c=hitChild(event.clientX,event.clientY);if(c>=0){activateChild(c);return;}
    const i=hitAt(event.clientX,event.clientY);
    if(i>=0){expandBranch(i);if(props.recordDay)openRecord(activeNodes.value[i]);}else if(branchGroup&&!props.recordDay)clearBranch();
  }
}
function leave(){if(!dragging.value){pointerIn=false;hovered.value=-1;hoveredChild.value=-1;}}
function wheel(event){introCancelled=true;zoomTarget=clamp(zoomTarget*Math.exp(-event.deltaY*.001),.75,2.05);}
function key(event){introCancelled=true;
  const n=dataRows.value.length*metrics.length;if(!n)return;
  const move={ArrowLeft:-metrics.length,ArrowRight:metrics.length,ArrowUp:-1,ArrowDown:1};
  if(event.key in move){event.preventDefault();selected.value=clamp(selected.value+move[event.key],0,n-1);hovered.value=-1;}
  else if(event.key==='Enter'&&(active.value?.hasRecord||active.value?.hub)){event.preventDefault();expandBranch(selected.value);}
  else if(event.key==='+'||event.key==='-'){event.preventDefault();zoomTarget=clamp(zoomTarget*(event.key==='+'?1.12:.89),.75,2.05);}
}
function openRecord(n=active.value,event=null){
  if(!n?.hasRecord)return;
  introCancelled=true;selected.value=n.index;hovered.value=-1;hoveredChild.value=-1;
  const rect=event?.currentTarget?.getBoundingClientRect(),stageRect=stage.value?.getBoundingClientRect();recordFrom=rect&&stageRect?{x:rect.left-stageRect.left,y:rect.top-stageRect.top}:{x:board.value.left,y:board.value.top};recordProgress=0;
  emit('open-day',n.day);
}
function updateBoard(dt){
  if(!uiVisible.value&&!props.recordDay)return;
  const recordNode=props.recordDay?(activeNodes.value.find(n=>n.index===selected.value&&n.day===props.recordDay)||activeNodes.value.find(n=>n.day===props.recordDay)):active.value;
  if(!recordNode||!camera)return;
  const point=branchGroup&&!props.recordDay?branchOrigin.clone():new THREE.Vector3(recordNode.x,recordNode.y,recordNode.z);
  if(!props.recordDay&&branchGroup&&chosenChild.value){
    const child=branchNodes[selectedChild.value];
    if(child)point.copy(child.position);
  }
  const p=point.project(camera),x=(p.x+1)*width/2,y=(1-p.y)*height/2;
  const detail=!!props.recordDay;
  const w=detail?Math.min(510,width-36):Math.min(width<700?210:290,width-36);
  const h=detail?Math.min(height*.65,620):(displayNote.value?155:128);
  const gap=detail?52:42;
  const anchorKey=[detail?props.recordDay:'readout',recordNode.index,branchTitle.value,selectedChild.value,width,height].join(':');
  if(boardAnchorKey!==anchorKey||!boardAnchor){
    const right=x+w+gap<width-20;
    const left=clamp(right?x+gap:x-w-gap,18,width-w-18);
    const top=clamp(y-(detail?h*.40:branchGroup&&!chosenChild.value?38:h*.60),Math.min(72,height*.13),Math.max(72,height-h-100));
    boardAnchorKey=anchorKey;boardAnchor={dx:left-x,dy:top-y,right};
  }
  const right=boardAnchor.right;
  let left=x+boardAnchor.dx,top=y+boardAnchor.dy;
  recordProgress=detail?Math.min(1,recordProgress+dt/0.72):1;
  const unfold=1-Math.pow(1-recordProgress,3);
  if(detail&&recordFrom){left=mix(recordFrom.x,left,unfold);top=mix(recordFrom.y,top,unfold);}
  board.value={x,y,left,top,endX:right?left:left+w,endY:top+Math.min(48,h/2),
    angle:Math.sin(yaw-Math.PI/4)*13+(right?-5:5),tilt:Math.sin(tilt-ISO_TILT)*9,scale:detail?mix(.12,1,unfold):1,opacity:detail?unfold:1,
    visible:uiVisible.value&&p.z>-1&&p.z<1};
}
function render(time){
  if(!running)return;
  const dt=lastTime?Math.min((time-lastTime)/1000,.05):.016;lastTime=time;
  const pause=document.documentElement.classList.contains('nav-curtain-open')||document.body.classList.contains('no-scroll');
  if(!pause){
    elapsed+=dt;
    windImpulse.multiplyScalar(Math.exp(-dt*4.5));
    windVector.lerp(windImpulse,1-Math.exp(-dt*13));
    if(windVector.length()<.0005)windVector.set(0,0);
    uniforms.time.value=elapsed;
    uiVisible.value=introPhase()==="complete";
    if(uiVisible.value&&document.documentElement.classList.contains("matrix-boot"))document.documentElement.classList.remove("matrix-boot");
    if(!dragging.value){yawTarget+=velYaw*dt;tiltTarget=clamp(tiltTarget+velTilt*dt,-1.12,1.12);
      velYaw*=Math.exp(-dt*4.1);velTilt*=Math.exp(-dt*4.1);
      if(!reduced&&!introCancelled&&elapsed>INTRO.overlap){
        const t=clamp((elapsed-INTRO.overlap)/(INTRO.unfold-INTRO.overlap),0,1),e=t*t*(3-2*t);
        yawTarget=mix(Math.PI/4,.36,e);tiltTarget=mix(ISO_TILT,.29,e);
      }
    }
    yaw=damp(yaw,yawTarget,9,dt);tilt=damp(tilt,tiltTarget,9,dt);zoom=damp(zoom,zoomTarget,9,dt);
    uniforms.focusStrength.value=damp(uniforms.focusStrength.value,branchGroup?1:0,6,dt);
    focusPosition.lerp(focusGoal,1-Math.exp(-dt*5));orbit();updateBranch(dt,elapsed);updateHubs(dt);updateBoard(dt);
    brush=damp(brush,pointerIn&&!dragging.value&&!reduced?1:0,7,dt);
    brushPointer.lerp(pointer,1-Math.exp(-dt*8));
    uniforms.brush.value=brush;uniforms.progress.value=reduced||introCancelled?1.25:1.25*clamp((elapsed-INTRO.skeleton)/1.5,0,1);
    uniforms.selectedNode.value=branchParent.value>=0?branchParent.value:hovered.value;
    if(lines){const skeleton=clamp(elapsed/INTRO.skeleton,0,1),fade=clamp((elapsed-INTRO.skeleton)/1.2,0,1);lines.material.opacity=mix(.16,.075,fade)*(reduced||introCancelled?1:skeleton)*mix(1,.3,uniforms.focusStrength.value);}
    if(selectionLine)selectionLine.visible=uiVisible.value&&(hovered.value>=0||branchParent.value>=0)&&!(activeNodes.value[branchParent.value>=0?branchParent.value:hovered.value]?.hub);
    if(selectionLine&&active.value){
      const p=activeNodes.value[branchParent.value>=0?branchParent.value:hovered.value]||active.value,attr=selectionLine.geometry.attributes.position;
      if(Math.abs(attr.getX(0)-p.x)>1e-5||Math.abs(attr.getZ(0)-p.z)>1e-5||Math.abs(attr.getY(0)+3.45)>1e-5){attr.setXYZ(0,p.x,-3.45,p.z);attr.setXYZ(1,p.x,3.45,p.z);attr.needsUpdate=true;}
    }
    if(debug&&stage.value){stage.value.dataset.yaw=yaw.toFixed(4);stage.value.dataset.zoom=zoom.toFixed(3);stage.value.dataset.node=String(active.value?.index??-1);stage.value.dataset.branch=String(branchParent.value);stage.value.dataset.children=String(branchNodes.length);stage.value.dataset.intro=introPhase();stage.value.dataset.ui=String(uiVisible.value);stage.value.dataset.nodeReveal=uniforms.progress.value.toFixed(3);stage.value.dataset.wind=windVector.length().toFixed(3);stage.value.dataset.anchor=boardAnchor?boardAnchor.dx.toFixed(2)+","+boardAnchor.dy.toFixed(2):"";stage.value.dataset.board=props.recordDay?"record":"readout";}
  }
  renderer.render(scene,camera);frame=requestAnimationFrame(render);
}
function buildHubs(){
  if(hubGroup)return;
  hubGroup=new THREE.Group();hubGroup.visible=false;root.add(hubGroup);
  for(const n of hubs.value){
    const cloud=cloudFor(n.metric.key,n.metric.color);
    const origin=new THREE.Vector3(n.metric.key==="insights"?n.x:Math.sign(n.x)*3.45,n.metric.key==="insights"?-3.45:n.y,n.z);
    const endpoint=new THREE.Vector3(n.x,n.y,n.z);cloud.position.copy(origin);cloud.scale.setScalar(.001);hubGroup.add(cloud);
    const g=new THREE.BufferGeometry().setFromPoints([origin,origin]);
    const line=new THREE.Line(g,new THREE.LineBasicMaterial({color:ink,transparent:true,opacity:.25,depthWrite:false}));hubGroup.add(line);
    hubMeshes.push({cloud,line,index:n.index,origin,endpoint});
  }
}
function updateHubs(dt){
  if(!hubGroup)return;
  const visible=elapsed>INTRO.unfold||introCancelled||reduced;
  hubGroup.visible=visible;
  hubLabels.value=hubMeshes.map(({cloud,line,index,origin,endpoint},i)=>{
    const n=activeNodes.value[index],isActive=branchParent.value===index;
    const pulse=n.metric.key==='live'&&liveSignal.value?1+.09*Math.sin(elapsed*3):1;
    const t=introCancelled||reduced?1:clamp((elapsed-INTRO.unfold-i*.15)/.84,0,1),growth=1-Math.pow(1-t,3);
    cloud.position.lerpVectors(origin,endpoint,growth);
    cloud.scale.setScalar(damp(cloud.scale.x,visible?growth*(isActive?1.65:1.35)*pulse:0,6,dt));
    const attr=line.geometry.attributes.position;attr.setXYZ(1,cloud.position.x,cloud.position.y,cloud.position.z);attr.needsUpdate=true;
    line.material.opacity=growth*(branchParent.value>=0&&!isActive?.06:.22);
    const p=cloud.position.clone().project(camera);
    return {index,label:n.metric.key==='live'?'LIVE SIGNALS':n.metric.key==='traffic'?'SITE TRAFFIC':'INSIGHTS',left:(p.x+1)*50,top:(1-p.y)*50,visible:uiVisible.value&&p.z>-1&&p.z<1&&(!branchGroup||isActive)};
  });
}
async function loadSignal(path,target){
  if(!signalController||document.hidden)return;
  try{const res=await fetch(LIFE_CMS_BASE+path,{cache:'no-store',signal:signalController.signal});if(!res.ok)throw Error(res.status);target.value=await res.json();}catch(error){if(error.name!=='AbortError'&&!target.value)target.value=null;}
}
function startSignals(){
  if(signalController)return;signalController=new AbortController();
  const live=()=>loadSignal('/api/life/now',liveSignal),traffic=()=>loadSignal('/api/stats',trafficSignal);
  live();traffic();signalTimers=[setInterval(live,5000),setInterval(traffic,60000)];
}
function stopSignals(){signalController?.abort();signalController=null;signalTimers.forEach(clearInterval);signalTimers=[];}
function init(){
  if(initialized||!host.value)return;
  try{
    renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.75));renderer.outputColorSpace=THREE.SRGBColorSpace;
    uniforms.pixelRatio.value=renderer.getPixelRatio();
    renderer.domElement.style.visibility="hidden";
    host.value.appendChild(renderer.domElement);
    scene=new THREE.Scene();scene.background=new THREE.Color();root=new THREE.Group();scene.add(root);
    camera=new THREE.OrthographicCamera(-7.4,7.4,7.4,-7.4,.1,100);
    palette();build();buildHubs();updateSize();orbit();
    renderer.render(scene,camera);renderer.domElement.style.visibility="visible";
    resizeObserver=new ResizeObserver(updateSize);resizeObserver.observe(host.value);
    themeObserver=new MutationObserver(palette);themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
    initialized=true;window.addEventListener('keydown',onEscape,true);resume();
  }catch(error){console.warn('LIFE Matrix WebGL unavailable',error);fallback.value=true;dispose();}
}
function resume(){if(!initialized||running)return;if(!uiVisible.value)document.documentElement.classList.add("matrix-boot");startSignals();running=true;lastTime=0;frame=requestAnimationFrame(render);}
function pause(){document.documentElement.classList.remove("matrix-boot");stopSignals();running=false;if(frame)cancelAnimationFrame(frame);frame=0;}
function dispose(){
  pause();window.removeEventListener('keydown',onEscape,true);resizeObserver?.disconnect();themeObserver?.disconnect();
  clearBranch(false);freeObject(points);freeObject(lines);freeObject(selectionLine);
  if(hubGroup){root?.remove(hubGroup);hubGroup.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});hubGroup=null;hubMeshes=[];}
  renderer?.forceContextLoss();renderer?.dispose();renderer?.domElement.remove();
  renderer=scene=camera=root=points=lines=selectionLine=null;initialized=false;
}
watch(()=>latticeNodes.value.map(n=>n.day+':'+n.missing).join('|'),()=>{if(initialized)build();});
function refreshBranchData(){
  const n=activeNodes.value[branchParent.value];if(!n?.hub)return;
  let list=childrenFor(n),path=[...branchTrail.value.map(p=>p.title).filter(Boolean),branchTitle.value].filter(Boolean);
  for(const label of path){const current=list.find(c=>c.label===label);if(!current)return;branchValue.value=current.value;branchUnit.value=current.unit||'';list=current.children||[];}
  if(list.length!==childItems.value.length||list.some((c,i)=>c.label!==childItems.value[i]?.label))return;
  childItems.value=list;branchNodes.forEach((e,i)=>e.child=list[i]);
}
watch([liveSignal,trafficSignal,githubData],refreshBranchData);
let releaseSharedAnchor=null;
function matrixAnchor(){
  if(!camera||!root||!host.value?.isConnected)return null;
  const r=host.value.getBoundingClientRect();
  camera.updateMatrixWorld();root.updateWorldMatrix(true,false);
  // A single cell at the lattice origin, not the enclosing 6^3 cube.
  // The central spacing is 1.38; its eight vertices lie at +/-0.69.
  const halfCell=1.38/2;
  const minX=-halfCell,maxX=halfCell,minY=-halfCell,maxY=halfCell,minZ=-halfCell,maxZ=halfCell;
  const corners=[];
  for(const x of [minX,maxX])for(const y of [minY,maxY])for(const z of [minZ,maxZ]){
    const v=root.localToWorld(new THREE.Vector3(x,y,z)).project(camera);
    corners.push({x:r.left+(v.x+1)*r.width/2,y:r.top+(1-v.y)*r.height/2});
  }
  // Convex hull of the actual projected central unit cell. At the initial
  // isometric camera it is precisely the six outer vertices of the cube.
  const sorted=corners.sort((a,b)=>a.x-b.x||a.y-b.y);
  const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const half=items=>{const out=[];for(const p of items){while(out.length>=2&&cross(out[out.length-2],out[out.length-1],p)<=.001)out.pop();out.push(p);}return out;};
  const hull=[...half(sorted).slice(0,-1),...half([...sorted].reverse()).slice(0,-1)];
  const xs=hull.map(p=>p.x),ys=hull.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y;
  return {x,y,width:w,height:h,kind:'life-hexagon',shape:'hexagon',points:hull.map(p=>({x:(p.x-x)/w,y:(p.y-y)/h}))};
}
function activateSharedMatrix(){if(initialized)resume();else init();if(!releaseSharedAnchor)releaseSharedAnchor=registerPageAnchor('life',matrixAnchor);}
function releaseMatrixAnchor(){releaseSharedAnchor?.();releaseSharedAnchor=null;}
onMounted(activateSharedMatrix);onActivated(activateSharedMatrix);
onDeactivated(()=>{releaseMatrixAnchor();pause();});onBeforeUnmount(()=>{releaseMatrixAnchor();dispose();});
</script>

<template>
  <div class="life-matrix">
    <section ref="stage" class="lm-stage" :class="{'is-intro':!uiVisible&&!fallback}" aria-label="Interactive life data matrix">
      <div v-if="!fallback" ref="host" class="lm-canvas" :class="{'is-dragging':dragging}" tabindex="0"
        aria-label="Rotate the data matrix with drag, zoom by scrolling, select a node with the mouse or arrow keys"
        @pointerdown="down" @pointermove="updatePointer" @pointerup="up" @pointercancel="up" @pointerleave="leave"
        @wheel.prevent="wheel" @keydown="key"></div>
      <div v-else class="lm-fallback">
        <button v-for="n in activeNodes.filter(n=>!n.emptySlot)" :key="n.index" type="button" :class="{'is-missing':n.missing}"
          :aria-label="n.day+' '+n.metric.label+' '+fmt(n.value,n.metric.unit)" @click="openRecord(n)"><span>{{ n.day.slice(5) }}</span><i :style="{background:n.metric.color,opacity:n.missing?.45:1}"></i></button>
      </div>
      <div class="lm-hub-labels" :class="{'is-revealed':uiVisible||fallback}">
        <button v-for="h in hubLabels" :key="h.index" v-show="h.visible" :style="{left:h.left+'%',top:h.top+'%'}" class="lm-hub-label" @click="expandBranch(h.index)">{{h.label}}</button>
      </div>
      <div class="lm-node-labels" :class="{'is-revealed':uiVisible||fallback}" aria-label="Branch data">
        <button type="button" v-for="l in labelPositions" :key="l.index" v-show="l.visible" class="lm-node-label"
          :class="[l.side,{'is-active':hoveredChild===l.index||selectedChild===l.index,'is-promoted-label':selectedChild===l.index,'is-numeric':typeof childItems[l.index]?.value==='number','is-long':String(childItems[l.index]?.value??'').length>18}]" @click.stop="activateChild(l.index)"
          :style="{left:l.left+'%',top:l.top+'%'}">
          <span>{{ childItems[l.index]?.label }}</span>
          <b :class="{'is-promoted':selectedChild===l.index}">{{ fmt(childItems[l.index]?.value,childItems[l.index]?.unit) }} <small>{{ childItems[l.index]?.unit }}</small></b>
        </button>
      </div>
      <svg v-if="!fallback&&active&&board.visible" class="lm-tether" aria-hidden="true">
        <path :d="'M '+board.x+' '+board.y+' L '+board.endX+' '+board.endY" :stroke="active.metric.color" />
        <circle :cx="board.x" :cy="board.y" r="3" :stroke="active.metric.color" />
      </svg>
      <div v-if="active&&!recordDay&&(uiVisible||fallback)" class="lm-reading lm-spatial-readout" :class="{'is-fallback':fallback}" :style="fallback?{}:boardStyle" aria-live="polite">
        <span>{{ active.day }} / {{ displayLabel }}</span>
        <div :key="valueIdentity" class="lm-floating-value" :class="valueSize"><b>{{ displayFormatted }}<small v-if="displayValue!=null && displayUnit"> {{ displayUnit }}</small></b></div>
        <p v-if="displayNote" class="lm-value-note">{{displayNote}}</p>
        <button type="button" v-if="active.hasRecord" @click="openRecord(active,$event)">VIEW RECORD &#8599;</button>
        <button type="button" v-if="branchTrail.length" @click="backBranch">BACK &#8598;</button>
      </div>
      <div id="life-matrix-record" class="lm-record-dock" :class="{'is-fallback':fallback,'is-open':recordDay}" :style="fallback?{}:boardStyle"></div>
            <div class="lm-controls lm-intro-chrome" :class="{'is-revealed':uiVisible||fallback}">
        <span class="lm-view-index">216 NODES · 6 DIMENSIONS</span>
        <span class="lm-hint"><template v-if="branchParent>=0">ESC TO RETURN <i>·</i> SELECT A BRANCH</template><template v-else>DRAG TO ROTATE <i>·</i> SELECT A NODE</template></span>
        <span class="lm-time">{{ clock }} <i>UTC+8</i></span>
      </div>
      <div class="lm-legend lm-intro-chrome" :class="{'is-revealed':uiVisible||fallback}" aria-label="Six data layers">
        <span v-for="(m,i) in metrics" :key="m.key" :style="{'--metric-color':m.color}"><i>{{ String(i+1).padStart(2,'0') }}</i>{{m.label}}</span>
      </div>
    </section>
    <details v-if="alerts.length&&(uiVisible||fallback)" class="lm-notes">
      <summary>SYSTEM NOTES <span>{{ alerts.length }} / VIEW ↓</span></summary>
      <div v-for="note in alerts" :key="note.id"><strong>{{ note.title }}</strong><p v-for="(line,i) in note.lines" :key="i">{{line}}</p></div>
    </details>
  </div>
</template>
<style scoped>
.life-matrix{color:var(--text-primary);font-family:'JetBrains Mono',ui-monospace,monospace;--lm-muted:color-mix(in srgb,var(--text-primary) 55%,var(--bg));}
.lm-stage{height:100%;height:100dvh;min-height:0;position:relative;overflow:hidden;background:var(--bg);isolation:isolate}
.lm-canvas{position:absolute;inset:0;outline:none;touch-action:none;user-select:none}
.lm-canvas :deep(canvas){display:block;width:100%;height:100%}
.lm-canvas.is-dragging{cursor:inherit}
.lm-node-labels{position:absolute;inset:0;pointer-events:none;overflow:hidden}.lm-node-label{position:absolute;transform:translate(-50%,-145%);text-align:center;display:grid;gap:3px;color:var(--text-primary);font:10px/1.2 "JetBrains Mono",monospace;white-space:nowrap;text-shadow:0 0 6px var(--bg),0 0 10px var(--bg)}.lm-node-label span{max-width:140px;overflow:hidden;text-overflow:ellipsis}.lm-node-label b{font-weight:400;color:var(--lm-muted);font-size:9px}.lm-node-label.is-active b{color:var(--text-primary)}
.lm-title{position:absolute;left:clamp(22px,4.5vw,76px);top:13%;pointer-events:none}
.lm-title p,.lm-title>span{font:10px/1.4 'JetBrains Mono',monospace;letter-spacing:.14em;color:var(--lm-muted)}
.lm-title h1{font:400 clamp(40px,5vw,78px)/1 Oswald,sans-serif;letter-spacing:-.035em;margin:7px 0}
.lm-reading{position:absolute;right:clamp(22px,4.5vw,76px);bottom:15%;display:grid;gap:9px;justify-items:end;text-align:right}
.lm-reading span{font-size:10px;letter-spacing:.1em;color:var(--lm-muted)}
.lm-reading b{font:400 clamp(32px,5vw,70px)/.95 Oswald,sans-serif;letter-spacing:-.03em}
.lm-reading small{font-size:.4em;font-weight:400;color:var(--lm-muted)}
.lm-reading button,.lm-views button{background:none;border:0;color:var(--lm-muted);font:10px 'JetBrains Mono',monospace;letter-spacing:.08em;padding:4px 0;white-space:nowrap}
.lm-reading button:hover,.lm-views button:hover{color:var(--text-primary)}
.lm-legend{position:absolute;left:clamp(22px,4.5vw,76px);bottom:15%;display:grid;gap:6px;font-size:10px;color:var(--lm-muted);pointer-events:none}
.lm-legend span{display:flex;align-items:center;gap:8px}.lm-legend span::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--metric-color)}.lm-legend i{font-style:normal;margin-right:3px;opacity:.6}
.lm-controls{position:absolute;left:clamp(22px,4.5vw,76px);right:clamp(22px,4.5vw,76px);bottom:30px;display:grid;grid-template-columns:1fr auto 1fr;gap:20px;align-items:center;font:9px 'JetBrains Mono',monospace;letter-spacing:.08em;color:var(--lm-muted)}
.lm-views{display:flex;gap:14px}
.lm-hint{text-align:center;pointer-events:none}
.lm-time{text-align:right;white-space:nowrap}
.lm-time i,.lm-hint i{font-style:normal;opacity:.6}
.lm-fallback{position:absolute;inset:16% 12% 20%;display:grid;grid-template-columns:repeat(12,1fr);gap:3px;align-content:center;overflow:auto}
.lm-fallback button{display:grid;justify-items:center;align-content:center;gap:3px;background:none;border:0;color:var(--lm-muted);font-size:8px}
.lm-fallback i{width:8px;height:8px;border-radius:50%;background:var(--text-primary)}
.lm-notes{margin:0 auto;padding:20px clamp(22px,4.5vw,76px) 60px;max-width:1400px;color:var(--lm-muted);font-size:11px;}
.lm-notes summary{display:flex;justify-content:space-between;padding:15px 0;border-block:1px solid var(--border);list-style:none;cursor:pointer}
.lm-notes>div{padding:12px 0;border-bottom:1px solid var(--border)}
.lm-notes p{margin:4px 0}
@media(max-width:700px){.lm-node-labels{position:absolute;inset:0;pointer-events:none;overflow:hidden}.lm-node-label{position:absolute;transform:translate(-50%,-145%);text-align:center;display:grid;gap:3px;color:var(--text-primary);font:10px/1.2 "JetBrains Mono",monospace;white-space:nowrap;text-shadow:0 0 6px var(--bg),0 0 10px var(--bg)}.lm-node-label span{max-width:140px;overflow:hidden;text-overflow:ellipsis}.lm-node-label b{font-weight:400;color:var(--lm-muted);font-size:9px}.lm-node-label.is-active b{color:var(--text-primary)}
.lm-title{top:12%}.lm-title p,.lm-title>span{font-size:8px}.lm-title h1{font-size:42px}.lm-reading{bottom:19%}.lm-reading span{font-size:8px}.lm-reading b{font-size:38px}.lm-legend{bottom:19%;font-size:8px;gap:4px}.lm-controls{bottom:22px;grid-template-columns:1fr;gap:12px}.lm-views{justify-content:space-between;gap:4px}.lm-views button{font-size:9px}.lm-time{display:none}.lm-hint{font-size:8px}.lm-fallback{grid-template-columns:repeat(6,1fr)}}

.lm-tether{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3;overflow:hidden}.lm-tether path{fill:none;stroke-width:1;opacity:.6;stroke-dasharray:3 3}.lm-tether circle{fill:var(--bg);stroke-width:1.2}
.lm-spatial-readout{z-index:4;right:auto;bottom:auto;width:185px;max-width:calc(100% - 36px);box-sizing:border-box;justify-items:start;text-align:left;gap:5px;padding:10px 12px 8px;background:color-mix(in srgb,var(--bg) 94%,transparent);border-left:1px solid var(--metric-color);transform-origin:left center;transform:perspective(900px) rotateY(var(--board-yaw,0deg)) rotateX(var(--board-pitch,0deg));transition:opacity .35s;pointer-events:none}
.lm-spatial-readout span{font-size:8px;letter-spacing:.06em;color:var(--metric-color);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}.lm-spatial-readout b{font-size:34px;color:var(--text-primary)}.lm-spatial-readout button{pointer-events:auto;font-size:9px}
.lm-record-dock{position:absolute;width:min(510px,calc(100% - 36px));height:min(65svh,620px);z-index:7;pointer-events:none;transform:perspective(1100px) rotateY(var(--board-yaw,0deg)) rotateX(var(--board-pitch,0deg));transform-origin:center center;transition:opacity .3s}
.lm-record-dock.is-open{pointer-events:auto}.lm-record-dock.is-fallback{left:50%;top:50%;transform:translate(-50%,-50%)}




.lm-spatial-readout.is-fallback{left:auto;right:18px;top:auto;bottom:18%}
@media(max-width:700px){.lm-spatial-readout{width:min(185px,calc(100% - 36px));bottom:auto}.lm-spatial-readout b{font-size:28px}.lm-record-dock{height:min(65svh,620px)}}

.lm-hub-labels{position:absolute;inset:0;pointer-events:none;z-index:3}
.lm-hub-label{position:absolute;transform:translate(-50%,16px);border:0;background:transparent;color:var(--text-secondary);padding:5px;font:9px/1.2 'JetBrains Mono',monospace;letter-spacing:.07em;white-space:nowrap;pointer-events:auto}
.lm-hub-label:hover{color:var(--text-primary)}
.lm-spatial-readout{border:0;background:color-mix(in srgb,var(--bg) 92%,transparent);padding:12px 14px;gap:7px}
.lm-spatial-readout span{color:var(--lm-muted);letter-spacing:.12em;white-space:normal;overflow-wrap:anywhere}
.lm-spatial-readout b{font-size:30px;max-width:100%;overflow-wrap:anywhere}
.lm-spatial-readout button{border-bottom:1px solid var(--lm-muted);padding:2px 0;letter-spacing:.12em}
.lm-record-dock{transform:perspective(1100px) rotateY(var(--board-yaw,0deg)) rotateX(var(--board-pitch,0deg)) scale(var(--board-scale,1));transform-origin:top left;transition:none}




.lm-view-index{color:var(--lm-muted)}
@media(max-width:700px){.lm-view-index{display:none}.lm-hub-label{font-size:8px}}

:global(body:has(.lm-stage.is-intro) #header),:global(body:has(.matrix-page.matrix-loading) #header){visibility:hidden!important;opacity:0!important;pointer-events:none!important}
.lm-intro-chrome,.lm-hub-labels,.lm-node-labels{opacity:0;visibility:hidden;transition:opacity .75s ease,visibility 0s linear .75s}
.lm-intro-chrome.is-revealed,.lm-hub-labels.is-revealed,.lm-node-labels.is-revealed{opacity:1;visibility:visible;transition:opacity .75s ease,visibility 0s}
.lm-spatial-readout{width:290px;max-width:calc(100% - 36px);padding:8px 13px;background:none;gap:9px;text-shadow:0 0 8px var(--bg),0 0 18px var(--bg),0 0 28px var(--bg);transform-origin:top left}
.lm-spatial-readout>span{font-size:9px;letter-spacing:.14em;color:var(--text-secondary)}
.lm-floating-value{width:100%;min-width:0;transform-origin:left center;animation:lm-value-lift .65s cubic-bezier(.2,.7,.15,1) both}
.lm-floating-value b{font:400 clamp(48px,5vw,78px)/.94 Oswald,sans-serif;letter-spacing:-.035em;color:var(--text-primary);display:block;white-space:nowrap}
.lm-floating-value b small{font:400 .32em/1 'JetBrains Mono',monospace;letter-spacing:0;margin-left:3px;white-space:nowrap}
.lm-floating-value.is-status b{font-size:clamp(29px,3.5vw,50px);line-height:1;white-space:normal;overflow-wrap:anywhere;letter-spacing:-.02em}
.lm-floating-value.is-long b{font:400 22px/1.22 'JetBrains Mono',monospace;white-space:normal;overflow-wrap:anywhere;letter-spacing:0}
.lm-value-note{margin:0;color:var(--text-secondary);font:10px/1.5 'JetBrains Mono',monospace;max-width:240px}
.lm-spatial-readout button{background:var(--bg);padding:3px 0;border-bottom:1px solid var(--lm-muted)}
.lm-node-label b.is-promoted{opacity:.13}
@keyframes lm-value-lift{from{opacity:0;transform:translate3d(-14px,10px,-20px) scale(.72);filter:blur(3px)}to{opacity:1;transform:translate3d(0,0,0) scale(1);filter:blur(0)}}
@media(max-width:700px){.lm-spatial-readout{width:210px;max-width:calc(100% - 36px);gap:6px}.lm-floating-value b{font-size:46px}.lm-floating-value.is-status b{font-size:29px}.lm-floating-value.is-long b{font-size:17px}.lm-spatial-readout>span{font-size:8px}}
@media(prefers-reduced-motion:reduce){.lm-floating-value,.lm-intro-chrome,.lm-hub-labels,.lm-node-labels{animation:none;transition:none}}

:global(html.matrix-boot #header){visibility:hidden!important;opacity:0!important;pointer-events:none!important}
.lm-node-label{pointer-events:auto;background:none;border:0;margin:0;padding:5px 7px;position:absolute;color:var(--text-primary);display:grid;gap:4px;text-shadow:0 0 7px var(--bg),0 0 13px var(--bg);text-align:center;font:9px/1.12 'JetBrains Mono',monospace;white-space:normal;max-width:180px;transform-origin:center;cursor:pointer;transition:color .2s}
.lm-node-label span{font-weight:400;letter-spacing:.065em;color:var(--text-secondary);max-width:160px;white-space:normal;overflow-wrap:anywhere;text-overflow:clip}
.lm-node-label b{font:400 22px/1.03 Oswald,sans-serif;letter-spacing:-.015em;color:var(--text-primary);white-space:normal;overflow-wrap:anywhere}
.lm-node-label.is-numeric b{font-size:35px;white-space:nowrap;letter-spacing:-.025em}
.lm-node-label.is-long b{font:400 12px/1.3 'JetBrains Mono',monospace;max-width:160px}
.lm-node-label b small{font:400 .38em 'JetBrains Mono',monospace;letter-spacing:0;white-space:nowrap;color:var(--text-secondary)}
.lm-node-label.left{transform:translate(calc(-100% - 12px),-50%);text-align:right;justify-items:end}
.lm-node-label.right{transform:translate(12px,-50%);text-align:left;justify-items:start}
.lm-node-label.top{transform:translate(-50%,calc(-100% - 12px));justify-items:center}
.lm-node-label.bottom{transform:translate(-50%,12px);justify-items:center}
.lm-node-label.is-active span{color:var(--text-primary)}
.lm-node-label b.is-promoted{opacity:.22}
@media(max-width:700px){.lm-node-label{font-size:7px;max-width:100px;gap:3px;padding:3px}.lm-node-label span{max-width:100px}.lm-node-label b{font-size:15px}.lm-node-label.is-numeric b{font-size:23px}.lm-node-label.is-long b{font-size:9px;max-width:95px}.lm-node-label.left{transform:translate(calc(-100% - 7px),-50%)}.lm-node-label.right{transform:translate(7px,-50%)}.lm-node-label.top{transform:translate(-50%,calc(-100% - 7px))}.lm-node-label.bottom{transform:translate(-50%,7px)}}

.lm-node-label.is-promoted-label{opacity:0;pointer-events:none}

.life-matrix{position:relative;height:100%;overflow:hidden}
.lm-notes{position:absolute;z-index:8;top:65px;right:clamp(18px,4vw,64px);left:auto;width:min(310px,calc(100% - 36px));margin:0;padding:0 10px;max-height:min(38dvh,300px);overflow:auto;overscroll-behavior:contain;background:var(--bg)}
.lm-notes summary{padding:8px 0}
@media (hover:hover) and (pointer:fine){:global(html.is-block-cursor:has(.matrix-page) .block-cursor.is-visible){opacity:1!important;visibility:visible!important}.lm-canvas,.lm-canvas :deep(canvas),.lm-canvas.is-dragging{cursor:none!important}}
</style>
