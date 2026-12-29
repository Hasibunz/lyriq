// Each band: the frequency it controls. The first/last are "shelves"
// (everything below / above that point), the rest are "peaking" bells.
const EQ_BANDS = [
  { freq: 31, type: 'lowshelf' },
  { freq: 62 }, { freq: 125 }, { freq: 250 }, { freq: 500 },
  { freq: 1000 }, { freq: 2000 }, { freq: 4000 }, { freq: 8000 },
  { freq: 16000, type: 'highshelf' },
];

// Gain in dB for each band, left to right
const EQ_PRESETS = {
  'Flat':         [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Bass Boost':   [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'Treble Boost': [0, 0, 0, 0, 0, 0, 2, 4, 5, 6],
  'Vocal':        [-2, -2, -1, 1, 3, 3, 2, 1, 0, -1],
  'Rock':         [5, 4, 2, -1, -2, -1, 2, 4, 5, 5],
};

const EQ_KEY = 'hasiplayer-eq';

let audioCtx = null; // created on first play
let filters = [];    // the 10 filter nodes
let gains = loadGains();

// ---------- saving / loading ----------
function loadGains() {
  try {
    const saved = JSON.parse(localStorage.getItem(EQ_KEY));
    if (Array.isArray(saved) && saved.length === EQ_BANDS.length) return saved;
  } catch {}
  return EQ_PRESETS['Flat'].slice();
}

function saveGains() {
  try {
    localStorage.setItem(EQ_KEY, JSON.stringify(gains));
  } catch (err) {
    console.error('Could not save EQ:', err);
  }
}

// ---------- the audio chain ----------
// Called every time a song starts. Builds the chain once, then does nothing.
function ensureAudio() {
  if (!audioCtx) {
    const audioEl = document.getElementById('player');
    audioCtx = new AudioContext();

    // Takes over the <audio> element's sound so we can process it
    const source = audioCtx.createMediaElementSource(audioEl);

    filters = EQ_BANDS.map((band, i) => {
      const f = audioCtx.createBiquadFilter();
      f.type = band.type || 'peaking';
      f.frequency.value = band.freq;
      f.Q.value = 1.0;          // how narrow each bell is
      f.gain.value = gains[i];  // restore saved setting
      return f;
    });

    // Connect them in a row: source -> f0 -> f1 -> ... -> speakers
    let node = source;
    filters.forEach((f) => {
      node.connect(f);
      node = f;
    });
    node.connect(audioCtx.destination);
  }

  // Browsers start audio contexts "suspended" until a user action
  if (audioCtx.state === 'suspended') audioCtx.resume();
}

// ---------- the EQ panel UI ----------
const bandsEl = document.getElementById('eq-bands');
const presetSelect = document.getElementById('eq-preset');

function freqLabel(freq) {
  return freq >= 1000 ? freq / 1000 + 'k' : String(freq);
}

function valueLabel(v) {
  return (v > 0 ? '+' : '') + Math.round(v);
}

// ----- the wave -----
// The 10 bands are dots on a smooth curve. Drag a dot up or down to change that band (-12 to +12 dB).
// Double-click a dot to put it back to 0.
const SVGNS = 'http://www.w3.org/2000/svg';
const EQ_MAX = 12;                       // dB at the top / bottom
const W_H = 156;                         // height of the drawing
const W_TOP = 18, W_MID = 70, W_BOT = 122, W_LABEL = 147;   // y of +12, 0, -12 and the frequency labels
const W_PAD = 34;                        // empty space left and right of the first / last dot

const waveSvg = document.createElementNS(SVGNS, 'svg');
waveSvg.setAttribute('class', 'eq-svg');
waveSvg.setAttribute('height', W_H);
bandsEl.appendChild(waveSvg);

let shown = gains.slice();   // what is drawn right now (moves smoothly towards "gains" when a preset is picked)
let activeBand = -1;         // the dot you are dragging
let animId = 0;

function svgEl(name, attrs, parent) {
  const e = document.createElementNS(SVGNS, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  (parent || waveSvg).appendChild(e);
  return e;
}

const waveW = () => Math.max(300, bandsEl.clientWidth || 600);
const xOf = (i, w) => W_PAD + (i * (w - 2 * W_PAD)) / (EQ_BANDS.length - 1);
const yOf = (g) => W_MID - (g / EQ_MAX) * (W_MID - W_TOP);

// smooth line through all the points (Catmull-Rom turned into bezier curves)
function curvePath(pts) {
  const clampY = (y) => Math.min(W_BOT, Math.max(W_TOP, y));
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = clampY(p2.y - (p3.y - p1.y) / 6);
    d += ` C${c1x},${c1y} ${c2x},${c2y} ${p2.x},${p2.y}`;
  }
  return d;
}

function drawWave() {
  const w = waveW();
  waveSvg.setAttribute('width', w);
  waveSvg.setAttribute('viewBox', `0 0 ${w} ${W_H}`);
  waveSvg.innerHTML = '';

  const defs = svgEl('defs', {});
  const grad = svgEl('linearGradient', { id: 'eq-grad', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  svgEl('stop', { class: 'eq-stop top', offset: '0%' }, grad);
  svgEl('stop', { class: 'eq-stop bottom', offset: '100%' }, grad);

  // guide lines + dB labels on the left
  [12, 6, 0, -6, -12].forEach((db) => {
    svgEl('line', { class: db === 0 ? 'eq-zero' : 'eq-grid', x1: W_PAD - 10, x2: w - W_PAD + 10, y1: yOf(db), y2: yOf(db) });
  });
  [12, 0, -12].forEach((db) => {
    const t = svgEl('text', { class: 'eq-axis', x: 2, y: yOf(db) + 3.5 });
    t.textContent = valueLabel(db);
  });

  const pts = shown.map((g, i) => ({ x: xOf(i, w), y: yOf(g) }));
  const line = curvePath(pts);

  // soft glow under the wave, from the line down/up to the 0 line
  svgEl('path', { class: 'eq-fill', d: `${line} L${pts[pts.length - 1].x},${W_MID} L${pts[0].x},${W_MID} Z` });
  svgEl('path', { class: 'eq-line', d: line });

  // the dots, their numbers and the frequency labels
  EQ_BANDS.forEach((band, i) => {
    const p = pts[i];
    const on = i === activeBand;
    svgEl('circle', { class: 'eq-dot' + (on ? ' active' : ''), cx: p.x, cy: p.y, r: on ? 9 : 7 });
    const v = svgEl('text', { class: 'eq-val' + (on ? ' active' : ''), x: p.x, y: p.y < W_TOP + 14 ? p.y + 24 : p.y - 14 });
    v.textContent = valueLabel(gains[i]);
    const f = svgEl('text', { class: 'eq-freq', x: p.x, y: W_LABEL });
    f.textContent = freqLabel(band.freq);
  });

  // invisible layer on top that catches the mouse
  svgEl('rect', { class: 'eq-hit', x: 0, y: 0, width: w, height: W_H });
}

// which dot is closest (left to right) to this mouse position
function nearestBand(clientX) {
  const rect = waveSvg.getBoundingClientRect();
  const w = waveW();
  const x = clientX - rect.left;
  let best = 0;
  let bestD = Infinity;
  EQ_BANDS.forEach((_, i) => {
    const d = Math.abs(xOf(i, w) - x);
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

function setBand(i, value) {
  const v = Math.max(-EQ_MAX, Math.min(EQ_MAX, Math.round(value)));
  if (gains[i] === v && shown[i] === v) return;
  gains[i] = v;
  shown[i] = v;
  if (filters[i]) filters[i].gain.value = v;
  presetSelect.value = 'Custom'; // you changed it by hand
  saveGains();
  drawWave();
}

waveSvg.addEventListener('pointerdown', (e) => {
  animId++;                    // stop any preset animation
  shown = gains.slice();
  activeBand = nearestBand(e.clientX);
  waveSvg.setPointerCapture(e.pointerId);
  const rect = waveSvg.getBoundingClientRect();
  setBand(activeBand, ((W_MID - (e.clientY - rect.top)) / (W_MID - W_TOP)) * EQ_MAX);
  drawWave();
});
waveSvg.addEventListener('pointermove', (e) => {
  if (activeBand < 0) return;
  const rect = waveSvg.getBoundingClientRect();
  setBand(activeBand, ((W_MID - (e.clientY - rect.top)) / (W_MID - W_TOP)) * EQ_MAX);
});
const endDrag = () => {
  if (activeBand < 0) return;
  activeBand = -1;
  drawWave();
};
waveSvg.addEventListener('pointerup', endDrag);
waveSvg.addEventListener('pointercancel', endDrag);
waveSvg.addEventListener('dblclick', (e) => setBand(nearestBand(e.clientX), 0));

// redraw when the window changes size
if (window.ResizeObserver) new ResizeObserver(() => drawWave()).observe(bandsEl);

// slides the wave to new values (used when you pick a preset)
function animateTo(target) {
  const from = shown.slice();
  const t0 = performance.now();
  const id = ++animId;
  const tick = (now) => {
    if (id !== animId) return;
    const k = Math.min(1, (now - t0) / 280);
    const ease = 1 - Math.pow(1 - k, 3);
    shown = from.map((f, i) => f + (target[i] - f) * ease);
    drawWave();
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

drawWave();

// Fill the preset dropdown
['Custom', ...Object.keys(EQ_PRESETS)].forEach((name) => {
  const opt = document.createElement('option');
  opt.value = name;
  opt.textContent = name;
  presetSelect.appendChild(opt);
});

// Moves the wave and every filter to a given list of gains
function applyGains(list) {
  gains = list.slice();
  gains.forEach((g, i) => {
    if (filters[i]) filters[i].gain.value = g;
  });
  saveGains();
  animateTo(gains);
}

presetSelect.addEventListener('change', () => {
  if (EQ_PRESETS[presetSelect.value]) applyGains(EQ_PRESETS[presetSelect.value]);
});

document.getElementById('eq-reset').addEventListener('click', () => {
  applyGains(EQ_PRESETS['Flat']);
  presetSelect.value = 'Flat';
});

document.getElementById('eq-toggle').addEventListener('click', () => {
  const open = document.getElementById('eq').classList.toggle('open');
  document.getElementById('eq-toggle').classList.toggle('on', open); // lit up while the panel is open
});

// On startup, show which preset matches the saved gains (or "Custom")
const matching = Object.keys(EQ_PRESETS).find(
  (name) => EQ_PRESETS[name].every((g, i) => g === gains[i])
);
presetSelect.value = matching || 'Custom';