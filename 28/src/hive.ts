// The hive: many bees on a flat surface, each about its own business, on white, with no floor to see and no
// shadows, as a photograph on a light table. All of them are three draws (body, wings, eyes), instanced: a bee is a row in two tables, where it stands and how much of each target it wears. So every
// bee has its own pose, and a pose is still only a mix of targets.
// What a bee does is small and local: it walks, wandering, round the others; it stops and looks about, or cleans
// its face; it puts its head down into a cell; now and then it fans. Its legs turn by how far it has gone, not by
// the clock, so the feet hold the ground.
import * as THREE from 'three';

export type Hive = { group: THREE.Group; step(dt: number): void; count: number; meshes: Record<string, THREE.Mesh> };
type State = 'walk' | 'pause' | 'inspect' | 'fan';

const LEGS = ['fl', 'fr', 'ml', 'mr', 'hl', 'hr'];
const TRIPOD = new Set(['fl', 'mr', 'hl']); // the three feet that move together
const STRIDE = 0.95; // cm a bee covers in one turn of its legs
const ROOM = 3.0; // cm2 of floor to a bee: close, as on a comb, legs among each other's
const NEAR = 1.3; // cm: closer than this to another (middle to middle), a bee gives way
const CROWD = 2.4; // cm: within this the others are a crowd, and a bee leans out of it
const MIDDLE = 0.45; // cm behind where a bee is said to be (its thorax) is the middle of it

