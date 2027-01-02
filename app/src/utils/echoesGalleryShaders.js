// GLSL shaders ported verbatim from hmongouachon.com (main-DrvX4fAM.js).
// Used by echoesGalleryEngine.js for WebGL Echoes planes and the ink-smoke field.

export const CARD_SIMPLEX_GLSL = `/* --- Simplex 2D noise (Ashima / Stefan Gustavson) --- */
vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439,
                     -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0))
                         + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy),
                          dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

`;

export const CARD_FBM_GLSL = `float fbm(vec2 p) {
  float f = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    f += a * snoise(p);
    p = p * 2.03 + 17.1;
    a *= 0.5;
  }
  return f;
}

`;

export const CARD_COLOR_FRONT_GLSL = `/* how far this pixel has turned to colour: a soft noisy front that leaves the
   entry point and crosses the card as uColor goes 0 → 1 */
float colorFront(float h) {
  if (h < 0.0005) return 0.0;
  if (h > 0.9995) return 1.0;
  const float SOFT = 0.45;
  vec2 v = vec2(uSize.x / uSize.y, 1.0);
  float reach = length(vec2(max(uEntry.x, 1.0 - uEntry.x), max(uEntry.y, 1.0 - uEntry.y)) * v);
  float dist = length((vUv - uEntry) * v) / max(reach, 0.001);
  float n = fbm((vUv - 0.5) * v * 2.2) * 0.5 + 0.5;
  return smoothstep(0.0, SOFT, h * (1.0 + SOFT) - (dist * 0.72 + n * 0.28));
}

`;

export const PLANE_VERT = `
uniform vec2 uSize;
uniform vec2 uBend;
uniform float uWaveAmp;
uniform float uWaveFreq;
uniform float uWaveSpeed;
uniform vec2 uWaveAxis;   
uniform float uWorld;     
uniform float uTime;

uniform float uRollEnv;   
uniform float uRollT;     
uniform float uRollBow;   
uniform float uRollWave;  
uniform vec2 uRollDir;    

uniform float uIntroAmp;   
uniform float uIntroFreq;
uniform float uIntroPhase;
uniform float uIntroBend;  

varying vec2 vUv;
varying vec2 vSlope;
varying float vIntroSlope;

const float PI = 3.14159265;
const float ROLL_WIDTH = 0.55;

float halfAlong(vec2 a) { return abs(a.x) * uSize.x * 0.5 + abs(a.y) * uSize.y * 0.5; }

vec3 rollField(vec2 st) {
  vec2 p = (st - 0.5) * uSize;
  vec2 perp = vec2(-uRollDir.y, uRollDir.x);
  float a = dot(p, uRollDir) / max(halfAlong(uRollDir), 1.0);
  float b = dot(p, perp) / max(halfAlong(perp), 1.0);
  float arch = cos(clamp(b, -1.0, 1.0) * PI * 0.5);
  float g = exp(-pow((a - mix(-1.5, 1.5, uRollT)) / ROLL_WIDTH, 2.0));
  vec2 d = (perp * 0.55 + uRollDir * 0.75) * g * uRollWave - uRollDir * arch * uRollBow;
  return vec3(d, g * uRollWave * 1.3 + arch * uRollBow * 0.4);
}

void main() {
  vUv = uv;
  vSlope = vec2(0.0);
  vec3 pos = position;
  pos.xy *= uSize;

  
  pos.y += sin(uv.x * 3.141592) * uBend.y;
  pos.x += sin(uv.y * 3.141592) * uBend.x;
  pos.x += sin(uv.y * 3.141592) * uIntroBend;

  
  
  float along = uWorld + (uWaveAxis.x > 0.5 ? pos.x : pos.y);
  float w = sin(along * uWaveFreq + uTime * uWaveSpeed) * uWaveAmp;
  pos.y += uWaveAxis.x * w;
  pos.x += uWaveAxis.y * w;

  
  float ia = (uWorld + pos.x) * uIntroFreq + uIntroPhase;
  pos.y += sin(ia) * uIntroAmp;
  vIntroSlope = cos(ia) * uIntroAmp * uIntroFreq;

  if (uRollEnv > 0.0005) {
    vec3 f = rollField(uv);
    const float e = 1.0 / 64.0; 
    vSlope = vec2(rollField(uv + vec2(e, 0.0)).z - f.z, rollField(uv + vec2(0.0, e)).z - f.z) / (e * uSize);
    
    pos.xy *= 1.0 + f.z / 1400.0;
    pos.xy += f.xy;
  }

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

export const PLANE_FRAG = `
precision highp float;

