<script setup>
// 首页的首屏字标与桌面字标共享排版，落点由桌面元素决定。
import { useRoute } from 'vue-router';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useBrandOverlay } from '../composables/useBrandOverlay.js';
import { useMusicPlayer } from '../composables/useMusicPlayer.js';
import { sitePreload, skipSitePreload, retrySitePreload } from '../composables/useSitePreload.js';
import { BRAND_PHRASES, BRAND_WORDMARK } from '../data/brandPhrases.js';
import { setBrandInkHitTest, notifyBrandInkChanged } from '../composables/useBlockCursor.js';

// 预载进度条下方滚动的那些问题：复制一份，滚到一半时无缝接回开头
const {
  visible, phase, showEnter, bg,
  refreshMode, wordmarkText,
  preloadOn, setPreload, preloadScope, setPreloadScope,
  markReady, enter,
} = useBrandOverlay();
const { startEntryAudio } = useMusicPlayer();
const soundOn=ref(true), closing=ref(false), closingMask=ref(null);
const loadingMotion=ref(false),loadingPainted=ref(false);let loadingRun=null;
let closeRaf=0,closeBounds=null;

const route = useRoute();
const home = computed(() => route.name === 'home');


// 字体就绪之前不显示 —— 否则先按 fallback 字体渲染一遍，Oswald 到了再跳一下
const ready = ref(false),markComplete=ref(false),kinetic=ref(null),solid=ref(null);
const phrases=[...BRAND_PHRASES.map(phrase=>phrase.replaceAll(' ','').toUpperCase()),BRAND_WORDMARK];
const rollSlots=Math.max(...phrases.map(phrase=>phrase.length));
let markRaf=0;
function finishMark(){cancelAnimationFrame(markRaf);markRaf=0;markComplete.value=true;markReady();}
async function playMark(loop=false){
  if(!loop&&refreshMode.value){finishMark();return;}
  const noMotion=matchMedia('(prefers-reduced-motion:reduce)').matches;
  await nextTick();
  // The loading strip is remounted after the first wordmark has settled.
  // Wait for Vue to actually install its ref, not merely change phase.
  if(loop&&!kinetic.value)await new Promise(resolve=>requestAnimationFrame(resolve));
  const stage=kinetic.value,final=solid.value;if(!stage||!final){if(loop)finishLoading();else finishMark();return;}
  const canvas=stage.querySelector('.kinetic-word'),measure=stage.querySelector('.kinetic-measure');
  const frameEdges=[...stage.querySelectorAll('.kinetic-frame i')];
  const style=getComputedStyle(final),baseSize=parseFloat(style.fontSize),line=final.getBoundingClientRect().height;
  const available=innerWidth*.94,viewWidth=innerWidth,pad=Math.min(16,Math.max(7,baseSize*.12)),height=Math.ceil(line+pad*4);
  const dpr=Math.min(2,devicePixelRatio||1);
  canvas.width=Math.ceil(viewWidth*dpr);canvas.height=Math.ceil(height*dpr);
  canvas.style.width=viewWidth+'px';canvas.style.height=height+'px';
  const ctx=canvas.getContext('2d');
  if(!ctx){if(loop)finishLoading();else finishMark();return;}
  ctx.setTransform(dpr,0,0,dpr,0,0);
  measure.style.lineHeight=String(line/baseSize);
  function layout(phrase){
    measure.textContent=phrase;measure.style.fontSize=baseSize+'px';
    const measured=measure.getBoundingClientRect().width;
    const size=Math.min(baseSize,baseSize*available/measured);
    measure.style.fontSize=size+'px';
    const range=document.createRange(),node=measure.firstChild;
    const widths=Array.from(phrase,(_,i)=>{
      range.setStart(node,i);range.setEnd(node,i+1);return range.getBoundingClientRect().width;
    });
    const width=measure.getBoundingClientRect().width;
    widths[widths.length-1]+=width-widths.reduce((a,b)=>a+b,0);
    return {phrase,size,widths,width};
  }
  if(loop)canvas.style.opacity='0';
  const states=(loop?[BRAND_WORDMARK,...phrases]:[BRAND_WORDMARK]).map(layout);
  measure.style.fontSize=baseSize+'px';measure.textContent='H';
  const baselineMarker=document.createElement('i');
  baselineMarker.style.cssText='display:inline-block;width:0;height:0;vertical-align:baseline';
  measure.append(baselineMarker);
  const baseline=baselineMarker.getBoundingClientRect().top-measure.getBoundingClientRect().top;
  // Rasterize each native font glyph once, at device resolution. No changing
  // DOM, font sizes, layout or texture uploads while the words are spinning.
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ',atlas=document.createElement('canvas');
  const glyphWidth=Math.ceil(baseSize*1.25*dpr),glyphHeight=Math.ceil(line*dpr);
  atlas.width=glyphWidth*alphabet.length;atlas.height=glyphHeight;
  const ink=atlas.getContext('2d');
  ink.font='700 '+baseSize*dpr+'px Oswald';ink.fillStyle='#fff';ink.textBaseline='alphabetic';
  for(let i=0;i<alphabet.length;i++)ink.fillText(alphabet[i],i*glyphWidth,baseline*dpr);
  const ease=t=>t<.5?2*t*t:1-Math.pow(-2*t+2,2)/2;
  const unit=t=>Math.min(1,Math.max(0,t)),mix=(a,b,t)=>a+(b-a)*t;
  const rollDuration=.38,stagger=.020,period=.92;
  const widthBuffer=new Float64Array(rollSlots),glyphs=new Float64Array(rollSlots);
  function makeTransition(from,to,j){
    return {from,to,chars:Array.from({length:rollSlots},(_,i)=>{
      const a=from.phrase[i]||'',b=to.phrase[i]||'';
      return a===b?[a]:[a,alphabet[(i*7+j*11+5)%26],alphabet[(i*13+j*3+17)%26],b];
    })};
  }
  const transitions=states.slice(1).map((to,j)=>makeTransition(states[j],to,j));
  // Keep a CPU-side alpha map of the very glyphs being drawn. No canvas
  // readback on pointer movement or during subsequent animation frames.
  let atlasAlpha=null,hitRects=[],hitTop=0,hitBottom=height,whiteLimit=Infinity;
  function hitPoint(px,py){
    if(closeBounds&&(px<closeBounds.x||px>closeBounds.x+closeBounds.w||py<closeBounds.y||py>closeBounds.y+closeBounds.h))return false;
    const x=px,y=py-(innerHeight-height)/2;
    if(y<hitTop||y>hitBottom||x>whiteLimit)return false;
    for(const r of hitRects){
      if(x<r.x||y<r.y||x>=r.x+r.w||y>=r.y+r.h)continue;
      atlasAlpha??=ink.getImageData(0,0,atlas.width,atlas.height).data;
      const sx=r.index*glyphWidth+Math.floor((x-r.x)/r.w*r.sw);
      const sy=Math.floor((y-r.y)/r.h*glyphHeight);
      if(atlasAlpha[(sy*atlas.width+sx)*4+3]>180)return true;
    }
    return false;
  }
  setBrandInkHitTest(hitPoint);
  let displayedProgress=100;
  function paintProgress(width){
    if(!loop)return;
    const fraction=unit(displayedProgress/100);
    whiteLimit=(viewWidth-width)/2+width*fraction;
    if(fraction>=1)return;
    ctx.save();ctx.globalCompositeOperation='source-atop';
    ctx.fillStyle='rgba(13,13,12,.85)';
    ctx.fillRect((viewWidth-width)/2+width*fraction,0,width*(1-fraction)+2,height);
    ctx.restore();
  }
  function letter(char,x,y,width,scale,opacity=1){
    const index=alphabet.indexOf(char);if(!char||index<0||width<=0||opacity<=0)return;
    const sw=Math.min(glyphWidth,width/scale*dpr);
    if(sw>0){
      const w=sw/dpr*scale,h=line*scale;
      if(opacity!==1)ctx.globalAlpha=opacity;
      ctx.drawImage(atlas,index*glyphWidth,0,sw,glyphHeight,x,y,w,h);
      if(opacity!==1)ctx.globalAlpha=1;
      if(opacity>=.8)hitRects.push({index,x,y,w,h,sw});
    }
  }
  function paintFrame(w,h){
    const x=w/2,y=h/2;
    frameEdges[0].style.transform='translate3d(-.5px,'+(-y-.5)+'px,0) scaleX('+w+')';
    frameEdges[1].style.transform='translate3d(-.5px,'+(y-.5)+'px,0) scaleX('+w+')';
    frameEdges[2].style.transform='translate3d('+(-x-.5)+'px,-.5px,0) scaleY('+h+')';
    frameEdges[3].style.transform='translate3d('+(x-.5)+'px,-.5px,0) scaleY('+h+')';
  }
  function paintState(state,alphaAt=null){
    const scale=state.size/baseSize,y=(height-line*scale)/2;
    hitRects.length=0;hitTop=y;hitBottom=y+line*scale;whiteLimit=Infinity;
    let x=(viewWidth-state.width)/2;
    state.widths.forEach((width,i)=>{letter(state.phrase[i],x,y,width,scale,alphaAt?alphaAt(i):1);x+=width;});
    canvas.dataset.phrase=state.phrase;
    paintProgress(state.width);
    paintFrame(state.width+pad*2,line*scale+pad*2);notifyBrandInkChanged();
  }
  function paintRoll(transition,t){
    const {from,to,chars}=transition,scale=mix(from.size,to.size,ease(unit(t/.62)))/baseSize;
    let total=0;
    for(let i=0;i<rollSlots;i++){
      const progress=ease(unit((t-i*stagger)/rollDuration));
      glyphs[i]=progress*3;
      widthBuffer[i]=mix(from.widths[i]||0,to.widths[i]||0,progress);total+=widthBuffer[i];
    }
    let x=(viewWidth-total)/2;
    const lineH=line*scale,y=(height-lineH)/2;
    hitRects.length=0;hitTop=y;hitBottom=y+lineH;whiteLimit=Infinity;
    ctx.save();ctx.beginPath();ctx.rect(0,y,viewWidth,lineH);ctx.clip();
    for(let i=0;i<rollSlots;i++){
      const width=widthBuffer[i],list=chars[i],p=list.length===1?0:glyphs[i],index=Math.floor(p),fraction=p-index;
      letter(list[index]||'',x,y-fraction*lineH,width,scale);
      if(fraction>0)letter(list[index+1]||'',x,y+(1-fraction)*lineH,width,scale);
      x+=width;
    }
    ctx.restore();canvas.dataset.phrase='rolling';
    paintProgress(total);
    paintFrame(total+pad*2,lineH+pad*2);notifyBrandInkChanged();
  }
  function paintOpening(t){
    const state=states[0],scale=state.size/baseSize;
    const w=state.width+pad*2,h=line*scale+pad*2;
    // Live / In / Passion: keep all three initials at their actual final
    // positions, then reveal the remaining glyphs without moving the row.
    const initials=[0,4,6];
    if(t>=.55){
      const alphaAt=i=>{
        const initial=initials.indexOf(i);
        if(initial>=0)return ease(unit((t-.55-initial*.035)/.23));
        const order=i-initials.filter(index=>index<i).length;
        return ease(unit((t-.99-order*.018)/.30));
      };
      paintState(state,alphaAt);
      canvas.dataset.reveal=t<.99?'initials':t<1.49?'completing':'complete';
    }else{hitRects.length=0;notifyBrandInkChanged();}
    const grow=ease(unit(t/.55));
    paintFrame(mix(5,w,grow),mix(5,h,grow));
  }
  let elapsed=0,last=0,hold=-1,lastProgress=-1,settle=null;
  const expandAt=1.76;
  const finishAt=expandAt+.86;
  function clear(){ctx.clearRect(0,0,viewWidth,height);}
  function loadingFrame(){
    const start=.94,run=loadingRun;
    if(!run){finishLoading();return false;}
    const targetProgress=run.stop?100:sitePreload.progress;
    if(elapsed<.72)displayedProgress=mix(100,targetProgress,ease(unit(elapsed/.72)));
    else displayedProgress+=(targetProgress-displayedProgress)*.10;
    if(settle){
      const t=elapsed-settle.start,finalState=states[states.length-1];
      clear();
      if(t<settle.roll){paintRoll(settle.transition,t);}
      else{
        paintState(finalState);
        const q=ease(unit((t-settle.roll)/.55));
        paintFrame(mix(finalState.width+pad*2,viewWidth+4,q),mix(line*finalState.size/baseSize+pad*2,innerHeight+4,q));
      }
      if(t>=settle.roll+.55){finishLoading();return false;}
      return true;
    }
    if(elapsed<start){
      clear();paintState(states[0]);
      const q=ease(unit(elapsed/.72)),state=states[0];
      paintFrame(mix(viewWidth+4,state.width+pad*2,q),mix(innerHeight+4,line*state.size/baseSize+pad*2,q));
      return true;
    }
    const t=elapsed-start,index=Math.floor(t/period),j=index%transitions.length,local=t-index*period;
    if(run.stop && (local>=.68 || (index===0&&local<.045))){
      const from=local>=.68?transitions[j].to:transitions[j].from,to=states[states.length-1];
      settle={start:elapsed,roll:from.phrase===to.phrase?0:.68,transition:makeTransition(from,to,index)};
      return true;
    }
    if(local<.68){clear();paintRoll(transitions[j],local);hold=-1;}
    else if(hold!==index || Math.abs(lastProgress-displayedProgress)>.025){clear();paintState(transitions[j].to);hold=index;lastProgress=displayedProgress;}
    return true;
  }
  function frame(now){
    if(last)elapsed+=Math.min(50,Math.max(0,now-last))/1000;
    last=now;
    if(loop){if(loadingFrame()){if(!loadingPainted.value){canvas.style.opacity='1';loadingPainted.value=true;}markRaf=requestAnimationFrame(frame);}return;}
    if(elapsed>=finishAt){finishMark();return;}
    if(elapsed>=expandAt){
      if(hold!==states.length){clear();paintState(states[states.length-1]);hold=states.length;}
      const state=states[states.length-1],t=ease(unit((elapsed-expandAt)/.86));
      paintFrame(mix(state.width+pad*2,viewWidth+4,t),mix(line*state.size/baseSize+pad*2,innerHeight+4,t));
    }else if(elapsed<1.50||hold!==0){
      clear();paintOpening(elapsed);if(elapsed>=1.50)hold=0;
    }
    markRaf=requestAnimationFrame(frame);
  }
  if(noMotion&&!loop){clear();paintState(states[0]);finishMark();return;}
  markRaf=requestAnimationFrame(frame);
}
function finishLoading(){
  cancelAnimationFrame(markRaf);markRaf=0;loadingMotion.value=false;loadingPainted.value=false;
  const run=loadingRun;loadingRun=null;run?.resolve?.();
}
function startLoadingMotion(){
  if(loadingRun||matchMedia('(prefers-reduced-motion:reduce)').matches)return;
  let resolve;
  const done=new Promise(r=>{resolve=r;});
  loadingRun={stop:false,done,resolve};loadingPainted.value=false;loadingMotion.value=true;
}
watch(loadingMotion,enabled=>{if(enabled)playMark(true);},{flush:'post'});
watch(visible,on=>{if(!on)setBrandInkHitTest(null);});
function resizeMark(){if(loadingMotion.value){cancelAnimationFrame(markRaf);markRaf=0;loadingPainted.value=false;playMark(true);return;}if(ready.value&&!markComplete.value&&!refreshMode.value)finishMark();}
// 字的位移与浓度：由 phase 驱动
// A resting wordmark appears in place; no lift/drop translation.
function selectLoading(mode){
  if(mode==='off'){setPreload(false);return;}
  setPreloadScope(mode);setPreload(true);
}
async function closeEntrance(){
  if(loadingRun){loadingRun.stop=true;await loadingRun.done;}
  if(matchMedia('(prefers-reduced-motion:reduce)').matches)return;
  closing.value=true;await nextTick();
  const mask=closingMask.value;if(!mask)return;
  await new Promise(resolve=>{
    let started=0;
    function tick(now){
      if(!started)started=now;
      const t=Math.min(1,(now-started)/820),e=t<.5?2*t*t:1-Math.pow(-2*t+2,2)/2;
      const w=(innerWidth+4)*(1-e),h=(innerHeight+4)*(1-e);
      mask.style.setProperty('--close-w',w+'px');mask.style.setProperty('--close-h',h+'px');
      mask.style.setProperty('--close-x',(innerWidth-w)/2+'px');mask.style.setProperty('--close-y',(innerHeight-h)/2+'px');
      closeBounds={x:(innerWidth-w)/2,y:(innerHeight-h)/2,w,h};notifyBrandInkChanged();
      if(t<1)closeRaf=requestAnimationFrame(tick);else{closeRaf=0;resolve();}
    }
    closeRaf=requestAnimationFrame(tick);
  });
}
function enterCurrent(){
  if(!showEnter.value||phase.value!=='idle'||!markComplete.value)return;
  if(refreshMode.value)return enter(route.name);
  startEntryAudio(soundOn.value);
  if(preloadOn.value)startLoadingMotion();
  return enter(route.name,closeEntrance);
}
let autoEnterTimer = 0;
let autoEntered = false;
watch([ready, showEnter, refreshMode], ([r, s, rm]) => {
  if (!rm || !r || !s || autoEntered || phase.value !== 'idle') return;
  autoEntered = true;
  autoEnterTimer = window.setTimeout(() => {
    if (phase.value === 'idle') enterCurrent();
  }, 80);
}, { immediate: true });

