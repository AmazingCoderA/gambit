import type { SoundPackId } from '../types';

export type SoundKind = 'move' | 'capture' | 'check' | 'castle' | 'promote' | 'start' | 'win' | 'lose' | 'draw' | 'notify';

type ToneOp = [freq: number, start: number, duration: number, gain: number, type: OscillatorType, endFreq?: number];
type NoiseOp = [start: number, duration: number, gain: number, frequency: number];

interface SoundRecipe {
  tones: ToneOp[];
  noises?: NoiseOp[];
}

/** Each pack describes how a logical game event sounds; all sounds are synthesised with WebAudio. */
const RECIPES: Record<SoundPackId, Record<SoundKind, SoundRecipe>> = {
  classic: {
    move: { tones: [[440, 0, 0.055, 0.055, 'triangle', 250]], noises: [[0, 0.035, 0.035, 1400]] },
    capture: { tones: [[260, 0, 0.08, 0.075, 'triangle', 150]], noises: [[0, 0.07, 0.07, 900]] },
    castle: { tones: [[360, 0, 0.05, 0.055, 'triangle', 280], [460, 0.075, 0.055, 0.055, 'triangle', 330]] },
    check: { tones: [[740, 0, 0.09, 0.055, 'triangle'], [980, 0.09, 0.12, 0.05, 'triangle']] },
    promote: { tones: [[523, 0, 0.1, 0.05, 'triangle'], [659, 0.08, 0.1, 0.05, 'triangle'], [880, 0.16, 0.16, 0.055, 'triangle']] },
    start: { tones: [[392, 0, 0.1, 0.045, 'triangle'], [523, 0.09, 0.16, 0.05, 'triangle']] },
    win: { tones: [[523, 0, 0.28, 0.055, 'triangle'], [659, 0.11, 0.28, 0.055, 'triangle'], [784, 0.22, 0.28, 0.055, 'triangle'], [1047, 0.33, 0.28, 0.055, 'triangle']] },
    lose: { tones: [[392, 0, 0.3, 0.045, 'sine'], [330, 0.15, 0.3, 0.045, 'sine'], [262, 0.3, 0.3, 0.045, 'sine']] },
    draw: { tones: [[440, 0, 0.22, 0.045, 'sine'], [440, 0.16, 0.22, 0.045, 'sine']] },
    notify: { tones: [[660, 0, 0.08, 0.04, 'sine'], [880, 0.09, 0.12, 0.04, 'sine']] },
  },
  wood: {
    move: { tones: [[190, 0, 0.07, 0.08, 'triangle', 110]], noises: [[0, 0.05, 0.07, 520]] },
    capture: { tones: [[130, 0, 0.11, 0.1, 'triangle', 70]], noises: [[0, 0.1, 0.11, 360]] },
    castle: { tones: [[170, 0, 0.06, 0.075, 'triangle', 110], [150, 0.09, 0.07, 0.075, 'triangle', 95]], noises: [[0, 0.05, 0.055, 520], [0.09, 0.05, 0.055, 460]] },
    check: { tones: [[300, 0, 0.1, 0.075, 'triangle', 220], [420, 0.1, 0.13, 0.065, 'triangle']], noises: [[0, 0.05, 0.06, 700]] },
    promote: { tones: [[196, 0, 0.09, 0.07, 'triangle', 130], [262, 0.09, 0.1, 0.07, 'triangle'], [392, 0.19, 0.18, 0.07, 'triangle']] },
    start: { tones: [[160, 0, 0.09, 0.07, 'triangle', 110], [220, 0.12, 0.14, 0.065, 'triangle']], noises: [[0, 0.05, 0.06, 480]] },
    win: { tones: [[262, 0, 0.2, 0.07, 'triangle'], [330, 0.14, 0.2, 0.07, 'triangle'], [392, 0.28, 0.2, 0.07, 'triangle'], [523, 0.42, 0.32, 0.075, 'triangle']] },
    lose: { tones: [[196, 0, 0.32, 0.065, 'triangle', 150], [147, 0.22, 0.4, 0.06, 'triangle', 110]], noises: [[0, 0.12, 0.05, 320]] },
    draw: { tones: [[220, 0, 0.2, 0.06, 'triangle'], [196, 0.2, 0.28, 0.055, 'triangle']] },
    notify: { tones: [[330, 0, 0.08, 0.06, 'triangle'], [440, 0.1, 0.12, 0.055, 'triangle']], noises: [[0, 0.04, 0.04, 800]] },
  },
  synth: {
    move: { tones: [[330, 0, 0.09, 0.035, 'square', 220]] },
    capture: { tones: [[220, 0, 0.1, 0.045, 'sawtooth', 110], [330, 0.06, 0.08, 0.03, 'square', 180]] },
    castle: { tones: [[294, 0, 0.08, 0.035, 'square'], [370, 0.09, 0.09, 0.035, 'square'], [440, 0.18, 0.1, 0.03, 'square']] },
    check: { tones: [[587, 0, 0.09, 0.04, 'square'], [740, 0.1, 0.1, 0.04, 'square'], [880, 0.2, 0.14, 0.035, 'square']] },
    promote: { tones: [[392, 0, 0.09, 0.035, 'square'], [523, 0.09, 0.09, 0.035, 'square'], [659, 0.18, 0.09, 0.035, 'square'], [784, 0.27, 0.2, 0.04, 'square']] },
    start: { tones: [[220, 0, 0.12, 0.035, 'sawtooth'], [330, 0.1, 0.12, 0.035, 'square'], [440, 0.2, 0.16, 0.035, 'square']] },
    win: { tones: [[392, 0, 0.16, 0.035, 'square'], [523, 0.12, 0.16, 0.035, 'square'], [659, 0.24, 0.16, 0.035, 'square'], [784, 0.36, 0.16, 0.035, 'square'], [1047, 0.48, 0.34, 0.04, 'square']] },
    lose: { tones: [[330, 0, 0.22, 0.035, 'sawtooth', 220], [220, 0.2, 0.28, 0.035, 'sawtooth', 110], [110, 0.44, 0.36, 0.035, 'sawtooth', 70]] },
    draw: { tones: [[392, 0, 0.16, 0.035, 'square'], [392, 0.2, 0.16, 0.035, 'square'], [392, 0.4, 0.24, 0.03, 'square']] },
    notify: { tones: [[880, 0, 0.06, 0.03, 'square'], [1175, 0.07, 0.09, 0.03, 'square']] },
  },
  cosmic: {
    move: { tones: [[660, 0, 0.22, 0.045, 'sine', 520], [990, 0.02, 0.16, 0.02, 'sine']] },
    capture: { tones: [[440, 0, 0.26, 0.055, 'sine', 240], [220, 0.04, 0.28, 0.035, 'sine']] },
    castle: { tones: [[523, 0, 0.2, 0.04, 'sine'], [784, 0.1, 0.2, 0.04, 'sine'], [1047, 0.2, 0.24, 0.035, 'sine']] },
    check: { tones: [[880, 0, 0.2, 0.04, 'sine'], [1320, 0.1, 0.24, 0.035, 'sine'], [1760, 0.22, 0.3, 0.025, 'sine']] },
    promote: { tones: [[523, 0, 0.22, 0.04, 'sine'], [659, 0.1, 0.22, 0.04, 'sine'], [784, 0.2, 0.22, 0.04, 'sine'], [1175, 0.32, 0.36, 0.04, 'sine']] },
    start: { tones: [[330, 0, 0.3, 0.04, 'sine'], [495, 0.14, 0.3, 0.04, 'sine'], [660, 0.28, 0.36, 0.04, 'sine']] },
    win: { tones: [[523, 0, 0.4, 0.045, 'sine'], [784, 0.14, 0.4, 0.045, 'sine'], [1047, 0.28, 0.44, 0.045, 'sine'], [1568, 0.44, 0.5, 0.035, 'sine']] },
    lose: { tones: [[392, 0, 0.44, 0.045, 'sine', 330], [294, 0.28, 0.5, 0.04, 'sine', 220], [196, 0.54, 0.5, 0.035, 'sine', 130]] },
    draw: { tones: [[440, 0, 0.36, 0.04, 'sine'], [554, 0.2, 0.36, 0.035, 'sine'], [440, 0.44, 0.4, 0.03, 'sine']] },
    notify: { tones: [[988, 0, 0.2, 0.035, 'sine'], [1319, 0.1, 0.26, 0.03, 'sine']] },
  },
  arcade: {
    move: { tones: [[520, 0, 0.05, 0.035, 'square', 390]], noises: [[0, 0.02, 0.02, 2400]] },
    capture: { tones: [[196, 0, 0.06, 0.045, 'square'], [262, 0.05, 0.06, 0.04, 'square', 98]], noises: [[0, 0.06, 0.05, 1800]] },
    castle: { tones: [[392, 0, 0.05, 0.035, 'square'], [523, 0.06, 0.05, 0.035, 'square'], [659, 0.12, 0.06, 0.035, 'square']] },
    check: { tones: [[659, 0, 0.06, 0.04, 'square'], [880, 0.07, 0.06, 0.04, 'square'], [1319, 0.14, 0.12, 0.04, 'square']] },
    promote: { tones: [[330, 0, 0.05, 0.035, 'square'], [440, 0.05, 0.05, 0.035, 'square'], [587, 0.1, 0.05, 0.035, 'square'], [880, 0.15, 0.06, 0.035, 'square'], [1175, 0.21, 0.16, 0.04, 'square']] },
    start: { tones: [[262, 0, 0.07, 0.035, 'square'], [330, 0.08, 0.07, 0.035, 'square'], [392, 0.16, 0.07, 0.035, 'square'], [523, 0.24, 0.2, 0.04, 'square']] },
    win: { tones: [[523, 0, 0.09, 0.035, 'square'], [659, 0.09, 0.09, 0.035, 'square'], [784, 0.18, 0.09, 0.035, 'square'], [1047, 0.27, 0.09, 0.035, 'square'], [1319, 0.36, 0.09, 0.035, 'square'], [1568, 0.45, 0.4, 0.035, 'square']] },
    lose: { tones: [[523, 0, 0.1, 0.035, 'square'], [392, 0.12, 0.1, 0.035, 'square'], [330, 0.24, 0.1, 0.035, 'square'], [262, 0.36, 0.1, 0.035, 'square'], [131, 0.48, 0.4, 0.035, 'square']] },
    draw: { tones: [[440, 0, 0.09, 0.035, 'square'], [440, 0.14, 0.09, 0.035, 'square'], [554, 0.28, 0.09, 0.035, 'square'], [554, 0.42, 0.16, 0.035, 'square']] },
    notify: { tones: [[988, 0, 0.05, 0.03, 'square'], [988, 0.07, 0.05, 0.03, 'square'], [1319, 0.14, 0.1, 0.03, 'square']] },
  },
};

