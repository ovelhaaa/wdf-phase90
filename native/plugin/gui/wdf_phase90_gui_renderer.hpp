#pragma once
/**
 * M4.3 Pure C++17 Anti-Aliased Software UI Renderer & Interaction Engine
 *
 * Renders the custom hardware-inspired WDF Phase 90 faceplate (760 x 440 logical px)
 * into a 32-bit BGRA framebuffer (`0xAARRGGBB` little-endian = bytes [B, G, R, A])
 * with zero third-party GUI dependencies, zero audio-thread locks, and strict
 * `-fno-exceptions -fno-rtti -Wall -Wextra -Werror` / MSVC `/W4` compatibility.
 *
 * Features:
 *   - Classic anodized MXR Phase 90 tangerine stompbox column with hero SPEED knob,
 *     pulsing live LFO LED, and brushed metallic BYPASS stomp footswitch
 *   - Live laboratory oscilloscope displaying real-time LFO sweep waveform, phase cursor,
 *     instantaneous V_LFO, R_JFET, all-pass break frequency, and IN/OUT peak LED meters
 *   - 7 precision secondary rotary controls (Bias, Depth, Duty, Feedback, Spread, Stereo, Mix)
 *   - 4 tactile switch groups (JFET Model, LFO Shape, Stages 1-4, Analog Warmth) + Profile switch
 *   - 10 built-in factory presets matching `M2_MUSICAL_PRESETS` (`<` / Name / `>`)
 *   - Smooth vertical knob drag, Shift fine-adjust, mouse wheel, and double-click reset
 */

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <new>

#include "wdf_phase90_gui_bridge.hpp"
#include "wdf_phase90_presets.hpp"

namespace wdf_phase90_gui {

namespace detail {

inline constexpr float kPiF = 3.14159265358979323846f;

inline float clampF(float v, float lo, float hi) noexcept {
  return v < lo ? lo : (v > hi ? hi : v);
}

inline double clampD(double v, double lo, double hi) noexcept {
  return v < lo ? lo : (v > hi ? hi : v);
}

inline uint32_t makeColor(uint8_t r, uint8_t g, uint8_t b, uint8_t a = 255u) noexcept {
  return (static_cast<uint32_t>(a) << 24) | (static_cast<uint32_t>(r) << 16) |
         (static_cast<uint32_t>(g) << 8) | static_cast<uint32_t>(b);
}

inline uint32_t lerpColor(uint32_t c0, uint32_t c1, float t) noexcept {
  const float u = clampF(t, 0.0f, 1.0f);
  const float inv = 1.0f - u;
  const uint32_t r0 = (c0 >> 16) & 0xFFu;
  const uint32_t g0 = (c0 >> 8) & 0xFFu;
  const uint32_t b0 = c0 & 0xFFu;
  const uint32_t r1 = (c1 >> 16) & 0xFFu;
  const uint32_t g1 = (c1 >> 8) & 0xFFu;
  const uint32_t b1 = c1 & 0xFFu;
  const uint8_t r = static_cast<uint8_t>(r0 * inv + r1 * u + 0.5f);
  const uint8_t g = static_cast<uint8_t>(g0 * inv + g1 * u + 0.5f);
  const uint8_t b = static_cast<uint8_t>(b0 * inv + b1 * u + 0.5f);
  return makeColor(r, g, b, 255u);
}

inline uint32_t blendPixel(uint32_t dst, uint32_t src, float alpha) noexcept {
  if (alpha <= 0.001f) return dst;
  if (alpha >= 0.999f) return (src | 0xFF000000u);
  const float inv = 1.0f - alpha;
  const float dr = static_cast<float>((dst >> 16) & 0xFFu);
  const float dg = static_cast<float>((dst >> 8) & 0xFFu);
  const float db = static_cast<float>(dst & 0xFFu);
  const float sr = static_cast<float>((src >> 16) & 0xFFu);
  const float sg = static_cast<float>((src >> 8) & 0xFFu);
  const float sb = static_cast<float>(src & 0xFFu);
  const uint8_t r = static_cast<uint8_t>(clampF(dr * inv + sr * alpha + 0.5f, 0.0f, 255.0f));
  const uint8_t g = static_cast<uint8_t>(clampF(dg * inv + sg * alpha + 0.5f, 0.0f, 255.0f));
  const uint8_t b = static_cast<uint8_t>(clampF(db * inv + sb * alpha + 0.5f, 0.0f, 255.0f));
  return makeColor(r, g, b, 255u);
}

// Crisp 5x7 ASCII bitmap font (32..95: space through '_', lowercase mapped to uppercase)
// Each glyph has 7 rows, bit 4 is leftmost pixel, bit 0 is rightmost pixel.
inline const uint8_t* glyph5x7(char ch) noexcept {
  unsigned char uc = static_cast<unsigned char>(ch);
  if (uc >= 'a' && uc <= 'z') {
    uc = static_cast<unsigned char>(uc - 'a' + 'A');
  }
  static constexpr uint8_t kBlank[7] = {0, 0, 0, 0, 0, 0, 0};
  switch (uc) {
    case ' ': { static constexpr uint8_t g[7] = {0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00}; return g; }
    case '!': { static constexpr uint8_t g[7] = {0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04}; return g; }
    case '%': { static constexpr uint8_t g[7] = {0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03}; return g; }
    case '&': { static constexpr uint8_t g[7] = {0x0C, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0D}; return g; }
    case '(': { static constexpr uint8_t g[7] = {0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02}; return g; }
    case ')': { static constexpr uint8_t g[7] = {0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08}; return g; }
    case '+': { static constexpr uint8_t g[7] = {0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00}; return g; }
    case ',': { static constexpr uint8_t g[7] = {0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x08}; return g; }
    case '-': { static constexpr uint8_t g[7] = {0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00}; return g; }
    case '.': { static constexpr uint8_t g[7] = {0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C}; return g; }
    case '/': { static constexpr uint8_t g[7] = {0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10}; return g; }
    case ':': { static constexpr uint8_t g[7] = {0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x00}; return g; }
    case '<': { static constexpr uint8_t g[7] = {0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02}; return g; }
    case '>': { static constexpr uint8_t g[7] = {0x08, 0x04, 0x02, 0x01, 0x02, 0x04, 0x08}; return g; }
    case '_': { static constexpr uint8_t g[7] = {0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1F}; return g; }
    case '|': { static constexpr uint8_t g[7] = {0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04}; return g; }
    case '0': { static constexpr uint8_t g[7] = {0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E}; return g; }
    case '1': { static constexpr uint8_t g[7] = {0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E}; return g; }
    case '2': { static constexpr uint8_t g[7] = {0x0E, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1F}; return g; }
    case '3': { static constexpr uint8_t g[7] = {0x0E, 0x11, 0x01, 0x06, 0x01, 0x11, 0x0E}; return g; }
    case '4': { static constexpr uint8_t g[7] = {0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02}; return g; }
    case '5': { static constexpr uint8_t g[7] = {0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E}; return g; }
    case '6': { static constexpr uint8_t g[7] = {0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E}; return g; }
    case '7': { static constexpr uint8_t g[7] = {0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08}; return g; }
    case '8': { static constexpr uint8_t g[7] = {0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E}; return g; }
    case '9': { static constexpr uint8_t g[7] = {0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C}; return g; }
    case 'A': { static constexpr uint8_t g[7] = {0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11}; return g; }
    case 'B': { static constexpr uint8_t g[7] = {0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E}; return g; }
    case 'C': { static constexpr uint8_t g[7] = {0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E}; return g; }
    case 'D': { static constexpr uint8_t g[7] = {0x1C, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1C}; return g; }
    case 'E': { static constexpr uint8_t g[7] = {0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F}; return g; }
    case 'F': { static constexpr uint8_t g[7] = {0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10}; return g; }
    case 'G': { static constexpr uint8_t g[7] = {0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F}; return g; }
    case 'H': { static constexpr uint8_t g[7] = {0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11}; return g; }
    case 'I': { static constexpr uint8_t g[7] = {0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E}; return g; }
    case 'J': { static constexpr uint8_t g[7] = {0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0C}; return g; }
    case 'K': { static constexpr uint8_t g[7] = {0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11}; return g; }
    case 'L': { static constexpr uint8_t g[7] = {0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F}; return g; }
    case 'M': { static constexpr uint8_t g[7] = {0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11}; return g; }
    case 'N': { static constexpr uint8_t g[7] = {0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11}; return g; }
    case 'O': { static constexpr uint8_t g[7] = {0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E}; return g; }
    case 'P': { static constexpr uint8_t g[7] = {0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10}; return g; }
    case 'Q': { static constexpr uint8_t g[7] = {0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D}; return g; }
    case 'R': { static constexpr uint8_t g[7] = {0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11}; return g; }
    case 'S': { static constexpr uint8_t g[7] = {0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E}; return g; }
    case 'T': { static constexpr uint8_t g[7] = {0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04}; return g; }
    case 'U': { static constexpr uint8_t g[7] = {0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E}; return g; }
    case 'V': { static constexpr uint8_t g[7] = {0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04}; return g; }
    case 'W': { static constexpr uint8_t g[7] = {0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11}; return g; }
    case 'X': { static constexpr uint8_t g[7] = {0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11}; return g; }
    case 'Y': { static constexpr uint8_t g[7] = {0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04}; return g; }
    case 'Z': { static constexpr uint8_t g[7] = {0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F}; return g; }
    default:
      return kBlank;
  }
}

} // namespace detail

class WdfPhase90GuiRenderer {
 public:
  struct Rect {
    float x, y, w, h;
    bool contains(float px, float py) const noexcept {
      return px >= x && px <= x + w && py >= y && py <= y + h;
    }
  };

