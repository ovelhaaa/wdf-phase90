import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  decodeWavBuffer,
  encodeWavFloat32,
  encodeWavPcm16,
} from '../../src/validation/wavCodec.ts';
import {
  computeSignalStats,
  computeWaveformMetrics,
} from '../../src/validation/waveformMetrics.ts';
import {
  compareSpectra,
  computeHannSpectrum,
} from '../../src/validation/spectralMetrics.ts';
import {
  resampleSignal,
  runProgressiveAlignment,
} from '../../src/validation/signalAlignment.ts';
import {
  ReferenceManifest,
  validateManifestSchema,
} from '../../src/validation/referenceDataset.ts';
import {
  analyzeModulationCycle,
} from '../../src/validation/modulationMetrics.ts';
import {
  EVALUATION_SIGNALS,
  M2_MUSICAL_PRESETS,
  generateEvaluationSignal,
} from '../../src/dsp/musicalPresets.ts';
import { MXRPhase90WDF } from '../../src/dsp/wdfPhase90.ts';

test('M2.2 WAV codec round-trip for PCM16 and IEEE Float32', () => {
  const fsHz = 44100;
  const N = 2048;
  const src = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    src[i] = 0.75 * Math.sin((2 * Math.PI * 440 * i) / fsHz);
  }

  // Float32 round-trip
  const f32Bytes = encodeWavFloat32(src, fsHz);
  const f32Decoded = decodeWavBuffer(f32Bytes);
  assert.equal(f32Decoded.sampleRate, fsHz);
  assert.equal(f32Decoded.numChannels, 1);
  assert.equal(f32Decoded.frameCount, N);
  assert.equal(f32Decoded.audioFormat, 3);
  const f32Err = computeWaveformMetrics(f32Decoded.mono, src);
  assert.ok(f32Err.maxAbsError < 1e-6, `Float32 WAV maxAbsError=${f32Err.maxAbsError}`);

  // PCM16 round-trip
  const pcmBytes = encodeWavPcm16(src, fsHz);
  const pcmDecoded = decodeWavBuffer(pcmBytes);
  assert.equal(pcmDecoded.sampleRate, fsHz);
  assert.equal(pcmDecoded.audioFormat, 1);
  assert.equal(pcmDecoded.bitsPerSample, 16);
  const pcmErr = computeWaveformMetrics(pcmDecoded.mono, src);
  assert.ok(pcmErr.maxAbsError < 1e-4, `PCM16 WAV maxAbsError=${pcmErr.maxAbsError}`);
  assert.ok(pcmErr.snrDb > 85, `PCM16 WAV SNR=${pcmErr.snrDb} dB`);
});

test('M2.4 Waveform & spectral metrics mathematical identities', () => {
  const fsHz = 48000;
  const N = 4096;
  const freq = (85 * fsHz) / N; // Exact FFT bin 85 (~996.09375 Hz)
  const ref = new Float64Array(N);
  const inverted = new Float64Array(N);
  const scaled = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const v = 0.8 * Math.sin((2 * Math.PI * freq * i) / fsHz);
    ref[i] = v;
    inverted[i] = -v;
    scaled[i] = 0.5 * v;
  }

  // Identical signals -> zero error, r = 1
  const same = computeWaveformMetrics(ref, ref);
  assert.equal(same.mse, 0);
  assert.equal(same.rmse, 0);
  assert.equal(same.mae, 0);
  assert.equal(same.maxAbsError, 0);
  assert.ok(Math.abs(same.pearsonCorrelation - 1.0) < 1e-12);

  // Inverted signal -> r = -1, NRMSE = 200%
  const inv = computeWaveformMetrics(inverted, ref);
  assert.ok(Math.abs(inv.pearsonCorrelation + 1.0) < 1e-12);
  assert.ok(Math.abs(inv.nrmsePercent - 200.0) < 1e-9);

  // Half-amplitude signal -> NRMSE = 50%, SNR = +6.0206 dB
  const half = computeWaveformMetrics(scaled, ref);
  assert.ok(Math.abs(half.nrmsePercent - 50.0) < 1e-9);
  assert.ok(Math.abs(half.snrDb - 6.0205999) < 1e-4);

  // Hann coherent-gain spectrum peak amplitude for 0.8 V sine = 20*log10(0.8) = -1.9382 dBV
  const spec = computeHannSpectrum(ref, fsHz);
  assert.ok(
    Math.abs(spec.magDb[85] - 20 * Math.log10(0.8)) < 0.05,
    `Coherent Hann bin 85 = ${spec.magDb[85]} dBV`,
  );

  // Spectral comparison of identical signals -> 0 dB MAE
  const specCmp = compareSpectra(spec, spec, 20, 20000);
  assert.equal(specCmp.spectralMaeDb, 0);
  assert.equal(specCmp.activeSpectralMaeDb, 0);
  assert.equal(specCmp.complexSpectralNrmse, 0);
});

