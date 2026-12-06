import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast, StaticGeometryGenerator } from 'three-mesh-bvh';
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const $ = s => document.querySelector(s);
const canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.localClippingEnabled = false;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.05, 2000);
camera.position.set(28, 14, 22);

// Blender (x,y,z) -> three (x, z, -y)
const B = (x, y, z) => new THREE.Vector3(x, z, -y);

// lights
const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x6b5a45, 0.9); scene.add(hemi);
const amb = new THREE.AmbientLight(0xfff3e6, 0.35); scene.add(amb);
const sun = new THREE.DirectionalLight(0xfff1dc, 3.0);
const sunDir = new THREE.Vector3(0.229, 0.743, -0.629).normalize();
const center = B(7, 3, 1.5);
sun.position.copy(center).addScaledVector(sunDir, 60); sun.target.position.copy(center);
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 140 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

new RGBELoader().load('sky.hdr', tex => {
  tex.mapping = THREE.EquirectangularReflectionMapping;
  scene.background = tex; scene.environment = tex;
  scene.environmentIntensity = 0.8; scene.backgroundIntensity = 1.0;
});

// clipping planes
const cutY = new THREE.Plane(new THREE.Vector3(0, -1, 0), 99);
const cutX = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 99);
renderer.clippingPlanes = [cutY, cutX];

// load model
const groups = {};
let collider = null; const collidables = [];
const draco = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
const loader = new GLTFLoader().setDRACOLoader(draco);
loader.load('house.glb', gltf => {
  const root = gltf.scene;
  root.traverse(o => {
    if (o.name && o.name.startsWith('L_')) groups[o.name] = o;
    if (o.isMesh) {
      const m = o.material; const nm = (o.name + ' ' + (m && m.name || '')).toLowerCase();
      const glass = nm.includes('glass') || nm.includes('water') || (m && m.transparent);
      if (m) {
        m.side = THREE.DoubleSide;
        if (glass) { m.transparent = true; m.depthWrite = false; if (m.opacity > 0.5 && nm.includes('glass')) m.opacity = 0.18; }
        if (m.map) m.map.anisotropy = 8;
        if ((m.name === 'Roof_Tiles_Anthracite' || m.name === 'Stone_Cladding') && m.map && !m.userData.grey) { m.userData.grey = 1; greyMap(m, m.name === 'Stone_Cladding' ? 0.12 : 0); }
      }
      o.castShadow = !glass && !nm.startsWith('terrain'); o.receiveShadow = true;
      if ((!glass || nm.includes('water')) && !/rail|planter|lounger|shrub/.test(nm)) collidables.push(o);
    }
  });
  scene.add(root);
  buildCollider();
  $('#load').style.display = 'none';
  setMode('orbit');
}, e => { if (e.total) { const p = Math.round(e.loaded / e.total * 100); $('#pct').textContent = p + ' %'; $('#bar i').style.width = p + '%'; } },
err => { $('#load').innerHTML = 'Chyba načítání: ' + err.message; });

function greyMap(m, keep = 0) {
  const img = m.map.image; if (!img || !img.width) return;
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height), a = d.data;
  for (let i = 0; i < a.length; i += 4) { const l = 0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2]; a[i] = l + (a[i] - l) * keep; a[i + 1] = l + (a[i + 1] - l) * keep; a[i + 2] = Math.min(255, l * 1.04 + (a[i + 2] - l) * keep); }
  x.putImageData(d, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = m.map.colorSpace; t.wrapS = m.map.wrapS; t.wrapT = m.map.wrapT;
  t.flipY = m.map.flipY; t.anisotropy = 8; t.repeat.copy(m.map.repeat); t.offset.copy(m.map.offset); m.map = t; m.needsUpdate = true;
}
function buildCollider() {
  const vis = collidables.filter(m => { let o = m; while (o) { if (!o.visible) return false; o = o.parent; } return true; });
  if (collider) { collider.geometry.disposeBoundsTree(); collider.geometry.dispose(); }
  const gen = new StaticGeometryGenerator(vis); gen.attributes = ['position'];
  const g = gen.generate(); g.computeBoundsTree();
  collider = new THREE.Mesh(g); collider.visible = false;
}

