import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/meshopt_decoder.module.js';

// ============================================================
// 1. RENDERER, SCENE, CAMERA & CONTROLS (Andon-grade pipeline)
// ============================================================
const canvas = document.getElementById('scene-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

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
// 3. LIGHTING RIG (Hemisphere + Sun/Moon + Shadow-Casting Warm Rooms)
// ============================================================
const hemiLight = new THREE.HemisphereLight(0x4c638a, 0x161b12, 0.34);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0x9ab4e8, 0.72);
sunLight.position.set(26, 30, -18);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 100;
const sd = 26;
sunLight.shadow.camera.left = -sd;
sunLight.shadow.camera.right = sd;
sunLight.shadow.camera.top = sd;
sunLight.shadow.camera.bottom = -sd;
sunLight.shadow.bias = -0.00045;
sunLight.shadow.normalBias = 0.025;
sunLight.shadow.radius = 3.5;
scene.add(sunLight);

function makeRoomLight(color, dist, pos, castShadow = false) {
  const l = new THREE.PointLight(color, 0, dist, 1.75);
  l.position.set(...pos);
  if (castShadow) {
    l.castShadow = true;
    l.shadow.mapSize.set(512, 512);
    l.shadow.bias = -0.0025;
    l.shadow.normalBias = 0.045;
    l.shadow.radius = 3.5;
    l.shadow.camera.near = 0.15;
    l.shadow.camera.far = dist;
  }
  scene.add(l);
  return l;
}

// glTF Y-up coordinates: x = Blender X, y = Blender Z, z = -Blender Y
const roomLights = {
  living:     makeRoomLight(0xffb563, 12.5, [3.5, 2.15, -8.8], true),
  dining:     makeRoomLight(0xffb86b, 11.0, [9.6, 2.15, -6.0], true),
  kitchen:    makeRoomLight(0xffc982, 10.5, [9.2, 2.10, -2.6], true),
  guest:      makeRoomLight(0xffae5e,  9.0, [1.6, 2.05, -3.2], true),
  master:     makeRoomLight(0xffb86b, 12.0, [9.5, 5.10, -6.6], true),
  study:      makeRoomLight(0xffc478, 10.0, [5.4, 5.05, -9.6], true),
  fireplace:  makeRoomLight(0xff6b22,  7.5, [6.3, 0.78, -10.35], false),
  tv:         makeRoomLight(0x5b9cff,  5.5, [6.1, 1.65, -10.35], false),
  bath2np:    makeRoomLight(0xffd9aa,  8.5, [1.6, 5.00, -3.6], false),
  bedroom202: makeRoomLight(0xffb060,  8.5, [1.6, 5.00, -8.5], false),
  garage:     makeRoomLight(0xffe0b2, 11.5, [12.6, -0.75, 3.0], false),
  entrance:   makeRoomLight(0xffb463,  9.0, [8.4, -0.60, 3.2], false),
  pool:       makeRoomLight(0x2cd8ff, 14.0, [16.0, 0.45, -13.2], false),
  jacuzzi:    makeRoomLight(0x42e8ff,  8.5, [14.1, 0.75, -2.1], false),
};

// Warm Garden Bollard Light Pools along walkway, boulder lawn & sandstone patio
const bollardLights = [
  makeRoomLight(0xffaa52, 8.0, [7.35, -1.6, 5.5], false),
  makeRoomLight(0xffaa52, 8.0, [3.2, -1.0, 2.2], false),
  makeRoomLight(0xffaa52, 8.5, [4.5, 0.85, -14.2], false),
  makeRoomLight(0xffaa52, 8.5, [11.5, 0.85, -14.2], false),
  makeRoomLight(0xffaa52, 8.0, [13.5, 0.85, -10.5], false),
  makeRoomLight(0xffb463, 10.0, [-3.5, 1.6, -7.5], false),
  makeRoomLight(0xffb463, 10.0, [20.5, 1.4, -5.5], false),
];

// ============================================================
// 4. SMART-HOME DEVICE STATE & MOOD PRESETS
// ============================================================
const DEVICES = [
  { id: 'living',     name: 'Living Room',     cat: 'light',  on: true,  base: 22 },
  { id: 'dining',     name: 'Dining Pendant',  cat: 'light',  on: true,  base: 18 },
  { id: 'kitchen',    name: 'Kitchen & LEDs',  cat: 'light',  on: true,  base: 18 },
  { id: 'guest',      name: 'Guest Bedroom',   cat: 'light',  on: true,  base: 14 },
  { id: 'fireplace',  name: 'Fireplace',       cat: 'light',  on: true,  base: 13 },
  { id: 'master',     name: 'Master Suite',    cat: 'light',  on: true,  base: 20 },
  { id: 'study',      name: '2NP Study',       cat: 'light',  on: true,  base: 15 },
  { id: 'bath2np',    name: '2NP Bathroom',    cat: 'light',  on: true,  base: 9  },
  { id: 'garage',     name: 'Garage & EV',     cat: 'light',  on: true,  base: 11 },
  { id: 'bollards',   name: 'Garden Bollards', cat: 'light',  on: true,  base: 6.5 },
  { id: 'pool',       name: 'Symfonie Pool',   cat: 'device', on: true,  base: 14, cyan: true },
  { id: 'jacuzzi',    name: 'Green Roof Spa',  cat: 'device', on: true,  base: 9,  cyan: true },
  { id: 'garageDoor', name: 'CAME Garage',     cat: 'device', on: false, cyan: true },
  { id: 'roborock',   name: 'Roborock S8',     cat: 'device', on: false, cyan: true },
  { id: 'tv',         name: 'LG OLED TV',      cat: 'device', on: false, base: 5.5, cyan: true },
];
const devMap = Object.fromEntries(DEVICES.map(d => [d.id, d]));

