import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from './vendor/meshopt_decoder.module.js';
import { showToast } from './ui.js';
import { bridgeState, sendBridgeCommand, pollBridge, initBridge, renderBridgeUI, probeBridgeOnDemand } from './bridge.js';
import { DEVICES, devMap, SYS, circuitOn, lightOn, kelvinToHex, createCardUI } from './devices.js';
import { createCutaway } from './cutaway.js';
import { buildTechRooms, buildSpaSauna } from './tech_room.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildFurnishing, loadBrandedGLB, buildRobot, buildGarageDoor, buildDriveway, makeGrassTexture, DRIVEWAY_RECTS, applyTextureQuality, setAnisoCap, overlayMat, mergeStaticMeshes } from './furnishing.js';

// Legacy placeholder furniture / equipment / driveway baked into villa_v4_luxury.glb. ALL are replaced by the procedural
// furnishing, tech rooms, articulated CAME door and new paver driveway, so they are hidden AND removed from raycasting.
// Also hidden: the front fence wall + coping (open outside parking), the chequerboard sedum patches (continuous green roof), the built-in
// jacuzzi water/benches/LED (replaced by jacuzzi_5jet.glb) and the built-in 2NP tub (replaced by freestanding_tub.glb).
// The old fireplace's baked-in TV screen + fire-glow primitives are hidden by material name (see HIDDEN_MATERIALS) - the Tulikivi Siera replaces them.
// (Kept on purpose: fireplace body/wall + chimney, 2NP bath vanity/tiles, GREENROOF_*, POOL_*, boulders, bollards, shell.)
const HIDDEN_GLB_NODES = ['1NP_Dining_Set', '1NP_Kitchen', '1NP_Guest_Bedroom', '1NP_Living_Art_Lamp', '1NP_Living_FloorLamp', '1NP_Living_LSofa',
  '1NP_Living_Rug', '1NP_Living_Tables', '1NP_Terrace_Furniture', '2NP_Bedroom_202', '2NP_Bedside', '2NP_Master_Bed', '2NP_Master_Rug',
  '2NP_Study_203', '2NP_Wardrobe', '1PP_Tanks', '1PP_Garage_Interior_EV', '1PP_WG_N_door', '1PP_WG_N_slats', 'TERRAIN_Driveway_And_Walkway',
  'TERRAIN_Front_Fence_Wall', 'TERRAIN_Front_Fence_Coping', 'GREENROOF_GreenRoof_Sedum_Patches', 'GREENROOF_Jacuzzi_Water', 'GREENROOF_Jacuzzi_Benches',
  'GREENROOF_Jacuzzi_LED', '2NP_Bath_Tub'];
const HIDDEN_MATERIALS = new Set(['Mat_Screen', 'Mat_Fire_Glow']);

// ============================================================
// 1. RENDERER, SCENE, CAMERA & CONTROLS (Andon-grade pipeline)
// ============================================================
const canvas = document.getElementById('scene-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.localClippingEnabled = true; // dynamic cutaway walls
renderer.shadowMap.autoUpdate = false; // shadow map is re-rendered only when something that casts shadows changes
const markShadowDirty = () => { renderer.shadowMap.needsUpdate = true; };

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x090e0b);
scene.fog = new THREE.FogExp2(0x2a2b52, 0.0072);

const MAX_ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());
setAnisoCap(MAX_ANISO);
// Tight frustum = maximum 24-bit depth precision (no Z-fighting shimmer on coplanar-ish surfaces)
const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.35, 350);
camera.position.set(25.5, 19.5, -24.5);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.475;
controls.minDistance = 6;
controls.maxDistance = 62;
controls.target.set(7.2, 1.0, -6.2);

// Architectural IBL: three's RoomEnvironment through PMREM -> rich soft reflections on oak, plaster, soapstone, glass, water and the Ferrari clearcoat
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
}
scene.environmentIntensity = 0.32;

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
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    return applyTextureQuality(t, MAX_ANISO);
  };
  return {
    map: useColor ? prep(`./textures/${folder}/color.jpg`, true) : null,
    normalMap: prep(`./textures/${folder}/normal.jpg`, false),
    roughnessMap: prep(`./textures/${folder}/roughness.jpg`, false),
    aoMap: prep(`./textures/${folder}/ao.jpg`, false),
  };
}

const woodPBR = loadPBRSet('wood_floor_worn', 6, 6, false);
const plasterPBR = loadPBRSet('painted_plaster_wall', 6, 6, false);
const concretePBR = loadPBRSet('concrete_floor_worn_001', 8, 8, false);
const tilesPBR = loadPBRSet('grey_tiles', 8, 8, false);

