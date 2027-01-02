// Real fragments selected from the existing public-facing archive.
// No invented journal records, measurements or biographical details.
import { blogPosts } from './blogPosts.js';
import { reverieFragments } from './fragments.js';
import albumContent from './content/albums.json';
import { mePhotos, mePhotoByName } from './mePhotos.js';
import lumenContact from '../assets/board/lumen-contact.webp';
import duskImage from '../assets/board/archive-dusk.webp';
import windowImage from '../assets/board/archive-window.webp';
import riverImage from '../assets/board/archive-river.webp';
import animaImage from '../assets/board/archive-anima.webp';
import stillImage from '../assets/board/archive-still.webp';
import me0 from '../assets/board/archive-me-0.webp';
import me1 from '../assets/board/archive-me-1.webp';
import me2 from '../assets/board/archive-me-2.webp';

const own=albumContent.albums.find(a=>a.person==='HuangWeiLong')?.photos||[];
const photo=(i)=>own[i%Math.max(1,own.length)]||{};
const localPhotos={0:duskImage,5:windowImage,2:riverImage};
const me=(i)=>[me0,me1,me2][i]||mePhotoByName(mePhotos[i])?.src;
const text=html=>String(html||'').replace(/<br\s*\/?>/gi,'\n').replace(/<\/p>/gi,'\n\n').replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').trim();
const cleanDate=s=>String(s||'').split(' · ')[0];
const titleFor=p=>String(p.filename||'Photographic study').replace(/\.[^.]+$/,'');
const echo=(slug)=>blogPosts.find(p=>p.slug===slug)||blogPosts[0]||{};
const time=echo('time'),anima=echo('anima'),still=echo('still-i');
const fragment=reverieFragments.find(f=>f.id===160)||reverieFragments[0]||{};
const recent=blogPosts.slice(0,4).map(p=>({when:String(p.date||'').split(' · ')[0],title:p.title}));
function photograph(id,i,pos){
  const p=photo(i);
  return {id,kind:'photo',title:titleFor(p),date:String(p.createdAt||'').slice(0,10),image:localPhotos[i]||p.src,to:'/afterimage',...pos};
}
// Each item occupies integer grid cells; images are full-bleed. Both the
// 24 x 12 desktop grid and 12 x 16 mobile grid tile the full board exactly.
const place=(item,grid,mobileGrid)=>({...item,grid,mobileGrid});
const persona=(id,name,slug,image,grid,mobileGrid)=>place({id,kind:'persona',title:name,image,to:'/echoes/'+slug},grid,mobileGrid);
const type=(id,title,lines,grid,mobileGrid)=>place({id,kind:'type',title,lines,to:'/individuation'},grid,mobileGrid);
export const memoryFragments=[
  place(photograph('photograph-dusk',0,{}),[0,0,5,3],[0,0,4,2]),
  place({id:'essay-time',kind:'essay',title:time.title||'Time',text:text(time.body).slice(0,420),date:cleanDate(time.date),to:'/echoes/'+time.slug},[0,3,5,4],[0,12,4,2]),
  place(photograph('photograph-window',5,{}),[0,7,3,3],[0,2,2,2]),
  place(photograph('photograph-river',2,{}),[3,7,2,3],[2,2,2,2]),
  type('tritype','541',['5w4 / sx/sp','Enneagram'],[0,10,5,2],[4,2,4,2]),
  persona('romantic','ROMANTICS','romanticist-fragment-i','/me/personas/romanticist.jpg',[5,0,4,4],[0,4,4,4]),
  type('big-five','BIG FIVE',['Openness: very high','Conscientiousness: mid-high','Extraversion: low','Agreeableness: mid-high','Neuroticism: high'],[5,4,4,3],[0,14,4,2]),
  persona('observer','OBSERVER','observer-fragment-iv','/me/personas/observer.jpg',[5,7,4,5],[0,8,4,4]),
  type('identity-title','INFJ-A',['Vincent Waylon Huang','Ni - Fe - Ti - Se'],[9,0,6,2],[4,0,4,2]),
  // The central identity is reserved as a dedicated mesh in ClueBoard3D.
  place({id:'cinematic',kind:'film',title:'Lumen Frame',image:lumenContact,to:'https://lumenframe.cc/'},[9,10,6,2],[4,12,4,2]),
  persona('idealist','IDEALIST','idealist-fragment-ii','/me/personas/idealist.jpg',[15,0,4,5],[8,4,4,4]),
  type('typology','IEI / LEVF',['Introverted Intuitive','Melancholic-Phlegmatic'],[15,5,4,2],[8,14,4,2]),
  persona('advocate','ADVOCATE','advocate-fragment-iii','/me/personas/advocate.jpg',[15,7,4,5],[8,8,4,4]),
  place({id:'still',kind:'photo',title:still.title||'Still',image:stillImage,to:'/echoes/'+still.slug},[19,0,5,3],[8,0,4,2]),
  place({id:'anima',kind:'photo',title:anima.title||'Anima',image:animaImage,to:'/echoes/'+anima.slug},[19,3,5,3],[8,2,4,2]),
  place({id:'handwritten',kind:'essay',title:'Reverie',text:text(fragment.body).slice(0,320),date:cleanDate(fragment.date),to:'/reverie'},[19,6,5,3],[8,12,4,2]),
  place({id:'contact',kind:'contact',title:'Personal photographs',images:[me(0),me(1),me(2)].filter(Boolean),to:'/individuation/likeness'},[19,9,5,3],[4,14,4,2]),
];
export const identityGrid={grid:[9,2,6,8],mobileGrid:[4,4,4,8]};

