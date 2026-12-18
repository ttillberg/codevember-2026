import { boltLeg } from './legs';
import { glance, strideFor } from './motion';
import * as T from 'three';
import { group, eye, nut, screw, wire, tab, wrench, iron, tin, zinc, tau, mesh } from './parts';
import { shadow } from './stage';

const { sin, cos, PI } = Math;
const sides = [-1, 1];
type Node = T.Object3D;
// Half-width includes the reach of tails, antennae and swinging hands.
const lineup = [
  ['turtle', 1.05, 1.22],
  ['ant', 0.75, 0.85],
  ['rocker', 1.05, 1.12],
  ['heavy', 1.05, 1.04],
  ['ostrich', 1, 1.13],
  ['jester', 0.95, 1.01],
  ['hedgehog', 0.94, 1.04],
  ['cat', 0.94, 1.04],
  ['scout', 0.95, 0.93],
  ['hook', 0.96, 0.89],
  ['spaniel', 0.89, 0.86],
  ['round', 0.99, 0.92],
  ['duck', 0.92, 0.93],
  ['gentleman', 1, 1.06],
  ['caterpillar', 0.95, 1.25],
  ['butterfly', 0.8, 0.82],
  ['tiny', 0.8, 0.56],
  ['crab', 0.83, 0.88],
  ['snail', 0.91, 1.02],
  ['chick', 0.72, 0.75],
  ['frog', 0.87, 0.88],
  ['mouse', 0.83, 0.97],
] as const;
type Kind = (typeof lineup)[number][0];

function disc(parent: Node, x: number, y: number, r: number, d: number, mat = zinc, round = false) {
  const g = group(parent, x, y);
  g.rotation.x = -PI / 2;
  nut(g, r, d, 0, mat, round ? 32 : 6);
  return g;
}
function oval(parent: Node, x: number, y: number, z: number, w: number, h: number, d: number, mat = tin) {
  const m = mesh(parent, new T.SphereGeometry(1, 36, 22), mat);
  m.position.set(x, y, z);
  m.geometry.scale(w, h, d);
  return m;
}
function stud(p: Node, x: number, y: number, z: number, r = 0.065) {
  const g = group(p, x, y, z);
  nut(g, r, 0.054, 0, zinc);
  nut(group(g, 0, 0, 0.033), r * 0.48, 0.027, 0, iron);
}
function antenna(p: Node, x: number, y: number, angle: number, h: number) {
  const pole = group(p, x, y);
  pole.rotation.z = angle;
  screw(pole, 0.055, h, 7);
  disc(pole, 0, h, 0.125, 0.095);
  return { pole, angle };
}
function face(parent: Node, x: number, y: number, size: number) {
  const head = group(parent, x, y, 0.074);
  head.scale.setScalar(size);
  oval(head, 0, -0.183, -0.116, 0.326, 0.064, 0.068, iron);
  for (const s of sides) eye(group(head, s * 0.249), false);
  wire(
    head,
    [
      [-0.22, -0.137, 0],
      [0, -0.306, 0.06],
      [0.22, -0.137, 0],
    ],
    0.031,
    tin,
  );
  return head;
}
function beak(head: Node) {
  const bill = mesh(head, new T.ConeGeometry(0.18, 0.62, 32), tin);
  bill.scale.z = 0.53;
  bill.rotation.x = PI / 2 + 0.24;
  bill.position.set(0, -0.25, 0.33);
}
function feather(
  p: Node,
  x: number,
  y: number,
  z: number,
  a: number,
  length: number,
  width: number,
  mat = tin,
) {
  const blade = group(p, x, y, z);
  blade.rotation.z = a;
  oval(blade, 0, length * 0.44, 0, width, length * 0.56, 0.037, mat);
  return blade;
}
function jointedArm(body: Node, sign: number, y: number, lateral: number, raised: boolean) {
  const z = lateral === 0.405 ? 0.493 : 0.285;
  const arm = group(body, -sign * lateral, y, sign * z);
  const axle = group(arm, 0, 0, -sign * 0.215);
  axle.rotation.x = (sign * PI) / 2;
  screw(axle, 0.061, 0.23, 4);
  const dir = raised ? -sign : 1;
  wire(
    arm,
    [
      [0, 0, 0],
      [dir * 0.22, -0.19, sign * 0.065],
      [dir * 0.36, -0.03, sign * 0.11],
    ],
    0.057,
    iron,
  );
  stud(arm, 0, 0, 0.04, 0.084);
  stud(arm, dir * 0.22, -0.19, sign * 0.065 + 0.045);
  const hand = group(arm, dir * 0.4, 0.057, sign * 0.11);
  if (raised) wrench(hand);
  else nut(hand, 0.119, 0.149, 0.046, zinc);
  return arm;
}

