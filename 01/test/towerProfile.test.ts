import { expect, it } from 'vitest';
import { framePacer } from '../src/towerProfile';

it.each([30, 60, 90, 120, 144])('paces a %i Hz display without losing fractional time', hz => {
  const due = framePacer(60);
  const frames = Array.from({ length: hz * 10 }, (_, i) => Math.round(i * 1000 / hz)).filter(due);
  expect(frames).toHaveLength(Math.min(60, hz) * 10);
  if (hz === 120) expect(frames.every((t, i) => t === Math.round(i * 1000 / 60))).toBe(true);
});

it('resumes immediately without a burst of catch-up frames', () => {
  const due = framePacer(60);
  expect([0, 8, 5040, 5048, 5057].filter(due)).toEqual([0, 5040, 5057]);
});
