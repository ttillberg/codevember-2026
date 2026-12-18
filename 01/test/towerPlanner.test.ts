import { expect, it } from 'vitest';
import { Box3, Vector3 } from 'three';
import { glidePose, randomGlide, sampleFlight } from '../src/towerPacking';
import { frontDistance, towerPlanner } from '../src/towerPlanner';

it('keeps the same flights when the worker plans in variable batches', () => {
  const view = { aspect: 402 / 682, yaw: 0.6, fov: 34, zoom: 1 };
  const path = sampleFlight(() => new Box3(new Vector3(-1, 0, -1), new Vector3(1, 2, 1)), 6);
  const houses = Array.from({ length: 8 }, () =>
    ({ routesInFlight: [{ path, radius: 3 }, { path, radius: 4 }], height: 2, deck: 2, halfSize: 1, roofType: 'flat' }));
  function run(times: number[]) {
    const arrivals: number[][] = [];
    const planner = towerPlanner(1701, houses, (index, plan) => {
      arrivals.push([index, plan.foldIndex, plan.start, plan.duration, plan.lift, ...plan.landing.elements]);
    });
    for (const until of times) planner.planUntil(until, view);
    return arrivals;
  }
  const reference = run([7]);
  expect(reference.some(([, fold]) => fold === 1)).toBe(true);
  expect(run([1, 1.33, 2, 4.1, 5, 6.7, 7])).toEqual(reference);
});

it('paces compact arrivals and keeps building beyond the first minute', () => {
  const path = sampleFlight(() => new Box3(new Vector3(-1.4, 0, -1.4), new Vector3(1.4, 2, 1.4)), 6);
  const houses = Array.from({ length: 18 }, (_, i) =>
    ({ routesInFlight: [{ path, radius: 5 }], height: 1.5 + i % 4, deck: 1.5 + i % 4, halfSize: 1.5, roofType: 'flat' }));
  const starts: number[] = [];
  const planner = towerPlanner(1701, houses, (_, plan) => starts.push(plan.start), undefined, true);
  planner.planUntil(120, { aspect: 402 / 682, yaw: .6, fov: 34, zoom: 1 });
  expect(starts.at(-1)).toBeGreaterThan(118);
  for (let i = 1; i < starts.length; i++) {
    expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(.29);
    expect(starts[i] - starts[i - 1]).toBeLessThan(2);
  }
  const heights = planner.plots.map(plot => plot.height);
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(15);
});

it.each([
  { mobile: true, start: 94, duration: 3 },
  { mobile: false, start: 98, duration: 5 },
])('finishes the opening in $duration seconds', ({ mobile, start, duration }) => {
  expect(frontDistance(0, mobile)).toBe(start);
  expect(frontDistance(duration / 2, mobile)).toBe((start + 46) / 2);
  expect(frontDistance(duration - .01, mobile)).toBeGreaterThan(46);
  expect(frontDistance(duration, mobile)).toBe(46);
  expect(frontDistance(60, mobile)).toBe(46);
});

it('preserves the final approach', () => {
  const glide = randomGlide(() => .5);
  const high = { ...glide, entryLift: 25 };
  expect(glidePose(0, high).elements[13]).toBe(25);
  for (const t of [.5, .75, .95, 1]) expect(glidePose(t, high)).toEqual(glidePose(t, glide));
});
