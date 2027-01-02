<script setup>
// 摄影世界地图：整页只有一个 Three.js 地球 + 每个地点的一张照片封面。
//
// 进入方式：摄影墙缩到最小档（PhotographyView 的 zoom 阈值）后，整层淡入；
// 相机先贴近墙中心那张照片对应的地点，再自动拉远，露出完整世界。
// 之后拖拽旋转、滚轮/双指缩放；点地点照片是**唯一**的回墙入口：
// 镜头先推到这张照片，再交给照片墙的封面飞行，落到中心格。
//
// 这里**刻意没有**任何页面 chrome：没有标题、统计、说明、返回按钮、页脚边框。
// 地名只在封面下方显示一行。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as THREE from 'three';
import { geoEquirectangular, geoGraticule10, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-110m.json';
import { gsap } from 'gsap';
import { atlasPlaces } from '../data/photoAtlas.js';
import { useTheme } from '../composables/useTheme.js';

const props = defineProps({
  photos: { type: Array, required: true },
  /** 摄影墙中心那张照片的 slug（person::index），用来决定地图初始对准哪里 */
  focusSlug: { type: String, default: '' },
  focusImage: { type:Object, default:null },
  /** 地图是否在幕前；false 时停止渲染，只等淡出结束 */
  active: { type: Boolean, default: false },
  /** 回墙中心格在屏幕上的高度：照片交接时直接对齐这个尺寸，不做缩放 */
  returnTileHeight: { type: Number, default: 0 },
  /** 进地图时墙中心格的高度：地图照片从这个尺寸开始，和收束的最后一张完全一致 */
  entryTileHeight: { type: Number, default: 0 },
  entryTileWidth: { type: Number, default: 0 },
  returnTileWidth: { type: Number, default: 0 },
});
const emit = defineEmits(['return', 'unlocated']);

const { isDark } = useTheme();
const root = ref(null);
const canvas = ref(null);
const labelEl = ref(null);
const sharedPhotoEl = ref(null);
const unlocatedEl = ref(null);
const unlocatedReady = ref(false);

const places = computed(() => atlasPlaces(props.photos, 'city'));
const focusPlace = computed(() => {
  const slug = props.focusSlug;
  if (slug) {
    const hit = places.value.find((place) => place.photos.some((photo) => `${photo.person}::${photo.index}` === slug));
    return hit || null;
  }
  return places.value[0] || null;
});
const unlocatedPhoto = computed(() => props.focusSlug && !focusPlace.value
  ? focusPhoto()
  : null);
const activePlaceId = ref('');
const hoverId = ref('');
const shownPlace = computed(() => {
  const id = hoverId.value || activePlaceId.value;
  return places.value.find((place) => place.id === id) || null;
});

const RADIUS = 1;
const CARD_H = 0.26;
const CARD_W = CARD_H * 0.7616375206694393;
const FOCUS_RADIUS = 1.85;
// 只允许放大到地表上方一点；回照片墙不再靠滚轮，而是点这张照片。
const MIN_RADIUS = 1.08;
const MAX_RADIUS_FACTOR = 2.15;
const FOV = 38;
const DEG = Math.PI / 180;
let countryFeatures = null;
let countryFeatureCollection = null;
function ensureCountries() {
  if (countryFeatures) return;
  countryFeatures = feature(world, world.objects.countries).features;
  countryFeatureCollection = { type: 'FeatureCollection', features: countryFeatures };
}

const state = { theta: 0, phi: Math.PI / 2, radius: FOCUS_RADIUS };
const goal = { theta: 0, phi: Math.PI / 2, radius: FOCUS_RADIUS };
const viewport = { width: 1, height: 1 };

let renderer = null;
let scene = null;
let camera = null;
let globe = null;
let globeMaterial = null;
let globeTexture = null;
let outline = null;
let outlineMaterial = null;
let graticule = null;
let graticuleMaterial = null;
let markers = [];
const markerById = new Map();
let raf = 0;
let lastFrame = 0;
let idleUntil = 0;
let introTween = null;
let initialized = false;
let disposed = false;
let resizeObserver = null;
let markerGeneration = 0;
let returningToWall = false;
let pushTween = null;
let cardSizeTween = null;
let returnCardPx = 112;
let coverWaitTimer = 0;
let coverWaitResolve = null;
let coverWaitSlug = '';
let coverWaitPromise = Promise.resolve();
let interactAt = 0;
let activeStartTimer = 0;
let sharedPhotoOn = false;
let sharedPhotoGeneration = 0;
let atlasActivatedAt = 0;
let markerHandoff = false;
let sharedPhotoFading = false;
let sharedPhotoFadeTimer = 0;
let sharedPhotoFadeResolve = null;
let sharedPhotoTween = null;

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const pointers = new Map();
let drag = null;
let pinch = null;

const reduceMotion = () => typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarsePointer = typeof window !== 'undefined'
  && (window.matchMedia?.('(pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0);

function dirFor(lon, lat) {
  const la = lat * DEG;
  const lo = lon * DEG;
  return new THREE.Vector3(
    -Math.cos(la) * Math.cos(lo),
    Math.sin(la),
    Math.cos(la) * Math.sin(lo),
  );
}

function anglesFromDir(dir) {
  const d = dir.clone().normalize();
  return {
    theta: Math.atan2(d.x, d.z),
    phi: Math.acos(THREE.MathUtils.clamp(d.y, -1, 1)),
  };
}

/** 相机离原点多远时，整个地球刚好装进当前视口 */
function worldRadius() {
  const halfV = (FOV * DEG) / 2;
  const halfH = Math.atan(Math.tan(halfV) * (camera?.aspect || 1));
  return 1.1 / Math.sin(Math.min(halfV, halfH));
}

function maxRadius() {
  return worldRadius() * MAX_RADIUS_FACTOR;
}

function applyCamera() {
  if (!camera) return;
  const sinPhi = Math.sin(state.phi);
  camera.position.set(
    state.radius * sinPhi * Math.sin(state.theta),
    state.radius * Math.cos(state.phi),
    state.radius * sinPhi * Math.cos(state.theta),
  );
  camera.lookAt(0, 0, 0);
}

/** 越贴近地表，拖拽每像素转的角度越小：局部细节才拖得动、拖得慢。 */
function dragRotationScale() {
  if (!camera) return 0.0052;
  const ratio = camera.position.length() / worldRadius();
  return 0.0052 * THREE.MathUtils.clamp(ratio, 0.16, 1);
}

function makeGlobeTexture() {
  ensureCountries();
  const W = window.innerWidth > 900 ? 4096 : 2048;
  const H = W / 2;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const light = !isDark.value;
  const ocean = light ? '#f4f2ec' : '#080808';
  const land = light ? '#e4e1d8' : '#1a1a1a';

  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, W, H);

  const projection = geoEquirectangular()
    .translate([W / 2, H / 2])
    .scale(W / (2 * Math.PI))
    .precision(0.1);
  const path = geoPath(projection, ctx);

  ctx.beginPath();
  path(countryFeatureCollection);
  ctx.fillStyle = land;
  ctx.fill();

  // 国境和经纬网都不画在纹理里：另用球面上的矢量线。纹理只负责陆地填色，
  // 放大到局部时边界仍是清晰的 1px，而不是被位图放大成一片糊边。

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  // 球体原生 u=0 对应本文件 dirFor 的经度 0；纹理中心（u=0.5）才是经度 0。
  // 不偏移的话，照片节点会落在大西洋而不是它真正的国家上。
  texture.offset.x = 0.5;
  texture.anisotropy = renderer?.capabilities?.getMaxAnisotropy?.() || 1;
  texture.needsUpdate = true;
  return texture;
}

function applyTheme() {
  if (!globeMaterial) return;
  const old = globeTexture;
  globeTexture = makeGlobeTexture();
  globeMaterial.map = globeTexture;
  globeMaterial.needsUpdate = true;
  old?.dispose();
  if (outlineMaterial) {
    outlineMaterial.color.set(isDark.value ? 0xffffff : 0x111111);
    outlineMaterial.opacity = isDark.value ? 0.8 : 0.62;
  }
  if (graticuleMaterial) {
    graticuleMaterial.color.set(isDark.value ? 0xffffff : 0x111111);
    graticuleMaterial.opacity = isDark.value ? 0.1 : 0.08;
  }
  if (props.active) ensureLoop();
}

function lineGeometryFor(lines, radius) {
  const positions = [];
  for (const line of lines) {
    for (let i = 1; i < line.length; i += 1) {
      const [lon1, lat1] = line[i - 1];
      const [lon2, lat2] = line[i];
      // 跨 180° 经线的相邻点直接断开，否则会在球上横切一道
      if (Math.abs(lon2 - lon1) > 180) continue;
      const a = dirFor(lon1, lat1).multiplyScalar(radius);
      const b = dirFor(lon2, lat2).multiplyScalar(radius);
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function buildCountryOutlines() {
  ensureCountries();
  const rings = [];
  for (const country of countryFeatures) {
    const polygons = country.geometry.type === 'Polygon'
      ? [country.geometry.coordinates]
      : country.geometry.coordinates;
    for (const polygon of polygons) {
      for (const ring of polygon) rings.push(ring);
    }
  }

  outlineMaterial = new THREE.LineBasicMaterial({
    color: isDark.value ? 0xffffff : 0x111111,
    transparent: true,
    opacity: isDark.value ? 0.8 : 0.62,
    depthWrite: false,
  });
  outline = new THREE.LineSegments(lineGeometryFor(rings, RADIUS + 0.0015), outlineMaterial);
  outline.renderOrder = 1;
  scene.add(outline);

  graticuleMaterial = new THREE.LineBasicMaterial({
    color: isDark.value ? 0xffffff : 0x111111,
    transparent: true,
    opacity: isDark.value ? 0.1 : 0.08,
    depthWrite: false,
  });
  graticule = new THREE.LineSegments(
    lineGeometryFor(geoGraticule10().coordinates, RADIUS + 0.0012),
    graticuleMaterial,
  );
  graticule.renderOrder = 1;
  scene.add(graticule);
}

function buildGlobe() {
  globeMaterial = new THREE.MeshBasicMaterial({ map: makeGlobeTexture() });
  globe = new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 128, 96), globeMaterial);
  scene.add(globe);
  buildCountryOutlines();
}

function drawPhoto(ctx, img, x, y, w, h) {
  if (!img || !img.width || !img.height) {
    ctx.fillStyle = isDark.value ? '#242424' : '#d8d5cc';
    ctx.fillRect(x, y, w, h);
    return;
  }
  const srcAr = img.width / img.height;
  const dstAr = w / h;
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;
  if (srcAr > dstAr) {
    sw = img.height * dstAr;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / dstAr;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function paintCard(canvasEl, texture, img, mono = false) {
  const W = canvasEl.width;
  const H = canvasEl.height;
  const ctx = canvasEl.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  // 地图上的封面就是照片本身，不再套相纸白边；和回墙时的墙图块保持同一张画面。
  drawPhoto(ctx, img, 0, 0, W, H);
  // CMS 的黑白开关在地球封面里同样生效：逐像素转亮度，不依赖 2D canvas 的 filter 支持。
  if (mono) {
    try {
      const frame = ctx.getImageData(0, 0, W, H);
      const d = frame.data;
      for (let i = 0; i < d.length; i += 4) {
        const grey = d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722;
        d[i] = d[i + 1] = d[i + 2] = grey;
      }
      ctx.putImageData(frame, 0, 0);
    } catch { /* 跨域纹理时忽略，保留原色 */ }
  }
  texture.needsUpdate = true;
}

function finishCoverWait() {
  clearTimeout(coverWaitTimer);
  coverWaitTimer = 0;
  const resolve = coverWaitResolve;
  coverWaitResolve = null;
  resolve?.();
}

/** 每次重建地点封面时重置：父页面要等这张照片真正画进纹理后再开始收墙。 */
function beginCoverWait() {
  clearTimeout(coverWaitTimer);
  coverWaitTimer = 0;
  const previous = coverWaitResolve;
  coverWaitResolve = null;
  previous?.();
  coverWaitSlug = props.focusSlug;
  if (!coverWaitSlug) {
    coverWaitPromise = Promise.resolve();
    return;
  }
  coverWaitPromise = new Promise((resolve) => { coverWaitResolve = resolve; });
  coverWaitTimer = setTimeout(finishCoverWait, 900);
}

function whenCoverReady() {
  // 地图 WebGL/纹理只在第一次真的要进地图时才初始化，首屏摄影墙不为它买单。
  if (!initialized) init();
  if (!initialized) return Promise.resolve();
  // watcher 还没跑（或 focusSlug 在两次 tick 之间刚变）时补一次同步
  if (coverWaitSlug !== props.focusSlug) syncMarkers();
  return coverWaitPromise;
}

function loadCover(canvasEl, texture, photo, mesh, generation, done) {
  if (!photo?.src) {
    done?.();
    return;
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.decoding = 'async';
  img.onload = () => {
    if (disposed || generation !== markerGeneration || mesh.parent !== scene) return;
    paintCard(canvasEl, texture, img, Boolean(photo?.mono));
    mesh.userData.coverReady = true;
    done?.();
    if (props.active) ensureLoop();
  };
  img.onerror = () => done?.();
  img.src = photo.src;
}

function focusPhoto() {
  if (!props.focusSlug) return null;
  if (props.focusImage && `${props.focusImage.person}::${props.focusImage.index}` === props.focusSlug) return props.focusImage;
  return props.photos.find((photo) => `${photo.person}::${photo.index}` === props.focusSlug) || null;
}

function coverFor(place) {
  // Only a photo belonging to this region may represent its marker.
  const match = props.focusSlug && place.photos.find(
    (photo) => `${photo.person}::${photo.index}` === props.focusSlug
  );
  return match ? (focusPhoto() || match) : place.photos[0] || null;
}

function createMarker(place) {
  const W = 512;
  const H = Math.round(W * (CARD_H / CARD_W));
  const card = document.createElement('canvas');
  card.width = W;
  card.height = H;
  const texture = new THREE.CanvasTexture(card);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer?.capabilities?.getMaxAnisotropy?.() || 1;
  paintCard(card, texture, null);

  const material = new THREE.MeshBasicMaterial({ map: texture });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(CARD_W, CARD_H), material);
  const normal = dirFor(place.lon, place.lat).normalize();
  mesh.position.copy(normal).multiplyScalar(RADIUS + 0.012);

  const upRef = Math.abs(normal.y) > 0.98 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(upRef, normal).normalize();
  const up = new THREE.Vector3().crossVectors(normal, right).normalize();
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, normal));
  mesh.renderOrder = 2;
  mesh.userData.place = place;
  scene.add(mesh);

  const generation = markerGeneration;
  const isFocus = focusPlace.value?.id === place.id;
  loadCover(card, texture, coverFor(place), mesh, generation, () => {
    if (isFocus && coverWaitSlug === props.focusSlug) finishCoverWait();
  });
  return { place, mesh, texture };
}

function disposeMarkers() {
  for (const entry of markers) {
    scene?.remove(entry.mesh);
    entry.mesh.geometry.dispose();
    entry.mesh.material.map?.dispose();
    entry.mesh.material.dispose();
  }
  markers = [];
  markerById.clear();
}

function syncMarkers() {
  if (!scene) return;
  beginCoverWait();
  markerGeneration += 1;
  disposeMarkers();
  for (const place of places.value) {
    const entry = createMarker(place);
    markers.push(entry);
    markerById.set(place.id, entry);
  }
  const focusId = focusPlace.value?.id || '';
  if (!focusId || !markerById.has(activePlaceId.value)) {
    activePlaceId.value = focusId || places.value[0]?.id || '';
  }
  // 没有地点、没有焦点照片或照片没有 src 时没有东西可等，直接放行。
  const focus = focusPlace.value;
  if (!focus || !props.focusSlug || !markerById.has(focus.id) || !coverFor(focus)?.src) {
    finishCoverWait();
  }
}

function resizeRenderer() {
  if (!renderer || !camera) return;
  const width = root.value?.clientWidth || window.innerWidth || 1;
  const height = root.value?.clientHeight || window.innerHeight || 1;
  const sizeChanged = width !== viewport.width || height !== viewport.height;
  const oldWorld = worldRadius();
  viewport.width = width;
  viewport.height = height;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  const newWorld = worldRadius();
  const max = newWorld * MAX_RADIUS_FACTOR;
  // 横竖屏切换后，如果镜头本来在世界全貌（或仍在入场拉远），同步到新的“刚好装下地球”的距离。
  if (sizeChanged && !returningToWall && (introTween?.isActive() || Math.abs(goal.radius - oldWorld) < 0.3)) {
    introTween?.kill();
    introTween = null;
    goal.radius = newWorld;
    if (Math.abs(state.radius - oldWorld) < 0.5) state.radius = newWorld;
  }
  goal.radius = Math.min(goal.radius, max);
}

function init() {
  if (initialized || !canvas.value) return;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: canvas.value,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch {
    return;
  }
  initialized = true;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 100);
  buildGlobe();
  syncMarkers();
  resizeRenderer();

  if (typeof ResizeObserver !== 'undefined' && root.value) {
    resizeObserver = new ResizeObserver(resizeRenderer);
    resizeObserver.observe(root.value);
  }
  applyCamera();
  // 预热一次：把 4096 地球纹理/线条先上传掉，别等到收束期间才第一次编译上传。
  renderer.render(scene, camera);
}

function resetView() {
  if (!initialized) init();
  if (!initialized) return;
  returningToWall = false;
  cardSizeTween?.kill();
  cardSizeTween = null;
  returnCardPx = 112;
  for (const entry of markers) entry.mesh.visible = true;
  // 入场前 1.5s 是墙的逐张收束，随后 1.05s 地图整体坠落。
  // 这段期间画布带 CSS transform，命中测试会偏，先不接受交互。
  interactAt = performance.now() + (reduceMotion() ? 0 : 2300);
  const place = focusPlace.value;
  activePlaceId.value = place?.id || '';
  hoverId.value = '';
  const dir = place ? dirFor(place.lon, place.lat) : new THREE.Vector3(0, 0, 1);
  const angles = anglesFromDir(dir);
  state.theta = angles.theta;
  state.phi = angles.phi;
  const startRadius = place ? FOCUS_RADIUS : worldRadius();
  state.radius = startRadius;
  goal.theta = angles.theta;
  goal.phi = angles.phi;
  goal.radius = startRadius;

  introTween?.kill();
  introTween = null;
  if (reduceMotion()) {
    state.radius = goal.radius = worldRadius();
    // Keep the decoded overlay until the unlocated card has loaded.
  } else {
    introTween = gsap.to(goal, {
      radius: worldRadius(),
      duration: 2.2,
      delay: 1.65,
      ease: 'power3.inOut',
    });
  }
  applyCamera();
}

/** 照片封面在屏幕上的目标高度：入场时与墙中心格完全一致；
 *  继续向局部放大时缩到约 56px（触摸设备留 64px，保证照片仍可点中）。 */
function markerScreenHeight() {
  const base = props.entryTileHeight > 0 ? props.entryTileHeight : 118;
  const minPx = Math.min(coarsePointer ? 64 : 56, base);
  const closeness = THREE.MathUtils.clamp(
    (FOCUS_RADIUS - camera.position.length()) / (FOCUS_RADIUS - MIN_RADIUS),
    0,
    1,
  );
  return THREE.MathUtils.lerp(base, minPx, closeness);
}

function updateMarkerScale() {
  if (!camera) return;
  // 回墙时照片保持一个稳定的屏幕尺寸，放大交给镜头推进，而不是照片自己长满屏幕。
  const targetPx = returningToWall ? returnCardPx : markerScreenHeight();
  const tanHalf = Math.tan((FOV * DEG) / 2);
  for (const entry of markers) {
    const dist = Math.max(0.04, camera.position.distanceTo(entry.mesh.position));
    const worldH = (targetPx * 2 * dist * tanHalf) / viewport.height;
    const scale=THREE.MathUtils.clamp(worldH / CARD_H,0.008,4);
    const aspect=props.entryTileWidth>0&&props.entryTileHeight>0?props.entryTileWidth/props.entryTileHeight:CARD_W/CARD_H;
    entry.mesh.scale.set(scale*aspect/(CARD_W/CARD_H),scale,scale);
  }
}

function updateLabel() {
  const el = labelEl.value;
  if (!el || !camera) return;
  if (returningToWall) {
    el.style.opacity = '0';
    return;
  }
  const place = shownPlace.value;
  const entry = place ? markerById.get(place.id) : null;
  if (!entry) {
    el.style.opacity = '0';
    return;
  }
  const normal = entry.mesh.position.clone().normalize();
  const facing = normal.dot(camera.position.clone().normalize());
  const point = entry.mesh.position.clone().project(camera);
  const x = (point.x * 0.5 + 0.5) * viewport.width;
  const y = (-point.y * 0.5 + 0.5) * viewport.height;
  const cardDist = Math.max(0.02, camera.position.distanceTo(entry.mesh.position));
  const cardPx = ((CARD_H * entry.mesh.scale.y) / (2 * cardDist * Math.tan((FOV * DEG) / 2))) * viewport.height;
  const visible = facing > 0.12 && point.z < 1
    && x > -120 && x < viewport.width + 120 && y > -120 && y < viewport.height + 120;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.transform = `translate(-50%, ${cardPx / 2 + 12}px)`;
  el.style.opacity = visible ? '1' : '0';
}

function setFocusMarkerHidden(hidden) {
  const focusId = focusPlace.value?.id || '';
  for (const entry of markers) {
    const mat = entry.mesh.material;
    const wantTransparent = entry.place.id === focusId ? hidden : false;
    const wantOpacity = wantTransparent ? 0 : 1;
    const wantDepth = !wantTransparent;
    if (mat.transparent === wantTransparent && mat.opacity === wantOpacity && mat.depthWrite === wantDepth) continue;
    mat.transparent = wantTransparent;
    mat.opacity = wantOpacity;
    mat.depthWrite = wantDepth;
    mat.needsUpdate = true;
  }
}

/** 墙→地图：照片层先出现在墙中心格，之后一直跟随同一个地图节点，不再换图。 */
async function showSharedPhoto(photo, rect, targetRect) {
  const img = sharedPhotoEl.value;
  if (!img || !photo?.src || !rect) return false;
  const generation = ++sharedPhotoGeneration;
  clearTimeout(sharedPhotoFadeTimer);
  sharedPhotoFadeTimer = 0;
  const pending = sharedPhotoFadeResolve;
  sharedPhotoFadeResolve = null;
  pending?.();
  sharedPhotoTween?.kill();
  sharedPhotoTween = null;
  if (img.getAttribute('src') !== photo.src) img.src = photo.src;
  // This is the selected Worker Blob. Never show an undecoded replacement
  // or hide the corresponding real tile before the image has pixels.
  const loaded = await img.decode().then(()=>img.naturalWidth>0,()=>false);
  if (!loaded || generation !== sharedPhotoGeneration || disposed) return false;
  img.classList.toggle('is-mono', Boolean(photo.mono));
  img.style.transition = 'none';
  img.style.display = 'block';
  img.style.left = `${rect.left}px`;
  img.style.top = `${rect.top}px`;
  img.style.width = `${rect.width}px`;
  img.style.height = `${rect.height}px`;
  img.style.opacity = '1';
  sharedPhotoOn = true;
  sharedPhotoFading = false;
  unlocatedReady.value = false;
  setFocusMarkerHidden(true);
  // 从墙中心格真实位置平滑滑到视口正中；和收束同时开始，不再瞬移。
  if (targetRect) {
    sharedPhotoTween = gsap.to(img, {
      left: targetRect.left,
      top: targetRect.top,
      duration: 1.18,
      ease: 'power2.inOut',
      overwrite: true,
      onComplete: () => { sharedPhotoTween = null; },
    });
  }
  if (props.active) ensureLoop();
  return true;
}

function restoreSharedPhoto() {
  sharedPhotoTween?.kill();
  sharedPhotoTween = null;
  const img = sharedPhotoEl.value;
  if (img) {
    img.style.display = 'none';
    img.style.transition = 'none';
    img.style.opacity = '1';
  }
  sharedPhotoOn = false;
  sharedPhotoFading = false;
  setFocusMarkerHidden(false);
}

function hideSharedPhoto() {
  sharedPhotoGeneration += 1;
  markerHandoff = false;
  clearTimeout(sharedPhotoFadeTimer);
  sharedPhotoFadeTimer = 0;
  const pending = sharedPhotoFadeResolve;
  sharedPhotoFadeResolve = null;
  pending?.();
  restoreSharedPhoto();
  if (props.active) ensureLoop();
}

function fadeSharedPhoto(ms = 320) {
  const img = sharedPhotoEl.value;
  if (!sharedPhotoOn || !img) {
    restoreSharedPhoto();
    return Promise.resolve();
  }
  clearTimeout(sharedPhotoFadeTimer);
  sharedPhotoTween?.kill();
  sharedPhotoTween = null;
  sharedPhotoFading = true;
  return new Promise((resolve) => {
    sharedPhotoFadeResolve = resolve;
    img.style.transition = `opacity ${ms}ms ease`;
    img.style.opacity = '0';
    sharedPhotoFadeTimer = setTimeout(() => {
      sharedPhotoFadeTimer = 0;
      sharedPhotoFadeResolve = null;
      restoreSharedPhoto();
      resolve();
    }, ms);
  });
}

/** 每帧把 DOM 照片锁到隐藏的地图节点投影上：位置在变，照片始终是同一张。 */
function updateSharedPhoto() {
  if (!sharedPhotoOn || sharedPhotoFading || !camera || returningToWall) return;
  // 入场从墙中心格滑到正中的那一段由 GSAP 控制，别被逐帧投影提前打断。
  if (sharedPhotoTween?.isActive()) return;
  const img = sharedPhotoEl.value;
  const place = focusPlace.value;
  const entry = place ? markerById.get(place.id) : null;
  if (!img || !entry) {
    // No coordinates: keep the selected photograph as a distinct, explicitly
    // unlocated item rather than assigning it to some unrelated city.
    const card = unlocatedEl.value?.querySelector('img');
    if (img && card && card.complete && card.naturalWidth && unlocatedPhoto.value && !unlocatedReady.value && props.active
        && performance.now() - atlasActivatedAt >= (reduceMotion() ? 0 : 1560)) {
      const r = card.getBoundingClientRect();
      if (!r.width || !r.height) return;
      unlocatedReady.value = true;
      sharedPhotoTween = gsap.to(img, {
        left: r.left, top: r.top, width: r.width, height: r.height,
        duration: 0.95, ease: 'power3.inOut', overwrite: true,
        onComplete: () => { sharedPhotoTween = null; restoreSharedPhoto(); },
      });
    }
    return;
  }
  const normal = entry.mesh.position.clone().normalize();
  const facing = normal.dot(camera.position.clone().normalize());
  const rect = cardPhotoRect(entry);
  img.style.left = `${rect.left}px`;
  img.style.top = `${rect.top}px`;
  img.style.width = `${rect.width}px`;
  img.style.height = `${rect.height}px`;
  // During entry the subject is deliberately front-facing and remains
  // visible. Only after the map is fully present and the identical texture
  // is GPU-ready do we transfer ownership to its real geographic marker.
  img.style.opacity = '1';
  if (entry.mesh.userData.coverReady && props.active
      && performance.now() - atlasActivatedAt >= (reduceMotion() ? 0 : 2000)) {
    setFocusMarkerHidden(false);
    markerHandoff = true;
  } else {
    setFocusMarkerHidden(true);
  }
}

function openUnlocated() {
  const photo = unlocatedPhoto.value;
  const r = unlocatedEl.value?.querySelector('img')?.getBoundingClientRect();
  if (!photo || !r || !props.active) return;
  emit('unlocated', { ...photo, rect: { left: r.left, top: r.top, width: r.width, height: r.height } });
}

function ensureLoop() {
  if (raf || disposed || !initialized || !renderer || !scene || !camera) return;
  lastFrame = performance.now();
  raf = requestAnimationFrame(frame);
}

function cardPhotoRect(entry) {
  // Project the actual four corners, including current marker scale, rather
  // than estimating width and height from camera distance.
  entry.mesh.updateMatrixWorld(true);
  const bounds = canvas.value.getBoundingClientRect();
  const points=[];
  for (const x of [-CARD_W/2,CARD_W/2]) for (const y of [-CARD_H/2,CARD_H/2]) {
    const p=entry.mesh.localToWorld(new THREE.Vector3(x,y,0)).project(camera);
    points.push({x:bounds.left+(p.x*.5+.5)*bounds.width,y:bounds.top+(-p.y*.5+.5)*bounds.height});
  }
  const left=Math.min(...points.map(p=>p.x)),top=Math.min(...points.map(p=>p.y));
  return {left,top,width:Math.max(...points.map(p=>p.x))-left,height:Math.max(...points.map(p=>p.y))-top};
}

/** 点击地点照片：先缓慢转正，再推进到照片；镜头停稳后才交给墙的封面飞行。 */
async function prepareReturnPhoto(photo, rect) {
  const img=sharedPhotoEl.value;
  if (!img || !photo?.src || !rect) return false;
  const generation=++sharedPhotoGeneration;
  sharedPhotoTween?.kill();
  sharedPhotoTween=null;
  if (img.getAttribute('src')!==photo.src) img.src=photo.src;
  const ready=await img.decode().then(()=>img.naturalWidth>0,()=>false);
  if (!ready || generation!==sharedPhotoGeneration || disposed) return false;
  img.classList.toggle('is-mono',Boolean(photo.mono));
  Object.assign(img.style,{display:'block',transition:'none',left:`${rect.left}px`,top:`${rect.top}px`,
    width:`${rect.width}px`,height:`${rect.height}px`,opacity:'1'});
  sharedPhotoOn=true;
  sharedPhotoFading=false;
  return true;
}

function animateReturnPhoto(rect) {
  const img=sharedPhotoEl.value;
  if (!sharedPhotoOn || !img || !rect) return Promise.resolve();
  sharedPhotoTween?.kill();
  return new Promise(resolve=>{
    sharedPhotoTween=gsap.to(img,{left:rect.left,top:rect.top,width:rect.width,height:rect.height,
      duration:reduceMotion()?0:0.82,ease:'power2.inOut',overwrite:true,
      onComplete:()=>{sharedPhotoTween=null;resolve();},
      onInterrupt:()=>resolve()
    });
  });
}

function cancelReturn() {
  returningToWall=false;
  hideSharedPhoto();
  for (const entry of markers) entry.mesh.visible=true;
  ensureLoop();
}

function beginReturnToWall(place) {
  if (!props.active || returningToWall) return;
  const entry = markerById.get(place.id);
  if (!entry) return;
  returningToWall = true;
  introTween?.kill();
  introTween = null;
  pushTween?.kill();
  pushTween = null;
  // 照片保持与墙中心格同样的屏幕尺寸；真正的“放大”交给镜头半径推近。
  cardSizeTween?.kill();
  const sizeState = { px: markerScreenHeight() };
  returnCardPx = sizeState.px;
  cardSizeTween = gsap.to(sizeState, {
    px: props.returnTileHeight > 0 ? props.returnTileHeight : 112,
    duration: 0.45,
    ease: 'power2.inOut',
    onUpdate: () => { returnCardPx = sizeState.px; },
  });
  hoverId.value = place.id;
  activePlaceId.value = place.id;
  // 从相机当前真正停的位置起手，别用还在缓动里的 goal 硬切一帧。
  goal.theta = state.theta;
  goal.phi = state.phi;
  goal.radius = state.radius;

  const angles = anglesFromDir(dirFor(place.lon, place.lat));
  const current = camera.position.clone().normalize();
  const targetDir = dirFor(place.lon, place.lat);
  const angle = Math.acos(THREE.MathUtils.clamp(current.dot(targetDir), -1, 1));
  const rotateS = angle < 0.02 ? 0.18 : 0.62;
  const zoomS = 1.15;
  let targetTheta = angles.theta;
  const delta = ((targetTheta - goal.theta + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  targetTheta = goal.theta + delta;

  let tl = null;
  tl = gsap.timeline({
    onComplete: async () => {
      state.theta = goal.theta;
      state.phi = goal.phi;
      state.radius = goal.radius;
      applyCamera();
      updateMarkerScale();
      const photo = coverFor(place);
      if (!photo) {
        returningToWall = false;
        return;
      }
      const rect = cardPhotoRect(entry);
      if (labelEl.value) labelEl.value.style.opacity = '0';
      // Leave the real marker visible until its identical decoded twin
      // is above the globe. The parent waits for the Worker paint receipt.
      const ready=await prepareReturnPhoto(photo,rect);
      if (!props.active || !returningToWall) return;
      if (!ready) { cancelReturn();return; }
      // The shared image is decoded and exactly matches the projected marker.
      // Hide the map source only now; no second visible photo can flash.
      entry.mesh.visible=false;
      emit('return',{photo,rect,slug:`${photo.person}::${photo.index}`});

    },
  });
  tl.to(goal, {
    theta: targetTheta,
    phi: angles.phi,
    duration: rotateS,
    ease: 'power2.inOut',
  }, 0);
  tl.to(goal, {
    radius: MIN_RADIUS,
    duration: zoomS,
    ease: 'power2.inOut',
  }, rotateS);
  pushTween = tl;
}

function frame(now) {
  raf = 0;
  if (disposed) return;
  const dt = Math.min((now - lastFrame) / 1000, 0.1) || 0.016;
  lastFrame = now;
  if (returningToWall) {
    // 回墙这一段不让阻尼拖慢：镜头和时间线必须逐帧对齐。
    state.theta = goal.theta;
    state.phi = goal.phi;
    state.radius = goal.radius;
  } else {
    const k = 1 - Math.exp(-dt * 9);
    state.theta += (goal.theta - state.theta) * k;
    state.phi += (goal.phi - state.phi) * k;
    state.radius += (goal.radius - state.radius) * k;
  }
  applyCamera();
  updateMarkerScale();
  updateSharedPhoto();
  updateLabel();
  renderer.render(scene, camera);
  // The real texture is already drawn this frame; DOM removal is atomic
  // with the canvas render rather than exposing a placeholder underneath.
  if (markerHandoff) {
    markerHandoff=false;
    restoreSharedPhoto();
  }
  if (props.active || now < idleUntil) raf = requestAnimationFrame(frame);
}

function placeAt(clientX, clientY) {
  if (!camera || !markers.length) return null;
  const rect = canvas.value.getBoundingClientRect();
  ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObjects(markers.map((entry) => entry.mesh), false)[0];
  if (!hit) return null;
  const normal = hit.object.position.clone().normalize();
  if (normal.dot(camera.position.clone().normalize()) <= 0.08) return null;
  return hit.object.userData.place || null;
}

function onPointerDown(e) {
  if (!props.active || returningToWall || performance.now() < interactAt) return;
  introTween?.kill();
  introTween = null;
  goal.theta = state.theta;
  goal.phi = state.phi;
  goal.radius = state.radius;
  canvas.value?.setPointerCapture?.(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = {
      dist: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)),
      radius: goal.radius,
    };
    drag = null;
  } else if (pointers.size === 1) {
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      moved: 0,
    };
    if (canvas.value) canvas.value.style.cursor = 'grabbing';
  }
}

function onPointerMove(e) {
  if (!props.active || returningToWall || performance.now() < interactAt) return;
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.max(20, Math.hypot(a.x - b.x, a.y - b.y));
    goal.radius = THREE.MathUtils.clamp((pinch.radius * pinch.dist) / dist, MIN_RADIUS, maxRadius());
    return;
  }

  if (drag && e.pointerId === drag.id) {
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    const rot = dragRotationScale();
    goal.theta -= dx * rot;
    goal.phi = THREE.MathUtils.clamp(goal.phi - dy * rot, 0.18, Math.PI - 0.18);
    return;
  }

  const place = placeAt(e.clientX, e.clientY);
  hoverId.value = place?.id || '';
  if (canvas.value) canvas.value.style.cursor = place ? 'pointer' : 'grab';
}

