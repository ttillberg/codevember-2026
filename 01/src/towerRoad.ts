import type { Visible } from './towerVisibility';
import { paper as paperColor, paperRoughness } from './towerPaper';
import { streetPosts } from './towerLanterns';
import { district } from './towerPacking';
import * as THREE from 'three';
import { OBB } from 'three/addons/math/OBB.js';

const rise = 0.09;
// Only widen the paper. Keep the same street reservations for packing.
const pavingScale = 2;
const half = 0.36;
const branchHalf = 0.26;
const streetLane = 22;
const lanes = 42;
const lateral = (lane: number) => (lane - streetLane) * 0.16;

// Test the whole span in wall coordinates, including both ends and the
// space swept by the curbs. Checking the nodes alone misses corners.
const clearance = half + 0.49;
export const tightClearance = half + 0.08;
function crossesWall(b: OBB, x: number, z: number, dx: number, dz: number, margin = clearance) {
  const m = b.rotation.elements;
  const cx = x + dx / 2 - b.center.x, cz = z + dz / 2 - b.center.z;
  const u = cx * m[0] + cz * m[2], v = cx * m[6] + cz * m[8];
  const du = dx * m[0] + dz * m[2], dv = dx * m[6] + dz * m[8];
  const w = b.halfSize.x + margin, d = b.halfSize.z + margin;
  return Math.abs(u) <= w + Math.abs(du) / 2 && Math.abs(v) <= d + Math.abs(dv) / 2 &&
    Math.abs(u * dv - v * du) <= w * Math.abs(dv) + d * Math.abs(du);
}

// Two passes through the town connect the inner lanes to the cliff
// road. A crossing reverses the winding and forms a figure eight.
type Guide = { x: number; z: number; nx: number; nz: number; distance: number };
function makeGuides(first: number) {
  const guides: Guide[] = [];
  for (let index = first; index < first + 8; index++) {
    const leg = index % 8;
    const through = leg === 2 || leg === 5;
    const outside = index >= 6 && (leg === 3 || leg === 6 || leg === 0);
    const start = index % 2 ? -1 : 1;
    const side = start * (leg >= 3 && leg <= 5 ? 1 : -1);
    const knots = through ? [[0,7.65], [0.2,4], [-0.18,0], [0.12,-4], [0,-7.65]]
      : outside ? [[0,7.65], [0,11.8], [1.3,13.4], [6.8,11.8], [12,6.6], [13.6,0],
        [11.7,-7], [6.5,-11.9], [1.4,-13.4], [0,-11.8], [0,-7.65]]
      : [[0,7.65], [3.8,7.15], [6.2,4.7], [6.55,0], [6.1,-4.8], [3.6,-7.2], [0,-7.65]];
    const curve = new THREE.CatmullRomCurve3(knots.map(([x,z]) =>
      new THREE.Vector3(x * side, 0, z * start)));
    const points = curve.getSpacedPoints(through ? 28 : outside ? 80 : 40);
    for (let j = 0; j < points.length - 1; j++) {
      const p = points[j];
      const tangent = points[j+1].clone().sub(points[Math.max(0,j-1)]).normalize();
      guides.push({ x: p.x, z: p.z, nx: tangent.z, nz: -tangent.x, distance: outside ? 6.2 : 4.8 });
    }
  }
  return guides;
}
// The low skirt needs two inner turns before the road clears its roofs.
const lower = makeGuides(0), upper = makeGuides(8);
function guide(n: number) {
  const g = n < lower.length ? lower[Math.max(0, n)] : upper[(n - lower.length) % upper.length];
  const shift = district(n * rise);
  const c = Math.cos(shift.angle), s = Math.sin(shift.angle);
  return { x: g.x * c + g.z * s + shift.x, z: g.z * c - g.x * s + shift.z,
    nx: g.nx * c + g.nz * s, nz: g.nz * c - g.nx * s, distance: g.distance };
}

export function streetPoint(n: number, lane: number) {
  const g = guide(n), offset = lateral(lane);
  return new THREE.Vector3(g.x + g.nx * offset, n * rise, g.z + g.nz * offset);
}

