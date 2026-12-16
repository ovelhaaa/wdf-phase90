/**
 * M3.2 / M3.3 / M3.4 / M3.5 / M3.7 Pure TypeScript Real-Time Phase 90 Adapter
 *
 * Wraps the single authoritative `MXRPhase90WDF` physical DSP core (no second WDF
 * implementation!) and adds production real-time host responsibilities:
 *   - Sample-rate-independent 1-pole exponential parameter smoothing (M3.3)
 *   - LFO phase continuity during speed modulation (M3.3)
 *   - De-clicked discrete parameter transitions (fade-out -> atomic commit -> fade-in) (M3.3)
 *   - Pre-validated atomic preset transitions without partial state mutation (M3.4)
 *   - Smooth click-resistant bypass crossfade supporting 'stateful' & 'cpu_saving' modes (M3.4)
 *   - Explicit mono/stereo channel downmix policy & signal voltage calibration (M3.5)
 *   - Bounded diagnostics, oscilloscope ring buffers & quantum timing stats (M3.7 / M3.8)
 *
 * Strictly zero DOM, React, or Web Audio API imports — runs identically inside:
 *   1. `Phase90AudioWorkletProcessor` (browser audio thread)
 *   2. `ScriptProcessorNode` explicit secondary fallback
 *   3. Automated Node.js real-time regression & benchmark suites
 *
 * Scientific Fidelity Invariant:
 *   When settled at unity real-time gain (inputGain=1, outputGain=1, unity_1v_fs,
 *   bypass=false, no active transition), `processBlockF64` bypasses redundant unity
 *   multiplications and matches offline `MXRPhase90WDF.processBlockF64` BIT-FOR-BIT.
 */

import {
  MXRPhase90WDF,
  PAPER_REFERENCE_PRESET,
  VINTAGE_MUSICAL_PRESET,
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
  getInputCalibrationByNumericId,
  getInputCalibrationPreset,
  idToBypassMode,
  idToChannelPolicy,
  idToJfetModel,
  idToLfoShape,
  idToOutputGainMode,
  idToProfile,
  validateParameterValue,
  validateWdfConfigPatch,
} from './parameterContract';
import {
  RealtimeTelemetrySnapshot,
  ScopeSnapshot,
  WORKLET_PROTOCOL_VERSION,
  WorkletTimingStats,
} from './phase90WorkletProtocol';

const SQRT2_MINUS_1 = Math.SQRT2 - 1.0; // ~0.41421356237309515
const SQRT2_PLUS_1 = Math.SQRT2 + 1.0;  // ~2.414213562373095
const SNAP_EPSILON = 1e-10;
const SCOPE_RING_SIZE = 1024;
const TIMING_HISTORY_SIZE = 256;

export interface RealtimeAdapterOptions {
  sampleRate?: number;
  initialConfig?: WDFPhase90Config;
  bypassEnabled?: boolean;
  bypassMode?: BypassMode;
  channelPolicy?: AudioChannelPolicy;
  inputCalibration?: InputCalibrationPresetId;
  inputGain?: number;
  outputGain?: number;
  telemetryRateHz?: TelemetryRateHz;
  diagnosticsEnabled?: boolean;
  scopeEnabled?: boolean;
  /** De-click half-ramp duration in ms for discrete switches & presets (default 6 ms) */
  discreteTransitionFadeMs?: number;
  /** Bypass crossfade duration in ms (default 10 ms) */
  bypassCrossfadeMs?: number;
}

class OnePoleSmoother {
  public current: number;
  public target: number;
  private alpha: number = 1.0;
  private readonly tauSec: number;

  constructor(initialValue: number, tauMs: number, sampleRate: number) {
    this.current = initialValue;
    this.target = initialValue;
    this.tauSec = Math.max(0, tauMs) * 0.001;
    this.setSampleRate(sampleRate);
  }

  public setSampleRate(sampleRate: number): void {
    if (this.tauSec <= 0 || sampleRate <= 0) {
      this.alpha = 1.0;
    } else {
      this.alpha = 1.0 - Math.exp(-1.0 / (this.tauSec * sampleRate));
    }
  }

  public setTarget(value: number, immediate: boolean = false): void {
    this.target = value;
    if (immediate || this.tauSec <= 0) {
      this.current = value;
    }
  }

  public snap(): void {
    this.current = this.target;
  }

  public isSettled(): boolean {
    return this.current === this.target;
  }

  public step(): number {
    const diff = this.target - this.current;
    if (Math.abs(diff) <= SNAP_EPSILON) {
      this.current = this.target;
    } else {
      this.current += this.alpha * diff;
    }
    return this.current;
  }
}

interface PendingAtomicCommit {
  config: WDFPhase90Config;
  preserveLfoPhase: boolean;
  resetState: boolean;
}

export class RealtimePhase90Adapter {
  public readonly wdf: MXRPhase90WDF;

  private sampleRate: number;
  private readonly discreteFadeMs: number;
  private readonly bypassCrossfadeMs: number;

  // Continuous smoothers (M3.3)
  private readonly speedSmoother: OnePoleSmoother;
  private readonly biasSmoother: OnePoleSmoother;
  private readonly ampSmoother: OnePoleSmoother;
  private readonly dutySmoother: OnePoleSmoother;
  private readonly feedbackAmtSmoother: OnePoleSmoother;
  private readonly inputGainSmoother: OnePoleSmoother;
  private readonly outputGainSmoother: OnePoleSmoother;
  private readonly calibrationGainSmoother: OnePoleSmoother;

