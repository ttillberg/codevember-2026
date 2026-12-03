import * as THREE from 'three/webgpu';
import {
  Fn, abs, clamp, color, cross, dot, float, frontFacing, int, length, max, mix, normalView, positionLocal, positionViewDirection,
  pow, smoothstep, transformNormalToView, uv, vec2, vertexIndex,
} from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  CLOTHS, DECK, DRUM, FANS, FLOOR, GRID, HALF, N, PARK, ROOM_X, SIZE, STEP, SWING, SWING_AT, SWING_BAR, SWING_HALF, SWING_LENGTH, SWING_ROD, TUBE_FLOW, TUBE_RADIUS, TUB_LOW, TUB_RIM, fanAt, fanLevel, fanPuff, headFrame,
  params, positions, probe, reset, roomOf, step, swingAngle, tubes,
} from './sim';

const query = new URLSearchParams(location.search);
// ?clean: no page furniture, the scene alone (screengrabs, clips)
if (query.has('clean')) document.body.classList.add('clean');

// ?ball sews a small ball into the middle of the cloth and makes a ghost of it, ?ball=0.09 with that radius
if (query.has('ball')) params.head.value = Number(query.get('ball')) || 0.065;
const ghost = params.head.value > 0;

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;

if (!('gpu' in navigator)) {
  document.body.classList.add('nogpu');
  throw new Error('WebGPU is not available');
}

// the cloth is drawn straight from the simulation's storage buffer, read in the vertex stage
const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, requiredLimits: { maxStorageBuffersInVertexStage: 1 } });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0b0d);

const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 40);
camera.position.set(2.5, 1.9, 5.2);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 3;
// the more there is, the further back to see it all
const FIT = PARK ? 3.25 : DRUM ? 2.45 : 1.85;
if (PARK) controls.target.set(1.75, 0.2, -0.2);
else if (DRUM) controls.target.set(-0.1, tubes.length ? 0.28 : 0, 0);
else controls.target.set(0, -0.12, 0);

scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x16110e, 1.1));
const key = new THREE.DirectionalLight(0xfff1e0, 3.2);
key.position.set(3, 4, 2.5);
scene.add(key);
const rim = new THREE.DirectionalLight(0x9db8ff, 1.6);
rim.position.set(-3, 1, -3.5);
scene.add(rim);

// ---- the cloth

// dark for the one face, light for the other
const DYES = [
  [0xb8321f, 0xe9502f], // red
  [0xc08a10, 0xf0b72e], // saffron
  [0x1f4fae, 0x4a7fe6], // cobalt
  [0xcfc9c0, 0xf3f0ea], // cream
  [0x157a6c, 0x34b09c], // teal
  [0xb23a72, 0xea6fa3], // pink
  [0x5a3aa6, 0x8b6be0], // violet
  [0x4f7d1c, 0x86b63a], // moss
];

function clothGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * N * 3), 3));
  const uvs = new Float32Array(N * N * 2);
  for (let i = 0; i < N * N; i++) uvs.set([(i % N) / (N - 1), Math.floor(i / N) / (N - 1)], i * 2);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  const index: number[] = [];
  for (let y = 0; y < N - 1; y++) {
    for (let x = 0; x < N - 1; x++) {
      const a = y * N + x, b = a + 1, c = a + N, d = c + 1;
      // alternate the diagonal so folds have no favourite direction
      if ((x + y) % 2) index.push(a, c, b, b, c, d);
      else index.push(a, c, d, a, d, b);
    }
  }
  geometry.setIndex(index);
  return geometry;
}
const geometry = clothGeometry();

