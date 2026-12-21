// Interior + exterior furnishing: real CC0 Poly Haven GLTFs (loaded once, cloned) blended with crisp procedural millwork.
// Procedural boxes/cylinders are collected per material and merged -> a handful of draw calls for hundreds of items.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const F1PP = -2.7, F1NP = 0.0, F2NP = 3.1;
const FURN = ['Sofa_01', 'ArmChair_01', 'CoffeeTable_01', 'coffee_table_round_01', 'dining_chair_02', 'bar_chair_round_01', 'Ottoman_01', 'Shelf_01', 'desk_lamp_arm_01', 'fern_02', 'potted_plant_02'];

// Placeholder meshes in villa_v4_luxury.glb that are replaced by detailed equipment built here.
export const HIDE_NODES = ['1PP_Tanks', '1PP_Garage_Interior_EV'];

function weaveTexture(c1, c2) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  g.fillStyle = c1; g.fillRect(0, 0, 128, 128);
  g.fillStyle = c2;
  for (let i = 0; i < 128; i += 8) { g.fillRect(i, 0, 3, 128); g.fillRect(0, i, 128, 3); }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 6); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const std = (color, rough = 0.7, metal = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });

export async function buildFurnishing(ctx) {
  const { gltfLoader, floors, scene, registerWarm } = ctx;
  const pickables = [];
  const refs = { glows: {}, evRing: null, evRingMat: null, jetMats: [], tvScreen: null };

  const MAT = {
    oak: std(0xb98a5a, 0.55), walnut: std(0x5a3d2a, 0.5), linen: std(0xe9e1d2, 0.95), linenGrey: std(0xb8b3a8, 0.95),
    sage: std(0x7f9275, 0.9), navy: std(0x2c3a52, 0.85), blush: std(0xd7b3a4, 0.9), black: std(0x15171a, 0.5, 0.3),
    brass: std(0xc79a4a, 0.3, 0.9), white: std(0xf3f1ec, 0.5), marble: std(0xe7e4de, 0.18, 0.05), steel: std(0xbfc4c9, 0.25, 0.9),
    tile: std(0xcfd3d0, 0.3), glass: std(0xcfe6f2, 0.05, 0, { transparent: true, opacity: 0.28 }), mirror: std(0xdfe8ee, 0.03, 0.95),
    rugA: std(0xffffff, 0.98, 0, { map: weaveTexture('#cdbf9f', '#b3a481') }), rugB: std(0xffffff, 0.98, 0, { map: weaveTexture('#7a8a73', '#68775f') }),
    rugC: std(0xffffff, 0.98, 0, { map: weaveTexture('#aeb7bf', '#97a1aa') }),
    art1: std(0xc9694a, 0.8), art2: std(0x3f6a74, 0.8), art3: std(0xe4c07a, 0.8), leaf: std(0x4f7a3c, 0.9), soil: std(0x3b2c22, 1),
    paint: std(0xd8d2c6, 0.9), car: std(0x23262b, 0.4, 0.4), yellow: std(0xe5b81f, 0.5), blue: std(0x2a62c9, 0.5), redM: std(0xc8261f, 0.5),
    sedum: std(0x6b8f4a, 0.95), cushion: std(0xd9d0be, 0.95), grass: std(0x4f7a3c, 0.95),
  };
  const warmMat = () => { const m = new THREE.MeshStandardMaterial({ color: 0x2a2118, emissive: 0xffc27a, emissiveIntensity: 3.8, roughness: 0.4 }); registerWarm(m); return m; };
  const lampWarm = warmMat();
  const cyanMat = new THREE.MeshStandardMaterial({ color: 0x001418, emissive: 0x2cd8ff, emissiveIntensity: 3.5 });
  const evMat = new THREE.MeshStandardMaterial({ color: 0x001810, emissive: 0x3dffa0, emissiveIntensity: 2.4 });
  refs.cyanMat = cyanMat; refs.evRingMat = evMat;

  // ---- batch merger -------------------------------------------------------------------
  class Batch {
    constructor() { this.m = new Map(); }
    add(mat, geo, x, y, z, ry = 0, rx = 0, rz = 0) {
      const g = geo.clone();
      const mtx = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
      g.applyMatrix4(mtx);
      if (!this.m.has(mat)) this.m.set(mat, []);
      this.m.get(mat).push(g);
    }
    box(mat, w, h, d, x, y, z, ry = 0) { this.add(mat, new THREE.BoxGeometry(w, h, d), x, y, z, ry); }
    cyl(mat, r, h, x, y, z, seg = 18) { this.add(mat, new THREE.CylinderGeometry(r, r, h, seg), x, y, z); }
    sph(mat, r, x, y, z) { this.add(mat, new THREE.SphereGeometry(r, 14, 10), x, y, z); }
    finish(parent, shadow = true) {
      for (const [mat, arr] of this.m) {
        const geo = mergeGeometries(arr, false);
        arr.forEach((g) => g.dispose());
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = shadow && !mat.transparent; mesh.receiveShadow = true;
        parent.add(mesh);
      }
    }
  }
  const b1 = new Batch(), b2 = new Batch(), b0 = new Batch(), bx = new Batch();

  // ---- Poly Haven GLTFs (each file loaded ONCE; clones share geometry/materials/textures) ----------
  const protos = {};
  await Promise.all(FURN.map((name) => new Promise((resolve) => {
    gltfLoader.load(`./models/furniture/${name}/${name}_1k.gltf`, (g) => {
      g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (o.material) o.material.envMapIntensity = 0.5; } });
      const box = new THREE.Box3().setFromObject(g.scene);
      const wrap = new THREE.Group(); g.scene.position.y = -box.min.y; wrap.add(g.scene);
      protos[name] = wrap; resolve();
    }, undefined, () => resolve());
  })));
  function place(name, parent, x, y, z, ry = 0, s = 1, dev = null) {
    const p = protos[name]; if (!p) return null;
    const c = p.clone(true); c.position.set(x, y, z); c.rotation.y = ry; c.scale.setScalar(s);
    if (dev) { c.userData.dev = dev; pickables.push(c); }
    parent.add(c); return c;
  }

  // ---- glow decals: soft additive floor pools (0 shadow cost) -------------------------------------------
  const glowTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const g = cv.getContext('2d'); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(cv);
  })();
  const glowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  function glow(id, parent, x, y, z, size, color) {
    const m = new THREE.MeshBasicMaterial({ map: glowTex, color, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const mesh = new THREE.Mesh(glowGeo, m); mesh.scale.set(size, 1, size); mesh.position.set(x, y + 0.012, z); mesh.renderOrder = 2;
    parent.add(mesh); (refs.glows[id] ||= []).push({ mat: m, base: 0.5 }); return mesh;
  }

  // ---- reusable procedural fixtures -------------------------------------------------------------------
  function pendant(parent, id, x, y, z, drop = 0.9, r = 0.18) {
    const g = new THREE.Group(); g.position.set(x, y, z); g.userData.dev = id; pickables.push(g);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, drop, 4), MAT.black); cord.position.y = drop / 2;
    const shade = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), MAT.brass); shade.rotation.x = Math.PI; shade.position.y = 0.02;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(r * 0.55, 12, 8), lampWarm); bulb.position.y = -0.02;
    g.add(cord, shade, bulb); parent.add(g); return g;
  }
  function floorLamp(parent, id, x, y, z) {
    const g = new THREE.Group(); g.position.set(x, y, z); g.userData.dev = id; pickables.push(g);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.025, 20), MAT.black);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1.5, 6), MAT.brass); pole.position.y = 0.76;
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.22, 0.3, 20, 1, true), lampWarm); shade.position.y = 1.55; shade.material.side = THREE.DoubleSide;
    g.add(base, pole, shade); parent.add(g); return g;
  }
  function tableLamp(parent, id, x, y, z) {
    const g = new THREE.Group(); g.position.set(x, y, z); g.userData.dev = id; pickables.push(g);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.2, 14), MAT.brass); base.position.y = 0.1;
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.18, 16, 1, true), lampWarm); shade.position.y = 0.3;
    g.add(base, shade); parent.add(g); return g;
  }
  const frame = (b, x, y, z, w, h, ry, art) => { b.box(MAT.black, w + 0.05, h + 0.05, 0.03, x, y, z, ry); b.box(art, w, h, 0.035, x, y, z, ry); };
  function rug(b, mat, x, y, z, w, d) { b.box(mat, w, 0.015, d, x, y + 0.008, z); }
  function bed(b, x, y, z, w, d, ry, lin = MAT.linen, throwM = MAT.sage) {
    // headboard toward -z in local space (rotated by ry), king = 1.8 x 2.05
    const c = Math.cos(ry), s = Math.sin(ry);
    const P = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    b.box(MAT.walnut, w + 0.1, 0.3, d + 0.05, x, y + 0.15, z, ry);
    b.box(lin, w, 0.22, d - 0.1, x, y + 0.41, z, ry);
    let [px, pz] = P(0, d * 0.22); b.box(throwM, w + 0.02, 0.05, d * 0.42, px, y + 0.54, pz, ry);
    [px, pz] = P(-w * 0.22, -d * 0.4); b.box(MAT.white, w * 0.4, 0.13, 0.42, px, y + 0.6, pz, ry);
    [px, pz] = P(w * 0.22, -d * 0.4); b.box(MAT.white, w * 0.4, 0.13, 0.42, px, y + 0.6, pz, ry);
    [px, pz] = P(0, -d / 2 - 0.05); b.box(MAT.walnut, w + 0.5, 1.15, 0.1, px, y + 0.57, pz, ry);
  }
  function nightstand(b, x, y, z, ry = 0) { b.box(MAT.walnut, 0.45, 0.45, 0.4, x, y + 0.225, z, ry); b.box(MAT.brass, 0.12, 0.012, 0.02, x, y + 0.34, z + 0.2, ry); }
  function curtains(b, x, y, z, w, h, ry = 0) { const n = Math.round(w / 0.18); for (let i = 0; i < n; i++) { const lx = -w / 2 + (i + 0.5) * (w / n); const c = Math.cos(ry), s = Math.sin(ry); b.box(MAT.linen, w / n * 0.9, h, 0.05 + 0.025 * (i % 2), x + lx * c, y + h / 2, z - lx * s, ry); } b.box(MAT.black, w + 0.2, 0.025, 0.03, x, y + h + 0.03, z, ry); }

  // ====================================================================================================
  // 1NP (floor y=0)  — Living 39.6 · Dining 16.6 · Kitchen 11.4 · Guest 16.5 · Bath 5.2 · Terrace 16.0
  // ====================================================================================================
  rug(b1, MAT.rugA, 3.4, F1NP, -8.6, 4.2, 3.0);
  place('ArmChair_01', floors.Floor_1NP, 5.3, F1NP, -7.5, -0.8);
  place('ArmChair_01', floors.Floor_1NP, 1.0, F1NP, -7.0, 0.8);
  place('Ottoman_01', floors.Floor_1NP, 5.1, F1NP, -9.2, 0.4);
  place('Shelf_01', floors.Floor_1NP, 6.0, F1NP, -6.45, Math.PI);
  place('Shelf_01', floors.Floor_1NP, 0.3, F1NP, -9.0, Math.PI / 2);
  place('fern_02', floors.Floor_1NP, 0.55, F1NP, -11.0, 0.5);
  place('potted_plant_02', floors.Floor_1NP, 6.8, F1NP, -7.0, 1.2);
  place('potted_plant_02', floors.Floor_1NP, 7.1, F1NP, -1.4, 0.2);
  floorLamp(floors.Floor_1NP, 'living', 0.6, F1NP, -7.5);
  // wall art goes on the full-height back walls (N / E) so nothing floats above the lowered stub walls
  frame(b1, 0.1, 1.7, -8.4, 1.3, 0.8, Math.PI / 2, MAT.art1); frame(b1, 0.1, 1.7, -10.0, 0.6, 0.8, Math.PI / 2, MAT.art2);
  glow('living', floors.Floor_1NP, 3.4, F1NP, -8.6, 7.5, 0xffb563); glow('fireplace', floors.Floor_1NP, 6.0, F1NP, -10.2, 3.0, 0xff7a30);

  // Dining 16.6: oak table + chairs + pendants
  b1.box(MAT.oak, 2.2, 0.05, 1.0, 9.6, 0.76, -6.0); for (const [x, z] of [[8.6, -5.6], [10.6, -5.6], [8.6, -6.4], [10.6, -6.4]]) b1.box(MAT.walnut, 0.06, 0.72, 0.06, x, 0.36, z);
  for (const x of [8.7, 9.6, 10.5]) { place('dining_chair_02', floors.Floor_1NP, x, F1NP, -5.2, Math.PI); place('dining_chair_02', floors.Floor_1NP, x, F1NP, -6.8, 0); }
  b1.box(MAT.white, 0.35, 0.02, 0.35, 9.6, 0.79, -6.0);
  rug(b1, MAT.rugC, 9.6, F1NP, -6.0, 3.2, 2.4);
  for (const x of [8.9, 9.6, 10.3]) pendant(floors.Floor_1NP, 'dining', x, 2.45, -6.0, 0.75, 0.13);
  glow('dining', floors.Floor_1NP, 9.6, F1NP, -6.0, 4.6, 0xffb86b);

  // Kitchen 11.4: island + induction hob + espresso machine + bar chairs
  b1.box(MAT.marble, 2.1, 0.93, 0.85, 9.6, 0.465, -3.0); b1.box(MAT.white, 2.2, 0.04, 0.95, 9.6, 0.95, -3.0);
  b1.box(MAT.black, 0.6, 0.012, 0.52, 9.1, 0.976, -3.0);
  for (const [dx, dz] of [[-0.14, -0.13], [0.14, -0.13], [-0.14, 0.13], [0.14, 0.13]]) b1.add(MAT.brass, new THREE.TorusGeometry(0.07, 0.004, 4, 20), 9.1 + dx, 0.984, -3.0 + dz, 0, Math.PI / 2);
  b1.box(MAT.steel, 0.32, 0.36, 0.34, 10.5, 1.15, -3.0); b1.box(MAT.black, 0.34, 0.05, 0.36, 10.5, 1.35, -3.0); b1.box(MAT.black, 0.1, 0.02, 0.1, 10.5, 0.99, -2.88);
  for (const x of [8.8, 9.6, 10.4]) place('bar_chair_round_01', floors.Floor_1NP, x, F1NP, -2.35, Math.PI);
  for (const x of [9.1, 10.1]) pendant(floors.Floor_1NP, 'kitchen', x, 2.5, -3.0, 0.8, 0.12);
  glow('kitchen', floors.Floor_1NP, 9.6, F1NP, -2.9, 4.0, 0xffc982);

  // Guest bedroom 16.5
  bed(b1, 1.7, F1NP, -2.8, 1.6, 2.0, -Math.PI / 2 * 0 + Math.PI, MAT.linen, MAT.blush);
  nightstand(b1, 0.7, F1NP, -1.5); nightstand(b1, 2.75, F1NP, -1.5);
  tableLamp(floors.Floor_1NP, 'guest', 0.7, F1NP + 0.45, -1.5); tableLamp(floors.Floor_1NP, 'guest', 2.75, F1NP + 0.45, -1.5);
  rug(b1, MAT.rugC, 1.7, F1NP, -3.2, 2.6, 1.8); frame(b1, 1.7, 1.6, -1.1, 1.0, 0.6, Math.PI, MAT.art3);
  glow('guest', floors.Floor_1NP, 1.6, F1NP, -3.2, 4.2, 0xffae5e);

  // Bathroom 5.2 (1NP): vanity + backlit mirror
  b1.box(MAT.walnut, 1.0, 0.5, 0.45, 4.2, 0.55, -1.3); b1.box(MAT.marble, 1.05, 0.03, 0.5, 4.2, 0.82, -1.3); b1.box(MAT.mirror, 0.9, 0.7, 0.02, 4.2, 1.55, -1.1); b1.box(lampWarm, 0.94, 0.74, 0.01, 4.2, 1.55, -1.095);

  // Covered terrace 16.0: outdoor furniture already modelled in the GLB; add planters
  place('potted_plant_02', floors.Floor_1NP, 11.4, F1NP, -9.2, 0.5);

  // ====================================================================================================
  // 2NP (y=3.1) — Master 37.5 · Bedroom 2.02 · Study 2.03 · Luxury bath 2.06
  // ====================================================================================================
  place('ArmChair_01', floors.Floor_2NP, 10.7, F2NP, -10.4, Math.PI * 0.85);
  place('Ottoman_01', floors.Floor_2NP, 9.5, F2NP, -10.5, 0.3);
  place('fern_02', floors.Floor_2NP, 11.4, F2NP, -9.3, 1);
  place('potted_plant_02', floors.Floor_2NP, 8.0, F2NP, -10.9, 0);
  nightstand(b2, 7.95, F2NP, -6.3); tableLamp(floors.Floor_2NP, 'master', 7.95, F2NP + 0.45, -6.3);
  nightstand(b2, 7.95, F2NP, -9.2); tableLamp(floors.Floor_2NP, 'master', 7.95, F2NP + 0.45, -9.2);
  floorLamp(floors.Floor_2NP, 'master', 11.5, F2NP, -10.9);
  frame(b2, 9.6, F2NP + 1.7, -1.1, 1.2, 0.8, Math.PI, MAT.art2);
  glow('master', floors.Floor_2NP, 9.6, F2NP, -6.8, 7.5, 0xffb86b);
  // Bedroom 2.02
  bed(b2, 1.6, F2NP, -9.2, 1.5, 2.0, Math.PI / 2 * 0 + Math.PI, MAT.linen, MAT.navy);
  nightstand(b2, 0.55, F2NP, -7.0); tableLamp(floors.Floor_2NP, 'bedroom2', 0.55, F2NP + 0.45, -7.0);
  rug(b2, MAT.rugB, 1.6, F2NP, -8.2, 2.4, 1.8);
  glow('bedroom2', floors.Floor_2NP, 1.6, F2NP, -8.6, 4.2, 0xffb060);
  // Study 2.03
  place('desk_lamp_arm_01', floors.Floor_2NP, 5.6, F2NP + 0.76, -11.15, 0.2, 1, 'study');
  b2.box(MAT.oak, 1.6, 0.04, 0.7, 5.6, F2NP + 0.76, -11.1); b2.box(MAT.black, 0.04, 0.74, 0.6, 4.85, F2NP + 0.37, -11.1); b2.box(MAT.black, 0.04, 0.74, 0.6, 6.35, F2NP + 0.37, -11.1);
  place('dining_chair_02', floors.Floor_2NP, 5.6, F2NP, -10.5, Math.PI);
  place('Shelf_01', floors.Floor_2NP, 7.2, F2NP, -9.0, -Math.PI / 2);
  place('potted_plant_02', floors.Floor_2NP, 4.2, F2NP, -6.7, 0);
  glow('study', floors.Floor_2NP, 5.5, F2NP, -9.2, 4.0, 0xffc478);
  // Luxury Bathroom 2.06: freestanding tub, double vanity, backlit mirror, walk-in shower
  b2.add(MAT.white, new THREE.CapsuleGeometry(0.34, 1.1, 6, 16).rotateZ(Math.PI / 2), 1.7, F2NP + 0.38, -3.9, 0);
  b2.box(MAT.brass, 0.04, 0.4, 0.04, 1.2, F2NP + 0.6, -3.9);
  b2.box(MAT.walnut, 1.8, 0.5, 0.48, 1.6, F2NP + 0.55, -1.32); b2.box(MAT.marble, 1.85, 0.03, 0.52, 1.6, F2NP + 0.82, -1.32);
  for (const x of [1.15, 2.05]) { b2.box(MAT.mirror, 0.7, 0.9, 0.02, x, F2NP + 1.55, -1.09); b2.box(lampWarm, 0.74, 0.94, 0.01, x, F2NP + 1.55, -1.095); b2.cyl(MAT.brass, 0.015, 0.2, x, F2NP + 0.95, -1.4, 8); }
  b2.box(MAT.glass, 0.02, 2.0, 1.2, 2.9, F2NP + 1.0, -4.3); b2.box(MAT.glass, 0.7, 2.0, 0.02, 2.55, F2NP + 1.0, -3.7); b2.cyl(MAT.steel, 0.1, 0.02, 2.95, F2NP + 2.1, -4.6);

  // ====================================================================================================
  // 1PP (y=-2.7) — Entrance 18.0 · Wellness 17.0 · Bath 5.2 · Garage 82.7 · Laundry · (Tech rooms: tech_room.js)
  // ====================================================================================================
  const f0 = floors.Floor_1PP;
  // Entrance hall: console, mirror, bench, plant
  b0.box(MAT.walnut, 1.4, 0.04, 0.35, 9.6, F1PP + 0.85, -1.3); b0.box(MAT.black, 0.04, 0.82, 0.3, 8.95, F1PP + 0.42, -1.3); b0.box(MAT.black, 0.04, 0.82, 0.3, 10.25, F1PP + 0.42, -1.3);
  b0.box(MAT.mirror, 1.0, 1.4, 0.02, 9.6, F1PP + 1.65, -1.08); b0.box(MAT.oak, 1.2, 0.45, 0.4, 8.7, F1PP + 0.225, -5.9);
  place('potted_plant_02', f0, 10.6, F1PP, -1.5, 0); place('fern_02', f0, 7.8, F1PP, -1.6, 1.4);
  rug(b0, MAT.rugA, 9.4, F1PP, -3.0, 2.0, 2.8);
  pendant(f0, 'entrance', 9.5, F1PP + 2.5, -2.8, 0.2, 0.2);
  glow('entrance', f0, 9.4, F1PP, -3.0, 5.0, 0xffb463);
  // Wellness / guest room 17.0: daybed, armchair, shelf, mat
  b0.box(MAT.oak, 2.0, 0.3, 0.9, 1.4, F1PP + 0.15, -5.4); b0.box(MAT.linenGrey, 1.9, 0.18, 0.85, 1.4, F1PP + 0.39, -5.4); b0.box(MAT.sage, 1.5, 0.1, 0.4, 1.4, F1PP + 0.52, -5.7);
  place('ArmChair_01', f0, 2.5, F1PP, -2.4, Math.PI * 0.9); place('Shelf_01', f0, 0.3, F1PP, -3.5, Math.PI / 2); place('fern_02', f0, 0.7, F1PP, -1.5, 0);
  b0.box(MAT.sage, 1.7, 0.02, 0.6, 1.4, F1PP + 0.01, -3.3);
  // Bathroom 1PP
  b0.box(MAT.white, 0.4, 0.4, 0.6, 4.2, F1PP + 0.2, -1.5); b0.box(MAT.walnut, 0.8, 0.5, 0.4, 4.2, F1PP + 0.55, -4.3); b0.box(MAT.marble, 0.85, 0.03, 0.45, 4.2, F1PP + 0.82, -4.3);
  // Laundry / Storage 1
  for (const x of [9.9, 10.7]) { b0.box(MAT.white, 0.6, 0.85, 0.6, x, F1PP + 0.425, -5.8); b0.cyl(MAT.steel, 0.2, 0.03, x, F1PP + 0.45, -5.49, 18); }
  b0.box(MAT.oak, 1.6, 0.04, 0.35, 8.6, F1PP + 1.2, -6.0); b0.box(MAT.oak, 1.6, 0.04, 0.35, 8.6, F1PP + 1.7, -6.0);
  // Garage 82.7: workbench, shelving, EV wallbox + ring, CAME ceiling motor
  b0.box(MAT.oak, 0.7, 0.05, 2.6, 9.95, F1PP + 0.92, 5.8); b0.box(MAT.black, 0.62, 0.88, 2.5, 9.95, F1PP + 0.44, 5.8);
  b0.box(MAT.steel, 0.02, 0.5, 2.0, 9.66, F1PP + 1.5, 5.8); b0.box(MAT.redM, 0.3, 0.35, 0.4, 10.0, F1PP + 1.15, 6.6);
  for (let i = 0; i < 4; i++) b0.box(MAT.steel, 0.5, 0.03, 2.2, 9.9, F1PP + 0.4 + i * 0.5, 2.6);
  for (const z of [1.5, 3.7]) for (const dy of [0.7, 1.8]) b0.box(MAT.black, 0.04, dy, 0.04, 10.1, F1PP + dy / 2 + 0.0, z);
  for (const [z, c] of [[2.0, MAT.blue], [2.6, MAT.yellow], [3.2, MAT.redM]]) b0.box(c, 0.32, 0.3, 0.45, 9.9, F1PP + 0.58, z);
  const wb = new THREE.Group(); wb.position.set(15.45, F1PP + 1.3, 3.4); wb.userData.dev = 'ev'; pickables.push(wb); f0.add(wb);
  wb.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.42, 0.26), MAT.white));
  const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.012, 8, 28), evMat); ring1.rotation.y = Math.PI / 2; ring1.position.x = -0.06; wb.add(ring1);
  const cable = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.012, 6, 24, Math.PI * 1.3), MAT.black); cable.rotation.y = Math.PI / 2; cable.position.set(-0.05, -0.35, 0.1); wb.add(cable);
  const evRing = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.03, 8, 64).rotateX(Math.PI / 2), evMat); evRing.position.set(12.75, F1PP + 0.03, 3.4); evRing.scale.set(1, 1, 1.9); evRing.userData.dev = 'ev';
  f0.add(evRing); pickables.push(evRing); refs.evRing = evRing;
  const motor = new THREE.Group(); motor.position.set(12.4, -0.6, 4.6); motor.userData.dev = 'garageDoor'; pickables.push(motor); f0.add(motor);
  motor.add(new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.5), MAT.white));
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 3.0), MAT.steel); rail.position.set(0, 0.02, 1.7); motor.add(rail);
  const mled = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.02, 0.1), cyanMat); mled.position.set(0, -0.11, -0.1); motor.add(mled);
  glow('garage', f0, 12.6, F1PP, 3.5, 9.0, 0xffe0b2);
  glow('tech', f0, 13.5, F1PP, -5.2, 4.5, 0x9fc8ff);

  // ====================================================================================================
  // Exterior: pool lounge, green-roof spa (loungers + sedum planters), patio dining, pathway bollards
  // ====================================================================================================
  // green-roof loungers
  for (const z of [1.2, 2.4]) { bx.box(MAT.oak, 0.7, 0.08, 1.9, 13.2, 0.3, z); bx.box(MAT.cushion, 0.62, 0.1, 1.7, 13.2, 0.38, z); }
  // jacuzzi jets (bubbles) rings
  const jacuzziRing = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.015, 6, 40).rotateX(Math.PI / 2), cyanMat); jacuzziRing.position.set(14.1, 0.23, -2.1); jacuzziRing.scale.set(1.0, 1, 0.8);
  jacuzziRing.userData.dev = 'jacuzzi'; scene.add(jacuzziRing); pickables.push(jacuzziRing); refs.jacuzziRing = jacuzziRing;
  glow('jacuzzi', scene, 14.1, 0.2, -2.1, 5.0, 0x42e8ff);
  glow('pool', scene, 16.0, -0.05, -13.2, 11.0, 0x2cd8ff);
  // Patio table & chairs (sandstone patio south)
  b1.cyl(MAT.oak, 0.6, 0.05, 4.2, 0.75, -13.8, 28); b1.cyl(MAT.black, 0.06, 0.72, 4.2, 0.36, -13.8, 10);
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.4; place('dining_chair_02', scene, 4.2 + Math.cos(a) * 0.95, -0.05, -13.8 + Math.sin(a) * 0.95, -a + Math.PI / 2, 1); }

  // ---------------------------------------------------------------------------------------------------
  b1.finish(floors.Floor_1NP); b2.finish(floors.Floor_2NP); b0.finish(floors.Floor_1PP); bx.finish(scene);
  return { pickables, refs, MAT };
}

