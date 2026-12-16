import React, { useState, useRef, useEffect } from 'react';
import { Power, Disc, RefreshCw, Volume2, Sliders, Wrench, Sparkles, ChevronDown, ChevronUp } from 'lucide-react';
import { LfoShapeType, ModelingProfile, JfetModelType } from '../dsp/wdfPhase90';

interface PedalViewProps {
  speedHz: number;
  onSpeedChange: (speed: number) => void;
  isBypassed: boolean;
  onToggleBypass: () => void;
  feedbackEnabled: boolean;
  onToggleFeedback: (enabled: boolean) => void;
  activeStages: number;
  onStagesChange: (stages: number) => void;
  currentLfoVoltage: number; // 3.10 to 3.40 V
  currentRJfet: number[];
  inputGain: number;
  onInputGainChange: (gain: number) => void;
  outputVolume: number;
  onOutputVolumeChange: (vol: number) => void;
  // Multi-paper discoveries & hardware mods
  biasVoltage: number;
  onBiasVoltageChange: (v: number) => void;
  jfetMatchingSpread: number;
  onJfetMatchingSpreadChange: (spread: number) => void;
  lfoShape: LfoShapeType;
  onLfoShapeChange: (shape: LfoShapeType) => void;
  analogWarmth: boolean;
  onAnalogWarmthChange: (warmth: boolean) => void;
  profile: ModelingProfile;
  onProfileChange: (profile: ModelingProfile) => void;
  jfetModel: JfetModelType;
  onJfetModelChange: (model: JfetModelType) => void;
}

