// Blowing down the straw. The air comes out where the straw stands in the sand and goes up round it as
// bubbles; rising, it takes the water with it, so the water climbs in the middle, spreads under the surface
// and comes back down the wall. The bubbles are a handful of points the shader draws as beads.

import type { Water } from './water';

const WY = 1.4;      // water level, as in scene.wgsl
const MOUTH = 0.23;  // where the straw goes into the sand
const BUBBLES = 16;

export const STRAW_FLOATS = BUBBLES * 4 + 4;

export function createStraw(water: Water) {
  // x, y, z, radius (0: none), and for each its own wobble
  const beads = new Float32Array(BUBBLES * 4);
  const phase = new Float32Array(BUBBLES);
  let breath = 0;   // 0..1, eased: nobody blows all at once
  let owed = 0;     // bubbles not yet let go
  let trouble = 0;  // how broken the surface is round the straw
  let clock = 0;
  let n = 1;
  // a cheap scatter, the same every time
  const rnd = () => {
    n = (n * 16807) % 2147483647;
    return n / 2147483647;
  };

  return {
    breath: () => breath,
    step(dt: number, blowing: boolean) {
      clock += dt;
      breath += ((blowing ? 1 : 0) - breath) * (1 - Math.exp(-dt * (blowing ? 5 : 2.5)));
      if (breath > 0.02) {
        // the plume: up along the straw, hardest low down
        water.stir(0, 0.36, 0, 0, 0.75 * breath, 0, 0.15, 12 * breath, dt);
        water.stir(0, 0.62, 0, 0, 0.6 * breath, 0, 0.15, 8 * breath, dt);
        water.stir(0, 0.9, 0, 0, 0.45 * breath, 0, 0.15, 5 * breath, dt);
        owed += breath * 7 * dt;
      }
      for (let i = 0; i < BUBBLES; i++) {
        const o = i * 4;
        if (beads[o + 3] === 0) {
          if (owed < 1) continue;
          owed -= 1;
          const a = rnd() * Math.PI * 2;
          const r = 0.05 + rnd() * 0.025;
          beads[o] = Math.cos(a) * r;
          beads[o + 1] = MOUTH;
          beads[o + 2] = Math.sin(a) * r;
          beads[o + 3] = 0.010 + rnd() * rnd() * 0.02;
          phase[i] = rnd() * 6.28;
          continue;
        }
        // a bubble goes up by itself, the bigger the faster, wobbling, and with the water round it
        const size = beads[o + 3];
        const flow = water.sample(beads[o], beads[o + 1], beads[o + 2]);
        const wob = 0.035 * Math.sin(clock * 9 + phase[i]);
        beads[o] += (flow[0] + Math.cos(phase[i]) * wob) * dt;
        beads[o + 1] += (0.22 + size * 9 + flow[1] * 0.5) * dt;
        beads[o + 2] += (flow[2] + Math.sin(phase[i]) * wob) * dt;
        // beside the straw, not in it, and not off across the cup
        const r = Math.hypot(beads[o], beads[o + 2]) || 1e-4;
        const rr = Math.min(Math.max(r, 0.04 + size), 0.165);
        beads[o] *= rr / r;
        beads[o + 2] *= rr / r;
        // at the surface it is gone, and the surface knows
        if (beads[o + 1] > WY - size) {
          beads[o + 3] = 0;
          trouble = Math.min(1, trouble + 0.3);
        }
      }
      owed = Math.min(owed, 2);
      trouble *= Math.exp(-dt * 1.6);
    },
    // sixteen beads, then how troubled the surface is and whether there is a bead at all
    write(out: Float32Array, at: number) {
      out.set(beads, at);
      let any = 0;
      for (let i = 0; i < BUBBLES; i++) if (beads[i * 4 + 3] > 0) any = 1;
      out.set([trouble, any, 0, 0], at + BUBBLES * 4);
    },
  };
}
