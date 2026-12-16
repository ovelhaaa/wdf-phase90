import React, { useState, useRef, useEffect } from 'react';
import { Play, CheckCircle, Award, BarChart3, Activity, Clock } from 'lucide-react';
import { runPaperBenchmark, BenchmarkResult } from '../dsp/benchmarkRunner';

export const BenchmarkView: React.FC = () => {
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<BenchmarkResult | null>(null);

  const scopeCanvasRef = useRef<HTMLCanvasElement>(null);
  const dftCanvasRef = useRef<HTMLCanvasElement>(null);

  const handleRunBenchmark = () => {
    setIsRunning(true);
    setProgress(0);
    // Use timeout to allow UI update
    setTimeout(() => {
      try {
        const res = runPaperBenchmark((p) => setProgress(p));
        setResult(res);
      } catch (err) {
        console.error('Benchmark failed:', err);
      } finally {
        setIsRunning(false);
      }
    }, 50);
  };

  // Draw Figure 7 (Time Domain, last 50 ms)
  useEffect(() => {
    if (!result || !scopeCanvasRef.current) return;
    const canvas = scopeCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const centerY = height / 2;

    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, width, height);

    // Grid
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);

    for (let x = 0; x <= width; x += width / 10) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y <= height; y += height / 6) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Zero axis
    ctx.strokeStyle = '#334155';
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(width, centerY);
    ctx.stroke();

    // Plot Vin (Green dashed)
    const points = result.timeArray.length;
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.4)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    for (let i = 0; i < points; i++) {
      const x = (i / (points - 1)) * width;
      const y = centerY - result.vinArray[i] * (height * 0.35);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Plot Vout (WDF Simulation, Continuous Blue as in Fig. 7 of paper)
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i < points; i++) {
      const x = (i / (points - 1)) * width;
      const y = centerY - result.voutArray[i] * (height * 0.35);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Axis labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px monospace';
    ctx.fillText('0.95 s', 5, height - 6);
    ctx.fillText('0.975 s', width / 2 - 20, height - 6);
    ctx.fillText('1.00 s', width - 45, height - 6);
    ctx.fillText('+1.0 V', 5, 14);
    ctx.fillText('-1.0 V', 5, height - 16);
  }, [result]);

  // Draw Figure 8 (DFT / Frequency Spectrum)
  useEffect(() => {
    if (!result || !dftCanvasRef.current) return;
    const canvas = dftCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;

    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, width, height);

    const minFreq = 100;
    const maxFreq = 20000;
    const logMin = Math.log10(minFreq);
    const logMax = Math.log10(maxFreq);

    const minDb = -80;
    const maxDb = 10;

    const freqToX = (f: number) => {
      const logF = Math.log10(Math.max(minFreq, Math.min(maxFreq, f)));
      return ((logF - logMin) / (logMax - logMin)) * width;
    };

    const dbToY = (db: number) => {
      const clamped = Math.max(minDb, Math.min(maxDb, db));
      return height - ((clamped - minDb) / (maxDb - minDb)) * height;
    };

    // Grid
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    [100, 1000, 10000].forEach((f) => {
      const x = freqToX(f);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '10px monospace';
      ctx.fillText(`${f >= 1000 ? `${f / 1000}k` : f} Hz`, x + 3, height - 6);
    });

    [-60, -40, -20, 0].forEach((db) => {
      const y = dbToY(db);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '10px monospace';
      ctx.fillText(`${db} dB`, 5, y - 4);
    });
    ctx.setLineDash([]);

    // Plot DFT Curve
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    const len = result.freqArray.length;
    for (let i = 0; i < len; i++) {
      const x = freqToX(result.freqArray[i]);
      const y = dbToY(result.magDbArray[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, [result]);

  return (
    <div className="flex flex-col bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden shadow-lg p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between pb-3 border-b border-zinc-800">
        <div>
          <h3 className="font-mono font-bold text-amber-400 text-sm flex items-center gap-2">
            <Award className="w-4 h-4" />
            DAFx24 SECTION 5 PAPER BENCHMARK
          </h3>
          <p className="text-zinc-400 text-xs">
            Direct reproduction of Section 5 experiment: 1 kHz Sine, 96 kHz fs, 1.0 s duration
          </p>
        </div>

        <button
          onClick={handleRunBenchmark}
          disabled={isRunning}
          className="flex items-center gap-2 bg-amber-500 hover:bg-amber-400 disabled:bg-zinc-800 text-zinc-950 font-mono font-bold text-xs px-4 py-2 rounded-lg transition-all shadow"
        >
          {isRunning ? (
            <>
              <Clock className="w-3.5 h-3.5 animate-spin" />
              Running Benchmark ({progress}%)...
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              Run 96 kHz Paper Validation
            </>
          )}
        </button>
      </div>

      {/* Info & Parameters Card */}
      <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono">
        <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800">
          <span className="text-zinc-500 text-[10px] block">TEST INPUT SIGNAL</span>
          <span className="text-zinc-200 font-bold">1.0 V @ 1 kHz Sine</span>
          <span className="text-zinc-500 text-[10px] block mt-1">Vin = A sin(2πk f0/fs)</span>
        </div>

        <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800">
          <span className="text-zinc-500 text-[10px] block">SAMPLING RATE</span>
          <span className="text-zinc-200 font-bold">96,000 Hz</span>
          <span className="text-zinc-500 text-[10px] block mt-1">N = 96,000 samples</span>
        </div>

        <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800">
          <span className="text-zinc-500 text-[10px] block">LFO SPECIFICATION</span>
          <span className="text-zinc-200 font-bold">2 Hz Triangle (65% Duty)</span>
          <span className="text-zinc-500 text-[10px] block mt-1">Offset: 3.25V, Amp: 0.15V</span>
        </div>

        <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800">
          <span className="text-zinc-500 text-[10px] block">PAPER-REPORTED (DAFx24)</span>
          <span className="text-zinc-300 font-bold">MSE = 4.1 × 10⁻⁴ / 1.62 dB</span>
          <span className="text-amber-400/90 text-[10px] block mt-1">
            Authors MATLAB vs LTspice (not local)
          </span>
        </div>
      </div>

      {/* Results View */}
      {result ? (
        <div className="mt-4 space-y-4">
          {/* Separated Metric Panels: Local Computed vs Pending External Reference */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            <div className="bg-emerald-950/40 border border-emerald-800/60 p-3 rounded-lg space-y-1 text-emerald-200">
              <div className="flex items-center gap-2 font-bold text-emerald-400">
                <CheckCircle className="w-4 h-4" />
                <span>LOCAL COMPUTED METRICS (paper_reference)</span>
              </div>
              <div>
                Time: <strong>{result.localComputedMetrics.computeTimeMs.toFixed(1)} ms</strong> ·{' '}
                <strong>{(result.localComputedMetrics.samplesPerSecond / 1000).toFixed(0)} kS/s</strong>{' '}
                ({result.localComputedMetrics.realtimeFactor.toFixed(1)}x real-time @ 96 kHz)
              </div>
              <div className="text-[11px] text-zinc-300">
                Window [0.95–1.00 s]: Peak {result.localComputedMetrics.peakNegativeVoltage.toFixed(3)} V to +
                {result.localComputedMetrics.peakPositiveVoltage.toFixed(3)} V · RMS{' '}
                {result.localComputedMetrics.rmsVoltage.toFixed(3)} V · 1 kHz:{' '}
                {result.localComputedMetrics.fundamental1kHzDb.toFixed(2)} dBV
              </div>
              <div className="text-[10px] text-zinc-400">
                Node DC means: V1 = {result.localComputedMetrics.v1MeanAbsoluteVolts.toFixed(3)} V, V2 ={' '}
                {result.localComputedMetrics.v2MeanAbsoluteVolts.toFixed(3)} V, Vout DC ={' '}
                {result.localComputedMetrics.dcOffsetWindowVolts.toExponential(2)} V
              </div>
            </div>

            <div className="bg-zinc-950 border border-amber-800/50 p-3 rounded-lg space-y-1 text-zinc-300">
              <div className="flex items-center justify-between font-bold text-amber-400">
                <span>EXTERNAL REFERENCE COMPARISON</span>
                <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-amber-950/80 border border-amber-700/60">
                  {result.externalReferenceComparison.status}
                </span>
              </div>
              {result.externalReferenceComparison.status === 'computed' ? (
                <div className="text-[11px]">
                  Source: <strong>{result.externalReferenceComparison.referenceSource}</strong> · Local MSE ={' '}
                  <strong>{result.externalReferenceComparison.mse?.toExponential(3)}</strong>
                  {result.externalReferenceComparison.maeDb !== null && (
                    <> · Local MAE = <strong>{result.externalReferenceComparison.maeDb.toFixed(2)} dB</strong></>
                  )}
                </div>
              ) : (
                <div className="text-[11px] text-zinc-400 leading-snug">
                  {result.externalReferenceComparison.note}
                </div>
              )}
              <div className="text-[10px] text-zinc-500">
                Spectrum normalization: {result.localComputedMetrics.windowNormalization}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Figure 7 Reproduction */}
            <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800">
              <div className="flex justify-between items-center mb-2">
                <span className="font-mono text-xs font-bold text-amber-400">
                  FIGURE 7: Output Voltage Vout (Last 50 ms: 0.95s to 1.00s)
                </span>
                <span className="text-[10px] font-mono text-cyan-400">
                  Continuous Blue: WDF Model
                </span>
              </div>
              <div className="h-56 w-full">
                <canvas
                  ref={scopeCanvasRef}
                  width={520}
                  height={220}
                  className="w-full h-full block rounded"
                />
              </div>
            </div>

            {/* Figure 8 Reproduction */}
            <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800">
              <div className="flex justify-between items-center mb-2">
                <span className="font-mono text-xs font-bold text-amber-400">
                  FIGURE 8: Discrete Fourier Transform (DFT Spectrum)
                </span>
                <span className="text-[10px] font-mono text-cyan-400">
                  Frequency Response (dB)
                </span>
              </div>
              <div className="h-56 w-full">
                <canvas
                  ref={dftCanvasRef}
                  width={520}
                  height={220}
                  className="w-full h-full block rounded"
                />
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-6 py-12 border-2 border-dashed border-zinc-800 rounded-xl flex flex-col items-center justify-center text-center">
          <Activity className="w-8 h-8 text-zinc-600 mb-2" />
          <h4 className="text-zinc-300 font-mono text-sm font-semibold">
            Ready to execute the DAFx24 experimental validation protocol
          </h4>
          <p className="text-zinc-500 text-xs mt-1 max-w-md">
            Click &quot;Run 96 kHz Paper Validation&quot; above to simulate 96,000 samples of the WDF algorithm and render the exact waveforms of Figure 7 and Figure 8.
          </p>
        </div>
      )}
    </div>
  );
};
