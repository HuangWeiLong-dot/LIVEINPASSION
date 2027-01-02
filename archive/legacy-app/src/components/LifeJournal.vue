<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props=defineProps({
  rows:{type:Array,default:()=>[]},
  rhythmRows:{type:Array,default:()=>[]},
  clock:{type:String,default:'--:--:--'},
  today:{type:String,default:''},
  updated:{type:String,default:''},
  alerts:{type:Array,default:()=>[]},
});
const emit=defineEmits(['open-day','switch-view']);
const activeDay=ref('');
const hoverDay=ref('');
const archive=ref(null);
const items=ref(null);
let observer=null;
const months=['JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE','JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'];
const shortMonths=months.map(x=>x.slice(0,3));
const num=(v)=>v!=null&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
const fmt=(n,d=1)=>n==null?'—':Number(n).toLocaleString('en-US',{maximumFractionDigits:d});
function dateParts(day){
  const [year,month,number]=String(day||'').split('-');
  return {year:year||'—',month:months[Number(month)-1]||'—',short:shortMonths[Number(month)-1]||'—',number:number||'—'};
}
const rhythmByDay=computed(()=>new Map(props.rhythmRows.map(r=>[r.day,r])));
const days=computed(()=>props.rows.map(r=>{
  const p=r.payload;
  const rhythm=rhythmByDay.value.get(r.day);
  return {
    day:r.day,parts:dateParts(r.day),isToday:r.isToday,missing:!p,
    desktop:num(p?.trackedHours),phone:p?.phone?.screenMinutes==null?null:num(p.phone.screenMinutes/60),
    steps:num(p?.health?.steps),sleep:num(p?.sleep?.hours),sleepBasis:p?.sleep?.basis||'',
    segments:rhythm?.segments||[],activity:num(rhythm?.total),
  };
}));
const newest=computed(()=>[...days.value].reverse());
const latest=computed(()=>newest.value.find(d=>!d.missing)||newest.value[0]||null);
const current=computed(()=>days.value.find(d=>d.day===(hoverDay.value||activeDay.value))||latest.value);
const focusedArchive=computed(()=>days.value.find(d=>d.day===activeDay.value)||latest.value);
const maxDesktop=computed(()=>Math.max(1,...days.value.map(d=>d.desktop||0)));
const maxPhone=computed(()=>Math.max(1,...days.value.map(d=>d.phone||0)));
const maxSteps=computed(()=>Math.max(1,...days.value.map(d=>d.steps||0)));
const coverage=computed(()=>days.value.filter(d=>!d.missing).length);
const polar=(r,a)=>({x:300+Math.cos(a)*r,y:300+Math.sin(a)*r});
const dial=computed(()=>{
  const n=days.value.length||1;
  return days.value.map((d,i)=>{
    const angle=-Math.PI/2+i/n*Math.PI*2;
    const point=polar(143,angle);
    const deskEnd=polar(143+(d.desktop==null?0:16+92*d.desktop/maxDesktop.value),angle);
    const phoneStart=polar(126,angle);
    const phoneEnd=polar(126-(d.phone==null?0:9+35*d.phone/maxPhone.value),angle);
    const stepPoint=polar(254,angle);
    const label=polar(276,angle);
    return {...d,point,deskEnd,phoneStart,phoneEnd,stepPoint,label,showLabel:i===0||i===n-1||i%5===0};
  });
});
const shortTime=computed(()=>props.clock?.slice(0,5)||'--:--');
const currentSeconds=computed(()=>props.clock?.slice(6,8)||'--');

