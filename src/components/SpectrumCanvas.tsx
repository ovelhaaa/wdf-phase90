import React, { useRef, useEffect } from 'react';
import { AudioEngine } from '../dsp/audioEngine';
import { WDFSampleDiagnostics } from '../dsp/wdfPhase90';

interface SpectrumCanvasProps {
  engine: AudioEngine;
  isBypassed: boolean;
  diagnostics?: WDFSampleDiagnostics;
}

export const SpectrumCanvas: React.FC<SpectrumCanvasProps> = ({
  engine,
  isBypassed,
  diagnostics,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputFftRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const outputFftRef = useRef<Float32Array<ArrayBuffer> | null>(null);

  useEffect(() => {
    let animId: number;

    const render = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const width = canvas.width;
      const height = canvas.height;

      // Dark technical background
      ctx.fillStyle = '#090d16';
      ctx.fillRect(0, 0, width, height);

      // Frequency range: 20 Hz to 20,000 Hz (log scale)
      const minFreq = 20;
      const maxFreq = 20000;
      const logMin = Math.log10(minFreq);
      const logMax = Math.log10(maxFreq);

      const freqToX = (f: number): number => {
        const logF = Math.log10(Math.max(minFreq, Math.min(maxFreq, f)));
        return ((logF - logMin) / (logMax - logMin)) * width;
      };

      // Decibel range: -70 dB to +10 dB
      const minDb = -70;
      const maxDb = 10;
      const dbToY = (db: number): number => {
        const clamped = Math.max(minDb, Math.min(maxDb, db));
        return height - ((clamped - minDb) / (maxDb - minDb)) * height;
      };

      // Draw Log Grid
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      const gridFreqs = [50, 100, 200, 500, 1000, 2000, 5000, 10000];

      gridFreqs.forEach((f) => {
        const x = freqToX(f);
        ctx.beginPath();
        ctx.setLineDash([2, 3]);
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();

        ctx.fillStyle = '#64748b';
        ctx.font = '10px monospace';
        const label = f >= 1000 ? `${f / 1000}k` : `${f}`;
        ctx.fillText(label, x + 3, height - 6);
      });

      // Horizontal dB Grid
      const dbSteps = [-60, -40, -20, 0];
      dbSteps.forEach((db) => {
        const y = dbToY(db);
        ctx.beginPath();
        ctx.setLineDash([2, 3]);
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();

        ctx.fillStyle = '#64748b';
        ctx.font = '10px monospace';
        ctx.fillText(`${db}dB`, 6, y - 4);
      });
      ctx.setLineDash([]);

      // Fetch FFT Data using preallocated scratch buffers (zero per-frame allocations)
      if (engine.inputAnalyser && engine.outputAnalyser) {
        const fftSize = engine.outputAnalyser.frequencyBinCount;
        if (!inputFftRef.current || inputFftRef.current.length !== fftSize) {
          inputFftRef.current = new Float32Array(fftSize);
        }
        if (!outputFftRef.current || outputFftRef.current.length !== fftSize) {
          outputFftRef.current = new Float32Array(fftSize);
        }
        const inputFft = inputFftRef.current;
        const outputFft = outputFftRef.current;

        engine.inputAnalyser.getFloatFrequencyData(inputFft);
        engine.outputAnalyser.getFloatFrequencyData(outputFft);

        const sampleRate = engine.wdf.fs;
        const binWidth = sampleRate / (fftSize * 2);

        // 1. Draw Input Spectrum (Dim Green)
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let first = true;
        for (let i = 1; i < fftSize; i++) {
          const freq = i * binWidth;
          if (freq < minFreq) continue;
          if (freq > maxFreq) break;
          const x = freqToX(freq);
          const y = dbToY(inputFft[i]);
          if (first) {
            ctx.moveTo(x, y);
            first = false;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();

        // 2. Draw Output Spectrum (Vivid Orange / Amber)
        ctx.strokeStyle = isBypassed ? '#22c55e' : '#f97316';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        first = true;
        for (let i = 1; i < fftSize; i++) {
          const freq = i * binWidth;
          if (freq < minFreq) continue;
          if (freq > maxFreq) break;
          const x = freqToX(freq);
          const y = dbToY(outputFft[i]);
          if (first) {
            ctx.moveTo(x, y);
            first = false;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }

      // Draw Theoretical Notch Frequencies from Eq (10)
      if (diagnostics && diagnostics.breakFreqs && !isBypassed) {
        diagnostics.breakFreqs.forEach((freq, idx) => {
          if (freq >= minFreq && freq <= maxFreq) {
            const x = freqToX(freq);

            // Vertical indicator line for the dynamic notch
            ctx.strokeStyle = 'rgba(239, 68, 68, 0.7)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 2]);
            ctx.beginPath();
            ctx.moveTo(x, 15);
            ctx.lineTo(x, height - 20);
            ctx.stroke();
            ctx.setLineDash([]);

            // Marker flag at top
            ctx.fillStyle = '#ef4444';
            ctx.fillRect(x - 22, 2, 44, 14);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 9px monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`wb${idx + 1}: ${Math.round(freq)}`, x, 12);
            ctx.textAlign = 'start';
          }
        });
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [engine, isBypassed, diagnostics]);

  return (
    <div className="flex flex-col bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden shadow-lg">
      <div className="flex flex-wrap items-center justify-between px-4 py-2.5 bg-zinc-950/80 border-b border-zinc-800 text-xs text-zinc-300">
        <div className="flex items-center gap-2">
          <span className="font-mono font-bold text-orange-400">SPECTRUM ANALYZER</span>
          <span className="text-zinc-500 font-mono text-[11px]">(Notch Sweeps / Fig. 8)</span>
        </div>

        <div className="flex items-center gap-4 text-[11px] font-mono">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-emerald-500/60 inline-block" />
            <span className="text-zinc-400">Input Spectrum</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-orange-500 inline-block" />
            <span className="text-zinc-200">Phaser Output (Notches)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 bg-red-500 inline-block rounded-sm" />
            <span className="text-red-400">wb Notch Marker</span>
          </div>
        </div>
      </div>

      <div className="relative w-full h-64 sm:h-72 bg-black">
        <canvas
          ref={canvasRef}
          width={800}
          height={320}
          className="w-full h-full block"
        />
      </div>

      <div className="px-4 py-1.5 bg-zinc-950 border-t border-zinc-800 text-[11px] font-mono text-zinc-400 flex items-center justify-between">
        <span>Logarithmic Frequency: 20 Hz - 20 kHz</span>
        <span>
          Theoretical Break Freq: &omega;b = 1 / ((R5 || RJFET) &times; C2)
        </span>
        <span>4 All-Pass Units = 2 Deep Phase Notches</span>
      </div>
    </div>
  );
};
