import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/meshopt_decoder.module.js';
import { showToast } from './ui.js';
import { bridgeState, sendBridgeCommand, pollBridge, initBridge, renderBridgeUI } from './bridge.js';
import { DEVICES, devMap, SYS, circuitOn, lightOn, kelvinToHex, createCardUI } from './devices.js';
import { createCutaway } from './cutaway.js';
import { buildTechRooms } from './tech_room.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildFurnishing, buildCar, buildRobot, HIDE_NODES } from './furnishing.js';

// ============================================================
// 1. RENDERER, SCENE, CAMERA & CONTROLS (Andon-grade pipeline)
// ============================================================
const canvas = document.getElementById('scene-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.localClippingEnabled = true; // dynamic cutaway walls
renderer.shadowMap.autoUpdate = false; // shadow map is re-rendered only when something that casts shadows changes
const markShadowDirty = () => { renderer.shadowMap.needsUpdate = true; };

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x090e0b);
scene.fog = new THREE.FogExp2(0x090e0b, 0.019);

const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.25, 320);
camera.position.set(25.5, 19.5, -24.5);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.maxPolarAngle = Math.PI * 0.475;
controls.minDistance = 6;
controls.maxDistance = 62;
controls.target.set(7.2, 1.0, -6.2);

// Warm architectural PMREM Environment Map (gives realistic specular depth to wood, glass, water, car)
function buildWarmEnvMap() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const room = new THREE.Mesh(
    new THREE.BoxGeometry(16, 8, 16),
    new THREE.MeshBasicMaterial({ color: 0x2a2520, side: THREE.BackSide })
  );
  room.position.y = 3;
  envScene.add(room);
  const ceil = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 14),
    new THREE.MeshBasicMaterial({ color: 0x6b5c48, side: THREE.DoubleSide })
  );
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = 6.9;
  envScene.add(ceil);
  const skyPatch = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 4),
    new THREE.MeshBasicMaterial({ color: 0x5c7aa8, side: THREE.DoubleSide })
  );
  skyPatch.position.set(0, 4.2, -7.8);
  envScene.add(skyPatch);
  const warmPatch = new THREE.Mesh(
    new THREE.PlaneGeometry(5, 3),
    new THREE.MeshBasicMaterial({ color: 0xffc688, side: THREE.DoubleSide })
  );
  warmPatch.position.set(7.8, 2.5, 0);
  warmPatch.rotation.y = -Math.PI / 2;
  envScene.add(warmPatch);
  const tex = pmrem.fromScene(envScene, 0.04).texture;
  pmrem.dispose();
  return tex;
}
scene.environment = buildWarmEnvMap();
scene.environmentIntensity = 0.65;

// Sky Dome (smooth atmospheric gradient blended with FogExp2)
const skyUniforms = {
  uTop:     { value: new THREE.Color(0x070b14) },
  uHorizon: { value: new THREE.Color(0x111a18) },
  uGround:  { value: new THREE.Color(0x070b08) },
};
const skyMesh = new THREE.Mesh(
  new THREE.SphereGeometry(240, 32, 20),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 col = h >= 0.0
          ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.52))
          : mix(uHorizon, uGround, pow(clamp(-h * 3.5, 0.0, 1.0), 0.7));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
scene.add(skyMesh);

// ============================================================
// 2. PBR TEXTURE LOADER (Poly Haven CC0 1K JPEG sets)
// ============================================================
const texLoader = new THREE.TextureLoader();
function loadPBRSet(folder, repeatX, repeatY, useColor = true) {
  const prep = (url, isColor) => {
    const t = texLoader.load(url, () => requestRender());
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.anisotropy = 4;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return {
    map: useColor ? prep(`./textures/${folder}/color.jpg`, true) : null,
    normalMap: prep(`./textures/${folder}/normal.jpg`, false),
    roughnessMap: prep(`./textures/${folder}/roughness.jpg`, false),
    aoMap: prep(`./textures/${folder}/ao.jpg`, false),
  };
}

const grassPBR = loadPBRSet('leafy_grass', 14, 14, true);
const meadowPBR = loadPBRSet('leafy_grass', 64, 64, true);
const woodPBR = loadPBRSet('wood_floor_worn', 6, 6, false);
const plasterPBR = loadPBRSet('painted_plaster_wall', 6, 6, false);
const concretePBR = loadPBRSet('concrete_floor_worn_001', 8, 8, false);
const tilesPBR = loadPBRSet('grey_tiles', 8, 8, false);
const mudPBR = loadPBRSet('brown_mud', 4, 4, true);

// Seamless Extended Meadow Disc (eliminates any floating green square edge!)
const extendedMeadowMat = new THREE.MeshStandardMaterial({
  map: meadowPBR.map,
  normalMap: meadowPBR.normalMap,
  normalScale: new THREE.Vector2(0.85, 0.85),
  roughnessMap: meadowPBR.roughnessMap,
  roughness: 0.96,
  metalness: 0.0,
  color: new THREE.Color(0x566942),
  envMapIntensity: 0.28,
});
const extendedMeadow = new THREE.Mesh(new THREE.CircleGeometry(155, 72), extendedMeadowMat);
extendedMeadow.rotation.x = -Math.PI / 2;
extendedMeadow.position.set(6, -2.55, -2);
extendedMeadow.receiveShadow = true;
scene.add(extendedMeadow);

// ============================================================
// 3. LIGHTING RIG — ONE shadow-casting sun, everything else is shadow-free
// ============================================================
const hemiLight = new THREE.HemisphereLight(0x4c638a, 0x161b12, 0.34);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0x9ab4e8, 0.72);
sunLight.position.set(26, 30, -18);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 100;
const sd = 22;
sunLight.shadow.camera.left = -sd;
sunLight.shadow.camera.right = sd;
sunLight.shadow.camera.top = sd;
sunLight.shadow.camera.bottom = -sd;
sunLight.shadow.bias = -0.0006;
sunLight.shadow.normalBias = 0.03;
sunLight.target.position.set(8, 0, -6);
scene.add(sunLight, sunLight.target);

