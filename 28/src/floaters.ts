// Petals and clover leaves loose in the air round the hive: blown off the meadow, floating. Each goes slowly round the
// ball on a way of its own (a great circle that leans as it goes, its distance from the ball breathing in and out),
// turning over and over and fluttering as a light thing does, and is drawn smaller, to nothing, close to the camera (a
// petal on the lens would be a blur over half the picture). In the hive's own frame: the page puts the group in it.
import * as THREE from 'three';

/** how many petals, how many clover leaves; how far out (in radii of the ball, least and most); cm a petal is long,
 * and a clover leaf across; how near the camera one is gone, cm */
const FLOAT = { petals: 140, clovers: 28, near: 1.25, far: 3.6, petal: 0.75, clover: 1.3, gone: 2.5 };

/** a petal: an oval a little cupped along and across, its foot at the middle, along +y */
function petalGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.5);
  shape.bezierCurveTo(0.42, -0.35, 0.36, 0.38, 0, 0.5);
  shape.bezierCurveTo(-0.36, 0.38, -0.42, -0.35, 0, -0.5);
  const g = new THREE.ShapeGeometry(shape, 8), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setZ(i, 0.35 * x * x + 0.12 * y * y); // (cupped)
  }
  g.computeVertexNormals();
  return g;
}

/** a clover leaf: three hearts round a middle, a little turned up */
function cloverGeometry() {
  const heart = new THREE.Shape();
  heart.moveTo(0, 0);
  heart.bezierCurveTo(0.22, 0.08, 0.34, 0.32, 0.22, 0.46);
  heart.bezierCurveTo(0.14, 0.54, 0.04, 0.5, 0, 0.42);
  heart.bezierCurveTo(-0.04, 0.5, -0.14, 0.54, -0.22, 0.46);
  heart.bezierCurveTo(-0.34, 0.32, -0.22, 0.08, 0, 0);
  const leaves = [0, 1, 2].map((k) => {
    const g = new THREE.ShapeGeometry(heart, 6), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, 0.25 * p.getY(i) * p.getY(i));
    return g.rotateZ((k * Math.PI * 2) / 3);
  });
  const g = new THREE.BufferGeometry(), pos: number[] = [];
  for (const leaf of leaves) {
    const p = leaf.toNonIndexed().attributes.position;
    for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), p.getZ(i));
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

type Floater = { axis: THREE.Vector3; from: THREE.Vector3; rate: number; out: number; breathe: number; spin: THREE.Vector3; spinRate: number; size: number; seed: number };

/** the floaters round a ball of `radius`, petals in the meadow's `colours` (some white among them) */
export function makeFloaters(radius: number, colours: THREE.Color[], rand: () => number = Math.random) {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide });
  const kinds = [
    { mesh: new THREE.InstancedMesh(petalGeometry(), material, FLOAT.petals), size: FLOAT.petal },
    { mesh: new THREE.InstancedMesh(cloverGeometry(), material, FLOAT.clovers), size: FLOAT.clover },
  ];
  const all: Floater[][] = kinds.map(({ mesh, size }, kind) => {
    const list: Floater[] = [];
    for (let i = 0; i < mesh.count; i++) {
      const axis = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      const from = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5);
      from.addScaledVector(axis, -from.dot(axis)).normalize();
      list.push({
        axis, from, rate: (0.015 + 0.04 * rand()) * (rand() < 0.5 ? -1 : 1), out: radius * (FLOAT.near + (FLOAT.far - FLOAT.near) * Math.pow(rand(), 1.4)),
        breathe: 0.08 + 0.1 * rand(), spin: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(), spinRate: 0.4 + 1.2 * rand(),
        size: size * (0.7 + 0.6 * rand()), seed: rand() * 100,
      });
      const c = kind ? new THREE.Color().setHSL(0.27 + 0.05 * rand(), 0.55, 0.3 + 0.12 * rand()) : rand() < 0.2 ? new THREE.Color(0xfbf7ef) : colours[Math.floor(rand() * colours.length)]?.clone() ?? new THREE.Color(0xf2a7c3);
      mesh.setColorAt(i, c);
    }
    mesh.frustumCulled = false; // (they move: no bounds kept)
    group.add(mesh);
    return list;
  });

  const p = new THREE.Vector3(), q = new THREE.Quaternion(), wob = new THREE.Quaternion(), s = new THREE.Vector3(), m = new THREE.Matrix4(), lean = new THREE.Vector3();
  const e = new THREE.Euler();
  /** where they are at time t (s), the camera at `camera` (in the hive's frame) */
  function update(t: number, camera: THREE.Vector3) {
    for (let kind = 0; kind < kinds.length; kind++) {
      const mesh = kinds[kind].mesh, list = all[kind];
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        // round the ball, the way leaning slowly; out and in
        lean.copy(f.axis).applyAxisAngle(f.from, 0.4 * Math.sin(t * 0.05 + f.seed));
        p.copy(f.from).applyAxisAngle(lean, t * f.rate + f.seed).multiplyScalar(f.out * (1 + f.breathe * Math.sin(t * 0.11 + f.seed * 1.7)));
        // over and over, and a flutter on top
        q.setFromAxisAngle(f.spin, t * f.spinRate + f.seed);
        wob.setFromEuler(e.set(0.5 * Math.sin(t * 2.3 + f.seed), 0, 0.4 * Math.sin(t * 1.7 + f.seed * 2)));
        q.multiply(wob);
        const near = Math.min(1, Math.max(0, (p.distanceTo(camera) - FLOAT.gone) / FLOAT.gone));
        m.compose(p, q, s.setScalar(f.size * near));
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  return { group, update };
}
