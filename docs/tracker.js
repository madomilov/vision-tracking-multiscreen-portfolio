// Camera to head position, in centimetres from the camera. Runs entirely in this page.
const EYES_APART = 6.3;                          // average adult, cm
const FOCAL = 0.5 / Math.tan((65 / 2) * Math.PI / 180); // typical webcam, relative to image width

// One Euro filter: steady when you hold still, quick when you move.
class Smooth {
  constructor(minCutoff, beta) { this.min = minCutoff; this.beta = beta; this.x = null; this.dx = 0; }
  next(x, dt) {
    if (this.x === null) { this.x = x; return x; }
    const a = (cut) => 1 / (1 + 1 / (2 * Math.PI * cut * dt));
    this.dx += a(1) * ((x - this.x) / dt - this.dx);
    this.x += a(this.min + this.beta * Math.abs(this.dx)) * (x - this.x);
    return this.x;
  }
}
const newFilters = () => ({ x: new Smooth(1.2, 0.12), y: new Smooth(1.2, 0.12), z: new Smooth(0.5, 0.05) });

let detectorReady;
function loadDetector() {
  detectorReady ??= (async () => {
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = 'vendor/face/face_detection.js';
      s.onload = ok;
      s.onerror = () => fail(new Error('The face tracker could not be loaded.'));
      document.head.append(s);
    });
    const d = new window.FaceDetection({ locateFile: (f) => `vendor/face/${f}` });
    d.setOptions({ model: 'short', minDetectionConfidence: 0.5 });
    await d.initialize();
    return d;
  })();
  detectorReady.catch(() => { detectorReady = undefined; });
  return detectorReady;
}

/** onHead gets { x, y, z } in cm (x right, y down, as you see the screen) or null while no face is visible. */
export async function startTracking({ preview, onHead, onEnd }) {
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
    let filters = newFilters(), last = 0, seen = 0;

    detector.onResults(({ detections }) => {
      if (!running) return;
      const W = video.videoWidth, H = video.videoHeight, now = performance.now();
      // With several people in view, follow the closest one.
      const face = detections.reduce((a, b) => (!a || b.boundingBox.width > a.boundingBox.width ? b : a), null);

      const k = preview.width / W;
      ctx.setTransform(-1, 0, 0, 1, preview.width, 0);
      ctx.drawImage(video, 0, 0, preview.width, H * k);
      if (face) {
        const b = face.boundingBox;
        ctx.strokeStyle = '#e3261b'; ctx.lineWidth = 2;
        ctx.strokeRect((b.xCenter - b.width / 2) * preview.width, (b.yCenter - b.height / 2) * H * k, b.width * preview.width, b.height * H * k);
      }

      if (!face) {
        if (now - seen > 500) { filters = newFilters(); onHead(null); }
        return;
      }
      const [r, l] = face.landmarks;
      const apart = Math.hypot((r.x - l.x) * W, (r.y - l.y) * H);
      if (apart < 4) return;
      const dt = Math.min(Math.max((now - last) / 1000, 1 / 120), 0.2);
      last = seen = now;
      const f = FOCAL * W;
      const z = filters.z.next(Math.min(Math.max(f * EYES_APART / apart, 20), 150), dt);
      onHead({
        x: filters.x.next(-((r.x + l.x) / 2 - 0.5) * W * z / f, dt),
        y: filters.y.next(((r.y + l.y) / 2 * H - H / 2) * z / f, dt),
        z,
      });
    });

    stream.getVideoTracks()[0].addEventListener('ended', () => { if (running) { stop(); onEnd(); } });
    (async () => {
      let shown = -1;
      while (running) {
        if (video.currentTime !== shown) {
          shown = video.currentTime;
          try { await detector.send({ image: video }); } catch (e) { console.error(e); stop(); onEnd(e); return; }
        }
        // A covered window gets no animation frames, so a timer keeps tracking alive.
        await new Promise((go) => { requestAnimationFrame(go); setTimeout(go, 100); });
      }
    })();
    return stop;
  } catch (e) { stop(); throw e; }
}
