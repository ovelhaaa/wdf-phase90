/**
 * M3.3 / M3.5 / M3.10 Host-Independent Real-Time Parameter Contract
 *
 * Platform-independent, versioned parameter schema shared across:
 *   - Core DSP engine (`MXRPhase90WDF` M3.10 numeric parameter interface)
 *   - Real-time adapter (`RealtimePhase90Adapter`)
 *   - Web Audio `AudioWorkletProcessor` & `MessagePort` protocol
 *   - Future native C++ / geatsc / embedded / audio plugin hosts (M4+)
 *
 * Strictly separates:
 *   1. Continuous real-time parameters (smoothed sample-rate-independently)
 *   2. Discrete configuration parameters (applied atomically with de-click boundary)
 *   3. Initialization-only parameters (sample rate, DC equilibrium policy)
 *   4. Diagnostic & monitoring options (excluded from canonical DSP state)
 */

import type {
  JfetModelType,
  LfoShapeType,
  ModelingProfile,
  OutputGainMode,
  WDFPhase90Config,
} from '../dsp/wdfPhase90';

export const PARAMETER_CONTRACT_VERSION = '3.0.0' as const;

export type ParameterCategory =
  | 'continuous_rt'
  | 'discrete_config'
  | 'init_only'
  | 'diagnostic_monitoring';

export type BypassMode = 'stateful' | 'cpu_saving';

export type AudioChannelPolicy =
  | 'mono_reference'
  | 'stereo_downmix_avg'
  | 'stereo_left_only';

export type InputCalibrationPresetId =
  | 'unity_1v_fs'
  | 'guitar_pickup_minus12db'
  | 'bass_active_minus6db'
  | 'line_synth_0db'
  | 'hot_humbucker_minus15db';

export type TelemetryRateHz = 10 | 20 | 30;

export enum Phase90ParamId {
  // ---- 1. Continuous real-time parameters ----
  LFO_RATE_HZ = 0,
  LFO_BIAS_V = 1,
  LFO_AMPLITUDE_V = 2,
  LFO_DUTY_CYCLE = 3,
  FEEDBACK_AMOUNT = 4,
  INPUT_GAIN = 5,
  OUTPUT_GAIN = 6,

  // ---- 2. Discrete configuration parameters ----
  PROFILE = 10,
  JFET_MODEL = 11,
  ACTIVE_STAGES = 12,
  FEEDBACK_ENABLED = 13,
  LFO_SHAPE = 14,
  JFET_MATCHING_SPREAD = 15,
  ANALOG_WARMTH = 16,
  OUTPUT_GAIN_MODE = 17,
  BYPASS_ENABLED = 18,
  BYPASS_MODE = 19,
  CHANNEL_POLICY = 20,
  INPUT_CALIBRATION = 21,
  EXTRA_DC_BLOCKER = 22,
  LFO_FROZEN = 23,
  LFO_FROZEN_PHASE = 24,

  // ---- 3. Initialization-only parameters ----
  SAMPLE_RATE = 30,
  INIT_AT_DC_EQUILIBRIUM = 31,

  // ---- 4. Diagnostic & monitoring options ----
  TELEMETRY_RATE_HZ = 40,
  DIAGNOSTICS_ENABLED = 41,
  SCOPE_ENABLED = 42,
  MONITORING_MODE = 43,
  ANALYSIS_ATTENUATION_DB = 44,
}

export interface ParameterDescriptor {
  id: Phase90ParamId;
  key: string;
  label: string;
  category: ParameterCategory;
  units: string;
  min: number;
  max: number;
  defaultValue: number;
  isInteger: boolean;
  /** Sample-rate-independent 1-pole smoothing time constant in ms (0 = discrete/instant) */
  smoothingTimeMs: number;
  description: string;
}

