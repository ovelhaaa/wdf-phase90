/**
 * Wave Digital Filter (WDF) Core for the MXR Phase 90 (Milestone M2 Reference Core)
 *
 * Primary Scientific Reference:
 *   R. Giampiccolo, S. Del Moro, C. Eutizi, M. Massimi, O. Massi, and A. Bernardini,
 *   "Wave Digital Model of the MXR Phase 90 Based on a Time-Varying Resistor Approximation
 *    of JFET Elements", Proc. DAFx-24, Guildford, UK, 2024.
 *   Companion code (MIT): https://github.com/polimi-ispl/mxrphase90
 *
 * Complementary Musical/Literature References (explicitly isolated to 'vintage_musical' profile):
 *   - Eichas, Fink, Holters & Zölzer (DAFx14): JFET quad matching tolerance spread, RC-curved LFO.
 *   - Kiiski, Esqueda & Välimäki (DAFx16): Block-Logo feedback path (musical approximation here).
 *   - Huovilainen (DAFx05): Soft output saturation (musical approximation here).
 *
 * Architecture & Portability (M1.9 / M2.1 / M2.13 GeaStack Preparation):
 *   - Zero DOM, React, or Web Audio dependencies.
 *   - Full IEEE-754 float64 precision (Float64Array) with fixed-size preallocated buffers.
 *   - Pure scalar JFET conductance functions in hot loop (no temporary objects/strings in code).
 *   - Internal integer IDs for hot-loop branching while preserving string-union public API.
 *   - Monomorphic processBlockF64 / processBlockF32 with strict parameter validation.
 */

import {
  invertFlat2x2,
  invertFlat3x3,
  invertFlat4x4,
} from './wdfLinearAlgebra';

/**
 * M4 (-fno-exceptions / geatsc ready) integer status codes for non-throwing core APIs.
 */
export enum WdfStatusCode {
  OK = 0,
  ERR_INVALID_SAMPLE_RATE = 1,
  ERR_INVALID_PARAM_ID = 2,
  ERR_INVALID_PARAM_VALUE = 3,
  ERR_SINGULAR_MATRIX = 4,
  ERR_BUFFER_LENGTH_MISMATCH = 5,
}

// Static flat topology incidence tables (zero allocations during prepare/setupWDF)
const QV_IN_FLAT = new Float64Array([
  1, 0, -1, -1,
  0, 1, -1, -1,
]);
const QI_IN_FLAT = new Float64Array([
  1, 0, 0, -1,
  0, 1, 0, -1,
]);
const Q_OUT_FLAT = new Float64Array([
  1, 0, 0, -1, 1, -1,
  0, 1, 0, -1, 0, -1,
  0, 0, 1, 0, 0, -1,
]);

export interface JFETParams {
  Vp: number;     // Pinch-off voltage: -2.021 V (DAFx24 Table 1, 2N5952)
  IS0: number;    // Zero-bias saturation current: 5.367 mA (DAFx24 Table 1)
  lambda: number; // Channel-length modulation: 4e-3 V^-1 (DAFx24 Table 1)
}

export const DEFAULT_2N5952_PARAMS: Readonly<JFETParams> = {
  Vp: -2.021,
  IS0: 5.367e-3,
  lambda: 4e-3,
};

/** Physical SPICE GMIN conductance floor in cutoff (R_off = 100 MOhm). */
export const JFET_PAPER_GMIN = 1e-8;
/** Minimum conductance clamp for the experimental smooth_musical model (R_off = 10 MOhm). */
export const JFET_SMOOTH_GMIN = 1e-7;

export type ModelingProfile = 'paper_reference' | 'vintage_musical';
export type EffectiveProfileStatus =
  | 'paper_reference'
  | 'paper_reference_modified'
  | 'vintage_musical';
export type JfetModelType = 'paper_reference' | 'smooth_musical';
export type LfoShapeType = 'pure_triangle' | 'curved_analog';
export type OutputGainMode = 'stage3_analytical' | 'unity_total' | 'raw' | 'authors_mkup12';

export type JfetRegion =
  | 'cutoff'
  | 'forward_ohmic'
  | 'forward_saturation'
  | 'reverse_ohmic'
  | 'reverse_saturation'
  | 'smooth_softplus';

// Internal numeric IDs for monomorphic hot-loop dispatch (GeaStack M2.13)
const JFET_MODEL_PAPER_ID = 0;
const JFET_MODEL_SMOOTH_ID = 1;
const LFO_SHAPE_TRIANGLE_ID = 0;
const LFO_SHAPE_CURVED_ID = 1;

export interface WDFPhase90Parameters {
  profile: ModelingProfile;
  jfetModel: JfetModelType;
  speedHz: number;
  lfoOffset: number;                  // Default 3.25 V (DAFx24 Section 5)
  lfoAmplitude: number;               // Default 0.15 V (DAFx24 Section 5)
  lfoDutyCycle: number;               // Default 0.65 (65%, DAFx24 Section 5)
  lfoShape: LfoShapeType;             // 'pure_triangle' (DAFx24) vs 'curved_analog' (DAFx14)
  lfoFrozen: boolean;                 // Deterministic offline freeze for FR / THD analysis
  lfoFrozenPhase: number;             // [0, 1) phase used when lfoFrozen is true
  feedbackEnabled: boolean;           // false in paper_reference; optional musical approx in vintage_musical
  feedbackAmount: number;             // Musical approximation scalar (default 0.22 when enabled)
  activeStages: number;               // 4 in paper_reference; 1..4 selectable
  jfetParams: JFETParams;
  jfetMatchingSpread: number;         // 0.0 in paper_reference; e.g. 0.03 in vintage_musical
  analogWarmth: boolean;              // false in paper_reference; optional soft limiter in vintage_musical
  outputGainMode: OutputGainMode;     // 'stage3_analytical' (365/56), 'unity_total', 'raw' (1.0), 'authors_mkup12'
  extraDcBlockerEnabled: boolean;     // false by default (Stage 3 C3 blocks DC natively)
  initializeAtDcEquilibrium: boolean; // true = exact steady-state DC cap init; false = 0 V cold start
  diagnosticsEnabled: boolean;        // Toggleable to avoid diagnostic writes in tight real-time loops
}

export interface WDFPhase90Config extends Partial<WDFPhase90Parameters> {
  sampleRate?: number;
}

export interface ProfileStatusReport {
  baseProfile: ModelingProfile;
  effectiveProfile: EffectiveProfileStatus;
  isCanonicalPaperReference: boolean;
  divergentParameters: string[];
}

export interface WDFConfigurationSnapshot extends WDFPhase90Parameters {
  sampleRate: number;
  effectiveProfile: EffectiveProfileStatus;
  isCanonicalPaperReference: boolean;
  divergentParameters: string[];
  makeUpGainScalar: number;
  outputSignConvention: 'inverting_common_emitter' | 'non_inverting_matlab_mkup12';
}

export interface WDFSampleDiagnostics {
  vin: number;
  vout: number;                   // Output voltage under active outputGainMode
  voutRawStage3: number;          // Uncompensated Stage 3 voltage across R6 output load (-a5_out/2)
  /** Absolute physical node voltage V1 (rests at +5.100 V DC). Alias for v1Absolute. */
  v1: number;
  /** Absolute physical node voltage V2 after cascade (rests at +5.100 V DC). Alias for v2Absolute. */
  v2: number;
  v1Absolute: number;             // Physical absolute node voltage V1 (~+5.1 V + AC)
  v1Relative: number;             // Bias-relative AC voltage (V1 - Vref)
  v2Absolute: number;             // Physical absolute node voltage V2 (~+5.1 V + AC)
  v2Relative: number;             // Bias-relative AC voltage (V2 - Vref)
  stageOutputsAbsolute: number[]; // Physical absolute outputs after each stage 1..4
  vLfo: number;                   // Instantaneous LFO voltage (around 3.10 - 3.40 V)
  vgs: number;                    // Gate-source voltage v1 = vLfo - Vref (-2.00 to -1.70 V)
  rJfet: number[];                // Instantaneous JFET channel resistances for stages 0..3
  vds: number[];                  // Instantaneous drain-source voltages v2[k-1] for stages 0..3
  breakFreqs: number[];           // Theoretical all-pass break frequencies 1/(2*pi*(R5||R_JFET)*C2)
  stageVp: number[];              // Per-stage pinch-off voltage
  capacitorWaves: {
    c1WaveB: number;              // Stage 1 C1 incident wave b_in[1]
    c2WavesB: number[];           // Stage 2 C2 incident waves unit_b[0..3][3]
    c3WaveB: number;              // Stage 3 C3 incident wave b_out[2]
  };
}

export interface Stage2MatrixInspection {
  sampleRate: number;
  rJfet: number;
  g5: number;
  gC2: number;
  M_raw: number[][];
  M0_raw: number[][];
  M_equilibrated: number[][];
  M0_equilibrated: number[][];
}

