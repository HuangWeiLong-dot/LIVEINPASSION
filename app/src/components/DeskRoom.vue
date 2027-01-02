<script setup>
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import RecordPicker from './RecordPicker.vue';
import DeskHardware3D from './DeskHardware3D.vue';
import { useMusicPlayer } from '../composables/useMusicPlayer.js';
import { useTheme } from '../composables/useTheme.js';
import { useBrandOverlay } from '../composables/useBrandOverlay.js';
import { BRAND_PHRASES, BRAND_WORDMARK } from '../data/brandPhrases.js';

const props = defineProps({ workspaceActive: Boolean, workspaceReady: Boolean });
const emit = defineEmits(['open-workspace', 'close-workspace']);
const workspaceScreen = ref(null);
const laptopHit = ref(null);
const activeProject = ref(0);
const workspaceSection=ref('projects');
const workstationPages=['projects','guide','credits'];
const guide=[
  {key:'LIVEINPASSION',text:'A personal archive of memory, thought, photography and life.'},
  {key:'RIGHT CLICK',text:'Open the navigation wheel; on mobile, use the menu.'},
  {key:'WHEEL / ARROWS',text:'Choose a destination; click or Enter to open.'},
  {key:'ROOM',text:'Pull the cord for light. Explore the board, deck and laptop.'},
  {key:'ESC',text:'Close the navigator or focused view.'},
];
const credits=[
  {key:'PHOTOGRAPHY',text:'Most photographs were taken by Vincent Waylon Huang. Selected works by friends appear with their permission.'},
  {key:'WRITING',text:'The original texts, including Echoes and Reverie, are written by Vincent.'},
  {key:'DESIGN',text:'Visual concepts, interfaces and scenes are designed by Vincent, with AI-assisted development.'},
  {key:'MATERIALS',text:'CC0 surface maps: Poly Haven and ambientCG. Room design inspired by Gabriel Morais.'},
  {key:'MUSIC & ART',text:'Music and record artwork belong to their respective rights holders. No redistribution.'},
];
const referenceSites=[
  'https://www.uixmat.dev/','https://wndws.space/','https://jorgerieraflores.com/',
  'https://zakaullahwaheed.com/','https://oumahi.art/','https://gabrielmorais.work/',
  'https://runout.ooo/','https://hmongouachon.com/','https://zirconia.mesenka.com/',
  'https://vivmgmt.com/','https://dianedesclaux.com/','https://mms.inherited.band/',
  'https://www.awwwards.com/',
];
const domain=url=>new URL(url).hostname.replace(/^www\./,'');
const creditScroll=ref(null);
function switchWorkspaceSection(section){workspaceSection.value=section;nextTick(()=>workspaceScreen.value?.focus({preventScroll:true}));}
const hardwareLayout=ref(null),hardwareReady=ref(false);
function rectStyle(rect){return rect?{left:rect.x*100+'%',top:rect.y*100+'%',width:rect.w*100+'%',height:rect.h*100+'%',right:'auto',bottom:'auto',...(rect.clipPath?{clipPath:rect.clipPath}:{})}:{};}
const workspaceEntered = ref(false);
const workspaceBooting=ref(false),bootHandoff=ref(false),bootCount=ref(0),bootLog=ref(null);
let bootTimer=0;
const projects = [
  { name: 'InputA', field: 'Language', href: 'https://github.com/HuangWeiLong-dot/InputA' },
  { name: 'Psyche', field: 'Psychology', href: 'https://huangweilong-dot.github.io/Analysis/' },
  { name: 'Lumen Frame', field: 'Cinema', href: 'https://lumenframe.cc/' },
  { name: 'LLS', field: 'Life logging', href: 'https://github.com/HuangWeiLong-dot/LIFELOGGING-SYSTEM' },
];
const bootLines=[
  ['','LIVEINPASSION / WORKSTATION'],
  ['>','open local archive'],
  ['OK','Display connected'],
  ['OK',`Project index: ${projects.length} entries`],
  ['OK',`Navigation guide: ${guide.length} entries`],
  ['OK',`Credits: ${credits.length} attribution entries`],
  ['OK',`Reference index: ${referenceSites.length} links`],
  ['OK','Keyboard navigation enabled'],
  ['>','Opening project index...'],
];
function stopBoot(){clearTimeout(bootTimer);bootTimer=0;workspaceBooting.value=false;bootHandoff.value=false;bootCount.value=0;}
function startBoot(){
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  workspaceBooting.value=true;bootCount.value=1;
  const tick=async()=>{
    if(!props.workspaceReady||!props.workspaceActive||!workspaceBooting.value)return;
    if(bootCount.value===bootLines.length){
      bootHandoff.value=true;
      bootTimer=window.setTimeout(()=>{stopBoot();nextTick(()=>workspaceScreen.value?.focus({preventScroll:true}));},410);
      return;
    }
    bootCount.value++;
    await nextTick();
    if(bootLog.value)bootLog.value.scrollTo({top:bootLog.value.scrollHeight,behavior:'smooth'});
    bootTimer=window.setTimeout(tick,bootCount.value===bootLines.length?220:145);
  };
  bootTimer=window.setTimeout(tick,170);
}
onBeforeUnmount(stopBoot);
watch(() => props.workspaceReady, async ready => {
  if (!ready) { if(workspaceBooting.value){stopBoot();workspaceEntered.value=false;} return; }
  await nextTick();
  workspaceScreen.value?.focus({ preventScroll: true });
});
watch(() => props.workspaceActive, active => {
  stopBoot();workspaceEntered.value = false;
  if (active) {activeProject.value=0;workspaceSection.value='projects';}
  else laptopHit.value?.focus({ preventScroll: true });
});
function enterWorkspace() {
  if (!props.workspaceReady || workspaceEntered.value) return;
  workspaceEntered.value = true;startBoot();
  nextTick(() => workspaceScreen.value?.focus({ preventScroll: true }));
}
function handleWorkspaceKey(e) {
  if (!props.workspaceReady) return;
  if (!workspaceEntered.value) {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); enterWorkspace(); }
    return;
  }
  if(workspaceBooting.value){if(e.key!=='Escape'){e.preventDefault();e.stopPropagation();}return;}
  if (e.key==='ArrowLeft'||e.key==='ArrowRight') {
    e.preventDefault();e.stopPropagation();
    const step=e.key==='ArrowRight'?1:-1;
    const i=workstationPages.indexOf(workspaceSection.value);
    switchWorkspaceSection(workstationPages[(i+step+workstationPages.length)%workstationPages.length]);
  } else if (e.key==='ArrowDown'||e.key==='ArrowUp') {
    if(workspaceSection.value==='credits'){e.preventDefault();e.stopPropagation();creditScroll.value?.scrollBy({top:(e.key==='ArrowDown'?1:-1)*36,behavior:'smooth'});return;}
    if(workspaceSection.value!=='projects')return;
    e.preventDefault();e.stopPropagation();
    activeProject.value=(activeProject.value+(e.key==='ArrowDown'?1:-1)+projects.length)%projects.length;
    workspaceScreen.value?.focus({preventScroll:true});
  } else if (e.key === 'Enter' && e.target === workspaceScreen.value && workspaceSection.value==='projects') {
    e.preventDefault();e.stopPropagation();
    workspaceScreen.value?.querySelectorAll('.workspace-project')[activeProject.value]?.click();
  }
}
const { isDark, toggle } = useTheme();
const pullAmount=ref(0),pullSide=ref(0),pulling=ref(false);
let activePull=null,pulseTimer=0;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function resetCord(){pullAmount.value=0;pullSide.value=0;pulling.value=false;}
function pulseCord(){
  if(pulseTimer||activePull)return;
  pullAmount.value=.78;
  pulseTimer=window.setTimeout(()=>{pulseTimer=0;toggle();resetCord();},140);
}
function beginPull(e){
  if((e.button!==0&&e.pointerType==='mouse')||!e.isPrimary||activePull||!hardwareReady.value)return;
  if(pulseTimer){clearTimeout(pulseTimer);pulseTimer=0;}
  const rect=e.currentTarget.getBoundingClientRect();
  activePull={id:e.pointerId,x:e.clientX,y:e.clientY,travel:clamp(rect.height*.55,18,58),peak:0,moved:0};
  resetCord();pulling.value=true;e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();
}
function movePull(e){
  if(!activePull||e.pointerId!==activePull.id)return;
  const dx=e.clientX-activePull.x,dy=e.clientY-activePull.y;
  activePull.moved=Math.max(activePull.moved,Math.hypot(dx,dy));
  pullAmount.value=clamp(dy/activePull.travel,0,1);pullSide.value=clamp(dx/Math.max(17,activePull.travel),-1,1);
  activePull.peak=Math.max(activePull.peak,pullAmount.value);e.preventDefault();
}
function endPull(e,cancelled=false){
  if(!activePull||e.pointerId!==activePull.id)return;
  const pull=activePull;activePull=null;resetCord();
  if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
  if(cancelled)return;
  if(pull.peak>=.48)toggle();
  else if(pull.moved<=3)pulseCord();
}
function keyboardPull(e){if(e.detail===0)pulseCord();}
onBeforeUnmount(()=>{if(pulseTimer)clearTimeout(pulseTimer);activePull=null;resetCord();});
const { wordmarkOn, refreshMode, wordmarkText } = useBrandOverlay();
const picker = ref(null);
const { isPlaying, togglePlay,volume,updateVolume } = useMusicPlayer();
let volumeDrag=null;
const adjustVolume=value=>updateVolume(Math.round(clamp(value,0,1)*100)/100);
function beginVolume(e){
  if((e.pointerType==='mouse'&&e.button!==0)||!e.isPrimary||volumeDrag)return;
  volumeDrag={id:e.pointerId,y:e.clientY,initial:volume.value};
  e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();
}
function moveVolume(e){
  if(!volumeDrag||e.pointerId!==volumeDrag.id)return;
  adjustVolume(volumeDrag.initial+(volumeDrag.y-e.clientY)/120);e.preventDefault();
}
function endVolume(e){
  if(!volumeDrag||e.pointerId!==volumeDrag.id)return;
  volumeDrag=null;if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
}
function wheelVolume(e){if(e.deltaY)adjustVolume(volume.value+(e.deltaY<0?.04:-.04));}
function keyVolume(e){
  const delta={ArrowUp:.05,ArrowRight:.05,ArrowDown:-.05,ArrowLeft:-.05,PageUp:.10,PageDown:-.10}[e.key];
  if(delta==null&&e.key!=='Home'&&e.key!=='End')return;
  e.preventDefault();e.stopPropagation();adjustVolume(e.key==='Home'?0:e.key==='End'?1:volume.value+delta);
}
const started = ref(isPlaying.value);
watch(isPlaying, playing => { if (playing) started.value = true; });
</script>

