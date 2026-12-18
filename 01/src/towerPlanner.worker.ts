import { Box3 } from 'three';
import { flightPath } from './towerPacking';
import { towerPlanner } from './towerPlanner';
import type { Batch, Request } from './towerBackground';

let planner: ReturnType<typeof towerPlanner>;
const batch: Batch = [];
self.onmessage = ({ data }: MessageEvent<Request>) => {
  if ('templates' in data) {
    const houses = data.templates.map(({ routesInFlight, ...house }) => ({
      ...house,
      routesInFlight: routesInFlight.map(({ radius, poses, drop }) => ({
        radius, path: flightPath(poses.map(box => new Box3().copy(box)), drop),
      })),
    }));
    planner = towerPlanner(data.seed, houses, (index, flight) => {
      const { foldIndex, start, duration, base, lift, landing, glide, terrace, plot: { ring, index: lot } } = flight;
      batch.push({ index, plan: { foldIndex, start, duration, base, lift, landing, glide, terrace, plot: { ring, index: lot } } });
    }, undefined, data.halfRadius);
    return;
  }
  planner.planUntil(data.until, data.view);
  self.postMessage(batch);
  batch.length = 0;
};
