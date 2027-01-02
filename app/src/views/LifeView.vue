<script setup>
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import LifeMatrix from '../components/LifeMatrix.vue';
import { LIFE_CMS_BASE as CMS_BASE } from '../data/lifeApi.js';

const CATEGORY_ORDER=['Work','Study','Life','Transport','Leisure','Health','Social','Other'];
const CATEGORY_INDEX=Object.fromEntries(CATEGORY_ORDER.map((c,i)=>[c,i]));
const MONTHS=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const data=ref(null),error=ref(false),loading=ref(true),clock=ref('--:--:--');
const nowMs=ref(Date.now()),lastUpdated=ref('—'),todayRef=ref(''),alerts=ref([]);
const dayDetail=ref(''),dayCloseRef=ref(null);
let active=false,abortCtl=null,pollTimer=null,clockTimer=null;
function fmt(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function daysWord(n) {
  return n === 1 ? 'day' : 'days';
}

function compact(n) {
  const v = Number(n || 0);
  if (v >= 1000000) return `${(v / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(v));
}

function round(n, digits = 1) {
  const v = Number(n);
  if (!Number.isFinite(v)) return null;
  const p = 10 ** digits;
  return Math.round(v * p) / p;
}

function sum(values) {
  return values.reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0);
}

function mean(values) {
  const valid = values.filter((v) => Number.isFinite(v));
  return valid.length ? sum(valid) / valid.length : null;
}

function kmLabel(km) {
  const v = Number(km);
  if (!Number.isFinite(v) || v <= 0) return '—';
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} km`;
}

function shortDay(d) {
  return d.slice(5).replace('-', '/');
}

function fullDay(d) {
  const [, mo, day] = d.split('-');
  return `${MONTHS[Number(mo) - 1]} ${day}`;
}

const WEEKDAY_LONG = [
  'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY',
];

function weekdayName(d) {
  const date = new Date(`${d}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '—';
  return WEEKDAY_LONG[(date.getUTCDay() + 6) % 7];
}

function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function shanghaiToday() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function formatTime(iso) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return '—';
  }
}

// D1 的 updated_at 是 "YYYY-MM-DD HH:MM:SS"（UTC，无后缀）
function formatWhen(value) {
  if (!value) return '—';
  let iso = String(value);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(iso)) {
    iso = `${iso.replace(' ', 'T')}Z`;
  }
  return formatTime(iso);
}

function tickClock() {
  nowMs.value = Date.now();
  try {
    clock.value = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());
  } catch {
    clock.value = new Date().toTimeString().slice(0, 8);
  }
}

function hoursLabel(h) {
  const v = Number(h) || 0;
  return `${v.toFixed(1)}h`;
}

function minutesLabel(m) {
  const v = Math.round(Number(m) || 0);
  if (v < 60) return `${v}m`;
  return `${Math.floor(v / 60)}h ${String(v % 60).padStart(2, '0')}m`;
}

/** 流量：聚合里单位是 MB。 */
function dataLabel(mb) {
  const v = Number(mb);
  if (!Number.isFinite(v) || v <= 0) return '0 MB';
  return v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : `${Math.round(v)} MB`;
}

/** 秒 → m:ss（区间时长用）。超过一小时补成 h:mm:ss。 */
function zoneTimeLabel(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function paceLabel(seconds) {
  const s = Math.round(Number(seconds));
  if (!Number.isFinite(s) || s <= 0) return '—';
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} /km`;
}

// ── 日历窗口 ────────────────────────────────────────────────────────────
//
// 以已存最新日为锚，向前最多 30 天，但不早于第一条数据 —— 新装几天时
// 不会出现 20 多根空柱。中间断档保留为 missing。

const rows = computed(() => {
  const days = [...(data.value?.days || [])].sort((a, b) => a.day.localeCompare(b.day));
  if (!days.length) return [];

  const byDay = new Map(days.map((d) => [d.day, d]));
  const latest = days[days.length - 1].day;
  const earliest = days[0].day;
  const candidate = addDays(latest, -29);
  const start = candidate > earliest ? candidate : earliest;

  const out = [];
  for (let day = start; day <= latest; day = addDays(day, 1)) {
    const payload = byDay.get(day) || null;
    out.push({
      day,
      payload,
      missing: !payload,
      isToday: day === todayRef.value,
    });
  }
  return out;
});

// 雷达要更大窗口（年 / 完整），所以单独留一份长历史；30 天窗口仍供页面其余图表。
// 长历史拉取失败时直接退回 30 天，雷达照常可用。

function pairRows(pairs, digits = 2) {
  const list = Array.isArray(pairs) ? pairs : [];
  const max = Math.max(...list.map(([, v]) => Number(v) || 0), 0.0001);
  return list.map(([name, value], i) => ({
    name,
    value: round(value, digits),
    pct: Math.max(((Number(value) || 0) / max) * 100, 2),
    rank: String(i + 1).padStart(2, '0'),
  }));
}

const dayView = computed(() => {
  const row = rows.value.find((r) => r.day === dayDetail.value);
  if (!row) return null;
  const p = row.payload;
  if (!p) return { row, payload: null };

  const categories = p.categories
    ? CATEGORY_ORDER
      .filter((c) => (p.categories[c] || 0) > 0)
      .map((c) => ({
        name: c,
        cat: CATEGORY_INDEX[c],
        hours: p.categories[c],
        pct: p.trackedHours ? (p.categories[c] / p.trackedHours) * 100 : 0,
      }))
    : [];

  // 桌面应用（小时）和浏览站点（分钟）都在聚合里，不额外拉 raw events。
  // 这里不截断：单日详情就是「完整列表」，聚合侧也已放宽到当天全部条目。
  const desktopApps = p.topApps?.length ? pairRows(p.topApps, 1) : [];
  const sites = p.topSites?.length ? pairRows(p.topSites, 1) : [];

  const workouts = Array.isArray(p.workouts)
    ? p.workouts.filter((w) => w && w.start)
    : [];

  const h = p.health;
  const healthRows = h ? [
    h.steps != null && ['STEPS', fmt(h.steps)],
    h.hrAvg != null && ['AVG HR', `${Math.round(h.hrAvg)} bpm`],
    h.hrMin != null && ['MIN HR', `${Math.round(h.hrMin)} bpm`],
    h.runs != null && ['RUNS', String(Math.round(h.runs))],
    h.runKm != null && ['DISTANCE', `${h.runKm.toFixed(2)} km`],
    h.runMinutes != null && ['RUN TIME', minutesLabel(h.runMinutes)],
    h.runPaceS != null && h.runPaceS > 0 && ['BEST PACE', paceLabel(h.runPaceS)],
    h.vo2max != null && ['VO2MAX', String(h.vo2max)],
  ].filter(Boolean) : [];

  const l = p.location;
  const districts = l?.districts?.length ? pairRows(l.districts) : [];

  const ph = p.phone;
  const phoneApps = ph?.topApps?.length ? pairRows(ph.topApps, 1) : [];
  // 2026-11-25 新增的手机状态量。没有的项直接不出现，避免一排 "—"。
  const moving = ph?.activity
    ? ['walking', 'running', 'cycling', 'vehicle', 'onFoot']
      .reduce((s, k) => s + (Number(ph.activity[k]) || 0), 0)
    : 0;
  const phoneFacts = ph ? [
    ph.typing?.chars != null && ['TYPED', `${fmt(ph.typing.chars)} chars`],
    ph.photos?.added != null && ['PHOTOS ADDED', `+${fmt(ph.photos.added)}`],
    ph.steps != null && ['STEPS', fmt(ph.steps)],
    ph.traffic && ['MOBILE DATA', dataLabel(ph.traffic.mobileMB)],
    ph.traffic && ['WI-FI DATA', dataLabel(ph.traffic.wifiMB)],
    ph.activity && ['IN MOTION', minutesLabel(moving)],
    ph.state?.dndMinutes != null && ['DO NOT DISTURB', minutesLabel(ph.state.dndMinutes)],
    ph.state?.silentMinutes != null && ['SILENT / VIBRATE', minutesLabel(ph.state.silentMinutes)],
    ph.notifications?.clicked != null && ['NOTIF OPENED', fmt(ph.notifications.clicked)],
    ph.notifications?.dismissed != null && ['NOTIF DISMISSED', fmt(ph.notifications.dismissed)],
    ph.notifications?.cleared != null && ['NOTIF CLEARED', fmt(ph.notifications.cleared)],
    ph.appChanges?.installed?.length && ['APPS INSTALLED', ph.appChanges.installed.join(', ')],
    ph.appChanges?.uninstalled?.length && ['APPS REMOVED', ph.appChanges.uninstalled.join(', ')],
  ].filter(Boolean) : [];

  const a = p.ai;
  const aiGroups = a ? [
    a.models?.length && { kind: 'MODELS', rows: pairRows(a.models) },
    a.projects?.length && { kind: 'PROJECTS', rows: pairRows(a.projects) },
  ].filter(Boolean) : [];

  return {
    row,
    payload: p,
    categories,
    desktopApps,
    sites,
    workouts,
    healthRows,
    districts,
    phoneApps,
    phoneFacts,
    aiGroups,
  };
});


function openDay(day){
  if(!day)return;
  dayDetail.value=day;
  nextTick(()=>dayCloseRef.value?.focus());
}
function closeDay(){dayDetail.value='';}
function onDayKey(event){if(event.key==='Escape'&&dayDetail.value)closeDay();}
async function loadAlerts(signal){
  try{const res=await fetch(CMS_BASE+'/api/life/alerts',{cache:'no-store',signal});if(!res.ok)return;const json=await res.json();alerts.value=Array.isArray(json.alerts)?json.alerts:[];}catch{}
}
async function load(){
  abortCtl?.abort();const controller=new AbortController();abortCtl=controller;
  loadAlerts(controller.signal);
  try{
    const res=await fetch(CMS_BASE+'/api/life?days=30',{cache:'no-store',signal:controller.signal});
    if(!res.ok)throw Error('LIFE '+res.status);
    const json=await res.json();
    if(controller.signal.aborted)return;
    todayRef.value=shanghaiToday();data.value=json;error.value=false;
    lastUpdated.value=formatWhen(json.updatedAt||json.generatedAt);
    loading.value=false;
  }catch(err){if(err.name!=='AbortError'){error.value=!data.value;loading.value=false;}}
}
function start(){
  if(active)return;
  active=true;document.documentElement.classList.remove("brain-pointer");window.scrollTo(0,0);todayRef.value=shanghaiToday();tickClock();clockTimer=setInterval(tickClock,1000);
  window.addEventListener('keydown',onDayKey);load();pollTimer=setInterval(load,60000);
}
function stop(){
  if(!active)return;
  active=false;closeDay();window.removeEventListener('keydown',onDayKey);
  clearInterval(clockTimer);clearInterval(pollTimer);abortCtl?.abort();abortCtl=null;
  document.documentElement.classList.remove('matrix-boot');
}
onMounted(start);onActivated(start);onDeactivated(stop);onBeforeUnmount(stop);
</script>

<template>
  <main class="matrix-page" :class="{'matrix-loading':loading}">
    <div v-if="loading" class="matrix-boot-surface" aria-label="Loading LIFE"></div>
    <template v-else>
      <LifeMatrix :rows="rows" :clock="clock" :updated="lastUpdated" :alerts="alerts"
        :record-day="dayDetail" :patterns="data?.patterns || null" @open-day="openDay" />
      <div v-if="error" class="matrix-load-error"><p>Historical data unavailable.</p><button @click="load">RETRY</button></div>
    </template>
    <Teleport v-if="dayDetail" to="#life-matrix-record">
      <Transition name="matrix-record">
        <div v-if="dayDetail" class="matrix-record-backdrop" @click.self="closeDay">
          <div
            class="matrix-record-modal"
            
            role="dialog"
            aria-modal="false"
            :aria-label="`${fullDay(dayDetail)} data`"
          >
            <div class="matrix-record-head">
              <div>
                <span class="matrix-record-kicker">
                  Single day · {{ weekdayName(dayDetail) }}
                  <template v-if="dayDetail === todayRef"> · TODAY · IN PROGRESS</template>
                </span>
                <h3>{{ fullDay(dayDetail) }}</h3>
              </div>
              <button
                ref="dayCloseRef"
                class="matrix-record-close"
                aria-label="Close day view"
                @click="closeDay"
              >CLOSE <span aria-hidden="true">×</span></button>
            </div>

            <template v-if="dayView?.payload">
              <div class="matrix-record-stats">
                <span>
                  <em>TRACKED</em>
                  <b>{{ dayView.payload.trackedHours == null ? '—' : hoursLabel(dayView.payload.trackedHours) }}</b>
                </span>
                <span>
                  <em>STEPS</em>
                  <b>{{ dayView.payload.health?.steps == null ? '—' : fmt(dayView.payload.health.steps) }}</b>
                </span>
                <span>
                  <em>TRANSIT</em>
                  <b>{{
                    (dayView.payload.location?.transitMinutes ?? dayView.payload.location?.movingMinutes) == null
                      ? '—'
                      : minutesLabel(dayView.payload.location.transitMinutes ?? dayView.payload.location.movingMinutes)
                  }}</b>
                </span>
                <span>
                  <em>UNLOCKS</em>
                  <b>{{ dayView.payload.phone?.unlocks == null ? '—' : fmt(dayView.payload.phone.unlocks) }}</b>
                </span>
                <span>
                  <em>AI SPEND</em>
                  <b>{{ dayView.payload.ai?.cost == null ? '—' : `¥${dayView.payload.ai.cost.toFixed(2)}` }}</b>
                </span>
              </div>

              <div class="matrix-record-body">
                <div class="matrix-record-grid">
                  <section v-if="dayView.categories.length" class="matrix-record-block">
                    <h4>CATEGORIES</h4>
                    <div v-for="c in dayView.categories" :key="c.name" class="matrix-record-row">
                      <i class="matrix-record-swatch"></i>
                      <span class="matrix-record-name">{{ c.name }}</span>
                      <span class="matrix-record-num">{{ hoursLabel(c.hours) }}</span>
                      <span class="matrix-record-track">
                        <span
                          class="matrix-record-fill"
                          :style="{
                            width: c.pct + '%',
                          }"
                        ></span>
                      </span>
                    </div>
                  </section>

                  <section
                    v-if="dayView.desktopApps.length || dayView.sites.length"
                    class="matrix-record-block"
                  >
                    <h4>DESKTOP</h4>

                    <h5 v-if="dayView.desktopApps.length">
                      APPLICATIONS · {{ dayView.desktopApps.length }}
                    </h5>
                    <div v-for="a in dayView.desktopApps" :key="a.name" class="matrix-record-row">
                      <span class="matrix-record-rank">{{ a.rank }}</span>
                      <span class="matrix-record-name">{{ a.name }}</span>
                      <span class="matrix-record-num">{{ hoursLabel(a.value) }}</span>
                      <span class="matrix-record-track">
                        <span
                          class="matrix-record-fill"
                          :style="{
                            width: a.pct + '%',
                          }"
                        ></span>
                      </span>
                    </div>

                    <h5 v-if="dayView.sites.length">SITES · {{ dayView.sites.length }}</h5>
                    <div v-for="s in dayView.sites" :key="s.name" class="matrix-record-row">
                      <span class="matrix-record-rank">{{ s.rank }}</span>
                      <span class="matrix-record-name">{{ s.name }}</span>
                      <span class="matrix-record-num">{{ minutesLabel(s.value) }}</span>
                      <span class="matrix-record-track">
                        <span
                          class="matrix-record-fill"
                          :style="{
                            width: s.pct + '%',
                          }"
                        ></span>
                      </span>
                    </div>
                  </section>

                  <section v-if="dayView.healthRows.length" class="matrix-record-block">
                    <h4>HEALTH</h4>
                    <div v-for="r in dayView.healthRows" :key="r[0]" class="matrix-record-kv-row">
                      <span>{{ r[0] }}</span><b>{{ r[1] }}</b>
                    </div>
                  </section>

                  <section v-if="dayView.workouts.length" class="matrix-record-block">
                    <h4>WORKOUTS · {{ dayView.workouts.length }}</h4>
                    <div v-for="(w, i) in dayView.workouts" :key="i" class="matrix-record-workout">
                      <div class="matrix-record-workout-head">
                        <span>{{ formatTime(w.start) }} · {{ w.name || 'WORKOUT' }}</span>
                        <b>{{ w.km != null ? `${Number(w.km).toFixed(2)} KM` : '—' }}</b>
                      </div>
                      <div class="matrix-record-workout-meta">
                        <span v-if="w.minutes != null">{{ minutesLabel(w.minutes) }}</span>
                        <span v-if="w.paceS != null">{{ paceLabel(w.paceS) }}</span>
                        <span v-if="w.avgHr != null">
                          HR {{ Math.round(w.avgHr) }}<template v-if="w.maxHr != null">–{{ Math.round(w.maxHr) }}</template>
                        </span>
                        <span v-if="w.ascentM != null">{{ Math.round(w.ascentM) }} M ↑</span>
                        <span v-if="w.calories != null">{{ Math.round(w.calories) }} KCAL</span>
                      </div>
                    </div>
                  </section>

                  <section v-if="dayView.payload.location" class="matrix-record-block">
                    <h4>PLACES · {{ dayView.payload.location.city || 'UNKNOWN CITY' }}</h4>
                    <div v-for="d in dayView.districts" :key="d.name" class="matrix-record-row">
                      <span></span>
                      <span class="matrix-record-name">{{ d.name }}</span>
                      <span class="matrix-record-num">{{ hoursLabel(d.hours) }}</span>
                      <span class="matrix-record-track">
                        <span
                          class="matrix-record-fill"
                          :style="{
                            width: d.pct + '%',
                          }"
                        ></span>
                      </span>
                    </div>
                    <div class="matrix-record-kv-row">
                      <span>STAYING</span>
                      <b>{{ minutesLabel(dayView.payload.location.stayMinutes) }}</b>
                    </div>
                    <div class="matrix-record-kv-row">
                      <span>MAX SPAN</span>
                      <b>{{ kmLabel(dayView.payload.location.spanKm) }}</b>
                    </div>
                    <div class="matrix-record-kv-row">
                      <span>GPS POINTS</span>
                      <b>{{ dayView.payload.location.points == null ? '—' : fmt(dayView.payload.location.points) }}</b>
                    </div>
                  </section>

                  <section v-if="dayView.payload.phone" class="matrix-record-block">
                    <h4>PHONE</h4>
                    <div class="matrix-record-kv-row">
                      <span>SCREEN TIME</span>
                      <b>{{ minutesLabel(dayView.payload.phone.screenMinutes) }}</b>
                    </div>
                    <div class="matrix-record-kv-row">
                      <span>APP SWITCHES</span>
                      <b>{{ dayView.payload.phone.appSwitches == null ? '—' : fmt(dayView.payload.phone.appSwitches) }}</b>
                    </div>
                    <div v-for="f in dayView.phoneFacts" :key="f[0]" class="matrix-record-kv-row">
                      <span>{{ f[0] }}</span>
                      <b>{{ f[1] }}</b>
                    </div>
                    <div v-for="a in dayView.phoneApps" :key="a.name" class="matrix-record-row">
                      <span class="matrix-record-rank">{{ a.rank }}</span>
                      <span class="matrix-record-name">{{ a.name }}</span>
                      <span class="matrix-record-num">{{ minutesLabel(a.value) }}</span>
                      <span class="matrix-record-track">
                        <span
                          class="matrix-record-fill"
                          :style="{
                            width: a.pct + '%',
                          }"
                        ></span>
                      </span>
                    </div>
                  </section>

                  <section v-if="dayView.payload.ai" class="matrix-record-block">
                    <h4>AI SPEND</h4>
                    <div class="matrix-record-kv-row">
                      <span>TOTAL</span>
                      <b>{{ dayView.payload.ai.cost == null ? '—' : `¥${dayView.payload.ai.cost.toFixed(2)}` }}</b>
                    </div>
                    <div class="matrix-record-kv-row">
                      <span>CALLS</span>
                      <b>{{ dayView.payload.ai.calls == null ? '—' : fmt(dayView.payload.ai.calls) }}</b>
                    </div>
                    <div v-for="g in dayView.aiGroups" :key="g.kind" class="matrix-record-subgroup">
                      <h5>{{ g.kind }}</h5>
                      <div v-for="r in g.rows" :key="r.name" class="matrix-record-row">
                        <span class="matrix-record-rank">{{ r.rank }}</span>
                        <span class="matrix-record-name">{{ r.name }}</span>
                        <span class="matrix-record-num">¥{{ r.value.toFixed(2) }}</span>
                        <span class="matrix-record-track">
                          <span
                            class="matrix-record-fill"
                            :style="{
                              width: r.pct + '%',
                            }"
                          ></span>
                        </span>
                      </div>
                    </div>
                  </section>
                </div>

                <p class="matrix-record-foot">
                  Aggregated snapshot · full URLs, page titles and coordinates live in THE ARCHIVE
                </p>
              </div>
            </template>

            <p v-else class="matrix-record-empty">
              No aggregate data recorded for this day.
            </p>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- 今日卡片的分类详情：只看桌面 / 手机 / AI 其中一类，列全不截断 -->

  </main>