export function leaveStreet(target: { x: number; z: number; angle: number }, ring: number,
  base: number, height: number, halfSize: number) {
  if (ring === 3) return target;
  const box = new OBB(new THREE.Vector3(target.x, 0, target.z),
    new THREE.Vector3(halfSize, 0, halfSize),
    new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(target.angle)));
  const first = Math.max(1, Math.floor((base - 1.6) / rise));
  // Allow a small nudge for the street, never displace a stack for it.
  for (let n = first; n * rise <= base + height + 0.5; n++) {
    const p = guide(n), prev = guide(n - 1);
    const dx = prev.x - p.x, dz = prev.z - p.z;
    if (!crossesWall(box, p.x, p.z, dx, dz, tightClearance)) continue;
    const d = box.center.clone().sub(new THREE.Vector3(p.x, 0, p.z)).normalize();
    box.center.addScaledVector(d, 0.12);
    if (Math.hypot(box.center.x - target.x, box.center.z - target.z) > 0.35) break;
  }
  return { x: box.center.x, z: box.center.z, angle: target.angle };
}

// Search sideways across the route at each step. Prefer
// streets with room for both curbs, and avoid steering sharply at corners.
export function routeRoad(first: number, lane: number, blocks: OBB[], ceiling = Infinity, count = 24, doors: Door[] = [], previous: THREE.Vector3[] = [], margin = clearance) {
  const nearby = blocks.filter(b => b.center.y + b.halfSize.y > first * rise - 0.5 &&
    b.center.y - b.halfSize.y < (first + count) * rise + 1.6);
  const parents: Int16Array[] = [];
  let cost = new Float64Array(lanes).fill(Infinity);
  if (first === 0) cost.fill(0);
  else cost[lane] = 0;
  for (let j = 1; j <= count; j++) {
    const n = first + j;
    const y = n * rise;
    if (y + 1.6 > ceiling) break;
    const g = guide(n), before = guide(n - 1);
    const row = nearby.filter(b => b.center.y + b.halfSize.y > y - 0.5 &&
      b.center.y - b.halfSize.y < y + 1.6);
    // Favor reachable thresholds on either side of the road. Move off
    // the street below when more than one passage is available.
    const below = previous.filter(p => y - p.y > 1.8 && y - p.y < 16 &&
      Math.abs((p.x - g.x) * g.nz - (p.z - g.z) * g.nx) < 1.4);
    const entries = doors.filter(({ point: p }) => Math.abs(p.y - y) < 0.85 &&
      Math.hypot(p.x - g.x, p.z - g.z) < 5);
    const next = new Float64Array(lanes).fill(Infinity);
    const parent = new Int16Array(lanes);
    // A wall only blocks its own lane. Search the gaps beyond it too.
    for (let k = lanes - 1; k >= 0; k--) {
      const x = g.x + g.nx * lateral(k), z = g.z + g.nz * lateral(k);
      let gap = Infinity, support = Infinity;
      for (const b of row) {
        const dx = x - b.center.x, dz = z - b.center.z;
        const m = b.rotation.elements;
        const u = Math.abs(dx * m[0] + dz * m[2]) - b.halfSize.x;
        const v = Math.abs(dx * m[6] + dz * m[8]) - b.halfSize.z;
        const distance = Math.hypot(Math.max(0, u), Math.max(0, v));
        gap = Math.min(gap, distance);
        if (b.center.y - b.halfSize.y <= y && b.center.y + b.halfSize.y >= y - 0.12 &&
          (g.distance > 4.8 || Math.abs(dx * g.nz - dz * g.nx) < 3.2)) {
          support = Math.min(support, distance);
        }
      }
      if (gap < margin) continue;
      if (support > g.distance) continue;
      let frontage = 0;
      for (const { point, normal } of entries) {
        const dx = x - point.x, dz = z - point.z;
        if (dx * normal.x + dz * normal.z < 0.45) continue;
        const distance = Math.hypot(dx, dz, 2 * (y - point.y));
        frontage = Math.max(frontage, 2.8 - distance);
      }
      let repeat = 0;
      for (const p of below) repeat = Math.max(repeat, 1.4 - Math.hypot(x - p.x, z - p.z));
      const weight = support ** 2 * 0.25 + 2.5 * repeat - frontage + 0.4 / gap;
      for (let prev = Math.max(0, k - 3); prev <= Math.min(k + 3, lanes - 1); prev++) {
        if (!Number.isFinite(cost[prev]) || (n === 1 && prev !== k)) continue;
        const offset = lateral(prev);
        const dx = before.x + before.nx * offset - x;
        const dz = before.z + before.nz * offset - z;
        if (dx * dx + dz * dz > 1.6) continue;
        if (row.some(b => crossesWall(b, x, z, dx, dz, margin))) continue;
        const total = cost[prev] + weight + (k - prev) ** 2 * 0.55;
        if (total < next[k]) { next[k] = total; parent[k] = prev; }
      }
    }
    if (!next.some(Number.isFinite)) break;
    parents.push(parent);
    cost = next;
  }
  if (!parents.length) return [];
  let end = cost.indexOf(Math.min(...cost));
  const result = new Array<number>(parents.length);
  for (let j = parents.length - 1; j >= 0; j--) {
    result[j] = end;
    end = parents[j][end];
  }
  return result;
}

