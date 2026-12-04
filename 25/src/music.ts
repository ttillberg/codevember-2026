// The discotheque's music: three tracks to choose from, Tresillo, Mantra and Click (?tracks=all has the two that are put by, too), and nothing loaded, every sound is made here from an
// oscillator or from noise through a filter. It starts with the first press or key, as a browser wants it; its dial
// and its three buttons are on the black block.
//   Tresillo  minimal techno on the happy side, F major at 124: a plucked tune that goes three, three, two
//   Tide      A minor at 120, four chords of four bars each under a rolling arpeggio whose filter opens over a phrase
//   Phase     D at 118: a figure of five notes against one of seven, so they never meet the bar the same way twice
//   Mantra    the hypnotic one, G minor (F Mixolydian) at 120: G minor, D minor, F, C minor seventh, held in a hall over a low note that throbs
//   Click     minimal techno with next to nothing in it, 127: a kick, clicks that turn against the bar, one note of a squelch

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const _ = null;

/** The instruments, on any context: a live one, or one that renders to a buffer. They know no song. */
function rig(ctx: BaseAudioContext) {
  const out = ctx.createGain();
  const drums = ctx.createGain();
  const tune = ctx.createGain(); // everything with a pitch: it ducks under the kick
  drums.connect(out);
  tune.connect(out);
  // an echo, each time round a little duller: how long is the track's to say
  const echo = ctx.createDelay(1);
  const back = ctx.createGain();
  back.gain.value = 0.36;
  const dull = ctx.createBiquadFilter();
  dull.type = 'lowpass';
  dull.frequency.value = 2600;
  echo.connect(dull).connect(back).connect(echo);
  back.connect(tune);

  const hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const grains = hiss.getChannelData(0);
  for (let i = 0; i < grains.length; i++) grains[i] = Math.random() * 2 - 1;
  const noise = (t: number, lasts: number) => {
    const src = ctx.createBufferSource();
    src.buffer = hiss;
    src.loop = true;
    src.start(t, Math.random() * 0.5);
    src.stop(t + lasts);
    return src;
  };
  /** A gain that is `peak` at t and gone `lasts` later. */
  const fading = (t: number, peak: number, lasts: number, attack = 0) => {
    const g = ctx.createGain();
    if (attack > 0) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + attack);
    } else g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + lasts);
    return g;
  };
  /** One that swells to `peak`, holds, and goes: for what is held `lasts` long. */
  const swelling = (t: number, peak: number, lasts: number, attack: number, release: number) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + Math.max(attack, lasts));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack, lasts) + release);
    return g;
  };
  const voice = (type: OscillatorType, freq: number, t: number, lasts: number, detune = 0) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    osc.detune.value = detune;
    osc.start(t);
    osc.stop(t + lasts);
    return osc;
  };
  const sweep = (type: BiquadFilterType, from: number, to: number, t: number, lasts: number, q = 1) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + lasts);
    return f;
  };
  const send = (from: AudioNode, much: number) => {
    const g = ctx.createGain();
    g.gain.value = much;
    from.connect(g).connect(echo);
  };
  // a soft clip, for what wants a little dirt of its own
  const bent = new Float32Array(512);
  for (let i = 0; i < bent.length; i++) bent[i] = Math.tanh(((i / (bent.length - 1)) * 2 - 1) * 2);
  // A hall, seven seconds of it, made the first time something is played in it: noise that dies away, not the same
  // in the left ear as in the right, and duller the longer it has rung. Only a track that asks for it pays for it
  let room: ConvolverNode | null = null;
  const hall = () => {
    if (room) return room;
    const LASTS = 7;
    const rate = ctx.sampleRate;
    const rung = ctx.createBuffer(2, Math.round(LASTS * rate), rate);
    for (let side = 0; side < 2; side++) {
      const data = rung.getChannelData(side);
      let kept = 0;
      for (let i = 0; i < data.length; i++) {
        const at = i / rate;
        const dullness = 0.25 + 0.6 * Math.min(at / 2, 1); // how much of the last sample is kept: a low filter that closes
        kept = kept * dullness + (Math.random() * 2 - 1) * (1 - dullness);
        data[i] = kept * Math.min(at / 0.03, 1) * Math.exp((-6.9 * at) / LASTS);
      }
    }
    room = ctx.createConvolver();
    room.buffer = rung;
    const wet = ctx.createGain();
    wet.gain.value = 1.6;
    room.connect(wet).connect(tune);
    return room;
  };

  return {
    out,
    setEcho(seconds: number) { echo.delayTime.setValueAtTime(seconds, 0); },
    /** `soft` is rounder and lower, for a track that is not in a hurry. */
    kick(t: number, soft = false) {
      const top = soft ? 128 : 160;
      const osc = voice('sine', top, t, 0.5);
      osc.frequency.setValueAtTime(top, t);
      osc.frequency.exponentialRampToValueAtTime(soft ? 44 : 47, t + (soft ? 0.11 : 0.09));
      osc.connect(fading(t, soft ? 0.86 : 1, soft ? 0.44 : 0.38)).connect(drums);
      tune.gain.setValueAtTime(soft ? 0.5 : 0.4, t);
      tune.gain.linearRampToValueAtTime(1, t + (soft ? 0.26 : 0.2));
    },
    hat(t: number, loud: number, open = false) {
      const high = ctx.createBiquadFilter();
      high.type = 'highpass';
      high.frequency.value = open ? 6500 : 8000;
      noise(t, open ? 0.2 : 0.06).connect(high).connect(fading(t, loud, open ? 0.16 : 0.035)).connect(drums);
    },
    /** A dry click, between a rim and a shaker. */
    tick(t: number, loud: number) {
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 5200;
      band.Q.value = 3;
      noise(t, 0.04).connect(band).connect(fading(t, loud, 0.022)).connect(drums);
    },
    /** A rim shot: a knock with a pitch, and a breath of noise on it. */
    rim(t: number, loud: number, pitch = 1700) {
      voice('triangle', pitch, t, 0.06).connect(fading(t, loud, 0.028)).connect(drums);
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 3200;
      band.Q.value = 2;
      noise(t, 0.03).connect(band).connect(fading(t, loud * 0.5, 0.016)).connect(drums);
    },
    /** A small low drum: a sine that falls a little as it is hit. */
    tom(t: number, midi: number, loud: number) {
      const f = hz(midi);
      const osc = voice('sine', f * 1.7, t, 0.32);
      osc.frequency.setValueAtTime(f * 1.7, t);
      osc.frequency.exponentialRampToValueAtTime(f, t + 0.05);
      osc.connect(fading(t, loud, 0.24, 0.002)).connect(tune);
    },
    /** One note of a squelch: a saw under a filter that rings, opened to `cutoff` and shut at once. `ring` is how much it rings. */
    blip(t: number, midi: number, loud: number, cutoff: number, ring: number) {
      const low = sweep('lowpass', cutoff, cutoff * 0.22, t, 0.13, ring);
      const g = fading(t, loud, 0.15, 0.003);
      voice('sawtooth', hz(midi), t, 0.2).connect(low);
      low.connect(g);
      g.connect(tune);
      send(g, 0.4);
    },
    clap(t: number, loud = 0.55) {
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1500;
      band.Q.value = 1.1;
      const g = ctx.createGain();
      // three hands, not quite together
      for (const late of [0, 0.011, 0.022]) {
        g.gain.setValueAtTime(loud, t + late);
        g.gain.exponentialRampToValueAtTime(loud * 0.15, t + late + 0.009);
      }
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      noise(t, 0.22).connect(band).connect(g).connect(drums);
    },
    bass(t: number, midi: number) {
      const low = sweep('lowpass', 760, 190, t, 0.13, 4);
      const g = fading(t, 0.42, 0.17, 0.004);
      voice('sawtooth', hz(midi), t, 0.2).connect(low);
      voice('sine', hz(midi), t, 0.2).connect(low);
      low.connect(g).connect(tune);
    },
    /** A long low note, all sine: the floor under a chord. */
    sub(t: number, midi: number, lasts: number) {
      voice('sine', hz(midi), t, lasts + 0.3).connect(swelling(t, 0.2, lasts, 0.05, 0.22)).connect(tune);
    },
    pluck(t: number, midi: number, loud: number) {
      const low = sweep('lowpass', 4200, 750, t, 0.13, 1.5);
      const g = fading(t, loud, 0.24, 0.004);
      voice('triangle', hz(midi), t, 0.3).connect(low);
      const edge = ctx.createGain();
      edge.gain.value = 0.22;
      voice('square', hz(midi), t, 0.3, 6).connect(edge).connect(low);
      low.connect(g);
      g.connect(tune);
      send(g, 0.5);
    },
    /** A short bright note whose filter is the caller's to open: `cutoff` in Hz. */
    arp(t: number, midi: number, loud: number, cutoff: number) {
      const low = sweep('lowpass', cutoff * 1.7, cutoff * 0.6, t, 0.11, 3);
      const g = fading(t, loud, 0.2, 0.003);
      voice('sawtooth', hz(midi), t, 0.26).connect(low);
      const edge = ctx.createGain();
      edge.gain.value = 0.3;
      voice('square', hz(midi), t, 0.26, 7).connect(edge).connect(low);
      low.connect(g);
      g.connect(tune);
      send(g, 0.45);
    },
    /** A bell: one sine bent by another, three times as fast, less and less as it rings. */
    bell(t: number, midi: number, loud: number) {
      const f = hz(midi);
      const carrier = voice('sine', f, t, 1.1);
      const bend = ctx.createGain();
      bend.gain.setValueAtTime(f * 1.5, t);
      bend.gain.exponentialRampToValueAtTime(f * 0.02, t + 0.4);
      voice('sine', f * 3.01, t, 1.1).connect(bend).connect(carrier.frequency);
      const g = fading(t, loud, 0.95, 0.004);
      carrier.connect(g);
      g.connect(tune);
      send(g, 0.6);
    },
    stab(t: number, root: number) {
      const low = sweep('lowpass', 1900, 520, t, 0.25, 2);
      const g = fading(t, 0.075, 0.3, 0.006);
      for (const [k, note] of [0, 4, 7, 14].entries()) voice('sawtooth', hz(53 + root + note), t, 0.36, (k - 1.5) * 7).connect(low);
      low.connect(g);
      g.connect(tune);
      g.connect(echo);
    },
    /** A chord held `lasts` long, soft: two saws a note, a little apart, well under a filter. */
    pad(t: number, midis: number[], lasts: number) {
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 950;
      low.Q.value = 0.7;
      const g = swelling(t, 0.045, lasts, 0.32, 0.5);
      for (const midi of midis) for (const off of [-6, 6]) voice('sawtooth', hz(midi), t, lasts + 0.9, off).connect(low);
      low.connect(g).connect(tune);
    },
    /** A chord that comes up slowly and takes its time to go, in a hall: two saws a note, one to each side and a
     * little apart, their pitch drifting together, under a low filter that opens while it is held. */
    wash(t: number, midis: number[], lasts: number, loud = 1) {
      const ATTACK = 1.1;
      const RELEASE = 4.5;
      const until = Math.max(ATTACK, lasts) + RELEASE;
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.Q.value = 0.6;
      low.frequency.setValueAtTime(620, t);
      low.frequency.linearRampToValueAtTime(1500, t + lasts * 0.7);
      low.frequency.linearRampToValueAtTime(700, t + until);
      const drift = ctx.createGain();
      drift.gain.value = 5; // cents
      voice('sine', 0.21, t, until).connect(drift);
      for (const [off, to] of [[-8, -0.7], [8, 0.7]]) {
        const side = ctx.createStereoPanner();
        side.pan.value = to;
        for (const midi of midis) {
          const saw = voice('sawtooth', hz(midi), t, until, off);
          drift.connect(saw.detune);
          saw.connect(side);
        }
        side.connect(low);
      }
      const g = swelling(t, 0.05 * loud, lasts, ATTACK, RELEASE);
      low.connect(g).connect(tune);
      const far = ctx.createGain();
      far.gain.value = 0.9;
      g.connect(far).connect(hall());
    },
    /** A low note held `lasts` long that throbs: at each of `knocks`, seconds into it, it is knocked down, and is
     * back `back` later. A sine and a triangle pushed a little into a soft clip, under a low filter. */
    drone(t: number, midi: number, lasts: number, knocks: number[], back: number) {
      const PEAK = 0.19;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(PEAK, t + 0.03);
      for (const at of knocks) {
        if (at < 0.04 || at + back > lasts - 0.05) continue;
        g.gain.setValueAtTime(PEAK * 0.4, t + at);
        g.gain.linearRampToValueAtTime(PEAK, t + at + back);
      }
      g.gain.setValueAtTime(PEAK, t + lasts - 0.04);
      g.gain.linearRampToValueAtTime(0.0001, t + lasts + 0.03);
      const push = ctx.createGain();
      push.gain.value = 0.55;
      const clip = ctx.createWaveShaper();
      clip.curve = bent;
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 340;
      low.Q.value = 0.7;
      voice('sine', hz(midi), t, lasts + 0.1).connect(push);
      const edge = ctx.createGain();
      edge.gain.value = 0.6;
      voice('triangle', hz(midi), t, lasts + 0.1).connect(edge).connect(push);
      push.connect(clip).connect(low).connect(g).connect(tune);
    },
    rise(t: number, lasts: number) {
      const band = sweep('bandpass', 500, 7000, t, lasts, 0.9);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.2, t + lasts);
      g.gain.linearRampToValueAtTime(0, t + lasts + 0.03);
      noise(t, lasts + 0.05).connect(band).connect(g).connect(drums);
    },
  };
}
type Kit = ReturnType<typeof rig>;

