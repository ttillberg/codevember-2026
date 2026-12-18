// What the cup sounds like: the water standing in it (a loop, low), a slosh when a finger goes through it or
// taps it, and the bubbling while somebody blows down the straw, a different take each breath. The sounds
// were made with ElevenLabs (sound effects v3), four takes of the slosh and of the bubbling. Nothing is
// built or fetched before the first touch: a page may not make a sound until then.

import ambientUrl from './sound/ambient.mp3?url';
import swish1 from './sound/swish-1.mp3?url';
import swish2 from './sound/swish-2.mp3?url';
import swish3 from './sound/swish-3.mp3?url';
import swish4 from './sound/swish-4.mp3?url';
import bubbles1 from './sound/bubbles-1.mp3?url';
import bubbles2 from './sound/bubbles-2.mp3?url';
import bubbles3 from './sound/bubbles-3.mp3?url';
import bubbles4 from './sound/bubbles-4.mp3?url';

// a take and how much louder it is played: they did not come out equally loud
type Take = [url: string, gain: number];
const AMBIENT: Take = [ambientUrl, 5];
const SWISH: Take[] = [[swish1, 4.2], [swish2, 1.5], [swish3, 2.8], [swish4, 2.5]];
const BUBBLES: Take[] = [[bubbles1, 1.9], [bubbles2, 1.3], [bubbles3, 0.6], [bubbles4, 1.9]];
const EDGE = 0.03; // an mp3 has a little silence at each end: a loop leaves it out
const KEY = 'codevember-17-muted';

export function createSound() {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let muted = false;
  try {
    muted = localStorage.getItem(KEY) === '1';
  } catch {
    // no storage: it starts with the sound on
  }
  let swishes: (AudioBuffer | null)[] = [];
  let bubbles: (AudioBuffer | null)[] = [];
  let lastSwish = -1;
  let lastBubbles = -1;
  let swishAt = 0;
  // the bubbling that is playing, if any
  let breath: { src: AudioBufferSourceNode; gain: GainNode; level: number } | null = null;

  const load = (c: AudioContext, url: string) =>
    fetch(url)
      .then((r) => r.arrayBuffer())
      .then((b) => c.decodeAudioData(b))
      .catch(() => null);
  const loop = (c: AudioContext, buf: AudioBuffer, to: AudioNode, at = 0) => {
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = EDGE;
    src.loopEnd = buf.duration - EDGE;
    src.connect(to);
    src.start(0, EDGE + at * (buf.duration - 2 * EDGE));
    return src;
  };
  // another take than the last one
  const pick = (n: number, last: number) => {
    const i = Math.floor(Math.random() * (n - 1));
    return i >= last && last >= 0 ? i + 1 : i;
  };

  function start() {
    if (ctx) {
      if (ctx.state === 'suspended' && !document.hidden) void ctx.resume();
      return;
    }
    const c = new AudioContext();
    ctx = c;
    // a soft ceiling: a slosh on top of the bubbling must not clip
    const limit = c.createDynamicsCompressor();
    limit.threshold.value = -10;
    limit.ratio.value = 8;
    limit.connect(c.destination);
    master = c.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(limit);
    const out = master;
    void load(c, AMBIENT[0]).then((buf) => {
      if (!buf) return;
      const g = c.createGain();
      g.gain.value = 0;
      g.gain.linearRampToValueAtTime(AMBIENT[1], c.currentTime + 2.5);
      g.connect(out);
      loop(c, buf, g);
    });
    swishes = SWISH.map(() => null);
    bubbles = BUBBLES.map(() => null);
    SWISH.forEach(([url], i) => void load(c, url).then((b) => (swishes[i] = b)));
    BUBBLES.forEach(([url], i) => void load(c, url).then((b) => (bubbles[i] = b)));
    document.addEventListener('visibilitychange', () => void (document.hidden ? c.suspend() : c.resume()));
  }

  // one slosh. strength 0..1; deep: slower and lower, for a shove
  function slosh(strength: number, deep: boolean) {
    if (!ctx || !master) return;
    const i = pick(SWISH.length, lastSwish);
    const buf = swishes[i];
    if (!buf) return;
    lastSwish = i;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (deep ? 0.72 : 0.92) + Math.random() * 0.22;
    const g = ctx.createGain();
    g.gain.value = SWISH[i][1] * (deep ? 1.5 : 0.25 + 0.75 * strength);
    src.connect(g).connect(master);
    src.start();
  }

  return {
    /** on a touch: builds the sound the first time, wakes it after */
    start,
    get muted() {
      return muted;
    },
    set muted(m: boolean) {
      muted = m;
      try {
        localStorage.setItem(KEY, m ? '1' : '0');
      } catch {
        // not remembered then
      }
      if (ctx && master) master.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, 0.05);
    },
    /** a finger going through the water, every frame it does: speed in units a second */
    stir(speed: number) {
      if (!ctx || speed < 0.3 || ctx.currentTime < swishAt) return;
      swishAt = ctx.currentTime + 0.32 + Math.random() * 0.2;
      slosh(Math.min(1, speed / 1.6), false);
    },
    /** a tap that shoves the water */
    shove() {
      if (!ctx) return;
      swishAt = ctx.currentTime + 0.4;
      slosh(1, true);
    },
    /** how hard somebody is blowing, 0..1, every frame */
    blow(level: number) {
      if (!ctx || !master) return;
      if (!breath && level > 0.03) {
        const i = pick(BUBBLES.length, lastBubbles);
        const buf = bubbles[i];
        if (!buf) return;
        lastBubbles = i;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        gain.connect(master);
        breath = { src: loop(ctx, buf, gain, Math.random()), gain, level: BUBBLES[i][1] };
      }
      if (!breath) return;
      breath.gain.gain.setTargetAtTime(breath.level * level, ctx.currentTime, 0.04);
      if (level < 0.015) {
        breath.src.stop(ctx.currentTime + 0.3);
        breath = null;
      }
    },
  };
}
