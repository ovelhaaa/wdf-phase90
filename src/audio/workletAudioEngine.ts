/**
 * M3.2 / M3.6 / M3.7 Production Real-Time Web Audio Engine for MXR Phase 90 WDF
 *
 * Architecture:
 *   - Primary real-time audio backend: `AudioWorkletNode` (`wdf-phase90-processor`)
 *     loaded via Vite's `?worker&url` ES bundle so it works reliably across Vite dev,
 *     production builds, and relative GitHub Pages subpaths.
 *   - Explicit secondary fallback: `ScriptProcessorNode` wrapping the EXACT SAME
 *     `RealtimePhase90Adapter` + `MXRPhase90WDF` ONLY if `AudioWorklet` is unavailable
 *     or fails to load. Fallback is NEVER silent — `backendType` and `fallbackReason`
 *     are exposed explicitly to diagnostics and UI.
 *   - M3.6 Latency-Safe Monitoring Switch: `Listening` (DynamicsCompressorNode
 *     monitoring dynamics protection — NOT claimed as a guaranteed brickwall limiter)
 *     vs `Analysis` (raw uncolored DSP output + safe monitoring attenuation) switches
 *     via a mutually-exclusive 3-phase sequence (15 ms fade-out -> 10 ms zero-overlap
 *     switch guard > compressor lookahead -> 15 ms fade-in) so both branches are NEVER
 *     summed in parallel (zero comb filtering or delayed lookahead residual).
 *   - M3.7 Bounded Telemetry: decoupled from React renders; worklet pushes bounded
 *     snapshots at configurable 10 / 20 / 30 Hz via MessagePort and notifies
 *     subscribers without forcing 60 Hz React polling when diagnostic panels are closed.
 */

import {
  JfetModelType,
  LfoShapeType,
  MXRPhase90WDF,
  ModelingProfile,
  WDFPhase90Config,
} from '../dsp/wdfPhase90';
import {
  AudioChannelPolicy,
  BypassMode,
  InputCalibrationPresetId,
  Phase90ParamId,
  TelemetryRateHz,
  bypassModeToId,
  channelPolicyToId,
  getInputCalibrationPreset,
  jfetModelToId,
  lfoShapeToId,
  profileToId,
} from './parameterContract';
import {
  AudioBackendType,
  MainToWorkletMessage,
  RealtimeTelemetrySnapshot,
  WORKLET_PROTOCOL_VERSION,
  WorkletToMainMessage,
} from './phase90WorkletProtocol';
import { RealtimePhase90Adapter } from './realtimePhase90Adapter';
import phase90WorkletUrl from './Phase90AudioWorkletProcessor.ts?worker&url';
import { PHASE90_WORKLET_PROCESSOR_NAME } from './Phase90AudioWorkletProcessor';

export type SoundSourceType =
  | 'guitar_riff'
  | 'guitar_chords'
  | 'synth_pad'
  | 'sine_1khz'
  | 'chirp'
  | 'pink_noise'
  | 'mic'
  | 'file';

export type AudioPathMode = 'listening' | 'analysis';

export interface AudioPathTelemetry {
  mode: AudioPathMode;
  /** True when configurable DynamicsCompressorNode monitoring protection is active */
  monitoringProtectionActive: boolean;
  /** Legacy alias kept for UI compatibility */
  limiterActive: boolean;
  /** Live DynamicsCompressorNode gain reduction (dB, <= 0) when in Listening mode */
  limiterReductionDb: number;
  analysisMonitorAttenuationDb: number;
  rawDspPeakAbs: number;
  rawDspClipCount: number;
  isClippingRawDsp: boolean;
}

export interface AudioEngineCallbacks {
  onStateChange?: (isPlaying: boolean, isBypassed: boolean) => void;
  onMicPermissionError?: (msg: string) => void;
  onBackendChange?: (backend: AudioBackendType, fallbackReason: string | null) => void;
  onProcessorError?: (code: string, message: string, errorCount: number) => void;
}

export type TelemetryListener = (snapshot: RealtimeTelemetrySnapshot) => void;

export class WorkletAudioEngine {
  private ctx: AudioContext | null = null;
  /**
   * Main-thread mirror instance of `MXRPhase90WDF` kept synchronized with active
   * parameters for offline visualizers (JFET curve explorer, static Bode plot,
   * configuration snapshots) — NEVER executed in the live audio thread when
   * `AudioWorklet` is active.
   */
  public wdf: MXRPhase90WDF;

  // Real-time backend status (explicit, never hidden)
  public backendType: AudioBackendType = 'uninitialized';
  public fallbackReason: string | null = null;
  public processorErrorCount: number = 0;
  public lastProcessorError: string | null = null;