function makeRoomLight(color, dist, pos) {
  const l = new THREE.PointLight(color, 0, dist, 1.75);
  l.position.set(...pos);
  l.castShadow = false; // shadow-casting point lights = 6 extra scene passes each. Never.
  scene.add(l);
  return l;
}
// glTF Y-up coordinates: x = Blender X, y = Blender Z, z = -Blender Y
const roomLights = {
  living:     makeRoomLight(0xffb563, 12.5, [3.5, 2.15, -8.8]),
  dining:     makeRoomLight(0xffb86b, 11.0, [9.6, 2.15, -6.0]),
  kitchen:    makeRoomLight(0xffc982, 10.5, [9.2, 2.10, -2.6]),
  guest:      makeRoomLight(0xffae5e,  9.0, [1.6, 2.05, -3.2]),
  master:     makeRoomLight(0xffb86b, 12.0, [9.5, 5.10, -6.6]),
  study:      makeRoomLight(0xffc478, 10.0, [5.4, 5.05, -9.6]),
  bath2np:    makeRoomLight(0xffd9aa,  8.5, [1.6, 5.00, -3.6]),
  bedroom2:   makeRoomLight(0xffb060,  8.5, [1.6, 5.00, -8.5]),
  fireplace:  makeRoomLight(0xff6b22,  7.5, [6.3, 0.78, -10.35]),
  garage:     makeRoomLight(0xffe0b2, 11.5, [12.6, -0.75, 3.0]),
  entrance:   makeRoomLight(0xffb463,  9.0, [8.4, -0.60, -3.0]),
  tech:       makeRoomLight(0xd5e6ff,  8.0, [13.5, -0.9, -5.3]),
  pool:       makeRoomLight(0x2cd8ff, 14.0, [16.0, 0.45, -13.2]),
  jacuzzi:    makeRoomLight(0x42e8ff,  8.5, [14.1, 0.75, -2.1]),
};
const bollardLights = [
  makeRoomLight(0xffaa52, 10.0, [6.5, -1.0, 4.5]),
  makeRoomLight(0xffaa52, 12.0, [8.0, 0.85, -14.2]),
];
const POOL_COL = new THREE.Color(0x2cd8ff), JAC_COL = new THREE.Color(0x42e8ff);

// ============================================================
// 4. MOODS / SCENES  (Morning · Day · Evening · Movie · Away)
// ============================================================
const MOODS = {
  evening: {
    bg: 0x0b120e, top: 0x070d17, horizon: 0x121d18, ground: 0x090e0b, fog: 0x0b120e, fogDens: 0.0145,
    sunPos: [26, 28, -18], sunCol: 0x9bb8eb, sunInt: 1.05, hemiSky: 0x6280ad, hemiGnd: 0x242e1d, hemiInt: 0.54,
    exposure: 1.24, envInt: 0.72, grassTint: 0x768f59, intMult: 1.48, poolMult: 1.35, bollardMult: 1.45, emWarm: 4.4, emPool: 4.8,
    solarKw: 0.4, batSoc: 88, kelvin: 2700, bright: 1,
    overrides: { living: true, dining: true, kitchen: true, guest: true, fireplace: true, master: true, bedroom2: true, study: true, bath2np: true, entrance: true, tech: true, garage: true, bollards: true, pool: true, jacuzzi: true, tv: false },
  },
  movie: {
    bg: 0x05070a, top: 0x03050a, horizon: 0x080d14, ground: 0x050706, fog: 0x05070a, fogDens: 0.021,
    sunPos: [-18, 22, 16], sunCol: 0x5c7ab8, sunInt: 0.35, hemiSky: 0x2d3f63, hemiGnd: 0x0f120d, hemiInt: 0.22,
    exposure: 1.15, envInt: 0.42, grassTint: 0x455635, intMult: 0.65, poolMult: 1.35, bollardMult: 0.9, emWarm: 2.2, emPool: 4.8,
    solarKw: 0.0, batSoc: 82, kelvin: 2200, bright: 0.7,
    overrides: { living: false, dining: false, kitchen: false, guest: false, fireplace: true, master: false, bedroom2: false, study: false, bath2np: false, entrance: false, tech: true, garage: false, bollards: true, pool: true, jacuzzi: true, tv: true },
  },
  day: {
    bg: 0x131a1f, top: 0x203a61, horizon: 0x4b6378, ground: 0x1a2119, fog: 0x1a242b, fogDens: 0.011,
    sunPos: [24, 34, -22], sunCol: 0xfff5e4, sunInt: 1.85, hemiSky: 0x9ec0e8, hemiGnd: 0x3b4532, hemiInt: 0.68,
    exposure: 1.08, envInt: 0.85, grassTint: 0x6d8252, intMult: 0.85, poolMult: 0.55, bollardMult: 0.35, emWarm: 2.2, emPool: 1.8,
    solarKw: 5.8, batSoc: 96, kelvin: 4500, bright: 1,
    overrides: { living: true, dining: true, kitchen: true, guest: false, fireplace: false, master: false, bedroom2: false, study: true, bath2np: true, entrance: true, tech: true, garage: false, bollards: false, pool: false, jacuzzi: false, tv: false },
  },
  morning: {
    bg: 0x25394f, top: 0x4580c7, horizon: 0xe6d4be, ground: 0x3f5238, fog: 0x99b1c2, fogDens: 0.0072,
    sunPos: [-26, 22, -22], sunCol: 0xffe2b5, sunInt: 2.45, hemiSky: 0xcfe4ff, hemiGnd: 0x4a593d, hemiInt: 0.85,
    exposure: 1.05, envInt: 0.95, grassTint: 0x778c58, intMult: 0.28, poolMult: 0.35, bollardMult: 0.0, emWarm: 0.8, emPool: 1.2,
    solarKw: 6.4, batSoc: 79, kelvin: 3500, bright: 1,
    overrides: { living: false, dining: false, kitchen: true, guest: false, fireplace: false, master: false, bedroom2: false, study: false, bath2np: false, entrance: false, tech: true, garage: false, bollards: false, pool: false, jacuzzi: false, tv: false },
  },
  away: {
    bg: 0x070a0d, top: 0x04070d, horizon: 0x0b1115, ground: 0x050706, fog: 0x070a0d, fogDens: 0.0175,
    sunPos: [-22, 24, 18], sunCol: 0x4f6aa0, sunInt: 0.45, hemiSky: 0x33466b, hemiGnd: 0x10140e, hemiInt: 0.28,
    exposure: 1.18, envInt: 0.45, grassTint: 0x4a5c38, intMult: 1.0, poolMult: 0.6, bollardMult: 0.8, emWarm: 0.4, emPool: 1.0,
    solarKw: 0.2, batSoc: 91, kelvin: 2700, bright: 0.5,
    overrides: { living: false, dining: false, kitchen: false, guest: false, fireplace: false, master: false, bedroom2: false, study: false, bath2np: false, entrance: true, tech: false, garage: false, bollards: true, pool: false, jacuzzi: false, tv: false, garageDoor: false, roborock: false },
  },
};

let currentMood = 'evening';
let currentFloor = '1np';
const emissiveMats = { warm: [], fire: [], pool: [], jacuzzi: [], screen: [] };
const groups = {};
let garageDoorMeshes = [];
let garageDoorOpenFrac = 0;
let roborockObj = null;
let roborockPhase = 0;
let glowRefs = {};
let furnRefs = null, techRefs = null;
let cutaway = null;
let poolEnclosure = [];
let poolCoverFrac = 0;
let valveFrac = 0;
let lawnMesh = null, lawnMaterial = null, villaRoot = null, landGroup = null;
let sceneReady = false;
const pickables = [];        // Object3D (or Groups) carrying userData.dev
let basementGround = null;

