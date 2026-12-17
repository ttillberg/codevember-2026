import { expect, it } from 'vitest';
import { InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three';
import { roofSupports } from '../src/towerSupport';

it('requires both feet to be on the current roof geometry', () => {
  const support = roofSupports();
  const panel = new InstancedMesh(new PlaneGeometry(3, 3), new MeshBasicMaterial(), 1);
  panel.setMatrixAt(0, new Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 2, 0));
  const destination = new Matrix4().makeRotationY(Math.PI / 2).setPosition(0, 2, 0);
  const feet = [new Vector3(1, 0, 0), new Vector3(1.3, 0, 0)];
  expect(support.supports(destination, feet)).toBe(false);
  const remove = support.add(new Matrix4(), [panel], 0);
  expect(support.supports(destination, feet)).toBe(true);
  expect(support.supports(destination, [...feet, new Vector3(1.6, 0, 0)])).toBe(false);
  panel.setMatrixAt(0, new Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 1.5, 0));
  expect(support.supports(destination, feet)).toBe(false);
  remove();
  expect(support.supports(destination, feet)).toBe(false);
});
