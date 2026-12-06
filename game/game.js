import { tr, localeTag } from '../src/i18n.js'
import './theme.js'

// Only compiler-marked interface labels are localized; player names and scores
// are rendered by the game as usual.
document.title = tr(document.title)
document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = tr(el.dataset.i18n) })
for (const attr of ['aria-label', 'placeholder', 'title']) {
  document.querySelectorAll('[data-i18n-' + attr + ']').forEach(el => el.setAttribute(attr, tr(el.getAttribute('data-i18n-' + attr))))
}


(() => {
'use strict';

const $ = (id) => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const randi = (a, b) => Math.floor(rand(a, b + 1));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
const TAU = Math.PI * 2;
function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const Store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { /* noop */ } },
};

const CFG = {
  HORIZON: 0.30,          // горизонт — верхняя треть экрана
  PLAYER_Y: 0.82,         // где на экране стоят санки
  ROAD_FRAC: 0.80,        // ширина дороги (по бортикам) на линии санок = 80% ширины экрана
  TRACK_EDGE: 1.08,       // полуширина полотна в мировых единицах
  CAM_FOLLOW: 0.25,       // насколько камера следует за санками (края дороги не обрезаются)
  ZS: 6,                  // «глубина» перспективы
  SPAWN_Z: 100,           // дальность появления объектов
  NEAR_Z: -1.7,           // низ экрана
  REMOVE_Z: -3.6,         // объект полностью ушёл за экран
  BASE_SPEED: 21, MAX_SPEED: 46, SPEED_STEP: 1.5, MENU_SPEED: 11, // +1.5 ед/с за каждые 100 м
  LANES: [-0.84, -0.42, 0, 0.42, 0.84],
  X_LIMIT: 0.86,
  HIT_DZ: 0.32,
  JUMP_V: 3.5, GRAVITY: 9.6,
  SNOW_TIME: 2.5, LANTERN_GAP: 36, INVULN: 0.7,
};


const HB = 0.78;
const VIS = { player: 0.22, tree: 0.27, drift: 0.31, log: 0.43, longLog: 1.12, mouse: 0.13 };
CFG.PHW = VIS.player * HB; // ≈0.17
const DEF = {
  tree:     { hw: VIS.tree * HB, jump: Infinity, cause: tr("Врезались в пушистую ёлку!") },
  drift:    { hw: VIS.drift * HB, core: VIS.drift * 0.42, jump: 0.17, cause: tr("Нырнули прямо в сугроб!") },
  log:      { hw: VIS.log * HB, jump: 0.15, cause: tr("Споткнулись о бревно!") },
  longLog:  { hw: VIS.longLog * HB, jump: 0.15, cause: tr("Не перепрыгнули бревно!") },
  mouse:    { hw: VIS.mouse * HB, jump: 0.13, cause: tr("Мышь Мышиного короля оказалась хитрее!") },
  crack:    { jump: 0.04, cause: tr("Провалились в ледяную проталину!") }, // hw задаётся у объекта
  gift:     { hw: 0.19 },  // бонусы, наоборот, собираются щедро
  snowball: { hw: 0.19 },
};

const tg = window.Telegram && window.Telegram.WebApp;
const tgAtLeast = (v) => { try { return !!(tg && tg.isVersionAtLeast && tg.isVersionAtLeast(v)); } catch (e) { return false; } };
function tgInit() {
  if (!tg) return;
  try { tg.ready(); } catch (e) {}
  try { tg.expand(); } catch (e) {}
  try { if (tgAtLeast('6.1')) { tg.setHeaderColor('#0e2a1e'); tg.setBackgroundColor('#0e2a1e'); } } catch (e) {}
  try { if (typeof tg.disableVerticalSwipes === 'function') tg.disableVerticalSwipes(); } catch (e) {}
 
  const mobile = tg.platform === 'ios' || tg.platform === 'android';
  try { if (mobile && tgAtLeast('8.0') && window.self === window.top) { tg.requestFullscreen(); tg.lockOrientation(); } } catch (e) {}
  try { tg.onEvent('viewportChanged', () => resize()); } catch (e) {}
  try { tg.onEvent('fullscreenChanged', () => resize()); } catch (e) {}
}
function haptic(type) {
  try {
    if (!tg || !tg.HapticFeedback || !tgAtLeast('6.1')) return;
    if (type === 'success' || type === 'error' || type === 'warning') tg.HapticFeedback.notificationOccurred(type);
    else tg.HapticFeedback.impactOccurred(type);
  } catch (e) {}
}

/* ============================== Audio ============================== */
const Sound = (() => {
  let ac = null, master, musicBus, sfxBus, noiseBuf;
  let enabled = Store.get('nc_sound', '1') === '1';
  let musicPlaying = false, loopStart = 0, idx = 0;
  const BPM = 152, BEAT = 60 / BPM, LOOK = 0.3;

  // «Jingle Bells» (припев), до мажор, на октаву выше — как музыкальная шкатулка
  const C = 72, D = 74, E = 76, F = 77, G = 79;
  const MEL = [
    [E,1],[E,1],[E,2], [E,1],[E,1],[E,2], [E,1],[G,1],[C,1.5],[D,.5], [E,4],
    [F,1],[F,1],[F,1.5],[F,.5], [F,1],[E,1],[E,1],[E,.5],[E,.5], [E,1],[D,1],[D,1],[E,1], [D,2],[G,2],
    [E,1],[E,1],[E,2], [E,1],[E,1],[E,2], [E,1],[G,1],[C,1.5],[D,.5], [E,4],
    [F,1],[F,1],[F,1.5],[F,.5], [F,1],[E,1],[E,1],[E,.5],[E,.5], [G,1],[G,1],[F,1],[D,1], [C,4],
  ];
  const CH = {
    C: { r: 48, t: [64, 67, 72] }, F: { r: 53, t: [65, 69, 72] },
    D: { r: 50, t: [66, 69, 72] }, G: { r: 43, t: [67, 71, 74] },
  };
  const BARS = 'CCCCFCDGCCCCFCGC'.split('');
  const EVENTS = (() => {
    const ev = []; let b = 0;
    for (const [m, d] of MEL) { ev.push({ b, k: 'mel', m, d }); b += d; }
    BARS.forEach((n, bar) => {
      const c = CH[n];
      ev.push({ b: bar * 4, k: 'bass', m: c.r });
      ev.push({ b: bar * 4 + 2, k: 'bass', m: c.r + 7 });
      ev.push({ b: bar * 4 + 1, k: 'chord', m: c.t });
      ev.push({ b: bar * 4 + 3, k: 'chord', m: c.t });
    });
    for (let i = 0; i < b * 2; i++) ev.push({ b: i / 2, k: 'bell', acc: i % 2 === 0 });
    ev.sort((x, y) => x.b - y.b);
    ev.len = b;
    return ev;
  })();
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function unlock() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { ac = new AC(); } catch (e) { ac = null; return; }
      master = ac.createGain(); master.gain.value = enabled ? 0.8 : 0;
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 4;
      master.connect(comp); comp.connect(ac.destination);

      musicBus = ac.createGain(); musicBus.gain.value = 0.55;
      const delay = ac.createDelay(1); delay.delayTime.value = BEAT * 0.75;
      const fb = ac.createGain(); fb.gain.value = 0.28;
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
      const wet = ac.createGain(); wet.gain.value = 0.3;
      musicBus.connect(master); musicBus.connect(delay);
      delay.connect(lp); lp.connect(fb); fb.connect(delay); lp.connect(wet); wet.connect(master);

      sfxBus = ac.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(master);

      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      setInterval(schedule, 50);
    }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
  }

  function osc(type, f, t, dur, vol, dest, fEnd, attack = 0.005) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (fEnd) o.frequency.exponentialRampToValueAtTime(fEnd, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || sfxBus);
    o.start(t); o.stop(t + dur + 0.05);
  }
  function nz(t, dur, type, freq, q, vol, freqEnd, dest, attack = 0.01) {
    const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ac.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(dest || sfxBus);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }
  function musicBox(t, f, vol) {
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 1.3);
    g.connect(musicBus);
    const o1 = ac.createOscillator(); o1.type = 'sine'; o1.frequency.value = f;
    const o2 = ac.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2.005;
    const o3 = ac.createOscillator(); o3.type = 'triangle'; o3.frequency.value = f * 3.01;
    const g2 = ac.createGain(); g2.gain.value = 0.28;
    const g3 = ac.createGain(); g3.gain.value = 0.06;
    o1.connect(g); o2.connect(g2); g2.connect(g); o3.connect(g3); g3.connect(g);
    [o1, o2, o3].forEach((o) => { o.start(t); o.stop(t + 1.35); });
  }
  function play(ev, t) {
    switch (ev.k) {
      case 'mel': musicBox(t, mtof(ev.m), 0.16); break;
      case 'chord': ev.m.forEach((m, i) => musicBox(t + i * 0.012, mtof(m), 0.035)); break;
      case 'bass': {
        const o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
        o.type = 'triangle'; o.frequency.value = mtof(ev.m);
        f.type = 'lowpass'; f.frequency.value = 700;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.11, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
        o.connect(f); f.connect(g); g.connect(musicBus); o.start(t); o.stop(t + 0.55);
        break;
      }
      case 'bell': nz(t, 0.07, 'highpass', 7500, 0.8, ev.acc ? 0.035 : 0.016, null, musicBus, 0.003); break;
    }
  }
  function schedule() {
    if (!ac || !musicPlaying || !enabled) return;
    const now = ac.currentTime;
    if (loopStart + EVENTS.len * BEAT < now) { loopStart = now + 0.1; idx = 0; }
    let guard = 0;
    while (guard++ < 400) {
      const ev = EVENTS[idx];
      const t = loopStart + ev.b * BEAT;
      if (t > now + LOOK) break;
      if (t >= now - 0.03) play(ev, t);
      idx++;
      if (idx >= EVENTS.length) { idx = 0; loopStart += EVENTS.len * BEAT; }
    }
  }
  const ok = () => !!ac && enabled;
  const now = () => ac.currentTime;

  return {
    unlock,
    get enabled() { return enabled; },
    setEnabled(v) {
      enabled = v; Store.set('nc_sound', v ? '1' : '0');
      if (ac) {
        master.gain.setTargetAtTime(v ? 0.8 : 0, ac.currentTime, 0.05);
        if (v) { loopStart = ac.currentTime + 0.1; idx = 0; }
      }
    },
    startMusic() {
      if (!ac || musicPlaying) return;
      musicPlaying = true; loopStart = ac.currentTime + 0.12; idx = 0;
      musicBus.gain.setTargetAtTime(0.55, ac.currentTime, 0.1);
    },
    duck(on) { if (ac) musicBus.gain.setTargetAtTime(on ? 0.16 : 0.55, ac.currentTime, 0.15); },
    gift() {
      if (!ok()) return; const t = now();
      osc('sine', 1568, t, 0.7, 0.22); osc('sine', 1568 * 2.76, t, 0.25, 0.05);
      osc('sine', 2093, t + 0.07, 0.9, 0.2); osc('sine', 2093 * 2.76, t + 0.07, 0.3, 0.05);
      osc('triangle', 3136, t + 0.14, 0.4, 0.05);
      nz(t, 0.18, 'highpass', 8000, 0.7, 0.05);
    },
    power() {
      if (!ok()) return; const t = now();
      [1046, 1318, 1568, 2093, 2637].forEach((f, i) => osc('triangle', f, t + i * 0.055, 0.5, 0.12));
      nz(t, 0.6, 'bandpass', 3000, 1, 0.06, 9000);
    },
    jump() {
      if (!ok()) return; const t = now();
      nz(t, 0.45, 'bandpass', 500, 1.4, 0.28, 2200, null, 0.08);
      osc('sine', 700, t, 0.35, 0.04, null, 1400, 0.05);
    },
    land() { if (!ok()) return; nz(now(), 0.14, 'lowpass', 700, 0.8, 0.18); },
    crash() {
      if (!ok()) return; const t = now();
      nz(t, 0.7, 'lowpass', 1200, 0.7, 0.7, 200);
      osc('sine', 140, t, 0.4, 0.6, null, 40);
      osc('square', 90, t, 0.15, 0.08, null, 50);
      [523, 415, 330].forEach((f, i) => osc('triangle', f, t + 0.1 + i * 0.12, 0.3, 0.08));
    },
    snow() { if (!ok()) return; const t = now(); nz(t, 0.3, 'lowpass', 500, 0.8, 0.45, 150); osc('sine', 110, t, 0.2, 0.25, null, 60); },
    melt() { if (!ok()) return; const t = now(); nz(t, 0.5, 'highpass', 4000, 0.5, 0.08); osc('sine', 880, t, 0.25, 0.05, null, 1320); },
    smash() { if (!ok()) return; const t = now(); nz(t, 0.35, 'highpass', 3000, 0.6, 0.25); osc('triangle', 2637, t, 0.4, 0.1); osc('sine', 1975, t + 0.03, 0.5, 0.1); },
    click() { if (!ok()) return; osc('sine', 1320, now(), 0.12, 0.08); },
  };
})();

const canvas = $('game');
const ctx = canvas.getContext('2d', { alpha: false });
const frostCanvas = $('frost');
let W = 0, H = 0, DPR = 1, maxDPR = 3; // Retina/AMOLED: до 3x, адаптивно снижается на слабых телефонах
let horizonY = 0, playerY = 0, unitPx = 0, cx = 0;
let skyC = null, mtnFar = null, mtnNear = null;

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, maxDPR);
  W = Math.max(1, window.innerWidth);
  H = Math.max(1, window.innerHeight);
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  horizonY = Math.round(H * CFG.HORIZON);
  playerY = H * CFG.PLAYER_Y;
  unitPx = Math.min((W * CFG.ROAD_FRAC) / (2 * CFG.TRACK_EDGE), H * 0.42);
  cx = W / 2;
  buildSky();
  buildMountains();
  buildFrost();
  initSnow();
}

const RES = 460; 
const LW = RES / 300; 
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; }
function makeSprite(wU, hU, pad, draw) {
  const w = wU * RES, h = hU * RES;
  pad = Math.ceil(pad * LW);
  const c = makeCanvas(w + pad * 2, h + pad * 2);
  const g = c.getContext('2d');
  g.translate(pad, pad);
  draw(g, w, h);
  return { c, ax: c.width / 2, ay: pad + h };
}
function makeGlow(r, g, b, size = 128) {
  const c = makeCanvas(size, size), x = c.getContext('2d');
  const gr = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, `rgba(${r},${g},${b},1)`);
  gr.addColorStop(0.22, `rgba(${r},${g},${b},.5)`);
  gr.addColorStop(0.55, `rgba(${r},${g},${b},.12)`);
  gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = gr; x.fillRect(0, 0, size, size);
  return c;
}
function starPath(g, x, y, r1, r2, n) {
  g.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? r2 : r1, a = -Math.PI / 2 + (i * Math.PI) / n;
    g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  g.closePath();
}
function ellipse(g, x, y, rx, ry, rot = 0) { g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, TAU); }

const GLOW = {
  gold: makeGlow(255, 209, 102), warm: makeGlow(255, 170, 80), white: makeGlow(255, 255, 255),
  cyan: makeGlow(140, 225, 255), red: makeGlow(239, 71, 111), green: makeGlow(6, 214, 160),
};
const SNOWDOT = (() => {
  const s = 32, c = makeCanvas(s, s), x = c.getContext('2d');
  const gr = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, s, s); return c;
})();
const SHADOW = (() => {
  const s = 128, c = makeCanvas(s, s), x = c.getContext('2d');
  const gr = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, 'rgba(25,40,85,.55)'); gr.addColorStop(0.6, 'rgba(25,40,85,.25)'); gr.addColorStop(1, 'rgba(25,40,85,0)');
  x.fillStyle = gr; x.fillRect(0, 0, s, s); return c;
})();

