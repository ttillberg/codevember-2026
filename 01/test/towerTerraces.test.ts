import { expect, it } from 'vitest';
import { Group, InstancedMesh, Matrix4, Vector3 } from 'three';
import { makePlots } from '../src/towerPacking';
import { cantilever, outerLimit, terraceBetween, townRadius } from '../src/towerTerraces';
import { terraceNetwork, terracePose } from '../src/towerTerraceMesh';

function roofs() {
  const [inner, same, , , , , outer] = makePlots(() => .5, true);
  inner.lot.center.set(2, 0, 0);
  same.lot.center.set(5.5, 0, 4);
  outer.lot.center.set(5.5, 0, 0);
  inner.height = 4;
  outer.height = same.height = 4.3;
  const plots = [outer, inner, same];
  const decks = new Map(plots.map(p => [p, p.height]));
  return { outer, inner, same, plots, decks };
}

it('unfolds larger platforms where there is room and fits narrower ones around obstacles', () => {
  const { inner, outer, same, decks } = roofs();
  const wide = terraceBetween(outer, [outer, inner], decks, new Set(), false)!.terrace;
  expect(wide.width).toBeGreaterThan(4);
  expect(wide.length).toBeGreaterThan(3.5);
  same.lot.center.set(3.75, 4.4, 3.45);
  same.height = 5;
  same.lot.rotation.identity();
  const narrow = terraceBetween(outer, [outer, inner, same], decks, new Set([same]), false)!.terrace;
  expect(narrow.width).toBeLessThan(wide.width);
  const shelf = cantilever(inner, [inner], inner.height, 0)!;
  expect(shelf.length).toBeGreaterThan(5);
  expect(shelf.width).toBeGreaterThan(4);
});

it('reaches across rings, skipping busy and mismatched roofs', () => {
  const { outer, inner, same, plots, decks } = roofs();
  expect(terraceBetween(outer, plots, decks, new Set(), false)?.peer).toBe(inner);
  expect(terraceBetween(outer, plots, decks, new Set([inner]), false)?.peer).toBe(same);
  decks.set(inner, 1);
  expect(terraceBetween(outer, plots, decks, new Set([same]), false)).toBeUndefined();
});

it('bounds all four corners of an outward lookout and meets at deck height', () => {
  const { outer, same, decks } = roofs();
  same.lot.center.set(5.5, 0, 2);
  outer.lot.center.set(5.5, 0, -2);
  const deck = terraceBetween(outer, [outer, same], decks, new Set(), true)!.terrace;
  const matrices = Array.from({ length: 11 }, () => new Matrix4());
  terracePose(deck, 1, matrices);
  let far = 0;
  for (const m of matrices) for (const x of [-.5,.5]) for (const z of [-.5,.5]) {
    const p = new Vector3(x, .5, z).applyMatrix4(m);
    far = Math.max(far, Math.hypot(p.x, p.z));
  }
  expect(far).toBeGreaterThan(townRadius(true));
  expect(far).toBeLessThanOrEqual(outerLimit(true));
  for (const [i, sign] of [[4, 1], [9, -1]]) {
    const tip = new Vector3(sign * .5, .5, 0).applyMatrix4(matrices[i]);
    expect(tip.distanceTo(new Vector3(deck.x, deck.top, deck.z))).toBeLessThan(1e-6);
  }
});

it('batches decks, restores hidden folds and retires them with their house', () => {
  const { outer, plots, decks } = roofs();
  const deck = terraceBetween(outer, plots, decks, new Set(), false)!.terrace;
  const tower = new Group();
  const network = terraceNetwork(tower, false);
  const retire = network.add(deck, 0, 3);
  network.cull(0, () => true);
  expect(tower.children.length).toBe(0);
  network.cull(1.5, () => true);
  const mesh = tower.children[0] as InstancedMesh;
  const mid = mesh.instanceMatrix.array.slice();
  network.cull(3, () => false);
  expect(mesh.visible).toBe(false);
  network.cull(4, () => true);
  expect(mesh.instanceMatrix.array).not.toEqual(mid);
  retire();
  network.cull(5, () => true);
  expect(mesh.visible).toBe(false);
});

it('unfolds a single packet from a supported end and lifts the far railing', () => {
  const { inner } = roofs();
  const deck = cantilever(inner, [inner], inner.height, 0)!;
  const matrices = Array.from({ length: 6 }, () => new Matrix4());
  terracePose(deck, 1, matrices);
  const anchor = new Vector3(-.5, 0, 0).applyMatrix4(matrices[0]);
  const tip = new Vector3(.5, .5, 0).applyMatrix4(matrices[4]);
  expect(anchor.y).toBeCloseTo(inner.height);
  expect(Math.abs(anchor.x - inner.lot.center.x)).toBeLessThan(inner.lot.halfSize.x);
  expect(tip.x - inner.lot.center.x).toBeGreaterThan(inner.lot.halfSize.x);
  expect(tip.y).toBeCloseTo(deck.top);
  expect(matrices[5].elements[12]).toBeCloseTo(tip.x, 1);
  expect(matrices[5].elements[13]).toBeGreaterThan(deck.top);
});

it('turns the overhang away from the boundary and lower roofs', () => {
  const { inner, outer } = roofs();
  inner.lot.center.set(6, 0, 0);
  outer.lot.center.set(6, 0, -3);
  outer.height = 1;
  const deck = cantilever(inner, [inner, outer], inner.height, 0)!;
  expect(deck.x).toBeLessThan(inner.lot.center.x);
  expect(deck.z).toBeCloseTo(0);
});