function endPointer(e) {
  pointers.delete(e.pointerId);
  if (pinch) {
    if (pointers.size < 2) pinch = null;
    const rest = [...pointers.entries()][0];
    drag = rest ? { id: rest[0], x: rest[1].x, y: rest[1].y, moved: 99 } : null;
    return;
  }
  if (!drag || e.pointerId !== drag.id) return;
  const clicked = drag.moved < 6;
  drag = null;
  if (canvas.value) canvas.value.style.cursor = 'grab';
  if (clicked && e.type !== 'pointercancel') {
    const place = placeAt(e.clientX, e.clientY);
    if (place) beginReturnToWall(place);
  }
}

function onPointerLeave() {
  hoverId.value = '';
  if (canvas.value && !drag && !pinch) canvas.value.style.cursor = 'grab';
}

function onWheel(e) {
  if (!props.active || returningToWall || performance.now() < interactAt) return;
  e.preventDefault();
  introTween?.kill();
  introTween = null;
  goal.theta = state.theta;
  goal.phi = state.phi;
  goal.radius = state.radius;
  const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  goal.radius = THREE.MathUtils.clamp(goal.radius * Math.exp(delta * 0.0012), MIN_RADIUS, maxRadius());
}

watch(() => props.active, (on) => {
  if (on) {
    nextTick(() => {
      if (!initialized) init();
      if (!initialized) return;
      // 墙收束的前半段先不跑地图 WebGL，避免两个渲染上下文同时抢帧。
      // 地图仍在 1.5s 后才淡入；地球纹理已在 init 预热，这里 1.3s 留 200ms 给首帧。
      clearTimeout(activeStartTimer);
      activeStartTimer = 0;
      atlasActivatedAt=performance.now();
      resetView();
      ensureLoop();
    });
  } else {
    unlocatedReady.value = false;
    clearTimeout(activeStartTimer);
    activeStartTimer = 0;
    introTween?.kill();
    introTween = null;
    pushTween?.kill();
    pushTween = null;
    cardSizeTween?.kill();
    cardSizeTween = null;
    idleUntil = performance.now() + 720;
    ensureLoop();
  }
});