type Track = {
  name: string;
  bpm: number;
  swing: number; // every other sixteenth comes that much late, seconds
  echo: number; // sixteenths
  phrase: number; // bars: the last `rest` of them are without the kick, and a hiss rises into the next
  rest: number;
  from: number; // the bar the kick comes in at
  /** Sixteenth n of the song at time t, a sixteenth being `six` long. */
  step: (n: number, t: number, kit: Kit, six: number, full: boolean) => void;
};
/** Is there a kick on the beats of this bar. */
const kicked = (track: Track, bar: number) => bar >= track.from && bar % track.phrase < track.phrase - track.rest;

// ---- Tresillo. The tune, a bar a row, in semitones over the F above middle C
const TUNE: (number | null)[][] = [
  [0, _, _, 7, _, _, 4, _, _, 7, _, _, 9, _, 7, _],
  [0, _, _, 7, _, _, 4, _, _, 7, _, 12, _, 9, _, _],
  [5, _, _, 9, _, _, 12, _, _, 9, _, _, 14, _, 12, _],
  [4, _, _, 7, _, _, 0, _, _, 4, _, _, 7, _, _, _],
  [0, _, _, 7, _, _, 4, _, _, 7, _, _, 9, _, 7, _],
  [0, _, _, 7, _, _, 4, _, _, 12, _, 16, _, 12, _, _],
  [5, _, _, 9, _, _, 12, _, _, 9, _, _, 14, _, 12, _],
  [7, _, _, 11, _, _, 14, _, _, 11, _, _, 7, _, 4, 2],
];
const ROOTS = [0, 0, 5, 0, 0, 0, 5, 7]; // F F B♭ F, F F B♭ C
const OFF = [2, 3, 6, 10, 11, 14]; // never where the kick is
const tresillo: Track = {
  name: 'Tresillo', bpm: 124, swing: 0.012, echo: 3, phrase: 16, rest: 2, from: 0,
  // it comes in by layers: the tune after four bars, the chords after eight
  step(n, t, kit, six, full) {
    const bar = Math.floor(n / 16);
    const s = n % 16;
    const root = ROOTS[bar % 8];
    if (full && s % 4 === 0) kit.kick(t);
    if (s % 4 === 2) kit.hat(t, 0.2, s === 14 && bar % 2 === 1);
    else if (s % 2 === 1) kit.hat(t, 0.05 + 0.04 * Math.random());
    if (bar >= 2 && full && (s === 4 || s === 12)) kit.clap(t);
    if (bar >= 2 && full && OFF.includes(s)) kit.bass(t, 41 + root + (s === 11 ? 12 : 0));
    const note = TUNE[bar % 8][s];
    if (bar >= 4 && note !== null) kit.pluck(t, 65 + note, s % 4 === 0 ? 0.2 : 0.15);
    if (bar >= 8 && bar % 2 === 1 && s === 10) kit.stab(t, root);
    if (!full && bar % 16 === 14 && s === 0) kit.rise(t, six * 32);
  },
};

