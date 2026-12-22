// The shared room. Units are screen pixels: the glass is z = 0 and the room goes back into negative z.
// (0, 0) is the middle of the monitor, so every browser window draws the same room.
import * as THREE from 'three';
import { projects } from './projects.js';
import { PORTRAIT } from './tracker.js';

const rgb = (...c) => new THREE.Vector3(...c).divideScalar(255);
const DAY = { paper: rgb(0xf1, 0xf1, 0xee), ink: rgb(0x16, 0x16, 0x16) };
const RED = rgb(0xe3, 0x26, 0x1b);
const REVEAL = 150;            // how thick the "screen" looks at a window's edges
const CYCLE = 9000;            // ms for a bike to cross the screen
const LIGHT = 'normalize(vec3(-.45, .8, .55))';

const shared = {               // one set of uniforms for the whole room
  paper: { value: DAY.paper.clone() }, ink: { value: DAY.ink.clone() }, red: { value: RED },
  fogFar: { value: 1 }, wake: { value: 1 },
};
const common = /* glsl */`
  uniform vec3 paper, ink, red;
  uniform float fogFar, wake;
  varying vec3 vWorld, vLocal, vNormalL, vNormalW;
  float line(float d, float w) {                // antialiased, never thinner than a pixel
    float a = fwidth(d); w = max(w, a * .6);
    return 1. - smoothstep(w - a * .5, w + a * .5, d);
  }
  float hatch(float c, float gap, float tone) { // printed lines, fading to flat grey before they shimmer
    tone *= mix(.3, 1., wake);
    float a = fwidth(c) / gap, f = abs(fract(c / gap) - .5) * 2.;
    return mix(1. - smoothstep(tone - a * 2., tone + a * 2., f), tone, smoothstep(.22, .5, a));
  }
  vec3 fog(vec3 c) { return mix(c, paper, max(.9 * smoothstep(0., fogFar, -vWorld.z), (1. - wake) * .35)); }
  float shade(vec3 n) { return clamp(.6 - dot(normalize(n), ${LIGHT}) * .75, 0., .8); }
`;
const vertex = /* glsl */`
  varying vec3 vWorld, vLocal, vNormalL, vNormalW;
  #ifdef USE_INSTANCING
  attribute float level; varying float vLevel;
  #endif
  void main() {
    vLocal = position; vNormalL = normal;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 p = vec4(position, 1.);
    #ifdef USE_INSTANCING
    p = instanceMatrix * p; vLevel = level;
    #endif
    vec4 w = modelMatrix * p;
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const material = (fragmentShader, uniforms = {}, extra = {}) => new THREE.ShaderMaterial({
  vertexShader: vertex, fragmentShader: common + fragmentShader, uniforms: { ...shared, ...uniforms }, ...extra,
});

// tint: how red a part is at rest (0 to 1). Attention pushes it further, a sleeping window drains it.
const tinted = `uniform float tint, lit; vec3 base() { return mix(paper, red, clamp(tint + lit * (1. - tint), 0., 1.) * mix(.12, 1., wake)); }`;
const flat = (half, tint, lit, plain) => material(/* glsl */`${tinted}
  uniform vec3 halfSize; uniform float plain;
  void main() {
    vec3 n = abs(vNormalL);
    vec2 p = n.x > .5 ? vLocal.zy : n.y > .5 ? vLocal.xz : vLocal.xy;
    vec2 h = n.x > .5 ? halfSize.zy : n.y > .5 ? halfSize.xz : halfSize.xy;
    float tone = max(shade(vNormalW) - (vNormalL.z > .5 ? plain : 0.), 0.);
    vec3 c = mix(base(), ink, hatch(p.x + p.y, 14., tone) * step(.02, tone));
    vec2 e = h - abs(p);
    gl_FragColor = vec4(fog(mix(c, ink, max(line(e.x, 2.5), line(e.y, 2.5)))), 1.);
  }`, { halfSize: { value: half }, plain: { value: plain }, tint: { value: tint }, lit });
const round = (tint, lit) => material(/* glsl */`${tinted}
  void main() {
    float tone = shade(vNormalW);
    vec3 c = mix(base(), ink, hatch(vLocal.x + vLocal.y + vLocal.z, 12., tone) * step(.02, tone));
    float rim = abs(dot(normalize(vNormalW), normalize(cameraPosition - vWorld)));
    gl_FragColor = vec4(fog(mix(c, ink, 1. - smoothstep(.22, .22 + fwidth(rim), rim))), 1.);
  }`, { tint: { value: tint }, lit });
const plainRed = material(`void main() { gl_FragColor = vec4(fog(mix(ink, red, mix(.2, 1., wake))), 1.); }`); // for parts too thin to outline

export function createWorld(sw, sh, viewDistance) {
  const scene = new THREE.Scene();
  const tall = sh > sw * 1.2;
  const U = tall ? sh * 0.62 : sw;   // size of one "screen width" of stuff
  shared.fogFar.value = U * 5;
  const floorY = -sh * 0.85;
  const none = { value: 0 };

  // A box of the given size (fractions of U) added to a parent, at an offset (same units).
  const box = (parent, [w, h, d], [x, y, z] = [0, 0, 0], tint = 0, lit = none, plain = 0) => { // plain: less hatching on the front
    const s = new THREE.Vector3(w, h, d).multiplyScalar(U);
    const m = new THREE.Mesh(new THREE.BoxGeometry(s.x, s.y, s.z), flat(s.clone().multiplyScalar(.5), tint, lit, plain));
    m.position.set(x * U, y * U, z * U);
    parent.add(m);
    return m;
  };
  const curved = (parent, geometry, [x, y, z] = [0, 0, 0], tint = 0, lit = none) => {
    const m = new THREE.Mesh(geometry, round(tint, lit));
    m.position.set(x * U, y * U, z * U);
    parent.add(m);
    return m;
  };
  // Put something where it appears at (u, v) on the monitor from straight ahead, at depth z.
  const place = (o, [u, v, z]) => {
    const depth = z * U, spread = (viewDistance - depth) / viewDistance;
    o.position.set(u * sw * spread, v * sh * spread, depth);
    return o;
  };

  // ---- The room itself
  const cell = (U / 8).toFixed(1);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(U * 14, U * 8), material(/* glsl */`
    void main() {
      vec2 g = abs(fract(vWorld.xz / ${cell} + .5) - .5) * ${cell};
      float far = smoothstep(0., fogFar, -vWorld.z);
      gl_FragColor = vec4(mix(paper, ink, max(line(g.x, 1.5), line(g.y, 1.5)) * .55 * (1. - far) * mix(.5, 1., wake)), 1.);
    }`));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, floorY, -U * 3.2);
  scene.add(floor);

  for (const [u, z, w, h] of [[-0.5, -2.2, 0.26, 1.0], [-0.24, -1.5, 0.12, 0.62], [0.13, -1.7, 0.16, 0.5], [0.3, -2.0, 0.22, 0.95], [0.53, -1.3, 0.14, 0.7]]) {
    const b = place(box(scene, [w, h, w]), [u, 0, z]);
    b.position.y = floorY + h * U / 2;
  }

  // The name on the back wall is as wide as the monitor, so one window only ever shows part of it.
  const art = Object.assign(document.createElement('canvas'), { width: 2048, height: 512 }), pen = art.getContext('2d');
  pen.font = '900 500px "Helvetica Neue", Helvetica, Arial, sans-serif';
  pen.textAlign = 'center'; pen.textBaseline = 'alphabetic';
  const ink = pen.measureText('TIMUR');
  pen.setTransform(2010 / ink.width, 0, 0, 480 / ink.actualBoundingBoxAscent, 1024, 496);
  pen.fillText('TIMUR', 0, 0);
  const letters = new THREE.CanvasTexture(art);
  letters.anisotropy = 8;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 paper, ink; uniform float wake; varying vec2 vUv;
      void main() { gl_FragColor = vec4(mix(paper, ink, .2 * mix(.5, 1., wake)), texture2D(map, vUv).a); }`,
    uniforms: { ...shared, map: { value: letters } }, transparent: true, depthWrite: false,
  }));
  place(wall, [0, tall ? 0.3 : 0.14, -2.6]);
  const wallScale = (viewDistance + 2.6 * U) / viewDistance;
  wall.scale.set(sw * 0.98 * wallScale, (tall ? sh * 0.16 : sh * 0.5) * wallScale, 1);
  scene.add(wall);

  // ---- The bike lane crosses the whole monitor, through every window
  const laneV = tall ? -0.24 : -0.27, laneZ = -0.62;
  const lane = place(new THREE.Group(), [0, laneV, laneZ]);
  scene.add(lane);
  box(lane, [5, 0.012, 0.17]);
  for (let x = -2.4; x <= 2.4; x += 0.16) box(lane, [0.07, 0.002, 0.008], [x, 0.0072, 0]).material = plainRed;
  for (let x = -2.4; x <= 2.4; x += 0.6) box(lane, [0.012, 0.8, 0.012], [x + 0.2, -0.406, 0]);

  const wheelGeometry = new THREE.TorusGeometry(U * 0.021, U * 0.0028, 10, 36);
  const bikes = Array.from({ length: 4 }, () => {
    const g = new THREE.Group(), bits = new THREE.Group(), wheels = [-0.032, 0.032].map((x) => {
      const w = curved(bits, wheelGeometry, [x, 0.024, 0]);
      box(w, [0.038, 0.002, 0.002]); box(w, [0.002, 0.038, 0.002]);
      return w;
    });
    const bar = (x1, y1, x2, y2, t = 0.0045, tint = 1) => {
      const b = box(bits, [Math.hypot(x2 - x1, y2 - y1), t, t], [(x1 + x2) / 2, (y1 + y2) / 2, 0], tint);
      b.rotation.z = Math.atan2(y2 - y1, x2 - x1);
    };
    bar(-0.032, 0.024, -0.012, 0.055); bar(-0.032, 0.024, 0, 0.024); bar(0, 0.024, -0.012, 0.055);
    bar(0, 0.024, 0.024, 0.055); bar(-0.012, 0.055, 0.024, 0.055); bar(0.032, 0.024, 0.022, 0.066);
    bar(-0.02, 0.063, -0.004, 0.063, 0.006, 0); bar(0.022, 0.066, 0.03, 0.068, 0.005, 0);
    bar(-0.012, 0.064, 0.006, 0.104, 0.017, 0); bar(0.004, 0.096, 0.026, 0.07, 0.007, 0); bar(-0.01, 0.062, 0.006, 0.03, 0.009, 0);
    curved(bits, new THREE.SphereGeometry(U * 0.0115, 24, 16), [0.012, 0.121, 0]);
    g.add(bits);
    // The detector's box, drawn only while the camera can see the bike.
    const seen = new THREE.Group();
    for (const [w, h, x, y] of [[0.112, 0.003, 0, 0.001], [0.112, 0.003, 0, 0.141], [0.003, 0.14, -0.056, 0.071], [0.003, 0.14, 0.056, 0.071]]) box(seen, [w, h, 0.003], [x, y, 0.012]).material = plainRed;
    g.add(seen);
    g.position.y = U * 0.0075;
    g.visible = false;
    lane.add(g);
    return { g, seen, wheels };
  });

  // ---- Projects
  const items = projects.map((p) => {
    const g = place(new THREE.Group(), tall ? p.tall : p.at), body = new THREE.Group();
    g.add(body); scene.add(g);
    return { id: p.id, g, body, lit: { value: 0 }, home: g.position.clone(), radius: { ring: 0.072, trophy: 0.09, voxels: 0.085, panel: 0.064 }[p.id] * U || 0.075 * U };
  });
  const item = Object.fromEntries(items.map((i) => [i.id, i]));

  { // a security camera on an arm
    const { body: b, lit } = item.bikes;
    box(b, [0.12, 0.062, 0.062], [0, 0, 0], 0, lit);
    box(b, [0.14, 0.006, 0.078], [0.008, 0.036, 0], 1, lit);
    const lens = curved(b, new THREE.TorusGeometry(U * 0.021, U * 0.005, 20, 48), [0.062, 0, 0]);
    lens.rotation.y = Math.PI / 2;
    const glass = curved(b, new THREE.SphereGeometry(U * 0.018, 32, 20), [0.06, 0, 0], 1);
    glass.scale.x = 0.5;
    box(b, [0.012, 0.05, 0.012], [-0.035, -0.055, 0]);
  }
  { // the ring, with its board on top
    const { body: b, lit } = item.ring;
    curved(b, new THREE.TorusGeometry(U * 0.043, U * 0.0105, 24, 72), [0, -0.012, 0], 0, lit);
    box(b, [0.052, 0.024, 0.036], [0, 0.044, 0], 0, lit);
    box(b, [0.022, 0.006, 0.022], [-0.008, 0.059, 0], 1, lit);
    box(b, [0.009, 0.005, 0.009], [0.016, 0.0585, 0.004], 1, lit);
  }
  let voxels;
  { // a portrait made of cubes: brighter means closer
    const { body: b, lit } = item.voxels, n = PORTRAIT.w * PORTRAIT.h, s = 0.0058 * U;
    const geometry = new THREE.BoxGeometry(s * 0.94, s * 0.94, s);
    const level = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
    geometry.setAttribute('level', level);
    const mesh = new THREE.InstancedMesh(geometry, material(/* glsl */`
      uniform float lit; varying float vLevel;
      void main() {
        vec3 hi = paper.r > ink.r ? paper : ink, lo = paper.r > ink.r ? ink : paper; // bright cubes stay bright at night
        hi = mix(hi, red, lit * mix(.12, 1., wake));
        vec3 c = mix(lo, hi, clamp(.12 + floor(vLevel * 5.) / 4., 0., 1.));
        c = mix(c, lo, abs(vNormalL.z) > .5 ? 0. : .55);
        gl_FragColor = vec4(fog(c), 1.);
      }`, { lit }), n);
    mesh.frustumCulled = false;
    b.add(mesh);
    box(b, [0.128, 0.152, 0.008], [0, 0, -0.012]);
    const m = new THREE.Matrix4(), current = new Float32Array(n);
    // Until the camera is on: a simple head and shoulders.
    let goal = Float32Array.from({ length: n }, (_, i) => {
      const x = (i % PORTRAIT.w - 9.5) / 10, y = (Math.floor(i / PORTRAIT.w) - 11.5) / 12;
      const head = (x / 0.52) ** 2 + ((y + 0.18) / 0.56) ** 2, body = (x / 0.95) ** 2 + ((y - 1.05) / 0.5) ** 2;
      const eye = Math.hypot(Math.abs(x) - 0.22, y + 0.2) < 0.1, mouth = Math.abs(y - 0.12) < 0.05 && Math.abs(x) < 0.2;
      return eye || mouth ? 0.15 : head < 1 ? 1 - head * 0.35 : body < 1 ? 0.6 : 0.08;
    });
    const resting = goal;
    let moving = true;
    voxels = {
      set(bytes) { goal = bytes ? Float32Array.from(bytes, (v) => v / 255) : resting; moving = true; },
      update(dt) {
        if (!moving) return;
        const k = 1 - Math.exp(-dt / 0.07);
        let left = 0;
        for (let i = 0; i < n; i++) {
          current[i] += (goal[i] - current[i]) * k; left = Math.max(left, Math.abs(goal[i] - current[i]));
          const d = 0.6 + current[i] * 5;
          m.makeScale(1, 1, d);
          m.setPosition((i % PORTRAIT.w - 9.5) * s, (11.5 - Math.floor(i / PORTRAIT.w)) * s, d * s / 2 - 0.008 * U);
          mesh.setMatrixAt(i, m); level.array[i] = current[i];
        }
        mesh.instanceMatrix.needsUpdate = level.needsUpdate = true;
        moving = left > 0.003;
      },
    };
  }
  { // a wall panel with sliders and buttons
    const { body: b, lit } = item.panel;
    box(b, [0.15, 0.1, 0.012], [0, 0, 0], 0, lit, 1);
    for (let i = 0; i < 3; i++) {
      box(b, [0.08, 0.004, 0.003], [-0.022, 0.026 - i * 0.026, 0.0075]);
      box(b, [0.012, 0.016, 0.006], [-0.045 + [0.05, 0.022, 0.064][i], 0.026 - i * 0.026, 0.009], 1, lit, 1);
    }
    for (let i = 0; i < 2; i++) box(b, [0.026, 0.036, 0.006], [0.048, 0.02 - i * 0.042, 0.009], i ? 0 : 1, lit, 1);
  }
  { // a trophy of twisting printed layers
    const { body: b, lit } = item.trophy;
    box(b, [0.075, 0.02, 0.075], [0, -0.062, 0]);
    box(b, [0.055, 0.012, 0.055], [0, -0.046, 0], 1, lit);
    for (let i = 0; i < 9; i++) {
      const w = 0.022 + 0.022 * Math.abs(Math.sin(i * 0.42 + 0.35)) + i * 0.0012;
      box(b, [w, 0.0105, w], [0, -0.0345 + i * 0.0105, 0], i % 4 === 3 ? 1 : 0, lit).rotation.y = i * 0.2;
    }
    curved(b, new THREE.IcosahedronGeometry(U * 0.019, 3), [0, 0.079, 0], 1, lit);
  }

  // ---- The ball: it wanders, drifts towards what you look at, and leads the calibration
  const ballRadius = U * 0.02;
  const ball = curved(scene, new THREE.SphereGeometry(ballRadius, 48, 32), [0, 0, 0], 1);
  ball.material.uniforms.wake = { value: 1 }; // stays bright while the room sleeps, so there is something to follow
  const dot = new THREE.Mesh(new THREE.CircleGeometry(ballRadius * 0.2, 24), new THREE.MeshBasicMaterial({ color: 0x161616 }));
  dot.visible = false;
  scene.add(dot);

  // ---- This window's own cut edge: four inner walls, as if the screen were a thick board
  const edgeGeometry = new THREE.BufferGeometry();
  edgeGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(72), 3));
  edgeGeometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(72), 3));
  const edge = new THREE.Mesh(edgeGeometry, material(/* glsl */`
    void main() {
      float tone = vNormalL.x > .5 ? .5 : vNormalL.y > .5 ? .12 : vNormalL.y < -.5 ? .78 : .3;
      vec3 c = mix(paper, ink, hatch(vWorld.x + vWorld.y + vWorld.z, 9., tone));
      gl_FragColor = vec4(mix(c, ink, line(vWorld.z + ${REVEAL}., 5.)), 1.);
    }`, {}, { side: THREE.DoubleSide }));
  edge.frustumCulled = false;
  scene.add(edge);
  let edgeKey = '';
  function setEdge(l, r, t, b) {
    const key = `${l},${r},${t},${b}`;
    if (key === edgeKey) return;
    edgeKey = key;
    const pos = [], nor = [], D = -REVEAL;
    const quad = (x1, y1, x2, y2, nx, ny) => {
      pos.push(x1, y1, 0, x2, y2, 0, x2, y2, D, x1, y1, 0, x2, y2, D, x1, y1, D);
      for (let i = 0; i < 6; i++) nor.push(nx, ny, 0);
    };
    quad(l, b, l, t, 1, 0); quad(r, b, r, t, -1, 0);
    quad(l, b, r, b, 0, 1); quad(l, t, r, t, 0, -1);
    edgeGeometry.attributes.position.array.set(pos);
    edgeGeometry.attributes.normal.array.set(nor);
    edgeGeometry.attributes.position.needsUpdate = edgeGeometry.attributes.normal.needsUpdate = true;
  }

  /** Where each object appears on the glass, for this eye position: { id, x, y, r } in room pixels. */
  function onGlass(eye) {
    return items.map(({ id, home, radius }) => {
      const k = eye.z / (eye.z - home.z);
      return { id, x: eye.x + (home.x - eye.x) * k, y: eye.y + (home.y - eye.y) * k, r: radius * k };
    });
  }

  const aim = new THREE.Vector3(), glide = new THREE.Vector3();
  let nightNow = 0;
  /** s: { now, dt, eye, focus, open, night, awake, sends, calibrating, still } */
  function update(s) {
    const ease = (seconds) => 1 - Math.exp(-s.dt / seconds);
    const t = s.still ? 1.2 : (s.now / 1000) % 100000;

    nightNow += ((s.night ? 1 : 0) - nightNow) * ease(0.18);
    if (Math.abs((s.night ? 1 : 0) - nightNow) < 0.002) nightNow = s.night ? 1 : 0;
    shared.paper.value.lerpVectors(DAY.paper, DAY.ink, nightNow);
    shared.ink.value.lerpVectors(DAY.ink, DAY.paper, nightNow);
    shared.wake.value += ((s.awake ? 1 : 0) - shared.wake.value) * ease(0.22);

    items.forEach((it, i) => {
      const on = s.focus === it.id || s.open === it.id;
      it.lit.value += ((on ? 1 : 0) - it.lit.value) * ease(0.15);
      const k = it.lit.value;
      // Turn to face the viewer when noticed, idle gently otherwise.
      const yaw = Math.atan2(s.eye.x - it.home.x, s.eye.z - it.home.z), pitch = -Math.atan2(s.eye.y - it.home.y, s.eye.z - it.home.z);
      let ry = 0.55 * Math.sin(t * 0.35 + i * 1.7) * (1 - k) + yaw * k, rx = 0.12 * Math.sin(t * 0.27 + i) * (1 - k) + pitch * k;
      if (it.id === 'bikes') { ry = -0.55 * (1 - k) + (yaw - Math.PI / 2 + 0.35) * k; rx = 0; it.body.rotation.z = -0.35 * (1 - k); }
      if (it.id === 'trophy') ry = t * 0.5 + k * yaw;
      if (it.id === 'ring') { ry += s.eye.x / s.eye.z * 1.6; rx += -s.eye.y / s.eye.z * 1.6 - 0.15; it.body.rotation.z = -s.eye.x / s.eye.z * 0.8; }
      it.body.rotation.y = ry; it.body.rotation.x = rx;
      it.g.position.copy(it.home);
      it.g.position.z += k * 0.05 * U;
      it.g.position.y += Math.sin(t * 0.8 + i * 2) * 0.004 * U;
      it.g.scale.setScalar(1 + k * 0.14);
    });
    voxels.update(s.dt);

    // One bike on a loop, plus any that visitors send.
    const span = sw * (viewDistance - laneZ * U) / viewDistance * 0.62 + U * 0.1;
    const rides = [s.still ? CYCLE * 0.3 : s.now % (CYCLE * 1.6), ...s.sends.map((at) => s.now - at)];
    bikes.forEach(({ g, seen, wheels }, i) => {
      const k = rides[i] === undefined ? -1 : rides[i] / CYCLE;
      g.visible = k >= 0 && k <= 1;
      if (!g.visible) return;
      const x = -span + k * span * 2;
      g.position.x = x; g.position.z = [0, 0.045, -0.045, 0.02][i] * U;
      wheels.forEach((w) => { w.rotation.z = -x / (U * 0.021); });
      const from = x - (item.bikes.home.x - lane.position.x);
      seen.visible = from > -0.02 * U && from < 0.5 * U;
    });

    // Ball
    const lead = s.calibrating;
    if (lead) aim.set(lead.x, lead.y, 0);
    else {
      const near = items.find((it) => it.id === s.focus);
      const a = t * 0.42;
      if (near) aim.copy(near.home).add(glide.set(Math.cos(t * 1.6) * 0.105 * U, Math.sin(t * 1.6) * 0.03 * U, Math.sin(t * 1.6) * 0.09 * U));
      else aim.set(Math.sin(a) * sw * 0.68, Math.sin(a * 2) * sh * 0.1 + sh * 0.02, -U * 0.75 + Math.cos(a) * U * 0.35);
    }
    if (lead) ball.position.copy(aim); else ball.position.lerp(aim, ease(0.28));
    const size = lead ? Math.min(1, 26 / ballRadius) : 1;
    ball.scale.setScalar(ball.scale.x + (size - ball.scale.x) * ease(0.1));
    dot.visible = !!lead;
    dot.position.set(ball.position.x, ball.position.y, ballRadius * size + 2);
    dot.scale.setScalar(size);
  }

  const css = (v) => `rgb(${v.toArray().map((c) => Math.round(c * 255)).join()})`;
  return { scene, setEdge, onGlass, update, setPortrait: voxels.set, get paper() { return css(shared.paper.value); }, get wake() { return shared.wake.value; }, CYCLE };
}