const LIGHT_COLORS = ['#b3d3a0', '#d6402f', '#5fb67f', '#9fc8b0', '#e3d9bd'];
function drawTree(g, w, h, frame, lights) {
  const R = RES, c = w / 2;
  const tr = g.createLinearGradient(c - 0.04 * R, 0, c + 0.04 * R, 0);
  tr.addColorStop(0, '#2e1b0f'); tr.addColorStop(0.5, '#6b4226'); tr.addColorStop(1, '#2a180c');
  g.fillStyle = tr; g.fillRect(c - 0.035 * R, h - 0.14 * R, 0.07 * R, 0.14 * R);

  for (let i = 0; i < 4; i++) {
    const by = h - 0.1 * R - i * 0.19 * R, hw = (0.27 - i * 0.055) * R, ty = by - 0.33 * R;
    const gr = g.createLinearGradient(c - hw, ty, c + hw, by);
    gr.addColorStop(0, '#1a6e50'); gr.addColorStop(0.45, '#0e4a35'); gr.addColorStop(1, '#05261a');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(c, ty);
    g.quadraticCurveTo(c + hw * 0.35, ty + (by - ty) * 0.6, c + hw, by);
    g.quadraticCurveTo(c, by + 0.06 * R, c - hw, by);
    g.quadraticCurveTo(c - hw * 0.35, ty + (by - ty) * 0.6, c, ty);
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,.2)'; g.lineWidth = 1.5 * LW;
    for (let k = 0; k < 7; k++) {
      const u = (k / 6) * 2 - 1, xx = c + u * hw * 0.85;
      g.beginPath(); g.moveTo(c + (xx - c) * 0.3, ty + (by - ty) * 0.45); g.lineTo(xx, by + 0.012 * R); g.stroke();
    }
    const cy1 = ty + (by - ty) * 0.42, cw = hw * 0.5;
    const sg = g.createLinearGradient(0, ty, 0, cy1 + 0.05 * R);
    sg.addColorStop(0, '#ffffff'); sg.addColorStop(1, '#c9dcf3');
    g.fillStyle = sg;
    g.beginPath(); g.moveTo(c, ty - 0.008 * R);
    g.quadraticCurveTo(c + cw * 0.5, ty + (by - ty) * 0.2, c + cw, cy1);
    const waves = 4;
    for (let k = 1; k <= waves; k++) {
      const x0 = c + cw - 2 * cw * (k / waves), xm = c + cw - 2 * cw * ((k - 0.5) / waves);
      g.quadraticCurveTo(xm, cy1 + (k % 2 ? 0.05 : 0.012) * R, x0, cy1 + (k === waves ? 0 : 0.012 * R));
    }
    g.quadraticCurveTo(c - cw * 0.5, ty + (by - ty) * 0.2, c, ty - 0.008 * R);
    g.fill();
    g.fillStyle = 'rgba(238,246,255,.95)';
    for (let k = 0; k <= 7; k++) {
      const u = (k / 7) * 2 - 1;
      g.beginPath(); g.arc(c + u * hw * 0.95, by + 0.03 * R * (1 - u * u) - 0.006 * R, 0.024 * R, 0, TAU); g.fill();
    }
    if (lights) {
      const x0 = c - hw * 0.8, y0 = by - 0.14 * R, x1 = c, y1 = by - 0.01 * R, x2 = c + hw * 0.74, y2 = by - 0.07 * R;
      g.strokeStyle = 'rgba(255,209,102,.5)'; g.lineWidth = 1.6 * LW;
      g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(x1, y1, x2, y2); g.stroke();
      const n = 4 + (3 - i);
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n, it = 1 - t;
        const bx = it * it * x0 + 2 * it * t * x1 + t * t * x2;
        const byy = it * it * y0 + 2 * it * t * y1 + t * t * y2;
        const col = LIGHT_COLORS[(i * 3 + j) % 5];
        if ((i * 5 + j + frame) % 3 !== 0) {
          g.shadowColor = col; g.shadowBlur = 16 * LW; g.fillStyle = col;
          g.beginPath(); g.arc(bx, byy, 0.021 * R, 0, TAU); g.fill();
          g.shadowBlur = 0; g.fillStyle = 'rgba(255,255,255,.85)';
          g.beginPath(); g.arc(bx - 0.005 * R, byy - 0.006 * R, 0.007 * R, 0, TAU); g.fill();
        } else {
          g.fillStyle = 'rgba(40,40,60,.85)';
          g.beginPath(); g.arc(bx, byy, 0.014 * R, 0, TAU); g.fill();
        }
      }
    }
  }
  if (lights) {
    const sy = h - 0.1 * R - 3 * 0.19 * R - 0.33 * R - 0.01 * R;
    g.shadowColor = '#FFD166'; g.shadowBlur = 26 * LW; g.fillStyle = '#FFD166';
    starPath(g, c, sy, 0.058 * R, 0.025 * R, 5); g.fill();
    g.shadowBlur = 0; g.fillStyle = '#FFF6D6';
    starPath(g, c, sy, 0.026 * R, 0.011 * R, 5); g.fill();
  }
}

const GIFT_COLORS = [['#ff4d5e', '#b3192b'], ['#2ec4b6', '#127a70'], ['#4f8dff', '#2252b8'], ['#b25cff', '#6c2aa8']];
function drawGift(g, w, h, col) {
  const R = RES, c = w / 2, bw = 0.22 * R, bh = 0.17 * R, top = h - bh, bx = c - bw / 2;
  const gold = g.createLinearGradient(0, top - 0.08 * R, 0, h);
  gold.addColorStop(0, '#FFF0B8'); gold.addColorStop(0.5, '#FFD166'); gold.addColorStop(1, '#D9971F');
  const box = g.createLinearGradient(bx, 0, bx + bw, 0);
  box.addColorStop(0, col[0]); box.addColorStop(0.6, col[0]); box.addColorStop(1, col[1]);
  g.shadowColor = 'rgba(255,209,102,.85)'; g.shadowBlur = 24 * LW;
  g.fillStyle = box; g.fillRect(bx, top, bw, bh);
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(bx, h - 0.03 * R, bw, 0.03 * R);
  const lw = 0.25 * R, lh = 0.05 * R, ly = top - lh * 0.6;
  const lid = g.createLinearGradient(c - lw / 2, 0, c + lw / 2, 0);
  lid.addColorStop(0, col[0]); lid.addColorStop(1, col[1]);
  g.fillStyle = lid; g.fillRect(c - lw / 2, ly, lw, lh);
  g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(c - lw / 2, ly, lw, lh * 0.35);
  g.fillStyle = gold;
  g.fillRect(c - 0.022 * R, ly, 0.044 * R, h - ly);
  g.fillRect(bx, top + bh * 0.42, bw, 0.034 * R);
  g.fillStyle = 'rgba(255,255,255,.22)';
  g.beginPath(); g.moveTo(bx + 0.02 * R, top + 0.01 * R); g.lineTo(bx + 0.06 * R, top + 0.01 * R); g.lineTo(bx + 0.02 * R, h - 0.04 * R); g.closePath(); g.fill();
  g.shadowColor = 'rgba(255,209,102,.9)'; g.shadowBlur = 10 * LW;
  g.fillStyle = gold; g.strokeStyle = '#B5821C'; g.lineWidth = 2 * LW;
  ellipse(g, c - 0.055 * R, ly - 0.035 * R, 0.058 * R, 0.032 * R, -0.5); g.fill(); g.stroke();
  ellipse(g, c + 0.055 * R, ly - 0.035 * R, 0.058 * R, 0.032 * R, 0.5); g.fill(); g.stroke();
  g.shadowBlur = 0;
  g.fillStyle = '#B5821C';
  ellipse(g, c - 0.05 * R, ly - 0.035 * R, 0.022 * R, 0.01 * R, -0.5); g.fill();
  ellipse(g, c + 0.05 * R, ly - 0.035 * R, 0.022 * R, 0.01 * R, 0.5); g.fill();
  g.fillStyle = gold;
  g.beginPath(); g.arc(c, ly - 0.018 * R, 0.024 * R, 0, TAU); g.fill(); g.stroke();
}

/* ---- Ледяной снежок ---- */
function drawSnowball(g, w, h) {
  const R = RES, c = w / 2, cy = h / 2, r = 0.1 * R;
  g.shadowColor = '#8fe3ff'; g.shadowBlur = 34 * LW;
  const gr = g.createRadialGradient(c - 0.03 * R, cy - 0.035 * R, 0, c, cy, r);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.4, '#e3f8ff'); gr.addColorStop(0.8, '#8fd8f7'); gr.addColorStop(1, '#4aa8d8');
  g.fillStyle = gr; g.beginPath(); g.arc(c, cy, r, 0, TAU); g.fill();
  g.shadowBlur = 0;
  g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2 * LW;
  g.beginPath(); g.moveTo(c - r * 0.5, cy + r * 0.2); g.lineTo(c - r * 0.1, cy - r * 0.05); g.lineTo(c + r * 0.3, cy + r * 0.3); g.moveTo(c - r * 0.1, cy - r * 0.05); g.lineTo(c, cy - r * 0.5); g.stroke();
  g.fillStyle = '#fff';
  starPath(g, c - r * 0.42, cy - r * 0.42, r * 0.28, r * 0.07, 4); g.fill();
  starPath(g, c + r * 0.5, cy + r * 0.35, r * 0.16, r * 0.05, 4); g.fill();
}

/* ---- Сугроб ---- */
function drawDrift(g, w, h) {
  const R = RES;
  const gr = g.createLinearGradient(0, h - 0.24 * R, 0, h);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.55, '#e1ecfa'); gr.addColorStop(1, '#a8bede');
  g.fillStyle = gr;
  g.beginPath(); g.moveTo(0, h);
  g.bezierCurveTo(w * 0.08, h - 0.1 * R, w * 0.22, h - 0.23 * R, w * 0.44, h - 0.21 * R);
  g.bezierCurveTo(w * 0.58, h - 0.2 * R, w * 0.66, h - 0.23 * R, w * 0.8, h - 0.13 * R);
  g.quadraticCurveTo(w * 0.95, h - 0.05 * R, w, h);
  g.closePath(); g.fill();
  g.fillStyle = 'rgba(255,255,255,.85)';
  ellipse(g, w * 0.38, h - 0.17 * R, w * 0.14, 0.03 * R, -0.12); g.fill();
  g.fillStyle = 'rgba(90,120,175,.18)';
  ellipse(g, w * 0.55, h - 0.02 * R, w * 0.4, 0.03 * R); g.fill();
  g.fillStyle = '#fff'; g.shadowColor = '#bdeeff'; g.shadowBlur = 6 * LW;
  [[0.25, 0.12], [0.6, 0.15], [0.72, 0.08], [0.45, 0.06]].forEach(([u, v]) => { starPath(g, w * u, h - v * R, 0.018 * R, 0.005 * R, 4); g.fill(); });
  g.shadowBlur = 0;
}

/* ---- Бревно ---- */
function drawLog(g, w, h) {
  const R = RES, top = h - 0.15 * R;
  const gr = g.createLinearGradient(0, top, 0, h);
  gr.addColorStop(0, '#9a653b'); gr.addColorStop(0.45, '#6b4226'); gr.addColorStop(1, '#3a2213');
  g.fillStyle = gr;
  g.beginPath(); g.roundRect ? g.roundRect(0.04 * R, top, w - 0.08 * R, 0.15 * R, 0.07 * R) : g.rect(0.04 * R, top, w - 0.08 * R, 0.15 * R); g.fill();
  g.strokeStyle = 'rgba(40,20,8,.45)'; g.lineWidth = 2 * LW;
  for (let k = 0; k < 3; k++) {
    const y = top + 0.04 * R + k * 0.035 * R;
    g.beginPath(); g.moveTo(0.1 * R, y);
    for (let x = 0.1 * R; x < w - 0.1 * R; x += 0.06 * R) g.quadraticCurveTo(x + 0.03 * R, y + (k % 2 ? 4 : -4), x + 0.06 * R, y);
    g.stroke();
  }
  [0.06 * R, w - 0.06 * R].forEach((x) => {
    g.fillStyle = '#d9a56b'; ellipse(g, x, top + 0.075 * R, 0.042 * R, 0.075 * R); g.fill();
    g.strokeStyle = '#a8733f'; g.lineWidth = 2 * LW;
    ellipse(g, x, top + 0.075 * R, 0.026 * R, 0.048 * R); g.stroke();
    ellipse(g, x, top + 0.075 * R, 0.011 * R, 0.022 * R); g.stroke();
  });
  g.fillStyle = '#f4f9ff';
  g.beginPath(); g.moveTo(0.08 * R, top + 0.02 * R);
  for (let x = 0.08 * R; x < w - 0.08 * R; x += 0.08 * R) g.quadraticCurveTo(x + 0.04 * R, top - 0.05 * R, x + 0.08 * R, top + 0.01 * R);
  g.lineTo(w - 0.08 * R, top + 0.04 * R);
  g.quadraticCurveTo(w / 2, top + 0.06 * R, 0.08 * R, top + 0.04 * R);
  g.fill();
}