// ============================================================
// 5. CAMERA PRESETS, FLOOR SELECTION & SMOOTH TRANSITIONS
// ============================================================
// Cameras sit on the SW side (+X, -Z): W & S walls face the camera -> stubs; N & E walls stay full height.
const CAM_VIEWS = {
  exterior:   { pos: [30.0, 15.2, -27.0], tgt: [9.0, 2.0, -7.5],   floor: 'exterior' },
  '2np':      { pos: [25.5, 20.5, -24.5], tgt: [7.4, 3.6, -6.8],   floor: '2np' },
  '1np':      { pos: [28.2, 21.2, -27.2], tgt: [8.2, 0.8, -7.2],   floor: '1np' },
  '1pp':      { pos: [27.0, 15.5, -21.0], tgt: [11.0, -2.2, -3.5], floor: '1pp' },
  tech:       { pos: [19.8,  8.6, -12.6], tgt: [13.4, -2.2, -5.7], floor: '1pp' },
  pool:       { pos: [26.0, 10.5, -23.5], tgt: [15.5, 0.4, -12.8], floor: 'exterior' },
  entrance:   { pos: [21.5, 10.5,  19.5], tgt: [8.5, 0.2,  1.2],   floor: 'exterior' },
  greenroof:  { pos: [25.0,  9.5,  -4.5], tgt: [13.5, 1.2, -4.5],  floor: 'exterior' },
};

const FLOOR_RULES = {
  exterior: { hide: [] },
  '2np':    { hide: ['Group_Roof', 'Group_Solar'] },
  '1np':    { hide: ['Group_Roof', 'Group_Solar', 'Floor_2NP'] },
  '1pp':    { hide: ['Group_Roof', 'Group_Solar', 'Floor_2NP', 'Floor_1NP', 'Group_GreenRoof'] },
};

let camAnim = null;
const _p1 = new THREE.Vector3(), _g1 = new THREE.Vector3();
function flyTo(pos, tgt, dur = 800) {
  camAnim = {
    t0: performance.now(), dur,
    p0: camera.position.clone(), p1: _p1.set(...pos).clone(),
    g0: controls.target.clone(), g1: _g1.set(...tgt).clone(),
  };
  requestRender();
}

