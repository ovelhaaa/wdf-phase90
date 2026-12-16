/**
 * M1.2 Reproducible DSP Baseline Capture Script
 *
 * Executes a deterministic battery of audio, circuit-bias, frequency-response,
 * modulation, stage-cascade, feedback, and performance tests against MXRPhase90WDF
 * at 44100 Hz, 48000 Hz, and 96000 Hz, storing compact JSON results.
 *
 * Usage:
 *   npx tsx scripts/capture-baseline.ts --output baselines/m1-baseline-pre-fix.json --label pre-fix
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { MXRPhase90WDF } from '../src/dsp/wdfPhase90';

// Deterministic Mulberry32 PRNG (fixed seed for reproducible noise tests)
function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round6(x: number): number {
  if (!Number.isFinite(x)) return x;
  return Math.round(x * 1e6) / 1e6;
}

function computeStats(samples: Float64Array) {
  let sum = 0;
  let sumSq = 0;
  let peakPos = -Infinity;
  let peakNeg = Infinity;
  let nonFiniteCount = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) {
      nonFiniteCount++;
      continue;
    }
    sum += v;
    sumSq += v * v;
    if (v > peakPos) peakPos = v;
    if (v < peakNeg) peakNeg = v;
  }
  const n = Math.max(1, samples.length - nonFiniteCount);
  const mean = sum / n;
  const rms = Math.sqrt(sumSq / n);
  return {
    mean: round6(mean),
    rms: round6(rms),
    peakPos: round6(peakPos),
    peakNeg: round6(peakNeg),
    peakAbs: round6(Math.max(Math.abs(peakPos), Math.abs(peakNeg))),
    nonFiniteCount,
  };
}

function goertzelMagPhase(samples: Float64Array, freqHz: number, fs: number) {
  // Hann-windowed single-frequency DFT with exact coherent-gain normalization
  const N = samples.length;
  const omega = (2 * Math.PI * freqHz) / fs;
  let re = 0;
  let im = 0;
  let wSum = 0;
  for (let n = 0; n < N; n++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
    wSum += w;
    const x = samples[n] * w;
    const angle = omega * n;
    re += x * Math.cos(angle);
    im -= x * Math.sin(angle);
  }
  const mag = (2 * Math.sqrt(re * re + im * im)) / wSum;
  const phaseDeg = (Math.atan2(im, re) * 180) / Math.PI;
  return { mag, magDb: 20 * Math.log10(Math.max(1e-12, mag)), phaseDeg };
}

function makeInstance(fs: number, overrides: Record<string, unknown> = {}) {
  const wdf = new MXRPhase90WDF({
    sampleRate: fs,
    speedHz: 2.0,
    lfoOffset: 3.25,
    lfoAmplitude: 0.15,
    lfoDutyCycle: 0.65,
    feedbackEnabled: false,
    activeStages: 4,
    lfoShape: 'pure_triangle',
    jfetMatchingSpread: 0.0,
    analogWarmth: false,
    ...overrides,
  });
  return wdf;
}

function freezeLfo(wdf: MXRPhase90WDF, phase = 0.325) {
  // Freeze LFO deterministically for both pre-fix and post-fix instances
  const anyWdf = wdf as unknown as {
    setLfoFrozen?: (frozen: boolean, p?: number) => void;
    speedHz: number;
    lfoPhase?: number;
  };
  if (typeof anyWdf.setLfoFrozen === 'function') {
    anyWdf.setLfoFrozen(true, phase);
  } else {
    // Pre-fix fallback: directly zero speedHz and pin lfoPhase
    anyWdf.speedHz = 0;
    (anyWdf as Record<string, unknown>).lfoPhase = phase;
  }
}

function runSuiteForSampleRate(fs: number, prngSeed: number) {
  // 1. Silence & DC operating point
  const silenceWdf = makeInstance(fs);
  freezeLfo(silenceWdf, 0.325);
  const silenceN = Math.floor(fs * 0.25);
  const silenceOut = new Float64Array(silenceN);
  for (let i = 0; i < silenceN; i++) {
    silenceOut[i] = silenceWdf.processSample(0);
  }
  const silenceDiag = {
    v1: round6(silenceWdf.lastDiagnostics.v1),
    v2: round6(silenceWdf.lastDiagnostics.v2),
    vout: round6(silenceWdf.lastDiagnostics.vout),
    vLfo: round6(silenceWdf.lastDiagnostics.vLfo),
    vgs: round6(silenceWdf.lastDiagnostics.vgs),
    rJfet: silenceWdf.lastDiagnostics.rJfet.map(round6),
    vds: silenceWdf.lastDiagnostics.vds.map(round6),
    breakFreqs: silenceWdf.lastDiagnostics.breakFreqs.map(round6),
  };

  // 2. Impulse response
  const impWdf = makeInstance(fs);
  freezeLfo(impWdf, 0.325);
  const impN = 4096;
  const impOut = new Float64Array(impN);
  for (let i = 0; i < impN; i++) {
    impOut[i] = impWdf.processSample(i === 0 ? 1.0 : 0.0);
  }
  const impHead = Array.from(impOut.slice(0, 16), round6);
  const impTailStats = computeStats(impOut.slice(impN - 512));

  // 3. Step response (0.5 V DC step)
  const stepWdf = makeInstance(fs);
  freezeLfo(stepWdf, 0.325);
  const stepN = Math.floor(fs * 0.5);
  const stepOut = new Float64Array(stepN);
  for (let i = 0; i < stepN; i++) {
    stepOut[i] = stepWdf.processSample(0.5);
  }
  const stepTailStats = computeStats(stepOut.slice(Math.floor(stepN * 0.8)));

  // 4. Multi-frequency & multi-amplitude sines (frozen LFO at center phase 0.325 -> tri = 0 -> VLFO = 3.25V)
  const sineCases = [
    { freqHz: 100, amp: 0.25 },
    { freqHz: 440, amp: 0.25 },
    { freqHz: 1000, amp: 0.05 },
    { freqHz: 1000, amp: 0.25 },
    { freqHz: 1000, amp: 1.0 },
    { freqHz: 4000, amp: 0.25 },
  ];
  const sineResults = sineCases.map(({ freqHz, amp }) => {
    const w = makeInstance(fs);
    freezeLfo(w, 0.325);
    const warmupN = Math.floor(fs * 0.15);
    const evalN = 8192;
    for (let i = 0; i < warmupN; i++) {
      w.processSample(amp * Math.sin((2 * Math.PI * freqHz * i) / fs));
    }
    const buf = new Float64Array(evalN);
    const v1Buf = new Float64Array(evalN);
    for (let i = 0; i < evalN; i++) {
      const k = warmupN + i;
      buf[i] = w.processSample(amp * Math.sin((2 * Math.PI * freqHz * k) / fs));
      v1Buf[i] = w.lastDiagnostics.v1;
    }
    const h1 = goertzelMagPhase(buf, freqHz, fs);
    const h2 = goertzelMagPhase(buf, freqHz * 2, fs);
    const h3 = goertzelMagPhase(buf, freqHz * 3, fs);
    const v1H1 = goertzelMagPhase(v1Buf, freqHz, fs);
    return {
      freqHz,
      amp,
      stats: computeStats(buf),
      v1FundamentalAmp: round6(v1H1.mag),
      h1Amp: round6(h1.mag),
      h1Db: round6(h1.magDb),
      h2ToH1Db: round6(20 * Math.log10(Math.max(1e-12, h2.mag / Math.max(1e-12, h1.mag)))),
      h3ToH1Db: round6(20 * Math.log10(Math.max(1e-12, h3.mag / Math.max(1e-12, h1.mag)))),
    };
  });

  // 4b. Input buffer C1 high-pass check (10 Hz vs 1000 Hz at V1)
  const c1Check = [10, 33.16, 100, 1000].map((freqHz) => {
    const w = makeInstance(fs);
    freezeLfo(w, 0.325);
    const settleN = Math.floor(fs * 0.4);
    const evalN = Math.floor(fs * 0.4);
    for (let i = 0; i < settleN; i++) {
      w.processSample(0.2 * Math.sin((2 * Math.PI * freqHz * i) / fs));
    }
    const v1Buf = new Float64Array(evalN);
    for (let i = 0; i < evalN; i++) {
      const k = settleN + i;
      w.processSample(0.2 * Math.sin((2 * Math.PI * freqHz * k) / fs));
      v1Buf[i] = w.lastDiagnostics.v1;
    }
    const h1 = goertzelMagPhase(v1Buf, freqHz, fs);
    return {
      freqHz,
      v1GainLinear: round6(h1.mag / 0.2),
      v1GainDb: round6(20 * Math.log10(Math.max(1e-12, h1.mag / 0.2))),
    };
  });

  // 5. Deterministic PRNG white noise
  const rng = createMulberry32(prngSeed);
  const noiseWdf = makeInstance(fs);
  freezeLfo(noiseWdf, 0.325);
  const noiseN = 16384;
  const noiseOut = new Float64Array(noiseN);
  for (let i = 0; i < noiseN; i++) {
    const x = (rng() * 2 - 1) * 0.25;
    noiseOut[i] = noiseWdf.processSample(x);
  }
  const noiseStats = computeStats(noiseOut);

  // 6. Frequency response with frozen LFO (impulse-derived FFT/DFT across 48 log-spaced freqs)
  const frWdf = makeInstance(fs);
  freezeLfo(frWdf, 0.325);
  const irLen = 8192;
  const irAmp = 0.01; // small-signal linear probing
  const irBuf = new Float64Array(irLen);
  for (let i = 0; i < irLen; i++) {
    irBuf[i] = frWdf.processSample(i === 0 ? irAmp : 0) / irAmp;
  }
  const frPoints: Array<{ freqHz: number; magDb: number; phaseDeg: number }> = [];
  const numFr = 48;
  for (let b = 0; b < numFr; b++) {
    const freqHz = 20 * Math.pow(20000 / 20, b / (numFr - 1));
    if (freqHz >= fs * 0.48) continue;
    const omega = (2 * Math.PI * freqHz) / fs;
    let re = 0;
    let im = 0;
    for (let n = 0; n < irLen; n++) {
      const a = omega * n;
      re += irBuf[n] * Math.cos(a);
      im -= irBuf[n] * Math.sin(a);
    }
    const mag = Math.sqrt(re * re + im * im);
    frPoints.push({
      freqHz: round6(freqHz),
      magDb: round6(20 * Math.log10(Math.max(1e-12, mag))),
      phaseDeg: round6((Math.atan2(im, re) * 180) / Math.PI),
    });
  }
  // Detect local minima (notches) in FR
  const notches: Array<{ freqHz: number; magDb: number }> = [];
  for (let i = 1; i < frPoints.length - 1; i++) {
    if (
      frPoints[i].magDb < frPoints[i - 1].magDb &&
      frPoints[i].magDb < frPoints[i + 1].magDb &&
      frPoints[i].magDb < -6
    ) {
      notches.push({ freqHz: frPoints[i].freqHz, magDb: frPoints[i].magDb });
    }
  }

  // 7. Modulated processing (LFO active at 2 Hz, 1 kHz 1 V sine, 1.0 s)
  const modWdf = makeInstance(fs, { speedHz: 2.0 });
  const modN = fs;
  const modTailStart = Math.floor(0.95 * fs);
  const modTail = new Float64Array(modN - modTailStart);
  let minVLfo = Infinity;
  let maxVLfo = -Infinity;
  let minR = Infinity;
  let maxR = -Infinity;
  const t0 = performance.now();
  for (let k = 0; k < modN; k++) {
    const vin = Math.sin((2 * Math.PI * 1000 * k) / fs);
    const y = modWdf.processSample(vin);
    if (k >= modTailStart) {
      modTail[k - modTailStart] = y;
    }
    const vLfo = modWdf.lastDiagnostics.vLfo;
    const r0 = modWdf.lastDiagnostics.rJfet[0];
    if (vLfo < minVLfo) minVLfo = vLfo;
    if (vLfo > maxVLfo) maxVLfo = vLfo;
    if (r0 < minR) minR = r0;
    if (r0 > maxR) maxR = r0;
  }
  const computeMs = performance.now() - t0;

  // 8. Feedback behavior (Block Logo musical mode vs Script Logo)
  const fbWdf = makeInstance(fs, { feedbackEnabled: true });
  freezeLfo(fbWdf, 0.325);
  const fbBuf = new Float64Array(8192);
  for (let i = 0; i < fbBuf.length; i++) {
    fbBuf[i] = fbWdf.processSample(0.25 * Math.sin((2 * Math.PI * 1000 * i) / fs));
  }

  // 9. Stage count sweep (1..4 stages) at silence + 1 kHz
  const stageSweep = [1, 2, 3, 4].map((stages) => {
    const sw = makeInstance(fs, { activeStages: stages });
    freezeLfo(sw, 0.325);
    for (let i = 0; i < 2048; i++) sw.processSample(0);
    const v1Rest = round6(sw.lastDiagnostics.v1);
    const v2Rest = round6(sw.lastDiagnostics.v2);
    const buf = new Float64Array(4096);
    for (let i = 0; i < buf.length; i++) {
      buf[i] = sw.processSample(0.25 * Math.sin((2 * Math.PI * 1000 * i) / fs));
    }
    return {
      activeStages: stages,
      v1Rest,
      v2Rest,
      sine1kStats: computeStats(buf),
    };
  });

  return {
    sampleRate: fs,
    silence: {
      stats: computeStats(silenceOut),
      diagnostics: silenceDiag,
    },
    impulse: {
      stats: computeStats(impOut),
      first16Samples: impHead,
      tail512Stats: impTailStats,
    },
    step05V: {
      fullStats: computeStats(stepOut),
      tail20PctStats: stepTailStats,
    },
    sines: sineResults,
    c1InputBufferCheck: c1Check,
    deterministicNoise: {
      seed: prngSeed,
      length: noiseN,
      stats: noiseStats,
    },
    frozenLfoFrequencyResponse: {
      lfoPhase: 0.325,
      rJfet0: round6(frWdf.lastDiagnostics.rJfet[0]),
      theoreticalBreakFreqHz: round6(frWdf.lastDiagnostics.breakFreqs[0]),
      detectedNotches: notches,
      points: frPoints,
    },
    modulated1kHz1V: {
      durationSec: 1.0,
      tail50msStats: computeStats(modTail),
      vLfoRange: [round6(minVLfo), round6(maxVLfo)],
      rJfet0Range: [round6(minR), round6(maxR)],
      computeTimeMs: round6(computeMs),
      samplesPerSecond: Math.round((modN / Math.max(0.001, computeMs)) * 1000),
    },
    feedback1kHz025V: {
      stats: computeStats(fbBuf),
      v2End: round6(fbWdf.lastDiagnostics.v2),
    },
    stageSweep,
  };
}

function main() {
  const args = process.argv.slice(2);
  let outputPath = 'baselines/m1-baseline-pre-fix.json';
  let label = 'pre-fix';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--output' && args[i + 1]) outputPath = args[++i];
    if (args[i] === '--label' && args[i + 1]) label = args[++i];
  }

  const prngSeed = 0x50483930; // "PH90"
  const sampleRates = [44100, 48000, 96000];
  const results = sampleRates.map((fs) => runSuiteForSampleRate(fs, prngSeed));

  const payload = {
    schemaVersion: '1.0.0',
    label,
    capturedAt: new Date().toISOString(),
    nodeVersion: process.version,
    prng: { algorithm: 'mulberry32', seed: prngSeed },
    baseConfig: {
      speedHz: 2.0,
      lfoOffset: 3.25,
      lfoAmplitude: 0.15,
      lfoDutyCycle: 0.65,
      feedbackEnabled: false,
      activeStages: 4,
      lfoShape: 'pure_triangle',
      jfetMatchingSpread: 0.0,
      analogWarmth: false,
    },
    initialConditions: 'Default MXRPhase90WDF constructor (2000-sample warmup at vin=0)',
    sampleRates,
    results,
  };

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(payload, null, 2) + '\n', 'utf-8');

  // Compact stdout summary
  console.log(`Baseline [${label}] written to ${outputPath}`);
  for (const r of results) {
    console.log(
      `  fs=${r.sampleRate} Hz | V1_rest=${r.silence.diagnostics.v1} V | V2_rest=${r.silence.diagnostics.v2} V | ` +
        `vds0=${r.silence.diagnostics.vds[0]} V | C1(10Hz/1kHz)=${r.c1InputBufferCheck[0].v1GainDb}/${r.c1InputBufferCheck[3].v1GainDb} dB | ` +
        `notches=${r.frozenLfoFrequencyResponse.detectedNotches.map((n) => `${n.freqHz}Hz(${n.magDb}dB)`).join(', ')} | ` +
        `perf=${r.modulated1kHz1V.samplesPerSecond} samp/s`
    );
  }
}

main();