test('M2.4 Progressive non-warping alignment recovers exact lag, polarity, and scalar gain', () => {
  const fsHz = 48000;
  const N = 8192;
  const trueLag = 17; // candidate delayed by +17 samples relative to reference
  const trueScale = -0.4; // candidate is -0.4 * ref => gain scalar to match ref is 2.5 with polarity -1

  const ref = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / fsHz;
    const f = 120 + 2800 * (t / (N / fsHz));
    ref[i] = 0.5 * Math.sin(2 * Math.PI * f * t) * Math.sin((Math.PI * i) / N);
  }

  const candidate = new Float64Array(N);
  for (let i = trueLag; i < N; i++) {
    candidate[i] = trueScale * ref[i - trueLag];
  }

  const alignment = runProgressiveAlignment(candidate, ref, {
    sampleRate: fsHz,
    maxLagSamples: 64,
    fMinHz: 100,
    fMaxHz: 6000,
  });

  assert.equal(alignment.status, 'aligned');
  assert.equal(alignment.estimatedLagSamples, trueLag);
  assert.equal(alignment.estimatedPolarity, -1);
  assert.ok(
    Math.abs(alignment.estimatedGainScalar - 2.5) < 1e-3,
    `Expected gain 2.5, got ${alignment.estimatedGainScalar}`,
  );
  const stage4 = alignment.stages.find((s) => s.stage === 'delay_polarity_gain');
  assert.ok(stage4);
  assert.ok(
    stage4.waveform.snrDb > 100,
    `Expected >100 dB SNR after exact alignment, got ${stage4.waveform.snrDb}`,
  );
});

test('M2.4 Progressive alignment Stage 5 recovers exact LFO starting phase on WDF signal', () => {
  const fsHz = 44100;
  const N = 16384;
  const dry = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / fsHz;
    dry[i] = 0.25 * Math.sin(2 * Math.PI * 440 * t) + 0.15 * Math.sin(2 * Math.PI * 1100 * t);
  }

  const truePhase = 0.37;
  const renderWithPhase = (phase: number): Float64Array => {
    const wdf = new MXRPhase90WDF({
      profile: 'paper_reference',
      sampleRate: fsHz,
      speedHz: 2.0,
      outputGainMode: 'authors_mkup12',
    });
    wdf.setDiagnosticsEnabled(false);
    wdf.setLfoPhase(phase);
    const out = new Float64Array(N);
    wdf.processBlockF64(dry, out);
    return out;
  };

  const reference = renderWithPhase(truePhase);
  const unalignedCandidate = renderWithPhase(0.0);

  const alignment = runProgressiveAlignment(unalignedCandidate, reference, {
    sampleRate: fsHz,
    maxLagSamples: 16,
    renderWithLfoPhase: renderWithPhase,
    lfoPhaseGridSteps: 36,
  });

  const stage5 = alignment.stages.find((s) => s.stage === 'delay_polarity_gain_lfo_phase');
  assert.ok(stage5, 'Expected Stage 5 report');
  const estPhase = alignment.estimatedLfoInitialPhase ?? -1;
  assert.ok(
    Math.abs(estPhase - truePhase) < 0.005,
    `Expected LFO phase ~${truePhase}, got ${estPhase}`,
  );
  assert.ok(
    stage5.waveform.snrDb > 40,
    `Expected Stage 5 SNR > 40 dB, got ${stage5.waveform.snrDb}`,
  );
});

