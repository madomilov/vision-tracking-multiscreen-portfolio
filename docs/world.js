// The shared room. Units are screen pixels: the glass is z = 0 and the room goes back into negative z.
// (0, 0) is the middle of the monitor, so every browser window draws the same room.
import * as THREE from 'three';

const PAPER = new THREE.Vector3(0xf1, 0xf1, 0xee).divideScalar(255);
const INK = new THREE.Vector3(0x16, 0x16, 0x16).divideScalar(255);
const RED = new THREE.Vector3(0xe3, 0x26, 0x1b).divideScalar(255);
const REVEAL = 150; // how thick the "screen" looks at a window's edges

const common = /* glsl */`
  uniform vec3 paper, ink, base;
  uniform float fogFar;
  varying vec3 vWorld;
  float line(float d, float w) {              // 1 on the line, antialiased, never thinner than a pixel
    float a = fwidth(d); w = max(w, a * .6);
    return (1. - smoothstep(w - a * .5, w + a * .5, d)) ;
  }
  float hatch(float c, float gap, float tone) { // printed lines, fading to flat grey before they shimmer
    float a = fwidth(c) / gap, f = abs(fract(c / gap) - .5) * 2.;
    float l = 1. - smoothstep(tone - a * 2., tone + a * 2., f);
    return mix(l, tone, smoothstep(.22, .5, a));
  }
  vec3 fog(vec3 c) { return mix(c, paper, .9 * smoothstep(0., fogFar, -vWorld.z)); }
`;
const vertex = /* glsl */`
  varying vec3 vWorld, vLocal, vNormalL, vNormalW;
  void main() {
    vLocal = position; vNormalL = normal;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 w = modelMatrix * vec4(position, 1.);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

export function createWorld(sw, sh) {
  const scene = new THREE.Scene();
  const fogFar = { value: sw * 5 };
  const floorY = -sh * 0.85;
  const viewDistance = sw * 1.75; // only used to lay the boxes out as they look from straight ahead

  const material = (fragmentShader, uniforms = {}, extra = {}) => new THREE.ShaderMaterial({
    vertexShader: vertex, fragmentShader: common + fragmentShader,
    uniforms: { paper: { value: PAPER }, ink: { value: INK }, base: { value: PAPER }, fogFar, ...uniforms }, ...extra,
  });

  const solid = (color, half) => material(/* glsl */`
    uniform vec3 halfSize;
    varying vec3 vLocal, vNormalL, vNormalW;
    void main() {
      vec3 n = abs(vNormalL);
      vec2 p = n.x > .5 ? vLocal.zy : n.y > .5 ? vLocal.xz : vLocal.xy;
      vec2 h = n.x > .5 ? halfSize.zy : n.y > .5 ? halfSize.xz : halfSize.xy;
      float light = dot(normalize(vNormalW), normalize(vec3(-.45, .8, .55)));
      float tone = clamp(.62 - light * .75, 0., .8);
      vec3 c = mix(base, ink, hatch(p.x + p.y, 15., tone) * step(.02, tone));
      vec2 e = h - abs(p);
      c = mix(c, ink, max(line(e.x, 3.), line(e.y, 3.)));
      gl_FragColor = vec4(fog(c), 1.);
    }`, { base: { value: color }, halfSize: { value: half } });

  // Shadows and pins tie each floating box to a spot on the floor, which is what makes depth readable.
  const shadowMaterial = (round) => material(/* glsl */`
    varying vec3 vLocal;
    void main() {
      if (${round ? 'length(vLocal.xy) > .5' : 'false'}) discard;
      float s = hatch(vWorld.x + vWorld.z, 26., .5);
      gl_FragColor = vec4(fog(mix(paper, ink, s * .75)), 1.);
    }`);
  const pinMaterial = material(`void main() { gl_FragColor = vec4(fog(ink), 1.); }`);

  const addShadow = (w, d, round = false) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMaterial(round));
    m.rotation.x = -Math.PI / 2;
    m.scale.set(w, d, 1);
    m.position.y = floorY + 3;
    scene.add(m);
    return m;
  };

  // u, v: where the box appears on the monitor (-0.5 to 0.5). z and size: fractions of screen width.
  const addBox = (u, v, z, [w, h, d], color = PAPER, pin = true) => {
    const size = new THREE.Vector3(w, h, d).multiplyScalar(sw);
    const depth = z * sw, spread = (viewDistance - depth) / viewDistance;
    const m = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), solid(color, size.clone().multiplyScalar(.5)));
    m.position.set(u * sw * spread, Math.max(v * sh * spread, floorY + size.y / 2), depth);
    scene.add(m);
    m.userData.shadow = addShadow(size.x, size.z);
    m.userData.shadow.position.x = m.position.x;
    m.userData.shadow.position.z = depth;
    const drop = m.position.y - size.y / 2 - floorY;
    if (pin && drop > 10) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, drop), pinMaterial);
      p.position.set(m.position.x, floorY + drop / 2, depth);
      scene.add(p);
    }
    return m;
  };

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(sw * 14, sw * 8), material(/* glsl */`
    void main() {
      vec2 g = abs(fract(vWorld.xz / ${(sw / 8).toFixed(1)} + .5) - .5) * ${(sw / 8).toFixed(1)};
      float far = smoothstep(0., fogFar, -vWorld.z);
      gl_FragColor = vec4(mix(paper, ink, max(line(g.x, 1.5), line(g.y, 1.5)) * .55 * (1. - far)), 1.);
    }`));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, floorY, -sw * 3.2);
  scene.add(floor);

  addBox(-0.38, 0.16, -0.35, [0.11, 0.11, 0.11]);
  addBox(-0.22, -0.1, -1.1, [0.16, 0.42, 0.16]);
  addBox(-0.05, 0.27, -1.9, [0.34, 0.1, 0.2]);
  addBox(0.19, -0.02, -0.75, [0.09, 0.2, 0.3]);
  addBox(0.38, 0.2, -1.4, [0.2, 0.2, 0.2]);
  addBox(0.4, -0.22, -0.3, [0.13, 0.07, 0.16]);
  addBox(-0.44, -0.05, -2.6, [0.3, 0.9, 0.3]);
  addBox(0.12, 0.05, -3.4, [0.5, 1.3, 0.4]);
  addBox(0.52, 0.0, -3.0, [0.25, 0.8, 0.5]);
  const cube = addBox(0.02, 0.03, -0.45, [0.1, 0.1, 0.1], RED);

  // The ball crosses the whole monitor, passing from one window to the next.
  const radius = sw * 0.032;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), material(/* glsl */`
    varying vec3 vLocal, vNormalW;
    void main() {
      vec3 n = normalize(vNormalW);
      float tone = clamp(.5 - dot(n, normalize(vec3(-.45, .8, .55))) * .75, 0., .8);
      vec3 c = mix(base, ink, hatch(vLocal.x + vLocal.y, 12., tone) * step(.02, tone));
      float rim = dot(n, normalize(cameraPosition - vWorld));
      c = mix(c, ink, 1. - smoothstep(.2, .2 + fwidth(rim), rim));
      gl_FragColor = vec4(fog(c), 1.);
    }`, { base: { value: RED } }));
  scene.add(ball);
  const ballShadow = addShadow(radius * 2, radius * 2, true);

  // This window's own cut edge: four inner walls, as if the screen were a thick board.
  const edgeGeometry = new THREE.BufferGeometry();
  edgeGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(72), 3));
  edgeGeometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(72), 3));
  const edge = new THREE.Mesh(edgeGeometry, material(/* glsl */`
    varying vec3 vNormalL;
    void main() {
      float tone = vNormalL.x > .5 ? .5 : vNormalL.y > .5 ? .12 : vNormalL.y < -.5 ? .78 : .3;
      vec3 c = mix(paper, ink, hatch(vWorld.x + vWorld.y + vWorld.z, 9., tone));
      c = mix(c, ink, line(vWorld.z + ${REVEAL}., 5.));
      gl_FragColor = vec4(c, 1.);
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

  // Driven by the wall clock, so every window shows the same moment.
  function update(ms, still) {
    const t = still ? 1.2 : (ms / 1000) % 100000;
    cube.rotation.set(t * 0.35, t * 0.5, 0);
    const a = t * 0.42;
    ball.position.set(Math.sin(a) * sw * 0.72, Math.sin(a * 2) * sh * 0.12 - sh * 0.12, -sw * 0.62 + Math.cos(a) * sw * 0.5);
    ball.rotation.z = -ball.position.x / radius * 0.4;
    ballShadow.position.x = ball.position.x;
    ballShadow.position.z = ball.position.z;
  }

  return { scene, update, setEdge };
}
