/**
 * M2.3 Spectral Comparison, Coherent-Gain Hann FFT/DFT, Harmonic Analysis & STFT Spectrogram
 *
 * Conventions:
 * - Hann window coherent-gain amplitude normalization: scale = 2 / sum(w[n])
 * - Magnitude in dB: 20 * log10(max(floor, amp)) with explicit floor (default 1e-7 => -140 dB)
 * - Spectral MAE (dB) computed over active frequency range [fMinHz, fMaxHz] where reference
 *   exceeds floor or across all bins in the band (both reported transparently).
 */

export interface SpectrumData {
  freqsHz: Float64Array;
  magLinear: Float64Array;
  magDb: Float64Array;
  phaseRad: Float64Array;
  fftSize: number;
  sampleRate: number;
  windowType: 'hann_coherent_gain';
}

export interface SpectralComparisonMetrics {
  fMinHz: number;
  fMaxHz: number;
  bandCount: number;
  activeBandCount: number;
  /** Mean Absolute Error in dB across all frequency bins in [fMinHz, fMaxHz] */
  spectralMaeDb: number;
  /** Mean Absolute Error in dB restricted to bins where reference >= (peakRefDb - 60 dB) */
  activeSpectralMaeDb: number;
  /** RMS magnitude deviation in dB across [fMinHz, fMaxHz] */
  spectralRmsDb: number;
  /** Maximum absolute magnitude deviation in dB across [fMinHz, fMaxHz] */
  maxSpectralDiffDb: number;
  /** Circular mean absolute phase deviation in degrees across active bins */
  activePhaseMaeDeg: number;
  /** Complex spectral NRMSE: sqrt(sum(|Y-R|^2) / sum(|R|^2)) */
  complexSpectralNrmse: number;
}

export interface HarmonicComparison {
  fundamentalHz: number;
  candidateHarmonicsVolts: number[];
  referenceHarmonicsVolts: number[];
  harmonicDiffDb: number[];
  candidateThdPercent: number;
  referenceThdPercent: number;
  thdDeltaPercent: number;
}

export interface SpectrogramData {
  timesSec: number[];
  freqsHz: number[];
  /** Row-major [frameIdx][freqBinIdx] magnitude in dB */
  magDbFrames: Float32Array[];
  fftSize: number;
  hopSize: number;
  sampleRate: number;
}

/** In-place iterative Cooley-Tukey Radix-2 FFT (power-of-2 length). */
export function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n <= 1 || (n & (n - 1)) !== 0) {
    throw new Error(`fftRadix2 requires power-of-2 length, got ${n}`);
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2.0 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wRe = 1.0;
      let wIm = 0.0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;

        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }
}

export function nextPowerOf2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export function prevPowerOf2(n: number): number {
  let p = 1;
  while ((p << 1) <= n) p <<= 1;
  return p;
}

/**
 * Computes coherent-gain-normalized Hann FFT spectrum (one-sided 0..Nyquist).
 * If signal is longer than fftSize, averages Welch overlapping 50%-hop frames
 * for broadband spectra when welchAverage=true, or analyzes the requested window.
 */
export function computeHannSpectrum(
  signal: Float64Array | Float32Array | number[],
  sampleRate: number,
  fftSizeInput?: number,
  floorAmp: number = 1e-7
): SpectrumData {
  const fftSize = fftSizeInput ?? prevPowerOf2(Math.min(16384, Math.max(256, signal.length)));
  const n = Math.min(signal.length, fftSize);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  let wSum = 0;
  for (let i = 0; i < n; i++) {
    const w = n > 1 ? 0.5 * (1.0 - Math.cos((2.0 * Math.PI * i) / (n - 1))) : 1.0;
    wSum += w;
    re[i] = signal[i] * w;
  }
  fftRadix2(re, im);

  const scale = wSum > 0 ? 2.0 / wSum : 1.0;
  const bins = (fftSize >> 1) + 1;
  const freqsHz = new Float64Array(bins);
  const magLinear = new Float64Array(bins);
  const magDb = new Float64Array(bins);
  const phaseRad = new Float64Array(bins);

  for (let k = 0; k < bins; k++) {
    freqsHz[k] = (k * sampleRate) / fftSize;
    const binScale = k === 0 || k === bins - 1 ? scale * 0.5 : scale;
    const amp = Math.hypot(re[k], im[k]) * binScale;
    magLinear[k] = amp;
    magDb[k] = 20.0 * Math.log10(Math.max(floorAmp, amp));
    phaseRad[k] = Math.atan2(im[k], re[k]);
  }

  return {
    freqsHz,
    magLinear,
    magDb,
    phaseRad,
    fftSize,
    sampleRate,
    windowType: 'hann_coherent_gain',
  };
}

/**
 * Computes Welch-averaged coherent-gain Hann power-magnitude spectrum (for long signals).
 */
