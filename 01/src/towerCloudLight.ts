import * as THREE from 'three';
import { fixtureMaterial, sconce } from './towerLanterns';

// One coarse irradiance volume for all the clouds, anchored in town space.
// Resolve nearby light sources at low frequency, independent of camera motion.
const size = 24, cell = 2;
const fract = (x: number) => x - Math.floor(x);
const { smoothstep } = THREE.MathUtils;

export function windowPower(seed: number, age: number, side: boolean, dusk = false) {
  // Match the roomLight schedule used by the paper shader.
  const x = fract(seed * 13.71), y = fract(seed * 31.37), z = fract(seed * 7.93);
  if (x > (side ? .49 : .84)) return 0;
  const delay = dusk ? .08 + .72 * y : .25 + 8 * y;
  const on = smoothstep(age, delay, delay + (dusk ? .26 : .85));
  if (z > .32 || !on) return on;
  const phase = age % (62 + 37 * x);
  const off = 19 + 52 * z + 7 * y, back = off + 12 + 9 * x;
  return on * (1 - smoothstep(phase, off, off + 1.1) + smoothstep(phase, back, back + 1.2));
}

type WindowLight = { point: THREE.Vector3; seed: number; side: boolean };
export function cloudLight(tower: THREE.Group) {
  const sources = new Set<{ windows: WindowLight[]; settled: number }>();
  const pixels = new Uint8Array(size ** 3);
  const texture = new THREE.Data3DTexture(pixels, size, size, size);
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const origin = new THREE.Vector4(.5, .5, .5, 1 / (size * cell));
  const matrix = new THREE.Matrix4(), bulb = new THREE.Vector3();
  let last = -Infinity;
  let waterline: ((radius: number) => number) | undefined;
  function add(p: THREE.Vector3, power: number) {
    if (waterline && p.y < waterline(Math.hypot(p.x, p.z))) return;
    const x = p.x / cell + size / 2 - .5, z = p.z / cell + size / 2 - .5;
    const y = p.y / cell + origin.y * size - .5;
    if (y < 0 || y >= size) return;
    const a = Math.round(x), b = Math.round(y), c = Math.round(z);
    for (let k = Math.max(0,c-1); k <= Math.min(size-1,c+1); k++)
      for (let j = Math.max(0,b-1); j <= Math.min(size-1,b+1); j++)
        for (let i = Math.max(0,a-1); i <= Math.min(size-1,a+1); i++) {
          const d = (x-i)**2 + (y-j)**2 + (z-k)**2;
          if (d >= 2.25) continue;
          const index = i + size * (j + k * size);
          pixels[index] = Math.min(255, pixels[index] + Math.round(power * (1 - d / 2.25)**2));
        }
  }
  return {
    texture, origin,
    register(windows: WindowLight[], settled: number) {
      const house = { windows, settled };
      sources.add(house);
      return () => sources.delete(house);
    },
    update(time: number, night: boolean, nightfall: number, center: number, heightAt?: (radius: number) => number) {
      if (!night) { last = -Infinity; return; }
      if (time - last < .1 && waterline === heightAt) return;
      waterline = heightAt;
      last = time;
      pixels.fill(0);
      origin.y = .5 - Math.round(center / cell) / size;
      for (const { windows, settled } of sources) {
        const age = time - Math.max(settled, nightfall);
        for (const { point, seed, side } of windows) {
          if (Math.abs(point.y - center) > 22) continue;
          const power = windowPower(seed, age, side, settled <= nightfall);
          if (power) add(point, 59 * power);
        }
      }
      // Door sconces and street posts share a material but different pivots.
      for (const mesh of tower.children) {
        if (!(mesh instanceof THREE.InstancedMesh) || mesh.material !== fixtureMaterial || !mesh.visible) continue;
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);
          if (mesh.geometry === sconce) bulb.set(0, .139, .19);
          else bulb.set(0, 1.38, 0);
          add(bulb.applyMatrix4(matrix), 145);
        }
      }
      texture.needsUpdate = true;
    },
  };
}