// controls
const orbit = new OrbitControls(camera, canvas);
orbit.target.copy(B(6.3, 4.5, 2)); orbit.enableDamping = true; orbit.maxDistance = 150; orbit.minDistance = 1;
orbit.update();
let mode = 'orbit';
const player = { p: B(5.0, 13.2, 0.0), vy: 0, yaw: Math.PI, pitch: 0 }; // on the south deck facing the living room
const keys = {};
const isTouch = matchMedia('(pointer: coarse)').matches;
function setMode(m) {
  mode = m; $('#mWalk').classList.toggle('on', m === 'walk'); $('#mOrbit').classList.toggle('on', m === 'orbit');
  orbit.enabled = m === 'orbit'; $('#cross').style.display = m === 'walk' ? 'block' : 'none';
  $('#joy').style.display = (m === 'walk' && isTouch) ? 'block' : 'none';
  if (m === 'walk') { camera.fov = 70; camera.updateProjectionMatrix(); if (!isTouch) canvas.requestPointerLock?.(); }
  else { document.exitPointerLock?.(); camera.fov = 50; camera.updateProjectionMatrix(); }
  $('#help').innerHTML = m === 'walk'
    ? (isTouch ? 'Levý kruh = chůze, tažení prstem = rozhlížení. Ťuknutím zobrazíte místnost.' :
      'Klikněte do scény (zamknutí myši). <b>WASD</b>/šipky = chůze, myš = rozhlížení, <b>Shift</b> = rychle, <b>Mezerník</b> = skok, <b>E</b> = název místnosti, <b>F</b> = létání skrz zdi, <b>Esc</b> = uvolnit myš.')
    : 'Levé tlačítko = otáčení, pravé = posun, kolečko = zoom. Klik na místnost ukáže její název.';
}
$('#mWalk').onclick = () => setMode('walk');
$('#mOrbit').onclick = () => setMode('orbit');
$('#hide').onclick = () => { $('#ui').style.display = 'none'; $('#show').style.display = 'block'; };
$('#show').onclick = () => { $('#ui').style.display = 'block'; $('#show').style.display = 'none'; };
canvas.addEventListener('click', e => {
  if (mode === 'walk' && !isTouch && document.pointerLockElement !== canvas) { canvas.requestPointerLock(); return; }
  if (mode === 'orbit') pickRoom(e.clientX, e.clientY);
});
let fly = false;
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'KeyE' && mode === 'walk') pickRoom(innerWidth / 2, innerHeight / 2);
  if (e.code === 'KeyF') fly = !fly;
  if (e.code === 'Space' && mode === 'walk' && player.vy === 0) player.vy = 3.6;
});
addEventListener('keyup', e => keys[e.code] = false);
addEventListener('mousemove', e => {
  if (mode !== 'walk' || document.pointerLockElement !== canvas) return;
  player.yaw -= e.movementX * 0.0022; player.pitch -= e.movementY * 0.0022;
  player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
});
// touch: joystick + look
let joy = { id: null, x: 0, y: 0 }, look = { id: null, x: 0, y: 0 };
const jEl = $('#joy');
canvas.addEventListener('touchstart', e => { for (const t of e.changedTouches) { if (look.id === null) { look = { id: t.identifier, x: t.clientX, y: t.clientY, sx: t.clientX, sy: t.clientY, t: performance.now() }; } } }, { passive: true });
canvas.addEventListener('touchmove', e => { for (const t of e.changedTouches) if (t.identifier === look.id && mode === 'walk') {
  player.yaw -= (t.clientX - look.x) * 0.005; player.pitch -= (t.clientY - look.y) * 0.005; player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch)); look.x = t.clientX; look.y = t.clientY; } }, { passive: true });
canvas.addEventListener('touchend', e => { for (const t of e.changedTouches) if (t.identifier === look.id) {
  if (Math.hypot(t.clientX - look.sx, t.clientY - look.sy) < 8 && performance.now() - look.t < 300) pickRoom(t.clientX, t.clientY); look.id = null; } });
jEl.addEventListener('touchstart', e => { e.preventDefault(); joy.id = e.changedTouches[0].identifier; }, { passive: false });
jEl.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === joy.id) {
  const r = jEl.getBoundingClientRect(); let dx = (t.clientX - r.left - 60) / 50, dy = (t.clientY - r.top - 60) / 50; const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
  joy.x = dx; joy.y = dy; jEl.firstElementChild.style.transform = `translate(${dx * 40}px,${dy * 40}px)`; } }, { passive: false });
jEl.addEventListener('touchend', e => { joy = { id: null, x: 0, y: 0 }; jEl.firstElementChild.style.transform = ''; });

