// LiDAR-accurate 1PP "Technická místnost" + "Bazénová technika" (see ../lidar_tech_room.md).
// Coordinates are glTF/Three world space (Y-up, Z = -BlenderY). Floor of 1PP = -2.70, room ceiling ≈ -0.35.
//
// ORIENTATION: standing in the south corner (Bazénová technika) and looking NORTH (+Z) through the doorway you see the
// north wall (Z≈-3.95) with, left→right: IVT heat pump (X 12.15) · buffer tank (X 13.30) · Dražice boiler (X 14.35), with
// the header pipework overhead. Every unit that backs onto the north wall is rotated so its FRONT faces the room (-Z).
// West wall (X≈15.45): rozvaděč + inverter + battery. East wall (X≈11.5): network rack (high) + floor-heating manifold.
//
// Every equipment group carries userData.dev = <deviceId>; devices.js turns that into a popover card.
// Static detail is merged per material inside each group (a handful of draw calls per device), moving parts stay separate.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { loadBrandedGLB, applyTextureQuality, overlayMat } from './furnishing.js';

const FY = -2.7;
const CEIL = 2.32; // local height of the ceiling soffit above the floor
const PI = Math.PI;
const mk = (color, rough = 0.5, metal = 0.1, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
const M = {
  white:   mk(0xf4f4f1, 0.34, 0.04),                       // satin white enamel
  anth:    mk(0x2b2e33, 0.5, 0.35),
  silver:  mk(0xaeb4ba, 0.3, 0.85),
  steel:   mk(0xc9ced3, 0.22, 0.95),
  brass:   mk(0xc79a4a, 0.3, 0.9),
  copper:  mk(0xb5693a, 0.32, 0.9),
  pipe:    mk(0x3a3e44, 0.82, 0.08),                       // dark-grey pipe insulation
  pvc:     mk(0xb9bdc0, 0.55, 0.0),                        // Schedule-40 grey PVC
  red:     mk(0xc8261f, 0.45),
  blue:    mk(0x2a62c9, 0.45),
  yellow:  mk(0xe5b81f, 0.5),
  fiber:   mk(0x1f4fb4, 0.18, 0.05, { envMapIntensity: 1.2 }), // glossy royal-blue fibreglass
  black:   mk(0x0f1113, 0.6, 0.2),
  grey:    mk(0x777d83, 0.45, 0.6),
  rack:    mk(0x3a3f45, 0.5, 0.5),
  glass:   mk(0xcfe9ff, 0.05, 0.0, { transparent: true, opacity: 0.32 }),
  poly:    mk(0xbfe8f0, 0.05, 0.0, { transparent: true, opacity: 0.4 }),
  cabinet: mk(0xb4b8bb, 0.45, 0.45),                       // satin-grey DIN-rail enclosure
  cabWhite: mk(0xdfe1e2, 0.5, 0.15),
  face:    mk(0xf8f8f2, 0.6),
  pexR:    mk(0xd8352b, 0.5),
  pexB:    mk(0x2f6fd8, 0.5),
  fin:     mk(0x33363b, 0.45, 0.6),
  battery: mk(0x2d3238, 0.4, 0.5),
  label:   mk(0xffffff, 0.7),
};
// mergeGeometries needs all-indexed or all-non-indexed input (RoundedBoxGeometry is non-indexed in r170)
function mergeSafe(arr) {
  if (arr.some((g) => !g.index)) arr = arr.map((g) => (g.index ? g.toNonIndexed() : g));
  return mergeGeometries(arr, false);
}


// -------------------------------------------------------------------------------------------------------------
// Draw-call collapse: inside every group, direct-child static meshes that share a material are baked into ONE mesh
// (geometry moved into the group's local space). Moving parts live in their own sub-groups, so animation is untouched.
// -------------------------------------------------------------------------------------------------------------
function mergeStaticChildren(root) {
  const groups = [];
  root.traverse((o) => { if (o.isGroup || o === root) groups.push(o); });
  for (const grp of groups) {
    const buckets = new Map();
    for (const c of grp.children) {
      if (!c.isMesh || c.isInstancedMesh || c.isSkinnedMesh || Array.isArray(c.material) || c.userData.dev || c.userData.keep) continue;
      if (!buckets.has(c.material)) buckets.set(c.material, []);
      buckets.get(c.material).push(c);
    }
    for (const [mat, meshes] of buckets) {
      if (meshes.length < 2) continue;
      const geos = meshes.map((m) => {
        m.updateMatrix();
        const g = m.geometry.clone();
        for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        g.applyMatrix4(m.matrix);
        return g;
      });
      const merged = mergeSafe(geos);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const mm = new THREE.Mesh(merged, mat); mm.castShadow = false; mm.receiveShadow = true;
      meshes.forEach((m) => { grp.remove(m); });
      grp.add(mm);
    }
  }
}

const emissive = (hex, i = 2.2) => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: hex, emissiveIntensity: i });

