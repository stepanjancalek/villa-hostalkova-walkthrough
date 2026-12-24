// 🎄 Vánoční tanec & Rolničky — greeting + Czech carol "Rolničky, rolničky" (bell melody in Web Audio,
// Czech voice via the browser's speech synthesis) + live Roborock dance through the local Smart Bridge.
// Voice and music play from the device/browser speaker: stock Roborock firmware cannot play custom audio.
import { showToast } from './ui.js';
import { BRIDGE_URL } from './bridge.js';

const LABEL = '🎄 Vánoční tanec & Rolničky';
const STOP_LABEL = '⏹ Zastavit Vánoce';
const GREETING = 'Veselé Vánoce a šťastný Nový rok!';

// Verified lyrics (Vladimír Dvořák): refrén, sloka 1, refrén.
const REFRAIN = [
  ['Rolničky, rolničky, kdopak vám dal hlas?', 'Rolničky, rolničky,'],
  ['Kašpárek maličký, anebo děda Mráz?', 'kdopak vám dal hlas?'],
  ['Rolničky, rolničky, co to zvoní v nich?', 'Rolničky, rolničky,'],
  ['Maminčiny písničky, Vánoce a sníh.', 'co to zvoní v nich?'],
];
const VERSE = [
  ['Sláva, už je sníh, jedem na saních,', 'Sláva, už je sníh,'],
  ['kluci křičí, zvonek zní, jenom táta ztich.', 'jedem na saních,'],
  ['Kouká na syna, uši napíná,', 'Kouká na syna,'],
  ['co to slyší v rolničkách? Na co vzpomíná?', 'uši napíná,'],
];
// Each lyric line spans one 8-beat phrase (4 s at 120 BPM).
const SONG = [...REFRAIN, ...VERSE, ...REFRAIN];

// Jingle Bells / Rolničky, in C (MIDI numbers), [note, beats]; 0 = rest.
const E = 64, F = 65, G = 67, D = 62, C = 60, A = 69;
const CHORUS = [[E,1],[E,1],[E,2],[E,1],[E,1],[E,2],[E,1],[G,1],[C,1.5],[D,0.5],[E,4],
  [F,1],[F,1],[F,1.5],[F,0.5],[F,1],[E,1],[E,1],[E,0.5],[E,0.5],[E,1],[D,1],[D,1],[E,1],[D,2],[G,2]];
const VERSE_M = [[E,1],[E,1],[E,2],[E,1],[E,1],[E,2],[E,1],[G,1],[C,1.5],[D,0.5],[E,4],
  [F,1],[F,1],[F,1],[F,1],[F,1],[E,1],[E,1],[E,0.5],[E,0.5],[G,1],[G,1],[F,1],[D,1],[C,4]];
const MELODY = [...CHORUS, ...CHORUS, ...VERSE_M, ...VERSE_M, ...CHORUS, ...CHORUS];
const BEAT = 0.5; // 120 BPM

let running = false;
let runId = 0;
let audioCtx = null;
let master = null;
let activeNodes = [];
let danceStarted = false;
let robotPoll = null;
const buttons = new Set();

// ---------------------------------------------------------------- UI
function ensureStyles() {
  if (document.getElementById('xmas-style')) return;
  const s = document.createElement('style');
  s.id = 'xmas-style';
  s.textContent = `
.xmas-btn{display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-family:inherit;font-weight:600;
  border-radius:999px;border:1px solid rgba(232,72,72,.55);background:linear-gradient(135deg,rgba(190,32,42,.55),rgba(28,110,62,.55));
  color:#fff6e6;box-shadow:0 4px 18px rgba(0,0,0,.28),inset 0 1px 0 rgba(255,255,255,.18);transition:transform .15s ease,filter .15s ease}
.xmas-btn:hover{filter:brightness(1.15)}
.xmas-btn:active{transform:scale(.97)}
.xmas-btn.on{background:linear-gradient(135deg,rgba(200,40,40,.85),rgba(30,130,70,.85));animation:xmasPulse 1.2s ease-in-out infinite}
@keyframes xmasPulse{0%,100%{box-shadow:0 0 0 0 rgba(255,200,90,.45)}50%{box-shadow:0 0 0 8px rgba(255,200,90,0)}}
#xmas-top{position:fixed;left:14px;top:58px;z-index:30;padding:8px 14px;font-size:12.5px;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.xmas-btn.live-btn{padding:6px 10px;font-size:11.5px}
.xmas-btn.cc-chip{padding:5px 10px;font-size:11.5px}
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
@media (max-width:640px){#xmas-top{top:54px;left:10px;font-size:12px;padding:7px 12px}#xmas-lyrics{bottom:170px}#xmas-lyrics .xl-line{font-size:17px}}
`;
  document.head.appendChild(s);
}

function makeButton(extraClass) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'xmas-btn ' + extraClass;
  b.dataset.xmas = '1';
  b.textContent = running ? STOP_LABEL : LABEL;
  b.title = 'Roborock popřeje, zazpívá Rolničky a zatancuje';
  if (running) b.classList.add('on');
  b.addEventListener('click', (e) => { e.stopPropagation(); toggleChristmas(); });
  buttons.add(b);
  return b;
}

function refreshButtons() {
  for (const b of buttons) {
    if (!b.isConnected) { buttons.delete(b); continue; }
    b.textContent = running ? STOP_LABEL : LABEL;
    b.classList.toggle('on', running);
  }
}

