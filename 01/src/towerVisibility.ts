import * as THREE from 'three';

export type Visible = (center: THREE.Vector3, radius: number) => boolean;

// Test in tower space, including nearby offscreen shadow casters.
export function towerVisibility() {
  const clip = new THREE.Matrix4(), frustum = new THREE.Frustum();
  const eye = new THREE.Vector3(), sphere = new THREE.Sphere();
  let range = 0;
  const visible: Visible = (center, radius) => {
    if (eye.distanceToSquared(center) > (range + radius) ** 2) return false;
    sphere.set(center, radius + 4);
    return frustum.intersectsSphere(sphere);
  };
  return (view: THREE.Camera, tower: THREE.Group, distance: number) => {
    view.updateWorldMatrix(true, false);
    tower.updateWorldMatrix(true, false);
    clip.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse).multiply(tower.matrixWorld);
    frustum.setFromProjectionMatrix(clip);
    eye.setFromMatrixPosition(view.matrixWorld).applyMatrix4(clip.copy(tower.matrixWorld).invert());
    range = Math.max(75, distance + 28);
    return visible;
  };
}

type Slot = { index: number; center: THREE.Vector3; radius: number };

// Keep stable handles for roof probes and folding hinges while moving the
// visible instances to the front of every component's draw buffer.
export function instanceSlots(parts: { mesh: THREE.InstancedMesh }[], settledAt?: THREE.InstancedBufferAttribute) {
  const slots: Slot[] = [];
  const first = new THREE.Matrix4(), second = new THREE.Matrix4();
  return {
    add(center: THREE.Vector3, radius: number) {
      const slot = { index: slots.length, center, radius };
      slots.push(slot);
      return slot;
    },
    inFrame(frustum: THREE.Frustum) {
      let count = 0;
      for (const slot of slots) if (frustum.containsPoint(slot.center)) count++;
      return count;
    },
    cull(visible: Visible) {
      let count = 0;
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (!visible(slot.center, slot.radius)) continue;
        if (count !== i) {
          const other = slots[count];
          slots[i] = other;
          slots[count] = slot;
          other.index = i;
          slot.index = count;
          if (settledAt) {
            const stamp = settledAt.getX(i);
            settledAt.setX(i, settledAt.getX(count));
            settledAt.setX(count, stamp);
            settledAt.needsUpdate = true;
          }
          for (const { mesh } of parts) {
            mesh.getMatrixAt(i, first);
            mesh.getMatrixAt(count, second);
            mesh.setMatrixAt(count, first);
            mesh.setMatrixAt(i, second);
            mesh.instanceMatrix.needsUpdate = true;
          }
        }
        count++;
      }
      for (const { mesh } of parts) {
        mesh.count = count;
        mesh.visible = count > 0;
      }
    },
  };
}
