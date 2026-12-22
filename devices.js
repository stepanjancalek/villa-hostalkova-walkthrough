// Device model (lights + technical systems) and the compact glassmorphic inline popover card.
// Everything works in demo mode first (optimistic UI); live Smart Bridge endpoints are used when reachable.
import { showToast } from './ui.js';
import { bridgeState, sendBridgeCommand, pollBridge } from './bridge.js';

export const DEVICES = [
  { id: 'living',    name: 'Louis Poulsen PH Lamp', cat: 'light',  on: true, base: 22, circuit: '1NP' },
  { id: 'dining',    name: 'FLOS Pendant Light', cat: 'light',  on: true, base: 18, circuit: '1NP' },
  { id: 'kitchen',   name: 'Miele Induction & Oven', cat: 'light',  on: true, base: 18, circuit: '1NP' },
  { id: 'guest',     name: 'Guest Bedroom',   cat: 'light',  on: true, base: 14, circuit: '1NP' },
  { id: 'fireplace', name: 'Tulikivi Siera Soapstone Stove', cat: 'light',  on: true, base: 13, circuit: '1NP' },
  { id: 'master',    name: 'Master · Louis Poulsen PH', cat: 'light',  on: true, base: 20, circuit: '2NP' },
  { id: 'bedroom2',  name: 'Bedroom 2.02 · PH Lamp', cat: 'light',  on: true, base: 9,  circuit: '2NP' },
  { id: 'study',     name: 'Study · Vitra Office', cat: 'light',  on: true, base: 15, circuit: '2NP' },
  { id: 'bath2np',   name: '2NP Freestanding Tub Spa', cat: 'light',  on: true, base: 9,  circuit: '2NP' },
  { id: 'entrance',  name: 'FLOS IC Wall Light', cat: 'light',  on: true, base: 10, circuit: '1PP' },
  { id: 'tech',      name: 'Tech Rooms',      cat: 'light',  on: true, base: 8,  circuit: '1PP' },
  { id: 'garage',    name: 'Garage & EV Charger', cat: 'light',  on: true, base: 11, circuit: '1PP' },
  { id: 'bollards',  name: 'Garden Bollards', cat: 'light',  on: true, base: 6.5, circuit: 'Garden' },
  { id: 'pool',      name: 'Symfonie Pool',   cat: 'device', on: true, base: 14, cyan: true, circuit: 'Pool', kelvin: 9000 },
  { id: 'jacuzzi',   name: 'Jacuzzi J-355 Outdoor Spa', cat: 'device', on: true, base: 9,  cyan: true, circuit: 'Garden', kelvin: 9000 },
  { id: 'sauna',     name: 'Harvia Cilindro Sauna', cat: 'device', on: true, base: 3, cyan: true, circuit: '1PP' },
  { id: 'garageDoor', name: 'CAME Sectional Garage Door', cat: 'device', on: false, cyan: true },
  { id: 'roborock',  name: 'Roborock S8 MaxV', cat: 'device', on: false, cyan: true },
  { id: 'tv',        name: 'LG OLED 55"', cat: 'device', on: false, cyan: true },
  { id: 'heatpump',  name: 'IVT AirModule Heat Pump', cat: 'tech',   on: true, cyan: true },
  { id: 'boiler',    name: 'Dražice OKC 300 Boiler', cat: 'tech',   on: true, cyan: true },
  { id: 'poolTech',  name: 'AstralPool Sand Filter', cat: 'tech',   on: true, cyan: true },
];
DEVICES.forEach((d) => { if (d.bright === undefined) d.bright = 1; if (d.kelvin === undefined) d.kelvin = 2700; });
export const devMap = Object.fromEntries(DEVICES.map((d) => [d.id, d]));

