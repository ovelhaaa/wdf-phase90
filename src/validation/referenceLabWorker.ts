/**
 * M3.9 Reference Lab Offline Analysis Web Worker
 *
 * Offloads heavy offline Float64 WDF rendering, linear resampling (when imported
 * external WAV sample rates differ), progressive alignment, Welch spectral
 * estimation, and STFT spectrogram generation off the browser main thread so the
 * UI remains responsive during WAV import and comparison updates.
 */

import { MXRPhase90WDF, WDFPhase90Config } from '../dsp/wdfPhase90';
import { EvaluationSignalId, generateEvaluationSignal } from '../dsp/musicalPresets';
import { computeSignalStats } from './waveformMetrics';
import {
  computeSpectrogram,
  computeWelchSpectrum,
  SpectrogramData,
  SpectrumData,
} from './spectralMetrics';
import { FullAlignmentResult, runProgressiveAlignment } from './signalAlignment';

export type WorkerLabModelId =
  | 'dry'
  | 'paper_reference'
  | 'paper_reference_raw'
  | 'paper_reference_mkup12'
  | 'smooth_musical'
  | 'vintage_musical'
  | 'imported_external';

export interface ReferenceLabWorkerRequest {
  requestId: number;
  signalId: EvaluationSignalId;
  modelA: WorkerLabModelId;
  modelB: WorkerLabModelId;
  speedHz: number;
  biasVoltage: number;
  sampleRate: number;
  uploadedDry: { name: string; samples: Float64Array; sampleRate: number } | null;
  uploadedExtRef: { name: string; samples: Float64Array; sampleRate: number } | null;
}

export interface TransformationRecord {
  slot: 'A' | 'B';
  sourceSampleRate: number;
  targetSampleRate: number;
  resampled: boolean;
  originalDurationSec: number;
  usedDurationSec: number;
  truncatedOrPadded: boolean;
}

export interface ReferenceLabWorkerResponse {
  requestId: number;
  sampleRate: number;
  durationSec: number;
  dry: Float64Array;
  signalA: Float64Array;
  signalB: Float64Array;
  lfoTrace: Float64Array;
  alignment: FullAlignmentResult;
  spectrumRawA: SpectrumData;
  spectrumRawB: SpectrumData;
  spectrumAlignedA: SpectrumData;
  spectrumAlignedB: SpectrumData;
  spectrogramA: SpectrogramData;
  spectrogramB: SpectrogramData;
  rmsRawA: number;
  rmsRawB: number;
  rmsAlignedA: number;
  rmsAlignedB: number;
  transformations: TransformationRecord[];
  warnings: string[];
  computeTimeMs: number;
}

function linearResample(
  input: Float64Array,
  fromFs: number,
  toFs: number
): Float64Array {
  if (fromFs === toFs || input.length === 0) {
    const copy = new Float64Array(input.length);
    copy.set(input);
    return copy;
  }
  const ratio = fromFs / toFs;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float64Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(input.length - 1, idx0 + 1);
    const frac = srcPos - idx0;
    out[i] = input[idx0] * (1.0 - frac) + input[idx1] * frac;
  }
  return out;
}

function renderModel(
  modelId: WorkerLabModelId,
  dry: Float64Array,
  fs: number,
  speedHz: number,
  biasVoltage: number,
  uploadedExtRef: { name: string; samples: Float64Array; sampleRate: number } | null,
  slot: 'A' | 'B',
  transformations: TransformationRecord[],
  warnings: string[],
  lfoOut?: Float64Array
): Float64Array {
  if (modelId === 'dry') {
    const copy = new Float64Array(dry.length);
    copy.set(dry);
    return copy;
  }
  if (modelId === 'imported_external' && uploadedExtRef) {
    const origDur = uploadedExtRef.samples.length / uploadedExtRef.sampleRate;
    const resampled = uploadedExtRef.sampleRate !== fs;
    const rateMatched = resampled
      ? linearResample(uploadedExtRef.samples, uploadedExtRef.sampleRate, fs)
      : uploadedExtRef.samples;

    const maxLen = Math.min(rateMatched.length, fs * 10);
    const used = rateMatched.subarray(0, maxLen);
    const usedDur = used.length / fs;
    const dryDur = dry.length / fs;
    const truncatedOrPadded = Math.abs(usedDur - dryDur) > 0.02 || maxLen < rateMatched.length;

    transformations.push({
      slot,
      sourceSampleRate: uploadedExtRef.sampleRate,
      targetSampleRate: fs,
      resampled,
      originalDurationSec: origDur,
      usedDurationSec: usedDur,
      truncatedOrPadded,
    });

    if (resampled) {
      warnings.push(
        `Slot ${slot} imported WAV (${uploadedExtRef.name}) resampled linearly from ${uploadedExtRef.sampleRate} Hz to ${fs} Hz.`
      );
    }
    if (Math.abs(usedDur - dryDur) > 0.05) {
      warnings.push(
        `Slot ${slot} duration (${usedDur.toFixed(2)}s) differs from dry reference (${dryDur.toFixed(2)}s); metrics and playback use overlapping window (${Math.min(usedDur, dryDur).toFixed(2)}s).`
      );
    }

    const out = new Float64Array(used.length);
    out.set(used);
    return out;
  }

  const cfg: WDFPhase90Config =
    modelId === 'paper_reference_raw'
      ? {
          profile: 'paper_reference',
          jfetModel: 'paper_reference',
          outputGainMode: 'raw',
          speedHz,
          lfoOffset: biasVoltage,
          sampleRate: fs,
          diagnosticsEnabled: Boolean(lfoOut),
        }
      : modelId === 'paper_reference_mkup12'
      ? {
          profile: 'paper_reference',
          jfetModel: 'paper_reference',
          outputGainMode: 'authors_mkup12',
          speedHz,
          lfoOffset: biasVoltage,
          sampleRate: fs,
          diagnosticsEnabled: Boolean(lfoOut),
        }
      : modelId === 'smooth_musical'
      ? {
          profile: 'paper_reference',
          jfetModel: 'smooth_musical',
          outputGainMode: 'stage3_analytical',
          speedHz,
          lfoOffset: biasVoltage,
          sampleRate: fs,
          diagnosticsEnabled: Boolean(lfoOut),
        }
      : modelId === 'vintage_musical'
      ? {
          profile: 'vintage_musical',
          speedHz,
          lfoOffset: biasVoltage,
          sampleRate: fs,
          diagnosticsEnabled: Boolean(lfoOut),
        }
      : {
          profile: 'paper_reference',
          jfetModel: 'paper_reference',
          outputGainMode: 'stage3_analytical',
          speedHz,
          lfoOffset: biasVoltage,
          sampleRate: fs,
          diagnosticsEnabled: Boolean(lfoOut),
        };

  const wdf = new MXRPhase90WDF(cfg);
  const out = new Float64Array(dry.length);
  if (lfoOut) {
    for (let i = 0; i < dry.length; i++) {
      out[i] = wdf.processSample(dry[i]);
      lfoOut[i] = wdf.lastDiagnostics.vLfo;
    }
  } else {
    wdf.processBlockF64(dry, out);
  }
  return out;
}

