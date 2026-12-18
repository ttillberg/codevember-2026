import libWgsl from './lib.wgsl?raw';
import sceneWgsl from './scene.wgsl?raw';
import bakeWgsl from './bake.wgsl?raw';
import postWgsl from './post.wgsl?raw';
import { createFish, FISH_FLOATS, SWAY_FLOATS } from './fish';
import { createWater, sandH } from './water';
import { createStraw, strawAt, STRAW_FLOATS } from './straw';
import { createClam, CLAM_AT } from './clam';
import { createSandFish } from './sandfish';
import { createSound } from './sound';

const params = new URLSearchParams(location.search);
// ?clean: no page furniture, the scene alone (screengrabs, clips)
if (params.has('clean')) document.body.classList.add('clean');

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const fallback = document.querySelector<HTMLElement>('#fallback')!;

type Vec3 = [number, number, number];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

// the camera orbits the cup, from above it to well underneath
const PITCH_MIN = -1.25;
const FOV_TAN = Math.tan((30 * Math.PI) / 360);
// ?study: one plant alone on white, seen from the front (?seed= picks which). ?study=slick: the stone and its tuft
const STUDY = params.has('study');
const STUDY_SLICK = params.get('study') === 'slick';
const STUDY_MILFOIL = params.get('study') === 'milfoil';
// The pixel look, and how the page opens: one scene pixel to two screen pixels each way (?px=3, 4: coarser),
// scaled up hard-edged. A quarter of the work. ?px=1: every pixel, the full frame. &pal: the colours cut
// down to the scene's palette, &pal=dither: and woven between. A study is always the full frame
const pxAsked = params.get('px') ? Number(params.get('px')) : 2;
const PX = !STUDY && pxAsked >= 2 ? pxAsked : 0;
const PAL = params.get('pal');
const TARGET: Vec3 = [0, Number(params.get('ty') ?? (STUDY_MILFOIL ? 0.7 : STUDY_SLICK ? 0.3 : STUDY ? 0.38 : 1.12)), 0];
const cam = {
  yaw: Number(params.get('yaw') ?? (STUDY ? 0 : 0.35)),
  pitch: Number(params.get('pitch') ?? (STUDY ? 0 : 0.44)), // a little from above: the lid and the water's surface show
  dist: Number(params.get('dist') ?? (STUDY ? 1.9 : 6.4)),
  vyaw: 0,
  vpitch: 0,
  spin: params.has('still') || STUDY ? 0 : 1, // the slow turn when nobody holds it
};

// where the camera is and its axes, for a frame of the given shape
function camera(aspect: number) {
  // a narrow screen steps back until the cup fits across
  const dist = cam.dist * Math.max(1, 0.52 / aspect);
  const cp = Math.cos(cam.pitch);
  const pos: Vec3 = [
    TARGET[0] + Math.sin(cam.yaw) * cp * dist,
    TARGET[1] + Math.sin(cam.pitch) * dist,
    TARGET[2] + Math.cos(cam.yaw) * cp * dist,
  ];
  const fwd = norm(sub(TARGET, pos));
  const right = norm(cross(fwd, [0, 1, 0]));
  const up = cross(right, fwd);
  return { pos, fwd, right, up };
}