function build(root: T.Group, kind: Kind, size: number, offset: number) {
  const body = group(root);
  const bird = kind === 'ostrich' || kind === 'duck' || kind === 'chick';
  const bulky = kind === 'round' || kind === 'heavy';
  const quad = ['ant', 'turtle', 'hedgehog', 'butterfly', 'frog', 'mouse'].includes(kind);
  const long = kind === 'ostrich' || kind === 'jester';
  const little = kind === 'tiny' || kind === 'crab' || kind === 'caterpillar';
  const hip = long ? 0.71 : little ? 0.32 : quad ? 0.375 : kind === 'snail' ? 0 : 0.49;
  const stride = strideFor(kind);
  let head: T.Group;
  const arms: T.Group[] = [],
    wings: T.Group[] = [],
    segments: T.Group[] = [];
  const feelers: ReturnType<typeof antenna>[] = [];
  const springs: T.Group[] = [];
  let tail: T.Group | undefined;
  let cane: T.Group | undefined;

  shadow(root, kind === 'caterpillar' ? 3.7 : quad || kind === 'snail' ? 2.8 : 1.94, 1.14, 0.68);

  if (kind === 'snail') {
    // A rolled strip forms the shell. The lower rail glides on the floor.
    oval(body, -0.08, 0.099, 0, 0.92, 0.099, 0.235, iron);
    wire(
      body,
      [
        [-0.88, 0.104, 0],
        [-0.32, 0.12, 0],
        [0.4, 0.15, 0],
        [0.663, 0.412, 0],
      ],
      0.094,
      tin,
    );
    nut(group(body, -0.21, 0.63), 0.54, 0.32, 0, iron, 48);
    const spiral = Array.from({ length: 68 }, (_, i) => {
      const a = (i / 67) * PI * 4.55,
        r = 0.036 + i * 0.0072;
      return [-0.21 + r * cos(a), 0.63 + r * sin(a), 0.18];
    });
    wire(body, spiral, 0.048, tin);
    head = group(body, 0.647, 0.44);
    oval(head, 0, 0, 0, 0.19, 0.139, 0.15);
    for (const s of sides) {
      const stalk = group(head, s * 0.085, 0.042);
      stalk.rotation.z = -s * 0.24;
      screw(stalk, 0.058, 0.455, 8);
      const socket = group(stalk, 0, 0.475);
      socket.scale.setScalar(0.68);
      eye(socket, false);
      springs.push(stalk);
    }
  } else if (kind === 'caterpillar') {
    for (let i = 0; i < 5; i++) {
      const segment = group(body, (i - 2) * 0.411);
      nut(segment, 0.267, 0.37, 0.11, i % 2 ? tin : zinc);
      segments.push(segment);
    }
    head = face(segments[4], 0.295, 0.236, 0.665);
    screw(group(segments[4], 0.14, 0.097), 0.081, 0.21, 4).rotation.z = -0.85;
    for (const s of sides) feelers.push(antenna(head, s * 0.15, 0.173, -s * 0.35, 0.43));
  } else if (bird) {
    const tall = kind === 'ostrich';
    oval(body, -0.095, 0.237, 0, 0.517, 0.362, 0.31);
    const neck = group(body, 0.226, 0.312);
    neck.rotation.z = -0.195;
    screw(neck, 0.103, tall ? 1.082 : 0.437, tall ? 16 : 6);
    head = face(body, tall ? 0.449 : 0.329, tall ? 1.405 : 0.804, tall ? 0.738 : 0.71);
    beak(head);
    if (tall) feelers.push(antenna(head, -0.204, 0.18, 0.18, 0.213));
    for (const s of sides) {
      const wing = group(body, 0.149, 0.388, s * 0.278);
      for (let i = 0; i < 4; i++)
        feather(
          wing,
          0,
          -i * 0.04,
          s * 0.034 * i,
          1.54 + 0.172 * i,
          0.91 - 0.073 * i,
          0.114,
          i % 2 ? zinc : tin,
        );
      stud(wing, 0, 0, s * 0.153);
      wings.push(wing);
    }
  } else if (quad) {
    const turtle = kind === 'turtle',
      hog = kind === 'hedgehog',
      frog = kind === 'frog';
    oval(body, 0, 0.166, 0, turtle ? 0.705 : 0.531, 0.301, 0.345, zinc);
    head = face(body, turtle ? 0.897 : frog ? 0.294 : 0.447, frog ? 0.553 : 0.475, frog ? 0.93 : 0.75);
    if (turtle) {
      screw(group(body, 0.45, 0.327), 0.127, 0.465, 6).rotation.z = -1.32;
      const shell = mesh(body, new T.SphereGeometry(1, 56, 28, 0, tau, 0, PI / 2), tin);
      shell.position.set(-0.073, 0.28, 0);
      shell.scale.set(0.823, 0.56, 0.619);
      const edge = mesh(body, new T.TorusGeometry(1, 0.039, 12, 64), iron);
      edge.rotation.x = PI / 2;
      edge.position.copy(shell.position);
      edge.scale.set(0.823, 0.619, 1);
      for (const x of [-0.54, -0.25, 0.05, 0.35])
        stud(body, x, 0.28, 0.61 * Math.sqrt(1 - ((x + 0.073) / 0.823) ** 2));
    } else if (hog) {
      for (let row = 0; row < 3; row++)
        for (let i = 0; i < 7; i++) {
          const a = i * 0.23;
          feather(
            body,
            0.15 - i * 0.083,
            0.314 - i * 0.022,
            row * 0.148 - 0.094,
            0.46 + a,
            0.79 - row * 0.127,
            0.069,
            row === 1 ? zinc : tin,
          );
        }
    } else if (kind === 'butterfly') {
      for (const s of sides) {
        const wing = group(body, -0.127, 0.329, s * 0.102);
        for (let i = 0; i < 2; i++) {
          const leaf = group(wing, 0, 0, s * i * 0.058);
          leaf.rotation.z = 0.51 + i * 0.661;
          tab(leaf, 0.2, 1 - i * 0.167);
        }
        wings.push(wing);
      }
    } else if (kind === 'mouse') {
      for (const s of sides) {
        const ear = group(head, s * 0.361, 0.325, -0.077);
        ear.rotation.y = s * 0.375;
        nut(ear, 0.315, 0.049, 0.169, tin, 48);
        nut(group(ear, 0, 0, -0.028), 0.22, 0.038, 0, iron, 48);
      }
      tail = group(body, -0.411, 0.118);
      wire(
        tail,
        [
          [0, 0, 0],
          [-0.32, 0.045, 0],
          [-0.47, 0.365, 0],
          [-0.709, 0.217, 0],
        ],
        0.041,
      );
      oval(head, 0, -0.19, 0.176, 0.108, 0.083, 0.073, iron);
    } else if (frog) {
      oval(body, -0.241, 0.124, 0.23, 0.292, 0.205, 0.157, tin);
      oval(head, 0, -0.167, 0.013, 0.433, 0.11, 0.268, tin);
    } else {
      for (const s of sides) feelers.push(antenna(head, s * 0.147, 0.133, -s * 0.456, 0.666));
      tail = group(body, -0.412, 0.15);
      wire(
        tail,
        [
          [0, 0, 0],
          [-0.184, 0.069, 0],
          [-0.28, 0.173, 0],
        ],
        0.047,
      );
    }
  } else if (little) {
    const crab = kind === 'crab';
    disc(body, 0, 0.089, crab ? 0.485 : 0.239, 0.196);
    head = face(body, 0, 0.355, crab ? 0.744 : 0.86);
    if (crab) for (const s of sides) arms.push(jointedArm(body, s, 0.131, 0.339, true));
  } else {
    const thin = kind === 'jester' || kind === 'hook';
    if (bulky) {
      const belly = group(body, 0, 0.348);
      belly.rotation.x = -PI / 2;
      nut(belly, 0.622, 0.564, 0, tin);
      oval(body, 0, 0.391, 0, 0.533, 0.443, 0.512, zinc);
      disc(body, 0, 0.735, 0.374, 0.106, iron, true);
      screw(group(body, 0.108, 0.765), 0.131, 0.186, 3);
    } else if (thin) {
      screw(body, 0.144, 1.08, 14);
      disc(body, 0, 0.676, 0.253, 0.138, tin);
      disc(body, 0, 0.052, 0.203, 0.163);
    } else {
      const belly = group(body, 0, 0.361);
      belly.rotation.y = 0.455;
      nut(belly, 0.484, 0.349, 0.221);
      screw(group(body, 0, 0.758), 0.119, 0.32, 5);
    }
    head = face(body, bulky ? 0.16 : 0.081, bulky ? 1.042 : 1.167, kind === 'jester' ? 0.817 : 0.916);
    if (['jester', 'heavy', 'spaniel', 'scout', 'gentleman'].includes(kind)) {
      screw(group(head, 0, 0.045, -0.035), 0.089, 0.237, 4);
    }
    if (kind === 'jester') {
      disc(head, 0, 0.278, 0.405, 0.081, tin, true);
      for (const s of sides) {
        const horn = group(head, 0, 0.259);
        wire(
          horn,
          [
            [0, 0, 0],
            [s * 0.14, 0.344, 0],
            [s * 0.475, 0.446, 0],
            [s * 0.744, 0.127, 0],
          ],
          0.116,
          tin,
        );
        oval(horn, s * 0.744, 0.046, 0, 0.129, 0.129, 0.129, zinc);
        stud(horn, s * 0.744, 0.046, 0.109);
        springs.push(horn);
      }
    } else if (kind === 'hook') {
      wire(
        head,
        [
          [-0.114, 0.112, 0],
          [-0.267, 0.484, 0],
          [-0.101, 0.781, 0],
          [0.146, 0.799, 0],
          [0.215, 0.682, 0],
        ],
        0.071,
        tin,
      );
      stud(head, 0.215, 0.68, 0.038);
    } else if (kind === 'rocker') {
      for (let i = 0; i < 7; i++) {
        const blade = group(head, -0.235 + i * 0.057, 0.16, -0.079);
        blade.rotation.z = 1.293 - i * 0.248;
        tab(blade, 0.066, 0.542, false);
      }
    } else if (kind === 'cat') {
      for (const s of sides) {
        const ear = mesh(head, new T.ConeGeometry(0.192, 0.407, 4), tin);
        ear.position.set(s * 0.343, 0.293, -0.095);
        ear.rotation.z = -s * 0.324;
        for (let i = -1; i <= 1; i++)
          wire(
            head,
            [
              [s * 0.244, -0.137, 0.045],
              [s * 0.511, -0.134 + i * 0.058, 0.045],
              [s * 0.806, -0.134 + i * 0.17, 0.045],
            ],
            0.016,
          );
      }
      tail = group(body, -0.365, 0.174);
      wire(
        tail,
        [
          [0, 0, 0],
          [-0.285, 0.138, 0],
          [-0.253, 0.667, 0],
          [-0.45, 0.738, 0],
          [-0.544, 0.551, 0],
        ],
        0.049,
      );
      for (const y of [0.271, 0.456, 0.609]) stud(tail, -0.249, y, 0.018, 0.048);
    } else if (kind === 'heavy' || kind === 'spaniel') {
      feelers.push(antenna(head, 0, 0.151, -0.11, 0.274));
      for (const s of sides) {
        const ear = group(head, s * 0.231, 0.164, -0.109);
        wire(
          ear,
          [
            [0, 0, 0],
            [s * 0.201, 0.153, 0],
            [s * 0.433, 0.095, 0],
            [s * 0.61, -0.19, 0],
          ],
          0.128,
          tin,
        ).scale.z = 0.35;
        springs.push(ear);
      }
    } else if (kind === 'scout' || kind === 'gentleman') {
      const hat = group(head, 0, 0.276);
      hat.rotation.z = kind === 'scout' ? -0.192 : 0.235;
      disc(hat, 0, 0, 0.542, 0.061, tin, true);
      if (kind === 'scout') tab(hat, 0.188, 0.406);
      else {
        disc(hat, 0, 0.211, 0.356, 0.413, zinc, true);
        disc(hat, 0, 0.092, 0.369, 0.084, iron, true);
        cane = group(body, 0.696, 0.582, 0.31);
        wire(
          cane,
          [
            [0, -1.005, 0],
            [0, -0.224, 0],
            [-0.034, 0.044, 0],
            [-0.143, 0.104, 0],
            [-0.199, -0.026, 0],
          ],
          0.039,
          tin,
        );
        nut(group(cane, 0, -1.02), 0.064, 0.087, 0, iron);
      }
    }
    for (const s of sides) {
      if (kind === 'spaniel') break;
      if (cane && s === -1) {
        wire(
          body,
          [
            [0.246, 0.44, 0.118],
            [0.454, 0.43, 0.294],
            [0.56, 0.592, 0.31],
          ],
          0.064,
        );
        stud(body, 0.56, 0.592, 0.373, 0.103);
      } else
        arms.push(
          jointedArm(body, s, bulky ? 0.504 : 0.63, thin ? 0.028 : bulky ? 0.405 : 0.315, kind === 'rocker'),
        );
    }
  }

  const stations =
    kind === 'snail'
      ? []
      : segments.length
        ? segments.map((g) => g.position.x)
        : quad
          ? [-0.315, 0.318]
          : [0];
  const footRadius = quad || little ? 0.119 : long ? 0.153 : 0.176;
  const legs = stations.flatMap((x, index) =>
    sides.map((s) => {
      const z = s * (quad ? 0.231 : 0.179);
      const { foot, pose } = boltLeg(root, kind, z, footRadius, 0.112);
      if (kind === 'frog')
        for (let j = -1; j <= 1; j++) oval(foot, 0.135, j * 0.083, 0, 0.108, 0.042, 0.034, iron);
      const pin = group(segments[index] ?? body, segments.length ? 0 : x, 0.039, z);
      stud(pin, 0, 0, 0.053, 0.077);
      const patch = shadow(root, 0.671, 0.56, 0.84);
      patch.position.z = z;
      return {
        pose,
        pin,
        patch,
        x,
        shift: (s < 0 ? 0.5 : 0) + index * (segments.length ? 0.25 : 0.5),
      };
    }),
  );
  const axis = new T.Vector3();
  return (distance: number, time: number, stop: number, cameraX: number, lean: number) => {
    const phase = distance / stride + (offset < 0.5 ? 0 : 0.5),
      a = phase * tau,
      walk = 1 - stop;
    const hop = kind === 'frog' ? Math.max(0, sin(a)) ** 2 * 0.318 * walk : 0;
    body.position.y = hip + hop + (1 - cos(a * 2)) * (kind === 'snail' ? 0 : bulky ? 0.019 : 0.031) * walk;
    body.rotation.z = kind === 'snail' ? 0 : 0.043 * sin(a) * walk + lean;
    if (kind === 'snail') body.scale.x = 1 + 0.048 * sin(a) * walk;
    head.rotation.order = 'YXZ';
    head.rotation.y = T.MathUtils.lerp(
      (bird ? 1.07 : 0.589) + (0.102 * sin(a) + glance(time, offset)) * walk,
      Math.atan2(cameraX - root.position.x, 10),
      stop,
    );
    head.rotation.z = (kind === 'snail' ? lean : 0) + 0.074 * sin(a + 0.45) * walk + 0.152 * stop;
    head.rotation.x = -0.062 + 0.047 * sin(2 * a) * walk;
    head.rotation.x += 0.22 * glance(time - 0.1, offset) * walk;
    feelers.forEach(({ pole, angle }, i) => {
      const t = time - i * 0.123;
      pole.rotation.z = angle + walk * (0.085 * sin(a * 2 - i) + 0.29 * glance(t - 0.16, offset));
      pole.rotation.x = walk * (0.17 * sin(t * 4.3) + 0.28 * glance(t, offset));
    });
    if (tail) tail.rotation.z = 0.172 * sin(time * 6);
    if (cane) cane.rotation.z = 0.269 * cos(a) * walk;
    segments.forEach((g, i) => (g.position.y = 0.117 + 0.098 * sin(a - (i * PI) / 2) * walk));
    wings.forEach(
      (g, i) =>
        (g.rotation.x =
          sides[i] * (kind === 'butterfly' ? 0.61 + 0.572 * sin(time * 13) : 0.126 + 0.161 * sin(a))),
    );
    springs.forEach(
      (g, i) => (g.rotation.z = (kind === 'snail' ? -sides[i] * 0.24 : 0) + 0.122 * sin(2 * a + i) * walk),
    );
    arms.forEach((g, i) => {
      const sign = sides[i];
      g.rotation.y = sign * 0.22 * glance(time - 0.18, offset) * walk;
      g.rotation.z =
        kind === 'rocker' || kind === 'crab'
          ? -sign * (0.762 + 0.238 * sin(time * 5))
          : -1.02 + sign * 0.736 * cos(a) * walk;
    });
    for (const { pose, pin, patch, x, shift } of legs) {
      const t = (phase + shift) % 1,
        u = Math.max(0, t * 2 - 1);
      const reach = (((0.25 - t + u * u * (3 - 2 * u)) * stride) / size) * walk;
      const lift = sin(PI * u) ** 2 * (long ? 0.241 : quad || little ? 0.101 : 0.173) * walk + hop;
      axis.copy(pin.position);
      if (pin.parent !== body) axis.add(pin.parent!.position);
      axis.applyQuaternion(body.quaternion).add(body.position);
      pose(x + reach, lift, axis);
      patch.position.x = x + reach;
      patch.material.uniforms.strength.value = 0.84 * Math.exp(-lift * 14);
    }
    return phase;
  };
}

export function procession(scene: T.Scene, first: number) {
  let smallStart = first;
  let x = first,
    previous = 0.811;
  const walkers = lineup.map(([kind, size, width], i) => {
    x -= previous + width + 0.123;
    previous = width;
    const root = group(scene, x);
    if (kind === 'caterpillar') smallStart = x;
    root.name = kind;
    root.scale.setScalar(size);
    const move = build(root, kind, size, (i * 0.618) % 1);
    return { root, move, width };
  });
  return { rear: x, smallStart, walkers };
}
