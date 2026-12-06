// 首页 3D 线索板的内容数据（单一事实来源）。
//
// 首页由 Three.js 程序化重建：四张人格海报 + 十二张 echo 印相 + 两张装饰海报，
// 全部使用 0–100 的百分比坐标排版；中央主人格「INDIVIDUATION」是独立平面。
import { blogPosts } from './blogPosts.js';
import { LOCAL_ASSETS } from './assets.js';
import albumContent from './content/albums.json';
import { mePhotos, mePhotoByName } from './mePhotos.js';

const ALBUMS = albumContent?.albums || [];
const authorPhoto = (ALBUMS.find((a) => a.person === 'HuangWeiLong')?.photos || [])[0]?.src || null;
const hanYongPhoto = (ALBUMS.find((a) => a.person === 'HanYong')?.photos || [])[0]?.src || null;
const groupPhoto = (ALBUMS.find((a) => a.r2Prefix === 'group_photos')?.photos || [])[0]?.src || null;
const mePhoto = (i) => (mePhotos[i] ? mePhotoByName(mePhotos[i])?.src : null);
// 每个分类取一篇真实 echo 的封面，作为该分类子档案对应的照片
function echoPhoto(category) {
  const hit = blogPosts.find((p) => String(p.category || '').toUpperCase() === category
    && p.image && p.image.src);
  return hit?.image?.src || null;
}

function echoesOf(category, excludeSlug, n = 3) {
  return blogPosts
    .filter((p) => String(p.category || '').toUpperCase() === category
      && p.slug !== excludeSlug && p.image && p.image.src)
    .slice(0, n);
}
function totalOf(category) {
  return blogPosts.filter((p) => String(p.category || '').toUpperCase() === category).length;
}
// 去掉正文 HTML，留给「文件纸」线索做两栏打字机文本
function plainText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ── 人格：四张海报 ──────────────────────────────────────────────────────────
export const PERSONAS = [
  {
    id: 'romantics', name: 'ROMANTICS', category: 'ROMANTIC',
    fragment: 'romanticist-fragment-i', img: '/me/personas/romanticist.jpg',
    x: 20, y: 31, rot: -2.6,
    clueSpots: [{ x: 8, y: 13, rot: -4 }, { x: 33, y: 11, rot: 3 }, { x: 7, y: 46, rot: 2.5 }],
  },
  {
    id: 'idealist', name: 'IDEALIST', category: 'IDEALIST',
    fragment: 'idealist-fragment-ii', img: '/me/personas/idealist.jpg',
    x: 80, y: 31, rot: 2.4,
    clueSpots: [{ x: 92, y: 13, rot: 3.5 }, { x: 67, y: 11, rot: -3 }, { x: 93, y: 46, rot: -2.5 }],
  },
  {
    id: 'advocate', name: 'ADVOCATE', category: 'ADVOCATE',
    fragment: 'advocate-fragment-iii', img: '/me/personas/advocate.jpg',
    x: 20, y: 69, rot: 2.6,
    clueSpots: [{ x: 33, y: 56, rot: -3 }, { x: 8, y: 87, rot: 3 }, { x: 32, y: 88, rot: -2.5 }],
  },
  {
    id: 'observer', name: 'OBSERVER', category: 'OBSERVER',
    fragment: 'observer-fragment-iv', img: '/me/personas/observer.jpg',
    x: 80, y: 69, rot: -2.8,
    clueSpots: [{ x: 67, y: 56, rot: 3 }, { x: 92, y: 87, rot: -3.5 }, { x: 68, y: 88, rot: 2.5 }],
  },
].map((p) => ({
  ...p,
  echoes: echoesOf(p.category, p.fragment, 3),
  total: totalOf(p.category),
}));

// ── 证据：每张人格周围钉着它的三篇 echo ─────────────────────────────────────
export const CLUES = PERSONAS.flatMap((p) => p.echoes.map((e, i) => {
  const spot = p.clueSpots[i] || p.clueSpots[p.clueSpots.length - 1];
  return {
    id: `${p.id}-${i}`,
    group: p.id,
    slug: e.slug,
    title: e.cardTitle || e.title || e.slug,
    date: e.cardDate || e.date || '',
    image: e.image.src,
    fullImage: e.image.fullSrc || e.image.src,
    excerpt: plainText(e.body).slice(0, 520),
    node: `${p.id}-${i}`,
    x: spot.x, y: spot.y, rot: spot.rot,
    isCentral: true,
  };
}));

