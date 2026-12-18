import { describe, expect, it } from 'vitest';
import { Box3, Matrix4, Vector3, PerspectiveCamera, Frustum } from 'three';
import { randomLanding, landingOrder, topEntry, elevation, foldTime, foldProgress, glidePose, landingFlex, randomGlide, makePlots, planFlight, sampleFlight } from '../src/towerPacking';

const still = { ...randomGlide(() => 0.5), entry: new Vector3(0, 10, 0), flip: 0, spiral: 0 };
const path = sampleFlight(t => new Box3(
  new Vector3(-1 - 4 * (1 - t), 0, -1), new Vector3(1, 2 * t, 1),
), 10);

describe('tower packing', () => {
  it('packs concentric rings with disjoint rotated footprints', () => {
    const plots = makePlots(() => 0.19);
    expect(new Set(plots.map(p => p.radius)).size).toBe(4);
    expect(plots[0].lot.halfSize.x).toBe(1.55);
    expect(Math.max(...plots.map(p => p.radius))).toBeLessThan(11);
    for (const p of plots) {
      p.height = 4;
      expect(Math.hypot(p.x, p.z)).toBeCloseTo(p.radius);
    }
    expect(plots.some((a, i) => plots.slice(i + 1).some(b => a.lot.intersectsOBB(b.lot)))).toBe(false);
  });

  it('fills a connected ring from the center before opening the next one', () => {
    const plots = makePlots(() => 0.5);
    const order = () => landingOrder(plots, new Set()).map(c => c.plot);
    expect(order()).toEqual([plots[0]]);
    plots[0].height = 4;
    plots[1].height = 3;
    expect(order().filter(p => p.ring === 1)).toEqual([plots[2], plots[5]]);
    expect(order().some(p => p.ring > 1)).toBe(false);
    for (const p of plots.filter(p => p.ring === 1)) p.height = 3;
    expect(order().some(p => p.ring === 2)).toBe(true);
  });

  it('turns the long panel away from a taller neighbor', () => {
    const plots = makePlots(() => 0.5);
    const center = plots.find(p => p.radius === 0)!;
    const left = plots.find(p => p.ring === 1 && p.x < 0 && p.z < 0)!;
    left.height = 12;
    const flight = planFlight(center, plots, [], path, 0, 2, 0, still)!;
    expect(flight.turns).toBe(1);
    expect(flight.sweep.every(box => !box.intersectsOBB(left.lot))).toBe(true);
  });

  it('rejects a landing on an existing road', () => {
    const plots = makePlots(() => 0.5);
    const plot = plots[0];
    const road = plot.lot.clone();
    road.center.y = 0.5;
    road.halfSize.set(2, 0.1, 0.4);
    expect(planFlight(plot, plots, [], path, 0, 2, 0, still, 0, plot, [road])).toBeUndefined();
  });

  it('allows concurrent drops with clearance and defers conflicting ones', () => {
    const plots = makePlots(() => 0.5);
    const center = plots.find(p => p.radius === 0)!;
    const first = planFlight(center, plots, [], path, 0, 2, 0, still)!;
    const outer = plots[plots.length - 1];
    const distant = { ...still, entry: new Vector3(outer.x, 10, outer.z) };
    expect(planFlight(outer, plots, [first], path, 0, 1.5, 0, distant)).toBeDefined();
    expect(planFlight(center, plots, [first], path, 0.1, 1.5, 0, still)).toBeUndefined();
  });

  it('glides at a fixed scale and settles exactly on the landing pose', () => {
    for (const seed of [0.1, 0.55, 0.95]) {
      const glide = randomGlide(() => seed);
      const identity = new Matrix4();
      expect(glidePose(0, glide).equals(identity)).toBe(false);
      for (const t of [0, 0.2, 0.5, 0.75, 0.9, 1]) {
        expect(glidePose(t, glide).determinant()).toBeCloseTo(1);
      }
      expect(glidePose(1, glide).equals(identity)).toBe(true);
    }
  });

  it('flips upside down around X or Z without shifting the spiral', () => {
    for (const axis of ['x', 'z'] as const) {
      const glide = { ...randomGlide(() => 0.6), axis, entry: new Vector3(6, 18, 5) };
      const calm = { ...glide, flip: 0 };
      let lowest = 1;
      for (let i = 0; i <= 80; i++) {
        const pose = glidePose(i / 80, glide);
        const reference = glidePose(i / 80, calm);
        expect(pose.elements.slice(12)).toEqual(reference.elements.slice(12));
        const relative = reference.invert().multiply(pose);
        expect(relative.elements[axis === 'x' ? 0 : 10]).toBeCloseTo(1);
        lowest = Math.min(lowest, relative.elements[5]);
      }
      expect(lowest).toBeLessThan(-0.99);
      expect(glidePose(1, glide).equals(new Matrix4())).toBe(true);
    }
  });

  it('spirals fastest at entry and turns continuously through a soft landing', () => {
    for (const seed of [0.03, 0.25, 0.51, 0.79, 0.99]) {
      const glide = { ...randomGlide(() => seed), entry: new Vector3(7, 18, 5) };
      const at = (t: number) => glidePose(t, glide, new Matrix4(), 11, 3);
      let prev = new Vector3().setFromMatrixPosition(at(0));
      let speed = Infinity;
      for (let i = 1; i < 100; i++) {
        const pos = new Vector3().setFromMatrixPosition(at(i / 100));
        const delta = Math.atan2(prev.x * pos.z - prev.z * pos.x, prev.x * pos.x + prev.z * pos.z);
        expect(delta).toBeGreaterThan(0);
        expect(delta).toBeLessThan(speed);
        expect(pos.y).toBeLessThan(prev.y);
        speed = delta;
        prev = pos;
      }
      expect(speed).toBeLessThan(0.002);
      expect(at(1).equals(new Matrix4())).toBe(true);
    }
  });

  it('starts the entire sheet above the frame for every landing direction', () => {
    const plots = makePlots(() => 0.5);
    const plot = plots.find(p => p.ring === 2)!;
    for (const [aspect, distance, tilt, focus] of [[0.56, 61, 0.3, 32], [1.8, 21, 0.54, 4], [1, 68, 1.4, 120]]) {
      const camera = new PerspectiveCamera(34, aspect, 0.25, 350);
      const yaw = 1.3;
      camera.position.set(0, distance * Math.sin(tilt), distance * Math.cos(tilt))
        .applyAxisAngle(new Vector3(0, 1, 0), yaw);
      camera.position.y += focus;
      camera.lookAt(0, focus, 0);
      camera.updateMatrixWorld();
      const frustum = new Frustum().setFromProjectionMatrix(camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse));
      for (let turn = 0; turn < 4; turn++) {
        const entry = topEntry(yaw, tilt, distance, focus, 34, aspect, 9, turn % 2 ? -0.6 : 0.6);
        const flight = planFlight(plot, plots, [], path, 0, 3, turn, { ...still, entry, spiral: 5.2 })!;
        const landing = new Matrix4().makeRotationY(plot.angle + flight.turns * Math.PI / 2)
          .setPosition(plot.x, 0, plot.z);
        const start = glidePose(0, flight.glide, new Matrix4(), 10).premultiply(landing);
        const origin = new Vector3().setFromMatrixPosition(start);
        expect(origin.distanceTo(entry)).toBeLessThan(1e-6);
        expect(frustum.planes[3].distanceToPoint(origin)).toBeLessThan(-9);
        expect(glidePose(1, flight.glide).premultiply(landing).equals(landing)).toBe(true);
      }
    }
  });

  it('holds a shallow crease during the first third and catches up before landing', () => {
    const crease = foldProgress(foldTime(1 / 3)).wall * 90;
    expect(crease).toBeGreaterThan(2);
    expect(crease).toBeLessThan(10);
    expect(foldTime(0.85)).toBeCloseTo(0.85);
    expect(foldTime(1)).toBe(1);
  });

  it('finishes the fold on touchdown', () => {
    expect(elevation(0)).toBe(1);
    // The last crease slows down but remains open until contact.
    const remaining = (t: number) => 1 - foldProgress(foldTime(t)).roof;
    expect(remaining(0.99)).toBeGreaterThan(0);
    expect(remaining(0.99)).toBeLessThan(remaining(0.98) * 0.3);
    expect(elevation(0.95)).toBeLessThan(0.05 ** 2 * 0.6);
    const approach = foldProgress(foldTime(0.95));
    expect(approach.wall).toBe(1);
    expect((1 - approach.roof) * 90).toBeGreaterThan(10);
    expect(approach.cap).toBeLessThan(approach.roof);
    expect(elevation(0.95)).toBeGreaterThan(0);
    expect(foldProgress(1)).toEqual({ wall: 1, roof: 1, cap: 1 });
    expect(elevation(1)).toBe(0);
  });
});

