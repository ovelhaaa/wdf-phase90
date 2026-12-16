/**
 * Wave Digital Filter (WDF) Model of the MXR Phase 90
 * Integrating discoveries from:
 * 1. Giampiccolo et al. (DAFx24): Wave Digital Model based on time-varying resistor JFET approximation.
 * 2. Eichas, Fink, Holters & Zölzer (DAFx14): Physical modelling of MXR Phase 90, JFET matching tolerance spread,
 *    curved analog LFO waveshaping, internal bias trimpot tuning.
 * 3. Kiiski, Esqueda & Välimäki (DAFx16): Time-variant Gray-Box modeling, Script vs Block resonance dynamics.
 * 4. Huovilainen (DAFx05): Analog modulation models, embedded non-linearities and soft saturation.
 * 5. ElectroSmash: 500k Reverse Log (C-taper) potentiometer, 1N751 Zener bias, and R28 clipping mod.
 */

export interface JFETParams {
  Vp: number;     // Pinch-off voltage: -2.021 V (Table 1)
  IS0: number;    // Saturation current at zero Vgs: 5.367 mA (Table 1)
  lambda: number; // Early effect parameter: 4e-3 V^-1 (Table 1)
}

export const DEFAULT_2N5952_PARAMS: JFETParams = {
  Vp: -2.021,
  IS0: 5.367e-3,
  lambda: 4e-3,
};

export type LfoShapeType = 'curved_analog' | 'pure_triangle';

export interface WDFPhase90Config {
  sampleRate: number;
  speedHz: number;
  lfoOffset: number;          // 3.25 V default (internal bias trimpot)
  lfoAmplitude: number;       // 0.15 V
  lfoDutyCycle: number;       // 65% (0.65)
  feedbackEnabled: boolean;   // false = 1974 Script Logo, true = Block Logo
  activeStages: number;       // 1, 2, 3, or 4 stages (default 4)
  jfetParams?: JFETParams;
  jfetMatchingSpread?: number;// 0.0 = ideal, 0.03 = vintage matched set (DAFx14), 0.08 = unmatched
  lfoShape?: LfoShapeType;    // 'curved_analog' (DAFx14) vs 'pure_triangle' (DAFx24)
  analogWarmth?: boolean;     // Op-amp soft saturation (Huovilainen DAFx05)
}

export interface WDFSampleDiagnostics {
  vin: number;
  vout: number;
  v1: number;             // Input buffer output (dry signal)
  v2: number;             // 4-stage cascade output (wet signal)
  vLfo: number;           // Instantaneous LFO voltage (around 3.1 - 3.4 V)
  vgs: number;            // Gate-source voltage v1 = vLfo - Vref (around -2.0 to -1.7 V)
  rJfet: number[];        // Instantaneous JFET channel resistances for each unit
  vds: number[];          // Instantaneous drain-source voltages (v2) for each unit
  breakFreqs: number[];   // Theoretical break frequencies in Hz
  stageVp: number[];      // Individual pinch-off voltages per stage
}

