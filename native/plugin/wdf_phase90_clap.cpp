/**
 * M4.3 Cross-Platform CLAP 1.2 Desktop Audio Plugin for the WDF MXR Phase 90
 *
 * Wraps `native/cpp/wdf_phase90_core.hpp` (Giampiccolo et al., DAFx-24) as a
 * production-ready stereo/dual-mono CLAP plugin with a custom hardware-inspired
 * cross-platform GUI (`CLAP_EXT_GUI`) and 10 curated factory presets:
 *   - Windows (x64 MSVC / MinGW -> `.clap` + `.vst3` via clap-wrapper, Win32 HWND GUI)
 *   - Linux   (x64 GCC / Clang  -> `.clap` + `.vst3` via clap-wrapper, X11 Window GUI)
 *   - macOS   (Universal Clang  -> `.clap` + `.vst3` via clap-wrapper, Cocoa NSView GUI)
 *
 * Real-time guarantees:
 *   - Zero heap allocations, zero mutexes, zero syscalls in `process()` / `flush()`
 *   - Compiles with `-fno-exceptions -fno-rtti` or standard desktop C++17
 *   - Lock-free SPSC ring buffer for bidirectional GUI <-> DAW automation gestures
 *   - Lock-free block-rate physics telemetry atomics (`V_LFO`, `R_JFET`, notch `f_b`, I/O peaks)
 *   - Native support for both 32-bit float (`data32`) and 64-bit double (`data64`)
 *   - Safe in-place audio buffer processing (`in == out`) and NaN/Inf sanitization
 *   - Sample-accurate `CLAP_EVENT_PARAM_VALUE` automation splitting
 *   - Endian-safe versioned state save/load (`CLAP_EXT_STATE`)
 */

#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>

#include <clap/clap.h>

#include "../cpp/wdf_phase90_core.hpp"
#include "duna_version.hpp"
#include "gui/wdf_phase90_gui_platform.hpp"

namespace {

using wdf_phase90::MXRPhase90WdfCore;
using wdf_phase90::WdfStatusCode;

constexpr const char* kPluginId = DUNA_PLUGIN_ID;
constexpr const char* kPluginName = DUNA_PRODUCT_NAME;
constexpr const char* kPluginVendor = DUNA_PLUGIN_VENDOR;
constexpr const char* kPluginUrl = DUNA_PLUGIN_URL;
constexpr const char* kPluginVersion = DUNA_VERSION_STRING;
constexpr const char* kPluginDescription =
    "Physical Wave Digital Filter MXR Phase 90 (Giampiccolo et al., DAFx-24)";

constexpr uint32_t kStateMagic = 0x30395057u; // "WP90"
constexpr uint32_t kStateVersion = 1u;

enum ParamIndex : uint32_t {
  kParamSpeedHz = 0,
  kParamProfile = 1,
  kParamJfetModel = 2,
  kParamLfoOffsetV = 3,
  kParamLfoDepthV = 4,
  kParamLfoDuty = 5,
  kParamLfoShape = 6,
  kParamStages = 7,
  kParamFeedback = 8,
  kParamJfetSpread = 9,
  kParamAnalogWarmth = 10,
  kParamMix = 11,
  kParamStereoPhaseDeg = 12,
  kParamBypass = 13,
  kParamCount = 14,
};

struct ParamSpec {
  clap_id id;
  const char* name;
  const char* module;
  double minVal;
  double maxVal;
  double defaultVal;
  bool stepped;
  bool isBypass;
};

constexpr ParamSpec kParamSpecs[kParamCount] = {
    {kParamSpeedHz, "Speed", "LFO", 0.05, 20.0, 2.0, false, false},
    {kParamProfile, "Model Profile", "Circuit", 0.0, 1.0, 0.0, true, false},
    {kParamJfetModel, "JFET Model", "Circuit", 0.0, 1.0, 0.0, true, false},
    {kParamLfoOffsetV, "LFO Bias", "LFO", 2.80, 3.70, 3.25, false, false},
    {kParamLfoDepthV, "LFO Depth", "LFO", 0.00, 0.50, 0.15, false, false},
    {kParamLfoDuty, "LFO Duty", "LFO", 0.10, 0.90, 0.65, false, false},
    {kParamLfoShape, "LFO Shape", "LFO", 0.0, 1.0, 0.0, true, false},
    {kParamStages, "All-Pass Stages", "Circuit", 1.0, 4.0, 4.0, true, false},
    {kParamFeedback, "Feedback", "Vintage Mods", 0.0, 0.90, 0.0, false, false},
    {kParamJfetSpread, "JFET Spread", "Vintage Mods", 0.0, 0.15, 0.0, false, false},
    {kParamAnalogWarmth, "Analog Warmth", "Vintage Mods", 0.0, 1.0, 0.0, true, false},
    {kParamMix, "Mix", "Output", 0.0, 1.0, 1.0, false, false},
    {kParamStereoPhaseDeg, "Stereo Phase", "LFO", 0.0, 180.0, 0.0, false, false},
    {kParamBypass, "Bypass", "Output", 0.0, 1.0, 0.0, true, true},
};

inline double clampParamValue(uint32_t index, double v) noexcept {
  if (!std::isfinite(v)) {
    return kParamSpecs[index].defaultVal;
  }
  const double lo = kParamSpecs[index].minVal;
  const double hi = kParamSpecs[index].maxVal;
  if (v < lo) v = lo;
  if (v > hi) v = hi;
  if (kParamSpecs[index].stepped) {
    v = std::floor(v + 0.5);
    if (v < lo) v = lo;
    if (v > hi) v = hi;
  }
  return v;
}

inline double sanitizeSample(double x) noexcept {
  return std::isfinite(x) ? x : 0.0;
}

// ---------------------------------------------------------------------------
// Lock-Free SPSC Ring Buffer for GUI -> Audio/Host Automation Events
// ---------------------------------------------------------------------------

enum class GuiEventKind : uint8_t {
  BeginGesture = 0,
  ParamValue = 1,
  EndGesture = 2,
};

struct GuiEvent {
  GuiEventKind kind = GuiEventKind::ParamValue;
  uint32_t paramId = 0;
  uint32_t stateGen = 0;
  double value = 0.0;
};

class GuiEventRingBuffer {
 public:
  static constexpr uint32_t kCapacity = 256u; // Power of 2
  static constexpr uint32_t kMask = kCapacity - 1u;

  // Single GUI producer. Until commit the consumer sees only the old head.
  // Reserves slots for any currently-open interactive drag EndGesture events.
  bool beginBatch(uint32_t count) noexcept {
    const uint32_t free = (tail_.load(std::memory_order_acquire) - write_ - 1u) & kMask;
    if (batching_ || count + openGestureCount_ > free) return false;
    batching_ = true;
    return true;
  }

  void publish() noexcept {
    batching_ = false;
    head_.store(write_, std::memory_order_release);
  }

  bool push(const GuiEvent& ev) noexcept {
    const uint32_t free = (tail_.load(std::memory_order_acquire) - write_ - 1u) & kMask;
    if (free == 0u) return false;

    if (!batching_) {
      if (ev.kind == GuiEventKind::BeginGesture) {
        // Reserve 1 slot for this BeginGesture + 1 slot for its future EndGesture
        if (free < openGestureCount_ + 2u) return false;
      } else if (ev.kind == GuiEventKind::ParamValue) {
        // Never consume slots reserved for open interactive drag EndGesture events
        if (free <= openGestureCount_) return false;
      }
    }

    slots_[write_] = ev;
    write_ = (write_ + 1u) & kMask;
    if (ev.kind == GuiEventKind::BeginGesture) {
      ++openGestureCount_;
    } else if (ev.kind == GuiEventKind::EndGesture && openGestureCount_ > 0u) {
      --openGestureCount_;
    }
    if (!batching_) publish();
    return true;
  }

