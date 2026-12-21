// LiDAR-accurate 1PP "Technická místnost" + "Bazénová technika" (see lidar_tech_room.md).
// Coordinates are glTF/Three world space (Y-up). Floor of 1PP = -2.70.
// Every equipment group carries userData.dev = <deviceId>; devices.js turns that into a popover card.
import * as THREE from 'three';

const FY = -2.7;
const M = {
  white:  new THREE.MeshStandardMaterial({ color: 0xf1f1ee, roughness: 0.38, metalness: 0.05 }),
  anth:   new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: 0.5, metalness: 0.35 }),
  silver: new THREE.MeshStandardMaterial({ color: 0xaeb4ba, roughness: 0.3, metalness: 0.85 }),
  steel:  new THREE.MeshStandardMaterial({ color: 0xc9ced3, roughness: 0.22, metalness: 0.95 }),
  brass:  new THREE.MeshStandardMaterial({ color: 0xc79a4a, roughness: 0.3, metalness: 0.9 }),
  pipe:   new THREE.MeshStandardMaterial({ color: 0x3b3f45, roughness: 0.8, metalness: 0.1 }),
  pvc:    new THREE.MeshStandardMaterial({ color: 0xcfd2d4, roughness: 0.55 }),
  red:    new THREE.MeshStandardMaterial({ color: 0xc8261f, roughness: 0.45 }),
  blue:   new THREE.MeshStandardMaterial({ color: 0x2a62c9, roughness: 0.45 }),
  yellow: new THREE.MeshStandardMaterial({ color: 0xe5b81f, roughness: 0.5 }),
  fiber:  new THREE.MeshStandardMaterial({ color: 0x2f72b8, roughness: 0.28, metalness: 0.05 }),
  black:  new THREE.MeshStandardMaterial({ color: 0x0f1113, roughness: 0.6, metalness: 0.2 }),
  grey:   new THREE.MeshStandardMaterial({ color: 0x777d83, roughness: 0.45, metalness: 0.6 }),
  rack:   new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 0.5, metalness: 0.5 }),
  glass:  new THREE.MeshStandardMaterial({ color: 0xcfe9ff, roughness: 0.05, transparent: true, opacity: 0.35 }),
  cabinet: new THREE.MeshStandardMaterial({ color: 0xdfe1e2, roughness: 0.5, metalness: 0.15 }),
};
const emissive = (hex, i = 2.2) => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: hex, emissiveIntensity: i });