// 无音乐进入：先摘掉首次交互自动起播的监听，再走同一条进入时序


// 字体就绪（带兜底时限）。字体 CSS / woff2 现在随应用一起同源加载
// （@fontsource，见 main.js），@font-face 在挂载时已经存在；这里把首屏
// 用到的那几款字**显式 load 一遍** —— 元素还没显示的话这些字压根没被请求过，
// document.fonts.ready 会秒兑现（它就是"当前挂起的加载都完成了"）。
// 最后赛一个 2.5s 的死线：网慢时宁可让字先出来、允许跳一次，也不能一直空着。
async function waitForFonts() {
  const timeout = new Promise((r) => setTimeout(r, 2500));
  const fonts = (async () => {
    const f = document.fonts;
    if (!f?.load) return;
    await Promise.all([
      f.load('700 1em Oswald'),      // 品牌字
      f.load('300 1em Poppins'),     // 正文最常用的那一档
      f.load('400 1em "JetBrains Mono"'), // ENTER / INDIVIDUATION 那行小字
    ]);
    await f.ready;
  })();
  try {
    await Promise.race([fonts, timeout]);
  } catch {
    // 拿不到就算了 —— 显示比字体正确要紧
  }
}

onMounted(async () => {
  bg.value = 'dark';
  await waitForFonts();
  if (!visible.value && phase.value === 'idle') {
    // 极端情况下（用户已经点过）就别再亮了
  }
  ready.value = true;
  await playMark();
  window.addEventListener('resize',resizeMark,{passive:true});
});

