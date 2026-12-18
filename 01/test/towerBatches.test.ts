import { expect, it } from 'vitest';
import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { foldingStrips, sectionInstances, uprightWall } from '../src/towerBatches';

it('keeps the inside face of a sheet after baking a vertical wall', () => {
  const mesh = new Mesh(new BoxGeometry());
  mesh.rotation.x = Math.PI / 2;
  mesh.updateMatrixWorld();
  const wall = uprightWall(mesh);
  const original = mesh.geometry.getAttribute('normal');
  for (let i = 0; i < original.count; i++) {
    expect(wall.getAttribute('paperFace').getX(i)).toBe(original.getY(i));
    expect(wall.getAttribute('normal').getZ(i)).toBeCloseTo(original.getY(i));
  }
});

it('follows a moving hinge in house space and drops hidden or detached stairs', () => {
  const house = new Group(), hinge = new Group();
  house.position.x = 8;
  house.scale.setScalar(0.5);
  house.add(hinge);
  const strip = new Mesh(new BoxGeometry(2, 1, 0.1));
  strip.position.x = 1;
  hinge.add(strip);
  const batch = foldingStrips([strip], new MeshBasicMaterial());
  house.add(batch);
  hinge.rotation.z = Math.PI / 2;
  house.updateMatrixWorld();
  const pose = new Matrix4();
  batch.getMatrixAt(0, pose);
  expect(pose.elements[13]).toBeCloseTo(1);
  expect(pose.elements[1]).toBeCloseTo(2);
  hinge.visible = false;
  house.updateMatrixWorld();
  expect(batch.count).toBe(0);
  hinge.visible = true;
  hinge.removeFromParent();
  house.updateMatrixWorld();
  expect(batch.count).toBe(0);
});

it('reuses unchanged instance data and releases empty sections independently', () => {
  const tower = new Group();
  const batch = sectionInstances(tower, new BoxGeometry(), new MeshBasicMaterial());
  const remove = Array.from({ length: 66 }, (_, i) =>
    batch.add(new Matrix4().makeTranslation(i, 0, 0), new Vector3(i, i === 65 ? 14 : 0, 0), 1));
  batch.cull(() => true);
  const [low, high] = tower.children as InstancedMesh[];
  expect([low.count, high.count]).toEqual([65, 1]);
  const version = low.instanceMatrix.version;
  batch.cull(() => true);
  expect(low.instanceMatrix.version).toBe(version);
  batch.cull(center => center.x >= 64);
  const pose = new Matrix4();
  low.getMatrixAt(0, pose);
  expect(pose.elements[12]).toBe(64);
  remove.slice(0, 65).forEach(fn => fn());
  expect(tower.children).toEqual([high]);
  remove[65]();
  expect(tower.children).toHaveLength(0);
});
