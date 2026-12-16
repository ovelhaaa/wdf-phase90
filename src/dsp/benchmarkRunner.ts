/**
 * MXR Phase 90 WDF Benchmark Runner (M1.8 Audited)
 *
 * Reproduces the experimental test protocol of Section 5 of:
 *   Giampiccolo et al., DAFx-24,
 *   "Wave Digital Model of the MXR Phase 90 Based on a Time-Varying Resistor
 *    Approximation of JFET Elements"
 *
 * Protocol:
 * - Profile: 'paper_reference' (4 stages, 2N5952 Table 1 params, DAFx24 piecewise JFET,
 *   pure triangle LFO, feedback disabled, no empirical saturation, no extra DC blocker).
 * - Sampling rate: fs = 96 kHz
 * - Input: Vin[k] = sin(2 * pi * f0 * k / fs), A = 1.0 V, f0 = 1000 Hz
 * - LFO: Triangle wave, offset = 3.25 V, amplitude = 0.15 V, freq = 2.0 Hz, duty = 65%
 * - Duration: 1.0 s (96,000 samples)
 * - Evaluation window: Last 50 ms (0.95 s to 1.00 s, 4,800 samples)
 *
 * Scientific Separation (M1.8):
 * - paperReportedMetrics: Published numbers from DAFx24 vs LTspice (NOT locally computed).
 * - localComputedMetrics: Measured directly on this TypeScript WDF engine.
 * - externalReferenceComparison: Computed ONLY when an ExternalReferenceVector (e.g. from
 *   LTspice, Faust vaeffects.lib, or polimi-ispl MATLAB) is supplied; otherwise 'pending'.
 */

import { MXRPhase90WDF, OutputGainMode, WDFConfigurationSnapshot } from './wdfPhase90';

export interface ExternalReferenceVector {
  sourceLabel: string;            // e.g. 'LTspice MXRphase90.asc' | 'polimi-ispl MATLAB' | 'Faust vaeffects.lib'
  sampleRate: number;
  timeWindowStart: number;        // e.g. 0.95
  timeWindowEnd: number;          // e.g. 1.00
  voutSamples: Float64Array | number[];
  /** Optional log-spaced magnitude spectrum in dB matching freqArray */
  magDbSpectrum?: number[];
  freqArrayHz?: number[];
}

export interface PaperReportedMetrics {
  source: string;
  mseVsLtspice: number;
  maeDbVsLtspice: number;
  disclaimer: string;
}

export interface LocalComputedMetrics {
  profile: 'paper_reference';
  effectiveProfile: WDFConfigurationSnapshot['effectiveProfile'];
  jfetModel: 'paper_reference';
  outputGainMode: OutputGainMode;
  configurationSnapshot: WDFConfigurationSnapshot;
  computeTimeMs: number;
  samplesPerSecond: number;
  realtimeFactor: number;
  peakPositiveVoltage: number;
  peakNegativeVoltage: number;
  rmsVoltage: number;
  dcOffsetWindowVolts: number;
  v1MeanAbsoluteVolts: number;
  v2MeanAbsoluteVolts: number;
  fundamental1kHzDb: number;
  windowNormalization: string;
  nonFiniteCount: number;
}

export interface ExternalReferenceComparison {
  status: 'pending' | 'computed';
  referenceSource: string | null;
  mse: number | null;
  maeDb: number | null;
  maxAbsError: number | null;
  comparedSampleCount: number;
  note: string;
}

export interface BenchmarkResult {
  durationSeconds: number;
  sampleRate: number;
  totalSamples: number;
  computeTimeMs: number;
  samplesPerSecond: number;
  // Output in the last 50 ms (0.95 s to 1.00 s)
  timeWindowStart: number;
  timeWindowEnd: number;
  peakPositiveVoltage: number;
  peakNegativeVoltage: number;
  rmsVoltage: number;
  // Subsampled waveform data for plotting (last 50 ms)
  timeArray: number[];
  vinArray: number[];
  voutArray: number[];
  v2Array: number[]; // Bias-relative AC wet output (V2 - Vref)
  lfoArray: number[];
  rJfetArray: number[];
  // Coherent-gain-normalized Hann DFT spectrum (100 Hz - 20 kHz)
  freqArray: number[];
  magDbArray: number[];
  // Full effective configuration snapshot (M2.1.4.4)
  configurationSnapshot: WDFConfigurationSnapshot;
  // Explicitly separated metric groups (M1.8)
  paperReportedMetrics: PaperReportedMetrics;
  localComputedMetrics: LocalComputedMetrics;
  externalReferenceComparison: ExternalReferenceComparison;
  // Backwards-compatible aliases (clearly referring to paper-reported constants)
  paperMseReported: number;
  paperMaeDbReported: number;
}

export interface RunBenchmarkOptions {
  outputGainMode?: OutputGainMode;
  initializeAtDcEquilibrium?: boolean;
  externalRef?: ExternalReferenceVector;
  onProgress?: (percent: number) => void;
}

