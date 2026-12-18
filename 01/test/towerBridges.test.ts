import { describe, it, expect } from 'vitest';
import { Group, Matrix4, InstancedMesh, Vector3 } from 'three';
import { building, bridgeNetwork, findSpan, sidewalkSide } from '../src/towerBridges';

function house(z: number, y = 0, panel = 'front') {
  return building(new Matrix4().makeTranslation(0, y, z),
    [{ panel, level: 0, bottom: 3, u: 0, width: 5, door: false }], 2);
}

describe('folding crossings', () => {
  it('connects facing openings and rejects obstructions and steep gaps', () => {
    const a = house(0);
    const b = house(6, 1, 'back');
    expect(findSpan(a, [a, b], [])?.route.rise).toBeCloseTo(1);
    expect(findSpan(a, [a, b], [house(3).bounds])).toBeUndefined();
    expect(findSpan(a, [a, house(6)], [])).toBeUndefined();
    expect(findSpan(a, [a, house(6, 3, 'back')], [])).toBeUndefined();
  });

  it('unfolds from both walls and retracts for a new landing', () => {
    const tower = new Group();
    const network = bridgeNetwork(tower);
    network.land(house(0));
    network.land(house(6, 1, 'back'));
    network.cull(() => true, false);
    const mesh = tower.children[0] as InstancedMesh;
    const position = (i: number) => {
      const m = new Matrix4();
      mesh.getMatrixAt(i, m);
      return new Vector3().setFromMatrixPosition(m);
    };
    // Track the leading tread, starting from the newest (higher) house.
    const tip = mesh.count / 2 - 7;
    const start = position(tip);
    // No landing or railing should stick out before the first crease.
    for (let i = 0; i < mesh.count; i++) {
      const transform = new Matrix4();
      mesh.getMatrixAt(i, transform);
      const sill = i < mesh.count / 2 ? new Vector3(0, 1.265, 4.5) : new Vector3(0, 0.265, 1.5);
      for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
        const p = new Vector3(x, y, z).applyMatrix4(transform);
        expect(Math.abs(p.y - sill.y)).toBeLessThan(0.002);
        expect(Math.abs(p.z - sill.z)).toBeLessThan(0.002);
      }
    }
    network.advance(0.7);
    network.cull(() => true, false);
    const mid = position(tip);
    network.advance(1);
    network.cull(() => true, false);
    expect(mid.z).toBeLessThan(start.z);
    expect(position(tip).z).toBeLessThan(mid.z);
    expect(position(tip).z + position(mesh.count / 2 + tip).z).toBeCloseTo(6);
    network.reserve(house(3).bounds);
    for (let i = 0; i < 12; i++) network.advance(0.1);
    network.cull(() => true, false);
    expect(mesh.visible).toBe(false);
  });
});

it('faces sidewalks outward after rotation and avoids occupied space', () => {
  const edge = building(new Matrix4().makeRotationY(Math.PI / 2).setPosition(0, 0, 7), [], 2);
  expect(sidewalkSide(edge, 2.56, 0.82, [])).toBe(3);
  expect(sidewalkSide(edge, 2.56, 0.82, [house(10).bounds])).toBe(-1);
  expect(sidewalkSide(house(0), 2.56, 0.82, [])).toBe(-1);
});

it('packs visible crossings together and restores their poses after culling', () => {
  const tower = new Group();
  const network = bridgeNetwork(tower, false);
  for (const z of [0, 20]) {
    network.land(house(z));
    network.land(house(z + 6, 1, 'back'));
  }
  network.advance(2);
  network.cull(() => true, false);
  expect(tower.children).toHaveLength(1);
  const batch = tower.children[0] as InstancedMesh;
  expect(batch.castShadow).toBe(false);
  const count = batch.count;
  const before = batch.instanceMatrix.array.slice(0, count * 16);
  const version = batch.instanceMatrix.version;
  network.cull(() => true, false);
  expect(batch.instanceMatrix.version).toBe(version);
  network.cull(center => center.z > 10, false);
  expect(batch.count).toBe(count / 2);
  expect(batch.instanceMatrix.array.slice(0, batch.count * 16)).toEqual(before.slice(count * 8));
  network.cull(() => true, false);
  expect(batch.instanceMatrix.array.slice(0, count * 16)).toEqual(before);
});

it('fades stair bulbs in with the handrail and hides them on retraction or in daylight', () => {
  const tower = new Group();
  const network = bridgeNetwork(tower);
  network.land(house(0));
  network.land(house(6, 1, 'back'));
  const visible = () => true;
  network.advance(1.2);
  network.cull(visible, true);
  const lights = () => tower.children.find(m => (m as InstancedMesh).geometry.hasAttribute('bulb')) as InstancedMesh;
  expect(lights()).toBeUndefined();
  network.advance(.2);
  network.cull(visible, true);
  const bulbs = lights().geometry.getAttribute('bulb');
  expect(bulbs.getW(0)).toBeGreaterThan(0);
  expect(bulbs.getW(0)).toBeLessThan(1);
  network.advance(.2);
  network.cull(visible, true);
  expect(bulbs.getW(0)).toBe(1);
  network.cull(visible, false);
  expect(lights().visible).toBe(false);
  network.cull(visible, true);
  expect(lights().visible).toBe(true);
  network.reserve(house(3).bounds);
  network.advance(.4);
  network.cull(visible, true);
  expect(lights().visible).toBe(false);
});