  // Discrete transition state machine: 0=idle, 1=fade_out, 2=fade_in
  private transitionPhase: 0 | 1 | 2 = 0;
  private transitionSamplesRemaining: number = 0;
  private transitionTotalSamples: number = 1;
  private pendingCommit: PendingAtomicCommit | null = null;

  // Bypass crossfade state (M3.4)
  private bypassTarget: boolean = false;
  private bypassMode: BypassMode = 'stateful';
  /** 0.0 = 100% wet effect, 1.0 = 100% dry bypass */
  private bypassMix: number = 0.0;
  private bypassRampStep: number = 0.002;

  // Channel & calibration policy (M3.5)
  private channelPolicy: AudioChannelPolicy = 'stereo_downmix_avg';
  private inputCalibration: InputCalibrationPresetId = 'unity_1v_fs';

  // Telemetry & Scope configuration (M3.7)
  private telemetryRateHz: TelemetryRateHz = 20;
  private diagnosticsEnabled: boolean = true;
  private scopeEnabled: boolean = true;
  private telemetryIntervalSamples: number = 2205;
  private samplesSinceTelemetry: number = 0;
  private telemetrySequence: number = 0;
  private framesProcessed: number = 0;
  private lastQuantumSize: number = 128;

  // Signal level accumulators (reset each telemetry window)
  private windowInputPeak: number = 0;
  private windowInputSqSum: number = 0;
  private windowOutputPeak: number = 0;
  private windowOutputSqSum: number = 0;
  private windowSampleCount: number = 0;
  private decayedOutputPeak: number = 0;
  private rawDspClipCount: number = 0;
  private nonFiniteInputCount: number = 0;
  private nonFiniteOutputCount: number = 0;
  private processorErrorCount: number = 0;

  // Preallocated oscilloscope ring buffers (zero per-block allocation)
  public readonly oscVin = new Float32Array(SCOPE_RING_SIZE);
  public readonly oscVout = new Float32Array(SCOPE_RING_SIZE);
  public readonly oscV2 = new Float32Array(SCOPE_RING_SIZE);
  private oscWriteIdx: number = 0;

  // Preallocated scratch buffers for ordered scope snapshot copy
  private readonly scopeCopyVin = new Float32Array(SCOPE_RING_SIZE);
  private readonly scopeCopyVout = new Float32Array(SCOPE_RING_SIZE);
  private readonly scopeCopyV2 = new Float32Array(SCOPE_RING_SIZE);

  // Preallocated quantum timing history (M3.8)
  private readonly timingHistoryMs = new Float64Array(TIMING_HISTORY_SIZE);
  private readonly timingSortScratch = new Float64Array(TIMING_HISTORY_SIZE);
  private timingWriteIdx: number = 0;
  private timingCount: number = 0;
  private timingTotalQuanta: number = 0;
  private timingOverBudgetCount: number = 0;
  private timingEverAvailable: boolean = false;

  constructor(options: RealtimeAdapterOptions = {}) {
    const fs = options.sampleRate ?? options.initialConfig?.sampleRate ?? 44100;
    this.sampleRate = fs;
    this.discreteFadeMs = options.discreteTransitionFadeMs ?? 6.0;
    this.bypassCrossfadeMs = options.bypassCrossfadeMs ?? 10.0;

    const initialConfig: WDFPhase90Config = {
      profile: 'paper_reference',
      ...options.initialConfig,
      sampleRate: fs,
      diagnosticsEnabled: options.diagnosticsEnabled ?? options.initialConfig?.diagnosticsEnabled ?? true,
    };

    const validationErrors = validateWdfConfigPatch(initialConfig);
    if (validationErrors.length > 0) {
      throw new RangeError(`Invalid initial WDF config: ${validationErrors.join('; ')}`);
    }

    this.wdf = new MXRPhase90WDF(initialConfig);

    this.bypassTarget = options.bypassEnabled ?? false;
    this.bypassMix = this.bypassTarget ? 1.0 : 0.0;
    this.bypassMode = options.bypassMode ?? 'stateful';
    this.channelPolicy = options.channelPolicy ?? 'stereo_downmix_avg';
    this.inputCalibration = options.inputCalibration ?? 'unity_1v_fs';
    this.telemetryRateHz = options.telemetryRateHz ?? 20;
    this.diagnosticsEnabled = options.diagnosticsEnabled ?? true;
    this.scopeEnabled = options.scopeEnabled ?? true;

    const calPreset = getInputCalibrationPreset(this.inputCalibration);
    const inGain = options.inputGain ?? 1.0;
    const outGain = options.outputGain ?? 1.0;

    this.speedSmoother = new OnePoleSmoother(this.wdf.speedHz, 30, fs);
    this.biasSmoother = new OnePoleSmoother(this.wdf.lfoOffset, 30, fs);
    this.ampSmoother = new OnePoleSmoother(this.wdf.lfoAmplitude, 30, fs);
    this.dutySmoother = new OnePoleSmoother(this.wdf.lfoDutyCycle, 30, fs);
    this.feedbackAmtSmoother = new OnePoleSmoother(this.wdf.feedbackAmount, 30, fs);
    this.inputGainSmoother = new OnePoleSmoother(inGain, 10, fs);
    this.outputGainSmoother = new OnePoleSmoother(outGain, 10, fs);
    this.calibrationGainSmoother = new OnePoleSmoother(calPreset.gainScalar, 10, fs);

    this.updateSampleRateDerivedState();
    this.wdf.setDiagnosticsEnabled(this.diagnosticsEnabled || this.scopeEnabled);
  }

