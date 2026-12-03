// The discotheque's music: a little minimal techno on the happy side, in F major at 124 beats a minute. Nothing is
// loaded, every sound is made here: a kick, hats, a clap, a bass on the off beats and a plucked tune with an echo.
// It starts with the first press or key, as a browser wants it, and its dial is on the black block.

const BPM = 124;
const SIXTEENTH = 60 / BPM / 4;
const BEAT = SIXTEENTH * 4;
const SWING = 0.012; // every other sixteenth comes that much late
const PHRASE = 16; // bars: the last two of them are without the kick, and a hiss rises into the next
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

const _ = null;
// the tune, a bar a row, in semitones over the F above middle C: three, three and two, as a tresillo goes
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
const BASS = [2, 3, 6, 10, 11, 14]; // never where the kick is

/** Is there a kick on the beats of this bar. */
const kicked = (bar: number) => bar % PHRASE < PHRASE - 2;

/** The instruments, on any context: a live one, or one that renders to a buffer. */
function rig(ctx: BaseAudioContext) {
  const out = ctx.createGain();
  const drums = ctx.createGain();
  const tune = ctx.createGain(); // everything with a pitch: it ducks under the kick
  drums.connect(out);
  tune.connect(out);
  // an echo three sixteenths long, each time round a little duller
  const echo = ctx.createDelay(1);
  echo.delayTime.value = SIXTEENTH * 3;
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

  function kick(t: number) {
    const osc = voice('sine', 160, t, 0.42);
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.exponentialRampToValueAtTime(47, t + 0.09);
    osc.connect(fading(t, 1, 0.38)).connect(drums);
    tune.gain.setValueAtTime(0.4, t);
    tune.gain.linearRampToValueAtTime(1, t + 0.2);
  }
  function hat(t: number, loud: number, open = false) {
    const high = ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = open ? 6500 : 8000;
    noise(t, open ? 0.2 : 0.06).connect(high).connect(fading(t, loud, open ? 0.16 : 0.035)).connect(drums);
  }
  function clap(t: number) {
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1500;
    band.Q.value = 1.1;
    const g = ctx.createGain();
    // three hands, not quite together
    for (const late of [0, 0.011, 0.022]) {
      g.gain.setValueAtTime(0.55, t + late);
      g.gain.exponentialRampToValueAtTime(0.08, t + late + 0.009);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    noise(t, 0.22).connect(band).connect(g).connect(drums);
  }
  function bass(t: number, midi: number) {
    const low = sweep('lowpass', 760, 190, t, 0.13, 4);
    const g = fading(t, 0.42, 0.17, 0.004);
    voice('sawtooth', hz(midi), t, 0.2).connect(low);
    voice('sine', hz(midi), t, 0.2).connect(low);
    low.connect(g).connect(tune);
  }
  function pluck(t: number, midi: number, loud: number) {
    const low = sweep('lowpass', 4200, 750, t, 0.13, 1.5);
    const g = fading(t, loud, 0.24, 0.004);
    voice('triangle', hz(midi), t, 0.3).connect(low);
    const edge = ctx.createGain();
    edge.gain.value = 0.22;
    voice('square', hz(midi), t, 0.3, 6).connect(edge).connect(low);
    low.connect(g);
    g.connect(tune);
    const send = ctx.createGain();
    send.gain.value = 0.5;
    g.connect(send).connect(echo);
  }
  function stab(t: number, root: number) {
    const low = sweep('lowpass', 1900, 520, t, 0.25, 2);
    const g = fading(t, 0.075, 0.3, 0.006);
    for (const [k, note] of [0, 4, 7, 14].entries()) voice('sawtooth', hz(53 + root + note), t, 0.36, (k - 1.5) * 7).connect(low);
    low.connect(g);
    g.connect(tune);
    g.connect(echo);
  }
  function rise(t: number, lasts: number) {
    const band = sweep('bandpass', 500, 7000, t, lasts, 0.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + lasts);
    g.gain.linearRampToValueAtTime(0, t + lasts + 0.03);
    noise(t, lasts + 0.05).connect(band).connect(g).connect(drums);
  }

  /** Sixteenth n of the song, at time t. It comes in by layers: the tune after four bars, the chords after eight. */
  function step(n: number, at: number) {
    const bar = Math.floor(n / 16);
    const s = n % 16;
    const t = at + (s % 2 ? SWING : 0);
    const root = ROOTS[bar % 8];
    const full = kicked(bar);
    if (full && s % 4 === 0) kick(t);
    if (s % 4 === 2) hat(t, 0.2, s === 14 && bar % 2 === 1);
    else if (s % 2 === 1) hat(t, 0.05 + 0.04 * Math.random());
    if (bar >= 2 && full && (s === 4 || s === 12)) clap(t);
    if (bar >= 2 && full && BASS.includes(s)) bass(t, 41 + root + (s === 11 ? 12 : 0));
    const note = TUNE[bar % 8][s];
    if (bar >= 4 && note !== null) pluck(t, 65 + note, s % 4 === 0 ? 0.2 : 0.15);
    if (bar >= 8 && bar % 2 === 1 && s === 10) stab(t, root);
    if (!full && bar % PHRASE === PHRASE - 2 && s === 0) rise(t, BEAT * 8);
  }
  return { out, step };
}

/** How loud for a dial at v, 0 … 1: the middle of it is a room's worth. */
const loudness = (v: number) => v ** 1.6 * 0.9;
/** And how much of it goes through the fuzz: none up to seven tenths, then more and more. */
const overdrive = (v: number) => {
  const x = Math.min(1, Math.max(0, (v - 0.7) / 0.3));
  return x * x * (3 - 2 * x);
};

/** From the instruments to the speakers: a fuzz beside the clean sound, the dial, and a limiter to be safe. */
function desk(ctx: BaseAudioContext, from: AudioNode, v: number) {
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
  // a compressor makes up for what it takes off, here nearly twice over: take that back
  const trim = ctx.createGain();
  trim.gain.value = 0.6;
  level.connect(limiter).connect(trim).connect(ctx.destination);
  const set = (to: number, soon = 0) => {
    const d = overdrive(to);
    const aim = (p: AudioParam, value: number) => (soon > 0 ? p.setTargetAtTime(value, ctx.currentTime, soon) : p.setValueAtTime(value, 0));
    aim(level.gain, loudness(to));
    aim(clean.gain, 1 - d * 0.55);
    aim(dirty.gain, d * 0.5);
  };
  set(v);
  return { level, set };
}

const BANDS = 12;
const OCTAVES = 8; // that the bands share, from 45 Hz up
let ctx: AudioContext | null = null;
let live: ReturnType<typeof desk> | null = null;
let analyser: AnalyserNode | null = null;
let bins: Uint8Array<ArrayBuffer> | null = null;
let began = 0; // the context's time at sixteenth 0
let volume = 0.5;
let before = 0.5; // what it was, while it is muted
const heard = new Float32Array(BANDS);

export const music = {
  BANDS,
  get volume() { return volume; },
  get playing() { return ctx?.state === 'running'; },
  /** Call it from a press or a key: before one a browser plays nothing. */
  start() {
    if (ctx) { if (ctx.state === 'suspended' && !document.hidden) void ctx.resume(); return; }
    ctx = new AudioContext({ latencyHint: 'playback' });
    const band = rig(ctx);
    live = desk(ctx, band.out, volume);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.55;
    analyser.minDecibels = -92;
    analyser.maxDecibels = -8;
    live.level.connect(analyser);
    bins = new Uint8Array(analyser.frequencyBinCount);
    began = ctx.currentTime + 0.12;
    let n = 0;
    setInterval(() => {
      if (!ctx || ctx.state !== 'running') return;
      // a tab that slept has missed some: skip them, and stay on the beat
      const behind = Math.floor((ctx.currentTime - (began + n * SIXTEENTH)) / SIXTEENTH);
      if (behind > 0) n += behind + 1;
      while (began + n * SIXTEENTH < ctx.currentTime + 0.18) { band.step(n, began + n * SIXTEENTH); n++; }
    }, 25);
    document.addEventListener('visibilitychange', () => { if (ctx) void (document.hidden ? ctx.suspend() : ctx.resume()); });
  },
  setVolume(v: number) {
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
    let at = clock;
    if (ctx && ctx.state === 'running') {
      at = ctx.currentTime - (ctx.outputLatency || 0) - began;
      if (at < 0) return 0;
    }
    const beats = at / BEAT;
    return ctx && !kicked(Math.floor(beats / 4)) ? 0 : Math.exp(-(beats % 1) * 6.5);
  },
  /** Where in the song it is, in sixteenths, as it is heard now. Silent, it keeps time by `clock`, seconds. */
  sixteenths(clock: number) {
    const at = ctx && ctx.state === 'running' ? Math.max(0, ctx.currentTime - (ctx.outputLatency || 0) - began) : clock;
    return at / SIXTEENTH;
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
  /** dev: the first seconds of it rendered to a buffer, and how loud that came out. Nothing is played. */
  async measure(seconds = 8, at = 0.5, fromBar = 0) {
    const rate = 44100;
    const off = new OfflineAudioContext(1, Math.round(seconds * rate), rate);
    const band = rig(off);
    desk(off, band.out, at);
    for (let n = 0; n * SIXTEENTH < seconds; n++) band.step(fromBar * 16 + n, n * SIXTEENTH);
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
      const k = Math.floor(i / rate / BEAT);
      perBeat[k] = (perBeat[k] ?? 0) + x * x;
    }
    return { peak, rms: Math.sqrt(sum / data.length), nan, perBeat: perBeat.map((e) => Math.round(Math.sqrt(e / (rate * BEAT)) * 1000) / 1000) };
  },
};