export function computeWelchSpectrum(
  signal: Float64Array | Float32Array | number[],
  sampleRate: number,
  fftSize: number = 4096,
  hopSize: number = 2048,
  floorAmp: number = 1e-7
): SpectrumData {
  if (signal.length <= fftSize) {
    return computeHannSpectrum(signal, sampleRate, prevPowerOf2(Math.max(256, signal.length)), floorAmp);
  }

  const bins = (fftSize >> 1) + 1;
  const accumPower = new Float64Array(bins);
  const accumRe = new Float64Array(bins);
  const accumIm = new Float64Array(bins);
  const hann = new Float64Array(fftSize);
  let wSum = 0;
  for (let i = 0; i < fftSize; i++) {
    const w = 0.5 * (1.0 - Math.cos((2.0 * Math.PI * i) / (fftSize - 1)));
    hann[i] = w;
    wSum += w;
  }
  const scale = 2.0 / wSum;

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  let frames = 0;

  for (let start = 0; start + fftSize <= signal.length; start += hopSize) {
    im.fill(0);
    for (let i = 0; i < fftSize; i++) {
      re[i] = signal[start + i] * hann[i];
    }
    fftRadix2(re, im);
    for (let k = 0; k < bins; k++) {
      const binScale = k === 0 || k === bins - 1 ? scale * 0.5 : scale;
      const r = re[k] * binScale;
      const ii = im[k] * binScale;
      accumPower[k] += r * r + ii * ii;
      accumRe[k] += r;
      accumIm[k] += ii;
    }
    frames++;
  }

  const freqsHz = new Float64Array(bins);
  const magLinear = new Float64Array(bins);
  const magDb = new Float64Array(bins);
  const phaseRad = new Float64Array(bins);
  const invFrames = frames > 0 ? 1.0 / frames : 1.0;

  for (let k = 0; k < bins; k++) {
    freqsHz[k] = (k * sampleRate) / fftSize;
    const amp = Math.sqrt(accumPower[k] * invFrames);
    magLinear[k] = amp;
    magDb[k] = 20.0 * Math.log10(Math.max(floorAmp, amp));
    phaseRad[k] = Math.atan2(accumIm[k], accumRe[k]);
  }

  return {
    freqsHz,
    magLinear,
    magDb,
    phaseRad,
    fftSize,
    sampleRate,
    windowType: 'hann_coherent_gain',
  };
}

/**
 * Exact coherent-gain Hann single-frequency DFT evaluator (matches M1.8 & DAFx-24 Fig. 8).
 */
export function evaluateCoherentToneAmp(
  signal: Float64Array | Float32Array | number[],
  freqHz: number,
  sampleRate: number
): number {
  const n = signal.length;
  const omega = (2.0 * Math.PI * freqHz) / sampleRate;
  let re = 0;
  let im = 0;
  let wSum = 0;
  for (let i = 0; i < n; i++) {
    const w = n > 1 ? 0.5 * (1.0 - Math.cos((2.0 * Math.PI * i) / (n - 1))) : 1.0;
    wSum += w;
    const x = signal[i] * w;
    const ang = omega * i;
    re += x * Math.cos(ang);
    im -= x * Math.sin(ang);
  }
  return wSum > 0 ? (2.0 * Math.hypot(re, im)) / wSum : 0;
}

export function compareSpectra(
  candidate: SpectrumData,
  reference: SpectrumData,
  fMinHz: number = 100,
  fMaxHz: number = 20000
): SpectralComparisonMetrics {
  const bins = Math.min(candidate.magDb.length, reference.magDb.length);
  let peakRefDb = -Infinity;
  for (let k = 0; k < bins; k++) {
    const f = reference.freqsHz[k];
    if (f >= fMinHz && f <= fMaxHz && reference.magDb[k] > peakRefDb) {
      peakRefDb = reference.magDb[k];
    }
  }
  const activeThresholdDb = peakRefDb - 60.0;

  let bandCount = 0;
  let activeBandCount = 0;
  let sumAbsDb = 0;
  let sumSqDb = 0;
  let maxDiffDb = 0;
  let sumActiveAbsDb = 0;
  let sumActivePhaseDeg = 0;
  let complexErrSq = 0;
  let complexRefSq = 0;

  for (let k = 0; k < bins; k++) {
    const f = reference.freqsHz[k];
    if (f < fMinHz || f > fMaxHz) continue;

    const diffDb = Math.abs(candidate.magDb[k] - reference.magDb[k]);
    sumAbsDb += diffDb;
    sumSqDb += diffDb * diffDb;
    if (diffDb > maxDiffDb) maxDiffDb = diffDb;
    bandCount++;

    const cRe = candidate.magLinear[k] * Math.cos(candidate.phaseRad[k]);
    const cIm = candidate.magLinear[k] * Math.sin(candidate.phaseRad[k]);
    const rRe = reference.magLinear[k] * Math.cos(reference.phaseRad[k]);
    const rIm = reference.magLinear[k] * Math.sin(reference.phaseRad[k]);
    complexErrSq += (cRe - rRe) * (cRe - rRe) + (cIm - rIm) * (cIm - rIm);
    complexRefSq += rRe * rRe + rIm * rIm;

    if (reference.magDb[k] >= activeThresholdDb) {
      sumActiveAbsDb += diffDb;
      let dPhase = candidate.phaseRad[k] - reference.phaseRad[k];
      while (dPhase > Math.PI) dPhase -= 2 * Math.PI;
      while (dPhase < -Math.PI) dPhase += 2 * Math.PI;
      sumActivePhaseDeg += Math.abs((dPhase * 180) / Math.PI);
      activeBandCount++;
    }
  }

  return {
    fMinHz,
    fMaxHz,
    bandCount,
    activeBandCount,
    spectralMaeDb: bandCount > 0 ? sumAbsDb / bandCount : 0,
    activeSpectralMaeDb: activeBandCount > 0 ? sumActiveAbsDb / activeBandCount : 0,
    spectralRmsDb: bandCount > 0 ? Math.sqrt(sumSqDb / bandCount) : 0,
    maxSpectralDiffDb: maxDiffDb,
    activePhaseMaeDeg: activeBandCount > 0 ? sumActivePhaseDeg / activeBandCount : 0,
    complexSpectralNrmse:
      complexRefSq > 1e-30 ? Math.sqrt(complexErrSq / complexRefSq) : 0,
  };
}