// -------------------------------------------------------------------------------------------------------------
// Static-geometry batcher: collects primitives per material (in the owner group's local space) and merges them.
// -------------------------------------------------------------------------------------------------------------
class Part {
  constructor(grp, buckets = new Map(), m = new THREE.Matrix4()) { this.grp = grp; this.buckets = buckets; this.m = m; }
  at(x, y, z, ry = 0) {
    const l = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1));
    return new Part(this.grp, this.buckets, this.m.clone().multiply(l));
  }
  add(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const l = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    geo.applyMatrix4(this.m.clone().multiply(l));
    if (!this.buckets.has(mat)) this.buckets.set(mat, []);
    this.buckets.get(mat).push(geo);
    return this;
  }
  box(w, h, d, mat, x, y, z, r = 0.012, rx = 0, ry = 0, rz = 0) {
    return this.add(new RoundedBoxGeometry(w, h, d, 2, Math.max(0.001, Math.min(r, Math.min(w, h, d) / 2 - 0.0005))), mat, x, y, z, rx, ry, rz);
  }
  cyl(r, h, mat, x, y, z, seg = 24, rx = 0, ry = 0, rz = 0, r2 = r) { return this.add(new THREE.CylinderGeometry(r2, r, h, seg), mat, x, y, z, rx, ry, rz); }
  sph(r, mat, x, y, z, sx = 1, sy = 1, sz = 1, half = false) {
    const g = half ? new THREE.SphereGeometry(r, 24, 8, 0, PI * 2, 0, PI / 2) : new THREE.SphereGeometry(r, 24, 16);
    g.scale(sx, sy, sz); return this.add(g, mat, x, y, z);
  }
  torus(r, t, mat, x, y, z, rx = 0, ry = 0, rz = 0) { return this.add(new THREE.TorusGeometry(r, t, 8, 28), mat, x, y, z, rx, ry, rz); }
  pipe(a, b, r, mat, seg = 10) {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), len = va.distanceTo(vb);
    const g = new THREE.CylinderGeometry(r, r, len, seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize()));
    const c = va.add(vb).multiplyScalar(0.5);
    return this.add(g, mat, c.x, c.y, c.z);
  }
  // dial pressure gauge facing local +Z (rotate with ry)
  gauge(x, y, z, ry = 0) {
    const s = this.at(x, y, z, ry);
    s.cyl(0.042, 0.03, M.steel, 0, 0, 0, 20, PI / 2);
    s.add(new THREE.CircleGeometry(0.034, 20), M.face, 0, 0, 0.0165);
    s.box(0.003, 0.028, 0.002, M.red, 0, 0.004, 0.018, 0.001, 0, 0, -0.7);
    s.torus(0.04, 0.004, M.brass, 0, 0, 0.016);
    return this;
  }
  ballValve(x, y, z, mat = M.red, vertical = false) {
    this.sph(0.04, M.brass, x, y, z);
    if (vertical) { this.cyl(0.012, 0.07, M.brass, x, y + 0.05, z, 8); this.box(0.012, 0.012, 0.1, mat, x, y + 0.09, z, 0.004); }
    else { this.cyl(0.012, 0.07, M.brass, x, y + 0.05, z, 8); this.box(0.1, 0.012, 0.02, mat, x, y + 0.09, z, 0.004); }
    return this;
  }
  flush(shadow = false) {   // equipment never casts shadows (shadow budget = hero architecture only)
    for (const [mat, arr] of this.buckets) {
      for (const g of arr) { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); }
      const geo = mergeSafe(arr);
      arr.forEach((g) => g.dispose());
      if (!geo) continue;
      const m = new THREE.Mesh(geo, mat); m.castShadow = shadow && !mat.transparent; m.receiveShadow = true;
      this.grp.add(m);
    }
    this.buckets.clear();
  }
}