/** Cloth c: the same grid, drawn from its own stretch of the buffer in its own dye. */
function makeCloth(c: number) {
  const [dark, light] = DYES[c % DYES.length];
  const NI = int(N);
  const vi = int(vertexIndex);
  const ix = vi.mod(NI);
  const iy = vi.div(NI);
  const at = (x: any, y: any) => positions.element(y.mul(NI).add(x).add(int(c * N * N))).xyz;
  const lo = int(0);
  const hi = int(N - 1);
  const edge = (v: any) => (clamp as any)(v, lo, hi); // the typings only know float clamps
  const du = at(edge(ix.add(1)), iy).sub(at(edge(ix.sub(1)), iy));
  const dv = at(ix, edge(iy.add(1))).sub(at(ix, edge(iy.sub(1))));

  const material = new THREE.MeshPhysicalNodeMaterial({ side: THREE.DoubleSide, roughness: 0.7, sheen: 0.35, sheenRoughness: 0.5 });
  material.sheenColor = new THREE.Color(light).lerp(new THREE.Color(0xffffff), 0.35);
  material.positionNode = at(ix, iy);
  // the triangles wind the other way round from du × dv, so that is the back face's normal
  const side = float(1).sub(float(frontFacing).mul(2));
  material.normalNode = transformNormalToView(cross(du, dv).normalize()).toVarying().normalize().mul(side);
  if (ghost) {
    // a ghost: a white sheet, and a face on the side of the ball, in metres from the middle of the cloth
    material.sheen = 0.15;
    material.sheenColor = new THREE.Color(0xffffff);
    const at2 = uv().sub(0.5).mul(SIZE);
    const r = params.head.value;
    // the face looks out sideways, 75° down from the pole. The wrap squeezes the cloth sideways there, by sin θ / θ,
    // so everything is drawn that much wider than it should end up
    const down = 1.3;
    const wide = down / Math.sin(down);
    const face = vec2(0, r * down);
    const blob = (x: number, y: number, rx: number, ry: number) =>
      float(1).sub(smoothstep(0.8, 1, length(at2.sub(face).sub(vec2(x * wide, y)).div(vec2(rx * wide, ry)))));
    const eyes = max(blob(-r * 0.38, 0, r * 0.17, r * 0.23), blob(r * 0.38, 0, r * 0.17, r * 0.23));
    const glint = max(blob(-r * 0.43, -r * 0.08, r * 0.06, r * 0.06), blob(r * 0.33, -r * 0.08, r * 0.06, r * 0.06));
    const mouth = blob(0, r * 0.3, r * 0.08, r * 0.05);
    const ink = max(eyes.mul(float(1).sub(glint)), mouth);
    // a ghost is white, with a breath of its dye to tell it from the next one
    const tint = (white: number, dye: number) => color(new THREE.Color(white).lerp(new THREE.Color(dye), CLOTHS > 1 ? 0.22 : 0));
    material.colorNode = mix(mix(tint(0xf3f0ea, light), tint(0xcfc9c0, dark), float(frontFacing)), color(0x17151c), ink); // the ball is on the front face's side: the back is the outside
  } else {
    material.colorNode = mix(color(dark), color(light), float(frontFacing));
  }

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
for (let c = 0; c < CLOTHS; c++) scene.add(makeCloth(c));

// the balls themselves, for when the cloth lets one show: drawn where its cloth says it is
if (ghost) {
  const sphere = new THREE.SphereGeometry(1, 40, 24);
  for (let c = 0; c < CLOTHS; c++) {
    const material = new THREE.MeshStandardNodeMaterial({ color: 0xe9e5de, roughness: 0.85 });
    material.positionNode = Fn(() => {
      const NI = int(N);
      const { centre } = headFrame((x, y) => positions.element(y.mul(NI).add(x).add(int(c * N * N))).xyz);
      return centre.add(positionLocal.mul(params.head.mul(0.95)));
    })();
    const ball = new THREE.Mesh(sphere, material);
    ball.frustumCulled = false;
    scene.add(ball);
  }
}

// ---- what holds it: a glass box, and a plate with nine fans in it

const metal = new THREE.MeshStandardNodeMaterial({ color: 0x1b1c20, roughness: 0.45, metalness: 0.7 });
const dark = new THREE.MeshStandardNodeMaterial({ color: 0x101013, roughness: 0.7, metalness: 0.4, side: THREE.DoubleSide });
const FAN_RADIUS = 0.27;
const WELL = 0.16; // how deep a fan sits under the plate

const box = new THREE.BoxGeometry(2 * HALF, 2 * HALF, 2 * HALF);
const glass = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
glass.colorNode = color(0xbfd4ff);
glass.opacityNode = pow(float(1).sub(abs(dot(normalView, positionViewDirection))), 3).mul(0.2).add(0.012);
const line = new THREE.LineBasicNodeMaterial({ color: 0x9db4e8, transparent: true, opacity: 0.5 });
const drum = new THREE.Group(); // what turns
if (DRUM) {
  // the drum: glass, lying along z, a hoop at each end; and turning in it three ribs and the seams of its wall
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(HALF, HALF, 2 * HALF, 96, 1, false).rotateX(Math.PI / 2), glass);
  shell.renderOrder = 2;
  scene.add(shell);
  const circle = new THREE.BufferGeometry().setFromPoints(
    Array.from({ length: 129 }, (_, i) => new THREE.Vector3(Math.cos((i / 128) * Math.PI * 2) * HALF, Math.sin((i / 128) * Math.PI * 2) * HALF, 0)),
  );
  for (const z of [-HALF, HALF]) {
    const hoop = new THREE.Line(circle, line);
    hoop.position.z = z;
    hoop.renderOrder = 2;
    scene.add(hoop);
  }
  const seams: THREE.Vector3[] = [];
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * Math.PI * 2;
    seams.push(new THREE.Vector3(Math.cos(a) * HALF, Math.sin(a) * HALF, -HALF), new THREE.Vector3(Math.cos(a) * HALF, Math.sin(a) * HALF, HALF));
  }
  const seamLines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seams), new THREE.LineBasicNodeMaterial({ color: 0x9db4e8, transparent: true, opacity: 0.22 }));
  seamLines.renderOrder = 2;
  drum.add(seamLines);
  // a rib has the section the simulation gives it: the wall, less a smooth step of cos 3φ
  const rise = (a: number) => params.lifter.value * THREE.MathUtils.smoothstep(Math.cos(3 * a), 0.75, 1);
  const section = new THREE.Shape();
  const SPAN = 0.3;
  for (let k = 0; k <= 24; k++) {
    const a = -SPAN + (2 * SPAN * k) / 24;
    const r = HALF - rise(a);
    if (k === 0) section.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else section.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  section.absarc(0, 0, HALF, SPAN, -SPAN, true);
  const LENGTH = 2 * HALF - 0.04;
  const ribShape = new THREE.ExtrudeGeometry(section, { depth: LENGTH, bevelEnabled: false }).translate(0, 0, -LENGTH / 2);
  const ribMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x3a3d47, roughness: 0.5, metalness: 0.6, side: THREE.DoubleSide });
  for (let k = 0; k < 3; k++) {
    const rib = new THREE.Mesh(ribShape, ribMaterial);
    rib.rotation.z = (k / 3) * Math.PI * 2;
    drum.add(rib);
  }
  scene.add(drum);
} else {
  for (const x of PARK ? [0, ROOM_X] : [0]) {
    const panes = new THREE.Mesh(box, glass);
    panes.position.x = x;
    panes.renderOrder = 2;
    scene.add(panes);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), line);
    edges.position.x = x;
    edges.renderOrder = 2;
    scene.add(edges);
  }
}
const tub = new THREE.Group(); // what turns in the second room
const geyserGlow = new THREE.MeshBasicNodeMaterial({ color: 0x2b2d35 });
const GEYSER = 7; // m/s at the grille when it goes off
const SURGE_EVERY = 7; // every so many seconds the tub runs away for a moment, and its fan goes off: what was riding is thrown out over the rim
const SURGE_FOR = 1.8;
const SURGE = 3.5; // rad/s on top of the slider's
if (PARK) {
  // the deck: a pane of glass across the room with a round hole in it, and the tub hanging under the hole
  const deckShape = new THREE.Shape([new THREE.Vector2(-HALF, -HALF), new THREE.Vector2(HALF, -HALF), new THREE.Vector2(HALF, HALF), new THREE.Vector2(-HALF, HALF)]);
  deckShape.holes.push(new THREE.Path().absarc(0, 0, TUB_RIM, 0, Math.PI * 2, true));
  const deckGlass = new THREE.MeshBasicNodeMaterial({ color: 0xbfd4ff, transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const deck = new THREE.Mesh(new THREE.ShapeGeometry(deckShape, 64), deckGlass);
  deck.rotation.x = -Math.PI / 2;
  deck.position.set(ROOM_X, DECK, 0);
  deck.renderOrder = 2;
  scene.add(deck);
  const round = (r: number, y: number) =>
    new THREE.BufferGeometry().setFromPoints(Array.from({ length: 97 }, (_, i) => new THREE.Vector3(Math.cos((i / 96) * Math.PI * 2) * r, y, Math.sin((i / 96) * Math.PI * 2) * r)));
  const rimLine = new THREE.Line(round(TUB_RIM, DECK), line);
  rimLine.position.x = ROOM_X;
  rimLine.renderOrder = 2;
  scene.add(rimLine);

  // the tub: a glass cone on its small end, with seams up its wall and spokes on its floor to see it turn by
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(TUB_RIM, TUB_LOW, DECK - FLOOR, 72, 1, true), glass);
  shell.position.y = (DECK + FLOOR) / 2;
  shell.renderOrder = 2;
  tub.add(shell);
  const marks: THREE.Vector3[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    marks.push(new THREE.Vector3(Math.cos(a) * TUB_LOW, FLOOR, Math.sin(a) * TUB_LOW), new THREE.Vector3(Math.cos(a) * TUB_RIM, DECK, Math.sin(a) * TUB_RIM));
    marks.push(new THREE.Vector3(0, FLOOR + 0.004, 0), new THREE.Vector3(Math.cos(a) * TUB_LOW, FLOOR + 0.004, Math.sin(a) * TUB_LOW));
  }
  const markLines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(marks), new THREE.LineBasicNodeMaterial({ color: 0x9db4e8, transparent: true, opacity: 0.35 }));
  markLines.renderOrder = 2;
  tub.add(markLines);
  const floorLine = new THREE.Line(round(TUB_LOW, FLOOR + 0.004), line);
  floorLine.renderOrder = 2;
  tub.add(floorLine);
  const turntable = new THREE.Mesh(new THREE.CircleGeometry(TUB_LOW, 48), new THREE.MeshStandardNodeMaterial({ color: 0x15161b, roughness: 0.6, metalness: 0.5, side: THREE.DoubleSide }));
  turntable.rotation.x = -Math.PI / 2;
  turntable.position.y = FLOOR - 0.002;
  tub.add(turntable);
  tub.position.x = ROOM_X;
  scene.add(tub);
  // the fan in the tub's floor does not turn with it: its rim lights when it goes off
  const geyserRim = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.011, 8, 64), geyserGlow);
  geyserRim.rotation.x = Math.PI / 2;
  geyserRim.position.set(ROOM_X, FLOOR + 0.008, 0);
  scene.add(geyserRim);
}

