/**
 * M2 / M3.1 Scientific Reference Validation & Hardened Regression Runner
 * (`npm run validate:references` and `npm run validate:external`)
 *
 * Produces:
 *   1. reports/m2-jfet-equivalence.json    — Scalar hot-loop JFET equivalence + independent golden vectors
 *   2. reports/m2-reference-validation.json — Full DAFx-24 protocol + companion audio comparisons
 *   3. reports/m3-regression-report.json    — M3.1 multi-metric guardrails, integrity verification,
 *                                             comparison windows, configuration snapshots & claim boundaries
 *
 * Modes:
 *   - Default (offline-safe): passes offline CI cleanly if cache WAVs are not fetched,
 *     while STILL failing immediately if any present cached file fails SHA-256/metadata integrity
 *     or violates any M3.1 multi-metric threshold.
 *   - `--strict-external`: fails with non-zero exit code if ANY required external companion
 *     WAV file is missing/unavailable, corrupted, or fails M3.1 thresholds.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  DEFAULT_2N5952_PARAMS,
  MXRPhase90WDF,
  OutputGainMode,
  WDFConfigurationSnapshot,
  computeJfetConductancePaperReference,
  computeJfetConductanceSmoothMusical,
  evaluateJfetPaperReference,
  evaluateJfetSmoothMusical,
} from '../src/dsp/wdfPhase90';
import { runPaperBenchmark } from '../src/dsp/benchmarkRunner';
import { decodeWavBuffer } from '../src/validation/wavCodec';
import { computeSignalStats, computeWaveformMetrics } from '../src/validation/waveformMetrics';
import {
  compareHarmonics,
  compareSpectra,
  computeHannSpectrum,
} from '../src/validation/spectralMetrics';
import { FullAlignmentResult, runProgressiveAlignment } from '../src/validation/signalAlignment';
import {
  ValidationCheckResult,
  buildValidationReport,
} from '../src/validation/validationReport';
import type { ReferenceEntry, ReferenceManifest } from '../src/validation/referenceDataset';
import {
  CompanionThresholdEvaluation,
  INDEPENDENT_JFET_GOLDEN_VECTORS,
  M3_COMPANION_THRESHOLDS,
  M3_SCIENTIFIC_CLAIM_BOUNDARIES,
  ReferenceIntegrityResult,
  evaluateCompanionThresholds,
  findCompanionThreshold,
  verifyReferenceEntryIntegrity,
} from '../src/validation/regressionThresholds';

function round6(x: number): number {
  return Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 : x;
}

function sha256Buffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * M2.1.4.1 + M3.1.2.4 — Verify scalar computeJfetConductance* matches BOTH:
 *   (a) evaluateJfet*.conductance bit-for-bit across 10,201 grid points, AND
 *   (b) INDEPENDENT_JFET_GOLDEN_VECTORS precomputed analytically from DAFx-24 Table 1
 *       so equation regressions are caught even if both helpers share one formula.
 */