  bool batching() const noexcept { return batching_; }
  uint32_t openGestures() const noexcept { return openGestureCount_; }

  // Consumer has separate cursors for local DSP application and host delivery.
  uint32_t snapshot() const noexcept { return head_.load(std::memory_order_acquire); }
  bool nextLocal(uint32_t stop, GuiEvent& out) noexcept {
    if (applied_ == stop) return false;
    out = slots_[applied_];
    applied_ = (applied_ + 1u) & kMask;
    return true;
  }
  bool peekHost(GuiEvent& out) const noexcept {
    const uint32_t tail = tail_.load(std::memory_order_relaxed);
    if (tail == applied_) return false;
    out = slots_[tail];
    return true;
  }
  void acceptHost() noexcept {
    tail_.store((tail_.load(std::memory_order_relaxed) + 1u) & kMask, std::memory_order_release);
  }

 private:
  uint32_t write_ = 0;
  uint32_t openGestureCount_ = 0;
  bool batching_ = false;
  uint32_t applied_ = 0;
  GuiEvent slots_[kCapacity]{};
  std::atomic<uint32_t> head_{0u};
  std::atomic<uint32_t> tail_{0u};
};

struct WdfPhase90ClapPlugin {
  clap_plugin_t plugin;
  const clap_host_t* host = nullptr;
  const clap_host_params_t* hostParams = nullptr;
  const clap_host_timer_support_t* hostTimer = nullptr;

  MXRPhase90WdfCore cores[2];
  std::atomic<double> sampleRate{48000.0};
  std::atomic<bool> isActive{false};

  // Authoritative parameter store (atomic for lock-free main/audio visibility)
  std::atomic<double> params[kParamCount];
  // Audio-thread shadow copy to detect host/state changes without locks
  double audioParams[kParamCount];
  // Clickless 5 ms linear ramp for effective wet gain (Bypass & Mix transitions only;
  // 0.00e+0 steady-state parity, zero added latency, snapped on reset/activate/flush)
  double currentWetGain = 1.0;
  double wetRampStep = 1.0 / 240.0;

  std::atomic<uint32_t> stateSyncCounter{0};
  uint32_t audioSyncCounter = 0;

  // Lock-free GUI -> Audio/Host automation queue
  GuiEventRingBuffer guiQueue;
  bool activeGuiGestures[kParamCount]{};
  std::atomic<bool> retryScheduled{false};

  // Lock-free Audio -> GUI physics telemetry (updated once per block)
  std::atomic<float> telLfoPhase{0.0f};
  std::atomic<float> telLfoVoltageV{3.25f};
  std::atomic<float> telRightVoltage{3.25f};
  std::atomic<float> telPeakIn{0.0f};
  std::atomic<float> telPeakOut{0.0f};

  // Custom GUI state (main thread only)
  wdf_phase90_gui::WdfPhase90GuiWindow* guiWindow = nullptr;
  clap_id guiTimerId = CLAP_INVALID_ID;
  bool guiTimerRegistered = false;

  WdfPhase90ClapPlugin() noexcept {
    for (uint32_t i = 0; i < kParamCount; ++i) {
      params[i].store(kParamSpecs[i].defaultVal, std::memory_order_relaxed);
      audioParams[i] = kParamSpecs[i].defaultVal;
      activeGuiGestures[i] = false;
    }
    const double fs = sampleRate.load(std::memory_order_relaxed);
    updateWetRampStep(fs);
    cores[0].prepareChecked(fs);
    cores[1].prepareChecked(fs);
    applyAllParamsToCores();
    snapWetGain();
    publishTelemetrySnapshot(0.0, 0.0);
  }

  ~WdfPhase90ClapPlugin() noexcept {
    unregisterGuiTimer();
    delete guiWindow;
    guiWindow = nullptr;
  }

  void updateWetRampStep(double fs) noexcept {
    const double rampSamples = std::floor(fs * 0.005 + 0.5); // 5 ms de-click crossfade
    wetRampStep = (rampSamples >= 1.0) ? (1.0 / rampSamples) : 1.0;
  }

  double targetWetGain() const noexcept {
    return (audioParams[kParamBypass] >= 0.5) ? 0.0 : audioParams[kParamMix];
  }

  void snapWetGain() noexcept {
    currentWetGain = targetWetGain();
  }

  void registerGuiTimer() noexcept {
#if defined(__linux__)
    if (!guiTimerRegistered && host && hostTimer && hostTimer->register_timer) {
      clap_id tid = CLAP_INVALID_ID;
      if (hostTimer->register_timer(host, 33u, &tid)) {
        guiTimerId = tid;
        guiTimerRegistered = true;
      }
    }
#endif
  }

  void unregisterGuiTimer() noexcept {
    if (guiTimerRegistered && host && hostTimer && hostTimer->unregister_timer) {
      hostTimer->unregister_timer(host, guiTimerId);
    }
    guiTimerRegistered = false;
    guiTimerId = CLAP_INVALID_ID;
  }

  void requestHostFlush() noexcept {
    if (host && hostParams && hostParams->request_flush) {
      hostParams->request_flush(host);
    }
  }

  void publishTelemetrySnapshot(double peakIn, double peakOut) noexcept {
    const double phase = cores[0].getLfoPhase();
    const double vLfo = cores[0].getLfoVoltage();
    telRightVoltage.store(static_cast<float>(cores[1].getLfoVoltage()), std::memory_order_relaxed);
    telLfoPhase.store(static_cast<float>(phase), std::memory_order_relaxed);
    telLfoVoltageV.store(static_cast<float>(vLfo), std::memory_order_relaxed);
    telPeakIn.store(static_cast<float>(peakIn), std::memory_order_relaxed);
    telPeakOut.store(static_cast<float>(peakOut), std::memory_order_relaxed);
  }