// 中央主人格纸（叠在中央纸堆上方）
export const IDENTITY = {
  image: LOCAL_ASSETS.individuationPhoto,
  label: 'INDIVIDUATION',
  x: 50, y: 46, rot: -1.2,
};

// ── 两张装饰海报 ────────────────────────────────────────────────────────────
export const ARCHIVE_POSTERS = [
  {
    node: 'poster-dead-poets', id: 'poster-dead-poets', kind: 'decor',
    title: 'DEAD POETS SOCIETY', type: 'ARCHIVE',
    description: 'A pinned reference. Not part of the case.',
    image: '/me/posters/dead_poets_society.jpg',
    links: [{ label: 'OPEN THE GALLERY', url: '/gallery' }],
  },
  {
    node: 'poster-ok-computer', id: 'poster-ok-computer', kind: 'decor',
    title: 'OK COMPUTER', type: 'ARCHIVE',
    description: 'A pinned reference. Not part of the case.',
    image: '/me/posters/ok_computer.jpg',
    links: [{ label: 'OPEN PHOTOGRAPHY', url: '/photography' }],
  },
];

export const ARCHIVE_BY_NODE = Object.fromEntries(ARCHIVE_POSTERS.map((p) => [p.node, p]));

// ── 页面档案：导航栏 Menu 的每个板块入口，在板面的独立菜单区域各有一块档案板 ──
// children 是这块档案板上的子档案，对应页面里的实际内容入口
export const PAGE_FILES = [
  {
    node: 'file-echoes', index: '02', title: 'ECHOES', eyebrow: 'SECTION',
    description: 'Essays and fragments filed under romantic, idealist, advocate, observer.',
    to: '/echoes',
    children: [
      { title: 'ROMANTIC', to: '/echoes?cat=ROMANTIC', img: echoPhoto('ROMANTIC') },
      { title: 'IDEALIST', to: '/echoes?cat=IDEALIST', img: echoPhoto('IDEALIST') },
      { title: 'ADVOCATE', to: '/echoes?cat=ADVOCATE', img: echoPhoto('ADVOCATE') },
      { title: 'OBSERVER', to: '/echoes?cat=OBSERVER', img: echoPhoto('OBSERVER') },
    ],
  },
  {
    node: 'file-film', index: '03', title: 'FILM', eyebrow: 'PROJECTION',
    description: 'Moving image work. Screenings, shorts and field notes from the dark.',
    to: '/projection',
    children: [
      { title: 'THE PROJECTION', to: '/projection' },
      { title: '77.5 SEC / 16:9', to: null, description: 'Runtime and format of the single take.' },
    ],
  },
  {
    node: 'file-photo', index: '04', title: 'PHOTO', eyebrow: 'SECTION',
    description: 'Immersive photo collages and monthly contact sheets, shot by the author.',
    to: '/photography',
    children: [
      { title: 'COLLAGE', to: '/photography', img: authorPhoto },
      { title: 'MY PHOTOS', to: '/me/gallery', img: mePhoto(0) },
      { title: 'GALLERY', to: '/gallery', img: groupPhoto },
    ],
  },
  {
    node: 'file-archive', index: '05', title: 'ARCHIVE', eyebrow: 'WINDOW WALL',
    description: 'Other photographers. Old window-wall files kept exactly as they were.',
    to: '/photography/archive',
    children: [
      { title: 'HAN YONG', to: '/photography/archive/HanYong', img: hanYongPhoto },
      { title: 'WINDOW WALL', to: '/photography/archive' },
    ],
  },
  {
    node: 'file-life', index: '06', title: 'LIFE', eyebrow: 'SECTION',
    description: 'A running dashboard of days, rhythms and small measurements.',
    to: '/life',
    children: [
      { title: 'DASHBOARD', to: '/life?view=dashboard' },
      { title: 'STATISTICS', to: '/life?view=stats' },
      { title: 'JOURNAL', to: '/life/archive/journal' },
    ],
  },
  {
    node: 'file-me', index: '07', title: 'ME', eyebrow: 'PERSONAL FILE',
    description: 'The author. Portraits, organisation and the things kept close.',
    to: '/me',
    children: [
      { title: 'PORTRAITS', to: '/me', img: LOCAL_ASSETS.individuationPhoto },
      { title: 'PHOTOS', to: '/me/gallery', img: mePhoto(1) },
      { title: 'ORGANIZATION', to: '/me/organization' },
    ],
  },
];
export const PAGE_FILE_BY_NODE = Object.fromEntries(PAGE_FILES.map((f) => [f.node, f]));

