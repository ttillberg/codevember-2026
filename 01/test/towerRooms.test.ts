import { expect, it } from 'vitest';
import { Mesh } from 'three';
import { card, furnish } from '../src/towerRooms';

it('keeps folding dividers and lighting identical when furniture is omitted', () => {
  function layout(furniture: boolean) {
    const floor = new Mesh();
    const { fold, normal, lightSeeds } = furnish(floor, 703, card, 2, furniture);
    fold(.5);
    floor.updateMatrixWorld();
    const leaves: number[][] = [];
    let panels = 0;
    floor.traverse(node => {
      if (!(node instanceof Mesh) || node === floor) return;
      if (node.geometry.type === 'BoxGeometry') leaves.push(node.matrixWorld.toArray());
      else panels++;
    });
    return { walls: { leaves, normal, lightSeeds }, panels };
  }
  const mobile = layout(false), desktop = layout(true);
  expect(mobile.walls.leaves).toHaveLength(2);
  expect(mobile.walls).toEqual(desktop.walls);
  expect(mobile.panels).toBe(0);
  expect(desktop.panels).toBeGreaterThan(0);
});
