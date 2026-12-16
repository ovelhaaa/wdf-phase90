import React, { useRef, useEffect } from 'react';
import { Waves, Sliders, Activity, Sparkles } from 'lucide-react';
import { LfoShapeType } from '../dsp/wdfPhase90';

interface LfoInspectorProps {
  speedHz: number;
  onSpeedChange: (speed: number) => void;
  lfoOffset: number;
  lfoAmplitude: number;
  lfoDutyCycle: number;
  onLfoParamsChange: (offset: number, amplitude: number, dutyCycle: number) => void;
  currentLfoVoltage: number;
  currentVgs: number;
  lfoShape: LfoShapeType;
  onLfoShapeChange: (shape: LfoShapeType) => void;
}

export const LfoInspector: React.FC<LfoInspectorProps> = ({
  speedHz,
  onSpeedChange,
  lfoOffset,
  lfoAmplitude,
  lfoDutyCycle,
  onLfoParamsChange,
  currentLfoVoltage,
  currentVgs,
  lfoShape,
  onLfoShapeChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Render LFO Waveform
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;

    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, width, height);

    // Grid
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);

    for (let x = 0; x <= width; x += width / 8) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y <= height; y += height / 4) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Min and max voltage display bounds: 3.0 V to 3.5 V
    const vMin = 3.05;
    const vMax = 3.45;
    const vToY = (v: number) => {
      return height - ((v - vMin) / (vMax - vMin)) * (height - 30) - 15;
    };

    // Draw 2 periods
    const periods = 2;
    ctx.strokeStyle = lfoShape === 'curved_analog' ? '#c084fc' : '#a855f7';
    ctx.lineWidth = 2.5;
    ctx.beginPath();

    const steps = 400;
    let smoothState = lfoOffset;
    const alpha = 0.08;

    for (let i = 0; i <= steps; i++) {
      const x = (i / steps) * width;
      const phase = ((i / steps) * periods) % 1;

      let tri = 0;
      if (phase < lfoDutyCycle) {
        tri = (phase / lfoDutyCycle) * 2 - 1;
      } else {
        tri = 1 - ((phase - lfoDutyCycle) / (1 - lfoDutyCycle)) * 2;
      }
      const rawV = lfoOffset + lfoAmplitude * tri;

      let v = rawV;
      if (lfoShape === 'curved_analog') {
        smoothState += alpha * (rawV - smoothState);
        v = smoothState;
      }

      const y = vToY(v);

      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Draw Reference Line for Vp + Vref (pinch-off threshold on gate): -2.021 + 5.1 = 3.079 V
    const vPinchoff = -2.021 + 5.1;
    const yPinch = vToY(vPinchoff);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, yPinch);
    ctx.lineTo(width, yPinch);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#ef4444';
    ctx.font = '9px monospace';
    ctx.fillText(`Pinch-off boundary (Vp + Vref = ${vPinchoff.toFixed(3)}V)`, 10, yPinch - 4);

    // Draw Live Current Operating Marker
    const yLive = vToY(currentLfoVoltage);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, yLive);
    ctx.lineTo(width, yLive);
    ctx.stroke();

    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 10px monospace';
    ctx.fillText(`VLFO(t) = ${currentLfoVoltage.toFixed(3)} V`, width - 150, yLive - 5);

    // Y Axis Voltage Labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px monospace';
    ctx.fillText(`${(lfoOffset + lfoAmplitude).toFixed(2)}V (Peak)`, 6, vToY(lfoOffset + lfoAmplitude) - 4);
    ctx.fillText(`${lfoOffset.toFixed(2)}V (Offset)`, 6, vToY(lfoOffset) - 4);
    ctx.fillText(`${(lfoOffset - lfoAmplitude).toFixed(2)}V (Trough)`, 6, vToY(lfoOffset - lfoAmplitude) + 12);
  }, [lfoOffset, lfoAmplitude, lfoDutyCycle, currentLfoVoltage, lfoShape]);

  return (
    <div className="flex flex-col bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden shadow-lg p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between pb-3 border-b border-zinc-800">
        <div>
          <h3 className="font-mono font-bold text-amber-400 text-sm flex items-center gap-2">
            <Waves className="w-4 h-4" />
            LOW FREQUENCY OSCILLATOR (LFO) SPECIFICATION
          </h3>
          <p className="text-zinc-400 text-xs">
            Asymmetric Triangular Wave (65% Duty Cycle) & Analog RC Curved Smoothing (DAFx14)
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono">
          <span className="bg-zinc-950 px-2 py-1 rounded text-purple-400 border border-purple-900/50">
            VLFO: <strong>{currentLfoVoltage.toFixed(3)} V</strong>
          </span>
          <span className="bg-zinc-950 px-2 py-1 rounded text-amber-400 border border-amber-900/50">
            vgs = VLFO - Vref: <strong>{currentVgs.toFixed(3)} V</strong>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mt-3">
        {/* LFO Waveform Canvas */}
        <div className="lg:col-span-2 relative bg-black rounded-lg overflow-hidden border border-zinc-800 h-56">
          <canvas
            ref={canvasRef}
            width={640}
            height={224}
            className="w-full h-full block"
          />
        </div>

        {/* LFO Controls */}
        <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800 flex flex-col justify-between text-xs font-mono space-y-3">
          <div>
            <div className="text-zinc-400 font-bold uppercase tracking-wider mb-2 text-[11px] flex justify-between items-center">
              <span>LFO Parameters</span>
              <span className="text-[10px] text-amber-400">DAFx14 / 24</span>
            </div>

            <div className="space-y-2">
              {/* Waveshape toggle */}
              <div className="bg-zinc-900 p-1.5 rounded border border-zinc-800">
                <div className="text-[10px] text-zinc-400 mb-1">Waveform Character:</div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    onClick={() => onLfoShapeChange('curved_analog')}
                    className={`py-1 rounded text-[10px] font-bold transition-all border ${
                      lfoShape === 'curved_analog'
                        ? 'bg-purple-900/60 text-purple-300 border-purple-500'
                        : 'bg-zinc-950 text-zinc-500 border-zinc-800'
                    }`}
                  >
                    Analog Curved (DAFx14)
                  </button>
                  <button
                    onClick={() => onLfoShapeChange('pure_triangle')}
                    className={`py-1 rounded text-[10px] font-bold transition-all border ${
                      lfoShape === 'pure_triangle'
                        ? 'bg-purple-900/60 text-purple-300 border-purple-500'
                        : 'bg-zinc-950 text-zinc-500 border-zinc-800'
                    }`}
                  >
                    Pure Triangle (DAFx24)
                  </button>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[11px]">
                  <span>Speed: {speedHz.toFixed(2)} Hz</span>
                </div>
                <input
                  type="range"
                  min="0.1"
                  max="10.0"
                  step="0.1"
                  value={speedHz}
                  onChange={(e) => onSpeedChange(parseFloat(e.target.value))}
                  className="w-full accent-amber-500 h-1 mt-1"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px]">
                  <span>Bias Trimpot (Offset): {lfoOffset.toFixed(2)} V</span>
                </div>
                <input
                  type="range"
                  min="2.9"
                  max="3.6"
                  step="0.01"
                  value={lfoOffset}
                  onChange={(e) => onLfoParamsChange(parseFloat(e.target.value), lfoAmplitude, lfoDutyCycle)}
                  className="w-full accent-purple-500 h-1 mt-1"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px]">
                  <span>Amplitude: {lfoAmplitude.toFixed(2)} V</span>
                </div>
                <input
                  type="range"
                  min="0.05"
                  max="0.25"
                  step="0.01"
                  value={lfoAmplitude}
                  onChange={(e) => onLfoParamsChange(lfoOffset, parseFloat(e.target.value), lfoDutyCycle)}
                  className="w-full accent-purple-500 h-1 mt-1"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px]">
                  <span>Duty Cycle: {(lfoDutyCycle * 100).toFixed(0)}%</span>
                </div>
                <input
                  type="range"
                  min="0.2"
                  max="0.8"
                  step="0.05"
                  value={lfoDutyCycle}
                  onChange={(e) => onLfoParamsChange(lfoOffset, lfoAmplitude, parseFloat(e.target.value))}
                  className="w-full accent-purple-500 h-1 mt-1"
                />
              </div>
            </div>
          </div>

          <div className="text-[10px] text-zinc-500 leading-tight pt-2 border-t border-zinc-800">
            {lfoShape === 'curved_analog' ? (
              <span>
                <strong>Analog Curved RC Mode</strong> (DAFx14): Models the $R_{'{'}28{'}'}C_8$ filter, gently rounding the peaks and valleys to eliminate sharp turnaround transients and recreate the mellow analog sweep.
              </span>
            ) : (
              <span>
                <strong>Pure Triangle Mode</strong>: Strict geometric wave from Section 5 of the DAFx24 paper.
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