// ---- Tide. Four chords, four bars each: the five notes the arpeggio rolls over, the bass under them, the chord as
// it is held, and a slow line of bells over it, as [bar of the four, sixteenth, note]
const CHORDS: { tones: number[]; root: number; held: number[]; line: [number, number, number][] }[] = [
  { tones: [57, 64, 69, 72, 76], root: 33, held: [57, 60, 64, 71], line: [[0, 0, 76], [0, 12, 74], [1, 8, 72], [2, 0, 76], [2, 12, 79], [3, 8, 76]] }, // A minor
  { tones: [57, 65, 69, 72, 77], root: 29, held: [53, 57, 60, 67], line: [[0, 0, 77], [0, 12, 76], [1, 8, 72], [2, 0, 77], [2, 12, 81], [3, 8, 79]] }, // F
  { tones: [55, 64, 67, 72, 76], root: 24, held: [55, 60, 64, 67], line: [[0, 0, 76], [0, 12, 74], [1, 8, 72], [2, 0, 79], [2, 12, 76], [3, 8, 74]] }, // C
  { tones: [55, 62, 67, 71, 74], root: 31, held: [55, 59, 62, 69], line: [[0, 0, 74], [0, 12, 71], [1, 8, 74], [2, 0, 79], [2, 12, 76], [3, 8, 74]] }, // G
];
const ROLL = [0, 2, 3, 1, 2, 4, 3, 2, 0, 2, 3, 1, 2, 3, 4, 3]; // which of the five, sixteenth by sixteenth
const LEAN = [0, 3, 6, 10, 12]; // the ones it leans on
const tide: Track = {
  name: 'Tide', bpm: 120, swing: 0.006, echo: 3, phrase: 32, rest: 4, from: 4,
  // the arpeggio alone to begin with, dull; the kick after four bars, the bass and the hats after eight, the bells
  // after sixteen. Its filter opens all the way through the first phrase; after that it is widest where the kick
  // comes back, and closes and opens once in between
  step(n, t, kit, six, full) {
    const bar = Math.floor(n / 16);
    const s = n % 16;
    const chord = CHORDS[Math.floor(bar / 4) % 4];
    const through = ((bar % 32) + s / 16) / 32;
    const open = bar < 32 ? 0.2 + 0.8 * through : 0.6 + 0.4 * Math.cos(through * Math.PI * 2);
    kit.arp(t, chord.tones[ROLL[s]], LEAN.includes(s) ? 0.16 : 0.105, 430 * 11 ** open);
    if (s === 0) kit.pad(t, chord.held, six * 16);
    if (full && s % 4 === 0) kit.kick(t, true);
    if (bar >= 4 && s === 0) kit.sub(t, chord.root + 12, six * 13);
    if (bar >= 8) {
      if (s % 4 === 2) kit.hat(t, 0.14, s === 14 && bar % 4 === 3);
      else if (s % 2 === 1) kit.tick(t, 0.03 + 0.03 * Math.random());
      if (full && (s % 4 === 2 || (s === 11 && bar % 2 === 1))) kit.bass(t, chord.root + (s === 11 ? 24 : 12));
    }
    if (bar >= 16) {
      if (full && (s === 4 || s === 12)) kit.clap(t, 0.3);
      for (const [at, when, note] of chord.line) if (at === bar % 4 && when === s) kit.bell(t, note, 0.085);
    }
    if (bar % 32 === 28 && s === 0) kit.rise(t, six * 64);
  },
};

