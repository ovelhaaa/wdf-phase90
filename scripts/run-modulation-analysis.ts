/**
 * M2.8 Dynamic Modulation, Bias Curve, JFET Spread & Harmonic Analysis CLI
 * (`npm run validate:modulation`)
 *
 * Writes reports/m2-modulation-analysis.json.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { MXRPhase90WDF } from '../src/dsp/wdfPhase90';
import {
  analyzeAmplitudeHarmonics,
  analyzeBiasCurve,
  analyzeMatchingSpreadSweep,
  analyzeModulationCycle,
} from '../src/validation/modulationMetrics';
import {
  ValidationCheckResult,
  buildValidationReport,
} from '../src/validation/validationReport';

function round4(x: number): number {
  return Number.isFinite(x) ? Math.round(x * 1e4) / 1e4 : x;
}

export function runModulationAnalysis() {
  const cycle48k = analyzeModulationCycle({ sampleRate: 48000, speedHz: 2.0 }, 36);
  const cycle96k = analyzeModulationCycle({ sampleRate: 96000, speedHz: 2.0 }, 36);
  const biasCurve = analyzeBiasCurve([2.95, 3.05, 3.15, 3.25, 3.35, 3.45, 3.55], 48000);
  const spreadSweep = analyzeMatchingSpreadSweep([0.0, 0.01, 0.03, 0.05, 0.08, 0.15], 48000);
  const amplitudeHarmonics = analyzeAmplitudeHarmonics([0.05, 0.15, 0.25, 0.5, 1.0], 96000, 1000, 0.325);

  const checks: ValidationCheckResult[] = [];

  // Check 1: Analytical notch tracking across full LFO cycle at 96 kHz
  const maxErr96k = Math.max(
    cycle96k.notch1.maxErrorVsAnalyticalPct,
    cycle96k.notch2.maxErrorVsAnalyticalPct
  );
  checks.push({
    id: 'm2_8_full_cycle_notch_accuracy_96k',
    category: 1,
    name: 'Full-cycle (36-phase) notch tracking vs bilinear-warped analytical equations (96 kHz)',
    status: maxErr96k < 2.0 ? 'pass' : 'fail',
    measuredValue: round4(maxErr96k),
    expectedOrTolerance: '< 2.0% across all 36 LFO phases',
    units: '%',
    notes: `Notch 1: ${cycle96k.notch1.minFreqHz.toFixed(1)}–${cycle96k.notch1.maxFreqHz.toFixed(1)} Hz (${cycle96k.notch1.spanOctaves.toFixed(2)} oct, mean depth ${cycle96k.notch1.meanDepthDb.toFixed(1)} dB); Notch 2: ${cycle96k.notch2.minFreqHz.toFixed(1)}–${cycle96k.notch2.maxFreqHz.toFixed(1)} Hz`,
  });

  // Check 2: Rise/fall asymmetry matches 65%/35% duty cycle (expected fall/rise velocity ratio ~ 65/35 = 1.857)
  const expectedAsym = 0.65 / 0.35;
  checks.push({
    id: 'm2_8_duty_cycle_asymmetry',
    category: 1,
    name: 'Notch sweep rise/fall velocity asymmetry (65% duty cycle)',
    status:
      Math.abs(cycle96k.notch1.riseFallAsymmetryRatio - expectedAsym) / expectedAsym < 0.25
        ? 'pass'
        : 'warn',
    measuredValue: round4(cycle96k.notch1.riseFallAsymmetryRatio),
    expectedOrTolerance: `~${expectedAsym.toFixed(2)} (65%/35% asymmetric triangle LFO)`,
    units: 'ratio',
    notes: `Peak rise=${cycle96k.notch1.peakRiseVelocityOctPerSec.toFixed(2)} oct/s, peak fall=${cycle96k.notch1.peakFallVelocityOctPerSec.toFixed(2)} oct/s`,
  });

  // Check 3: Bias sweep monotonicity across conduction region (>= 3.15 V)
  const conductiveBias = biasCurve.filter((b) => b.biasVolts >= 3.15 && b.notch1Hz !== null);
  let biasMonotonic = conductiveBias.length >= 4;
  for (let i = 1; i < conductiveBias.length; i++) {
    if ((conductiveBias[i].notch1Hz ?? 0) <= (conductiveBias[i - 1].notch1Hz ?? 0)) {
      biasMonotonic = false;
    }
  }
  checks.push({
    id: 'm2_8_bias_monotonicity',
    category: 1,
    name: 'Bias voltage sweep monotonicity (3.15 V .. 3.55 V)',
    status: biasMonotonic ? 'pass' : 'fail',
    measuredValue: conductiveBias.map((b) => `${b.biasVolts}V:${b.notch1Hz?.toFixed(0)}Hz`).join(', '),
    expectedOrTolerance: 'Strictly increasing Notch 1 frequency with increasing Vbias',
    units: 'Hz',
    notes: 'Confirms physical JFET channel conductance increases monotonically with Vgs above pinch-off.',
  });

  // Check 4: JFET matching spread staggers break frequencies while keeping all-pass cancellation active
  const spread15 = spreadSweep.find((s) => s.spreadPercent === 15);
  checks.push({
    id: 'm2_8_jfet_matching_spread',
    category: 1,
    name: 'JFET quad tolerance spread sweep (0%..15%) shifts notches without instability',
    status:
      spread15 && spread15.notch1DepthDb !== null && spread15.notch1DepthDb < -20
        ? 'pass'
        : 'warn',
    measuredValue: spread15?.notch1ShiftVsIdealHz !== null && spread15?.notch1ShiftVsIdealHz !== undefined
      ? round4(spread15.notch1ShiftVsIdealHz)
      : null,
    expectedOrTolerance: 'Measurable shift with preserved deep cancellation (< -20 dB)',
    units: 'Hz shift @ 15%',
    notes: `15% spread Notch 1=${spread15?.notch1Hz?.toFixed(1)} Hz (${spread15?.notch1DepthDb?.toFixed(1)} dB)`,
  });

  const wdfRef = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 96000 });
  const report = buildValidationReport({
    reportType: 'm2-modulation-analysis',
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    dspConfiguration: wdfRef.getConfigurationSnapshot(),
    methodology: [
      'Multi-phase frozen-LFO small-signal impulse responses (eps = 1e-3 V, 36 phases across [0, 1)) eliminate moving-LFO FFT smearing.',
      'Notch frequencies refined via local 9-point logarithmic search around each local minimum below -10 dB.',
      'Theoretical reference uses exact bilinear-warped all-pass notch locations fd = (fs/pi)*atan(pi*fa/fs) with fa = fb*(sqrt(2) +/- 1).',
      'Amplitude-dependent harmonics evaluated at frozen center bias (VLFO = 3.25 V, phase = 0.325) using Hann coherent-gain normalization (2 / sum(w)).',
    ],
    tolerances: {
      notchFreqErrorVsAnalytical: '< 2.0%',
      dutyCycleVelocityAsymmetry: '1.86 ± 25%',
      biasMonotonicity: 'strictly increasing for Vbias >= 3.15 V',
    },
    checks,
    limitations: [
      'Frozen-LFO impulse analysis characterizes quasi-static instantaneous transfer functions; fast audio-rate modulation sidebands are evaluated separately via STFT spectrograms.',
    ],
    unavailableReferences: [],
    data: {
      cycle48k,
      cycle96k,
      biasCurve,
      spreadSweep,
      amplitudeHarmonics,
    },
  });

  const outPath = 'reports/m2-modulation-analysis.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rep = runModulationAnalysis();
  console.log('=== M2 Modulation & Nonlinear Analysis Summary ===');
  console.log('Summary:', rep.summary);
  for (const c of rep.checks) {
    console.log(`[${c.status.toUpperCase()}] ${c.name}: ${c.measuredValue} (${c.notes})`);
  }
  console.log('Saved reports/m2-modulation-analysis.json');
}