const MOODS = {
  evening: {
    bg: 0x0b120e, top: 0x070d17, horizon: 0x121d18, ground: 0x090e0b,
    fog: 0x0b120e, fogDens: 0.0145,
    sunPos: [26, 28, -18], sunCol: 0x9bb8eb, sunInt: 1.05,
    hemiSky: 0x6280ad, hemiGnd: 0x242e1d, hemiInt: 0.54,
    exposure: 1.24, envInt: 0.72, grassTint: 0x768f59,
    intMult: 1.48, poolMult: 1.35, bollardMult: 1.45, emWarm: 4.4, emPool: 4.8,
    solarKw: '0.4 kW', batSoc: '88%',
    overrides: { living: true, dining: true, kitchen: true, guest: true, fireplace: true, master: true, study: true, bath2np: true, bollards: true, pool: true, jacuzzi: true, tv: false },
  },
  reading: {
    bg: 0x0c0e0c, top: 0x0b111c, horizon: 0x191d1a, ground: 0x090c0a,
    fog: 0x0c0e0c, fogDens: 0.0175,
    sunPos: [28, 18, -14], sunCol: 0xffc78a, sunInt: 0.62,
    hemiSky: 0x62728a, hemiGnd: 0x1f1c16, hemiInt: 0.38,
    exposure: 1.22, envInt: 0.65, grassTint: 0x5e7048,
    intMult: 1.35, poolMult: 0.9, bollardMult: 1.0, emWarm: 4.2, emPool: 3.2,
    solarKw: '1.2 kW', batSoc: '91%',
    overrides: { living: true, dining: false, kitchen: false, guest: true, fireplace: true, master: true, study: true, bath2np: false, bollards: true, pool: true, jacuzzi: true, tv: false },
  },
  work: {
    bg: 0x131a1f, top: 0x203a61, horizon: 0x4b6378, ground: 0x1a2119,
    fog: 0x1a242b, fogDens: 0.011,
    sunPos: [24, 34, -22], sunCol: 0xfff5e4, sunInt: 1.85,
    hemiSky: 0x9ec0e8, hemiGnd: 0x3b4532, hemiInt: 0.68,
    exposure: 1.08, envInt: 0.85, grassTint: 0x6d8252,
    intMult: 0.85, poolMult: 0.55, bollardMult: 0.35, emWarm: 2.2, emPool: 1.8,
    solarKw: '5.8 kW', batSoc: '96%',
    overrides: { living: true, dining: true, kitchen: true, guest: false, fireplace: false, master: false, study: true, bath2np: true, bollards: false, pool: false, jacuzzi: false, tv: false },
  },
  movie: {
    bg: 0x05070a, top: 0x03050a, horizon: 0x080d14, ground: 0x050706,
    fog: 0x05070a, fogDens: 0.021,
    sunPos: [-18, 22, 16], sunCol: 0x5c7ab8, sunInt: 0.35,
    hemiSky: 0x2d3f63, hemiGnd: 0x0f120d, hemiInt: 0.22,
    exposure: 1.15, envInt: 0.42, grassTint: 0x455635,
    intMult: 0.65, poolMult: 1.35, bollardMult: 0.9, emWarm: 2.2, emPool: 4.8,
    solarKw: '0.0 kW', batSoc: '82%',
    overrides: { living: false, dining: false, kitchen: false, guest: false, fireplace: true, master: false, study: false, bath2np: false, bollards: true, pool: true, jacuzzi: true, tv: true },
  },
  morning: {
    bg: 0x25394f, top: 0x4580c7, horizon: 0xe6d4be, ground: 0x3f5238,
    fog: 0x99b1c2, fogDens: 0.0072,
    sunPos: [-26, 22, -22], sunCol: 0xffe2b5, sunInt: 2.45,
    hemiSky: 0xcfe4ff, hemiGnd: 0x4a593d, hemiInt: 0.85,
    exposure: 1.05, envInt: 0.95, grassTint: 0x778c58,
    intMult: 0.28, poolMult: 0.35, bollardMult: 0.0, emWarm: 0.8, emPool: 1.2,
    solarKw: '6.4 kW', batSoc: '79%',
    overrides: { living: false, dining: false, kitchen: true, guest: false, fireplace: false, master: false, study: false, bath2np: false, bollards: false, pool: false, jacuzzi: false, tv: false },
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

// ============================================================
// 5. CAMERA PRESETS & SMOOTH TRANSITIONS
// ============================================================
const CAM_VIEWS = {
  cutaway1np: { pos: [28.2, 21.2, -27.2], tgt: [8.2, 0.8, -7.2],  floor: '1np' },
  cutaway2np: { pos: [25.5, 20.5, -24.5], tgt: [7.4, 3.6, -6.8],  floor: '2np' },
  cutaway1pp: { pos: [25.0, 15.0,  16.5], tgt: [10.0, -1.6, 1.5], floor: '1pp' },
  exterior:   { pos: [30.0, 15.2, -27.0], tgt: [9.0, 2.0, -7.5],  floor: 'exterior' },
  entrance:   { pos: [21.5, 10.5,  19.5], tgt: [8.5, 0.2,  1.2],  floor: 'exterior' },
  pool:       { pos: [26.0, 10.5, -23.5], tgt: [15.5, 0.4, -12.8], floor: 'exterior' },
  greenroof:  { pos: [25.0,  9.5,  -4.5], tgt: [13.5, 1.2, -4.5], floor: 'exterior' },
};

const FLOOR_RULES = {
  exterior: { hide: [] },
  '2np':    { hide: ['Group_Roof', 'Group_Solar'] },
  '1np':    { hide: ['Group_Roof', 'Group_Solar', 'Floor_2NP'] },
  '1pp':    { hide: ['Group_Roof', 'Group_Solar', 'Floor_2NP', 'Floor_1NP', 'Group_GreenRoof'] },
};

let camAnim = null;
function flyTo(pos, tgt, dur = 750) {
  camAnim = {
    t0: performance.now(), dur,
    p0: camera.position.clone(), p1: new THREE.Vector3(...pos),
    g0: controls.target.clone(), g1: new THREE.Vector3(...tgt),
  };
  requestRender();
}

function setFloor(floor, moveCam = true) {
  currentFloor = floor;
  const rule = FLOOR_RULES[floor] || FLOOR_RULES.exterior;
  Object.entries(groups).forEach(([name, obj]) => {
    obj.visible = !rule.hide.includes(name);
  });
  document.querySelectorAll('#floor-bar .seg-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.floor === floor);
  });
  if (moveCam) {
    const key = floor === 'exterior' ? 'exterior' : `cutaway${floor}`;
    const v = CAM_VIEWS[key];
    if (v) flyTo(v.pos, v.tgt);
  }
  requestRender();
}

function applyLighting() {
  const m = MOODS[currentMood];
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

  for (const d of DEVICES) {
    const l = roomLights[d.id];
    if (l && d.base) {
      let mult = m.intMult;
      if (d.id === 'pool' || d.id === 'jacuzzi') mult = m.poolMult;
      if (d.id === 'tv') mult = 1.0;
      l.intensity = d.on ? d.base * mult : 0;
    }
  }
  // Sync secondary 2NP bedroom & entrance lights with master / bollards
  roomLights.bedroom202.intensity = devMap.master.on ? 9 * m.intMult : 0;
  roomLights.entrance.intensity = devMap.bollards.on ? 10 * m.bollardMult : 0;
  bollardLights.forEach(bl => {
    bl.intensity = devMap.bollards.on ? devMap.bollards.base * m.bollardMult : 0;
  });

  const anyWarm = devMap.living.on || devMap.dining.on || devMap.kitchen.on || devMap.master.on || devMap.bollards.on;
  emissiveMats.warm.forEach(mat => { mat.emissiveIntensity = anyWarm ? m.emWarm : 0.08; });
  emissiveMats.fire.forEach(mat => { mat.emissiveIntensity = devMap.fireplace.on ? Math.max(1.6, m.emWarm * 1.4) : 0.0; });
  emissiveMats.pool.forEach(mat => { mat.emissiveIntensity = devMap.pool.on ? m.emPool : 0.05; });
  emissiveMats.jacuzzi.forEach(mat => { mat.emissiveIntensity = devMap.jacuzzi.on ? m.emPool : 0.05; });
  emissiveMats.screen.forEach(mat => {
    mat.emissive.setHex(devMap.tv.on ? 0x3f7eff : 0x0b0e14);
    mat.emissiveIntensity = devMap.tv.on ? 2.8 : 0.15;
  });

  document.getElementById('solar-kw').textContent = m.solarKw;
  document.getElementById('bat-soc').textContent = m.batSoc;
  updateUIState();
  requestRender();
}

function setMood(mood) {
  if (!MOODS[mood]) return;
  currentMood = mood;
  const ov = MOODS[mood].overrides || {};
  for (const [id, val] of Object.entries(ov)) {
    if (devMap[id]) devMap[id].on = val;
  }
  document.querySelectorAll('#mood-bar .mood-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.mood === mood);
  });
  applyLighting();
}

