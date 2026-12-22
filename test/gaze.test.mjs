// node test/gaze.test.mjs: checks the gaze maths against simulated, noisy eyes.
import assert from 'node:assert/strict';
import { Gaze, ballAt, calibrationLength, calibrationPoints } from '../docs/gaze.js';

let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noise = (s) => s * Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand());

// A person whose eyes differ from the average, and who turns their head for part of each look.
function person(target, head, { share = 0.25, n = 1 } = {}) {
  const ax = (target.x - head.x) / head.z, ay = (target.y - head.y) / head.z;
  const yaw = -(ax * share), pitch = ay * share + 0.12;
  return { head, eyes: {
    ix: -(ax * (1 - share)) / 2.1 + 0.02 + noise(0.008 * n), iy: ay * (1 - share) / 3.1 - 0.03 + noise(0.008 * n),
    yaw: yaw + noise(0.01 * n), pitch: pitch + noise(0.01 * n), open: 0.3 - ay * 0.1 + noise(0.01 * n), blink: rand() < 0.03 } };
}
const rects = [{ x: -16, y: -8, w: 17, h: 14 }, { x: 3, y: -6, w: 11, h: 12 }];
const points = calibrationPoints(rects), gaze = new Gaze();
const sway = (t) => ({ x: Math.sin(t / 2500) * 1.5, y: Math.cos(t / 3100), z: 58 + Math.sin(t / 4000) * 2 });
for (let t = 0; t < calibrationLength(points); t += 33) gaze.learn(person(ballAt(points, t - Gaze.LAG), sway(t)), ballAt(points, t - Gaze.LAG));
const error = gaze.finish();

const typical = (head, options) => {
  const e = [];
  for (let i = 0; i < 400; i++) {
    const r = rects[i % 2], t = { x: r.x + rand() * r.w, y: r.y + rand() * r.h }, p = gaze.look(person(t, head(i), options));
    e.push(Math.hypot(p.x - t.x, p.y - t.y));
  }
  return e.sort((a, b) => a - b)[200];
};
const still = typical(() => ({ x: 0, y: 0, z: 58 }));
const leaning = typical((i) => ({ x: i % 3 ? 14 : -14, y: 4, z: 48 }));
const turning = typical(() => ({ x: 0, y: 0, z: 58 }), { share: 0.6 });
console.log({ checked: +error.toFixed(2), still: +still.toFixed(2), leaning: +leaning.toFixed(2), turning: +turning.toFixed(2) });
assert(error < 2.5 && still < 2.5 && leaning < 3.5 && turning < 4);
assert.equal(new Gaze().finish(), null);
assert(points.every((p) => rects.some((r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h)));
console.log('ok, calibration takes', (calibrationLength(points) / 1000).toFixed(0), 's for two windows');
