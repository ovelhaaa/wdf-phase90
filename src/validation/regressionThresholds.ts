/**
 * M3.1 Scientific Regression Hardening — Explicit Multi-Metric Thresholds,
 * Reference Integrity Verification & Independent Golden Vectors.
 *
 * All thresholds are derived directly from committed M2 baseline measurements
 * (reports/m2-reference-validation.json) without silently adjusting any physical
 * model parameter.
 */

import type { ReferenceAudioMetadata, ReferenceEntry } from './referenceDataset';
import type { AlignmentStageReport } from './signalAlignment';

export type CompanionTarget = 'authors_wdf' | 'ltspice';

export interface CompanionThresholdSpec {
  exampleId: 'example1' | 'example2' | 'example3';
  target: CompanionTarget;
  lfoRateHz: number;
  maxRawNrmsePercent: number;
  maxAlignedNrmsePercent: number;
  minRawSnrDb: number;
  minAlignedSnrDb: number;
  minPearsonR: number;
  maxActiveSpectralMaeDb: number;
  maxAbsLagSamples: number;
  expectedPolarity: 1 | -1;
  gainRange: [number, number];
  maxCircularLfoPhaseOffset: number;
  m2Baseline: {
    rawNrmsePercent: number;
    rawSnrDb: number;
    alignedNrmsePercent: number;
    alignedSnrDb: number;
    pearsonR: number;
    activeSpectralMaeDb: number;
    lagSamples: number;
    gainScalar: number;
    lfoInitialPhase: number;
    authorsVsLtspiceAlignedNrmsePercent?: number;
    authorsVsLtspiceAlignedSnrDb?: number;
  };
  rationale: string;
}

/**
 * Per-example M3.1 regression guardrails for DAFx-24 companion recordings.
 *
 * Authors' WDF guardrails enforce:
 *   - Aligned NRMSE <= 0.15%
 *   - Aligned SNR >= 56.0 dB
 *   - Raw SNR >= 48.0 dB
 *   - Pearson r >= 0.9999
 *   - Active-band spectral MAE <= 0.02 dB
 *   - |lag| <= 1 sample, gain within [0.985, 1.015], circular LFO phase offset <= 0.005 cycles
 *
 * LTspice guardrails account for the physical difference between the idealized
 * DAFx-24 WDF circuit and the full LTspice schematic (physical 2N5952 + BJT buffer),
 * anchored to both our M2 measurements and the authors' own MATLAB-vs-LTspice floor.
 */