// ---- Phase. Two figures that are not as long as each other or as the bar, over a bass that moves every eight bars
const FIVE = [66, 69, 74, 71, 69];
const SEVEN = [78, _, 81, 76, _, 83, _];
const GROUND: { root: number; held: number[] }[] = [
  { root: 38, held: [50, 57, 62, 66] }, // D
  { root: 35, held: [47, 54, 59, 62] }, // B minor
  { root: 43, held: [43, 55, 59, 62] }, // G
  { root: 45, held: [45, 52, 57, 62] }, // A, with its fourth
];
const LIMP = [0, 3, 6, 10, 13]; // where the bass falls
const phase: Track = {
  name: 'Phase', bpm: 118, swing: 0, echo: 3, phrase: 32, rest: 4, from: 4,
  // the five alone, then the seven over it and the kick after four bars, the bass after eight, the hats after twelve
  step(n, t, kit, six, full) {
    const bar = Math.floor(n / 16);
    const s = n % 16;
    const ground = GROUND[Math.floor(bar / 8) % 4];
    const breath = 0.5 - 0.5 * Math.cos(((bar + s / 16) / 24) * Math.PI * 2);
    kit.arp(t, FIVE[n % 5], n % 5 === 0 ? 0.15 : 0.1, 650 * 6.5 ** breath);
    const high = SEVEN[n % 7];
    if (bar >= 4 && high !== null) kit.bell(t, high, 0.06);
    if (s === 0) kit.pad(t, ground.held, six * 16);
    if (full && s % 4 === 0) kit.kick(t, true);
    if (bar >= 8) {
      if (s === 3 || s === 11) kit.tick(t, 0.085);
      if (full && LIMP.includes(s)) kit.bass(t, ground.root + (s === 13 ? 12 : 0));
      if (s === 0) kit.sub(t, ground.root, six * 10);
    }
    if (bar >= 12 && s % 4 === 2) kit.hat(t, 0.13, s === 14 && bar % 4 === 3);
    if (bar >= 16 && full && s === 12) kit.clap(t, 0.26);
    if (bar % 32 === 28 && s === 0) kit.rise(t, six * 64);
  },
};

