import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Play,
  Square,
  Upload,
  Volume2,
  Shuffle,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Sliders,
  Activity,
  Sparkles,
  Loader2,
  Info,
} from 'lucide-react';
import {
  EVALUATION_SIGNALS,
  EvaluationSignalId,
  M2_MUSICAL_PRESETS,
  MusicalPreset,
} from '../dsp/musicalPresets';
import { decodeWavBuffer } from '../validation/wavCodec';
import {
  SpectrogramData,
  SpectrumData,
} from '../validation/spectralMetrics';
import {
  AmplitudeHarmonicPoint,
  NotchTrajectorySummary,
  analyzeAmplitudeHarmonics,
  analyzeModulationCycle,
} from '../validation/modulationMetrics';
import {
  ReferenceLabWorkerRequest,
  ReferenceLabWorkerResponse,
  WorkerLabModelId,
  computeReferenceLabComparison,
} from '../validation/referenceLabWorker';

type LabModelId = WorkerLabModelId;
type VizMode = 'waveform' | 'spectrum' | 'spectrogram' | 'notches' | 'harmonics';

interface AbxTrial {
  trialNumber: number;
  hiddenX: 'A' | 'B';
  guess: 'A' | 'B';
  correct: boolean;
}

const LAB_MODELS: Array<{
  id: LabModelId;
  label: string;
  tag: string;
  requiresUpload?: boolean;
}> = [
  { id: 'paper_reference', label: 'Paper Reference (DAFx-24, 365/56)', tag: 'CANONICAL' },
  { id: 'paper_reference_mkup12', label: 'Paper Reference (Authors mkup12)', tag: 'POLIMI' },
  { id: 'paper_reference_raw', label: 'Paper Reference (Raw Stage 3)', tag: 'RAW' },
  { id: 'smooth_musical', label: 'Smooth Musical (WDF Softplus JFET)', tag: 'MUSICAL' },
  { id: 'vintage_musical', label: 'Vintage Musical (DAFx-14/16)', tag: 'CREATIVE' },
  { id: 'dry', label: 'Dry Unprocessed Input', tag: 'DRY' },
  {
    id: 'imported_external',
    label: 'Imported External Reference WAV',
    tag: 'EXT WAV',
    requiresUpload: true,
  },
];

/**
 * Exact one-sided binomial tail probability P(K >= k | n, p = 0.5).
 */
function exactBinomialPValue(correct: number, total: number): number {
  if (total <= 0) return 1.0;
  if (correct <= 0) return 1.0;
  if (correct > total) return 0.0;
  // Compute sum_{i=correct..total} C(total, i) * 0.5^total in log/ratio form to avoid overflow
  let probSum = 0.0;
  const twoPowNegN = Math.pow(0.5, total);
  let comb = 1.0;
  for (let i = 0; i <= total; i++) {
    if (i > 0) {
      comb = (comb * (total - i + 1)) / i;
    }
    if (i >= correct) {
      probSum += comb * twoPowNegN;
    }
  }
  return Math.min(1.0, Math.max(0.0, probSum));
}

function drawFairBit(): 'A' | 'B' {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return (arr[0] & 1) === 0 ? 'A' : 'B';
  }
  return Math.random() < 0.5 ? 'A' : 'B';
}

interface ReferenceLabViewProps {
  onApplyPresetToLivePedal?: (preset: MusicalPreset) => void;
}

