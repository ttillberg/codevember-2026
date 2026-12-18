import * as THREE from 'three';
import type { Visible } from './towerVisibility';

// The paper shader distinguishes inner and outer faces in the original
// sheet's coordinates. Preserve that sign when baking upright walls.
export function uprightWall(mesh: THREE.Mesh) {
  const piece = mesh.geometry.clone();
  const normal = piece.getAttribute('normal');
  const face = new Float32Array(normal.count);
  for (let i = 0; i < face.length; i++) face[i] = normal.getY(i);
  piece.setAttribute('paperFace', new THREE.BufferAttribute(face, 1));
  return piece.applyMatrix4(mesh.matrixWorld);
}

// Keep the hinges in the rig, but draw all of their rectangular strips
// with one unit box. Append this sibling AFTER the rig so that Three has
// updated every hinge before it uploads the instance buffer for shadows.
export function foldingStrips(strips: THREE.Mesh<THREE.BoxGeometry>[], material: THREE.Material) {
  const pieces = strips.map(mesh => {
    const { width, height, depth } = mesh.geometry.parameters;
    const hinge = mesh.parent!;
    mesh.updateMatrix();
    const local = mesh.matrix.clone().scale(new THREE.Vector3(width, height, depth));
    mesh.removeFromParent();
    return { hinge, local };
  });
  const inverse = new THREE.Matrix4(), matrix = new THREE.Matrix4();
  return new class extends THREE.InstancedMesh {
    override updateMatrixWorld(force?: boolean) {
      super.updateMatrixWorld(force);
      if (!this.visible || !material.visible) return;
      inverse.copy(this.matrixWorld).invert();
      this.count = 0;
      for (const { hinge, local } of pieces) {
        let node: THREE.Object3D | null = hinge;
        while (node && node !== this.parent && node.visible) node = node.parent;
        if (!node || node !== this.parent) continue;
        matrix.multiplyMatrices(inverse, hinge.matrixWorld).multiply(local);
        this.setMatrixAt(this.count++, matrix);
      }
      this.instanceMatrix.needsUpdate = true;
    }
  }(new THREE.BoxGeometry(), material, pieces.length);
}

// Shared fixtures span many house designs. Group by elevation, retaining
// individual visibility and removal when a house slot is recycled.
export function sectionInstances(tower: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material) {
  type Item = { matrix: THREE.Matrix4; center: THREE.Vector3; radius: number };
  type Section = { items: Set<Item>; mesh: THREE.InstancedMesh; shown: Item[] };
  const sections = new Map<number, Section>();
  function create(capacity: number) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.userData.drawGroup = 'Settled';
    tower.add(mesh);
    return mesh;
  }
  function release(mesh: THREE.InstancedMesh) {
    mesh.removeFromParent();
    mesh.dispose();
  }
  return {
    add(matrix: THREE.Matrix4, center: THREE.Vector3, radius: number) {
      const key = Math.floor(center.y / 12);
      let section = sections.get(key);
      if (!section) {
        section = { items: new Set(), mesh: create(64), shown: [] };
        sections.set(key, section);
      }
      const item = { matrix, center, radius };
      section.items.add(item);
      if (section.items.size > section.mesh.instanceMatrix.count) {
        const capacity = section.mesh.instanceMatrix.count;
        release(section.mesh);
        section.shown.length = 0;
        section.mesh = create(capacity * 2);
      }
      return () => {
        if (section.items.delete(item) && !section.items.size) {
          release(section.mesh);
          sections.delete(key);
        }
      };
    },
    cull(visible: Visible) {
      for (const { items, mesh, shown } of sections.values()) {
        let dirty = false;
        mesh.count = 0;
        for (const item of items) {
          if (!visible(item.center, item.radius)) continue;
          if (shown[mesh.count] !== item) {
            shown[mesh.count] = item;
            mesh.setMatrixAt(mesh.count, item.matrix);
            dirty = true;
          }
          mesh.count++;
        }
        shown.length = mesh.count;
        mesh.visible = mesh.count > 0;
        if (dirty) mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