class SoundEngine {
  private ctx: AudioContext | null = null;
  private pack: SoundPackId = 'classic';
  enabled = true;

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
  }

  setPack(pack: SoundPackId) {
    this.pack = pack in RECIPES ? pack : 'classic';
  }

  getPack(): SoundPackId {
    return this.pack;
  }

  private context(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      if (!this.ctx) this.ctx = new Ctor();
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private tone(freq: number, start: number, duration: number, gainValue: number, type: OscillatorType = 'sine', endFreq?: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + duration);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(gainValue, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  }

  private noise(start: number, duration: number, gainValue: number, frequency: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime + start;
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2.2);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 0.9;
    const gain = ctx.createGain();
    gain.gain.value = gainValue;
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(t0);
  }

  play(kind: SoundKind) {
    if (!this.enabled) return;
    const ctx = this.context();
    if (!ctx) return;
    const recipe = (RECIPES[this.pack] ?? RECIPES.classic)[kind];
    if (!recipe) return;
    for (const [start, duration, gainValue, frequency] of recipe.noises ?? []) this.noise(start, duration, gainValue, frequency);
    for (const [freq, start, duration, gainValue, type, endFreq] of recipe.tones) this.tone(freq, start, duration, gainValue, type, endFreq);
  }
}

export const sound = new SoundEngine();