export const PAPER_REFERENCE_PRESET: Readonly<WDFPhase90Parameters> = {
  profile: 'paper_reference',
  jfetModel: 'paper_reference',
  speedHz: 2.0,
  lfoOffset: 3.25,
  lfoAmplitude: 0.15,
  lfoDutyCycle: 0.65,
  lfoShape: 'pure_triangle',
  lfoFrozen: false,
  lfoFrozenPhase: 0.325, // Tri = 0 => VLFO = 3.25 V center bias
  feedbackEnabled: false,
  feedbackAmount: 0.22,
  activeStages: 4,
  jfetParams: { ...DEFAULT_2N5952_PARAMS },
  jfetMatchingSpread: 0.0,
  analogWarmth: false,
  outputGainMode: 'stage3_analytical',
  extraDcBlockerEnabled: false,
  initializeAtDcEquilibrium: true,
  diagnosticsEnabled: true,
};

export const VINTAGE_MUSICAL_PRESET: Readonly<WDFPhase90Parameters> = {
  profile: 'vintage_musical',
  jfetModel: 'smooth_musical',
  speedHz: 1.5,
  lfoOffset: 3.25,
  lfoAmplitude: 0.15,
  lfoDutyCycle: 0.65,
  lfoShape: 'curved_analog',
  lfoFrozen: false,
  lfoFrozenPhase: 0.325,
  feedbackEnabled: false,
  feedbackAmount: 0.22,
  activeStages: 4,
  jfetParams: { ...DEFAULT_2N5952_PARAMS },
  jfetMatchingSpread: 0.03,
  analogWarmth: true,
  outputGainMode: 'stage3_analytical',
  extraDcBlockerEnabled: false,
  initializeAtDcEquilibrium: true,
  diagnosticsEnabled: true,
};

// ---------------------------------------------------------------------------
// Pure Scalar Hot-Loop JFET Conductance Functions (M2.1.4.1 / M2.13)
// Single source of truth for equations — zero temporary objects or strings.
// ---------------------------------------------------------------------------

/**
 * Pure scalar DAFx-24 / SPICE Symmetric Shichman-Hodges n-channel JFET secant conductance (S).
 *
 * Regions:
 * - Forward mode (vds >= 0):
 *     Cutoff:      vgs - Vp <= 0            => g = JFET_PAPER_GMIN
 *     Ohmic:       0 <= vds < vgs - Vp      => g = beta * (2*(vgs-Vp) - vds) * (1 + lambda*vds)
 *     Saturation:  vds >= vgs - Vp > 0      => g = beta * (vgs-Vp)^2 * (1 + lambda*vds) / vds
 * - Reverse mode (vds < 0, vgd = vgs - vds, vsd = -vds > 0):
 *     Cutoff:      vgd - Vp <= 0            => g = JFET_PAPER_GMIN
 *     Rev Ohmic:   vgs - Vp > 0             => g = beta * (2*(vgs-Vp) + vsd) * (1 + lambda*vsd)
 *     Rev Sat:     vgs - Vp <= 0 < vgd - Vp => g = beta * (vgd-Vp)^2 * (1 + lambda*vsd) / vsd
 */
export function computeJfetConductancePaperReference(
  vgs: number,
  vds: number,
  Vp: number,
  IS0: number,
  lambda: number
): number {
  const beta = IS0 / (Vp * Vp);
  const vov = vgs - Vp;

  if (vds >= 0.0) {
    if (vov <= 0.0) {
      return JFET_PAPER_GMIN;
    }
    const early = 1.0 + lambda * vds;
    if (vds < vov) {
      const gRaw = beta * (2.0 * vov - vds) * early;
      return gRaw > JFET_PAPER_GMIN ? gRaw : JFET_PAPER_GMIN;
    }
    const gRaw = (beta * vov * vov * early) / vds;
    return gRaw > JFET_PAPER_GMIN ? gRaw : JFET_PAPER_GMIN;
  }

  // Reverse mode: vds < 0
  const vgdMinusVp = vov - vds;
  if (vgdMinusVp <= 0.0) {
    return JFET_PAPER_GMIN;
  }
  const vsd = -vds;
  const earlyRev = 1.0 + lambda * vsd;
  if (vov > 0.0) {
    const gRaw = beta * (2.0 * vov + vsd) * earlyRev;
    return gRaw > JFET_PAPER_GMIN ? gRaw : JFET_PAPER_GMIN;
  }
  const gRaw = (beta * vgdMinusVp * vgdMinusVp * earlyRev) / vsd;
  return gRaw > JFET_PAPER_GMIN ? gRaw : JFET_PAPER_GMIN;
}

/**
 * Pure scalar experimental musical JFET conductance ('smooth_musical', S).
 * NOT from DAFx-24: uses C-infinity softplus sub-threshold smoothing (Vt = 28 mV)
 * with symmetric |vds| Early modulation.
 */
export function computeJfetConductanceSmoothMusical(
  vgs: number,
  vds: number,
  Vp: number,
  IS0: number,
  lambda: number
): number {
  const diff = vgs - Vp;
  const Vt = 0.028;
  let Veff: number;
  if (diff > 0.25) {
    Veff = diff;
  } else if (diff < -0.25) {
    Veff = Vt * Math.exp(diff / Vt);
  } else {
    Veff = Vt * Math.log(1.0 + Math.exp(diff / Vt));
  }

  const g0 = (2.0 * IS0) / (Vp * Vp);
  const gRaw = g0 * Veff * (1.0 + lambda * Math.abs(vds));
  return gRaw > JFET_SMOOTH_GMIN ? gRaw : JFET_SMOOTH_GMIN;
}

/**
 * Diagnostic/UI JFET evaluator for 'paper_reference'.
 * Reuses computeJfetConductancePaperReference() directly (single equation source).
 */
export function evaluateJfetPaperReference(
  vgs: number,
  vds: number,
  Vp: number,
  IS0: number,
  lambda: number
): { conductance: number; resistance: number; id: number; region: JfetRegion } {
  const g = computeJfetConductancePaperReference(vgs, vds, Vp, IS0, lambda);
  const vov = vgs - Vp;
  let region: JfetRegion;
  if (vds >= 0.0) {
    if (vov <= 0.0) {
      region = 'cutoff';
    } else if (vds < vov) {
      region = 'forward_ohmic';
    } else {
      region = 'forward_saturation';
    }
  } else {
    const vgdMinusVp = vov - vds;
    if (vgdMinusVp <= 0.0) {
      region = 'cutoff';
    } else if (vov > 0.0) {
      region = 'reverse_ohmic';
    } else {
      region = 'reverse_saturation';
    }
  }
  return {
    conductance: g,
    resistance: 1.0 / g,
    id: g * vds,
    region,
  };
}

/**
 * Diagnostic/UI JFET evaluator for 'smooth_musical'.
 * Reuses computeJfetConductanceSmoothMusical() directly (single equation source).
 */
export function evaluateJfetSmoothMusical(
  vgs: number,
  vds: number,
  Vp: number,
  IS0: number,
  lambda: number
): { conductance: number; resistance: number; id: number; region: JfetRegion } {
  const g = computeJfetConductanceSmoothMusical(vgs, vds, Vp, IS0, lambda);
  return {
    conductance: g,
    resistance: 1.0 / g,
    id: g * vds,
    region: 'smooth_softplus',
  };
}

// ---------------------------------------------------------------------------
// Explicit Parameter Validation Helpers (M2.14)
// ---------------------------------------------------------------------------

function assertFiniteNumber(value: number, name: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`Invalid ${name}: expected finite number, received ${value}`);
  }
}

function validateJfetParams(params: JFETParams): void {
  assertFiniteNumber(params.Vp, 'jfetParams.Vp');
  if (params.Vp >= -1e-6) {
    throw new RangeError(
      `Invalid jfetParams.Vp (${params.Vp}): n-channel JFET pinch-off voltage must be strictly negative (< -1e-6 V)`
    );
  }
  assertFiniteNumber(params.IS0, 'jfetParams.IS0');
  if (params.IS0 <= 0) {
    throw new RangeError(`Invalid jfetParams.IS0 (${params.IS0}): saturation current must be > 0 A`);
  }
  assertFiniteNumber(params.lambda, 'jfetParams.lambda');
  if (params.lambda < 0) {
    throw new RangeError(`Invalid jfetParams.lambda (${params.lambda}): Early parameter must be >= 0`);
  }
}

export class MXRPhase90WDF {
  // -------------------------------------------------------------------------
  // Circuit Component Parameters (DAFx24 Section 3, Figs. 1, 2, 3)
  // -------------------------------------------------------------------------
  readonly R1 = 10000.0;    // 10 kOhm (Stage 1 input series resistor)
  readonly C1 = 0.01e-6;    // 10 nF   (Stage 1 AC coupling capacitor; fc = 33.16 Hz)
  readonly R2 = 470000.0;   // 470 kOhm (Stage 1 bias resistor to Vref)
  readonly Vref = 5.1;      // 5.1 V   (1N751 Zener reference voltage)
  readonly RL = 1e9;        // 1 GOhm  (Ideal load resistance on op-amp outputs)

  readonly R3 = 10000.0;    // 10 kOhm (Stage 2 op-amp inverting input resistor)
  readonly R4 = 10000.0;    // 10 kOhm (Stage 2 op-amp feedback resistor)
  readonly R5 = 24000.0;    // 24 kOhm (Stage 2 resistor in parallel with JFET)
  readonly C2 = 47e-9;      // 47 nF   (Stage 2 all-pass capacitor)
  readonly Rs = 1e-4;       // 100 uOhm (Small series resistance for voltage sources)

