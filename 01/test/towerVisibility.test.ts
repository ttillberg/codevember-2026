import { expect, it } from 'vitest';
import { BoxGeometry, Frustum, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, PerspectiveCamera, Vector3 } from 'three';
import { instanceSlots, towerVisibility } from '../src/towerVisibility';

it('restores a culled house with all its updated parts when flying down', () => {
  const view = new PerspectiveCamera(34, 1, 0.25, 350);
  const tower = new Group();
  const visibility = towerVisibility();
  const parts = [0, 1].map(() => ({ mesh: new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 2) }));
  const times = new InstancedBufferAttribute(new Float32Array([10, 28]), 1);
  const batch = instanceSlots(parts, times);
  const low = batch.add(new Vector3(0, 0, 0), 2);
  const high = batch.add(new Vector3(0, 80, 0), 2);
  for (const { mesh } of parts) {
    mesh.setMatrixAt(low.index, new Matrix4());
    mesh.setMatrixAt(high.index, new Matrix4().makeTranslation(0, 80, 0));
  }
  view.position.set(0, 80, 30);
  batch.cull(visibility(view, tower, 30));
  expect(high.index).toBe(0);
  expect(times.getX(high.index)).toBe(28);
  expect(parts.every(({ mesh }) => mesh.count === 1)).toBe(true);
  parts[1].mesh.setMatrixAt(low.index, new Matrix4().makeTranslation(0, 3, 0));
  view.position.y = 0;
  batch.cull(visibility(view, tower, 30));
  expect(low.index).toBe(0);
  expect(times.getX(low.index)).toBe(10);
  expect(times.getX(high.index)).toBe(28);
  const m = new Matrix4();
  parts[1].mesh.getMatrixAt(0, m);
  expect(m.elements[13]).toBe(3);
  view.position.z = 150;
  batch.cull(visibility(view, tower, 0));
  expect(parts.every(({ mesh }) => !mesh.visible)).toBe(true);
});

it('counts houses once per centre in the frame, excluding the shadow margin', () => {
  const view = new PerspectiveCamera(60, 1, 0.1, 50);
  const batch = instanceSlots([]);
  batch.add(new Vector3(0, 0, -10), 1);
  batch.add(new Vector3(0, 6, -10), 1);
  batch.add(new Vector3(0, 0, 10), 1);
  const frame = new Frustum().setFromProjectionMatrix(view.projectionMatrix);
  expect(batch.inFrame(frame)).toBe(1);
  batch.cull(towerVisibility()(view, new Group(), 10));
  expect(batch.inFrame(frame)).toBe(1);
});
