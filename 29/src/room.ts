import * as THREE from 'three';
import { VANTAGE } from './garden';
import vertexShader from './room.vert.glsl?raw';
import fragmentShader from './room.frag.glsl?raw';

// The canvas hangs where the picture plane of his view is. The garden is built in the coordinates of
// the place where he stood, and the room is put round that: stand where the canvas fills his angle of
// view and the garden behind it is at its true size, 1 : 1.
const rad = THREE.MathUtils.degToRad;
export const CANVAS_H = 0.813; // metres; the real canvas is 81.3 × 101.6 cm
export const CANVAS_W = CANVAS_H * VANTAGE.aspect;
const reach = CANVAS_H / 2 / Math.tan(rad(VANTAGE.fov / 2)); // from his eye to the canvas, 1.67 m
/**
 * The centre of the canvas. Hung at the height of your eye, so that when it fills your screen its middle is
 * the middle of what you see, and the move in starts from what was on the screen (main.ts, MORPH). (?vantage: where his picture
 * plane was: he looked down at it, his eye 30 cm above.)
 */
/** The centre of his picture plane: in front of his eye, down his gaze. */
export const HIS_C = new THREE.Vector3(VANTAGE.eye[0], VANTAGE.eye[1] + Math.sin(rad(VANTAGE.pitch)) * reach, VANTAGE.eye[2] - Math.cos(rad(VANTAGE.pitch)) * reach);
export const CANVAS_C = new THREE.Vector3(HIS_C.x, new URLSearchParams(location.search).has('vantage') ? HIS_C.y : VANTAGE.eye[1], HIS_C.z);

// The room: a gallery with a laylight. The garden's ground is 20 cm above its floor, so that the eye,
// which stays at his height, is at 1.7 m here, and the canvas hangs with its centre there too (?vantage: 1.4 m).
const FLOOR = -0.2;
const HEIGHT = 4.8;
const HALF_W = 4.6;
const DEPTH = 11;
const WALL_Z = CANVAS_C.z - 0.03; // the canvas stands 3 cm off the wall, on its stretcher
export const ROOM = { min: new THREE.Vector3(-HALF_W, FLOOR, WALL_Z), max: new THREE.Vector3(HALF_W, FLOOR + HEIGHT, WALL_Z + DEPTH) };
const FRAME_W = 0.128;

/** Flat quads, facing the way their corners turn (counter-clockwise seen from the front). */
class Quads {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  prof: number[] = [];
  tan: number[] = [];
  idx: number[] = [];
  vertex(p: THREE.Vector3, n: THREE.Vector3, u = 0, v = 0, prof: [number, number] = [0, 0], tan?: THREE.Vector3) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.prof.push(...prof);
    this.tan.push(tan?.x ?? 1, tan?.y ?? 0, tan?.z ?? 0);
    return this.pos.length / 3 - 1;
  }
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a)).normalize();
    const i = this.vertex(a, n, 0, 0);
    this.vertex(b, n, 1, 0);
    this.vertex(c, n, 1, 1);
    this.vertex(d, n, 0, 1);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aProf', new THREE.Float32BufferAttribute(this.prof, 2));
    g.setAttribute('aTan', new THREE.Float32BufferAttribute(this.tan, 3));
    g.setIndex(this.idx);
    return g;
  }
}
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function shell() {
  const q = new Quads();
  const a = ROOM.min, b = ROOM.max;
  q.quad(v(a.x, a.y, b.z), v(b.x, a.y, b.z), v(b.x, a.y, a.z), v(a.x, a.y, a.z)); // floor
  q.quad(v(a.x, b.y, a.z), v(b.x, b.y, a.z), v(b.x, b.y, b.z), v(a.x, b.y, b.z)); // ceiling
  q.quad(v(a.x, a.y, a.z), v(b.x, a.y, a.z), v(b.x, b.y, a.z), v(a.x, b.y, a.z)); // his wall
  q.quad(v(b.x, a.y, b.z), v(a.x, a.y, b.z), v(a.x, b.y, b.z), v(b.x, b.y, b.z)); // the wall behind you
  q.quad(v(a.x, a.y, b.z), v(a.x, a.y, a.z), v(a.x, b.y, a.z), v(a.x, b.y, b.z)); // left
  q.quad(v(b.x, a.y, a.z), v(b.x, a.y, b.z), v(b.x, b.y, b.z), v(b.x, b.y, a.z)); // right
  return q.geometry();
}

