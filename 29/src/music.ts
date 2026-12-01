// A piece made of Clair de lune (Debussy, published 1905; the score: clair.ts), never the same twice, played
// on struck things: marimba, bells, glass. Quiet, under everything, from the first key or click on (a browser
// plays nothing before one), `P` to stop it and start it again.
//
// The making: the score cut into its 36 pairs of bars, and played on in an order of its own, each next pair
// the one of a handful drawn at random that goes on most smoothly from where the last left off (its bass and
// its top near theirs), the calmer and the lower more often. Now and then a pair is thinned to its top and
// bottom, slowed, or its second bar answered an octave down, softer; now and then a breath between two. And
// the further into the years you are, the darker and the gloomier (years, from main.ts): in 1899 as he wrote
// it and brisk, on marimbas; later more and more of it in D flat minor (the third, sixth and seventh of the
// scale a half step down, so each chord keeps its place and turns to minor; the middle, in C sharp minor
// already, is left as it is), slower, lower, the bells and the glass taking over and the glass bowed, longer
// silences, more of the room's ring, and muffled by 1922, as his eyes were.
//
// The instruments: each a handful of sine modes, each dying away in its own time (modal synthesis). Who
// plays the tune, the middle and the bass changes from pair to pair; a marimba's note bends as it is hit, a
// bell's modes are now and then a little out of place, the glass beats, and is sometimes bowed instead of
// struck. Into a room: a reverb made of noise dying away. In the gallery it is faint and far, muffled and
// mostly that ring, as if it came from in the picture; it comes close as you go through (near, from main.ts).

import { clairDeLune } from './clair';

const LOUDNESS = 0.36;
const LOOKAHEAD = 1.2; // seconds of notes put on the clock ahead
const BAR = 4.5; // quarters: 9/8
const SHARP_MIDDLE = [36, 42]; // the bars in C sharp minor (key signature of four sharps), left as they are

