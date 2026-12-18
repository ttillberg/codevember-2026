import type { Terrace } from './towerTerraces';
import * as THREE from 'three';

import { OBB } from 'three/addons/math/OBB.js';

const halfLot = 1.55;
// Move each level as a neighborhood. Roads and proposed landings use
// the same local axes so the passages move with the surrounding houses.
export function district(height: number) {
  const y = Math.max(0, height - 11);
  return {
    angle: 2.4 + y * 0.012 + 0.044 * Math.sin(y * 0.115),
    x: 1.1 * Math.sin(y * 0.095),
    z: 1.2 * Math.sin(y * 0.087),
  };
}

// Each square sits within an annular sector. Its inner corners determine
// the angular spacing and its outer corners set the next ring's inner edge.
export function makePlots(random: () => number, halfRadius = false) {
  const plots = [];
  let radius = 0;
  for (let ring = 0; ring <= (halfRadius ? 2 : 3); ring++) {
    const count = halfRadius ? [1, 5, 10][ring] : ring === 0 ? 1 : Math.floor(Math.PI / Math.atan2(halfLot, radius - halfLot));
    for (let i = 0; i < count; i++) {
      const angle = i * Math.PI * 2 / count + ring * 0.37;
      const x = Math.sin(angle) * radius;
      const z = Math.cos(angle) * radius;
      const limit = ring < 3 ? Infinity : 4 + random() * 6;
      const rotation = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(angle));
      const lot = new OBB(new THREE.Vector3(x, 0, z), new THREE.Vector3(halfLot, 0, halfLot), rotation);
      plots.push({ halfRadius, ring, index: i, count, x, z, lot, radius, angle, limit,
        get height() { return this.lot.halfSize.y * 2; },
        set height(y: number) { this.lot.center.y = this.lot.halfSize.y = y / 2; },
      });
    }
    radius = Math.hypot(radius + halfLot, halfLot) + halfLot + 0.04;
  }
  return plots;
}

export type Plot = ReturnType<typeof makePlots>[number];

// A reserved landing already contributes to height. Grow out from the core
// without skipping a street or leaving a low plot surrounded by higher walls.
export function landingOrder(plots: Plot[], busy: Set<Plot>, widen = false) {
  const firstGap = plots.find(p => p.height === 0)?.ring ?? Infinity;
  const candidates = [];
  for (const p of plots) {
    if (busy.has(p) || p.height >= p.limit || p.ring > firstGap) continue;
    const ring = plots.filter(q => q.ring === p.ring);
    const i = ring.indexOf(p);
    const prev = ring[(i + ring.length - 1) % ring.length];
    const next = ring[(i + 1) % ring.length];
    if (!p.height && ring.some(q => q.height) && !prev.height && !next.height) continue;
    if (!widen && p.height > Math.min(prev.height, next.height) + 1.5) continue;
    if (!widen && p.ring > 0) {
      const inner = plots.filter(q => q.ring === p.ring - 1);
      const support = inner.reduce((a, b) =>
        Math.cos(a.angle - p.angle) > Math.cos(b.angle - p.angle) ? a : b);
      if (p.height >= support.height) continue;
    }
    candidates.push({ plot: p, score: p.height + p.ring * 3 });
  }
  return candidates.sort((a, b) => a.score - b.score || a.plot.ring - b.plot.ring);
}

const steps = 24;

// Start with a shallow crease, then catch up before the closing hinges.
export function foldTime(flight: number) {
  const catchUp = THREE.MathUtils.smoothstep(flight, 0.3, 0.82);
  // Brake even the last hinge, including the wall on roof-first arrivals.
  const brake = Math.max(0, (flight - 0.85) / 0.15);
  return flight * (0.46 + 0.54 * catchUp) + (1 - flight) * brake ** 2;
}

// Keep the last hinge moving into contact. Easing it to rest in the air
// makes the house look finished while it is still falling.
export function foldProgress(t: number) {
  return {
    wall: THREE.MathUtils.smoothstep(t ** 1.15, 0, 0.72),
    roof: t ** 6,
    cap: t ** 9,
  };
}

