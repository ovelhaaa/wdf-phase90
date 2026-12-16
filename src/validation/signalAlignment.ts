/**
 * M2.4 Scientific Signal Alignment Engine
 *
 * Implements strictly linear, reproducible, non-warping alignment steps:
 *   Stage 1: Raw (no adjustment)
 *   Stage 2: Fixed delay / lag aligned (bounded cross-correlation)
 *   Stage 3: Delay + polarity aligned (+1 / -1)
 *   Stage 4: Delay + polarity + least-squares scalar gain compensated
 *   Stage 5: Optional deterministic LFO initial-phase aligned (when dry input &
 *            renderWithLfoPhase callback are supplied)
 *
 * Explicitly forbids DTW or arbitrary time-warping, and marks comparisons
 * 'inconclusive' if correlation remains below the minimum reliability threshold.
 */

import { computeWaveformMetrics, WaveformMetrics } from './waveformMetrics';
import { compareSpectra, computeWelchSpectrum, SpectralComparisonMetrics } from './spectralMetrics';

export interface ResampleResult {
  samples: Float64Array;
  fromSampleRate: number;
  toSampleRate: number;
  method: 'none' | 'windowed_sinc_lanczos4';
  ratio: number;
}

export interface AlignmentStageReport {
  stage:
    | 'raw'
    | 'delay_aligned'
    | 'delay_and_polarity'
    | 'delay_polarity_gain'
    | 'delay_polarity_gain_lfo_phase';
  lagSamples: number;
  lagMs: number;
  polarity: 1 | -1;
  gainScalar: number;
  gainDb: number;
  lfoInitialPhase: number | null;
  waveform: WaveformMetrics;
  spectral: SpectralComparisonMetrics;
}

export interface FullAlignmentResult {
  comparable: boolean;
  status: 'aligned' | 'inconclusive';
  inconclusiveReason: string | null;
  sampleRate: number;
  resamplingApplied: ResampleResult;
  estimatedLagSamples: number;
  estimatedLagMs: number;
  estimatedPolarity: 1 | -1;
  estimatedGainScalar: number;
  estimatedGainDb: number;
  estimatedLfoInitialPhase: number | null;
  stages: AlignmentStageReport[];
  /** Best aligned arrays (delay + polarity + gain, or + LFO phase if available) */
  alignedCandidate: Float64Array;
  alignedReference: Float64Array;
  residual: Float64Array;
}

/**
 * Documented Lanczos-4 windowed-sinc resampler (only used when sample rates differ).
 */
export function resampleSignal(
  input: Float64Array | Float32Array,
  fromSampleRate: number,
  toSampleRate: number
): ResampleResult {
  if (fromSampleRate === toSampleRate) {
    const out = new Float64Array(input.length);
    out.set(input);
    return {
      samples: out,
      fromSampleRate,
      toSampleRate,
      method: 'none',
      ratio: 1.0,
    };
  }

  const ratio = toSampleRate / fromSampleRate;
  const outLen = Math.max(1, Math.round(input.length * ratio));
  const out = new Float64Array(outLen);
  const a = 4; // Lanczos-4 kernel support [-4, +4]

  for (let i = 0; i < outLen; i++) {
    const srcPos = i / ratio;
    const center = Math.floor(srcPos);
    let acc = 0;
    let wSum = 0;

    for (let k = center - a + 1; k <= center + a; k++) {
      if (k < 0 || k >= input.length) continue;
      const x = srcPos - k;
      let w: number;
      if (Math.abs(x) < 1e-12) {
        w = 1.0;
      } else if (Math.abs(x) >= a) {
        w = 0.0;
      } else {
        const pix = Math.PI * x;
        const pixOverA = pix / a;
        w = (Math.sin(pix) / pix) * (Math.sin(pixOverA) / pixOverA);
      }
      acc += input[k] * w;
      wSum += w;
    }

    out[i] = wSum > 1e-12 ? acc / wSum : 0;
  }

  return {
    samples: out,
    fromSampleRate,
    toSampleRate,
    method: 'windowed_sinc_lanczos4',
    ratio,
  };
}

/**
 * Estimates fixed integer lag (in samples) and polarity (+1/-1) via bounded normalized
 * cross-correlation. Positive lag means candidate is delayed relative to reference
 * (candidate[i + lag] aligns with reference[i]).
 */
