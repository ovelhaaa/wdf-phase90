/**
 * M6 Desktop Plugin Comprehensive Stress, Lifecycle, State, Automation/Click &
 * Concurrency Test Suite for Duna Stereo Phaser (0.6.0-beta.1).
 *
 * Dynamically loads a compiled `.clap` binary and verifies:
 *   1. Frozen identity, version, parameter count/IDs/ranges/defaults & lock-free atomics
 *   2. Host lifecycle & audio config matrix (6 sample rates, 11 block sizes + variable + 0-frame,
 *      mono/stereo/4ch, f32/f64, in-place/separate, invalid activate guards, 20x create/destroy,
 *      20x activate/deactivate, 20x GUI open/close, 10s silence, 16 concurrent instances)
 *   3. Automation & click/pop quantitative tests (silence, sine, impulse, noise, plucked guitar,
 *      sustained chord, transients; rapid automation, sample-offset events, bypass toggle click
 *      suppression vs unsmoothed step, 5s long bypass reactivation, Mix jumps, preset cycling,
 *      live state restore)
 *   4. State persistence, exact v1 ("WP90") backward-compatibility fixture, 1-byte chunked I/O,
 *      50x save/load cycles, and 15 malformed-stream fuzz cases with zero partial mutation
 *   5. Multithreaded audio-thread + main-thread concurrency stress (clean under TSan & ASan/UBSan)
 */

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <string>
#include <thread>
#include <vector>

#if defined(_WIN32)
#define NOMINMAX
#include <windows.h>
#else
#include <dlfcn.h>
#endif

#include <clap/clap.h>
#include "../cpp/wdf_phase90_core.hpp"
#include "duna_version.hpp"
#include "gui/wdf_phase90_gui_renderer.hpp"

namespace {

using wdf_phase90::MXRPhase90WdfCore;

struct DynamicLibrary {
#if defined(_WIN32)
  HMODULE handle = nullptr;
#else
  void* handle = nullptr;
#endif
  bool open(const std::string& path, std::string& errOut) {
#if defined(_WIN32)
    handle = LoadLibraryA(path.c_str());
    if (!handle) {
      errOut = "LoadLibraryA failed (" + std::to_string(GetLastError()) + ")";
      return false;
    }
    return true;
#else
    handle = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
      const char* e = dlerror();
      errOut = e ? std::string(e) : "dlopen failed";
      return false;
    }
    return true;
#endif
  }
  void* resolve(const char* sym) const {
    if (!handle) return nullptr;
#if defined(_WIN32)
    return reinterpret_cast<void*>(GetProcAddress(handle, sym));
#else
    return dlsym(handle, sym);
#endif
  }
  void close() {
    if (!handle) return;
#if defined(_WIN32)
    FreeLibrary(handle);
#else
    dlclose(handle);
#endif
    handle = nullptr;
  }
  ~DynamicLibrary() { close(); }
};

struct MemoryStream {
  std::vector<uint8_t> bytes;
  size_t readPos = 0;
  size_t maxChunk = 0; // 0 = unlimited
  bool failWrite = false;
  bool failRead = false;
  bool zeroWrite = false;
};

int64_t CLAP_ABI memWrite(const clap_ostream_t* stream, const void* buffer, uint64_t size) {
  auto* ms = static_cast<MemoryStream*>(stream->ctx);
  if (ms->failWrite) return -1;
  if (ms->zeroWrite) return 0;
  size_t n = static_cast<size_t>(size);
  if (ms->maxChunk > 0 && n > ms->maxChunk) n = ms->maxChunk;
  const auto* src = static_cast<const uint8_t*>(buffer);
  ms->bytes.insert(ms->bytes.end(), src, src + n);
  return static_cast<int64_t>(n);
}

int64_t CLAP_ABI memRead(const clap_istream_t* stream, void* buffer, uint64_t size) {
  auto* ms = static_cast<MemoryStream*>(stream->ctx);
  if (ms->failRead) return -1;
  if (ms->readPos >= ms->bytes.size()) return 0;
  size_t avail = ms->bytes.size() - ms->readPos;
  size_t toCopy = (static_cast<size_t>(size) < avail) ? static_cast<size_t>(size) : avail;
  if (ms->maxChunk > 0 && toCopy > ms->maxChunk) toCopy = ms->maxChunk;
  std::memcpy(buffer, ms->bytes.data() + ms->readPos, toCopy);
  ms->readPos += toCopy;
  return static_cast<int64_t>(toCopy);
}

struct EventList {
  std::vector<clap_event_param_value_t> events;
};

uint32_t CLAP_ABI evSize(const clap_input_events_t* list) {
  return static_cast<uint32_t>(static_cast<const EventList*>(list->ctx)->events.size());
}

const clap_event_header_t* CLAP_ABI evGet(const clap_input_events_t* list, uint32_t index) {
  return &static_cast<const EventList*>(list->ctx)->events[index].header;
}

bool CLAP_ABI evTryPush(const clap_output_events_t*, const clap_event_header_t*) {
  return true;
}

clap_event_param_value_t makeParamEvent(uint32_t time, clap_id paramId, double value) {
  clap_event_param_value_t ev{};
  ev.header.size = sizeof(ev);
  ev.header.time = time;
  ev.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
  ev.header.type = CLAP_EVENT_PARAM_VALUE;
  ev.param_id = paramId;
  ev.note_id = -1;
  ev.port_index = -1;
  ev.channel = -1;
  ev.key = -1;
  ev.value = value;
  return ev;
}

struct HostState {
  std::atomic<uint32_t> callbackRequests{0};
  std::atomic<uint32_t> paramFlushRequests{0};
};

void CLAP_ABI hostParamsRescan(const clap_host_t*, clap_param_rescan_flags) {}
void CLAP_ABI hostParamsClear(const clap_host_t*, clap_id, clap_param_clear_flags) {}
void CLAP_ABI hostParamsRequestFlush(const clap_host_t* host) {
  if (host && host->host_data) {
    static_cast<HostState*>(host->host_data)->paramFlushRequests.fetch_add(1, std::memory_order_relaxed);
  }
}

static const clap_host_params_t kHostParams = {
    hostParamsRescan,
    hostParamsClear,
    hostParamsRequestFlush,
};

const void* CLAP_ABI hostGetExtension(const clap_host_t*, const char* id) {
  if (id && std::strcmp(id, CLAP_EXT_PARAMS) == 0) return &kHostParams;
  return nullptr;
}
void CLAP_ABI hostRequestRestart(const clap_host_t*) {}
void CLAP_ABI hostRequestProcess(const clap_host_t*) {}
void CLAP_ABI hostRequestCallback(const clap_host_t* host) {
  if (host && host->host_data) {
    static_cast<HostState*>(host->host_data)->callbackRequests.fetch_add(1, std::memory_order_relaxed);
  }
}

struct CheckResult {
  std::string name;
  bool passed = false;
  std::string detail;
};

struct AutomationMetrics {
  double maxPeak = 0.0;
  uint64_t nonFiniteCount = 0;
  double maxDcOffset = 0.0;
  double bypassUnsmoothedStep = 0.0;
  double bypassSmoothedMaxDelta = 0.0;
  double bypassSuppressionDb = 0.0;
  double longBypassReactivateMaxDelta = 0.0;
  double mixJumpMaxDelta = 0.0;
  double presetSweepMaxPeak = 0.0;
};

