/* ════════════════════════════════════════════════════════════════
   Villa Hošťálková — interactive architectural walkthrough
   Three.js r170 · ES modules · no build step
   Sections:
     1. Config & data        6. Atmosphere (sun / sky / lights)
     2. Renderer & scene     7. Camera system (orbit, fly, tour, walk)
     3. Sky & environment    8. Architectural toggles
     4. Model loading        9. Floorplan / gallery / HUD
     5. Materials & water   10. Main loop
   ════════════════════════════════════════════════════════════════ */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

/* ───────────────────────── 1. CONFIG & DATA ───────────────────────── */

const MODEL_URL = './villa_v3.glb';
const MODEL_BYTES = 9660460;                       // fallback when Content-Length is missing
const HDR_URL = './sky.hdr';
const DRACO_PATH = 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/';
const HDR_SUN_AZIMUTH = 0.595;                     // azimuth (atan2(z,x)) of the sun disc inside sky.hdr

const PRESETS = [
  { id: 'golden',  name: 'Golden Exterior',    short: 'Exterior',  pos: [25.0, 7.0, -31.0], target: [8.5, 2.8, -8.5],  fov: 40, sway: 0.16, dwell: 6.5 },
  { id: 'pool',    name: 'Pool & Symfonie',    short: 'Pool',      pos: [19.8, 2.4, -20.5], target: [14.5, 0.4, -11.5], fov: 48, sway: 0.18, dwell: 6.5 },
  { id: 'terrace', name: 'Green Roof Terrace', short: 'Terrace',   pos: [12.95, 1.75, -7.95], target: [16.8, 1.2, -3.5], fov: 50, sway: 0.10, dwell: 6, walk: true },
  { id: 'living',  name: 'Living & Kitchen',   short: 'Living',    pos: [1.35, 1.55, -10.1], target: [8.2, 1.35, -6.2], fov: 52, sway: 0.07, dwell: 6, walk: true },
  { id: 'master',  name: 'Master Suite',       short: 'Master',    pos: [4.0, 4.55, -6.25], target: [1.2, 4.2, -9.8],  fov: 58, sway: 0.06, dwell: 6, walk: true, cut: 'full' },
  { id: 'aerial',  name: 'Hošťálková Aerial',  short: 'Aerial',    pos: [40.0, 27.0, -42.0], target: [8.0, 2.0, -7.0], fov: 38, sway: 0.22, dwell: 7.5 },
];

const GALLERY = [
  { src: './gallery/hero_01.jpg', title: 'Golden Exterior',    cap: 'South-east elevation — solar roof, Symfonie pool enclosure and lavender garden.' },
  { src: './gallery/hero_02.jpg', title: 'Pool & Symfonie',    cap: 'The telescopic Diamant Symfonie enclosure arching over the 7.5 m pool.' },
  { src: './gallery/hero_03.jpg', title: 'Green Roof Terrace', cap: 'Jacuzzi, pergola and extensive lavender planting above the garage, with the village beyond.' },
  { src: './gallery/hero_04.jpg', title: 'Living & Kitchen',   cap: 'Fireplace wall, oak slats and travertine — open living towards the covered terrace.' },
  { src: './gallery/hero_05.jpg', title: 'Master Suite',       cap: 'Attic master bedroom under the pitched roof with fluted oak headboard wall.' },
  { src: './gallery/hero_06.jpg', title: 'Hošťálková Aerial',  cap: 'The villa and its walled garden set into the Wallachian hillside.' },
];

/* Rooms: camera views + plan geometry. Plan coordinates are scene metres (x east, z north). */
const ROOMS = [
  { id: 'living', walk: true, label: 'Living & Fireplace',   sub: 'Ground floor · 1NP', level: 1, rect: [0.62, -10.8, 7.85, -5.8],  cam: { pos: [1.6, 1.6, -6.3], target: [7.0, 1.15, -10.0], fov: 55 } },
  { id: 'kitchen', walk: true, label: 'Kitchen & Dining',     sub: 'Ground floor · 1NP', level: 1, rect: [7.85, -8.3, 12.4, -0.5],   cam: { pos: [11.9, 1.6, -7.9], target: [8.6, 1.2, -1.6], fov: 56 } },
  { id: 'pool',    label: 'Pool & Symfonie',      sub: 'Garden · 7.5 m pool', level: 1, rect: [13.0, -16.1, 16.6, -8.6], preset: 1 },
  { id: 'green',   label: 'Green Roof & Jacuzzi', sub: 'Terrace over garage', level: 1, rect: [12.8, -8.0, 16.8, -0.2],  preset: 2 },
  { id: 'garage',  label: 'Garage & Forecourt',   sub: 'Basement · 1PP',     level: 1, rect: [12.8, -0.2, 20.5, 2.8], dashed: true, cam: { pos: [23.5, 2.8, 11.0], target: [15.5, -0.8, 0.5], fov: 50 } },
  { id: 'master',  label: 'Master Suite',         sub: 'Attic · 2NP',        level: 2, rect: [0.01, -11.29, 4.3, -5.8], preset: 4, cut: 'full' },
  { id: 'kids', walk: true, label: 'Kids Room',            sub: 'Attic · 2NP',        level: 2, rect: [4.3, -11.29, 7.85, -5.8], cam: { pos: [7.6, 4.6, -6.3], target: [5.4, 4.0, -9.3], fov: 58 }, cut: 'full' },
  { id: 'apt', walk: true, label: 'Attic Apartment',      sub: 'Attic · 2NP',        level: 2, rect: [7.85, -11.29, 12.62, -0.01], cam: { pos: [11.9, 4.6, -1.2], target: [9.0, 4.0, -7.0], fov: 58 }, cut: 'full' },
];
/* Un-hotspotted rooms drawn for context */
const PLAN_CONTEXT = {
  1: [
    { label: 'Bedroom', rect: [0.5, -5.8, 3.75, -0.5] },
    { label: 'Bath', rect: [3.87, -3.9, 5.43, -0.5] },
    { label: 'Foyer', rect: [3.75, -5.8, 5.75, -3.9] },
    { label: 'Hall', rect: [5.75, -5.8, 7.85, -3.9] },
    { label: 'Stair', rect: [5.43, -3.9, 7.85, -0.5] },
    { label: 'Covered terrace', rect: [8.15, -11.3, 12.63, -8.45], ext: true },
  ],
  2: [
    { label: 'Baths', rect: [0.5, -5.5, 3.9, -2.4] },
    { label: 'Landing', rect: [3.9, -5.8, 7.85, -0.5] },
    { label: 'Balcony', rect: [1.35, -12.05, 8.15, -11.3], ext: true },
  ],
};

/* Atmospheres. az = sun azimuth as atan2(z, x) (−π/2 = due south), el = elevation (deg). */
const ATMOS = {
  morning: { az: -0.8,  el: 17, sun: '#ffe3c4', sunI: 2.5, hemiSky: '#cfe0f5', hemiGround: '#7d725f', hemiI: 0.6, exposure: 0.9,  env: 0.85, bg: 1.0,  fog: '#dde5ec', fogD: 0.0023, zenith: '#7da3d6', horizon: '#f3dccb', tint: 0.22, interior: 0, bollard: 0 },
  golden:  { az: -2.3,  el: 27, sun: '#ffd3a0', sunI: 3.4, hemiSky: '#d6e2f6', hemiGround: '#7d6a50', hemiI: 0.55, exposure: 0.95, env: 0.9,  bg: 1.0,  fog: '#eadccb', fogD: 0.0011, zenith: '#6f9bd1', horizon: '#ffd9b0', tint: 0.14, interior: 0, bollard: 0 },
  twilight:{ az: -2.65, el: 5,  sun: '#ff8d5c', sunI: 1.1, hemiSky: '#6c7db4', hemiGround: '#2b2630', hemiI: 0.32, exposure: 1.3,  env: 0.26, bg: 0.25, fog: '#3c4570', fogD: 0.0017, zenith: '#1d2a5c', horizon: '#ff9a6a', tint: 0.78, interior: 1, bollard: 1 },
};

