// Cozy spa WebAudio soundscape for Day 30 · Dissolve:
// - ElevenLabs Sound Effects v3 looping bath-fill faucet stream (pitch rises with water level)
// - ElevenLabs Sound Effects v3 looping hand-waving-in-bathwater swish
// - ElevenLabs Sound Effects v3 bath-bomb drop variations for 3 water depths:
//     * Dry empty stainless-steel tub (metallic clang + hollow bathroom reverb)
//     * Shallow water in steel tub (snappy shallow splash + water-damped metal thump)
//     * Deep full bath (lush plop/splash)
// - Procedural WebAudio fizz, micro-bubble pops, drain swirl & playful rubber duckie squeak!

import bathFillUrl from './assets/bath-fill.mp3';
import bathSwishUrl from './assets/bath-swish.mp3';
import bathPlop1Url from './assets/bath-plop-1.mp3';
import bathPlop2Url from './assets/bath-plop-2.mp3';
import bathPlop3Url from './assets/bath-plop-3.mp3';
import bathDry1Url from './assets/bath-dry-1.mp3';
import bathDry2Url from './assets/bath-dry-2.mp3';
import bathDry3Url from './assets/bath-dry-3.mp3';
import bathShallow1Url from './assets/bath-shallow-1.mp3';
import bathShallow2Url from './assets/bath-shallow-2.mp3';
import bathShallow3Url from './assets/bath-shallow-3.mp3';

const PLOP_URLS = [bathPlop1Url, bathPlop2Url, bathPlop3Url];
const DRY_URLS = [bathDry1Url, bathDry2Url, bathDry3Url];
const SHALLOW_URLS = [bathShallow1Url, bathShallow2Url, bathShallow3Url];