  void applyParamToCores(uint32_t idx, double val) noexcept {
    audioParams[idx] = val;
    switch (idx) {
      case kParamSpeedHz:
        cores[0].setParameterChecked(0, val);
        cores[1].setParameterChecked(0, val);
        break;
      case kParamProfile: {
        const double prof = (val >= 0.5) ? 1.0 : 0.0;
        cores[0].setParameterChecked(10, prof);
        cores[1].setParameterChecked(10, prof);
        // Re-apply explicit circuit overrides so individual parameters remain authoritative
        cores[0].setParameterChecked(0, audioParams[kParamSpeedHz]);
        cores[1].setParameterChecked(0, audioParams[kParamSpeedHz]);
        cores[0].setParameterChecked(1, audioParams[kParamLfoOffsetV]);
        cores[1].setParameterChecked(1, audioParams[kParamLfoOffsetV]);
        cores[0].setParameterChecked(2, audioParams[kParamLfoDepthV]);
        cores[1].setParameterChecked(2, audioParams[kParamLfoDepthV]);
        cores[0].setParameterChecked(3, audioParams[kParamLfoDuty]);
        cores[1].setParameterChecked(3, audioParams[kParamLfoDuty]);
        cores[0].setParameterChecked(11, audioParams[kParamJfetModel]);
        cores[1].setParameterChecked(11, audioParams[kParamJfetModel]);
        cores[0].setParameterChecked(14, audioParams[kParamLfoShape]);
        cores[1].setParameterChecked(14, audioParams[kParamLfoShape]);
        cores[0].setParameterChecked(12, audioParams[kParamStages]);
        cores[1].setParameterChecked(12, audioParams[kParamStages]);
        const double fb = audioParams[kParamFeedback];
        cores[0].setParameterChecked(4, fb);
        cores[1].setParameterChecked(4, fb);
        cores[0].setParameterChecked(13, fb > 1e-6 ? 1.0 : 0.0);
        cores[1].setParameterChecked(13, fb > 1e-6 ? 1.0 : 0.0);
        cores[0].setParameterChecked(15, audioParams[kParamJfetSpread]);
        cores[1].setParameterChecked(15, audioParams[kParamJfetSpread]);
        cores[0].setParameterChecked(16, audioParams[kParamAnalogWarmth]);
        cores[1].setParameterChecked(16, audioParams[kParamAnalogWarmth]);
        cores[0].setParameterChecked(17, 0.0); // stage3_analytical
        cores[1].setParameterChecked(17, 0.0);
        break;
      }
      case kParamJfetModel:
        cores[0].setParameterChecked(11, val);
        cores[1].setParameterChecked(11, val);
        break;
      case kParamLfoOffsetV:
        cores[0].setParameterChecked(1, val);
        cores[1].setParameterChecked(1, val);
        break;
      case kParamLfoDepthV:
        cores[0].setParameterChecked(2, val);
        cores[1].setParameterChecked(2, val);
        break;
      case kParamLfoDuty:
        cores[0].setParameterChecked(3, val);
        cores[1].setParameterChecked(3, val);
        break;
      case kParamLfoShape:
        cores[0].setParameterChecked(14, val);
        cores[1].setParameterChecked(14, val);
        break;
      case kParamStages:
        cores[0].setParameterChecked(12, val);
        cores[1].setParameterChecked(12, val);
        break;
      case kParamFeedback:
        cores[0].setParameterChecked(4, val);
        cores[1].setParameterChecked(4, val);
        cores[0].setParameterChecked(13, val > 1e-6 ? 1.0 : 0.0);
        cores[1].setParameterChecked(13, val > 1e-6 ? 1.0 : 0.0);
        break;
      case kParamJfetSpread:
        cores[0].setParameterChecked(15, val);
        cores[1].setParameterChecked(15, val);
        break;
      case kParamAnalogWarmth:
        cores[0].setParameterChecked(16, val);
        cores[1].setParameterChecked(16, val);
        break;
      case kParamStereoPhaseDeg: {
        const double lPhase = cores[0].getLfoPhase();
        cores[1].setLfoPhase(lPhase + val / 360.0);
        break;
      }
      case kParamMix:
      case kParamBypass:
      default:
        break;
    }
  }

  void applyAllParamsToCores() noexcept {
    applyParamToCores(kParamProfile, audioParams[kParamProfile]);
    for (uint32_t i = 0; i < kParamCount; ++i) {
      if (i == kParamProfile) continue;
      applyParamToCores(i, audioParams[i]);
    }
  }

  void syncFromMainThreadIfNeeded(bool snapMixRamp = false) noexcept {
    const uint32_t cur = stateSyncCounter.load(std::memory_order_acquire);
    if (cur != audioSyncCounter) {
      for (uint32_t i = 0; i < kParamCount; ++i) {
        audioParams[i] = params[i].load(std::memory_order_relaxed);
      }
      applyAllParamsToCores();
      if (snapMixRamp) {
        snapWetGain();
      }
      publishTelemetrySnapshot(0.0, 0.0);
      audioSyncCounter = cur;
    }
  }

  void drainGuiEvents(const clap_output_events_t* outEv) noexcept {
    GuiEvent ev;
    const uint32_t stop = guiQueue.snapshot();
    while (guiQueue.nextLocal(stop, ev)) {
      if (ev.kind == GuiEventKind::ParamValue && ev.stateGen == audioSyncCounter) {
        applyParamToCores(ev.paramId, ev.value);
      }
    }
    while (guiQueue.peekHost(ev)) {
      // A restore supersedes pending edits, including retries rejected by the host.
      // Keep gesture boundaries paired even if Begin was already delivered.
      if (ev.kind == GuiEventKind::ParamValue &&
          ev.stateGen != stateSyncCounter.load(std::memory_order_acquire)) {
        guiQueue.acceptHost();
        continue;
      }
      clap_event_param_gesture_t gesture{};
      clap_event_param_value_t value{};
      clap_event_header_t* header = nullptr;
      if (ev.kind == GuiEventKind::ParamValue) {
        header = &value.header;
        header->size = sizeof(value);
        header->type = CLAP_EVENT_PARAM_VALUE;
        value.param_id = ev.paramId;
        value.note_id = value.port_index = value.channel = value.key = -1;
        value.value = ev.value;
      } else {
        header = &gesture.header;
        header->size = sizeof(gesture);
        header->type = ev.kind == GuiEventKind::BeginGesture
                         ? CLAP_EVENT_PARAM_GESTURE_BEGIN : CLAP_EVENT_PARAM_GESTURE_END;
        gesture.param_id = ev.paramId;
      }
      header->space_id = CLAP_CORE_EVENT_SPACE_ID;
      if (!outEv || !outEv->try_push || !outEv->try_push(outEv, header)) {
        // request_flush must not run on the audio thread.
        if (host && host->request_callback && !retryScheduled.exchange(true, std::memory_order_acq_rel))
          host->request_callback(host);
        return;
      }
      guiQueue.acceptHost();
    }
  }