export const M3_COMPANION_THRESHOLDS: ReadonlyArray<CompanionThresholdSpec> = [
  // ---- Category 3: Authors' MATLAB WDF companion renders ----
  {
    exampleId: 'example1',
    target: 'authors_wdf',
    lfoRateHz: 0.365,
    maxRawNrmsePercent: 0.35,
    maxAlignedNrmsePercent: 0.15,
    minRawSnrDb: 48.0,
    minAlignedSnrDb: 56.0,
    minPearsonR: 0.9999,
    maxActiveSpectralMaeDb: 0.02,
    maxAbsLagSamples: 1,
    expectedPolarity: 1,
    gainRange: [0.985, 1.015],
    maxCircularLfoPhaseOffset: 0.005,
    m2Baseline: {
      rawNrmsePercent: 0.061,
      rawSnrDb: 64.35,
      alignedNrmsePercent: 0.060,
      alignedSnrDb: 64.46,
      pearsonR: 1.0,
      activeSpectralMaeDb: 0.0019,
      lagSamples: 0,
      gainScalar: 0.9999,
      lfoInitialPhase: 0.0,
    },
    rationale:
      'Slow 0.365 Hz LFO companion render. Guardrails allow ~2.5x NRMSE margin over the 0.060% M2 baseline while strictly catching equation, gain, or phase regressions.',
  },
  {
    exampleId: 'example2',
    target: 'authors_wdf',
    lfoRateHz: 1.925,
    maxRawNrmsePercent: 0.35,
    maxAlignedNrmsePercent: 0.15,
    minRawSnrDb: 48.0,
    minAlignedSnrDb: 56.0,
    minPearsonR: 0.9999,
    maxActiveSpectralMaeDb: 0.02,
    maxAbsLagSamples: 1,
    expectedPolarity: 1,
    gainRange: [0.985, 1.015],
    maxCircularLfoPhaseOffset: 0.005,
    m2Baseline: {
      rawNrmsePercent: 0.071,
      rawSnrDb: 63.01,
      alignedNrmsePercent: 0.071,
      alignedSnrDb: 63.03,
      pearsonR: 1.0,
      activeSpectralMaeDb: 0.0015,
      lagSamples: 0,
      gainScalar: 1.0,
      lfoInitialPhase: 0.0,
    },
    rationale:
      'Medium 1.925 Hz LFO companion render. Guardrails enforce >=56 dB aligned SNR (>=48 dB raw) against the 63.03 dB M2 baseline.',
  },
  {
    exampleId: 'example3',
    target: 'authors_wdf',
    lfoRateHz: 7.675,
    maxRawNrmsePercent: 0.40,
    maxAlignedNrmsePercent: 0.15,
    minRawSnrDb: 48.0,
    minAlignedSnrDb: 56.0,
    minPearsonR: 0.9999,
    maxActiveSpectralMaeDb: 0.02,
    maxAbsLagSamples: 1,
    expectedPolarity: 1,
    gainRange: [0.985, 1.015],
    maxCircularLfoPhaseOffset: 0.005,
    m2Baseline: {
      rawNrmsePercent: 0.256,
      rawSnrDb: 51.84,
      alignedNrmsePercent: 0.063,
      alignedSnrDb: 64.01,
      pearsonR: 1.0,
      activeSpectralMaeDb: 0.0010,
      lagSamples: 0,
      gainScalar: 1.0,
      lfoInitialPhase: 0.9998,
    },
    rationale:
      'Fast 7.675 Hz LFO companion render. Raw SNR is more sensitive to sub-sample LFO phase (51.84 dB baseline vs 48.0 dB floor); circular LFO distance handles 0.9998 wraparound cleanly.',
  },

  // ---- Category 2: Authors' LTspice full-schematic renders ----
  {
    exampleId: 'example1',
    target: 'ltspice',
    lfoRateHz: 0.365,
    maxRawNrmsePercent: 5.5,
    maxAlignedNrmsePercent: 4.5,
    minRawSnrDb: 25.0,
    minAlignedSnrDb: 26.8,
    minPearsonR: 0.9985,
    maxActiveSpectralMaeDb: 0.45,
    maxAbsLagSamples: 2,
    expectedPolarity: 1,
    gainRange: [0.94, 1.02],
    maxCircularLfoPhaseOffset: 0.01,
    m2Baseline: {
      rawNrmsePercent: 4.562,
      rawSnrDb: 26.82,
      alignedNrmsePercent: 3.839,
      alignedSnrDb: 28.32,
      pearsonR: 0.999263,
      activeSpectralMaeDb: 0.334,
      lagSamples: 0,
      gainScalar: 0.9761,
      lfoInitialPhase: 0.0002,
      authorsVsLtspiceAlignedNrmsePercent: 3.849,
      authorsVsLtspiceAlignedSnrDb: 28.29,
    },
    rationale:
      'Full LTspice schematic at 0.365 Hz includes physical 2N4125 BJT buffer and op-amp models; authors MATLAB WDF achieves 28.29 dB aligned SNR (our TS WDF: 28.32 dB).',
  },
  {
    exampleId: 'example2',
    target: 'ltspice',
    lfoRateHz: 1.925,
    maxRawNrmsePercent: 4.5,
    maxAlignedNrmsePercent: 3.2,
    minRawSnrDb: 27.0,
    minAlignedSnrDb: 30.0,
    minPearsonR: 0.9992,
    maxActiveSpectralMaeDb: 0.35,
    maxAbsLagSamples: 2,
    expectedPolarity: 1,
    gainRange: [0.94, 1.02],
    maxCircularLfoPhaseOffset: 0.01,
    m2Baseline: {
      rawNrmsePercent: 3.599,
      rawSnrDb: 28.88,
      alignedNrmsePercent: 2.579,
      alignedSnrDb: 31.77,
      pearsonR: 0.999667,
      activeSpectralMaeDb: 0.266,
      lagSamples: 0,
      gainScalar: 0.9756,
      lfoInitialPhase: 0.9997,
      authorsVsLtspiceAlignedNrmsePercent: 2.599,
      authorsVsLtspiceAlignedSnrDb: 31.70,
    },
    rationale:
      'Full LTspice schematic at 1.925 Hz; authors MATLAB WDF achieves 31.70 dB aligned SNR (our TS WDF: 31.77 dB).',
  },
  {
    exampleId: 'example3',
    target: 'ltspice',
    lfoRateHz: 7.675,
    maxRawNrmsePercent: 4.2,
    maxAlignedNrmsePercent: 2.0,
    minRawSnrDb: 27.8,
    minAlignedSnrDb: 34.5,
    minPearsonR: 0.9996,
    maxActiveSpectralMaeDb: 0.22,
    maxAbsLagSamples: 2,
    expectedPolarity: 1,
    gainRange: [0.94, 1.02],
    maxCircularLfoPhaseOffset: 0.01,
    m2Baseline: {
      rawNrmsePercent: 3.245,
      rawSnrDb: 29.78,
      alignedNrmsePercent: 1.409,
      alignedSnrDb: 37.02,
      pearsonR: 0.999901,
      activeSpectralMaeDb: 0.127,
      lagSamples: 0,
      gainScalar: 0.9717,
      lfoInitialPhase: 0.9998,
      authorsVsLtspiceAlignedNrmsePercent: 1.412,
      authorsVsLtspiceAlignedSnrDb: 37.00,
    },
    rationale:
      'Full LTspice schematic at 7.675 Hz; authors MATLAB WDF achieves 37.00 dB aligned SNR (our TS WDF: 37.02 dB).',
  },
];

