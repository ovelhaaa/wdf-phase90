/**
 * Wave Digital Filter (WDF) Core for the MXR Phase 90 (Milestone M1 Reference Core)
 *
 * Primary Scientific Reference:
 *   R. Giampiccolo, S. Del Moro, C. Eutizi, M. Massimi, O. Massi, and A. Bernardini,
 *   "Wave Digital Model of the MXR Phase 90 Based on a Time-Varying Resistor Approximation
 *    of JFET Elements", Proc. DAFx-24, Guildford, UK, 2024.
 *
 * Complementary Musical/Literature References (explicitly isolated to 'vintage_musical' profile):
 *   - Eichas, Fink, Holters & Zölzer (DAFx14): JFET quad matching tolerance spread, RC-curved LFO.
 *   - Kiiski, Esqueda & Välimäki (DAFx16): Block-Logo feedback path (musical approximation here).
 *   - Huovilainen (DAFx05): Soft output saturation (musical approximation here).
 *
 * Architecture & Portability (M1.9 GeaStack Preparation):
 *   - Zero DOM, React, or Web Audio dependencies.
 *   - Full IEEE-754 float64 precision (Float64Array) with fixed-size preallocated buffers.
 *   - Zero per-sample heap allocations in processSample() / processBlock().
 *   - Explicit core API: prepare, reset, setParameters, processSample, processBlock, getDiagnostics.
 */

import {
  invertMatrix2x2,
  invertMatrix3x3,
  invertMatrix4x4,
} from './wdfLinearAlgebra';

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
export type JfetModelType = 'paper_reference' | 'smooth_musical';
export type LfoShapeType = 'pure_triangle' | 'curved_analog';
export type OutputGainMode = 'stage3_analytical' | 'unity_total' | 'raw';

export type JfetRegion =
  | 'cutoff'
  | 'forward_ohmic'
  | 'forward_saturation'
  | 'reverse_ohmic'
  | 'reverse_saturation'
  | 'smooth_softplus';

export interface WDFPhase90Parameters {
  profile: ModelingProfile;
  jfetModel: JfetModelType;
  speedHz: number;
  lfoOffset: number;              // Default 3.25 V (DAFx24 Section 5)
  lfoAmplitude: number;           // Default 0.15 V (DAFx24 Section 5)
  lfoDutyCycle: number;           // Default 0.65 (65%, DAFx24 Section 5)
  lfoShape: LfoShapeType;         // 'pure_triangle' (DAFx24) vs 'curved_analog' (DAFx14)
  lfoFrozen: boolean;             // Deterministic offline freeze for FR / THD analysis
  lfoFrozenPhase: number;         // [0, 1) phase used when lfoFrozen is true
  feedbackEnabled: boolean;       // false in paper_reference; optional musical approx (0.22) in vintage_musical
  feedbackAmount: number;         // Musical approximation scalar (default 0.22 when enabled)
  activeStages: number;           // 4 in paper_reference; 1..4 selectable in vintage_musical
  jfetParams: JFETParams;
  jfetMatchingSpread: number;     // 0.0 in paper_reference; e.g. 0.03 in vintage_musical
  analogWarmth: boolean;          // false in paper_reference; optional soft limiter in vintage_musical
  outputGainMode: OutputGainMode; // 'stage3_analytical' (365/56), 'unity_total', or 'raw' (1.0)
  extraDcBlockerEnabled: boolean; // false by default (Stage 3 C3 blocks DC natively)
  initializeAtDcEquilibrium: boolean; // true = exact steady-state DC cap init; false = 0 V cold start
  diagnosticsEnabled: boolean;    // Toggleable to avoid diagnostic writes in tight real-time loops
}

export interface WDFPhase90Config extends Partial<WDFPhase90Parameters> {
  sampleRate?: number;
}