  void handleEvent(const clap_event_header_t* hdr) noexcept {
    if (!hdr) return;
    if (hdr->space_id == CLAP_CORE_EVENT_SPACE_ID && hdr->type == CLAP_EVENT_PARAM_VALUE) {
      const auto* ev = reinterpret_cast<const clap_event_param_value_t*>(hdr);
      if (ev->param_id < kParamCount) {
        const double clamped = clampParamValue(ev->param_id, ev->value);
        params[ev->param_id].store(clamped, std::memory_order_relaxed);
        applyParamToCores(ev->param_id, clamped);
      }
    }
  }
};

// ---------------------------------------------------------------------------
// GUI Host Callback Thunks (Main Thread -> Lock-Free Ring Buffer)
// ---------------------------------------------------------------------------

double guiGetParam(void* ctx, uint32_t paramId) noexcept {
  const auto* p = static_cast<const WdfPhase90ClapPlugin*>(ctx);
  if (!p || paramId >= kParamCount) return 0.0;
  return p->params[paramId].load(std::memory_order_relaxed);
}

void guiBeginGesture(void* ctx, uint32_t paramId) noexcept {
  auto* p = static_cast<WdfPhase90ClapPlugin*>(ctx);
  if (!p || paramId >= kParamCount) return;
  const uint32_t gen = p->stateSyncCounter.load(std::memory_order_relaxed);
  if (p->guiQueue.push({GuiEventKind::BeginGesture, paramId, gen, 0.0})) {
    p->activeGuiGestures[paramId] = true;
    if (!p->guiQueue.batching()) p->requestHostFlush();
  }
}

void guiSetParam(void* ctx, uint32_t paramId, double value) noexcept {
  auto* p = static_cast<WdfPhase90ClapPlugin*>(ctx);
  if (!p || paramId >= kParamCount) return;
  const double clamped = clampParamValue(paramId, value);
  const uint32_t gen = p->stateSyncCounter.load(std::memory_order_relaxed);
  if (!p->guiQueue.push({GuiEventKind::ParamValue, paramId, gen, clamped})) return;
  p->params[paramId].store(clamped, std::memory_order_relaxed);

  if (!p->guiQueue.batching()) p->requestHostFlush();
}

void guiEndGesture(void* ctx, uint32_t paramId) noexcept {
  auto* p = static_cast<WdfPhase90ClapPlugin*>(ctx);
  if (!p || paramId >= kParamCount) return;
  if (!p->activeGuiGestures[paramId]) return;
  const uint32_t gen = p->stateSyncCounter.load(std::memory_order_relaxed);
  if (p->guiQueue.push({GuiEventKind::EndGesture, paramId, gen, 0.0})) {
    p->activeGuiGestures[paramId] = false;
    if (!p->guiQueue.batching()) p->requestHostFlush();
  }
}

void guiGetTelemetry(void* ctx, wdf_phase90_gui::GuiTelemetry* out) noexcept {
  const auto* p = static_cast<const WdfPhase90ClapPlugin*>(ctx);
  if (!p || !out) return;
  out->lfoPhase = p->telLfoPhase.load(std::memory_order_relaxed);
  out->lfoVoltageV = p->telLfoVoltageV.load(std::memory_order_relaxed);
  out->rightVoltageV = p->telRightVoltage.load(std::memory_order_relaxed);
  out->peakIn = p->telPeakIn.load(std::memory_order_relaxed);
  out->peakOut = p->telPeakOut.load(std::memory_order_relaxed);
  out->sampleRate = static_cast<float>(p->sampleRate.load(std::memory_order_relaxed));
}

// ---------------------------------------------------------------------------
// Stream helpers (little-endian deterministic serialization for CLAP_EXT_STATE)
// ---------------------------------------------------------------------------

bool writeAll(const clap_ostream_t* stream, const uint8_t* data, uint64_t size) noexcept {
  uint64_t offset = 0;
  while (offset < size) {
    const int64_t written = stream->write(stream, data + offset, size - offset);
    if (written <= 0) return false;
    offset += static_cast<uint64_t>(written);
  }
  return true;
}

bool readAll(const clap_istream_t* stream, uint8_t* data, uint64_t size) noexcept {
  uint64_t offset = 0;
  while (offset < size) {
    const int64_t got = stream->read(stream, data + offset, size - offset);
    if (got <= 0) return false;
    offset += static_cast<uint64_t>(got);
  }
  return true;
}

void encodeU32LE(uint8_t* dst, uint32_t v) noexcept {
  dst[0] = static_cast<uint8_t>(v & 0xFFu);
  dst[1] = static_cast<uint8_t>((v >> 8) & 0xFFu);
  dst[2] = static_cast<uint8_t>((v >> 16) & 0xFFu);
  dst[3] = static_cast<uint8_t>((v >> 24) & 0xFFu);
}

uint32_t decodeU32LE(const uint8_t* src) noexcept {
  return static_cast<uint32_t>(src[0]) | (static_cast<uint32_t>(src[1]) << 8) |
         (static_cast<uint32_t>(src[2]) << 16) | (static_cast<uint32_t>(src[3]) << 24);
}

void encodeF64LE(uint8_t* dst, double v) noexcept {
  uint64_t bits = 0;
  std::memcpy(&bits, &v, sizeof(bits));
  for (int i = 0; i < 8; ++i) {
    dst[i] = static_cast<uint8_t>((bits >> (i * 8)) & 0xFFu);
  }
}

double decodeF64LE(const uint8_t* src) noexcept {
  uint64_t bits = 0;
  for (int i = 0; i < 8; ++i) {
    bits |= static_cast<uint64_t>(src[i]) << (i * 8);
  }
  double v = 0.0;
  std::memcpy(&v, &bits, sizeof(v));
  return v;
}

// ---------------------------------------------------------------------------
// CLAP Extensions: Audio Ports, Params, State, Latency, Tail, GUI, Timer
// ---------------------------------------------------------------------------

uint32_t CLAP_ABI extAudioPortsCount(const clap_plugin_t* /*plugin*/, bool /*is_input*/) {
  return 1u;
}

bool CLAP_ABI extAudioPortsGet(const clap_plugin_t* /*plugin*/,
                               uint32_t index,
                               bool is_input,
                               clap_audio_port_info_t* info) {
  if (index != 0 || !info) return false;
  std::memset(info, 0, sizeof(*info));
  info->id = 0;
  std::snprintf(info->name, sizeof(info->name), "%s", is_input ? "Main Input" : "Main Output");
  info->flags = CLAP_AUDIO_PORT_IS_MAIN | CLAP_AUDIO_PORT_SUPPORTS_64BITS |
                CLAP_AUDIO_PORT_PREFERS_64BITS;
  info->channel_count = 2;
  info->port_type = CLAP_PORT_STEREO;
  info->in_place_pair = 0;
  return true;
}

const clap_plugin_audio_ports_t kExtAudioPorts = {
    extAudioPortsCount,
    extAudioPortsGet,
};

uint32_t CLAP_ABI extParamsCount(const clap_plugin_t* /*plugin*/) {
  return kParamCount;
}

bool CLAP_ABI extParamsGetInfo(const clap_plugin_t* /*plugin*/,
                               uint32_t param_index,
                               clap_param_info_t* param_info) {
  if (param_index >= kParamCount || !param_info) return false;
  std::memset(param_info, 0, sizeof(*param_info));
  const ParamSpec& spec = kParamSpecs[param_index];
  param_info->id = spec.id;
  param_info->flags = CLAP_PARAM_IS_AUTOMATABLE;
  if (spec.stepped) {
    param_info->flags |= CLAP_PARAM_IS_STEPPED;
  }
  if (spec.isBypass) {
    param_info->flags |= CLAP_PARAM_IS_BYPASS;
  }
  param_info->cookie = nullptr;
  std::snprintf(param_info->name, sizeof(param_info->name), "%s", spec.name);
  std::snprintf(param_info->module, sizeof(param_info->module), "%s", spec.module);
  param_info->min_value = spec.minVal;
  param_info->max_value = spec.maxVal;
  param_info->default_value = spec.defaultVal;
  return true;
}

bool CLAP_ABI extParamsGetValue(const clap_plugin_t* plugin, clap_id param_id, double* out_value) {
  if (!plugin || !plugin->plugin_data || !out_value || param_id >= kParamCount) return false;
  const auto* p = static_cast<const WdfPhase90ClapPlugin*>(plugin->plugin_data);
  *out_value = p->params[param_id].load(std::memory_order_relaxed);
  return true;
}

bool CLAP_ABI extParamsValueToText(const clap_plugin_t* /*plugin*/,
                                   clap_id param_id,
                                   double value,
                                   char* out_buffer,
                                   uint32_t out_buffer_capacity) {
  if (!out_buffer || out_buffer_capacity == 0 || param_id >= kParamCount) return false;
  const double v = clampParamValue(param_id, value);
  switch (param_id) {
    case kParamSpeedHz:
      std::snprintf(out_buffer, out_buffer_capacity, "%.2f Hz", v);
      return true;
    case kParamProfile:
      std::snprintf(out_buffer, out_buffer_capacity, "%s",
                    v >= 0.5 ? "Vintage Musical" : "Paper Reference (DAFx-24)");
      return true;
    case kParamJfetModel:
      std::snprintf(out_buffer, out_buffer_capacity, "%s",
                    v >= 0.5 ? "Smooth Musical" : "Paper Reference (2N5952)");
      return true;
    case kParamLfoOffsetV:
    case kParamLfoDepthV:
      std::snprintf(out_buffer, out_buffer_capacity, "%.3f V", v);
      return true;
    case kParamLfoDuty:
    case kParamFeedback:
    case kParamJfetSpread:
    case kParamMix:
      std::snprintf(out_buffer, out_buffer_capacity, "%.1f %%", v * 100.0);
      return true;
    case kParamLfoShape:
      std::snprintf(out_buffer, out_buffer_capacity, "%s",
                    v >= 0.5 ? "Curved Analog" : "Pure Triangle");
      return true;
    case kParamStages:
      std::snprintf(out_buffer, out_buffer_capacity, "%d stages", static_cast<int>(v + 0.5));
      return true;
    case kParamAnalogWarmth:
      std::snprintf(out_buffer, out_buffer_capacity, "%s", v >= 0.5 ? "On" : "Off");
      return true;
    case kParamStereoPhaseDeg:
      std::snprintf(out_buffer, out_buffer_capacity, "%.1f deg", v);
      return true;
    case kParamBypass:
      std::snprintf(out_buffer, out_buffer_capacity, "%s", v >= 0.5 ? "Bypassed" : "Active");
      return true;
    default:
      return false;
  }
}

bool CLAP_ABI extParamsTextToValue(const clap_plugin_t* /*plugin*/,
                                   clap_id param_id,
                                   const char* param_value_text,
                                   double* out_value) {
  if (!param_value_text || !out_value || param_id >= kParamCount) return false;

  if (param_id == kParamProfile) {
    if (std::strstr(param_value_text, "Vintage") || std::strstr(param_value_text, "vintage")) {
      *out_value = 1.0;
      return true;
    }
    if (std::strstr(param_value_text, "Paper") || std::strstr(param_value_text, "paper")) {
      *out_value = 0.0;
      return true;
    }
  } else if (param_id == kParamJfetModel) {
    if (std::strstr(param_value_text, "Smooth") || std::strstr(param_value_text, "smooth")) {
      *out_value = 1.0;
      return true;
    }
    if (std::strstr(param_value_text, "Paper") || std::strstr(param_value_text, "paper")) {
      *out_value = 0.0;
      return true;
    }
  } else if (param_id == kParamLfoShape) {
    if (std::strstr(param_value_text, "Curved") || std::strstr(param_value_text, "curved")) {
      *out_value = 1.0;
      return true;
    }
    if (std::strstr(param_value_text, "Triangle") || std::strstr(param_value_text, "triangle")) {
      *out_value = 0.0;
      return true;
    }
  } else if (param_id == kParamAnalogWarmth) {
    if (std::strcmp(param_value_text, "On") == 0 || std::strcmp(param_value_text, "on") == 0) {
      *out_value = 1.0;
      return true;
    }
    if (std::strcmp(param_value_text, "Off") == 0 || std::strcmp(param_value_text, "off") == 0) {
      *out_value = 0.0;
      return true;
    }
  } else if (param_id == kParamBypass) {
    if (std::strstr(param_value_text, "Bypass") || std::strstr(param_value_text, "bypass")) {
      *out_value = 1.0;
      return true;
    }
    if (std::strstr(param_value_text, "Active") || std::strstr(param_value_text, "active")) {
      *out_value = 0.0;
      return true;
    }
  }

  char* endPtr = nullptr;
  double parsed = std::strtod(param_value_text, &endPtr);
  if (endPtr == param_value_text || !std::isfinite(parsed)) {
    return false;
  }

  const bool isPctParam =
      (param_id == kParamLfoDuty || param_id == kParamFeedback || param_id == kParamJfetSpread ||
       param_id == kParamMix);
  if (isPctParam && (std::strchr(param_value_text, '%') != nullptr || parsed > 1.0)) {
    parsed *= 0.01;
  }

  *out_value = clampParamValue(param_id, parsed);
  return true;
}

void CLAP_ABI extParamsFlush(const clap_plugin_t* plugin,
                             const clap_input_events_t* in,
                             const clap_output_events_t* out) {
  if (!plugin || !plugin->plugin_data) return;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  const bool inactive = !p->isActive.load(std::memory_order_acquire);
  p->syncFromMainThreadIfNeeded(inactive);
  p->drainGuiEvents(out);
  if (in && in->size && in->get) {
    const uint32_t count = in->size(in);
    for (uint32_t i = 0; i < count; ++i) {
      p->handleEvent(in->get(in, i));
    }
  }
  if (inactive) {
    p->snapWetGain();
  }
  p->publishTelemetrySnapshot(0.0, 0.0);
}

const clap_plugin_params_t kExtParams = {
    extParamsCount,
    extParamsGetInfo,
    extParamsGetValue,
    extParamsValueToText,
    extParamsTextToValue,
    extParamsFlush,
};

bool CLAP_ABI extStateSave(const clap_plugin_t* plugin, const clap_ostream_t* stream) {
  if (!plugin || !plugin->plugin_data || !stream || !stream->write) return false;
  const auto* p = static_cast<const WdfPhase90ClapPlugin*>(plugin->plugin_data);

  uint8_t buf[12 + kParamCount * 8];
  encodeU32LE(buf + 0, kStateMagic);
  encodeU32LE(buf + 4, kStateVersion);
  encodeU32LE(buf + 8, kParamCount);
  for (uint32_t i = 0; i < kParamCount; ++i) {
    const double v = p->params[i].load(std::memory_order_relaxed);
    encodeF64LE(buf + 12 + i * 8, v);
  }
  return writeAll(stream, buf, sizeof(buf));
}

bool CLAP_ABI extStateLoad(const clap_plugin_t* plugin, const clap_istream_t* stream) {
  if (!plugin || !plugin->plugin_data || !stream || !stream->read) return false;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);