</template>

<style scoped>
:global(html:has(.matrix-page)),:global(body:has(.matrix-page)){height:100%;max-height:100%;overflow:hidden!important;overscroll-behavior:none}
.matrix-page{position:fixed;inset:0;z-index:1;height:100%;height:100dvh;width:100%;background:var(--bg);color:var(--text-primary);overflow:hidden;overscroll-behavior:none}
.matrix-boot-surface{width:100%;height:100svh;background:var(--bg)}
.matrix-load-error{position:absolute;top:70px;left:50%;transform:translateX(-50%);z-index:8;padding:8px 16px;background:var(--bg);font:12px 'JetBrains Mono',monospace;color:var(--text-secondary)}
.matrix-load-error button{background:none;border:0;border-bottom:1px solid currentColor;color:inherit;font:inherit}
.matrix-record-backdrop{position:absolute;inset:0;pointer-events:none}
.matrix-record-modal{position:relative;width:100%;height:100%;box-sizing:border-box;max-height:100%;overflow:auto;overscroll-behavior:contain;pointer-events:auto;background:color-mix(in srgb,var(--bg) 98%,transparent);border:1px solid color-mix(in srgb,var(--text-primary) 18%,var(--bg));box-shadow:0 20px 55px #0005;padding:26px;color:var(--text-primary);font:11px/1.5 'JetBrains Mono',monospace;scrollbar-width:thin;scrollbar-color:var(--text-secondary) transparent}
.matrix-record-head{position:sticky;top:-26px;background:var(--bg);z-index:1;display:flex;justify-content:space-between;align-items:start;padding:15px 0 18px;gap:15px}
.matrix-record-kicker{font-size:9px;color:var(--text-secondary);letter-spacing:.12em;text-transform:uppercase}
.matrix-record-head h3{font:400 34px/1 'Oswald',sans-serif;letter-spacing:.04em;margin:8px 0 0;text-transform:uppercase}
.matrix-record-close{align-self:start;background:none;border:none;border-bottom:1px solid var(--text-secondary);color:var(--text-secondary);font:10px 'JetBrains Mono',monospace;padding:5px 0;white-space:nowrap}
.matrix-record-close:hover{color:var(--text-primary)}
.matrix-record-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px 10px;padding:8px 0 22px}
.matrix-record-stats>span{display:grid;gap:4px;min-width:0}
.matrix-record-stats em{font-style:normal;font-size:9px;letter-spacing:.12em;color:var(--text-secondary)}
.matrix-record-stats b{font:400 23px/1 'Oswald',sans-serif;letter-spacing:.01em}
.matrix-record-grid{display:grid;gap:26px}
.matrix-record-block{width:auto;overflow:visible}
.matrix-record-block h4{font-size:10px;letter-spacing:.15em;font-weight:400;margin:0 0 14px;padding-top:13px;border-top:1px solid var(--border);color:var(--text-secondary)}
.matrix-record-block h5{font:400 9px 'JetBrains Mono',monospace;color:var(--text-secondary);margin:14px 0 8px;letter-spacing:.08em}
.matrix-record-row{display:grid;grid-template-columns:18px minmax(0,1fr) auto;gap:4px 9px;align-items:center;padding:7px 0}
.matrix-record-rank,.matrix-record-swatch{font-size:9px;color:var(--text-secondary)}
.matrix-record-swatch{display:block;width:7px;height:7px;background:var(--text-secondary)}
.matrix-record-name{overflow-wrap:anywhere}
.matrix-record-num{text-align:right;white-space:nowrap}
.matrix-record-track{grid-column:2/-1;height:1px;background:var(--border);overflow:hidden}
.matrix-record-fill{height:1px;background:var(--text-primary);display:block}
.matrix-record-kv-row{display:flex;justify-content:space-between;gap:14px;padding:6px 0;align-items:baseline}
.matrix-record-kv-row span{color:var(--text-secondary)}
.matrix-record-kv-row b{font-weight:400;text-align:right;overflow-wrap:anywhere}
.matrix-record-workout{padding:9px 0}
.matrix-record-workout-head{display:flex;justify-content:space-between;gap:12px}
.matrix-record-workout-meta{display:flex;flex-wrap:wrap;gap:8px;font-size:9px;color:var(--text-secondary);margin-top:6px}
.matrix-record-foot,.matrix-record-empty{color:var(--text-secondary);font-size:10px;line-height:1.6;padding:14px 0;margin:0}
@media(max-width:700px){.matrix-record-modal{padding:16px}.matrix-record-head{top:-16px}.matrix-record-head h3{font-size:28px}.matrix-record-stats b{font-size:19px}}
</style>