export const PARAMETER_DESCRIPTORS: ReadonlyArray<ParameterDescriptor> = [
  {
    id: Phase90ParamId.LFO_RATE_HZ,
    key: 'speedHz',
    label: 'LFO Rate',
    category: 'continuous_rt',
    units: 'Hz',
    min: 0.0,
    max: 50.0,
    defaultValue: 2.0,
    isInteger: false,
    smoothingTimeMs: 30,
    description: 'LFO triangle/curved oscillator frequency (preserves phase continuity while sweeping).',
  },
  {
    id: Phase90ParamId.LFO_BIAS_V,
    key: 'lfoOffset',
    label: 'LFO Bias Voltage',
    category: 'continuous_rt',
    units: 'V',
    min: 2.0,
    max: 4.5,
    defaultValue: 3.25,
    isInteger: false,
    smoothingTimeMs: 30,
    description: 'DC center voltage of the LFO feeding the JFET gates (Vgs = VLFO - 5.1 V).',
  },
  {
    id: Phase90ParamId.LFO_AMPLITUDE_V,
    key: 'lfoAmplitude',
    label: 'LFO Depth Amplitude',
    category: 'continuous_rt',
    units: 'V',
    min: 0.0,
    max: 1.0,
    defaultValue: 0.15,
    isInteger: false,
    smoothingTimeMs: 30,
    description: 'Peak modulation swing around lfoOffset (canonical DAFx-24 = 0.15 V).',
  },
  {
    id: Phase90ParamId.LFO_DUTY_CYCLE,
    key: 'lfoDutyCycle',
    label: 'LFO Triangle Duty Cycle',
    category: 'continuous_rt',
    units: 'ratio',
    min: 0.05,
    max: 0.95,
    defaultValue: 0.65,
    isInteger: false,
    smoothingTimeMs: 30,
    description: 'Rising fraction of the asymmetric triangle LFO (canonical DAFx-24 = 0.65).',
  },
  {
    id: Phase90ParamId.FEEDBACK_AMOUNT,
    key: 'feedbackAmount',
    label: 'Feedback Resonance Amount',
    category: 'continuous_rt',
    units: 'ratio',
    min: 0.0,
    max: 0.95,
    defaultValue: 0.22,
    isInteger: false,
    smoothingTimeMs: 30,
    description: 'AC-coupled Block-Logo style feedback scalar (musical approximation; disabled in paper_reference).',
  },
  {
    id: Phase90ParamId.INPUT_GAIN,
    key: 'inputGain',
    label: 'Real-Time Input Gain',
    category: 'continuous_rt',
    units: 'linear',
    min: 0.0,
    max: 4.0,
    defaultValue: 1.0,
    isInteger: false,
    smoothingTimeMs: 10,
    description: 'Host real-time input drive gain applied before WDF Stage 1 (excluded from canonical offline renders).',
  },
  {
    id: Phase90ParamId.OUTPUT_GAIN,
    key: 'outputGain',
    label: 'Real-Time Output Gain',
    category: 'continuous_rt',
    units: 'linear',
    min: 0.0,
    max: 4.0,
    defaultValue: 1.0,
    isInteger: false,
    smoothingTimeMs: 10,
    description: 'Host real-time output trim gain applied after WDF Stage 3.',
  },
  {
    id: Phase90ParamId.PROFILE,
    key: 'profile',
    label: 'Modeling Profile',
    category: 'discrete_config',
    units: 'enum',
    min: 0,
    max: 1,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: '0 = paper_reference (DAFx-24 canonical), 1 = vintage_musical.',
  },
  {
    id: Phase90ParamId.JFET_MODEL,
    key: 'jfetModel',
    label: 'JFET Nonlinear Model',
    category: 'discrete_config',
    units: 'enum',
    min: 0,
    max: 1,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: '0 = paper_reference (2N5952 Shichman-Hodges), 1 = smooth_musical (softplus).',
  },
  {
    id: Phase90ParamId.ACTIVE_STAGES,
    key: 'activeStages',
    label: 'Active All-Pass Stages',
    category: 'discrete_config',
    units: 'stages',
    min: 1,
    max: 4,
    defaultValue: 4,
    isInteger: true,
    smoothingTimeMs: 0,
    description: 'Number of active Stage-2 all-pass units (1..4; canonical MXR Phase 90 = 4).',
  },
  {
    id: Phase90ParamId.FEEDBACK_ENABLED,
    key: 'feedbackEnabled',
    label: 'Feedback Switch',
    category: 'discrete_config',
    units: 'bool',
    min: 0,
    max: 1,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: '0 = Script-Logo (no feedback, DAFx-24 canonical), 1 = Block-Logo feedback enabled.',
  },
  {
    id: Phase90ParamId.LFO_SHAPE,
    key: 'lfoShape',
    label: 'LFO Waveform Shape',
    category: 'discrete_config',
    units: 'enum',
    min: 0,
    max: 1,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: '0 = pure_triangle (DAFx-24), 1 = curved_analog (DAFx-14 RC-filtered triangle).',
  },
  {
    id: Phase90ParamId.JFET_MATCHING_SPREAD,
    key: 'jfetMatchingSpread',
    label: 'JFET Quad Matching Spread',
    category: 'discrete_config',
    units: 'ratio',
    min: 0.0,
    max: 0.25,
    defaultValue: 0.0,
    isInteger: false,
    smoothingTimeMs: 0,
    description: 'Per-stage Vp/IS0 tolerance mismatch (0.0 in paper_reference).',
  },
  {
    id: Phase90ParamId.ANALOG_WARMTH,
    key: 'analogWarmth',
    label: 'Analog Output Soft Clipping',
    category: 'discrete_config',
    units: 'bool',
    min: 0,
    max: 1,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: 'Optional musical soft saturation above 1.2 V (disabled in paper_reference).',
  },
  {
    id: Phase90ParamId.OUTPUT_GAIN_MODE,
    key: 'outputGainMode',
    label: 'Stage-3 Output Gain Convention',
    category: 'discrete_config',
    units: 'enum',
    min: 0,
    max: 3,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: '0 = stage3_analytical (365/56), 1 = unity_total, 2 = raw, 3 = authors_mkup12.',
  },
  {
    id: Phase90ParamId.BYPASS_ENABLED,
    key: 'bypassEnabled',
    label: 'Effect Bypass',
    category: 'discrete_config',
    units: 'bool',
    min: 0,
    max: 1,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: '0 = engaged, 1 = bypassed (smooth click-resistant crossfade).',
  },
  {
    id: Phase90ParamId.BYPASS_MODE,
    key: 'bypassMode',
    label: 'Bypass Execution Mode',
    category: 'discrete_config',
    units: 'enum',
    min: 0,
    max: 1,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: '0 = stateful (keeps WDF & LFO running for phase continuity), 1 = cpu_saving (suspends WDF when bypassed).',
  },
  {
    id: Phase90ParamId.CHANNEL_POLICY,
    key: 'channelPolicy',
    label: 'Audio Channel Policy',
    category: 'discrete_config',
    units: 'enum',
    min: 0,
    max: 2,
    defaultValue: 1,
    isInteger: true,
    smoothingTimeMs: 0,
    description: '0 = mono_reference (ch0), 1 = stereo_downmix_avg ((L+R)/2 -> dual-mono out), 2 = stereo_left_only.',
  },
  {
    id: Phase90ParamId.INPUT_CALIBRATION,
    key: 'inputCalibration',
    label: 'Input Voltage Calibration Preset',
    category: 'discrete_config',
    units: 'enum',
    min: 0,
    max: 4,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: 'Maps digital full-scale (dBFS) to physical WDF circuit volts (excluded from canonical offline validation).',
  },
  {
    id: Phase90ParamId.EXTRA_DC_BLOCKER,
    key: 'extraDcBlockerEnabled',
    label: 'Extra 22 Hz DC Blocker',
    category: 'discrete_config',
    units: 'bool',
    min: 0,
    max: 1,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: 'Optional extra HPF (disabled by default because Stage 3 C3 blocks DC natively).',
  },
  {
    id: Phase90ParamId.LFO_FROZEN,
    key: 'lfoFrozen',
    label: 'Freeze LFO Phase',
    category: 'discrete_config',
    units: 'bool',
    min: 0,
    max: 1,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: 'Freezes LFO at lfoFrozenPhase for deterministic static frequency-response inspection.',
  },
  {
    id: Phase90ParamId.LFO_FROZEN_PHASE,
    key: 'lfoFrozenPhase',
    label: 'Frozen LFO Phase',
    category: 'discrete_config',
    units: 'cycles',
    min: 0.0,
    max: 0.999999,
    defaultValue: 0.325,
    isInteger: false,
    smoothingTimeMs: 0,
    description: 'Normalized LFO phase [0, 1) used when lfoFrozen = 1.',
  },
  {
    id: Phase90ParamId.SAMPLE_RATE,
    key: 'sampleRate',
    label: 'Sample Rate',
    category: 'init_only',
    units: 'Hz',
    min: 8000,
    max: 384000,
    defaultValue: 44100,
    isInteger: false,
    smoothingTimeMs: 0,
    description: 'Host DSP sample rate; changing recomputes WDF scattering matrices.',
  },
  {
    id: Phase90ParamId.INIT_AT_DC_EQUILIBRIUM,
    key: 'initializeAtDcEquilibrium',
    label: 'Initialize At DC Equilibrium',
    category: 'init_only',
    units: 'bool',
    min: 0,
    max: 1,
    defaultValue: 1,
    isInteger: true,
    smoothingTimeMs: 0,
    description: '1 = initialize C1/C3 at physical 5.1 V DC equilibrium, 0 = cold 0 V start.',
  },
  {
    id: Phase90ParamId.TELEMETRY_RATE_HZ,
    key: 'telemetryRateHz',
    label: 'Telemetry Publish Rate',
    category: 'diagnostic_monitoring',
    units: 'Hz',
    min: 10,
    max: 30,
    defaultValue: 20,
    isInteger: true,
    smoothingTimeMs: 0,
    description: 'Bounded telemetry publication rate from AudioWorklet (10, 20, or 30 Hz).',
  },
  {
    id: Phase90ParamId.DIAGNOSTICS_ENABLED,
    key: 'diagnosticsEnabled',
    label: 'DSP Node Diagnostics',
    category: 'diagnostic_monitoring',
    units: 'bool',
    min: 0,
    max: 1,
    defaultValue: 1,
    isInteger: true,
    smoothingTimeMs: 0,
    description: 'Enables/disables per-stage diagnostic telemetry updates (reduce overhead when diagnostic tabs are closed).',
  },
  {
    id: Phase90ParamId.SCOPE_ENABLED,
    key: 'scopeEnabled',
    label: 'Oscilloscope Capture',
    category: 'diagnostic_monitoring',
    units: 'bool',
    min: 0,
    max: 1,
    defaultValue: 1,
    isInteger: true,
    smoothingTimeMs: 0,
    description: 'Enables/disables oscilloscope ring buffer snapshots from the AudioWorklet.',
  },
  {
    id: Phase90ParamId.MONITORING_MODE,
    key: 'monitoringMode',
    label: 'Monitoring Path Mode',
    category: 'diagnostic_monitoring',
    units: 'enum',
    min: 0,
    max: 1,
    defaultValue: 0,
    isInteger: true,
    smoothingTimeMs: 0,
    description: '0 = listening (monitoring dynamics protection active), 1 = analysis (raw DSP path + safe attenuation).',
  },
  {
    id: Phase90ParamId.ANALYSIS_ATTENUATION_DB,
    key: 'analysisAttenuationDb',
    label: 'Analysis Monitoring Attenuation',
    category: 'diagnostic_monitoring',
    units: 'dB',
    min: -24.0,
    max: 0.0,
    defaultValue: -6.0,
    isInteger: false,
    smoothingTimeMs: 0,
    description: 'Fixed monitoring attenuation applied only in Analysis mode to prevent sudden loudness jumps.',
  },
];

