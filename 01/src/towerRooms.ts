import * as THREE from 'three';
import { paper, paperRoughness } from './towerPaper';
import { PAPER_THICK } from './origamiPaperMesh';

export const card = new THREE.MeshStandardMaterial({ color: paper, roughness: paperRoughness, side: THREE.DoubleSide });
// Side panels hinge under a level top. Their lower edges slide along
// the floor as the top rises by the vertical reach of each panel.
export function furnish(floor: THREE.Mesh, seed: number, card: THREE.MeshStandardMaterial, storyHeight: number, withFurniture: boolean) {
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const room = new THREE.Group();
  floor.add(room);
  room.position.y = PAPER_THICK * 1.6;
  room.rotation.y = Math.floor(rand() * 4) * Math.PI / 2;
  const folds: ((opening: number) => void)[] = [];
  function panel(parent: THREE.Object3D, w: number, h: number, x: number, y: number, z: number) {
    const piece = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), card);
    piece.scale.set(w, h, 1);
    piece.position.set(x, y, z);
    parent.add(piece);
    return piece;
  }
  function furniture(x: number, z: number, w: number, d: number, h: number, kind: 'chair' | 'table' | 'cube') {
    const creases: ((angle: number) => void)[] = [];
    const legs = new THREE.Group();
    room.add(legs);
    legs.position.set(x, 0, z);
    const top = new THREE.Group();
    legs.add(top);
    top.position.y = h;
    panel(top, w, d, 0, 0, 0).rotation.x = -Math.PI / 2;
    for (const sign of [-1, 1]) {
      const side = new THREE.Group();
      top.add(side);
      side.position.x = sign * w / 2;
      panel(side, d, h, 0, -h / 2, 0).rotation.y = Math.PI / 2;
      creases.push(a => { side.rotation.z = sign * (a - Math.PI / 2); });
    }
    if (kind === 'cube') {
      for (const sign of [-1, 1]) {
        const face = new THREE.Group();
        top.add(face);
        face.position.z = sign * d / 2;
        panel(face, w, h, 0, -h / 2, 0);
        creases.push(a => { face.rotation.x = sign * (Math.PI / 2 - a); });
      }
    }
    if (kind === 'chair') {
      const back = new THREE.Group();
      top.add(back);
      back.position.z = d / 2;
      panel(back, w, 0.32, 0, 0.16, 0);
      // The back lifts only once the seat has cleared the floor.
      folds.push(opening => {
        back.rotation.x = (THREE.MathUtils.smoothstep(opening, 0.43, 0.83) - 1) * Math.PI / 2;
      });
    }
    const start = kind === 'table' ? 0.04 : kind === 'chair' ? 0.2 : 0.56;
    folds.push(opening => {
      const angle = THREE.MathUtils.smoothstep(opening, start, start + 0.4) * Math.PI / 2;
      top.position.y = h * Math.sin(angle);
      for (const crease of creases) crease(angle);
    });
  }

  const desk = rand() < 0.5;
  const side = rand() < 0.5 ? -1 : 1;
  const x = -side * (0.25 + 0.38 * rand());
  const z = desk ? -0.94 : -0.38;
  // Keep the lighting sequence identical for both layouts.
  const chairX = x + (rand() - 0.5) * 0.4;
  const cubeZ = 0.8 + rand() * 0.28;
  if (withFurniture) {
    furniture(x, z, desk ? 1.38 : 1, desk ? 0.59 : 0.8, 0.4, 'table');
    furniture(chairX, z + 0.77, 0.37, 0.37, 0.24, 'chair');
    furniture(side * 0.97, cubeZ, 0.45, 0.45, 0.4, 'cube');
  }

  // An accordion crease packs the divider into the smaller room. The
  // second half swings back so its top edge stays above the floor hinge.
  const hinge = new THREE.Group();
  hinge.position.x = side * 0.5;
  room.add(hinge);
  const half = (storyHeight - 2 * PAPER_THICK) / 2;
  const middle = new THREE.Group();
  middle.position.y = half;
  hinge.add(middle);
  for (const joint of [hinge, middle]) {
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(PAPER_THICK, half, 2.92), card);
    leaf.position.y = half / 2;
    joint.add(leaf);
  }
  const normal = new THREE.Vector3(side, 0, 0).applyQuaternion(room.quaternion);
  const lightSeeds = new THREE.Vector2(rand(), rand());
  const fold = (opening: number) => {
    const angle = side * Math.acos(THREE.MathUtils.clamp(opening, 0, 1));
    hinge.rotation.z = -angle;
    middle.rotation.z = 2 * angle;
    for (const unfold of folds) unfold(opening);
  };
  return { fold, normal, lightSeeds };
}