// Technical-system state (demo values, ready to bind to HA / Shelly / FVE / heat-pump / pool APIs)
export const SYS = {
  heatpump: { mode: 'Auto', target: 22, outdoor: 3.6 },
  boiler: { target: 55, boost: false, charge: 72 },
  panel: { circuits: { '1PP': true, '1NP': true, '2NP': true, Garden: true, Pool: true } },
  valve: { open: true, lday: 182 },
  pool: { mode: 'Auto', target: 28, leds: true, cover: false, temp: 27.4 },
  jacuzzi: { jets: false, target: 38 },
  sauna: { target: 85, led: true, steam: false, temp: 24 },   // temp is the simulated cabin temperature (eased toward target while on)
  ev: { charging: false },
  floorHeat: { '1PP': 20, '1NP': 22, '2NP': 21 },
  solar: { kw: 4.8, soc: 86 },
  garage: { frac: 0 }, // live 0..1 door travel, written by the render loop (main.js) so the card shows true motion state
};
export const circuitOn = (d) => !d.circuit || SYS.panel.circuits[d.circuit] !== false;
export const lightOn = (d) => d.on && circuitOn(d);

// ------------------------------------------------------------------ helpers
export function kelvinToHex(k) {
  const t = Math.min(Math.max(k, 1500), 12000) / 100; let r, g, b;
  r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (v) => Math.min(255, Math.max(0, Math.round(v)));
  return (c(r) << 16) | (c(g) << 8) | c(b);
}
const jit = (base, amp, speed = 1) => base + Math.sin(performance.now() / 1000 * speed) * amp + Math.sin(performance.now() / 370 * speed) * amp * 0.3;
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

const SPECIAL_KIND = { pool: 'poolTech', buffer: 'buffer', pipework: 'pipework', router: 'router', manifold: 'manifold', ev: 'ev' };
const cardKind = (id) => SPECIAL_KIND[id] || (devMap[id] && (devMap[id].cat === 'light') ? 'light' : id);