async function observe(){
  observer?.disconnect();
  await nextTick();
  if(!items.value||!('IntersectionObserver' in window))return;
  observer=new IntersectionObserver(entries=>{
    const visible=entries.filter(e=>e.isIntersecting).sort((a,b)=>Math.abs(a.boundingClientRect.top-innerHeight*.35)-Math.abs(b.boundingClientRect.top-innerHeight*.35));
    if(visible[0]) activeDay.value=visible[0].target.dataset.day;
  },{rootMargin:'-25% 0px -48% 0px',threshold:0});
  items.value.querySelectorAll('[data-day]').forEach(el=>observer.observe(el));
}
function jumpTo(day){
  activeDay.value=day;hoverDay.value='';
  const element=items.value?.querySelector('[data-day="'+day+'"]');
  element?.scrollIntoView({block:'center',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}
function explore(){
  archive.value?.scrollIntoView({block:'start',behavior:'smooth'});
}
watch(()=>days.value.map(d=>d.day).join(','),()=>{
  if(!days.value.some(d=>d.day===activeDay.value))activeDay.value=latest.value?.day||'';
  observe();
},{immediate:true});
onMounted(observe);
onBeforeUnmount(()=>observer?.disconnect());
</script>

<template>
  <div class="life-journal">
    <section class="lj-hero" aria-label="Life archive overview">
      <div class="lj-left">
        <div class="lj-small"><span class="lj-dot"></span> LIFE / {{ latest?.isToday ? 'TODAY · IN PROGRESS' : 'LATEST RECORD' }}</div>
        <h1 class="lj-day">{{ (current||latest)?.parts.number || '—' }}</h1>
        <p class="lj-month">{{ (current||latest)?.parts.month }} <span>{{ (current||latest)?.parts.year }}</span></p>
        <div class="lj-clock" aria-label="Current time UTC plus eight">
          <strong>{{ shortTime }}</strong><span>:{{ currentSeconds }}</span><small>UTC+08</small>
        </div>
        <p class="lj-caption">A quiet record of time, motion<br class="lj-break"> and attention.</p>
      </div>
      <div class="lj-visual">
        <svg class="lj-dial" viewBox="0 0 600 600" role="group" aria-label="Recorded daily desktop hours, phone hours, and steps">
          <circle cx="300" cy="300" r="143" class="lj-guide"/>
          <circle cx="300" cy="300" r="126" class="lj-guide lj-dashed"/>
          <circle cx="300" cy="300" r="254" class="lj-guide lj-dashed"/>
          <g v-for="d in dial" :key="d.day" class="lj-day-mark" :class="{ 'is-selected': current?.day===d.day, 'is-missing':d.missing }"
             role="button" tabindex="0" :aria-label="'Explore '+d.day+ (d.missing?' — no record':'')"
             @pointerenter="hoverDay=d.day" @pointerleave="hoverDay=''" @focus="hoverDay=d.day" @blur="hoverDay=''"
             @click="jumpTo(d.day)" @keydown.enter.prevent="jumpTo(d.day)" @keydown.space.prevent="jumpTo(d.day)">
            <title>{{ d.day }} · {{ fmt(d.desktop) }} h desktop · {{ fmt(d.phone) }} h phone · {{ fmt(d.steps,0) }} steps</title>
            <line :x1="d.point.x" :y1="d.point.y" :x2="d.deskEnd.x" :y2="d.deskEnd.y" class="lj-desktop-line"/>
            <line :x1="d.phoneStart.x" :y1="d.phoneStart.y" :x2="d.phoneEnd.x" :y2="d.phoneEnd.y" class="lj-phone-line"/>
            <circle :cx="d.point.x" :cy="d.point.y" r="3" class="lj-origin"/>
            <circle v-if="d.steps!=null" :cx="d.stepPoint.x" :cy="d.stepPoint.y" :r="2+4*d.steps/maxSteps" class="lj-step-dot"/>
            <circle :cx="d.point.x" :cy="d.point.y" r="15" class="lj-hit"/>
            <text v-if="d.showLabel" :x="d.label.x" :y="d.label.y" class="lj-dial-label" dominant-baseline="middle" text-anchor="middle">{{ d.parts.short }} {{ d.parts.number }}</text>
          </g>
          <g class="lj-center" aria-hidden="true">
            <text x="300" y="273" text-anchor="middle" class="lj-center-kicker">DESKTOP</text>
            <text x="300" y="320" text-anchor="middle" class="lj-center-value">{{ fmt(current?.desktop) }}<tspan class="lj-center-unit"> h</tspan></text>
            <text x="300" y="347" text-anchor="middle" class="lj-center-kicker">{{ current?.day || 'NO RECORD' }}</text>
          </g>
        </svg>
        <div class="lj-legend">
          <span><i></i> DESKTOP</span><span><i class="lj-legend-inner"></i> PHONE</span><span><i class="lj-legend-dot"></i> STEPS</span>
        </div>
        <div class="lj-coverage">{{ coverage }} / {{ days.length }} DAYS RECORDED · RELATIVE TO PERIOD MAXIMUM</div>
      </div>
      <div class="lj-hero-foot">
        <div class="lj-view-links" aria-label="Other life views">
          <button type="button" @click="emit('switch-view','matrix')">MATRIX</button>
          <button type="button" @click="emit('switch-view','feed')">FEED</button>
          <button type="button" @click="emit('switch-view','dashboard')">DASHBOARD</button>
          <button type="button" @click="emit('switch-view','stats')">STATS</button>
        </div>
        <button type="button" class="lj-scroll" @click="explore">SCROLL TO EXPLORE ↓</button>
        <span class="lj-updated">UPDATED {{ updated || '—' }}</span>
      </div>
    </section>

    <details v-if="alerts.length" class="lj-notes">
      <summary>SYSTEM NOTES <span>{{ alerts.length }} / VIEW ↓</span></summary>
      <div v-for="note in alerts" :key="note.id" class="lj-note">
        <strong>{{ note.title }}</strong>
        <p v-for="(line,i) in note.lines" :key="i">{{ line }}</p>
      </div>
    </details>
    <section ref="archive" class="lj-archive" aria-label="Daily records">
      <aside class="lj-rail">
        <p class="lj-small">THE ARCHIVE</p>
        <p class="lj-rail-number">{{ focusedArchive?.parts.number || '—' }}</p>
        <p class="lj-rail-month">{{ focusedArchive?.parts.month }} {{ focusedArchive?.parts.year }}</p>
        <div class="lj-date-ruler">
          <button v-for="d in newest" :key="d.day" type="button" :class="{ 'is-current': d.day===focusedArchive?.day,'is-missing':d.missing }"
            :aria-label="'Jump to '+d.day" @click="jumpTo(d.day)"><i></i><span>{{ d.parts.short }} {{ d.parts.number }}</span></button>
        </div>
      </aside>
      <div ref="items" class="lj-records">
        <article v-for="d in newest" :key="d.day" class="lj-record" :data-day="d.day">
          <div class="lj-record-top">
            <span>{{ d.parts.short }} {{ d.parts.number }}, {{ d.parts.year }} <em v-if="d.isToday"> / PARTIAL</em></span>
            <button v-if="!d.missing" type="button" @click="emit('open-day',d.day)">VIEW RECORD ↗</button>
          </div>
          <template v-if="!d.missing">
            <div class="lj-figures">
              <div><span>DESKTOP</span><b>{{ fmt(d.desktop) }}<small v-if="d.desktop!=null">h</small></b></div>
              <div><span>PHONE</span><b>{{ fmt(d.phone) }}<small v-if="d.phone!=null">h</small></b></div>
              <div><span>STEPS</span><b>{{ fmt(d.steps,0) }}</b></div>
              <div><span>{{ d.sleepBasis==='manual'?'SLEEP':'SLEEP EST.' }}</span><b>{{ fmt(d.sleep) }}<small v-if="d.sleep!=null">h</small></b></div>
            </div>
            <div v-if="d.segments.length" class="lj-composition" aria-label="Recorded activity by category">
              <div class="lj-comp-head"><span>RECORDED ACTIVITY</span><b>{{ fmt(d.activity) }} h</b></div>
              <div class="lj-composition-bar">
                <span v-for="(seg,i) in d.segments" :key="seg.name" :style="{width:seg.pct+'%',opacity:1-i*.105}" :title="seg.name+': '+fmt(seg.hours)+' h'"></span>
              </div>
              <ul class="lj-category-list">
                <li v-for="seg in d.segments" :key="seg.name"><span>{{ seg.name }}</span><b>{{ fmt(seg.hours) }} h</b></li>
              </ul>
            </div>
            <p v-else class="lj-empty">No activity breakdown recorded.</p>
          </template>
          <p v-else class="lj-empty">No record for this date.</p>
        </article>
        <div v-if="!newest.length" class="lj-empty">No days recorded yet.</div>
        <footer class="lj-archive-foot"><span>END OF AVAILABLE RECORDS</span><button @click="emit('switch-view','dashboard')">DETAILED ANALYSIS ↗</button></footer>
      </div>
    </section>
  </div>
</template>

<style scoped>
.life-journal { --lj-muted: color-mix(in srgb,var(--text-primary) 52%,var(--bg)); --lj-line:color-mix(in srgb,var(--text-primary) 20%,var(--bg)); font-family:'JetBrains Mono',ui-monospace,monospace; color:var(--text-primary); }
.lj-hero { position:relative; min-height:100svh; padding:110px clamp(28px,6vw,100px) 90px; display:grid; grid-template-columns:.88fr 1.12fr; align-items:center; gap:clamp(20px,5vw,90px); overflow:visible; }
.lj-left { min-width:0; }
.lj-small { font-size:10px; letter-spacing:.14em; color:var(--lj-muted); display:flex; align-items:center; gap:9px; }
.lj-dot { width:6px;height:6px;border-radius:50%;background:currentColor; }
.lj-day { margin:14px 0 0;font:400 clamp(140px,22vw,340px)/.82 Oswald,sans-serif;letter-spacing:-.07em; }
.lj-month { font:400 clamp(18px,3vw,45px)/1.25 Oswald,sans-serif;letter-spacing:.015em;margin:23px 0 28px; }
.lj-month span { color:var(--lj-muted);font-weight:300;margin-left:.4em; }
.lj-clock { display:flex;align-items:baseline;gap:5px;white-space:nowrap; }
.lj-clock strong { font:400 clamp(30px,5vw,66px)/1 'JetBrains Mono',monospace;letter-spacing:-.1em; }
.lj-clock > span { font-size:clamp(15px,2.2vw,29px);color:var(--lj-muted); }
.lj-clock small { margin-left:10px;font-size:10px;color:var(--lj-muted);letter-spacing:.08em; }
.lj-caption { margin:24px 0 0;font:400 clamp(14px,1.5vw,20px)/1.6 Georgia,serif;color:var(--lj-muted); }
.lj-visual { min-width:0;align-self:center; }
.lj-dial { width:100%;max-height:68svh;display:block;overflow:visible; }
.lj-guide { fill:none;stroke:var(--lj-line);stroke-width:1; }
.lj-dashed { stroke-dasharray:2 6; }
.lj-desktop-line { stroke:var(--text-primary);stroke-width:3;stroke-linecap:round;opacity:.72;transition:stroke-width .25s,opacity .25s; }
.lj-phone-line { stroke:var(--text-primary);stroke-width:2;opacity:.33; }
.lj-origin { fill:var(--lj-muted); }
.lj-step-dot { fill:none;stroke:var(--text-primary);stroke-width:1;opacity:.68; }
.lj-hit { fill:transparent;stroke:none; }
.lj-day-mark { cursor:pointer;outline:none; }
.lj-day-mark.is-selected .lj-desktop-line,.lj-day-mark:focus-visible .lj-desktop-line { stroke-width:6;opacity:1; }
.lj-day-mark.is-selected .lj-origin { fill:var(--text-primary); }
.lj-day-mark.is-missing .lj-origin { fill:none;stroke:var(--lj-muted);stroke-dasharray:1 2; }
.lj-dial-label { fill:var(--lj-muted);font:9px 'JetBrains Mono',monospace; }
.lj-center { pointer-events:none; }
.lj-center-kicker { fill:var(--lj-muted);font:10px 'JetBrains Mono',monospace;letter-spacing:.12em; }
.lj-center-value { fill:var(--text-primary);font:400 52px Oswald,sans-serif; }
.lj-center-unit { font-size:20px;fill:var(--lj-muted); }
.lj-legend { display:flex;justify-content:center;gap:clamp(15px,3vw,32px);font-size:9px;letter-spacing:.1em; }
.lj-legend span { display:flex;align-items:center;gap:7px; }
.lj-legend i { display:inline-block;background:var(--text-primary);width:16px;height:2px; }
.lj-legend .lj-legend-inner { opacity:.35; }
.lj-legend .lj-legend-dot { border:1px solid var(--text-primary);border-radius:50%;width:6px;height:6px;background:none; }
.lj-coverage { text-align:center;font-size:8px;color:var(--lj-muted);margin-top:11px;letter-spacing:.08em; }
.lj-hero-foot { position:absolute;bottom:30px;left:clamp(28px,6vw,100px);right:clamp(28px,6vw,100px);display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:18px;font-size:9px;letter-spacing:.08em;color:var(--lj-muted); }
.lj-view-links { display:flex;gap:16px; }
.lj-hero-foot button,.lj-record-top button,.lj-archive-foot button,.lj-date-ruler button { border:0;color:inherit;background:none;font:inherit;letter-spacing:inherit;text-align:left;white-space:nowrap; }
.lj-hero-foot button:hover,.lj-record-top button:hover,.lj-archive-foot button:hover { color:var(--text-primary); }
.lj-updated { text-align:right; }
.lj-notes { max-width: 1500px; margin: 0 auto; padding: 0 clamp(28px,6vw,100px); color: var(--lj-muted); font-size: 10px; }
.lj-notes summary { list-style: none; padding: 16px 0; border-top: 1px solid var(--lj-line); border-bottom: 1px solid var(--lj-line); display: flex; justify-content: space-between; cursor: pointer; letter-spacing: .1em; }
.lj-notes summary::-webkit-details-marker { display:none; }
.lj-note { padding: 15px 0; border-bottom: 1px solid var(--lj-line); }
.lj-note strong { color: var(--text-primary); }
.lj-note p { margin: 5px 0 0; }
.lj-archive { max-width:1500px; margin:auto; display:grid; grid-template-columns:minmax(180px,.75fr) 2.25fr; gap:clamp(36px,8vw,140px); padding:100px clamp(28px,6vw,100px) 140px; overflow:visible; align-items:start; }
.lj-rail { position:sticky;top:112px;align-self:start; }
.lj-rail-number { font:400 clamp(80px,12vw,180px)/.9 Oswald,sans-serif;letter-spacing:-.06em;margin:20px 0 8px; }
.lj-rail-month { font:16px/1.4 Oswald,sans-serif;color:var(--lj-muted);margin-bottom:32px; }
.lj-date-ruler { display:grid; grid-template-columns:repeat(3,1fr);gap:5px 8px; }
.lj-date-ruler button { color:var(--lj-muted);display:flex;align-items:center;gap:6px;padding:2px 0;min-width:0;font-size:8px; }
.lj-date-ruler button i { height:5px;width:5px;background:currentColor;border-radius:50%;flex:none; }
.lj-date-ruler button.is-current { color:var(--text-primary);font-weight:600; }
.lj-date-ruler button.is-missing i { background:none;border:1px solid currentColor; }
.lj-records { min-width:0; }
.lj-record { padding:28px 0 65px;border-top:1px solid var(--lj-line);min-height:240px;scroll-margin:90px; }
.lj-record-top { display:flex;justify-content:space-between;gap:18px;align-items:center;letter-spacing:.10em;font-size:11px;color:var(--lj-muted);margin-bottom:30px; }
.lj-record-top em { font-style:normal;opacity:.7; }
.lj-figures { display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px; }
.lj-figures div { min-width:0; }
.lj-figures div>span { font-size:9px;color:var(--lj-muted);letter-spacing:.1em;display:block; }
.lj-figures b { font:400 clamp(24px,4vw,58px)/1.2 Oswald,sans-serif;letter-spacing:-.025em;white-space:nowrap; }
.lj-figures small { font-size:.55em;color:var(--lj-muted);margin-left:2px; }
.lj-composition { margin-top:32px; }
.lj-comp-head { display:flex;justify-content:space-between;font-size:9px;letter-spacing:.08em;color:var(--lj-muted);margin-bottom:10px; }
.lj-comp-head b { font-weight:400;color:var(--text-primary); }
.lj-composition-bar { height:8px;display:flex;gap:2px;overflow:hidden; }
.lj-composition-bar span { background:var(--text-primary); }
.lj-category-list { list-style:none;display:flex;flex-wrap:wrap;gap:9px 24px;padding:0;margin:16px 0 0;font-size:10px; }
.lj-category-list li { display:flex;gap:8px;color:var(--lj-muted); }
.lj-category-list b { font-weight:400;color:var(--text-primary); }
.lj-empty { color:var(--lj-muted);font:italic 16px Georgia,serif;min-height:70px; }
.lj-archive-foot { display:flex;justify-content:space-between;align-items:center;color:var(--lj-muted);border-top:1px solid var(--lj-line);padding-top:24px;font-size:10px;letter-spacing:.04em; }
@media(max-width:800px){
  .lj-hero { grid-template-columns:1fr;gap:14px;padding:100px 22px 80px;min-height:100svh; }
  .lj-left { display:grid;grid-template-columns:auto 1fr;align-items:end;gap:6px 20px; }
  .lj-small { grid-column:1/-1; }
  .lj-day { font-size:clamp(86px,24vw,140px);margin:10px 0; }
  .lj-month { font-size:25px;margin:0 0 12px; }
  .lj-clock { grid-column:1/-1; }
  .lj-caption { display:none; }
  .lj-dial { max-height:52svh; }
  .lj-hero-foot { left:22px;right:22px;bottom:20px;grid-template-columns:1fr auto;font-size:8px; }
  .lj-updated { display:none; }
  .lj-view-links { gap:9px; }
  .lj-notes { max-width: 1500px; margin: 0 auto; padding: 0 clamp(28px,6vw,100px); color: var(--lj-muted); font-size: 10px; }
.lj-notes summary { list-style: none; padding: 16px 0; border-top: 1px solid var(--lj-line); border-bottom: 1px solid var(--lj-line); display: flex; justify-content: space-between; cursor: pointer; letter-spacing: .1em; }
.lj-notes summary::-webkit-details-marker { display:none; }
.lj-note { padding: 15px 0; border-bottom: 1px solid var(--lj-line); }
.lj-note strong { color: var(--text-primary); }
.lj-note p { margin: 5px 0 0; }
.lj-archive { grid-template-columns:1fr;padding:70px 22px 90px;gap:36px; }
  .lj-rail { position:relative;top:auto; }
  .lj-rail-number { font-size:70px; }
  .lj-date-ruler { grid-template-columns:repeat(6,1fr); }
  .lj-figures { grid-template-columns:repeat(2,minmax(0,1fr));gap:20px; }
  .lj-figures b { font-size:37px; }
}
</style>
