// 雾镜（ECHOES 详情桌面题图）：Three.js 的 3D 水波镜面。
//
//   · 镜面 = 一个平面网格，片元着色器做水波折射（fbm 环境波动 + 指针拖动的
//     环形涟漪 + 径向拉拽）、椭圆噪声羽化的边、跟随指针的高光；贴图就是封面
//     本身（cover 裁切方式与 DOM 的 object-fit: cover 一致）
//   · 指针位置驱动整个场景的轻微 3D 视差
// 对外只暴露 setSize / setTexture / setPointer / setHover / setEnergy / frame / dispose。
// 创建失败（无 WebGL）返回 null，调用方保留原来的 CSS/SVG 兜底效果。
import * as THREE from 'three';

const VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const NOISE = /* glsl */`
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + 11.7;
    a *= 0.5;
  }
  return v;
}
`;

const FRAG_MIRROR = /* glsl */`
precision highp float;
uniform sampler2D uTex;
uniform float uTime;
uniform float uEnergy;
uniform float uHover;
uniform float uOverlap;   // 正文与椭圆重叠程度 0..1（滚动穿过镜面时 > 0）
uniform float uEllipse;   // 1 = 椭圆梦境镜面（入场飞行）；0 = 满幅水波玻璃（悬浮光圈）
uniform vec2 uPointer;    // -0.5..0.5（椭圆框内归一化）
uniform float uAspect;    // 画布宽高比
uniform float uImgAspect; // 原图宽高比
varying vec2 vUv;
${NOISE}

vec2 coverUv(vec2 uv) {
  vec2 t = uv;
  if (uImgAspect > uAspect) {
    float s = uAspect / uImgAspect;
    t.x = 0.5 + (uv.x - 0.5) * s;
  } else {
    float s = uImgAspect / uAspect;
    t.y = 0.5 + (uv.y - 0.5) * s;
  }
  return t;
}

void main() {
  // 以椭圆中心为原点（x ∈ ±0.5*aspect，y ∈ ±0.5），r=1 即椭圆边
  vec2 c = (vUv - 0.5) * vec2(uAspect, 1.0);
  vec2 mp = uPointer * vec2(uAspect, 1.0);
  float r = length(c / vec2(0.5 * uAspect, 0.5));
  float theta = atan(c.y, c.x);

  // 环境水波：fbm 驱动的缓慢起伏
  vec2 flow = vec2(uTime * 0.05, uTime * 0.032);
  float n1 = fbm(c * 3.4 + flow);
  float n2 = fbm(c * 5.2 - flow * 1.35 + 7.3);
  float swell = sin(c.y * 16.0 + uTime * 1.5 + n1 * 3.2);
  vec2 disp = vec2(n1 - 0.5, n2 - 0.5) * (0.05 + 0.022 * swell);
  disp *= 1.0 + uEnergy * 0.85 + uOverlap * 0.45;

  // 鼠标拖动的环形涟漪 + 径向拉拽
  float md = length(c - mp);
  float fall = smoothstep(0.62, 0.0, md);
  float ring = sin(md * 52.0 - uTime * 7.5 + n1 * 3.0) * exp(-md * 5.5);
  vec2 dir = (c - mp) / max(md, 0.0001);
  disp += dir * ring * 0.022 * uEnergy;
  disp += (mp - c) * fall * 0.035 * uEnergy;

  // 封面采样（cover 裁切）+ 水波位移
  vec2 tuv = coverUv(clamp(vUv + disp, 0.002, 0.998));
  vec3 col = texture2D(uTex, tuv).rgb;

  // 椭圆形状：边缘被噪声揉成不规则的水波纹，并向雾里羽化
  float edgeN = fbm(vec2(theta * 2.4, uTime * 0.18)) - 0.5;
  float edgeN2 = fbm(c * 4.0 + flow) - 0.5;
  float rw = r + edgeN * (0.13 + 0.08 * uEnergy) + edgeN2 * 0.075;
  // 竖直大椭圆（画布随右栏变高）：羽化带放宽，边缘更柔、更模糊
  float alpha = 1.0 - smoothstep(0.44, 1.02, rw);
  float rim = smoothstep(0.44, 0.78, rw) * (1.0 - smoothstep(0.78, 1.0, rw));

  // 边缘冷雾光 + 指针高光
  col = mix(col, vec3(0.62, 0.7, 0.86), rim * 0.3);
  float spec = smoothstep(0.5, 0.0, md) * uHover;
  col += vec3(0.85, 0.9, 1.0) * spec * 0.26;
  // 与正文重叠时：镜面泛一层冷色雾光、边缘光晕更亮（透过镜子看到的字更"入梦"）
  col += vec3(0.5, 0.62, 0.86) * uOverlap * 0.1;
  col += vec3(0.78, 0.88, 1.0) * rim * uOverlap * 0.42;

  // 玻璃底色 + 半透明（透出下面滚过的正文 / 悬浮处叠加在封面之上）
  col = mix(vec3(0.03, 0.035, 0.05), col, 0.88);
  // 画布矩形边缘强制淡到 0：椭圆羽化带碰到盒子边缘时不会被硬裁出一条直线
  vec2 edgeUv = min(vUv, 1.0 - vUv);
  float edgeFade = smoothstep(0.0, 0.055, min(edgeUv.x, edgeUv.y));
  float aEllipse = alpha * edgeFade;
  // 满幅模式（uEllipse=0）：整格都是水波玻璃，由外层 CSS 圆形 mask 圈出梦境范围
  float aBase = mix(1.0, aEllipse, uEllipse);
  float baseAlpha = mix(0.9, 0.74, uEllipse);
  float a = aBase * (baseAlpha + 0.12 * spec + 0.05 * uOverlap);
  gl_FragColor = vec4(col, a);
}
`;

