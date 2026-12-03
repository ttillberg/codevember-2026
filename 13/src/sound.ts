/**
 * Minimalist tactile studio foley, acoustic SFX & four-act ElevenLabs soundtrack engine:
 * - Four seamless electro-ambient soundtrack loops across the 10 levels:
 *   Act 1 (Levels 1–3), Act 2 (Levels 4–6), Act 3 (Levels 7–8), Act 4 (Levels 9–10)
 * - Smooth crossfade between acts and subtle subterranean low-pass dampening inside half-pipes
 * - Quiet filtered rolling bed as the sea-glass marble glides across matte ABS or the studio floor
 * - Tactile mechanical foley (wall clinks, morph actuator ticks, diaphragm iris drop/emerge, micro-switch clicks)
 * - Clean harmonic checkpoint chimes & grand-finale seal-pop, marble bounces, and smoke-plume whooshes
 * - Short architectural studio room reverb tail for spatial polish with minimal CPU/memory overhead
 */

import { DEVICE } from './device';

interface MusicTrack {
  el: HTMLAudioElement;
  gain: GainNode;
  primed: boolean;
  pauseTimer: number | null;
}

const MUSIC_VOLUME = DEVICE.isMobile ? 0.07 : 0.40;
const SFX_VOLUME = DEVICE.isMobile ? 0.55 : 1.0;
const MUSIC_URLS: readonly string[] = [
  `${import.meta.env.BASE_URL}audio/labyrinth-act1.mp3?v=7`,
  `${import.meta.env.BASE_URL}audio/labyrinth-act2.mp3?v=7`,
  `${import.meta.env.BASE_URL}audio/labyrinth-act3.mp3?v=7`,
  `${import.meta.env.BASE_URL}audio/labyrinth-act4.mp3?v=7`,
];

function actIndexForLevel(levelNum: number): number {
  if (levelNum <= 3) return 0;
  if (levelNum <= 6) return 1;
  if (levelNum <= 8) return 2;
  return 3;
}

export class LabyrinthSound {
  private ctx: AudioContext | null = null;
  private sfxBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private rollGain: GainNode | null = null;
  private rollFilter: BiquadFilterNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  private musicMaster: GainNode | null = null;
  private musicFilter: BiquadFilterNode | null = null;
  private musicTracks: MusicTrack[] = [];
  private currentAct = 0;
  private musicMuteTimer: number | null = null;
  private musicNeedsPlay = false;

  private enabled = true;
  private backgrounded = false;
  private suspendTimer: number | null = null;
  private lastHitAt = 0;
  private lastSubterranean = false;

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Switch soundtrack act across the 4 chapters (1–3, 4–6, 7–8, 9–10) with smooth crossfading */
  setLevel(levelNum: number) {
    const nextAct = actIndexForLevel(levelNum);
    if (nextAct === this.currentAct && this.musicTracks.length === MUSIC_URLS.length) {
      return;
    }
    this.currentAct = nextAct;
    if (!this.ctx || this.musicTracks.length < MUSIC_URLS.length) return;

    const now = this.ctx.currentTime;
    const incoming = this.musicTracks[nextAct];

    if (incoming.pauseTimer !== null) {
      window.clearTimeout(incoming.pauseTimer);
      incoming.pauseTimer = null;
    }

    for (let i = 0; i < this.musicTracks.length; i++) {
      if (i === nextAct) continue;
      const track = this.musicTracks[i];
      if (track.pauseTimer !== null) {
        window.clearTimeout(track.pauseTimer);
        track.pauseTimer = null;
      }
      if (this.enabled && !this.backgrounded && !track.el.paused) {
        track.gain.gain.setTargetAtTime(0.0001, now, 0.55);
        track.pauseTimer = window.setTimeout(() => {
          track.pauseTimer = null;
          if (this.currentAct !== i) {
            track.el.pause();
          }
        }, 2200);
      } else {
        track.gain.gain.setValueAtTime(0.0001, now);
        track.el.pause();
      }
    }

    if (this.enabled && !this.backgrounded) {
      this.playTrackElement(incoming);
      incoming.gain.gain.setTargetAtTime(1.0, now, 0.55);
    } else {
      incoming.gain.gain.setValueAtTime(1.0, now);
    }
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!this.ctx) return;

