// 21 Bolt: a small plane from a construction set, strips and bolts.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { THICK, bolt, box, felt, mat, nut, plate, rod, spring, strip, threaded, washer, wheel } from './parts';

// ?clean: no page furniture, the scene alone (screengrabs, clips)
const query = new URLSearchParams(location.search);
if (query.has('clean')) document.body.classList.add('clean');
const BUILT = query.has('built'); // ?built: the finished plane, no assembly
const AUTO = query.has('auto'); // ?auto: the bolts go in by themselves

const BACKDROP = 0xdedbd3;

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setClearColor(BACKDROP);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.environmentIntensity = 0.85;
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
const VIEW = new THREE.Vector3(10.2, 8.4, -13.4); // the reference's angle, a step back: nose near and to the left
const TARGET = new THREE.Vector3(0.7, -2.1, -2.6);
camera.position.copy(VIEW).add(TARGET);
const controls = new OrbitControls(camera, canvas);
let touched = false; // once the camera has been dragged it is left alone
canvas.addEventListener('wheel', () => (touched = true), { passive: true });
controls.target.copy(TARGET);
controls.enableDamping = true;
controls.update();

const sun = new THREE.DirectionalLight(0xffffff, 2.0);
sun.position.set(5, 10, -2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = sun.shadow.camera.bottom = -10;
sun.shadow.camera.right = sun.shadow.camera.top = 10;
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.02;
scene.add(sun);

// ── the plane: nose +x, up +y, span z ────────────────────────────────────────
// The fuselage is the base. Every other piece starts loose on the floor, and so does every bolt.
const SHEET = 0.07;
const LEG_Y = -0.85;
const AXLE_Y = LEG_Y - 0.95;
const FLOOR = AXLE_Y - 0.75;

const plane = new THREE.Group();
scene.add(plane);

/** Something that lies on the floor, then flies to its place on a parent. Home is in the parent's frame. */
type Loose = {
  obj: THREE.Object3D;
  parent: THREE.Object3D;
  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;
  groundPos: THREE.Vector3;
  groundQuat: THREE.Quaternion;
};
/** A hole on the plane that takes no bolt: hit it and the bolt jams there until it is drilled out. In the plane's frame. */
type Decoy = { pos: THREE.Vector3; quat: THREE.Quaternion; from: number; to: number; bolt: Bolt | null };
type Bolt = Loose & { state: 'loose' | 'in' | 'set' | 'miss' | 'wrong' | 'out'; t: number; decoy: Decoy | null; twin?: Bolt };
type Step = { piece: Loose; bolts: Bolt[]; lift: number };

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const turn = (axis: THREE.Vector3, a: number) => new THREE.Quaternion().setFromAxisAngle(axis, a);

/** A piece built around a pivot: `at` takes plane coordinates, the pivot is where the piece is held. */
function piece(
  pivot: [number, number, number],
  ground: [number, number, number],
  groundQuat: THREE.Quaternion,
  build: (at: <T extends THREE.Object3D>(o: T, x: number, y: number, z: number) => T) => void,
): Loose {
  const obj = new THREE.Group();
  build((o, x, y, z) => {
    o.position.set(x - pivot[0], y - pivot[1], z - pivot[2]);
    obj.add(o);
    return o;
  });
  const l: Loose = {
    obj,
    parent: plane,
    homePos: new THREE.Vector3(...pivot),
    homeQuat: new THREE.Quaternion(),
    groundPos: new THREE.Vector3(ground[0], FLOOR + ground[1], ground[2]),
    groundQuat,
  };
  scene.add(obj);
  obj.position.copy(l.groundPos);
  obj.quaternion.copy(l.groundQuat);
  return l;
}

const bolts: Bolt[] = [];

/** A bolt waiting in the row on the floor, standing on its head. */
function looseBolt(obj: THREE.Object3D, pos: [number, number, number], quat: THREE.Quaternion, parent: THREE.Object3D = plane): Bolt {
  const i = bolts.length;
  const b: Bolt = {
    obj,
    parent,
    homePos: new THREE.Vector3(...pos),
    homeQuat: quat,
    groundPos: new THREE.Vector3(3.6 - i * 0.95, FLOOR + 0.32, -5.4 + Math.sin(i * 2.3) * 0.25),
    groundQuat: turn(X, Math.PI).multiply(turn(Y, i * 1.7)),
    state: 'loose',
    t: 0,
    decoy: null,
  };
  scene.add(obj);
  obj.position.copy(b.groundPos);
  obj.quaternion.copy(b.groundQuat);
  bolts.push(b);
  return b;
}

// fuselage: one folded channel. The top is a strip with holes at x = −3 … 1, the sides taper up to the tail
plane.add(strip(5, mat.blue).translateX(-1));
for (const side of [-1, 1]) {
  const wall = plate(
    [[1.5, 0], [-3.5, 0], [-3.5, -0.42], [-3.3, -0.56], [-1.3, -1], [1.5, -1]],
    [[1, -0.5, 0.2], [0, -0.5, 0.2], [-1, -0.5, 0.2], [-2, -0.42, 0.17], [-3, -0.28, 0.14]],
    mat.blue,
  );
  wall.position.z = side * 0.5;
  const fold = rod(5, THICK / 2, mat.blue);
  fold.rotation.z = Math.PI / 2;
  fold.position.set(-1, 0, side * 0.5);
  plane.add(wall, fold);
}

// nose: a folded steel cage around the motor, with the landing gear under it
const nose = piece([1.35, -0.5, 0], [5.0, 1.62, 1.4], turn(Y, 0.5), (at) => {
  at(box(1.2, 0.9, 1.0, mat.blue), 1.35, -0.52, 0); // the motor
  at(box(1.3, SHEET, 1.3, mat.steel), 1.35, THICK / 2 + SHEET / 2, 0);
  at(box(SHEET, 1.16, 1.3, mat.steel), 2.0, -0.47, 0);
  const axle = threaded(3.2, 0.12);
  axle.rotation.x = Math.PI / 2;
  at(axle, 1.35, AXLE_Y, 0);
  for (const side of [-1, 1]) {
    at(
      plate(
        [[0.7, 0.1], [2.0, 0.1], [2.0, -1.05], [1.75, -1.05], [1.75, -0.8], [0.95, -0.8], [0.95, -1.05], [0.7, -1.05]],
        [[1, -0.5, 0.2]],
        mat.steel,
      ),
      0, 0, side * 0.62,
    );
    at(
      plate([[-0.4, 0], [0.4, 0], [0.4, -1.0], [0.22, -1.22], [-0.22, -1.22], [-0.4, -1.0]], [[0, -0.95, 0.14]], mat.steel),
      1.35, LEG_Y, side * 0.71,
    );
    const n = nut(0.24, 0.16);
    n.rotation.x = Math.PI / 2;
    at(n, 1.35, AXLE_Y, side * 0.84);
    const sp = spring(0.22, 0.19, 3);
    sp.rotation.x = Math.PI / 2;
    at(sp, 1.35, AXLE_Y, side * 1.03);
  }
});

const wing = piece([0, THICK, 0], [0.4, THICK / 2, -3.2], turn(Y, 0.35), (at) => {
  const s = strip(5, mat.sky);
  s.rotation.y = Math.PI / 2;
  at(s, 0, THICK, 0);
});

// the tail plane and its spacer: on the floor it lies on its back, the spacer up
const tail = piece([-3, 0.6 + THICK, 0], [-3.4, THICK / 2, -2.7], turn(Y, -0.4).multiply(turn(X, Math.PI)), (at) => {
  at(rod(0.6, 0.2, mat.rubber), -3, 0.3 + THICK / 2, 0);
  const s = strip(3, mat.sky);
  s.rotation.y = Math.PI / 2;
  at(s, -3, 0.6 + THICK, 0);
});

// propeller: a strip turning on a bolt along x
const spinner = new THREE.Group();
const prop = piece([2.25, -0.5, 0], [4.6, THICK / 2, -2.4], turn(Y, 0.8).multiply(turn(Z, -Math.PI / 2)), (at) => {
  const spacer = rod(0.18, 0.2, mat.brown);
  spacer.rotation.z = Math.PI / 2;
  at(spacer, 2.125, -0.5, 0);
  const blade = strip(3, mat.brown);
  blade.rotation.z = Math.PI / 2;
  spinner.add(blade);
  spinner.rotation.x = Math.PI / 2 + 0.15;
  at(spinner, 2.25, -0.5, 0);
});

const wheels = [-1, 1].map((side) =>
  piece([1.35, AXLE_Y, side * 1.5], [2.3 - side * 0.8, 0.35, -3.9 + side * 0.25], turn(X, Math.PI / 2), (at) => {
    at(wheel(0.75), 1.35, AXLE_Y, side * 1.5);
  }),
);

// the steps: a piece is thrown onto the plane, then its bolts are yours: hit the hole that holds it. `lift` is how high the plane stands after it
const out = (side: number) => turn(X, (side * Math.PI) / 2); // a bolt with its head out to the side
const wingBolt = bolt(0.8);
const wsh = washer(0.4);
wsh.position.y = -0.02;
wingBolt.add(wsh);
const GEAR = FLOOR + 2.1; // on the legs
const steps: Step[] = [
  {
    piece: nose,
    lift: GEAR,
    bolts: [
      looseBolt(bolt(0.6, 0.34), [1, THICK / 2 + SHEET, 0], new THREE.Quaternion()),
      looseBolt(bolt(0.3, 0.24), [1, -0.5, -(0.62 + THICK / 2)], out(-1)),
      looseBolt(bolt(0.3, 0.24), [1, -0.5, 0.62 + THICK / 2], out(1)),
    ],
  },
  { piece: wing, lift: GEAR, bolts: [looseBolt(wingBolt, [0, THICK * 1.5 + 0.04, 0], new THREE.Quaternion())] },
  { piece: tail, lift: GEAR, bolts: [looseBolt(bolt(1.2, 0.26), [-3, 0.6 + THICK * 1.5, 0], new THREE.Quaternion())] },
  { piece: prop, lift: GEAR, bolts: [looseBolt(bolt(0.5, 0.3), [THICK / 2, 0, 0], turn(Z, -Math.PI / 2), spinner)] },
  ...wheels.map((w, i) => {
    const side = i ? 1 : -1;
    return { piece: w, lift: 0, bolts: [looseBolt(bolt(0.2, 0.195), [1.35, AXLE_Y, side * 1.75], out(side))] };
  }),
];

// the holes that hold nothing. `from`…`to` are the steps a hole is open and wrong in
const decoys: Decoy[] = [];
const decoy = (x: number, y: number, z: number, quat: THREE.Quaternion, from = 0, to = 99) =>
  decoys.push({ pos: new THREE.Vector3(x, y, z), quat, from, to, bolt: null });
const UP = new THREE.Quaternion();
decoy(0, THICK / 2, 0, UP, 0, 0); // the wing's hole, before the wing
decoy(-1, THICK / 2, 0, UP);
decoy(-2, THICK / 2, 0, UP);
decoy(-3, THICK / 2, 0, UP, 0, 1); // the tail's hole, before the tail
for (const side of [-1, 1]) {
  for (const x of [0, -1, -2, -3]) decoy(x, x < -1 ? (x < -2 ? -0.28 : -0.42) : -0.5, side * (0.5 + THICK / 2), out(side));
  for (const k of [1, 2]) decoy(0, THICK * 1.5, side * k, UP, 1);
  decoy(-3, 0.6 + THICK * 1.5, side, UP, 2);
  const a = Math.PI / 2 + 0.15; // the blade's two free holes, where the propeller stands still
  decoy(2.25 + THICK / 2, -0.5 + side * Math.cos(a), side * Math.sin(a), turn(Z, -Math.PI / 2), 3);
}

const [, sideA, sideB] = steps[0].bolts;
sideA.twin = sideB;
sideB.twin = sideA;

// the felt the pieces lie on, and the shadow on it
const mat0 = new THREE.Mesh(new THREE.CircleGeometry(15, 64), felt());
mat0.rotation.x = -Math.PI / 2;
mat0.position.y = FLOOR;
mat0.receiveShadow = true;
mat0.renderOrder = -1;
scene.add(mat0);

// ── assembly ─────────────────────────────────────────────────────────────────
const START_LIFT = FLOOR + 1.03; // the fuselage alone, on its belly
let lift = START_LIFT;
let liftTo = START_LIFT;
let stepIndex = -1;
let joinT = 1; // the flight of the current piece, 0 → 1
let pause = 0.7; // seconds before the next piece leaves the floor
let done = false;

// Nothing slides: a piece is thrown, a bolt is driven, and the plane takes the hit on a stiff spring.
const kick = new THREE.Vector3();
const kickV = new THREE.Vector3();
let rattle = 0; // the shake when the last bolt is in
function recoil(dt: number) {
  const n = 4;
  for (let i = 0; i < n; i++) {
    kickV.addScaledVector(kick, (-1500 * dt) / n).multiplyScalar(Math.exp((-22 * dt) / n));
    kick.addScaledVector(kickV, dt / n);
  }
  rattle *= Math.exp(-dt * 4.5);
}

const wp = new THREE.Vector3();
const wq = new THREE.Quaternion();
const ws = new THREE.Vector3();
const hp = new THREE.Vector3();
const hq = new THREE.Quaternion();
const axis = new THREE.Vector3();

/** Where a loose thing belongs right now, in the world: hp, hq. */
function homeInWorld(l: Loose) {
  l.parent.updateWorldMatrix(true, false);
  l.parent.matrixWorld.decompose(wp, wq, ws);
  hp.copy(l.homePos).applyQuaternion(wq).add(wp);
  hq.copy(wq).multiply(l.homeQuat);
}

/** Where a bolt is headed: its own hole, or the wrong one, where it stops short and crooked. */
function targetInWorld(b: Bolt) {
  if (!b.decoy) return homeInWorld(b);
  plane.updateWorldMatrix(true, false);
  plane.matrixWorld.decompose(wp, wq, ws);
  hq.copy(wq).multiply(b.decoy.quat);
  axis.set(0, 1, 0).applyQuaternion(hq);
  hp.copy(b.decoy.pos).applyQuaternion(wq).add(wp).addScaledVector(axis, 0.3);
  hq.multiply(turn(X, 0.2)).multiply(turn(Z, -0.12));
}

function seat(l: Loose) {
  l.parent.add(l.obj);
  l.obj.position.copy(l.homePos);
  l.obj.quaternion.copy(l.homeQuat);
}

function nextStep() {
  stepIndex++;
  if (stepIndex >= steps.length) {
    done = true;
    spin = 14;
    rattle = 1;
    return;
  }
  joinT = 0;
  lift = liftTo = steps[stepIndex].lift;
}

const THROW = 0.24; // a piece, floor to plane
const FLY = 0.09; // a bolt, floor to over the hole
const DRIVE = 0.13; // and down the thread
const HOVER = 0.8;
let autoT = 0;

function assemble(dt: number) {
  recoil(dt);
  if (done) return;
  if (stepIndex < 0 || (joinT >= 1 && steps[stepIndex].bolts.every((b) => b.state === 'set'))) {
    pause -= dt;
    if (pause <= 0) {
      pause = 0.22;
      nextStep();
    }
    return;
  }
  const step = steps[stepIndex];
  if (joinT < 1) {
    joinT = Math.min(1, joinT + dt / THROW);
    const k = joinT * joinT; // it speeds up into the plane
    homeInWorld(step.piece);
    const o = step.piece.obj;
    o.position.lerpVectors(step.piece.groundPos, hp, k);
    o.position.y += Math.sin(joinT * Math.PI) * 0.9;
    o.quaternion.slerpQuaternions(step.piece.groundQuat, hq, Math.min(1, joinT * 1.5));
    if (joinT >= 1) {
      seat(step.piece);
      kickV.y -= 1.5;
    }
    return;
  }
  if (AUTO && (autoT -= dt) <= 0) {
    const b = step.bolts.find((b) => b.state === 'loose');
    if (b) drive(b, null);
    autoT = 0.3;
  }
  for (const b of step.bolts) {
    if (b.state === 'loose' || b.state === 'set' || b.state === 'wrong') continue;
    b.t += dt;
    targetInWorld(b);
    axis.set(0, 1, 0).applyQuaternion(b.decoy ? wq.clone().multiply(b.decoy.quat) : hq);
    if (b.state === 'out') {
      // drilled out: back up the thread, then thrown back on the felt
      if (b.t < DRIVE) {
        const k = b.t / DRIVE;
        b.obj.position.copy(hp).addScaledVector(axis, HOVER * k);
        b.obj.quaternion.copy(hq).multiply(turn(Y, k * Math.PI * 6));
      } else {
        const k = Math.min(1, (b.t - DRIVE) / FLY);
        b.obj.position.copy(hp).addScaledVector(axis, HOVER).lerp(b.groundPos, k);
        b.obj.quaternion.slerpQuaternions(hq, b.groundQuat, k);
        if (k >= 1) {
          b.decoy!.bolt = null;
          b.decoy = null;
          b.state = 'loose';
        }
      }
      continue;
    }
    if (b.t < FLY) {
      const k = b.t / FLY;
      b.obj.position.lerpVectors(b.groundPos, hp.addScaledVector(axis, HOVER), k);
      b.obj.quaternion.slerpQuaternions(b.groundQuat, hq, k);
    } else {
      const k = Math.min(1, (b.t - FLY) / DRIVE);
      b.obj.position.copy(hp).addScaledVector(axis, HOVER * (1 - k * k));
      b.obj.quaternion.copy(hq).multiply(turn(Y, -(1 - k) * Math.PI * 6));
      if (k >= 1) {
        // the hit: the whole plane takes it
        kickV.addScaledVector(axis, b.state === 'in' ? -2.1 : -1.1);
        if (b.state === 'in') {
          b.state = 'set';
          seat(b);
        } else {
          b.state = 'wrong';
          plane.attach(b.obj);
        }
      }
    }
  }
}

/** Send a bolt: to its own hole, or to a wrong one. */
function drive(b: Bolt, wrong: Decoy | null) {
  b.decoy = wrong;
  if (wrong) wrong.bolt = b;
  b.state = wrong ? 'miss' : 'in';
  b.t = 0;
  scene.attach(b.obj);
  // one bolt through both sides: its other end goes with it
  if (!wrong && b.twin?.state === 'loose') drive(b.twin, null);
}

/** Everything a tap can land on right now, in the world: the holes still open, right and wrong, and the jammed bolts. */
type Spot = { at: THREE.Vector3; bolt?: Bolt; decoy?: Decoy; right: boolean };
function spots(): Spot[] {
  if (done || stepIndex < 0 || joinT < 1) return [];
  const list: Spot[] = [];
  const step = steps[stepIndex];
  for (const b of step.bolts) {
    if (b.state === 'wrong') list.push({ at: b.obj.getWorldPosition(new THREE.Vector3()), bolt: b, right: false });
    if (b.state !== 'loose') continue;
    // a right hole on the far side still counts: you hit where it is
    homeInWorld(b);
    list.push({ at: hp.clone(), bolt: b, right: true });
  }
  plane.updateWorldMatrix(true, false);
  for (const d of decoys) {
    if (d.bolt || stepIndex < d.from || stepIndex > d.to) continue;
    const at = plane.localToWorld(d.pos.clone());
    if (axis.set(0, 1, 0).applyQuaternion(d.quat).dot(wp.copy(camera.position).sub(at)) > 0) list.push({ at, decoy: d, right: false });
  }
  return list;
}
const onScreen = (v: THREE.Vector3): [number, number] => {
  const p = v.clone().project(camera);
  return [((p.x + 1) / 2) * window.innerWidth, ((1 - p.y) / 2) * window.innerHeight];
};

if (BUILT) {
  for (const s of steps) {
    seat(s.piece);
    for (const b of s.bolts) {
      b.state = 'set';
      seat(b);
    }
  }
  stepIndex = steps.length;
  done = true;
  lift = liftTo = 0;
}

let fitted = 1;
function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  // a narrow window steps back so the whole table stays in it
  const back = Math.max(1, 1.5 / (w / h));
  if (back !== fitted) {
    camera.position.sub(controls.target).multiplyScalar(back / fitted).add(controls.target);
    fitted = back;
  }
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

// a tap (not a drag): on a hole it drives a bolt in, right hole or wrong; on a jammed bolt it drills it out;
// once the plane is built it kicks the propeller
const IDLE = 1.2;
let spin = 0;
let downAt = { x: 0, y: 0 };
/** The nearest spot under the pointer, if one is close enough. */
function spotAt(px: number, py: number): Spot | undefined {
  let best: Spot | undefined;
  let bestD = 34;
  for (const sp of spots()) {
    const [x, y] = onScreen(sp.at);
    const d = Math.hypot(x - px, y - py);
    if (d < bestD) {
      bestD = d;
      best = sp;
    }
  }
  return best;
}
// a hole that can be hit shows a hand, right or wrong: the cursor does not tell which
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' && !e.buttons) canvas.style.cursor = spotAt(e.clientX, e.clientY) ? 'pointer' : '';
});
canvas.addEventListener('pointerdown', (e) => (downAt = { x: e.clientX, y: e.clientY }));
canvas.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) {
    touched = true;
    return;
  }
  if (done) {
    spin = Math.min(spin + 22, 60);
    return;
  }
  const best = spotAt(e.clientX, e.clientY);
  if (!best) return;
  if (best.bolt?.state === 'wrong') {
    best.bolt.state = 'out';
    best.bolt.t = 0;
    scene.attach(best.bolt.obj);
    kickV.addScaledVector(axis.set(0, 1, 0), 0.7);
  } else if (best.right) drive(best.bolt!, null);
  else {
    const b = steps[stepIndex].bolts.find((b) => b.state === 'loose');
    if (b) drive(b, best.decoy!);
  }
});

