<script setup>
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const props = defineProps({ dark: Boolean });
const canvas = ref(null);
const ready = ref(false);
let renderer, scene, camera, environment, observer, frame = 0, disposed = false, active = true;
let amount = props.dark ? 1 : 0;
let draw = () => {};
let updateLight = () => {};
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Same curve used by the photographed objects and the room surface.
function ease(x) {
  let t=x;
  for(let i=0;i<5;i++){
    const u=1-t;
    const v=3*u*u*t*.45+3*u*t*t*.25+t*t*t-x;
    const d=3*u*u*.45+6*u*t*(.25-.45)+3*t*t*(1-.25);
    t=Math.max(0,Math.min(1,t-v/Math.max(.001,d)));
  }
  return 3*(1-t)*t*t+t*t*t;
}
function changeLight(target) {
  cancelAnimationFrame(frame);
  const from=amount, start=performance.now();
  const step=now=>{
    if(!active||disposed)return;
    const progress=reduced()?1:Math.min(1,(now-start)/1500);
    amount=from+(target-from)*ease(progress);
    updateLight(amount);draw();
    if(progress<1)frame=requestAnimationFrame(step);
  };
  frame=requestAnimationFrame(step);
}
watch(()=>props.dark,v=>changeLight(v?1:0));

function lathe(profile, material, segments=128) {
  const mesh=new T.Mesh(new T.LatheGeometry(profile.map(p=>new T.Vector2(...p)),segments),material);
  mesh.castShadow=true;mesh.receiveShadow=true;scene.add(mesh);return mesh;
}
function mesh(geometry, material, pos) {
  const m=new T.Mesh(geometry,material);m.position.set(...pos);m.castShadow=true;
  m.receiveShadow=true;scene.add(m);return m;
}
onMounted(()=>{
  if(!canvas.value)return;
  try{
    renderer=new T.WebGLRenderer({canvas:canvas.value,alpha:true,antialias:true,powerPreference:'low-power'});
  }catch{return;}
  renderer.setClearColor(0x000000,0);
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.0;
  renderer.shadowMap.enabled=false;
  renderer.shadowMap.type=T.PCFShadowMap;
  scene=new T.Scene();
  camera=new T.OrthographicCamera(-1,1,1,-1,.1,20);
  camera.position.set(0,2.42,6);camera.lookAt(0,.85,0);

  // Geometric primitives, not a photograph or baked lighting texture.
  const fabric=new T.MeshPhysicalMaterial({color:0xc8c8c8,roughness:.86,metalness:0,side:T.DoubleSide,emissive:0xffffff,emissiveIntensity:0});
  fabric.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 fabricPosition;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nfabricPosition=position;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 fabricPosition;')
      .replace('#include <color_fragment>','#include <color_fragment>\nfloat weave=sin(fabricPosition.y*1800.)*sin(atan(fabricPosition.z,fabricPosition.x)*500.); diffuseColor.rgb*=.986+.014*weave;')
      .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance*=mix(1.12,.58,smoothstep(.95,1.72,fabricPosition.y));');
  };
  const rim=new T.MeshStandardMaterial({color:0xbcbcbc,roughness:.76,emissive:0xffffff,emissiveIntensity:0});
  const shell=new T.MeshPhysicalMaterial({color:0xbebebe,roughness:.39,metalness:.05,clearcoat:.12,clearcoatRoughness:.4});
  const metal=new T.MeshStandardMaterial({color:0xb5b5b5,roughness:.23,metalness:.83});
  const detail=new T.MeshStandardMaterial({color:0x888888,roughness:.39,metalness:.25});
  const pmrem=new T.PMREMGenerator(renderer);
  const studio=new RoomEnvironment();
  environment=pmrem.fromScene(studio,.04);
  scene.environment=environment.texture;
  studio.dispose();pmrem.dispose();

  lathe([[0,.02],[.327,.02],[.352,.026],[.366,.04],[.37,.065],[.37,.178],[.363,.196],[.348,.21],[.09,.21],[0,.21]],shell);
  mesh(new T.CylinderGeometry(.043,.043,.78,64),metal,[0,.59,0]);
  mesh(new T.CylinderGeometry(.063,.063,.025,64),detail,[0,.222,0]);
  lathe([[.465,.94],[.474,.946],[.473,.967],[.329,1.705],[.321,1.721],[.31,1.721],[.305,1.704],[.455,.963],[.455,.945],[.465,.94]],fabric);
  for(const [radius,y] of [[.466,.951],[.315,1.713]]){
    const ring=mesh(new T.TorusGeometry(radius,.008,12,128),rim,[0,y,0]);ring.rotation.x=Math.PI/2;
  }
  mesh(new T.CylinderGeometry(.09,.09,.1,48),metal,[0,1.02,0]);
  const button=mesh(new T.CylinderGeometry(.038,.038,.012,48),detail,[0,.112,.367]);button.rotation.x=Math.PI/2;
  const inset=mesh(new T.CylinderGeometry(.032,.032,.009,48),shell,[0,.112,.375]);inset.rotation.x=Math.PI/2;

  const ambient=new T.HemisphereLight(0xffffff,0x858585,1.25);scene.add(ambient);
  const key=new T.DirectionalLight(0xffffff,1.5);key.position.set(-3,5,4);key.castShadow=false;
  key.shadow.mapSize.set(768,768);key.shadow.camera.left=-1.8;key.shadow.camera.right=1.8;
  key.shadow.camera.top=1.8;key.shadow.camera.bottom=-1.8;key.shadow.normalBias=.012;
  key.shadow.radius=3;key.target.position.set(0,.3,0);scene.add(key,key.target);
  const fill=new T.DirectionalLight(0xffffff,.75);fill.position.set(3,1,3);scene.add(fill);
  const bulb=new T.PointLight(0xffffff,0,4,2);bulb.position.set(0,.98,0);scene.add(bulb);
  // Irradiance on the floor is derived from the same bulb with inverse-
  // square distance and the surface-normal cosine term. It adds light only.
  const irradiance=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{power:{value:0}},
    vertexShader:'varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec2 p;uniform float power;void main(){float r2=dot(p,p);float h=.82;float d2=r2+h*h;float e=h/pow(d2,1.5);float edge=1.-smoothstep(.52,1.34,sqrt(r2));float light=clamp(power*e*.31*edge,0.,.65);gl_FragColor=vec4(1.,1.,1.,light);}'});
  const pool=new T.Mesh(new T.PlaneGeometry(2.9,2.9),irradiance);pool.rotation.x=-Math.PI/2;pool.position.y=.001;pool.renderOrder=0;scene.add(pool);
  // Approximate diffuse contact occlusion for the rounded base. Unlike a
  // hard directional shadow it has a soft penumbra and no cut geometry edge.
  const floorMat=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{opacity:{value:.4}},
    vertexShader:'varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec2 p;uniform float opacity;void main(){float r=length(vec2(p.x-.045,p.y));float d=max(r-.29,0.);float ao=exp(-d*d/.025)*(1.-smoothstep(.47,.78,r));gl_FragColor=vec4(0.,0.,0.,ao*opacity);}'});
  const floor=new T.Mesh(new T.PlaneGeometry(1.6,1.6),floorMat);floor.rotation.x=-Math.PI/2;floor.position.y=.004;floor.renderOrder=1;scene.add(floor);
  updateLight=d=>{
    ambient.intensity=.65-.22*d;key.intensity=1.65-.80*d;fill.intensity=.60-.25*d;
    scene.environmentIntensity=.48-.18*d;
    bulb.intensity=2.8*d;fabric.emissiveIntensity=.38*d;rim.emissiveIntensity=.08*d;
    irradiance.uniforms.power.value=d;floorMat.uniforms.opacity.value=.48-.18*d;
  };
  draw=()=>{if(renderer&&!disposed&&active)renderer.render(scene,camera);};
  const resize=()=>{
    const el=canvas.value;if(!el||!el.clientWidth||!el.clientHeight||disposed)return;
    const w=el.clientWidth,h=el.clientHeight,aspect=w/h,v=2.62;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2.5));
    renderer.setSize(w,h,false);
    camera.left=-v*aspect*.5;camera.right=v*aspect*.5;camera.top=v*.5;camera.bottom=-v*.5;camera.updateProjectionMatrix();draw();
  };
  observer=new ResizeObserver(resize);observer.observe(canvas.value);
  amount=props.dark?1:0;updateLight(amount);resize();ready.value=true;
});
onActivated(()=>{active=true;amount=props.dark?1:0;updateLight(amount);draw();});
onDeactivated(()=>{active=false;cancelAnimationFrame(frame);});
onBeforeUnmount(()=>{
  disposed=true;cancelAnimationFrame(frame);observer?.disconnect();
  scene?.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
  environment?.dispose();renderer?.dispose();renderer?.forceContextLoss();
});
</script>
<template>
  <div class="real-lamp" :class="{'is-rendered':ready}" aria-hidden="true">
    <canvas ref="canvas" class="real-lamp-canvas" />
    <div v-if="!ready" class="lamp-fallback"><i></i><b></b><em></em></div>
  </div>
</template>
<style scoped>
.real-lamp{position:absolute;pointer-events:none;}
.real-lamp-canvas{display:block;width:100%;height:100%;pointer-events:none;}
.lamp-fallback{position:absolute;inset:0;pointer-events:none;}
.lamp-fallback i{position:absolute;left:26%;top:10%;width:48%;height:45%;background:linear-gradient(100deg,#ddd,#aaa,#eee);clip-path:polygon(17% 0,83% 0,100% 100%,0 100%)}
.lamp-fallback b{position:absolute;left:48%;top:55%;width:4%;height:25%;background:linear-gradient(90deg,#777,#ddd,#777)}
.lamp-fallback em{position:absolute;top:79%;left:32%;width:36%;height:12%;border-radius:50%;background:linear-gradient(#ccc,#aaa)}
</style>
