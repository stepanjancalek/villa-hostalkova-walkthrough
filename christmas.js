// 🎄 Vánoce — three separate buttons:
//   🎄 Přání    — says "Veselé Vánoce a šťastný Nový rok!"
//   🔔 Rolničky — Jingle Bells / Rolničky bell melody + Czech lyrics with live lyric card
//   💃 Taneček  — live Roborock dance via the local Smart Bridge + 3D vacuum dance
// Přání and Rolničky share the audio (starting one stops the other); Taneček runs independently,
// so Rolničky + Taneček can play together. Clicking an active button stops it.
// Voice and music play from the device/browser speaker: stock Roborock firmware cannot play custom audio.
import { showToast } from './ui.js';
import { BRIDGE_URL } from './bridge.js';

const GREETING = 'Veselé Vánoce a šťastný Nový rok!';
const BUTTONS = [
  { id: 'prani', label: '🎄 Přání', stop: '⏹ Přání', title: 'Roborock popřeje: Veselé Vánoce a šťastný Nový rok!' },
  { id: 'rolnicky', label: '🔔 Rolničky', stop: '⏹ Rolničky', title: 'Zazpívá koledu Rolničky, rolničky' },
  { id: 'tanec', label: '💃 Taneček', stop: '⏹ Taneček', title: 'Roborock zatancuje' },
];

// Verified lyrics (Vladimír Dvořák): refrén, sloka 1, refrén.
const REFRAIN = [
  'Rolničky, rolničky, kdopak vám dal hlas?',
  'Kašpárek maličký, anebo děda Mráz?',
  'Rolničky, rolničky, co to zvoní v nich?',
  'Maminčiny písničky, Vánoce a sníh.',
];
const VERSE = [
  'Sláva, už je sníh, jedem na saních,',
  'kluci křičí, zvonek zní, jenom táta ztich.',
  'Kouká na syna, uši napíná,',
  'co to slyší v rolničkách? Na co vzpomíná?',
];
// Each lyric line spans one 8-beat phrase (4 s at 120 BPM).
const SONG = [...REFRAIN, ...VERSE, ...REFRAIN];

// Jingle Bells / Rolničky, in C (MIDI numbers), [note, beats].
const E = 64, F = 65, G = 67, D = 62, C = 60;
const CHORUS = [[E,1],[E,1],[E,2],[E,1],[E,1],[E,2],[E,1],[G,1],[C,1.5],[D,0.5],[E,4],
  [F,1],[F,1],[F,1.5],[F,0.5],[F,1],[E,1],[E,1],[E,0.5],[E,0.5],[E,1],[D,1],[D,1],[E,1],[D,2],[G,2]];
const VERSE_M = [[E,1],[E,1],[E,2],[E,1],[E,1],[E,2],[E,1],[G,1],[C,1.5],[D,0.5],[E,4],
  [F,1],[F,1],[F,1],[F,1],[F,1],[E,1],[E,1],[E,0.5],[E,0.5],[G,1],[G,1],[F,1],[D,1],[C,4]];
const MELODY = [...CHORUS, ...CHORUS, ...VERSE_M, ...VERSE_M, ...CHORUS, ...CHORUS];
const BEAT = 0.5; // 120 BPM

// audio state: which of 'prani' | 'rolnicky' currently owns the sound (or null)
let audioOwner = null;
let audioRun = 0;
let audioCtx = null;
let master = null;
let activeNodes = [];

// dance state (independent of audio)
let dancing = false;
let danceRun = 0;
let danceStarted = false;
let robotPoll = null;

const buttons = new Set();

