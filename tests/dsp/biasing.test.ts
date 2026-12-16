/**
 * M1.3 Biasing, DC Operating Point, Coupling Capacitor & Transient Tests
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MXRPhase90WDF } from '../../src/dsp/wdfPhase90';

function measureSineAmplitude(samples: Float64Array, freqHz: number, fs: number): number {
  const N = samples.length;
  const omega = (2 * Math.PI * freqHz) / fs;
  let re = 0;
  let im = 0;
  let wSum = 0;
  for (let n = 0; n < N; n++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
    wSum += w;
    const x = samples[n] * w;
    re += x * Math.cos(omega * n);
    im -= x * Math.sin(omega * n);
  }
  return (2 * Math.sqrt(re * re + im * im)) / wSum;
}

describe('M1.3 Biasing, DC Operating Point & Capacitor Propagation', () => {
  for (const fs of [44100, 48000, 96000]) {
    it(`maintains exact +5.1 V DC bias across all stages and 0 V output at fs=${fs} Hz`, () => {
      const wdf = new MXRPhase90WDF({
        profile: 'paper_reference',
        sampleRate: fs,
        lfoFrozen: true,
        lfoFrozenPhase: 0.325,
        initializeAtDcEquilibrium: true,
      });

      // Verify exact equilibrium from very first sample k = 0 (no warmup hack needed)
      let maxOutAbs = 0;
      for (let i = 0; i < 4096; i++) {
        const y = wdf.processSample(0);
        const absY = Math.abs(y);
        if (absY > maxOutAbs) maxOutAbs = absY;
      }

      const d = wdf.getDiagnostics();
      assert.ok(Math.abs(d.v1Absolute - 5.1) < 1e-6, `Expected V1 ≈ +5.1 V, got ${d.v1Absolute}`);
      assert.ok(Math.abs(d.v2Absolute - 5.1) < 1e-6, `Expected V2 ≈ +5.1 V, got ${d.v2Absolute}`);
      for (let s = 0; s < 4; s++) {
        assert.ok(
          Math.abs(d.stageOutputsAbsolute[s] - 5.1) < 1e-6,
          `Stage ${s + 1} DC bias drifted: ${d.stageOutputsAbsolute[s]}`
        );
        assert.ok(Math.abs(d.vds[s]) < 1e-9, `Stage ${s + 1} resting vds nonzero: ${d.vds[s]}`);
      }
      assert.ok(maxOutAbs < 1e-10, `Expected zero silence output from DC equilibrium, got ${maxOutAbs}`);
    });
  }

  it('converges naturally from 0 V cold-start (uncharged capacitors) to +5.1 V bias & 0 V output', () => {
    const fs = 48000;
    const wdf = new MXRPhase90WDF({
      profile: 'paper_reference',
      sampleRate: fs,
      lfoFrozen: true,
      lfoFrozenPhase: 0.325,
      initializeAtDcEquilibrium: false,
      extraDcBlockerEnabled: false,
    });

    // Cold-start charging for 0.25 s (~27x tau_C3 and ~52x tau_C1)
    let firstOut = 0;
    let lastOut = 0;
    const totalN = Math.floor(fs * 0.25);
    for (let i = 0; i < totalN; i++) {
      const y = wdf.processSample(0);
      if (i === 0) firstOut = y;
      lastOut = y;
    }

    const d = wdf.getDiagnostics();
    assert.ok(Math.abs(firstOut) > 1e-3, 'Cold start should produce a genuine physical RC charging transient');
    assert.ok(Math.abs(d.v1Absolute - 5.1) < 1e-4, `Cold-start V1 failed to settle: ${d.v1Absolute}`);
    assert.ok(Math.abs(d.v2Absolute - 5.1) < 1e-4, `Cold-start V2 failed to settle: ${d.v2Absolute}`);
    assert.ok(Math.abs(lastOut) < 1e-4, `Stage 3 C3 failed to block DC naturally: ${lastOut}`);
  });

  it('reproduces Stage 1 C1=10nF / R1=10k / R2=470k high-pass filter accurately (fc = 33.16 Hz)', () => {
    const fs = 48000;
    const testFreqs = [10, 33.157, 100, 1000];
    const R1 = 10000;
    const R2 = 470000;
    const C1 = 10e-9;

    for (const f of testFreqs) {
      const wdf = new MXRPhase90WDF({
        profile: 'paper_reference',
        sampleRate: fs,
        lfoFrozen: true,
        lfoFrozenPhase: 0.325,
      });

      const amp = 0.2;
      const settleN = Math.floor(fs * 0.35);
      const evalN = Math.floor(fs * 0.35);
      for (let i = 0; i < settleN; i++) {
        wdf.processSample(amp * Math.sin((2 * Math.PI * f * i) / fs));
      }
      const v1Ac = new Float64Array(evalN);
      for (let i = 0; i < evalN; i++) {
        wdf.processSample(amp * Math.sin((2 * Math.PI * f * (settleN + i)) / fs));
        v1Ac[i] = wdf.getDiagnostics().v1Relative;
      }

      const measuredGain = measureSineAmplitude(v1Ac, f, fs) / amp;
      const measuredDb = 20 * Math.log10(measuredGain);

      // Analytical transfer function: H(jw) = (jw * R2 * C1) / (1 + jw * (R1 + R2) * C1)
      const w = 2 * Math.PI * f;
      const num = w * R2 * C1;
      const den = Math.sqrt(1 + Math.pow(w * (R1 + R2) * C1, 2));
      const expectedDb = 20 * Math.log10(num / den);

      assert.ok(
        Math.abs(measuredDb - expectedDb) < 0.15,
        `Stage 1 C1 response mismatch at ${f} Hz: measured ${measuredDb.toFixed(3)} dB vs analytical ${expectedDb.toFixed(3)} dB`
      );
    }
  });

  it('blocks a +0.5 V DC input step natively via C1 and C3 without extra DC blocker', () => {
    const fs = 48000;
    const wdf = new MXRPhase90WDF({
      profile: 'paper_reference',
      sampleRate: fs,
      lfoFrozen: true,
      lfoFrozenPhase: 0.325,
      extraDcBlockerEnabled: false,
    });

    const N = Math.floor(fs * 0.3);
    let tailMax = 0;
    const tailStart = Math.floor(N * 0.85);
    for (let i = 0; i < N; i++) {
      const y = wdf.processSample(0.5);
      if (i >= tailStart) {
        const a = Math.abs(y);
        if (a > tailMax) tailMax = a;
      }
    }

    assert.ok(tailMax < 1e-4, `DC step was not blocked natively: tail max ${tailMax}`);
    assert.ok(Math.abs(wdf.getDiagnostics().v1Absolute - 5.1) < 1e-4);
    assert.ok(Math.abs(wdf.getDiagnostics().v2Absolute - 5.1) < 1e-4);
  });

  it('keeps V2 resting bias at +5.1 V for 1, 2, 3, and 4 stages and with AC-coupled musical feedback', () => {
    const fs = 48000;
    for (const stages of [1, 2, 3, 4]) {
      for (const fb of [false, true]) {
        const wdf = new MXRPhase90WDF({
          profile: 'paper_reference',
          sampleRate: fs,
          activeStages: stages,
          feedbackEnabled: fb,
          lfoFrozen: true,
          lfoFrozenPhase: 0.325,
        });
        for (let i = 0; i < 1024; i++) wdf.processSample(0);
        const d = wdf.getDiagnostics();
        assert.ok(
          Math.abs(d.v2Absolute - 5.1) < 1e-6,
          `Stage=${stages} fb=${fb}: V2 bias drifted to ${d.v2Absolute}`
        );
      }
    }
  });
});