// the swing: an axle under the lid, two rods, a bar
const swing = new THREE.Group();
if (SWING) {
  // unlit and pale, like the rooms' edges: it has to read against the dark, thin as it is
  const steel = new THREE.MeshBasicNodeMaterial({ color: 0xb9c8ee });
  const bar = new THREE.Mesh(new THREE.CapsuleGeometry(SWING_BAR - 0.004, 2 * SWING_HALF, 6, 20).rotateX(Math.PI / 2), new THREE.MeshBasicNodeMaterial({ color: 0xe9c9a4 }));
  bar.position.y = -SWING_LENGTH;
  swing.add(bar);
  for (const z of [-SWING_HALF, SWING_HALF]) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(SWING_ROD - 0.004, SWING_ROD - 0.004, SWING_LENGTH, 10), steel);
    rod.position.set(0, -SWING_LENGTH / 2, z);
    swing.add(rod);
  }
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 2 * SWING_HALF + 0.12, 12).rotateX(Math.PI / 2), metal);
  axle.position.copy(SWING_AT).y -= 0.016;
  scene.add(axle);
  swing.position.copy(axle.position);
  scene.add(swing);
}

// the tubes: glass like the rooms, from mouth to mouth, with a collar at each and hoops along them to read their turns by
const collar = new THREE.MeshBasicNodeMaterial({ color: 0x2b2d35 });
{
  const hoop = new THREE.TorusGeometry(TUBE_RADIUS + 0.008, 0.0025, 6, 64);
  const hoopMaterial = new THREE.MeshBasicNodeMaterial({ color: 0x9db4e8, transparent: true, opacity: 0.4 });
  const collarShape = new THREE.TorusGeometry(TUBE_RADIUS + 0.012, 0.014, 10, 64);
  const ahead = new THREE.Vector3(0, 0, 1);
  for (const tube of tubes) {
    // a path runs on a little inside the rooms at both ends: draw only what is outside them
    let from = 0;
    let to = 1;
    for (let i = 0; i <= 800; i++) {
      const at = tube.path.getPointAt(i / 800);
      const out = roomOf(at.x, at.y, at.z, 0) < 0;
      if (out && from === 0) from = (i - 1) / 800;
      if (out) to = (i + 1) / 800;
    }
    class Outside extends THREE.Curve<THREE.Vector3> {
      constructor() { super(); }
      getPoint(t: number, target = new THREE.Vector3()) { return target.copy(tube.path.getPointAt(from + (to - from) * t)); }
    }
    const length = tube.path.getLength() * (to - from);
    const pipe = new THREE.Mesh(new THREE.TubeGeometry(new Outside(), Math.ceil(length * 40), TUBE_RADIUS + 0.008, 32, false), glass);
    pipe.renderOrder = 2;
    scene.add(pipe);
    const hoops = Math.round(length / 0.28);
    for (let i = 1; i < hoops; i++) {
      const u = from + ((to - from) * i) / hoops;
      const ring = new THREE.Mesh(hoop, hoopMaterial);
      ring.position.copy(tube.path.getPointAt(u));
      ring.quaternion.setFromUnitVectors(ahead, tube.path.getTangentAt(u));
      ring.renderOrder = 2;
      scene.add(ring);
    }
    for (const [at, facing] of [[tube.from, tube.fromDir], [tube.to, tube.toDir]] as const) {
      const ring = new THREE.Mesh(collarShape, collar);
      ring.position.copy(at);
      ring.quaternion.setFromUnitVectors(ahead, facing);
      scene.add(ring);
    }
  }
}

