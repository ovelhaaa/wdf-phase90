#pragma once
/**
 * M4.3 Shared Parameter IDs, Live Telemetry Snapshot & Host Callback Bridge
 *
 * Connects the platform-neutral software UI renderer (`wdf_phase90_gui_renderer.hpp`)
 * and OS window wrappers (Win32 / X11 / Cocoa) to the CLAP plugin core without
 * heap-allocating `std::function` objects or requiring RTTI/exceptions.
 */

#include <cstdint>

namespace wdf_phase90_gui {

inline constexpr uint32_t kLogicalWidth = 960u;
inline constexpr uint32_t kLogicalHeight = 500u;

enum GuiParamId : uint32_t {
  kGuiParamSpeedHz = 0,
  kGuiParamProfile = 1,
  kGuiParamJfetModel = 2,
  kGuiParamLfoOffsetV = 3,
  kGuiParamLfoDepthV = 4,
  kGuiParamLfoDuty = 5,
  kGuiParamLfoShape = 6,
  kGuiParamStages = 7,
  kGuiParamFeedback = 8,
  kGuiParamJfetSpread = 9,
  kGuiParamAnalogWarmth = 10,
  kGuiParamMix = 11,
  kGuiParamStereoPhaseDeg = 12,
  kGuiParamBypass = 13,
  kGuiParamCount = 14,
};

struct GuiTelemetry {
  float rightVoltageV = 3.25f;
  float lfoPhase = 0.0f;       // [0, 1)
  float lfoVoltageV = 3.25f;   // Instantaneous V_LFO (V)
  float rJfetOhms = 12000.0f;  // Instantaneous JFET channel resistance (Ohms)
  float breakFreqHz = 600.0f;  // Instantaneous all-pass break frequency (Hz)
  float peakIn = 0.0f;         // Linear block peak input [0..1+]
  float peakOut = 0.0f;        // Linear block peak output [0..1+]
  float sampleRate = 48000.0f;
};

struct GuiCallbacks {
  void* ctx = nullptr;
  // Optional SPSC transaction for multi-control edits on the GUI thread.
  bool (*beginBatch)(void* ctx, uint32_t events) = nullptr;
  void (*commitBatch)(void* ctx) = nullptr;
  double (*getParam)(void* ctx, uint32_t paramId) = nullptr;
  void (*beginGesture)(void* ctx, uint32_t paramId) = nullptr;
  void (*setParam)(void* ctx, uint32_t paramId, double value) = nullptr;
  void (*endGesture)(void* ctx, uint32_t paramId) = nullptr;
  void (*getTelemetry)(void* ctx, GuiTelemetry* out) = nullptr;
};

} // namespace wdf_phase90_gui
