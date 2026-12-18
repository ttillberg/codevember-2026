import { tracks } from './tracks';
import { mix, mixer, type Voice } from './mixer';
import { beatSeconds } from './motion';

// Sixteenths in two bars. Leave space between the syncopated strikes.
const rim = [0, 3, 6, 10, 12, 15, 18, 21, 24, 27, 30];
const tick = beatSeconds / 4;
const { sin, exp, PI } = Math;
const tau = PI * 2;

// Each instrument has its own small reflective enclosure. The impulse starts
// at the first wall return, with no direct impulse at sample zero.
function room(ctx: AudioContext, output: GainNode, name: Voice) {
  const { size, decay: ms, damping } = mix[name];
  const decay = ms / 1000;
  const rate = ctx.sampleRate;
  const impulse = ctx.createBuffer(2, Math.ceil(rate * decay), rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    const flight = size / 343;
    // Closely spaced reflections from opposing steel surfaces.
    for (const [path, gain] of [
      [1, 0.65],
      [1.37, -0.46],
      [1.91, 0.34],
      [2.43, 0.26],
    ]) {
      const delay = flight * (path + channel * 0.024 * (path - 1.3));
      for (let bounce = 1; bounce * delay < decay; bounce++) {
        const i = Math.round(rate * delay * bounce);
        data[i] += gain * Math.exp((-9 * (bounce - 1) * delay) / decay);
      }
    }
    // Diffuse tail. Treble dies away faster than the body of the impact.
    let low = 0;
    for (let i = Math.round(flight * rate * (1 - channel * 0.0072)); i < data.length; i++) {
      const t = Math.max(0, (i / rate - flight) / decay);
      const noise = (Math.random() * 2 - 1) * 0.032 * Math.sqrt(0.35 / decay) * Math.min(1, t * 20);
      const input = data[i] + noise * exp(-6.91 * t);
      const cutoff = (10000 - damping * 100) * exp(-4.2 * t);
      low += (input - low) * (1 - exp((-tau * cutoff) / rate));
      data[i] = low;
    }
  }
  const wet = ctx.createConvolver();
  wet.normalize = false;
  wet.buffer = impulse;
  wet.connect(output);
  return wet;
}

