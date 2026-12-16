/**
 * M2.8 Dynamic Phaser Modulation, Bias Curve, JFET Spread & Harmonic Analysis
 *
 * Uses multi-phase frozen-LFO small-signal impulse responses (avoiding moving-LFO
 * FFT smearing) to measure instantaneous notch trajectories, sweep velocity,
 * rise/fall asymmetry, bias curves, and JFET quad matching tolerance effects.
 */

import {
  MXRPhase90WDF,
  WDFPhase90Config,
  JfetModelType,
  WDFConfigurationSnapshot,
} from '../dsp/wdfPhase90';
import { evaluateCoherentToneAmp } from './spectralMetrics';

export interface NotchPhasePoint {
  phase: number;
  timeNormalizedSec: number;
  vLfo: number;
  vgs: number;
  rJfetOhms: number;
  breakFreqAnalogHz: number;
  theoreticalNotch1Hz: number;
  theoreticalNotch2Hz: number;
  measuredNotch1Hz: number | null;
  measuredNotch1DepthDb: number | null;
  measuredNotch2Hz: number | null;
  measuredNotch2DepthDb: number | null;
  notch1ErrorPct: number | null;
  notch2ErrorPct: number | null;
  notchRatio: number | null;
}

export interface NotchTrajectorySummary {
  sampleRate: number;
  speedHz: number;
  phaseCount: number;
  configuration: WDFConfigurationSnapshot;
  notch1: {
    minFreqHz: number;
    maxFreqHz: number;
    centerFreqGeomHz: number;
    spanOctaves: number;
    meanDepthDb: number;
    deepestDb: number;
    maxErrorVsAnalyticalPct: number;
    peakRiseVelocityOctPerSec: number;
    peakFallVelocityOctPerSec: number;
    riseFallAsymmetryRatio: number;
  };
  notch2: {
    minFreqHz: number;
    maxFreqHz: number;
    centerFreqGeomHz: number;
    spanOctaves: number;
    meanDepthDb: number;
    deepestDb: number;
    maxErrorVsAnalyticalPct: number;
  };
  meanNotchRatio: number;
  theoreticalNotchRatio: number;
  trajectory: NotchPhasePoint[];
}

export interface BiasSweepPoint {
  biasVolts: number;
  vgsVolts: number;
  rJfetOhms: number;
  breakFreqHz: number;
  notch1Hz: number | null;
  notch1DepthDb: number | null;
  notch2Hz: number | null;
  notch2DepthDb: number | null;
}

export interface MatchingSpreadPoint {
  spreadFraction: number;
  spreadPercent: number;
  stageBreakFreqsHz: number[];
  notch1Hz: number | null;
  notch1DepthDb: number | null;
  notch2Hz: number | null;
  notch2DepthDb: number | null;
  notch1ShiftVsIdealHz: number | null;
  notch2ShiftVsIdealHz: number | null;
}

export interface AmplitudeHarmonicPoint {
  jfetModel: JfetModelType;
  inputAmpVolts: number;
  h1Volts: number;
  h2Volts: number;
  h3Volts: number;
  h4Volts: number;
  h5Volts: number;
  h2ToH1Db: number;
  h3ToH1Db: number;
  thdPercent: number;
  v2DcShiftVolts: number;
}

function warpBilinear(fa: number, fs: number): number {
  return (fs / Math.PI) * Math.atan((Math.PI * fa) / fs);
}

/**
 * Evaluates small-signal frequency response on a dense log grid and refines
 * each detected notch with parabolic interpolation on dB magnitude.
 */
