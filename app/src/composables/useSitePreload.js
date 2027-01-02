import { reactive } from 'vue';
import { blogPosts } from '../data/blogPosts.js';
import { mePhotos, mePhotoByName } from '../data/mePhotos.js';
import albumContent from '../data/content/albums.json';
import { showcaseData } from '../data/showcase.js';

const CONCURRENCY = 6;
const QUICK_COUNT = 30;
const ESSENTIAL_MAX_MS = 45000;
const STALL_MS = 45000;

export const sitePreload = reactive({
  active:false, scope:'quick', status:'idle', done:0, total:0,
  failed:0, progress:100, etaSec:0,
});

let run=null;
const isMediaURL=url=>/\.(?:jpe?g|png|webp|avif|gif|svg)(?:$|[?#])/i.test(url);
const isAudioOrVideo=url=>/\.(?:mp3|flac|wav|aac|ogg|m4a|mp4|webm|mov|mkv)(?:$|[?#])/i.test(url)
  || /\/music\//i.test(url);

function normalizedURL(raw){
  if(typeof raw!=='string'||!raw.trim()||isAudioOrVideo(raw))return null;
  try {
    const url=new URL(raw,location.origin);
    if(!['http:','https:'].includes(url.protocol))return null;
    url.hash='';
    return url.href;
  }catch{return null;}
}

function imageEntries(full){
  const urls=new Set();
  const add=raw=>{const url=normalizedURL(raw);if(url)urls.add(url);};
  const photo=p=>{
    if(!p)return;
    add(p.src||p.fullSrc);
    if(full)add(p.fullSrc);
  };
  add(showcaseData.latestEcho?.image);
  add(showcaseData.latestPhotography?.image);
  showcaseData.selected.forEach(item=>add(item.image));
  for(const album of (albumContent.albums||[]).filter(a=>a.kind==='photography')){
    for(const p of album.photos||[])photo(p);
  }
  for(const post of blogPosts){
    photo(post.image);
    if(full){
      // Only inline image resources, never credit links or linked pages.
      const html=document.createElement('template');html.innerHTML=post.body||'';
      for(const img of html.content.querySelectorAll('img, picture source')){
        add(img.getAttribute('src'));
        for(const candidate of (img.getAttribute('srcset')||'').split(',')){
          add(candidate.trim().split(/\s+/)[0]);
        }
      }
    }
  }
  for(const album of albumContent.albums||[]){
    for(const p of album.photos||[])photo(p);
  }
  mePhotos.forEach(name=>photo(mePhotoByName(name)));
  return [...urls];
}

async function fetchAsset(url,owner){
  const controller=new AbortController();
  owner.controllers.add(controller);
  let timer;
  const touch=()=>{clearTimeout(timer);timer=setTimeout(()=>controller.abort('resource stalled'),STALL_MS);};
  try{
    touch();
    const headers=isMediaURL(url)?{Accept:'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'}:{};
    const response=await fetch(url,{cache:'force-cache',credentials:'same-origin',signal:controller.signal,headers});
    if(!response.ok||response.type==='opaque')throw new Error('HTTP '+response.status);
    const contentType=response.headers.get('content-type')||'';
    if(contentType.includes('text/html'))throw new Error('unexpected HTML response');
    // The asset is complete only after every byte has been received.
    if(response.body){
      const reader=response.body.getReader();
      try{
        while(true){const chunk=await reader.read();if(chunk.done)break;touch();}
      }finally{reader.releaseLock();}
    }else await response.arrayBuffer();
  }finally{
    clearTimeout(timer);owner.controllers.delete(controller);
  }
}

async function collectJobs(owner){
  const full=owner.scope==='full',urls=new Set(imageEntries(full).slice(0,full?Infinity:QUICK_COUNT));
  const extra=[];
  if(full){
    const manifestURL=new URL('preload-manifest.json',location.origin+'/');
    const response=await fetch(manifestURL,{cache:'no-store'});
    if(!response.ok)throw new Error('Content manifest HTTP '+response.status);
    const manifest=await response.json();
    if(manifest.version!==1||!Array.isArray(manifest.files))throw new Error('Invalid content manifest');
    for(const raw of manifest.files){
      const url=normalizedURL(raw);
      if(url&&new URL(url).origin===location.origin)urls.add(url);
    }
    // Vite's development server serves source modules, not hashed output
    // chunks. Warm the real router's lazy loaders without mounting the views.
    if(import.meta.env.DEV){
      const {default:router}=await import('../router/index.js');
      const loaders=new Set(router.getRoutes().map(route=>route.components?.default).filter(component=>typeof component==='function'));
      for(const [index,load] of [...loaders].entries())extra.push({id:'page-module:'+index,load:()=>load()});
      // Loading the declared face fetches the actual selected font format.
      if(document.fonts)for(const [index,face] of [...document.fonts].entries()){
        extra.push({id:'font:'+index,load:()=>face.load()});
      }
    }
  }
  return [...urls].map(url=>({id:url,load:()=>fetchAsset(url,owner)})).concat(extra);
}

function updateProgress(){
  const total=sitePreload.total;
  sitePreload.progress=total?Math.min(100,Math.floor(sitePreload.done/total*100)):0;
}
function finish(owner,status){
  if(owner.stopped)return;
  owner.stopped=true;clearTimeout(owner.essentialTimer);
  for(const controller of owner.controllers)controller.abort('entry released');
  sitePreload.active=false;sitePreload.status=status;sitePreload.etaSec=0;
  // Do not silently convert unavailable/skipped resources to 100%.
  if(status==='complete')sitePreload.progress=100;
  owner.resolve();
}

export function skipSitePreload(){
  if(run&&!run.stopped)finish(run,'skipped');
}

async function work(owner,jobs){
  owner.failed=[];sitePreload.failed=0;sitePreload.status='running';
  let cursor=0,processed=0;
  const started=performance.now();
  async function worker(){
    while(!owner.stopped&&cursor<jobs.length){
      const job=jobs[cursor++];
      try{
        await job.load();
        if(!owner.stopped)sitePreload.done++;
      }catch(error){
        if(!owner.stopped){
          owner.failed.push(job);sitePreload.failed=owner.failed.length;
          if(import.meta.env.DEV)console.warn('[Full content] Failed asset:',job.id,error?.message);
        }
      }
      if(owner.stopped)return;
      processed++;
      updateProgress();
      const remaining=jobs.length-processed;
      sitePreload.etaSec=processed?Math.max(0,Math.round((performance.now()-started)/1000/processed*remaining)):0;
    }
  }
  await Promise.all(Array.from({length:Math.min(CONCURRENCY,jobs.length)},worker));
  if(owner.stopped)return;
  sitePreload.etaSec=0;
  if(owner.failed.length){
    // FULL is a guarantee, never an automatic partial success.
    if(owner.scope==='full'){sitePreload.status='incomplete';return;}
    finish(owner,'partial');return;
  }
  finish(owner,'complete');
}

async function prepare(owner){
  sitePreload.status='planning';sitePreload.failed=0;owner.planFailed=false;
  try{
    const jobs=await collectJobs(owner);
    if(owner.stopped)return;
    sitePreload.total=jobs.length;sitePreload.done=0;updateProgress();
    if(!jobs.length){finish(owner,'complete');return;}
    await work(owner,jobs);
  }catch{
    if(owner.stopped)return;
    owner.planFailed=true;sitePreload.failed=1;sitePreload.status='incomplete';
  }
}

export function retrySitePreload(){
  if(!run||run.stopped||sitePreload.status!=='incomplete')return;
  if(run.planFailed){prepare(run);return;}
  work(run,[...run.failed]);
}

export function preloadSiteImages(scope='quick'){
  if(run)return run.promise;
  const owner={scope:scope==='full'?'full':'quick',controllers:new Set(),failed:[],stopped:false,planFailed:false};
  owner.promise=new Promise(resolve=>{owner.resolve=resolve;});
  run=owner;
  Object.assign(sitePreload,{active:true,scope:owner.scope,status:'planning',done:0,total:0,failed:0,progress:0,etaSec:0});
  if(owner.scope==='quick')owner.essentialTimer=setTimeout(()=>finish(owner,'partial'),ESSENTIAL_MAX_MS);
  prepare(owner);
  return owner.promise;
}