// ============================================================
// 6. LOAD VILLA GLB + UPGRADE MATERIALS WITH POLY HAVEN PBR
// ============================================================
const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);

let lawnMesh = null;
let lawnMaterial = null;
let villaRoot = null;
let sceneReady = false;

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
function groundYAt(x, z, fallback = -0.3) {
  if (!lawnMesh) return fallback;
  downRay.set(new THREE.Vector3(x, 22, z), downDir);
  const hits = downRay.intersectObject(lawnMesh, false);
  return hits.length > 0 ? hits[0].point.y : fallback;
}

// ============================================================
// 7. LANDSCAPING, TREES, SHRUBS, CAR & ROBOROCK (Safari-safe GLBs)
// ============================================================
async function populateAndonAssets() {
  const landGroup = new THREE.Group();
  landGroup.name = 'Group_Landscaping';
  scene.add(landGroup);

  // Natural contoured landscaping: sculpted shrubs sit directly on the leafy_grass terrain (zero flat mulch boxes)

  // Load sculpted GLBs in parallel
  const loadModel = (file) => new Promise((resolve) => {
    gltfLoader.load(`./models/${file}`, (g) => {
      g.scene.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
          if (o.material && o.material.isMeshStandardMaterial) {
            o.material.envMapIntensity = 0.45;
          }
        }
      });
      resolve(g.scene);
    }, undefined, () => resolve(null));
  });

  const [olive, spread, leafy, fern, hosta, grass, bloom, car, robot] = await Promise.all([
    loadModel('tree_olive.glb'),
    loadModel('tree_spread.glb'),
    loadModel('shrub_leafy.glb'),
    loadModel('shrub_fern.glb'),
    loadModel('shrub_hosta.glb'),
    loadModel('shrub_grass.glb'),
    loadModel('shrub_bloom.glb'),
    loadModel('car.glb'),
    loadModel('roborock.glb'),
  ]);

  function placeClone(proto, x, z, scale = 1, rotY = 0, yOff = -0.04, parent = landGroup) {
    if (!proto) return null;
    const c = proto.clone(true);
    const gy = groundYAt(x, z, -0.4);
    c.position.set(x, gy + yOff, z);
    c.scale.setScalar(scale);
    c.rotation.y = rotY;
    parent.add(c);
    return c;
  }

  // Multi-branch leafy trees framing the villa yard (carefully outside footprints & camera rays!)
  const trees = [
    [olive,  -6.5,  -4.0, 1.35, 0.4],
    [spread, -5.8, -14.8, 1.25, 1.8],
    [olive,  -4.5,   6.8, 1.20, 2.5],
    [spread,  1.2,  14.2, 1.15, 0.9],
    [olive,  21.8,   4.5, 1.30, 1.2],
    [spread, 22.8,  -6.8, 1.35, 3.1],
    [olive,  22.5, -18.5, 1.25, 4.2],
    [spread,  4.2, -20.8, 1.18, 2.1],
    [olive,  -9.5, -10.5, 1.45, 5.0],
    [spread, 19.5,  12.5, 1.22, 0.7],
  ];
  for (const [proto, x, z, sc, ry] of trees) placeClone(proto, x, z, sc, ry, -0.08);

  // Layered foundation shrubs, ferns, hostas, ornamental grasses & blooms
  const shrubs = [
    // East foundation bed
    [leafy, -1.2, -2.0, 0.95, 0.3], [fern,  -1.1, -3.6, 1.05, 1.1], [hosta, -1.1, -5.1, 1.1, 2.0],
    [leafy, -1.2, -6.8, 1.00, 0.8], [bloom, -1.0, -8.2, 1.15, 1.7], [grass, -1.2, -9.8, 1.1, 0.4],
    [hosta, -1.1, -11.2, 1.0, 2.4],
    // Front lawn around boulders & stepped fence wall
    [grass,  1.3,  2.4, 1.05, 0.5], [fern,   3.1,  3.1, 0.95, 1.8], [leafy,  1.8, 10.6, 1.1, 0.9],
    [hosta,  3.5, 10.7, 1.05, 2.2], [bloom,  5.2, 10.6, 1.1, 1.3],  [leafy,  6.5, 10.5, 0.95, 3.0],
    // West garage wall & driveway border
    [leafy, 16.8,  5.5, 1.05, 0.6], [grass, 16.8,  2.2, 1.1, 1.5],  [fern,  16.9, -1.2, 1.05, 2.7],
    [hosta, 16.8, -4.6, 1.05, 0.9], [bloom, 16.9, -7.2, 1.1, 1.9],
    // Pool perimeter & South patio garden border
    [grass, 19.2, -10.5, 1.15, 0.3], [leafy, 19.3, -13.0, 1.1, 1.7], [fern,  19.2, -15.5, 1.1, 2.9],
    [hosta, 16.5, -18.3, 1.15, 0.8], [bloom, 14.5, -18.2, 1.1, 2.1],
    [grass,  1.5, -15.8, 1.05, 0.4], [hosta,  4.2, -16.0, 1.1, 1.6], [bloom,  7.5, -16.1, 1.15, 2.5],
    [fern,  10.2, -15.9, 1.05, 0.9], [leafy, -0.5, -14.8, 1.0, 1.4],
  ];
  for (const [proto, x, z, sc, ry] of shrubs) placeClone(proto, x, z, sc, ry, -0.05);

  // Sleek Modern Car parked inside 1PP Garage bay (attached to Floor_1PP)
  if (car) {
    const carInst = car.clone(true);
    // Normalize car scale to ~4.4m long
    const box = new THREE.Box3().setFromObject(carInst);
    const sz = new THREE.Vector3(); box.getSize(sz);
    const maxDim = Math.max(sz.x, sz.y, sz.z) || 1;
    const targetLen = 4.35;
    const s = targetLen / maxDim;
    carInst.scale.setScalar(s);
    const box2 = new THREE.Box3().setFromObject(carInst);
    // Garage bay in glTF: x=10.5..15.0, y=-2.70, z=1.5..6.8
    carInst.position.set(12.75, -2.70 - box2.min.y, 3.4);
    carInst.rotation.y = Math.PI; // facing North out the garage door
    (groups['Floor_1PP'] || scene).add(carInst);
  }

  // Roborock Smart Vacuum in 1NP Living Room (attached to Floor_1NP)
  if (robot) {
    roborockObj = robot.clone(true);
    const box = new THREE.Box3().setFromObject(roborockObj);
    const sz = new THREE.Vector3(); box.getSize(sz);
    const maxDim = Math.max(sz.x, sz.y, sz.z) || 1;
    roborockObj.scale.setScalar(0.38 / maxDim);
    const box2 = new THREE.Box3().setFromObject(roborockObj);
    roborockObj.position.set(5.1, 0.015 - box2.min.y, -7.8);
    (groups['Floor_1NP'] || scene).add(roborockObj);
  }

  sceneReady = true;
  requestRender();
}

