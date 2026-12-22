// Dynamic smart cutaway walls (Andon-style diorama).
// Exterior walls of the active floor are grouped by outward direction; each group owns cloned materials
// sharing ONE clipping plane. Camera-facing walls are lowered to a low stub, back walls stay full height.
import * as THREE from 'three';

// glTF world axes: N = +Z (entrance side), S = -Z, E = -X, W = +X
const NORMALS = {
  N: new THREE.Vector3(0, 0, 1),
  S: new THREE.Vector3(0, 0, -1),
  E: new THREE.Vector3(-1, 0, 0),
  W: new THREE.Vector3(1, 0, 0),
};
const FLOOR_Y = { '1pp': -2.7, '1np': 0.0, '2np': 3.1 };
const STUB = 0.38;
const PARTITION = 1.1; // interior partitions drop to counter height so furnished rooms stay readable
const FULL = 4.5;
const OPEN = 100; // fully lifted (exterior mode)
const HOUSE_CENTER = new THREE.Vector3(6.0, 0, -6.0);

// name -> [floor, direction] ; frames / glass / hardware / door / slats follow their parent wall
function classify(name) {
  let m;
  if ((m = name.match(/^1PP_W1PP_([NSEW])(?:_|$)/))) return ['1pp', m[1]];
  if ((m = name.match(/^1PP_WG_([NSEW])(?:_|$)/))) return ['1pp', m[1]];
  if ((m = name.match(/^1NP_W1_(.+?)(?:_frame|_glass|_hardware)?$/))) {
    const k = m[1];
    if (k === 'Dining_S' || k === 'S') return ['1np', 'S'];
    if (k === 'E') return ['1np', 'E'];
    if (k === 'W' || k === 'TerraceW' || k === 'Cross' || k === 'Step') return ['1np', 'W'];   // Cross/Step are jogs of the west wall
    if (k.startsWith('N_')) return ['1np', 'N'];
    return null;
  }
  if ((m = name.match(/^2NP_W2_(.+?)(?:_frame|_glass|_hardware)?$/))) {
    const k = m[1];
    if (k === 'Dormer' || k === 'S') return ['2np', 'S'];
    if (k === 'E') return ['2np', 'E'];
    if (k === 'W' || k === 'Cross' || k === 'Step') return ['2np', 'W'];
    if (k.startsWith('N_')) return ['2np', 'N'];
    return null;
  }
  // lintels / headers / cove strips live at ceiling height: they follow the interior partitions so no beam is left floating over a doorway
  if ((m = name.match(/^(1NP|1PP|2NP)_.*(?:Lintel|Header|Cove)/i))) return [m[1].toLowerCase(), 'P'];
  if (/^1PP_Entrance_Door/.test(name)) return ['1pp', 'N'];   // door leaf / frame / sidelight sit IN the north wall -> they drop with it (no floating frame head)
  if ((m = name.match(/^(1NP_P1NP|1PP_P1PP|2NP_P2NP)_/))) return [m[1].slice(0, 3).toLowerCase(), 'P']; // tall interior partitions -> low screens
  return null;
}

