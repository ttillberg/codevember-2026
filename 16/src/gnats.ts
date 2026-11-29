// Woodland gnats (midges): small nervous swarms dancing in shady pockets beneath the spruce and fern canopy.
// Placed deterministically only in shaded cells (clearing < 0.25), orbiting and darting on the GPU in a single
// instanced draw call: dark tiny winged silhouettes with a fluttering translucent wing blur and faint rim glint
// when one grazes a stray sunbeam.
import * as THREE from 'three';
import { mulberry32 } from './noise';
import { mossLighting } from './shaders';
import { clearing, groundHeight } from './world';
import { COARSE } from './perf';

const CELL = 5.2;
const RANGE = COARSE ? 9.5 : 13.0;
const MAX_GNATS = COARSE ? 120 : 320;
const PER_SWARM = COARSE ? 12 : 20;

export class Gnats {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private geo: THREE.InstancedBufferGeometry;
  private iAnchor: THREE.InstancedBufferAttribute;
  private iSeed: THREE.InstancedBufferAttribute;
  private lastCellX = Infinity;
  private lastCellZ = Infinity;

  constructor(setup: (m: THREE.ShaderMaterial) => void) {
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);

    this.iAnchor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_GNATS * 4), 4);
    this.iSeed = new THREE.InstancedBufferAttribute(new Float32Array(MAX_GNATS * 4), 4);
    this.geo.setAttribute('iAnchor', this.iAnchor);
    this.geo.setAttribute('iSeed', this.iSeed);
    this.geo.instanceCount = 0;

    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uPx: { value: 800 },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    setup(this.material);

    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.userData.fronds = true;
  }

  setSize(_w: number, h: number, fovDeg: number) {
    this.material.uniforms.uPx.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  /** Repack nearby shady swarms whenever the player enters a new grid cell. */
  update(px: number, pz: number) {
    const cx = Math.floor(px / CELL);
    const cz = Math.floor(pz / CELL);
    if (cx === this.lastCellX && cz === this.lastCellZ) return;
    this.lastCellX = cx;
    this.lastCellZ = cz;

    const R = Math.ceil(RANGE / CELL);
    const anchors = this.iAnchor.array as Float32Array;
    const seeds = this.iSeed.array as Float32Array;
    let count = 0;

    // Collect candidate shady swarms sorted nearest-first so close shady pockets always get populated
    const swarms: { x: number; y: number; z: number; rad: number; seed: number; d: number }[] = [];
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const ix = cx + dx;
        const iz = cz + dz;
        const seed = (Math.imul(ix, 0x45d9f3b) ^ Math.imul(iz, 0x119de1f3) ^ 0x6a09e667) >>> 0;
        const rand = mulberry32(seed);
        // Up to 2 swarms per shaded cell; skip open sunny clearings completely
        const tries = rand() < 0.55 ? 2 : 1;
        for (let t = 0; t < tries; t++) {
          let sx = 0, sz = 0, ok = false;
          for (let k = 0; k < 5; k++) {
            sx = (ix + 0.12 + rand() * 0.76) * CELL;
            sz = (iz + 0.12 + rand() * 0.76) * CELL;
            if (clearing(sx, sz) < 0.24) { ok = true; break; }
          }
          if (!ok) continue;
          const d = Math.hypot(sx - px, sz - pz);
          if (d > RANGE) continue;
          const gy = groundHeight(sx, sz);
          const sy = gy + 0.34 + rand() * 0.88;
          const rad = 0.24 + rand() * 0.24;
          swarms.push({ x: sx, y: sy, z: sz, rad, seed: (seed + t * 9973) >>> 0, d });
        }
      }
    }

    swarms.sort((a, b) => a.d - b.d);
    for (const sw of swarms) {
      if (count >= MAX_GNATS) break;
      const r = mulberry32(sw.seed);
      const n = Math.min(PER_SWARM, MAX_GNATS - count);
      for (let i = 0; i < n; i++) {
        const o = count * 4;
        anchors[o] = sw.x;
        anchors[o + 1] = sw.y;
        anchors[o + 2] = sw.z;
        anchors[o + 3] = sw.rad;
        seeds[o] = r();
        seeds[o + 1] = r();
        seeds[o + 2] = r();
        seeds[o + 3] = r();
        count++;
      }
    }

    this.geo.instanceCount = count;
    this.iAnchor.needsUpdate = true;
    this.iSeed.needsUpdate = true;
  }
}

