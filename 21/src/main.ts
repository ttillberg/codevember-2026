import { march } from './march';
import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { pileup } from './pileup';
import { walker } from './cast';
import { procession } from './procession';
import { stage } from './stage';

if (new URLSearchParams(location.search).has('clean')) document.documentElement.classList.add('clean');
const canvas = document.querySelector('canvas')!;
const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.toneMapping = T.AgXToneMapping;
renderer.toneMappingExposure = 1.19;
const cast = new T.Scene(),
  hall = new T.Scene();
const camera = new T.PerspectiveCamera(20, 1, 0.1, 120);
const pmrem = new T.PMREMGenerator(renderer);
const room = new RoomEnvironment();
room.children.forEach((child) => {
  if (child instanceof T.PointLight) child.intensity = 170;
});
cast.environment = pmrem.fromScene(room, 0.03).texture;
cast.environmentIntensity = 0.78;
room.dispose();
pmrem.dispose();
function light(x: number, y: number, z: number, power: number, color: number) {
  const sun = new T.DirectionalLight(color, power);
  sun.position.set(x, y, z);
  cast.add(sun);
}
light(-4, 6, 3, 1.35, 0xffecd4);
light(3, 4, -4, 2.8, 0xfff7eb);
light(4, 2, 4, 0.68, 0xe0eaff);

const parade = [
  walker(cast, 'rabbit', -2.67, 0.96, 0.23),
  walker(cast, 'punk', -0.99, 1, 0.61),
  walker(cast, 'dog', 0.735, 1.05, 0.16),
  walker(cast, 'captain', 2.52, 1.04, 0.47),
];
const reflection = new T.WebGLRenderTarget(1, 1, {
  generateMipmaps: true,
  minFilter: T.LinearMipmapLinearFilter,
});
const advance = stage(hall, reflection.texture);
// Move parallel to the parade, keeping the side view and floor reflections aligned.
const front = 2.52;
const company = procession(cast, -2.67);
const rear = company.rear;
const music = march();
const walkers = [...parade.slice().reverse(), ...company.walkers];
const stopWave = pileup(walkers, music);
const panel = document.querySelector<HTMLElement>('#selection')!;
const buttons = panel.querySelectorAll('button');
let selected: T.Group | undefined;
function select(root?: T.Group) {
  selected = root;
  panel.hidden = !root;
  if (root) {
    const index = walkers.findIndex((w) => w.root === root);
    panel.querySelector('output')!.textContent = index + 1 + ' / ' + walkers.length + ' · ' + root.name;
  }
}
function browse(delta: number) {
  const index = walkers.findIndex((w) => w.root === selected);
  select(walkers[(index + delta + walkers.length) % walkers.length].root);
}
buttons[0].onclick = () => browse(-1);
buttons[1].onclick = () => browse(1);
buttons[2].onclick = () => select();
let cameraX = front;
let viewWidth = 0;
let trackingTime = 0;
let manual = false;
function track() {
  // Linger at each end, then ease through the walkers at a steady pace.
  const duration = (front - rear) / 1.55;
  const half = duration + 2;
  const cycle = trackingTime % (2 * half);
  const elapsed = cycle < half ? cycle : 2 * half - cycle;
  // One second each of acceleration and braking, constant speed in between.
  const u = T.MathUtils.clamp(elapsed - 0.5, 0, duration + 1);
  const t =
    (u < 1 ? (u * u) / 2 : u > duration ? duration - (duration + 1 - u) ** 2 / 2 : u - 0.5) / duration;
  cameraX = T.MathUtils.lerp(front - frontInset, rear + rearInset, t);
}
const clean = document.documentElement.classList.contains('clean');
let frontInset = 0;
let rearInset = 0;
function frameHeight(close: number) {
  // Fit three walkers across a phone, including the tighter spacing at the back.
  const portrait = 1 - T.MathUtils.smoothstep(camera.aspect, 1, 1.65);
  const minWidth = T.MathUtils.lerp(2.65 - close * 0.44, 6.2 - close * 0.85, portrait);
  return Math.max(3.53 - close * 1.11, minWidth / camera.aspect);
}
function frame() {
  camera.position.x = selected?.position.x ?? cameraX;
  // Lower the lens as the little walkers at the back come into view.
  const close =
    1 - T.MathUtils.smootherstep(camera.position.x, company.smallStart - 3.5, company.smallStart + 1);
  const height = selected ? Math.max(3.55 - close, (3.15 - 0.3 * close) / camera.aspect) : frameHeight(close);
  viewWidth = height * camera.aspect;
  const radius = height / (2 * Math.tan((camera.fov * Math.PI) / 360));
  const centre = selected ? 1.14 - close * 0.46 : (clean ? 1.16 : 1.29) - close * 0.47;
  camera.position.y = centre + radius * 0.139;
  camera.position.z = radius * 0.9903;
  camera.lookAt(camera.position.x, centre, 0);
}
function resize() {
  camera.aspect = innerWidth / innerHeight;
  frontInset = T.MathUtils.clamp((frameHeight(0) * camera.aspect) / 2 - 1.32, 0, 1.75);
  rearInset = T.MathUtils.clamp((frameHeight(1) * camera.aspect) / 2 - 1.13, 0, 1.55);
  if (!manual) track();
  frame();
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.setSize(innerWidth, innerHeight, false);
  reflection.setSize(Math.ceil(canvas.width * 0.5), Math.ceil(canvas.height * 0.5));
}
resize();
addEventListener('resize', resize);
let paused = false,
  distance = 0,
  time = 0,
  last = performance.now();
