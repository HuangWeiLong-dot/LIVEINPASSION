<script setup>
import { onActivated,onBeforeUnmount,onDeactivated,onMounted,ref,watch } from 'vue';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import fabricAlbedoUrl from '../assets/studio/materials/fabric-albedo.webp';
import fabricNormalUrl from '../assets/studio/materials/fabric-normal.webp';
import fabricRoughUrl from '../assets/studio/materials/fabric-rough.webp';
import metalNormalUrl from '../assets/studio/materials/metal-normal.webp';
import metalRoughUrl from '../assets/studio/materials/metal-rough.webp';
import plasticNormalUrl from '../assets/studio/materials/plastic-normal.webp';
import plasticRoughUrl from '../assets/studio/materials/plastic-rough.webp';


const props=defineProps({dark:Boolean,playing:Boolean,focused:Boolean,focusSettled:Boolean,pull:{type:Number,default:0},pullSide:{type:Number,default:0},pulling:Boolean,volume:{type:Number,default:.3}});
const emit=defineEmits(['layout','ready']);
const canvas=ref(null),ready=ref(false);
// Reference-calibrated, parallel-axis perspective cameras and shared lighting.
// desk-lamp.webp: shade opening ellipse ~0.22, base ellipse ~0.36.
// desk-hero-front.webp: record ellipse ~0.35, with horizontal front edge.
// These imply a roughly 1.43 m horizontal distance and 0.58 m eye height
// for the modeled lamp height; all three views share that optical geometry.
const COMMON_ELEVATION=19.3,COMMON_DISTANCE=1.515,COMMON_TARGET_Y=.083;
const DECK_DEPTH=.250,DECK_WIDTH=.296,RECORD_RADIUS=.106,PLATTER_RADIUS=.112;
const ARM_HEIGHT=.0923,ARM_SWING=-.74;
// The source photo has a 386px front edge and a 336px rear edge. Of the
// 50px perspective expansion, just 6px occurs on the left. The lens axis
// must therefore intersect the deck at about 12% from its left edge.
const DECK_AXIS_FRACTION=6/(6+44);
const PLATE_H=1520/2688, view={x:.08,y:.025,w:1.40,h:.82};
const views={lamp:{x:.104,y:.098,w:.47,h:.725},laptop:{x:.55835,y:.04778,w:.42,h:.68},deck:{x:1.007,y:.415,w:.44,h:.40}};
let renderer,scene,cameras,env,observer,raf=0,last=0,lastPaint=0,active=true,disposed=false;
let shade,shadeInner,shadeRim,bulb,ambient,key,fill,rim,irradiance,rotor,arm,cordGroup,cordStem,cordEnd,volumeDial,volumeKnob;
let cordAmount=0,cordSide=0,cordVelocity=0,cordSideVelocity=0;
const cordAnchor=new T.Vector3(.23,.957,.28),cordRest=new T.Vector3(.23,.565,.28),cordAxis=new T.Vector3(0,1,0);
let maps={},screenLayout=null,deckLayout=null,contextUnavailable=false,deckOffscreen=false,fullDirty=true,deckDirty=false;
const animatedKeys=new Map(),keyMatrix=new T.Matrix4();
const observedKeyCodes=new Set(['Enter','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Escape']);
let lightAmount=props.dark?1:0,armAmount=props.playing?1:0,lightTween=null,armTween=null;
const smooth=t=>t*t*(3-2*t),clamp=v=>Math.max(0,Math.min(1,v));
const reduced=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
const material=(color,roughness=.45,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness});
function brushedMetal(color,roughness=.46,{metalness=.82,anisotropy=.22,grain=.09,normal=.06}={}){
  const m=new T.MeshPhysicalMaterial({color,roughness,metalness,anisotropy,clearcoat:.025,clearcoatRoughness:.48,normalMap:maps.metalNormal||null,normalScale:new T.Vector2(normal,normal),roughnessMap:maps.metalRough||null});
  m.onBeforeCompile=s=>{
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 metalPosition;').replace('#include <begin_vertex>','#include <begin_vertex>\nmetalPosition=position;');
    s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 metalPosition;')
      .replace('#include <color_fragment>','#include <color_fragment>\nfloat phase=metalPosition.z*17500.+sin(metalPosition.x*1300.)*.7;float detail=sin(phase)*(1.-smoothstep(1.,3.,fwidth(phase)));vec3 q=metalPosition*2100.;vec3 cell=floor(q);vec3 uv=fract(q);uv=uv*uv*(3.-2.*uv);float n0=fract(sin(dot(cell,vec3(127.1,311.7,74.7)))*43758.5453);float n1=fract(sin(dot(cell+vec3(1.,0.,0.),vec3(127.1,311.7,74.7)))*43758.5453);float n2=fract(sin(dot(cell+vec3(0.,1.,0.),vec3(127.1,311.7,74.7)))*43758.5453);float n3=fract(sin(dot(cell+vec3(1.,1.,0.),vec3(127.1,311.7,74.7)))*43758.5453);float mottling=(mix(mix(n0,n1,uv.x),mix(n2,n3,uv.x),uv.y)-.5)*(1.-smoothstep(.8,2.4,length(fwidth(q))));diffuseColor.rgb*=1.+('+grain.toFixed(3)+')*(detail*.19+mottling*.35);')
      .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=clamp(max(roughnessFactor,roughness*.78)*(1.+.025*detail+.035*mottling),.075,1.);');
  };m.customProgramCacheKey=()=>`finish-${grain}`;return m;
}

