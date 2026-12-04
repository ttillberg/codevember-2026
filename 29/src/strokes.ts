import * as THREE from 'three';
import { EAST_YEAR, GROUND, VANTAGE, type Strokes } from './garden';
import { KIND_COUNT, kindUniforms } from './kinds';
import vertexShader from './stroke.vert.glsl?raw';
import fragmentShader from './stroke.frag.glsl?raw';

function noiseTexture() {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  let a = 1899;
  for (let i = 0; i < data.length; i++) {
    a = (Math.imul(a, 1664525) + 1013904223) | 0;
    data[i] = (a >>> 24) & 255;
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// The garden is cut into regions, each its own instanced mesh, so that:
// - what is outside the view is never sent (three culls each region by its bounding sphere);
// - regions are drawn near to far, and within one the strokes front to back as seen from where he stood:
//   strokes are opaque, so what lies under them is rejected by depth before it is shaded;
// - the ground layer, big strokes that are almost wholly painted over, is drawn last of all.
const CELL = 3; // metres, round the pond
const MID_CELL = 8; // on the way to the house, where the strokes are few and large
const FAR_CELL = 60; // for the sky
const FADE = 55; // metres: how far off the small strokes round the pond are still drawn
const LOD = [8, 24];
// The east of the pond is painted in big marks, and the trees of it nearest his pond screen its back from the
// far end of the water: those are never faded out with the small ones (a stroke of the east carries its year)
const EAST = Math.fround(EAST_YEAR);
const isEast = (s: { size: Float32Array }, i: number) => s.size[i * 3 + 2] === EAST; // metres past a region's edge: twelve segments to a bent stroke nearer than the first, four to the second, two beyond

/** Once an attribute is on the GPU its array is not needed again (nothing reads it back, nothing changes it). */
function letGo(this: { array: ArrayLike<number> | null }) {
  this.array = null;
}

/** The strokes of the garden: instanced quads, opaque, depth-tested, one mesh per region. */
export function strokeMeshes(s: Strokes, vantage: THREE.Vector3) {
  // his view, as a camera: it lays the weave of his canvas into the garden
  const easel = new THREE.PerspectiveCamera(VANTAGE.fov, VANTAGE.aspect, 0.1, 200);
  easel.rotation.order = 'YXZ';
  easel.position.copy(vantage);
  easel.rotation.set(THREE.MathUtils.degToRad(VANTAGE.pitch), 0, 0);
  easel.updateMatrixWorld();
  const canvasMatrix = new THREE.Matrix4().multiplyMatrices(easel.projectionMatrix, easel.matrixWorldInverse);

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms: { uTime: { value: 0 }, uYear: { value: 0 }, uIn: { value: 0 }, uAhead: { value: 1 }, uStir: { value: 1 }, uStirAmount: { value: 0.09 }, uStirSpeed: { value: 0.7 }, uStirWave: { value: 1 }, uStirCount: { value: 1 }, uScramble: { value: 0 }, uVantage: { value: vantage }, uNoise: { value: noiseTexture() }, uCanvas: { value: canvasMatrix }, uThreads: { value: 560 }, uSmudge: { value: 2 }, uNear: { value: 0.08 }, uSize: { value: 1.16 }, uSway: { value: 1.43 }, uTrace: { value: 0 }, uLumpAmount: { value: 0.52 }, ...kindUniforms(),
      // the frame before, for the water to reflect (main.ts, smudge.ts keep): off until there is one
      uReflect: { value: 0 }, uLastColor: { value: null as THREE.Texture | null }, uLastGroup: { value: null as THREE.Texture | null }, uLastView: { value: new THREE.Matrix4() }, uLastProjection: { value: new THREE.Matrix4() }, uKindOf: { value: null as THREE.Texture | null } },
    defines: { KINDS: KIND_COUNT }, // (set by eye at the house in ?debug) // (the near cap, size and sway set by eye in ?debug)
    depthFunc: THREE.LessDepth, // of two strokes at one depth (the water is flat) the first drawn stays, the other is not shaded
    side: THREE.DoubleSide,
    alphaToCoverage: true, // the soft edge of a stroke, without blending and without sorting
  });

  // which region each stroke is in (a number for a key: a string made and looked up per stroke was most of
  // the time this takes)
  const n = s.count;
  const region = new Int32Array(n);
  const ids = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const x = s.pos[i * 3], y = s.pos[i * 3 + 1], z = s.pos[i * 3 + 2];
    const kind = y > 16 ? 2 : Math.hypot(x, z - 4) < 22 && !isEast(s, i) ? 0 : 1, c = [CELL, MID_CELL, FAR_CELL][kind];
    const ground = s.params[i * 4 + 1] === GROUND ? 1 : 0;
    const bent = s.bend[i * 3] || s.bend[i * 3 + 1] || s.bend[i * 3 + 2] ? 1 : 0;
    // (each cell index well inside ±512: the garden is a few hundred metres across)
    const key = ((((ground * 2 + bent) * 3 + kind) * 1024 + Math.floor(x / c) + 512) * 1024 + Math.floor(y / c) + 512) * 1024 + Math.floor(z / c) + 512;
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    region[i] = id;
  }
  // by region, and within one front to back as he saw it: the depth the vertex shader gives a stroke
  // from the vantage point, with the step toward the eye that each layer gets (0.0004 in clip space)
  const depth = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = s.pos[i * 3] - vantage.x, y = s.pos[i * 3 + 1] - vantage.y, z = s.pos[i * 3 + 2] - vantage.z;
    const d = Math.max(0.05, Math.sqrt(x * x + y * y + z * z));
    depth[i] = -0.1 / d - 0.0004 * s.params[i * 4 + 1];
  }
  // (by region with a count, which keeps the order of the strokes within each; then each region by depth.
  // The same order as one sort by both, in a fraction of the time)
  const regions = ids.size, first = new Int32Array(regions + 1);
  for (let i = 0; i < n; i++) first[region[i] + 1]++;
  for (let r = 0; r < regions; r++) first[r + 1] += first[r];
  const order = new Uint32Array(n), fill = first.slice(0, regions);
  for (let i = 0; i < n; i++) order[fill[region[i]]++] = i;
  for (let r = 0; r < regions; r++) order.subarray(first[r], first[r + 1]).sort((a, b) => depth[a] - depth[b]);
  // the group and the kind in one number: group + 8192 × kind (stroke.vert.glsl takes them apart)
  const packed = new Float32Array(n);
  for (let i = 0; i < n; i++) packed[i] = s.group[i] + 8192 * s.kind[i];
  const sorted = (src: Float32Array, k: number) => {
    const out = new Float32Array(n * k);
    for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) out[i * k + j] = src[order[i] * k + j];
    return out;
  };
  const data = { iPos: sorted(s.pos, 3), iTan: sorted(s.tan, 3), iCol: sorted(s.col, 3), iCol2: sorted(s.col2, 3), iSize: sorted(s.size, 3), iParams: sorted(s.params, 4), iBend: sorted(s.bend, 3), iGroup: sorted(packed, 1) };
  const width: Record<keyof typeof data, number> = { iPos: 3, iTan: 3, iCol: 3, iCol2: 3, iSize: 3, iParams: 4, iBend: 3, iGroup: 1 };

  const quad = new THREE.PlaneGeometry(2, 2);
  // A bent stroke is a strip of segments along its length, so that it can follow its curve: twelve close
  // up, four a little way off, two far off. Each bent region has a mesh for each, sharing its strokes (they
  // go to the GPU once), and the one for how far off it is is drawn. The bent strokes were nine in ten of
  // all that was sent to the GPU, and the frame cost as much at a quarter of the pixels.
  const strips = [new THREE.PlaneGeometry(2, 2, 12, 1), new THREE.PlaneGeometry(2, 2, 4, 1), new THREE.PlaneGeometry(2, 2, 2, 1)];
  const small: { mesh: THREE.Mesh; at: THREE.Vector3 }[] = [];
  const lods: { meshes: THREE.Mesh[]; at: THREE.Vector3; radius: number; small: boolean }[] = [];
  const group = new THREE.Group();
  for (let start = 0; start < n; ) {
    const id = region[order[start]];
    let end = start;
    while (end < n && region[order[end]] === id) end++;
    const attributes: [string, THREE.InstancedBufferAttribute][] = [];
    for (const name of Object.keys(data) as (keyof typeof data)[]) {
      const k = width[name];
      // once on the GPU the numbers are let go of: the whole garden is a hundred megabytes of them
      attributes.push([name, new THREE.InstancedBufferAttribute(data[name].subarray(start * k, end * k), k).onUpload(letGo)]);
    }
    // its bounds, with room for the strokes themselves and for how far they stray late
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    for (let i = start; i < end; i++) box.expandByPoint(p.fromArray(data.iPos, i * 3));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    p.fromArray(data.iPos, start * 3);
    const k0 = order[start];
    const east = isEast(s, k0);
    sphere.radius += p.y > 16 ? 12 : Math.hypot(p.x, p.z - 4) < 22 && !east ? 1 : 3;
    const bent = s.bend[k0 * 3] || s.bend[k0 * 3 + 1] || s.bend[k0 * 3 + 2];
    const ground = data.iParams[start * 4 + 1] === GROUND;
    // round the pond the strokes are small and many: from up by the house they are a few pixels of the
    // view, behind two walls and a row of trees. Past this distance only their ground is drawn.
    const isSmall = !ground && !east && p.y <= 16 && Math.hypot(p.x, p.z - 4) < 22;
    const meshes = (bent ? strips : [quad]).map((shape) => {
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = shape.index;
      geo.setAttribute('position', shape.getAttribute('position'));
      for (const [name, attribute] of attributes) geo.setAttribute(name, attribute);
      geo.instanceCount = end - start;
      geo.boundingSphere = sphere;
      const mesh = new THREE.Mesh(geo, material);
      mesh.renderOrder = ground ? 1 : 0; // the ground last
      group.add(mesh);
      return mesh;
    });
    if (bent) lods.push({ meshes, at: sphere.center, radius: sphere.radius, small: isSmall });
    else if (isSmall) small.push({ mesh: meshes[0], at: sphere.center });
    start = end;
  }
  /** Leave out what is too far off to be made out, and draw the bent strokes as finely as they are seen. Call once a frame, before drawing. */
  const cull = (eye: THREE.Vector3) => {
    for (const s of small) s.mesh.visible = s.at.distanceToSquared(eye) < FADE * FADE;
    for (const l of lods) {
      const d = l.at.distanceTo(eye);
      const level = l.small && d > FADE ? -1 : d - l.radius < LOD[0] ? 0 : d - l.radius < LOD[1] ? 1 : 2;
      for (let i = 0; i < 3; i++) l.meshes[i].visible = i === level;
    }
  };
  return { group, uniforms: material.uniforms, regions: ids.size, count: n, cull };
}