// ---- Mantra. G natural minor, which is F Mixolydian from its own first note: G A B♭ C D E♭ F. A loop of eight
// bars, four chords of two bars each: G minor, D minor, F, C minor with its seventh. What carries it is held: a low
// note that throbs, and each chord come up slowly in a hall. Over them one bar of sixteen notes in threes and twos,
// the same shape on each chord's notes, quiet, its filter opening and closing over sixteen bars
const SHAPE = [0, 1, 2, 0, 1, 2, 0, 1, 0, 1, 3, 0, 1, 2, 1, 4]; // which of a chord's five tones, sixteenth by sixteenth
const STRESSED = [0, 3, 6, 8, 11, 14]; // the first of each group
const UNDER: { root: number; held: number[]; tones: number[] }[] = [
  { root: 31, held: [62, 67, 70, 74], tones: [67, 70, 74, 79, 72] }, // G minor, on G1
  { root: 38, held: [62, 65, 69], tones: [65, 69, 74, 77, 72] }, // D minor, on D2
  { root: 41, held: [60, 65, 69, 72], tones: [65, 69, 72, 77, 75] }, // F, on F2, with its flat seventh said over it
  { root: 36, held: [60, 63, 67, 70], tones: [67, 70, 72, 79, 75] }, // C minor seventh, on C2
];
const BARS_EACH = 2;
const THROB = [3, 6, 11, 14]; // where the low note is knocked down, between the beats: on them the kick does it
const FALL: [number, number, number][] = [[1, 8, 86], [3, 4, 84], [5, 8, 81], [7, 0, 87], [7, 12, 86]]; // bells, as [bar of eight, sixteenth, note]: D, C, A, and E♭ D home
// It is in no hurry to begin. The beat alone; after four bars the chords, which take eight more to come all the way
// up; the low note under them at twelve, the hats at sixteen, the bar of sixteen notes at twenty, shut and quiet, its
// filter open for the first time just as the kick is taken away; and at thirty-two, with the kick back, the rest
const CHORDS_IN = 4;
const LOW_IN = 12;
const HATS_IN = 16;
const SAID_IN = 20;
const ALL_IN = 32;
const mantra: Track = {
  name: 'Mantra', bpm: 120, swing: 0, echo: 3, phrase: 32, rest: 4, from: 0,
  step(n, t, kit, six, full) {
    const bar = Math.floor(n / 16);
    const s = n % 16;
    if (full && s % 4 === 0) kit.kick(t);
    if (bar >= 2 && s % 2 === 1) kit.tick(t, 0.03 + 0.03 * Math.random());
    if (bar >= HATS_IN && s % 4 === 2) kit.hat(t, 0.14, s === 14 && bar % 8 === 7);
    if (bar % 32 === 28 && s === 0) kit.rise(t, six * 64);
    if (bar < CHORDS_IN) return;
    // the loop of eight bars begins where the chords do
    const under = UNDER[Math.floor((bar - CHORDS_IN) / BARS_EACH) % UNDER.length];
    if ((bar - CHORDS_IN) % BARS_EACH === 0 && s === 0) {
      const held = six * 16 * BARS_EACH;
      kit.wash(t, under.held, held, Math.min((bar - CHORDS_IN + 2) / 8, 1));
      if (bar >= LOW_IN) kit.drone(t, under.root, held, Array.from({ length: BARS_EACH }, (_n, b) => THROB.map((at) => (b * 16 + at) * six)).flat(), six * 0.9);
    }
    if (bar >= SAID_IN) {
      const since = bar - SAID_IN + s / 16;
      const breath = 0.5 - 0.5 * Math.cos((since / 16) * Math.PI * 2);
      kit.arp(t, under.tones[SHAPE[s]], (STRESSED.includes(s) ? 0.1 : 0.062) * Math.min(0.35 + since / 6, 1), 420 * 7 ** breath);
    }
    if (bar >= ALL_IN) {
      if (full && (s === 4 || s === 12)) kit.clap(t, 0.22);
      for (const [at, when, note] of FALL) if (at === (bar - CHORDS_IN) % 8 && when === s) kit.bell(t, note, 0.06);
    }
  },
};