/* ---- Мышь в короне (2 кадра бега) ---- */
function drawMouse(g, w, h, frame) {
  const R = RES;
  g.lineCap = 'round';
  g.strokeStyle = '#b39aa8'; g.lineWidth = 0.014 * R;
  g.beginPath(); g.moveTo(w * 0.24, h - 0.09 * R); g.bezierCurveTo(w * 0.05, h - 0.12 * R, w * 0.08, h - 0.22 * R, w * 0.02, h - 0.2 * R); g.stroke();
  g.strokeStyle = '#3f4459'; g.lineWidth = 0.02 * R;
  [0.34, 0.44, 0.56, 0.66].forEach((u, i) => {
    const off = ((i + frame) % 2 ? 1 : -1) * 0.028 * R;
    g.beginPath(); g.moveTo(w * u, h - 0.06 * R); g.lineTo(w * u + off, h - 0.008 * R); g.stroke();
  });
  const bg = g.createLinearGradient(0, h - 0.17 * R, 0, h - 0.02 * R);
  bg.addColorStop(0, '#b1b7c6'); bg.addColorStop(1, '#5f6678');
  g.fillStyle = bg; ellipse(g, w * 0.48, h - 0.095 * R, 0.13 * R, 0.072 * R); g.fill();
  // красный мундир
  g.fillStyle = '#c0182f';
  g.beginPath(); g.moveTo(w * 0.32, h - 0.12 * R); g.quadraticCurveTo(w * 0.48, h - 0.2 * R, w * 0.64, h - 0.13 * R);
  g.lineTo(w * 0.6, h - 0.07 * R); g.quadraticCurveTo(w * 0.47, h - 0.1 * R, w * 0.34, h - 0.07 * R); g.closePath(); g.fill();
  g.strokeStyle = '#FFD166'; g.lineWidth = 2 * LW;
  g.beginPath(); g.moveTo(w * 0.34, h - 0.07 * R); g.quadraticCurveTo(w * 0.47, h - 0.1 * R, w * 0.6, h - 0.07 * R); g.stroke();
  // голова
  g.fillStyle = '#9aa1b2'; g.beginPath(); g.arc(w * 0.7, h - 0.14 * R, 0.062 * R, 0, TAU); g.fill();
  ellipse(g, w * 0.79, h - 0.125 * R, 0.05 * R, 0.032 * R, 0.15); g.fill();
  g.fillStyle = '#ff8fab'; g.beginPath(); g.arc(w * 0.835, h - 0.122 * R, 0.014 * R, 0, TAU); g.fill();
  g.fillStyle = '#9aa1b2'; g.beginPath(); g.arc(w * 0.655, h - 0.2 * R, 0.038 * R, 0, TAU); g.fill();
  g.fillStyle = '#f7a6bc'; g.beginPath(); g.arc(w * 0.655, h - 0.2 * R, 0.023 * R, 0, TAU); g.fill();
  g.fillStyle = '#111'; g.beginPath(); g.arc(w * 0.735, h - 0.155 * R, 0.013 * R, 0, TAU); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(w * 0.739, h - 0.159 * R, 0.005 * R, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 1 * LW;
  g.beginPath(); g.moveTo(w * 0.81, h - 0.12 * R); g.lineTo(w * 0.9, h - 0.14 * R); g.moveTo(w * 0.81, h - 0.115 * R); g.lineTo(w * 0.9, h - 0.105 * R); g.stroke();
  // корона
  const kx = w * 0.7, ky = h - 0.195 * R, kw = 0.075 * R, kh = 0.05 * R;
  g.shadowColor = '#FFD166'; g.shadowBlur = 12 * LW; g.fillStyle = '#FFD166';
  g.beginPath(); g.moveTo(kx - kw / 2, ky); g.lineTo(kx - kw / 2, ky - kh * 0.6); g.lineTo(kx - kw / 4, ky - kh * 0.25);
  g.lineTo(kx, ky - kh); g.lineTo(kx + kw / 4, ky - kh * 0.25); g.lineTo(kx + kw / 2, ky - kh * 0.6); g.lineTo(kx + kw / 2, ky); g.closePath(); g.fill();
  g.shadowBlur = 0; g.fillStyle = '#EF476F'; g.beginPath(); g.arc(kx, ky - kh * 0.25, 0.009 * R, 0, TAU); g.fill();
}

/* ---- Фонарь с венком ---- */
function drawLantern(g, w, h) {
  const R = RES, c = w / 2;
  g.fillStyle = '#1e2133';
  g.beginPath(); g.moveTo(c - 0.04 * R, h); g.lineTo(c + 0.04 * R, h); g.lineTo(c + 0.022 * R, h - 0.06 * R); g.lineTo(c - 0.022 * R, h - 0.06 * R); g.fill();
  const pg = g.createLinearGradient(c - 0.015 * R, 0, c + 0.015 * R, 0);
  pg.addColorStop(0, '#15172a'); pg.addColorStop(0.5, '#4a4f6e'); pg.addColorStop(1, '#15172a');
  g.fillStyle = pg; g.fillRect(c - 0.014 * R, h - 0.78 * R, 0.028 * R, 0.74 * R);
  // венок
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    g.fillStyle = i % 2 ? '#0e5a3e' : '#167a54';
    g.beginPath(); g.arc(c + Math.cos(a) * 0.045 * R, h - 0.45 * R + Math.sin(a) * 0.045 * R, 0.022 * R, 0, TAU); g.fill();
  }
  g.fillStyle = '#EF476F';
  [0.3, 2.1, 4.0].forEach((a) => { g.beginPath(); g.arc(c + Math.cos(a) * 0.045 * R, h - 0.45 * R + Math.sin(a) * 0.045 * R, 0.01 * R, 0, TAU); g.fill(); });
  g.fillStyle = '#d62839';
  ellipse(g, c - 0.022 * R, h - 0.495 * R, 0.022 * R, 0.013 * R, 0.4); g.fill();
  ellipse(g, c + 0.022 * R, h - 0.495 * R, 0.022 * R, 0.013 * R, -0.4); g.fill();
  // фонарь
  const lb = h - 0.78 * R, lt = h - 0.92 * R;
  g.shadowColor = '#FFD166'; g.shadowBlur = 36 * LW;
  const lg = g.createRadialGradient(c, (lb + lt) / 2, 0, c, (lb + lt) / 2, 0.08 * R);
  lg.addColorStop(0, '#fffbe6'); lg.addColorStop(0.5, '#FFE08A'); lg.addColorStop(1, '#F2A93B');
  g.fillStyle = lg;
  g.beginPath(); g.moveTo(c - 0.035 * R, lb); g.lineTo(c + 0.035 * R, lb); g.lineTo(c + 0.05 * R, lt); g.lineTo(c - 0.05 * R, lt); g.closePath(); g.fill();
  g.shadowBlur = 0;
  g.strokeStyle = '#1e2133'; g.lineWidth = 3 * LW;
  g.beginPath(); g.moveTo(c - 0.035 * R, lb); g.lineTo(c + 0.035 * R, lb); g.lineTo(c + 0.05 * R, lt); g.lineTo(c - 0.05 * R, lt); g.closePath();
  g.moveTo(c, lb); g.lineTo(c, lt); g.stroke();
  g.fillStyle = '#1e2133';
  g.beginPath(); g.moveTo(c - 0.07 * R, lt); g.lineTo(c + 0.07 * R, lt); g.lineTo(c, lt - 0.07 * R); g.closePath(); g.fill();
  g.beginPath(); g.arc(c, lt - 0.08 * R, 0.014 * R, 0, TAU); g.fill();
  g.fillStyle = '#f4f9ff';
  g.beginPath(); g.moveTo(c - 0.075 * R, lt + 0.004 * R); g.quadraticCurveTo(c - 0.03 * R, lt - 0.05 * R, c, lt - 0.068 * R);
  g.quadraticCurveTo(c + 0.03 * R, lt - 0.05 * R, c + 0.075 * R, lt + 0.004 * R); g.quadraticCurveTo(c, lt - 0.025 * R, c - 0.075 * R, lt + 0.004 * R); g.fill();
}

/* ---- Щелкунчик на санках (вид со спины) ---- */
function drawPlayer(g, w, h) {
  const R = RES, c = w / 2;
  const P = (x, y) => [c + x * R, h - y * R];
  const wood = g.createLinearGradient(0, h - 0.34 * R, 0, h - 0.06 * R);
  wood.addColorStop(0, '#d8995a'); wood.addColorStop(1, '#9c5f2c');
  const goldG = g.createLinearGradient(0, h - 0.46 * R, 0, h);
  goldG.addColorStop(0, '#FFF0B8'); goldG.addColorStop(0.5, '#FFD166'); goldG.addColorStop(1, '#C98A1C');

  // полозья
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const s of [-1, 1]) {
    g.strokeStyle = 'rgba(20,30,60,.35)'; g.lineWidth = 0.03 * R;
    g.beginPath(); g.moveTo(...P(s * 0.225, 0.0)); g.lineTo(...P(s * 0.17, 0.36)); g.stroke();
    g.shadowColor = 'rgba(255,209,102,.8)'; g.shadowBlur = 8 * LW;
    g.strokeStyle = goldG; g.lineWidth = 0.022 * R;
    g.beginPath(); g.moveTo(...P(s * 0.225, 0.015)); g.lineTo(...P(s * 0.17, 0.37));
    g.quadraticCurveTo(...P(s * 0.15, 0.47), ...P(s * 0.11, 0.41)); g.stroke();
    g.shadowBlur = 0;
    g.strokeStyle = '#5a3418'; g.lineWidth = 0.016 * R;
    for (const y of [0.1, 0.22]) { g.beginPath(); g.moveTo(...P(s * (0.222 - y * 0.15), y)); g.lineTo(...P(s * (0.2 - y * 0.15), y + 0.04)); g.stroke(); }
  }
  // передний изогнутый борт
  g.fillStyle = '#c2803f';
  g.beginPath(); g.moveTo(...P(-0.15, 0.33)); g.quadraticCurveTo(...P(-0.15, 0.43), ...P(-0.1, 0.44)); g.lineTo(...P(0.1, 0.44));
  g.quadraticCurveTo(...P(0.15, 0.43), ...P(0.15, 0.33)); g.closePath(); g.fill();
  g.strokeStyle = '#6b3e1f'; g.lineWidth = 3 * LW; g.stroke();
  // настил
  g.fillStyle = wood;
  g.beginPath(); g.moveTo(...P(-0.21, 0.07)); g.lineTo(...P(0.21, 0.07)); g.lineTo(...P(0.15, 0.33)); g.lineTo(...P(-0.15, 0.33)); g.closePath(); g.fill();
  g.strokeStyle = 'rgba(80,40,15,.55)'; g.lineWidth = 2 * LW;
  for (let k = 1; k < 5; k++) {
    const y = 0.07 + k * 0.052, hw = 0.21 - (k * 0.052) * 0.23;
    g.beginPath(); g.moveTo(...P(-hw, y)); g.lineTo(...P(hw, y)); g.stroke();
  }
  g.strokeStyle = '#6b3e1f'; g.lineWidth = 0.022 * R;
  g.beginPath(); g.moveTo(...P(-0.21, 0.07)); g.lineTo(...P(-0.15, 0.33)); g.moveTo(...P(0.21, 0.07)); g.lineTo(...P(0.15, 0.33)); g.stroke();
  g.strokeStyle = '#5a3418'; g.lineWidth = 0.03 * R;
  g.beginPath(); g.moveTo(...P(-0.215, 0.065)); g.lineTo(...P(0.215, 0.065)); g.stroke();

  // руки (за спиной не видно — вытянуты вперёд к верёвке)
  g.strokeStyle = '#b81d30'; g.lineWidth = 0.055 * R;
  for (const s of [-1, 1]) {
    g.beginPath(); g.moveTo(...P(s * 0.1, 0.32)); g.quadraticCurveTo(...P(s * 0.18, 0.29), ...P(s * 0.115, 0.4)); g.stroke();
  }
  // верёвка
  g.strokeStyle = '#FFD166'; g.lineWidth = 2.5 * LW;
  g.beginPath(); g.moveTo(...P(-0.11, 0.41)); g.quadraticCurveTo(...P(0, 0.47), ...P(0.11, 0.41)); g.stroke();
  for (const s of [-1, 1]) {
    g.fillStyle = '#FFD166'; g.beginPath(); g.arc(...P(s * 0.13, 0.375), 0.016 * R, 0, TAU); g.fill();
    g.fillStyle = '#f4f4f4'; g.beginPath(); g.arc(...P(s * 0.115, 0.405), 0.024 * R, 0, TAU); g.fill();
  }
  // корпус — красный мундир
  const coat = g.createLinearGradient(c - 0.14 * R, 0, c + 0.14 * R, 0);
  coat.addColorStop(0, '#e8424f'); coat.addColorStop(0.35, '#D62839'); coat.addColorStop(1, '#8c1222');
  g.fillStyle = coat;
  g.beginPath(); g.moveTo(...P(-0.135, 0.095));
  g.bezierCurveTo(...P(-0.12, 0.16), ...P(-0.09, 0.22), ...P(-0.115, 0.31));
  g.quadraticCurveTo(...P(-0.11, 0.355), ...P(-0.05, 0.36)); g.lineTo(...P(0.05, 0.36));
  g.quadraticCurveTo(...P(0.11, 0.355), ...P(0.115, 0.31));
  g.bezierCurveTo(...P(0.09, 0.22), ...P(0.12, 0.16), ...P(0.135, 0.095));
  g.quadraticCurveTo(...P(0, 0.075), ...P(-0.135, 0.095)); g.closePath(); g.fill();
  g.strokeStyle = 'rgba(60,5,15,.5)'; g.lineWidth = 2 * LW;
  g.beginPath(); g.moveTo(...P(0, 0.33)); g.lineTo(...P(0, 0.085)); g.stroke();
  // ремень
  g.fillStyle = '#16131f'; g.fillRect(c - 0.103 * R, h - 0.215 * R, 0.206 * R, 0.026 * R);
  g.fillStyle = '#FFD166'; g.fillRect(c - 0.103 * R, h - 0.192 * R, 0.206 * R, 0.006 * R);
  g.fillStyle = '#FFD166';
  for (const s of [-1, 1]) { g.beginPath(); g.arc(...P(s * 0.03, 0.17), 0.009 * R, 0, TAU); g.fill(); }
  // эполеты
  g.shadowColor = '#FFD166'; g.shadowBlur = 10 * LW;
  for (const s of [-1, 1]) {
    g.fillStyle = '#FFD166'; ellipse(g, ...P(s * 0.1, 0.335), 0.048 * R, 0.022 * R, s * 0.25); g.fill();
  }
  g.shadowBlur = 0; g.strokeStyle = '#E0A526'; g.lineWidth = 1.5 * LW;
  for (const s of [-1, 1]) for (let k = -3; k <= 3; k++) {
    const [x, y] = P(s * 0.1 + k * 0.012, 0.318);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 0.02 * R); g.stroke();
  }
  // воротник
  g.fillStyle = '#b81d30'; g.fillRect(c - 0.045 * R, h - 0.385 * R, 0.09 * R, 0.03 * R);
  g.fillStyle = '#FFD166'; g.fillRect(c - 0.045 * R, h - 0.385 * R, 0.09 * R, 0.007 * R);
  // голова: белые волосы и уши
  g.fillStyle = '#f1c6a5';
  for (const s of [-1, 1]) { g.beginPath(); g.arc(...P(s * 0.065, 0.425), 0.017 * R, 0, TAU); g.fill(); }
  const hair = g.createRadialGradient(c - 0.02 * R, h - 0.44 * R, 0, c, h - 0.42 * R, 0.07 * R);
  hair.addColorStop(0, '#ffffff'); hair.addColorStop(1, '#c9ced8');
  g.fillStyle = hair; g.beginPath(); g.arc(...P(0, 0.42), 0.064 * R, 0, TAU); g.fill();
  // кивер
  const shk = g.createLinearGradient(c - 0.08 * R, 0, c + 0.08 * R, 0);
  shk.addColorStop(0, '#0d0e18'); shk.addColorStop(0.4, '#34384f'); shk.addColorStop(1, '#0d0e18');
  g.fillStyle = shk;
  g.beginPath(); g.moveTo(...P(-0.07, 0.455)); g.lineTo(...P(0.07, 0.455)); g.lineTo(...P(0.08, 0.61)); g.lineTo(...P(-0.08, 0.61)); g.closePath(); g.fill();
  g.fillStyle = '#FFD166';
  g.fillRect(c - 0.072 * R, h - 0.475 * R, 0.144 * R, 0.022 * R);
  g.strokeStyle = '#FFD166'; g.lineWidth = 2 * LW;
  g.beginPath(); g.moveTo(...P(-0.074, 0.5)); g.quadraticCurveTo(...P(0, 0.545), ...P(0.074, 0.5)); g.stroke();
  // корона
  g.shadowColor = '#FFD166'; g.shadowBlur = 14 * LW; g.fillStyle = goldG;
  g.beginPath(); g.moveTo(...P(-0.082, 0.6));
  const pts = 5;
  for (let i = 0; i <= pts * 2; i++) {
    const u = -0.082 + (0.164 * i) / (pts * 2);
    g.lineTo(...P(u, i % 2 ? 0.66 : 0.615));
  }
  g.lineTo(...P(0.082, 0.6)); g.closePath(); g.fill();
  g.shadowBlur = 0;
  g.fillStyle = '#EF476F'; g.beginPath(); g.arc(...P(0, 0.625), 0.011 * R, 0, TAU); g.fill();
  g.fillStyle = '#06D6A0';
  for (const s of [-1, 1]) { g.beginPath(); g.arc(...P(s * 0.045, 0.623), 0.008 * R, 0, TAU); g.fill(); }
  // подарки на корме
  [[-0.165, '#d62839', '#9e1b2a'], [0.165, '#1B998B', '#0f6b60']].forEach(([x, a, b]) => {
    const [px, py] = P(x, 0.08);
    const s = 0.07 * R;
    const gg = g.createLinearGradient(px - s / 2, 0, px + s / 2, 0); gg.addColorStop(0, a); gg.addColorStop(1, b);
    g.fillStyle = gg; g.fillRect(px - s / 2, py - s * 0.9, s, s * 0.9);
    g.fillStyle = '#FFD166'; g.fillRect(px - s * 0.09, py - s * 0.9, s * 0.18, s * 0.9); g.fillRect(px - s / 2, py - s * 0.55, s, s * 0.14);
    ellipse(g, px - s * 0.18, py - s * 0.98, s * 0.2, s * 0.1, -0.4); g.fill();
    ellipse(g, px + s * 0.18, py - s * 0.98, s * 0.2, s * 0.1, 0.4); g.fill();
  });
}

/* ---- Заснеженный камень (обочина) ---- */
function drawRock(g, w, h) {
  const R = RES;
  const gr = g.createLinearGradient(0, h - 0.28 * R, 0, h);
  gr.addColorStop(0, '#6a7894'); gr.addColorStop(0.55, '#46526d'); gr.addColorStop(1, '#263047');
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(w * 0.04, h);
  g.lineTo(w * 0.14, h - 0.16 * R);
  g.lineTo(w * 0.38, h - 0.27 * R);
  g.lineTo(w * 0.68, h - 0.24 * R);
  g.lineTo(w * 0.9, h - 0.12 * R);
  g.lineTo(w * 0.97, h);
  g.closePath(); g.fill();
  // грань тени
  g.fillStyle = 'rgba(15,22,42,.35)';
  g.beginPath();
  g.moveTo(w * 0.56, h - 0.25 * R); g.lineTo(w * 0.68, h - 0.24 * R);
  g.lineTo(w * 0.9, h - 0.12 * R); g.lineTo(w * 0.97, h); g.lineTo(w * 0.62, h);
  g.closePath(); g.fill();
  // снежная шапка
  const sg = g.createLinearGradient(0, h - 0.29 * R, 0, h - 0.12 * R);
  sg.addColorStop(0, '#ffffff'); sg.addColorStop(1, '#cde0f7');
  g.fillStyle = sg;
  g.beginPath();
  g.moveTo(w * 0.14, h - 0.16 * R);
  g.lineTo(w * 0.38, h - 0.27 * R);
  g.lineTo(w * 0.68, h - 0.24 * R);
  g.lineTo(w * 0.84, h - 0.15 * R);
  g.quadraticCurveTo(w * 0.66, h - 0.12 * R, w * 0.52, h - 0.17 * R);
  g.quadraticCurveTo(w * 0.32, h - 0.11 * R, w * 0.14, h - 0.16 * R);
  g.closePath(); g.fill();
}