  private updateSampleRateDerivedState(): void {
    const fs = this.sampleRate;
    this.speedSmoother.setSampleRate(fs);
    this.biasSmoother.setSampleRate(fs);
    this.ampSmoother.setSampleRate(fs);
    this.dutySmoother.setSampleRate(fs);
    this.feedbackAmtSmoother.setSampleRate(fs);
    this.inputGainSmoother.setSampleRate(fs);
    this.outputGainSmoother.setSampleRate(fs);
    this.calibrationGainSmoother.setSampleRate(fs);

    const bypassSamples = Math.max(1, Math.round((this.bypassCrossfadeMs * 0.001) * fs));
    this.bypassRampStep = 1.0 / bypassSamples;

    this.telemetryIntervalSamples = Math.max(64, Math.round(fs / this.telemetryRateHz));
  }

  public prepare(sampleRate: number): void {
    const err = validateParameterValue(Phase90ParamId.SAMPLE_RATE, sampleRate);
    if (err) throw new RangeError(err);
    this.sampleRate = sampleRate;
    this.wdf.prepare(sampleRate);
    this.updateSampleRateDerivedState();
    this.snapAllSmoothers();
  }

  public reset(initializeAtDcEquilibrium: boolean = this.wdf.initializeAtDcEquilibrium): void {
    this.wdf.reset(initializeAtDcEquilibrium);
    this.transitionPhase = 0;
    this.transitionSamplesRemaining = 0;
    this.pendingCommit = null;
    this.snapAllSmoothers();
    this.oscVin.fill(0);
    this.oscVout.fill(0);
    this.oscV2.fill(0);
    this.oscWriteIdx = 0;
    this.resetCounters();
  }

  public resetCounters(): void {
    this.rawDspClipCount = 0;
    this.nonFiniteInputCount = 0;
    this.nonFiniteOutputCount = 0;
    this.decayedOutputPeak = 0;
    this.windowInputPeak = 0;
    this.windowInputSqSum = 0;
    this.windowOutputPeak = 0;
    this.windowOutputSqSum = 0;
    this.windowSampleCount = 0;
    this.timingCount = 0;
    this.timingWriteIdx = 0;
    this.timingTotalQuanta = 0;
    this.timingOverBudgetCount = 0;
  }

  public snapAllSmoothers(): void {
    this.speedSmoother.snap();
    this.biasSmoother.snap();
    this.ampSmoother.snap();
    this.dutySmoother.snap();
    this.feedbackAmtSmoother.snap();
    this.inputGainSmoother.snap();
    this.outputGainSmoother.snap();
    this.calibrationGainSmoother.snap();
    this.syncSmoothedValuesToWdf();
  }

  private syncSmoothedValuesToWdf(): void {
    this.wdf.speedHz = this.speedSmoother.current;
    this.wdf.lfoOffset = this.biasSmoother.current;
    this.wdf.lfoAmplitude = this.ampSmoother.current;
    this.wdf.lfoDutyCycle = this.dutySmoother.current;
    this.wdf.feedbackAmount = this.feedbackAmtSmoother.current;
  }

  public getSampleRate(): number {
    return this.sampleRate;
  }

  public isBypassed(): boolean {
    return this.bypassTarget;
  }

  public getBypassMode(): BypassMode {
    return this.bypassMode;
  }

  public getBypassMix(): number {
    return this.bypassMix;
  }

  public setBypass(bypassed: boolean, mode?: BypassMode): void {
    this.bypassTarget = bypassed;
    if (mode !== undefined) {
      this.bypassMode = mode;
    }
  }

  public setBypassMode(mode: BypassMode): void {
    this.bypassMode = mode;
  }

  public setChannelPolicy(policy: AudioChannelPolicy): void {
    this.channelPolicy = policy;
  }

  public setInputCalibration(presetId: InputCalibrationPresetId, immediate: boolean = false): void {
    const preset = getInputCalibrationPreset(presetId);
    this.inputCalibration = preset.id;
    this.calibrationGainSmoother.setTarget(preset.gainScalar, immediate);
  }

  public setTelemetryConfig(opts: {
    telemetryRateHz?: TelemetryRateHz;
    diagnosticsEnabled?: boolean;
    scopeEnabled?: boolean;
  }): void {
    if (opts.telemetryRateHz !== undefined) {
      const err = validateParameterValue(Phase90ParamId.TELEMETRY_RATE_HZ, opts.telemetryRateHz);
      if (err) throw new RangeError(err);
      this.telemetryRateHz = opts.telemetryRateHz;
      this.telemetryIntervalSamples = Math.max(
        64,
        Math.round(this.sampleRate / this.telemetryRateHz)
      );
    }
    if (opts.diagnosticsEnabled !== undefined) {
      this.diagnosticsEnabled = opts.diagnosticsEnabled;
    }
    if (opts.scopeEnabled !== undefined) {
      this.scopeEnabled = opts.scopeEnabled;
    }
    // Only populate per-sample WDF diagnostics when scope or diagnostics are active
    this.wdf.setDiagnosticsEnabled(this.diagnosticsEnabled || this.scopeEnabled);
  }

