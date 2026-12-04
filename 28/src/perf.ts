// Dev only: ?perf, on the device itself (a phone has no timer on its chip and no profiler at hand): what each part of
// the hive costs. The bees' own step timed alone; then the picture drawn and waited for, held still at one view, whole
// and with each part left out in turn, the lens's blurs off, and at three quarters of the pixels. A table in the corner,
// the ms each saves against the whole. Nothing here is in a build.
import type * as THREE from 'three';

type Bee = {
  pause(on?: boolean): void;
  view(eye: number[], at: number[]): void;
  bench(n?: number): { ms: number; calls: number; triangles: number };
  think(n?: number): number;
  hive(): { group: THREE.Group; count: number; profile(n: number, withPose: boolean): Record<string, number> } | undefined;
  tune: { dof: number; look: number; ssao: number };
  scale(dpr: number): number;
};

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function perf() {
  const out = document.createElement('div');
  out.className = 'fps';
  out.style.top = '120px';
  out.style.maxWidth = 'calc(100vw - 48px)';
  document.body.append(out);
  const bee = (window as unknown as { bee: Bee }).bee;
  const say = (text: string) => (out.textContent = text);
  // first, the engine alone: a tight loop of sums and roots (no page in it). An M2 in Chrome or WebKit does it in a
  // few ms; a phone ten or twenty times slower at it runs its script without a jit
  const loop = () => {
    const t0 = performance.now();
    let x = 0;
    for (let i = 1; i < 2e7; i++) x += Math.sqrt(i) * 1e-9;
    return [performance.now() - t0, x] as const;
  };
  loop();
  const jit = Math.min(loop()[0], loop()[0], loop()[0]);
  say(`perf: loop ${jit.toFixed(0)} ms · waiting for the hive…`);
  while (!bee.hive()) await wait(200);
  await wait(4000);
  const hive = bee.hive()!, scene = hive.group.parent!;
  const rows: string[] = [`loop (engine alone) ${jit.toFixed(0)} ms · ${/(OS [\d_]+|Mac OS X [\d_.]+)/.exec(navigator.userAgent)?.[0] ?? ''}`];
  const show = () => say(['perf (ms a frame, drawn and waited for)', ...rows].join('\n'));
  const EYE = [0, 6, 30], AT = [0, 0, 0];
  // the median of a few runs, the view set again before each (the camera's own moves go on between them)
  const draw = async () => {
    const runs: number[] = [];
    let last = { ms: 0, calls: 0, triangles: 0 };
    for (let k = 0; k < 5; k++) {
      bee.view(EYE, AT);
      last = bee.bench(12);
      runs.push(last.ms);
      await wait(30);
    }
    runs.sort((a, b) => a - b);
    return { ms: runs[2], tris: last.triangles, calls: last.calls };
  };
  const step = bee.think(20);
  rows.push(`step (${hive.count} bees, no drawing) ${step.toFixed(1)}`);
  // its parts, summed over many steps (a phone's timer is coarse), with the pose and without
  const parts = (r: Record<string, number>) => Object.entries(r).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' · ');
  rows.push(`  ${parts(hive.profile(30, true))}`);
  show();
  await wait(50);
  rows.push(`  no pose: ${parts(hive.profile(30, false))}`);
  show();
  bee.pause(true);
  const all = await draw();
  rows.push(`draw all ${all.ms.toFixed(1)} · ${(all.tris / 1e6).toFixed(2)}M tris · ${all.calls} calls`);
  show();
  const without = async (name: string, hide: () => () => void) => {
    const back = hide();
    const r = await draw();
    back();
    rows.push(`  -${name} ${r.ms.toFixed(1)} (${(r.ms - all.ms).toFixed(1)}) ${(r.tris / 1e6).toFixed(2)}M`);
    show();
  };
  // the parts, by what they are (the meadow, the lawn, the crowd's bodies, wings, eyes, their coats' shells...)
  const kinds = new Map<string, THREE.Object3D[]>();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !o.visible) return;
    const key = o.parent?.name === 'flowers' ? 'meadow' : o.name || (Array.isArray(m.material) ? 'mesh' : m.material.type.replace('Material', '').toLowerCase());
    if (!kinds.has(key)) kinds.set(key, []);
    kinds.get(key)!.push(o);
  });
  for (const [key, list] of kinds) {
    await without(`${key} (${list.length})`, () => {
      list.forEach((o) => (o.visible = false));
      return () => list.forEach((o) => (o.visible = true));
    });
  }
  const t = bee.tune;
  await without('depth of field', () => { const was = t.dof; t.dof = 0; return () => (t.dof = was); });
  await without('grade, bloom', () => { const was = t.look; t.look = 0; return () => (t.look = was); });
  await without('at 0.75 px', () => { const was = bee.scale(0.75); return () => bee.scale(was); });
  await without('at 0.5 px', () => { const was = bee.scale(0.5); return () => bee.scale(was); });
  bee.pause(false);
  rows.push('done');
  show();
}
