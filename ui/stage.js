// The 3D scene: a wall of dots showing the cover, lyric lines in space, and the camera that films them.
// Includes the 4th layout ('kinetic'): pure AMOLED black void with soft central cinema aura, visible smooth 3D
// drifting particles & bokeh sparkles, big bold full-width typography with per-line auto-scaling, true 3D X/Y
// perspective tilt (zero 2D roll), lyric-only Z-zoom, and native phone gyroscope parallax.
import { now, fft, lyrics, cover, accent, on, lyricTime, activeLine, cleanTrack, look, pair, clock, DOTS } from './core.js';
import { SHAPES, layout as lay, PIVOT, REACH, RIM, INNER, REEL, HEIGHT, FULL, EMPTY } from './shapes.js';
import { drifter, director, heading } from './camera.js';

const canvas = document.getElementById('stage');
const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
const COVER = 128, GRID = { '': 128, round: 100, square: 100, ring: 72, ink: 100 }, FONT = 96, CELL = 6, ROW = 120, WRAP = 1420, WRAP_PORTRAIT = 900, WRAP_KINETIC = 640, PAD = 24, UNIT = 285;
let portraitLayout = innerWidth < innerHeight * 0.85;
let kineticLayout = false;
const activeWrap = () => kineticLayout ? (portraitLayout ? WRAP_KINETIC : 960) : (portraitLayout ? WRAP_PORTRAIT : WRAP);
const centerText = () => portraitLayout || kineticLayout;

// Mobile preferences: True AMOLED black (default ON) & Gyroscope 3D motion (default 'immersive')
let amoledBlack = localStorage.amoled !== '0';
let gyroMode = localStorage.gyro || 'immersive';
const gyroStrength = () => gyroMode === 'off' ? 0 : gyroMode === 'subtle' ? 0.55 : 1.15;

function syncMobilePrefs() {
  amoledBlack = localStorage.amoled !== '0';
  gyroMode = localStorage.gyro || 'immersive';
}
addEventListener('halftone-prefs', syncMobilePrefs);
addEventListener('storage', syncMobilePrefs);

// Native Android gyroscope target + smoothed 3D parallax vector
const gyroTarget = { x: 0, y: 0, z: 0 };
const gyro = { x: 0, y: 0, z: 0 };
globalThis.__TAURI__?.event.listen('gyro', e => {
  const p = e.payload;
  if (Array.isArray(p) && p.length >= 3) {
    gyroTarget.x = Number(p[0]) || 0;
    gyroTarget.y = Number(p[1]) || 0;
    gyroTarget.z = Number(p[2]) || 0;
  }
});

/* ---------- shaders ---------- */

const NOISE = `float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`;

const wallVS = `#version 300 es
layout(location=0) in float src; layout(location=1) in vec4 part;
uniform mat4 mvp; uniform sampler2D from, to, spec; uniform float mixv, time, unit, calm, dim, veil, leave, song, burst, pitch, beat; uniform vec2 spin; uniform int shape; uniform vec4 away; uniform vec3 tint; uniform int n, style;
out vec3 col; out float lum;
${NOISE}
vec2 turn(vec2 v, float a){ float c = cos(a), s = sin(a); return vec2(v.x * c - v.y * s, v.x * s + v.y * c); }
vec3 sample2(vec2 uv, float k){ return mix(texture(from, uv).rgb, texture(to, uv).rgb, k); }
float room(){ return shape == 0 ? 1. : shape == 2 ? .78 : .8; }
vec3 looks(float k, out vec3 c, out float l){
  vec2 q = part.xy; int kind = int(part.z + .5); float z = 0., r = length(q); c = vec3(0.); l = 0.;
  if (kind == 1) {
    c = sample2(vec2(.5 + q.x / ${(INNER * 2 - .03).toFixed(3)}, .5 - q.y / ${(INNER * 2 - .03).toFixed(3)}), k); l = dot(c, vec3(.3, .59, .11)); c += tint * .07; l = max(l, .06); q = turn(q, -spin.x); z = .12 + l * .12;
  } else if (kind == 2) {
    float far = (${RIM} - r) / ${(RIM - INNER).toFixed(3)}, s = texture(spec, vec2(.04 + far * .7, .5)).r, track = smoothstep(.0, .12, abs(fract(far * 4.) - .5));
    vec3 own = sample2(vec2(.5 + q.x, .5 - q.y), k); q = turn(q, -spin.x); float a = atan(q.y, q.x);
    float sheen = pow(abs(cos(a - .75)), 26.) + .55 * pow(abs(cos(a - 2.25)), 40.), done = smoothstep(-.02, .02, song - far);
    vec3 ink = mix(tint, own, .45); l = (.05 + sheen * .5 + s * s * .34 + done * .05) * (.45 + .55 * track);
    c = ink * (.22 + done * .26 + s * s * .7) + mix(ink, vec3(1.), .55) * sheen * .8; z = s * s * .22 * (1. - calm);
  } else if (kind == 3) {
    float far = mix(${RIM}, ${INNER}, song), d = ${Math.hypot(...PIVOT).toFixed(4)}, open = acos((d * d + ${(REACH * REACH).toFixed(4)} - far * far) / (2. * d * ${REACH}));
    q = turn(q, ${(Math.atan2(-PIVOT[1], -PIVOT[0]) + Math.PI / 2).toFixed(4)} + open) + vec2(${PIVOT}); c = mix(vec3(.86, .88, .88), tint, .25 + part.w * .6) * (.75 + part.w * .5); l = .3 + part.w * .35; z = .5;
  } else if (kind == 4) {
    c = sample2(vec2(.5 + q.x, .5 - q.y), k); l = dot(c, vec3(.3, .59, .11)); if (part.w > .5) { c = c * .45 + tint * .07; l *= .6; } z = l * .16 + part.w * .12;
  } else if (kind == 5) { c = mix(tint, vec3(1.), .25) * .62; l = .22; z = .2;
  } else if (kind == 6 || kind == 7) {
    float side = part.w, full = side < 0. ? 1. - song : song, pack = sqrt(mix(${(EMPTY * EMPTY).toFixed(5)}, ${(FULL * FULL).toFixed(5)}, full)), a = side < 0. ? spin.x : spin.y;
    if (kind == 7) { float s = texture(spec, vec2(.05 + r * 3., .5)).r, b = atan(q.y, q.x), sheen = pow(abs(cos(b - .9)), 14.); l = r < pack ? .07 + s * .2 + sheen * .2 : 0.; c = mix(tint, vec3(.5, .4, .34), .5) * (.34 + s * .5 + sheen * .5); z = -.12; }
    else { q = turn(q, a); c = vec3(.92, .93, .9); l = .42; z = .1; }
    q += vec2(side * ${REEL}, ${HEIGHT});
    if (abs(q.x) > .285 || abs(q.y - ${HEIGHT}) > .096) l = 0.;
  } else if (kind == 8 || kind == 9) {
    vec2 at = vec2(.5 + q.x / .98, .5 - q.y / .98); q = turn(q, -spin.x); float a = atan(q.y, q.x), s = texture(spec, vec2(.03 + r * 1.5, .5)).r, lean = sin(time * .35) * .5 * (1. - calm);
    float fan = pow(abs(cos(a - .8 - lean)), 9.) + .6 * pow(abs(cos(a + .7 - lean * .6)), 22.);
    vec3 bow = .5 + .5 * cos(6.283 * (r * 2.3 + a * .16 + lean * .4 + vec3(0., .33, .67)));
    if (kind == 8) { c = sample2(at, k); l = dot(c, vec3(.3, .59, .11)); c = c * (1. - fan * .35) + mix(bow, vec3(1.), .3) * fan * (.34 + beat * .3); c += tint * .1; l = max(max(l, fan * .5), .07); }
    else { l = .05 + fan * .3; c = mix(tint, bow, .3) * (.3 + fan * .7); }
    z = l * .1 + s * s * .2 * (1. - calm) + (q.x * lean + q.y * sin(time * .27 + 1.) * .4 * (1. - calm)) * 1.6;
  }
  return vec3(q * 6. * room(), z);
}
void main(){
  int was = int(src + .5);
  vec2 cell = vec2(gl_VertexID % n, gl_VertexID / n), to2 = (cell + .5) / float(n);
  vec2 from2 = calm > .5 ? to2 : (vec2(was % n, was / n) + .5) / float(n);
  float h = hash(cell);
  float k = smoothstep(0., 1., mixv * 1.6 - .6 * (length(to2 - .5) * .7 + h * .5)), fly = 4. * k * (1. - k) * (1. - calm);
  vec2 way = to2 - from2, g = mix(from2, to2, k) + vec2(-way.y, way.x) * fly * (.18 + h * .3);
  float r = length(g - .5);
  vec3 c = mix(texture(from, from2).rgb, texture(to, to2).rgb, k);
  float l = dot(c, vec3(.3, .59, .11));
  float s = texture(spec, vec2(clamp(r * 1.35, .01, .99), .5)).r;
  vec3 p = vec3((g.x - .5) * 6., (.5 - g.y) * 6., l * .7 + s * s * (.12 + l * .75) * (1. - calm));
  float a = h * 6.283 + time * .4;
  p += vec3(cos(a) * .25, sin(a) * .25, .3 + 1.7 * h) * fly;
  vec2 e = smoothstep(vec2(.5), vec2(.36), abs(g - .5));
  float fade = e.x * e.y;
  if (shape > 0) {
    float kk = smoothstep(0., 1., mixv * 1.6 - .6 * h), hop = 4. * kk * (1. - kk) * (1. - calm);
    p = looks(kk, c, l) + vec3(cos(a) * .3, sin(a) * .3, .3 + 1.4 * h) * hop; fade = step(.001, l);
  }
  p += vec3(cos(h * 40.) * (.4 + h), sin(h * 40.) * (.4 + h), h * 2.6) * burst; fade *= 1. - burst * .55;
  fade *= 1. - veil * smoothstep(.36, .6, .5 - p.y / 6.);
  gl_Position = mvp * vec4(p, 1.);
  lum = l * fade;
  col = (style == 4 ? mix(vec3(1., .97, .9), tint, .7) * (.4 + .16 * l) : c * (.62 + .22 * l + s * .3)) * fade * dim;
  float size = style == 0 ? .3 + .46 * sqrt(l) + s * .1 : style == 3 ? .42 + .56 * sqrt(l) + s * .1 : style == 4 ? 1.05 * sqrt(l) + s * .06 : style == 2 ? .16 + .62 * sqrt(l) + s * .08 : .16 + .76 * sqrt(l) + s * .1;
  gl_PointSize = max(1., unit * 6. * room() * pitch * size / gl_Position.w);
  if (shape > 0 && l <= 0.) gl_Position = vec4(2., 2., 2., 1.);
  if (leave > 0.) {
    float e = clamp(leave * 1.5 - .5 * (h * .6 + (1. - g.x) * .4), 0., 1.); e = e * e * (3. - 2. * e);
    vec2 at = gl_Position.xy / gl_Position.w, there = away.xy + (g - .5) * vec2(1., -1.) * away.zw, d = there - at;
    at = mix(at, there, e) + vec2(-d.y, d.x) * 4. * e * (1. - e) * (h - .5) * .35;
    gl_Position = vec4(at * gl_Position.w, gl_Position.zw); gl_PointSize = max(1., gl_PointSize * (1. - e * .72));
    if (leave >= 1.) gl_Position = vec4(2., 2., 2., 1.);
  }
}`;
const wallFS = `#version 300 es
precision highp float; in vec3 col; in float lum; out vec4 o; uniform highp int style;
void main(){
  vec2 p = abs(gl_PointCoord - .5);
  if (style > 0) {
    float d = style == 2 ? max(p.x, p.y) : length(p), w = fwidth(gl_PointCoord.x), a = smoothstep(.5, .5 - w * 1.2, d);
    if (style == 3) a *= smoothstep(.24 - w * .6, .24 + w * .6, d);
    o = vec4(col * a, a); return;
  }
  float dotg = step(length(p), .3), plus = step(min(p.x, p.y), .13), block = step(max(p.x, p.y), .43);
  float a = lum < .16 ? dotg : lum < .5 ? plus : block;
  if (a < .5) discard;
  o = vec4(col, 1.);
}`;

