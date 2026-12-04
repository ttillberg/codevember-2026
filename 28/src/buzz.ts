// The hum of the hive, made here (no sample): a few thousand wings are a low, thick buzz, the wing beat of a bee being
// some 230 times a second. Eight sawtooth voices a little apart in pitch, each slowly swelling and fading, through a
// low pass (a crowd's buzz is its low part), a bass note under them (G, so the buzz has a ground), and a rustle of
// filtered noise (feet and wings on comb).
// It comes up with how close the camera is, goes dim and low when the light is off, and holds its breath when paused.
// And a beat under it, 120 to the minute: a kick (a sine falling in pitch) on the beat, a hat (a tick of noise) between.
// A browser lets a page make sound only after a touch: `start()` is called from one.

/** a kick on every beat and a hat on every off beat, laid out a little ahead on the sound's own clock */
function beat(ctx: AudioContext, out: AudioNode, bpm: number) {
  const level = ctx.createGain();
  level.gain.value = 1.4;
  level.connect(out);
  const tick = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.06), ctx.sampleRate), noise = tick.getChannelData(0);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
  const kick = (at: number) => {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.frequency.setValueAtTime(150, at);
    osc.frequency.exponentialRampToValueAtTime(42, at + 0.12);
    gain.gain.setValueAtTime(1, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.32);
    osc.connect(gain).connect(level);
    osc.start(at);
    osc.stop(at + 0.34);
  };
  const hat = (at: number) => {
    const src = ctx.createBufferSource(), high = ctx.createBiquadFilter(), gain = ctx.createGain();
    src.buffer = tick;
    high.type = 'highpass';
    high.frequency.value = 7000;
    gain.gain.setValueAtTime(0.22, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
    src.connect(high).connect(gain).connect(level);
    src.start(at);
  };
  const every = 60 / bpm;
  let next = ctx.currentTime + 0.1;
  const origin = next; // (the first beat: the page's camera keeps time from it)
  setInterval(() => {
    if (next < ctx.currentTime) next = ctx.currentTime + 0.05; // (after a while away: on from now, not a burst of the missed ones)
    while (next < ctx.currentTime + 0.15) {
      kick(next);
      hat(next + every / 2);
      next += every;
    }
  }, 30);
  return origin;
}