/* ---- Маленький заснеженный кустик (обочина) ---- */
function drawBush(g, w, h) {
  const R = RES, c = w / 2;
  const puffs = [[-0.12, 0.09, 0.095], [0.12, 0.085, 0.09], [0, 0.14, 0.115], [-0.06, 0.12, 0.085], [0.06, 0.12, 0.085]];
  for (const [ox, oy, r] of puffs) {
    const gr = g.createRadialGradient(c + ox * R, h - (oy + 0.03) * R, 0, c + ox * R, h - oy * R, r * R);
    gr.addColorStop(0, '#1e6e52'); gr.addColorStop(0.65, '#0f4734'); gr.addColorStop(1, '#07261b');
    g.fillStyle = gr;
    g.beginPath(); g.arc(c + ox * R, h - oy * R, r * R, 0, TAU); g.fill();
  }
  // снег сверху
  g.fillStyle = '#edf5ff';
  for (const [ox, oy, r] of [[-0.11, 0.145, 0.055], [0, 0.21, 0.075], [0.11, 0.14, 0.05]]) {
    ellipse(g, c + ox * R, h - oy * R, r * R * 1.15, r * R * 0.55); g.fill();
  }
  // красные ягоды остролиста
  g.fillStyle = '#EF476F';
  [[-0.08, 0.11], [-0.06, 0.095], [0.07, 0.13], [0.09, 0.115], [0, 0.15]].forEach(([ox, oy]) => {
    g.beginPath(); g.arc(c + ox * R, h - oy * R, 0.014 * R, 0, TAU); g.fill();
  });
}

/* ---- Праздничный домик вдалеке (обочина) ---- */
function drawHouse(g, w, h) {
  const R = RES, c = w / 2;
  const bw = 0.62 * R, bh = 0.36 * R, bx = c - bw / 2, by = h - bh;
  // дымоход
  g.fillStyle = '#3b2420';
  g.fillRect(c + 0.14 * R, by - 0.36 * R, 0.08 * R, 0.22 * R);
  g.fillStyle = '#eef5ff';
  g.fillRect(c + 0.13 * R, by - 0.37 * R, 0.10 * R, 0.03 * R);
  // стены (уютное тёмное дерево)
  const wg = g.createLinearGradient(bx, by, bx + bw, h);
  wg.addColorStop(0, '#5a3626'); wg.addColorStop(0.6, '#3d2219'); wg.addColorStop(1, '#261410');
  g.fillStyle = wg;
  g.fillRect(bx, by, bw, bh);
  // фронтон
  g.beginPath(); g.moveTo(bx - 0.02 * R, by); g.lineTo(c, by - 0.30 * R); g.lineTo(bx + bw + 0.02 * R, by); g.closePath(); g.fill();
  // крыша со снегом
  g.strokeStyle = '#1e1010'; g.lineWidth = 0.055 * R; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(bx - 0.08 * R, by + 0.02 * R); g.lineTo(c, by - 0.31 * R); g.lineTo(bx + bw + 0.08 * R, by + 0.02 * R); g.stroke();
  g.strokeStyle = '#edf5ff'; g.lineWidth = 0.042 * R;
  g.beginPath(); g.moveTo(bx - 0.08 * R, by); g.lineTo(c, by - 0.32 * R); g.lineTo(bx + bw + 0.08 * R, by); g.stroke();
  // тёплые светящиеся окна
  g.shadowColor = '#FFD166'; g.shadowBlur = 22 * LW;
  const wins = [[c - 0.16 * R, by + 0.10 * R, 0.12 * R, 0.13 * R], [c + 0.04 * R, by + 0.10 * R, 0.12 * R, 0.13 * R], [c - 0.045 * R, by - 0.14 * R, 0.09 * R, 0.09 * R]];
  for (const [wx, wy, ww, wh] of wins) {
    const lg = g.createRadialGradient(wx + ww / 2, wy + wh / 2, 0, wx + ww / 2, wy + wh / 2, ww);
    lg.addColorStop(0, '#fff7cc'); lg.addColorStop(0.65, '#FFD166'); lg.addColorStop(1, '#e69b28');
    g.fillStyle = lg; g.fillRect(wx, wy, ww, wh);
  }
  g.shadowBlur = 0;
  // переплёты окон
  g.strokeStyle = '#3d2219'; g.lineWidth = 2.2 * LW;
  for (const [wx, wy, ww, wh] of wins) {
    g.strokeRect(wx, wy, ww, wh);
    g.beginPath(); g.moveTo(wx + ww / 2, wy); g.lineTo(wx + ww / 2, wy + wh);
    g.moveTo(wx, wy + wh / 2); g.lineTo(wx + ww, wy + wh / 2); g.stroke();
  }
  // дверь
  g.fillStyle = '#2a1611';
  g.fillRect(c - 0.045 * R, h - 0.15 * R, 0.09 * R, 0.15 * R);
}

/* ---- сборка всех спрайтов ---- */
const SPR = {
  tree: [0, 1, 2].map((f) => makeSprite(0.6, 1.06, 26, (g, w, h) => drawTree(g, w, h, f, true))),
  treePlain: makeSprite(0.6, 1.06, 10, (g, w, h) => drawTree(g, w, h, 0, false)),
  gift: GIFT_COLORS.map((col) => makeSprite(0.3, 0.28, 28, (g, w, h) => drawGift(g, w, h, col))),
  snowball: makeSprite(0.3, 0.3, 30, drawSnowball),
  drift: makeSprite(0.64, 0.24, 8, drawDrift),
  log: makeSprite(0.88, 0.22, 8, drawLog),
  longLog: makeSprite(2.24, 0.22, 8, drawLog),
  mouse: [0, 1].map((f) => makeSprite(0.36, 0.27, 14, (g, w, h) => drawMouse(g, w, h, f))),
  lantern: makeSprite(0.24, 1.0, 34, drawLantern),
  rock: makeSprite(0.56, 0.30, 6, drawRock),
  bush: makeSprite(0.46, 0.30, 6, drawBush),
  house: makeSprite(0.86, 0.78, 22, drawHouse),
  player: makeSprite(0.52, 0.66, 24, drawPlayer),
};

/* ============================ Background =========================== */
let twinkles = [], shooting = null;
function buildSky() {
  const sh = horizonY + 4;
  const R = seeded(1225), rand = (a, b) => a + R() * (b - a), Math = Object.assign(Object.create(globalThis.Math), { random: R });
  skyC = makeCanvas(W * DPR, sh * DPR);
  const g = skyC.getContext('2d');
  g.scale(DPR, DPR);
  const gr = g.createLinearGradient(0, 0, 0, sh);
  gr.addColorStop(0, '#081a12'); gr.addColorStop(0.35, '#0e2a1e'); gr.addColorStop(0.8, '#143523'); gr.addColorStop(1, '#28523b');
  g.fillStyle = gr; g.fillRect(0, 0, W, sh);
  const n = Math.round((W * sh) / 1800);
  for (let i = 0; i < n; i++) {
    const y = Math.pow(Math.random(), 1.4) * sh * 0.85;
    g.globalAlpha = rand(0.25, 0.9) * (1 - y / sh);
    g.fillStyle = Math.random() < 0.15 ? '#ffe9b0' : '#ffffff';
    const r = Math.random() < 0.9 ? rand(0.4, 1) : rand(1, 1.6);
    g.beginPath(); g.arc(Math.random() * W, y, r, 0, TAU); g.fill();
  }
  g.globalAlpha = 1;
  // луна
  const mx = W * 0.8, my = sh * 0.3, mr = Math.min(W, H) * 0.045;
  const halo = g.createRadialGradient(mx, my, mr, mx, my, mr * 6);
  halo.addColorStop(0, 'rgba(255,240,200,.28)'); halo.addColorStop(1, 'rgba(255,240,200,0)');
  g.fillStyle = halo; g.fillRect(mx - mr * 6, my - mr * 6, mr * 12, mr * 12);
  g.shadowColor = '#fff3cf'; g.shadowBlur = 30;
  const mg = g.createRadialGradient(mx - mr * 0.3, my - mr * 0.3, 0, mx, my, mr);
  mg.addColorStop(0, '#fffdf3'); mg.addColorStop(1, '#f1e2b8');
  g.fillStyle = mg; g.beginPath(); g.arc(mx, my, mr, 0, TAU); g.fill();
  g.shadowBlur = 0; g.fillStyle = 'rgba(190,170,130,.25)';
  [[-0.3, -0.2, 0.22], [0.3, 0.25, 0.16], [0.1, -0.4, 0.1]].forEach(([u, v, r]) => { g.beginPath(); g.arc(mx + u * mr, my + v * mr, r * mr, 0, TAU); g.fill(); });

  twinkles = [];
  for (let i = 0; i < 38; i++) twinkles.push({ x: Math.random() * W, y: Math.pow(Math.random(), 1.3) * sh * 0.75, r: rand(4, 9), ph: rand(0, TAU), sp: rand(1.2, 3) });
}

function buildMountains() {
  const R = seeded(2412), rand = (a, b) => a + R() * (b - a), Math = Object.assign(Object.create(globalThis.Math), { random: R });
  const mw = Math.ceil(W * 1.5);
  const make = (mh, base, color, capAlpha, seed, extras) => {
    const c = makeCanvas(mw * DPR, mh * DPR), g = c.getContext('2d');
    g.scale(DPR, DPR);
    const f = [rand(0.004, 0.007), rand(0.011, 0.016), rand(0.025, 0.035)];
    const ph = [rand(0, TAU), rand(0, TAU), rand(0, TAU)];
    const yAt = (x) => mh - base * (0.55 + 0.25 * Math.sin(x * f[0] + ph[0]) + 0.15 * Math.sin(x * f[1] + ph[1]) + 0.06 * Math.abs(Math.sin(x * f[2] + ph[2])));
    g.beginPath(); g.moveTo(0, mh);
    for (let x = 0; x <= mw; x += 6) g.lineTo(x, yAt(x));
    g.lineTo(mw, mh); g.closePath();
    const bg = g.createLinearGradient(0, mh - base, 0, mh);
    bg.addColorStop(0, color[0]); bg.addColorStop(1, color[1]);
    g.fillStyle = bg; g.fill();
    g.save(); g.clip();
    const cap = g.createLinearGradient(0, mh - base * 1.05, 0, mh - base * 0.45);
    cap.addColorStop(0, `rgba(235,244,255,${capAlpha})`); cap.addColorStop(1, 'rgba(235,244,255,0)');
    g.fillStyle = cap; g.fillRect(0, 0, mw, mh);
    g.restore();
    if (extras) extras(g, mw, mh);
    return c;
  };
  const farH = horizonY * 0.5, nearH = horizonY * 0.36;
  mtnFar = make(farH, farH * 0.95, ['#294d39', '#1b3829'], 0.55);
  mtnNear = make(nearH, nearH * 0.9, ['#193c2a', '#102b1e'], 0.35, 0, (g, mw, mh) => {
    // силуэты ёлок
    g.fillStyle = '#0b2419';
    for (let x = 0; x < mw; x += rand(5, 12)) {
      const th = rand(6, 16);
      g.beginPath(); g.moveTo(x - th * 0.35, mh); g.lineTo(x, mh - th); g.lineTo(x + th * 0.35, mh); g.fill();
    }
    // силуэты праздничных домиков вдалеке
    for (let i = 0; i < Math.max(4, Math.round(mw / 160)); i++) {
      const hx = (i + 0.35 + Math.random() * 0.35) * (mw / Math.max(4, Math.round(mw / 160)));
      const hw = rand(18, 28), hh = rand(11, 16);
      g.fillStyle = '#0d162a';
      g.fillRect(hx - hw / 2, mh - hh, hw, hh);
      g.beginPath(); g.moveTo(hx - hw * 0.62, mh - hh); g.lineTo(hx, mh - hh - hw * 0.42); g.lineTo(hx + hw * 0.62, mh - hh); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(230,242,255,.55)'; g.lineWidth = 1.6;
      g.beginPath(); g.moveTo(hx - hw * 0.62, mh - hh); g.lineTo(hx, mh - hh - hw * 0.42); g.lineTo(hx + hw * 0.62, mh - hh); g.stroke();
      g.fillStyle = '#FFD166';
      g.fillRect(hx - hw * 0.26, mh - hh * 0.68, 3.2, 3.6);
      g.fillRect(hx + hw * 0.08, mh - hh * 0.68, 3.2, 3.6);
      const gl = g.createRadialGradient(hx, mh - hh * 0.55, 0, hx, mh - hh * 0.55, 14);
      gl.addColorStop(0, 'rgba(255,209,102,.45)'); gl.addColorStop(1, 'rgba(255,209,102,0)');
      g.fillStyle = gl; g.fillRect(hx - 14, mh - hh * 0.55 - 14, 28, 28);
    }
    // огоньки деревни
    for (let i = 0; i < Math.round(mw / 45); i++) {
      const x = Math.random() * mw, y = mh - rand(2, 10);
      const gl = g.createRadialGradient(x, y, 0, x, y, 6);
      gl.addColorStop(0, 'rgba(255,209,102,.95)'); gl.addColorStop(1, 'rgba(255,209,102,0)');
      g.fillStyle = gl; g.fillRect(x - 6, y - 6, 12, 12);
    }
  });
}

/* ---- Морозная рамка (статичный слой, показывается через opacity) ---- */
function buildFrost() {
  const fd = Math.min(DPR, 2);
  frostCanvas.width = Math.round(W * fd); frostCanvas.height = Math.round(H * fd);
  const g = frostCanvas.getContext('2d');
  g.setTransform(fd, 0, 0, fd, 0, 0);
  g.clearRect(0, 0, W, H);
  const gr = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.32, W / 2, H / 2, Math.hypot(W, H) * 0.55);
  gr.addColorStop(0, 'rgba(170,230,255,0)'); gr.addColorStop(0.6, 'rgba(170,230,255,.18)'); gr.addColorStop(1, 'rgba(210,245,255,.75)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineCap = 'round';
  g.shadowColor = '#9fe7ff'; g.shadowBlur = 6;
  const branch = (x, y, a, len, depth) => {
    if (depth <= 0 || len < 3) return;
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    g.lineWidth = depth * 0.6;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
    branch(x2, y2, a + rand(-0.3, 0.3), len * 0.7, depth - 1);
    branch(x + (x2 - x) * 0.5, y + (y2 - y) * 0.5, a + 0.9, len * 0.45, depth - 1);
    branch(x + (x2 - x) * 0.5, y + (y2 - y) * 0.5, a - 0.9, len * 0.45, depth - 1);
  };
  const edge = Math.min(W, H) * 0.12;
  for (let i = 0; i < 46; i++) {
    const side = i % 4;
    let x, y, a;
    if (side === 0) { x = Math.random() * W; y = 0; a = Math.PI / 2; }
    else if (side === 1) { x = Math.random() * W; y = H; a = -Math.PI / 2; }
    else if (side === 2) { x = 0; y = Math.random() * H; a = 0; }
    else { x = W; y = Math.random() * H; a = Math.PI; }
    branch(x, y, a + rand(-0.6, 0.6), rand(edge * 0.4, edge), 4);
  }
}