  /**
   * M3.3 Host-independent parameter update entry point.
   * Continuous params update smoothers (preserving LFO phase).
   * Discrete params schedule an atomic de-click transition unless `immediate = true`.
   */
  public setParameter(
    id: Phase90ParamId,
    value: number,
    immediate: boolean = false
  ): void {
    const err = validateParameterValue(id, value);
    if (err) {
      throw new RangeError(err);
    }

    switch (id) {
      case Phase90ParamId.LFO_RATE_HZ:
        this.speedSmoother.setTarget(value, immediate);
        if (immediate) this.wdf.speedHz = value;
        return;
      case Phase90ParamId.LFO_BIAS_V:
        this.biasSmoother.setTarget(value, immediate);
        if (immediate) this.wdf.lfoOffset = value;
        return;
      case Phase90ParamId.LFO_AMPLITUDE_V:
        this.ampSmoother.setTarget(value, immediate);
        if (immediate) this.wdf.lfoAmplitude = value;
        return;
      case Phase90ParamId.LFO_DUTY_CYCLE:
        this.dutySmoother.setTarget(value, immediate);
        if (immediate) this.wdf.lfoDutyCycle = value;
        return;
      case Phase90ParamId.FEEDBACK_AMOUNT:
        this.feedbackAmtSmoother.setTarget(value, immediate);
        if (immediate) this.wdf.feedbackAmount = value;
        return;
      case Phase90ParamId.INPUT_GAIN:
        this.inputGainSmoother.setTarget(value, immediate);
        return;
      case Phase90ParamId.OUTPUT_GAIN:
        this.outputGainSmoother.setTarget(value, immediate);
        return;

      // Discrete DSP configuration parameters (de-clicked via atomic boundary unless immediate)
      case Phase90ParamId.PROFILE: {
        const prof = idToProfile(value);
        const preset = prof === 'paper_reference' ? PAPER_REFERENCE_PRESET : VINTAGE_MUSICAL_PRESET;
        this.applyPresetAtomic({ ...preset, jfetParams: { ...preset.jfetParams } }, { immediate, preserveLfoPhase: true });
        return;
      }
      case Phase90ParamId.JFET_MODEL:
        this.scheduleDiscreteConfig({ jfetModel: idToJfetModel(value) }, immediate);
        return;
      case Phase90ParamId.ACTIVE_STAGES:
        this.scheduleDiscreteConfig({ activeStages: value }, immediate);
        return;
      case Phase90ParamId.FEEDBACK_ENABLED:
        this.scheduleDiscreteConfig({ feedbackEnabled: value === 1 }, immediate);
        return;
      case Phase90ParamId.LFO_SHAPE:
        this.scheduleDiscreteConfig({ lfoShape: idToLfoShape(value) }, immediate);
        return;
      case Phase90ParamId.JFET_MATCHING_SPREAD:
        this.scheduleDiscreteConfig({ jfetMatchingSpread: value }, immediate);
        return;
      case Phase90ParamId.ANALOG_WARMTH:
        this.scheduleDiscreteConfig({ analogWarmth: value === 1 }, immediate);
        return;
      case Phase90ParamId.OUTPUT_GAIN_MODE:
        this.scheduleDiscreteConfig({ outputGainMode: idToOutputGainMode(value) }, immediate);
        return;
      case Phase90ParamId.EXTRA_DC_BLOCKER:
        this.scheduleDiscreteConfig({ extraDcBlockerEnabled: value === 1 }, immediate);
        return;
      case Phase90ParamId.LFO_FROZEN:
        this.wdf.setLfoFrozen(value === 1);
        return;
      case Phase90ParamId.LFO_FROZEN_PHASE:
        this.wdf.setLfoFrozen(this.wdf.lfoFrozen, value);
        return;

      // Real-time adapter controls
      case Phase90ParamId.BYPASS_ENABLED:
        this.setBypass(value === 1);
        if (immediate) this.bypassMix = value === 1 ? 1.0 : 0.0;
        return;
      case Phase90ParamId.BYPASS_MODE:
        this.bypassMode = idToBypassMode(value);
        return;
      case Phase90ParamId.CHANNEL_POLICY:
        this.channelPolicy = idToChannelPolicy(value);
        return;
      case Phase90ParamId.INPUT_CALIBRATION: {
        const cal = getInputCalibrationByNumericId(value);
        this.setInputCalibration(cal.id, immediate);
        return;
      }

      // Init-only
      case Phase90ParamId.SAMPLE_RATE:
        this.prepare(value);
        return;
      case Phase90ParamId.INIT_AT_DC_EQUILIBRIUM:
        this.wdf.initializeAtDcEquilibrium = value === 1;
        return;

      // Diagnostics
      case Phase90ParamId.TELEMETRY_RATE_HZ:
        this.setTelemetryConfig({ telemetryRateHz: value as TelemetryRateHz });
        return;
      case Phase90ParamId.DIAGNOSTICS_ENABLED:
        this.setTelemetryConfig({ diagnosticsEnabled: value === 1 });
        return;
      case Phase90ParamId.SCOPE_ENABLED:
        this.setTelemetryConfig({ scopeEnabled: value === 1 });
        return;

      default:
        return;
    }
  }

  public getParameter(id: Phase90ParamId): number {
    switch (id) {
      case Phase90ParamId.LFO_RATE_HZ:
        return this.speedSmoother.target;
      case Phase90ParamId.LFO_BIAS_V:
        return this.biasSmoother.target;
      case Phase90ParamId.LFO_AMPLITUDE_V:
        return this.ampSmoother.target;
      case Phase90ParamId.LFO_DUTY_CYCLE:
        return this.dutySmoother.target;
      case Phase90ParamId.FEEDBACK_AMOUNT:
        return this.feedbackAmtSmoother.target;
      case Phase90ParamId.INPUT_GAIN:
        return this.inputGainSmoother.target;
      case Phase90ParamId.OUTPUT_GAIN:
        return this.outputGainSmoother.target;
      case Phase90ParamId.BYPASS_ENABLED:
        return this.bypassTarget ? 1 : 0;
      case Phase90ParamId.BYPASS_MODE:
        return bypassModeToId(this.bypassMode);
      case Phase90ParamId.CHANNEL_POLICY:
        return channelPolicyToId(this.channelPolicy);
      case Phase90ParamId.INPUT_CALIBRATION:
        return getInputCalibrationPreset(this.inputCalibration).numericId;
      case Phase90ParamId.TELEMETRY_RATE_HZ:
        return this.telemetryRateHz;
      case Phase90ParamId.DIAGNOSTICS_ENABLED:
        return this.diagnosticsEnabled ? 1 : 0;
      case Phase90ParamId.SCOPE_ENABLED:
        return this.scopeEnabled ? 1 : 0;
      default:
        return this.wdf.getParameter(id);
    }
  }

