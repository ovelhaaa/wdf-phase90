import React, { useState } from 'react';
import { CircuitBoard, Cpu, ArrowRight, Layers, FileText } from 'lucide-react';

export const PaperCircuitView: React.FC = () => {
  const [activeStageTab, setActiveStageTab] = useState<'input' | 'phaseshift' | 'output' | 'cascade' | 'discoveries'>('discoveries');

  return (
    <div className="flex flex-col bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden shadow-lg p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between pb-3 border-b border-zinc-800">
        <div>
          <h3 className="font-mono font-bold text-amber-400 text-sm flex items-center gap-2">
            <CircuitBoard className="w-4 h-4" />
            WAVE DIGITAL FILTER ARCHITECTURE & SCHEMATICS
          </h3>
          <p className="text-zinc-400 text-xs">
            Direct implementation of DAFx24 Equations (4), (6), (20), (21), (22) + DAFx14/DAFx16 Physical Insights
          </p>
        </div>

        {/* Stage Selector Tabs */}
        <div className="flex flex-wrap bg-zinc-950 p-1 rounded-lg border border-zinc-800 text-xs font-mono gap-1">
          <button
            onClick={() => setActiveStageTab('discoveries')}
            className={`px-2.5 py-1 rounded transition-all ${
              activeStageTab === 'discoveries' ? 'bg-amber-500 text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Research Papers (DAFx14/16/24)
          </button>
          <button
            onClick={() => setActiveStageTab('input')}
            className={`px-2.5 py-1 rounded transition-all ${
              activeStageTab === 'input' ? 'bg-amber-500 text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Stage 1: Buffer
          </button>
          <button
            onClick={() => setActiveStageTab('phaseshift')}
            className={`px-2.5 py-1 rounded transition-all ${
              activeStageTab === 'phaseshift' ? 'bg-amber-500 text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Stage 2: All-Pass
          </button>
          <button
            onClick={() => setActiveStageTab('output')}
            className={`px-2.5 py-1 rounded transition-all ${
              activeStageTab === 'output' ? 'bg-amber-500 text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Stage 3: Output Mixer
          </button>
          <button
            onClick={() => setActiveStageTab('cascade')}
            className={`px-2.5 py-1 rounded transition-all ${
              activeStageTab === 'cascade' ? 'bg-amber-500 text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Full Cascade
          </button>
        </div>
      </div>

      {/* Content for selected stage */}
      <div className="mt-4">
        {activeStageTab === 'discoveries' && (
          <div className="space-y-3 font-mono text-xs">
            <div className="bg-zinc-950 p-3.5 rounded-lg border border-amber-500/30">
              <h4 className="text-amber-400 font-bold text-xs uppercase mb-1">
                Comparative Academic Literature on the MXR Phase 90
              </h4>
              <p className="text-[11px] text-zinc-300 leading-relaxed font-sans mb-3">
                By combining findings across landmark DAFx papers and physical circuit analyses, this simulator bridges the gap between theoretical WDF algorithms and the nuances of the physical 1974 stompbox:
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-zinc-900/90 p-3 rounded border border-zinc-800">
                  <div className="text-orange-400 font-bold text-[11px]">1. Giampiccolo et al. (DAFx24, Polimi)</div>
                  <div className="text-zinc-400 text-[10px] mt-0.5">Wave Digital Filter Model based on JFET Resistor Approx</div>
                  <p className="text-[10px] text-zinc-300 mt-1 font-sans">
                    Formulates the WDF tree with nullor op-amp scattering matrices (Eq 6 & 21). Proves that approximating $v_2[k] \approx v_2[k-1]$ makes the JFET block explicit and adapted ($b_6=0$), achieving MSE = 4.1×10⁻⁴ vs LTspice.
                  </p>
                </div>

                <div className="bg-zinc-900/90 p-3 rounded border border-zinc-800">
                  <div className="text-emerald-400 font-bold text-[11px]">2. Eichas, Fink, Holters & Zölzer (DAFx14)</div>
                  <div className="text-zinc-400 text-[10px] mt-0.5">Physical Modelling of the MXR Phase 90 (Nodal DK)</div>
                  <p className="text-[10px] text-zinc-300 mt-1 font-sans">
                    Discovered the critical effect of JFET manufacturing tolerances (matched quads ±3% vs raw batch ±8%), explaining why hardware units produce subtly staggered, organic notches rather than sterile mathematical pairs. Also identified the curved analog LFO edges.
                  </p>
                </div>

                <div className="bg-zinc-900/90 p-3 rounded border border-zinc-800">
                  <div className="text-purple-400 font-bold text-[11px]">3. Kiiski, Esqueda & Välimäki (DAFx16)</div>
                  <div className="text-zinc-400 text-[10px] mt-0.5">Time-Variant Gray-Box Modeling of a Phaser Pedal</div>
                  <p className="text-[10px] text-zinc-300 mt-1 font-sans">
                    Characterized dynamic notch trajectories using short chirp excitations. Analyzed the Block Logo 22k feedback path into Stage 2, which introduces a resonant mid-hump peak for biting, jet-like phase sweeps.
                  </p>
                </div>

                <div className="bg-zinc-900/90 p-3 rounded border border-zinc-800">
                  <div className="text-cyan-400 font-bold text-[11px]">4. Huovilainen (DAFx05) & ElectroSmash</div>
                  <div className="text-zinc-400 text-[10px] mt-0.5">Analog Non-Idealities & Circuit Teardown</div>
                  <p className="text-[10px] text-zinc-300 mt-1 font-sans">
                    Identified op-amp soft-clipping behavior on 9V single supplies, the 1N751 5.1V Zener diode stabilization network, the 500k Reverse-Log (C-Taper) speed pot, and the technician-adjustable 250k internal bias trimpot.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
        {activeStageTab === 'input' && (
          <div className="space-y-4">
            <div className="bg-zinc-950 p-4 rounded-lg border border-zinc-800">
              <h4 className="text-xs font-mono font-bold text-amber-400 uppercase mb-2">
                Figure 1: Input Buffer Stage (Non-Inverting Op-Amp & RC Anti-Hum Filter)
              </h4>
              <p className="text-xs text-zinc-300 leading-relaxed">
                The input stage buffers the guitar pick-up signal and filters out power-line humming noise.
                Component values from Section 3:
                <span className="font-mono text-amber-300 ml-2">
                  R1 = 10 kΩ, C1 = 0.01 µF (10 nF), R2 = 470 kΩ, Vref = 5.1 V, RL = 1 GΩ.
                </span>
              </p>

              {/* Schematic ASCII / Vector diagram */}
              <div className="my-3 p-3 bg-zinc-900 rounded font-mono text-[11px] text-emerald-400 overflow-x-auto border border-zinc-800">
                <pre>{`
  Vin --[ R1: 10k ]--[ C1: 10nF ]---+-------------(+)
                                    |               |  \\
  Vref (5.1V) ---[ R2: 470k ]-------+               |   >---+--- V1 (to Phase-Shifters)
                                               +---(-)      |
                                               |            +---[ RL: 1G ]-- GND
                                               +------------+
                `}</pre>
              </div>

              {/* Equation 20 & 6 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                <div className="bg-zinc-900 p-3 rounded border border-zinc-800">
                  <div className="text-amber-400 font-bold mb-1">Fundamental Cut-Set Matrices (Eq 20):</div>
                  <pre className="text-zinc-300 text-[11px]">{`QV = [ [ 1, 0, -1, -1 ],
       [ 0, 1, -1, -1 ] ]

QI = [ [ 1, 0,  0, -1 ],
       [ 0, 1,  0, -1 ] ]`}</pre>
                  <div className="text-[10px] text-zinc-500 mt-2">
                    Ports: 1: Vin+R1 (b1=-Vin), 2: C1 (10 nF, fc=33.16 Hz), 3: RL (norator load V1), 4: Vref+R2 (b4=+5.1V)
                  </div>
                </div>

                <div className="bg-zinc-900 p-3 rounded border border-zinc-800">
                  <div className="text-amber-400 font-bold mb-1">Nullor Scattering Matrix (Eq 6):</div>
                  <div className="text-zinc-300 text-[11px] leading-relaxed">
                    S = 2 QV^T (QI Z^-1 QV^T)^-1 QI Z^-1 - I
                  </div>
                  <div className="text-[10px] text-zinc-400 mt-2">
                    Output voltage V1 across port 3: V1 = (a3 + b3)/2 = a3 / 2 (adapted load b3 = 0, resting DC = +5.100 V).
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeStageTab === 'phaseshift' && (
          <div className="space-y-4">
            <div className="bg-zinc-950 p-4 rounded-lg border border-zinc-800">
              <h4 className="text-xs font-mono font-bold text-amber-400 uppercase mb-2">
                Figure 2(b): Phase-Shifting Unit with JFET Time-Varying Resistor Approximation
              </h4>
              <p className="text-xs text-zinc-300 leading-relaxed">
                First-order all-pass filter where the break frequency is modulated by the 2N5952 JFET acting as a time-varying resistor.
                Component values from Section 3 & 4:
                <span className="font-mono text-amber-300 ml-2">
                  R3 = 10 kΩ, R4 = 10 kΩ, R5 = 24 kΩ, C2 = 47 nF, Vref = 5.1 V, RL = 1 GΩ.
                </span>
              </p>

              {/* Schematic Diagram */}
              <div className="my-3 p-3 bg-zinc-900 rounded font-mono text-[11px] text-amber-400 overflow-x-auto border border-zinc-800">
                <pre>{`
                       +--------[ R4: 10k ]-------+
                       |                          |
                       |              +---(-)     |
  Vps,in --+--[ R3: 10k ]-------------+   |  \\    |
           |                              |   >---+---- Vps,out (to next unit)
           +--[ C2: 47nF ]------------+   |  /    |
                                      +---(+)     +----[ RL: 1G ]-- GND
                                      |
                       +--[ R5: 24k ]-+--[ RJFET(t) ]--+
                       |                               |
  Vref (5.1V) ---------+-------------------------------+
                                      ^
                                      | (Gate driven by VLFO)
                `}</pre>
              </div>

              {/* Equation 21 & 8-Port scattering */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                <div className="bg-zinc-900 p-3 rounded border border-zinc-800">
                  <div className="text-amber-400 font-bold mb-1">8-Port Cut-Set Matrices (Eq 21):</div>
                  <pre className="text-zinc-300 text-[10px]">{`QV = [ [ 1, 0, 0, 0, 0, 0, -1, -1 ],
       [ 0, 1, 0, 0, 0, 1,  0, -1 ],
       [ 0, 0, 1, 0, 0, 0, -1,  0 ],
       [ 0, 0, 0, 1, 1, 0, -1, -1 ] ]

QI = [ [ 1, 0, 0, 0, -1, 0, 0, -1 ],
       [ 0, 1, 0, 0,  0, 1, 0, -1 ],
       [ 0, 0, 1, 0, -1, 0, 0,  0 ],
       [ 0, 0, 0, 1,  0, 0, 0, -1 ] ]`}</pre>
                </div>

                <div className="bg-zinc-900 p-3 rounded border border-zinc-800">
                  <div className="text-amber-400 font-bold mb-1">Port Descriptions & Adaptations:</div>
                  <ul className="text-[11px] text-zinc-300 space-y-1 list-disc list-inside">
                    <li>Port 1: Vps,in (series Rs = 100 µΩ) -&gt; b1 = Vps,in</li>
                    <li>Port 2: R5 (24 kΩ) -&gt; b2 = 0</li>
                    <li>Port 3: R3 (10 kΩ) -&gt; b3 = 0</li>
                    <li>Port 4: C2 (47 nF) -&gt; b4[k] = a4[k-1] (Trapezoidal)</li>
                    <li>Port 5: R4 (10 kΩ) -&gt; b5 = 0</li>
                    <li>Port 6: RJFET[k] (Eq 19) -&gt; b6 = 0 (Explicit WD)</li>
                    <li>Port 7: RL (1 GΩ load) -&gt; Vps,out = a7 / 2</li>
                    <li>Port 8: Vref (5.1 V) -&gt; b8 = 5.1 V</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeStageTab === 'output' && (
          <div className="space-y-4">
            <div className="bg-zinc-950 p-4 rounded-lg border border-zinc-800">
              <h4 className="text-xs font-mono font-bold text-amber-400 uppercase mb-2">
                Figure 3: Output Mixer Stage (Summing Network & 22 Hz High-Pass DC Filter)
              </h4>
              <p className="text-xs text-zinc-300 leading-relaxed">
                The output stage sums the dry signal V1 with the 4th-stage phase-shifted signal V2.
                Component values from Section 3:
                <span className="font-mono text-amber-300 ml-2">
                  C3 = 47 nF, R6 = 150 kΩ, R7 = 56 kΩ.
                </span>
                Negative make-up gain (-1) is applied in post-processing to model the common-emitter BJT inverting amplifier.
              </p>

              {/* Schematic */}
              <div className="my-3 p-3 bg-zinc-900 rounded font-mono text-[11px] text-cyan-400 overflow-x-auto border border-zinc-800">
                <pre>{`
  V1 (dry) ---[ R6: 150k ]---+
                             +---[ R6: 150k ]---+---[ C3: 47nF ]---+--- Vout (fc=17.38 Hz)
  V2 (wet) ---[ R6: 150k ]---+                  |                  |
                                            [ R7: 56k ]        [ R6: 150k ]
                                                |                  |
                                               GND                GND
                `}</pre>
              </div>

              {/* Equation 22 & 4 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                <div className="bg-zinc-900 p-3 rounded border border-zinc-800">
                  <div className="text-amber-400 font-bold mb-1">Loop / Cut-Set Matrix Q (Eq 22):</div>
                  <pre className="text-zinc-300 text-[11px]">{`Q = [ [ 1, 0, 0, -1, 1, -1 ],
      [ 0, 1, 0, -1, 0, -1 ],
      [ 0, 0, 1,  0, 0, -1 ] ]`}</pre>
                  <div className="text-[10px] text-zinc-500 mt-2">
                    6 Ports connected to V2, R6, C3, R7, V1, R6 (out).
                  </div>
                </div>

                <div className="bg-zinc-900 p-3 rounded border border-zinc-800">
                  <div className="text-amber-400 font-bold mb-1">Reciprocal Scattering Matrix (Eq 4):</div>
                  <div className="text-zinc-300 text-[11px] leading-relaxed">
                    S = 2 Q^T (Q Z^-1 Q^T)^-1 Q Z^-1 - I
                  </div>
                  <div className="text-[10px] text-zinc-400 mt-2">
                    Notice: All port resistances in Stage 3 are linear and constant, so S is precomputed once!
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeStageTab === 'cascade' && (
          <div className="space-y-4">
            <div className="bg-zinc-950 p-4 rounded-lg border border-zinc-800">
              <h4 className="text-xs font-mono font-bold text-amber-400 uppercase mb-2">
                Figure 6: Cascade of 4 Phase-Shifting Units
              </h4>
              <p className="text-xs text-zinc-300 leading-relaxed">
                4 all-pass filters in series provide a total phase shift of up to -4π (-720°). When summed with the direct dry signal V1,
                they create exactly <strong className="text-amber-400">2 sweeping notches</strong> in the audio spectrum where phase cancellation occurs.
              </p>

              <div className="my-4 flex items-center justify-between gap-2 overflow-x-auto p-3 bg-zinc-900 rounded border border-zinc-800 font-mono text-[11px]">
                <div className="bg-zinc-800 p-2 rounded text-center min-w-20">
                  <div className="text-emerald-400 font-bold">Input Buffer</div>
                  <div className="text-[9px] text-zinc-400">Fig. 1</div>
                  <div className="text-[10px] text-amber-300 mt-1">Output V1</div>
                </div>

                <ArrowRight className="w-4 h-4 text-zinc-600 flex-shrink-0" />

                <div className="bg-zinc-800 p-2 rounded text-center min-w-20 border border-amber-500/40">
                  <div className="text-yellow-400 font-bold">Unit 1</div>
                  <div className="text-[9px] text-zinc-400">Q1 (JFET)</div>
                  <div className="text-[10px] text-zinc-400 mt-1">Δφ: -180°</div>
                </div>

                <ArrowRight className="w-4 h-4 text-zinc-600 flex-shrink-0" />

                <div className="bg-zinc-800 p-2 rounded text-center min-w-20 border border-amber-500/40">
                  <div className="text-yellow-400 font-bold">Unit 2</div>
                  <div className="text-[9px] text-zinc-400">Q2 (JFET)</div>
                  <div className="text-[10px] text-zinc-400 mt-1">Δφ: -360°</div>
                </div>

                <ArrowRight className="w-4 h-4 text-zinc-600 flex-shrink-0" />

                <div className="bg-zinc-800 p-2 rounded text-center min-w-20 border border-amber-500/40">
                  <div className="text-yellow-400 font-bold">Unit 3</div>
                  <div className="text-[9px] text-zinc-400">Q3 (JFET)</div>
                  <div className="text-[10px] text-zinc-400 mt-1">Δφ: -540°</div>
                </div>

                <ArrowRight className="w-4 h-4 text-zinc-600 flex-shrink-0" />

                <div className="bg-zinc-800 p-2 rounded text-center min-w-20 border border-amber-500/40">
                  <div className="text-yellow-400 font-bold">Unit 4</div>
                  <div className="text-[9px] text-zinc-400">Q4 (JFET)</div>
                  <div className="text-[10px] text-amber-300 mt-1">Output V2</div>
                </div>

                <ArrowRight className="w-4 h-4 text-zinc-600 flex-shrink-0" />

                <div className="bg-zinc-800 p-2 rounded text-center min-w-24">
                  <div className="text-cyan-400 font-bold">Output Mixer</div>
                  <div className="text-[9px] text-zinc-400">V1 + V2</div>
                  <div className="text-[10px] text-emerald-400 mt-1">Vout (2 Notches)</div>
                </div>
              </div>

              <div className="p-3 bg-zinc-900 rounded border border-zinc-800 text-xs font-mono text-zinc-300 flex items-center justify-between">
                <div>
                  LFO: <strong>Triangular wave (Offset 3.25V, Amp 0.15V, 65% Duty Cycle)</strong>
                </div>
                <div className="text-amber-400">
                  vgs = VLFO - 5.1V ∈ [-2.00V, -1.70V]
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
