// The garden's own sound, under the music (music.ts): by the pond, wind in gusts, the water lapping and now
// and then a drop, and a wind chime that rings when the wind rises; birds everywhere, and more of them away
// from it; and up among the flowers (from the Clos Normand on: `away`), no wind and no water but bees, a hum
// of many and now and then one going by. All of it made here, of noise and oscillators; nothing recorded. The
// further into the years, the more wind and the fewer birds by the water, and the chime goes to minor and a little out of
// tune, as the music does.
//
// The wind is a slow random walk, `gust`, 0 … 1: each few seconds a new aim, and the air goes to it over a
// second or two. It opens the wind's filter, lifts its whistle, and strikes the chime.

export type AmbienceMix = { wind: number; water: number; birds: number; chimes: number; bees: number };

const smooth = (x: number, a: number, b: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** `bed`: where the wind and the water go (no room on them: a reverb on noise is only more noise); `near`:
 * where the birds and the chime go, into the room as the music does. */
export function createAmbience(c: AudioContext, bed: AudioNode, near: AudioNode, mix: AmbienceMix, dark: () => number, away: () => number) {
  const rate = c.sampleRate;
  // noise: white, and brown (white summed, for the water's low rumble), three seconds each, looped
  const white = c.createBuffer(2, rate * 3, rate), brown = c.createBuffer(2, rate * 3, rate);
  for (let ch = 0; ch < 2; ch++) {
    const w = white.getChannelData(ch), b = brown.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < w.length; i++) {
      w[i] = Math.random() * 2 - 1;
      last = (last + 0.02 * w[i]) / 1.02;
      b[i] = last * 3.5;
    }
  }
  const loop = (buffer: AudioBuffer) => {
    const s = c.createBufferSource();
    s.buffer = buffer;
    s.loop = true;
    s.loopStart = Math.random() * 2;
    s.start(0, s.loopStart);
    return s;
  };

  // ── the wind: a broad rush whose filter opens with the gust, and a thin whistle over it in the strong ones
  const windGain = c.createGain(), rush = c.createBiquadFilter(), whistle = c.createBiquadFilter(), whistleGain = c.createGain();
  rush.type = 'lowpass';
  rush.Q.value = 0.6;
  whistle.type = 'bandpass';
  whistle.Q.value = 9;
  whistleGain.gain.value = 0;
  const air = loop(white);
  air.connect(rush).connect(windGain).connect(bed);
  air.connect(whistle).connect(whistleGain).connect(windGain);
  windGain.gain.value = 0;

  // ── the water: a low lapping bed that swells slowly, short laps against the bank, and a drop now and then
  const waterGain = c.createGain(), deep = c.createBiquadFilter(), swell = c.createGain(), lfo = c.createOscillator(), lfoDepth = c.createGain();
  deep.type = 'lowpass';
  deep.frequency.value = 420;
  swell.gain.value = 0.6;
  lfo.frequency.value = 0.13;
  lfoDepth.gain.value = 0.35;
  lfo.connect(lfoDepth).connect(swell.gain);
  lfo.start();
  loop(brown).connect(deep).connect(swell).connect(waterGain).connect(bed);
  waterGain.gain.value = 0;

  const birdGain = c.createGain(), chimeGain = c.createGain(), beeGain = c.createGain();
  birdGain.connect(near);
  chimeGain.connect(near);
  beeGain.connect(bed);
  beeGain.gain.value = 0;

  // ── the bees: a hum of many off among the flowers (saws, their wings beating, muffled), and now and then one
  // that comes by, nearer, going from one side to the other. Their notes are the Gymnopédie's, so they never
  // sound against it: D, E, G and A, in both its major and the minor it turns to (music.ts), a hair apart for
  // the many, and one going by drops only a little as it passes, staying on its note
  const BEES = [146.83, 164.81, 196.0, 220.0]; // D3, E3, G3, A3
  const hum = c.createGain(), humTone = c.createBiquadFilter();
  humTone.type = 'lowpass';
  humTone.frequency.value = 700;
  hum.gain.value = 0.25;
  for (const f of [146.83, 196.0, 196.0, 220.0]) {
    const o = c.createOscillator(), wings = c.createOscillator(), depth = c.createGain(), g = c.createGain();
    o.type = 'sawtooth';
    o.frequency.value = f * rand(0.997, 1.003);
    wings.frequency.value = rand(0.15, 0.4); // (each swells and fades on its own, as bees come and go on the flowers)
    depth.gain.value = 0.5;
    g.gain.value = 0.5;
    wings.connect(depth).connect(g.gain);
    o.connect(g).connect(humTone);
    o.start();
    wings.start();
  }
  humTone.connect(hum).connect(beeGain);
  function bee(t: number) {
    const len = rand(1.4, 3.8), f = BEES[Math.floor(Math.random() * BEES.length)], side = Math.random() < 0.5 ? -1 : 1;
    const o = c.createOscillator(), o2 = c.createOscillator(), buzz = c.createBiquadFilter(), g = c.createGain(), wings = c.createOscillator(), depth = c.createGain(), pan = c.createStereoPanner();
    o.type = 'sawtooth';
    o2.type = 'sawtooth';
    o.frequency.setValueAtTime(f * 1.012, t);
    o.frequency.linearRampToValueAtTime(f * 0.988, t + len);
    o2.frequency.setValueAtTime(f * 1.012 * 1.004, t);
    o2.frequency.linearRampToValueAtTime(f * 0.988 * 1.004, t + len);
    buzz.type = 'bandpass';
    buzz.frequency.value = f * 4;
    buzz.Q.value = 0.7;
    wings.frequency.value = rand(10, 16);
    depth.gain.value = 0.25;
    wings.connect(depth).connect(g.gain);
    const peak = rand(0.35, 0.8);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + len * rand(0.35, 0.6));
    g.gain.linearRampToValueAtTime(0, t + len);
    pan.pan.setValueAtTime(-0.8 * side, t);
    pan.pan.linearRampToValueAtTime(0.8 * side, t + len);
    o.connect(buzz);
    o2.connect(buzz);
    buzz.connect(g).connect(pan).connect(beeGain);
    for (const n of [o, o2, wings]) { n.start(t); n.stop(t + len + 0.05); }
  }

  let nextBee = 0;

  let gust = 0.3, aim = 0.3, nextAim = 0, nextLap = 0, nextDrop = 0, nextBird = 0;

  function lap(t: number) {
    const s = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
    s.buffer = white;
    bp.type = 'bandpass';
    bp.frequency.value = rand(350, 900);
    bp.Q.value = 1.4;
    const peak = rand(0.15, 0.4);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + rand(0.05, 0.12));
    g.gain.setTargetAtTime(0, t + 0.12, rand(0.12, 0.3));
    s.connect(bp).connect(g).connect(waterGain);
    s.start(t, Math.random() * 2);
    s.stop(t + 1.5);
  }
  function drop(t: number) {
    // a plip: a sine that rises fast and is gone
    const o = c.createOscillator(), g = c.createGain(), f = rand(700, 1500);
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * rand(1.4, 1.9), t + 0.05);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(rand(0.04, 0.1), t + 0.005);
    g.gain.setTargetAtTime(0, t + 0.01, 0.025);
    o.connect(g).connect(waterGain);
    o.start(t);
    o.stop(t + 0.2);
  }

  // ── the birds: three kinds, from somewhere round the pond, nearer and further
  function tone(t: number, out: AudioNode, f0: number, f1: number, len: number, peak: number) {
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + len);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + Math.min(0.012, len / 4));
    g.gain.setValueAtTime(peak, t + len * 0.6);
    g.gain.linearRampToValueAtTime(0, t + len);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + len + 0.02);
  }
  function bird(t: number) {
    const pan = c.createStereoPanner(), far = c.createBiquadFilter(), g = c.createGain();
    const distance = Math.random();
    pan.pan.value = rand(-0.85, 0.85);
    far.type = 'lowpass';
    far.frequency.value = 9000 - 5500 * distance;
    g.gain.value = 0.9 - 0.65 * distance;
    pan.connect(far).connect(g).connect(birdGain);
    const kind = Math.random();
    if (kind < 0.45) {
      // a warbler: a run of quick chirps, falling
      const f = rand(3000, 5200), n = Math.floor(rand(3, 9)), gap = rand(0.085, 0.14);
      for (let i = 0; i < n; i++) tone(t + i * gap * rand(0.9, 1.1), pan, f * rand(0.95, 1.08), f * rand(0.6, 0.8), rand(0.04, 0.08), rand(0.5, 1));
    } else if (kind < 0.8) {
      // a whistler: two or three clear notes, a little sliding
      const f = rand(1900, 3200), n = Math.floor(rand(2, 4));
      let at = t;
      for (let i = 0; i < n; i++) {
        const a = f * (i % 2 ? rand(0.8, 0.9) : 1), len = rand(0.16, 0.32);
        tone(at, pan, a, a * rand(0.97, 1.05), len, 0.6);
        at += len + rand(0.05, 0.12);
      }
    } else {
      // a trill: a fast run of the same short note
      const f = rand(4200, 6200), n = Math.floor(rand(10, 22)), gap = rand(0.022, 0.032);
      for (let i = 0; i < n; i++) tone(t + i * gap, pan, f, f * 0.92, gap * 0.7, 0.45 * (1 - (i / n) * 0.5));
    }
  }

  // ── the chime: six tubes, A5 to A6 in the key of the first Gymnopédie (A B D E F♯ A); a tube's modes, as a
  // bar's free at both ends, ring long. In the late years F♯ and B go down a half step, and the tubes drift.
  const TUBES = [81, 83, 86, 88, 90, 93];
  const CHIME: [number, number, number][] = [[1, 1, 1], [2.756, 0.45, 0.55], [5.404, 0.18, 0.3], [8.933, 0.07, 0.18]];
  function chime(t: number, strength: number) {
    const d = dark();
    let key = TUBES[Math.floor(Math.random() * TUBES.length)];
    if (Math.random() < smooth(d, 0.1, 0.6) && [6, 11].includes(key % 12)) key -= 1;
    const f = 440 * Math.pow(2, (key - 69) / 12) * (1 + (Math.random() - 0.5) * 0.012 * d);
    const pan = c.createStereoPanner();
    pan.pan.value = rand(-0.25, 0.25);
    pan.connect(chimeGain);
    const peak = 0.25 * strength;
    for (const [ratio, amp, long] of CHIME) {
      const fr = f * ratio;
      if (fr > 16000) continue;
      const o = c.createOscillator(), g = c.createGain(), tau = 3.2 * long;
      o.frequency.value = fr;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak * amp, t + 0.002);
      g.gain.setTargetAtTime(0, t + 0.002, tau);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + tau * 6);
    }
  }

  /** every tenth of a second, from music.ts: the gust, and whatever falls due */
  function tick() {
    if (c.state !== 'running') return;
    const now = c.currentTime, d = dark(), tau = 0.3, a = away(), pond = 1 - a;
    if (now >= nextAim) {
      // (stronger and more often strong, the later)
      aim = Math.min(1, Math.pow(Math.random(), 1.6 - 0.9 * d) + 0.1 * d);
      nextAim = now + rand(2, 6);
    }
    gust += (aim - gust) * 0.06;
    rush.frequency.setTargetAtTime(220 + 900 * gust, now, tau);
    whistle.frequency.setTargetAtTime(500 + 1100 * gust, now, tau);
    whistleGain.gain.setTargetAtTime(0.25 * smooth(gust, 0.45, 1), now, tau);
    // (by the pond only: the wind, the water and the chime hung there; up among the flowers, the bees)
    windGain.gain.setTargetAtTime(pond * mix.wind * (0.05 + 0.22 * gust) * (1 + 0.6 * d), now, tau);
    waterGain.gain.setTargetAtTime(pond * mix.water * 0.16, now, tau);
    birdGain.gain.setTargetAtTime(mix.birds * 0.09 * (1 + 0.4 * a), now, tau);
    chimeGain.gain.setTargetAtTime(pond * mix.chimes * 0.18, now, tau);
    beeGain.gain.setTargetAtTime(a * mix.bees * 0.05 * (1 - 0.4 * d), now, tau);

    if (pond > 0.05 && mix.water > 0 && now >= nextLap) { lap(now + 0.05); nextLap = now + rand(0.7, 2.8); }
    if (pond > 0.05 && mix.water > 0 && now >= nextDrop) { drop(now + 0.05); nextDrop = now + rand(1.5, 7); }
    if (a > 0.2 && mix.bees > 0 && now >= nextBee) { bee(now + 0.05); nextBee = now + rand(1.5, 6) / a; }
    if (mix.birds > 0 && now >= nextBird) {
      // (fewer over the years by the pond; among the flowers they stay)
      const late = d * pond;
      if (Math.random() > 0.85 * late) bird(now + 0.05);
      nextBird = now + (rand(1.2, 5) * (1 + 2.5 * late)) / (1 + 1.5 * a); // (and more of them away from the water)
    }
    // the chime, when the wind rises: a strike or a few at once
    if (pond > 0.05 && mix.chimes > 0 && Math.random() < 0.25 * Math.max(0, gust - 0.35)) {
      const n = Math.random() < 0.3 ? 2 + Math.floor(Math.random() * 3) : 1;
      for (let i = 0; i < n; i++) chime(now + 0.05 + i * rand(0.08, 0.35), rand(0.4, 1) * (0.5 + 0.5 * gust));
    }
  }

  return { tick, get gust() { return gust; } };
}
