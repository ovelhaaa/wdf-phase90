/**
 * M2.9 Musical Evaluation Suite — Curated Presets & Deterministic Offline Signals
 *
 * Strictly distinguishes canonical scientific calibration presets from creative
 * musical presets. Never claims certified commercial pedal recreation.
 */

import { DEFAULT_2N5952_PARAMS, WDFPhase90Config } from './wdfPhase90';

export interface MusicalPreset {
  id: string;
  name: string;
  classification: 'canonical_reference' | 'creative_musical';
  description: string;
  disclaimer: string;
  config: WDFPhase90Config;
}

export const M2_MUSICAL_PRESETS: readonly MusicalPreset[] = [
  {
    id: 'reference_calibration',
    name: 'Reference Calibration',
    classification: 'canonical_reference',
    description: 'Canonical DAFx-24 Section 5 setup: 2.0 Hz pure triangle LFO, 3.25 V bias, 4 matched stages, symmetric Shichman-Hodges JFET, no feedback or warmth.',
    disclaimer: 'Exact DAFx-24 mathematical model with Stage 3 analytical unity passband compensation (365/56).',
    config: {
      profile: 'paper_reference',
      jfetModel: 'paper_reference',
      speedHz: 2.0,
      lfoOffset: 3.25,
      lfoAmplitude: 0.15,
      lfoDutyCycle: 0.65,
      lfoShape: 'pure_triangle',
      feedbackEnabled: false,
      activeStages: 4,
      jfetMatchingSpread: 0.0,
      analogWarmth: false,
      jfetParams: { ...DEFAULT_2N5952_PARAMS },
      outputGainMode: 'stage3_analytical',
    },
  },
  {
    id: 'script_slow',
    name: 'Script Slow',
    classification: 'creative_musical',
    description: 'Slow 0.365 Hz sweep (matching DAFx-24 Companion Example #1 rate) with smooth musical JFET and gentle analog LFO curvature.',
    disclaimer: 'Creative musical preset inspired by slow script-era voicing; not a certified hardware clone.',
    config: {
      profile: 'vintage_musical',
      jfetModel: 'smooth_musical',
      speedHz: 0.365,
      lfoOffset: 3.25,
      lfoAmplitude: 0.15,
      lfoDutyCycle: 0.65,
      lfoShape: 'curved_analog',
      feedbackEnabled: false,
      activeStages: 4,
      jfetMatchingSpread: 0.02,
      analogWarmth: true,
    },
  },
  {
    id: 'script_classic',
    name: 'Script Classic',
    classification: 'creative_musical',
    description: 'Balanced 1.5 Hz 4-stage sweep with subtle 3% JFET quad matching spread and curved analog LFO.',
    disclaimer: 'Creative musical preset; uses DAFx-14 tolerance spread and smooth_musical JFET.',
    config: {
      profile: 'vintage_musical',
      jfetModel: 'smooth_musical',
      speedHz: 1.5,
      lfoOffset: 3.25,
      lfoAmplitude: 0.15,
      lfoDutyCycle: 0.65,
      lfoShape: 'curved_analog',
      feedbackEnabled: false,
      activeStages: 4,
      jfetMatchingSpread: 0.03,
      analogWarmth: true,
    },
  },
  {
    id: 'script_fast',
    name: 'Script Fast',
    classification: 'creative_musical',
    description: 'Fast 7.675 Hz rotary-like shimmer (matching DAFx-24 Companion Example #3 rate) with physical JFET response.',
    disclaimer: 'Creative musical preset using canonical DAFx-24 JFET at fast modulation rate.',
    config: {
      profile: 'paper_reference',
      jfetModel: 'paper_reference',
      speedHz: 7.675,
      lfoOffset: 3.25,
      lfoAmplitude: 0.15,
      lfoDutyCycle: 0.65,
      lfoShape: 'pure_triangle',
      feedbackEnabled: false,
      activeStages: 4,
      jfetMatchingSpread: 0.0,
      analogWarmth: false,
    },
  },
  {
    id: 'deep_sweep',
    name: 'Deep Sweep',
    classification: 'creative_musical',
    description: 'Extended LFO excursion (0.20 V amplitude) sweeping deeply down toward JFET pinch-off and up into upper mids.',
    disclaimer: 'Creative extended-range modulation preset (diverges from canonical 0.15 V LFO amplitude).',
    config: {
      profile: 'vintage_musical',
      jfetModel: 'paper_reference',
      speedHz: 0.65,
      lfoOffset: 3.28,
      lfoAmplitude: 0.20,
      lfoDutyCycle: 0.65,
      lfoShape: 'curved_analog',
      feedbackEnabled: false,
      activeStages: 4,
      jfetMatchingSpread: 0.02,
      analogWarmth: false,
    },
  },
  {
    id: 'funk_phase',
    name: 'Funk Phase',
    classification: 'creative_musical',
    description: 'Snappy 1.925 Hz mid-focused phase motion (DAFx-24 Example #2 rate) with physical JFET pick-attack harmonics.',
    disclaimer: 'Creative musical preset highlighting DAFx-24 signal-dependent JFET response on percussive riffs.',
    config: {
      profile: 'paper_reference',
      jfetModel: 'paper_reference',
      speedHz: 1.925,
      lfoOffset: 3.27,
      lfoAmplitude: 0.15,
      lfoDutyCycle: 0.65,
      lfoShape: 'pure_triangle',
      feedbackEnabled: false,
      activeStages: 4,
      jfetMatchingSpread: 0.0,
      analogWarmth: false,
    },
  },
  {
    id: 'vintage_mismatch',
    name: 'Vintage Mismatch',
    classification: 'creative_musical',
    description: 'Pronounced 8% JFET quad matching tolerance spread (DAFx-14) creating asymmetrical, organic staggered notches.',
    disclaimer: 'Creative aging/tolerance preset; not modeled from a specific physical unit.',
    config: {
      profile: 'vintage_musical',
      jfetModel: 'paper_reference',
      speedHz: 1.2,
      lfoOffset: 3.25,
      lfoAmplitude: 0.15,
      lfoDutyCycle: 0.65,
      lfoShape: 'curved_analog',
      feedbackEnabled: false,
      activeStages: 4,
      jfetMatchingSpread: 0.08,
      analogWarmth: true,
    },
  },
  {
    id: 'block_resonance',
    name: 'Block Resonance',
    classification: 'creative_musical',
    description: '4-stage sweep with AC-coupled musical feedback approximation (22%) inspired by Block-Logo / R28 resonance.',
    disclaimer: 'Musical feedback approximation (not a full physical R28 WDF circuit model).',
    config: {
      profile: 'vintage_musical',
      jfetModel: 'smooth_musical',
      speedHz: 1.4,
      lfoOffset: 3.25,
      lfoAmplitude: 0.15,
      lfoDutyCycle: 0.65,
      lfoShape: 'curved_analog',
      feedbackEnabled: true,
      feedbackAmount: 0.22,
      activeStages: 4,
      jfetMatchingSpread: 0.03,
      analogWarmth: true,
    },
  },
  {
    id: 'subtle_synth',
    name: 'Subtle Synth',
    classification: 'creative_musical',
    description: '2-stage single-notch phase sweep (Phase 45-style architecture) for lush, wide polyphonic keys and pads.',
    disclaimer: 'Creative 2-stage subset of the 4-stage WDF cascade.',
    config: {
      profile: 'vintage_musical',
      jfetModel: 'smooth_musical',
      speedHz: 0.55,
      lfoOffset: 3.28,
      lfoAmplitude: 0.14,
      lfoDutyCycle: 0.65,
      lfoShape: 'curved_analog',
      feedbackEnabled: false,
      activeStages: 2,
      jfetMatchingSpread: 0.02,
      analogWarmth: false,
    },
  },
  {
    id: 'experimental_bias',
    name: 'Experimental Bias',
    classification: 'creative_musical',
    description: 'Cold bias trimpot (3.15 V) pushing JFETs close to pinch-off for stronger asymmetric harmonic saturation.',
    disclaimer: 'Experimental trimpot miscalibration study preset.',
    config: {
      profile: 'paper_reference',
      jfetModel: 'paper_reference',
      speedHz: 0.9,
      lfoOffset: 3.15,
      lfoAmplitude: 0.14,
      lfoDutyCycle: 0.65,
      lfoShape: 'pure_triangle',
      feedbackEnabled: false,
      activeStages: 4,
      jfetMatchingSpread: 0.0,
      analogWarmth: false,
    },
  },
];