function skirting() {
  const q = new Quads();
  const a = ROOM.min, b = ROOM.max, h = 0.14, t = 0.018;
  // along each wall: a face and a top
  const run = (p0: THREE.Vector3, p1: THREE.Vector3, inward: THREE.Vector3) => {
    const o = inward.clone().multiplyScalar(t), up = v(0, h, 0);
    q.quad(p0.clone().add(o), p1.clone().add(o), p1.clone().add(o).add(up), p0.clone().add(o).add(up));
    q.quad(p0.clone().add(o).add(up), p1.clone().add(o).add(up), p1.clone().add(up), p0.clone().add(up));
  };
  run(v(a.x, a.y, a.z), v(b.x, a.y, a.z), v(0, 0, 1));
  run(v(b.x, a.y, b.z), v(a.x, a.y, b.z), v(0, 0, -1));
  run(v(a.x, a.y, b.z), v(a.x, a.y, a.z), v(1, 0, 0));
  run(v(b.x, a.y, a.z), v(b.x, a.y, b.z), v(-1, 0, 0));
  return q.geometry();
}

// The frame: a moulding swept round the canvas, mitred. Out from the edge of the canvas, and up off its face.
const MOULDING: [number, number][] = [
  [-0.010, 0.0], [-0.010, 0.007], [-0.006, 0.014], [0.002, 0.019], [0.010, 0.019], [0.017, 0.015], // the sight edge and its bead
  [0.026, 0.016], [0.036, 0.021], [0.048, 0.030], [0.060, 0.042], [0.072, 0.055], [0.083, 0.066], // the hollow
  [0.093, 0.073], [0.102, 0.076], [0.111, 0.074], [0.119, 0.067], [0.125, 0.056], [FRAME_W, 0.042], // the crest
  [FRAME_W, -0.03], // and back to the wall
];

