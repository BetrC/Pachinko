import type { BallMaterialKind } from '../config/machineConfig';
import type { LaneTier } from '../core/types';

/**
 * Pure Web Audio API procedural acoustic synthesizer.
 * Switches seamlessly between crisp metallic steel-ball resonance and warm ceramic-ball clicks.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private material: BallMaterialKind = 'steel';
  private muted = false;
  private bgmEnabled = true;
  private volume = 0.72;
  private lastImpactTime = 0;
  private lastPayoutClinkTime = 0;
  private activeVoices = 0;
  private readonly maxVoices = 14;
  private bgmTimer: ReturnType<typeof setInterval> | null = null;
  private bgmStep = 0;

  public unlock(): void {
    if (!this.ctx) {
      const wxApi = (globalThis as unknown as { wx?: { createWebAudioContext?: () => AudioContext } }).wx;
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
      this.bgmGain.gain.value = this.bgmEnabled ? 0.55 : 0;
      this.bgmGain.connect(this.masterGain);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.startBgmLoop();
  }

  public setBgmEnabled(enabled: boolean): void {
    this.bgmEnabled = enabled;
    if (this.bgmGain && this.ctx) {
      this.bgmGain.gain.setTargetAtTime(enabled ? 0.55 : 0, this.ctx.currentTime, 0.06);
    }
    if (enabled && this.ctx) {
      this.startBgmLoop();
    }
  }

  /**
   * Warm, cheerful 108 BPM Japanese arcade-lounge procedural BGM loop:
   * - 8-bar Cmaj7 -> Am7 -> Fmaj7 -> G6 -> Em7 -> Am7 -> Dm7 -> G9 Rhodes chord pad
   * - Playful marimba pentatonic arpeggio + gentle bass pulse
   * - Zero audio file bloat (0 KB) and tuned soft so metallic steel-ball SFX always shine clearly!
   */
  private startBgmLoop(): void {
    if (this.bgmTimer !== null) return;
    // 108 BPM eighth-note step (~277ms)
    const stepMs = 278;
    const chords: ReadonlyArray<{ bass: number; pad: number[]; arp: number[] }> = [
      // Cmaj7
      { bass: 130.81, pad: [261.63, 329.63, 392.0, 493.88], arp: [523.25, 659.25, 783.99, 987.77, 783.99, 659.25, 587.33, 659.25] },
      // Am7
      { bass: 110.0, pad: [220.0, 261.63, 329.63, 392.0], arp: [523.25, 659.25, 783.99, 880.0, 783.99, 659.25, 523.25, 587.33] },
      // Fmaj7
      { bass: 174.61, pad: [261.63, 329.63, 349.23, 440.0], arp: [659.25, 698.46, 880.0, 1046.5, 880.0, 698.46, 659.25, 587.33] },
      // G6
      { bass: 196.0, pad: [246.94, 293.66, 329.63, 392.0], arp: [587.33, 659.25, 783.99, 987.77, 880.0, 783.99, 659.25, 587.33] },
      // Em7
      { bass: 164.81, pad: [246.94, 293.66, 329.63, 392.0], arp: [659.25, 783.99, 987.77, 1174.66, 987.77, 783.99, 659.25, 587.33] },
      // Am7
      { bass: 110.0, pad: [220.0, 261.63, 329.63, 392.0], arp: [523.25, 659.25, 880.0, 783.99, 659.25, 587.33, 523.25, 440.0] },
      // Dm7
      { bass: 146.83, pad: [261.63, 293.66, 349.23, 440.0], arp: [587.33, 698.46, 880.0, 1046.5, 880.0, 698.46, 587.33, 659.25] },
      // G9
      { bass: 196.0, pad: [246.94, 293.66, 349.23, 440.0], arp: [587.33, 783.99, 880.0, 987.77, 880.0, 783.99, 659.25, 587.33] },
    ];

    this.bgmTimer = setInterval(() => {
      if (this.muted || !this.bgmEnabled || !this.ctx || !this.bgmGain || this.ctx.state !== 'running') {
        return;
      }
      const now = this.ctx.currentTime + 0.02;
      const barIdx = Math.floor(this.bgmStep / 8) % chords.length;
      const stepInBar = this.bgmStep % 8;
      const chord = chords[barIdx];
      this.bgmStep = (this.bgmStep + 1) % (chords.length * 8);

      // 1. Warm Rhodes chord pad on beat 1 of each bar
      if (stepInBar === 0) {
        for (const freq of chord.pad) {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.024, now + 0.08);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 2.1);
          osc.connect(g);
          g.connect(this.bgmGain);
          osc.start(now);
          osc.stop(now + 2.15);
        }
      }

      // 2. Soft bouncy bass on beats 1 & 3 (steps 0 & 4)
      if (stepInBar === 0 || stepInBar === 4) {
        const bassOsc = this.ctx.createOscillator();
        const bassGain = this.ctx.createGain();
        bassOsc.type = 'triangle';
        bassOsc.frequency.setValueAtTime(chord.bass, now);
        bassGain.gain.setValueAtTime(0.0001, now);
        bassGain.gain.linearRampToValueAtTime(stepInBar === 0 ? 0.065 : 0.045, now + 0.015);
        bassGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
        bassOsc.connect(bassGain);
        bassGain.connect(this.bgmGain);
        bassOsc.start(now);
        bassOsc.stop(now + 0.45);
      }

      // 3. Playful marimba pluck on rhythmic pattern (skipping step 3 for airy groove!)
      if (stepInBar !== 3) {
        const noteFreq = chord.arp[stepInBar];
        const mOsc = this.ctx.createOscillator();
        const mGain = this.ctx.createGain();
        mOsc.type = 'sine';
        mOsc.frequency.setValueAtTime(noteFreq, now);
        const accent = stepInBar === 0 || stepInBar === 4 ? 0.052 : 0.036;
        mGain.gain.setValueAtTime(0.0001, now);
        mGain.gain.linearRampToValueAtTime(accent, now + 0.008);
        mGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
        mOsc.connect(mGain);
        mGain.connect(this.bgmGain);
        mOsc.start(now);
        mOsc.stop(now + 0.26);
      }
    }, stepMs);
  }

  public stopBgmLoop(): void {
    if (this.bgmTimer !== null) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  public suspend(): void {
    if (this.ctx && this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
      void this.ctx.suspend();
    }
  }

  public resume(): void {
    if (this.ctx && this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      void this.ctx.resume();
    }
  }

  public setMaterial(kind: BallMaterialKind): void {
    this.material = kind;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public playImpact(speed: number, kind: 'pin' | 'divider' | 'wall' | 'ball'): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastImpactTime < 0.016 || this.activeVoices >= this.maxVoices) return;
    this.lastImpactTime = now;

    const norm = Math.min(1, Math.max(0.08, (speed - 4) / 85));
    const gainLevel = (kind === 'wall' ? 0.12 : 0.24) * norm;
    const jitter = 0.93 + Math.random() * 0.14;

    if (this.material === 'steel') {
      const f1 = (kind === 'divider' ? 2850 : kind === 'wall' ? 1900 : 3550) * jitter;
      const f2 = f1 * 2.04;
      this.playModalPing(now, f1, f2, gainLevel, 0.075);
    } else {
      const f1 = (kind === 'divider' ? 1650 : kind === 'wall' ? 980 : 1480) * jitter;
      const f2 = f1 * 2.28;
      this.playModalPing(now, f1, f2, gainLevel * 1.05, 0.045);
    }
  }

  private playModalPing(
    startTime: number,
    freq1: number,
    freq2: number,
    level: number,
    decay: number,
  ): void {
    if (!this.ctx || !this.masterGain) return;
    this.activeVoices += 1;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq1, startTime);
    osc2.frequency.setValueAtTime(freq2, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(level, startTime + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + decay);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(this.masterGain);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + decay + 0.01);
    osc2.stop(startTime + decay + 0.01);
    osc1.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    };
  }

  public playSpringTick(pullRatio: number): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420 + pullRatio * 560, now);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  public playPlungerRelease(pullRatio: number): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Punchy mechanical thump
    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(190 + pullRatio * 120, now);
    thump.frequency.exponentialRampToValueAtTime(52, now + 0.09);
    thumpGain.gain.setValueAtTime(0.32 * (0.4 + pullRatio * 0.6), now);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    thump.connect(thumpGain);
    thumpGain.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.11);

    // Metallic coil spring twang
    const twang = this.ctx.createOscillator();
    const twangGain = this.ctx.createGain();
    twang.type = 'sawtooth';
    twang.frequency.setValueAtTime(340 + pullRatio * 260, now);
    twang.frequency.exponentialRampToValueAtTime(160, now + 0.15);
    twangGain.gain.setValueAtTime(0.08, now);
    twangGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    twang.connect(twangGain);
    twangGain.connect(this.masterGain);
    twang.start(now);
    twang.stop(now + 0.17);
  }

  public playMarqueeStep(slotIndex: number): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(580 + slotIndex * 42, now);
    gain.gain.setValueAtTime(0.065, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  public playMarqueeLock(hasHighTier: boolean): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const notes = hasHighTier ? [659.25, 880, 1174.66, 1567.98] : [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.25);
    });
  }

  public playWinFanfare(tier: LaneTier, combo: number): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const transpose = Math.pow(1.06, Math.min(combo - 1, 5));
    const baseNotes =
      tier === 'rainbow'
        ? [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093]
        : tier === 'gold'
          ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
          : [523.25, 659.25, 783.99, 1046.5];

    baseNotes.forEach((freq, idx) => {
      const t = now + idx * 0.075;
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = tier === 'rainbow' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq * transpose, t);
      gain.gain.setValueAtTime(0.16, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.36);
    });
  }

  public playPayoutGateOpen(): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Tactile solenoid shutter "ka-chunk!" right before balls pour out of the chrome spout
    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(240, now);
    thud.frequency.exponentialRampToValueAtTime(82, now + 0.065);
    thudGain.gain.setValueAtTime(0.28, now);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    thud.connect(thudGain);
    thudGain.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.085);

    this.playModalPing(now + 0.015, 1950, 4100, 0.16, 0.055);
  }

  public playPayoutBallClink(indexInBurst: number): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastPayoutClinkTime < 0.042 || this.activeVoices >= this.maxVoices + 4) return;
    this.lastPayoutClinkTime = now;
    const jitter = 0.94 + Math.random() * 0.12;
    const pitchBoost = 1 + Math.min(indexInBurst, 28) * 0.018;

    if (this.material === 'steel') {
      // 1. Primary crisp steel-on-steel pile impact
      this.playModalPing(now, 2650 * jitter * pitchBoost, 5850 * jitter, 0.24, 0.09);
      // 2. Authentic secondary physical bounce clink (+52ms) matching 3D ball rebound in hopper!
      this.playModalPing(now + 0.052, 3150 * jitter * pitchBoost, 6700 * jitter, 0.13, 0.065);
    } else {
      this.playModalPing(now, 1340 * jitter * pitchBoost, 2950 * jitter, 0.24, 0.06);
      this.playModalPing(now + 0.048, 1620 * jitter * pitchBoost, 3450 * jitter, 0.13, 0.045);
    }

    // 3. Subtle ascending pentatonic reward chime every 2nd ball for addictive arcade euphoria
    if (indexInBurst % 2 === 0) {
      const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98];
      const freq = pentatonic[Math.min(pentatonic.length - 1, Math.floor(indexInBurst / 2))];
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.085, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.17);
    }
  }

  public playPayoutComplete(): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    // Sparkling completion triad chord when the final payout ball settles into the hopper
    [1046.5, 1318.51, 1567.98].forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.035;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.30);
    });
  }

  public playMiss(): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(145, now + 0.22);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playFunnelToss(): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const jitter = 0.94 + Math.random() * 0.12;
    this.playModalPing(now + 0.03, 1850 * jitter, 3700 * jitter, 0.13, 0.045);
  }

  public playFeedBallClick(stagedCount: number): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const pitchBoost = 1 + Math.min(stagedCount, 24) * 0.028;
    // Crisp metallic drop + chute intake clack
    this.playModalPing(now, 2400 * pitchBoost, 4850 * pitchBoost, 0.22, 0.06);
    this.playModalPing(now + 0.045, 1650 * pitchBoost, 3300 * pitchBoost, 0.14, 0.05);
  }

  public playCollectScoop(count: number): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const bursts = Math.min(7, Math.max(3, Math.ceil(count / 4)));
    // Tactile cascading rattle of steel balls poured from hand into the left basket!
    for (let i = 0; i < bursts; i++) {
      const t = now + 0.22 + i * 0.042;
      const jitter = 0.92 + Math.random() * 0.16;
      const f1 = (this.material === 'steel' ? 2750 : 1420) * jitter;
      this.playModalPing(t, f1, f1 * 2.1, 0.19, 0.075);
    }
  }

  public playCoinPackBuy(): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    [987.77, 1318.51].forEach((freq, i) => {
      const t = now + i * 0.07;
      this.playModalPing(t, freq, freq * 2, 0.18, 0.16);
    });
  }

  public playCardAwarded(count = 1): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const notes =
      count >= 4
        ? [880, 1046.5, 1318.51, 1567.98, 2093.0, 2637.02]
        : count >= 2
          ? [1046.5, 1318.51, 1567.98, 2093.0, 2349.32]
          : [1046.5, 1318.51, 1567.98, 2093.0];
    notes.forEach((freq, i) => {
      const t = now + i * 0.052;
      this.playModalPing(t, freq, freq * 1.5, 0.2, 0.24);
    });
  }
}
