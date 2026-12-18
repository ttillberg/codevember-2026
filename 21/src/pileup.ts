import { walkSpeed } from './motion';
import type { march } from './march';
import * as T from 'three';

type Walker = {
  root: T.Group;
  width: number;
  move: (distance: number, time: number, stop: number, cameraX: number, lean: number) => number;
};

// Contact at the head or body, ignoring thin whiskers, wings and tools.
const radii: Record<string, number> = {
  captain: 0.49,
  dog: 0.75,
  rabbit: 0.46,
  punk: 0.46,
  turtle: 0.88,
  caterpillar: 1.01,
  snail: 0.74,
  heavy: 0.61,
  round: 0.59,
  ostrich: 0.49,
  hedgehog: 0.62,
  ant: 0.44,
  jester: 0.43,
  hook: 0.44,
  butterfly: 0.43,
  tiny: 0.27,
  mouse: 0.49,
  frog: 0.47,
};
const { lerp, smoothstep } = T.MathUtils;

const recoil = 0.18;

// Short impulse with one diminishing wobble, back at rest within half a second.
function bonk(age: number) {
  return age < 0 || age > 0.55 ? 0 : Math.sin(age * 19) * Math.exp(-age * 8);
}

export function pileup(walkers: Walker[], band: ReturnType<typeof march>) {
  const line = walkers
    .map((w) => ({
      ...w,
      impact: false,
      home: w.root.position.x,
      radius: radii[w.root.name] ?? w.width * 0.49,
      run: 0,
      brake: 0,
      lean: 0,
      start: 0,
      startBrake: 0,
      startLean: 0,
      target: 0,
      hit: 0,
      struck: Infinity,
      follower: false,
    }))
    .sort((a, b) => b.home - a.home);
  let elapsed = 0,
    paused = false,
    remaining = 0;

  function toggle(stop: boolean, cameraX: number, width: number) {
    paused = stop;
    elapsed = 0;
    for (const p of line) {
      p.start = p.run;
      p.startBrake = p.brake;
      p.startLean = p.lean;
    }
    if (!paused) return;
    const first = line.findIndex((p) => p.home + p.run <= cameraX + width / 2);
    for (const [i, p] of line.entries()) {
      p.struck = Infinity;
      p.hit = 0;
      p.target = p.start;
      p.follower = false;
      if (first < 0 || i <= first) continue;
      const ahead = line[i - 1];
      const rest = ahead.target - (ahead.follower ? recoil : 0);
      if (p.home + p.run < cameraX - width / 2 - 1 && i > first + 1) {
        // Further back they have time to notice the stop and brake together.
        p.target = Math.max(p.start, rest);
        p.hit = ahead.hit;
        continue;
      }
      const gap = ahead.home - p.home - ahead.radius - p.radius;
      p.target = Math.max(p.start, rest + Math.max(recoil + 0.2, gap));
      p.hit = Math.max(ahead.hit + 0.17, (p.target - p.start) / walkSpeed);
      p.follower = true;
      ahead.struck = p.hit;
    }
  }

  function advance(dt: number) {
    elapsed += dt;
    remaining = 0;
    const step = dt * walkSpeed;
    for (const p of line) {
      p.lean = p.startLean * (1 - smoothstep(elapsed, 0, 0.16));
      if (paused) {
        const age = elapsed - p.hit;
        p.impact = p.follower && age >= 0 && age < dt;
        const approach = p.hit ? Math.min(elapsed / p.hit, 1) : 1;
        p.run = lerp(p.start, p.target, approach);
        p.brake = lerp(p.startBrake, 1, smoothstep(age, 0, 0.14));
        // Lean away on contact. The same impulse nudges the walker ahead forward.
        if (p.follower) {
          p.lean += 0.31 * bonk(age);
          p.run -= Math.min(recoil, p.target) * smoothstep(age, 0, 0.18);
        }
        p.lean -= 0.29 * bonk(elapsed - p.struck);
      } else {
        // Let the floor carry stopped walkers back into formation. Each
        // starts stepping again when its original gap has opened.
        p.run = Math.max(0, p.run - step);
        p.brake = p.startBrake * (1 - smoothstep(elapsed - p.start / walkSpeed, 0, 0.13));
      }
      p.root.position.x = p.home + p.run;
      remaining = Math.max(remaining, p.run);
    }
    return paused ? 0 : step;
  }

  function pose(distance: number, time: number, cameraX: number, width: number, selected?: T.Group) {
    for (const [id, p] of line.entries()) {
      p.root.visible = selected
        ? p.root === selected
        : Math.abs(p.root.position.x - cameraX) < width / 2 + p.width + 0.65;
      if (p.root.visible) {
        const phase = p.move(distance + p.run, time, p.brake, cameraX, p.lean);
        band.walker(
          id,
          p.root.name,
          (2 * (p.root.position.x - cameraX)) / width,
          p.brake < 0.95,
          p.impact,
          phase,
        );
      }
      p.impact = false;
    }
    band.conduct(distance / walkSpeed + (paused ? elapsed : 0));
  }
  return {
    toggle,
    advance,
    pose,
    get recovering() {
      return remaining > 0;
    },
  };
}