const lineVS = `#version 300 es
layout(location=0) in vec3 part;
uniform mat4 mvp; uniform vec4 box; uniform vec2 px; uniform float rows, land, sung, lift, kinetic; out vec2 uv; out float seen;
${NOISE}
void main(){
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1), mid = vec2((part.x + part.y) * .5 / px.x, (part.z + .5) / rows), id = vec2(part.x * .37 + 1., part.z + 3.);
  uv = vec2(mix(part.x, part.y, q.x) / px.x, (part.z + q.y) / rows);
  vec3 p = vec3(box.x + uv.x * box.z, box.y - uv.y * box.w, 0.);
  float h1 = hash(id), h2 = hash(id + 7.1), h3 = hash(id + 13.7);
  if (kinetic > .5) {
    // Cinematic word-by-word 3D Z-depth glide entrance (smooth cubic ease-out, zero scramble)
    float stagger = mid.x * .28 + (part.z / max(rows, 1.)) * .30;
    float e = clamp((land - stagger * .42) / (1. - stagger * .42), 0., 1.);
    float inv = 1. - e;
    float glide = inv * inv * inv;
    vec2 c = vec2(box.x + mid.x * box.z, box.y - mid.y * box.w);
    p.xy = c + (p.xy - c) * (1. - glide * .18);
    p.y -= glide * .32;
    p.z -= glide * (1.65 + h1 * .25);
    // Smooth luminous forward float as each word is sung
    float ahead = (sung - (part.z + mid.x) / rows) * rows;
    float wave = exp(-pow(ahead * 5.2, 2.));
    p.xy = c + (p.xy - c) * (1. + wave * lift * .32);
    p.z += wave * lift * 1.65;
    seen = smoothstep(0., .42, e);
  } else {
    float e = clamp(land * 1.7 - .7 * (mid.x * .7 + h1 * .3), 0., 1.), b = e - 1., u = -(2.4 * b + 1.4) * b * b;
    if (u != 0.) {
      vec2 c = vec2(box.x + mid.x * box.z, box.y - mid.y * box.w), d = (p.xy - c) * (1. + u * 1.2);
      float a = u * (h1 - .5) * 4.;
      p = vec3(c + vec2(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a)) + u * vec2((h2 - .3) * 2.8, (h3 - .8) * 2.), u * (.8 + h2 * 2.2));
    }
    float ahead = (sung - (part.z + mid.x) / rows) * rows;
    p.z += lift * exp(-pow(ahead * 7., 2.));
    seen = smoothstep(0., .35, e);
  }
  gl_Position = mvp * vec4(p, 1.);
}`;
const lineFS = `#version 300 es
precision highp float; in vec2 uv; in float seen; out vec4 o;
uniform sampler2D tex, spec; uniform float wave, square, kinetic; uniform vec2 px; uniform float rows, sung, act, alpha, time; uniform vec3 tint;
${NOISE}
void main(){
  vec2 p = uv * px, cell = floor(p / ${CELL}.), mid = (cell + .5) * ${CELL}.;
  float inset = ${PAD}. / px.x;
  float at = (floor(uv.y * rows) + clamp((uv.x - inset) / (1. - 2. * inset), 0., 1.)) / rows;
  float ahead = (sung - at) * rows;
  float solid = act * smoothstep(0., .12, ahead + hash(cell) * .04);
  float edge = act * exp(-pow(ahead * 7.5, 2.)) * step(.001, sung) * step(sung, 1.11);
  float s = textureLod(tex, mid / px, 1.).a;
  float fw = fwidth(p.x) / ${CELL}.;
  float loud = wave * texture(spec, vec2(.02 + mid.x / px.x * .75, .5)).r;
  float r = .52 * sqrt(s) * (1. + edge * .4) * mix(1., .62 + loud * .6, wave);
  vec2 q = abs(p - mid) / ${CELL}.;
  float dots = smoothstep(r + fw * .6, r - fw * .6, mix(length(q), max(q.x, q.y) * 1.12, square)) * step(.12, s);
  dots = mix(dots, s * .75, smoothstep(.45, .9, fw));
  float crisp = texture(tex, uv).a;
  if (kinetic > .5) {
    // Active kinetic line is razor-sharp bold solid typography; waiting line stays soft cinematic dots
    float boldMask = smoothstep(.18, .72, act);
    float a = mix(dots, crisp, max(solid, boldMask));
    vec3 waitCol = mix(tint, vec3(.86, .88, .92), .48);
    vec3 activePre = mix(tint, vec3(.98, .97, .96), .64);
    vec3 sungCol = vec3(1., .992, .975);
    vec3 baseCol = mix(waitCol, activePre, boldMask);
    vec3 c = mix(baseCol, sungCol, solid) + tint * (edge * 1.35 + loud * .65);
    float lumBoost = mix(.72 + boldMask * .34, 1.18, solid);
    o = vec4(c, 1.) * a * alpha * seen * lumBoost;
  } else {
    float a = mix(dots, crisp, solid);
    vec3 c = mix(mix(tint, vec3(.8, .84, .84), .45), vec3(1., .985, .96), solid) + tint * (edge * 1.2 + loud * .8);
    o = vec4(c, 1.) * a * alpha * seen * mix(.62 + act * .3, 1., solid);
  }
}`;
const looseVS = `#version 300 es
uniform mat4 mvp; uniform vec4 box; uniform sampler2D tex; uniform vec2 px; uniform float gone, unit, alpha, burstPower; uniform vec3 tint; out vec4 col;
${NOISE}
void main(){
  int cols = int(px.x) / ${CELL}; vec2 cell = vec2(gl_VertexID % cols, gl_VertexID / cols), mid = (cell + .5) * ${CELL}. / px;
  float s = textureLod(tex, mid, 1.).a; col = vec4(0.);
  if (s < .12) { gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 1.; return; }
  float h = hash(cell), h2 = hash(cell + 31.7), h3 = hash(cell + 77.3), e = clamp(gone * 1.55 - .55 * (mid.x * .6 + h * .4), 0., 1.), k = e * e;
  vec3 vel = vec3((h2 - .46) * 1.35, (h3 - .28) * 1.15, h * 1.55) * burstPower;
  vec3 p = vec3(box.x + mid.x * box.z, box.y - mid.y * box.w, 0.) + vel * k + vec3(sin(e * 4. + h * 6.28), cos(e * 3.5 + h2 * 6.28), 0.) * .12 * e * burstPower;
  gl_Position = mvp * vec4(p, 1.);
  gl_PointSize = max(1., unit * ${CELL / UNIT} * (.6 + .6 * s) * (1. - k * .48) / gl_Position.w);
  col = vec4(mix(vec3(1., .985, .96), tint, smoothstep(0., .45, e)) * alpha * pow(1. - e, 1.4) * smoothstep(0., .08, gone) * .88, 1.);
}`;

