/**
 * M3.2 / M3.7 Typed MessagePort Protocol & Bounded Diagnostics Schema
 *
 * Shared contract between main-thread `WorkletAudioEngine` and the
 * `Phase90AudioWorkletProcessor` audio thread.
 *
 * Design rules:
 *   - No per-sample messages; telemetry & scope snapshots are published at a
 *     bounded configurable rate (10 / 20 / 30 Hz).
 *   - No mandatory SharedArrayBuffer (works cleanly on GitHub Pages without COOP/COEP).
 *   - Explicit processor error reporting and backend transparency.
 */

import type {
  EffectiveProfileStatus,
  JfetModelType,
  LfoShapeType,
  ModelingProfile,
  OutputGainMode,
  WDFPhase90Config,
} from '../dsp/wdfPhase90';
import type {
  AudioChannelPolicy,
  BypassMode,
  InputCalibrationPresetId,
  Phase90ParamId,
  TelemetryRateHz,
} from './parameterContract';

export const WORKLET_PROTOCOL_VERSION = '3.0.0' as const;

export type AudioBackendType =
  | 'uninitialized'
  | 'audioworklet'
  | 'scriptprocessor_fallback';

export interface WorkletTimingStats {
  /** Whether high-resolution timing was available inside the audio context scope */
  timingAvailable: boolean;
  quantaMeasured: number;
  lastQuantumSize: number;
  quantumBudgetMs: number;
  avgMs: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  budgetUtilizationPct: number;
  quantaOverBudget: number;
}

export interface RealtimeTelemetrySnapshot {
  protocolVersion: typeof WORKLET_PROTOCOL_VERSION;
  sequence: number;
  sampleRate: number;
  renderQuantumSize: number;
  framesProcessed: number;

  // Signal levels (raw DSP output BEFORE monitoring dynamics/output volume)
  inputPeakAbs: number;
  inputRms: number;
  outputPeakAbs: number;
  outputRms: number;
  rawDspClipCount: number;
  isClippingRawDsp: boolean;
  nonFiniteInputCount: number;
  nonFiniteOutputCount: number;

  // Physical WDF internal state snapshot
  profile: ModelingProfile;
  effectiveProfile: EffectiveProfileStatus;
  jfetModel: JfetModelType;
  lfoShape: LfoShapeType;
  outputGainMode: OutputGainMode;
  activeStages: number;
  feedbackEnabled: boolean;
  feedbackAmount: number;
  speedHz: number;
  lfoPhase: number;
  vLfo: number;
  vgs: number;
  v1Absolute: number;
  v2Absolute: number;
  v2Relative: number;
  rJfet: [number, number, number, number];
  gJfet: [number, number, number, number];
  vds: [number, number, number, number];
  breakFreqsHz: [number, number, number, number];
  /** Theoretical 4-stage MXR Phase 90 notch pair: f_b * (sqrt(2) - 1) and f_b * (sqrt(2) + 1) */
  estimatedNotchLowHz: number;
  estimatedNotchHighHz: number;

  // Real-time adapter status
  isBypassed: boolean;
  bypassMode: BypassMode;
  bypassMix: number;
  channelPolicy: AudioChannelPolicy;
  inputCalibration: InputCalibrationPresetId;
  inputCalibrationGain: number;
  inDiscreteTransition: boolean;
  telemetryRateHz: TelemetryRateHz;
  diagnosticsEnabled: boolean;
  scopeEnabled: boolean;
  processorErrorCount: number;
  timing: WorkletTimingStats;
}

export interface ScopeSnapshot {
  sequence: number;
  sampleRate: number;
  length: number;
  vin: Float32Array;
  vout: Float32Array;
  v2: Float32Array;
}

export interface AtomicPresetPayload {
  config: WDFPhase90Config;
  preserveLfoPhase?: boolean;
  resetState?: boolean;
  immediate?: boolean;
}

export type MainToWorkletMessage =
  | {
      type: 'init';
      protocolVersion: typeof WORKLET_PROTOCOL_VERSION;
      config: WDFPhase90Config;
      bypassEnabled: boolean;
      bypassMode: BypassMode;
      channelPolicy: AudioChannelPolicy;
      inputCalibration: InputCalibrationPresetId;
      inputGain: number;
      outputGain: number;
      telemetryRateHz: TelemetryRateHz;
      diagnosticsEnabled: boolean;
      scopeEnabled: boolean;
    }
  | {
      type: 'setParam';
      id: Phase90ParamId;
      value: number;
      immediate?: boolean;
    }
  | {
      type: 'applyPresetAtomic';
      payload: AtomicPresetPayload;
    }
  | {
      type: 'setBypass';
      bypassed: boolean;
      mode?: BypassMode;
    }
  | {
      type: 'setTelemetryConfig';
      telemetryRateHz?: TelemetryRateHz;
      diagnosticsEnabled?: boolean;
      scopeEnabled?: boolean;
    }
  | {
      type: 'resetCounters';
    }
  | {
      type: 'resetDsp';
      initializeAtDcEquilibrium?: boolean;
    }
  | {
      type: 'requestSnapshot';
    };

export type WorkletToMainMessage =
  | {
      type: 'ready';
      protocolVersion: typeof WORKLET_PROTOCOL_VERSION;
      sampleRate: number;
    }
  | {
      type: 'telemetry';
      snapshot: RealtimeTelemetrySnapshot;
    }
  | {
      type: 'scope';
      snapshot: ScopeSnapshot;
    }
  | {
      type: 'processorError';
      code: string;
      message: string;
      errorCount: number;
      recovered: boolean;
    };