  // Audio graph nodes
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private fallbackAdapter: RealtimePhase90Adapter | null = null;
  private inputGainNode: GainNode | null = null;
  private listeningBranchGain: GainNode | null = null;
  private analysisBranchGain: GainNode | null = null;
  private protectionCompressorNode: DynamicsCompressorNode | null = null;
  private outputGainNode: GainNode | null = null;

  // Analysers (for SpectrumCanvas)
  public inputAnalyser: AnalyserNode | null = null;
  public outputAnalyser: AnalyserNode | null = null;

  // Playback & real-time state
  public isRunning: boolean = false;
  public isBypassed: boolean = false;
  public bypassMode: BypassMode = 'stateful';
  public channelPolicy: AudioChannelPolicy = 'stereo_downmix_avg';
  public inputCalibration: InputCalibrationPresetId = 'unity_1v_fs';
  public inputGain: number = 0.8;
  public outputVolume: number = 0.85;
  public currentSource: SoundSourceType = 'guitar_riff';

  // M3.6 Transparent Monitoring state
  public audioPathMode: AudioPathMode = 'listening';
  public analysisMonitorAttenuationDb: number = -6.0;
  public rawDspPeakAbs: number = 0.0;
  public rawDspClipCount: number = 0;

  // M3.7 Bounded Telemetry state
  public telemetryRateHz: TelemetryRateHz = 20;
  public diagnosticsActive: boolean = true;
  public scopeActive: boolean = true;
  public latestTelemetry: RealtimeTelemetrySnapshot;
  private readonly telemetryListeners = new Set<TelemetryListener>();

  // Sound generator timers & nodes
  private synthInterval: number | null = null;
  private sourceNodes: AudioNode[] = [];
  private uploadedAudioBuffer: AudioBuffer | null = null;
  private audioBufferSource: AudioBufferSourceNode | null = null;
  private micStream: MediaStream | null = null;

  // Oscilloscope ring buffers populated from bounded worklet snapshots (10/20/30 Hz)
  public oscTimeVin: Float32Array = new Float32Array(1024);
  public oscTimeVout: Float32Array = new Float32Array(1024);
  public oscTimeV2: Float32Array = new Float32Array(1024);

  public callbacks: AudioEngineCallbacks = {};

  constructor(callbacks: AudioEngineCallbacks = {}) {
    this.callbacks = callbacks;
    this.wdf = new MXRPhase90WDF({
      profile: 'vintage_musical',
      sampleRate: 44100,
      speedHz: 2.0,
      feedbackEnabled: false,
      activeStages: 4,
    });

    // Build an initial coherent telemetry snapshot before audio starts
    const initAdapter = new RealtimePhase90Adapter({
      sampleRate: 44100,
      initialConfig: this.wdf.getConfigurationSnapshot(),
      bypassEnabled: this.isBypassed,
      bypassMode: this.bypassMode,
      channelPolicy: this.channelPolicy,
      inputCalibration: this.inputCalibration,
      telemetryRateHz: this.telemetryRateHz,
      diagnosticsEnabled: this.diagnosticsActive,
      scopeEnabled: this.scopeActive,
    });
    this.latestTelemetry = initAdapter.buildTelemetrySnapshot();
  }

  public getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  public subscribeTelemetry(listener: TelemetryListener): () => void {
    this.telemetryListeners.add(listener);
    return () => {
      this.telemetryListeners.delete(listener);
    };
  }

  private emitTelemetry(snapshot: RealtimeTelemetrySnapshot): void {
    this.latestTelemetry = snapshot;
    this.rawDspPeakAbs = snapshot.outputPeakAbs;
    this.rawDspClipCount = snapshot.rawDspClipCount;

    // Mirror key live readout fields onto main-thread `wdf.lastDiagnostics` for existing visualizers
    const diag = this.wdf.lastDiagnostics;
    diag.vLfo = snapshot.vLfo;
    diag.vgs = snapshot.vgs;
    diag.v1Absolute = snapshot.v1Absolute;
    diag.v1 = snapshot.v1Absolute;
    diag.v1Relative = snapshot.v1Absolute - this.wdf.Vref;
    diag.v2Absolute = snapshot.v2Absolute;
    diag.v2 = snapshot.v2Absolute;
    diag.v2Relative = snapshot.v2Relative;
    for (let s = 0; s < 4; s++) {
      diag.rJfet[s] = snapshot.rJfet[s];
      diag.vds[s] = snapshot.vds[s];
      diag.breakFreqs[s] = snapshot.breakFreqsHz[s];
    }

    for (const listener of this.telemetryListeners) {
      listener(snapshot);
    }
  }

