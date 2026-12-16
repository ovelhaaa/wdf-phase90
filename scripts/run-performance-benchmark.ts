/**
 * M2.15 Warmed-Up Multi-Repetition Performance Benchmark Suite
 *
 * Reports median, mean, std, IQR, min, and max throughput (kSamples/s & real-time factor)
 * across:
 *   - M1-style object-returning evaluateJfet* vs M2 scalar computeJfetConductance*
 *   - Diagnostics ON vs OFF
 *   - paper_reference vs smooth_musical
 *   - 44.1 / 48 / 96 kHz
 *   - 1 / 2 / 3 / 4 active stages
 *   - Sample-by-sample vs block sizes (64, 128, 256, 512, 1024) in Float64 & Float32
 *
 * Writes reports/m2-performance-report.json.
 * Explicitly avoids extrapolating Node.js V8 numbers to MCU targets (ESP32/STM32/RP2350).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  DEFAULT_2N5952_PARAMS,
  MXRPhase90WDF,
  computeJfetConductancePaperReference,
  computeJfetConductanceSmoothMusical,
  evaluateJfetPaperReference,
  evaluateJfetSmoothMusical,
} from '../src/dsp/wdfPhase90';

interface TimingStats {
  label: string;
  sampleRate: number;
  samplesPerRun: number;
  warmupRuns: number;
  measuredRuns: number;
  medianMs: number;
  meanMs: number;
  stdMs: number;
  iqrMs: number;
  minMs: number;
  maxMs: number;
  medianSamplesPerSec: number;
  medianRealtimeFactor: number;
  checksum: number;
}

function summarizeTimings(
  label: string,
  sampleRate: number,
  samplesPerRun: number,
  warmupRuns: number,
  timesMs: number[],
  checksum: number
): TimingStats {
  const sorted = [...timesMs].sort((a, b) => a - b);
  const n = sorted.length;
  const medianMs = n % 2 === 1 ? sorted[n >> 1] : 0.5 * (sorted[(n >> 1) - 1] + sorted[n >> 1]);
  const meanMs = sorted.reduce((a, b) => a + b, 0) / n;
  const variance = sorted.reduce((a, b) => a + (b - meanMs) * (b - meanMs), 0) / n;
  const stdMs = Math.sqrt(variance);
  const q1 = sorted[Math.floor(n * 0.25)];
  const q3 = sorted[Math.floor(n * 0.75)];
  const iqrMs = q3 - q1;
  const medianSamplesPerSec = (samplesPerRun / Math.max(1e-6, medianMs)) * 1000.0;

  return {
    label,
    sampleRate,
    samplesPerRun,
    warmupRuns,
    measuredRuns: n,
    medianMs: Number(medianMs.toFixed(4)),
    meanMs: Number(meanMs.toFixed(4)),
    stdMs: Number(stdMs.toFixed(4)),
    iqrMs: Number(iqrMs.toFixed(4)),
    minMs: Number(sorted[0].toFixed(4)),
    maxMs: Number(sorted[n - 1].toFixed(4)),
    medianSamplesPerSec: Math.round(medianSamplesPerSec),
    medianRealtimeFactor: Number((medianSamplesPerSec / sampleRate).toFixed(2)),
    checksum: Number(checksum.toFixed(6)),
  };
}

function benchFn(
  label: string,
  sampleRate: number,
  samplesPerRun: number,
  fn: () => number,
  warmupRuns: number = 2,
  measuredRuns: number = 7
): TimingStats {
  let acc = 0;
  for (let w = 0; w < warmupRuns; w++) acc += fn();
  const times: number[] = [];
  for (let r = 0; r < measuredRuns; r++) {
    const t0 = performance.now();
    acc += fn();
    const t1 = performance.now();
    times.push(t1 - t0);
  }
  return summarizeTimings(label, sampleRate, samplesPerRun, warmupRuns, times, acc);
}

export function runPerformanceBenchmarks() {
  const N = 48000; // 1.0 s @ 48 kHz (0.5 s @ 96 kHz) per repetition
  const sig48 = new Float64Array(N);
  const sig48F32 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const v = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 48000);
    sig48[i] = v;
    sig48F32[i] = v;
  }

  // 1. Direct M1-style object-returning JFET vs M2 scalar JFET microbenchmark (4 stages * N = 192,000 calls)
  const jfetCalls = N * 4;
  const { Vp, IS0, lambda } = DEFAULT_2N5952_PARAMS;
  const jfetComparison = [
    benchFn('m1_object_evaluateJfetPaperReference', 48000, jfetCalls, () => {
      let sum = 0;
      for (let i = 0; i < jfetCalls; i++) {
        const vgs = -1.85 + 0.15 * Math.sin(i * 0.001);
        const vds = 0.35 * Math.sin(i * 0.07);
        sum += evaluateJfetPaperReference(vgs, vds, Vp, IS0, lambda).conductance;
      }
      return sum;
    }),
    benchFn('m2_scalar_computeJfetConductancePaperReference', 48000, jfetCalls, () => {
      let sum = 0;
      for (let i = 0; i < jfetCalls; i++) {
        const vgs = -1.85 + 0.15 * Math.sin(i * 0.001);
        const vds = 0.35 * Math.sin(i * 0.07);
        sum += computeJfetConductancePaperReference(vgs, vds, Vp, IS0, lambda);
      }
      return sum;
    }),
    benchFn('m1_object_evaluateJfetSmoothMusical', 48000, jfetCalls, () => {
      let sum = 0;
      for (let i = 0; i < jfetCalls; i++) {
        const vgs = -1.85 + 0.15 * Math.sin(i * 0.001);
        const vds = 0.35 * Math.sin(i * 0.07);
        sum += evaluateJfetSmoothMusical(vgs, vds, Vp, IS0, lambda).conductance;
      }
      return sum;
    }),
    benchFn('m2_scalar_computeJfetConductanceSmoothMusical', 48000, jfetCalls, () => {
      let sum = 0;
      for (let i = 0; i < jfetCalls; i++) {
        const vgs = -1.85 + 0.15 * Math.sin(i * 0.001);
        const vds = 0.35 * Math.sin(i * 0.07);
        sum += computeJfetConductanceSmoothMusical(vgs, vds, Vp, IS0, lambda);
      }
      return sum;
    }),
  ];

  // 2. Full WDF engine matrix: diagnostics ON/OFF, paper_reference vs smooth_musical, sample rates
  const engineMatrix: TimingStats[] = [];
  const outBuf = new Float64Array(N);

  for (const fs of [44100, 48000, 96000]) {
    for (const jfetModel of ['paper_reference', 'smooth_musical'] as const) {
      for (const diagnosticsEnabled of [true, false]) {
        const wdf = new MXRPhase90WDF({
          profile: 'paper_reference',
          jfetModel,
          sampleRate: fs,
          diagnosticsEnabled,
        });
        engineMatrix.push(
          benchFn(
            `wdf_${jfetModel}_fs${fs}_diag${diagnosticsEnabled ? 'ON' : 'OFF'}`,
            fs,
            N,
            () => {
              wdf.reset(true);
              wdf.processBlockF64(sig48, outBuf);
              return outBuf[N - 1];
            }
          )
        );
      }
    }
  }

  // 3. Active stage scaling (1..4 stages @ 48 kHz, diagnostics OFF)
  const stageScaling: TimingStats[] = [];
  for (const stages of [1, 2, 3, 4]) {
    const wdf = new MXRPhase90WDF({
      profile: 'paper_reference',
      sampleRate: 48000,
      activeStages: stages,
      diagnosticsEnabled: false,
    });
    stageScaling.push(
      benchFn(`wdf_stages_${stages}_fs48000_diagOFF`, 48000, N, () => {
        wdf.reset(true);
        wdf.processBlockF64(sig48, outBuf);
        return outBuf[N - 1];
      })
    );
  }

  // 4. Sample-by-sample vs Block sizes (64, 128, 256, 512, 1024) in Float64 & Float32
  const blockSizeMatrix: TimingStats[] = [];
  const wdfBlock = new MXRPhase90WDF({
    profile: 'paper_reference',
    sampleRate: 48000,
    diagnosticsEnabled: false,
  });

  blockSizeMatrix.push(
    benchFn('sample_by_sample_f64', 48000, N, () => {
      wdfBlock.reset(true);
      let last = 0;
      for (let i = 0; i < N; i++) last = wdfBlock.processSample(sig48[i]);
      return last;
    })
  );

  for (const bs of [64, 128, 256, 512, 1024]) {
    const inChunk64 = new Float64Array(bs);
    const outChunk64 = new Float64Array(bs);
    blockSizeMatrix.push(
      benchFn(`processBlockF64_bs${bs}`, 48000, N, () => {
        wdfBlock.reset(true);
        let acc = 0;
        for (let off = 0; off + bs <= N; off += bs) {
          inChunk64.set(sig48.subarray(off, off + bs));
          wdfBlock.processBlockF64(inChunk64, outChunk64);
          acc += outChunk64[bs - 1];
        }
        return acc;
      })
    );

    const inChunk32 = new Float32Array(bs);
    const outChunk32 = new Float32Array(bs);
    blockSizeMatrix.push(
      benchFn(`processBlockF32_bs${bs}`, 48000, N, () => {
        wdfBlock.reset(true);
        let acc = 0;
        for (let off = 0; off + bs <= N; off += bs) {
          inChunk32.set(sig48F32.subarray(off, off + bs));
          wdfBlock.processBlockF32(inChunk32, outChunk32);
          acc += outChunk32[bs - 1];
        }
        return acc;
      })
    );
  }

  const m1PaperMicro = jfetComparison[0];
  const m2PaperMicro = jfetComparison[1];
  const paperRef96DiagOff = engineMatrix.find((x) => x.label === 'wdf_paper_reference_fs96000_diagOFF');
  const paperRef96DiagOn = engineMatrix.find((x) => x.label === 'wdf_paper_reference_fs96000_diagON');

  const report = {
    schemaVersion: '2.0.0',
    generatedAt: new Date().toISOString(),
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    methodology:
      'Warmed-up multi-repetition benchmarks (2 warmup runs + 7 measured runs per case). Reports median, mean, std, IQR, min, max. Node.js/V8 throughput reflects JIT-compiled JS on host x86_64/ARM64 CPU and MUST NOT be extrapolated linearly to embedded MCUs (ESP32-P4/S3, STM32H743, RP2350).',
    highlights: {
      jfetScalarSpeedupFactor: Number(
        (m1PaperMicro.medianMs / Math.max(1e-6, m2PaperMicro.medianMs)).toFixed(2)
      ),
      wdf96kDiagOnRealtimeFactor: paperRef96DiagOn?.medianRealtimeFactor ?? null,
      wdf96kDiagOffRealtimeFactor: paperRef96DiagOff?.medianRealtimeFactor ?? null,
      diagOffSpeedupFactor:
        paperRef96DiagOn && paperRef96DiagOff
          ? Number((paperRef96DiagOn.medianMs / Math.max(1e-6, paperRef96DiagOff.medianMs)).toFixed(2))
          : null,
      m1VsM2ComparisonNote:
        'M1 report measured single-shot cold 96 kHz run with diagnostics ON (~787 kS/s, 8.2x RT). M2 eliminates per-sample JFET object creation, uses internal numeric dispatch IDs, and measures warmed-up multi-repetition medians with diagnostics ON and OFF separately.',
    },
    jfetComparison,
    engineMatrix,
    stageScaling,
    blockSizeMatrix,
  };

  const outPath = 'reports/m2-performance-report.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rep = runPerformanceBenchmarks();
  console.log('=== M2 Warmed-Up Performance Benchmark Summary ===');
  console.log('Highlights:', rep.highlights);
  for (const row of rep.engineMatrix) {
    console.log(
      `- ${row.label.padEnd(40)} median=${row.medianMs.toFixed(2)}ms (IQR=${row.iqrMs.toFixed(2)}ms) | ${row.medianSamplesPerSec} S/s (${row.medianRealtimeFactor}x RT)`
    );
  }
  console.log('Saved reports/m2-performance-report.json');
}