// Each reload selects actual archive content, not just new positions for the
// same five pictures. The five portraits are the only fixed visual anchors.
function shuffle(items){
  const out=[...items];
  for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}
  return out;
}
export function createMemoryFragments(){
  const photography=shuffle(own.filter(p=>p.src).map(p=>({
    kind:'photo',title:titleFor(p),image:localPhotos[own.indexOf(p)]||p.src,to:'/afterimage',
  })));
  const covers=shuffle(blogPosts.filter(p=>p.image?.src).map(p=>({
    kind:'photo',title:p.title,image:p.slug==='still-i'?stillImage:p.slug==='anima'?animaImage:p.image.src,to:'/echoes/'+p.slug,
  })));
  const portraits=shuffle(mePhotos.map(mePhotoByName).filter(p=>p?.src));
  const photos=shuffle([...photography.slice(0,3),...covers.slice(0,2)]);
  const prose=shuffle(blogPosts.filter(p=>text(p.body).length>25));
  const reveries=shuffle(reverieFragments.filter(f=>text(f.body).length>15));
  const essay=shuffle([
    {kind:'essay',title:prose[0]?.title||time.title,text:text(prose[0]?.body||time.body).slice(0,420),to:'/echoes/'+(prose[0]?.slug||time.slug)},
    {kind:'essay',title:reveries[0]?.title||'Reverie',text:text(reveries[0]?.body||fragment.body).slice(0,420),to:'/reverie'},
  ]);
  const interests=[
    {kind:'type',title:'CINEMA',lines:['Film editing','Visual storytelling','Lumen Frame'],to:'/individuation'},
    {kind:'type',title:'LANGUAGES',lines:['English / Español / 日本語','InputA'],to:'/individuation'},
    {kind:'type',title:'PHOTOGRAPHY',lines:['Street / Portrait / Stillness'],to:'/afterimage'},
    {kind:'type',title:'INTERESTS',lines:['Psychology','Literature & poetry','Creative coding'],to:'/individuation'},
    {kind:'type',title:'EXPLORATION',lines:['Mythology & history','Data science','Drawing'],to:'/individuation'},
  ];
  const typography=shuffle([...memoryFragments.filter(p=>p.kind==='type'),...interests]).slice(0,4);
  const contact=()=>({kind:'contact',title:'Personal photographs',images:portraits.splice(0,3).map(p=>p.src),to:'/individuation/likeness'});
  const film=memoryFragments.find(p=>p.kind==='film');
  const media=shuffle([Math.random()<.5?film:photography[3],contact()]);
  const localFallbacks=shuffle(memoryFragments.filter(p=>p.kind==='photo'));
  return memoryFragments.map(slot=>{
    if(slot.kind==='persona')return {...slot};
    const item=slot.kind==='photo'?photos.pop():slot.kind==='essay'?essay.pop():slot.kind==='type'?typography.pop():media.pop();
    const selected=item||slot;
    const fallback=slot.kind==='photo'?localFallbacks.pop():slot.kind==='contact'||slot.kind==='film'?(selected.kind==='contact'?memoryFragments.find(p=>p.kind==='contact'):film):slot;
    return {...selected,id:slot.id,grid:slot.grid,mobileGrid:slot.mobileGrid,fallback:{...fallback,id:slot.id,grid:slot.grid,mobileGrid:slot.mobileGrid}};
  });
}
