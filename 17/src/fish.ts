// The two fish and the plants. All of it is worked out here, a few numbers a frame: where each fish is,
// which way it points, how its tail stands, and how far each plant is pushed over. The shader only reads
// them. Neither touches the other: a fish drags the water along (water.ts) and a plant leans with the water. The fish stroll among the plants, then one hides in the bladderwrack while the other counts
// with its nose in the milfoil and comes looking; found, it bolts and they chase round the straw.

import type { Water } from './water';
import { sandH } from './water';
import { strawAt } from './straw';

type V3 = [number, number, number];

const WY = 1.4; // water level, as in scene.wgsl
const WAKE = 0.6;  // how much of its own speed a fish gives the water round it
const DRIFT = 0.7; // how much of the water's speed a fish is carried with
const DRAG = 450;  // how hard moving water pulls on a plant
const SC = 0.5;


interface Plant {
  x: number;
  z: number;
  top: number;   // how high it reaches
  cap: number;   // the furthest it is pushed, in the units its shader bends in
  stiff: number; // how fast it swings back
  off: [number, number];
  vel: [number, number];
}

const plant = (x: number, z: number, top: number, cap: number, stiff: number): Plant => ({ x, z, top, cap, stiff, off: [0, 0], vel: [0, 0] });

// the same plants in the same places as scene.wgsl: five bladderwrack, the hair algae, two clumps of milfoil
const FUCUS: [number, number, number][] = [
  [-0.20, -0.13, 1.30],
  [0.19, -0.15, 1.08],
  [0.24, 0.09, 0.85],
  [-0.04, 0.25, 0.74],
  [0.03, -0.29, 0.66],
];
const PLANTS: Plant[] = [
  ...FUCUS.map(([x, z, size]) => plant(x, z, 0.2 + 0.75 * SC * size, 0.17, 4.6 - size)),
  plant(-0.18, 0.10, 0.87, 0.13, 3.0),
  plant(-0.31, -0.02, 1.2, 0.075, 2.6),
  plant(0.11, 0.31, 1.05, 0.075, 2.8),
];
const MILFOIL = [PLANTS[6], PLANTS[7]];

interface Fish {
  p: V3;
  v: V3;
  d: V3;        // where it points
  tgt: V3;
  speed: number; // how fast it means to go
  pace: number;  // how fast it goes, eased
  tail: number;
  bend: number;
  size: number;
  hue: number;
  due: number;   // seconds until it picks a new place to go
}

export const FISH_FLOATS = 36; // room for three, a fish is three vec4
export const SWAY_FLOATS = PLANTS.length * 4;