function rounded(w,h,d,r,m,group,x=0,y=0,z=0){return add(new RoundedBoxGeometry(w,h,d,4,r),m,group,x,y,z)}
function add(g,m,parent,x=0,y=0,z=0){let o=new T.Mesh(g,m);o.position.set(x,y,z);parent.add(o);return o}
function lathe(points,m,parent,segments=128){return add(new T.LatheGeometry(points.map(p=>new T.Vector2(...p)),segments),m,parent)}
function cylinder(r,h,m,parent,x=0,y=0,z=0,n=64){return add(new T.CylinderGeometry(r,r,h,n),m,parent,x,y,z)}
function rod(a,b,r,m,parent){const v=new T.Vector3(...b).sub(new T.Vector3(...a));const mesh=add(new T.CylinderGeometry(r,r,v.length(),32),m,parent);mesh.position.copy(new T.Vector3(...a).addScaledVector(v,.5));mesh.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize());return mesh;}
function disk(r,h,m,g,x,y,z){return cylinder(r,h,m,g,x,y,z,128)}
function textTexture(w,h,paint){let c=document.createElement('canvas');c.width=w;c.height=h;paint(c.getContext('2d'),w,h);let t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;t.anisotropy=4;return t;}
function contact(parent,w,d,y=.0007,amount=.40){const mat=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{power:{value:amount}},vertexShader:'varying vec2 uv0;void main(){uv0=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'varying vec2 uv0;uniform float power;void main(){vec2 q=abs(uv0*2.-1.);float r=length(q);float a=exp(-r*r*3.6)*(1.-smoothstep(.70,1.,r))*power;gl_FragColor=vec4(0.,0.,0.,a);}'});
const m=add(new T.PlaneGeometry(w,d),mat,parent,0,y,0);m.rotation.x=-Math.PI/2;m.renderOrder=1;return m;}
function createLamp(){
  const mount=new T.Group();mount.position.set(.3391-.78,0,.287);scene.add(mount);
  // Match the saved reference composition: shade width is nearly unchanged,
  // but the original lamp is shorter than the first procedural reconstruction.
  const g=new T.Group();g.scale.set(.151,.142,.151);mount.add(g);
  // Exterior woven textile and its unbleached inner lining are distinct
  // surfaces. This leaves a real dark opening rather than a white cap.
  const cloth={roughness:.90,metalness:0,map:maps.fabricAlbedo||null,normalMap:maps.fabricNormal||null,normalScale:new T.Vector2(.58,.58),roughnessMap:maps.fabricRough||null,side:T.FrontSide,sheen:.46,sheenColor:0xe8e8e8,sheenRoughness:.92,emissive:0xffffff,emissiveIntensity:0};
  shade=new T.MeshPhysicalMaterial({...cloth,color:0xc8c8c8});
  shadeInner=new T.MeshPhysicalMaterial({...cloth,color:0x9e9e9e,sheen:.12,normalScale:new T.Vector2(.31,.31)});
  function textileShader(s){
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 fabricPosition;').replace('#include <begin_vertex>','#include <begin_vertex>\nfabricPosition=position;');
    s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 fabricPosition;')
      .replace('#include <color_fragment>','#include <color_fragment>\nfloat warp=fabricPosition.y*410.;float weft=atan(fabricPosition.z,fabricPosition.x)*152.;float weave=sin(warp)*sin(weft);float visibleWeave=(1.-smoothstep(1.,3.,max(fwidth(warp),fwidth(weft))));diffuseColor.rgb*=1.+.065*visibleWeave*weave;')
      .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=max(roughnessFactor,.73);')
      .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\nvec3 bulbOffset=fabricPosition-vec3(0.,1.27,0.);float lampDist2=dot(bulbOffset,bulbOffset);float facing=abs(dot(normal,normalize(vViewPosition)));totalEmissiveRadiance*=clamp(.16/(lampDist2*.8+.025),.15,1.10)*mix(.58,1.,facing)*( .91+.09*diffuseColor.r);');
  }
  shade.onBeforeCompile=textileShader;shadeInner.onBeforeCompile=textileShader;
  shadeRim=new T.MeshStandardMaterial({color:0xc8c8c8,roughness:.89,emissive:0xffffff,emissiveIntensity:0});
  const shell=material(0xbebebe,.60,.035),chrome=brushedMetal(0xc8c8c8,.23,{metalness:.94,anisotropy:.18,grain:.045,normal:.02}),detail=material(0x888888,.46,.25);
  shell.normalMap=maps.plasticNormal||null;shell.normalScale.set(.22,.22);shell.roughnessMap=maps.plasticRough||null;
  lathe([[0,.02],[.327,.02],[.352,.026],[.366,.04],[.37,.065],[.37,.178],[.363,.196],[.348,.21],[.09,.21],[0,.21]],shell,g);
  // The recessed rubber foot now spans from the actual floor to the base.
  // Previously its lowest point was 1.1 mm above the ground plane.
  // Recess the foot behind the curved base edge; overlap its contact with
  // the underside slightly so there is no coplanar black seam or jagged rim.
  cylinder(.288,.021,material(0x626262,.84,.01),g,0,.0105,0);
  cylinder(.043,.78,chrome,g,0,.59,0);cylinder(.063,.025,detail,g,0,.222,0);
  lathe([[.465,.94],[.474,.946],[.473,.967],[.464,1.015],[.445,1.15],[.416,1.31],[.385,1.47],[.354,1.60],[.329,1.705],[.321,1.721]],shade,g,192);
  lathe([[.31,1.721],[.305,1.704],[.343,1.60],[.374,1.47],[.405,1.31],[.434,1.15],[.453,1.015],[.462,.967],[.455,.945]],shadeInner,g,192);
  // Narrow rolled fabric bindings meet the shade and lining at their exact endpoints, rather than overlapping torus lips.
  lathe([[.455,.945],[.4555,.942],[.457,.9392],[.4595,.9376],[.462,.9375],[.464,.9385],[.465,.940]],shadeRim,g,192);
  lathe([[.321,1.721],[.3198,1.7232],[.3174,1.7245],[.3155,1.7248],[.3132,1.7243],[.3112,1.723],[.31,1.721]],shadeRim,g,192);
  cylinder(.09,.1,chrome,g,0,1.02,0);
  // The shade's pull cord is physical geometry, attached to the underside.
  // Its length and angle change as the hanging weight is dragged.
  cordGroup=new T.Group();g.add(cordGroup);
  const cordMat=material(0x989898,.48,.26),pullMat=brushedMetal(0xb1b1b1,.42,{metalness:.68,anisotropy:.08,grain:.03,normal:.025});
  cylinder(.019,.035,detail,g,cordAnchor.x,cordAnchor.y+.015,cordAnchor.z,24);
  cordStem=add(new T.CylinderGeometry(.0075,.0075,1,12),cordMat,cordGroup);
  cordEnd=new T.Group();cordGroup.add(cordEnd);
  lathe([[0,-.061],[.023,-.059],[.035,-.045],[.038,-.025],[.033,-.002],[.020,.013],[0,.018]],pullMat,cordEnd);
  updateCordPose();
  // Inverse-square, cosine-weighted ground irradiance from the same bulb.
  irradiance=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{power:{value:0}},
    vertexShader:'varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec2 p;uniform float power;void main(){float r2=dot(p,p);float h=.82;float d2=r2+h*h;float e=h/pow(d2,1.5);float edge=1.-smoothstep(.52,1.34,sqrt(r2));gl_FragColor=vec4(1.,1.,1.,clamp(power*e*.31*edge,0.,.65));}'});
  const pool=add(new T.PlaneGeometry(2.9,2.9),irradiance,g,0,.001,0);pool.rotation.x=-Math.PI/2;
  contact(mount,.19,.19,.00032,.22);
  // Tight ambient occlusion only at the real rubber-foot footprint. The
  // profile is monotonic (solid core hidden behind the resting base, then a
  // soft falloff into the broader ground shadow), never a projected ring.
  const baseAO=new T.ShaderMaterial({transparent:true,depthWrite:false,
    vertexShader:'varying vec2 uv0;void main(){uv0=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec2 uv0;void main(){float r=length(uv0*2.-1.);float a=.57*(1.-smoothstep(.64,1.,r));gl_FragColor=vec4(0.,0.,0.,a);}'});
  const ao=add(new T.PlaneGeometry(.136,.136),baseAO,mount,0,.00022,0);ao.rotation.x=-Math.PI/2;ao.renderOrder=1;
  bulb=new T.PointLight(0xffffff,0,1.0,2);bulb.position.set(mount.position.x,.142*1.27,mount.position.z);scene.add(bulb);
  return g;
}
function updateCordPose(){
  if(!cordStem||!cordEnd)return;
  const end=cordRest.clone().add(new T.Vector3(cordSide*.145,-cordAmount*.235,0));
  const span=end.clone().sub(cordAnchor),length=span.length();
  cordStem.position.copy(cordAnchor).addScaledVector(span,.5);
  cordStem.scale.y=length;cordStem.quaternion.setFromUnitVectors(cordAxis,span.normalize());
  cordEnd.position.copy(end);cordEnd.rotation.z=Math.atan2(end.x-cordAnchor.x,cordAnchor.y-end.y)*-.40;
  if(canvas.value){canvas.value.dataset.lampPull=cordAmount.toFixed(4);canvas.value.dataset.lampPullSide=cordSide.toFixed(4);}
}
function advanceCord(dt){
  const down=Math.max(0,Math.min(1,props.pull)),side=Math.max(-1,Math.min(1,props.pullSide));
  if(reduced()){cordAmount=down;cordSide=side;cordVelocity=cordSideVelocity=0;updateCordPose();return false;}
  const spring=props.pulling?420:185,damping=props.pulling?31:19;
  cordVelocity+=(spring*(down-cordAmount)-damping*cordVelocity)*dt;cordAmount+=cordVelocity*dt;
  cordSideVelocity+=(spring*(side-cordSide)-damping*cordSideVelocity)*dt;cordSide+=cordSideVelocity*dt;
  const moving=Math.abs(down-cordAmount)+Math.abs(side-cordSide)+Math.abs(cordVelocity)+Math.abs(cordSideVelocity)>.004;
  if(!moving){cordAmount=down;cordSide=side;cordVelocity=cordSideVelocity=0;}
  updateCordPose();return moving;
}