// ---------------------------------------------------------------- UI
function ensureStyles() {
  if (document.getElementById('xmas-style')) return;
  const s = document.createElement('style');
  s.id = 'xmas-style';
  s.textContent = `
.xmas-btn{display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-family:inherit;font-weight:600;white-space:nowrap;
  border-radius:999px;border:1px solid rgba(232,72,72,.55);background:linear-gradient(135deg,rgba(190,32,42,.55),rgba(28,110,62,.55));
  color:#fff6e6 !important;-webkit-text-fill-color:#fff6e6;font-size:12.5px;line-height:1.2;padding:7px 12px;box-shadow:0 4px 18px rgba(0,0,0,.28),inset 0 1px 0 rgba(255,255,255,.18);transition:transform .15s ease,filter .15s ease}
.xmas-btn:hover{filter:brightness(1.15)}
.xmas-btn:active{transform:scale(.97)}
.xmas-btn.on{background:linear-gradient(135deg,rgba(200,40,40,.85),rgba(30,130,70,.85));animation:xmasPulse 1.2s ease-in-out infinite}
@keyframes xmasPulse{0%,100%{box-shadow:0 0 0 0 rgba(255,200,90,.45)}50%{box-shadow:0 0 0 8px rgba(255,200,90,0)}}
.xmas-group{display:inline-flex;gap:6px;flex-wrap:wrap;align-items:center}
#xmas-top{position:fixed;left:14px;top:58px;z-index:30}
#xmas-top .xmas-btn{padding:8px 12px;font-size:12.5px;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.xmas-group.live .xmas-btn{padding:6px 10px;font-size:12px}
.xmas-group.card .xmas-btn{padding:6px 10px;font-size:12px}
#xmas-lyrics{position:fixed;left:50%;bottom:150px;transform:translateX(-50%);z-index:45;max-width:min(560px,92vw);
  padding:14px 22px 16px;border-radius:18px;text-align:center;color:#fff8ea;pointer-events:none;
  background:linear-gradient(160deg,rgba(120,18,26,.86),rgba(14,70,40,.86));border:1px solid rgba(255,214,130,.45);
  box-shadow:0 10px 40px rgba(0,0,0,.45);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);
  opacity:1;transition:opacity .35s ease}
#xmas-lyrics.hidden{opacity:0}
#xmas-lyrics .xl-head{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#ffd98a;margin-bottom:6px}
#xmas-lyrics .xl-line{font-size:20px;font-weight:700;line-height:1.3;text-shadow:0 2px 8px rgba(0,0,0,.4)}
#xmas-lyrics .xl-sub{font-size:11.5px;margin-top:6px;opacity:.8;min-height:14px}
#xmas-snow{position:fixed;inset:0;pointer-events:none;z-index:29;overflow:hidden}
#xmas-snow i{position:absolute;top:-12px;color:#fff;opacity:.85;animation:xmasFall linear forwards;font-style:normal}
@keyframes xmasFall{to{transform:translateY(105vh) rotate(360deg);opacity:.1}}
@media (max-width:640px){#xmas-top{top:54px;left:10px}#xmas-top .xmas-btn{font-size:12px;padding:7px 10px}#xmas-lyrics{bottom:170px}#xmas-lyrics .xl-line{font-size:17px}}
`;
  document.head.appendChild(s);
}

function isActive(id) { return id === 'tanec' ? dancing : audioOwner === id; }

function makeGroup(kind) {
  const g = document.createElement('div');
  g.className = 'xmas-group ' + kind;
  g.dataset.xmasGroup = '1';
  for (const b of BUTTONS) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'xmas-btn';
    el.dataset.xmas = b.id;
    el.title = b.title;
    el.textContent = b.label;
    el.addEventListener('click', (e) => { e.stopPropagation(); toggle(b.id); });
    g.appendChild(el);
    buttons.add(el);
  }
  refreshButtons();
  return g;
}

function refreshButtons() {
  for (const el of buttons) {
    // NOTE: buttons are refreshed while their group is still detached, so only drop ones that were attached before
    if (!el.isConnected) { if (el.dataset.xmasSeen) buttons.delete(el); continue; }
    el.dataset.xmasSeen = '1';
    const b = BUTTONS.find((x) => x.id === el.dataset.xmas);
    const on = isActive(b.id);
    el.textContent = on ? b.stop : b.label;
    el.classList.toggle('on', on);
  }
}

// Put the 3 buttons into the Roborock cards (3D popover + live bridge card) whenever they are (re)rendered.
function injectIntoCards() {
  const dev = document.getElementById('dev-card');
  if (dev && !dev.classList.contains('hidden') && /Roborock/i.test(dev.querySelector('.cc-title')?.textContent || '') && !dev.querySelector('[data-xmas-group]')) {
    const row = document.createElement('div');
    row.className = 'cc-chips';
    row.appendChild(makeGroup('card'));
    dev.appendChild(row);
  }
  document.querySelectorAll('#live-cards .live-card').forEach((card) => {
    // the live card is titled with the device name (e.g. "Qrevo 2 Pro Series"), so detect it by its Roborock controls
    const isRr = card.querySelector('[data-act^="rr-"]') || /Roborock|Qrevo/i.test(card.querySelector('.live-card-title')?.textContent || '');
    if (!isRr || card.querySelector('[data-xmas-group]')) return;
    const row = document.createElement('div');
    row.className = 'live-btn-row';
    row.style.marginBottom = '6px';
    row.appendChild(makeGroup('live'));
    const anchor = card.querySelector('.live-btn-row');
    if (anchor) anchor.after(row); else card.appendChild(row);
  });
}

