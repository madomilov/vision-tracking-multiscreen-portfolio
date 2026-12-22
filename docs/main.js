import * as THREE from 'three';
import { createWorld } from './world.js';
import { createSync } from './sync.js';
import { startTracking } from './tracker.js';
import { Gaze, ballAt, calibrationLength, calibrationPoints } from './gaze.js';
import { Smooth } from './smooth.js';
import { projects } from './projects.js';

const $ = (id) => document.getElementById(id);
const still = matchMedia('(prefers-reduced-motion: reduce)');
const sw = screen.width, sh = screen.height;
const phone = matchMedia('(pointer: coarse)').matches && Math.min(sw, sh) < 700;
document.documentElement.classList.toggle('phone', phone);
// A window opened from the room starts bare, so it reads as a window and not as another page.
const child = (() => { try { return !!opener && opener !== window && opener.location.origin === location.origin; } catch { return false; } })();

// ---- Settings, shared by every window through localStorage
const defaults = { inches: phone ? 6.3 : 15.5, gain: 1, place: 'auto' };
const readSettings = () => { try { return { ...defaults, ...JSON.parse(localStorage.room) }; } catch { return { ...defaults }; } };
let settings = readSettings();
const pxPerCm = () => Math.hypot(sw, sh) / (settings.inches * 2.54);

// ---- Scene
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, alpha: true }); } catch (e) {
  document.querySelector('#fallback.js').hidden = false;
  throw e;
}
renderer.setClearAlpha(0);
const camera = new THREE.PerspectiveCamera();
camera.matrixAutoUpdate = false;
const world = createWorld(sw, sh, sh > sw * 1.2 ? sh * 2.2 : sw * 1.75);
const sync = createSync();
let view;

// ---- What every window agrees on
const state = {
  focus: null,        // project being noticed
  dwell: false,       // true while a look is about to open it
  open: null,         // { id, win, by: 'gaze' | 'hand' }
  awake: null,        // window being looked at; null means all of them
  night: false, sends: [], calibration: null, gaze: null, // gaze: accuracy in cm once calibrated
};
function set(patch) {
  const changed = Object.keys(patch).filter((k) => JSON.stringify(state[k]) !== JSON.stringify(patch[k]));
  if (!changed.length) return;
  Object.assign(state, patch);
  sync.send('state', { patch: Object.fromEntries(changed.map((k) => [k, patch[k]])) });
}
sync.on('state', (m) => Object.assign(state, m.patch));
sync.on('join', (win) => { // bring a new window up to date
  if (win.rank < sync.me.rank) return;
  sync.send('state', { patch: state });
  if (pointer) sync.send('pointer', { pointer });
});

// ---- Where the viewer's eye is, in pixels from the middle of the monitor (y up, z towards you)
const NEUTRAL_CM = phone ? 35 : 60;
const eye = new THREE.Vector3(0, 0, NEUTRAL_CM * pxPerCm());
const target = eye.clone();
let head = null, headAt = -Infinity;   // cm, relative to the recentred pose; from this window or another
let pointer = null, pointerAt = -Infinity, tilt = null;

sync.on('head', (m) => { head = m.head; headAt = performance.now(); });
sync.on('pointer', (m) => { pointer = m.pointer; pointerAt = performance.now(); });
sync.on('recentre', () => { neutral = null; settle = []; });

function aimEye(dt) {
  const px = pxPerCm(), tracked = head && performance.now() - headAt < 1500, z = NEUTRAL_CM * px;
  if (tracked) target.set(head.x * px * settings.gain, -head.y * px * settings.gain, head.z * px);
  else if (tilt) target.set(tilt.x * z * settings.gain, tilt.y * z * settings.gain, z);
  else target.set((pointer?.x ?? 0) * 0.6 * settings.gain, (pointer?.y ?? 0) * 0.6 * settings.gain, z);
  eye.lerp(target, 1 - Math.exp(-dt / (tracked ? 0.035 : 0.14)));
  return tracked;
}

