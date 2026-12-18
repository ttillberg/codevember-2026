import * as T from 'three';
import { group, iron, mesh, nut, threadFinish, tin, zinc, tau } from './parts';

// A continuous helical ridge, with a flat crest and two flanks.
function thread(parent: T.Group, r: number, height: number, finish: T.Material) {
  const turns = Math.round(height / (r * 0.68));
  const pitch = height / (turns + 1);
  const vertices = [],
    indices = [];
  for (let i = 0; i <= turns * 32; i++) {
    const a = (i * tau) / 32;
    for (const [dy, w] of [
      [0, 0.79],
      [0.33, 1],
      [0.5, 1],
      [0.86, 0.79],
    ]) {
      vertices.push(r * w * Math.cos(a), pitch * (i / 32 + dy), r * w * Math.sin(a));
    }
    if (i)
      for (let j = 0; j < 3; j++) {
        const n = (i - 1) * 4 + j;
        indices.push(n, n + 1, n + 4, n + 1, n + 5, n + 4);
      }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  mesh(parent, geo, finish);
}

export function boltLeg(root: T.Group, kind: string, z: number, radius: number, depth: number) {
  const leg = group(root, 0, 0, z);
  const foot = group(leg);
  foot.rotation.x = -Math.PI / 2;
  const reverse = ['punk', 'rocker', 'jester', 'round', 'crab', 'gentleman', 'cat'].includes(kind);
  const chunky = ['captain', 'heavy', 'turtle', 'round'].includes(kind);
  const r = radius * (chunky ? 0.57 : reverse ? 0.51 : 0.46);
  const finish = chunky ? tin : zinc;
  nut(foot, radius, depth, reverse ? r * 0.8 : 0, finish);
  const washer = group(leg, 0, depth * 0.57);
  washer.rotation.x = -Math.PI / 2;
  nut(washer, radius * 0.79, depth * 0.17, 0, iron, 32);
  const core = mesh(leg, new T.CylinderGeometry(r * 0.82, r * 0.82, 1, 36), zinc);
  const end = group(leg);
  const length = r * (chunky ? 2.65 : 3.4);
  const ridge = group(reverse ? leg : end, 0, reverse ? depth * 0.52 : -length);
  const steel = threadFinish();
  thread(ridge, r, length, steel);
  const collar = group(end, 0, -r * 0.22);
  collar.rotation.x = -Math.PI / 2;
  nut(collar, r * (reverse ? 1.8 : 1.49), r * 1.03, reverse ? 0 : r * 0.78, finish);
  if (!reverse) thread(end, r, r * 1.25, steel);
  function pose(x: number, lift: number, hip: T.Vector3) {
    // Support the lowest rim of the tilted hex on the floor, including its bevel.
    const bevel = Math.min(0.022, depth * 0.17, radius * 0.075);
    const dx = hip.x - x;
    let y = lift + depth / 2;
    for (let i = 0; i < 5; i++) {
      const angle = Math.atan2(Math.abs(dx), hip.y - y);
      const sine = Math.sin(angle),
        cosine = Math.cos(angle);
      const rim = bevel + (radius - bevel) * sine + (depth / 2 - bevel) * cosine;
      // The frog's three ellipsoid toes extend past the forward rim.
      const toes = kind === 'frog' && dx > 0 ? 0.135 * sine + Math.hypot(0.108 * sine, 0.034 * cosine) : 0;
      y = lift + Math.max(rim, toes);
    }
    leg.position.set(x, y, z);
    leg.rotation.z = -Math.atan2(dx, hip.y - y);
    const height = Math.hypot(dx, hip.y - y);
    end.position.y = height;
    // Keep the thread between the washer and the hip even at maximum lift.
    const exposed = Math.min(length, Math.max(r * 0.55, height - depth * 0.55));
    ridge.scale.y = exposed / length;
    if (!reverse) ridge.position.y = -exposed;
    const bottom = reverse ? -depth * 0.47 : 0;
    const top = height + (reverse ? 0 : r * 1.24);
    core.scale.y = top - bottom;
    core.position.y = (top + bottom) / 2;
  }
  return { foot, pose };
}