let lyricEl = null;
function showLyric(head, line, sub = '') {
  if (!lyricEl) {
    lyricEl = document.createElement('div');
    lyricEl.id = 'xmas-lyrics';
    document.body.appendChild(lyricEl);
  }
  lyricEl.innerHTML = '';
  const h = document.createElement('div'); h.className = 'xl-head'; h.textContent = head;
  const l = document.createElement('div'); l.className = 'xl-line'; l.textContent = line;
  const s = document.createElement('div'); s.className = 'xl-sub'; s.textContent = sub;
  lyricEl.append(h, l, s);
  lyricEl.classList.remove('hidden');
}
let hideTimer = null;
function hideLyric(delay = 0) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!audioOwner && lyricEl) lyricEl.classList.add('hidden'); }, delay);
}

function snowfall() {
  if (document.getElementById('xmas-snow')) return;
  const box = document.createElement('div');
  box.id = 'xmas-snow';
  for (let i = 0; i < 36; i++) {
    const f = document.createElement('i');
    f.textContent = i % 3 ? '❄' : '❅';
    f.style.left = Math.random() * 100 + 'vw';
    f.style.fontSize = 10 + Math.random() * 14 + 'px';
    f.style.animationDuration = 4 + Math.random() * 4 + 's';
    f.style.animationDelay = Math.random() * 2 + 's';
    box.appendChild(f);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 11000);
}

// ---------------------------------------------------------------- Audio
function midiHz(n) { return 440 * Math.pow(2, (n - 69) / 12); }

function setupAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx) audioCtx = new AC();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  master = audioCtx.createGain();
  master.gain.value = 0.9;
  master.connect(audioCtx.destination);
  return audioCtx;
}

// Warm glockenspiel / sleigh-bell chime: fundamental + bell partials with fast attack and exponential decay.
function chime(freq, t, dur, gain = 0.22) {
  const ctx = audioCtx;
  [[1, 1], [2.0, 0.35], [3.01, 0.14], [4.2, 0.06]].forEach(([mult, amp]) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = freq * mult;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain * amp, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.05);
    activeNodes.push(o);
  });
}

let noiseBuf = null;
function jingle(t, gain = 0.05) {
  const ctx = audioCtx;
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  }
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 6500; bp.Q.value = 1.2;
  const g = ctx.createGain(); g.gain.value = gain;
  src.connect(bp); bp.connect(g); g.connect(master);
  src.start(t);
  activeNodes.push(src);
}

function playMelody(startAt) {
  let beat = 0;
  for (const [n, beats] of MELODY) {
    if (n) chime(midiHz(n), startAt + beat * BEAT, Math.max(0.45, beats * BEAT * 1.1));
    beat += beats;
  }
  for (let b = 0; b < beat; b++) jingle(startAt + b * BEAT, b % 2 ? 0.035 : 0.055);
  [C, E, G, C + 12].forEach((n) => chime(midiHz(n), startAt + beat * BEAT, 2.2, 0.16));
  return beat * BEAT;
}

function stopAudio() {
  for (const n of activeNodes) { try { n.stop(); } catch {} }
  activeNodes = [];
  if (master) { try { master.disconnect(); } catch {} master = null; }
  try { window.speechSynthesis?.cancel(); } catch {}
}

let czVoice = null;
function pickCzechVoice() {
  const vs = window.speechSynthesis?.getVoices?.() || [];
  czVoice = vs.find((v) => /^cs/i.test(v.lang) && /zuzana|iveta/i.test(v.name)) || vs.find((v) => /^cs/i.test(v.lang)) || null;
}
try { window.speechSynthesis?.addEventListener?.('voiceschanged', pickCzechVoice); } catch {}

