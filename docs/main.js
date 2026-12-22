import * as THREE from 'three';
import { createWorld } from './world.js';
import { createSync } from './sync.js';
import { startTracking } from './tracker.js';

const $ = (id) => document.getElementById(id);
const still = matchMedia('(prefers-reduced-motion: reduce)');
const sw = screen.width, sh = screen.height;

// ---- Settings, shared by every window through localStorage
const defaults = { inches: 15.5, gain: 1, place: 'auto' };
const readSettings = () => { try { return { ...defaults, ...JSON.parse(localStorage.room) }; } catch { return { ...defaults }; } };
let settings = readSettings();
const pxPerCm = () => Math.hypot(sw, sh) / (settings.inches * 2.54);

// ---- Scene
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, alpha: true });
renderer.setClearAlpha(0);
const camera = new THREE.PerspectiveCamera();
camera.matrixAutoUpdate = false;
const world = createWorld(sw, sh);
const sync = createSync();

// ---- Where the viewer's eye is, in pixels from the middle of the monitor (y up, z towards you)
const NEUTRAL_CM = 60;
const eye = new THREE.Vector3(0, 0, NEUTRAL_CM * pxPerCm());
const target = eye.clone();
let head = null, headAt = -Infinity;   // cm, relative to the recentred pose; from this window or another
let pointer = null;

sync.on('head', (m) => { head = m.head; headAt = performance.now(); });
sync.on('pointer', (m) => { pointer = m.pointer; });
sync.on('join', () => { if (pointer) sync.send('pointer', { pointer }); }); // bring a new window up to date
sync.on('recentre', () => { neutral = null; settle = []; });

function aimEye(dt) {
  const px = pxPerCm(), tracked = head && performance.now() - headAt < 1500;
  if (tracked) target.set(head.x * px * settings.gain, -head.y * px * settings.gain, head.z * px);
  else target.set((pointer?.x ?? 0) * 0.6 * settings.gain, (pointer?.y ?? 0) * 0.6 * settings.gain, NEUTRAL_CM * px);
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
  camera.projectionMatrix.makePerspective((l - eye.x) * k, (l + r.w - eye.x) * k, (t - eye.y) * k, (t - r.h - eye.y) * k, near, sw * 14);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  world.setEdge(l, l + r.w, t, t - r.h);
}

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight, false);
}
addEventListener('resize', resize);
resize();

let view, lastFrame = performance.now(), uiAt = 0;
renderer.setAnimationLoop((now) => {
  const dt = Math.min(Math.max((now - lastFrame) / 1000, 0), 0.1);
  lastFrame = now;
  sync.measure();
  view = sync.layout(settings.place);
  const tracked = aimEye(dt);
  aimCamera(view.mine);
  world.update(Date.now(), still.matches);
  renderer.render(world.scene, camera);
  if (now - uiAt > 200) { uiAt = now; showState(tracked); }
});

// ---- Pointer stands in for the head until the camera is on
addEventListener('pointermove', (e) => {
  if (!view) return;
  pointer = { x: view.mine.x + e.clientX - sw / 2, y: sh / 2 - (view.mine.y + e.clientY) };
  sync.send('pointer', { pointer });
});

// ---- Camera
let stopCamera = null, neutral = null, settle = [], message = '';

function onHead(raw) {
  sync.me.face = !!raw;
  if (!raw) return;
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
}
function cameraOff(text = '') {
  stopCamera?.();
  stopCamera = null; neutral = null; settle = []; message = text;
  sync.me.camera = sync.me.face = false;
  $('preview').hidden = true;
}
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
      preview: $('cam'), onHead,
      onEnd: (e) => cameraOff(e ? 'Face tracking stopped working. Try turning the camera on again.' : 'The camera was disconnected.'),
    });
    message = '';
    sync.me.camera = true;
    $('preview').hidden = false;
  } catch (e) {
    console.error(e);
    cameraOff(problems[e.name] ?? e.message);
  }
  $('camera').disabled = false;
};
$('recentre').onclick = () => { neutral = null; settle = []; sync.send('recentre'); };

// ---- Windows
$('open').onclick = () => {
  const w = 520, h = 560;
  const right = screenX + outerWidth + 24;
  const fits = right + w < (screen.availLeft ?? 0) + screen.availWidth;
  const left = fits ? right : Math.max(screenX + outerWidth - w - 60, 0);
  const win = open(location.href, '_blank', `popup,width=${w},height=${h},left=${Math.round(left)},top=${Math.round(screenY + 80)}`);
  message = win ? '' : 'Your browser blocked the new window. Allow pop-ups for this page, then try again.';
};
$('left').onclick = () => sync.moveLeft();
addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'h' && !e.ctrlKey && !e.metaKey && !e.altKey) $('panel').hidden = !$('panel').hidden;
});

// ---- Panel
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
$('inches').oninput = (e) => save({ inches: +e.target.value });
$('gain').oninput = (e) => save({ gain: +e.target.value });
$('place').onchange = (e) => save({ place: e.target.value });
addEventListener('storage', () => { settings = readSettings(); showSettings(); });
showSettings();

const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
function showState(tracked) {
  const { all, row, mine } = view, n = all.length;
  const source = all.find((w) => w.camera);
  text($('status'), `${n} window${n > 1 ? 's' : ''}. ` + (
    tracked ? 'Following your head.' : source?.face ? 'Hold still and look at the screen…'
      : source ? 'Looking for your face…' : 'Following your mouse.'));

  const hint = message
    || (row && n > 1 ? 'Your system hides window positions, so I’m treating these as side by side. Reorder them in Settings.' : '')
    || (n === 1 && mine.w * mine.h > sw * sh * 0.6 ? 'Make this window smaller first. The effect needs some desktop showing between windows.' : '')
    || (n > 1 && !source ? 'Drag the windows around. They look into the same room.' : '');
  text($('hint'), hint);
  $('hint').hidden = !hint;

  const elsewhere = source && !sync.me.camera;
  $('camera').hidden = !!elsewhere;
  $('privacy').hidden = !!elsewhere;
  text($('camera'), stopCamera ? 'Turn camera off' : 'Use my camera');
  $('recentre').hidden = !source;
  $('left').hidden = !row || all[0] === sync.me;
}

window.room = { eye, sync, get view() { return view; }, get tracked() { return !!head && performance.now() - headAt < 1500; } };