// The water a pointer is over: the stretch of its ray that lies in the water, or null. The water is a cone
// (the cup's wall) between the sand and the surface; the bend at the glass is left out, a finger is not that fine
function waterUnder(x: number, y: number): { from: Vec3; to: Vec3 } | null {
  const box = canvas.getBoundingClientRect();
  const aspect = box.width / box.height;
  const c = camera(aspect);
  const nx = (((x - box.left) / box.width) * 2 - 1) * aspect * FOV_TAN;
  const ny = (1 - ((y - box.top) / box.height) * 2) * FOV_TAN;
  const d = norm([c.fwd[0] + c.right[0] * nx + c.up[0] * ny, c.fwd[1] + c.right[1] * nx + c.up[1] * ny, c.fwd[2] + c.right[2] * nx + c.up[2] * ny]);
  const o = c.pos;
  // radius = 0.4 + 0.082 y, a little inside the glass
  const ra = 0.385 + 0.082 * o[1];
  const rb = 0.082 * d[1];
  const A = d[0] * d[0] + d[2] * d[2] - rb * rb;
  const B = o[0] * d[0] + o[2] * d[2] - ra * rb;
  const C = o[0] * o[0] + o[2] * o[2] - ra * ra;
  const disc = B * B - A * C;
  if (A <= 0 || disc <= 0) return null;
  let t0 = (-B - Math.sqrt(disc)) / A;
  let t1 = (-B + Math.sqrt(disc)) / A;
  // between the sand and the surface
  if (Math.abs(d[1]) > 1e-5) {
    const ta = (0.24 - o[1]) / d[1];
    const tb = (1.4 - o[1]) / d[1];
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
  } else if (o[1] < 0.24 || o[1] > 1.4) return null;
  if (t1 - t0 < 0.02 || t1 < 0) return null;
  const at = (t: number): Vec3 => [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
  return { from: at(t0), to: at(t1) };
}

// the ray under a pointer
function rayUnder(x: number, y: number): { o: Vec3; d: Vec3 } {
  const box = canvas.getBoundingClientRect();
  const aspect = box.width / box.height;
  const c = camera(aspect);
  const nx = (((x - box.left) / box.width) * 2 - 1) * aspect * FOV_TAN;
  const ny = (1 - ((y - box.top) / box.height) * 2) * FOV_TAN;
  return { o: c.pos, d: norm([c.fwd[0] + c.right[0] * nx + c.up[0] * ny, c.fwd[1] + c.right[1] * nx + c.up[1] * ny, c.fwd[2] + c.right[2] * nx + c.up[2] * ny]) };
}

// how close a ray comes to the stretch from a to b
function rayToStretch(o: Vec3, d: Vec3, a: Vec3, b: Vec3): number {
  const e = sub(b, a);
  const w = sub(o, a);
  const de = d[0] * e[0] + d[1] * e[1] + d[2] * e[2];
  const ee = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
  const dw = d[0] * w[0] + d[1] * w[1] + d[2] * w[2];
  const ew = e[0] * w[0] + e[1] * w[1] + e[2] * w[2];
  const den = ee - de * de;
  // along the stretch, held between its ends, then along the ray, held in front of the eye
  const s = clamp(den > 1e-6 ? (ew - de * dw) / den : 0, 0, 1);
  const t = Math.max(0, de * s - dw);
  return Math.hypot(w[0] + d[0] * t - e[0] * s, w[1] + d[1] * t - e[1] * s, w[2] + d[2] * t - e[2] * s);
}

// The ray under a pointer once it is inside the cup: where it comes in, and which way it goes from there,
// bent at the wall or the surface about as the shader bends it. Null if it misses the cup
function innerRay(x: number, y: number): { o: Vec3; d: Vec3 } | null {
  const { o, d } = rayUnder(x, y);
  // the wall is a cone, radius 0.4 + 0.082 y, from the base to the water's surface
  const ra = 0.4 + 0.082 * o[1];
  const rb = 0.082 * d[1];
  const A = d[0] * d[0] + d[2] * d[2] - rb * rb;
  const B = o[0] * d[0] + o[2] * d[2] - ra * rb;
  const C = o[0] * o[0] + o[2] * o[2] - ra * ra;
  const disc = B * B - A * C;
  if (A <= 0 || disc <= 0) return null;
  const side = (-B - Math.sqrt(disc)) / A;
  let t0 = side;
  let t1 = (-B + Math.sqrt(disc)) / A;
  if (Math.abs(d[1]) > 1e-5) {
    const ta = -o[1] / d[1];
    const tb = (1.4 - o[1]) / d[1];
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
  } else if (o[1] < 0 || o[1] > 1.4) return null;
  if (t1 - t0 < 1e-3 || t1 < 0) return null;
  const p: Vec3 = [o[0] + d[0] * t0, o[1] + d[1] * t0, o[2] + d[2] * t0];
  // what it came in through: the wall, or the surface or the base
  const n: Vec3 = t0 === side ? norm([p[0], -0.082 * Math.hypot(p[0], p[2]), p[2]]) : [0, d[1] < 0 ? 1 : -1, 0];
  const eta = 1 / 1.33;
  const cosi = -(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]);
  const k = eta * cosi - Math.sqrt(Math.max(0, 1 - eta * eta * (1 - cosi * cosi)));
  return { o: p, d: norm([eta * d[0] + k * n[0], eta * d[1] + k * n[1], eta * d[2] + k * n[2]]) };
}