export class BathSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  // Fallback & procedural layers
  private tapSynthGain: GainNode | null = null;
  private swishSynthGain: GainNode | null = null;
  private swishFilter: BiquadFilterNode | null = null;
  private fizzGain: GainNode | null = null;
  private drainGain: GainNode | null = null;

  // ElevenLabs real audio loops & depth-aware drop variations
  private tapLoopGain: GainNode | null = null;
  private tapLoopSrc: AudioBufferSourceNode | null = null;
  private swishLoopGain: GainNode | null = null;
  private swishLoopSrc: AudioBufferSourceNode | null = null;
  private plopBufs: AudioBuffer[] = [];
  private dryBufs: AudioBuffer[] = [];
  private shallowBufs: AudioBuffer[] = [];
  private lastPlopIdx = -1;
  private lastDryIdx = -1;
  private lastShallowIdx = -1;
  private loadingSamples = false;

  private muted = false;
  private ready = false;
  private lastPopTime = 0;

  get isMuted(): boolean { return this.muted; }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.48, this.ctx.currentTime, 0.06);
    }
  }

  unlock() {
    if (this.ready) {
      if (this.ctx?.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;

    const ctx = new AC();
    this.ctx = ctx;

    // 3s warm pink-ish noise buffer (for effervescent fizz, drain swirl & instant fallback before MP3 decode)
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.996 * b0 + w * 0.032;
      b1 = 0.982 * b1 + w * 0.035;
      b2 = 0.945 * b2 + w * 0.050;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.22) * 1.35));
    }
    this.noiseBuf = buf;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.48;
    master.connect(ctx.destination);
    this.master = master;

    const makeSynthLoop = (type: BiquadFilterType, freq: number, q: number): [GainNode, BiquadFilterNode] => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const flt = ctx.createBiquadFilter();
      flt.type = type;
      flt.frequency.value = freq;
      flt.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(flt);
      flt.connect(g);
      g.connect(master);
      src.start(0, Math.random() * 2);
      return [g, flt];
    };

    // Procedural layers + temporary fallbacks until ElevenLabs MP3s finish decoding (~100ms)
    [this.tapSynthGain] = makeSynthLoop('bandpass', 1150, 0.75);
    [this.fizzGain] = makeSynthLoop('bandpass', 4800, 0.95);
    [this.drainGain] = makeSynthLoop('bandpass', 320, 1.8);
    [this.swishSynthGain, this.swishFilter] = makeSynthLoop('bandpass', 620, 1.3);

    this.ready = true;
    void this.loadSamples();
  }

  private async decodeUrl(url: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const ab = await res.arrayBuffer();
      return await this.ctx.decodeAudioData(ab);
    } catch {
      return null;
    }
  }

  private async loadSamples() {
    if (this.loadingSamples || !this.ctx || !this.master) return;
    this.loadingSamples = true;

    const [fillBuf, swishBuf, plops, drys, shallows] = await Promise.all([
      this.decodeUrl(bathFillUrl),
      this.decodeUrl(bathSwishUrl),
      Promise.all(PLOP_URLS.map((u) => this.decodeUrl(u))),
      Promise.all(DRY_URLS.map((u) => this.decodeUrl(u))),
      Promise.all(SHALLOW_URLS.map((u) => this.decodeUrl(u))),
    ]);

    if (!this.ctx || !this.master) return;

    if (fillBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = fillBuf;
      src.loop = true;
      // Trim MP3 encoder padding cleanly so the crossfaded loop is 100% click-free
      src.loopStart = 0.05;
      src.loopEnd = Math.max(1.0, fillBuf.duration - 0.05);
      const g = this.ctx.createGain();
      g.gain.value = 0;
      src.connect(g);
      g.connect(this.master);
      src.start(0, src.loopStart);
      this.tapLoopSrc = src;
      this.tapLoopGain = g;
    }

    if (swishBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = swishBuf;
      src.loop = true;
      src.loopStart = 0.04;
      src.loopEnd = Math.max(0.8, swishBuf.duration - 0.04);
      const g = this.ctx.createGain();
      g.gain.value = 0;
      src.connect(g);
      g.connect(this.master);
      src.start(0, src.loopStart);
      this.swishLoopSrc = src;
      this.swishLoopGain = g;
    }

    this.plopBufs = plops.filter((b): b is AudioBuffer => b !== null);
    this.dryBufs = drys.filter((b): b is AudioBuffer => b !== null);
    this.shallowBufs = shallows.filter((b): b is AudioBuffer => b !== null);
  }

  private playVariation(
    bufs: AudioBuffer[],
    lastIdx: number,
    gainVal: number,
    rateMin: number,
    rateMax: number,
  ): number {
    if (!this.ctx || !this.master || bufs.length === 0 || gainVal <= 0.005) return lastIdx;
    let idx = Math.floor(Math.random() * bufs.length);
    if (bufs.length > 1 && idx === lastIdx) {
      idx = (idx + 1 + Math.floor(Math.random() * (bufs.length - 1))) % bufs.length;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = bufs[idx];
    src.playbackRate.value = rateMin + Math.random() * (rateMax - rateMin);
    const g = this.ctx.createGain();
    g.gain.value = Math.min(1.0, gainVal);
    src.connect(g);
    g.connect(this.master);
    src.start(this.ctx.currentTime);
    return idx;
  }

  update(tapLevel: number, drainLevel: number, fizzActivity: number, swishSpeed: number, fillRatio = 0.5) {
    if (!this.ready || !this.ctx) return;
    const now = this.ctx.currentTime;

    // 1. Bath-fill water loop (ElevenLabs full faucet stream — pitch rises gently as the tub fills up!)
    if (this.tapLoopGain) {
      this.tapLoopGain.gain.setTargetAtTime(this.muted ? 0 : tapLevel * 0.62, now, 0.14);
      this.tapSynthGain?.gain.setTargetAtTime(0, now, 0.10);
      if (this.tapLoopSrc) {
        const lvl = Math.max(0, Math.min(1, fillRatio));
        this.tapLoopSrc.playbackRate.setTargetAtTime(0.90 + lvl * 0.22, now, 0.18);
      }
    } else {
      this.tapSynthGain?.gain.setTargetAtTime(this.muted ? 0 : tapLevel * 0.16, now, 0.12);
    }

    // 2. Drain swirl & effervescent bath-bomb fizz
    this.drainGain?.gain.setTargetAtTime(this.muted ? 0 : drainLevel * 0.14, now, 0.15);

    const fizz = Math.min(1, fizzActivity);
    this.fizzGain?.gain.setTargetAtTime(this.muted ? 0 : fizz * 0.12, now, 0.12);

    // 3. Hand-waving swish loop (ElevenLabs sample dynamically modulated by drag speed!)
    const sw = Math.min(1, swishSpeed * 0.55);
    if (this.swishLoopGain) {
      this.swishLoopGain.gain.setTargetAtTime(this.muted ? 0 : sw * 0.52, now, 0.06);
      this.swishSynthGain?.gain.setTargetAtTime(0, now, 0.08);
      if (this.swishLoopSrc) {
        this.swishLoopSrc.playbackRate.setTargetAtTime(0.86 + sw * 0.34, now, 0.08);
      }
    } else {
      this.swishSynthGain?.gain.setTargetAtTime(this.muted ? 0 : sw * 0.22, now, 0.05);
      this.swishFilter?.frequency.setTargetAtTime(420 + sw * 680, now, 0.06);
    }

    // Delicate bubble pops while bombs fizz
    if (!this.muted && fizz > 0.06 && now - this.lastPopTime > (0.05 + Math.random() * 0.11) / Math.max(0.35, fizz)) {
      this.lastPopTime = now;
      this.triggerBubblePop();
    }
  }

  private triggerBubblePop() {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    const f = 850 + Math.random() * 1750;
    osc.frequency.setValueAtTime(f, now);
    osc.frequency.exponentialRampToValueAtTime(f * 2.15, now + 0.022);
    g.gain.setValueAtTime(0.020 + Math.random() * 0.016, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.032);
  }

  // Dry impact against the empty stainless-steel bathtub (metallic resonance + cavity reverb!)
  triggerDryTubDrop(intensity = 1) {
    if (!this.ready || !this.ctx || !this.master || this.muted) return;
    const amt = Math.max(0.12, Math.min(1.0, intensity));

    if (this.dryBufs.length > 0) {
      this.lastDryIdx = this.playVariation(this.dryBufs, this.lastDryIdx, 0.68 * amt, 0.94, 1.08);
      return;
    }

    // Crisp metallic steel-tub fallback if triggered before MP3 decode completes
    const now = this.ctx.currentTime;
    const freqs = [245, 512, 868];
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i] * (0.96 + Math.random() * 0.08), now);
      const peak = (0.16 / (i + 1)) * amt;
      g.gain.setValueAtTime(peak, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.42 - i * 0.08);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.45);
    }
  }

  // Water-depth-aware bomb splash:
  // - fillRatio < 0.42 ("not much water"): snappy shallow splash + water-damped steel tub thump
  // - 0.42..0.58: smooth blend between shallow steel-tub splash and full deep bath plop
  // - fillRatio >= 0.58: lush deep bath plop
  triggerSplash(intensity = 1, fillRatio = 0.65) {
    if (!this.ready || !this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    const depth = Math.max(0, Math.min(1, fillRatio));

    if (this.shallowBufs.length > 0 && depth < 0.58) {
      const deepBlend = Math.max(0, Math.min(1, (depth - 0.36) / 0.22));
      const shallowWeight = 1.0 - deepBlend;
      const rateBias = (1.0 - depth) * 0.08;
      this.lastShallowIdx = this.playVariation(
        this.shallowBufs,
        this.lastShallowIdx,
        0.64 * intensity * shallowWeight,
        0.95 + rateBias,
        1.06 + rateBias,
      );
      if (deepBlend > 0.08 && this.plopBufs.length > 0) {
        this.lastPlopIdx = this.playVariation(
          this.plopBufs,
          this.lastPlopIdx,
          0.56 * intensity * deepBlend,
          0.95,
          1.07,
        );
      }
      return;
    }

    // Deep full-bath plop/splash variations (never repeating twice in a row!)
    if (this.plopBufs.length > 0) {
      this.lastPlopIdx = this.playVariation(this.plopBufs, this.lastPlopIdx, 0.62 * intensity, 0.94, 1.08);
      return;
    }

    if (!this.noiseBuf) return;

    // Fallback synth bloop if called before MP3 decode completes
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    const f0 = 175 + Math.random() * 55;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * 2.65, now + 0.095);
    og.gain.setValueAtTime(0.24 * intensity, now);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    osc.connect(og);
    og.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  triggerSqueak() {
    if (!this.ready || !this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;

    // Cheerful two-oscillator rubber duckie toy squeak!
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const flt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc1.type = 'triangle';
    osc2.type = 'sawtooth';
    const base = 760 + Math.random() * 140;
    osc1.frequency.setValueAtTime(base, now);
    osc1.frequency.exponentialRampToValueAtTime(base * 1.85, now + 0.055);
    osc1.frequency.exponentialRampToValueAtTime(base * 1.28, now + 0.16);

    osc2.frequency.setValueAtTime(base * 2.01, now);
    osc2.frequency.exponentialRampToValueAtTime(base * 3.7, now + 0.055);
    osc2.frequency.exponentialRampToValueAtTime(base * 2.5, now + 0.16);

    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(1950, now);
    flt.Q.value = 3.2;

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.175);

    const g2 = this.ctx.createGain();
    g2.gain.value = 0.32;

    osc1.connect(flt);
    osc2.connect(g2);
    g2.connect(flt);
    flt.connect(g);
    g.connect(this.master);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.19);
    osc2.stop(now + 0.19);
  }
}