export const ReferenceLabView: React.FC<ReferenceLabViewProps> = ({
  onApplyPresetToLivePedal,
}) => {
  const [signalId, setSignalId] = useState<EvaluationSignalId>('clean_guitar_di');
  const [modelA, setModelA] = useState<LabModelId>('paper_reference');
  const [modelB, setModelB] = useState<LabModelId>('smooth_musical');
  const [speedHz, setSpeedHz] = useState<number>(1.925);
  const [biasVoltage, setBiasVoltage] = useState<number>(3.25);
  const [sampleRate, setSampleRate] = useState<number>(48000);

  // Uploaded dry & external reference WAVs (usable on BOTH Input A and Input B)
  const [uploadedDry, setUploadedDry] = useState<{
    name: string;
    samples: Float64Array;
    sampleRate: number;
  } | null>(null);
  const [uploadedExtRef, setUploadedExtRef] = useState<{
    name: string;
    samples: Float64Array;
    sampleRate: number;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Visualization & analysis toggles
  const [vizMode, setVizMode] = useState<VizMode>('waveform');
  const [logFreqScale, setLogFreqScale] = useState<boolean>(true);
  const [useAlignedView, setUseAlignedView] = useState<boolean>(true);
  const [timeZoomStartPct, setTimeZoomStartPct] = useState<number>(0);
  const [timeZoomSpanPct, setTimeZoomSpanPct] = useState<number>(25);

  // Synchronized offline A/B/X playback state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [activeMonitor, setActiveMonitor] = useState<'A' | 'B' | 'X'>('A');
  const [matchRmsLevel, setMatchRmsLevel] = useState<boolean>(true);
  const [monitorVolume, setMonitorVolume] = useState<number>(0.65);
  const [playbackProgress, setPlaybackProgress] = useState<number>(0);

  // M3.9 Exploratory Blind ABX state (requires meaningful playback of A, B, and X)
  const [abxEnabled, setAbxEnabled] = useState<boolean>(false);
  const [hiddenX, setHiddenX] = useState<'A' | 'B'>(() => drawFairBit());
  const [abxTrials, setAbxTrials] = useState<AbxTrial[]>([]);
  const [abxResetNotice, setAbxResetNotice] = useState<string | null>(null);
  const [heardMs, setHeardMs] = useState<{ A: number; B: number; X: number }>({
    A: 0,
    B: 0,
    X: 0,
  });

  // Worker-computed comparison & lazy diagnostics
  const [comparison, setComparison] = useState<ReferenceLabWorkerResponse | null>(null);
  const [isComputing, setIsComputing] = useState<boolean>(false);
  const [workerModeLabel, setWorkerModeLabel] = useState<'worker' | 'inline'>('worker');
  const [notchSummary, setNotchSummary] = useState<NotchTrajectorySummary | null>(null);
  const [harmonicsData, setHarmonicsData] = useState<AmplitudeHarmonicPoint[] | null>(null);

  // Refs for Web Worker & synchronized AudioContext playback
  const workerRef = useRef<Worker | null>(null);
  const latestReqIdRef = useRef<number>(0);
  const labCtxRef = useRef<AudioContext | null>(null);
  const srcARef = useRef<AudioBufferSourceNode | null>(null);
  const srcBRef = useRef<AudioBufferSourceNode | null>(null);
  const gainARef = useRef<GainNode | null>(null);
  const gainBRef = useRef<GainNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const playStartTimeRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stopPlayback = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      srcARef.current?.stop();
      srcBRef.current?.stop();
      srcARef.current?.disconnect();
      srcBRef.current?.disconnect();
    } catch {
      // ignore
    }
    srcARef.current = null;
    srcBRef.current = null;
    setIsPlaying(false);
    setPlaybackProgress(0);
  };

  // Initialize dedicated Web Worker once for off-main-thread computation (M3.9)
  useEffect(() => {
    let worker: Worker | null = null;
    if (typeof Worker !== 'undefined') {
      try {
        worker = new Worker(new URL('../validation/referenceLabWorker.ts', import.meta.url), {
          type: 'module',
        });
        worker.onmessage = (event: MessageEvent<ReferenceLabWorkerResponse>) => {
          const data = event.data;
          if (data.requestId === latestReqIdRef.current) {
            setComparison(data);
            setIsComputing(false);
          }
        };
        worker.onerror = () => {
          setWorkerModeLabel('inline');
          setIsComputing(false);
        };
        workerRef.current = worker;
        setWorkerModeLabel('worker');
      } catch {
        workerRef.current = null;
        setWorkerModeLabel('inline');
      }
    } else {
      setWorkerModeLabel('inline');
    }

    return () => {
      stopPlayback();
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

  // Dispatch offline comparison whenever inputs change
  useEffect(() => {
    stopPlayback();
    const requestId = ++latestReqIdRef.current;
    const req: ReferenceLabWorkerRequest = {
      requestId,
      signalId,
      modelA,
      modelB,
      speedHz,
      biasVoltage,
      sampleRate,
      uploadedDry,
      uploadedExtRef,
    };

    if (workerRef.current) {
      setIsComputing(true);
      workerRef.current.postMessage(req);
    } else {
      setIsComputing(true);
      const result = computeReferenceLabComparison(req);
      if (latestReqIdRef.current === requestId) {
        setComparison(result);
        setIsComputing(false);
      }
    }
  }, [signalId, modelA, modelB, speedHz, biasVoltage, sampleRate, uploadedDry, uploadedExtRef]);

  // M3.9: Auto-invalidate / reset active ABX session whenever comparison signals,
  // alignment mode, RMS matching, or model configurations change!
  const abxConfigSignature = `${signalId}|${modelA}|${modelB}|${speedHz}|${biasVoltage}|${sampleRate}|${uploadedDry?.name ?? ''}|${uploadedExtRef?.name ?? ''}|${useAlignedView}|${matchRmsLevel}`;
  const prevAbxSigRef = useRef<string>(abxConfigSignature);
  useEffect(() => {
    if (prevAbxSigRef.current !== abxConfigSignature) {
      prevAbxSigRef.current = abxConfigSignature;
      if (abxTrials.length > 0 || heardMs.A > 0 || heardMs.B > 0 || heardMs.X > 0) {
        setAbxTrials([]);
        setHeardMs({ A: 0, B: 0, X: 0 });
        setHiddenX(drawFairBit());
        if (abxEnabled) {
          setAbxResetNotice(
            'ABX session was automatically reset because the compared signals, alignment mode, RMS matching, or model settings changed.'
          );
        }
      }
    }
  }, [abxConfigSignature, abxEnabled, abxTrials.length, heardMs.A, heardMs.B, heardMs.X]);

  // Track meaningful listening duration on A, B, and X while audio is actively playing (M3.9)
  useEffect(() => {
    if (!abxEnabled || !isPlaying) return;
    const interval = window.setInterval(() => {
      setHeardMs((prev) => ({
        ...prev,
        [activeMonitor]: Math.min(2000, prev[activeMonitor] + 100),
      }));
    }, 100);
    return () => window.clearInterval(interval);
  }, [abxEnabled, isPlaying, activeMonitor]);

  // Lazy-compute Notch Trajectory & Amplitude Harmonics when those views are selected
  useEffect(() => {
    if (vizMode === 'notches') {
      setNotchSummary(
        analyzeModulationCycle(
          { sampleRate, speedHz, lfoOffset: biasVoltage, profile: 'paper_reference' },
          24
        )
      );
    } else if (vizMode === 'harmonics' && !harmonicsData) {
      setHarmonicsData(
        analyzeAmplitudeHarmonics([0.05, 0.15, 0.25, 0.5, 1.0], 48000, 1000, 0.325)
      );
    }
  }, [vizMode, sampleRate, speedHz, biasVoltage]);

  // M3.9: Compute RMS-matching gain strictly from the EXACT buffers selected for playback
  // (Raw A/B when useAlignedView=false; Aligned A/B when useAlignedView=true).
  const activeRmsInfo = useMemo(() => {
    if (!comparison) {
      return {
        rmsA: 0,
        rmsB: 0,
        rmsMatchScalar: 1.0,
        rmsMatchGainDb: 0.0,
        alignmentGainDb: 0.0,
      };
    }
    const rmsA = useAlignedView ? comparison.rmsAlignedA : comparison.rmsRawA;
    const rmsB = useAlignedView ? comparison.rmsAlignedB : comparison.rmsRawB;
    const rawRatio = rmsA > 1e-6 && rmsB > 1e-6 ? rmsA / rmsB : 1.0;
    const clampedRatio = Math.min(4.0, Math.max(0.25, rawRatio));
    const effectiveRatio = matchRmsLevel ? clampedRatio : 1.0;
    return {
      rmsA,
      rmsB,
      rmsMatchScalar: effectiveRatio,
      rmsMatchGainDb: 20 * Math.log10(Math.max(1e-6, effectiveRatio)),
      alignmentGainDb: useAlignedView ? comparison.alignment.estimatedGainDb : 0.0,
    };
  }, [comparison, useAlignedView, matchRmsLevel]);

  // Restart playback cleanly if useAlignedView toggles while playing so buffers match selection
  useEffect(() => {
    if (isPlaying) {
      stopPlayback();
    }
  }, [useAlignedView]);

  const updateMonitorGains = (
    target: 'A' | 'B' | 'X',
    rmsScalar: number,
    vol: number,
    xAssign: 'A' | 'B'
  ) => {
    const ctx = labCtxRef.current;
    const gA = gainARef.current;
    const gB = gainBRef.current;
    const gM = masterGainRef.current;
    if (!ctx || !gA || !gB || !gM) return;

    const effective = target === 'X' ? xAssign : target;
    const now = ctx.currentTime;
    gA.gain.setTargetAtTime(effective === 'A' ? 1.0 : 0.0, now, 0.015);
    gB.gain.setTargetAtTime(effective === 'B' ? rmsScalar : 0.0, now, 0.015);
    gM.gain.setTargetAtTime(vol, now, 0.02);
  };

  useEffect(() => {
    updateMonitorGains(activeMonitor, activeRmsInfo.rmsMatchScalar, monitorVolume, hiddenX);
  }, [activeMonitor, activeRmsInfo.rmsMatchScalar, monitorVolume, hiddenX]);

  const startPlayback = async () => {
    if (!comparison) return;
    stopPlayback();

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!labCtxRef.current || labCtxRef.current.state === 'closed') {
      labCtxRef.current = new AudioCtx();
    }
    const ctx = labCtxRef.current;
    if (ctx.state === 'suspended') await ctx.resume();

    const srcArrA = useAlignedView ? comparison.alignment.alignedCandidate : comparison.signalA;
    const srcArrB = useAlignedView ? comparison.alignment.alignedReference : comparison.signalB;
    const len = Math.min(srcArrA.length, srcArrB.length);
    if (len === 0) return;

    const bufA = ctx.createBuffer(1, len, comparison.sampleRate);
    const bufB = ctx.createBuffer(1, len, comparison.sampleRate);
    const chA = bufA.getChannelData(0);
    const chB = bufB.getChannelData(0);
    for (let i = 0; i < len; i++) {
      chA[i] = srcArrA[i];
      chB[i] = srcArrB[i];
    }

    const srcA = ctx.createBufferSource();
    const srcB = ctx.createBufferSource();
    srcA.buffer = bufA;
    srcB.buffer = bufB;
    srcA.loop = true;
    srcB.loop = true;

    const gA = ctx.createGain();
    const gB = ctx.createGain();
    const gM = ctx.createGain();

    srcA.connect(gA);
    srcB.connect(gB);
    gA.connect(gM);
    gB.connect(gM);
    gM.connect(ctx.destination);

    srcARef.current = srcA;
    srcBRef.current = srcB;
    gainARef.current = gA;
    gainBRef.current = gB;
    masterGainRef.current = gM;

    updateMonitorGains(activeMonitor, activeRmsInfo.rmsMatchScalar, monitorVolume, hiddenX);

    const startTime = ctx.currentTime + 0.02;
    playStartTimeRef.current = startTime;
    const playbackDurationSec = len / comparison.sampleRate;
    srcA.start(startTime);
    srcB.start(startTime);
    setIsPlaying(true);

    const tick = () => {
      if (!labCtxRef.current) return;
      const elapsed = Math.max(0, labCtxRef.current.currentTime - playStartTimeRef.current);
      setPlaybackProgress((elapsed % playbackDurationSec) / playbackDurationSec);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const handleWavUpload = async (file: File, target: 'dry' | 'extRef') => {
    setUploadError(null);
    try {
      const ab = await file.arrayBuffer();
      const wav = decodeWavBuffer(ab);
      if (target === 'dry') {
        setUploadedDry({ name: file.name, samples: wav.mono, sampleRate: wav.sampleRate });
      } else {
        setUploadedExtRef({ name: file.name, samples: wav.mono, sampleRate: wav.sampleRate });
        if (modelA !== 'imported_external' && modelB !== 'imported_external') {
          setModelB('imported_external');
        }
      }
    } catch (err) {
      setUploadError(
        `Could not decode ${file.name} as uncompressed WAV: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const MIN_LISTEN_MS = 400;
  const canSubmitAbxVote =
    heardMs.A >= MIN_LISTEN_MS && heardMs.B >= MIN_LISTEN_MS && heardMs.X >= MIN_LISTEN_MS;

  const nextAbxRound = () => {
    setHiddenX(drawFairBit());
    setHeardMs({ A: 0, B: 0, X: 0 });
  };

  const submitAbxVote = (guess: 'A' | 'B') => {
    if (!canSubmitAbxVote) return;
    setAbxResetNotice(null);
    const correct = guess === hiddenX;
    setAbxTrials((prev) => [
      ...prev,
      { trialNumber: prev.length + 1, hiddenX, guess, correct },
    ]);
    nextAbxRound();
  };

  const abxCorrectCount = useMemo(
    () => abxTrials.filter((t) => t.correct).length,
    [abxTrials]
  );
  const abxPValue = useMemo(
    () => exactBinomialPValue(abxCorrectCount, abxTrials.length),
    [abxCorrectCount, abxTrials.length]
  );

  // Canvas Renderer for all 5 Difference Visualizations
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      const y = (h * i) / 6;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (vizMode === 'waveform' && comparison) {
      const arrA = useAlignedView ? comparison.alignment.alignedCandidate : comparison.signalA;
      const arrB = useAlignedView ? comparison.alignment.alignedReference : comparison.signalB;
      const len = Math.min(arrA.length, arrB.length);
      const startIdx = Math.floor((timeZoomStartPct / 100) * len);
      const span = Math.max(64, Math.floor((timeZoomSpanPct / 100) * len));
      const endIdx = Math.min(len, startIdx + span);

      let maxPeak = 0.05;
      for (let i = startIdx; i < endIdx; i++) {
        const a = Math.abs(arrA[i]);
        const b = Math.abs(arrB[i]);
        if (a > maxPeak) maxPeak = a;
        if (b > maxPeak) maxPeak = b;
      }

      const drawTrace = (
        arr: Float64Array,
        color: string,
        yCenter: number,
        yScale: number,
        residualOf?: Float64Array
      ) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        const pts = Math.min(w, endIdx - startIdx);
        for (let px = 0; px < pts; px++) {
          const idx = startIdx + Math.floor((px / pts) * (endIdx - startIdx));
          const val = residualOf ? arr[idx] - residualOf[idx] : arr[idx];
          const x = (px / Math.max(1, pts - 1)) * w;
          const y = yCenter - (val / maxPeak) * yScale;
          if (px === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };

      drawTrace(arrB, '#22d3ee', h * 0.31, h * 0.25);
      drawTrace(arrA, '#f59e0b', h * 0.31, h * 0.25);

      ctx.strokeStyle = '#3f3f46';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.64);
      ctx.lineTo(w, h * 0.64);
      ctx.stroke();
      drawTrace(arrA, '#fb7185', h * 0.82, h * 0.14, arrB);

      ctx.fillStyle = '#e4e4e7';
      ctx.font = '11px monospace';
      ctx.fillText(
        `Model A (Amber) vs Model B (Cyan) [${useAlignedView ? 'ALIGNED' : 'RAW'}]`,
        10,
        16
      );
      ctx.fillStyle = '#fb7185';
      ctx.fillText('Residual (A - B)', 10, h * 0.64 + 14);
      ctx.fillStyle = '#a1a1aa';
      ctx.fillText(
        `Window: ${(startIdx / comparison.sampleRate).toFixed(2)}s – ${(endIdx / comparison.sampleRate).toFixed(2)}s`,
        w - 195,
        16
      );
    } else if (vizMode === 'spectrum' && comparison) {
      const sA = useAlignedView ? comparison.spectrumAlignedA : comparison.spectrumRawA;
      const sB = useAlignedView ? comparison.spectrumAlignedB : comparison.spectrumRawB;
      const fMin = 40;
      const fMax = Math.min(18000, comparison.sampleRate * 0.48);

      const xForFreq = (f: number) => {
        if (logFreqScale) {
          return (
            ((Math.log10(Math.max(fMin, f)) - Math.log10(fMin)) /
              (Math.log10(fMax) - Math.log10(fMin))) *
            w
          );
        }
        return ((f - fMin) / (fMax - fMin)) * w;
      };
      const yForDb = (db: number) => {
        const clamped = Math.max(-110, Math.min(0, db));
        return ((0 - clamped) / 110) * (h * 0.68) + 18;
      };

      const drawSpec = (spec: SpectrumData, color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let started = false;
        for (let k = 1; k < spec.freqsHz.length; k++) {
          const f = spec.freqsHz[k];
          if (f < fMin || f > fMax) continue;
          const x = xForFreq(f);
          const y = yForDb(spec.magDb[k]);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };

      drawSpec(sB, '#22d3ee');
      drawSpec(sA, '#f59e0b');

      ctx.strokeStyle = '#3f3f46';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.74);
      ctx.lineTo(w, h * 0.74);
      ctx.stroke();

      ctx.strokeStyle = '#fb7185';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      let started = false;
      for (let k = 1; k < sA.freqsHz.length; k++) {
        const f = sA.freqsHz[k];
        if (f < fMin || f > fMax) continue;
        const diff = Math.min(40, Math.abs(sA.magDb[k] - sB.magDb[k]));
        const x = xForFreq(f);
        const y = h - 8 - (diff / 40) * (h * 0.2);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.fillStyle = '#e4e4e7';
      ctx.font = '11px monospace';
      ctx.fillText(
        `Spectrum (${logFreqScale ? 'Log' : 'Linear'}, ${useAlignedView ? 'Aligned' : 'Raw'}): A (Amber) vs B (Cyan)`,
        10,
        14
      );
      ctx.fillStyle = '#fb7185';
      ctx.fillText('|A - B| Spectral Diff (0..40 dB)', 10, h * 0.74 + 13);
    } else if (vizMode === 'spectrogram' && comparison) {
      const renderHeat = (stft: SpectrogramData, yTop: number, bandH: number, label: string) => {
        const frames = stft.magDbFrames.length;
        const bins = stft.freqsHz.length;
        if (frames === 0 || bins === 0) return;
        const cellW = w / frames;
        const cellH = bandH / bins;
        for (let t = 0; t < frames; t++) {
          const frame = stft.magDbFrames[t];
          for (let b = 0; b < bins; b += 2) {
            const norm = Math.max(0, Math.min(1, (frame[b] + 95) / 85));
            const r = Math.round(norm * 250);
            const g = Math.round(Math.pow(norm, 1.8) * 180);
            const bl = Math.round((1 - norm) * 90 + norm * 40);
            ctx.fillStyle = `rgb(${r},${g},${bl})`;
            ctx.fillRect(
              t * cellW,
              yTop + bandH - (b + 2) * cellH,
              Math.ceil(cellW),
              Math.ceil(cellH * 2)
            );
          }
        }
        ctx.fillStyle = 'rgba(9,9,11,0.75)';
        ctx.fillRect(6, yTop + 4, 210, 16);
        ctx.fillStyle = '#f4f4f5';
        ctx.font = '11px monospace';
        ctx.fillText(label, 10, yTop + 15);
      };

      renderHeat(comparison.spectrogramA, 0, h * 0.48, 'Model A Spectrogram (0–10 kHz)');
      renderHeat(comparison.spectrogramB, h * 0.52, h * 0.48, 'Model B Spectrogram (0–10 kHz)');
    } else if (vizMode === 'notches' && notchSummary) {
      const pts = notchSummary.trajectory;
      const fMin = 100;
      const fMax = 10000;
      const yFreq = (f: number) =>
        h -
        24 -
        ((Math.log10(Math.max(fMin, Math.min(fMax, f))) - Math.log10(fMin)) /
          (Math.log10(fMax) - Math.log10(fMin))) *
          (h - 48);

      const drawNotchCurve = (
        getter: (p: (typeof pts)[number]) => number | null,
        color: string,
        dashed: boolean = false
      ) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = dashed ? 1.2 : 2.0;
        ctx.setLineDash(dashed ? [4, 4] : []);
        ctx.beginPath();
        let started = false;
        pts.forEach((p, idx) => {
          const f = getter(p);
          if (f === null) return;
          const x = (idx / Math.max(1, pts.length - 1)) * (w - 20) + 10;
          const y = yFreq(f);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      };

      drawNotchCurve((p) => p.theoreticalNotch1Hz, '#71717a', true);
      drawNotchCurve((p) => p.theoreticalNotch2Hz, '#71717a', true);
      drawNotchCurve((p) => p.measuredNotch1Hz, '#f59e0b');
      drawNotchCurve((p) => p.measuredNotch2Hz, '#22d3ee');

      ctx.strokeStyle = '#a855f7';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = (idx / Math.max(1, pts.length - 1)) * (w - 20) + 10;
        const y = h - 10 - ((p.vLfo - 3.0) / 0.5) * 40;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.fillStyle = '#e4e4e7';
      ctx.font = '11px monospace';
      ctx.fillText(
        `Notch 1 (${notchSummary.notch1.minFreqHz.toFixed(0)}–${notchSummary.notch1.maxFreqHz.toFixed(0)} Hz) & Notch 2 (${notchSummary.notch2.minFreqHz.toFixed(0)}–${notchSummary.notch2.maxFreqHz.toFixed(0)} Hz) vs Analytical (dashed)`,
        10,
        15
      );
    } else if (vizMode === 'harmonics' && harmonicsData) {
      const paperPts = harmonicsData.filter((d) => d.jfetModel === 'paper_reference');
      const smoothPts = harmonicsData.filter((d) => d.jfetModel === 'smooth_musical');
      const maxThd = Math.max(8, ...paperPts.map((p) => p.thdPercent));
      const groupW = (w - 60) / paperPts.length;

      paperPts.forEach((p, i) => {
        const s = smoothPts[i];
        const xBase = 40 + i * groupW;
        const hP = (p.thdPercent / maxThd) * (h - 65);
        const hS = ((s?.thdPercent ?? 0) / maxThd) * (h - 65);

        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(xBase + 8, h - 30 - hP, groupW * 0.32, hP);
        ctx.fillStyle = '#22d3ee';
        ctx.fillRect(xBase + 12 + groupW * 0.32, h - 30 - hS, groupW * 0.32, Math.max(2, hS));

        ctx.fillStyle = '#d4d4d8';
        ctx.font = '10px monospace';
        ctx.fillText(`${p.inputAmpVolts}V`, xBase + 14, h - 12);
        ctx.fillStyle = '#fbbf24';
        ctx.fillText(`${p.thdPercent.toFixed(2)}%`, xBase + 6, h - 34 - hP);
      });

      ctx.fillStyle = '#e4e4e7';
      ctx.font = '11px monospace';
      ctx.fillText(
        'THD (%) vs Input Voltage (1 kHz, Frozen 3.25 V): Paper Reference (Amber) vs Smooth Musical (Cyan)',
        10,
        15
      );
    }
  }, [
    vizMode,
    comparison,
    notchSummary,
    harmonicsData,
    useAlignedView,
    logFreqScale,
    timeZoomStartPct,
    timeZoomSpanPct,
  ]);

  const finalStage = comparison
    ? comparison.alignment.stages[comparison.alignment.stages.length - 1]
    : null;

  return (
    <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4 font-mono text-xs">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Sliders className="w-4 h-4 text-amber-400" />
            <span>Reference Listening Lab & Difference Visualizer (M3)</span>
            {isComputing && (
              <span className="inline-flex items-center gap-1 text-[10px] text-amber-300 font-normal">
                <Loader2 className="w-3 h-3 animate-spin" />
                Rendering off-thread...
              </span>
            )}
          </h2>
          <p className="text-[11px] text-zinc-400 font-sans">
            Off-thread Float64 rendering for synchronized A/B/X listening, exact active-buffer RMS matching, symmetric external WAV validation, and progressive alignment.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
            ENGINE: {workerModeLabel === 'worker' ? 'WEB WORKER' : 'INLINE'}
            {comparison ? ` (${comparison.computeTimeMs.toFixed(0)} ms)` : ''}
          </span>
          <span
            className={`px-2 py-0.5 rounded border ${
              uploadedExtRef
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                : 'bg-zinc-800 text-zinc-400 border-zinc-700'
            }`}
          >
            EXT WAV: {uploadedExtRef ? `${uploadedExtRef.name} (${uploadedExtRef.sampleRate} Hz)` : 'NOT IMPORTED'}
          </span>
        </div>
      </div>

      {/* Controls Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-2.5 space-y-1.5">
          <label className="text-[10px] text-zinc-400 uppercase block">1. Evaluation Signal</label>
          <select
            value={signalId}
            onChange={(e) => {
              setUploadedDry(null);
              setSignalId(e.target.value as EvaluationSignalId);
            }}
            className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1.5 text-zinc-100 text-[11px]"
          >
            {EVALUATION_SIGNALS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <label className="flex items-center justify-center gap-1.5 cursor-pointer bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 rounded-lg py-1 text-[10px] text-zinc-300">
            <Upload className="w-3 h-3 text-amber-400" />
            <span>
              {uploadedDry ? `Dry: ${uploadedDry.name} (${uploadedDry.sampleRate}Hz)` : 'Import Dry WAV'}
            </span>
            <input
              type="file"
              accept=".wav,audio/wav"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && handleWavUpload(e.target.files[0], 'dry')}
            />
          </label>
        </div>

        <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-2.5 space-y-1.5">
          <label className="text-[10px] text-amber-400 uppercase block">2. Model A (Candidate)</label>
          <select
            value={modelA}
            onChange={(e) => setModelA(e.target.value as LabModelId)}
            className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1.5 text-zinc-100 text-[11px]"
          >
            {LAB_MODELS.map((m) => (
              <option key={m.id} value={m.id} disabled={m.requiresUpload && !uploadedExtRef}>
                {m.label} {m.requiresUpload && !uploadedExtRef ? '(Import WAV first)' : ''}
              </option>
            ))}
          </select>
          <div className="text-[10px] text-zinc-500">
            Active Fs: {comparison?.sampleRate ?? sampleRate} Hz (Float64)
          </div>
        </div>

        <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-2.5 space-y-1.5">
          <label className="text-[10px] text-cyan-400 uppercase block">3. Model B (Reference)</label>
          <select
            value={modelB}
            onChange={(e) => setModelB(e.target.value as LabModelId)}
            className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1.5 text-zinc-100 text-[11px]"
          >
            {LAB_MODELS.map((m) => (
              <option key={m.id} value={m.id} disabled={m.requiresUpload && !uploadedExtRef}>
                {m.label} {m.requiresUpload && !uploadedExtRef ? '(Not Imported)' : ''}
              </option>
            ))}
          </select>
          <label className="flex items-center justify-center gap-1.5 cursor-pointer bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 rounded-lg py-1 text-[10px] text-cyan-300">
            <Upload className="w-3 h-3" />
            <span>Import External Ref WAV (A or B)</span>
            <input
              type="file"
              accept=".wav,audio/wav"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && handleWavUpload(e.target.files[0], 'extRef')}
            />
          </label>
        </div>

        <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-2.5 space-y-1.5">
          <div className="flex justify-between text-[10px] text-zinc-400">
            <span>LFO RATE</span>
            <span className="text-amber-400">{speedHz.toFixed(3)} Hz</span>
          </div>
          <input
            type="range"
            min={0.2}
            max={8.0}
            step={0.025}
            value={speedHz}
            onChange={(e) => setSpeedHz(parseFloat(e.target.value))}
            className="w-full accent-amber-500 h-1.5"
          />
          <div className="flex justify-between text-[10px] text-zinc-400">
            <span>BIAS</span>
            <span className="text-zinc-200">{biasVoltage.toFixed(2)} V</span>
          </div>
          <input
            type="range"
            min={3.05}
            max={3.45}
            step={0.01}
            value={biasVoltage}
            onChange={(e) => setBiasVoltage(parseFloat(e.target.value))}
            className="w-full accent-orange-500 h-1.5"
          />
        </div>
      </div>

      {/* Explicit Resampling & Duration Transformation Warnings (M3.9) */}
      {comparison && comparison.warnings.length > 0 && (
        <div className="bg-amber-950/40 border border-amber-500/30 text-amber-200 px-3 py-2 rounded-lg text-[11px] space-y-1">
          {comparison.warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {uploadError && (
        <div className="bg-rose-950/60 border border-rose-500/40 text-rose-200 px-3 py-2 rounded-lg text-[11px] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{uploadError}</span>
        </div>
      )}

      {/* Synchronized Offline A/B/X Transport Bar */}
      <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              onClick={isPlaying ? stopPlayback : startPlayback}
              disabled={!comparison || isComputing}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold text-xs disabled:opacity-50 ${
                isPlaying
                  ? 'bg-rose-500 text-white'
                  : 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
              }`}
            >
              {isPlaying ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlaying ? 'STOP' : 'PLAY SYNC LOOP'}</span>
            </button>

            <div className="flex items-center bg-zinc-900 border border-zinc-700 rounded-lg p-0.5">
              {(['A', 'B'] as const).map((slot) => (
                <button
                  key={slot}
                  onClick={() => setActiveMonitor(slot)}
                  className={`px-3 py-1 rounded-md font-bold transition-all ${
                    activeMonitor === slot
                      ? slot === 'A'
                        ? 'bg-amber-500 text-zinc-950'
                        : 'bg-cyan-400 text-zinc-950'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Listen {slot}
                </button>
              ))}
              {abxEnabled && (
                <button
                  onClick={() => setActiveMonitor('X')}
                  className={`px-3 py-1 rounded-md font-bold transition-all ${
                    activeMonitor === 'X'
                      ? 'bg-purple-500 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Listen X
                </button>
              )}
            </div>
          </div>

          {/* Playback Timeline Progress */}
          <div className="flex-1 min-w-[120px] flex items-center gap-2">
            <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-amber-400 transition-all duration-75"
                style={{ width: `${Math.round(playbackProgress * 100)}%` }}
              />
            </div>
            <span className="text-[10px] text-zinc-400 w-12 text-right">
              {comparison ? `${(playbackProgress * comparison.durationSec).toFixed(1)}s` : '0.0s'}
            </span>
          </div>

          {/* Level Match, Volume & ABX Toggle */}
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <label className="flex items-center gap-1.5 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={matchRmsLevel}
                onChange={(e) => setMatchRmsLevel(e.target.checked)}
                className="accent-amber-500"
              />
              <span>RMS Match</span>
            </label>

            <div className="flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-zinc-400" />
              <input
                type="range"
                min={0.05}
                max={1.0}
                step={0.05}
                value={monitorVolume}
                onChange={(e) => setMonitorVolume(parseFloat(e.target.value))}
                className="w-16 accent-amber-500 h-1.5"
              />
            </div>

            <button
              onClick={() => {
                const next = !abxEnabled;
                setAbxEnabled(next);
                setAbxResetNotice(null);
                if (next) nextAbxRound();
                else if (activeMonitor === 'X') setActiveMonitor('A');
              }}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-bold ${
                abxEnabled
                  ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                  : 'bg-zinc-900 text-zinc-400 border-zinc-700 hover:text-white'
              }`}
            >
              <Shuffle className="w-3 h-3" />
              <span>Blind ABX</span>
            </button>
          </div>
        </div>

        {/* M3.9 Transparent Gain Reporting Strip (no hidden double-compensation) */}
        {comparison && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-zinc-800/80 text-[10px] text-zinc-400">
            <span>
              Playback Buffers: <strong className="text-zinc-200">{useAlignedView ? 'Aligned' : 'Raw Unaligned'}</strong> ·
              RMS(A)={activeRmsInfo.rmsA.toFixed(4)} · RMS(B)={activeRmsInfo.rmsB.toFixed(4)}
            </span>
            <span>
              Alignment Gain: <strong className="text-zinc-200">{activeRmsInfo.alignmentGainDb >= 0 ? '+' : ''}{activeRmsInfo.alignmentGainDb.toFixed(2)} dB</strong> ·
              Playback RMS-Match Gain (on B):{' '}
              <strong className="text-amber-300">
                {matchRmsLevel
                  ? `${activeRmsInfo.rmsMatchGainDb >= 0 ? '+' : ''}${activeRmsInfo.rmsMatchGainDb.toFixed(2)} dB`
                  : '0.00 dB (OFF)'}
              </strong>
            </span>
          </div>
        )}
      </div>

      {/* M3.9 Exploratory Blind ABX Trial Panel */}
      {abxEnabled && (
        <div className="bg-purple-950/20 border border-purple-500/30 rounded-xl p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] text-purple-200 font-bold">
              Exploratory Blind ABX — Score: {abxCorrectCount} / {abxTrials.length}
              {abxTrials.length > 0 && (
                <span className="ml-2 font-normal text-purple-300">
                  (one-sided binomial p = {abxPValue < 0.0001 ? '<0.0001' : abxPValue.toFixed(4)})
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => submitAbxVote('A')}
                disabled={!canSubmitAbxVote}
                title={
                  canSubmitAbxVote
                    ? 'Submit guess: hidden X is Model A'
                    : 'Listen to A, B, and X during playback (>= 0.4 s each) before voting'
                }
                className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-40 disabled:cursor-not-allowed border border-amber-500/40 text-amber-200 text-[11px] font-bold"
              >
                Vote: X = A
              </button>
              <button
                onClick={() => submitAbxVote('B')}
                disabled={!canSubmitAbxVote}
                title={
                  canSubmitAbxVote
                    ? 'Submit guess: hidden X is Model B'
                    : 'Listen to A, B, and X during playback (>= 0.4 s each) before voting'
                }
                className="px-2.5 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 disabled:opacity-40 disabled:cursor-not-allowed border border-cyan-500/40 text-cyan-200 text-[11px] font-bold"
              >
                Vote: X = B
              </button>
              <button
                onClick={() => {
                  setAbxTrials([]);
                  setAbxResetNotice(null);
                  nextAbxRound();
                }}
                className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[10px] flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            <span className="text-zinc-400">Trial listening gate (&ge;0.4s each while playing):</span>
            {(['A', 'B', 'X'] as const).map((slot) => {
              const ok = heardMs[slot] >= MIN_LISTEN_MS;
              return (
                <span
                  key={slot}
                  className={`px-1.5 py-0.5 rounded border ${
                    ok
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-700'
                  }`}
                >
                  {slot}: {ok ? 'HEARD' : `${(heardMs[slot] / 1000).toFixed(1)}s`}
                </span>
              );
            })}
          </div>

          {abxResetNotice && (
            <div className="text-[10px] text-amber-300 bg-amber-950/40 border border-amber-500/30 rounded px-2 py-1">
              {abxResetNotice}
            </div>
          )}

          <p className="text-[10px] text-zinc-400 font-sans">
            Disclaimer: Exploratory listening tool only. A small or non-significant A/B/X session (e.g. p &ge; 0.05 or &lt;16 independent trials) does NOT prove perceptual transparency or equivalence.
          </p>
        </div>
      )}

      {/* Visualization Mode Switcher + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 bg-zinc-950 border border-zinc-800 p-1 rounded-lg text-[11px]">
          {(
            [
              ['waveform', 'Waveform & Residual'],
              ['spectrum', 'Spectrum & Diff (dB)'],
              ['spectrogram', 'Spectrogram'],
              ['notches', 'Notch Trajectory'],
              ['harmonics', 'Amp Harmonics'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setVizMode(id)}
              className={`px-2.5 py-1 rounded-md transition-all ${
                vizMode === id
                  ? 'bg-amber-500 text-zinc-950 font-bold'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-[10px] text-zinc-300">
          {(vizMode === 'waveform' || vizMode === 'spectrum') && (
            <label className="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={useAlignedView}
                onChange={(e) => setUseAlignedView(e.target.checked)}
                className="accent-amber-500"
              />
              <span>Aligned + Gain Comp</span>
            </label>
          )}
          {vizMode === 'spectrum' && (
            <label className="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={logFreqScale}
                onChange={(e) => setLogFreqScale(e.target.checked)}
                className="accent-amber-500"
              />
              <span>Log Freq</span>
            </label>
          )}
          {vizMode === 'waveform' && (
            <div className="flex items-center gap-1.5">
              <span>Zoom:</span>
              <input
                type="range"
                min={5}
                max={100}
                step={5}
                value={timeZoomSpanPct}
                onChange={(e) => setTimeZoomSpanPct(parseInt(e.target.value, 10))}
                className="w-16 accent-amber-500 h-1"
              />
              <span>Pos:</span>
              <input
                type="range"
                min={0}
                max={Math.max(0, 100 - timeZoomSpanPct)}
                step={2}
                value={timeZoomStartPct}
                onChange={(e) => setTimeZoomStartPct(parseInt(e.target.value, 10))}
                className="w-16 accent-amber-500 h-1"
              />
            </div>
          )}
        </div>
      </div>

      {/* Main Difference Canvas */}
      <canvas
        ref={canvasRef}
        width={760}
        height={240}
        className="w-full h-60 rounded-xl border border-zinc-800 bg-zinc-950"
      />

      {/* Progressive 4-Stage Quantitative Alignment Table */}
      {comparison && (
        <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-zinc-200 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-emerald-400" />
              <span>Progressive Alignment Metrics (Raw → Delay → Polarity → Gain)</span>
            </span>
            <span
              className={`text-[10px] px-2 py-0.5 rounded font-bold ${
                comparison.alignment.comparable
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              }`}
            >
              {comparison.alignment.comparable ? 'ALIGNED' : 'INCONCLUSIVE'} · lag=
              {comparison.alignment.estimatedLagSamples} samp · pol=
              {comparison.alignment.estimatedPolarity > 0 ? '+1' : '-1'} · gain=
              {comparison.alignment.estimatedGainDb.toFixed(2)} dB
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[10px] text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-800 text-zinc-500">
                  <th className="py-1 pr-2">Stage</th>
                  <th className="py-1 px-2 text-right">MSE</th>
                  <th className="py-1 px-2 text-right">NRMSE (%)</th>
                  <th className="py-1 px-2 text-right">SNR (dB)</th>
                  <th className="py-1 px-2 text-right">Pearson r</th>
                  <th className="py-1 pl-2 text-right">Active Spec MAE (dB)</th>
                </tr>
              </thead>
              <tbody>
                {comparison.alignment.stages.map((st) => (
                  <tr key={st.stage} className="border-b border-zinc-900 text-zinc-300">
                    <td className="py-1 pr-2 font-semibold text-zinc-200">{st.stage}</td>
                    <td className="py-1 px-2 text-right">{st.waveform.mse.toExponential(2)}</td>
                    <td className="py-1 px-2 text-right">{st.waveform.nrmsePercent.toFixed(2)}%</td>
                    <td className="py-1 px-2 text-right">{st.waveform.snrDb.toFixed(2)}</td>
                    <td className="py-1 px-2 text-right">
                      {st.waveform.pearsonCorrelation.toFixed(5)}
                    </td>
                    <td className="py-1 pl-2 text-right">
                      {st.spectral.activeSpectralMaeDb.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {finalStage && (
            <div className="text-[10px] text-zinc-500 flex items-center gap-1.5">
              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
              <span>
                Zero DTW/time-warping applied. Metrics computed offline on raw float64 DSP buffers (real-time smoothing and monitoring dynamics excluded).
              </span>
            </div>
          )}
        </div>
      )}

      {/* Curated Musical & Calibration Presets Bar */}
      <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 space-y-2">
        <div className="flex items-center justify-between text-[11px] text-zinc-300 font-bold">
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>Evaluation Presets (Canonical vs Creative)</span>
          </span>
          <span className="text-[10px] text-zinc-500 font-normal">
            Click to apply atomically to live pedal & lab rate/bias
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {M2_MUSICAL_PRESETS.map((preset) => (
            <button
              key={preset.id}
              title={`${preset.description} (${preset.disclaimer})`}
              onClick={() => {
                if (preset.config.speedHz !== undefined) setSpeedHz(preset.config.speedHz);
                if (preset.config.lfoOffset !== undefined) setBiasVoltage(preset.config.lfoOffset);
                onApplyPresetToLivePedal?.(preset);
              }}
              className={`px-2 py-1 rounded-lg border text-[10px] transition-all ${
                preset.classification === 'canonical_reference'
                  ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border-emerald-500/30 font-bold'
                  : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border-zinc-700'
              }`}
            >
              {preset.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