export function createFish(water: Water, seed = 7) {
  // mulberry32: the same game every time
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const range = (a: number, b: number) => a + (b - a) * rnd();

  const STROLL = 0.085;
  const fish = (p: V3, size: number, hue: number): Fish => ({
    p, v: [0, 0, 0], d: [1, 0, 0], tgt: [...p] as V3, speed: STROLL, pace: STROLL, tail: 0, bend: 0, size, hue, due: 0,
  });
  const fishes = [fish([0.17, 0.62, 0.02], 1, 0), fish([-0.08, 0.5, -0.17], 0.8, 1)];

  // keep a point inside the water, off the wall, the sand and the straw
  const inside = (q: V3): V3 => {
    const y = Math.min(Math.max(q[1], sandH(q[0], q[2]) + 0.075), WY - 0.13);
    let x = q[0];
    let z = q[2];
    const r = Math.hypot(x, z) || 1e-4;
    const rr = Math.min(r, 0.4 + 0.082 * y - 0.085);
    x *= rr / r;
    z *= rr / r;
    // the straw leans: where it is depends on the height
    const st = strawAt(y);
    const sr = Math.hypot(x - st[0], z - st[1]) || 1e-4;
    if (sr < 0.085) {
      x = st[0] + ((x - st[0]) / sr) * 0.085;
      z = st[1] + ((z - st[1]) / sr) * 0.085;
    }
    return [x, y, z];
  };

  // somewhere beside a plant, anywhere up its height
  const beside = (pl: Plant): V3 => {
    const a = range(0, Math.PI * 2);
    const r = range(0.05, 0.11);
    return inside([pl.x + Math.cos(a) * r, range(0.34, Math.min(pl.top + 0.04, 0.98)), pl.z + Math.sin(a) * r]);
  };
  // between a bladderwrack and the wall, in among its fronds
  const behind = (pl: Plant): V3 => {
    const r = Math.hypot(pl.x, pl.z);
    const k = (r + 0.045) / r;
    return inside([pl.x * k, 0.2 + (pl.top - 0.2) * 0.5, pl.z * k]);
  };
  // on the open side of it
  const before = (pl: Plant): V3 => inside([pl.x * 0.62, 0.2 + (pl.top - 0.2) * 0.6, pl.z * 0.62]);

  type Phase = 'stroll' | 'hide' | 'seek' | 'tag';
  let phase: Phase = 'stroll';
  let clock = 0;
  let until = 5;      // when the stroll or the chase ends
  let hider = 1;      // the small one hides first
  let spot = PLANTS[0];
  let lastSpot = -1;
  let rounds: V3[] = []; // where the seeker looks, in order
  let pause = 0;
  let way = 1;        // which way round the chase goes

  const enter = (next: Phase) => {
    phase = next;
    clock = 0;
    const h = fishes[hider];
    const k = fishes[1 - hider];
    if (next === 'stroll') {
      until = range(7, 11);
      for (const f of fishes) {
        f.speed = STROLL;
        f.due = 0;
      }
    } else if (next === 'hide') {
      let i = Math.floor(range(0, 4));
      if (i === lastSpot) i = (i + 1) % 4;
      lastSpot = i;
      spot = PLANTS[i];
      h.tgt = behind(spot);
      h.speed = 0.14;
      // the other one counts in the milfoil furthest off
      const far = MILFOIL.reduce((a, b) => (Math.hypot(a.x - spot.x, a.z - spot.z) > Math.hypot(b.x - spot.x, b.z - spot.z) ? a : b));
      k.tgt = inside([far.x * 0.8, 0.72, far.z * 0.8]);
      k.speed = STROLL;
    } else if (next === 'seek') {
      // it looks behind one or two wrong plants first
      rounds = [];
      const wrong = [0, 1, 2, 3, 4].filter((i) => PLANTS[i] !== spot).sort(() => rnd() - 0.5);
      for (let i = 0; i < 1 + Math.floor(range(0, 2)); i++) rounds.push(before(PLANTS[wrong[i]]));
      rounds.push(before(spot));
      k.tgt = rounds.shift()!;
      k.speed = 0.105;
      pause = 0;
    } else {
      until = range(5.5, 7.5);
      way = rnd() < 0.5 ? -1 : 1;
      h.speed = 0.25;
      k.speed = 0.22;
    }
  };
  until = 4;

  function direct(dt: number) {
    clock += dt;
    const h = fishes[hider];
    const k = fishes[1 - hider];
    const apart = Math.hypot(h.p[0] - k.p[0], h.p[1] - k.p[1], h.p[2] - k.p[2]);
    const near = (f: Fish) => Math.hypot(f.tgt[0] - f.p[0], f.tgt[1] - f.p[1], f.tgt[2] - f.p[2]) < 0.05;

    if (phase === 'stroll') {
      fishes.forEach((f, i) => {
        f.due -= dt;
        if (f.due > 0 && !near(f)) return;
        f.due = range(3, 6);
        const lead = fishes[0];
        // the small one mostly tags along
        if (i === 1 && rnd() < 0.6) {
          f.tgt = inside([lead.tgt[0] + range(-0.07, 0.07), lead.tgt[1] + range(-0.08, 0.08), lead.tgt[2] + range(-0.07, 0.07)]);
        } else {
          f.tgt = beside(PLANTS[Math.floor(range(0, PLANTS.length))]);
        }
      });
      if (clock > until) enter('hide');
    } else if (phase === 'hide') {
      if ((near(h) && clock > 3) || clock > 9) enter('seek');
    } else if (phase === 'seek') {
      // the hidden one keeps still, and peeks
      const home = behind(spot);
      const r = Math.hypot(spot.x, spot.z);
      const peek = 0.04 * Math.max(0, Math.sin(clock * 1.3));
      h.tgt = [home[0] + (-spot.z / r) * peek, home[1] + 0.015 * Math.sin(clock * 2.1), home[2] + (spot.x / r) * peek];
      h.speed = 0.05;
      if (near(k)) {
        pause += dt;
        if (pause > 0.8) {
          pause = 0;
          k.tgt = rounds.length ? rounds.shift()! : [...h.p] as V3;
        }
      }
      if (apart < 0.115 || clock > 22) enter('tag');
    } else {
      // round the straw, in and out among the plants; the other on its tail
      const a = Math.atan2(h.p[2], h.p[0]) + way * 0.9;
      const r = 0.225 + 0.085 * Math.sin(clock * 2.3);
      h.tgt = inside([Math.cos(a) * r, 0.56 + 0.2 * Math.sin(clock * 1.1 + 1), Math.sin(a) * r]);
      k.tgt = [h.p[0] - h.d[0] * 0.09, h.p[1] - h.d[1] * 0.09, h.p[2] - h.d[2] * 0.09];
      const ease = Math.min(1, Math.max(0, (until - clock) / 2));
      h.speed = 0.15 + 0.10 * ease;
      k.speed = 0.14 + 0.08 * ease;
      if (clock > until) {
        hider = 1 - hider;
        enter('stroll');
      }
    }
  }

  function swim(f: Fish, other: Fish, dt: number) {
    f.pace += (f.speed - f.pace) * (1 - Math.exp(-dt * 3));
    const to: V3 = [f.tgt[0] - f.p[0], f.tgt[1] - f.p[1], f.tgt[2] - f.p[2]];
    const dist = Math.hypot(to[0], to[1], to[2]) || 1e-4;
    const go = (f.pace * Math.min(1, dist / 0.07)) / dist;
    const want: V3 = [to[0] * go, to[1] * go, to[2] * go];

    // round the straw, the way it is already going, not into it
    const st = strawAt(f.p[1]);
    const sr = Math.hypot(f.p[0] - st[0], f.p[2] - st[1]) || 1e-4;
    if (sr < 0.15) {
      const sx = (f.p[0] - st[0]) / sr;
      const sz = (f.p[2] - st[1]) / sr;
      const k = (0.15 - sr) / 0.15;
      const side = f.v[0] * -sz + f.v[2] * sx >= 0 ? 1 : -1;
      want[0] += sx * k * 0.22 - sz * side * k * f.pace;
      want[2] += sz * k * 0.22 + sx * side * k * f.pace;
    }
    const r = Math.hypot(f.p[0], f.p[2]) || 1e-4;
    const ox = f.p[0] / r;
    const oz = f.p[2] / r;
    // off the wall
    const edge = 0.4 + 0.082 * f.p[1] - 0.13;
    if (r > edge) {
      const k = Math.min(1, (r - edge) / 0.05);
      want[0] -= ox * k * 0.2;
      want[2] -= oz * k * 0.2;
    }
    // off the sand, under the surface
    const floor = sandH(f.p[0], f.p[2]) + 0.11;
    if (f.p[1] < floor) want[1] += Math.min(1, (floor - f.p[1]) / 0.04) * 0.12;
    if (f.p[1] > WY - 0.18) want[1] -= Math.min(1, (f.p[1] - (WY - 0.18)) / 0.05) * 0.12;
    // round the stone
    const sx = f.p[0] + 0.17;
    const sy = f.p[1] - 0.23;
    const sz = f.p[2] - 0.10;
    const sd = Math.hypot(sx, sy, sz) || 1e-4;
    if (sd < 0.15) {
      const k = ((0.15 - sd) / 0.15) * 0.25;
      want[0] += (sx / sd) * k;
      want[1] += (sy / sd) * k;
      want[2] += (sz / sd) * k;
    }
    // not through each other
    const fx = f.p[0] - other.p[0];
    const fy = f.p[1] - other.p[1];
    const fz = f.p[2] - other.p[2];
    const fd = Math.hypot(fx, fy, fz) || 1e-4;
    if (fd < 0.1) {
      const k = ((0.1 - fd) / 0.1) * 0.3;
      want[0] += (fx / fd) * k;
      want[1] += (fy / fd) * k;
      want[2] += (fz / fd) * k;
    }

    // it cannot change its mind faster than it swims
    const dv: V3 = [want[0] - f.v[0], want[1] - f.v[1], want[2] - f.v[2]];
    const dl = Math.hypot(dv[0], dv[1], dv[2]) || 1e-4;
    const push = Math.min(1, ((0.18 + f.pace * 3.5) * dt) / dl);
    f.v = [f.v[0] + dv[0] * push, f.v[1] + dv[1] * push, f.v[2] + dv[2] * push];
    // the water carries it too: where it swims to is its own doing, where it ends up is not
    const flow = water.sample(f.p[0], f.p[1], f.p[2]);
    const carry = DRIFT * dt;
    f.p = inside([f.p[0] + f.v[0] * dt + flow[0] * carry, f.p[1] + f.v[1] * dt + flow[1] * carry, f.p[2] + f.v[2] * dt + flow[2] * carry]);
    // and it takes some of the water with it
    water.stir(f.p[0], f.p[1], f.p[2], f.v[0] * WAKE, f.v[1] * WAKE, f.v[2] * WAKE, 0.13 * f.size, 6, dt);

    // it points where it goes, and bends into the turn
    const sp = Math.hypot(f.v[0], f.v[1], f.v[2]);
    const old = f.d;
    if (sp > 0.012) {
      const k = 1 - Math.exp(-dt * 7);
      const nd: V3 = [old[0] + (f.v[0] / sp - old[0]) * k, old[1] + ((f.v[1] / sp) * 0.7 - old[1]) * k, old[2] + (f.v[2] / sp - old[2]) * k];
      const nl = Math.hypot(nd[0], nd[1], nd[2]) || 1;
      f.d = [nd[0] / nl, nd[1] / nl, nd[2] / nl];
    }
    const hl = Math.hypot(old[0], old[2]) || 1;
    const turn = ((f.d[0] - old[0]) * (-old[2] / hl) + (f.d[2] - old[2]) * (old[0] / hl)) / dt;
    f.bend += (Math.max(-2, Math.min(2, turn * 0.9)) - f.bend) * (1 - Math.exp(-dt * 6));
    f.tail += (3.5 + 62 * sp) * dt;
  }

  // a plant leans with the water round it, read at three heights, the top counting most
  const HEIGHTS = [0.45, 0.75, 1];
  const WEIGHTS = [0.2, 0.3, 0.5];
  function sway(dt: number) {
    for (const pl of PLANTS) {
      let fx = 0;
      let fz = 0;
      HEIGHTS.forEach((h, i) => {
        const flow = water.sample(pl.x, 0.2 + (pl.top - 0.2) * h, pl.z);
        fx += flow[0] * WEIGHTS[i] * DRAG;
        fz += flow[2] * WEIGHTS[i] * DRAG;
      });
      const k = pl.stiff * pl.stiff;
      const c = 2 * 0.22 * pl.stiff;
      pl.vel[0] += (fx - k * pl.off[0] - c * pl.vel[0]) * dt;
      pl.vel[1] += (fz - k * pl.off[1] - c * pl.vel[1]) * dt;
      pl.off[0] += pl.vel[0] * dt;
      pl.off[1] += pl.vel[1] * dt;
    }
  }

  return {
    fishes,
    plants: PLANTS,
    phase: () => phase,
    // a fright in the middle of the cup: they shoot off toward the wall, then go on with what they were doing
    scare() {
      for (const f of fishes) {
        const r = Math.hypot(f.p[0], f.p[2]) || 1e-4;
        f.v = [f.v[0] + (f.p[0] / r) * 0.3, f.v[1] + 0.05, f.v[2] + (f.p[2] / r) * 0.3];
        f.pace = 0.26;
      }
    },
    step(dt: number) {
      direct(dt);
      swim(fishes[0], fishes[1], dt);
      swim(fishes[1], fishes[0], dt);
      water.step(dt);
      sway(dt);
    },
    // into the uniforms: three vec4 a fish, then one a plant
    write(out: Float32Array, at: number) {
      fishes.forEach((f, i) => {
        const o = at + i * 12;
        const hl = Math.hypot(f.d[0], f.d[2]) || 1;
        const sinP = Math.max(-0.6, Math.min(0.6, f.d[1]));
        out.set([f.p[0], f.p[1], f.p[2], f.size, f.d[0] / hl, f.d[2] / hl, sinP, Math.sqrt(1 - sinP * sinP)], o);
        const sp = Math.hypot(f.v[0], f.v[1], f.v[2]);
        out.set([f.tail, f.bend, 0.7 + 4 * sp, f.hue], o + 8);
      });
      PLANTS.forEach((pl, i) => {
        // however hard it is pushed it only gives so far
        const l = Math.hypot(pl.off[0], pl.off[1]);
        const k = pl.cap / Math.sqrt(1 + l * l);
        out.set([pl.off[0] * k, pl.off[1] * k, 0, 0], at + FISH_FLOATS + i * 4);
      });
    },
  };
}