  readonly C3 = 47e-9;      // 47 nF   (Stage 3 output DC-blocking capacitor; fc = 17.38 Hz)
  readonly R6 = 150000.0;   // 150 kOhm (Stage 3 mixing & load resistors)
  readonly R7 = 56000.0;    // 56 kOhm (Stage 3 shunt resistor to GND)

  /**
   * Exact analytical passband attenuation of Stage 3 (Fig. 3 / Eq. 22):
   *   G_Stage3 = (R7 || R6) / (1.5*R6 + (R7 || R6)) = 56 / 365 ≈ 0.15342466
   * Reciprocal compensation restores 0.00 dB passband gain relative to V1.
   */
  readonly stage3AnalyticalCompGain = 365.0 / 56.0;
  /** Exact analytical total compensation including Stage 1 (R2 / (R1 + R2) = 470/480). */
  readonly totalAnalyticalCompGain = (365.0 / 56.0) * (480.0 / 470.0);
  /** Authors' polimi-ispl/mxrphase90 main.m empirical makeup scalar (non-inverting +12 * a_out[5]/2). */
  readonly authorsMatlabMkupGain = 12.0;

  get makeUpGain(): number {
    return this.cachedMakeUpGain;
  }

  // -------------------------------------------------------------------------
  // Active Configuration & Parameters
  // -------------------------------------------------------------------------
  fs: number = 44100;
  profile: ModelingProfile = 'paper_reference';
  jfetModel: JfetModelType = 'paper_reference';
  speedHz: number = 2.0;
  lfoOffset: number = 3.25;
  lfoAmplitude: number = 0.15;
  lfoDutyCycle: number = 0.65;
  lfoShape: LfoShapeType = 'pure_triangle';
  lfoFrozen: boolean = false;
  lfoFrozenPhase: number = 0.325;
  feedbackEnabled: boolean = false;
  feedbackAmount: number = 0.22;
  activeStages: number = 4;
  jfet: JFETParams = { ...DEFAULT_2N5952_PARAMS };
  jfetMatchingSpread: number = 0.0;
  analogWarmth: boolean = false;
  outputGainMode: OutputGainMode = 'stage3_analytical';
  extraDcBlockerEnabled: boolean = false;
  initializeAtDcEquilibrium: boolean = true;
  diagnosticsEnabled: boolean = true;

  // Internal numeric hot-loop dispatch flags (zero string comparisons in processSample)
  private jfetModelId: number = JFET_MODEL_PAPER_ID;
  private lfoShapeId: number = LFO_SHAPE_TRIANGLE_ID;
  private cachedMakeUpGain: number = 365.0 / 56.0;
  private outputSignMultiplier: number = -1.0; // -1 for inverting common-emitter, +1 for authors_mkup12

  // Stage-specific JFET parameters (DAFx14 tolerance spread, zeroed in paper_reference)
  private readonly stageVp = new Float64Array(4);
  private readonly stageIS0 = new Float64Array(4);
  private readonly stageToleranceDeltas = new Float64Array([-0.65, 0.75, -0.35, 0.45]);

  // Optional legacy extra DC blocker state (disabled by default; Stage 3 C3 blocks DC natively)
  private dcAlpha: number = 0.9968;
  private dcPrevIn: number = 0.0;
  private dcPrevOut: number = 0.0;

  // Precomputed Stage 1 (Input Buffer, 4-port Eq. 20)
  // Ports: 0=(Vin+R1, b0=-Vin), 1=(C1), 2=(RL -> V1), 3=(Vref+R2, b3=+Vref)
  private readonly S_in = new Float64Array(16);
  private readonly b_in = new Float64Array(4);

  // Precomputed Stage 2 (Equilibrated Sherman-Morrison for 8-port Eq. 21)
  private readonly M0_eq_inv = new Float64Array(16);
  private readonly smU = new Float64Array(4);
  private readonly smV = new Float64Array(4);
  private smAlpha: number = 0.0;
  private gC2: number = 0.0;
  private invGC2: number = 0.0;
  private rsGc2: number = 0.0;

  // Per-stage WDF states (fixed 4 stages, zero allocations)
  private readonly unit_c2_b = new Float64Array(4); // Incident wave b[3] of C2 for each stage
  private readonly unit_v2 = new Float64Array(4);   // 1-sample-delayed v_ds[k-1] for each stage

  // Precomputed Stage 3 (Output Mixer, 6-port Eq. 22)
  private readonly S_out = new Float64Array(36);
  private readonly b_out = new Float64Array(6);

  // M4 Static-memory preallocated flat scratch buffers for setupWDF() (zero heap allocs)
  private readonly setupInvZIn = new Float64Array(4);
  private readonly setupMIn = new Float64Array(4);
  private readonly setupMInInv = new Float64Array(4);
  private readonly setupM0Eq = new Float64Array(16);
  private readonly setupAug4x8 = new Float64Array(32);
  private readonly setupInvZOut = new Float64Array(6);
  private readonly setupMOut = new Float64Array(9);
  private readonly setupMOutInv = new Float64Array(9);

  // AC-coupled musical feedback state (prevV2Relative = V2 - Vref)
  private prevV2Relative: number = 0.0;

  // LFO state
  private lfoPhase: number = 0.0;
  private lfoSmoothState: number = 3.25;
  private lfoFilterAlpha: number = 0.05;

  // Diagnostics cache (preallocated, zero per-sample allocations)
  public readonly lastDiagnostics: WDFSampleDiagnostics;

  constructor(config: WDFPhase90Config = {}) {
    const initialProfile: ModelingProfile =
      config.profile ??
      (config.jfetModel === 'smooth_musical' ||
      config.lfoShape === 'curved_analog' ||
      config.analogWarmth === true ||
      (config.jfetMatchingSpread !== undefined && config.jfetMatchingSpread > 0)
        ? 'vintage_musical'
        : 'paper_reference');

    const preset =
      initialProfile === 'paper_reference' ? PAPER_REFERENCE_PRESET : VINTAGE_MUSICAL_PRESET;

    const initialSampleRate = config.sampleRate ?? 44100;
    assertFiniteNumber(initialSampleRate, 'sampleRate');
    if (initialSampleRate <= 0) {
      throw new RangeError(`Invalid sampleRate: ${initialSampleRate}`);
    }

    this.lastDiagnostics = {
      vin: 0,
      vout: 0,
      voutRawStage3: 0,
      v1: this.Vref,
      v2: this.Vref,
      v1Absolute: this.Vref,
      v1Relative: 0,
      v2Absolute: this.Vref,
      v2Relative: 0,
      stageOutputsAbsolute: [this.Vref, this.Vref, this.Vref, this.Vref],
      vLfo: preset.lfoOffset,
      vgs: preset.lfoOffset - this.Vref,
      rJfet: [2225, 2225, 2225, 2225],
      vds: [0, 0, 0, 0],
      breakFreqs: [1663, 1663, 1663, 1663],
      stageVp: [preset.jfetParams.Vp, preset.jfetParams.Vp, preset.jfetParams.Vp, preset.jfetParams.Vp],
      capacitorWaves: {
        c1WaveB: -this.Vref,
        c2WavesB: [0, 0, 0, 0],
        c3WaveB: -(this.R7 / (1.5 * this.R6 + this.R7)) * this.Vref,
      },
    };

    // Apply validated defaults + overrides through setParameters()
    this.setParameters({
      profile: initialProfile,
      jfetModel: config.jfetModel ?? preset.jfetModel,
      speedHz: config.speedHz ?? preset.speedHz,
      lfoOffset: config.lfoOffset ?? preset.lfoOffset,
      lfoAmplitude: config.lfoAmplitude ?? preset.lfoAmplitude,
      lfoDutyCycle: config.lfoDutyCycle ?? preset.lfoDutyCycle,
      lfoShape: config.lfoShape ?? preset.lfoShape,
      lfoFrozen: config.lfoFrozen ?? preset.lfoFrozen,
      lfoFrozenPhase: config.lfoFrozenPhase ?? preset.lfoFrozenPhase,
      feedbackEnabled: config.feedbackEnabled ?? preset.feedbackEnabled,
      feedbackAmount: config.feedbackAmount ?? preset.feedbackAmount,
      activeStages: config.activeStages ?? preset.activeStages,
      jfetParams: config.jfetParams ? { ...config.jfetParams } : { ...preset.jfetParams },
      jfetMatchingSpread: config.jfetMatchingSpread ?? preset.jfetMatchingSpread,
      analogWarmth: config.analogWarmth ?? preset.analogWarmth,
      outputGainMode: config.outputGainMode ?? preset.outputGainMode,
      extraDcBlockerEnabled: config.extraDcBlockerEnabled ?? preset.extraDcBlockerEnabled,
      initializeAtDcEquilibrium:
        config.initializeAtDcEquilibrium ?? preset.initializeAtDcEquilibrium,
      diagnosticsEnabled: config.diagnosticsEnabled ?? preset.diagnosticsEnabled,
    });

    this.prepare(initialSampleRate);
  }