function createLaptop(){
  const group=new T.Group();group.position.set(.76835-.78,0,.208);group.scale.z=1.15;scene.add(group);
  const body=new T.Group();body.scale.set(.90,.78,1);group.add(body);
  const chassisWidth=.295,displayWidth=chassisWidth*body.scale.x,displayScale=displayWidth/.2645;
  const aluminum=brushedMetal(0x9e9e9e,.49,{metalness:.87,anisotropy:.20,grain:.065,normal:.04}),edge=brushedMetal(0x747474,.36,{metalness:.83,anisotropy:.18,grain:.05,normal:.055}),black=material(0x151515,.51,.035),keyMat=material(0x101010,.85,.012),glass=new T.MeshPhysicalMaterial({color:0x060606,roughness:.11,metalness:.0,ior:1.48,clearcoat:.40,clearcoatRoughness:.12,envMapIntensity:.48});
  keyMat.normalMap=maps.plasticNormal||null;keyMat.normalScale.set(.13,.13);keyMat.roughnessMap=maps.plasticRough||null;
  // One continuous chassis avoids intersecting bevels and unstable micrograin along its sloping silhouette.
  const chassisRim=new T.MeshPhysicalMaterial({color:0x797979,metalness:.83,roughness:.42,clearcoat:.018,clearcoatRoughness:.48,envMapIntensity:.78});
  add(new RoundedBoxGeometry(chassisWidth,.015,.190,8,.0035),[chassisRim,chassisRim,aluminum,chassisRim,chassisRim,chassisRim],body,0,.0075,0);
  rounded(.256,.0009,.104,.0020,black,body,0,.0153,-.025);
  // Low-profile, bevelled keycaps with individually defined widths.
  const rows=[
    ['Esc','F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12','Del'],
    ['~','1','2','3','4','5','6','7','8','9','0','-','=','←'],
    ['Tab','Q','W','E','R','T','Y','U','I','O','P','[',']','\\'],
    ['Caps','A','S','D','F','G','H','J','K','L',';',"'","Enter"],
    ['Shift','Z','X','C','V','B','N','M',',','.','/','Shift'],
    ['Fn','Ctrl','Alt','Meta','Space','Alt','←','↑','↓','→'],
  ];
  const labels=[],kinds=new Map(),trayW=.25,trayD=.100,rowD=trayD/6;
  const arrowCodes={'\u2190':'ArrowLeft','\u2191':'ArrowUp','\u2193':'ArrowDown','\u2192':'ArrowRight'};
  rows.forEach((row,ri)=>{
    const weights=row.map(k=>k==='Space'?5: ['Shift','Enter'].includes(k)?1.65:['Esc','Tab','Caps','Ctrl','Meta'].includes(k)?1.15:1);
    const sum=weights.reduce((a,b)=>a+b,0);let offset=-trayW/2;
    row.forEach((k,i)=>{
      const width=trayW*weights[i]/sum,kw=width-.0017,x=offset+width/2,z=-.025-trayD/2+rowD*(ri+.5);
      // The left-arrow glyph in the number row denotes Backspace; only the
      // four dedicated arrows in the bottom row respond to the arrow keys.
      const code=k==='Esc'?'Escape':k==='Enter'?'Enter':ri===5?arrowCodes[k]:null;
      const info={k,x,z,width:kw,height:rowD-.0016,code:code||null,y:.017};
      const id=kw.toFixed(5);if(!kinds.has(id))kinds.set(id,{width:kw,points:[]});kinds.get(id).points.push(info);
      labels.push(info);offset+=width;
    });
  });
  const mat4=new T.Matrix4();
  for(const values of kinds.values()){
    const inst=new T.InstancedMesh(new RoundedBoxGeometry(values.width,.0025,rowD-.0016,2,.0010),keyMat,values.points.length);
    // Positions are retained exactly; only a small vertical travel is applied
    // to the existing animated instances when real key events are observed.
    values.points.forEach((v,i)=>{
      mat4.makeTranslation(v.x,v.y,v.z);inst.setMatrixAt(i,mat4);
      if(v.code)animatedKeys.set(v.code,{...v,mesh:inst,index:i,label:null,depth:0,velocity:0,down:false,holdUntil:0});
    });body.add(inst);
  }
  // Retain the original label atlas coordinates/font. The six animated key
  // legends have their own small projected UV patches driven by the same
  // transform as their keycaps, so they cannot float over depressed keys.
  function legendTexture(moving){return textTexture(2048,820,(ctx,w,h)=>{
    ctx.clearRect(0,0,w,h);ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#d2d2d2';ctx.font='500 36px monospace';
    labels.forEach(({k,x,z,code})=>{if(k!=='Space'&&Boolean(code)===moving)ctx.fillText(k,(x/trayW+.5)*w,((z+.025)/trayD+.5)*h);});
  });}
  const legendsPlane=add(new T.PlaneGeometry(trayW,trayD),new T.MeshBasicMaterial({map:legendTexture(false),transparent:true,depthWrite:false}),body,0,.0185,-.025);
  legendsPlane.rotation.x=-Math.PI/2;
  const movingLegendMaterial=new T.MeshBasicMaterial({map:legendTexture(true),transparent:true,depthWrite:false});
  for(const key of animatedKeys.values()){
    const patch=new T.PlaneGeometry(key.width,key.height),uv=patch.attributes.uv;
    const u0=(key.x-key.width/2)/trayW+.5,u1=(key.x+key.width/2)/trayW+.5;
    const v0=1-((key.z+key.height/2+.025)/trayD+.5),v1=1-((key.z-key.height/2+.025)/trayD+.5);
    for(let i=0;i<uv.count;i++)uv.setXY(i,u0+(u1-u0)*uv.getX(i),v0+(v1-v0)*uv.getY(i));
    key.label=add(patch,movingLegendMaterial,body,key.x,.0185,key.z);key.label.rotation.x=-Math.PI/2;
  }
  rounded(.128,.0010,.059,.0028,edge,body,0,.0157,.057);
  rounded(.126,.0011,.057,.0024,aluminum,body,0,.0160,.057);
  rounded(.066,.0015,.004,.001,edge,body,0,.009,.094);
  // The chassis and display share a coaxial mechanical hinge. The barrel is
  // mounted at chassis scale (not distorted by the tapered body group) and
  // seats in a recessed dark strip with two small machined mounting knuckles.
  const hingeMat=material(0x202020,.55,.09),hingeY=.0111,hingeZ=-.092;
  rounded(.258,.0039,.012,.0012,hingeMat,group,0,.0103,-.0895);
  let shaft=cylinder(.0037,.252,hingeMat,group,0,hingeY,hingeZ,48);shaft.rotation.z=Math.PI/2;
  for(const x of [-.116,.116]){
    const knuckle=cylinder(.00425,.017,edge,group,x,hingeY,hingeZ,48);knuckle.rotation.z=Math.PI/2;
    rounded(.015,.0057,.010,.0013,hingeMat,group,x,.0106,-.089);
  }
  for(const x of [-.12,.12])for(const z of [-.062,.062])rounded(.023,.003,.012,.002,black,body,x,.001,z);
  // Screen is real geometry; project its exact visible panel to the DOM so
  // the workstation text and camera share the same glass boundary.
  const display=new T.Group();display.position.set(0,.009,-.092);display.rotation.x=-12*Math.PI/180;display.scale.x=displayScale;group.add(display);
  // Keep the outer-edge radius smaller than the inset bezel clearance.
  // A stable satin rim material avoids procedural micrograin sparkle on the
  // subpixel-thin silhouette when the camera moves in to the terminal.
  const screenFrame=new T.MeshPhysicalMaterial({color:0x727272,metalness:.81,roughness:.43,clearcoat:.018,clearcoatRoughness:.48,envMapIntensity:.72});
  rounded(.2645,.1585,.0045,.00095,screenFrame,display,0,.083,0);
  // Contoured lower saddle joins the existing screen housing to the shaft;
  // panel and display transform stay exactly where the projected DOM expects.
  rounded(.250/displayScale,.0065,.0054,.0017,hingeMat,display,0,.0042,-.0010);
  rounded(.262,.156,.002,.0010,black,display,0,.083,.00230);
  const panelW=.25465,panelH=.149;
  const panel=add(new T.PlaneGeometry(panelW,panelH),glass,display,0,.083,.00365);

  // Contact shadows are analytic, softly bounded, and never baked into images.
  const laptopShadow=contact(group,.37,.26,.0002,.53);laptopShadow.position.z=.014;
  for(const x of [-.12,.12])for(const z of [-.062,.062]){let foot=contact(group,.035,.037,.0004,.40);foot.position.x=x*.90;foot.position.z=z;}
  return {group,body,panel,panelW,panelH};
}
function inputKey(e){
  const code=e.code==='NumpadEnter'?'Enter':(observedKeyCodes.has(e.code)?e.code:e.key);
  return observedKeyCodes.has(code)?animatedKeys.get(code):null;
}
function keyDown(e){
  if(!active||disposed)return;const key=inputKey(e);if(!key||key.down)return;
  key.down=true;key.holdUntil=performance.now()+85;schedule();
}
function keyUp(e){const key=inputKey(e);if(!key)return;key.down=false;schedule();}
function releaseKeys(){for(const key of animatedKeys.values()){key.down=false;key.holdUntil=0;}schedule();}
function advanceKeyboard(now,dt){
  let moving=false,updated=false;const dirty=new Set();
  for(const key of animatedKeys.values()){
    const target=key.down||now<key.holdUntil?1:0;
    const prev=key.depth;
    if(reduced()){key.depth=target;key.velocity=0;}
    else{
      const stiffness=target?620:380,damping=target?39:28;
      key.velocity+=(stiffness*(target-key.depth)-damping*key.velocity)*dt;
      key.depth=Math.max(0,Math.min(1,key.depth+key.velocity*dt));
      if(Math.abs(target-key.depth)+Math.abs(key.velocity)<.004){key.depth=target;key.velocity=0;}
    }
    if(Math.abs(target-key.depth)>.001||Math.abs(key.velocity)>.002||(!key.down&&now<key.holdUntil))moving=true;
    if(Math.abs(prev-key.depth)<1e-7)continue;
    const travel=.00105*key.depth;
    keyMatrix.makeTranslation(key.x,key.y-travel,key.z);key.mesh.setMatrixAt(key.index,keyMatrix);dirty.add(key.mesh);
    if(key.label)key.label.position.y=.0185-travel;
    updated=true;
  }
  for(const mesh of dirty)mesh.instanceMatrix.needsUpdate=true;
  // Report the real instanced matrices and matching legend heights for
  // development verification rather than merely reflecting pressed state.
  if(canvas.value&&(updated||!canvas.value.dataset.keycapY)){
    const heights={};for(const [code,key] of animatedKeys){key.mesh.getMatrixAt(key.index,keyMatrix);heights[code]=[Number(keyMatrix.elements[13].toFixed(6)),Number(key.label.position.y.toFixed(6))];}
    canvas.value.dataset.keycapY=JSON.stringify(heights);
  }
  return moving||updated;
}