const dustVS = `#version 300 es
uniform mat4 mvp; uniform float time, unit, bass, kinetic; uniform vec3 tint; out vec4 col; out float kind;
${NOISE}
void main(){
  float i = float(gl_VertexID); vec3 h = vec3(hash(vec2(i, 1.)), hash(vec2(i, 2.)), hash(vec2(i, 3.)));
  vec3 p;
  if (kinetic > .5) {
    // Calm, continuous, silky 3D particle & bokeh drift — clearly visible against pure AMOLED black
    float speed = .16 + h.z * .26;
    float z = mod(h.z * 14. + time * speed, 14.) - 8.5;
    float swayX = sin(time * (.24 + h.y * .16) + i * 1.7) * .32;
    float swayY = cos(time * (.19 + h.x * .15) + i * 2.1) * .28;
    p = vec3((h.x - .5) * 10.5 + swayX, (h.y - .5) * 13.5 + swayY, z);
  } else {
    p = vec3((h.x - .5) * 17. + sin(time * .2 + i) * .3, mod(h.y * 9. + time * (.04 + h.z * .09), 9.) - 4.5, h.z * 12. - 6.);
  }
  vec4 q = mvp * vec4(p, 1.); gl_Position = q;
  // kind: 0 = crisp glowing mote, 1 = 4-point cinema sparkle, 2 = soft out-of-focus bokeh orb
  kind = kinetic > .5 ? (h.x > .83 ? 1. : h.x < .13 ? 2. : 0.) : 0.;
  float baseSize = kinetic > .5
    ? (kind > 1.5 ? .115 : kind > .5 ? .078 : .032)
    : .02;
  gl_PointSize = clamp(unit * baseSize / max(q.w, .22), 1.5, kinetic > .5 ? (kind > 1.5 ? 36. : kind > .5 ? 22. : 9.) : 9.);
  float twinkle = .55 + .45 * sin(time * (.8 + h.x * 1.7) + i * 2.4);
  float ends = kinetic > .5 ? smoothstep(-8.5, -5.2, p.z) * smoothstep(5.2, 1.8, p.z) : smoothstep(4.5, 3., abs(p.y));
  vec3 c = kinetic > .5
    ? mix(tint, mix(vec3(1., .98, .96), vec3(.78, .9, 1.), h.y), step(.52, h.y) * .72)
    : mix(tint, vec3(.7, .85, .88), h.y);
  float bright = kinetic > .5
    ? (kind > 1.5 ? (.15 + bass * .08) : kind > .5 ? (.72 + bass * .25) : (.44 + bass * .22))
    : (.14 + bass * .4);
  col = vec4(c * twinkle * ends * bright, 1.);
}`;
const sparkFS = `#version 300 es
precision mediump float; in vec4 col; in float kind; out vec4 o;
void main(){
  vec2 p = gl_PointCoord - .5;
  float d = length(p);
  if (kind > 1.5) {
    // Soft feathered out-of-focus bokeh disc
    float disc = smoothstep(.5, .14, d) * (.55 + .45 * smoothstep(.42, .22, d));
    o = vec4(col.rgb * disc, 0.);
  } else if (kind > .5) {
    // Crisp 4-point cinema star flare
    vec2 a = abs(p);
    float cross4 = exp(-a.x * 16.) * exp(-a.y * 3.2) + exp(-a.y * 16.) * exp(-a.x * 3.2);
    float core = exp(-d * 8.5);
    float s = clamp(cross4 * .85 + core * 1.1, 0., 1.) * smoothstep(.5, .42, max(a.x, a.y));
    o = vec4(col.rgb * s, 0.);
  } else {
    o = vec4(col.rgb * smoothstep(.5, .12, d), 0.);
  }
}`;
const dotFS = `#version 300 es
precision mediump float; in vec4 col; out vec4 o;
void main(){ o = vec4(col.rgb * smoothstep(.5, .3, length(gl_PointCoord - .5)), 0.); }`;

