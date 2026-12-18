import { MathUtils } from 'three';

export const walkSpeed = 1.125;
export const beatSeconds = 60 / 125;

// Two footfalls per full cycle. A longer stride covers the same ground in fewer steps.
export function strideFor(kind: string) {
  const steps = ['ostrich', 'jester', 'snail'].includes(kind)
    ? 2
    : ['dog', 'ant', 'hedgehog', 'caterpillar', 'butterfly', 'tiny', 'crab', 'chick', 'mouse'].includes(kind)
      ? 8
      : 4;
  return (walkSpeed * beatSeconds * 8) / steps;
}

// Each walker has a different interval and alternates glances towards and away from us.
export function glance(time: number, seed: number) {
  const cycle = time / (3.4 + seed * 2.8) + seed * 7;
  const t = cycle % 1;
  const turn = MathUtils.smoothstep(t, 0, 0.07) * (1 - MathUtils.smoothstep(t, 0.17, 0.29));
  return turn * (Math.floor(cycle) % 2 ? 0.53 : -0.69);
}