// ---- Click. Minimal techno with as little in it as it stands up on: a kick, and clicks. Five clicks in the bar,
// as evenly as five go into sixteen, and the five turned one sixteenth on every four bars, so the bar is never
// quite the one before; a rim shot every third sixteenth, which is not the bar's count; one low drum off the beat;
// and after sixteen bars one note of a squelch, the same one, whose filter opens and shuts over thirty-two. No chord
const FIVE_IN = [0, 3, 6, 10, 13];
const SQUELCH = [2, 5, 11];
const click: Track = {
  name: 'Click', bpm: 127, swing: 0.008, echo: 3, phrase: 32, rest: 2, from: 0,
  step(n, t, kit, six, full) {
    const bar = Math.floor(n / 16);
    const s = n % 16;
    if (full && s % 4 === 0) kit.kick(t);
    if (FIVE_IN.includes((s + Math.floor(bar / 4)) % 16)) kit.tick(t, s % 4 === 0 ? 0.05 : 0.11);
    // the threes go for twelve bars in sixteen, and are missed for four
    if (bar >= 4 && full && n % 3 === 0 && bar % 16 < 12) kit.rim(t, n % 6 === 0 ? 0.13 : 0.08);
    if (bar >= 8) {
      if (s % 4 === 2) kit.hat(t, s === 14 ? 0.16 : 0.11);
      if (full && (s === 7 || (s === 14 && bar % 2 === 1))) kit.tom(t, 41, 0.36);
    }
    if (bar >= 16) {
      const open = 0.5 - 0.5 * Math.cos(((bar - 16 + s / 16) / 32) * Math.PI * 2);
      const turn = bar % 4 === 3 && s === 13; // once in four bars a second note, a semitone over the first
      if (SQUELCH.includes(s) || turn) kit.blip(t, turn ? 54 : 53, s === 5 ? 0.08 : 0.055, 320 * 10 ** open, 3 + 6 * open);
    }
    // the last two bars of a phrase are without the kick: a roll on the rim in its place, closer and louder and higher
    if (!full) {
      const into = (bar % 2) * 16 + s; // 0 … 31, the phrase being an even number of bars
      if (into >= 16 || s % 2 === 0) kit.rim(t, 0.14 + 0.3 * (into / 32), 1500 + into * 14);
      if (into >= 28) kit.rim(t + six / 2, 0.36, 1500 + into * 14);
    }
  },
};

// Tide and Phase are put by for now: ?tracks=all has them back, between the two
const TRACKS = new URLSearchParams(location.search).get('tracks') === 'all' ? [tresillo, tide, phase, mantra, click] : [tresillo, mantra, click];
const sixteenth = (track: Track) => 60 / track.bpm / 4;
/** One sixteenth of a track played into a kit, late if it is the track's to swing. */
const play = (track: Track, kit: Kit, n: number, at: number) => track.step(n, at + (n % 2 ? track.swing : 0), kit, sixteenth(track), kicked(track, Math.floor(n / 16)));

/** How loud for a dial at v, 0 … 1: the middle of it is a room's worth. */
const loudness = (v: number) => v ** 1.6 * 0.9;
/** And how much of it goes through the fuzz: none up to seven tenths, then more and more. */
const overdrive = (v: number) => {
  const x = Math.min(1, Math.max(0, (v - 0.7) / 0.3));
  return x * x * (3 - 2 * x);
};

