import { expect, it } from 'vitest';
import { Group, InstancedMesh, Matrix4, Vector3 } from 'three';
import { cloudLight, windowPower } from '../src/towerCloudLight';
import { fixtureMaterial, sconce } from '../src/towerLanterns';

it('follows room fades, nightfall and house retirement in tower space', () => {
  const town = new Group();
  const field = cloudLight(town);
  const remove = field.register([{ point: new Vector3(1, 1, 1), seed: 0, side: false }], 10);
  const sample = (t: number, nightfall = 0) => {
    field.update(t, true, nightfall, 0);
    return field.texture.image.data[12 + 24 * (12 + 24 * 12)];
  };
  expect(sample(10)).toBe(0);
  const mid = sample(10.7);
  expect(mid).toBeGreaterThan(0);
  const lit = sample(12);
  expect(lit).toBeGreaterThan(mid);
  town.rotation.y = Math.PI;
  expect(sample(16)).toBe(lit);
  expect(sample(32)).toBe(0);
  expect(sample(44)).toBe(lit);
  expect(sample(45, 45)).toBe(0);
  remove();
  expect(sample(48, 45)).toBe(0);
});

it('collects only visible exterior fixtures', () => {
  const town = new Group();
  const field = cloudLight(town);
  const lamps = new InstancedMesh(sconce, fixtureMaterial, 1);
  lamps.setMatrixAt(0, new Matrix4().makeTranslation(3, 5, 1));
  town.add(lamps);
  field.update(1, true, 0, 0);
  expect(field.texture.image.data.some(x => x > 0)).toBe(true);
  lamps.visible = false;
  field.update(2, true, 0, 0);
  expect(field.texture.image.data.some(x => x > 0)).toBe(false);
});

it('staggers lights at dusk while newly settled houses keep their slower schedule', () => {
  expect(windowPower(0, .4, false, true)).toBe(1);
  expect(windowPower(.02, .4, false, true)).toBe(0);
  expect(windowPower(.02, 1, false, true)).toBe(1);
  expect(windowPower(.02, 1, false)).toBe(0);
});