export function detectFrozenNotches(
  config: WDFPhase90Config,
  irLen: number = 4096,
  gridPoints: number = 220
): {
  vLfo: number;
  vgs: number;
  rJfetOhms: number;
  breakFreqAnalogHz: number;
  stageBreakFreqsHz: number[];
  notches: Array<{ freqHz: number; depthDb: number }>;
} {
  const fs = config.sampleRate ?? 48000;
  const wdf = new MXRPhase90WDF({
    ...config,
    sampleRate: fs,
    lfoFrozen: true,
    diagnosticsEnabled: true,
  });

  // Read operating point at silence
  wdf.processSample(0);
  const diag = wdf.getDiagnostics();
  const vLfo = diag.vLfo;
  const vgs = diag.vgs;
  const rJfetOhms = diag.rJfet[0];
  const breakFreqAnalogHz = diag.breakFreqs[0];
  const stageBreakFreqsHz = [...diag.breakFreqs];

  // Reset & capture small-signal impulse response (eps = 1e-3 V => linear regime)
  wdf.reset(true);
  const eps = 1e-3;
  const ir = new Float64Array(irLen);
  for (let n = 0; n < irLen; n++) {
    ir[n] = wdf.processSample(n === 0 ? eps : 0) / eps;
  }

  const fMin = 50.0;
  const fMax = Math.min(18000.0, fs * 0.45);
  const freqs = new Float64Array(gridPoints);
  const magDb = new Float64Array(gridPoints);

  for (let i = 0; i < gridPoints; i++) {
    const f = fMin * Math.pow(fMax / fMin, i / (gridPoints - 1));
    freqs[i] = f;
    const omega = (2.0 * Math.PI * f) / fs;
    let re = 0;
    let im = 0;
    for (let n = 0; n < irLen; n++) {
      const ang = omega * n;
      re += ir[n] * Math.cos(ang);
      im -= ir[n] * Math.sin(ang);
    }
    magDb[i] = 20.0 * Math.log10(Math.max(1e-9, Math.hypot(re, im)));
  }

  // Find local minima below -10 dB and refine with local zoom
  const rawMinima: Array<{ idx: number; freqHz: number; depthDb: number }> = [];
  for (let i = 1; i < gridPoints - 1; i++) {
    if (magDb[i] < magDb[i - 1] && magDb[i] < magDb[i + 1] && magDb[i] < -10.0) {
      // Fine 9-point log search between freqs[i-1] and freqs[i+1]
      const lo = freqs[i - 1];
      const hi = freqs[i + 1];
      let bestF = freqs[i];
      let bestDb = magDb[i];
      for (let j = 0; j < 9; j++) {
        const fTest = lo * Math.pow(hi / lo, j / 8);
        const omega = (2.0 * Math.PI * fTest) / fs;
        let re = 0;
        let im = 0;
        for (let n = 0; n < irLen; n++) {
          const ang = omega * n;
          re += ir[n] * Math.cos(ang);
          im -= ir[n] * Math.sin(ang);
        }
        const db = 20.0 * Math.log10(Math.max(1e-9, Math.hypot(re, im)));
        if (db < bestDb) {
          bestDb = db;
          bestF = fTest;
        }
      }
      rawMinima.push({ idx: i, freqHz: bestF, depthDb: bestDb });
    }
  }

  return {
    vLfo,
    vgs,
    rJfetOhms,
    breakFreqAnalogHz,
    stageBreakFreqsHz,
    notches: rawMinima.map(({ freqHz, depthDb }) => ({ freqHz, depthDb })),
  };
}

/**
 * Analyzes full-cycle notch trajectories using multi-phase frozen-LFO responses (M2.8).
 */
