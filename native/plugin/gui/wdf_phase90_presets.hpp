#pragma once
/**
 * M4.3 Curated Factory Presets for the WDF Phase 90 Desktop Plugin
 *
 * Exact 1:1 parameter mirror of `M2_MUSICAL_PRESETS` in `src/dsp/musicalPresets.ts`.
 * Strictly distinguishes the canonical DAFx-24 reference calibration preset from
 * creative musical presets.
 */

#include <cstdint>

namespace wdf_phase90_gui {

struct FactoryPreset {
  const char* id;
  const char* name;
  const char* badge;        // "CANONICAL DAFx-24" or "CREATIVE MUSICAL"
  const char* subtitle;     // Short engineering descriptor shown in UI
  bool isCanonical;
  double speedHz;
  double profile;           // 0 = Paper Reference, 1 = Vintage Musical
  double jfetModel;         // 0 = Paper Reference (2N5952), 1 = Smooth Musical
  double lfoOffsetV;
  double lfoDepthV;
  double lfoDuty;
  double lfoShape;          // 0 = Pure Triangle, 1 = Curved Analog
  double stages;            // 1..4
  double feedback;          // 0..0.90
  double jfetSpread;        // 0..0.15
  double analogWarmth;      // 0 = Off, 1 = On
  double mix;               // 0..1.0
  double stereoPhaseDeg;    // 0..180.0
};

inline constexpr uint32_t kFactoryPresetCount = 10u;

inline constexpr FactoryPreset kFactoryPresets[kFactoryPresetCount] = {
    {
        "reference_calibration",
        "Reference Calibration",
        "CANONICAL",
        "DAFx-24 Sec. 5: 2.0 Hz tri, 3.25V, 4 matched stages",
        true,
        2.0, 0.0, 0.0, 3.25, 0.15, 0.65, 0.0, 4.0, 0.0, 0.0, 0.0, 1.0, 0.0,
    },
    {
        "script_slow",
        "Script Slow",
        "MUSICAL",
        "0.365 Hz lush sweep, smooth JFET, analog curve",
        false,
        0.365, 1.0, 1.0, 3.25, 0.15, 0.65, 1.0, 4.0, 0.0, 0.02, 1.0, 1.0, 0.0,
    },
    {
        "script_classic",
        "Script Classic",
        "MUSICAL",
        "1.5 Hz balanced 4-stage sweep, 3% JFET spread",
        false,
        1.5, 1.0, 1.0, 3.25, 0.15, 0.65, 1.0, 4.0, 0.0, 0.03, 1.0, 1.0, 0.0,
    },
    {
        "script_fast",
        "Script Fast",
        "MUSICAL",
        "7.675 Hz rotary shimmer, physical 2N5952 JFET",
        false,
        7.675, 0.0, 0.0, 3.25, 0.15, 0.65, 0.0, 4.0, 0.0, 0.0, 0.0, 1.0, 0.0,
    },
    {
        "deep_sweep",
        "Deep Sweep",
        "MUSICAL",
        "Extended 0.20V excursion into deep low-mid notches",
        false,
        0.65, 1.0, 0.0, 3.28, 0.20, 0.65, 1.0, 4.0, 0.0, 0.02, 0.0, 1.0, 0.0,
    },
    {
        "funk_phase",
        "Funk Phase",
        "MUSICAL",
        "1.925 Hz snappy mid focus, pick-attack harmonics",
        false,
        1.925, 0.0, 0.0, 3.27, 0.15, 0.65, 0.0, 4.0, 0.0, 0.0, 0.0, 1.0, 0.0,
    },
    {
        "vintage_mismatch",
        "Vintage Mismatch",
        "MUSICAL",
        "8% JFET quad spread for organic staggered notches",
        false,
        1.2, 1.0, 0.0, 3.25, 0.15, 0.65, 1.0, 4.0, 0.0, 0.08, 1.0, 1.0, 0.0,
    },
    {
        "block_resonance",
        "Block Resonance",
        "MUSICAL",
        "22% AC-coupled feedback inspired by Block-Logo R28",
        false,
        1.4, 1.0, 1.0, 3.25, 0.15, 0.65, 1.0, 4.0, 0.22, 0.03, 1.0, 1.0, 0.0,
    },
    {
        "subtle_synth",
        "Subtle Synth",
        "MUSICAL",
        "2-stage single-notch sweep for wide keys & pads",
        false,
        0.55, 1.0, 1.0, 3.28, 0.14, 0.65, 1.0, 2.0, 0.0, 0.02, 0.0, 1.0, 0.0,
    },
    {
        "experimental_bias",
        "Experimental Bias",
        "MUSICAL",
        "Cold 3.15V trimpot near JFET pinch-off saturation",
        false,
        0.9, 0.0, 0.0, 3.15, 0.14, 0.65, 0.0, 4.0, 0.0, 0.0, 0.0, 1.0, 0.0,
    },
};

} // namespace wdf_phase90_gui
