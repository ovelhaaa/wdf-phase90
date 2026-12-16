/**
 * Compatibility Re-Export Facade (`src/dsp/audioEngine.ts`)
 *
 * Delegates live audio execution to the M3 `WorkletAudioEngine` (`AudioWorklet`
 * primary backend + explicit `ScriptProcessorNode` fallback) while preserving all
 * existing import paths across UI components.
 */

export {
  WorkletAudioEngine as AudioEngine,
  WorkletAudioEngine,
  type AudioEngineCallbacks,
  type AudioPathMode,
  type AudioPathTelemetry,
  type SoundSourceType,
  type TelemetryListener,
} from '../audio/workletAudioEngine';
