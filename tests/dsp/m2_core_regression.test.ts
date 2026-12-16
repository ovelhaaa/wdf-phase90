import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MXRPhase90WDF,
  DEFAULT_2N5952_PARAMS,
  computeJfetConductancePaperReference,
  computeJfetConductanceSmoothMusical,
  evaluateJfetPaperReference,
  evaluateJfetSmoothMusical,
} from '../../src/dsp/wdfPhase90.ts';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('M2.1.1 Scalar JFET conductance functions are bit-identical to diagnostic evaluators across all 5 regions', () => {
  const { Vp, IS0, lambda } = DEFAULT_2N5952_PARAMS;
  let checked = 0;

  for (let i = 0; i <= 100; i++) {
    const vgs = -2.5 + (i / 100) * 2.4; // -2.5 V to -0.1 V (cutoff through strong inversion)
    for (let j = 0; j <= 100; j++) {
      const vds = -2.0 + (j / 100) * 4.0; // -2.0 V to +2.0 V (reverse sat, reverse triode, fwd triode, fwd sat)
      const gPaperScalar = computeJfetConductancePaperReference(vgs, vds, Vp, IS0, lambda);
      const gPaperObj = evaluateJfetPaperReference(vgs, vds, Vp, IS0, lambda).conductance;
      assert.equal(
        gPaperScalar,
        gPaperObj,
        `paper_reference conductance mismatch at vgs=${vgs}, vds=${vds}`,
      );

      const gSmoothScalar = computeJfetConductanceSmoothMusical(vgs, vds, Vp, IS0, lambda);
      const gSmoothObj = evaluateJfetSmoothMusical(vgs, vds, Vp, IS0, lambda).conductance;
      assert.equal(
        gSmoothScalar,
        gSmoothObj,
        `smooth_musical conductance mismatch at vgs=${vgs}, vds=${vds}`,
      );
      checked++;
    }
  }
  assert.equal(checked, 10201);
});

test('M2.1.4 Canonical profile divergence detection (paper_reference -> paper_reference_modified -> restored)', () => {
  const wdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 48000 });
  const initialStatus = wdf.getProfileStatus();
  assert.equal(initialStatus.baseProfile, 'paper_reference');
  assert.equal(initialStatus.effectiveProfile, 'paper_reference');
  assert.equal(initialStatus.isCanonicalPaperReference, true);
  assert.deepEqual(initialStatus.divergentParameters, []);

  // Mutating matching spread breaks canonical paper_reference
  wdf.setJfetMatchingSpread(0.05);
  const spreadStatus = wdf.getProfileStatus();
  assert.equal(spreadStatus.effectiveProfile, 'paper_reference_modified');
  assert.equal(spreadStatus.isCanonicalPaperReference, false);
  assert.ok(
    spreadStatus.divergentParameters.some((d) => d.startsWith('jfetMatchingSpread')),
    `Expected jfetMatchingSpread in ${JSON.stringify(spreadStatus.divergentParameters)}`,
  );

  // Mutating JFET model adds another divergence marker
  wdf.setJfetModel('smooth_musical');
  const bothStatus = wdf.getProfileStatus();
  assert.ok(bothStatus.divergentParameters.some((d) => d.startsWith('jfetModel')));
  assert.ok(bothStatus.divergentParameters.some((d) => d.startsWith('jfetMatchingSpread')));

  // Configuration snapshot reflects exact modified state
  const snap = wdf.getConfigurationSnapshot();
  assert.equal(snap.effectiveProfile, 'paper_reference_modified');
  assert.equal(snap.jfetMatchingSpread, 0.05);
  assert.equal(snap.jfetModel, 'smooth_musical');

  // Restoring profile returns strictly to canonical paper_reference
  wdf.setProfile('paper_reference');
  const restored = wdf.getProfileStatus();
  assert.equal(restored.effectiveProfile, 'paper_reference');
  assert.equal(restored.isCanonicalPaperReference, true);
  assert.deepEqual(restored.divergentParameters, []);

  // Switching to vintage_musical reports vintage_musical
  wdf.setProfile('vintage_musical');
  assert.equal(wdf.getProfileStatus().effectiveProfile, 'vintage_musical');
});

