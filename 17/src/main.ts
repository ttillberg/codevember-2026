import libWgsl from './lib.wgsl?raw';
import sceneWgsl from './scene.wgsl?raw';
import bakeWgsl from './bake.wgsl?raw';
import postWgsl from './post.wgsl?raw';
import { createFish, FISH_FLOATS, SWAY_FLOATS } from './fish';
import { createWater } from './water';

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

// the camera orbits the cup
const FOV_TAN = Math.tan((30 * Math.PI) / 360);
// ?study: one plant alone on white, seen from the front (?seed= picks which). ?study=slick: the stone and its tuft
const STUDY = params.has('study');
const STUDY_SLICK = params.get('study') === 'slick';
const STUDY_MILFOIL = params.get('study') === 'milfoil';
const TARGET: Vec3 = [0, Number(params.get('ty') ?? (STUDY_MILFOIL ? 0.7 : STUDY_SLICK ? 0.3 : STUDY ? 0.38 : 1.12)), 0];
const cam = {
  yaw: Number(params.get('yaw') ?? (STUDY ? 0 : 0.35)),
  pitch: Number(params.get('pitch') ?? (STUDY ? 0 : 0.2)),
  dist: Number(params.get('dist') ?? (STUDY ? 1.9 : 5.8)),
  vyaw: 0,
  vpitch: 0,
  spin: params.has('still') || STUDY ? 0 : 1, // the slow turn when nobody holds it
};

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
  const uniforms = new Float32Array(20 + FISH_FLOATS + SWAY_FLOATS);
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
    postPipeline('fs_composite', format, true),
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
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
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

  // ---- input: drag to turn, wheel or pinch to come closer
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  let held = 0; // seconds since the last touch, for the idle turn
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (pointers.size === 1) {
      cam.vyaw = -dx * 0.006;
      cam.vpitch = dy * 0.005;
      cam.yaw += cam.vyaw;
      cam.pitch = clamp(cam.pitch + cam.vpitch, -0.05, 1.35);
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
  for (let i = 0; i < Math.min(time, 60) * 60; i++) fish.step(1 / 60);
  // ?stir: a moment in, a spoon goes round for a few seconds, to see the water take it up
  let spoon = params.has('stir') ? -1.5 : 99;

  function update(dt: number) {
    time += dt;
    held += dt;
    if (spoon < 2.5) {
      spoon += dt;
      const a = spoon * 5;
      if (spoon > 0) for (const y of [0.45, 0.75, 1.05]) water.stir(Math.cos(a) * 0.22, y, Math.sin(a) * 0.22, -Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5, 0.2, 8, dt);
    }
    fish.step(dt);
    if (pointers.size === 0) {
      // let go: it coasts, then the slow turn takes over
      cam.yaw += cam.vyaw;
      cam.pitch = clamp(cam.pitch + cam.vpitch, -0.05, 1.35);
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
    const aspect = w / h;
    // a narrow screen steps back until the cup fits across
    const dist = cam.dist * Math.max(1, 0.52 / aspect);
    const cp = Math.cos(cam.pitch);
    const pos: Vec3 = [
      TARGET[0] + Math.sin(cam.yaw) * cp * dist,
      TARGET[1] + Math.sin(cam.pitch) * dist,
      TARGET[2] + Math.cos(cam.yaw) * cp * dist,
    ];
    if (pos[1] < 0.06 && !STUDY) pos[1] = 0.06;
    const fwd = norm(sub(TARGET, pos));
    const right = norm(cross(fwd, [0, 1, 0]));
    const up = cross(right, fwd);
    uniforms.set([w, h, time, FOV_TAN], 0);
    uniforms.set(pos, 4);
    uniforms[7] = STUDY_MILFOIL ? 3 : STUDY_SLICK ? 2 : STUDY ? 1 : 0;
    uniforms[11] = Number(params.get('seed') ?? 1);
    uniforms.set(right, 8);
    uniforms.set(up, 12);
    uniforms.set(fwd, 16);
    fish.write(uniforms, 20);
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