function setFloor(floor, moveCam = true) {
  currentFloor = floor;
  markShadowDirty();
  const rule = FLOOR_RULES[floor] || FLOOR_RULES.exterior;
  for (const name in groups) groups[name].visible = !rule.hide.includes(name);
  const basement = floor === '1pp';
  if (lawnMesh) lawnMesh.visible = !basement;
  extendedMeadow.visible = !basement;
  if (landGroup) landGroup.visible = !basement;
  if (basementGround) basementGround.visible = basement;
  if (cutaway) cutaway.setMode(floor);
  document.querySelectorAll('#floor-bar .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.floor === floor));
  if (moveCam) {
    const v = CAM_VIEWS[floor];
    if (v) flyTo(v.pos, v.tgt);
  }
  requestRender();
}
function setView(key, animate = true) {
  const v = CAM_VIEWS[key];
  if (!v) return;
  setFloor(v.floor, false);
  document.querySelectorAll('.focus-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === key));
  if (animate) flyTo(v.pos, v.tgt);
  else { camAnim = null; camera.position.set(...v.pos); controls.target.set(...v.tgt); controls.update(); if (cutaway) cutaway.update(camera, controls, true); }
  requestRender();
}

// ---- lighting application (cheap: ~16 lights, no allocations besides colour sets) --------------
const _c = new THREE.Color();
function applyLighting() {
  const m = MOODS[currentMood];
  markShadowDirty();
  scene.background.setHex(m.bg);
  skyUniforms.uTop.value.setHex(m.top);
  skyUniforms.uHorizon.value.setHex(m.horizon);
  skyUniforms.uGround.value.setHex(m.ground);
  scene.fog.color.setHex(m.fog);
  scene.fog.density = m.fogDens;
  sunLight.position.set(...m.sunPos);
  sunLight.color.setHex(m.sunCol);
  sunLight.intensity = m.sunInt;
  hemiLight.color.setHex(m.hemiSky);
  hemiLight.groundColor.setHex(m.hemiGnd);
  hemiLight.intensity = m.hemiInt;
  renderer.toneMappingExposure = m.exposure;
  scene.environmentIntensity = m.envInt;
  extendedMeadowMat.color.setHex(m.grassTint);
  if (lawnMaterial) lawnMaterial.color.setHex(m.grassTint);

  let warmSum = 0, warmN = 0;
  for (const d of DEVICES) {
    const l = roomLights[d.id];
    if (!l) continue;
    const on = lightOn(d);
    let mult = m.intMult;
    if (d.id === 'pool' || d.id === 'jacuzzi') mult = m.poolMult;
    l.intensity = on ? d.base * d.bright * mult : 0;
    if (d.cat === 'light') {
      if (d.id !== 'fireplace') l.color.setHex(kelvinToHex(d.kelvin));
      if (on) { warmSum += d.bright; warmN++; }
    } else l.color.copy(d.id === 'pool' ? POOL_COL : JAC_COL);
    const gl = glowRefs[d.id];
    if (gl) for (const g of gl) {
      g.mat.opacity = on ? Math.min(0.6, 0.34 * d.bright * Math.min(1.6, m.intMult + 0.3)) : 0;
      if (d.cat === 'light' && d.id !== 'fireplace') g.mat.color.setHex(kelvinToHex(d.kelvin));
    }
  }
  const bol = devMap.bollards;
  const bolOn = lightOn(bol);
  bollardLights.forEach((bl) => { bl.intensity = bolOn ? bol.base * bol.bright * m.bollardMult : 0; bl.color.setHex(kelvinToHex(bol.kelvin)); });
  const warmFactor = warmN ? Math.min(1.3, warmSum / warmN) : 0;
  emissiveMats.warm.forEach((mat) => { mat.emissiveIntensity = warmN || bolOn ? Math.max(0.5, m.emWarm * warmFactor) : 0.08; });
  emissiveMats.fire.forEach((mat) => { mat.emissiveIntensity = lightOn(devMap.fireplace) ? Math.max(1.6, m.emWarm * 1.4) : 0.0; });
  const poolOn = lightOn(devMap.pool), jacOn = lightOn(devMap.jacuzzi);
  emissiveMats.pool.forEach((mat) => { mat.emissiveIntensity = poolOn ? m.emPool : 0.05; });
  emissiveMats.jacuzzi.forEach((mat) => { mat.emissiveIntensity = jacOn ? m.emPool : 0.05; });
  if (furnRefs && furnRefs.cyanMat) furnRefs.cyanMat.emissiveIntensity = poolOn || jacOn ? 3.5 : 0.1;
  emissiveMats.screen.forEach((mat) => {
    mat.emissive.setHex(devMap.tv.on ? 0x3f7eff : 0x0b0e14);
    mat.emissiveIntensity = devMap.tv.on ? 2.8 : 0.15;
  });
  if (techRefs) {
    const sh = SYS.valve.open;
    techRefs.valveLeverMat.emissive.setHex(sh ? 0x2fe36f : 0xff3030);
    techRefs.hpDial.emissiveIntensity = devMap.heatpump.on ? 3 : 0.2;
    techRefs.boilerLed.emissiveIntensity = SYS.boiler.boost ? 4 : 1.2;
    techRefs.phLed.emissiveIntensity = techRefs.orpLed.emissiveIntensity = devMap.poolTech.on ? 3 : 0.2;
    techRefs.dinLeds.forEach((mt, i) => { const c = ['1PP', '1NP', '2NP', 'Garden', 'Pool'][i]; mt.emissive.setHex(SYS.panel.circuits[c] ? 0x45e07a : 0xff4040); });
  }
  // energy readouts
  const solar = Math.max(0, m.solarKw);
  SYS.solar.kw = solar; SYS.solar.soc = m.batSoc;
  const kwEl = document.getElementById('solar-kw'), socEl = document.getElementById('bat-soc');
  if (kwEl) kwEl.textContent = solar.toFixed(1) + ' kW';
  if (socEl) socEl.textContent = m.batSoc + '%';
  updateUIState();
  requestRender();
}

function setMood(mood) {
  const m = MOODS[mood];
  if (!m) return;
  currentMood = mood;
  for (const [id, val] of Object.entries(m.overrides)) if (devMap[id]) devMap[id].on = val;
  for (const d of DEVICES) if (d.cat === 'light') { d.kelvin = m.kelvin; d.bright = d.id === 'bollards' ? 1 : m.bright; }
  if (mood === 'away') { SYS.pool.cover = true; SYS.ev.charging = false; SYS.jacuzzi.jets = false; }
  document.querySelectorAll('#mood-bar .mood-btn').forEach((b) => b.classList.toggle('active', b.dataset.mood === mood));
  applyLighting();
}

// ============================================================
// 6. LOAD VILLA GLB + UPGRADE MATERIALS WITH POLY HAVEN PBR
// ============================================================
const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const loaderEl = document.getElementById('loader');
const loaderSub = document.getElementById('loader-sub');
function upgradeMaterial(mat) {
  if (!mat || !mat.isMeshStandardMaterial) return;
  const n = mat.name || '';
  if (n === 'Mat_Lawn') {
    mat.map = grassPBR.map;
    mat.normalMap = grassPBR.normalMap;
    mat.normalScale = new THREE.Vector2(0.9, 0.9);
    mat.roughnessMap = grassPBR.roughnessMap;
    mat.roughness = 0.95;
    mat.metalness = 0.0;
    mat.color.setHex(0x566942);
    mat.envMapIntensity = 0.28;
    lawnMaterial = mat;
    mat.needsUpdate = true;
  } else if (n === 'Mat_Oak_Floor') {
    mat.normalMap = woodPBR.normalMap;
    mat.normalScale = new THREE.Vector2(0.35, 0.35);
    mat.roughnessMap = woodPBR.roughnessMap;
    mat.roughness = 0.42;
    mat.envMapIntensity = 0.85;
    mat.needsUpdate = true;
  } else if (n === 'Mat_Plaster_Int' || n === 'Mat_Plaster_Ext') {
    mat.normalMap = plasterPBR.normalMap;
    mat.normalScale = new THREE.Vector2(0.22, 0.22);
    mat.roughness = 0.86;
    mat.envMapIntensity = 0.4;
    mat.needsUpdate = true;
  } else if (n === 'Mat_Concrete' || n === 'Mat_Concrete_Light') {
    mat.normalMap = concretePBR.normalMap;
    mat.normalScale = new THREE.Vector2(0.45, 0.45);
    mat.roughness = 0.82;
    mat.needsUpdate = true;
  } else if (n === 'Mat_Tile_Light' || n === 'Mat_Bath_Green') {
    mat.normalMap = tilesPBR.normalMap;
    mat.normalScale = new THREE.Vector2(0.3, 0.3);
    mat.roughness = 0.36;
    mat.envMapIntensity = 0.9;
    mat.needsUpdate = true;
  } else if (n === 'Mat_Glass' || n === 'Mat_Polycarbonate') {
    mat.roughness = 0.08;
    mat.metalness = 0.05;
    mat.envMapIntensity = 1.4;
    mat.needsUpdate = true;
  } else if (n === 'Mat_Pool_Water') {
    mat.roughness = 0.06;
    mat.metalness = 0.08;
    mat.envMapIntensity = 1.6;
    mat.needsUpdate = true;
  } else if (n === 'Mat_Emissive_Warm') {
    mat.emissive = new THREE.Color(0xffb563);
    mat.emissiveIntensity = 3.8;
    emissiveMats.warm.push(mat);
  } else if (n === 'Mat_Fire_Glow') {
    mat.emissive = new THREE.Color(0xff6b22);
    mat.emissiveIntensity = 4.5;
    emissiveMats.fire.push(mat);
  } else if (n === 'Mat_Pool_LED') {
    mat.emissive = new THREE.Color(0x2cd8ff);
    mat.emissiveIntensity = 4.5;
    emissiveMats.pool.push(mat);
  } else if (n === 'Mat_Jacuzzi_LED') {
    mat.emissive = new THREE.Color(0x42e8ff);
    mat.emissiveIntensity = 4.5;
    emissiveMats.jacuzzi.push(mat);
  } else if (n === 'Mat_Screen') {
    mat.emissive = new THREE.Color(0x0b0e14);
    mat.emissiveIntensity = 0.15;
    emissiveMats.screen.push(mat);
  }
}

// Raycast helper to plant trees/shrubs cleanly onto TERRAIN_Lawn surface
const downRay = new THREE.Raycaster();
const downDir = new THREE.Vector3(0, -1, 0);
const _o = new THREE.Vector3();
function groundYAt(x, z, fallback = -0.3) {
  if (!lawnMesh) return fallback;
  downRay.set(_o.set(x, 22, z), downDir);
  const hits = downRay.intersectObject(lawnMesh, false);
  return hits.length > 0 ? hits[0].point.y : fallback;
}

// ============================================================
// 7. LANDSCAPING, CAR & ROBOROCK (Safari-safe GLBs) + FURNISHING + TECH ROOMS
// ============================================================
// Collapse a many-mesh GLB (car: 58 meshes, roborock: 120) into one mesh per material -> far fewer draw calls.
function mergeByMaterial(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || Array.isArray(o.material)) return;
    const g = o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    for (const k of ['position', 'normal', 'uv']) {
      const a = g.attributes[k];
      if (a && !(a.array instanceof Float32Array)) { // quantised (meshopt) attributes -> Float32 so they can be merged
        const f = new Float32Array(a.count * a.itemSize);
        for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = [a.getX, a.getY, a.getZ, a.getW][c].call(a, i);
        g.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize));
      }
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const ng = g;
    const key = o.material.uuid + (ng.index ? 'i' : 'n');
    if (!buckets.has(key)) buckets.set(key, { mat: o.material, geos: [] });
    buckets.get(key).geos.push(ng);
  });
  const out = new THREE.Group();
  for (const { mat, geos } of buckets.values()) {
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const m = new THREE.Mesh(merged, mat); m.castShadow = true; m.receiveShadow = true; out.add(m);
  }
  return out;
}