// the plate and its fans: under the box, or stood on its edge to the left of the drum
const base = new THREE.Group();
if (DRUM) base.rotation.z = -Math.PI / 2;
scene.add(base);

// the plate: a square with a hole over every fan
const outer = HALF + 0.03;
const plateShape = new THREE.Shape([
  new THREE.Vector2(-outer, -outer), new THREE.Vector2(outer, -outer), new THREE.Vector2(outer, outer), new THREE.Vector2(-outer, outer),
]);
for (let i = 0; i < FANS; i++) {
  const [cx, cz] = fanAt(i);
  plateShape.holes.push(new THREE.Path().absarc(cx, -cz, FAN_RADIUS, 0, Math.PI * 2, true));
}
const plate = new THREE.Mesh(new THREE.ShapeGeometry(plateShape, 40), dark);
plate.rotation.x = -Math.PI / 2;
plate.position.y = FLOOR - 0.004;
base.add(plate);
const skirt = new THREE.Mesh(new THREE.CylinderGeometry(outer * Math.SQRT2, outer * Math.SQRT2, WELL, 4, 1, true), dark);
skirt.rotation.y = Math.PI / 4;
skirt.position.y = FLOOR - 0.004 - WELL / 2;
base.add(skirt);
const under = new THREE.Mesh(new THREE.PlaneGeometry(2 * outer, 2 * outer), dark);
under.rotation.x = -Math.PI / 2;
under.position.y = FLOOR - 0.004 - WELL;
base.add(under);

