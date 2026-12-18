// ?debug: a workbench round the garden, as a design tool has it: the page's own titles, keys and timeline put
// away, the garden between two panels.
//
// On the left, the whole: the map (the garden from above, each kind in its colour, you the arrow, a click to go
// there), the kinds (kinds.ts) to pick one and to hide any, then what holds for all of them: the traces of the
// brush (stroke.frag.glsl: each mark, the line it ran, each thing, each kind), the smudge pass (smudge.ts), the
// paint (stroke.vert.glsl), the wind, and the music (music.ts, ambience.ts: who plays what at what pitch, the
// levels, a note alone on any instrument, what it plays now).
//
// On the right, the kind picked (from the list, or Alt-click in the garden: the eyedropper): its brush (length,
// width, curl, wet edges, lumps), its colour (hue, saturation, value), its wind (how much, how fast, the sway,
// with the wind or along itself) and what the smudge pass does to it (reach, amount, relief). Picked, the rest
// of the garden goes grey (Solo). What is changed is kept in this browser; a double click on a name puts it
// back. Copy puts everything on the clipboard as JSON, to bake in as defaults. ⌘\ (Ctrl+\) hides the panels.

import { applyKinds, KIND, KINDS, type KindTune, type KindUniforms, type MixLayer } from './kinds';
import { INSTRUMENTS, type createMusic } from './music';

type U = { value: number };
const NOTE = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const noteName = (key: number) => `${NOTE[((key % 12) + 12) % 12]}${Math.floor(key / 12) - 1}`;
export interface DebugTargets {
  music: ReturnType<typeof createMusic> | null;
  wet: { on: boolean; from: number; to: number; amount: number };
  smudge: { uFill: U; uTol: U; uBump: U; uLumps: U };
  paint: { uSize: U; uNear: U; uSway: U; uTrace: U; uLumpAmount: U };
  stir: { uStirAmount: U; uStirSpeed: U; uStirWave: U; uStirCount: U };
  wind: { always: number; stepIn: number; scramble: number };
  wetness: number;
  year: number;
  lens: number | null;
  info: () => { ms: number; ratio: number; strokes: number };
  /** each kind's numbers, as the shaders have them (kinds.ts) */
  kinds: KindUniforms;
  /** the kind under a point on the screen, −1 none (the eyedropper) */
  kindAt: (clientX: number, clientY: number) => number;
  /** the garden's frame has changed size (the panels in or out) */
  layout: () => void;
  /** the garden from above: a dot per stroke sampled (x, z, kind), where you are, and a way there */
  map: { dots: Float32Array | null; pose: () => { x: number; z: number; yaw: number; pitch: number; rise: number }; go: (x: number, z: number) => void };
}