function grooveDirections(){
  const size=128,data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const a=Math.atan2(y-(size-1)/2,x-(size-1)/2),i=(y*size+x)*4;
    data[i]=Math.round((-Math.sin(a)*.5+.5)*255);
    data[i+1]=Math.round((Math.cos(a)*.5+.5)*255);
    data[i+2]=228;data[i+3]=255;
  }
  const tex=new T.DataTexture(data,size,size);tex.needsUpdate=true;tex.magFilter=T.LinearFilter;tex.minFilter=T.LinearFilter;return tex;
}
function deckSatin(){
  // Satin anodised aluminum: light responds to a directional grain and a
  // slightly different mill finish on the top and the machined vertical face.
  // The stochastic microstructure is local to the object, not baked lighting.
  const m=new T.MeshPhysicalMaterial({color:0x919191,metalness:.82,roughness:.49,anisotropy:.21,clearcoat:.025,clearcoatRoughness:.42,normalMap:maps.metalNormal||null,normalScale:new T.Vector2(.065,.065),roughnessMap:maps.metalRough||null,envMapIntensity:1.08});
  m.onBeforeCompile=s=>{
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 finishPosition;varying vec3 finishNormal;').replace('#include <begin_vertex>','#include <begin_vertex>\nfinishPosition=position;finishNormal=normal;');
    s.fragmentShader=s.fragmentShader.replace('#include <common>',`#include <common>
      varying vec3 finishPosition;varying vec3 finishNormal;
      float finishHash(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
      float finishNoise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(mix(finishHash(i),finishHash(i+vec3(1,0,0)),f.x),mix(finishHash(i+vec3(0,1,0)),finishHash(i+vec3(1,1,0)),f.x),f.y),mix(mix(finishHash(i+vec3(0,0,1)),finishHash(i+vec3(1,0,1)),f.x),mix(finishHash(i+vec3(0,1,1)),finishHash(i+vec3(1,1,1)),f.x),f.y),f.z);}
    `).replace('#include <color_fragment>',`#include <color_fragment>
      float topFinish=smoothstep(.3,.9,abs(normalize(finishNormal).y));
      vec3 grainCoord=finishPosition*vec3(850.,1220.,1220.);
      float grainFade=1.-smoothstep(.65,2.6,length(fwidth(grainCoord)));
      float grazingFade=smoothstep(.035,.22,abs(dot(normalize(vNormal),normalize(vViewPosition))));
      float grain=(finishNoise(grainCoord)-.5)*grainFade*grazingFade;
      vec3 microCoord=finishPosition*vec3(460.,730.,730.);
      float micro=(finishNoise(microCoord)-.5)*(1.-smoothstep(.65,2.6,length(fwidth(microCoord))))*grazingFade;
      float drift=finishNoise(finishPosition*21.)-.5;
      diffuseColor.rgb*=mix(.91,1.06,topFinish)*(1.+.13*grain+.075*micro+.055*drift);
    `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      roughnessFactor=clamp(max(roughnessFactor,roughness*.80)+.035*(1.-topFinish)+.065*grain+.045*micro,.30,.61);
    `).replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      // Derivative-based micro-normal perturbation from the same filtered grain.
      float edgeSampling=(1.-smoothstep(.08,.35,length(fwidth(normal))))*grazingFade;float grainHeight=(.000023*grain+.000011*micro)*edgeSampling;
      vec3 dpdx=dFdx(-vViewPosition),dpdy=dFdy(-vViewPosition);
      vec3 r1=cross(dpdy,normal),r2=cross(normal,dpdx);
      float det=dot(dpdx,r1);
      vec3 grad=sign(det)*(dFdx(grainHeight)*r1+dFdy(grainHeight)*r2);
      normal=normalize(abs(det)*normal-grad+normal*1e-12);
    `);
  };m.customProgramCacheKey=()=> 'deck-satin-v3';return m;
}

