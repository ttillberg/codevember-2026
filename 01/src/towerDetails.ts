import * as THREE from 'three';
import { paper, paperRoughness } from './towerPaper';
import { sconce, wallPool, fixtureMaterial, lightPool } from './towerLanterns';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MM } from './origamiHouseNet';
import { PAPER_THICK, type OrigamiHouseRig, type WallOpening } from './origamiPaperMesh';

export const trim = new THREE.MeshStandardMaterial({ color: paper, roughness: paperRoughness, side: THREE.DoubleSide });
const quarter = Math.PI / 2;

// Each wall gets a local frame with Y up the facade and Z pointing outside.
export function facadeFolds(rig: OrigamiHouseRig, openings: WallOpening[], index: number) {
  const access: { root: THREE.Group; feet: THREE.Vector3[]; rail?: [THREE.Vector3, THREE.Vector3] }[] = [];
  const walls: THREE.Group[] = [];
  const strips: THREE.Mesh<THREE.BoxGeometry>[] = [];
  const fences = new Set<THREE.Mesh>();
  const folds: ((t: number) => void)[] = [];
  function joint(parent: THREE.Object3D, x: number, y: number, z = 0) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    parent.add(group);
    return group;
  }
  function strip(parent: THREE.Object3D, w: number, h: number, x: number, y: number, z = 0) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, PAPER_THICK), trim);
    mesh.position.set(x, y, z);
    strips.push(mesh);
    mesh.receiveShadow = true;
    parent.add(mesh);
  }
  function crease(pivot: THREE.Group, axis: 'x' | 'y' | 'z', angle: number, start: number, end: number) {
    folds.push(t => { pivot.rotation[axis] = angle * THREE.MathUtils.smoothstep(t, start, end); });
  }

  function stairs(wall: THREE.Group, x: number, y: number, run: number, drop: number) {
    const count = Math.max(5, Math.round(drop / 0.18));
    const dx = run / count, dy = drop / count;
    wall = joint(wall, 0, 0);
    const feet = [x + run - dx, x + run].flatMap(u =>
      [0.02, 0.185, 0.35].map(z => new THREE.Vector3(u, -PAPER_THICK, z)));

    const depth = 0.37;
    access.push({ root: wall, feet, rail: [
      new THREE.Vector3(x, y + .32, depth + .04),
      new THREE.Vector3(x + run, y + .32 - drop, depth + .04),
    ] });
    const slope = Math.atan(-drop / run);
    const length = Math.hypot(run, drop);
    const center = x + run / 2;
    const spine = joint(wall, center, y - drop / 2 - 0.05);
    strip(spine, length, 0.055, 0, 0);
    spine.rotation.z = slope;
    // Two half-depth leaves start folded back against one another.
    // Send the crease down the flight before the guard rail lifts.
    const steps = Array.from({ length: count }, (_, i) => {
      const tread = joint(wall, x + dx * (i + 0.5), y - dy * (i + 1));
      const lip = joint(tread, 0, depth / 2);
      strip(tread, Math.abs(dx), depth / 2, 0, depth / 4);
      strip(lip, Math.abs(dx), depth / 2, 0, depth / 4);
      return { tread, lip };
    });
    const outside = joint(wall, center, spine.position.y);
    const stringer = joint(outside, 0, 0);
    stringer.rotation.z = slope;
    strip(stringer, length, 0.055, 0, 0);
    const rail = joint(outside, 0, 0);
    const handrail = joint(rail, 0, 0.37);
    handrail.rotation.z = slope;
    strip(handrail, length, 0.04, 0, 0);
    for (let i = 0; i <= 3; i++) {
      const t = i / 3 - 0.5;
      strip(rail, 0.035, 0.37, run * t, 0.185 - drop * t);
    }
    folds.push(t => {
      steps.forEach(({ tread, lip }, i) => {
        const start = 0.36 + 0.29 * i / count;
        const a = quarter * THREE.MathUtils.smoothstep(t, start, start + 0.24);
        tread.rotation.x = a;
        lip.rotation.x = Math.PI - 2 * a;
      });
      const swing = quarter * THREE.MathUtils.smoothstep(t, 0.65, 0.89);
      outside.position.z = depth * Math.sin(swing);
      rail.rotation.x = -swing + quarter * THREE.MathUtils.smoothstep(t, 0.84, 0.99);
    });
  }

  function receiver(wall: THREE.Group, height: number, dish: boolean) {
    // The mast is hinged just outside the eave and lies down the wall.
    const mast = joint(wall, 0.98, height - 0.18, 0.04);
    const h = dish ? 0.57 : 1.03;
    strip(mast, 0.046, h, 0, h / 2);
    folds.push(t => { mast.rotation.x = Math.PI * (1 - THREE.MathUtils.smoothstep(t, 0.49, 0.86)); });
    const head = joint(mast, 0, h);
    if (!dish) {
      for (let i = 0; i < 4; i++) {
        const arm = joint(head, 0, -0.125 * i);
        strip(arm, 0.032, 0.8 - i * 0.1, 0, 0);
        crease(arm, 'z', quarter, 0.67 + i * 0.03, 0.88 + i * 0.03);
      }
      return;
    }
    // Radial paper gores unfold from a single stacked wedge.
    const count = 12, arc = Math.PI * 2 / count;
    const r = 0.34;
    const wedge = new THREE.BufferGeometry();
    wedge.setAttribute('position', new THREE.Float32BufferAttribute([
      0,0,0, r,0,0.12, r * Math.cos(arc),r * Math.sin(arc),0.12,
    ], 3));
    wedge.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 1,1], 2));
    wedge.setIndex([0, 1, 2]);
    wedge.computeVertexNormals();
    for (let i = 0; i < count; i++) {
      const petal = new THREE.Mesh(wedge, trim);
      head.add(petal);
      folds.push(t => {
        petal.rotation.z = -quarter + i * arc * THREE.MathUtils.smoothstep(t, 0.67, 0.98);
      });
    }
    const feed = joint(head, 0, 0);
    strip(feed, 0.035, 0.26, 0, 0.13);
    strip(feed, 0.08, 0.07, 0, 0.26);
    crease(feed, 'x', quarter, 0.76, 0.98);
    crease(head, 'x', -0.68, 0.72, 0.97);
  }

  // Choose once per window design, across all sides and stories.
  const upperTypes = [...new Set(openings.filter(o => !o.door && o.level > 0).map(o => o.windowType))];
  const balconyType = index % 3 === 1 || !upperTypes.length ? undefined : upperTypes[index % upperTypes.length];
  const overhang = new Map<string, number>();
  for (const bay of openings) {
    if (!bay.windowType || !bay.bayWidth) continue;
    const space = (bay.bayWidth - bay.width) * MM - 0.045;
    overhang.set(bay.windowType, Math.min(space, overhang.get(bay.windowType) ?? 0.36));
  }
  for (const [k, id] of ['front', 'right', 'back', 'left'].entries()) {
    const panel = rig.panels.get(id)!;
    const face = joint(panel.pivot, 0, -PAPER_THICK * 1.8);
    face.rotation.set(quarter, 0, 0);
    face.rotateZ(-k * quarter);
    // Lanterns stay independent when profiling without façade trim.
    const frame = joint(face, 0, 0);
    walls.push(frame);
    const sign = k === 1 || k === 2 ? -1 : 1;
    const bays = openings.filter(o => o.panel === id);
    const variant = index + k;
    let hasStairs = false;
    for (const [j, bay] of bays.entries()) {
      const x = bay.u * MM * sign;
      if (bay.door) {
        const box = joint(frame, x + (x > 0 ? -1 : 1) * (bay.width * MM / 2 + 0.19), 0.48);
        const mount = joint(face, box.position.x, 1.03);
        const bracket = joint(mount, 0, 0);
        bracket.add(new THREE.Mesh(sconce, fixtureMaterial));
        const wash = new THREE.Mesh(wallPool, lightPool);
        mount.add(wash);
        folds.push(t => {
          const open = THREE.MathUtils.smoothstep(t, .55, .91);
          bracket.rotation.y = (x > 0 ? -1 : 1) * quarter * (1 - open);
          bracket.scale.set(1, open, open);
          wash.scale.setScalar(open);
        });
        const flap = joint(box, 0, 0.18);
        strip(box, 0.27, 0.17, 0, 0.085);
        strip(flap, 0.31, 0.13, 0, -0.065);
        crease(flap, 'x', -1.32, 0.7, 0.95);
        crease(box, 'x', 0.38, 0.6, 0.84);
        continue;
      }
      const sill = !bay.windowType || bay.windowType !== balconyType;
      const margin = overhang.get(bay.windowType ?? '') ?? 0.12;
      const width = bay.width * MM + Math.min(margin, sill ? 0.12 : 0.36);
      const depth = sill ? 0.14 : 0.42;
      const deck = joint(frame, x, bay.bottom * MM - 0.035);
      strip(deck, width, depth, 0, depth / 2);
      crease(deck, 'x', quarter, 0.46 + 0.04 * (j % 4), 0.79);
      if (sill) continue;
      const rail = joint(deck, 0, depth, PAPER_THICK);
      strip(rail, width, 0.055, 0, -0.33);
      for (let n = 0; n <= 4; n++) strip(rail, 0.036, 0.33, (width - 0.04) * (n / 4 - 0.5), -0.165);
      crease(rail, 'x', quarter, 0.68, 0.94);
      if (bay.level === 1 && variant % 4 === 0 && !hasStairs) {
        hasStairs = true;
        const direction = x > 0 ? -1 : 1;
        const start = x + direction * width / 2;
        const run = direction * Math.min(1.72, 1.38 - start * direction);
        stairs(frame, start, bay.bottom * MM - 0.035, run, bay.bottom * MM - 0.11);
      }
    }

    const h = rig.net.spec.H * MM - 0.12;
    if (k === (index * 3 + 1) % 4 && index % 3 !== 2) receiver(frame, h, index % 3 === 1);
    if (variant % 4 === 1) {
      // Two scored strips close into an angular rain pipe.
      for (const side of [-1, 1]) {
        const pipe = joint(frame, 1.33 + side * 0.065, 0.06);
        strip(pipe, 0.115, h, -side * 0.0575, h / 2);
        crease(pipe, 'y', side * Math.acos(0.065 / 0.115), 0.44, 0.78);
      }
    } else if (variant % 4 === 3 && index % 3 !== 0) {
      const ladder = joint(frame, -1.22, h);
      const length = Math.hypot(h + PAPER_THICK, 0.31);
      access.push({ root: ladder, feet: [-0.155, 0.155].map(x => new THREE.Vector3(x, -length, 0)) });
      for (const side of [-1, 1]) strip(ladder, 0.045, length, side * 0.155, -length / 2);
      for (let y = 0.14; y < h; y += 0.27) strip(ladder, 0.31, 0.038, 0, -y);
      crease(ladder, 'x', -Math.atan2(0.31, h + PAPER_THICK), 0.54, 0.9);
      // Slide the mount down as the ladder leans out, keeping the feet
      // at roof height even when the rails are folded flush.
      folds.push(() => { ladder.position.y = length * Math.cos(ladder.rotation.x) - PAPER_THICK; });
    }
  }
  if (rig.net.spec.roofType === 'flat') {
    // All four rails travel on the same roof sheet, lying inward until
    // the roof closes. Leave a small gap at each corner for the hinges.
    const deck = joint(rig.panels.get('roofL')!.pivot, -rig.net.spec.W * MM / 2, -0.035);
    deck.rotation.z = Math.PI;
    const geometry = index % 2 === 0
      ? new THREE.BoxGeometry(2.78, 0.3, PAPER_THICK).translate(0, 0.13, 0)
      : mergeGeometries([
          new THREE.BoxGeometry(2.78, 0.04, 0.035).translate(0, 0.32, 0),
          ...[-1.37, 0, 1.37].map(x => new THREE.BoxGeometry(0.035, 0.34, 0.035).translate(x, 0.15, 0)),
        ]);
    for (let k = 0; k < 4; k++) {
      const edge = joint(deck, 0, (k % 2) * 0.024);
      edge.rotation.y = k * quarter;
      const rail = new THREE.Mesh(geometry, trim);
      rail.position.z = 1.41;
      edge.add(rail);
      fences.add(rail);
      folds.push(t => {
        rail.rotation.x = -quarter * (1 - THREE.MathUtils.smoothstep(t, 0.44 + k * 0.08, 0.72 + k * 0.08));
      });
    }
  }
  // Fold a double leaf down from the threshold, then raise the outer
  // rail and the two short returns. The landing chooses the host wall.
  const width = 2.56;
  const half = 0.41;
  const walk = joint(walls[0], 0, 0.045, 0.045);
  const lip = joint(walk, 0, half, -PAPER_THICK);
  for (const leaf of [walk, lip]) strip(leaf, width, half, 0, half / 2);
  const guard = joint(lip, 0, half, -PAPER_THICK);
  strip(guard, width, 0.045, 0, -0.34);
  for (const x of [-1.25, 0, 1.25]) strip(guard, 0.035, 0.35, x, -0.175);
  for (const side of [-1, 1]) {
    const end = joint(lip, side * 1.25, 0, -PAPER_THICK);
    strip(end, 0.34, 0.04, -side * 0.17, 0.02);
    strip(end, 0.04, half, -side * 0.34, half / 2);
    crease(end, 'y', -side * quarter, 0.77, 0.98);
  }
  folds.push(t => {
    const open = THREE.MathUtils.smoothstep(t, 0.37, 0.77);
    walk.rotation.x = quarter * open;
    lip.rotation.x = Math.PI * (1 - open);
    guard.rotation.x = quarter * THREE.MathUtils.smoothstep(t, 0.74, 0.95);
  });
  // Shift the staggered hinge sequence to begin just after contact.
  const fold = (progress: number) => {
    const t = 0.36 + 0.64 * progress;
    for (const fold of folds) fold(t);
  };
  return { fold, access, fences, strips, walls, walk, width, depth: half * 2 };
}