function samples(ctx: AudioContext) {
  // Bake short, reusable mono samples. Only gain, tuning and pan change per strike.
  function sample(seconds: number, wave: (t: number) => number) {
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const t = i / ctx.sampleRate;
      data[i] = wave(t) * Math.min(1, t * 1800, (seconds - t) * 90);
    }
    return buffer;
  }
  const hiss = () => Math.random() * 2 - 1;
  // Excite the room with short, inharmonic impacts. The walls supply the ring.
  function strike(hz: number) {
    return sample(0.11, (t) => {
      const a = tau * hz * t;
      const body = sin(a) + 0.58 * sin(a * 1.73) + 0.39 * sin(a * 3.86) + 0.25 * sin(a * 5.31);
      return 0.48 * body * exp(-58 * t) + hiss() * (0.72 * exp(-340 * t) + 0.23 * exp(-72 * t));
    });
  }
  const drum = sample(0.19, (t) => {
    const a = tau * (91 * t + 0.5 * (1 - exp(-108 * t)));
    return (sin(a) + 0.45 * sin(2.24 * a)) * exp(-22 * t) + 0.44 * hiss() * exp(-190 * t);
  });
  let previous = 0;
  const shaker = sample(0.08, (t) => {
    const noise = hiss();
    const grain = noise - previous;
    previous = noise;
    return grain * (1 - exp(-300 * t)) * exp(-55 * t);
  });
  // Damped hollow socket for paws, short beak taps and a toothed pawl.
  const paw = sample(0.135, (t) => {
    const a = tau * (204 * t + 0.62 * (1 - exp(-140 * t)));
    return (sin(a) + 0.48 * sin(2.61 * a)) * exp(-24 * t) + 0.7 * hiss() * exp(-240 * t);
  });
  const beak = sample(0.085, (t) => {
    const a = tau * 864 * t;
    return (
      (sin(a) + 0.52 * sin(1.63 * a) + 0.32 * sin(3.71 * a)) * exp(-48 * t) + 0.48 * hiss() * exp(-250 * t)
    );
  });
  const pawl = sample(0.072, (t) => {
    const grain = hiss();
    const edge = grain - previous;
    previous = grain;
    return (edge + 0.7 * sin(tau * 1480 * t)) * exp(-72 * t) + 0.62 * grain * exp(-44 * t);
  });
  // Round off the transients so the body of each tap carries on phone speakers.
  for (const buffer of [paw, beak, pawl]) {
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.tanh(1.65 * data[i]);
  }
  // The snail slides on a rail. Rub against its ridges as the shell stretches.
  let friction = 0;
  const slide = sample(0.39, (t) => {
    friction += 0.24 * (hiss() - friction);
    return friction * sin((PI * t) / 0.39) ** 2 * (1 + 0.46 * sin(tau * (34 * t + 39 * t * t)));
  });
  // A spring releases at takeoff, then the hollow shell hits the floor.
  const spring = sample(0.165, (t) => {
    const a = tau * (530 * t - 8 * (1 - exp(-36 * t)));
    const coil = sin(a) + 0.48 * sin(2.36 * a) + 0.32 * sin(3.83 * a);
    return Math.tanh(coil * exp(-22 * t) + hiss() * exp(-160 * t));
  });
  const shell = sample(0.18, (t) => {
    const a = tau * (142 * t + 0.86 * (1 - exp(-110 * t)));
    const body = sin(a) + 0.75 * sin(2.54 * a) + 0.44 * sin(4.18 * a);
    return Math.tanh(1.3 * body * exp(-27 * t) + 0.82 * hiss() * exp(-104 * t));
  });
  return { spring, shell, slide, drum, shaker, rim: strike(317), bonk: strike(188), paw, beak, pawl };
}

function instruments(ctx: AudioContext, output: GainNode, sounds: ReturnType<typeof samples>) {
  function channel(name: Voice, buffer: AudioBuffer) {
    return { name, buffer, wet: room(ctx, output, name) };
  }
  return {
    drum: channel('drum', sounds.drum),
    rim: channel('rim', sounds.rim),
    shaker: channel('shaker', sounds.shaker),
    bonk: channel('bonk', sounds.bonk),
  };
}

