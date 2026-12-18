// Blowing down the straw. The straw leans, so its foot stands out from the middle of the cup, and that is
// where the air comes out of the sand: a cascade of bubbles, small ones and a few big, each on its own
// wavering way up, the big ones faster. Rising, they take the water with them, so the water climbs over the
// foot, spreads under the surface and comes back down the wall. At the surface a bubble sits a moment
// before it breaks. The bubbles are points with a size: the shader gives them their shape.

import type { Water } from './water';

const WY = 1.4;      // water level, as in scene.wgsl
const MOUTH_Y = 0.22; // where the straw goes into the sand
const BUBBLES = 160;

// the straw's lean, as in scene.wgsl: five degrees about the point where it goes through the lid
const PIVOT = 1.73;
const LEAN: [number, number] = [0.966, -0.259];
const SLOPE = Math.tan((5 * Math.PI) / 180);
/** where the straw's middle is at a height: x, z */
export const strawAt = (y: number): [number, number] => [LEAN[0] * SLOPE * (PIVOT - y), LEAN[1] * SLOPE * (PIVOT - y)];
const MOUTH = strawAt(MOUTH_Y);

export const STRAW_FLOATS = BUBBLES * 4 + 4;

export function createStraw(water: Water) {
  // x, y, z, radius (0: none)
  const beads = new Float32Array(BUBBLES * 4);
  // each its own wobble, its own way out from the middle, and once at the surface how long it has left
  const phase = new Float32Array(BUBBLES);
  const drift = new Float32Array(BUBBLES * 2);
  const left = new Float32Array(BUBBLES);
  let breath = 0;   // 0..1, eased: nobody blows all at once
  let owed = 0;     // bubbles not yet let go
  let trouble = 0;  // how broken the surface is over them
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
      breath += ((blowing ? 1 : 0) - breath) * (1 - Math.exp(-dt * (blowing ? 6 : 3)));
      if (breath > 0.02) {
        // the plume: straight up from the foot, hardest low down
        water.stir(MOUTH[0], 0.36, MOUTH[1], 0, 0.85 * breath, 0, 0.15, 12 * breath, dt);
        water.stir(MOUTH[0], 0.62, MOUTH[1], 0, 0.7 * breath, 0, 0.16, 9 * breath, dt);
        water.stir(MOUTH[0], 0.9, MOUTH[1], 0, 0.55 * breath, 0, 0.17, 6 * breath, dt);
        owed += breath * 80 * dt;
      }
      for (let i = 0; i < BUBBLES; i++) {
        const o = i * 4;
        if (beads[o + 3] === 0) {
          if (owed < 1) continue;
          owed -= 1;
          const a = rnd() * Math.PI * 2;
          const r = 0.045 + rnd() * 0.03;
          beads[o] = MOUTH[0] + Math.cos(a) * r;
          beads[o + 1] = MOUTH_Y + rnd() * 0.04;
          beads[o + 2] = MOUTH[1] + Math.sin(a) * r;
          // mostly small, now and then a big one
          const big = rnd();
          beads[o + 3] = 0.007 + 0.011 * rnd() + 0.034 * big * big * big;
          phase[i] = rnd() * 6.28;
          const out = 0.015 + rnd() * 0.05;
          drift[i * 2] = Math.cos(a) * out;
          drift[i * 2 + 1] = Math.sin(a) * out;
          left[i] = 0;
          continue;
        }
        const size = beads[o + 3];
        const flow = water.sample(beads[o], beads[o + 1], beads[o + 2]);
        if (left[i] > 0) {
          // at the surface: it rides the water a moment, then it is gone, and the surface knows
          beads[o] += flow[0] * dt;
          beads[o + 2] += flow[2] * dt;
          beads[o + 1] = WY - size * 0.55;
          left[i] -= dt;
          if (left[i] <= 0) {
            beads[o + 3] = 0;
            trouble = Math.min(1, trouble + 0.04 + size * 3);
          }
          continue;
        }
        // going up: by itself, the bigger the faster, in a waver that turns as it goes, and with the water
        const sway = 0.06 + 0.9 * size;
        const turn = clock * (11 - size * 110) + phase[i];
        beads[o] += (flow[0] + drift[i * 2] + Math.cos(turn) * sway) * dt;
        beads[o + 1] += (0.22 + size * 5 + flow[1] * 0.6) * dt;
        beads[o + 2] += (flow[2] + drift[i * 2 + 1] + Math.sin(turn * 0.83 + 1) * sway) * dt;
        // in their column, and inside the glass
        const dx = beads[o] - MOUTH[0];
        const dz = beads[o + 2] - MOUTH[1];
        const d = Math.hypot(dx, dz) || 1e-4;
        if (d > 0.2) {
          beads[o] = MOUTH[0] + (dx / d) * 0.2;
          beads[o + 2] = MOUTH[1] + (dz / d) * 0.2;
        }
        const r = Math.hypot(beads[o], beads[o + 2]) || 1e-4;
        const wall = 0.4 + 0.082 * beads[o + 1] - 0.03 - size;
        if (r > wall) {
          beads[o] *= wall / r;
          beads[o + 2] *= wall / r;
        }
        if (beads[o + 1] > WY - size * 0.55) left[i] = 0.15 + rnd() * 0.5;
      }
      owed = Math.min(owed, 6);
      trouble *= Math.exp(-dt * 1.4);
    },
    // the beads, then how troubled the surface is, whether there is a bead at all, and where they come up
    write(out: Float32Array, at: number) {
      out.set(beads, at);
      let any = 0;
      for (let i = 0; i < BUBBLES; i++) if (beads[i * 4 + 3] > 0) any = 1;
      out.set([trouble, any, MOUTH[0], MOUTH[1]], at + BUBBLES * 4);
    },
  };
}