export function estimateFixedLagAndPolarity(
  candidate: Float64Array,
  reference: Float64Array,
  maxLagSamples: number = 256
): { lagSamples: number; polarity: 1 | -1; peakAbsCorrelation: number } {
  const n = Math.min(candidate.length, reference.length);
  const clampedMaxLag = Math.min(maxLagSamples, Math.floor(n / 4));
  // Use a bounded correlation window (up to 65536 samples from middle/start) for speed & determinism
  const evalLen = Math.min(n - 2 * clampedMaxLag, 65536);
  const baseStart = clampedMaxLag;

  let bestLag = 0;
  let bestSignedCorr = 0;
  let bestAbsCorr = -1;

  for (let lag = -clampedMaxLag; lag <= clampedMaxLag; lag++) {
    let dot = 0;
    let normY = 0;
    let normR = 0;
    for (let i = 0; i < evalLen; i++) {
      const y = candidate[baseStart + i + lag];
      const r = reference[baseStart + i];
      dot += y * r;
      normY += y * y;
      normR += r * r;
    }
    const denom = Math.sqrt(normY * normR);
    const corr = denom > 1e-24 ? dot / denom : 0;
    const absCorr = Math.abs(corr);
    if (absCorr > bestAbsCorr) {
      bestAbsCorr = absCorr;
      bestSignedCorr = corr;
      bestLag = lag;
    }
  }

  return {
    lagSamples: bestLag,
    polarity: bestSignedCorr >= 0 ? 1 : -1,
    peakAbsCorrelation: Math.max(0, bestAbsCorr),
  };
}

function sliceByLag(
  candidate: Float64Array,
  reference: Float64Array,
  lagSamples: number,
  skipInitialSamples: number = 0
): { y: Float64Array; r: Float64Array } {
  let startY = skipInitialSamples;
  let startR = skipInitialSamples;
  if (lagSamples >= 0) {
    startY += lagSamples;
  } else {
    startR += -lagSamples;
  }
  const len = Math.max(0, Math.min(candidate.length - startY, reference.length - startR));
  return {
    y: candidate.subarray(startY, startY + len),
    r: reference.subarray(startR, startR + len),
  };
}

export function estimateLeastSquaresGain(
  candidate: Float64Array,
  reference: Float64Array
): number {
  const n = Math.min(candidate.length, reference.length);
  let dot = 0;
  let normY = 0;
  for (let i = 0; i < n; i++) {
    dot += candidate[i] * reference[i];
    normY += candidate[i] * candidate[i];
  }
  if (normY <= 1e-24) return 1.0;
  const g = dot / normY;
  return Number.isFinite(g) && Math.abs(g) > 1e-9 ? g : 1.0;
}

export interface AlignmentOptions {
  sampleRate: number;
  referenceSampleRate?: number;
  maxLagSamples?: number;
  /** Optional initial transient samples to ignore when computing metrics */
  skipInitialSamples?: number;
  /** Minimum |r| correlation required to consider comparison conclusive (default 0.25) */
  minConclusiveCorrelation?: number;
  /** Spectral MAE frequency bounds */
  fMinHz?: number;
  fMaxHz?: number;
  /**
   * Optional Stage-5 deterministic LFO initial phase alignment callback.
   * Given an initial LFO phase in [0, 1), returns the rendered candidate output vector.
   */
  renderWithLfoPhase?: (initialPhase: number) => Float64Array;
  /** Grid size for LFO initial phase search (default 24 coarse + golden refinement) */
  lfoPhaseGridSteps?: number;
}

function evaluateStage(
  stage: AlignmentStageReport['stage'],
  yRaw: Float64Array,
  rRef: Float64Array,
  lagSamples: number,
  polarity: 1 | -1,
  gainScalar: number,
  lfoInitialPhase: number | null,
  sampleRate: number,
  fMinHz: number,
  fMaxHz: number
): { report: AlignmentStageReport; scaledY: Float64Array } {
  const n = Math.min(yRaw.length, rRef.length);
  const scaledY = new Float64Array(n);
  const effGain = polarity * gainScalar;
  for (let i = 0; i < n; i++) {
    scaledY[i] = yRaw[i] * effGain;
  }
  const refSlice = rRef.subarray(0, n);
  const waveform = computeWaveformMetrics(scaledY, refSlice, 'FS');
  const fftSize = Math.min(4096, Math.max(256, 1 << Math.floor(Math.log2(n))));
  const specCand = computeWelchSpectrum(scaledY, sampleRate, fftSize, fftSize >> 1);
  const specRef = computeWelchSpectrum(refSlice, sampleRate, fftSize, fftSize >> 1);
  const spectral = compareSpectra(specCand, specRef, fMinHz, fMaxHz);

  return {
    scaledY,
    report: {
      stage,
      lagSamples,
      lagMs: (lagSamples / sampleRate) * 1000.0,
      polarity,
      gainScalar,
      gainDb: 20.0 * Math.log10(Math.max(1e-12, Math.abs(gainScalar))),
      lfoInitialPhase,
      waveform,
      spectral,
    },
  };
}

