// ?debug: a panel, right under the canvas preview, to tune by eye. First the music (music.ts: who plays the
// tune, the chords and the bass, how often the glass is bowed, the pitch, all and each part by octaves, each
// instrument's level, the ring, the odd modes, the years it plays at; a note alone on any one of them; and what
// it plays now, the piece and the last notes, each with its instrument, name and pitch; and the garden round
// it, ambience.ts: the Gymnopédie's level and its rests, the wind, the water, the birds, the chime). Then four parts (the fourth, Wind: the green
// stirring, always and more as you step in, how far, how fast, a wave or each its own, how many): the smudge pass (smudge.ts: on, its radius in the
// garden early and late, how much, the gaps between strokes, how far off a neighbour may be), the paint
// (stroke.vert.glsl: how wet, the year, the lens, the size of the strokes, the near cap, the sway), and the
// traces of the brush (stroke.frag.glsl: each mark in a flat colour of its own, only the line it ran, or a
// colour per thing, the groups the smudge works within). Every control starts at the value the page has;
// Copy puts them all on the clipboard as JSON, to bake in as defaults.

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
.debug .pings { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0 4px; }
.debug .heard { margin-top: 6px; font-variant-numeric: tabular-nums; min-height: 120px; }
.debug .heard p { margin: 0 0 4px; opacity: 0.6; }
.debug .heard div { display: grid; grid-template-columns: 62px 34px 54px 1fr; gap: 4px; opacity: 0.85; }
.debug .heard div:first-of-type { opacity: 1; color: #e2b04a; }
.debug .heard b { font-weight: 600; }
.debug .heard i { font-style: normal; opacity: 0.55; }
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
    const show = () => { out.textContent = (+input.value).toFixed(step >= 1 ? 0 : step < 0.01 ? 3 : 2); values[key] = +input.value; };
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

  // Music (music.ts): who plays each part and at what pitch, each instrument's level and ring, the years it
  // plays at, a note on any one of them alone, and what it is playing now
  function musicPart(m: NonNullable<DebugTargets['music']>) {
    const k = m.tweak;
    add(el, 'h4', { textContent: 'Music' });
    const who = ['Ensemble', ...INSTRUMENTS.map((i) => i[0].toUpperCase() + i.slice(1))];
    (['Tune', 'Chords', 'Bass'] as const).forEach((part, r) => {
      choose(part, `music.inst.${part.toLowerCase()}`, who, () => (k.inst[r] ? INSTRUMENTS.indexOf(k.inst[r]!) + 1 : 0), (v) => (k.inst[r] = v ? INSTRUMENTS[v - 1] : null));
    });
    slider('Bowed', 'music.bowed', () => k.bowed, (v) => (k.bowed = v), 0, 1, 0.01);
    slider('Transpose', 'music.transpose', () => k.transpose, (v) => (k.transpose = v), -24, 12, 1);
    (['Tune', 'Chords', 'Bass'] as const).forEach((part, r) => {
      slider(`${part} oct.`, `music.octave.${part.toLowerCase()}`, () => k.octave[r], (v) => (k.octave[r] = v), -2, 2, 1);
    });
    for (const i of INSTRUMENTS) slider(`${i[0].toUpperCase() + i.slice(1)} level`, `music.gain.${i}`, () => k.gain[i], (v) => (k.gain[i] = v), 0, 2, 0.01);
    slider('Ring ×', 'music.ring', () => k.ring, (v) => (k.ring = v), 0.2, 3, 0.01);
    slider('Odd ×', 'music.odd', () => k.odd, (v) => (k.odd = v), 0, 4, 0.05);
    slider('Gymnopédie', 'music.level', () => k.music, (v) => (k.music = v), 0, 2, 0.01);
    slider('Rest ×', 'music.rest', () => k.rest, (v) => (k.rest = v), 0, 3, 0.01);
    for (const part of ['wind', 'water', 'birds', 'chimes', 'bees'] as const) {
      slider(part[0].toUpperCase() + part.slice(1), `garden.${part}`, () => k.amb[part], (v) => (k.amb[part] = v), 0, 3, 0.01);
    }
    slider('Years (−1 here)', 'music.dark', () => k.dark ?? -0.01, (v) => { k.dark = v < 0 ? null : v; m.refresh(); }, -0.01, 1, 0.01);

    // a note alone: which, and on what
    let ping = 72;
    const row = add(el, 'label');
    add(row, 'span', { textContent: 'Ping note' });
    const input = add<HTMLInputElement>(row, 'input', { type: 'range', min: 36, max: 96, step: 1, value: String(ping) });
    const out = add<HTMLOutputElement>(row, 'output', { textContent: noteName(ping) });
    input.oninput = () => { ping = +input.value; out.textContent = noteName(ping); };
    const pings = add(el, 'div', { className: 'pings' });
    for (const [label, inst, bowed] of [['Glass', 'glass', false], ['Bowed', 'glass', true], ['Bell', 'bell', false], ['Marimba', 'marimba', false], ['Piano', 'piano', false]] as const) {
      add<HTMLButtonElement>(pings, 'button', { textContent: label, onclick: () => m.ping(inst, ping, bowed) });
    }
    const play = add<HTMLButtonElement>(pings, 'button', { textContent: m.on ? 'Stop' : 'Play', onclick: () => { m.toggle(); play.textContent = m.on ? 'Stop' : 'Play'; } });

    // what it plays now: the piece, the years, and the last notes, newest on top
    const now = add(el, 'div', { className: 'heard' });
    setInterval(() => {
      const s = m.state();
      play.textContent = m.on ? 'Stop' : 'Play';
      const lines = s.heard.slice(-8).reverse().filter((h) => h.at <= s.time + 0.05).map((h) =>
        `<div><b>${h.inst}${h.bowed ? ' ~' : ''}</b><span>${noteName(h.key)}</span><span>${Math.round(h.hz)} Hz</span><i>${['tune', 'chord', 'bass'][h.role]}</i></div>`);
      now.innerHTML = `<p>${s.piece || '—'} · years ${s.dark.toFixed(2)} · near ${s.presence.toFixed(2)} · gust ${s.gust.toFixed(2)} · from the pond ${s.away.toFixed(2)}</p>${lines.join('')}`;
    }, 150);
  }

  if (t.music) musicPart(t.music);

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