// The sand a pointer is on: through the water from above, or straight through the base or the wall. x, z
function sandUnder(x: number, y: number): [number, number] | null {
  const ray = innerRay(x, y);
  if (!ray) return null;
  const p: Vec3 = [...ray.o];
  for (let i = 0; i < 90; i++) {
    if (p[1] < sandH(p[0], p[2])) return [p[0], p[2]];
    if (p[1] > 1.41 || Math.hypot(p[0], p[2]) > 0.42 + 0.082 * p[1]) return null;
    p[0] += ray.d[0] * 0.02;
    p[1] += ray.d[1] * 0.02;
    p[2] += ray.d[2] * 0.02;
  }
  return null;
}

// Is a pointer on the straw, where it stands out of the water? A finger is wider than a straw
function strawUnder(x: number, y: number): boolean {
  const { o, d } = rayUnder(x, y);
  const lo = strawAt(1.45);
  const hi = strawAt(2.4);
  return rayToStretch(o, d, [lo[0], 1.45, lo[1]], [hi[0], 2.4, hi[1]]) < 0.08;
}

async function init() {
  const fail = () => { fallback.hidden = false; };
  if (!navigator.gpu) return fail();
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return fail();
  const device = await adapter.requestDevice();
  const ctx = canvas.getContext('webgpu');
  if (!ctx) return fail();
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  const HDR: GPUTextureFormat = 'rgba16float';
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

  // ---- scene pass
  // the head, the fish, the plants' sway, the straw's bubbles, then the clam and the sand fish's roll (4) and
  // the sand in the water (8 × 4)
  const AT_STRAW = 20 + FISH_FLOATS + SWAY_FLOATS;
  const AT_ODD = AT_STRAW + STRAW_FLOATS;
  const AT_PUFF = AT_ODD + 4;
  const uniforms = new Float32Array(AT_PUFF + 32);
  const ubo = device.createBuffer({ size: uniforms.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  // ---- the bladderwrack fronds, drawn once into an atlas the scene reads them back from
  const ATLAS = 1024;
  const atlasUsage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
  const frondGeo = device.createTexture({ size: [ATLAS, ATLAS], format: HDR, usage: atlasUsage });
  const frondCol = device.createTexture({ size: [ATLAS, ATLAS], format: HDR, usage: atlasUsage });
  {
    const module = device.createShaderModule({ code: libWgsl + bakeWgsl });
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs_bake' },
      fragment: { module, entryPoint: 'fs_bake', targets: [{ format: HDR }, { format: HDR }] },
      primitive: { topology: 'triangle-list' },
    });
    const enc = device.createCommandEncoder();
    const p = enc.beginRenderPass({
      colorAttachments: [frondGeo, frondCol].map((t) => ({ view: t.createView(), loadOp: 'clear' as const, storeOp: 'store' as const })),
    });
    p.setPipeline(pipeline);
    p.draw(3);
    p.end();
    device.queue.submit([enc.finish()]);
  }

  const sceneModule = device.createShaderModule({ code: libWgsl + sceneWgsl });
  const scenePipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module: sceneModule, entryPoint: 'vs' },
    fragment: { module: sceneModule, entryPoint: 'fs', targets: [{ format: HDR }] },
    primitive: { topology: 'triangle-list' },
  });
  const sceneBind = device.createBindGroup({
    layout: scenePipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: ubo } },
      { binding: 1, resource: sampler },
      { binding: 2, resource: frondGeo.createView() },
      { binding: 3, resource: frondCol.createView() },
    ],
  });

  // ---- post passes
  const srcLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    ],
  });
  const bloomLayout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} }],
  });
  const postModule = device.createShaderModule({ code: postWgsl });
  const postPipeline = (entryPoint: string, target: GPUTextureFormat, withBloom = false) =>
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: withBloom ? [srcLayout, bloomLayout] : [srcLayout] }),
      vertex: { module: postModule, entryPoint: 'vs_post' },
      fragment: { module: postModule, entryPoint, targets: [{ format: target }] },
      primitive: { topology: 'triangle-list' },
    });
  const [extractPipe, blurHPipe, blurVPipe, compositePipe] = await Promise.all([
    postPipeline('fs_extract', HDR),
    postPipeline('fs_blur_h', HDR),
    postPipeline('fs_blur_v', HDR),
    postPipeline(PX > 0 && PAL !== null ? (PAL === 'dither' ? 'fs_composite_dither' : 'fs_composite_pal') : 'fs_composite', format, true),
  ]);

  // ---- targets, remade on resize
  let sceneTex: GPUTexture | null = null;
  let bloomA: GPUTexture | null = null;
  let bloomB: GPUTexture | null = null;
  let sceneSrc!: GPUBindGroup;
  let bloomASrc!: GPUBindGroup;
  let bloomBSrc!: GPUBindGroup;
  let bloomABind!: GPUBindGroup;
  let views!: { scene: GPUTextureView; a: GPUTextureView; b: GPUTextureView };

  const dprCap = Number(params.get('dpr') ?? 2);
  if (PX > 0) canvas.style.imageRendering = 'pixelated';
  function resize() {
    const dpr = PX > 0 ? 1 / PX : Math.min(window.devicePixelRatio || 1, dprCap);
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));
    if (canvas.width === w && canvas.height === h && sceneTex) return;
    canvas.width = w;
    canvas.height = h;
    sceneTex?.destroy();
    bloomA?.destroy();
    bloomB?.destroy();
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const bw = Math.max(1, w >> 2);
    const bh = Math.max(1, h >> 2);
    sceneTex = device.createTexture({ size: [w, h], format: HDR, usage });
    bloomA = device.createTexture({ size: [bw, bh], format: HDR, usage });
    bloomB = device.createTexture({ size: [bw, bh], format: HDR, usage });
    views = { scene: sceneTex.createView(), a: bloomA.createView(), b: bloomB.createView() };
    const src = (view: GPUTextureView) =>
      device.createBindGroup({ layout: srcLayout, entries: [{ binding: 0, resource: sampler }, { binding: 1, resource: view }] });
    sceneSrc = src(views.scene);
    bloomASrc = src(views.a);
    bloomBSrc = src(views.b);
    bloomABind = device.createBindGroup({ layout: bloomLayout, entries: [{ binding: 0, resource: views.a }] });
  }
  window.addEventListener('resize', resize);
  resize();

  // ---- input: holding the straw blows down it, a drag that starts on the water stirs it, one that starts
  // anywhere else turns the cup; wheel or pinch to come closer
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  let held = 0; // seconds since the last touch, for the idle turn
  // the finger in the water: where it is on screen, and where it was in the water a frame ago
  let finger: { id: number; x: number; y: number; x0: number; y0: number; at: number; was: Vec3[] | null } | null = null;
  // a tap on the water shoves it: where, which way, and how long the shove has left
  let shove: { at: Vec3[]; dir: Vec3; left: number } | null = null;
  const sound = createSound();
  // the sound's switch, top right
  const mute = document.querySelector<HTMLButtonElement>('#sound')!;
  const showMute = () => {
    mute.classList.toggle('off', sound.muted);
    mute.setAttribute('aria-pressed', String(!sound.muted));
  };
  showMute();
  mute.addEventListener('click', () => {
    sound.muted = !sound.muted;
    if (!sound.muted) sound.start();
    showMute();
  });
  let lips = -1; // the pointer that holds the straw
  // where a pointer is, held or not: the clam minds it
  let hover: { x: number; y: number } | null = null;
  canvas.addEventListener('pointermove', (e) => {
    hover = { x: e.clientX, y: e.clientY };
    // over the straw the cursor says it can be pressed; while blowing it stays so, while turning the cup it does not
    canvas.classList.toggle('on-straw', lips >= 0 || (!STUDY && pointers.size === 0 && strawUnder(e.clientX, e.clientY)));
  });
  canvas.addEventListener('pointerleave', () => {
    hover = null;
  });
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    sound.start();
    // a second finger is a pinch, never a stir or a blow
    const first = pointers.size === 0 && !STUDY;
    lips = first && strawUnder(e.clientX, e.clientY) ? e.pointerId : -1;
    finger = first && lips < 0 && waterUnder(e.clientX, e.clientY) ? { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: performance.now(), was: null } : null;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    hover = { x: e.clientX, y: e.clientY };
    pinch = 0;
    if (finger || lips >= 0) cam.vyaw = cam.vpitch = 0;
    // a touch on the sand over the fish that hides in it
    const sand = first && lips < 0 ? sandUnder(e.clientX, e.clientY) : null;
    if (sand) sandFish.poke(sand[0], sand[1]);
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (lips === e.pointerId) {
      // blowing: the cup stays where it is
    } else if (finger && finger.id === e.pointerId) {
      finger.x = e.clientX;
      finger.y = e.clientY;
    } else if (pointers.size === 1) {
      cam.vyaw = -dx * 0.006;
      cam.vpitch = dy * 0.005;
      cam.yaw += cam.vyaw;
      cam.pitch = clamp(cam.pitch + cam.vpitch, PITCH_MIN, 1.35);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0) cam.dist = clamp(cam.dist * (pinch / d), 3.2, 9);
      pinch = d;
    }
    held = 0;
  });
  const release = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    pinch = 0;
    if (finger?.id === e.pointerId) {
      // down and up on the spot: a tap, and the water gets a proper shove inward from there
      const hit = e.type === 'pointerup' && performance.now() - finger.at < 350 && Math.hypot(e.clientX - finger.x0, e.clientY - finger.y0) < 8 ? waterUnder(finger.x, finger.y) : null;
      if (hit) {
        const dir = norm(sub(hit.to, hit.from));
        shove = { at: [0.15, 0.4, 0.65].map((k): Vec3 => [hit.from[0] + (hit.to[0] - hit.from[0]) * k, hit.from[1] + (hit.to[1] - hit.from[1]) * k, hit.from[2] + (hit.to[2] - hit.from[2]) * k]), dir, left: 0.16 };
        fish.scare();
        sound.shove();
      }
      finger = null;
    }
    if (lips === e.pointerId) lips = -1;
    // a finger lifted is gone; a mouse is still there
    if (e.pointerType !== 'mouse') hover = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.0012), 3.2, 9);
  }, { passive: false });

  // ---- frame
  let time = Number(params.get('t') ?? 0);
  // the water, and the fish and plants in it; ?t= starts the game that far in
  const water = createWater();
  const fish = createFish(water);
  const straw = createStraw(water);
  // ?clam=open, ?clam=shut: held that way, to look at
  const clam = createClam(params.has('clam') ? (params.get('clam') === 'shut' ? 0 : 1) : null);
  const sandFish = createSandFish(water);
  for (let i = 0; i < Math.min(time, 60) * 60; i++) fish.step(1 / 60);
  // ?stir: a moment in, a spoon goes round for a few seconds, to see the water take it up
  let spoon = params.has('stir') ? -1.5 : 99;
  let forced = params.get('blow') === 'on'; // ?blow=on, or the dev hook: a breath that never ends
  // ?blow: and somebody blows down the straw for a few seconds
  let puff = params.has('blow') && !forced ? -1.5 : 99;
  let blew = false;
  // ?poke: and a moment in (?poke=3: three seconds in) somebody touches the sand over the fish that hides in it
  let poke = params.has('poke') ? Number(params.get('poke')) || 1 : -1;

  const SHOVE = 1.7; // how fast a tap sends the water, units a second
  function update(dt: number) {
    time += dt;
    held += dt;
    if (spoon < 2.5) {
      spoon += dt;
      const a = spoon * 5;
      if (spoon > 0) for (const y of [0.45, 0.75, 1.05]) water.stir(Math.cos(a) * 0.22, y, Math.sin(a) * 0.22, -Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5, 0.2, 8, dt);
    }
    if (shove) {
      for (const q of shove.at) water.stir(q[0], q[1], q[2], shove.dir[0] * SHOVE, shove.dir[1] * SHOVE, shove.dir[2] * SHOVE, 0.24, 30, dt);
      if ((shove.left -= dt) <= 0) shove = null;
    }
    let swept = 0; // how fast the finger went through the water this frame
    if (finger) {
      held = 0;
      // The finger reaches a little way in from the front of the glass, so a stroke across the front turns
      // the water round rather than shoving all of it one way. The water goes where the finger went
      const hit = waterUnder(finger.x, finger.y);
      const now = hit && [0.2, 0.45].map((k): Vec3 => [
        hit.from[0] + (hit.to[0] - hit.from[0]) * k,
        hit.from[1] + (hit.to[1] - hit.from[1]) * k,
        hit.from[2] + (hit.to[2] - hit.from[2]) * k,
      ]);
      if (now && finger.was) {
        now.forEach((q, i) => {
          const from = finger!.was![i];
          const v: Vec3 = [(q[0] - from[0]) / dt, (q[1] - from[1]) / dt, (q[2] - from[2]) / dt];
          const sp = Math.hypot(v[0], v[1], v[2]);
          if (sp < 0.01) return;
          swept = Math.max(swept, sp);
          const k = Math.min(1, 1.2 / sp); // no faster than a finger in water
          water.stir(q[0], q[1], q[2], v[0] * k, v[1] * k, v[2] * k, 0.16, 14, dt);
        });
      }
      finger.was = now;
    }
    if (puff < 3) puff += dt;
    const blowing = lips >= 0 || forced || (puff > 0 && puff < 3);
    if (blowing) held = 0;
    // the first bubbles give the fish a fright
    if (blowing && !blew) fish.scare();
    blew = blowing;
    fish.step(dt);
    straw.step(dt, blowing);
    sound.stir(swept);
    sound.blow(straw.breath());
    // the clam shuts when a pointer comes near it, or when the bubbles start
    let near = blowing;
    if (hover) {
      const ray = innerRay(hover.x, hover.y) ?? rayUnder(hover.x, hover.y);
      near ||= rayToStretch(ray.o, ray.d, CLAM_AT, CLAM_AT) < 0.13;
    }
    clam.step(dt, near);
    if (finger) {
      const sand = sandUnder(finger.x, finger.y);
      if (sand) sandFish.poke(sand[0], sand[1]);
    }
    if (poke >= 0 && (poke -= dt) < 0) sandFish.poke(sandFish.home[0], sandFish.home[2]);
    // out of the sand it comes, and the other two get a fright
    if (sandFish.step(dt)) fish.scare();
    if (pointers.size === 0) {
      // let go: it coasts, then the slow turn takes over
      cam.yaw += cam.vyaw;
      cam.pitch = clamp(cam.pitch + cam.vpitch, PITCH_MIN, 1.35);
      const k = Math.exp(-dt * 5);
      cam.vyaw *= k;
      cam.vpitch *= k;
      cam.yaw += cam.spin * 0.1 * dt * clamp((held - 1.5) / 2, 0, 1);
    }
  }

  function draw() {
    resize();
    const w = canvas.width;
    const h = canvas.height;
    const { pos, fwd, right, up } = camera(w / h);
    uniforms.set([w, h, time, FOV_TAN], 0);
    uniforms.set(pos, 4);
    uniforms[7] = STUDY_MILFOIL ? 3 : STUDY_SLICK ? 2 : STUDY ? 1 : 0;
    uniforms[11] = Number(params.get('seed') ?? 1);
    uniforms.set(right, 8);
    uniforms.set(up, 12);
    uniforms[15] = PX > 0 ? 1 : 0;
    uniforms.set(fwd, 16);
    fish.write(uniforms, 20);
    straw.write(uniforms, AT_STRAW);
    uniforms[AT_ODD] = clam.value();
    sandFish.write(uniforms, 20 + 24, AT_ODD, AT_PUFF);
    device.queue.writeBuffer(ubo, 0, uniforms);

    const enc = device.createCommandEncoder();
    const pass = (view: GPUTextureView, pipeline: GPURenderPipeline, groups: GPUBindGroup[]) => {
      const p = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
      p.setPipeline(pipeline);
      groups.forEach((g, i) => p.setBindGroup(i, g));
      p.draw(3);
      p.end();
    };
    pass(views.scene, scenePipeline, [sceneBind]);
    pass(views.a, extractPipe, [sceneSrc]);
    pass(views.b, blurHPipe, [bloomASrc]);
    pass(views.a, blurVPipe, [bloomBSrc]);
    pass(ctx!.getCurrentTexture().createView(), compositePipe, [sceneSrc, bloomABind]);
    device.queue.submit([enc.finish()]);
  }

  // ?fps: the frame rate of the real loop, in the corner
  const fpsEl = params.has('fps') ? document.body.appendChild(document.createElement('div')) : null;
  if (fpsEl) fpsEl.style.cssText = 'position:fixed;right:12px;top:12px;font:600 14px ui-monospace,monospace;color:#1c1c1c';
  let frames = 0;
  let fpsSince = performance.now();

  let last = performance.now();
  function tick(now: number) {
    if (fpsEl && ++frames && now - fpsSince > 500) {
      fpsEl.textContent = `${Math.round((frames * 1000) / (now - fpsSince))} fps · ${canvas.width}×${canvas.height}`;
      frames = 0;
      fpsSince = now;
    }
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    update(dt);
    draw();
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // dev hooks: the Browser pane throttles rAF when hidden, so step and time the scene by hand
  (window as any).__soda = {
    cam,
    fish,
    water,
    straw,
    clam,
    sandFish,
    sandUnder,
    // where a place is on the screen, not minding the glass
    screen(q: Vec3): [number, number] {
      const box = canvas.getBoundingClientRect();
      const aspect = box.width / box.height;
      const c = camera(aspect);
      const v = sub(q, c.pos);
      const z = v[0] * c.fwd[0] + v[1] * c.fwd[1] + v[2] * c.fwd[2];
      const x = (v[0] * c.right[0] + v[1] * c.right[1] + v[2] * c.right[2]) / (z * FOV_TAN * aspect);
      const y = (v[0] * c.up[0] + v[1] * c.up[1] + v[2] * c.up[2]) / (z * FOV_TAN);
      return [box.left + (x * 0.5 + 0.5) * box.width, box.top + (0.5 - y * 0.5) * box.height];
    },
    blow(on: boolean) {
      forced = on;
    },
    run(seconds: number) {
      for (let i = 0; i < Math.round(seconds * 60); i++) update(1 / 60);
      draw();
    },
    async bench(n = 20) {
      await device.queue.onSubmittedWorkDone();
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        update(1 / 60);
        draw();
        await device.queue.onSubmittedWorkDone();
      }
      return (performance.now() - t0) / n;
    },
  };
}

init();