// Air resistance builds close to the roof. Apply it to both the spiral
// and the extra clearance so recessed landings soften at the same time.
export const elevation = (t: number) => (1 - t) ** 2 * (1 - 0.65 * t ** 6);

// Stay above surrounding roofs until the wings have tucked in, then
// drop the remaining distance into a recessed landing spot.
export const clearance = (t: number) => elevation(t) / (elevation(t) + 0.045 * t * t);

// Position the whole sheet beyond the top frustum plane, measured in the
// tower frame. The margin covers camera travel between animation frames.
export function topEntry(yaw: number, tilt: number, distance: number, focus: number,
  fov: number, aspect: number, radius: number, lane: number, depth = 0) {
  const half = THREE.MathUtils.degToRad(fov / 2);
  const height = (distance - depth) * Math.tan(half);
  const rise = height + (radius + 1.5) / Math.cos(half);
  const side = lane * height * aspect;
  return new THREE.Vector3(side, focus + rise * Math.cos(tilt) + depth * Math.sin(tilt),
    depth * Math.cos(tilt) - rise * Math.sin(tilt))
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
}

export function randomGlide(random: () => number, bearing = 0) {
  const axis = random() < 0.5 ? 'x' as const : 'z' as const;
  const direction = random() < 0.5 ? -1 : 1;
  return {
    entry: new THREE.Vector3(),
    entryLift: 0,
    center: new THREE.Vector3(),
    bearing,
    axis,
    flip: direction * 2 * Math.PI,
    carry: 0,
    spiral: 3.6 + random() * 1.6,
  };
}

type Glide = ReturnType<typeof randomGlide>;

// Blend faster approaches into a linear finish. The extra term and its
// derivative vanish at the join, and the same curve drives collision checks.
export function glidePose(t: number, glide: Glide, matrix = new THREE.Matrix4(), drop = 0, lift = 0) {
  const { axis, flip, center, entry } = glide;
  const u = 1 - t;
  const height = elevation(t) + glide.carry * u * Math.max(0, 1 - u / .22) ** 2;
  // Extra travel for the distant opening blends out before the landing.
  const y = entry.y * height + drop * t * height * 2 + lift * clearance(t)
    + glide.entryLift * Math.max(0, 1 - t * 2) ** 2;
  const radius = Math.hypot(center.x, center.z);
  const start = Math.hypot(entry.x - center.x, entry.z - center.z);
  const endAngle = radius ? Math.atan2(-center.x, -center.z) : glide.bearing;
  const travel = height * (0.65 + 0.35 * u);
  const turn = glide.spiral * travel;
  const angle = endAngle + turn;
  const r = THREE.MathUtils.lerp(radius, start, travel);
  // One complete local somersault or barrel roll inside the spiral.
  // Ease the spin to zero before the folded pose becomes a static instance.
  const rotation = flip * u ** 3 * (1 + 3 * t);
  matrix.makeRotationFromEuler(new THREE.Euler(
    axis === 'x' ? rotation : 0, turn, axis === 'z' ? rotation : 0, 'YXZ',
  ));
  if (t === 1) return matrix.setPosition(0, 0, 0);
  return matrix.setPosition(center.x + r * Math.sin(angle), y, center.z + r * Math.cos(angle));
}

function responsiveness(start: number, spiral: number) {
  const variation = THREE.MathUtils.euclideanModulo(start * 1.618 + spiral * .73, 1);
  return THREE.MathUtils.smoothstep(variation, .32, .82);
}