/* ============================== Snowfall =========================== */
let flakes = [];
function initSnow() {
  flakes = [];
  const n = Math.round(clamp((W * H) / 3200, 90, 220));
  for (let i = 0; i < n; i++) {
    const layer = i % 3; // 0 далёкие, 1 средние, 2 близкие
    flakes.push({
      x: Math.random() * W, y: Math.random() * H, layer,
      r: [rand(0.7, 1.3), rand(1.4, 2.3), rand(2.6, 4.2)][layer],
      vy: [rand(16, 30), rand(36, 56), rand(70, 110)][layer],
      a: [0.4, 0.65, 0.85][layer], ph: rand(0, TAU), sw: rand(0.5, 1.6),
    });
  }
}
function updateSnow(dt) {
  const sf = 0.7 + S.speed / 40;
  for (const f of flakes) {
    f.y += f.vy * dt * sf;
    f.x += (Math.sin(S.t * f.sw + f.ph) * 14 - 8 - P.vx * (f.layer + 1) * 14 - S.curve * 20 * (f.layer + 1)) * dt;
    if (f.y > H + 6) { f.y = -6; f.x = Math.random() * W; }
    if (f.x < -6) f.x += W + 12; else if (f.x > W + 6) f.x -= W + 12;
  }
}
function drawSnow(layerMin, layerMax) {
  for (const f of flakes) {
    if (f.layer < layerMin || f.layer > layerMax) continue;
    ctx.globalAlpha = f.a;
    const d = f.r * 2.4;
    ctx.drawImage(SNOWDOT, f.x - d / 2, f.y - d / 2, d, d);
  }
  ctx.globalAlpha = 1;
}

/* ============================== State ============================== */
const S = {
  mode: 'menu', t: 0, speed: CFG.MENU_SPEED, baseSpeed: CFG.BASE_SPEED,
  dist: 0, gifts: 0, score: 0, best: parseInt(Store.get('nutcracker_best', '0'), 10) || 0,
  elapsed: 0, curve: 0, curveTarget: 0, curveTimer: 2, shake: 0,
  nextRow: 8, decorAcc: 0, lanternAcc: 0, glintAcc: 0, houseAcc: 0, lastSnowball: 0, lanternSide: 1,
  crashT: 0, crashCause: '', newBest: false, objs: [], trail: [], scroll: 0, bonus: 0,
  onboardT: 0, onboardDone: false,
};
const P = { x: 0, vx: 0, h: 0, vh: 0, tilt: 0, snow: 0, snowVis: 0, shield: 0, shieldVis: 0, invuln: 0, jumpBuf: 0, spin: 0, spinV: 0, squash: 0 };
const cam = { x: 0 };
const parts = [], floats = [];

const difficulty = () => clamp((S.baseSpeed - CFG.BASE_SPEED) / (CFG.MAX_SPEED - CFG.BASE_SPEED), 0, 1);
const proj = (z) => 1 / (1 + z / CFG.ZS);
const groundY = (p) => horizonY + (playerY - horizonY) * p;
const curveOff = (p) => { const k = 1 - p; return k > 0 ? S.curve * unitPx * 2.2 * k * k : 0; };
const screenX = (x, p) => cx + (x - cam.x) * unitPx * p + curveOff(p);

function addObj(type, x, z, extra) {
  const o = { type, x, z, prevZ: z, seed: Math.random(), hit: false, scale: 1 };
  if (extra) Object.assign(o, extra);
  S.objs.push(o);
  return o;
}

/* ---- декор по бокам трассы (ёлки, камни, кустики, фонари, домики вдалеке) ---- */
function spawnDecor(z) {
  const side = Math.random() < 0.5 ? -1 : 1;
  const r = Math.random();
  if (r < 0.56) {
    addObj('deco', side * rand(1.42, 3.5), z, { scale: rand(0.85, 1.65), lit: Math.random() < 0.38 });
  } else if (r < 0.78) {
    addObj('bush', side * rand(1.30, 2.55), z, { scale: rand(0.85, 1.35) });
  } else {
    addObj('rock', side * rand(1.32, 2.75), z, { scale: rand(0.8, 1.4), flip: Math.random() < 0.5 });
  }
}
function spawnHouse(z) {
  const side = Math.random() < 0.5 ? -1 : 1;
  addObj('house', side * rand(2.35, 3.85), z, { scale: rand(1.05, 1.45) });
}
function spawnLantern(z) { S.lanternSide *= -1; addObj('lantern', S.lanternSide * 1.2, z); }
function spawnGlint(z) { addObj('glint', rand(-3, 3), z); }
function prefillDecor() {
  for (let z = CFG.REMOVE_Z; z < CFG.SPAWN_Z; z += 1.55) spawnDecor(z + rand(-0.45, 0.45));
  for (let z = 10; z < CFG.SPAWN_Z; z += CFG.LANTERN_GAP) spawnLantern(z);
  for (let z = 22; z < CFG.SPAWN_Z; z += 44) spawnHouse(z);
  for (let z = 0; z < CFG.SPAWN_Z; z += 1.2) spawnGlint(z);
}

/* ---- генерация рядов препятствий: всегда есть проход ---- */
function spawnRow() {
  const d = difficulty();
  const z = CFG.SPAWN_Z;
  const L = CFG.LANES;
  const gap = S.baseSpeed * lerp(0.95, 0.58, d);

  if (!P.shield && S.dist - S.lastSnowball > 320 && Math.random() < 0.24) {
    S.lastSnowball = S.dist;
    addObj('snowball', pick(L), z);
    return gap * 0.8;
  }
  const free = [0, 1, 2, 3, 4];
  const take = (i) => { const k = free.indexOf(i); if (k >= 0) free.splice(k, 1); };
  const takeRandom = () => free.splice(randi(0, free.length - 1), 1)[0];

  let r = Math.random();
  if (r < 0.19) { // линия подарков
    let lane = randi(0, 4);
    const n = randi(4, 6), zig = Math.random() < 0.4;
    for (let i = 0; i < n; i++) {
      addObj('gift', L[lane], z + i * 2.6, { v: randi(0, 3) });
      if (zig && i % 2 === 1) lane = clamp(lane + (Math.random() < 0.5 ? -1 : 1), 0, 4);
    }
    return gap + n * 2.6;
  }
  r = Math.random();
  let type;
  if (r < 0.32) type = 'trees';
  else if (r < 0.48) type = 'drift';
  else if (r < 0.66) type = S.dist > 110 ? 'log' : 'trees';
  else if (r < 0.82) type = S.dist > 160 ? 'crack' : 'drift';
  else type = S.dist > 80 ? 'mouse' : 'drift';

  switch (type) {
    case 'trees': {
      const n = 1 + (Math.random() < 0.35 + d * 0.35 ? 1 : 0) + (d > 0.45 && Math.random() < 0.35 ? 1 : 0);
      for (let i = 0; i < n; i++) addObj('tree', L[takeRandom()] + rand(-0.04, 0.04), z + rand(-1, 1), { scale: rand(0.95, 1.12) });
      break;
    }
    case 'drift': {
      const n = d > 0.3 && Math.random() < 0.4 ? 2 : 1;
      for (let i = 0; i < n; i++) addObj('drift', L[takeRandom()] + rand(-0.03, 0.03), z);
      break;
    }
    case 'log': {
      if (S.dist > 220 && Math.random() < 0.45) {
        // длинное поваленное бревно через всю трассу — обязательно прыгать!
        addObj('longLog', 0, z);
        free.length = 0;
        if (Math.random() < 0.55) addObj('gift', pick(L), z, { v: randi(0, 3) });
      } else {
        const li = pick([1, 2, 3]);
        take(li - 1); take(li); take(li + 1);
        addObj('log', L[li], z);
        if (d > 0.5 && Math.random() < 0.3 && free.length > 1) addObj('tree', L[free.splice(0, 1)[0]], z + 1);
      }
      break;
    }
    case 'crack': {
      // широкая ледяная трещина (проталина) — обязательно перепрыгнуть!
      addObj('crack', 0, z, { hw: 1.04 * HB, dz: 0.72 });
      free.length = 0;
      if (Math.random() < 0.5) addObj('gift', pick(L), z, { v: randi(0, 3) });
      break;
    }
    case 'mouse': {
      const n = d > 0.4 && Math.random() < 0.35 ? 2 : 1;
      let side = Math.random() < 0.5 ? -1 : 1;
      for (let i = 0; i < n; i++) {
        addObj('mouse', side * rand(0.95, 1.25), z + i * 6, { vx: -side * rand(0.55, 0.95) * (1 + d * 0.35) });
        side = -side;
      }
      free.length = 0;
      break;
    }
  }
  if (free.length && Math.random() < 0.5) addObj('gift', L[pick(free)], z, { v: randi(0, 3) });
  return gap;
}

/* ============================== Particles ========================== */
function emit(p) { if (parts.length < 420) parts.push(p); }
function burst(x, y, n, opts) {
  for (let i = 0; i < n; i++) {
    const a = rand(opts.a0 ?? 0, opts.a1 ?? TAU), sp = rand(opts.s0, opts.s1);
    emit({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: opts.g ?? 0, drag: opts.drag ?? 1.5,
      life: 0, max: rand(opts.l0, opts.l1), size: rand(opts.z0, opts.z1), grow: opts.grow ?? 0,
      spr: typeof opts.spr === 'function' ? opts.spr() : opts.spr, add: opts.add ?? true,
    });
  }
}
function floatText(x, y, text, color) { floats.push({ x, y, text, color, life: 0, max: 1.1 }); }

/* ============================== Input ============================== */
const keys = { left: false, right: false };
let activeTouch = null;     // { id, sx, sy, x, y, t, startPx, movedX, jumped, dragging }
let touchTargetX = null;    // целевой X при ведении пальцем (Drag / Follow)
const touchTrail = [];      // лёгкое свечение в точке касания (первые секунды заезда)

function dismissOnboard() { S.onboardT = 0; S.onboardDone = true; }
function requestJump() { if (S.mode === 'playing') { P.jumpBuf = 0.16; dismissOnboard(); } }
function clearTouch() { activeTouch = null; touchTargetX = null; }

function recordTouchGlow(x, y, strength) {
  if (S.elapsed > 4.0) return;
  const fade = clamp(1 - Math.max(0, S.elapsed - 2.5) / 1.5, 0, 1);
  if (fade <= 0.02) return;
  touchTrail.push({ x, y, life: 0, max: 0.36, r: 26 * strength, a: 0.55 * fade });
  if (touchTrail.length > 24) touchTrail.shift();
}

function beginDrag(id, clientX, clientY) {
  activeTouch = {
    id, sx: clientX, sy: clientY, x: clientX, y: clientY,
    t: performance.now(), startPx: P.x, movedX: 0, jumped: false, dragging: false,
  };
  touchTargetX = null;
  recordTouchGlow(clientX, clientY, 1.15);
}

function moveDrag(clientX, clientY) {
  const tr = activeTouch;
  if (!tr) return;
  tr.x = clientX; tr.y = clientY;
  const dx = clientX - tr.sx;
  const dy = clientY - tr.sy;
  const absDx = Math.abs(dx), absDy = Math.abs(dy);
  if (absDx > tr.movedX) tr.movedX = absDx;

  // Свайп вверх — прыжок (можно продолжать рулить в воздухе)
  if (!tr.jumped && dy < -30 && absDy > absDx * 0.9 && performance.now() - tr.t < 420) {
    requestJump();
    tr.jumped = true;
    tr.sy = clientY;
  }

  // Плавное ведение пальцем (высокая чувствительность: ≈46% ширины экрана = вся трасса)
  if (absDx > 4 || tr.dragging) {
    tr.dragging = true;
    if (S.onboardT > 0) dismissOnboard();
    const dragScale = (CFG.X_LIMIT * 2) / Math.max(W * 0.46, 150);
    let tx = tr.startPx + dx * dragScale;
    if (tx > CFG.X_LIMIT) { tx = CFG.X_LIMIT; tr.startPx = CFG.X_LIMIT; tr.sx = clientX; }
    else if (tx < -CFG.X_LIMIT) { tx = -CFG.X_LIMIT; tr.startPx = -CFG.X_LIMIT; tr.sx = clientX; }
    touchTargetX = tx;
  }
  recordTouchGlow(clientX, clientY, 0.85);
}

function endDrag() {
  const tr = activeTouch;
  if (!tr) return;
  const dtMs = performance.now() - tr.t;
  const absDy = Math.abs(tr.y - tr.sy);
  // Короткий тап без сдвига вбок — мгновенный прыжок
  if (!tr.jumped && tr.movedX < 14 && absDy < 24 && dtMs < 280) {
    requestJump();
  }
  clearTouch();
}

// Нативные touch-события с { passive: false } — защита от скролла, зума и закрытия шторки Telegram
canvas.addEventListener('touchstart', (e) => {
  Sound.unlock();
  e.preventDefault();
  if (S.mode !== 'playing') return;
  const t = e.changedTouches[0];
  if (t) beginDrag(t.identifier, t.clientX, t.clientY);
}, { passive: false });

canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  if (S.mode !== 'playing' || !activeTouch) return;
  for (let i = 0; i < e.changedTouches.length; i++) {
    const t = e.changedTouches[i];
    if (t.identifier === activeTouch.id) { moveDrag(t.clientX, t.clientY); break; }
  }
}, { passive: false });

const onTouchEnd = (e) => {
  if (!activeTouch) return;
  for (let i = 0; i < e.changedTouches.length; i++) {
    if (e.changedTouches[i].identifier === activeTouch.id) { endDrag(); break; }
  }
};
canvas.addEventListener('touchend', onTouchEnd, { passive: false });
canvas.addEventListener('touchcancel', () => clearTouch(), { passive: false });

// Подстраховка на document.body, чтобы Telegram WebView не перехватывал свайпы
document.body.addEventListener('touchmove', (e) => {
  if (S.mode === 'playing') e.preventDefault();
}, { passive: false });

// Мышь / стилус на десктопе (touch уже обработан выше — без дублирования)
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') return;
  Sound.unlock();
  if (S.mode !== 'playing') return;
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
  beginDrag(e.pointerId, e.clientX, e.clientY);
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch' || !activeTouch || e.pointerId !== activeTouch.id) return;
  moveDrag(e.clientX, e.clientY);
});
const onPointerEnd = (e) => {
  if (e.pointerType === 'touch' || !activeTouch || e.pointerId !== activeTouch.id) return;
  endDrag();
};
canvas.addEventListener('pointerup', onPointerEnd);
canvas.addEventListener('pointercancel', () => clearTouch());
canvas.addEventListener('lostpointercapture', () => clearTouch());

window.addEventListener('keydown', (e) => {
  Sound.unlock();
  const k = e.code;
  if (k === 'ArrowLeft' || k === 'KeyA') keys.left = true;
  else if (k === 'ArrowRight' || k === 'KeyD') keys.right = true;
  else if (k === 'ArrowUp' || k === 'KeyW' || k === 'Space') {
    e.preventDefault();
    if (e.repeat) return;
    if (S.mode === 'playing') requestJump();
    else if (S.mode === 'menu' || S.mode === 'over') startGame();
    else if (S.mode === 'paused') resumeGame();
  } else if (k === 'Escape' || k === 'KeyP') togglePause();
  else if (k === 'Enter' && (S.mode === 'menu' || S.mode === 'over')) startGame();
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.left = false;
  else if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = false;
});