  private postToWorklet(msg: MainToWorkletMessage): void {
    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage(msg);
      } catch {
        // ignore if closing
      }
    }
  }

  public async initAudioContext(): Promise<void> {
    if (this.ctx && this.ctx.state !== 'closed') {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return;
    }

    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioContextClass({ latencyHint: 'interactive' });
    this.wdf.setSampleRate(this.ctx.sampleRate);

    this.inputGainNode = this.ctx.createGain();
    this.inputGainNode.gain.value = this.inputGain;

    // Mutually-exclusive monitoring branches (M3.6 latency-safe switching)
    this.listeningBranchGain = this.ctx.createGain();
    this.analysisBranchGain = this.ctx.createGain();
    this.outputGainNode = this.ctx.createGain();

    // Configurable monitoring dynamics protection (ONLY active in 'listening' mode).
    // Note: DynamicsCompressorNode introduces lookahead latency (~6 ms) and is NOT
    // guaranteed to be a sample-accurate brickwall limiter.
    this.protectionCompressorNode = this.ctx.createDynamicsCompressor();
    this.protectionCompressorNode.threshold.value = -1.5;
    this.protectionCompressorNode.knee.value = 4.0;
    this.protectionCompressorNode.ratio.value = 12.0;
    this.protectionCompressorNode.attack.value = 0.003;
    this.protectionCompressorNode.release.value = 0.08;

    this.inputAnalyser = this.ctx.createAnalyser();
    this.inputAnalyser.fftSize = 2048;
    this.inputAnalyser.smoothingTimeConstant = 0.8;

    this.outputAnalyser = this.ctx.createAnalyser();
    this.outputAnalyser.fftSize = 2048;
    this.outputAnalyser.smoothingTimeConstant = 0.8;

    this.inputGainNode.connect(this.inputAnalyser);

    // Primary backend: AudioWorkletNode
    let processorNode: AudioNode | null = null;
    const canTryWorklet =
      typeof AudioWorkletNode !== 'undefined' &&
      Boolean(this.ctx.audioWorklet) &&
      typeof this.ctx.audioWorklet.addModule === 'function';

    if (canTryWorklet) {
      try {
        await this.ctx.audioWorklet.addModule(phase90WorkletUrl);
        this.workletNode = new AudioWorkletNode(this.ctx, PHASE90_WORKLET_PROCESSOR_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          processorOptions: {
            initialConfig: this.wdf.getConfigurationSnapshot(),
            bypassEnabled: this.isBypassed,
            bypassMode: this.bypassMode,
            channelPolicy: this.channelPolicy,
            inputCalibration: this.inputCalibration,
            inputGain: 1.0,
            outputGain: 1.0,
            telemetryRateHz: this.telemetryRateHz,
            diagnosticsEnabled: this.diagnosticsActive,
            scopeEnabled: this.scopeActive,
          },
        });

        this.workletNode.port.onmessage = (event: MessageEvent<WorkletToMainMessage>) => {
          const data = event.data;
          if (!data || typeof data !== 'object') return;
          if (data.type === 'telemetry') {
            this.emitTelemetry(data.snapshot);
          } else if (data.type === 'scope') {
            this.oscTimeVin.set(data.snapshot.vin);
            this.oscTimeVout.set(data.snapshot.vout);
            this.oscTimeV2.set(data.snapshot.v2);
          } else if (data.type === 'processorError') {
            this.processorErrorCount = data.errorCount;
            this.lastProcessorError = `${data.code}: ${data.message}`;
            this.callbacks.onProcessorError?.(data.code, data.message, data.errorCount);
          }
        };

        this.workletNode.onprocessorerror = (ev) => {
          this.processorErrorCount++;
          this.lastProcessorError = `AudioWorkletNode processorerror: ${String(ev)}`;
          this.callbacks.onProcessorError?.(
            'WORKLET_NODE_ERROR',
            this.lastProcessorError,
            this.processorErrorCount
          );
        };

        this.backendType = 'audioworklet';
        this.fallbackReason = null;
        processorNode = this.workletNode;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        this.fallbackReason = `AudioWorklet failed to initialize (${reason}); using explicit ScriptProcessorNode fallback.`;
        this.workletNode = null;
      }
    } else {
      this.fallbackReason =
        'Browser does not expose AudioWorkletNode/audioWorklet in this context; using explicit ScriptProcessorNode fallback.';
    }

    // Explicit, detectable secondary fallback (NEVER silent)
    if (!processorNode) {
      this.backendType = 'scriptprocessor_fallback';
      this.fallbackAdapter = new RealtimePhase90Adapter({
        sampleRate: this.ctx.sampleRate,
        initialConfig: this.wdf.getConfigurationSnapshot(),
        bypassEnabled: this.isBypassed,
        bypassMode: this.bypassMode,
        channelPolicy: this.channelPolicy,
        inputCalibration: this.inputCalibration,
        inputGain: 1.0,
        outputGain: 1.0,
        telemetryRateHz: this.telemetryRateHz,
        diagnosticsEnabled: this.diagnosticsActive,
        scopeEnabled: this.scopeActive,
      });

      const bufferSize = 1024;
      this.scriptNode = this.ctx.createScriptProcessor(bufferSize, 2, 2);
      const inChannelsScratch: Float32Array[] = [];
      const outChannelsScratch: Float32Array[] = [];

      this.scriptNode.onaudioprocess = (e) => {
        if (!this.fallbackAdapter) return;
        const t0 = typeof performance !== 'undefined' ? performance.now() : 0;

        inChannelsScratch.length = 0;
        for (let ch = 0; ch < e.inputBuffer.numberOfChannels; ch++) {
          inChannelsScratch.push(e.inputBuffer.getChannelData(ch));
        }
        outChannelsScratch.length = 0;
        for (let ch = 0; ch < e.outputBuffer.numberOfChannels; ch++) {
          outChannelsScratch.push(e.outputBuffer.getChannelData(ch));
        }

        const shouldPublish = this.fallbackAdapter.processAudioChannels(
          inChannelsScratch,
          outChannelsScratch
        );
        if (typeof performance !== 'undefined') {
          this.fallbackAdapter.recordQuantumTiming(
            Math.max(0, performance.now() - t0),
            outChannelsScratch[0].length
          );
        }

        if (shouldPublish) {
          const snap = this.fallbackAdapter.buildTelemetrySnapshot();
          this.emitTelemetry(snap);
          if (snap.scopeEnabled) {
            const scope = this.fallbackAdapter.buildScopeSnapshot();
            this.oscTimeVin.set(scope.vin);
            this.oscTimeVout.set(scope.vout);
            this.oscTimeV2.set(scope.v2);
          }
        }
      };

      processorNode = this.scriptNode;
    }

    this.callbacks.onBackendChange?.(this.backendType, this.fallbackReason);

    // Connect graph:
    //   Listening: inputGainNode -> processorNode -> listeningBranchGain -> protectionCompressorNode -> outputGainNode -> outputAnalyser -> destination
    //   Analysis:  inputGainNode -> processorNode -> analysisBranchGain  -> outputGainNode (attenuated) -> outputAnalyser -> destination
    this.inputGainNode.connect(processorNode);

    processorNode.connect(this.listeningBranchGain);
    this.listeningBranchGain.connect(this.protectionCompressorNode);
    this.protectionCompressorNode.connect(this.outputGainNode);

    processorNode.connect(this.analysisBranchGain);
    this.analysisBranchGain.connect(this.outputGainNode);

    this.outputGainNode.connect(this.outputAnalyser);
    this.outputAnalyser.connect(this.ctx.destination);

    this.applyAudioPathRouting(true, false);
  }

  /**
   * M3.6 Latency-Safe Listening vs Analysis Mode Switching:
   * Never blends the delayed DynamicsCompressorNode branch with the direct Analysis
   * branch simultaneously. Uses a 3-phase fade-out (15 ms) -> zero-overlap guard
   * (10 ms > ~6 ms compressor lookahead) -> fade-in (15 ms) sequence on mode toggle.
   */
  private applyAudioPathRouting(immediate: boolean = false, modeChanged: boolean = false): void {
    if (
      !this.ctx ||
      !this.listeningBranchGain ||
      !this.analysisBranchGain ||
      !this.outputGainNode
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const isListening = this.audioPathMode === 'listening';
    const monitorScale = isListening
      ? this.outputVolume
      : this.outputVolume * Math.pow(10, this.analysisMonitorAttenuationDb / 20);

    if (immediate) {
      this.listeningBranchGain.gain.cancelScheduledValues(now);
      this.analysisBranchGain.gain.cancelScheduledValues(now);
      this.outputGainNode.gain.cancelScheduledValues(now);
      this.listeningBranchGain.gain.setValueAtTime(isListening ? 1.0 : 0.0, now);
      this.analysisBranchGain.gain.setValueAtTime(isListening ? 0.0 : 1.0, now);
      this.outputGainNode.gain.setValueAtTime(monitorScale, now);
      return;
    }

    if (!modeChanged) {
      // Output volume or attenuation adjustment within the same active branch (no cross-branch latency issue)
      this.outputGainNode.gain.setTargetAtTime(monitorScale, now, 0.015);
      return;
    }

    // Mutually-exclusive 3-phase transition (zero simultaneous parallel overlap!)
    const fadeOutSec = 0.015;
    const guardZeroSec = 0.010; // Exceeds DynamicsCompressorNode ~6 ms lookahead
    const fadeInSec = 0.015;
    const tZeroStart = now + fadeOutSec;
    const tFadeInStart = tZeroStart + guardZeroSec;
    const tFadeInEnd = tFadeInStart + fadeInSec;

    const lGain = this.listeningBranchGain.gain;
    const aGain = this.analysisBranchGain.gain;
    const oGain = this.outputGainNode.gain;

    lGain.cancelScheduledValues(now);
    aGain.cancelScheduledValues(now);
    oGain.cancelScheduledValues(now);

    // Phase 1: ramp currently active branch down to 0.0 while keeping inactive strictly at 0.0
    lGain.setValueAtTime(lGain.value, now);
    aGain.setValueAtTime(aGain.value, now);
    lGain.linearRampToValueAtTime(0.0, tZeroStart);
    aGain.linearRampToValueAtTime(0.0, tZeroStart);

    // Phase 2: zero-overlap guard interval — switch output monitor scale silently
    lGain.setValueAtTime(0.0, tFadeInStart);
    aGain.setValueAtTime(0.0, tFadeInStart);
    oGain.setValueAtTime(oGain.value, now);
    oGain.setValueAtTime(oGain.value, tZeroStart);
    oGain.setValueAtTime(monitorScale, tFadeInStart);

    // Phase 3: ramp ONLY the target branch up to 1.0
    if (isListening) {
      lGain.linearRampToValueAtTime(1.0, tFadeInEnd);
    } else {
      aGain.linearRampToValueAtTime(1.0, tFadeInEnd);
    }
  }

  public setAudioPathMode(mode: AudioPathMode): void {
    const changed = this.audioPathMode !== mode;
    this.audioPathMode = mode;
    this.applyAudioPathRouting(false, changed);
  }

  public setAnalysisMonitorAttenuationDb(db: number): void {
    this.analysisMonitorAttenuationDb = Math.max(-24, Math.min(0, db));
    this.applyAudioPathRouting(false, false);
  }

  public resetClipCounter(): void {
    this.rawDspClipCount = 0;
    this.rawDspPeakAbs = 0;
    this.postToWorklet({ type: 'resetCounters' });
    this.fallbackAdapter?.resetCounters();
  }

  public getAudioPathTelemetry(): AudioPathTelemetry {
    const limiterReductionDb =
      this.audioPathMode === 'listening' && this.protectionCompressorNode
        ? this.protectionCompressorNode.reduction
        : 0.0;
    return {
      mode: this.audioPathMode,
      monitoringProtectionActive: this.audioPathMode === 'listening',
      limiterActive: this.audioPathMode === 'listening',
      limiterReductionDb,
      analysisMonitorAttenuationDb: this.analysisMonitorAttenuationDb,
      rawDspPeakAbs: this.rawDspPeakAbs,
      rawDspClipCount: this.rawDspClipCount,
      isClippingRawDsp: this.rawDspPeakAbs > 1.0,
    };
  }

  // -------------------------------------------------------------------------
  // M3.3 / M3.4 / M3.5 / M3.7 Parameter & Telemetry Controls
  // -------------------------------------------------------------------------

  private dispatchParam(id: Phase90ParamId, value: number, immediate: boolean = false): void {
    this.postToWorklet({ type: 'setParam', id, value, immediate });
    this.fallbackAdapter?.setParameter(id, value, immediate);
  }

  public applyPresetConfig(
    config: WDFPhase90Config,
    options: { preserveLfoPhase?: boolean; resetState?: boolean; immediate?: boolean } = {}
  ): void {
    this.wdf.setParameters(config);
    this.postToWorklet({
      type: 'applyPresetAtomic',
      payload: {
        config,
        preserveLfoPhase: options.preserveLfoPhase ?? true,
        resetState: options.resetState ?? false,
        immediate: options.immediate ?? false,
      },
    });
    this.fallbackAdapter?.applyPresetAtomic(config, options);
  }

  public setSpeed(speedHz: number): void {
    this.wdf.setSpeed(speedHz);
    this.dispatchParam(Phase90ParamId.LFO_RATE_HZ, speedHz);
  }

  public setStages(stages: number): void {
    this.wdf.setActiveStages(stages);
    this.dispatchParam(Phase90ParamId.ACTIVE_STAGES, stages);
  }

  public setFeedback(enabled: boolean): void {
    this.wdf.setFeedback(enabled);
    this.dispatchParam(Phase90ParamId.FEEDBACK_ENABLED, enabled ? 1 : 0);
  }

  public setFeedbackAmount(amount: number): void {
    this.wdf.setParameters({ feedbackAmount: amount });
    this.dispatchParam(Phase90ParamId.FEEDBACK_AMOUNT, amount);
  }

  public setLfoShape(shape: LfoShapeType): void {
    this.wdf.setLfoShape(shape);
    this.dispatchParam(Phase90ParamId.LFO_SHAPE, lfoShapeToId(shape));
  }

  public setJfetMatchingSpread(spread: number): void {
    this.wdf.setJfetMatchingSpread(spread);
    this.dispatchParam(Phase90ParamId.JFET_MATCHING_SPREAD, spread);
  }

  public setBiasVoltage(vBias: number): void {
    this.wdf.setBiasVoltage(vBias);
    this.dispatchParam(Phase90ParamId.LFO_BIAS_V, vBias);
  }

  public setAnalogWarmth(enabled: boolean): void {
    this.wdf.setAnalogWarmth(enabled);
    this.dispatchParam(Phase90ParamId.ANALOG_WARMTH, enabled ? 1 : 0);
  }

  public setProfile(profile: ModelingProfile): void {
    this.wdf.setProfile(profile);
    this.dispatchParam(Phase90ParamId.PROFILE, profileToId(profile));
  }

  public setJfetModel(model: JfetModelType): void {
    this.wdf.setJfetModel(model);
    this.dispatchParam(Phase90ParamId.JFET_MODEL, jfetModelToId(model));
  }

  public setBypassMode(mode: BypassMode): void {
    this.bypassMode = mode;
    this.dispatchParam(Phase90ParamId.BYPASS_MODE, bypassModeToId(mode));
  }

  public setChannelPolicy(policy: AudioChannelPolicy): void {
    this.channelPolicy = policy;
    this.dispatchParam(Phase90ParamId.CHANNEL_POLICY, channelPolicyToId(policy));
  }

  public setInputCalibration(presetId: InputCalibrationPresetId): void {
    const preset = getInputCalibrationPreset(presetId);
    this.inputCalibration = preset.id;
    this.dispatchParam(Phase90ParamId.INPUT_CALIBRATION, preset.numericId);
  }

  public setTelemetryConfig(opts: {
    telemetryRateHz?: TelemetryRateHz;
    diagnosticsEnabled?: boolean;
    scopeEnabled?: boolean;
  }): void {
    if (opts.telemetryRateHz !== undefined) this.telemetryRateHz = opts.telemetryRateHz;
    if (opts.diagnosticsEnabled !== undefined) this.diagnosticsActive = opts.diagnosticsEnabled;
    if (opts.scopeEnabled !== undefined) this.scopeActive = opts.scopeEnabled;

    this.postToWorklet({
      type: 'setTelemetryConfig',
      telemetryRateHz: this.telemetryRateHz,
      diagnosticsEnabled: this.diagnosticsActive,
      scopeEnabled: this.scopeActive,
    });
    this.fallbackAdapter?.setTelemetryConfig({
      telemetryRateHz: this.telemetryRateHz,
      diagnosticsEnabled: this.diagnosticsActive,
      scopeEnabled: this.scopeActive,
    });
  }

  public setInputGain(val: number): void {
    this.inputGain = val;
    if (this.inputGainNode && this.ctx) {
      this.inputGainNode.gain.setTargetAtTime(val, this.ctx.currentTime, 0.015);
    }
  }

  public setOutputVolume(val: number): void {
    this.outputVolume = val;
    this.applyAudioPathRouting(false, false);
  }

  public toggleBypass(): boolean {
    this.isBypassed = !this.isBypassed;
    this.postToWorklet({
      type: 'setBypass',
      bypassed: this.isBypassed,
      mode: this.bypassMode,
    });
    this.fallbackAdapter?.setBypass(this.isBypassed, this.bypassMode);
    if (this.callbacks.onStateChange) {
      this.callbacks.onStateChange(this.isRunning, this.isBypassed);
    }
    return this.isBypassed;
  }

  public async start(): Promise<void> {
    await this.initAudioContext();
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.isRunning = true;
    this.startCurrentSoundSource();
    if (this.callbacks.onStateChange) {
      this.callbacks.onStateChange(this.isRunning, this.isBypassed);
    }
  }

  public stop(): void {
    this.isRunning = false;
    this.stopCurrentSoundSource();
    if (this.callbacks.onStateChange) {
      this.callbacks.onStateChange(this.isRunning, this.isBypassed);
    }
  }

  public async setSoundSource(source: SoundSourceType, file?: File): Promise<void> {
    this.stopCurrentSoundSource();
    this.currentSource = source;

    if (source === 'file' && file) {
      await this.loadAudioFile(file);
    }

    if (this.isRunning) {
      this.startCurrentSoundSource();
    }
  }

  private startCurrentSoundSource(): void {
    if (!this.ctx || !this.inputGainNode) return;
    this.stopCurrentSoundSource();

    switch (this.currentSource) {
      case 'guitar_riff':
        this.startGuitarRiffGenerator();
        break;
      case 'guitar_chords':
        this.startGuitarChordsGenerator();
        break;
      case 'synth_pad':
        this.startSynthPadGenerator();
        break;
      case 'sine_1khz':
        this.startSineGenerator(1000);
        break;
      case 'chirp':
        this.startChirpGenerator();
        break;
      case 'pink_noise':
        this.startPinkNoiseGenerator();
        break;
      case 'mic':
        this.startMicInput();
        break;
      case 'file':
        this.playUploadedFile();
        break;
    }
  }

  private stopCurrentSoundSource(): void {
    if (this.synthInterval !== null) {
      window.clearInterval(this.synthInterval);
      this.synthInterval = null;
    }
    this.sourceNodes.forEach((node) => {
      try {
        if ('stop' in node) {
          (node as AudioScheduledSourceNode).stop();
        }
        node.disconnect();
      } catch {
        // ignore
      }
    });
    this.sourceNodes = [];

    if (this.audioBufferSource) {
      try {
        this.audioBufferSource.stop();
        this.audioBufferSource.disconnect();
      } catch {
        // ignore
      }
      this.audioBufferSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
  }

  private startGuitarRiffGenerator(): void {
    if (!this.ctx || !this.inputGainNode) return;
    const riff = [
      { f: 164.81, dur: 0.22 },
      { f: 196.00, dur: 0.22 },
      { f: 220.00, dur: 0.35 },
      { f: 196.00, dur: 0.22 },
      { f: 246.94, dur: 0.30 },
      { f: 293.66, dur: 0.22 },
      { f: 329.63, dur: 0.45 },
      { f: 293.66, dur: 0.22 },
      { f: 246.94, dur: 0.25 },
      { f: 220.00, dur: 0.30 },
      { f: 196.00, dur: 0.30 },
      { f: 164.81, dur: 0.55 },
    ];
    let noteIdx = 0;

    const playNextNote = () => {
      if (!this.ctx || !this.isRunning || !this.inputGainNode) return;
      const note = riff[noteIdx];
      noteIdx = (noteIdx + 1) % riff.length;

      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const oscSub = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const noteGain = this.ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(note.f, now);

      oscSub.type = 'triangle';
      oscSub.frequency.setValueAtTime(note.f, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, now);
      filter.frequency.exponentialRampToValueAtTime(750, now + note.dur);
      filter.Q.setValueAtTime(1.8, now);

      noteGain.gain.setValueAtTime(0.0001, now);
      noteGain.gain.linearRampToValueAtTime(0.25, now + 0.006);
      noteGain.gain.exponentialRampToValueAtTime(0.12, now + 0.08);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, now + note.dur + 0.1);

      osc.connect(filter);
      oscSub.connect(filter);
      filter.connect(noteGain);
      noteGain.connect(this.inputGainNode);

      osc.start(now);
      oscSub.start(now);
      osc.stop(now + note.dur + 0.12);
      oscSub.stop(now + note.dur + 0.12);
    };

    playNextNote();
    this.synthInterval = window.setInterval(playNextNote, 280);
  }

  private startGuitarChordsGenerator(): void {
    if (!this.ctx || !this.inputGainNode) return;
    const chords = [
      [82.41, 123.47, 164.81, 196.00, 246.94, 293.66],
      [110.00, 164.81, 220.00, 277.18, 329.63, 440.00],
      [130.81, 164.81, 196.00, 246.94, 329.63, 392.00],
      [123.47, 155.56, 220.00, 246.94, 311.13, 369.99],
    ];
    let chordIdx = 0;

    const playChord = () => {
      if (!this.ctx || !this.isRunning || !this.inputGainNode) return;
      const chord = chords[chordIdx];
      chordIdx = (chordIdx + 1) % chords.length;

      const now = this.ctx.currentTime;
      chord.forEach((freq, i) => {
        if (!this.ctx || !this.inputGainNode) return;
        const stagger = i * 0.022;

        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        osc.type = i < 2 ? 'triangle' : 'sawtooth';
        osc.frequency.setValueAtTime(freq, now + stagger);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1800, now + stagger);
        filter.frequency.exponentialRampToValueAtTime(600, now + stagger + 1.8);
        filter.Q.value = 1.2;

        gain.gain.setValueAtTime(0.0001, now + stagger);
        gain.gain.linearRampToValueAtTime(0.05, now + stagger + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + stagger + 2.1);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.inputGainNode);

        osc.start(now + stagger);
        osc.stop(now + stagger + 2.2);
      });
    };

    playChord();
    this.synthInterval = window.setInterval(playChord, 2200);
  }

  private startSynthPadGenerator(): void {
    if (!this.ctx || !this.inputGainNode) return;
    const chords = [
      [130.81, 196.00, 261.63, 329.63, 392.00],
      [146.83, 220.00, 261.63, 349.23, 440.00],
      [110.00, 164.81, 220.00, 261.63, 329.63],
      [98.00, 146.83, 196.00, 246.94, 293.66],
    ];
    let padIdx = 0;

    const playPad = () => {
      if (!this.ctx || !this.isRunning || !this.inputGainNode) return;
      const chord = chords[padIdx];
      padIdx = (padIdx + 1) % chords.length;

      const now = this.ctx.currentTime;
      const padGain = this.ctx.createGain();
      const padFilter = this.ctx.createBiquadFilter();

      padFilter.type = 'lowpass';
      padFilter.frequency.setValueAtTime(900, now);
      padFilter.frequency.linearRampToValueAtTime(2200, now + 1.4);
      padFilter.frequency.linearRampToValueAtTime(800, now + 3.0);
      padFilter.Q.value = 1.5;

      padGain.gain.setValueAtTime(0.0001, now);
      padGain.gain.linearRampToValueAtTime(0.12, now + 0.5);
      padGain.gain.linearRampToValueAtTime(0.10, now + 2.0);
      padGain.gain.linearRampToValueAtTime(0.0001, now + 3.2);

      chord.forEach((freq) => {
        if (!this.ctx) return;
        const osc1 = this.ctx.createOscillator();
        const osc2 = this.ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc1.frequency.setValueAtTime(freq, now);
        osc2.type = 'sawtooth';
        osc2.frequency.setValueAtTime(freq * 1.003, now);

        osc1.connect(padFilter);
        osc2.connect(padFilter);
        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 3.3);
        osc2.stop(now + 3.3);
      });

      padFilter.connect(padGain);
      padGain.connect(this.inputGainNode);
    };

    playPad();
    this.synthInterval = window.setInterval(playPad, 3000);
  }

  private startSineGenerator(freq: number): void {
    if (!this.ctx || !this.inputGainNode) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    gain.gain.value = 0.5;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
    osc.connect(gain);
    gain.connect(this.inputGainNode);
    osc.start();
    this.sourceNodes.push(osc);
  }

  private startChirpGenerator(): void {
    if (!this.ctx || !this.inputGainNode) return;
    const sweepDuration = 4.0;
    const playChirp = () => {
      if (!this.ctx || !this.isRunning || !this.inputGainNode) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(100, now);
      osc.frequency.exponentialRampToValueAtTime(10000, now + sweepDuration);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.35, now + 0.05);
      gain.gain.setValueAtTime(0.35, now + sweepDuration - 0.1);
      gain.gain.linearRampToValueAtTime(0.0001, now + sweepDuration);

      osc.connect(gain);
      gain.connect(this.inputGainNode);

      osc.start(now);
      osc.stop(now + sweepDuration);
    };

    playChirp();
    this.synthInterval = window.setInterval(playChirp, sweepDuration * 1000);
  }

  private startPinkNoiseGenerator(): void {
    if (!this.ctx || !this.inputGainNode) return;
    const bufferSize = this.ctx.sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      output[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.035;
      b6 = white * 0.115926;
    }

    const noiseSource = this.ctx.createBufferSource();
    noiseSource.buffer = noiseBuffer;
    noiseSource.loop = true;

    const bpFilter = this.ctx.createBiquadFilter();
    bpFilter.type = 'bandpass';
    bpFilter.frequency.value = 1500;
    bpFilter.Q.value = 0.3;

    noiseSource.connect(bpFilter);
    bpFilter.connect(this.inputGainNode);
    noiseSource.start();
    this.sourceNodes.push(noiseSource);
  }

  private async startMicInput(): Promise<void> {
    if (!this.ctx || !this.inputGainNode) return;
    if (!navigator?.mediaDevices?.getUserMedia) {
      this.currentSource = 'guitar_riff';
      this.callbacks.onMicPermissionError?.(
        'Microphone input is not supported in this browser environment.'
      );
      this.startCurrentSoundSource();
      return;
    }

    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
      const micSource = this.ctx.createMediaStreamSource(this.micStream);
      micSource.connect(this.inputGainNode);
      this.sourceNodes.push(micSource);
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone access was denied. Switched to Rock / Funky Guitar Riff. You can enable microphone permissions in your browser to use your own guitar.'
          : 'Microphone input could not be opened. Switched to Rock / Funky Guitar Riff.';
      this.currentSource = 'guitar_riff';
      this.callbacks.onMicPermissionError?.(message);
      this.startCurrentSoundSource();
    }
  }

  public async loadAudioFile(file: File): Promise<void> {
    if (!this.ctx) await this.initAudioContext();
    if (!this.ctx) return;
    const arrayBuffer = await file.arrayBuffer();
    this.uploadedAudioBuffer = await this.ctx.decodeAudioData(arrayBuffer);
  }

  private playUploadedFile(): void {
    if (!this.ctx || !this.inputGainNode || !this.uploadedAudioBuffer) return;
    this.audioBufferSource = this.ctx.createBufferSource();
    this.audioBufferSource.buffer = this.uploadedAudioBuffer;
    this.audioBufferSource.loop = true;
    this.audioBufferSource.connect(this.inputGainNode);
    this.audioBufferSource.start();
    this.sourceNodes.push(this.audioBufferSource);
  }

  public getProtocolVersion(): string {
    return WORKLET_PROTOCOL_VERSION;
  }
}