onBeforeUnmount(() => {
  ready.value = false;
  cancelAnimationFrame(markRaf);markRaf=0;cancelAnimationFrame(closeRaf);closeRaf=0;loadingRun?.resolve?.();loadingRun=null;setBrandInkHitTest(null);
  window.removeEventListener('resize',resizeMark);
  clearTimeout(autoEnterTimer);
});
</script>

<template>
  <div
    class="brand"
    :class="{
      'is-dark': bg === 'dark',
      'is-gone': !visible,
      'is-ready': ready,
      'is-leaving': phase === 'leave',
      // loading 期间底板要留着：进度条就画在这块实体底板上
      'is-moving': phase !== 'idle' && phase !== 'loading' && phase !== 'closing',
    }"
  >
    <div class="brand__bg" aria-hidden="true" />

    <!-- ⚠ 这行大字也要挂在 ready 上。它原来是"一直就画"，于是首屏必然先用
         兜底字体画一遍、等 Oswald 到了再换一次 —— 整屏只有这一个字，那一下很跳。
         is-ready 以前只管 ENTER 按钮，所以那套"等字体"其实没管到字。 -->
    <div

      v-if="!refreshMode" ref="solid" class="brand__solid"
      :class="{ 'is-question': refreshMode, 'home-wordmark': home }"
      :style="{
        opacity: ready && markComplete && !loadingPainted ? 1 : 0,
        '--brand-progress': `${loadingMotion || phase==='closing' ? 100 : sitePreload.progress}%`,
      }"
    >
      {{ wordmarkText }}
    </div>

    <div v-if="!refreshMode && ready && (!markComplete || loadingMotion)" ref="kinetic" class="brand-kinetic" aria-hidden="true">
      <span class="kinetic-measure" />
      <canvas class="kinetic-word" />
      <div class="kinetic-frame"><i v-for="i in 4" :key="i"/></div>
    </div>

    <Transition name="entry-panel">
    <div v-if="!refreshMode && markComplete && showEnter && (phase === 'idle' || (phase === 'closing' && !preloadOn))" class="brand__actions" data-playback-control>
      <button class="brand__enter" type="button" @click.stop="enterCurrent" :disabled="phase!=='idle'">ENTER <span aria-hidden="true">&#8594;</span></button>
      <div class="brand__options">
        <div class="brand__choice" role="group" aria-label="Sound">
          <span class="brand__choice-label">SOUND</span>
          <button type="button" :aria-pressed="soundOn" @click.stop="soundOn=true">ON</button><span class="brand__slash">/</span>
          <button type="button" :aria-pressed="!soundOn" @click.stop="soundOn=false">OFF</button>
        </div>
        <span class="brand__choice-divider" aria-hidden="true">&#183;</span>
        <div class="brand__choice" role="group" aria-label="Loading">
          <span class="brand__choice-label">LOADING</span>
          <button type="button" :aria-pressed="preloadOn && preloadScope==='quick'" @click.stop="selectLoading('quick')">ESSENTIAL</button><span class="brand__slash">/</span>
          <button type="button" :aria-pressed="preloadOn && preloadScope==='full'" @click.stop="selectLoading('full')">FULL</button><span class="brand__slash">/</span>
          <button type="button" :aria-pressed="!preloadOn" @click.stop="selectLoading('off')">OFF</button>
        </div>
      </div>
    </div>

    </Transition>

    <div v-if="closing" ref="closingMask" class="brand__closing" aria-hidden="true">
      <div class="brand__closing-veil"/><div class="brand__closing-edge"/>
    </div>

    <!-- 预载进度期间：百分比 / 数量 / 剩余秒数 + SKIP；下面是纵向滚动的问题 -->
    <Transition name="entry-panel">
    <div v-if="sitePreload.active" class="brand__loadmeta" aria-live="polite">
      <span class="brand__loadmeta-line">
        <template v-if="sitePreload.status==='planning'">PREPARING CONTENT</template>
        <template v-else-if="sitePreload.status==='incomplete'">{{ sitePreload.done }}/{{ sitePreload.total }} READY &#183; {{ sitePreload.failed }} FAILED</template>
        <template v-else>{{ sitePreload.progress }}% &#183; {{ sitePreload.done }}/{{ sitePreload.total }}<template v-if="sitePreload.etaSec"> &#183; ~{{ sitePreload.etaSec }}s</template></template>
      </span>
      <div class="brand__load-controls">
        <button v-if="sitePreload.status==='incomplete'" class="brand__skip" type="button" data-no-music @click.stop="retrySitePreload" @keydown.stop>RETRY FAILED</button>
        <button class="brand__skip" type="button" data-no-music @click.stop="skipSitePreload" @touchstart.stop @keydown.stop>SKIP &#183; ENTER NOW</button>
      </div>
    </div>
    </Transition>

    <!-- 预载进度期间：字下方滚动显示那组问题 -->

  </div>