// Matrix helper routines for WDF setup
function matInv4(A: number[][]): number[][] {
  const n = 4;
  const M = A.map((row, i) => [...row, ...Array(n).fill(0).map((_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < n; i++) {
    let maxRow = i;
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(M[k][i]) > Math.abs(M[maxRow][i])) maxRow = k;
    }
    [M[i], M[maxRow]] = [M[maxRow], M[i]];
    const pivot = M[i][i];
    if (Math.abs(pivot) < 1e-18) return Array(4).fill(0).map((_, r) => Array(4).fill(0).map((__, c) => r === c ? 1 : 0));
    for (let j = 0; j < 2 * n; j++) M[i][j] /= pivot;
    for (let k = 0; k < n; k++) {
      if (k !== i) {
        const factor = M[k][i];
        for (let j = 0; j < 2 * n; j++) M[k][j] -= factor * M[i][j];
      }
    }
  }
  return M.map(row => row.slice(n));
}

function matInv2(A: number[][]): number[][] {
  const det = A[0][0] * A[1][1] - A[0][1] * A[1][0];
  const inv = Math.abs(det) > 1e-18 ? 1 / det : 1;
  return [
    [A[1][1] * inv, -A[0][1] * inv],
    [-A[1][0] * inv, A[0][0] * inv],
  ];
}

function matInv3(A: number[][]): number[][] {
  const [a, b, c] = A[0];
  const [d, e, f] = A[1];
  const [g, h, i] = A[2];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const inv = Math.abs(det) > 1e-18 ? 1 / det : 1;
  return [
    [(e * i - f * h) * inv, (c * h - b * i) * inv, (b * f - c * e) * inv],
    [(f * g - d * i) * inv, (a * i - c * g) * inv, (c * d - a * f) * inv],
    [(d * h - e * g) * inv, (b * g - a * h) * inv, (a * e - b * d) * inv],
  ];
}

export class MXRPhase90WDF {
  // Circuit Component Parameters (DAFx24 Section 3)
  readonly R1 = 10000;      // 10 kΩ
  readonly C1 = 0.01e-6;    // 0.01 µF = 10 nF
  readonly R2 = 470000;     // 470 kΩ
  readonly Vref = 5.1;      // Reference bias: 5.1 V (1N751 Zener Diode)
  readonly RL = 1e9;        // Load resistance: 1 GΩ

  readonly R3 = 10000;      // 10 kΩ
  readonly R4 = 10000;      // 10 kΩ
  readonly R5 = 24000;      // 24 kΩ
  readonly C2 = 47e-9;      // 47 nF
  readonly Rs = 1e-4;       // Small series resistance for ideal sources (100 µΩ)

  readonly C3 = 47e-9;      // 47 nF
  readonly R6 = 150000;     // 150 kΩ
  readonly R7 = 56000;      // 56 kΩ
  readonly makeUpGain = 7.52; // Make-up gain restoring passive divider attenuation

  // Configuration
  fs: number;
  speedHz: number;
  lfoOffset: number;          // Internal bias trimpot (default 3.25 V)
  lfoAmplitude: number;
  lfoDutyCycle: number;
  feedbackEnabled: boolean;
  activeStages: number;
  jfet: JFETParams;
  jfetMatchingSpread: number; // Eichas et al. DAFx14
  lfoShape: LfoShapeType;     // Eichas et al. DAFx14 & Electrosmash
  analogWarmth: boolean;      // Huovilainen DAFx05

  // Stage-specific JFET parameters (DAFx14 manufacturing variance)
  private stageVp: Float64Array = new Float64Array(4);
  private stageIS0: Float64Array = new Float64Array(4);
  private readonly stageToleranceDeltas = [-0.65, 0.75, -0.35, 0.45];

  // DC Blocking High-Pass Filter (Section 3: fc = 22 Hz BJT output filter)
  private dcAlpha: number = 0.9968;
  private dcPrevIn: number = 0;
  private dcPrevOut: number = 0;

  // Precomputed Stage 1 (Input Buffer)
  private S_in: Float64Array = new Float64Array(16);
  private b_in: Float64Array = new Float64Array(4);

  // Precomputed Stage 2 (Sherman-Morrison M0_inv for All-Pass Units)
  private M0_inv: Float64Array = new Float64Array(16);
  private u: Float64Array = new Float64Array(4);
  private v: Float64Array = new Float64Array(4);
  private alpha: number = 0;
  private invZ_fixed: Float64Array = new Float64Array(8);

  private unit_b: Float64Array[];
  private unit_v2: Float64Array = new Float64Array(4);

  // Precomputed Stage 3 (Output Stage)
  private S_out: Float64Array = new Float64Array(36);
  private b_out: Float64Array = new Float64Array(6);

  // Feedback state
  private prevV2: number = 0;

  // LFO state & analog RC smoothing filter state (DAFx14)
  private lfoPhase: number = 0;
  private lfoSmoothState: number = 3.25;
  private lfoFilterAlpha: number = 0.05;

  // Real-time diagnostics buffer
  public lastDiagnostics: WDFSampleDiagnostics;

  constructor(config: Partial<WDFPhase90Config> = {}) {
    this.fs = config.sampleRate ?? 44100;
    this.speedHz = config.speedHz ?? 2.0;
    this.lfoOffset = config.lfoOffset ?? 3.25;
    this.lfoAmplitude = config.lfoAmplitude ?? 0.15;
    this.lfoDutyCycle = config.lfoDutyCycle ?? 0.65;
    this.feedbackEnabled = config.feedbackEnabled ?? false;
    this.activeStages = config.activeStages ?? 4;
    this.jfet = config.jfetParams ? { ...config.jfetParams } : { ...DEFAULT_2N5952_PARAMS };
    this.jfetMatchingSpread = config.jfetMatchingSpread ?? 0.03; // default: 3% vintage matched set
    this.lfoShape = config.lfoShape ?? 'curved_analog'; // default: warm curved analog LFO
    this.analogWarmth = config.analogWarmth ?? true;

    this.unit_b = [
      new Float64Array(8),
      new Float64Array(8),
      new Float64Array(8),
      new Float64Array(8),
    ];

    this.lastDiagnostics = {
      vin: 0,
      vout: 0,
      v1: 0,
      v2: 0,
      vLfo: this.lfoOffset,
      vgs: this.lfoOffset - this.Vref,
      rJfet: [1200, 1200, 1200, 1200],
      vds: [0, 0, 0, 0],
      breakFreqs: [800, 800, 800, 800],
      stageVp: [-2.021, -2.021, -2.021, -2.021],
    };

    this.updateStageJfetParams();
    this.setupWDF();
  }

  public setSampleRate(fs: number) {
    if (this.fs !== fs) {
      this.fs = fs;
      this.setupWDF();
    }
  }

  public setSpeed(speedHz: number) {
    this.speedHz = Math.max(0.05, Math.min(20, speedHz));
  }

  public setLfoParams(offset: number, amplitude: number, dutyCycle: number) {
    this.lfoOffset = offset;
    this.lfoAmplitude = amplitude;
    this.lfoDutyCycle = Math.max(0.05, Math.min(0.95, dutyCycle));
  }

  public setLfoShape(shape: LfoShapeType) {
    this.lfoShape = shape;
  }

  public setJfetMatchingSpread(spread: number) {
    this.jfetMatchingSpread = Math.max(0, Math.min(0.15, spread));
    this.updateStageJfetParams();
  }

  public setBiasVoltage(vBias: number) {
    this.lfoOffset = Math.max(2.8, Math.min(3.8, vBias));
  }

  public setAnalogWarmth(enabled: boolean) {
    this.analogWarmth = enabled;
  }

  public setFeedback(enabled: boolean) {
    this.feedbackEnabled = enabled;
  }

  public setActiveStages(stages: number) {
    this.activeStages = Math.max(1, Math.min(4, Math.floor(stages)));
  }

  public setJFETParams(params: Partial<JFETParams>) {
    this.jfet = { ...this.jfet, ...params };
    this.updateStageJfetParams();
  }

  private updateStageJfetParams() {
    for (let u = 0; u < 4; u++) {
      const delta = this.stageToleranceDeltas[u];
      this.stageVp[u] = this.jfet.Vp * (1 + this.jfetMatchingSpread * delta);
      this.stageIS0[u] = this.jfet.IS0 * (1 - this.jfetMatchingSpread * delta);
      this.lastDiagnostics.stageVp[u] = this.stageVp[u];
    }
  }

  public resetState() {
    this.b_in.fill(0);
    this.b_in[3] = this.Vref;
    for (let u = 0; u < 4; u++) {
      this.unit_b[u].fill(0);
      this.unit_b[u][7] = this.Vref;
    }
    this.unit_v2.fill(0);
    this.b_out.fill(0);
    this.prevV2 = 0;
    this.dcPrevIn = 0;
    this.dcPrevOut = 0;
    this.lfoSmoothState = this.lfoOffset;
    this.warmup();
  }

  private setupWDF() {
    // 22 Hz high-pass filter parameter (Section 3)
    const rc = 1.0 / (2 * Math.PI * 22.0);
    const dt = 1.0 / this.fs;
    this.dcAlpha = rc / (rc + dt);

    // LFO RC smoothing filter parameter (tau ~ 35 ms from R28*C8 in analog schematic)
    const rcLfo = 0.035;
    this.lfoFilterAlpha = 1.0 - Math.exp(-dt / rcLfo);

    // -------------------------------------------------------------
    // 1. Input Buffer Stage Setup (Section 5, Eq 20)
    // -------------------------------------------------------------
    const Z3_in = 1 / (2 * this.fs * this.C1);
    const Z_in = [this.R1, this.RL, Z3_in, this.R2];

    const QV_in = [
      [1, 0, -1, -1],
      [0, 1, -1, -1],
    ];
    const QI_in = [
      [1, 0, 0, -1],
      [0, 1, 0, -1],
    ];

    const M_in: number[][] = [[0, 0], [0, 0]];
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += QI_in[r][k] * (1 / Z_in[k]) * QV_in[c][k];
        M_in[r][c] = sum;
      }
    }
    const Minv_in = matInv2(M_in);

    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        let sum = 0;
        for (let r = 0; r < 2; r++) {
          for (let c = 0; c < 2; c++) {
            sum += QV_in[r][i] * Minv_in[r][c] * QI_in[c][j] * (1 / Z_in[j]);
          }
        }
        this.S_in[i * 4 + j] = 2 * sum - (i === j ? 1 : 0);
      }
    }

    // -------------------------------------------------------------
    // 2. Phase-Shifting Units Setup (Section 5, Eq 21)
    // Sherman-Morrison rank-1 formulation for M(g5)^-1
    // -------------------------------------------------------------
    const Z4_ps = 1 / (2 * this.fs * this.C2);
    const Z_fixed = [this.Rs, this.R5, this.R3, Z4_ps, this.R4, 0, this.RL, this.Rs];
    for (let i = 0; i < 8; i++) {
      this.invZ_fixed[i] = i === 5 ? 0 : 1 / Z_fixed[i];
    }

    const QV_ps = [
      [1, 0, 0, 0, 0, 0, -1, -1],
      [0, 1, 0, 0, 0, 1,  0, -1],
      [0, 0, 1, 0, 0, 0, -1,  0],
      [0, 0, 0, 1, 1, 0, -1, -1],
    ];
    const QI_ps = [
      [1, 0, 0, 0, -1, 0, 0, -1],
      [0, 1, 0, 0,  0, 1, 0, -1],
      [0, 0, 1, 0, -1, 0, 0,  0],
      [0, 0, 0, 1,  0, 0, 0, -1],
    ];

    const M0 = Array(4).fill(0).map(() => Array(4).fill(0));
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let k = 0; k < 8; k++) {
          if (k !== 5) sum += QI_ps[r][k] * this.invZ_fixed[k] * QV_ps[c][k];
        }
        M0[r][c] = sum;
      }
    }
    const invM0 = matInv4(M0);
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        this.M0_inv[r * 4 + c] = invM0[r][c];
      }
    }
    this.u[0] = invM0[0][1];
    this.u[1] = invM0[1][1];
    this.u[2] = invM0[2][1];
    this.u[3] = invM0[3][1];

    this.v[0] = invM0[1][0];
    this.v[1] = invM0[1][1];
    this.v[2] = invM0[1][2];
    this.v[3] = invM0[1][3];

    this.alpha = invM0[1][1];

    // -------------------------------------------------------------
    // 3. Output Stage Setup (Section 5, Eq 22)
    // -------------------------------------------------------------
    const Z3_out = 1 / (2 * this.fs * this.C3);
    const Z_out = [this.R6, this.R6, Z3_out, this.R7, this.R6, this.R6];

    const Q_out = [
      [1, 0, 0, -1, 1, -1],
      [0, 1, 0, -1, 0, -1],
      [0, 0, 1,  0, 0, -1],
    ];

    const M_out: number[][] = Array(3).fill(0).map(() => Array(3).fill(0));
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let k = 0; k < 6; k++) sum += Q_out[r][k] * (1 / Z_out[k]) * Q_out[c][k];
        M_out[r][c] = sum;
      }
    }
    const Minv_out = matInv3(M_out);

    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        let sum = 0;
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 3; c++) {
            sum += Q_out[r][i] * Minv_out[r][c] * Q_out[c][j] * (1 / Z_out[j]);
          }
        }
        this.S_out[i * 6 + j] = 2 * sum - (i === j ? 1 : 0);
      }
    }

    this.warmup();
  }

  private warmup() {
    this.b_in[3] = this.Vref;
    for (let u = 0; u < 4; u++) {
      this.unit_b[u][7] = this.Vref;
    }
    for (let i = 0; i < 2000; i++) {
      this.processSample(0);
    }
    this.dcPrevIn = 0;
    this.dcPrevOut = 0;
  }

  /**
   * JFET Time-Varying Resistor Model with Stage-Specific Tolerance (DAFx14 & DAFx24)
   * Uses continuous physical sub-threshold softplus model for smooth transition into pinch-off.
   * Completely eliminates zero-crossing impedance collapse and discontinuous cutoff distortion.
   */
  public computeRJFET(v1: number, v2: number, stageIdx: number = 0): number {
    const Vp_u = this.stageVp[stageIdx] || this.jfet.Vp;
    const IS0_u = this.stageIS0[stageIdx] || this.jfet.IS0;
    const diff = v1 - Vp_u;

    // Thermal / sub-threshold voltage parameter (~28 mV)
    // Ensures C-infinity smooth continuity through pinch-off threshold
    const Vt = 0.028;
    let Veff: number;
    if (diff > 0.25) {
      Veff = diff;
    } else if (diff < -0.25) {
      Veff = Vt * Math.exp(diff / Vt);
    } else {
      Veff = Vt * Math.log(1 + Math.exp(diff / Vt));
    }

    // Small-signal channel conductance with subtle Early effect modulation
    const g0 = (2 * IS0_u) / (Vp_u * Vp_u);
    const v2_abs = Math.abs(v2);
    const gds = g0 * Veff * (1 + this.jfet.lambda * v2_abs);

    return 1 / Math.max(1e-7, gds);
  }

  /**
   * LFO Step with either:
   * - 'curved_analog': Realistic op-amp RC low-pass smoothing (Eichas et al. DAFx14)
   * - 'pure_triangle': Pure mathematical triangle wave (Giampiccolo et al. DAFx24 Section 5)
   */
  private stepLFO(): number {
    this.lfoPhase += this.speedHz / this.fs;
    if (this.lfoPhase >= 1) this.lfoPhase -= 1;

    let tri = 0;
    if (this.lfoPhase < this.lfoDutyCycle) {
      tri = (this.lfoPhase / this.lfoDutyCycle) * 2 - 1;
    } else {
      tri = 1 - ((this.lfoPhase - this.lfoDutyCycle) / (1 - this.lfoDutyCycle)) * 2;
    }

    const rawVoltage = this.lfoOffset + this.lfoAmplitude * tri;

    if (this.lfoShape === 'curved_analog') {
      // Model the RC smoothing lowpass filter (R28*C8) of the analog MXR circuit
      this.lfoSmoothState += this.lfoFilterAlpha * (rawVoltage - this.lfoSmoothState);
      return this.lfoSmoothState;
    }

    return rawVoltage;
  }

  /**
   * Ultra-fast sample processor
   */
  public processSample(vin: number): number {
    // -------------------------------------------------------------
    // Stage 1: Input Buffer Stage (Fig. 1, Eq 20)
    // -------------------------------------------------------------
    this.b_in[0] = vin;
    this.b_in[1] = 0;
    this.b_in[3] = this.Vref;

    const a1 = this.S_in[4]*this.b_in[0] + this.S_in[5]*this.b_in[1] + this.S_in[6]*this.b_in[2] + this.S_in[7]*this.b_in[3];
    const a2 = this.S_in[8]*this.b_in[0] + this.S_in[9]*this.b_in[1] + this.S_in[10]*this.b_in[2] + this.S_in[11]*this.b_in[3];

    this.b_in[2] = a2;
    const V1 = a1 * 0.5;

    // -------------------------------------------------------------
    // LFO Modulation
    // -------------------------------------------------------------
    const VLFO = this.stepLFO();
    const v1_jfet = VLFO - this.Vref; // vgs

    // -------------------------------------------------------------
    // Stage 2: Cascade of All-Pass Units (Fig. 6, Eq 21)
    // -------------------------------------------------------------
    let Vps_curr = V1;
    // Block Logo feedback mod: 22k resistor from stage 4 to stage 2 (Kiiski et al. DAFx16)
    const fbSignal = this.feedbackEnabled ? (this.prevV2 * 0.22) : 0;

    for (let u = 0; u < this.activeStages; u++) {
      const b = this.unit_b[u];
      b[0] = (u === 1 && this.feedbackEnabled) ? (Vps_curr - fbSignal) : Vps_curr;
      b[1] = 0;
      b[2] = 0;
      b[4] = 0;
      b[5] = 0;
      b[6] = 0;
      b[7] = this.Vref;

      // Compute channel resistance with stage-specific tolerance (DAFx14)
      const RJFET = this.computeRJFET(v1_jfet, this.unit_v2[u], u);
      const g5 = 1 / RJFET;

      this.lastDiagnostics.rJfet[u] = RJFET;
      this.lastDiagnostics.vds[u] = this.unit_v2[u];
      const Rpar = (this.R5 * RJFET) / (this.R5 + RJFET);
      this.lastDiagnostics.breakFreqs[u] = 1 / (2 * Math.PI * Rpar * this.C2);

      const x0 = b[0] * this.invZ_fixed[0];
      const x1 = b[1] * this.invZ_fixed[1];
      const x2 = b[2] * this.invZ_fixed[2];
      const x3 = b[3] * this.invZ_fixed[3];
      const x4 = b[4] * this.invZ_fixed[4];
      const x5 = 0;
      const x6 = b[6] * this.invZ_fixed[6];
      const x7 = b[7] * this.invZ_fixed[7];

      const y0 = x0 - x4 - x7;
      const y1 = x1 + x5 - x7;
      const y2 = x2 - x4;
      const y3 = x3 - x7;

      // Sherman-Morrison vector solver: w = M0_inv*y - beta*(v.y)*u
      const w0_0 = this.M0_inv[0]*y0 + this.M0_inv[1]*y1 + this.M0_inv[2]*y2 + this.M0_inv[3]*y3;
      const w0_1 = this.M0_inv[4]*y0 + this.M0_inv[5]*y1 + this.M0_inv[6]*y2 + this.M0_inv[7]*y3;
      const w0_2 = this.M0_inv[8]*y0 + this.M0_inv[9]*y1 + this.M0_inv[10]*y2 + this.M0_inv[11]*y3;
      const w0_3 = this.M0_inv[12]*y0 + this.M0_inv[13]*y1 + this.M0_inv[14]*y2 + this.M0_inv[15]*y3;

      const vDotY = this.v[0]*y0 + this.v[1]*y1 + this.v[2]*y2 + this.v[3]*y3;
      const beta = g5 / (1 + this.alpha * g5);
      const scale = beta * vDotY;

      const w0 = w0_0 - scale * this.u[0];
      const w1 = w0_1 - scale * this.u[1];
      const w2 = w0_2 - scale * this.u[2];
      const w3 = w0_3 - scale * this.u[3];

      const a3 = 2 * w3 - b[3];
      const a5 = 2 * w1 - b[5];
      const a6 = 2 * (-w0 - w2 - w3) - b[6];

      b[3] = a3;
      this.unit_v2[u] = a5 * 0.5;
      Vps_curr = a6 * 0.5;
    }
    const V2 = Vps_curr;
    this.prevV2 = V2;

    // -------------------------------------------------------------
    // Stage 3: Output Stage (Fig. 3, Eq 22)
    // -------------------------------------------------------------
    this.b_out[0] = V2;
    this.b_out[1] = 0;
    this.b_out[3] = 0;
    this.b_out[4] = V1;
    this.b_out[5] = 0;

    let a5_out = 0;
    let a2_out = 0;
    for (let j = 0; j < 6; j++) {
      a5_out += this.S_out[30 + j] * this.b_out[j];
      a2_out += this.S_out[12 + j] * this.b_out[j];
    }
    this.b_out[2] = a2_out;

    const rawOut = -(a5_out * 0.5) * this.makeUpGain;

    // Vintage analog warmth: subtle harmonic soft saturation on AC output (Huovilainen DAFx05)
    // Preserves clean linear headroom up to 1.2V peak, gently soft-compressing only extreme spikes
    let warmedOut = rawOut;
    if (this.analogWarmth) {
      const threshold = 1.2;
      const absOut = Math.abs(rawOut);
      if (absOut > threshold) {
        const excess = absOut - threshold;
        warmedOut = Math.sign(rawOut) * (threshold + 0.5 * Math.tanh(excess / 0.5));
      }
    }

    // 22 Hz DC-blocking filter (matches original MXR Phase 90 hardware output)
    const outFiltered = this.dcAlpha * (this.dcPrevOut + warmedOut - this.dcPrevIn);
    this.dcPrevIn = warmedOut;
    this.dcPrevOut = outFiltered;

    // Diagnostics cache
    this.lastDiagnostics.vin = vin;
    this.lastDiagnostics.vout = outFiltered;
    this.lastDiagnostics.v1 = V1;
    this.lastDiagnostics.v2 = V2;
    this.lastDiagnostics.vLfo = VLFO;
    this.lastDiagnostics.vgs = v1_jfet;

    return outFiltered;
  }

  public processBuffer(input: Float32Array, output: Float32Array): void {
    const len = input.length;
    for (let i = 0; i < len; i++) {
      output[i] = this.processSample(input[i]);
    }
  }
}