function speak(text, { rate = 0.95, pitch = 1.05 } = {}) {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') { setTimeout(resolve, Math.min(6000, 400 + text.length * 70)); return; }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'cs-CZ';
    if (czVoice) u.voice = czVoice;
    u.rate = rate; u.pitch = pitch; u.volume = 1;
    let done = false;
    const fin = () => { if (!done) { done = true; resolve(); } };
    u.onend = fin; u.onerror = fin;
    setTimeout(fin, 2500 + text.length * 140); // safety net if onend never fires
    synth.speak(u);
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Stops whatever audio is playing (greeting or carol). Does NOT touch the dance.
function stopAudioOwner() {
  audioRun++;
  audioOwner = null;
  stopAudio();
  refreshButtons();
}

// ---------------------------------------------------------------- 1. Přání
async function runGreeting() {
  stopAudioOwner();
  const id = ++audioRun;
  audioOwner = 'prani';
  refreshButtons();
  pickCzechVoice();
  snowfall();
  showLyric('🎄 Roborock přeje', GREETING);
  await speak(GREETING, { rate: 0.92, pitch: 1.05 });
  if (id !== audioRun) return;
  audioOwner = null;
  refreshButtons();
  hideLyric(2500);
}

// ---------------------------------------------------------------- 2. Rolničky
async function runCarol() {
  stopAudioOwner();
  const id = ++audioRun;
  audioOwner = 'rolnicky';
  refreshButtons();
  pickCzechVoice();
  setupAudio();
  snowfall();

  if (audioCtx && master) {
    const t0 = audioCtx.currentTime + 0.1;
    playMelody(t0);
    showLyric('🔔 Rolničky, rolničky', '♪ ♫ ♪', 'hudba');
    // lyrics start after a 16-beat bell intro; each line = one 8-beat phrase
    for (let i = 0; i < SONG.length; i++) {
      const at = 16 * BEAT + i * 8 * BEAT;
      const delay = (t0 + at - audioCtx.currentTime) * 1000;
      if (delay > 0) await wait(delay);
      if (id !== audioRun) return;
      showLyric('🔔 Rolničky, rolničky', SONG[i]);
      await speak(SONG[i], { rate: 1.08, pitch: 1.12 });
    }
    const endDelay = (t0 + (16 + SONG.length * 8 + 4) * BEAT - audioCtx.currentTime) * 1000;
    if (endDelay > 0) await wait(endDelay);
  } else {
    for (const line of SONG) { if (id !== audioRun) return; showLyric('🔔 Rolničky, rolničky', line); await speak(line); }
  }
  if (id !== audioRun) return;
  audioOwner = null;
  refreshButtons();
  hideLyric(3000);
}

// ---------------------------------------------------------------- 3. Taneček
async function bridgePost(path, body = {}, timeoutMs = 8000) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const r = await fetch(BRIDGE_URL + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    clearTimeout(t);
    return await r.json();
  } catch (e) {
    return { ok: false, offline: true, error: e.message || 'bridge unreachable' };
  }
}

function setSceneDance(on) {
  window.dispatchEvent(new CustomEvent('villa-christmas-dance', { detail: !!on }));
}

async function startDance() {
  const id = ++danceRun;
  dancing = true;
  refreshButtons();
  setSceneDance(true);
  snowfall();
  showToast('💃 Roborock tančí ve 3D…');
  const res = await bridgePost('/api/roborock/christmas-dance', { maxMs: 120000 });
  if (id !== danceRun) { if (res?.ok) bridgePost('/api/roborock/stop-dance', {}, 16000); return; }
  if (res?.ok) {
    danceStarted = true;
    showToast('💃 Roborock tančí!');
    robotPoll = setInterval(async () => {
      try {
        const s = await (await fetch(BRIDGE_URL + '/api/roborock/christmas-dance')).json();
        if (s?.error && dancing) showToast('Roborock: ' + s.error);
        if (!s?.running && dancing && danceStarted) {
          // bridge finished on its own (max duration) -> end the 3D dance too
          danceStarted = false;
          await stopDance(false);
        }
      } catch {}
    }, 4000);
  } else if (res?.offline || /unreachable|Failed to fetch|abort/i.test(res?.error || '')) {
    const https = location.protocol === 'https:';
    showToast(https ? 'Tanec ve 3D běží · živý Roborock: otevři http://localhost:8765/ na MacBooku' : 'Smart Bridge neběží — tančí jen Roborock ve 3D');
  } else {
    showToast('Roborock: ' + (res?.error || 'tanec se nespustil') + ' · tančí jen 3D model');
  }
}

async function stopDance(tellBridge = true) {
  danceRun++;
  dancing = false;
  refreshButtons();
  setSceneDance(false);
  if (robotPoll) { clearInterval(robotPoll); robotPoll = null; }
  if (danceStarted) {
    danceStarted = false;
    if (tellBridge) await bridgePost('/api/roborock/stop-dance', {}, 16000);
  }
}

function toggle(id) {
  if (id === 'tanec') { if (dancing) stopDance(true); else startDance(); return; }
  if (audioOwner === id) { stopAudioOwner(); hideLyric(300); return; }
  if (id === 'prani') runGreeting(); else runCarol();
}

function init() {
  ensureStyles();
  const top = makeGroup('top');
  top.id = 'xmas-top';
  document.body.appendChild(top);
  const mo = new MutationObserver(() => injectIntoCards());
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  injectIntoCards();
  window.addEventListener('pagehide', () => {
    stopAudio();
    if (danceStarted) navigator.sendBeacon?.(BRIDGE_URL + '/api/roborock/stop-dance');
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