const LEFT = 264, RIGHT = 288;
const CSS = `
body.debugging .plate, body.debugging .keymap, body.debugging .dock, body.debugging .tube { display: none !important; }
body.debugging > canvas#c { margin-left: ${LEFT}px; width: calc(100vw - ${LEFT + RIGHT}px); }
body.debugging .snd { right: ${RIGHT + 16}px !important; }
body.debugging .preview { right: ${RIGHT + 16}px; width: 96px; pointer-events: auto; cursor: zoom-in; transition: opacity 0.5s, width 0.25s; }
body.debugging .preview figcaption { display: none; }
body.debugging .preview.none { pointer-events: none; }
body.debugging .preview.big { width: min(70vh, calc((100vw - ${LEFT + RIGHT}px) * 0.55)); cursor: zoom-out; }
body.debugging.panels-off .preview { right: max(24px, env(safe-area-inset-right)); }
body.debugging.panels-off > canvas#c { margin-left: 0; width: 100vw; }
body.debugging.panels-off .snd { right: max(24px, env(safe-area-inset-right)) !important; }
body.panels-off .debug { display: none; }
body.dropper > canvas#c { cursor: crosshair; }
.debug { position: fixed; z-index: 5; top: 0; bottom: 0; overflow: auto; overscroll-behavior: contain; box-sizing: border-box;
  background: #151614; color: #f4f4f2; font: 500 11px/1.3 Inter, "Helvetica Neue", Helvetica, Arial, sans-serif; user-select: none; -webkit-user-select: none; }
.debug.left { left: 0; width: ${LEFT}px; box-shadow: inset -1px 0 0 rgba(244, 244, 242, 0.12); }
.debug.right { right: 0; width: ${RIGHT}px; box-shadow: inset 1px 0 0 rgba(244, 244, 242, 0.12); }
.debug header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 6px; padding: 10px 12px; background: #151614;
  box-shadow: inset 0 -1px 0 rgba(244, 244, 242, 0.12); font-weight: 700; }
.debug header span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.debug header i { width: 10px; height: 10px; border-radius: 2px; flex: none; }
.debug .pad { padding: 8px 12px; }
.debug section { box-shadow: inset 0 -1px 0 rgba(244, 244, 242, 0.08); }
.debug section > h4 { display: flex; align-items: center; gap: 6px; margin: 0; padding: 9px 12px; font-size: 10px; letter-spacing: 0.1em;
  text-transform: uppercase; opacity: 0.75; cursor: pointer; }
.debug section > h4::before { content: '▸'; font-size: 9px; transition: transform 0.15s; }
.debug section.open > h4::before { transform: rotate(90deg); }
.debug section > div { display: none; padding: 0 12px 10px; }
.debug section.open > div { display: block; }
.debug button { padding: 4px 7px; border: 0; border-radius: 5px; background: rgba(244, 244, 242, 0.1); color: inherit; font: inherit; cursor: pointer; }
.debug button:hover { background: rgba(244, 244, 242, 0.2); }
.debug button.on { background: rgba(226, 176, 74, 0.35); box-shadow: inset 0 0 0 1px #e2b04a; }
.debug label { display: grid; grid-template-columns: 84px 1fr 38px; align-items: center; gap: 6px; margin: 3px 0; }
.debug label > span { cursor: default; }
.debug label.changed > span { color: #e2b04a; }
.debug input[type=color] { width: 44px; height: 18px; padding: 0; border: 1px solid #3a3c38; border-radius: 3px; background: none; cursor: pointer; }
.debug .layer { margin-top: 6px; padding-top: 6px; border-top: 1px solid #262824; }
.debug .layer > i { display: block; font-style: normal; opacity: 0.55; margin-bottom: 2px; }
.debug .layer.off > label:not(:first-of-type):not(.share) { opacity: 0.45; }
.debug label.check { display: flex; gap: 6px; }
.debug input[type=range] { width: 100%; accent-color: #e2b04a; }
.debug select { grid-column: 2 / 4; background: rgba(244, 244, 242, 0.1); color: inherit; border: 0; border-radius: 5px; padding: 3px; font: inherit; }
.debug output { text-align: right; opacity: 0.7; font-variant-numeric: tabular-nums; }
.debug .info { padding: 10px 12px; opacity: 0.55; font-variant-numeric: tabular-nums; }
.debug .pings { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0 4px; }
.debug .heard { margin-top: 6px; font-variant-numeric: tabular-nums; min-height: 120px; }
.debug .heard p { margin: 0 0 4px; opacity: 0.6; }
.debug .heard div { display: grid; grid-template-columns: 62px 34px 54px 1fr; gap: 4px; opacity: 0.85; }
.debug .heard div:first-of-type { opacity: 1; color: #e2b04a; }
.debug .heard b { font-weight: 600; }
.debug .heard i { font-style: normal; opacity: 0.55; }
.debug .list { padding: 2px 6px 8px; }
.debug .list > div { display: grid; grid-template-columns: 10px 1fr 8px 22px; align-items: center; gap: 7px; padding: 3px 6px; border-radius: 5px; cursor: pointer; }
.debug .list > div:hover { background: rgba(244, 244, 242, 0.07); }
.debug .list > div.on { background: rgba(226, 176, 74, 0.22); box-shadow: inset 0 0 0 1px rgba(226, 176, 74, 0.7); }
.debug .list > div.hidden > span, .debug .list > div.hidden > i { opacity: 0.35; }
.debug .list i { width: 10px; height: 10px; border-radius: 2px; }
.debug .list b { width: 6px; height: 6px; border-radius: 50%; background: #e2b04a; visibility: hidden; }
.debug .list > div.changed b { visibility: visible; }
.debug .list button { padding: 1px 0; background: none; opacity: 0.55; font-size: 12px; line-height: 1; }
.debug .list button:hover { opacity: 1; background: none; }
.debug .list > div.hidden button { opacity: 1; color: #e2b04a; }
.debug .empty { padding: 14px 12px; opacity: 0.6; line-height: 1.5; }
.debug .map { position: relative; margin: 10px 12px 4px; }
.debug .map canvas { display: block; width: 100%; height: auto; aspect-ratio: 1; touch-action: auto; border-radius: 6px; background: #0e0f0d; cursor: crosshair; }
.debug .map canvas + canvas { position: absolute; inset: 0; height: 100%; pointer-events: none; background: none; }
.debug .row { display: flex; gap: 4px; margin: 4px 0; align-items: center; }
.debug .row.pad { margin: 0; padding-top: 0; }
.debug .where { flex: 1; text-align: right; opacity: 0.55; font-variant-numeric: tabular-nums; }
.clean .debug { display: none; }
`;