  // -------------------------------------------------------------------------
  // Core GeaStack-Ready Lifecycle API (M1.9 / M2.1 / M2.13)
  // -------------------------------------------------------------------------

  /**
   * M4 non-throwing, -fno-exceptions-ready prepare returning WdfStatusCode.
   */
  public prepareChecked(sampleRate: number): WdfStatusCode {
    if (typeof sampleRate !== 'number' || !Number.isFinite(sampleRate) || sampleRate <= 0) {
      return WdfStatusCode.ERR_INVALID_SAMPLE_RATE;
    }
    this.fs = sampleRate;
    const status = this.setupWdfChecked();
    if (status !== WdfStatusCode.OK) {
      return status;
    }
    this.reset(this.initializeAtDcEquilibrium);
    return WdfStatusCode.OK;
  }

  public prepare(sampleRate: number): void {
    assertFiniteNumber(sampleRate, 'sampleRate');
    if (sampleRate <= 0) {
      throw new RangeError(`Invalid sampleRate: ${sampleRate}`);
    }
    const status = this.prepareChecked(sampleRate);
    if (status !== WdfStatusCode.OK) {
      throw new Error(`WDF matrix setup failed with status code ${status} at fs=${sampleRate}`);
    }
  }

  public reset(initializeAtDcEquilibrium: boolean = this.initializeAtDcEquilibrium): void {
    this.initializeAtDcEquilibrium = initializeAtDcEquilibrium;

    // Stage 1 C1 capacitor DC equilibrium: at vin = 0, i_C1 = 0 => v_C1 = -Vref => b_in[1] = -Vref
    this.b_in.fill(0);
    this.b_in[3] = this.Vref;
    this.b_in[1] = initializeAtDcEquilibrium ? -this.Vref : 0.0;

    // Stage 2 C2 capacitors & JFET vds DC equilibrium: Vps_in = Vref => v_C2 = 0, v_ds = 0
    this.unit_c2_b.fill(0);
    this.unit_v2.fill(0);

    // Stage 3 C3 capacitor DC equilibrium: V1 = V2 = Vref => v_C3 = v_R7 = -(R7 / (1.5*R6 + R7)) * Vref
    this.b_out.fill(0);
    this.b_out[2] = initializeAtDcEquilibrium
      ? -(this.R7 / (1.5 * this.R6 + this.R7)) * this.Vref
      : 0.0;

    this.prevV2Relative = 0.0;
    this.dcPrevIn = 0.0;
    this.dcPrevOut = 0.0;
    this.lfoPhase = 0.0;
    this.lfoSmoothState = this.lfoOffset;

    if (this.diagnosticsEnabled) {
      const restV = initializeAtDcEquilibrium ? this.Vref : 0.0;
      this.lastDiagnostics.vin = 0;
      this.lastDiagnostics.vout = 0;
      this.lastDiagnostics.voutRawStage3 = 0;
      this.lastDiagnostics.v1 = restV;
      this.lastDiagnostics.v2 = restV;
      this.lastDiagnostics.v1Absolute = restV;
      this.lastDiagnostics.v1Relative = restV - this.Vref;
      this.lastDiagnostics.v2Absolute = restV;
      this.lastDiagnostics.v2Relative = restV - this.Vref;
      this.lastDiagnostics.vLfo = this.lfoOffset;
      this.lastDiagnostics.vgs = this.lfoOffset - this.Vref;
      for (let u = 0; u < 4; u++) {
        this.lastDiagnostics.stageOutputsAbsolute[u] = restV;
        this.lastDiagnostics.vds[u] = 0;
        this.lastDiagnostics.capacitorWaves.c2WavesB[u] = 0;
      }
      this.lastDiagnostics.capacitorWaves.c1WaveB = this.b_in[1];
      this.lastDiagnostics.capacitorWaves.c3WaveB = this.b_out[2];
    }
  }

  public setProfile(profile: ModelingProfile): void {
    const preset = profile === 'paper_reference' ? PAPER_REFERENCE_PRESET : VINTAGE_MUSICAL_PRESET;
    this.setParameters({
      ...preset,
      jfetParams: { ...preset.jfetParams },
    });
  }

  /**
   * M2.1.4.4 Profile Canonicality Inspection:
   * Distinguishes canonical 'paper_reference', 'paper_reference_modified' (when any
   * physical circuit/model parameter diverges from PAPER_REFERENCE_PRESET), and 'vintage_musical'.
   */
  public getProfileStatus(): ProfileStatusReport {
    if (this.profile === 'vintage_musical') {
      return {
        baseProfile: 'vintage_musical',
        effectiveProfile: 'vintage_musical',
        isCanonicalPaperReference: false,
        divergentParameters: [],
      };
    }

    const divergent: string[] = [];
    if (this.jfetModel !== PAPER_REFERENCE_PRESET.jfetModel) {
      divergent.push(`jfetModel=${this.jfetModel} (canonical: ${PAPER_REFERENCE_PRESET.jfetModel})`);
    }
    if (this.lfoShape !== PAPER_REFERENCE_PRESET.lfoShape) {
      divergent.push(`lfoShape=${this.lfoShape} (canonical: ${PAPER_REFERENCE_PRESET.lfoShape})`);
    }
    if (this.lfoOffset !== PAPER_REFERENCE_PRESET.lfoOffset) {
      divergent.push(`lfoOffset=${this.lfoOffset} (canonical: ${PAPER_REFERENCE_PRESET.lfoOffset})`);
    }
    if (this.lfoAmplitude !== PAPER_REFERENCE_PRESET.lfoAmplitude) {
      divergent.push(
        `lfoAmplitude=${this.lfoAmplitude} (canonical: ${PAPER_REFERENCE_PRESET.lfoAmplitude})`
      );
    }
    if (this.lfoDutyCycle !== PAPER_REFERENCE_PRESET.lfoDutyCycle) {
      divergent.push(
        `lfoDutyCycle=${this.lfoDutyCycle} (canonical: ${PAPER_REFERENCE_PRESET.lfoDutyCycle})`
      );
    }
    if (this.feedbackEnabled !== PAPER_REFERENCE_PRESET.feedbackEnabled) {
      divergent.push(`feedbackEnabled=${this.feedbackEnabled} (canonical: false)`);
    }
    if (this.activeStages !== PAPER_REFERENCE_PRESET.activeStages) {
      divergent.push(`activeStages=${this.activeStages} (canonical: 4)`);
    }
    if (this.jfetMatchingSpread !== PAPER_REFERENCE_PRESET.jfetMatchingSpread) {
      divergent.push(`jfetMatchingSpread=${this.jfetMatchingSpread} (canonical: 0)`);
    }
    if (this.analogWarmth !== PAPER_REFERENCE_PRESET.analogWarmth) {
      divergent.push(`analogWarmth=${this.analogWarmth} (canonical: false)`);
    }
    if (this.extraDcBlockerEnabled !== PAPER_REFERENCE_PRESET.extraDcBlockerEnabled) {
      divergent.push(`extraDcBlockerEnabled=${this.extraDcBlockerEnabled} (canonical: false)`);
    }
    if (
      this.jfet.Vp !== DEFAULT_2N5952_PARAMS.Vp ||
      this.jfet.IS0 !== DEFAULT_2N5952_PARAMS.IS0 ||
      this.jfet.lambda !== DEFAULT_2N5952_PARAMS.lambda
    ) {
      divergent.push(
        `jfetParams=(Vp=${this.jfet.Vp}, IS0=${this.jfet.IS0}, lambda=${this.jfet.lambda})`
      );
    }

    return {
      baseProfile: 'paper_reference',
      effectiveProfile: divergent.length === 0 ? 'paper_reference' : 'paper_reference_modified',
      isCanonicalPaperReference: divergent.length === 0,
      divergentParameters: divergent,
    };
  }

  /**
   * Returns a complete reproducible snapshot of the active DSP configuration for scientific reports.
   */
  public getConfigurationSnapshot(): WDFConfigurationSnapshot {
    const status = this.getProfileStatus();
    return {
      sampleRate: this.fs,
      profile: this.profile,
      effectiveProfile: status.effectiveProfile,
      isCanonicalPaperReference: status.isCanonicalPaperReference,
      divergentParameters: status.divergentParameters,
      jfetModel: this.jfetModel,
      speedHz: this.speedHz,
      lfoOffset: this.lfoOffset,
      lfoAmplitude: this.lfoAmplitude,
      lfoDutyCycle: this.lfoDutyCycle,
      lfoShape: this.lfoShape,
      lfoFrozen: this.lfoFrozen,
      lfoFrozenPhase: this.lfoFrozenPhase,
      feedbackEnabled: this.feedbackEnabled,
      feedbackAmount: this.feedbackAmount,
      activeStages: this.activeStages,
      jfetParams: { ...this.jfet },
      jfetMatchingSpread: this.jfetMatchingSpread,
      analogWarmth: this.analogWarmth,
      outputGainMode: this.outputGainMode,
      makeUpGainScalar: this.cachedMakeUpGain,
      outputSignConvention:
        this.outputGainMode === 'authors_mkup12'
          ? 'non_inverting_matlab_mkup12'
          : 'inverting_common_emitter',
      extraDcBlockerEnabled: this.extraDcBlockerEnabled,
      initializeAtDcEquilibrium: this.initializeAtDcEquilibrium,
      diagnosticsEnabled: this.diagnosticsEnabled,
    };
  }