  uint8_t header[12];
  if (!readAll(stream, header, sizeof(header))) return false;
  const uint32_t magic = decodeU32LE(header + 0);
  const uint32_t version = decodeU32LE(header + 4);
  const uint32_t count = decodeU32LE(header + 8);
  if (magic != kStateMagic || version != kStateVersion || count == 0 || count > 128u) {
    return false;
  }

  double loaded[kParamCount];
  for (uint32_t i = 0; i < kParamCount; ++i) {
    loaded[i] = kParamSpecs[i].defaultVal;
  }

  for (uint32_t i = 0; i < count; ++i) {
    uint8_t raw[8];
    if (!readAll(stream, raw, sizeof(raw))) return false;
    const double val = decodeF64LE(raw);
    if (!std::isfinite(val)) {
      return false; // Reject corrupted NaN/Inf payload without mutating current state
    }
    if (i < kParamCount) {
      loaded[i] = clampParamValue(i, val);
    }
  }

  if (p->guiWindow) {
    p->guiWindow->renderer().cancelActiveDrag();
  }

  for (uint32_t i = 0; i < kParamCount; ++i) {
    p->params[i].store(loaded[i], std::memory_order_relaxed);
  }
  p->stateSyncCounter.fetch_add(1u, std::memory_order_release);