export function buildTechRooms(parent) {
  const root = new THREE.Group();
  root.name = 'TechRoomEquipment';
  parent.add(root);
  const pickables = [];
  const refs = {};

  const dev = (id, name, x, y, z, ry = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    g.userData.dev = id; g.userData.label = name;
    root.add(g); pickables.push(g);
    return g;
  };

  // ======================================================================== TECHNICKÁ MÍSTNOST — NORTH WALL
  // 1. IVT heat-pump hydrobox  (X 12.15, Z -4.30) — 0.62 × 1.82 × 0.65, front faces the room (-Z)
  {
    const g = dev('heatpump', 'IVT Tepelné čerpadlo', 12.15, FY, -4.30, PI);
    const P = new Part(g);
    const dialMat = emissive(0x3d8bff, 3); refs.hpDial = dialMat;
    P.box(0.66, 0.05, 0.69, M.anth, 0, 0.025, 0, 0.012);                  // plinth
    P.box(0.62, 1.77, 0.65, M.white, 0, 0.935, 0, 0.035);                  // beveled enamel cabinet
    P.box(0.1, 1.74, 0.012, M.silver, 0, 0.935, 0.327, 0.004);             // brushed silver centre stripe
    P.box(0.36, 0.24, 0.014, M.black, 0, 1.52, 0.332, 0.01);               // recessed dark bezel
    P.cyl(0.07, 0.02, dialMat, 0, 1.52, 0.342, 28, PI / 2);                // glowing blue LCD dial
    P.torus(0.078, 0.007, M.steel, 0, 1.52, 0.345);
    P.box(0.14, 0.035, 0.008, M.silver, 0, 1.76, 0.331, 0.003);            // IVT badge
    P.box(0.5, 0.012, 0.01, M.grey, 0, 0.7, 0.327, 0.003);                 // service-panel seam
    for (const dx of [-0.11, 0.11]) P.cyl(0.036, CEIL - 1.82 + 0.02, M.pipe, dx, 1.82 + (CEIL - 1.82) / 2, -0.12, 14); // insulated supply/return to ceiling
    for (const dx of [-0.11, 0.11]) P.cyl(0.04, 0.06, M.steel, dx, 1.86, -0.12, 14);
    P.flush();
  }

  // 2. Akumulační nádrž (X 13.30, Z -4.35) — Ø0.58 × 1.52
  {
    const g = dev('buffer', 'Akumulační nádrž', 13.30, FY, -4.35, PI);
    const P = new Part(g);
    P.cyl(0.29, 1.52, M.white, 0, 0.8, 0, 40);
    P.cyl(0.3, 0.04, M.silver, 0, 0.06, 0, 40);                            // base ring
    P.sph(0.29, M.anth, 0, 1.56, 0, 1, 0.55, 1, true);                     // beveled anthracite dome cap
    P.cyl(0.295, 0.05, M.anth, 0, 1.55, 0, 40);
    for (const a of [-0.1, 0.1]) { P.cyl(0.03, 0.14, M.steel, a, 1.78, 0.0, 12); P.cyl(0.036, 0.03, M.brass, a, 1.7, 0.0, 12); } // top unions
    P.pipe([-0.1, 1.85, 0], [-0.1, CEIL, 0], 0.03, M.pipe); P.pipe([0.1, 1.85, 0], [0.1, CEIL, 0], 0.03, M.pipe);
    P.gauge(0, 1.28, 0.3, 0);                                              // brass dial gauge on the front
    P.torus(0.045, 0.005, M.brass, 0, 1.28, 0.3 + 0.004);
    for (const y of [0.32, 0.72, 1.12]) P.box(0.05, 0.05, 0.05, M.black, 0.295, y, 0, 0.01); // sensor wells
    P.flush();
  }

  // 3. Dražice zásobník TUV (X 14.35, Z -4.35) — Ø0.64 × 1.82
  {
    const g = dev('boiler', 'Dražice zásobník TUV', 14.35, FY, -4.35, PI);
    const P = new Part(g);
    P.cyl(0.32, 1.82, M.white, 0, 0.95, 0, 40);
    P.cyl(0.355, 0.07, M.silver, 0, 0.1, 0, 40);                           // bottom service flange
    for (let i = 0; i < 8; i++) { const a = (i / 8) * PI * 2; P.cyl(0.012, 0.03, M.steel, Math.cos(a) * 0.33, 0.1, Math.sin(a) * 0.33, 8); }
    P.sph(0.32, M.anth, 0, 1.86, 0, 1, 0.5, 1, true);
    P.cyl(0.325, 0.06, M.anth, 0, 1.85, 0, 40);                            // anthracite cap
    P.box(0.18, 0.07, 0.01, M.red, 0, 1.56, 0.32, 0.004);                  // red Dražice badge
    P.box(0.1, 0.012, 0.008, M.white, 0, 1.56, 0.327, 0.002);
    P.cyl(0.055, 0.04, M.black, 0.32, 1.1, 0, 16, 0, 0, PI / 2);          // side inspection port
    P.torus(0.06, 0.006, M.steel, 0.325, 1.1, 0, 0, PI / 2);
    P.pipe([-0.2, 0.18, 0.2], [-0.2, 0.18, 0.42], 0.022, M.copper);         // copper hot-water riser (insulated)
    P.pipe([-0.2, 0.18, 0.42], [-0.2, CEIL, 0.42], 0.026, M.copper);
    P.pipe([-0.2, 1.86, 0.1], [-0.2, 1.86, 0.42], 0.022, M.copper);
    P.pipe([0.12, 1.9, 0], [0.12, CEIL, 0], 0.03, M.pipe);
    P.cyl(0.036, 0.1, M.brass, 0.12, 1.92, 0, 12);
    const bchg = emissive(0xff8a3a, 1.4); refs.boilerLed = bchg;
    P.box(0.05, 0.05, 0.01, bchg, -0.2, 1.4, 0.32, 0.004);
    P.flush();
  }

  // 4. Overhead header: insulated supply/return, brass distribution manifold, 2 pumps, valves, gauges, expansion vessels
  {
    const g = dev('pipework', 'Rozvody & oběhová čerpadla', 0, FY, 0);
    const P = new Part(g);
    const z = -4.07;                                                      // pipes sit 0.12 off the north wall (face Z≈-3.95)
    const ya = -0.62 - FY, yb = -0.48 - FY, ym = -0.86 - FY;               // supply, return, manifold heights (local)
    P.pipe([11.7, ya, z], [15.1, ya, z], 0.048, M.pipe, 14);               // supply header (insulated dark grey)
    P.pipe([11.7, yb, z], [15.1, yb, z], 0.042, M.pipe, 14);               // return header
    for (const x of [11.95, 12.9, 13.7, 14.6]) for (const y of [ya, yb]) P.cyl(y === ya ? 0.056 : 0.05, 0.03, M.steel, x, y, z, 14, 0, 0, PI / 2); // metallic clamps
    // brass / copper distribution manifold (below headers)
    P.pipe([12.55, ym, z - 0.05], [14.45, ym, z - 0.05], 0.034, M.brass, 14);
    for (let i = 0; i < 5; i++) { const x = 12.75 + i * 0.4; P.pipe([x, ym, z - 0.05], [x, ym - 0.14, z - 0.05], 0.018, M.copper); P.cyl(0.026, 0.03, M.brass, x, ym - 0.15, z - 0.05, 10); }
    for (const x of [12.9, 14.0]) { P.pipe([x, ya, z], [x, ym, z - 0.05], 0.022, M.copper); }
    // drops to the tanks
    P.pipe([13.3, -1.03 - FY, -4.35], [13.3, ya, z], 0.028, M.pipe);
    P.pipe([14.35, -0.93 - FY, -4.35], [14.35, yb, z], 0.028, M.pipe);
    P.pipe([12.05, 1.9 + 0.0, -4.42], [12.05, ya, z], 0.032, M.pipe);
    // 2 circulation pumps (anthracite motor + white terminal head)
    for (const x of [12.45, 13.75]) {
      P.cyl(0.07, 0.2, M.anth, x, yb + 0.05, z - 0.09, 18, PI / 2);        // pump body
      P.box(0.12, 0.1, 0.08, M.white, x, yb + 0.05, z - 0.2, 0.012);
      P.cyl(0.032, 0.06, M.steel, x - 0.12, yb, z, 10, 0, 0, PI / 2); P.cyl(0.032, 0.06, M.steel, x + 0.12, yb, z, 10, 0, 0, PI / 2);
    }
    // red / yellow lever ball valves
    P.ballValve(12.2, ya, z - 0.01, M.red); P.ballValve(14.8, ya, z - 0.01, M.yellow); P.ballValve(13.3, yb, z - 0.01, M.red); P.ballValve(14.2, ym, z - 0.06, M.yellow, true);
    // pressure gauges (face the room, -Z)
    P.gauge(12.7, ya - 0.14, z - 0.06, PI); P.gauge(13.45, ya - 0.14, z - 0.06, PI); P.gauge(14.4, ya - 0.14, z - 0.06, PI);
    // grey spherical expansion vessel on the right (X 15.05, Y -0.75, Z -4.15)
    P.sph(0.2, mk(0x8c9096, 0.38, 0.45), 15.05, -0.75 - FY, -4.15);
    P.pipe([15.05, -0.75 - FY + 0.2, -4.15], [15.05, ya, z], 0.022, M.steel);
    P.cyl(0.05, 0.04, M.black, 15.05, -0.75 - FY - 0.2, -4.15, 12);
    // white vertical expansion vessel on the left (X 11.75, Y -1.10, Z -4.15)
    P.add(new THREE.CapsuleGeometry(0.12, 0.31, 6, 24), M.white, 11.75, -1.1 - FY, -4.15);
    P.pipe([11.75, -1.1 - FY + 0.38, -4.15], [11.75, ya, z], 0.02, M.steel);
    P.flush();
  }

  // ======================================================================== WEST WALL (X≈15.45) — front faces -X
  // 5. Hlavní rozvaděč + FVE hybrid inverter + stacked lithium battery (Z -5.65 .. -4.80)
  {
    const g = dev('panel', 'Rozvaděč + FVE měnič', 15.55, FY, -5.225, -PI / 2);   // local +x = world +Z (north), local +z = world -X
    const P = new Part(g);
    const lx = (wz) => wz + 5.225;                                        // world Z -> local x
    // satin-grey DIN-rail enclosure with glazed inspection window (Z -5.65 .. -5.24)
    P.box(0.42, 0.78, 0.12, M.cabinet, lx(-5.445), 1.42, 0.06, 0.012);
    P.box(0.34, 0.62, 0.006, M.black, lx(-5.445), 1.42, 0.123, 0.003);
    P.box(0.36, 0.64, 0.01, M.glass, lx(-5.445), 1.42, 0.13, 0.003);
    const dinLeds = [];
    for (let i = 0; i < 5; i++) {                                         // neat breaker rows, one status LED per circuit
      const m = emissive(0x45e07a, 2); dinLeds.push(m);
      const y = 1.66 - i * 0.1;
      P.box(0.3, 0.05, 0.012, M.cabWhite, lx(-5.445), y, 0.128, 0.003);
      P.box(0.026, 0.02, 0.012, m, lx(-5.445) - 0.12, y, 0.134, 0.002);
      for (let k = 0; k < 5; k++) P.box(0.012, 0.034, 0.012, M.black, lx(-5.445) - 0.05 + k * 0.034, y, 0.134, 0.002);
    }
    refs.dinLeds = dinLeds;
    P.box(0.14, 0.05, 0.014, emissive(0x5ad7ff, 2.5), lx(-5.445) + 0.1, 1.74, 0.136, 0.003); // Shelly Pro 3EM
    // FVE hybrid inverter (Z -5.20 .. -4.80): silver front, black finned sides, glowing green ring
    const invLed = emissive(0x44ff88, 2.8); refs.invLed = invLed;
    P.box(0.4, 0.74, 0.2, M.silver, lx(-5.0), 1.42, 0.1, 0.02);
    for (let i = 0; i < 9; i++) P.box(0.4, 0.012, 0.04, M.fin, lx(-5.0), 1.1 + i * 0.07, 0.04, 0.002); // cooling fins (back, visible on sides)
    P.box(0.3, 0.5, 0.01, M.black, lx(-5.0), 1.36, 0.205, 0.006);
    P.torus(0.045, 0.007, invLed, lx(-5.0), 1.62, 0.212);
    P.box(0.13, 0.03, 0.006, M.anth, lx(-5.0), 1.16, 0.21, 0.002);
    // stacked lithium battery modules below the inverter
    for (let i = 0; i < 3; i++) {
      P.box(0.4, 0.26, 0.2, M.battery, lx(-5.0), 0.15 + i * 0.28, 0.1, 0.02);
      P.box(0.3, 0.02, 0.006, emissive(0x45e0ff, 1.5), lx(-5.0), 0.19 + i * 0.28 + 0.04, 0.203, 0.002);
    }
    P.pipe([lx(-5.445), 0.0, 0.03], [lx(-5.445), 1.0, 0.03], 0.016, M.black); // conduit up to the cabinet
    P.flush();
  }

  // ======================================================================== EAST WALL (X≈11.5) — front faces +X
  // 6a. 19" network / data rack mounted HIGH near the ceiling (Y -0.65, Z -5.40)
  {
    const g = dev('router', '19" Síťový rack · EconetAPS', 11.5, FY, -5.40, PI / 2); // local +x = world -Z, local +z = world +X
    const P = new Part(g);
    const cy = -0.65 - FY;                                                 // 2.05
    P.box(0.56, 0.5, 0.3, M.rack, 0, cy, 0.15, 0.015);
    P.box(0.5, 0.44, 0.012, M.black, 0, cy, 0.304, 0.004);
    const rackLeds = [];
    for (let i = 0; i < 4; i++) {                                         // patch-panel rows with LEDs
      P.box(0.46, 0.07, 0.01, M.grey, 0, cy + 0.17 - i * 0.1, 0.312, 0.003);
      for (let k = 0; k < 12; k++) {
        const m = (k + i) % 3 === 0 ? emissive(0xffb347, 2.4) : emissive(0x4dff9e, 2.4);
        if (i === 0 || i === 2) { rackLeds.push(m); }
        P.box(0.016, 0.014, 0.008, m, -0.2 + k * 0.036, cy + 0.17 - i * 0.1 + 0.02, 0.318, 0.001);
      }
    }
    refs.rackLeds = rackLeds;
    for (let i = 0; i < 8; i++) P.pipe([-0.2 + i * 0.05, cy - 0.25, 0.05], [-0.2 + i * 0.05, cy - 0.5, 0.05 + i * 0.01], 0.006, i % 2 ? M.pexB : M.black, 5); // cable bundle
    P.flush();
  }
  // 6b. Underfloor-heating manifold (rozdělovač) recessed lower on the wall, 8 red/blue PEX loops
  {
    const g = dev('manifold', 'Rozdělovač podlahového topení', 11.5, FY, -5.40, PI / 2);
    const P = new Part(g);
    P.box(1.0, 0.62, 0.1, M.cabWhite, 0, 1.0, 0.05, 0.01);                // recessed niche
    P.box(0.92, 0.56, 0.01, mk(0x1e2124, 0.7), 0, 1.0, 0.105, 0.003);
    P.pipe([-0.42, 1.18, 0.14], [0.42, 1.18, 0.14], 0.022, M.brass);     // supply bar
    P.pipe([-0.42, 0.9, 0.14], [0.42, 0.9, 0.14], 0.022, M.brass);       // return bar
    P.cyl(0.026, 0.04, M.red, -0.44, 1.18, 0.14, 12, 0, 0, PI / 2); P.cyl(0.026, 0.04, M.blue, -0.44, 0.9, 0.14, 12, 0, 0, PI / 2);
    for (let i = 0; i < 8; i++) {
      const x = -0.35 + i * 0.1;
      P.box(0.034, 0.05, 0.034, M.anth, x, 1.26, 0.14, 0.005);            // actuators
      P.cyl(0.015, 0.12, M.silver, x, 1.18, 0.14, 8);                     // flowmeter
      P.cyl(0.011, 0.08, M.glass, x, 1.1, 0.14, 8);
      P.pipe([x - 0.012, 0.9, 0.14], [x - 0.012, 0.32, 0.18], 0.011, M.pexB, 8);
      P.pipe([x + 0.012, 1.12, 0.14], [x + 0.012, 0.3, 0.2], 0.011, M.pexR, 8);
      P.pipe([x + 0.012, 0.3, 0.2], [x + 0.012, 0.02, 0.2 + 0.06 * (i % 3)], 0.011, M.pexR, 8);
      P.pipe([x - 0.012, 0.32, 0.18], [x - 0.012, 0.02, 0.22 + 0.06 * (i % 3)], 0.011, M.pexB, 8);
    }
    P.gauge(0.46, 1.18 + 0.1, 0.16, 0); P.gauge(-0.46, 0.9 - 0.1, 0.16, 0);
    P.flush();
  }

  // 7. Main water inlet corner (X 15.10, Z -6.10): brass riser, blue water meter, pressure reducer, motorised smart shut-off
  {
    const g = dev('valve', 'Hlavní uzávěr vody + vodoměr', 15.10, FY, -6.10, 0);
    const P = new Part(g);
    P.pipe([0, 0, 0], [0, 0.85, 0], 0.032, M.brass, 14);                  // vertical brass main water riser
    P.cyl(0.05, 0.06, M.brass, 0, 0.05, 0, 14);                           // floor flange
    P.pipe([0, 0.85, 0], [-0.82, 0.85, 0], 0.032, M.brass, 14);           // run towards -X (into room)
    P.sph(0.04, M.brass, 0, 0.85, 0);
    P.cyl(0.075, 0.12, M.blue, -0.2, 0.85, 0, 20, PI / 2, 0, PI / 2);    // blue Vodoměr
    P.cyl(0.06, 0.02, M.face, -0.2, 0.935, 0, 18);
    P.cyl(0.05, 0.09, M.silver, -0.42, 0.85, 0, 16);                      // pressure reducer
    P.gauge(-0.42, 1.0, 0, -PI / 2 * 0);
    P.cyl(0.065, 0.1, M.anth, -0.62, 0.85, 0, 16);                        // smart-valve body
    P.box(0.14, 0.1, 0.12, M.anth, -0.62, 0.97, 0, 0.012);               // actuator housing
    P.box(0.06, 0.03, 0.008, emissive(0x4dff9e, 1.8), -0.62, 0.98, 0.062, 0.003);
    P.flush();
    const lever = new THREE.Group(); lever.position.set(-0.62, 1.04, 0); g.add(lever);
    const leverMat = emissive(0x2fe36f, 1.6); refs.valveLeverMat = leverMat;
    const lb = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.026, 0.04, 2, 0.01), leverMat); lb.castShadow = false; lever.add(lb);   // green/red rotating actuator handle
    const lh = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.035, 12), M.steel); lever.add(lh);
    refs.valveLever = lever;
  }

  // ======================================================================== BAZÉNOVÁ TECHNIKA (X 13.65..15.60, Z -9.00..-6.85)
  // 8. Sand filtration vessel (X 14.30, Z -8.35): glossy royal-blue fibreglass on a black moulded base
  {
    const g = dev('poolTech', 'Písková filtrace', 14.30, FY, -8.35, PI);
    const P = new Part(g);
    P.box(0.74, 0.1, 0.74, M.black, 0, 0.05, 0, 0.04);                    // black moulded base
    P.sph(0.34, M.fiber, 0, 0.52, 0, 1, 1.38, 1);                         // fibreglass pressure vessel
    P.torus(0.31, 0.012, M.black, 0, 0.5, 0, PI / 2);                     // equator seam
    P.box(0.26, 0.2, 0.22, M.black, 0, 1.03, 0, 0.03);                    // 6-way multi-port valve body
    P.cyl(0.07, 0.06, M.black, 0, 1.17, 0, 16);
    P.box(0.3, 0.025, 0.03, M.anth, 0.1, 1.22, 0, 0.008, 0, 0, 0.0);     // lever handle
    P.cyl(0.02, 0.04, M.red, 0.25, 1.22, 0, 10);
    for (let i = 0; i < 6; i++) { const a = -PI / 2 + i * 0.6; P.pipe([0, 1.03, 0], [Math.cos(a) * 0.2, 1.03, Math.sin(a) * 0.2], 0.028, M.black, 12); } // 6 multiport outlets
    P.cyl(0.05, 0.03, M.glass, 0, 1.03, 0.115, 16, PI / 2);               // clear sight glass
    P.gauge(0.14, 1.12, 0.1, 0.0); P.torus(0.046, 0.005, M.brass, 0.14, 1.12, 0.116);   // brass pressure gauge
    P.pipe([-0.3, 0.3, 0], [-0.55, 0.3, 0], 0.035, M.pvc);
    P.pipe([0.3, 0.3, 0], [0.55, 0.3, 0.0], 0.035, M.pvc);
    P.flush();
  }
  // 9. Variable-speed pool circulation pump (X 15.10, Z -8.35)
  {
    const g = dev('poolTech', 'Oběhové čerpadlo', 15.10, FY, -8.35, PI / 2);
    const P = new Part(g);
    P.box(0.2, 0.04, 0.5, M.black, 0, 0.02, 0.05, 0.01);                  // base
    P.cyl(0.13, 0.34, M.anth, 0, 0.21, 0.26, 24, PI / 2);                 // motor housing
    for (let i = 0; i < 9; i++) P.cyl(0.139, 0.012, M.fin, 0, 0.21, 0.14 + i * 0.04, 24, PI / 2); // cooling fins
    P.box(0.12, 0.1, 0.1, M.anth, 0, 0.35, 0.3, 0.01);                    // terminal box
    P.box(0.22, 0.2, 0.2, M.fiber, 0, 0.16, -0.06, 0.03);                 // pump body
    P.cyl(0.09, 0.08, M.poly, 0, 0.32, -0.06, 20);                         // clear polycarbonate pre-filter basket lid
    P.cyl(0.06, 0.05, M.yellow, 0, 0.325, -0.06, 14, 0, 0, 0, 0.045);
    P.pipe([0, 0.16, -0.16], [0, 0.16, -0.45], 0.035, M.pvc); P.pipe([-0.2, 0.2, -0.06], [-0.5, 0.2, -0.06], 0.035, M.pvc);
    P.flush();
  }
  // 10. Wall-mounted salt chlorinator + pH/ORP auto-dosing unit (X 15.42, Z -7.50) with canisters on the floor
  {
    const g = dev('poolTech', 'Solnička + dávkování pH/ORP', 15.52, FY, -7.50, -PI / 2);
    const P = new Part(g);
    const phMat = emissive(0x28f0d0, 3), orpMat = emissive(0x4dff7a, 3); refs.phLed = phMat; refs.orpLed = orpMat;
    P.box(0.5, 0.46, 0.14, M.cabWhite, 0, 1.4, 0.07, 0.015);              // enclosure
    P.box(0.42, 0.16, 0.01, M.black, 0, 1.5, 0.145, 0.006);
    P.box(0.17, 0.08, 0.006, phMat, -0.1, 1.5, 0.152, 0.003);            // glowing cyan pH readout
    P.box(0.17, 0.08, 0.006, orpMat, 0.1, 1.5, 0.152, 0.003);            // glowing green ORP readout
    for (let i = 0; i < 4; i++) P.cyl(0.014, 0.012, M.silver, -0.15 + i * 0.1, 1.3, 0.146, 10, PI / 2);
    for (const x of [-0.12, 0.12]) { P.cyl(0.05, 0.07, M.grey, x, 1.12, 0.1, 16, PI / 2); P.cyl(0.03, 0.05, M.black, x, 1.12, 0.145, 12, PI / 2); } // peristaltic heads
    for (const [x, c, mat] of [[-0.12, 0.3, M.yellow], [0.12, 0.3, M.blue]]) {
      P.pipe([x, 1.08, 0.14], [x, 0.7, 0.2 + x * 0.1], 0.01, M.glass, 6);                 // translucent tubing
      P.pipe([x, 0.7, 0.2 + x * 0.1], [x * 1.4, 0.36, 0.45], 0.01, M.glass, 6);
      P.cyl(0.13, 0.4, mat, x * 1.4, 0.2, 0.5, 20);                                       // 20 L canister on the floor
      P.cyl(0.05, 0.05, M.black, x * 1.4, 0.43, 0.5, 12);
      P.box(0.16, 0.12, 0.004, M.label, x * 1.4, 0.2, 0.5 + 0.132, 0.001);
    }
    P.flush();
  }
  // 11. Stainless heat exchanger + UV steriliser + grey Schedule-40 PVC pipework (X 13.95, Z -7.50)
  {
    const g = dev('poolTech', 'Výměník tepla + UV + PVC rozvody', 13.95, FY, -7.50, PI);
    const P = new Part(g);
    P.cyl(0.1, 0.72, M.steel, 0, 0.5, 0, 24);                              // stainless heat exchanger
    P.cyl(0.108, 0.04, M.anth, 0, 0.9, 0, 24); P.cyl(0.108, 0.04, M.anth, 0, 0.12, 0, 24);
    P.cyl(0.05, 0.62, M.black, 0.3, 0.45, 0.06, 16); P.cyl(0.056, 0.05, M.silver, 0.3, 0.78, 0.06, 16); // UV steriliser
    P.box(0.1, 0.06, 0.06, M.anth, 0.3, 0.84, 0.06, 0.008);
    P.pipe([0, 0.3, 0], [0, 0.3, 0.7], 0.04, M.pvc); P.pipe([0, 0.8, 0], [0, 0.8, 0.7], 0.04, M.pvc); // PVC to filtration
    P.pipe([0, 0.8, 0], [0.3, 0.8, 0.06], 0.04, M.pvc);
    P.ballValve(0, 0.3, 0.38, M.red); P.ballValve(0, 0.8, 0.38, M.red); P.ballValve(0.3, 0.9, 0.06, M.red, true);
    P.cyl(0.03, 0.18, M.glass, 0, 0.8 - 0.0, 0.58, 12, PI / 2); P.box(0.025, 0.025, 0.03, M.red, 0, 0.8, 0.58, 0.004); // clear inline flowmeter
    // ceiling pipe sleeves: PVC rises, runs overhead toward the Symfonie pool (south, local +Z) and ends in black sleeves
    P.pipe([0.04, 0.8, 0.2], [0.04, CEIL - 0.12, 0.2], 0.04, M.pvc); P.pipe([-0.04, 0.3, 0.2], [-0.04, CEIL - 0.2, 0.2], 0.04, M.pvc);
    P.pipe([0.04, CEIL - 0.12, 0.2], [0.04, CEIL - 0.12, 1.2], 0.04, M.pvc); P.pipe([-0.04, CEIL - 0.2, 0.2], [-0.04, CEIL - 0.2, 1.2], 0.04, M.pvc);
    for (const [x, y] of [[0.04, CEIL - 0.12], [-0.04, CEIL - 0.2]]) P.cyl(0.058, 0.08, M.black, x, y, 1.18, 16, PI / 2);
    P.flush();
  }

  root.userData.refs = refs;
  mergeStaticChildren(root);
  return { group: root, pickables, refs };
}