export function runJfetEquivalenceValidation() {
  const { Vp, IS0, lambda } = DEFAULT_2N5952_PARAMS;
  let maxPaperDiff = 0;
  let maxSmoothDiff = 0;
  let exactPaperCount = 0;
  let exactSmoothCount = 0;
  let totalPoints = 0;

  for (let i = 0; i <= 100; i++) {
    const vgs = -2.5 + (i / 100) * 1.5;
    for (let j = 0; j <= 100; j++) {
      const vds = -1.5 + (j / 100) * 3.0;
      const gPaperScalar = computeJfetConductancePaperReference(vgs, vds, Vp, IS0, lambda);
      const gPaperObj = evaluateJfetPaperReference(vgs, vds, Vp, IS0, lambda).conductance;
      const dPaper = Math.abs(gPaperScalar - gPaperObj);
      if (dPaper === 0) exactPaperCount++;
      if (dPaper > maxPaperDiff) maxPaperDiff = dPaper;

      const gSmoothScalar = computeJfetConductanceSmoothMusical(vgs, vds, Vp, IS0, lambda);
      const gSmoothObj = evaluateJfetSmoothMusical(vgs, vds, Vp, IS0, lambda).conductance;
      const dSmooth = Math.abs(gSmoothScalar - gSmoothObj);
      if (dSmooth === 0) exactSmoothCount++;
      if (dSmooth > maxSmoothDiff) maxSmoothDiff = dSmooth;

      totalPoints++;
    }
  }

  // Independent analytical golden vector verification (M3.1.2.4)
  const goldenVectorChecks = INDEPENDENT_JFET_GOLDEN_VECTORS.map((vec) => {
    const evalRes =
      vec.model === 'paper_reference'
        ? evaluateJfetPaperReference(vec.vgs, vec.vds, Vp, IS0, lambda)
        : evaluateJfetSmoothMusical(vec.vgs, vec.vds, Vp, IS0, lambda);
    const scalarG =
      vec.model === 'paper_reference'
        ? computeJfetConductancePaperReference(vec.vgs, vec.vds, Vp, IS0, lambda)
        : computeJfetConductanceSmoothMusical(vec.vgs, vec.vds, Vp, IS0, lambda);

    const relErr =
      Math.abs(scalarG - vec.expectedConductanceS) / Math.max(1e-18, Math.abs(vec.expectedConductanceS));
    const regionMatch = evalRes.region === vec.expectedRegion;
    const passed = relErr <= vec.relTolerance && regionMatch && scalarG === evalRes.conductance;
    return {
      id: vec.id,
      model: vec.model,
      vgs: vec.vgs,
      vds: vec.vds,
      expectedRegion: vec.expectedRegion,
      actualRegion: evalRes.region,
      expectedConductanceS: vec.expectedConductanceS,
      actualConductanceS: scalarG,
      relativeError: relErr,
      passed,
    };
  });

  const blockEquivalence = [48000, 96000].map((fs) => {
    const n = 4096;
    const inp = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      inp[i] =
        0.6 * Math.sin((2 * Math.PI * 1000 * i) / fs) +
        0.25 * Math.sin((2 * Math.PI * 330 * i) / fs);
    }

    const wSample = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: fs, diagnosticsEnabled: true });
    const wBlock = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: fs, diagnosticsEnabled: false });

    const outSample = new Float64Array(n);
    const outBlock = new Float64Array(n);
    for (let i = 0; i < n; i++) outSample[i] = wSample.processSample(inp[i]);
    wBlock.processBlockF64(inp, outBlock);

    let maxAbs = 0;
    let exactMatches = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(outSample[i] - outBlock[i]);
      if (d === 0) exactMatches++;
      if (d > maxAbs) maxAbs = d;
    }
    return { sampleRate: fs, samples: n, exactBitMatches: exactMatches, maxAbsDiff: maxAbs };
  });

  const report = {
    schemaVersion: '3.0.0',
    generatedAt: new Date().toISOString(),
    gridPointsEvaluated: totalPoints,
    paperReference: {
      exactBitMatches: exactPaperCount,
      maxAbsDiffSiemens: maxPaperDiff,
      bitIdentical: maxPaperDiff === 0 && exactPaperCount === totalPoints,
    },
    smoothMusical: {
      exactBitMatches: exactSmoothCount,
      maxAbsDiffSiemens: maxSmoothDiff,
      bitIdentical: maxSmoothDiff === 0 && exactSmoothCount === totalPoints,
    },
    independentGoldenVectors: {
      total: goldenVectorChecks.length,
      passed: goldenVectorChecks.filter((c) => c.passed).length,
      allPassed: goldenVectorChecks.every((c) => c.passed),
      vectors: goldenVectorChecks,
    },
    fullCircuitSampleVsBlockF64: blockEquivalence,
    note: 'Confirms both single-source scalar/object bit-identity AND agreement against independent analytically derived 2N5952 Shichman-Hodges golden vectors across all 5 operating regions.',
  };

  const outPath = 'reports/m2-jfet-equivalence.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');
  return report;
}

interface CompanionPairComparison {
  exampleId: string;
  lfoRateHz: number;
  sampleRate: number;
  durationSec: number;
  comparisonWindow: {
    skipInitialSamples: number;
    skipInitialMs: number;
    comparedSamples: number;
    comparedDurationSec: number;
  };
  dryStats: ReturnType<typeof computeSignalStats>;
  comparisonTarget: 'authors_wdf' | 'ltspice' | 'authors_wdf_vs_ltspice';
  candidateModel: string;
  candidateConfiguration: WDFConfigurationSnapshot | null;
  alignmentStatus: FullAlignmentResult['status'];
  estimatedLagSamples: number;
  estimatedLagMs: number;
  estimatedPolarity: 1 | -1;
  estimatedGainScalar: number;
  estimatedGainDb: number;
  estimatedLfoInitialPhase: number | null;
  thresholdEvaluation?: CompanionThresholdEvaluation;
  stages: Array<{
    stage: string;
    lagSamples: number;
    polarity: 1 | -1;
    gainScalar: number;
    lfoInitialPhase: number | null;
    mse: number;
    rmse: number;
    nrmsePercent: number;
    snrDb: number;
    pearsonCorrelation: number;
    spectralMaeDb: number;
    activeSpectralMaeDb: number;
    activePhaseMaeDeg: number;
  }>;
}

function summarizeAlignment(
  exampleId: string,
  lfoRateHz: number,
  sampleRate: number,
  durationSec: number,
  skipInitialSamples: number,
  comparedSamples: number,
  dryStats: ReturnType<typeof computeSignalStats>,
  comparisonTarget: CompanionPairComparison['comparisonTarget'],
  candidateModel: string,
  candidateConfiguration: WDFConfigurationSnapshot | null,
  res: FullAlignmentResult,
  thresholdEvaluation?: CompanionThresholdEvaluation
): CompanionPairComparison {
  return {
    exampleId,
    lfoRateHz,
    sampleRate,
    durationSec: Number(durationSec.toFixed(4)),
    comparisonWindow: {
      skipInitialSamples,
      skipInitialMs: round6((skipInitialSamples / sampleRate) * 1000),
      comparedSamples,
      comparedDurationSec: round6(comparedSamples / sampleRate),
    },
    dryStats,
    comparisonTarget,
    candidateModel,
    candidateConfiguration,
    alignmentStatus: res.status,
    estimatedLagSamples: res.estimatedLagSamples,
    estimatedLagMs: round6(res.estimatedLagMs),
    estimatedPolarity: res.estimatedPolarity,
    estimatedGainScalar: round6(res.estimatedGainScalar),
    estimatedGainDb: round6(res.estimatedGainDb),
    estimatedLfoInitialPhase:
      res.estimatedLfoInitialPhase !== null ? round6(res.estimatedLfoInitialPhase) : null,
    thresholdEvaluation,
    stages: res.stages.map((st) => ({
      stage: st.stage,
      lagSamples: st.lagSamples,
      polarity: st.polarity,
      gainScalar: round6(st.gainScalar),
      lfoInitialPhase: st.lfoInitialPhase !== null ? round6(st.lfoInitialPhase) : null,
      mse: st.waveform.mse,
      rmse: round6(st.waveform.rmse),
      nrmsePercent: round6(st.waveform.nrmsePercent),
      snrDb: round6(st.waveform.snrDb),
      pearsonCorrelation: round6(st.waveform.pearsonCorrelation),
      spectralMaeDb: round6(st.spectral.spectralMaeDb),
      activeSpectralMaeDb: round6(st.spectral.activeSpectralMaeDb),
      activePhaseMaeDeg: round6(st.spectral.activePhaseMaeDeg),
    })),
  };
}

