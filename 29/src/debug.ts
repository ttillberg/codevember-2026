// ?debug: a panel, right under the canvas preview, to tune by eye. Four parts (the fourth, Wind: the green
// stirring, always and more as you step in, how far, how fast, a wave or each its own, how many): the smudge pass (smudge.ts: on, its radius in the
// garden early and late, how much, the gaps between strokes, how far off a neighbour may be), the paint
// (stroke.vert.glsl: how wet, the year, the lens, the size of the strokes, the near cap, the sway), and the
// traces of the brush (stroke.frag.glsl: each mark in a flat colour of its own, only the line it ran, or a
// colour per thing, the groups the smudge works within). Every control starts at the value the page has;
// Copy puts them all on the clipboard as JSON, to bake in as defaults.

type U = { value: number };
export interface DebugTargets {
  wet: { on: boolean; from: number; to: number; amount: number };
  smudge: { uFill: U; uTol: U; uBump: U; uLumps: U };
  paint: { uSize: U; uNear: U; uSway: U; uTrace: U; uLumpAmount: U };
  stir: { uStirAmount: U; uStirSpeed: U; uStirWave: U; uStirCount: U };
  wind: { always: number; stepIn: number; scramble: number };
  wetness: number;
  year: number;
  lens: number | null;
  info: () => { ms: number; ratio: number; strokes: number };
}

const CSS = `
.debug { position: fixed; z-index: 5; right: max(24px, env(safe-area-inset-right)); top: 300px; width: 268px; max-height: calc(100vh - 300px - 24vh); overflow: auto;
  padding: 10px 12px 12px; box-sizing: border-box; border-radius: 10px; background: rgba(11, 11, 13, 0.82);
  -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); box-shadow: inset 0 0 0 1px rgba(244, 244, 242, 0.18);
  color: #f4f4f2; font: 500 11px/1.3 Inter, "Helvetica Neue", Helvetica, Arial, sans-serif; user-select: none; -webkit-user-select: none; }
.debug.folded > :not(header) { display: none !important; }
.debug header { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; }
.debug header span { flex: 1; }
.debug h4 { margin: 10px 0 5px; font-size: 9px; letter-spacing: 0.14em; text-transform: uppercase; opacity: 0.55; }
.debug button { padding: 4px 7px; border: 0; border-radius: 5px; background: rgba(244, 244, 242, 0.1); color: inherit; font: inherit; cursor: pointer; }
.debug button:hover { background: rgba(244, 244, 242, 0.2); }
.debug label { display: grid; grid-template-columns: 82px 1fr 40px; align-items: center; gap: 6px; margin: 3px 0; }
.debug label.check { display: flex; gap: 6px; }
.debug input[type=range] { width: 100%; accent-color: #e2b04a; }
.debug select { grid-column: 2 / 4; background: rgba(244, 244, 242, 0.1); color: inherit; border: 0; border-radius: 5px; padding: 3px; font: inherit; }
.debug output { text-align: right; opacity: 0.7; font-variant-numeric: tabular-nums; }
.debug .info { margin-top: 8px; opacity: 0.6; font-variant-numeric: tabular-nums; }
.clean .debug { display: none; }
`;