// UI: levels, cuts, brightness
document.querySelectorAll('[data-g]').forEach(cb => cb.onchange = () => { const g = groups[cb.dataset.g]; if (g) g.visible = cb.checked; buildCollider(); });
const ISO = { ground: ['L_ground', 'L_site', 'L_basement'], attic: ['L_attic', 'L_ground', 'L_basement', 'L_site'], basement: ['L_basement'], all: Object.keys({ L_roof: 1, L_attic: 1, L_ground: 1, L_basement: 1, L_site: 1 }) };
document.querySelectorAll('[data-iso]').forEach(b => b.onclick = () => {
  const show = ISO[b.dataset.iso];
  document.querySelectorAll('[data-g]').forEach(cb => { cb.checked = show.includes(cb.dataset.g); groups[cb.dataset.g] && (groups[cb.dataset.g].visible = cb.checked); });
  const cut = { ground: 2.35, attic: 5.5, basement: -0.6, all: 9 }[b.dataset.iso];
  $('#cut').value = cut; applyCut(); buildCollider();
});
function applyCut() {
  const v = +$('#cut').value; cutY.constant = v >= 8.95 ? 99 : v; $('#cutv').textContent = v >= 8.95 ? 'vyp.' : v.toFixed(2) + ' m';
  const x = +$('#cutx').value; cutX.constant = x >= 16.95 ? 99 : x; $('#cutxv').textContent = x >= 16.95 ? 'vyp.' : x.toFixed(2) + ' m';
}
$('#cut').oninput = applyCut; $('#cutx').oninput = applyCut;
$('#bri').oninput = () => { const v = +$('#bri').value; hemi.intensity = 0.9 * v; amb.intensity = 0.35 * v; scene.environmentIntensity = 0.8 * v; };

// rooms (Blender plan coords, metres) for click labels
const ROOMS = [
  [0, 3.1, '1.02 Obývací pokoj', 36.4, 'dřevěné parkety', [0.625, 5.8, 7.65, 10.8]],
  [0, 3.1, '1.03 Jídelna', 17.85, 'dřevěné parkety', [8.15, 4.0, 12.13, 8.3]],
  [0, 3.1, '1.04 Kuchyně', 11.4, 'dřevěné parkety', [8.15, 0.5, 11.4, 4.0]],
  [0, 3.1, '1.05 Koupelna', 4.93, 'keramická dlažba', [3.85, 0.5, 5.45, 3.9]],
  [0, 3.1, '1.06 Ložnice', 16.75, 'dřevěné parkety', [0.5, 0.5, 3.75, 5.5]],
  [0, 3.1, '1.01 Chodba + schodiště', 6.3, 'dřevěné parkety', [3.85, 4.0, 7.85, 5.5]],
  [-3.2, 6.2, 'Schodiště', null, 'dub', [5.75, 0.5, 7.85, 3.9]],
  [-0.4, 3.1, 'Krytá terasa', null, 'terasová prkna', [8.15, 8.3, 12.63, 11.3]],
  [-2, 3, 'Bazén', null, 'cca 2,9 × 4,4 m', [12.63, 8.3, 16.6, 14.6]],
  [-0.2, 2, 'Zelená střecha garáže + vířivka', 93, 'extenzivní vegetace', [8.15, -9, 16.3, 8.3]],
  [3.1, 6.3, '2.04 Kuchyně + obývací pokoj', 30.9, 'dřevěné parkety', [8.15, 1.64, 12.13, 10.8]],
  [3.1, 6.3, '2.03 Pokoj', 18.1, 'dřevěné parkety', [4.35, 5.8, 8.05, 10.8]],
  [3.1, 6.3, '2.02 Pokoj', 17.7, 'dřevěné parkety', [0.625, 5.8, 4.25, 10.8]],
  [3.1, 6.3, '2.01 Hala', 6.09, 'dřevěné parkety', [2.95, 4.0, 7.85, 5.5]],
  [3.1, 6.3, '2.05 WC / prádelna', 4.5, 'keramická dlažba', [3.25, 0.5, 5.45, 3.9]],
  [3.1, 6.3, '2.06 Koupelna', 8.34, 'keramická dlažba', [0.5, 2.4, 2.85, 5.5]],
  [-3.3, -0.2, '0.02 Wellness (sauna)', 18.85, 'dřevěné parkety', [0.5, 0.5, 3.75, 5.45]],
  [-3.3, -0.2, '0.03 Koupelna / sprcha', 5.45, 'keramická dlažba', [3.85, 0.5, 5.45, 3.9]],
  [-3.3, -0.2, '0.01 Vstupní hala', 29.15, 'keramická dlažba', [8.15, 0.5, 11.45, 5.45]],
  [-3.4, -0.2, 'Garáž', 54.75, 'betonová podlaha', [9.85, -9, 16.3, 0]],
];
const ray = new THREE.Raycaster(); ray.firstHitOnly = true;
let roomTimer;
function pickRoom(cx, cy) {
  ray.setFromCamera(new THREE.Vector2(cx / innerWidth * 2 - 1, -cy / innerHeight * 2 + 1), camera);
  const vis = []; scene.traverseVisible(o => { if (o.isMesh) vis.push(o); });
  ray.firstHitOnly = false;
  const hits = ray.intersectObjects(vis, false).filter(h => !(h.object.material && h.object.material.transparent) && (cutY.distanceToPoint(h.point) > 0) && (cutX.distanceToPoint(h.point) > 0));
  ray.firstHitOnly = true;
  if (!hits.length) return;
  const p = hits[0].point; const bx = p.x, by = -p.z, bz = p.y;
  const r = ROOMS.find(r => bz >= r[0] - 0.05 && bz <= r[1] && bx >= r[5][0] && bx <= r[5][2] && by >= r[5][1] && by <= r[5][3]);
  const el = $('#room');
  el.innerHTML = r ? `<b>${r[2]}</b>${r[3] ? ' · ' + r[3] + ' m²' : ''} · ${r[4]}` : 'Exteriér';
  el.style.display = 'block'; clearTimeout(roomTimer); roomTimer = setTimeout(() => el.style.display = 'none', 4000);
}