test('M2.4 Lanczos-4 resampler preserves sine frequency and amplitude across 44.1 kHz -> 48 kHz', () => {
  const srcFs = 44100;
  const dstFs = 48000;
  const srcN = 4410;
  const src = new Float64Array(srcN);
  for (let i = 0; i < srcN; i++) {
    src[i] = 0.9 * Math.sin((2 * Math.PI * 1000 * i) / srcFs);
  }
  const res = resampleSignal(src, srcFs, dstFs);
  assert.equal(res.method, 'windowed_sinc_lanczos4');
  assert.equal(res.samples.length, Math.round((srcN * dstFs) / srcFs));

  let maxErr = 0;
  for (let i = 64; i < res.samples.length - 64; i++) {
    const expected = 0.9 * Math.sin((2 * Math.PI * 1000 * i) / dstFs);
    maxErr = Math.max(maxErr, Math.abs(res.samples[i] - expected));
  }
  // Lanczos-4 finite-lobe windowed sinc achieves < -54 dB (~2e-3) peak error on 1 kHz sine
  assert.ok(maxErr < 2.5e-3, `Resampler interior max error ${maxErr}`);
});

test('M2.2 Reference manifest schema validates cleanly with zero errors', () => {
  const manifestPath = path.resolve(process.cwd(), 'references/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ReferenceManifest;
  const errors = validateManifestSchema(manifest);
  assert.deepEqual(errors, [], `Manifest schema errors: ${errors.join('; ')}`);
  assert.ok(manifest.entries.length >= 10);
});

test('M2.8 & M2.9 Modulation cycle analysis and all 10 musical presets + 12 eval signals run cleanly', () => {
  const cycle = analyzeModulationCycle(
    {
      profile: 'paper_reference',
      sampleRate: 48000,
      speedHz: 2.0,
    },
    12,
  );
  assert.equal(cycle.trajectory.length, 12);
  assert.ok(
    cycle.notch1.maxErrorVsAnalyticalPct < 2.5,
    `Notch1 rel err ${cycle.notch1.maxErrorVsAnalyticalPct}%`,
  );
  assert.ok(cycle.notch1.spanOctaves > 2.5, `Notch1 span ${cycle.notch1.spanOctaves} oct`);

  // Verify all 10 presets construct valid WDF engines and produce finite non-silent output
  assert.equal(M2_MUSICAL_PRESETS.length, 10);
  const dry = generateEvaluationSignal('clean_guitar_di', 44100, 0.25);
  assert.ok(computeSignalStats(dry).rms > 0.01);

  for (const preset of M2_MUSICAL_PRESETS) {
    const wdf = new MXRPhase90WDF({ ...preset.config, sampleRate: 44100 });
    wdf.setDiagnosticsEnabled(false);
    const out = new Float64Array(dry.length);
    wdf.processBlockF64(dry, out);
    const stats = computeSignalStats(out);
    assert.equal(stats.nonFiniteCount, 0, `Preset ${preset.id} produced non-finite output`);
    assert.ok(stats.rms > 1e-4, `Preset ${preset.id} produced near-silent output`);
  }

  // Verify all 12 evaluation signals generate finite buffers
  assert.equal(EVALUATION_SIGNALS.length, 12);
  for (const sig of EVALUATION_SIGNALS) {
    const buf = generateEvaluationSignal(sig.id, 44100, 0.2);
    const stats = computeSignalStats(buf);
    assert.equal(stats.nonFiniteCount, 0, `Eval signal ${sig.id} produced non-finite samples`);
    assert.ok(stats.peakAbs > 0, `Eval signal ${sig.id} is all zeros`);
  }
});