export const PARAMETER_DESCRIPTOR_BY_ID: ReadonlyMap<Phase90ParamId, ParameterDescriptor> = new Map(
  PARAMETER_DESCRIPTORS.map((d) => [d.id, d])
);

// ---------------------------------------------------------------------------
// M3.5 Explicit Audio Signal Calibration & Channel Policy Tables
// ---------------------------------------------------------------------------

export interface InputCalibrationPreset {
  id: InputCalibrationPresetId;
  numericId: number;
  label: string;
  gainScalar: number;
  gainDb: number;
  voltsAtZeroDbfs: number;
  description: string;
  canonicalOfflineEquivalent: boolean;
}

export const INPUT_CALIBRATION_PRESETS: ReadonlyArray<InputCalibrationPreset> = [
  {
    id: 'unity_1v_fs',
    numericId: 0,
    label: 'Unity Reference (0 dBFS = 1.0 V)',
    gainScalar: 1.0,
    gainDb: 0.0,
    voltsAtZeroDbfs: 1.0,
    description: 'Direct 1.0 FS = 1.0 V peak mapping used in DAFx-24 canonical offline validation.',
    canonicalOfflineEquivalent: true,
  },
  {
    id: 'guitar_pickup_minus12db',
    numericId: 1,
    label: 'Single-Coil Guitar (-12 dB / 0.25 Vpk)',
    gainScalar: Math.pow(10, -12 / 20),
    gainDb: -12.0,
    voltsAtZeroDbfs: Math.pow(10, -12 / 20),
    description: 'Scales a normalized 0 dBFS DI track down to typical ~250 mV peak passive single-coil pickup level.',
    canonicalOfflineEquivalent: false,
  },
  {
    id: 'hot_humbucker_minus15db',
    numericId: 4,
    label: 'Low-Headroom Vintage Clean (-15 dB / 0.18 Vpk)',
    gainScalar: Math.pow(10, -15 / 20),
    gainDb: -15.0,
    voltsAtZeroDbfs: Math.pow(10, -15 / 20),
    description: 'Conservative instrument trim keeping JFET drain-source swing strictly small-signal.',
    canonicalOfflineEquivalent: false,
  },
  {
    id: 'bass_active_minus6db',
    numericId: 2,
    label: 'Active Bass / Hot Pickup (-6 dB / 0.50 Vpk)',
    gainScalar: Math.pow(10, -6 / 20),
    gainDb: -6.0,
    voltsAtZeroDbfs: Math.pow(10, -6 / 20),
    description: 'Scales full-scale audio to ~0.50 V peak, driving mild JFET even-order asymmetry near notches.',
    canonicalOfflineEquivalent: false,
  },
  {
    id: 'line_synth_0db',
    numericId: 3,
    label: 'Synth / Line Drive (+0 dB / 1.00 Vpk)',
    gainScalar: 1.0,
    gainDb: 0.0,
    voltsAtZeroDbfs: 1.0,
    description: 'Full 1.0 V peak drive matching DAFx-24 Section 5 1 V test excitation (strong nonlinear JFET modulation).',
    canonicalOfflineEquivalent: true,
  },
];

