import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const canvas = document.getElementById('scene-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.2, 450);
camera.position.set(27, 14, 24);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.485;
controls.minDistance = 4;
controls.maxDistance = 85;
controls.target.set(9.5, 2.2, -6.5);

// ---- Sky Dome Shader (smooth vertical + horizon glow) ----
const skyUniforms = {
  uTop: { value: new THREE.Color(0x4b87d6) },
  uHorizon: { value: new THREE.Color(0xdbe9f8) },
  uGround: { value: new THREE.Color(0x445940) },
};
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: skyUniforms,
  vertexShader: `
    varying vec3 vPos;
    void main() {
      vPos = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 uTop;
    uniform vec3 uHorizon;
    uniform vec3 uGround;
    varying vec3 vPos;
    void main() {
      float h = vPos.y;
      vec3 col = h >= 0.0
        ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.55))
        : mix(uHorizon, uGround, pow(clamp(-h * 3.0, 0.0, 1.0), 0.7));
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(220, 32, 20), skyMat));
scene.fog = new THREE.FogExp2(0xdbe9f8, 0.0042);

// ---- Lights ----
const hemiLight = new THREE.HemisphereLight(0xd9ebff, 0x48573d, 0.65);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff5e4, 2.4);
sunLight.position.set(28, 34, -22);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 110;
const d = 28;
sunLight.shadow.camera.left = -d;
sunLight.shadow.camera.right = d;
sunLight.shadow.camera.top = d;
sunLight.shadow.camera.bottom = -d;
sunLight.shadow.bias = -0.0005;
sunLight.shadow.normalBias = 0.02;
scene.add(sunLight);

// Zone interior & outdoor point lights (glTF Y-up: x=X, y=Z, z=-Y)
const zoneLights = {
  living:    new THREE.PointLight(0xffb86b, 0, 14, 1.6),
  dining:    new THREE.PointLight(0xffb86b, 0, 12, 1.6),
  fireplace: new THREE.PointLight(0xff7733, 0, 8, 1.8),
  master:    new THREE.PointLight(0xffbc73, 0, 14, 1.6),
  pergola:   new THREE.PointLight(0xffb463, 0, 11, 1.6),
  jacuzzi:   new THREE.PointLight(0x4de4ff, 0, 9, 1.6),
  pool:      new THREE.PointLight(0x38d9ff, 0, 14, 1.5),
};
zoneLights.living.position.set(3.8, 2.3, -9.2);
zoneLights.dining.position.set(9.6, 2.3, -6.0);
zoneLights.fireplace.position.set(6.5, 1.1, -10.3);
zoneLights.master.position.set(9.6, 5.1, -6.7);
zoneLights.pergola.position.set(13.8, 2.3, -6.5);
zoneLights.jacuzzi.position.set(14.1, 0.7, -2.1);
zoneLights.pool.position.set(16.0, 0.2, -13.2);
Object.values(zoneLights).forEach(l => scene.add(l));

const lightToggles = {
  living: true, dining: true, fireplace: true, master: true,
  pergola: true, jacuzzi: true, pool: true,
};

// ---- Mood Presets (dramatic visible changes!) ----
const MOODS = {
  morning: {
    top: 0x5c9be6, horizon: 0xffe6cc, ground: 0x4b5c42, fog: 0xe8e4db, fogDens: 0.004,
    sunPos: [-28, 20, -24], sunCol: 0xffe1b5, sunInt: 2.3, hemiInt: 0.72,
    exposure: 1.05, intMult: 0.15, poolMult: 0.15, emWarm: 0.4, emPool: 0.4,
  },
  afternoon: {
    top: 0x3b7dd8, horizon: 0xd6e8fb, ground: 0x44593e, fog: 0xd6e8fb, fogDens: 0.0036,
    sunPos: [26, 36, -24], sunCol: 0xfff8eb, sunInt: 2.7, hemiInt: 0.78,
    exposure: 1.08, intMult: 0.05, poolMult: 0.1, emWarm: 0.25, emPool: 0.3,
  },
  sunset: {
    top: 0x2b3e72, horizon: 0xf08c55, ground: 0x2a2f28, fog: 0x9c6d63, fogDens: 0.0045,
    sunPos: [38, 10, -14], sunCol: 0xff8a47, sunInt: 2.2, hemiInt: 0.42,
    exposure: 1.02, intMult: 1.15, poolMult: 1.0, emWarm: 2.4, emPool: 2.2,
  },
  evening: {
    top: 0x101c3a, horizon: 0x52456e, ground: 0x141b16, fog: 0x20273d, fogDens: 0.0052,
    sunPos: [36, 4, -8], sunCol: 0x8fa8ff, sunInt: 0.45, hemiInt: 0.24,
    exposure: 1.12, intMult: 2.6, poolMult: 2.8, emWarm: 4.5, emPool: 4.8,
  },
  night: {
    top: 0x050914, horizon: 0x101b33, ground: 0x090d0a, fog: 0x090f1d, fogDens: 0.006,
    sunPos: [-22, 26, 18], sunCol: 0x6f8ec9, sunInt: 0.28, hemiInt: 0.14,
    exposure: 1.15, intMult: 3.4, poolMult: 3.6, emWarm: 5.5, emPool: 6.0,
  },
};

let currentMood = 'afternoon';
const emissiveMats = { warm: [], fire: [], pool: [], jacuzzi: [] };

function applyLighting() {
  const m = MOODS[currentMood];
  skyUniforms.uTop.value.setHex(m.top);
  skyUniforms.uHorizon.value.setHex(m.horizon);
  skyUniforms.uGround.value.setHex(m.ground);
  scene.fog.color.setHex(m.fog);
  scene.fog.density = m.fogDens;

  sunLight.position.set(...m.sunPos);
  sunLight.color.setHex(m.sunCol);
  sunLight.intensity = m.sunInt;
  hemiLight.intensity = m.hemiInt;
  renderer.toneMappingExposure = m.exposure;

  const baseInt = { living: 9, dining: 8, fireplace: 5, master: 9, pergola: 7, jacuzzi: 7, pool: 12 };
  for (const [k, light] of Object.entries(zoneLights)) {
    const mult = (k === 'pool' || k === 'jacuzzi') ? m.poolMult : m.intMult;
    const on = lightToggles[k] !== false;
    light.intensity = on ? baseInt[k] * mult : 0;
  }
  emissiveMats.warm.forEach(mat => { mat.emissiveIntensity = (lightToggles.living || lightToggles.master) ? m.emWarm : 0.05; });
  emissiveMats.fire.forEach(mat => { mat.emissiveIntensity = lightToggles.fireplace ? Math.max(1.2, m.emWarm * 1.3) : 0.0; });
  emissiveMats.pool.forEach(mat => { mat.emissiveIntensity = lightToggles.pool ? m.emPool : 0.0; });
  emissiveMats.jacuzzi.forEach(mat => { mat.emissiveIntensity = lightToggles.jacuzzi ? m.emPool : 0.0; });
  requestRender();
}

// ---- Load GLB & Group References ----
const groups = {};
const FLOOR_RULES = {
  exterior: { hide: [] },
  '2np':    { hide: ['Group_Roof', 'Group_Solar'] },
  '1np':    { hide: ['Group_Roof', 'Group_Solar', 'Floor_2NP'] },
  '1pp':    { hide: ['Group_Roof', 'Group_Solar', 'Floor_2NP', 'Floor_1NP'] },
};

const CAM_VIEWS = {
  overview:  { pos: [29, 13, 21],    tgt: [10.0, 2.5, -7.5] },
  exterior:  { pos: [29, 13, 21],    tgt: [10.0, 2.5, -7.5] },
  '2np':     { pos: [17, 15, 6],     tgt: [7.0, 3.8, -6.5] },
  '1np':     { pos: [18, 14, 7],     tgt: [6.8, 1.0, -6.5] },
  '1pp':     { pos: [22, 13, 12],    tgt: [9.0, -1.8, -2.0] },
  living:    { pos: [-2.5, 5.2, -20.5], tgt: [5.5, 1.4, -9.5] },
  master:    { pos: [22.5, 7.2, -8.5],  tgt: [10.0, 4.4, -6.8] },
  greenroof: { pos: [24.5, 6.2, -2.0],  tgt: [13.5, 1.4, -5.0] },
  pool:      { pos: [25.5, 6.5, -21.0], tgt: [15.6, 0.2, -13.2] },
  solar:     { pos: [14.0, 14.5, -23.0], tgt: [6.5, 5.8, -8.5] },
};

let contract = null;
fetch('./smart-home-contract.json').then(r => r.json()).then(d => { contract = d; }).catch(() => {});

const loaderEl = document.getElementById('loader');
const loaderSub = document.getElementById('loader-sub');

const gltfLoader = new GLTFLoader();
gltfLoader.load(
  './villa_v4_luxury.glb',
  (gltf) => {
    const root = gltf.scene;
    root.traverse((obj) => {
      if (obj.name && (obj.name.startsWith('Floor_') || obj.name.startsWith('Group_'))) {
        groups[obj.name] = obj;
      }
      if (obj.isMesh) {
        obj.castShadow = !obj.name.includes('Glass') && !obj.name.includes('Water') && !obj.name.includes('Lawn');
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach(mat => {
          if (!mat) return;
          if (mat.name === 'Mat_Emissive_Warm') emissiveMats.warm.push(mat);
          if (mat.name === 'Mat_Fire_Glow') emissiveMats.fire.push(mat);
          if (mat.name === 'Mat_Pool_LED') emissiveMats.pool.push(mat);
          if (mat.name === 'Mat_Jacuzzi_LED') emissiveMats.jacuzzi.push(mat);
          if (mat.name === 'Mat_Glass' || mat.name === 'Mat_Polycarbonate' || mat.name === 'Mat_Pool_Water') {
            mat.transparent = true;
            mat.depthWrite = false;
          }
        });
      }
    });
    scene.add(root);
    applyLighting();
    camera.position.set(...CAM_VIEWS.overview.pos);
    controls.target.set(...CAM_VIEWS.overview.tgt);
    controls.update();
    requestRender();
    loaderEl.classList.add('fade-out');
    setTimeout(() => loaderEl.classList.add('hidden'), 500);
  },
  (xhr) => {
    if (xhr.total) {
      loaderSub.textContent = `Loading LiDAR v4 model… ${Math.round((xhr.loaded / xhr.total) * 100)}%`;
    }
  },
  (err) => {
    console.error(err);
    loaderSub.textContent = 'Failed to load villa_v4_luxury.glb';
  }
);

// ---- Smooth Camera Tween ----
let tween = null;
function flyTo(key) {
  const v = CAM_VIEWS[key];
  if (!v) return;
  tween = {
    t0: performance.now(),
    dur: 850,
    p0: camera.position.clone(),
    p1: new THREE.Vector3(...v.pos),
    g0: controls.target.clone(),
    g1: new THREE.Vector3(...v.tgt),
  };
  requestRender();
}

// ---- Cutaway Floor Selector ----
function setFloor(floorKey) {
  const rule = FLOOR_RULES[floorKey] || FLOOR_RULES.exterior;
  Object.entries(groups).forEach(([name, obj]) => {
    obj.visible = !rule.hide.includes(name);
  });
  document.querySelectorAll('[data-floor]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.floor === floorKey);
  });
  flyTo(floorKey);
}

// ---- Inline Zone Card ----
const zoneCard = document.getElementById('zone-card');
const previewBadge = document.getElementById('preview-badge');
const zoneTitle = document.getElementById('zone-title');
const zoneMeta = document.getElementById('zone-meta');
const zoneMetrics = document.getElementById('zone-metrics');
const zoneControls = document.getElementById('zone-controls');

function openZone(zoneKey) {
  document.querySelectorAll('.zone-pill').forEach(b => b.classList.toggle('active', b.dataset.zone === zoneKey));
  if (zoneKey === 'master') setFloor('exterior');
  flyTo(zoneKey);

  const z = contract?.zones?.[zoneKey];
  if (!z) return;
  zoneTitle.textContent = z.label;
  zoneMeta.textContent = `${z.floor} · ${z.areaM2} m²`;
  zoneMetrics.innerHTML = z.metrics.map(m =>
    `<div class="metric"><div class="metric-k">${m.label}</div><div class="metric-v">${m.value}</div></div>`
  ).join('');
  zoneControls.innerHTML = '';
  z.controls.forEach(c => {
    const row = document.createElement('div');
    row.className = 'ctrl-row';
    const isOn = lightToggles[c.lightKey] !== false;
    row.innerHTML = `<span>${c.label}</span><button type="button" class="toggle-btn ${isOn ? 'on' : ''}">${isOn ? 'ON' : 'OFF'}</button>`;
    const btn = row.querySelector('button');
    btn.addEventListener('click', () => {
      const next = !(lightToggles[c.lightKey] !== false);
      lightToggles[c.lightKey] = next;
      if (c.lightKey === 'living') lightToggles.dining = next;
      btn.classList.toggle('on', next);
      btn.textContent = next ? 'ON' : 'OFF';
      applyLighting();
    });
    zoneControls.appendChild(row);
  });
  zoneCard.classList.remove('hidden');
  previewBadge.classList.remove('hidden');
}

function closeZone() {
  zoneCard.classList.add('hidden');
  previewBadge.classList.add('hidden');
  document.querySelectorAll('.zone-pill').forEach(b => b.classList.remove('active'));
}

// ---- UI Click Listeners (NEVER on hover!) ----
document.querySelectorAll('[data-mood]').forEach(btn => {
  btn.addEventListener('click', () => {
    currentMood = btn.dataset.mood;
    document.querySelectorAll('[data-mood]').forEach(b => b.classList.toggle('active', b === btn));
    applyLighting();
  });
});

document.querySelectorAll('[data-floor]').forEach(btn => {
  btn.addEventListener('click', () => {
    closeZone();
    setFloor(btn.dataset.floor);
  });
});

document.querySelectorAll('.zone-pill').forEach(btn => {
  btn.addEventListener('click', () => openZone(btn.dataset.zone));
});

document.getElementById('zone-close').addEventListener('click', closeZone);
document.getElementById('btn-reset').addEventListener('click', () => {
  closeZone();
  setFloor('exterior');
});

// ---- Gallery Lightbox ----
const GALLERY = [
  { file: 'v4_lux_06_evening_glow.png', caption: 'Evening Glow · Warm interior lighting, glowing Diamant Symfonie pool & recessed green-roof jacuzzi' },
  { file: 'v4_lux_01_south_french_windows.png', caption: 'South Facade · Flush French windows with frameless Juliet railings (no balcony), 2-pane living slider & FVE solar' },
  { file: 'v4_lux_02_west_master_pool_greenroof.png', caption: 'West & Pool View · Continuous 3-pane Master Suite window, Diamant Symfonie pool in LiDAR pit & green-roof spa' },
  { file: 'v4_lux_03_aerial_village_solar.png', caption: 'Aerial Overview · South FVE solar array, sedum green roof, pool & Hošťálková hills' },
  { file: 'v4_lux_04_int_living_dining.png', caption: '1NP Living & Dining · Warm oak, travertine, fireplace wall & Hošťálková church spire view' },
  { file: 'v4_lux_05_int_master_suite.png', caption: '2NP Master Suite (37.5 m²) · Continuous 3-pane West ribbon window & oak platform bed' },
];
const modal = document.getElementById('gallery-modal');
const gMain = document.getElementById('gallery-main');
const gCap = document.getElementById('gallery-caption');
const gThumbs = document.getElementById('gallery-thumbs');

function selectGallery(idx) {
  const item = GALLERY[idx];
  gMain.src = `./gallery/${item.file}`;
  gCap.textContent = item.caption;
  gThumbs.querySelectorAll('.thumb').forEach((t, i) => t.classList.toggle('active', i === idx));
}
GALLERY.forEach((item, idx) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'thumb' + (idx === 0 ? ' active' : '');
  b.innerHTML = `<img src="./gallery/${item.file}" alt="${item.caption}" loading="lazy" />`;
  b.addEventListener('click', () => selectGallery(idx));
  gThumbs.appendChild(b);
});
selectGallery(0);
document.getElementById('btn-gallery').addEventListener('click', () => modal.classList.remove('hidden'));
document.getElementById('gallery-close').addEventListener('click', () => modal.classList.add('hidden'));
document.getElementById('gallery-backdrop').addEventListener('click', () => modal.classList.add('hidden'));

// ---- On-Demand Render Loop (0% idle CPU/GPU) ----
let rafId = null;
let needsRender = false;

function requestRender() {
  needsRender = true;
  if (!rafId) rafId = requestAnimationFrame(tick);
}

function tick(now) {
  rafId = null;
  let keepGoing = false;

  if (tween) {
    const raw = Math.min(1, (now - tween.t0) / tween.dur);
    const e = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
    camera.position.lerpVectors(tween.p0, tween.p1, e);
    controls.target.lerpVectors(tween.g0, tween.g1, e);
    if (raw < 1) keepGoing = true;
    else tween = null;
  }

  const moved = controls.update();
  if (moved) keepGoing = true;

  if (needsRender || keepGoing) {
    renderer.render(scene, camera);
    needsRender = false;
  }
  if (keepGoing) rafId = requestAnimationFrame(tick);
}

controls.addEventListener('change', requestRender);
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  requestRender();
});

requestRender();