  private scheduleDiscreteConfig(patch: WDFPhase90Config, immediate: boolean): void {
    const errors = validateWdfConfigPatch(patch);
    if (errors.length > 0) {
      throw new RangeError(`Invalid discrete config update: ${errors.join('; ')}`);
    }
    if (immediate || this.discreteFadeMs <= 0) {
      this.commitAtomicPatch({ config: patch, preserveLfoPhase: true, resetState: false }, true);
      return;
    }
    this.enqueueDeclickedCommit({
      config: patch,
      preserveLfoPhase: true,
      resetState: false,
    });
  }

  /**
   * M3.4 Atomic Preset Application:
   * Validates ALL fields before mutating ANY parameter. If any field is invalid,
   * throws RangeError with zero state mutation.
   * Preserves LFO phase by default unless `resetState: true` or `preserveLfoPhase: false`.
   */
  public applyPresetAtomic(
    config: WDFPhase90Config,
    options: { preserveLfoPhase?: boolean; resetState?: boolean; immediate?: boolean } = {}
  ): void {
    const errors = validateWdfConfigPatch(config);
    if (errors.length > 0) {
      throw new RangeError(`Atomic preset rejected (no state mutated): ${errors.join('; ')}`);
    }

    const preserveLfoPhase = options.preserveLfoPhase ?? !options.resetState;
    const resetState = options.resetState ?? false;
    const immediate = options.immediate ?? false;

    const commit: PendingAtomicCommit = {
      config: {
        ...config,
        jfetParams: config.jfetParams ? { ...config.jfetParams } : undefined,
      },
      preserveLfoPhase,
      resetState,
    };

    if (immediate || this.discreteFadeMs <= 0) {
      this.commitAtomicPatch(commit, true);
      return;
    }

    this.enqueueDeclickedCommit(commit);
  }

  private enqueueDeclickedCommit(commit: PendingAtomicCommit): void {
    if (this.pendingCommit) {
      // Merge atomically into the already-queued commit
      this.pendingCommit = {
        config: {
          ...this.pendingCommit.config,
          ...commit.config,
          jfetParams: commit.config.jfetParams ?? this.pendingCommit.config.jfetParams,
        },
        preserveLfoPhase: commit.preserveLfoPhase,
        resetState: this.pendingCommit.resetState || commit.resetState,
      };
    } else {
      this.pendingCommit = commit;
    }

    if (this.transitionPhase === 0) {
      const fadeSamples = Math.max(1, Math.round((this.discreteFadeMs * 0.001) * this.sampleRate));
      this.transitionTotalSamples = fadeSamples;
      this.transitionSamplesRemaining = fadeSamples;
      this.transitionPhase = 1; // fade-out to zero gain before committing
    }
  }

  private commitAtomicPatch(commit: PendingAtomicCommit, snapSmoothers: boolean): void {
    const prevPhase = this.wdf.getLfoPhase();
    const { config } = commit;

    // Extract continuous targets so they either snap (on zero-gain boundary) or smooth cleanly
    if (config.speedHz !== undefined) this.speedSmoother.setTarget(config.speedHz, snapSmoothers);
    if (config.lfoOffset !== undefined) this.biasSmoother.setTarget(config.lfoOffset, snapSmoothers);
    if (config.lfoAmplitude !== undefined) this.ampSmoother.setTarget(config.lfoAmplitude, snapSmoothers);
    if (config.lfoDutyCycle !== undefined) this.dutySmoother.setTarget(config.lfoDutyCycle, snapSmoothers);
    if (config.feedbackAmount !== undefined) {
      this.feedbackAmtSmoother.setTarget(config.feedbackAmount, snapSmoothers);
    }

    this.wdf.setParameters(config);

    if (commit.resetState) {
      this.wdf.reset(this.wdf.initializeAtDcEquilibrium);
    }
    if (commit.preserveLfoPhase && !commit.resetState) {
      this.wdf.setLfoPhase(prevPhase);
    }
    this.wdf.setDiagnosticsEnabled(this.diagnosticsEnabled || this.scopeEnabled);
  }

  private isFastPathBitIdentical(): boolean {
    return (
      this.transitionPhase === 0 &&
      this.pendingCommit === null &&
      !this.bypassTarget &&
      this.bypassMix === 0.0 &&
      this.speedSmoother.isSettled() &&
      this.biasSmoother.isSettled() &&
      this.ampSmoother.isSettled() &&
      this.dutySmoother.isSettled() &&
      this.feedbackAmtSmoother.isSettled() &&
      this.inputGainSmoother.isSettled() &&
      this.outputGainSmoother.isSettled() &&
      this.calibrationGainSmoother.isSettled() &&
      this.inputGainSmoother.current === 1.0 &&
      this.outputGainSmoother.current === 1.0 &&
      this.calibrationGainSmoother.current === 1.0
    );
  }