uniform sampler2D uMap;
uniform sampler2D uSmoke;
uniform vec2 uSize;
uniform vec2 uImageSize;
uniform vec2 uRes;
uniform vec2 uShift;
uniform float uAlpha;
uniform float uFade;
uniform float uReveal;
uniform float uHover;
uniform vec2 uDrift;   
uniform float uDim;
uniform float uWash;   
uniform vec3 uPaper;   
uniform float uDisp;
uniform float uDispScale;
uniform float uTime;
uniform float uRollEnv;

uniform float uMix;
uniform sampler2D uFromMap;
uniform vec2 uFromSize;
uniform float uFromZoom;
uniform float uFromRaw;  

uniform float uTone;     
uniform float uColor;    
uniform vec2 uEntry;     
uniform vec2 uGrayLevels; 
uniform float uIntroPar;  

varying vec2 vUv;
varying vec2 vSlope;
varying float vIntroSlope;

const float INTRO_SHADE = 0.9;

/* grid highlight crest: image displacement, rgb split and fold light */
const float ROLL_AMP = 0.05;
const float ROLL_RGB = 0.005;
const float ROLL_SHADE = 0.6;

/* card hover: inner zoom when fully hovered (Planes.js HOVER.zoom mirrors it) */
const float HOVER_ZOOM = 0.113;

${CARD_SIMPLEX_GLSL}
vec2 coverFor(vec2 uv, vec2 img) {
  float rs = uSize.x / uSize.y;
  float ri = img.x / img.y;
  vec2 st = rs < ri ? vec2(img.x * uSize.y / img.y, uSize.y)
                    : vec2(uSize.x, img.y * uSize.x / img.x);
  vec2 o = (rs < ri ? vec2((st.x - uSize.x) * 0.5, 0.0)
                    : vec2(0.0, (st.y - uSize.y) * 0.5)) / st;
  return uv * uSize / st + o;
}

vec2 coverUv(vec2 uv) { return coverFor(uv, uImageSize); }

${CARD_FBM_GLSL}
/* explicit, not linearToOutputTexel: three.js turns that one off inside a render
   target, and a frozen frame has to be mixed exactly like the one on screen */