// ------------------------------------------------------------------ the card
export function createCardUI(ctx) {
  const card = document.getElementById('dev-card');
  let currentId = null;
  let statFns = [];
  let tickTimer = null;

  function close() { card.classList.add('hidden'); currentId = null; statFns = []; clearInterval(tickTimer); ctx.onCardClose && ctx.onCardClose(); }

  // control builders each return a DOM node; `redraw` re-renders the card after structural changes
  const C = {
    toggle(label, get, set) {
      const row = el('div', 'cc-row'); row.append(el('span', 'cc-label', label));
      const b = el('button', 'cc-switch' + (get() ? ' on' : '')); b.append(el('span', 'cc-knob'));
      b.onclick = () => { set(!get()); b.classList.toggle('on', get()); ctx.apply(); };
      row.append(b); return row;
    },
    slider(label, min, max, step, get, set, fmt = (v) => v, grad = '') {
      const row = el('div', 'cc-row col'); const head = el('div', 'cc-head'); const val = el('span', 'cc-val', fmt(get()));
      head.append(el('span', 'cc-label', label), val);
      const inp = el('input', 'cc-slider'); inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step; inp.value = get();
      const fill = () => inp.style.setProperty('--pct', ((parseFloat(inp.value) - min) / (max - min) * 100).toFixed(1) + '%');
      if (grad) { inp.style.background = grad; inp.classList.add('grad'); }
      fill();
      inp.oninput = () => { fill(); set(parseFloat(inp.value)); val.textContent = fmt(get()); ctx.apply(); };   // optimistic: value + fill update before anything else
      row.append(head, inp); return row;
    },
    seg(label, opts, get, set) {
      const row = el('div', 'cc-row col'); if (label) row.append(el('span', 'cc-label', label));
      const g = el('div', 'cc-seg');
      opts.forEach((o) => {
        const v = Array.isArray(o) ? o[0] : o, t = Array.isArray(o) ? o[1] : o;
        const b = el('button', 'cc-seg-btn' + (get() === v ? ' active' : ''), t);
        b.onclick = () => { set(v); g.querySelectorAll('.cc-seg-btn').forEach((x) => x.classList.remove('active')); b.classList.add('active'); ctx.apply(); };
        g.append(b);
      });
      row.append(g); return row;
    },
    stats(items) { // items: [label, fn]
      const g = el('div', 'cc-stats');
      items.forEach(([label, fn]) => {
        const s = el('div', 'cc-stat'); const v = el('div', 'cc-stat-v', fn()); s.append(v, el('div', 'cc-stat-k', label));
        let last = v.innerHTML; statFns.push(() => { const h = String(fn()); if (h !== last) { last = h; v.innerHTML = h; } }); g.append(s);   // write only when the value changed
      });
      return g;
    },
    chips(items) { // [label, fn]
      const g = el('div', 'cc-chips');
      items.forEach(([label, fn]) => { const b = el('button', 'cc-chip', label); b.onclick = fn; g.append(b); });
      return g;
    },
    note(t) { return el('div', 'cc-note', t); },
  };

  function lightCard(d) {
    const out = [];
    out.push(C.toggle('Power', () => d.on, (v) => { d.on = v; }));
    out.push(C.slider('Brightness', 0.1, 1.6, 0.05, () => d.bright, (v) => { d.bright = v; }, (v) => Math.round(v * 100) + '%'));
    out.push(C.slider('Colour temperature', 2000, 6500, 100, () => d.kelvin, (v) => { d.kelvin = v; }, (v) => v + ' K', 'linear-gradient(90deg,#ff9a3c,#ffd9a8 45%,#fff 60%,#a9c8ff)'));
    out.push(C.chips([
      ['Candle', () => { d.kelvin = 2000; d.bright = 0.6; ctx.apply(); redraw(); }],
      ['Warm', () => { d.kelvin = 2700; d.bright = 1; ctx.apply(); redraw(); }],
      ['Neutral', () => { d.kelvin = 4000; d.bright = 1; ctx.apply(); redraw(); }],
      ['Daylight', () => { d.kelvin = 6200; d.bright = 1.2; ctx.apply(); redraw(); }],
    ]));
    if (!circuitOn(d)) out.push(C.note(`Circuit ${d.circuit} is switched off in the Rozvaděč.`));
    return { title: d.name, sub: `Light · circuit ${d.circuit}`, body: out };
  }

  const KINDS = {
    heatpump: () => ({ title: 'IVT AirModule Heat Pump', sub: 'Tepelné čerpadlo · hydrobox', body: [
      C.toggle('Power', () => devMap.heatpump.on, (v) => { devMap.heatpump.on = v; }),
      C.slider('Target heating temp', 18, 26, 0.5, () => SYS.heatpump.target, (v) => { SYS.heatpump.target = v; }, (v) => v.toFixed(1) + ' °C'),
      C.seg('Mode', [['Auto', 'Auto'], ['Heating', 'Heating'], ['Eco', 'Eco'], ['SG', 'SG Ready Solar']], () => SYS.heatpump.mode, (v) => { SYS.heatpump.mode = v; showToast('Heat pump: ' + v); }),
      C.stats([
        ['COP', () => (devMap.heatpump.on ? jit(SYS.heatpump.mode === 'Eco' ? 4.6 : 4.1, 0.12).toFixed(1) : '—')],
        ['Outdoor', () => jit(SYS.heatpump.outdoor, 0.15).toFixed(1) + ' °C'],
        ['Flow', () => (devMap.heatpump.on ? jit(SYS.heatpump.mode === 'Heating' ? 38 : 33.5, 0.3).toFixed(1) : '—') + ' °C'],
      ]),
    ] }),
    buffer: () => ({ title: 'Akumulační nádrž', sub: 'Buffer tank · 600 L', body: [
      C.stats([['Top', () => jit(44, 0.3).toFixed(1) + ' °C'], ['Bottom', () => jit(31, 0.3).toFixed(1) + ' °C'], ['Charge', () => Math.round(jit(64, 1)) + '%']]),
      C.note('Charged by the IVT heat pump; feeds underfloor heating loops.'),
    ] }),
    boiler: () => ({ title: 'Dražice OKC 300 Boiler', sub: 'Zásobník TUV · hot-water tank', body: [
      C.slider('Target water temp', 45, 65, 1, () => SYS.boiler.target, (v) => { SYS.boiler.target = v; }, (v) => v + ' °C'),
      C.toggle('Boost', () => SYS.boiler.boost, (v) => { SYS.boiler.boost = v; showToast(v ? 'Boiler boost on' : 'Boiler boost off'); }),
      C.stats([['Charge', () => Math.round(SYS.boiler.charge) + '%'], ['Tank', () => jit(SYS.boiler.target - 3, 0.4).toFixed(1) + ' °C'], ['Heater', () => (SYS.boiler.boost ? 'Boost' : 'Idle')]]),
    ] }),
    panel: () => ({ title: 'Rozvaděč · Electrical Panel', sub: 'Circuits, 3-phase load, FVE & battery', body: [
      ...['1PP', '1NP', '2NP', 'Garden', 'Pool'].map((c) => C.toggle(`Circuit ${c}`, () => SYS.panel.circuits[c], (v) => { SYS.panel.circuits[c] = v; showToast(`Circuit ${c}: ${v ? 'On' : 'Off'}`); })),
      C.stats([
        ['L1 / L2 / L3', () => { const k = totalKw() / 3; return [k * 1.1, k * 0.95, k * 0.95].map((x) => x.toFixed(1)).join(' / '); }],
        ['Load', () => totalKw().toFixed(1) + ' kW'],
        ['FVE', () => SYS.solar.kw.toFixed(1) + ' kW'],
      ]),
      C.stats([['Battery', () => Math.round(SYS.solar.soc) + '%'], ['Grid', () => (totalKw() - SYS.solar.kw >= 0 ? '↓ ' : '↑ ') + Math.abs(totalKw() - SYS.solar.kw).toFixed(1) + ' kW']]),
    ] }),
    valve: () => ({ title: 'Hlavní uzávěr vody', sub: 'Smart shutoff · vodoměr', body: [
      C.seg('Main valve', [[true, 'Open'], [false, 'Emergency Shutoff']], () => SYS.valve.open, (v) => { SYS.valve.open = v; showToast(v ? 'Water valve: Open' : 'Water valve: SHUT OFF'); redrawSoon(); }),
      C.stats([['Leak sensors', () => 'OK'], ['Today', () => (SYS.valve.open ? Math.round(SYS.valve.lday + jit(0, 1)) : SYS.valve.lday) + ' L'], ['Pressure', () => (SYS.valve.open ? jit(3.8, 0.05).toFixed(1) : '0.0') + ' bar']]),
    ] }),
    poolTech: () => ({ title: 'AstralPool Sand Filter', sub: 'Bazénová technika · pump · chlorinator · heater', body: [
      C.seg('Filtration mode', [['Auto', 'Auto'], ['On', 'On'], ['Backwash', 'Backwash'], ['Off', 'Off']], () => SYS.pool.mode, (v) => { SYS.pool.mode = v; devMap.poolTech.on = v !== 'Off'; showToast('Pool filtration: ' + v); }),
      C.stats([
        ['Flow', () => (SYS.pool.mode === 'Off' ? '0.0' : jit(SYS.pool.mode === 'Backwash' ? 14 : 9.5, 0.2).toFixed(1)) + ' m³/h'],
        ['Pressure', () => (SYS.pool.mode === 'Off' ? '0.0' : jit(SYS.pool.mode === 'Backwash' ? 1.4 : 0.9, 0.02).toFixed(2)) + ' bar'],
        ['Water', () => SYS.pool.temp.toFixed(1) + ' °C'],
      ]),
      C.stats([['pH', () => jit(7.2, 0.02).toFixed(2)], ['Redox', () => Math.round(jit(720, 3)) + ' mV'], ['Salt', () => jit(4.1, 0.03).toFixed(1) + ' g/L']]),
      C.slider('Target pool temp', 24, 32, 0.5, () => SYS.pool.target, (v) => { SYS.pool.target = v; }, (v) => v.toFixed(1) + ' °C'),
      C.toggle('Pool LEDs', () => devMap.pool.on, (v) => { devMap.pool.on = v; }),
      C.toggle('Pool cover closed', () => SYS.pool.cover, (v) => { SYS.pool.cover = v; showToast(v ? 'Pool cover: closing' : 'Pool cover: opening'); }),
    ] }),
    garageDoor: () => {
      const f = () => SYS.garage.frac, moving = () => (devMap.garageDoor.on ? f() < 0.995 : f() > 0.005);
      return { title: 'CAME Sectional Garage Door', sub: '5-panel sectional · CAME VER ceiling motor', body: [
        C.seg('', [[true, 'Open'], [false, 'Closed']], () => devMap.garageDoor.on, (v) => { devMap.garageDoor.on = v; showToast(v ? 'Garage: Opening' : 'Garage: Closing'); }),
        C.stats([
          ['Door', () => (moving() ? (devMap.garageDoor.on ? 'Opening…' : 'Closing…') : (devMap.garageDoor.on ? 'Open' : 'Closed'))],
          ['Travel', () => Math.round(f() * 100) + '%'],
          ['Motor', () => (moving() ? 'Running' : 'Idle')],
        ]),
        C.stats([['Photocell', () => 'Clear'], ['Courtesy light', () => (f() > 0.02 ? 'On' : 'Off')]]),
      ] };
    },
    jacuzzi: () => ({ title: 'Jacuzzi J-355 Outdoor Spa', sub: 'Green-roof freestanding hot tub · thermo-cedar', body: [
      C.toggle('Jets', () => SYS.jacuzzi.jets, (v) => { SYS.jacuzzi.jets = v; }),
      C.slider('Target temp', 32, 40, 0.5, () => SYS.jacuzzi.target, (v) => { SYS.jacuzzi.target = v; }, (v) => v.toFixed(1) + ' °C'),
      C.toggle('Ambient LED', () => devMap.jacuzzi.on, (v) => { devMap.jacuzzi.on = v; }),
      C.stats([['Water', () => jit(SYS.jacuzzi.target - 0.6, 0.1).toFixed(1) + ' °C'], ['Jets', () => (SYS.jacuzzi.jets ? 'On' : 'Off')]]),
    ] }),
    sauna: () => ({ title: 'Harvia Cilindro Sauna', sub: 'Cedar Finnish sauna · 1PP spa', body: [
      C.toggle('Power', () => devMap.sauna.on, (v) => { devMap.sauna.on = v; showToast(v ? 'Sauna heating to ' + SYS.sauna.target + ' °C' : 'Sauna: Off'); }),
      C.slider('Target temp', 60, 100, 1, () => SYS.sauna.target, (v) => { SYS.sauna.target = v; }, (v) => v + ' °C'),
      C.toggle('Under-bench LED', () => SYS.sauna.led, (v) => { SYS.sauna.led = v; }),
      C.toggle('Steam', () => SYS.sauna.steam, (v) => { SYS.sauna.steam = v; }),
      C.stats([['Cabin', () => (devMap.sauna.on ? Math.round(jit(SYS.sauna.target - 1.5, 0.4)) : Math.round(SYS.sauna.temp)) + ' °C'], ['Stove', () => (devMap.sauna.on ? 'Heating' : 'Off')], ['Humidity', () => (devMap.sauna.on ? (SYS.sauna.steam ? Math.round(jit(32, 1)) : Math.round(jit(12, 1))) : 40) + '%']]),
    ] }),
    ev: () => ({ title: 'Ferrari', sub: 'Parked in the garage · wallbox charging pad', body: [
      C.toggle('Charging', () => SYS.ev.charging, (v) => { SYS.ev.charging = v; showToast(v ? 'EV charging started' : 'EV charging stopped'); }),
      C.stats([['Power', () => (SYS.ev.charging ? jit(7.4, 0.05).toFixed(1) : '0.0') + ' kW'], ['Session', () => (SYS.ev.charging ? Math.round(jit(18, 0.3)) : 0) + ' kWh'], ['Solar share', () => (SYS.ev.charging ? Math.round(SYS.solar.kw / 7.4 * 100 > 100 ? 100 : SYS.solar.kw / 7.4 * 100) : 0) + '%']]),
    ] }),
    manifold: () => ({ title: 'Rozdělovač podlahového topení', sub: 'Underfloor heating manifold', body: ['1PP', '1NP', '2NP'].map((f) => C.slider(`Floor ${f}`, 17, 26, 0.5, () => SYS.floorHeat[f], (v) => { SYS.floorHeat[f] = v; }, (v) => v.toFixed(1) + ' °C')).concat([C.note('Red = supply loops, blue = return. Actuators follow the heat-pump mode.')]) }),
    pipework: () => ({ title: 'Rozvody & oběhová čerpadla', sub: 'Insulated pipework · circulation pumps', body: [
      C.stats([['Supply', () => jit(36, 0.4).toFixed(1) + ' °C'], ['Return', () => jit(30, 0.4).toFixed(1) + ' °C'], ['Pumps', () => (devMap.heatpump.on ? '3 running' : 'Idle')]]),
    ] }),
    tv: () => ({ title: 'LG OLED 55"', sub: bridgeState.connected && bridgeState.tv?.connected ? 'Live · Android TV Remote' : 'Demo (3D only)', body: [
      C.toggle('Power', () => devMap.tv.on, (v) => { devMap.tv.on = v; ctx.tvPower(v); }),
      C.chips([['Vol −', () => remoteKey('VOLUME_DOWN')], ['Vol +', () => remoteKey('VOLUME_UP')], ['Home', () => remoteKey('HOME')], ['Play/Pause', () => remoteKey('MEDIA_PLAY_PAUSE')]]),
      C.chips([['Full remote & „Pusť mi…“', () => { ctx.openDrawer(); close(); }]]),
    ] }),
    roborock: () => ({ title: 'Roborock S8 MaxV', sub: bridgeState.connected && bridgeState.roborock?.connected ? 'Live · local L01' : 'Demo (3D only)', body: [
      C.toggle('Cleaning', () => devMap.roborock.on, (v) => { devMap.roborock.on = v; ctx.roborockToggle(v); }),
      C.chips([['Locate', () => roborockCmd('/api/roborock/locate', 'Volám Roborock…')], ['Pause', () => roborockCmd('/api/roborock/pause', 'Pozastavuji…')], ['Dock', () => { devMap.roborock.on = false; ctx.apply(); roborockCmd('/api/roborock/dock', 'Posílám do stanice…'); }]]),
      C.stats([['State', () => bridgeState.roborock?.state || (devMap.roborock.on ? 'Cleaning' : 'Docked')], ['Battery', () => (bridgeState.roborock?.battery != null ? bridgeState.roborock.battery + '%' : '—')]]),
      C.chips([['TTS & full controls', () => { ctx.openDrawer(); close(); }]]),
    ] }),
    router: () => ({ title: 'Router · EconetAPS', sub: bridgeState.network ? 'Live network stats' : 'Demo values (bridge offline)', body: [
      C.stats([
        ['Router', () => (bridgeState.network?.router?.pingMs != null ? bridgeState.network.router.pingMs : Math.round(jit(2, 0.5))) + ' ms'],
        ['Internet', () => (bridgeState.network?.internet?.pingMs != null ? bridgeState.network.internet.pingMs : Math.round(jit(11, 1))) + ' ms'],
        ['Devices', () => bridgeState.network?.presence?.totalDevices ?? 24],
      ]),
      C.chips([
        ['⚡ Speed test', async () => { if (!bridgeState.connected) return showToast('Speed test needs the local Smart Bridge'); showToast('Měřím rychlost internetu (~8 s)…'); const r = await sendBridgeCommand('/api/network/speedtest', {}, 35000); showToast(r?.ok ? `↓ ${r.downloadMbps} Mbps · ↑ ${r.uploadMbps} Mbps` : 'Speed test: ' + (r?.error || 'chyba')); pollBridge(); }],
        ['Who\'s home', () => { ctx.openDrawer(); close(); }],
      ]),
    ] }),
  };
  async function remoteKey(key) {
    if (!(bridgeState.connected && bridgeState.tv?.remote?.ready)) return showToast('TV remote needs the local bridge · pair in Controls');
    const r = await sendBridgeCommand('/api/tv/remote/key', { key });
    if (!r?.ok) showToast(r?.error || 'Ovladač nepřipojen');
  }
  async function roborockCmd(ep, msg) {
    if (!bridgeState.connected || !bridgeState.roborock?.authenticated) return showToast('Roborock demo: ' + msg);
    showToast(msg); const r = await sendBridgeCommand(ep, {}, 15000); showToast(r?.ok ? (r.message || 'Hotovo') : (r?.error || 'Chyba')); pollBridge();
  }
  function totalKw() {
    let k = 0.35; // base
    for (const d of DEVICES) if (d.cat === 'light' && lightOn(d)) k += 0.06 * d.bright;
    if (devMap.heatpump.on) k += SYS.heatpump.mode === 'Eco' ? 0.8 : 1.6;
    if (SYS.boiler.boost) k += 2.0;
    if (devMap.poolTech.on && SYS.pool.mode !== 'Off' && SYS.panel.circuits.Pool) k += 0.7;
    if (devMap.sauna.on && SYS.panel.circuits['1PP']) k += 0.35 + (SYS.sauna.target - 60) / 40 * 2.2;   // Harvia 6–9 kW stove at duty cycle
    if (SYS.ev.charging) k += 7.4;
    return k;
  }

  let redrawTimer = null;
  const redrawSoon = () => { clearTimeout(redrawTimer); redrawTimer = setTimeout(() => currentId && open(currentId, lastPt.x, lastPt.y, true), 0); };
  let lastPt = { x: 0, y: 0 };
  const redraw = () => currentId && open(currentId, lastPt.x, lastPt.y, true);

  function open(id, x, y, keepPos = false) {
    const kind = cardKind(id);
    const spec = kind === 'light' ? lightCard(devMap[id]) : KINDS[kind] ? KINDS[kind]() : null;
    if (!spec) return false;
    currentId = id; lastPt = { x, y }; statFns = [];
    card.innerHTML = '';
    const head = el('div', 'cc-title-row');
    const t = el('div'); t.append(el('div', 'cc-title', spec.title), el('div', 'cc-sub', spec.sub));
    const x_ = el('button', 'pop-close', '✕'); x_.onclick = close;
    head.append(t, x_); card.append(head);
    spec.body.forEach((n) => card.append(n));
    // dock the card at the screen edge opposite the click so it never covers the target
    card.classList.remove('hidden', 'left', 'right');
    card.classList.add(x > window.innerWidth * 0.5 ? 'left' : 'right');
    clearInterval(tickTimer);
    tickTimer = setInterval(() => statFns.forEach((f) => f()), 500);   // card telemetry <= 2 Hz
    return true;
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  return { open, close, isOpen: () => currentId, currentId: () => currentId, totalKw, redraw };
}
