<script setup>
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import * as THREE from 'three';
import { registerPageAnchor } from '../composables/usePageTransition.js';
import { LIFE_CMS_BASE } from '../data/lifeApi.js';
import { useGithubActivity } from '../composables/useGithubActivity.js';
import { liveBranches,trafficBranches,insightBranches,dailyMusicBranch } from '../data/matrixSignals.js';
import { balancedMatrixSlots,distributeMatrixColors } from '../data/matrixLayout.js';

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
const dataRows=computed(()=>props.rows.slice(-30));
const maxima=computed(()=>metrics.map(m=>Math.max(1,...dataRows.value.map(r=>numeric(m.read(r.payload))||0))));
const latticeNodes=computed(()=>dataRows.value.flatMap((row,dayIndex)=>metrics.map((metric,layer)=>{
  const value=numeric(metric.read(row.payload));
  return {index:dayIndex*metrics.length+layer,dayIndex,layer,day:row.day,metric,value,
    norm:value==null?0:Math.min(1,value/maxima.value[layer]),missing:row.missing||value==null,emptySlot:!!row.emptySlot,
    hasRecord:!!row.payload};
})));
const liveSignal=ref(null),trafficSignal=ref(null),hubLabels=ref([]),branchTrail=ref([]),branchTitle=ref(''),branchValue=ref(null),branchUnit=ref('');
const {data:githubData,load:loadGithub}=useGithubActivity();
const hubs=computed(()=>[
  {index:216,day:'LIVE',metric:{key:'live',label:'LIVE SIGNALS',color:'#b6c2c8',unit:''},value:liveSignal.value?'SNAPSHOT':'NO LIVE SNAPSHOT',x:-6.05,y:.69,z:.69,hub:true,hasRecord:false},
  {index:217,day:'SITE',metric:{key:'traffic',label:'VISITORS',color:'#c9c0ac',unit:trafficSignal.value?.onlineNow!=null?'online':''},value:trafficSignal.value?.onlineNow??'NO TRAFFIC SNAPSHOT',x:6.05,y:.69,z:.69,hub:true,hasRecord:false},
  {index:218,day:"LIFE",metric:{key:"insights",label:"MAIN NODE",color:"#b8b8b8",unit:"days"},value:recorded.value,x:0,y:0,z:0,hub:true,main:true,hasRecord:false}
]);
const availableLattice=computed(()=>{
  const actual=latticeNodes.value.filter(n=>n.hasRecord&&!n.emptySlot&&(n.value!=null||childrenFor(n).some(c=>c.targetIndex==null&&c.value!=null)));
  const slots=balancedMatrixSlots(actual.length,6,3.45,true);
  const byId=distributeMatrixColors(actual,slots);
  return actual.map(node=>({...node,...byId.get(node.index)}));
});
// Three real system entry points always remain present. Unavailable telemetry is an explicit status, never an invented record.
const availableHubs=hubs;
const activeNodes=computed(()=>[...availableLattice.value,...availableHubs.value]);
const nodeByIndex=computed(()=>new Map(activeNodes.value.map(n=>[n.index,n])));
const nodeAt=index=>nodeByIndex.value.get(index);
const latticeCount=computed(()=>availableLattice.value.length);
const canExpandSphere=computed(()=>activeNodes.value.some(n=>childrenFor(n).length>0));
let hubGroup=null,hubMeshes=[],mainLinks=null,mainRepresentatives=[],signalTimers=[],signalController=null;
let recordFrom=null,recordProgress=1,boardAnchorKey="",boardAnchor=null;
const board=ref({x:0,y:0,left:0,top:0,endX:0,endY:0,angle:0,tilt:0,visible:false,scale:1,opacity:1});
let introCancelled=false;
const uiVisible=ref(false);
const INTRO={skeleton:.85,overlap:2.95,unfold:5.1,complete:6.55};
function introPhase(){return reduced||introCancelled||elapsed>=INTRO.complete?"complete":elapsed<INTRO.skeleton?"skeleton":elapsed<INTRO.overlap?"overlap":elapsed<INTRO.unfold?"unfold":"satellites";}
const branchParent=ref(-1),childItems=ref([]),labelPositions=ref([]),hoveredChild=ref(-1),selectedChild=ref(-1);
const sphereMode=ref(false),sphereSelected=ref(null),sphereCount=ref(0);
const sphereUniform={value:0};
let sphereProgress=0,sphereNodes=[],sphereCloud=null,sphereLines=null,sphereDuration=5.4;
const active=computed(()=>nodeAt(branchParent.value>=0?branchParent.value:selected.value)||null);
const chosenChild=computed(()=>sphereMode.value?sphereSelected.value?.child||null:childItems.value[selectedChild.value]||null);
const displayValue=computed(()=>chosenChild.value?chosenChild.value.value:branchTitle.value?branchValue.value:active.value?.value);
const displayUnit=computed(()=>chosenChild.value?chosenChild.value.unit:branchTitle.value?branchUnit.value:active.value?.metric.unit);
const displayLabel=computed(()=>chosenChild.value?.label||branchTitle.value||active.value?.metric.label);
const boardStyle=computed(()=>({left:board.value.left+"px",top:board.value.top+"px", "--board-yaw":board.value.angle+"deg","--board-pitch":board.value.tilt+"deg","--metric-color":active.value?.metric.color||"#999","--board-scale":board.value.scale||1,opacity:board.value.visible?board.value.opacity:0,visibility:board.value.visible?"visible":"hidden"}));
const valueIdentity=computed(()=>[active.value?.index,branchTitle.value,selectedChild.value,sphereSelected.value?.id].join(":"));
const displayNote=computed(()=>chosenChild.value?.note||"");
const valueSize=computed(()=>typeof displayValue.value==="number"?"is-number":String(displayValue.value??"").length>24?"is-long":"is-status");
const displayFormatted=computed(()=>typeof displayValue.value==="number"?fmt(displayValue.value,displayUnit.value):displayValue.value??"—");
const recorded=computed(()=>dataRows.value.filter(r=>!r.missing).length);
const signalCount=computed(()=>activeNodes.value.filter(n=>!n.missing).length);
const reduced=typeof window!=='undefined'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const debug=typeof window!=='undefined'&&new URLSearchParams(window.location.search).has('debug');

