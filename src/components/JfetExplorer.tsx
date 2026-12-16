import React, { useRef, useEffect, useState } from 'react';
import { JFETParams, DEFAULT_2N5952_PARAMS } from '../dsp/wdfPhase90';

interface JfetExplorerProps {
  jfetParams: JFETParams;
  onUpdateParams?: (params: Partial<JFETParams>) => void;
  currentVgs: number;
  currentRJfet: number[];
  currentVds: number[];
  stageVp?: number[];
}

export const JfetExplorer: React.FC<JfetExplorerProps> = ({
  jfetParams,
  onUpdateParams,
  currentVgs,
  currentRJfet,
  currentVds,
  stageVp,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [probeVgs, setProbeVgs] = useState(-1.75);
  const [probeVds, setProbeVds] = useState(0.1);

  const { Vp, IS0, lambda } = jfetParams;

  // Compute drain current id from Eq (11)
  const computeId = (vgs: number, vds: number): number => {
    const diff = vgs - Vp;
    if (diff <= 0) return 0; // Cut-off

    const vds_abs = Math.abs(vds);
    if (diff >= vds_abs) {
      // Ohmic region
      const id = (2 * IS0 / (Vp * Vp)) * (diff - vds_abs / 2) * vds_abs;
      return vds < 0 ? -id : id;
    } else {
      // Saturation region
      const factor = (1 - vgs / Vp);
      const id = IS0 * factor * factor * (1 + lambda * vds_abs);
      return vds < 0 ? -id : id;
    }
  };

  // Compute channel resistance R_JFET from Eq (15) / (16)
  const computeRJFETLocal = (vgs: number, vds: number): number => {
    const diff = vgs - Vp;
    if (diff <= 1e-4) return 1e8;
    const v2_abs = Math.abs(vds);
    if (diff >= v2_abs) {
      const denom = 2 * IS0 * Math.max(1e-6, diff - v2_abs / 2);
      return (Vp * Vp) / denom;
    } else {
      const factor = Math.max(1e-5, 1 - vgs / Vp);
      const denom = IS0 * factor * factor * (1 + lambda * v2_abs);
      return v2_abs / Math.max(1e-12, denom);
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;

    // Dark canvas
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, width, height);

    // Coordinate mapping
    // vds range: -0.5 V to +1.5 V
    const vdsMin = -0.3;
    const vdsMax = 1.2;
    // id range: -1 mA to +6 mA (IS0 is 5.367 mA)
    const idMin = -0.5e-3;
    const idMax = 5.5e-3;

    const vdsToX = (vds: number) => {
      return ((vds - vdsMin) / (vdsMax - vdsMin)) * (width - 60) + 45;
    };
    const idToY = (id: number) => {
      return height - 30 - ((id - idMin) / (idMax - idMin)) * (height - 50);
    };

    // Draw Axes & Grid
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;

    // Vertical vds grid
    for (let v = 0; v <= 1.2; v += 0.2) {
      const x = vdsToX(v);
      ctx.beginPath();
      ctx.setLineDash([2, 4]);
      ctx.moveTo(x, 20);
      ctx.lineTo(x, height - 30);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '10px monospace';
      ctx.fillText(`${v.toFixed(1)}V`, x - 10, height - 15);
    }

    // Horizontal id grid
    for (let i = 0; i <= 5e-3; i += 1e-3) {
      const y = idToY(i);
      ctx.beginPath();
      ctx.setLineDash([2, 4]);
      ctx.moveTo(45, y);
      ctx.lineTo(width - 15, y);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '10px monospace';
      ctx.fillText(`${(i * 1000).toFixed(0)}mA`, 5, y + 4);
    }
    ctx.setLineDash([]);

    // Zero Axes
    const xZero = vdsToX(0);
    const yZero = idToY(0);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(45, yZero);
    ctx.lineTo(width - 15, yZero);
    ctx.moveTo(xZero, 20);
    ctx.lineTo(xZero, height - 30);
    ctx.stroke();

    // Axis Labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px sans-serif';
    ctx.fillText('vds [V]', width - 50, yZero - 8);
    ctx.fillText('id [mA]', xZero + 8, 28);

    // Draw Pinch-Off Parabolic Boundary Line: vds = vgs - Vp (boundary between Ohmic and Saturation)
    ctx.strokeStyle = '#eab308';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    for (let vds = 0; vds <= 1.0; vds += 0.02) {
      const vgsBound = vds + Vp;
      if (vgsBound < 0 && vgsBound > Vp) {
        const idBound = computeId(vgsBound, vds);
        const x = vdsToX(vds);
        const y = idToY(idBound);
        if (vds === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Region Labels
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 10px monospace';
    ctx.fillText('OHMIC (TRIODE) REGION', vdsToX(0.08), idToY(2.2e-3));
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'italic 9px sans-serif';
    ctx.fillText('(Used as variable resistor)', vdsToX(0.08), idToY(2.2e-3) + 12);

    ctx.fillStyle = '#f97316';
    ctx.font = 'bold 10px monospace';
    ctx.fillText('SATURATION REGION', vdsToX(0.65), idToY(3.5e-3));

    // Plot Characteristic IV curves for selected vgs values (as in Fig. 5 of the paper)
    const testVgsList = [-1.5, -1.6, -1.7, -1.8, -1.9];
    const colors = ['#f43f5e', '#ec4899', '#a855f7', '#6366f1', '#3b82f6'];

    testVgsList.forEach((vgsVal, idx) => {
      ctx.strokeStyle = colors[idx];
      ctx.lineWidth = 1.8;
      ctx.beginPath();

      const numSteps = 100;
      for (let s = 0; s <= numSteps; s++) {
        const vds = vdsMin + (s / numSteps) * (vdsMax - vdsMin);
        const id = computeId(vgsVal, vds);
        const x = vdsToX(vds);
        const y = idToY(id);
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Label at end of curve
      const idEnd = computeId(vgsVal, 1.1);
      ctx.fillStyle = colors[idx];
      ctx.font = '10px monospace';
      ctx.fillText(`vgs=${vgsVal.toFixed(1)}V`, vdsToX(1.1) - 40, idToY(idEnd) - 5);
    });

    // Draw Live Operating Points of the 4 Phase Shifter Units (if playing)
    if (currentRJfet && currentRJfet.length > 0) {
      currentRJfet.forEach((rj, i) => {
        const vds_live = currentVds[i] || 0;
        const id_live = computeId(currentVgs, vds_live);
        const x = vdsToX(vds_live);
        const y = idToY(id_live);

        // Halo
        ctx.fillStyle = 'rgba(234, 179, 8, 0.4)';
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.fill();

        // Dot
        ctx.fillStyle = '#eab308';
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#fde047';
        ctx.font = 'bold 9px monospace';
        ctx.fillText(`Q${i + 1}`, x + 6, y - 4);
      });
    }

  }, [jfetParams, currentVgs, currentRJfet, currentVds]);

  const probeId = computeId(probeVgs, probeVds);
  const probeR = computeRJFETLocal(probeVgs, probeVds);

  return (
    <div className="flex flex-col bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden shadow-lg p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between pb-3 border-b border-zinc-800">
        <div>
          <h3 className="font-mono font-bold text-amber-400 text-sm">
            JFET TIME-VARYING RESISTOR APPROXIMATION
          </h3>
          <p className="text-zinc-400 text-xs">
            2N5952 n-channel JFET Characteristic Curves (DAFx24 Section 4 & Fig. 4/5)
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono">
          <span className="bg-zinc-800 px-2 py-1 rounded text-zinc-300">
            Vp: <strong className="text-amber-400">{Vp} V</strong>
          </span>
          <span className="bg-zinc-800 px-2 py-1 rounded text-zinc-300">
            IS0: <strong className="text-amber-400">{(IS0 * 1000).toFixed(3)} mA</strong>
          </span>
          <span className="bg-zinc-800 px-2 py-1 rounded text-zinc-300">
            λ: <strong className="text-amber-400">{lambda}</strong>
          </span>
        </div>
      </div>

      {/* Main Visualizer Area */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mt-3">
        {/* Canvas Display */}
        <div className="lg:col-span-2 relative bg-black rounded-lg overflow-hidden border border-zinc-800">
          <canvas
            ref={canvasRef}
            width={640}
            height={300}
            className="w-full h-full block"
          />
        </div>

        {/* Operating Points & Math Summary */}
        <div className="flex flex-col justify-between space-y-3 bg-zinc-950 p-3 rounded-lg border border-zinc-800 text-xs font-mono">
          <div>
            <div className="text-zinc-400 font-bold uppercase tracking-wider mb-2 text-[11px] flex justify-between">
              <span>Live JFET States (Modulating)</span>
              <span className="text-amber-400">vgs = {currentVgs.toFixed(3)} V</span>
            </div>

            <div className="space-y-1.5">
              {[0, 1, 2, 3].map((idx) => {
                const rVal = currentRJfet[idx] || 0;
                const vdsVal = currentVds[idx] || 0;
                return (
                  <div
                    key={idx}
                    className="flex items-center justify-between bg-zinc-900/90 px-2 py-1 rounded border border-zinc-800 text-[11px]"
                  >
                    <div>
                      <span className="font-bold text-yellow-400">Q{idx + 1}</span>
                      {stageVp && stageVp[idx] && (
                        <span className="text-[9px] text-zinc-500 ml-1.5 font-mono">
                          (Vp: {stageVp[idx].toFixed(3)}V)
                        </span>
                      )}
                    </div>
                    <span className="text-zinc-400">vds: {vdsVal.toFixed(3)} V</span>
                    <span className="text-emerald-400 font-bold">
                      {rVal >= 1000 ? `${(rVal / 1000).toFixed(2)} kΩ` : `${rVal.toFixed(0)} Ω`}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Interactive Calculator / Probe */}
          <div className="pt-2 border-t border-zinc-800">
            <div className="text-[11px] font-bold text-zinc-400 mb-1.5">
              Interactive Operating Point Probe:
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span>vgs: {probeVgs.toFixed(2)} V</span>
                <input
                  type="range"
                  min="-2.02"
                  max="-1.40"
                  step="0.01"
                  value={probeVgs}
                  onChange={(e) => setProbeVgs(parseFloat(e.target.value))}
                  className="w-28 accent-amber-500 h-1"
                />
              </div>
              <div className="flex justify-between text-[11px]">
                <span>vds: {probeVds.toFixed(2)} V</span>
                <input
                  type="range"
                  min="0"
                  max="0.8"
                  step="0.02"
                  value={probeVds}
                  onChange={(e) => setProbeVds(parseFloat(e.target.value))}
                  className="w-28 accent-amber-500 h-1"
                />
              </div>
              <div className="bg-zinc-900 p-2 rounded mt-1 flex justify-between items-center text-zinc-300">
                <span>id: {(probeId * 1000).toFixed(3)} mA</span>
                <span className="text-amber-400 font-bold">
                  R_JFET: {probeR >= 1000 ? `${(probeR / 1000).toFixed(2)} kΩ` : `${probeR.toFixed(0)} Ω`}
                </span>
              </div>
            </div>
          </div>

          <div className="text-[10px] text-zinc-500 italic leading-tight">
            Approximation: v2[k] &asymp; v2[k-1] eliminates delay-free loops while preserving MSE &lt; 1.23&times;10⁻¹⁰.
          </div>
        </div>
      </div>
    </div>
  );
};
