/**
 * Pure-WebAudio sound design: every effect and the adaptive score are synthesised at
 * runtime (no audio files, so the single-file build stays small and offline-safe).
 *
 * Buses: master → compressor → destination; music → lowpass → musicGain → master.
 * During pause the music bus is swept down and the pad dims.
 */

export type MusicMood = 'title' | 'calm' | 'battle' | 'boss';

interface Voice {
  oscillator: OscillatorNode;
  gain: GainNode;
  filter?: BiquadFilterNode;
}

const PENTATONIC = [0, 2, 4, 7, 9];
const SCALE_ROOT = 220; // A3

export class AudioEngine {
  private context?: AudioContext;
  private master?: GainNode;
  private musicBus?: BiquadFilterNode;
  private musicGain?: GainNode;
  private sfxBus?: GainNode;
  private noiseBuffer?: AudioBuffer;
  private muted = false;
  private volume = 0.72;
  private mood: MusicMood = 'title';
  private musicTimer = 0;
  private step = 0;
  private padVoices: Voice[] = [];
  private arpTimer = 0;
  private drumTimer = 0;
  private pickupIndex = 0;
  private lastPickup = 0;
  private lastShot = 0;
  private lastHit = 0;
  private lastExplosion = 0;
  private intensity = 0;
  private paused = false;
  private bossPhase = 0;

  get isMuted(): boolean { return this.muted; }