function createTurntable(){
  const g=new T.Group();g.position.set(1.227-.78,0,.202);g.rotation.set(0,0,0);g.scale.setScalar(.90);scene.add(g);
  const silver=deckSatin(),dark=material(0x1b1b1b,.72,.015),chrome=brushedMetal(0xc2c2c2,.29,{metalness:.88,anisotropy:.12,grain:.04,normal:.025}),vinyl=new T.MeshPhysicalMaterial({color:0x050505,roughness:.34,metalness:.015,ior:1.49,specularIntensity:.74,anisotropy:.18,anisotropyMap:grooveDirections(),clearcoat:.025,clearcoatRoughness:.33,envMapIntensity:.72});
  vinyl.onBeforeCompile=s=>{
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 recordPos;').replace('#include <begin_vertex>','#include <begin_vertex>\nrecordPos=position;');
    s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 recordPos;').replace('#include <color_fragment>','#include <color_fragment>\nfloat r=length(recordPos.xz);float phase=r*6600.;float v=sin(phase)*(1.-smoothstep(1.,3.,fwidth(phase)));float band=sin(r*390.)*.48*(1.-smoothstep(1.,3.,fwidth(r*390.)))+sin(r*712.)*.18*(1.-smoothstep(1.,3.,fwidth(r*712.)));diffuseColor.rgb*=1.+.020*v+.025*band;')
      .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor*(1.+.13*v+.08*band),.20,.47);');
  };
  // One satin aluminum plinth with a micro-bevel, rather than a bright
  // additional top plate that produced a synthetic white stripe.
  g.userData.plinth=add(new RoundedBoxGeometry(DECK_WIDTH,.036,DECK_DEPTH,8,.0016),silver,g,0,.034,0);
  for(const x of [-.12,.12])for(const z of [-.099,.099]){
    cylinder(.016,.011,dark,g,x,.008,z);cylinder(.014,.004,chrome,g,x,.014,z);cylinder(.012,.002,dark,g,x,.001,z);
  }
  const cx=-.031,cz=.005;
  disk(PLATTER_RADIUS,.010,dark,g,cx,.058,cz);disk(.108,.0025,material(0x555555,.35,.45),g,cx,.06425,cz);
  rotor=new T.Group();rotor.position.set(cx,.0655,cz);g.add(rotor);
  disk(RECORD_RADIUS,.003,vinyl,rotor,0,.0015,0);
  // Grooves remain in the derivative-filtered vinyl material, avoiding tiny
  // raised meshes intersecting the record surface and flickering at its edge.
  const lp=textTexture(512,512,(ctx,w,h)=>{ctx.clearRect(0,0,w,h);ctx.fillStyle='#989898';ctx.beginPath();ctx.arc(w/2,h/2,w/2-3,0,Math.PI*2);ctx.fill();ctx.fillStyle='#323232';ctx.font='700 198px Arial';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('LP',w/2,h/2+5);});
  const label=add(new T.CircleGeometry(.032,80),new T.MeshStandardMaterial({map:lp,transparent:true,roughness:.88,metalness:0}),rotor,0,.0034,0);label.rotation.x=-Math.PI/2;
  cylinder(.0023,.009,chrome,rotor,0,.008,0);
  const pivotX=.110,pivotZ=-.052;
  const bearingMetal=brushedMetal(0xa1a1a1,.42,{metalness:.89,anisotropy:.12,grain:.04,normal:.025});
  const polished=brushedMetal(0xc0c0c0,.24,{metalness:.94,anisotropy:.12,grain:.025,normal:.018});
  // Stationary flange, isolation gasket, seat, upright bearing housing and
  // machined cap. Each piece meets the previous one rather than floating.
  cylinder(.017,.004,chrome,g,pivotX,.054,pivotZ,64);
  cylinder(.0148,.0016,dark,g,pivotX,.0563,pivotZ,64);
  cylinder(.0134,.006,bearingMetal,g,pivotX,.0598,pivotZ,64);
  let housing=cylinder(.0105,.023,bearingMetal,g,pivotX,.0741,pivotZ,64);
  cylinder(.012,.0032,polished,g,pivotX,.0858,pivotZ,64);
  for(const dx of [-.012,.012]){
    cylinder(.00145,.0008,polished,g,pivotX+dx,.05625,pivotZ,20);
    rounded(.0018,.00025,.00036,.0001,dark,g,pivotX+dx,.0567,pivotZ);
  }
  arm=new T.Group();arm.position.set(pivotX,ARM_HEIGHT,pivotZ);g.add(arm);
  cylinder(.0085,.0065,bearingMetal,arm,0,-.0038,0,40);
  // Actual horizontal gimbal axle and round bearing end caps.
  const axle=cylinder(.0040,.020,polished,arm,0,-.0005,0,32);axle.rotation.z=Math.PI/2;
  for(const x of [-.0096,.0096]){
    let cap=cylinder(.00435,.0015,bearingMetal,arm,x,-.0005,0,32);cap.rotation.z=Math.PI/2;
    cap=cylinder(.0015,.0017,dark,arm,x*1.08,-.0005,0,24);cap.rotation.z=Math.PI/2;
  }
  const curve=[[0,0,-.022],[0,-.001,.026],[-.004,-.006,.064],[-.018,-.013,.112]];
  const tube=new T.CatmullRomCurve3(curve.map(v=>new T.Vector3(...v)));
  add(new T.TubeGeometry(tube,56,.00225,14,false),polished,arm);
  // Counterweight has a real bored barrel, separating facial rings and a
  // narrow thread collar; keep its extents aligned with the original pose.
  function axialWeight(r,length,mat,z){const mesh=cylinder(r,length,mat,arm,0,0,z,48);mesh.rotation.x=Math.PI/2;return mesh;}
  axialWeight(.00765,.014,bearingMetal,-.027);
  axialWeight(.00795,.0021,polished,-.0342);
  axialWeight(.00785,.002,polished,-.0200);
  axialWeight(.0066,.0010,dark,-.0190);
  axialWeight(.0034,.0065,chrome,-.0160);
  rod([-.0165,-.0117,.106],[-.018,-.013,.112],.00305,bearingMetal,arm);
  // The headshell and cartridge are separate parts, with a slim finger lift,
  // short cantilever and actual tapered needle meeting the record when down.
  rounded(.014,.0035,.020,.0010,bearingMetal,arm,-.018,-.0128,.117);
  rounded(.012,.0042,.014,.0008,dark,arm,-.018,-.0168,.121);
  rounded(.0095,.0024,.007,.00065,chrome,arm,-.018,-.0192,.125);
  const lift=rounded(.011,.00135,.0024,.00055,polished,arm,-.0065,-.0127,.1135);lift.rotation.y=.10;
  rod([-.018,-.0195,.123],[-.018,-.0215,.127],.00045,polished,arm);
  const needle=add(new T.ConeGeometry(.00050,.0022,16),polished,arm,-.018,-.0227,.127);needle.rotation.x=Math.PI;
  // Fixed volume-dial flange with a chamfered rotary cap and a recessed
  // bright index mark. Its centre and bounding control footprint are intact.
  volumeDial=new T.Group();volumeDial.position.set(.113,.056,.066);g.add(volumeDial);
  disk(.011,.005,chrome,volumeDial,0,0,0);
  disk(.0089,.0011,dark,volumeDial,0,.0027,0);
  volumeKnob=new T.Group();volumeKnob.position.y=.003;volumeDial.add(volumeKnob);
  lathe([[0,-.0015],[.0067,-.0015],[.0076,-.0008],[.0077,.00025],[.0069,.0015],[0,.0015]],bearingMetal,volumeKnob);
  lathe([[.00755,-.00075],[.00772,-.00045],[.00772,-.00006],[.00755,.00018]],dark,volumeKnob);
  rounded(.00105,.00035,.0036,.00012,material(0xf0f0f0,.44,.08),volumeKnob,0,.0017,.0043);
  updateVolumePose();
  rounded(.0144,.0018,.0093,.001,bearingMetal,g,.105,.0527,.089);
  rounded(.0121,.0023,.0071,.0008,dark,g,.105,.0538,.089);
  const deckShadow=contact(g,.36,.31,.0001,.47);deckShadow.position.z=.013;
  for(const x of [-.12,.12])for(const z of [-.099,.099]){let foot=contact(g,.049,.052,.0004,.43);foot.position.x=x;foot.position.z=z;}
  return g;
}
function updateVolumePose(){
  if(!volumeKnob)return;
  const level=Math.max(0,Math.min(1,props.volume));
  volumeKnob.rotation.y=-(Math.PI/4+1.5*Math.PI*level);
  if(canvas.value){canvas.value.dataset.deckVolume=level.toFixed(3);canvas.value.dataset.deckKnobDegrees=(volumeKnob.rotation.y*180/Math.PI).toFixed(2);}
}