// Load main Villa Hošťálková GLB
gltfLoader.load(
  './villa_v4_luxury.glb',
  (gltf) => {
    villaRoot = gltf.scene;
    villaRoot.traverse((obj) => {
      if (obj.name && (obj.name.startsWith('Floor_') || obj.name.startsWith('Group_'))) {
        groups[obj.name] = obj;
      }
      if (obj.name === 'TERRAIN_Lawn') lawnMesh = obj;
      if (obj.name === '1PP_WG_N_door' || obj.name === '1PP_WG_N_slats') {
        garageDoorMeshes.push({ obj, baseY: obj.position.y });
      }
      if (obj.isMesh) {
        const isGlass = obj.name.includes('Glass') || obj.name.includes('Water') || obj.name.includes('Polycarbonate');
        obj.castShadow = !isGlass && !obj.name.includes('Lawn');
        obj.receiveShadow = true;
        if (Array.isArray(obj.material)) obj.material.forEach(upgradeMaterial);
        else upgradeMaterial(obj.material);
      }
    });
    scene.add(villaRoot);

    // Apply default hero state: Warm Evening 1NP Dollhouse Cutaway
    setFloor('1np', false);
    camera.position.set(...CAM_VIEWS.cutaway1np.pos);
    controls.target.set(...CAM_VIEWS.cutaway1np.tgt);
    controls.update();
    applyLighting();

    loaderSub.textContent = 'Planting landscaped garden & smart devices…';
    populateAndonAssets().then(() => {
      loaderEl.classList.add('done');
      setTimeout(() => { loaderEl.style.display = 'none'; }, 480);
    });
  },
  (xhr) => {
    if (xhr.total) {
      const pct = Math.min(99, Math.round((xhr.loaded / xhr.total) * 100));
      loaderSub.textContent = `Loading Villa Hošťálková… ${pct}%`;
    }
  },
  (err) => {
    loaderSub.textContent = 'Failed to load 3D model: ' + (err?.message || err);
  }
);

// ============================================================
// 8. DIRECT 3D CLICK-TO-TOGGLE ROOMS & DEVICES
// ============================================================
const raycaster = new THREE.Raycaster();
let pointerDownPos = null;

function zoneFromHitPoint(pt) {
  // glTF coords: x = Blender X, y = Blender Z, z = -Blender Y
  const bx = pt.x, by = -pt.z, bz = pt.y;
  if (bx >= 13.5 && by >= 9.0) return 'pool';
  if (bx >= 12.2 && by >= 0.0 && by <= 5.5 && bz >= -0.2) return 'jacuzzi';
  if (bz < -0.5) return bx >= 9.0 ? 'garage' : 'bollards';
  if (bz >= 2.9) {
    if (bx >= 7.3) return 'master';
    if (bx >= 3.6 && by >= 5.8) return 'study';
    return 'bath2np';
  }
  if (bx < 7.2 && by >= 6.2) return 'living';
  if (bx >= 7.2 && by >= 4.5 && by <= 9.0) return 'dining';
  if (bx >= 7.2 && by >= 0.8 && by < 4.5) return 'kitchen';
  if (bx < 3.6 && by >= 0.8 && by < 6.2) return 'guest';
  return 'bollards';
}