// ---------------------------------------------------------------------------------------------
// Procedural EV sedan + Roborock puck. (The bundled car.glb / roborock.glb are meshopt-quantised without
// dequantisation transforms, so every part renders as a unit-size blob -> replaced by crisp procedural models.)
// ---------------------------------------------------------------------------------------------
export function buildCar() {
  const g = new THREE.Group(); g.name = 'EV_Car';
  const paint = new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.28, metalness: 0.75 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0a1118, roughness: 0.05, metalness: 0.9 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.9 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xc4c8cc, roughness: 0.25, metalness: 0.95 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xfff2d0, emissiveIntensity: 1.5 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff1a10, emissiveIntensity: 1.4 });
  // side profile in (x = length, y = height); extruded across the width
  const body = new THREE.Shape();
  body.moveTo(-2.25, 0.32); body.lineTo(-2.28, 0.72); body.quadraticCurveTo(-2.2, 0.9, -1.7, 0.95);
  body.lineTo(-0.95, 1.0); body.quadraticCurveTo(-0.45, 1.46, 0.35, 1.45); body.quadraticCurveTo(1.05, 1.4, 1.45, 0.98);
  body.lineTo(2.05, 0.82); body.quadraticCurveTo(2.3, 0.72, 2.28, 0.45); body.lineTo(2.2, 0.3);
  body.lineTo(-2.25, 0.32);
  const bodyGeo = new THREE.ExtrudeGeometry(body, { depth: 1.78, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.06, bevelSegments: 3, curveSegments: 10 });
  bodyGeo.translate(0, 0, -0.89);
  const bodyM = new THREE.Mesh(bodyGeo, paint); bodyM.castShadow = true; bodyM.receiveShadow = true; g.add(bodyM);
  const win = new THREE.Shape();
  win.moveTo(-0.92, 1.0); win.quadraticCurveTo(-0.5, 1.4, 0.3, 1.4); win.quadraticCurveTo(0.95, 1.36, 1.3, 1.0); win.lineTo(-0.92, 1.0);
  const winGeo = new THREE.ExtrudeGeometry(win, { depth: 1.8, bevelEnabled: false }); winGeo.translate(0, 0.0, -0.9);
  g.add(new THREE.Mesh(winGeo, glass));
  for (const [x, z] of [[1.42, 0.82], [1.42, -0.82], [-1.4, 0.82], [-1.4, -0.82]]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 24), tyre); w.rotation.x = Math.PI / 2; w.position.set(x, 0.36, z); w.castShadow = true; g.add(w);
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.27, 16), rim); r.rotation.x = Math.PI / 2; r.position.set(x, 0.36, z * 1.02); g.add(r);
  }
  const hl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 1.3), lamp); hl.position.set(2.3, 0.7, 0); g.add(hl);
  const tl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 1.5), tail); tl.position.set(-2.3, 0.8, 0); g.add(tl);
  g.rotation.y = -Math.PI / 2; // nose points north (+Z), out of the garage door
  const wrap = new THREE.Group(); wrap.add(g);
  return wrap;
}

export function buildRobot() {
  const g = new THREE.Group(); g.name = 'Roborock';
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.25, metalness: 0.5 });
  const led = new THREE.MeshStandardMaterial({ color: 0x001018, emissive: 0x38d8ff, emissiveIntensity: 2.5 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 32), white); body.position.y = 0.045; g.add(body);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.005, 32), dark); top.position.y = 0.087; g.add(top);
  const tur = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 20), dark); tur.position.set(0, 0.11, -0.04); g.add(tur);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.004, 6, 32), led); ring.rotation.x = Math.PI / 2; ring.position.y = 0.09; g.add(ring);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
  return g;
}
