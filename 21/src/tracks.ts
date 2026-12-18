import { beatSeconds } from './motion';

const files = [
  new URL('./audio/Swing.wav', import.meta.url),
  new URL('./audio/Swing-Shaker.wav', import.meta.url),
  new URL('./audio/Ratchet.wav', import.meta.url),
  new URL('./audio/Ratchet-Shaker.wav', import.meta.url),
  new URL('./audio/MusicBox.wav', import.meta.url),
  new URL('./audio/Stamp.wav', import.meta.url),
  new URL('./audio/TinMarch.wav', import.meta.url),
  new URL('./audio/Kick.wav', import.meta.url),
];

export function tracks(enable: () => void) {
  const panel = document.createElement('div');
  panel.id = 'tracks';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Parade music');
  const choices = [
    'Kick',
    'Tin March',
    'Music Box',
    'Stamp',
    'Swing',
    'Ratchet',
    'Shaker',
    'Original',
  ] as const;
  type Choice = (typeof choices)[number];
  const stems: Choice[] = ['Swing', 'Swing', 'Ratchet', 'Ratchet', 'Music Box', 'Stamp', 'Tin March', 'Kick'];
  const initial = new URLSearchParams(location.search).get('tracks');
  let selected: Choice =
    initial === 'kick'
      ? 'Kick'
      : initial === 'tin'
        ? 'Tin March'
        : initial === 'stamp'
          ? 'Stamp'
          : initial === 'box'
            ? 'Music Box'
            : 'Swing';
  let shaker = true;
  const buttons = choices.map((choice) => {
    const button = document.createElement('button');
    button.textContent = choice;
    if (choice === 'Shaker') button.className = 'shaker';
    button.onclick = () => {
      if (choice === 'Shaker') shaker = !shaker;
      else {
        const previousSpeed = speed();
        selected = choice;
        if (previousSpeed !== speed()) stop();
      }
      refresh();
      enable();
      apply();
      button.blur();
    };
    panel.append(button);
    return { button, choice };
  });
  let creatures = true;
  const toggle = document.createElement('button');
  toggle.id = 'creatures';
  toggle.setAttribute('aria-label', 'Creature rhythms');
  toggle.onclick = () => {
    creatures = !creatures;
    refresh();
    enable();
    toggle.blur();
  };
  document.body.append(panel, toggle);
  let buffers: AudioBuffer[] | undefined;
  let loading = false;
  let playing: { source: AudioBufferSourceNode; gain: GainNode }[] = [];
  let start = 0;
  const speed = () =>
    selected === 'Original'
      ? 1
      : ((selected === 'Kick' || selected === 'Stamp' || selected === 'Tin March' ? 120 : 110) *
          beatSeconds) /
        60;
  function refresh() {
    toggle.textContent = creatures ? 'Creatures on' : 'Creatures off';
    toggle.setAttribute('aria-pressed', String(creatures));
    const canShake = selected === 'Swing' || selected === 'Ratchet';
    for (const { button, choice } of buttons) {
      button.hidden = choice === 'Shaker' && !canShake;
      button.disabled = choice === 'Shaker' && !canShake;
      button.setAttribute(
        'aria-pressed',
        String(choice === 'Shaker' ? shaker && canShake : selected === choice),
      );
    }
  }
  refresh();
  async function load(ctx: AudioContext) {
    if (loading || buffers) return;
    loading = true;
    delete panel.dataset.error;
    panel.setAttribute('aria-busy', 'true');
    try {
      buffers = await Promise.all(
        files.map(async (file) => {
          const response = await fetch(file);
          if (!response.ok) throw Error(response.statusText);
          return ctx.decodeAudioData(await response.arrayBuffer());
        }),
      );
    } catch (error) {
      console.error(error);
      panel.dataset.error = 'Could not load loops. Tap to retry.';
      selected = 'Original';
      refresh();
    } finally {
      loading = false;
      panel.removeAttribute('aria-busy');
    }
  }
  function stop() {
    for (const { source, gain } of playing) {
      const now = source.context.currentTime;
      gain.gain.setTargetAtTime(0, now, 0.009);
      source.stop(now + 0.06);
    }
    playing = [];
  }
  function follow(ctx: AudioContext, master: GainNode, seconds: number, moving: boolean) {
    if (!moving || selected === 'Original' || !buffers) {
      if (playing.length) stop();
      return;
    }
    const now = ctx.currentTime;
    const position = seconds / speed();
    // Keep every stem on the same downbeat, even when resuming after a pile-up.
    if (playing.length && Math.abs(now - start - position) > 0.085) stop();
    if (!playing.length) {
      start = now - position;
      playing = buffers.map((buffer) => {
        const source = ctx.createBufferSource(),
          gain = ctx.createGain();
        source.buffer = buffer;
        source.loop = true;
        gain.gain.value = 0;
        source.connect(gain).connect(master);
        source.start(now, position % buffer.duration);
        return { source, gain };
      });
      apply();
    }
  }
  function apply() {
    playing.forEach(({ gain }, i) => {
      const audible = stems[i] === selected && ((i !== 1 && i !== 3) || shaker);
      gain.gain.setTargetAtTime(audible ? 0.88 : 0, gain.context.currentTime, 0.012);
    });
  }

  return {
    follow,
    stop,
    load,
    get creatures() {
      return creatures;
    },
    get original() {
      return selected === 'Original';
    },
    get speed() {
      return speed();
    },
  };
}
