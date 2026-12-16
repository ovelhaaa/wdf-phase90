/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Activity,
  Sliders,
  CircuitBoard,
  Waves,
  Award,
  BookOpen,
  ExternalLink,
  GitCompare,
  ShieldCheck,
  Gauge,
  AlertTriangle,
  Cpu,
} from 'lucide-react';

import {
  AudioEngine,
  AudioPathMode,
  AudioPathTelemetry,
  SoundSourceType,
} from './dsp/audioEngine';
import {
  WDFSampleDiagnostics,
  DEFAULT_2N5952_PARAMS,
  JFETParams,
  LfoShapeType,
  ModelingProfile,
  JfetModelType,
  PAPER_REFERENCE_PRESET,
  VINTAGE_MUSICAL_PRESET,
  ProfileStatusReport,
} from './dsp/wdfPhase90';
import {
  BypassMode,
  INPUT_CALIBRATION_PRESETS,
  InputCalibrationPresetId,
  TelemetryRateHz,
} from './audio/parameterContract';
import { AudioBackendType, RealtimeTelemetrySnapshot } from './audio/phase90WorkletProtocol';
import { MusicalPreset } from './dsp/musicalPresets';
import { PedalView } from './components/PedalView';
import { SoundSourceSelector } from './components/SoundSourceSelector';
import { OscilloscopeCanvas } from './components/OscilloscopeCanvas';
import { SpectrumCanvas } from './components/SpectrumCanvas';
import { JfetExplorer } from './components/JfetExplorer';
import { LfoInspector } from './components/LfoInspector';
import { PaperCircuitView } from './components/PaperCircuitView';
import { BenchmarkView } from './components/BenchmarkView';
import { ReferenceLabView } from './components/ReferenceLabView';

type TabType = 'scope' | 'spectrum' | 'jfet' | 'lfo' | 'circuit' | 'benchmark' | 'reflab';