test('M2.13/M2.14 Diagnostics ON vs OFF bit-identity and sample-by-sample vs processBlockF64/F32 equivalence', () => {
  const N = 4096;
  const rng = mulberry32(0x12345678);
  const input64 = new Float64Array(N);
  const input32 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = 0.45 * Math.sin((2 * Math.PI * 330 * i) / 48000) + 0.15 * (rng() * 2 - 1);
    input64[i] = s;
    input32[i] = s;
  }

  for (const profile of ['paper_reference', 'vintage_musical'] as const) {
    const wdfDiagOn = new MXRPhase90WDF({ profile, sampleRate: 48000 });
    wdfDiagOn.setDiagnosticsEnabled(true);
    const outSampleOn = new Float64Array(N);
    for (let i = 0; i < N; i++) outSampleOn[i] = wdfDiagOn.processSample(input64[i]);

    const wdfDiagOff = new MXRPhase90WDF({ profile, sampleRate: 48000 });
    wdfDiagOff.setDiagnosticsEnabled(false);
    const outBlockF64 = new Float64Array(N);
    wdfDiagOff.processBlockF64(input64, outBlockF64);

    // Exact IEEE-754 bit identity between diagON sample-by-sample and diagOFF block processing
    for (let i = 0; i < N; i++) {
      assert.equal(
        outBlockF64[i],
        outSampleOn[i],
        `[${profile}] bit mismatch at sample ${i}`,
      );
    }

    // Float32 block wrapper matches Float64 within single-precision quantization tolerance
    const wdfF32 = new MXRPhase90WDF({ profile, sampleRate: 48000 });
    wdfF32.setDiagnosticsEnabled(false);
    const outBlockF32 = new Float32Array(N);
    wdfF32.processBlockF32(input32, outBlockF32);

    let maxDiffF32 = 0;
    for (let i = 0; i < N; i++) {
      maxDiffF32 = Math.max(maxDiffF32, Math.abs(outBlockF32[i] - outBlockF64[i]));
    }
    assert.ok(
      maxDiffF32 < 1e-5,
      `[${profile}] Float32 block max diff ${maxDiffF32} exceeds 1e-5`,
    );
  }
});

test('M2.14 Block-size invariance (1, 17, 64, 128, 256, 512, 1024) and state continuity across chunks', () => {
  const N = 2048;
  const input = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    input[i] = 0.6 * Math.sin((2 * Math.PI * 440 * i) / 48000) * Math.exp(-i / 3000);
  }

  const refWdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 48000 });
  refWdf.setDiagnosticsEnabled(false);
  const refOut = new Float64Array(N);
  refWdf.processBlockF64(input, refOut);

  for (const blockSize of [1, 17, 64, 128, 256, 512, 1024]) {
    const chunkWdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 48000 });
    chunkWdf.setDiagnosticsEnabled(false);
    const chunkOut = new Float64Array(N);

    for (let offset = 0; offset < N; offset += blockSize) {
      const len = Math.min(blockSize, N - offset);
      const inSlice = input.subarray(offset, offset + len);
      const outSlice = chunkOut.subarray(offset, offset + len);
      chunkWdf.processBlockF64(inSlice, outSlice);
    }

    for (let i = 0; i < N; i++) {
      assert.equal(
        chunkOut[i],
        refOut[i],
        `Block-size invariance broken for blockSize=${blockSize} at sample ${i}`,
      );
    }
  }
});

test('M2.14 Deterministic repeatability, clean reset(), and sample-rate re-preparation', () => {
  const N = 1024;
  const input = new Float64Array(N);
  for (let i = 0; i < N; i++) input[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 48000);

  const wdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 48000 });
  const run1 = new Float64Array(N);
  wdf.processBlockF64(input, run1);

  // Dirty internal state with sample-rate switches and loud impulse
  wdf.prepare(96000);
  for (let i = 0; i < 200; i++) wdf.processSample(i === 0 ? 4.0 : -0.5);
  wdf.prepare(44100);
  for (let i = 0; i < 200; i++) wdf.processSample(0.25);

  // Restore 48000 Hz and reset
  wdf.prepare(48000);
  wdf.reset(true);
  const run2 = new Float64Array(N);
  wdf.processBlockF64(input, run2);

  for (let i = 0; i < N; i++) {
    assert.equal(run2[i], run1[i], `Post-reset repeatability mismatch at sample ${i}`);
  }
});