async function populateAssets() {
  landGroup = new THREE.Group();
  landGroup.name = 'Group_Landscaping';
  scene.add(landGroup);

  const loadModel = (file) => new Promise((resolve) => {
    gltfLoader.load(`./models/${file}`, (g) => {
      g.scene.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
          if (o.material && o.material.isMeshStandardMaterial) o.material.envMapIntensity = 0.45;
        }
      });
      resolve(g.scene);
    }, undefined, () => resolve(null));
  });

  const [olive, spread, leafy, fern, hosta, grass, bloom] = await Promise.all([
    loadModel('tree_olive.glb'), loadModel('tree_spread.glb'), loadModel('shrub_leafy.glb'), loadModel('shrub_fern.glb'),
    loadModel('shrub_hosta.glb'), loadModel('shrub_grass.glb'), loadModel('shrub_bloom.glb'),
  ]);

  function placeClone(proto, x, z, scale = 1, rotY = 0, yOff = -0.04, parent = landGroup) {
    if (!proto) return null;
    const c = proto.clone(true);
    c.position.set(x, groundYAt(x, z, -0.4) + yOff, z);
    c.scale.setScalar(scale);
    c.rotation.y = rotY;
    parent.add(c);
    return c;
  }
  const trees = [
    [olive, -6.5, -4.0, 1.35, 0.4], [spread, -5.8, -14.8, 1.25, 1.8], [olive, -4.5, 6.8, 1.20, 2.5], [spread, 1.2, 14.2, 1.15, 0.9],
    [olive, 21.8, 4.5, 1.30, 1.2], [spread, 22.8, -6.8, 1.35, 3.1], [olive, 22.5, -18.5, 1.25, 4.2], [spread, 4.2, -20.8, 1.18, 2.1],
    [olive, -9.5, -10.5, 1.45, 5.0], [spread, 19.5, 12.5, 1.22, 0.7],
  ];
  for (const [proto, x, z, sc, ry] of trees) placeClone(proto, x, z, sc, ry, -0.08);
  const shrubs = [
    [leafy, -1.2, -2.0, 0.95, 0.3], [fern, -1.1, -3.6, 1.05, 1.1], [hosta, -1.1, -5.1, 1.1, 2.0], [leafy, -1.2, -6.8, 1.00, 0.8],
    [bloom, -1.0, -8.2, 1.15, 1.7], [grass, -1.2, -9.8, 1.1, 0.4], [hosta, -1.1, -11.2, 1.0, 2.4],
    [grass, 1.3, 2.4, 1.05, 0.5], [fern, 3.1, 3.1, 0.95, 1.8], [leafy, 1.8, 10.6, 1.1, 0.9], [hosta, 3.5, 10.7, 1.05, 2.2],
    [bloom, 5.2, 10.6, 1.1, 1.3], [leafy, 6.5, 10.5, 0.95, 3.0],
    [leafy, 16.8, 5.5, 1.05, 0.6], [grass, 16.8, 2.2, 1.1, 1.5], [fern, 16.9, -1.2, 1.05, 2.7], [hosta, 16.8, -4.6, 1.05, 0.9], [bloom, 16.9, -7.2, 1.1, 1.9],
    [grass, 19.2, -10.5, 1.15, 0.3], [leafy, 19.3, -13.0, 1.1, 1.7], [fern, 19.2, -15.5, 1.1, 2.9], [hosta, 16.5, -18.3, 1.15, 0.8], [bloom, 14.5, -18.2, 1.1, 2.1],
    [grass, 1.5, -15.8, 1.05, 0.4], [hosta, 4.2, -16.0, 1.1, 1.6], [bloom, 7.5, -16.1, 1.15, 2.5], [fern, 10.2, -15.9, 1.05, 0.9], [leafy, -0.5, -14.8, 1.0, 1.4],
  ];
  for (const [proto, x, z, sc, ry] of shrubs) placeClone(proto, x, z, sc, ry, -0.05);

  // bake all trees/shrubs into one mesh per material (~170 draw calls -> a dozen)
  const bakedLand = mergeByMaterial(landGroup);
  landGroup.clear();
  bakedLand.children.slice().forEach((c) => landGroup.add(c));

  // Procedural EV in the garage bay (x 9.6..15.6, z 1.05..7.4) and Roborock in the living room
  const carInst = buildCar();
  carInst.position.set(12.75, -2.70, 3.4);
  carInst.userData.dev = 'ev';
  pickables.push(carInst);
  (groups['Floor_1PP'] || scene).add(carInst);
  roborockObj = buildRobot();
  roborockObj.position.set(5.1, 0.015, -7.8);
  roborockObj.userData.dev = 'roborock';
  pickables.push(roborockObj);
  (groups['Floor_1NP'] || scene).add(roborockObj);

  // Real CC0 Poly Haven furniture + procedural millwork (merged), then the LiDAR tech rooms
  loaderSub.textContent = 'Furnishing rooms…';
  const furn = await buildFurnishing({
    gltfLoader, scene, floors: { Floor_1NP: groups.Floor_1NP, Floor_2NP: groups.Floor_2NP, Floor_1PP: groups.Floor_1PP },
    registerWarm: (mat) => emissiveMats.warm.push(mat),
  });
  furnRefs = furn.refs;
  furn.pickables.forEach((p) => pickables.push(p));
  glowRefs = furnRefs.glows;
  const tech = buildTechRooms(groups.Floor_1PP || scene);
  techRefs = tech.refs;
  tech.pickables.forEach((p) => pickables.push(p));

  // cache everything the render loop needs (no traverse in animate)
  sceneReady = true;
  markShadowDirty();
  applyLighting();
  requestRender();
}

basementGround = new THREE.Mesh(new THREE.CircleGeometry(60, 48), new THREE.MeshStandardMaterial({ color: 0x1b1d1b, roughness: 0.95 }));
basementGround.rotation.x = -Math.PI / 2;
basementGround.position.set(8, -3.06, -4);
basementGround.receiveShadow = true;
basementGround.visible = false;
scene.add(basementGround);

// pickable villa meshes by node name -> device id
function nameDev(name, pt) {
  if (name === '1PP_WG_N_door' || name === '1PP_WG_N_slats') return 'garageDoor';
  if (name.startsWith('POOL_Water') || name.startsWith('POOL_LED') || name.startsWith('POOL_Enclosure')) return 'pool';
  if (name.startsWith('GREENROOF_Jacuzzi')) return 'jacuzzi';
  if (name === '1NP_Fireplace_Wall') return pt && pt.y > 0.95 ? 'tv' : 'fireplace';
  if (name.startsWith('SOLAR_')) return 'panel';
  if (name.startsWith('1PP_Entrance_Door')) return 'entrance';
  if (name.startsWith('TERRAIN_Bollard')) return 'bollards';
  return null;
}