type Inst = 'marimba' | 'bell' | 'glass';
type Voice = { at: number; hold: number; key: number; dark: number; loud: number; role: 0 | 1 | 2; inst?: Inst; bowed?: boolean };
// who plays what, changing from pair to pair: [the tune, the middle, the bass], from the light of 1899 to the dark of 1922
const ENSEMBLES: Inst[][] = [['marimba', 'marimba', 'marimba'], ['bell', 'marimba', 'marimba'], ['marimba', 'glass', 'marimba'], ['bell', 'glass', 'marimba'], ['glass', 'marimba', 'bell'], ['bell', 'glass', 'bell'], ['glass', 'glass', 'bell']];
const smooth = (x: number, a: number, b: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
type Pair = { notes: Voice[]; bass: number; top: number; calm: number; low: number };

/** D flat major to D flat minor: F, B flat and C down a half step. */
const minor = (key: number) => ([5, 10, 0].includes(key % 12) ? key - 1 : key);

/** The score in pairs of bars, each note with how loud (the top of a chord sings, the bass under it, the middle softer). */
function pairs(): Pair[] {
  const notes = clairDeLune();
  const out: Pair[] = [];
  for (let i = 0; i < notes.length; ) {
    let j = i;
    while (j < notes.length && notes[j].at === notes[i].at) j++;
    const chord = notes.slice(i, j);
    const top = Math.max(...chord.map((n) => n.key)), bottom = Math.min(...chord.map((n) => n.key));
    for (const n of chord) {
      const bar = Math.floor(n.at / BAR + 1e-6), p = Math.floor(bar / 2);
      const sharp = bar >= SHARP_MIDDLE[0] && bar < SHARP_MIDDLE[1];
      const role = n.key === top ? 0 : n.key === bottom && n.key < 55 ? 2 : 1;
      const loud = role === 0 ? (chord.length > 1 ? 1 : 0.82) : role === 2 ? 0.72 : 0.55;
      (out[p] ??= { notes: [], bass: 0, top: 0, calm: 0, low: 0 }).notes.push({ at: n.at - p * 2 * BAR, hold: n.hold, key: n.key, dark: sharp ? n.key : minor(n.key), loud, role });
    }
    i = j;
  }
  const filled = out.filter((p) => p && p.notes.length);
  for (const p of filled) {
    const first = p.notes.filter((n) => n.at < 0.5), keys = (first.length ? first : p.notes).map((n) => n.key);
    p.bass = Math.min(...keys);
    p.top = Math.max(...keys);
    p.calm = 1 / (1 + p.notes.length / 12);
    p.low = p.notes.reduce((s, n) => s + n.key, 0) / p.notes.length;
  }
  return filled;
}

type Phrase = { notes: Voice[]; length: number; quarter: number };
/** An endless piece out of the pairs, a pair at a time: its notes at quarters from its start, how long it is,
 * and how long a quarter. `dark` 0 … 1: how far into the years, the darker. */
function composer(dark: () => number) {
  const all = pairs();
  const recent: Pair[] = [];
  let last: { bass: number; top: number } | null = null;
  const rand = Math.random;
  return function nextPhrase(): Phrase {
    const d = dark();
    const pool = all.filter((p) => !recent.includes(p));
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
      // its second bar answered an octave down, softer
      const echo = notes.filter((n) => n.at >= BAR).map((n) => ({ ...n, at: n.at + BAR, key: n.key - (n.key > 40 ? 12 : 0), loud: n.loud * 0.5 }));
      notes = notes.concat(echo);
    }
    const length = Math.max(2 * BAR, ...notes.map((n) => n.at)) + (pick >= 0.35 && pick < 0.47 ? BAR : 0);
    // who plays: the brighter ensembles early, the bells and the glass late
    const e = Math.floor(Math.min(0.999, Math.max(0, d + (rand() - 0.5) * 0.45)) * ENSEMBLES.length);
    const band = ENSEMBLES[e], bowed = rand() < 0.05 + 0.5 * d;
    const tail = notes.filter((n) => n.at >= length - BAR);
    if (tail.length) last = { bass: Math.min(...tail.map((n) => n.key)), top: Math.max(...tail.map((n) => n.key)) };
    return {
      notes: notes.map((n) => ({ ...n, inst: band[n.role], bowed: bowed && band[n.role] === 'glass' })).sort((a, b) => a.at - b.at),
      // and now and then a breath after it, longer and more often late
      length: Math.ceil(length / BAR) * BAR + (rand() < 0.15 + 0.35 * d ? 1.5 + 3 * d : 0),
      quarter: 1 + 0.7 * d, // seconds: from a little under his Andante to slow
    };
  };
}

/** Played time: a little give within each pair of bars. */
const when = (q: number) => q + 0.12 * Math.sin((q / 9) * Math.PI * 2);