// =============================================================================================================
// 1PP LUXURY SPA + CEDAR FINNISH SAUNA (wellness room X 0.2..3.3, Z -6.15..-1.05, floor Y = -2.70)
//   • Cedar cabin 1.9 (X) × 2.2 (Z) × 2.2 (H) in the south-east corner: horizontal cedar planks, frameless tempered-glass front + door
//     with a vertical wood handle, two-tier slatted benches, warm under-bench LED strips, Harvia Cilindro stone-tower stove + sauna bucket.
//   • Spa relaxation zone: 2 branded loungers facing an acoustic wood-slat accent wall, towel/tea side table, glass rain shower, plant, cove light.
// The cabin group carries userData.dev = 'sauna' (click it or open it from the Controls drawer); main.js drives refs.* from devMap.sauna / SYS.sauna.
// =============================================================================================================
function plankTex(base, tones, bands = 11) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 512;
  const g = cv.getContext('2d'), h = 512 / bands;
  for (let i = 0; i < bands; i++) {
    g.fillStyle = tones[(Math.random() * tones.length) | 0]; g.fillRect(0, i * h, 512, h);
    for (let k = 0; k < 14; k++) { g.strokeStyle = Math.random() < 0.5 ? 'rgba(90,50,20,0.22)' : 'rgba(255,220,170,0.16)'; g.lineWidth = 0.6 + Math.random() * 1.4; const y = i * h + Math.random() * h; g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(170, y + (Math.random() - 0.5) * 5, 340, y + (Math.random() - 0.5) * 5, 512, y); g.stroke(); }
    g.fillStyle = 'rgba(50,25,8,0.55)'; g.fillRect(0, i * h, 512, 1.6);                      // plank seam
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return applyTextureQuality(t);
}
function meshTex() {   // steel-mesh stove cage: alpha-tested grid
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d'); g.clearRect(0, 0, 128, 128); g.strokeStyle = '#111'; g.lineWidth = 7;
  for (let i = 0; i <= 128; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke(); }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(10, 5); return applyTextureQuality(t);
}
function puffTex() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return applyTextureQuality(new THREE.CanvasTexture(cv));
}