export function buildTechRooms(parent) {
  const root = new THREE.Group();
  root.name = 'TechRoomEquipment';
  parent.add(root);
  const pickables = [];
  const refs = {};

  const mesh = (g, mat, x, y, z, grp) => {
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    (grp || root).add(m);
    return m;
  };
  const box = (w, h, d, mat, x, y, z, grp) => mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z, grp);
  const cyl = (r, h, mat, x, y, z, grp, seg = 20) => mesh(new THREE.CylinderGeometry(r, r, h, seg), mat, x, y, z, grp);
  const dev = (id, name, x, y, z) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.userData.dev = id;
    g.userData.label = name;
    root.add(g);
    pickables.push(g);
    return g;
  };
  // pipe segment between two points (cylinder)
  const pipeBetween = (a, b, r, mat, grp) => {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
    const len = va.distanceTo(vb);
    const m = mesh(new THREE.CylinderGeometry(r, r, len, 10), mat, 0, 0, 0, grp);
    m.position.copy(va).add(vb).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
    return m;
  };
  const gauge = (grp, x, y, z, rotY = 0) => {
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rotY; grp.add(g);
    const body = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 16), M.steel, 0, 0, 0, g);
    body.rotation.x = Math.PI / 2;
    const face = mesh(new THREE.CircleGeometry(0.036, 16), new THREE.MeshStandardMaterial({ color: 0xf8f8f2 }), 0, 0, 0.017, g);
    face.castShadow = false;
    const needle = box(0.003, 0.03, 0.002, M.red, 0, 0.005, 0.019, g); needle.rotation.z = -0.7;
    return g;
  };
  const ballValve = (grp, x, y, z, mat = M.red) => {
    const g = new THREE.Group(); g.position.set(x, y, z); grp.add(g);
    mesh(new THREE.SphereGeometry(0.04, 12, 10), M.brass, 0, 0, 0, g);
    box(0.09, 0.012, 0.02, mat, 0, 0.055, 0, g);
    return g;
  };

  // ---------------------------------------------------------------- Technická místnost
  // 1. IVT heat pump hydrobox (X≈12.1, Z≈-4.35) — white body, silver stripe, glowing blue dial
  const hp = dev('heatpump', 'IVT Tepelné čerpadlo', 12.1, FY, -4.35);
  box(0.6, 1.8, 0.65, M.white, 0, 0.9, 0, hp);
  box(0.09, 1.78, 0.02, M.silver, 0, 0.9, 0.335, hp);
  const dialMat = emissive(0x3d8bff, 3);
  const dial = mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 24), dialMat, 0, 1.55, 0.335, hp);
  dial.rotation.x = Math.PI / 2;
  mesh(new THREE.TorusGeometry(0.065, 0.006, 8, 28), M.steel, 0, 1.55, 0.337, hp);
  box(0.46, 0.05, 0.01, M.anth, 0, 1.75, 0.333, hp);
  refs.hpDial = dialMat;
  hp.rotation.y = Math.PI; // equipment backs onto the north wall, fronts face the room (-Z)

  // 2. Akumulační nádrž (X≈13.1, Z≈-4.45)
  const buf = dev('buffer', 'Akumulační nádrž', 13.1, FY, -4.45);
  cyl(0.3, 1.55, M.white, 0, 0.775, 0, buf, 32);
  cyl(0.31, 0.05, M.anth, 0, 1.58, 0, buf, 32);
  mesh(new THREE.SphereGeometry(0.3, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.anth, 0, 1.55, 0, buf);
  for (const y of [0.35, 0.8, 1.25]) box(0.05, 0.05, 0.05, M.black, 0.31, y, 0, buf);
  cyl(0.07, 0.12, M.steel, 0, 1.68, 0, buf, 12);

  // 3. Dražice boiler / zásobník TUV (X≈14.0, Z≈-4.45)
  const boiler = dev('boiler', 'Dražice zásobník TUV', 14.0, FY, -4.45);
  cyl(0.325, 1.8, M.white, 0, 0.9, 0, boiler, 32);
  cyl(0.335, 0.05, M.anth, 0, 1.83, 0, boiler, 32);
  mesh(new THREE.SphereGeometry(0.325, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.anth, 0, 1.8, 0, boiler);
  boiler.rotation.y = Math.PI;
  box(0.16, 0.06, 0.012, M.red, 0, 1.55, 0.328, boiler);         // red Dražice badge
  const port = cyl(0.04, 0.06, M.black, 0.34, 1.1, 0, boiler, 14); port.rotation.z = Math.PI / 2; // side sensor port
  cyl(0.36, 0.06, M.silver, 0, 0.1, 0, boiler, 32);              // bottom service flange
  const bchg = emissive(0xff8a3a, 1.4);
  refs.boilerLed = bchg;
  box(0.05, 0.05, 0.012, bchg, -0.2, 1.4, 0.325, boiler);

  // 4. Overhead insulated pipework + expansion vessels + gauges + circulation pumps (north/upper wall)
  const pipes = dev('pipework', 'Rozvody & oběhová čerpadla', 13.0, FY, -3.95);
  const py = 1.95, pz = 0;
  pipeBetween([-1.4, py, pz], [1.7, py, pz], 0.045, M.pipe, pipes);
  pipeBetween([-1.4, py + 0.14, pz], [1.7, py + 0.14, pz], 0.04, M.pipe, pipes);
  for (const x of [-0.9, 0.0, 0.9]) {
    pipeBetween([x, py - 0.0, pz + 0.01], [x, 1.55, 0.35 - 0.3 + 0.0], 0.03, M.pipe, pipes); // drops to tanks (buffer/boiler)
  }
  // circulation pumps (Grundfos-style heads)
  for (const x of [-0.45, 0.45, 1.2]) {
    const pm = cyl(0.07, 0.2, M.anth, x, py + 0.07, pz + 0.02, pipes, 16); pm.rotation.x = Math.PI / 2;
    box(0.14, 0.12, 0.12, M.white, x, py + 0.2, pz + 0.04, pipes);
  }
  gauge(pipes, -0.7, py - 0.14, pz + 0.07); gauge(pipes, 0.1, py - 0.14, pz + 0.07); gauge(pipes, 1.0, py - 0.14, pz + 0.07);
  ballValve(pipes, -1.1, py, pz + 0.01); ballValve(pipes, 1.45, py, pz + 0.01, M.yellow); ballValve(pipes, 0.75, py + 0.14, pz + 0.01);
  box(0.4, 0.07, 0.12, M.brass, 0.15, py - 0.26, pz + 0.02, pipes); // copper/brass manifold
  // expansion vessels: grey sphere + white vertical
  mesh(new THREE.SphereGeometry(0.2, 20, 16), new THREE.MeshStandardMaterial({ color: 0x8c9096, roughness: 0.4, metalness: 0.4 }), 14.85, FY + 1.5, -4.1, pipes.parent);
  const evW = cyl(0.12, 0.55, M.white, 12.85, FY + 0.55, -3.98, root, 20);
  mesh(new THREE.SphereGeometry(0.12, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.white, 12.85, FY + 0.825, -3.98, root);
  evW.userData.dev = 'pipework';

  // 5. Rozvaděč (main electrical cabinet) + FVE inverter + 19" network rack on east wall (X≈15.45)
  const panel = dev('panel', 'Rozvaděč + FVE měnič', 15.48, FY, -5.3);
  box(0.14, 1.0, 0.7, M.cabinet, 0, 1.35, 0.0, panel);                        // inverter box
  const invLed = emissive(0x44ff88, 2.5); refs.invLed = invLed;
  box(0.012, 0.05, 0.3, invLed, -0.075, 1.55, 0, panel);
  box(0.012, 0.4, 0.5, M.anth, -0.075, 1.25, 0, panel);                       // inverter heat-sink face
  box(0.14, 0.95, 0.55, M.cabinet, 0, 1.4, -0.95, panel);                     // rozvaděč cabinet (south of inverter)
  box(0.012, 0.8, 0.45, M.black, -0.075, 1.4, -0.95, panel);
  const dinLeds = [];
  for (let i = 0; i < 5; i++) {
    const m = emissive(0x45e07a, 2); dinLeds.push(m);
    box(0.014, 0.025, 0.04, m, -0.078, 1.15 + i * 0.1, -0.95 + 0.17 * ((i % 2) ? 1 : -1), panel);
  }
  refs.dinLeds = dinLeds;
  const rack = dev('router', '19" Síťový rack · EconetAPS', 15.4, FY, -4.55);
  box(0.4, 0.95, 0.5, M.rack, 0.0, 1.55, 0, rack);
  for (let i = 0; i < 6; i++) box(0.012, 0.045, 0.42, M.black, -0.206, 1.2 + i * 0.12, 0, rack);
  const rackLeds = [];
  for (let i = 0; i < 6; i++) {
    const m = emissive(i % 3 === 0 ? 0xffb347 : 0x4dff9e, 2.4); rackLeds.push(m);
    box(0.014, 0.015, 0.018, m, -0.21, 1.2 + i * 0.12, 0.17, rack);
  }
  refs.rackLeds = rackLeds;
  for (let i = 0; i < 8; i++) pipeBetween([0.0, 1.05 + i * 0.012, 0.15 + (i % 4) * 0.02], [-0.5, 0.45, 0.1 + i * 0.02], 0.006, M.blue, rack); // ethernet bundle

  // 6. Main water inlet + blue water meter + motorized smart valve (X≈11.75, Z≈-5.8) + floor-heating manifold
  const water = dev('valve', 'Hlavní uzávěr vody + vodoměr', 11.75, FY, -5.8);
  pipeBetween([0, 0.0, 0], [0, 1.05, 0], 0.03, M.brass, water);
  pipeBetween([0, 0.75, 0], [0.45, 0.75, 0], 0.03, M.brass, water);
  const meter = cyl(0.07, 0.1, M.blue, 0.15, 0.75, 0, water, 18); meter.rotation.x = Math.PI / 2;
  cyl(0.055, 0.03, new THREE.MeshStandardMaterial({ color: 0xf6f6ee }), 0.15, 0.75, 0.06, water, 16).rotation.x = Math.PI / 2;
  const motor = box(0.12, 0.1, 0.1, M.anth, 0.32, 0.86, 0, water);
  const lever = new THREE.Group(); lever.position.set(0.32, 0.92, 0); water.add(lever);
  const leverMat = emissive(0x2fe36f, 1.6); refs.valveLeverMat = leverMat;
  box(0.16, 0.025, 0.03, leverMat, 0, 0.0, 0, lever);
  refs.valveLever = lever;
  gauge(water, 0.0, 0.95, 0.06, Math.PI / 2 * 0);
  mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 14), M.silver, 0.45, 0.75, 0, water).rotation.z = Math.PI / 2;

  const mani = dev('manifold', 'Rozdělovač podlahového topení', 13.0, FY, -6.58);
  box(0.9, 0.7, 0.12, M.cabinet, 0, 1.2, 0, mani);
  box(0.8, 0.04, 0.05, M.brass, 0, 1.3, 0.07, mani);
  box(0.8, 0.04, 0.05, M.brass, 0, 1.12, 0.07, mani);
  for (let i = 0; i < 7; i++) {
    const x = -0.34 + i * 0.113;
    box(0.035, 0.07, 0.035, M.anth, x, 1.37, 0.07, mani);
    box(0.035, 0.07, 0.035, M.anth, x, 1.05, 0.07, mani);
    cyl(0.011, 0.5, M.red, x, 0.86, 0.075, mani, 8);
    cyl(0.011, 0.45, M.blue, x + 0.02, 0.82, 0.075, mani, 8);
  }

  // ---------------------------------------------------------------- Bazénová technika
  const pf = dev('poolTech', 'Písková filtrace', 14.3, FY, -8.35);
  mesh(new THREE.SphereGeometry(0.32, 28, 20), M.fiber, 0, 0.5, 0, pf).scale.set(1, 1.45, 1);
  cyl(0.34, 0.06, M.fiber, 0, 0.04, 0, pf, 28);
  cyl(0.1, 0.12, M.black, 0, 0.99, 0, pf, 14);
  box(0.18, 0.05, 0.1, M.black, 0, 1.08, 0, pf);
  cyl(0.02, 0.1, M.black, 0.1, 1.14, 0.0, pf, 8);
  gauge(pf, 0, 1.02, 0.12);
  cyl(0.04, 0.2, M.pvc, -0.36, 0.5, 0.0, pf, 12).rotation.z = Math.PI / 2;

  const pump = dev('poolTech', 'Oběhové čerpadlo', 15.05, FY, -8.35);
  box(0.3, 0.26, 0.4, M.blue, 0, 0.17, 0, pump);
  const lid = cyl(0.11, 0.1, M.glass, 0, 0.36, -0.05, pump, 18);
  cyl(0.085, 0.03, M.yellow, 0, 0.4, -0.05, pump, 14);
  const motorP = cyl(0.13, 0.28, M.blue, 0, 0.19, 0.28, pump, 18); motorP.rotation.x = Math.PI / 2;
  pipeBetween([-0.5, 0.2, -0.1], [-0.15, 0.2, -0.1], 0.035, M.pvc, pump);
  pipeBetween([0.0, 0.2, -0.2], [0.0, 0.2, -0.45], 0.035, M.pvc, pump);

  const chl = dev('poolTech', 'Solnička + dávkování pH/ORP', 15.4, FY, -7.5);
  box(0.12, 0.42, 0.5, M.cabinet, 0, 1.4, 0, chl);
  const phMat = emissive(0x28f0d0, 3), orpMat = emissive(0x4dff7a, 3);
  refs.phLed = phMat; refs.orpLed = orpMat;
  box(0.012, 0.07, 0.16, phMat, -0.066, 1.52, 0.12, chl);
  box(0.012, 0.07, 0.16, orpMat, -0.066, 1.52, -0.12, chl);
  box(0.012, 0.1, 0.4, M.black, -0.066, 1.36, 0, chl);
  for (const z of [-0.12, 0.12]) { const p = cyl(0.04, 0.05, M.grey, -0.1, 1.15, z, chl, 12); p.rotation.z = Math.PI / 2; }
  pipeBetween([-0.08, 1.13, -0.12], [-0.08, 0.5, -0.12], 0.008, M.black, chl);
  pipeBetween([-0.08, 1.13, 0.12], [-0.08, 0.5, 0.12], 0.008, M.black, chl);
  const can1 = cyl(0.11, 0.3, M.yellow, -0.2, 0.15, -0.12, chl, 16); cyl(0.04, 0.04, M.black, -0.2, 0.32, -0.12, chl, 10);
  const can2 = cyl(0.11, 0.3, M.blue, -0.2, 0.15, 0.14, chl, 16); cyl(0.04, 0.04, M.black, -0.2, 0.32, 0.14, chl, 10);
  box(0.16, 0.1, 0.002, new THREE.MeshStandardMaterial({ color: 0xffffff }), -0.31, 0.16, -0.12, chl).rotation.y = Math.PI / 2;

  const hx = dev('poolTech', 'Výměník tepla + PVC rozvody', 13.95, FY, -7.5);
  const hxb = cyl(0.09, 0.7, M.steel, 0, 0.55, 0, hx, 20);
  cyl(0.1, 0.05, M.anth, 0, 0.92, 0, hx, 20); cyl(0.1, 0.05, M.anth, 0, 0.2, 0, hx, 20);
  pipeBetween([0, 0.3, 0], [0.0, 0.3, -0.7], 0.04, M.pvc, hx);
  pipeBetween([0, 0.8, 0], [0.0, 0.8, -0.7], 0.04, M.pvc, hx);
  pipeBetween([0, 0.8, 0], [0.5, 0.8, 0.15], 0.04, M.pvc, hx);
  ballValve(hx, 0, 0.8, -0.35, M.red); ballValve(hx, 0, 0.3, -0.35, M.red); ballValve(hx, 0.3, 0.8, 0.08, M.red);
  const uv = cyl(0.045, 0.55, M.black, 0.28, 0.55, 0.08, hx, 12);
  const flow = box(0.05, 0.12, 0.05, M.glass, 0, 1.0, -0.35, hx);

  root.userData.refs = refs;
  return { group: root, pickables, refs };
}