  struct KnobSpec {
    uint32_t paramId;
    const char* label;
    float cx;
    float cy;
    float radius;
    double minVal;
    double maxVal;
    double defaultVal;
    bool isHero;
    bool isLogarithmic;
  };

  static constexpr uint32_t kKnobCount = 8u;

  WdfPhase90GuiRenderer() noexcept : pixels_(nullptr) {
    pixels_ = new (std::nothrow) uint32_t[kLogicalWidth * kLogicalHeight];
    if (pixels_) {
      std::memset(pixels_, 0, sizeof(uint32_t) * kLogicalWidth * kLogicalHeight);
    }
    initLayout();
  }

  ~WdfPhase90GuiRenderer() noexcept {
    delete[] pixels_;
    pixels_ = nullptr;
  }

  WdfPhase90GuiRenderer(const WdfPhase90GuiRenderer&) = delete;
  WdfPhase90GuiRenderer& operator=(const WdfPhase90GuiRenderer&) = delete;

  void setCallbacks(const GuiCallbacks& cb) noexcept { callbacks_ = cb; }

  const uint32_t* framebuffer() const noexcept { return pixels_; }
  uint32_t width() const noexcept { return kLogicalWidth; }
  uint32_t height() const noexcept { return kLogicalHeight; }
  int32_t activePresetIndex() const noexcept { return activePresetIndex_; }

  // -------------------------------------------------------------------------
  // Pointer Interaction API (Logical Coordinates [0..760] x [0..440])
  // -------------------------------------------------------------------------

  void onMouseMove(float x, float y, bool shiftDown) noexcept {
    hoverKnob_ = hitTestKnob(x, y);
    if (dragKnob_ >= 0) {
      const KnobSpec& k = knobs_[dragKnob_];
      const float dy = dragStartY_ - y;
      const float sensitivity = shiftDown ? 520.0f : 145.0f;
      const double nextNorm = detail::clampD(dragStartNorm_ + static_cast<double>(dy / sensitivity), 0.0, 1.0);
      const double nextVal = denormalizeKnob(k, nextNorm);
      emitParamValue(k.paramId, nextVal);
    }
  }

  void onMouseDown(float x, float y, bool isDoubleClick) noexcept {
    // 1. Preset selector arrows & center click
    if (rectPresetPrev_.contains(x, y)) {
      const int32_t base = (activePresetIndex_ >= 0) ? activePresetIndex_ : 0;
      const uint32_t nextIdx = static_cast<uint32_t>((base + static_cast<int32_t>(kFactoryPresetCount) - 1) %
                                                     static_cast<int32_t>(kFactoryPresetCount));
      applyPreset(nextIdx);
      return;
    }
    if (rectPresetNext_.contains(x, y) || rectPresetCenter_.contains(x, y)) {
      const int32_t base = (activePresetIndex_ >= 0) ? activePresetIndex_ : -1;
      const uint32_t nextIdx = static_cast<uint32_t>((base + 1) % static_cast<int32_t>(kFactoryPresetCount));
      applyPreset(nextIdx);
      return;
    }

    // 2. Profile segmented switch (Paper Ref vs Vintage Musical)
    if (rectProfilePaper_.contains(x, y)) {
      emitDiscreteClick(kGuiParamProfile, 0.0);
      return;
    }
    if (rectProfileVintage_.contains(x, y)) {
      emitDiscreteClick(kGuiParamProfile, 1.0);
      return;
    }

    // 3. Stomp Bypass footswitch
    {
      const float dx = x - footswitchCx_;
      const float dy = y - footswitchCy_;
      if (dx * dx + dy * dy <= (footswitchR_ + 8.0f) * (footswitchR_ + 8.0f)) {
        const double cur = queryParam(kGuiParamBypass);
        emitDiscreteClick(kGuiParamBypass, cur >= 0.5 ? 0.0 : 1.0);
        return;
      }
    }

    // 4. Knobs (double-click resets to default; single-click starts gesture drag)
    const int32_t kIdx = hitTestKnob(x, y);
    if (kIdx >= 0) {
      const KnobSpec& k = knobs_[kIdx];
      if (isDoubleClick) {
        emitDiscreteClick(k.paramId, k.defaultVal);
        dragKnob_ = -1;
        return;
      }
      dragKnob_ = kIdx;
      dragStartY_ = y;
      dragStartNorm_ = normalizeKnob(k, queryParam(k.paramId));
      if (callbacks_.beginGesture) {
        callbacks_.beginGesture(callbacks_.ctx, k.paramId);
      }
      return;
    }

    // 5. Lower switch bay (JFET Model, LFO Shape, Stages 1..4, Analog Warmth)
    if (rectJfetPaper_.contains(x, y)) {
      emitDiscreteClick(kGuiParamJfetModel, 0.0);
      return;
    }
    if (rectJfetSmooth_.contains(x, y)) {
      emitDiscreteClick(kGuiParamJfetModel, 1.0);
      return;
    }
    if (rectShapeTri_.contains(x, y)) {
      emitDiscreteClick(kGuiParamLfoShape, 0.0);
      return;
    }
    if (rectShapeCurved_.contains(x, y)) {
      emitDiscreteClick(kGuiParamLfoShape, 1.0);
      return;
    }
    for (uint32_t s = 0; s < 4u; ++s) {
      if (rectStages_[s].contains(x, y)) {
        emitDiscreteClick(kGuiParamStages, static_cast<double>(s + 1u));
        return;
      }
    }
    if (rectWarmthOff_.contains(x, y)) {
      emitDiscreteClick(kGuiParamAnalogWarmth, 0.0);
      return;
    }
    if (rectWarmthOn_.contains(x, y)) {
      emitDiscreteClick(kGuiParamAnalogWarmth, 1.0);
      return;
    }
  }

  void onMouseUp() noexcept {
    if (dragKnob_ >= 0) {
      const uint32_t pid = knobs_[dragKnob_].paramId;
      dragKnob_ = -1;
      if (callbacks_.endGesture) {
        callbacks_.endGesture(callbacks_.ctx, pid);
      }
    }
  }

  void onMouseWheel(float x, float y, float deltaSteps, bool shiftDown) noexcept {
    const int32_t kIdx = hitTestKnob(x, y);
    if (kIdx < 0) return;
    const KnobSpec& k = knobs_[kIdx];
    const double curNorm = normalizeKnob(k, queryParam(k.paramId));
    const double step = shiftDown ? 0.01 : 0.04;
    const double nextNorm = detail::clampD(curNorm + static_cast<double>(deltaSteps) * step, 0.0, 1.0);
    emitDiscreteClick(k.paramId, denormalizeKnob(k, nextNorm));
  }

  void applyPreset(uint32_t presetIndex) noexcept {
    if (presetIndex >= kFactoryPresetCount) return;
    const FactoryPreset& pr = kFactoryPresets[presetIndex];
    activePresetIndex_ = static_cast<int32_t>(presetIndex);

    // Emit clean gesture-wrapped CLAP parameter updates for the preset
    emitDiscreteClick(kGuiParamProfile, pr.profile);
    emitDiscreteClick(kGuiParamSpeedHz, pr.speedHz);
    emitDiscreteClick(kGuiParamJfetModel, pr.jfetModel);
    emitDiscreteClick(kGuiParamLfoOffsetV, pr.lfoOffsetV);
    emitDiscreteClick(kGuiParamLfoDepthV, pr.lfoDepthV);
    emitDiscreteClick(kGuiParamLfoDuty, pr.lfoDuty);
    emitDiscreteClick(kGuiParamLfoShape, pr.lfoShape);
    emitDiscreteClick(kGuiParamStages, pr.stages);
    emitDiscreteClick(kGuiParamFeedback, pr.feedback);
    emitDiscreteClick(kGuiParamJfetSpread, pr.jfetSpread);
    emitDiscreteClick(kGuiParamAnalogWarmth, pr.analogWarmth);
    emitDiscreteClick(kGuiParamMix, pr.mix);
    emitDiscreteClick(kGuiParamStereoPhaseDeg, pr.stereoPhaseDeg);
  }