// Accents count actual contacts, not beats of the backing track. Opposite
// legs land half a cycle apart, adjacent caterpillar segments a quarter apart.
function creatureParts(ctx: AudioContext, master: GainNode, sounds: ReturnType<typeof samples>) {
  function part(
    buffer: AudioBuffer | AudioBuffer[],
    rate: number,
    level: number,
    accents: string,
    echoMs = 0,
  ) {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const stereo = ctx.createStereoPanner();
    gain.connect(stereo).connect(master);
    return { buffer, rate, level, accents, echoMs, gain, stereo, x: 1, volume: 0, contact: 0, last: -1 };
  }
  const { paw, beak, pawl, slide, rim, drum, shaker } = sounds;
  const parts = new Map([
    ['captain', part(rim, 0.9, 0.43, '9787')],
    ['dog', part(paw, 1, 0.53, '9576', 32)],
    ['punk', part(pawl, 0.75, 0.38, '5987', 54)],
    ['rabbit', part(paw, 1.52, 0.39, '9585')],
    ['turtle', part(paw, 0.74, 0.48, '97', 48)],
    ['ant', part(pawl, 1.55, 0.32, '956875')],
    ['rocker', part(pawl, 0.64, 0.41, '6989', 67)],
    ['heavy', part(drum, 0.84, 0.52, '98')],
    ['ostrich', part(beak, 0.49, 0.49, '97', 76)],
    ['jester', part(rim, 1.42, 0.39, '79', 86)],
    ['hedgehog', part(shaker, 0.82, 0.37, '9586')],
    ['cat', part(beak, 0.68, 0.32, '5968')],
    ['scout', part(rim, 1.18, 0.39, '9687')],
    ['hook', part(rim, 0.72, 0.37, '96', 43)],
    ['spaniel', part(paw, 1.28, 0.48, '7589', 62)],
    ['round', part(drum, 1.43, 0.46, '97')],
    ['duck', part(beak, 0.8, 0.41, '9687', 46)],
    ['gentleman', part(rim, 1.05, 0.38, '95', 82)],
    ['caterpillar', part(pawl, 1, 0.44, '94657586')],
    ['butterfly', part(shaker, 1.34, 0.34, '9576', 42)],
    ['tiny', part(beak, 1.61, 0.28, '9586')],
    ['crab', part(pawl, 0.86, 0.38, '6979', 38)],
    ['snail', part(slide, 0.68, 0.42, '98')],
    ['chick', part(beak, 1.29, 0.33, '6985')],
    ['frog', part([sounds.spring, sounds.shell], 1, 0.56, '69', 49)],
    ['mouse', part(pawl, 1.26, 0.34, '9685', 25)],
  ]);

  type Part = ReturnType<typeof part>;
  function strike(part: Part, accent: number, delay = 0) {
    const source = ctx.createBufferSource();
    source.buffer = Array.isArray(part.buffer) ? part.buffer[part.contact % part.buffer.length] : part.buffer;
    source.playbackRate.value = part.rate * (part.contact % 2 ? 1.07 : 1) * (delay ? 1.24 : 1);
    const velocity = ctx.createGain();
    velocity.gain.value = (part.level * accent) / 9;
    source.connect(velocity).connect(part.gain);
    source.start(ctx.currentTime + delay / 1000);
  }

  return {
    locate(name: string, x: number, phase: number) {
      const part = parts.get(name);
      if (!part || Math.abs(x) >= 1) return;
      part.x = x;
      // The frog pushes off at phase zero and lands half a cycle later.
      part.contact = Math.floor(phase * (name === 'caterpillar' ? 4 : 2));
    },
    update(audible: boolean) {
      let focus = 0;
      for (const part of parts.values()) {
        const { x, gain, stereo, contact, last, accents } = part;
        part.x = 1;
        const volume = audible && x !== 1 ? Math.cos((PI * x) / 2) ** 2.4 : 0;
        focus = Math.max(focus, volume);
        if (volume !== part.volume) {
          gain.gain.setTargetAtTime(volume, ctx.currentTime, 0.018);
          part.volume = volume;
        }
        // Never replay missed steps after a camera cut, stop or recoil.
        part.last = volume ? contact : -1;
        if (!volume) continue;
        stereo.pan.setTargetAtTime(x * 0.92, ctx.currentTime, 0.018);
        if (last < 0 || contact <= last) continue;
        const accent = Number(accents[contact % accents.length]);
        strike(part, accent);
        if (part.echoMs && accent >= 8) strike(part, accent * 0.48, part.echoMs);
      }
      return focus;
    },
  };
}