const housingShape = new THREE.CylinderGeometry(FAN_RADIUS, FAN_RADIUS, WELL, 40, 1, true);
const rimShape = new THREE.TorusGeometry(FAN_RADIUS, 0.011, 8, 64);
const ringShape = new THREE.TorusGeometry(FAN_RADIUS * 0.55, 0.0035, 6, 48);
const spokeShape = new THREE.CylinderGeometry(0.0035, 0.0035, FAN_RADIUS * 2, 6);
const bladeShape = new THREE.BoxGeometry(FAN_RADIUS * 0.72, 0.005, 0.085);
bladeShape.translate(FAN_RADIUS * 0.52, 0, 0);
const hubShape = new THREE.CylinderGeometry(0.035, 0.035, 0.04, 20);
const bladeMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x8d9099, roughness: 0.35, metalness: 0.9 });
const rimOff = new THREE.Color(0x2b2d35);
const rimOn = new THREE.Color(0xffb37a);

const fans = Array.from({ length: FANS }, (_, i) => {
  const [cx, cz] = fanAt(i);
  const group = new THREE.Group();
  group.position.set(cx, FLOOR, cz);
  const housing = new THREE.Mesh(housingShape, dark);
  housing.position.y = -WELL / 2;
  group.add(housing);
  // the rim lights up with the fan, so a still frame says which ones are running
  const glow = new THREE.MeshBasicNodeMaterial({ color: rimOff.clone() });
  const ringRim = new THREE.Mesh(rimShape, glow);
  ringRim.rotation.x = Math.PI / 2;
  group.add(ringRim);
  const ring = new THREE.Mesh(ringShape, metal);
  ring.rotation.x = Math.PI / 2;
  group.add(ring);
  for (let s = 0; s < 3; s++) {
    const spoke = new THREE.Mesh(spokeShape, metal);
    spoke.rotation.set(0, (s / 3) * Math.PI, Math.PI / 2, 'YXZ');
    group.add(spoke);
  }
  const blades = new THREE.Group();
  blades.position.y = -WELL * 0.55;
  for (let b = 0; b < 5; b++) {
    const blade = new THREE.Mesh(bladeShape, bladeMaterial);
    blade.rotation.x = 0.45;
    const arm = new THREE.Group();
    arm.rotation.y = (b / 5) * Math.PI * 2;
    arm.add(blade);
    blades.add(arm);
  }
  blades.add(new THREE.Mesh(hubShape, metal));
  blades.rotation.y = i * 1.3;
  group.add(blades);
  base.add(group);
  return { blades, glow };
});