/**
 * Runs the full 4- or 5-stage progressive alignment report (M2.4).
 */
export function runProgressiveAlignment(
  candidateInput: Float64Array,
  referenceInput: Float64Array,
  options: AlignmentOptions
): FullAlignmentResult {
  const fs = options.sampleRate;
  const refFs = options.referenceSampleRate ?? fs;
  const maxLagSamples = options.maxLagSamples ?? Math.min(512, Math.round(fs * 0.015));
  const skipInitial = options.skipInitialSamples ?? 0;
  const minCorr = options.minConclusiveCorrelation ?? 0.25;
  const fMinHz = options.fMinHz ?? 100;
  const fMaxHz = options.fMaxHz ?? Math.min(18000, fs * 0.45);

  const resamplingApplied = resampleSignal(referenceInput, refFs, fs);
  const reference = resamplingApplied.samples;
  const candidate = candidateInput;

  const minLen = Math.min(candidate.length, reference.length);
  if (minLen < 256 + skipInitial) {
    throw new Error(
      `Signals too short for alignment after skip=${skipInitial} (minLen=${minLen})`
    );
  }

  const stages: AlignmentStageReport[] = [];

  // Stage 1: Raw
  const rawSlice = sliceByLag(candidate, reference, 0, skipInitial);
  const st1 = evaluateStage('raw', rawSlice.y, rawSlice.r, 0, 1, 1.0, null, fs, fMinHz, fMaxHz);
  stages.push(st1.report);

  // Estimate fixed delay + polarity via bounded cross-correlation
  const est = estimateFixedLagAndPolarity(
    candidate.subarray(skipInitial),
    reference.subarray(skipInitial),
    maxLagSamples
  );

  // Stage 2: Delay aligned only (polarity = +1, gain = 1)
  const lagSlice = sliceByLag(candidate, reference, est.lagSamples, skipInitial);
  const st2 = evaluateStage(
    'delay_aligned',
    lagSlice.y,
    lagSlice.r,
    est.lagSamples,
    1,
    1.0,
    null,
    fs,
    fMinHz,
    fMaxHz
  );
  stages.push(st2.report);

  // Stage 3: Delay + polarity
  const st3 = evaluateStage(
    'delay_and_polarity',
    lagSlice.y,
    lagSlice.r,
    est.lagSamples,
    est.polarity,
    1.0,
    null,
    fs,
    fMinHz,
    fMaxHz
  );
  stages.push(st3.report);

  // Stage 4: Delay + polarity + least-squares scalar gain
  const polY = new Float64Array(lagSlice.y.length);
  for (let i = 0; i < lagSlice.y.length; i++) polY[i] = lagSlice.y[i] * est.polarity;
  const optimalGain = Math.abs(estimateLeastSquaresGain(polY, lagSlice.r));
  const st4 = evaluateStage(
    'delay_polarity_gain',
    lagSlice.y,
    lagSlice.r,
    est.lagSamples,
    est.polarity,
    optimalGain,
    null,
    fs,
    fMinHz,
    fMaxHz
  );
  stages.push(st4.report);

  let finalCandidate = st4.scaledY;
  let finalReference = lagSlice.r;
  let finalLag = est.lagSamples;
  let finalPolarity = est.polarity;
  let finalGain = optimalGain;
  let bestLfoPhase: number | null = null;

  // Stage 5: Optional deterministic LFO initial-phase alignment
  if (options.renderWithLfoPhase) {
    const gridSteps = options.lfoPhaseGridSteps ?? 24;
    let bestPhase = 0;
    let bestScore = Infinity;

    const scorePhase = (phase: number): { mse: number; y: Float64Array; lag: number; pol: 1 | -1; gain: number } => {
      const pNorm = ((phase % 1.0) + 1.0) % 1.0;
      const rendered = options.renderWithLfoPhase!(pNorm);
      const localEst = estimateFixedLagAndPolarity(
        rendered.subarray(skipInitial),
        reference.subarray(skipInitial),
        Math.min(maxLagSamples, 128)
      );
      const sl = sliceByLag(rendered, reference, localEst.lagSamples, skipInitial);
      const py = new Float64Array(sl.y.length);
      for (let i = 0; i < sl.y.length; i++) py[i] = sl.y[i] * localEst.polarity;
      const g = Math.abs(estimateLeastSquaresGain(py, sl.r));
      let sqErr = 0;
      for (let i = 0; i < sl.y.length; i++) {
        const d = py[i] * g - sl.r[i];
        sqErr += d * d;
      }
      return { mse: sqErr / Math.max(1, sl.y.length), y: rendered, lag: localEst.lagSamples, pol: localEst.polarity, gain: g };
    };

    // Coarse grid across [0, 1) (explicitly includes exact 0.0)
    for (let k = 0; k < gridSteps; k++) {
      const phase = k / gridSteps;
      const res = scorePhase(phase);
      if (res.mse < bestScore) {
        bestScore = res.mse;
        bestPhase = phase;
      }
    }

    // Local golden-section refinement around bestPhase (±1/gridSteps)
    let lo = bestPhase - 1.0 / gridSteps;
    let hi = bestPhase + 1.0 / gridSteps;
    const invPhi = (Math.sqrt(5) - 1) / 2;
    let x1 = hi - invPhi * (hi - lo);
    let x2 = lo + invPhi * (hi - lo);
    let f1 = scorePhase(x1).mse;
    let f2 = scorePhase(x2).mse;

    if (f1 < bestScore) {
      bestScore = f1;
      bestPhase = x1;
    }
    if (f2 < bestScore) {
      bestScore = f2;
      bestPhase = x2;
    }

    for (let iter = 0; iter < 10; iter++) {
      if (f1 < f2) {
        hi = x2;
        x2 = x1;
        f2 = f1;
        x1 = hi - invPhi * (hi - lo);
        f1 = scorePhase(x1).mse;
        if (f1 < bestScore) {
          bestScore = f1;
          bestPhase = x1;
        }
      } else {
        lo = x1;
        x1 = x2;
        f1 = f2;
        x2 = lo + invPhi * (hi - lo);
        f2 = scorePhase(x2).mse;
        if (f2 < bestScore) {
          bestScore = f2;
          bestPhase = x2;
        }
      }
    }

    const mid = (lo + hi) * 0.5;
    const fMid = scorePhase(mid).mse;
    if (fMid < bestScore) {
      bestScore = fMid;
      bestPhase = mid;
    }

    bestLfoPhase = ((bestPhase % 1.0) + 1.0) % 1.0;
    const bestRender = scorePhase(bestLfoPhase);
    const bestSlice = sliceByLag(bestRender.y, reference, bestRender.lag, skipInitial);

    const st5 = evaluateStage(
      'delay_polarity_gain_lfo_phase',
      bestSlice.y,
      bestSlice.r,
      bestRender.lag,
      bestRender.pol,
      bestRender.gain,
      bestLfoPhase,
      fs,
      fMinHz,
      fMaxHz
    );
    stages.push(st5.report);

    finalCandidate = st5.scaledY;
    finalReference = bestSlice.r;
    finalLag = bestRender.lag;
    finalPolarity = bestRender.pol;
    finalGain = bestRender.gain;
  }

  const finalStage = stages[stages.length - 1];
  const comparable = Math.abs(finalStage.waveform.pearsonCorrelation) >= minCorr;
  const residual = new Float64Array(finalCandidate.length);
  for (let i = 0; i < residual.length; i++) {
    residual[i] = finalCandidate[i] - finalReference[i];
  }

  return {
    comparable,
    status: comparable ? 'aligned' : 'inconclusive',
    inconclusiveReason: comparable
      ? null
      : `Post-alignment Pearson correlation |r|=${Math.abs(finalStage.waveform.pearsonCorrelation).toFixed(4)} is below reliability threshold ${minCorr}.`,
    sampleRate: fs,
    resamplingApplied,
    estimatedLagSamples: finalLag,
    estimatedLagMs: (finalLag / fs) * 1000.0,
    estimatedPolarity: finalPolarity,
    estimatedGainScalar: finalGain,
    estimatedGainDb: 20.0 * Math.log10(Math.max(1e-12, finalGain)),
    estimatedLfoInitialPhase: bestLfoPhase,
    stages,
    alignedCandidate: finalCandidate,
    alignedReference: finalReference,
    residual,
  };
}