export function getInputCalibrationPreset(id: InputCalibrationPresetId): InputCalibrationPreset {
  return (
    INPUT_CALIBRATION_PRESETS.find((p) => p.id === id) ?? INPUT_CALIBRATION_PRESETS[0]
  );
}

export function getInputCalibrationByNumericId(num: number): InputCalibrationPreset {
  return (
    INPUT_CALIBRATION_PRESETS.find((p) => p.numericId === num) ?? INPUT_CALIBRATION_PRESETS[0]
  );
}

// ---------------------------------------------------------------------------
// Enum <-> Numeric ID Converters (M3.10 Host-Independent Contract)
// ---------------------------------------------------------------------------

export function profileToId(p: ModelingProfile): number {
  return p === 'paper_reference' ? 0 : 1;
}
export function idToProfile(id: number): ModelingProfile {
  return id === 0 ? 'paper_reference' : 'vintage_musical';
}

export function jfetModelToId(m: JfetModelType): number {
  return m === 'paper_reference' ? 0 : 1;
}
export function idToJfetModel(id: number): JfetModelType {
  return id === 0 ? 'paper_reference' : 'smooth_musical';
}

export function lfoShapeToId(s: LfoShapeType): number {
  return s === 'pure_triangle' ? 0 : 1;
}
export function idToLfoShape(id: number): LfoShapeType {
  return id === 0 ? 'pure_triangle' : 'curved_analog';
}