// ---- Procedural 1024² PBR floors (the villa GLB floor meshes ship WITHOUT UVs -> world-space planar UVs are generated in ensureWorldUV) ----
const FLOOR_TEX = {};
const rr = (a, b) => a + Math.random() * (b - a);
function floorCanvases() { return [0, 1, 2].map(() => { const c = document.createElement('canvas'); c.width = c.height = 1024; return c; }); }
function toTex(cv, srgb) {
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; return applyTextureQuality(t, MAX_ANISO);
}
// Warm natural European oak: 13 plank rows (tile = 2.4 m -> 0.185 m boards), staggered butt joints, varied plank tones + grain fibres, crisp seams.
function makeOakFloor() {
  const S = 1024, rows = 13, rh = S / rows;
  const [cc, cr, cb] = floorCanvases();
  const g = cc.getContext('2d'), gr = cr.getContext('2d'), gb = cb.getContext('2d');
  g.fillStyle = '#8a6a43'; g.fillRect(0, 0, S, S); gr.fillStyle = 'rgb(100,100,100)'; gr.fillRect(0, 0, S, S); gb.fillStyle = 'rgb(40,40,40)'; gb.fillRect(0, 0, S, S);
  const tones = ['#c39b69', '#b98f5c', '#cca677', '#b28853', '#c9a26f', '#bd9664', '#aa7f4e', '#d0ab7c'];
  for (let r = 0; r < rows; r++) {
    const y = r * rh, x0 = -rr(40, 520);
    let x = x0;
    while (x < S + x0 - 1) {
      const end = Math.min(x + rr(380, 760), S + x0), tone = tones[(Math.random() * tones.length) | 0], rv = Math.round(rr(88, 112)), bv = Math.round(rr(112, 140));
      for (const o of [0, S]) {
        const px = x + o, w = end - x;
        g.fillStyle = tone; g.fillRect(px, y, w, rh);
        gr.fillStyle = `rgb(${rv},${rv},${rv})`; gr.fillRect(px, y, w, rh);
        gb.fillStyle = `rgb(${bv},${bv},${bv})`; gb.fillRect(px, y, w, rh);
        for (let k = 0; k < 26; k++) {                                         // grain fibres
          const gy = y + rr(1, rh - 1), dark = Math.random() < 0.55, a = rr(0.05, 0.2), len = rr(80, w);
          g.strokeStyle = dark ? `rgba(70,42,18,${a})` : `rgba(240,210,160,${a * 0.8})`; g.lineWidth = rr(0.5, 1.8);
          g.beginPath(); g.moveTo(px + rr(0, w - len), gy); g.bezierCurveTo(px + w * 0.3, gy + rr(-2, 2), px + w * 0.7, gy + rr(-2, 2), px + w, gy + rr(-1.5, 1.5)); g.stroke();
          gb.strokeStyle = dark ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.07)'; gb.lineWidth = 1; gb.beginPath(); gb.moveTo(px, gy); gb.lineTo(px + w, gy + rr(-1, 1)); gb.stroke();
        }
        if (Math.random() < 0.07) { const kx = px + rr(20, w - 20), ky = y + rh / 2; g.fillStyle = 'rgba(75,45,20,0.45)'; g.beginPath(); g.ellipse(kx, ky, rr(3, 6), rr(2, 3.5), 0, 0, 6.283); g.fill(); }
        g.fillStyle = 'rgba(48,28,12,0.7)'; g.fillRect(px, y, 1.6, rh);       // butt-joint seam
        gr.fillStyle = 'rgb(165,165,165)'; gr.fillRect(px, y, 1.6, rh);
        gb.fillStyle = 'rgb(8,8,8)'; gb.fillRect(px, y, 2, rh);
      }
      x = end;
    }
    g.fillStyle = 'rgba(48,28,12,0.7)'; g.fillRect(0, y, S, 1.6); gr.fillStyle = 'rgb(165,165,165)'; gr.fillRect(0, y, S, 1.6); gb.fillStyle = 'rgb(8,8,8)'; gb.fillRect(0, y, S, 2.2);   // long seam
  }
  return { map: toTex(cc, true), roughnessMap: toTex(cr, false), bumpMap: toTex(cb, false) };
}
// Large-format warm greige matte porcelain: 2×2 tiles per 1.2 m tile, subtle mottling + fine grout lines.
function makeGreigeTile() {
  const S = 1024, T = S / 2;
  const [cc, cr, cb] = floorCanvases();
  const g = cc.getContext('2d'), gr = cr.getContext('2d'), gb = cb.getContext('2d');
  gr.fillStyle = 'rgb(205,205,205)'; gr.fillRect(0, 0, S, S); gb.fillStyle = 'rgb(20,20,20)'; gb.fillRect(0, 0, S, S);
  const base = ['#cdc3b4', '#d2c8b9', '#c8bdad', '#d0c6b6'];
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const x = i * T, y = j * T;
    g.fillStyle = base[(i * 2 + j + ((Math.random() * 2) | 0)) % 4]; g.fillRect(x, y, T, T);
    for (let k = 0; k < 160; k++) { const r = rr(18, 70), px = x + rr(0, T), py = y + rr(0, T), gd = g.createRadialGradient(px, py, 0, px, py, r); gd.addColorStop(0, Math.random() < 0.5 ? 'rgba(255,248,235,0.10)' : 'rgba(110,95,80,0.08)'); gd.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gd; g.fillRect(px - r, py - r, r * 2, r * 2); }
    for (let k = 0; k < 900; k++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(60,50,40,0.10)'; g.fillRect(x + rr(0, T), y + rr(0, T), rr(1, 3), rr(1, 3)); }
    gr.fillStyle = `rgb(${Math.round(rr(108, 124))},${Math.round(rr(108, 124))},${Math.round(rr(108, 124))})`; gr.fillRect(x + 5, y + 5, T - 10, T - 10);   // matte ≈ 0.45
    gb.fillStyle = 'rgb(150,150,150)'; gb.fillRect(x + 5, y + 5, T - 10, T - 10);
  }
  g.fillStyle = '#9f9585'; gr.fillStyle = 'rgb(235,235,235)'; gb.fillStyle = 'rgb(10,10,10)';
  for (const c of [g, gr, gb]) for (let i = 0; i < 2; i++) { c.fillRect(i * T - 3, 0, 6, S); c.fillRect(0, i * T - 3, S, 6); c.fillRect(S - 3, 0, 3, S); c.fillRect(0, S - 3, S, 3); }
  return { map: toTex(cc, true), roughnessMap: toTex(cr, false), bumpMap: toTex(cb, false) };
}
// Planar world-space UVs for GLB meshes that have none (floors: X/Z; vertical faces: horizontal run / Y)
function ensureWorldUV(mesh, invTile) {
  const geo = mesh.geometry;
  if (!geo || geo.attributes.uv) return;
  const pos = geo.attributes.position, nrm = geo.attributes.normal;
  mesh.updateWorldMatrix(true, false);
  const uv = new Float32Array(pos.count * 2), v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    const ny = nrm ? Math.abs(nrm.getY(i)) : 1, nx = nrm ? Math.abs(nrm.getX(i)) : 0;
    if (ny > 0.5) { uv[i * 2] = v.x * invTile; uv[i * 2 + 1] = v.z * invTile; }
    else { uv[i * 2] = (nx > 0.5 ? v.z : v.x) * invTile; uv[i * 2 + 1] = v.y * invTile; }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// Lush European lawn: procedural multi-tone meadow + blade grain (tile = 2.2 m on the terrain, UVs generated in prepareLawn)
const LAWN_TILE = 2.2;
const grassTex = makeGrassTexture(1);
applyTextureQuality(grassTex, MAX_ANISO);
const meadowTex = grassTex.clone(); meadowTex.repeat.set(95, 95); meadowTex.userData = {}; applyTextureQuality(meadowTex, MAX_ANISO);
const _gRef = new THREE.Color(0x6d8252), _gMul = new THREE.Color();
// mood grass tints were authored as absolute colours; convert to a multiplier on the (already green) texture
function grassMul(hex, k = 1) { _gMul.setHex(hex); _gMul.r = _gMul.r / _gRef.r * k; _gMul.g = _gMul.g / _gRef.g * k; _gMul.b = _gMul.b / _gRef.b * k; return _gMul; }

// Seamless Extended Meadow Disc (eliminates any floating green square edge!)
const extendedMeadowMat = new THREE.MeshStandardMaterial({
  map: meadowTex,
  roughness: 0.94,
  metalness: 0.0,
  color: new THREE.Color(0xffffff),
  envMapIntensity: 0.12,
});
const extendedMeadow = new THREE.Mesh(new THREE.CircleGeometry(155, 72), extendedMeadowMat);
extendedMeadow.rotation.x = -Math.PI / 2;
// The meadow disc is the visible ground wherever the terrain mesh dips below it. It MUST sit just under the paver / garage-slab
// level (Y -2.70): at the old Y -2.55 it blanketed the driveway, the walkway and the guest bay (the "no driveway" bug).
const MEADOW_Y = -2.72;
extendedMeadow.position.set(6, MEADOW_Y, -2);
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
sunLight.shadow.camera.near = 5;
sunLight.shadow.camera.far = 90;
const sd = 22;
sunLight.shadow.camera.left = -sd;
sunLight.shadow.camera.right = sd;
sunLight.shadow.camera.top = sd;
sunLight.shadow.camera.bottom = -sd;
sunLight.shadow.bias = -0.0005;
sunLight.shadow.normalBias = 0.035;
sunLight.target.position.set(8, 0, -6);
scene.add(sunLight, sunLight.target);

// ---- LIGHT RIG: exactly THREE real PointLights (no shadows). Every room lamp is a lightweight *virtual emitter*
// (intensity / colour / position) that syncLightRig() folds into one of them; the cosy look comes from emissive shades,
// additive floor-glow discs and the RoomEnvironment IBL, so the fragment shader evaluates 3 lights instead of 17.
const rigLights = {
  key:    new THREE.PointLight(0xffb86b, 0, 26, 1.6),   // 1NP warm interior key fill
  fill:   new THREE.PointLight(0xffb86b, 0, 22, 1.6),   // 2NP warm fill
  accent: new THREE.PointLight(0x9fdcff, 0, 30, 1.6),   // 1PP / pool / garden cool accent
};
rigLights.key.position.set(5.4, 2.2, -6.0); rigLights.fill.position.set(5.5, 5.1, -6.5); rigLights.accent.position.set(12, -0.8, -4);
for (const l of Object.values(rigLights)) { l.castShadow = false; scene.add(l); }
function makeRoomLight(color, dist, pos, rig) {
  return { rig, intensity: 0, color: new THREE.Color(color), pos: new THREE.Vector3(...pos), dist };
}
// glTF Y-up coordinates: x = Blender X, y = Blender Z, z = -Blender Y
const roomLights = {
  living:     makeRoomLight(0xffb563, 12.5, [3.5, 2.15, -8.8], 'key'),
  dining:     makeRoomLight(0xffb86b, 11.0, [9.6, 2.15, -6.0], 'key'),
  kitchen:    makeRoomLight(0xffc982, 10.5, [9.2, 2.10, -2.6], 'key'),
  guest:      makeRoomLight(0xffae5e,  9.0, [1.6, 2.05, -3.2], 'key'),
  fireplace:  makeRoomLight(0xff6b22,  7.5, [6.55, 0.62, -8.7], 'key'),   // ember light in front of the Tulikivi Siera firebox
  master:     makeRoomLight(0xffb86b, 12.0, [9.5, 5.10, -6.6], 'fill'),
  study:      makeRoomLight(0xffc478, 10.0, [5.4, 5.05, -9.6], 'fill'),
  bath2np:    makeRoomLight(0xffd9aa,  8.5, [1.6, 5.00, -3.6], 'fill'),
  bedroom2:   makeRoomLight(0xffb060,  8.5, [1.6, 5.00, -8.5], 'fill'),
  garage:     makeRoomLight(0xffe0b2, 11.5, [12.6, -0.75, 3.0], 'accent'),
  entrance:   makeRoomLight(0xffb463,  9.0, [8.4, -0.60, -3.0], 'accent'),
  tech:       makeRoomLight(0xd5e6ff,  8.0, [13.5, -0.9, -5.3], 'accent'),
  pool:       makeRoomLight(0x2cd8ff, 14.0, [16.0, 0.45, -13.2], 'accent'),
  jacuzzi:    makeRoomLight(0x42e8ff,  8.5, [14.0, 0.95, -2.1], 'accent'),
};
const saunaLamp = makeRoomLight(0xff9a45, 5.5, [1.0, -1.85, -5.0], 'accent');   // warm cedar glow inside the 1PP sauna cabin
const bollardLights = [
  makeRoomLight(0xffaa52, 10.0, [6.5, -1.0, 4.5], 'accent'),
  makeRoomLight(0xffaa52, 12.0, [8.0, 0.85, -14.2], 'accent'),
];
const rigMembers = { key: [], fill: [], accent: [] };
for (const v of [...Object.values(roomLights), saunaLamp, ...bollardLights]) rigMembers[v.rig].push(v);
const _rp = new THREE.Vector3(), _rc = new THREE.Color();
// folds the virtual emitters into the 3 real lights (intensity-weighted centroid + colour); cheap, called from applyLighting / flame flicker
function syncLightRig() {
  for (const name in rigLights) {
    const L = rigLights[name]; let sum = 0; _rp.set(0, 0, 0); _rc.setRGB(0, 0, 0);
    for (const v of rigMembers[name]) {
      const w = v.intensity; if (w <= 0) continue;
      sum += w; _rp.addScaledVector(v.pos, w); _rc.r += v.color.r * w; _rc.g += v.color.g * w; _rc.b += v.color.b * w;
    }
    if (sum > 0) { L.position.copy(_rp).multiplyScalar(1 / sum); L.color.setRGB(_rc.r / sum, _rc.g / sum, _rc.b / sum); L.intensity = sum; }
    else L.intensity = 0;
  }
}
const POOL_COL = new THREE.Color(0x2cd8ff), JAC_COL = new THREE.Color(0x42e8ff);

// ============================================================
// 4. MOODS / SCENES  (Morning · Day · Evening · Movie · Away)
// ============================================================
const MOODS = {
  evening: {
    bg: 0x0b120e, top: 0x0a0f22, horizon: 0x2a2b52, ground: 0x090e0b, fog: 0x2a2b52, fogDens: 0.0072,   // twilight blue-violet
    sunPos: [26, 28, -18], sunCol: 0x9bb8eb, sunInt: 1.05, hemiSky: 0x6a86b3, hemiGnd: 0x2c2a20, hemiInt: 0.66,
    exposure: 0.98, envInt: 0.32, grassTint: 0x768f59, intMult: 1.48, poolMult: 1.35, bollardMult: 1.45, emWarm: 4.4, emPool: 4.8,
    solarKw: 0.4, batSoc: 88, kelvin: 2700, bright: 1,
    overrides: { living: true, dining: true, kitchen: true, guest: true, fireplace: true, master: true, bedroom2: true, study: true, bath2np: true, entrance: true, tech: true, garage: true, bollards: true, pool: true, jacuzzi: true, tv: false, sauna: true },
  },
  movie: {
    bg: 0x05070a, top: 0x03050a, horizon: 0x070b16, ground: 0x050706, fog: 0x070b16, fogDens: 0.0095,   // midnight
    sunPos: [-18, 22, 16], sunCol: 0x5c7ab8, sunInt: 0.35, hemiSky: 0x2d3f63, hemiGnd: 0x0f120d, hemiInt: 0.22,
    exposure: 0.82, envInt: 0.20, grassTint: 0x455635, intMult: 0.65, poolMult: 1.35, bollardMult: 0.9, emWarm: 2.2, emPool: 4.8,
    solarKw: 0.0, batSoc: 82, kelvin: 2200, bright: 0.7,
    overrides: { living: false, dining: false, kitchen: false, guest: false, fireplace: true, master: false, bedroom2: false, study: false, bath2np: false, entrance: false, tech: true, garage: false, bollards: true, pool: true, jacuzzi: true, tv: true },
  },
  day: {
    bg: 0x131a1f, top: 0x2a4a78, horizon: 0xb9bcb2, ground: 0x1a2119, fog: 0xb9bcb2, fogDens: 0.0055,   // soft warm sky haze
    sunPos: [24, 34, -22], sunCol: 0xfff5e4, sunInt: 1.85, hemiSky: 0x9ec0e8, hemiGnd: 0x3b4532, hemiInt: 0.68,
    exposure: 1.12, envInt: 0.55, grassTint: 0x6d8252, intMult: 0.85, poolMult: 0.55, bollardMult: 0.35, emWarm: 2.2, emPool: 1.8,
    solarKw: 5.8, batSoc: 96, kelvin: 4500, bright: 1,
    overrides: { living: true, dining: true, kitchen: true, guest: false, fireplace: false, master: false, bedroom2: false, study: true, bath2np: true, entrance: true, tech: true, garage: false, bollards: false, pool: false, jacuzzi: false, tv: false },
  },
  morning: {
    bg: 0x25394f, top: 0x4580c7, horizon: 0xe6d4be, ground: 0x3f5238, fog: 0xe2c898, fogDens: 0.0062,   // golden mist
    sunPos: [-26, 22, -22], sunCol: 0xffe2b5, sunInt: 2.45, hemiSky: 0xcfe4ff, hemiGnd: 0x4a593d, hemiInt: 0.85,
    exposure: 1.05, envInt: 0.55, grassTint: 0x778c58, intMult: 0.28, poolMult: 0.35, bollardMult: 0.0, emWarm: 0.8, emPool: 1.2,
    solarKw: 6.4, batSoc: 79, kelvin: 3500, bright: 1,
    overrides: { living: false, dining: false, kitchen: true, guest: false, fireplace: false, master: false, bedroom2: false, study: false, bath2np: false, entrance: false, tech: true, garage: false, bollards: false, pool: false, jacuzzi: false, tv: false },
  },
  away: {
    bg: 0x070a0d, top: 0x04070d, horizon: 0x0b1115, ground: 0x050706, fog: 0x0b1115, fogDens: 0.0095,
    sunPos: [-22, 24, 18], sunCol: 0x4f6aa0, sunInt: 0.45, hemiSky: 0x33466b, hemiGnd: 0x10140e, hemiInt: 0.28,
    exposure: 0.90, envInt: 0.28, grassTint: 0x4a5c38, intMult: 1.0, poolMult: 0.6, bollardMult: 0.8, emWarm: 0.4, emPool: 1.0,
    solarKw: 0.2, batSoc: 91, kelvin: 2700, bright: 0.5,
    overrides: { living: false, dining: false, kitchen: false, guest: false, fireplace: false, master: false, bedroom2: false, study: false, bath2np: false, entrance: true, tech: false, garage: false, bollards: true, pool: false, jacuzzi: false, tv: false, garageDoor: false, roborock: false },
  },
};

let currentMood = 'evening';
let currentFloor = '1np';
const emissiveMats = { warm: [], fire: [], pool: [], jacuzzi: [], screen: [] };
const groups = {};
let garageDoor = null;      // articulated CAME door (furnishing.js buildGarageDoor)
let garageDoorOpenFrac = 0, garageDoorT = 0;
let roborockObj = null;
let xmasDance = false;
let xmasT0 = 0;
let xmasHome = { x: 5.1, z: -7.8, ry: 0 };
window.addEventListener('villa-christmas-dance', (e) => {
  const on = !!e.detail;
  if (on && !xmasDance && roborockObj) {
    xmasT0 = performance.now();
    xmasHome = { x: roborockObj.position.x, z: roborockObj.position.z, ry: roborockObj.rotation.y };
  }
  if (!on && xmasDance && roborockObj) {
    roborockObj.position.set(xmasHome.x, roborockObj.position.y, xmasHome.z);
    roborockObj.rotation.y = xmasHome.ry;
  }
  xmasDance = on;
  requestRender();
});
let roborockPhase = 0;
let glowRefs = {};
let furnRefs = null, techRefs = null, spaRefs = null, techGroup = null, spaGroup = null;
let meadowGroup = null, hillsGroup = null;
let fireBase = 0;
let cutaway = null;
let schedulePinsFn = null;   // set by the pin layer (declared early: setFloor() may run before the pin code initialises)
let poolEnclosure = [];
let poolCoverFrac = 0;
let valveFrac = 0;
let lawnMesh = null, lawnMaterial = null, villaRoot = null, landGroup = null;
let sceneReady = false;
const pickables = [];        // clickableTargets[]: compact list of interactive device root Objects (userData.dev) - the ONLY things hover/click raycasts test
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
  spa:        { pos: [9.5, 2.6, -8.2], tgt: [1.6, -1.9, -3.4], floor: '1pp' },
  living:     { pos: [13.5,  7.8, -17.5], tgt: [3.4,  0.8, -8.3],  floor: '1np' },
  kitchen:    { pos: [18.0,  7.0, -11.0], tgt: [9.6,  0.9, -3.0],  floor: '1np' },
  master:     { pos: [18.5, 10.5, -14.5], tgt: [9.0,  3.6, -6.5],  floor: '2np' },
  garage:     { pos: [21.0,  3.4,  17.0], tgt: [12.5, -1.8,  4.0], floor: 'exterior' },
  jacuzzi:    { pos: [22.5,  6.0,  -9.5], tgt: [14.0,  0.7, -2.1], floor: 'exterior' },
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

// Floor visibility culling: only the furnishing / tech groups of the floor being viewed are drawn.
let furnGroups = null, ferrariObj = null;
function applyFloorCulling(floor) {
  if (!furnGroups) return;
  const ext = floor === 'exterior';
  furnGroups['1np'].visible = floor === '1np' || ext;
  furnGroups['2np'].visible = floor === '2np' || ext;
  furnGroups['1pp'].visible = floor === '1pp' || ext;          // exterior keeps the garage (workbench, EV wallbox, CAME door) ...
  if (techGroup) techGroup.visible = floor === '1pp';          // ... but hides the tech-room + spa internals
  if (spaGroup) spaGroup.visible = floor === '1pp';
  if (ferrariObj) ferrariObj.visible = floor === '1pp' || (ext && garageDoorOpenFrac > 0.001);   // Ferrari lives behind the CAME door: drawn in 1PP, or from outside once the door lifts
  if (roborockObj) roborockObj.visible = floor === '1np' || ext;
}
function setFloor(floor, moveCam = true) {
  currentFloor = floor;
  markShadowDirty();
  applyFloorCulling(floor);
  const rule = FLOOR_RULES[floor] || FLOOR_RULES.exterior;
  for (const name in groups) groups[name].visible = !rule.hide.includes(name);
  const basement = floor === '1pp';
  if (lawnMesh) lawnMesh.visible = !basement;
  extendedMeadow.visible = !basement;
  if (landGroup) landGroup.visible = !basement;
  if (meadowGroup) meadowGroup.visible = !basement;
  if (hillsGroup) hillsGroup.visible = !basement;
  if (basementGround) basementGround.visible = basement;
  if (cutaway) cutaway.setMode(floor);
  if (schedulePinsFn) schedulePinsFn();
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
  else { camAnim = null; camera.position.set(...v.pos); controls.target.set(...v.tgt); controls.update(); if (cutaway) { cutaway.update(camera, controls, true); cutaway.consumeShadowDirty(); markShadowDirty(); } }
  requestRender();
}

// HUD / telemetry text: only written when the value changed and at most every 500 ms (never from the render loop)
const hudLast = new Map(), hudPending = new Map();
let hudTimer = null;
function hudSet(el, txt) {
  if (!el || hudLast.get(el) === txt) return;
  hudPending.set(el, txt);
  if (hudTimer) return;
  hudTimer = setTimeout(() => {
    hudTimer = null;
    for (const [e, t] of hudPending) if (hudLast.get(e) !== t) { hudLast.set(e, t); e.textContent = t; }
    hudPending.clear();
  }, 500);
}
// ---- lighting application (cheap: virtual emitters folded into 3 real PointLights, no allocations besides colour sets) --------------
const _c = new THREE.Color();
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
  extendedMeadowMat.color.copy(grassMul(m.grassTint, 0.9));
  if (lawnMaterial) lawnMaterial.color.copy(grassMul(m.grassTint));

  let warmSum = 0, warmN = 0;
  for (const d of DEVICES) {
    const l = roomLights[d.id];
    if (!l) continue;
    const on = lightOn(d);
    let mult = m.intMult;
    if (d.id === 'pool' || d.id === 'jacuzzi') mult = m.poolMult;
    l.intensity = on ? d.base * d.bright * mult : 0;
    if (d.id === 'fireplace') fireBase = l.intensity;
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
  if (furnRefs) {
    if (furnRefs.flame) furnRefs.flame.visible = lightOn(devMap.fireplace);
    if (furnRefs.jacWater) furnRefs.jacWater.material.color.setHex(jacOn ? 0x4fb7e8 : 0x2b6f93);
    if (furnRefs.jacGlow) furnRefs.jacGlow.visible = jacOn;
  }
  // Harvia Cilindro sauna: stove core + under-bench cedar LEDs + warm cabin light + steam follow power / LED / steam toggles
  const saunaOn = lightOn(devMap.sauna);
  if (spaRefs) {
    spaRefs.coreMat.emissiveIntensity = saunaOn ? 1.6 + (SYS.sauna.target - 60) / 40 * 2.6 : 0.05;
    spaRefs.ledMat.emissiveIntensity = saunaOn && SYS.sauna.led ? 3.0 : 0.1;
    spaRefs.steam.visible = saunaOn && SYS.sauna.steam;
  }
  saunaLamp.intensity = saunaOn ? (SYS.sauna.led ? 4.2 : 2.4) : 0;
  syncLightRig();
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
  hudSet(document.getElementById('solar-kw'), solar.toFixed(1) + ' kW');
  hudSet(document.getElementById('bat-soc'), m.batSoc + '%');
  updateUIState();
  requestRender();
}

function setMood(mood) {
  const m = MOODS[mood];
  if (!m) return;
  currentMood = mood;
  markShadowDirty();   // the sun direction changes with the scene: the ONE legitimate shadow refresh besides floor / door changes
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
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('./vendor/draco/');
gltfLoader.setDRACOLoader(dracoLoader);
const loaderEl = document.getElementById('loader');
const loaderSub = document.getElementById('loader-sub');
function upgradeMaterial(mat) {
  if (!mat || !mat.isMeshStandardMaterial) return;
  const n = mat.name || '';
  if (n === 'Mat_Lawn') {
    mat.map = grassTex;
    mat.bumpMap = grassTex; mat.bumpScale = 1.4;      // blade grain read from the same texture
    mat.normalMap = null; mat.roughnessMap = null;
    mat.roughness = 0.92;                             // matte meadow: zero plastic specular shine
    mat.metalness = 0.0;
    mat.color.set(0xffffff);
    mat.envMapIntensity = 0.1;
    mat.specularIntensity = 0.0;
    lawnMaterial = mat;
    mat.needsUpdate = true;
  } else if (n === 'Mat_Sedum_A' || n === 'Mat_Sedum_B' || n === 'Mat_Sedum_C' || n === 'Mat_Sedum_D' || n === 'Mat_Lavender' || n === 'Mat_Grass_Orn') {
    // organic natural sedum greens & muted sage (no neon / purple blobs); open green roof stays 100 % faithful
    const SEDUM = { Mat_Sedum_A: 0x58774a, Mat_Sedum_B: 0x6c8a58, Mat_Sedum_C: 0x4a6641, Mat_Sedum_D: 0x7f9372, Mat_Lavender: 0x8a9a80, Mat_Grass_Orn: 0x8a9a62 };
    mat.color.setHex(SEDUM[n]);
    if (mat.emissive) mat.emissive.setHex(0x000000);
    mat.roughness = 0.96; mat.metalness = 0.0; mat.envMapIntensity = 0.2;
    mat.needsUpdate = true;
  } else if (n === 'Mat_Oak_Floor') {
    const t = FLOOR_TEX.oak || (FLOOR_TEX.oak = makeOakFloor());
    mat.color.set(0xffffff); mat.map = t.map; mat.roughnessMap = t.roughnessMap; mat.bumpMap = t.bumpMap; mat.bumpScale = 1.1;
    mat.normalMap = null; mat.roughness = 1.0;           // roughnessMap carries the ≈0.38 satin-oil finish
    mat.metalness = 0.0; mat.envMapIntensity = 0.45;     // light glides across the boards without a mirror-like sheen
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
  } else if (n === 'Mat_Tile_Light') {
    const t = FLOOR_TEX.tile || (FLOOR_TEX.tile = makeGreigeTile());
    mat.color.set(0xffffff); mat.map = t.map; mat.roughnessMap = t.roughnessMap; mat.bumpMap = t.bumpMap; mat.bumpScale = 0.8;
    mat.normalMap = null; mat.roughness = 1.0; mat.metalness = 0.0; mat.envMapIntensity = 0.35;
    mat.needsUpdate = true;
  } else if (n === 'Mat_Bath_Green') {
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
  return hits.length > 0 ? Math.max(hits[0].point.y, MEADOW_Y) : fallback; // plants never sink below the visible ground plane
}

// TERRAIN_Lawn ships without UVs (every texel sampled one flat colour = muddy lumps): generate world-space tiling UVs, and
// sink the grid under the paver footprints so grass can never poke through the driveway / bay / walkway.
function prepareLawn(mesh) {
  const geo = mesh.geometry, pos = geo.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  let carved = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    uv[i * 2] = x / LAWN_TILE; uv[i * 2 + 1] = z / LAWN_TILE;
    for (const [x0, x1, z0, z1] of DRIVEWAY_RECTS) {
      if (x >= x0 && x <= x1 && z >= z0 && z <= z1 && pos.getY(i) > -2.85) { pos.setY(i, -2.9); carved++; break; }
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (carved) { pos.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere(); }
}

// ============================================================
// 7. LANDSCAPING, CAR & ROBOROCK (Safari-safe GLBs) + FURNISHING + TECH ROOMS
// ============================================================
// Collapse a many-mesh GLB (car: 58 meshes, roborock: 120) into one mesh per material -> far fewer draw calls.
function mergeByMaterial(root, cast = true) {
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
    const m = new THREE.Mesh(merged, mat); m.castShadow = cast; m.receiveShadow = true; out.add(m);
  }
  return out;
}

// ---- Wind: ONE shared uniform drives every blade / stem / flower head in the vertex shader (zero per-instance CPU work) ----
const windUniform = { value: 0 };
function windify(mat, heightRef) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniform;
    shader.vertexShader = 'uniform float uWindTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 iPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      #else
        vec3 iPos = vec3(0.0);
      #endif
      float wh = clamp(transformed.y / ${heightRef.toFixed(2)}, 0.0, 1.0);
      float wph = iPos.x * 0.31 + iPos.z * 0.23;
      float gust = sin(uWindTime * 1.35 + wph) * 0.65 + sin(uWindTime * 2.3 + wph * 1.9) * 0.35;
      transformed.x += gust * 0.17 * wh * wh;
      transformed.z += (gust * 0.08 + sin(uWindTime * 0.7 + wph * 0.6) * 0.05) * wh * wh;`);
  };
  mat.customProgramCacheKey = () => 'wind' + heightRef;
  return mat;
}

// ---- Czech wildflower meadow ("luční kvítí") on the backyard slope: Z -13.5..-42, X -16..32 ----
// Terrain heights come from a coarse grid of real raycasts onto the lawn mesh (bilinear in between); every interior footprint, terrace,
// pool pit and the front driveway / parking are excluded with a >= 0.40 m buffer so nothing ever grows through a floor or paver.
const MEADOW_EXCLUDE = [
  [-1.2, 16.6, -12.6, 8.4],     // 1PP / 1NP / garage / covered entrance footprint
  [-1.2, 13.2, -18.8, -7.5],    // terraces, patios, walkways
  [11.8, 19.2, -18.4, -8.8],    // pool pit + surround
  [1.5, 17.0, 6.8, 22.0],       // front driveway + outside parking
];
const MEADOW_BUFFER = 0.4;
const inMeadowExclusion = (x, z) => MEADOW_EXCLUDE.some(([x0, x1, z0, z1]) => x > x0 - MEADOW_BUFFER && x < x1 + MEADOW_BUFFER && z > z0 - MEADOW_BUFFER && z < z1 + MEADOW_BUFFER);
function buildMeadow() {
  const g = new THREE.Group(); g.name = 'Group_Meadow';
  const X0 = -16, X1 = 32, Z0 = -42, Z1 = -13.5, STEP = 1.5;
  const nx = Math.ceil((X1 - X0) / STEP) + 1, nz = Math.ceil((Z1 - Z0) / STEP) + 1;
  const grid = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) grid[j * nx + i] = groundYAt(X0 + i * STEP, Z0 + j * STEP, MEADOW_Y);   // real raycasts onto TERRAIN_Lawn
  const heightAt = (x, z) => {
    const fx = Math.min(nx - 1.001, Math.max(0, (x - X0) / STEP)), fz = Math.min(nz - 1.001, Math.max(0, (z - Z0) / STEP));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    const a = grid[j * nx + i], b = grid[j * nx + i + 1], c = grid[(j + 1) * nx + i], d = grid[(j + 1) * nx + i + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  };
  const spots = (count) => {
    const out = [];
    for (let tries = 0; out.length < count && tries < count * 12; tries++) {
      const x = X0 + Math.random() * (X1 - X0), z = Z0 + Math.random() * (Z1 - Z0);
      if (!inMeadowExclusion(x, z)) out.push([x, heightAt(x, z) - 0.02, z]);
    }
    return out;
  };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pv = new THREE.Vector3(), sv = new THREE.Vector3(), col = new THREE.Color();

  // 2,200 swaying grass tufts: TWO crossed, tapered, 2-segment quads = 8 tris per tuft (was 24)
  const parts = [];
  for (let k = 0; k < 2; k++) {
    const bg = new THREE.PlaneGeometry(0.17, 1, 1, 2), p = bg.attributes.position, cols = [];
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) + 0.5;
      p.setX(i, p.getX(i) * (1 - 0.9 * y)); p.setY(i, y); p.setZ(i, y * y * 0.13 * (k % 2 ? -1 : 1));
      col.setRGB(0.55 + 0.45 * y, 0.6 + 0.4 * y, 0.45 + 0.3 * y); cols.push(col.r, col.g, col.b);
    }
    bg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); bg.rotateY(k * Math.PI / 2 + 0.35); parts.push(bg);
  }
  const GRASS_N = 2200;
  const grass = new THREE.InstancedMesh(mergeGeometries(parts), windify(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.92, envMapIntensity: 0.15 }), 1.0), GRASS_N);
  const blade = [0x6f8f3c, 0x86a047, 0xa8a45a, 0xc9b562, 0x7d9a45, 0x93a84e, 0x5f8a3a];
  spots(GRASS_N).forEach(([x, y, z], i) => {
    const h = 0.55 + Math.random() * 0.75, w = 0.8 + Math.random() * 0.7;
    grass.setMatrixAt(i, m4.compose(pv.set(x, y, z), q.setFromEuler(e.set(0, Math.random() * 6.283, 0)), sv.set(w, h, w)));
    grass.setColorAt(i, col.setHex(blade[(Math.random() * blade.length) | 0]).offsetHSL(0, 0, (Math.random() - 0.5) * 0.06));
  });
  grass.instanceMatrix.needsUpdate = true; grass.instanceColor.needsUpdate = true; grass.frustumCulled = false; grass.name = 'Meadow_Grass'; grass.castShadow = false; g.add(grass);

  // 1,200 wildflowers: 1 slender stem quad (2 tris) + 1 tilted hexagonal bloom (6 tris) = 8 tris, same wind function
  const stemGeo = new THREE.PlaneGeometry(0.016, 0.64, 1, 1).translate(0, 0.32, 0);
  const headGeo = new THREE.CircleGeometry(0.058, 6).rotateX(-Math.PI / 2 + 0.5).translate(0, 0.65, 0);
  const stems = new THREE.InstancedMesh(stemGeo, windify(new THREE.MeshStandardMaterial({ color: 0x4f7c36, roughness: 0.9, side: THREE.DoubleSide }), 0.65), 1200);
  const heads = new THREE.InstancedMesh(headGeo, windify(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, side: THREE.DoubleSide, emissive: 0x161616 }), 0.65), 1200);
  const petals = [0xd8201c, 0xc81d25, 0xf4f2ea, 0xffffff, 0xf2d13a, 0x4a68d8, 0x5b7fe0, 0xf5c518, 0x9a6bc0, 0x7a62b8];   // poppy · daisy · cornflower · buttercup · clover/sage
  spots(1200).forEach(([x, y, z], i) => {
    const sc = 0.7 + Math.random() * 0.65;
    m4.compose(pv.set(x, y, z), q.setFromEuler(e.set((Math.random() - 0.5) * 0.25, Math.random() * 6.283, (Math.random() - 0.5) * 0.25)), sv.set(sc, sc, sc));
    stems.setMatrixAt(i, m4); heads.setMatrixAt(i, m4);
    heads.setColorAt(i, col.setHex(petals[(Math.random() * petals.length) | 0]));
  });
  for (const m of [stems, heads]) { m.instanceMatrix.needsUpdate = true; m.frustumCulled = false; m.castShadow = false; g.add(m); }
  heads.instanceColor.needsUpdate = true; stems.name = 'Meadow_Stems'; heads.name = 'Meadow_Flowers';
  return g;
}

// ---- Rolling Wallachian / Hošťálková hills (Hostýnské & Vsetínské vrchy): radius 40..232 m, heights 6..32 m, NO alpine peaks ----
const HILL_C = { x: 6, z: -2 }, HILL_R0 = 40, HILL_R1 = 232;
function hillShape(r, th) {
  const ramp = THREE.MathUtils.smoothstep(r, HILL_R0, 80), far = THREE.MathUtils.smoothstep(r, 55, HILL_R1);
  const n = 0.5 + 0.5 * (0.5 * Math.sin(th * 3 + r * 0.031 + 0.7) + 0.3 * Math.sin(th * 7 - r * 0.047 + 1.9) + 0.2 * Math.sin(th * 13 + r * 0.021 + 4.2));
  const ridge = 0.5 + 0.5 * Math.sin(r * 0.045 + th * 2 + Math.sin(th * 5) * 1.3);          // soft rolling ridge bands
  const k = 0.6 * n + 0.4 * ridge;
  return { h: (6 + 26 * (0.15 + 0.85 * far) * (0.45 + 0.55 * k)) * ramp, k, far };
}
function buildHills() {
  const g = new THREE.Group(); g.name = 'Group_Hills';
  const RINGS = 56, SEGS = 168, pos = [], cols = [], idx = [];
  const meadow = new THREE.Color(0x70a04c), spruce = new THREE.Color(0x2c5a3a), mist = new THREE.Color(0x7d9ba6), c = new THREE.Color();
  for (let i = 0; i <= RINGS; i++) {
    const t = i / RINGS, r = HILL_R0 + (HILL_R1 - HILL_R0) * Math.pow(t, 1.15);
    for (let j = 0; j <= SEGS; j++) {
      const th = (j / SEGS) * Math.PI * 2, s = hillShape(r, th);
      pos.push(HILL_C.x + Math.cos(th) * r, MEADOW_Y - 0.15 + s.h, HILL_C.z + Math.sin(th) * r);
      // lush meadow green -> deep spruce green (higher / ridge) -> misty blue-green with distance
      c.copy(meadow).lerp(spruce, THREE.MathUtils.smoothstep(r, 55, 130) * (0.55 + 0.45 * s.k));
      c.lerp(mist, THREE.MathUtils.smoothstep(r, 120, HILL_R1) * 0.85);
      c.offsetHSL(0, 0, (Math.sin(j * 1.7 + i * 0.9) * 0.5) * 0.025);
      cols.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < RINGS; i++) for (let j = 0; j < SEGS; j++) { const a = i * (SEGS + 1) + j, b = a + SEGS + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); geo.setIndex(idx);
  geo.computeVertexNormals();
  const hills = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.12 }));
  hills.name = 'Hills_Wallachia'; g.add(hills);

  // ~450 low-poly spruces on the ridges + forest edges: 2 InstancedMesh = 2 draw calls
  const cones = [[1.5, 2.3, 1.7], [1.15, 2.1, 2.9], [0.8, 1.9, 3.95]].map(([rad, h, y]) => new THREE.ConeGeometry(rad, h, 7).translate(0, y, 0));
  const foliage = new THREE.InstancedMesh(mergeGeometries(cones), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, envMapIntensity: 0.1 }), 450);
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.2, 1.4, 5).translate(0, 0.7, 0), new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1 }), 450);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pv = new THREE.Vector3(), sv = new THREE.Vector3();
  const greens = [0x1f4a2c, 0x2b5a35, 0x35653c, 0x2a5040, 0x244f30];
  let n = 0;
  for (let tries = 0; n < 450 && tries < 9000; tries++) {
    const r = 62 + Math.pow(Math.random(), 0.8) * 168, th = Math.random() * Math.PI * 2, s = hillShape(r, th);
    if (Math.random() > 0.2 + 0.8 * s.k * s.k) continue;                 // forests gather on ridges, meadows stay open
    const sc = (2.2 + Math.random() * 2.6) * (1 + s.far * 0.9);
    m4.compose(pv.set(HILL_C.x + Math.cos(th) * r, MEADOW_Y - 0.15 + s.h - 0.1, HILL_C.z + Math.sin(th) * r), q.setFromEuler(e.set(0, Math.random() * 6.283, 0)), sv.set(sc * (0.85 + Math.random() * 0.3), sc, sc * (0.85 + Math.random() * 0.3)));
    foliage.setMatrixAt(n, m4); trunks.setMatrixAt(n, m4);
    foliage.setColorAt(n, new THREE.Color(greens[(Math.random() * greens.length) | 0]).lerp(mist, THREE.MathUtils.smoothstep(r, 130, 230) * 0.6));
    n++;
  }
  foliage.count = trunks.count = n;
  foliage.instanceMatrix.needsUpdate = trunks.instanceMatrix.needsUpdate = true; foliage.instanceColor.needsUpdate = true;
  foliage.frustumCulled = trunks.frustumCulled = false;
  g.add(foliage, trunks);
  return g;
}

async function populateAssets() {
  landGroup = new THREE.Group();
  landGroup.name = 'Group_Landscaping';
  scene.add(landGroup);

  // ---- Low-poly architectural landscaping (procedural, ~12 k tris in total; was 560 k tris of scanned GLB foliage) ----
  // Faceted icosahedron / dodecahedron canopies (flat shaded), merged by material; only the 5 hero trees nearest the villa cast shadows.
  const LEAF = [0x58803c, 0x6b9444, 0x47703a, 0x7c9a52].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.92, flatShading: true, envMapIntensity: 0.3 }));
  const LEAF_SILVER = new THREE.MeshStandardMaterial({ color: 0x8aa06a, roughness: 0.9, flatShading: true, envMapIntensity: 0.3 });
  const BARK = new THREE.MeshStandardMaterial({ color: 0x5a4332, roughness: 1, flatShading: true });
  const BLADE = new THREE.MeshStandardMaterial({ color: 0x8a9e55, roughness: 0.9, side: THREE.DoubleSide, flatShading: true });
  const BLOOM = [0xe9a8c4, 0xf3e3a0, 0xd9739a].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, flatShading: true }));
  const jit = (x, y, z) => Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453 % 1;   // deterministic per-position hash -> identical vertices move together
  function blob(mat, r, x, y, z, detail = 1, sy = 0.85, dodeca = false) {
    const geo = dodeca ? new THREE.DodecahedronGeometry(r, detail) : new THREE.IcosahedronGeometry(r, detail), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 1 + 0.16 * jit(p.getX(i), p.getY(i), p.getZ(i)); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * sy, p.getZ(i) * k); }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m;
  }
  function buildTree(kind, matA, matB) {
    const g = new THREE.Group();
    const th = kind === 'olive' ? 1.25 : 1.6;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.15, th, 6), BARK); trunk.position.y = th / 2; g.add(trunk);
    if (kind === 'olive') {       // compact silvery olive crown
      g.add(blob(matA, 0.95, 0, th + 0.55, 0), blob(matB, 0.7, 0.55, th + 0.2, 0.2), blob(matB, 0.65, -0.5, th + 0.35, -0.25), blob(matA, 0.5, 0.05, th + 1.15, 0.1));
    } else {                      // broad spreading shade tree
      g.add(blob(matA, 1.35, 0, th + 0.85, 0), blob(matB, 1.0, 1.0, th + 0.5, 0.3), blob(matB, 0.95, -0.95, th + 0.55, -0.35), blob(matA, 0.85, 0.2, th + 1.65, 0.1));
    }
    return g;
  }
  function buildShrub(kind) {
    const g = new THREE.Group();
    if (kind === 'leafy') { g.add(blob(LEAF[0], 0.5, 0, 0.38, 0), blob(LEAF[1], 0.36, 0.38, 0.28, 0.12), blob(LEAF[2], 0.32, -0.34, 0.26, -0.1)); }
    else if (kind === 'hosta') { for (let i = 0; i < 5; i++) { const a = i * 1.2566; g.add(blob(LEAF[i % 3 === 0 ? 3 : 1], 0.26, Math.cos(a) * 0.28, 0.17, Math.sin(a) * 0.28, 1, 0.55, true)); } }
    else if (kind === 'bloom') { g.add(blob(LEAF[2], 0.42, 0, 0.32, 0)); for (let i = 0; i < 6; i++) { const a = i * 1.047 + 0.3; g.add(blob(BLOOM[i % 3], 0.1, Math.cos(a) * 0.3, 0.52 + (i % 2) * 0.1, Math.sin(a) * 0.3, 0, 1, true)); } }
    else {                        // fern / ornamental grass: fan of crossed tapered blades
      const n = kind === 'grass' ? 7 : 5;
      for (let i = 0; i < n; i++) {
        const bg = new THREE.PlaneGeometry(0.1, kind === 'grass' ? 0.9 : 0.7, 1, 1), p = bg.attributes.position;
        for (let v = 0; v < p.count; v++) { const t = p.getY(v) + (kind === 'grass' ? 0.45 : 0.35); p.setX(v, p.getX(v) * (1 - 0.8 * t)); }
        bg.translate(0, kind === 'grass' ? 0.45 : 0.35, 0); bg.rotateZ(((i % 3) - 1) * 0.28); bg.rotateY(i * (Math.PI / n) * 2);
        g.add(new THREE.Mesh(bg, kind === 'grass' ? BLADE : LEAF[i % 2 ? 0 : 3]));
      }
    }
    return g;
  }
  const heroRoot = new THREE.Group(), farRoot = new THREE.Group(), shrubRoot = new THREE.Group();
  const place = (obj, x, z, scale, rotY, yOff, parent) => { obj.position.set(x, groundYAt(x, z, -0.4) + yOff, z); obj.scale.setScalar(scale); obj.rotation.y = rotY; parent.add(obj); };
  const trees = [
    ['olive', -6.5, -4.0, 1.35, 0.4], ['spread', -5.8, -14.8, 1.25, 1.8], ['olive', -4.5, 6.8, 1.20, 2.5], ['spread', 1.2, 14.2, 1.15, 0.9],
    ['olive', 21.8, 4.5, 1.30, 1.2], ['spread', 22.8, -6.8, 1.35, 3.1], ['olive', 22.5, -18.5, 1.25, 4.2], ['spread', 4.2, -20.8, 1.18, 2.1],
    ['olive', -9.5, -10.5, 1.45, 5.0], ['spread', 19.5, 12.5, 1.22, 0.7],
  ];
  const HC = { x: 6, z: -6 };
  const byDist = trees.map((t, i) => [Math.hypot(t[1] - HC.x, t[2] - HC.z), i]).sort((a, b2) => a[0] - b2[0]);
  const hero = new Set(byDist.slice(0, 5).map((d) => d[1]));
  trees.forEach(([kind, x, z, sc, ry], i) => {
    const isHero = hero.has(i);
    // hero trees share 2 leaf materials -> at most 3 merged shadow-casting meshes in total
    place(buildTree(kind, isHero ? LEAF[kind === 'olive' ? 0 : 1] : (kind === 'olive' ? LEAF_SILVER : LEAF[(i % 3)]), isHero ? LEAF[kind === 'olive' ? 1 : 0] : LEAF[(i + 1) % 4]), x, z, sc, ry, -0.08, isHero ? heroRoot : farRoot);
  });
  const shrubs = [
    ['leafy', -1.2, -2.0, 0.95, 0.3], ['fern', -1.1, -3.6, 1.05, 1.1], ['hosta', -1.1, -5.1, 1.1, 2.0], ['leafy', -1.2, -6.8, 1.00, 0.8],
    ['bloom', -1.0, -8.2, 1.15, 1.7], ['grass', -1.2, -9.8, 1.1, 0.4], ['hosta', -1.1, -11.2, 1.0, 2.4],
    ['grass', 1.3, 2.4, 1.05, 0.5], ['fern', 3.1, 3.1, 0.95, 1.8],   // (no shrubs in the open outside parking X 2.2..10.3 / Z 7.7..18.5)
    ['leafy', 16.8, 5.5, 1.05, 0.6], ['grass', 16.8, 2.2, 1.1, 1.5], ['fern', 16.9, -1.2, 1.05, 2.7], ['hosta', 16.8, -4.6, 1.05, 0.9], ['bloom', 16.9, -7.2, 1.1, 1.9],
    ['grass', 19.2, -10.5, 1.15, 0.3], ['leafy', 19.3, -13.0, 1.1, 1.7], ['fern', 19.2, -15.5, 1.1, 2.9], ['hosta', 16.5, -18.3, 1.15, 0.8], ['bloom', 14.5, -18.2, 1.1, 2.1],
    ['grass', 1.5, -15.8, 1.05, 0.4], ['hosta', 4.2, -16.0, 1.1, 1.6], ['bloom', 7.5, -16.1, 1.15, 2.5], ['fern', 10.2, -15.9, 1.05, 0.9], ['leafy', -0.5, -14.8, 1.0, 1.4],
  ];
  for (const [kind, x, z, sc, ry] of shrubs) place(buildShrub(kind), x, z, sc, ry, -0.05, shrubRoot);
  // bake into one mesh per material: hero trees cast shadows, everything else is shadow-free
  farRoot.add(...shrubRoot.children.slice());   // far trees + shrubs share materials -> one shadow-free bake
  const bakedHero = mergeByMaterial(heroRoot, true), bakedFar = mergeByMaterial(farRoot, false);
  [bakedHero, bakedFar].forEach((r) => r.children.slice().forEach((c) => landGroup.add(c)));
  applyTextureQuality(landGroup);

  // Roborock in the living room
  roborockObj = buildRobot();
  roborockObj.position.set(5.1, 0.015, -7.8);
  roborockObj.userData.dev = 'roborock';
  pickables.push(roborockObj);
  (groups['Floor_1NP'] || scene).add(roborockObj);

  // Real CC0 Poly Haven furniture + procedural millwork (merged), then the LiDAR tech rooms
  loaderSub.textContent = 'Furnishing rooms…';
  const furn = await buildFurnishing({
    gltfLoader, scene, floors: { Floor_1NP: groups.Floor_1NP, Floor_2NP: groups.Floor_2NP, Floor_1PP: groups.Floor_1PP, Group_GreenRoof: groups.Group_GreenRoof },
    registerWarm: (mat) => emissiveMats.warm.push(mat),
    registerScreen: (mat) => emissiveMats.screen.push(mat),
    maxAniso: MAX_ANISO,
  });
  furnRefs = furn.refs;
  furnGroups = furn.furnGroups;
  furn.pickables.forEach((p) => pickables.push(p));
  glowRefs = furnRefs.glows;
  // Studio-quality Ferrari parked INSIDE the garage (X 9.6..15.5, door at Z 7.55): nose points outward (+Z) toward the CAME door, wheels flush on Y -2.70
  loadBrandedGLB('./models/branded/ferrari.glb', groups.Floor_1PP || scene, {
    x: 12.50, y: -2.70, z: 3.65, rotY: Math.PI, targetSize: 4.52, envMapIntensity: 0.85, floorTag: '1pp', dev: 'ev', pickables,
    // the cabin is never seen through the tinted glass: drop the 150 k-tri interior + brake discs (~35 % of the car)
    prune: /^(interior_light|interior_dark|leather|steering|carpet|trim|carbon_fibre_trim|brake$)/,
    onLoaded: (w) => { ferrariObj = w; applyFloorCulling(currentFloor); },
  });
  // flush paver driveway + guest bay + walkway (above the carved lawn, always visible incl. the basement view)
  const driveway = buildDriveway((mat) => emissiveMats.warm.push(mat));
  scene.add(driveway);
  // articulated 5-panel CAME sectional door on its L-curve track (clipped with the 1PP north wall in cutaway views)
  garageDoor = buildGarageDoor();
  (groups.Floor_1PP || scene).add(garageDoor.group);
  pickables.push(garageDoor.group);
  if (cutaway) { garageDoor.panels.forEach((p) => cutaway.adopt(p, '1pp', 'N')); cutaway.adopt(garageDoor.tracks, '1pp', 'N'); }
  garageDoor.setOpen(garageDoorOpenFrac);
  const tech = buildTechRooms(groups.Floor_1PP || scene);
  techRefs = tech.refs; techGroup = tech.group;
  tech.pickables.forEach((p) => pickables.push(p));
  // 1PP luxury spa + cedar Finnish sauna (clickable cabin -> device 'sauna')
  const spa = await buildSpaSauna(groups.Floor_1PP || scene, { registerWarm: (mat) => emissiveMats.warm.push(mat), pickables });
  spaRefs = spa.refs; spaGroup = spa.group;
  applyFloorCulling(currentFloor);
  // Wallachian meadow, rolling Valašsko hills + spruce ridges (all GPU-instanced; wind sway is a shared vertex-shader uniform)
  meadowGroup = buildMeadow(); scene.add(meadowGroup);
  hillsGroup = buildHills(); scene.add(hillsGroup);

  // cache everything the render loop needs (no traverse in animate)
  sceneReady = true;
  if (schedulePinsFn) schedulePinsFn();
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

// Only major structural meshes cast shadows into the (static) 1024² sun shadow map: 39 walls / slabs / roof / parapet meshes.
const SHADOW_CASTERS = /^(?:1NP_W1_(?!.*(?:frame|glass|hardware))|1PP_W1PP_(?!.*(?:frame|glass))|1PP_WG_[NSEW]$|2NP_W2_(?!.*(?:frame|glass|hardware))|(?:1NP|2NP|1PP)_Slab_(?!.*finish)|1NP_Column$|1NP_North_Facade_Pilasters$|1PP_Entrance_Canopy_Slab$|ROOF_Roof$|ROOF_Dormer_Roof$|ROOF_Chimney_Top$|GREENROOF_GreenRoof_Slab$|GREENROOF_Parapet$)/;
// Flat surfaces laid ON TOP of another surface: depth-biased so they can never Z-fight with their host at any distance
const OVERLAY_NAMES = /Water|Coping|Deck|Pavement|Tiles|Finish|_finish|Rug|Liner|Gravel|Sedum|Patches|LED|Retaining_Skirt/;

const KEEP_SEPARATE = /^(?:POOL_|GREENROOF_Jacuzzi|1NP_Fireplace|SOLAR_|1PP_Entrance_Door|TERRAIN_Bollard|TERRAIN_Lawn|ROOF_Skylight)/;

// pickable villa meshes by node name -> device id
function nameDev(name, pt) {
  if (name.startsWith('POOL_Water') || name.startsWith('POOL_LED') || name.startsWith('POOL_Enclosure')) return 'pool';
  if (name.startsWith('GREENROOF_Jacuzzi')) return 'jacuzzi';
  if (name === '1NP_Fireplace_Wall' || name === '1NP_Fireplace_Body') return 'fireplace';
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
      if (obj.name === 'TERRAIN_Lawn') { lawnMesh = obj; prepareLawn(obj); }
      if (obj.name === 'POOL_Enclosure_Polycarbonate' || obj.name === 'POOL_Enclosure_Ribs') poolEnclosure.push(obj);
      if (obj.isMesh) {
        const isGlass = obj.name.includes('Glass') || obj.name.includes('Water') || obj.name.includes('Polycarbonate');
        obj.castShadow = SHADOW_CASTERS.test(obj.name) && !isGlass;   // <= 45 hero architectural shadow casters (walls / slabs / roof / parapet)
        obj.receiveShadow = true;
        if (OVERLAY_NAMES.test(obj.name)) (Array.isArray(obj.material) ? obj.material : [obj.material]).forEach((m) => m && overlayMat(m));
        if (Array.isArray(obj.material)) obj.material.forEach(upgradeMaterial);
        else upgradeMaterial(obj.material);
        const mn = Array.isArray(obj.material) ? '' : (obj.material && obj.material.name);
        if (mn === 'Mat_Oak_Floor') ensureWorldUV(obj, 1 / 2.4);
        else if (mn === 'Mat_Tile_Light') ensureWorldUV(obj, 1 / 1.2);
        if (HIDDEN_MATERIALS.has(mn)) { obj.visible = false; obj.layers.set(31); }   // old baked-in TV screen / fire glow
      }
    });
    // hide every legacy furniture / equipment / driveway placeholder and exclude it from raycasting (layer 31 is never rendered or picked)
    HIDDEN_GLB_NODES.forEach((n) => {
      const o = villaRoot.getObjectByName(n);
      if (!o) { console.warn('HIDDEN_GLB_NODES: node not found', n); return; }
      o.traverse((c) => { c.visible = false; c.layers.set(31); });
    });
    applyTextureQuality(villaRoot, MAX_ANISO);
    scene.add(villaRoot);
    villaRoot.updateMatrixWorld(true);
    // pool enclosure slides along its tracks (scale about the parked end)
    poolEnclosure.forEach((o) => { o.userData.z0 = -17.4; });

    cutaway = createCutaway(villaRoot);
    // Draw-call collapse: static shell meshes that share a material AND a cutaway clip group (and parent floor) become ONE mesh.
    // Interactive / animated / raycast-by-name nodes (pool, jacuzzi, fireplace, solar, entrance, bollards, lawn) stay untouched.
    mergeStaticMeshes(villaRoot, {
      targetOf: (o) => o.parent,
      filter: (o) => !KEEP_SEPARATE.test(o.name) && o !== lawnMesh,
      extraKey: (o) => (o.userData.cutGroup ? o.userData.cutGroup.floor + o.userData.cutGroup.dir : ''),
      onMerged: (m, sample) => { if (sample.userData.cutGroup) m.userData.cutGroup = sample.userData.cutGroup; },
    });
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
  if (villaRoot && full) villaHit = firstValid(raycaster.intersectObject(villaRoot, true));   // shell is only raycast on click, never on hover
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
  if (t - lastMoveT < 120) return; // hover is throttled to >= 120 ms and only tests the compact pickables[] list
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

const devCardEl = document.getElementById('dev-card');
function openDevice(id, x = window.innerWidth * 0.75, y = window.innerHeight * 0.4) {
  if (!id) return false;
  const ok = cardUI.open(id, x, y);
  if (ok) { closeDrawer(); devCardEl.style.left = devCardEl.style.top = ''; }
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
  hudSet(document.getElementById('active-count'), `${onCount} of ${counted.length} on · ${SYS.heatpump.target.toFixed(1)}°C · ${cardUI.totalKw().toFixed(1)} kW`);
  document.getElementById('qa-garage').classList.toggle('active', devMap.garageDoor.on);
  document.getElementById('qa-roborock').classList.toggle('active', devMap.roborock.on);
  document.getElementById('qa-tv').classList.toggle('active', devMap.tv.on);
  document.getElementById('qa-pool').classList.toggle('active', devMap.pool.on);
  document.getElementById('qa-alllights').classList.toggle('active', DEVICES.some((d) => d.cat === 'light' && d.on));
  if (schedulePinsFn) schedulePinsFn();
  const loadEl = document.getElementById('load-kw');
  hudSet(loadEl, cardUI.totalKw().toFixed(1) + ' kW');
  if (!drawerEl.classList.contains('hidden') || !buildDrawerGrids.done) { buildDrawerGrids(); buildDrawerGrids.done = true; }
}

const TECH_ITEMS = [
  ['heatpump', 'IVT Tepelné čerpadlo'], ['buffer', 'Akumulační nádrž'], ['boiler', 'Dražice zásobník TUV'], ['panel', 'Rozvaděč + FVE'],
  ['sauna', 'Harvia Sauna & Spa'], ['valve', 'Hlavní uzávěr vody'], ['manifold', 'Podlahové topení'], ['poolTech', 'Bazénová technika'], ['router', 'Router & síť'], ['ev', 'EV wallbox'],
];
const techGrid = document.getElementById('tech-grid');
TECH_ITEMS.forEach(([id, label]) => {
  const b = document.createElement('button');
  b.className = 'cam-chip'; b.textContent = label;
  b.addEventListener('click', () => { setView(id === 'sauna' ? 'spa' : id === 'ev' ? 'entrance' : 'tech'); openDevice(id, 20, 200); });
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
document.getElementById('bridge-pill').addEventListener('click', () => { toggleDrawer(); probeBridgeOnDemand(); });   // the ONLY way the bridge is probed off-localhost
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
  if (cutaway) {
    if (cutaway.update(camera, controls)) keepGoing = true;
    // shadows are re-rendered ONLY when a wall's cut height really changed (> 5 cm) - never during a plain camera orbit
    if (cutaway.consumeShadowDirty()) markShadowDirty();
  }

  // CAME sectional garage door: constant-speed travel (3.4 s), eased into the articulated L-curve by garageDoor.setOpen
  const tOpen = devMap.garageDoor.on ? 1 : 0;
  if (garageDoorOpenFrac !== tOpen) {
    const dt = garageDoorT ? Math.min(0.25, (now - garageDoorT) / 1000) : 0.016;
    garageDoorT = now;
    const step = dt / 3.4;
    garageDoorOpenFrac = Math.abs(tOpen - garageDoorOpenFrac) <= step ? tOpen : garageDoorOpenFrac + Math.sign(tOpen - garageDoorOpenFrac) * step;
    SYS.garage.frac = garageDoorOpenFrac;
    if (garageDoor) garageDoor.setOpen(garageDoorOpenFrac);
    if (ferrariObj && ferrariObj.visible !== (currentFloor === '1pp' || (currentFloor === 'exterior' && garageDoorOpenFrac > 0.001))) applyFloorCulling(currentFloor);
    if (garageDoorOpenFrac === tOpen) markShadowDirty();   // the door is not a shadow caster: refresh once, when it settles
    keepGoing = true;
  } else garageDoorT = 0;
  // Pool cover: retractable enclosure slides over the water
  const tCover = SYS.pool.cover ? 1 : 0;
  if (Math.abs(poolCoverFrac - tCover) > 0.004) {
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
  if (xmasDance && roborockObj) {
    // 🎄 Christmas dance: wiggles, spins and tiny forward/back bobs in place (mirrored from the real Roborock)
    const t = (now - xmasT0) / 1000;
    const ph = (t % 4.8) / 4.8;
    let rot, bob = 0;
    if (ph < 0.25) rot = Math.sin(t * 12.5) * 0.55;                       // wiggle
    else if (ph < 0.5) rot = (ph - 0.25) / 0.25 * Math.PI * 4;             // spin
    else if (ph < 0.75) { rot = Math.sin(t * 12.5) * 0.35; bob = Math.sin(t * 6) * 0.07; } // tiny steps
    else rot = -(ph - 0.75) / 0.25 * Math.PI * 4;                          // spin back
    roborockObj.rotation.y = xmasHome.ry + rot;
    roborockObj.position.x = xmasHome.x + Math.sin(roborockObj.rotation.y) * bob;
    roborockObj.position.z = xmasHome.z + Math.cos(roborockObj.rotation.y) * bob;
    keepGoing = true;
  } else if (devMap.roborock.on && roborockObj) {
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

  // Ambient motion (all GPU / material side - no DOM, no shadow-map updates): meadow wind, Tulikivi flame flicker, jacuzzi water, sauna steam
  if (sceneReady) {
    if (meadowGroup && meadowGroup.visible) { windUniform.value = (now * 0.001) % 3600; keepGoing = true; }
    if (furnRefs) {
      if (furnRefs.flame && furnRefs.flame.visible) {
        const t = now * 0.001, kids = furnRefs.flame.children;
        for (let i = 0; i < kids.length - 1; i++) {
          const k = kids[i], ph = k.userData.ph, f = 0.82 + 0.28 * Math.sin(t * 9 + ph) + 0.16 * Math.sin(t * 17.3 + ph * 2.1);
          k.scale.set(1 - (f - 1) * 0.35, f, 1 - (f - 1) * 0.35); k.position.y = k.userData.h * f / 2; k.rotation.z = Math.sin(t * 5 + ph) * 0.1;
        }
        roomLights.fireplace.intensity = fireBase * (0.88 + 0.14 * Math.sin(t * 11) + 0.08 * Math.sin(t * 23.7));
        syncLightRig();
        keepGoing = true;
      }
      if (furnRefs.jacWater && lightOn(devMap.jacuzzi)) {
        const mp = furnRefs.jacWater.material.map; mp.offset.x = (now * 0.00006) % 1; mp.offset.y = (now * 0.00004) % 1;
        keepGoing = true;
      }
    }
    if (spaRefs && spaRefs.steam.visible) {
      const t = now * 0.001, kids = spaRefs.steam.children;
      for (let i = 0; i < kids.length; i++) { const f = (t * 0.25 + i * 0.25) % 1; kids[i].position.y = f * 0.7; kids[i].material.opacity = 0.32 * (1 - f); }
      keepGoing = true;
    }
  }

  renderer.render(scene, camera);
  updatePinsIfCameraMoved();

  if (lastFrameT) { frameTimes[frameIdx] = now - lastFrameT; frameIdx = (frameIdx + 1) % frameTimes.length; if (frameCount < frameTimes.length) frameCount++; }
  lastFrameT = keepGoing ? now : 0;
  if (keepGoing) requestRender();
}

controls.addEventListener('change', requestRender);
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  vpW = window.innerWidth; vpH = window.innerHeight;   // cached ONCE per resize - never read from layout while orbiting
  pinsDirty = true;
  requestRender();
});

function getFPS() {
  if (!frameCount) return 0;
  let sum = 0;
  for (let i = 0; i < frameCount; i++) sum += frameTimes[i];
  return Math.round((1000 / (sum / frameCount)) * 10) / 10;
}


// ============================================================
// ROOM QUICK-JUMP BAR + ANDON-STYLE 3D DEVICE PINS
// ============================================================
const ROOM_VIEWS = { living: 'living', kitchen: 'kitchen', master: 'master', spa: 'spa', garage: 'garage', tech: 'tech', pool: 'pool', jacuzzi: 'jacuzzi' };
function focusRoom(key) {
  const view = ROOM_VIEWS[key];
  if (!view) return false;
  cardUI.close(); closeDrawer();
  setView(view);
  if (key === 'garage' && !devMap.garageDoor.on) toggleDevice('garageDoor');   // open the CAME door so the Ferrari is visible
  document.querySelectorAll('#room-bar .room-btn').forEach((b) => b.classList.toggle('active', b.dataset.room === key));
  updateUIState(); schedulePins();
  return true;
}
document.querySelectorAll('#room-bar .room-btn').forEach((b) => b.addEventListener('click', () => focusRoom(b.dataset.room)));

const ICONS = {
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3Z', flame: 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9Z',
  tv: 'M3 5h18v12H3zM8 21h8', cook: 'M6 3v8M10 3v8M8 11v10M17 3c-2 2-2 6 0 8v10', bot: 'M4 12a8 8 0 0 1 16 0v4H4zM9 10h6', bed: 'M3 18V7M3 14h18v4M21 14v-3a3 3 0 0 0-3-3h-7v6',
  bath: 'M4 12h16v3a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM7 12V6a2 2 0 0 1 4 0', desk: 'M3 10h18M5 10v9M19 10v9M9 6h6v4H9z', heat: 'M12 3v18M5 8h14M5 16h14', car: 'M3 15v-3l2-5h14l2 5v3zM7 15v3M17 15v3',
  wave: 'M2 10c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2M2 16c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2', sauna: 'M5 20V9l7-5 7 5v11zM9 16h6', tech: 'M5 4h14v6H5zM5 14h14v6H5zM8 7h.01M8 17h.01',
};
const jitterless = (v, d = 0) => Number(v).toFixed(d);
const PIN_DEFS = [
  { f: 'exterior', id: 'garageDoor', label: 'Garage', icon: 'car', p: [12.5, 1.9, 7.6], on: () => devMap.garageDoor.on, rd: () => (devMap.garageDoor.on ? 'Open' : 'Closed') },
  { f: 'exterior', id: 'jacuzzi', label: 'Jacuzzi', icon: 'wave', p: [14.0, 1.5, -2.1], rd: () => jitterless(SYS.jacuzzi.target, 0) + ' °C' },
  { f: 'exterior', id: 'pool', label: 'Pool', icon: 'wave', p: [18.0, 0.9, -12.5], rd: () => jitterless(SYS.pool.temp, 0) + ' °C' },
  { f: '1np', id: 'living', label: 'Living', icon: 'bulb', p: [3.2, 1.8, -8.6] },
  { f: '1np', id: 'fireplace', label: 'Tulikivi Fire', icon: 'flame', p: [6.9, 1.6, -8.7] },
  { f: '1np', id: 'tv', label: 'LG OLED TV', icon: 'tv', p: [3.2, 1.3, -6.3] },
  { f: '1np', id: 'kitchen', label: 'Kitchen', icon: 'cook', p: [9.6, 1.9, -2.8] },
  { f: '1np', id: 'dining', label: 'Dining', icon: 'bulb', p: [9.5, 1.7, -6.2] },
  { f: '1np', id: 'roborock', label: 'Roborock', icon: 'bot', p: [5.1, 0.5, -7.8], rd: () => (devMap.roborock.on ? 'Cleaning' : 'Docked') },
  { f: '2np', id: 'master', label: 'Master Suite', icon: 'bed', p: [8.6, 4.5, -6.5] },
  { f: '2np', id: 'bath2np', label: '2NP Bath', icon: 'bath', p: [1.2, 4.3, -3.9] },
  { f: '2np', id: 'study', label: 'Study', icon: 'desk', p: [5.6, 4.3, -9.3] },
  { f: '1pp', id: 'sauna', label: 'Harvia Sauna', icon: 'sauna', p: [1.0, -0.4, -5.05], rd: () => Math.round(devMap.sauna.on ? SYS.sauna.temp : SYS.sauna.temp) + ' °C' },
  { f: '1pp', id: 'heatpump', label: 'IVT Heat Pump', icon: 'heat', p: [12.15, -0.6, -4.3], rd: () => (devMap.heatpump.on ? '38 °C' : 'Off') },
  { f: '1pp', id: 'garageDoor', label: 'Garage', icon: 'car', p: [12.5, -0.4, 5.0], on: () => devMap.garageDoor.on, rd: () => (devMap.garageDoor.on ? 'Open' : 'Closed') },
  { f: '1pp', id: 'poolTech', label: 'Pool Tech', icon: 'tech', p: [14.3, -0.6, -8.35] },
];
const pinLayer = document.getElementById('pin-layer');
let pinsVisible = true;
let vpW = window.innerWidth, vpH = window.innerHeight;      // viewport cache (updated on resize only)
const pinEls = PIN_DEFS.map((d) => {
  const el = document.createElement('button');
  el.className = 'pin'; el.hidden = true; el.type = 'button';
  el.innerHTML = `<span class="pin-in"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[d.icon]}"/></svg><span class="pin-name">${d.label}</span><span class="pin-dot"></span><span class="pin-rd"></span></span>`;
  const P = { d, el, dot: el.querySelector('.pin-dot'), rd: el.querySelector('.pin-rd'), lastTxt: null, lastOn: null, vis: false, sx: 0, sy: 0, lastX: NaN, lastY: NaN };
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    // pin screen position was cached by the projection pass: no layout read (getBoundingClientRect) anywhere
    if (!openDevice(d.id, P.sx, P.sy - 30)) return;
    const w = 300, x = Math.min(vpW - w - 12, Math.max(12, P.sx + 60));
    devCardEl.style.left = x + 'px';
    devCardEl.style.top = Math.max(70, Math.min(vpH - 340, P.sy - 50)) + 'px';
  });
  pinLayer.appendChild(el);
  return P;
});
const _pv = new THREE.Vector3();
function updatePinState() {
  for (const P of pinEls) {
    if (!P.vis) continue;
    const dev = devMap[P.d.id];
    const on = P.d.on ? P.d.on() : !!(dev && dev.on);
    if (on !== P.lastOn) { P.lastOn = on; P.el.classList.toggle('on', on); P.el.classList.toggle('cyan', !!(dev && dev.cyan)); P.el.classList.toggle('amber', !!(dev && dev.cat === 'light')); }
    const txt = P.d.rd ? P.d.rd() : '';
    if (txt !== P.lastTxt) { P.lastTxt = txt; P.rd.textContent = txt; P.rd.hidden = !txt; }
  }
}
// Pins are projected INSIDE the render loop, and ONLY when the camera matrix actually changed (or floor / device state / viewport did).
const _lastCamM = new Float32Array(16);
let pinsDirty = true;
function projectPins() {
  const show = pinsVisible && sceneReady;
  for (const P of pinEls) {
    const want = show && P.d.f === currentFloor;
    if (!want) { if (P.vis) { P.vis = false; P.el.hidden = true; } continue; }
    _pv.set(...P.d.p).project(camera);
    const inView = _pv.z < 1 && Math.abs(_pv.x) < 1.05 && Math.abs(_pv.y) < 1.05;
    if (!inView) { if (P.vis) { P.vis = false; P.el.hidden = true; } continue; }
    if (!P.vis) { P.vis = true; P.el.hidden = false; P.lastOn = null; P.lastTxt = null; P.lastX = NaN; }
    P.sx = Math.round((_pv.x * 0.5 + 0.5) * vpW); P.sy = Math.round((-_pv.y * 0.5 + 0.5) * vpH);
    if (P.sx !== P.lastX || P.sy !== P.lastY) { P.lastX = P.sx; P.lastY = P.sy; P.el.style.transform = `translate3d(${P.sx}px, ${P.sy}px, 0)`; }
  }
  updatePinState();
}
function updatePinsIfCameraMoved() {
  const e = camera.matrixWorldInverse.elements;
  let moved = pinsDirty;
  for (let i = 0; i < 16 && !moved; i++) if (e[i] !== _lastCamM[i]) moved = true;
  if (!moved) return;
  for (let i = 0; i < 16; i++) _lastCamM[i] = e[i];
  pinsDirty = false;
  projectPins();
}
// floor / device-state / visibility changes just flag the pins dirty and make sure one frame runs
function schedulePins() { pinsDirty = true; requestRender(); }
schedulePinsFn = schedulePins;
setInterval(() => { if (pinsVisible && !document.hidden) updatePinState(); }, 1500);   // live readings (text only, no layout when unchanged)
function setPinsVisible(v) {
  pinsVisible = !!v;
  document.getElementById('btn-pins').classList.toggle('active', pinsVisible);
  pinLayer.classList.toggle('hidden', !pinsVisible);
  schedulePins();
}
document.getElementById('btn-pins').addEventListener('click', () => setPinsVisible(!pinsVisible));

