import sceneWgsl from './scene.wgsl?raw';
import postWgsl from './post.wgsl?raw';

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
const TARGET: Vec3 = [0, 1.12, 0];
const cam = {
  yaw: Number(params.get('yaw') ?? 0.35),
  pitch: Number(params.get('pitch') ?? 0.2),
  dist: Number(params.get('dist') ?? 5.8),
  vyaw: 0,
  vpitch: 0,
  spin: params.has('still') ? 0 : 1, // the slow turn when nobody holds it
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
  const uniforms = new Float32Array(20);
  const ubo = device.createBuffer({ size: uniforms.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const sceneModule = device.createShaderModule({ code: sceneWgsl });
  const scenePipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module: sceneModule, entryPoint: 'vs' },
    fragment: { module: sceneModule, entryPoint: 'fs', targets: [{ format: HDR }] },
    primitive: { topology: 'triangle-list' },
  });
  const sceneBind = device.createBindGroup({
    layout: scenePipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: ubo } }],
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

  function update(dt: number) {
    time += dt;
    held += dt;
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
    if (pos[1] < 0.06) pos[1] = 0.06;
    const fwd = norm(sub(TARGET, pos));
    const right = norm(cross(fwd, [0, 1, 0]));
    const up = cross(right, fwd);
    uniforms.set([w, h, time, FOV_TAN], 0);
    uniforms.set(pos, 4);
    uniforms.set(right, 8);
    uniforms.set(up, 12);
    uniforms.set(fwd, 16);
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

  let last = performance.now();
  function tick(now: number) {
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