// walk physics
const down = new THREE.Vector3(0, -1, 0), tmp = new THREE.Vector3(), dir = new THREE.Vector3();
const EYE = 1.62, RAD = 0.28, STEP = 0.42;
function groundAt(pos) {
  ray.set(tmp.set(pos.x, pos.y + STEP + 0.05, pos.z), down); ray.far = 8;
  const h = collider && ray.intersectObject(collider, false)[0];
  return h ? h.point.y : -50;
}
function blocked(pos, d, len) {
  if (!collider) return false;
  for (const hgt of [STEP + 0.08, 1.0, 1.55]) {
    ray.set(tmp.set(pos.x, pos.y + hgt, pos.z), d); ray.far = len + RAD;
    if (ray.intersectObject(collider, false)[0]) return true;
  }
  return false;
}
function walk(dt) {
  let f = 0, s = 0;
  if (keys.KeyW || keys.ArrowUp) f += 1; if (keys.KeyS || keys.ArrowDown) f -= 1;
  if (keys.KeyD || keys.ArrowRight) s += 1; if (keys.KeyA || keys.ArrowLeft) s -= 1;
  f -= joy.y; s += joy.x;
  const sp = (keys.ShiftLeft || keys.ShiftRight ? 5 : 2.2) * dt;
  const fw = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const rt = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  if (fly) {
    const look = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(player.pitch, player.yaw, 0, 'YXZ'));
    player.p.addScaledVector(look, f * sp * 1.5).addScaledVector(rt, s * sp * 1.5);
  } else {
    const mv = fw.multiplyScalar(f).add(rt.multiplyScalar(s));
    if (mv.lengthSq() > 0) {
      mv.normalize().multiplyScalar(sp);
      for (const axis of ['x', 'z']) {
        const d = new THREE.Vector3(axis === 'x' ? Math.sign(mv.x) : 0, 0, axis === 'z' ? Math.sign(mv.z) : 0);
        const len = Math.abs(mv[axis]); if (len < 1e-6) continue;
        if (!blocked(player.p, d, len)) {
          const np = player.p.clone(); np[axis] += mv[axis];
          const g = groundAt(np);
          if (g <= player.p.y + STEP) player.p.copy(np);
        }
      }
    }
    const g = groundAt(player.p);
    if (player.vy > 0 || player.p.y > g + 0.01) { player.vy -= 9.81 * dt; player.p.y += player.vy * dt; if (player.p.y <= g) { player.p.y = g; player.vy = 0; } }
    else { player.p.y += (g - player.p.y) * Math.min(1, dt * 15); player.vy = 0; }
    if (player.p.y < -40) { player.p.copy(B(5.0, 13.2, 0)); player.vy = 0; }
  }
  camera.position.set(player.p.x, player.p.y + EYE, player.p.z);
  camera.quaternion.setFromEuler(new THREE.Euler(player.pitch, player.yaw, 0, 'YXZ'));
}

addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (mode === 'walk') walk(dt); else orbit.update();
  renderer.render(scene, camera);
});
// expose for automated screenshots
window.__house = { step: (n, dt, k) => { Object.assign(keys, k); for (let i = 0; i < n; i++) walk(dt); for (const c in k) keys[c] = false; }, setMode, player, B, camera, orbit, ready: () => !!collider };
