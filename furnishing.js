// Interior + exterior furnishing: modern Scandinavian / Italian architectural luxury.
// Real branded BlenderKit GLBs (./models/branded/*.glb, loaded once + cloned via loadBrandedGLB) furnish the signature pieces;
// the rest is crafted here from beveled forms + warm PBR materials (boucle, smoked oak, travertine, brushed bronze, matte charcoal).
// Procedural primitives are collected per material and merged -> a handful of draw calls for hundreds of items.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const F1PP = -2.7, F1NP = 0.0, F2NP = 3.1;
const PI = Math.PI;
const FURN = ['desk_lamp_arm_01'];

// ------------------------------------------------------------------------------------------------------------------
// Branded GLB loader: each file is fetched ONCE (cached), cloned per placement (shared geometry/materials/textures), the clone is
// re-centred in XZ and dropped so its Box3 bottom sits EXACTLY on `y` (no floating, no sinking), optionally scaled so its longest
// side equals `targetSize`, shadows enabled and userData.floorTag stamped on every node (floor visibility / cutaways).
// Local frame of the returned wrapper: origin = bottom-centre, +Z = model front, rotY turns it about the vertical axis.
// ------------------------------------------------------------------------------------------------------------------
// ------------------------------------------------------------------------------------------------------------------
// Texture quality: full mip chain + trilinear + anisotropic filtering on EVERY texture (kills Moire / shimmer while orbiting).
// Accepts a Texture, a Material or any Object3D (traversed).
// ------------------------------------------------------------------------------------------------------------------
const TEX_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'displacementMap', 'lightMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'transmissionMap', 'sheenColorMap', 'specularIntensityMap', 'specularColorMap', 'thicknessMap'];
let ANISO_CAP = 8;
export function setAnisoCap(v) { ANISO_CAP = Math.max(1, v | 0); }
function fixTexture(t, maxAniso) {
  if (!t || !t.isTexture || t.isCompressedTexture || t.isCubeTexture || t.userData.__tq) return;
  t.userData.__tq = true;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = Math.min(8, maxAniso);
  t.needsUpdate = true;
}
export function applyTextureQuality(obj, maxAniso = ANISO_CAP) {
  if (!obj) return obj;
  const doMat = (m) => { if (m) for (const k of TEX_SLOTS) if (m[k]) fixTexture(m[k], maxAniso); };
  if (obj.isTexture) fixTexture(obj, maxAniso);
  else if (obj.isMaterial) doMat(obj);
  else if (obj.traverse) obj.traverse((o) => { if (o.isMesh && o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(doMat); });
  return obj;
}
// Overlay surfaces (rugs, art, screens, pavers, water...) sit 1.5-2.5 cm above their host AND get a depth bias -> zero Z-fighting at any distance.
export function overlayMat(m) { m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -1; return m; }

// Sub-meshes that cost thousands of triangles but are invisible at villa scale (screw heads, bolts, tiny knurled parts)
const PRUNE_NAME = /phillips|screw|bolt/i;
function triCount(g) { return g.index ? g.index.count / 3 : g.attributes.position.count / 3; }
function pruneMicroMeshes(root, extraNames) {
  root.updateMatrixWorld(true);
  const kill = [], box = new THREE.Box3(), sz = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (PRUNE_NAME.test(o.name) || (extraNames && extraNames.test(o.name))) { kill.push(o); return; }
    box.setFromObject(o); box.getSize(sz);
    if (Math.max(sz.x, sz.y, sz.z) < 0.08 && triCount(o.geometry) > 800) kill.push(o);
  });
  kill.forEach((o) => o.removeFromParent());
}


// ------------------------------------------------------------------------------------------------------------------
// Branded GLB baking: (1) vertex-clustering decimation of heavy sub-meshes down to a per-model triangle budget,
// (2) every sub-mesh sharing a material is merged into ONE mesh (in the model's own frame). A 26-mesh dining set becomes ~4 draw calls.
// ------------------------------------------------------------------------------------------------------------------
const TRI_BUDGET = { 'ferrari.glb': 150000, 'miele_oven.glb': 12000, 'modern_sofa.glb': 14000, 'minotti_dining.glb': 12000, 'olive_plant.glb': 5000 };
const DEFAULT_BUDGET = 8000;
function toF32(a) {
  if (a.array instanceof Float32Array && !a.isInterleavedBufferAttribute) return a.clone();
  const f = new Float32Array(a.count * a.itemSize), get = ['getX', 'getY', 'getZ', 'getW'];
  for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a[get[c]](i);
  return new THREE.BufferAttribute(f, a.itemSize);
}
// Uniform-grid vertex clustering: collapses every vertex of a cell to one averaged vertex and drops degenerate triangles.
function simplifyGeometry(geo, target) {
  const pos = geo.attributes.position, nrm = geo.attributes.normal, uv = geo.attributes.uv, col = geo.attributes.color;
  const idx = geo.index ? geo.index.array : null, triN = idx ? idx.length / 3 : pos.count / 3;
  if (triN <= target) return geo;
  geo.computeBoundingBox();
  const bb = geo.boundingBox, sz = bb.getSize(new THREE.Vector3()), maxD = Math.max(sz.x, sz.y, sz.z) || 1;
  const vi = (t, k) => (idx ? idx[t * 3 + k] : t * 3 + k);
  let res = 160, remap = new Int32Array(pos.count), nClusters = 0, keep = 0;
  for (let iter = 0; iter < 14; iter++) {
    const cell = maxD / res, map = new Map(); nClusters = 0;
    for (let i = 0; i < pos.count; i++) {
      const key = (Math.floor((pos.getX(i) - bb.min.x) / cell) * 4099 + Math.floor((pos.getY(i) - bb.min.y) / cell)) * 4099 + Math.floor((pos.getZ(i) - bb.min.z) / cell);
      let c = map.get(key); if (c === undefined) { c = nClusters++; map.set(key, c); }
      remap[i] = c;
    }
    keep = 0;
    for (let t = 0; t < triN; t++) { const a = remap[vi(t, 0)], b = remap[vi(t, 1)], c = remap[vi(t, 2)]; if (a !== b && b !== c && a !== c) keep++; }
    if (keep <= target) break;
    res = Math.max(4, Math.floor(res * Math.max(0.5, Math.sqrt(target / keep) * 0.95)));
  }
  const P = new Float32Array(nClusters * 3), N = nrm ? new Float32Array(nClusters * 3) : null, U = uv ? new Float32Array(nClusters * 2) : null, C = col ? new Float32Array(nClusters * col.itemSize) : null, cnt = new Uint32Array(nClusters);
  for (let i = 0; i < pos.count; i++) {
    const c = remap[i]; cnt[c]++;
    P[c * 3] += pos.getX(i); P[c * 3 + 1] += pos.getY(i); P[c * 3 + 2] += pos.getZ(i);
    if (N) { N[c * 3] += nrm.getX(i); N[c * 3 + 1] += nrm.getY(i); N[c * 3 + 2] += nrm.getZ(i); }
    if (U) { U[c * 2] += uv.getX(i); U[c * 2 + 1] += uv.getY(i); }
    if (C) for (let k = 0; k < col.itemSize; k++) C[c * col.itemSize + k] += [col.getX, col.getY, col.getZ, col.getW][k].call(col, i);
  }
  for (let c = 0; c < nClusters; c++) {
    const n = cnt[c] || 1;
    P[c * 3] /= n; P[c * 3 + 1] /= n; P[c * 3 + 2] /= n;
    if (U) { U[c * 2] /= n; U[c * 2 + 1] /= n; }
    if (C) for (let k = 0; k < col.itemSize; k++) C[c * col.itemSize + k] /= n;
    if (N) { const l = Math.hypot(N[c * 3], N[c * 3 + 1], N[c * 3 + 2]) || 1; N[c * 3] /= l; N[c * 3 + 1] /= l; N[c * 3 + 2] /= l; }
  }
  const I = new Uint32Array(keep * 3); let o = 0;
  for (let t = 0; t < triN; t++) { const a = remap[vi(t, 0)], b = remap[vi(t, 1)], c = remap[vi(t, 2)]; if (a !== b && b !== c && a !== c) { I[o++] = a; I[o++] = b; I[o++] = c; } }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  if (N) g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  if (U) g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  if (C) g.setAttribute('color', new THREE.BufferAttribute(C, col.itemSize));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  if (!N) g.computeVertexNormals();
  return g;
}
export function bakeByMaterial(root, triBudget = DEFAULT_BUDGET) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), rel = new THREE.Matrix4();
  const items = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || Array.isArray(o.material) || !o.material || Object.keys(o.geometry.morphAttributes || {}).length) return;
    items.push(o);
  });
  if (!items.length) return root;
  // meshes whose look depends on UV-space detail (normal map / clearcoat car paint) are never decimated
  const protectedMat = (m) => !!(m.normalMap || m.clearcoat > 0);
  let total = 0, prot = 0; items.forEach((o) => { const t = triCount(o.geometry); total += t; if (protectedMat(o.material)) prot += t; });
  const ratio = total > triBudget ? Math.max(0.05, (triBudget - prot) / Math.max(1, total - prot)) : 1;
  const buckets = new Map();
  for (const o of items) {
    const useCol = !!o.material.vertexColors, want = ['position', 'normal', 'uv'].concat(useCol ? ['color'] : []);
    let g = new THREE.BufferGeometry();
    for (const k of want) { const a = o.geometry.attributes[k]; if (a) g.setAttribute(k, toF32(a)); }
    if (o.geometry.index) g.setIndex(new THREE.BufferAttribute(o.geometry.index.array.slice(), 1));
    const tr = triCount(g);
    if (ratio < 1 && tr > 600 && !protectedMat(o.material)) g = simplifyGeometry(g, Math.max(300, Math.floor(tr * ratio)));
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(rel.multiplyMatrices(inv, o.matrixWorld));
    const key = o.material.uuid + (useCol ? 'c' : '') + (o.castShadow ? 's' : '');
    if (!buckets.has(key)) buckets.set(key, { mat: o.material, geos: [], recv: o.receiveShadow });
    buckets.get(key).geos.push(g);
  }
  items.forEach((o) => o.removeFromParent());
  for (const { mat, geos, recv } of buckets.values()) {
    const merged = mergeSafe(geos);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const m = new THREE.Mesh(merged, mat); m.castShadow = false; m.receiveShadow = recv; root.add(m);
  }
  root.updateMatrixWorld(true);
  return root;
}