// The whole trick: the camera sits at the viewer's eye, and its frustum passes exactly through this
// window's four corners on the glass. Each window is then a hole onto the same room.
function aimCamera(r) {
  const l = r.x - sw / 2, t = sh / 2 - r.y, near = 40;
  const k = near / eye.z;
  camera.matrix.makeTranslation(eye.x, eye.y, eye.z);
  camera.matrixWorldNeedsUpdate = true;
  camera.projectionMatrix.makePerspective((l - eye.x) * k, (l + r.w - eye.x) * k, (t - eye.y) * k, (t - r.h - eye.y) * k, near, Math.max(sw, sh) * 14);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  world.setEdge(l, l + r.w, t, t - r.h);
}

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight, false);
}
addEventListener('resize', resize);
resize();
if (phone) screen.orientation?.addEventListener('change', () => location.reload());

// ---- Attention: which window, and which project in it, a point on the monitor is aimed at.
// Points and rectangles here are monitor pixels, y down.
const inside = (p, r, m = 0) => r && p.x >= r.x - m && p.x <= r.x + r.w + m && p.y >= r.y - m && p.y <= r.y + r.h + m;
const onScreen = () => world.onGlass(eye).map((o) => ({ ...o, x: o.x + sw / 2, y: sh / 2 - o.y }));
function windowAt(p, margin) { // small windows usually sit on top of big ones
  return view.rects.filter((r) => inside(p, r, margin)).sort((a, b) => inside(p, b) - inside(p, a) || a.w * a.h - b.w * b.h)[0];
}
function projectAt(p, rect, reach) {
  let best = null, bestScore = 1;
  for (const o of onScreen()) {
    if (!inside(o, rect, o.r * 0.4)) continue;
    const score = Math.hypot(o.x - p.x, o.y - p.y) / (reach(o.r) * (o.id === state.focus ? 1.35 : 1));
    if (score < bestScore) { best = o.id; bestScore = score; }
  }
  return best;
}

const DWELL = 1100;
const glance = { win: null, winAt: 0, project: null, projectAt: 0, away: 0, spent: null };
function lookAt(p) { // called in the camera's window, for every gaze reading
  if (performance.now() - pointerAt < 1000) { set({ dwell: false }); return; } // a moving mouse wins
  const now = performance.now(), px = pxPerCm(), rect = windowAt(p, 2.5 * px);

  if (rect?.id !== glance.win) { glance.win = rect?.id ?? null; glance.winAt = now; }
  const settled = now - glance.winAt > 220;
  if (rect && settled) set({ awake: rect.id });

  const reading = state.open && view.all.find((w) => w.id === state.open.win);
  if (state.open?.by === 'gaze') {
    if (rect?.id === state.open.win) glance.away = now;
    else if (now - glance.away > 1800) set({ open: null });
  }
  // Rough aim can still tell windows apart, but not objects.
  const precise = state.gaze < 4.5;
  let found = precise && rect && settled ? projectAt(p, rect, (r) => Math.max(r * 1.3, (state.gaze + 1.5) * px)) : null;
  if (reading && inside(p, reading.card, 1.5 * px)) found = state.open.id;   // reading its card counts as looking at it
  if (found !== glance.project) { glance.project = found; glance.projectAt = now; }
  if (found !== glance.spent) glance.spent = null;
  const held = now - glance.projectAt;
  if (held > 180) {
    const waiting = !!found && state.open?.id !== found && glance.spent !== found;
    set({ focus: found, dwell: waiting });
    if (waiting && held > 180 + DWELL) {
      glance.away = now; glance.spent = found;
      set({ open: { id: found, win: rect.id, by: 'gaze' }, dwell: false });
    }
  }
}

// ---- Mouse and touch do the same job as looking
const toMonitor = (e) => ({ x: view.mine.x + e.clientX, y: view.mine.y + e.clientY });
addEventListener('pointermove', (e) => {
  if (!view) return;
  const p = toMonitor(e);
  pointer = { x: p.x - sw / 2, y: sh / 2 - p.y };
  pointerAt = performance.now();
  sync.send('pointer', { pointer });
  if (state.calibration) return;
  const hit = e.target === $('view') ? projectAt(p, view.mine, (r) => r * 1.15) : e.target.dataset?.project ?? null;
  document.body.style.cursor = hit ? 'pointer' : '';
  set({ awake: view.all.length > 1 ? sync.me.id : null, focus: hit, dwell: false });
});
function openProject(id) { set({ open: { id, win: sync.me.id, by: 'hand' }, focus: id, awake: view.all.length > 1 ? sync.me.id : null, dwell: false }); }
function closeProject() { glance.spent = state.open?.id; sync.send('spent', { id: state.open?.id }); set({ open: null }); }
sync.on('spent', (m) => { glance.spent = m.id; });