gltfLoader.load(
  './villa_v4_luxury.glb',
  (gltf) => {
    villaRoot = gltf.scene;
    villaRoot.traverse((obj) => {
      if (obj.name && (obj.name.startsWith('Floor_') || obj.name.startsWith('Group_'))) groups[obj.name] = obj;
      if (obj.name === 'TERRAIN_Lawn') lawnMesh = obj;
      if (obj.name === '1PP_WG_N_door' || obj.name === '1PP_WG_N_slats') garageDoorMeshes.push({ obj, baseY: obj.position.y });
      if (obj.name === 'POOL_Enclosure_Polycarbonate' || obj.name === 'POOL_Enclosure_Ribs') poolEnclosure.push(obj);
      if (obj.isMesh) {
        const isGlass = obj.name.includes('Glass') || obj.name.includes('Water') || obj.name.includes('Polycarbonate');
        obj.castShadow = !isGlass && !obj.name.includes('Lawn');
        obj.receiveShadow = true;
        if (Array.isArray(obj.material)) obj.material.forEach(upgradeMaterial);
        else upgradeMaterial(obj.material);
      }
    });
    // replace placeholders by the detailed LiDAR-based equipment
    HIDE_NODES.forEach((n) => { const o = villaRoot.getObjectByName(n); if (o) o.visible = false; });
    scene.add(villaRoot);
    villaRoot.updateMatrixWorld(true);
    // pool enclosure slides along its tracks (scale about the parked end)
    poolEnclosure.forEach((o) => { o.userData.z0 = -17.4; });

    cutaway = createCutaway(villaRoot);
    setFloor('1np', false);
    camera.position.set(...CAM_VIEWS['1np'].pos);
    controls.target.set(...CAM_VIEWS['1np'].tgt);
    controls.update();
    cutaway.update(camera, controls, true);
    applyLighting();

    loaderSub.textContent = 'Planting garden, furnishing rooms & wiring devices…';
    populateAssets().then(() => {
      loaderEl.classList.add('done');
      setTimeout(() => { loaderEl.style.display = 'none'; }, 480);
    }).catch((e) => { console.error(e); loaderSub.textContent = 'Asset error: ' + (e?.message || e); });
  },
  (xhr) => {
    if (xhr.total) loaderSub.textContent = `Loading Villa Hošťálková… ${Math.min(99, Math.round((xhr.loaded / xhr.total) * 100))}%`;
  },
  (err) => { loaderSub.textContent = 'Failed to load 3D model: ' + (err?.message || err); }
);

// ============================================================
// 8. HOVER HIGHLIGHT + CLICK-TO-OPEN POPOVER (hover never changes state)
// ============================================================
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let pointerDownPos = null;
let dragging = false;
let lastMoveT = 0;
let hoverObj = null;
const hoverBox = new THREE.Box3Helper(new THREE.Box3(), 0x9fefff);
hoverBox.visible = false;
hoverBox.material.depthTest = false;
hoverBox.renderOrder = 10;
scene.add(hoverBox);

function visibleDeep(o) { for (; o; o = o.parent) if (!o.visible) return false; return true; }
function devOf(o) { for (; o; o = o.parent) if (o.userData && o.userData.dev) return o; return null; }
function setNdc(e) { ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1); raycaster.setFromCamera(ndc, camera); }
function firstValid(hits) {
  for (const h of hits) {
    if (!visibleDeep(h.object)) continue;
    if (cutaway && cutaway.isHitClipped(h.object, h.point)) continue;
    return h;
  }
  return null;
}

function zoneFromHitPoint(p) {
  const { x, y, z } = p;
  if (x >= 13.9 && z <= -9.4 && y < 1.2) return 'pool';
  if (x >= 12.2 && z >= -3.3 && z <= -0.6 && y > -0.2) return 'jacuzzi';
  if (y < -0.5) {
    if (x >= 11.45 && z <= -3.7 && z >= -9.4) return 'tech';
    if (x >= 9.2 && z >= 0.9) return 'garage';
    if (x < 11.45 && z <= -0.6) return 'entrance';
    return 'garage';
  }
  if (y >= 2.9 && x < 12.4 && z > -12.2 && z < -0.5) {
    if (x >= 7.5) return 'master';
    if (z < -6.1) return x >= 3.7 ? 'study' : 'bedroom2';
    return 'bath2np';
  }
  if (x > -0.4 && x < 12.4 && z > -12.2 && z < -0.5 && y < 3.0) {
    if (x < 7.2 && z <= -6.2) return 'living';
    if (x >= 7.2 && z <= -4.6) return 'dining';
    if (x >= 7.2) return 'kitchen';
    if (x < 3.6) return 'guest';
    return 'living';
  }
  return 'bollards';
}

// Returns {dev, obj} for the nearest valid hit. `full` also raycasts the villa shell (used on click and to verify un-occluded hover).
function pick(e, full) {
  setNdc(e);
  const ph = firstValid(raycaster.intersectObjects(pickables, true));
  let villaHit = null;
  if (villaRoot && (full || ph)) villaHit = firstValid(raycaster.intersectObject(villaRoot, true));
  if (ph && (!villaHit || ph.distance <= villaHit.distance + 0.02)) {
    const o = devOf(ph.object);
    if (o) return { dev: o.userData.dev, obj: o };
  }
  if (full && villaHit) {
    const named = nameDev(villaHit.object.name, villaHit.point);
    if (named) return { dev: named, obj: villaHit.object };
    return { dev: zoneFromHitPoint(villaHit.point), obj: null };
  }
  return null;
}

canvas.addEventListener('pointerdown', (e) => { pointerDownPos = { x: e.clientX, y: e.clientY }; dragging = true; hideHover(); });
function hideHover() { if (hoverObj) { hoverObj = null; hoverBox.visible = false; canvas.style.cursor = ''; requestRender(); } }
canvas.addEventListener('pointermove', (e) => {
  if (dragging || !sceneReady) return;
  const t = performance.now();
  if (t - lastMoveT < 50) return; // throttle
  lastMoveT = t;
  const r = pick(e, false);
  const obj = r && r.obj && r.obj.isObject3D && r.obj.userData.dev ? r.obj : null;
  if (obj === hoverObj) return;
  hoverObj = obj;
  if (obj) {
    hoverBox.box.setFromObject(obj);
    hoverBox.box.expandByScalar(0.04);
    hoverBox.visible = true;
    canvas.style.cursor = 'pointer';
  } else { hoverBox.visible = false; canvas.style.cursor = ''; }
  requestRender();
});
window.addEventListener('pointerup', (e) => {
  dragging = false;
  if (!pointerDownPos || !villaRoot || e.target !== canvas) { pointerDownPos = null; return; }
  const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  pointerDownPos = null;
  if (dist > 6) return;
  const r = pick(e, true);
  if (r) openDevice(r.dev, e.clientX, e.clientY);
});

// ============================================================
// 9. UI: CARD, DRAWER, PILLS
// ============================================================
function bridgeTv(on) {
  if (!(bridgeState.connected && bridgeState.tv?.connected)) return false;
  sendBridgeCommand('/api/tv/power', { on }).then((res) => {
    showToast(res && res.ok ? `LG TV (10.0.0.63): ${res.message || (on ? 'Cast Active' : 'Standby')}` : `LG TV: ${res?.error || (on ? 'On' : 'Off')}`);
    pollBridge();
  });
  return true;
}
function bridgeRoborock(on) {
  if (!bridgeState.connected) return false;
  if (bridgeState.roborock?.authenticated) {
    sendBridgeCommand(on ? '/api/roborock/start' : '/api/roborock/dock', {}).then((res) => {
      showToast(res?.ok ? `Roborock: ${res.message || (on ? 'Cleaning' : 'Docking')}` : `Roborock: ${res?.error || 'Error'}`);
      pollBridge();
    });
    return true;
  }
  if (bridgeState.roborock?.discovered) {
    showToast(`Roborock a294 found (${bridgeState.roborock.ip}) · Needs 6-digit email login (3D preview active)`);
    return true;
  }
  return false;
}

