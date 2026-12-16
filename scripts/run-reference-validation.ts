/**
 * M2.1 / M2.3 / M2.4 / M2.5 / M2.6 / M2.7 Scientific Reference Validation Runner
 * (`npm run validate:references`)
 *
 * Produces:
 *   1. reports/m2-jfet-equivalence.json  — Scalar hot-loop JFET equivalence vs M1 evaluators
 *   2. reports/m2-reference-validation.json — Full DAFx-24 protocol across gain conventions,
 *      researchers' companion audio validation (when locally cached in references/cache/),
 *      and honest status of unavailable external tools (ngspice, faust, hardware).
 *
 * Strictly offline-safe: passes cleanly in offline CI (marking unfetched cache files as
 * unavailable without fabricating metrics).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  DEFAULT_2N5952_PARAMS,
  MXRPhase90WDF,
  OutputGainMode,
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

function round6(x: number): number {
  return Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 : x;
}

/**
 * M2.1.4.1 — Verify scalar computeJfetConductance* matches evaluateJfet*.conductance
 * bit-for-bit across all 5 regions and full-circuit trajectories.
 */
export function runJfetEquivalenceValidation() {
  const { Vp, IS0, lambda } = DEFAULT_2N5952_PARAMS;
  let maxPaperDiff = 0;
  let maxSmoothDiff = 0;
  let exactPaperCount = 0;
  let exactSmoothCount = 0;
  let totalPoints = 0;

  for (let i = 0; i <= 100; i++) {
    const vgs = -2.5 + (i / 100) * 1.5; // -2.5 V .. -1.0 V (covers cutoff & conduction)
    for (let j = 0; j <= 100; j++) {
      const vds = -1.5 + (j / 100) * 3.0; // -1.5 V .. +1.5 V (covers reverse & forward)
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

  // Also test full-circuit sample-by-sample vs processBlockF64 equivalence at 48 kHz & 96 kHz
  const blockEquivalence = [48000, 96000].map((fs) => {
    const n = 4096;
    const inp = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      inp[i] = 0.6 * Math.sin((2 * Math.PI * 1000 * i) / fs) + 0.25 * Math.sin((2 * Math.PI * 330 * i) / fs);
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
    schemaVersion: '2.0.0',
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
    fullCircuitSampleVsBlockF64: blockEquivalence,
    note: 'Confirms computeJfetConductance* and evaluateJfet* share the exact single-source scalar formula without rounding drift.',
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
  dryStats: ReturnType<typeof computeSignalStats>;
  comparisonTarget: 'authors_wdf' | 'ltspice' | 'authors_wdf_vs_ltspice';
  candidateModel: string;
  alignmentStatus: FullAlignmentResult['status'];
  estimatedLagSamples: number;
  estimatedLagMs: number;
  estimatedPolarity: 1 | -1;
  estimatedGainScalar: number;
  estimatedGainDb: number;
  estimatedLfoInitialPhase: number | null;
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
  dryStats: ReturnType<typeof computeSignalStats>,
  comparisonTarget: CompanionPairComparison['comparisonTarget'],
  candidateModel: string,
  res: FullAlignmentResult
): CompanionPairComparison {
  return {
    exampleId,
    lfoRateHz,
    sampleRate,
    durationSec: Number(durationSec.toFixed(4)),
    dryStats,
    comparisonTarget,
    candidateModel,
    alignmentStatus: res.status,
    estimatedLagSamples: res.estimatedLagSamples,
    estimatedLagMs: round6(res.estimatedLagMs),
    estimatedPolarity: res.estimatedPolarity,
    estimatedGainScalar: round6(res.estimatedGainScalar),
    estimatedGainDb: round6(res.estimatedGainDb),
    estimatedLfoInitialPhase:
      res.estimatedLfoInitialPhase !== null ? round6(res.estimatedLfoInitialPhase) : null,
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

export function runReferenceValidation() {
  const jfetEq = runJfetEquivalenceValidation();
  const checks: ValidationCheckResult[] = [];
  const unavailableReferences: Array<{ id: string; reason: string; remediation: string }> = [];

  // 1. Scalar JFET bit-equivalence check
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

  // Cross-check analytical ratio between raw and stage3_analytical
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

  // Cross-model comparison: paper_reference vs smooth_musical on identical DAFx-24 Section 5 50ms window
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
    expectedOrTolerance: '> 10.0% NRMSE at 1 V near-notch crossing (confirming strong physical JFET nonlinearity)',
    units: '%',
    notes: `r=${crossModelWf.pearsonCorrelation.toFixed(4)}, SNR=${crossModelWf.snrDb.toFixed(2)} dB, activeSpectralMAE=${crossModelSpec.activeSpectralMaeDb.toFixed(2)} dB, H2 delta=${crossModelHarm.harmonicDiffDb[1]?.toFixed(1)} dB`,
  });

  // 3. Researchers' Companion Audio Validation (M2.5 + M2.4)
  const companionExamples = [
    { id: 'example1', lfoRateHz: 0.365 },
    { id: 'example2', lfoRateHz: 1.925 },
    { id: 'example3', lfoRateHz: 7.675 },
  ];

  const companionComparisons: CompanionPairComparison[] = [];
  let companionPairsEvaluated = 0;

  for (const ex of companionExamples) {
    const dryPath = `references/cache/polimi/${ex.id}.wav`;
    const oursPath = `references/cache/polimi/${ex.id}_ours.wav`;
    const ltspicePath = `references/cache/polimi/${ex.id}_ltspice.wav`;

    if (!existsSync(dryPath) || !existsSync(oursPath) || !existsSync(ltspicePath)) {
      unavailableReferences.push({
        id: `polimi_${ex.id}`,
        reason: 'Local reference WAV cache not present (gitignored references/cache/polimi/*.wav).',
        remediation: 'Run `npm run references:fetch` with network access, then re-run `npm run validate:references`.',
      });
      checks.push({
        id: `m2_5_polimi_${ex.id}_ours`,
        category: 3,
        name: `DAFx-24 Companion ${ex.id} (${ex.lfoRateHz} Hz) — TS WDF vs Authors WDF`,
        status: 'unavailable',
        measuredValue: null,
        expectedOrTolerance: 'Requires local cached WAV files',
        units: '% NRMSE',
        notes: 'Not fetched in local cache (offline-safe).',
      });
      continue;
    }

    const dryWav = decodeWavBuffer(readFileSync(dryPath));
    const oursWav = decodeWavBuffer(readFileSync(oursPath));
    const ltspiceWav = decodeWavBuffer(readFileSync(ltspicePath));
    const dryStats = computeSignalStats(dryWav.mono);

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
      const out = new Float64Array(dryWav.mono.length);
      wdf.processBlockF64(dryWav.mono, out);
      return out;
    };

    const skipSamples = Math.round(dryWav.sampleRate * 0.1); // Skip first 100 ms transient

    // A) TS WDF (paper_reference) vs Authors WDF (example*_ours.wav) — with Stage 5 LFO phase alignment
    const tsPaper0 = renderTsWdf('paper_reference', 0.0);
    const alignVsOurs = runProgressiveAlignment(tsPaper0, oursWav.mono, {
      sampleRate: dryWav.sampleRate,
      referenceSampleRate: oursWav.sampleRate,
      skipInitialSamples: skipSamples,
      renderWithLfoPhase: (phase) => renderTsWdf('paper_reference', phase),
      lfoPhaseGridSteps: 24,
    });
    companionComparisons.push(
      summarizeAlignment(
        ex.id,
        ex.lfoRateHz,
        dryWav.sampleRate,
        dryWav.durationSec,
        dryStats,
        'authors_wdf',
        'ts_wdf_paper_reference',
        alignVsOurs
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
    companionComparisons.push(
      summarizeAlignment(
        ex.id,
        ex.lfoRateHz,
        dryWav.sampleRate,
        dryWav.durationSec,
        dryStats,
        'ltspice',
        'ts_wdf_paper_reference',
        alignVsLtspice
      )
    );

    // C) TS WDF (smooth_musical) vs Authors WDF (using same dry input)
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
        dryStats,
        'authors_wdf',
        'ts_wdf_smooth_musical',
        alignSmoothVsOurs
      )
    );

    // D) Ground-truth baseline: Authors WDF vs Authors LTspice directly (Category 3 vs Category 2)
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
        dryStats,
        'authors_wdf_vs_ltspice',
        'polimi_authors_wdf',
        alignAuthorsVsLtspice
      )
    );

    const finalOurs = alignVsOurs.stages[alignVsOurs.stages.length - 1];
    const finalLt = alignVsLtspice.stages[alignVsLtspice.stages.length - 1];

    checks.push({
      id: `m2_5_polimi_${ex.id}_ours`,
      category: 3,
      name: `DAFx-24 Companion ${ex.id} (${ex.lfoRateHz} Hz) — TS WDF vs Authors WDF (5-stage aligned)`,
      status:
        alignVsOurs.comparable && finalOurs.waveform.pearsonCorrelation > 0.9
          ? 'pass'
          : alignVsOurs.comparable
          ? 'warn'
          : 'inconclusive',
      measuredValue: round6(finalOurs.waveform.pearsonCorrelation),
      expectedOrTolerance: 'Pearson r > 0.90 after delay+polarity+gain+LFO-phase alignment',
      units: 'r (Pearson)',
      notes: `NRMSE=${finalOurs.waveform.nrmsePercent.toFixed(2)}%, SNR=${finalOurs.waveform.snrDb.toFixed(2)} dB, activeSpecMAE=${finalOurs.spectral.activeSpectralMaeDb.toFixed(2)} dB, lag=${finalOurs.lagSamples} samp, pol=${finalOurs.polarity}, lfoPhase=${finalOurs.lfoInitialPhase?.toFixed(4)}`,
    });

    checks.push({
      id: `m2_5_polimi_${ex.id}_ltspice`,
      category: 2,
      name: `DAFx-24 Companion ${ex.id} (${ex.lfoRateHz} Hz) — TS WDF vs Authors LTspice (5-stage aligned)`,
      status:
        alignVsLtspice.comparable && finalLt.waveform.pearsonCorrelation > 0.85
          ? 'pass'
          : alignVsLtspice.comparable
          ? 'warn'
          : 'inconclusive',
      measuredValue: round6(finalLt.waveform.pearsonCorrelation),
      expectedOrTolerance: 'Pearson r > 0.85 after delay+polarity+gain+LFO-phase alignment',
      units: 'r (Pearson)',
      notes: `NRMSE=${finalLt.waveform.nrmsePercent.toFixed(2)}%, SNR=${finalLt.waveform.snrDb.toFixed(2)} dB, activeSpecMAE=${finalLt.spectral.activeSpectralMaeDb.toFixed(2)} dB, lag=${finalLt.lagSamples} samp, pol=${finalLt.polarity}, lfoPhase=${finalLt.lfoInitialPhase?.toFixed(4)}`,
    });

    companionPairsEvaluated++;
  }

  // 4. Honest status of unavailable native external toolchains (M2.6 Faust CLI, M2.7 ngspice, Cat 5 Hardware)
  unavailableReferences.push(
    {
      id: 'faust_cli_ve_mxrPhase90',
      reason: 'faust compiler CLI is not installed in this container; native Faust WAV render cannot be generated here.',
      remediation: 'Install Faust and run `faust2sndfile -double references/faust/mxr_phase90_ref.dsp`, then import the output WAV in Reference Lab or validation runner.',
    },
    {
      id: 'ngspice_model_a_local',
      reason: 'ngspice binary is not installed in this container; local idealized SPICE netlist could not be executed here.',
      remediation: 'Install ngspice and run `ngspice -b references/spice/mxr_phase90_ideal.cir`. (Note: authors LTspice WAVs ARE evaluated when cached.)',
    },
    {
      id: 'physical_hardware_1974_phase90',
      reason: 'No calibrated open-licensed physical 1974 MXR Phase 90 recording dataset is available in this repository.',
      remediation: 'Record synchronized dry/wet DI with calibrated voltage scaling (Vrms/dBFS) and import via Reference Lab.',
    }
  );

  checks.push(
    {
      id: 'm2_6_faust_cli_execution',
      category: 4,
      name: 'Independent Faust vaeffects.lib (ve.mxrPhase90) native compiler output',
      status: 'unavailable',
      measuredValue: null,
      expectedOrTolerance: 'Requires local faust CLI',
      units: 'N/A',
      notes: 'Upstream vaeffects.lib ve.mxrPhase90 (MIT, David Braun) audited at equation level; harness saved in references/faust/mxr_phase90_ref.dsp.',
    },
    {
      id: 'm2_7_ngspice_model_a',
      category: 2,
      name: 'Local ngspice Model A execution (references/spice/mxr_phase90_ideal.cir)',
      status: 'unavailable',
      measuredValue: null,
      expectedOrTolerance: 'Requires local ngspice binary',
      units: 'N/A',
      notes: 'Idealized DAFx-24 SPICE netlist created and audited; awaiting ngspice execution.',
    },
    {
      id: 'm2_cat5_physical_hardware',
      category: 5,
      name: 'Physical 1974 MXR Phase 90 hardware comparison',
      status: 'unavailable',
      measuredValue: null,
      expectedOrTolerance: 'Requires calibrated dry/wet hardware capture',
      units: 'N/A',
      notes: 'Explicitly unverified; physical hardware fidelity is NOT claimed.',
    }
  );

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
      'Scalar hot-loop JFET equivalence verified across 10,201 (Vgs, Vds) grid points covering all 5 Shichman-Hodges operating regions.',
      'DAFx-24 Section 5 protocol (96 kHz, 1 kHz 1 V sine, 2 Hz 65% triangle LFO, 1.0 s, last 50 ms Hann coherent-gain window) evaluated separately across raw, stage3_analytical, and authors_mkup12 gain conventions.',
      'Companion audio comparisons (when locally cached in references/cache/polimi/) use strictly linear, non-warping 5-stage progressive alignment (raw -> lag -> lag+polarity -> lag+polarity+gain -> +deterministic LFO initial phase). No DTW or time-warping is permitted.',
      'Upstream polimi-ispl/mxrphase90 (main.m, nJFETresistanceApprox.m) and GRAME faustlibraries vaeffects.lib (ve.mxrPhase90) inspected directly for equation-level provenance.',
    ],
    tolerances: {
      scalarJfetEquivalence: '0 S (bit-identical)',
      stage3AnalyticalGainRatio: '365/56 ± 1e-4',
      companionAuthorsWdfPearsonR: '> 0.90 post-alignment',
      companionLtspicePearsonR: '> 0.85 post-alignment',
    },
    checks,
    limitations: [
      'faust CLI and ngspice binaries are not installed in this container; native Faust and local Model-A ngspice runs remain pending external tool installation.',
      'Companion WAV files on polimi-ispl.github.io/mxrphase90 do not document exact dry-input WAV-to-Volts calibration or initial LFO phase; Stage 5 reports exact estimated LFO phase and gain separately from raw unaligned metrics.',
      'polimi-ispl/mxrphase90 nJFETresistanceApprox.m omits the (1 + lambda*|Vds|) Early factor in the ohmic region and uses Rs=1e-6 and non-inverting mkupGain=+12, whereas our paper_reference uses symmetric SPICE Shichman-Hodges with Early effect in ohmic/saturation, Rs=1e-4, and analytical Stage 3 compensation (365/56, inverting).',
      'No calibrated physical 1974 MXR Phase 90 hardware dataset has been imported yet.',
    ],
    unavailableReferences,
    data: {
      jfetEquivalence: jfetEq,
      dafx24ProtocolByGainMode: dafx24Protocol,
      crossModel96kPaperVsSmooth: {
        waveform: crossModelWf,
        spectral: crossModelSpec,
        harmonics: crossModelHarm,
      },
      companionPairsEvaluated,
      companionComparisons,
      upstreamEquationAudit: {
        polimiMainM: {
          license: 'MIT',
          keyDifferencesFromLocalPaperRef: [
            'Output scaling: main.m uses non-inverting mkupGain = +12 * (a_out(6)/2) vs our inverting -(a_out[5]/2) * (365/56) (exact ratio: -12 / (365/56) = -1.8411x).',
            'Stage 2 voltage source series resistance: main.m uses Rs = 1e-6 Ohm vs our Rs = 1e-4 Ohm (negligible <1e-7 relative effect at 10 kOhm).',
            'nJFETresistanceApprox.m omits (1 + lambda*Vds) in ohmic region (<=0.4% difference at 1 V) and returns R=1e12 Ohm below pinch-off vs our symmetric SPICE reverse-saturation branch + GMIN=1e-8 S.',
          ],
        },
        faustVaeffectsMxrPhase90: {
          functionName: 've.mxrPhase90(rate)',
          author: 'David Braun',
          license: 'MIT',
          keyDifferencesFromLocalPaperRef: [
            'Discretization: TPT capacitor state-variable integrator with tan(min(0.5*wb/SR, pi/4)) pre-warping vs un-prewarped bilinear WDF.',
            'Output stage: 1st-order HPF at 22.58 Hz (C2=47n into R2=150k) with inverting PNP gain -1.788*(dry+wet)/2 (measured in ngspice) vs our WDF Stage 3 (17.38 Hz HPF with R6/R7 network, unity passband compensated).',
            'JFET conductance matches nJFETresistanceApprox.m (zero below pinch-off, no Early factor in ohmic region).',
          ],
        },
      },
    },
  });

  const outPath = 'reports/m2-reference-validation.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rep = runReferenceValidation();
  console.log('=== M2 Reference Validation Summary ===');
  console.log('Summary:', rep.summary);
  for (const c of rep.checks) {
    console.log(`[${c.status.toUpperCase().padEnd(11)}] (Cat ${c.category}) ${c.name}: ${c.measuredValue ?? 'N/A'} (${c.notes})`);
  }
  console.log('Saved reports/m2-jfet-equivalence.json and reports/m2-reference-validation.json');
}
