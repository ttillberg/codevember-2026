import { describe, expect, it } from 'vitest';
import { Group, Matrix3, Matrix4, Vector3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { makePlots, randomLanding } from '../src/towerPacking';
import { tightClearance, leaveStreet, routeRoad, spiralRoad, streetPoint } from '../src/towerRoad';

function blocks(height: number) {
  return Array.from({ length: 16 }, (_, i) => {
    const angle = i * Math.PI / 8;
    return new OBB(new Vector3(8 * Math.sin(angle), height / 2, 8 * Math.cos(angle)),
      new Vector3(1.5, height / 2, 1.5), new Matrix3());
  });
}

describe('spiral road', () => {
  it('stops at the built height and continues when the next level is ready', () => {
    expect(routeRoad(0, 0, [])).toEqual([]);
    const base = blocks(1);
    const path = routeRoad(0, 0, base);
    expect(path.length).toBeGreaterThan(0);
    expect(path.length).toBeLessThan(14);
    const lane = path[path.length - 1];
    expect(routeRoad(path.length, lane, base)).toEqual([]);
    expect(routeRoad(path.length, lane, blocks(5))).toHaveLength(24);
  });

  it('waits at a gap even if other buildings reach above the route', () => {
    const ring = blocks(6);
    ring.splice(3, 5);
    expect(routeRoad(0, 0, ring)).toEqual([]);
  });

  it('uses a different line when the street below occupies the preferred route', () => {
    const ring = blocks(16);
    const lower = routeRoad(0, 0, ring);
    const below = lower.map((lane, i) => streetPoint(i + 1, lane).add(new Vector3(0, -6, 0)));
    const upper = routeRoad(0, 0, ring, Infinity, lower.length, [], below);
    expect(upper).toHaveLength(lower.length);
    expect(upper.some((lane, i) => Math.abs(lane - lower[i]) >= 3)).toBe(true);
  });

  it('crosses between the middle houses and comes back around the outside', () => {
    const houses: OBB[] = [];
    // The stacks turn with height. Test against individual storeys.
    for (const plot of makePlots(() => 0.5).filter(p => p.ring < 3)) {
      for (let base = 0; base < 32; base += 3) {
        const { x, z, angle } = leaveStreet(randomLanding(plot, () => 0.5), plot.ring, base, 3, 1.45);
        houses.push(new OBB(new Vector3(x, base + 1.5, z), new Vector3(1.45, 1.5, 1.45),
          new Matrix3().setFromMatrix4(new Matrix4().makeRotationY(angle))));
        plot.height = base + 3;
        plot.lot.center.x = x;
        plot.lot.center.z = z;
      }
    }
    const path = routeRoad(0, 0, houses, 32, 320, [], [], tightClearance);
    expect(path).toHaveLength(320);
    const distances = path.map((lane, i) => {
      const p = streetPoint(i + 1, lane);
      return Math.hypot(p.x, p.z);
    });
    expect(Math.min(...distances)).toBeLessThan(1.5);
    expect(Math.max(...distances)).toBeGreaterThan(12);
    expect(distances.at(-1)).toBeLessThan(9);
  });

  it('rejects a solid wall even when it could support the road', () => {
    const wall = new OBB(new Vector3(0, 3, 0), new Vector3(20, 3, 20));
    expect(routeRoad(0, 0, [wall])).toEqual([]);
  });

  it('plans ahead but waits for support and future crossing flights', () => {
    const ring = blocks(6);
    const tower = new Group();
    const road = spiralRoad(tower);
    const crossing = new OBB(new Vector3(), new Vector3(20, 5, 20));
    road.plan(ring.map((envelope, i) => ({
      envelope, landed: i === 0 ? 10 : 4, sweep: i === 0 ? [crossing] : [],
    })), 6);
    const reserved = road.clearance(0);
    expect(reserved.length).toBeGreaterThan(20);
    expect(reserved.every(span => ring.every(b => !b.intersectsOBB(span)))).toBe(true);
    expect(road.clearance(6)).toHaveLength(0);
    const geometry = (tower.children[0] as import('three').Mesh).geometry;
    road.advance(8, 1);
    expect(geometry.drawRange.count).toBe(0);
    road.advance(11, 1);
    expect(geometry.drawRange.count).toBeGreaterThan(0);
  });

  it('connects reachable facades once and leaves the other side open at a dead end', () => {
    const ring = blocks(6);
    function plan(withDoors: boolean) {
      const road = spiralRoad(new Group());
      road.plan(ring.map(envelope => {
        const normal = envelope.center.clone().setY(0).normalize().negate();
        const point = envelope.center.clone().setY(1.5).addScaledVector(normal, 1.5);
        return { envelope, landed: 1, sweep: [], ports: withDoors ? [{ point, normal }] : [] };
      }), 6);
      return road.clearance(0);
    }
    const extra = plan(true).length - plan(false).length;
    expect(extra).toBeGreaterThan(0);
    expect(extra).toBeLessThanOrEqual(ring.length);
  });
});
