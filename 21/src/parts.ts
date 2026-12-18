import * as T from 'three';
import { toCreasedNormals, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

let seed = 21;
export const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
export const tau = Math.PI * 2;

// Tileable layers of grit, from broad patches of oxidation down to pinholes.
function grit() {
  const size = 512;
  const pixels = new Float32Array(size * size);
  for (let n = 4; n <= size; n *= 2) {
    const grid = Float32Array.from({ length: n * n }, () => random() - 0.5);
    const at = (x: number, y: number) => grid[(x % n) + n * (y % n)];
    for (let i = 0; i < pixels.length; i++) {
      const x = ((i % size) * n) / size,
        y = (Math.floor(i / size) * n) / size;
      const a = Math.floor(x),
        b = Math.floor(y);
      const row = (j: number) => T.MathUtils.lerp(at(a, j), at(a + 1, j), x - a);
      pixels[i] += T.MathUtils.lerp(row(b), row(b + 1), y - b) * 0.27;
    }
  }
  const data = Uint8Array.from(pixels, (p) => T.MathUtils.clamp((p + 0.5) * 255, 0, 255));
  const map = new T.DataTexture(data, size, size, T.RedFormat);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.generateMipmaps = map.needsUpdate = true;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  return map;
}
export const noise = grit();

function metal(color: number, grainStrength: number, oil = 0, oxidation = 0) {
  const m = new T.MeshStandardMaterial({ color, metalness: 0.88, roughness: 0.29 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.grit = { value: noise };
    shader.uniforms.finish = { value: new T.Vector3(grainStrength, oil, oxidation) };
    const varyings = 'varying vec3 localPos, localNormal;\n';
    shader.vertexShader =
      'attribute float wearSeed;\n' +
      varyings +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      localPos = position + fract(wearSeed * vec3(13.13, 37.27, 71.53));
      localNormal = normal;`,
      );
    // Triplanar coordinates stay fixed to the part as it moves. Weight by
    // surface orientation so no face sees the grain projected edge-on.
    shader.fragmentShader =
      varyings +
      `
      uniform sampler2D grit;
      uniform vec3 finish;
      float metalNoise(vec3 p, vec3 weights) {
        vec3 samples = vec3(
          texture2D(grit, p.zy + vec2(.37,.13)).r,
          texture2D(grit, p.xz + vec2(.17,.61)).r,
          texture2D(grit, p.xy).r
        );
        return .5 + dot(samples - .5, weights);
      }
    ` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
        vec3 w = localNormal * localNormal;
        // Preserve the contrast of independent samples across the blend.
        vec3 weights = normalize(w*w);
        float stain = metalNoise(localPos*.78, weights);
        float grain = metalNoise(localPos*3.2, weights);
        float oil = finish.y * smoothstep(.56,.76,stain*.88+grain*.15);
        float rust = finish.z * smoothstep(.63,.78,stain*.78+grain*.32);
        diffuseColor.rgb *= 1. + finish.x*(grain-.5);
        diffuseColor.rgb *= mix(vec3(1.), vec3(.83,.80,.74), oil);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.25,.095,.032)*grain,rust);
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
        #include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor+.52*finish.x*(grain-.5)-.085*oil+.42*rust,.19,.95);
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        #include <normal_fragment_maps>
        normal = normalize(normal + vec3(dFdx(grain),dFdy(grain),0.)*.15*finish.x);
      `,
        );
  };
  return m;
}
export const zinc = metal(0xccc8c2, 1),
  iron = metal(0x605c57, 0.36),
  tin = metal(0xb9a797, 0.84);
const plain = metal(0xb2b4b5, 0.19),
  oiled = metal(0x9e9a93, 0.34, 1),
  rusty = metal(0x716054, 0.8, 0, 1);

// Pick once per part, independently of the warehouse noise and texture offsets.
let finishSeed = 317;
function finishRandom() {
  finishSeed = (finishSeed * 48271) % 2147483647;
  return finishSeed / 2147483647;
}
export function threadFinish() {
  return finishRandom() < 0.085 ? rusty : iron;
}

const dark = new T.MeshStandardMaterial({ color: 0x040201, roughness: 0.74 });
type Parent = T.Object3D;
export function group(p: Parent, x = 0, y = 0, z = 0) {
  const g = new T.Group();
  p.add(g);
  g.position.set(x, y, z);
  return g;
}
let partIndex = 0;
export function mesh(p: Parent, geo: T.BufferGeometry, mat: T.Material) {
  if (mat !== dark) {
    // Separate wear patterns without changing the seeded warehouse layout.
    const id = (++partIndex * 97) % 256;
    const values = new Uint8Array(geo.getAttribute('position').count).fill(id);
    geo.setAttribute('wearSeed', new T.BufferAttribute(values, 1, true));
  }
  const m = new T.Mesh(geo, mat);
  p.add(m);
  return m;
}
function plate(p: Parent, s: T.Shape, d: number, mat: T.Material, b: number) {
  const geo = new T.ExtrudeGeometry(s, {
    depth: d - 2 * b,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: d > 0.1 ? 6 : 4,
    curveSegments: d > 0.1 ? 48 : 26,
  });
  // ExtrudeGeometry duplicates vertices and gives each triangle its own
  // normal. Work in millimetres for the crease helper's 0.01-unit weld.
  geo.deleteAttribute('uv');
  geo.translate(0, 0, b - d / 2).scale(1000, 1000, 1000);
  const smooth = toCreasedNormals(geo, Math.PI / 4);
  smooth.scale(0.001, 0.001, 0.001);
  return mesh(p, mergeVertices(smooth, 1e-6), mat);
}
function hole(s: T.Shape, r: number, y = 0) {
  const h = new T.Path();
  h.absarc(0, y, r, 0, tau, true);
  s.holes.push(h);
}
// Reuse the bevelled geometry across walkers, retaining per-part wear.
const dies = new Map<string, T.BufferGeometry>();
// Parts face along +Z. Concentric ridges pick up a fine line of light inside the bore.
export function nut(p: Parent, r: number, d: number, bore: number, mat = zinc, sides = 6) {
  if (mat === zinc || mat === tin) {
    const pick = finishRandom();
    if (pick < 0.42) mat = plain;
    else if (pick < 0.66) mat = oiled;
  }
  const s = new T.Shape(),
    b = Math.min(0.022, d * 0.17, r * 0.075);
  const key = [r, d, bore, sides === 6].join('/');
  const die = dies.get(key);
  if (die) {
    const copy = new T.BufferGeometry();
    copy.setIndex(die.index);
    copy.setAttribute('position', die.getAttribute('position'));
    copy.setAttribute('normal', die.getAttribute('normal'));
    mesh(p, copy, mat);
  } else {
    if (sides === 6) {
      // Roll the six vertical edges, leaving broad, planar wrench flats.
      const corners = Array.from({ length: 6 }, (_, i) =>
        new T.Vector2(Math.cos((i * tau) / 6), Math.sin((i * tau) / 6)).multiplyScalar(r - b),
      );
      for (let i = 0; i < 6; i++) {
        const corner = corners[i];
        const start = corner.clone().lerp(corners[(i + 5) % 6], 0.066);
        const end = corner.clone().lerp(corners[(i + 1) % 6], 0.066);
        if (!i) s.moveTo(start.x, start.y);
        else s.lineTo(start.x, start.y);
        for (let j = 1; j <= 6; j++) {
          const t = j / 6;
          const pt = start
            .clone()
            .multiplyScalar((1 - t) ** 2)
            .addScaledVector(corner, 2 * t * (1 - t))
            .addScaledVector(end, t * t);
          s.lineTo(pt.x, pt.y);
        }
      }
    } else {
      s.absarc(0, 0, r - b, 0, tau, false);
    }
    s.closePath();
    if (bore) hole(s, bore + b);
    dies.set(key, plate(p, s, d, mat, b).geometry);
  }
  if (bore) {
    const count = Math.ceil(d / 0.06);
    for (let i = 1; i < count; i++)
      mesh(p, new T.TorusGeometry(bore, 0.012, 8, 72), dark).position.z = d * (i / count - 0.5);
  }
}
// Local origin is the hinge axis at the surface. The shank reaches back
// through the joint and a dark washer outlines the socket head.
export function fastener(parent: Parent, radius: number, depth: number) {
  const shank = group(parent, 0, 0, -depth);
  shank.rotation.x = Math.PI / 2;
  screw(shank, radius * 0.58, depth, 5);
  nut(parent, radius * 1.24, radius * 0.34, 0, iron, 24);
  nut(group(parent, 0, 0, radius * 0.43), radius, radius * 0.62, radius * 0.32, zinc);
  nut(group(parent, 0, 0, radius * 0.35), radius * 0.36, radius * 0.12, 0, dark);
}

// One bolt runs through both legs. Leave three thread crests past the nut.
export function throughBolt(parent: Parent, halfWidth: number, radius: number) {
  const shank = group(parent, 0, 0, -halfWidth);
  shank.rotation.x = Math.PI / 2;
  const length = 2 * halfWidth + 1.86 * radius;
  screw(shank, radius * 0.53, length, Math.round(length / (radius * 0.34)));
  for (const sign of [-1, 1]) {
    nut(group(parent, 0, 0, sign * halfWidth), radius * 1.18, radius * 0.28, 0, iron, 24);
  }
  nut(group(parent, 0, 0, -halfWidth - radius * 0.47), radius, radius * 0.7, 0, zinc);
  nut(group(parent, 0, 0, halfWidth + radius * 0.5), radius, radius * 0.78, radius * 0.48, zinc);
}

export function eye(p: Parent, round: boolean) {
  nut(p, 0.266, 0.255, 0.145, zinc, round ? 48 : 6);
  nut(group(p, 0, 0, -0.143), 0.222, 0.042, 0.148, iron, 40);
}
// Turned thread profile, Y axis, anchored at the lower end.
export function screw(p: Parent, r: number, h: number, n: number, mat = threadFinish()) {
  const points = [new T.Vector2(0, 0)];
  for (let i = 0; i < n; i++)
    for (const [dy, w] of [
      [0, 0.81],
      [0.34, 1],
      [0.51, 1],
      [0.86, 0.81],
    ])
      points.push(new T.Vector2(w * r, ((i + dy) * h) / n));
  points.push(new T.Vector2(0.81 * r, h), new T.Vector2(0, h));
  return mesh(p, new T.LatheGeometry(points, r > 0.1 ? 80 : 40), mat);
}
export function wire(p: Parent, pts: number[][], r: number, mat = iron) {
  const curve = new T.CatmullRomCurve3(pts.map(([x, y, z]) => new T.Vector3(x, y, z)));
  return mesh(p, new T.TubeGeometry(curve, Math.max(32, pts.length * 3), r, 24, false), mat);
}
export function tab(p: Parent, w: number, h: number, slot = true) {
  const s = new T.Shape();
  s.moveTo(-w * 0.54, 0);
  s.bezierCurveTo(-w * 0.6, h * 0.5, -w * 1.35, h * 0.66, -w * 0.68, h * 0.94);
  s.quadraticCurveTo(0, h * 1.17, w * 0.68, h * 0.94);
  s.bezierCurveTo(w * 1.35, h * 0.66, w * 0.6, h * 0.5, w * 0.54, 0);
  if (slot) hole(s, w * 0.4, h * 0.72);
  plate(p, s, 0.046, tin, 0.009);
}
export function wrench(p: Parent) {
  const s = new T.Shape();
  s.absarc(0, 0, 0.148, 2.13, tau + 1.01, false);
  s.lineTo(0.079, 0);
  s.absarc(0, 0, 0.079, 0, -Math.PI, true);
  s.closePath();
  plate(p, s, 0.079, tin, 0.009);
}