  /**
   * Process one sample through the real-time adapter (returns sanitized finite output).
   */
  private processSingleSample(rawInput: number): number {
    // 1. Input sanitization (M3.2 / M3.11)
    let x = rawInput;
    if (!Number.isFinite(x)) {
      this.nonFiniteInputCount++;
      x = 0.0;
    }

    // 2. Step continuous smoothers when active
    if (!this.speedSmoother.isSettled()) this.wdf.speedHz = this.speedSmoother.step();
    if (!this.biasSmoother.isSettled()) this.wdf.lfoOffset = this.biasSmoother.step();
    if (!this.ampSmoother.isSettled()) this.wdf.lfoAmplitude = this.ampSmoother.step();
    if (!this.dutySmoother.isSettled()) this.wdf.lfoDutyCycle = this.dutySmoother.step();
    if (!this.feedbackAmtSmoother.isSettled()) {
      this.wdf.feedbackAmount = this.feedbackAmtSmoother.step();
    }

    const inGain = this.inputGainSmoother.isSettled()
      ? this.inputGainSmoother.current
      : this.inputGainSmoother.step();
    const calGain = this.calibrationGainSmoother.isSettled()
      ? this.calibrationGainSmoother.current
      : this.calibrationGainSmoother.step();
    const outGain = this.outputGainSmoother.isSettled()
      ? this.outputGainSmoother.current
      : this.outputGainSmoother.step();

    // Avoid redundant unity multiplications to preserve exact IEEE-754 identity
    const scaledIn = inGain === 1.0 && calGain === 1.0 ? x : x * inGain * calGain;

    // 3. Step bypass crossfade ramp (M3.4)
    const targetMix = this.bypassTarget ? 1.0 : 0.0;
    if (this.bypassMix !== targetMix) {
      if (this.bypassMix < targetMix) {
        this.bypassMix = Math.min(targetMix, this.bypassMix + this.bypassRampStep);
      } else {
        this.bypassMix = Math.max(targetMix, this.bypassMix - this.bypassRampStep);
      }
    }

    // 4. Discrete transition fade envelope (M3.3 / M3.4)
    let transitionGain = 1.0;
    if (this.transitionPhase === 1) {
      this.transitionSamplesRemaining--;
      transitionGain = this.transitionSamplesRemaining / this.transitionTotalSamples;
      if (this.transitionSamplesRemaining <= 0) {
        if (this.pendingCommit) {
          this.commitAtomicPatch(this.pendingCommit, true);
          this.pendingCommit = null;
        }
        this.transitionPhase = 2;
        this.transitionSamplesRemaining = this.transitionTotalSamples;
        transitionGain = 0.0;
      }
    } else if (this.transitionPhase === 2) {
      this.transitionSamplesRemaining--;
      transitionGain = 1.0 - this.transitionSamplesRemaining / this.transitionTotalSamples;
      if (this.transitionSamplesRemaining <= 0) {
        this.transitionPhase = 0;
        transitionGain = 1.0;
      }
    }

    // 5. Execute WDF core (respecting stateful vs cpu_saving bypass)
    const skipWdf = this.bypassMix === 1.0 && this.bypassMode === 'cpu_saving';
    let wet = 0.0;
    if (!skipWdf) {
      wet = this.wdf.processSample(scaledIn);
      if (!Number.isFinite(wet)) {
        this.nonFiniteOutputCount++;
        this.wdf.reset(this.wdf.initializeAtDcEquilibrium);
        wet = 0.0;
      }
    }

    const wetTrimmed =
      transitionGain === 1.0 && outGain === 1.0 ? wet : wet * transitionGain * outGain;

    let y: number;
    if (this.bypassMix === 0.0) {
      y = wetTrimmed;
    } else if (this.bypassMix === 1.0) {
      y = x;
    } else {
      // Smooth equal-gain linear crossfade between wet and dry
      y = wetTrimmed * (1.0 - this.bypassMix) + x * this.bypassMix;
    }

    // 6. Telemetry level accumulation & scope ring write (zero allocations)
    const absIn = Math.abs(scaledIn);
    if (absIn > this.windowInputPeak) this.windowInputPeak = absIn;
    this.windowInputSqSum += scaledIn * scaledIn;

    const absOut = Math.abs(y);
    if (absOut > this.windowOutputPeak) this.windowOutputPeak = absOut;
    if (absOut > this.decayedOutputPeak) this.decayedOutputPeak = absOut;
    if (absOut > 1.0) this.rawDspClipCount++;
    this.windowOutputSqSum += y * y;
    this.windowSampleCount++;

    if (this.scopeEnabled) {
      const idx = this.oscWriteIdx;
      this.oscVin[idx] = scaledIn;
      this.oscVout[idx] = y;
      this.oscV2[idx] = skipWdf ? scaledIn : this.wdf.lastDiagnostics.v2Relative;
      this.oscWriteIdx = (idx + 1) & (SCOPE_RING_SIZE - 1);
    }

    return y;
  }

