#pragma once
// Duna Stereo Phaser — shared software faceplate for Win32, X11 and Cocoa.
#include <initializer_list>
#include "../../cpp/wdf_phase90_core.hpp"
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
  // Pointer Interaction API (Logical Coordinates [0..960] x [0..500])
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
      selectVoicing(false);
      return;
    }
    if (rectProfileVintage_.contains(x, y)) {
      selectVoicing(true);
      return;
    }

    if (bypassKey_.contains(x,y)) {
      emitDiscreteClick(kGuiParamBypass, queryParam(kGuiParamBypass) >= 0.5 ? 0.0 : 1.0);
      return;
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
    if (callbacks_.beginBatch && !callbacks_.beginBatch(callbacks_.ctx, 13u * 3u)) return;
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
    if (callbacks_.commitBatch) callbacks_.commitBatch(callbacks_.ctx);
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

    drawPanel(p,tel,bypassed);
  }

 private:
  // Send the voicing as explicit gestures, so the host sees all changed values.
  void selectVoicing(bool vintage) noexcept {
    if (callbacks_.beginBatch && !callbacks_.beginBatch(callbacks_.ctx, 5u * 3u)) return;
    emitDiscreteClick(kGuiParamProfile, vintage);
    emitDiscreteClick(kGuiParamJfetModel, vintage);
    emitDiscreteClick(kGuiParamLfoShape, vintage);
    emitDiscreteClick(kGuiParamJfetSpread, vintage ? 0.03 : 0.0);
    emitDiscreteClick(kGuiParamAnalogWarmth, vintage);
    if (callbacks_.commitBatch) callbacks_.commitBatch(callbacks_.ctx);
  }

  void initLayout() noexcept {
    rectPresetPrev_ = {239,17,34,30};
    rectPresetCenter_ = {273,17,230,30};
    rectPresetNext_ = {503,17,34,30};
    rectProfilePaper_ = {232,405,57,36};
    rectProfileVintage_ = {289,405,57,36};
    rectJfetPaper_ = {352,405,57,36};
    rectJfetSmooth_ = {409,405,57,36};
    rectShapeTri_ = {592,270,57,36};
    rectShapeCurved_ = {649,270,57,36};
    rectWarmthOff_ = {836,405,53,36};
    rectWarmthOn_ = {889,405,53,36};
    for (uint32_t i=0;i<4;++i) rectStages_[i]={477+26.0f*i,405,26,36};

    knobs_[0] = {kGuiParamSpeedHz, "SPEED", 112, 258, 68, 0.05, 20.0, 2.0, true, true};
    knobs_[1] = {kGuiParamLfoOffsetV, "BIAS", 289, 285, 29, 2.80, 3.70, 3.25, false, false};
    knobs_[2] = {kGuiParamLfoDepthV, "DEPTH", 409, 285, 29, 0.00, 0.50, 0.15, false, false};
    knobs_[3] = {kGuiParamLfoDuty, "DUTY", 529, 285, 29, 0.10, 0.90, 0.65, false, false};
    knobs_[4] = {kGuiParamFeedback, "FEEDBACK", 649, 420, 29, 0.00, 0.90, 0.00, false, false};
    knobs_[5] = {kGuiParamJfetSpread, "SPREAD", 769, 420, 29, 0.00, 0.15, 0.00, false, false};
    knobs_[6] = {kGuiParamStereoPhaseDeg, "STEREO", 769, 285, 29, 0.00, 180.0, 0.00, false, false};
    knobs_[7] = {kGuiParamMix, "MIX", 889, 285, 29, 0.00, 1.00, 1.00, false, false};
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
          std::fabs(p[kGuiParamMix] - pr.mix) < 1e-4 &&
          std::fabs(p[kGuiParamStereoPhaseDeg] - pr.stereoPhaseDeg) < 1e-3 &&
          std::fabs(p[kGuiParamAnalogWarmth] - pr.analogWarmth) < 0.1) {
        return static_cast<int32_t>(i);
      }
    }
    return -1;
  }

  // -------------------------------------------------------------------------
  // High-Level Section Painters
  // -------------------------------------------------------------------------

  static constexpr uint32_t ink=0xff201e1a, cream=0xfff9edd6, fire=0xffff701e;
  static constexpr int points=172, trails=14;
  float history_[trails][points]{};
  int head_=0, count_=0;

  // Magnitude of the ideal dry + cascaded all-pass sum at frozen gate voltage.
  // This is the modulation shape, not an FFT of the nonlinear output.
  double previousRate_ = 0;
  void response(float* dst, const double* p, double volts, double fs, double highHz) noexcept {
    using namespace wdf_phase90;
    double tau[4]{};
    const int n=static_cast<int>(detail::clampD(p[kGuiParamStages],1,4));
    for(int i=0;i<n;i++){
      const double d=MXRPhase90WdfCore::kDeltas[i]*p[kGuiParamJfetSpread];
      const double vp=kDefaultVp*(1+d), is=kDefaultIS0*(1-d);
      const double gate=volts-MXRPhase90WdfCore::Vref;
      const double g=p[kGuiParamJfetModel]<0.5
        ? computeJfetConductancePaperReference(gate,0.0,vp,is,kDefaultLambda)
        : computeJfetConductanceSmoothMusical(gate,0.0,vp,is,kDefaultLambda);
      tau[i]=2*fs*MXRPhase90WdfCore::C2/(g+1/MXRPhase90WdfCore::R5);
    }
    for(int j=0;j<points;j++){
      const double hz=100*std::pow(highHz/100.,j/double(points-1));
      const double f=std::tan(kPi*hz/fs);
      double angle=0;
      for(int i=0;i<n;i++) angle+=std::atan(f*tau[i]);
      dst[j]=static_cast<float>(1-std::fabs(std::cos(angle)));
    }
  }

  void trace(const float* curve,float y,float width,uint32_t color) noexcept {
    for(int j=1;j<points;j++)
      drawLineAA(243+4.f*j,y+curve[j-1]*76,247+4.f*j,y+curve[j]*76,width,color);
  }

  void display(const double* p,const GuiTelemetry& t,bool bypass) noexcept {
    fillRoundedRectGradient(225,10,725,201,12,0xff443930,0xff0f0e0c);
    fillRoundedRectGradient(230,15,715,191,8,0xff110f0c,0xff24160e);
    for(int y=58;y<=178;y+=24) fillRect(241,y,693,1,0xff402719);
    const double fs = std::isfinite(t.sampleRate) && t.sampleRate > 0 ? t.sampleRate : 48000.;
    const double highHz = fs < 20000 ? fs * 0.5 : 10000.;
    if (fs != previousRate_) { count_ = 0; previousRate_ = fs; }
    if (highHz <= 100) return; // No band above the display floor.
    const int ticks[]={100,200,500,1000,2000,5000,10000};
    const char* names[]={"100","200","500","1K","2K","5K","10K"};
    for(int i=0;i<7;i++){
      if (ticks[i] > highHz) break;
      const int x=247+int(684*std::log10(ticks[i]/100.)/std::log10(highHz/100.)+0.5);
      fillRect(x,51,1,129,0xff51311b);
      drawTextCentered(float(x),188,names[i],1,0xffe8b785);
    }
    head_=(head_+1)%trails;
    if(count_<trails) ++count_;
    response(history_[head_],p,t.lfoVoltageV,fs,highHz);
    for(int i=count_-1;i>0;i--)
      trace(history_[(head_+trails-i)%trails],99-i*3.35f,1,
            detail::lerpColor(0xff27160e,0xffea6516,1-i/float(trails)));
    if(p[kGuiParamStereoPhaseDeg]>0){
      float right[points];
      response(right,p,t.rightVoltageV,fs,highHz);
      trace(right,99,1.3f,0xffffe5ad);
    }
    trace(history_[head_],99,2.4f,fire);
    trace(history_[head_],99,1,0xffffbe57);
    drawText(249,28,"<",2,fire);
    drawText(514,28,">",2,fire);
    drawTextCentered(388,30,activePresetIndex_>=0?kFactoryPresets[activePresetIndex_].name:"CUSTOM",1,cream);
    drawText(569,30,bypass?"BYPASS":p[kGuiParamStereoPhaseDeg]>0?"EST SWEEP L / R":"EST SWEEP",1,fire);
    for(int i=0;i<2;i++){
      drawText(772,24+i*12,i?"OUT":"IN",1,cream);
      const float peak=i?smoothPeakOut_:smoothPeakIn_;
      for(int j=0;j<22;j++)
        fillRect(800+j*6,24+i*12,4,6,peak*22>j?(j>19?0xffff4412:0xffffa13f):0xff493120);
    }
  }

  void logo() noexcept {
    // Custom geometric lower-case wordmark.
    for(int i=0;i<3;i++){
      for(int j=0;j<64;j++){
        const float a=j/64.f;
        const float x=95+8*i+j*1.55f;
        const float y=56-10*i-13*std::sin(a*4.7f-0.7f);
        drawDiscAA(x,y,4*std::sin(a*detail::kPiF),0xffed6018);
      }
    }
    for(float x : {42.f,183.f}){
      drawDiscAA(x,95,22,ink);
      drawDiscAA(x,95,9,0xfff7ead5);
      fillRoundedRect(x+9,x<100?54:89,13,x<100?48:28,2,ink);
    }
    drawDiscAA(89,95,22,ink);
    drawDiscAA(89,95,9,0xfff7ead5);
    fillRect(80,72,18,23,0xfff7ead5);
    fillRect(67,73,13,23,ink); fillRect(98,73,13,23,ink);
    drawDiscAA(136,95,22,ink);
    drawDiscAA(136,95,9,0xfff7ead5);
    fillRect(114,95,13,22,ink); fillRect(145,95,13,22,ink);
    fillRect(127,95,18,23,0xfff7ead5);
    const char* name="STEREO PHASER";
    for(int i=0;name[i];i++){
      char c[2]={name[i],0};
      drawText(25+14*i,132,c,1,ink);
    }
  }

  void dial(const KnobSpec& k,double value,bool hover) noexcept {
    const float x=k.cx,y=k.cy,r=k.radius;
    const bool hero=k.isHero, orange=k.paramId==kGuiParamMix;
    const int steps=hero?40:10;
    for(int i=0;i<=steps;i++){
      const float a=(.75f+1.5f*i/steps)*detail::kPiF;
      const float dx=std::cos(a),dy=std::sin(a);
      if(hero) drawLineAA(x+dx*76,y+dy*76,x+dx*(i%5?82:89),y+dy*(i%5?82:89),i%5?1:2,ink);
      else drawDiscAA(x+dx*36,y+dy*36,1.45f,cream);
    }
    drawDiscAA(x+1,y+4,r+2,0xff090704,.38f);
    drawDiscAA(x,y,r+1,hover?fire:0xff15120e);
    for(int i=0;i<64;i++){
      const float a=i*detail::kPiF/32;
      drawDiscAA(x+std::cos(a)*r*.94f,y+std::sin(a)*r*.94f,r*.06f,
        detail::lerpColor(orange?0xffa33505:0xff110f0d,orange?0xffff9b43:0xff6a6156,.48f-.47f*std::sin(a)));
    }
    for(int i=int(r*.89f);i>0;--i){
      const float a=i/r;
      drawDiscAA(x,y+(r*.89f-i)*.04f,float(i),detail::lerpColor(
        orange?0xffff8534:0xff353330,orange?0xffed5208:0xff191817,a*a));
    }
    const float a=(.75f+1.5f*float(normalizeKnob(k,value)))*detail::kPiF;
    const float dx=r*std::cos(a),dy=r*std::sin(a);
    drawLineAA(x+dx*.38f,y+dy*.38f,x+dx*.93f,y+dy*.93f,hero?6:3,hero?fire:cream);
    char str[28];
    formatKnobValue(k.paramId,value,str,sizeof(str));
    drawTextCentered(x,hero?350:y-58,k.label,hero?3:2,hero?ink:cream);
    drawTextCentered(x,hero?382:y+39,str,2,hero?ink:0xffefd2a7);
  }

  void pair(const char* title,Rect a,Rect b,const char* l,const char* r,bool right) noexcept {
    drawTextCentered(b.x,a.y-42,title,2,cream);
    fillRoundedRect(a.x+3,a.y,a.w+b.w-6,34,6,0xff090807);
    const Rect& active=right?b:a;
    fillRoundedRectGradient(active.x+4,a.y+3,active.w-8,28,4,0xffff913c,0xffee570b);
    drawTextCentered(a.x+a.w/2,a.y+14,l,1,right?cream:ink);
    drawTextCentered(b.x+b.w/2,b.y+14,r,1,right?ink:cream);
  }

  void drawPanel(const double* p,const GuiTelemetry& t,bool bypass) noexcept {
    fillRect(0,0,960,148,0xfff7ead5);
    fillVerticalGradient(0,148,960,352,0xfff7ead5,0xffe9d7ba);

    logo();
    for(int y : {217,352}){
      fillRoundedRectGradient(225,y,725,135,10,0xff433d35,0xfffdf0d9);
      fillRoundedRectGradient(226,y+1,723,131,9,0xff292724,0xff161513);
    }
    display(p,t,bypass);
    for(int i=0;i<int(kKnobCount);i++) dial(knobs_[i],p[knobs_[i].paramId],i==dragKnob_||i==hoverKnob_);
    pair("SHAPE",rectShapeTri_,rectShapeCurved_,"TRI","CURVE",p[kGuiParamLfoShape]>=.5);
    pair("PROFILE",rectProfilePaper_,rectProfileVintage_,"PAPER","VINTAGE",p[kGuiParamProfile]>=.5);
    pair("JFET",rectJfetPaper_,rectJfetSmooth_,"2N5952","SMOOTH",p[kGuiParamJfetModel]>=.5);
    pair("WARMTH",rectWarmthOff_,rectWarmthOn_,"OFF","ON",p[kGuiParamAnalogWarmth]>=.5);
    drawTextCentered(529,363,"STAGES",2,cream);
    for(int i=0;i<4;i++){
      const bool on=int(p[kGuiParamStages])==i+1;
      const float x=rectStages_[i].x;
      fillRoundedRect(x+1,405,24,34,4,on?fire:0xff090807);
      char c[2]={char('1'+i),0};
      drawTextCentered(x+13,415,c,2,on?ink:cream);
    }
    fillRoundedRect(27,423,134,49,7,ink);
    fillRoundedRectGradient(29,425,130,44,5,0xffff9c45,0xffee5909);
    drawTextCentered(94,440,"BYPASS",2,ink);
    drawDiscAA(185,447,13,ink);
    drawDiscAA(185,447,10,bypass?0xff5c3218:fire);
    if(!bypass) drawGlowDisc(185,447,19,0xffffbd31,.85f);
    drawDiscAA(182,444,3,cream,.75f);
    for(int y:{16,484}){
      drawDiscAA(16,y,9,ink);
      drawDiscAA(16,y,8,0xffbcae96);
      drawLineAA(11,y+5,21,y-5,2,ink);
    }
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

  // Geometric engraved capitals. Each pair encodes a point on a 5 x 7 grid.
  static const char* strokes(char c) noexcept {
    static constexpr const char* letters[] = {
      "062046 1434", "06003041423303 3344453606", "4130100105163645",
      "06002041452606", "40000646 0333", "060040 0333", "4010010506464323",
      "0006 0343 4046", "1030 2026 1636", "004045361605", "0006 400346",
      "000646", "0600234046", "06004640", "103041453616050110",
      "06003041423303", "103041453616050110 2446", "06003041423303 2346",
      "40100102133344453606", "0040 2026", "000516364540", "002640",
      "0005234540", "0046 4006", "002340 2326", "00400646"};
    if(c>='A' && c<='Z') return letters[c-'A'];
    return nullptr;
  }

  void drawText(float x, float y, const char* text, int scale, uint32_t col) noexcept {
    if (!text || scale <= 0) return;
    int curX = static_cast<int>(x + 0.5f);
    const int baseY = static_cast<int>(y + 0.5f);
    for (const char* p = text; *p != '\0'; ++p) {
      const char* path = scale >= 2 ? strokes(*p) : nullptr;
      if (path) {
        float px=0, py=0;
        bool move=true;
        while (*path) {
          if (*path==' ') { ++path; move=true; continue; }
          const float nx=curX+scale*(0.5f+path[0]-'0');
          const float ny=baseY+scale*(0.5f+path[1]-'0');
          if (!move) drawLineAA(px,py,nx,ny,scale*1.04f,col);
          px=nx; py=ny; move=false; path+=2;
        }
        curX+=6*scale;
        continue;
      }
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

  Rect bypassKey_{29,425,130,44};

  int32_t hoverKnob_ = -1;
  int32_t dragKnob_ = -1;
  float dragStartY_ = 0.0f;
  double dragStartNorm_ = 0.0;
  int32_t activePresetIndex_ = 0;

  float smoothPeakIn_ = 0.0f;
  float smoothPeakOut_ = 0.0f;
};

} // namespace wdf_phase90_gui