// Deterministic pseudo-random generator (xorshift64*) for reproducible noise/fuzzing.
uint64_t nextRand(uint64_t& s) {
  s ^= s >> 12;
  s ^= s << 25;
  s ^= s >> 27;
  return s * 2685821657736338717ULL;
}

double randUniform(uint64_t& s) {
  return (static_cast<double>(nextRand(s) >> 11) * (1.0 / 9007199254740992.0)) * 2.0 - 1.0;
}

// Helper to append raw POD in little-endian
template <typename T>
void appendBytes(std::vector<uint8_t>& out, const T& val) {
  const auto* p = reinterpret_cast<const uint8_t*>(&val);
  out.insert(out.end(), p, p + sizeof(T));
}

void readAllParams(const clap_plugin_t* plug, const clap_plugin_params_t* extParams,
                   double outVals[14]) {
  for (uint32_t i = 0; i < 14; ++i) {
    outVals[i] = -9999.0;
    extParams->get_value(plug, i, &outVals[i]);
  }
}

bool paramsEqual(const double a[14], const double b[14], double tol = 1e-12) {
  for (int i = 0; i < 14; ++i) {
    if (std::fabs(a[i] - b[i]) > tol) return false;
  }
  return true;
}

} // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::fprintf(stderr, "Usage: %s <path-to-plugin.clap> [--json]\n", argv[0]);
    return 1;
  }
  const std::string pluginPath = argv[1];
  bool jsonMode = false;
  for (int i = 2; i < argc; ++i) {
    if (std::strcmp(argv[i], "--json") == 0) jsonMode = true;
  }

  DynamicLibrary lib;
  std::string errMsg;
  if (!lib.open(pluginPath, errMsg)) {
    std::fprintf(stderr, "Failed to open CLAP plugin: %s\n", errMsg.c_str());
    return 2;
  }
  const auto* entry = static_cast<const clap_plugin_entry_t*>(lib.resolve("clap_entry"));
  if (!entry || !entry->init || !entry->init(pluginPath.c_str())) {
    std::fprintf(stderr, "clap_entry init failed\n");
    return 3;
  }
  const auto* factory =
      static_cast<const clap_plugin_factory_t*>(entry->get_factory(CLAP_PLUGIN_FACTORY_ID));
  if (!factory || factory->get_plugin_count(factory) < 1u) {
    std::fprintf(stderr, "CLAP plugin factory missing\n");
    entry->deinit();
    return 4;
  }
  const clap_plugin_descriptor_t* desc = factory->get_plugin_descriptor(factory, 0u);

  HostState hostState;
  clap_host_t host{};
  host.clap_version = CLAP_VERSION_INIT;
  host.host_data = &hostState;
  host.name = "DunaM6StressHost";
  host.vendor = "ovelhaaa";
  host.url = "https://github.com/ovelhaaa/wdf-phase90";
  host.version = DUNA_VERSION_STRING;
  host.get_extension = hostGetExtension;
  host.request_restart = hostRequestRestart;
  host.request_process = hostRequestProcess;
  host.request_callback = hostRequestCallback;

  std::vector<CheckResult> checks;
  AutomationMetrics autoMetrics{};

  // =========================================================================
  // 1. Identity, Version, Frozen Parameter Contract & Lock-Free Atomics
  // =========================================================================
  {
    const clap_plugin_t* plug = factory->create_plugin(factory, &host, desc->id);
    bool ok = (plug && plug->init(plug));
    const bool idOk = (desc->id && std::strcmp(desc->id, DUNA_PLUGIN_ID) == 0);
    const bool nameOk = (desc->name && std::strcmp(desc->name, DUNA_PRODUCT_NAME) == 0);
    const bool verOk = (desc->version && std::strcmp(desc->version, DUNA_VERSION_STRING) == 0);
    const bool lockFreeOk = std::atomic<double>::is_always_lock_free &&
                            std::atomic<float>::is_always_lock_free &&
                            std::atomic<uint32_t>::is_always_lock_free &&
                            std::atomic<bool>::is_always_lock_free;

    const auto* extParams =
        ok ? static_cast<const clap_plugin_params_t*>(plug->get_extension(plug, CLAP_EXT_PARAMS))
           : nullptr;

    struct ExpectedParam {
      uint32_t id;
      double minV, maxV, defV;
    };
    const ExpectedParam expected[14] = {
        {0, 0.05, 20.0, 2.0},     {1, 0.0, 1.0, 0.0},      {2, 0.0, 1.0, 0.0},
        {3, 2.80, 3.70, 3.25},    {4, 0.0, 0.50, 0.15},    {5, 0.10, 0.90, 0.65},
        {6, 0.0, 1.0, 0.0},       {7, 1.0, 4.0, 4.0},      {8, 0.0, 0.90, 0.0},
        {9, 0.0, 0.15, 0.0},      {10, 0.0, 1.0, 0.0},     {11, 0.0, 1.0, 1.0},
        {12, 0.0, 180.0, 0.0},    {13, 0.0, 1.0, 0.0},
    };
    bool paramsOk = (extParams && extParams->count(plug) == 14u);
    for (uint32_t i = 0; paramsOk && i < 14u; ++i) {
      clap_param_info_t info{};
      if (!extParams->get_info(plug, i, &info)) {
        paramsOk = false;
        break;
      }
      if (info.id != expected[i].id || std::fabs(info.min_value - expected[i].minV) > 1e-12 ||
          std::fabs(info.max_value - expected[i].maxV) > 1e-12 ||
          std::fabs(info.default_value - expected[i].defV) > 1e-12) {
        paramsOk = false;
      }
    }
    if (plug) plug->destroy(plug);
    const bool allOk = ok && idOk && nameOk && verOk && lockFreeOk && paramsOk;
    char buf[200];
    std::snprintf(buf, sizeof(buf), "id=%s name=%s ver=%s lockFree=%d params14=%d",
                  desc->id ? desc->id : "null", desc->name ? desc->name : "null",
                  desc->version ? desc->version : "null", lockFreeOk ? 1 : 0, paramsOk ? 1 : 0);
    checks.push_back({"identity_version_and_lockfree", allOk, buf});
  }

  // =========================================================================
  // 2. Host Lifecycle & Full Audio Configuration Matrix
  // =========================================================================
  {
    const double rates[] = {1000.0, 1234.5678, 8000.0, 44100.0, 48000.0, 88200.0, 96000.0, 176400.0, 192000.0};
    const uint32_t blocks[] = {1, 7, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096};
    bool ok = true;
    uint32_t configsTested = 0;

    const clap_plugin_t* plug = factory->create_plugin(factory, &host, desc->id);
    ok = ok && plug && plug->init(plug);

    // Invalid activate guards
    if (ok) {
      if (plug->activate(plug, 999.0, 1, 128) || plug->activate(plug, 0.0, 1, 128) || plug->activate(plug, -48000.0, 1, 128) ||
          plug->activate(plug, std::numeric_limits<double>::quiet_NaN(), 1, 128) ||
          plug->activate(plug, 1e9, 1, 128) || plug->activate(plug, 48000.0, 0, 128) ||
          plug->activate(plug, 48000.0, 256, 128)) {
        ok = false;
      }
    }

    EventList emptyEv;
    clap_input_events_t inEv{&emptyEv, evSize, evGet};
    clap_output_events_t outEv{nullptr, evTryPush};

    // Sample rates x block sizes matrix
    for (double fs : rates) {
      for (uint32_t bs : blocks) {
        if (!ok) break;
        if (!plug->activate(plug, fs, 1, bs) || !plug->start_processing(plug)) {
          ok = false;
          break;
        }
        // Zero-frame process call must safely return CONTINUE
        {
          double zL[1] = {0.0}, zR[1] = {0.0};
          double* pIn[2] = {zL, zR};
          double* pOut[2] = {zL, zR};
          clap_audio_buffer_t bIn{nullptr, pIn, 2, 0, 0};
          clap_audio_buffer_t bOut{nullptr, pOut, 2, 0, 0};
          clap_process_t zp{};
          zp.frames_count = 0;
          zp.audio_inputs = &bIn;
          zp.audio_outputs = &bOut;
          zp.audio_inputs_count = 1;
          zp.audio_outputs_count = 1;
          zp.in_events = &inEv;
          zp.out_events = &outEv;
          if (plug->process(plug, &zp) != CLAP_PROCESS_CONTINUE) ok = false;
        }
        // Stereo f32 separate + stereo f64 in-place
        std::vector<float> fInL(bs), fInR(bs), fOutL(bs), fOutR(bs);
        std::vector<double> dL(bs), dR(bs);
        for (uint32_t i = 0; i < bs; ++i) {
          const double s = 0.4 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * i / fs);
          fInL[i] = static_cast<float>(s);
          fInR[i] = static_cast<float>(-s);
          dL[i] = s;
          dR[i] = -s;
        }
        float* fInP[2] = {fInL.data(), fInR.data()};
        float* fOutP[2] = {fOutL.data(), fOutR.data()};
        clap_audio_buffer_t fInB{fInP, nullptr, 2, 0, 0};
        clap_audio_buffer_t fOutB{fOutP, nullptr, 2, 0, 0};
        clap_process_t fp{};
        fp.frames_count = bs;
        fp.audio_inputs = &fInB;
        fp.audio_outputs = &fOutB;
        fp.audio_inputs_count = 1;
        fp.audio_outputs_count = 1;
        fp.in_events = &inEv;
        fp.out_events = &outEv;
        if (plug->process(plug, &fp) != CLAP_PROCESS_CONTINUE) ok = false;
        for (uint32_t i = 0; i < bs; ++i) {
          if (!std::isfinite(fOutL[i]) || !std::isfinite(fOutR[i])) ok = false;
        }

        double* dP[2] = {dL.data(), dR.data()};
        clap_audio_buffer_t dB{nullptr, dP, 2, 0, 0};
        clap_process_t dp{};
        dp.frames_count = bs;
        dp.audio_inputs = &dB;
        dp.audio_outputs = &dB;
        dp.audio_inputs_count = 1;
        dp.audio_outputs_count = 1;
        dp.in_events = &inEv;
        dp.out_events = &outEv;
        if (plug->process(plug, &dp) != CLAP_PROCESS_CONTINUE) ok = false;
        for (uint32_t i = 0; i < bs; ++i) {
          if (!std::isfinite(dL[i]) || !std::isfinite(dR[i])) ok = false;
        }

        plug->stop_processing(plug);
        plug->deactivate(plug);
        ++configsTested;
      }
    }

    // Variable block lengths + mono (1ch) + extra output channels (4ch zeroed)
    if (ok && plug->activate(plug, 48000.0, 1, 512) && plug->start_processing(plug)) {
      const uint32_t varBlocks[] = {1, 13, 64, 7, 512, 3, 128, 17, 255, 2};
      for (uint32_t bs : varBlocks) {
        std::vector<float> mIn(bs, 0.25f), mOut(bs, 0.0f);
        float* mInP[1] = {mIn.data()};
        float* mOutP[1] = {mOut.data()};
        clap_audio_buffer_t inB{mInP, nullptr, 1, 0, 0};
        clap_audio_buffer_t outB{mOutP, nullptr, 1, 0, 0};
        clap_process_t mp{};
        mp.frames_count = bs;
        mp.audio_inputs = &inB;
        mp.audio_outputs = &outB;
        mp.audio_inputs_count = 1;
        mp.audio_outputs_count = 1;
        mp.in_events = &inEv;
        mp.out_events = &outEv;
        if (plug->process(plug, &mp) != CLAP_PROCESS_CONTINUE) ok = false;
        for (uint32_t i = 0; i < bs; ++i) {
          if (!std::isfinite(mOut[i])) ok = false;
        }
      }
      // 4-channel output: channels 2 & 3 must be zeroed (never left with garbage)
      std::vector<float> c0(64, 0.2f), c1(64, 0.2f), c2(64, 99.0f), c3(64, -77.0f);
      float* inP2[2] = {c0.data(), c1.data()};
      float* outP4[4] = {c0.data(), c1.data(), c2.data(), c3.data()};
      clap_audio_buffer_t inB2{inP2, nullptr, 2, 0, 0};
      clap_audio_buffer_t outB4{outP4, nullptr, 4, 0, 0};
      clap_process_t p4{};
      p4.frames_count = 64;
      p4.audio_inputs = &inB2;
      p4.audio_outputs = &outB4;
      p4.audio_inputs_count = 1;
      p4.audio_outputs_count = 1;
      p4.in_events = &inEv;
      p4.out_events = &outEv;
      if (plug->process(plug, &p4) != CLAP_PROCESS_CONTINUE) ok = false;
      for (uint32_t i = 0; i < 64; ++i) {
        if (c2[i] != 0.0f || c3[i] != 0.0f) ok = false;
      }
      plug->stop_processing(plug);
      plug->deactivate(plug);
    } else {
      ok = false;
    }

    // Long silence (10 seconds @ 48 kHz = 480,000 samples)
    double silenceMaxPeak = 0.0;
    if (ok && plug->activate(plug, 48000.0, 1, 512) && plug->start_processing(plug)) {
      plug->reset(plug);
      std::vector<double> zInL(512, 0.0), zInR(512, 0.0), zOutL(512, 0.0), zOutR(512, 0.0);
      double* inP[2] = {zInL.data(), zInR.data()};
      double* outP[2] = {zOutL.data(), zOutR.data()};
      clap_audio_buffer_t inB{nullptr, inP, 2, 0, 0};
      clap_audio_buffer_t outB{nullptr, outP, 2, 0, 0};
      clap_process_t sp{};
      sp.frames_count = 512;
      sp.audio_inputs = &inB;
      sp.audio_outputs = &outB;
      sp.audio_inputs_count = 1;
      sp.audio_outputs_count = 1;
      sp.in_events = &inEv;
      sp.out_events = &outEv;
      for (uint32_t blk = 0; blk < 938; ++blk) { // 480,256 samples > 10s
        if (plug->process(plug, &sp) != CLAP_PROCESS_CONTINUE) {
          ok = false;
          break;
        }
        for (uint32_t i = 0; i < 512; ++i) {
          if (!std::isfinite(zOutL[i]) || !std::isfinite(zOutR[i])) ok = false;
          const double p = std::max(std::fabs(zOutL[i]), std::fabs(zOutR[i]));
          if (p > silenceMaxPeak) silenceMaxPeak = p;
        }
      }
      plug->stop_processing(plug);
      plug->deactivate(plug);
      if (silenceMaxPeak > 1e-12) ok = false;
    } else {
      ok = false;
    }

    // Repeated activate/deactivate (20x) + repeated GUI open/close (20x)
    const auto* extGui =
        static_cast<const clap_plugin_gui_t*>(plug->get_extension(plug, CLAP_EXT_GUI));
    const char* prefApi = nullptr;
    bool floating = true;
    if (!extGui || !extGui->get_preferred_api(plug, &prefApi, &floating)) ok = false;
    for (int r = 0; ok && r < 20; ++r) {
      if (!plug->activate(plug, (r % 2 == 0) ? 48000.0 : 96000.0, 1, 256)) ok = false;
      if (!extGui->create(plug, prefApi, false) || !extGui->show(plug) || !extGui->hide(plug)) {
        ok = false;
      }
      extGui->destroy(plug);
      plug->deactivate(plug);
    }
    if (plug) plug->destroy(plug);

    // Repeated create/destroy (20x)
    for (int r = 0; ok && r < 20; ++r) {
      const clap_plugin_t* p = factory->create_plugin(factory, &host, desc->id);
      if (!p || !p->init(p)) ok = false;
      if (p) p->destroy(p);
    }

    // 16 independent concurrent instances with distinct parameters -> zero cross-talk
    constexpr int kInstCount = 16;
    std::vector<const clap_plugin_t*> insts(kInstCount, nullptr);
    for (int k = 0; ok && k < kInstCount; ++k) {
      insts[k] = factory->create_plugin(factory, &host, desc->id);
      if (!insts[k] || !insts[k]->init(insts[k]) ||
          !insts[k]->activate(insts[k], 48000.0, 1, 128) ||
          !insts[k]->start_processing(insts[k])) {
        ok = false;
      }
    }
    if (ok) {
      std::vector<double> refIn(128);
      for (uint32_t i = 0; i < 128; ++i) {
        refIn[i] = 0.45 * std::sin(2.0 * wdf_phase90::kPi * 520.0 * i / 48000.0);
      }
      std::vector<std::vector<double>> outputs(kInstCount, std::vector<double>(128, 0.0));
      for (int k = 0; k < kInstCount; ++k) {
        EventList ev;
        ev.events.push_back(makeParamEvent(0, 0, 0.5 + 0.5 * k)); // distinct speed per instance
        ev.events.push_back(makeParamEvent(0, 8, (k % 2 == 0) ? 0.0 : 0.45));
        clap_input_events_t ie{&ev, evSize, evGet};
        std::vector<double> outR(128, 0.0);
        double* inP[2] = {refIn.data(), refIn.data()};
        double* outP[2] = {outputs[k].data(), outR.data()};
        clap_audio_buffer_t inB{nullptr, inP, 2, 0, 0};
        clap_audio_buffer_t outB{nullptr, outP, 2, 0, 0};
        clap_process_t pr{};
        pr.frames_count = 128;
        pr.audio_inputs = &inB;
        pr.audio_outputs = &outB;
        pr.audio_inputs_count = 1;
        pr.audio_outputs_count = 1;
        pr.in_events = &ie;
        pr.out_events = &outEv;
        if (insts[k]->process(insts[k], &pr) != CLAP_PROCESS_CONTINUE) ok = false;
      }
      // Verify instance 0 matches standalone reference identically
      MXRPhase90WdfCore refCore;
      refCore.prepareChecked(48000.0);
      refCore.setParameterChecked(0, 0.5);
      refCore.setParameterChecked(8, 0.0);
      for (uint32_t i = 0; i < 128; ++i) {
        if (std::fabs(outputs[0][i] - refCore.processSample(refIn[i])) > 1e-12) ok = false;
      }
      // Verify instance 0 != instance 7
      double diff = 0.0;
      for (uint32_t i = 0; i < 128; ++i) diff += std::fabs(outputs[0][i] - outputs[7][i]);
      if (diff < 1e-4) ok = false;
    }
    for (int k = 0; k < kInstCount; ++k) {
      if (insts[k]) {
        insts[k]->stop_processing(insts[k]);
        insts[k]->deactivate(insts[k]);
        insts[k]->destroy(insts[k]);
      }
    }

    char buf[220];
    std::snprintf(buf, sizeof(buf),
                  "matrix=%u(9rates x 11blocks)+var+0f+mono+4ch+10sSilence(%.1e)+20xCycles+16inst",
                  configsTested, silenceMaxPeak);
    checks.push_back({"lifecycle_and_audio_matrix", ok, buf});
  }

  // =========================================================================
  // 3. Automation, Signal Variety & Click/Pop Quantitative Suite
  // =========================================================================
  {
    const double fs = 48000.0;
    const uint32_t bs = 128;
    const clap_plugin_t* plug = factory->create_plugin(factory, &host, desc->id);
    const auto* extState =
        plug ? static_cast<const clap_plugin_state_t*>(plug->get_extension(plug, CLAP_EXT_STATE))
             : nullptr;
    bool ok = plug && plug->init(plug) && plug->activate(plug, fs, 1, bs) &&
              plug->start_processing(plug);
    clap_output_events_t outEv{nullptr, evTryPush};
    EventList emptyEv;
    clap_input_events_t inEmpty{&emptyEv, evSize, evGet};

    auto trackStats = [&](const std::vector<double>& l, const std::vector<double>& r) {
      double sumL = 0.0, sumR = 0.0;
      for (size_t i = 0; i < l.size(); ++i) {
        if (!std::isfinite(l[i]) || !std::isfinite(r[i])) {
          ++autoMetrics.nonFiniteCount;
        } else {
          autoMetrics.maxPeak = std::max(autoMetrics.maxPeak, std::max(std::fabs(l[i]), std::fabs(r[i])));
          sumL += l[i];
          sumR += r[i];
        }
      }
      const double dc = std::max(std::fabs(sumL), std::fabs(sumR)) / static_cast<double>(l.size());
      if (dc > autoMetrics.maxDcOffset) autoMetrics.maxDcOffset = dc;
    };

    // 3a. Bypass click suppression measurement on 440 Hz sine (compare unsmoothed wet-dry step vs 5 ms ramp)
    if (ok) {
      plug->reset(plug);
      // Warm up 10 blocks so wet output has strong phase shift vs dry input
      std::vector<double> inL(bs), inR(bs), outL(bs), outR(bs);
      double lastWetL = 0.0;
      double lastDryL = 0.0;
      uint64_t sampleIdx = 0;
      for (int b = 0; b < 12; ++b) {
        for (uint32_t i = 0; i < bs; ++i) {
          const double s = 0.8 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * static_cast<double>(sampleIdx++) / fs);
          inL[i] = s;
          inR[i] = s;
        }
        double* inP[2] = {inL.data(), inR.data()};
        double* outP[2] = {outL.data(), outR.data()};
        clap_audio_buffer_t inB{nullptr, inP, 2, 0, 0};
        clap_audio_buffer_t outB{nullptr, outP, 2, 0, 0};
        clap_process_t pr{};
        pr.frames_count = bs;
        pr.audio_inputs = &inB;
        pr.audio_outputs = &outB;
        pr.audio_inputs_count = 1;
        pr.audio_outputs_count = 1;
        pr.in_events = &inEmpty;
        pr.out_events = &outEv;
        plug->process(plug, &pr);
        lastWetL = outL[bs - 1];
        lastDryL = inL[bs - 1];
      }
      // Compute what an unsmoothed hard bypass switch at the next sample would jump by:
      const double nextDry = 0.8 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * static_cast<double>(sampleIdx) / fs);
      const double normalSineSlope = std::fabs(nextDry - lastDryL);
      autoMetrics.bypassUnsmoothedStep = std::fabs(nextDry - lastWetL);

      // Now engage Bypass ON at sample 0 and measure max sample-to-sample delta across 4 blocks (10.7 ms)
      double prevOut = lastWetL;
      double maxExcessDelta = 0.0;
      for (int b = 0; b < 4; ++b) {
        for (uint32_t i = 0; i < bs; ++i) {
          const double s = 0.8 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * static_cast<double>(sampleIdx++) / fs);
          inL[i] = s;
          inR[i] = s;
        }
        EventList ev;
        if (b == 0) ev.events.push_back(makeParamEvent(0, 13, 1.0));
        clap_input_events_t ie{&ev, evSize, evGet};
        double* inP[2] = {inL.data(), inR.data()};
        double* outP[2] = {outL.data(), outR.data()};
        clap_audio_buffer_t inB{nullptr, inP, 2, 0, 0};
        clap_audio_buffer_t outB{nullptr, outP, 2, 0, 0};
        clap_process_t pr{};
        pr.frames_count = bs;
        pr.audio_inputs = &inB;
        pr.audio_outputs = &outB;
        pr.audio_inputs_count = 1;
        pr.audio_outputs_count = 1;
        pr.in_events = &ie;
        pr.out_events = &outEv;
        plug->process(plug, &pr);
        trackStats(outL, outR);
        for (uint32_t i = 0; i < bs; ++i) {
          const double delta = std::fabs(outL[i] - prevOut);
          if (delta > maxExcessDelta) maxExcessDelta = delta;
          prevOut = outL[i];
        }
      }
      autoMetrics.bypassSmoothedMaxDelta = maxExcessDelta;
      // Compare excess step over normal 440Hz sine max slope (~0.046)
      const double excessSmooth = std::max(1e-6, maxExcessDelta - normalSineSlope);
      const double excessHard = std::max(1e-6, autoMetrics.bypassUnsmoothedStep - normalSineSlope);
      autoMetrics.bypassSuppressionDb = 20.0 * std::log10(excessHard / excessSmooth);

      // 3b. Long 5-second bypass (240,000 samples) followed by smooth reactivation
      for (uint32_t b = 0; b < 1875; ++b) {
        for (uint32_t i = 0; i < bs; ++i) {
          const double s = 0.5 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * static_cast<double>(sampleIdx++) / fs);
          inL[i] = s;
          inR[i] = s;
        }
        double* inP[2] = {inL.data(), inR.data()};
        double* outP[2] = {outL.data(), outR.data()};
        clap_audio_buffer_t inB{nullptr, inP, 2, 0, 0};
        clap_audio_buffer_t outB{nullptr, outP, 2, 0, 0};
        clap_process_t pr{};
        pr.frames_count = bs;
        pr.audio_inputs = &inB;
        pr.audio_outputs = &outB;
        pr.audio_inputs_count = 1;
        pr.audio_outputs_count = 1;
        pr.in_events = &inEmpty;
        pr.out_events = &outEv;
        plug->process(plug, &pr);
      }
      prevOut = outL[bs - 1];
      for (int b = 0; b < 4; ++b) {
        for (uint32_t i = 0; i < bs; ++i) {
          const double s = 0.5 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * static_cast<double>(sampleIdx++) / fs);
          inL[i] = s;
          inR[i] = s;
        }
        EventList ev;
        if (b == 0) ev.events.push_back(makeParamEvent(0, 13, 0.0)); // Bypass OFF
        clap_input_events_t ie{&ev, evSize, evGet};
        double* inP[2] = {inL.data(), inR.data()};
        double* outP[2] = {outL.data(), outR.data()};
        clap_audio_buffer_t inB{nullptr, inP, 2, 0, 0};
        clap_audio_buffer_t outB{nullptr, outP, 2, 0, 0};
        clap_process_t pr{};
        pr.frames_count = bs;
        pr.audio_inputs = &inB;
        pr.audio_outputs = &outB;
        pr.audio_inputs_count = 1;
        pr.audio_outputs_count = 1;
        pr.in_events = &ie;
        pr.out_events = &outEv;
        plug->process(plug, &pr);
        trackStats(outL, outR);
        for (uint32_t i = 0; i < bs; ++i) {
          const double d = std::fabs(outL[i] - prevOut);
          if (d > autoMetrics.longBypassReactivateMaxDelta) autoMetrics.longBypassReactivateMaxDelta = d;
          prevOut = outL[i];
        }
      }

      // 3c. Rapid Mix 1.0 -> 0.0 -> 1.0 jump on sustained chord (after 2 warmup blocks of chord)
      double prevMixOut = 0.0;
      for (int b = -2; b < 8; ++b) {
        for (uint32_t i = 0; i < bs; ++i) {
          const double t = static_cast<double>(sampleIdx++) / fs;
          const double chord = 0.15 * (std::sin(2.0 * wdf_phase90::kPi * 261.63 * t) +
                                       std::sin(2.0 * wdf_phase90::kPi * 329.63 * t) +
                                       std::sin(2.0 * wdf_phase90::kPi * 392.00 * t) +
                                       std::sin(2.0 * wdf_phase90::kPi * 493.88 * t));
          inL[i] = chord;
          inR[i] = chord;
        }
        EventList ev;
        if (b == 0) ev.events.push_back(makeParamEvent(17, 11, 0.0));
        if (b == 4) ev.events.push_back(makeParamEvent(53, 11, 1.0));
        clap_input_events_t ie{&ev, evSize, evGet};
        double* inP[2] = {inL.data(), inR.data()};
        double* outP[2] = {outL.data(), outR.data()};
        clap_audio_buffer_t inB{nullptr, inP, 2, 0, 0};
        clap_audio_buffer_t outB{nullptr, outP, 2, 0, 0};
        clap_process_t pr{};
        pr.frames_count = bs;
        pr.audio_inputs = &inB;
        pr.audio_outputs = &outB;
        pr.audio_inputs_count = 1;
        pr.audio_outputs_count = 1;
        pr.in_events = &ie;
        pr.out_events = &outEv;
        plug->process(plug, &pr);
        trackStats(outL, outR);
        if (b < 0) {
          prevMixOut = outL[bs - 1];
        } else {
          for (uint32_t i = 0; i < bs; ++i) {
            const double d = std::fabs(outL[i] - prevMixOut);
            if (d > autoMetrics.mixJumpMaxDelta) autoMetrics.mixJumpMaxDelta = d;
            prevMixOut = outL[i];
          }
        }
      }

      // 3d. Diverse signal suite (impulse, broadband noise, plucked guitar, transients) +
      //     rapid simultaneous multi-param automation + all 10 factory presets + live state load
      MemoryStream savedSnap;
      clap_ostream_t os{&savedSnap, memWrite};
      if (!extState || !extState->save(plug, &os)) ok = false;

      uint64_t rng = 0xD04A0600ULL;
      for (int sig = 0; sig < 4; ++sig) {
        for (int b = 0; b < 20; ++b) {
          for (uint32_t i = 0; i < bs; ++i) {
            const uint64_t g = static_cast<uint64_t>(b) * bs + i;
            double s = 0.0;
            if (sig == 0) { // Unit impulse train
              s = (g % 512 == 0) ? 0.9 : 0.0;
            } else if (sig == 1) { // Broadband noise
              s = 0.35 * randUniform(rng);
            } else if (sig == 2) { // Plucked guitar-like harmonic burst
              const double t = static_cast<double>(g) / fs;
              const double env = std::exp(-t * 6.0);
              s = 0.3 * env *
                  (std::sin(2.0 * wdf_phase90::kPi * 196.0 * t) +
                   0.6 * std::sin(2.0 * wdf_phase90::kPi * 392.0 * t) +
                   0.35 * std::sin(2.0 * wdf_phase90::kPi * 588.0 * t) +
                   0.2 * std::sin(2.0 * wdf_phase90::kPi * 784.0 * t));
            } else { // Transient bursts
              s = ((g % 256) < 8) ? (0.8 * std::sin(2.0 * wdf_phase90::kPi * 1800.0 * static_cast<double>(g) / fs)) : 0.0;
            }
            inL[i] = s;
            inR[i] = (sig == 1) ? (0.35 * randUniform(rng)) : s;
          }
          EventList ev;
          const auto& prst = wdf_phase90_gui::kFactoryPresets[static_cast<uint32_t>(b) % wdf_phase90_gui::kFactoryPresetCount];
          ev.events.push_back(makeParamEvent(0, 0, prst.speedHz));
          ev.events.push_back(makeParamEvent(11, 1, prst.profile));
          ev.events.push_back(makeParamEvent(23, 2, prst.jfetModel));
          ev.events.push_back(makeParamEvent(31, 3, prst.lfoOffsetV));
          ev.events.push_back(makeParamEvent(47, 4, prst.lfoDepthV));
          ev.events.push_back(makeParamEvent(59, 7, prst.stages));
          ev.events.push_back(makeParamEvent(71, 8, prst.feedback));
          ev.events.push_back(makeParamEvent(89, 11, prst.mix));
          ev.events.push_back(makeParamEvent(107, 12, prst.stereoPhaseDeg));
          clap_input_events_t ie{&ev, evSize, evGet};

          // Also exercise active state load mid-stream on block 10
          if (b == 10 && sig == 2) {
            savedSnap.readPos = 0;
            clap_istream_t is{&savedSnap, memRead};
            if (!extState->load(plug, &is)) ok = false;
          }

          double* inP[2] = {inL.data(), inR.data()};
          double* outP[2] = {outL.data(), outR.data()};
          clap_audio_buffer_t inB{nullptr, inP, 2, 0, 0};
          clap_audio_buffer_t outB{nullptr, outP, 2, 0, 0};
          clap_process_t pr{};
          pr.frames_count = bs;
          pr.audio_inputs = &inB;
          pr.audio_outputs = &outB;
          pr.audio_inputs_count = 1;
          pr.audio_outputs_count = 1;
          pr.in_events = &ie;
          pr.out_events = &outEv;
          if (plug->process(plug, &pr) != CLAP_PROCESS_CONTINUE) ok = false;
          trackStats(outL, outR);
          for (uint32_t i = 0; i < bs; ++i) {
            autoMetrics.presetSweepMaxPeak = std::max(
                autoMetrics.presetSweepMaxPeak, std::max(std::fabs(outL[i]), std::fabs(outR[i])));
          }
        }
      }

      plug->stop_processing(plug);
      plug->deactivate(plug);
    }
    if (plug) plug->destroy(plug);

    const bool clickOk = autoMetrics.nonFiniteCount == 0 && autoMetrics.maxPeak < 4.0 &&
                         autoMetrics.bypassSmoothedMaxDelta < 0.08 &&
                         autoMetrics.longBypassReactivateMaxDelta < 0.08 &&
                         autoMetrics.mixJumpMaxDelta < 0.08 &&
                         autoMetrics.bypassSuppressionDb > 15.0;
    const bool allOk = ok && clickOk;
    char buf[240];
    std::snprintf(buf, sizeof(buf),
                  "nonFinite=%llu maxPeak=%.3f bypassStep=%.3f->%.4f(%.1fdB) longByp=%.4f mixJump=%.4f",
                  static_cast<unsigned long long>(autoMetrics.nonFiniteCount), autoMetrics.maxPeak,
                  autoMetrics.bypassUnsmoothedStep, autoMetrics.bypassSmoothedMaxDelta,
                  autoMetrics.bypassSuppressionDb, autoMetrics.longBypassReactivateMaxDelta,
                  autoMetrics.mixJumpMaxDelta);
    checks.push_back({"automation_and_click_prevention", allOk, buf});
  }

  // =========================================================================
  // 4. State Persistence, Backward Compatibility & Malformed-State Fuzzing
  // =========================================================================
  {
    const clap_plugin_t* plug = factory->create_plugin(factory, &host, desc->id);
    bool ok = plug && plug->init(plug);
    const auto* extState =
        ok ? static_cast<const clap_plugin_state_t*>(plug->get_extension(plug, CLAP_EXT_STATE))
           : nullptr;
    const auto* extParams =
        ok ? static_cast<const clap_plugin_params_t*>(plug->get_extension(plug, CLAP_EXT_PARAMS))
           : nullptr;
    ok = ok && extState && extParams;

    // 4a. Exact v0.4.3/v0.5.1 "WP90" v1 binary fixture (124 bytes)
    if (ok) {
      MemoryStream v1;
      v1.bytes.insert(v1.bytes.end(), {'W', 'P', '9', '0'});
      appendBytes<uint32_t>(v1.bytes, 1u);
      appendBytes<uint32_t>(v1.bytes, 14u);
      const double fixtureVals[14] = {
          3.75, 1.0, 1.0, 3.35, 0.22, 0.72, 1.0, 4.0, 0.42, 0.03, 1.0, 0.75, 90.0, 1.0};
      for (double v : fixtureVals) appendBytes<double>(v1.bytes, v);

      v1.maxChunk = 1; // Exercise 1-byte chunked readAll()
      clap_istream_t is{&v1, memRead};
      if (!extState->load(plug, &is)) ok = false;
      double got[14];
      readAllParams(plug, extParams, got);
      if (!paramsEqual(got, fixtureVals)) ok = false;

      // Save with 1-byte chunked writeAll() and verify byte-for-byte identical 124-byte stream
      MemoryStream saved;
      saved.maxChunk = 1;
      clap_ostream_t os{&saved, memWrite};
      if (!extState->save(plug, &os) || saved.bytes != v1.bytes) ok = false;
    }

    // 4b. 50 repeated save/load cycles across presets & custom states
    if (ok) {
      for (int cycle = 0; cycle < 50 && ok; ++cycle) {
        const auto& pr = wdf_phase90_gui::kFactoryPresets[static_cast<uint32_t>(cycle) % wdf_phase90_gui::kFactoryPresetCount];
        EventList ev;
        ev.events.push_back(makeParamEvent(0, 0, pr.speedHz));
        ev.events.push_back(makeParamEvent(0, 1, pr.profile));
        ev.events.push_back(makeParamEvent(0, 2, pr.jfetModel));
        ev.events.push_back(makeParamEvent(0, 3, pr.lfoOffsetV));
        ev.events.push_back(makeParamEvent(0, 4, pr.lfoDepthV));
        ev.events.push_back(makeParamEvent(0, 5, pr.lfoDuty));
        ev.events.push_back(makeParamEvent(0, 6, pr.lfoShape));
        ev.events.push_back(makeParamEvent(0, 7, pr.stages));
        ev.events.push_back(makeParamEvent(0, 8, pr.feedback));
        ev.events.push_back(makeParamEvent(0, 9, pr.jfetSpread));
        ev.events.push_back(makeParamEvent(0, 10, pr.analogWarmth));
        ev.events.push_back(makeParamEvent(0, 11, pr.mix));
        ev.events.push_back(makeParamEvent(0, 12, pr.stereoPhaseDeg));
        ev.events.push_back(makeParamEvent(0, 13, (cycle % 3 == 0) ? 1.0 : 0.0));
        clap_input_events_t ie{&ev, evSize, evGet};
        clap_output_events_t oe{nullptr, evTryPush};
        extParams->flush(plug, &ie, &oe);

        double before[14];
        readAllParams(plug, extParams, before);
        MemoryStream ms;
        clap_ostream_t os{&ms, memWrite};
        if (!extState->save(plug, &os)) ok = false;
        clap_istream_t is{&ms, memRead};
        if (!extState->load(plug, &is)) ok = false;
        double after[14];
        readAllParams(plug, extParams, after);
        if (!paramsEqual(before, after)) ok = false;
      }
    }

    // 4c. Malformed streams must fail cleanly with ZERO partial mutation
    uint32_t malformedRejected = 0;
    if (ok) {
      double baseline[14];
      readAllParams(plug, extParams, baseline);

      auto expectReject = [&](const std::vector<uint8_t>& badBytes, bool failRead = false) {
        MemoryStream ms;
        ms.bytes = badBytes;
        ms.failRead = failRead;
        clap_istream_t is{&ms, memRead};
        if (extState->load(plug, &is)) {
          ok = false;
          return;
        }
        double after[14];
        readAllParams(plug, extParams, after);
        if (!paramsEqual(baseline, after)) {
          ok = false;
          return;
        }
        ++malformedRejected;
      };

      expectReject({});                                              // 1. empty
      expectReject({'W', 'P', '9'});                                 // 2. truncated magic
      expectReject({'W', 'P', '9', '0', 1, 0, 0, 0});                // 3. truncated header
      expectReject({'X', 'X', 'X', 'X', 1, 0, 0, 0, 14, 0, 0, 0});   // 4. wrong magic
      expectReject({'W', 'P', '9', '0', 0, 0, 0, 0, 14, 0, 0, 0});   // 5. version 0
      expectReject({'W', 'P', '9', '0', 2, 0, 0, 0, 14, 0, 0, 0});   // 6. version 2
      expectReject({'W', 'P', '9', '0', 1, 0, 0, 0, 0, 0, 0, 0});    // 7. count 0
      expectReject({'W', 'P', '9', '0', 1, 0, 0, 0, 15, 0, 0, 0});   // 8. count 15 > 14
      expectReject({'W', 'P', '9', '0', 1, 0, 0, 0, 0xFF, 0xFF, 0, 0}); // 9. huge count

      // 10. truncated payload (header says 14, only 5 doubles present)
      {
        std::vector<uint8_t> b = {'W', 'P', '9', '0'};
        appendBytes<uint32_t>(b, 1u);
        appendBytes<uint32_t>(b, 14u);
        for (int i = 0; i < 5; ++i) appendBytes<double>(b, 1.0);
        expectReject(b);
      }
      // 11-13. NaN, +Inf, -Inf at different parameter positions (must NOT partially mutate earlier params!)
      const double badVals[3] = {std::numeric_limits<double>::quiet_NaN(),
                                 std::numeric_limits<double>::infinity(),
                                 -std::numeric_limits<double>::infinity()};
      const int badPos[3] = {0, 7, 13};
      for (int k = 0; k < 3; ++k) {
        std::vector<uint8_t> b = {'W', 'P', '9', '0'};
        appendBytes<uint32_t>(b, 1u);
        appendBytes<uint32_t>(b, 14u);
        for (int i = 0; i < 14; ++i) {
          appendBytes<double>(b, (i == badPos[k]) ? badVals[k] : 1.0);
        }
        expectReject(b);
      }
      // 14. Read stream returns -1
      expectReject({'W', 'P', '9', '0'}, true);

      // 15. Write stream failure returns false cleanly
      {
        MemoryStream msFail;
        msFail.failWrite = true;
        clap_ostream_t osFail{&msFail, memWrite};
        if (extState->save(plug, &osFail)) ok = false;
        MemoryStream msZero;
        msZero.zeroWrite = true;
        clap_ostream_t osZero{&msZero, memWrite};
        if (extState->save(plug, &osZero)) ok = false;
        ++malformedRejected;
      }

      // 4d. Out-of-range finite values in valid v1 stream clamp cleanly to legal bounds
      {
        std::vector<uint8_t> oor = {'W', 'P', '9', '0'};
        appendBytes<uint32_t>(oor, 1u);
        appendBytes<uint32_t>(oor, 14u);
        const double extreme[14] = {999.0, -5.0, 42.0, -10.0, 50.0, -3.0, 99.0,
                                    999.0, 5.0,  2.0,  -9.0,  5.0,  720.0, 9.0};
        for (double v : extreme) appendBytes<double>(oor, v);
        MemoryStream ms;
        ms.bytes = oor;
        clap_istream_t is{&ms, memRead};
        if (!extState->load(plug, &is)) ok = false;
        double clamped[14];
        readAllParams(plug, extParams, clamped);
        if (std::fabs(clamped[0] - 20.0) > 1e-12 || std::fabs(clamped[1] - 0.0) > 1e-12 ||
            std::fabs(clamped[7] - 4.0) > 1e-12 || std::fabs(clamped[11] - 1.0) > 1e-12 ||
            std::fabs(clamped[12] - 180.0) > 1e-12 || std::fabs(clamped[13] - 1.0) > 1e-12) {
          ok = false;
        }
      }
    }

    if (plug) plug->destroy(plug);
    char buf[180];
    std::snprintf(buf, sizeof(buf),
                  "v1Fixture124B+1ByteChunkedIO+50xRoundTrip+%uMalformedZeroMutation+ClampOK",
                  malformedRejected);
    checks.push_back({"state_persistence_and_fuzz", ok, buf});
  }

  // =========================================================================
  // 5. Multithreaded Audio + Main Thread Concurrency Stress (TSan/ASan/UBSan)
  // =========================================================================
  {
    const clap_plugin_t* plug = factory->create_plugin(factory, &host, desc->id);
    bool ok = plug && plug->init(plug);
    const auto* extState =
        ok ? static_cast<const clap_plugin_state_t*>(plug->get_extension(plug, CLAP_EXT_STATE))
           : nullptr;
    const auto* extParams =
        ok ? static_cast<const clap_plugin_params_t*>(plug->get_extension(plug, CLAP_EXT_PARAMS))
           : nullptr;
    const auto* extGui =
        ok ? static_cast<const clap_plugin_gui_t*>(plug->get_extension(plug, CLAP_EXT_GUI))
           : nullptr;
    const char* prefApi = nullptr;
    bool prefFloat = true;
    ok = ok && extState && extParams && extGui &&
         extGui->get_preferred_api(plug, &prefApi, &prefFloat) &&
         plug->activate(plug, 48000.0, 1, 128) && plug->start_processing(plug);

    std::atomic<bool> stopFlag{false};
    std::atomic<bool> audioOk{true};
    std::atomic<uint64_t> blocksProcessed{0};

    if (ok) {
      // Capture a valid snapshot to load repeatedly from main thread during live audio
      MemoryStream snap;
      clap_ostream_t os{&snap, memWrite};
      extState->save(plug, &os);

      std::thread audioThread([&]() {
        std::vector<float> inL(128), inR(128), outL(128), outR(128);
        for (uint32_t i = 0; i < 128; ++i) {
          inL[i] = static_cast<float>(0.35 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * i / 48000.0));
          inR[i] = static_cast<float>(0.35 * std::cos(2.0 * wdf_phase90::kPi * 660.0 * i / 48000.0));
        }
        float* inP[2] = {inL.data(), inR.data()};
        float* outP[2] = {outL.data(), outR.data()};
        clap_audio_buffer_t inB{inP, nullptr, 2, 0, 0};
        clap_audio_buffer_t outB{outP, nullptr, 2, 0, 0};
        clap_output_events_t oe{nullptr, evTryPush};

        uint32_t iter = 0;
        while (!stopFlag.load(std::memory_order_acquire) || iter < 300) {
          EventList ev;
          if ((iter & 7u) == 0u) {
            ev.events.push_back(makeParamEvent(16, 0, 0.5 + static_cast<double>(iter % 9)));
            ev.events.push_back(makeParamEvent(64, 11, (iter % 16 < 8) ? 1.0 : 0.5));
          }
          clap_input_events_t ie{&ev, evSize, evGet};
          clap_process_t pr{};
          pr.frames_count = 128;
          pr.audio_inputs = &inB;
          pr.audio_outputs = &outB;
          pr.audio_inputs_count = 1;
          pr.audio_outputs_count = 1;
          pr.in_events = &ie;
          pr.out_events = &oe;
          if (plug->process(plug, &pr) != CLAP_PROCESS_CONTINUE) {
            audioOk.store(false, std::memory_order_release);
            break;
          }
          for (uint32_t i = 0; i < 128; ++i) {
            if (!std::isfinite(outL[i]) || !std::isfinite(outR[i])) {
              audioOk.store(false, std::memory_order_release);
            }
          }
          blocksProcessed.fetch_add(1, std::memory_order_relaxed);
          ++iter;
          if (iter >= 600) break;
        }
      });

      // Main thread concurrently inspects params, saves/loads state, invokes on_main_thread,
      // and opens/shows/hides/destroys the GUI while audio is running.
      for (int m = 0; m < 40; ++m) {
        double v = 0.0;
        char txt[64] = {};
        for (uint32_t pid = 0; pid < 14; ++pid) {
          extParams->get_value(plug, pid, &v);
          extParams->value_to_text(plug, pid, v, txt, sizeof(txt));
        }
        MemoryStream tmpOut;
        clap_ostream_t tmpOs{&tmpOut, memWrite};
        if (!extState->save(plug, &tmpOs)) ok = false;

        if ((m % 5) == 0) {
          MemoryStream loadCopy;
          loadCopy.bytes = snap.bytes;
          clap_istream_t is{&loadCopy, memRead};
          if (!extState->load(plug, &is)) ok = false;
        }
        plug->on_main_thread(plug);
        if ((m % 8) == 0) {
          if (extGui->create(plug, prefApi, false)) {
            extGui->show(plug);
            extGui->hide(plug);
            extGui->destroy(plug);
          } else {
            ok = false;
          }
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
      }

      stopFlag.store(true, std::memory_order_release);
      audioThread.join();

      plug->stop_processing(plug);
      plug->deactivate(plug);
    }
    if (plug) plug->destroy(plug);

    const bool allOk = ok && audioOk.load() && blocksProcessed.load() >= 300;
    char buf[160];
    std::snprintf(buf, sizeof(buf), "audioBlocks=%llu concurrentMainOps=40 audioFinite=%d",
                  static_cast<unsigned long long>(blocksProcessed.load()), audioOk.load() ? 1 : 0);
    checks.push_back({"multithreaded_rt_concurrency", allOk, buf});
  }

  bool allPassed = true;
  for (const auto& c : checks) {
    if (!c.passed) allPassed = false;
  }

  if (jsonMode) {
    std::printf("{\n");
    std::printf("  \"pluginId\": \"%s\",\n", desc->id);
    std::printf("  \"pluginName\": \"%s\",\n", desc->name);
    std::printf("  \"pluginVersion\": \"%s\",\n", desc->version ? desc->version : "");
    std::printf("  \"status\": \"%s\",\n", allPassed ? "PASS" : "FAIL");
    std::printf("  \"automationMetrics\": {\n");
    std::printf("    \"nonFiniteCount\": %llu,\n",
                static_cast<unsigned long long>(autoMetrics.nonFiniteCount));
    std::printf("    \"maxPeak\": %.6f,\n", autoMetrics.maxPeak);
    std::printf("    \"maxDcOffset\": %.6e,\n", autoMetrics.maxDcOffset);
    std::printf("    \"bypassUnsmoothedStep\": %.6f,\n", autoMetrics.bypassUnsmoothedStep);
    std::printf("    \"bypassSmoothedMaxDelta\": %.6f,\n", autoMetrics.bypassSmoothedMaxDelta);
    std::printf("    \"bypassSuppressionDb\": %.2f,\n", autoMetrics.bypassSuppressionDb);
    std::printf("    \"longBypassReactivateMaxDelta\": %.6f,\n",
                autoMetrics.longBypassReactivateMaxDelta);
    std::printf("    \"mixJumpMaxDelta\": %.6f,\n", autoMetrics.mixJumpMaxDelta);
    std::printf("    \"presetSweepMaxPeak\": %.6f\n", autoMetrics.presetSweepMaxPeak);
    std::printf("  },\n");
    std::printf("  \"checks\": [\n");
    for (size_t i = 0; i < checks.size(); ++i) {
      std::printf("    {\"name\": \"%s\", \"status\": \"%s\", \"detail\": \"%s\"}%s\n",
                  checks[i].name.c_str(), checks[i].passed ? "PASS" : "FAIL",
                  checks[i].detail.c_str(), (i + 1 < checks.size()) ? "," : "");
    }
    std::printf("  ]\n");
    std::printf("}\n");
  } else {
    std::printf("=== M6 Desktop Plugin Stress & Hardening Suite (%s v%s) ===\n", desc->name,
                desc->version ? desc->version : "");
    for (const auto& c : checks) {
      std::printf("  [%s] %-36s | %s\n", c.passed ? "PASS" : "FAIL", c.name.c_str(),
                  c.detail.c_str());
    }
    std::printf("Status: %s\n", allPassed ? "PASS" : "FAIL");
  }

  entry->deinit();
  return allPassed ? 0 : 10;
}