vec3 toDisplay(vec3 c) {
  return mix(pow(c, vec3(0.41666)) * 1.055 - vec3(0.055), c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
}

/* one image of the crossfade: cover, zoom, rgb split, in display sRGB */
vec3 liquidSample(sampler2D map, vec2 img, float zoom, vec2 st, vec2 sh, float raw) {
  vec2 a = (coverFor(st + sh, img) - 0.5) * zoom + 0.5;
  vec2 b = (coverFor(st, img) - 0.5) * zoom + 0.5;
  vec2 c = (coverFor(st - sh, img) - 0.5) * zoom + 0.5;
  vec3 col = vec3(texture2D(map, a).r, texture2D(map, b).g, texture2D(map, c).b);
  return raw > 0.5 ? col : toDisplay(col);
}

/* liquid crossfade: a soft noise front, each image pushed along the flow */
vec3 liquidCrossfade(float zoom) {
  const float AMP = 0.09, SCALE = 1.8, SOFT = 0.6, ZOOM = 0.04, RGB = 0.002, FLOW = 0.25;
  float p = uMix;
  vec2 q = (vUv - 0.5) * vec2(uSize.x / uSize.y, 1.0);
  float n = fbm(q * SCALE + uTime * FLOW) * 0.5 + 0.5;
  vec2 flow = vec2(cos(n * 6.2831), sin(n * 6.2831));
  float m = smoothstep(0.0, SOFT, p * (1.0 + SOFT) - n);
  float edge = clamp(m * (1.0 - m) * 4.0, 0.0, 1.0);
  float bell = sin(3.14159 * p);
  vec2 sh = normalize(flow + 1e-5) * RGB * (edge * 0.7 + bell * 0.3);
  vec2 stFrom = (vUv - 0.5) / (1.0 + ZOOM * 0.5 * p) + 0.5 + flow * p * AMP;
  vec2 stTo = (vUv - 0.5) / (1.0 + ZOOM * (1.0 - p)) + 0.5 - flow * (1.0 - p) * AMP;
  return mix(
    liquidSample(uFromMap, uFromSize, uFromZoom, stFrom, sh, uFromRaw),
    liquidSample(uMap, uImageSize, zoom, stTo, sh, 0.0),
    m
  );
}

/* grayscale design (tuned in _dev/sandbox/card-hover.html, "Grayscale" → Full,
   reveal "Liquid front"): the rest tone is the picture's luma, its levels
   stretched half-way to its own 4th / 96th percentiles */
const vec3 LUMA = vec3(0.299, 0.587, 0.114);
const float TONE_LEVEL = 0.5;
float restGray(vec3 c) {
  float y = dot(c, LUMA);
  return clamp(mix(y, clamp((y - uGrayLevels.x) / max(uGrayLevels.y - uGrayLevels.x, 0.05), 0.0, 1.0), TONE_LEVEL), 0.0, 1.0);
}

${CARD_COLOR_FRONT_GLSL}
void main() {
  vec2 uv = coverUv(vUv);

  vec2 slope = vSlope;
  float slopeLen = length(slope);
  if (slopeLen > 1.4) slope *= 1.4 / slopeLen;

  
  
  
  float zoom = (1.0 + (1.0 - uReveal) * 0.18 - uHover * HOVER_ZOOM - uRollEnv * ROLL_AMP * 1.3)
             * (1.0 - 2.0 * abs(uIntroPar));
  uv = (uv - 0.5) * zoom + 0.5;
  uv += slope * ROLL_AMP;
  
  uv += uDrift * (coverUv(vec2(1.0)) - coverUv(vec2(0.0))) * zoom;
  uv.x -= uIntroPar * (coverUv(vec2(1.0)) - coverUv(vec2(0.0))).x;

  
  
  if (uDisp > 0.0001) {
    float n1 = snoise(vUv * uDispScale + uTime * 0.15);
    float n2 = snoise(vUv * uDispScale + 7.31 - uTime * 0.12);
    uv += vec2(n1, n2) * uDisp;
  }

  
  vec2 split = uShift + slope * ROLL_RGB;
  float r = texture2D(uMap, uv + split).r;
  vec4 c = texture2D(uMap, uv);
  float b = texture2D(uMap, uv - split).b;
  
  
  
  vec3 col = uMix < 0.9995 ? liquidCrossfade(zoom) : linearToOutputTexel(vec4(r, c.g, b, 1.0)).rgb;
  vec3 paper = linearToOutputTexel(vec4(uPaper, 1.0)).rgb;

  if (uTone > 0.001) {
    col = clamp(col, 0.0, 1.0);
    col = mix(col, mix(vec3(restGray(col)), col, colorFront(uColor)), uTone);
  }

  
  col *= 1.0 + clamp(dot(slope, vec2(-0.55, 0.83)), -1.0, 1.0) * ROLL_SHADE;
  
  col *= 1.0 + clamp(vIntroSlope * INTRO_SHADE, -0.35, 0.35);

  
  float g = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(g), col, smoothstep(0.35, 1.0, uReveal));

  
  col = mix(col, vec3(g), uDim * 0.7);

  
  col = mix(col, paper, uWash);

  
  vec2 d = abs(vUv - 0.5);
  float m = 1.0 - smoothstep(uReveal * 0.52 - 0.025, uReveal * 0.52, max(d.x, d.y));

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), uAlpha * uFade * m * (1.0 - uDim * 0.38));
}
`;

export const QUAD_VERT = `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const SMOKE_SIM_FRAG = `
precision highp float;

uniform sampler2D uPrev;
uniform vec2 uMouse;
uniform vec2 uVel;
uniform float uForce;
uniform float uRadius;
uniform float uTime;
uniform float uAspect;
uniform float uDecayFlow;
uniform float uDecayInk;

varying vec2 vUv;

void main() {
  vec2 uv = vUv;

  vec3 c0 = texture2D(uPrev, uv).rgb;

  
  vec2 drift = vec2(sin(uTime * 0.8 + uv.y * 9.0) * 0.0009, 0.0014);
  vec2 curl = vec2(
    sin(uTime * 0.9 + uv.y * 15.0),
    cos(uTime * 0.7 + uv.x * 13.0)
  ) * 0.0007;

  vec2 st = uv - c0.rg * 0.0045 - drift - curl;

  float px = 1.0 / 384.0;
  vec3 c = texture2D(uPrev, st).rgb * 2.0;
  c += texture2D(uPrev, st + vec2(px, 0.0)).rgb;
  c += texture2D(uPrev, st - vec2(px, 0.0)).rgb;
  c += texture2D(uPrev, st + vec2(0.0, px)).rgb;
  c += texture2D(uPrev, st - vec2(0.0, px)).rgb;
  c /= 6.0;

  
  c.rg *= uDecayFlow;
  c.b *= uDecayInk;

  
  vec2 p = uv - uMouse;
  p.x *= uAspect;
  float splat = exp(-dot(p, p) * uRadius);
  c.rg += uVel * splat * 5.0;
  c.b += splat * uForce;

  c.rg = clamp(c.rg, -1.2, 1.2);
  c.b = clamp(c.b, 0.0, 1.4);
  gl_FragColor = vec4(c, 1.0);
}
`;

