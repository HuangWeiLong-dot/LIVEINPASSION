const entry=(label,value,unit='',children=[])=>({label,value:value??'UNAVAILABLE',unit,children});
const present=(...xs)=>xs.filter(x=>x.value!=='UNAVAILABLE'||x.children.length);
const group=(label,value,children)=>entry(label,value,'',children.filter(Boolean));
const chunks=(label,rows)=>{
  if(rows.length<=6)return rows;
  const size=Math.ceil(rows.length/6);
  return Array.from({length:Math.ceil(rows.length/size)},(_,i)=>{
    const items=rows.slice(i*size,(i+1)*size);
    return group(label+' '+(i+1),items.length+' ITEMS',chunks(label,items));
  });
};
const status=(x,yes,no)=>x===true?yes:x===false?no:undefined;
const anon=(name)=>/wechat|messages|sms|telegram|whatsapp|messenger|signal|qq/i.test(name)?'MESSAGE':/gmail|mail|outlook|proton/i.test(name)?'MAIL':/instagram|xiaohongshu|xhs|weibo|twitter|facebook|tiktok|douyin|bilibili|reddit|discord/i.test(name)?'SOCIAL':/android|system|settings|clock|camera|packageinstaller|^com\./i.test(name)?'SYSTEM':'APP';
function timeLabel(value){
  if(!value)return undefined;
  const date=new Date(value);
  if(Number.isNaN(date.getTime()))return String(value);
  return new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(date).toUpperCase().replace(',',' ·');
}
export function dailyMusicBranch(m){
  const tracks=Array.isArray(m?.tracks)?m.tracks.filter(r=>Array.isArray(r)&&r.length>=2).map(([title,count])=>entry(String(title),count,'plays')):[];
  return group('MUSIC',m?.plays??'NO RECORDED PLAYS',[
    entry('LAST RECORDED TRACK',m?.last),entry('PLAYS',m?.plays,'plays'),
    group('TRACKS',tracks.length+' TRACKS',chunks('TRACKS',tracks))
  ]);
}
function musicBranch(m,rows){
  const history=(rows||[]).filter(r=>r.payload?.phone?.music).map(r=>group(r.day,r.payload.phone.music.plays??'UNAVAILABLE',dailyMusicBranch(r.payload.phone.music).children));
  const latest=(rows||[]).findLast(r=>r.payload?.phone?.music)?.payload?.phone?.music;
  const raw=m?.raw||m?.title||'';
  const split=String(raw).indexOf(' - ');
  const title=m?.artist?m?.title:split>0?String(raw).slice(split+3):raw;
  const artist=m?.artist||(split>0?String(raw).slice(0,split):undefined);
  const last=latest?.last;
  const observed=!!title&&m?.at&&Date.now()-new Date(m.at).getTime()<30*60*1000;
  const state=observed?'RECENT PLAYBACK':title?'LAST LIVE TRACK':last?'LAST RECORDED TRACK':'NO PLAYBACK REPORTED';
  return group('MUSIC',title||last||'NO PLAYBACK REPORTED',[
    entry('PLAYBACK STATUS',state),
    entry('TRACK',title||last),
    entry('ARTIST',artist),
    entry('ALBUM',m?.album),
    group('PLAYBACK DETAILS',m?.plays??latest?.plays??'UNAVAILABLE',[
      entry('PLAYS TODAY',m?.plays??latest?.plays,'plays'),entry('DURATION',m?.duration,'s'),
      entry('LAST LIVE EVENT',timeLabel(m?.at)),entry('SOURCE',title?'LIVE DEVICE':'DAILY RECORD')
    ]),
    group('PLAY HISTORY',history.length+' DAYS',chunks('DATES',history))
  ]);
}
export function liveBranches(s,rows=[]){
  if(!s)return [entry('LIVE CONNECTION','UNAVAILABLE'),musicBranch(null,rows)];
  const p=s.phone,d=s.desktop,w=s.watch,l=s.location,q=s.qa,m=p?.music;
  const groups=[];
  if(p){
    const counts=new Map();
    for(const [app,count] of p.notificationsTop||[]){const k=anon(String(app));counts.set(k,(counts.get(k)||0)+Number(count||0));}
    const notifications=group('NOTIFICATIONS',p.notifications??'UNAVAILABLE',[...counts].map(([label,value])=>entry(label,value)));
    groups.push(group('PHONE',status(p.screenOn,'SCREEN ON','SCREEN OFF')??'UNKNOWN',present(
      entry('BATTERY',p.battery?.level==null?null:Math.round(p.battery.level),'%',present(entry('POWER',status(p.battery?.charging,'CHARGING','ON BATTERY')),entry('LAST SAMPLE',timeLabel(p.battery?.at)))),
      entry('NETWORK',p.network?.mode?.toUpperCase()),notifications,entry('UNLOCKS',p.unlocks),group('CURRENT APP',p.app,present(entry('APPLICATION',p.app),entry('LAST SEEN',timeLabel(p.lastSeen)),entry('LAST EVENT',typeof p.lastEvent==='string'?p.lastEvent.replace(/_/g,' '):null))),musicBranch(m,rows)
    )));
  }
  if(d)groups.push(group('DESKTOP',d.running?'RUNNING':d.afk?'AFK':'IDLE',present(entry('APPLICATION',d.app),entry('CATEGORY',d.category),entry('SINCE',timeLabel(d.since)),entry('LAST SEEN',timeLabel(d.lastSeen)))));
  if(w)groups.push(group('WATCH',w.synced?'SYNCED':'LAST SNAPSHOT',present(entry('STEPS',w.steps,'steps'),entry('AVG HEART RATE',w.hrAvg,'bpm'),entry('MIN HEART RATE',w.hrMin,'bpm'),entry('DAY',w.day),entry('LAST SYNC',timeLabel(w.pushedAt)))));
  if(l)groups.push(group('LOCATION',l.stale?'STALE':l.mode==='moving'?'MOVING':'STAYING',present(entry('DISTRICT',l.district||l.city),entry('STAY',l.stayMinutes,'min'),entry('LAST SEEN',timeLabel(l.lastSeen)))));
  if(q)groups.push(group('LIVE Q&A','LAST ANSWER',present(entry('QUESTION',q.question),entry('ANSWER',q.answer),entry('TIME',timeLabel(q.ts)),entry('KIND',q.kind))));
  groups.push(musicBranch(m,rows));
  return groups.length?groups:[entry('LIVE CONNECTION','NO SIGNAL')];
}
export function trafficBranches(s){
  if(!s)return [entry('ANALYTICS','UNAVAILABLE')];
  const dates=(s.daily||[]).map(r=>group(r.day,r.pv??'UNAVAILABLE',present(entry('PAGE VIEWS',r.pv),entry('UNIQUE VISITORS',r.uv))));
  const months=(s.monthly||[]).map(r=>group(r.month,r.pv??'UNAVAILABLE',present(entry('PAGE VIEWS',r.pv),entry('UNIQUE VISITORS',r.uv))));
  const paths=(s.topPaths||[]).map(r=>entry((r.path==='/'||r.path==='/threshold')?'THRESHOLD':r.path,r.views,'views'));
  return [
    group('ALL TIME',s.totals?.visitors??'UNAVAILABLE',present(entry('PAGE VIEWS',s.totals?.pageViews),entry('UNIQUE VISITORS',s.totals?.visitors),entry('TRACKING SINCE',s.since))),
    group('TODAY',s.today?.visitors??'UNAVAILABLE',present(entry('PAGE VIEWS',s.today?.pageViews),entry('VISITORS',s.today?.visitors),entry('YESTERDAY VIEWS',s.today?.yesterdayPv))),
    entry('ONLINE NOW',s.onlineNow,'visitors'),
    group('DAILY TRAFFIC',dates.length+' DAYS',chunks('DATES',dates)),
    group('MONTHLY TRAFFIC',months.length+' MONTHS',chunks('MONTHS',months)),
    group('TOP PAGES',paths.length+' PAGES',chunks('PAGES',paths))
  ];
}
const sum=(rows,read)=>{const values=rows.map(r=>read(r.payload)).filter(v=>v!=null&&Number.isFinite(Number(v)));return values.length?values.reduce((s,v)=>s+Number(v),0):null;};
const daysOf=(rows,label,read)=>{const list=rows.filter(r=>r.payload).map(r=>({day:r.day,items:read(r.payload)})).filter(r=>r.items.length);return group(label,list.length+' DAYS',chunks('DATES',list.map(r=>group(r.day,r.items[0]?.value,r.items))));};
export function insightBranches(rows,patterns,github){
  const data=rows.filter(r=>r.payload);
  const health=daysOf(data,'HEART RATE',p=>present(entry('AVG HEART RATE',p.health?.hrAvg,'bpm'),entry('MIN',p.health?.hrMin,'bpm'),entry('MAX',p.health?.hrMax,'bpm'),entry('VO2MAX',p.health?.vo2max)));
  const runs=daysOf(data,'WORKOUTS',p=>present(entry('RUNS',p.health?.runs),entry('DISTANCE',p.health?.runKm,'km'),entry('TIME',p.health?.runMinutes,'min'),entry('PACE',p.health?.runPaceS,'s/km')));
  const weather=daysOf(data,'WEATHER',p=>present(entry('MIN TEMP',p.weather?.tempMin,'°C'),entry('MAX TEMP',p.weather?.tempMax,'°C'),entry('PRECIPITATION',p.weather?.precipMm,'mm'),entry('CONDITION',p.weather?.condition)));
  const food=daysOf(data,'NUTRITION',p=>present(entry('CALORIES',p.nutrition?.calories,'kcal'),entry('PROTEIN',p.nutrition?.proteinG,'g'),entry('CARBS',p.nutrition?.carbsG,'g'),entry('FAT',p.nutrition?.fatG,'g'),entry('MEALS',p.nutrition?.meals),entry('CONFIDENCE',p.nutrition?.confidence)));
  const places=daysOf(data,'PLACES',p=>present(entry('CITY',p.location?.city),entry('TRANSIT',p.location?.transitMinutes??p.location?.movingMinutes,'min'),entry('STAY',p.location?.stayMinutes,'min'),entry('SPAN',p.location?.spanKm,'km')));
  const ai=daysOf(data,'AI ACTIVITY',p=>present(entry('SPEND',p.ai?.cost,'CNY'),entry('CALLS',p.ai?.calls),group('MODELS',(p.ai?.models||[]).length+' MODELS',chunks('MODELS',(p.ai?.models||[]).map(([label,value])=>entry(label,value,'CNY')))),group('PROJECTS',(p.ai?.projects||[]).length+' PROJECTS',chunks('PROJECTS',(p.ai?.projects||[]).map(([label,value])=>entry(label,value,'CNY'))))));
  const sources=['desktop','phone','location','health','sleep','weather','nutrition','workouts','ai'].map(k=>entry(k.toUpperCase(),data.filter(r=>k==='desktop'?r.payload.trackedHours!=null:k==='workouts'?r.payload.workouts?.length:r.payload[k]!=null).length+'/'+rows.length,'days'));
  const findings=(patterns?.findings||[]).map(f=>group(String(f.a)+' / '+String(f.b),f.r,present(entry('CORRELATION',f.r,'r'),entry('LAG',f.lag),entry('SAMPLE',f.n),entry('Q VALUE',f.q),entry('95% CI',Array.isArray(f.ci)?f.ci.join(' – '):null))));
  const gh=github?.totals;
  const dev=gh?present(entry('CONTRIBUTIONS',gh.contributions),entry('COMMITS (90D)',gh.commits),entry('PULL REQUESTS (90D)',gh.prs),entry('ISSUES (90D)',gh.issues),entry('ACTIVE DAYS',gh.activeDays),group('HISTORY',github?.monthly?.length+' MONTHS',chunks('MONTHS',(github.monthly||[]).map(m=>entry(m.month||m.label,m.count))))):[entry('GITHUB','NO DATA YET')];
  return [
    group('ACTIVITY SUMMARY',data.length+' RECORDED DAYS',present(entry('DESKTOP HOURS',sum(data,p=>p.trackedHours),'h'),entry('PHONE HOURS',sum(data,p=>p.phone?.screenMinutes==null?null:p.phone.screenMinutes/60),'h'),entry('STEPS',sum(data,p=>p.health?.steps)),entry('WORK',sum(data,p=>(p.dimensions||p.categories)?.Work),'h'),entry('STUDY',sum(data,p=>(p.dimensions||p.categories)?.Study),'h'),entry('EST. SLEEP',sum(data,p=>p.sleep?.hours),'h'))),
    group('BODY & ENVIRONMENT','HISTORY',[health,runs,food,weather,places]),
    group('AI ACTIVITY',data.filter(r=>r.payload.ai).length+' DAYS',[ai]),
    group('DATA COVERAGE',data.length+'/'+rows.length+' DAYS',chunks('SOURCES',sources)),
    group('PATTERNS',findings.length+' FINDINGS',[entry('INTERPRETATION','CORRELATION, NOT CAUSATION'),...chunks('FINDINGS',findings)]),
    group('GITHUB',gh?.contributions??'UNAVAILABLE',dev)
  ];
}