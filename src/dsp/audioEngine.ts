/**
 * Studio-Grade Web Audio Engine for MXR Phase 90 WDF Simulator (M2.12 Transparent Audio Path)
 *
 * Separates two explicit monitoring paths:
 * - 'listening': Signal passes through DynamicsCompressorNode safety limiter (with gain-reduction metering).
 * - 'analysis':  Bypasses DynamicsCompressorNode completely, measures raw DSP peak/clipping directly
 *                on the WDF output, and smoothly applies configurable monitoring attenuation (default -6 dB)
 *                so toggling the limiter off NEVER causes an abrupt loudness jump.
 *
 * Note: AudioWorklet migration is intentionally deferred to M3.
 */

import {
  MXRPhase90WDF,
  LfoShapeType,
  ModelingProfile,
  JfetModelType,
  WDFPhase90Config,
} from './wdfPhase90';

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
  limiterActive: boolean;
  limiterReductionDb: number;
  analysisMonitorAttenuationDb: number;
  rawDspPeakAbs: number;
  rawDspClipCount: number;
  isClippingRawDsp: boolean;
}

export interface AudioEngineCallbacks {
  onStateChange?: (isPlaying: boolean, isBypassed: boolean) => void;
  onMicPermissionError?: (msg: string) => void;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  public wdf: MXRPhase90WDF;

  // Nodes
  private scriptNode: ScriptProcessorNode | null = null;
  private inputGainNode: GainNode | null = null;
  private listeningBranchGain: GainNode | null = null;
  private analysisBranchGain: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private outputGainNode: GainNode | null = null;

  // Analysers
  public inputAnalyser: AnalyserNode | null = null;
  public outputAnalyser: AnalyserNode | null = null;

  // State
  public isRunning: boolean = false;
  public isBypassed: boolean = false;
  public inputGain: number = 0.8;
  public outputVolume: number = 0.85;
  public currentSource: SoundSourceType = 'guitar_riff';

  // M2.12 Transparent Audio Path state
  public audioPathMode: AudioPathMode = 'listening';
  public analysisMonitorAttenuationDb: number = -6.0;
  public rawDspPeakAbs: number = 0.0;
  public rawDspClipCount: number = 0;

  // Sound generator timers & nodes
  private synthInterval: number | null = null;
  private sourceNodes: AudioNode[] = [];
  private uploadedAudioBuffer: AudioBuffer | null = null;
  private audioBufferSource: AudioBufferSourceNode | null = null;
  private micStream: MediaStream | null = null;