  if (!p->isActive.load(std::memory_order_acquire)) {
    p->syncFromMainThreadIfNeeded(true);
  }
  // CLAP state.load is a main-thread call. Publish all values before notifying the host.
  if (p->host && p->hostParams && p->hostParams->rescan) {
    p->hostParams->rescan(p->host, CLAP_PARAM_RESCAN_VALUES);
  }
  return true;
}

const clap_plugin_state_t kExtState = {
    extStateSave,
    extStateLoad,
};

uint32_t CLAP_ABI extLatencyGet(const clap_plugin_t* /*plugin*/) {
  return 0u;
}

const clap_plugin_latency_t kExtLatency = {
    extLatencyGet,
};

uint32_t CLAP_ABI extTailGet(const clap_plugin_t* plugin) {
  if (!plugin || !plugin->plugin_data) return 0u;
  const auto* p = static_cast<const WdfPhase90ClapPlugin*>(plugin->plugin_data);
  const double fb = p->params[kParamFeedback].load(std::memory_order_relaxed);
  const double tailSec = fb > 0.01 ? (0.5 + fb * 2.0) : 0.25;
  const double fs = p->sampleRate.load(std::memory_order_relaxed);
  return static_cast<uint32_t>(std::llround(fs * tailSec));
}

const clap_plugin_tail_t kExtTail = {
    extTailGet,
};

// ---------------------------------------------------------------------------
// CLAP_EXT_GUI & CLAP_EXT_TIMER_SUPPORT Implementation
// ---------------------------------------------------------------------------

bool CLAP_ABI extGuiIsApiSupported(const clap_plugin_t* /*plugin*/,
                                   const char* api,
                                   bool is_floating) {
  return wdf_phase90_gui::WdfPhase90GuiWindow::isApiSupported(api, is_floating);
}

bool CLAP_ABI extGuiGetPreferredApi(const clap_plugin_t* /*plugin*/,
                                    const char** api,
                                    bool* is_floating) {
  return wdf_phase90_gui::WdfPhase90GuiWindow::getPreferredApi(api, is_floating);
}

wdf_phase90_gui::GuiCallbacks guiCallbacks(WdfPhase90ClapPlugin* p) noexcept {
  wdf_phase90_gui::GuiCallbacks cb{};
  cb.ctx = p;
  cb.beginBatch = [](void* ctx, uint32_t n) {
    return static_cast<WdfPhase90ClapPlugin*>(ctx)->guiQueue.beginBatch(n);
  };
  cb.commitBatch = [](void* ctx) {
    auto* instance = static_cast<WdfPhase90ClapPlugin*>(ctx);
    instance->guiQueue.publish();
    instance->requestHostFlush();
  };
  cb.getParam = guiGetParam;
  cb.beginGesture = guiBeginGesture;
  cb.setParam = guiSetParam;
  cb.endGesture = guiEndGesture;
  cb.getTelemetry = guiGetTelemetry;
  return cb;
}

bool CLAP_ABI extGuiCreate(const clap_plugin_t* plugin, const char* api, bool is_floating) {
  if (!plugin || !plugin->plugin_data) return false;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  if (!wdf_phase90_gui::WdfPhase90GuiWindow::isApiSupported(api, is_floating)) return false;

  p->unregisterGuiTimer();
  delete p->guiWindow;
  p->guiWindow = nullptr;

  const auto cb = guiCallbacks(p);
  p->guiWindow = new (std::nothrow) wdf_phase90_gui::WdfPhase90GuiWindow(cb);
  if (!p->guiWindow) return false;
  if (!p->guiWindow->create(api, is_floating)) {
    delete p->guiWindow;
    p->guiWindow = nullptr;
    return false;
  }
  p->registerGuiTimer();
  return true;
}

void CLAP_ABI extGuiDestroy(const clap_plugin_t* plugin) {
  if (!plugin || !plugin->plugin_data) return;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  p->unregisterGuiTimer();
  delete p->guiWindow;
  p->guiWindow = nullptr;
}

bool CLAP_ABI extGuiSetScale(const clap_plugin_t* plugin, double scale) {
  if (!plugin || !plugin->plugin_data) return false;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  return p->guiWindow ? p->guiWindow->setScale(scale) : false;
}

bool CLAP_ABI extGuiGetSize(const clap_plugin_t* plugin, uint32_t* width, uint32_t* height) {
  if (!plugin || !plugin->plugin_data || !width || !height) return false;
  const auto* p = static_cast<const WdfPhase90ClapPlugin*>(plugin->plugin_data);
  if (p->guiWindow) {
    return p->guiWindow->getSize(width, height);
  }
  *width = wdf_phase90_gui::kLogicalWidth;
  *height = wdf_phase90_gui::kLogicalHeight;
  return true;
}

bool CLAP_ABI extGuiCanResize(const clap_plugin_t* /*plugin*/) {
  return false;
}

bool CLAP_ABI extGuiGetResizeHints(const clap_plugin_t* /*plugin*/,
                                   clap_gui_resize_hints_t* hints) {
  if (!hints) return false;
  hints->can_resize_horizontally = false;
  hints->can_resize_vertically = false;
  hints->preserve_aspect_ratio = true;
  hints->aspect_ratio_width = wdf_phase90_gui::kLogicalWidth;
  hints->aspect_ratio_height = wdf_phase90_gui::kLogicalHeight;
  return true;
}

bool CLAP_ABI extGuiAdjustSize(const clap_plugin_t* plugin, uint32_t* width, uint32_t* height) {
  return extGuiGetSize(plugin, width, height);
}

bool CLAP_ABI extGuiSetSize(const clap_plugin_t* /*plugin*/, uint32_t /*width*/, uint32_t /*height*/) {
  return false;
}

bool CLAP_ABI extGuiSetParent(const clap_plugin_t* plugin, const clap_window_t* window) {
  if (!plugin || !plugin->plugin_data) return false;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  return p->guiWindow ? p->guiWindow->setParent(window) : false;
}

bool CLAP_ABI extGuiSetTransient(const clap_plugin_t* /*plugin*/, const clap_window_t* /*window*/) {
  return false;
}

void CLAP_ABI extGuiSuggestTitle(const clap_plugin_t* /*plugin*/, const char* /*title*/) {}

bool CLAP_ABI extGuiShow(const clap_plugin_t* plugin) {
  if (!plugin || !plugin->plugin_data) return false;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  if (!p->guiWindow) return false;
  p->registerGuiTimer();
  return p->guiWindow->show();
}

bool CLAP_ABI extGuiHide(const clap_plugin_t* plugin) {
  if (!plugin || !plugin->plugin_data) return false;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  if (!p->guiWindow) return false;
  p->unregisterGuiTimer();
  return p->guiWindow->hide();
}

// Initialize by field name so struct layout matches free-audio/clap 1.2.6 unconditionally
clap_plugin_gui_t makeExtGui() noexcept {
  clap_plugin_gui_t g{};
  g.is_api_supported = extGuiIsApiSupported;
  g.get_preferred_api = extGuiGetPreferredApi;
  g.create = extGuiCreate;
  g.destroy = extGuiDestroy;
  g.set_scale = extGuiSetScale;
  g.get_size = extGuiGetSize;
  g.can_resize = extGuiCanResize;
  g.get_resize_hints = extGuiGetResizeHints;
  g.adjust_size = extGuiAdjustSize;
  g.set_size = extGuiSetSize;
  g.set_parent = extGuiSetParent;
  g.set_transient = extGuiSetTransient;
  g.suggest_title = extGuiSuggestTitle;
  g.show = extGuiShow;
  g.hide = extGuiHide;
  return g;
}