export function createMusic() {
  let darkness = 0;
  const compose = composer(() => darkness);
  let queue: { t: number; v: Voice }[] = [];
  let phraseAt = 0; // the clock's time the next pair starts at
  let ctx: AudioContext | null = null;
  let master: GainNode; // on and off
  let input: GainNode;
  let level: GainNode, dry: GainNode, wet: GainNode, muffle: BiquadFilterNode; // how far off: setPresence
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
    setPresence(presence, true);
    return ctx;
  }

  /** How near the music is: 0 in the gallery, faint, far and mostly the room's ring, as if from in the
   * painting; 1 in the garden, close and clear. */
  function setPresence(k: number, now = false) {
    presence = k;
    if (!ctx) return;
    const t = ctx.currentTime, tau = now ? 0.001 : 0.25, d = darkness;
    level.gain.setTargetAtTime(0.3 + 0.7 * k, t, tau);
    dry.gain.setTargetAtTime(0.08 + (0.72 - 0.3 * d) * k, t, tau);
    wet.gain.setTargetAtTime(0.75 - (0.37 - 0.3 * d) * k, t, tau);
    // (open in 1899, closing over the years, as his eyes did: muffled by 1922)
    const top = 12000 * Math.pow(2200 / 12000, d);
    muffle.frequency.setTargetAtTime(700 * Math.pow(top / 700, k), t, tau);
  }

  // Each instrument a handful of modes: [ratio to the note, how loud, how long it rings against the note's ring]
  const MODES: Record<Inst, [number, number, number][]> = {
    // a wooden bar tuned as a marimba's is, its first overtone two octaves up less a little, and a tenth over that
    marimba: [[1, 1, 1], [3.93, 0.3, 0.35], [9.2, 0.06, 0.12]],
    // a bell: the hum an octave under, the minor third that makes a bell a bell, the fifth, and up
    bell: [[0.5, 0.35, 1.6], [1, 1, 1], [1.19, 0.45, 0.7], [1.5, 0.25, 0.5], [2, 0.3, 0.45], [2.52, 0.15, 0.3], [3.01, 0.12, 0.25]],
    // glass, or a metal bar a gamelan would have: two modes a hair apart that beat, and the bar's own overtones
    glass: [[1, 1, 1], [1.006, 0.8, 1], [2.76, 0.25, 0.4], [5.4, 0.08, 0.15]],
  };
  const GAIN: Record<Inst, number> = { marimba: 1, bell: 0.45, glass: 0.6 };
  let click: AudioBuffer | null = null;

  function strike(v: Voice, t: number) {
    const c = ctx!;
    const inst = v.inst ?? 'marimba';
    // (no marimba goes under C two octaves below middle C: what the score has lower is played an octave up)
    const f = 440 * Math.pow(2, (v.key + (inst === 'marimba' && v.key < 36 ? 12 : 0) - 69) / 12);
    const reg = Math.min(1, Math.max(0, (v.key - 27) / 70)); // 0 the lowest key in it, 1 the highest
    const ring = inst === 'marimba' ? 0.25 + 1.3 * (1 - reg) : inst === 'bell' ? 2.5 + 2 * (1 - reg) : 2.2;
    const peak = v.loud * 0.22 * GAIN[inst] * (0.8 + 0.4 * reg);
    const attack = v.bowed ? 0.35 + Math.random() * 0.3 : 0.004;
    const pan = c.createStereoPanner();
    pan.pan.value = Math.max(-0.6, Math.min(0.6, (v.key - 62) / 40 + (Math.random() - 0.5) * 0.2));
    pan.connect(input);
    // (and odd: now and then a bell's modes are a little out of their places, and a bar's note bends as it is hit)
    // (more often and further out the later it is)
    const odd = Math.random() < 0.05 + 0.35 * darkness ? 1 + (Math.random() - 0.5) * (0.02 + 0.06 * darkness) : 1;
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
    if (!v.bowed && inst !== 'glass') {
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
    const now = ctx.currentTime;
    if (phraseAt < now - 1) phraseAt = now + 0.1; // (fallen behind: start again from now)
    for (;;) {
      if (!queue.length) {
        const p = compose();
        queue = p.notes.map((v) => ({ t: phraseAt + when(v.at) * p.quarter, v }));
        phraseAt += p.length * p.quarter;
      }
      const { t, v } = queue[0];
      if (t > now + LOOKAHEAD) break;
      if (t >= now - 0.05) strike(v, Math.max(t, now));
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
    schedule();
  }
  function stop() {
    on = false;
    clearInterval(timer);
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
    /** how far into the years, 0 (1899) … 1 (1922): the later, the darker and the gloomier */
    years(d: number) { if (Math.abs(d - darkness) > 0.01) { darkness = d; setPresence(presence); } },
    play,
    stop,
    toggle() { if (on) stop(); else play(); },
    /** (dev) what it plays, as a stream to record */
    tap() {
      const c = wake(), dest = c.createMediaStreamDestination();
      master.connect(dest);
      return dest.stream;
    },
  };
}