const fullVS = `#version 300 es
out vec2 uv; void main(){ uv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(uv * 2. - 1., 0., 1.); }`;
// Calm, slow-breathing central cinema aura behind lyrics (fades to exact 0.0 well before edges for pure AMOLED bezels)
const auraFS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform float time, aspect, bass; uniform vec2 gyro; uniform vec3 tint;
void main(){
  vec2 p = (uv - .5) * vec2(aspect, 1.) - gyro * .08;
  vec2 d1 = p - vec2(sin(time * .24) * .08, cos(time * .19) * .07);
  vec2 d2 = p + vec2(cos(time * .18) * .10, sin(time * .22) * .08);
  float g1 = exp(-dot(d1, d1) * 7.5);
  float g2 = exp(-dot(d2, d2) * 11.0);
  float edgeMask = smoothstep(.62, .12, length(p));
  vec3 c = tint * (g1 * (.11 + bass * .055) + g2 * .05) * edgeMask;
  o = vec4(c, 0.);
}`;
const blurFS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; uniform vec2 texel; uniform float cut;
void main(){
  vec3 c = texture(src, uv).rgb * 4.;
  for (int i = 0; i < 4; i++) { vec2 d = vec2(i & 1, i >> 1) * 2. - 1.; c += texture(src, uv + d * texel).rgb * 2. + texture(src, uv + vec2(d.x + d.y, d.x - d.y) * texel).rgb; }
  c /= 16.; o = vec4(c * smoothstep(cut, cut + .35, max(c.r, max(c.g, c.b)) + step(cut, 0.)), 1.);
}`;
const finalFS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src, glow; uniform float time, split, amoled, glowAmt;
${NOISE}
void main(){
  vec2 c = uv - .5, d = c * dot(c, c) * split;
  vec3 s = vec3(texture(src, uv + d).r, texture(src, uv).g, texture(src, uv - d).b);
  s += texture(glow, uv).rgb * glowAmt;
  s *= 1. - dot(c, c) * .48;
  if (amoled > .5) {
    s = max(vec3(0.), s - .011) / .989;
    float peak = max(s.r, max(s.g, s.b));
    float grain = (hash(uv * 911. + fract(time)) - .5) * .009 * smoothstep(.02, .08, peak);
    o = vec4(max(vec3(0.), s + grain), 1.);
  } else {
    o = vec4(s + (hash(uv * 911. + fract(time)) - .5) * .014, 1.);
  }
}`;

function program(vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
  }
  gl.linkProgram(p); return { p, u: {} };
}
const parallel = gl.getExtension('KHR_parallel_shader_compile');
let built = false, warmFrames = 0, fence, warmed;
export const warm = new Promise(r => { warmed = r; setTimeout(r, 5000); });
function build() {
  const all = [wall, line, loose, dust, aura, blur, final];
  if (parallel && !all.every(({ p }) => gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR))) return false;
  for (const { p, u } of all) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || gl.getAttachedShaders(p).map(s => gl.getShaderInfoLog(s)).join('\n'));
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
  }
  return built = true;
}
const wall = program(wallVS, wallFS), line = program(lineVS, lineFS), loose = program(looseVS, dotFS), dust = program(dustVS, sparkFS);
const aura = program(fullVS, auraFS), blur = program(fullVS, blurFS), final = program(fullVS, finalFS);
const plain = gl.createVertexArray(), wallShape = gl.createVertexArray(), wallFrom = gl.createBuffer();
function shape(vao, buffer, size, per) { gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, size, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(0, per); gl.bindVertexArray(plain); }
gl.bindBuffer(gl.ARRAY_BUFFER, wallFrom); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(COVER * COVER), gl.DYNAMIC_DRAW); shape(wallShape, wallFrom, 1, 0);
const wallPart = gl.createBuffer(); gl.bindVertexArray(wallShape); gl.bindBuffer(gl.ARRAY_BUFFER, wallPart); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(COVER * COVER * 4), gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
let body = null, bodyFor = '', pitch = 1 / COVER, hopping = 1, speed = 0; const spin = [0, 0];
function dress(dt, still) {
  if (body === null) { body = look.shape; hopping = 1; }
  if (body !== look.shape && hopping >= 1) hopping = still ? .5 : 0;
  const before = hopping; hopping = Math.min(1, hopping + dt / 1.3); if (before <= .5 && hopping > .5) body = look.shape;
  if (body + grid !== bodyFor) { bodyFor = body + grid; pitch = 1 / grid; if (body) { const l = lay(body, grid * grid); pitch = l.pitch; gl.bindBuffer(gl.ARRAY_BUFFER, wallPart); gl.bufferSubData(gl.ARRAY_BUFFER, 0, l.dots); } }
  const song = now.dur ? Math.min(1, clock() / now.dur) : 0, pack = f => Math.sqrt(EMPTY ** 2 + (FULL ** 2 - EMPTY ** 2) * f);
  speed += ((now.playing && !still ? 1 : 0) - speed) * ease(dt, now.playing ? 1.6 : 1.1);
  if (body === 'cassette') { spin[0] += dt * speed * .14 / pack(1 - song); spin[1] += dt * speed * .14 / pack(song); } else spin[0] += dt * speed * (body === 'cd' ? 1.1 : .8);
  gl.uniform1i(wall.u.shape, SHAPES.indexOf(body)); gl.uniform2f(wall.u.spin, spin[0] % 6.283185, spin[1] % 6.283185); gl.uniform1f(wall.u.song, song); gl.uniform1f(wall.u.pitch, pitch); gl.uniform1f(wall.u.beat, bass); gl.uniform1f(wall.u.burst, still ? 0 : Math.sin(Math.min(1, hopping) * Math.PI));
}
gl.bindVertexArray(plain);
gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

function texture(filter = gl.LINEAR) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}
const bind = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };

/* ---------- glow buffers ---------- */

const float16 = gl.getExtension('EXT_color_buffer_float');
let frames = [];
function buffers(W, H) {
  for (const f of frames) { gl.deleteTexture(f.tex); gl.deleteFramebuffer(f.fb); }
  frames = Array.from({ length: 6 }, (_, i) => {
    const w = Math.max(1, W >> i), h = Math.max(1, H >> i), tex = texture(), fb = gl.createFramebuffer();
    gl.texImage2D(gl.TEXTURE_2D, 0, float16 ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, float16 ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h };
  });
}
function finish(time, W, H, split, forceAmoled, glowAmt = .85) {
  gl.disable(gl.BLEND); gl.useProgram(blur.p); gl.uniform1i(blur.u.src, 0);
  const pass = (from, to, cut) => { gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb); gl.viewport(0, 0, to.w, to.h); bind(0, from.tex); gl.uniform2f(blur.u.texel, 1 / from.w, 1 / from.h); gl.uniform1f(blur.u.cut, cut); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  for (let i = 1; i < frames.length; i++) pass(frames[i - 1], frames[i], i === 1 ? .28 : 0);
  gl.enable(gl.BLEND); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE); gl.blendColor(0, 0, 0, .55);
  for (let i = frames.length - 1; i > 1; i--) pass(frames[i], frames[i - 1], 0);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.BLEND);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.useProgram(final.p);
  bind(0, frames[0].tex); bind(1, frames[1].tex); gl.uniform1i(final.u.src, 0); gl.uniform1i(final.u.glow, 1);
  gl.uniform1f(final.u.time, time); gl.uniform1f(final.u.split, split); gl.uniform1f(final.u.amoled, (amoledBlack || forceAmoled) ? 1 : 0);
  gl.uniform1f(final.u.glowAmt, glowAmt);
  gl.drawArrays(gl.TRIANGLES, 0, 3); gl.enable(gl.BLEND);
}

/* ---------- cover ---------- */

let art = [texture(), texture()], artMix = 1, shown = new Uint8ClampedArray(COVER * COVER * 4), grid = COVER;
for (const t of art) { bind(0, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255])); }
const spec = texture(), level = new Float32Array(48), specBytes = new Uint8Array(48 * 4);
on('cover', () => {
  art.reverse(); bind(0, art[1]);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cover);
  artMix = 0; grid = GRID[look.dots];
  const next = cover.getContext('2d').getImageData(0, 0, COVER, COVER).data;
  const light = d => Array.from({ length: grid * grid }, (_, i) => { const x = (i % grid + .5) / grid * COVER | 0, y = ((i / grid | 0) + .5) / grid * COVER | 0, o = (y * COVER + x) * 4; return d[o] * .3 + d[o + 1] * .59 + d[o + 2] * .11; });
  gl.bindBuffer(gl.ARRAY_BUFFER, wallFrom); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pair(light(shown), light(next)));
  shown = next;
});

/* ---------- lyric lines ---------- */

let rows = [];
const pen = document.createElement('canvas').getContext('2d');
const monoFace = `600 ${FONT}px "Cascadia Mono", "Cascadia Code", Consolas, "Nirmala UI", "Malgun Gothic", "Yu Gothic UI", "Microsoft YaHei UI", monospace`;
// Thick, poster-grade cinema display typography for Kinetic mode (renders bold on Android Roboto/system-ui)
const kineticFace = `900 94px "Roboto", "Inter", "Noto Sans", system-ui, -apple-system, sans-serif`;
const activeFace = () => kineticLayout ? kineticFace : monoFace;

function wrap(text, width = activeWrap()) {
  pen.font = activeFace();
  const out = ['']; const words = /\s/.test(text) ? text.split(/(?<=\s)/) : [text];
  for (const w of words) {
    if (pen.measureText(out.at(-1) + w.trimEnd()).width <= width) { out[out.length - 1] += w; continue; }
    if (out.at(-1)) out.push('');
    for (const ch of new Intl.Segmenter().segment(w)) {
      if (pen.measureText(out.at(-1) + ch.segment).width > width) out.push('');
      out[out.length - 1] += ch.segment;
    }
  }
  return out.map(s => s.trim()).filter(Boolean);
}

let card = [], cardOn = 0;
let ghosts = [];
function drop(r) { if (r.tex) { gl.deleteTexture(r.tex); gl.deleteVertexArray(r.vao); gl.deleteBuffer(r.buf); r.tex = null; } }
function burst(r) {
  if (!r.tex) return;
  if (look.calm || !r.at || !(r.alpha > .1)) return drop(r);
  ghosts.push({ ...r, gone: 0, act: r.act ?? 1 - r.wave }); r.tex = null; r.alpha = r.land = 0;
}
function makeCard() {
  card.forEach(burst);
  card = []; if (!now.title) return;
  const W = activeWrap(), { title, artist } = cleanTrack(now.title, now.artist);
  const words = title.split(/\s+/), fits = z => { const w = W / z; pen.font = activeFace(); return words.every(x => pen.measureText(x).width <= w) && wrap(title, w).length <= 3; };
  const sizes = portraitLayout ? [1.55, 1.3, 1.08, .88, .72] : [2.1, 1.7, 1.35, 1.05, .8];
  const size = sizes.find(fits) ?? .66, big = wrap(title, W / size), small = wrap(artist || ' ', W / .62).slice(0, 2);
  const h = big.length * ROW / UNIT, h2 = small.length * ROW / UNIT, top = (h * size + .15 + h2 * .62) / 2;
  card = [{ wrapped: big, land: -.45, h, size, y: top - h * size / 2, wave: 1 }];
  if (small.length) card.push({ wrapped: small, land: -.45, h: h2, size: .62, y: top - h * size - .15 - h2 * .31, wave: 0 });
}
on('track', makeCard);
const cardWanted = lt => card.length && mode !== 'cover' && (!rows.length || (lyrics.synced && rows[0].t > 3 && lt < rows[0].t - 1.1));
export const titleOnStage = () => cardOn > .5;

function layout() {
  rows.forEach(burst);
  let y = 0; const trail = [[0, 0, 0, 0]], W = activeWrap();
  const lines = lyrics.lines.flatMap((l, i, all) => { const next = all[i + 1]?.t; return lyrics.synced && next - l.end > 5 ? [l, { t: l.end + .3, end: next, text: '● ● ●', rest: true }] : [l]; });
  rows = lines.map(l => {
    const wrapped = wrap(l.text, W), h = (wrapped.length * ROW) / UNIT, r = { ...l, wrapped, y, h, act: 0, land: 0, alpha: 0, seenY: -y - 4, spot: heading(trail) };
    // Extra vertical breathing room in kinetic mode so scaled-up bold lines never overlap upcoming lines
    y += h + (kineticLayout ? .95 : portraitLayout ? .46 : .52);
    return r;
  });
  scroll = 0; browse = 0; browseUntil = 0;
}
on('lyrics', layout);

function ink(r) {
  const font = activeFace();
  pen.font = font;
  const lineWidths = r.wrapped.map(s => pen.measureText(s).width);
  const w = Math.ceil((Math.max(...lineWidths) + PAD * 2) / CELL) * CELL;
  pen.canvas.width = w; pen.canvas.height = r.wrapped.length * ROW;
  pen.font = font; pen.fillStyle = '#fff'; pen.textBaseline = 'middle';
  const centered = centerText();
  const offsets = r.wrapped.map((s, i) => centered ? (w - lineWidths[i]) / 2 : PAD);
  if (kineticLayout) {
    // Subtle extra stroke thickens bold strokes so Kinetic text looks unmistakably heavy & cinematic
    pen.strokeStyle = '#fff';
    pen.lineWidth = 3.2;
    pen.lineJoin = 'round';
    r.wrapped.forEach((s, i) => {
      pen.strokeText(s, offsets[i], (i + .52) * ROW);
      pen.fillText(s, offsets[i], (i + .52) * ROW);
    });
  } else {
    r.wrapped.forEach((s, i) => pen.fillText(s, offsets[i], (i + .52) * ROW));
  }
  r.tex = texture(gl.LINEAR_MIPMAP_LINEAR); r.w = w;
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pen.canvas);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  const parts = r.wrapped.flatMap((s, row) => {
    // Word-by-word motion in Kinetic preserves natural kerning and glides like real cinema titles
    const bits = /[\u0590-\u08ff]/.test(s)
      ? [s]
      : (kineticLayout && /\s/.test(s)) || /[\u0900-\u109f\u1780-\u17ff]/.test(s)
      ? s.split(/(?<=\s)/)
      : Array.from(new Intl.Segmenter().segment(s), x => x.segment);
    let said = '', x = 0;
    const ox = offsets[row];
    return bits.flatMap((b, i) => { const from = x; said += b; x = i === bits.length - 1 ? w : ox + pen.measureText(said).width; return [from, x, row]; });
  });
  r.count = parts.length / 3; r.vao = gl.createVertexArray(); r.buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, r.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(parts), gl.STATIC_DRAW); shape(r.vao, r.buf, 3, 1);
}

/* ---------- matrices (column-major) ---------- */

const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const place = (x, y, z, ry = 0, s = 1) => { const c = Math.cos(ry), n = Math.sin(ry); return [c * s, 0, -n * s, 0, 0, s, 0, 0, n * s, 0, c * s, 0, x, y, z, 1]; };
/** Full 3D Euler transform: X-pitch (forward/back lean) + Y-yaw (left/right 3D perspective turn) + scale. */
function place3D(x, y, z, rx = 0, ry = 0, s = 1) {
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry);
  return [
    cy * s,       0,       -sy * s,      0,
    sy * sx * s,  cx * s,   cy * sx * s, 0,
    sy * cx * s, -sx * s,   cy * cx * s, 0,
    x,            y,        z,           1,
  ];
}
function swing([turn, tilt, roll, dist, lift], amount, [x, y, z]) {
  const a = tilt * amount, b = roll * amount, c = Math.cos(a), s = Math.sin(a), C = Math.cos(b), S = Math.sin(b);
  const lean = mul([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1], [C, S, 0, 0, -S, C, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return mul(mul(place(x, y + lift * .15 * amount, z, turn * amount, 1 + (1 / (1 + (dist - 1) * .3) - 1) * amount), lean), place(-x, -y, -z));
}
const norm = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function view(eye, at, roll) {
  const z = norm(eye.map((v, i) => v - at[i])), x = norm(cross([Math.sin(roll), Math.cos(roll), 0], z)), y = cross(z, x);
  const d = v => -(v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2]);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, d(x), d(y), d(z), 1];
}
const TAN = Math.tan(.33);
const lens = aspect => [1 / (TAN * aspect), 0, 0, 0, 0, 1 / TAN, 0, 0, 0, 0, -1.002, -1, 0, 0, -.2002, 0];

/* ---------- camera & smooth 3D kinetic lyric choreography ---------- */

export const VIEWS = ['home', 'both', 'lyrics', 'kinetic', 'cover'];
let mode = 'both';
export const setView = v => { mode = v; };
export const shownView = () => mode === 'home' ? mode : mode === 'kinetic' ? 'kinetic' : (rows.length || card.length ? mode : 'cover');

// 7 bold-yet-calm 3D perspective poses applied ONLY to the lyrics plane (never to background particles):
// [rxStart, ryStart, rxEnd, ryEnd, zStart, zEnd] — unmistakable 3D depth foreshortening + smooth Z-zoom push
const KINETIC_POSES = [
  [-0.24,  0.34, -0.05,  0.08, -0.70,  0.58], // Deep 3D right angle -> glide forward
  [ 0.20, -0.34,  0.04, -0.08, -0.65,  0.60], // Deep 3D left angle -> zoom in
  [-0.30, -0.14, -0.06,  0.10, -0.75,  0.58], // Heroic low-angle 3D rise -> zoom forward
  [ 0.26,  0.16,  0.06, -0.12, -0.58,  0.55], // High-angle 3D lean -> settle & zoom
  [-0.14, -0.36,  0.10,  0.16, -0.68,  0.60], // Cinematic 3D perspective sweep left -> right
  [ 0.14,  0.36, -0.10, -0.16, -0.68,  0.60], // Cinematic 3D perspective sweep right -> left
  [-0.20,  0.00,  0.06,  0.00, -0.82,  0.68], // Pure centered 3D forward dolly zoom
];
let kinActive = -99, kinPoseIdx = 0, kinAge = 0;
const kinCur = { rx: 0, ry: 0, z: 0 };

const cam = { eye: [0, 0, 16], at: [0, 0, 0], roll: 0 }, mouse = { x: 0, y: 0, px: -1, py: -1 };
let scroll = 0, browse = 0, browseUntil = 0, bass = 0, gain = .5, group = place(0, 0, 0), vp = null;
let narrow = 0, portrait = 0, veil = 0, spread = 0, filmed = 0;
const SPOT = [.75, .5, .15];
export const opts = { veil: false, hold: false, zen: false, desk: false, film: false, sunk: 0, leaving: false, leave: 0, away: [1, -1, .1, .1] };
const drift = drifter(), direct = director();
let pen01 = 0;
export let coverBox = null;

function shot(aspect, t) {
  const fit = (w, h) => Math.max(w / (2 * TAN * aspect), h / (2 * TAN));
  const v = shownView();
  if (v === 'kinetic') {
    // Closer, fuller portrait cinema framing so bold lyrics command ~82% of the phone width
    return portrait
      ? { at: [0, .06, .2], d: fit(3.25, 6.8) }
      : { at: [0, .05, .3], d: fit(5.6, 4.8) };
  }
  if (portrait) {
    if (v === 'home') return { at: [0, 1.35 - opts.sunk * 1.4, 0], d: fit(5.2, 8.6) };
    if (v === 'cover') return { at: [0, .1, 0], d: fit(5.9, 6.8) };
    if (v === 'lyrics') return { at: [0, .08, .4], d: fit(4.1, 7.6) };
    if (opts.zen) return { at: [0, .26, .15], d: fit(4.15, 8.7) };
    return { at: [0, .18, .15], d: fit(4.45, 9.2) };
  }
  if (v === 'home') return narrow ? { at: [-3, .5, 0], d: fit(5.6, 5) } : { at: [-3 - 2.35 * aspect, -1.45 - opts.sunk * 2.2, 0], d: fit(0, 10.4), swing: .16 };
  if (narrow) {
    if (v === 'cover') return { at: [-3, .3, 0], d: fit(6.2, 7.6) };
    return { at: [-.4, -.1, .5], d: fit(5.7, 6) };
  }
  if (opts.desk) return { at: [v === 'cover' ? -3 : .15, -.62, .2], d: fit(v === 'cover' ? 7 : 13.4, 7.6) };
  if (v === 'cover') return { at: [-3, -.1, .2], d: fit(7, 6.6) };
  if (v === 'lyrics') return { at: [3, .1, .5], d: fit(7.4, 5.2), swing: -.16 };
  if (opts.zen) return { at: [.15, .15, .2], d: fit(12.3, 6) };
  return { at: [.35, -.3, .2], d: fit(13, 7) };
}

/* ---------- frame ---------- */

const ease = (dt, speed) => 1 - Math.exp(-dt * speed);
let last = performance.now();
export function draw(t = performance.now()) {
  const dt = Math.min(.05, (t - last) / 1000), time = t / 1000, still = look.calm ? 1 : 0; last = t;
  const dpr = Math.min(devicePixelRatio, look.less ? 1 : 2), W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr);
  if (!W || !H || (!built && !build())) return;
  if (warmed) {
    if (++warmFrames === 4) fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence && gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED) { warmed(); warmed = null; }
  }
  if (canvas.width !== W || canvas.height !== H || !frames.length) { canvas.width = W; canvas.height = H; buffers(W, H); }
  const aspect = W / H;
  narrow = aspect < 1.15 ? 1 : 0;
  portrait = aspect < 0.85 ? 1 : 0;
  const isKinetic = shownView() === 'kinetic';
  if (Boolean(portrait) !== portraitLayout || isKinetic !== kineticLayout) {
    portraitLayout = Boolean(portrait);
    kineticLayout = isKinetic;
    makeCard();
    layout();
  }

  // Smooth native phone gyroscope vector
  const gScale = still ? 0 : gyroStrength();
  const gf = ease(dt, 9);
  gyro.x += (gyroTarget.x * gScale - gyro.x) * gf;
  gyro.y += (gyroTarget.y * gScale - gyro.y) * gf;
  gyro.z += (gyroTarget.z * gScale - gyro.z) * gf;

  gain = Math.max(.35, gain * (1 - dt * .12), ...fft);
  for (let i = 0; i < 48; i++) { const v = fft[i] / gain; level[i] += (v - level[i]) * ease(dt, v > level[i] ? 24 : 6); specBytes[i * 4] = level[i] * 255; }
  const rawBass = (level[1] + level[2] + level[3] + level[4]) / 4;
  bass += (rawBass - bass) * ease(dt, 9);
  bind(2, spec); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 48, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, specBytes);

  const lt = lyricTime(), synced = lyrics.synced, n = rows.length;
  const active = synced ? activeLine(rows, lt) : -1, cur = rows[active];
  const total = n ? rows[n - 1].y + rows[n - 1].h : 0;
  let goal = cur ? cur.y + cur.h / 2 : 0;
  if (!synced && n) goal = total * (now.dur ? lt / now.dur : 0);
  if (t > browseUntil) browse *= 1 - ease(dt, 5);
  goal = Math.min(total, Math.max(0, goal + browse));
  const rise = (goal - scroll) * ease(dt, isKinetic ? 7.5 : 6); scroll += rise;

  // Smooth 3D lyric pose transitions (calm, flowing cinema energy — zero 2D roll)
  if (isKinetic) {
    kinAge += dt;
    if (active !== kinActive && active >= 0) {
      kinActive = active;
      kinAge = 0;
      kinPoseIdx = (kinPoseIdx + 1 + (active % 2)) % KINETIC_POSES.length;
    } else if (!synced && kinAge > 5.0) {
      kinAge = 0;
      kinPoseIdx = (kinPoseIdx + 1) % KINETIC_POSES.length;
    }
    const kp = KINETIC_POSES[kinPoseIdx];
    const lineDur = cur && synced ? Math.max(1.8, Math.min(6.0, cur.end - cur.t)) : 4.5;
    const p = Math.min(1, kinAge / lineDur);
    const sm = 1 - (1 - p) * (1 - p);
    const liveK = still ? 0 : 1;
    const targetRx = (kp[0] + (kp[2] - kp[0]) * sm) * liveK;
    const targetRy = (kp[1] + (kp[3] - kp[1]) * sm) * liveK;
    const targetZ = (kp[4] + (kp[5] - kp[4]) * sm) * liveK;
    const kf = still ? 1 : ease(dt, 3.0);
    kinCur.rx += (targetRx - kinCur.rx) * kf;
    kinCur.ry += (targetRy - kinCur.ry) * kf;
    kinCur.z += (targetZ - kinCur.z) * kf;
  }

  /* camera */
  const s = shot(aspect, time), live = still || opts.hold ? 0 : 1, [turn, tilt, reach, roll] = drift(dt);
  const seen = shownView();
  const free = live * (n && cardOn < .5
    ? (seen === 'lyrics' ? (portrait ? .55 : !narrow ? 1 : .42) : (seen === 'home' || seen === 'cover' || seen === 'kinetic' ? 0 : (portrait ? .28 : .42)))
    : 0);
  const m = direct(dt, active);
  spread += (free - spread) * ease(dt, 1.5);
  if (cur && free) {
    if (portrait) {
      s.at[1] += m[4] * .32 * free;
      s.at[2] += cur.spot[1] * .26 * free;
      s.d *= 1 + (m[3] - 1) * .32 * free;
    } else {
      const wide = (cur.w || WRAP) / UNIT, rowsIn = cur.wrapped.length, along = Math.min(.999, Math.max(0, (lt - cur.t) / Math.max(.5, Math.min(cur.end - cur.t, .7 + cur.text.length * .12)))) * rowsIn % 1;
      pen01 += (along - pen01) * ease(dt, 1.6);
      const near = seen === 'lyrics' ? .66 + .34 * Math.min(1, wide / 5) : 1, room = Math.max(.1, (s.d * m[3] * near * 2 * TAN * aspect - wide * 1.2) / 2);
      s.at[0] += (cur.spot[0] * SPOT[0] + (seen === 'lyrics' ? wide / 2 - 2.55 : 0) + Math.max(-room, Math.min(room, (pen01 - .5) * wide * .7 * m[5]))) * free;
      s.at[1] += m[4] * free; s.at[2] += cur.spot[1] * SPOT[1] * free; s.d *= near;
    }
  }

  let yaw, pitch, targetRoll, d;
  const gView = seen === 'home' ? 0.45 : 1.0;

  if (isKinetic) {
    // Steady, calm camera (background particles NEVER zoom or jolt) with gentle gyro parallax
    s.at[0] -= gyro.x * 0.14;
    s.at[1] -= gyro.y * 0.11;
    yaw = live * (turn * .035) + gyro.x * 0.14 + mouse.x * .03;
    pitch = live * (tilt * .02) + gyro.y * 0.11 - mouse.y * .02;
    targetRoll = 0;
    d = s.d;
  } else {
    s.at[0] -= gyro.x * 0.28 * gView;
    s.at[1] -= gyro.y * 0.22 * gView;
    yaw = (s.swing || 0) + live * (turn * (portrait ? .08 : .13) * (1 - spread * .6) + mouse.x * .04) + m[0] * (portrait ? .36 : 1) * spread + gyro.x * 0.28 * gView;
    pitch = live * (tilt * .06 * (1 - spread * .6) - mouse.y * .03) + m[1] * (portrait ? .52 : 1) * spread + gyro.y * 0.22 * gView;
    targetRoll = live * (roll * .014 + Math.sin(artMix * Math.PI) * turn * .08) + m[2] * (portrait ? .50 : 1) * spread + gyro.z * 0.095 * gView;
    artMix = Math.min(1, artMix + dt / (still ? .25 : 1.9));
    const dive = Math.sin(artMix * Math.PI);
    d = s.d * (1 + live * (.035 + reach * .045 - dive * .18)) * (1 + (m[3] - 1) * (portrait ? .32 : 1) * spread);
  }

  if (isKinetic) artMix = Math.min(1, artMix + dt / (still ? .25 : 1.9));
  opts.leave = Math.min(1, Math.max(0, opts.leave + (opts.leaving ? dt / .5 : -dt / 1.1)));

  const eye = [s.at[0] + Math.sin(yaw) * d, s.at[1] + Math.sin(pitch) * d, s.at[2] + Math.cos(yaw) * d];
  const f = still ? 1 : ease(dt, 4.0);
  for (let i = 0; i < 3; i++) { cam.eye[i] += (eye[i] - cam.eye[i]) * f; cam.at[i] += (s.at[i] - cam.at[i]) * f; }
  cam.roll += (targetRoll - cam.roll) * (still ? 1 : ease(dt, 4.0));
  vp = mul(lens(aspect), view(cam.eye, cam.at, cam.roll));

  gl.bindFramebuffer(gl.FRAMEBUFFER, frames[0].fb); gl.viewport(0, 0, W, H);
  if (amoledBlack || isKinetic) {
    gl.clearColor(0, 0, 0, 1);
  } else {
    gl.clearColor(.0196, .0235, .0275, 1);
  }
  gl.clear(gl.COLOR_BUFFER_BIT);

  /* soft central volumetric cinema aura in kinetic mode (outer screen stays pure AMOLED #000000) */
  if (isKinetic) {
    gl.bindVertexArray(plain);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(aura.p);
    gl.uniform1f(aura.u.time, still ? 0 : time);
    gl.uniform1f(aura.u.aspect, aspect);
    gl.uniform1f(aura.u.bass, bass);
    gl.uniform2f(aura.u.gyro, gyro.x, gyro.y);
    gl.uniform3fv(aura.u.tint, accent);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /* smooth, serene 3D particles & soft depth bokeh */
  const unit = H / (2 * TAN);
  gl.bindVertexArray(plain);
  gl.useProgram(dust.p);
  gl.uniformMatrix4fv(dust.u.mvp, false, vp);
  gl.uniform1f(dust.u.time, still ? 0 : time);
  gl.uniform1f(dust.u.unit, unit);
  gl.uniform1f(dust.u.bass, bass);
  gl.uniform1f(dust.u.kinetic, isKinetic ? 1 : 0);
  gl.uniform3fv(dust.u.tint, accent);
  gl.drawArrays(gl.POINTS, 0, isKinetic ? 740 : 420);

  /* cover (completely omitted in 'kinetic' mode for pure AMOLED black + particles + lyrics) */
  if (isKinetic) {
    coverBox = null;
  } else {
    const behind = portrait ? seen === 'lyrics' : (narrow && seen !== 'cover');
    let spot, coverScale = 1, coverDim;
    if (portrait) {
      if (seen === 'home') {
        spot = place(0, 2.0, -.4, .1, .76);
        coverScale = .76;
        coverDim = (.55 * (1 - opts.sunk * .75) + bass * .22);
      } else if (seen === 'cover') {
        spot = place(0, .1, 0, .09 - gyro.x * .12, .92);
        coverScale = .92;
        coverDim = 1.0;
      } else if (seen === 'lyrics') {
        spot = place(0, .15, -2.6, -gyro.x * .06, 1.15);
        coverScale = 1.15;
        coverDim = .28;
      } else {
        spot = place(0, opts.zen ? 2.28 : 2.20, .05, .08 - gyro.x * .11, opts.zen ? .58 : .54);
        coverScale = opts.zen ? .58 : .54;
        coverDim = .95;
      }
    } else {
      spot = behind ? place(0, .4, -2.5, 0, 1.25) : place(-3, .3, 0, .17);
      coverScale = behind ? 1.25 : 1;
      coverDim = seen === 'home' ? (narrow ? .4 : 1) * (1 - opts.sunk * .75) + bass * .25 : behind ? .3 : seen === 'lyrics' ? .35 : 1;
    }

    veil += ((opts.veil && !behind && !portrait ? 1 : 0) - veil) * ease(dt, 3.2);
    const wm = mul(vp, spot), xs = [], ys = [];
    for (const x of [-2.7, 2.7]) for (const y of [-2.7, 2.7]) { const w = wm[3] * x + wm[7] * y + wm[15]; xs.push(((wm[0] * x + wm[4] * y + wm[12]) / w + 1) / 2 * canvas.clientWidth); ys.push((1 - (wm[1] * x + wm[5] * y + wm[13]) / w) / 2 * canvas.clientHeight); }
    coverBox = behind || seen === 'lyrics' || seen === 'home' || portrait ? null : { l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys), b: Math.max(...ys) };
    gl.useProgram(wall.p); gl.uniform1f(wall.u.veil, veil);
    gl.uniformMatrix4fv(wall.u.mvp, false, wm);
    bind(0, art[0]); bind(1, art[1]);
    gl.uniform1i(wall.u.from, 0); gl.uniform1i(wall.u.to, 1); gl.uniform1i(wall.u.spec, 2);
    gl.uniform1i(wall.u.n, artMix < 1 ? grid : grid = GRID[look.dots]); dress(dt, still); gl.uniform1i(wall.u.style, DOTS.indexOf(look.dots)); gl.uniform3fv(wall.u.tint, accent); gl.uniform1f(wall.u.leave, opts.leave); gl.uniform4fv(wall.u.away, opts.away); gl.uniform1f(wall.u.mixv, artMix); gl.uniform1f(wall.u.time, time); gl.uniform1f(wall.u.calm, still);
    gl.uniform1f(wall.u.dim, coverDim * (now.playing || !now.title ? 1 : .6)); gl.uniform1f(wall.u.unit, H / (2 * TAN) * coverScale);
    gl.bindVertexArray(wallShape); gl.drawArrays(gl.POINTS, 0, grid * grid);
  }

  /* title card & lyrics plane */
  const titled = cardWanted(lt) && seen !== 'home', stay = (1 - opts.leave) ** 3;
  if (!titled && seen !== 'home' && seen !== 'cover') card.forEach(burst);
  cardOn += ((titled ? 1 : 0) - cardOn) * ease(dt, 3.5);
  gl.useProgram(line.p);
  gl.uniform1i(line.u.spec, 2); gl.uniform1f(line.u.wave, 0); gl.uniform1i(line.u.tex, 0);
  gl.uniform3fv(line.u.tint, accent); gl.uniform1f(line.u.time, time);
  gl.uniform1f(line.u.square, look.dots === 'square' ? 1 : 0);
  gl.uniform1f(line.u.lift, 0);
  gl.uniform1f(line.u.kinetic, isKinetic ? 1 : 0);

  // In Kinetic mode: true 3D X-pitch + Y-yaw perspective tilt + smooth Z-zoom on the LYRICS plane ONLY
  group = isKinetic
    ? place3D(
        gyro.x * 0.22,
        .08 + gyro.y * 0.16,
        .30 + kinCur.z + bass * .18,
        kinCur.rx + gyro.y * 0.26,
        kinCur.ry - gyro.x * 0.30,
        1.0
      )
    : portrait
    ? place(
        gyro.x * 0.24,
        (seen === 'lyrics' ? 0.14 : (opts.zen ? -1.18 : -1.24)) + gyro.y * 0.18,
        .48 + Math.min(.18, Math.hypot(gyro.x, gyro.y) * .12),
        -gyro.x * 0.16
      )
    : (narrow ? place(-2.95, .1, .5) : place(.35, .05, .5, -.13));

  filmed += ((opts.film && !still ? 1 : 0) - filmed) * ease(dt, 1.5); if (filmed > .001) {
    group = mul(swing(m, filmed, [2.9, .05, .5]), group); const w = mul(vp, group), x = WRAP / UNIT * 1.12;
    const right = Math.max(...[-.7, .7].map(y => (w[0] * x + w[4] * y + w[8] * .6 + w[12]) / (w[3] * x + w[7] * y + w[11] * .6 + w[15])));
    if (right > .95) group = mul(place(-(right - .95) * s.d * TAN * aspect, 0, 0), group);
  }
  const base = mul(vp, group), hideAll = seen === 'cover' || seen === 'home';
  const write = (r, mvp, sung, act, alpha) => {
    r.box = [0, r.h / 2, r.w / UNIT, r.h]; bind(0, r.tex);
    gl.uniformMatrix4fv(line.u.mvp, false, mvp); gl.uniform4fv(line.u.box, r.box); gl.uniform2f(line.u.px, r.w, r.wrapped.length * ROW); gl.uniform1f(line.u.rows, r.wrapped.length);
    gl.uniform1f(line.u.land, still ? 1 : r.land); gl.uniform1f(line.u.sung, sung); gl.uniform1f(line.u.act, act); gl.uniform1f(line.u.alpha, alpha * stay);
    gl.bindVertexArray(r.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, r.count);
  };
  if (cardOn > .01 && titled) for (const r of card) {
    if (!r.tex) { bind(0, null); ink(r); }
    r.land = Math.min(1, r.land + dt / (isKinetic ? .85 : 1.1)); r.alpha = cardOn; gl.uniform1f(line.u.wave, r.wave * (now.playing ? 1 : .3));
    const cx = centerText() ? -(r.w / UNIT) * r.size * .5 : -PAD / UNIT * r.size;
    r.at = place(cx, r.y, bass * .22 * r.wave, 0, r.size);
    write(r, mul(base, r.at), 1.2, r.wave ? 0 : 1, cardOn * (r.wave ? 1.5 : .75));
  }
  gl.uniform1f(line.u.wave, 0);

  /* lyrics */
  const reading = t < browseUntil || !synced;
  const maxDist = isKinetic ? 4.2 : (portrait && seen !== 'lyrics' ? 2.6 : 5);
  for (let i = 0; i < n; i++) {
    const r = rows[i], off = r.y + r.h / 2 - scroll, dist = Math.abs(off), rank = Math.min(8, Math.abs(i - Math.max(0, active)));
    const done = !still && !reading && i < active;
    const waiting = !still && !reading && i > active + (isKinetic ? 1 : 2);
    if (done && r.act > .25) burst(r);
    r.act += ((i === active ? 1 : 0) - r.act) * ease(dt, isKinetic ? 6.5 : 7);
    const want = -off;
    r.seenY = still || Math.abs(want - r.seenY) > 6 ? want : r.seenY + (want - r.seenY) * ease(dt, (isKinetic ? 9.0 : 11) - rank * .9);
    if (dist > maxDist) { if (dist > 9) drop(r); r.alpha = r.land = 0; continue; }

    let fade;
    if (isKinetic && !reading) {
      fade = i === active ? 1.0 : i === active + 1 ? .28 : 0.0;
    } else {
      const fadeSpan = portrait && seen !== 'lyrics' ? (reading ? 2.4 : 2.0) : (reading ? 4 : 3.7);
      const topClip = portrait && seen !== 'lyrics' && !isKinetic && want > .32 ? Math.max(0, 1 - (want - .32) / .85) : 1;
      const botClip = portrait && seen !== 'lyrics' && !isKinetic && want < -1.05 ? Math.max(0, 1 - (-want - 1.05) / .75) : 1;
      fade = Math.max(0, 1 - dist / fadeSpan) ** (reading ? .7 : .95) * topClip * botClip;
    }
    const past = i < active && !reading ? .65 : 1;
    r.alpha = (r.alpha ?? 0) + ((hideAll || cardOn > .4 || done || waiting ? 0 : Math.max(fade * past, r.act)) - (r.alpha ?? 0)) * ease(dt, isKinetic ? 6.5 : 6);
    if (r.alpha < .01) { if (done || waiting) r.land = 0; continue; }
    if (!r.tex) { bind(0, null); ink(r); }
    r.land = Math.min(1, r.land + dt / (reading ? .3 : isKinetic ? .75 : .95));
    const span = r.rest ? r.end - r.t : Math.min(r.end - r.t, .7 + r.text.length * .12) * .94, sung = Math.min(1, Math.max(0, (lt - r.t) / span));

    // Per-line dynamic cinema scaling in Kinetic mode so every line boldly fills ~82% of phone width
    let scale;
    if (isKinetic) {
      const baseW = Math.max(.9, (r.w || WRAP_KINETIC) / UNIT);
      const targetW = portrait ? 2.18 : 3.6;
      const fitScale = Math.min(1.48, Math.max(.96, targetW / baseW));
      scale = fitScale * (.86 + r.act * (.24 + bass * .05));
    } else {
      scale = 1 + r.act * (portrait ? .08 : .1);
    }
    const depthParallax = r.act * .15;
    const lx = centerText()
      ? -(r.w / UNIT) * scale * .5 + (isKinetic ? 0 : r.spot[0] * .12 * spread) + gyro.x * depthParallax
      : -PAD / UNIT + r.spot[0] * SPOT[0] * spread;
    // Active lyric zooms forward in Z-depth; upcoming line waits smoothly behind in deeper Z-space
    const lz = isKinetic
      ? (r.act * .60 - (1 - r.act) * 1.55)
      : (r.act * .45 - Math.min(3, dist) * .25 + r.spot[1] * (portrait ? .24 : SPOT[1]) * spread);
    const lry = isKinetic ? 0 : (r.spot[2] * (portrait ? .07 : SPOT[2]) * spread);

    r.at = place(lx, r.seenY + (centerText() ? gyro.y * depthParallax * .7 : 0), lz, lry, scale);
    r.mvp = mul(base, r.at);
    gl.uniform1f(line.u.lift, still || i !== active ? 0 : r.act * (isKinetic ? .20 : .16));
    write(r, r.mvp, i === active ? sung * 1.12 : 1.2, r.act, r.alpha);
  }

  /* soft glowing ember dissolve as sung lines exit */
  ghosts = ghosts.filter(r => (r.gone += dt / (r.wave == null ? 1.35 : .95)) < 1 && !hideAll || drop(r));
  for (const r of ghosts) { r.at[13] += rise * .95 + dt * .42; r.m = mul(base, r.at); }
  gl.uniform1f(line.u.lift, 0);
  for (const r of ghosts) if (r.gone < .1) write(r, r.m, 1.2, r.act, Math.min(1, r.alpha) * (1 - r.gone * 10));
  gl.bindVertexArray(plain); gl.useProgram(loose.p); gl.uniform1i(loose.u.tex, 0); gl.uniform3fv(loose.u.tint, accent);
  gl.uniform1f(loose.u.burstPower, isKinetic ? 1.45 : 1.0);
  for (const r of ghosts) {
    bind(0, r.tex); gl.uniformMatrix4fv(loose.u.mvp, false, r.m); gl.uniform4fv(loose.u.box, r.box); gl.uniform2f(loose.u.px, r.w, r.wrapped.length * ROW);
    gl.uniform1f(loose.u.gone, r.gone); gl.uniform1f(loose.u.unit, unit * r.at[5]); gl.uniform1f(loose.u.alpha, Math.min(1, r.alpha) * stay * (r.wave ? 1 : .4 + .6 * r.act));
    gl.drawArrays(gl.POINTS, 0, r.w / CELL * r.wrapped.length * ROW / CELL);
  }

  // Calm cinema lens-fringe + richer bloom halo in Kinetic mode
  const rgbSplit = still ? 0 : isKinetic ? (.006 + bass * .007) : (.005 + bass * .006);
  finish(time, W, H, rgbSplit, isKinetic, isKinetic ? 1.15 : .85);
}

/* ---------- pointer & mobile touch scrolling ---------- */

export function lineAt(px, py) {
  if (!lyrics.synced || shownView() === 'cover' || shownView() === 'home') return null;
  const x = px / canvas.clientWidth * 2 - 1, y = 1 - py / canvas.clientHeight * 2;
  const project = (m, u, v) => { const w = m[3] * u + m[7] * v + m[15]; return [(m[0] * u + m[4] * v + m[12]) / w, (m[1] * u + m[5] * v + m[13]) / w]; };
  return rows.find(r => {
    if (!r.mvp || !(r.alpha > .08)) return false;
    const [bx, by, bw, bh] = r.box, a = project(r.mvp, bx, by), b = project(r.mvp, bx + bw, by - bh);
    return x > a[0] && x < b[0] && y < a[1] && y > b[1];
  }) || null;
}
addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') return;
  mouse.x = e.clientX / innerWidth * 2 - 1; mouse.y = e.clientY / innerHeight * 2 - 1;
});
canvas.addEventListener('wheel', e => {
  const total = rows.length ? rows.at(-1).y : 0;
  browse = Math.max(-total, Math.min(total, browse + e.deltaY / 160)); browseUntil = performance.now() + 3500;
}, { passive: true });

let touchY = null;
canvas.addEventListener('touchstart', e => {
  if (e.touches.length === 1 && rows.length && shownView() !== 'cover' && shownView() !== 'home') {
    touchY = e.touches[0].clientY;
  } else {
    touchY = null;
  }
}, { passive: true });
canvas.addEventListener('touchmove', e => {
  if (touchY == null || e.touches.length !== 1) return;
  const dy = touchY - e.touches[0].clientY;
  if (Math.abs(dy) < 4) return;
  touchY = e.touches[0].clientY;
  const total = rows.length ? rows.at(-1).y : 0;
  browse = Math.max(-total, Math.min(total, browse + dy / 95));
  browseUntil = performance.now() + 4000;
}, { passive: true });
canvas.addEventListener('touchend', () => { touchY = null; }, { passive: true });

export const levels = level;