  // -------------------------------------------------------------------------
  // Frame Render Entry Point (~30 Hz)
  // -------------------------------------------------------------------------

  void render() noexcept {
    if (!pixels_) return;

    // Fetch live parameters & telemetry snapshot
    double p[kGuiParamCount];
    for (uint32_t i = 0; i < kGuiParamCount; ++i) {
      p[i] = queryParam(i);
    }

    GuiTelemetry tel{};
    if (callbacks_.getTelemetry) {
      callbacks_.getTelemetry(callbacks_.ctx, &tel);
    }

    // Smooth UI peak meters & detect whether current params still match a factory preset
    const float rawIn = detail::clampF(tel.peakIn, 0.0f, 1.5f);
    const float rawOut = detail::clampF(tel.peakOut, 0.0f, 1.5f);
    smoothPeakIn_ = (rawIn > smoothPeakIn_) ? rawIn : (smoothPeakIn_ * 0.84f);
    smoothPeakOut_ = (rawOut > smoothPeakOut_) ? rawOut : (smoothPeakOut_ * 0.84f);
    activePresetIndex_ = detectMatchingPreset(p);

    const bool bypassed = (p[kGuiParamBypass] >= 0.5);

    // 1. Outer Studio Anodized Chassis Background
    fillVerticalGradient(0, 0, kLogicalWidth, kLogicalHeight,
                         detail::makeColor(24, 28, 36), detail::makeColor(16, 19, 25));
    strokeRoundedRect(1.0f, 1.0f, static_cast<float>(kLogicalWidth) - 2.0f,
                      static_cast<float>(kLogicalHeight) - 2.0f, 8.0f,
                      detail::makeColor(52, 60, 74));

    // 2. Top Header Bar
    drawHeaderBar(p);

    // 3. Left Classic MXR Phase 90 Tangerine Stompbox Column
    drawStompboxColumn(p, tel, bypassed);

    // 4. Right Top: Live LFO Oscilloscope & JFET Telemetry Display
    drawTelemetryScope(p, tel, bypassed);

    // 5. Right Middle: 7 Precision Rotary Knobs Deck
    drawSecondaryKnobsDeck(p);

    // 6. Right Bottom: Circuit & Analog Mod Switch Bay
    drawSwitchBay(p);
  }

 private:
  void initLayout() noexcept {
    rectPresetPrev_ = {274.0f, 12.0f, 28.0f, 30.0f};
    rectPresetCenter_ = {305.0f, 12.0f, 244.0f, 30.0f};
    rectPresetNext_ = {552.0f, 12.0f, 28.0f, 30.0f};
    rectProfilePaper_ = {596.0f, 12.0f, 74.0f, 30.0f};
    rectProfileVintage_ = {670.0f, 12.0f, 74.0f, 30.0f};

    footswitchCx_ = 125.0f;
    footswitchCy_ = 354.0f;
    footswitchR_ = 27.0f;

    // Hero Speed knob + 7 secondary knobs
    knobs_[0] = {kGuiParamSpeedHz, "SPEED", 125.0f, 194.0f, 48.0f, 0.05, 20.0, 2.0, true, true};

    const float deckStartX = 285.0f;
    const float deckStepX = 70.3f;
    const float deckCy = 259.0f;
    knobs_[1] = {kGuiParamLfoOffsetV, "BIAS", deckStartX + 0.0f * deckStepX, deckCy, 21.0f, 2.80, 3.70, 3.25, false, false};
    knobs_[2] = {kGuiParamLfoDepthV, "DEPTH", deckStartX + 1.0f * deckStepX, deckCy, 21.0f, 0.00, 0.50, 0.15, false, false};
    knobs_[3] = {kGuiParamLfoDuty, "DUTY", deckStartX + 2.0f * deckStepX, deckCy, 21.0f, 0.10, 0.90, 0.65, false, false};
    knobs_[4] = {kGuiParamFeedback, "FDBK", deckStartX + 3.0f * deckStepX, deckCy, 21.0f, 0.00, 0.90, 0.00, false, false};
    knobs_[5] = {kGuiParamJfetSpread, "SPREAD", deckStartX + 4.0f * deckStepX, deckCy, 21.0f, 0.00, 0.15, 0.00, false, false};
    knobs_[6] = {kGuiParamStereoPhaseDeg, "STEREO", deckStartX + 5.0f * deckStepX, deckCy, 21.0f, 0.00, 180.0, 0.00, false, false};
    knobs_[7] = {kGuiParamMix, "MIX", deckStartX + 6.0f * deckStepX, deckCy, 21.0f, 0.00, 1.00, 1.00, false, false};

    // Lower switch bay rectangles
    rectJfetPaper_ = {262.0f, 368.0f, 66.0f, 36.0f};
    rectJfetSmooth_ = {328.0f, 368.0f, 66.0f, 36.0f};

    rectShapeTri_ = {408.0f, 368.0f, 60.0f, 36.0f};
    rectShapeCurved_ = {468.0f, 368.0f, 60.0f, 36.0f};

    for (uint32_t s = 0; s < 4u; ++s) {
      rectStages_[s] = {542.0f + static_cast<float>(s) * 26.0f, 368.0f, 26.0f, 36.0f};
    }

    rectWarmthOff_ = {660.0f, 368.0f, 36.0f, 36.0f};
    rectWarmthOn_ = {696.0f, 368.0f, 36.0f, 36.0f};
  }

  double queryParam(uint32_t paramId) const noexcept {
    if (callbacks_.getParam) {
      return callbacks_.getParam(callbacks_.ctx, paramId);
    }
    return 0.0;
  }

  void emitParamValue(uint32_t paramId, double value) noexcept {
    if (callbacks_.setParam) {
      callbacks_.setParam(callbacks_.ctx, paramId, value);
    }
  }

  void emitDiscreteClick(uint32_t paramId, double value) noexcept {
    if (callbacks_.beginGesture) callbacks_.beginGesture(callbacks_.ctx, paramId);
    if (callbacks_.setParam) callbacks_.setParam(callbacks_.ctx, paramId, value);
    if (callbacks_.endGesture) callbacks_.endGesture(callbacks_.ctx, paramId);
  }

  int32_t hitTestKnob(float x, float y) const noexcept {
    for (uint32_t i = 0; i < kKnobCount; ++i) {
      const float dx = x - knobs_[i].cx;
      const float dy = y - knobs_[i].cy;
      const float r = knobs_[i].radius + 7.0f;
      if (dx * dx + dy * dy <= r * r) {
        return static_cast<int32_t>(i);
      }
    }
    return -1;
  }

  static double normalizeKnob(const KnobSpec& k, double val) noexcept {
    const double clamped = detail::clampD(val, k.minVal, k.maxVal);
    if (k.isLogarithmic && k.minVal > 0.0) {
      const double lo = std::log(k.minVal);
      const double hi = std::log(k.maxVal);
      return detail::clampD((std::log(clamped) - lo) / (hi - lo), 0.0, 1.0);
    }
    return detail::clampD((clamped - k.minVal) / (k.maxVal - k.minVal), 0.0, 1.0);
  }

  static double denormalizeKnob(const KnobSpec& k, double norm) noexcept {
    const double u = detail::clampD(norm, 0.0, 1.0);
    if (k.isLogarithmic && k.minVal > 0.0) {
      const double lo = std::log(k.minVal);
      const double hi = std::log(k.maxVal);
      return detail::clampD(std::exp(lo + u * (hi - lo)), k.minVal, k.maxVal);
    }
    return detail::clampD(k.minVal + u * (k.maxVal - k.minVal), k.minVal, k.maxVal);
  }