// Sample the final approach to estimate how much momentum the paper carries.
export function landingFlex(flight: Pick<Flight, 'glide' | 'lift' | 'duration' | 'start'>, drop: number, halfWidth: number) {
  const window = .34;
  const before = glidePose(1 - window / flight.duration, flight.glide, new THREE.Matrix4(), drop, flight.lift);
  const velocity = new THREE.Vector3().setFromMatrixPosition(before).multiplyScalar(-1 / window);
  const speed = velocity.length();
  // Stable per flight without consuming the planner's random sequence.
  const variation = responsiveness(flight.start, flight.glide.spiral);
  const strength = Math.sqrt(THREE.MathUtils.smoothstep(speed, .75, 3.3)) * variation;
  if (!strength) return;
  // Rock as a rigid body about the leading edge of the square footprint.
  // Choosing the dominant component keeps the whole edge in contact.
  const alongX = Math.abs(velocity.x) > Math.abs(velocity.z);
  const sign = Math.sign(alongX ? velocity.x : velocity.z);
  if (!sign) return;
  const axis = alongX ? new THREE.Vector3(0, 0, -sign) : new THREE.Vector3(sign, 0, 0);
  const lateral = Math.hypot(velocity.x, velocity.z);
  const peak = strength * Math.min(.16, .055 + lateral * .056);
  const rise = .13 + .09 * strength;
  const fall = .19 + .14 * strength;
  return (seconds: number, matrix: THREE.Matrix4) => {
    if (seconds <= 0 || seconds >= rise + fall) return matrix.identity();
    // Momentum lifts the trailing edge, then gravity brings it back down.
    const u = seconds < rise ? (rise - seconds) / rise : (seconds - rise) / fall;
    const angle = peak * (1 - u * u);
    const shift = sign * halfWidth * (1 - Math.cos(angle));
    return matrix.makeRotationAxis(axis, angle).setPosition(
      alongX ? shift : 0, halfWidth * Math.sin(angle), alongX ? 0 : shift);
  };
}

// Split both rows along the same axis to leave two gates and a central
// crossing. Pull upper storeys toward the last roof to limit overhangs.
export function randomLanding(plot: Plot, random: () => number) {
  const y = plot.height;
  const { angle: axis, x: dx, z: dz } = district(y);
  const driftWeight = THREE.MathUtils.smoothstep(y, 10, 18);
  const jitter = (random() - 0.5);
  const side = (random() - 0.5);
  const rotation = (random() - 0.5);
  let x: number, z: number, yaw: number;
  if (plot.halfRadius) {
    // Fewer full-sized lots around the core. The outer centres sit at
    // half the normal 13.65 radius, leaving space for the folding walls.
    const bearing = plot.angle + axis + side * 0.12;
    const radial = plot.ring * (13.65 / 4) + jitter * 0.68;
    x = radial * Math.sin(bearing);
    z = radial * Math.cos(bearing);
    yaw = bearing + rotation * 0.65;
  } else if (plot.ring <= 1) {
    const [u,v] = plot.ring === 0 ? [-1,0] : [[1,1],[1,0],[1,-1],[-1,-1],[-1,1]][plot.index];
    const across = u * 2.82 + jitter * (0.72 + driftWeight * 0.60);
    const along = v * 3.48 + side * (0.8 + driftWeight * 0.57);
    x = across * Math.cos(axis) + along * Math.sin(axis);
    z = along * Math.cos(axis) - across * Math.sin(axis);
    yaw = axis + rotation * (0.43 + driftWeight * 0.32);
  } else {
    const split = Math.ceil(plot.count / 2);
    const right = plot.index < split;
    const t = right ? plot.index / (split - 1) : (plot.index - split) / (plot.count - split - 1);
    const bearing = axis + (right ? 0 : Math.PI) + 0.35 + t * (Math.PI - 0.7) +
      (side * (0.11 + driftWeight * 0.045) + 0.06 * Math.sin(y * 0.17)) * Math.sin(t * Math.PI);
    const radial = (plot.ring === 2 ? 10.1 : 13.65) + jitter * (1.15 + driftWeight * 0.57);
    x = radial * Math.sin(bearing);
    z = radial * Math.cos(bearing);
    yaw = bearing + rotation * 0.8;
  }
  x += dx;
  z += dz;
  const roof = plot.lot.center;
  const drift = y ? Math.min(0.82 + driftWeight * 0.12, (1.35 + driftWeight * 0.33) / Math.hypot(x - roof.x, z - roof.z)) : 1;
  return { x: THREE.MathUtils.lerp(roof.x, x, drift), z: THREE.MathUtils.lerp(roof.z, z, drift), angle: yaw };
}

