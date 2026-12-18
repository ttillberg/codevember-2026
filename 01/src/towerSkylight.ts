import * as THREE from 'three';
import type { OBB } from 'three/addons/math/OBB.js';

import { skyVolume, size, step, directions, volume, type SkyRequest, type SkyResult } from './towerSkyVolume';
export { skyVolume } from './towerSkyVolume';

export function skylight(scene: THREE.Scene, tower: THREE.Group, blocks: () => OBB[], enabled = true) {
  let pixels = new Uint8Array(volume).fill(255);
  const texture = new THREE.Data3DTexture(pixels, size, size, size);
  texture.needsUpdate = true;
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  const transform = new THREE.Matrix4();
  const strength = { value: enabled ? 1 : 0 };
  const materials = new Set<THREE.Material>();
  scene.traverse(obj => {
    if (obj instanceof THREE.Mesh) for (const m of [obj.material].flat()) materials.add(m);
  });
  const lighting = THREE.ShaderChunk.lights_fragment_begin.replace(
    'irradiance += getHemisphereLightIrradiance', 'irradiance += skyAccess * getHemisphereLightIrradiance');
  for (const mat of materials) {
    const compile = mat.onBeforeCompile, key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + '-tower-sky';
    mat.onBeforeCompile = (shader, renderer) => {
      compile.call(mat, shader, renderer);
      Object.assign(shader.uniforms, { uSkyField: { value: texture }, uSkyTransform: { value: transform }, uSkyMix: strength });
      shader.fragmentShader = 'uniform highp sampler3D uSkyField; uniform mat4 uSkyTransform; uniform float uSkyMix;\n' +
        shader.fragmentShader.replace('#include <lights_fragment_begin>', `
          float skyAccess = 1.0;
          if (uSkyMix > 0.0) {
            // Keep the paper grain out of the coarse skylight lookup.
            vec3 worldProbe = cameraPosition + (-vViewPosition + nonPerturbedNormal * ${step * 1.25}) * mat3(viewMatrix);
            vec3 skyCoord = (uSkyTransform * vec4(worldProbe, 1.0)).xzy;
            float skyBorder = max(max(abs(skyCoord.x - 0.5), abs(skyCoord.y - 0.5)), abs(skyCoord.z - 0.5));
            float skyVisibility = texture(uSkyField, skyCoord).r;
            skyAccess -= 0.76 * (1.0 - skyVisibility) * (1.0 - smoothstep(0.42, 0.5, skyBorder));
          }
          ${lighting}`);
    };
  }
  let dirty = true, base = -Infinity, bottom = 0;
  let worker: Worker | undefined;
  let local: ReturnType<typeof skyVolume> | undefined;
  let spare: Uint8Array<ArrayBuffer> | undefined;
  let ready: SkyResult | undefined;
  let remaining = 0;
  function fallback() {
    worker?.terminate();
    worker = undefined;
    local = skyVolume();
    dirty = true;
  }
  function start() {
    try {
      worker = new Worker(new URL('./towerSky.worker.ts', import.meta.url), { type: 'module' });
      worker.onerror = worker.onmessageerror = fallback;
      worker.onmessage = ({ data }: MessageEvent<SkyResult>) => { ready = data; };
      spare = new Uint8Array(volume);
    } catch {
      fallback();
    }
  }
  // One sample in flight at most. Swap the texture and its tower-space
  // origin together, and coalesce landings while the worker is busy.
  function refine(height: number) {
    if (!worker && !local) start();
    if (ready) {
      spare = pixels;
      pixels = ready.buffer;
      bottom = ready.bottom;
      texture.image.data = pixels;
      texture.needsUpdate = true;
      ready = undefined;
    }
    if (worker && !spare) return;
    let snapshot: OBB[] | undefined;
    if (dirty || Math.abs(height - base) > step) {
      snapshot = blocks();
      base = height;
      dirty = false;
      remaining = directions;
    }
    if (!remaining) return;
    remaining--;
    if (worker && spare) {
      worker.postMessage({ buffer: spare, blocks: snapshot, height } satisfies SkyRequest, [spare.buffer]);
      spare = undefined;
    } else if (local) {
      if (snapshot) local.rebuild(snapshot, height);
      local.refine();
      local.writeLight(pixels);
      bottom = local.bottom;
      texture.needsUpdate = true;
    }
  }
  const scale = 1 / (size * step);
  const normalize = new THREE.Matrix4().makeScale(scale, scale, scale);
  return {
    enabled,
    invalidate() { dirty = true; },
    update(height: number) {
      if (!strength.value) return;
      refine(height);
      tower.updateWorldMatrix(true, false);
      transform.copy(tower.matrixWorld).invert();
      transform.premultiply(normalize);
      transform.elements[12] += 0.5;
      transform.elements[13] -= bottom * scale;
      transform.elements[14] += 0.5;
    },
  };
}