export async function buildSpaSauna(parent, { registerWarm, pickables = [] } = {}) {
  const refs = {};
  const root = new THREE.Group(); root.name = 'SpaSauna'; root.userData.floorTag = '1pp'; parent.add(root);
  const bxg = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const jobs = [];   // branded GLB placements, awaited before returning

  // ---------------------------------------------------------------- materials
  const cedar = mk(0xffffff, 0.72, 0, { map: plankTex('#c9894d', ['#c98a4e', '#bf7e44', '#d29559', '#b87540', '#c58648']) });
  const cedarBench = mk(0xffffff, 0.78, 0, { map: plankTex('#d4a064', ['#d6a468', '#cc9758', '#dcae74'], 3) });
  const sGlass = mk(0xcfe9ff, 0.04, 0.0, { transparent: true, opacity: 0.2, depthWrite: false });
  const ledMat = new THREE.MeshStandardMaterial({ color: 0x2a1608, emissive: 0xff8a3a, emissiveIntensity: 0.1 });
  const coreMat = new THREE.MeshStandardMaterial({ color: 0x2a0d05, emissive: 0xff4a14, emissiveIntensity: 0.05 });
  const stoneMat = mk(0x23201e, 0.92, 0.05);
  const cage = mk(0x15171a, 0.5, 0.7, { map: meshTex(), alphaTest: 0.5, side: THREE.DoubleSide });
  refs.coreMat = coreMat; refs.ledMat = ledMat;

  // ---------------------------------------------------------------- cedar cabin  (world centre X 1.0, Z -5.05)
  const cab = new THREE.Group(); cab.position.set(1.0, FY, -5.05); cab.userData.dev = 'sauna'; cab.userData.label = 'Harvia Cilindro Sauna'; cab.userData.floorTag = '1pp';
  root.add(cab); pickables.push(cab);
  const W = 1.9, D = 2.2, H = 2.2;
  const P = new Part(cab);
  P.add(bxg(W - 0.04, 0.05, D - 0.04), cedarBench, 0, 0.025, 0);                                  // duckboard floor
  P.add(bxg(W, H, 0.06), cedar, 0, H / 2, -D / 2 + 0.03);                                           // back wall
  P.add(bxg(0.06, H, D), cedar, -W / 2 + 0.03, H / 2, 0); P.add(bxg(0.06, H, D), cedar, W / 2 - 0.03, H / 2, 0);   // side walls
  // open-top cutaway rim so glowing Harvia Cilindro stove & 2-tier benches are visible in 1PP view
  P.add(bxg(W, 0.06, 0.14), cedar, 0, H - 0.03, -D / 2 + 0.07); P.add(bxg(W, 0.06, 0.12), cedar, 0, H - 0.03, D / 2 - 0.06);
  P.add(bxg(W - 0.06, H - 0.08, 0.012), sGlass, 0, H / 2 + 0.02, D / 2 - 0.01);                       // frameless tempered-glass front
  P.add(bxg(0.74, 1.96, 0.016), sGlass, 0.55, 1.02, D / 2 + 0.02);                                   // glass door
  for (const y of [0.3, 1.7]) P.cyl(0.014, 0.05, M.steel, 0.2, y, D / 2 + 0.02, 10, PI / 2);          // hinges
  P.cyl(0.018, 0.72, cedarBench, 0.27, 1.05, D / 2 + 0.07, 10);                                      // vertical wood handle
  for (const y of [0.76, 1.34]) P.cyl(0.008, 0.06, M.steel, 0.27, y, D / 2 + 0.045, 8, PI / 2);
  // two-tier slatted benches along the back wall
  const bench = (topY, z0, depth) => {
    for (let i = 0; i < 5; i++) P.add(bxg(W - 0.14, 0.032, depth / 5 - 0.012), cedarBench, 0, topY - 0.016, z0 + (i + 0.5) * (depth / 5));
    for (const x of [-W / 2 + 0.16, 0, W / 2 - 0.16]) P.add(bxg(0.05, topY - 0.05, depth - 0.06), cedar, x, (topY - 0.05) / 2 + 0.05, z0 + depth / 2);
  };
  bench(0.95, -D / 2 + 0.06, 0.6); bench(0.5, -D / 2 + 0.66, 0.44);
  P.add(bxg(W - 0.24, 0.022, 0.022), ledMat, 0, 0.865, -D / 2 + 0.66 - 0.012);                      // warm indirect under-bench LED strips
  P.add(bxg(W - 0.24, 0.022, 0.022), ledMat, 0, 0.415, -D / 2 + 1.1 - 0.012);
  P.add(bxg(W - 0.2, 0.02, 0.02), ledMat, 0, 0.12, -D / 2 + 0.08);
  // Harvia Cilindro: round steel-mesh stone tower on a black plinth, glowing amber-red core, chimney to the ceiling
  const SX = -0.5, SZ = 0.55;
  P.cyl(0.25, 0.05, M.black, SX, 0.025, SZ, 28);
  P.cyl(0.19, 0.5, M.anth, SX, 0.3, SZ, 28);
  P.cyl(0.23, 0.03, M.black, SX, 0.565, SZ, 28);
  P.add(new THREE.CylinderGeometry(0.21, 0.21, 0.86, 28, 1, true), cage, SX, 1.0, SZ);               // steel-mesh cage
  P.cyl(0.215, 0.03, M.black, SX, 1.44, SZ, 28);
  P.cyl(0.055, H - 1.45, M.black, SX, 1.45 + (H - 1.45) / 2, SZ, 14);                                 // flue
  P.add(new THREE.CylinderGeometry(0.075, 0.075, 0.78, 16), coreMat, SX, 1.0, SZ);                    // glowing heating core
  for (let i = 0; i < 30; i++) {                                                                      // dark sauna stones
    const a = Math.random() * PI * 2, r = 0.1 + Math.random() * 0.075, y = 0.62 + Math.random() * 0.76, sz = 0.04 + Math.random() * 0.025;
    const g = new THREE.DodecahedronGeometry(sz, 0); g.scale(1, 0.75 + Math.random() * 0.3, 1);
    P.add(g, stoneMat, SX + Math.cos(a) * r, y, SZ + Math.sin(a) * r, Math.random() * 3, Math.random() * 3, 0);
  }
  P.flush();
  // steam wisps (shown while the sauna is on and Steam is enabled)
  const steam = new THREE.Group(); steam.position.set(SX, 1.55, SZ); steam.visible = false;
  const pt = puffTex();
  for (let i = 0; i < 4; i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: pt, transparent: true, opacity: 0.3 - i * 0.05, depthWrite: false, fog: false })); sp.position.set((i % 2 ? 1 : -1) * 0.06, i * 0.17, 0.0); sp.scale.setScalar(0.4 + i * 0.12); steam.add(sp); }
  cab.add(steam); refs.steam = steam;
  jobs.push(loadBrandedGLB('./models/branded/sauna_bucket.glb', cab, { x: 0.45, y: 0.5, z: -0.2, rotY: 0.5, targetSize: 0.38, floorTag: '1pp' }));   // bucket + scoop on the lower bench

  // ---------------------------------------------------------------- spa relaxation zone (world coords relative to the 1PP floor)
  const spa = new THREE.Group(); spa.position.y = FY; spa.userData.floorTag = '1pp'; root.add(spa);
  const S = new Part(spa);
  const slatA = mk(0xb48a58, 0.58), slatB = mk(0xa27547, 0.6), felt = mk(0x2a2622, 0.98);
  S.add(bxg(0.03, 2.3, 2.7), felt, 3.265, 1.15, -2.65);                                                // acoustic slat wall (x≈3.3 partition)
  for (let i = 0; i < 31; i++) S.add(bxg(0.05, 2.26, 0.05), i % 2 ? slatA : slatB, 3.225, 1.15, -3.97 + i * 0.0875);
  // side table with rolled towels + herbal-tea carafe
  S.cyl(0.21, 0.04, M.brass, 3.0, 0.5, -2.92, 28); S.cyl(0.025, 0.48, M.brass, 3.0, 0.25, -2.92, 10); S.cyl(0.14, 0.02, M.brass, 3.0, 0.01, -2.92, 24);
  for (let i = 0; i < 3; i++) S.cyl(0.045, 0.22, M.white, 3.0, 0.555 + (i === 2 ? 0.075 : 0), -2.99 + (i === 1 ? 0.08 : 0.0) + (i === 2 ? 0.04 : 0), 14, 0, 0, PI / 2);
  S.cyl(0.05, 0.2, M.glass, 3.08, 0.62, -2.84, 16); S.cyl(0.043, 0.12, mk(0xd69a3c, 0.2, 0, { transparent: true, opacity: 0.8 }), 3.08, 0.58, -2.84, 16); S.cyl(0.06, 0.02, M.white, 2.92, 0.53, -2.82, 14);
  // glass walk-in rain shower in the NE corner (X 0.05..1.0, Z -1.05..-1.95)
  const stoneT = mk(0x8f8a80, 0.55);
  S.add(bxg(0.95, 0.03, 0.9), stoneT, 0.52, 0.015, -1.5);
  S.add(bxg(0.95, 2.0, 0.012), sGlass, 0.52, 1.0, -1.96); S.add(bxg(0.012, 2.0, 0.9), sGlass, 1.0, 1.0, -1.5);
  for (const [x, z] of [[0.06, -1.96], [0.98, -1.96], [1.0, -1.06]]) S.cyl(0.012, 1.9, M.steel, x, 1.0, z, 8);
  S.cyl(0.17, 0.02, M.steel, 0.4, 2.22, -1.35, 28); S.cyl(0.012, 0.3, M.steel, 0.4, 2.35, -1.2, 8);   // rain head
  S.add(bxg(0.18, 0.1, 0.02), M.steel, 0.55, 1.2, -1.07);                                              // thermostat plate
  // soft warm cove lighting (registered with the mood's warm-emissive level)
  const cove = new THREE.MeshStandardMaterial({ color: 0x2a2118, emissive: 0xffc27a, emissiveIntensity: 3.0, roughness: 0.4 });
  if (registerWarm) registerWarm(cove);
  S.add(bxg(0.04, 0.025, 2.7), cove, 3.2, 2.28, -2.65); S.add(bxg(0.03, 0.02, 2.7), cove, 3.2, 0.06, -2.65);
  S.add(bxg(2.2, 0.025, 0.04), cove, 2.15, 2.28, -1.1);
  S.flush();
  jobs.push(loadBrandedGLB('./models/branded/spa_lounger.glb', spa, { x: 1.75, y: 0, z: -2.55, rotY: PI / 2, targetSize: 1.95, floorTag: '1pp' }));
  jobs.push(loadBrandedGLB('./models/branded/spa_lounger.glb', spa, { x: 1.75, y: 0, z: -3.3, rotY: PI / 2, targetSize: 1.95, floorTag: '1pp' }));
  jobs.push(loadBrandedGLB('./models/branded/olive_plant.glb', spa, { x: 3.0, y: 0, z: -1.55, rotY: 0.8, targetSize: 1.2, floorTag: '1pp' }));
  await Promise.all(jobs);
  mergeStaticChildren(root);
  return { group: root, pickables, refs };
}