canvas.addEventListener('pointerdown', (e) => {
  pointerDownPos = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerup', (e) => {
  if (!pointerDownPos || !villaRoot) return;
  const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  pointerDownPos = null;
  if (dist > 6) return;
  const ndc = new THREE.Vector2(
    (e.clientX / window.innerWidth) * 2 - 1,
    -(e.clientY / window.innerHeight) * 2 + 1
  );
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObject(villaRoot, true).filter(h => h.object.visible);
  if (!hits.length) return;
  const hitObj = hits[0].object;
  let id = null;
  if (hitObj.name.includes('WG_N_door') || hitObj.name.includes('WG_N_slats')) id = 'garageDoor';
  else id = zoneFromHitPoint(hits[0].point);
  if (id && devMap[id]) toggleDevice(id);
});

// ============================================================
// 9. UI BINDINGS, POPOVER & TOAST
// ============================================================
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 1800);
}

function toggleDevice(id) {
  const d = devMap[id];
  if (!d) return;
  d.on = !d.on;
  applyLighting();
  if (id === 'tv' && bridgeState.connected && bridgeState.tv?.connected) {
    sendBridgeCommand('/api/tv/power', { on: d.on }).then((res) => {
      if (res && res.ok) {
        showToast(`LG TV (10.0.0.63): ${res.message || (d.on ? 'Cast Active' : 'Standby')}`);
        pollBridge();
      } else {
        showToast(`LG TV: ${res?.error || (d.on ? 'On' : 'Off')}`);
      }
    });
    return;
  }
  if (id === 'roborock' && bridgeState.connected) {
    if (bridgeState.roborock?.authenticated) {
      const ep = d.on ? '/api/roborock/start' : '/api/roborock/dock';
      sendBridgeCommand(ep, {}).then((res) => {
        showToast(res?.ok ? `Roborock: ${res.message || (d.on ? 'Cleaning' : 'Docking')}` : `Roborock: ${res?.error || 'Error'}`);
        pollBridge();
      });
      return;
    } else if (bridgeState.roborock?.discovered) {
      showToast(`Roborock a294 found (${bridgeState.roborock.ip}) · Needs 6-digit email login (3D preview active)`);
      return;
    }
  }
  showToast(`${d.name}: ${id === 'garageDoor' ? (d.on ? 'Opening' : 'Closing') : (d.on ? 'On' : 'Off')}`);
}

function buildDevicePopover() {
  const lg = document.getElementById('lights-grid');
  const dg = document.getElementById('devices-grid');
  lg.innerHTML = ''; dg.innerHTML = '';
  for (const d of DEVICES) {
    const btn = document.createElement('button');
    btn.className = 'dev-tile' + (d.cyan ? ' cyan' : '') + (d.on ? ' on' : '');
    btn.dataset.dev = d.id;
    const stateLabel = d.id === 'garageDoor' ? (d.on ? 'Open' : 'Closed')
      : d.id === 'roborock' ? (d.on ? 'Cleaning 1NP' : 'Docked')
      : (d.on ? 'On' : 'Off');
    btn.innerHTML = `<span class="dev-name">${d.name}</span><span class="dev-state">${stateLabel}</span>`;
    btn.addEventListener('click', () => toggleDevice(d.id));
    (d.cat === 'light' ? lg : dg).appendChild(btn);
  }
}

function updateUIState() {
  const onCount = DEVICES.filter(d => d.on).length;
  document.getElementById('active-count').textContent = `${onCount} of ${DEVICES.length} on`;
  document.getElementById('qa-garage').classList.toggle('active', devMap.garageDoor.on);
  document.getElementById('qa-roborock').classList.toggle('active', devMap.roborock.on);
  document.getElementById('qa-tv').classList.toggle('active', devMap.tv.on);
  const anyLightOn = DEVICES.filter(d => d.cat === 'light').some(d => d.on);
  document.getElementById('qa-alllights').classList.toggle('active', anyLightOn);
  buildDevicePopover();
}

document.querySelectorAll('#floor-bar .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => setFloor(btn.dataset.floor, true));
});
document.querySelectorAll('#mood-bar .mood-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    setMood(btn.dataset.mood);
    showToast(`Scene: ${btn.textContent.trim()}`);
  });
});
document.getElementById('qa-garage').addEventListener('click', () => toggleDevice('garageDoor'));
document.getElementById('qa-roborock').addEventListener('click', () => toggleDevice('roborock'));
document.getElementById('qa-tv').addEventListener('click', () => toggleDevice('tv'));
document.getElementById('qa-alllights').addEventListener('click', () => {
  const lights = DEVICES.filter(d => d.cat === 'light');
  const turnOn = !lights.some(d => d.on);
  lights.forEach(d => { d.on = turnOn; });
  applyLighting();
  showToast(turnOn ? 'All Room Lights: On' : 'All Room Lights: Off');
});

const popEl = document.getElementById('devices-popover');
const togglePop = () => {
  popEl.classList.toggle('hidden');
  document.getElementById('btn-devices').classList.toggle('active', !popEl.classList.contains('hidden'));
};
document.getElementById('btn-devices').addEventListener('click', togglePop);
document.getElementById('status-pill').addEventListener('click', togglePop);
document.getElementById('pop-close').addEventListener('click', togglePop);

document.querySelectorAll('.cam-chip').forEach(btn => {
  btn.addEventListener('click', () => {
    const v = CAM_VIEWS[btn.dataset.cam];
    if (!v) return;
    if (v.floor) setFloor(v.floor, false);
    flyTo(v.pos, v.tgt);
  });
});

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
// 10. ON-DEMAND RENDER LOOP (0% Idle GPU!) + ANIMATIONS
// ============================================================
let rafId = null;
function requestRender() {
  if (rafId !== null) return;
  rafId = requestAnimationFrame(tick);
}