const SOLAR_CENTER_FALLBACK = new THREE.Vector3(7, 6.4, -8.2);

/* Interior warm 2700K light positions (scene metres) */
const INTERIOR_LIGHTS = [
  [3.0, 2.25, -8.3], [6.3, 2.25, -8.3], [2.1, 2.25, -3.2], [6.6, 2.25, -4.8], [10.0, 2.25, -6.0], [10.3, 2.25, -2.3], [10.4, 2.25, -9.9],
  [2.6, 5.1, -8.6], [5.6, 5.1, -8.8], [9.8, 5.1, -6.0], [10.0, 5.1, -2.5], [2.4, 4.9, -3.9],
  [3.0, -1.0, -3.0], [9.0, -1.0, -3.0],
];

/* ───────────────────────── 2. RENDERER & SCENE ───────────────────────── */

const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#c9d6e6');
scene.fog = new THREE.FogExp2(0xeadccb, 0.0011);

const camera = new THREE.PerspectiveCamera(PRESETS[0].fov, window.innerWidth / window.innerHeight, 0.05, 3000);
camera.position.set(...PRESETS[0].pos);

const hemi = new THREE.HemisphereLight(0xd6e2f6, 0x7d6a50, 0.55);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xffd3a0, 3.4);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 5, far: 220 });
sun.shadow.bias = -0.0003;
sun.shadow.normalBias = 0.035;
const SUN_TARGET = new THREE.Vector3(8.5, 1.0, -8.0);
sun.target.position.copy(SUN_TARGET);
scene.add(sun, sun.target);

const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();

const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = true;
orbit.dampingFactor = 0.07;
orbit.rotateSpeed = 0.55;
orbit.zoomSpeed = 0.85;
orbit.screenSpacePanning = true;
orbit.zoomToCursor = true;
orbit.minDistance = 0.4;
orbit.maxDistance = 170;
orbit.maxPolarAngle = Math.PI * 0.62;
orbit.target.set(...PRESETS[0].target);
orbit.update();

/* ───────────────────────── 3. SKY & ENVIRONMENT ───────────────────────── */