/** From the instruments to the speakers: a fuzz beside the clean sound, the dial, and a limiter to be safe. */
function desk(ctx: BaseAudioContext, v: number) {
  const from = ctx.createGain(); // what the instruments are plugged into
  const clean = ctx.createGain();
  const push = ctx.createGain();
  push.gain.value = 5;
  const fuzz = ctx.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / (curve.length - 1)) * 2 - 1) * 4);
  fuzz.curve = curve;
  fuzz.oversample = '2x';
  const dirty = ctx.createGain();
  const level = ctx.createGain();
  from.connect(clean).connect(level);
  from.connect(push).connect(fuzz).connect(dirty).connect(level);
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 4;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.12;
  // a compressor makes up for what it takes off, here nearly twice over: take that back, and some more, so that the
  // dial all the way up is loud and not a phone's speaker at its end
  const trim = ctx.createGain();
  trim.gain.value = 0.4;
  level.connect(limiter).connect(trim).connect(ctx.destination);
  const set = (to: number, soon = 0) => {
    const d = overdrive(to);
    const aim = (p: AudioParam, value: number) => (soon > 0 ? p.setTargetAtTime(value, ctx.currentTime, soon) : p.setValueAtTime(value, 0));
    aim(level.gain, loudness(to));
    aim(clean.gain, 1 - d * 0.55);
    aim(dirty.gain, d * 0.36);
  };
  set(v);
  return { input: from, level, set };
}

const BANDS = 12;
const OCTAVES = 8; // that the bands share, from 45 Hz up
let ctx: AudioContext | null = null;
let kit: Kit | null = null;
let live: ReturnType<typeof desk> | null = null;
let analyser: AnalyserNode | null = null;
let bins: Uint8Array<ArrayBuffer> | null = null;
let chosen = 0; // which track
let began = 0; // the context's time at the track's sixteenth 0
let next = 0; // the sixteenth to be scheduled next
let volume = 0.5;
let before = 0.5; // what it was, while it is muted
let paused = false; // by its key: a tab that comes back does not start it again
// The notes are written from a timer of the page's, a little ahead of the clock. A page that is held up (a phone
// building its shaders holds it for a second at a time) comes back to find that little played out, and the music
// has a hole in it. So while the page says it is busy the notes are written well ahead, and for a while after any
// time the timer came back late: what is held up once is held up again
const AHEAD = 0.18, AHEAD_LATE = 1, AHEAD_BUSY = 2.5;
let busy = false; // the page is building: main.ts says
let fired = 0; // when the timer last came, by the page's clock
let late = 0; // until when it is taken to be held up
let told: (() => void) | null = null; // whoever wants to know that it began to play, or stopped
const heard = new Float32Array(BANDS);
/** Seconds into the track, as it is heard now; silent, by `clock`. */
const heardAt = (clock: number) => (ctx && ctx.state === 'running' ? ctx.currentTime - (ctx.outputLatency || 0) - began : clock);