export function debugPanel(t: DebugTargets) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  document.body.classList.add('debugging');
  const add = <T extends HTMLElement = HTMLElement>(parent: HTMLElement, tag: string, props: object = {}): T => {
    const n = Object.assign(document.createElement(tag), props) as T;
    parent.append(n);
    return n;
  };
  const panel = (side: string) => {
    const p = add(document.body, 'div', { className: `debug ${side}` });
    // the panel's own: not a drag on the garden, not a key for the walk
    for (const ev of ['pointerdown', 'pointerup', 'keydown', 'wheel']) p.addEventListener(ev, (e) => e.stopPropagation());
    return p;
  };
  const left = panel('left');
  const right = panel('right');
  t.layout();
  const values: Record<string, unknown> = {};

  // which sections are open, kept
  const OPEN = 'portal-debug-open';
  let open: Record<string, boolean> = {};
  try { open = JSON.parse(localStorage.getItem(OPEN) ?? '{}'); } catch { /* no storage */ }
  const section = (parent: HTMLElement, title: string, opened: boolean) => {
    const s = add(parent, 'section');
    s.classList.toggle('open', open[title] ?? opened);
    add(s, 'h4', { textContent: title }).onclick = () => {
      open[title] = s.classList.toggle('open');
      try { localStorage.setItem(OPEN, JSON.stringify(open)); } catch { /* no storage */ }
    };
    return add(s, 'div');
  };

  const slider = (parent: HTMLElement, name: string, key: string, get: () => number, set: (v: number) => void, min: number, max: number, step: number) => {
    const row = add(parent, 'label');
    add(row, 'span', { textContent: name });
    const input = add<HTMLInputElement>(row, 'input', { type: 'range', min, max, step, value: String(get()) });
    const out = add<HTMLOutputElement>(row, 'output');
    const show = () => { out.textContent = (+input.value).toFixed(step >= 1 ? 0 : step < 0.01 ? 3 : 2); values[key] = +input.value; };
    input.oninput = () => { set(+input.value); show(); };
    show();
    return { row, input, show };
  };
  const check = (parent: HTMLElement, name: string, key: string, get: () => boolean, set: (v: boolean) => void) => {
    const row = add(parent, 'label', { className: 'check' });
    const input = add<HTMLInputElement>(row, 'input', { type: 'checkbox', checked: get() });
    add(row, 'span', { textContent: name });
    input.onchange = () => { set(input.checked); values[key] = input.checked; };
    values[key] = get();
    return input;
  };
  const choose = (parent: HTMLElement, name: string, key: string, options: string[], get: () => number, set: (v: number) => void) => {
    const row = add(parent, 'label');
    add(row, 'span', { textContent: name });
    const select = add<HTMLSelectElement>(row, 'select');
    options.forEach((o, i) => add(select, 'option', { value: String(i), textContent: o, selected: i === get() }));
    select.onchange = () => { set(+select.value); values[key] = options[+select.value]; };
    values[key] = options[get()];
  };

  // ---- left: the head, the map, the kinds, then all of them

  const head = add(left, 'header');
  add(head, 'span', { textContent: 'Debug' });
  const copy = add<HTMLButtonElement>(head, 'button', { textContent: 'Copy', title: 'Every value as JSON' });
  copy.onclick = () => {
    navigator.clipboard?.writeText(JSON.stringify(Object.fromEntries(Object.entries(values).filter(([key]) => !key.startsWith('kind.'))), null, 1)).catch(() => {});
    copy.textContent = 'Copied';
    setTimeout(() => { copy.textContent = 'Copy'; }, 1200);
  };
  add<HTMLButtonElement>(head, 'button', { textContent: '⌘\\', title: 'Hide the panels (⌘\\ or Ctrl+\\)', onclick: () => togglePanels() });
  // the painting, small and without its title; a click shows it big, to hold it against the garden
  document.querySelector<HTMLElement>('.preview')?.addEventListener('click', (e) => (e.currentTarget as HTMLElement).classList.toggle('big'));
  const togglePanels = () => { document.body.classList.toggle('panels-off'); t.layout(); };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Backslash' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); togglePanels(); }
  });

  // The kinds' numbers: the defaults (kinds.ts), what is changed kept in this browser
  const SAVED = 'portal-kinds';
  const DEFAULTS = KINDS.map((k) => ({ ...k.tune }));
  const DEFAULT_MIX = KINDS.map((k) => k.mix.map((l) => ({ ...l })));
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '{}') as Record<string, Partial<KindTune> & { mix?: Partial<MixLayer>[] }>;
    for (const k of KINDS) {
      const { mix, ...tune } = saved[k.name] ?? {};
      Object.assign(k.tune, tune);
      mix?.forEach((l, j) => k.mix[j] && Object.assign(k.mix[j], l));
    }
  } catch { /* no storage */ }
  const hidden = new Set<number>();
  /** what of a layer of the mix is changed from its default */
  const layerChanged = (i: number, j: number) => Object.fromEntries(Object.entries(KINDS[i].mix[j]).filter(([key, v]) => v !== DEFAULT_MIX[i][j][key as keyof MixLayer]));
  /** what of a kind is changed: its numbers, and its mix if any of it is (a layer a part, {} for one as it was) */
  const changedOf = (i: number) => {
    const d: Record<string, unknown> = Object.fromEntries(Object.entries(KINDS[i].tune).filter(([key, v]) => v !== DEFAULTS[i][key as keyof KindTune]));
    const mix = KINDS[i].mix.map((_, j) => layerChanged(i, j));
    if (mix.some((l) => Object.keys(l).length)) d.mix = mix;
    return d;
  };
  const changed = () => Object.fromEntries(KINDS.flatMap((k, i) => {
    const d = changedOf(i);
    return Object.keys(d).length ? [[k.name, d]] : [];
  }));
  const save = () => {
    applyKinds(t.kinds, hidden);
    values.kinds = changed();
    try { localStorage.setItem(SAVED, JSON.stringify(changed())); } catch { /* no storage */ }
    rows.forEach((r, i) => {
      r.classList.toggle('changed', Object.keys(changedOf(i)).length > 0);
      r.classList.toggle('hidden', hidden.has(i));
    });
  };

  // The map: the garden from above, x to the right and z down (his eye looks up it), each kind in its colour
  // (the one picked bright, the rest faint, the hidden left out). You are the arrow. Click to go there.
  const mapBox = add(left, 'div', { className: 'map' });
  const base = add<HTMLCanvasElement>(mapBox, 'canvas', { width: 480, height: 480 });
  const over = add<HTMLCanvasElement>(mapBox, 'canvas', { width: 480, height: 480 });
  let near = false;
  const mapRow = add(left, 'div', { className: 'row pad' });
  const zoom = add<HTMLButtonElement>(mapRow, 'button', { textContent: 'Round me', onclick: () => { near = !near; zoom.textContent = near ? 'Whole garden' : 'Round me'; drawMap(); } });
  const where = add(mapRow, 'span', { className: 'where' });
  // where you are and where you look, as ?at= takes it (x, z, yaw, pitch, how high you fly)
  const here = add<HTMLButtonElement>(mapRow, 'button', { textContent: '⧉', title: 'Copy where you are and where you look, as ?at=' });
  here.onclick = () => {
    const p = t.map.pose();
    navigator.clipboard?.writeText(`at=${[p.x, p.z, p.yaw, p.pitch, p.rise].map((v) => +v.toFixed(2)).join(',')}`).catch(() => {});
    here.textContent = '✓';
    setTimeout(() => { here.textContent = '⧉'; }, 1200);
  };
  const dots = t.map.dots;
  // the bounds of the garden, square: most of its strokes (the house and the far trees would make the rest small)
  let bx0 = -60, bz0 = -40, size = 150;
  if (dots) {
    const xs: number[] = [], zs: number[] = [];
    for (let i = 0; i < dots.length; i += 3) {
      if (dots[i + 2] === KIND.sky || dots[i + 2] === KIND.house) continue;
      xs.push(dots[i]); zs.push(dots[i + 1]);
    }
    const q = (a: number[], f: number) => a.sort((m, n) => m - n)[Math.floor(f * (a.length - 1))];
    const x0 = q(xs, 0.01), x1 = q(xs, 0.99), z0 = q(zs, 0.01), z1 = q(zs, 0.99);
    size = Math.max(x1 - x0, z1 - z0) + 8;
    bx0 = (x0 + x1) / 2 - size / 2; bz0 = (z0 + z1) / 2 - size / 2;
  }
  let view = { x0: bx0, z0: bz0, size };
  const W = base.width;
  const toPx = (x: number, z: number) => [((x - view.x0) / view.size) * W, ((z - view.z0) / view.size) * W];
  function drawMap() {
    if (near) { const p = t.map.pose(); view = { x0: p.x - 20, z0: p.z - 20, size: 40 }; } else view = { x0: bx0, z0: bz0, size };
    const c = base.getContext('2d')!;
    c.clearRect(0, 0, W, W);
    if (!dots) return;
    const lit = picked;
    const dot = near ? 3 : 2;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < dots.length; i += 3) {
        const k = dots[i + 2], mine = lit < 0 || k === lit;
        if (hidden.has(k) || (pass === 1) !== (mine && lit >= 0)) continue; // (the picked kind drawn last, over the rest)
        const [px, pz] = toPx(dots[i], dots[i + 1]);
        if (px < 0 || pz < 0 || px > W || pz > W) continue;
        c.globalAlpha = mine ? 0.9 : 0.12;
        c.fillStyle = KINDS[k]?.colour ?? '#888';
        c.fillRect(px - dot / 2, pz - dot / 2, dot, dot);
      }
    }
    c.globalAlpha = 1;
  }
  base.addEventListener('click', (e) => {
    const r = base.getBoundingClientRect();
    const x = view.x0 + ((e.clientX - r.left) / r.width) * view.size, z = view.z0 + ((e.clientY - r.top) / r.height) * view.size;
    t.map.go(x, z);
    if (near) drawMap();
  });
  let lastNear = { x: 0, z: 0 };
  setInterval(() => {
    const p = t.map.pose();
    if (near && Math.hypot(p.x - lastNear.x, p.z - lastNear.z) > 4) { lastNear = { x: p.x, z: p.z }; drawMap(); }
    const c = over.getContext('2d')!;
    c.clearRect(0, 0, W, W);
    const [px, pz] = toPx(p.x, p.z);
    // looking: yaw 0 is −z (up the map), turning left is toward −x
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    c.fillStyle = '#e2b04a';
    c.strokeStyle = '#0b0b0d';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(px + fx * 12, pz + fz * 12);
    c.lineTo(px - fx * 5 + fz * 6, pz - fz * 5 - fx * 6);
    c.lineTo(px - fx * 5 - fz * 6, pz - fz * 5 + fx * 6);
    c.closePath();
    c.fill();
    c.stroke();
    where.textContent = `x ${p.x.toFixed(1)}  z ${p.z.toFixed(1)}`;
  }, 150);

  // the kinds: a row each, its colour, a dot when it is changed, an eye to hide it
  const kindsBox = section(left, 'Kinds', true);
  kindsBox.className = 'list';
  const showAll = add<HTMLButtonElement>(kindsBox, 'button', { textContent: 'Show all', style: 'margin:0 0 4px 6px;opacity:.8;font-size:10px' });
  showAll.onclick = () => { hidden.clear(); save(); drawMap(); };
  const rows = KINDS.map((k, i) => {
    const r = add(kindsBox, 'div', { title: k.name });
    add(r, 'i', { style: `background:${k.colour}` });
    add(r, 'span', { textContent: k.name });
    add(r, 'b', { title: 'Changed' });
    const eye = add<HTMLButtonElement>(r, 'button', { textContent: '◉', title: 'Hide / show (Alt: only this one)' });
    eye.onclick = (e) => {
      e.stopPropagation();
      if (e.altKey) { hidden.clear(); KINDS.forEach((_, j) => j !== i && hidden.add(j)); } // (this one alone)
      else if (hidden.has(i)) hidden.delete(i);
      else hidden.add(i);
      eye.textContent = hidden.has(i) ? '◌' : '◉';
      rows.forEach((rr, j) => ((rr.querySelector('button') as HTMLButtonElement).textContent = hidden.has(j) ? '◌' : '◉'));
      save();
      drawMap();
    };
    r.onclick = () => pick(picked === i ? -1 : i);
    return r;
  });

  const all = section(left, 'Traces', true);
  choose(all, 'Show', 'traces', ['The paint', 'Each mark', 'Where it ran', 'Each thing', 'Each kind'], () => t.paint.uTrace.value, (v) => (t.paint.uTrace.value = v));

  const sm = section(left, 'Smudge (all)', false);
  check(sm, 'Smudge pass', 'smudge.on', () => t.wet.on, (v) => (t.wet.on = v));
  slider(sm, 'Radius 1899', 'smudge.from', () => t.wet.from * 100, (v) => (t.wet.from = v / 100), 0, 10, 0.1);
  slider(sm, 'Radius 1922', 'smudge.to', () => t.wet.to * 100, (v) => (t.wet.to = v / 100), 0, 15, 0.1);
  slider(sm, 'Amount', 'smudge.amount', () => t.wet.amount, (v) => (t.wet.amount = v), 0, 1, 0.01);
  slider(sm, 'Depth tol.', 'smudge.tol', () => t.smudge.uTol.value, (v) => (t.smudge.uTol.value = v), 0.01, 0.6, 0.01);
  slider(sm, 'Bump', 'smudge.bump', () => t.smudge.uBump.value, (v) => (t.smudge.uBump.value = v), 0, 10, 0.1);
  slider(sm, 'Lump amount', 'lumps.amount', () => t.paint.uLumpAmount.value, (v) => (t.paint.uLumpAmount.value = v), 0, 1, 0.01);
  slider(sm, 'Lump height', 'lumps.height', () => t.smudge.uLumps.value, (v) => (t.smudge.uLumps.value = v), 0, 10, 0.1);
  check(sm, 'Fill the gaps', 'smudge.fill', () => t.smudge.uFill.value > 0.5, (v) => (t.smudge.uFill.value = v ? 1 : 0));

  const pa = section(left, 'Paint (all)', false);
  slider(pa, 'Wet', 'paint.wet', () => t.wetness, (v) => (t.wetness = v), 0, 2, 0.01);
  slider(pa, 'Year + ', 'paint.year', () => t.year, (v) => (t.year = v), 0, 1, 0.01);
  slider(pa, 'Lens (−1 auto)', 'paint.lens', () => t.lens ?? -0.01, (v) => (t.lens = v < 0 ? null : v), -0.01, 1, 0.01);
  slider(pa, 'Stroke size', 'paint.size', () => t.paint.uSize.value, (v) => (t.paint.uSize.value = v), 0.3, 2, 0.01);
  slider(pa, 'Near cap', 'paint.near', () => t.paint.uNear.value, (v) => (t.paint.uNear.value = v), 0.05, 1, 0.01);
  slider(pa, 'Sway', 'paint.sway', () => t.paint.uSway.value, (v) => (t.paint.uSway.value = v), 0, 3, 0.01);

  const wi = section(left, 'Wind (all)', false);
  // (the wind in the green: always this much, and this much more as you step in)
  slider(wi, 'Always', 'wind.always', () => t.wind.always, (v) => (t.wind.always = v), 0, 2, 0.01);
  slider(wi, 'Step in +', 'wind.stepIn', () => t.wind.stepIn, (v) => (t.wind.stepIn = v), 0, 3, 0.01);
  slider(wi, 'Scramble', 'wind.scramble', () => t.wind.scramble, (v) => (t.wind.scramble = v), 0, 1, 0.01); // (everything, as you pass)
  slider(wi, 'Amount', 'stir.amount', () => t.stir.uStirAmount.value, (v) => (t.stir.uStirAmount.value = v), 0, 1, 0.01);
  slider(wi, 'Speed', 'stir.speed', () => t.stir.uStirSpeed.value, (v) => (t.stir.uStirSpeed.value = v), 0, 4, 0.05);
  slider(wi, 'Wave', 'stir.wave', () => t.stir.uStirWave.value, (v) => (t.stir.uStirWave.value = v), 0, 1, 0.01);
  slider(wi, 'Count', 'stir.count', () => t.stir.uStirCount.value, (v) => (t.stir.uStirCount.value = v), 0, 1, 0.01);

  // Music (music.ts): who plays each part and at what pitch, each instrument's level and ring, the years it
  // plays at, a note on any one of them alone, and what it is playing now
  if (t.music) {
    const m = t.music;
    const k = m.tweak;
    const mu = section(left, 'Music', false);
    const who = ['Ensemble', ...INSTRUMENTS.map((i) => i[0].toUpperCase() + i.slice(1))];
    (['Tune', 'Chords', 'Bass'] as const).forEach((part, r) => {
      choose(mu, part, `music.inst.${part.toLowerCase()}`, who, () => (k.inst[r] ? INSTRUMENTS.indexOf(k.inst[r]!) + 1 : 0), (v) => (k.inst[r] = v ? INSTRUMENTS[v - 1] : null));
    });
    slider(mu, 'Bowed', 'music.bowed', () => k.bowed, (v) => (k.bowed = v), 0, 1, 0.01);
    slider(mu, 'Transpose', 'music.transpose', () => k.transpose, (v) => (k.transpose = v), -24, 12, 1);
    (['Tune', 'Chords', 'Bass'] as const).forEach((part, r) => {
      slider(mu, `${part} oct.`, `music.octave.${part.toLowerCase()}`, () => k.octave[r], (v) => (k.octave[r] = v), -2, 2, 1);
    });
    for (const i of INSTRUMENTS) slider(mu, `${i[0].toUpperCase() + i.slice(1)} level`, `music.gain.${i}`, () => k.gain[i], (v) => (k.gain[i] = v), 0, 2, 0.01);
    slider(mu, 'Ring ×', 'music.ring', () => k.ring, (v) => (k.ring = v), 0.2, 3, 0.01);
    slider(mu, 'Odd ×', 'music.odd', () => k.odd, (v) => (k.odd = v), 0, 4, 0.05);
    slider(mu, 'Gymnopédie', 'music.level', () => k.music, (v) => (k.music = v), 0, 2, 0.01);
    slider(mu, 'Rest ×', 'music.rest', () => k.rest, (v) => (k.rest = v), 0, 3, 0.01);
    for (const part of ['wind', 'water', 'birds', 'chimes', 'bees'] as const) {
      slider(mu, part[0].toUpperCase() + part.slice(1), `garden.${part}`, () => k.amb[part], (v) => (k.amb[part] = v), 0, 3, 0.01);
    }
    slider(mu, 'Years (−1 here)', 'music.dark', () => k.dark ?? -0.01, (v) => { k.dark = v < 0 ? null : v; m.refresh(); }, -0.01, 1, 0.01);

    // a note alone: which, and on what
    let ping = 72;
    const row = add(mu, 'label');
    add(row, 'span', { textContent: 'Ping note' });
    const input = add<HTMLInputElement>(row, 'input', { type: 'range', min: 36, max: 96, step: 1, value: String(ping) });
    const out = add<HTMLOutputElement>(row, 'output', { textContent: noteName(ping) });
    input.oninput = () => { ping = +input.value; out.textContent = noteName(ping); };
    const pings = add(mu, 'div', { className: 'pings' });
    for (const [label, inst, bowed] of [['Glass', 'glass', false], ['Bowed', 'glass', true], ['Bell', 'bell', false], ['Marimba', 'marimba', false], ['Piano', 'piano', false]] as const) {
      add<HTMLButtonElement>(pings, 'button', { textContent: label, onclick: () => m.ping(inst, ping, bowed) });
    }
    const play = add<HTMLButtonElement>(pings, 'button', { textContent: m.on ? 'Stop' : 'Play', onclick: () => { m.toggle(); play.textContent = m.on ? 'Stop' : 'Play'; } });

    // what it plays now: the piece, the years, and the last notes, newest on top
    const now = add(mu, 'div', { className: 'heard' });
    setInterval(() => {
      if (!mu.parentElement!.classList.contains('open')) return;
      const s = m.state();
      play.textContent = m.on ? 'Stop' : 'Play';
      const lines = s.heard.slice(-8).reverse().filter((h) => h.at <= s.time + 0.05).map((h) =>
        `<div><b>${h.inst}${h.bowed ? ' ~' : ''}</b><span>${noteName(h.key)}</span><span>${Math.round(h.hz)} Hz</span><i>${['tune', 'chord', 'bass'][h.role]}</i></div>`);
      now.innerHTML = `<p>${s.piece || '—'} · years ${s.dark.toFixed(2)} · near ${s.presence.toFixed(2)} · gust ${s.gust.toFixed(2)} · from the pond ${s.away.toFixed(2)}</p>${lines.join('')}`;
    }, 150);
  }

  const info = add(left, 'div', { className: 'info' });
  setInterval(() => {
    const i = t.info();
    info.textContent = `${i.ms.toFixed(1)} ms · ratio ${i.ratio.toFixed(2)} · ${(i.strokes / 1e6).toFixed(2)} M strokes`;
  }, 500);

  // ---- right: the kind picked

  const rHead = add(right, 'header');
  const swatch = add(rHead, 'i');
  const title = add(rHead, 'span');
  const dropper = add<HTMLButtonElement>(rHead, 'button', { textContent: 'Pick', title: 'Eyedropper: click in the garden (or Alt-click any time)' });
  let dropping = false;
  const setDropping = (on: boolean) => { dropping = on; dropper.classList.toggle('on', on); document.body.classList.toggle('dropper', on); };
  dropper.onclick = () => setDropping(!dropping);
  const props = add(right, 'div');

  // the eyedropper: Alt-click in the garden, or Pick then a click. Ahead of the drag that looks round.
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  canvas.addEventListener('pointerdown', (e) => {
    if (!e.altKey && !dropping) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    setDropping(false);
    const k = t.kindAt(e.clientX, e.clientY);
    if (k >= 0) pick(k);
    else { title.textContent = 'Nothing there'; setTimeout(() => pick(picked), 900); }
  }, { capture: true });

  let solo = true;
  let picked = -1;
  const resetKind = (i: number) => {
    Object.assign(KINDS[i].tune, DEFAULTS[i]);
    KINDS[i].mix.forEach((l, j) => Object.assign(l, DEFAULT_MIX[i][j]));
  };
  const GROUPS: [string, [keyof KindTune, string, number, number][]][] = [
    ['Brush', [['len', 'Length ×', 0.2, 3], ['wid', 'Width ×', 0.2, 3], ['curl', 'Curl ×', 0, 4], ['wet', 'Wet edges ×', 0, 3], ['lumps', 'Lumps ×', 0, 3], ['relay', 'Laid for you', 0, 1], ['reflect', 'Reflects', 0, 1]]],
    ['Colour', [['hue', 'Hue', -0.5, 0.5], ['sat', 'Saturation ×', 0, 2], ['val', 'Value ×', 0.3, 1.7]]],
    ['Wind', [['wind', 'Wind', 0, 3], ['speed', 'Speed ×', 0, 4], ['sway', 'Sway ×', 0, 4], ['across', 'With the wind', 0, 1]]],
    ['Smudge', [['smudge', 'Reach ×', 0, 4], ['amount', 'Amount ×', 0, 2], ['bump', 'Relief ×', 0, 4]]],
  ];
  function pick(i: number) {
    picked = i;
    rows.forEach((r, j) => r.classList.toggle('on', j === i));
    if (i >= 0) rows[i].scrollIntoView({ block: 'nearest' });
    t.kinds.uSolo.value = solo && i >= 0 ? i : -1;
    props.innerHTML = '';
    drawMap();
    if (i < 0) {
      swatch.style.background = 'transparent';
      title.textContent = 'No kind';
      add(props, 'div', { className: 'empty', innerHTML: 'Pick a kind on the left, or <b>Alt-click</b> in the garden (or <b>Pick</b>, then a click) to take the one under the pointer.' });
      return;
    }
    const k = KINDS[i];
    swatch.style.background = k.colour;
    title.textContent = k.name;
    const top = add(props, 'div', { className: 'pad' });
    check(top, 'Solo (the rest grey)', 'kinds.solo', () => solo, (v) => { solo = v; t.kinds.uSolo.value = solo ? picked : -1; });
    for (const [name, list] of GROUPS) {
      const box = section(props, name, true);
      for (const [key, label, min, max] of list) {
        const s = slider(box, label, `kind.${key}`, () => k.tune[key], (v) => { k.tune[key] = v; mark(); save(); }, min, max, 0.01);
        const mark = () => s.row.classList.toggle('changed', k.tune[key] !== DEFAULTS[i][key]);
        // a double click on the name: back to the default
        s.row.firstElementChild!.addEventListener('dblclick', () => { k.tune[key] = DEFAULTS[i][key]; s.input.value = String(k.tune[key]); s.show(); mark(); save(); });
        mark();
      }
    }
    // the mix: layers of its marks in other colours, by a share, low or high up, lying or standing
    const mixBox = section(props, 'Mix', true);
    k.mix.forEach((l, j) => {
      const box = add(mixBox, 'div', { className: 'layer' });
      add(box, 'i', { textContent: `Layer ${j + 1}` });
      const sync = () => box.classList.toggle('off', l.share <= 0);
      const colourRow = add(box, 'label');
      add(colourRow, 'span', { textContent: 'Colour' });
      const colour = add<HTMLInputElement>(colourRow, 'input', { type: 'color', value: l.colour });
      const markColour = () => colourRow.classList.toggle('changed', l.colour !== DEFAULT_MIX[i][j].colour);
      colour.oninput = () => { l.colour = colour.value; markColour(); save(); };
      colourRow.firstElementChild!.addEventListener('dblclick', () => { l.colour = DEFAULT_MIX[i][j].colour; colour.value = l.colour; markColour(); save(); });
      markColour();
      const LAYER: [Exclude<keyof MixLayer, 'colour'>, string, number, number][] = [
        ['share', 'Share', 0, 1], ['amount', 'Amount', 0, 1], ['gradient', 'Low … high', -1, 1], ['height', 'Over (m)', 0.05, 4],
        ['angle', 'Lying … standing', -1, 1], ['len', 'Length ×', 0.2, 3], ['wid', 'Width ×', 0.2, 3],
      ];
      for (const [key, label, min, max] of LAYER) {
        const s = slider(box, label, `kind.mix${j}.${key}`, () => l[key], (v) => { l[key] = v; mark(); sync(); save(); }, min, max, 0.01);
        if (key === 'share') s.row.classList.add('share');
        const mark = () => s.row.classList.toggle('changed', l[key] !== DEFAULT_MIX[i][j][key]);
        s.row.firstElementChild!.addEventListener('dblclick', () => { l[key] = DEFAULT_MIX[i][j][key]; s.input.value = String(l[key]); s.show(); mark(); sync(); save(); });
        mark();
      }
      sync();
    });
    // (the sliders of the kind picked are in values.kinds, by name)
    for (const key of Object.keys(values)) if (key.startsWith('kind.')) delete values[key];
    const row = add(props, 'div', { className: 'row pad' });
    // this kind alone, what is changed from its defaults, as JSON
    const one = add<HTMLButtonElement>(row, 'button', { textContent: `Copy ${k.name}`, title: 'What is changed in this kind, as JSON' });
    one.onclick = () => {
      navigator.clipboard?.writeText(JSON.stringify({ [k.name]: changedOf(i) }, null, 1)).catch(() => {});
      one.textContent = 'Copied';
      setTimeout(() => { one.textContent = `Copy ${k.name}`; }, 1200);
    };
    add<HTMLButtonElement>(row, 'button', { textContent: `Reset ${k.name}`, onclick: () => { resetKind(i); save(); pick(i); } });
    add<HTMLButtonElement>(row, 'button', { textContent: 'Reset all', onclick: () => { KINDS.forEach((_, j) => resetKind(j)); save(); pick(picked); } });
  }
  save();
  pick(-1);
}