// Automated verification hooks
window.__villaDebug = {
  focusRoom,
  setGarageOpen: (f) => { devMap.garageDoor.on = f > 0.5; garageDoorOpenFrac = f; SYS.garage.frac = f; if (garageDoor) garageDoor.setOpen(f); applyFloorCulling(currentFloor); markShadowDirty(); renderer.render(scene, camera); },
  setPinsVisible,
  getPins: () => pinEls.filter((P) => P.vis).map((P) => P.d.id),
  getScene: () => scene,
  THREE,
  getFPS,
  getDrawCalls: () => renderer.info.render.calls,
  // P0 perf telemetry for the verification script: expect < 150 draw calls and a locked 60 FPS
  getPerf: () => {
    let pl = 0, casters = 0;
    scene.traverse((o) => { if (o.isPointLight) pl++; if (o.isMesh && o.castShadow && visibleDeep(o)) casters++; });
    return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, pointLights: pl, shadowCasters: casters };
  },
  setFloor: (f) => setView(f === 'exterior' || FLOOR_RULES[f] ? f : '1np', false),
  setScene: (m) => setMood(m),
  openDevice: (id) => openDevice(id),
  setCamera: (pos, tgt) => { camAnim = null; camera.position.set(...pos); controls.target.set(...tgt); controls.update(); if (cutaway) { cutaway.update(camera, controls, true); if (cutaway.consumeShadowDirty()) markShadowDirty(); } renderer.render(scene, camera); pinsDirty = true; updatePinsIfCameraMoved(); },
  setContinuous: (v) => { continuous = !!v; requestRender(); },
  // draw-call breakdown by top-level group (debug only; traverses once on demand)
  getSceneStats: () => {
    const out = {};
    scene.children.forEach((c) => { let n = 0; c.traverse((o) => { if (o.isMesh && visibleDeep(o)) n++; }); out[c.name || c.type] = n; });
    return out;
  },
  probeGround: (x, z) => ({ lawnY: groundYAt(x, z, null), driveway: scene.getObjectByName('Driveway') ? scene.getObjectByName('Driveway').children.length : 0 }),
  getState: () => ({ floor: currentFloor, mood: currentMood, ready: sceneReady, lights: renderer.info.render.calls, pickables: pickables.length, card: cardUI.currentId() }),
};
// Back-compat for the older verification harness (web_verify/capture.mjs)
window.__villa = {
  isReady: () => sceneReady,
  setFloor: (f) => setView(f, false),
  setMood: (m) => setMood(m === 'work' ? 'day' : m),
  setView: (key) => setView(key === 'cutaway1np' ? '1np' : key === 'cutaway2np' ? '2np' : key === 'cutaway1pp' ? '1pp' : key, false),
  toggleDevice: (id) => toggleDevice(id),
  renderNow: () => { if (cutaway) { cutaway.update(camera, controls, true); if (cutaway.consumeShadowDirty()) markShadowDirty(); } renderer.render(scene, camera); pinsDirty = true; updatePinsIfCameraMoved(); },
};

initBridge(devMap, () => { updateUIState(); requestRender(); });
requestRender();