  unlock(): void {
    if (!this.context) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.context = new Ctor();
      const compressor = this.context.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.22;
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(compressor).connect(this.context.destination);

      this.musicBus = this.context.createBiquadFilter();
      this.musicBus.type = 'lowpass';
      this.musicBus.frequency.value = 9000;
      this.musicBus.Q.value = 0.7;
      this.musicGain = this.context.createGain();
      this.musicGain.gain.value = 0.34;
      this.musicBus.connect(this.musicGain).connect(this.master);

      this.sfxBus = this.context.createGain();
      this.sfxBus.gain.value = 0.85;
      this.sfxBus.connect(this.master);

      this.noiseBuffer = this.buildNoise(2);
      this.startPad();
    }
    if (this.context.state === 'suspended') void this.context.resume();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.context) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.context.currentTime, 0.04);
    return this.muted;
  }

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.master && this.context && !this.muted) this.master.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.05);
  }

  get currentVolume(): number { return this.volume; }

  setPaused(paused: boolean): void {
    if (!this.context || !this.musicBus || this.paused === paused) return;
    this.paused = paused;
    this.musicBus.frequency.setTargetAtTime(paused ? 420 : this.mood === 'boss' ? 12000 : 9500, this.context.currentTime, 0.25);
    if (this.musicGain) this.musicGain.gain.setTargetAtTime(paused ? 0.16 : 0.34, this.context.currentTime, 0.25);
  }

  setMood(mood: MusicMood): void {
    if (this.mood === mood) return;
    this.mood = mood;
    if (!this.context || !this.musicBus) return;
    this.musicBus.frequency.setTargetAtTime(this.paused ? 420 : mood === 'boss' ? 12000 : mood === 'title' ? 2400 : 9000, this.context.currentTime, 0.4);
    if (this.musicGain) this.musicGain.gain.setTargetAtTime(mood === 'title' ? 0.3 : 0.34, this.context.currentTime, 0.4);
  }

  setBossPhase(phase: number): void { this.bossPhase = phase; void this.bossPhase; }

  /** Called once per animation frame with real elapsed seconds. */
  update(dt: number, intensity: number): void {
    this.intensity += (Math.max(0, Math.min(1, intensity)) - this.intensity) * Math.min(1, dt * 2);
    if (!this.context || this.paused) return;
    this.step += dt;
    if (this.mood === 'title') {
      this.padVoices.forEach((voice, index) => {
        if (voice.filter) voice.filter.frequency.value = 460 + Math.sin(this.step * 0.2 + index) * 120;
      });
      return;
    }
    const isBoss = this.mood === 'boss';
    const bpm = isBoss ? 128 : 108;
    const beat = 60 / bpm;
    this.arpTimer -= dt;
    if (this.arpTimer <= 0) {
      this.arpTimer += beat / 2;
      this.playArp();
    }
    if (isBoss || this.mood === 'battle') {
      this.drumTimer -= dt;
      if (this.drumTimer <= 0) {
        this.drumTimer += beat;
        this.playDrum(isBoss);
      }
    }
    // Pad voices track the current chord root.
    const root = isBoss ? 110 : 130.81;
    this.padVoices.forEach((voice, index) => {
      const interval = [0, 7, 12][index] ?? 0;
      voice.oscillator.frequency.setTargetAtTime(root * Math.pow(2, interval / 12), this.context!.currentTime, 1.2);
    });
    this.musicTimer += dt;
  }

  /* ------------------------------------------------------------ */
  /* SFX                                                           */
  /* ------------------------------------------------------------ */

  shot(): void {
    if (!this.ready()) return;
    const now = this.context!.currentTime;
    if (now - this.lastShot < 0.1) return;
    this.lastShot = now;
    this.tone({ from: 640, to: 240, duration: 0.055, type: 'square', volume: 0.028, filter: { type: 'lowpass', frequency: 3400 } });
    this.tone({ from: 190, to: 90, duration: 0.06, type: 'sine', volume: 0.05 });
  }

  hit(): void {
    if (!this.ready()) return;
    const now = this.context!.currentTime;
    if (now - this.lastHit < 0.055) return;
    this.lastHit = now;
    this.noise(0.035, 0.026, 'highpass', 1800);
    this.tone({ from: 980, to: 620, duration: 0.045, type: 'triangle', volume: 0.02 });
  }

  crit(): void {
    if (!this.ready()) return;
    this.tone({ from: 1320, to: 1980, duration: 0.14, type: 'sawtooth', volume: 0.05, filter: { type: 'bandpass', frequency: 2600, Q: 3 } });
    this.tone({ from: 660, to: 990, duration: 0.18, type: 'sine', volume: 0.05 });
  }

  explosion(heavy = false): void {
    if (!this.ready()) return;
    const now = this.context!.currentTime;
    if (now - this.lastExplosion < (heavy ? 0.04 : 0.075)) return;
    this.lastExplosion = now;
    const duration = heavy ? 0.55 : 0.24;
    const gain = heavy ? 0.24 : 0.12;
    this.noise(duration, gain * 0.7, 'lowpass', heavy ? 420 : 900, true);
    this.tone({ from: heavy ? 96 : 128, to: 32, duration: duration * 0.8, type: 'sine', volume: gain });
    if (heavy) this.tone({ from: 54, to: 26, duration: 0.8, type: 'triangle', volume: 0.2 });
  }

  pickup(): void {
    if (!this.ready()) return;
    const now = this.context!.currentTime;
    if (now - this.lastPickup > 1.0) this.pickupIndex = 0;
    this.lastPickup = now;
    const semitone = PENTATONIC[this.pickupIndex % PENTATONIC.length] + (Math.floor(this.pickupIndex / PENTATONIC.length) * 12);
    this.pickupIndex += 1;
    const frequency = SCALE_ROOT * Math.pow(2, semitone / 12);
    this.tone({ from: frequency, to: frequency * 1.02, duration: 0.14, type: 'sine', volume: 0.075, attack: 0.005 });
    this.tone({ from: frequency * 2, to: frequency * 2.02, duration: 0.1, type: 'triangle', volume: 0.025 });
  }

  upgrade(): void {
    if (!this.ready()) return;
    const notes = [0, 4, 7, 12, 16];
    notes.forEach((semitone, index) => {
      const frequency = SCALE_ROOT * Math.pow(2, semitone / 12);
      this.tone({ from: frequency, to: frequency, duration: 0.5, type: 'sine', volume: 0.05, delay: index * 0.055, attack: 0.01 });
      this.tone({ from: frequency * 2, to: frequency * 2, duration: 0.4, type: 'triangle', volume: 0.02, delay: index * 0.055 });
    });
    this.noise(0.5, 0.03, 'highpass', 3200, false, 0.3);
  }

  missile(): void {
    if (!this.ready()) return;
    this.noise(0.3, 0.06, 'bandpass', 900, false, 0.2, 3);
    this.tone({ from: 420, to: 140, duration: 0.28, type: 'sawtooth', volume: 0.045, filter: { type: 'lowpass', frequency: 1400 } });
  }

  pulse(): void {
    if (!this.ready()) return;
    this.tone({ from: 180, to: 880, duration: 0.32, type: 'sine', volume: 0.08 });
    this.noise(0.35, 0.06, 'bandpass', 1500, false, 0.1, 2);
  }

  hurt(): void {
    if (!this.ready()) return;
    this.noise(0.2, 0.12, 'lowpass', 700, false);
    this.tone({ from: 150, to: 52, duration: 0.28, type: 'sawtooth', volume: 0.16, filter: { type: 'lowpass', frequency: 900 } });
    this.tone({ from: 70, to: 40, duration: 0.4, type: 'sine', volume: 0.12 });
  }

  intercept(): void {
    if (!this.ready()) return;
    this.tone({ from: 1200, to: 300, duration: 0.09, type: 'square', volume: 0.06 });
    this.noise(0.09, 0.05, 'highpass', 2400);
  }

  graze(): void {
    if (!this.ready()) return;
    this.tone({ from: 1800, to: 2600, duration: 0.07, type: 'sine', volume: 0.035 });
  }

  klaxon(): void {
    if (!this.ready()) return;
    for (let i = 0; i < 3; i += 1) {
      this.tone({ from: 320, to: 220, duration: 0.26, type: 'sawtooth', volume: 0.075, delay: i * 0.3, filter: { type: 'bandpass', frequency: 700, Q: 2 } });
      this.tone({ from: 160, to: 110, duration: 0.26, type: 'square', volume: 0.04, delay: i * 0.3 });
    }
  }

  bossWarn(): void {
    if (!this.ready()) return;
    this.tone({ from: 70, to: 180, duration: 1.4, type: 'sawtooth', volume: 0.1, filter: { type: 'lowpass', frequency: 500 } });
    this.tone({ from: 55, to: 40, duration: 1.6, type: 'sine', volume: 0.16 });
    this.noise(1.2, 0.05, 'lowpass', 300, false);
  }

  victory(): void {
    if (!this.ready()) return;
    [0, 4, 7, 12, 16, 19, 24].forEach((semitone, index) => {
      const frequency = SCALE_ROOT * Math.pow(2, semitone / 12);
      this.tone({ from: frequency, to: frequency, duration: 1.1, type: 'sine', volume: 0.06, delay: index * 0.13, attack: 0.02 });
      this.tone({ from: frequency * 1.5, to: frequency * 1.5, duration: 0.9, type: 'triangle', volume: 0.025, delay: index * 0.13 });
    });
  }

  defeat(): void {
    if (!this.ready()) return;
    [12, 8, 3, 0, -5].forEach((semitone, index) => {
      const frequency = SCALE_ROOT * Math.pow(2, semitone / 12) * 0.5;
      this.tone({ from: frequency, to: frequency * 0.98, duration: 1.1, type: 'sawtooth', volume: 0.05, delay: index * 0.22, filter: { type: 'lowpass', frequency: 600 } });
    });
  }

  uiClick(): void {
    if (!this.ready()) return;
    this.tone({ from: 1200, to: 900, duration: 0.04, type: 'square', volume: 0.03 });
  }

  /* ------------------------------------------------------------ */
  /* Music                                                         */
  /* ------------------------------------------------------------ */

  private startPad(): void {
    if (!this.context || !this.musicBus) return;
    const intervals = [0, 7, 12];
    for (let i = 0; i < intervals.length; i += 1) {
      const oscillator = this.context.createOscillator();
      oscillator.type = i === 0 ? 'sine' : 'triangle';
      oscillator.frequency.value = 130.81 * Math.pow(2, intervals[i] / 12);
      const filter = this.context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 520;
      filter.Q.value = 1.2;
      const gain = this.context.createGain();
      gain.gain.value = 0.045 / (i + 1);
      oscillator.connect(filter).connect(gain).connect(this.musicBus);
      oscillator.start();
      this.padVoices.push({ oscillator, gain, filter });
    }
  }

  private playArp(): void {
    if (!this.context || !this.musicBus) return;
    const isBoss = this.mood === 'boss';
    const scale = isBoss ? [0, 2, 3, 5, 7, 8, 10, 12] : [0, 2, 4, 7, 9, 12, 14, 16];
    const index = this.step * (isBoss ? 6 : 4) + this.intensity * 3;
    const semitone = scale[Math.floor(index) % scale.length];
    const octave = Math.floor(Math.floor(index) / scale.length) % 2 === 0 ? 0 : 12;
    const frequency = (isBoss ? 110 : 130.81) * Math.pow(2, (semitone + octave) / 12) * 2;
    const gain = this.context.createGain();
    const oscillator = this.context.createOscillator();
    oscillator.type = isBoss ? 'sawtooth' : 'triangle';
    oscillator.frequency.value = frequency;
    const filter = this.context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = isBoss ? 2200 : 1600;
    const volume = 0.018 + this.intensity * 0.022;
    const now = this.context.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    oscillator.connect(filter).connect(gain).connect(this.musicBus);
    oscillator.start(now);
    oscillator.stop(now + 0.3);
  }

  private playDrum(isBoss: boolean): void {
    if (!this.context || !this.sfxBus) return;
    const now = this.context.currentTime;
    // Kick on the beat, hat on the off-beat.
    const kick = this.context.createOscillator();
    const kickGain = this.context.createGain();
    kick.type = 'sine';
    kick.frequency.setValueAtTime(isBoss ? 138 : 104, now);
    kick.frequency.exponentialRampToValueAtTime(38, now + 0.18);
    kickGain.gain.setValueAtTime(isBoss ? 0.22 : 0.14, now);
    kickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    kick.connect(kickGain).connect(this.musicBus ?? this.sfxBus);
    kick.start(now); kick.stop(now + 0.26);
    if (isBoss) {
      this.noise(0.12, 0.05, 'highpass', 5200, false, 0.02);
    }
  }

  /* ------------------------------------------------------------ */
  /* Primitives                                                    */
  /* ------------------------------------------------------------ */

  private ready(): boolean {
    return Boolean(this.context && this.master && this.sfxBus) && !this.muted;
  }

  private buildNoise(seconds: number): AudioBuffer {
    const rate = this.context!.sampleRate;
    const buffer = this.context!.createBuffer(1, Math.floor(rate * seconds), rate);
    const data = buffer.getChannelData(0);
    let seed = 0x9e3779b9;
    for (let i = 0; i < data.length; i += 1) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      data[i] = ((seed >>> 0) / 4294967296) * 2 - 1;
    }
    return buffer;
  }

  private noise(duration: number, volume: number, filterType: BiquadFilterType, frequency: number, decay = true, attack = 0.005, q = 0.8): void {
    if (!this.context || !this.sfxBus || !this.noiseBuffer) return;
    const now = this.context.currentTime;
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.playbackRate.value = 0.85 + Math.random() * 0.3;
    const filter = this.context.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + attack);
    if (decay) gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter).connect(gain).connect(this.sfxBus);
    source.start(now, Math.random() * 0.4);
    source.stop(now + duration + 0.05);
  }

  private tone(options: {
    from: number; to: number; duration: number; type: OscillatorType; volume: number;
    filter?: { type: BiquadFilterType; frequency: number; Q?: number };
    delay?: number; attack?: number;
  }): void {
    if (!this.context || !this.sfxBus) return;
    const now = this.context.currentTime + (options.delay ?? 0);
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = options.type;
    oscillator.frequency.setValueAtTime(Math.max(1, options.from), now);
    if (options.to !== options.from) oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, options.to), now + options.duration);
    const attack = options.attack ?? 0.004;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(options.volume, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + options.duration);
    let node: AudioNode = oscillator;
    if (options.filter) {
      const filter = this.context.createBiquadFilter();
      filter.type = options.filter.type;
      filter.frequency.value = options.filter.frequency;
      if (options.filter.Q !== undefined) filter.Q.value = options.filter.Q;
      node = node.connect(filter);
    }
    node.connect(gain).connect(this.sfxBus);
    oscillator.start(now);
    oscillator.stop(now + options.duration + 0.03);
  }
}
