import React, { useRef, useEffect, useState } from 'react';
import { Play, Pause, ZoomIn, ZoomOut, Layers } from 'lucide-react';
import { AudioEngine } from '../dsp/audioEngine';

interface OscilloscopeCanvasProps {
  engine: AudioEngine;
  isBypassed: boolean;
}

export const OscilloscopeCanvas: React.FC<OscilloscopeCanvasProps> = ({ engine, isBypassed }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [timeDiv, setTimeDiv] = useState(1); // 1 = normal, 2 = 2x zoom in, 0.5 = zoom out
  const [voltScale, setVoltScale] = useState(1.0);
  const [showVin, setShowVin] = useState(true);
  const [showVout, setShowVout] = useState(true);
  const [showV2, setShowV2] = useState(true);

  useEffect(() => {
    let animId: number;

    const render = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const width = canvas.width;
      const height = canvas.height;
      const centerY = height / 2;

      // Dark CRT oscilloscope phosphor background
      ctx.fillStyle = '#090d16';
      ctx.fillRect(0, 0, width, height);

      // Oscilloscope reticle grid
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      const numGridX = 10;
      const numGridY = 8;

      for (let i = 0; i <= numGridX; i++) {
        const x = (i / numGridX) * width;
        ctx.beginPath();
        ctx.setLineDash([2, 4]);
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }

      for (let j = 0; j <= numGridY; j++) {
        const y = (j / numGridY) * height;
        ctx.beginPath();
        ctx.setLineDash([2, 4]);
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      // Center crosshair axes
      ctx.setLineDash([]);
      ctx.strokeStyle = '#334155';
      ctx.beginPath();
      ctx.moveTo(0, centerY);
      ctx.lineTo(width, centerY);
      ctx.moveTo(width / 2, 0);
      ctx.lineTo(width / 2, height);
      ctx.stroke();

      // Read circular buffers from audio engine
      const bufVin = engine.oscTimeVin;
      const bufVout = engine.oscTimeVout;
      const bufV2 = engine.oscTimeV2;
      const bufferLen = bufVin.length;

      // Simple zero-crossing trigger on Vout or Vin to stabilize waveform
      let triggerOffset = 0;
      for (let i = 0; i < bufferLen - 200; i++) {
        if (bufVin[i] < 0 && bufVin[i + 1] >= 0) {
          triggerOffset = i;
          break;
        }
      }

      const pointsToDraw = Math.floor(width * (1 / timeDiv));
      const step = Math.max(1, pointsToDraw / width);

      const drawSignal = (buffer: Float32Array, color: string, lineWidth: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();

        for (let x = 0; x < width; x++) {
          const sampleIdx = (triggerOffset + Math.floor(x * step)) % bufferLen;
          const val = buffer[sampleIdx] * voltScale;
          const y = centerY - val * (height * 0.38);

          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };

      // 1. Wet Phase-Shifted Output (V2) - Cyan (from stage cascade)
      if (showV2 && !isBypassed) {
        drawSignal(bufV2, 'rgba(6, 182, 212, 0.75)', 1.5);
      }

      // 2. Input Signal (Vin) - Green
      if (showVin) {
        drawSignal(bufVin, '#22c55e', 1.8);
      }

      // 3. Pedal Output (Vout) - Amber / Orange (matches Fig. 7 blue/red comparison)
      if (showVout) {
        drawSignal(bufVout, '#f59e0b', 2.2);
      }

      if (!isPaused) {
        animId = requestAnimationFrame(render);
      }
    };

    if (!isPaused) {
      animId = requestAnimationFrame(render);
    }

    return () => cancelAnimationFrame(animId);
  }, [engine, isPaused, timeDiv, voltScale, showVin, showVout, showV2, isBypassed]);

  return (
    <div className="flex flex-col bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden shadow-lg">
      {/* Scope Header */}
      <div className="flex flex-wrap items-center justify-between px-4 py-2.5 bg-zinc-950/80 border-b border-zinc-800 text-xs text-zinc-300">
        <div className="flex items-center gap-2">
          <span className="font-mono font-bold text-amber-400">OSCILLOSCOPE</span>
          <span className="text-zinc-500 font-mono text-[11px]">(Time Domain / Fig. 7)</span>
        </div>

        {/* Legend Channels */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setShowVin(!showVin)}
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded font-mono text-[11px] transition-all ${
              showVin ? 'bg-emerald-950 text-emerald-400 border border-emerald-800' : 'text-zinc-600 line-through'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500" /> Vin (Input)
          </button>

          <button
            onClick={() => setShowVout(!showVout)}
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded font-mono text-[11px] transition-all ${
              showVout ? 'bg-amber-950 text-amber-400 border border-amber-800' : 'text-zinc-600 line-through'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-amber-500" /> Vout (Phaser)
          </button>

          <button
            onClick={() => setShowV2(!showV2)}
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded font-mono text-[11px] transition-all ${
              showV2 ? 'bg-cyan-950 text-cyan-400 border border-cyan-800' : 'text-zinc-600 line-through'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-cyan-500" /> V2 (Phase-Shifted)
          </button>
        </div>

        {/* Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setIsPaused(!isPaused)}
            className={`px-2 py-1 rounded text-[11px] font-mono flex items-center gap-1 ${
              isPaused ? 'bg-amber-600 text-zinc-950' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
            }`}
            title="Freeze oscilloscope frame"
          >
            {isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            {isPaused ? 'RESUME' : 'FREEZE'}
          </button>

          <div className="flex items-center bg-zinc-800 rounded px-1.5 py-0.5 text-[11px] font-mono gap-1">
            <span className="text-zinc-500">TIME:</span>
            <button
              onClick={() => setTimeDiv(prev => Math.min(4, prev * 1.5))}
              className="hover:text-white px-1"
              title="Zoom in time"
            >
              +
            </button>
            <span className="text-zinc-300">{timeDiv.toFixed(1)}x</span>
            <button
              onClick={() => setTimeDiv(prev => Math.max(0.25, prev / 1.5))}
              className="hover:text-white px-1"
              title="Zoom out time"
            >
              -
            </button>
          </div>

          <div className="flex items-center bg-zinc-800 rounded px-1.5 py-0.5 text-[11px] font-mono gap-1">
            <span className="text-zinc-500">VOLT:</span>
            <button
              onClick={() => setVoltScale(prev => Math.min(5, prev * 1.3))}
              className="hover:text-white px-1"
              title="Increase amplitude scale"
            >
              +
            </button>
            <span className="text-zinc-300">{voltScale.toFixed(1)}x</span>
            <button
              onClick={() => setVoltScale(prev => Math.max(0.2, prev / 1.3))}
              className="hover:text-white px-1"
              title="Decrease amplitude scale"
            >
              -
            </button>
          </div>
        </div>
      </div>

      {/* Canvas */}
      <div className="relative w-full h-64 sm:h-72 bg-black">
        <canvas
          ref={canvasRef}
          width={800}
          height={320}
          className="w-full h-full block"
        />
        {isBypassed && (
          <div className="absolute top-3 left-3 bg-red-950/80 border border-red-700 text-red-300 font-mono text-[11px] px-2 py-0.5 rounded shadow">
            BYPASS MODE ACTIVE (Dry Input Directly Passed)
          </div>
        )}
      </div>

      {/* Footer Info */}
      <div className="px-4 py-1.5 bg-zinc-950 border-t border-zinc-800 text-[11px] font-mono text-zinc-400 flex items-center justify-between">
        <span>Sampling: {engine.wdf.fs} Hz</span>
        <span>Discrete Formulation: Bilinear WDF with Nullor Op-Amps</span>
        <span>Time-Varying Resistor: v2[k] &asymp; v2[k-1]</span>
      </div>
    </div>
  );
};
