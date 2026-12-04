// The garden's sound: wind, the pond, birds and a wind chime (ambience.ts), and in it, discreetly, the first
// Gymnopédie (Satie, 1888; the scores: satie.ts), never the same twice: a few phrases, then a long while only
// the garden, then a few more, the first of each run softer, as if it came and went on the wind. Played on a
// grand piano, glass, mostly bowed, and soft bells. Quiet, under everything, from the first key or click on (a
// browser plays nothing before one), `P` to stop it and start it again.
//
// The making: the score cut into its phrases of four bars, and played on in an order of its own, each next
// phrase the one of a handful drawn at random that goes on most smoothly from where the last left off (its
// bass and its top near theirs), the calmer and the lower more often. Now and then a phrase is thinned to its
// top and bottom, slowed, or its second half answered an octave down, softer; now and then a breath between
// two. And the further into the years you are, the darker and the gloomier (years, from main.ts): in 1899 as
// he wrote it; later more and more of it in minor (its tonic's third, sixth and seventh a half step down, so
// each chord keeps its place and turns to minor), slower, lower, longer silences, more of the room's ring, and
// muffled by 1922, as Monet's eyes were. (satie.ts has all three Gymnopédies; PIECES says which play.)
//
// The instruments: a recorded grand piano (below), and the rest each a handful of sine modes, each dying
// away in its own time (modal synthesis). Who plays the tune, the chords and the bass changes from phrase to
// phrase; a bell's modes are now and then a little out of place, the glass beats, and is mostly bowed rather
// than struck. (There is a marimba too, a bar whose note bends as it is hit: only from the panel.) Into a room:
// a reverb made of noise dying away. In the gallery it is all faint and far, muffled and mostly that ring, as
// if it came from in the picture; it comes close as you go through (near, from main.ts).

import { gymnopedies, type Piece } from './satie';
import { createAmbience, type AmbienceMix } from './ambience';

const LOUDNESS = 0.36;
const LOOKAHEAD = 1.2; // seconds of notes put on the clock ahead
const BAR = 3; // quarters: 3/4
const PHRASE = 4 * BAR; // quarters: four bars
const PIECES = [0]; // which of the three: the first, Lent et douloureux

export type Inst = 'marimba' | 'bell' | 'glass' | 'piano';
export const INSTRUMENTS: Inst[] = ['glass', 'bell', 'marimba', 'piano'];