// ---- Frame
let lastFrame = performance.now(), uiAt = 0, paper = '';
renderer.setAnimationLoop((now) => {
  const dt = Math.min(Math.max((now - lastFrame) / 1000, 0), 0.1);
  lastFrame = now;
  sync.measure();
  view = sync.layout(settings.place);
  const ids = view.all.map((w) => w.id), source = view.all.find((w) => w.camera);
  if (state.open && !ids.includes(state.open.win)) state.open = null;
  if (!source) { state.calibration = null; state.gaze = null; state.dwell = false; }

  const tracked = aimEye(dt);
  aimCamera(view.mine);
  const c = state.calibration;
  let lead = null;
  if (c) {
    const b = ballAt(c.points, Date.now() - c.start), px = pxPerCm();
    lead = { x: b.x * px, y: -b.y * px };
  }
  world.update({
    now: Date.now(), dt, eye, focus: state.focus, open: state.open?.id, night: state.night, sends: state.sends,
    awake: !c && (!state.awake || state.awake === sync.me.id || !ids.includes(state.awake)), calibrating: lead, still: still.matches,
  });
  renderer.render(world.scene, camera);
  if (paper !== world.paper) { paper = world.paper; document.body.style.background = paper; }
  placeLabels();
  showCard();
  if (now - uiAt > 200) { uiAt = now; showState(tracked, source); }
});

