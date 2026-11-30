// The hum of the hive, made here (no sample): a few thousand wings are a low, thick buzz, the wing beat of a bee being
// some 230 times a second. Eight sawtooth voices a little apart in pitch, each slowly swelling and fading, through a
// low pass (a crowd's buzz is its low part), and a rustle of filtered noise under them (feet and wings on comb).
// It comes up with how close the camera is, goes dim and low when the light is off, and holds its breath when paused.
// A browser lets a page make sound only after a touch: `start()` is called from one.

export function makeBuzz() {
  let ctx: AudioContext | undefined;
  let master: GainNode, hum: GainNode, rustle: GainNode, tone: BiquadFilterNode;
  const voices: OscillatorNode[] = [];
  let muted = false;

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
    /**
     * `near`: 0 far to 1 as close as the camera goes; `light`: 0 to 1 the lamp; `held`: paused
     */
    update(near: number, light: number, held: boolean) {
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const level = muted ? 0 : held ? 0.012 : 0.03 + 0.13 * near * near;
      master.gain.setTargetAtTime(level * (0.45 + 0.55 * light), now, 0.25);
      // light off: slower and duller, the cold hive; close: more of the top, the wings themselves
      tone.frequency.setTargetAtTime((520 + 800 * near) * (0.6 + 0.4 * light), now, 0.3);
      for (const voice of voices) voice.detune.setTargetAtTime(-250 * (1 - light), now, 0.5);
      rustle.gain.setTargetAtTime(0.3 + 0.7 * near, now, 0.3);
    },
  };
}
