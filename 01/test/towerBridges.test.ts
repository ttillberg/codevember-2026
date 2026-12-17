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
    const mid = position(tip);
    network.advance(1);
    expect(mid.z).toBeLessThan(start.z);
    expect(position(tip).z).toBeLessThan(mid.z);
    expect(position(tip).z + position(mesh.count / 2 + tip).z).toBeCloseTo(6);
    network.reserve(house(3).bounds);
    for (let i = 0; i < 12; i++) network.advance(0.1);
    expect(tower.children).toHaveLength(0);
  });
});

it('faces sidewalks outward after rotation and avoids occupied space', () => {
  const edge = building(new Matrix4().makeRotationY(Math.PI / 2).setPosition(0, 0, 7), [], 2);
  expect(sidewalkSide(edge, 2.56, 0.82, [])).toBe(3);
  expect(sidewalkSide(edge, 2.56, 0.82, [house(10).bounds])).toBe(-1);
  expect(sidewalkSide(house(0), 2.56, 0.82, [])).toBe(-1);
});
