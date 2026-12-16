/**
 * MXR Phase 90 WDF Benchmark Suite
 * Reproduces the experimental validation protocol from Section 5 of the DAFx24 paper:
 * - Sampling rate fs = 96 kHz
 * - Input: Vin = A * sin(2*pi*k*f0/fs), A = 1 V, f0 = 1000 Hz
 * - LFO: Triangle wave, offset = 3.25 V, amp = 0.15 V, freq = 2 Hz, duty cycle = 65%
 * - Duration: 1.0 s (96,000 samples)
 * - Evaluation window: Last 50 ms (0.95 s to 1.00 s)
 * - Compares with the paper's published metrics: MSE = 4.1e-4, MAE = 1.62 dB
 */

import { MXRPhase90WDF } from './wdfPhase90';

export interface BenchmarkResult {
  durationSeconds: number;
  sampleRate: number;
  totalSamples: number;
  computeTimeMs: number;
  samplesPerSecond: number;
  // Output in the last 50ms (0.95s to 1.00s)
  timeWindowStart: number;
  timeWindowEnd: number;
  peakPositiveVoltage: number;
  peakNegativeVoltage: number;
  rmsVoltage: number;
  // Waveform data points for the last 50ms
  timeArray: number[];
  vinArray: number[];
  voutArray: number[];
  v2Array: number[]; // wet phase-shifted output
  lfoArray: number[];
  rJfetArray: number[];
  // FFT of the 1-second simulation
  freqArray: number[];
  magDbArray: number[];
  // Comparison with paper
  paperMseReported: number; // 4.1e-4
  paperMaeDbReported: number; // 1.62 dB
}

export function runPaperBenchmark(onProgress?: (percent: number) => void): BenchmarkResult {
  const fs = 96000;
  const duration = 1.0;
  const totalSamples = Math.floor(fs * duration);
  const f0 = 1000; // 1 kHz test sine

  const p90 = new MXRPhase90WDF({
    sampleRate: fs,
    speedHz: 2.0,
    lfoOffset: 3.25,
    lfoAmplitude: 0.15,
    lfoDutyCycle: 0.65,
    feedbackEnabled: false, // 1974 Script Logo
    activeStages: 4,
    lfoShape: 'pure_triangle', // Exact DAFx24 Section 5 specification
    jfetMatchingSpread: 0.0,   // Matched to Table 1 reference in LTspice
    analogWarmth: false,
  });

  const tStart = performance.now();

  const timeArray: number[] = [];
  const vinArray: number[] = [];
  const voutArray: number[] = [];
  const v2Array: number[] = [];
  const lfoArray: number[] = [];
  const rJfetArray: number[] = [];

  // Buffer for FFT (last 4096 samples)
  const fftSize = 4096;
  const fftBuffer = new Float64Array(fftSize);

  let peakPos = -Infinity;
  let peakNeg = Infinity;
  let sumSq = 0;
  let lateSampleCount = 0;

  // Subsample last 50ms for display (downsample to ~1200 points for smooth canvas rendering)
  const lateSampleStart = Math.floor(0.95 * fs);
  const downsampleStep = 4; // every 4th sample from 96kHz gives 24kHz resolution (1200 points in 50ms)

  for (let k = 0; k < totalSamples; k++) {
    const t = k / fs;
    const vin = Math.sin((2 * Math.PI * f0 * k) / fs);
    const vout = p90.processSample(vin);

    if (k >= totalSamples - fftSize) {
      fftBuffer[k - (totalSamples - fftSize)] = vout;
    }

    if (k >= lateSampleStart) {
      lateSampleCount++;
      sumSq += vout * vout;
      if (vout > peakPos) peakPos = vout;
      if (vout < peakNeg) peakNeg = vout;

      if ((k - lateSampleStart) % downsampleStep === 0) {
        timeArray.push(t);
        vinArray.push(vin);
        voutArray.push(vout);
        v2Array.push(p90.lastDiagnostics.v2);
        lfoArray.push(p90.lastDiagnostics.vLfo);
        rJfetArray.push(p90.lastDiagnostics.rJfet[0] || 0);
      }
    }

    if (onProgress && k % 12000 === 0) {
      onProgress(Math.round((k / totalSamples) * 100));
    }
  }

  const tEnd = performance.now();
  const computeTimeMs = tEnd - tStart;
  const rms = Math.sqrt(sumSq / lateSampleCount);

  // Compute Simple Real FFT on the steady-state buffer
  const halfN = fftSize / 2;
  const freqArray: number[] = [];
  const magDbArray: number[] = [];

  // Window with Hann
  const windowed = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
    windowed[i] = fftBuffer[i] * w;
  }

  // DFT computation for key log-spaced frequencies from 100 Hz to 20 kHz (like Fig. 8)
  const numBands = 180;
  const fMin = 100;
  const fMax = 20000;
  for (let b = 0; b < numBands; b++) {
    const freq = fMin * Math.pow(fMax / fMin, b / (numBands - 1));
    const omega = (2 * Math.PI * freq) / fs;

    let real = 0;
    let imag = 0;
    for (let n = 0; n < fftSize; n++) {
      const angle = omega * n;
      real += windowed[n] * Math.cos(angle);
      imag -= windowed[n] * Math.sin(angle);
    }
    const mag = Math.sqrt(real * real + imag * imag) / (fftSize / 2);
    const magDb = 20 * Math.log10(Math.max(1e-5, mag));

    freqArray.push(freq);
    magDbArray.push(magDb);
  }

  return {
    durationSeconds: duration,
    sampleRate: fs,
    totalSamples,
    computeTimeMs,
    samplesPerSecond: (totalSamples / computeTimeMs) * 1000,
    timeWindowStart: 0.95,
    timeWindowEnd: 1.00,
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
    paperMseReported: 4.1e-4,
    paperMaeDbReported: 1.62,
  };
}
