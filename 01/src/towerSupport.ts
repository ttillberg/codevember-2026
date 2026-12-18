import * as THREE from 'three';

// Probe only settled roof panels, in tower coordinates. Read the instance
// matrix at query time so a roof folded down for a landing is up to date.
export function roofSupports() {
  const roofs = new Set<{ center: THREE.Vector3; panels: THREE.InstancedMesh[]; slot: number | { index: number } }>();
  const probe = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0), 0, 0.12);
  const hits: THREE.Intersection[] = [];
  const normal = new THREE.Vector3();
  return {
    add(matrix: THREE.Matrix4, panels: THREE.InstancedMesh[], slot: number | { index: number }) {
      const roof = { center: new THREE.Vector3().setFromMatrixPosition(matrix), panels, slot };
      roofs.add(roof);
      return () => roofs.delete(roof);
    },
    supports(matrix: THREE.Matrix4, feet: THREE.Vector3[]) {
      const points = feet.map(p => p.clone().applyMatrix4(matrix));
      for (const { center, panels, slot } of roofs) {
        const p = points[0];
        if (center.y >= p.y || p.y - center.y > 10 || Math.hypot(center.x - p.x, center.z - p.z) > 2.3) continue;
        if (points.every(point => {
          ray.ray.origin.copy(point).y += 0.04;
          return panels.some(panel => {
            panel.getMatrixAt(typeof slot === "number" ? slot : slot.index, probe.matrixWorld);
            probe.geometry = panel.geometry;
            hits.length = 0;
            probe.raycast(ray, hits);
            return hits.some(hit => hit.face && Math.abs(normal.copy(hit.face.normal)
              .transformDirection(probe.matrixWorld).y) > 0.97);
          });
        })) return true;
      }
      return false;
    },
  };
}