export const SMOKE_FIELD_FRAG = `
precision highp float;

uniform sampler2D uSmoke;
uniform float uTime;
uniform float uAspect;

uniform float uScale;
uniform float uSpeed;
uniform float uWarp;
uniform float uTurb;
uniform vec2 uAniso;
uniform float uFieldAmt;

varying vec2 vUv;

/* --- Simplex 2D noise (Ashima / Stefan Gustavson) --- */
vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439,
                     -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0))
                         + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy),
                          dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * snoise(p);
    p = rot * p * 2.0 + 0.031;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 fl = texture2D(uSmoke, vUv).rgb;

  vec2 p = vUv;
  p.x *= uAspect;
  p *= uScale * uAniso;

  float t = uTime * uSpeed;

  
  p += fl.rg * 0.5;
  float energy = min(length(fl.rg) * 2.0, 1.0);

  
  vec2 q = vec2(fbm(p + vec2(0.0, t)),
                fbm(p + vec2(5.2, 1.3 - t)));
  vec2 r = vec2(fbm(p + uWarp * q + vec2(1.7, 9.2) + t * 0.5 + energy * 0.4),
                fbm(p + uWarp * q + vec2(8.3, 2.8) - t * 0.4));
  float f = fbm(p + uWarp * r + r * uTurb);
  f = f * 0.5 + 0.5;
  f += energy * 0.14;
  f = clamp((f - 0.5) * 0.9 + 0.5, 0.0, 1.0);

  
  float pigment = smoothstep(0.62, 0.18, f);
  float a = pigment * uFieldAmt * (0.55 + energy * 1.1);

  
  float vig = smoothstep(0.9, 0.25, length(vUv - 0.5));
  a *= mix(0.35, 1.0, vig);

  
  
  gl_FragColor = vec4(a, 0.0, 0.0, 1.0);
}
`;

export const SMOKE_DRAW_FRAG = `
precision highp float;

uniform sampler2D uSmoke;
uniform sampler2D uField;
uniform float uFieldOn;
uniform vec3 uInk;
uniform float uStrength;
uniform float uTime;
uniform vec2 uResolution;

varying vec2 vUv;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  float a = uFieldOn > 0.5 ? texture2D(uField, vUv).r : 0.0;

  
  a += smoothstep(0.02, 1.1, texture2D(uSmoke, vUv).b) * uStrength;

  
  a += (hash(vUv * uResolution + fract(uTime)) * 2.0 - 1.0) * 0.015;

  gl_FragColor = vec4(uInk, clamp(a, 0.0, 0.85));
}
`;
