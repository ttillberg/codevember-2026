import { cantilever, outerLimit, terraceBetween } from './towerTerraces';
import * as THREE from 'three';
import { randomLanding, landingOrder, topEntry, randomGlide, makePlots, planFlight, type flightPath, type Plot, type Flight } from './towerPacking';
import type { leaveStreet, spiralRoad } from './towerRoad';

export const towerSpin = 0.0475; // radians per second

// Share the opening move with the worker so sheets enter above the wider frame.
export const horizon = THREE.MathUtils.degToRad(.7);
function openingDuration(mobile = false) { return mobile ? 3 : 5; }
export function openingProgress(seconds: number, mobile = false) {
  return THREE.MathUtils.smoothstep(seconds, 0, openingDuration(mobile));
}
export function frontDistance(seconds: number, mobile = false) {
  const townView = 46;
  return THREE.MathUtils.lerp(mobile ? 94 : 98, townView, openingProgress(seconds, mobile));
}

export type Template = {
  routesInFlight: { path: ReturnType<typeof flightPath>; radius: number }[];
  height: number; deck: number; halfSize: number; roofType: string;
};
export type PlanningView = { yaw: number; pitch?: number; aspect: number; fov: number; zoom: number; mobile?: boolean };
type Street = { leaveStreet: typeof leaveStreet; clearance: ReturnType<typeof spiralRoad>['clearance'] };