  private syncInternalIds(): void {
    this.jfetModelId =
      this.jfetModel === 'paper_reference' ? JFET_MODEL_PAPER_ID : JFET_MODEL_SMOOTH_ID;
    this.lfoShapeId =
      this.lfoShape === 'pure_triangle' ? LFO_SHAPE_TRIANGLE_ID : LFO_SHAPE_CURVED_ID;

    if (this.outputGainMode === 'raw') {
      this.cachedMakeUpGain = 1.0;
      this.outputSignMultiplier = -1.0;
    } else if (this.outputGainMode === 'unity_total') {
      this.cachedMakeUpGain = this.totalAnalyticalCompGain;
      this.outputSignMultiplier = -1.0;
    } else if (this.outputGainMode === 'authors_mkup12') {
      this.cachedMakeUpGain = this.authorsMatlabMkupGain;
      this.outputSignMultiplier = 1.0; // Matches polimi-ispl main.m: mkupGain * (a_out(6))/2
    } else {
      this.cachedMakeUpGain = this.stage3AnalyticalCompGain;
      this.outputSignMultiplier = -1.0;
    }
  }

  public setParameters(params: Partial<WDFPhase90Parameters>): void {
    if (params.profile !== undefined) this.profile = params.profile;
    if (params.jfetModel !== undefined) this.jfetModel = params.jfetModel;
    if (params.speedHz !== undefined) this.setSpeed(params.speedHz);
    if (params.lfoOffset !== undefined) {
      assertFiniteNumber(params.lfoOffset, 'lfoOffset');
      this.lfoOffset = params.lfoOffset;
    }
    if (params.lfoAmplitude !== undefined) {
      assertFiniteNumber(params.lfoAmplitude, 'lfoAmplitude');
      if (params.lfoAmplitude < 0) {
        throw new RangeError(`Invalid lfoAmplitude (${params.lfoAmplitude}): must be >= 0`);
      }
      this.lfoAmplitude = params.lfoAmplitude;
    }
    if (params.lfoDutyCycle !== undefined) {
      assertFiniteNumber(params.lfoDutyCycle, 'lfoDutyCycle');
      if (params.lfoDutyCycle <= 0.0 || params.lfoDutyCycle >= 1.0) {
        throw new RangeError(
          `Invalid lfoDutyCycle (${params.lfoDutyCycle}): must lie strictly within (0, 1)`
        );
      }
      this.lfoDutyCycle = params.lfoDutyCycle;
    }
    if (params.lfoShape !== undefined) this.lfoShape = params.lfoShape;
    if (params.lfoFrozen !== undefined) this.lfoFrozen = params.lfoFrozen;
    if (params.lfoFrozenPhase !== undefined) {
      assertFiniteNumber(params.lfoFrozenPhase, 'lfoFrozenPhase');
      const p = params.lfoFrozenPhase % 1.0;
      this.lfoFrozenPhase = p < 0 ? p + 1.0 : p;
    }
    if (params.feedbackEnabled !== undefined) this.feedbackEnabled = params.feedbackEnabled;
    if (params.feedbackAmount !== undefined) {
      assertFiniteNumber(params.feedbackAmount, 'feedbackAmount');
      if (params.feedbackAmount < 0 || params.feedbackAmount > 0.95) {
        throw new RangeError(
          `Invalid feedbackAmount (${params.feedbackAmount}): must lie in [0, 0.95]`
        );
      }
      this.feedbackAmount = params.feedbackAmount;
    }
    if (params.activeStages !== undefined) this.setActiveStages(params.activeStages);
    if (params.jfetParams !== undefined) {
      const merged: JFETParams = { ...this.jfet, ...params.jfetParams };
      validateJfetParams(merged);
      this.jfet = merged;
      this.updateStageJfetParams();
    }
    if (params.jfetMatchingSpread !== undefined) {
      this.setJfetMatchingSpread(params.jfetMatchingSpread);
    }
    if (params.analogWarmth !== undefined) this.analogWarmth = params.analogWarmth;
    if (params.outputGainMode !== undefined) this.outputGainMode = params.outputGainMode;
    if (params.extraDcBlockerEnabled !== undefined) {
      this.extraDcBlockerEnabled = params.extraDcBlockerEnabled;
    }
    if (params.initializeAtDcEquilibrium !== undefined) {
      this.initializeAtDcEquilibrium = params.initializeAtDcEquilibrium;
    }
    if (params.diagnosticsEnabled !== undefined) {
      this.diagnosticsEnabled = params.diagnosticsEnabled;
    }
    this.syncInternalIds();
  }

  public setLfoFrozen(frozen: boolean, phase?: number): void {
    this.lfoFrozen = frozen;
    if (phase !== undefined) {
      assertFiniteNumber(phase, 'lfoFrozenPhase');
      const p = phase % 1.0;
      this.lfoFrozenPhase = p < 0 ? p + 1.0 : p;
      this.lfoPhase = this.lfoFrozenPhase;
    }
  }

  public setLfoPhase(phase: number): void {
    assertFiniteNumber(phase, 'lfoPhase');
    const p = phase % 1.0;
    this.lfoPhase = p < 0 ? p + 1.0 : p;
    this.lfoSmoothState =
      this.lfoOffset + this.lfoAmplitude * this.evaluateTriangle(this.lfoPhase);
  }

  public getLfoPhase(): number {
    return this.lfoPhase;
  }

  public setDiagnosticsEnabled(enabled: boolean): void {
    this.diagnosticsEnabled = enabled;
  }

  public getDiagnostics(): Readonly<WDFSampleDiagnostics> {
    return this.lastDiagnostics;
  }

  // -------------------------------------------------------------------------
  // M3.10 Minimal Host-Independent Numeric Parameter Contract (GeaStack-ready)
  // Matches Phase90ParamId integer IDs without importing host/audio modules.
  // -------------------------------------------------------------------------

  /**
   * M4 non-throwing, -fno-exceptions-ready numeric parameter setter returning WdfStatusCode.
   * Mirrors the native C++17 `MXRPhase90WdfCore::setParameterChecked` contract 1:1.
   */
  public setParameterChecked(parameterId: number, value: number): WdfStatusCode {
    if (typeof parameterId !== 'number' || !Number.isFinite(parameterId)) {
      return WdfStatusCode.ERR_INVALID_PARAM_ID;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
    }
    switch (parameterId) {
      case 0: // LFO_RATE_HZ
        if (value < 0.0 || value > 50.0) return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        this.speedHz = value;
        return WdfStatusCode.OK;
      case 1: // LFO_BIAS_V
        if (value < 2.0 || value > 4.5) return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        this.lfoOffset = value;
        return WdfStatusCode.OK;
      case 2: // LFO_AMPLITUDE_V
        if (value < 0.0) return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        this.lfoAmplitude = value;
        return WdfStatusCode.OK;
      case 3: // LFO_DUTY_CYCLE
        if (value <= 0.0 || value >= 1.0) return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        this.lfoDutyCycle = value;
        return WdfStatusCode.OK;
      case 4: // FEEDBACK_AMOUNT
        if (value < 0.0 || value > 0.95) return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        this.feedbackAmount = value;
        return WdfStatusCode.OK;
      case 10: // PROFILE
        if (value !== 0 && value !== 1) return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        this.setProfile(value === 0 ? 'paper_reference' : 'vintage_musical');
        return WdfStatusCode.OK;
      case 11: // JFET_MODEL
        if (value !== 0 && value !== 1) return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        this.jfetModel = value === 0 ? 'paper_reference' : 'smooth_musical';
        this.syncInternalIds();
        return WdfStatusCode.OK;
      case 12: // ACTIVE_STAGES
        if (!Number.isInteger(value) || value < 1 || value > 4) {
          return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        }
        this.activeStages = value;
        return WdfStatusCode.OK;
      case 13: // FEEDBACK_ENABLED
        this.feedbackEnabled = value !== 0;
        return WdfStatusCode.OK;
      case 14: // LFO_SHAPE
        if (value !== 0 && value !== 1) return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        this.lfoShape = value === 0 ? 'pure_triangle' : 'curved_analog';
        this.syncInternalIds();
        return WdfStatusCode.OK;
      case 15: // JFET_MATCHING_SPREAD
        if (value < 0.0 || value > 0.25) return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        this.jfetMatchingSpread = value;
        this.updateStageJfetParams();
        return WdfStatusCode.OK;
      case 16: // ANALOG_WARMTH
        this.analogWarmth = value !== 0;
        return WdfStatusCode.OK;
      case 17: // OUTPUT_GAIN_MODE
        if (value === 0) this.outputGainMode = 'stage3_analytical';
        else if (value === 1) this.outputGainMode = 'unity_total';
        else if (value === 2) this.outputGainMode = 'raw';
        else if (value === 3) this.outputGainMode = 'authors_mkup12';
        else return WdfStatusCode.ERR_INVALID_PARAM_VALUE;
        this.syncInternalIds();
        return WdfStatusCode.OK;
      case 22: // EXTRA_DC_BLOCKER
        this.extraDcBlockerEnabled = value !== 0;
        return WdfStatusCode.OK;
      case 23: // LFO_FROZEN
        this.lfoFrozen = value !== 0;
        return WdfStatusCode.OK;
      case 24: // LFO_FROZEN_PHASE
        {
          const p = value % 1.0;
          this.lfoFrozenPhase = p < 0 ? p + 1.0 : p;
          this.lfoPhase = this.lfoFrozenPhase;
        }
        return WdfStatusCode.OK;
      case 30: // SAMPLE_RATE
        return this.prepareChecked(value);
      case 31: // INIT_AT_DC_EQUILIBRIUM
        this.initializeAtDcEquilibrium = value !== 0;
        return WdfStatusCode.OK;
      case 41: // DIAGNOSTICS_ENABLED
        this.diagnosticsEnabled = value !== 0;
        return WdfStatusCode.OK;
      default:
        return WdfStatusCode.ERR_INVALID_PARAM_ID;
    }
  }