function tick(now) {
  rafId = null;
  let keepGoing = false;

  if (camAnim) {
    const t = Math.min(1, (now - camAnim.t0) / camAnim.dur);
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, e);
    controls.target.lerpVectors(camAnim.g0, camAnim.g1, e);
    if (t < 1) keepGoing = true;
    else camAnim = null;
  }

  const targetOpen = devMap.garageDoor.on ? 1 : 0;
  if (Math.abs(garageDoorOpenFrac - targetOpen) > 0.004) {
    garageDoorOpenFrac += (targetOpen - garageDoorOpenFrac) * 0.12;
    for (const g of garageDoorMeshes) {
      g.obj.position.y = g.baseY + garageDoorOpenFrac * 2.15;
    }
    keepGoing = true;
  }

  if (devMap.roborock.on && roborockObj) {
    roborockPhase += 0.014;
    roborockObj.position.x = 4.2 + Math.cos(roborockPhase) * 1.45;
    roborockObj.position.z = -8.4 + Math.sin(roborockPhase * 1.3) * 1.35;
    roborockObj.rotation.y = -roborockPhase;
    keepGoing = true;
  }

  if (controls.update()) keepGoing = true;
  renderer.render(scene, camera);
  if (keepGoing) requestRender();
}

controls.addEventListener('change', requestRender);
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  requestRender();
});

window.__villa = {
  isReady: () => sceneReady,
  setFloor: (f) => setFloor(f, false),
  setMood: (m) => setMood(m),
  setView: (key) => {
    const v = CAM_VIEWS[key];
    if (!v) return;
    if (v.floor) setFloor(v.floor, false);
    camAnim = null;
    camera.position.set(...v.pos);
    controls.target.set(...v.tgt);
    controls.update();
    renderer.render(scene, camera);
  },
  toggleDevice: (id) => toggleDevice(id),
  renderNow: () => renderer.render(scene, camera),
};

requestRender();


// ============================================================
// 11. SMART_BRIDGE_INTEGRATION (Live Local Wi-Fi TV, Roborock & Router v2)
// ============================================================
const BRIDGE_URL = (() => {
  const qs = new URLSearchParams(window.location.search).get('bridge');
  if (qs) return qs.replace(/\/+$/, '');
  if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
    if (window.location.port === '8765') return window.location.origin;
  }
  return 'http://127.0.0.1:8765';
})();

const bridgeState = {
  connected: false,
  tv: null,
  roborock: null,
  network: null,
  speedTesting: false,
  showtimeBusy: false,
};

async function sendBridgeCommand(path, body = {}, timeoutMs = 12000) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const r = await fetch(BRIDGE_URL + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    clearTimeout(t);
    return await r.json();
  } catch (e) {
    return { ok: false, error: e.message || 'Bridge unreachable' };
  }
}

function startCzechVoiceInput(onResult) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { showToast('Hlasové zadávání není v tomto prohlížeči podporováno'); return; }
  const rec = new SR();
  rec.lang = 'cs-CZ';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  showToast('Poslouchám česky…');
  rec.onresult = (e) => {
    const txt = e.results?.[0]?.[0]?.transcript || '';
    if (txt) onResult(txt);
  };
  rec.onerror = () => showToast('Hlas nerozpoznán — zkus napsat text');
  rec.start();
}