// ---- Labels: real buttons, so the keyboard and screen readers can use the room too
const labels = projects.map((p) => {
  const b = Object.assign(document.createElement('button'), { textContent: p.name });
  b.dataset.project = p.id;
  b.onclick = () => openProject(p.id);
  b.onfocus = () => { if (b.matches(':focus-visible')) set({ focus: p.id }); };
  $('labels').append(b);
  return b;
});
let textHidden = false;
function placeLabels() {
  const spots = onScreen();
  labels.forEach((b, i) => {
    const o = spots[i], x = o.x - view.mine.x, cy = o.y - view.mine.y;
    const y = Math.min(cy + o.r * 1.12, innerHeight - 44); // stay readable when the object is cut off below
    b.hidden = textHidden || !!state.calibration || x < 0 || x > innerWidth || cy < 0 || cy > innerHeight;
    if (b.hidden) return;
    b.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translateX(-50%)`;
    b.classList.toggle('on', state.focus === o.id || state.open?.id === o.id);
    b.classList.toggle('dwell', state.dwell && state.focus === o.id);
  });
}

// ---- Project card, shown in the window where the project was opened
let shown = null;
function showCard() {
  const id = state.open?.win === sync.me.id && !state.calibration ? state.open.id : null;
  if (id !== shown) {
    const hadFocus = $('card').contains(document.activeElement), previous = shown;
    shown = id;
    $('card').hidden = !id;
    if (id) {
      const p = projects.find((q) => q.id === id);
      $('cardTitle').textContent = p.title; $('cardBody').textContent = p.body; $('cardMeta').textContent = p.meta;
      $('cardAction').hidden = !p.action; $('cardAction').textContent = p.action ?? '';
      $('cardLink').hidden = !p.link; if (p.link) { $('cardLink').textContent = p.link[0]; $('cardLink').href = p.link[1]; }
      $('cardAction').parentElement.hidden = !p.action && !p.link;
      $('card').scrollTop = 0;
      if (state.open.by === 'hand') $('card').focus({ preventScroll: true });
    } else if (hadFocus) labels.find((b) => b.dataset.project === previous && !b.hidden)?.focus();
    showPanel();
  }
  const r = id ? $('card').getBoundingClientRect() : null;
  sync.me.card = r && { x: Math.round(view.mine.x + r.x), y: Math.round(view.mine.y + r.y), w: Math.round(r.width), h: Math.round(r.height) };
}
$('close').onclick = closeProject;
$('cardAction').onclick = () => {
  if (shown === 'bikes') set({ sends: [...state.sends.filter((t) => Date.now() - t < world.CYCLE), Date.now()].slice(-3) });
  if (shown === 'panel') set({ night: !state.night });
};

// ---- Camera
let stopCamera = null, neutral = null, settle = [], message = '';
let gaze = new Gaze(), gazeNeutral = null, recent = [], gazeSmooth = null, gazeAt = 0;

function onFace(face) {
  sync.me.face = !!face;
  if (!face) return;
  const raw = face.head;
  // Your resting pose becomes "straight ahead", so it doesn't matter where the webcam is mounted.
  if (!neutral) {
    settle.push(raw);
    if (settle.length < 15) return;
    const mid = (k) => settle.map((s) => s[k]).sort((a, b) => a - b)[7];
    neutral = { x: mid('x'), y: mid('y') };
  }
  head = { x: raw.x - neutral.x, y: raw.y - neutral.y, z: raw.z };
  headAt = performance.now();
  sync.send('head', { head });
  if (view) onEyes(face);
}

function onEyes({ eyes, head: raw }) {
  const now = performance.now(), px = pxPerCm(), c = state.calibration;
  if (c) {
    const t = Date.now() - c.start - Gaze.LAG, spot = ballAt(c.points, t);
    const visible = view.rects.some((r) => inside({ x: spot.x * px + sw / 2, y: spot.y * px + sh / 2 }, r));
    const sample = { eyes, head: { x: raw.x - gazeNeutral.x, y: raw.y - gazeNeutral.y, z: raw.z } };
    if (t > 0 && visible) gaze.learn(sample, spot);
    if (t > calibrationLength(c.points)) finishCalibration();
    return;
  }
  if (!gaze.ready) return;
  const sample = { eyes, head: { x: raw.x - gazeNeutral.x, y: raw.y - gazeNeutral.y, z: raw.z } };
  recent.push(sample); if (recent.length > 8) recent.shift();
  if (eyes.blink) return;
  const p = gaze.look(sample), dt = Math.min(Math.max((now - gazeAt) / 1000, 1 / 120), 0.2);
  gazeAt = now;
  gazePoint = { x: gazeSmooth.x.next(p.x, dt) * px + sw / 2, y: gazeSmooth.y.next(p.y, dt) * px + sh / 2 };
  lookAt(gazePoint);
}
let gazePoint = null;

function startCalibration() {
  if (!sync.me.camera) return sync.send('calibrate');
  if (!neutral) return;
  const px = pxPerCm();
  const rects = view.rects.map((r) => ({ x: (r.x - sw / 2) / px, y: (r.y - sh / 2) / px, w: r.w / px, h: r.h / px }));
  gaze = new Gaze(); recent = []; gazeNeutral = { ...neutral }; message = '';
  set({ calibration: { points: calibrationPoints(rects), start: Date.now() + 2600 }, gaze: null, open: null, focus: null, awake: null, dwell: false });
}
function finishCalibration() {
  const error = gaze.finish(), good = error !== null && error < 7;
  if (!good) gaze = new Gaze();
  gazeSmooth = { x: new Smooth(0.7, 0.05), y: new Smooth(0.7, 0.05) };
  if (good) { panelOpen = false; toastUntil = performance.now() + 7000; } // get out of the way of the room
  else panelOpen = true;
  message = good ? '' : 'I couldn’t follow your eyes well enough. Face a light, sit a little closer, and try again.';
  set({ calibration: null, gaze: good ? Math.round(error * 10) / 10 : null });
}
function forgetGaze(text = '') { gaze = new Gaze(); message = text; set({ calibration: null, gaze: null, dwell: false }); }
sync.on('calibrate', () => { if (sync.me.camera) startCalibration(); });
$('calibrate').onclick = startCalibration;

// A click is a good hint of where someone is looking, so use it to correct drift.
function learnFromClick(p) {
  const px = pxPerCm();
  if (gaze.ready && !state.calibration) gaze.correct(recent, { x: (p.x - sw / 2) / px, y: (p.y - sh / 2) / px });
}
sync.on('click', (m) => { if (sync.me.camera) learnFromClick(m.at); });

function onPortrait(bytes) { world.setPortrait(bytes); sync.send('portrait', { bytes }); }
sync.on('portrait', (m) => world.setPortrait(m.bytes));

function cameraOff(text = '') {
  const was = sync.me.camera;
  stopCamera?.();
  stopCamera = null; neutral = null; settle = [];
  sync.me.camera = sync.me.face = false;
  $('preview').hidden = true;
  if (was) { onPortrait(null); forgetGaze(); }
  message = text;
}
addEventListener('pagehide', () => { if (stopCamera) cameraOff(); });
const problems = {
  NotAllowedError: 'The camera is blocked. Allow it from the icon in the address bar, then try again.',
  NotFoundError: 'No camera was found.',
  NotReadableError: 'Another app is using the camera. Close it, then try again.',
};
$('camera').onclick = async () => {
  if (stopCamera) return cameraOff();
  $('camera').disabled = true;
  message = 'Starting the camera…';
  try {
    if (!navigator.mediaDevices) throw new Error('The camera only works at http://localhost or over https.');
    stopCamera = await startTracking({
      preview: $('cam'), onFace, onPortrait,
      onEnd: (e) => cameraOff(e ? 'Face tracking stopped working. Try turning the camera on again.' : 'The camera was disconnected.'),
    });
    message = '';
    sync.me.camera = true;
    $('preview').hidden = false;
    raiseKids();
  } catch (e) {
    console.error(e);
    cameraOff(problems[e.name] ?? e.message);
  }
  $('camera').disabled = false;
};
$('recentre').onclick = () => { neutral = null; settle = []; sync.send('recentre'); };

// ---- Phones: tilting the phone moves your eye around the glass instead
$('tilt').hidden = !phone || !('DeviceOrientationEvent' in window);
$('tilt').onclick = async () => {
  try {
    if (DeviceOrientationEvent.requestPermission && await DeviceOrientationEvent.requestPermission() !== 'granted') throw new Error();
    let rest = null;
    const lean = (d) => Math.max(-0.6, Math.min(0.6, Math.sin(d * Math.PI / 180)));
    addEventListener('deviceorientation', (e) => {
      if (e.beta === null) return;
      rest ??= { b: e.beta, g: e.gamma };
      tilt = { x: -lean(e.gamma - rest.g), y: lean(e.beta - rest.b) };
    });
    $('tilt').hidden = true;
  } catch { message = 'Motion access was blocked, so drag to look around instead.'; }
};

// ---- Windows
// Clicking a big window puts it on top of the small ones, so bring back every window opened from here.
const kids = [];
function raiseKids() {
  for (const k of kids) if (!k.closed) { k.focus(); k.room?.raiseKids(); }
}
addEventListener('click', (e) => {
  if (!e.detail || !view) return;                    // from the keyboard: moving focus would lose your place
  const p = toMonitor(e);
  if (sync.me.camera) learnFromClick(p); else sync.send('click', { at: p });
  if (e.target === $('view') && !state.calibration) {
    const hit = projectAt(p, view.mine, (r) => r * 1.15);
    if (hit) openProject(hit); else if (state.open) closeProject();
  }
  if (!e.target.closest('#panel, #card, #controls')) raiseKids(); // from the panel it would cover the camera prompt
});

// Put a new window wherever it covers the least.
function freeSpot(w, h) {
  const L = screen.availLeft ?? 0, T = screen.availTop ?? 0, spots = [];
  for (const fx of [1, 0.5, 0]) for (const fy of [0.1, 0.9, 0.5]) spots.push({ x: L + 20 + (screen.availWidth - w - 40) * fx, y: T + 20 + (screen.availHeight - h - 90) * fy });
  const cover = (s) => view.rects.reduce((sum, r) => sum
    + Math.max(0, Math.min(s.x + w, r.x + r.w) - Math.max(s.x, r.x)) * Math.max(0, Math.min(s.y + h, r.y + r.h) - Math.max(s.y, r.y)), 0);
  return spots.reduce((a, b) => (cover(b) < cover(a) - 1 ? b : a));
}
$('open').onclick = () => {
  const w = Math.min(480, sw - 40), h = Math.min(500, sh - 120), s = freeSpot(w, h);
  const win = open(location.href, '_blank', `popup,width=${w},height=${h},left=${Math.round(s.x)},top=${Math.round(s.y)}`);
  if (win) kids.push(win);
  message = win ? '' : 'Your browser blocked the new window. Allow pop-ups for this page, then try again.';
};
$('left').onclick = () => sync.moveLeft();

// ---- Panel
let panelOpen = !child, toastUntil = 0;
$('tuck').onclick = () => { panelOpen = false; showPanel(); };
function showPanel() {
  const crowded = shown && innerWidth <= 760;
  $('panel').hidden = textHidden || !panelOpen || !!state.calibration || !!crowded;
  $('controls').hidden = textHidden || panelOpen || !!state.calibration || !!crowded;
}
$('controls').onclick = () => { panelOpen = true; showPanel(); };
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (state.calibration) sync.me.camera ? forgetGaze() : sync.send('cancel');
    else if (state.open) closeProject();
    else if (child && panelOpen) { panelOpen = false; showPanel(); }
  }
  if (e.key.toLowerCase() !== 'h' || e.ctrlKey || e.metaKey || e.altKey) return;
  textHidden = !textHidden; showPanel();
  sync.send('text', { hidden: textHidden });
});
sync.on('cancel', () => { if (sync.me.camera) forgetGaze(); });
sync.on('text', (m) => { textHidden = m.hidden; showPanel(); });

function save(change) {
  settings = { ...settings, ...change };
  localStorage.room = JSON.stringify(settings);
  showSettings();
}
function showSettings() {
  $('inches').value = settings.inches; $('inchesOut').value = `${settings.inches} in`;
  $('gain').value = settings.gain; $('gainOut').value = `${settings.gain}×`;
  $('place').value = settings.place;
}
function resized() { if (gaze.ready) forgetGaze('The screen size changed, so I need to learn your eyes again.'); }
$('inches').oninput = (e) => { save({ inches: +e.target.value }); resized(); };
$('gain').oninput = (e) => save({ gain: +e.target.value });
$('place').onchange = (e) => save({ place: e.target.value });
addEventListener('storage', () => { const was = settings.inches; settings = readSettings(); if (settings.inches !== was) resized(); showSettings(); });
showSettings();

const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
function showState(tracked, source) {
  const { all, row, mine } = view, n = all.length, c = state.calibration;
  document.documentElement.toggleAttribute('data-night', state.night);
  text($('status'), state.gaze ? `I can tell where you look, to about ${state.gaze} cm.`
    : tracked ? 'I’m following your head. Lean around.'
      : source?.face ? 'Hold still and look at the screen…'
        : source ? 'Looking for your face…' : '');
  $('status').hidden = !$('status').textContent;

  const hint = message
    || (state.gaze ? (state.gaze < 4.5 ? 'Look at a project for a second to open it. Look at another window to wake it.' : 'That’s enough to wake the window you look at. Click projects to open them.') : '')
    || (row && n > 1 ? 'Your system hides window positions, so I’m treating these as side by side. Reorder them in Settings.' : '')
    || (!phone && n === 1 && mine.w * mine.h > sw * sh * 0.6 ? 'Make this window smaller first, so there’s room for another beside it.' : '')
    || (n > 1 && !source ? 'Drag the windows around. They look into the same room.' : '');
  text($('hint'), hint);
  $('hint').hidden = !hint;

  $('intro').hidden = !!source;                // once the camera is on, make room for it
  const elsewhere = !!source && !sync.me.camera;
  $('camera').hidden = $('privacy').hidden = elsewhere;
  text($('camera'), stopCamera ? 'Turn camera off' : 'Let it see you');
  $('calibrate').hidden = !tracked || phone;
  text($('calibrate'), state.gaze ? 'Learn my eyes again' : 'Let it see where you look');
  $('open').classList.toggle('main', !tracked || n === 1);
  $('recentre').hidden = !source;
  $('left').hidden = !row || all[0] === sync.me;
  const lead = c && Date.now() < c.start
    ? `Follow the red ball with your eyes${n > 1 ? ', in every window' : ''}. It takes about ${Math.round(calibrationLength(c.points) / 1000)} seconds. Press Esc to stop.`
    : performance.now() < toastUntil && state.gaze
      ? `Got it. I can tell where you look, to about ${state.gaze} cm. ${state.gaze < 4.5 ? 'Look at a project for a second to open it.' : 'Look at a window to wake it.'}` : '';
  text($('lead'), lead);
  $('lead').hidden = !lead;
  showPanel();
}

window.room = { eye, state, sync, raiseKids, onScreen, get view() { return view; }, get gazePoint() { return gazePoint; }, get tracked() { return !!head && performance.now() - headAt < 1500; } };