const clamp = THREE.MathUtils.clamp, smoothstep = THREE.MathUtils.smoothstep;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function makeHive(
  parts: { name: string; geometry: THREE.BufferGeometry; material: THREE.Material; names: string[] }[],
  count: number,
  coat?: { geometry: THREE.BufferGeometry; material: THREE.Material; layers: number },
): Hive {
  const names = parts[0].names;
  const at: Record<string, number> = {};
  names.forEach((n, i) => (at[n] = i + 1)); // a row starts with how much of the bee as made
  const row = names.length + 1;
  const weights = new Float32Array(row * count);
  const morphs = new THREE.DataTexture(weights, row, count, THREE.RedFormat, THREE.FloatType);
  const places = new THREE.InstancedBufferAttribute(new Float32Array(count * 16), 16);
  places.setUsage(THREE.DynamicDrawUsage);

  const group = new THREE.Group();
  let floor = 0; // how far under its middle a bee's feet are
  const meshes: Record<string, THREE.Mesh> = {}; // by name (body, wing, eye, coat), for the page to change their geometry
  for (const { name, geometry, material } of parts) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    meshes[name] = mesh;
    mesh.instanceMatrix = places;
    mesh.morphTexture = morphs;
    mesh.frustumCulled = false;
    group.add(mesh);
    const pos = geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) floor = Math.min(floor, pos.getY(i));
  }

  // the coat: shells (main.ts, shellMaterial), so many to a bee. To the renderer each shell is one more bee, so
  // each has a row in both tables, the same as its bee's; which shell it is, it knows from its number
  const L = coat?.layers ?? 0;
  const coatPlaces = new THREE.InstancedBufferAttribute(new Float32Array(count * L * 16), 16);
  coatPlaces.setUsage(THREE.DynamicDrawUsage);
  const coatWeights = new Float32Array(row * count * L);
  const coatMorphs = new THREE.DataTexture(coatWeights, row, Math.max(1, count * L), THREE.RedFormat, THREE.FloatType);
  if (coat) {
    const mesh = new THREE.InstancedMesh(coat.geometry, [coat.material], count * L);
    meshes.coat = mesh;
    mesh.instanceMatrix = coatPlaces;
    mesh.morphTexture = coatMorphs;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  let seed = 2028;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const R = Math.sqrt((count * ROOM) / Math.PI);
  const bees = Array.from({ length: count }, () => {
    const r = R * Math.sqrt(rand()), a = rand() * 6.283;
    return {
      x: r * Math.cos(a), z: r * Math.sin(a), heading: rand() * 6.283, speed: 0, turn: 0, phase: rand() * 6.283,
      state: 'walk' as State, until: rand() * 6,
      size: 0.9 + 0.2 * rand(), seed: rand() * 100, pace: 0.9 + 1.3 * rand(),
      fold: 0.8 + 0.2 * rand(), askew: (rand() - 0.5) * 0.2, pollen: rand() < 0.15 ? 1 : 0, groomer: rand() < 0.4,
      gait: 0, still: 0, down: 0, fan: 0, mx: 0, mz: 0,
    };
  });

  let t = 0;
  const cells = new Map<number, number[]>();
  const cellOf = (x: number, z: number) => Math.floor(x / NEAR + 512) * 1024 + Math.floor(z / NEAR + 512);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), p = new THREE.Vector3(), s = new THREE.Vector3();

  function step(dt: number) {
    t += dt;
    cells.clear();
    bees.forEach((b, i) => {
      b.mx = b.x - Math.sin(b.heading) * MIDDLE * b.size;
      b.mz = b.z - Math.cos(b.heading) * MIDDLE * b.size;
      const c = cellOf(b.mx, b.mz);
      if (!cells.has(c)) cells.set(c, []);
      cells.get(c)!.push(i);
    });
    const ease = (k: number) => 1 - Math.exp(-dt * k);

    bees.forEach((b, i) => {
      if (t > b.until) {
        const r = rand(), long = rand();
        b.state = r < 0.56 ? 'walk' : r < 0.79 ? 'pause' : r < 0.95 ? 'inspect' : 'fan';
        b.until = t + (b.state === 'walk' ? 3 + 7 * long : b.state === 'pause' ? 1 + 3 * long : 2 + 5 * long);
      }
      const walking = b.state === 'walk';
      const fx = Math.sin(b.heading), fz = Math.cos(b.heading);

      // where it would go: wandering, back from the rim, and round whoever is in the way
      let steer = (Math.sin(t * 0.55 + b.seed) * 0.6 + Math.sin(t * 1.5 + b.seed * 2.3) * 0.4) * 1.2;
      const out = Math.hypot(b.x, b.z);
      if (out > R * 0.85) steer += 2.5 * wrap(Math.atan2(-b.x, -b.z) - b.heading) * smoothstep(out, R * 0.85, R * 1.05);
      let blocked = 0, awayX = 0, awayZ = 0;
      const cx = Math.floor(b.mx / NEAR + 512), cz = Math.floor(b.mz / NEAR + 512);
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          const near = cells.get((cx + dx) * 1024 + cz + dz);
          if (!near) continue;
          for (const j of near) {
            if (j === i) continue;
            const o = bees[j], ox = o.mx - b.mx, oz = o.mz - b.mz, d = Math.hypot(ox, oz);
            if (d < 1e-4) continue;
            // a crowd further off is something to walk out of, gently: or they end in knots with bare floor between
            if (d < CROWD) (awayX -= (ox / d) * (1 - d / CROWD)), (awayZ -= (oz / d) * (1 - d / CROWD));
            if (d > NEAR) continue;
            const push = 1 - d / NEAR;
            // nobody stands in anybody: both give, the one walking gives more
            b.x -= (ox / d) * push * dt * (walking ? 4 : 2);
            b.z -= (oz / d) * push * dt * (walking ? 4 : 2);
            const ahead = (ox * fx + oz * fz) / d;
            if (ahead > 0.2) {
              blocked += push * ahead * 1.2;
              steer += (ox * fz - oz * fx > 0 ? -1 : 1) * push * 3.5; // it is on my left: I go right
            }
          }
        }
      }

      const crowded = Math.hypot(awayX, awayZ);
      if (crowded > 0.6) steer += 0.7 * Math.min(1.5, crowded) * wrap(Math.atan2(awayX, awayZ) - b.heading);
      b.speed += ((walking ? b.pace * (1 - Math.min(0.75, blocked)) : 0) - b.speed) * ease(4);
      b.turn += ((walking ? steer : 0) - b.turn) * ease(5);
      b.heading += b.turn * dt;
      b.x += fx * b.speed * dt;
      b.z += fz * b.speed * dt;
      // the legs turn by the ground covered, and a little by turning on the spot
      b.phase += ((b.speed / (STRIDE * b.size)) + Math.abs(b.turn) * 0.3) * 6.2832 * dt;
      b.gait += (clamp((b.speed + Math.abs(b.turn) * 0.5) / 0.5, 0, 1) - b.gait) * ease(8);
      b.still += ((b.state === 'pause' ? 1 : 0) - b.still) * ease(4);
      b.down += ((b.state === 'inspect' ? 1 : 0) - b.down) * ease(3);
      b.fan += ((b.state === 'fan' ? 1 : 0) - b.fan) * ease(5);

      // ---- its pose: a row of weights
      const o = i * row;
      weights.fill(0, o, o + row);
      weights[o] = 1;
      const set = (name: string, v: number) => (weights[o + at[name]] = v);
      const g = b.gait, turned = clamp(b.turn / 1.6, -1, 1);
      for (const leg of LEGS) {
        const a = b.phase + (TRIPOD.has(leg) ? 0 : Math.PI);
        set(`leg_${leg}_fwd`, Math.max(0, Math.cos(a)) * 0.8 * g);
        set(`leg_${leg}_back`, Math.max(0, -Math.cos(a)) * 0.8 * g);
        set(`leg_${leg}_lift`, Math.max(0, -Math.sin(a)) * 0.8 * g);
      }
      // cleaning its face with one front foot and then the other
      if (b.groomer && b.still > 0.01) {
        const wipe = Math.sin(t * 5 + b.seed);
        set('leg_fl_lift', Math.max(0, wipe) * 0.9 * b.still);
        set('leg_fr_lift', Math.max(0, -wipe) * 0.9 * b.still);
        set('head_down', 0.35 * b.still);
      }
      // the body bends into a turn, and sways as it walks; standing, the head looks about
      const sway = Math.sin(b.phase), look = Math.sin(t * 0.9 + b.seed * 3) * b.still * (b.groomer ? 0.2 : 0.8);
      set('abdomen_left', Math.max(0, sway) * 0.25 * g + Math.max(0, turned) * 0.5);
      set('abdomen_right', Math.max(0, -sway) * 0.25 * g + Math.max(0, -turned) * 0.5);
      set('head_left', clamp(Math.max(0, turned) * 0.6 + Math.max(0, look), 0, 1));
      set('head_right', clamp(Math.max(0, -turned) * 0.6 + Math.max(0, -look), 0, 1));
      set('head_tilt_l', Math.max(0, Math.sin(t * 0.6 + b.seed * 5)) * 0.4 * b.still);
      set('abdomen_stretch', 0.12 + 0.1 * Math.sin(t * 3.1 + b.seed)); // it breathes with its abdomen
      set('abdomen_down', 0.12 * (1 - b.down));
      set('abdomen_up', 0.35 * b.down + 0.55 * b.fan);
      set('head_down', Math.max(weights[o + at.head_down], 0.75 * b.down));
      set('tongue_out', b.down * Math.max(0, Math.sin(t * 1.3 + b.seed)) * 0.7);
      // antennae never still: feeling ahead as it walks, down into the cell as it looks
      const quick = 5 + (b.seed % 3);
      set('antenna_l_up', (0.35 + 0.35 * Math.sin(t * quick + b.seed)) * (1 - b.down));
      set('antenna_r_up', (0.35 + 0.35 * Math.sin(t * quick + b.seed + 2)) * (1 - b.down));
      set('antenna_l_out', 0.3 + 0.3 * Math.sin(t * 2.3 + b.seed * 2));
      set('antenna_r_out', 0.3 + 0.3 * Math.sin(t * 2.3 + b.seed * 2 + 1.4));
      set('antenna_l_down', 0.8 * b.down);
      set('antenna_r_down', 0.8 * b.down);
      // wings folded over the back, none quite alike; a fanning bee opens and beats them where it stands
      const beat = t * 6.2832 * 13 + b.seed;
      set('wing_l_fold', clamp(b.fold + b.askew, 0, 1) * (1 - b.fan));
      set('wing_r_fold', clamp(b.fold - b.askew, 0, 1) * (1 - b.fan));
      for (const side of ['l', 'r']) {
        set(`wing_${side}_up`, Math.max(0, Math.sin(beat)) * 0.6 * b.fan);
        set(`wing_${side}_down`, Math.max(0, -Math.sin(beat)) * 0.3 * b.fan);
        set(`wing_${side}_twist`, Math.cos(beat) * 0.6 * b.fan);
      }
      set('pollen', b.pollen);

      // ---- where it stands
      e.set(0.16 * b.down, b.heading, Math.sin(b.phase) * 0.03 * g);
      q.setFromEuler(e);
      m.compose(p.set(b.x, -floor * b.size, b.z), q, s.setScalar(b.size));
      m.toArray(places.array, i * 16);
    });
    if (L) {
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < L; k++) {
          coatWeights.set(weights.subarray(i * row, (i + 1) * row), (i * L + k) * row);
          coatPlaces.array.set(places.array.subarray(i * 16, (i + 1) * 16), (i * L + k) * 16);
        }
      }
      coatPlaces.needsUpdate = true;
      coatMorphs.needsUpdate = true;
    }
    places.needsUpdate = true;
    morphs.needsUpdate = true;
  }

  // let them find room before anyone looks
  for (let i = 0; i < 400; i++) step(1 / 30);
  return { group, step, count, meshes };
}