  public setParameter(parameterId: number, value: number): void {
    assertFiniteNumber(parameterId, 'parameterId');
    assertFiniteNumber(value, 'parameterValue');
    const status = this.setParameterChecked(parameterId, value);
    if (status === WdfStatusCode.ERR_INVALID_PARAM_ID) {
      throw new RangeError(`Unsupported MXRPhase90WDF parameterId: ${parameterId}`);
    }
    if (status !== WdfStatusCode.OK) {
      throw new RangeError(
        `Invalid parameter value (${value}) for parameterId=${parameterId} (status=${status})`
      );
    }
  }

  public getParameter(parameterId: number): number {
    switch (parameterId) {
      case 0:
        return this.speedHz;
      case 1:
        return this.lfoOffset;
      case 2:
        return this.lfoAmplitude;
      case 3:
        return this.lfoDutyCycle;
      case 4:
        return this.feedbackAmount;
      case 10:
        return this.profile === 'paper_reference' ? 0 : 1;
      case 11:
        return this.jfetModel === 'paper_reference' ? 0 : 1;
      case 12:
        return this.activeStages;
      case 13:
        return this.feedbackEnabled ? 1 : 0;
      case 14:
        return this.lfoShape === 'pure_triangle' ? 0 : 1;
      case 15:
        return this.jfetMatchingSpread;
      case 16:
        return this.analogWarmth ? 1 : 0;
      case 17:
        if (this.outputGainMode === 'stage3_analytical') return 0;
        if (this.outputGainMode === 'unity_total') return 1;
        if (this.outputGainMode === 'raw') return 2;
        return 3;
      case 22:
        return this.extraDcBlockerEnabled ? 1 : 0;
      case 23:
        return this.lfoFrozen ? 1 : 0;
      case 24:
        return this.lfoFrozenPhase;
      case 30:
        return this.fs;
      case 31:
        return this.initializeAtDcEquilibrium ? 1 : 0;
      case 41:
        return this.diagnosticsEnabled ? 1 : 0;
      default:
        throw new RangeError(`Unsupported MXRPhase90WDF parameterId: ${parameterId}`);
    }
  }

  // -------------------------------------------------------------------------
  // Backwards-Compatible Setter Wrappers (with M2.14 Validation)
  // -------------------------------------------------------------------------

  public setSampleRate(fs: number): void {
    assertFiniteNumber(fs, 'sampleRate');
    if (fs <= 0) {
      throw new RangeError(`Invalid sampleRate: ${fs}`);
    }
    if (this.fs !== fs) {
      this.prepare(fs);
    }
  }

  public setSpeed(speedHz: number): void {
    assertFiniteNumber(speedHz, 'speedHz');
    if (speedHz < 0 || speedHz > 50.0) {
      throw new RangeError(`Invalid speedHz (${speedHz}): must lie in [0, 50] Hz`);
    }
    this.speedHz = speedHz;
  }

  public setLfoParams(offset: number, amplitude: number, dutyCycle: number): void {
    assertFiniteNumber(offset, 'lfoOffset');
    assertFiniteNumber(amplitude, 'lfoAmplitude');
    assertFiniteNumber(dutyCycle, 'lfoDutyCycle');
    if (amplitude < 0) {
      throw new RangeError(`Invalid lfoAmplitude (${amplitude}): must be >= 0`);
    }
    if (dutyCycle <= 0.0 || dutyCycle >= 1.0) {
      throw new RangeError(`Invalid lfoDutyCycle (${dutyCycle}): must lie strictly within (0, 1)`);
    }
    this.lfoOffset = offset;
    this.lfoAmplitude = amplitude;
    this.lfoDutyCycle = dutyCycle;
  }

  public setLfoShape(shape: LfoShapeType): void {
    this.lfoShape = shape;
    this.syncInternalIds();
  }

  public setJfetModel(model: JfetModelType): void {
    this.jfetModel = model;
    this.syncInternalIds();
  }

  public setJfetMatchingSpread(spread: number): void {
    assertFiniteNumber(spread, 'jfetMatchingSpread');
    if (spread < 0 || spread > 0.25) {
      throw new RangeError(`Invalid jfetMatchingSpread (${spread}): must lie in [0, 0.25]`);
    }
    this.jfetMatchingSpread = spread;
    this.updateStageJfetParams();
  }

  public setBiasVoltage(vBias: number): void {
    assertFiniteNumber(vBias, 'biasVoltage');
    if (vBias < 2.0 || vBias > 4.5) {
      throw new RangeError(`Invalid biasVoltage (${vBias}): must lie in [2.0, 4.5] V`);
    }
    this.lfoOffset = vBias;
  }

  public setAnalogWarmth(enabled: boolean): void {
    this.analogWarmth = enabled;
  }

  public setFeedback(enabled: boolean): void {
    this.feedbackEnabled = enabled;
  }

  public setActiveStages(stages: number): void {
    assertFiniteNumber(stages, 'activeStages');
    if (!Number.isInteger(stages) || stages < 1 || stages > 4) {
      throw new RangeError(`Invalid activeStages (${stages}): must be an integer in [1, 4]`);
    }
    this.activeStages = stages;
  }

  public setJFETParams(params: Partial<JFETParams>): void {
    const merged: JFETParams = { ...this.jfet, ...params };
    validateJfetParams(merged);
    this.jfet = merged;
    this.updateStageJfetParams();
  }

  public resetState(): void {
    this.reset(this.initializeAtDcEquilibrium);
  }

  private updateStageJfetParams(): void {
    for (let u = 0; u < 4; u++) {
      const delta = this.stageToleranceDeltas[u];
      this.stageVp[u] = this.jfet.Vp * (1.0 + this.jfetMatchingSpread * delta);
      this.stageIS0[u] = this.jfet.IS0 * (1.0 - this.jfetMatchingSpread * delta);
      if (this.lastDiagnostics) {
        this.lastDiagnostics.stageVp[u] = this.stageVp[u];
      }
    }
  }

  // -------------------------------------------------------------------------
  // WDF Matrix Precomputation (Eqs. 4, 6, 20, 21, 22 + M1.6 Equilibration)
  // -------------------------------------------------------------------------

