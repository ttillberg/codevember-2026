// The fish under the sand. It lies on its side against the base of the cup, where only someone looking from
// underneath sees it. Touch the sand over it and it wriggles, comes up through the sand, takes one turn
// round the water and dives back in where it came from. The sand it throws up hangs in the water a moment
// and settles over it again.

import type { Water } from './water';
import { sandH } from './water';

type V3 = [number, number, number];

const HOME: V3 = [-0.03, 0.04, -0.09];
const TURN: [number, number] = [-0.1, -0.04]; // the middle of its turn
const WAKE = 0.45;  // seconds it wriggles before it goes
const OUT = 5.2;    // seconds from the base and back to it
const SETTLE = 1.6; // seconds it wriggles itself in again
const RISE = 0.8;   // how high it goes
const SIZE = 1.25;
const PUFFS = 8;

const R = Math.hypot(HOME[0] - TURN[0], HOME[2] - TURN[1]);
const A0 = Math.atan2(HOME[2] - TURN[1], HOME[0] - TURN[0]);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// where it is, s of the way round: a circle that starts and ends at home, up and down again on the way
const along = (s: number): V3 => {
  const a = A0 + s * Math.PI * 2;
  return [TURN[0] + Math.cos(a) * R, HOME[1] + RISE * Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, s))), 0.75), TURN[1] + Math.sin(a) * R];
};

export function createSandFish(water: Water) {
  let clock = -1;  // seconds since it was woken; below 0: at home, asleep
  let p: V3 = [...HOME];
  let d: V3 = [-Math.sin(A0), 0, Math.cos(A0)];
  let roll = 1;    // 1: on its side
  let tail = 0;
  let swing = 0.4;
  let bend = 0;
  let wet = false; // out of the sand
  // the sand in the water: x, y, z, size (0: none), and how each is moving
  const puff = new Float32Array(PUFFS * 4);
  const vel = new Float32Array(PUFFS * 3);
  let next = 0;
  let n = 11;
  const rnd = () => {
    n = (n * 16807) % 2147483647;
    return n / 2147483647 - 0.5;
  };
  // sand thrown up from the bed at a place
  const burst = (x: number, z: number, count: number, kick: number) => {
    for (let i = 0; i < count; i++) {
      const o = next++ % PUFFS;
      const px = x + rnd() * 0.05;
      const pz = z + rnd() * 0.05;
      puff.set([px, sandH(px, pz) + 0.012, pz, 0.012], o * 4);
      vel.set([rnd() * kick, 0.16 + (rnd() + 0.5) * 0.16, rnd() * kick], o * 3);
    }
  };

  return {
    home: HOME,
    awake: () => clock >= 0,
    place: () => p,
    /** somebody touches the sand at a place: true if that woke it */
    poke(x: number, z: number): boolean {
      if (clock >= 0 || Math.hypot(x - HOME[0], z - HOME[2]) > 0.1) return false;
      clock = 0;
      burst(HOME[0], HOME[2], 2, 0.1);
      return true;
    },
    /** steps it on. True on the frame it breaks out of the sand */
    step(dt: number): boolean {
      let broke = false;
      if (clock < 0) {
        tail += 1.6 * dt;
        swing += (0.4 - swing) * (1 - Math.exp(-dt * 3));
      } else {
        clock += dt;
        const s = (clock - WAKE) / OUT;
        const was = p;
        if (s <= 0) {
          // wriggling loose
          tail += 26 * dt;
          swing = 2.4;
        } else if (s < 1) {
          p = along(s);
          const to = along(Math.min(1, s + 0.01));
          const l = Math.hypot(to[0] - p[0], to[1] - p[1], to[2] - p[2]) || 1e-4;
          // nose up only once it is on its way: under the sand it still lies flat
          const tip = smooth(0, 0.03, s) * smooth(1, 0.97, s);
          d = [(to[0] - p[0]) / l, ((to[1] - p[1]) / l) * tip, (to[2] - p[2]) / l];
          roll = 1 - smooth(0.03, 0.13, s) + smooth(0.88, 0.97, s);
          const sp = Math.hypot(p[0] - was[0], p[1] - was[1], p[2] - was[2]) / dt;
          tail += (3.5 + 62 * sp) * dt;
          swing = 0.7 + 4 * sp;
          bend += (1.05 - bend) * (1 - Math.exp(-dt * 4));
          const over = p[1] > sandH(p[0], p[2]);
          if (over !== wet) {
            // through the sand, either way: up it goes
            burst(p[0], p[2], over ? 3 : 4, over ? 0.16 : 0.22);
            broke = over;
            wet = over;
          }
          if (over) water.stir(p[0], p[1], p[2], ((p[0] - was[0]) / dt) * 0.6, ((p[1] - was[1]) / dt) * 0.6, ((p[2] - was[2]) / dt) * 0.6, 0.13 * SIZE, 6, dt);
        } else {
          // back in: it shuffles until the sand lies over it
          p = [...HOME];
          d = [-Math.sin(A0), 0, Math.cos(A0)];
          roll = 1;
          const k = 1 - (clock - WAKE - OUT) / SETTLE;
          tail += (4 + 22 * k) * dt;
          swing = 0.4 + 2 * k;
          bend *= Math.exp(-dt * 5);
          if (k <= 0) clock = -1;
        }
      }
      for (let i = 0; i < PUFFS; i++) {
        const o = i * 4;
        if (puff[o + 3] === 0) continue;
        const v = i * 3;
        const flow = water.sample(puff[o], puff[o + 1], puff[o + 2]);
        // thrown, slowed by the water, then sinking back
        const keep = Math.exp(-dt * 2.4);
        vel[v] *= keep;
        vel[v + 1] = vel[v + 1] * keep - 0.07 * dt;
        vel[v + 2] *= keep;
        puff[o] += (vel[v] + flow[0] * 0.8) * dt;
        puff[o + 1] = Math.max(puff[o + 1] + (vel[v + 1] + flow[1] * 0.8) * dt, sandH(puff[o], puff[o + 2]) + 0.008);
        puff[o + 2] += (vel[v + 2] + flow[2] * 0.8) * dt;
        puff[o + 3] += 0.042 * dt;
        if (puff[o + 3] > 0.14) puff[o + 3] = 0;
      }
      return broke;
    },
    // its three vec4 among the fish, the roll and whether there is sand in the water, then the sand
    write(out: Float32Array, atFish: number, atOdd: number, atPuff: number) {
      const hl = Math.hypot(d[0], d[2]) || 1;
      const sinP = Math.max(-0.92, Math.min(0.92, d[1]));
      out.set([p[0], p[1], p[2], SIZE, d[0] / hl, d[2] / hl, sinP, Math.sqrt(1 - sinP * sinP), tail, bend, swing, 2], atFish);
      let any = 0;
      for (let i = 0; i < PUFFS; i++) if (puff[i * 4 + 3] > 0) any = 1;
      out[atOdd + 1] = any;
      out[atOdd + 2] = Math.cos((roll * Math.PI) / 2);
      out[atOdd + 3] = Math.sin((roll * Math.PI) / 2);
      out.set(puff, atPuff);
    },
  };
}
