// Smart Bridge integration (live local Wi-Fi: LG/Android TV remote, Roborock Qrevo, router stats, Czech TTS).
// Every /api/... endpoint is unchanged from v4; when no bridge is reachable the UI falls back to demo state.
import { showToast } from './ui.js';

let devMapRef = null;
let onStateChange = () => {};
export function initBridge(devMap, onChange) {
  devMapRef = devMap;
  if (onChange) onStateChange = onChange;
  pollBridge();
  setInterval(() => { if (!document.hidden) pollBridge(); }, 10000);
}

// The bridge only exists on the home LAN. Auto-probing it from GitHub Pages / a static preview would put a failed request
// (NETFAIL) in the console on every poll, so the network is touched ONLY when:
//   - the page itself is served from localhost / 127.0.0.1 on the bridge port 8765, or an explicit ?bridge=<url> is given, or
//   - the user explicitly clicks the Bridge pill (probeBridgeOnDemand).
const LOCAL_HOST = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
const EXPLICIT_BRIDGE = new URLSearchParams(window.location.search).get('bridge');
let probeEnabled = !!EXPLICIT_BRIDGE || (LOCAL_HOST && window.location.port === '8765');
export function probeBridgeOnDemand() {
  probeEnabled = true;
  return pollBridge();
}

export const BRIDGE_URL = (() => {
  const qs = new URLSearchParams(window.location.search).get('bridge');
  if (qs) return qs.replace(/\/+$/, '');
  if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
    if (window.location.port === '8765') return window.location.origin;
  }
  return 'http://127.0.0.1:8765';
})();

export const bridgeState = {
  connected: false,
  tv: null,
  roborock: null,
  network: null,
  speedTesting: false,
  showtimeBusy: false,
};

export async function sendBridgeCommand(path, body = {}, timeoutMs = 12000) {
  if (!probeEnabled) return { ok: false, error: 'Bridge offline (demo mode)' };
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

export function renderBridgeUI() {
  const pill = document.getElementById('bridge-pill');
  const label = document.getElementById('bridge-label');
  const popSub = document.getElementById('drawer-sub');
  const liveSec = document.getElementById('live-section');
  const liveCards = document.getElementById('live-cards');
  if (!pill || !label) return;

  if (!bridgeState.connected) {
    pill.classList.remove('live');
    label.textContent = 'Demo';
    if (popSub) popSub.textContent = 'Click anything in 3D · Demo Mode (local bridge offline)';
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

  // --- 2. Roborock Qrevo 2 Pro Series + Czech voice on TV ---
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
        <button class="live-btn fun" data-act="rr-showtime">Ukázka</button>
        <button class="live-btn fun" data-act="rr-dance">Otočka</button>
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
    bindRr('[data-act="rr-showtime"]', '/api/roborock/showtime', 'Spouštím ukázku…', 25000);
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

export async function pollBridge() {
  if (!probeEnabled) return;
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
    if (devMapRef) {
      if (data.tv?.name) devMapRef.tv.name = data.tv.name;
      if (data.roborock?.name) devMapRef.roborock.name = data.roborock.name;
    }
    renderBridgeUI();
    onStateChange();
  } catch {
    if (bridgeState.connected) {
      bridgeState.connected = false;
      renderBridgeUI();
      onStateChange();
    }
  }
}