/* Procedural dome: tinted sky overlay for atmosphere + full fallback when HDR is unavailable */
const skyU = {
  uZenith: { value: new THREE.Color('#6f9bd1') },
  uHorizon: { value: new THREE.Color('#ffd9b0') },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color('#ffd3a0') },
  uAlpha: { value: 0.14 },
  uSunGlow: { value: 1 },
};
const skyMat = new THREE.ShaderMaterial({
  uniforms: skyU,
  side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
  vertexShader: /* glsl */`
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform vec3 uZenith, uHorizon, uSunDir, uSunColor;
    uniform float uAlpha, uSunGlow;
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      float hz = pow(1.0 - clamp(d.y, 0.0, 1.0), 2.6);
      vec3 col = mix(uZenith, uHorizon, hz);
      float s = max(dot(d, uSunDir), 0.0);
      float halo = pow(s, 6.0) * 0.16 + pow(s, 48.0) * 0.5;
      float disc = smoothstep(0.99935, 0.99975, s);
      col += uSunColor * (halo + disc * 6.0) * uSunGlow;
      float a = clamp(uAlpha + (halo * 0.7 + disc) * uSunGlow, 0.0, 1.0);
      gl_FragColor = vec4(col, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), skyMat);
skyDome.renderOrder = -1000;
skyDome.frustumCulled = false;
scene.add(skyDome);

let hdrLoaded = false;
const hdrReady = new Promise(resolve => {
  new RGBELoader().setDataType(THREE.FloatType).load(HDR_URL, tex => {
    try {
      /* Clamp the hot sun disc (so atmospheres can re-tint safely) and repack as half-float for universal linear filtering */
      const src = tex.image.data, out = new Uint16Array(src.length), CAP = 14;
      for (let i = 0; i < src.length; i++) out[i] = THREE.DataUtils.toHalfFloat(Math.min(src[i], CAP));
      tex.image.data = out;
      tex.type = THREE.HalfFloatType;
      tex.minFilter = tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      tex.mapping = THREE.EquirectangularReflectionMapping;
      scene.environment = pmrem.fromEquirectangular(tex).texture;
      scene.background = tex;
      hdrLoaded = true;
    } catch (err) {
      console.warn('HDR processing failed, using procedural sky', err);
      useFallbackSky();
    }
    resolve();
  }, undefined, err => {
    console.warn('sky.hdr unavailable, using procedural sky', err);
    useFallbackSky();
    resolve();
  });
});

function useFallbackSky() {
  scene.background = null;                         // dome becomes the full sky
  const envScene = new THREE.Scene();
  const m = skyMat.clone();
  m.uniforms = { ...skyU, uAlpha: { value: 1 }, uSunGlow: { value: 0.4 } };
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), m));
  scene.environment = pmrem.fromScene(envScene, 0.02).texture;
  hdrLoaded = false;
}

/* ───────────────────────── 6. ATMOSPHERE ───────────────────────── */

const mkAtm = d => ({
  az: d.az, el: d.el, sunI: d.sunI, hemiI: d.hemiI, exposure: d.exposure, env: d.env, bg: d.bg, fogD: d.fogD, tint: d.tint, interior: d.interior, bollard: d.bollard,
  sun: new THREE.Color(d.sun), hemiSky: new THREE.Color(d.hemiSky), hemiGround: new THREE.Color(d.hemiGround),
  fog: new THREE.Color(d.fog), zenith: new THREE.Color(d.zenith), horizon: new THREE.Color(d.horizon),
});
const NUM_KEYS = ['az', 'el', 'sunI', 'hemiI', 'exposure', 'env', 'bg', 'fogD', 'tint', 'interior', 'bollard'];
const COL_KEYS = ['sun', 'hemiSky', 'hemiGround', 'fog', 'zenith', 'horizon'];
const ATM = Object.fromEntries(Object.entries(ATMOS).map(([k, v]) => [k, mkAtm(v)]));
const atmNow = mkAtm(ATMOS.golden);
let atmFrom = mkAtm(ATMOS.golden), atmTo = ATM.golden, atmT = 1, atmName = 'golden';

function lerpAtm(out, a, b, t) {
  for (const k of NUM_KEYS) out[k] = lerp(a[k], b[k], t);
  for (const k of COL_KEYS) out[k].copy(a[k]).lerp(b[k], t);
}
function copyAtm(out, a) {
  for (const k of NUM_KEYS) out[k] = a[k];
  for (const k of COL_KEYS) out[k].copy(a[k]);
}

const interiorLights = INTERIOR_LIGHTS.map(p => {
  const l = new THREE.PointLight(0xffb269, 0, 9, 2);   // ~2700 K
  l.position.set(...p);
  l.visible = false;
  scene.add(l);
  return l;
});
const bollardLights = [];
const nightMats = [];                                    // emissive materials dimmed by day
const NIGHT_MAT_NAMES = new Set(['V3_WarmGlow', 'V3_WarmLED2700K', 'LED_Warm_2700K', 'V3_AquaLED', 'V3_Fire', 'V3_Ember']);

const _sd = new THREE.Vector3();
function applyAtmosphere(a) {
  const el = THREE.MathUtils.degToRad(a.el);
  _sd.set(Math.cos(el) * Math.cos(a.az), Math.sin(el), Math.cos(el) * Math.sin(a.az));
  sun.position.copy(SUN_TARGET).addScaledVector(_sd, 90);
  sun.color.copy(a.sun);
  sun.intensity = a.sunI;
  hemi.color.copy(a.hemiSky); hemi.groundColor.copy(a.hemiGround); hemi.intensity = a.hemiI;
  renderer.toneMappingExposure = a.exposure;
  scene.environmentIntensity = a.env;
  scene.backgroundIntensity = a.bg;
  const rot = a.az - HDR_SUN_AZIMUTH;                   // rotate HDR so its sun sits at the atmosphere's azimuth
  scene.backgroundRotation.set(0, rot, 0);
  scene.environmentRotation.set(0, rot, 0);
  scene.fog.color.copy(a.fog); scene.fog.density = a.fogD;
  skyU.uZenith.value.copy(a.zenith); skyU.uHorizon.value.copy(a.horizon);
  skyU.uSunDir.value.copy(_sd); skyU.uSunColor.value.copy(a.sun);
  skyU.uAlpha.value = hdrLoaded ? a.tint : 1;
  skyU.uSunGlow.value = lerp(1, 0.35, a.interior);
  if (!hdrLoaded) scene.background = null;

  const on = a.interior > 0.01;
  for (const l of interiorLights) { if (l.visible !== on) l.visible = on; l.intensity = 16 * a.interior; }
  const bon = a.bollard > 0.01;
  for (const l of bollardLights) { if (l.visible !== bon) l.visible = bon; l.intensity = 2.4 * a.bollard; }
  const nf = 0.1 + 0.9 * a.interior;
  for (const m of nightMats) m.emissiveIntensity = m.userData.baseEI * nf;
  document.body.dataset.theme = atmName === 'twilight' ? 'twilight' : atmName;
}

function setAtmosphere(name, instant = false) {
  if (!ATM[name]) return;
  atmName = name;
  atmFrom = mkAtm(ATMOS.golden); copyAtm(atmFrom, atmNow);
  atmTo = ATM[name]; atmT = instant ? 1 : 0;
  if (instant) { copyAtm(atmNow, atmTo); applyAtmosphere(atmNow); }
  $$('#atmSeg button').forEach(b => { const on = b.dataset.atm === name; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}
applyAtmosphere(atmNow);

/* ───────────────────────── 4. MODEL LOADING ───────────────────────── */

const world = { groups: {}, water: [], fve: [], fveMats: [], glass: [], collidables: [], solarCenter: SOLAR_CENTER_FALLBACK.clone() };
const waterU = { uTime: { value: 0 } };
let villa = null;

const draco = new DRACOLoader().setDecoderPath(DRACO_PATH);
const gltfLoader = new GLTFLoader().setDRACOLoader(draco);

const loaderEl = $('#loader');
const setProgress = (p, label) => {
  $('#loaderFill').style.width = `${Math.round(p * 100)}%`;
  $('#loaderPct').textContent = `${Math.round(p * 100)}%`;
  if (label) $('#loaderLabel').textContent = label;
};
setProgress(0, 'Downloading model');

function loadModel() {
  return new Promise((resolve, reject) => {
    gltfLoader.load(MODEL_URL, resolve, e => {
      const total = e.total > 0 ? e.total : MODEL_BYTES;
      setProgress(clamp(e.loaded / total, 0, 0.97) , 'Downloading model');
    }, reject);
  });
}

const GROUP_NAMES = [
  'Grp_Roof_and_Solar', 'Grp_FVE_Solar', 'Grp_Green_Roof', 'Grp_Attic_2NP', 'Grp_GroundFloor_1NP', 'Grp_Basement_Garage_1PP',
  'Grp_Pool_and_Symfonie', 'Grp_Symfonie_Enclosure', 'Grp_Garden_and_Terrace', 'Grp_Village_Terrain',
];

/* Meshes excluded from walk-mode collision (foliage, soft furnishings, glass …) */
const SOFT_RE = /leaf|leaves|shrub|spruce|birch|grass|lav|sedum|plant|curt|rug|bollard|hedge|tree|pachira|calathea|vase|book|art\d|lamp/i;

function processModel(gltf) {
  villa = gltf.scene;
  for (const n of GROUP_NAMES) world.groups[n] = villa.getObjectByName(n) || null;
  const missing = GROUP_NAMES.filter(n => !world.groups[n]);
  if (missing.length) console.warn('Missing groups in GLB:', missing.join(', '));

  const village = world.groups.Grp_Village_Terrain;
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const glassCache = new Map();
  const collideRoots = ['Grp_GroundFloor_1NP', 'Grp_Attic_2NP', 'Grp_Basement_Garage_1PP', 'Grp_Green_Roof', 'Grp_Garden_and_Terrace', 'Grp_Roof_and_Solar', 'Grp_Pool_and_Symfonie']
    .map(n => world.groups[n]).filter(Boolean);

  villa.traverse(o => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const mname = mats[0]?.name || '';
    const isWater = o.name.startsWith('POOL_water') || o.name.startsWith('SPA_water');
    let isGlass = false;

    mats.forEach((m, i) => {
      if (!m) return;
      ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'].forEach(k => { if (m[k]) m[k].anisotropy = maxAniso; });
      if (isWater) return;
      if (/^Glass_(Polycarbonate|Architectural)$/.test(m.name)) {
        if (!glassCache.has(m.name)) glassCache.set(m.name, makeGlass(m));
        const g = glassCache.get(m.name);
        Array.isArray(o.material) ? (o.material[i] = g) : (o.material = g);
        isGlass = true;
      } else if (m.transmission > 0) {                 // stray transmission materials are expensive — flatten
        m.transmission = 0; m.transparent = true; m.opacity = Math.min(m.opacity, 0.3); m.depthWrite = false; isGlass = true;
      } else if (m.transparent || m.opacity < 1) {
        isGlass = isGlass || /glass/i.test(m.name);
      }
      if (NIGHT_MAT_NAMES.has(m.name) && !m.userData.night) {
        m.userData.night = true; m.userData.baseEI = m.emissiveIntensity; nightMats.push(m);
      }
    });

    if (isWater) {
      o.material = makeWater(o.name.startsWith('SPA') ? 0x58d3d2 : 0x24b4c6, o.name.startsWith('SPA'));
      o.renderOrder = 2; o.castShadow = false; o.receiveShadow = false;
      world.water.push(o);
    } else {
      o.castShadow = !isGlass && !(village && village.getObjectById(o.id));
      o.receiveShadow = true;
      if (isGlass) o.renderOrder = 3;
    }

    /* collision candidates */
    if (!isWater && !isGlass && !SOFT_RE.test(o.name) && !SOFT_RE.test(mname)) {
      let inSym = false, inRoot = false, p = o;
      while (p) {
        if (p === world.groups.Grp_Symfonie_Enclosure) inSym = true;
        if (collideRoots.includes(p)) inRoot = true;
        p = p.parent;
      }
      if (inRoot && !inSym) world.collidables.push(o);
      else if (mname === 'Terrain_Landscape') world.collidables.push(o);
    }
  });

  /* Solar panels */
  const fve = world.groups.Grp_FVE_Solar;
  if (fve) {
    const seen = new Set();
    fve.traverse(o => {
      if (!o.isMesh) return;
      (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => {
        if (!seen.has(m) && m.emissive) { seen.add(m); world.fveMats.push(m); m.userData.fveE0 = m.emissive.clone(); m.userData.fveI0 = m.emissiveIntensity; }
      });
    });
    const box = new THREE.Box3().setFromObject(fve);
    if (!box.isEmpty()) box.getCenter(world.solarCenter);
  }

  /* Bollard lights, positioned on the garden bollard meshes */
  const bollards = [];
  villa.traverse(o => { if (o.isMesh && /^Bollard\d+$/.test(o.name)) bollards.push(o); });
  const bb = new THREE.Box3(), c = new THREE.Vector3();
  for (const b of bollards) {
    bb.setFromObject(b); bb.getCenter(c);
    const l = new THREE.PointLight(0xffc487, 0, 5.5, 2);
    l.position.set(c.x, bb.max.y + 0.15, c.z); l.visible = false;
    scene.add(l); bollardLights.push(l);
  }

  scene.add(villa);
  setupCover();
  applyAtmosphere(atmNow);
}

/* ───────────────────────── 5. MATERIALS & WATER ───────────────────────── */

function makeGlass(src) {
  const poly = /Polycarbonate/.test(src.name);
  return new THREE.MeshPhysicalMaterial({
    name: src.name + '_PBR',
    color: poly ? 0xcfe6ea : 0xd9eef2,
    metalness: 0, roughness: 0.02,
    transparent: true, opacity: poly ? 0.2 : 0.16,
    ior: 1.52, specularIntensity: 1, specularColor: 0xffffff,
    clearcoat: 1, clearcoatRoughness: 0.015,
    envMapIntensity: poly ? 1.6 : 2.0,
    side: THREE.DoubleSide, depthWrite: false,
  });
}

function makeWater(color, isSpa) {
  const mat = new THREE.MeshPhysicalMaterial({
    name: isSpa ? 'SPA_water_PBR' : 'POOL_water_PBR',
    color, roughness: 0.035, metalness: 0,
    transparent: true, opacity: isSpa ? 0.8 : 0.78,
    ior: 1.333, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: 0.02,
    emissive: isSpa ? 0x0d6a70 : 0x0a5f6e, emissiveIntensity: 0.28,
    envMapIntensity: 1.5, side: THREE.DoubleSide, depthWrite: false,
  });
  mat.onBeforeCompile = shader => {
    shader.uniforms.uTime = waterU.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        uniform float uTime;
        varying vec3 vWPos;
        vec2 waterGrad(vec2 p, float t) {
          vec2 g = vec2(0.0);
          vec2 k1 = vec2(2.3, 1.1), k2 = vec2(-1.7, 2.6), k3 = vec2(4.1, -3.3), k4 = vec2(-5.2, -4.4), k5 = vec2(7.3, 6.1);
          g += k1 * cos(dot(k1, p) + t * 1.1) * 0.50;
          g += k2 * cos(dot(k2, p) - t * 0.9) * 0.45;
          g += k3 * cos(dot(k3, p) + t * 1.7) * 0.26;
          g += k4 * cos(dot(k4, p) - t * 2.1) * 0.18;
          g += k5 * cos(dot(k5, p) + t * 2.7) * 0.10;
          return g;
        }`)
      .replace('#include <normal_fragment_maps>', /* glsl */`#include <normal_fragment_maps>
        {
          vec2 wg = waterGrad(vWPos.xz, uTime);
          vec3 wn = (viewMatrix * vec4(-wg.x * 0.045, 0.0, -wg.y * 0.045, 0.0)).xyz;
          normal = normalize(normal + wn);
        }`)
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        {
          float a = sin(dot(vWPos.xz, vec2(9.0, 7.0)) + uTime * 2.0);
          float b = sin(dot(vWPos.xz, vec2(-6.0, 11.0)) - uTime * 1.6);
          float glint = pow(max(0.0, a * b), 5.0);
          float caustic = 0.5 + 0.5 * sin(dot(vWPos.xz, vec2(3.1, 2.3)) * 2.0 + uTime * 0.8 + 1.7 * sin(vWPos.x * 1.7 + uTime * 0.5));
          totalEmissiveRadiance += vec3(0.45, 0.95, 1.0) * (glint * 0.35 + caustic * 0.05);
        }`);
  };
  mat.customProgramCacheKey = () => 'villa-water-v1';
  return mat;
}

/* ───────────────────────── 8. ARCHITECTURAL TOGGLES ───────────────────────── */

/* Pool cover: Grp_Symfonie_Enclosure telescopes toward −Z.
   The bbox spans z = −18.5 … −8.3. We scale Z about its near end (z = −8.3) and then slide by −7.8 m, so the
   collapsed 3.57 m stack ends exactly at the pool's back edge (z = −16.1 … −19.7). */
const COVER = { open: false, p: 0, target: 0, scaleZ: 0.35, slide: -7.8, pivotZ: -8.3, node: null };
function setupCover() {
  COVER.node = world.groups.Grp_Symfonie_Enclosure;
}
function applyCover() {
  const g = COVER.node; if (!g) return;
  const e = easeInOut(COVER.p);
  const s = lerp(1, COVER.scaleZ, e);
  g.scale.z = s;
  g.position.z = COVER.pivotZ * (1 - s) + COVER.slide * e;
}
function setCover(open) {
  COVER.open = open; COVER.target = open ? 1 : 0;
  const sw = $('#swCover'); sw.setAttribute('aria-checked', open);
  sw.setAttribute('aria-label', open ? 'Close pool cover' : 'Open pool cover');
  updateCoverStatus();
}
function updateCoverStatus() {
  const el = $('#coverStatus'), busy = Math.abs(COVER.p - COVER.target) > 0.002;
  el.classList.toggle('busy', busy);
  el.classList.toggle('active', !busy && COVER.open);
  $('span', el).textContent = busy ? (COVER.target ? 'Opening…' : 'Closing…') : (COVER.open ? 'Open' : 'Closed');
}

/* Cutaway */
let cutaway = 'full';
function setCutaway(mode, { silent } = {}) {
  cutaway = mode;
  const g = world.groups;
  if (g.Grp_Roof_and_Solar) g.Grp_Roof_and_Solar.visible = mode === 'full';
  if (g.Grp_Attic_2NP) g.Grp_Attic_2NP.visible = mode !== 'ground';
  $$('#cutSeg button').forEach(b => { const on = b.dataset.cut === mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  if (mode !== 'full' && solar.on) setSolar(false);
  if (!silent) scheduleCollider();
}

/* Solar highlight */
const solar = { on: false, k: 0 };
function setSolar(on) {
  solar.on = on;
  if (on && cutaway !== 'full') setCutaway('full');
  const sw = $('#swSolar'); sw.setAttribute('aria-checked', on);
  const st = $('#solarStatus'); st.classList.toggle('active', on); $('span', st).textContent = on ? 'Highlighted' : 'Off';
  const card = $('#solarCard'); card.hidden = !on;
  if (on) requestAnimationFrame(() => card.classList.add('show')); else card.classList.remove('show');
}
const _sp = new THREE.Vector3();
function updateSolar(dt, t) {
  const target = solar.on ? 1 : 0;
  solar.k += (target - solar.k) * damp(4, dt);
  if (Math.abs(solar.k - target) < 0.002) solar.k = target;
  const pulse = 0.85 + 0.15 * Math.sin(t * 2.2);
  for (const m of world.fveMats) {
    m.emissive.copy(m.userData.fveE0).lerp(GOLD_EMISSIVE, solar.k);
    m.emissiveIntensity = lerp(m.userData.fveI0 ?? 1, 0.9 * pulse, solar.k);
  }
  if (!solar.on) return;
  /* anchor the spec card beside the array, clamped to the viewport; fall back to a fixed spot when off-screen */
  const card = $('#solarCard');
  _sp.copy(world.solarCenter).project(camera);
  const W = window.innerWidth, H = window.innerHeight, cw = card.offsetWidth, ch = card.offsetHeight;
  let x, y;
  if (_sp.z < 1 && _sp.z > -1 && Math.abs(_sp.x) < 1.2 && Math.abs(_sp.y) < 1.2) {
    x = (_sp.x * 0.5 + 0.5) * W + 28; y = (-_sp.y * 0.5 + 0.5) * H - ch / 2;
  } else { x = W - cw - 28; y = H * 0.32; }
  if (x + cw > W - 12) x = (_sp.x * 0.5 + 0.5) * W - cw - 28;
  x = clamp(x, 12, W - cw - 12); y = clamp(y, 70, H - ch - 90);
  card.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
}
const GOLD_EMISSIVE = new THREE.Color(0xffa83a);

/* ───────────────────────── 7. CAMERA SYSTEM ───────────────────────── */

let mode = 'orbit';
let activePreset = 0;
let tween = null;
const tour = { on: false, i: 0, state: 'idle', t: 0, base: null };

const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const _tmpV = new THREE.Vector3();

function flyTo({ pos, target, fov }, { duration, onDone, instant } = {}) {
  const p1 = v3(pos), t1 = v3(target);
  if (instant) { camera.position.copy(p1); orbit.target.copy(t1); camera.fov = fov; camera.updateProjectionMatrix(); camera.lookAt(t1); tween = null; onDone?.(); return; }
  const p0 = camera.position.clone();
  const t0 = mode === 'walk' ? walkLookTarget() : orbit.target.clone();
  const dist = p0.distanceTo(p1);
  tween = {
    t: 0, dur: duration ?? clamp(1.7 + dist * 0.055, 2.2, 4.6),
    p0, p1, t0, t1, f0: camera.fov, f1: fov, lift: dist > 10 ? dist * 0.1 : 0, onDone,
  };
  orbit.enabled = false;
}
function walkLookTarget() {
  return camera.getWorldDirection(_tmpV).multiplyScalar(8).add(camera.position).clone();
}
function updateTween(dt) {
  if (!tween) return false;
  tween.t = Math.min(1, tween.t + dt / tween.dur);
  const e = easeInOut(tween.t);
  camera.position.lerpVectors(tween.p0, tween.p1, e);
  camera.position.y += Math.sin(Math.PI * e) * tween.lift;
  _tmpV.lerpVectors(tween.t0, tween.t1, e);
  camera.fov = lerp(tween.f0, tween.f1, e); camera.updateProjectionMatrix();
  camera.lookAt(_tmpV);
  if (tween.t >= 1) {
    const done = tween.onDone; const tw = tween; tween = null;
    orbit.target.copy(tw.t1);
    if (mode === 'orbit' && !tour.on) { orbit.enabled = true; orbit.update(); }
    done?.();
  }
  return true;
}

function showCaption(num, title) {
  const c = $('#caption');
  c.classList.remove('show');
  clearTimeout(showCaption.t);
  showCaption.t = setTimeout(() => {
    $('#capNum').textContent = num; $('#capTitle').textContent = title; c.classList.add('show');
    showCaption.t = setTimeout(() => c.classList.remove('show'), 5200);
  }, 350);
}

function setActivePreset(i) {
  activePreset = i;
  $$('#presets .preset-btn').forEach((b, k) => { b.classList.toggle('on', k === i); b.setAttribute('aria-current', k === i ? 'true' : 'false'); });
}

function goPreset(i, { fromTour = false } = {}) {
  const p = PRESETS[i]; if (!p) return;
  if (!fromTour) stopTour();
  if (mode === 'walk' && !p.walk) setMode('orbit', { keepCamera: true });
  if (p.cut && cutaway !== p.cut) setCutaway(p.cut);
  setActivePreset(i);
  showCaption(String(i + 1).padStart(2, '0'), p.name);
  flyTo(p, {
    duration: fromTour ? 3.8 : undefined,
    onDone: () => {
      if (mode === 'walk') syncWalkFromCamera();
      if (fromTour && tour.on) { tour.state = 'dwell'; tour.t = 0; tour.base = { pos: v3(p.pos), target: v3(p.target), sway: p.sway, dwell: p.dwell }; }
    },
  });
}

function goRoom(id) {
  const r = ROOMS.find(x => x.id === id); if (!r) return;
  stopTour();
  if (r.preset != null) { goPreset(r.preset); return; }
  if (mode === 'walk' && !r.walk) setMode('orbit', { keepCamera: true });
  if (r.cut && cutaway !== r.cut) setCutaway(r.cut);
  else if (r.level === 2 && cutaway === 'ground') setCutaway('attic');
  setActivePreset(-1);
  showCaption('RM', r.label);
  flyTo(r.cam, { onDone: () => { if (mode === 'walk') syncWalkFromCamera(); } });
}

/* Auto-tour */
function startTour() {
  if (mode === 'walk') setMode('orbit', { keepCamera: true });
  tour.on = true; tour.i = activePreset >= 0 ? activePreset : -1;
  if (cutaway !== 'full') setCutaway('full');
  updateTourBtn();
  nextTourStop();
}
function nextTourStop() {
  tour.i = (tour.i + 1) % PRESETS.length; tour.state = 'fly';
  goPreset(tour.i, { fromTour: true });
}
function stopTour() {
  if (!tour.on) return;
  tour.on = false; tour.state = 'idle'; tour.base = null;
  updateTourBtn();
  if (mode === 'orbit' && !tween) { orbit.target.copy(orbit.target); orbit.enabled = true; syncOrbitFromCamera(); }
}
function syncOrbitFromCamera() {
  /* keep the target in front of the camera so controls resume smoothly */
  const d = camera.getWorldDirection(_tmpV).clone();
  const dist = Math.max(1, camera.position.distanceTo(orbit.target));
  orbit.target.copy(camera.position).addScaledVector(d, dist);
  orbit.update();
}
function updateTourBtn() {
  const b = $('#btnTour'); b.setAttribute('aria-pressed', tour.on);
  b.setAttribute('aria-label', tour.on ? 'Pause auto-tour' : 'Start auto-tour');
  $('.tour-label', b).textContent = tour.on ? 'Pause' : 'Auto-Tour';
}
const _sw = new THREE.Vector3();
function updateTourDwell(dt) {
  if (!tour.on || tour.state !== 'dwell' || tween) return;
  tour.t += dt;
  const b = tour.base;
  const a = Math.sin(tour.t * 0.45) * b.sway;
  _sw.copy(b.pos).sub(b.target);
  const c = Math.cos(a), s = Math.sin(a);
  camera.position.set(b.target.x + _sw.x * c + _sw.z * s, b.pos.y + Math.sin(tour.t * 0.3) * 0.08 * (1 + b.sway), b.target.z - _sw.x * s + _sw.z * c);
  camera.lookAt(b.target);
  if (tour.t > b.dwell) nextTourStop();
}

/* ── Walk mode ─────────────────────────────── */
const EYE = 1.6, RADIUS = 0.3;
const walk = { feet: new THREE.Vector3(), yaw: 0, pitch: 0, vy: 0, vel: new THREE.Vector3() };
const keys = new Set();
const pad = { fwd: false, back: false, left: false, right: false };
let collider = null, bvhLib = null, colliderTimer = null;
const ray = new THREE.Raycaster();

import('three-mesh-bvh').then(lib => {
  bvhLib = lib;
  THREE.BufferGeometry.prototype.computeBoundsTree = lib.computeBoundsTree;
  THREE.BufferGeometry.prototype.disposeBoundsTree = lib.disposeBoundsTree;
  THREE.Mesh.prototype.raycast = lib.acceleratedRaycast;
  ray.firstHitOnly = true;
  if (villa) scheduleCollider();
}).catch(err => console.warn('three-mesh-bvh unavailable — walk mode will use free movement', err));

function scheduleCollider() {
  if (!bvhLib || !villa) return;
  clearTimeout(colliderTimer);
  colliderTimer = setTimeout(buildCollider, 60);
}
function buildCollider() {
  if (!bvhLib || !villa) return;
  villa.updateMatrixWorld(true);
  const vis = world.collidables.filter(m => { for (let o = m; o; o = o.parent) if (!o.visible) return false; return true; });
  try {
    const gen = new bvhLib.StaticGeometryGenerator(vis);
    gen.attributes = ['position'];
    const geo = gen.generate();
    geo.computeBoundsTree();
    if (collider) { collider.geometry.disposeBoundsTree(); collider.geometry.dispose(); }
    collider = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  } catch (err) { console.warn('Collider build failed — free movement', err); collider = null; }
}
function cast(origin, dir, far) {
  if (!collider) return null;
  ray.set(origin, dir); ray.far = far; ray.near = 0;
  const h = ray.intersectObject(collider, false);
  return h.length ? h[0] : null;
}

function syncWalkFromCamera() {
  const d = camera.getWorldDirection(_tmpV);
  walk.yaw = Math.atan2(-d.x, -d.z);
  walk.pitch = Math.asin(clamp(d.y, -1, 1));
  walk.feet.set(camera.position.x, camera.position.y - EYE, camera.position.z);
  walk.vy = 0; walk.vel.set(0, 0, 0);
}
const _fw = new THREE.Vector3(), _rt = new THREE.Vector3(), _o = new THREE.Vector3(), _dir = new THREE.Vector3(), _down = new THREE.Vector3(0, -1, 0);
const PROBES = [0.5, 1.1, 1.65];

function tryMove(axisDir, dist) {                      // axisDir is a unit vector along x or z; dist signed
  if (dist === 0) return 0;
  _dir.copy(axisDir).multiplyScalar(Math.sign(dist));
  const need = Math.abs(dist) + RADIUS;
  for (const h of PROBES) {
    _o.copy(walk.feet); _o.y += h;
    const hit = cast(_o, _dir, need);
    if (hit) return Math.max(0, hit.distance - RADIUS) * Math.sign(dist);
  }
  return dist;
}
const AX = new THREE.Vector3(1, 0, 0), AZ = new THREE.Vector3(0, 0, 1);

function updateWalk(dt) {
  const turn = (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0) + (pad.left ? 1 : 0) - (pad.right ? 1 : 0);
  walk.yaw += turn * 1.9 * dt;
  const f = (keys.has('KeyW') || keys.has('ArrowUp') || pad.fwd ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') || pad.back ? 1 : 0);
  const s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 3.4 : 1.7;
  _fw.set(-Math.sin(walk.yaw), 0, -Math.cos(walk.yaw));
  _rt.set(Math.cos(walk.yaw), 0, -Math.sin(walk.yaw));
  const wish = _dir.set(0, 0, 0).addScaledVector(_fw, f).addScaledVector(_rt, s);
  if (wish.lengthSq() > 1) wish.normalize();
  walk.vel.x = lerp(walk.vel.x, wish.x * speed, damp(12, dt));
  walk.vel.z = lerp(walk.vel.z, wish.z * speed, damp(12, dt));
  const dx = walk.vel.x * dt, dz = walk.vel.z * dt;
  if (collider) {
    walk.feet.x += tryMove(AX, dx);
    walk.feet.z += tryMove(AZ, dz);
    /* ground */
    _o.set(walk.feet.x, walk.feet.y + 0.5, walk.feet.z);
    const hit = cast(_o, _down, 6);
    if (hit) {
      const gy = hit.point.y;
      if (walk.feet.y > gy + 0.03) { walk.vy -= 9.8 * dt; walk.feet.y = Math.max(gy, walk.feet.y + walk.vy * dt); if (walk.feet.y === gy) walk.vy = 0; }
      else { walk.vy = 0; walk.feet.y += (gy - walk.feet.y) * Math.min(1, dt * 16); }
    } else if (walk.feet.y > -20) { walk.vy -= 9.8 * dt; walk.feet.y += walk.vy * dt; }
  } else { walk.feet.x += dx; walk.feet.z += dz; }
  const bob = Math.sin(performance.now() * 0.009) * 0.012 * clamp(walk.vel.length() / 1.7, 0, 1);
  camera.position.set(walk.feet.x, walk.feet.y + EYE + bob, walk.feet.z);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(walk.pitch, walk.yaw, 0);
}

function setMode(m, { keepCamera } = {}) {
  if (m === mode) return;
  const prev = mode;
  mode = m;
  document.body.dataset.mode = m;
  $$('#modeSeg button').forEach(b => { const on = b.dataset.mode === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const isWalk = m === 'walk';
  $('#walkHint').hidden = !isWalk;
  if (isWalk) { const h = $('#walkHint'); h.style.animation = 'none'; void h.offsetWidth; h.style.animation = ''; }
  $('#crosshair').hidden = !isWalk;
  $('#dpad').hidden = !(isWalk && IS_TOUCH);
  if (isWalk) {
    stopTour();
    orbit.enabled = false;
    if (!collider) buildCollider();
    const p = PRESETS[3];                              // drop into the living room
    setActivePreset(3);
    showCaption('04', p.name);
    flyTo(p, { onDone: syncWalkFromCamera });
  } else {
    if (prev === 'walk') {
      camera.rotation.order = 'XYZ';
      /* orbit target a few metres in front of the walker */
      const d = camera.getWorldDirection(_tmpV).clone();
      orbit.target.copy(camera.position).addScaledVector(d, 4);
      camera.fov = clamp(camera.fov, 38, 60); camera.updateProjectionMatrix();
    }
    if (!tween && !keepCamera) { orbit.enabled = true; orbit.update(); }
    if (keepCamera) { orbit.enabled = !tween; orbit.update(); }
  }
}

/* look controls (mouse drag + touch drag) */
const IS_TOUCH = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const look = { id: null, x: 0, y: 0 };
canvas.addEventListener('pointerdown', e => {
  stopTour();
  if (mode !== 'walk') return;
  if (look.id === null) { look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY; canvas.setPointerCapture?.(e.pointerId); }
});
canvas.addEventListener('pointermove', e => {
  if (mode !== 'walk' || e.pointerId !== look.id || tween) return;
  const k = e.pointerType === 'touch' ? 0.0052 : 0.0034;
  walk.yaw -= (e.clientX - look.x) * k;
  walk.pitch = clamp(walk.pitch - (e.clientY - look.y) * k, -1.35, 1.35);
  look.x = e.clientX; look.y = e.clientY;
});
const endLook = e => { if (e.pointerId === look.id) look.id = null; };
canvas.addEventListener('pointerup', endLook);
canvas.addEventListener('pointercancel', endLook);
canvas.addEventListener('wheel', () => stopTour(), { passive: true });

/* ───────────────────────── 9. FLOORPLAN / GALLERY / HUD ───────────────────────── */

/* Presets bar */
const presetsEl = $('#presets');
PRESETS.forEach((p, i) => {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'preset-btn'; b.title = `${p.name} (${i + 1})`;
  b.innerHTML = `<b>${String(i + 1).padStart(2, '0')}</b><span>${p.name}</span>`;
  b.addEventListener('click', () => goPreset(i));
  presetsEl.appendChild(b);
});
setActivePreset(0);

/* Floorplan */
const PS = 26, PX = x => (x + 1) * PS, PY = z => (3 - z) * PS;
const SVGNS = 'http://www.w3.org/2000/svg';
const el = (name, attrs = {}, parent) => { const n = document.createElementNS(SVGNS, name); for (const k in attrs) n.setAttribute(k, attrs[k]); parent?.appendChild(n); return n; };
let planLevel = 1, youMarker = null;
const planSvg = $('#planSvg');
planSvg.setAttribute('viewBox', `0 0 ${PX(22)} ${PY(-16.7) }`);

function rectAttrs(r) { return { x: PX(r[0]), y: PY(r[3]), width: (r[2] - r[0]) * PS, height: (r[3] - r[1]) * PS }; }

function buildPlan() {
  planSvg.replaceChildren();
  /* site context */
  el('rect', { class: 'ext', ...rectAttrs([-0.8, -16.5, 20.8, 3.2]), rx: 6 }, planSvg);
  /* house shell */
  const shell = el('rect', { class: 'room', ...rectAttrs([0, -11.3, 12.63, 0]), 'fill-opacity': 0.6 }, planSvg);
  shell.setAttribute('style', 'fill:rgba(255,250,240,.35)');
  for (const c of PLAN_CONTEXT[planLevel]) {
    el('rect', { class: c.ext ? 'ext' : 'room', ...rectAttrs(c.rect) }, planSvg);
    const t = el('text', { class: 'lbl', x: PX((c.rect[0] + c.rect[2]) / 2), y: PY((c.rect[1] + c.rect[3]) / 2) + 3 }, planSvg);
    t.textContent = c.label;
  }
  if (planLevel === 1) {
    el('rect', { class: 'water', ...rectAttrs([13.45, -7.35, 15.55, -5.25]) , rx: 3 }, planSvg);   // jacuzzi
    el('rect', { class: 'water', ...rectAttrs([13.0, -16.1, 16.6, -8.6]), rx: 3 }, planSvg);        // pool
  }
  const rooms = ROOMS.filter(r => planLevel === 1 ? r.level === 1 : r.level === 2);
  rooms.forEach(r => {
    const idx = ROOMS.indexOf(r) + 1;
    const g = el('g', { class: 'hot', tabindex: 0, role: 'button', 'aria-label': `Fly to ${r.label}`, 'data-room': r.id }, planSvg);
    const ra = rectAttrs(r.rect);
    el('rect', { class: 'hit', ...ra, rx: 3, ...(r.dashed ? { 'stroke-dasharray': '6 4' } : {}) }, g);
    const cx = ra.x + ra.width / 2, cy = ra.y + ra.height / 2;
    el('circle', { class: 'ring', cx, cy: cy - 8, r: 9 }, g);
    el('circle', { class: 'num', cx, cy: cy - 8, r: 9 }, g);
    el('text', { class: 'numt', x: cx, y: cy - 4.6 }, g).textContent = idx;
    const lines = r.label.split(' & ');
    lines.forEach((ln, i) => { el('text', { class: 'lbl', x: cx, y: cy + 14 + i * 11 }, g).textContent = (i < lines.length - 1 ? ln + ' &' : ln); });
    const go = () => { closeOverlays(); goRoom(r.id); };
    g.addEventListener('click', go);
    g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    g.addEventListener('mouseenter', () => $(`#roomList [data-room="${r.id}"]`)?.classList.add('hover'));
    g.addEventListener('mouseleave', () => $(`#roomList [data-room="${r.id}"]`)?.classList.remove('hover'));
  });
  /* compass + scale */
  const n = el('g', { transform: `translate(${PX(21.2)},${PY(2.4)})` }, planSvg);
  el('path', { d: 'M0 -10 L5 4 L0 1 L-5 4 Z', class: 'north' }, n);
  el('text', { class: 'north', y: 16 }, n).textContent = 'N';
  const sc = el('g', { transform: `translate(${PX(0)},${PY(-16.0)})` }, planSvg);
  el('path', { d: `M0 0 H${5 * PS} M0 -4 V4 M${5 * PS} -4 V4`, stroke: 'currentColor', 'stroke-width': 1.2, fill: 'none', style: 'color:var(--ink-soft)' }, sc);
  el('text', { class: 'lbl', x: 2.5 * PS, y: -8 }, sc).textContent = '5 m';
  youMarker = el('path', { class: 'you', d: 'M0 -9 L6 7 L0 3 L-6 7 Z' }, planSvg);
  youMarker.style.display = 'none';
}
function buildRoomList() {
  const ul = $('#roomList'); ul.replaceChildren();
  ROOMS.forEach((r, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<button type="button" data-room="${r.id}"><b>${i + 1}</b><span>${r.label}<small>${r.sub}</small></span></button>`;
    $('button', li).addEventListener('click', () => { closeOverlays(); goRoom(r.id); });
    ul.appendChild(li);
  });
  $$('#roomList button').forEach(b => {
    b.addEventListener('mouseenter', () => $(`#planSvg [data-room="${b.dataset.room}"]`)?.classList.add('hover'));
    b.addEventListener('mouseleave', () => $(`#planSvg [data-room="${b.dataset.room}"]`)?.classList.remove('hover'));
  });
}
function setLevel(l) {
  planLevel = l;
  $$('#levelSeg button').forEach(b => { const on = +b.dataset.level === l; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  buildPlan();
}
function updateYouMarker() {
  if (!youMarker || $('#planOverlay').hidden) return;
  const p = camera.position;
  const inside = p.x > -1 && p.x < 21 && p.z > -16.7 && p.z < 3.2;
  youMarker.style.display = inside ? '' : 'none';
  if (!inside) return;
  const d = camera.getWorldDirection(_tmpV);
  const ang = Math.atan2(d.x, d.z) * 180 / Math.PI;     // plan is north-up; svg y grows southward
  youMarker.setAttribute('transform', `translate(${PX(p.x)},${PY(p.z)}) rotate(${180 - ang})`);
}

/* Overlays */
let overlayOpen = null;
function openOverlay(name) {
  closeOverlays();
  overlayOpen = name;
  const o = $(name === 'plan' ? '#planOverlay' : '#galleryOverlay');
  o.hidden = false;
  $('#btnPlan').classList.toggle('on', name === 'plan');
  $('#btnGallery').classList.toggle('on', name === 'gallery');
  (o.querySelector('.close-btn') || o).focus?.();
  if (name === 'plan') { setLevel(planLevel); }
  if (name === 'gallery') showStill(galIndex, true);
}
function closeOverlays() {
  overlayOpen = null;
  $('#planOverlay').hidden = true; $('#galleryOverlay').hidden = true;
  $('#btnPlan').classList.remove('on'); $('#btnGallery').classList.remove('on');
}
$$('[data-close]').forEach(b => b.addEventListener('click', closeOverlays));
[$('#planOverlay'), $('#galleryOverlay')].forEach(o => o.addEventListener('pointerdown', e => { if (e.target === o) closeOverlays(); }));
$('#btnPlan').addEventListener('click', () => (overlayOpen === 'plan' ? closeOverlays() : openOverlay('plan')));
$('#btnGallery').addEventListener('click', () => (overlayOpen === 'gallery' ? closeOverlays() : openOverlay('gallery')));
$$('#levelSeg button').forEach(b => b.addEventListener('click', () => setLevel(+b.dataset.level)));

/* Gallery */
let galIndex = 0;
const galImg = $('#galImg');
const thumbs = $('#galThumbs');
GALLERY.forEach((g, i) => {
  const b = document.createElement('button');
  b.type = 'button'; b.setAttribute('aria-label', `Still ${i + 1}: ${g.title}`);
  b.innerHTML = `<img src="${g.src}" alt="" loading="lazy" decoding="async">`;
  b.addEventListener('click', () => showStill(i));
  thumbs.appendChild(b);
});
function showStill(i, immediate = false) {
  galIndex = (i + GALLERY.length) % GALLERY.length;
  const g = GALLERY[galIndex];
  const apply = () => {
    galImg.src = g.src; galImg.alt = `${g.title} — Cycles render`;
    $('#galTitle').textContent = g.title;
    $('#galCaption').textContent = g.cap;
    $('#galCount').textContent = `${String(galIndex + 1).padStart(2, '0')} / ${String(GALLERY.length).padStart(2, '0')}`;
    $$('#galThumbs button').forEach((b, k) => b.classList.toggle('on', k === galIndex));
    galImg.classList.remove('swap');
  };
  if (immediate) { apply(); return; }
  galImg.classList.add('swap');
  setTimeout(apply, 180);
}
$('#galPrev').addEventListener('click', () => showStill(galIndex - 1));
$('#galNext').addEventListener('click', () => showStill(galIndex + 1));
let swipeX = null;
$('#galleryOverlay .gallery-frame').addEventListener('pointerdown', e => { swipeX = e.clientX; });
$('#galleryOverlay .gallery-frame').addEventListener('pointerup', e => {
  if (swipeX !== null && Math.abs(e.clientX - swipeX) > 60) showStill(galIndex + (e.clientX < swipeX ? 1 : -1));
  swipeX = null;
});

/* HUD toggle */
function setHud(visible) {
  document.body.classList.toggle('hud-off', !visible);
  if (!visible) closeOverlays();
}
$('#btnHud').addEventListener('click', () => setHud(false));
$('#hudGhost').addEventListener('click', () => setHud(true));
$('#mastheadBtn').addEventListener('click', () => { if (mode === 'walk') setMode('orbit', { keepCamera: true }); stopTour(); goPreset(0); });

/* Toggles & pills */
$('#swCover').addEventListener('click', () => setCover(!COVER.open));
$('#swSolar').addEventListener('click', () => setSolar(!solar.on));
$$('#cutSeg button').forEach(b => b.addEventListener('click', () => setCutaway(b.dataset.cut)));
$$('#atmSeg button').forEach(b => b.addEventListener('click', () => setAtmosphere(b.dataset.atm)));
$$('#modeSeg button').forEach(b => b.addEventListener('click', () => { if (b.dataset.mode !== 'walk' && mode === 'walk') stopTour(); setMode(b.dataset.mode); }));
$('#btnTour').addEventListener('click', () => (tour.on ? stopTour() : startTour()));

/* D-pad */
$$('#dpad button').forEach(b => {
  const d = b.dataset.d;
  const set = v => { pad[d] = v; b.classList.toggle('down', v); };
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); set(true); });
  ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture'].forEach(ev => b.addEventListener(ev, () => set(false)));
});