export function createCutaway(villaRoot) {
  const groups = []; // {floor, dir, normal, plane, cur, target}
  const byKey = {};
  const matCache = new Map();

  function groupFor(floor, dir) {
    const key = floor + dir;
    if (!byKey[key]) {
      const g = {
        floor, dir, normal: NORMALS[dir] || null, cur: OPEN, target: OPEN, shadowCur: OPEN,
        plane: new THREE.Plane(new THREE.Vector3(0, -1, 0), OPEN),
      };
      byKey[key] = g;
      groups.push(g);
    }
    return byKey[key];
  }

  function cloneFor(mat, g) {
    const k = mat.uuid + g.floor + g.dir;
    let c = matCache.get(k);
    if (!c) {
      c = mat.clone();
      c.clippingPlanes = [g.plane];
      c.clipShadows = true;
      matCache.set(k, c);
    }
    return c;
  }

  // Safety net for the 1PP tech-room doorway: any otherwise-unclassified bar / lintel / header that hangs well above the 1PP floor and is
  // not a structural slab / canopy / stair would be left floating once the walls below it are lowered. It follows the interior partitions instead.
  const FLOATING_SKIP = /Slab|Plinth|Canopy|Stair|Tanks|Garage_Interior|Terrain|TERRAIN/;
  const wbox = new THREE.Box3();
  villaRoot.updateMatrixWorld(true);
  villaRoot.traverse((o) => {
    if (!o.isMesh) return;
    let cls = classify(o.name);
    if (!cls && /^1PP_/.test(o.name) && !FLOATING_SKIP.test(o.name)) {
      wbox.setFromObject(o);
      if (wbox.min.y > FLOOR_Y['1pp'] + 0.9 && wbox.max.y - wbox.min.y < 0.8) cls = ['1pp', 'P'];
    }
    if (!cls) return;
    const g = groupFor(cls[0], cls[1]);
    o.material = Array.isArray(o.material) ? o.material.map((m) => cloneFor(m, g)) : cloneFor(o.material, g);
    o.userData.cutGroup = g;
  });

  // Clip externally-built meshes (e.g. the articulated garage door) with the same plane as a wall group.
  function adopt(root, floor, dir) {
    const g = groupFor(floor, dir);
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.material = Array.isArray(o.material) ? o.material.map((m) => cloneFor(m, g)) : cloneFor(o.material, g);
      o.userData.cutGroup = g;
    });
  }

  // Shadow-map refresh signal. The sun shadow map is static; it only needs a redraw when a wall's cut height really changed.
  // A plain camera orbit that does not flip any wall target leaves this false -> zero shadow re-renders while dragging.
  let shadowDirty = false;
  const SHADOW_EPS = 0.05;
  let mode = 'exterior';
  let lastAz = 1e9;
  const tmp = new THREE.Vector3();

  function retarget(camera) {
    const active = FLOOR_Y[mode] !== undefined ? mode : null;
    tmp.set(camera.position.x - HOUSE_CENTER.x, 0, camera.position.z - HOUSE_CENTER.z);
    if (tmp.lengthSq() > 1e-6) tmp.normalize();
    for (const g of groups) {
      if (g.floor !== active) {
        // inactive floors: full height when below the active floor; (floors above are hidden anyway)
        g.target = OPEN;
      } else {
        if (g.dir === 'P') { g.target = FLOOR_Y[g.floor] + PARTITION; continue; }
        const dot = g.normal.dot(tmp);
        g.target = FLOOR_Y[g.floor] + (dot > -0.15 ? STUB : FULL);
      }
    }
  }

  return {
    groups, adopt,
    setMode(m) { mode = m; lastAz = 1e9; },
    // returns true while any plane is still gliding (caller keeps rendering)
    update(camera, controls, snap = false) {
      const az = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
      if (lastAz === 1e9 || Math.abs(az - lastAz) > 0.01) {
        lastAz = az;
        retarget(camera);
      }
      let moving = false;
      for (const g of groups) {
        const d = g.target - g.cur;
        if (Math.abs(d) > 0.004) {
          if (g.cur > 20 && g.target < 20) g.cur = 12; // skip the invisible part of the glide
          g.cur = snap ? g.target : g.cur + (g.target - g.cur) * 0.16;
          if (g.target >= 20 && g.cur > g.target - 90) g.cur = g.target;
          g.plane.constant = g.cur;
          moving = true;
          if (Math.abs(g.cur - g.shadowCur) > SHADOW_EPS) { g.shadowCur = g.cur; shadowDirty = true; }
        }
      }
      if (!moving) {   // glide finished: one last refresh so the settled wall height casts the exact final shadow
        for (const g of groups) if (g.shadowCur !== g.cur) { g.shadowCur = g.cur; shadowDirty = true; }
      }
      return moving;
    },
    // true (once) when a wall's cutaway height changed by > 5 cm since the last shadow refresh
    consumeShadowDirty() { const d = shadowDirty; shadowDirty = false; return d; },
    // is a hit point on a clipped wall actually still visible? (used by click raycasts)
    isHitClipped(obj, point) {
      const g = obj.userData && obj.userData.cutGroup;
      return !!g && point.y > g.cur;
    },
  };
}