/**
 * Pure computation entry point (usable both inside Web Worker and as inline fallback).
 */
export function computeReferenceLabComparison(
  req: ReferenceLabWorkerRequest
): ReferenceLabWorkerResponse {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const activeFs = req.uploadedDry ? req.uploadedDry.sampleRate : req.sampleRate;
  const dry = req.uploadedDry
    ? req.uploadedDry.samples.subarray(0, Math.min(req.uploadedDry.samples.length, activeFs * 6))
    : generateEvaluationSignal(req.signalId, activeFs, 2.5);

  const effModelA: WorkerLabModelId =
    req.modelA === 'imported_external' && !req.uploadedExtRef ? 'paper_reference' : req.modelA;
  const effModelB: WorkerLabModelId =
    req.modelB === 'imported_external' && !req.uploadedExtRef ? 'smooth_musical' : req.modelB;

  const transformations: TransformationRecord[] = [];
  const warnings: string[] = [];

  const lfoTrace = new Float64Array(dry.length);
  const sigARaw = renderModel(
    effModelA,
    dry,
    activeFs,
    req.speedHz,
    req.biasVoltage,
    req.uploadedExtRef,
    'A',
    transformations,
    warnings,
    lfoTrace
  );
  const sigBRaw = renderModel(
    effModelB,
    dry,
    activeFs,
    req.speedHz,
    req.biasVoltage,
    req.uploadedExtRef,
    'B',
    transformations,
    warnings
  );

  // Ensure raw buffers share exact common overlapping length for transparent Raw playback & RMS matching
  const commonLen = Math.min(sigARaw.length, sigBRaw.length);
  const signalA = sigARaw.length === commonLen ? sigARaw : sigARaw.slice(0, commonLen);
  const signalB = sigBRaw.length === commonLen ? sigBRaw : sigBRaw.slice(0, commonLen);

  const alignment = runProgressiveAlignment(signalA, signalB, {
    sampleRate: activeFs,
    referenceSampleRate: activeFs,
    skipInitialSamples: Math.min(Math.round(activeFs * 0.05), Math.floor(commonLen * 0.1)),
    maxLagSamples: 128,
  });

  // M3.9: Compute exact RMS for BOTH Raw playback buffers AND Aligned playback buffers separately
  const statsRawA = computeSignalStats(signalA);
  const statsRawB = computeSignalStats(signalB);
  const statsAlignedA = computeSignalStats(alignment.alignedCandidate);
  const statsAlignedB = computeSignalStats(alignment.alignedReference);

  const spectrumRawA = computeWelchSpectrum(signalA, activeFs, 2048, 1024);
  const spectrumRawB = computeWelchSpectrum(signalB, activeFs, 2048, 1024);
  const spectrumAlignedA = computeWelchSpectrum(alignment.alignedCandidate, activeFs, 2048, 1024);
  const spectrumAlignedB = computeWelchSpectrum(alignment.alignedReference, activeFs, 2048, 1024);

  const spectrogramA = computeSpectrogram(alignment.alignedCandidate, activeFs, 1024, 512, 10000);
  const spectrogramB = computeSpectrogram(alignment.alignedReference, activeFs, 1024, 512, 10000);

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    requestId: req.requestId,
    sampleRate: activeFs,
    durationSec: alignment.alignedCandidate.length / activeFs,
    dry: dry.slice(0, commonLen),
    signalA,
    signalB,
    lfoTrace,
    alignment,
    spectrumRawA,
    spectrumRawB,
    spectrumAlignedA,
    spectrumAlignedB,
    spectrogramA,
    spectrogramB,
    rmsRawA: statsRawA.rms,
    rmsRawB: statsRawB.rms,
    rmsAlignedA: statsAlignedA.rms,
    rmsAlignedB: statsAlignedB.rms,
    transformations,
    warnings,
    computeTimeMs: Math.max(0, t1 - t0),
  };
}

// Worker global listener (only attaches when executed inside a dedicated Web Worker)
if (
  typeof self !== 'undefined' &&
  typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function' &&
  typeof window === 'undefined'
) {
  self.onmessage = (event: MessageEvent<ReferenceLabWorkerRequest>) => {
    const response = computeReferenceLabComparison(event.data);
    (self as unknown as { postMessage: (msg: ReferenceLabWorkerResponse) => void }).postMessage(
      response
    );
  };
}