// ---- the page

const on = new Array<boolean>(FANS).fill(true);
const TUBE = tubes.length > 0;
let piping = TUBE; // are the tubes drawing air
// the drum, rad/s: under about 3.1 it tumbles, over it it is a centrifuge. The tub: at 4.5 the cloth rides round in it, faster and it climbs the wall and is thrown out over the rim
let spin = DRUM ? 2.6 : 4.5;
let level = ghost ? 0.5 : 1; // the slider: how hard a running fan blows, 0 … 2 of the usual. The ball is light: a ghost needs less

const allButton = document.querySelector<HTMLButtonElement>('#fan')!;
const slider = document.querySelector<HTMLInputElement>('#level')!;
const pad = document.querySelector<HTMLDivElement>('#pad')!;
const tubeButton = document.querySelector<HTMLButtonElement>('#tube')!;
tubeButton.hidden = !TUBE;
function setTube(run: boolean) {
  piping = run && TUBE;
  tubeButton.classList.toggle('off', !piping);
  tubeButton.setAttribute('aria-pressed', String(piping));
}
setTube(TUBE);
tubeButton.addEventListener('click', () => setTube(!piping));
const spinSlider = document.querySelector<HTMLInputElement>('#spin')!;
spinSlider.parentElement!.hidden = !(DRUM || PARK);
function setSpin(v: number) {
  spin = THREE.MathUtils.clamp(v, 0, Number(spinSlider.max));
  spinSlider.value = String(spin);
  spinSlider.style.setProperty('--fill', `${(spin / Number(spinSlider.max)) * 100}%`);
}
spinSlider.addEventListener('input', () => setSpin(Number(spinSlider.value)));
// ?spin=5 the drum's speed
setSpin(query.has('spin') ? Number(query.get('spin')) : spin);
// the number row and the number pad both, laid out as the number pad is: 7 8 9 the far row, 1 2 3 the near one
function keyOf(i: number) { return (GRID - 1 - Math.floor(i / GRID)) * GRID + (i % GRID) + 1; }
function fanOfKey(k: number) { return (GRID - 1 - Math.floor((k - 1) / GRID)) * GRID + ((k - 1) % GRID); }
// the pad is the plate seen from above, from where the camera starts: its top row is the far one
const cells = Array.from({ length: FANS }, (_, i) => {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.dataset.i = String(i);
  cell.setAttribute('aria-label', `Fan ${keyOf(i)}`);
  pad.append(cell);
  return cell;
});