const CLOSE_TARGET = new THREE.Vector3(-0.5, -1.1, 0);
const closeView = new THREE.Vector3();

// dev: where the right and the wrong spots are on screen, for a scripted run
if (import.meta.env.DEV) {
  const w = window as unknown as Record<string, unknown>;
  w.__right = () => spots().filter((s) => s.right && s.bolt!.state === 'loose').map((s) => onScreen(s.at));
  w.__wrong = () => spots().filter((s) => s.decoy).map((s) => onScreen(s.at));
  w.__jammed = () => spots().filter((s) => s.bolt?.state === 'wrong').map((s) => onScreen(s.at));
  w.__done = () => done;
}

let last = 0;
function frame(t: number) {
  const dt = Math.min((t - last) / 1000, 0.05);
  last = t;
  assemble(dt);
  if (done) {
    spin += (IDLE - spin) * (1 - Math.exp(-dt * 0.6));
    spinner.rotation.x += spin * dt;
  }
  // the plane: where it stands, the hit it just took, the engine's shiver, the rattle of the last bolt
  const shake = Math.max(0, spin - IDLE) / 60;
  plane.position.copy(kick);
  plane.position.x += Math.sin(t * 0.13) * 0.02 * rattle;
  plane.position.y += lift + Math.sin(t * 0.09) * 0.012 * shake + Math.sin(t * 0.17) * 0.014 * rattle;
  plane.rotation.x = Math.sin(t * 0.071) * 0.006 * shake + Math.sin(t * 0.11) * 0.008 * rattle;
  plane.rotation.z = kick.y * 0.12;
  // built: the camera comes in on the plane, unless it has been moved by hand
  if (done && !touched) {
    const k = 1 - Math.exp(-dt * 3.5);
    controls.target.lerp(CLOSE_TARGET, k);
    camera.position.lerp(closeView.copy(VIEW).multiplyScalar(0.62 * fitted).add(CLOSE_TARGET), k);
  }
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', resize);
resize();
requestAnimationFrame(frame);