// Generic static merge: every eligible mesh under `root` that shares (target parent, material, shadow flags, extraKey) is baked into ONE mesh.
//   targetOf(o)  -> Object3D that receives the merged mesh (default: root)       filter(o) -> false keeps the mesh untouched
//   extraKey(o)  -> extra bucket discriminator (e.g. the cutaway group)           onMerged(mesh, sample) -> copy userData etc.
// Pickable device groups (userData.dev) and anything marked userData.keep are never touched.
// Visually identical static materials (same colour / PBR scalars / textures) collapse to ONE shared instance so they can be merged.
// Emissive materials are never touched: they are driven at runtime (lamp shades, LEDs, screens).
const canonMats = new Map();
function canonMat(m) {
  if (!m.isMeshStandardMaterial || m.type !== 'MeshStandardMaterial' || m.emissiveIntensity > 0 && m.emissive.getHex() !== 0 || m.userData.noDedupe) return m;
  const sig = [m.color.getHex(), m.roughness.toFixed(3), m.metalness.toFixed(3), m.map && m.map.uuid, m.normalMap && m.normalMap.uuid, m.roughnessMap && m.roughnessMap.uuid, m.metalnessMap && m.metalnessMap.uuid, m.bumpMap && m.bumpMap.uuid, m.aoMap && m.aoMap.uuid,
    m.side, m.transparent, m.opacity, m.envMapIntensity.toFixed(2), m.flatShading, m.vertexColors, m.polygonOffset, m.clippingPlanes ? 'clip' + m.uuid : '', m.alphaTest, m.depthWrite].join('|');
  if (!canonMats.has(sig)) canonMats.set(sig, m);
  return canonMats.get(sig);
}
export function mergeStaticMeshes(root, { targetOf = () => root, filter = () => true, extraKey = () => '', onMerged = null } = {}) {
  root.updateMatrixWorld(true);
  const buckets = new Map();
  const visit = (o) => {
    if (o.userData && (o.userData.dev || o.userData.keep)) return;
    if (o.isMesh && o.visible && !o.isInstancedMesh && !o.isSkinnedMesh && !Array.isArray(o.material) && o.material && o.layers.mask === 1 && filter(o)
        && !Object.keys(o.geometry.morphAttributes || {}).length) {
      o.material = canonMat(o.material);
      const t = targetOf(o), key = t.uuid + '|' + o.material.uuid + '|' + (o.castShadow ? 1 : 0) + (o.receiveShadow ? 1 : 0) + (o.material.vertexColors ? 'c' : '') + '|' + extraKey(o);
      if (!buckets.has(key)) buckets.set(key, { t, mat: o.material, list: [] });
      buckets.get(key).list.push(o);
    }
    for (const c of o.children.slice()) visit(c);
  };
  visit(root);
  const rel = new THREE.Matrix4();
  for (const { t, mat, list } of buckets.values()) {
    if (list.length < 2) continue;
    t.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(t.matrixWorld).invert(), useCol = !!mat.vertexColors;
    const geos = list.map((o) => {
      const g = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'uv'].concat(useCol ? ['color'] : [])) { const a = o.geometry.attributes[k]; if (a) g.setAttribute(k, toF32(a)); }
      if (o.geometry.index) g.setIndex(new THREE.BufferAttribute(o.geometry.index.array.slice(), 1));
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      g.applyMatrix4(rel.multiplyMatrices(inv, o.matrixWorld));
      return g;
    });
    const merged = mergeSafe(geos);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const m = new THREE.Mesh(merged, mat); m.castShadow = list[0].castShadow; m.receiveShadow = list[0].receiveShadow; m.name = 'Merged_' + (mat.name || 'mat');
    if (onMerged) onMerged(m, list[0]);
    list.forEach((o) => o.removeFromParent());
    t.add(m);
  }
  return root;
}

const BRANDED = './models/branded/';
const brandedCache = new Map();
const protoPrune = new Map();   // url -> RegExp of extra sub-mesh names to drop (e.g. the Ferrari's hidden cabin)
let brandedLoader = null;
function loadBrandedProto(url, prune) {
  if (prune) protoPrune.set(url, prune);
  if (!brandedCache.has(url)) {
    brandedCache.set(url, new Promise((resolve) => {
      if (!brandedLoader) { resolve(null); return; }
      brandedLoader.load(url, (g) => {
        g.scene.traverse((o) => {
          if (!o.isMesh) return;
          o.castShadow = false; o.receiveShadow = true;     // branded props NEVER cast shadows (shadow budget = hero architecture only)
          (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => {
            if (!m || !m.isMeshStandardMaterial) return;
            m.envMapIntensity = 0.6;
            // KHR transmission makes three.js re-render the ENTIRE opaque scene into a transmission buffer (2x draw calls + triangles).
            // Replace it with plain alpha glass / opaque.
            if (m.transmission > 0) {
              const glassy = /vidr|glass|transl|window/i.test(m.name || '');
              m.transmission = 0; m.thickness = 0;
              if (glassy) { m.transparent = true; m.opacity = 0.32; m.depthWrite = false; } else { m.transparent = false; m.opacity = 1; }
            }
            if (m.sheen > 0) m.sheen = 0;
          });
        });
        pruneMicroMeshes(g.scene, protoPrune.get(url));
        bakeByMaterial(g.scene, TRI_BUDGET[url.split('/').pop()] || DEFAULT_BUDGET);
        applyTextureQuality(g.scene);
        g.scene.updateMatrixWorld(true);
        resolve({ scene: g.scene, box: new THREE.Box3().setFromObject(g.scene) });
      }, undefined, (e) => { console.warn('branded GLB failed', url, e); resolve(null); });
    }));
  }
  return brandedCache.get(url);
}
export async function loadBrandedGLB(url, parent, o = {}) {
  const { x = 0, y = 0, z = 0, rotY = 0, targetSize = null, targetDims = null, envMapIntensity = null, floorTag = null, dev = null, pickables = null, onLoaded = null, prune = null } = o;
  const proto = await loadBrandedProto(url, prune);
  if (!proto) return null;
  const { box } = proto, size = box.getSize(new THREE.Vector3());
  const s = targetSize ? targetSize / Math.max(size.x, size.y, size.z) : 1;
  const sv = targetDims ? new THREE.Vector3(targetDims[0] / size.x, targetDims[1] / size.y, targetDims[2] / size.z) : new THREE.Vector3(s, s, s);
  const inner = proto.scene.clone(true);
  inner.scale.copy(sv);
  inner.position.set(-(box.min.x + box.max.x) / 2 * sv.x, -box.min.y * sv.y, -(box.min.z + box.max.z) / 2 * sv.z);
  if (envMapIntensity != null) inner.traverse((n) => { if (n.isMesh && n.material) (Array.isArray(n.material) ? n.material : [n.material]).forEach((m) => { if (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial) m.envMapIntensity = envMapIntensity; }); });
  const wrap = new THREE.Group();
  wrap.name = 'Branded_' + url.split('/').pop().replace('.glb', '');
  wrap.add(inner); wrap.position.set(x, y, z); wrap.rotation.y = rotY;
  wrap.userData.floorTag = floorTag;
  wrap.traverse((n) => { n.userData.floorTag = floorTag; });
  if (dev) { wrap.userData.dev = dev; if (pickables) pickables.push(wrap); }
  parent.add(wrap);
  if (onLoaded) onLoaded(wrap, s);
  return wrap;
}

// ------------------------------------------------------------------------------------------------------------------
// Procedural canvas textures
// ------------------------------------------------------------------------------------------------------------------
const rnd = (a, b) => a + Math.random() * (b - a);
function canvasTex(size, draw, repeat = 1, srgb = true, aniso = 4) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  draw(cv.getContext('2d'), size);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  fixTexture(t, ANISO_CAP);
  return t;
}
// draw a stroke so it wraps seamlessly across the tile borders
function wrapDraw(size, x, y, r, fn) {
  for (const ox of [0, -size, size]) for (const oy of [0, -size, size]) {
    if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
    fn(x + ox, y + oy);
  }
}
function weaveTexture(c1, c2) {
  return canvasTex(128, (g) => { g.fillStyle = c1; g.fillRect(0, 0, 128, 128); g.fillStyle = c2; for (let i = 0; i < 128; i += 8) { g.fillRect(i, 0, 3, 128); g.fillRect(0, i, 128, 3); } }, 6);
}
function boucleTexture(c1, c2, c3) {
  return canvasTex(256, (g, s) => {
    g.fillStyle = c1; g.fillRect(0, 0, s, s);
    g.lineWidth = 2; g.lineCap = 'round';
    for (let i = 0; i < 2600; i++) {
      const x = rnd(0, s), y = rnd(0, s), r = rnd(1.5, 4.5), a = rnd(0, 6.28);
      g.strokeStyle = Math.random() < 0.5 ? c2 : c3; g.globalAlpha = rnd(0.35, 0.8);
      wrapDraw(s, x, y, r, (px, py) => { g.beginPath(); g.arc(px, py, r, a, a + rnd(2, 4.6)); g.stroke(); });
    }
    g.globalAlpha = 1;
  }, 2.5);
}
function oakTexture(base, dark, light, repeat = 1) {
  return canvasTex(256, (g, s) => {
    g.fillStyle = base; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 130; i++) {
      g.strokeStyle = Math.random() < 0.55 ? dark : light; g.globalAlpha = rnd(0.05, 0.22); g.lineWidth = rnd(0.5, 2.4);
      const y = rnd(0, s); g.beginPath(); g.moveTo(0, y);
      g.bezierCurveTo(s * 0.3, y + rnd(-6, 6), s * 0.7, y + rnd(-6, 6), s, y); g.stroke();
    }
    g.globalAlpha = 1;
  }, repeat);
}
function travertineTexture() {
  return canvasTex(256, (g, s) => {
    g.fillStyle = '#e3d9c6'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 70; i++) {
      g.fillStyle = Math.random() < 0.5 ? '#cfc2a8' : '#efe7d6'; g.globalAlpha = rnd(0.18, 0.5);
      const y = rnd(0, s), h = rnd(1, 6); g.fillRect(0, y, s, h);
    }
    for (let i = 0; i < 160; i++) { g.fillStyle = '#b9a98c'; g.globalAlpha = rnd(0.1, 0.4); g.fillRect(rnd(0, s), rnd(0, s), rnd(2, 14), rnd(1, 2.5)); }
    g.globalAlpha = 1;
  }, 1);
}
// Lush European meadow: multi-tone greens + fine blade grain. Tileable. Exported for the terrain.
export function makeGrassTexture(repeat = 1) {
  return canvasTex(512, (g, s) => {
    g.fillStyle = '#4a683b'; g.fillRect(0, 0, s, s);
    const tones = ['#3e5932', '#4a683b', '#344c29'];
    for (let i = 0; i < 70; i++) {                                   // soft meadow patches
      const x = rnd(0, s), y = rnd(0, s), r = rnd(30, 90);
      wrapDraw(s, x, y, r, (px, py) => {
        const gr = g.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, tones[(Math.random() * 3) | 0]); gr.addColorStop(1, 'rgba(74,104,59,0)');
        g.globalAlpha = rnd(0.25, 0.55); g.fillStyle = gr; g.beginPath(); g.arc(px, py, r, 0, 6.283); g.fill();
      });
    }
    g.globalAlpha = 1; g.lineCap = 'round';
    const blades = ['#3e5932', '#4a683b', '#344c29', '#587a45', '#2c4222', '#66874d'];
    for (let i = 0; i < 11000; i++) {                                // fine blade grain
      const x = rnd(0, s), y = rnd(0, s), len = rnd(4, 11), a = rnd(-1.9, -1.2);
      g.strokeStyle = blades[(Math.random() * blades.length) | 0]; g.globalAlpha = rnd(0.35, 0.8); g.lineWidth = rnd(0.7, 1.5);
      wrapDraw(s, x, y, len, (px, py) => { g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len); g.stroke(); });
    }
    g.globalAlpha = 1;
  }, repeat, true, 8);
}
// Interlocking running-bond stone pavers with mortar joints (1 tile = 1 m x 1 m = 4 x 8 pavers)
export function makePaverTexture(palette, mortar = '#23252a') {
  return canvasTex(512, (g, s) => {
    g.fillStyle = mortar; g.fillRect(0, 0, s, s);
    const bw = s / 4, bh = s / 8;
    for (let r = 0; r < 8; r++) for (let c = -1; c < 5; c++) {
      const x = c * bw + (r % 2 ? bw / 2 : 0), y = r * bh;
      g.fillStyle = palette[(Math.random() * palette.length) | 0];
      g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
      for (let k = 0; k < 40; k++) {                                 // stone speckle
        g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.12)';
        g.fillRect(x + rnd(3, bw - 5), y + rnd(3, bh - 5), rnd(1, 3), rnd(1, 3));
      }
    }
  }, 1, true, 8);
}

// mergeGeometries needs all-indexed or all-non-indexed input (RoundedBoxGeometry is non-indexed in r170)
function mergeSafe(arr) {
  if (arr.some((g) => !g.index)) arr = arr.map((g) => (g.index ? g.toNonIndexed() : g));
  return mergeGeometries(arr, false);
}

const std = (color, rough = 0.7, metal = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });

// ------------------------------------------------------------------------------------------------------------------
// Batch merger with a local transform stack (b.at(x,y,z,ry) -> sub-batch in local coordinates, +Z = forward)
// ------------------------------------------------------------------------------------------------------------------
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _one = new THREE.Vector3(1, 1, 1);
class Batch {
  constructor(m = new Map(), base = new THREE.Matrix4()) { this.m = m; this.base = base; }
  at(x, y, z, ry = 0) {
    const l = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), _one);
    return new Batch(this.m, this.base.clone().multiply(l));
  }
  put(mat, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const g = geo.clone();
    const l = new THREE.Matrix4().compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _one);
    g.applyMatrix4(this.base.clone().multiply(l));
    if (!this.m.has(mat)) this.m.set(mat, []);
    this.m.get(mat).push(g);
    return this;
  }
  add(mat, geo, x, y, z, ry = 0, rx = 0, rz = 0) { return this.put(mat, geo, x, y, z, rx, ry, rz); }
  box(mat, w, h, d, x, y, z, ry = 0) { return this.put(mat, new THREE.BoxGeometry(w, h, d), x, y, z, 0, ry, 0); }
  rbox(mat, w, h, d, x, y, z, ry = 0, r = 0.025) { return this.put(mat, new RoundedBoxGeometry(w, h, d, 1, Math.max(0.002, Math.min(r, Math.min(w, h, d) / 2 - 0.001))), x, y, z, 0, ry, 0); }
  cyl(mat, r, h, x, y, z, seg = 18) { return this.put(mat, new THREE.CylinderGeometry(r, r, h, seg), x, y, z); }
  cylR(mat, r, h, x, y, z, seg = 18, rx = 0, ry = 0, rz = 0, r2 = r) { return this.put(mat, new THREE.CylinderGeometry(r2, r, h, seg), x, y, z, rx, ry, rz); }
  sph(mat, r, x, y, z, sx = 1, sy = 1, sz = 1) { const g = new THREE.SphereGeometry(r, 16, 12); g.scale(sx, sy, sz); return this.put(mat, g, x, y, z); }
  finish(parent, shadow = false) {
    for (const [mat, arr] of this.m) {
      const geo = mergeSafe(arr);
      arr.forEach((g) => g.dispose());
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = shadow && !mat.transparent; mesh.receiveShadow = true;
      parent.add(mesh);
    }
    this.m.clear();
  }
}

