import type { Scene, WebGLRenderer } from 'three';

// Capture the live scene without changing playback or warming up a second scene.
export function towerProfile(renderer: WebGLRenderer, scene: Scene, settings: () => string) {
  const copy = document.querySelector<HTMLButtonElement>('#copy-stats')!;
  let report = '';
  let feedback: number;
  copy.onclick = async () => {
    const text = report;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Local Wi-Fi previews often run over HTTP without the Clipboard API.
      const field = document.createElement('textarea');
      field.value = text;
      field.readOnly = true;
      field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
      document.body.append(field);
      field.focus();
      field.select();
      field.setSelectionRange(0, text.length);
      let copied = false;
      try { copied = document.execCommand('copy'); } catch { /* Manual copy below. */ }
      field.remove();
      if (!copied) {
        window.prompt('Copy profile values', text);
        return;
      }
    }
    copy.blur();
    copy.classList.add('copied');
    clearTimeout(feedback);
    feedback = window.setTimeout(() => copy.classList.remove('copied'), 1400);
  };
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const pending: WebGLQuery[] = [];
  let active: WebGLQuery | null = null;
  let frames: number[] = [], gpu: number[] = [];
  let last = 0, start = 0, clock = 0;
  const totals = new Map<string, number>();
  let warmup = 16;
  let minBuffer = Infinity;
  function reset() {
    copy.disabled = true;
    frames = []; gpu = []; totals.clear(); last = 0; minBuffer = Infinity;
    for (const q of pending) gl.deleteQuery(q);
    pending.length = 0;
  }
  document.addEventListener('visibilitychange', reset);
  const submit = renderer.renderBufferDirect;
  // Count actual draws on the reporting frame only. Shadow draws take
  // precedence so each call contributes to exactly one category.
  let sampling = false, inShadow = false;
  const counts = { Folding: 0, Settled: 0, Shadow: 0, Other: 0 };
  const counted: typeof submit = (camera, scene, geometry, material, object, group) => {
    const before = renderer.info.render.calls;
    submit.call(renderer, camera, scene, geometry, material, object, group);
    const tag: unknown = object.userData.drawGroup;
    const key = inShadow ? 'Shadow' : tag === 'Folding' || tag === 'Settled' ? tag : 'Other';
    counts[key] += renderer.info.render.calls - before;
  };
  renderer.info.autoReset = false;
  function mark(label: string) {
    const now = performance.now();
    totals.set(label, (totals.get(label) ?? 0) + now - clock);
    clock = now;
  }
  // Three calls this after updating world matrices. Time list building
  // separately from the shadow pass and the remaining WebGL submission.
  scene.onBeforeRender = () => mark('Matrices');
  const shadows = renderer.shadowMap.render.bind(renderer.shadowMap);
  renderer.shadowMap.render = (...args) => {
    mark('Lists');
    inShadow = true;
    shadows(...args);
    inShadow = false;
    mark('Shadow');
  };
  return {
    mark,
    begin(timestamp: number) {
      renderer.info.reset();
      clock = performance.now();
      if (!last) start = timestamp;
      else frames.push(timestamp - last);
      last = timestamp;
      sampling = last - start >= 750 && frames.length > 0;
      if (sampling) counts.Folding = counts.Settled = counts.Shadow = counts.Other = 0;
      renderer.renderBufferDirect = sampling ? counted : submit;
    },
    render() {
      mark('Cull');
      if (warmup || !timer) return;
      const disjoint = gl.getParameter(timer.GPU_DISJOINT_EXT);
      while (pending.length && (disjoint || gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE))) {
        const q = pending.shift()!;
        if (!disjoint) gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(q);
      }
      active = pending.length < 8 ? gl.createQuery() : null;
      if (active) gl.beginQuery(timer.TIME_ELAPSED_EXT, active);
      mark('Timer');
    },
    end(countHouses: () => number, buffer = Infinity) {
      if (warmup) {
        if (--warmup === 0) reset();
        return;
      }
      minBuffer = Math.min(minBuffer, buffer);
      mark('Render');
      if (active) {
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        pending.push(active);
        active = null;
      }
      if (timer) mark('Timer');
      if (!sampling) return;
      const { calls, triangles } = renderer.info.render;
      const ms = (last - start) / frames.length;
      const avg = (n: number) => (n / (frames.length + 1)).toFixed(1);
      const p95 = frames.sort((a,b) => a-b)[Math.ceil(frames.length * .95)-1];
      const stats = [
        'In frame ' + countHouses() + ' houses' +
          (Number.isFinite(minBuffer) ? ' · Worker min ' + minBuffer.toFixed(2) + ' s ahead' : ''),
        Math.round(1000 / ms) + ' fps   ' + ms.toFixed(1) + ' ms   p95 ' + p95.toFixed(1) + ' ms',
        'Main ' + avg([...totals.values()].reduce((a,b) => a+b, 0)) + ' ms   GPU ' +
          (gpu.length ? (gpu.reduce((a,b) => a+b) / gpu.length).toFixed(1) + ' ms' : 'n/a'),
        [...totals].map(([key,v]) => key + '\u00a0' + avg(v)).join('  '),
        calls + ' draws   ' + (triangles / 1e6).toFixed(2) + 'M tris   ' + renderer.getPixelRatio().toFixed(1) + 'x',
        Object.entries(counts).map(([name,n]) => name + '\u00a0' + n).join('  '),
      ].join('\n');
      // Keep settings and measurements from the same completed sample.
      report = [settings(), stats.replace(/\u00a0/g, ' '),
        'Canvas ' + gl.canvas.width + '×' + gl.canvas.height].join('\n');
      copy.disabled = false;
      frames = []; gpu = []; totals.clear(); last = 0; minBuffer = Infinity;
    },
  };
}

// Keep a running deadline so fractional refresh intervals and timestamp
// rounding don't make a 60 Hz display accidentally skip every other frame.
export function framePacer(fps: number) {
  const interval = 1000 / fps;
  let next = -Infinity;
  return (now: number) => {
    if (now + 1 < next) return false;
    next = (now - next >= interval ? now : next) + interval;
    return true;
  };
}