export function analyzeModulationCycle(
  baseConfig: WDFPhase90Config = {},
  phaseCount: number = 36
): NotchTrajectorySummary {
  const fs = baseConfig.sampleRate ?? 48000;
  const speedHz = baseConfig.speedHz ?? 2.0;
  const periodSec = speedHz > 0 ? 1.0 / speedHz : 1.0;

  const refInstance = new MXRPhase90WDF({
    profile: 'paper_reference',
    ...baseConfig,
    sampleRate: fs,
    speedHz,
  });
  const configuration = refInstance.getConfigurationSnapshot();

  const trajectory: NotchPhasePoint[] = [];

  for (let i = 0; i < phaseCount; i++) {
    const phase = i / phaseCount;
    const det = detectFrozenNotches(
      {
        profile: 'paper_reference',
        ...baseConfig,
        sampleRate: fs,
        speedHz,
        lfoFrozen: true,
        lfoFrozenPhase: phase,
      },
      4096,
      200
    );

    const th1 = warpBilinear(det.breakFreqAnalogHz * (Math.SQRT2 - 1), fs);
    const th2 = warpBilinear(det.breakFreqAnalogHz * (Math.SQRT2 + 1), fs);
    const n1 = det.notches[0] ?? null;
    const n2 = det.notches[1] ?? null;

    const err1 = n1 ? (Math.abs(n1.freqHz - th1) / th1) * 100.0 : null;
    const err2 = n2 ? (Math.abs(n2.freqHz - th2) / th2) * 100.0 : null;
    const ratio = n1 && n2 ? n2.freqHz / n1.freqHz : null;

    trajectory.push({
      phase,
      timeNormalizedSec: phase * periodSec,
      vLfo: det.vLfo,
      vgs: det.vgs,
      rJfetOhms: det.rJfetOhms,
      breakFreqAnalogHz: det.breakFreqAnalogHz,
      theoreticalNotch1Hz: th1,
      theoreticalNotch2Hz: th2,
      measuredNotch1Hz: n1 ? n1.freqHz : null,
      measuredNotch1DepthDb: n1 ? n1.depthDb : null,
      measuredNotch2Hz: n2 ? n2.freqHz : null,
      measuredNotch2DepthDb: n2 ? n2.depthDb : null,
      notch1ErrorPct: err1,
      notch2ErrorPct: err2,
      notchRatio: ratio,
    });
  }

  const n1Freqs = trajectory
    .map((p) => p.measuredNotch1Hz)
    .filter((v): v is number => v !== null);
  const n1Depths = trajectory
    .map((p) => p.measuredNotch1DepthDb)
    .filter((v): v is number => v !== null);
  const n1Errs = trajectory
    .map((p) => p.notch1ErrorPct)
    .filter((v): v is number => v !== null);

  const n2Freqs = trajectory
    .map((p) => p.measuredNotch2Hz)
    .filter((v): v is number => v !== null);
  const n2Depths = trajectory
    .map((p) => p.measuredNotch2DepthDb)
    .filter((v): v is number => v !== null);
  const n2Errs = trajectory
    .map((p) => p.notch2ErrorPct)
    .filter((v): v is number => v !== null);

  const ratios = trajectory
    .map((p) => p.notchRatio)
    .filter((v): v is number => v !== null);

  // Compute instantaneous sweep velocity in octaves/second around the cycle
  const dtStep = periodSec / phaseCount;
  let peakRiseVel = 0;
  let peakFallVel = 0;
  for (let i = 0; i < trajectory.length; i++) {
    const curr = trajectory[i].measuredNotch1Hz;
    const next = trajectory[(i + 1) % trajectory.length].measuredNotch1Hz;
    if (curr && next && dtStep > 0) {
      const octPerSec = Math.log2(next / curr) / dtStep;
      if (octPerSec > peakRiseVel) peakRiseVel = octPerSec;
      if (octPerSec < 0 && -octPerSec > peakFallVel) peakFallVel = -octPerSec;
    }
  }

  const n1Min = n1Freqs.length ? Math.min(...n1Freqs) : 0;
  const n1Max = n1Freqs.length ? Math.max(...n1Freqs) : 0;
  const n2Min = n2Freqs.length ? Math.min(...n2Freqs) : 0;
  const n2Max = n2Freqs.length ? Math.max(...n2Freqs) : 0;

  return {
    sampleRate: fs,
    speedHz,
    phaseCount,
    configuration,
    notch1: {
      minFreqHz: n1Min,
      maxFreqHz: n1Max,
      centerFreqGeomHz: n1Min > 0 && n1Max > 0 ? Math.sqrt(n1Min * n1Max) : 0,
      spanOctaves: n1Min > 0 && n1Max > 0 ? Math.log2(n1Max / n1Min) : 0,
      meanDepthDb: n1Depths.length ? n1Depths.reduce((a, b) => a + b, 0) / n1Depths.length : 0,
      deepestDb: n1Depths.length ? Math.min(...n1Depths) : 0,
      maxErrorVsAnalyticalPct: n1Errs.length ? Math.max(...n1Errs) : 0,
      peakRiseVelocityOctPerSec: peakRiseVel,
      peakFallVelocityOctPerSec: peakFallVel,
      riseFallAsymmetryRatio: peakRiseVel > 1e-9 ? peakFallVel / peakRiseVel : 1.0,
    },
    notch2: {
      minFreqHz: n2Min,
      maxFreqHz: n2Max,
      centerFreqGeomHz: n2Min > 0 && n2Max > 0 ? Math.sqrt(n2Min * n2Max) : 0,
      spanOctaves: n2Min > 0 && n2Max > 0 ? Math.log2(n2Max / n2Min) : 0,
      meanDepthDb: n2Depths.length ? n2Depths.reduce((a, b) => a + b, 0) / n2Depths.length : 0,
      deepestDb: n2Depths.length ? Math.min(...n2Depths) : 0,
      maxErrorVsAnalyticalPct: n2Errs.length ? Math.max(...n2Errs) : 0,
    },
    meanNotchRatio: ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : 0,
    theoreticalNotchRatio: (Math.SQRT2 + 1) / (Math.SQRT2 - 1), // 3 + 2*sqrt(2) ≈ 5.8284
    trajectory,
  };
}

/**
 * Evaluates center-phase notch response across bias trimpot voltages (M2.8).
 */
export function analyzeBiasCurve(
  biasVoltages: number[] = [2.95, 3.05, 3.15, 3.25, 3.35, 3.45, 3.55],
  sampleRate: number = 48000
): BiasSweepPoint[] {
  return biasVoltages.map((biasVolts) => {
    const det = detectFrozenNotches(
      {
        profile: 'paper_reference',
        sampleRate,
        lfoOffset: biasVolts,
        lfoFrozen: true,
        lfoFrozenPhase: 0.325,
      },
      4096,
      200
    );
    return {
      biasVolts,
      vgsVolts: det.vgs,
      rJfetOhms: det.rJfetOhms,
      breakFreqHz: det.breakFreqAnalogHz,
      notch1Hz: det.notches[0]?.freqHz ?? null,
      notch1DepthDb: det.notches[0]?.depthDb ?? null,
      notch2Hz: det.notches[1]?.freqHz ?? null,
      notch2DepthDb: det.notches[1]?.depthDb ?? null,
    };
  });
}