/* ============================== Update ============================= */
function update(dt) {
  S.t += dt;
  S.curveTimer -= dt;
  if (S.curveTimer <= 0) { S.curveTarget = rand(-0.7, 0.7); S.curveTimer = rand(3, 7); }
  updateSnow(dt);
  updateTwinkles(dt);
  if (S.mode === 'paused') return;

  S.curve = damp(S.curve, S.curveTarget, 0.5, dt);

  let target = 0;
  if (S.mode === 'playing') {
    S.elapsed += dt;
    // плавное нарастание скорости с каждой сотней метров
    S.baseSpeed = Math.min(CFG.MAX_SPEED, CFG.BASE_SPEED + (S.dist / 100) * CFG.SPEED_STEP);
    target = S.baseSpeed;
    if (S.onboardT > 0) { S.onboardT = Math.max(0, S.onboardT - dt); if (S.onboardT === 0) S.onboardDone = true; }
  } else if (S.mode === 'menu') target = CFG.MENU_SPEED;
  S.speed = damp(S.speed, target, S.mode === 'crashing' ? 3 : 2.5, dt);
  const move = S.speed * dt;
  S.scroll += move;
  if (S.mode === 'playing') S.dist += move;

  // мир едет навстречу
  const objs = S.objs;
  for (let i = objs.length - 1; i >= 0; i--) {
    const o = objs[i];
    o.prevZ = o.z; o.z -= move;
    if (o.type === 'mouse' && o.z < 50 && S.mode !== 'over') o.x += o.vx * dt;
    if (o.z < CFG.REMOVE_Z || o.dead || (o.type === 'mouse' && Math.abs(o.x) > 1.7)) objs.splice(i, 1);
  }
  S.decorAcc += move; while (S.decorAcc >= 1.55) { S.decorAcc -= 1.55; spawnDecor(CFG.SPAWN_Z - S.decorAcc); }
  S.lanternAcc += move; if (S.lanternAcc >= CFG.LANTERN_GAP) { S.lanternAcc -= CFG.LANTERN_GAP; spawnLantern(CFG.SPAWN_Z); }
  S.houseAcc += move; if (S.houseAcc >= 46) { S.houseAcc -= 46; spawnHouse(CFG.SPAWN_Z); }
  S.glintAcc += move; while (S.glintAcc >= 1.2) { S.glintAcc -= 1.2; spawnGlint(CFG.SPAWN_Z - S.glintAcc); }

  if (S.mode === 'playing') {
    S.nextRow -= move;
    if (S.nextRow <= 0) S.nextRow += spawnRow();
  }

  updatePlayer(dt, move);
  if (S.mode === 'playing') collide();

  // след полозьев
  for (const p of S.trail) p.z -= move;
  if (S.mode !== 'over') S.trail.unshift({ x: P.x, z: 0, air: P.h > 0.02 });
  while (S.trail.length && S.trail[S.trail.length - 1].z < CFG.NEAR_Z - 0.2) S.trail.pop();

  if (S.mode === 'crashing') {
    S.crashT += dt;
    if (S.crashT > 1.2) gameOver();
  }

  updateParticles(dt);
  S.shake = Math.max(0, S.shake - dt * 2.2);
  updateHUD();
}

function updatePlayer(dt, move) {
  let dir = 0;
  const keyDir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  if (S.mode === 'playing') {
    dir = keyDir;
    if (dir !== 0) {
      touchTargetX = null;
      if (S.onboardT > 0) dismissOnboard();
    }
  } else if (S.mode === 'menu') {
    const tx = Math.sin(S.t * 0.55) * 0.45;
    dir = clamp((tx - P.x) * 4, -1, 1);
  }
  const sticky = P.snow > 0;
  if (S.mode !== 'crashing' && S.mode !== 'over') {
    if (S.mode === 'playing' && keyDir === 0 && touchTargetX !== null) {
      // Плавное следование за пальцем без задержек (вязкость от снега сохраняется)
      const followRate = sticky ? 5.2 : 18;
      const prevX = P.x;
      P.x = damp(P.x, touchTargetX, followRate, dt);
      P.vx = clamp((P.x - prevX) / Math.max(dt, 1e-4), -3.2, 3.2);
    } else {
      const maxV = (sticky ? 1.05 : 1.85) + S.speed * 0.012;
      const resp = sticky ? 2.4 : 10;
      P.vx = damp(P.vx, dir * maxV, resp, dt);
      P.x += P.vx * dt;
    }
    if (P.x > CFG.X_LIMIT) { P.x = CFG.X_LIMIT; P.vx = Math.min(P.vx, 0); }
    if (P.x < -CFG.X_LIMIT) { P.x = -CFG.X_LIMIT; P.vx = Math.max(P.vx, 0); }
    P.tilt = damp(P.tilt, clamp(P.vx * 0.17, -0.34, 0.34), 10, dt);
  } else {
    P.spin += P.spinV * dt; P.spinV = damp(P.spinV, 0, 2.5, dt);
    P.x += P.vx * dt; P.vx = damp(P.vx, 0, 3, dt);
  }
  cam.x = damp(cam.x, P.x * CFG.CAM_FOLLOW, 4, dt);

  // прыжок
  P.jumpBuf -= dt;
  if (S.mode === 'playing' && P.jumpBuf > 0 && P.h <= 0 && P.vh <= 0) {
    P.vh = CFG.JUMP_V; P.jumpBuf = 0; P.squash = -0.12;
    Sound.jump(); haptic('light');
  }
  if (P.h > 0 || P.vh > 0) {
    P.vh -= CFG.GRAVITY * dt; P.h += P.vh * dt;
    if (P.h <= 0) {
      P.h = 0; P.vh = 0; P.squash = 0.18;
      if (S.mode === 'playing') {
        Sound.land();
        burst(screenX(P.x, 1), playerY, 14, { a0: Math.PI * 1.05, a1: Math.PI * 1.95, s0: 40, s1: 160, g: 380, l0: 0.3, l1: 0.6, z0: 3, z1: 7, spr: SNOWDOT, add: false });
      }
    }
  }
  P.squash = damp(P.squash, 0, 9, dt);

  // таймеры
  if (P.snow > 0) { P.snow -= dt; if (P.snow <= 0) meltSnow(false); }
  P.snowVis = damp(P.snowVis, P.snow > 0 ? 1 : 0, 6, dt);
  if (P.invuln > 0) P.invuln = Math.max(0, P.invuln - dt);
  P.shieldVis = damp(P.shieldVis, P.shield > 0 ? 1 : 0, 7, dt);

  // искрящийся след и снежная пыль при поворотах
  if (S.mode === 'playing' || S.mode === 'menu') {
    if (P.h < 0.02) {
      const sx = screenX(P.x, 1), k = unitPx;
      for (const s of [-1, 1]) {
        if (Math.random() < 0.85) {
          emit({ x: sx + s * 0.2 * k + rand(-3, 3), y: playerY + rand(-2, 2), vx: rand(-25, 25) + s * 12, vy: rand(30, 90) + S.speed * 4,
            g: 0, drag: 1, life: 0, max: rand(0.25, 0.55), size: rand(3, 7), grow: 0,
            spr: Math.random() < 0.18 ? GLOW.gold : Math.random() < 0.5 ? GLOW.cyan : GLOW.white, add: true });
        }
      }
      if (Math.abs(P.vx) > 0.55 && Math.random() < 0.82) {
        const s = -Math.sign(P.vx);
        emit({ x: sx + s * 0.22 * k, y: playerY - 4, vx: s * rand(70, 190), vy: rand(-120, -35), g: 420, drag: 1.2,
          life: 0, max: rand(0.3, 0.62), size: rand(3.5, 7), grow: 0, spr: SNOWDOT, add: false });
        if (Math.random() < 0.45) {
          emit({ x: sx + s * 0.2 * k, y: playerY - 2, vx: s * rand(50, 140), vy: rand(-80, -15), g: 240, drag: 1.1,
            life: 0, max: rand(0.25, 0.48), size: rand(4, 9), grow: 0, spr: Math.random() < 0.5 ? GLOW.cyan : GLOW.white, add: true });
        }
      }
    }
  }
}

function collide() {
  const px = P.x;
  for (const o of S.objs) {
    if (o.hit) continue;
    const def = DEF[o.type];
    if (o.type === 'lantern') {
      if (o.prevZ > 0 && o.z <= 0 && P.snow > 0) meltSnow(true);
      continue;
    }
    if (!def) continue;
    const dz = o.dz || CFG.HIT_DZ;
    if (!(o.z <= dz && o.prevZ >= -dz)) continue;
    const dxAbs = Math.abs(o.x - px);
    const p = proj(Math.max(o.z, 0));
    const sx = screenX(o.x, p), sy = groundY(p);

    if (o.type === 'gift') {
      if (dxAbs < def.hw + CFG.PHW) {
        o.hit = true; o.dead = true;
        S.gifts++;
        Sound.gift(); haptic('light');
        burst(sx, sy - unitPx * 0.15, 28, { s0: 80, s1: 280, g: 160, l0: 0.5, l1: 1, z0: 6, z1: 14, spr: () => (Math.random() < 0.75 ? GLOW.gold : GLOW.white) });
        emit({ x: sx, y: sy - unitPx * 0.15, vx: 0, vy: 0, g: 0, drag: 0, life: 0, max: 0.35, size: unitPx * 0.3, grow: unitPx * 0.6, spr: GLOW.gold, add: true });
        floatText(sx, sy - unitPx * 0.35, '+10', '#FFD166');
        popHud('hudGifts');
      }
      continue;
    }
    if (o.type === 'snowball') {
      if (dxAbs < def.hw + CFG.PHW) {
        o.hit = true; o.dead = true;
        P.shield = 1; // морозный купол: спасает от одного столкновения
        P.snow = 0;
        Sound.power(); haptic('medium');
        burst(sx, sy - unitPx * 0.15, 34, { s0: 90, s1: 320, g: 60, l0: 0.5, l1: 1.1, z0: 6, z1: 16, spr: () => (Math.random() < 0.6 ? GLOW.cyan : GLOW.white) });
        floatText(sx, sy - unitPx * 0.4, tr("Морозный щит!"), '#bff0ff');
      }
      continue;
    }

    if (P.invuln > 0) continue;

    // препятствия
    if (o.type === 'drift') {
      if (dxAbs >= def.hw + CFG.PHW) continue;
      if (P.h > def.jump) continue;
      if (P.shield > 0) { smash(o, sx, sy); continue; }
      // задели сугроб — налипает снежный ком (вязкий руль 2.5с до фонаря), а прямой удар в центр — столкновение
      if (dxAbs < def.core + CFG.PHW) { crash(o, def.cause); return; }
      o.hit = true;
      P.snow = CFG.SNOW_TIME;
      Sound.snow(); haptic('medium');
      burst(sx, sy - unitPx * 0.08, 24, { a0: Math.PI, a1: TAU, s0: 60, s1: 220, g: 500, l0: 0.4, l1: 0.8, z0: 4, z1: 9, spr: SNOWDOT, add: false });
      floatText(screenX(P.x, 1), playerY - unitPx * 0.8, tr("Налип снег!"), '#ffffff');
      continue;
    }
    const hw = o.hw ?? def.hw;
    if (dxAbs < hw + CFG.PHW && P.h <= def.jump) {
      if (P.shield > 0) { smash(o, sx, sy); continue; }
      crash(o, def.cause); return;
    }
  }
}

function smash(o, sx, sy) {
  o.hit = true;
  if (o.type !== 'crack') o.dead = true;
  P.shield = 0;
  P.invuln = CFG.INVULN;
  Sound.smash(); haptic('heavy');
  S.shake = Math.max(S.shake, 0.55);
  const px = screenX(P.x, 1), py = playerY - P.h * unitPx - unitPx * 0.25;
  burst(px, py, 34, { s0: 110, s1: 360, g: 420, l0: 0.4, l1: 0.9, z0: 4, z1: 11, spr: SNOWDOT, add: false });
  burst(px, py, 22, { s0: 70, s1: 240, g: 40, l0: 0.35, l1: 0.8, z0: 8, z1: 20, spr: GLOW.cyan });
  floatText(px, py - unitPx * 0.25, tr("Щит спас!"), '#bff0ff');
}

function meltSnow(byLantern) {
  P.snow = 0;
  if (!byLantern) return;
  Sound.melt();
  const sx = screenX(P.x, 1);
  burst(sx, playerY - unitPx * 0.3, 18, { a0: -Math.PI * 0.9, a1: -Math.PI * 0.1, s0: 20, s1: 70, g: -40, l0: 0.6, l1: 1.2, z0: 10, z1: 22, grow: 20, spr: GLOW.white });
  floatText(sx, playerY - unitPx * 0.85, tr("Тепло! Снег растаял"), '#FFD166');
}

function crash(o, cause) {
  S.mode = 'crashing'; S.crashT = 0; S.crashCause = cause; S.shake = 1;
  P.spinV = (o.x < P.x ? 1 : -1) * rand(7, 10);
  P.vx = (o.x < P.x ? 1 : -1) * 0.8;
  if (P.h <= 0) P.vh = 2.2;
  Sound.crash(); haptic('error');
  const sx = screenX(P.x, 1);
  burst(sx, playerY - unitPx * 0.2, 46, { s0: 120, s1: 420, g: 520, l0: 0.5, l1: 1.1, z0: 4, z1: 11, spr: SNOWDOT, add: false });
  burst(sx, playerY - unitPx * 0.3, 18, { s0: 60, s1: 220, g: 100, l0: 0.4, l1: 0.9, z0: 6, z1: 14, spr: () => pick([GLOW.gold, GLOW.red, GLOW.white]) });
  clearTouch();
  document.body.classList.remove('playing');
}

function updateParticles(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.life += dt;
    if (p.life >= p.max) { parts.splice(i, 1); continue; }
    p.vy += p.g * dt;
    const d = Math.exp(-p.drag * dt);
    p.vx *= d; p.vy *= d;
    p.x += p.vx * dt; p.y += p.vy * dt;
  }
  for (let i = floats.length - 1; i >= 0; i--) {
    const f = floats[i];
    f.life += dt; f.y -= 50 * dt;
    if (f.life >= f.max) floats.splice(i, 1);
  }
  for (let i = touchTrail.length - 1; i >= 0; i--) {
    touchTrail[i].life += dt;
    if (touchTrail[i].life >= touchTrail[i].max) touchTrail.splice(i, 1);
  }
}

function updateTwinkles(dt) {
  if (!shooting && Math.random() < dt / 7) {
    shooting = { x: rand(W * 0.1, W * 0.7), y: rand(horizonY * 0.08, horizonY * 0.4), vx: rand(380, 560), vy: rand(90, 160), life: 0, max: rand(0.7, 1.1) };
  }
  if (shooting) {
    shooting.life += dt; shooting.x += shooting.vx * dt; shooting.y += shooting.vy * dt;
    if (shooting.life > shooting.max) shooting = null;
  }
}

/* ============================== Render ============================= */
function render() {
  ctx.save();
  if (S.shake > 0) ctx.translate(rand(-1, 1) * S.shake * 9, rand(-1, 1) * S.shake * 9);
  drawSky();
  drawGround();
  drawTrack();

  const objs = S.objs;
  objs.sort((a, b) => b.z - a.z);
  // проталины (трещины) лежат прямо на снежном полотне — рисуем их под объектами и санками
  for (const o of objs) if (o.type === 'crack') drawCrack(o);
  let i = 0;
  for (; i < objs.length && objs[i].z > 0; i++) if (objs[i].type !== 'crack') drawObject(objs[i]);
  drawTrail();
  drawPlayerLayer();
  for (; i < objs.length; i++) if (objs[i].type !== 'crack') drawObject(objs[i]);

  drawParticles();
  drawFloats();
  drawSnow(0, 2);
  drawTouchGlow();
  ctx.restore();
}

function drawTouchGlow() {
  if (!touchTrail.length && !(activeTouch && S.elapsed <= 4.0)) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const t of touchTrail) {
    const k = 1 - t.life / t.max;
    const r = t.r * (0.7 + 0.6 * (1 - k));
    ctx.globalAlpha = t.a * k * k;
    ctx.drawImage(GLOW.gold, t.x - r, t.y - r, r * 2, r * 2);
  }
  if (activeTouch && S.elapsed <= 4.0) {
    const fade = clamp(1 - Math.max(0, S.elapsed - 2.5) / 1.5, 0, 1);
    const r = 34;
    ctx.globalAlpha = 0.55 * fade;
    ctx.drawImage(GLOW.cyan, activeTouch.x - r, activeTouch.y - r, r * 2, r * 2);
    ctx.globalAlpha = 0.45 * fade;
    ctx.strokeStyle = 'rgba(255,225,140,.85)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(activeTouch.x, activeTouch.y, 18, 0, TAU); ctx.stroke();
  }
  ctx.restore();
}