export function towerPlanner(seed: number, houses: Template[], emit: (index: number, plan: Flight & { foldIndex: number }) => void, road?: Street, halfRadius = false) {
  THREE.MathUtils.seededRandom(seed);
  const random = () => THREE.MathUtils.seededRandom();
  const plots = makePlots(random, halfRadius);
  const nextFold = new Map<Template, number>();
  const busy = new Map<Template, Flight>();
  const decks = new Map<Plot, number>();
  let planned = 0, plannedTop = 0, plannedFocus = 4;
  let next = 0, laneIndex = 0, lastStart = 0;
  const shared = new Map<Plot, number>();
  let lastTerrace = -Infinity, lastLookout = 0;
  let camera: PlanningView;
  function grow() {
    const active = [...busy.values()];
    const yaw = camera.yaw + planned * towerSpin;
    const d = Math.min(36, 24 + 0.9 * planned) * camera.zoom / Math.min(1, camera.aspect);
    // A compact ring can get boxed in by its neighbours. Relax the
    // ranking after a missed beat, keeping the flight collision checks.
    const widen = planned - lastStart > 0.55;
    const unavailable = new Set(active.map(a => a.plot));
    for (const [peer, until] of shared) {
      if (planned < until) unavailable.add(peer);
      else shared.delete(peer);
    }
    const ranked = landingOrder(plots, unavailable, widen);
    // Give recessed roofs priority. If a roof falls several houses below
    // the active skyline, don't let it starve the other landing sites.
    const low = Math.min(...plots.filter(p => p.height < p.limit && p.height >= plannedTop - 14)
      .map(p => p.height));
    const glide = randomGlide(random, yaw);
    // Interleave near and far entrances so the unfolded sheets have room.
    const lane = ((laneIndex * 0.618034) % 1 - 0.5) * 1.8;
    // From above, screen-up points away from the tower. Move the entry
    // lanes toward the camera so every flight still starts above the roofs.
    const laneDepth = (laneIndex++ % 5) - 2;
    // Keep the original sweep of the paper independent of camera framing.
    const approach = camera.pitch ?? 0.54 - 0.24 * THREE.MathUtils.smoothstep(planned, 4, 36);
    const depth = THREE.MathUtils.lerp(laneDepth * Math.min(8, d * 0.2),
      Math.min(17, d * 0.42) + laneDepth * 2.2,
      THREE.MathUtils.smoothstep(approach, 0.55, 1.25));
    const duration = 2.65 + random() * 1.2;
    const firstTurn = Math.floor(random() * 4);
    const cutoff = Math.max(low, ranked[0]?.score ?? 0) + 4.5;
    const pairs = new Map<Plot, ReturnType<typeof terraceBetween>>();
    const canUnfold = planned - lastTerrace >= .7;
    if (canUnfold) {
      for (const { plot, score } of ranked) {
        if (!decks.has(plot) || plot.height + 3 >= plot.limit || score > cutoff + (halfRadius ? 0 : 4)) continue;
        const pair = terraceBetween(plot, plots, decks, unavailable, laneIndex % 2 === 0);
        if (pair) pairs.set(plot, pair);
      }
      if (pairs.size) ranked.sort((a, b) => Number(pairs.has(b.plot)) - Number(pairs.has(a.plot)));
    }
    for (const { plot, score } of ranked) {
      // Wait for a low landing to clear instead of growing isolated spires.
      if (!widen && score > cutoff && !pairs.has(plot)) break;
      if (plot.height > low + 9 && planned - lastStart < 1.5) continue;
      const final = plot.height + 3 >= plot.limit;
      const pool = houses.filter(h => !busy.has(h) && (final ? h.roofType !== 'flat' : h.roofType !== 'gable'));
      if (!pool.length) continue;
      const h = pool[Math.floor(random() * pool.length)];
      const foldIndex = nextFold.get(h) ?? 0;
      const { path, radius } = h.routesInFlight[foldIndex];
      glide.entry = topEntry(yaw, approach, d, plannedFocus,
        camera.fov, camera.aspect, radius, lane, depth);
      if (camera.pitch === undefined && planned < openingDuration(camera.mobile)) {
        const opening = frontDistance(planned, camera.mobile) * camera.zoom / Math.min(1, camera.aspect);
        // The tilted approach puts the sheet farther back than its lane.
        const actualDepth = glide.entry.x * Math.sin(yaw) + glide.entry.z * Math.cos(yaw);
        const aboveFrame = topEntry(yaw, horizon, opening, plannedFocus,
          camera.fov, camera.aspect, radius, lane, actualDepth);
        glide.entryLift = Math.max(0, aboveFrame.y - glide.entry.y);
      }
      const base = decks.get(plot) ?? plot.height;
      const proposal = randomLanding(plot, random);
      let target = road ? road.leaveStreet(proposal, plot.ring, base, h.height, h.halfSize) : proposal;
      // The street may have moved the proposed landing off its roof.
      const roof = plot.lot.center;
      if (base > 0 && (planned - lastStart > 1 || Math.hypot(target.x - roof.x, target.z - roof.z) > 2.05)) {
        // Try the same roof from a different side of the bend.
        const angle = random() * Math.PI * 2;
        const offset = random() * 1.9;
        const retry = { x: roof.x + offset * Math.cos(angle), z: roof.z + offset * Math.sin(angle),
          angle: proposal.angle };
        target = road ? road.leaveStreet(retry, plot.ring, base, h.height, h.halfSize) : retry;
        if (Math.hypot(target.x - roof.x, target.z - roof.z) > 2.05) continue;
      }
      let plan: Flight | undefined;
      const pair = pairs.get(plot);
      if (pair) {
        const { peer, terrace } = pair;
        const { x, z, angle, top } = terrace;
        // Both supporting roofs fold down before contact. Keep every
        // other obstacle and the full moving-sheet collision test.
        const clearance = road?.clearance(top);
        plan = planFlight(plot, plots.filter(p => p !== peer), active, path,
          planned, duration, firstTurn, glide, top, { x, z, angle }, clearance);
        if (plan) {
          plan.terrace = terrace;
          lastTerrace = planned;
          shared.set(peer, planned + duration + 1.45);
          decks.set(peer, top);
          peer.height = top;
        }
      }
      if (!plan && !widen && score > cutoff) continue;
      if (!plan && base > 0 && planned - lastLookout >= 1.6 && canUnfold) {
        const clearance = road?.clearance(base);
        const deck = cantilever(plot, plots, base, firstTurn, clearance);
        if (deck) {
          const { x, z, angle, top } = deck;
          plan = planFlight(plot, plots, active, path, planned, duration, firstTurn,
            glide, top, { x, z, angle }, clearance);
          if (plan) {
            plan.terrace = deck;
            lastLookout = lastTerrace = planned;
          }
        }
      }
      if (!plan) {
        const r = Math.hypot(target.x, target.z);
        const limit = outerLimit(halfRadius);
        if (r > limit) {
          target.x *= limit / r;
          target.z *= limit / r;
        }
        plan = planFlight(plot, plots, active, path, planned, duration, firstTurn,
          glide, base, target, road?.clearance(base));
      }
      if (!plan) continue;
      plot.lot.copy(plan.footprint);
      plot.height = plan.base + h.height;
      if (h.roofType === 'gable') plot.limit = plot.height;
      decks.set(plot, plan.base + h.deck);
      busy.set(h, plan);
      lastStart = planned;
      nextFold.set(h, (foldIndex + 1) % h.routesInFlight.length);
      emit(houses.indexOf(h), { ...plan, foldIndex });
      plannedTop = Math.max(plannedTop, plot.height);
      return;
    }
  }

  // Fixed simulation ticks keep the reservations independent of rendering.
  // A rig stays occupied through the last facade fold and one playback frame.
  function planUntil(until: number, view: PlanningView) {
    camera = view;
    while (planned < until) {
      planned += 0.1;
      for (const [h, f] of busy) if (planned >= f.start + f.duration + 1.45) busy.delete(h);
      while (planned >= next) {
        grow();
        // Space successful launches, but retry a rejected path quickly.
        // Schedule from this tick so a delay cannot build up a backlog.
        if (halfRadius && lastStart === planned) next = planned + 0.22 + random() * 0.14;
        else next += (0.035 + random() * 0.045) * (planned < 4 ? 2 : 1);
      }
      plannedFocus += (Math.max(4, plannedTop * 0.55, plannedTop - 3) - plannedFocus) * (1 - Math.exp(-0.125));
    }
  }
  return { planUntil, plots, decks };
}