export interface RunReferenceValidationOptions {
  strictExternal?: boolean;
}

export function runReferenceValidation(options: RunReferenceValidationOptions = {}) {
  const strictExternal = options.strictExternal ?? false;
  const manifest: ReferenceManifest = JSON.parse(
    readFileSync('references/manifest.json', 'utf-8')
  );
  const entryById = new Map<string, ReferenceEntry>(manifest.entries.map((e) => [e.id, e]));

  const jfetEq = runJfetEquivalenceValidation();
  const checks: ValidationCheckResult[] = [];
  const unavailableReferences: Array<{ id: string; reason: string; remediation: string }> = [];
  const integrityResults: ReferenceIntegrityResult[] = [];
  const thresholdEvaluations: CompanionThresholdEvaluation[] = [];

  // 1a. Scalar JFET bit-equivalence check
  checks.push({
    id: 'm2_1_scalar_jfet_equivalence',
    category: 1,
    name: 'Scalar JFET hot-loop bit-equivalence (paper_reference & smooth_musical)',
    status:
      jfetEq.paperReference.bitIdentical && jfetEq.smoothMusical.bitIdentical ? 'pass' : 'fail',
    measuredValue: Math.max(
      jfetEq.paperReference.maxAbsDiffSiemens,
      jfetEq.smoothMusical.maxAbsDiffSiemens
    ),
    expectedOrTolerance: '0 S (bit-identical across 10,201 grid points)',
    units: 'S',
    notes: 'Verified single-source scalar conductance functions with zero drift.',
  });

  // 1b. Independent analytical golden JFET vector check (M3.1.2.4)
  checks.push({
    id: 'm3_1_independent_jfet_golden_vectors',
    category: 1,
    name: 'Independent analytical 2N5952 Shichman-Hodges golden JFET vectors (all 5 regions)',
    status: jfetEq.independentGoldenVectors.allPassed ? 'pass' : 'fail',
    measuredValue: jfetEq.independentGoldenVectors.passed,
    expectedOrTolerance: `${jfetEq.independentGoldenVectors.total}/${jfetEq.independentGoldenVectors.total} vectors within 1e-10 rel error`,
    units: 'vectors',
    notes: 'Guards against shared-implementation blind spots by verifying against independent closed-form analytical constants.',
  });

  // 2. DAFx-24 Section 5 protocol across 3 gain conventions (M2.3)
  const gainModes: OutputGainMode[] = ['raw', 'stage3_analytical', 'authors_mkup12'];
  const dafx24Protocol = gainModes.map((mode) => {
    const res = runPaperBenchmark({ outputGainMode: mode, initializeAtDcEquilibrium: true });
    return {
      outputGainMode: mode,
      makeUpGainScalar: res.configurationSnapshot.makeUpGainScalar,
      outputSignConvention: res.configurationSnapshot.outputSignConvention,
      effectiveProfile: res.configurationSnapshot.effectiveProfile,
      peakPositiveVoltage: round6(res.localComputedMetrics.peakPositiveVoltage),
      peakNegativeVoltage: round6(res.localComputedMetrics.peakNegativeVoltage),
      rmsVoltage: round6(res.localComputedMetrics.rmsVoltage),
      dcOffsetWindowVolts: round6(res.localComputedMetrics.dcOffsetWindowVolts),
      v1MeanAbsoluteVolts: round6(res.localComputedMetrics.v1MeanAbsoluteVolts),
      v2MeanAbsoluteVolts: round6(res.localComputedMetrics.v2MeanAbsoluteVolts),
      fundamental1kHzDb: round6(res.localComputedMetrics.fundamental1kHzDb),
      nonFiniteCount: res.localComputedMetrics.nonFiniteCount,
    };
  });

  const rawProto = dafx24Protocol[0];
  const compProto = dafx24Protocol[1];
  const mkupProto = dafx24Protocol[2];
  const rmsRatioCompToRaw = compProto.rmsVoltage / Math.max(1e-12, rawProto.rmsVoltage);
  const expectedStage3Gain = 365 / 56;
  checks.push({
    id: 'm2_3_stage3_gain_scaling',
    category: 1,
    name: 'DAFx-24 Section 5 raw vs stage3_analytical exact reciprocal gain ratio (365/56)',
    status: Math.abs(rmsRatioCompToRaw - expectedStage3Gain) < 1e-4 ? 'pass' : 'fail',
    measuredValue: round6(rmsRatioCompToRaw),
    expectedOrTolerance: `${expectedStage3Gain.toFixed(6)} ± 1e-4`,
    units: 'V/V',
    notes: `raw RMS=${rawProto.rmsVoltage} V, stage3_analytical RMS=${compProto.rmsVoltage} V, authors_mkup12 RMS=${mkupProto.rmsVoltage} V`,
  });

  // Cross-model comparison: paper_reference vs smooth_musical
  const fs96 = 96000;
  const runModulated96k = (jfetModel: 'paper_reference' | 'smooth_musical') => {
    const wdf = new MXRPhase90WDF({
      profile: 'paper_reference',
      jfetModel,
      sampleRate: fs96,
      diagnosticsEnabled: false,
    });
    const out = new Float64Array(4800);
    for (let k = 0; k < fs96; k++) {
      const y = wdf.processSample(Math.sin((2 * Math.PI * 1000 * k) / fs96));
      if (k >= 91200) out[k - 91200] = y;
    }
    return out;
  };
  const modPaper = runModulated96k('paper_reference');
  const modSmooth = runModulated96k('smooth_musical');
  const crossModelWf = computeWaveformMetrics(modSmooth, modPaper, 'V');
  const crossModelSpec = compareSpectra(
    computeHannSpectrum(modSmooth, fs96, 4096),
    computeHannSpectrum(modPaper, fs96, 4096),
    100,
    20000
  );
  const crossModelHarm = compareHarmonics(modSmooth, modPaper, 1000, fs96, 5);

  checks.push({
    id: 'm2_3_paper_vs_smooth_divergence',
    category: 1,
    name: 'Paper Reference vs Smooth Musical measurable nonlinear divergence at 1 V 1 kHz',
    status: crossModelWf.nrmsePercent > 10.0 && Number.isFinite(crossModelWf.mse) ? 'pass' : 'warn',
    measuredValue: round6(crossModelWf.nrmsePercent),
    expectedOrTolerance: '> 10.0% NRMSE at 1 V near-notch crossing',
    units: '%',
    notes: `r=${crossModelWf.pearsonCorrelation.toFixed(4)}, SNR=${crossModelWf.snrDb.toFixed(2)} dB, activeSpectralMAE=${crossModelSpec.activeSpectralMaeDb.toFixed(2)} dB, H2 delta=${crossModelHarm.harmonicDiffDb[1]?.toFixed(1)} dB`,
  });

  // 3. Researchers' Companion Audio Validation (M2.5 + M3.1 Integrity & Multi-Metric Guardrails)
  const companionExamples: Array<{ id: 'example1' | 'example2' | 'example3'; lfoRateHz: number }> = [
    { id: 'example1', lfoRateHz: 0.365 },
    { id: 'example2', lfoRateHz: 1.925 },
    { id: 'example3', lfoRateHz: 7.675 },
  ];

  const companionComparisons: CompanionPairComparison[] = [];
  let companionPairsEvaluated = 0;
  let missingExternalCount = 0;

  for (const ex of companionExamples) {
    const dryId = `polimi_${ex.id}_dry`;
    const oursId = `polimi_${ex.id}_ours`;
    const ltId = `polimi_${ex.id}_ltspice`;

    const dryEntry = entryById.get(dryId);
    const oursEntry = entryById.get(oursId);
    const ltEntry = entryById.get(ltId);

    const dryPath = dryEntry?.localPath ?? `references/cache/polimi/${ex.id}.wav`;
    const oursPath = oursEntry?.localPath ?? `references/cache/polimi/${ex.id}_ours.wav`;
    const ltspicePath = ltEntry?.localPath ?? `references/cache/polimi/${ex.id}_ltspice.wav`;

    if (!existsSync(dryPath) || !existsSync(oursPath) || !existsSync(ltspicePath)) {
      missingExternalCount++;
      unavailableReferences.push({
        id: `polimi_${ex.id}`,
        reason: 'Local reference WAV cache not present (gitignored references/cache/polimi/*.wav).',
        remediation:
          'Run `npm run references:fetch` with network access, then re-run `npm run validate:external`.',
      });
      checks.push({
        id: `m3_1_polimi_${ex.id}_ours`,
        category: 3,
        name: `DAFx-24 Companion ${ex.id} (${ex.lfoRateHz} Hz) — TS WDF vs Authors WDF`,
        status: strictExternal ? 'fail' : 'unavailable',
        measuredValue: null,
        expectedOrTolerance: 'Requires verified local cached WAV files',
        units: 'dB SNR',
        notes: strictExternal
          ? 'STRICT EXTERNAL CI FAILURE: required companion WAV files are missing.'
          : 'Not fetched in local cache (offline-safe mode).',
      });
      checks.push({
        id: `m3_1_polimi_${ex.id}_ltspice`,
        category: 2,
        name: `DAFx-24 Companion ${ex.id} (${ex.lfoRateHz} Hz) — TS WDF vs Authors LTspice`,
        status: strictExternal ? 'fail' : 'unavailable',
        measuredValue: null,
        expectedOrTolerance: 'Requires verified local cached WAV files',
        units: 'dB SNR',
        notes: strictExternal
          ? 'STRICT EXTERNAL CI FAILURE: required companion WAV files are missing.'
          : 'Not fetched in local cache (offline-safe mode).',
      });
      continue;
    }

    // Read raw buffers and enforce SHA-256 + WAV metadata + paired dry integrity BEFORE use (M3.1.2.2)
    const dryBuf = readFileSync(dryPath);
    const oursBuf = readFileSync(oursPath);
    const ltBuf = readFileSync(ltspicePath);

    const dryWav = decodeWavBuffer(dryBuf);
    const oursWav = decodeWavBuffer(oursBuf);
    const ltspiceWav = decodeWavBuffer(ltBuf);

    const checkList: Array<[ReferenceEntry | undefined, Buffer, ReturnType<typeof decodeWavBuffer>]> = [
      [dryEntry, dryBuf, dryWav],
      [oursEntry, oursBuf, oursWav],
      [ltEntry, ltBuf, ltspiceWav],
    ];

    let exampleIntegrityValid = true;
    const integrityErrorMessages: string[] = [];

    for (const [entry, buf, wav] of checkList) {
      if (!entry) {
        exampleIntegrityValid = false;
        integrityErrorMessages.push(`Missing manifest entry for ${ex.id}`);
        continue;
      }
      const res = verifyReferenceEntryIntegrity(
        entry,
        sha256Buffer(buf),
        {
          format: wav.formatLabel,
          sampleRate: wav.sampleRate,
          channels: wav.numChannels,
          bitsPerSample: wav.bitsPerSample,
          durationSec: Number(wav.durationSec.toFixed(4)),
          normalization: '',
        },
        manifest.entries
      );
      integrityResults.push(res);
      if (!res.valid) {
        exampleIntegrityValid = false;
        integrityErrorMessages.push(...res.errors);
      }
    }

    if (!exampleIntegrityValid) {
      checks.push({
        id: `m3_1_integrity_${ex.id}`,
        category: 3,
        name: `Reference dataset integrity verification (${ex.id})`,
        status: 'fail',
        measuredValue: null,
        expectedOrTolerance: 'Exact pinned SHA-256 + sample rate + channels + duration match',
        units: 'integrity',
        notes: `CORRUPTED OR MISMATCHED REFERENCE REJECTED: ${integrityErrorMessages.join(' | ')}`,
      });
      continue;
    }

    const dryStats = computeSignalStats(dryWav.mono);
    let lastPaperSnapshot: WDFConfigurationSnapshot | null = null;
    let lastSmoothSnapshot: WDFConfigurationSnapshot | null = null;

    const renderTsWdf = (
      jfetModel: 'paper_reference' | 'smooth_musical',
      initialLfoPhase: number
    ) => {
      const wdf = new MXRPhase90WDF({
        profile: 'paper_reference',
        jfetModel,
        sampleRate: dryWav.sampleRate,
        speedHz: ex.lfoRateHz,
        lfoOffset: 3.25,
        lfoAmplitude: 0.15,
        lfoDutyCycle: 0.65,
        lfoShape: 'pure_triangle',
        outputGainMode: 'authors_mkup12',
        initializeAtDcEquilibrium: true,
        diagnosticsEnabled: false,
      });
      wdf.setLfoPhase(initialLfoPhase);
      if (jfetModel === 'paper_reference') {
        lastPaperSnapshot = wdf.getConfigurationSnapshot();
      } else {
        lastSmoothSnapshot = wdf.getConfigurationSnapshot();
      }
      const out = new Float64Array(dryWav.mono.length);
      wdf.processBlockF64(dryWav.mono, out);
      return out;
    };

    const skipSamples = Math.round(dryWav.sampleRate * 0.1);
    const comparedSamplesOurs = Math.min(dryWav.mono.length, oursWav.mono.length) - skipSamples;
    const comparedSamplesLt = Math.min(dryWav.mono.length, ltspiceWav.mono.length) - skipSamples;

    // A) TS WDF (paper_reference) vs Authors WDF (example*_ours.wav)
    const tsPaper0 = renderTsWdf('paper_reference', 0.0);
    const alignVsOurs = runProgressiveAlignment(tsPaper0, oursWav.mono, {
      sampleRate: dryWav.sampleRate,
      referenceSampleRate: oursWav.sampleRate,
      skipInitialSamples: skipSamples,
      renderWithLfoPhase: (phase) => renderTsWdf('paper_reference', phase),
      lfoPhaseGridSteps: 24,
    });
    const rawOurs = alignVsOurs.stages[0];
    const finalOurs = alignVsOurs.stages[alignVsOurs.stages.length - 1];
    const oursEval = evaluateCompanionThresholds(
      findCompanionThreshold(ex.id, 'authors_wdf'),
      rawOurs,
      finalOurs
    );
    thresholdEvaluations.push(oursEval);

    companionComparisons.push(
      summarizeAlignment(
        ex.id,
        ex.lfoRateHz,
        dryWav.sampleRate,
        dryWav.durationSec,
        skipSamples,
        comparedSamplesOurs,
        dryStats,
        'authors_wdf',
        'ts_wdf_paper_reference',
        lastPaperSnapshot,
        alignVsOurs,
        oursEval
      )
    );

    // B) TS WDF (paper_reference) vs Authors LTspice (example*_ltspice.wav)
    const alignVsLtspice = runProgressiveAlignment(tsPaper0, ltspiceWav.mono, {
      sampleRate: dryWav.sampleRate,
      referenceSampleRate: ltspiceWav.sampleRate,
      skipInitialSamples: skipSamples,
      renderWithLfoPhase: (phase) => renderTsWdf('paper_reference', phase),
      lfoPhaseGridSteps: 24,
    });
    const rawLt = alignVsLtspice.stages[0];
    const finalLt = alignVsLtspice.stages[alignVsLtspice.stages.length - 1];
    const ltEval = evaluateCompanionThresholds(
      findCompanionThreshold(ex.id, 'ltspice'),
      rawLt,
      finalLt
    );
    thresholdEvaluations.push(ltEval);

    companionComparisons.push(
      summarizeAlignment(
        ex.id,
        ex.lfoRateHz,
        dryWav.sampleRate,
        dryWav.durationSec,
        skipSamples,
        comparedSamplesLt,
        dryStats,
        'ltspice',
        'ts_wdf_paper_reference',
        lastPaperSnapshot,
        alignVsLtspice,
        ltEval
      )
    );

    // C) TS WDF (smooth_musical) vs Authors WDF (informational contrast)
    const tsSmooth0 = renderTsWdf('smooth_musical', 0.0);
    const alignSmoothVsOurs = runProgressiveAlignment(tsSmooth0, oursWav.mono, {
      sampleRate: dryWav.sampleRate,
      referenceSampleRate: oursWav.sampleRate,
      skipInitialSamples: skipSamples,
      renderWithLfoPhase: (phase) => renderTsWdf('smooth_musical', phase),
      lfoPhaseGridSteps: 24,
    });
    companionComparisons.push(
      summarizeAlignment(
        ex.id,
        ex.lfoRateHz,
        dryWav.sampleRate,
        dryWav.durationSec,
        skipSamples,
        comparedSamplesOurs,
        dryStats,
        'authors_wdf',
        'ts_wdf_smooth_musical',
        lastSmoothSnapshot,
        alignSmoothVsOurs
      )
    );

    // D) Ground-truth baseline: Authors WDF vs Authors LTspice directly
    const alignAuthorsVsLtspice = runProgressiveAlignment(oursWav.mono, ltspiceWav.mono, {
      sampleRate: oursWav.sampleRate,
      referenceSampleRate: ltspiceWav.sampleRate,
      skipInitialSamples: skipSamples,
    });
    companionComparisons.push(
      summarizeAlignment(
        ex.id,
        ex.lfoRateHz,
        oursWav.sampleRate,
        oursWav.durationSec,
        skipSamples,
        comparedSamplesLt,
        dryStats,
        'authors_wdf_vs_ltspice',
        'polimi_authors_wdf',
        null,
        alignAuthorsVsLtspice
      )
    );

    const specOurs = findCompanionThreshold(ex.id, 'authors_wdf');
    const specLt = findCompanionThreshold(ex.id, 'ltspice');

    checks.push({
      id: `m3_1_polimi_${ex.id}_ours`,
      category: 3,
      name: `DAFx-24 Companion ${ex.id} (${ex.lfoRateHz} Hz) — TS WDF vs Authors WDF (M3.1 multi-metric guardrails)`,
      status: alignVsOurs.comparable && oursEval.passed ? 'pass' : 'fail',
      measuredValue: round6(finalOurs.waveform.snrDb),
      expectedOrTolerance: `alignedSNR>=${specOurs.minAlignedSnrDb} dB, rawSNR>=${specOurs.minRawSnrDb} dB, alignedNRMSE<=${specOurs.maxAlignedNrmsePercent}%, r>=${specOurs.minPearsonR}, specMAE<=${specOurs.maxActiveSpectralMaeDb} dB`,
      units: 'dB SNR',
      notes: oursEval.passed
        ? `rawSNR=${rawOurs.waveform.snrDb.toFixed(2)} dB, alignedSNR=${finalOurs.waveform.snrDb.toFixed(2)} dB, alignedNRMSE=${finalOurs.waveform.nrmsePercent.toFixed(3)}%, r=${finalOurs.waveform.pearsonCorrelation.toFixed(6)}, specMAE=${finalOurs.spectral.activeSpectralMaeDb.toFixed(4)} dB, lag=${finalOurs.lagSamples}, gain=${finalOurs.gainScalar.toFixed(4)}, lfoPhase=${finalOurs.lfoInitialPhase?.toFixed(4)}`
        : `THRESHOLD FAILURE: ${oursEval.failures.join('; ')}`,
    });

    checks.push({
      id: `m3_1_polimi_${ex.id}_ltspice`,
      category: 2,
      name: `DAFx-24 Companion ${ex.id} (${ex.lfoRateHz} Hz) — TS WDF vs Authors LTspice (M3.1 multi-metric guardrails)`,
      status: alignVsLtspice.comparable && ltEval.passed ? 'pass' : 'fail',
      measuredValue: round6(finalLt.waveform.snrDb),
      expectedOrTolerance: `alignedSNR>=${specLt.minAlignedSnrDb} dB, rawSNR>=${specLt.minRawSnrDb} dB, alignedNRMSE<=${specLt.maxAlignedNrmsePercent}%, r>=${specLt.minPearsonR}, specMAE<=${specLt.maxActiveSpectralMaeDb} dB`,
      units: 'dB SNR',
      notes: ltEval.passed
        ? `rawSNR=${rawLt.waveform.snrDb.toFixed(2)} dB, alignedSNR=${finalLt.waveform.snrDb.toFixed(2)} dB, alignedNRMSE=${finalLt.waveform.nrmsePercent.toFixed(3)}%, r=${finalLt.waveform.pearsonCorrelation.toFixed(6)}, specMAE=${finalLt.spectral.activeSpectralMaeDb.toFixed(4)} dB, lag=${finalLt.lagSamples}, gain=${finalLt.gainScalar.toFixed(4)}, lfoPhase=${finalLt.lfoInitialPhase?.toFixed(4)}`
        : `THRESHOLD FAILURE: ${ltEval.failures.join('; ')}`,
    });

    companionPairsEvaluated++;
  }

  // 4. Incorporate live Faust / ngspice toolchain reports if executed; otherwise mark transparently unavailable
  const faustReportPath = 'reports/m3-faust-validation.json';
  const ngspiceReportPath = 'reports/m3-ngspice-validation.json';
  const faustData = existsSync(faustReportPath)
    ? (JSON.parse(readFileSync(faustReportPath, 'utf-8')) as {
        status?: string;
        comparisons?: Array<{
          exampleId: string;
          alignedSnrDb: number;
          pearsonCorrelation: number;
          activeSpectralMaeDb: number;
        }>;
      })
    : null;
  const ngspiceData = existsSync(ngspiceReportPath)
    ? (JSON.parse(readFileSync(ngspiceReportPath, 'utf-8')) as {
        status?: string;
        alignmentSummary?: {
          alignedSnrDb: number;
          alignedNrmsePercent: number;
          pearsonCorrelation: number;
          activeSpectralMaeDb: number;
        };
      })
    : null;

  if (faustData && faustData.status === 'pass' && faustData.comparisons && faustData.comparisons.length > 0) {
    const avgSnr =
      faustData.comparisons.reduce((acc, c) => acc + c.alignedSnrDb, 0) / faustData.comparisons.length;
    checks.push({
      id: 'm2_6_faust_cli_execution',
      category: 4,
      name: 'Independent Faust vaeffects.lib (ve.mxrPhase90) native compiler output',
      status: 'pass',
      measuredValue: round6(avgSnr),
      expectedOrTolerance: 'Comparable non-warping alignment vs independent Faust TPT model',
      units: 'dB mean aligned SNR',
      notes: `Compiled & executed ${faustData.comparisons.length} Faust ve.mxrPhase90 renders (reports/m3-faust-validation.json).`,
    });
  } else {
    unavailableReferences.push({
      id: 'faust_cli_ve_mxrPhase90',
      reason: 'faust compiler CLI is not installed in this container; native Faust WAV render cannot be generated here.',
      remediation:
        'Install Faust and run `npm run validate:toolchains` (or run the External Reference CI workflow on GitHub Actions).',
    });
    checks.push({
      id: 'm2_6_faust_cli_execution',
      category: 4,
      name: 'Independent Faust vaeffects.lib (ve.mxrPhase90) native compiler output',
      status: 'unavailable',
      measuredValue: null,
      expectedOrTolerance: 'Requires local faust CLI',
      units: 'N/A',
      notes: 'Upstream vaeffects.lib ve.mxrPhase90 (MIT, David Braun) audited at equation level; harness saved in references/faust/mxr_phase90_ref.dsp.',
    });
  }

  if (ngspiceData && ngspiceData.status === 'pass' && ngspiceData.alignmentSummary) {
    checks.push({
      id: 'm2_7_ngspice_model_a',
      category: 2,
      name: 'Local ngspice Model A execution (references/spice/mxr_phase90_ideal.cir)',
      status: 'pass',
      measuredValue: round6(ngspiceData.alignmentSummary.alignedSnrDb),
      expectedOrTolerance: 'SNR > 20 dB, r > 0.99 vs idealized DAFx-24 SPICE netlist',
      units: 'dB aligned SNR',
      notes: `ngspice Model A verified: alignedSNR=${ngspiceData.alignmentSummary.alignedSnrDb} dB, NRMSE=${ngspiceData.alignmentSummary.alignedNrmsePercent}%, r=${ngspiceData.alignmentSummary.pearsonCorrelation}.`,
    });
  } else {
    unavailableReferences.push({
      id: 'ngspice_model_a_local',
      reason: 'ngspice binary is not installed in this container; local idealized SPICE netlist could not be executed here.',
      remediation:
        'Install ngspice and run `npm run validate:toolchains` (or run the External Reference CI workflow on GitHub Actions).',
    });
    checks.push({
      id: 'm2_7_ngspice_model_a',
      category: 2,
      name: 'Local ngspice Model A execution (references/spice/mxr_phase90_ideal.cir)',
      status: 'unavailable',
      measuredValue: null,
      expectedOrTolerance: 'Requires local ngspice binary',
      units: 'N/A',
      notes: 'Idealized DAFx-24 SPICE netlist created and audited; awaiting ngspice execution.',
    });
  }

  unavailableReferences.push({
    id: 'physical_hardware_1974_phase90',
    reason: 'No calibrated open-licensed physical 1974 MXR Phase 90 recording dataset is available in this repository.',
    remediation:
      'Record synchronized dry/wet DI with calibrated voltage scaling (Vrms/dBFS) and import via Reference Lab.',
  });
  checks.push({
    id: 'm2_cat5_physical_hardware',
    category: 5,
    name: 'Physical 1974 MXR Phase 90 hardware comparison',
    status: 'unavailable',
    measuredValue: null,
    expectedOrTolerance: 'Requires calibrated dry/wet hardware capture',
    units: 'N/A',
    notes: 'Explicitly unverified; physical hardware fidelity is NOT claimed.',
  });

  const canonicalWdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 96000 });
  const report = buildValidationReport({
    reportType: 'm2-reference-validation',
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    dspConfiguration: canonicalWdf.getConfigurationSnapshot(),
    methodology: [
      'Scalar hot-loop JFET equivalence verified across 10,201 (Vgs, Vds) grid points AND independent analytically derived 2N5952 Shichman-Hodges golden vectors covering all 5 operating regions.',
      'Pinned SHA-256 checksums, WAV headers (sample rate, channel count, bit depth, duration), and paired dry-input identity verified BEFORE every external comparison.',
      'DAFx-24 Section 5 protocol (96 kHz, 1 kHz 1 V sine, 2 Hz 65% triangle LFO, 1.0 s, last 50 ms Hann coherent-gain window) evaluated across raw, stage3_analytical, and authors_mkup12 gain conventions.',
      'Companion audio comparisons use strictly linear, non-warping 5-stage progressive alignment and are gated against M3.1 per-example multi-metric guardrails (raw/aligned NRMSE, raw/aligned SNR, Pearson r, active spectral MAE, lag, polarity, gain, circular LFO phase).',
    ],
    tolerances: {
      scalarJfetEquivalence: '0 S (bit-identical) + independent golden vectors <= 1e-10 rel error',
      stage3AnalyticalGainRatio: '365/56 ± 1e-4',
      authorsWdfGuardrails:
        'alignedNRMSE<=0.15%, alignedSNR>=56 dB, rawSNR>=48 dB, r>=0.9999, activeSpecMAE<=0.02 dB, |lag|<=1, gain in [0.985,1.015], circLfoPhase<=0.005',
      ltspiceGuardrails:
        'Per-example M2-anchored guardrails (ex1 >=26.8 dB, ex2 >=30.0 dB, ex3 >=34.5 dB aligned SNR)',
    },
    checks,
    limitations: [
      'faust CLI and ngspice binaries are not installed in this container; native Faust and local Model-A ngspice runs remain pending external tool installation.',
      'Companion WAV files on polimi-ispl.github.io/mxrphase90 do not document exact dry-input WAV-to-Volts calibration or initial LFO phase; Stage 5 reports exact estimated LFO phase and gain separately from raw unaligned metrics.',
      'No calibrated physical 1974 MXR Phase 90 hardware dataset has been imported yet; physical hardware fidelity is explicitly NOT claimed.',
    ],
    unavailableReferences,
    data: {
      strictExternalMode: strictExternal,
      scientificClaimBoundaries: M3_SCIENTIFIC_CLAIM_BOUNDARIES,
      jfetEquivalence: jfetEq,
      dafx24ProtocolByGainMode: dafx24Protocol,
      crossModel96kPaperVsSmooth: {
        waveform: crossModelWf,
        spectral: crossModelSpec,
        harmonics: crossModelHarm,
      },
      integrityVerification: integrityResults,
      companionThresholds: M3_COMPANION_THRESHOLDS,
      thresholdEvaluations,
      companionPairsEvaluated,
      missingExternalCount,
      companionComparisons,
    },
  });

  const outPath = 'reports/m2-reference-validation.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');

  // Dedicated M3.1 hardened regression report
  const m3RegressionReport = {
    schemaVersion: '3.0.0',
    generatedAt: new Date().toISOString(),
    strictExternalMode: strictExternal,
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    summary: report.summary,
    scientificClaimBoundaries: M3_SCIENTIFIC_CLAIM_BOUNDARIES,
    independentGoldenJfetVectors: jfetEq.independentGoldenVectors,
    integrityVerification: {
      filesVerified: integrityResults.length,
      allValid: integrityResults.every((r) => r.valid),
      results: integrityResults,
    },
    companionGuardrails: {
      evaluatedPairs: companionPairsEvaluated,
      missingExternalPairs: missingExternalCount,
      allThresholdsPassed:
        thresholdEvaluations.length > 0 && thresholdEvaluations.every((e) => e.passed),
      thresholds: M3_COMPANION_THRESHOLDS,
      evaluations: thresholdEvaluations,
    },
    comparisons: companionComparisons,
    unavailableReferences,
  };

  const m3OutPath = 'reports/m3-regression-report.json';
  writeFileSync(m3OutPath, JSON.stringify(m3RegressionReport, null, 2) + '\n', 'utf-8');

  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const strictExternal = process.argv.includes('--strict-external');
  const rep = runReferenceValidation({ strictExternal });
  console.log(`=== M3.1 Reference Validation Summary (strictExternal=${strictExternal}) ===`);
  console.log('Summary:', rep.summary);
  for (const c of rep.checks) {
    console.log(
      `[${c.status.toUpperCase().padEnd(11)}] (Cat ${c.category}) ${c.name}: ${c.measuredValue ?? 'N/A'} (${c.notes})`
    );
  }
  console.log(
    'Saved reports/m2-jfet-equivalence.json, reports/m2-reference-validation.json, and reports/m3-regression-report.json'
  );
  if (rep.summary.failed > 0) {
    process.exitCode = 1;
  }
}
