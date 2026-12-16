/**
 * M3.11 Real-Time Adapter & AudioWorklet Architecture Regression Suite
 *
 * Verifies:
 *   1. Numerical equivalence between offline MXRPhase90WDF and settled RealtimePhase90Adapter
 *      across all 3 modeling configurations, diagnostics ON/OFF, variable quantum sizes, and Float32 path.
 *   2. Sample-rate-independent smoothing convergence & LFO phase continuity under speed sweeps.
 *   3. Atomic preset application (rejects invalid presets with ZERO partial state mutation).
 *   4. Stateful vs CPU-saving bypass under rapid toggling and high feedback.
 *   5. Channel policy (mono/stereo downmix/disconnected silence), input calibration,
 *      NaN/Infinity input sanitization, sample-rate switching, and bounded telemetry.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { MXRPhase90WDF, WDFPhase90Config } from '../../src/dsp/wdfPhase90';
import { RealtimePhase90Adapter } from '../../src/audio/realtimePhase90Adapter';
import { Phase90ParamId } from '../../src/audio/parameterContract';

function generateTestSignal(length: number, fs: number): Float64Array {
  const sig = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    sig[i] =
      0.5 * Math.sin((2 * Math.PI * 440 * i) / fs) +
      0.25 * Math.sin((2 * Math.PI * 1320 * i) / fs);
  }
  return sig;
}

test('M3.11 Numerical equivalence: settled RealtimePhase90Adapter matches offline MXRPhase90WDF bit-for-bit across profiles', () => {
  const configs: Array<{ label: string; cfg: WDFPhase90Config }> = [
    { label: 'paper_reference', cfg: { profile: 'paper_reference', jfetModel: 'paper_reference', sampleRate: 48000 } },
    { label: 'smooth_musical', cfg: { profile: 'paper_reference', jfetModel: 'smooth_musical', sampleRate: 48000 } },
    { label: 'vintage_musical', cfg: { profile: 'vintage_musical', sampleRate: 48000 } },
  ];

  const input = generateTestSignal(4096, 48000);

  for (const { label, cfg } of configs) {
    const offline = new MXRPhase90WDF(cfg);
    const adapter = new RealtimePhase90Adapter({
      sampleRate: 48000,
      initialConfig: cfg,
      inputGain: 1.0,
      outputGain: 1.0,
      inputCalibration: 'unity_1v_fs',
      diagnosticsEnabled: true,
      scopeEnabled: true,
    });

    const outOffline = new Float64Array(input.length);
    const outAdapter = new Float64Array(input.length);

    offline.processBlockF64(input, outOffline);
    adapter.processBlockF64(input, outAdapter);

    let maxDiff = 0;
    for (let i = 0; i < input.length; i++) {
      const d = Math.abs(outOffline[i] - outAdapter[i]);
      if (d > maxDiff) maxDiff = d;
    }
    assert.equal(maxDiff, 0, `${label}: settled adapter must match offline WDF bit-for-bit`);
  }
});

test('M3.11 Numerical equivalence: diagnostics ON vs OFF and variable render quantum sizes (32..512)', () => {
  const fs = 48000;
  const totalLen = 2048;
  const input = generateTestSignal(totalLen, fs);

  const refAdapter = new RealtimePhase90Adapter({
    sampleRate: fs,
    initialConfig: { profile: 'paper_reference', sampleRate: fs },
    diagnosticsEnabled: false,
    scopeEnabled: false,
  });
  const refOut = new Float64Array(totalLen);
  refAdapter.processBlockF64(input, refOut);

  // Variable quantum sequence totaling 2048 samples: 32 + 64 + 128 + 192 + 256 + 512 + 384 + 480 = 2048
  const quanta = [32, 64, 128, 192, 256, 512, 384, 480];
  const varAdapter = new RealtimePhase90Adapter({
    sampleRate: fs,
    initialConfig: { profile: 'paper_reference', sampleRate: fs },
    diagnosticsEnabled: true,
    scopeEnabled: true,
  });
  const varOut = new Float64Array(totalLen);

  let offset = 0;
  for (const q of quanta) {
    const inChunk = input.subarray(offset, offset + q);
    const outChunk = varOut.subarray(offset, offset + q);
    varAdapter.processBlockF64(inChunk, outChunk);
    offset += q;
  }

  let maxDiff = 0;
  for (let i = 0; i < totalLen; i++) {
    const d = Math.abs(refOut[i] - varOut[i]);
    if (d > maxDiff) maxDiff = d;
  }
  assert.equal(maxDiff, 0, 'Variable quantum sizes and diagnostics ON/OFF must produce identical output');
});

test('M3.11 Numerical equivalence: Float32 AudioWorklet channel path matches offline core within F32 precision', () => {
  const fs = 48000;
  const len = 1024;
  const inputF64 = generateTestSignal(len, fs);
  const inputF32 = new Float32Array(len);
  for (let i = 0; i < len; i++) inputF32[i] = inputF64[i];

  const offline = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: fs });
  const outOfflineF32 = new Float32Array(len);
  offline.processBlockF32(inputF32, outOfflineF32);

  const adapter = new RealtimePhase90Adapter({
    sampleRate: fs,
    initialConfig: { profile: 'paper_reference', sampleRate: fs },
    channelPolicy: 'mono_reference',
    inputCalibration: 'unity_1v_fs',
  });
  const outL = new Float32Array(128);
  const outR = new Float32Array(128);
  const collected = new Float32Array(len);

  for (let off = 0; off < len; off += 128) {
    adapter.processAudioChannels([inputF32.subarray(off, off + 128)], [outL, outR]);
    collected.set(outL, off);
    // Authentic mono output duplicated identically to R channel
    for (let i = 0; i < 128; i++) {
      assert.equal(outL[i], outR[i]);
    }
  }

  let maxDiff = 0;
  for (let i = 0; i < len; i++) {
    const d = Math.abs(collected[i] - outOfflineF32[i]);
    if (d > maxDiff) maxDiff = d;
  }
  assert.ok(maxDiff < 1e-6, `Float32 channel path drift too large: ${maxDiff}`);
});

test('M3.3 Real-time behavior: sample-rate-independent smoothing convergence & LFO phase continuity', () => {
  const sampleRates = [44100, 48000, 96000];
  const progressAt30ms: number[] = [];

  for (const fs of sampleRates) {
    const adapter = new RealtimePhase90Adapter({
      sampleRate: fs,
      initialConfig: { profile: 'paper_reference', speedHz: 1.0, sampleRate: fs },
    });

    // Advance phase first to verify continuity (not stuck at 0)
    const warmup = new Float64Array(Math.round(fs * 0.1));
    const warmupOut = new Float64Array(warmup.length);
    adapter.processBlockF64(warmup, warmupOut);
    const phaseBeforeSweep = adapter.wdf.getLfoPhase();

    // Target step: 1.0 Hz -> 9.0 Hz (tau = 30 ms => at 1 tau, progress should be 1 - e^-1 ≈ 0.6321)
    adapter.setParameter(Phase90ParamId.LFO_RATE_HZ, 9.0);
    const samples30ms = Math.round(fs * 0.03);
    const buf = new Float64Array(samples30ms);
    const out = new Float64Array(samples30ms);
    adapter.processBlockF64(buf, out);

    const progress = (adapter.wdf.speedHz - 1.0) / (9.0 - 1.0);
    progressAt30ms.push(progress);

    // Phase must advance monotonically (modulo 1) without jumping back to 0
    const phaseAfter30ms = adapter.wdf.getLfoPhase();
    const deltaPhase = (phaseAfter30ms - phaseBeforeSweep + 1.0) % 1.0;
    assert.ok(deltaPhase > 0.03 && deltaPhase < 0.35, `Unexpected LFO phase jump: ${deltaPhase}`);

    // After 1.0 s total, smoother must converge to exact target 9.0 Hz
    const settle = new Float64Array(fs);
    const settleOut = new Float64Array(fs);
    adapter.processBlockF64(settle, settleOut);
    assert.equal(adapter.wdf.speedHz, 9.0);
  }

  // All 3 sample rates must achieve virtually identical ~63.2% progress at 30 ms
  for (const p of progressAt30ms) {
    assert.ok(Math.abs(p - (1 - Math.exp(-1))) < 0.015, `Smoothing progress ${p} not sample-rate independent`);
  }
});

test('M3.4 Atomic preset application: invalid preset mutates ZERO state; valid preset preserves LFO phase', () => {
  const fs = 48000;
  const adapter = new RealtimePhase90Adapter({
    sampleRate: fs,
    initialConfig: { profile: 'paper_reference', speedHz: 2.0, activeStages: 4, sampleRate: fs },
  });

  // Advance LFO to ~0.4 cycle
  const n = Math.round(fs * 0.2);
  adapter.processBlockF64(new Float64Array(n), new Float64Array(n));
  const phaseBefore = adapter.wdf.getLfoPhase();

  // Attempt invalid atomic preset (valid speedHz=5.0 paired with invalid activeStages=7)
  assert.throws(
    () =>
      adapter.applyPresetAtomic({
        speedHz: 5.0,
        activeStages: 7,
        feedbackEnabled: true,
      }),
    RangeError
  );

  // Confirm ZERO partial state mutation occurred!
  assert.equal(adapter.wdf.speedHz, 2.0);
  assert.equal(adapter.wdf.activeStages, 4);
  assert.equal(adapter.wdf.feedbackEnabled, false);
  assert.equal(adapter.getParameter(Phase90ParamId.LFO_RATE_HZ), 2.0);

  // Now apply valid atomic preset (de-clicked across ~12 ms total)
  adapter.applyPresetAtomic({
    profile: 'vintage_musical',
    jfetModel: 'smooth_musical',
    speedHz: 4.0,
    feedbackEnabled: true,
    feedbackAmount: 0.45,
    activeStages: 4,
  });

  // Process 30 ms to complete fade-out -> atomic commit -> fade-in
  const trans = generateTestSignal(Math.round(fs * 0.03), fs);
  const transOut = new Float64Array(trans.length);
  adapter.processBlockF64(trans, transOut);

  assert.equal(adapter.wdf.profile, 'vintage_musical');
  assert.equal(adapter.wdf.jfetModel, 'smooth_musical');
  assert.equal(adapter.wdf.feedbackEnabled, true);
  assert.equal(adapter.wdf.speedHz, 4.0);
  // LFO phase continued rather than resetting to 0
  const phaseAfter = adapter.wdf.getLfoPhase();
  assert.ok(phaseAfter > phaseBefore, `Expected LFO phase continuity (${phaseBefore} -> ${phaseAfter})`);
  for (let i = 0; i < transOut.length; i++) {
    assert.ok(Number.isFinite(transOut[i]), 'Non-finite output during atomic preset transition');
  }
});

test('M3.4 Bypass modes: stateful preserves LFO continuity; cpu_saving suspends WDF; rapid toggling under high feedback stays stable', () => {
  const fs = 48000;
  const tone = generateTestSignal(4800, fs); // 100 ms

  // 1) Stateful bypass keeps LFO advancing during bypass
  const stateful = new RealtimePhase90Adapter({
    sampleRate: fs,
    initialConfig: { profile: 'paper_reference', speedHz: 2.0, feedbackEnabled: true, feedbackAmount: 0.75, sampleRate: fs },
    bypassMode: 'stateful',
  });
  stateful.setBypass(true, 'stateful');
  const outS = new Float64Array(tone.length);
  stateful.processBlockF64(tone, outS);
  const phaseAfterStatefulBypass = stateful.wdf.getLfoPhase();
  assert.ok(phaseAfterStatefulBypass > 0.15, 'Stateful bypass must keep LFO advancing');
  // After crossfade settles (~10 ms = 480 samples), output equals dry input exactly
  for (let i = 1000; i < tone.length; i++) {
    assert.equal(outS[i], tone[i], 'Settled bypass must pass dry signal cleanly');
  }

  // 2) CPU-saving bypass suspends WDF/LFO once fully bypassed
  const cpuSave = new RealtimePhase90Adapter({
    sampleRate: fs,
    initialConfig: { profile: 'paper_reference', speedHz: 2.0, sampleRate: fs },
    bypassMode: 'cpu_saving',
    bypassEnabled: true,
  });
  const phaseInitial = cpuSave.wdf.getLfoPhase();
  const outC = new Float64Array(tone.length);
  cpuSave.processBlockF64(tone, outC);
  assert.equal(cpuSave.wdf.getLfoPhase(), phaseInitial, 'CPU-saving bypass must suspend WDF stepping when fully bypassed');

  // 3) Rapid repeated toggling under high feedback (0.75) stays finite & bounded
  const rapid = new RealtimePhase90Adapter({
    sampleRate: fs,
    initialConfig: { profile: 'paper_reference', speedHz: 4.0, feedbackEnabled: true, feedbackAmount: 0.75, sampleRate: fs },
    bypassMode: 'stateful',
  });
  const blockIn = new Float32Array(128);
  const blockOut = new Float32Array(128);
  for (let b = 0; b < 80; b++) {
    if (b % 3 === 0) rapid.setBypass(b % 6 === 0);
    for (let i = 0; i < 128; i++) {
      blockIn[i] = 0.6 * Math.sin((2 * Math.PI * 500 * (b * 128 + i)) / fs);
    }
    rapid.processAudioChannels([blockIn], [blockOut]);
    for (let i = 0; i < 128; i++) {
      assert.ok(Number.isFinite(blockOut[i]) && Math.abs(blockOut[i]) < 15.0);
    }
  }
});

test('M3.5 / M3.11 Channel policy, calibration, disconnected silence, NaN/Inf sanitization, and sample-rate switching', () => {
  const fs = 48000;
  const adapter = new RealtimePhase90Adapter({
    sampleRate: fs,
    initialConfig: { profile: 'paper_reference', sampleRate: fs },
    channelPolicy: 'stereo_downmix_avg',
    inputCalibration: 'guitar_pickup_minus12db',
    telemetryRateHz: 20,
  });

  // Stereo downmix (L = +0.4, R = -0.4 => average = 0.0!)
  const inL = new Float32Array(128).fill(0.4);
  const inR = new Float32Array(128).fill(-0.4);
  const outL = new Float32Array(128);
  const outR = new Float32Array(128);
  adapter.processAudioChannels([inL, inR], [outL, outR]);
  let maxAbs = 0;
  for (let i = 0; i < 128; i++) maxAbs = Math.max(maxAbs, Math.abs(outL[i]));
  assert.ok(maxAbs < 1e-6, `Anti-phase stereo average must cancel to ~0, got ${maxAbs}`);

  // Disconnected input (null / empty) must produce clean finite output
  adapter.processAudioChannels(null, [outL, outR]);
  for (let i = 0; i < 128; i++) assert.ok(Number.isFinite(outL[i]));

  // NaN / Infinity sanitization must never poison WDF state
  const badIn = new Float32Array(128);
  badIn[10] = Number.NaN;
  badIn[20] = Number.POSITIVE_INFINITY;
  badIn[30] = Number.NEGATIVE_INFINITY;
  adapter.processAudioChannels([badIn], [outL, outR]);
  for (let i = 0; i < 128; i++) assert.ok(Number.isFinite(outL[i]));

  const snap = adapter.buildTelemetrySnapshot();
  assert.equal(snap.nonFiniteInputCount, 3);
  assert.equal(snap.nonFiniteOutputCount, 0);
  assert.ok(Math.abs(snap.inputCalibrationGain - Math.pow(10, -12 / 20)) < 1e-6);

  // Sample-rate switch 48 kHz -> 96 kHz -> 44.1 kHz
  adapter.prepare(96000);
  assert.equal(adapter.getSampleRate(), 96000);
  assert.equal(adapter.wdf.fs, 96000);
  adapter.processAudioChannels([new Float32Array(128)], [outL]);
  for (let i = 0; i < 128; i++) assert.ok(Number.isFinite(outL[i]));

  adapter.prepare(44100);
  assert.equal(adapter.getSampleRate(), 44100);
  assert.equal(adapter.wdf.fs, 44100);
});