export function march() {
  const button = document.querySelector<HTMLButtonElement>('#sound')!;
  const comparison = new URLSearchParams(location.search).has('tracks')
    ? tracks(() => {
        if (!enabled) toggle();
        else if (!comparison?.original) void comparison?.load(ctx);
      })
    : undefined;
  if (['sound', 'settings', 'tracks'].some((key) => new URLSearchParams(location.search).has(key)))
    button.classList.add('show');
  let ctx: AudioContext, kit: ReturnType<typeof instruments>, master: GainNode, backing: GainNode;
  let creatures: ReturnType<typeof creatureParts>;
  let enabled = false;
  let lastTick = -Infinity;
  function toggle() {
    if (!ctx) {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      const sounds = samples(ctx);
      backing = ctx.createGain();
      backing.connect(master);
      kit = instruments(ctx, backing, sounds);
      creatures = creatureParts(ctx, master, sounds);
    }
    enabled = !enabled;
    if (enabled) {
      void ctx.resume();
      if (!comparison?.original) void comparison?.load(ctx);
      lastTick = -Infinity;
    }
    if (!enabled) comparison?.stop();
    master.gain.setTargetAtTime(enabled ? 0.85 : 0, ctx.currentTime, 0.012);
    button.setAttribute('aria-pressed', String(enabled));
  }
  button.addEventListener('click', (event) => {
    toggle();
    if (event.detail) button.blur();
  });
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyM' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) toggle();
  });
  document.addEventListener('visibilitychange', () => {
    if (!enabled) return;
    if (document.hidden) void ctx.suspend();
    else void ctx.resume();
  });

  let isolated: Voice | undefined;
  mixer(
    (name) => {
      if (!enabled) toggle();
      play(kit[name], 1, { drum: 0.32, rim: 0.155, shaker: 0.084, bonk: 0.19 }[name], 0);
    },
    (name) => {
      if (!ctx) return;
      const old = kit[name].wet;
      kit[name].wet = room(ctx, backing, name);
      // Let the previous room ring out before releasing it.
      window.setTimeout(() => old.disconnect(), 1600);
    },
    (name) => {
      isolated = name;
    },
  );

  function play(
    { name, buffer, wet }: typeof kit.drum,
    rate: number,
    level: number,
    pan: number,
    when = ctx.currentTime,
  ) {
    if (isolated && name !== isolated) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate * 2 ** (mix[name].pitch / 12);
    const gain = ctx.createGain();
    gain.gain.value = (level * mix[name].level) / 100;
    const stereo = ctx.createStereoPanner();
    stereo.pan.value = pan;
    source.connect(gain).connect(stereo).connect(wet);
    source.start(when);
  }

  let left = 0,
    right = 0,
    count = 0,
    player = 0;
  function walker(id: number, name: string, x: number, moving: boolean, hit: boolean, phase: number) {
    if (!enabled || Math.abs(x) > 1.1) return;
    if (hit) play(kit.bonk, 0.87 + (id % 5) * 0.07, 0.19, x * 0.55);
    if (!moving) return;
    creatures.locate(name, x, phase);
    if (!count) {
      right = x * 0.58;
      player = id;
    }
    left = x * 0.58;
    count++;
  }

  function conduct(seconds: number) {
    const moving = count > 0;
    count = 0;
    if (!enabled || ctx.state !== 'running') return;
    comparison?.follow(ctx, backing, seconds, moving && !isolated);

    const focus = creatures.update(moving && !isolated && (comparison?.creatures ?? true));
    backing.gain.setTargetAtTime(1 - 0.26 * focus, ctx.currentTime, 0.065);

    // Schedule just ahead of the feet, using the same clock even after a stop.
    const n = Math.floor((seconds + 0.05) / tick);
    const when = ctx.currentTime + Math.max(0, n * tick - seconds) / (comparison?.speed ?? 1);
    if (!moving || n === lastTick) return;
    lastTick = n;
    if (comparison && !comparison.original) return;
    const i = n % 32;
    const strong = i % 8 === 4;
    if (i % 4 === 0) play(kit.drum, strong ? 1 : 1.26, strong ? 0.32 : 0.21, 0, when);
    if (i % 8 === 7) play(kit.drum, 1.41, 0.105, 0, when);
    if (rim.includes(i)) play(kit.rim, 0.93 + (player % 4) * 0.045, i % 2 ? 0.108 : 0.155, right, when);
    play(kit.shaker, 1 + (i % 2) * 0.11, [0.045, 0.016, 0.084, 0.028][i % 4], left * 0.5, when);
  }
  return {
    walker,
    conduct,
    get speed() {
      return comparison?.speed ?? 1;
    },
  };
}
