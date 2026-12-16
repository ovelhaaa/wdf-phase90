/**
 * M2.3 Waveform Comparison Metrics (Float64, Explicit Formulas & Units)
 *
 * Formulas (over N samples, candidate y[n], reference r[n], error e[n] = y[n] - r[n]):
 * - MSE        = (1/N) * sum(e[n]^2)                       [V^2 or FS^2]
 * - RMSE       = sqrt(MSE)                                 [V or FS]
 * - MAE        = (1/N) * sum(|e[n]|)                       [V or FS]
 * - MaxAbsErr  = max(|e[n]|)                               [V or FS]
 * - NRMSE_rms  = RMSE / RMS(r)                             [dimensionless; % = 100 * NRMSE_rms]
 * - SNR_dB     = 10 * log10(sum(r[n]^2) / sum(e[n]^2))     [dB]
 * - Pearson r  = cov(y, r) / (std(y) * std(r))             [dimensionless in [-1, 1]]
 */

export interface SignalSummaryStats {
  length: number;
  rms: number;
  peakAbs: number;
  peakPos: number;
  peakNeg: number;
  dcOffset: number;
  crestFactorDb: number;
  nonFiniteCount: number;
}

export interface WaveformMetrics {
  sampleCount: number;
  mse: number;
  rmse: number;
  mae: number;
  maxAbsError: number;
  nrmseRms: number;
  nrmsePercent: number;
  snrDb: number;
  pearsonCorrelation: number;
  referenceRms: number;
  candidateRms: number;
  rmsRatioDb: number;
  dcError: number;
  units: string;
}

export const WAVEFORM_METRIC_FORMULAS: Readonly<Record<string, string>> = {
  mse: '(1/N) * sum((y[n] - r[n])^2) [unit^2]',
  rmse: 'sqrt(MSE) [unit]',
  mae: '(1/N) * sum(|y[n] - r[n]|) [unit]',
  maxAbsError: 'max_n |y[n] - r[n]| [unit]',
  nrmseRms: 'RMSE / RMS(r) [dimensionless]',
  snrDb: '10 * log10(sum(r[n]^2) / sum((y[n] - r[n])^2)) [dB]',
  pearsonCorrelation: 'sum((y-mu_y)(r-mu_r)) / sqrt(sum((y-mu_y)^2) * sum((r-mu_r)^2)) [-1..1]',
};

export function computeSignalStats(signal: Float64Array | Float32Array | number[]): SignalSummaryStats {
  const n = signal.length;
  if (n === 0) {
    return {
      length: 0,
      rms: 0,
      peakAbs: 0,
      peakPos: 0,
      peakNeg: 0,
      dcOffset: 0,
      crestFactorDb: 0,
      nonFiniteCount: 0,
    };
  }

  let sum = 0;
  let sumSq = 0;
  let peakPos = -Infinity;
  let peakNeg = Infinity;
  let peakAbs = 0;
  let nonFiniteCount = 0;

  for (let i = 0; i < n; i++) {
    const v = signal[i];
    if (!Number.isFinite(v)) {
      nonFiniteCount++;
      continue;
    }
    sum += v;
    sumSq += v * v;
    if (v > peakPos) peakPos = v;
    if (v < peakNeg) peakNeg = v;
    const av = Math.abs(v);
    if (av > peakAbs) peakAbs = av;
  }

  const validN = Math.max(1, n - nonFiniteCount);
  const rms = Math.sqrt(sumSq / validN);
  const crestFactorDb = rms > 1e-15 ? 20 * Math.log10(peakAbs / rms) : 0;

  return {
    length: n,
    rms,
    peakAbs,
    peakPos: Number.isFinite(peakPos) ? peakPos : 0,
    peakNeg: Number.isFinite(peakNeg) ? peakNeg : 0,
    dcOffset: sum / validN,
    crestFactorDb,
    nonFiniteCount,
  };
}

export function computeWaveformMetrics(
  candidate: Float64Array | Float32Array | number[],
  reference: Float64Array | Float32Array | number[],
  units: string = 'V'
): WaveformMetrics {
  const n = Math.min(candidate.length, reference.length);
  if (n === 0) {
    throw new Error('computeWaveformMetrics requires non-empty arrays');
  }

  let sumY = 0;
  let sumR = 0;
  let sumSqY = 0;
  let sumSqR = 0;
  let sumSqErr = 0;
  let sumAbsErr = 0;
  let maxAbsErr = 0;

  for (let i = 0; i < n; i++) {
    const y = candidate[i];
    const r = reference[i];
    const err = y - r;
    const absErr = Math.abs(err);
    sumY += y;
    sumR += r;
    sumSqY += y * y;
    sumSqR += r * r;
    sumSqErr += err * err;
    sumAbsErr += absErr;
    if (absErr > maxAbsErr) maxAbsErr = absErr;
  }

  const meanY = sumY / n;
  const meanR = sumR / n;

  let cov = 0;
  let varY = 0;
  let varR = 0;
  for (let i = 0; i < n; i++) {
    const dy = candidate[i] - meanY;
    const dr = reference[i] - meanR;
    cov += dy * dr;
    varY += dy * dy;
    varR += dr * dr;
  }

  const mse = sumSqErr / n;
  const rmse = Math.sqrt(mse);
  const mae = sumAbsErr / n;
  const refRms = Math.sqrt(sumSqR / n);
  const candRms = Math.sqrt(sumSqY / n);
  const nrmseRms = refRms > 1e-15 ? rmse / refRms : rmse > 0 ? Infinity : 0;

  let snrDb: number;
  if (sumSqErr <= 1e-30) {
    snrDb = sumSqR > 1e-30 ? 300.0 : 0.0;
  } else if (sumSqR <= 1e-30) {
    snrDb = -300.0;
  } else {
    snrDb = 10.0 * Math.log10(sumSqR / sumSqErr);
  }

  const denom = Math.sqrt(varY * varR);
  const pearsonCorrelation = denom > 1e-30 ? Math.max(-1, Math.min(1, cov / denom)) : 0;
  const rmsRatioDb =
    refRms > 1e-15 && candRms > 1e-15 ? 20.0 * Math.log10(candRms / refRms) : 0;

  return {
    sampleCount: n,
    mse,
    rmse,
    mae,
    maxAbsError: maxAbsErr,
    nrmseRms,
    nrmsePercent: nrmseRms * 100.0,
    snrDb,
    pearsonCorrelation,
    referenceRms: refRms,
    candidateRms: candRms,
    rmsRatioDb,
    dcError: meanY - meanR,
    units,
  };
}