export function findCompanionThreshold(
  exampleId: 'example1' | 'example2' | 'example3',
  target: CompanionTarget
): CompanionThresholdSpec {
  const found = M3_COMPANION_THRESHOLDS.find(
    (s) => s.exampleId === exampleId && s.target === target
  );
  if (!found) {
    throw new Error(`Missing M3 companion threshold spec for ${exampleId}/${target}`);
  }
  return found;
}

/**
 * Shortest circular distance on the unit cycle [0, 1).
 * Handles wraparound such as 0.9998 vs 0.0000 -> 0.0002.
 */
export function circularPhaseDistance(a: number, b: number): number {
  const wrapA = ((a % 1.0) + 1.0) % 1.0;
  const wrapB = ((b % 1.0) + 1.0) % 1.0;
  const diff = Math.abs(wrapA - wrapB);
  return Math.min(diff, 1.0 - diff);
}

export interface CompanionThresholdEvaluation {
  passed: boolean;
  exampleId: string;
  target: CompanionTarget;
  failures: string[];
  metrics: {
    rawNrmsePercent: number;
    alignedNrmsePercent: number;
    rawSnrDb: number;
    alignedSnrDb: number;
    pearsonR: number;
    activeSpectralMaeDb: number;
    lagSamples: number;
    polarity: 1 | -1;
    gainScalar: number;
    lfoInitialPhase: number | null;
    circularLfoPhaseOffset: number | null;
  };
}