export function createMirror3D(canvas) {
  if (!canvas) return null;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  } catch {
    return null;
  }
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1.6, 0.1, 12);
  camera.position.set(0, 0, 3.1);

  const root = new THREE.Group();
  scene.add(root);

  // 初始 1x1 黑贴图（真实封面到达前不报空采样）
  const placeholder = new THREE.DataTexture(new Uint8Array([10, 10, 12, 255]), 1, 1);
  placeholder.colorSpace = THREE.NoColorSpace;
  placeholder.needsUpdate = true;

  // ── 镜面 ──────────────────────────────────────────────────────────────
  const mirrorMat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG_MIRROR,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTex: { value: placeholder },
      uTime: { value: 0 },
      uEnergy: { value: 0 },
      uHover: { value: 0 },
      uOverlap: { value: 0 },
      uEllipse: { value: 1 },
      uPointer: { value: new THREE.Vector2(0, 0) },
      uAspect: { value: 1.6 },
      uImgAspect: { value: 1.6 },
    },
  });
  const mirrorGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
  const mirror = new THREE.Mesh(mirrorGeo, mirrorMat);
  mirror.scale.set(1.9, 1.9 / 1.6, 1);
  mirror.position.z = 0.06;
  mirror.renderOrder = 2;
  root.add(mirror);

  // ── 状态 ──────────────────────────────────────────────────────────────
  let texture = null;
  let currentUrl = '';
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin('anonymous');

  const ptr = new THREE.Vector2(0, 0);
  const targetPtr = new THREE.Vector2(0, 0);
  let hover = 0;
  let targetHover = 0;
  let energy = 0;
  let targetEnergy = 0;

  return {
    setSize(w, h) {
      if (!w || !h) return;
      const aspect = w / h;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      mirrorMat.uniforms.uAspect.value = aspect;
      mirror.scale.set(1.9, 1.9 / aspect, 1);
    },
    setTexture(url, onReady) {
      if (!url) return;
      if (url === currentUrl && texture) {
        onReady?.();
        return;
      }
      currentUrl = url;
      loader.load(
        url,
        (tex) => {
          // 原样输出 sRGB 像素（ShaderMaterial 不自动做颜色空间转换）
          tex.colorSpace = THREE.NoColorSpace;
          tex.minFilter = THREE.LinearFilter;
          tex.generateMipmaps = false;
          mirrorMat.uniforms.uTex.value = tex;
          mirrorMat.uniforms.uImgAspect.value = (tex.image?.width || 1) / (tex.image?.height || 1);
          if (texture) texture.dispose();
          texture = tex;
          onReady?.();
        },
        undefined,
        () => { /* 贴图失败：保持占位，DOM 封面兜底 */ },
      );
    },
    setPointer(nx, ny) {
      targetPtr.set(nx, ny);
    },
    setHover(v) {
      targetHover = v;
    },
    setEnergy(v) {
      targetEnergy = v;
    },
    setOverlap(v) {
      mirrorMat.uniforms.uOverlap.value = v;
    },
    // 1 = 椭圆梦境（入场飞行用）；0 = 满幅水波玻璃（详情右栏悬浮光圈用）
    setEllipse(v) {
      mirrorMat.uniforms.uEllipse.value = v ? 1 : 0;
    },
    frame(t) {
      ptr.lerp(targetPtr, 0.09);
      hover += (targetHover - hover) * 0.08;
      energy += (targetEnergy - energy) * 0.16;

      // 指针视差：场景轻微 3D 倾斜，水波折射随视角摆动更有体积感
      root.rotation.y += (ptr.x * 0.55 - root.rotation.y) * 0.06;
      root.rotation.x += (-ptr.y * 0.36 - root.rotation.x) * 0.06;

      const sec = t * 0.001;
      mirrorMat.uniforms.uTime.value = sec;
      mirrorMat.uniforms.uEnergy.value = energy;
      mirrorMat.uniforms.uHover.value = hover;
      mirrorMat.uniforms.uPointer.value.set(ptr.x, ptr.y);

      renderer.render(scene, camera);
    },
    dispose() {
      mirrorGeo.dispose();
      mirrorMat.dispose();
      placeholder.dispose();
      texture?.dispose();
      renderer.dispose();
    },
  };
}