export async function buildFurnishing(ctx) {
  const { gltfLoader, floors: floorGroups, scene, registerWarm, registerScreen } = ctx;
  if (ctx.maxAniso) setAnisoCap(ctx.maxAniso);
  // every floor's furnishing lives in its OWN container group so main.js can cull whole floors of furniture with one .visible flag
  const floors = {};
  const furnGroups = { '1np': null, '2np': null, '1pp': null };
  for (const [name, tag] of [['Floor_1NP', '1np'], ['Floor_2NP', '2np'], ['Floor_1PP', '1pp']]) {
    const parentFloor = floorGroups[name] || scene, c = new THREE.Group(); c.name = 'Furn_' + tag.toUpperCase();
    parentFloor.add(c); floors[name] = c; furnGroups[tag] = c;
  }
  floors.Group_GreenRoof = floorGroups.Group_GreenRoof;
  brandedLoader = gltfLoader;
  const pickables = [];
  const refs = { glows: {}, evRing: null, evRingMat: null, jetMats: [], tvScreen: null, flame: null, jacWater: null };
  const jobs = [];   // pending branded GLB placements (awaited before returning)
  // B(): place a branded GLB; floorTag drives floor visibility / cutaway bookkeeping
  const B = (file, parent, floorTag, o = {}) => { const p = loadBrandedGLB(BRANDED + file, parent, { floorTag, pickables, ...o }); jobs.push(p); return p; };
  const plant = (parent, tag, x, y, z, rotY = 0, size = 1.0) => B('olive_plant.glb', parent, tag, { x, y, z, rotY, targetSize: size });   // every indoor plant = potted olive/monstera

  // ---- warm architectural PBR palette ------------------------------------------------------------------------
  const DS = THREE.DoubleSide;
  const boucleCream = std(0xffffff, 0.98, 0, { map: boucleTexture('#ebe3d2', '#d6cab3', '#f6f0e4') });
  const boucleCreamDS = std(0xffffff, 0.98, 0, { map: boucleCream.map, side: DS });
  const boucleTaupe = std(0xffffff, 0.98, 0, { map: boucleTexture('#b5a590', '#9b8a74', '#c8baa5') });
  const boucleTaupeDS = std(0xffffff, 0.98, 0, { map: boucleTaupe.map, side: DS });
  const MAT = {
    boucle: boucleCream, boucleDS: boucleCreamDS, taupe: boucleTaupe, taupeDS: boucleTaupeDS,
    soak: std(0xffffff, 0.5, 0, { map: oakTexture('#5d4837', '#3f2f23', '#7a6048') }),          // smoked European oak
    oak: std(0xffffff, 0.55, 0, { map: oakTexture('#c29c6c', '#9c7549', '#d9b88a') }),          // natural oak
    walnut: std(0xffffff, 0.5, 0, { map: oakTexture('#4a3426', '#2e1f16', '#664a36') }),
    teak: std(0xffffff, 0.72, 0, { map: oakTexture('#a87b4d', '#7c5632', '#c29566') }),
    travertine: std(0xffffff, 0.55, 0.02, { map: travertineTexture() }),                          // honed travertine
    bronze: std(0x8c6a43, 0.3, 0.88), brass: std(0xc79a4a, 0.28, 0.9),                           // brushed bronze / brass
    charcoal: std(0x25272a, 0.62, 0.35),                                                         // matte charcoal metal
    black: std(0x121416, 0.55, 0.3), cash: std(0xcdbfae, 0.62), quartz: std(0xe9e4da, 0.32),
    composite: std(0x16181a, 0.35, 0.1), steel: std(0xbfc4c9, 0.25, 0.9),
    linen: std(0xece6da, 0.95), linenTaupe: std(0xbfae98, 0.95), linenGrey: std(0xc4c0b6, 0.95), cream: std(0xf1ece0, 0.9), white: std(0xf3f1ec, 0.5),
    ceramic: std(0xf1eee6, 0.25), clay: std(0xb9784f, 0.8), sage: std(0x8c9a82, 0.9),
    mirror: std(0xdfe8ee, 0.03, 0.95), glass: std(0xcfe6f2, 0.05, 0, { transparent: true, opacity: 0.28 }),
    smoke: std(0x1d2124, 0.08, 0.2, { transparent: true, opacity: 0.55 }),
    rugWool: std(0xffffff, 0.99, 0, { map: weaveTexture('#d8cfbd', '#c5baa3') }), rugTaupe: std(0xffffff, 0.99, 0, { map: weaveTexture('#b7a794', '#a49480') }),
    rugGrey: std(0xffffff, 0.99, 0, { map: weaveTexture('#b9bcb8', '#a6aaa6') }), rugSage: std(0xffffff, 0.99, 0, { map: weaveTexture('#9aa592', '#88937f') }),
    rope: std(0xffffff, 0.92, 0, { map: weaveTexture('#cdbc9c', '#b8a683') }), cushionOut: std(0xe9e3d4, 0.92),
    art1: std(0xb9674a, 0.8), art2: std(0x58737a, 0.8), art3: std(0xd9b878, 0.8), artFrame: std(0x16171a, 0.5, 0.3),
    monitor: std(0x05080c, 0.15, 0.4, { emissive: 0x16304a, emissiveIntensity: 0.9, side: DS }),
    redM: std(0xc8261f, 0.5), yellow: std(0xe5b81f, 0.5), blue: std(0x2a62c9, 0.5), cushion: std(0xd9d0be, 0.95),
  };
  for (const k of ['rugWool', 'rugTaupe', 'rugGrey', 'rugSage', 'art1', 'art2', 'art3', 'artFrame', 'monitor', 'mirror']) overlayMat(MAT[k]);
  const warmMat = () => { const m = new THREE.MeshStandardMaterial({ color: 0x2a2118, emissive: 0xffc27a, emissiveIntensity: 3.8, roughness: 0.4 }); registerWarm(m); return m; };
  const lampWarm = warmMat();
  lampWarm.side = DS;
  const cyanMat = new THREE.MeshStandardMaterial({ color: 0x001418, emissive: 0x2cd8ff, emissiveIntensity: 3.5 });
  const evMat = new THREE.MeshStandardMaterial({ color: 0x001810, emissive: 0x3dffa0, emissiveIntensity: 2.4 });
  refs.cyanMat = cyanMat; refs.evRingMat = evMat;

  const b1 = new Batch(), b2 = new Batch(), b0 = new Batch(), bx = new Batch();

  // ---- Poly Haven GLTFs (each file loaded ONCE; clones share geometry/materials/textures) ----------
  const protos = {};
  await Promise.all(FURN.map((name) => new Promise((resolve) => {
    gltfLoader.load(`./models/furniture/${name}/${name}_1k.gltf`, (g) => {
      g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; if (o.material) o.material.envMapIntensity = 0.5; } });
      applyTextureQuality(g.scene);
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
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return applyTextureQuality(new THREE.CanvasTexture(cv));
  })();
  const glowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2);
  function glow(id, parent, x, y, z, size, color) {
    const m = new THREE.MeshBasicMaterial({ map: glowTex, color, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const mesh = new THREE.Mesh(glowGeo, m); mesh.scale.set(size, 1, size); mesh.position.set(x, y + 0.04, z); mesh.renderOrder = 2;
    parent.add(mesh); (refs.glows[id] ||= []).push({ mat: m, base: 0.5 }); return mesh;
  }

  // ---- clickable light fixtures (separate meshes so they glow with the room light) -----------------------------------
  const fixture = (parent, id, x, y, z, ry = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; g.userData.dev = id; pickables.push(g); parent.add(g); return g; };
  const meshIn = (g, geo, mat, x = 0, y = 0, z = 0, cast = false) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = cast; g.add(m); return m; };
  // linear brushed-brass pendant bar
  function linearPendant(parent, id, x, y, z, len = 1.8, ry = 0) {
    const g = fixture(parent, id, x, y, z, ry);
    meshIn(g, new RoundedBoxGeometry(len, 0.04, 0.07, 2, 0.015), MAT.brass);
    meshIn(g, new THREE.BoxGeometry(len - 0.08, 0.012, 0.035), lampWarm, 0, -0.026, 0);
    for (const sx of [-1, 1]) meshIn(g, new THREE.CylinderGeometry(0.005, 0.005, 1.0, 6), MAT.black, sx * (len / 2 - 0.1), 0.52, 0);
    return g;
  }
  // warm orb table lamp
  function orbLamp(parent, id, x, y, z) {
    const g = fixture(parent, id, x, y, z);
    meshIn(g, new THREE.CylinderGeometry(0.045, 0.06, 0.05, 16), MAT.bronze, 0, 0.025, 0);
    meshIn(g, new THREE.SphereGeometry(0.11, 18, 14), lampWarm, 0, 0.16, 0);
    return g;
  }
  // slim standing floor lamp with fabric drum (bedrooms)
  function stemLamp(parent, id, x, y, z) {
    const g = fixture(parent, id, x, y, z);
    meshIn(g, new THREE.CylinderGeometry(0.13, 0.15, 0.02, 20), MAT.charcoal, 0, 0.01, 0);
    meshIn(g, new THREE.CylinderGeometry(0.008, 0.008, 1.45, 6), MAT.bronze, 0, 0.74, 0);
    meshIn(g, new THREE.CylinderGeometry(0.14, 0.18, 0.3, 20, 1, true), lampWarm, 0, 1.55, 0);
    return g;
  }

  // ---- reusable modern furniture (local space: +Z = forward / facing, floor y = 0) ------------------------------------
  const wallArt = (b, x, y, z, w, h, facing, art) => { // facing: '+x' | '-x' | '+z' | '-z' (direction the picture faces)
    if (facing === '+x' || facing === '-x') { b.rbox(MAT.artFrame, 0.04, h + 0.05, w + 0.05, x, y, z, 0, 0.006); b.box(art, 0.046, h, w, x + (facing === '+x' ? 0.006 : -0.006), y, z); }
    else { b.rbox(MAT.artFrame, w + 0.05, h + 0.05, 0.04, x, y, z, 0, 0.006); b.box(art, w, h, 0.046, x, y, z + (facing === '+z' ? 0.006 : -0.006)); }
  };
  const rug = (b, mat, x, y, z, w, d, ry = 0) => { b.rbox(mat, w, 0.014, d, x, y + 0.019, z, ry, 0.006); };   // bottom at +1.2 cm, top at +2.6 cm: clear of the floor + polygonOffset
  function loungeChair(bb) {                                                    // sculptural barrel lounge chair
    bb.cyl(MAT.charcoal, 0.3, 0.04, 0, 0.02, 0, 28);
    bb.rbox(MAT.boucle, 0.66, 0.2, 0.62, 0, 0.3, 0.03, 0, 0.09);
    bb.rbox(MAT.boucle, 0.5, 0.1, 0.46, 0, 0.45, 0.07, 0, 0.05);
    bb.put(MAT.boucleDS, new THREE.CylinderGeometry(0.43, 0.43, 0.56, 30, 1, true, PI - 1.25, 2.5), 0, 0.57, 0.02);
    bb.put(MAT.boucle, new THREE.TorusGeometry(0.43, 0.04, 8, 24, 2.5).rotateX(PI / 2).rotateY(PI / 2 + 1.25 - 0.0), 0, 0.85, 0.02);
  }
  function platformBed(bb, w, d, o = {}) {                                       // headboard at local -Z, foot toward +Z
    const lin = o.linen || MAT.linen, throwM = o.throwM || MAT.linenTaupe;
    bb.rbox(MAT.charcoal, w - 0.1, 0.07, d - 0.12, 0, 0.035, 0, 0, 0.01);        // recessed shadow-gap plinth
    bb.rbox(o.frame || MAT.oak, w + 0.14, 0.2, d + 0.08, 0, 0.17, 0, 0, 0.03);  // oak platform
    bb.rbox(MAT.linen, w, 0.26, d - 0.1, 0, 0.4, 0.02, 0, 0.06);                // mattress
    bb.rbox(lin, w + 0.02, 0.08, d * 0.68, 0, 0.545, d * 0.14, 0, 0.035);       // layered duvet
    bb.rbox(throwM, w + 0.03, 0.045, 0.52, 0, 0.6, d * 0.2, 0, 0.02);           // folded throw
    for (const sx of [-1, 1]) {
      bb.put(MAT.white, new RoundedBoxGeometry(w * 0.4, 0.14, 0.4, 3, 0.06), sx * w * 0.23, 0.62, -d / 2 + 0.3, -0.12, 0, 0);
      bb.put(o.accent || MAT.linenGrey, new RoundedBoxGeometry(w * 0.34, 0.12, 0.3, 3, 0.05), sx * w * 0.2, 0.7, -d / 2 + 0.44, -0.5, 0, 0);
    }
    const hw = w + (o.wideHead || 0.5);
    bb.rbox(o.headMat || MAT.taupe, hw, 1.0, 0.12, 0, 0.68, -d / 2 - 0.08, 0, 0.04);  // wide upholstered headboard
    for (let i = 1; i < 6; i++) bb.box(MAT.black, 0.008, 0.9, 0.006, -hw / 2 + (hw / 6) * i, 0.68, -d / 2 - 0.016);
  }
  function floatNightstand(bb, mat = MAT.walnut) {
    bb.rbox(mat, 0.45, 0.22, 0.38, 0, 0.45, 0, 0, 0.02);
    bb.box(MAT.black, 0.4, 0.004, 0.004, 0, 0.46, 0.192);
    bb.rbox(MAT.bronze, 0.12, 0.012, 0.014, 0, 0.5, 0.196, 0, 0.004);
  }
  function tallWardrobe(bb, w, h, d, mat = MAT.oak, doors = 3) {
    bb.rbox(mat, w, h, d, 0, h / 2, 0, 0, 0.02);
    for (let i = 1; i < doors; i++) bb.box(MAT.black, 0.006, h - 0.1, 0.006, -w / 2 + (w / doors) * i, h / 2, d / 2 + 0.002);
    for (let i = 0; i < doors; i++) bb.rbox(MAT.bronze, 0.012, 0.5, 0.014, -w / 2 + (w / doors) * (i + 0.5) + 0.12, 1.1, d / 2 + 0.01, 0, 0.004);
  }
  function vase(bb, x, y, z, s = 1, mat = MAT.ceramic) { bb.sph(mat, 0.08 * s, x, y + 0.09 * s, z, 1, 1.25, 1); bb.cyl(mat, 0.03 * s, 0.12 * s, x, y + 0.2 * s, z, 12); }
  function books(bb, x, y, z, ry = 0) { bb.rbox(MAT.art3, 0.26, 0.04, 0.19, x, y + 0.02, z, ry, 0.005); bb.rbox(MAT.art2, 0.24, 0.035, 0.17, x, y + 0.058, z, ry + 0.2, 0.005); bb.rbox(MAT.cream, 0.22, 0.03, 0.16, x, y + 0.092, z, ry - 0.1, 0.005); }

  // ====================================================================================================
  // 1NP (floor y=0)  — Living 1.02 · Dining 1.03 · Kitchen 1.04 · Guest 1.06 · Bath · Covered terrace
  // ====================================================================================================
  const f1 = floors.Floor_1NP;
  // ---- 1.02 Living room (X 0.4..7.2, Z -10.2..-6.2): branded sofa on the full-height east wall, TV on the north (stair) wall,
  //      Tulikivi Siera soapstone stove in the west notch (X≈7.1, Z≈-8.7). Seating is angled so TV and fire are both in view.
  rug(b1, MAT.rugWool, 3.2, F1NP, -8.55, 4.4, 3.2);                                          // textured wool area rug
  B('modern_sofa.glb', f1, '1np', { x: 1.15, y: F1NP, z: -8.2, rotY: PI / 2, targetSize: 2.85 });   // back to the east wall, faces the room / fire
  B('vitra_eames.glb', f1, '1np', { x: 4.75, y: F1NP, z: -9.2, rotY: -0.62, targetSize: 0.75 });   // angled between TV and fireplace
  { // sleek architectural travertine & walnut low coffee table (replaces miniature sofa-set GLB)
    const ct = b1.at(3.15, F1NP, -8.35, 0);
    ct.rbox(MAT.travertine, 1.28, 0.055, 0.74, 0, 0.34, 0, 0, 0.014);
    ct.rbox(MAT.walnut, 0.96, 0.28, 0.50, 0, 0.16, 0, 0, 0.02);
    ct.rbox(MAT.bronze, 0.32, 0.02, 0.22, -0.22, 0.378, 0.05, 0.12, 0.004);
    ct.cyl(MAT.clay, 0.055, 0.14, -0.22, 0.45, 0.05, 18);
    books(b1, 3.35, F1NP + 0.37, -8.35, -0.18);
  }
  B('designer_floor_lamp.glb', f1, '1np', { x: 0.62, y: F1NP, z: -6.6, rotY: PI / 2, dev: 'living' });   // corner by the stairs
  b1.rbox(MAT.soak, 0.38, 0.62, 0.9, 0.3, 0.31, -9.85, 0, 0.02);                              // slim console / side table
  B('louispoulsen_ph.glb', f1, '1np', { x: 0.3, y: 0.62, z: -9.85, dev: 'living' });
  plant(f1, '1np', 3.1, F1NP, -10.0, 0.4, 1.3);                                              // by the big south sliding window
  plant(f1, '1np', 6.4, F1NP, -6.7, 1.2, 1.1);
  // walnut media console + LG OLED 55" on the NORTH living-room wall (faces south into the room, stair-facing wall)
  b1.rbox(MAT.walnut, 2.3, 0.42, 0.42, 3.2, 0.21, -6.43, 0, 0.02);
  for (const x of [2.4, 4.0]) b1.box(MAT.black, 0.004, 0.34, 0.36, x, 0.21, -6.43);
  {
    const tv = fixture(f1, 'tv', 3.2, 0.62, -6.27, PI);                                         // local +Z = screen facing (south)
    tv.userData.label = 'LG OLED 55"';
    const screenMat = new THREE.MeshStandardMaterial({ color: 0x05070a, roughness: 0.18, metalness: 0.2, emissive: 0x0b0e14, emissiveIntensity: 0.15 });
    if (registerScreen) registerScreen(screenMat);
    meshIn(tv, new RoundedBoxGeometry(1.24, 0.72, 0.035, 2, 0.012), MAT.black, 0, 0.55, 0.0, false);
    meshIn(tv, new THREE.PlaneGeometry(1.2, 0.68), overlayMat(screenMat), 0, 0.55, 0.025);
    meshIn(tv, new THREE.BoxGeometry(0.5, 0.012, 0.012), MAT.charcoal, 0, 0.17, 0.0);        // soundbar-style chin
    refs.tvScreen = screenMat;
  }
  books(b1, 4.1, 0.42, -6.43, 0.3); vase(b1, 2.3, 0.42, -6.5, 0.8, MAT.clay);
  // Tulikivi Siera soapstone stove (L-shaped wrap-around glass firebox faces the room) + animated flame / ember light
  B('tulikivi_siera.glb', f1, '1np', {
    x: 7.00, y: F1NP, z: -8.72, rotY: PI / 2, dev: 'fireplace',
    onLoaded: (w) => {
      const flame = new THREE.Group(); flame.name = 'Tulikivi_Flame'; flame.position.set(-0.04, 0.56, -0.06);
      const fm = (c, op) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const tongue = (r, h, c, op, x, z) => { const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8, 1, true), fm(c, op)); m.position.set(x, h / 2, z); m.userData.h = h; m.userData.ph = x * 17 + z * 31; flame.add(m); };
      tongue(0.075, 0.3, 0xff5a12, 0.85, 0, 0); tongue(0.055, 0.22, 0xffa530, 0.9, 0.07, 0.03); tongue(0.05, 0.2, 0xffb83c, 0.9, -0.07, -0.02); tongue(0.032, 0.14, 0xffe08a, 0.95, 0.01, 0.05);
      const emb = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.03, 0.22), new THREE.MeshStandardMaterial({ color: 0x1a0a04, emissive: 0xff4a10, emissiveIntensity: 3.2 }));
      emb.position.y = 0.012; flame.add(emb);
      w.add(flame); refs.flame = flame;
    },
  });
  glow('living', f1, 3.2, F1NP, -8.6, 7.5, 0xffb563); glow('fireplace', f1, 6.1, F1NP, -8.7, 3.0, 0xff7a30);
  // branded FLOS IC sconces on the full-height east wall (x≈0): living + hall side
  B('flos_ic_wall.glb', f1, '1np', { x: 0.08, y: 1.55, z: -7.45, rotY: PI / 2 });
  B('flos_ic_wall.glb', f1, '1np', { x: 0.08, y: 1.55, z: -3.3, rotY: PI / 2 });
  // minimalist framed art on the full-height east wall (x≈0)
  wallArt(b1, 0.06, 1.65, -9.35, 1.0, 0.85, '+x', MAT.art1); wallArt(b1, 0.06, 1.65, -5.1, 0.7, 0.85, '+x', MAT.art3);

  // ---- 1.03 Dining: Minotti Linha table + Fynn chairs (one GLB), FLOS pendant hung over it ---------------------------------
  const DX = 9.5, DZ = -6.2;
  B('minotti_dining.glb', f1, '1np', { x: DX, y: F1NP, z: DZ, rotY: 0, targetSize: 2.4 });
  rug(b1, MAT.rugGrey, DX, F1NP, DZ, 3.3, 2.5);
  B('flos_pendant.glb', f1, '1np', { x: DX, y: 1.45, z: DZ, dev: 'dining' });
  b1.cyl(MAT.black, 0.004, 1.2, DX, 2.05, DZ, 6);                                              // suspension cord to the ceiling
  glow('dining', f1, DX, F1NP, DZ, 4.6, 0xffb86b);

  // ---- 1.04 Kitchen (X 7.5..11.2, Z -3.8..-0.7): U-shaped gallery, ~2.3 m open walkable centre -------------------
  {
    const k = b1;
    // East wall (against stair wall): full-height smoked-oak bank — double oven, integrated fridge/freezer, coffee niche
    k.rbox(MAT.soak, 0.63, 2.42, 1.44, 7.865, 1.21, -2.9, 0, 0.012);                          // fridge + oven columns
    k.rbox(MAT.soak, 0.3, 2.42, 0.9, 7.7, 1.21, -1.73, 0, 0.012);                              // coffee-niche back
    k.rbox(MAT.soak, 0.63, 0.62, 0.9, 7.865, 0.31, -1.73, 0, 0.012); k.rbox(MAT.soak, 0.63, 0.84, 0.9, 7.865, 2.0, -1.73, 0, 0.012);
    const fx = 8.185;
    k.rbox(MAT.cash, 0.02, 1.32, 0.72, fx, 1.45, -3.2, 0, 0.006); k.rbox(MAT.cash, 0.02, 0.84, 0.72, fx, 0.45, -3.2, 0, 0.006); k.rbox(MAT.cash, 0.02, 0.3, 0.72, fx, 2.26, -3.2, 0, 0.006);   // integrated fridge / freezer
    k.rbox(MAT.steel, 0.025, 0.7, 0.02, fx + 0.01, 1.4, -2.92, 0, 0.006); k.rbox(MAT.steel, 0.025, 0.5, 0.02, fx + 0.01, 0.55, -2.92, 0, 0.006);
    k.rbox(MAT.black, 0.025, 0.46, 0.62, fx, 1.2, -2.5, 0, 0.01); k.rbox(MAT.black, 0.025, 0.46, 0.62, fx, 1.7, -2.5, 0, 0.01);   // matte-black double oven
    k.rbox(MAT.steel, 0.03, 0.02, 0.5, fx + 0.015, 1.42, -2.5, 0, 0.006); k.rbox(MAT.steel, 0.03, 0.02, 0.5, fx + 0.015, 1.92, -2.5, 0, 0.006);
    k.rbox(MAT.cash, 0.02, 0.62, 0.62, fx, 0.31, -2.5, 0, 0.006); k.rbox(MAT.cash, 0.02, 0.4, 0.62, fx, 2.2, -2.5, 0, 0.006);
    k.rbox(MAT.cash, 0.02, 0.62, 0.74, fx, 0.31, -1.74, 0, 0.006); k.rbox(MAT.cash, 0.02, 0.8, 0.74, fx, 2.0, -1.74, 0, 0.006);
    k.box(MAT.composite, 0.012, 0.96, 0.86, 7.87, 1.1, -1.73);                                  // recessed coffee niche (dark back)
    // North wall (under window): base cabinets 0.90 + honed light travertine/quartz top, undermount black composite sink, brass swan-neck tap
    k.rbox(MAT.cash, 2.87, 0.84, 0.6, 9.615, 0.44, -1.35, 0, 0.012);
    k.box(MAT.black, 2.8, 0.06, 0.02, 9.615, 0.03, -1.645);
    for (let i = 1; i < 5; i++) k.box(MAT.black, 0.006, 0.76, 0.006, 8.18 + i * 0.574, 0.46, -1.653);
    k.box(MAT.black, 2.8, 0.012, 0.012, 9.615, 0.84, -1.651);
    k.rbox(MAT.travertine, 2.9, 0.04, 0.62, 9.62, 0.9, -1.35, 0, 0.008);
    k.rbox(MAT.composite, 0.56, 0.016, 0.4, 9.4, 0.925, -1.42, 0, 0.006);                     // undermount sink (black composite)
    k.rbox(MAT.black, 0.5, 0.004, 0.34, 9.4, 0.935, -1.42, 0, 0.002);
    k.cyl(MAT.brass, 0.02, 0.05, 9.4, 0.945, -1.14, 14);
    k.put(MAT.brass, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.3, 0), new THREE.Vector3(0, 0.42, -0.08), new THREE.Vector3(0, 0.37, -0.2), new THREE.Vector3(0, 0.3, -0.23)]), 18, 0.011, 8), 9.4, 0.95, -1.14);
    // West wall: base cabinets flank the branded Miele range / oven (integrated, centred on Z -2.85), concealed uppers with warm LED strip
    for (const [zc, len] of [[-3.665, 0.73], [-2.025, 0.75]]) {
      k.rbox(MAT.cash, 0.6, 0.84, len, 10.75, 0.44, zc, 0, 0.012);
      k.rbox(MAT.travertine, 0.66, 0.04, len + 0.02, 10.73, 0.9, zc, 0, 0.008);
    }
    for (const z of [-3.33, -2.37]) k.box(MAT.black, 0.6, 0.86, 0.006, 10.75, 0.44, z);        // slim shadow gaps beside the range
    B('miele_oven.glb', f1, '1np', { x: 10.72, y: F1NP, z: -2.85, rotY: -PI / 2 });
    k.rbox(MAT.soak, 0.34, 0.7, 2.38, 10.88, 1.8, -2.84, 0, 0.012);                            // concealed upper cabinetry
    for (let i = 1; i < 4; i++) k.box(MAT.black, 0.006, 0.62, 0.006, 10.7, 1.8, -4.02 + i * 0.6);
    const strip = fixture(f1, 'kitchen', 10.67, 1.445, -2.84);                                 // warm under-cabinet LED strip
    meshIn(strip, new THREE.BoxGeometry(0.03, 0.012, 2.3), lampWarm);
    const strip2 = fixture(f1, 'kitchen', 9.6, 0.1, -1.7);                                     // toe-kick LED
    meshIn(strip2, new THREE.BoxGeometry(2.6, 0.01, 0.012), lampWarm);
  }
  B('espresso_machine.glb', f1, '1np', { x: 8.75, y: 0.92, z: -1.38, rotY: PI, targetSize: 0.4 });   // on the north counter (top at y 0.92)
  glow('kitchen', f1, 9.5, F1NP, -2.6, 4.2, 0xffc982);

  // ---- 1.06 Guest bedroom (X 0.4..3.5, Z -5.5..-1.0) ----------------------------------------------------------------
  platformBed(b1.at(1.5, F1NP, -4.89, 0), 1.6, 2.0, { throwM: MAT.linenTaupe, headMat: MAT.taupe, wideHead: 0.6 });   // headboard on the south partition
  floatNightstand(b1.at(0.3, F1NP, -5.72, 0)); floatNightstand(b1.at(2.7, F1NP, -5.72, 0));
  orbLamp(f1, 'guest', 0.3, 0.56, -5.72); orbLamp(f1, 'guest', 2.7, 0.56, -5.72);
  tallWardrobe(b1.at(3.0, F1NP, -1.9, -PI / 2), 1.5, 2.1, 0.55, MAT.oak, 3);                 // slim modern wardrobe on the west partition
  rug(b1, MAT.rugTaupe, 1.5, F1NP, -4.3, 2.7, 2.1);
  wallArt(b1, 0.8, 1.7, -1.08, 0.5, 0.7, '-z', MAT.art3);   // on the full-height north wall (partitions are cut low in the cutaway views)
  b1.rbox(MAT.oak, 1.0, 0.05, 0.4, 0.55, 0.45, -1.5, 0, 0.02); b1.cyl(MAT.charcoal, 0.015, 0.45, 0.2, 0.22, -1.5, 8);   // slim window bench
  glow('guest', f1, 1.6, F1NP, -3.2, 4.2, 0xffae5e);

  // ---- 1NP bathroom: floating vanity + round backlit mirror ----------------------------------------------------------
  b1.rbox(MAT.walnut, 1.0, 0.4, 0.45, 4.2, 0.62, -1.3, 0, 0.02); b1.rbox(MAT.travertine, 1.05, 0.03, 0.5, 4.2, 0.835, -1.3, 0, 0.01);
  // the round mirror used to hang in the narrow north window -> now on the solid full-height east wall (x≈0), clear of every window
  b1.put(MAT.mirror, new THREE.CylinderGeometry(0.34, 0.34, 0.015, 36), 0.06, 1.55, -2.0, 0, 0, PI / 2);
  b1.put(MAT.brass, new THREE.TorusGeometry(0.345, 0.008, 6, 40), 0.06, 1.55, -2.0, 0, PI / 2, 0);

  // ---- Covered terrace & patio: teak-and-rope outdoor lounge + outdoor dining (GLB placeholders hidden) ----------------
  {
    const t = b1.at(9.6, F1NP, -9.35, PI);                                                       // lounge sofa faces south, back to the glass wall
    for (const sx of [-1, 1]) { t.rbox(MAT.teak, 0.08, 0.5, 0.95, sx * 1.1, 0.25, 0, 0, 0.02); }
    t.rbox(MAT.teak, 2.3, 0.14, 0.9, 0, 0.27, 0, 0, 0.02); t.rbox(MAT.teak, 2.3, 0.4, 0.08, 0, 0.5, -0.42, 0, 0.02);
    for (const x of [-0.55, 0.55]) { t.rbox(MAT.cushionOut, 1.05, 0.16, 0.82, x, 0.42, 0.03, 0, 0.06); t.put(MAT.cushionOut, new RoundedBoxGeometry(1.0, 0.34, 0.16, 3, 0.07), x, 0.65, -0.33, -0.2, 0, 0); }
    const ct = b1.at(9.6, F1NP, -10.55, 0);
    ct.cyl(MAT.teak, 0.42, 0.04, 0, 0.38, 0, 32); ct.cyl(MAT.rope, 0.3, 0.3, 0, 0.19, 0, 24); ct.cyl(MAT.teak, 0.36, 0.03, 0, 0.02, 0, 32);
    for (const sx of [-1, 1]) {                                                                  // two rope lounge chairs
      const c = b1.at(9.6 + sx * 1.55, F1NP, -10.55, sx > 0 ? -PI / 2 : PI / 2);
      c.rbox(MAT.teak, 0.7, 0.1, 0.7, 0, 0.3, 0, 0, 0.02); c.rbox(MAT.rope, 0.66, 0.16, 0.66, 0, 0.4, 0.02, 0, 0.06); c.rbox(MAT.rope, 0.66, 0.4, 0.1, 0, 0.62, -0.3, 0, 0.05);
      for (const [x, z] of [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]]) c.cyl(MAT.teak, 0.025, 0.25, x, 0.125, z, 8);
    }
    rug(b1, MAT.rugGrey, 9.6, F1NP, -10.0, 4.0, 2.7);
  }
  plant(f1, '1np', 11.0, F1NP, -9.0, 0.5, 1.15);

  // ====================================================================================================
  // 2NP (y=3.1) — Master 37.5 m² (2.04) · Bedroom 2.02 · Study 2.03 · Luxury bath 2.06
  // ====================================================================================================
  const f2 = floors.Floor_2NP;
  // ---- 2.04 Master suite (X 7.45..11.85, Z -11.55..-1.05): FULL European King (2.10 x 2.24 m), headboard DEAD FLUSH against West wall X=7.45 ----
  platformBed(b2.at(8.62, F2NP, -6.5, PI / 2), 2.10, 2.24, { throwM: MAT.linenTaupe, headMat: MAT.linen, wideHead: 1.4, headH: 1.24 });
  floatNightstand(b2.at(7.72, F2NP, -8.10, PI / 2), MAT.walnut); floatNightstand(b2.at(7.72, F2NP, -4.90, PI / 2), MAT.walnut);
  B('louispoulsen_ph.glb', f2, '2np', { x: 7.72, y: F2NP + 0.56, z: -8.10, dev: 'master' }); B('louispoulsen_ph.glb', f2, '2np', { x: 7.72, y: F2NP + 0.56, z: -4.90, dev: 'master' });
  rug(b2, MAT.rugWool, 9.0, F2NP, -6.5, 3.8, 3.2);
  // reading lounge chair + side table by the 3 continuous West windows
  loungeChair(b2.at(11.0, F2NP, -9.0, PI * 0.5 + 0.35)); b2.cyl(MAT.bronze, 0.2, 0.03, 11.35, F2NP + 0.5, -8.0, 28); b2.cyl(MAT.charcoal, 0.02, 0.5, 11.35, F2NP + 0.25, -8.0, 8);
  // sleek low knee-wall credenza under the 35-deg north roof slope (height 0.78m -> ZERO roof protrusion!)
  {
    const w = b2.at(9.5, F2NP, -1.55, PI);
    w.rbox(MAT.walnut, 2.9, 0.72, 0.52, 0, 0.38, 0, 0, 0.018);
    w.rbox(MAT.travertine, 2.94, 0.035, 0.55, 0, 0.76, 0, 0, 0.01);
    for (const x of [-0.95, 0, 0.95]) w.rbox(MAT.bronze, 0.26, 0.016, 0.02, x, 0.56, 0.27, 0, 0.004);
  }
  stemLamp(f2, 'master', 11.15, F2NP, -4.6);
  glow('master', f2, 9.6, F2NP, -6.8, 7.5, 0xffb86b);
  // ---- 2.02 Bedroom 2: full Queen platform bed (1.80 x 2.15 m), headboard DEAD FLUSH against East partition X=3.58 ----
  platformBed(b2.at(2.46, F2NP, -8.8, -PI / 2), 1.80, 2.15, { throwM: MAT.sage, headMat: MAT.taupe, wideHead: 0.9 });
  floatNightstand(b2.at(3.32, F2NP, -7.55, -PI / 2)); B('louispoulsen_ph.glb', f2, '2np', { x: 3.32, y: F2NP + 0.56, z: -7.55, dev: 'bedroom2' });
  floatNightstand(b2.at(3.32, F2NP, -10.05, -PI / 2));
  rug(b2, MAT.rugSage, 2.1, F2NP, -8.8, 2.8, 2.4);
  tallWardrobe(b2.at(0.3, F2NP, -7.0, PI / 2), 1.3, 2.1, 0.5, MAT.oak, 3);
  glow('bedroom2', f2, 1.6, F2NP, -8.6, 4.2, 0xffb060);
  // ---- 2.03 Study / kids: floating oak desk, curved monitor, desk_lamp_arm_01, ergonomic chair ----------------------------
  {
    const dy = F2NP + 0.76;
    b2.rbox(MAT.oak, 1.7, 0.04, 0.7, 5.6, dy, -11.1, 0, 0.012);
    b2.rbox(MAT.charcoal, 0.04, 0.74, 0.6, 4.85, F2NP + 0.37, -11.1, 0, 0.008); b2.rbox(MAT.charcoal, 0.04, 0.74, 0.6, 6.35, F2NP + 0.37, -11.1, 0, 0.008);
    b2.put(MAT.monitor, new THREE.CylinderGeometry(1.6, 1.6, 0.36, 36, 1, true, PI - 0.3, 0.6), 5.6, dy + 0.4, -11.2 + 1.6);       // curved monitor panel
    b2.box(MAT.black, 0.05, 0.22, 0.05, 5.6, dy + 0.13, -11.2); b2.rbox(MAT.charcoal, 0.3, 0.012, 0.2, 5.6, dy + 0.026, -11.2, 0, 0.004);
    b2.rbox(MAT.charcoal, 0.42, 0.015, 0.14, 5.55, dy + 0.03, -10.9, 0, 0.005);                                                          // keyboard
    place('desk_lamp_arm_01', f2, 6.2, dy, -11.15, 0.2, 1, 'study');
    B('vitra_office.glb', f2, '2np', { x: 5.6, y: F2NP, z: -10.35, rotY: PI, targetSize: 0.95 });                             // Vitra aluminium chair faces the desk
    for (const y of [1.3, 1.75]) b2.rbox(MAT.oak, 1.3, 0.035, 0.28, 5.0, F2NP + y, -11.35, 0, 0.01);                                      // floating oak shelves
    books(b2, 4.6, F2NP + 1.335, -11.35); books(b2, 5.4, F2NP + 1.785, -11.35, 0.3); vase(b2, 5.35, F2NP + 1.335, -11.35, 0.7, MAT.clay);
    plant(f2, '2np', 7.1, F2NP, -10.8, 0, 1.15);
    rug(b2, MAT.rugGrey, 5.6, F2NP, -9.3, 2.4, 1.8);
    glow('study', f2, 5.5, F2NP, -9.2, 4.0, 0xffc478);
  }
  // ---- 2.06 Bathroom: freestanding tub / vanity / tiles stay in the GLB; add backlit round vanity mirrors + soft spa lighting ----
  // (the GLB vanity already carries the round backlit mirror + warm halo, so only soft spa toe-lighting and decor are added here)
  b2.rbox(MAT.travertine, 0.3, 0.06, 0.12, 1.65, F2NP + 0.9, -2.3, 0, 0.01);
  const spa = fixture(f2, 'bath2np', 1.2, F2NP + 0.03, -3.05); meshIn(spa, new THREE.BoxGeometry(1.5, 0.016, 0.02), lampWarm);       // soft warm toe-light along the tub
  const spa2 = fixture(f2, 'bath2np', 1.2, F2NP + 0.03, -4.82); meshIn(spa2, new THREE.BoxGeometry(1.5, 0.016, 0.02), lampWarm);
  b2.cyl(MAT.charcoal, 0.15, 0.02, 2.95, F2NP + 2.1, -4.6, 24);
  B('freestanding_tub.glb', f2, '2np', { x: 1.2, y: F2NP + 0.01, z: -3.9, rotY: PI / 2, targetSize: 1.75 });   // replaces the GLB's built-in tub
  plant(f2, '2np', 2.95, F2NP + 0.01, -3.0, 0.7, 1.0);
  glow('bath2np', f2, 1.6, F2NP, -3.6, 4.0, 0xffd9aa);

  // ====================================================================================================
  // 1PP (y=-2.7) — Entrance · Wellness · Bath · Garage 82.7 m² · Laundry · (Tech rooms: tech_room.js)
  // ====================================================================================================
  const f0 = floors.Floor_1PP;
  b0.rbox(MAT.oak, 1.4, 0.04, 0.35, 9.6, F1PP + 0.85, -1.3, 0, 0.012); b0.rbox(MAT.charcoal, 0.04, 0.82, 0.3, 8.95, F1PP + 0.42, -1.3, 0, 0.008); b0.rbox(MAT.charcoal, 0.04, 0.82, 0.3, 10.25, F1PP + 0.42, -1.3, 0, 0.008);
  b0.put(MAT.mirror, new THREE.CylinderGeometry(0.5, 0.5, 0.02, 40), 9.6, F1PP + 1.65, -1.08, PI / 2); b0.rbox(MAT.oak, 1.2, 0.45, 0.4, 8.7, F1PP + 0.225, -5.9, 0, 0.02);
  plant(f0, '1pp', 10.7, F1PP, -1.5, 0, 1.1); plant(f0, '1pp', 7.9, F1PP, -1.6, 1.4, 0.95);
  B('flos_ic_wall.glb', f0, '1pp', { x: 8.0, y: F1PP + 1.55, z: -6.18, rotY: 0 });                      // hallway sconce on the full-height back wall
  rug(b0, MAT.rugWool, 9.4, F1PP, -3.0, 2.0, 2.8);
  { const p = fixture(f0, 'entrance', 9.5, F1PP + 2.3, -2.8); meshIn(p, new THREE.SphereGeometry(0.2, 22, 16), lampWarm); meshIn(p, new THREE.CylinderGeometry(0.005, 0.005, 0.4, 6), MAT.black, 0, 0.2, 0); }
  glow('entrance', f0, 9.4, F1PP, -3.0, 5.0, 0xffb463);
  // wellness / spa room (X 0.2..3.3): Cedar sauna + spa relaxation zone are built in tech_room.js (buildSpaSauna)
  // bathroom 1PP
  b0.rbox(MAT.white, 0.4, 0.4, 0.6, 4.2, F1PP + 0.2, -1.5, 0, 0.03); b0.rbox(MAT.walnut, 0.8, 0.5, 0.4, 4.2, F1PP + 0.55, -4.3, 0, 0.02); b0.rbox(MAT.travertine, 0.85, 0.03, 0.45, 4.2, F1PP + 0.82, -4.3, 0, 0.01);
  // laundry / storage 1
  for (const x of [9.9, 10.7]) { b0.rbox(MAT.white, 0.6, 0.85, 0.6, x, F1PP + 0.425, -5.8, 0, 0.02); b0.cylR(MAT.steel, 0.2, 0.03, x, F1PP + 0.45, -5.49, 18, PI / 2); }
  b0.rbox(MAT.oak, 1.6, 0.04, 0.35, 8.6, F1PP + 1.2, -6.0, 0, 0.01); b0.rbox(MAT.oak, 1.6, 0.04, 0.35, 8.6, F1PP + 1.7, -6.0, 0, 0.01);
  // garage 82.7 m²: workbench + tidy matte-black tool/storage rack, EV wallbox with coiled cable, charging ring (CAME door: buildGarageDoor)
  b0.rbox(MAT.oak, 0.7, 0.05, 2.6, 9.95, F1PP + 0.92, 5.8, 0, 0.01); b0.rbox(MAT.charcoal, 0.62, 0.88, 2.5, 9.95, F1PP + 0.44, 5.8, 0, 0.015);
  b0.rbox(MAT.black, 0.03, 0.9, 2.1, 9.59, F1PP + 1.6, 5.8, 0, 0.005);                                    // matte-black perforated tool wall
  for (let i = 0; i < 7; i++) { b0.rbox(MAT.steel, 0.05, 0.03, 0.22 + (i % 3) * 0.06, 9.63, F1PP + 1.3 + (i % 2) * 0.4 + 0.1, 4.95 + i * 0.28, 0, 0.005); }
  for (let i = 0; i < 3; i++) b0.rbox(MAT.black, 0.5, 0.03, 2.2, 9.9, F1PP + 0.4 + i * 0.55, 2.6, 0, 0.008);
  for (const z of [1.5, 3.7]) for (const dy of [0.7, 1.8]) b0.rbox(MAT.black, 0.04, dy, 0.04, 10.1, F1PP + dy / 2, z, 0, 0.005);
  for (const [z, c] of [[2.0, MAT.blue], [2.6, MAT.yellow], [3.2, MAT.redM]]) b0.rbox(c, 0.32, 0.3, 0.45, 9.9, F1PP + 0.58 + 0.55, z, 0, 0.03);
  const wb = new THREE.Group(); wb.position.set(15.45, F1PP + 1.3, 3.4); wb.userData.dev = 'ev'; pickables.push(wb); f0.add(wb);
  wb.add(new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.44, 0.26, 3, 0.03), MAT.white));
  const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.012, 8, 28), evMat); ring1.rotation.y = PI / 2; ring1.position.x = -0.06; wb.add(ring1);
  { // coiled charging cable: helix of 5 turns hanging below the wallbox
    const pts = []; for (let i = 0; i <= 120; i++) { const t = i / 120, a = t * PI * 2 * 5; pts.push(new THREE.Vector3(-0.1 - 0.06 * Math.sin(a), -0.28 - t * 0.0 - Math.cos(a) * 0.06 - t * 0.28 + 0.06, 0.02 + t * 0.2)); }
    const coil = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 120, 0.011, 6), MAT.black); wb.add(coil);
    const holster = new THREE.Mesh(new RoundedBoxGeometry(0.08, 0.14, 0.1, 2, 0.02), MAT.charcoal); holster.position.set(-0.07, -0.34, 0.12); wb.add(holster);
  }
  const evRing = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.012, 8, 64).rotateX(PI / 2), evMat); evRing.position.set(12.50, F1PP + 0.018, 3.65); evRing.scale.set(0.8, 1, 1.9); evRing.userData.dev = 'ev';
  f0.add(evRing); pickables.push(evRing); refs.evRing = evRing;
  glow('garage', f0, 12.6, F1PP, 3.5, 9.0, 0xffe0b2);
  glow('tech', f0, 13.5, F1PP, -5.2, 4.5, 0x9fc8ff);

  // ====================================================================================================
  // Exterior: green-roof spa loungers, jacuzzi jets, south patio dining
  // ====================================================================================================
  // Green-roof sun deck: Jacuzzi 5-jet GLB in the recessed pit (X 13.05..15.15, Z -3.15..-1.05) with an animated warm-blue water
  // surface + soft underwater glow. All of it is parented to Group_GreenRoof so it hides with the roof in the 1PP cutaway.
  const roof = floors.Group_GreenRoof || scene;
  const JX = 14.0, JZ = -2.1, JY = 0.20;
  // Freestanding above-ground Jacuzzi J-355 Outdoor Spa (2.20 x 2.20 x 0.94 m): thermo-cedar slatted cabinet, anthracite pilasters, pearl acrylic rim
  const tub = new THREE.Group(); tub.name = 'Jacuzzi_J355'; tub.position.set(JX, JY, JZ); tub.userData.dev = 'jacuzzi'; tub.userData.brand = 'Jacuzzi J-355 Outdoor Spa';
  {
    const bj = new Batch();
    const cedar = std(0xffffff, 0.72, 0, { map: oakTexture('#6b4a30', '#4a311e', '#8a6444', 1) });
    const anth = std(0x2c2f33, 0.35, 0.7), pearl = std(0xf4f6f6, 0.16, 0.05, { envMapIntensity: 0.9 }), shell = std(0xdfeaee, 0.2, 0.05);
    const led = new THREE.MeshStandardMaterial({ color: 0x2a1c0c, emissive: 0xffb45e, emissiveIntensity: 2.6 }); registerWarm(led);
    bj.box(MAT.black, 2.04, 0.1, 2.04, 0, 0.05, 0);                                                   // plinth shadow gap
    for (let i = 0; i < 11; i++) {                                                                     // horizontal cedar slats on all 4 sides
      const y = 0.12 + i * 0.066;
      for (const sd of [-1, 1]) { bj.rbox(cedar, 1.86, 0.054, 0.05, 0, y, sd * 1.075, 0, 0.012); bj.rbox(cedar, 0.05, 0.054, 1.86, sd * 1.075, y, 0, 0, 0.012); }
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      bj.rbox(anth, 0.17, 0.86, 0.17, sx * 1.015, 0.43, sz * 1.015, 0, 0.02);                          // corner pilaster
      bj.box(led, 0.012, 0.6, 0.012, sx * 1.1, 0.43, sz * 1.02);                      // warm LED accent strip
    }
    // sculpted rounded pearl rim (thick, beveled) + recessed basin
    for (const sd of [-1, 1]) { bj.rbox(pearl, 2.2, 0.1, 0.2, 0, 0.89, sd * 1.0, 0, 0.045); bj.rbox(pearl, 0.2, 0.1, 1.8, sd * 1.0, 0.89, 0, 0, 0.045); }
    bj.box(shell, 1.8, 0.02, 1.8, 0, 0.3, 0);                                                          // basin floor
    for (const sd of [-1, 1]) { bj.box(shell, 1.8, 0.62, 0.02, 0, 0.6, sd * 0.9); bj.box(shell, 0.02, 0.62, 1.8, sd * 0.9, 0.6, 0); }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      bj.rbox(shell, 0.66, 0.34, 0.66, sx * 0.57, 0.47, sz * 0.57, 0, 0.12);                            // corner lounge seat
    }
    bj.finish(tub, false);
  }
  {
    const pillow = std(0x3a3d42, 0.8), chrome = std(0xdfe3e6, 0.12, 1), glass = std(0x0c1014, 0.2, 0.2);
    // (headrest pillows are simple dark rounded blocks on the rim, one per corner seat)
    const bp = new Batch();
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) bp.rbox(pillow, 0.3, 0.12, 0.12, sx * 0.6, 0.97, sz * 0.86, 0, 0.04);
    // chrome jets on the basin walls
    for (const sd of [-1, 1]) for (let i = -2; i <= 2; i++) { bp.cylR(chrome, 0.026, 0.02, i * 0.28, 0.5, sd * 0.89, 12, PI / 2); bp.cylR(chrome, 0.026, 0.02, sd * 0.89, 0.62, i * 0.28, 12, 0, 0, PI / 2); }
    bp.rbox(glass, 0.26, 0.012, 0.14, 0.0, 0.945, 1.02, 0, 0.004);                                       // digital touch keypad on the rim
    bp.box(cyanMat, 0.16, 0.004, 0.03, 0.0, 0.953, 1.02);
    bp.finish(tub, false);
  }
  roof.add(tub); pickables.push(tub);
  {  // 2-tier thermo-cedar entry steps on the west (deck approach) side
    const bs = new Batch();
    const cedar2 = std(0xffffff, 0.72, 0, { map: oakTexture('#6b4a30', '#4a311e', '#8a6444', 1) });
    bs.rbox(cedar2, 0.5, 0.26, 1.2, 12.65, JY + 0.13, JZ, 0, 0.015);
    bs.rbox(cedar2, 0.46, 0.52, 1.0, 12.65 + 0.2, JY + 0.26, JZ, 0, 0.015);
    for (let i = 0; i < 4; i++) bs.box(MAT.black, 0.5, 0.006, 0.006, 12.4 + 0.0, JY + 0.1, JZ - 0.45 + i * 0.3);
    bs.finish(roof, false);
  }
  const rip = canvasTex(256, (g, sz) => {
    g.fillStyle = '#7fd8ff'; g.fillRect(0, 0, sz, sz); g.lineCap = 'round';
    for (let i = 0; i < 70; i++) { const x = rnd(0, sz), y = rnd(0, sz), r = rnd(6, 26); g.strokeStyle = Math.random() < 0.5 ? '#d9f6ff' : '#3d9fd1'; g.globalAlpha = rnd(0.2, 0.55); g.lineWidth = rnd(1, 2.5); wrapDraw(sz, x, y, r, (px, py) => { g.beginPath(); g.arc(px, py, r, rnd(0, 6), rnd(0, 6) + 2.2); g.stroke(); }); }
    g.globalAlpha = 1;
  }, 2.2, true, 4);
  const jacWater = new THREE.Mesh(new THREE.PlaneGeometry(1.76, 1.76).rotateX(-PI / 2),
    new THREE.MeshBasicMaterial({ map: rip, color: 0x4fb7e8, transparent: true, opacity: 0.86, depthWrite: false }));
  jacWater.position.set(JX, JY + 0.82, JZ); jacWater.renderOrder = 2; jacWater.userData.dev = 'jacuzzi'; roof.add(jacWater); pickables.push(jacWater); refs.jacWater = jacWater;
  const jacGlow = new THREE.Mesh(new THREE.CircleGeometry(0.8, 32).rotateX(-PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x42e8ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  jacGlow.position.set(JX, JY + 0.48, JZ); jacGlow.renderOrder = 1; roof.add(jacGlow); refs.jacGlow = jacGlow;
  const jacuzziRing = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.012, 6, 40).rotateX(PI / 2), cyanMat); jacuzziRing.position.set(JX, JY + 0.83, JZ);
  jacuzziRing.userData.dev = 'jacuzzi'; roof.add(jacuzziRing); pickables.push(jacuzziRing); refs.jacuzziRing = jacuzziRing;
  glow('jacuzzi', roof, JX, 0.2, JZ, 5.0, 0x42e8ff);
  // two branded spa loungers on the sun deck
  B('spa_lounger.glb', roof, 'exterior', { x: 12.9, y: 0.22, z: 1.2, rotY: 0, targetSize: 1.95 });
  B('spa_lounger.glb', roof, 'exterior', { x: 13.9, y: 0.22, z: 1.2, rotY: 0, targetSize: 1.95 });
  // continuous sedum / moss green roof: clean pale-gravel perimeter strips along the parapet (the old chequerboard patches are hidden)
  {
    const gravelTex = canvasTex(256, (g, sz) => { g.fillStyle = '#b9b3a6'; g.fillRect(0, 0, sz, sz); for (let i = 0; i < 1400; i++) { g.fillStyle = ['#d3cdc0', '#9a948a', '#c4bdae', '#8a857c'][(Math.random() * 4) | 0]; g.globalAlpha = rnd(0.5, 0.95); g.beginPath(); g.arc(rnd(0, sz), rnd(0, sz), rnd(1, 3.2), 0, 6.283); g.fill(); } g.globalAlpha = 1; }, 6, true, 4);
    const gravel = std(0xffffff, 0.98, 0, { map: gravelTex });
    const gg = [];
    const strip = (x0, x1, z0, z1) => { const q = new THREE.BoxGeometry(x1 - x0, 0.05, z1 - z0); q.translate((x0 + x1) / 2, 0.19, (z0 + z1) / 2); gg.push(q); };
    strip(8.05, 15.65, 7.05, 7.45); strip(8.05, 15.65, -9.0, -8.6); strip(8.05, 8.45, -8.6, 7.05); strip(15.25, 15.65, -8.6, 7.05);
    const gm = new THREE.Mesh(mergeSafe(gg), gravel); gm.receiveShadow = true; gm.userData.floorTag = 'exterior'; roof.add(gm);
  }
  glow('pool', scene, 16.0, -0.05, -13.2, 11.0, 0x2cd8ff);
  // south patio: round teak outdoor dining table + 4 rope-seat chairs
  bx.cyl(MAT.teak, 0.7, 0.05, 4.2, 0.75, -13.8, 40); bx.cyl(MAT.charcoal, 0.07, 0.72, 4.2, 0.36, -13.8, 12); bx.cyl(MAT.charcoal, 0.3, 0.03, 4.2, 0.015, -13.8, 24);
  for (let i = 0; i < 4; i++) {
    const a = i * PI / 2 + 0.4, c = bx.at(4.2 + Math.sin(a) * 1.05, -0.05, -13.8 + Math.cos(a) * 1.05, a + PI);
    for (const [x, z] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) c.cyl(MAT.teak, 0.02, 0.45, x, 0.225, z, 8);
    c.rbox(MAT.teak, 0.46, 0.04, 0.46, 0, 0.45, 0, 0, 0.012); c.rbox(MAT.rope, 0.42, 0.07, 0.42, 0, 0.5, 0, 0, 0.03); c.rbox(MAT.rope, 0.42, 0.36, 0.06, 0, 0.72, -0.2, 0, 0.03);
  }

  b1.finish(f1); b2.finish(f2); b0.finish(f0); bx.finish(scene);
  await Promise.all(jobs);
  // draw-call collapse: all static (non-device) furnishing of a floor sharing a material -> ONE mesh (8 olive plants x 3 materials -> 3 draws)
  mergeStaticMeshes(f1); mergeStaticMeshes(f2); mergeStaticMeshes(f0);
  return { pickables, refs, MAT, furnGroups };
}