// Put the button into the Roborock cards (3D popover + live bridge card) whenever they are (re)rendered.
function injectIntoCards() {
  const dev = document.getElementById('dev-card');
  if (dev && !dev.classList.contains('hidden') && /Roborock/i.test(dev.querySelector('.cc-title')?.textContent || '') && !dev.querySelector('[data-xmas]')) {
    const row = document.createElement('div');
    row.className = 'cc-chips';
    row.appendChild(makeButton('cc-chip'));
    dev.appendChild(row);
  }
  document.querySelectorAll('#live-cards .live-card').forEach((card) => {
    if (!/Roborock/i.test(card.querySelector('.live-card-title')?.textContent || '') || card.querySelector('[data-xmas]')) return;
    const row = document.createElement('div');
    row.className = 'live-btn-row';
    row.style.marginBottom = '6px';
    row.appendChild(makeButton('live-btn'));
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
function hideLyric(delay = 0) {
  setTimeout(() => { if (!running && lyricEl) lyricEl.classList.add('hidden'); }, delay);
}

function snowfall() {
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

// Soft sleigh-bell "shake" on each beat: short band-passed noise burst.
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
  const totalBeats = beat;
  for (let b = 0; b < totalBeats; b++) jingle(startAt + b * BEAT, b % 2 ? 0.035 : 0.055);
  // closing chord
  [C, E, G, C + 12].forEach((n) => chime(midiHz(n), startAt + totalBeats * BEAT, 2.2, 0.16));
  return totalBeats * BEAT;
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

// ---------------------------------------------------------------- Bridge (live Roborock)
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

async function startRobotDance(id) {
  const res = await bridgePost('/api/roborock/christmas-dance', { maxMs: 120000 });
  if (id !== runId) { if (res?.ok) bridgePost('/api/roborock/stop-dance'); return; }
  if (res?.ok) {
    danceStarted = true;
    showToast('🤖 Roborock tančí!');
    robotPoll = setInterval(async () => {
      try {
        const s = await (await fetch(BRIDGE_URL + '/api/roborock/christmas-dance')).json();
        if (s?.error && running) showToast('Roborock: ' + s.error);
        if (!s?.running) { clearInterval(robotPoll); robotPoll = null; }
      } catch {}
    }, 4000);
  } else if (res?.offline || /unreachable|Failed to fetch|abort/i.test(res?.error || '')) {
    const https = location.protocol === 'https:';
    showToast(https ? 'Hudba a tanec ve 3D běží · živý Roborock: otevři http://localhost:8765/ na MacBooku' : 'Smart Bridge neběží — hudba a tanec ve 3D pokračují');
  } else {
    showToast('Roborock: ' + (res?.error || 'tanec se nespustil') + ' · hudba pokračuje');
  }
}

async function stopRobotDance() {
  if (robotPoll) { clearInterval(robotPoll); robotPoll = null; }
  if (danceStarted) { danceStarted = false; await bridgePost('/api/roborock/stop-dance', {}, 16000); }
}

// ---------------------------------------------------------------- Sequence
async function runShow() {
  const id = ++runId;
  running = true;
  refreshButtons();
  pickCzechVoice();
  setupAudio();
  setSceneDance(true);
  snowfall();
  startRobotDance(id);

  // 1. Greeting
  showLyric('🎄 Roborock přeje', GREETING);
  await speak(GREETING, { rate: 0.92, pitch: 1.05 });
  if (id !== runId) return;
  await wait(350);

  // 2. Bell intro (first 4 bars = 16 beats) then the carol with live lyrics
  if (audioCtx && master) {
    const t0 = audioCtx.currentTime + 0.1;
    playMelody(t0);
    showLyric('🔔 Rolničky, rolničky', '♪ ♫ ♪', 'hudba');
    // lyrics: each line = one 8-beat phrase; singing starts after the 16-beat intro
    for (let i = 0; i < SONG.length; i++) {
      const at = 16 * BEAT + i * 8 * BEAT;
      const delay = (t0 + at - audioCtx.currentTime) * 1000;
      if (delay > 0) await wait(delay);
      if (id !== runId) return;
      showLyric('🔔 Rolničky, rolničky', SONG[i][0]);
      await speak(SONG[i][0], { rate: 1.08, pitch: 1.12 });
    }
    const endDelay = (t0 + (16 + SONG.length * 8 + 4) * BEAT - audioCtx.currentTime) * 1000;
    if (endDelay > 0) await wait(endDelay);
  } else {
    for (const line of SONG) { if (id !== runId) return; showLyric('🔔 Rolničky, rolničky', line[0]); await speak(line[0]); }
  }
  if (id !== runId) return;
  showLyric('🎄', GREETING);
  await speak(GREETING, { rate: 0.95 });
  if (id !== runId) return;
  await finish(false);
}

async function finish(byUser) {
  runId++;
  running = false;
  stopAudio();
  setSceneDance(false);
  refreshButtons();
  await stopRobotDance();
  if (byUser) showLyric('⏹', 'Vánoční vystoupení zastaveno');
  hideLyric(byUser ? 1800 : 3500);
}

export function toggleChristmas() {
  if (running) finish(true); else runShow();
}

function init() {
  ensureStyles();
  const top = makeButton('');
  top.id = 'xmas-top';
  document.body.appendChild(top);
  const mo = new MutationObserver(() => injectIntoCards());
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  injectIntoCards();
  window.addEventListener('pagehide', () => { if (running) { stopAudio(); if (danceStarted) navigator.sendBeacon?.(BRIDGE_URL + '/api/roborock/stop-dance'); } });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