test('M2.14 Long-duration run (5 s @ 48 kHz = 240k samples) and extreme inputs remain finite & stable', () => {
  const fs = 48000;
  const N = fs * 5;
  const wdf = new MXRPhase90WDF({
    profile: 'paper_reference',
    sampleRate: fs,
    speedHz: 7.5,
    feedbackEnabled: true,
  });
  wdf.setDiagnosticsEnabled(false);

  let maxAbs = 0;
  for (let i = 0; i < N; i++) {
    let x = 0;
    if (i < fs) x = 4.5 * Math.sin((2 * Math.PI * 110 * i) / fs);
    else if (i < 2 * fs) x = i % 97 === 0 ? 5.0 : i % 97 === 1 ? -5.0 : 0.0;
    else if (i < 3 * fs) x = 0.0;
    else x = 1.5 * Math.sin((2 * Math.PI * 1000 * i) / fs);

    const y = wdf.processSample(x);
    assert.ok(Number.isFinite(y), `Non-finite sample detected at index ${i}: ${y}`);
    const a = Math.abs(y);
    if (a > maxAbs) maxAbs = a;
  }
  assert.ok(maxAbs > 0.1 && maxAbs < 1e4, `Unexpected peak amplitude ${maxAbs}`);
});

test('M2.14 Explicit invalid-parameter rejection policy throws RangeError', () => {
  // Invalid sample rates
  assert.throws(() => new MXRPhase90WDF({ sampleRate: 0 }), RangeError);
  assert.throws(() => new MXRPhase90WDF({ sampleRate: -48000 }), RangeError);
  assert.throws(() => new MXRPhase90WDF({ sampleRate: Number.NaN }), RangeError);
  assert.throws(() => new MXRPhase90WDF({ sampleRate: Number.POSITIVE_INFINITY }), RangeError);

  const wdf = new MXRPhase90WDF({ sampleRate: 48000 });
  assert.throws(() => wdf.prepare(0), RangeError);
  assert.throws(() => wdf.prepare(-1000), RangeError);

  // Invalid stage counts
  assert.throws(() => wdf.setActiveStages(0), RangeError);
  assert.throws(() => wdf.setActiveStages(5), RangeError);
  assert.throws(() => wdf.setActiveStages(2.5), RangeError);
  assert.throws(() => wdf.setActiveStages(Number.NaN), RangeError);

  // Invalid LFO & bias parameters
  assert.throws(() => wdf.setSpeed(-1), RangeError);
  assert.throws(() => wdf.setSpeed(Number.NaN), RangeError);
  assert.throws(() => wdf.setLfoParams(3.25, -0.1, 0.65), RangeError);
  assert.throws(() => wdf.setLfoParams(3.25, 0.15, 0), RangeError);
  assert.throws(() => wdf.setLfoParams(3.25, 0.15, 1), RangeError);
  assert.throws(() => wdf.setLfoPhase(Number.NaN), RangeError);
  assert.throws(() => wdf.setBiasVoltage(1.0), RangeError);
  assert.throws(() => wdf.setBiasVoltage(6.0), RangeError);

  // Invalid JFET physical parameters
  assert.throws(() => wdf.setJFETParams({ Vp: 0 }), RangeError);
  assert.throws(() => wdf.setJFETParams({ Vp: 1.5 }), RangeError);
  assert.throws(() => wdf.setJFETParams({ IS0: 0 }), RangeError);
  assert.throws(() => wdf.setJFETParams({ IS0: -1e-4 }), RangeError);
  assert.throws(() => wdf.setJFETParams({ lambda: -0.01 }), RangeError);

  // Invalid matching spread
  assert.throws(() => wdf.setJfetMatchingSpread(-0.01), RangeError);
  assert.throws(() => wdf.setJfetMatchingSpread(0.9), RangeError);

  // Mismatched block lengths
  assert.throws(
    () => wdf.processBlockF64(new Float64Array(64), new Float64Array(32)),
    RangeError,
  );
  assert.throws(
    () => wdf.processBlockF32(new Float32Array(64), new Float32Array(32)),
    RangeError,
  );
});