  static int32_t detectMatchingPreset(const double p[kGuiParamCount]) noexcept {
    for (uint32_t i = 0; i < kFactoryPresetCount; ++i) {
      const FactoryPreset& pr = kFactoryPresets[i];
      if (std::fabs(p[kGuiParamSpeedHz] - pr.speedHz) < 1e-3 &&
          std::fabs(p[kGuiParamProfile] - pr.profile) < 0.1 &&
          std::fabs(p[kGuiParamJfetModel] - pr.jfetModel) < 0.1 &&
          std::fabs(p[kGuiParamLfoOffsetV] - pr.lfoOffsetV) < 2e-3 &&
          std::fabs(p[kGuiParamLfoDepthV] - pr.lfoDepthV) < 2e-3 &&
          std::fabs(p[kGuiParamLfoDuty] - pr.lfoDuty) < 5e-3 &&
          std::fabs(p[kGuiParamLfoShape] - pr.lfoShape) < 0.1 &&
          std::fabs(p[kGuiParamStages] - pr.stages) < 0.1 &&
          std::fabs(p[kGuiParamFeedback] - pr.feedback) < 5e-3 &&
          std::fabs(p[kGuiParamJfetSpread] - pr.jfetSpread) < 2e-3 &&
          std::fabs(p[kGuiParamAnalogWarmth] - pr.analogWarmth) < 0.1) {
        return static_cast<int32_t>(i);
      }
    }
    return -1;
  }

  // -------------------------------------------------------------------------
  // High-Level Section Painters
  // -------------------------------------------------------------------------

  void drawHeaderBar(const double p[kGuiParamCount]) noexcept {
    fillVerticalGradient(0, 0, kLogicalWidth, 54,
                         detail::makeColor(32, 37, 48), detail::makeColor(22, 26, 34));
    // Crisp MXR orange hairline separator
    fillRect(0, 53, kLogicalWidth, 2, detail::makeColor(234, 88, 12));

    // Brand Title + DAFx-24 badge
    drawText(18.0f, 15.0f, "WDF PHASE 90", 2, detail::makeColor(244, 246, 250));
    fillRoundedRect(172.0f, 17.0f, 64.0f, 19.0f, 4.0f, detail::makeColor(234, 88, 12));
    drawTextCentered(204.0f, 23.0f, "DAFX-24", 1, detail::makeColor(18, 18, 22));
    drawText(18.0f, 37.0f, "WAVE DIGITAL PHASER", 1, detail::makeColor(138, 148, 166));

    // Preset bar (< | Name + Badge | >)
    drawButtonRect(rectPresetPrev_, "<", false, detail::makeColor(40, 47, 60));
    drawButtonRect(rectPresetNext_, ">", false, detail::makeColor(40, 47, 60));

    fillRoundedRect(rectPresetCenter_.x, rectPresetCenter_.y, rectPresetCenter_.w,
                    rectPresetCenter_.h, 5.0f, detail::makeColor(15, 19, 26));
    strokeRoundedRect(rectPresetCenter_.x, rectPresetCenter_.y, rectPresetCenter_.w,
                      rectPresetCenter_.h, 5.0f, detail::makeColor(60, 70, 88));

    if (activePresetIndex_ >= 0 && activePresetIndex_ < static_cast<int32_t>(kFactoryPresetCount)) {
      const FactoryPreset& pr = kFactoryPresets[activePresetIndex_];
      char idxBuf[8];
      std::snprintf(idxBuf, sizeof(idxBuf), "%02d", activePresetIndex_ + 1);
      drawText(rectPresetCenter_.x + 8.0f, rectPresetCenter_.y + 11.0f, idxBuf, 1,
               detail::makeColor(245, 130, 45));
      drawText(rectPresetCenter_.x + 26.0f, rectPresetCenter_.y + 11.0f, pr.name, 1,
               detail::makeColor(235, 240, 248));
      const uint32_t badgeCol = pr.isCanonical ? detail::makeColor(234, 88, 12)
                                               : detail::makeColor(34, 152, 168);
      fillRoundedRect(rectPresetCenter_.x + rectPresetCenter_.w - 64.0f,
                      rectPresetCenter_.y + 7.0f, 58.0f, 16.0f, 3.0f, badgeCol);
      drawTextCentered(rectPresetCenter_.x + rectPresetCenter_.w - 35.0f,
                       rectPresetCenter_.y + 12.0f, pr.badge, 1, detail::makeColor(12, 15, 20));
    } else {
      drawText(rectPresetCenter_.x + 10.0f, rectPresetCenter_.y + 11.0f, "CUSTOM CIRCUIT", 1,
               detail::makeColor(230, 236, 244));
      fillRoundedRect(rectPresetCenter_.x + rectPresetCenter_.w - 58.0f,
                      rectPresetCenter_.y + 7.0f, 52.0f, 16.0f, 3.0f, detail::makeColor(86, 98, 118));
      drawTextCentered(rectPresetCenter_.x + rectPresetCenter_.w - 32.0f,
                       rectPresetCenter_.y + 12.0f, "EDITED", 1, detail::makeColor(235, 240, 248));
    }

    // Profile segmented switch (PAPER / VINTAGE)
    const bool isVintage = (p[kGuiParamProfile] >= 0.5);
    drawSegmentedButton(rectProfilePaper_, "PAPER", !isVintage, true, false,
                        detail::makeColor(234, 88, 12));
    drawSegmentedButton(rectProfileVintage_, "VINTAGE", isVintage, false, true,
                        detail::makeColor(234, 88, 12));
  }

  void drawStompboxColumn(const double p[kGuiParamCount],
                          const GuiTelemetry& tel,
                          bool bypassed) noexcept {
    // Classic anodized MXR Phase 90 orange enclosure
    const float sx = 16.0f, sy = 66.0f, sw = 218.0f, sh = 358.0f;
    fillRoundedRectGradient(sx, sy, sw, sh, 10.0f,
                            bypassed ? detail::makeColor(156, 68, 24) : detail::makeColor(242, 102, 24),
                            bypassed ? detail::makeColor(118, 48, 16) : detail::makeColor(198, 66, 8));
    strokeRoundedRect(sx, sy, sw, sh, 10.0f, detail::makeColor(255, 160, 88));
    strokeRoundedRect(sx - 1.0f, sy - 1.0f, sw + 2.0f, sh + 2.0f, 11.0f, detail::makeColor(12, 14, 18));

    // Corner enclosure rivets
    const float screwOff = 12.0f;
    drawScrew(sx + screwOff, sy + screwOff);
    drawScrew(sx + sw - screwOff, sy + screwOff);
    drawScrew(sx + screwOff, sy + sh - screwOff);
    drawScrew(sx + sw - screwOff, sy + sh - screwOff);

    // Classic dark ink faceplate typography
    drawTextCentered(125.0f, 80.0f, "SPEED", 2, detail::makeColor(28, 18, 12));

    // Live pulsing LFO LED
    const float lfoBias = static_cast<float>(p[kGuiParamLfoOffsetV]);
    const float lfoAmp = static_cast<float>(p[kGuiParamLfoDepthV]);
    float ledIntensity = 0.0f;
    if (!bypassed) {
      if (lfoAmp > 1e-4f) {
        ledIntensity = detail::clampF(0.5f + 0.5f * ((tel.lfoVoltageV - lfoBias) / lfoAmp), 0.12f, 1.0f);
      } else {
        ledIntensity = 0.75f;
      }
    }
    drawLfoLed(125.0f, 114.0f, ledIntensity, bypassed);

    // Hero fluted stompbox SPEED knob
    drawKnob(knobs_[0], p[kGuiParamSpeedHz], hoverKnob_ == 0 || dragKnob_ == 0);

    // Digital Hz readout window beneath Speed knob
    fillRoundedRect(65.0f, 263.0f, 120.0f, 24.0f, 5.0f, detail::makeColor(24, 18, 15));
    strokeRoundedRect(65.0f, 263.0f, 120.0f, 24.0f, 5.0f, detail::makeColor(120, 48, 14));
    char speedBuf[32];
    std::snprintf(speedBuf, sizeof(speedBuf), "%.2f HZ", p[kGuiParamSpeedHz]);
    drawTextCentered(125.0f, 271.0f, speedBuf, 1, detail::makeColor(255, 198, 142));

    // Classic stompbox horizontal accent line
    fillRect(42, 302, 166, 2, detail::makeColor(46, 24, 14));

    // Metallic stomp footswitch (BYPASS)
    drawFootswitch(footswitchCx_, footswitchCy_, footswitchR_, bypassed);
    drawTextCentered(125.0f, 396.0f, bypassed ? "BYPASSED" : "ENGAGED", 1,
                     bypassed ? detail::makeColor(240, 218, 198) : detail::makeColor(30, 18, 12));
  }