<template>
  <div class="room" :class="{ night: isDark, intro: !refreshMode, 'workspace-active':workspaceActive }">
    <!-- Coordinates in the original 3840 × 1268 night photograph. Keep
         the objects, not the reflected light from their old neighbours. -->
    <div class="wall">
      <h1 class="home-wordmark" :class="{ 'is-question': wordmarkText !== 'LIVEINPASSION' }" :style="{ opacity: wordmarkOn ? 1 : 0 }">{{ wordmarkText }}</h1>
    </div>
    <button v-if="workspaceActive" class="workspace-exit" type="button" tabindex="-1" aria-label="Return to room" @click.stop="emit('close-workspace')"></button>
    <!-- Composite each exposure on its own opaque ground before blending. -->
    <div class="props" :class="{ playing: isPlaying, loaded: started }">
      <div class="plate physical-objects" aria-hidden="true">
        <DeskHardware3D :dark="isDark" :playing="isPlaying" :focused="workspaceActive" :focus-settled="workspaceReady" :pull="pullAmount" :pull-side="pullSide" :pulling="pulling" :volume="volume"
          @layout="hardwareLayout=$event" @ready="hardwareReady=$event" />
      </div>
      <div class="plate controls-plate" :class="{'hardware-ready':hardwareReady && hardwareLayout}" :inert="!hardwareReady || !hardwareLayout">
        <span class="screen-anchor" :style="rectStyle(hardwareLayout?.screen)" aria-hidden="true"></span>
        <span v-if="hardwareLayout?.focalLamp" class="prop-focal lamp-focal" :style="rectStyle(hardwareLayout.focalLamp)" aria-hidden="true"></span>
        <span v-if="hardwareLayout?.focalDeck" class="prop-focal deck-focal" :style="rectStyle(hardwareLayout.focalDeck)" aria-hidden="true"></span>
        <button v-if="!workspaceActive" class="screen-hit" data-cursor-contrast="light" :style="rectStyle(hardwareLayout?.screen)" type="button" aria-label="Open personal workstation from screen" @click.stop="emit('open-workspace')"></button>
        <button ref="laptopHit" class="laptop-hit" :style="rectStyle(hardwareLayout?.keyboard)" type="button" aria-label="Open personal workstation" :aria-expanded="workspaceActive" @click.stop="emit('open-workspace')"></button>
        <span class="lamp" :style="rectStyle(hardwareLayout?.lamp)" aria-hidden="true"></span>
        <button v-if="hardwareReady && hardwareLayout?.pull" class="lamp-pull" :class="{'is-pulling':pulling}" :style="rectStyle(hardwareLayout.pull)" :aria-pressed="isDark" aria-label="Pull lamp cord to toggle illumination" type="button"
          @pointerdown.stop="beginPull" @pointermove.stop="movePull" @pointerup.stop="endPull" @pointercancel.stop="endPull($event,true)" @lostpointercapture="endPull($event,true)" @click.stop.prevent="keyboardPull"></button>
        <button class="deck" :style="rectStyle(hardwareLayout?.deck)" aria-label="Choose record" aria-haspopup="dialog" @click.stop="picker.open($event.currentTarget)"></button>
        <button v-if="hardwareReady && hardwareLayout?.volume" class="volume-dial" :style="rectStyle(hardwareLayout.volume)" type="button" role="slider" aria-label="Turntable volume" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(volume*100)" :aria-valuetext="Math.round(volume*100)+' percent'" data-playback-control
          @pointerdown.stop="beginVolume" @pointermove.stop="moveVolume" @pointerup.stop="endVolume" @pointercancel.stop="endVolume" @lostpointercapture="endVolume" @wheel.stop.prevent="wheelVolume" @keydown="keyVolume" @click.stop.prevent></button>
        <button class="tonearm-hit" :style="rectStyle(hardwareLayout?.arm)" type="button" data-playback-control :aria-label="isPlaying?'Pause record':'Play record'" :aria-pressed="isPlaying" @click.stop="togglePlay"></button>
      </div>
    </div>
    <div class="plate screen-layer" :class="{'hardware-ready':hardwareReady && hardwareLayout}" :inert="!hardwareReady || !hardwareLayout">
        <div ref="workspaceScreen" class="screen" data-cursor-contrast="light" :style="rectStyle(hardwareLayout?.screen)" :class="{'screen-workstation':workspaceActive,'screen-terminal':workspaceEntered&&workspaceReady,'screen-booting':workspaceBooting}" :aria-hidden="!workspaceActive" :tabindex="workspaceReady?0:-1" @keydown="handleWorkspaceKey" @click.stop="workspaceReady&&!workspaceEntered&&enterWorkspace()">
          <span class="screen-wordmark">LIVEINPASSION</span>
          <button v-if="workspaceReady&&!workspaceEntered" type="button" class="workspace-enter" @click.stop="enterWorkspace">ENTER</button>
          <div v-if="workspaceBooting" class="workspace-boot" :class="{'is-leaving':bootHandoff}" role="status" aria-live="polite">
            <div ref="bootLog" class="boot-log">
              <div v-for="([status,line],index) in bootLines.slice(0,bootCount)" :key="index" class="boot-line"><span v-if="status==='OK'" class="boot-status">[ OK ]</span><span v-else-if="status" class="boot-status">{{status}}</span><span>{{line}}</span></div>
              <span class="boot-caret" aria-hidden="true"></span>
            </div>
          </div>
          <div v-if="workspaceEntered&&(!workspaceBooting||bootHandoff)" class="workspace-terminal" :class="{'is-ready':workspaceReady,'is-arriving':bootHandoff}" :inert="workspaceBooting">
            <div class="workspace-header">
              <span>WORKSTATION</span>
              <div class="workspace-tabs" role="tablist" aria-label="Workstation pages">
                <button type="button" role="tab" :aria-selected="workspaceSection==='projects'" :class="{'is-active':workspaceSection==='projects'}" :data-cursor-contrast="workspaceSection==='projects'?'dark':'light'" @click.stop="switchWorkspaceSection('projects')">PROJECTS</button>
                <button type="button" role="tab" :aria-selected="workspaceSection==='guide'" :class="{'is-active':workspaceSection==='guide'}" :data-cursor-contrast="workspaceSection==='guide'?'dark':'light'" @click.stop="switchWorkspaceSection('guide')">GUIDE</button>
                <button type="button" role="tab" :aria-selected="workspaceSection==='credits'" :class="{'is-active':workspaceSection==='credits'}" :data-cursor-contrast="workspaceSection==='credits'?'dark':'light'" @click.stop="switchWorkspaceSection('credits')">CREDITS</button>
              </div>
            </div>
            <div v-if="workspaceSection==='projects'" class="workspace-list" role="tabpanel" aria-label="Projects">
              <a v-for="(project,index) in projects" :key="project.name" class="workspace-project"
                :class="{'is-selected':index===activeProject}" :data-cursor-contrast="index===activeProject?'dark':'light'" :href="project.href" target="_blank" rel="noopener noreferrer"
                :tabindex="workspaceReady?0:-1" @pointerenter="activeProject=index" @focus="activeProject=index"
                @click.stop="!workspaceReady && $event.preventDefault()">
                <span class="project-index">{{String(index+1).padStart(2,'0')}}</span><span>{{project.name}}</span><span class="project-field">{{project.field}}</span><span class="project-arrow" aria-hidden="true">↗</span>
              </a>
            </div>
            <div v-else-if="workspaceSection==='guide'" class="workspace-guide" role="tabpanel" aria-label="Website guide">
              <div v-for="item in guide" :key="item.key" class="guide-row"><span>{{item.key}}</span><span>{{item.text}}</span></div>
            </div>
            <div v-else ref="creditScroll" class="workspace-guide workspace-credits" role="tabpanel" aria-label="Credits" tabindex="0" @wheel.stop>
              <section class="credit-section">
                <h3>SOURCES &amp; ATTRIBUTION</h3>
                <div v-for="item in credits" :key="item.key" class="guide-row"><span>{{item.key}}</span><span>{{item.text}}</span></div>
              </section>
              <section class="credit-section">
                <h3>DESIGN REFERENCES</h3>
                <div class="credit-links"><a v-for="url in referenceSites" :key="url" :href="url" target="_blank" rel="noopener noreferrer" @click.stop>{{domain(url)}} ↗</a></div>
              </section>
              <section class="credit-section">
                <h3>OPENING / KINETIC TYPOGRAPHY</h3>
                <div class="credit-phrases"><span v-for="phrase in BRAND_PHRASES" :key="phrase">{{phrase.toUpperCase()}}</span></div>
                <div class="credit-end">→ {{BRAND_WORDMARK}}</div>
              </section>
            </div>
            <div class="workspace-footer"><span>{{workspaceSection==='projects'?'↑ ↓ SELECT · ← → PAGE · ENTER OPEN':'← → PAGE · ESC RETURN'}}</span><button type="button" :tabindex="workspaceReady?0:-1" @click.stop="emit('close-workspace')">ESC / RETURN</button></div>
          </div>
        </div>
    </div>
    <RecordPicker ref="picker" />
  </div>