export type EvaluationSignalId =
  | 'clean_guitar_di'
  | 'sustained_chords'
  | 'funk_riff'
  | 'sustained_note'
  | 'drive_guitar'
  | 'electric_bass'
  | 'electric_piano'
  | 'warm_pad'
  | 'saw_synth'
  | 'pink_noise'
  | 'multitone'
  | 'sine_1khz';

export interface EvaluationSignalDescriptor {
  id: EvaluationSignalId;
  label: string;
  category: 'guitar' | 'keys_bass' | 'diagnostic';
  defaultAmplitudeVolts: number;
  description: string;
}

export const EVALUATION_SIGNALS: readonly EvaluationSignalDescriptor[] = [
  { id: 'clean_guitar_di', label: 'Clean Guitar DI (Plucked)', category: 'guitar', defaultAmplitudeVolts: 0.35, description: 'Deterministic Karplus-Strong clean guitar arpeggio' },
  { id: 'sustained_chords', label: 'Sustained Guitar Chords', category: 'guitar', defaultAmplitudeVolts: 0.35, description: 'Strummed Em9 -> A13 harmonic chord progression' },
  { id: 'funk_riff', label: 'Funk Riff (Percussive)', category: 'guitar', defaultAmplitudeVolts: 0.45, description: '16th-note muted staccato funk guitar groove' },
  { id: 'sustained_note', label: 'Sustained Single Note (A3)', category: 'guitar', defaultAmplitudeVolts: 0.50, description: 'Rich plucked fundamental + decaying upper harmonics' },
  { id: 'drive_guitar', label: 'Overdriven Guitar', category: 'guitar', defaultAmplitudeVolts: 0.55, description: 'Soft-clipped harmonic-dense guitar riff (tests post-drive phasing)' },
  { id: 'electric_bass', label: 'Electric Bass (E1/A1)', category: 'keys_bass', defaultAmplitudeVolts: 0.45, description: 'Deep fundamental bass line (tests C1/C3 low-end response)' },
  { id: 'electric_piano', label: 'Electric Piano (Tine)', category: 'keys_bass', defaultAmplitudeVolts: 0.35, description: 'Warm FM tine chord voices' },
  { id: 'warm_pad', label: 'Polyphonic Synth Pad', category: 'keys_bass', defaultAmplitudeVolts: 0.30, description: 'Detuned saw/triangle lush chord bed' },
  { id: 'saw_synth', label: 'Analog Saw Lead', category: 'keys_bass', defaultAmplitudeVolts: 0.40, description: 'Bright harmonic-rich sawtooth phrase' },
  { id: 'pink_noise', label: 'Pink Noise (-3 dB/oct)', category: 'diagnostic', defaultAmplitudeVolts: 0.25, description: 'Broadband excitation for instantaneous notch visualization' },
  { id: 'multitone', label: '12-Tone Log Multitone', category: 'diagnostic', defaultAmplitudeVolts: 0.35, description: '12 log-spaced sines (120 Hz–8 kHz) for IMD & notch tracking' },
  { id: 'sine_1khz', label: '1 kHz 1 V Sine (DAFx-24)', category: 'diagnostic', defaultAmplitudeVolts: 1.0, description: 'Exact DAFx-24 Section 5 reference sine wave' },
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addPluckedString(
  out: Float64Array,
  sampleRate: number,
  startSec: number,
  durSec: number,
  freqHz: number,
  amp: number,
  brightness: number,
  rng: () => number
): void {
  const startIdx = Math.floor(startSec * sampleRate);
  const len = Math.min(out.length - startIdx, Math.floor(durSec * sampleRate));
  if (len <= 0 || startIdx < 0) return;

  const delayLen = Math.max(8, Math.round(sampleRate / freqHz));
  const ring = new Float64Array(delayLen);
  let lp = 0;
  for (let i = 0; i < delayLen; i++) {
    const raw = (rng() * 2 - 1) * amp;
    lp += brightness * (raw - lp);
    ring[i] = lp;
  }

  let ptr = 0;
  const decay = 0.9965;
  for (let i = 0; i < len; i++) {
    const curr = ring[ptr];
    const next = ring[(ptr + 1) % delayLen];
    const filt = decay * (0.5 * curr + 0.5 * next);
    ring[ptr] = filt;
    ptr = (ptr + 1) % delayLen;
    const env = i < 64 ? i / 64 : i > len - 256 ? (len - i) / 256 : 1.0;
    out[startIdx + i] += curr * env;
  }
}

/**
 * Generates deterministic float64 musical & diagnostic test signals for offline M2 evaluation.
 */
export function generateEvaluationSignal(
  id: EvaluationSignalId,
  sampleRate: number = 48000,
  durationSec: number = 3.0
): Float64Array {
  const n = Math.max(256, Math.round(sampleRate * durationSec));
  const out = new Float64Array(n);
  const rng = mulberry32(0x50483930 ^ id.length);

  if (id === 'sine_1khz') {
    for (let i = 0; i < n; i++) out[i] = Math.sin((2 * Math.PI * 1000 * i) / sampleRate);
    return out;
  }

  if (id === 'pink_noise') {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) {
      const w = rng() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.065;
      b6 = w * 0.115926;
    }
    return out;
  }

  if (id === 'multitone') {
    const freqs: number[] = [];
    for (let k = 0; k < 12; k++) freqs.push(120 * Math.pow(8000 / 120, k / 11));
    const amp = 0.35 / Math.sqrt(freqs.length);
    for (let i = 0; i < n; i++) {
      const t = i / sampleRate;
      let s = 0;
      for (let k = 0; k < freqs.length; k++) {
        s += Math.sin(2 * Math.PI * freqs[k] * t + k * 0.73);
      }
      out[i] = s * amp;
    }
    return out;
  }

  if (id === 'clean_guitar_di') {
    const notes = [164.81, 246.94, 293.66, 329.63, 392.0, 329.63, 293.66, 246.94, 196.0, 246.94, 329.63, 392.0];
    const step = durationSec / notes.length;
    notes.forEach((f, idx) => {
      addPluckedString(out, sampleRate, idx * step, Math.min(1.1, durationSec - idx * step), f, 0.32, 0.45, rng);
    });
    return out;
  }

  if (id === 'sustained_chords') {
    const chords = [
      [82.41, 123.47, 164.81, 196.0, 246.94, 293.66],
      [110.0, 164.81, 220.0, 277.18, 329.63, 392.0],
    ];
    chords.forEach((chord, cIdx) => {
      const startBase = cIdx * (durationSec * 0.5);
      chord.forEach((f, sIdx) => {
        addPluckedString(out, sampleRate, startBase + sIdx * 0.025, durationSec * 0.48, f, 0.14, 0.38, rng);
      });
    });
    return out;
  }

  if (id === 'funk_riff') {
    const hits = [
      { t: 0.0, f: 164.81, d: 0.16 },
      { t: 0.18, f: 329.63, d: 0.10 },
      { t: 0.32, f: 392.0, d: 0.14 },
      { t: 0.50, f: 440.0, d: 0.18 },
      { t: 0.75, f: 329.63, d: 0.12 },
      { t: 0.92, f: 293.66, d: 0.14 },
      { t: 1.12, f: 246.94, d: 0.18 },
      { t: 1.38, f: 164.81, d: 0.16 },
      { t: 1.62, f: 329.63, d: 0.11 },
      { t: 1.80, f: 392.0, d: 0.16 },
      { t: 2.04, f: 493.88, d: 0.22 },
      { t: 2.34, f: 392.0, d: 0.16 },
      { t: 2.58, f: 329.63, d: 0.28 },
    ];
    for (const h of hits) {
      if (h.t < durationSec) {
        addPluckedString(out, sampleRate, h.t, h.d, h.f, 0.42, 0.72, rng);
      }
    }
    return out;
  }

  if (id === 'sustained_note') {
    addPluckedString(out, sampleRate, 0.02, durationSec - 0.04, 220.0, 0.52, 0.5, rng);
    return out;
  }

  if (id === 'drive_guitar') {
    const base = generateEvaluationSignal('clean_guitar_di', sampleRate, durationSec);
    for (let i = 0; i < n; i++) {
      out[i] = 0.5 * Math.tanh(base[i] * 7.5);
    }
    return out;
  }

  if (id === 'electric_bass') {
    const bassNotes = [
      { t: 0.0, f: 82.41, d: 0.55 },
      { t: 0.6, f: 98.0, d: 0.45 },
      { t: 1.1, f: 110.0, d: 0.65 },
      { t: 1.8, f: 98.0, d: 0.45 },
      { t: 2.3, f: 82.41, d: 0.65 },
    ];
    for (const bn of bassNotes) {
      if (bn.t < durationSec) {
        addPluckedString(out, sampleRate, bn.t, bn.d, bn.f, 0.46, 0.22, rng);
      }
    }
    return out;
  }

  if (id === 'electric_piano') {
    const chord = [130.81, 196.0, 246.94, 329.63, 392.0];
    for (let i = 0; i < n; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t / 0.012) * Math.exp(-t * 0.75);
      const tineEnv = Math.exp(-t * 9.0);
      let s = 0;
      for (const f of chord) {
        s += Math.sin(2 * Math.PI * f * t + 0.6 * tineEnv * Math.sin(2 * Math.PI * f * 7 * t));
        s += 0.25 * Math.sin(2 * Math.PI * f * 2 * t);
      }
      out[i] = (s / chord.length) * env * 0.42;
    }
    return out;
  }

  if (id === 'warm_pad') {
    const freqs = [130.81, 196.0, 246.94, 329.63];
    let lp = 0;
    const alpha = 1 - Math.exp((-2 * Math.PI * 1400) / sampleRate);
    for (let i = 0; i < n; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t / 0.25) * Math.min(1, (durationSec - t) / 0.25);
      let s = 0;
      for (const f of freqs) {
        const p1 = (f * t) % 1;
        const p2 = (f * 1.004 * t) % 1;
        s += (2 * p1 - 1) + (2 * p2 - 1);
      }
      lp += alpha * (s - lp);
      out[i] = (lp / (freqs.length * 2)) * env * 0.42;
    }
    return out;
  }

  // saw_synth
  const melody = [261.63, 329.63, 392.0, 523.25, 440.0, 392.0];
  const noteDur = durationSec / melody.length;
  let lp = 0;
  const alpha = 1 - Math.exp((-2 * Math.PI * 2600) / sampleRate);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const idx = Math.min(melody.length - 1, Math.floor(t / noteDur));
    const localT = t - idx * noteDur;
    const env = Math.min(1, localT / 0.015) * Math.exp(-localT * 1.8);
    const f = melody[idx];
    const saw = 2 * ((f * t) % 1) - 1;
    lp += alpha * (saw - lp);
    out[i] = lp * env * 0.45;
  }
  return out;
}