export function debugPanel(t: DebugTargets) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const el = document.createElement('div');
  el.className = 'debug';
  // the panel's own: not a drag on the garden, not a key for the walk
  for (const ev of ['pointerdown', 'pointerup', 'keydown', 'wheel']) el.addEventListener(ev, (e) => e.stopPropagation());
  document.body.append(el);
  const add = <T extends HTMLElement = HTMLElement>(parent: HTMLElement, tag: string, props: object = {}): T => {
    const n = Object.assign(document.createElement(tag), props) as T;
    parent.append(n);
    return n;
  };
  const values: Record<string, number | boolean | string> = {};

  const head = add(el, 'header');
  add(head, 'span', { textContent: 'Debug' });
  const copy = add<HTMLButtonElement>(head, 'button', { textContent: 'Copy' });
  copy.onclick = () => {
    navigator.clipboard?.writeText(JSON.stringify(values, null, 1)).catch(() => {});
    copy.textContent = 'Copied';
    setTimeout(() => { copy.textContent = 'Copy'; }, 1200);
  };
  const fold = add<HTMLButtonElement>(head, 'button', { textContent: '–' });
  fold.onclick = () => { el.classList.toggle('folded'); fold.textContent = el.classList.contains('folded') ? '+' : '–'; };

  const slider = (name: string, key: string, get: () => number, set: (v: number) => void, min: number, max: number, step: number) => {
    const row = add(el, 'label');
    add(row, 'span', { textContent: name });
    const input = add<HTMLInputElement>(row, 'input', { type: 'range', min, max, step, value: String(get()) });
    const out = add<HTMLOutputElement>(row, 'output');
    const show = () => { out.textContent = (+input.value).toFixed(step < 0.01 ? 3 : 2); values[key] = +input.value; };
    input.oninput = () => { set(+input.value); show(); };
    show();
  };
  const check = (name: string, key: string, get: () => boolean, set: (v: boolean) => void) => {
    const row = add(el, 'label', { className: 'check' });
    const input = add<HTMLInputElement>(row, 'input', { type: 'checkbox', checked: get() });
    add(row, 'span', { textContent: name });
    input.onchange = () => { set(input.checked); values[key] = input.checked; };
    values[key] = get();
  };
  const choose = (name: string, key: string, options: string[], get: () => number, set: (v: number) => void) => {
    const row = add(el, 'label');
    add(row, 'span', { textContent: name });
    const select = add<HTMLSelectElement>(row, 'select');
    options.forEach((o, i) => add(select, 'option', { value: String(i), textContent: o, selected: i === get() }));
    select.onchange = () => { set(+select.value); values[key] = options[+select.value]; };
    values[key] = options[get()];
  };

  add(el, 'h4', { textContent: 'Smudge' });
  check('Smudge pass', 'smudge.on', () => t.wet.on, (v) => (t.wet.on = v));
  slider('Radius 1899', 'smudge.from', () => t.wet.from * 100, (v) => (t.wet.from = v / 100), 0, 10, 0.1);
  slider('Radius 1922', 'smudge.to', () => t.wet.to * 100, (v) => (t.wet.to = v / 100), 0, 15, 0.1);
  slider('Amount', 'smudge.amount', () => t.wet.amount, (v) => (t.wet.amount = v), 0, 1, 0.01);
  slider('Depth tol.', 'smudge.tol', () => t.smudge.uTol.value, (v) => (t.smudge.uTol.value = v), 0.01, 0.6, 0.01);
  slider('Bump', 'smudge.bump', () => t.smudge.uBump.value, (v) => (t.smudge.uBump.value = v), 0, 10, 0.1);
  slider('Lump amount', 'lumps.amount', () => t.paint.uLumpAmount.value, (v) => (t.paint.uLumpAmount.value = v), 0, 1, 0.01);
  slider('Lump height', 'lumps.height', () => t.smudge.uLumps.value, (v) => (t.smudge.uLumps.value = v), 0, 10, 0.1);
  check('Fill the gaps', 'smudge.fill', () => t.smudge.uFill.value > 0.5, (v) => (t.smudge.uFill.value = v ? 1 : 0));

  add(el, 'h4', { textContent: 'Paint' });
  slider('Wet', 'paint.wet', () => t.wetness, (v) => (t.wetness = v), 0, 2, 0.01);
  slider('Year + ', 'paint.year', () => t.year, (v) => (t.year = v), 0, 1, 0.01);
  slider('Lens (−1 auto)', 'paint.lens', () => t.lens ?? -0.01, (v) => (t.lens = v < 0 ? null : v), -0.01, 1, 0.01);
  slider('Stroke size', 'paint.size', () => t.paint.uSize.value, (v) => (t.paint.uSize.value = v), 0.3, 2, 0.01);
  slider('Near cap', 'paint.near', () => t.paint.uNear.value, (v) => (t.paint.uNear.value = v), 0.05, 1, 0.01);
  slider('Sway', 'paint.sway', () => t.paint.uSway.value, (v) => (t.paint.uSway.value = v), 0, 3, 0.01);

  add(el, 'h4', { textContent: 'Wind' });
  // (the wind in the green: always this much, and this much more as you step in)
  slider('Always', 'wind.always', () => t.wind.always, (v) => (t.wind.always = v), 0, 2, 0.01);
  slider('Step in +', 'wind.stepIn', () => t.wind.stepIn, (v) => (t.wind.stepIn = v), 0, 3, 0.01);
  slider('Scramble', 'wind.scramble', () => t.wind.scramble, (v) => (t.wind.scramble = v), 0, 1, 0.01); // (everything, as you pass)
  slider('Amount', 'stir.amount', () => t.stir.uStirAmount.value, (v) => (t.stir.uStirAmount.value = v), 0, 1, 0.01);
  slider('Speed', 'stir.speed', () => t.stir.uStirSpeed.value, (v) => (t.stir.uStirSpeed.value = v), 0, 4, 0.05);
  slider('Wave', 'stir.wave', () => t.stir.uStirWave.value, (v) => (t.stir.uStirWave.value = v), 0, 1, 0.01);
  slider('Count', 'stir.count', () => t.stir.uStirCount.value, (v) => (t.stir.uStirCount.value = v), 0, 1, 0.01);

  add(el, 'h4', { textContent: 'Traces' });
  choose('Show', 'traces', ['The paint', 'Each mark', 'Where it ran', 'Each thing'], () => t.paint.uTrace.value, (v) => (t.paint.uTrace.value = v));

  const info = add(el, 'div', { className: 'info' });
  setInterval(() => {
    const i = t.info();
    info.textContent = `${i.ms.toFixed(1)} ms · ratio ${i.ratio.toFixed(2)} · ${(i.strokes / 1e6).toFixed(2)} M strokes`;
  }, 500);
}