const clap_plugin_gui_t kExtGui = makeExtGui();

void CLAP_ABI extTimerOnTimer(const clap_plugin_t* plugin, clap_id timer_id) {
  if (!plugin || !plugin->plugin_data) return;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  if (p->guiWindow && p->guiTimerRegistered && timer_id == p->guiTimerId) {
    p->guiWindow->onTimerTick();
  }
}

const clap_plugin_timer_support_t kExtTimerSupport = {
    extTimerOnTimer,
};

// ---------------------------------------------------------------------------
// Core CLAP Plugin Lifecycle & Real-Time Audio Processing
// ---------------------------------------------------------------------------

bool CLAP_ABI pluginInit(const clap_plugin_t* plugin) {
  if (!plugin || !plugin->plugin_data) return false;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  if (p->host && p->host->get_extension) {
    p->hostParams = static_cast<const clap_host_params_t*>(
        p->host->get_extension(p->host, CLAP_EXT_PARAMS));
    p->hostTimer = static_cast<const clap_host_timer_support_t*>(
        p->host->get_extension(p->host, CLAP_EXT_TIMER_SUPPORT));
  }
  return true;
}

void CLAP_ABI pluginDestroy(const clap_plugin_t* plugin) {
  if (!plugin || !plugin->plugin_data) return;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  delete p;
}

bool CLAP_ABI pluginActivate(const clap_plugin_t* plugin,
                             double sample_rate,
                             uint32_t min_frames_count,
                             uint32_t max_frames_count) {
  if (!plugin || !plugin->plugin_data) return false;
  if (!std::isfinite(sample_rate) || sample_rate < 1000.0 || sample_rate > 768000.0) return false;
  if (min_frames_count == 0u || max_frames_count < min_frames_count) return false;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  p->sampleRate.store(sample_rate, std::memory_order_relaxed);
  p->updateWetRampStep(sample_rate);

  const WdfStatusCode s0 = p->cores[0].prepareChecked(sample_rate);
  const WdfStatusCode s1 = p->cores[1].prepareChecked(sample_rate);
  if (s0 != WdfStatusCode::OK || s1 != WdfStatusCode::OK) {
    return false;
  }

  for (uint32_t i = 0; i < kParamCount; ++i) {
    p->audioParams[i] = p->params[i].load(std::memory_order_relaxed);
  }
  p->applyAllParamsToCores();
  p->snapWetGain();
  p->cores[1].setLfoPhase(p->cores[0].getLfoPhase() + p->audioParams[kParamStereoPhaseDeg] / 360.0);
  p->publishTelemetrySnapshot(0.0, 0.0);
  p->audioSyncCounter = p->stateSyncCounter.load(std::memory_order_acquire);
  p->isActive.store(true, std::memory_order_release);
  return true;
}

void CLAP_ABI pluginDeactivate(const clap_plugin_t* plugin) {
  if (!plugin || !plugin->plugin_data) return;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  p->isActive.store(false, std::memory_order_release);
}

bool CLAP_ABI pluginStartProcessing(const clap_plugin_t* /*plugin*/) {
  return true;
}

void CLAP_ABI pluginStopProcessing(const clap_plugin_t* /*plugin*/) {}

void CLAP_ABI pluginReset(const clap_plugin_t* plugin) {
  if (!plugin || !plugin->plugin_data) return;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  p->cores[0].reset(true);
  p->cores[1].reset(true);
  p->snapWetGain();
  p->cores[1].setLfoPhase(p->cores[0].getLfoPhase() + p->audioParams[kParamStereoPhaseDeg] / 360.0);
  p->publishTelemetrySnapshot(0.0, 0.0);
}

clap_process_status CLAP_ABI pluginProcess(const clap_plugin_t* plugin,
                                           const clap_process_t* process) {
  if (!plugin || !plugin->plugin_data || !process) {
    return CLAP_PROCESS_ERROR;
  }
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  p->syncFromMainThreadIfNeeded(false);
  p->drainGuiEvents(process->out_events);

  const uint32_t nframes = process->frames_count;
  const clap_input_events_t* inEv = process->in_events;
  const uint32_t numEvents = (inEv && inEv->size && inEv->get) ? inEv->size(inEv) : 0u;

  if (nframes == 0u || process->audio_outputs_count == 0 || !process->audio_outputs) {
    for (uint32_t e = 0; e < numEvents; ++e) {
      p->handleEvent(inEv->get(inEv, e));
    }
    p->publishTelemetrySnapshot(0.0, 0.0);
    return CLAP_PROCESS_CONTINUE;
  }

  const clap_audio_buffer_t* inBuf =
      (process->audio_inputs_count > 0 && process->audio_inputs) ? &process->audio_inputs[0] : nullptr;
  clap_audio_buffer_t* outBuf = &process->audio_outputs[0];

  const bool use64 = (outBuf->data64 != nullptr);
  const bool use32 = (!use64 && outBuf->data32 != nullptr);
  if (!use64 && !use32) {
    return CLAP_PROCESS_ERROR;
  }
  outBuf->constant_mask = 0u;

  const uint32_t outCh = outBuf->channel_count;
  const uint32_t inCh = inBuf ? inBuf->channel_count : 0u;
  const bool inHas64 = (inBuf && inBuf->data64 != nullptr);
  const bool inHas32 = (inBuf && inBuf->data32 != nullptr);

  uint32_t evIdx = 0u;
  uint32_t frame = 0u;
  double blockPeakIn = 0.0;
  double blockPeakOut = 0.0;
  const double rampStep = p->wetRampStep;

  while (frame < nframes) {
    while (evIdx < numEvents) {
      const clap_event_header_t* hdr = inEv->get(inEv, evIdx);
      if (hdr && hdr->time > frame) {
        break;
      }
      p->handleEvent(hdr);
      ++evIdx;
    }

    uint32_t nextEventFrame = nframes;
    if (evIdx < numEvents) {
      const clap_event_header_t* nextHdr = inEv->get(inEv, evIdx);
      if (nextHdr && nextHdr->time < nextEventFrame) {
        nextEventFrame = nextHdr->time;
      }
    }

    const double targetWet = p->targetWetGain();

    for (uint32_t i = frame; i < nextEventFrame; ++i) {
      double inL = 0.0;
      double inR = 0.0;
      if (inCh >= 1u) {
        if (inHas64 && inBuf->data64[0]) {
          inL = sanitizeSample(inBuf->data64[0][i]);
        } else if (inHas32 && inBuf->data32[0]) {
          inL = sanitizeSample(static_cast<double>(inBuf->data32[0][i]));
        }
      }
      if (inCh >= 2u) {
        if (inHas64 && inBuf->data64[1]) {
          inR = sanitizeSample(inBuf->data64[1][i]);
        } else if (inHas32 && inBuf->data32[1]) {
          inR = sanitizeSample(static_cast<double>(inBuf->data32[1][i]));
        }
      } else {
        inR = inL;
      }

      const double absIn = std::fabs(inL) > std::fabs(inR) ? std::fabs(inL) : std::fabs(inR);
      if (absIn > blockPeakIn) blockPeakIn = absIn;

      // Stateful bypass: keep WDF + LFO running continuously so un-bypass is phase-continuous
      const double wetL = p->cores[0].processSample(inL);
      const double wetR = (outCh >= 2u) ? p->cores[1].processSample(inR) : wetL;

      // Smooth 5 ms linear ramp on Bypass/Mix transitions; exact zero-overhead steady state
      double wetMix = p->currentWetGain;
      if (wetMix != targetWet) {
        const double diff = targetWet - wetMix;
        if (std::fabs(diff) <= rampStep) {
          wetMix = targetWet;
        } else {
          wetMix += (diff > 0.0) ? rampStep : -rampStep;
        }
        p->currentWetGain = wetMix;
      }

      double outL = 0.0;
      double outR = 0.0;
      if (wetMix == 0.0) {
        outL = inL;
        outR = inR;
      } else if (wetMix == 1.0) {
        outL = wetL;
        outR = wetR;
      } else {
        const double dryMix = 1.0 - wetMix;
        outL = dryMix * inL + wetMix * wetL;
        outR = dryMix * inR + wetMix * wetR;
      }

      const double absOut = std::fabs(outL) > std::fabs(outR) ? std::fabs(outL) : std::fabs(outR);
      if (absOut > blockPeakOut) blockPeakOut = absOut;

      if (use64) {
        if (outCh >= 1u && outBuf->data64[0]) outBuf->data64[0][i] = outL;
        if (outCh >= 2u && outBuf->data64[1]) outBuf->data64[1][i] = outR;
      } else {
        if (outCh >= 1u && outBuf->data32[0]) outBuf->data32[0][i] = static_cast<float>(outL);
        if (outCh >= 2u && outBuf->data32[1]) outBuf->data32[1][i] = static_cast<float>(outR);
      }
    }

    frame = nextEventFrame;
  }

  // Defensively zero any extra output channels beyond stereo (if host supplies > 2)
  if (outCh > 2u) {
    for (uint32_t ch = 2u; ch < outCh; ++ch) {
      if (use64 && outBuf->data64[ch]) {
        std::memset(outBuf->data64[ch], 0, sizeof(double) * nframes);
      } else if (use32 && outBuf->data32[ch]) {
        std::memset(outBuf->data32[ch], 0, sizeof(float) * nframes);
      }
    }
  }

  while (evIdx < numEvents) {
    p->handleEvent(inEv->get(inEv, evIdx));
    ++evIdx;
  }

  // Publish live physics telemetry once per block (zero inner-loop overhead)
  p->publishTelemetrySnapshot(blockPeakIn, blockPeakOut);

  return CLAP_PROCESS_CONTINUE;
}