export function runPaperBenchmark(
  onProgressOrOptions?: ((percent: number) => void) | RunBenchmarkOptions
): BenchmarkResult {
  const opts: RunBenchmarkOptions =
    typeof onProgressOrOptions === 'function'
      ? { onProgress: onProgressOrOptions }
      : onProgressOrOptions ?? {};

  const fs = 96000;
  const duration = 1.0;
  const totalSamples = Math.floor(fs * duration);
  const f0 = 1000.0; // 1 kHz test sine (DAFx24 Section 5)
  const outputGainMode: OutputGainMode = opts.outputGainMode ?? 'stage3_analytical';
  const initializeAtDcEquilibrium = opts.initializeAtDcEquilibrium ?? true;

  const p90 = new MXRPhase90WDF({
    profile: 'paper_reference',
    sampleRate: fs,
    speedHz: 2.0,
    lfoOffset: 3.25,
    lfoAmplitude: 0.15,
    lfoDutyCycle: 0.65,
    lfoShape: 'pure_triangle',
    jfetModel: 'paper_reference',
    feedbackEnabled: false,
    activeStages: 4,
    jfetMatchingSpread: 0.0,
    analogWarmth: false,
    extraDcBlockerEnabled: false,
    outputGainMode,
    initializeAtDcEquilibrium,
    diagnosticsEnabled: true,
  });

  const tStart = performance.now();

  const lateSampleStart = Math.floor(0.95 * fs);
  const lateSampleLen = totalSamples - lateSampleStart; // 4800 samples (50 ms)
  const lateVoutFull = new Float64Array(lateSampleLen);

  const timeArray: number[] = [];
  const vinArray: number[] = [];
  const voutArray: number[] = [];
  const v2Array: number[] = [];
  const lfoArray: number[] = [];
  const rJfetArray: number[] = [];

  // Use exact last 4800 samples (50 ms = 50 exact periods of 1 kHz!) for Hann DFT
  const fftSize = lateSampleLen;

  let peakPos = -Infinity;
  let peakNeg = Infinity;
  let sumVout = 0.0;
  let sumSq = 0.0;
  let sumV1Abs = 0.0;
  let sumV2Abs = 0.0;
  let nonFiniteCount = 0;

  const downsampleStep = 4; // 1200 display points across 50 ms

  for (let k = 0; k < totalSamples; k++) {
    const vin = Math.sin((2.0 * Math.PI * f0 * k) / fs);
    const vout = p90.processSample(vin);

    if (!Number.isFinite(vout)) {
      nonFiniteCount++;
    }

    if (k >= lateSampleStart) {
      const idx = k - lateSampleStart;
      lateVoutFull[idx] = vout;
      sumVout += vout;
      sumSq += vout * vout;
      sumV1Abs += p90.lastDiagnostics.v1Absolute;
      sumV2Abs += p90.lastDiagnostics.v2Absolute;
      if (vout > peakPos) peakPos = vout;
      if (vout < peakNeg) peakNeg = vout;

      if (idx % downsampleStep === 0) {
        timeArray.push(k / fs);
        vinArray.push(vin);
        voutArray.push(vout);
        v2Array.push(p90.lastDiagnostics.v2Relative);
        lfoArray.push(p90.lastDiagnostics.vLfo);
        rJfetArray.push(p90.lastDiagnostics.rJfet[0] || 0);
      }
    }

    if (opts.onProgress && k % 12000 === 0) {
      opts.onProgress(Math.round((k / totalSamples) * 100));
    }
  }

  const tEnd = performance.now();
  const computeTimeMs = Math.max(0.001, tEnd - tStart);
  const samplesPerSecond = (totalSamples / computeTimeMs) * 1000.0;
  const rms = Math.sqrt(sumSq / lateSampleLen);
  const dcOffsetWindowVolts = sumVout / lateSampleLen;
  const v1MeanAbsoluteVolts = sumV1Abs / lateSampleLen;
  const v2MeanAbsoluteVolts = sumV2Abs / lateSampleLen;

  // Coherent-gain-normalized Hann window (M1.8 fix: scale by 2 / sum(w), NOT 2 / N)
  const windowed = new Float64Array(fftSize);
  let wSum = 0.0;
  for (let i = 0; i < fftSize; i++) {
    const w = 0.5 * (1.0 - Math.cos((2.0 * Math.PI * i) / (fftSize - 1)));
    wSum += w;
    windowed[i] = lateVoutFull[i] * w;
  }
  const coherentScale = 2.0 / wSum;

  const evalSingleFreqDb = (freq: number): number => {
    const omega = (2.0 * Math.PI * freq) / fs;
    let real = 0.0;
    let imag = 0.0;
    for (let n = 0; n < fftSize; n++) {
      const angle = omega * n;
      real += windowed[n] * Math.cos(angle);
      imag -= windowed[n] * Math.sin(angle);
    }
    const amp = Math.sqrt(real * real + imag * imag) * coherentScale;
    return 20.0 * Math.log10(Math.max(1e-7, amp));
  };

  const fundamental1kHzDb = evalSingleFreqDb(1000.0);

  // Log-spaced DFT evaluation from 100 Hz to 20 kHz (matching Fig. 8 frequency axis)
  const freqArray: number[] = [];
  const magDbArray: number[] = [];
  const numBands = 180;
  const fMin = 100.0;
  const fMax = 20000.0;
  for (let b = 0; b < numBands; b++) {
    const freq = fMin * Math.pow(fMax / fMin, b / (numBands - 1));
    freqArray.push(freq);
    magDbArray.push(evalSingleFreqDb(freq));
  }

  // External reference comparison (computed ONLY if an external reference vector is supplied)
  let externalReferenceComparison: ExternalReferenceComparison;
  if (opts.externalRef) {
    const ref = opts.externalRef;
    const compareLen = Math.min(lateSampleLen, ref.voutSamples.length);
    if (ref.sampleRate !== fs || compareLen === 0) {
      externalReferenceComparison = {
        status: 'pending',
        referenceSource: ref.sourceLabel,
        mse: null,
        maeDb: null,
        maxAbsError: null,
        comparedSampleCount: 0,
        note: `Sample rate mismatch (expected ${fs} Hz, got ${ref.sampleRate} Hz) or empty vector.`,
      };
    } else {
      let sqErr = 0.0;
      let maxAbs = 0.0;
      for (let i = 0; i < compareLen; i++) {
        const diff = lateVoutFull[i] - ref.voutSamples[i];
        sqErr += diff * diff;
        const absDiff = Math.abs(diff);
        if (absDiff > maxAbs) maxAbs = absDiff;
      }
      const mse = sqErr / compareLen;

      let maeDb: number | null = null;
      if (ref.magDbSpectrum && ref.magDbSpectrum.length === magDbArray.length) {
        let absDbErr = 0.0;
        for (let i = 0; i < magDbArray.length; i++) {
          absDbErr += Math.abs(magDbArray[i] - ref.magDbSpectrum[i]);
        }
        maeDb = absDbErr / magDbArray.length;
      }

      externalReferenceComparison = {
        status: 'computed',
        referenceSource: ref.sourceLabel,
        mse,
        maeDb,
        maxAbsError: maxAbs,
        comparedSampleCount: compareLen,
        note: `Locally computed against external reference vector (${ref.sourceLabel}).`,
      };
    }
  } else {
    externalReferenceComparison = {
      status: 'pending',
      referenceSource: null,
      mse: null,
      maeDb: null,
      maxAbsError: null,
      comparedSampleCount: 0,
      note: 'No external LTspice, polimi-ispl MATLAB, or Faust reference vector loaded yet. Import an ExternalReferenceVector to compute local MSE / MAE (dB).',
    };
  }

  const paperReportedMetrics: PaperReportedMetrics = {
    source: 'Giampiccolo et al., DAFx-24 Section 5 (WDF MATLAB vs LTspice)',
    mseVsLtspice: 4.1e-4,
    maeDbVsLtspice: 1.62,
    disclaimer:
      'Values reported in DAFx-24 for the authors MATLAB model vs LTspice; NOT measured on this TypeScript implementation.',
  };

  const configurationSnapshot = p90.getConfigurationSnapshot();

  const localComputedMetrics: LocalComputedMetrics = {
    profile: 'paper_reference',
    effectiveProfile: configurationSnapshot.effectiveProfile,
    jfetModel: 'paper_reference',
    outputGainMode,
    configurationSnapshot,
    computeTimeMs,
    samplesPerSecond,
    realtimeFactor: samplesPerSecond / fs,
    peakPositiveVoltage: peakPos,
    peakNegativeVoltage: peakNeg,
    rmsVoltage: rms,
    dcOffsetWindowVolts,
    v1MeanAbsoluteVolts,
    v2MeanAbsoluteVolts,
    fundamental1kHzDb,
    windowNormalization: 'Hann coherent-gain normalized (2 / sum(w)) over last 50 ms (4800 samples)',
    nonFiniteCount,
  };

  return {
    durationSeconds: duration,
    sampleRate: fs,
    totalSamples,
    computeTimeMs,
    samplesPerSecond,
    timeWindowStart: 0.95,
    timeWindowEnd: 1.0,
    peakPositiveVoltage: peakPos,
    peakNegativeVoltage: peakNeg,
    rmsVoltage: rms,
    timeArray,
    vinArray,
    voutArray,
    v2Array,
    lfoArray,
    rJfetArray,
    freqArray,
    magDbArray,
    configurationSnapshot,
    paperReportedMetrics,
    localComputedMetrics,
    externalReferenceComparison,
    paperMseReported: paperReportedMetrics.mseVsLtspice,
    paperMaeDbReported: paperReportedMetrics.maeDbVsLtspice,
  };
}