export function makeBuzz() {
  let ctx: AudioContext | undefined;
  let master: GainNode, hum: GainNode, rustle: GainNode, tone: BiquadFilterNode, music: GainNode | undefined;
  const MUSIC = new URLSearchParams(location.search).get('music') !== '0'; // (?music=0: the synthesised beat instead)
  const voices: OscillatorNode[] = [];
  let muted = false;
  let beatOrigin: number | undefined;
  let songOn = false; // (the demo's song asked for: the hum gives way to it)
  const BPM = Number(new URLSearchParams(location.search).get('bpm') ?? 120);

  // The demo's music: hive-music.mp3 (made with ElevenLabs: dystopian 80s synths, no drums, 120 to the minute), once,
  // the dance keeping time from where it starts. Or (?music=0) a beat made here: a kick on every beat, a hat between.
  function playSong() {
    const c = ctx!, gain = (music = c.createGain());
    gain.gain.value = 0;
    gain.connect(c.destination);
    if (MUSIC) {
      fetch(`${import.meta.env.BASE_URL}hive-music.mp3`)
        .then((r) => r.arrayBuffer())
        .then((b) => c.decodeAudioData(b))
        .then((buffer) => {
          const song = c.createBufferSource();
          song.buffer = buffer;
          song.loop = false; // (once: the page ends with it)
          song.connect(gain);
          const at = c.currentTime + 0.05;
          song.start(at);
          beatOrigin = at;
        })
        .catch(() => {});
    } else if (BPM > 0) beatOrigin = beat(c, gain, BPM);
  }

  function build() {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 900;
    tone.Q.value = 0.6;
    hum = ctx.createGain();
    hum.gain.value = 0.5;
    tone.connect(hum).connect(master);
    if (songOn) playSong();
    for (let i = 0; i < 8; i++) {
      const voice = ctx.createOscillator(), swell = ctx.createGain(), slow = ctx.createOscillator(), depth = ctx.createGain();
      voice.type = 'sawtooth';
      voice.frequency.value = 196 + Math.random() * 64;
      swell.gain.value = 0.07;
      slow.frequency.value = 0.15 + Math.random() * 0.7; // each voice breathes at its own rate
      depth.gain.value = 0.045;
      slow.connect(depth).connect(swell.gain);
      voice.connect(swell).connect(tone);
      voice.start();
      slow.start();
      voices.push(voice);
    }
    // a bass note under them, G, an octave under the lowest bee and one more under that: the bees' notes sit on it
    // rather than floating (a sine and a soft triangle, breathing slowly)
    for (const [hz, type, level] of [[98, 'triangle', 0.16], [49, 'sine', 0.22]] as const) {
      const voice = ctx.createOscillator(), swell = ctx.createGain(), slow = ctx.createOscillator(), depth = ctx.createGain();
      voice.type = type;
      voice.frequency.value = hz;
      swell.gain.value = level;
      slow.frequency.value = 0.08;
      depth.gain.value = level * 0.3;
      slow.connect(depth).connect(swell.gain);
      voice.connect(swell).connect(master);
      voice.start();
      slow.start();
      voices.push(voice);
    }
    // two seconds of noise, looped, through a band: the rustle
    const length = ctx.sampleRate * 2, buffer = ctx.createBuffer(1, length, ctx.sampleRate), data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) data[i] = last = last * 0.82 + (Math.random() * 2 - 1) * 0.18; // (a little brown)
    const noise = ctx.createBufferSource(), band = ctx.createBiquadFilter();
    noise.buffer = buffer;
    noise.loop = true;
    band.type = 'bandpass';
    band.frequency.value = 650;
    band.Q.value = 0.4;
    rustle = ctx.createGain();
    rustle.gain.value = 0.5;
    noise.connect(band).connect(rustle).connect(master);
    noise.start();
  }

  return {
    /** from a touch: make the sound, or wake it */
    start() {
      if (!ctx) build();
      else if (ctx.state === 'suspended') void ctx.resume();
      else return;
      void ctx!.resume();
    },
    /** on (heard), off: the page's own switch */
    set muted(on: boolean) {
      muted = on;
    },
    get muted() {
      return muted;
    },
    get started() {
      return !!ctx;
    },
    /** the demo: its song, from the start (the hum gives way); once */
    song() {
      if (songOn) return;
      songOn = true;
      if (ctx) playSong();
    },
    get songOn() {
      return songOn;
    },
    /** how many beats since the first, by the sound's own clock (what is heard, less the time to the speaker); undefined
     * until the sound has started */
    beats(): number | undefined {
      if (!ctx || beatOrigin === undefined || ctx.state !== 'running') return undefined;
      return (ctx.currentTime - (ctx.outputLatency || 0) - beatOrigin) * (BPM / 60);
    },
    /**
     * `near`: 0 far to 1 as close as the camera goes; `light`: 0 to 1 the lamp; `held`: paused
     */
    update(near: number, light: number, held: boolean) {
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      music?.gain.setTargetAtTime(muted ? 0 : held ? 0.12 : 0.6, now, 0.4); // (the music at its own level, low when paused)
      if (songOn) {
        master.gain.setTargetAtTime(0, now, 0.5); // (only the song)
        return;
      }
      const level = muted ? 0 : held ? 0.012 : 0.03 + 0.13 * near * near;
      master.gain.setTargetAtTime(level * (0.45 + 0.55 * light), now, 0.25);
      // light off: slower and duller, the cold hive; close: more of the top, the wings themselves
      tone.frequency.setTargetAtTime((520 + 800 * near) * (0.6 + 0.4 * light), now, 0.3);
      for (const voice of voices) voice.detune.setTargetAtTime(-250 * (1 - light), now, 0.5);
      rustle.gain.setTargetAtTime(0.3 + 0.7 * near, now, 0.3);
    },
  };
}
