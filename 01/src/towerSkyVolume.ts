import type { OBB } from 'three/addons/math/OBB.js';

export type SkyRequest = { buffer: Uint8Array<ArrayBuffer>; blocks?: OBB[]; height: number };
export type SkyResult = { buffer: Uint8Array<ArrayBuffer>; bottom: number };

// Tower-local samples stay put when the camera orbits. Each direction has
// its own visibility bit, so a converged scene never flickers or decays.
export const size = 56, step = 0.7, plane = size * size, volume = plane * size;
export const directions = 32;
// Project only from occupied cells. Padding lets a ray spill beyond the
// texture without wrapping onto the opposite side or branching per step.
const reach = 14, stride = size + 2 * reach, layer = stride * stride;
const origin = reach * (layer + stride + 1);
const rays = Array.from({ length: directions }, (_, i) => {
  const phi = i * 2.39996323;
  const y = ((i * 13) % directions + 0.5) / directions;
  const r = Math.sqrt(1 - y * y);
  return Array.from({ length: reach }, (_, k) => {
    const d = k + 1;
    return Math.round(d * r * Math.cos(phi)) + stride * Math.round(d * r * Math.sin(phi)) + layer * Math.round(d * y);
  });
});

export function skyVolume() {
  const occupied = new Int32Array(volume);
  const shadow = new Uint8Array(layer * stride);
  let count = 0;
  const hits = new Uint32Array(volume);
  const light = new Uint8Array(volume).fill(255);
  // Filter the upload only. The per-ray hit counters must stay exact as
  // houses land, and blurring the running sum would soften it every frame.
  const scratch = new Uint8Array(volume);
  function blur(src: Uint8Array, dst: Uint8Array, axis: number) {
    const span = axis * size;
    for (let base = 0; base < volume; base += span) {
      for (let i = base; i < base + span; i++) {
        const prev = i < base + axis ? i : i - axis;
        const next = i >= base + span - axis ? i : i + axis;
        dst[i] = (src[prev] + 2 * src[i] + src[next] + 2) >> 2;
      }
    }
  }
  function writeLight(buffer: Uint8Array) {
    blur(light, buffer, 1);
    blur(buffer, scratch, size);
    blur(scratch, buffer, plane);
  }
  let bottom = -1, sample = 0, remaining = 0;
  function rebuild(blocks: OBB[], height: number) {
    const base = Math.max(-1, Math.floor(height / step) - 36);
    if (bottom !== base) {
      const shift = (base - bottom) * plane;
      for (const data of [hits, light]) {
        const value = data === hits ? 0 : 255;
        if (Math.abs(shift) >= volume) data.fill(value);
        else if (shift > 0) data.copyWithin(0, shift).fill(value, volume - shift);
        else data.copyWithin(-shift, 0, volume + shift).fill(value, 0, -shift);
      }
      bottom = base;
    }
    count = 0;
    shadow.fill(0);
    for (const { center: c, halfSize: h, rotation } of blocks) {
      const lo = Math.max(0, Math.ceil((c.y - h.y) / step - bottom - 0.5));
      const hi = Math.min(size - 1, Math.floor((c.y + h.y) / step - bottom - 0.5));
      if (hi < lo) continue;
      const m = rotation.elements;
      const x0 = Math.floor(c.x / step + size / 2), z0 = Math.floor(c.z / step + size / 2);
      const extent = Math.ceil(Math.hypot(h.x, h.z) / step);
      for (let z = Math.max(0, z0 - extent); z <= Math.min(size - 1, z0 + extent); z++) {
        for (let x = Math.max(0, x0 - extent); x <= Math.min(size - 1, x0 + extent); x++) {
          const dx = (x + 0.5 - size / 2) * step - c.x, dz = (z + 0.5 - size / 2) * step - c.z;
          if (Math.abs(dx * m[0] + dz * m[2]) > h.x || Math.abs(dx * m[6] + dz * m[8]) > h.z) continue;
          for (let y = lo; y <= hi; y++) {
            const cell = origin + y * layer + z * stride + x;
            if (!shadow[cell]) occupied[count++] = cell;
            shadow[cell] = 1;
          }
        }
      }
    }
    remaining = directions;
  }
  function refine() {
    if (!remaining) return false;
    remaining--;
    const ray = rays[sample], mask = 1 << sample;
    sample = (sample + 1) % directions;
    shadow.fill(0);
    for (let i = 0; i < count; i++) {
      const cell = occupied[i];
      for (let k = 0; k < ray.length; k++) shadow[cell - ray[k]] = 1;
    }
    let i = 0;
    for (let y = 0; y < size; y++) {
      for (let z = 0; z < size; z++) {
        const row = origin + y * layer + z * stride;
        for (let x = 0; x < size; x++, i++) {
          const blocked = shadow[row + x];
          if (blocked === Number((hits[i] & mask) !== 0)) continue;
          hits[i] ^= mask;
          light[i] += blocked ? -7 : 7;
        }
      }
    }
    return true;
  }
  return { light, writeLight, rebuild, refine, get bottom() { return bottom * step; } };
}