let renderer,scene,camera,root,points,lines,selectionLine,resizeObserver,themeObserver;
let frame=0,running=false,lastTime=0,elapsed=0,particleCount=0;
const ISO_TILT=Math.atan(1/Math.sqrt(2)),MIN_ZOOM=.48,MAX_ZOOM=18;
let yaw=Math.PI/4,tilt=ISO_TILT,yawTarget=Math.PI/4,tiltTarget=ISO_TILT,zoom=1,zoomTarget=1,velYaw=0,velTilt=0;
let downId=-1,lastX=0,lastY=0,lastPointerTime=0,dragDistance=0,moved=false;
const touchPointers=new Map();let pinchDistance=0;
let width=1,height=1,pointerIn=false,brush=0,initialized=false;
const pointer=new THREE.Vector2(10,10),brushPointer=new THREE.Vector2(10,10),world=new THREE.Vector3(),projected=new THREE.Vector3();
const ink=new THREE.Color(),background=new THREE.Color();
let branchGroup=null,branchNodes=[],branchLine=null,branchPulse=null,branchProgress=0,zoomBeforeBranch=1;
const focusGoal=new THREE.Vector3(),focusPosition=new THREE.Vector3(),branchOrigin=new THREE.Vector3();
const windVector=new THREE.Vector2(),windImpulse=new THREE.Vector2();
const uniforms={wind:{value:windVector},ink:{value:ink},progress:{value:0},pixelRatio:{value:1},detailZoom:{value:1},pointer:{value:brushPointer},brush:{value:0},aspect:{value:1},selectedNode:{value:-1},focusStrength:{value:0},time:{value:0}};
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
 uniform float detailZoom;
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
   float t=smoothstep(delay,delay+.32,progress);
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
   gl_PointSize=max(.65,sizePx*pixelRatio*clamp(sqrt(detailZoom),1.,2.8)*(1.+accent*.25)*mix(.60,1.,t));
   particleColor=abs(nodeId+2.)<.01?ink:nodeColor; opacity=alpha*depth*(1.+accent*.25)*smoothstep(0.,.66,t)*mix(1.,mix(.48,1.,accent),focusStrength);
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
  const nodes=availableLattice.value;
  const innerRadius=nodes.length?Math.min(...nodes.map(n=>Math.hypot(n.x,n.y,n.z))):0;
  const pos=[],start=[],sizes=[],alphas=[],indices=[],delays=[],colors=[],edgePositions=[];
  const add=(x,y,z,size,alpha,index,rnd,color,origin=null)=>{
    pos.push(x,y,z);
    start.push(origin?origin.x:x,origin?origin.y:y,origin?origin.z:z);
    const cx=origin?origin.x:x,cy=origin?origin.y:y,cz=origin?origin.z:z;
    const radial=clamp((Math.hypot(cx,cy,cz)-innerRadius)/Math.max(.01,3.45*Math.sqrt(3)-innerRadius),0,1);
    const local=origin?Math.min(.075,Math.hypot(x-cx,y-cy,z-cz)*.34):0;
    sizes.push(size);alphas.push(alpha);indices.push(index);delays.push(.04+radial*.72+local+rnd()*.035);colors.push(color.r,color.g,color.b);
  };
  // One centrosymmetric cloud per real interactive observation.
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
    if(!a||!b)return;
    const rnd=randomFrom(seed(a.day+':'+a.metric.key+':'+b.index));
    edgePositions.push(a.x,a.y,a.z,b.x,b.y,b.z);
    for(let k=0;k<23;k++){
      const t=(k+1)/24;
      add(mix(a.x,b.x,t),mix(a.y,b.y,t),mix(a.z,b.z,t),.9,.22,-2,rnd,ink);
    }
  }
  // Structural grid lines follow the actual occupied positions on each
  // exterior plane, rather than assuming that date indices are adjacent.
  for(const axis of ['gx','gy','gz']){
    const others=['gx','gy','gz'].filter(k=>k!==axis),groups=new Map();
    for(const n of nodes){
      if(!others.some(k=>n[k]===0||n[k]===5))continue;
      const key=others.map(k=>n[k]).join(':');
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(n);
    }
    for(const members of groups.values()){
      members.sort((a,b)=>a[axis]-b[axis]);
      for(let i=1;i<members.length;i++)connect(members[i-1],members[i]);
    }
  }
  // The wire perimeter communicates the unchanged matrix volume even where
  // observations are absent. It is geometry only, never an interactive node.
  const bound=3.45;
  for(let axis=0;axis<3;axis++)for(const a of [-bound,bound])for(const b of [-bound,bound]){
    const start=[a,b,-bound],end=[a,b,bound];
    if(axis===0){start.push(start.shift());end.push(end.shift());}
    if(axis===1){start.unshift(start.pop());end.unshift(end.pop());}
    edgePositions.push(...start,...end);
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
  if(!nodeAt(selected.value)){
    selected.value=218;
  }
  if(hubGroup)buildMainLinks();
  if(sphereMode.value||sphereProgress>0)buildSphere();
  if(debug&&stage.value){stage.value.dataset.particles=String(particleCount);stage.value.dataset.grid="6x6x6";stage.value.dataset.nodes=String(nodes.length);stage.value.dataset.availableNodes=String(activeNodes.value.length);
    const faces=['gx','gy','gz'].flatMap(k=>[0,5].map(v=>nodes.filter(n=>n[k]===v).length));
    stage.value.dataset.faces=faces.join(',');}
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
  const prune=list=>list.flatMap(item=>{
    const children=prune(item.children||[]);
    const missing=item.value==null||item.value===''||item.value==='UNAVAILABLE'||item.value==='NO DATA YET';
    return missing&&!children.length?[]:[{...item,children}];
  });
  return prune(rawChildrenFor(n));
}
function mainBranches(){
  const dimensions=metrics.flatMap(metric=>{
    const records=latticeNodes.value.filter(n=>n.metric.key===metric.key&&n.hasRecord&&n.value!=null);
    if(!records.length)return [];
    const latest=records.at(-1),total=records.reduce((sum,n)=>sum+n.value,0);
    const average=metric.key==='sleep';
    return [{label:metric.label,value:latest.value,unit:metric.unit,children:[
      {label:'LATEST DATE',value:latest.day,unit:''},
      {label:'LATEST OBSERVATION',value:latest.value,unit:metric.unit,targetIndex:latest.index},
      {label:average?'EST. AVERAGE':'PERIOD TOTAL',value:average?total/records.length:total,unit:metric.unit},
      {label:'RECORDED DAYS',value:records.length,unit:'days'}
    ]}];
  });
  const insights=insightBranches(dataRows.value,props.patterns,githubData.value);
  return [...dimensions,
    {label:'LIVE SIGNALS',value:liveSignal.value?'SNAPSHOT':'NO LIVE SNAPSHOT',targetIndex:216,unit:''},
    {label:'SITE TRAFFIC',value:trafficSignal.value?.onlineNow??'NO TRAFFIC SNAPSHOT',targetIndex:217,unit:trafficSignal.value?.onlineNow!=null?'online':''},
    {label:'INSIGHTS',value:recorded.value,unit:'days',children:insights},
  ];
}
function rawChildrenFor(n){
  if(n.metric.key==='live')return liveSignal.value?liveBranches(liveSignal.value,dataRows.value):[{label:'LIVE STATUS',value:'NO LIVE SNAPSHOT',unit:'',note:'Waiting for the next device telemetry sample.'},...liveBranches(null,dataRows.value)];
  if(n.metric.key==='traffic')return trafficSignal.value?trafficBranches(trafficSignal.value):[{label:'ANALYTICS STATUS',value:'NO TRAFFIC SNAPSHOT',unit:'',note:'Visitor statistics are currently unavailable; the connection is checked periodically.'}];
  if(n.metric.key==='insights')return mainBranches();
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
function cloudFor(seedValue,colorHex,useInk=false){
  const rnd=randomFrom(seed(seedValue)),pos=[],size=[],alpha=[],ids=[],delays=[],colors=[],color=new THREE.Color(colorHex);
  for(let i=0;i<185;i++){
    const z=rnd()*2-1,a=rnd()*Math.PI*2,rr=Math.sqrt(1-z*z),r=.19*Math.pow(rnd(),.7);
    pos.push(r*rr*Math.cos(a),r*z,r*rr*Math.sin(a));size.push(1.2+2*rnd());alpha.push(.65+.3*rnd());ids.push(useInk?-2:-3);delays.push(0);colors.push(color.r,color.g,color.b);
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
// Equal-area spherical sectors are assigned by subtree weight rather than
// drawing unrelated random rays. Each subtree owns a stable region of the
// globe; deeper generations occupy the outer shell, and every link has a
// real parent. The whole tree is painted in two batched GPU draw calls.
function sphereDirection(region){
  const u=(region.u0+region.u1)/2,v=(region.v0+region.v1)/2;
  const y=1-2*v,a=u*Math.PI*2,r=Math.sqrt(Math.max(0,1-y*y));
  return new THREE.Vector3(Math.cos(a)*r,y,Math.sin(a)*r);
}
function divideSectors(items,region,place){
  if(!items.length)return;
  if(items.length===1){place(items[0],region);return;}
  const total=items.reduce((n,x)=>n+x.weight,0);
  let k=1,sum=items[0].weight;
  while(k<items.length-1&&Math.abs(total/2-(sum+items[k].weight))<Math.abs(total/2-sum)){sum+=items[k++].weight;}
  const ratio=sum/total;
  const horizontal=(region.u1-region.u0)*2>region.v1-region.v0;
  if(horizontal){
    const mid=mix(region.u0,region.u1,ratio);
    divideSectors(items.slice(0,k),{...region,u1:mid},place);divideSectors(items.slice(k),{...region,u0:mid},place);
  }else{
    const mid=mix(region.v0,region.v1,ratio);
    divideSectors(items.slice(0,k),{...region,v1:mid},place);divideSectors(items.slice(k),{...region,v0:mid},place);
  }
}
function globeTree(){
  let maxDepth=1;
  function branch(child,rootNode,path,depth){
    maxDepth=Math.max(maxDepth,depth);
    const children=(child.children||[]).map((c,i)=>branch(c,rootNode,path+'.'+i,depth+1));
    return {id:path,child,rootNode,depth,children,weight:1+children.reduce((n,c)=>n+c.weight,0)};
  }
  const trees=activeNodes.value.map(node=>{
    const children=(node.hasRecord||node.hub?childrenFor(node):[]).map((c,i)=>branch(c,node,node.index+'.'+i,1));
    return {id:String(node.index),rootNode:node,depth:0,children,weight:1+children.reduce((n,c)=>n+c.weight,0)};
  });
  const out=[];
  function place(node,sector,parent=null){
    // Cube roots never move. All branches emerge onto concentric exterior shells.
    const radius=node.children.length?6.26+.25*node.depth/maxDepth:6.62;
    node.target=node.depth===0?new THREE.Vector3(node.rootNode.x,node.rootNode.y,node.rootNode.z):sphereDirection(sector).multiplyScalar(radius);
    node.parent=parent;
    if(node.depth>0)out.push(node);
    divideSectors(node.children,sector,(child,area)=>place(child,area,node));
  }
  divideSectors(trees,{u0:0,u1:1,v0:0,v1:1},place);
  return {nodes:out,maxDepth};
}
const sphereVertex=`
attribute vec3 destination;
attribute vec3 tint;
attribute float phase;
attribute float span;
attribute float sizePx;
attribute float opacityPx;
uniform float sphereMix,pixelRatio,detailZoom;
varying vec3 colorOut;
varying float alphaOut;
void main(){
 float t=smoothstep(phase,phase+span,sphereMix);
 vec3 p=mix(position,destination,t);
 vec4 view=modelViewMatrix*vec4(p,1.);
 gl_Position=projectionMatrix*view;
 float surge=sin(t*3.14159265);
 gl_PointSize=max(.65,sizePx*pixelRatio*clamp(sqrt(detailZoom),1.,3.8)*(1.+.30*surge)*mix(.42,1.,t));
 colorOut=tint;
 alphaOut=min(1.,opacityPx*smoothstep(0.,.48,t)*(1.+.25*surge)*clamp(1.1+view.z*.018,.62,1.));
}
`;
const sphereFragment=`
varying vec3 colorOut;varying float alphaOut;
void main(){
 float d=length(gl_PointCoord-.5)*2.;float a=(1.-smoothstep(.24,1.,d))*alphaOut;
 if(a<.025)discard;gl_FragColor=vec4(colorOut,a);
 #include <colorspace_fragment>
}
`;
const sphereLineFragment=`
varying vec3 colorOut;varying float alphaOut;
void main(){
 gl_FragColor=vec4(colorOut,alphaOut);
 #include <colorspace_fragment>
}
`;
function sphereGeometry(records){
  const g=new THREE.BufferGeometry(),from=[],to=[],colors=[],phase=[],span=[],sizes=[],alpha=[];
  for(const r of records){from.push(...r.from);to.push(...r.to);colors.push(...r.color);phase.push(r.phase);span.push(r.span);sizes.push(r.size);alpha.push(r.alpha);}
  for(const [key,arr,n] of [['position',from,3],['destination',to,3],['tint',colors,3],['phase',phase,1],['span',span,1],['sizePx',sizes,1],['opacityPx',alpha,1]])g.setAttribute(key,new THREE.Float32BufferAttribute(arr,n));
  return g;
}
function removeSphere(){
  freeObject(sphereCloud);freeObject(sphereLines);sphereCloud=sphereLines=null;sphereNodes=[];sphereCount.value=0;sphereSelected.value=null;
}
function buildSphere(){
  removeSphere();
  const {nodes,maxDepth}=globeTree();sphereNodes=nodes;sphereCount.value=activeNodes.value.length+nodes.length;
  const dots=[],edges=[],stepSize=.92/Math.max(1,maxDepth);
  sphereDuration=Math.min(6.6,Math.max(3.2,2.15+.6*maxDepth));
  const pathSpan=stepSize*.60,cloudSpan=stepSize*.30;
  for(const node of nodes){
    const color=new THREE.Color(node.rootNode.metric.color).toArray(),phase=(node.depth-1)*stepSize;
    const rnd=randomFrom(seed('sphere:'+node.id));
    const source=node.parent.target.toArray(),anchor=node.target.toArray();
    // Only a tiny leading seed travels along the growing connection.
    // The actual child cloud forms in place once the seed has arrived.
    dots.push({from:source,to:anchor,color,phase,span:pathSpan,size:2.8,alpha:.90});
    for(let i=0;i<9;i++){
      const z=rnd()*2-1,a=rnd()*Math.PI*2,r=Math.sqrt(1-z*z)*.072;
      const target=node.target.clone().add(new THREE.Vector3(r*Math.cos(a),z*.072,r*Math.sin(a)));
      dots.push({from:anchor,to:target.toArray(),color,phase:phase+pathSpan+rnd()*stepSize*.06,span:cloudSpan,size:i===0?3.2:1.25+rnd()*.65,alpha:i===0?.94:.65});
    }
    const edge={from:source,color,phase,span:pathSpan,size:1,alpha:node.depth===1?.045:.15};
    edges.push({...edge,to:source},{...edge,to:anchor});
  }
  // Join nearby *actual* descendants to form a regular spherical net,
  // with sparse low-opacity connections. No decorative placeholder nodes.
  const cellSize=.65,bins=new Map(),connected=new Set();
  const cell=v=>[Math.floor(v.x/cellSize),Math.floor(v.y/cellSize),Math.floor(v.z/cellSize)];
  for(const n of nodes){const key=cell(n.target).join(',');if(!bins.has(key))bins.set(key,[]);bins.get(key).push(n);}
  for(const n of nodes){
    const [x,y,z]=cell(n.target),near=[];
    for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++){
      for(const other of bins.get([x+dx,y+dy,z+dz].join(','))||[]){
        if(other===n)continue;const d=n.target.distanceToSquared(other.target);if(d<1.45*1.45)near.push({other,d});
      }
    }
    near.sort((a,b)=>a.d-b.d);
    for(const {other} of near.slice(0,2)){
      const key=[n.id,other.id].sort().join('|');if(connected.has(key))continue;connected.add(key);
      const phase=Math.max(n.depth,other.depth)*stepSize;
      const source=n.target.toArray(),color=new THREE.Color(n.rootNode.metric.color).lerp(new THREE.Color(other.rootNode.metric.color),.5).toArray();
      // Surface links grow only after both endpoint clouds exist.
      const edge={from:source,color,phase,span:Math.min(.13,1-phase),size:1,alpha:.29};
      edges.push({...edge,to:source},{...edge,to:other.target.toArray()});
    }
  }
  const material=(fragment)=>new THREE.ShaderMaterial({vertexShader:sphereVertex,fragmentShader:fragment,transparent:true,depthWrite:false,toneMapped:false,uniforms:{sphereMix:sphereUniform,pixelRatio:uniforms.pixelRatio,detailZoom:uniforms.detailZoom}});
  sphereCloud=new THREE.Points(sphereGeometry(dots),material(sphereFragment));sphereCloud.frustumCulled=false;root.add(sphereCloud);
  sphereLines=new THREE.LineSegments(sphereGeometry(edges),material(sphereLineFragment));sphereLines.frustumCulled=false;root.add(sphereLines);
}
function sphereBlend(){const t=clamp(sphereProgress/.38,0,1);return t*t*(3-2*t);}
function rootPosition(node,out=new THREE.Vector3()){return out.set(node.x,node.y,node.z);}
function toggleSphere(){
  if(!initialized||props.recordDay||(!sphereMode.value&&!canExpandSphere.value))return;
  introCancelled=true;
  if(sphereMode.value){
    sphereMode.value=false;sphereSelected.value=null;boardAnchorKey="";return;
  }
  if(sphereProgress>0&&sphereCloud){sphereMode.value=true;return;}
  // Preserve the user's exact viewing angle, focus and zoom; only the
  // data structure grows outward. No camera choreography.
  const focus=focusGoal.clone(),targetZoom=zoomTarget;
  clearBranch();focusGoal.copy(focus);zoomTarget=targetZoom;
  sphereMode.value=true;sphereSelected.value=null;hovered.value=-1;buildSphere();
  if(hubs.value.some(n=>n.metric.key==='insights'))loadGithub();
}
function updateSphere(dt){
  const goal=sphereMode.value?1:0;
  if(goal===1&&!reduced&&sphereProgress===0&&sphereNodes.some(n=>n.rootNode.hub&&nodeAt(n.rootNode.index)&&(hubMeshes.find(h=>h.index===n.rootNode.index)?.growth??1)<.98))return;
  if(sphereProgress!==goal)sphereProgress=reduced?goal:clamp(sphereProgress+(goal?1:-1)*dt/sphereDuration,0,1);
  sphereUniform.value=sphereProgress;
  if(!sphereMode.value&&sphereProgress===0&&sphereCloud)removeSphere();
}
function globalHit(x,y){
  if(!sphereMode.value||sphereProgress<.98||!host.value)return null;
  const r=host.value.getBoundingClientRect(),nx=(x-r.left)/width*2-1,ny=1-(y-r.top)/height*2;
  let winner=null,best=Infinity;
  for(const node of sphereNodes){
    projected.copy(node.target).project(camera);
    if(projected.z< -1||projected.z>1)continue;
    const d=Math.hypot((projected.x-nx)*width/2,(projected.y-ny)*height/2),score=d+projected.z*4;
    if(d<16&&score<best){winner=node;best=score;}
  }
  return winner;
}
function selectSphereNode(node){
  sphereSelected.value=node;selected.value=node.rootNode.index;boardAnchorKey="";hovered.value=-1;
}
function resetSphere(){
  sphereMode.value=false;sphereProgress=0;sphereUniform.value=0;removeSphere();zoomTarget=1;focusGoal.set(0,0,0);focusPosition.set(0,0,0);
}
function clearBranch(restore=true){
  if(branchGroup){
    root?.remove(branchGroup);
    branchGroup.traverse(obj=>{obj.geometry?.dispose();obj.material?.dispose();});
  }
  branchGroup=null;branchNodes=[];branchLine=null;branchPulse=null;branchProgress=0;
  boardAnchorKey="";branchParent.value=-1;childItems.value=[];labelPositions.value=[];hoveredChild.value=-1;selectedChild.value=-1;
  if(restore){zoomTarget=zoomBeforeBranch;branchTrail.value=[];branchTitle.value="";}
  focusGoal.set(0,0,0);
}
function expandBranch(index,nested=null){introCancelled=true;
  if(sphereMode.value){const node=nodeAt(index);if(node&&sphereProgress>.95){selected.value=index;sphereSelected.value={id:String(index),rootNode:node,target:rootPosition(node),child:{label:node.metric.label,value:node.value,unit:node.metric.unit}};boardAnchorKey='';}return;}
  if(sphereProgress>0)return;
  const node=nodeAt(index);if(!node||(!node.hasRecord&&!node.hub))return;
  if(!nested&&branchParent.value===index){clearBranch();return;}
  if(node.metric.key==="insights"&&!nested)loadGithub();
  const list=nested?.list||childrenFor(node);
  if(!list.length){selected.value=index;hovered.value=-1;emit('open-day',node.day);return;}
  const oldZoom=branchParent.value>=0?zoomBeforeBranch:zoomTarget;clearBranch(false);selected.value=index;hovered.value=-1;
  if(!nested){branchTrail.value=[];branchTitle.value="";}else {branchTitle.value=nested.title;branchValue.value=nested.value;branchUnit.value=nested.unit||"";}
  branchParent.value=index;childItems.value=list;zoomBeforeBranch=oldZoom;
  zoomTarget=.94;branchProgress=0;
  const origin=nested?.origin?.clone()||new THREE.Vector3(node.x,node.y,node.z);
  branchOrigin.copy(origin);focusGoal.set(0,0,0);
  const front=origin.clone().normalize();
  if(front.lengthSq()<.01)front.set(0,0,1);
  const right=new THREE.Vector3().crossVectors(Math.abs(front.y)>.94?new THREE.Vector3(1,0,0):new THREE.Vector3(0,1,0),front).normalize();
  const up=new THREE.Vector3().crossVectors(front,right).normalize();
  branchGroup=new THREE.Group();root.add(branchGroup);
  if(branchTrail.value.length){
    const path=[];
    for(const ancestor of branchTrail.value){
      if(!ancestor.childOrigin)continue;
      path.push(ancestor.origin,ancestor.childOrigin);
      const parentCloud=cloudFor(node.metric.key+ancestor.title+'ancestor',node.metric.color);
      parentCloud.position.copy(ancestor.origin);parentCloud.scale.setScalar(.68);branchGroup.add(parentCloud);
    }
    if(path.length)branchGroup.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(path),new THREE.LineBasicMaterial({color:node.metric.color,transparent:true,opacity:.33,depthWrite:false})));
    const parentCloud=cloudFor(node.metric.key+branchTitle.value+'parent',node.metric.color);
    parentCloud.position.copy(origin);branchGroup.add(parentCloud);
  }
  // Real 3D branches arranged around the parent. Their lines remain attached while the cube turns.
  list.forEach((child,i)=>{
    // Place real children on an organized exterior cap, stable in world space.
    const angle=-Math.PI/2+i*Math.PI*2/Math.max(1,list.length);
    const spread=list.length===1?0:(nested?.origin?.length()>6?.24:.40)+(i%2)*.07;
    const ring=Math.sin(spread),z=Math.cos(spread),radius=child.children?.length?6.32:6.62;
    let endpoint;
    if(node.main&&!nested){
      const v=1-2*(i+.5)/list.length,a=i*Math.PI*(3-Math.sqrt(5)),r=Math.sqrt(1-v*v);
      endpoint=new THREE.Vector3(Math.cos(a)*r,v,Math.sin(a)*r).multiplyScalar(radius);
    }else endpoint=front.clone().multiplyScalar(z*radius).addScaledVector(right,Math.cos(angle)*ring*radius).addScaledVector(up,Math.sin(angle)*ring*radius);
    const cloud=cloudFor(node.day+node.metric.key+child.label,node.metric.color);
    cloud.position.copy(endpoint);cloud.scale.setScalar(.001);cloud.visible=false;branchGroup.add(cloud);
    const sx=Math.cos(angle)*ring,sy=Math.sin(angle)*ring;
    const side=Math.abs(sx)>Math.abs(sy)*.85?(sx<0?"left":"right"):(sy>0?"top":"bottom");
    branchNodes.push({child,endpoint,cloud,position:endpoint.clone(),index:i,side,growth:0});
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
  branchProgress=reduced?1:Math.min(1,branchProgress+dt/1.65);
  const labels=[],linesAttr=branchLine.geometry.attributes.position,pulses=branchPulse.geometry.attributes.position;
  const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
  branchPulse.visible=branchProgress>.04;
  for(const e of branchNodes){
    const delay=e.index/Math.max(1,branchNodes.length-1)*.13;
    const local=clamp((branchProgress-delay)/(1-delay),0,1);
    const lineGrowth=smooth(local/.62),cloudGrowth=smooth((local-.62)/.38);
    e.growth=cloudGrowth;
    e.cloud.visible=cloudGrowth>0;
    e.cloud.scale.setScalar(Math.max(.001,cloudGrowth*(hoveredChild.value===e.index||selectedChild.value===e.index?1.28:1)));
    const control=branchOrigin.clone().lerp(e.endpoint,.48).add(new THREE.Vector3(0,.24,0));
    const path=new THREE.QuadraticBezierCurve3(branchOrigin,control,e.endpoint);
    for(let k=0;k<16;k++){
      const a=path.getPoint(lineGrowth*k/16),b=path.getPoint(lineGrowth*(k+1)/16),j=(e.index*16+k)*2;
      linesAttr.setXYZ(j,a.x,a.y,a.z);linesAttr.setXYZ(j+1,b.x,b.y,b.z);
    }
    for(let k=0;k<3;k++){
      const progress=local<.62?lineGrowth*Math.max(0,1-k*.14):lineGrowth*((time*.31+k/3+e.index*.12)%1);
      const p=path.getPoint(progress);pulses.setXYZ(e.index*3+k,p.x,p.y,p.z);
    }
    const proj=e.position.clone().project(camera);
    const center=branchOrigin.clone().project(camera),dx=(proj.x-center.x)*width,dy=(proj.y-center.y)*height;
    // Keep the original four-way orientation with a small dead band.
    // Near a boundary, keep the prior side until the camera crosses it
    // decisively instead of oscillating between adjacent directions.
    const horizontal=e.side==='left'||e.side==='right';
    const ax=Math.abs(dx),ay=Math.abs(dy),threshold=10;
    if(horizontal){
      if(ay>ax*1.12+threshold)e.side=dy>0?'top':'bottom';
      else if(ax>threshold)e.side=dx<0?'left':'right';
    }else{
      if(ax>ay*.98+threshold)e.side=dx<0?'left':'right';
      else if(ay>threshold)e.side=dy>0?'top':'bottom';
    }
    labels.push({index:e.index,left:(proj.x+1)*50,top:(1-proj.y)*50,side:e.side,visible:proj.z<1&&proj.z>-1&&cloudGrowth>.55});
  }
  linesAttr.needsUpdate=true;pulses.needsUpdate=true;labelPositions.value=labels;
}
function hitChild(x,y){
  if(!branchGroup||branchProgress<.35||!host.value)return-1;
  const r=host.value.getBoundingClientRect(),nx=(x-r.left)/width*2-1,ny=1-(y-r.top)/height*2;
  let best=-1,dist=30;
  for(const e of branchNodes){
    if(e.growth<.55)continue;
    const p=e.position.clone().project(camera),d=Math.hypot((p.x-nx)*width/2,(p.y-ny)*height/2);
    if(d<dist&&p.z<1){dist=d;best=e.index;}
  }
  return best;
}
function activateChild(i){
  const child=childItems.value[i];if(!child)return;
  if(child.targetIndex!=null){expandBranch(child.targetIndex);return;}
  if(child.children?.length){branchTrail.value.push({list:childItems.value,origin:branchOrigin.clone(),childOrigin:branchNodes[i].position.clone(),title:branchTitle.value,value:branchValue.value,unit:branchUnit.value});expandBranch(branchParent.value,{list:child.children,origin:branchNodes[i].position,title:child.label,value:child.value,unit:child.unit});return;}
  selectedChild.value=i;
}
function backBranch(){
  const previous=branchTrail.value.pop();
  if(previous){expandBranch(branchParent.value,previous);return;}
  clearBranch();
}
function onEscape(event){
  if(props.recordDay)return;
  if(event.key==='Escape'&&!document.documentElement.classList.contains('nav-curtain-open')&&!document.querySelector('.nav-curtain.is-open')&&!document.body.classList.contains('no-scroll')){if(sphereMode.value){event.preventDefault();toggleSphere();}else if(branchGroup)backBranch();}
}
function hitAt(clientX,clientY){
  if(!host.value||!camera)return -1;
  const rect=host.value.getBoundingClientRect(),nx=(clientX-rect.left)/width*2-1,ny=1-(clientY-rect.top)/height*2;
  let best=-1,score=Infinity;
  for(const node of activeNodes.value){
    if(node.emptySlot||(node.hub&&(!uiVisible.value||(hubMeshes.find(h=>h.index===node.index)?.growth??0)<.55)))continue;
    rootPosition(node,projected).project(camera);
    if(projected.z>1||projected.z< -1)continue;
    const distance=Math.hypot((projected.x-nx)*width/2,(projected.y-ny)*height/2);
    const candidate=distance+projected.z*4-(node.main&&distance<22?12:0);
    if(distance<25&&candidate<score){score=candidate;best=node.index;}
  }
  return best;
}
function updatePointer(event){
  if(event.pointerType==='touch'&&touchPointers.has(event.pointerId)){
    touchPointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(touchPointers.size>=2&&pinchDistance>0){
      const [a,b]=[...touchPointers.values()],distance=Math.hypot(a.x-b.x,a.y-b.y);
      if(distance>0)zoomAt((a.x+b.x)/2,(a.y+b.y)/2,clamp(distance/pinchDistance,.75,1.33));
      pinchDistance=distance;moved=true;return;
    }
  }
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

  if(event.pointerType==='touch'){
    touchPointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(touchPointers.size>=2){
      const [a,b]=[...touchPointers.values()];pinchDistance=Math.hypot(a.x-b.x,a.y-b.y);
      event.currentTarget.setPointerCapture?.(event.pointerId);moved=true;velYaw=velTilt=0;return;
    }
  }
  introCancelled=true;dragging.value=true;downId=event.pointerId;lastX=event.clientX;lastY=event.clientY;lastPointerTime=event.timeStamp;dragDistance=0;moved=false;velYaw=velTilt=0;
  hovered.value=-1;hoveredChild.value=-1;event.currentTarget.setPointerCapture?.(event.pointerId);
}
function up(event){
  if(event.pointerType==='touch'){
    const pinching=pinchDistance>0;touchPointers.delete(event.pointerId);
    if(pinching){
      pinchDistance=0;dragging.value=false;downId=-1;moved=true;velYaw=velTilt=0;
      if(event.currentTarget.hasPointerCapture?.(event.pointerId))event.currentTarget.releasePointerCapture?.(event.pointerId);
      return;
    }
  }
  if(!dragging.value||event.pointerId!==downId)return;
  dragging.value=false;
  if(event.timeStamp-lastPointerTime>100||event.type==='pointercancel')velYaw=velTilt=0;
  event.currentTarget.releasePointerCapture?.(event.pointerId);downId=-1;
  if(!moved&&event.type!=='pointercancel'){
    const g=globalHit(event.clientX,event.clientY);if(g){selectSphereNode(g);return;}
    const c=hitChild(event.clientX,event.clientY);if(c>=0){activateChild(c);return;}
    const i=hitAt(event.clientX,event.clientY);
    if(i>=0){expandBranch(i);if(props.recordDay)openRecord(nodeAt(i));}else if(branchGroup&&!props.recordDay)clearBranch();
  }
}
function leave(){if(!dragging.value){pointerIn=false;hovered.value=-1;hoveredChild.value=-1;}}
function zoomAt(clientX,clientY,factor){
  if(!camera||!host.value)return;
  const old=zoomTarget,next=clamp(old*factor,MIN_ZOOM,MAX_ZOOM);
  if(Math.abs(next-old)<1e-6)return;
  const rect=host.value.getBoundingClientRect(),nx=(clientX-rect.left)/Math.max(1,width)*2-1,ny=1-(clientY-rect.top)/Math.max(1,height)*2;
  const right=new THREE.Vector3(1,0,0).applyQuaternion(camera.quaternion),up=new THREE.Vector3(0,1,0).applyQuaternion(camera.quaternion);
  const shift=1/old-1/next;
  focusGoal.addScaledVector(right,nx*(camera.right-camera.left)*.5*shift);
  focusGoal.addScaledVector(up,ny*(camera.top-camera.bottom)*.5*shift);
  // At overview scale the whole object is centered again; at close range the
  // pointer's world position stays under the cursor rather than vanishing.
  if(next<=1&&next<old)focusGoal.set(0,0,0);
  else if(focusGoal.length()>8)focusGoal.setLength(8);
  zoomTarget=next;
}
function wheel(event){introCancelled=true;zoomAt(event.clientX,event.clientY,Math.exp(-event.deltaY*.0016));}
function key(event){introCancelled=true;
  const nodes=availableLattice.value;if(!nodes.length)return;
  const move={ArrowLeft:-metrics.length,ArrowRight:metrics.length,ArrowUp:-1,ArrowDown:1};
  if(event.key in move){
    event.preventDefault();const step=move[event.key],goal=selected.value+step;
    const options=nodes.filter(n=>step>0?n.index>selected.value:n.index<selected.value);
    selected.value=options.sort((a,b)=>Math.abs(a.index-goal)-Math.abs(b.index-goal))[0]?.index??selected.value;hovered.value=-1;
  }
  else if(event.key==='Enter'&&(active.value?.hasRecord||active.value?.hub)){event.preventDefault();expandBranch(selected.value);}
  else if(event.key==='+'||event.key==='-'){event.preventDefault();const r=host.value?.getBoundingClientRect();if(r)zoomAt(r.left+r.width/2,r.top+r.height/2,event.key==='+'?1.22:1/1.22);}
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
  const point=sphereMode.value&&sphereSelected.value?sphereSelected.value.target.clone():branchGroup&&!props.recordDay?branchOrigin.clone():rootPosition(recordNode);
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
    updateSphere(dt);
    yaw=damp(yaw,yawTarget,9,dt);tilt=damp(tilt,tiltTarget,9,dt);zoom=damp(zoom,zoomTarget,9,dt);uniforms.detailZoom.value=zoom;
    uniforms.focusStrength.value=damp(uniforms.focusStrength.value,branchGroup?1:0,6,dt);
    focusPosition.lerp(focusGoal,1-Math.exp(-dt*8));orbit();updateBranch(dt,elapsed);updateHubs(dt);updateBoard(dt);
    brush=damp(brush,pointerIn&&!dragging.value&&!reduced?1:0,7,dt);
    brushPointer.lerp(pointer,1-Math.exp(-dt*8));
    uniforms.brush.value=brush;uniforms.progress.value=reduced||introCancelled?1.25:1.25*clamp((elapsed-INTRO.skeleton)/(INTRO.overlap-INTRO.skeleton),0,1);
    uniforms.selectedNode.value=branchParent.value>=0?branchParent.value:hovered.value;
    if(lines){const skeleton=clamp(elapsed/INTRO.skeleton,0,1),fade=clamp((elapsed-INTRO.skeleton)/1.2,0,1);lines.material.opacity=mix(.16,.075,fade)*(reduced||introCancelled?1:skeleton)*mix(1,.3,uniforms.focusStrength.value)*mix(1,.82,sphereBlend());}
    if(selectionLine)selectionLine.visible=sphereProgress===0&&uiVisible.value&&(hovered.value>=0||branchParent.value>=0)&&!(nodeAt(branchParent.value>=0?branchParent.value:hovered.value)?.hub);
    if(selectionLine&&active.value){
      const p=nodeAt(branchParent.value>=0?branchParent.value:hovered.value)||active.value,attr=selectionLine.geometry.attributes.position;
      if(Math.abs(attr.getX(0)-p.x)>1e-5||Math.abs(attr.getZ(0)-p.z)>1e-5||Math.abs(attr.getY(0)+3.45)>1e-5){attr.setXYZ(0,p.x,-3.45,p.z);attr.setXYZ(1,p.x,3.45,p.z);attr.needsUpdate=true;}
    }
    if(debug&&stage.value){stage.value.dataset.yaw=yaw.toFixed(4);stage.value.dataset.zoom=zoom.toFixed(3);stage.value.dataset.node=String(active.value?.index??-1);stage.value.dataset.branch=String(branchParent.value);stage.value.dataset.children=String(branchNodes.length);stage.value.dataset.sphere=String(sphereMode.value);stage.value.dataset.sphereProgress=sphereProgress.toFixed(3);stage.value.dataset.sphereDuration=sphereDuration.toFixed(2);stage.value.dataset.focus=focusPosition.toArray().map(v=>v.toFixed(3)).join(',');stage.value.dataset.branchProgress=branchProgress.toFixed(3);stage.value.dataset.hubGrowth=hubMeshes.map(h=>(h.growth||0).toFixed(2)).join(",");stage.value.dataset.mainLinks=String(mainRepresentatives.length);stage.value.dataset.hubs=String(availableHubs.value.length);stage.value.dataset.sphereNodes=String(sphereCount.value);stage.value.dataset.sphereDepth=String(sphereNodes.reduce((max,n)=>Math.max(max,n.depth),0));stage.value.dataset.intro=introPhase();stage.value.dataset.ui=String(uiVisible.value);stage.value.dataset.nodeReveal=uniforms.progress.value.toFixed(3);stage.value.dataset.wind=windVector.length().toFixed(3);stage.value.dataset.anchor=boardAnchor?boardAnchor.dx.toFixed(2)+","+boardAnchor.dy.toFixed(2):"";stage.value.dataset.board=props.recordDay?"record":"readout";}
  }
  renderer.render(scene,camera);frame=requestAnimationFrame(render);
}
function buildMainLinks(){
  if(!hubGroup)return;
  if(mainLinks){hubGroup.remove(mainLinks);mainLinks.geometry.dispose();mainLinks.material.dispose();}
  const spokes=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  mainRepresentatives=metrics.flatMap((metric,i)=>{
    const candidates=availableLattice.value.filter(n=>n.metric.key===metric.key);
    if(!candidates.length)return [];
    const [x,y,z]=spokes[i],score=n=>{const radius=Math.hypot(n.x,n.y,n.z)||1;return (n.x*x+n.y*y+n.z*z)/radius*10-Math.abs(radius-2.75)*.48;};
    const target=candidates.reduce((a,b)=>score(b)>score(a)?b:a);
    return [{target:new THREE.Vector3(target.x,target.y,target.z),color:new THREE.Color(metric.color)}];
  });
  const geo=new THREE.BufferGeometry(),colors=[];
  for(const entry of mainRepresentatives)colors.push(...entry.color.toArray(),...entry.color.toArray());
  geo.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(mainRepresentatives.length*6),3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  mainLinks=new THREE.LineSegments(geo,new THREE.LineBasicMaterial({vertexColors:true,transparent:true,opacity:.34,depthWrite:false}));
  mainLinks.frustumCulled=false;hubGroup.add(mainLinks);
}
function buildHubs(){
  if(hubGroup)return;
  hubGroup=new THREE.Group();hubGroup.visible=true;root.add(hubGroup);
  for(const n of hubs.value){
    const cloud=cloudFor(n.metric.key,n.metric.color,!!n.main);
    const endpoint=new THREE.Vector3(n.x,n.y,n.z),origin=new THREE.Vector3();
    cloud.position.copy(endpoint);cloud.scale.setScalar(.001);cloud.visible=false;hubGroup.add(cloud);
    const g=new THREE.BufferGeometry().setFromPoints([origin,origin]);
    const line=new THREE.Line(g,new THREE.LineBasicMaterial({color:ink,transparent:true,opacity:.25,depthWrite:false}));hubGroup.add(line);
    hubMeshes.push({cloud,line,index:n.index,origin,endpoint,born:null,growth:0});
  }
  buildMainLinks();
}
function updateHubs(dt){
  if(!hubGroup)return;
  hubGroup.visible=true;
  const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
  hubLabels.value=hubMeshes.map((hub,i)=>{
    const {cloud,line,index,origin,endpoint}=hub,n=nodeAt(index),isActive=branchParent.value===index;
    if(!n){hub.born=null;hub.growth=0;cloud.visible=false;line.visible=false;return {index,label:'',left:0,top:0,visible:false};}
    const start=n.main?INTRO.skeleton:INTRO.unfold+i*.17;
    const visible=elapsed>=start||introCancelled||reduced;
    if(hub.born===null)hub.born=Math.max(elapsed,introCancelled?elapsed:start);
    if(introCancelled&&hub.born>elapsed)hub.born=elapsed;
    const t=reduced?1:clamp((elapsed-hub.born)/(n.main?1.15:1.4),0,1);
    const lineGrowth=n.main?0:smooth(t/.60),cloudGrowth=n.main?smooth(t):smooth((t-.60)/.40);
    hub.growth=cloudGrowth;
    const pulse=n.metric.key==='live'&&liveSignal.value?1+.09*Math.sin(elapsed*3):1;
    cloud.visible=visible&&cloudGrowth>0;line.visible=visible&&!n.main&&lineGrowth>0;
    const scale=cloudGrowth*(n.main?(isActive?2.85:2.45):(isActive?1.65:1.35))*pulse;
    cloud.scale.setScalar(Math.max(.001,damp(cloud.scale.x,scale,11,dt)));
    const tip=origin.clone().lerp(endpoint,lineGrowth),attr=line.geometry.attributes.position;
    attr.setXYZ(0,origin.x,origin.y,origin.z);attr.setXYZ(1,tip.x,tip.y,tip.z);attr.needsUpdate=true;
    line.material.opacity=lineGrowth*(branchParent.value>=0&&!isActive?.08:.24)*mix(1,.82,sphereBlend());
    const p=endpoint.clone().project(camera);
    return {index,label:n.main?'MAIN NODE':n.metric.key==='live'?'LIVE SIGNALS':'SITE TRAFFIC',main:!!n.main,left:(p.x+1)*50,top:(1-p.y)*50,visible:sphereProgress<.05&&uiVisible.value&&cloudGrowth>.65&&p.z>-1&&p.z<1&&(!branchGroup||isActive)};
  });
  if(mainLinks){
    const main=hubMeshes.find(h=>h.index===218);
    const t=smooth((main?.growth??0)*1.4-.4);
    const attr=mainLinks.geometry.attributes.position;
    for(const [i,entry] of mainRepresentatives.entries()){
      attr.setXYZ(i*2,0,0,0);attr.setXYZ(i*2+1,entry.target.x*t,entry.target.y*t,entry.target.z*t);
    }
    attr.needsUpdate=true;mainLinks.material.opacity=.38*t*mix(1,.70,sphereBlend());
  }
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
  resetSphere();clearBranch(false);freeObject(points);freeObject(lines);freeObject(selectionLine);
  if(hubGroup){root?.remove(hubGroup);hubGroup.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});hubGroup=null;hubMeshes=[];mainLinks=null;mainRepresentatives=[];}
  renderer?.forceContextLoss();renderer?.dispose();renderer?.domElement.remove();
  renderer=scene=camera=root=points=lines=selectionLine=null;initialized=false;
}
watch(()=>availableLattice.value.map(n=>n.index+':'+n.day).join('|'),()=>{if(initialized)build();});
function refreshBranchData(){
  const n=nodeAt(branchParent.value);if(!n?.hub)return;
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
onDeactivated(()=>{releaseMatrixAnchor();if(sphereMode.value||sphereProgress>0)resetSphere();pause();});onBeforeUnmount(()=>{releaseMatrixAnchor();dispose();});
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
        <button v-for="h in hubLabels" :key="h.index" v-show="h.visible" :style="{left:h.left+'%',top:h.top+'%'}" class="lm-hub-label" :class="{'is-main':h.main}" @click="expandBranch(h.index)">{{h.label}}</button>
      </div>
      <div class="lm-node-labels" :class="{'is-revealed':uiVisible||fallback}" aria-label="Branch data">
        <button type="button" v-for="l in labelPositions" :key="l.index" v-show="l.visible" class="lm-node-label"
          :class="[l.side,{'is-active':hoveredChild===l.index||selectedChild===l.index,'is-promoted-label':selectedChild===l.index,'is-numeric':typeof childItems[l.index]?.value==='number','is-long':String(childItems[l.index]?.value??'').length>18}]" @click.stop="activateChild(l.index)"
          :data-index="l.index" :style="{left:l.left+'%',top:l.top+'%'}">
          <span>{{ childItems[l.index]?.label }}</span>
          <b :class="{'is-promoted':selectedChild===l.index}">{{ fmt(childItems[l.index]?.value,childItems[l.index]?.unit) }} <small>{{ childItems[l.index]?.unit }}</small></b>
        </button>
      </div>
      <svg v-if="!fallback&&active&&board.visible&&(!sphereMode||sphereSelected)" class="lm-tether" aria-hidden="true">
        <path :d="'M '+board.x+' '+board.y+' L '+board.endX+' '+board.endY" :stroke="active.metric.color" />
        <circle :cx="board.x" :cy="board.y" r="3" :stroke="active.metric.color" />
      </svg>
      <div v-if="active&&!recordDay&&(uiVisible||fallback)&&(!sphereMode||sphereSelected)" class="lm-reading lm-spatial-readout" :class="{'is-fallback':fallback}" :style="fallback?{}:boardStyle" aria-live="polite">
        <span>{{ active.day }} / {{ displayLabel }}</span>
        <div :key="valueIdentity" class="lm-floating-value" :class="valueSize"><b>{{ displayFormatted }}<small v-if="displayValue!=null && displayUnit"> {{ displayUnit }}</small></b></div>
        <p v-if="displayNote" class="lm-value-note">{{displayNote}}</p>
        <button type="button" v-if="active.hasRecord" @click="openRecord(active,$event)">VIEW RECORD &#8599;</button>
        <button type="button" v-if="branchTrail.length" @click="backBranch">BACK &#8598;</button>
      </div>
      <div id="life-matrix-record" class="lm-record-dock" :class="{'is-fallback':fallback,'is-open':recordDay}" :style="fallback?{}:boardStyle"></div>
            <div class="lm-controls lm-intro-chrome" :class="{'is-revealed':uiVisible||fallback}">
        <div class="lm-mode-controls">
          <span class="lm-view-index">{{sphereMode?sphereCount+' NODES · SPHERE':latticeCount+' NODES · 6 DIMENSIONS'}}</span>
          <button v-if="!fallback&&!recordDay" class="lm-sphere-toggle" type="button" :disabled="!sphereMode&&!canExpandSphere" :aria-pressed="sphereMode" @click.stop="toggleSphere"><span aria-hidden="true">{{sphereMode?'−':'+'}}</span> {{sphereMode?'COLLAPSE ALL':'EXPAND ALL'}}</button>
        </div>
        <span class="lm-hint"><template v-if="sphereMode">DRAG TO ORBIT <i>·</i> SELECT ANY NODE</template><template v-else-if="branchParent>=0">ESC TO RETURN <i>·</i> SELECT A BRANCH</template><template v-else>DRAG TO ROTATE <i>·</i> SELECT A NODE</template></span>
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
.lm-hub-label:hover{color:var(--text-primary)}.lm-hub-label.is-main{color:var(--text-primary);letter-spacing:.14em;font-weight:600;transform:translate(-50%,26px)}
.lm-spatial-readout{border:0;background:color-mix(in srgb,var(--bg) 92%,transparent);padding:12px 14px;gap:7px}
.lm-spatial-readout span{color:var(--lm-muted);letter-spacing:.12em;white-space:normal;overflow-wrap:anywhere}
.lm-spatial-readout b{font-size:30px;max-width:100%;overflow-wrap:anywhere}
.lm-spatial-readout button{border-bottom:1px solid var(--lm-muted);padding:2px 0;letter-spacing:.12em}
.lm-record-dock{transform:perspective(1100px) rotateY(var(--board-yaw,0deg)) rotateX(var(--board-pitch,0deg)) scale(var(--board-scale,1));transform-origin:top left;transition:none}




.lm-view-index{color:var(--lm-muted)}
.lm-mode-controls{display:flex;align-items:center;gap:12px;flex-wrap:wrap;position:relative;z-index:6}
.lm-sphere-toggle{border:1px solid color-mix(in srgb,var(--text-primary) 40%,transparent);color:var(--text-primary);background:var(--bg);font:9px/1.2 'JetBrains Mono',monospace;letter-spacing:.10em;padding:7px 10px;white-space:nowrap;cursor:pointer;transition:background .3s,color .3s}
.lm-sphere-toggle:hover,.lm-sphere-toggle[aria-pressed=true]{background:var(--text-primary);color:var(--bg)}
.lm-sphere-toggle:disabled{opacity:.35;cursor:default}.lm-sphere-toggle span{font-size:12px}
@media(max-width:700px){.lm-mode-controls{justify-content:center}.lm-sphere-toggle{font-size:9px;padding:8px 12px}}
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
/* Only the existing four-way offset is eased; projected left/top and all
   Three.js connection geometry remain attached to the real node. */
.lm-node-label{width:max-content;transition:transform .36s cubic-bezier(.22,.61,.36,1),color .2s;will-change:transform}
.lm-node-label.is-numeric b{justify-self:center;text-align:center;font-variant-numeric:tabular-nums}
@media(prefers-reduced-motion:reduce){.lm-node-label{transition:none}}

.life-matrix{position:relative;height:100%;overflow:hidden}
.lm-notes{position:absolute;z-index:8;top:65px;right:clamp(18px,4vw,64px);left:auto;width:min(310px,calc(100% - 36px));margin:0;padding:0 10px;max-height:min(38dvh,300px);overflow:auto;overscroll-behavior:contain;background:var(--bg)}
.lm-notes summary{padding:8px 0}
@media (hover:hover) and (pointer:fine){:global(html.is-block-cursor:has(.matrix-page) .block-cursor.is-visible){opacity:1!important;visibility:visible!important}.lm-canvas,.lm-canvas :deep(canvas),.lm-canvas.is-dragging{cursor:none!important}}
</style>