const vertexShader = /* glsl */ `
attribute vec4 iAnchor; // swarm center xyz, radius w
attribute vec4 iSeed;   // 4 per-gnat random seeds
uniform float uTime, uPx;
varying vec2 vUv;
varying vec3 vCentre;
varying float vFade;
varying float vSeed;
varying float vSpeed;

vec3 gnatOffset(float t, vec4 s, float rad) {
  float p1 = s.x * 6.283185;
  float p2 = s.y * 6.283185;
  float p3 = s.z * 6.283185;
  float p4 = s.w * 6.283185;
  float f1 = 1.35 + s.x * 1.45;
  float f2 = 2.15 + s.y * 1.85;
  float f3 = 1.90 + s.z * 2.10;
  // Soft elliptical swarm drift + vertical midge bobbing
  vec3 orbit = vec3(
    sin(t * f1 + p1) * 0.72 + cos(t * f2 + p2) * 0.34,
    (sin(t * f3 + p3) * 0.42 + sin(t * (5.5 + s.w * 4.0) + p4) * 0.14) * 0.72,
    cos(t * f1 * 0.89 + p2) * 0.72 + sin(t * f2 * 1.13 + p1) * 0.34
  ) * rad;
  // Periodic quick micro-darts (hover -> twitch sideways -> hover)
  float burst = pow(0.5 + 0.5 * sin(t * (1.1 + s.w * 1.2) + p4), 5.0);
  vec3 dart = vec3(
    sin(t * 11.5 + p1 * 2.0),
    cos(t * 9.2 + p3 * 2.0) * 0.55,
    cos(t * 10.7 + p2 * 2.0)
  ) * (0.045 * burst);
  return orbit + dart;
}

void main() {
  float t = uTime;
  vec3 off0 = gnatOffset(t, iSeed, iAnchor.w);
  vec3 off1 = gnatOffset(t + 0.03, iSeed, iAnchor.w);
  vec3 p = iAnchor.xyz + off0;
  vec3 vel = (off1 - off0) / 0.03;

  vec4 mv = viewMatrix * vec4(p, 1.0);
  float dist = -mv.z;
  // Tiny insect (~2.5-4mm); keep at least ~2px wide so it stays crisp without flickering away
  float baseR = mix(0.0024, 0.0042, iSeed.w);
  float minR = 1.65 * dist / uPx;
  float r = max(baseR, minR);
  // Gently align the elongated quad with view-space flight direction
  vec2 v2 = (mat3(viewMatrix) * vel).xy;
  float vl = length(v2);
  vec2 dir = vl > 0.02 ? v2 / vl : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 q = dir * position.x * r * 1.35 + perp * position.y * r;
  mv.xy += q;

  // Fade softly in from very close range and out into the mist
  float nearA = smoothstep(0.14, 0.38, dist);
  float farA = 1.0 - smoothstep(4.8, 9.2, dist);
  float pxAtten = clamp((baseR * 2.2) / max(minR, 1e-5), 0.35, 1.0);
  vFade = nearA * farA * pxAtten;
  vUv = position.xy;
  vCentre = p;
  vSeed = iSeed.w;
  vSpeed = clamp(vl * 1.4, 0.0, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uLightDir;
uniform float uTime;
${mossLighting}
varying vec2 vUv;
varying vec3 vCentre;
varying float vFade;
varying float vSeed;
varying float vSpeed;

void main() {
  if (vFade < 0.01) discard;
  // Keep gnats tucked into shady canopy pockets (fade down in harsh direct sunlight)
  float sh = shadowAt(vCentre, vec3(0.0, 1.0, 0.0));
  float shadePref = 1.0 - smoothstep(0.58, 0.96, sh);
  float vis = vFade * (0.18 + 0.82 * shadePref);
  if (vis < 0.02) discard;

  // Elongated dark body core + fluttering translucent wing blur above/around it
  vec2 bp = vec2(vUv.x * 1.35, vUv.y * 2.4);
  float body = 1.0 - smoothstep(0.28, 0.62, length(bp));
  float flutter = 0.55 + 0.45 * sin(uTime * (95.0 + vSeed * 45.0) + vSeed * 31.0);
  vec2 wp = vec2(vUv.x * 1.05, (vUv.y - 0.16) * 1.15);
  float wings = (1.0 - smoothstep(0.22, 0.92, length(wp))) * 0.42 * flutter;

  float alpha = clamp(body * 0.88 + wings * 0.55, 0.0, 1.0) * vis;
  if (alpha < 0.02) discard;

  // Dark silhouette in shade; delicate warm backlit wing glint when grazing a stray sunbeam
  vec3 V = normalize(cameraPosition - vCentre);
  vec3 L = normalize(uLightDir);
  float rim = pow(max(dot(-V, L), 0.0), 3.0) * smoothstep(0.22, 0.72, sh);
  vec3 bodyCol = vec3(0.028, 0.024, 0.018);
  vec3 wingCol = mix(vec3(0.16, 0.17, 0.14), vec3(0.95, 0.82, 0.52), rim * 0.85);
  vec3 col = mix(wingCol, bodyCol, clamp(body * 1.15, 0.0, 1.0));
  col += vec3(0.75, 0.62, 0.34) * rim * wings * (0.45 + 0.55 * vSpeed);

  gl_FragColor = vec4(tonemap(grade(col)), alpha);
  #include <colorspace_fragment>
}
`;