const up = new THREE.Vector3(0, 1, 0);
const samples = 720;
const vertices = samples * 224;

type Door = { point: THREE.Vector3; normal: THREE.Vector3 };
type Arrival = { envelope: OBB; landed: number; sweep: OBB[]; ports?: Door[] };
type Branch = { origin: number; open: number; end: THREE.Vector3; bounds: OBB; side: number;
  rejoin?: { index: number; side: number; bounds: OBB } };

export function spiralRoad(tower: THREE.Group) {
  const junctions = new Map<number, Branch>();
  const exits = new Map<number, number>();
  const served = new WeakSet<OBB>();
  let nextJunction = 4, nextSpur = 8;
  const release = new Map<number, number>();
  let ready = 0, plannedCeiling = -Infinity;
  const reserved = new Map<number, OBB>();
  function clearance(base: number) {
    const result: OBB[] = [];
    for (let i = last; i > 0 && i * rise + 1.8 >= base; i--) {
      const box = reserved.get(i);
      if (!box) break;
      result.push(box);
      const branch = junctions.get(i);
      if (branch) result.push(branch.bounds);
      if (branch?.rejoin) result.push(branch.rejoin.bounds);
    }
    return result;
  }
  const path = new Map<number, number>();
  let last = 0, lane = streetLane, head = 0;
  path.set(0, lane);
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const colors = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('color', colors);
  const indices = [];
  for (let i = 0; i < vertices; i += 4) indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  geometry.setIndex(indices);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: paperRoughness, flatShading: true, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  tower.add(mesh);
  const spacing = 6;
  const posts = streetPosts(tower, Math.ceil(samples / spacing));
  const paper = new THREE.Color(paperColor);
  const paint = new THREE.Color('#bd8d54');
  let cursor = 0;
  type Frame = { p: THREE.Vector3; side: THREE.Vector3; normal: THREE.Vector3 };
  function vertex(f: Frame, offset: number, h: number, color: THREE.Color) {
    const { p, side, normal } = f;
    offset *= pavingScale;
    positions.setXYZ(cursor, p.x + side.x * offset + normal.x * h,
      p.y + normal.y * h, p.z + side.z * offset + normal.z * h);
    colors.setXYZ(cursor++, color.r, color.g, color.b);
  }
  function strip(a: Frame, b: Frame, x: number, y: number, w: number, h: number, color: THREE.Color) {
    vertex(a, x, y, color); vertex(b, x, y, color);
    vertex(b, x + w, y + h, color); vertex(a, x + w, y + h, color);
  }
  function point(n: number) {
    return streetPoint(n, path.get(Math.max(0, n))!);
  }
  function frame(n: number): Frame {
    const p = point(n);
    const tangent = point(n + 1).sub(point(n - 1)).normalize();
    const side = new THREE.Vector3().crossVectors(up, tangent).normalize();
    const normal = new THREE.Vector3().crossVectors(tangent, side);
    return { p, side, normal };
  }
  // Ease the planned centerline over several hinges. Never move a
  // finished bend when a new batch of road is added.
  const smooth = new Map<number, Frame & { distance: number }>();
  function smoothPoint(i: number) {
    if (i <= 0) return point(0);
    const p = new THREE.Vector3();
    const weights = [20, 15, 6, 1];
    for (let k = -3; k <= 3; k++) p.addScaledVector(point(Math.max(0, i + k)), weights[Math.abs(k)] / 64);
    return p;
  }
  function cacheFrame(i: number) {
    const p = smoothPoint(i);
    const prev = smooth.get(i - 1);
    const next = smoothPoint(i + 1);
    const tangent = next.clone().sub(prev?.p ?? p).normalize();
    const side = up.clone().cross(tangent).normalize();
    const normal = tangent.clone().cross(side);
    if (prev) {
      // Keep the inside edge from doubling back on tight corners.
      const turn = next.sub(p).normalize().angleTo(p.clone().sub(prev.p).normalize());
      const radius = p.distanceTo(prev.p) / Math.max(0.01, 2 * Math.sin(turn / 2));
      side.multiplyScalar(THREE.MathUtils.clamp(radius / (half * pavingScale * 1.2), 0.58, 1));
    }
    const f = { p, side, normal, distance: 0 };
    if (prev) {
      const middle = roundedMidpoint(prev, f);
      f.distance = prev.distance + prev.p.distanceTo(middle.p) + middle.p.distanceTo(p);
    }
    smooth.set(i, f);
  }
  function mix(a: Frame, b: Frame, t: number): Frame {
    return { p: a.p.clone().lerp(b.p, t), side: a.side.clone().lerp(b.side, t),
      normal: a.normal.clone().lerp(b.normal, t) };
  }

  function roundedMidpoint(a: Frame, b: Frame): Frame {
    const m = mix(a, b, 0.5);
    const tangent = (f: Frame) => f.side.clone().cross(f.normal).normalize();
    const length = a.p.distanceTo(b.p);
    m.p.addScaledVector(tangent(a).sub(tangent(b)), length / 8);
    const direction = b.p.clone().sub(a.p).normalize().multiplyScalar(6)
      .sub(tangent(a)).sub(tangent(b)).normalize();
    m.side.crossVectors(up, direction).setLength((a.side.length() + b.side.length()) / 2);
    m.normal.crossVectors(direction, m.side).normalize();
    return m;
  }

  // Inlay the paint along the length of the street, independently of
  // panel lengths. Keep a clear white apron at each junction.
  function paving(a: Frame, b: Frame, width: number, distance?: number, exits: number[] = []) {
    const stripe = 0.018;
    const curb = width * 0.21;
    const marked = distance !== undefined && !exits.length;
    if (marked) {
      const length = a.p.distanceTo(b.p);
      const period = 0.92, dash = 0.39;
      let from = a, at = 0;
      while (at < length) {
        const phase = (distance + at + 1e-6) % period;
        const ink = phase < dash;
        const stop = Math.min(length, at + (ink ? dash : period) - phase + 1e-6);
        const to = stop === length ? b : mix(a, b, stop / length);
        strip(from, to, -stripe, 0, stripe * 2, 0, ink ? paint : paper);
        from = to;
        at = stop;
      }
    }
    for (const s of [-1, 1]) {
      const start = marked ? stripe : 0;
      const lane = exits.includes(s) ? width : width - curb;
      strip(a, b, s * start, 0, s * (lane - start), 0, paper);
      if (lane === width) continue;
      strip(a, b, s * lane, 0, 0, 0.025, paper);
      strip(a, b, s * lane, 0.025, s * curb, 0, paper);
    }
  }
  function section(a: Frame, b: Frame, i: number, distance: number, railing: number, exits: number[] = []) {
    paving(a, b, half, distance, exits);
    strip(a, b, -half, -0.035, half * 2, 0, paper);
    for (const s of [-1, 1]) {
      strip(a, b, s * half, -0.035, 0, exits.includes(s) ? 0.035 : 0.06, paper);
    }
    if (railing > 0 && !exits.includes(1)) {
      const y = 0.028 + 0.095 * railing;
      if (Math.sin(i * 0.39) > 0) {
        strip(a, b, half, 0.025, 0, y - 0.025, paper);
        strip(a, b, half, y, -0.04, 0, paper);
        strip(a, b, half - 0.04, y, 0, -y, paper);
        return;
      }
      strip(a, b, half - 0.02, y, 0, 0.016, paper);
      if (i % 2 === 0) {
        const post = { ...a, p: a.p.clone().lerp(b.p, 0.065) };
        strip(a, post, half - 0.02, 0.023, 0, y - 0.023, paper);
      }
    }
  }
  // Prefer a bypass that visits a facade and returns farther uphill.
  // Reserve only occasional short spurs when a return is blocked.
  function connect(i: number, arrivals: Arrival[]) {
    const origin = frame(i);
    function leg(from: Frame, end: THREE.Vector3, house: Arrival) {
      const delta = end.clone().sub(from.p);
      const dy = delta.y;
      delta.y = 0;
      const run = delta.length();
      if (run < 1.15 || run > 4.5 || Math.abs(dy) > run * 0.46) return;
      delta.normalize();
      const across = delta.dot(from.side);
      if (Math.abs(across) < 0.5) return;
      const center = from.p.clone().lerp(end, 0.5);
      center.y += 0.13;
      const bounds = new OBB(center, new THREE.Vector3(branchHalf + 0.06, Math.abs(dy) / 2 + 0.23, run / 2),
        new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(Math.atan2(delta.x, delta.z))));
      if (arrivals.some(other => other !== house && other.envelope.intersectsOBB(bounds))) return;
      return { bounds, side: Math.sign(across), delta, run };
    }
    let best: { branch: Branch; house: Arrival; score: number } | undefined;
    const returns = [12, 10, 8, 6].map(step => ({ index: i + step, frame: frame(i + step) }));
    for (const house of arrivals) {
      const { envelope, ports } = house;
      if (!ports || served.has(envelope) || envelope.center.distanceToSquared(origin.p) > 49) continue;
      for (const { point: opening, normal } of ports) {
        const end = opening.clone().addScaledVector(normal, 0.25);
        const first = leg(origin, end, house);
        if (!first || first.delta.dot(normal) > -0.42) continue;
        const branch: Branch = { origin: i, end, side: first.side, bounds: first.bounds, open: house.landed };
        let score = -first.run;
        for (const dest of returns) {
          const second = leg(dest.frame, end, house);
          if (!second || second.side !== first.side || second.delta.dot(normal) > -0.35) continue;
          if (first.delta.dot(second.delta) > 0.45) continue;
          // Leave a visible gap between the main road and the detour.
          if (point((i + dest.index) / 2).distanceTo(end) < 1.65) continue;
          branch.rejoin = { index: dest.index, side: second.side, bounds: second.bounds };
          score = dest.index - i - Math.abs(first.run - second.run);
          break;
        }
        if (!branch.rejoin && (i < nextSpur || first.run > 2.8)) continue;
        if (!best || score > best.score) best = { branch, house, score };
      }
    }
    if (!best) return;
    const { branch, house } = best;
    served.add(house.envelope);
    for (const f of arrivals) {
      if (f.landed <= branch.open || f.envelope.center.y - f.envelope.halfSize.y > origin.p.y + 3) continue;
      if (f.sweep.some(s => s.intersectsOBB(branch.bounds) ||
        (branch.rejoin && s.intersectsOBB(branch.rejoin.bounds)))) branch.open = f.landed;
    }
    junctions.set(i, branch);
    exits.set(i, branch.side);
    if (branch.rejoin) exits.set(branch.rejoin.index, branch.rejoin.side);
    nextJunction = (branch.rejoin?.index ?? i) + 9;
    nextSpur = nextJunction + 14;
  }

  function crossStreet(index: number, branch: Branch, t: number, returning = false) {
    const origin = smooth.get(index)!;
    const sign = returning ? branch.rejoin!.side : branch.side;
    const curb = (f: Frame) => f.p.clone().addScaledVector(f.side, sign * half * pavingScale);
    const mouth = curb(origin);
    const end = branch.end;
    const delta = end.clone().sub(mouth);
    const count = 2 * Math.max(2, Math.ceil(delta.length() / 0.75));
    const fold = (1 - THREE.MathUtils.smoothstep(t, 0, 1)) * Math.PI / 2;
    const entry = origin.side.clone().multiplyScalar(sign).normalize();
    const exit = delta.clone().normalize();
    if (branch.rejoin) {
      // Both leaves meet along the same tangent at the facade.
      const other = smooth.get(returning ? branch.origin : branch.rejoin.index)!;
      exit.add(curb(other).sub(end).normalize()).normalize();
    }
    const handle = Math.min(0.85, delta.length() * 0.36);
    const curve = new THREE.CubicBezierCurve3(mouth, mouth.clone().addScaledVector(entry, handle),
      end.clone().addScaledVector(exit, -handle), end);
    let a: Frame = { p: mouth, side: up.clone().cross(entry), normal: up };
    for (let j = 1; j <= count; j++) {
      const u = j / count;
      const tangent = curve.getTangent(u);
      const side = up.clone().cross(tangent).normalize();
      const p = mouth.clone().lerp(curve.getPoint(u), Math.cos(fold));
      if (j % 2) p.y += Math.sin(fold) * delta.length() / count;
      const b = { p, normal: tangent.clone().cross(side), side };
      paving(a, b, branchHalf);
      strip(a, b, -branchHalf, -0.03, branchHalf * 2, 0, paper);
      for (const s of [-1, 1]) strip(a, b, s * branchHalf, -0.03, 0, 0.055, paper);
      a = b;
    }
  }

  let start = 0, drawnHead = -1, nextBranch = Infinity;
  geometry.setDrawRange(0, 0);
  // Solve a turn at a time, keeping a quarter-turn open across batches.
  function needsPlan(ceiling: number) { return ceiling >= plannedCeiling + 1.5; }
  function plan(arrivals: Arrival[], ceiling: number) {
    plannedCeiling = ceiling;
    const blocks = arrivals.map(a => a.envelope);
    const doors = arrivals.flatMap(a => a.ports ?? []);
    while (last * rise + 1.6 < ceiling) {
      const previous = [];
      for (let i = Math.max(0, last - 180); i <= last; i++) previous.push(point(i));
      let next = routeRoad(last, lane, blocks, ceiling, 80, doors, previous);
      if (next.length < 20 && (last + 20) * rise + 1.6 <= ceiling) {
        next = routeRoad(last, lane, blocks, ceiling, 80, doors, previous, tightClearance);
      }
      if (next.length < 20) break;
      if (!last) path.set(0, next[0]);
      for (const candidate of next.slice(0, next.length - 19)) {
        const a = point(last);
        path.set(last + 1, candidate);
        const b = point(last + 1);
        const delta = b.clone().sub(a);
        const center = a.lerp(b, 0.5);
        const y = center.y;
        center.y += 0.65;
        const box = new OBB(center, new THREE.Vector3(half + 0.25, 1, delta.length() / 2 + half),
          new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(Math.atan2(delta.x, delta.z))));
        let support = Infinity, fallback = Infinity, clear = 0;
        for (const { envelope, landed, sweep } of arrivals) {
          const base = envelope.center.y - envelope.halfSize.y;
          if (base > y + 1.8) continue;
          if (base <= b.y && envelope.center.y + envelope.halfSize.y >= b.y - 0.12) {
            const distance = envelope.clampPoint(b, new THREE.Vector3()).distanceToSquared(b);
            if (distance <= 2.5 ** 2) support = Math.min(support, landed);
            if (distance <= 6.2 ** 2) fallback = Math.min(fallback, landed);
          }
          if (landed > clear && sweep.some(s => s.intersectsOBB(box))) clear = landed;
        }
        lane = candidate;
        reserved.set(++last, box);
        if (last >= 4) cacheFrame(last - 4);
        release.set(last, Math.max(Number.isFinite(support) ? support : fallback, clear));
        reserved.delete(last - samples);
        if (last - 14 >= nextJunction) connect(last - 14, arrivals);
      }
    }
  }

  const offsets = new Uint32Array(samples + 1);
  let drawnFirst = 0, drawnEnd = 0;
  function cull(visible: Visible) {
    // One contiguous draw, trimmed at both ends of the climb.
    let lo = drawnFirst, hi = drawnEnd;
    while (lo < hi && !visible(smooth.get(lo)!.p, 5)) lo++;
    while (hi > lo && !visible(smooth.get(hi - 1)!.p, 5)) hi--;
    const from = offsets[lo - drawnFirst];
    geometry.setDrawRange(from, offsets[hi - drawnFirst] - from);
    mesh.visible = hi > lo;
    posts.reset();
    for (let i = Math.ceil(lo / spacing) * spacing; i < hi && i < head - 1; i += spacing) {
      const f = smooth.get(i)!;
      const side = i % (spacing * 2) ? -1 : 1;
      if (exits.get(i) === side || exits.get(i + 1) === side || exits.get(i - 1) === side) continue;
      posts.add(f.p, f.side, f.normal, side * half * pavingScale * .89,
        THREE.MathUtils.smoothstep(head - i, 1, 6));
    }
    posts.upload();
  }

  function advance(time: number, dt: number, draw = true) {
    while (ready < last && release.get(ready + 1)! <= time) release.delete(++ready);
    head = Math.min(Math.max(0, ready - 6), head + dt * 12);
    if (!draw || (head === drawnHead && time < nextBranch)) return;
    nextBranch = Infinity;
    drawnHead = head;
    if (head <= 0) { geometry.setDrawRange(0, 0); return; }
    const end = Math.floor(head);
    const first = Math.max(0, end - samples + 8);
    while (start < first - 2) { smooth.delete(start); junctions.delete(start); exits.delete(start); path.delete(start++); }
    cursor = 0;
    drawnFirst = first;
    drawnEnd = end + 2;
    let a: Frame = smooth.get(first)!;
    for (let i = first; i < end + 2; i++) {
      let b: Frame = smooth.get(i + 1)!;
      const fold = 1 - THREE.MathUtils.smoothstep(head - i, -1, 0.5);
      if (fold > 0) {
        const bend = -fold * Math.PI * 0.45;
        const axis = a.side.clone().normalize();
        b = { p: b.p.clone().sub(smooth.get(i)!.p).applyAxisAngle(axis, bend).add(a.p),
          normal: b.normal.clone().applyAxisAngle(axis, bend), side: b.side };
        if (i === end + 1) b.p.lerp(a.p, 1 - (head - end));
      }
      const exit = exits.get(i) ?? exits.get(i + 1);
      const middle = fold ? mix(a, b, 0.5) : roundedMidpoint(a, b);
      const distance = smooth.get(i)!.distance;
      const rails = THREE.MathUtils.smoothstep(head - i, 0, 2);
      const openings = exit ? [exit] : [];
      section(a, middle, i, distance, rails, openings);
      section(middle, b, i, distance + a.p.distanceTo(middle.p), rails, openings);
      const branch = junctions.get(i);
      if (branch && head > i + 1) {
        const t = Math.min(1, (head - i - 1) / 6, (time - branch.open) / 0.65);
        if (t < 1) nextBranch = Math.min(nextBranch, branch.open);
        if (t > 0) crossStreet(i, branch, t);
        if (branch.rejoin && head > branch.rejoin.index + 1) {
          const back = Math.min(t, (head - branch.rejoin.index - 1) / 6);
          if (back > 0) crossStreet(branch.rejoin.index, branch, back, true);
        }
      }
      offsets[i + 1 - first] = cursor * 1.5;
      a = b;
    }
    geometry.setDrawRange(0, cursor * 1.5);
    for (const attr of [positions, colors]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, cursor * 3);
      attr.needsUpdate = true;
    }
  }
  return { plan, needsPlan, advance, clearance, cull };
}