export interface WDFSampleDiagnostics {
  vin: number;
  vout: number;                   // Compensated AC output voltage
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

/**
 * DAFx24 / SPICE Symmetric Shichman-Hodges n-channel JFET model.
 *
 * Returns instantaneous secant channel conductance g_JFET = i_d / v_ds (S),
 * drain current i_d (A), and operating region for arbitrary (v_gs, v_ds).
 *
 * Regions:
 * - Forward mode (v_ds >= 0):
 *     Cutoff:      v_gs - Vp <= 0            => i_d = 0, g = GMIN
 *     Ohmic:       0 <= v_ds < v_gs - Vp     => i_d = beta*[2*(v_gs-Vp)*v_ds - v_ds^2]*(1+lambda*v_ds)
 *                                               g   = beta*[2*(v_gs-Vp) - v_ds]*(1+lambda*v_ds)
 *     Saturation:  v_ds >= v_gs - Vp > 0     => i_d = beta*(v_gs-Vp)^2*(1+lambda*v_ds)
 *                                               g   = beta*(v_gs-Vp)^2*(1+lambda*v_ds) / v_ds
 * - Reverse mode (v_ds < 0, drain/source symmetric with v_gd = v_gs - v_ds, v_sd = -v_ds > 0):
 *     Cutoff:      v_gd - Vp <= 0            => i_d = 0, g = GMIN
 *     Rev Ohmic:   v_gs - Vp > 0             => i_d = beta*[2*(v_gs-Vp)*v_ds - v_ds^2]*(1-lambda*v_ds)
 *                                               g   = beta*[2*(v_gs-Vp) - v_ds]*(1-lambda*v_ds)
 *     Rev Sat:     v_gs - Vp <= 0 < v_gd-Vp  => i_d = -beta*(v_gd-Vp)^2*(1-lambda*v_ds)
 *                                               g   = beta*(v_gd-Vp)^2*(1-lambda*v_ds) / (-v_ds)
 *
 * Note: g(v_gs, v_ds) is globally continuous (C^0 everywhere, C^1 across ohmic/sat & cutoff
 * boundaries before GMIN clamping), finite at v_ds = 0 (exact analytical limit 2*beta*(v_gs-Vp)),
 * and strictly positive (>= JFET_PAPER_GMIN).
 */
export function evaluateJfetPaperReference(
  vgs: number,
  vds: number,
  Vp: number,
  IS0: number,
  lambda: number
): { conductance: number; resistance: number; id: number; region: JfetRegion } {
  const beta = IS0 / (Vp * Vp);
  const vov = vgs - Vp; // overdrive voltage v1 - Vp

  if (vds >= 0) {
    if (vov <= 0) {
      return {
        conductance: JFET_PAPER_GMIN,
        resistance: 1.0 / JFET_PAPER_GMIN,
        id: JFET_PAPER_GMIN * vds,
        region: 'cutoff',
      };
    }
    const early = 1.0 + lambda * vds;
    if (vds < vov) {
      // Forward ohmic (vds cancels analytically; exact at vds === 0)
      const gRaw = beta * (2.0 * vov - vds) * early;
      const g = gRaw > JFET_PAPER_GMIN ? gRaw : JFET_PAPER_GMIN;
      return {
        conductance: g,
        resistance: 1.0 / g,
        id: g * vds,
        region: 'forward_ohmic',
      };
    }
    // Forward saturation: vds >= vov > 0 => vds > 0 strictly
    const idSat = beta * vov * vov * early;
    const gRaw = idSat / vds;
    const g = gRaw > JFET_PAPER_GMIN ? gRaw : JFET_PAPER_GMIN;
    return {
      conductance: g,
      resistance: 1.0 / g,
      id: g * vds,
      region: 'forward_saturation',
    };
  }

  // Reverse mode: vds < 0
  const vgdMinusVp = vov - vds; // (vgs - vds) - Vp = vov + |vds|
  if (vgdMinusVp <= 0) {
    return {
      conductance: JFET_PAPER_GMIN,
      resistance: 1.0 / JFET_PAPER_GMIN,
      id: JFET_PAPER_GMIN * vds,
      region: 'cutoff',
    };
  }
  const vsd = -vds; // > 0
  const earlyRev = 1.0 + lambda * vsd;
  if (vov > 0) {
    // Reverse ohmic: vsd < vgdMinusVp <=> vov > 0
    const gRaw = beta * (2.0 * vov + vsd) * earlyRev;
    const g = gRaw > JFET_PAPER_GMIN ? gRaw : JFET_PAPER_GMIN;
    return {
      conductance: g,
      resistance: 1.0 / g,
      id: g * vds,
      region: 'reverse_ohmic',
    };
  }
  // Reverse saturation: vov <= 0 < vgdMinusVp, vsd > 0 strictly
  const gRaw = (beta * vgdMinusVp * vgdMinusVp * earlyRev) / vsd;
  const g = gRaw > JFET_PAPER_GMIN ? gRaw : JFET_PAPER_GMIN;
  return {
    conductance: g,
    resistance: 1.0 / g,
    id: g * vds,
    region: 'reverse_saturation',
  };
}

/**
 * Experimental Musical JFET Approximation ('smooth_musical').
 * NOT from DAFx24: uses C-infinity softplus sub-threshold smoothing (Vt = 28 mV)
 * with symmetric |v_ds| Early modulation to suppress even-order JFET clipping artifacts.
 */
export function evaluateJfetSmoothMusical(
  vgs: number,
  vds: number,
  Vp: number,
  IS0: number,
  lambda: number
): { conductance: number; resistance: number; id: number; region: JfetRegion } {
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
  const g = gRaw > JFET_SMOOTH_GMIN ? gRaw : JFET_SMOOTH_GMIN;
  return {
    conductance: g,
    resistance: 1.0 / g,
    id: g * vds,
    region: 'smooth_softplus',
  };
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

  // Backwards-compatible readonly alias reflecting analytical compensation
  get makeUpGain(): number {
    if (this.outputGainMode === 'raw') return 1.0;
    if (this.outputGainMode === 'unity_total') return this.totalAnalyticalCompGain;
    return this.stage3AnalyticalCompGain;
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

    this.fs = config.sampleRate ?? 44100;
    this.profile = initialProfile;
    this.jfetModel = config.jfetModel ?? preset.jfetModel;
    this.speedHz = config.speedHz ?? preset.speedHz;
    this.lfoOffset = config.lfoOffset ?? preset.lfoOffset;
    this.lfoAmplitude = config.lfoAmplitude ?? preset.lfoAmplitude;
    this.lfoDutyCycle = config.lfoDutyCycle ?? preset.lfoDutyCycle;
    this.lfoShape = config.lfoShape ?? preset.lfoShape;
    this.lfoFrozen = config.lfoFrozen ?? preset.lfoFrozen;
    this.lfoFrozenPhase = config.lfoFrozenPhase ?? preset.lfoFrozenPhase;
    this.feedbackEnabled = config.feedbackEnabled ?? preset.feedbackEnabled;
    this.feedbackAmount = config.feedbackAmount ?? preset.feedbackAmount;
    this.activeStages = config.activeStages ?? preset.activeStages;
    this.jfet = config.jfetParams ? { ...config.jfetParams } : { ...preset.jfetParams };
    this.jfetMatchingSpread = config.jfetMatchingSpread ?? preset.jfetMatchingSpread;
    this.analogWarmth = config.analogWarmth ?? preset.analogWarmth;
    this.outputGainMode = config.outputGainMode ?? preset.outputGainMode;
    this.extraDcBlockerEnabled = config.extraDcBlockerEnabled ?? preset.extraDcBlockerEnabled;
    this.initializeAtDcEquilibrium =
      config.initializeAtDcEquilibrium ?? preset.initializeAtDcEquilibrium;
    this.diagnosticsEnabled = config.diagnosticsEnabled ?? preset.diagnosticsEnabled;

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
      vLfo: this.lfoOffset,
      vgs: this.lfoOffset - this.Vref,
      rJfet: [2225, 2225, 2225, 2225],
      vds: [0, 0, 0, 0],
      breakFreqs: [1663, 1663, 1663, 1663],
      stageVp: [this.jfet.Vp, this.jfet.Vp, this.jfet.Vp, this.jfet.Vp],
      capacitorWaves: {
        c1WaveB: -this.Vref,
        c2WavesB: [0, 0, 0, 0],
        c3WaveB: -(this.R7 / (1.5 * this.R6 + this.R7)) * this.Vref,
      },
    };

    this.updateStageJfetParams();
    this.prepare(this.fs);
  }