</template>

<style scoped>
.brand {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.42s ease, visibility 0.42s ease;
}

/* 底色单独一层：字往下滑的时候就把它淡掉，露出底下的主页 */
.brand__bg {
  position: absolute;
  inset: 0;
  background: #fafafa;
  transition: opacity 0.8s ease;
}

.brand.is-dark .brand__bg {
  background: var(--site-dark-bg);
}

.brand.is-moving .brand__bg,
.brand.is-leaving .brand__bg {
  opacity: 0;
}

.brand.is-leaving,
.brand.is-gone {
  opacity: 0;
}

.brand.is-gone {
  transition:none;visibility: hidden;
  pointer-events: none;
}

/* 首屏那行字。字号/字距必须和 Hero 的 .hero-wordmark **完全一致**，
   滑到底部时才是同一个东西的两段。 */
/* 进度条就是这行字本身：已下载的部分用实色，没下完的部分压暗。
   --brand-progress 由 sitePreload.progress 驱动，从左到右把字“填满”。 */
@property --brand-progress {
  syntax: '<percentage>';
  inherits: false;
  initial-value: 100%;
}

.brand__solid {
  --brand-ink: #111;
  position: relative;
  font-family: 'Oswald', sans-serif;
  font-weight: 700;
  font-size: min(9.5vw, 10rem);
  letter-spacing: 0.1em;
  white-space: nowrap;
  color: transparent;
  background-image: linear-gradient(
    90deg,
    var(--brand-ink) 0 var(--brand-progress),
    color-mix(in srgb, var(--brand-ink) 15%, transparent) var(--brand-progress) 100%
  );
  -webkit-background-clip: text;
  background-clip: text;
  /* 两段滑动的节奏 + 进度填充都走这里 */
  transition:
    --brand-progress 0.3s ease;
}