export interface Flight {
  terrace?: Terrace;
  footprint: OBB;
  landing: THREE.Matrix4;
  glide: Glide;
  lift: number;
  plot: Plot;
  base: number;
  turns: number;
  start: number;
  duration: number;
  sweep: OBB[];
  boundsAt: (t: number) => OBB;
}

// Cache only the hinge poses. Each new flight has its own drift and rotation.
export function sampleFlight(pose: (t: number) => THREE.Box3, drop: number) {
  const poses = Array.from({ length: steps * 2 + 1 }, (_, i) => pose(i / (steps * 2)));
  return flightPath(poses, drop);
}

export function flightPath(poses: THREE.Box3[], drop: number) {
  function bounds(t: number, local: Glide, lift: number, landing: THREE.Matrix4) {
    const index = Math.round(t * steps * 2);
    const volume = new OBB().fromBox3(poses[index]);
    const transform = glidePose(t, local, new THREE.Matrix4(), drop, lift).premultiply(landing);
    volume.center.applyMatrix4(transform);
    volume.rotation.setFromMatrix4(transform);
    volume.halfSize.addScalar(0.06);
    return volume;
  }
  function sweep(local: Glide) {
    const matrix = new THREE.Matrix4();
    // Most candidates fail early. Evaluate just the intervals visited,
    // sharing the boundary pose between adjacent intervals and retries.
    const samples: THREE.Box3[] = [];
    const intervals: THREE.Box3[] = [];
    function at(i: number) {
      if (!samples[i]) {
        glidePose(i / (steps * 2), local, matrix, drop);
        samples[i] = poses[i].clone().applyMatrix4(matrix);
      }
      return samples[i];
    }
    return (i: number) => intervals[i] ??= at(2 * i).clone()
      .union(at(2 * i + 1)).union(at(2 * i + 2)).expandByScalar(0.025);
  }
  return { sweep, bounds, poses, drop };
}

// The broad-phase boxes are upright even while the paper inside tumbles.
// Reject separated heights and distant centres before the full OBB test.
function overlaps(a: OBB, b: OBB) {
  if (a.rotation.elements[4] !== 1 || b.rotation.elements[4] !== 1) return a.intersectsOBB(b);
  if (Math.abs(a.center.y - b.center.y) > a.halfSize.y + b.halfSize.y + 1e-8) return false;
  const span = a.halfSize.x + a.halfSize.z + b.halfSize.x + b.halfSize.z;
  if (Math.abs(a.center.x - b.center.x) > span || Math.abs(a.center.z - b.center.z) > span) return false;
  return a.intersectsOBB(b);
}