function refresh() {
  cells.forEach((cell, i) => {
    cell.classList.toggle('on', on[i]);
    cell.setAttribute('aria-pressed', String(on[i]));
  });
  const any = on.some(Boolean);
  allButton.classList.toggle('off', !any);
  allButton.setAttribute('aria-pressed', String(any));
}
function setFan(i: number, run: boolean) {
  on[i] = run;
  refresh();
}
/** '101010101', in pad order, or one boolean for all of them. */
function setFans(pattern: string | boolean) {
  for (let i = 0; i < FANS; i++) on[i] = typeof pattern === 'boolean' ? pattern : pattern[i] === '1';
  refresh();
}
function setLevel(v: number) {
  level = THREE.MathUtils.clamp(v, 0, Number(slider.max));
  slider.value = String(level);
  slider.style.setProperty('--fill', `${(level / Number(slider.max)) * 100}%`);
}
let burst = 0; // a puff from the tub's fan, asked for by hand
// a burst from one fan, or from all of them, running or not
function puff(i?: number, strength = 9) {
  if (i === undefined) burst = GEYSER;
  for (let f = 0; f < FANS; f++) if (i === undefined || i === f) fanPuff[f].value = Math.max(fanPuff[f].value, strength);
}
// a blast of air along the ray under the pointer, away from the eye
const ray = new THREE.Raycaster();
function poke(clientX: number, clientY: number, strength = 10) {
  ray.setFromCamera(new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, 1 - (clientY / window.innerHeight) * 2), camera);
  params.pokeFrom.value.copy(ray.ray.origin);
  params.pokeDir.value.copy(ray.ray.direction);
  params.poke.value = strength;
}

allButton.addEventListener('click', () => setFans(!on.some(Boolean)));
slider.addEventListener('input', () => setLevel(Number(slider.value)));
document.querySelector<HTMLButtonElement>('#puff')!.addEventListener('click', () => puff());
// a cell: a click turns its fan on or off, a press held (or with shift) is a puff from it
let held: ReturnType<typeof setTimeout> | undefined;
let puffed = false;
pad.addEventListener('pointerdown', (e) => {
  const i = (e.target as HTMLElement).dataset.i;
  if (i === undefined) return;
  puffed = false;
  held = setTimeout(() => { puffed = true; puff(Number(i)); }, 280);
});
window.addEventListener('pointerup', () => clearTimeout(held));
pad.addEventListener('click', (e) => {
  const i = (e.target as HTMLElement).dataset.i;
  if (i === undefined || puffed) return;
  if (e.shiftKey) puff(Number(i));
  else setFan(Number(i), !on[Number(i)]);
});
window.addEventListener('keydown', (e) => {
  const digit = e.code.match(/^(?:Digit|Numpad)([1-9])$/);
  if (digit) {
    const i = fanOfKey(Number(digit[1]));
    if (e.shiftKey) setFan(i, !on[i]);
    else if (!e.repeat) puff(i);
  }
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) puff(); }
  if (e.code === 'ArrowUp') { e.preventDefault(); setLevel(level + 0.1); }
  if (e.code === 'ArrowDown') { e.preventDefault(); setLevel(level - 0.1); }
  if (e.code === 'KeyR') reset();
  if (e.code === 'KeyT' && !e.repeat) setTube(!piping);
  if ((DRUM || PARK) && e.code === 'ArrowRight') { e.preventDefault(); setSpin(spin + 0.2); }
  if ((DRUM || PARK) && e.code === 'ArrowLeft') { e.preventDefault(); setSpin(spin - 0.2); }
});
// a press that does not turn into a drag is a poke; a drag stays the camera's
let down: { x: number; y: number; t: number } | null = null;
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', (e) => {
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && performance.now() - down.t < 350) poke(e.clientX, e.clientY);
  down = null;
});

