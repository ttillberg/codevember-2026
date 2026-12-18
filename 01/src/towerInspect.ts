import * as THREE from 'three';

type Template = {
  group: THREE.Group;
  parts: { mesh: THREE.InstancedMesh }[];
  slots: { center: THREE.Vector3; index: number; radius: number }[];
};
type Target = { center: THREE.Vector3; radius: number; objects: Set<THREE.Object3D> };

export function houseInspector(tower: THREE.Group, houses: Template[]) {
  const panel = document.querySelector<HTMLElement>('#inspect')!;
  const label = panel.querySelector('output')!;
  const camera = new THREE.PerspectiveCamera(34, 1, .035, 350);
  const target = new THREE.Vector3();
  const orbit = new THREE.Spherical();
  let choices: Target[] = [];
  let selected: Target | undefined;
  let zoom = 1;

  function select(index: number) {
    selected = choices[index];
    label.textContent = `House ${index + 1} / ${choices.length}`;
    panel.hidden = false;
  }
  function step(delta: number) {
    if (selected) select((choices.indexOf(selected) + delta + choices.length) % choices.length);
  }
  function close() {
    selected = undefined;
    choices = [];
    panel.hidden = true;
  }
  panel.querySelector('button')!.onclick = () => step(-1);
  panel.querySelector<HTMLButtonElement>('[aria-label="Next house"]')!.onclick = () => step(1);
  panel.querySelector<HTMLButtonElement>('[aria-label="Exit inspection"]')!.onclick = close;
  window.addEventListener('keydown', e => {
    if (!selected || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Escape') close();
    else if (e.code === 'ArrowLeft') step(-1);
    else if (e.code === 'ArrowRight') step(1);
    else if (!['Space', 'KeyR'].includes(e.code)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  function pick(view: THREE.Camera, x: number, y: number) {
    if (selected) return close();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x, y), view);
    const hits: THREE.Intersection[] = [];
    const owners = new Map<THREE.Object3D, Target[]>();
    // Resolve the current compacted instance index only at pick time. Culling
    // can move it on the next frame, but the center object stays with the house.
    choices = [];
    for (const { group, parts, slots } of houses) {
      const objects = new Set<THREE.Object3D>(parts.map(p => p.mesh));
      const targets: Target[] = [];
      for (const slot of slots) {
        const item = { center: slot.center, radius: slot.radius - 1, objects };
        targets[slot.index] = item;
        choices.push(item);
      }
      for (const { mesh } of parts) {
        if (!mesh.visible || !mesh.count) continue;
        mesh.boundingSphere = null;
        mesh.raycast(ray, hits);
        owners.set(mesh, targets);
      }
      if (!group.visible || !group.parent) continue;
      const bounds = new THREE.Box3().setFromObject(group, true);
      if (bounds.isEmpty()) continue;
      const center = tower.worldToLocal(bounds.getCenter(new THREE.Vector3()));
      const item = { center, radius: bounds.getSize(new THREE.Vector3()).length() / 2, objects: new Set([group]) };
      choices.push(item);
      group.traverseVisible(obj => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.raycast(ray, hits);
        owners.set(obj, [item]);
      });
    }
    const hit = hits.sort((a,b) => a.distance - b.distance)[0];
    if (!hit) return;
    const items = owners.get(hit.object)!;
    const item = items[hit.instanceId ?? 0] ?? items[0];
    choices.sort((a,b) => a.center.y - b.center.y);
    orbit.setFromVector3(view.position.clone().sub(tower.localToWorld(item.center.clone())));
    zoom = 1;
    select(choices.indexOf(item));
  }

  return {
    pick,
    get height() { return target.y; },
    get active() { return !!selected; },
    visible: (center: THREE.Vector3) => center === selected?.center,
    rotate(dx: number, dy: number) {
      orbit.theta -= dx * .006;
      orbit.phi = THREE.MathUtils.clamp(orbit.phi - dy * .005, .01, Math.PI - .01);
    },
    dolly(delta: number) { zoom = THREE.MathUtils.clamp(zoom * Math.exp(delta * .001), .12, 3); },
    view(aspect: number) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      tower.localToWorld(target.copy(selected!.center));
      orbit.radius = selected!.radius * 4.1 * zoom / Math.min(1, aspect);
      camera.position.setFromSpherical(orbit).add(target);
      camera.lookAt(target);
      return camera;
    },
    render(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
      const hidden = tower.children.filter(child => child.visible && !selected!.objects.has(child));
      for (const child of hidden) child.visible = false;
      try { renderer.render(scene, camera); }
      finally { for (const child of hidden) child.visible = true; }
    },
  };
}
