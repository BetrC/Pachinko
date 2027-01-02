import type { BallMaterialKind } from '../config/machineConfig';
import type { LaneTier } from '../core/types';

type WaveKind = 'sine' | 'triangle' | 'square' | 'sawtooth';

/**
 * Pure PCM AudioBuffer procedural synthesizer.
 * Uses ONLY `createBuffer` + `createBufferSource` + `createGain` (zero `createOscillator` / AudioParam ramps)
 * so it works 100% reliably on real Android & iOS WeChat Mini Game `wx.createWebAudioContext()` AND all Web browsers!
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private bgmBuffer: AudioBuffer | null = null;
  private bgmSource: AudioBufferSourceNode | null = null;
  private material: BallMaterialKind = 'steel';
  private muted = false;
  private bgmEnabled = true;
  private volume = 1.0;
  private lastImpactTime = 0;
  private lastPayoutClinkTime = 0;
  private activeVoices = 0;
  private readonly maxVoices = 14;
  private readonly synthSampleRate = 22050;

  private isContextPlayable(): boolean {
    if (!this.ctx || !this.masterGain || this.muted) return false;
    // Note: On some Android WeChat clients, `ctx.state` may be undefined; only block if explicitly suspended/closed!
    const st = (this.ctx as unknown as { state?: string }).state;
    if (st === 'suspended' || st === 'closed') return false;
    return true;
  }

  public unlock(): void {
    try {
      const wxApi = (
        globalThis as unknown as {
          wx?: {
            createWebAudioContext?: () => AudioContext;
            setInnerAudioOption?: (opts: { obeyMuteSwitch?: boolean; mixWithOther?: boolean }) => void;
          };
        }
      ).wx;

      if (!this.ctx) {
        if (wxApi && typeof wxApi.setInnerAudioOption === 'function') {
          try {
            wxApi.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true });
          } catch {
            // ignore
          }
        }
        if (wxApi && typeof wxApi.createWebAudioContext === 'function') {
          this.ctx = wxApi.createWebAudioContext();
        } else if (typeof window !== 'undefined') {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (!AudioCtx) return;
          this.ctx = new AudioCtx();
        } else {
          return;
        }
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : this.volume;
        this.masterGain.connect(this.ctx.destination);

        this.bgmGain = this.ctx.createGain();
        this.bgmGain.gain.value = this.bgmEnabled ? 0.95 : 0;
        this.bgmGain.connect(this.masterGain);
      }

      const st = (this.ctx as unknown as { state?: string }).state;
      if (st === 'suspended' && typeof this.ctx.resume === 'function') {
        void this.ctx.resume();
      }
      this.startBgmLoop();
    } catch {
      // ignore audio init errors on unsupported environments
    }
  }

  public setBgmEnabled(enabled: boolean): void {
    this.bgmEnabled = enabled;
    if (this.bgmGain) {
      this.bgmGain.gain.value = enabled ? 0.95 : 0;
    }
    if (enabled && this.ctx) {
      this.startBgmLoop();
    }
  }

  private sampleWave(phase: number, wave: WaveKind): number {
    const p = phase - Math.floor(phase);
    switch (wave) {
      case 'sine':
        return Math.sin(p * Math.PI * 2);
      case 'triangle':
        return 1 - 4 * Math.abs(p - 0.5);
      case 'square':
        return p < 0.5 ? 0.7 : -0.7;
      case 'sawtooth':
        return 2 * p - 1;
    }
  }

  /**
   * Pre-synthesizes a warm, cheerful 8-bar 108 BPM Japanese arcade-lounge BGM loop into a single PCM AudioBuffer.
   * Plays via a single hardware-looped AudioBufferSourceNode: zero setInterval jitter, 0 KB bundle size, 100% WeChat compatible!
   */
  private ensureBgmBuffer(): AudioBuffer | null {
    if (!this.ctx) return null;
    if (this.bgmBuffer) return this.bgmBuffer;

    const sr = this.synthSampleRate;
    const stepSec = 0.278; // 108 BPM eighth note
    const chords: ReadonlyArray<{ bass: number; pad: number[]; arp: number[] }> = [
      { bass: 130.81, pad: [261.63, 329.63, 392.0, 493.88], arp: [523.25, 659.25, 783.99, 987.77, 783.99, 659.25, 587.33, 659.25] },
      { bass: 110.0, pad: [220.0, 261.63, 329.63, 392.0], arp: [523.25, 659.25, 783.99, 880.0, 783.99, 659.25, 523.25, 587.33] },
      { bass: 174.61, pad: [261.63, 329.63, 349.23, 440.0], arp: [659.25, 698.46, 880.0, 1046.5, 880.0, 698.46, 659.25, 587.33] },
      { bass: 196.0, pad: [246.94, 293.66, 329.63, 392.0], arp: [587.33, 659.25, 783.99, 987.77, 880.0, 783.99, 659.25, 587.33] },
      { bass: 164.81, pad: [246.94, 293.66, 329.63, 392.0], arp: [659.25, 783.99, 987.77, 1174.66, 987.77, 783.99, 659.25, 587.33] },
      { bass: 110.0, pad: [220.0, 261.63, 329.63, 392.0], arp: [523.25, 659.25, 880.0, 783.99, 659.25, 587.33, 523.25, 440.0] },
      { bass: 146.83, pad: [261.63, 293.66, 349.23, 440.0], arp: [587.33, 698.46, 880.0, 1046.5, 880.0, 698.46, 587.33, 659.25] },
      { bass: 196.0, pad: [246.94, 293.66, 349.23, 440.0], arp: [587.33, 783.99, 880.0, 987.77, 880.0, 783.99, 659.25, 587.33] },
    ];

    const totalSteps = chords.length * 8;
    const totalSamples = Math.floor(totalSteps * stepSec * sr);
    const buf = this.ctx.createBuffer(1, totalSamples, sr);
    const data = buf.getChannelData(0);

    const mixNote = (
      startSec: number,
      durSec: number,
      freq: number,
      amp: number,
      attackSec: number,
      wave: WaveKind,
    ) => {
      const startIdx = Math.floor(startSec * sr);
      const len = Math.floor(durSec * sr);
      const attackSamples = Math.max(1, Math.floor(attackSec * sr));
      const invSr = 1 / sr;
      for (let i = 0; i < len; i++) {
        const idx = startIdx + i;
        if (idx >= totalSamples) break;
        const t = i * invSr;
        const env =
          i < attackSamples
            ? i / attackSamples
            : Math.exp((-4.8 * (i - attackSamples)) / Math.max(1, len - attackSamples));
        data[idx] += this.sampleWave(freq * t, wave) * amp * env;
      }
    };

    for (let step = 0; step < totalSteps; step++) {
      const t0 = step * stepSec;
      const barIdx = Math.floor(step / 8);
      const stepInBar = step % 8;
      const chord = chords[barIdx];

      if (stepInBar === 0) {
        for (const f of chord.pad) {
          mixNote(t0, 2.1, f, 0.072, 0.08, 'sine');
        }
      }
      if (stepInBar === 0 || stepInBar === 4) {
        mixNote(t0, 0.44, chord.bass, stepInBar === 0 ? 0.19 : 0.14, 0.015, 'triangle');
      }
      if (stepInBar !== 3) {
        mixNote(t0, 0.24, chord.arp[stepInBar], stepInBar === 0 || stepInBar === 4 ? 0.15 : 0.11, 0.008, 'sine');
      }
    }

    // Soft clamp
    for (let i = 0; i < totalSamples; i++) {
      if (data[i] > 0.9) data[i] = 0.9;
      else if (data[i] < -0.9) data[i] = -0.9;
    }

    this.bgmBuffer = buf;
    return buf;
  }

  private startBgmLoop(): void {
    if (!this.ctx || !this.bgmGain || this.bgmSource) return;
    try {
      const buf = this.ensureBgmBuffer();
      if (!buf) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(this.bgmGain);
      src.start(0);
      this.bgmSource = src;
    } catch {
      // ignore
    }
  }

  public stopBgmLoop(): void {
    if (this.bgmSource) {
      try {
        this.bgmSource.stop();
        this.bgmSource.disconnect();
      } catch {
        // ignore
      }
      this.bgmSource = null;
    }
  }

  public suspend(): void {
    if (this.ctx && typeof this.ctx.suspend === 'function') {
      try {
        void this.ctx.suspend();
      } catch {
        // ignore
      }
    }
  }

  public resume(): void {
    if (this.ctx && typeof this.ctx.resume === 'function') {
      try {
        void this.ctx.resume();
      } catch {
        // ignore
      }
    }
  }

  public setMaterial(kind: BallMaterialKind): void {
    this.material = kind;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain) {
      this.masterGain.gain.value = muted ? 0 : this.volume;
    }
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && !this.muted) {
      this.masterGain.gain.value = this.volume;
    }
  }

  /**
   * Plays a synthesized single-tone or pitch-gliding PCM buffer through `AudioBufferSourceNode`.
   */
  private playTone(
    delaySec: number,
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    gainPeak: number,
    wave: WaveKind = 'sine',
    overtoneFreq?: number,
    overtoneWave: WaveKind = 'triangle',
  ): void {
    if (!this.isContextPlayable() || !this.ctx || !this.masterGain) return;
    if (this.activeVoices >= this.maxVoices + 4) return;
    try {
      const sr = this.synthSampleRate;
      const len = Math.max(64, Math.floor(durationSec * sr));
      const buf = this.ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      const attackSamples = Math.max(1, Math.floor(0.0025 * sr));
      const invSr = 1 / sr;
      let phase1 = 0;
      let phase2 = 0;

      for (let i = 0; i < len; i++) {
        const u = i / len;
        const f1 = freqStart + (freqEnd - freqStart) * u;
        phase1 += f1 * invSr;
        let sample = this.sampleWave(phase1, wave);
        if (overtoneFreq) {
          phase2 += overtoneFreq * invSr;
          sample = sample * 0.68 + this.sampleWave(phase2, overtoneWave) * 0.32;
        }
        const env =
          i < attackSamples
            ? i / attackSamples
            : Math.exp((-6.2 * (i - attackSamples)) / Math.max(1, len - attackSamples));
        data[i] = sample * gainPeak * env;
      }

      this.activeVoices += 1;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.masterGain);
      const startAt = Math.max(0, (this.ctx.currentTime || 0) + Math.max(0, delaySec));
      src.start(startAt);
      src.onended = () => {
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      };
    } catch {
      // ignore transient audio errors
    }
  }

  public playImpact(speed: number, kind: 'pin' | 'divider' | 'wall' | 'ball'): void {
    if (!this.isContextPlayable() || !this.ctx) return;
    const now = this.ctx.currentTime || 0;
    if (now - this.lastImpactTime < 0.018 || this.activeVoices >= this.maxVoices) {
      return;
    }
    this.lastImpactTime = now;

    const intensity = Math.min(1, Math.max(0.1, (speed - 4) / 85));
    const gain = (kind === 'wall' ? 0.16 : 0.28) * intensity;
    const jitter = 0.93 + Math.random() * 0.14;

    if (this.material === 'steel') {
      const f1 = (kind === 'divider' ? 2850 : kind === 'wall' ? 1900 : 3550) * jitter;
      this.playTone(0, f1, f1, 0.075, gain, 'sine', f1 * 2.04, 'triangle');
    } else {
      const f1 = (kind === 'divider' ? 1650 : kind === 'wall' ? 980 : 1480) * jitter;
      this.playTone(0, f1, f1, 0.048, gain * 1.05, 'sine', f1 * 2.28, 'triangle');
    }
  }

  public playSpringTick(pullRatio: number): void {
    if (!this.isContextPlayable()) return;
    this.playTone(0, 420 + pullRatio * 560, 420 + pullRatio * 560, 0.036, 0.08, 'triangle');
  }

  public playPlungerRelease(pullRatio: number): void {
    if (!this.isContextPlayable()) return;
    this.playTone(0, 190 + pullRatio * 120, 52, 0.1, 0.36 * (0.4 + pullRatio * 0.6), 'sine');
    this.playTone(0, 340 + pullRatio * 260, 160, 0.15, 0.1, 'sawtooth');
  }

  public playMarqueeStep(slotIndex: number): void {
    if (!this.isContextPlayable()) return;
    const f = 580 + slotIndex * 42;
    this.playTone(0, f, f, 0.048, 0.08, 'square');
  }

  public playMarqueeLock(hasHighTier: boolean): void {
    if (!this.isContextPlayable()) return;
    const notes = hasHighTier ? [659.25, 880.0, 1174.66, 1567.98] : [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      this.playTone(idx * 0.055, freq, freq, 0.24, 0.16, 'triangle');
    });
  }

  public playWinFanfare(tier: LaneTier, combo: number): void {
    if (!this.isContextPlayable()) return;
    const pitchScale = Math.pow(1.06, Math.min(combo - 1, 5));
    const notes =
      tier === 'rainbow'
        ? [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0]
        : tier === 'gold'
          ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
          : [523.25, 659.25, 783.99, 1046.5];

    notes.forEach((freq, idx) => {
      this.playTone(
        idx * 0.075,
        freq * pitchScale,
        freq * pitchScale,
        0.34,
        0.18,
        tier === 'rainbow' ? 'sawtooth' : 'triangle',
      );
    });
  }

  public playPayoutGateOpen(): void {
    if (!this.isContextPlayable()) return;
    this.playTone(0, 240, 82, 0.075, 0.3, 'triangle');
    this.playTone(0.015, 1950, 1950, 0.055, 0.18, 'sine', 4100, 'triangle');
  }

  public playPayoutBallClink(indexInBurst: number): void {
    if (!this.isContextPlayable() || !this.ctx) return;
    const now = this.ctx.currentTime || 0;
    if (now - this.lastPayoutClinkTime < 0.044) return;
    this.lastPayoutClinkTime = now;

    const jitter = 0.94 + Math.random() * 0.12;
    const pitchClimb = 1 + Math.min(indexInBurst, 28) * 0.018;

    if (this.material === 'steel') {
      this.playTone(0, 2650 * jitter * pitchClimb, 2650 * jitter * pitchClimb, 0.085, 0.24, 'sine', 5850 * jitter);
      this.playTone(0.05, 3150 * jitter * pitchClimb, 3150 * jitter * pitchClimb, 0.06, 0.14, 'sine', 6700 * jitter);
    } else {
      this.playTone(0, 1340 * jitter * pitchClimb, 1340 * jitter * pitchClimb, 0.06, 0.24, 'sine', 2950 * jitter);
      this.playTone(0.048, 1620 * jitter * pitchClimb, 1620 * jitter * pitchClimb, 0.045, 0.14, 'sine', 3450 * jitter);
    }

    if (indexInBurst % 2 === 0) {
      const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98];
      const f = scale[Math.min(scale.length - 1, Math.floor(indexInBurst / 2))];
      this.playTone(0, f, f, 0.16, 0.1, 'sine');
    }
  }

  public playPayoutComplete(): void {
    if (!this.isContextPlayable()) return;
    const notes = [1046.5, 1318.51, 1567.98];
    notes.forEach((f, idx) => {
      this.playTone(idx * 0.035, f, f, 0.28, 0.13, 'triangle');
    });
  }

  public playMiss(): void {
    if (!this.isContextPlayable()) return;
    this.playTone(0, 280, 145, 0.24, 0.18, 'sine');
  }

  public playFunnelToss(): void {
    if (!this.isContextPlayable()) return;
    const jitter = 0.94 + Math.random() * 0.12;
    this.playTone(0.03, 1850 * jitter, 1850 * jitter, 0.045, 0.15, 'sine', 3700 * jitter);
  }

  public playFeedBallClick(stagedCount: number): void {
    if (!this.isContextPlayable()) return;
    const pitch = 1 + Math.min(stagedCount, 24) * 0.028;
    this.playTone(0, 2400 * pitch, 2400 * pitch, 0.06, 0.24, 'sine', 4850 * pitch);
    this.playTone(0.045, 1650 * pitch, 1650 * pitch, 0.05, 0.15, 'sine', 3300 * pitch);
  }

  public playCollectScoop(count: number): void {
    if (!this.isContextPlayable()) return;
    const clinks = Math.min(7, Math.max(3, Math.ceil(count / 4)));
    for (let i = 0; i < clinks; i++) {
      const jitter = 0.92 + Math.random() * 0.16;
      const base = (this.material === 'steel' ? 2750 : 1420) * jitter;
      this.playTone(0.22 + i * 0.042, base, base, 0.075, 0.21, 'sine', base * 2.1);
    }
  }

  public playCoinPackBuy(): void {
    if (!this.isContextPlayable()) return;
    const notes = [987.77, 1318.51];
    notes.forEach((f, idx) => {
      this.playTone(idx * 0.07, f, f, 0.16, 0.2, 'sine', f * 2);
    });
  }

  public playCardAwarded(count = 1): void {
    if (!this.isContextPlayable()) return;
    const notes =
      count >= 4
        ? [880.0, 1046.5, 1318.51, 1567.98, 2093.0, 2637.02]
        : count >= 2
          ? [1046.5, 1318.51, 1567.98, 2093.0, 2349.32]
          : [1046.5, 1318.51, 1567.98, 2093.0];
    notes.forEach((f, idx) => {
      this.playTone(idx * 0.052, f, f, 0.24, 0.22, 'sine', f * 1.5);
    });
  }
}
