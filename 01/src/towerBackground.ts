import * as THREE from 'three';
import type { Flight } from './towerPacking';
import type { PlanningView, Template } from './towerPlanner';

type TemplateData = Omit<Template, 'routesInFlight'> & {
  routesInFlight: { radius: number; poses: THREE.Box3[]; drop: number }[];
};
export type Request = { seed: number; halfRadius: boolean; templates: TemplateData[] } | { until: number; view: PlanningView };
export type Arrival = Pick<Flight, 'terrace' | 'start' | 'duration' | 'base' | 'lift' | 'landing' | 'glide'> & {
  foldIndex: number;
  plot: Pick<Flight['plot'], 'ring' | 'index'>;
  sweep?: Flight['sweep'];
};
export type Batch = { index: number; plan: Arrival }[];

export function backgroundPlanner(seed: number, houses: Template[], enqueue: (index: number, plan: Arrival) => void, halfRadius: boolean) {
  const worker = new Worker(new URL('./towerPlanner.worker.ts', import.meta.url), { type: 'module' });
  const templates = houses.map(({ height, deck, halfSize, roofType, routesInFlight }) => ({
    height, deck, halfSize, roofType,
    routesInFlight: routesInFlight.map(({ radius, path }) => ({ radius, poses: path.poses, drop: path.drop })),
  }));
  worker.postMessage({ seed, halfRadius, templates } satisfies Request);
  let through = 0;
  let pending: Promise<void> | undefined;
  return {
    get through() { return through; },
    request(until: number, view: PlanningView) {
      if (pending) return pending;
      pending = new Promise<void>((resolve, reject) => {
        worker.onerror = event => reject(new Error(event.message));
        worker.onmessage = ({ data }: MessageEvent<Batch>) => {
          for (const { index, plan } of data) {
            // Structured cloning strips Three.js prototypes.
            plan.landing = new THREE.Matrix4().copy(plan.landing);
            plan.glide.entry = new THREE.Vector3().copy(plan.glide.entry);
            plan.glide.center = new THREE.Vector3().copy(plan.glide.center);
            enqueue(index, plan);
          }
          through = until;
          pending = undefined;
          resolve();
        };
        worker.postMessage({ until, view } satisfies Request);
      });
      return pending;
    },
  };
}