  /**
   * Monomorphic Float64Array block processing (for high-precision Node equivalence tests
   * and offline-vs-realtime verification).
   */
  public processBlockF64(input: Float64Array, output: Float64Array): boolean {
    const len = input.length;
    if (output.length !== len) {
      throw new RangeError(
        `RealtimePhase90Adapter.processBlockF64 length mismatch: ${len} vs ${output.length}`
      );
    }
    this.lastQuantumSize = len;
    this.decayedOutputPeak *= 0.94;

    if (this.isFastPathBitIdentical()) {
      for (let i = 0; i < len; i++) {
        let x = input[i];
        if (!Number.isFinite(x)) {
          this.nonFiniteInputCount++;
          x = 0.0;
        }
        let y = this.wdf.processSample(x);
        if (!Number.isFinite(y)) {
          this.nonFiniteOutputCount++;
          this.wdf.reset(this.wdf.initializeAtDcEquilibrium);
          y = 0.0;
        }
        output[i] = y;

        const absIn = Math.abs(x);
        if (absIn > this.windowInputPeak) this.windowInputPeak = absIn;
        this.windowInputSqSum += x * x;

        const absOut = Math.abs(y);
        if (absOut > this.windowOutputPeak) this.windowOutputPeak = absOut;
        if (absOut > this.decayedOutputPeak) this.decayedOutputPeak = absOut;
        if (absOut > 1.0) this.rawDspClipCount++;
        this.windowOutputSqSum += y * y;
        this.windowSampleCount++;

        if (this.scopeEnabled) {
          const idx = this.oscWriteIdx;
          this.oscVin[idx] = x;
          this.oscVout[idx] = y;
          this.oscV2[idx] = this.wdf.lastDiagnostics.v2Relative;
          this.oscWriteIdx = (idx + 1) & (SCOPE_RING_SIZE - 1);
        }
      }
    } else {
      for (let i = 0; i < len; i++) {
        output[i] = this.processSingleSample(input[i]);
      }
    }

    this.framesProcessed += len;
    this.samplesSinceTelemetry += len;
    if (this.samplesSinceTelemetry >= this.telemetryIntervalSamples) {
      this.samplesSinceTelemetry = 0;
      return true;
    }
    return false;
  }

  /**
   * Real-time AudioWorklet / Web Audio render quantum processor supporting:
   *   - Arbitrary render quantum sizes (e.g., 32, 64, 128, 256, 512, 1024)
   *   - Disconnected or empty inputs (treated cleanly as silence)
   *   - Explicit mono / stereo downmix channel policy (M3.5)
   *   - Dual-mono replication to stereo outputs so mono authentic effect plays centered
   *
   * Returns `true` when the bounded telemetry cadence interval has elapsed.
   */
  public processAudioChannels(
    inputChannels: ReadonlyArray<Float32Array> | null | undefined,
    outputChannels: ReadonlyArray<Float32Array>,
    elapsedMs?: number
  ): boolean {
    if (!outputChannels || outputChannels.length === 0) {
      return false;
    }
    const out0 = outputChannels[0];
    const len = out0.length;
    if (len === 0) return false;

    this.lastQuantumSize = len;
    this.decayedOutputPeak *= 0.94;

    const in0 = inputChannels && inputChannels.length > 0 ? inputChannels[0] : null;
    const in1 = inputChannels && inputChannels.length > 1 ? inputChannels[1] : null;
    const useStereoAvg =
      this.channelPolicy === 'stereo_downmix_avg' && in0 !== null && in1 !== null;

    for (let i = 0; i < len; i++) {
      let x = 0.0;
      if (useStereoAvg) {
        x = 0.5 * (in0![i] + in1![i]);
      } else if (in0 !== null) {
        x = in0[i];
      }
      out0[i] = this.processSingleSample(x);
    }

    // Replicate authentic mono output to any additional output channels (dual-mono)
    for (let ch = 1; ch < outputChannels.length; ch++) {
      outputChannels[ch].set(out0);
    }

    if (elapsedMs !== undefined && Number.isFinite(elapsedMs) && elapsedMs >= 0) {
      this.recordQuantumTiming(elapsedMs, len);
    }

    this.framesProcessed += len;
    this.samplesSinceTelemetry += len;
    if (this.samplesSinceTelemetry >= this.telemetryIntervalSamples) {
      this.samplesSinceTelemetry = 0;
      return true;
    }
    return false;
  }

  public recordQuantumTiming(elapsedMs: number, quantumSize: number = this.lastQuantumSize): void {
    this.timingEverAvailable = true;
    this.timingHistoryMs[this.timingWriteIdx] = elapsedMs;
    this.timingWriteIdx = (this.timingWriteIdx + 1) & (TIMING_HISTORY_SIZE - 1);
    if (this.timingCount < TIMING_HISTORY_SIZE) {
      this.timingCount++;
    }
    this.timingTotalQuanta++;
    const budgetMs = (quantumSize / this.sampleRate) * 1000.0;
    if (elapsedMs > budgetMs) {
      this.timingOverBudgetCount++;
    }
  }

  public incrementErrorCount(): number {
    this.processorErrorCount++;
    return this.processorErrorCount;
  }

  public getTimingStats(): WorkletTimingStats {
    const budgetMs = (this.lastQuantumSize / this.sampleRate) * 1000.0;
    if (!this.timingEverAvailable || this.timingCount === 0) {
      return {
        timingAvailable: false,
        quantaMeasured: 0,
        lastQuantumSize: this.lastQuantumSize,
        quantumBudgetMs: budgetMs,
        avgMs: 0,
        medianMs: 0,
        p95Ms: 0,
        p99Ms: 0,
        maxMs: 0,
        budgetUtilizationPct: 0,
        quantaOverBudget: 0,
      };
    }

    const n = this.timingCount;
    let sum = 0;
    let maxVal = 0;
    for (let i = 0; i < n; i++) {
      const v = this.timingHistoryMs[i];
      this.timingSortScratch[i] = v;
      sum += v;
      if (v > maxVal) maxVal = v;
    }
    // Sort active slice in-place without allocating a new array
    const activeSlice = this.timingSortScratch.subarray(0, n);
    activeSlice.sort();

    const avgMs = sum / n;
    const medianMs = activeSlice[Math.floor(n * 0.5)];
    const p95Ms = activeSlice[Math.min(n - 1, Math.floor(n * 0.95))];
    const p99Ms = activeSlice[Math.min(n - 1, Math.floor(n * 0.99))];

    return {
      timingAvailable: true,
      quantaMeasured: this.timingTotalQuanta,
      lastQuantumSize: this.lastQuantumSize,
      quantumBudgetMs: budgetMs,
      avgMs,
      medianMs,
      p95Ms,
      p99Ms,
      maxMs: maxVal,
      budgetUtilizationPct: budgetMs > 0 ? (avgMs / budgetMs) * 100.0 : 0,
      quantaOverBudget: this.timingOverBudgetCount,
    };
  }