const drawerEl = document.getElementById('drawer');
const openDrawer = () => { drawerEl.classList.remove('hidden'); document.getElementById('btn-devices').classList.add('active'); };
const closeDrawer = () => { drawerEl.classList.add('hidden'); document.getElementById('btn-devices').classList.remove('active'); };
const toggleDrawer = () => (drawerEl.classList.contains('hidden') ? openDrawer() : closeDrawer());

const cardUI = createCardUI({
  apply: () => { applyLighting(); },
  tvPower: (on) => { if (!bridgeTv(on)) showToast(`${devMap.tv.name}: ${on ? 'On' : 'Off'}`); },
  roborockToggle: (on) => { if (!bridgeRoborock(on)) showToast(`${devMap.roborock.name}: ${on ? 'Cleaning' : 'Docked'}`); },
  openDrawer,
  onCardClose: () => requestRender(),
});

function openDevice(id, x = window.innerWidth * 0.75, y = window.innerHeight * 0.4) {
  if (!id) return false;
  const ok = cardUI.open(id, x, y);
  if (ok) closeDrawer();
  requestRender();
  return ok;
}

function toggleDevice(id) {
  const d = devMap[id];
  if (!d) return;
  d.on = !d.on;
  applyLighting();
  if (id === 'tv' && bridgeTv(d.on)) return;
  if (id === 'roborock' && bridgeRoborock(d.on)) return;
  showToast(`${d.name}: ${id === 'garageDoor' ? (d.on ? 'Opening' : 'Closing') : (d.on ? 'On' : 'Off')}`);
}

function stateLabel(d) {
  if (d.id === 'garageDoor') return d.on ? 'Open' : 'Closed';
  if (d.id === 'roborock') return d.on ? 'Cleaning 1NP' : 'Docked';
  if (d.cat === 'light' && !circuitOn(d)) return 'No power';
  return d.on ? 'On' : 'Off';
}
function buildDrawerGrids() {
  const lg = document.getElementById('lights-grid');
  const dg = document.getElementById('devices-grid');
  lg.innerHTML = ''; dg.innerHTML = '';
  for (const d of DEVICES) {
    const btn = document.createElement('button');
    btn.className = 'dev-tile' + (d.cyan ? ' cyan' : '') + (d.on ? ' on' : '');
    btn.innerHTML = `<span class="dev-name">${d.name}</span><span class="dev-state">${stateLabel(d)}</span>`;
    btn.addEventListener('click', () => toggleDevice(d.id));
    btn.addEventListener('contextmenu', (e) => { e.preventDefault(); openDevice(d.id, window.innerWidth - 10, 200); });
    (d.cat === 'light' ? lg : dg).appendChild(btn);
  }
}
function updateUIState() {
  const counted = DEVICES.filter((d) => d.cat !== 'tech');
  const onCount = counted.filter((d) => d.on && circuitOn(d)).length;
  document.getElementById('active-count').textContent = `${onCount} of ${counted.length} on`;
  document.getElementById('qa-garage').classList.toggle('active', devMap.garageDoor.on);
  document.getElementById('qa-roborock').classList.toggle('active', devMap.roborock.on);
  document.getElementById('qa-tv').classList.toggle('active', devMap.tv.on);
  document.getElementById('qa-pool').classList.toggle('active', devMap.pool.on);
  document.getElementById('qa-alllights').classList.toggle('active', DEVICES.some((d) => d.cat === 'light' && d.on));
  const loadEl = document.getElementById('load-kw');
  if (loadEl) loadEl.textContent = cardUI.totalKw().toFixed(1) + ' kW';
  if (!drawerEl.classList.contains('hidden') || !buildDrawerGrids.done) { buildDrawerGrids(); buildDrawerGrids.done = true; }
}

const TECH_ITEMS = [
  ['heatpump', 'IVT Tepelné čerpadlo'], ['buffer', 'Akumulační nádrž'], ['boiler', 'Dražice zásobník TUV'], ['panel', 'Rozvaděč + FVE'],
  ['valve', 'Hlavní uzávěr vody'], ['manifold', 'Podlahové topení'], ['poolTech', 'Bazénová technika'], ['router', 'Router & síť'], ['ev', 'EV wallbox'],
];
const techGrid = document.getElementById('tech-grid');
TECH_ITEMS.forEach(([id, label]) => {
  const b = document.createElement('button');
  b.className = 'cam-chip'; b.textContent = label;
  b.addEventListener('click', () => { setView(id === 'poolTech' || id === 'ev' ? (id === 'ev' ? '1pp' : 'tech') : 'tech'); openDevice(id, 20, 200); });
  techGrid.appendChild(b);
});

document.querySelectorAll('#floor-bar .seg-btn').forEach((btn) => btn.addEventListener('click', () => { setView(btn.dataset.floor); }));
document.querySelectorAll('.focus-btn').forEach((btn) => btn.addEventListener('click', () => setView(btn.dataset.view)));
document.querySelectorAll('#mood-bar .mood-btn').forEach((btn) => btn.addEventListener('click', () => { setMood(btn.dataset.mood); showToast(`Scene: ${btn.textContent.trim()}`); }));
document.getElementById('qa-garage').addEventListener('click', () => toggleDevice('garageDoor'));
document.getElementById('qa-roborock').addEventListener('click', () => toggleDevice('roborock'));
document.getElementById('qa-tv').addEventListener('click', () => toggleDevice('tv'));
document.getElementById('qa-pool').addEventListener('click', () => toggleDevice('pool'));
document.getElementById('qa-alllights').addEventListener('click', () => {
  const lights = DEVICES.filter((d) => d.cat === 'light');
  const turnOn = !lights.some((d) => d.on);
  lights.forEach((d) => { d.on = turnOn; });
  applyLighting();
  showToast(turnOn ? 'All Room Lights: On' : 'All Room Lights: Off');
});
document.getElementById('btn-devices').addEventListener('click', toggleDrawer);
document.getElementById('status-pill').addEventListener('click', toggleDrawer);
document.getElementById('bridge-pill').addEventListener('click', toggleDrawer);
document.getElementById('pop-close').addEventListener('click', closeDrawer);
document.querySelectorAll('.cam-chip[data-cam]').forEach((btn) => btn.addEventListener('click', () => setView(btn.dataset.cam)));