/**
 * Evaluates JFET quad matching tolerance spread impact (0%, 1%, 3%, 5%, 8%, 15%) (M2.8).
 */
export function analyzeMatchingSpreadSweep(
  spreads: number[] = [0.0, 0.01, 0.03, 0.05, 0.08, 0.15],
  sampleRate: number = 48000
): MatchingSpreadPoint[] {
  let idealN1: number | null = null;
  let idealN2: number | null = null;

  return spreads.map((spread) => {
    const det = detectFrozenNotches(
      {
        profile: 'paper_reference',
        sampleRate,
        jfetMatchingSpread: spread,
        lfoFrozen: true,
        lfoFrozenPhase: 0.325,
      },
      4096,
      220
    );
    const n1 = det.notches[0]?.freqHz ?? null;
    const n2 = det.notches[1]?.freqHz ?? null;
    if (spread === 0) {
      idealN1 = n1;
      idealN2 = n2;
    }
    return {
      spreadFraction: spread,
      spreadPercent: spread * 100,
      stageBreakFreqsHz: det.stageBreakFreqsHz,
      notch1Hz: n1,
      notch1DepthDb: det.notches[0]?.depthDb ?? null,
      notch2Hz: n2,
      notch2DepthDb: det.notches[1]?.depthDb ?? null,
      notch1ShiftVsIdealHz: n1 !== null && idealN1 !== null ? n1 - idealN1 : null,
      notch2ShiftVsIdealHz: n2 !== null && idealN2 !== null ? n2 - idealN2 : null,
    };
  });
}

/**
 * Evaluates amplitude-dependent harmonic distortion at frozen center bias (M2.1.4.2 / M2.8 / M2.11).
 */
export function analyzeAmplitudeHarmonics(
  amplitudes: number[] = [0.05, 0.15, 0.25, 0.5, 1.0],
  sampleRate: number = 96000,
  f0: number = 1000,
  lfoFrozenPhase: number = 0.325
): AmplitudeHarmonicPoint[] {
  const models: JfetModelType[] = ['paper_reference', 'smooth_musical'];
  const out: AmplitudeHarmonicPoint[] = [];

  for (const jfetModel of models) {
    for (const amp of amplitudes) {
      const wdf = new MXRPhase90WDF({
        profile: 'paper_reference',
        jfetModel,
        sampleRate,
        lfoFrozen: true,
        lfoFrozenPhase,
        analogWarmth: false,
        diagnosticsEnabled: true,
      });

      const settleN = 8192;
      const evalN = 8192;
      for (let i = 0; i < settleN; i++) {
        wdf.processSample(amp * Math.sin((2.0 * Math.PI * f0 * i) / sampleRate));
      }

      const buf = new Float64Array(evalN);
      let v2Sum = 0;
      for (let i = 0; i < evalN; i++) {
        buf[i] = wdf.processSample(
          amp * Math.sin((2.0 * Math.PI * f0 * (settleN + i)) / sampleRate)
        );
        v2Sum += wdf.lastDiagnostics.v2Relative;
      }

      const h1 = evaluateCoherentToneAmp(buf, f0, sampleRate);
      const h2 = evaluateCoherentToneAmp(buf, f0 * 2, sampleRate);
      const h3 = evaluateCoherentToneAmp(buf, f0 * 3, sampleRate);
      const h4 = evaluateCoherentToneAmp(buf, f0 * 4, sampleRate);
      const h5 = evaluateCoherentToneAmp(buf, f0 * 5, sampleRate);
      const thdPercent =
        h1 > 1e-12 ? (Math.sqrt(h2 * h2 + h3 * h3 + h4 * h4 + h5 * h5) / h1) * 100.0 : 0;

      out.push({
        jfetModel,
        inputAmpVolts: amp,
        h1Volts: h1,
        h2Volts: h2,
        h3Volts: h3,
        h4Volts: h4,
        h5Volts: h5,
        h2ToH1Db: 20.0 * Math.log10(Math.max(1e-12, h2 / Math.max(1e-12, h1))),
        h3ToH1Db: 20.0 * Math.log10(Math.max(1e-12, h3 / Math.max(1e-12, h1))),
        thdPercent,
        v2DcShiftVolts: v2Sum / evalN,
      });
    }
  }

  return out;
}