// The piano: a real one, recorded, the Salamander Grand Piano (a Yamaha C5, sampled by Alexander Holm, CC BY
// 3.0), a note every minor third from C1 to C7 as tonejs.github.io serves it; each note played from the
// nearest, a little faster or slower. Fetched when the music first starts; until they are in, glass stands in.
const PIANO_FILES = import.meta.glob('./piano/*.mp3', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const PITCH: Record<string, number> = { C: 0, Ds: 3, Fs: 6, A: 9 };
const PIANO = Object.entries(PIANO_FILES).map(([path, url]) => {
  const [, name, octave] = /\/([A-Za-z]+)(\d)\.mp3$/.exec(path)!;
  return { key: 12 * (+octave + 1) + PITCH[name], url };
}).sort((a, b) => a.key - b.key);
type Voice = { at: number; hold: number; key: number; dark: number; loud: number; role: 0 | 1 | 2; inst?: Inst; bow?: boolean };

/** (?debug) what the panel turns: who plays each part (null: the ensemble's own), how often the glass is
 * bowed, the pitch (all, and each part by octaves), each instrument's level, how long they ring, how far out
 * of place the odd modes go, the years (null: where you are); how loud the Gymnopédie is against the garden,
 * how long the garden has alone between its runs (×), and the garden's own parts (ambience.ts). */
export type Tweak = {
  inst: [Inst | null, Inst | null, Inst | null];
  bowed: number;
  transpose: number;
  octave: [number, number, number];
  gain: Record<Inst, number>;
  ring: number;
  odd: number;
  dark: number | null;
  music: number;
  rest: number;
  amb: AmbienceMix;
};
export type Heard = { inst: Inst; key: number; hz: number; role: 0 | 1 | 2; bowed: boolean; at: number };
// who plays what, changing from phrase to phrase: [the tune, the chords, the bass]. Glass, mostly bowed, and soft
// bells, all the way through (the marimbas went: this was the sound)
const ENSEMBLES: Inst[][] = [
  ['glass', 'glass', 'bell'], ['bell', 'glass', 'bell'], ['glass', 'bell', 'bell'],
  // and the piano among them: the tune over glass, the chords under bowed glass, or all of it but the bells' bass
  ['piano', 'glass', 'bell'], ['glass', 'piano', 'piano'], ['piano', 'piano', 'bell'],
];
const smooth = (x: number, a: number, b: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
type Pair = { notes: Voice[]; bass: number; top: number; calm: number; low: number; piece: number };

/** The scores in phrases of four bars, each note with how loud (the tune sings, the bass under it, the chords softer). */
function phrases(): Pair[] {
  const out: Pair[] = [];
  gymnopedies().forEach((piece: Piece, k) => {
    const own: Pair[] = [];
    for (const n of piece.notes) {
      const p = Math.floor(n.at / PHRASE + 1e-6);
      const loud = n.role === 0 ? 1 : n.role === 2 ? 0.72 : 0.42;
      const dark = piece.flat.includes(n.key % 12) ? n.key - 1 : n.key;
      (own[p] ??= { notes: [], bass: 0, top: 0, calm: 0, low: 0, piece: k }).notes.push({ at: n.at - p * PHRASE, hold: n.hold, key: n.key, dark, loud, role: n.role });
    }
    out.push(...own.filter((p) => p && p.notes.length));
  });
  for (const p of out) {
    const first = p.notes.filter((n) => n.at < BAR), keys = (first.length ? first : p.notes).map((n) => n.key);
    p.bass = Math.min(...keys);
    p.top = Math.max(...keys);
    p.calm = 1 / (1 + p.notes.length / 24);
    p.low = p.notes.reduce((s, n) => s + n.key, 0) / p.notes.length;
  }
  return out;
}

type Phrase = { notes: Voice[]; length: number; quarter: number };
/** An endless piece out of the phrases, a phrase at a time: its notes at quarters from its start, how long it is,
 * and how long a quarter. `dark` 0 … 1: how far into the years, the darker. */
function composer(dark: () => number, tweak: Tweak, onPiece: (k: number) => void) {
  const all = phrases();
  let piece = PIECES[Math.floor(Math.random() * PIECES.length)];
  onPiece(piece);
  // runs: a few phrases, then the garden alone for a while
  let left = 1 + Math.floor(Math.random() * 3), first = true;
  const recent: Pair[] = [];
  let last: { bass: number; top: number } | null = null;
  const rand = Math.random;
  return function nextPhrase(): Phrase {
    const d = dark();
    const pool = all.filter((p) => p.piece === piece && !recent.includes(p));
    let best: Pair = pool[0], score = Infinity;
    for (let k = 0; k < 6; k++) {
      const p = pool[Math.floor(rand() * pool.length)];
      // (going on smoothly, the calm ones more often, and later the low ones)
      const s = (last ? Math.abs(p.bass - last.bass) + 0.5 * Math.abs(p.top - last.top) : 0) - 14 * p.calm + (0.05 + 0.4 * d) * p.low + rand() * 6;
      if (s < score) { score = s; best = p; }
    }
    recent.push(best);
    if (recent.length > 8) recent.shift();
    // in minor more and more often as the years go on, and later an octave down
    const inMinor = rand() < smooth(d, 0.08, 0.55), down = rand() < smooth(d, 0.55, 1) * 0.6;
    let notes = best.notes.map((n) => ({ ...n, key: (inMinor ? n.dark : n.key) - (down && n.key > 48 ? 12 : 0) }));
    const pick = rand();
    if (pick < 0.2) {
      // thinned: only the top and the bottom of each chord
      const by = new Map<number, Voice[]>();
      for (const n of notes) by.set(n.at, [...(by.get(n.at) ?? []), n]);
      notes = [...by.values()].flatMap((c) => (c.length < 3 ? c : [c.reduce((a, b) => (a.key > b.key ? a : b)), c.reduce((a, b) => (a.key < b.key ? a : b))]));
    } else if (pick < 0.35) {
      for (const n of notes) { n.at *= 1.35; n.hold *= 1.35; } // slowed
    } else if (pick < 0.47) {
      // its second half answered an octave down, softer
      const echo = notes.filter((n) => n.at >= PHRASE / 2).map((n) => ({ ...n, at: n.at + PHRASE / 2, key: n.key - (n.key > 40 ? 12 : 0), loud: n.loud * 0.5 }));
      notes = notes.concat(echo);
    }
    const length = Math.max(PHRASE, ...notes.map((n) => n.at + 1));
    // (a while in one, then, after a breath, on in another, if there is more than the one)
    const moved = PIECES.length > 1 && rand() < 0.12;
    if (moved) { piece = PIECES[(PIECES.indexOf(piece) + 1 + Math.floor(rand() * (PIECES.length - 1))) % PIECES.length]; onPiece(piece); }
    // the end of a run: the garden alone, 15 to 45 seconds (in quarters at this pace), longer late
    const quarter = 0.8 + 0.5 * d; // seconds: from his Lent to slower still
    const ends = --left <= 0;
    const rest = ends ? (tweak.rest * rand() * 30 + 15) * (1 + 0.5 * d) / quarter : 0;
    if (ends) left = 2 + Math.floor(rand() * 3);
    const soft = first ? 0.55 : 1; // (the first of a run, softer: coming in on the wind)
    first = ends;
    const band = ENSEMBLES[Math.floor(rand() * ENSEMBLES.length)], bowed = rand() < tweak.bowed;
    const tail = notes.filter((n) => n.at >= length - BAR);
    if (tail.length) last = { bass: Math.min(...tail.map((n) => n.key)), top: Math.max(...tail.map((n) => n.key)) };
    return {
      notes: notes.map((n) => ({ ...n, inst: band[n.role], bow: bowed, loud: n.loud * soft })).sort((a, b) => a.at - b.at),
      // and now and then a breath after it, longer and more often late
      length: Math.ceil(length / BAR) * BAR + (moved || rand() < 0.15 + 0.35 * d ? 1.5 + 3 * d : 0) + rest,
      quarter,
    };
  };
}

/** Played time: a little give within each phrase. */
const when = (q: number) => q + 0.12 * Math.sin((q / PHRASE) * Math.PI * 2);

export function createMusic() {
  let darkness = 0;
  const tweak: Tweak = { inst: [null, null, null], bowed: 0.75, transpose: 0, octave: [0, 0, 0], gain: { marimba: 1, bell: 0.45, glass: 0.6, piano: 1 }, ring: 1, odd: 1, dark: null, music: 0.18, rest: 1, amb: { wind: 1, water: 1, birds: 1, chimes: 1, bees: 1 } };
  const NAMES = gymnopedies().map((p) => p.name);
  let pieceName = '';
  const heard: Heard[] = [];
  const dark = () => tweak.dark ?? darkness;
  const compose = composer(dark, tweak, (k) => { pieceName = NAMES[k]; });
  let queue: { t: number; v: Voice; len: number }[] = [];
  let phraseAt = 0; // the clock's time the next phrase starts at
  let ctx: AudioContext | null = null;
  let master: GainNode; // on and off
  let input: GainNode, voices: GainNode; // (voices: the Gymnopédie, into the room)
  let ambience: ReturnType<typeof createAmbience> | null = null;
  let breeze = 0;
  let away = 0; // (from the pond: main.ts)
  let level: GainNode, dry: GainNode, wet: GainNode, muffle: BiquadFilterNode, clearer: BiquadFilterNode; // how far off: setPresence
  let presence = 0;
  let on = false;
  let timer = 0;

  function room(c: AudioContext) {
    // a reverb: two channels of noise dying away over three seconds, darker as it goes
    const len = Math.round(c.sampleRate * 3.2), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / c.sampleRate, k = Math.min(0.95, 0.2 + t * 0.4);
        lp = lp * k + (Math.random() * 2 - 1) * (1 - k);
        d[i] = lp * Math.exp(-t / 0.75) * 2.2;
      }
    }
    const conv = c.createConvolver();
    conv.buffer = ir;
    return conv;
  }

  function wake() {
    if (ctx) return ctx;
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    input = ctx.createGain();
    level = ctx.createGain();
    muffle = ctx.createBiquadFilter();
    muffle.type = 'lowpass';
    const floor = ctx.createBiquadFilter();
    floor.type = 'highpass';
    floor.frequency.value = 45;
    dry = ctx.createGain();
    wet = ctx.createGain();
    const verb = room(ctx);
    input.connect(dry).connect(muffle);
    input.connect(verb).connect(wet).connect(muffle);
    muffle.connect(floor).connect(level).connect(master);
    voices = ctx.createGain();
    voices.gain.value = tweak.music;
    voices.connect(input);
    // (the garden's own sound muffled less over the years than the music: a bird in 1922 is still a bird. Its
    // birds and chime go into the room too, their ring muffled with the music's)
    clearer = ctx.createBiquadFilter();
    clearer.type = 'lowpass';
    clearer.connect(floor);
    const near = ctx.createGain();
    near.connect(clearer);
    const ring = ctx.createGain();
    ring.gain.value = 0.5;
    near.connect(ring).connect(verb);
    ambience = createAmbience(ctx, clearer, near, tweak.amb, dark, () => away);
    setPresence(presence, true);
    void loadPiano(ctx);
    return ctx;
  }

  const piano: { key: number; buffer: AudioBuffer }[] = [];
  async function loadPiano(c: AudioContext) {
    const got = await Promise.all(PIANO.map(async ({ key, url }) => {
      try { return { key, buffer: await c.decodeAudioData(await (await fetch(url)).arrayBuffer()) }; } catch { return null; }
    }));
    piano.push(...got.filter((g) => g !== null));
  }

  /** How near the music is: 0 in the gallery, faint, far and mostly the room's ring, as if from in the
   * painting; 1 in the garden, close and clear. */
  function setPresence(k: number, now = false) {
    presence = k;
    if (!ctx) return;
    const t = ctx.currentTime, tau = now ? 0.001 : 0.25, d = dark();
    level.gain.setTargetAtTime(0.3 + 0.7 * k, t, tau);
    dry.gain.setTargetAtTime(0.08 + (0.72 - 0.3 * d) * k, t, tau);
    wet.gain.setTargetAtTime(0.75 - (0.37 - 0.3 * d) * k, t, tau);
    // (open in 1899, closing over the years, as his eyes did: muffled by 1922)
    const top = 12000 * Math.pow(2200 / 12000, d);
    muffle.frequency.setTargetAtTime(700 * Math.pow(top / 700, k), t, tau);
    const garden = 14000 * Math.pow(6000 / 14000, d);
    clearer.frequency.setTargetAtTime(700 * Math.pow(garden / 700, k), t, tau);
  }

  // Each instrument a handful of modes: [ratio to the note, how loud, how long it rings against the note's ring]
  const MODES: Record<Exclude<Inst, 'piano'>, [number, number, number][]> = {
    // a wooden bar tuned as a marimba's is, its first overtone two octaves up less a little, and a tenth over that
    marimba: [[1, 1, 1], [3.93, 0.3, 0.35], [9.2, 0.06, 0.12]],
    // a bell: the hum an octave under, the minor third that makes a bell a bell, the fifth, and up
    bell: [[0.5, 0.35, 1.6], [1, 1, 1], [1.19, 0.45, 0.7], [1.5, 0.25, 0.5], [2, 0.3, 0.45], [2.52, 0.15, 0.3], [3.01, 0.12, 0.25]],
    // glass, or a metal bar a gamelan would have: two modes a hair apart that beat, and the bar's own overtones
    glass: [[1, 1, 1], [1.006, 0.8, 1], [2.76, 0.25, 0.4], [5.4, 0.08, 0.15]],
  };
  let click: AudioBuffer | null = null;

  /** a note on the clock at t; `alone`: as it is, none of the panel's turns (the ping) */
  function strike(v: Voice, t: number, alone = false, len = 1.5) {
    const c = ctx!;
    let inst = (alone ? null : tweak.inst[v.role]) ?? v.inst ?? 'marimba';
    if (inst === 'piano' && !piano.length) inst = 'glass'; // (not in yet)
    const bowed = !!v.bow && inst === 'glass';
    const key = alone ? v.key : v.key + tweak.transpose + 12 * tweak.octave[v.role];
    // (no marimba goes under C two octaves below middle C: what the score has lower is played an octave up)
    const f = 440 * Math.pow(2, (key + (inst === 'marimba' && key < 36 ? 12 : 0) - 69) / 12);
    heard.push({ inst, key, hz: f, role: v.role, bowed, at: t });
    if (heard.length > 12) heard.shift();
    const reg = Math.min(1, Math.max(0, (key - 27) / 70)); // 0 the lowest key in it, 1 the highest
    const ring = tweak.ring * (inst === 'marimba' ? 0.25 + 1.3 * (1 - reg) : inst === 'bell' ? 2.5 + 2 * (1 - reg) : 2.2);
    const peak = v.loud * 0.22 * tweak.gain[inst] * (0.8 + 0.4 * reg);
    const attack = bowed ? 0.35 + Math.random() * 0.3 : 0.004;
    const pan = c.createStereoPanner();
    pan.pan.value = Math.max(-0.6, Math.min(0.6, (key - 62) / 40 + (Math.random() - 0.5) * 0.2));
    pan.connect(voices);
    // (and odd: now and then a bell's modes are a little out of their places, and a bar's note bends as it is hit)
    // (more often and further out the later it is)
    const d = dark();
    const odd = Math.random() < 0.05 + 0.35 * d ? 1 + (Math.random() - 0.5) * (0.02 + 0.06 * d) * tweak.odd : 1;
    if (inst === 'piano') {
      // the nearest recorded note, played up or down to this one (and odd: a string a little out of tune);
      // softer, darker, as a piano is played softly; held as long as the score holds it, then the damper
      const near = piano.reduce((a, b) => (Math.abs(b.key - key) < Math.abs(a.key - key) ? b : a));
      const src = c.createBufferSource(), tone = c.createBiquadFilter(), g = c.createGain();
      src.buffer = near.buffer;
      src.playbackRate.value = Math.pow(2, (key - near.key) / 12) * (odd === 1 ? 1 : 1 + (odd - 1) * 0.3);
      tone.type = 'lowpass';
      tone.frequency.value = 1200 + 9000 * v.loud * v.loud;
      const level = v.loud * 0.9 * tweak.gain.piano;
      const off = t + Math.max(0.3, len) + 0.1;
      g.gain.setValueAtTime(level, t);
      g.gain.setValueAtTime(level, off);
      g.gain.setTargetAtTime(0, off, 0.35 * tweak.ring);
      src.connect(tone).connect(g).connect(pan);
      src.start(t);
      src.stop(off + 2.5 * tweak.ring);
      return;
    }
    for (const [ratio, amp, long] of MODES[inst]) {
      const fr = f * (ratio === 1 ? 1 : ratio * odd);
      if (fr > 12000 || fr < 50) continue; // (and nothing under 50 Hz: a bell's hum under the bass was a rumble)
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.setValueAtTime(inst === 'marimba' ? fr * 1.02 : fr, t);
      if (inst === 'marimba') o.frequency.setTargetAtTime(fr, t, 0.02);
      const tau = ring * long;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak * amp, t + attack);
      g.gain.setTargetAtTime(0, t + attack, tau);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + attack + tau * 6);
    }
    if (inst === 'marimba') {
      // the mallet: a tick of noise round the note
      click ??= (() => {
        const b = c.createBuffer(1, Math.round(c.sampleRate * 0.04), c.sampleRate), d = b.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.006));
        return b;
      })();
      const n = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
      n.buffer = click;
      bp.type = 'bandpass';
      bp.frequency.value = Math.min(8000, f * 3);
      bp.Q.value = 1.5;
      g.gain.value = peak * (inst === 'marimba' ? 0.6 : 0.3);
      n.connect(bp).connect(g).connect(pan);
      n.start(t);
    }
  }

  function schedule() {
    if (!ctx || !on) return;
    voices.gain.setTargetAtTime(tweak.music, ctx.currentTime, 0.1);
    const now = ctx.currentTime;
    if (phraseAt < now - 1) phraseAt = now + 0.1; // (fallen behind: start again from now)
    for (;;) {
      if (!queue.length) {
        const p = compose();
        queue = p.notes.map((v) => ({ t: phraseAt + when(v.at) * p.quarter, v, len: v.hold * p.quarter }));
        phraseAt += p.length * p.quarter;
      }
      const { t, v, len } = queue[0];
      if (t > now + LOOKAHEAD) break;
      if (t >= now - 0.05) strike(v, Math.max(t, now), false, len);
      queue.shift();
    }
  }

  function play() {
    const c = wake();
    on = true;
    void c.resume();
    if (!phraseAt) phraseAt = c.currentTime + 0.3;
    master.gain.cancelScheduledValues(c.currentTime);
    master.gain.setTargetAtTime(LOUDNESS, c.currentTime, 1.2);
    clearInterval(timer);
    timer = window.setInterval(schedule, 200);
    clearInterval(breeze);
    breeze = window.setInterval(() => ambience?.tick(), 100);
    schedule();
  }
  function stop() {
    on = false;
    clearInterval(timer);
    clearInterval(breeze);
    if (!ctx) return;
    const c = ctx;
    master.gain.cancelScheduledValues(c.currentTime);
    master.gain.setTargetAtTime(0, c.currentTime, 0.25);
    // (the clock stops with it, so the notes already put on it wait, and it goes on where it was)
    window.setTimeout(() => { if (!on) void c.suspend(); }, 1200);
  }
  // a hidden page is silent, and picks up again when it is seen
  document.addEventListener('visibilitychange', () => {
    if (!ctx || !on) return;
    if (document.hidden) void ctx.suspend();
    else void ctx.resume();
  });

  return {
    get on() { return on; },
    /** 0 in the gallery … 1 in the garden; call as often as you like */
    near(k: number) { if (Math.abs(k - presence) > 0.01) setPresence(k); },
    /** how far from the pond, 0 round it … 1 among the flowers (garden.ts, fromPond) */
    away(k: number) { away = k; },
    /** how far into the years, 0 (1899) … 1 (1922): the later, the darker and the gloomier */
    years(d: number) { if (Math.abs(d - darkness) > 0.01) { darkness = d; setPresence(presence); } },
    play,
    stop,
    toggle() { if (on) stop(); else play(); },
    /** (?debug) the knobs: see Tweak; a change to the years takes the room with it at once */
    tweak,
    /** (?debug) what it is playing: the piece, the years it plays at, and the last notes struck, newest last */
    state: () => ({ piece: pieceName, dark: dark(), presence, heard, time: ctx?.currentTime ?? 0, gust: ambience?.gust ?? 0, away }),
    /** (?debug) a note now, on one instrument, to hear it alone */
    ping(inst: Inst, key = 72, bowed = false) {
      if (!on) play();
      strike({ at: 0, hold: 1, key, dark: key, loud: 0.8, role: 0, inst, bow: bowed }, ctx!.currentTime + 0.05, true, 2);
    },
    /** (?debug) the room, after the years are turned by hand */
    refresh() { setPresence(presence); },
    /** (dev) what it plays, as a stream to record */
    tap() {
      const c = wake(), dest = c.createMediaStreamDestination();
      master.connect(dest);
      return dest.stream;
    },
  };
}