const GALLERY = [
  ['v4_lux_06_evening_glow.png', 'Evening Twilight & Warm Interior Glow'],
  ['v4_lux_07_north_entrance.png', 'North Entrance, Stepped Fence & Boulders'],
  ['v4_lux_02_west_master_pool_greenroof.png', 'West Master Ribbon, Symfonie Pool & Green Roof'],
  ['v4_lux_01_south_french_windows.png', 'South Dormer & Sandstone Patio'],
  ['v4_lux_04_int_living_dining.png', '1NP Living & Dining Interior'],
  ['v4_lux_05_int_master_suite.png', '2NP Master Suite Interior'],
];
const gGrid = document.getElementById('gallery-grid');
for (const [fn, cap] of GALLERY) {
  const div = document.createElement('div');
  div.className = 'gallery-item';
  div.innerHTML = `<img src="./gallery/${fn}" alt="${cap}" loading="lazy" /><div class="gallery-cap">${cap}</div>`;
  gGrid.appendChild(div);
}
const gModal = document.getElementById('gallery-modal');
document.getElementById('btn-gallery').addEventListener('click', () => gModal.classList.remove('hidden'));
document.getElementById('gallery-close').addEventListener('click', () => gModal.classList.add('hidden'));
document.getElementById('gallery-backdrop').addEventListener('click', () => gModal.classList.add('hidden'));

// ============================================================
// 10. ON-DEMAND RENDER LOOP — no allocations / traversals per frame
// ============================================================
let rafId = null;
let continuous = false;
const frameTimes = new Float32Array(90);
let frameIdx = 0, frameCount = 0, lastFrameT = 0;
function requestRender() {
  if (rafId !== null) return;
  rafId = requestAnimationFrame(tick);
}
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function tick(now) {
  rafId = null;
  let keepGoing = continuous;

  if (camAnim) {
    const t = Math.min(1, (now - camAnim.t0) / camAnim.dur);
    const e = ease(t);
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, e);
    controls.target.lerpVectors(camAnim.g0, camAnim.g1, e);
    if (t < 1) keepGoing = true; else camAnim = null;
  }
  if (controls.update()) keepGoing = true;
  if (cutaway && cutaway.update(camera, controls)) { keepGoing = true; markShadowDirty(); }

  // CAME garage door
  const tOpen = devMap.garageDoor.on ? 1 : 0;
  if (Math.abs(garageDoorOpenFrac - tOpen) > 0.004) {
    markShadowDirty();
    garageDoorOpenFrac += (tOpen - garageDoorOpenFrac) * 0.12;
    for (let i = 0; i < garageDoorMeshes.length; i++) garageDoorMeshes[i].obj.position.y = garageDoorMeshes[i].baseY + garageDoorOpenFrac * 2.15;
    keepGoing = true;
  }
  // Pool cover: retractable enclosure slides over the water
  const tCover = SYS.pool.cover ? 1 : 0;
  if (Math.abs(poolCoverFrac - tCover) > 0.004) {
    markShadowDirty();
    poolCoverFrac += (tCover - poolCoverFrac) * 0.08;
    const s = 1 + poolCoverFrac * 1.5;
    for (let i = 0; i < poolEnclosure.length; i++) { const o = poolEnclosure[i]; o.scale.z = s; o.position.z = o.userData.z0 * (1 - s); }
    keepGoing = true;
  }
  // Water valve lever (open = along pipe, shut = across)
  const tValve = SYS.valve.open ? 0 : 1;
  if (techRefs && Math.abs(valveFrac - tValve) > 0.004) {
    valveFrac += (tValve - valveFrac) * 0.15;
    techRefs.valveLever.rotation.y = valveFrac * Math.PI / 2;
    keepGoing = true;
  }
  if (devMap.roborock.on && roborockObj) {
    markShadowDirty();
    roborockPhase += 0.014;
    roborockObj.position.x = 4.2 + Math.cos(roborockPhase) * 1.45;
    roborockObj.position.z = -8.4 + Math.sin(roborockPhase * 1.3) * 1.35;
    roborockObj.rotation.y = -roborockPhase;
    keepGoing = true;
  }
  // EV charging ring + jacuzzi jets pulse
  if (furnRefs) {
    if (SYS.ev.charging) {
      const k = 0.5 + 0.5 * Math.sin(now / 260);
      furnRefs.evRingMat.emissiveIntensity = 1.2 + k * 3.2;
      furnRefs.evRing.scale.set(1 + k * 0.05, 1, 1.9 + k * 0.1);
      keepGoing = true;
    } else if (furnRefs.evRingMat.emissiveIntensity !== 0.3) { furnRefs.evRingMat.emissiveIntensity = 0.3; furnRefs.evRing.scale.set(1, 1, 1.9); }
    if (SYS.jacuzzi.jets) {
      const k = (now / 900) % 1;
      furnRefs.jacuzziRing.scale.set(0.5 + k * 0.7, 1, 0.4 + k * 0.6);
      furnRefs.jacuzziRing.visible = true;
      keepGoing = true;
    } else furnRefs.jacuzziRing.visible = false;
  }

  renderer.render(scene, camera);

  if (lastFrameT) { frameTimes[frameIdx] = now - lastFrameT; frameIdx = (frameIdx + 1) % frameTimes.length; if (frameCount < frameTimes.length) frameCount++; }
  lastFrameT = keepGoing ? now : 0;
  if (keepGoing) requestRender();
}

controls.addEventListener('change', requestRender);
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  requestRender();
});

function getFPS() {
  if (!frameCount) return 0;
  let sum = 0;
  for (let i = 0; i < frameCount; i++) sum += frameTimes[i];
  return Math.round((1000 / (sum / frameCount)) * 10) / 10;
}

// Automated verification hooks
window.__villaDebug = {
  getFPS,
  getDrawCalls: () => renderer.info.render.calls,
  setFloor: (f) => setView(f === 'exterior' || FLOOR_RULES[f] ? f : '1np', false),
  setScene: (m) => setMood(m),
  openDevice: (id) => openDevice(id),
  setCamera: (pos, tgt) => { camAnim = null; camera.position.set(...pos); controls.target.set(...tgt); controls.update(); if (cutaway) cutaway.update(camera, controls, true); renderer.render(scene, camera); },
  setContinuous: (v) => { continuous = !!v; requestRender(); },
  // draw-call breakdown by top-level group (debug only; traverses once on demand)
  getSceneStats: () => {
    const out = {};
    scene.children.forEach((c) => { let n = 0; c.traverse((o) => { if (o.isMesh && visibleDeep(o)) n++; }); out[c.name || c.type] = n; });
    return out;
  },
  getState: () => ({ floor: currentFloor, mood: currentMood, ready: sceneReady, lights: renderer.info.render.calls, pickables: pickables.length, card: cardUI.currentId() }),
};
// Back-compat for the older verification harness (web_verify/capture.mjs)
window.__villa = {
  isReady: () => sceneReady,
  setFloor: (f) => setView(f, false),
  setMood: (m) => setMood(m === 'work' ? 'day' : m),
  setView: (key) => setView(key === 'cutaway1np' ? '1np' : key === 'cutaway2np' ? '2np' : key === 'cutaway1pp' ? '1pp' : key, false),
  toggleDevice: (id) => toggleDevice(id),
  renderNow: () => { if (cutaway) cutaway.update(camera, controls, true); renderer.render(scene, camera); },
};

initBridge(devMap, () => { updateUIState(); requestRender(); });
requestRender();
