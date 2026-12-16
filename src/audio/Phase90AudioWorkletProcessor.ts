/**
 * M3.2 Dedicated Web Audio AudioWorkletProcessor for the MXR Phase 90 WDF Core
 *
 * Reuses the single authoritative `RealtimePhase90Adapter` + `MXRPhase90WDF`
 * physical circuit kernel (zero duplicated WDF equations).
 *
 * Real-time audio-thread guarantees:
 *   - Zero dynamic allocations in steady-state `process()`
 *   - Zero console logging, DOM access, or async awaits in `process()`
 *   - Handles arbitrary render quantum lengths, disconnected inputs, and silent blocks
 *   - Explicit processor error catching and bounded error reporting over MessagePort
 *   - Bounded telemetry & scope publication at 10 / 20 / 30 Hz (never per sample)
 */

import { RealtimeAdapterOptions, RealtimePhase90Adapter } from './realtimePhase90Adapter';
import {
  MainToWorkletMessage,
  WORKLET_PROTOCOL_VERSION,
  WorkletToMainMessage,
} from './phase90WorkletProtocol';

// Minimal ambient AudioWorkletGlobalScope declarations (keeps standard DOM tsconfig clean)
declare const sampleRate: number;

declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: AudioWorkletNodeOptions);
  abstract process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>
  ): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new (options?: AudioWorkletNodeOptions) => AudioWorkletProcessor
): void;

export const PHASE90_WORKLET_PROCESSOR_NAME = 'wdf-phase90-processor' as const;

function getHighResNowMs(): number | null {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  if (perf && typeof perf.now === 'function') {
    return perf.now();
  }
  return null;
}

if (typeof AudioWorkletProcessor !== 'undefined' && typeof registerProcessor === 'function') {
  class Phase90AudioWorkletProcessor extends AudioWorkletProcessor {
    private readonly adapter: RealtimePhase90Adapter;
    private errorReportCooldownQuanta: number = 0;

    constructor(options?: AudioWorkletNodeOptions) {
      super();
      const processorOptions = (options?.processorOptions ?? {}) as Partial<RealtimeAdapterOptions>;

      const fs = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 44100;
      this.adapter = new RealtimePhase90Adapter({
        sampleRate: fs,
        initialConfig: processorOptions.initialConfig,
        bypassEnabled: processorOptions.bypassEnabled ?? false,
        bypassMode: processorOptions.bypassMode ?? 'stateful',
        channelPolicy: processorOptions.channelPolicy ?? 'stereo_downmix_avg',
        inputCalibration: processorOptions.inputCalibration ?? 'unity_1v_fs',
        inputGain: processorOptions.inputGain ?? 1.0,
        outputGain: processorOptions.outputGain ?? 1.0,
        telemetryRateHz: processorOptions.telemetryRateHz ?? 20,
        diagnosticsEnabled: processorOptions.diagnosticsEnabled ?? true,
        scopeEnabled: processorOptions.scopeEnabled ?? true,
      });

      this.port.onmessage = (event: MessageEvent<MainToWorkletMessage>) => {
        this.handleMessage(event.data);
      };

      const readyMsg: WorkletToMainMessage = {
        type: 'ready',
        protocolVersion: WORKLET_PROTOCOL_VERSION,
        sampleRate: fs,
      };
      this.port.postMessage(readyMsg);
    }

    private postMessageSafe(msg: WorkletToMainMessage): void {
      try {
        this.port.postMessage(msg);
      } catch {
        // Ignore disconnected port during teardown
      }
    }

    private reportError(code: string, err: unknown, recovered: boolean): void {
      const count = this.adapter.incrementErrorCount();
      if (this.errorReportCooldownQuanta > 0) return;
      this.errorReportCooldownQuanta = 32;
      this.postMessageSafe({
        type: 'processorError',
        code,
        message: err instanceof Error ? err.message : String(err),
        errorCount: count,
        recovered,
      });
    }

    private handleMessage(msg: MainToWorkletMessage): void {
      if (!msg || typeof msg !== 'object') return;
      try {
        switch (msg.type) {
          case 'init':
            this.adapter.applyPresetAtomic(msg.config, { immediate: true, preserveLfoPhase: false });
            this.adapter.setBypass(msg.bypassEnabled, msg.bypassMode);
            this.adapter.setChannelPolicy(msg.channelPolicy);
            this.adapter.setInputCalibration(msg.inputCalibration, true);
            this.adapter.setTelemetryConfig({
              telemetryRateHz: msg.telemetryRateHz,
              diagnosticsEnabled: msg.diagnosticsEnabled,
              scopeEnabled: msg.scopeEnabled,
            });
            break;
          case 'setParam':
            this.adapter.setParameter(msg.id, msg.value, msg.immediate ?? false);
            break;
          case 'applyPresetAtomic':
            this.adapter.applyPresetAtomic(msg.payload.config, {
              preserveLfoPhase: msg.payload.preserveLfoPhase,
              resetState: msg.payload.resetState,
              immediate: msg.payload.immediate,
            });
            break;
          case 'setBypass':
            this.adapter.setBypass(msg.bypassed, msg.mode);
            break;
          case 'setTelemetryConfig':
            this.adapter.setTelemetryConfig({
              telemetryRateHz: msg.telemetryRateHz,
              diagnosticsEnabled: msg.diagnosticsEnabled,
              scopeEnabled: msg.scopeEnabled,
            });
            break;
          case 'resetCounters':
            this.adapter.resetCounters();
            break;
          case 'resetDsp':
            this.adapter.reset(msg.initializeAtDcEquilibrium);
            break;
          case 'requestSnapshot':
            this.emitSnapshots();
            break;
        }
      } catch (err) {
        this.reportError('MESSAGE_HANDLING_ERROR', err, true);
      }
    }

    private emitSnapshots(): void {
      const telemetry = this.adapter.buildTelemetrySnapshot();
      this.postMessageSafe({ type: 'telemetry', snapshot: telemetry });
      if (telemetry.scopeEnabled) {
        const scope = this.adapter.buildScopeSnapshot();
        this.postMessageSafe({ type: 'scope', snapshot: scope });
      }
    }

    process(
      inputs: Float32Array[][],
      outputs: Float32Array[][]
    ): boolean {
      if (this.errorReportCooldownQuanta > 0) {
        this.errorReportCooldownQuanta--;
      }

      const outputChannels = outputs && outputs.length > 0 ? outputs[0] : null;
      if (!outputChannels || outputChannels.length === 0) {
        return true;
      }

      const inputChannels = inputs && inputs.length > 0 ? inputs[0] : null;
      const tStart = getHighResNowMs();

      try {
        const shouldPublish = this.adapter.processAudioChannels(
          inputChannels,
          outputChannels
        );
        const tEnd = getHighResNowMs();
        if (tStart !== null && tEnd !== null) {
          this.adapter.recordQuantumTiming(Math.max(0, tEnd - tStart), outputChannels[0].length);
        }
        if (shouldPublish) {
          this.emitSnapshots();
        }
      } catch (err) {
        // Safe recovery: silence current quantum and reset WDF to DC equilibrium
        for (let ch = 0; ch < outputChannels.length; ch++) {
          outputChannels[ch].fill(0);
        }
        try {
          this.adapter.reset();
        } catch {
          // ignore secondary failure
        }
        this.reportError('AUDIO_RENDER_EXCEPTION', err, true);
      }

      return true;
    }
  }

  registerProcessor(PHASE90_WORKLET_PROCESSOR_NAME, Phase90AudioWorkletProcessor);
}
