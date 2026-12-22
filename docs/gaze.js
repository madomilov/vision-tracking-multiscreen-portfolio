// From eye and head angles to a point on the screen. Everything here is in centimetres,
// x right and y down, measured from the middle of the screen.
//
// Geometry does most of the work: you look from your head, along an angle, to the glass. Calibration
// only learns how your iris and head readings turn into that angle, so moving your head doesn't undo it.

const LAG = 120;         // ms your eyes trail a moving ball
const MOVE = 650, HOLD = 850, SETTLE = 350;
const CHECKS = 3;        // points at the end that measure accuracy instead of teaching

// What the angles would be for an average eye. Calibration pulls away from these only as far as it has evidence.
//               fixed   iris x  iris y  yaw   pitch  eyelids
const PRIOR_X = [0,     -2.5,    0,     -1,    0,     0];
const PRIOR_Y = [0,      0,      2.5,    0,    1,     0];
const TRUST   = [1e-4,   0.5,    0.5,    12,   12,    12];

const inputs = (f) => [1, f.ix, f.iy, f.yaw, f.pitch, f.open];

function fit(rows, key, prior) {
  const n = prior.length;
  const A = prior.map((_, i) => prior.map((_, j) => (i === j ? TRUST[i] : 0)));
  const b = prior.map((p, i) => p * TRUST[i]);
  for (const r of rows) for (let i = 0; i < n; i++) {
    b[i] += r.w * r.v[i] * r[key];
    for (let j = 0; j < n; j++) A[i][j] += r.w * r.v[i] * r.v[j];
  }
  for (let i = 0; i < n; i++) {              // Gauss-Jordan with pivoting
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let k = 0; k < n; k++) if (k !== i) {
      const m = A[k][i] / A[i][i];
      for (let j = i; j < n; j++) A[k][j] -= m * A[i][j];
      b[k] -= m * b[i];
    }
  }
  return b.map((v, i) => v / A[i][i]);
}
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);

/** Where the ball should visit so that every open window gets learned. rects and result in any one unit. */
export function calibrationPoints(rects) {
  const per = rects.length === 1
    ? [[.5, .5], [.1, .1], [.5, .1], [.9, .1], [.9, .5], [.9, .9], [.5, .9], [.1, .9], [.1, .5]]
    : [[.5, .5], [.12, .12], [.88, .12], [.88, .88], [.12, .88]];
  const use = rects.slice(0, 3);
  const teach = use.flatMap((r) => per.map(([u, v]) => ({ x: r.x + r.w * u, y: r.y + r.h * v })));
  const check = Array.from({ length: CHECKS }, (_, i) => {
    const r = use[i % use.length], [u, v] = [[.3, .35], [.7, .6], [.35, .75]][i];
    return { x: r.x + r.w * u, y: r.y + r.h * v };
  });
  return [...teach, ...check];
}
export const calibrationLength = (points) => points.length * (MOVE + HOLD);

/** Ball position t ms after the start. Every window works this out alone from the same clock. */
export function ballAt(points, t) {
  const i = Math.min(Math.max(Math.floor(t / (MOVE + HOLD)), 0), points.length - 1);
  const into = t - i * (MOVE + HOLD), from = points[i - 1] ?? points[0], to = points[i];
  const k = Math.min(Math.max(into / MOVE, 0), 1), e = k * k * (3 - 2 * k);
  return { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, still: into > MOVE + SETTLE, checking: i >= points.length - CHECKS };
}

export class Gaze {
  constructor() { this.rows = []; this.checks = []; this.bx = null; this.by = null; this.error = null; }
  get ready() { return !!this.bx; }

  row(s, target, w = 1) {
    return { v: inputs(s.eyes), w, x: (target.x - s.head.x) / s.head.z, y: (target.y - s.head.y) / s.head.z, s, target };
  }
  /** s: { eyes, head }, target: { x, y, still, checking } */
  learn(s, target) {
    if (s.eyes.blink) return;
    if (target.checking) { if (target.still) this.checks.push(this.row(s, target)); }
    else this.rows.push(this.row(s, target, target.still ? 1 : 0.2));
  }
  solve(rows) { this.bx = fit(rows, 'x', PRIOR_X); this.by = fit(rows, 'y', PRIOR_Y); }

  /** Returns the typical error in cm on points it had not seen, or null if there was too little to go on. */
  finish() {
    if (this.rows.length < 40 || this.checks.length < 8) return null;
    this.solve(this.rows);
    const errors = this.checks.map((r) => { const p = this.look(r.s); return Math.hypot(p.x - r.target.x, p.y - r.target.y); }).sort((a, b) => a - b);
    this.error = errors[errors.length >> 1];
    this.rows.push(...this.checks);
    this.solve(this.rows);
    return this.error;
  }
  /** People look at what they click, so each click quietly corrects any drift. */
  correct(samples, target) {
    const good = samples.filter((s) => !s.eyes.blink);
    if (!this.ready || !good.length) return;
    const p = this.look(good.at(-1));
    if (Math.hypot(p.x - target.x, p.y - target.y) > 12) return; // clearly wasn't looking there
    for (const s of good) this.rows.push(this.row(s, target, 1.5));
    if (this.rows.length > 1500) this.rows.splice(0, this.rows.length - 1500);
    this.solve(this.rows);
  }
  look(s) {
    const v = inputs(s.eyes);
    return { x: s.head.x + s.head.z * dot(v, this.bx), y: s.head.y + s.head.z * dot(v, this.by) };
  }
}
Gaze.LAG = LAG;