function makeCamera(v,target,elevation,distance,span,layer){
  const angle=elevation*Math.PI/180;
  const fov=2*Math.atan(span/(distance*2))*180/Math.PI;
  const cam=new T.PerspectiveCamera(fov,v.w/(v.h*PLATE_H),.05,12);
  const opticalTarget=target.clone();opticalTarget.y=COMMON_TARGET_Y;
  cam.up.set(0,1,0);
  cam.position.copy(opticalTarget).add(new T.Vector3(0,Math.sin(angle)*distance,Math.cos(angle)*distance));
  cam.lookAt(opticalTarget);cam.layers.set(layer);cam.updateMatrixWorld();cam.userData.viewport=v;return cam;
}
function tightenCameraDepth(cam,object){
  const box=new T.Box3().setFromObject(object),p=new T.Vector3();
  let nearest=Infinity,farthest=0;
  cam.updateMatrixWorld();
  for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
    const depth=-p.set(x,y,z).applyMatrix4(cam.matrixWorldInverse).z;
    nearest=Math.min(nearest,depth);farthest=Math.max(farthest,depth);
  }
  // Leave room for the rotating tonearm, depressed keys and pulled cord.
  // At desk distances a huge 0.05–12m frustum quantizes the thin surfaces
  // together on mobile depth buffers. Tighten only depth, never perspective.
  if(Number.isFinite(nearest)&&farthest>0){cam.near=Math.max(.05,nearest-.18);cam.far=Math.max(cam.near+.12,farthest+.18);cam.updateProjectionMatrix();}
}
function calibrateDeckAxis(cam,deck){
  // Keep all vertical/front edges parallel: translate the optical axis, not
  // the model or viewing direction. Shift the sensor to preserve framing.
  const axis=deck.localToWorld(new T.Vector3(DECK_WIDTH*(DECK_AXIS_FRACTION-.5),0,0));
  cam.position.x=axis.x;
  cam.updateMatrixWorld();
  const corners=[-DECK_WIDTH/2,DECK_WIDTH/2].flatMap(x=>[-DECK_DEPTH/2,DECK_DEPTH/2].map(z=>deck.localToWorld(new T.Vector3(x,.052,z)).project(cam).x));
  const center=(Math.min(...corners)+Math.max(...corners))/2;
  cam.filmOffset=center*Math.tan(cam.fov*Math.PI/360)*cam.aspect*cam.getFilmWidth();
  cam.updateProjectionMatrix();cam.updateMatrixWorld();
}
function projectPoints(points,cam){
  const v=cam.userData.viewport;
  return points.map(p=>{const q=p.clone().project(cam);return [v.x+(q.x+1)*v.w/2,v.y+(1-q.y)*v.h/2];});
}
function rectFromPoints(points,cam,pad=0,withClip=false){
  const xy=projectPoints(points,cam);
  const x=Math.min(...xy.map(p=>p[0]))-pad,y=Math.min(...xy.map(p=>p[1]))-pad;
  const w=Math.max(...xy.map(p=>p[0]))+pad-x,h=Math.max(...xy.map(p=>p[1]))+pad-y;
  const r={x,y,w,h};
  if(withClip)r.clipPath='polygon('+xy.map(p=>((p[0]-x)/w*100).toFixed(3)+'% '+((p[1]-y)/h*100).toFixed(3)+'%').join(',')+')';
  return r;
}
function bounds(o,cam,pad=0){
  o.updateWorldMatrix(true,true);const box=new T.Box3().setFromObject(o),points=[];
  for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z])points.push(new T.Vector3(x,y,z));
  return rectFromPoints(points,cam,pad);
}
// Project the actual visible mesh vertices, excluding transparent ground
// lighting and contact-shadow planes. Hit boxes deliberately have different
// extents, particularly around the deck plinth and moving tonearm.
function silhouetteBounds(object,cam){
  object.updateWorldMatrix(true,true);
  const v=cam.userData.viewport,p=new T.Vector3(),matrix=new T.Matrix4(),viewProjection=new T.Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  object.traverse(mesh=>{
    const position=mesh.geometry?.attributes?.position;
    if(!mesh.isMesh||!mesh.visible||!position||mesh.material?.isShaderMaterial)return;
    matrix.multiplyMatrices(viewProjection,mesh.matrixWorld);
    for(let i=0;i<position.count;i++){
      p.fromBufferAttribute(position,i).applyMatrix4(matrix);
      const x=v.x+(p.x+1)*v.w/2,y=v.y+(1-p.y)*v.h/2;
      left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
    }
  });
  return {x:left,y:top,w:right-left,h:bottom-top};
}
function merge(a,b){const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);return {x,y,w:Math.max(a.x+a.w,b.x+b.w)-x,h:Math.max(a.y+a.h,b.y+b.h)-y};}
function layout(lamp,laptop,deck){
  scene.updateMatrixWorld(true);const {panel,panelW:w,panelH:h}=laptop;
  const p=[[-w/2,-h/2,0],[w/2,-h/2,0],[w/2,h/2,0],[-w/2,h/2,0]].map(v=>panel.localToWorld(new T.Vector3(...v)));
  const angle=arm.rotation.y;arm.rotation.y=0;arm.updateMatrixWorld(true);let rest=bounds(arm,cameras.deck,.012);
  const deckRest=silhouetteBounds(deck,cameras.deck);
  arm.rotation.y=ARM_SWING;arm.updateMatrixWorld(true);let play=bounds(arm,cameras.deck,.012);
  const deckPlay=silhouetteBounds(deck,cameras.deck);
  arm.rotation.y=angle;arm.updateMatrixWorld(true);
  const lampHit={x:.258,y:.226,w:.164,h:.495};
  const pullHit=bounds(cordGroup,cameras.lamp,.010);
  const k=bounds(laptop.body,cameras.laptop,.004);
  const deckHit=bounds(deck.userData.plinth,cameras.deck,.012);
  const volumeHit=bounds(volumeDial,cameras.deck,.009);
  const front=projectPoints([deck.localToWorld(new T.Vector3(-DECK_WIDTH/2,.052,DECK_DEPTH/2)),deck.localToWorld(new T.Vector3(DECK_WIDTH/2,.052,DECK_DEPTH/2))],cameras.deck);
  const back=projectPoints([deck.localToWorld(new T.Vector3(-DECK_WIDTH/2,.052,-DECK_DEPTH/2)),deck.localToWorld(new T.Vector3(DECK_WIDTH/2,.052,-DECK_DEPTH/2))],cameras.deck);
  const slope=Math.atan2((front[1][1]-front[0][1])*PLATE_H,front[1][0]-front[0][0])*180/Math.PI;
  if(canvas.value){
    const width=front[1][0]-front[0][0];
    const edgeSlope=i=>Math.atan2(front[i][0]-back[i][0],(front[i][1]-back[i][1])*PLATE_H)*180/Math.PI;
    canvas.value.dataset.deckFrontDegrees=slope.toFixed(6);canvas.value.dataset.eyeHeight=cameras.deck.position.y.toFixed(6);
    canvas.value.dataset.deckLeftDegrees=edgeSlope(0).toFixed(4);canvas.value.dataset.deckRightDegrees=edgeSlope(1).toFixed(4);
    canvas.value.dataset.deckRearRatio=((back[1][0]-back[0][0])/width).toFixed(5);
    canvas.value.dataset.deckLeftSpread=((-front[0][0]+back[0][0])/width).toFixed(5);
    canvas.value.dataset.deckRightSpread=((front[1][0]-back[1][0])/width).toFixed(5);
  }
  screenLayout=rectFromPoints(p,cameras.laptop,0,true);deckLayout=merge(deckRest,deckPlay);
  emit('layout',{screen:screenLayout,keyboard:k,deck:deckHit,arm:merge(rest,play),lamp:lampHit,pull:pullHit,volume:volumeHit,focalLamp:silhouetteBounds(lamp,cameras.lamp),focalDeck:deckLayout});
}
function updateLights(d){
  ambient.intensity=.42-.26*d;key.intensity=1.65-1.17*d;fill.intensity=.40-.28*d;rim.intensity=.30-.16*d;
  scene.environmentIntensity=.72-.52*d;bulb.intensity=.085*d;
  shade.emissiveIntensity=.58*d;shadeInner.emissiveIntensity=.37*d;shadeRim.emissiveIntensity=.12*d;irradiance.uniforms.power.value=d;
}
function draw(only=null){
  if(!renderer||!active||disposed||contextUnavailable||!cameras)return;
  const el=canvas.value;if(!el||!bufferWidth||!bufferHeight)return;
  // Use the dimensions of the actual allocated buffer, not a new CSS layout
  // measurement that may precede the ResizeObserver during an orientation change.
  const w=bufferWidth,h=bufferHeight;
  if(!only){renderer.setScissorTest(false);renderer.setViewport(0,0,w,h);renderer.clear();}
  renderer.setScissorTest(true);
  // Calibrated perspective crops reproduce the original photo composition;
  // each object uses its actual lens geometry rather than a flat billboard.
  for(const [name,cam] of Object.entries(cameras)){
    if(only&&!only.has(name))continue;
    const v=cam.userData.viewport;
    const x=(v.x-view.x)/view.w*w,y=(view.y+view.h-v.y-v.h)/view.h*h;
    const vw=v.w/view.w*w,vh=v.h/view.h*h;
    renderer.setViewport(x,y,vw,vh);renderer.setScissor(x,y,vw,vh);
    // With a retained buffer, a spinning record updates only its own crop.
    // Do not clear/redraw the otherwise stationary laptop on every spin frame.
    if(only)renderer.clear();
    renderer.render(scene,cam);
  }
  renderer.setScissorTest(false);
  // Layout alone is not readiness: the backing store must have drawn all
  // three objects successfully before the projected DOM screen can appear.
  if(!ready.value&&!renderer.getContext().isContextLost()){
    ready.value=true;emit('ready',true);
  }
}
function refreshDeckVisibility(){
  deckOffscreen=false;
  if(!props.focused||!deckLayout||!canvas.value)return;
  const r=canvas.value.getBoundingClientRect();
  const x=r.left+(deckLayout.x-view.x)/view.w*r.width,y=r.top+(deckLayout.y-view.y)/view.h*r.height;
  const right=x+deckLayout.w/view.w*r.width,bottom=y+deckLayout.h/view.h*r.height;
  deckOffscreen=right<0||bottom<0||x>innerWidth||y>innerHeight;
}
function spinning(){return props.playing&&!reduced()&&!deckOffscreen;}
function tick(now){
  raf=0;if(!active||disposed||contextUnavailable||!renderer||!cameras)return;
  const lightChanged=!!lightTween,armChanged=!!armTween;
  if(lightTween){const t=clamp((now-lightTween.start)/1500);lightAmount=lightTween.from+(lightTween.to-lightTween.from)*smooth(t);if(t===1)lightTween=null;}
  if(armTween){const t=clamp((now-armTween.start)/700);armAmount=armTween.from+(armTween.to-armTween.from)*smooth(t);if(t===1)armTween=null;}
  updateVolumePose();
  const dt=last?Math.min(.025,(now-last)/1000):1/60;
  const oldCord=cordAmount,oldSide=cordSide;
  const cordMoving=advanceCord(dt),keysMoving=advanceKeyboard(now,dt);
  const cordChanged=oldCord!==cordAmount||oldSide!==cordSide;
  updateLights(lightAmount);arm.rotation.y=ARM_SWING*armAmount;arm.position.y=ARM_HEIGHT+.004*Math.sin(Math.PI*armAmount);
  if(props.focused&&!props.focusSettled)refreshDeckVisibility();
  else if(!props.focused)deckOffscreen=false;
  if(spinning()&&last)rotor.rotation.y-=Math.min(.067,(now-last)/1000)*Math.PI*2/1.8;
  last=now;
  if(fullDirty||lightChanged||cordChanged){draw();fullDirty=false;deckDirty=false;lastPaint=now;}
  else{
    const changed=new Set();
    if(keysMoving)changed.add('laptop');
    if(deckDirty||armChanged||spinning()&&now-lastPaint>=30){changed.add('deck');deckDirty=false;lastPaint=now;}
    if(changed.size)draw(changed);
  }
  const monitorDeck=props.playing&&!reduced()&&props.focused&&!props.focusSettled;
  if(lightTween||armTween||cordMoving||keysMoving||spinning()||monitorDeck)raf=requestAnimationFrame(tick);else last=0;
}
function schedule(full=true){
  if(full!==false)fullDirty=true;
  if(!raf&&active&&!disposed&&!contextUnavailable&&renderer&&cameras){last=0;lastPaint=0;raf=requestAnimationFrame(tick);}
}
watch(()=>props.dark,v=>{if(!renderer)return;lightTween=reduced()?null:{from:lightAmount,to:v?1:0,start:performance.now()};if(reduced())lightAmount=v?1:0;schedule();});
watch(()=>props.playing,v=>{if(!renderer)return;armTween=reduced()?null:{from:armAmount,to:v?1:0,start:performance.now()};if(reduced())armAmount=v?1:0;deckDirty=true;schedule(false);});
watch(()=>[props.pull,props.pullSide,props.pulling],()=>schedule());
watch(()=>props.volume,()=>{deckDirty=true;schedule(false);});
watch(()=>props.focused,()=>{resize();schedule(false);});
watch(()=>props.focusSettled,()=>{refreshDeckVisibility();schedule(false);});
let resize=()=>{},bufferWidth=0,bufferHeight=0,bufferDpr=0,bufferAllocations=0;
function contextLost(event){event.preventDefault();contextUnavailable=true;cancelAnimationFrame(raf);raf=0;ready.value=false;emit('ready',false);}
function contextRestored(){
  contextUnavailable=false;bufferWidth=bufferHeight=0;
  if(scene&&renderer){env?.dispose();const pmrem=new T.PMREMGenerator(renderer),studio=new RoomEnvironment();env=pmrem.fromScene(studio,.04);studio.dispose();pmrem.dispose();scene.environment=env.texture;}
  resize();schedule();
}
function renderDensity(w,h){
  const mobile=innerWidth<768||matchMedia('(pointer:coarse)').matches;
  const base=mobile?Math.min(2,Math.max(1.5,devicePixelRatio||1)):2.75;
  if(!props.focused||!screenLayout)return base;
  const sw=w/view.w*screenLayout.w,sh=h/view.h*screenLayout.h;
  const zoom=Math.max(1,Math.min(innerWidth*.86/sw,innerHeight*.77/sh));
  const gl=renderer.getContext(),maxSide=Math.min(renderer.capabilities.maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  // Allocate the close-up quality once, before the CSS camera moves. The
  // renderer stays at that density until the return finishes; no per-frame
  // framebuffer resizing or CSS magnification of an undersampled texture.
  const budget=mobile?2800000:Math.max(6500000,w*h*base*base);
  const desired=Math.max(base,zoom*Math.min(mobile?2:2.5,devicePixelRatio||1));
  const cap=Math.min(Math.sqrt(budget/(w*h)),maxSide/w,maxSide/h);
  return Math.max(.5,Math.floor(Math.min(desired,cap)*4)/4);
}
onMounted(async()=>{
  try{renderer=new T.WebGLRenderer({canvas:canvas.value,alpha:true,antialias:true,preserveDrawingBuffer:true,powerPreference:'low-power'});}catch{return;}
  renderer.setClearColor(0x000000,0);renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1;
  renderer.autoClear=false;
  canvas.value.addEventListener('webglcontextlost',contextLost);
  canvas.value.addEventListener('webglcontextrestored',contextRestored);
  // CC0 PBR micro-surface maps, reused from the existing local material
  // library. They contain no baked illumination or object photographs.
  const loader=new T.TextureLoader();
  const inputs={fabricAlbedo:fabricAlbedoUrl,fabricNormal:fabricNormalUrl,fabricRough:fabricRoughUrl,
    metalNormal:metalNormalUrl,metalRough:metalRoughUrl,plasticNormal:plasticNormalUrl,plasticRough:plasticRoughUrl};
  const loaded=await Promise.allSettled(Object.entries(inputs).map(async([name,url])=>{
    const t=await loader.loadAsync(url);t.wrapS=t.wrapT=T.RepeatWrapping;
    t.repeat.set(name.startsWith('fabric')?1.7:1.3,name.startsWith('fabric')?1.2:1.3);
    t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    if(name==='fabricAlbedo')t.colorSpace=T.SRGBColorSpace;
    return [name,t];
  }));
  if(disposed){for(const x of loaded)if(x.status==='fulfilled')x.value[1].dispose();return;}
  maps=Object.fromEntries(loaded.filter(x=>x.status==='fulfilled').map(x=>x.value));
  scene=new T.Scene();
  const pmrem=new T.PMREMGenerator(renderer),studio=new RoomEnvironment();env=pmrem.fromScene(studio,.04);studio.dispose();pmrem.dispose();scene.environment=env.texture;
  ambient=new T.HemisphereLight(0xffffff,0x858585,.65);scene.add(ambient);
  key=new T.DirectionalLight(0xffffff,1.65);key.position.set(-2,4,3);scene.add(key);
  fill=new T.DirectionalLight(0xffffff,.50);fill.position.set(3,1,4);scene.add(fill);
  rim=new T.DirectionalLight(0xffffff,.38);rim.position.set(-1,2,-3);scene.add(rim);
  const lamp=createLamp(),laptop=createLaptop(),deck=createTurntable();
  lamp.parent.traverse(o=>o.layers.set(1));laptop.group.traverse(o=>o.layers.set(2));deck.traverse(o=>o.layers.set(3));
  for(const light of [ambient,key,fill,rim,bulb])light.layers.enableAll();
  scene.updateMatrixWorld(true);
  // Reference-calibrated eye height and pitch, all objects head-on (no yaw/roll).
  // The deck uses the off-axis lens geometry of the measured reference.
  cameras={
    lamp:makeCamera(views.lamp,lamp.localToWorld(new T.Vector3(0,.86,0)),COMMON_ELEVATION,COMMON_DISTANCE,views.lamp.h*PLATE_H,1),
    laptop:makeCamera(views.laptop,laptop.panel.getWorldPosition(new T.Vector3()),COMMON_ELEVATION,COMMON_DISTANCE,views.laptop.h*PLATE_H,2),
    deck:makeCamera(views.deck,deck.localToWorld(new T.Vector3(0,.036,0)),COMMON_ELEVATION,COMMON_DISTANCE,views.deck.h*PLATE_H,3),
  };
  calibrateDeckAxis(cameras.deck,deck);
  tightenCameraDepth(cameras.lamp,lamp.parent);
  tightenCameraDepth(cameras.laptop,laptop.group);
  tightenCameraDepth(cameras.deck,deck);
  canvas.value.dataset.depthClips=Object.values(cameras).map(c=>`${c.near.toFixed(3)}:${c.far.toFixed(3)}`).join(',');
  const floorY=.711;
  const supports=[
    [cameras.lamp,lamp.localToWorld(new T.Vector3(0,0,.288))],
    [cameras.laptop,laptop.group.localToWorld(new T.Vector3(0,.001,.095))],
    [cameras.deck,deck.localToWorld(new T.Vector3(0,0,.099))],
  ];
  for(const [cam,point] of supports){
    const y=projectPoints([point],cam)[0][1];cam.userData.viewport.y+=floorY-y;
  }
  arm.rotation.y=ARM_SWING*armAmount;arm.position.y=ARM_HEIGHT+.004*Math.sin(Math.PI*armAmount);updateLights(lightAmount);layout(lamp,laptop,deck);
  resize=()=>{
    const el=canvas.value;if(!el||!el.clientWidth||!el.clientHeight||disposed||contextUnavailable)return;
    const w=el.clientWidth,h=el.clientHeight,density=renderDensity(w,h);
    refreshDeckVisibility();
    if(w===bufferWidth&&h===bufferHeight&&density===bufferDpr)return;
    bufferWidth=w;bufferHeight=h;bufferDpr=density;
    // A single backing-store allocation, then a synchronous render. Focused
    // CSS camera zoom never reallocates or briefly clears the WebGL canvas.
    renderer.setDrawingBufferSize(w,h,density);
    el.dataset.bufferAllocations=String(++bufferAllocations);el.dataset.bufferDpr=String(density);
    draw();fullDirty=false;deckDirty=false;
  };
  observer=new ResizeObserver(resize);observer.observe(canvas.value);window.addEventListener('resize',resize);resize();
  window.addEventListener('keydown',keyDown,true);window.addEventListener('keyup',keyUp,true);window.addEventListener('blur',releaseKeys);schedule();
});
onActivated(()=>{active=true;lightAmount=props.dark?1:0;armAmount=props.playing?1:0;resize();schedule();});
onDeactivated(()=>{active=false;releaseKeys();cancelAnimationFrame(raf);raf=0;});
onBeforeUnmount(()=>{disposed=true;cancelAnimationFrame(raf);observer?.disconnect();window.removeEventListener('resize',resize);canvas.value?.removeEventListener('webglcontextlost',contextLost);canvas.value?.removeEventListener('webglcontextrestored',contextRestored);window.removeEventListener('keydown',keyDown,true);window.removeEventListener('keyup',keyUp,true);window.removeEventListener('blur',releaseKeys);scene?.traverse(o=>{o.geometry?.dispose();for(const m of [].concat(o.material||[])){m.map?.dispose();m.anisotropyMap?.dispose();m.dispose();}});for(const t of Object.values(maps))t.dispose();env?.dispose();renderer?.dispose();renderer?.forceContextLoss();});
</script>
<template><canvas ref="canvas" class="hardware-render" :class="{'is-rendered':ready}" aria-hidden="true"></canvas></template>
<style scoped>
.hardware-render:not(.is-rendered){visibility:hidden;}
.hardware-render{position:absolute;left:8%;top:2.5%;width:140%;height:82%;pointer-events:none;display:block;backface-visibility:hidden;}
</style>
