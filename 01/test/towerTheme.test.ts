import { expect, it } from 'vitest';
import { startsAtNight } from '../src/towerTheme';

it.each([
  [0, 0, true],
  [6, 59, true],
  [7, 0, false],
  [17, 59, false],
  [18, 0, true],
  [23, 59, true],
] as const)('uses local time at %i:%i', (hour, minute, night) => {
  expect(startsAtNight(null, new Date(2026, 5, 1, hour, minute))).toBe(night);
});

it('respects explicit day and night links over the local clock', () => {
  expect(startsAtNight('1', new Date(2026, 5, 1, 23))).toBe(false);
  expect(startsAtNight('0', new Date(2026, 5, 1, 12))).toBe(true);
});
