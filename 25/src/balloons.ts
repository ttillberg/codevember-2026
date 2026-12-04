// Helium balloons, each on a string tied down in its room. Let go of, one goes up and stays under the lid, its string
// hanging from it. They are a handful of points, moved here and not in the simulation: lift, drag, the air over
// what blows, a string that is taut or is not, the room, what hangs in it, and each other. The cloth is kept out of
// them (sim.ts has where they are); they do not feel the cloth.
import * as THREE from 'three/webgpu';
import { BALLOON_SLOTS, HALF, STEP, balloonAt } from './sim';

const R = 0.12; // across the middle
const TALL = 1.2; // and that much taller than wide
const LIFT = 2.6; // m/s² up, before the drag
const DRAG = 0.96; // a frame
const POINTS = 12; // along a string

/** A bunch of balloons and the room they are in. Everything is in the room's own frame. */
export type Bunch = {
  room: THREE.Object3D; // what they are drawn in
  origin: THREE.Vector3; // where that is in the world
  slot: number; // the first of their places in the simulation
  floor: number; // what they are tied to, and cannot go under
  /** x, z, how long its string is, its colour. */
  tied: [x: number, z: number, string: number, hue: number][];
  /** How one is made fast: a loop round a rail, or an eye in the floor. */
  knot: 'rail' | 'eye';
  /** What blows up from the floor, now: where, how wide, how hard. */
  jets: () => { x: number; z: number; wide: number; power: number }[];
  /** A mouth in the lid, if there is one: none of them sits in it. */
  mouth?: [x: number, z: number];
  /** What else is in the room to go round. */
  hung?: { at: THREE.Vector3; r: number }[];
  /** The balloon's skin. */
  skin: (hue: number) => THREE.Material;
};