  // Oscilloscope ring buffers (captured directly on raw DSP output, BEFORE limiter/monitor gain)
  public oscTimeVin: Float32Array = new Float32Array(1024);
  public oscTimeVout: Float32Array = new Float32Array(1024);
  public oscTimeV2: Float32Array = new Float32Array(1024);
  private oscWriteIndex: number = 0;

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
  }

  public getAudioContext(): AudioContext | null {
    return this.ctx;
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

    // Parallel monitoring branches (click-free smooth crossfade between Listening & Analysis modes)
    this.listeningBranchGain = this.ctx.createGain();
    this.analysisBranchGain = this.ctx.createGain();
    this.outputGainNode = this.ctx.createGain();

    // Safety brickwall limiter (ONLY active in 'listening' mode)
    this.limiterNode = this.ctx.createDynamicsCompressor();
    this.limiterNode.threshold.value = -1.0;
    this.limiterNode.knee.value = 3.0;
    this.limiterNode.ratio.value = 12.0;
    this.limiterNode.attack.value = 0.003;
    this.limiterNode.release.value = 0.08;

    this.inputAnalyser = this.ctx.createAnalyser();
    this.inputAnalyser.fftSize = 2048;
    this.inputAnalyser.smoothingTimeConstant = 0.8;

    this.outputAnalyser = this.ctx.createAnalyser();
    this.outputAnalyser.fftSize = 2048;
    this.outputAnalyser.smoothingTimeConstant = 0.8;

    this.inputGainNode.connect(this.inputAnalyser);

    const bufferSize = 1024;
    this.scriptNode = this.ctx.createScriptProcessor(bufferSize, 1, 1);

    this.scriptNode.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      const output = e.outputBuffer.getChannelData(0);
      const len = input.length;

      // Decay live peak slowly per block (~23 ms)
      let blockPeak = this.rawDspPeakAbs * 0.92;

      if (this.isBypassed) {
        for (let i = 0; i < len; i++) {
          const s = input[i];
          output[i] = s;
          const absS = Math.abs(s);
          if (absS > blockPeak) blockPeak = absS;
          if (absS > 1.0) this.rawDspClipCount++;
          this.oscTimeVin[this.oscWriteIndex] = s;
          this.oscTimeVout[this.oscWriteIndex] = s;
          this.oscTimeV2[this.oscWriteIndex] = s;
          this.oscWriteIndex = (this.oscWriteIndex + 1) & 1023;
        }
      } else {
        for (let i = 0; i < len; i++) {
          const sampleIn = input[i];
          const sampleOut = this.wdf.processSample(sampleIn);
          output[i] = sampleOut;

          const absOut = Math.abs(sampleOut);
          if (absOut > blockPeak) blockPeak = absOut;
          if (absOut > 1.0) this.rawDspClipCount++;

          this.oscTimeVin[this.oscWriteIndex] = sampleIn;
          this.oscTimeVout[this.oscWriteIndex] = sampleOut;
          this.oscTimeV2[this.oscWriteIndex] = this.wdf.lastDiagnostics.v2Relative;
          this.oscWriteIndex = (this.oscWriteIndex + 1) & 1023;
        }
      }
      this.rawDspPeakAbs = blockPeak;
    };

    // Dual-path routing:
    //   Listening: scriptNode -> listeningBranchGain -> limiterNode -> outputGainNode -> outputAnalyser -> destination
    //   Analysis:  scriptNode -> analysisBranchGain -> outputGainNode (attenuated safely) -> outputAnalyser -> destination
    this.inputGainNode.connect(this.scriptNode);

    this.scriptNode.connect(this.listeningBranchGain);
    this.listeningBranchGain.connect(this.limiterNode);
    this.limiterNode.connect(this.outputGainNode);

    this.scriptNode.connect(this.analysisBranchGain);
    this.analysisBranchGain.connect(this.outputGainNode);

    this.outputGainNode.connect(this.outputAnalyser);
    this.outputAnalyser.connect(this.ctx.destination);

    this.applyAudioPathRouting(true);
  }

  private applyAudioPathRouting(immediate: boolean = false): void {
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
      this.listeningBranchGain.gain.setValueAtTime(isListening ? 1.0 : 0.0, now);
      this.analysisBranchGain.gain.setValueAtTime(isListening ? 0.0 : 1.0, now);
      this.outputGainNode.gain.setValueAtTime(monitorScale, now);
    } else {
      // Smooth 25 ms ramp prevents clicks and abrupt volume jumps when toggling limiter off
      this.listeningBranchGain.gain.setTargetAtTime(isListening ? 1.0 : 0.0, now, 0.025);
      this.analysisBranchGain.gain.setTargetAtTime(isListening ? 0.0 : 1.0, now, 0.025);
      this.outputGainNode.gain.setTargetAtTime(monitorScale, now, 0.025);
    }
  }

  public setAudioPathMode(mode: AudioPathMode): void {
    this.audioPathMode = mode;
    this.applyAudioPathRouting(false);
  }

  public setAnalysisMonitorAttenuationDb(db: number): void {
    this.analysisMonitorAttenuationDb = Math.max(-24, Math.min(0, db));
    this.applyAudioPathRouting(false);
  }

  public resetClipCounter(): void {
    this.rawDspClipCount = 0;
    this.rawDspPeakAbs = 0;
  }

  public getAudioPathTelemetry(): AudioPathTelemetry {
    const limiterReductionDb =
      this.audioPathMode === 'listening' && this.limiterNode
        ? this.limiterNode.reduction
        : 0.0;
    return {
      mode: this.audioPathMode,
      limiterActive: this.audioPathMode === 'listening',
      limiterReductionDb,
      analysisMonitorAttenuationDb: this.analysisMonitorAttenuationDb,
      rawDspPeakAbs: this.rawDspPeakAbs,
      rawDspClipCount: this.rawDspClipCount,
      isClippingRawDsp: this.rawDspPeakAbs > 1.0,
    };
  }

  public applyPresetConfig(config: WDFPhase90Config): void {
    this.wdf.setParameters(config);
  }

  public setSpeed(speedHz: number): void {
    this.wdf.setSpeed(speedHz);
  }

  public setStages(stages: number): void {
    this.wdf.setActiveStages(stages);
  }

  public setFeedback(enabled: boolean): void {
    this.wdf.setFeedback(enabled);
  }

  public setLfoShape(shape: LfoShapeType): void {
    this.wdf.setLfoShape(shape);
  }

  public setJfetMatchingSpread(spread: number): void {
    this.wdf.setJfetMatchingSpread(spread);
  }

  public setBiasVoltage(vBias: number): void {
    this.wdf.setBiasVoltage(vBias);
  }

  public setAnalogWarmth(enabled: boolean): void {
    this.wdf.setAnalogWarmth(enabled);
  }

  public setProfile(profile: ModelingProfile): void {
    this.wdf.setProfile(profile);
  }

  public setJfetModel(model: JfetModelType): void {
    this.wdf.setJfetModel(model);
  }

  public setInputGain(val: number): void {
    this.inputGain = val;
    if (this.inputGainNode && this.ctx) {
      this.inputGainNode.gain.setTargetAtTime(val, this.ctx.currentTime, 0.02);
    }
  }

  public setOutputVolume(val: number): void {
    this.outputVolume = val;
    this.applyAudioPathRouting(false);
  }

  public toggleBypass(): boolean {
    this.isBypassed = !this.isBypassed;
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
      if (this.callbacks.onMicPermissionError) {
        this.callbacks.onMicPermissionError('Microphone input is not supported in this browser environment.');
      }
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
      if (this.callbacks.onMicPermissionError) {
        this.callbacks.onMicPermissionError(message);
      }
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
}