</template>

<style scoped>
.room { position: fixed; inset: 0; overflow: hidden; color: #111; --fade: var(--room-fade, 1.5s cubic-bezier(.45,0,.25,1)); }
.wall, .props, img { position: absolute; inset: 0; }
.wall { z-index: 1; pointer-events: none; transform: var(--wall-view); }
.props { transform: var(--desk-view); visibility: var(--desk-visible); pointer-events: none; }
.night { color: white; }

h1 {
  position: absolute; top: 55%; left: 50%; margin: 0;
  transform: translate(-50%, -50%);
}
/* Move a narrow ink boundary across the glyphs. A uniform gray midpoint
   would make the entire question disappear against the changing wall. */
@supports (background-clip: text) {
  .wall .home-wordmark {
    background: linear-gradient(105deg, #fff 49%, #111 51%) 100% 50% / 300% 100% no-repeat;
    background-clip: text;
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    color: transparent;
    transition: background-position var(--fade);
  }
  .night .wall .home-wordmark { background-position: 0% 50%; }
}
img { display: block; width: 100%; max-width: none; user-select: none; }
/* All three crops share the reference projection. Offsets are in plate widths. */
.cutouts { position: absolute; pointer-events: none; }
.plate {
  --lamp-x: -15%;
  --deck-x: 46%;
  --lamp-center: calc(48.91% + var(--lamp-x));
  --laptop-x: 34.522%;
  position: absolute; left: 50%; --plate-top: 92%; top: var(--plate-top); --plate-width: min(74vw, 116svh); width: var(--plate-width);
  aspect-ratio: 2688/1520; transform: translate(-76.835%, -70.96%);
}
.intro .plate { --plate-width: min(74vw, 104svh); }
.physical-objects{z-index:1;pointer-events:none;}
.controls-plate{z-index:2;}
.prop-focal{position:absolute;pointer-events:none;}
.controls-plate:not(.hardware-ready),.screen-layer:not(.hardware-ready){visibility:hidden;pointer-events:none;}
/* Native layout size follows the same optical projection as the WebGL desk. No scaled raster text layer. */
.screen-layer{z-index:3;pointer-events:none;visibility:var(--desk-visible);left:calc(50% + var(--desk-x,0px));top:calc(50% + (var(--plate-top) - 50%) * var(--desk-scale,1) + var(--desk-y,0px));width:calc(var(--plate-width) * var(--desk-scale,1));}
.screen,.screen-anchor {
  position: absolute; left: calc(29.581% + var(--laptop-x)); top: 25.714%;
  width: 25.465%; height: 26.128%;
}
.screen {
  display: grid; place-items: center;
  background: linear-gradient(130deg,#292929,#090909 62%); color: #eee;
  font: 600 calc(min(1.7vw,2svh) * var(--desk-scale,1))/1 Oswald,sans-serif; letter-spacing: .13em;
  clip-path: polygon(.4% 0,99.2% 0,100% 100%,0 100%);
}
/* The terminal stays clipped to the physical display through the camera move. */
.screen-hit {left:calc(29.581% + var(--laptop-x));top:25.714%;width:25.465%;height:26.128%;z-index:4;touch-action:manipulation;clip-path:polygon(.4% 0,99.2% 0,100% 100%,0 100%)}
.laptop-hit {
  left:calc(27.1% + var(--laptop-x)); top:51.8%; width:30.3%; height:20%;
  z-index:3; clip-path:polygon(5% 0,95% 0,100% 100%,0 100%);
  touch-action:manipulation;
}
/* One composition for the entire camera journey. Wall and archive remain
   behind the photographic objects; only the silhouettes occlude them. */
.room { z-index:4; pointer-events:none; }
.props { z-index:2; }
.workspace-exit { position:absolute; inset:0; z-index:0; width:100%; height:100%; }
.workspace-active :is(.lamp-pull,.deck,.tonearm-hit,.laptop-hit,.volume-dial) { pointer-events:none; }
.screen.screen-workstation { container-type:inline-size; pointer-events:auto; outline:none; }
.screen-wordmark {
  position:absolute; left:50%; top:50%; transform:translate(-50%,-50%);
  opacity:1; transition:opacity .42s ease; white-space:nowrap;
}
.screen.screen-terminal .screen-wordmark { opacity:0; }
.screen.screen-terminal { display:block; }
.workspace-enter {
  position:absolute; left:50%; top:66%; transform:translateX(-50%);
  color:#bcbcbc; font:400 3.25cqw/1 'JetBrains Mono',monospace; letter-spacing:.18em;
  padding:2%; transition:color .2s; white-space:nowrap; pointer-events:auto;
  animation:workspace-enter-fade .6s ease both;
}
.workspace-enter:hover,.workspace-enter:focus-visible{color:#fff;}
@keyframes workspace-enter-fade{from{opacity:0}to{opacity:1}}

.screen.screen-booting .screen-wordmark{transition:opacity .12s ease;}
.workspace-boot{position:absolute;inset:0;padding:5% 6%;box-sizing:border-box;display:flex;align-items:flex-start;justify-content:flex-start;font:400 2.65cqw/1.5 'JetBrains Mono',monospace;color:#d1d1d1;letter-spacing:0;animation:workspace-enter-fade .18s ease both;}
.boot-log{width:100%;max-height:64%;overflow-y:hidden;scrollbar-width:none;}
.boot-line{display:flex;align-items:baseline;gap:1.6cqw;white-space:nowrap;animation:workspace-enter-fade .13s ease both;}
.boot-status{flex:0 0 11cqw;color:#f0f0f0;}
.boot-line:first-child{color:#f4f4f4;margin-bottom:1cqw;}
.boot-caret{display:inline-block;width:1.2cqw;height:.18cqw;background:#d4d4d4;vertical-align:middle;margin-top:1cqw;}
.workspace-terminal {
  position:absolute; inset:0; padding:4% 5%; box-sizing:border-box;
  display:grid; grid-template-rows:auto minmax(0,1fr) auto; gap:3%;
  font:400 3.7cqw/1.2 'JetBrains Mono',monospace; letter-spacing:0;
  color:#efefef; opacity:0; transform:translateY(2%); transition:opacity .45s,transform .45s;
}
.workspace-terminal.is-ready { opacity:1; transform:none; }
/* The final printed command leads into the same monochrome terminal. The log
   retreats, while the already-mounted project view is exposed from top down. */
.workspace-boot.is-leaving{z-index:1;pointer-events:none;animation:workspace-boot-out .20s ease-in both;}
.workspace-terminal.is-arriving{animation:workspace-terminal-in .32s .08s cubic-bezier(.25,.65,.25,1) both;transition:none;}
@keyframes workspace-boot-out{from{opacity:1;transform:translateY(0)}to{opacity:0;transform:translateY(-1.2cqw)}}
@keyframes workspace-terminal-in{from{opacity:0;clip-path:inset(0 0 100% 0);transform:translateY(.5cqw)}to{opacity:1;clip-path:inset(0);transform:translateY(0)}}
.workspace-header,.workspace-footer { width:100%;min-width:0;margin:0;padding:0;display:flex; justify-content:space-between; align-items:center; gap:2%; font-size:2.65cqw; letter-spacing:.03em; color:#9b9b9b; white-space:nowrap; }
.workspace-header { color:#bcbcbc; }
.workspace-tabs{display:flex;align-items:center;gap:1.1cqw;}
.workspace-tabs button{position:static;pointer-events:auto;padding:.5cqw .8cqw;color:#bcbcbc;font:inherit;letter-spacing:inherit;cursor:none;}
.workspace-tabs button.is-active{background:#e5e5e5;color:#111;}
.workspace-tabs button:focus-visible{outline:1px solid #e5e5e5;outline-offset:2px;}
.workspace-guide{display:grid;grid-template-rows:repeat(5,minmax(0,1fr));gap:1.6%;align-items:center;min-height:0;}
.guide-row{display:grid;grid-template-columns:31% 1fr;gap:2%;align-items:center;font-size:2.42cqw;line-height:1.30;}
.guide-row>span:first-child{color:#e0e0e0;letter-spacing:.05em;}
.guide-row>span:last-child{color:#a9a9a9;white-space:normal;}
.workspace-credits{display:block;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none;pointer-events:auto;outline:none}
.workspace-credits::-webkit-scrollbar{display:none}
.credit-section{margin:0 0 4cqw}
.credit-section h3{margin:0 0 2cqw;color:#ededed;font:inherit;font-size:2.15cqw;letter-spacing:.08em;font-weight:600}
.credit-section .guide-row{margin-bottom:1.8cqw}
.credit-links,.credit-phrases{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.2cqw 2cqw;font-size:2.1cqw;line-height:1.4;color:#bcbcbc}
.credit-links a{color:#bcbcbc;text-decoration:none;overflow-wrap:anywhere;pointer-events:auto}
.credit-links a:hover,.credit-links a:focus-visible{color:white}
.credit-end{font-size:2.3cqw;color:white;margin-top:2cqw}
.workspace-credits .guide-row{grid-template-columns:27% 1fr;line-height:1.26;font-size:2.26cqw}
.workspace-credits .guide-row>span:first-child{letter-spacing:.045em}

.workspace-list { display:grid; grid-template-rows:repeat(4,minmax(0,1fr)); min-height:0; }
.workspace-project { display:grid; grid-template-columns:9% 1fr 31% 6%; gap:2%; align-items:center; padding:0 2%; color:#d7d7d7; text-decoration:none; pointer-events:auto; outline:none; white-space:nowrap; }
.workspace-project.is-selected,.workspace-project:focus-visible { color:#111; background:#e5e5e5; }
.project-index,.project-field,.project-arrow { font-size:2.75cqw; opacity:.66; }
.project-field { text-align:right; }
.project-arrow { text-align:right; }
.workspace-footer button { position:static; color:#bcbcbc; font:inherit; pointer-events:auto; white-space:nowrap; }
.workspace-footer button:hover,.workspace-footer button:focus-visible { color:white; }
.workspace-terminal:not(.is-ready) :is(a,button) { pointer-events:none; }
@media(prefers-reduced-motion:reduce){.workspace-terminal{transition:none;}}
button {
  position: absolute; pointer-events: auto; padding: 0; border: none;
  background: transparent; cursor: none; outline-offset: 5px;
}
.lamp {position:absolute;inset:22.5% auto 27.6% calc(40.6% + var(--lamp-x));width:16.6%;pointer-events:none;}
.lamp-pull{z-index:5;touch-action:none;user-select:none;-webkit-user-select:none;outline-offset:3px;}
.deck { inset: 44.1% auto 27.9% calc(61.2% + var(--deck-x)); width: 32.6%; }
/* One stationary hit target covers the arm's complete mechanical travel:
   resting, moving, and lowered over the record. It stays above the deck's
   separate record-picker target, so a quick second click is never lost. */
.tonearm-hit {
  left:calc(77.5% + var(--deck-x));top:44.8%;
  width:16%;height:24%;z-index:4;
  clip-path:none;
  touch-action:manipulation;
}
.volume-dial{z-index:6;touch-action:none;user-select:none;-webkit-user-select:none;}
.volume-dial:focus-visible,.tonearm-hit:focus-visible,.deck:focus-visible,.lamp-pull:focus-visible { outline:1px solid currentColor; }
@media (max-aspect-ratio: 1/1) {
  .plate, .intro .plate {
    --plate-width: min(72vw, 90svh); --plate-top: 84%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .room, .room * { transition: none !important; animation: none; }
}
@media (forced-colors: active) {
  .wall .home-wordmark { background: none; -webkit-text-fill-color: CanvasText; color: CanvasText; }
}
</style>