export function outputGainModeToId(m: OutputGainMode): number {
  switch (m) {
    case 'stage3_analytical':
      return 0;
    case 'unity_total':
      return 1;
    case 'raw':
      return 2;
    case 'authors_mkup12':
      return 3;
  }
}
export function idToOutputGainMode(id: number): OutputGainMode {
  switch (id) {
    case 0:
      return 'stage3_analytical';
    case 1:
      return 'unity_total';
    case 2:
      return 'raw';
    case 3:
      return 'authors_mkup12';
    default:
      throw new RangeError(`Invalid outputGainMode numeric id: ${id}`);
  }
}

export function bypassModeToId(m: BypassMode): number {
  return m === 'stateful' ? 0 : 1;
}
export function idToBypassMode(id: number): BypassMode {
  return id === 0 ? 'stateful' : 'cpu_saving';
}

export function channelPolicyToId(c: AudioChannelPolicy): number {
  switch (c) {
    case 'mono_reference':
      return 0;
    case 'stereo_downmix_avg':
      return 1;
    case 'stereo_left_only':
      return 2;
  }
}
export function idToChannelPolicy(id: number): AudioChannelPolicy {
  switch (id) {
    case 0:
      return 'mono_reference';
    case 1:
      return 'stereo_downmix_avg';
    case 2:
      return 'stereo_left_only';
    default:
      throw new RangeError(`Invalid channelPolicy numeric id: ${id}`);
  }
}