export function compareHarmonics(
  candidate: Float64Array | Float32Array | number[],
  reference: Float64Array | Float32Array | number[],
  fundamentalHz: number,
  sampleRate: number,
  numHarmonics: number = 5
): HarmonicComparison {
  const candH: number[] = [];
  const refH: number[] = [];
  const diffDb: number[] = [];

  for (let h = 1; h <= numHarmonics; h++) {
    const f = fundamentalHz * h;
    if (f >= sampleRate * 0.49) break;
    const c = evaluateCoherentToneAmp(candidate, f, sampleRate);
    const r = evaluateCoherentToneAmp(reference, f, sampleRate);
    candH.push(c);
    refH.push(r);
    diffDb.push(20 * Math.log10(Math.max(1e-9, c)) - 20 * Math.log10(Math.max(1e-9, r)));
  }

  const calcThd = (arr: number[]) => {
    if (arr.length < 2 || arr[0] <= 1e-12) return 0;
    let sumSq = 0;
    for (let i = 1; i < arr.length; i++) sumSq += arr[i] * arr[i];
    return (Math.sqrt(sumSq) / arr[0]) * 100;
  };

  const candThd = calcThd(candH);
  const refThd = calcThd(refH);

  return {
    fundamentalHz,
    candidateHarmonicsVolts: candH,
    referenceHarmonicsVolts: refH,
    harmonicDiffDb: diffDb,
    candidateThdPercent: candThd,
    referenceThdPercent: refThd,
    thdDeltaPercent: candThd - refThd,
  };
}

export function computeSpectrogram(
  signal: Float64Array | Float32Array | number[],
  sampleRate: number,
  fftSize: number = 1024,
  hopSize: number = 256,
  maxFreqHz: number = 12000
): SpectrogramData {
  const hann = new Float64Array(fftSize);
  let wSum = 0;
  for (let i = 0; i < fftSize; i++) {
    const w = 0.5 * (1.0 - Math.cos((2.0 * Math.PI * i) / (fftSize - 1)));
    hann[i] = w;
    wSum += w;
  }
  const scale = 2.0 / wSum;
  const maxBin = Math.min(fftSize >> 1, Math.ceil((maxFreqHz * fftSize) / sampleRate));
  const freqsHz: number[] = [];
  for (let k = 0; k <= maxBin; k++) {
    freqsHz.push((k * sampleRate) / fftSize);
  }

  const timesSec: number[] = [];
  const magDbFrames: Float32Array[] = [];
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  for (let start = 0; start + fftSize <= signal.length; start += hopSize) {
    im.fill(0);
    for (let i = 0; i < fftSize; i++) {
      re[i] = signal[start + i] * hann[i];
    }
    fftRadix2(re, im);

    const frame = new Float32Array(maxBin + 1);
    for (let k = 0; k <= maxBin; k++) {
      const binScale = k === 0 || k === fftSize >> 1 ? scale * 0.5 : scale;
      const amp = Math.hypot(re[k], im[k]) * binScale;
      frame[k] = 20.0 * Math.log10(Math.max(1e-6, amp));
    }
    timesSec.push((start + fftSize * 0.5) / sampleRate);
    magDbFrames.push(frame);
  }

  return {
    timesSec,
    freqsHz,
    magDbFrames,
    fftSize,
    hopSize,
    sampleRate,
  };
}