function drawSky() {
  ctx.drawImage(skyC, 0, 0, W, horizonY + 4);
  // мерцающие звёзды
  ctx.globalCompositeOperation = 'lighter';
  for (const s of twinkles) {
    const a = 0.25 + 0.75 * Math.pow((Math.sin(S.t * s.sp + s.ph) + 1) / 2, 3);
    ctx.globalAlpha = a;
    ctx.drawImage(GLOW.white, s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
  }
  ctx.globalAlpha = 1;
  // северное сияние
  drawAurora();
  // падающая звезда
  if (shooting) {
    const k = 1 - shooting.life / shooting.max;
    const gr = ctx.createLinearGradient(shooting.x, shooting.y, shooting.x - shooting.vx * 0.18, shooting.y - shooting.vy * 0.18);
    gr.addColorStop(0, `rgba(255,255,255,${0.9 * k})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = gr; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(shooting.x, shooting.y); ctx.lineTo(shooting.x - shooting.vx * 0.18, shooting.y - shooting.vy * 0.18); ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  // горы с параллаксом
  const extra = (mtnFar.width / DPR - W) / 2;
  const offFar = -extra - S.curve * W * 0.05 - cam.x * W * 0.02;
  const offNear = -extra - S.curve * W * 0.1 - cam.x * W * 0.05;
  ctx.drawImage(mtnFar, offFar, horizonY - mtnFar.height / DPR + 2, mtnFar.width / DPR, mtnFar.height / DPR);
  ctx.drawImage(mtnNear, offNear, horizonY - mtnNear.height / DPR + 2, mtnNear.width / DPR, mtnNear.height / DPR);
}

const AURORA = [
  { c: '61,255,176', y: 0.42, h: 0.34, sp: 0.25, ph: 0, a: 0.32 },
  { c: '80,200,255', y: 0.52, h: 0.26, sp: -0.18, ph: 2, a: 0.22 },
  { c: '170,120,255', y: 0.34, h: 0.22, sp: 0.14, ph: 4, a: 0.16 },
];
function drawAurora() {
  const amp = horizonY * 0.07;
  for (const b of AURORA) {
    const base = horizonY * b.y, bh = horizonY * b.h;
    const gr = ctx.createLinearGradient(0, base - amp, 0, base + bh + amp);
    gr.addColorStop(0, `rgba(${b.c},0)`);
    gr.addColorStop(0.25, `rgba(${b.c},${b.a})`);
    gr.addColorStop(0.55, `rgba(${b.c},${b.a * 0.45})`);
    gr.addColorStop(1, `rgba(${b.c},0)`);
    ctx.fillStyle = gr;
    ctx.beginPath();
    const step = Math.max(16, W / 28);
    const yTop = (x) => base + Math.sin(x * 0.006 + S.t * b.sp + b.ph) * amp + Math.sin(x * 0.015 - S.t * 0.4 + b.ph) * amp * 0.35;
    ctx.moveTo(-20, yTop(-20));
    for (let x = -20; x <= W + 20; x += step) ctx.lineTo(x, yTop(x));
    for (let x = W + 20; x >= -20; x -= step) ctx.lineTo(x, yTop(x) + bh * (0.7 + 0.3 * Math.sin(x * 0.01 + S.t * 0.6 + b.ph)));
    ctx.closePath();
    ctx.fill();
  }
}

function drawGround() {
  const g = ctx.createLinearGradient(0, horizonY, 0, H);
  g.addColorStop(0, '#5d7398'); g.addColorStop(0.1, '#8aa2c6'); g.addColorStop(0.45, '#c6d6ee'); g.addColorStop(1, '#eef5ff');
  ctx.fillStyle = g;
  ctx.fillRect(0, horizonY, W, H - horizonY);
  // туман у горизонта
  const m = ctx.createLinearGradient(0, horizonY - 28, 0, horizonY + 36);
  m.addColorStop(0, 'rgba(160,185,230,0)'); m.addColorStop(0.45, 'rgba(160,185,230,.35)'); m.addColorStop(1, 'rgba(160,185,230,0)');
  ctx.fillStyle = m;
  ctx.fillRect(0, horizonY - 28, W, 64);
}

const TRACK_N = 34;
const trackZ = Array.from({ length: TRACK_N + 1 }, (_, i) => CFG.NEAR_Z + (CFG.SPAWN_Z + 20 - CFG.NEAR_Z) * Math.pow(i / TRACK_N, 2.2));
function drawTrack() {
  const edge = (xw) => {
    const out = [];
    for (let i = 0; i <= TRACK_N; i++) { const p = proj(trackZ[i]); out.push([screenX(xw, p), groundY(p)]); }
    return out;
  };
  const L = edge(-1.08), Rr = edge(1.08), LO = edge(-1.24), RO = edge(1.24);
  // полотно
  const tg = ctx.createLinearGradient(0, horizonY, 0, H);
  tg.addColorStop(0, '#8ea6c9'); tg.addColorStop(0.2, '#c3d3eb'); tg.addColorStop(1, '#f6faff');
  ctx.fillStyle = tg;
  ctx.beginPath();
  L.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  for (let i = TRACK_N; i >= 0; i--) ctx.lineTo(Rr[i][0], Rr[i][1]);
  ctx.closePath(); ctx.fill();
  // снежные бортики
  const bank = (A, B) => {
    ctx.beginPath();
    A.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    for (let i = TRACK_N; i >= 0; i--) ctx.lineTo(B[i][0], B[i][1]);
    ctx.closePath(); ctx.fill();
  };
  const bg = ctx.createLinearGradient(0, horizonY, 0, H);
  bg.addColorStop(0, 'rgba(70,95,140,.5)'); bg.addColorStop(1, 'rgba(150,175,215,.55)');
  ctx.fillStyle = bg;
  bank(L, LO); bank(Rr, RO);
  // полосы движения — ощущение скорости
  const period = 8, off = S.scroll % period;
  ctx.fillStyle = 'rgba(90,120,175,.07)';
  for (let n = 0; n < 15; n++) {
    let z0 = n * period - off, z1 = z0 + period / 2;
    if (z1 < CFG.NEAR_Z) continue;
    z0 = Math.max(z0, CFG.NEAR_Z);
    const p0 = proj(z0), p1 = proj(z1);
    const y0 = groundY(p0), y1 = groundY(p1);
    ctx.beginPath();
    ctx.moveTo(screenX(-1.08, p0), y0); ctx.lineTo(screenX(1.08, p0), y0);
    ctx.lineTo(screenX(1.08, p1), y1); ctx.lineTo(screenX(-1.08, p1), y1);
    ctx.closePath(); ctx.fill();
  }
  // старые колеи
  ctx.strokeStyle = 'rgba(120,150,200,.28)'; ctx.lineWidth = 1.2;
  for (const xw of [-0.55, 0.55]) {
    ctx.beginPath();
    for (let i = 0; i <= TRACK_N; i++) { const p = proj(trackZ[i]); const x = screenX(xw, p), y = groundY(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke();
  }
}

function drawShadow(x, y, rx, a) {
  ctx.globalAlpha *= a;
  ctx.drawImage(SHADOW, x - rx, y - rx * 0.28, rx * 2, rx * 0.56);
  ctx.globalAlpha /= a;
}
function blit(sp, x, y, s, flip) {
  const dw = sp.c.width * s, dh = sp.c.height * s;
  if (flip) {
    ctx.save(); ctx.translate(x, y); ctx.scale(-1, 1);
    ctx.drawImage(sp.c, -sp.ax * s, -sp.ay * s, dw, dh);
    ctx.restore();
  } else ctx.drawImage(sp.c, x - sp.ax * s, y - sp.ay * s, dw, dh);
}

/* ---- Ледяная трещина / проталина на дороге (обязательно перепрыгнуть) ---- */
function drawCrack(o) {
  const zFar = o.z + o.dz, zNear = Math.max(o.z - o.dz, CFG.NEAR_Z + 0.05);
  if (zFar <= CFG.NEAR_Z + 0.05 || zNear > CFG.SPAWN_Z) return;
  const pF = proj(zFar), pN = proj(zNear);
  const yF = groundY(pF), yN = groundY(pN);
  if (yN - yF < 1) return;
  const fade = clamp((CFG.SPAWN_Z - o.z) / 14, 0, 1);
  const segs = 12, halfW = CFG.TRACK_EDGE * 0.98;
  const top = [], bot = [];
  for (let i = 0; i <= segs; i++) {
    const u = (i / segs) * 2 - 1; // -1..1
    const xw = o.x + u * halfW;
    const j1 = Math.sin(i * 2.7 + o.seed * 20) * 0.18 * (1 - u * u * 0.5);
    const j2 = Math.cos(i * 3.1 + o.seed * 13) * 0.18 * (1 - u * u * 0.5);
    const pf = proj(zFar + j1 * o.dz);
    const pn = proj(Math.max(zNear + j2 * o.dz, CFG.NEAR_Z + 0.05));
    top.push([screenX(xw, pf), groundY(pf)]);
    bot.push([screenX(xw, pn), groundY(pn)]);
  }
  ctx.save();
  ctx.globalAlpha = fade;
  // ледяная кромка снега вокруг проталины
  ctx.beginPath();
  top.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  for (let i = segs; i >= 0; i--) ctx.lineTo(bot[i][0], bot[i][1]);
  ctx.closePath();
  const wg = ctx.createLinearGradient(0, yF, 0, yN);
  wg.addColorStop(0, '#0a1c36');
  wg.addColorStop(0.45, '#133b63');
  wg.addColorStop(0.82, '#1d5685');
  wg.addColorStop(1, '#0c2342');
  ctx.fillStyle = wg;
  ctx.fill();
  // ледяной блеск и кромка
  ctx.strokeStyle = 'rgba(180,235,255,.85)';
  ctx.lineWidth = Math.max(1.2, 3.2 * pN);
  ctx.stroke();
  // полосы отражения луны / льда на воде
  ctx.strokeStyle = 'rgba(170,235,255,.35)';
  ctx.lineWidth = Math.max(1, 1.8 * pN);
  for (let k = 1; k < segs; k += 2) {
    const mx = (top[k][0] + bot[k][0]) / 2, my = (top[k][1] + bot[k][1]) / 2;
    const len = (yN - yF) * 0.35;
    ctx.beginPath(); ctx.moveTo(mx - len, my); ctx.lineTo(mx + len, my); ctx.stroke();
  }
  ctx.restore();
}

function drawObject(o) {
  const p = proj(o.z);
  const k = unitPx * p;
  if (k < 0.6) return;
  const gy = groundY(p), sx = screenX(o.x, p);
  const sc = o.scale || 1;
  if (sx < -k * 2.2 * sc || sx > W + k * 2.2 * sc || gy - k * 1.9 * sc > H) return;
  const s = (k / RES) * sc;
  const fade = clamp((CFG.SPAWN_Z - o.z) / 14, 0, 1);
  ctx.globalAlpha = fade;

  switch (o.type) {
    case 'tree':
    case 'deco': {
      drawShadow(sx, gy, k * 0.34 * sc, 1);
      const lit = o.type === 'tree' || o.lit;
      const sp = lit ? SPR.tree[Math.floor(S.t * 2.5 + o.seed * 3) % 3] : SPR.treePlain;
      blit(sp, sx, gy, s);
      break;
    }
    case 'lantern': {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * 0.55;
      const rx = k * 0.7;
      ctx.drawImage(GLOW.warm, sx - rx, gy - rx * 0.3, rx * 2, rx * 0.6);
      const fl = 0.85 + 0.15 * Math.sin(S.t * 9 + o.seed * 20);
      ctx.globalAlpha = fade * 0.65 * fl;
      const gr = k * 0.55;
      ctx.drawImage(GLOW.gold, sx - gr, gy - k * 0.85 - gr, gr * 2, gr * 2);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = fade;
      blit(SPR.lantern, sx, gy, s);
      break;
    }
    case 'glint': {
      const tw = Math.pow(Math.max(0, Math.sin(S.t * 2.2 + o.seed * 40)), 6);
      if (tw < 0.05) break;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * tw;
      const r = Math.max(1.5, k * 0.035);
      ctx.drawImage(GLOW.white, sx - r, gy - r, r * 2, r * 2);
      ctx.globalCompositeOperation = 'source-over';
      break;
    }
    case 'gift': {
      const bob = (Math.sin(S.t * 4 + o.seed * 10) * 0.025 + 0.03) * k;
      drawShadow(sx, gy, k * 0.18, 0.8);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * (0.35 + 0.15 * Math.sin(S.t * 5 + o.seed * 7));
      const gr = k * 0.32;
      ctx.drawImage(GLOW.gold, sx - gr, gy - bob - k * 0.13 - gr, gr * 2, gr * 2);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = fade;
      blit(SPR.gift[o.v || 0], sx, gy - bob, s);
      break;
    }
    case 'snowball': {
      const bob = (Math.sin(S.t * 3.5) * 0.03 + 0.1) * k;
      drawShadow(sx, gy, k * 0.15, 0.7);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * (0.5 + 0.2 * Math.sin(S.t * 6));
      const gr = k * 0.38;
      ctx.drawImage(GLOW.cyan, sx - gr, gy - bob - k * 0.15 - gr, gr * 2, gr * 2);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = fade;
      blit(SPR.snowball, sx, gy - bob, s);
      break;
    }
    case 'drift':
      drawShadow(sx, gy, k * 0.36, 0.6);
      blit(SPR.drift, sx, gy, s);
      break;
    case 'log':
      drawShadow(sx, gy, k * 0.48, 0.8);
      blit(SPR.log, sx, gy, s);
      break;
    case 'longLog':
      drawShadow(sx, gy, k * 1.15, 0.8);
      blit(SPR.longLog, sx, gy, s);
      break;
    case 'rock':
      drawShadow(sx, gy, k * 0.3 * sc, 0.65);
      blit(SPR.rock, sx, gy, s, o.flip);
      break;
    case 'bush':
      drawShadow(sx, gy, k * 0.25 * sc, 0.65);
      blit(SPR.bush, sx, gy, s);
      break;
    case 'house': {
      drawShadow(sx, gy, k * 0.48 * sc, 0.75);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * 0.4;
      const gr = k * 0.6 * sc;
      ctx.drawImage(GLOW.warm, sx - gr, gy - k * 0.25 * sc - gr * 0.7, gr * 2, gr * 1.4);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = fade;
      blit(SPR.house, sx, gy, s);
      break;
    }
    case 'mouse': {
      const running = o.z < 50;
      const fr = running ? Math.floor(S.t * 14 + o.seed * 2) % 2 : 0;
      const hop = running ? Math.abs(Math.sin(S.t * 14 + o.seed)) * 0.015 * k : 0;
      drawShadow(sx, gy, k * 0.17, 0.8);
      blit(SPR.mouse[fr], sx, gy - hop, s, o.vx < 0);
      break;
    }
  }
  ctx.globalAlpha = 1;
}

function drawTrail() {
  const tr = S.trail;
  if (tr.length < 2) return;
  for (const off of [-0.2, 0.2]) {
    for (let i = 0; i < tr.length - 1; i++) {
      const a = tr[i], b = tr[i + 1];
      if (a.air || b.air) continue;
      const pa = proj(a.z), pb = proj(b.z);
      ctx.strokeStyle = 'rgba(110,140,195,.45)';
      ctx.lineWidth = 3.2 * pa;
      ctx.beginPath(); ctx.moveTo(screenX(a.x + off, pa), groundY(pa)); ctx.lineTo(screenX(b.x + off, pb), groundY(pb)); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.75)';
      ctx.lineWidth = 1.2 * pa;
      ctx.stroke();
    }
  }
}

function drawPlayerLayer() {
  const px = screenX(P.x, 1);
  const k = unitPx;
  const jumpPx = P.h * k;
  // тень на снегу (уменьшается в прыжке)
  const shS = 1 / (1 + P.h * 1.6);
  ctx.globalAlpha = 0.9 * shS;
  const rx = k * 0.3 * shS;
  ctx.drawImage(SHADOW, px - rx, playerY - rx * 0.32, rx * 2, rx * 0.64);
  ctx.globalAlpha = 1;
  // тёплый отблеск под санками
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.18;
  ctx.drawImage(GLOW.gold, px - k * 0.35, playerY - jumpPx - k * 0.45, k * 0.7, k * 0.7);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;

  const s = k / RES;
  const vib = P.h > 0 ? 0 : Math.sin(S.t * 38) * 0.6;
  // при прыжке санки слегка увеличиваются в масштабе (ближе к камере)
  const jumpScale = 1 + P.h * 0.22;
  const invBlink = P.invuln > 0 && Math.sin(S.t * 36) > 0 ? 0.45 : 1;
  ctx.save();
  ctx.globalAlpha = invBlink;
  ctx.translate(px, playerY - jumpPx + vib);
  ctx.rotate(P.tilt + P.spin);
  const sq = P.squash;
  ctx.scale((1 + sq * 0.5) * jumpScale, (1 - sq) * jumpScale);
  const sp = SPR.player;
  ctx.drawImage(sp.c, -sp.ax * s, -sp.ay * s, sp.c.width * s, sp.c.height * s);
  // налипший снег (белый налёт + комья на санках)
  if (P.snowVis > 0.02) {
    ctx.globalAlpha = P.snowVis * 0.34;
    ctx.fillStyle = '#ffffff';
    ellipse(ctx, 0, -k * 0.26, k * 0.24, k * 0.26); ctx.fill();
    ctx.globalAlpha = P.snowVis;
    ctx.fillStyle = '#f7fbff';
    const blobs = [[-0.17, 0.1, 0.055], [0.15, 0.14, 0.05], [-0.05, 0.08, 0.045], [0.06, 0.24, 0.045], [-0.1, 0.3, 0.04], [0.17, 0.05, 0.045], [0, 0.4, 0.04]];
    for (const [bx, by, br] of blobs) { ctx.beginPath(); ctx.arc(bx * k, -by * k, br * k, 0, TAU); ctx.fill(); }
    ctx.fillStyle = 'rgba(160,190,230,.6)';
    for (const [bx, by, br] of blobs) { ctx.beginPath(); ctx.arc(bx * k + br * k * 0.3, -by * k + br * k * 0.35, br * k * 0.45, 0, TAU); ctx.fill(); }
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // полупрозрачный морозный купол (щит на 1 удар)
  if (P.shieldVis > 0.02) {
    const a = P.shieldVis;
    const cy = playerY - jumpPx - k * 0.32 * jumpScale;
    const rxD = k * 0.41 * jumpScale, ryD = k * 0.45 * jumpScale;
    ctx.save();
    // купол-заливка
    const dome = ctx.createRadialGradient(px - rxD * 0.25, cy - ryD * 0.3, rxD * 0.1, px, cy, ryD);
    dome.addColorStop(0, `rgba(230,250,255,${0.12 * a})`);
    dome.addColorStop(0.65, `rgba(120,215,255,${0.16 * a})`);
    dome.addColorStop(1, `rgba(190,242,255,${0.48 * a})`);
    ctx.fillStyle = dome;
    ellipse(ctx, px, cy, rxD, ryD); ctx.fill();
    // сияющий ободок + вращающиеся снежинки-блики
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a * (0.38 + 0.08 * Math.sin(S.t * 5));
    const r = k * 0.64 * jumpScale;
    ctx.drawImage(GLOW.cyan, px - r, cy - r, r * 2, r * 2);
    ctx.globalAlpha = a * 0.88;
    ctx.strokeStyle = 'rgba(205,245,255,.92)'; ctx.lineWidth = 2.2;
    ellipse(ctx, px, cy, rxD, ryD); ctx.stroke();
    for (let i = 0; i < 6; i++) {
      const ang = S.t * 2.0 + (i / 6) * TAU;
      const sx = px + Math.cos(ang) * rxD, sy = cy + Math.sin(ang) * ryD;
      const rr = k * 0.065;
      ctx.drawImage(GLOW.white, sx - rr, sy - rr, rr * 2, rr * 2);
    }
    ctx.restore();
  }
}

function drawParticles() {
  for (let pass = 0; pass < 2; pass++) {
    const add = pass === 1;
    if (add) ctx.globalCompositeOperation = 'lighter';
    for (const p of parts) {
      if (p.add !== add) continue;
      const t = p.life / p.max;
      ctx.globalAlpha = (1 - t) * (add ? 1 : 0.95);
      const sz = p.size + p.grow * t;
      ctx.drawImage(p.spr, p.x - sz / 2, p.y - sz / 2, sz, sz);
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

function drawFloats() {
  if (!floats.length) return;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const f of floats) {
    const t = f.life / f.max;
    ctx.globalAlpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
    const scale = t < 0.15 ? 0.6 + (t / 0.15) * 0.5 : 1.1 - Math.min(0.1, (t - 0.15));
    ctx.font = `900 ${Math.round(22 * scale)}px Nunito, system-ui, sans-serif`;
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(11,19,43,.7)';
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
}

/* ============================== UI / HUD =========================== */
const ui = {
  menu: $('menu'), pause: $('pause'), over: $('over'), leaders: $('leaders'), hud: $('hud'),
  gifts: $('hudGifts'), dist: $('hudDist'), score: $('hudScore'),
  shield: $('shieldBar'), snow: $('snowWarn'), onboard: $('onboard'),
  menuBest: $('menuBest'), sound: $('btnSound'), toast: $('toast'),
  leaderRows: $('leaderRows'), leaderNote: $('leaderNote'),
};
const leaderboardState = { group: { name: null, entries: [] }, global: [] };
let leaderboardScope = 'group', leaderboardReturn = 'menu', latestRunId = '';
function renderLeaderboard() {
  const entries = leaderboardScope === 'group' ? leaderboardState.group.entries : leaderboardState.global;
  const boardName = leaderboardScope === 'group' ? leaderboardState.group.name : tr("Все игроки");
  ui.leaderRows.replaceChildren();
  ui.leaderNote.textContent = leaderboardScope === 'group'
    ? (boardName ? tr("Группа «{0}» · лучшие рекорды участников", [boardName]) : tr("Группа пока не выбрана"))
    : tr("Глобальный рейтинг · лучший рекорд каждого игрока");
  if (!entries.length) {
    const li = document.createElement('li');
    li.className = 'leader-empty'; li.textContent = leaderboardScope === 'group' && !boardName ? tr("Войди в группу, чтобы увидеть её рейтинг") : tr("Здесь пока нет рекордов. Сыграй первым!");
    ui.leaderRows.append(li); return;
  }
  for (const entry of entries) {
    const li = document.createElement('li');
    if (entry.is_me) li.classList.add('me');
    const rank = document.createElement('span'); rank.className = 'leader-rank'; rank.textContent = `${entry.rank}.`;
    const name = document.createElement('span'); name.className = 'leader-name'; name.textContent = entry.is_me ? tr("{0} · ты", [entry.name]) : entry.name;
    const score = document.createElement('span'); score.className = 'leader-score'; score.textContent = entry.score.toLocaleString(localeTag());
    li.append(rank, name, score); ui.leaderRows.append(li);
  }
}
function postReady() {
  if (window.parent !== window) window.parent.postMessage({ type: 'gnome-game-ready', runId: latestRunId || 'menu' }, location.origin);
}
function openLeaderboards() {
  leaderboardReturn = S.mode === 'over' ? 'over' : 'menu';
  hide(ui.menu); hide(ui.over); show(ui.leaders); renderLeaderboard(); postReady();
}
function closeLeaderboards() {
  hide(ui.leaders);
  if (leaderboardReturn === 'over') show(ui.over); else show(ui.menu);
}
function sendRunScore() {
  if (window.parent === window) return;
  latestRunId = `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  window.parent.postMessage({ type: 'gnome-game-score', runId: latestRunId, score: S.score, gifts: S.gifts, distance: Math.floor(S.dist) }, location.origin);
}
const SND_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
const SND_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
const hudCache = {};
function setText(el, key, v) { if (hudCache[key] !== v) { hudCache[key] = v; el.textContent = v; } }
function setClass(el, key, cls, on) { if (hudCache[key] !== on) { hudCache[key] = on; el.classList.toggle(cls, on); } }
function popHud(id) { const el = $(id).parentElement; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
const calcScore = () => S.gifts * 10 + Math.floor(S.dist / 10) + (S.bonus || 0);

function updateHUD() {
  if (S.mode !== 'playing' && S.mode !== 'crashing') return;
  S.score = calcScore();
  setText(ui.gifts, 'g', String(S.gifts));
  setText(ui.dist, 'd', String(Math.floor(S.dist)));
  setText(ui.score, 's', String(S.score));
  setClass(ui.shield, 'sh', 'on', P.shield > 0);
  setClass(ui.snow, 'sn', 'on', P.snow > 0);
  setClass(ui.onboard, 'ob', 'on', S.mode === 'playing' && S.onboardT > 0);
  const fOn = P.shield > 0;
  if (hudCache.frost !== fOn) { hudCache.frost = fOn; frostCanvas.style.opacity = fOn ? '0.85' : '0'; }
}
function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }
let toastTimer = 0;
function toast(msg) {
  ui.toast.textContent = msg; ui.toast.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => ui.toast.classList.remove('on'), 2600);
}
function refreshSoundBtn() { ui.sound.innerHTML = Sound.enabled ? SND_ON : SND_OFF; }

function resetHudCache() { for (const k in hudCache) delete hudCache[k]; frostCanvas.style.opacity = '0'; frostCanvas.classList.remove('blink'); ui.onboard.classList.remove('on'); }

/* ============================== Flow =============================== */
function blurFocus() { const a = document.activeElement; if (a && a.blur && a !== document.body) a.blur(); }
function startGame() {
  blurFocus();
  Sound.unlock(); Sound.click(); Sound.startMusic(); Sound.duck(false);
  S.objs = S.objs.filter((o) => o.type === 'deco' || o.type === 'lantern' || o.type === 'glint' || o.type === 'rock' || o.type === 'bush' || o.type === 'house');
  Object.assign(S, { mode: 'playing', dist: 0, gifts: 0, score: 0, bonus: 0, elapsed: 0, nextRow: 8, lastSnowball: 0, crashT: 0, newBest: false, baseSpeed: CFG.BASE_SPEED, onboardT: S.onboardDone ? 0 : 3.0 });
  Object.assign(P, { x: 0, vx: 0, h: 0, vh: 0, tilt: 0, snow: 0, snowVis: 0, shield: 0, shieldVis: 0, invuln: 0, jumpBuf: 0, spin: 0, spinV: 0, squash: 0 });
  parts.length = 0; floats.length = 0; S.trail.length = 0; touchTrail.length = 0;
  clearTouch();
  resetHudCache();
  hide(ui.menu); hide(ui.over); hide(ui.pause); hide(ui.leaders); show(ui.hud);
  document.body.classList.add('playing');
  ui.sendBtn.disabled = false;
}
function togglePause() {
  blurFocus();
  if (S.mode === 'playing') pauseGame();
  else if (S.mode === 'paused') resumeGame();
}
function pauseGame() {
  if (S.mode !== 'playing') return;
  S.mode = 'paused'; Sound.duck(true);
  clearTouch(); keys.left = keys.right = false;
  show(ui.pause); document.body.classList.remove('playing');
}
function resumeGame() {
  if (S.mode !== 'paused') return;
  Sound.click(); Sound.duck(false);
  blurFocus();
  S.mode = 'playing'; hide(ui.pause); document.body.classList.add('playing');
}
function toMenu() {
  Sound.click(); Sound.duck(false);
  S.mode = 'menu';
  S.objs = S.objs.filter((o) => o.type === 'deco' || o.type === 'lantern' || o.type === 'glint' || o.type === 'rock' || o.type === 'bush' || o.type === 'house');
  Object.assign(P, { spin: 0, spinV: 0, h: 0, vh: 0, snow: 0, shield: 0, invuln: 0 });
  resetHudCache();
  hide(ui.pause); hide(ui.over); hide(ui.leaders); hide(ui.hud); show(ui.menu);
  ui.menuBest.textContent = S.best;
  document.body.classList.remove('playing');
}
function gameOver() {
  S.mode = 'over';
  S.score = calcScore();
  if (S.score > S.best) { S.best = S.score; S.newBest = true; Store.set('nutcracker_best', S.best); cloudSaveBest(); }
  $('overScore').textContent = S.score;
  $('overGifts').textContent = S.gifts;
  $('overDist').textContent = Math.floor(S.dist) + tr(" м");
  $('overBest').textContent = S.best;
  $('overCause').textContent = S.crashCause;
  $('newRecord').classList.toggle('on', S.newBest);
  if (S.newBest) haptic('success');
  hide(ui.hud); show(ui.over);
  resetHudCache();
  Sound.duck(true);
  sendRunScore();
}

/* ---- лучший результат в Telegram CloudStorage (если доступно) ---- */
function cloudLoadBest() {
  try {
    if (!tg || !tg.CloudStorage || !tgAtLeast('6.9')) return;
    tg.CloudStorage.getItem('nutcracker_best', (err, v) => {
      const n = parseInt(v, 10);
      if (!err && n > S.best) { S.best = n; Store.set('nutcracker_best', n); ui.menuBest.textContent = n; }
    });
  } catch (e) {}
}
function cloudSaveBest() {
  try { if (tg && tg.CloudStorage && tgAtLeast('6.9')) tg.CloudStorage.setItem('nutcracker_best', String(S.best)); } catch (e) {}
}

/* ---- поделиться рекордом (Telegram.WebApp.sendData / /api/score) ---- */
async function sendScore() {
  const payload = { score: S.score, best: S.best, gifts: S.gifts, distance: Math.floor(S.dist) };
  Sound.click();
  if (!tg || !tg.initData) {
    toast(tr("Рекорд: {0} — откройте игру в Telegram, чтобы поделиться", [S.best]));
    return;
  }
  ui.sendBtn.disabled = true;
  try {
    const res = await fetch('/api/score', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, initData: tg.initData }),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    toast(tr("Рекорд отправлен в Telegram!"));
    haptic('success');
  } catch (err) {
    try {
      tg.sendData(JSON.stringify(payload));
      toast(tr("Рекорд отправлен!"));
      haptic('success');
    } catch (e2) {
      toast(tr("Не удалось отправить счёт. Попробуйте позже"));
      ui.sendBtn.disabled = false;
      haptic('error');
    }
  }
}

/* ---- кнопки ---- */
ui.sendBtn = $('btnSend');
$('btnStart').addEventListener('click', startGame);
$('btnLeadersMenu').addEventListener('click', openLeaderboards);
$('btnLeadersOver').addEventListener('click', openLeaderboards);
$('btnLeaderClose').addEventListener('click', closeLeaderboards);
$('leaderGroupTab').addEventListener('click', () => { leaderboardScope = 'group'; $('leaderGroupTab').classList.add('on'); $('leaderGlobalTab').classList.remove('on'); renderLeaderboard(); });
$('leaderGlobalTab').addEventListener('click', () => { leaderboardScope = 'global'; $('leaderGlobalTab').classList.add('on'); $('leaderGroupTab').classList.remove('on'); renderLeaderboard(); });
window.addEventListener('message', event => {
  if (event.source !== window.parent || event.origin !== location.origin || !event.data || typeof event.data !== 'object') return;
  if (event.data.type === 'gnome-game-leaderboards') {
    leaderboardState.group = event.data.group || { name: null, entries: [] };
    leaderboardState.global = Array.isArray(event.data.global) ? event.data.global : [];
    renderLeaderboard();
  } else if (event.data.type === 'gnome-game-error') {
    $('leaderNote').textContent = event.data.message || tr("Не удалось сохранить рекорд. Проверь подключение и попробуй снова.");
  }
});
$('btnRestart').addEventListener('click', startGame);
$('btnResume').addEventListener('click', resumeGame);
$('btnToMenu1').addEventListener('click', toMenu);
$('btnToMenu2').addEventListener('click', toMenu);
$('btnPause').addEventListener('click', togglePause);
ui.sendBtn.addEventListener('click', sendScore);
ui.sound.addEventListener('click', () => {
  Sound.unlock();
  Sound.setEnabled(!Sound.enabled);
  if (Sound.enabled) { Sound.startMusic(); Sound.click(); }
  refreshSoundBtn();
});
const jumpBtn = $('btnJump');
jumpBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); Sound.unlock(); requestJump(); });
document.addEventListener('pointerdown', () => { Sound.unlock(); if (S.mode === 'menu' && Sound.enabled) Sound.startMusic(); }, { once: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
window.addEventListener('blur', () => pauseGame());
window.addEventListener('resize', resize);
document.addEventListener('contextmenu', (e) => e.preventDefault());

/* ============================== Loop =============================== */
let last = performance.now();
let perfAcc = 0, perfFrames = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = (now - last) / 1000;
  last = now;
  const dt = Math.min(rawDt, 1 / 30);
  update(dt);
  render();
  // адаптивное качество: если телефон не тянет — снижаем плотность пикселей
  if (S.mode === 'playing' && rawDt < 0.25) {
    perfAcc += rawDt; perfFrames++;
    if (perfFrames >= 150) {
      const avg = perfAcc / perfFrames;
      if (avg > 0.021 && maxDPR > 1) { maxDPR = Math.max(1, maxDPR - 0.5); resize(); }
      perfAcc = 0; perfFrames = 0;
    }
  }
}

/* ============================== Boot =============================== */
tgInit();
resize();
prefillDecor();
ui.menuBest.textContent = S.best;
refreshSoundBtn();
cloudLoadBest();
requestAnimationFrame((t) => { last = t; frame(t); });
postReady();

})();