export default function App() {
  const [engine] = useState(() => new AudioEngine());
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBypassed, setIsBypassed] = useState(false);
  const [speedHz, setSpeedHz] = useState(2.0);
  const [feedbackEnabled, setFeedbackEnabled] = useState(false);
  const [activeStages, setActiveStages] = useState(4);
  const [currentSource, setCurrentSource] = useState<SoundSourceType>('guitar_riff');
  const [inputGain, setInputGain] = useState(0.85);
  const [outputVolume, setOutputVolume] = useState(0.85);

  // LFO configuration
  const [lfoOffset, setLfoOffset] = useState(3.25);
  const [lfoAmplitude, setLfoAmplitude] = useState(0.15);
  const [lfoDutyCycle, setLfoDutyCycle] = useState(0.65);

  // Modeling profile & JFET model separation
  const [profile, setProfile] = useState<ModelingProfile>('vintage_musical');
  const [jfetModel, setJfetModel] = useState<JfetModelType>('smooth_musical');

  // Hardware & musical parameters
  const [biasVoltage, setBiasVoltage] = useState(3.25);
  const [jfetMatchingSpread, setJfetMatchingSpread] = useState(0.03);
  const [lfoShape, setLfoShape] = useState<LfoShapeType>('curved_analog');
  const [analogWarmth, setAnalogWarmth] = useState(true);
  const [jfetParams, setJfetParams] = useState<JFETParams>({ ...DEFAULT_2N5952_PARAMS });

  // M3 Real-Time Architecture Controls & Backend Status
  const [backendType, setBackendType] = useState<AudioBackendType>(engine.backendType);
  const [fallbackReason, setFallbackReason] = useState<string | null>(engine.fallbackReason);
  const [processorErrorNotice, setProcessorErrorNotice] = useState<string | null>(null);
  const [bypassMode, setBypassMode] = useState<BypassMode>('stateful');
  const [inputCalibration, setInputCalibration] = useState<InputCalibrationPresetId>('unity_1v_fs');
  const [telemetryRateHz, setTelemetryRateHz] = useState<TelemetryRateHz>(20);
  const [rtTelemetry, setRtTelemetry] = useState<RealtimeTelemetrySnapshot>(engine.latestTelemetry);

  // Live diagnostics mirrored from bounded worklet telemetry snapshots (no 60 Hz polling!)
  const [diagnostics, setDiagnostics] = useState<WDFSampleDiagnostics>({
    vin: 0,
    vout: 0,
    voutRawStage3: 0,
    v1: 5.1,
    v2: 5.1,
    v1Absolute: 5.1,
    v1Relative: 0,
    v2Absolute: 5.1,
    v2Relative: 0,
    stageOutputsAbsolute: [5.1, 5.1, 5.1, 5.1],
    vLfo: 3.25,
    vgs: -1.85,
    rJfet: [2225, 2225, 2225, 2225],
    vds: [0, 0, 0, 0],
    breakFreqs: [1663, 1663, 1663, 1663],
    stageVp: [-2.021, -2.021, -2.021, -2.021],
    capacitorWaves: {
      c1WaveB: -5.1,
      c2WavesB: [0, 0, 0, 0],
      c3WaveB: -1.016,
    },
  });

  // Active dashboard tab
  const [activeTab, setActiveTab] = useState<TabType>('scope');
  const [micNotice, setMicNotice] = useState<string | null>(null);

  // M3.6 Transparent Audio Path & Profile Canonicality status
  const [audioPathMode, setAudioPathMode] = useState<AudioPathMode>('listening');
  const [audioTelemetry, setAudioTelemetry] = useState<AudioPathTelemetry>(() =>
    engine.getAudioPathTelemetry()
  );
  const [profileStatus, setProfileStatus] = useState<ProfileStatusReport>(() =>
    engine.wdf.getProfileStatus()
  );

  // M3.7 Subscribe to bounded MessagePort telemetry snapshots instead of polling at 60 Hz
  useEffect(() => {
    engine.callbacks = {
      onStateChange: (running, bypassed) => {
        setIsPlaying(running);
        setIsBypassed(bypassed);
      },
      onMicPermissionError: (msg: string) => {
        setMicNotice(msg);
        setCurrentSource('guitar_riff');
      },
      onBackendChange: (backend, reason) => {
        setBackendType(backend);
        setFallbackReason(reason);
      },
      onProcessorError: (code, msg, count) => {
        setProcessorErrorNotice(`Audio processor error #${count} (${code}): ${msg}`);
      },
    };

    const unsubscribe = engine.subscribeTelemetry((snap) => {
      setRtTelemetry(snap);
      setAudioTelemetry(engine.getAudioPathTelemetry());
      setDiagnostics((prev) => ({
        ...prev,
        v1: snap.v1Absolute,
        v2: snap.v2Absolute,
        v1Absolute: snap.v1Absolute,
        v1Relative: snap.v1Absolute - engine.wdf.Vref,
        v2Absolute: snap.v2Absolute,
        v2Relative: snap.v2Relative,
        vLfo: snap.vLfo,
        vgs: snap.vgs,
        rJfet: [...snap.rJfet],
        vds: [...snap.vds],
        breakFreqs: [...snap.breakFreqsHz],
        stageVp: [...engine.wdf.lastDiagnostics.stageVp],
      }));
    });

    return () => {
      unsubscribe();
    };
  }, [engine]);

  // M3.7 Reduce AudioWorklet diagnostic & scope capture work when diagnostic views are closed
  useEffect(() => {
    const scopeNeeded = activeTab === 'scope';
    const diagnosticsNeeded =
      activeTab === 'scope' ||
      activeTab === 'spectrum' ||
      activeTab === 'jfet' ||
      activeTab === 'lfo';
    engine.setTelemetryConfig({
      telemetryRateHz,
      diagnosticsEnabled: diagnosticsNeeded,
      scopeEnabled: scopeNeeded,
    });
  }, [engine, activeTab, telemetryRateHz]);

  const refreshProfileStatus = () => {
    setProfileStatus(engine.wdf.getProfileStatus());
  };

  const handleTogglePlay = async () => {
    if (isPlaying) {
      engine.stop();
    } else {
      await engine.start();
    }
  };

  const handleToggleBypass = () => {
    engine.toggleBypass();
  };

  const handleSpeedChange = (speed: number) => {
    setSpeedHz(speed);
    engine.setSpeed(speed);
    refreshProfileStatus();
  };

  const handleFeedbackChange = (enabled: boolean) => {
    setFeedbackEnabled(enabled);
    engine.setFeedback(enabled);
    refreshProfileStatus();
  };

  const handleStagesChange = (stages: number) => {
    setActiveStages(stages);
    engine.setStages(stages);
    refreshProfileStatus();
  };

  const handleSourceSelect = async (source: SoundSourceType, file?: File) => {
    setCurrentSource(source);
    await engine.setSoundSource(source, file);
    if (!isPlaying) {
      await engine.start();
    }
  };

  const handleLfoParamsChange = (offset: number, amplitude: number, dutyCycle: number) => {
    setLfoOffset(offset);
    setBiasVoltage(offset);
    setLfoAmplitude(amplitude);
    setLfoDutyCycle(dutyCycle);
    engine.applyPresetConfig(
      { lfoOffset: offset, lfoAmplitude: amplitude, lfoDutyCycle: dutyCycle },
      { preserveLfoPhase: true, immediate: false }
    );
    refreshProfileStatus();
  };

  const handleInputGainChange = (gain: number) => {
    setInputGain(gain);
    engine.setInputGain(gain);
  };

  const handleOutputVolumeChange = (vol: number) => {
    setOutputVolume(vol);
    engine.setOutputVolume(vol);
  };

  const handleBiasVoltageChange = (v: number) => {
    setBiasVoltage(v);
    setLfoOffset(v);
    engine.setBiasVoltage(v);
    refreshProfileStatus();
  };

  const handleJfetMatchingSpreadChange = (spread: number) => {
    setJfetMatchingSpread(spread);
    engine.setJfetMatchingSpread(spread);
    refreshProfileStatus();
  };

  const handleLfoShapeChange = (shape: LfoShapeType) => {
    setLfoShape(shape);
    engine.setLfoShape(shape);
    refreshProfileStatus();
  };

  const handleAnalogWarmthChange = (warmth: boolean) => {
    setAnalogWarmth(warmth);
    engine.setAnalogWarmth(warmth);
    refreshProfileStatus();
  };

  const handleProfileChange = (nextProfile: ModelingProfile) => {
    setProfile(nextProfile);
    engine.setProfile(nextProfile);
    const preset = nextProfile === 'paper_reference' ? PAPER_REFERENCE_PRESET : VINTAGE_MUSICAL_PRESET;
    setJfetModel(preset.jfetModel);
    setSpeedHz(preset.speedHz);
    setLfoOffset(preset.lfoOffset);
    setBiasVoltage(preset.lfoOffset);
    setLfoAmplitude(preset.lfoAmplitude);
    setLfoDutyCycle(preset.lfoDutyCycle);
    setLfoShape(preset.lfoShape);
    setFeedbackEnabled(preset.feedbackEnabled);
    setActiveStages(preset.activeStages);
    setJfetMatchingSpread(preset.jfetMatchingSpread);
    setAnalogWarmth(preset.analogWarmth);
    setJfetParams({ ...preset.jfetParams });
    refreshProfileStatus();
  };

  const handleJfetModelChange = (model: JfetModelType) => {
    setJfetModel(model);
    engine.setJfetModel(model);
    refreshProfileStatus();
  };

  const handleToggleAudioPathMode = () => {
    const next: AudioPathMode = audioPathMode === 'listening' ? 'analysis' : 'listening';
    setAudioPathMode(next);
    engine.setAudioPathMode(next);
    setAudioTelemetry(engine.getAudioPathTelemetry());
  };

  const handleResetClipCounter = () => {
    engine.resetClipCounter();
    setAudioTelemetry(engine.getAudioPathTelemetry());
  };

  const handleBypassModeChange = (mode: BypassMode) => {
    setBypassMode(mode);
    engine.setBypassMode(mode);
  };

  const handleInputCalibrationChange = (presetId: InputCalibrationPresetId) => {
    setInputCalibration(presetId);
    engine.setInputCalibration(presetId);
  };

  const handleApplyMusicalPreset = (preset: MusicalPreset) => {
    const cfg = preset.config;
    engine.applyPresetConfig(cfg, { preserveLfoPhase: true });
    const snap = engine.wdf.getConfigurationSnapshot();
    setProfile(snap.profile);
    setJfetModel(snap.jfetModel);
    setSpeedHz(snap.speedHz);
    setLfoOffset(snap.lfoOffset);
    setBiasVoltage(snap.lfoOffset);
    setLfoAmplitude(snap.lfoAmplitude);
    setLfoDutyCycle(snap.lfoDutyCycle);
    setLfoShape(snap.lfoShape);
    setFeedbackEnabled(snap.feedbackEnabled);
    setActiveStages(snap.activeStages);
    setJfetMatchingSpread(snap.jfetMatchingSpread);
    setAnalogWarmth(snap.analogWarmth);
    setJfetParams({ ...snap.jfetParams });
    refreshProfileStatus();
  };

  const activeFs = rtTelemetry.sampleRate || engine.wdf.fs;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col font-sans">
      {/* Top Navbar */}
      <header className="border-b border-zinc-800/80 bg-zinc-900/60 backdrop-blur px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-500 to-orange-700 flex items-center justify-center shadow-lg shadow-orange-950/40 border border-orange-400/30">
            <span className="font-serif font-black text-sm text-zinc-950">90</span>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-tight text-white">
                MXR Phase 90 <span className="text-orange-400 font-mono text-sm">WDF Simulator</span>
              </h1>
              <span className="bg-orange-500/10 text-orange-400 border border-orange-500/20 text-[10px] font-mono px-2 py-0.5 rounded font-semibold">
                DAFx24
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 hidden sm:block">
              Wave Digital Filter Model based on Time-Varying Resistor Approximation of JFET Elements (Politecnico di Milano)
            </p>
          </div>
        </div>

        {/* Status Indicators & M3.2/M3.6 Real-Time Backend + Monitoring Path */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          {/* Explicit Audio Backend Indicator (never silent fallback) */}
          <div
            title={
              backendType === 'audioworklet'
                ? 'Primary dedicated AudioWorkletProcessor active on audio thread.'
                : backendType === 'scriptprocessor_fallback'
                ? fallbackReason ?? 'Using explicit ScriptProcessorNode fallback.'
                : 'Audio backend initializes when playback starts (AudioWorklet primary).'
            }
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border ${
              backendType === 'audioworklet'
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                : backendType === 'scriptprocessor_fallback'
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                : 'bg-zinc-950 text-zinc-400 border-zinc-800'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span className="font-semibold">
              {backendType === 'audioworklet'
                ? 'AUDIOWORKLET'
                : backendType === 'scriptprocessor_fallback'
                ? 'FALLBACK (SPN)'
                : 'RT READY'}
            </span>
          </div>

          {profileStatus.effectiveProfile === 'paper_reference_modified' && (
            <div
              title={`Modified from canonical paper_reference: ${profileStatus.divergentParameters.join(', ')}`}
              className="flex items-center gap-1.5 bg-amber-500/15 text-amber-300 border border-amber-500/40 px-2.5 py-1.5 rounded-lg"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              <span className="font-bold">PAPER REF (MODIFIED)</span>
            </div>
          )}

          {/* M3.6 Latency-Safe Listening vs Analysis Mode Toggle */}
          <button
            onClick={handleToggleAudioPathMode}
            title={
              audioPathMode === 'listening'
                ? 'Listening Mode: Configurable DynamicsCompressorNode monitoring protection active (not a guaranteed brickwall limiter). Switches to Analysis via latency-safe zero-overlap ramp.'
                : 'Analysis Mode: DynamicsCompressorNode BYPASSED for raw WDF monitoring (-6 dB safe monitor attenuation). Switches via latency-safe zero-overlap ramp.'
            }
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border transition-all ${
              audioPathMode === 'analysis'
                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40 hover:bg-cyan-500/25'
                : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-700'
            }`}
          >
            {audioPathMode === 'listening' ? (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Gauge className="w-3.5 h-3.5 text-cyan-400" />
            )}
            <span className="font-semibold">
              {audioPathMode === 'listening' ? 'LISTENING (DYN PROT)' : 'ANALYSIS (RAW DSP)'}
            </span>
          </button>

          {/* Raw Peak / Protection GR Telemetry */}
          {audioPathMode === 'analysis' ? (
            <button
              onClick={handleResetClipCounter}
              title="Raw WDF DSP peak (pre-monitor attenuation). Click to reset peak/clip counters."
              className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border ${
                audioTelemetry.rawDspClipCount > 0
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                  : 'bg-zinc-950 text-cyan-300 border-zinc-800'
              }`}
            >
              <span className="text-zinc-500">RAW PK:</span>
              <span className="font-bold">{audioTelemetry.rawDspPeakAbs.toFixed(2)}V</span>
              {audioTelemetry.rawDspClipCount > 0 && (
                <span className="text-rose-400 font-bold">
                  CLIP({audioTelemetry.rawDspClipCount})
                </span>
              )}
            </button>
          ) : (
            <div className="hidden lg:flex items-center gap-1.5 bg-zinc-950 px-2.5 py-1.5 rounded-lg border border-zinc-800">
              <span className="text-zinc-500">PROT GR:</span>
              <span className="text-zinc-300 font-semibold">
                {audioTelemetry.limiterReductionDb.toFixed(1)} dB
              </span>
            </div>
          )}

          <div className="hidden xl:flex items-center gap-2 bg-zinc-950 px-3 py-1.5 rounded-lg border border-zinc-800">
            <span className="text-zinc-500">FS:</span>
            <span className="text-zinc-300 font-semibold">{activeFs} Hz</span>
          </div>

          <div className="flex items-center gap-2 bg-zinc-950 px-3 py-1.5 rounded-lg border border-zinc-800">
            <span className="text-zinc-500">STATE:</span>
            <span
              className={`font-bold flex items-center gap-1.5 ${
                isPlaying
                  ? isBypassed
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                  : 'text-zinc-500'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isPlaying
                    ? isBypassed
                      ? 'bg-amber-400 animate-pulse'
                      : 'bg-emerald-400 animate-pulse'
                    : 'bg-zinc-600'
                }`}
              />
              {isPlaying ? (isBypassed ? 'BYPASS' : 'ACTIVE') : 'IDLE'}
            </span>
          </div>

          <a
            href="https://github.com/polimi-ispl/mxrphase90"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-3 py-1.5 rounded-lg transition-all border border-zinc-700 text-xs"
          >
            <BookOpen className="w-3.5 h-3.5 text-orange-400" />
            <span className="hidden sm:inline">Paper Code</span>
            <ExternalLink className="w-3 h-3 text-zinc-400" />
          </a>
        </div>
      </header>

      {/* Explicit Fallback Notice Banner (M3.2: never silent) */}
      {backendType === 'scriptprocessor_fallback' && fallbackReason && (
        <div className="bg-amber-950/70 border-b border-amber-500/40 text-amber-200 px-4 py-2 text-xs font-mono flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{fallbackReason}</span>
        </div>
      )}

      {/* Processor Error Banner (M3.2) */}
      {processorErrorNotice && (
        <div className="bg-rose-950/80 border-b border-rose-500/40 text-rose-200 px-4 py-2 text-xs font-mono flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{processorErrorNotice}</span>
          </div>
          <button
            onClick={() => setProcessorErrorNotice(null)}
            className="text-rose-300 hover:text-white underline text-[11px] ml-4 font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Mic Permission Banner */}
      {micNotice && (
        <div className="bg-amber-950/80 border-b border-amber-600/40 text-amber-200 px-4 py-2.5 text-xs font-mono flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
            <span>{micNotice}</span>
          </div>
          <button
            onClick={() => setMicNotice(null)}
            className="text-amber-400 hover:text-white underline text-[11px] ml-4 font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Studio Viewport */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left Column: The Vintage Stompbox & Audio Source Controls (5 Cols on XL) */}
        <div className="xl:col-span-5 flex flex-col space-y-6">
          {/* Pedal Hardware Enclosure */}
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-6 shadow-xl flex flex-col items-center justify-center backdrop-blur">
            <PedalView
              speedHz={speedHz}
              onSpeedChange={handleSpeedChange}
              isBypassed={isBypassed}
              onToggleBypass={handleToggleBypass}
              feedbackEnabled={feedbackEnabled}
              onToggleFeedback={handleFeedbackChange}
              activeStages={activeStages}
              onStagesChange={handleStagesChange}
              currentLfoVoltage={diagnostics.vLfo}
              currentRJfet={diagnostics.rJfet}
              inputGain={inputGain}
              onInputGainChange={handleInputGainChange}
              outputVolume={outputVolume}
              onOutputVolumeChange={handleOutputVolumeChange}
              biasVoltage={biasVoltage}
              onBiasVoltageChange={handleBiasVoltageChange}
              jfetMatchingSpread={jfetMatchingSpread}
              onJfetMatchingSpreadChange={handleJfetMatchingSpreadChange}
              lfoShape={lfoShape}
              onLfoShapeChange={handleLfoShapeChange}
              analogWarmth={analogWarmth}
              onAnalogWarmthChange={handleAnalogWarmthChange}
              profile={profile}
              onProfileChange={handleProfileChange}
              jfetModel={jfetModel}
              onJfetModelChange={handleJfetModelChange}
            />
          </div>

          {/* Audio Input / Sound Source Panel */}
          <SoundSourceSelector
            engine={engine}
            currentSource={currentSource}
            isPlaying={isPlaying}
            onPlayToggle={handleTogglePlay}
            onSelectSource={handleSourceSelect}
          />

          {/* M3.4 / M3.5 / M3.7 Compact Real-Time Engine Controls */}
          <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-3.5 font-mono text-[11px] space-y-2.5">
            <div className="flex items-center justify-between text-zinc-300 font-bold text-[10px] uppercase tracking-wider border-b border-zinc-800 pb-1.5">
              <span>Real-Time Engine Settings (M3)</span>
              <span className="text-zinc-500 font-normal">
                Quantum: {rtTelemetry.renderQuantumSize} samp · Mono Reference
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[10px] text-zinc-400 block mb-1">
                  Input Calibration (dBFS → V)
                </label>
                <select
                  value={inputCalibration}
                  onChange={(e) =>
                    handleInputCalibrationChange(e.target.value as InputCalibrationPresetId)
                  }
                  className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-zinc-200 text-[10px]"
                >
                  {INPUT_CALIBRATION_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="text-[10px] text-zinc-400 block mb-1">Bypass Mode</label>
                  <select
                    value={bypassMode}
                    onChange={(e) => handleBypassModeChange(e.target.value as BypassMode)}
                    className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-zinc-200 text-[10px]"
                  >
                    <option value="stateful">Stateful (Phase Cont.)</option>
                    <option value="cpu_saving">CPU-Saving (Suspend)</option>
                  </select>
                </div>

                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Telemetry</label>
                  <select
                    value={telemetryRateHz}
                    onChange={(e) =>
                      setTelemetryRateHz(parseInt(e.target.value, 10) as TelemetryRateHz)
                    }
                    className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-zinc-200 text-[10px]"
                  >
                    <option value={10}>10 Hz</option>
                    <option value={20}>20 Hz</option>
                    <option value={30}>30 Hz</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400 pt-1 border-t border-zinc-800/80">
              <span>
                Notches: <strong className="text-amber-300">{rtTelemetry.estimatedNotchLowHz.toFixed(0)} Hz</strong> /{' '}
                <strong className="text-cyan-300">{rtTelemetry.estimatedNotchHighHz.toFixed(0)} Hz</strong>
              </span>
              <span>
                Out RMS: <strong className="text-zinc-200">{rtTelemetry.outputRms.toFixed(3)}V</strong> ·
                Non-Finite: <strong className={rtTelemetry.nonFiniteInputCount + rtTelemetry.nonFiniteOutputCount > 0 ? 'text-rose-400' : 'text-emerald-400'}>{rtTelemetry.nonFiniteInputCount + rtTelemetry.nonFiniteOutputCount}</strong>
              </span>
              {rtTelemetry.timing.timingAvailable && (
                <span>
                  DSP Load:{' '}
                  <strong className="text-emerald-300">
                    {rtTelemetry.timing.avgMs.toFixed(2)} ms ({rtTelemetry.timing.budgetUtilizationPct.toFixed(1)}%)
                  </strong>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Scientific Visualizer & DSP Explorer (7 Cols on XL) */}
        <div className="xl:col-span-7 flex flex-col space-y-4">
          {/* Navigation Tabs for Visualization Deck */}
          <div className="flex flex-wrap items-center gap-1 bg-zinc-900 border border-zinc-800 p-1.5 rounded-xl text-xs font-mono">
            <button
              onClick={() => setActiveTab('scope')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                activeTab === 'scope'
                  ? 'bg-amber-500 text-zinc-950 font-bold shadow'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Oscilloscope (Fig. 7)</span>
            </button>

            <button
              onClick={() => setActiveTab('spectrum')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                activeTab === 'spectrum'
                  ? 'bg-amber-500 text-zinc-950 font-bold shadow'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <Waves className="w-3.5 h-3.5" />
              <span>Spectrum & Notches (Fig. 8)</span>
            </button>

            <button
              onClick={() => setActiveTab('jfet')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                activeTab === 'jfet'
                  ? 'bg-amber-500 text-zinc-950 font-bold shadow'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>JFET Model (Fig. 4/5)</span>
            </button>

            <button
              onClick={() => setActiveTab('lfo')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                activeTab === 'lfo'
                  ? 'bg-amber-500 text-zinc-950 font-bold shadow'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <Waves className="w-3.5 h-3.5 text-purple-400" />
              <span>LFO Modulation</span>
            </button>

            <button
              onClick={() => setActiveTab('circuit')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                activeTab === 'circuit'
                  ? 'bg-amber-500 text-zinc-950 font-bold shadow'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <CircuitBoard className="w-3.5 h-3.5" />
              <span>WDF Schematics</span>
            </button>

            <button
              onClick={() => setActiveTab('benchmark')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                activeTab === 'benchmark'
                  ? 'bg-amber-500 text-zinc-950 font-bold shadow'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <Award className="w-3.5 h-3.5 text-emerald-400" />
              <span>DAFx24 Benchmark</span>
            </button>

            <button
              onClick={() => setActiveTab('reflab')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                activeTab === 'reflab'
                  ? 'bg-amber-500 text-zinc-950 font-bold shadow'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5 text-cyan-400" />
              <span>Reference Lab (M3)</span>
            </button>
          </div>

          {/* Active Tab Component */}
          <div className="flex-1 flex flex-col">
            {activeTab === 'scope' && (
              <OscilloscopeCanvas engine={engine} isBypassed={isBypassed} />
            )}

            {activeTab === 'spectrum' && (
              <SpectrumCanvas
                engine={engine}
                isBypassed={isBypassed}
                diagnostics={diagnostics}
              />
            )}

            {activeTab === 'jfet' && (
              <JfetExplorer
                jfetParams={jfetParams}
                onUpdateParams={(p) => {
                  const next = { ...jfetParams, ...p };
                  setJfetParams(next);
                  engine.applyPresetConfig({ jfetParams: next }, { preserveLfoPhase: true });
                  refreshProfileStatus();
                }}
                currentVgs={diagnostics.vgs}
                currentRJfet={diagnostics.rJfet}
                currentVds={diagnostics.vds}
                stageVp={diagnostics.stageVp}
                jfetModel={jfetModel}
              />
            )}

            {activeTab === 'lfo' && (
              <LfoInspector
                speedHz={speedHz}
                onSpeedChange={handleSpeedChange}
                lfoOffset={lfoOffset}
                lfoAmplitude={lfoAmplitude}
                lfoDutyCycle={lfoDutyCycle}
                onLfoParamsChange={handleLfoParamsChange}
                currentLfoVoltage={diagnostics.vLfo}
                currentVgs={diagnostics.vgs}
                lfoShape={lfoShape}
                onLfoShapeChange={handleLfoShapeChange}
              />
            )}

            {activeTab === 'circuit' && <PaperCircuitView />}

            {activeTab === 'benchmark' && <BenchmarkView />}

            {activeTab === 'reflab' && (
              <ReferenceLabView onApplyPresetToLivePedal={handleApplyMusicalPreset} />
            )}
          </div>

          {/* Paper Mathematical Citation Card */}
          <div className="bg-zinc-900/50 border border-zinc-800/80 rounded-xl p-3.5 text-xs text-zinc-400 space-y-1.5">
            <div className="flex items-center justify-between text-zinc-300 font-mono font-semibold text-[11px]">
              <span>PAPER CITATION & ARCHITECTURE DETAILS</span>
              <span className="text-orange-400">DAFx24 / Politecnico di Milano</span>
            </div>
            <p className="text-[11px] leading-relaxed text-zinc-400">
              <strong className="text-zinc-200">Wave Digital Model:</strong> Formulated using voltage waves{' '}
              <code className="text-amber-400 font-mono">a = v + Zi</code>,{' '}
              <code className="text-amber-400 font-mono">b = v - Zi</code>. Operational amplifiers are treated as ideal nullors
              and mapped to scattering matrices via double-digraph cut-set matrices{' '}
              <code className="text-emerald-400 font-mono">QV, QI</code> (Eq 6 & 20/21). JFET non-linear channel conduction is approximated by an explicit time-varying Thévenin resistance{' '}
              <code className="text-purple-400 font-mono">RJFET[k]</code> using{' '}
              <code className="text-purple-400 font-mono">v2[k] ≈ v2[k-1]</code> (Eq 14–19) without delay-free loops.
            </p>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-zinc-900 bg-zinc-950 py-3 px-6 text-center text-xs font-mono text-zinc-500">
        MXR Phase 90 Virtual Analog Simulation · AudioWorklet Real-Time WDF Engine (M3)
      </footer>
    </div>
  );
}