// ---------------------------------------------------------------------------------------------
// CAME VER sectional garage door — 5 articulated anthracite panels on a real L-curve track.
// Opening X 9.75..15.20 (5.45 m), Y -2.70..-0.45 (2.25 m), closed plane Z = 7.55 (Three Z = -BlenderY).
// Each panel follows: vertical segment -> 90° corner (R = 0.30) -> horizontal run under the garage ceiling. The corner starts at
// the top panel's centre line, so the lowest ceiling-track Y is -0.40 and NO panel ever reaches above Y = -0.375.
// Panel rotation about X is -θ (the panel's up-axis turns from +Y to -Z, i.e. inward); the outer face ends pointing up.
// ---------------------------------------------------------------------------------------------
export function buildGarageDoor() {
  const X0 = 9.75, X1 = 15.2, W = X1 - X0, XC = (X0 + X1) / 2;
  const Y0 = -2.70, ZD = 7.55, PH = 0.445, PT = 0.045, N = 5, R = 0.30;
  const SV = (N - 0.5) * PH;                  // 2.0025 = top-panel centre line when closed = end of the vertical segment
  const ARC = (PI / 2) * R;
  const TRAVEL = SV + ARC + 0.25 - PH / 2;    // bottom panel ends just past the corner, top panel ~2.0 m deep
  const group = new THREE.Group(); group.name = 'CAME_GarageDoor'; group.userData.dev = 'garageDoor';

  const mAnth = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.72, metalness: 0.3 });
  const mGroove = new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.8, metalness: 0.1 });
  const mAlu = new THREE.MeshStandardMaterial({ color: 0xb9bec3, roughness: 0.3, metalness: 0.9 });
  const mGalv = new THREE.MeshStandardMaterial({ color: 0x9aa1a8, roughness: 0.42, metalness: 0.85 });
  const mLedBody = new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.4, metalness: 0.2 });
  const led = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xfff0cc, emissiveIntensity: 0.2 });

  // path pose for arc-length s along the panel centre line (0 = door sill)
  const pose = (s, out) => {
    if (s <= SV) { out.y = Y0 + s; out.z = ZD; out.rx = 0; }
    else if (s <= SV + ARC) { const th = (s - SV) / R; out.z = ZD - R + R * Math.cos(th); out.y = Y0 + SV + R * Math.sin(th); out.rx = -th; }
    else { out.z = ZD - R - (s - SV - ARC); out.y = Y0 + SV + R; out.rx = -PI / 2; }
    return out;
  };

  // five ribbed panels
  const panels = [];
  const bodyGeo = new RoundedBoxGeometry(W - 0.02, PH - 0.008, PT, 2, 0.008);
  const grooves = []; for (const dy of [-0.13, -0.045, 0.04]) { const g = new THREE.BoxGeometry(W - 0.04, 0.007, 0.004); g.translate(0, dy, PT / 2 + 0.0005); grooves.push(g); }
  const grooveGeo = mergeSafe(grooves);
  const seamGeo = new THREE.BoxGeometry(W - 0.005, 0.014, PT + 0.012);
  for (let k = 0; k < N; k++) {
    const p = new THREE.Group(); p.userData.k = k;
    const body = new THREE.Mesh(bodyGeo, mAnth); body.castShadow = false; body.receiveShadow = true; p.add(body);
    p.add(new THREE.Mesh(grooveGeo, mGroove));
    const seam = new THREE.Mesh(seamGeo, mAlu); seam.position.y = PH / 2 - 0.004; p.add(seam);
    p.position.x = XC; group.add(p); panels.push(p);
  }

  // galvanized side vertical rails + curved ceiling tracks (one continuous tube per side) + hangers
  const trackPts = []; const tmp = { y: 0, z: 0, rx: 0 };
  for (let s = 0.05; s <= SV + ARC + 2.55; s += (s > SV - 0.1 && s < SV + ARC + 0.1) ? 0.05 : 0.25) { pose(s, tmp); trackPts.push(new THREE.Vector3(0, tmp.y, tmp.z)); }
  const tubeGeos = [];
  for (const x of [X0 - 0.045, X1 + 0.045]) {
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trackPts, false, 'centripetal'), 120, 0.024, 8); g.translate(x, 0, 0); tubeGeos.push(g);
    const f = new THREE.BoxGeometry(0.05, 2.05, 0.03); f.translate(x, Y0 + 1.1, ZD - 0.2); tubeGeos.push(f);       // vertical rail flange
    for (const z of [6.7, 5.5, 4.7]) { const h = new THREE.BoxGeometry(0.03, 0.12, 0.03); h.translate(x, -0.33, z); tubeGeos.push(h); }       // ceiling hangers
  }
  tubeGeos.forEach((g) => g.deleteAttribute('uv'));
  const tracks = new THREE.Mesh(mergeSafe(tubeGeos), mGalv); tracks.castShadow = false; group.add(tracks);

  // ceiling-mounted CAME VER motor rail + carriage + motor head with LED courtesy light
  const railY = -0.5;
  const rail = new THREE.Mesh(new RoundedBoxGeometry(0.08, 0.06, 3.0, 2, 0.012), mAlu); rail.position.set(XC, railY, 5.85); group.add(rail);
  const head = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.2, 0.42, 3, 0.04), mLedBody); head.position.set(XC, railY - 0.04, 4.28); head.castShadow = false; group.add(head);
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.012, 0.2), led); lens.position.set(XC, railY - 0.146, 4.28); group.add(lens);
  const trolley = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.09, 0.2, 2, 0.02), mAnth); trolley.position.set(XC, railY - 0.01, 7.1); group.add(trolley);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.6), mGalv); arm.position.set(XC, railY + 0.01, 7.3); group.add(arm);
  // courtesy-light pool on the garage floor (additive, no real light)
  const glowCv = document.createElement('canvas'); glowCv.width = glowCv.height = 64;
  { const g = glowCv.getContext('2d'); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,240,205,0.9)'); gr.addColorStop(1, 'rgba(255,240,205,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }
  const floorGlowMat = new THREE.MeshBasicMaterial({ map: applyTextureQuality(new THREE.CanvasTexture(glowCv)), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const floorGlow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2), floorGlowMat); floorGlow.scale.set(6.2, 1, 6.2); floorGlow.position.set(XC, Y0 + 0.03, 5.0); floorGlow.renderOrder = 3; floorGlow.visible = false; group.add(floorGlow);

  let lastFrac = -1;
  const smooth = (t) => t * t * (3 - 2 * t);
  function setOpen(frac) {
    if (frac === lastFrac) return;
    lastFrac = frac;
    const e = smooth(Math.min(1, Math.max(0, frac)));
    for (let k = 0; k < N; k++) {
      pose((k + 0.5) * PH + e * TRAVEL, tmp);
      panels[k].position.y = tmp.y; panels[k].position.z = tmp.z; panels[k].rotation.x = tmp.rx;
    }
    trolley.position.z = Math.min(7.1, Math.max(5.0, tmp.z + 0.5)) ;           // carriage rides the top panel
    arm.position.z = trolley.position.z + 0.2;
    led.emissiveIntensity = 0.2 + 3.2 * Math.min(1, e * 3);                    // courtesy light fades in as the door starts rising
    floorGlowMat.opacity = 0.55 * Math.min(1, e * 3); floorGlow.visible = e > 0.01;
  }
  setOpen(0);
  return { group, panels, tracks, setOpen, TRAVEL, pose: (s) => pose(s, {}) };
}