// ?fan=0.6 the level, ?fans=101010101 which ones run (pad order), ?puff=2 a puff from all every 2 s:
// for clips, where nobody is there to press
setLevel(query.has('fan') ? Number(query.get('fan')) : level);
if (query.has('fans')) setFans(query.get('fans')!);
else refresh();
if (query.has('puff')) setInterval(() => puff(), Number(query.get('puff')) * 1000);

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // keep the whole box in frame, on a phone held upright too
  const fit = FIT / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.min(1, camera.aspect);
  camera.position.sub(controls.target).setLength(fit).add(controls.target);
  controls.maxDistance = fit * 1.8;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// one frame's worth of everything but the drawing: used by the loop, and by run() below
const tint = new THREE.Color();
function tick() {
  fans.forEach((fan, i) => {
    const l = fanLevel[i];
    const p = fanPuff[i];
    l.value += ((on[i] ? level : 0) - l.value) * 0.05;
    p.value *= 0.93;
    fan.blades.rotation.y -= l.value * 0.55 + p.value * 0.04;
    fan.glow.color.copy(tint.lerpColors(rimOff, rimOn, Math.min(1, l.value / 1.2 + p.value / 9)));
  });
  params.poke.value *= 0.9;
  params.tube.value += ((piping ? TUBE_FLOW : 0) - params.tube.value) * 0.05;
  collar.color.copy(tint.lerpColors(rimOff, rimOn, params.tube.value / TUBE_FLOW));
  if (DRUM || PARK) {
    const surging = PARK && params.time.value % SURGE_EVERY < SURGE_FOR;
    params.spin.value += (spin + (surging ? SURGE : 0) - params.spin.value) * 0.03;
    params.turn.value += params.spin.value * STEP;
    drum.rotation.z = params.turn.value;
    tub.rotation.y = params.turn.value;
  }
  if (PARK) {
    const due = params.time.value % SURGE_EVERY < SURGE_FOR ? GEYSER * level : 0;
    params.geyser.value += (Math.max(due, burst) - params.geyser.value) * 0.08;
    burst *= 0.93;
    geyserGlow.color.copy(tint.lerpColors(rimOff, rimOn, Math.min(1, params.geyser.value / GEYSER)));
  }
  step(renderer);
  swing.rotation.z = swingAngle(params.time.value);
}

await renderer.init();

let last = performance.now();
let owed = 0;
renderer.setAnimationLoop((now: number) => {
  owed += Math.min((now - last) / 1000, 0.05);
  last = now;
  let n = 0;
  while (owed >= STEP && n++ < 2) { owed -= STEP; tick(); }
  owed = Math.min(owed, STEP); // a slow frame drops time, it does not queue it
  controls.update();
  renderer.render(scene, camera);
});

// dev: step the scene without waiting for frames (the preview pane throttles them when hidden), and read the cloth back
Object.assign(window, {
  veil: {
    params,
    fanLevel,
    scene,
    camera,
    reset,
    setFan,
    setFans,
    setLevel,
    setTube,
    setSpin,
    puff,
    poke,
    probe: (deep = false) => probe(renderer, deep),
    run(seconds: number) {
      for (let i = 0, n = Math.round(seconds / STEP); i < n; i++) tick();
      renderer.render(scene, camera);
    },
  },
});
