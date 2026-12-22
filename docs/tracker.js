// Camera to head position, eye readings and a small portrait. Runs entirely in this page.
import { Smooth } from './smooth.js';

const EYES_APART = 6.3;                                  // average adult, cm
const FOCAL = 0.5 / Math.tan((65 / 2) * Math.PI / 180);  // typical webcam, relative to image width
export const PORTRAIT = { w: 20, h: 24 };
const newFilters = () => ({ x: new Smooth(1.2, 0.12), y: new Smooth(1.2, 0.12), z: new Smooth(0.5, 0.05) });

let detectorReady;
function loadDetector() {
  detectorReady ??= (async () => {
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = 'vendor/face/face_mesh.js';
      s.onload = ok;
      s.onerror = () => fail(new Error('The face tracker could not be loaded.'));
      document.head.append(s);
    });
    const d = new window.FaceMesh({ locateFile: (f) => `vendor/face/${f}` });
    d.setOptions({ maxNumFaces: 1, refineLandmarks: true, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
    await d.initialize();
    return d;
  })();
  detectorReady.catch(() => { detectorReady = undefined; });
  return detectorReady;
}

// Face mesh point numbers. Eye corners run left to right in the camera image.
const EYES = [
  { from: 33, to: 133, top: 159, bottom: 145, iris: 468 },
  { from: 362, to: 263, top: 386, bottom: 374, iris: 473 },
];

/** Iris position inside each eye, relative to eye width, plus which way the head is turned. */
export function readEyes(p, W, H) {
  const at = (i) => [p[i].x * W, p[i].y * H, p[i].z * W];
  let ix = 0, iy = 0, open = 0;
  for (const e of EYES) {
    const [ax, ay] = at(e.from), [bx, by] = at(e.to), [cx, cy] = at(e.iris), [tx, ty] = at(e.top), [ux, uy] = at(e.bottom);
    const w = Math.hypot(bx - ax, by - ay) || 1, dx = (bx - ax) / w, dy = (by - ay) / w;
    const mx = cx - (ax + bx) / 2, my = cy - (ay + by) / 2;
    ix += (mx * dx + my * dy) / w / 2;
    iy += (my * dx - mx * dy) / w / 2;
    open += Math.hypot(ux - tx, uy - ty) / w / 2;
  }
  const r = at(234), l = at(454), top = at(10), chin = at(152);
  return {
    ix, iy, open, blink: open < 0.12,
    yaw: Math.atan2(l[2] - r[2], l[0] - r[0]), pitch: Math.atan2(chin[2] - top[2], chin[1] - top[1]),
  };
}

/** onFace gets { head: {x, y, z}, eyes } or null while no face is visible. head is in cm (x right, y down, as you see the screen). */
export async function startTracking({ preview, onFace, onPortrait, onEnd }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 }, facingMode: 'user' }, audio: false,
  });
  let running = true;
  const stop = () => { running = false; stream.getTracks().forEach((t) => t.stop()); };
  try {
    const video = Object.assign(document.createElement('video'), { srcObject: stream, muted: true, playsInline: true });
    await video.play();
    const detector = await loadDetector();
    const ctx = preview.getContext('2d');
    const tiny = Object.assign(document.createElement('canvas'), { width: PORTRAIT.w, height: PORTRAIT.h }).getContext('2d', { willReadFrequently: true });
    let filters = newFilters(), last = 0, seen = 0, portraitAt = 0;

    detector.onResults(({ multiFaceLandmarks }) => {
      if (!running) return;
      const W = video.videoWidth, H = video.videoHeight, now = performance.now(), p = multiFaceLandmarks?.[0];
      const k = preview.width / W;
      ctx.setTransform(-1, 0, 0, 1, preview.width, 0);
      ctx.drawImage(video, 0, 0, preview.width, H * k);
      if (!p) {
        if (now - seen > 500) { filters = newFilters(); onFace(null); }
        return;
      }
      const left = p[234].x * W, right = p[454].x * W, top = p[10].y * H, bottom = p[152].y * H;
      ctx.strokeStyle = '#e3261b'; ctx.lineWidth = 2;
      ctx.strokeRect(left * k, top * k, (right - left) * k, (bottom - top) * k);
      ctx.fillStyle = '#e3261b';
      for (const e of EYES) { ctx.beginPath(); ctx.arc(p[e.iris].x * W * k, p[e.iris].y * H * k, 2, 0, 7); ctx.fill(); }

      if (now - portraitAt > 80) {
        portraitAt = now;
        const h = (bottom - top) * 1.45, w = h * PORTRAIT.w / PORTRAIT.h;
        tiny.setTransform(-1, 0, 0, 1, PORTRAIT.w, 0);
        tiny.drawImage(video, (left + right) / 2 - w / 2, (top + bottom) / 2 - h * 0.56, w, h, 0, 0, PORTRAIT.w, PORTRAIT.h);
        const px = tiny.getImageData(0, 0, PORTRAIT.w, PORTRAIT.h).data, out = new Uint8Array(PORTRAIT.w * PORTRAIT.h);
        let lo = 255, hi = 0;
        for (let i = 0; i < out.length; i++) { out[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.6 + px[i * 4 + 2] * 0.1; lo = Math.min(lo, out[i]); hi = Math.max(hi, out[i]); }
        for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / Math.max(hi - lo, 30) * 255;
        onPortrait(out);
      }

      const a = p[468], b = p[473];
      const apart = Math.hypot((b.x - a.x) * W, (b.y - a.y) * H, (b.z - a.z) * W); // in 3D, so turning your head doesn't read as moving back
      if (apart < 4) return;
      const dt = Math.min(Math.max((now - last) / 1000, 1 / 120), 0.2);
      last = seen = now;
      const f = FOCAL * W;
      const z = filters.z.next(Math.min(Math.max(f * EYES_APART / apart, 20), 150), dt);
      onFace({
        eyes: readEyes(p, W, H),
        head: {
          x: filters.x.next(-((a.x + b.x) / 2 - 0.5) * W * z / f, dt),
          y: filters.y.next(((a.y + b.y) / 2 * H - H / 2) * z / f, dt),
          z,
        },
      });
    });

    stream.getVideoTracks()[0].addEventListener('ended', () => { if (running) { stop(); onEnd(); } });
    (async () => {
      let shown = -1;
      while (running) {
        if (video.currentTime !== shown) {
          shown = video.currentTime;
          try { await detector.send({ image: video }); } catch (e) { console.error(e); if (running) { stop(); onEnd(e); } return; }
        }
        // A covered window gets no animation frames, so a timer keeps tracking alive.
        await new Promise((go) => { requestAnimationFrame(go); setTimeout(go, 100); });
      }
    })();
    return stop;
  } catch (e) { stop(); throw e; }
}
