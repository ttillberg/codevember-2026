import { expect, it } from 'vitest';
import { Vector3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { skyVolume } from '../src/towerSkylight';

it('converges under a roof and clears its shadow when removed', () => {
  const sky = skyVolume();
  const roof = new OBB(new Vector3(0, 5, 0), new Vector3(5, 1, 5));
  sky.rebuild([roof], 5);
  for (let i = 0; i < 32; i++) sky.refine();
  expect(sky.refine()).toBe(false);
  const shaded = sky.light.slice();
  expect(shaded.some(value => value < 170)).toBe(true);
  sky.rebuild([roof], 5);
  for (let i = 0; i < 32; i++) sky.refine();
  expect(sky.light.every((value, i) => value === shaded[i])).toBe(true);
  sky.rebuild([], 5);
  for (let i = 0; i < 32; i++) sky.refine();
  expect(sky.light.every(value => value === 255)).toBe(true);
});

it('keeps shadows near a grid edge from wrapping onto the opposite wall', () => {
  const sky = skyVolume();
  const wall = new OBB(new Vector3(-19, 5, 0), new Vector3(1, 4, 6));
  sky.rebuild([wall, wall], 5);
  for (let i = 0; i < 32; i++) sky.refine();
  expect(sky.light.some((value, i) => i % 56 === 0 && value < 255)).toBe(true);
  expect(sky.light.every((value, i) => i % 56 !== 55 || value === 255)).toBe(true);
});

it('softens a single dark cell without bleeding across rows or accumulating blur', () => {
  const sky = skyVolume();
  const out = new Uint8Array(sky.light.length);
  const size = Math.round(Math.cbrt(out.length));
  const cell = size * size + size - 1;
  sky.light[cell] = 0;
  sky.writeLight(out);
  expect(out[cell]).toBeGreaterThan(0);
  expect(out[cell - 1]).toBeLessThan(255);
  expect(out[cell + 1]).toBe(255);
  expect(sky.light[cell]).toBe(0);
  const first = out.slice();
  sky.writeLight(out);
  expect(out.every((v, i) => v === first[i])).toBe(true);
});