  // -------------------------------------------------------------------------
  // Core GeaStack-Ready Lifecycle API (M1.9)
  // -------------------------------------------------------------------------

  public prepare(sampleRate: number): void {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      throw new Error(`Invalid sampleRate: ${sampleRate}`);
    }
    this.fs = sampleRate;
    this.setupWDF();
    this.reset(this.initializeAtDcEquilibrium);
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

  public setParameters(params: Partial<WDFPhase90Parameters>): void {
    if (params.profile !== undefined) this.profile = params.profile;
    if (params.jfetModel !== undefined) this.jfetModel = params.jfetModel;
    if (params.speedHz !== undefined) this.setSpeed(params.speedHz);
    if (params.lfoOffset !== undefined) this.lfoOffset = params.lfoOffset;
    if (params.lfoAmplitude !== undefined) this.lfoAmplitude = params.lfoAmplitude;
    if (params.lfoDutyCycle !== undefined) {
      this.lfoDutyCycle = Math.max(0.05, Math.min(0.95, params.lfoDutyCycle));
    }
    if (params.lfoShape !== undefined) this.lfoShape = params.lfoShape;
    if (params.lfoFrozen !== undefined) this.lfoFrozen = params.lfoFrozen;
    if (params.lfoFrozenPhase !== undefined) {
      const p = params.lfoFrozenPhase % 1.0;
      this.lfoFrozenPhase = p < 0 ? p + 1.0 : p;
    }
    if (params.feedbackEnabled !== undefined) this.feedbackEnabled = params.feedbackEnabled;
    if (params.feedbackAmount !== undefined) {
      this.feedbackAmount = Math.max(0, Math.min(0.85, params.feedbackAmount));
    }
    if (params.activeStages !== undefined) this.setActiveStages(params.activeStages);
    if (params.jfetParams !== undefined) {
      this.jfet = { ...this.jfet, ...params.jfetParams };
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
  }

  public setLfoFrozen(frozen: boolean, phase?: number): void {
    this.lfoFrozen = frozen;
    if (phase !== undefined) {
      const p = phase % 1.0;
      this.lfoFrozenPhase = p < 0 ? p + 1.0 : p;
      this.lfoPhase = this.lfoFrozenPhase;
    }
  }

  public setDiagnosticsEnabled(enabled: boolean): void {
    this.diagnosticsEnabled = enabled;
  }

  public getDiagnostics(): Readonly<WDFSampleDiagnostics> {
    return this.lastDiagnostics;
  }

  // -------------------------------------------------------------------------
  // Backwards-Compatible Setter Wrappers (preserves existing AudioEngine/UI)
  // -------------------------------------------------------------------------

  public setSampleRate(fs: number): void {
    if (this.fs !== fs) {
      this.prepare(fs);
    }
  }

  public setSpeed(speedHz: number): void {
    this.speedHz = Math.max(0.0, Math.min(20.0, speedHz));
  }

  public setLfoParams(offset: number, amplitude: number, dutyCycle: number): void {
    this.lfoOffset = offset;
    this.lfoAmplitude = amplitude;
    this.lfoDutyCycle = Math.max(0.05, Math.min(0.95, dutyCycle));
  }

  public setLfoShape(shape: LfoShapeType): void {
    this.lfoShape = shape;
  }

  public setJfetModel(model: JfetModelType): void {
    this.jfetModel = model;
  }

  public setJfetMatchingSpread(spread: number): void {
    this.jfetMatchingSpread = Math.max(0, Math.min(0.15, spread));
    this.updateStageJfetParams();
  }

  public setBiasVoltage(vBias: number): void {
    this.lfoOffset = Math.max(2.8, Math.min(3.8, vBias));
  }

  public setAnalogWarmth(enabled: boolean): void {
    this.analogWarmth = enabled;
  }

  public setFeedback(enabled: boolean): void {
    this.feedbackEnabled = enabled;
  }

  public setActiveStages(stages: number): void {
    this.activeStages = Math.max(1, Math.min(4, Math.floor(stages)));
  }

  public setJFETParams(params: Partial<JFETParams>): void {
    this.jfet = { ...this.jfet, ...params };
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

  private setupWDF(): void {
    const dt = 1.0 / this.fs;

    // Optional legacy 22 Hz HPF coefficient (unused when extraDcBlockerEnabled = false)
    const rcDc = 1.0 / (2.0 * Math.PI * 22.0);
    this.dcAlpha = rcDc / (rcDc + dt);

    // LFO RC smoothing coefficient for 'curved_analog' mode (tau = 35 ms)
    const rcLfo = 0.035;
    this.lfoFilterAlpha = 1.0 - Math.exp(-dt / rcLfo);

    // -----------------------------------------------------------------------
    // 1. Stage 1: Input Buffer (DAFx24 Fig. 1, Eq. 20)
    // Port ordering strictly matching QI_in (col 2 = [0,0]^T is norator load RL):
    //   Port 0: Vin in series with R1 (10 kOhm), b_in[0] = -Vin
    //   Port 1: C1 (10 nF), Z1 = 1 / (2 * fs * C1), b_in[1][k] = a_in[1][k-1]
    //   Port 2: RL (1 GOhm, op-amp output V1), b_in[2] = 0, V1 = a_in[2] / 2
    //   Port 3: Vref in series with R2 (470 kOhm), b_in[3] = +Vref
    // -----------------------------------------------------------------------
    const Z1_in = 1.0 / (2.0 * this.fs * this.C1);
    const Z_in = [this.R1, Z1_in, this.RL, this.R2];

    const QV_in = [
      [1, 0, -1, -1],
      [0, 1, -1, -1],
    ];
    const QI_in = [
      [1, 0, 0, -1],
      [0, 1, 0, -1],
    ];

    const M_in: number[][] = [
      [0, 0],
      [0, 0],
    ];
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        let sum = 0.0;
        for (let k = 0; k < 4; k++) {
          sum += QI_in[r][k] * (1.0 / Z_in[k]) * QV_in[c][k];
        }
        M_in[r][c] = sum;
      }
    }
    const Minv_in = invertMatrix2x2(M_in);

    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        let sum = 0.0;
        for (let r = 0; r < 2; r++) {
          for (let c = 0; c < 2; c++) {
            sum += QV_in[r][i] * Minv_in[r][c] * QI_in[c][j] * (1.0 / Z_in[j]);
          }
        }
        this.S_in[i * 4 + j] = 2.0 * sum - (i === j ? 1.0 : 0.0);
      }
    }

    // -----------------------------------------------------------------------
    // 2. Stage 2: Phase-Shifting Unit (DAFx24 Fig. 2(b), Eq. 21)
    //
    // Algebraic Equilibration & Symbolic Cancellation of g_s = 1/Rs (M1.6):
    //   Raw M(g5) = QI_ps * Z^-1 * QV_ps^T mixes g_s = 1e4 with g_R5 = 4.17e-5
    //   (cond_2 ~ 5e8..1e9). Applying exact invertible row operations T:
    //     Row0' = Rs * (Row0 - Row3)
    //     Row1' = (1 / gC2) * (Row1 - Row3)
    //     Row2' = R4 * Row2
    //     Row3' = Rs * (2*Row3 - Row0)
    //   eliminates g_s - g_s symbolically without any approximation, yielding
    //   M_eq(g5) = M0_eq + (g5 / gC2) * e1 * e1^T with cond_2(M0_eq) < 3!
    // -----------------------------------------------------------------------
    this.gC2 = 2.0 * this.fs * this.C2;
    this.invGC2 = 1.0 / this.gC2;
    this.rsGc2 = this.Rs * this.gC2;

    const gR3 = 1.0 / this.R3;
    const gR4 = 1.0 / this.R4;
    const gR5 = 1.0 / this.R5;

    const M0_eq: number[][] = [
      [1.0, 0.0, 0.0, -this.Rs * (gR3 + this.gC2)],
      [0.0, gR5 * this.invGC2, 0.0, -1.0],
      [0.0, 0.0, 1.0, -gR3 / gR4],
      [0.0, 1.0, 0.0, 1.0 + this.Rs * (gR3 + 2.0 * this.gC2)],
    ];

    const invM0_eq = invertMatrix4x4(M0_eq);
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        this.M0_eq_inv[r * 4 + c] = invM0_eq[r][c];
      }
    }

    // Sherman-Morrison rank-1 vectors for M_eq(g5) = M0_eq + (g5/gC2) * e1 * e1^T
    this.smU[0] = invM0_eq[0][1];
    this.smU[1] = invM0_eq[1][1];
    this.smU[2] = invM0_eq[2][1];
    this.smU[3] = invM0_eq[3][1];

    this.smV[0] = invM0_eq[1][0];
    this.smV[1] = invM0_eq[1][1];
    this.smV[2] = invM0_eq[1][2];
    this.smV[3] = invM0_eq[1][3];

    this.smAlpha = invM0_eq[1][1];

    // -----------------------------------------------------------------------
    // 3. Stage 3: Output Mixer & High-Pass Filter (DAFx24 Fig. 3, Eq. 22)
    // -----------------------------------------------------------------------
    const Z3_out = 1.0 / (2.0 * this.fs * this.C3);
    const Z_out = [this.R6, this.R6, Z3_out, this.R7, this.R6, this.R6];

    const Q_out = [
      [1, 0, 0, -1, 1, -1],
      [0, 1, 0, -1, 0, -1],
      [0, 0, 1, 0, 0, -1],
    ];

    const M_out: number[][] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0.0;
        for (let k = 0; k < 6; k++) {
          sum += Q_out[r][k] * (1.0 / Z_out[k]) * Q_out[c][k];
        }
        M_out[r][c] = sum;
      }
    }
    const Minv_out = invertMatrix3x3(M_out);

    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        let sum = 0.0;
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 3; c++) {
            sum += Q_out[r][i] * Minv_out[r][c] * Q_out[c][j] * (1.0 / Z_out[j]);
          }
        }
        this.S_out[i * 6 + j] = 2.0 * sum - (i === j ? 1.0 : 0.0);
      }
    }
  }

  /**
   * Offline inspection helper for M1.6 numerical stability tests.
   * Builds both the raw unstabilized Eq. (21) M matrix and the algebraically
   * equilibrated M_eq matrix at a given JFET resistance.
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
  // JFET Conductance / Resistance Computation (M1.4)
  // -------------------------------------------------------------------------

  public computeGJFET(v1: number, v2: number, stageIdx: number = 0): number {
    const Vp_u = this.stageVp[stageIdx];
    const IS0_u = this.stageIS0[stageIdx];

    if (this.jfetModel === 'paper_reference') {
      return evaluateJfetPaperReference(v1, v2, Vp_u, IS0_u, this.jfet.lambda).conductance;
    }
    return evaluateJfetSmoothMusical(v1, v2, Vp_u, IS0_u, this.jfet.lambda).conductance;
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
      const frozenVoltage = this.lfoOffset + this.lfoAmplitude * this.evaluateTriangle(this.lfoFrozenPhase);
      this.lfoSmoothState = frozenVoltage;
      return frozenVoltage;
    }

    this.lfoPhase += this.speedHz / this.fs;
    if (this.lfoPhase >= 1.0) {
      this.lfoPhase -= Math.floor(this.lfoPhase);
    }

    const rawVoltage = this.lfoOffset + this.lfoAmplitude * this.evaluateTriangle(this.lfoPhase);

    if (this.lfoShape === 'curved_analog') {
      this.lfoSmoothState += this.lfoFilterAlpha * (rawVoltage - this.lfoSmoothState);
      return this.lfoSmoothState;
    }

    return rawVoltage;
  }

  // -------------------------------------------------------------------------
  // Real-Time Zero-Allocation Sample & Block Processors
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

    // Row 1 (Port 1 = C1): a1 = S_in[4..7] . b_in
    const a1_in = this.S_in[4] * bIn0 + this.S_in[5] * bIn1 + this.S_in[7] * bIn3;
    // Row 2 (Port 2 = RL -> V1): a2 = S_in[8..11] . b_in
    const a2_in = this.S_in[8] * bIn0 + this.S_in[9] * bIn1 + this.S_in[11] * bIn3;

    this.b_in[1] = a1_in;
    const V1 = a2_in * 0.5; // Physical absolute node voltage (~+5.1 V + AC)

    // -----------------------------------------------------------------------
    // LFO Modulation
    // -----------------------------------------------------------------------
    const VLFO = this.stepLFO();
    const vgs = VLFO - this.Vref;

    // -----------------------------------------------------------------------
    // Stage 2: Cascade of 4 All-Pass Units (Fig. 6, Eq. 21 + M1.6 Equilibrated SM)
    // -----------------------------------------------------------------------
    let Vps_curr = V1;
    // AC-coupled musical feedback around Vref (never injects DC bias drift)
    const fbSignal = this.feedbackEnabled ? this.prevV2Relative * this.feedbackAmount : 0.0;

    const invM = this.M0_eq_inv;
    const u0 = this.smU[0], u1 = this.smU[1], u2 = this.smU[2], u3 = this.smU[3];
    const v0 = this.smV[0], v1 = this.smV[1], v2 = this.smV[2], v3 = this.smV[3];
    const smAlpha = this.smAlpha;
    const invGC2 = this.invGC2;
    const rsGc2 = this.rsGc2;
    const vref = this.Vref;
    const activeStages = this.activeStages;
    const diagOn = this.diagnosticsEnabled;

    for (let s = 0; s < activeStages; s++) {
      const stageVin = s === 1 && this.feedbackEnabled ? Vps_curr - fbSignal : Vps_curr;
      const b0 = -stageVin; // Port 0 polarity: v_0 = -Vps_in
      const b3 = this.unit_c2_b[s];
      const vdsPrev = this.unit_v2[s];

      const g5 = this.computeGJFET(vgs, vdsPrev, s);
      const g5Scaled = g5 * invGC2;

      // Equilibrated RHS (zero 1e4 - 1e4 cancellation):
      const y0 = b0 - rsGc2 * b3;
      const y1 = -b3;
      // y2 = 0
      const y3 = -(b0 + vref) + 2.0 * rsGc2 * b3;

      // Sherman-Morrison solve: w = M0_eq^-1 * y - beta * (v . y) * u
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

      // Reflected WDF waves:
      // Port 3 (C2): a3 = 2*w3 - b3
      // Port 5 (JFET, b5 = 0): a5 = 2*w1 => v_ds = a5/2 = w1
      // Port 6 (RL, b6 = 0): a6 = 2*(-w0 - w2 - w3) => Vps_out = a6/2 = -(w0 + w2 + w3)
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

    // Only b_out[0], b_out[2], b_out[4] are non-zero
    const a2_out =
      this.S_out[12] * V2 + this.S_out[14] * bOut2 + this.S_out[16] * V1;
    const a5_out =
      this.S_out[30] * V2 + this.S_out[32] * bOut2 + this.S_out[34] * V1;

    this.b_out[2] = a2_out;

    // Physical voltage across R6 output load with inverting common-emitter sign convention
    const voutRawStage3 = -(a5_out * 0.5);
    const compensatedOut = voutRawStage3 * this.makeUpGain;

    // Optional musical soft saturation (strictly disabled in paper_reference)
    let outVal = compensatedOut;
    if (this.analogWarmth) {
      const threshold = 1.2;
      const absOut = Math.abs(compensatedOut);
      if (absOut > threshold) {
        const excess = absOut - threshold;
        outVal = Math.sign(compensatedOut) * (threshold + 0.5 * Math.tanh(excess / 0.5));
      }
    }

    // Optional legacy extra DC blocker (disabled by default; Stage 3 C3 blocks DC natively)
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

  public processBlock(
    input: Float64Array | Float32Array,
    output: Float64Array | Float32Array
  ): void {
    const len = input.length;
    for (let i = 0; i < len; i++) {
      output[i] = this.processSample(input[i]);
    }
  }

  /** Backwards-compatible alias for AudioEngine */
  public processBuffer(input: Float32Array, output: Float32Array): void {
    this.processBlock(input, output);
  }
}