watch(() => props.focusSlug, () => {
  if (!initialized) return;
  if (coverWaitSlug === props.focusSlug) return;
  syncMarkers();
});

watch(() => places.value.map((place) => place.id).join('|'), () => {
  if (!initialized) return;
  syncMarkers();
  if (props.active) resetView();
});

watch(isDark, applyTheme);

defineExpose({ whenCoverReady, showSharedPhoto, hideSharedPhoto, fadeSharedPhoto, animateReturnPhoto, cancelReturn });

onMounted(() => {
  const el = canvas.value;
  if (el) {
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', endPointer);
    el.addEventListener('pointercancel', endPointer);
    el.addEventListener('pointerleave', onPointerLeave);
  }
  if (props.active) {
    if (!initialized) init();
    if (!initialized) return;
    resetView();
    ensureLoop();
  }
});

onBeforeUnmount(() => {
  disposed = true;
  hideSharedPhoto();
  clearTimeout(activeStartTimer);
  activeStartTimer = 0;
  finishCoverWait();
  cancelAnimationFrame(raf);
  raf = 0;
  introTween?.kill();
  pushTween?.kill();
  cardSizeTween?.kill();
  resizeObserver?.disconnect();
  resizeObserver = null;
  const el = canvas.value;
  if (el) {
    el.removeEventListener('wheel', onWheel);
    el.removeEventListener('pointerdown', onPointerDown);
    el.removeEventListener('pointermove', onPointerMove);
    el.removeEventListener('pointerup', endPointer);
    el.removeEventListener('pointercancel', endPointer);
    el.removeEventListener('pointerleave', onPointerLeave);
  }
  disposeMarkers();
  outline?.geometry.dispose();
  outlineMaterial?.dispose();
  graticule?.geometry.dispose();
  graticuleMaterial?.dispose();
  globe?.geometry.dispose();
  globeMaterial?.dispose();
  globeTexture?.dispose();
  renderer?.dispose();
});
</script>

