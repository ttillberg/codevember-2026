import * as THREE from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import type { Plot } from './towerPacking';

// Plain numbers travel with the flight across the worker boundary.
export type Terrace = {
  peer?: { ring: number; index: number };
  x: number; z: number; angle: number; length: number; width: number;
  top: number; left: number; right: number; railing: number;
};
export const sheetThickness = 0.045;
export const townRadius = (compact: boolean) => compact ? 13.65 / 2 : 13.65;
export const outerLimit = (compact: boolean) => townRadius(compact) + 1.5;

export function terraceBetween(source: Plot, plots: Plot[], decks: Map<Plot, number>,
  unavailable: Set<Plot>, lookout: boolean) {
  const a = source.lot.center, left = decks.get(source);
  if (!left || unavailable.has(source)) return;
  const radius = townRadius(source.halfRadius), limit = outerLimit(source.halfRadius);
  const from = Math.hypot(a.x, a.z);
  let best: { terrace: Terrace; peer: Plot; score: number } | undefined;
  for (const peer of plots) {
    if (peer === source || unavailable.has(peer) || peer.height >= peer.limit) continue;
    const right = decks.get(peer);
    if (!right || Math.abs(left - right) > 1.05) continue;
    const b = peer.lot.center;
    const distance = Math.hypot(b.x - a.x, b.z - a.z);
    if (distance < 3.05 || distance > 7.2) continue;
    const dx = (b.x - a.x) / distance, dz = (b.z - a.z) / distance;
    const outward = Math.hypot(b.x, b.z) - from;
    if (from >= radius && outward > 0) continue;
    const score = distance + Math.abs(left - right) * 2 + outward * (lookout ? -.28 : .48)
      + (peer.ring === source.ring ? .85 : 0);
    if (best && score >= best.score) continue;
    // Slide a landing sideways over both eaves for an occasional lookout.
    const side = Math.sign(a.z * dx - a.x * dz);
    const sizes = lookout ? [4.95, 3.85] : [4.4, 3.32];
    const top = Math.max(left, right) + sheetThickness + .015;
    const angle = Math.atan2(-dz, dx);
    // Prefer a broad plaza, falling back to the narrow sheet in tight gaps.
    sizesLoop: for (const width of sizes) {
      const length = width === sizes[0] ? distance + .65 : distance - .36;
      for (const offset of lookout && from < radius ? [.72, .3, 0, -.55] : [0, -.55]) {
        const x = (a.x + b.x) / 2 - dz * side * offset;
        const z = (a.z + b.z) / 2 + dx * side * offset;
        // The farthest corner bounds the entire rectangle, even on a diagonal.
        const reach = Math.hypot(Math.abs(x * dx + z * dz) + length / 2,
          Math.abs(z * dx - x * dz) + width / 2);
        if (reach > limit) continue;
        const slab = new OBB(new THREE.Vector3(x, top, z), new THREE.Vector3(length / 2, .08, width / 2),
          new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(angle)));
        if (plots.some(p => p !== source && p !== peer && p.height > top - .08 && slab.intersectsOBB(p.lot))) continue;
        best = { score, peer, terrace: { peer: { ring: peer.ring, index: peer.index },
          x, z, angle, length, width, top, left, right, railing: lookout ? side || 1 : 0 } };
        break sizesLoop;
      }
    }
  }
  return best;
}

// A single roof carries the inner end. Try all four eaves, leaving a
// walkable strip beyond the arriving house at the unsupported end.
export function cantilever(source: Plot, plots: Plot[], roof: number, turn: number, road: OBB[] = []) {
  const a = source.lot.center;
  const top = roof + sheetThickness + .015;
  const axis = source.lot.rotation.elements;
  const yaw = Math.atan2(-axis[2], axis[0]);
  const limit = outerLimit(source.halfRadius);
  for (const [length, width, offset] of [[5.4, 4.3, 1.35], [4.2, 3.25, .85]]) {
    for (let k = 0; k < 4; k++) {
      const angle = yaw + (turn + k) * Math.PI / 2;
      const dx = Math.cos(angle), dz = -Math.sin(angle);
      const x = a.x + dx * offset, z = a.z + dz * offset;
      const far = Math.hypot(Math.abs(x * dx + z * dz) + length / 2,
        Math.abs(z * dx - x * dz) + width / 2);
      if (far > limit) continue;
      // Keep an approach open above lower neighbours, too. A shelf across
      // that space can permanently trap a roof several floors below it.
      const slab = new OBB(new THREE.Vector3(x, top + .1, z), new THREE.Vector3(length / 2, .22, width / 2),
        new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(angle)));
      if (plots.some(p => {
        if (p === source || !p.height) return false;
        if (p.height >= top - .12) return slab.intersectsOBB(p.lot);
        const u = p.lot.center.x - x, v = p.lot.center.z - z;
        return Math.abs(u * dx + v * dz) < length / 2 + 1.05 &&
          Math.abs(v * dx - u * dz) < width / 2 + 1.05;
      })) continue;
      if (road.some(box => slab.intersectsOBB(box))) continue;
      return { x, z, angle, length, width, top, left: roof, right: roof, railing: 1 };
    }
  }
}