// ---------------------------------------------------------------------------
// Pre-Commit Validation Helpers (Atomic Preset & Parameter Safety — M3.4)
// ---------------------------------------------------------------------------

export function validateParameterValue(id: Phase90ParamId, value: number): string | null {
  const desc = PARAMETER_DESCRIPTOR_BY_ID.get(id);
  if (!desc) {
    return `Unknown parameter id: ${id}`;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return `Parameter ${desc.key} (${id}) requires a finite number, got ${String(value)}`;
  }
  if (desc.isInteger && !Number.isInteger(value)) {
    return `Parameter ${desc.key} (${id}) requires an integer, got ${value}`;
  }
  if (value < desc.min || value > desc.max) {
    return `Parameter ${desc.key} (${id}) out of range [${desc.min}, ${desc.max}]: got ${value}`;
  }
  if (
    id === Phase90ParamId.TELEMETRY_RATE_HZ &&
    value !== 10 &&
    value !== 20 &&
    value !== 30
  ) {
    return `Parameter telemetryRateHz must be 10, 20, or 30 Hz, got ${value}`;
  }
  return null;
}

export function validateWdfConfigPatch(config: WDFPhase90Config): string[] {
  const errors: string[] = [];
  if (config.sampleRate !== undefined) {
    const e = validateParameterValue(Phase90ParamId.SAMPLE_RATE, config.sampleRate);
    if (e) errors.push(e);
  }
  if (config.speedHz !== undefined) {
    const e = validateParameterValue(Phase90ParamId.LFO_RATE_HZ, config.speedHz);
    if (e) errors.push(e);
  }
  if (config.lfoOffset !== undefined) {
    const e = validateParameterValue(Phase90ParamId.LFO_BIAS_V, config.lfoOffset);
    if (e) errors.push(e);
  }
  if (config.lfoAmplitude !== undefined) {
    const e = validateParameterValue(Phase90ParamId.LFO_AMPLITUDE_V, config.lfoAmplitude);
    if (e) errors.push(e);
  }
  if (config.lfoDutyCycle !== undefined) {
    const e = validateParameterValue(Phase90ParamId.LFO_DUTY_CYCLE, config.lfoDutyCycle);
    if (e) errors.push(e);
  }
  if (config.feedbackAmount !== undefined) {
    const e = validateParameterValue(Phase90ParamId.FEEDBACK_AMOUNT, config.feedbackAmount);
    if (e) errors.push(e);
  }
  if (config.activeStages !== undefined) {
    const e = validateParameterValue(Phase90ParamId.ACTIVE_STAGES, config.activeStages);
    if (e) errors.push(e);
  }
  if (config.jfetMatchingSpread !== undefined) {
    const e = validateParameterValue(
      Phase90ParamId.JFET_MATCHING_SPREAD,
      config.jfetMatchingSpread
    );
    if (e) errors.push(e);
  }
  if (config.profile !== undefined && config.profile !== 'paper_reference' && config.profile !== 'vintage_musical') {
    errors.push(`Invalid profile: ${String(config.profile)}`);
  }
  if (config.jfetModel !== undefined && config.jfetModel !== 'paper_reference' && config.jfetModel !== 'smooth_musical') {
    errors.push(`Invalid jfetModel: ${String(config.jfetModel)}`);
  }
  if (config.lfoShape !== undefined && config.lfoShape !== 'pure_triangle' && config.lfoShape !== 'curved_analog') {
    errors.push(`Invalid lfoShape: ${String(config.lfoShape)}`);
  }
  if (
    config.outputGainMode !== undefined &&
    !['stage3_analytical', 'unity_total', 'raw', 'authors_mkup12'].includes(config.outputGainMode)
  ) {
    errors.push(`Invalid outputGainMode: ${String(config.outputGainMode)}`);
  }
  if (config.jfetParams !== undefined) {
    const { Vp, IS0, lambda } = config.jfetParams;
    if (!Number.isFinite(Vp) || Vp >= -1e-6) {
      errors.push(`Invalid jfetParams.Vp (${Vp}): must be < -1e-6 V`);
    }
    if (!Number.isFinite(IS0) || IS0 <= 0) {
      errors.push(`Invalid jfetParams.IS0 (${IS0}): must be > 0 A`);
    }
    if (!Number.isFinite(lambda) || lambda < 0) {
      errors.push(`Invalid jfetParams.lambda (${lambda}): must be >= 0`);
    }
  }
  return errors;
}