<template>
  <section
    ref="root"
    class="ph-atlas"
    :class="{ 'is-active': active }"
    aria-label="World map of photography locations"
  >
    <canvas
      ref="canvas"
      class="ph-atlas__canvas"
      role="img"
      aria-label="Interactive world map. Drag to rotate, scroll to zoom, click a photo to return to the photography wall."
    />
    <div
      ref="labelEl"
      class="ph-atlas__label"
      :class="{ 'is-empty': !shownPlace }"
      aria-hidden="true"
    >{{ shownPlace?.label || '' }}</div>

    <button
      v-if="unlocatedPhoto && active"
      ref="unlocatedEl"
      class="ph-atlas__unlocated"
      :class="{ 'is-ready': unlocatedReady }"
      type="button"
      aria-label="Open photograph without recorded location"
      @click="openUnlocated"
    >
      <img :src="unlocatedPhoto.src" :class="{ 'is-mono': unlocatedPhoto.mono }" alt="">
      <span>Location not recorded</span>
    </button>

    <Teleport to="body">
      <img
        ref="sharedPhotoEl"
        class="ph-shared-photo"
        alt=""
        decoding="async"
        crossorigin="anonymous"
        draggable="false"
      >
    </Teleport>
  </section>
</template>

<style scoped>
/* 墙→地球交接的那张照片 Teleport 到 body：必须高于页面内容（.page 为 1）、
   低于固定头部与导航幕布（#header 为 100）——之前用 94000 会压在 MENU 大字上。 */