export function planFlight(plot: Plot, plots: Plot[], active: Flight[], sample: ReturnType<typeof sampleFlight>,
  start: number, duration: number, firstTurn: number, glide: Glide, base = plot.height, target: Pick<Plot, 'x' | 'z' | 'angle'> = plot, road: OBB[] = []): Flight | undefined {
  const extra = Math.max(0, ...plots.map(p => p.height - base + 3));
  // Let facade edges interlock, but keep the core of each stack clear.
  const higher = plots.filter(p => p !== plot && p.height > base).map(p => {
    const core = p.lot.clone();
    if (target !== plot) core.halfSize.x = core.halfSize.z = 1.05;
    return core;
  });
  higher.push(...road);
  // Keep the landing envelope occupied until slower neighboring flights finish.
  const localGlide = (turns: number) => {
    const yaw = target.angle + turns * Math.PI / 2;
    const up = new THREE.Vector3(0, 1, 0);
    const center = new THREE.Vector3(-target.x, 0, -target.z).applyAxisAngle(up, -yaw);
    const entry = glide.entry.clone().applyAxisAngle(up, -yaw).add(center);
    entry.y -= base;
    const bearing = (target.x || target.z ? Math.atan2(target.x, target.z) : glide.bearing) - yaw;
    const startAngle = Math.atan2(glide.entry.x, glide.entry.z) - yaw;
    // Unwrap toward the same direction for every arrival, including plots
    // either side of the -pi/pi seam.
    const spiral = glide.spiral ? 2.4 + THREE.MathUtils.euclideanModulo(startAngle - bearing - 2.4, 2 * Math.PI) : 0;
    const carry = .105 * responsiveness(start, spiral) * THREE.MathUtils.smoothstep(3.85 - duration, 0, .85);
    return { ...glide, center, entry, bearing, spiral, carry };
  };
  const paths = new Map<number, ReturnType<typeof sample.sweep>>();
  function trajectory(turns: number) {
    if (!paths.has(turns)) paths.set(turns, sample.sweep(localGlide(turns)));
    return paths.get(turns)!;
  }
  const landingHeight = base + trajectory(firstTurn)(steps - 1).max.y;
  const footprint = plot.lot.clone();
  footprint.center.set(target.x, 0, target.z);
  footprint.rotation.setFromMatrix4(new THREE.Matrix4().makeRotationY(target.angle));
  footprint.center.y = footprint.halfSize.y = landingHeight / 2;
  for (const other of active) {
    const end = (start + duration - other.start) * steps / other.duration;
    if (other.sweep.slice(Math.floor(end)).some(box => overlaps(box, footprint))) return;
  }
  // Try every hinge direction at normal height before raising the launch.
  for (let k = 0; k < (extra > 0 ? 8 : 4); k++) {
    const lift = k < 4 ? 0 : extra;
    const turns = (firstTurn + k) % 4;
    const path = trajectory(turns);
    const yaw = target.angle + turns * Math.PI / 2;
    const transform = new THREE.Matrix4().makeRotationY(yaw)
      .setPosition(target.x, base, target.z);
    const local = localGlide(turns);
    const boundsAt = (t: number) => sample.bounds(t, local, lift, transform);
    const sweep: OBB[] = [];
    for (let i = 0; i < steps; i++) {
      const box = path(i).clone();
      box.min.y += lift * clearance((i + 1) / steps);
      box.max.y += lift * clearance(i / steps);
      // A wall-anchored sheet can swing below its origin. Allow only the
      // sampling margin at the supporting roof or ground.
      if (box.min.y < -0.026) break;
      const volume = new OBB().fromBox3(box);
      volume.center.applyMatrix4(transform);
      volume.rotation.setFromMatrix4(transform);
      if (higher.some(core => {
        if (!overlaps(volume, core)) return false;
        // A rotating sheet occupies only part of its swept box.
        for (let j = 0; j <= 4; j++) {
          if (boundsAt((i + j / 4) / steps).intersectsOBB(core)) return true;
        }
        return false;
      })) break;
      const blocked = active.some(other => {
        const from = ((start - other.start) * steps + i * duration) / other.duration;
        const to = from + duration / other.duration;
        for (let j = Math.floor(from); j < Math.min(steps, to); j++) {
          if (!overlaps(volume, other.sweep[j])) continue;
          // Swept boxes cover empty corners when two sheets bank past one
          // another. Check their actual orientations at matching times.
          const lo = Math.max(from, j);
          const hi = Math.min(to, j + 1);
          for (let n = 0; n <= 4; n++) {
            const b = THREE.MathUtils.lerp(lo, hi, n / 4);
            const a = i + (b - from) * other.duration / duration;
            if (boundsAt(a / steps).intersectsOBB(other.boundsAt(b / steps))) return true;
          }
        }
        return false;
      });
      if (blocked) break;
      sweep.push(volume);
    }
    if (sweep.length === steps) {
      return { footprint, landing: transform, glide: local, lift, plot, base, turns, start, duration, sweep, boundsAt };
    }
  }
}