export function evaluateCompanionThresholds(
  spec: CompanionThresholdSpec,
  rawStage: AlignmentStageReport,
  finalStage: AlignmentStageReport
): CompanionThresholdEvaluation {
  const failures: string[] = [];

  const rawNrmse = rawStage.waveform.nrmsePercent;
  const alignedNrmse = finalStage.waveform.nrmsePercent;
  const rawSnr = rawStage.waveform.snrDb;
  const alignedSnr = finalStage.waveform.snrDb;
  const pearsonR = finalStage.waveform.pearsonCorrelation;
  const activeSpecMae = finalStage.spectral.activeSpectralMaeDb;
  const lag = finalStage.lagSamples;
  const polarity = finalStage.polarity;
  const gain = finalStage.gainScalar;
  const lfoPhase = finalStage.lfoInitialPhase;
  const circPhaseDist = lfoPhase !== null ? circularPhaseDistance(lfoPhase, 0.0) : null;

  if (!Number.isFinite(rawNrmse) || rawNrmse > spec.maxRawNrmsePercent) {
    failures.push(`rawNrmsePercent=${rawNrmse.toFixed(4)}% > ${spec.maxRawNrmsePercent}%`);
  }
  if (!Number.isFinite(alignedNrmse) || alignedNrmse > spec.maxAlignedNrmsePercent) {
    failures.push(
      `alignedNrmsePercent=${alignedNrmse.toFixed(4)}% > ${spec.maxAlignedNrmsePercent}%`
    );
  }
  if (!Number.isFinite(rawSnr) || rawSnr < spec.minRawSnrDb) {
    failures.push(`rawSnrDb=${rawSnr.toFixed(3)} dB < ${spec.minRawSnrDb} dB`);
  }
  if (!Number.isFinite(alignedSnr) || alignedSnr < spec.minAlignedSnrDb) {
    failures.push(`alignedSnrDb=${alignedSnr.toFixed(3)} dB < ${spec.minAlignedSnrDb} dB`);
  }
  if (!Number.isFinite(pearsonR) || pearsonR < spec.minPearsonR) {
    failures.push(`pearsonR=${pearsonR.toFixed(6)} < ${spec.minPearsonR}`);
  }
  if (!Number.isFinite(activeSpecMae) || activeSpecMae > spec.maxActiveSpectralMaeDb) {
    failures.push(
      `activeSpectralMaeDb=${activeSpecMae.toFixed(4)} dB > ${spec.maxActiveSpectralMaeDb} dB`
    );
  }
  if (Math.abs(lag) > spec.maxAbsLagSamples) {
    failures.push(`|lagSamples|=${Math.abs(lag)} > ${spec.maxAbsLagSamples}`);
  }
  if (polarity !== spec.expectedPolarity) {
    failures.push(`polarity=${polarity} !== expected ${spec.expectedPolarity}`);
  }
  if (!Number.isFinite(gain) || gain < spec.gainRange[0] || gain > spec.gainRange[1]) {
    failures.push(
      `gainScalar=${gain.toFixed(5)} outside [${spec.gainRange[0]}, ${spec.gainRange[1]}]`
    );
  }
  if (circPhaseDist !== null && circPhaseDist > spec.maxCircularLfoPhaseOffset) {
    failures.push(
      `circularLfoPhaseOffset=${circPhaseDist.toFixed(5)} > ${spec.maxCircularLfoPhaseOffset}`
    );
  }

  return {
    passed: failures.length === 0,
    exampleId: spec.exampleId,
    target: spec.target,
    failures,
    metrics: {
      rawNrmsePercent: rawNrmse,
      alignedNrmsePercent: alignedNrmse,
      rawSnrDb: rawSnr,
      alignedSnrDb: alignedSnr,
      pearsonR,
      activeSpectralMaeDb: activeSpecMae,
      lagSamples: lag,
      polarity,
      gainScalar: gain,
      lfoInitialPhase: lfoPhase,
      circularLfoPhaseOffset: circPhaseDist,
    },
  };
}

// ---------------------------------------------------------------------------
// M3.1.2.2 Reference File Integrity Verification
// ---------------------------------------------------------------------------

export interface ReferenceIntegrityResult {
  id: string;
  valid: boolean;
  sha256Expected: string | null;
  sha256Actual: string | null;
  sha256Verified: boolean;
  errors: string[];
}