.ph-shared-photo {
  position: fixed;
  left: 0;
  top: 0;
  z-index: 50;
  display: none;
  object-fit: cover;
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
  will-change: left, top, width, height, opacity;
}

.ph-shared-photo.is-mono {
  filter: grayscale(1);
}

.ph-atlas {
  position: absolute;
  inset: 0;
  z-index: 12;
  overflow: hidden;
  background: var(--bg);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity 0.78s cubic-bezier(0.4, 0, 0.2, 1), visibility 0s linear 0.78s;
}

.ph-atlas.is-active {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  /* 墙逐张收束 1.5s 后，地图/照片从上方落入原位（坠落） */
  transition: opacity 0.95s cubic-bezier(0.42, 0, 0.2, 1) 0.93s, visibility 0s linear 0s;
}

.ph-atlas__unlocated {
  position: absolute;
  left: clamp(20px, 4vw, 62px);
  bottom: clamp(20px, 4vh, 48px);
  width: clamp(88px, 10vw, 136px);
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-primary);
  text-align: left;
  opacity: 0;
  pointer-events: none;
  transition: opacity .45s ease .65s;
}
.ph-atlas__unlocated.is-ready { opacity: 1; pointer-events: auto; }
.ph-atlas__unlocated img { display: block; width: 100%; aspect-ratio: 0.7616375; object-fit: cover; }
.ph-atlas__unlocated img.is-mono { filter: grayscale(1); }
.ph-atlas__unlocated span {
  display: block;
  margin-top: 9px;
  font: 10px/1.4 'JetBrains Mono', ui-monospace, monospace;
  text-transform: uppercase;
  letter-spacing: .1em;
}

.ph-atlas__canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: grab;
}

.ph-atlas__canvas:active {
  cursor: grabbing;
}

/* 只有一个地名，没有计数、没有说明、没有按钮 */
.ph-atlas__label {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 1;
  color: var(--text-primary);
  font-family: 'Oswald', sans-serif;
  font-size: clamp(0.86rem, 1.15vw, 1.2rem);
  font-weight: 500;
  letter-spacing: 0.16em;
  line-height: 1;
  text-transform: uppercase;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  text-shadow: 0 0 16px var(--bg), 0 0 5px var(--bg);
  transition: opacity 0.32s ease;
  will-change: left, top, transform, opacity;
}

.ph-atlas__label.is-empty {
  opacity: 0 !important;
}

@media (prefers-reduced-motion: reduce) {
  .ph-atlas,
  .ph-atlas.is-active,
  .ph-atlas__label {
    transition: none;
    animation: none;
  }
}
</style>
