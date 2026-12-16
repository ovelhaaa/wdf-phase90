/**
 * M3.1 & M3.10 Scientific Regression Hardening & Host-Independent Core Contract Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_2N5952_PARAMS,
  MXRPhase90WDF,
  computeJfetConductancePaperReference,
  computeJfetConductanceSmoothMusical,
  evaluateJfetPaperReference,
  evaluateJfetSmoothMusical,
} from '../../src/dsp/wdfPhase90';
import {
  INDEPENDENT_JFET_GOLDEN_VECTORS,
  M3_COMPANION_THRESHOLDS,
  circularPhaseDistance,
  evaluateCompanionThresholds,
  findCompanionThreshold,
  verifyReferenceEntryIntegrity,
} from '../../src/validation/regressionThresholds';
import { Phase90ParamId } from '../../src/audio/parameterContract';
import type { ReferenceEntry } from '../../src/validation/referenceDataset';
import type { AlignmentStageReport } from '../../src/validation/signalAlignment';

test('M3.1.2.4: Independent analytical 2N5952 golden JFET vectors match across all 5 operating regions', () => {
  const { Vp, IS0, lambda } = DEFAULT_2N5952_PARAMS;

  for (const vec of INDEPENDENT_JFET_GOLDEN_VECTORS) {
    const scalarG =
      vec.model === 'paper_reference'
        ? computeJfetConductancePaperReference(vec.vgs, vec.vds, Vp, IS0, lambda)
        : computeJfetConductanceSmoothMusical(vec.vgs, vec.vds, Vp, IS0, lambda);
    const evalObj =
      vec.model === 'paper_reference'
        ? evaluateJfetPaperReference(vec.vgs, vec.vds, Vp, IS0, lambda)
        : evaluateJfetSmoothMusical(vec.vgs, vec.vds, Vp, IS0, lambda);

    assert.equal(evalObj.region, vec.expectedRegion, `${vec.id}: wrong operating region`);
    assert.equal(scalarG, evalObj.conductance, `${vec.id}: scalar vs evaluator mismatch`);

    const relErr =
      Math.abs(scalarG - vec.expectedConductanceS) / Math.max(1e-18, vec.expectedConductanceS);
    assert.ok(
      relErr <= vec.relTolerance,
      `${vec.id}: conductance ${scalarG} diverged from independent golden ${vec.expectedConductanceS} (relErr=${relErr})`
    );
  }
});

test('M3.1.2.1: Circular LFO phase distance handles 0/1 wraparound accurately', () => {
  assert.ok(Math.abs(circularPhaseDistance(0.9998, 0.0) - 0.0002) < 1e-12);
  assert.ok(Math.abs(circularPhaseDistance(0.0003, 0.9999) - 0.0004) < 1e-12);
  assert.ok(Math.abs(circularPhaseDistance(0.25, 0.75) - 0.5) < 1e-12);
});

test('M3.1.2.1: Multi-metric companion guardrails pass on M2 baselines and reject regressions', () => {
  const makeStage = (overrides: {
    nrmse: number;
    snr: number;
    r: number;
    specMae: number;
    lag: number;
    pol: 1 | -1;
    gain: number;
    lfoPhase: number | null;
  }): AlignmentStageReport => ({
    stage: 'delay_polarity_gain_lfo_phase',
    lagSamples: overrides.lag,
    lagMs: (overrides.lag / 44100) * 1000,
    polarity: overrides.pol,
    gainScalar: overrides.gain,
    gainDb: 20 * Math.log10(Math.max(1e-12, Math.abs(overrides.gain))),
    lfoInitialPhase: overrides.lfoPhase,
    waveform: {
      sampleCount: 400000,
      mse: 1e-6,
      rmse: 1e-3,
      mae: 0.001,
      maxAbsError: 0.01,
      nrmseRms: overrides.nrmse / 100,
      nrmsePercent: overrides.nrmse,
      snrDb: overrides.snr,
      pearsonCorrelation: overrides.r,
      referenceRms: 0.1,
      candidateRms: 0.1,
      rmsRatioDb: 0,
      dcError: 0,
      units: 'FS',
    },
    spectral: {
      fMinHz: 20,
      fMaxHz: 20000,
      bandCount: 1000,
      activeBandCount: 500,
      spectralMaeDb: overrides.specMae,
      activeSpectralMaeDb: overrides.specMae,
      spectralRmsDb: overrides.specMae * 1.2,
      maxSpectralDiffDb: overrides.specMae * 2,
      activePhaseMaeDeg: 0.5,
      complexSpectralNrmse: 0.01,
    },
  });

  // Verify every M2 baseline passes its M3.1 guardrail
  for (const spec of M3_COMPANION_THRESHOLDS) {
    const rawStage = makeStage({
      nrmse: spec.m2Baseline.rawNrmsePercent,
      snr: spec.m2Baseline.rawSnrDb,
      r: spec.m2Baseline.pearsonR,
      specMae: spec.m2Baseline.activeSpectralMaeDb,
      lag: 0,
      pol: 1,
      gain: 1.0,
      lfoPhase: 0.0,
    });
    const finalStage = makeStage({
      nrmse: spec.m2Baseline.alignedNrmsePercent,
      snr: spec.m2Baseline.alignedSnrDb,
      r: spec.m2Baseline.pearsonR,
      specMae: spec.m2Baseline.activeSpectralMaeDb,
      lag: spec.m2Baseline.lagSamples,
      pol: spec.expectedPolarity,
      gain: spec.m2Baseline.gainScalar,
      lfoPhase: spec.m2Baseline.lfoInitialPhase,
    });
    const evalRes = evaluateCompanionThresholds(spec, rawStage, finalStage);
    assert.equal(
      evalRes.passed,
      true,
      `Expected M2 baseline for ${spec.exampleId}/${spec.target} to pass, failed: ${evalRes.failures.join(', ')}`
    );
  }

  // Inject regression into example1 authors_wdf (aligned SNR drop + lag + gain drift + phase drift)
  const spec1 = findCompanionThreshold('example1', 'authors_wdf');
  const regressedRaw = makeStage({
    nrmse: 0.9,
    snr: 41.0,
    r: 0.995,
    specMae: 0.1,
    lag: 0,
    pol: 1,
    gain: 1.0,
    lfoPhase: 0.0,
  });
  const regressedFinal = makeStage({
    nrmse: 0.5,
    snr: 46.0,
    r: 0.998,
    specMae: 0.08,
    lag: 4,
    pol: -1,
    gain: 1.08,
    lfoPhase: 0.05,
  });
  const failRes = evaluateCompanionThresholds(spec1, regressedRaw, regressedFinal);
  assert.equal(failRes.passed, false);
  assert.ok(failRes.failures.length >= 7, 'All injected regressions must be reported');
});

test('M3.1.2.2: Reference dataset integrity verification rejects corrupted SHA-256 and metadata mismatches', () => {
  const dryEntry: ReferenceEntry = {
    id: 'test_dry',
    title: 'Dry',
    category: 6,
    categoryLabel: 'Dry',
    role: 'dry_input',
    origin: 'test',
    url: null,
    license: 'test',
    redistributableInGit: false,
    localPath: 'test_dry.wav',
    sha256Expected: 'aaaa'.repeat(16),
    referenceVersion: '1',
    audio: { format: 'WAV', sampleRate: 44100, channels: 2, bitsPerSample: 16, durationSec: 9.3913, normalization: '' },
    experiment: { lfoRateHz: 0.365, lfoInitialPhaseKnown: false, lfoInitialPhase: null, inputAmplitudeNote: '', effectConfiguration: '' },
    limitations: [],
  };

  const wetEntry: ReferenceEntry = {
    ...dryEntry,
    id: 'test_wet',
    role: 'authors_wdf_output',
    pairedDryInputId: 'test_dry',
    sha256Expected: 'bbbb'.repeat(16),
  };

  const valid = verifyReferenceEntryIntegrity(
    wetEntry,
    'bbbb'.repeat(16),
    { format: 'PCM', sampleRate: 44100, channels: 2, bitsPerSample: 16, durationSec: 9.3913, normalization: '' },
    [dryEntry, wetEntry]
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.sha256Verified, true);

  // Corrupted hash + wrong sample rate + wrong channel count
  const corrupt = verifyReferenceEntryIntegrity(
    wetEntry,
    'cccc'.repeat(16),
    { format: 'PCM', sampleRate: 48000, channels: 1, bitsPerSample: 16, durationSec: 4.0, normalization: '' },
    [dryEntry, wetEntry]
  );
  assert.equal(corrupt.valid, false);
  assert.equal(corrupt.sha256Verified, false);
  assert.ok(corrupt.errors.length >= 4);
});

test('M3.10: MXRPhase90WDF host-independent numeric setParameter/getParameter contract', () => {
  const wdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 48000 });

  wdf.setParameter(Phase90ParamId.LFO_RATE_HZ, 3.5);
  assert.equal(wdf.getParameter(Phase90ParamId.LFO_RATE_HZ), 3.5);

  wdf.setParameter(Phase90ParamId.LFO_BIAS_V, 3.3);
  assert.equal(wdf.getParameter(Phase90ParamId.LFO_BIAS_V), 3.3);

  wdf.setParameter(Phase90ParamId.LFO_AMPLITUDE_V, 0.2);
  assert.equal(wdf.getParameter(Phase90ParamId.LFO_AMPLITUDE_V), 0.2);

  wdf.setParameter(Phase90ParamId.FEEDBACK_ENABLED, 1);
  assert.equal(wdf.getParameter(Phase90ParamId.FEEDBACK_ENABLED), 1);

  wdf.setParameter(Phase90ParamId.FEEDBACK_AMOUNT, 0.4);
  assert.equal(wdf.getParameter(Phase90ParamId.FEEDBACK_AMOUNT), 0.4);

  wdf.setParameter(Phase90ParamId.ACTIVE_STAGES, 2);
  assert.equal(wdf.getParameter(Phase90ParamId.ACTIVE_STAGES), 2);

  wdf.setParameter(Phase90ParamId.JFET_MODEL, 1);
  assert.equal(wdf.getParameter(Phase90ParamId.JFET_MODEL), 1);
  assert.equal(wdf.jfetModel, 'smooth_musical');

  wdf.setParameter(Phase90ParamId.OUTPUT_GAIN_MODE, 3);
  assert.equal(wdf.getParameter(Phase90ParamId.OUTPUT_GAIN_MODE), 3);
  assert.equal(wdf.outputGainMode, 'authors_mkup12');

  assert.throws(() => wdf.setParameter(Phase90ParamId.LFO_RATE_HZ, -1.0), RangeError);
  assert.throws(() => wdf.setParameter(Phase90ParamId.ACTIVE_STAGES, 5), RangeError);
  assert.throws(() => wdf.setParameter(999, 1.0), RangeError);
});