const joints = parade[0].joints;
const ray = new T.Raycaster();
const pointer = new T.Vector2();
const bounds = new T.Box3();
function aim(e: PointerEvent) {
  pointer.set((2 * e.clientX) / innerWidth - 1, 1 - (2 * e.clientY) / innerHeight);
  ray.setFromCamera(pointer, camera);
}
function pickWalker() {
  // Ignore floor reflections and shadow planes. Give hollow eyes and nut
  // bodies a forgiving target without stealing hits on a neighbor.
  const roots = walkers.map((w) => w.root).filter((root) => root.visible);
  const hit = ray.intersectObjects(roots)[0];
  if (hit) {
    let node = hit.object;
    while (node.parent && node.parent !== cast) node = node.parent;
    return roots.find((root) => root === node);
  }
  let nearest: T.Group | undefined;
  let gap = Infinity;
  const center = new T.Vector3();
  for (const root of roots) {
    root.traverseVisible((node) => {
      if (!(node instanceof T.Mesh) || !node.layers.test(ray.layers)) return;
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      bounds.copy(node.geometry.boundingBox).applyMatrix4(node.matrixWorld);
      if (!ray.ray.intersectsBox(bounds.expandByScalar(0.035))) return;
      const d = ray.ray.distanceSqToPoint(bounds.getCenter(center));
      if (d < gap) {
        nearest = root;
        gap = d;
      }
    });
  }
  return nearest;
}
function pickJoint() {
  if (!parade[0].root.visible) return;
  // Test the actual arms first so a raised hand stays reachable near the face.
  const hit = ray.intersectObjects(joints.map((joint) => joint.part))[0];
  if (hit) {
    for (let node: T.Object3D | null = hit.object; node; node = node.parent) {
      const joint = joints.find((joint) => joint.part === node);
      if (joint) return joint;
    }
  }
  // Also catch the open eye sockets and the hollow tools at the wrists.
  for (const joint of joints) {
    if (ray.ray.intersectsBox(bounds.setFromObject(joint.part).expandByScalar(0.035))) return joint;
  }
}
const limit = Math.PI / 2;
let drag: {
  id: number;
  x: number;
  y: number;
  start: number;
  width: number;
  joint: (typeof joints)[number] | undefined;
  pressed: T.Group | undefined;
} | null = null;
let dragged = false;
canvas.style.touchAction = 'none';
canvas.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || e.button !== 0) return;
  dragged = false;
  aim(e);
  const joint = pickJoint();
  canvas.setPointerCapture(e.pointerId);
  drag = {
    id: e.pointerId,
    pressed: pickWalker(),
    x: e.clientX,
    y: e.clientY,
    width: viewWidth,
    start: joint?.turn ?? cameraX,
    joint,
  };
});
canvas.addEventListener('pointermove', (e) => {
  if (!e.isPrimary) return;
  if (!drag) {
    aim(e);
    canvas.style.cursor = pickJoint() ? 'grab' : pickWalker() ? 'pointer' : 'ew-resize';
    return;
  }
  const dx = e.clientX - drag.x;
  const dy = drag.y - e.clientY;
  const delta = drag.joint !== joints[0] && Math.abs(dy) > Math.abs(dx) ? dy : dx;
  if (!dragged && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 9 : 4)) return;
  dragged = true;
  canvas.style.cursor = 'grabbing';
  if (!drag.joint) {
    if (selected) return;
    manual = true;
    cameraX = T.MathUtils.clamp(drag.start - (dx * drag.width) / innerWidth, rear, front);
    return;
  }
  drag.joint.turn = T.MathUtils.clamp(
    drag.start + (delta * limit) / Math.min(110, innerWidth * 0.11),
    -limit,
    limit,
  );
});
canvas.addEventListener('lostpointercapture', (e) => {
  if (drag?.id !== e.pointerId) return;
  drag = null;
  canvas.style.cursor = '';
});
function toggle() {
  for (const joint of joints) joint.turn = 0;
  paused = !paused;
  stopWave.toggle(paused, camera.position.x, viewWidth);
  canvas.setAttribute('aria-pressed', String(paused));
}
canvas.addEventListener('pointerup', (e) => {
  if (!drag || drag.id !== e.pointerId || e.button !== 0) return;
  const { pressed, joint, x } = drag;
  if (!dragged) {
    if (pressed) select(pressed === selected ? undefined : pressed);
    else toggle();
  } else if (selected && !joint && Math.abs(e.clientX - x) > 40) {
    browse(e.clientX > x ? 1 : -1);
  }
});
// Keyboard and assistive activation have no preceding pointer event.
canvas.addEventListener('click', (e) => {
  if (e.detail === 0) toggle();
});
addEventListener('keydown', (e) => {
  if (selected && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (e.code === 'Escape') return select();
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      e.preventDefault();
      return browse(e.code === 'ArrowLeft' ? -1 : 1);
    }
  }
  if (e.target instanceof HTMLElement && e.target.closest('button, #mixer')) return;
  if ((e.code === 'Space' || (e.code === 'Enter' && e.target === canvas)) && !e.repeat) toggle();
});
renderer.autoClear = false;
renderer.setAnimationLoop((now) => {
  const dt = T.MathUtils.clamp((now - last) / 1000, 0, 0.08);
  last = now;
  time += dt;
  distance += stopWave.advance(dt * music.speed);
  if (!selected && !drag && !manual && !paused && !stopWave.recovering) {
    trackingTime += dt;
    track();
  }
  frame();
  stopWave.pose(distance, time, camera.position.x, viewWidth, selected);
  advance(distance);

  // Reflect the entire lit scene across the concrete, excluding the contact shadows.
  cast.scale.y = -1;
  renderer.setRenderTarget(reflection);
  renderer.clear();
  renderer.render(cast, camera);
  cast.scale.y = 1;
  camera.layers.enable(1);
  renderer.setRenderTarget(null);
  renderer.clear();
  renderer.render(hall, camera);
  renderer.render(cast, camera);
  camera.layers.disable(1);
});