export const PedalView: React.FC<PedalViewProps> = ({
  speedHz,
  onSpeedChange,
  isBypassed,
  onToggleBypass,
  feedbackEnabled,
  onToggleFeedback,
  activeStages,
  onStagesChange,
  currentLfoVoltage,
  currentRJfet,
  inputGain,
  onInputGainChange,
  outputVolume,
  onOutputVolumeChange,
  biasVoltage,
  onBiasVoltageChange,
  jfetMatchingSpread,
  onJfetMatchingSpreadChange,
  lfoShape,
  onLfoShapeChange,
  analogWarmth,
  onAnalogWarmthChange,
  profile,
  onProfileChange,
  jfetModel,
  onJfetModelChange,
}) => {
  // Knob drag interaction
  const knobRef = useRef<HTMLDivElement>(null);
  const [isDraggingKnob, setIsDraggingKnob] = useState(false);
  const dragStartY = useRef(0);
  const dragStartSpeed = useRef(speedHz);

  // Chassis Internal PCB Panel toggle
  const [showPcbPanel, setShowPcbPanel] = useState(false);

  // Speed knob mapping: 0.1 Hz to 10 Hz (C-Taper 500k Reverse Logarithmic feel)
  const minSpeed = 0.1;
  const maxSpeed = 10.0;
  const normalizedSpeed = Math.log(speedHz / minSpeed) / Math.log(maxSpeed / minSpeed);
  const knobAngle = -135 + normalizedSpeed * 270;

  const handleMouseDownKnob = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingKnob(true);
    dragStartY.current = e.clientY;
    dragStartSpeed.current = speedHz;
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingKnob) return;
      const deltaY = dragStartY.current - e.clientY;
      const sensitivity = 0.005;
      const currentNorm = Math.log(dragStartSpeed.current / minSpeed) / Math.log(maxSpeed / minSpeed);
      const newNorm = Math.max(0, Math.min(1, currentNorm + deltaY * sensitivity));
      const newSpeed = minSpeed * Math.pow(maxSpeed / minSpeed, newNorm);
      onSpeedChange(Number(newSpeed.toFixed(2)));
    };

    const handleMouseUp = () => {
      setIsDraggingKnob(false);
    };

    if (isDraggingKnob) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDraggingKnob, onSpeedChange]);

  const lfoNormalized = Math.max(0, Math.min(1, (currentLfoVoltage - 3.10) / 0.30));
  const ledGlow = isBypassed ? 0.05 : 0.65 + lfoNormalized * 0.35;

  return (
    <div className="flex flex-col items-center w-full max-w-[420px]">
      {/* 3D Die-Cast Metal Stompbox Enclosure */}
      <div className="relative w-full bg-gradient-to-b from-orange-500 via-orange-600 to-orange-700 rounded-2xl shadow-[0_25px_60px_-15px_rgba(0,0,0,0.8),inset_0_2px_4px_rgba(255,255,255,0.4),inset_0_-4px_8px_rgba(0,0,0,0.6)] p-6 border border-orange-400/40 select-none text-zinc-900 transition-all">
        {/* Metal Texture Overlay */}
        <div className="absolute inset-0 rounded-2xl bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-white/15 via-transparent to-black/30 pointer-events-none" />

        {/* 4 Corner Chassis Screws */}
        <div className="absolute top-3 left-3 w-3 h-3 rounded-full bg-zinc-300 shadow-inner border border-zinc-500 flex items-center justify-center">
          <div className="w-2 h-0.5 bg-zinc-600 rotate-45" />
        </div>
        <div className="absolute top-3 right-3 w-3 h-3 rounded-full bg-zinc-300 shadow-inner border border-zinc-500 flex items-center justify-center">
          <div className="w-2 h-0.5 bg-zinc-600 -rotate-12" />
        </div>
        <div className="absolute bottom-3 left-3 w-3 h-3 rounded-full bg-zinc-300 shadow-inner border border-zinc-500 flex items-center justify-center">
          <div className="w-2 h-0.5 bg-zinc-600 rotate-12" />
        </div>
        <div className="absolute bottom-3 right-3 w-3 h-3 rounded-full bg-zinc-300 shadow-inner border border-zinc-500 flex items-center justify-center">
          <div className="w-2 h-0.5 bg-zinc-600 -rotate-45" />
        </div>

        {/* Top Jack Sockets Visual */}
        <div className="flex justify-between items-center -mt-9 px-4 mb-3">
          <div className="flex items-center gap-1.5 bg-zinc-800/90 text-zinc-300 text-[10px] font-mono px-2 py-0.5 rounded shadow border border-zinc-700">
            <span className="w-2 h-2 rounded-full bg-zinc-400"></span> OUT
          </div>
          <div className="text-[10px] tracking-wider text-orange-200/80 font-mono font-bold uppercase">
            9V DC (-)
          </div>
          <div className="flex items-center gap-1.5 bg-zinc-800/90 text-zinc-300 text-[10px] font-mono px-2 py-0.5 rounded shadow border border-zinc-700">
            IN <span className="w-2 h-2 rounded-full bg-zinc-400"></span>
          </div>
        </div>

        {/* Brand Header */}
        <div className="flex flex-col items-center mb-5 pt-1">
          <div className="w-14 h-14 rounded-full border-2 border-zinc-950 flex items-center justify-center bg-orange-500 shadow-[inset_0_2px_4px_rgba(0,0,0,0.15)] mb-1">
            <span className="font-extrabold tracking-tighter text-2xl text-zinc-950 font-serif">
              MXR
            </span>
          </div>
          <div className="text-[11px] font-bold tracking-widest text-zinc-950/80 uppercase">
            {feedbackEnabled ? 'Block Series Mod (R28/34)' : '1974 Script Series (Vintage)'}
          </div>
        </div>

        {/* Primary Control: SPEED Knob (500k C-Taper) */}
        <div className="flex flex-col items-center justify-center my-2">
          <div className="text-xs font-black tracking-widest text-zinc-950 uppercase mb-2">
            SPEED <span className="text-[10px] font-normal text-zinc-800">(C-Taper 500k)</span>
          </div>

          <div className="relative flex items-center justify-center w-36 h-36">
            {/* Numbered Ring (1 to 10) */}
            <div className="absolute inset-0 pointer-events-none">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num, i) => {
                const angle = -135 + (i / 9) * 270;
                const rad = (angle - 90) * (Math.PI / 180);
                const x = 50 + 44 * Math.cos(rad);
                const y = 50 + 44 * Math.sin(rad);
                return (
                  <span
                    key={num}
                    className="absolute text-[11px] font-bold text-zinc-950 -translate-x-1/2 -translate-y-1/2"
                    style={{ left: `${x}%`, top: `${y}%` }}
                  >
                    {num}
                  </span>
                );
              })}
            </div>

            {/* Vintage Large Ribbed Knob */}
            <div
              ref={knobRef}
              onMouseDown={handleMouseDownKnob}
              className={`w-24 h-24 rounded-full bg-zinc-900 shadow-[0_12px_24px_rgba(0,0,0,0.6),inset_0_2px_3px_rgba(255,255,255,0.3)] cursor-ns-resize flex items-center justify-center border-4 border-zinc-800 transition-transform ${
                isDraggingKnob ? 'scale-105' : 'hover:scale-[1.02]'
              }`}
              style={{
                transform: `rotate(${knobAngle}deg)`,
              }}
              title="Click & Drag up/down to adjust LFO speed"
            >
              <div className="absolute inset-1 rounded-full border-2 border-dashed border-zinc-700/50 pointer-events-none" />
              <div className="w-16 h-16 rounded-full bg-gradient-to-tr from-zinc-800 via-zinc-900 to-zinc-700 shadow-inner flex items-center justify-center relative">
                <div className="absolute top-1 w-1 h-6 bg-white rounded-full shadow-[0_0_4px_rgba(255,255,255,0.8)]" />
              </div>
            </div>
          </div>

          <div className="mt-2 text-xs font-mono font-semibold text-zinc-950/90 bg-orange-400/40 px-3 py-0.5 rounded-full">
            {speedHz.toFixed(2)} Hz
          </div>
        </div>

        {/* Vintage Script Title */}
        <div className="text-center my-3">
          <div
            className={`text-3xl tracking-tight transition-all ${
              feedbackEnabled
                ? 'font-black uppercase tracking-wider text-zinc-950'
                : 'italic font-serif font-bold text-zinc-950 drop-shadow-sm'
            }`}
          >
            {feedbackEnabled ? 'PHASE 90' : 'phase 90'}
          </div>
          <div className="text-[10px] uppercase font-mono tracking-widest text-zinc-950/70 mt-0.5">
            Wave Digital Filter Emulation · DAFx
          </div>
        </div>

        {/* Red Status LED */}
        <div className="flex flex-col items-center justify-center my-2">
          <div
            className="w-4 h-4 rounded-full border border-zinc-900 transition-all duration-100 shadow-inner"
            style={{
              backgroundColor: isBypassed ? '#450a0a' : '#ef4444',
              boxShadow: isBypassed
                ? 'none'
                : `0 0 ${8 + ledGlow * 12}px ${2 + ledGlow * 4}px rgba(239, 68, 68, ${ledGlow})`,
              filter: isBypassed ? 'none' : 'brightness(1.2)',
            }}
          />
          <span className="text-[9px] font-mono uppercase tracking-wider text-zinc-950 font-bold mt-1">
            {isBypassed ? 'BYPASS' : 'ACTIVE'}
          </span>
        </div>

        {/* Heavy Duty 3PDT Metal Stomp Footswitch */}
        <div className="flex flex-col items-center justify-center mt-2 mb-1">
          <button
            onClick={onToggleBypass}
            className="relative group p-0 border-none bg-transparent cursor-pointer outline-none focus:ring-2 focus:ring-zinc-950 rounded-full"
            title="Click to engage/bypass the phaser"
          >
            <div className="w-16 h-16 rounded-full bg-gradient-to-br from-zinc-300 via-zinc-400 to-zinc-500 shadow-[0_6px_12px_rgba(0,0,0,0.5),inset_0_1px_2px_rgba(255,255,255,0.8)] border border-zinc-600 flex items-center justify-center">
              <div className="w-12 h-12 rounded-full bg-gradient-to-tr from-zinc-500 via-zinc-200 to-zinc-400 shadow-inner flex items-center justify-center">
                <div
                  className={`w-8 h-8 rounded-full bg-gradient-to-b from-zinc-100 to-zinc-400 shadow-[0_2px_4px_rgba(0,0,0,0.4)] transition-transform ${
                    isBypassed ? 'scale-100' : 'scale-95 shadow-none'
                  } group-hover:scale-95 active:scale-90`}
                />
              </div>
            </div>
          </button>
          <span className="text-[10px] font-sans font-semibold tracking-wider text-zinc-950/80 mt-1">
            FOOTSWITCH
          </span>
        </div>

        {/* Circuit Version & Stage Toggles */}
        <div className="mt-4 pt-3 border-t border-orange-400/40 grid grid-cols-2 gap-2 text-xs">
          <div className="bg-orange-700/25 p-2 rounded-lg border border-orange-400/30">
            <div className="text-[10px] font-bold text-zinc-950 uppercase tracking-wider mb-1 flex items-center gap-1">
              <Sliders className="w-3 h-3" /> Circuit Logo Mod
            </div>
            <button
              onClick={() => onToggleFeedback(!feedbackEnabled)}
              className={`w-full py-1 px-1.5 rounded text-[10px] font-bold tracking-tight transition-all ${
                !feedbackEnabled
                  ? 'bg-zinc-900 text-amber-400 shadow'
                  : 'bg-orange-800/40 hover:bg-orange-800/60 text-zinc-950'
              }`}
            >
              {feedbackEnabled ? 'Block (+22k Feedback)' : '1974 Script (No Feedback)'}
            </button>
          </div>

          <div className="bg-orange-700/25 p-2 rounded-lg border border-orange-400/30">
            <div className="text-[10px] font-bold text-zinc-950 uppercase tracking-wider mb-1 flex items-center gap-1">
              <Disc className="w-3 h-3" /> All-Pass Stages
            </div>
            <div className="flex gap-1">
              {[1, 2, 3, 4].map((stage) => (
                <button
                  key={stage}
                  onClick={() => onStagesChange(stage)}
                  className={`flex-1 py-1 rounded text-[11px] font-bold font-mono transition-all ${
                    activeStages === stage
                      ? 'bg-zinc-900 text-amber-400 shadow'
                      : 'bg-orange-800/40 hover:bg-orange-800/60 text-zinc-950'
                  }`}
                  title={`${stage} stage${stage > 1 ? 's' : ''} (${Math.floor(stage / 2)} notches)`}
                >
                  {stage}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Toggle Internal Cavity Button (DAFx14 / Electrosmash findings) */}
        <button
          onClick={() => setShowPcbPanel(!showPcbPanel)}
          className="mt-3 w-full py-1.5 px-3 bg-zinc-950/80 hover:bg-zinc-950 text-amber-300 font-mono text-[11px] font-bold rounded-lg border border-amber-500/30 flex items-center justify-between transition-all"
        >
          <span className="flex items-center gap-1.5">
            <Wrench className="w-3.5 h-3.5 text-amber-400" />
            Internal PCB Trimpot & JFET Matching (DAFx14)
          </span>
          {showPcbPanel ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {/* Internal PCB Cavity Drawer */}
        {showPcbPanel && (
          <div className="mt-3 p-3.5 bg-zinc-950 rounded-xl border border-amber-500/40 text-xs font-mono text-zinc-300 space-y-3 shadow-inner">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
              <span className="text-[11px] font-bold text-amber-400 uppercase">
                Modeling Profile & PCB Trimmers
              </span>
              <span className="text-[9px] text-zinc-500">M1 Reference / Musical</span>
            </div>

            {/* 0. Modeling Profile (M1.5) */}
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span>DSP Modeling Profile:</span>
                <strong className="text-emerald-400">
                  {profile === 'paper_reference' ? 'Paper Reference' : 'Vintage / Musical'}
                </strong>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => onProfileChange('paper_reference')}
                  className={`py-1.5 px-2 rounded text-[10px] font-bold text-left border ${
                    profile === 'paper_reference'
                      ? 'bg-emerald-950/60 text-emerald-300 border-emerald-500'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-800'
                  }`}
                >
                  <div>Paper Reference</div>
                  <div className="text-[8px] font-normal text-zinc-400">Strict DAFx24 (4 stg, 0% tol)</div>
                </button>
                <button
                  onClick={() => onProfileChange('vintage_musical')}
                  className={`py-1.5 px-2 rounded text-[10px] font-bold text-left border ${
                    profile === 'vintage_musical'
                      ? 'bg-amber-950/60 text-amber-300 border-amber-500'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-800'
                  }`}
                >
                  <div>Vintage / Musical</div>
                  <div className="text-[8px] font-normal text-zinc-400">Mods &amp; musical approx.</div>
                </button>
              </div>
            </div>

            {/* 0b. JFET Model Selector (M1.4) */}
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span>JFET Resistance Model:</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => onJfetModelChange('paper_reference')}
                  className={`py-1.5 px-2 rounded text-[10px] font-bold text-left border ${
                    jfetModel === 'paper_reference'
                      ? 'bg-cyan-950/60 text-cyan-300 border-cyan-500'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-800'
                  }`}
                >
                  <div>DAFx24 Piecewise</div>
                  <div className="text-[8px] font-normal text-zinc-400">Shichman-Hodges (cutoff/ohmic/sat)</div>
                </button>
                <button
                  onClick={() => onJfetModelChange('smooth_musical')}
                  className={`py-1.5 px-2 rounded text-[10px] font-bold text-left border ${
                    jfetModel === 'smooth_musical'
                      ? 'bg-purple-950/60 text-purple-300 border-purple-500'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-800'
                  }`}
                >
                  <div>Smooth Softplus (Exp.)</div>
                  <div className="text-[8px] font-normal text-zinc-400">Experimental musical option</div>
                </button>
              </div>
            </div>

            {/* 1. Internal Bias Trimpot */}
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span>Internal 250k Bias Trimpot:</span>
                <strong className="text-amber-400">{biasVoltage.toFixed(2)} V</strong>
              </div>
              <input
                type="range"
                min="2.9"
                max="3.6"
                step="0.01"
                value={biasVoltage}
                onChange={(e) => onBiasVoltageChange(parseFloat(e.target.value))}
                className="w-full accent-amber-500 h-1"
              />
              <div className="flex justify-between text-[9px] text-zinc-500 mt-0.5">
                <span>2.9V (Cold/Pinched)</span>
                <span className="text-amber-300 font-semibold">3.25V (Factory Sweet Spot)</span>
                <span>3.6V (Hot/Compressed)</span>
              </div>
            </div>

            {/* 2. JFET Matching Spread */}
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span>JFET Matching Tolerance (DAFx14):</span>
                <strong className="text-amber-400">
                  {jfetMatchingSpread === 0
                    ? '0% (Ideal Lab Match)'
                    : jfetMatchingSpread <= 0.035
                    ? '±3% (Vintage Matched Quad)'
                    : '±8% (Unmatched Transistors)'}
                </strong>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {[
                  { label: 'Ideal (0%)', val: 0.0 },
                  { label: 'Vintage Quad (3%)', val: 0.03 },
                  { label: 'Unmatched (8%)', val: 0.08 },
                ].map((item) => (
                  <button
                    key={item.label}
                    onClick={() => onJfetMatchingSpreadChange(item.val)}
                    className={`py-1 px-1 rounded text-[10px] font-bold transition-all border ${
                      Math.abs(jfetMatchingSpread - item.val) < 0.01
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500'
                        : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <p className="text-[9px] text-zinc-500 mt-1 leading-tight">
                Tolerance spread shifts stage frequencies slightly, creating lush multi-dimensional notches.
              </p>
            </div>

            {/* 3. LFO Waveshaping Model */}
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span>LFO Waveform Shaping:</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => onLfoShapeChange('curved_analog')}
                  className={`py-1.5 px-2 rounded text-[10px] font-bold text-left border ${
                    lfoShape === 'curved_analog'
                      ? 'bg-purple-950/60 text-purple-300 border-purple-500'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-800'
                  }`}
                >
                  <div>Analog Curved RC</div>
                  <div className="text-[8px] font-normal text-zinc-400">DAFx14 / R28-C8 filter</div>
                </button>
                <button
                  onClick={() => onLfoShapeChange('pure_triangle')}
                  className={`py-1.5 px-2 rounded text-[10px] font-bold text-left border ${
                    lfoShape === 'pure_triangle'
                      ? 'bg-purple-950/60 text-purple-300 border-purple-500'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-800'
                  }`}
                >
                  <div>Pure Triangle</div>
                  <div className="text-[8px] font-normal text-zinc-400">DAFx24 Section 5 spec</div>
                </button>
              </div>
            </div>

            {/* 4. Op-Amp Warmth */}
            <div className="flex items-center justify-between pt-1">
              <div>
                <div className="text-[11px] font-bold text-zinc-200">
                  Op-Amp Soft Saturation (Huovilainen DAFx05)
                </div>
                <div className="text-[9px] text-zinc-500">
                  Vintage LM1458 op-amp single-supply 9V headroom
                </div>
              </div>
              <button
                onClick={() => onAnalogWarmthChange(!analogWarmth)}
                className={`px-2.5 py-1 rounded text-[10px] font-bold font-mono transition-all ${
                  analogWarmth
                    ? 'bg-emerald-950 text-emerald-300 border border-emerald-700'
                    : 'bg-zinc-900 text-zinc-500 border border-zinc-800'
                }`}
              >
                {analogWarmth ? 'ENABLED' : 'OFF'}
              </button>
            </div>
          </div>
        )}

        {/* Audio Trim Controls */}
        <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] font-mono text-zinc-950">
          <div className="flex items-center justify-between bg-orange-700/20 px-2 py-1 rounded border border-orange-400/20">
            <span className="font-semibold text-[10px]">IN GAIN:</span>
            <input
              type="range"
              min="0.1"
              max="1.5"
              step="0.05"
              value={inputGain}
              onChange={(e) => onInputGainChange(parseFloat(e.target.value))}
              className="w-16 accent-zinc-900 h-1"
            />
          </div>
          <div className="flex items-center justify-between bg-orange-700/20 px-2 py-1 rounded border border-orange-400/20">
            <span className="font-semibold text-[10px]">OUT VOL:</span>
            <input
              type="range"
              min="0.1"
              max="1.5"
              step="0.05"
              value={outputVolume}
              onChange={(e) => onOutputVolumeChange(parseFloat(e.target.value))}
              className="w-16 accent-zinc-900 h-1"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