/* A single device-resolution strip replaces per-letter layout animation. */
.brand-kinetic{position:absolute;inset:0;pointer-events:none;color:#fff;z-index:1;overflow:hidden;isolation:isolate}
.kinetic-measure{position:absolute;visibility:hidden;width:max-content;font-family:'Oswald',sans-serif;font-weight:700;letter-spacing:.1em;white-space:nowrap;line-height:1}
.kinetic-word{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);display:block;pointer-events:none}
.kinetic-frame{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.kinetic-frame i{position:absolute;left:50%;top:50%;width:1px;height:1px;background:#fff;will-change:transform;transform:scale(0)}
.brand.is-dark .brand__solid {
  --brand-ink: #ffffff;
}

:global(.home-wordmark) {
  font: 700 min(9.5vw, 16svh, 10rem)/1 'Oswald', sans-serif;
  letter-spacing: .1em;
  white-space: nowrap;
}
.brand__solid.home-wordmark {
  font-size: min(9.5vw, 16svh, 10rem);
  line-height: 1;
}

/* 刷新过场的问题：**始终一行** —— 字号按视口收，长句也不折行、不超出屏幕 */
.brand__solid.is-question, :global(.room .home-wordmark.is-question) {
  width: auto;
  max-width: 92vw;
  font-size: min(4vw, 4.2rem);
  line-height: 1.06;
  letter-spacing: 0.03em;
  white-space: nowrap;
  text-align: center;
}

@media (max-width: 768px) {
  .brand__solid.is-question, :global(.room .home-wordmark.is-question) {
    max-width: 94vw;
    font-size: min(4.4vw, 2.2rem);
    letter-spacing: 0.02em;
  }
}

/* 不支持 background-clip:text 的浏览器：回到纯色字，别让字消失 */
@supports not ((background-clip: text) or (-webkit-background-clip: text)) {
  .brand__solid {
    color: var(--brand-ink);
    background-image: none;
  }
}

/* One invitation, with the two secondary choices kept on the same quiet line. */
.brand__actions{position:absolute;bottom:15vh;left:50%;width:94vw;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:19px;color:#fff}
/* The same bottom anchor and letter rhythm carry into the loading readout. */
.entry-panel-enter-active,.entry-panel-leave-active{transition:opacity .48s ease,transform .55s cubic-bezier(.22,1,.36,1)}
.entry-panel-enter-from{opacity:0!important;transform:translate(-50%,6px)!important}
.entry-panel-leave-to{opacity:0!important;transform:translate(-50%,-6px)!important}
.entry-panel-leave-active{pointer-events:none!important}
.entry-panel-leave-active button{pointer-events:none!important}
.brand__enter{border:0;background:transparent;color:inherit;padding:8px 12px;font:400 13px/1.2 'JetBrains Mono',monospace;letter-spacing:.28em;cursor:inherit;display:flex;align-items:center;gap:12px}
.brand__enter span{display:block;letter-spacing:0;transition:transform .35s ease}
.brand__enter:hover span{transform:translateX(5px)}
.brand__enter:focus-visible,.brand__choice button:focus-visible{outline:1px solid currentColor;outline-offset:3px}
.brand__options{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:8px 14px;font:400 9px/1.5 'JetBrains Mono',monospace;letter-spacing:.07em}
.brand__choice{display:flex;align-items:center;gap:5px;white-space:nowrap}
.brand__choice-label{opacity:.55;margin-right:4px}
.brand__choice button{border:0;background:none;color:inherit;font:inherit;letter-spacing:inherit;opacity:.38;padding:2px 0;cursor:inherit;transition:opacity .3s}
.brand__choice button[aria-pressed="true"],.brand__choice button:hover{opacity:1}
.brand__slash,.brand__choice-divider{opacity:.26}
.brand__closing{position:absolute;inset:0;z-index:5;pointer-events:auto;--close-w:100vw;--close-h:100vh;--close-x:0px;--close-y:0px}
.brand__closing-veil{position:absolute;inset:0;background:var(--site-dark-bg);mask-image:linear-gradient(#000,#000),linear-gradient(#000,#000);mask-size:100% 100%,var(--close-w) var(--close-h);mask-position:0 0,var(--close-x) var(--close-y);mask-composite:exclude;mask-repeat:no-repeat}
.brand__closing-edge{position:absolute;left:var(--close-x);top:var(--close-y);width:var(--close-w);height:var(--close-h);border:1px solid #fff;box-sizing:border-box}
@media(max-width:768px){.brand__actions{bottom:13vh;gap:15px}.brand__options{font-size:8px;gap:6px 10px}.brand__enter{font-size:12px}}
@media(prefers-reduced-motion:reduce){.brand__actions{animation:none}}
.brand__loadmeta{
  position:absolute;left:50%;bottom:15vh;width:94vw;transform:translateX(-50%);
  display:flex;flex-direction:column;align-items:center;gap:19px;
  color:#fff;opacity:.72;pointer-events:none;text-align:center;
  font:400 10px/1.5 'JetBrains Mono',monospace;letter-spacing:.10em;text-transform:uppercase;
}
.brand__loadmeta-line{padding:8px 12px;line-height:1.2}
@media(max-width:768px){.brand__loadmeta{bottom:13vh;gap:15px;font-size:9px}}
.brand.is-dark .brand__loadmeta {
  color: #fff;
}

.brand__loadmeta-line {
  white-space: nowrap;
}

.brand__load-controls{display:flex;align-items:center;justify-content:center;gap:18px}
.brand__skip {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  cursor: pointer;
  pointer-events: auto;
  text-decoration: underline;
  text-underline-offset: 4px;
  text-decoration-thickness: 1px;
  opacity: 0.72;
  transition: opacity 0.2s ease;
}

.brand__skip:hover {
  opacity: 1;
}



/* 预载期间：字下方滚动的那组问题 */
/* 预载期间：问题在字下方、数据上方，**较大的字号**纵向逐句滚动。
   点一下可暂停阅读，再点继续。 */
</style>