export function makeBalloons(bunch: Bunch) {
  if (bunch.slot + bunch.tied.length > BALLOON_SLOTS) throw new Error('more balloons than the simulation has room for');
  const shape = new THREE.SphereGeometry(R, 32, 20).scale(1, TALL, 1);
  const neck = new THREE.ConeGeometry(0.02, 0.035, 12).translate(0, -R * TALL - 0.006, 0);
  const twine = new THREE.LineBasicNodeMaterial({ color: 0xf4f2ec, transparent: true, opacity: 0.8 });
  const cord = new THREE.MeshStandardNodeMaterial({ color: 0xf4f2ec, roughness: 0.8 });
  const up = new THREE.Vector3(0, 1, 0);
  const lean = new THREE.Vector3();
  const d = new THREE.Vector3();
  const world = new THREE.Vector3();

  const all = bunch.tied.map(([x, z, string, hue], i) => {
    const anchor = new THREE.Vector3(x, bunch.floor, z);
    const rubber = bunch.skin(hue);
    const body = new THREE.Group();
    body.add(new THREE.Mesh(shape, rubber), new THREE.Mesh(neck, rubber));
    const line = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(POINTS * 3), 3)), twine);
    line.frustumCulled = false;
    // a loop of the string, round the rail or flat on the floor, and a knot on top of it
    const knot = new THREE.Group();
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.0045, 8, 20), cord);
    if (bunch.knot === 'eye') loop.rotation.x = Math.PI / 2;
    else if (Math.abs(z) > Math.abs(x)) loop.rotation.y = Math.PI / 2;
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.008, 10, 8), cord);
    bead.position.y = bunch.knot === 'eye' ? 0.008 : 0.016;
    knot.add(loop, bead);
    knot.position.copy(anchor);
    bunch.room.add(body, line, knot);
    return { i, anchor, string, body, line, tied: true, p: new THREE.Vector3(), v: new THREE.Vector3(), end: new THREE.Vector3(), axis: new THREE.Vector3(0, 1, 0) };
  });
  type Balloon = (typeof all)[number];

  function tie(b: Balloon) {
    b.tied = true;
    // inside the room, over where it is tied
    b.p.set(THREE.MathUtils.clamp(b.anchor.x, -0.8, 0.8), b.anchor.y + b.string * 0.9, THREE.MathUtils.clamp(b.anchor.z, -0.8, 0.8));
    b.v.set(0, 0, 0);
    b.end.copy(b.anchor);
  }
  all.forEach(tie);

  let t = 0;
  function tick() {
    t += STEP;
    const jets = bunch.jets();
    let blowing = 0;
    for (const jet of jets) blowing += jet.power / jets.length;
    for (const b of all) {
      // helium, and the room's air: it rises faster over what blows and is shouldered out of the jet, and none of
      // the air is still
      let ax = Math.sin(t * 1.3 + b.i * 2.1) * 0.22 + Math.sin(t * 2.9 + b.i) * 0.14;
      let ay = LIFT;
      let az = Math.cos(t * 1.1 + b.i * 1.7) * 0.22 + Math.sin(t * 3.3 + b.i * 0.6) * 0.14;
      ax *= 0.35 + blowing;
      az *= 0.35 + blowing;
      for (const jet of jets) {
        const dx = b.p.x - jet.x;
        const dz = b.p.z - jet.z;
        const far = Math.hypot(dx, dz);
        const push = Math.exp(-((far / jet.wide) ** 2)) * jet.power;
        ay += push * 1.4;
        ax += (dx / (far + 0.05)) * push * 0.8;
        az += (dz / (far + 0.05)) * push * 0.8;
      }
      b.v.x = (b.v.x + ax * STEP) * DRAG;
      b.v.y = (b.v.y + ay * STEP) * DRAG;
      b.v.z = (b.v.z + az * STEP) * DRAG;
      b.p.addScaledVector(b.v, STEP);
    }
    // each other
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        d.subVectors(all[j].p, all[i].p);
        const gap = d.length();
        if (gap > 2 * R || gap < 1e-6) continue;
        d.multiplyScalar((2 * R - gap) / gap / 2);
        all[i].p.sub(d);
        all[j].p.add(d);
        all[i].v.addScaledVector(d, -6);
        all[j].v.addScaledVector(d, 6);
      }
    }
    for (const b of all) {
      const knotDrop = R * TALL + 0.02; // from its middle down to where the string is on
      if (b.tied) {
        // the string, from where it is tied to the balloon's neck: no longer than it is
        d.subVectors(b.p, b.anchor);
        const out = d.length();
        const most = b.string + knotDrop;
        if (out > most) {
          d.multiplyScalar(1 / out);
          b.p.copy(b.anchor).addScaledVector(d, most);
          const away = b.v.dot(d);
          if (away > 0) b.v.addScaledVector(d, -away);
        }
      }
      // what hangs in the room: round it
      for (const thing of bunch.hung ?? []) {
        d.subVectors(b.p, thing.at);
        const gap = d.length();
        if (gap > R + thing.r || gap < 1e-6) continue;
        d.multiplyScalar(1 / gap);
        b.p.copy(thing.at).addScaledVector(d, R + thing.r);
        const into = b.v.dot(d);
        if (into < 0) b.v.addScaledVector(d, -into * 1.3);
      }
      // the room. Under the lid it rubs on the glass and stays where it came up
      const side = HALF - R - 0.012;
      for (const k of ['x', 'z'] as const) {
        if (Math.abs(b.p[k]) > side) { b.p[k] = Math.sign(b.p[k]) * side; b.v[k] *= -0.3; }
      }
      const top = HALF - R * TALL - 0.008;
      if (b.p.y > top) {
        b.p.y = top;
        if (b.v.y > 0) b.v.y *= -0.25;
        b.v.x *= 0.9;
        b.v.z *= 0.9;
        if (bunch.mouth) {
          const dx = b.p.x - bunch.mouth[0];
          const dz = b.p.z - bunch.mouth[1];
          const near = Math.hypot(dx, dz);
          if (near < 0.3) { b.v.x += (dx / (near + 0.01)) * 0.04; b.v.z += (dz / (near + 0.01)) * 0.04; }
        }
      }
      b.p.y = Math.max(b.p.y, bunch.floor + R * TALL);

      // it stands along its string while it is held, and upright, leaning into its way, when it is not
      if (b.tied) lean.subVectors(b.p, b.anchor).normalize().lerp(up, 0.35);
      else lean.set(b.v.x * 0.25, 1, b.v.z * 0.25);
      b.axis.lerp(lean.normalize(), 0.15).normalize();
      b.body.position.copy(b.p);
      b.body.quaternion.setFromUnitVectors(up, b.axis);
      (balloonAt.array[bunch.slot + b.i] as THREE.Vector4).set(b.p.x + bunch.origin.x, b.p.y + bunch.origin.y, b.p.z + bunch.origin.z, R * 1.1);

      // the string: taut to where it is tied, or let go of there and following the balloon up, to hang under it
      const neckAt = d.copy(b.p).addScaledVector(b.axis, -knotDrop);
      if (b.tied) b.end.copy(b.anchor);
      else {
        b.end.x += (neckAt.x - b.v.x * 0.2 - b.end.x) * 0.06;
        b.end.z += (neckAt.z - b.v.z * 0.2 - b.end.z) * 0.06;
        b.end.y += (Math.max(bunch.floor + 0.02, neckAt.y - b.string) - b.end.y) * 0.05;
      }
      const at = b.line.geometry.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < POINTS; k++) {
        const s = k / (POINTS - 1);
        // loose, it sways a little in the room's air, more the further down
        const sway = b.tied ? 0 : Math.sin(t * 3.1 + s * 5 + b.i) * 0.03 * s * (0.4 + blowing);
        at.setXYZ(k, neckAt.x + (b.end.x - neckAt.x) * s * s + sway, neckAt.y + (b.end.y - neckAt.y) * s, neckAt.z + (b.end.z - neckAt.z) * s * s + sway * 0.6);
      }
      at.needsUpdate = true;
    }
  }

  return {
    tick,
    /** Tie them all on again. */
    reset() { all.forEach(tie); },
    /** Which one the ray (in the world) goes through, and how far along it: the nearest, or null. */
    under(ray: THREE.Ray) {
      let found: { i: number; along: number } | null = null;
      for (const b of all) {
        world.copy(b.p).add(bunch.origin);
        if (ray.distanceSqToPoint(world) > (R * 1.25) ** 2) continue;
        const along = world.sub(ray.origin).dot(ray.direction);
        if (!found || along < found.along) found = { i: b.i, along };
      }
      return found;
    },
    /** A press on one: tied, it is let go of; loose, it is knocked down, and comes up again. */
    press(i: number) {
      const b = all[i];
      if (b.tied) { b.tied = false; b.v.y += 0.6; } else b.v.set((Math.random() - 0.5) * 1.5, -2.2, (Math.random() - 0.5) * 1.5);
    },
    state: () => all.map((b) => ({ tied: b.tied, at: b.p.toArray().map((x) => +x.toFixed(2)) })),
  };
}