/* Keyboard */
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (overlayOpen === 'gallery') {
    if (e.key === 'ArrowRight') { showStill(galIndex + 1); e.preventDefault(); return; }
    if (e.key === 'ArrowLeft') { showStill(galIndex - 1); e.preventDefault(); return; }
  }
  if (e.key === 'Escape') { if (overlayOpen) closeOverlays(); else if (document.body.classList.contains('hud-off')) setHud(true); return; }
  if (e.code === 'KeyH') { setHud(document.body.classList.contains('hud-off')); return; }
  if (overlayOpen) return;
  if (e.code === 'KeyF') { openOverlay('plan'); return; }
  if (e.code === 'KeyG') { openOverlay('gallery'); return; }
  if (e.code === 'KeyT') { tour.on ? stopTour() : startTour(); return; }
  if (/^Digit[1-6]$/.test(e.code)) { goPreset(+e.code.slice(5) - 1); return; }
  if (mode === 'walk') {
    keys.add(e.code);
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

/* Resize */
function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', onResize);
onResize();

/* ───────────────────────── 10. MAIN LOOP ───────────────────────── */

const clock = new THREE.Clock();
let started = false;

function frame() {
  const dt = Math.min(clock.getDelta(), 0.1);
  const t = clock.elapsedTime;

  /* atmosphere transition */
  if (atmT < 1) {
    atmT = Math.min(1, atmT + dt / 2.4);
    lerpAtm(atmNow, atmFrom, atmTo, easeInOut(atmT));
    applyAtmosphere(atmNow);
  }

  /* pool cover slide */
  if (COVER.p !== COVER.target) {
    COVER.p += (COVER.target - COVER.p) * damp(1.6, dt) + Math.sign(COVER.target - COVER.p) * dt * 0.02;
    if (Math.abs(COVER.p - COVER.target) < 0.003) COVER.p = COVER.target;
    applyCover(); updateCoverStatus();
  }

  waterU.uTime.value = t;
  updateSolar(dt, t);

  const flying = updateTween(dt);
  if (!flying) {
    if (mode === 'walk') updateWalk(dt);
    else if (tour.on) updateTourDwell(dt);
    else if (orbit.enabled) orbit.update();
  }

  skyDome.position.copy(camera.position);
  updateYouMarker();
  renderer.render(scene, camera);
  if (!started) { started = true; }
}

/* ───────────────────────── BOOT ───────────────────────── */

async function boot() {
  try {
    const gltf = await loadModel();
    setProgress(0.98, 'Building scene');
    await new Promise(r => requestAnimationFrame(r));
    processModel(gltf);
    await Promise.race([hdrReady, new Promise(r => setTimeout(r, 6000))]);
    applyAtmosphere(atmNow);
    setCutaway('full', { silent: true });
    updateCoverStatus();
    buildPlan(); buildRoomList();
    renderer.setAnimationLoop(frame);
    /* first frames compile shaders; reveal after they are on screen */
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    setProgress(1, 'Ready');
    scheduleCollider();
    setTimeout(() => {
      loaderEl.classList.add('done');
      showCaption('01', PRESETS[0].name);
    }, 350);
  } catch (err) {
    console.error(err);
    renderer.setAnimationLoop(null);
    const msg = $('#loaderError');
    msg.hidden = false;
    msg.textContent = location.protocol === 'file:'
      ? 'The model could not be loaded from a file:// address. Start the local server (START_MAC.command) or host the folder on any web server.'
      : `The model could not be loaded (${err?.message || err}). Check your connection and reload.`;
  }
}
boot();