    if (this.musicMuteTimer !== null) {
      window.clearTimeout(this.musicMuteTimer);
      this.musicMuteTimer = null;
    }

    const now = this.ctx.currentTime;
    if (this.rollGain) {
      this.rollGain.gain.setTargetAtTime(0, now, 0.04);
    }
    if (this.sfxBus) {
      this.sfxBus.gain.setTargetAtTime(on ? SFX_VOLUME : 0.0001, now, 0.04);
    }
    if (this.musicMaster) {
      this.musicMaster.gain.setTargetAtTime(on && !this.backgrounded ? MUSIC_VOLUME : 0.0001, now, 0.12);
    }

    if (on && !this.backgrounded) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const active = this.musicTracks[this.currentAct];
      if (active) {
        this.playTrackElement(active);
      }
    } else if (!on) {
      this.musicMuteTimer = window.setTimeout(() => {
        this.musicMuteTimer = null;
        if (!this.enabled) {
          for (const t of this.musicTracks) t.el.pause();
        }
      }, 380);
    }
  }

  /** Cleanly mute and suspend all audio when the window blurs or tab hides, resuming smoothly on focus */
  setBackgrounded(paused: boolean) {
    if (paused === this.backgrounded) return;
    this.backgrounded = paused;
    if (!this.ctx) return;

    if (this.suspendTimer !== null) {
      window.clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }

    const now = this.ctx.currentTime;
    if (paused) {
      if (this.rollGain) this.rollGain.gain.setTargetAtTime(0, now, 0.02);
      if (this.sfxBus) this.sfxBus.gain.setTargetAtTime(0.0001, now, 0.02);
      if (this.musicMaster) this.musicMaster.gain.setTargetAtTime(0.0001, now, 0.03);
      this.suspendTimer = window.setTimeout(() => {
        this.suspendTimer = null;
        if (this.backgrounded) {
          for (const t of this.musicTracks) t.el.pause();
          if (this.ctx && this.ctx.state === 'running') {
            void this.ctx.suspend();
          }
        }
      }, 120);
    } else if (this.enabled) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (this.sfxBus) this.sfxBus.gain.setTargetAtTime(SFX_VOLUME, now, 0.04);
      if (this.musicMaster) this.musicMaster.gain.setTargetAtTime(MUSIC_VOLUME, now, 0.12);
      const active = this.musicTracks[this.currentAct];
      if (active) {
        this.playTrackElement(active);
      }
    }
  }

  private playTrackElement(track: MusicTrack) {
    if (track.pauseTimer !== null) {
      window.clearTimeout(track.pauseTimer);
      track.pauseTimer = null;
    }
    const p = track.el.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        track.primed = true;
        this.musicNeedsPlay = false;
      }).catch(() => {
        this.musicNeedsPlay = true;
      });
    } else {
      track.primed = true;
    }
  }

  /** Bless the next upcoming track on a user gesture so iOS Safari allows async act crossfades */
  private primeNextTrack() {
    const nextIdx = (this.currentAct + 1) % this.musicTracks.length;
    const next = this.musicTracks[nextIdx];
    if (!next || next.primed) return;
    next.primed = true;
    const p = next.el.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (this.currentAct !== nextIdx) {
          next.el.pause();
          try {
            next.el.currentTime = 0;
          } catch {
            // Ignore seek errors before metadata loads
          }
        }
      }).catch(() => {
        next.primed = false;
      });
    }
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Shared soft pink-tinted noise buffer (2s) for rolling bed, seal release & smoke whooshes
      const nLen = ctx.sampleRate * 2;
      const nBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
      const nData = nBuf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < nLen; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.95 * b2 + w * 0.048;
        nData[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.14) * 0.65));
      }
      this.noiseBuf = nBuf;

      // Master tactile SFX bus (on mobile, cut low rumble & match softer music headroom)
      const sfxBus = ctx.createGain();
      sfxBus.gain.value = SFX_VOLUME;
      if (DEVICE.isMobile) {
        const sfxHp = ctx.createBiquadFilter();
        sfxHp.type = 'highpass';
        sfxHp.frequency.value = 240;
        sfxHp.Q.value = 0.707;
        sfxBus.connect(sfxHp);
        sfxHp.connect(ctx.destination);
      } else {
        sfxBus.connect(ctx.destination);
      }
      this.sfxBus = sfxBus;

      // Four-act ElevenLabs soundtrack bus with gentle subterranean low-pass filter
      // plus 24 dB/oct mobile speaker EQ to eliminate sub-bass rumble & chassis distortion
      const musicFilter = ctx.createBiquadFilter();
      musicFilter.type = 'lowpass';
      musicFilter.frequency.value = this.lastSubterranean ? 1150 : 18500;
      musicFilter.Q.value = 0.65;

      const musicMaster = ctx.createGain();
      musicMaster.gain.value = 0.0001;
      if (DEVICE.isMobile) {
        const hp1 = ctx.createBiquadFilter();
        hp1.type = 'highpass';
        hp1.frequency.value = 320;
        hp1.Q.value = 0.707;

        const hp2 = ctx.createBiquadFilter();
        hp2.type = 'highpass';
        hp2.frequency.value = 320;
        hp2.Q.value = 0.707;

        const lowShelf = ctx.createBiquadFilter();
        lowShelf.type = 'lowshelf';
        lowShelf.frequency.value = 464;
        lowShelf.gain.value = -4.5;

        const airShelf = ctx.createBiquadFilter();
        airShelf.type = 'highshelf';
        airShelf.frequency.value = 2200;
        airShelf.gain.value = 2.5;

        musicFilter.connect(hp1);
        hp1.connect(hp2);
        hp2.connect(lowShelf);
        lowShelf.connect(airShelf);
        airShelf.connect(musicMaster);
      } else {
        musicFilter.connect(musicMaster);
      }
      musicMaster.connect(ctx.destination);
      this.musicFilter = musicFilter;
      this.musicMaster = musicMaster;

      this.musicTracks = MUSIC_URLS.map((url, idx) => {
        const el = new Audio(url);
        el.loop = true;
        el.preload = idx === this.currentAct ? 'auto' : 'metadata';
        el.crossOrigin = 'anonymous';
        const src = ctx.createMediaElementSource(el);
        const gain = ctx.createGain();
        gain.gain.value = idx === this.currentAct ? 1.0 : 0.0001;
        src.connect(gain);
        gain.connect(musicFilter);
        return { el, gain, primed: false, pauseTimer: null };
      });

      // Short subtle studio room reverb for chimes & finale acoustics
      const convolver = ctx.createConvolver();
      convolver.buffer = this.createRoomReverbImpulse(ctx, DEVICE.isMobile ? 1.1 : 1.6);

      const reverbSend = ctx.createGain();
      reverbSend.gain.value = 0.36;

      reverbSend.connect(convolver);
      convolver.connect(sfxBus);
      this.reverbSend = reverbSend;

      // Continuous ultra-quiet filtered noise bed for rolling marble on matte plastic
      const rollSrc = ctx.createBufferSource();
      rollSrc.buffer = nBuf;
      rollSrc.loop = true;

      const rollFilter = ctx.createBiquadFilter();
      rollFilter.type = 'bandpass';
      rollFilter.frequency.value = 340;
      rollFilter.Q.value = 2.6;

      const rollGain = ctx.createGain();
      rollGain.gain.value = 0;

      rollSrc.connect(rollFilter);
      rollFilter.connect(rollGain);
      rollGain.connect(sfxBus);
      rollSrc.start();

      this.rollFilter = rollFilter;
      this.rollGain = rollGain;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    if (!this.backgrounded && this.musicTracks.length === MUSIC_URLS.length) {
      const active = this.musicTracks[this.currentAct];
      if (active.el.paused || this.musicNeedsPlay) {
        this.playTrackElement(active);
        if (this.musicMaster) {
          this.musicMaster.gain.setTargetAtTime(MUSIC_VOLUME, this.ctx.currentTime, 0.35);
        }
      }
      this.primeNextTrack();
    }
  }

  /** Shift rolling resonance & soundtrack air subtly darker while the marble travels inside the underneath half-pipe rails */
  updateAmbience(inPipe: boolean) {
    if (inPipe === this.lastSubterranean) return;
    this.lastSubterranean = inPipe;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.rollFilter) {
      this.rollFilter.Q.setTargetAtTime(inPipe ? 4.2 : 2.6, now, 0.12);
    }
    if (this.musicFilter) {
      this.musicFilter.frequency.setTargetAtTime(inPipe ? 1150 : 18500, now, 0.22);
    }
  }

  private createRoomReverbImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, 3.0) * Math.min(1, i / (ctx.sampleRate * 0.018));
        const white = Math.random() * 2 - 1;
        const alpha = 0.08 + (1 - t) * 0.18;
        lp += (white - lp) * alpha;
        data[i] = lp * env * 0.62;
      }
    }
    return buf;
  }

  // =========================================================================
  // TACTILE STUDIO FOLEY & ACOUSTIC FEEDBACK
  // =========================================================================

  updateRoll(speed: number) {
    if (!this.ctx || !this.rollGain || !this.rollFilter || !this.enabled || this.ctx.state !== 'running') return;
    const norm = Math.min(1, speed / 2.6);
    const targetGain = norm > 0.04 ? norm * norm * 0.032 : 0;
    const baseFreq = this.lastSubterranean ? 175 : 220;
    const targetFreq = baseFreq + norm * (this.lastSubterranean ? 360 : 620);
    const now = this.ctx.currentTime;
    this.rollGain.gain.setTargetAtTime(targetGain, now, 0.04);
    this.rollFilter.frequency.setTargetAtTime(targetFreq, now, 0.05);
  }

  playWallHit(strength: number) {
    if (!this.enabled || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastHitAt < 0.045) return;
    this.lastHitAt = now;

    const vol = 0.024 + strength * 0.09;
    const baseFreq = 920 + Math.random() * 220 + strength * 260;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.58, now + 0.028);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(baseFreq * 2.42, now);
    osc2.frequency.exponentialRampToValueAtTime(baseFreq * 1.6, now + 0.018);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.038);

    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(0.0001, now);
    g2.gain.linearRampToValueAtTime(vol * 0.45, now + 0.0015);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);

    osc.connect(g);
    osc2.connect(g2);
    g.connect(this.sfxBus);
    g2.connect(this.sfxBus);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.045);
    osc2.stop(now + 0.028);
  }

  playCheckpoint(index: number, allCleared: boolean) {
    if (!this.enabled || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const notes = [293.66, 349.23, 440.0, 523.25, 659.25];
    const freq = notes[index % notes.length];

    const playTone = (f: number, delay: number, dur: number, amp: number) => {
      if (!this.ctx || !this.sfxBus) return;
      const t0 = now + delay;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t0);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(amp, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

      osc.connect(g);
      g.connect(this.sfxBus);
      if (this.reverbSend) g.connect(this.reverbSend);
      osc.start(t0);
      osc.stop(t0 + dur + 0.04);
    };

    playTone(freq, 0, 0.55, 0.075);
    playTone(freq * 2, 0.014, 0.3, 0.018);

    if (allCleared) {
      playTone(293.66, 0.14, 1.05, 0.055);
      playTone(440.0, 0.28, 1.15, 0.05);
      playTone(523.25, 0.42, 1.25, 0.048);
      playTone(659.25, 0.58, 1.5, 0.045);
    }
  }

  /** Subtle mechanical precision-actuator whirr & soft detent clicks when the sphere morphs between levels */
  playMorph() {
    if (!this.enabled || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(164.81, now + 0.48);
    osc.frequency.exponentialRampToValueAtTime(146.83, now + 0.95);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.028, now + 0.16);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);

    osc.connect(g);
    g.connect(this.sfxBus);
    if (this.reverbSend) g.connect(this.reverbSend);
    osc.start(now);
    osc.stop(now + 1.08);

    const tickTimes = [0.08, 0.24, 0.44, 0.64, 0.82];
    for (let i = 0; i < tickTimes.length; i++) {
      const t0 = now + tickTimes[i];
      const tick = this.ctx.createOscillator();
      tick.type = 'triangle';
      const f = 720 + i * 70;
      tick.frequency.setValueAtTime(f, t0);
      tick.frequency.exponentialRampToValueAtTime(f * 0.65, t0 + 0.02);

      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(0.0001, t0);
      tg.gain.linearRampToValueAtTime(0.016, t0 + 0.002);
      tg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.024);

      tick.connect(tg);
      tg.connect(this.sfxBus);
      tick.start(t0);
      tick.stop(t0 + 0.028);
    }
  }

  /** Hollow resonant clunk when dropping down through a diaphragm iris into the half-pipe below */
  playPortalDrop() {
    if (!this.enabled || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(349.23, now);
    osc.frequency.exponentialRampToValueAtTime(146.83, now + 0.18);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.08, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

    osc.connect(g);
    g.connect(this.sfxBus);
    if (this.reverbSend) g.connect(this.reverbSend);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  /** Crisp upward mechanical pop when emerging back out of an open iris onto the upper track */
  playPortalEmerge() {
    if (!this.enabled || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.13);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.06, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(g);
    g.connect(this.sfxBus);
    if (this.reverbSend) g.connect(this.reverbSend);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  /** Crisp Braun/Leica tactile micro-switch click-clack when pressing a floor Toggle Pad */
  playToggle(active: boolean) {
    if (!this.enabled || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const click = this.ctx.createOscillator();
    click.type = 'triangle';
    click.frequency.setValueAtTime(active ? 1180 : 880, now);
    click.frequency.exponentialRampToValueAtTime(active ? 540 : 410, now + 0.025);

    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.0001, now);
    cg.gain.linearRampToValueAtTime(0.08, now + 0.002);
    cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

    click.connect(cg);
    cg.connect(this.sfxBus);
    click.start(now);
    click.stop(now + 0.038);

    const tone = this.ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(active ? 440 : 349.23, now + 0.028);
    tone.frequency.exponentialRampToValueAtTime(active ? 587.33 : 293.66, now + 0.2);

    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.0001, now + 0.028);
    tg.gain.linearRampToValueAtTime(0.038, now + 0.042);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    tone.connect(tg);
    tg.connect(this.sfxBus);
    if (this.reverbSend) tg.connect(this.reverbSend);
    tone.start(now + 0.028);
    tone.stop(now + 0.3);
  }

  /** Brief rising tension hum as the sphere lifts before dropping in the grand finale */
  playFinaleLift() {
    if (!this.enabled || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(146.83, now);
    osc.frequency.exponentialRampToValueAtTime(293.66, now + 0.52);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);

    osc.connect(g);
    g.connect(this.sfxBus);
    if (this.reverbSend) g.connect(this.reverbSend);
    osc.start(now);
    osc.stop(now + 0.66);
  }

  /** Tactile studio floor landing + pressurized polycarbonate equatorial seal pop + D-major9 chime bloom */
  playFinaleSealPop() {
    if (!this.enabled || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 1. Clean studio floor landing thump
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(125, now);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.18);
    const thumpG = ctx.createGain();
    thumpG.gain.setValueAtTime(0.0001, now);
    thumpG.gain.linearRampToValueAtTime(0.22, now + 0.006);
    thumpG.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    thump.connect(thumpG);
    thumpG.connect(this.sfxBus);
    thump.start(now);
    thump.stop(now + 0.28);

    // 2. Crisp acrylic equatorial seal snap + pressurized air release
    const snap = ctx.createOscillator();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(1480, now + 0.012);
    snap.frequency.exponentialRampToValueAtTime(520, now + 0.068);
    const snapG = ctx.createGain();
    snapG.gain.setValueAtTime(0.0001, now + 0.012);
    snapG.gain.linearRampToValueAtTime(0.16, now + 0.016);
    snapG.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    snap.connect(snapG);
    snapG.connect(this.sfxBus);
    if (this.reverbSend) snapG.connect(this.reverbSend);
    snap.start(now + 0.012);
    snap.stop(now + 0.1);

    if (this.noiseBuf) {
      const hiss = ctx.createBufferSource();
      hiss.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3100, now + 0.01);
      bp.frequency.exponentialRampToValueAtTime(1400, now + 0.16);
      bp.Q.value = 1.6;
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.0001, now + 0.01);
      hg.gain.linearRampToValueAtTime(0.09, now + 0.02);
      hg.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      hiss.connect(bp);
      bp.connect(hg);
      hg.connect(this.sfxBus);
      hiss.start(now + 0.01, Math.random() * 1.0, 0.22);
    }

    // 3. Two hollow polycarbonate dome separation clacks (left & right stereo)
    for (let i = 0; i < 2; i++) {
      const t0 = now + 0.055 + i * 0.045;
      const o = ctx.createOscillator();
      o.type = 'sine';
      const f = i === 0 ? 740 : 620;
      o.frequency.setValueAtTime(f, t0);
      o.frequency.exponentialRampToValueAtTime(f * 0.72, t0 + 0.065);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.075, t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.085);
      const pan = ctx.createStereoPanner();
      pan.pan.value = i === 0 ? 0.55 : -0.55;
      o.connect(g);
      g.connect(pan);
      pan.connect(this.sfxBus);
      o.start(t0);
      o.stop(t0 + 0.095);
    }

    // 4. Clean celebratory chime arpeggio
    const fanfare = [293.66, 369.99, 440.0, 554.37, 659.25, 880.0];
    for (let i = 0; i < fanfare.length; i++) {
      const t0 = now + 0.14 + i * 0.095;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(fanfare[i], t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.045, t0 + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.1);
      osc.connect(g);
      g.connect(this.sfxBus);
      if (this.reverbSend) g.connect(this.reverbSend);
      osc.start(t0);
      osc.stop(t0 + 2.2);
    }
  }

  /** Authentic glassy sea-glass marble clink-bounce on the studio floor */
  playMarbleBounce(strength: number) {
    if (!this.enabled || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const vol = 0.025 + Math.min(1, strength) * 0.095;

    const f1 = 2350 + Math.random() * 280;
    const f2 = f1 * 2.18;

    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.setValueAtTime(f1, now);
    o1.frequency.exponentialRampToValueAtTime(f1 * 0.92, now + 0.042);

    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(f2, now);

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(vol, now + 0.0015);
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, now);
    g2.gain.linearRampToValueAtTime(vol * 0.4, now + 0.001);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

    o1.connect(g1);
    o2.connect(g2);
    g1.connect(this.sfxBus);
    g2.connect(this.sfxBus);
    if (this.reverbSend) g1.connect(this.reverbSend);
    o1.start(now);
    o2.start(now);
    o1.stop(now + 0.07);
    o2.stop(now + 0.038);
  }

  /** Soft pressurized colored-smoke flare billow whoosh */
  playSmokePlume(panVal = 0) {
    if (!this.enabled || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-0.9, Math.min(0.9, panVal));
    pan.connect(this.sfxBus);
    if (this.reverbSend) pan.connect(this.reverbSend);

    if (this.noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(520 + Math.random() * 260, now);
      bp.frequency.exponentialRampToValueAtTime(1450 + Math.random() * 450, now + 0.24);
      bp.frequency.exponentialRampToValueAtTime(340, now + 0.78);
      bp.Q.value = 1.1;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.052, now + 0.1);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(pan);
      src.start(now, Math.random() * 1.0, 0.9);
    }
  }
}
