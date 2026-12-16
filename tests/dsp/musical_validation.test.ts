/**
 * M1.5, M1.7, M1.8, M1.9 Automated Musical Validation, Profile, Benchmark & API Tests
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MXRPhase90WDF } from '../../src/dsp/wdfPhase90';
import { runPaperBenchmark } from '../../src/dsp/benchmarkRunner';

function hannCoherentHarmonicAmp(samples: Float64Array, freqHz: number, fs: number): number {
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

function probeImpulseFrequencyResponse(wdf: MXRPhase90WDF, freqs: number[]) {
  const irLen = 8192;
  const eps = 1e-3; // Small-signal linear regime
  const ir = new Float64Array(irLen);
  for (let i = 0; i < irLen; i++) {
    ir[i] = wdf.processSample(i === 0 ? eps : 0) / eps;
  }
  return freqs.map((f) => {
    const omega = (2 * Math.PI * f) / wdf.fs;
    let re = 0;
    let im = 0;
    for (let n = 0; n < irLen; n++) {
      re += ir[n] * Math.cos(omega * n);
      im -= ir[n] * Math.sin(omega * n);
    }
    const mag = Math.sqrt(re * re + im * im);
    return {
      freqHz: f,
      mag,
      magDb: 20 * Math.log10(Math.max(1e-12, mag)),
      phaseDeg: (Math.atan2(im, re) * 180) / Math.PI,
    };
  });
}

describe('M1.7 Fundamental Musical Validation (Frequency Response, LFO & Nonlinear THD)', () => {
  it('places 4-stage frozen-LFO notches accurately at bilinear-warped fb*(sqrt(2)-1) and fb*(sqrt(2)+1)', () => {
    const fs = 96000;
    const wdf = new MXRPhase90WDF({
      profile: 'paper_reference',
      sampleRate: fs,
      lfoFrozen: true,
      lfoFrozenPhase: 0.325, // VLFO = 3.25 V -> vgs = -1.85 V
    });

    // Trigger one silent sample to read exact frozen break frequency
    wdf.processSample(0);
    const fbAnalog = wdf.getDiagnostics().breakFreqs[0];
    // Expected analog notch frequencies: fb * tan(pi/8) and fb * tan(3*pi/8)
    const fNotch1Analog = fbAnalog * (Math.SQRT2 - 1);
    const fNotch2Analog = fbAnalog * (Math.SQRT2 + 1);
    // Exact bilinear digital frequency mapping: fd = (fs/pi) * atan(pi * fa / fs)
    const warp = (fa: number) => (fs / Math.PI) * Math.atan((Math.PI * fa) / fs);
    const fNotch1Expected = warp(fNotch1Analog);
    const fNotch2Expected = warp(fNotch2Analog);

    // Dense log grid around 200 Hz .. 12 kHz (300 points)
    const freqs: number[] = [];
    for (let i = 0; i < 300; i++) {
      freqs.push(200 * Math.pow(12000 / 200, i / 299));
    }
    const fr = probeImpulseFrequencyResponse(wdf, freqs);

    // Find local minima below -15 dB
    const notches = [];
    for (let i = 1; i < fr.length - 1; i++) {
      if (fr[i].magDb < fr[i - 1].magDb && fr[i].magDb < fr[i + 1].magDb && fr[i].magDb < -15) {
        notches.push(fr[i]);
      }
    }

    assert.equal(notches.length, 2, `Expected exactly 2 notches for 4 stages, found ${notches.length}`);
    const err1Pct = (Math.abs(notches[0].freqHz - fNotch1Expected) / fNotch1Expected) * 100;
    const err2Pct = (Math.abs(notches[1].freqHz - fNotch2Expected) / fNotch2Expected) * 100;

    assert.ok(err1Pct < 2.0, `Notch 1 freq error ${err1Pct.toFixed(2)}% (${notches[0].freqHz} vs ${fNotch1Expected})`);
    assert.ok(err2Pct < 2.0, `Notch 2 freq error ${err2Pct.toFixed(2)}% (${notches[1].freqHz} vs ${fNotch2Expected})`);
    assert.ok(notches[0].magDb < -30, `Notch 1 not deep enough: ${notches[0].magDb} dB`);
    assert.ok(notches[1].magDb < -30, `Notch 2 not deep enough: ${notches[1].magDb} dB`);

    // Check passband gain at mid-peak (f = fb) matches analytical R2/(R1+R2) = -0.183 dB
    const peakResp = probeImpulseFrequencyResponse(
      new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: fs, lfoFrozen: true, lfoFrozenPhase: 0.325 }),
      [warp(fbAnalog)]
    )[0];
    assert.ok(
      Math.abs(peakResp.magDb - -0.183) < 0.2,
      `Expected passband gain ≈ -0.183 dB at center peak, got ${peakResp.magDb.toFixed(3)} dB`
    );
  });

  it('produces 1 deep notch at fb for 2 active stages, and shifts notches monotonically with bias & matching spread', () => {
    const fs = 48000;
    const wdf2 = new MXRPhase90WDF({
      profile: 'paper_reference',
      sampleRate: fs,
      activeStages: 2,
      lfoFrozen: true,
      lfoFrozenPhase: 0.325,
    });
    wdf2.processSample(0);
    const fb = wdf2.getDiagnostics().breakFreqs[0];
    const fExpected = (fs / Math.PI) * Math.atan((Math.PI * fb) / fs);
    const respAtFb = probeImpulseFrequencyResponse(wdf2, [fExpected])[0];
    assert.ok(respAtFb.magDb < -30, `2-stage phaser should cancel deeply at fb: got ${respAtFb.magDb} dB`);

    // Bias trimpot shifts lower notch upward as lfoOffset increases
    const getLowerNotch = (lfoOffset: number, spread: number) => {
      const w = new MXRPhase90WDF({
        profile: 'paper_reference',
        sampleRate: fs,
        lfoOffset,
        jfetMatchingSpread: spread,
        lfoFrozen: true,
        lfoFrozenPhase: 0.325,
      });
      const freqs: number[] = [];
      for (let i = 0; i < 250; i++) freqs.push(150 * Math.pow(3000 / 150, i / 249));
      const fr = probeImpulseFrequencyResponse(w, freqs);
      for (let i = 1; i < fr.length - 1; i++) {
        if (fr[i].magDb < fr[i - 1].magDb && fr[i].magDb < fr[i + 1].magDb && fr[i].magDb < -10) {
          return fr[i];
        }
      }
      throw new Error(`No lower notch found for lfoOffset=${lfoOffset}`);
    };

    const nCold = getLowerNotch(3.15, 0.0);
    const nMid = getLowerNotch(3.25, 0.0);
    const nHot = getLowerNotch(3.35, 0.0);
    assert.ok(
      nCold.freqHz < nMid.freqHz && nMid.freqHz < nHot.freqHz,
      `Bias voltage must shift lower notch monotonically: ${nCold.freqHz.toFixed(1)} < ${nMid.freqHz.toFixed(1)} < ${nHot.freqHz.toFixed(1)}`
    );

    // JFET matching spread staggers individual stage break frequencies and shifts the combined notch position
    const nSpread = getLowerNotch(3.25, 0.08);
    assert.ok(
      Math.abs(nSpread.freqHz - nMid.freqHz) > 10.0,
      `Expected 8% JFET spread to shift lower notch frequency (${nSpread.freqHz.toFixed(1)} Hz vs ${nMid.freqHz.toFixed(1)} Hz)`
    );
    assert.ok(nSpread.magDb < -25, `All-pass cascade with JFET spread must still achieve deep cancellation (${nSpread.magDb.toFixed(1)} dB)`);
  });

  it('verifies LFO rate, amplitude, offset, 65% duty cycle, periodicity, and fs-independence', () => {
    for (const fs of [44100, 48000, 96000]) {
      const speedHz = 2.0;
      const wdf = new MXRPhase90WDF({
        profile: 'paper_reference',
        sampleRate: fs,
        speedHz,
        lfoOffset: 3.25,
        lfoAmplitude: 0.15,
        lfoDutyCycle: 0.65,
      });

      const periodSamples = Math.round(fs / speedHz);
      const lfo = new Float64Array(periodSamples * 2);
      let minV = Infinity;
      let maxV = -Infinity;
      let peakIdxFirstPeriod = 0;
      let peakValFirstPeriod = -Infinity;

      for (let i = 0; i < lfo.length; i++) {
        wdf.processSample(0);
        const v = wdf.getDiagnostics().vLfo;
        lfo[i] = v;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
        if (i < periodSamples && v > peakValFirstPeriod) {
          peakValFirstPeriod = v;
          peakIdxFirstPeriod = i;
        }
      }

      const measuredAmp = (maxV - minV) * 0.5;
      const measuredOffset = (maxV + minV) * 0.5;
      const measuredDuty = peakIdxFirstPeriod / periodSamples;

      assert.ok(Math.abs(measuredAmp - 0.15) < 0.002, `LFO amp mismatch at fs=${fs}: ${measuredAmp}`);
      assert.ok(Math.abs(measuredOffset - 3.25) < 0.002, `LFO offset mismatch at fs=${fs}: ${measuredOffset}`);
      assert.ok(Math.abs(measuredDuty - 0.65) < 0.01, `LFO duty mismatch at fs=${fs}: ${measuredDuty}`);

      // Periodicity check: period 1 === period 2
      let maxPeriodDiff = 0;
      for (let i = 0; i < periodSamples; i++) {
        const d = Math.abs(lfo[i] - lfo[i + periodSamples]);
        if (d > maxPeriodDiff) maxPeriodDiff = d;
      }
      assert.ok(maxPeriodDiff < 1e-6, `LFO periodicity drift at fs=${fs}: ${maxPeriodDiff}`);
    }
  });

  it('measures nonlinear THD with frozen LFO: monotonic with amplitude, physical even+odd harmonics in paper_reference', () => {
    const fs = 96000;
    const f0 = 1000;

    const measureThd = (jfetModel: 'paper_reference' | 'smooth_musical', amp: number, lfoPhase: number) => {
      const wdf = new MXRPhase90WDF({
        profile: 'paper_reference',
        jfetModel,
        sampleRate: fs,
        lfoFrozen: true,
        lfoFrozenPhase: lfoPhase,
        analogWarmth: false,
      });
      const settleN = 8192;
      const evalN = 8192;
      for (let i = 0; i < settleN; i++) {
        wdf.processSample(amp * Math.sin((2 * Math.PI * f0 * i) / fs));
      }
      const buf = new Float64Array(evalN);
      for (let i = 0; i < evalN; i++) {
        buf[i] = wdf.processSample(amp * Math.sin((2 * Math.PI * f0 * (settleN + i)) / fs));
      }
      const h1 = hannCoherentHarmonicAmp(buf, f0, fs);
      const h2 = hannCoherentHarmonicAmp(buf, f0 * 2, fs);
      const h3 = hannCoherentHarmonicAmp(buf, f0 * 3, fs);
      const h4 = hannCoherentHarmonicAmp(buf, f0 * 4, fs);
      const h5 = hannCoherentHarmonicAmp(buf, f0 * 5, fs);
      const thdPct = (Math.sqrt(h2 * h2 + h3 * h3 + h4 * h4 + h5 * h5) / h1) * 100;
      return { h1, h2, h3, thdPct };
    };

    const lowAmp = measureThd('paper_reference', 0.05, 0.325);
    const midAmp = measureThd('paper_reference', 0.25, 0.325);
    const highAmp = measureThd('paper_reference', 1.0, 0.325);

    // Absolute harmonic energy grows strictly monotonically with drive amplitude,
    // and small-signal THD is strictly lower than large-signal THD.
    const harmRms = (m: { h2: number; h3: number }) => Math.hypot(m.h2, m.h3);
    assert.ok(
      harmRms(lowAmp) < harmRms(midAmp) && harmRms(midAmp) < harmRms(highAmp),
      `Harmonic voltage must increase with amplitude: ${harmRms(lowAmp)} < ${harmRms(midAmp)} < ${harmRms(highAmp)}`
    );
    assert.ok(
      lowAmp.thdPct < midAmp.thdPct && lowAmp.thdPct < highAmp.thdPct,
      `Small-signal THD (${lowAmp.thdPct.toFixed(3)}%) must be below large-signal THD (${midAmp.thdPct.toFixed(3)}%, ${highAmp.thdPct.toFixed(3)}%)`
    );

    // Physical JFET asymmetry produces strong even (H2) harmonic at 1.0 V
    const h2RatioPaperDb = 20 * Math.log10(highAmp.h2 / highAmp.h1);
    const smoothHigh = measureThd('smooth_musical', 1.0, 0.325);
    const h2RatioSmoothDb = 20 * Math.log10(Math.max(1e-12, smoothHigh.h2 / smoothHigh.h1));

    assert.ok(
      h2RatioPaperDb > -50 && h2RatioPaperDb > h2RatioSmoothDb + 30,
      `Expected strong physical H2 in paper_reference (${h2RatioPaperDb.toFixed(1)} dB) vs smooth_musical (${h2RatioSmoothDb.toFixed(1)} dB)`
    );

    // LFO operating point dependence: closer to pinch-off (phase 0.05 -> VLFO ~ 3.12V) distorts more than high conduction (phase 0.65 -> VLFO = 3.40V)
    const nearPinch = measureThd('paper_reference', 0.5, 0.05);
    const highCond = measureThd('paper_reference', 0.5, 0.65);
    assert.ok(
      nearPinch.thdPct > highCond.thdPct,
      `Expected higher THD near pinch-off (${nearPinch.thdPct.toFixed(2)}%) than peak conduction (${highCond.thdPct.toFixed(2)}%)`
    );
  });
});

describe('M1.5 / M1.8 / M1.9 Profiles, Benchmark Audit & GeaStack-Ready Core API', () => {
  it('separates paper_reference and vintage_musical profiles cleanly', () => {
    const ref = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 48000 });
    const mus = new MXRPhase90WDF({ profile: 'vintage_musical', sampleRate: 48000 });

    assert.equal(ref.jfetModel, 'paper_reference');
    assert.equal(ref.lfoShape, 'pure_triangle');
    assert.equal(ref.jfetMatchingSpread, 0.0);
    assert.equal(ref.analogWarmth, false);
    assert.equal(ref.feedbackEnabled, false);

    assert.equal(mus.jfetModel, 'smooth_musical');
    assert.equal(mus.lfoShape, 'curved_analog');
    assert.equal(mus.jfetMatchingSpread, 0.03);
    assert.equal(mus.analogWarmth, true);
  });

  it('produces bit-identical output whether diagnosticsEnabled is true or false and supports processBlock', () => {
    const a = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 48000, diagnosticsEnabled: true });
    const b = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 48000, diagnosticsEnabled: false });

    const inp = new Float64Array(1024);
    for (let i = 0; i < inp.length; i++) inp[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48000);

    const outA = new Float64Array(1024);
    const outB = new Float64Array(1024);
    a.processBlock(inp, outA);
    b.processBlock(inp, outB);

    for (let i = 0; i < inp.length; i++) {
      assert.equal(outA[i], outB[i], `Sample ${i} differed when diagnostics were disabled`);
    }
  });

  it('runs M1.8 benchmark with separated paper/local/external metrics and exact Hann coherent gain', () => {
    const res = runPaperBenchmark();
    assert.equal(res.sampleRate, 96000);
    assert.equal(res.totalSamples, 96000);
    assert.equal(res.localComputedMetrics.nonFiniteCount, 0);
    assert.equal(res.externalReferenceComparison.status, 'pending');
    assert.equal(res.externalReferenceComparison.mse, null);
    assert.equal(res.paperReportedMetrics.mseVsLtspice, 4.1e-4);
    assert.equal(res.paperReportedMetrics.maeDbVsLtspice, 1.62);
    assert.ok(Math.abs(res.localComputedMetrics.v1MeanAbsoluteVolts - 5.1) < 1e-3);
    // Under a strong 1.0 V sine, asymmetric JFET conduction causes a small physical DC rectification shift (~+73 mV) on V2,
    // which Stage 3 C3 blocks natively so Vout DC remains near 0 V.
    assert.ok(
      res.localComputedMetrics.v2MeanAbsoluteVolts > 5.05 && res.localComputedMetrics.v2MeanAbsoluteVolts < 5.25,
      `Expected V2 mean near 5.1 V (+ small JFET rectification), got ${res.localComputedMetrics.v2MeanAbsoluteVolts}`
    );
    assert.ok(Math.abs(res.localComputedMetrics.dcOffsetWindowVolts) < 1e-2);

    // Verify ExternalReferenceVector import computes MSE = 0 against a matching reference
    const syntheticRef = new Float64Array(4800);
    const p90 = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 96000 });
    for (let k = 0; k < 96000; k++) {
      const y = p90.processSample(Math.sin((2 * Math.PI * 1000 * k) / 96000));
      if (k >= 91200) syntheticRef[k - 91200] = y;
    }
    const resWithRef = runPaperBenchmark({
      externalRef: {
        sourceLabel: 'self-consistency-check',
        sampleRate: 96000,
        timeWindowStart: 0.95,
        timeWindowEnd: 1.0,
        voutSamples: syntheticRef,
        magDbSpectrum: res.magDbArray,
      },
    });
    assert.equal(resWithRef.externalReferenceComparison.status, 'computed');
    assert.equal(resWithRef.externalReferenceComparison.mse, 0);
    assert.equal(resWithRef.externalReferenceComparison.maeDb, 0);
  });
});