export function verifyReferenceEntryIntegrity(
  entry: ReferenceEntry,
  sha256Actual: string | null,
  detectedAudio: ReferenceAudioMetadata | null,
  allEntries: ReadonlyArray<ReferenceEntry>
): ReferenceIntegrityResult {
  const errors: string[] = [];

  if (!entry.sha256Expected) {
    errors.push(`Missing pinned sha256Expected in manifest for ${entry.id}`);
  }
  const sha256Verified =
    Boolean(entry.sha256Expected) &&
    Boolean(sha256Actual) &&
    entry.sha256Expected === sha256Actual;

  if (entry.sha256Expected && sha256Actual && !sha256Verified) {
    errors.push(
      `SHA-256 mismatch for ${entry.id}: expected ${entry.sha256Expected}, got ${sha256Actual}`
    );
  }

  if (detectedAudio) {
    if (
      entry.audio.sampleRate !== null &&
      detectedAudio.sampleRate !== null &&
      detectedAudio.sampleRate !== entry.audio.sampleRate
    ) {
      errors.push(
        `Sample rate mismatch for ${entry.id}: expected ${entry.audio.sampleRate} Hz, got ${detectedAudio.sampleRate} Hz`
      );
    }
    if (
      entry.audio.channels !== null &&
      detectedAudio.channels !== null &&
      detectedAudio.channels !== entry.audio.channels
    ) {
      errors.push(
        `Channel count mismatch for ${entry.id}: expected ${entry.audio.channels} ch, got ${detectedAudio.channels} ch`
      );
    }
    if (
      entry.audio.bitsPerSample !== null &&
      detectedAudio.bitsPerSample !== null &&
      detectedAudio.bitsPerSample !== entry.audio.bitsPerSample
    ) {
      errors.push(
        `Bit depth mismatch for ${entry.id}: expected ${entry.audio.bitsPerSample}-bit, got ${detectedAudio.bitsPerSample}-bit`
      );
    }
    if (
      entry.audio.durationSec !== null &&
      detectedAudio.durationSec !== null &&
      Math.abs(detectedAudio.durationSec - entry.audio.durationSec) > 0.02
    ) {
      errors.push(
        `Duration mismatch for ${entry.id}: expected ${entry.audio.durationSec} s, got ${detectedAudio.durationSec} s`
      );
    }
  }

  if (entry.pairedDryInputId) {
    const dryEntry = allEntries.find((e) => e.id === entry.pairedDryInputId);
    if (!dryEntry) {
      errors.push(
        `Paired dry input '${entry.pairedDryInputId}' referenced by ${entry.id} not found in manifest`
      );
    } else if (
      entry.audio.sampleRate !== null &&
      dryEntry.audio.sampleRate !== null &&
      entry.audio.sampleRate !== dryEntry.audio.sampleRate
    ) {
      errors.push(
        `Paired dry input sample rate mismatch: ${entry.id} (${entry.audio.sampleRate} Hz) vs ${dryEntry.id} (${dryEntry.audio.sampleRate} Hz)`
      );
    }
  }

  return {
    id: entry.id,
    valid: errors.length === 0,
    sha256Expected: entry.sha256Expected,
    sha256Actual,
    sha256Verified,
    errors,
  };
}

// ---------------------------------------------------------------------------
// M3.1.2.4 Independent Analytical Golden JFET Vectors
// Precomputed analytically from DAFx-24 Table 1 (2N5952: Vp=-2.021, IS0=5.367e-3,
// lambda=4e-3 => beta = IS0 / Vp^2 = 0.0013140109013693674 S/V).
// Independent of production code so equation regressions are caught reliably.
// ---------------------------------------------------------------------------

export interface GoldenJfetVector {
  id: string;
  model: 'paper_reference' | 'smooth_musical';
  expectedRegion:
    | 'cutoff'
    | 'forward_ohmic'
    | 'forward_saturation'
    | 'reverse_ohmic'
    | 'reverse_saturation'
    | 'smooth_softplus';
  vgs: number;
  vds: number;
  expectedConductanceS: number;
  relTolerance: number;
  derivation: string;
}