function renderBridgeUI() {
  const pill = document.getElementById('bridge-pill');
  const label = document.getElementById('bridge-label');
  const popSub = document.querySelector('.pop-sub');
  const liveSec = document.getElementById('live-section');
  const liveCards = document.getElementById('live-cards');
  if (!pill || !label) return;

  if (!bridgeState.connected) {
    pill.classList.remove('live');
    label.textContent = 'Demo';
    if (popSub) popSub.textContent = 'Click rooms in 3D or toggle below · Demo Mode';
    if (liveSec) liveSec.classList.add('hidden');
    return;
  }

  pill.classList.add('live');
  const parts = [];
  if (bridgeState.tv?.connected) parts.push('LG TV');
  if (bridgeState.roborock?.authenticated) parts.push('Roborock');
  label.textContent = parts.length ? `Live · ${parts.join(' & ')}` : 'Live Bridge';
  if (popSub) popSub.textContent = `Live Wi-Fi Bridge · ${BRIDGE_URL.replace(/^https?:\/\//, '')}`;

  if (!liveSec || !liveCards) return;
  // Avoid clobbering an input the user is actively typing into
  if (liveCards.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;

  liveSec.classList.remove('hidden');
  liveCards.innerHTML = '';

  // --- 1. LG TV + Full Remote v2 + Czech "Pusť mi..." ---
  const tv = bridgeState.tv;
  if (tv) {
    const rem = tv.remote || {};
    const volPct = typeof tv.volume === 'number' ? Math.round(tv.volume * 100) : null;
    const card = document.createElement('div');
    card.className = 'live-card' + (tv.connected ? ' connected' : '');
    const badgeTxt = rem.ready ? 'Full Remote' : (tv.connected ? 'Cast Live' : 'Offline');
    const meta = tv.connected
      ? `${tv.ip} · ${tv.app || 'Idle'} · ${tv.standby ? 'Standby' : 'Active'}${volPct !== null ? ` · Vol ${volPct}%${tv.muted ? ' (Muted)' : ''}` : ''}`
      : `${tv.ip || '10.0.0.63'} · Offline`;

    const pinHtml = !rem.ready ? `
      <div class="pin-box">
        <div class="pin-box-label">${rem.awaitingPin ? 'Zadej 6místný PIN z obrazovky TV:' : 'Pro plný ovladač & „Pusť mi…“ spáruj TV ovladač:'}</div>
        <div class="tv-ask-row" style="margin:0">
          <button class="live-btn fun" data-act="tv-pair-start">Zobrazit PIN</button>
          <input class="tv-input" id="tv-pin-input" placeholder="6místný PIN" maxlength="8" />
          <button class="live-btn accent" data-act="tv-pair-code">Spárovat</button>
        </div>
      </div>
    ` : '';

    card.innerHTML = `
      <div class="live-card-head">
        <span class="live-card-title">📺 ${tv.name || 'LG TV'} — Ovladač & „Pusť mi…“</span>
        <span class="live-card-badge ${tv.connected ? 'ok' : 'warn'}">${badgeTxt}</span>
      </div>
      <div class="live-card-meta">${meta}</div>
      ${pinHtml}
      <div class="tv-ask-row">
        <input class="tv-input" id="tv-ask-input" placeholder="Pusť mi Zrádce, přírodu 4K, Výměnu manželek…" />
        <button class="live-btn" data-act="tv-mic" title="Hlasem česky">🎤</button>
        <button class="live-btn accent" data-act="tv-ask">Pusť</button>
      </div>
      <div class="chip-row">
        <button class="mini-chip" data-q="pusť mi hezkou přírodu 4K dokument">🌿 Příroda 4K</button>
        <button class="mini-chip" data-q="pusť mi americkou sérii zrádců">🕵️ Zrádci</button>
        <button class="mini-chip" data-q="pusť mi výměnu manželek">🏠 Výměna manželek</button>
        <button class="mini-chip" data-q="ukaž mi nejlepší filmy">🎬 Nejlepší filmy</button>
      </div>
      <div class="dpad-wrap">
        <div class="dpad-grid">
          <span></span><button class="live-btn" data-key="DPAD_UP">▲</button><span></span>
          <button class="live-btn" data-key="DPAD_LEFT">◀</button><button class="live-btn accent" data-key="DPAD_CENTER">OK</button><button class="live-btn" data-key="DPAD_RIGHT">▶</button>
          <span></span><button class="live-btn" data-key="DPAD_DOWN">▼</button><span></span>
        </div>
        <div class="live-btn-row" style="flex:1;justify-content:flex-end">
          <button class="live-btn" data-key="POWER" title="Power">⏻</button>
          <button class="live-btn" data-key="HOME" title="Home">⌂</button>
          <button class="live-btn" data-key="BACK" title="Zpět">↩</button>
          <button class="live-btn" data-key="MEDIA_PLAY_PAUSE" title="Play/Pause">⏯</button>
          <button class="live-btn" data-act="tv-mute">${tv.muted ? '🔊' : '🔇'}</button>
          <button class="live-btn" data-act="tv-voldown">Vol−</button>
          <button class="live-btn" data-act="tv-volup">Vol+</button>
        </div>
      </div>
      <div class="live-btn-row">
        <button class="live-btn" data-app="youtube">YouTube</button>
        <button class="live-btn" data-app="netflix">Netflix</button>
        <button class="live-btn" data-app="prima">Prima+</button>
        <button class="live-btn" data-app="oneplay">Oneplay</button>
        <button class="live-btn" data-app="spotify">Spotify</button>
      </div>
    `;

    const askInput = card.querySelector('#tv-ask-input');
    const doAsk = async (q) => {
      const txt = (q || askInput?.value || '').trim();
      if (!txt) return;
      const res = await sendBridgeCommand('/api/tv/ask', { query: txt });
      showToast(res?.ok ? res.message : (res?.error || 'Chyba TV'));
      pollBridge();
    };
    card.querySelector('[data-act="tv-ask"]')?.addEventListener('click', () => doAsk());
    askInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') doAsk(); });
    card.querySelector('[data-act="tv-mic"]')?.addEventListener('click', () => {
      startCzechVoiceInput((txt) => { if (askInput) askInput.value = txt; doAsk(txt); });
    });
    card.querySelectorAll('.mini-chip[data-q]').forEach(ch => ch.addEventListener('click', () => doAsk(ch.dataset.q)));

    card.querySelector('[data-act="tv-pair-start"]')?.addEventListener('click', async () => {
      showToast('Posílám žádost o PIN na televizi…');
      const res = await sendBridgeCommand('/api/tv/remote/pair/start', {});
      showToast(res?.ok ? res.message : (res?.error || 'Párování selhalo'));
      pollBridge();
    });
    card.querySelector('[data-act="tv-pair-code"]')?.addEventListener('click', async () => {
      const pin = card.querySelector('#tv-pin-input')?.value?.trim();
      if (!pin) return showToast('Zadej 6místný PIN z TV');
      showToast('Ověřuji PIN…');
      const res = await sendBridgeCommand('/api/tv/remote/pair/code', { code: pin });
      showToast(res?.ok ? res.message : (res?.error || 'Neplatný PIN'));
      pollBridge();
    });

    card.querySelectorAll('[data-key]').forEach(b => b.addEventListener('click', async () => {
      const res = await sendBridgeCommand('/api/tv/remote/key', { key: b.dataset.key });
      if (!res?.ok) showToast(res?.error || 'Ovladač nepřipojen');
    }));
    card.querySelectorAll('[data-app]').forEach(b => b.addEventListener('click', async () => {
      const res = await sendBridgeCommand('/api/tv/remote/launch', { app: b.dataset.app });
      showToast(res?.ok ? res.message : (res?.error || 'Nelze spustit aplikaci'));
    }));
    card.querySelector('[data-act="tv-mute"]')?.addEventListener('click', async () => {
      const res = await sendBridgeCommand('/api/tv/mute', { muted: !tv.muted });
      showToast(res?.ok ? res.message : (res?.error || 'Failed'));
      pollBridge();
    });
    card.querySelector('[data-act="tv-voldown"]')?.addEventListener('click', async () => {
      const res = await sendBridgeCommand('/api/tv/volume', { delta: -0.1 });
      showToast(res?.ok ? res.message : (res?.error || 'Failed'));
      pollBridge();
    });
    card.querySelector('[data-act="tv-volup"]')?.addEventListener('click', async () => {
      const res = await sendBridgeCommand('/api/tv/volume', { delta: 0.1 });
      showToast(res?.ok ? res.message : (res?.error || 'Failed'));
      pollBridge();
    });

    liveCards.appendChild(card);
  }

  // --- 2. Roborock Qrevo 2 Pro Series + Showtime + Czech Voice on TV ---
  const rr = bridgeState.roborock;
  if (rr) {
    const card = document.createElement('div');
    card.className = 'live-card' + (rr.connected ? ' connected' : '');
    const meta = rr.connected
      ? `${rr.ip} · ${rr.state || 'Docked'}${rr.battery != null ? ` · 🔋 ${rr.battery}%` : ''}`
      : `${rr.ip || '10.0.0.104'} · ${rr.state || 'Offline'}`;
    card.innerHTML = `
      <div class="live-card-head">
        <span class="live-card-title">🤖 ${rr.name || 'Roborock Qrevo'}</span>
        <span class="live-card-badge ${rr.connected ? 'ok' : 'warn'}">${rr.connected ? 'Live L01' : 'Offline'}</span>
      </div>
      <div class="live-card-meta">${meta}</div>
      <div class="live-btn-row" style="margin-bottom:6px">
        <button class="live-btn fun" data-act="rr-showtime">🎉 Showtime pro rodiče!</button>
        <button class="live-btn fun" data-act="rr-dance">💃 Zatanči!</button>
        <button class="live-btn" data-act="rr-locate">🔊 Locate</button>
      </div>
      <div class="live-btn-row" style="margin-bottom:6px">
        <button class="live-btn" data-act="rr-start">▶ Start</button>
        <button class="live-btn" data-act="rr-pause">⏸ Pauza</button>
        <button class="live-btn" data-act="rr-dock">⚡ Dok</button>
      </div>
      <div class="tv-ask-row" style="margin:0">
        <input class="tv-input" id="tts-input" placeholder="Řekni cokoliv česky v obýváku…" />
        <button class="live-btn accent" data-act="tts-speak">🗣️ Řekni</button>
      </div>
    `;

    const bindRr = (sel, ep, labelMsg, timeoutMs = 15000) => {
      card.querySelector(sel)?.addEventListener('click', async () => {
        showToast(labelMsg);
        const res = await sendBridgeCommand(ep, {}, timeoutMs);
        showToast(res?.ok ? (res.message || 'Hotovo') : (res?.error || 'Chyba'));
        pollBridge();
      });
    };
    bindRr('[data-act="rr-showtime"]', '/api/roborock/showtime', 'Spouštím Showtime: TV pozdrav + tanec Roborocku!', 25000);
    bindRr('[data-act="rr-dance"]', '/api/roborock/dance', 'Roborock tančí na místě!', 20000);
    bindRr('[data-act="rr-locate"]', '/api/roborock/locate', 'Volám Roborock…');
    bindRr('[data-act="rr-start"]', '/api/roborock/start', 'Spouštím úklid…');
    bindRr('[data-act="rr-pause"]', '/api/roborock/pause', 'Pozastavuji…');
    bindRr('[data-act="rr-dock"]', '/api/roborock/dock', 'Posílám do stanice…');

    const ttsInput = card.querySelector('#tts-input');
    const doSpeak = async () => {
      const txt = (ttsInput?.value || '').trim();
      if (!txt) return showToast('Napiš větu, kterou má obývák říct');
      showToast('Generuji český hlas a posílám na TV…');
      const res = await sendBridgeCommand('/api/tts/speak', { text: txt }, 18000);
      showToast(res?.ok ? res.message : (res?.error || 'TTS chyba'));
    };
    card.querySelector('[data-act="tts-speak"]')?.addEventListener('click', doSpeak);
    ttsInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSpeak(); });

    liveCards.appendChild(card);
  }

  // --- 3. Router & Internet Stats + Kdo je doma + Speed Test ---
  const net = bridgeState.network;
  if (net) {
    const sp = net.speedTest;
    const card = document.createElement('div');
    card.className = 'live-card connected';
    const peopleHtml = (net.presence?.peopleHome || []).map(p => `<span class="presence-pill">${p.icon} ${p.label}</span>`).join('')
      || '<span class="live-card-meta" style="margin:0">Nikdo na Wi-Fi</span>';
    card.innerHTML = `
      <div class="live-card-head">
        <span class="live-card-title">🌐 Router ${net.router?.name || 'EconetAPS'} & Síť</span>
        <span class="live-card-badge ok">${net.presence?.totalDevices || 0} zařízení</span>
      </div>
      <div class="net-grid">
        <div class="net-stat"><div class="net-stat-k">Router</div><div class="net-stat-v">${net.router?.pingMs != null ? net.router.pingMs + ' ms' : '—'}</div></div>
        <div class="net-stat"><div class="net-stat-k">Internet</div><div class="net-stat-v">${net.internet?.pingMs != null ? net.internet.pingMs + ' ms' : '—'}</div></div>
        <div class="net-stat"><div class="net-stat-k">Download</div><div class="net-stat-v">${sp?.downloadMbps != null ? sp.downloadMbps + ' Mbps' : '—'}</div></div>
      </div>
      ${sp ? `<div class="live-card-meta" style="margin-bottom:5px">Upload: ${sp.uploadMbps ?? '—'} Mbps · Odezva: ${sp.responsivenessRpm ?? '—'} RPM · RTT: ${sp.baseRttMs ?? '—'} ms</div>` : ''}
      <div class="live-btn-row" style="margin-bottom:4px">
        <button class="live-btn accent" data-act="net-speedtest" ${bridgeState.speedTesting ? 'disabled' : ''}>${bridgeState.speedTesting ? 'Měřím rychlost…' : '⚡ Změřit rychlost internetu'}</button>
      </div>
      <div class="live-card-meta" style="margin:4px 0 2px">Kdo je doma:</div>
      <div class="presence-row">${peopleHtml}</div>
    `;
    card.querySelector('[data-act="net-speedtest"]')?.addEventListener('click', async () => {
      bridgeState.speedTesting = true;
      renderBridgeUI();
      showToast('Měřím reálnou rychlost internetu (~8 s)…');
      const res = await sendBridgeCommand('/api/network/speedtest', {}, 35000);
      bridgeState.speedTesting = false;
      if (res?.ok) {
        showToast(`Rychlost: ↓ ${res.downloadMbps} Mbps · ↑ ${res.uploadMbps} Mbps`);
      } else {
        showToast('Speed test chyba: ' + (res?.error || 'neznámá'));
      }
      pollBridge();
    });
    liveCards.appendChild(card);
  }
}

async function pollBridge() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2500);
    const r = await fetch(BRIDGE_URL + '/api/status', { signal: ctrl.signal });
    clearTimeout(t);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    bridgeState.connected = true;
    bridgeState.tv = data.tv || null;
    bridgeState.roborock = data.roborock || null;
    bridgeState.network = data.network || null;
    if (data.tv?.name) devMap.tv.name = data.tv.name;
    if (data.roborock?.name) devMap.roborock.name = data.roborock.name;
    renderBridgeUI();
  } catch {
    if (bridgeState.connected) {
      bridgeState.connected = false;
      renderBridgeUI();
    }
  }
}

document.getElementById('bridge-pill')?.addEventListener('click', togglePop);
pollBridge();
setInterval(pollBridge, 10000);
