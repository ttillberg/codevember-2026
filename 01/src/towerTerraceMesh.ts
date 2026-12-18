import * as THREE from 'three';
import { trim } from './towerDetails';
import { sheetThickness, type Terrace } from './towerTerraces';
import type { Visible } from './towerVisibility';

const pleats = 4;
const leaves = (deck: Terrace) => (pleats + 1) * (deck.peer ? 2 : 1);

// Paired packets meet at a seam. A cantilever unfolds entirely from one roof.
// Each pair of leaves has opposite pitches so its tip stays on the deck.
export function terracePose(deck: Terrace, t: number, matrices: THREE.Matrix4[]) {
  const { x, z, angle, width, length, top } = deck;
  const frame = new THREE.Matrix4().makeRotationY(angle).setPosition(x, top, z);
  const size = new THREE.Vector3();
  const leaf = length / (deck.peer ? 2 * pleats : pleats);
  let index = 0;
  function panel(u: number, y: number, pitch: number, span: number) {
    matrices[index++].makeRotationZ(pitch).scale(size.set(span, sheetThickness, width))
      .setPosition(u, y, 0).premultiply(frame);
  }
  for (const sign of deck.peer ? [1, -1] : [1]) {
    const roof = sign === 1 ? deck.left : deck.right;
    const rise = top - roof - sheetThickness / 2;
    const hinge = -sign * length / 2;
    const lift = THREE.MathUtils.smoothstep(t, 0, .32);
    const turn = Math.PI / 2 * lift;
    const dx = sign * rise * Math.cos(turn), dy = rise * Math.sin(turn);
    panel(hinge + dx / 2, roof - top + dy / 2, sign * turn, rise);
    const open = THREE.MathUtils.smoothstep(t, .26, deck.railing ? .84 : .97);
    const bend = Math.PI / 2 * (1 - open);
    const start = Math.PI / 2 * (1 - THREE.MathUtils.smoothstep(t, .04, .26));
    let u = hinge + dx, y = roof - top + dy;
    for (let j = 0; j < pleats; j++) {
      const pitch = j % 2 ? -bend - start : bend - start;
      const du = sign * leaf * Math.cos(pitch), dy = leaf * Math.sin(pitch);
      panel(u + du / 2, y + dy / 2, sign * pitch, leaf);
      u += du;
      y += dy;
    }
  }
  if (deck.railing) {
    // The lip rises from the free end of a cantilever or the side of a bridge.
    const side = deck.railing;
    const rise = THREE.MathUtils.smoothstep(t, .84, 1);
    const pitch = -side * Math.PI / 2 * (1 - rise);
    const h = .24;
    if (!deck.peer) {
      matrices[index].makeRotationZ(-pitch).scale(size.set(sheetThickness, h, width))
        .setPosition((length - sheetThickness) / 2 + Math.sin(pitch) * h / 2,
          Math.cos(pitch) * h / 2, 0).premultiply(frame);
      return;
    }
    matrices[index].makeRotationX(pitch).scale(size.set(length, h, sheetThickness))
      .setPosition(0, Math.cos(pitch) * h / 2,
        side * (width - sheetThickness) / 2 + Math.sin(pitch) * h / 2).premultiply(frame);
  }
}

export function terraceNetwork(tower: THREE.Group, castShadow: boolean) {
  type Span = { deck: Terrace; start: number; duration: number; center: THREE.Vector3;
    matrices: THREE.Matrix4[]; progress: number; offset: number };
  const spans = new Set<Span>();
  const geometry = new THREE.BoxGeometry();
  let mesh: THREE.InstancedMesh | undefined;
  return {
    add(deck: Terrace, start: number, duration: number) {
      const span = { deck, start, duration, center: new THREE.Vector3(deck.x, deck.top, deck.z),
        matrices: Array.from({ length: leaves(deck) + Number(!!deck.railing) }, () => new THREE.Matrix4()), progress: -1, offset: -1 };
      spans.add(span);
      return () => spans.delete(span);
    },
    cull(time: number, visible: Visible) {
      let count = 0, dirty = false;
      for (const span of spans) {
        const t = (time - span.start) / span.duration;
        if (t <= .23 || !visible(span.center, 4)) {
          span.offset = -1;
          continue;
        }
        const pieces = leaves(span.deck) + Number(!!span.deck.railing && t >= .68);
        if (!mesh || count + pieces > mesh.instanceMatrix.count) {
          const old = mesh;
          mesh = new THREE.InstancedMesh(geometry, trim, old ? old.instanceMatrix.count * 2 : 32 * pieces);
          mesh.castShadow = castShadow;
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          if (old) {
            mesh.instanceMatrix.array.set(old.instanceMatrix.array);
            old.removeFromParent();
            old.dispose();
          }
          tower.add(mesh);
        }
        const progress = THREE.MathUtils.smoothstep(t, .23, .86);
        if (span.progress !== progress || span.offset !== count) {
          if (span.progress !== progress) terracePose(span.deck, progress, span.matrices);
          span.progress = progress;
          span.offset = count;
          for (let i = 0; i < pieces; i++) mesh.setMatrixAt(count + i, span.matrices[i]);
          dirty = true;
        }
        count += pieces;
      }
      if (mesh) {
        mesh.visible = count > 0;
        mesh.count = count;
        if (dirty) mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