it('halves the outer landing radius without scaling the lots', () => {
  const middle = () => 0.5;
  const full = makePlots(middle);
  const compact = makePlots(middle, true);
  const radius = (plot: typeof full[number]) => {
    const { x, z } = randomLanding(plot, middle);
    return Math.hypot(x, z);
  };
  expect(Math.max(...compact.map(radius))).toBeCloseTo(Math.max(...full.map(radius)) / 2);
  expect(compact.length).toBeLessThan(full.length);
  for (const plot of compact) expect(plot.lot.halfSize).toEqual(full[0].lot.halfSize);
});

it('tips faster arrivals over the leading edge without scaling or airborne rebound', () => {
  for (const bearing of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const glide = { ...still, bearing, entry: new Vector3(25, 30, 0) };
    const flight = { glide, lift: 0, duration: 2.7, start: .55 };
    const flex = landingFlex(flight, 7, 1.5)!;
    const forward = new Vector3(-Math.round(Math.sin(bearing)), 0, -Math.round(Math.cos(bearing)));
    const side = new Vector3(forward.z, 0, -forward.x);
    const edge = forward.clone().multiplyScalar(1.5);
    expect(flex(0, new Matrix4())).toEqual(new Matrix4());
    expect(flex(.6, new Matrix4())).toEqual(new Matrix4());
    const peak = flex(.18, new Matrix4());
    expect(edge.clone().negate().applyMatrix4(peak).y).toBeGreaterThan(.1);
    expect(new Vector3(0, 4, 0).applyMatrix4(peak).dot(forward)).toBeGreaterThan(.1);
    for (let i = 0; i <= 60; i++) {
      const pose = flex(i / 100, new Matrix4());
      for (const sign of [-1, 1]) {
        const corner = edge.clone().addScaledVector(side, sign * 1.5);
        expect(corner.clone().applyMatrix4(pose).distanceTo(corner)).toBeLessThan(1e-8);
        expect(corner.negate().applyMatrix4(pose).y).toBeGreaterThanOrEqual(-1e-8);
      }
      for (const size of new Vector3().setFromMatrixScale(pose).toArray()) expect(size).toBeCloseTo(1);
    }
    expect(landingFlex({ ...flight, duration: 7 }, 7, 1.5)).toBeUndefined();
    expect(landingFlex({ ...flight, start: 0 }, 7, 1.5)).toBeUndefined();
  }
});

it('carries approach speed through the final frame without changing entry or contact', () => {
  const soft = { ...still, entry: new Vector3(12, 24, 0) };
  const firm = { ...soft, carry: .105 };
  expect(glidePose(.75, firm)).toEqual(glidePose(.75, soft));
  expect(glidePose(1, firm)).toEqual(glidePose(1, soft));
  const remaining = (t: number) => new Vector3().setFromMatrixPosition(glidePose(t, firm));
  expect(remaining(.9999).y / .0001).toBeCloseTo(24 * firm.carry, 2);
  expect(remaining(.9999).z).toBeGreaterThan(0);
});