  void drawTelemetryScope(const double p[kGuiParamCount],
                          const GuiTelemetry& tel,
                          bool bypassed) noexcept {
    const float bx = 248.0f, by = 66.0f, bw = 496.0f, bh = 118.0f;
    fillRoundedRect(bx, by, bw, bh, 8.0f, detail::makeColor(13, 17, 24));
    strokeRoundedRect(bx, by, bw, bh, 8.0f, detail::makeColor(48, 58, 76));

    // Micro header inside oscilloscope screen
    drawText(bx + 12.0f, by + 9.0f, "LFO SWEEP & JFET TELEMETRY", 1, detail::makeColor(134, 152, 178));
    if (activePresetIndex_ >= 0 && activePresetIndex_ < static_cast<int32_t>(kFactoryPresetCount)) {
      drawTextRight(bx + bw - 12.0f, by + 9.0f, kFactoryPresets[activePresetIndex_].subtitle, 1,
                    detail::makeColor(92, 108, 132));
    }

    // Left waveform screen
    const float gx = bx + 12.0f, gy = by + 25.0f, gw = 250.0f, gh = 81.0f;
    fillRoundedRect(gx, gy, gw, gh, 4.0f, detail::makeColor(9, 12, 18));
    strokeRoundedRect(gx, gy, gw, gh, 4.0f, detail::makeColor(30, 40, 56));

    // Gridlines
    for (int i = 1; i < 4; ++i) {
      const int xLine = static_cast<int>(gx + gw * (static_cast<float>(i) / 4.0f));
      fillRect(xLine, static_cast<int>(gy) + 2, 1, static_cast<int>(gh) - 4, detail::makeColor(22, 30, 44));
    }
    fillRect(static_cast<int>(gx) + 2, static_cast<int>(gy + gh * 0.5f), static_cast<int>(gw) - 4, 1,
             detail::makeColor(28, 38, 54));

    // Evaluate one full LFO period reflecting live Duty & Shape (Pure Triangle vs Curved Analog)
    const float duty = static_cast<float>(detail::clampD(p[kGuiParamLfoDuty], 0.10, 0.90));
    const bool curved = (p[kGuiParamLfoShape] >= 0.5);
    const float depthRatio = static_cast<float>(detail::clampD(p[kGuiParamLfoDepthV] / 0.25, 0.05, 1.0));
    constexpr int kSamples = 120;
    float curveY[kSamples];
    float smoothed = -1.0f;
    // Warm up 1-pole filter for cyclic continuity in curved mode
    for (int pass = 0; pass < (curved ? 2 : 1); ++pass) {
      for (int i = 0; i < kSamples; ++i) {
        const float ph = static_cast<float>(i) / static_cast<float>(kSamples);
        const float tri = (ph < duty) ? ((ph / duty) * 2.0f - 1.0f)
                                      : (1.0f - ((ph - duty) / (1.0f - duty)) * 2.0f);
        if (curved) {
          smoothed += 0.16f * (tri - smoothed);
          curveY[i] = smoothed;
        } else {
          curveY[i] = tri;
        }
      }
    }

    const uint32_t traceColor = bypassed ? detail::makeColor(110, 118, 132)
                                         : detail::makeColor(255, 128, 38);
    const uint32_t glowColor = bypassed ? detail::makeColor(60, 68, 80)
                                        : detail::makeColor(145, 58, 14);
    for (int i = 0; i < kSamples - 1; ++i) {
      const float x0 = gx + 6.0f + (gw - 12.0f) * (static_cast<float>(i) / static_cast<float>(kSamples - 1));
      const float x1 = gx + 6.0f + (gw - 12.0f) * (static_cast<float>(i + 1) / static_cast<float>(kSamples - 1));
      const float y0 = gy + gh * 0.5f - curveY[i] * (gh * 0.36f * depthRatio);
      const float y1 = gy + gh * 0.5f - curveY[i + 1] * (gh * 0.36f * depthRatio);
      drawLineAA(x0, y0, x1, y1, 2.2f, glowColor);
      drawLineAA(x0, y0, x1, y1, 1.15f, traceColor);
    }

    // Live LFO playhead dot
    const float phase = detail::clampF(tel.lfoPhase - std::floor(tel.lfoPhase), 0.0f, 0.9999f);
    const int pIdx = static_cast<int>(phase * static_cast<float>(kSamples - 1));
    const float dotX = gx + 6.0f + (gw - 12.0f) * phase;
    const float dotY = gy + gh * 0.5f - curveY[pIdx] * (gh * 0.36f * depthRatio);
    fillRect(static_cast<int>(dotX), static_cast<int>(gy) + 2, 1, static_cast<int>(gh) - 4,
             detail::makeColor(80, 110, 148));
    drawGlowDisc(dotX, dotY, 7.5f, bypassed ? detail::makeColor(140, 150, 165) : detail::makeColor(255, 140, 42), 0.55f);
    drawDiscAA(dotX, dotY, 3.2f, detail::makeColor(255, 245, 232));

    // Right Telemetry Metric Cards (2x2) + Stereo IN/OUT Peak Meters
    const float tx = gx + gw + 10.0f;
    const float tw = 104.0f;
    const float th = 27.0f;

    char vBuf[24], rBuf[24], fBuf[24], sBuf[24];
    std::snprintf(vBuf, sizeof(vBuf), "%.2f V", static_cast<double>(tel.lfoVoltageV));
    if (tel.rJfetOhms >= 1000.0f) {
      std::snprintf(rBuf, sizeof(rBuf), "%.1f K", static_cast<double>(tel.rJfetOhms * 0.001f));
    } else {
      std::snprintf(rBuf, sizeof(rBuf), "%.0f R", static_cast<double>(tel.rJfetOhms));
    }
    if (tel.breakFreqHz >= 1000.0f) {
      std::snprintf(fBuf, sizeof(fBuf), "%.2f KHZ", static_cast<double>(tel.breakFreqHz * 0.001f));
    } else {
      std::snprintf(fBuf, sizeof(fBuf), "%.0f HZ", static_cast<double>(tel.breakFreqHz));
    }
    std::snprintf(sBuf, sizeof(sBuf), "%d STG", static_cast<int>(p[kGuiParamStages] + 0.5));

    drawMetricCell(tx, gy, tw, th, "V_LFO", vBuf, detail::makeColor(255, 168, 76));
    drawMetricCell(tx + tw + 6.0f, gy, tw, th, "R_JFET", rBuf, detail::makeColor(92, 212, 226));
    drawMetricCell(tx, gy + th + 4.0f, tw, th, "NOTCH", fBuf, detail::makeColor(246, 226, 128));
    drawMetricCell(tx + tw + 6.0f, gy + th + 4.0f, tw, th, "CASCADE", sBuf, detail::makeColor(178, 224, 148));

    // Compact horizontal IN / OUT Peak Meters
    const float meterY = gy + 2.0f * (th + 4.0f) + 2.0f;
    drawLevelMeter(tx, meterY, 214.0f, 7.0f, "IN", smoothPeakIn_);
    drawLevelMeter(tx, meterY + 10.0f, 214.0f, 7.0f, "OUT", smoothPeakOut_);
  }

  void drawSecondaryKnobsDeck(const double p[kGuiParamCount]) noexcept {
    const float dx = 248.0f, dy = 194.0f, dw = 496.0f, dh = 130.0f;
    fillRoundedRectGradient(dx, dy, dw, dh, 8.0f,
                            detail::makeColor(30, 35, 45), detail::makeColor(24, 28, 36));
    strokeRoundedRect(dx, dy, dw, dh, 8.0f, detail::makeColor(48, 56, 70));
    drawText(dx + 12.0f, dy + 8.0f, "LFO & ANALOG CIRCUIT CONTROLS", 1, detail::makeColor(124, 136, 158));
    drawTextRight(dx + dw - 12.0f, dy + 8.0f, "DBL-CLICK RESET / SHIFT FINE", 1, detail::makeColor(86, 98, 118));

    for (uint32_t i = 1u; i < kKnobCount; ++i) {
      const KnobSpec& k = knobs_[i];
      drawTextCentered(k.cx, dy + 24.0f, k.label, 1, detail::makeColor(194, 204, 220));
      drawKnob(k, p[k.paramId], hoverKnob_ == static_cast<int32_t>(i) || dragKnob_ == static_cast<int32_t>(i));

      char valBuf[24];
      formatKnobValue(k.paramId, p[k.paramId], valBuf, sizeof(valBuf));
      drawTextCentered(k.cx, k.cy + k.radius + 13.0f, valBuf, 1, detail::makeColor(242, 168, 96));
    }
  }