const void* CLAP_ABI pluginGetExtension(const clap_plugin_t* /*plugin*/, const char* id) {
  if (!id) return nullptr;
  if (std::strcmp(id, CLAP_EXT_AUDIO_PORTS) == 0) return &kExtAudioPorts;
  if (std::strcmp(id, CLAP_EXT_PARAMS) == 0) return &kExtParams;
  if (std::strcmp(id, CLAP_EXT_STATE) == 0) return &kExtState;
  if (std::strcmp(id, CLAP_EXT_LATENCY) == 0) return &kExtLatency;
  if (std::strcmp(id, CLAP_EXT_TAIL) == 0) return &kExtTail;
  if (std::strcmp(id, CLAP_EXT_GUI) == 0) return &kExtGui;
  if (std::strcmp(id, CLAP_EXT_TIMER_SUPPORT) == 0) return &kExtTimerSupport;
  return nullptr;
}

void CLAP_ABI pluginOnMainThread(const clap_plugin_t* plugin) {
  if (!plugin || !plugin->plugin_data) return;
  auto* p = static_cast<WdfPhase90ClapPlugin*>(plugin->plugin_data);
  if (p->retryScheduled.exchange(false, std::memory_order_acq_rel)) p->requestHostFlush();
}

// ---------------------------------------------------------------------------
// Plugin Descriptor, Factory & Entry Point
// ---------------------------------------------------------------------------

const char* const kPluginFeatures[] = {
    CLAP_PLUGIN_FEATURE_AUDIO_EFFECT,
    CLAP_PLUGIN_FEATURE_PHASER,
    CLAP_PLUGIN_FEATURE_STEREO,
    nullptr,
};

const clap_plugin_descriptor_t kPluginDescriptor = {
    CLAP_VERSION_INIT,
    kPluginId,
    kPluginName,
    kPluginVendor,
    kPluginUrl,
    kPluginUrl,
    kPluginUrl,
    kPluginVersion,
    kPluginDescription,
    kPluginFeatures,
};

uint32_t CLAP_ABI factoryGetPluginCount(const clap_plugin_factory_t* /*factory*/) {
  return 1u;
}

const clap_plugin_descriptor_t* CLAP_ABI
factoryGetPluginDescriptor(const clap_plugin_factory_t* /*factory*/, uint32_t index) {
  return index == 0u ? &kPluginDescriptor : nullptr;
}

const clap_plugin_t* CLAP_ABI factoryCreatePlugin(const clap_plugin_factory_t* /*factory*/,
                                                  const clap_host_t* host,
                                                  const char* plugin_id) {
  if (!host || !plugin_id || !clap_version_is_compatible(host->clap_version)) {
    return nullptr;
  }
  if (std::strcmp(plugin_id, kPluginId) != 0) {
    return nullptr;
  }

  auto* instance = new (std::nothrow) WdfPhase90ClapPlugin();
  if (!instance) {
    return nullptr;
  }

  instance->host = host;
  instance->plugin.desc = &kPluginDescriptor;
  instance->plugin.plugin_data = instance;
  instance->plugin.init = pluginInit;
  instance->plugin.destroy = pluginDestroy;
  instance->plugin.activate = pluginActivate;
  instance->plugin.deactivate = pluginDeactivate;
  instance->plugin.start_processing = pluginStartProcessing;
  instance->plugin.stop_processing = pluginStopProcessing;
  instance->plugin.reset = pluginReset;
  instance->plugin.process = pluginProcess;
  instance->plugin.get_extension = pluginGetExtension;
  instance->plugin.on_main_thread = pluginOnMainThread;
  return &instance->plugin;
}

const clap_plugin_factory_t kPluginFactory = {
    factoryGetPluginCount,
    factoryGetPluginDescriptor,
    factoryCreatePlugin,
};

bool CLAP_ABI entryInit(const char* /*plugin_path*/) {
  return true;
}

void CLAP_ABI entryDeinit(void) {}

const void* CLAP_ABI entryGetFactory(const char* factory_id) {
  if (!factory_id) return nullptr;
  if (std::strcmp(factory_id, CLAP_PLUGIN_FACTORY_ID) == 0) {
    return &kPluginFactory;
  }
  return nullptr;
}

} // namespace

extern "C" {

bool CLAP_ABI wdf_phase90_entry_init(const char* plugin_path) {
  return entryInit(plugin_path);
}

void CLAP_ABI wdf_phase90_entry_deinit(void) {
  entryDeinit();
}

const void* CLAP_ABI wdf_phase90_entry_get_factory(const char* factory_id) {
  return entryGetFactory(factory_id);
}

#ifndef WDF_CLAP_SEPARATE_ENTRY
CLAP_EXPORT extern const clap_plugin_entry_t clap_entry = {
    CLAP_VERSION_INIT,
    wdf_phase90_entry_init,
    wdf_phase90_entry_deinit,
    wdf_phase90_entry_get_factory,
};
#endif

} // extern "C"