export const INDEPENDENT_JFET_GOLDEN_VECTORS: ReadonlyArray<GoldenJfetVector> = [
  {
    id: 'paper_cutoff_forward',
    model: 'paper_reference',
    expectedRegion: 'cutoff',
    vgs: -2.2,
    vds: 0.3,
    expectedConductanceS: 1e-8,
    relTolerance: 1e-12,
    derivation: 'vgs - Vp = -0.179 <= 0 and vds >= 0 => exact GMIN = 1e-8 S',
  },
  {
    id: 'paper_cutoff_reverse',
    model: 'paper_reference',
    expectedRegion: 'cutoff',
    vgs: -2.3,
    vds: -0.2,
    expectedConductanceS: 1e-8,
    relTolerance: 1e-12,
    derivation: 'vgd - Vp = (-2.3 - (-0.2)) - (-2.021) = -0.079 <= 0 => exact GMIN = 1e-8 S',
  },
  {
    id: 'paper_forward_ohmic_center',
    model: 'paper_reference',
    expectedRegion: 'forward_ohmic',
    vgs: -1.85,
    vds: 0.05,
    // vov = 0.171, 2*vov - vds = 0.292, early = 1.0002, beta = 5.367e-3 / 2.021^2
    expectedConductanceS: 3.837679214364948e-4,
    relTolerance: 1e-11,
    derivation: 'beta * (2*(0.171) - 0.05) * (1 + 4e-3*0.05)',
  },
  {
    id: 'paper_forward_ohmic_zero_vds',
    model: 'paper_reference',
    expectedRegion: 'forward_ohmic',
    vgs: -1.85,
    vds: 0.0,
    // g = beta * 2 * 0.171 (R = 2225.230 Ohm)
    expectedConductanceS: 4.493917282683232e-4,
    relTolerance: 1e-11,
    derivation: 'Zero-Vds small-signal channel conductance at VLFO=3.25 V: 2*beta*0.171 (R = 2225.230 Ohm)',
  },
  {
    id: 'paper_forward_saturation',
    model: 'paper_reference',
    expectedRegion: 'forward_saturation',
    vgs: -1.85,
    vds: 0.5,
    // vov = 0.171, vds >= vov, early = 1.002
    expectedConductanceS: 7.699967750495094e-5,
    relTolerance: 1e-11,
    derivation: 'beta * (0.171)^2 * (1 + 4e-3*0.5) / 0.5',
  },
  {
    id: 'paper_reverse_ohmic',
    model: 'paper_reference',
    expectedRegion: 'reverse_ohmic',
    vgs: -1.85,
    vds: -0.1,
    // vov = 0.171 > 0, vsd = 0.1, earlyRev = 1.0004
    expectedConductanceS: 5.81025135532622e-4,
    relTolerance: 1e-11,
    derivation: 'beta * (2*0.171 + 0.1) * (1 + 4e-3*0.1)',
  },
  {
    id: 'paper_reverse_saturation',
    model: 'paper_reference',
    expectedRegion: 'reverse_saturation',
    vgs: -2.05,
    vds: -0.25,
    // vov = -0.029 <= 0, vgd - Vp = -0.029 + 0.25 = 0.221 > 0, vsd = 0.25, earlyRev = 1.001
    expectedConductanceS: 2.569671361608602e-4,
    relTolerance: 1e-11,
    derivation: 'beta * (0.221)^2 * (1 + 4e-3*0.25) / 0.25',
  },
  {
    id: 'smooth_musical_center',
    model: 'smooth_musical',
    expectedRegion: 'smooth_softplus',
    vgs: -1.85,
    vds: 0.1,
    // diff = 0.171, Vt = 0.028, Veff = 0.028 * ln(1 + exp(0.171/0.028)) = 0.17106233389383033
    // g0 = 2 * beta = 0.002628021802738735, early = 1.0004
    expectedConductanceS: 4.4973523413335755e-4,
    relTolerance: 1e-10,
    derivation: '(2*beta) * (0.028*ln(1+exp(0.171/0.028))) * (1 + 4e-3*0.1)',
  },
];

// ---------------------------------------------------------------------------
// M3.1.2.4 Explicit Scientific Claim Boundaries
// ---------------------------------------------------------------------------

export const M3_SCIENTIFIC_CLAIM_BOUNDARIES = {
  bitIdenticalInternalRegression: {
    scope: 'Deterministic IEEE-754 float64 repeatability across sample vs block processing, diagnostics ON/OFF, variable render quanta, and settled real-time adapter vs offline core.',
    verified: true,
    evidence: 'Automated DSP & real-time adapter unit/regression tests.',
  },
  matlabWdfReferenceAgreement: {
    scope: 'Agreement with Politecnico di Milano DAFx-24 MATLAB WDF companion audio renders (example1/2/3_ours.wav, Category 3).',
    verified: true,
    evidence: '63.0–64.5 dB aligned SNR, <=0.071% aligned NRMSE, <=0.002 dB active spectral MAE after linear alignment.',
  },
  spiceSimulationAgreement: {
    scope: 'Agreement with Politecnico di Milano LTspice full-schematic renders (example1/2/3_ltspice.wav, Category 2).',
    verified: true,
    evidence: '28.3–37.0 dB aligned SNR (matching authors MATLAB-vs-LTspice 28.3–37.0 dB floor). Local ngspice execution of references/spice/mxr_phase90_ideal.cir remains pending ngspice installation.',
  },
  physicalHardwareFidelity: {
    scope: 'Quantitative equivalence against a physical 1974 Script-Logo MXR Phase 90 pedal (Category 5).',
    verified: false,
    evidence: 'NOT CLAIMED — no calibrated open-licensed dry/wet physical pedal capture is present in this repository.',
  },
  subjectiveMusicalEvaluation: {
    scope: 'Exploratory A/B/X listening sessions in Reference Lab (Category 6).',
    verified: false,
    evidence: 'Exploratory aid only; a small non-significant A/B/X session does NOT prove perceptual transparency.',
  },
} as const;