  void drawSwitchBay(const double p[kGuiParamCount]) noexcept {
    const float sx = 248.0f, sy = 334.0f, sw = 496.0f, sh = 90.0f;
    fillRoundedRectGradient(sx, sy, sw, sh, 8.0f,
                            detail::makeColor(28, 33, 42), detail::makeColor(22, 26, 34));
    strokeRoundedRect(sx, sy, sw, sh, 8.0f, detail::makeColor(48, 56, 70));

    // Group labels
    drawTextCentered(328.0f, sy + 14.0f, "JFET MODEL", 1, detail::makeColor(138, 150, 172));
    drawTextCentered(468.0f, sy + 14.0f, "LFO SHAPE", 1, detail::makeColor(138, 150, 172));
    drawTextCentered(594.0f, sy + 14.0f, "STAGES", 1, detail::makeColor(138, 150, 172));
    drawTextCentered(696.0f, sy + 14.0f, "WARMTH", 1, detail::makeColor(138, 150, 172));

    const bool smoothJfet = (p[kGuiParamJfetModel] >= 0.5);
    drawSegmentedButton(rectJfetPaper_, "2N5952", !smoothJfet, true, false, detail::makeColor(234, 88, 12));
    drawSegmentedButton(rectJfetSmooth_, "SMOOTH", smoothJfet, false, true, detail::makeColor(34, 152, 168));

    const bool curvedLfo = (p[kGuiParamLfoShape] >= 0.5);
    drawSegmentedButton(rectShapeTri_, "TRI", !curvedLfo, true, false, detail::makeColor(234, 88, 12));
    drawSegmentedButton(rectShapeCurved_, "CURVED", curvedLfo, false, true, detail::makeColor(34, 152, 168));

    const int activeStages = static_cast<int>(p[kGuiParamStages] + 0.5);
    for (uint32_t s = 0; s < 4u; ++s) {
      char lbl[4];
      std::snprintf(lbl, sizeof(lbl), "%u", s + 1u);
      drawSegmentedButton(rectStages_[s], lbl, activeStages == static_cast<int>(s + 1u),
                          s == 0u, s == 3u, detail::makeColor(234, 88, 12));
    }

    const bool warmthOn = (p[kGuiParamAnalogWarmth] >= 0.5);
    drawSegmentedButton(rectWarmthOff_, "OFF", !warmthOn, true, false, detail::makeColor(92, 104, 124));
    drawSegmentedButton(rectWarmthOn_, "ON", warmthOn, false, true, detail::makeColor(234, 88, 12));
  }