function frame() {
  const q = new Quads();
  const hw = CANVAS_W / 2, hh = CANVAS_H / 2, z = v(0, 0, 1);
  const corners = [v(-hw, -hh, 0), v(hw, -hh, 0), v(hw, hh, 0), v(-hw, hh, 0)];
  // how far round the moulding each point is, 0…1
  const arc = [0];
  for (let i = 1; i < MOULDING.length; i++) arc.push(arc[i - 1] + Math.hypot(MOULDING[i][0] - MOULDING[i - 1][0], MOULDING[i][1] - MOULDING[i - 1][1]));
  const faces = MOULDING.slice(1).map((m, i) => {
    const d = m[0] - MOULDING[i][0], h = m[1] - MOULDING[i][1], l = Math.hypot(d, h);
    return [-h / l, d / l]; // the face's normal, out along the side's outward direction and up off the canvas
  });
  for (let s = 0; s < 4; s++) {
    const A = corners[s], B = corners[(s + 1) % 4];
    const t = new THREE.Vector3().subVectors(B, A).normalize();
    const out = v(t.y, -t.x, 0);
    const length = A.distanceTo(B);
    const at = (end: number, m: [number, number]) =>
      (end ? B : A).clone().addScaledVector(out, m[0]).addScaledVector(t, end ? m[0] : -m[0]).addScaledVector(z, m[1]).add(CANVAS_C);
    for (let i = 0; i < faces.length; i++) {
      // round where the moulding is round, creased where it turns hard
      const normal = (j: number) => {
        const f = faces[i], g = faces[j < 0 || j >= faces.length ? i : j];
        const smooth = f[0] * g[0] + f[1] * g[1] > 0.55;
        const x = smooth ? f[0] + g[0] : f[0], y = smooth ? f[1] + g[1] : f[1];
        return out.clone().multiplyScalar(x).addScaledVector(z, y).normalize();
      };
      const n0 = normal(i - 1), n1 = normal(i + 1);
      const m0 = MOULDING[i], m1 = MOULDING[i + 1];
      const a0 = arc[i] / arc[arc.length - 1], a1 = arc[i + 1] / arc[arc.length - 1];
      const k = q.vertex(at(0, m0), n0, 0, 0, [a0, -m0[0]], t);
      q.vertex(at(0, m1), n1, 0, 0, [a1, -m1[0]], t);
      q.vertex(at(1, m1), n1, 0, 0, [a1, length + m1[0]], t);
      q.vertex(at(1, m0), n0, 0, 0, [a0, length + m0[0]], t);
      q.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
  }
  return q.geometry();
}

function canvasQuad() {
  const q = new Quads();
  const hw = CANVAS_W / 2, hh = CANVAS_H / 2, c = CANVAS_C;
  q.quad(v(c.x - hw, c.y - hh, c.z), v(c.x + hw, c.y - hh, c.z), v(c.x + hw, c.y + hh, c.z), v(c.x - hw, c.y + hh, c.z));
  return q.geometry();
}

// a bench to look at it from: a block, in the middle of the floor
export const BENCH = { x: 0, z: WALL_Z + 6.7, hx: 0.9, hz: 0.26, h: 0.46 };
function bench() {
  const q = new Quads();
  const { x, z, hx, hz, h } = BENCH, y0 = FLOOR, y1 = FLOOR + h;
  q.quad(v(x - hx, y1, z + hz), v(x + hx, y1, z + hz), v(x + hx, y1, z - hz), v(x - hx, y1, z - hz)); // top
  q.quad(v(x - hx, y0, z + hz), v(x + hx, y0, z + hz), v(x + hx, y1, z + hz), v(x - hx, y1, z + hz));
  q.quad(v(x + hx, y0, z - hz), v(x - hx, y0, z - hz), v(x - hx, y1, z - hz), v(x + hx, y1, z - hz));
  q.quad(v(x - hx, y0, z - hz), v(x - hx, y0, z + hz), v(x - hx, y1, z + hz), v(x - hx, y1, z - hz));
  q.quad(v(x + hx, y0, z + hz), v(x + hx, y0, z - hz), v(x + hx, y1, z - hz), v(x + hx, y1, z + hz));
  return q.geometry();
}

// the label on the wall beside it
const LABEL = { w: 0.2, h: 0.13 };
function label() {
  const q = new Quads();
  const x = CANVAS_C.x + CANVAS_W / 2 + FRAME_W + 0.3, y = CANVAS_C.y - 0.12, z = WALL_Z + 0.004;
  q.quad(v(x, y, z), v(x + LABEL.w, y, z), v(x + LABEL.w, y + LABEL.h, z), v(x, y + LABEL.h, z));
  return q.geometry();
}
function labelTexture() {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 520;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e9e6de';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#1c1c1c';
  g.font = '600 46px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
  g.fillText('Claude Monet', 60, 110);
  g.font = '400 30px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
  g.fillText('French, 1840–1926', 60, 158);
  g.font = 'italic 600 40px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
  g.fillText('The Japanese Footbridge', 60, 260);
  g.font = '400 30px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
  g.fillText('1899', 60, 308);
  g.fillText('oil on canvas', 60, 350);
  g.fillStyle = '#6a6a66';
  g.font = '400 24px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
  g.fillText('National Gallery of Art, Washington', 60, 440);
  g.fillText('Gift of Victoria Nebeker Coberly', 60, 474);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---- the light of the room, as in room.frag.glsl (light, rectFF, sphereFF): the same formula, run once
// here for a grid of points on each of the six faces, so that the shader reads it instead of working it out.

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
function sphereFF(cosT: number, s2: number) {
  s2 = Math.min(Math.max(s2, 1e-6), 0.9999);
  if (cosT * cosT > s2) return s2 * Math.max(cosT, 0);
  const sinT = Math.sqrt(Math.max(1e-6, 1 - cosT * cosT));
  const x = Math.sqrt(1 / s2 - 1);
  const y = Math.min(1, Math.max(-1, (-x * cosT) / sinT));
  const sy = sinT * Math.sqrt(1 - y * y);
  return ((cosT * Math.acos(y) - x * sy) * s2 + Math.atan(sy / x)) / Math.PI;
}
/** the form factor of a rectangle in a plane of constant y (centre c, half sizes hx, hz) at p, n */
function rectFF(p: V, n: V, c: V, hx: number, hz: number) {
  const k = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => unit(sub([c[0] + a * hx, c[1], c[2] + b * hz], p)));
  let F: V = [0, 0, 0];
  for (let i = 0; i < 4; i++) {
    const a = k[i], b = k[(i + 1) % 4];
    const d = Math.min(0.9999, Math.max(-0.9999, dot(a, b)));
    const w = Math.acos(d) / Math.sqrt(1 - d * d), x = cross(a, b);
    F = [F[0] + x[0] * w, F[1] + x[1] * w, F[2] + x[2] * w];
  }
  F = [F[0] / (2 * Math.PI), F[1] / (2 * Math.PI), F[2] / (2 * Math.PI)];
  const len = Math.hypot(F[0], F[1], F[2]);
  if (len < 1e-5) return 0;
  if (dot(F, sub(c, p)) < 0) F = [-F[0], -F[1], -F[2]];
  return sphereFF(dot(n, F) / len, len);
}

function bakeLight(L: { sky: THREE.Vector3; ceil: THREE.Vector3; floor: THREE.Vector3; wall: THREE.Vector3 }, skyC: THREE.Vector3, skyHalf: THREE.Vector2) {
  const N = 64, a = ROOM.min, b = ROOM.max;
  const mid: V = [(a.x + b.x) / 2, 0, (a.z + b.z) / 2], hx = (b.x - a.x) / 2, hz = (b.z - a.z) / 2;
  const light = (p: V, n: V) => {
    let sky = 0, ceil = 0, flo = 0;
    if (p[1] < b.y - 0.02) {
      sky = rectFF(p, n, [skyC.x, skyC.y, skyC.z], skyHalf.x, skyHalf.y);
      ceil = Math.max(sky, rectFF(p, n, [mid[0], b.y, mid[2]], hx, hz));
    }
    if (p[1] > a.y + 0.02) flo = rectFF(p, n, [mid[0], a.y, mid[2]], hx, hz);
    const walls = Math.max(0, 1 - ceil - flo);
    return [0, 1, 2].map((i) => L.sky.getComponent(i) * sky + L.ceil.getComponent(i) * (ceil - sky) + L.floor.getComponent(i) * flo + L.wall.getComponent(i) * walls);
  };
  // the faces, in the order the shader asks for them; each point a hair in from the edge of its face
  const at = (t: number, lo: number, hi: number) => lo + Math.min(Math.max(t, 0.004), 0.996) * (hi - lo);
  const faces: [(u: number, w: number) => V, V][] = [
    [(u, w) => [at(u, a.x, b.x), a.y, at(w, a.z, b.z)], [0, 1, 0]],
    [(u, w) => [at(u, a.x, b.x), b.y, at(w, a.z, b.z)], [0, -1, 0]],
    [(u, w) => [at(u, a.x, b.x), at(w, a.y, b.y), a.z], [0, 0, 1]],
    [(u, w) => [at(u, a.x, b.x), at(w, a.y, b.y), b.z], [0, 0, -1]],
    [(u, w) => [a.x, at(w, a.y, b.y), at(u, a.z, b.z)], [1, 0, 0]],
    [(u, w) => [b.x, at(w, a.y, b.y), at(u, a.z, b.z)], [-1, 0, 0]],
  ];
  const data = new Uint16Array(N * N * 6 * 4);
  faces.forEach(([point, n], f) => {
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const c = light(point(i / (N - 1), j / (N - 1)), n);
      const o = ((f * N + j) * N + i) * 4;
      for (let k = 0; k < 3; k++) data[o + k] = THREE.DataUtils.toHalfFloat(c[k]);
      data[o + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  });
  const t = new THREE.DataTexture(data, N, N * 6, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** The gallery, and the canvas in it. `photo` is the canvas as photographed, `noise` the strokes' noise. */
export function buildRoom(photo: THREE.Texture, noise: THREE.Texture) {
  // What each surface gives back, on average. The laylight sends L; a floor under it gets about a third
  // of its hemisphere filled, the walls an eighth; then one more bounce off each other.
  // The walls are the grey the Musée d'Orsay repainted its Impressionist rooms in 2011: dark, a little
  // violet, so that the pictures are the lightest things in the room.
  const sky = new THREE.Vector3(5.2, 5.05, 4.8);
  const wallAlbedo = new THREE.Vector3(0.150, 0.142, 0.158);
  const floorAlbedo = new THREE.Vector3(0.205, 0.118, 0.058);
  const floorL = sky.clone().multiply(floorAlbedo).multiplyScalar(0.33 + 0.07);
  const wallL = sky.clone().multiply(wallAlbedo).multiplyScalar(0.13).add(floorL.clone().multiply(wallAlbedo).multiplyScalar(0.3));
  const ceilL = floorL.clone().multiplyScalar(0.4).add(wallL.clone().multiplyScalar(0.6)).multiplyScalar(0.8);

  const skyC = new THREE.Vector3(0, ROOM.max.y, (ROOM.min.z + ROOM.max.z) / 2), skyHalf = new THREE.Vector2(2.3, 3.6);
  const shared = {
    uRoomMin: { value: ROOM.min },
    uRoomMax: { value: ROOM.max },
    uSkyC: { value: skyC },
    uSkyHalf: { value: skyHalf },
    uBaked: { value: bakeLight({ sky, ceil: ceilL, floor: floorL, wall: wallL }, skyC, skyHalf) },
    uSkyL: { value: sky },
    uCeilL: { value: ceilL },
    uFloorL: { value: floorL },
    uWallL: { value: wallL },
    uWallAlbedo: { value: wallAlbedo },
    uCanvasC: { value: CANVAS_C },
    uCanvasHalf: { value: new THREE.Vector2(CANVAS_W / 2, CANVAS_H / 2) },
    uFrameHalf: { value: new THREE.Vector2(CANVAS_W / 2 + FRAME_W, CANVAS_H / 2 + FRAME_W) },
    uBench: { value: new THREE.Vector4(BENCH.x, BENCH.z, BENCH.hx, BENCH.hz) },
    uPhoto: { value: photo },
    uGarden: { value: photo as THREE.Texture },
    uLabel: { value: labelTexture() },
    uNoise: { value: noise },
    uThrough: { value: 0 },
    uEye: { value: new THREE.Vector3() },
    uFade: { value: 0 },
    uOpen: { value: 0 },
  };
  const material = (kind: number) => {
    return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { ...shared, uKind: { value: kind } } });
  };
  const group = new THREE.Group();
  const add = (geometry: THREE.BufferGeometry, kind: number) => {
    const mesh = new THREE.Mesh(geometry, material(kind));
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  add(shell(), 0);
  add(skirting(), 1);
  add(frame(), 2);
  const canvas = add(canvasQuad(), 3);
  add(label(), 4);
  add(bench(), 5);
  return { group, canvas, uniforms: shared };
}

/**
 * The canvas you came through, seen from the garden: no wall round it. It hangs in the air where it hung, in a
 * narrow frame of old gilding, where his canvas stood on its easel. From the pond the gallery is in it, and you
 * walk back in through it (main.ts); from behind, where he stood, it is his picture, the museum's photograph of
 * it, in front of what it is of. It writes no thing for the smudge pass.
 */
export function floatingFrame(noise: THREE.Texture, photo: THREE.Texture) {
  const hw = CANVAS_W / 2, hh = CANVAS_H / 2, F = 0.065, D = 0.045;
  const group = new THREE.Group();
  const material = (face: 0 | 1) => new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uNoise: { value: noise }, uPhoto: { value: photo } },
    vertexShader: /* glsl */ `
      out vec3 vWorld;
      out vec3 vNormal;
      out vec2 vUv;
      void main() {
        vUv = uv;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise, uPhoto;
      in vec3 vWorld;
      in vec3 vNormal;
      in vec2 vUv;
      layout(location = 0) out vec4 outColor;
      layout(location = 1) out vec4 outGroup;
      void main() {
        vec3 c;
        if (${face} == 1) {
          // the picture, as it is in the photograph
          c = pow(texture(uPhoto, vUv).rgb, vec3(1.0 / 2.2));
        } else {
          // the gilding, worn: gold, the bole showing red-brown where it is rubbed, darker in the hollows,
          // the light from above on the top of each bar
          vec2 w = vWorld.xy + vWorld.zz;
          float wear = texture(uNoise, w * 0.9).r * 0.7 + texture(uNoise, w * 2.3 + 0.3).g * 0.3;
          c = mix(vec3(0.74, 0.58, 0.3), vec3(0.55, 0.4, 0.2), smoothstep(0.3, 0.7, wear));
          c = mix(c, vec3(0.45, 0.24, 0.15), 0.6 * smoothstep(0.74, 0.86, wear));
          c *= 0.82 + 0.28 * max(vNormal.y, 0.0) + 0.06 * (texture(uNoise, w * 9.0).b - 0.5);
          // the inner edge, toward the canvas, in shadow
          float inner = max(abs(vWorld.x - ${CANVAS_C.x.toFixed(3)}) - ${hw.toFixed(3)}, abs(vWorld.y - ${CANVAS_C.y.toFixed(3)}) - ${hh.toFixed(3)});
          c *= 0.7 + 0.3 * smoothstep(0.0, 0.03, inner);
        }
        outColor = vec4(c, 1.0);
        outGroup = vec4(0.0);
      }`,
  });
  const gilt = material(0);
  // the four bars of the frame, with a little depth: edge on it is still a line of gold
  for (const [x, y, w, h] of [[0, hh + F / 2, 2 * (hw + F), F], [0, -hh - F / 2, 2 * (hw + F), F], [hw + F / 2, 0, F, 2 * hh], [-hw - F / 2, 0, F, 2 * hh]]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, D), gilt);
    bar.position.set(CANVAS_C.x + x, CANVAS_C.y + y, CANVAS_C.z + D / 2 - 0.02);
    group.add(bar);
  }
  // the picture, toward where he stood (from the pond it is not drawn: there it is the way into the gallery)
  const face = new THREE.Mesh(new THREE.PlaneGeometry(CANVAS_W, CANVAS_H), material(1));
  face.position.set(CANVAS_C.x, CANVAS_C.y, CANVAS_C.z + 0.005);
  group.add(face);
  return group;
}