// ---------------------------------------------------------------------------------------------
// ONE seamless light-medium-grey concrete interlocking-paver surface ("zámková dlažba"), all topping out at the garage-slab level Y = -2.70:
//   lane      X 10.25..15.90  Z  7.74..18.5   street -> garage threshold
//   parking   X  2.20..10.25  Z  7.74..18.5   OPEN outside parking left of the garage (the old front fence wall is hidden - no wall/fence)
//   walkway   X  7.60.. 9.40  Z -0.65.. 7.74  to the north entrance door under the canopy
// Paver UVs are generated from WORLD coordinates so the running-bond pattern runs continuously across every slab (no patches / seams).
// ---------------------------------------------------------------------------------------------
export const DRIVEWAY_RECTS = [[7.45, 16.35, -0.8, 18.7], [2.0, 7.7, 7.6, 18.7]];   // area the lawn is carved under (no grass through pavers)
export function buildDriveway(registerWarm) {
  const g = new THREE.Group(); g.name = 'Driveway';
  const TOP = -2.70, BOT = -3.45;
  const tex = makePaverTexture(['#a9abab', '#9fa1a2', '#b3b5b4', '#a4a6a7', '#aeb0af', '#9ba0a2'], '#707374');
  tex.repeat.set(1, 1);
  const matPaver = overlayMat(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0.0, envMapIntensity: 0.3 }));
  const matBody = new THREE.MeshStandardMaterial({ color: 0x77797a, roughness: 0.95 });
  const matKerb = new THREE.MeshStandardMaterial({ color: 0xcdc9c0, roughness: 0.78 });
  const matRet = new THREE.MeshStandardMaterial({ color: 0x8e8a82, roughness: 0.85 });
  const slab = (x0, x1, z0, z1) => {
    const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, TOP - BOT - 0.006, d), matBody); body.position.set(cx, (TOP + BOT) / 2 - 0.003, cz); body.receiveShadow = true; g.add(body);
    const pg = new THREE.PlaneGeometry(w, d).rotateX(-PI / 2); const uv = pg.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, x0 + uv.getX(i) * w, -z1 + uv.getY(i) * d);   // world-aligned: u = X, v = -Z
    const top = new THREE.Mesh(pg, matPaver); top.position.set(cx, TOP + 0.015, cz); top.receiveShadow = true; g.add(top);
  };
  slab(10.25, 15.9, 7.74, 18.5);                                // main lane
  slab(2.2, 10.25, 7.74, 18.5);                                 // open outside parking area (flush with the lane)
  slab(7.6, 9.4, -0.65, 7.74);                                  // walkway to the north entrance door
  const kerbs = [];
  const kerb = (x0, x1, z0, z1, h) => { const k = new THREE.BoxGeometry(x1 - x0, h, z1 - z0); k.translate((x0 + x1) / 2, TOP + h / 2, (z0 + z1) / 2); kerbs.push(k); };
  kerb(15.9, 16.0, 7.74, 18.5, 0.08);                           // lane east edge
  const ret = [];
  const retaining = (x0, x1, z0, z1) => { const k = new THREE.BoxGeometry(x1 - x0, 0.12 + (TOP - BOT), z1 - z0); k.translate((x0 + x1) / 2, BOT + (0.12 + TOP - BOT) / 2, (z0 + z1) / 2); ret.push(k); };
  retaining(7.5, 7.6, -0.65, 7.74); retaining(9.4, 9.5, -0.65, 7.74);   // low architectural retaining edges beside the walkway
  const km = new THREE.Mesh(mergeSafe(kerbs), matKerb); km.receiveShadow = true; g.add(km);
  const rm = new THREE.Mesh(mergeSafe(ret), matRet); rm.receiveShadow = true; g.add(rm);
  // subtle recessed linear guide lights (warm, fixed low glow)
  const lightMat = overlayMat(new THREE.MeshStandardMaterial({ color: 0x2a2118, emissive: 0xffb45e, emissiveIntensity: 1.1, roughness: 0.4 }));
  const strips = [];
  const strip = (x, z) => { const s = new THREE.BoxGeometry(0.025, 0.008, 0.25); s.translate(x, TOP + 0.02, z); strips.push(s); };
  for (let z = 9.0; z <= 18; z += 1.5) { strip(15.72, z); strip(10.4, z); }
  for (let z = 0.4; z <= 7.4; z += 1.4) { strip(7.78, z); strip(9.22, z); }
  for (let z = 9.0; z <= 17.5; z += 1.5) strip(2.45, z);
  const lm = new THREE.Mesh(mergeSafe(strips), lightMat); lm.receiveShadow = false; g.add(lm);
  g.traverse((o) => { o.userData.floorTag = 'exterior'; });
  return g;
}

// ---------------------------------------------------------------------------------------------
// Roborock puck. (The bundled roborock.glb is meshopt-quantised without dequantisation transforms -> procedural model.)
// ---------------------------------------------------------------------------------------------
export function buildRobot() {
  const g = new THREE.Group(); g.name = 'Roborock';
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.25, metalness: 0.5 });
  const led = new THREE.MeshStandardMaterial({ color: 0x001018, emissive: 0x38d8ff, emissiveIntensity: 2.5 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 32), white); body.position.y = 0.045; g.add(body);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.005, 32), dark); top.position.y = 0.087; g.add(top);
  const tur = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 20), dark); tur.position.set(0, 0.11, -0.04); g.add(tur);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.004, 6, 32), led); ring.rotation.x = PI / 2; ring.position.y = 0.09; g.add(ring);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; } });
  return g;
}