  /**
   * M4 zero-allocation static-memory WDF matrix precomputation using flat Float64Arrays.
   * Returns WdfStatusCode.OK or WdfStatusCode.ERR_SINGULAR_MATRIX (no exceptions thrown).
   */
  private setupWdfChecked(): WdfStatusCode {
    const dt = 1.0 / this.fs;

    // Optional legacy 22 Hz HPF coefficient (unused when extraDcBlockerEnabled = false)
    const rcDc = 1.0 / (2.0 * Math.PI * 22.0);
    this.dcAlpha = rcDc / (rcDc + dt);

    // LFO RC smoothing coefficient for 'curved_analog' mode (tau = 35 ms)
    const rcLfo = 0.035;
    this.lfoFilterAlpha = 1.0 - Math.exp(-dt / rcLfo);

    // -----------------------------------------------------------------------
    // 1. Stage 1: Input Buffer (DAFx24 Fig. 1, Eq. 20) — Flat Float64Array
    // -----------------------------------------------------------------------
    const invZIn = this.setupInvZIn;
    invZIn[0] = 1.0 / this.R1;
    invZIn[1] = 2.0 * this.fs * this.C1;
    invZIn[2] = 1.0 / this.RL;
    invZIn[3] = 1.0 / this.R2;

    const mIn = this.setupMIn;
    for (let r = 0; r < 2; r++) {
      const rOff = r * 4;
      for (let c = 0; c < 2; c++) {
        const cOff = c * 4;
        let sum = 0.0;
        for (let k = 0; k < 4; k++) {
          sum += QI_IN_FLAT[rOff + k] * invZIn[k] * QV_IN_FLAT[cOff + k];
        }
        mIn[r * 2 + c] = sum;
      }
    }
    const mInInv = this.setupMInInv;
    if (invertFlat2x2(mIn, mInInv) !== 0) {
      return WdfStatusCode.ERR_SINGULAR_MATRIX;
    }

    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        let sum = 0.0;
        for (let r = 0; r < 2; r++) {
          const qvRI = QV_IN_FLAT[r * 4 + i];
          for (let c = 0; c < 2; c++) {
            sum += qvRI * mInInv[r * 2 + c] * QI_IN_FLAT[c * 4 + j] * invZIn[j];
          }
        }
        this.S_in[i * 4 + j] = 2.0 * sum - (i === j ? 1.0 : 0.0);
      }
    }

    // -----------------------------------------------------------------------
    // 2. Stage 2: Phase-Shifting Unit (DAFx24 Fig. 2(b), Eq. 21) — Flat Float64Array
    // -----------------------------------------------------------------------
    this.gC2 = 2.0 * this.fs * this.C2;
    this.invGC2 = 1.0 / this.gC2;
    this.rsGc2 = this.Rs * this.gC2;

    const gR3 = 1.0 / this.R3;
    const gR4 = 1.0 / this.R4;
    const gR5 = 1.0 / this.R5;

    const m0Eq = this.setupM0Eq;
    m0Eq[0] = 1.0; m0Eq[1] = 0.0;              m0Eq[2] = 0.0; m0Eq[3] = -this.Rs * (gR3 + this.gC2);
    m0Eq[4] = 0.0; m0Eq[5] = gR5 * this.invGC2; m0Eq[6] = 0.0; m0Eq[7] = -1.0;
    m0Eq[8] = 0.0; m0Eq[9] = 0.0;              m0Eq[10] = 1.0; m0Eq[11] = -gR3 / gR4;
    m0Eq[12] = 0.0; m0Eq[13] = 1.0;            m0Eq[14] = 0.0; m0Eq[15] = 1.0 + this.Rs * (gR3 + 2.0 * this.gC2);

    if (invertFlat4x4(m0Eq, this.M0_eq_inv, this.setupAug4x8) !== 0) {
      return WdfStatusCode.ERR_SINGULAR_MATRIX;
    }

    // Sherman-Morrison rank-1 vectors for M_eq(g5) = M0_eq + (g5/gC2) * e1 * e1^T
    this.smU[0] = this.M0_eq_inv[1];
    this.smU[1] = this.M0_eq_inv[5];
    this.smU[2] = this.M0_eq_inv[9];
    this.smU[3] = this.M0_eq_inv[13];

    this.smV[0] = this.M0_eq_inv[4];
    this.smV[1] = this.M0_eq_inv[5];
    this.smV[2] = this.M0_eq_inv[6];
    this.smV[3] = this.M0_eq_inv[7];

    this.smAlpha = this.M0_eq_inv[5];

    // -----------------------------------------------------------------------
    // 3. Stage 3: Output Mixer & High-Pass Filter (DAFx24 Fig. 3, Eq. 22) — Flat Float64Array
    // -----------------------------------------------------------------------
    const invZOut = this.setupInvZOut;
    invZOut[0] = 1.0 / this.R6;
    invZOut[1] = 1.0 / this.R6;
    invZOut[2] = 2.0 * this.fs * this.C3;
    invZOut[3] = 1.0 / this.R7;
    invZOut[4] = 1.0 / this.R6;
    invZOut[5] = 1.0 / this.R6;

    const mOut = this.setupMOut;
    for (let r = 0; r < 3; r++) {
      const rOff = r * 6;
      for (let c = 0; c < 3; c++) {
        const cOff = c * 6;
        let sum = 0.0;
        for (let k = 0; k < 6; k++) {
          sum += Q_OUT_FLAT[rOff + k] * invZOut[k] * Q_OUT_FLAT[cOff + k];
        }
        mOut[r * 3 + c] = sum;
      }
    }
    const mOutInv = this.setupMOutInv;
    if (invertFlat3x3(mOut, mOutInv) !== 0) {
      return WdfStatusCode.ERR_SINGULAR_MATRIX;
    }

    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        let sum = 0.0;
        for (let r = 0; r < 3; r++) {
          const qRI = Q_OUT_FLAT[r * 6 + i];
          for (let c = 0; c < 3; c++) {
            sum += qRI * mOutInv[r * 3 + c] * Q_OUT_FLAT[c * 6 + j] * invZOut[j];
          }
        }
        this.S_out[i * 6 + j] = 2.0 * sum - (i === j ? 1.0 : 0.0);
      }
    }

    return WdfStatusCode.OK;
  }

  /**
   * Offline inspection helper for M1.6 numerical stability tests.
   */
  public inspectStage2Matrices(rJfet: number, rsOverride?: number): Stage2MatrixInspection {
    const Rs = rsOverride ?? this.Rs;
    const gs = 1.0 / Rs;
    const gR3 = 1.0 / this.R3;
    const gR4 = 1.0 / this.R4;
    const gR5 = 1.0 / this.R5;
    const gC2 = this.gC2;
    const g5 = 1.0 / rJfet;

    const M0_raw = [
      [2.0 * gs, gs, 0.0, gs - gR3],
      [gs, gR5 + gs, 0.0, gs],
      [0.0, 0.0, gR4, -gR3],
      [gs, gs, 0.0, gC2 + gs],
    ];
    const M_raw = [
      [2.0 * gs, gs, 0.0, gs - gR3],
      [gs, gR5 + g5 + gs, 0.0, gs],
      [0.0, 0.0, gR4, -gR3],
      [gs, gs, 0.0, gC2 + gs],
    ];

    const M0_equilibrated = [
      [1.0, 0.0, 0.0, -Rs * (gR3 + gC2)],
      [0.0, gR5 / gC2, 0.0, -1.0],
      [0.0, 0.0, 1.0, -gR3 / gR4],
      [0.0, 1.0, 0.0, 1.0 + Rs * (gR3 + 2.0 * gC2)],
    ];
    const M_equilibrated = [
      [1.0, 0.0, 0.0, -Rs * (gR3 + gC2)],
      [0.0, (gR5 + g5) / gC2, 0.0, -1.0],
      [0.0, 0.0, 1.0, -gR3 / gR4],
      [0.0, 1.0, 0.0, 1.0 + Rs * (gR3 + 2.0 * gC2)],
    ];

    return {
      sampleRate: this.fs,
      rJfet,
      g5,
      gC2,
      M_raw,
      M0_raw,
      M_equilibrated,
      M0_equilibrated,
    };
  }

  // -------------------------------------------------------------------------
  // Scalar JFET Conductance / Resistance Computation (M2.1.4.1 / M2.13)
  // -------------------------------------------------------------------------

  public computeGJFET(v1: number, v2: number, stageIdx: number = 0): number {
    const Vp_u = this.stageVp[stageIdx];
    const IS0_u = this.stageIS0[stageIdx];
    if (this.jfetModelId === JFET_MODEL_PAPER_ID) {
      return computeJfetConductancePaperReference(v1, v2, Vp_u, IS0_u, this.jfet.lambda);
    }
    return computeJfetConductanceSmoothMusical(v1, v2, Vp_u, IS0_u, this.jfet.lambda);
  }

  public computeRJFET(v1: number, v2: number, stageIdx: number = 0): number {
    return 1.0 / this.computeGJFET(v1, v2, stageIdx);
  }

  // -------------------------------------------------------------------------
  // LFO Generator (Pure Triangle DAFx24 vs Curved Analog DAFx14)
  // -------------------------------------------------------------------------

  private evaluateTriangle(phase: number): number {
    if (phase < this.lfoDutyCycle) {
      return (phase / this.lfoDutyCycle) * 2.0 - 1.0;
    }
    return 1.0 - ((phase - this.lfoDutyCycle) / (1.0 - this.lfoDutyCycle)) * 2.0;
  }

  private stepLFO(): number {
    if (this.lfoFrozen) {
      const frozenVoltage =
        this.lfoOffset + this.lfoAmplitude * this.evaluateTriangle(this.lfoFrozenPhase);
      this.lfoSmoothState = frozenVoltage;
      return frozenVoltage;
    }

    this.lfoPhase += this.speedHz / this.fs;
    if (this.lfoPhase >= 1.0) {
      this.lfoPhase -= Math.floor(this.lfoPhase);
    }

    const rawVoltage = this.lfoOffset + this.lfoAmplitude * this.evaluateTriangle(this.lfoPhase);

    if (this.lfoShapeId === LFO_SHAPE_CURVED_ID) {
      this.lfoSmoothState += this.lfoFilterAlpha * (rawVoltage - this.lfoSmoothState);
      return this.lfoSmoothState;
    }

    return rawVoltage;
  }

  // -------------------------------------------------------------------------
  // Real-Time Scalar Sample & Monomorphic Block Processors (M2.1 / M2.13)
  // -------------------------------------------------------------------------

  public processSample(vin: number): number {
    // -----------------------------------------------------------------------
    // Stage 1: Input Buffer Stage (Fig. 1, Eq. 20)
    // b_in = [-vin, b_C1, 0, +Vref]
    // -----------------------------------------------------------------------
    const bIn0 = -vin;
    const bIn1 = this.b_in[1];
    const bIn3 = this.Vref;
    this.b_in[0] = bIn0;
    this.b_in[2] = 0.0;
    this.b_in[3] = bIn3;

    const a1_in = this.S_in[4] * bIn0 + this.S_in[5] * bIn1 + this.S_in[7] * bIn3;
    const a2_in = this.S_in[8] * bIn0 + this.S_in[9] * bIn1 + this.S_in[11] * bIn3;

    this.b_in[1] = a1_in;
    const V1 = a2_in * 0.5;

    // -----------------------------------------------------------------------
    // LFO Modulation
    // -----------------------------------------------------------------------
    const VLFO = this.stepLFO();
    const vgs = VLFO - this.Vref;

    // -----------------------------------------------------------------------
    // Stage 2: Cascade of 4 All-Pass Units (Fig. 6, Eq. 21 + Equilibrated SM)
    // -----------------------------------------------------------------------
    let Vps_curr = V1;
    const fbEnabled = this.feedbackEnabled;
    const fbSignal = fbEnabled ? this.prevV2Relative * this.feedbackAmount : 0.0;

    const invM = this.M0_eq_inv;
    const u0 = this.smU[0], u1 = this.smU[1], u2 = this.smU[2], u3 = this.smU[3];
    const v0 = this.smV[0], v1 = this.smV[1], v2 = this.smV[2], v3 = this.smV[3];
    const smAlpha = this.smAlpha;
    const invGC2 = this.invGC2;
    const rsGc2 = this.rsGc2;
    const vref = this.Vref;
    const activeStages = this.activeStages;
    const diagOn = this.diagnosticsEnabled;
    const jfetModelId = this.jfetModelId;
    const lambda = this.jfet.lambda;

    for (let s = 0; s < activeStages; s++) {
      const stageVin = s === 1 && fbEnabled ? Vps_curr - fbSignal : Vps_curr;
      const b0 = -stageVin;
      const b3 = this.unit_c2_b[s];
      const vdsPrev = this.unit_v2[s];

      const g5 =
        jfetModelId === JFET_MODEL_PAPER_ID
          ? computeJfetConductancePaperReference(
              vgs,
              vdsPrev,
              this.stageVp[s],
              this.stageIS0[s],
              lambda
            )
          : computeJfetConductanceSmoothMusical(
              vgs,
              vdsPrev,
              this.stageVp[s],
              this.stageIS0[s],
              lambda
            );
      const g5Scaled = g5 * invGC2;

      const y0 = b0 - rsGc2 * b3;
      const y1 = -b3;
      const y3 = -(b0 + vref) + 2.0 * rsGc2 * b3;

      const w0_0 = invM[0] * y0 + invM[1] * y1 + invM[3] * y3;
      const w0_1 = invM[4] * y0 + invM[5] * y1 + invM[7] * y3;
      const w0_2 = invM[8] * y0 + invM[9] * y1 + invM[11] * y3;
      const w0_3 = invM[12] * y0 + invM[13] * y1 + invM[15] * y3;

      const vDotY = v0 * y0 + v1 * y1 + v3 * y3;
      const beta = g5Scaled / (1.0 + smAlpha * g5Scaled);
      const scale = beta * vDotY;

      const w0 = w0_0 - scale * u0;
      const w1 = w0_1 - scale * u1;
      const w2 = w0_2 - scale * u2;
      const w3 = w0_3 - scale * u3;

      const a3 = 2.0 * w3 - b3;
      this.unit_c2_b[s] = a3;
      this.unit_v2[s] = w1;
      Vps_curr = -(w0 + w2 + w3);

      if (diagOn) {
        const rJfet = 1.0 / g5;
        this.lastDiagnostics.rJfet[s] = rJfet;
        this.lastDiagnostics.vds[s] = vdsPrev;
        const rPar = (this.R5 * rJfet) / (this.R5 + rJfet);
        this.lastDiagnostics.breakFreqs[s] = 1.0 / (2.0 * Math.PI * rPar * this.C2);
        this.lastDiagnostics.stageOutputsAbsolute[s] = Vps_curr;
        this.lastDiagnostics.capacitorWaves.c2WavesB[s] = a3;
      }
    }

    const V2 = Vps_curr;
    this.prevV2Relative = V2 - this.Vref;

    // -----------------------------------------------------------------------
    // Stage 3: Output Stage (Fig. 3, Eq. 22)
    // Native DC blocking via C3 = 47 nF (fc = 17.38 Hz)
    // -----------------------------------------------------------------------
    const bOut2 = this.b_out[2];
    this.b_out[0] = V2;
    this.b_out[1] = 0.0;
    this.b_out[3] = 0.0;
    this.b_out[4] = V1;
    this.b_out[5] = 0.0;

    const a2_out =
      this.S_out[12] * V2 + this.S_out[14] * bOut2 + this.S_out[16] * V1;
    const a5_out =
      this.S_out[30] * V2 + this.S_out[32] * bOut2 + this.S_out[34] * V1;

    this.b_out[2] = a2_out;

    // Physical voltage across R6 load (with inverting sign convention; +a5_out/2 when authors_mkup12)
    const voutRawStage3 = -(a5_out * 0.5);
    const compensatedOut = this.outputSignMultiplier * (a5_out * 0.5) * this.cachedMakeUpGain;

    let outVal = compensatedOut;
    if (this.analogWarmth) {
      const threshold = 1.2;
      const absOut = Math.abs(compensatedOut);
      if (absOut > threshold) {
        const excess = absOut - threshold;
        outVal = Math.sign(compensatedOut) * (threshold + 0.5 * Math.tanh(excess / 0.5));
      }
    }

    if (this.extraDcBlockerEnabled) {
      const hp = this.dcAlpha * (this.dcPrevOut + outVal - this.dcPrevIn);
      this.dcPrevIn = outVal;
      this.dcPrevOut = hp;
      outVal = hp;
    }

    if (diagOn) {
      this.lastDiagnostics.vin = vin;
      this.lastDiagnostics.vout = outVal;
      this.lastDiagnostics.voutRawStage3 = voutRawStage3;
      this.lastDiagnostics.v1 = V1;
      this.lastDiagnostics.v2 = V2;
      this.lastDiagnostics.v1Absolute = V1;
      this.lastDiagnostics.v1Relative = V1 - this.Vref;
      this.lastDiagnostics.v2Absolute = V2;
      this.lastDiagnostics.v2Relative = V2 - this.Vref;
      this.lastDiagnostics.vLfo = VLFO;
      this.lastDiagnostics.vgs = vgs;
      this.lastDiagnostics.capacitorWaves.c1WaveB = a1_in;
      this.lastDiagnostics.capacitorWaves.c3WaveB = a2_out;
    }

    return outVal;
  }

  /** M4 non-throwing Float64Array block processor (-fno-exceptions ready). */
  public processBlockF64Checked(input: Float64Array, output: Float64Array): WdfStatusCode {
    const len = input.length;
    if (output.length !== len) {
      return WdfStatusCode.ERR_BUFFER_LENGTH_MISMATCH;
    }
    for (let i = 0; i < len; i++) {
      output[i] = this.processSample(input[i]);
    }
    return WdfStatusCode.OK;
  }

  /** M4 non-throwing Float32Array block processor (-fno-exceptions ready). */
  public processBlockF32Checked(input: Float32Array, output: Float32Array): WdfStatusCode {
    const len = input.length;
    if (output.length !== len) {
      return WdfStatusCode.ERR_BUFFER_LENGTH_MISMATCH;
    }
    for (let i = 0; i < len; i++) {
      output[i] = this.processSample(input[i]);
    }
    return WdfStatusCode.OK;
  }

  /** Monomorphic Float64Array block processor (GeaStack M2.13). */
  public processBlockF64(input: Float64Array, output: Float64Array): void {
    const len = input.length;
    if (output.length !== len) {
      throw new RangeError(
        `processBlockF64 buffer length mismatch: input.length=${len}, output.length=${output.length}`
      );
    }
    for (let i = 0; i < len; i++) {
      output[i] = this.processSample(input[i]);
    }
  }

  /** Monomorphic Float32Array block processor (GeaStack M2.13 / Web Audio adapter). */
  public processBlockF32(input: Float32Array, output: Float32Array): void {
    const len = input.length;
    if (output.length !== len) {
      throw new RangeError(
        `processBlockF32 buffer length mismatch: input.length=${len}, output.length=${output.length}`
      );
    }
    for (let i = 0; i < len; i++) {
      output[i] = this.processSample(input[i]);
    }
  }

  /** Compatibility block adapter dispatching to monomorphic Float64/Float32 loops. */
  public processBlock(
    input: Float64Array | Float32Array,
    output: Float64Array | Float32Array
  ): void {
    if (input.length !== output.length) {
      throw new RangeError(
        `processBlock buffer length mismatch: input.length=${input.length}, output.length=${output.length}`
      );
    }
    if (input instanceof Float64Array && output instanceof Float64Array) {
      this.processBlockF64(input, output);
      return;
    }
    if (input instanceof Float32Array && output instanceof Float32Array) {
      this.processBlockF32(input, output);
      return;
    }
    const len = input.length;
    for (let i = 0; i < len; i++) {
      output[i] = this.processSample(input[i]);
    }
  }

  /** Backwards-compatible alias for AudioEngine */
  public processBuffer(input: Float32Array, output: Float32Array): void {
    this.processBlockF32(input, output);
  }
}