export const music = {
  BANDS,
  tracks: TRACKS.map((track) => track.name),
  get track() { return chosen; },
  get volume() { return volume; },
  get playing() { return ctx?.state === 'running'; },
  get paused() { return paused; },
  /** As the browser has it: running, suspended, or none yet. */
  get state() { return ctx ? `${ctx.state}, ${ctx.sampleRate} Hz` : 'none'; },
  /** It should be playing and the browser has not let it: no gesture yet that counts, or a call, or the lock screen. */
  get locked() { return ctx !== null && ctx.state !== 'running' && !paused && !document.hidden; },
  /** Call `fn` whenever it begins to play or stops. */
  watch(fn: () => void) { told = fn; },
  /** Call it from every press and key: before one a browser plays nothing, and which of them count is the browser's
   *  to say. True the time it begins. */
  start() {
    if (ctx) { if (ctx.state !== 'running' && !document.hidden && !paused) void ctx.resume().catch(() => {}); return false; } // an iPhone's may be 'interrupted'
    // on an iPhone: through the silent switch, as a player's sound is and not a ringtone's
    try {
      const session = (navigator as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
    } catch {}
    ctx = new AudioContext({ latencyHint: 'playback' });
    ctx.addEventListener('statechange', () => told?.());
    void ctx.resume().catch(() => {});
    live = desk(ctx, volume);
    kit = rig(ctx);
    kit.setEcho(sixteenth(TRACKS[chosen]) * TRACKS[chosen].echo);
    kit.out.connect(live.input);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.55;
    analyser.minDecibels = -92;
    analyser.maxDecibels = -8;
    live.level.connect(analyser);
    bins = new Uint8Array(analyser.frequencyBinCount);
    began = ctx.currentTime + 0.12;
    next = 0;
    setInterval(() => {
      const at = performance.now();
      if (fired && at - fired > 100) late = at + 10000;
      fired = at;
      if (!ctx || !kit || ctx.state !== 'running') return;
      const ahead = busy ? AHEAD_BUSY : at < late ? AHEAD_LATE : AHEAD;
      const track = TRACKS[chosen];
      const six = sixteenth(track);
      // a tab that slept has missed some: skip them, and stay on the beat
      const behind = Math.floor((ctx.currentTime - (began + next * six)) / six);
      if (behind > 0) next += behind + 1;
      while (began + next * six < ctx.currentTime + ahead) { play(track, kit, next, began + next * six); next++; }
    }, 25);
    document.addEventListener('visibilitychange', () => { if (ctx && (document.hidden || !paused)) void (document.hidden ? ctx.suspend() : ctx.resume()); });
    return true;
  },
  /** The page is busy, or no longer: busy, the notes are written far ahead, so that a page held up does not hold
   *  the music up. */
  hold(on: boolean) { busy = on; },
  /** Stopped where it is, and on again from there. */
  pause(stop = !paused) {
    if (!ctx) return;
    paused = stop;
    void (paused ? ctx.suspend() : ctx.resume());
  },
  /** Another track, from its beginning, and playing if it was stopped. The band that played is faded out and
   *  unplugged, with whatever of it was still to ring, and a new one plays the next. */
  setTrack(i: number) {
    const to = ((Math.round(i) % TRACKS.length) + TRACKS.length) % TRACKS.length;
    if (to === chosen) return;
    chosen = to;
    if (!ctx || !kit || !live) return;
    this.pause(false);
    const old = kit.out;
    old.gain.setTargetAtTime(0, ctx.currentTime, 0.06);
    setTimeout(() => old.disconnect(), 600);
    kit = rig(ctx);
    kit.setEcho(sixteenth(TRACKS[chosen]) * TRACKS[chosen].echo);
    kit.out.connect(live.input);
    began = ctx.currentTime + 0.35;
    next = 0;
  },
  setVolume(v: number) {
    if (!Number.isFinite(v)) return;
    volume = Math.min(1, Math.max(0, v));
    live?.set(volume, 0.03);
  },
  mute() {
    if (volume > 0) { before = volume; this.setVolume(0); } else this.setVolume(before || 0.5);
  },
  /** How far into the dial's last stretch it is, 0 … 1: there the sound breaks up, and the room with it. */
  get over() { return overdrive(volume); },
  /** The kick as it is heard now, 1 on the beat and gone before the next. Silent, it keeps time by `clock`, seconds. */
  beat(clock: number) {
    const track = TRACKS[chosen];
    const beats = heardAt(clock) / (sixteenth(track) * 4);
    if (beats < 0 || paused) return 0;
    return ctx && !kicked(track, Math.floor(beats / 4)) ? 0 : Math.exp(-(beats % 1) * 6.5);
  },
  /** Where in the track it is, in sixteenths, as it is heard now: under 0 in the moment before a track's first.
   *  Silent, it keeps time by `clock`, seconds. */
  sixteenths(clock: number) {
    return heardAt(clock) / sixteenth(TRACKS[chosen]);
  },
  /** What is playing, in twelve bands from the bass up, each 0 … 1. */
  bands() {
    if (!analyser || !bins || !ctx || ctx.state !== 'running') return heard.fill(0);
    analyser.getByteFrequencyData(bins);
    const perBin = ctx.sampleRate / analyser.fftSize;
    for (let b = 0; b < BANDS; b++) {
      const from = Math.max(1, Math.round((45 * 2 ** ((b * OCTAVES) / BANDS)) / perBin));
      const to = Math.max(from + 1, Math.round((45 * 2 ** (((b + 1) * OCTAVES) / BANDS)) / perBin));
      // the power in the band, all its bins together: a hat is thin in each of them, and wide. The top gets a lift
      let power = 0;
      for (let i = from; i < to && i < bins.length; i++) if (bins[i] > 0) power += 10 ** ((-92 + (bins[i] / 255) * 84) / 10);
      heard[b] = power > 0 ? Math.min(1, Math.max(0, (10 * Math.log10(power) + 68 + b * 1.7) / 58)) : 0;
    }
    return heard;
  },
  /** dev: some seconds of a track rendered to a buffer, and how loud that came out. Nothing is played. */
  async measure(seconds = 8, at = 0.5, fromBar = 0, which = chosen) {
    const rate = 44100;
    const track = TRACKS[which];
    const six = sixteenth(track);
    const off = new OfflineAudioContext(1, Math.round(seconds * rate), rate);
    const band = rig(off);
    band.setEcho(six * track.echo);
    band.out.connect(desk(off, at).input);
    for (let n = 0; n * six < seconds; n++) play(track, band, fromBar * 16 + n, n * six);
    const data = (await off.startRendering()).getChannelData(0);
    let peak = 0;
    let sum = 0;
    let nan = 0;
    const perBeat: number[] = [];
    for (let i = 0; i < data.length; i++) {
      const x = data[i];
      if (!Number.isFinite(x)) { nan++; continue; }
      peak = Math.max(peak, Math.abs(x));
      sum += x * x;
      const k = Math.floor(i / rate / (six * 4));
      perBeat[k] = (perBeat[k] ?? 0) + x * x;
    }
    return { peak, rms: Math.sqrt(sum / data.length), nan, perBeat: perBeat.map((e) => Math.round(Math.sqrt(e / (rate * six * 4)) * 1000) / 1000) };
  },
};
