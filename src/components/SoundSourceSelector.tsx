import React, { useRef } from 'react';
import { Play, Square, Mic, Upload, Music, Radio, Disc, Waves, Volume2 } from 'lucide-react';
import { SoundSourceType, AudioEngine } from '../dsp/audioEngine';

interface SoundSourceSelectorProps {
  engine: AudioEngine;
  currentSource: SoundSourceType;
  isPlaying: boolean;
  onPlayToggle: () => void;
  onSelectSource: (src: SoundSourceType, file?: File) => void;
}

export const SoundSourceSelector: React.FC<SoundSourceSelectorProps> = ({
  engine,
  currentSource,
  isPlaying,
  onPlayToggle,
  onSelectSource,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sources: { id: SoundSourceType; label: string; icon: React.ReactNode; desc: string }[] = [
    {
      id: 'guitar_riff',
      label: 'Rock / Funky Guitar Riff',
      icon: <Music className="w-4 h-4 text-amber-400" />,
      desc: 'Authentic electric guitar string pluck riff',
    },
    {
      id: 'guitar_chords',
      label: 'Clean Guitar Chords',
      icon: <Disc className="w-4 h-4 text-emerald-400" />,
      desc: 'Em7, A9, Cmaj7 fingerpicked chord progression',
    },
    {
      id: 'synth_pad',
      label: 'Warm Analog Synth Pad',
      icon: <Radio className="w-4 h-4 text-purple-400" />,
      desc: 'Rich harmonic chords with resonant filter sweep',
    },
    {
      id: 'pink_noise',
      label: 'Pink Noise (Dual Notch View)',
      icon: <Waves className="w-4 h-4 text-cyan-400" />,
      desc: 'Ideal for clearly seeing the 2 sweeping notches',
    },
    {
      id: 'sine_1khz',
      label: '1 kHz Sine Wave (Paper Test)',
      icon: <ActivityIcon className="w-4 h-4 text-yellow-400" />,
      desc: 'Exact test tone from Section 5 of the DAFx24 paper',
    },
    {
      id: 'chirp',
      label: 'Chirp Sweep (100Hz - 10kHz)',
      icon: <Waves className="w-4 h-4 text-blue-400" />,
      desc: 'Logarithmic frequency sweep to hear phaser sweep',
    },
    {
      id: 'mic',
      label: 'Guitar / Mic Live In',
      icon: <Mic className="w-4 h-4 text-rose-400" />,
      desc: 'Plug in real guitar via audio interface',
    },
    {
      id: 'file',
      label: 'Upload Audio File (.wav/.mp3)',
      icon: <Upload className="w-4 h-4 text-orange-400" />,
      desc: 'Play your own recorded guitar tracks',
    },
  ];

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectSource('file', file);
    }
  };

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 shadow-lg">
      <div className="flex flex-wrap items-center justify-between pb-3 border-b border-zinc-800 gap-3">
        <div className="flex items-center gap-3">
          <button
            onClick={onPlayToggle}
            className={`flex items-center gap-2 px-5 py-2.5 rounded-lg font-mono font-bold text-xs uppercase tracking-wider transition-all shadow-md ${
              isPlaying
                ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-950/50'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-950/50'
            }`}
          >
            {isPlaying ? (
              <>
                <Square className="w-4 h-4 fill-current" /> Stop Audio
              </>
            ) : (
              <>
                <Play className="w-4 h-4 fill-current" /> Play Generator
              </>
            )}
          </button>

          <div>
            <div className="text-xs font-mono font-bold text-zinc-200">
              AUDIO GENERATOR & INPUT ROUTING
            </div>
            <div className="text-[11px] text-zinc-400">
              Select signal source to process through the WDF Phase 90 model
            </div>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={handleFileUpload}
        />
      </div>

      {/* Grid of Sound Sources */}
      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {sources.map((src) => {
          const isSelected = currentSource === src.id;
          return (
            <button
              key={src.id}
              onClick={() => {
                if (src.id === 'file') {
                  fileInputRef.current?.click();
                } else {
                  onSelectSource(src.id);
                }
              }}
              className={`p-2.5 rounded-lg text-left transition-all border flex flex-col justify-between ${
                isSelected
                  ? 'bg-amber-950/40 border-amber-500/80 shadow-inner'
                  : 'bg-zinc-950/60 border-zinc-800/80 hover:bg-zinc-800/40'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  {src.icon}
                  <span
                    className={`text-xs font-bold font-mono ${
                      isSelected ? 'text-amber-400' : 'text-zinc-300'
                    }`}
                  >
                    {src.label}
                  </span>
                </div>
                {isSelected && (
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                )}
              </div>
              <p className="text-[10px] text-zinc-500 line-clamp-1 leading-normal">
                {src.desc}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
};

function ActivityIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      viewBox="0 0 24 24"
    >
      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
    </svg>
  );
}
