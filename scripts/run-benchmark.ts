/**
 * M1.10 Automated DSP Benchmark & Validation Report CLI (`npm run benchmark:dsp`)
 *
 * Runs:
 * 1. DAFx24 Section 5 96 kHz protocol via runPaperBenchmark() (strictly separating
 *    paper-reported, locally computed, and pending external reference metrics).
 * 2. Numerical conditioning comparison (raw M0 vs equilibrated M0 across 44.1/48/96 kHz).
 * 3. Frozen-LFO notch & THD summary for both JFET models.
 *
 * Writes compact reproducible JSON report to reports/m1-benchmark-report.json.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { runPaperBenchmark } from '../src/dsp/benchmarkRunner';
import { MXRPhase90WDF } from '../src/dsp/wdfPhase90';
import { computeMatrixConditionMetrics, invertMatrix4x4 } from '../src/dsp/wdfLinearAlgebra';

function round4(x: number): number {
  return Number.isFinite(x) ? Math.round(x * 1e4) / 1e4 : x;
}

function measureThdSummary(jfetModel: 'paper_reference' | 'smooth_musical', amp: number) {
  const fs = 96000;
  const f0 = 1000;
  const wdf = new MXRPhase90WDF({
    profile: 'paper_reference',
    jfetModel,
    sampleRate: fs,
    lfoFrozen: true,
    lfoFrozenPhase: 0.325,
  });
  for (let i = 0; i < 8192; i++) wdf.processSample(amp * Math.sin((2 * Math.PI * f0 * i) / fs));
  const N = 8192;
  const buf = new Float64Array(N);
  for (let i = 0; i < N; i++) buf[i] = wdf.processSample(amp * Math.sin((2 * Math.PI * f0 * (8192 + i)) / fs));

  const harm = (freq: number) => {
    const omega = (2 * Math.PI * freq) / fs;
    let re = 0, im = 0, wSum = 0;
    for (let n = 0; n < N; n++) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
      wSum += w;
      const x = buf[n] * w;
      re += x * Math.cos(omega * n);
      im -= x * Math.sin(omega * n);
    }
    return (2 * Math.sqrt(re * re + im * im)) / wSum;
  };
  const h1 = harm(f0);
  const h2 = harm(f0 * 2);
  const h3 = harm(f0 * 3);
  const h4 = harm(f0 * 4);
  const h5 = harm(f0 * 5);
  const thdPct = (Math.sqrt(h2 * h2 + h3 * h3 + h4 * h4 + h5 * h5) / h1) * 100;
  return {
    jfetModel,
    inputAmpVolts: amp,
    h1Volts: round4(h1),
    h2ToH1Db: round4(20 * Math.log10(Math.max(1e-12, h2 / h1))),
    h3ToH1Db: round4(20 * Math.log10(Math.max(1e-12, h3 / h1))),
    thdPercent: round4(thdPct),
  };
}

function main() {
  const bench = runPaperBenchmark();

  const conditioning = [44100, 48000, 96000].map((fs) => {
    const wdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: fs });
    const insp = wdf.inspectStage2Matrices(2225);
    const rawM = computeMatrixConditionMetrics(insp.M0_raw, invertMatrix4x4(insp.M0_raw));
    const eqM = computeMatrixConditionMetrics(insp.M0_equilibrated, invertMatrix4x4(insp.M0_equilibrated));
    return {
      sampleRate: fs,
      rawM0: {
        cond1: rawM.cond1,
        condInf: rawM.condInf,
        cond2: rawM.cond2,
        residualInf: rawM.inversionResidualInf,
      },
      equilibratedM0: {
        cond1: round4(eqM.cond1),
        condInf: round4(eqM.condInf),
        cond2: round4(eqM.cond2),
        residualInf: eqM.inversionResidualInf,
      },
    };
  });

  const thdSummary = [
    measureThdSummary('paper_reference', 0.05),
    measureThdSummary('paper_reference', 0.25),
    measureThdSummary('paper_reference', 1.0),
    measureThdSummary('smooth_musical', 0.05),
    measureThdSummary('smooth_musical', 0.25),
    measureThdSummary('smooth_musical', 1.0),
  ];

  const report = {
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    paperReportedMetrics: bench.paperReportedMetrics,
    localComputedMetrics: bench.localComputedMetrics,
    externalReferenceComparison: bench.externalReferenceComparison,
    conditioning,
    thdSummary,
  };

  const outPath = 'reports/m1-benchmark-report.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');

  console.log('=== M1 DSP Benchmark Summary ===');
  console.log(
    `96 kHz paper_reference: ${bench.localComputedMetrics.computeTimeMs.toFixed(1)} ms | ` +
      `${Math.round(bench.localComputedMetrics.samplesPerSecond)} samp/s (${bench.localComputedMetrics.realtimeFactor.toFixed(1)}x RT) | ` +
      `V1=${bench.localComputedMetrics.v1MeanAbsoluteVolts.toFixed(4)}V, V2=${bench.localComputedMetrics.v2MeanAbsoluteVolts.toFixed(4)}V, ` +
      `1kHz=${bench.localComputedMetrics.fundamental1kHzDb.toFixed(2)} dBV`
  );
  console.log(`External Reference Comparison: ${bench.externalReferenceComparison.status.toUpperCase()}`);
  for (const c of conditioning) {
    console.log(
      `Conditioning @ ${c.sampleRate} Hz: raw cond_2=${c.rawM0.cond2.toExponential(2)} (res=${c.rawM0.residualInf.toExponential(2)}) -> ` +
        `equilibrated cond_2=${c.equilibratedM0.cond2} (res=${c.equilibratedM0.residualInf.toExponential(2)})`
    );
  }
  for (const t of thdSummary) {
    console.log(
      `THD [${t.jfetModel}, ${t.inputAmpVolts} V @ 1 kHz]: THD=${t.thdPercent}% | H2=${t.h2ToH1Db} dB | H3=${t.h3ToH1Db} dB`
    );
  }
  console.log(`Saved report to ${outPath}`);
}

main();