  static void formatKnobValue(uint32_t paramId, double val, char* out, size_t cap) noexcept {
    switch (paramId) {
      case kGuiParamSpeedHz:
        std::snprintf(out, cap, "%.2f HZ", val);
        break;
      case kGuiParamLfoOffsetV:
      case kGuiParamLfoDepthV:
        std::snprintf(out, cap, "%.2fV", val);
        break;
      case kGuiParamLfoDuty:
      case kGuiParamFeedback:
      case kGuiParamMix:
        std::snprintf(out, cap, "%.0f%%", val * 100.0);
        break;
      case kGuiParamJfetSpread:
        std::snprintf(out, cap, "%.1f%%", val * 100.0);
        break;
      case kGuiParamStereoPhaseDeg:
        std::snprintf(out, cap, "%.0f DEG", val);
        break;
      default:
        std::snprintf(out, cap, "%.2f", val);
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Tactile Hardware Widget Painters
  // -------------------------------------------------------------------------

  void drawKnob(const KnobSpec& k, double value, bool highlighted) noexcept {
    const float norm = static_cast<float>(normalizeKnob(k, value));
    // Angle sweep: 135 deg (bottom-left) clockwise through top (270 deg) to 405 deg (bottom-right)
    const float startDeg = 135.0f;
    const float sweepDeg = 270.0f;
    const float curDeg = startDeg + norm * sweepDeg;

    // Outer track arc + active value arc
    const float arcR = k.radius + (k.isHero ? 8.5f : 5.5f);
    const float arcW = k.isHero ? 3.2f : 2.6f;
    const uint32_t trackCol = k.isHero ? detail::makeColor(92, 34, 8) : detail::makeColor(14, 18, 24);
    const uint32_t activeCol = k.isHero ? detail::makeColor(255, 242, 224)
                                        : (highlighted ? detail::makeColor(255, 146, 56)
                                                       : detail::makeColor(234, 88, 12));
    drawArcAA(k.cx, k.cy, arcR, arcW, startDeg, startDeg + sweepDeg, trackCol);
    if (norm > 0.005f) {
      drawArcAA(k.cx, k.cy, arcR, arcW, startDeg, curDeg, activeCol);
    }

    // Subtle tick marks for hero knob
    if (k.isHero) {
      for (int t = 0; t <= 10; ++t) {
        const float deg = startDeg + (static_cast<float>(t) / 10.0f) * sweepDeg;
        const float rad = deg * detail::kPiF / 180.0f;
        const float r0 = k.radius + 13.0f;
        const float r1 = k.radius + ((t % 5 == 0) ? 18.0f : 16.0f);
        drawLineAA(k.cx + std::cos(rad) * r0, k.cy + std::sin(rad) * r0,
                   k.cx + std::cos(rad) * r1, k.cy + std::sin(rad) * r1,
                   (t % 5 == 0) ? 1.5f : 1.0f, detail::makeColor(42, 22, 12));
      }
    }

    // Drop shadow
    drawDiscAA(k.cx + 2.0f, k.cy + 3.5f, k.radius + 1.5f, detail::makeColor(10, 12, 16), 0.55f);

    // Fluted outer skirt
    drawDiscAA(k.cx, k.cy, k.radius, detail::makeColor(24, 27, 34));
    if (k.isHero) {
      // 8 tactile fluted grooves around the MXR stompbox knob skirt
      for (int f = 0; f < 8; ++f) {
        const float a = (curDeg + static_cast<float>(f) * 45.0f) * detail::kPiF / 180.0f;
        const float gx = k.cx + std::cos(a) * (k.radius - 3.0f);
        const float gy = k.cy + std::sin(a) * (k.radius - 3.0f);
        drawDiscAA(gx, gy, 6.2f, detail::makeColor(15, 17, 22));
      }
    }

    // Metallic rim & cap
    const uint32_t rimCol = highlighted ? detail::makeColor(116, 128, 148) : detail::makeColor(66, 74, 88);
    drawDiscAA(k.cx, k.cy, k.radius * 0.84f, rimCol);
    drawDiscAA(k.cx, k.cy, k.radius * 0.78f,
               k.isHero ? detail::makeColor(36, 40, 48) : detail::makeColor(40, 46, 56));
    drawDiscAA(k.cx - k.radius * 0.12f, k.cy - k.radius * 0.14f, k.radius * 0.45f,
               detail::makeColor(60, 68, 82), 0.25f);

    // Pointer indicator line
    const float rad = curDeg * detail::kPiF / 180.0f;
    const float p0 = k.radius * 0.22f;
    const float p1 = k.radius * 0.74f;
    drawLineAA(k.cx + std::cos(rad) * p0, k.cy + std::sin(rad) * p0,
               k.cx + std::cos(rad) * p1, k.cy + std::sin(rad) * p1,
               k.isHero ? 3.2f : 2.1f, detail::makeColor(250, 250, 252));
  }

  void drawLfoLed(float cx, float cy, float intensity, bool bypassed) noexcept {
    // Metallic bezel ring
    drawDiscAA(cx, cy, 9.5f, detail::makeColor(36, 24, 18));
    drawDiscAA(cx, cy, 7.5f, detail::makeColor(80, 32, 24));
    if (!bypassed) {
      drawGlowDisc(cx, cy, 22.0f, detail::makeColor(255, 58, 22), intensity * 0.65f);
      const uint32_t core = detail::lerpColor(detail::makeColor(115, 22, 16),
                                              detail::makeColor(255, 118, 48), intensity);
      drawDiscAA(cx, cy, 6.2f, core);
      drawDiscAA(cx - 1.8f, cy - 1.8f, 2.2f, detail::makeColor(255, 232, 200), 0.4f + 0.55f * intensity);
    } else {
      drawDiscAA(cx, cy, 6.2f, detail::makeColor(54, 24, 22));
      drawDiscAA(cx - 1.5f, cy - 1.5f, 1.8f, detail::makeColor(110, 82, 78), 0.45f);
    }
  }

  void drawFootswitch(float cx, float cy, float r, bool bypassed) noexcept {
    // Shadow
    drawDiscAA(cx + 2.0f, cy + 4.0f, r + 3.0f, detail::makeColor(20, 12, 8), 0.5f);
    // Outer washer & hex nut ring
    drawDiscAA(cx, cy, r + 2.5f, detail::makeColor(92, 98, 110));
    drawDiscAA(cx, cy, r, detail::makeColor(168, 176, 188));
    drawDiscAA(cx, cy, r * 0.78f, detail::makeColor(84, 90, 102));
    // Brushed stainless center plunger
    const uint32_t capCol = bypassed ? detail::makeColor(174, 182, 194) : detail::makeColor(220, 226, 236);
    drawDiscAA(cx, cy, r * 0.66f, capCol);
    drawDiscAA(cx - r * 0.16f, cy - r * 0.18f, r * 0.30f, detail::makeColor(250, 252, 255), 0.55f);
  }

  void drawScrew(float cx, float cy) noexcept {
    drawDiscAA(cx, cy, 4.2f, detail::makeColor(44, 26, 16));
    drawDiscAA(cx, cy, 3.0f, detail::makeColor(138, 144, 154));
    drawLineAA(cx - 2.0f, cy - 1.0f, cx + 2.0f, cy + 1.0f, 1.0f, detail::makeColor(52, 56, 64));
  }

  void drawButtonRect(const Rect& r, const char* text, bool active, uint32_t bg) noexcept {
    fillRoundedRect(r.x, r.y, r.w, r.h, 5.0f, active ? detail::makeColor(234, 88, 12) : bg);
    strokeRoundedRect(r.x, r.y, r.w, r.h, 5.0f, detail::makeColor(72, 82, 102));
    drawTextCentered(r.x + r.w * 0.5f, r.y + r.h * 0.5f - 3.5f, text, 1,
                     active ? detail::makeColor(16, 18, 22) : detail::makeColor(232, 238, 248));
  }

  void drawSegmentedButton(const Rect& r,
                           const char* text,
                           bool active,
                           bool /*roundLeft*/,
                           bool /*roundRight*/,
                           uint32_t activeCol) noexcept {
    const uint32_t bg = active ? activeCol : detail::makeColor(17, 21, 28);
    fillRoundedRect(r.x + 1.0f, r.y + 1.0f, r.w - 2.0f, r.h - 2.0f, 4.0f, bg);
    strokeRoundedRect(r.x + 1.0f, r.y + 1.0f, r.w - 2.0f, r.h - 2.0f, 4.0f,
                      active ? detail::lerpColor(activeCol, detail::makeColor(255, 255, 255), 0.25f)
                             : detail::makeColor(56, 66, 82));
    drawTextCentered(r.x + r.w * 0.5f, r.y + r.h * 0.5f - 3.5f, text, 1,
                     active ? detail::makeColor(15, 17, 22) : detail::makeColor(176, 186, 204));
  }

  void drawMetricCell(float x,
                      float y,
                      float w,
                      float h,
                      const char* title,
                      const char* value,
                      uint32_t valCol) noexcept {
    fillRoundedRect(x, y, w, h, 4.0f, detail::makeColor(18, 24, 34));
    strokeRoundedRect(x, y, w, h, 4.0f, detail::makeColor(34, 44, 62));
    drawText(x + 6.0f, y + 5.0f, title, 1, detail::makeColor(110, 126, 150));
    drawTextRight(x + w - 6.0f, y + 15.0f, value, 1, valCol);
  }

  void drawLevelMeter(float x, float y, float w, float h, const char* label, float linearPeak) noexcept {
    drawText(x, y, label, 1, detail::makeColor(120, 134, 156));
    const float barX = x + 26.0f;
    const float barW = w - 26.0f;
    fillRoundedRect(barX, y, barW, h, 2.0f, detail::makeColor(16, 21, 30));

    // Convert linear amplitude to perceptual dB fraction [-48 dB .. +3 dB]
    const float db = (linearPeak > 1e-5f) ? (20.0f * std::log10(linearPeak)) : -60.0f;
    const float frac = detail::clampF((db + 48.0f) / 51.0f, 0.0f, 1.0f);
    constexpr int kSegs = 22;
    const float segGap = 2.0f;
    const float segW = (barW - static_cast<float>(kSegs - 1) * segGap - 4.0f) / static_cast<float>(kSegs);
    const int litSegs = static_cast<int>(frac * static_cast<float>(kSegs) + 0.5f);
    for (int s = 0; s < kSegs; ++s) {
      const float sx = barX + 2.0f + static_cast<float>(s) * (segW + segGap);
      uint32_t col = detail::makeColor(28, 36, 48);
      if (s < litSegs) {
        if (s >= 18) {
          col = detail::makeColor(242, 68, 56);
        } else if (s >= 13) {
          col = detail::makeColor(246, 168, 42);
        } else {
          col = detail::makeColor(58, 212, 128);
        }
      }
      fillRect(static_cast<int>(sx), static_cast<int>(y) + 1, static_cast<int>(segW), static_cast<int>(h) - 2, col);
    }
  }

  // -------------------------------------------------------------------------
  // Anti-Aliased Software Rasterization Primitives
  // -------------------------------------------------------------------------

  void setPixelBlend(int x, int y, uint32_t col, float alpha) noexcept {
    if (x < 0 || y < 0 || x >= static_cast<int>(kLogicalWidth) || y >= static_cast<int>(kLogicalHeight)) {
      return;
    }
    uint32_t& dst = pixels_[static_cast<uint32_t>(y) * kLogicalWidth + static_cast<uint32_t>(x)];
    dst = detail::blendPixel(dst, col, alpha);
  }

  void fillRect(int x, int y, int w, int h, uint32_t col) noexcept {
    const int x0 = x < 0 ? 0 : x;
    const int y0 = y < 0 ? 0 : y;
    const int x1 = (x + w > static_cast<int>(kLogicalWidth)) ? static_cast<int>(kLogicalWidth) : (x + w);
    const int y1 = (y + h > static_cast<int>(kLogicalHeight)) ? static_cast<int>(kLogicalHeight) : (y + h);
    for (int py = y0; py < y1; ++py) {
      uint32_t* row = pixels_ + static_cast<uint32_t>(py) * kLogicalWidth;
      for (int px = x0; px < x1; ++px) {
        row[px] = col;
      }
    }
  }

  void fillVerticalGradient(int x, int y, int w, int h, uint32_t cTop, uint32_t cBot) noexcept {
    if (h <= 0) return;
    const int x0 = x < 0 ? 0 : x;
    const int y0 = y < 0 ? 0 : y;
    const int x1 = (x + w > static_cast<int>(kLogicalWidth)) ? static_cast<int>(kLogicalWidth) : (x + w);
    const int y1 = (y + h > static_cast<int>(kLogicalHeight)) ? static_cast<int>(kLogicalHeight) : (y + h);
    for (int py = y0; py < y1; ++py) {
      const float t = static_cast<float>(py - y) / static_cast<float>(h);
      const uint32_t col = detail::lerpColor(cTop, cBot, t);
      uint32_t* row = pixels_ + static_cast<uint32_t>(py) * kLogicalWidth;
      for (int px = x0; px < x1; ++px) {
        row[px] = col;
      }
    }
  }

  static float sdfRoundedBox(float px, float py, float cx, float cy, float hx, float hy, float r) noexcept {
    const float qx = std::fabs(px - cx) - (hx - r);
    const float qy = std::fabs(py - cy) - (hy - r);
    const float ox = qx > 0.0f ? qx : 0.0f;
    const float oy = qy > 0.0f ? qy : 0.0f;
    const float inside = (qx > qy ? qx : qy);
    return std::sqrt(ox * ox + oy * oy) + (inside < 0.0f ? inside : 0.0f) - r;
  }

  void fillRoundedRect(float x, float y, float w, float h, float r, uint32_t col) noexcept {
    fillRoundedRectGradient(x, y, w, h, r, col, col);
  }

  void fillRoundedRectGradient(float x,
                               float y,
                               float w,
                               float h,
                               float r,
                               uint32_t cTop,
                               uint32_t cBot) noexcept {
    const float cx = x + w * 0.5f;
    const float cy = y + h * 0.5f;
    const float hx = w * 0.5f;
    const float hy = h * 0.5f;
    const int x0 = static_cast<int>(std::floor(x)) - 1;
    const int y0 = static_cast<int>(std::floor(y)) - 1;
    const int x1 = static_cast<int>(std::ceil(x + w)) + 1;
    const int y1 = static_cast<int>(std::ceil(y + h)) + 1;
    for (int py = y0; py <= y1; ++py) {
      const float t = detail::clampF((static_cast<float>(py) - y) / (h > 1.0f ? h : 1.0f), 0.0f, 1.0f);
      const uint32_t col = detail::lerpColor(cTop, cBot, t);
      for (int px = x0; px <= x1; ++px) {
        const float d = sdfRoundedBox(static_cast<float>(px) + 0.5f, static_cast<float>(py) + 0.5f,
                                      cx, cy, hx, hy, r);
        const float alpha = detail::clampF(0.5f - d, 0.0f, 1.0f);
        if (alpha > 0.0f) {
          setPixelBlend(px, py, col, alpha);
        }
      }
    }
  }

  void strokeRoundedRect(float x, float y, float w, float h, float r, uint32_t col) noexcept {
    const float cx = x + w * 0.5f;
    const float cy = y + h * 0.5f;
    const float hx = w * 0.5f;
    const float hy = h * 0.5f;
    const int x0 = static_cast<int>(std::floor(x)) - 2;
    const int y0 = static_cast<int>(std::floor(y)) - 2;
    const int x1 = static_cast<int>(std::ceil(x + w)) + 2;
    const int y1 = static_cast<int>(std::ceil(y + h)) + 2;
    for (int py = y0; py <= y1; ++py) {
      for (int px = x0; px <= x1; ++px) {
        const float d = sdfRoundedBox(static_cast<float>(px) + 0.5f, static_cast<float>(py) + 0.5f,
                                      cx, cy, hx, hy, r);
        const float alpha = detail::clampF(1.0f - std::fabs(d), 0.0f, 1.0f);
        if (alpha > 0.0f) {
          setPixelBlend(px, py, col, alpha);
        }
      }
    }
  }

  void drawDiscAA(float cx, float cy, float r, uint32_t col, float opacity = 1.0f) noexcept {
    const int x0 = static_cast<int>(std::floor(cx - r - 1.5f));
    const int y0 = static_cast<int>(std::floor(cy - r - 1.5f));
    const int x1 = static_cast<int>(std::ceil(cx + r + 1.5f));
    const int y1 = static_cast<int>(std::ceil(cy + r + 1.5f));
    for (int py = y0; py <= y1; ++py) {
      const float dy = static_cast<float>(py) + 0.5f - cy;
      for (int px = x0; px <= x1; ++px) {
        const float dx = static_cast<float>(px) + 0.5f - cx;
        const float dist = std::sqrt(dx * dx + dy * dy) - r;
        const float alpha = detail::clampF(0.5f - dist, 0.0f, 1.0f) * opacity;
        if (alpha > 0.0f) {
          setPixelBlend(px, py, col, alpha);
        }
      }
    }
  }

  void drawGlowDisc(float cx, float cy, float r, uint32_t col, float maxAlpha) noexcept {
    const int x0 = static_cast<int>(std::floor(cx - r));
    const int y0 = static_cast<int>(std::floor(cy - r));
    const int x1 = static_cast<int>(std::ceil(cx + r));
    const int y1 = static_cast<int>(std::ceil(cy + r));
    const float invR = 1.0f / (r > 1.0f ? r : 1.0f);
    for (int py = y0; py <= y1; ++py) {
      const float dy = static_cast<float>(py) + 0.5f - cy;
      for (int px = x0; px <= x1; ++px) {
        const float dx = static_cast<float>(px) + 0.5f - cx;
        const float u = std::sqrt(dx * dx + dy * dy) * invR;
        if (u < 1.0f) {
          const float falloff = (1.0f - u) * (1.0f - u);
          setPixelBlend(px, py, col, falloff * maxAlpha);
        }
      }
    }
  }

  void drawArcAA(float cx,
                 float cy,
                 float radius,
                 float thickness,
                 float startDeg,
                 float endDeg,
                 uint32_t col) noexcept {
    const float halfT = thickness * 0.5f;
    const float outer = radius + halfT + 1.5f;
    const int x0 = static_cast<int>(std::floor(cx - outer));
    const int y0 = static_cast<int>(std::floor(cy - outer));
    const int x1 = static_cast<int>(std::ceil(cx + outer));
    const int y1 = static_cast<int>(std::ceil(cy + outer));
    for (int py = y0; py <= y1; ++py) {
      const float dy = static_cast<float>(py) + 0.5f - cy;
      for (int px = x0; px <= x1; ++px) {
        const float dx = static_cast<float>(px) + 0.5f - cx;
        const float dist = std::sqrt(dx * dx + dy * dy);
        const float radial = std::fabs(dist - radius) - halfT;
        if (radial > 1.0f) continue;

        float deg = std::atan2(dy, dx) * 180.0f / detail::kPiF;
        if (deg < 0.0f) deg += 360.0f;
        // Shift into [startDeg, startDeg + 360)
        float rel = deg - startDeg;
        while (rel < 0.0f) rel += 360.0f;
        const float span = endDeg - startDeg;
        if (rel <= span) {
          const float alpha = detail::clampF(0.5f - radial, 0.0f, 1.0f);
          setPixelBlend(px, py, col, alpha);
        }
      }
    }
  }

  void drawLineAA(float x0, float y0, float x1, float y1, float thickness, uint32_t col) noexcept {
    const float halfT = thickness * 0.5f;
    const float pad = halfT + 1.5f;
    const int minX = static_cast<int>(std::floor((x0 < x1 ? x0 : x1) - pad));
    const int minY = static_cast<int>(std::floor((y0 < y1 ? y0 : y1) - pad));
    const int maxX = static_cast<int>(std::ceil((x0 > x1 ? x0 : x1) + pad));
    const int maxY = static_cast<int>(std::ceil((y0 > y1 ? y0 : y1) + pad));

    const float vx = x1 - x0;
    const float vy = y1 - y0;
    const float lenSq = vx * vx + vy * vy;

    for (int py = minY; py <= maxY; ++py) {
      const float fy = static_cast<float>(py) + 0.5f;
      for (int px = minX; px <= maxX; ++px) {
        const float fx = static_cast<float>(px) + 0.5f;
        float t = 0.0f;
        if (lenSq > 1e-6f) {
          t = detail::clampF(((fx - x0) * vx + (fy - y0) * vy) / lenSq, 0.0f, 1.0f);
        }
        const float cx = x0 + t * vx;
        const float cy = y0 + t * vy;
        const float d = std::sqrt((fx - cx) * (fx - cx) + (fy - cy) * (fy - cy)) - halfT;
        const float alpha = detail::clampF(0.5f - d, 0.0f, 1.0f);
        if (alpha > 0.0f) {
          setPixelBlend(px, py, col, alpha);
        }
      }
    }
  }

  static float measureTextWidth(const char* text, int scale) noexcept {
    if (!text) return 0.0f;
    const size_t n = std::strlen(text);
    if (n == 0) return 0.0f;
    return static_cast<float>(n * 6u - 1u) * static_cast<float>(scale);
  }

  void drawText(float x, float y, const char* text, int scale, uint32_t col) noexcept {
    if (!text || scale <= 0) return;
    int curX = static_cast<int>(x + 0.5f);
    const int baseY = static_cast<int>(y + 0.5f);
    for (const char* p = text; *p != '\0'; ++p) {
      const uint8_t* g = detail::glyph5x7(*p);
      for (int row = 0; row < 7; ++row) {
        const uint8_t bits = g[row];
        for (int c = 0; c < 5; ++c) {
          if (bits & (1u << (4 - c))) {
            fillRect(curX + c * scale, baseY + row * scale, scale, scale, col);
          }
        }
      }
      curX += 6 * scale;
    }
  }

  void drawTextCentered(float cx, float y, const char* text, int scale, uint32_t col) noexcept {
    const float w = measureTextWidth(text, scale);
    drawText(cx - w * 0.5f, y, text, scale, col);
  }

  void drawTextRight(float rx, float y, const char* text, int scale, uint32_t col) noexcept {
    const float w = measureTextWidth(text, scale);
    drawText(rx - w, y, text, scale, col);
  }

  // State
  uint32_t* pixels_ = nullptr;
  GuiCallbacks callbacks_{};
  KnobSpec knobs_[kKnobCount]{};

  Rect rectPresetPrev_{};
  Rect rectPresetCenter_{};
  Rect rectPresetNext_{};
  Rect rectProfilePaper_{};
  Rect rectProfileVintage_{};

  Rect rectJfetPaper_{};
  Rect rectJfetSmooth_{};
  Rect rectShapeTri_{};
  Rect rectShapeCurved_{};
  Rect rectStages_[4]{};
  Rect rectWarmthOff_{};
  Rect rectWarmthOn_{};

  float footswitchCx_ = 125.0f;
  float footswitchCy_ = 354.0f;
  float footswitchR_ = 27.0f;

  int32_t hoverKnob_ = -1;
  int32_t dragKnob_ = -1;
  float dragStartY_ = 0.0f;
  double dragStartNorm_ = 0.0;
  int32_t activePresetIndex_ = 0;

  float smoothPeakIn_ = 0.0f;
  float smoothPeakOut_ = 0.0f;
};

} // namespace wdf_phase90_gui