  /**
   * Builds a bounded telemetry snapshot (called only at 10/20/30 Hz, NEVER per sample).
   */
  public buildTelemetrySnapshot(): RealtimeTelemetrySnapshot {
    this.telemetrySequence++;
    const n = Math.max(1, this.windowSampleCount);
    const inputRms = Math.sqrt(this.windowInputSqSum / n);
    const outputRms = Math.sqrt(this.windowOutputSqSum / n);
    const inputPeak = this.windowInputPeak;
    const outputPeak = Math.max(this.windowOutputPeak, this.decayedOutputPeak);

    // Reset window accumulators for next bounded interval
    this.windowInputPeak = 0;
    this.windowInputSqSum = 0;
    this.windowOutputPeak = 0;
    this.windowOutputSqSum = 0;
    this.windowSampleCount = 0;

    const diag = this.wdf.lastDiagnostics;
    const r0 = diag.rJfet[0] || 2225;
    const r1 = diag.rJfet[1] || r0;
    const r2 = diag.rJfet[2] || r0;
    const r3 = diag.rJfet[3] || r0;

    const b0 = diag.breakFreqs[0] || 1663;
    const b1 = diag.breakFreqs[1] || b0;
    const b2 = diag.breakFreqs[2] || b0;
    const b3 = diag.breakFreqs[3] || b0;
    const meanBreakHz = 0.25 * (b0 + b1 + b2 + b3);

    const status = this.wdf.getProfileStatus();
    const cal = getInputCalibrationPreset(this.inputCalibration);

    return {
      protocolVersion: WORKLET_PROTOCOL_VERSION,
      sequence: this.telemetrySequence,
      sampleRate: this.sampleRate,
      renderQuantumSize: this.lastQuantumSize,
      framesProcessed: this.framesProcessed,

      inputPeakAbs: inputPeak,
      inputRms,
      outputPeakAbs: outputPeak,
      outputRms,
      rawDspClipCount: this.rawDspClipCount,
      isClippingRawDsp: outputPeak > 1.0,
      nonFiniteInputCount: this.nonFiniteInputCount,
      nonFiniteOutputCount: this.nonFiniteOutputCount,

      profile: this.wdf.profile,
      effectiveProfile: status.effectiveProfile,
      jfetModel: this.wdf.jfetModel,
      lfoShape: this.wdf.lfoShape,
      outputGainMode: this.wdf.outputGainMode,
      activeStages: this.wdf.activeStages,
      feedbackEnabled: this.wdf.feedbackEnabled,
      feedbackAmount: this.wdf.feedbackAmount,
      speedHz: this.wdf.speedHz,
      lfoPhase: this.wdf.getLfoPhase(),
      vLfo: diag.vLfo,
      vgs: diag.vgs,
      v1Absolute: diag.v1Absolute,
      v2Absolute: diag.v2Absolute,
      v2Relative: diag.v2Relative,
      rJfet: [r0, r1, r2, r3],
      gJfet: [1.0 / r0, 1.0 / r1, 1.0 / r2, 1.0 / r3],
      vds: [diag.vds[0] || 0, diag.vds[1] || 0, diag.vds[2] || 0, diag.vds[3] || 0],
      breakFreqsHz: [b0, b1, b2, b3],
      estimatedNotchLowHz: meanBreakHz * SQRT2_MINUS_1,
      estimatedNotchHighHz: meanBreakHz * SQRT2_PLUS_1,

      isBypassed: this.bypassTarget,
      bypassMode: this.bypassMode,
      bypassMix: this.bypassMix,
      channelPolicy: this.channelPolicy,
      inputCalibration: this.inputCalibration,
      inputCalibrationGain: cal.gainScalar,
      inDiscreteTransition: this.transitionPhase !== 0,
      telemetryRateHz: this.telemetryRateHz,
      diagnosticsEnabled: this.diagnosticsEnabled,
      scopeEnabled: this.scopeEnabled,
      processorErrorCount: this.processorErrorCount,
      timing: this.getTimingStats(),
    };
  }

  /**
   * Copies chronological oscilloscope ring buffers into preallocated scratch buffers.
   */
  public buildScopeSnapshot(): ScopeSnapshot {
    const start = this.oscWriteIdx;
    const tailLen = SCOPE_RING_SIZE - start;
    this.scopeCopyVin.set(this.oscVin.subarray(start), 0);
    this.scopeCopyVin.set(this.oscVin.subarray(0, start), tailLen);

    this.scopeCopyVout.set(this.oscVout.subarray(start), 0);
    this.scopeCopyVout.set(this.oscVout.subarray(0, start), tailLen);

    this.scopeCopyV2.set(this.oscV2.subarray(start), 0);
    this.scopeCopyV2.set(this.oscV2.subarray(0, start), tailLen);

    return {
      sequence: this.telemetrySequence,
      sampleRate: this.sampleRate,
      length: SCOPE_RING_SIZE,
      vin: this.scopeCopyVin,
      vout: this.scopeCopyVout,
      v2: this.scopeCopyV2,
    };
  }
}
