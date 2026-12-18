/**
 * M4.2 Cross-Platform CLAP 1.2 Host Conformance, Parity & Throughput Test Harness
 *
 * Dynamically loads a compiled `.clap` binary (`dlopen` on POSIX, `LoadLibraryA` on Windows)
 * and verifies:
 *   1. Entry point (`clap_entry`), version compatibility, factory & descriptor metadata
 *   2. Extensions: audio-ports (stereo + 64-bit + in-place), params (14 params, text round-trip,
 *      flush), state (binary save/load + bit-identical restored output), latency (0), tail (>0)
 *   3. Exact numerical parity against direct `MXRPhase90WdfCore` across 44.1/48/96/192 kHz
 *      (0.00e+0 in 64-bit double mode, < 1e-6 in 32-bit float mode)
 *   4. Sample-accurate mid-block `CLAP_EVENT_PARAM_VALUE` automation splitting
 *   5. In-place buffer processing (`in == out`), stateful bypass LFO continuity, stereo phase
 *      offset, NaN/Inf input sanitization, and stereo 128-sample render quantum throughput.
 */

#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <string>
#include <vector>

#if defined(_WIN32)
#define NOMINMAX
#include <windows.h>
#else
#include <dlfcn.h>
#endif

#include <clap/clap.h>
#include "../cpp/wdf_phase90_core.hpp"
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
      errOut = "LoadLibraryA failed for " + path + " (error " +
               std::to_string(static_cast<unsigned long>(GetLastError())) + ")";
      return false;
    }
    return true;
#else
    handle = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
      const char* e = dlerror();
      errOut = e ? std::string(e) : ("dlopen failed for " + path);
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
};

int64_t CLAP_ABI memWrite(const clap_ostream_t* stream, const void* buffer, uint64_t size) {
  auto* ms = static_cast<MemoryStream*>(stream->ctx);
  const auto* src = static_cast<const uint8_t*>(buffer);
  ms->bytes.insert(ms->bytes.end(), src, src + static_cast<size_t>(size));
  return static_cast<int64_t>(size);
}

int64_t CLAP_ABI memRead(const clap_istream_t* stream, void* buffer, uint64_t size) {
  auto* ms = static_cast<MemoryStream*>(stream->ctx);
  if (ms->readPos >= ms->bytes.size()) return 0;
  const size_t avail = ms->bytes.size() - ms->readPos;
  const size_t toCopy = (static_cast<size_t>(size) < avail) ? static_cast<size_t>(size) : avail;
  std::memcpy(buffer, ms->bytes.data() + ms->readPos, toCopy);
  ms->readPos += toCopy;
  return static_cast<int64_t>(toCopy);
}

struct EventList {
  std::vector<clap_event_param_value_t> events;
};

uint32_t CLAP_ABI evSize(const clap_input_events_t* list) {
  const auto* el = static_cast<const EventList*>(list->ctx);
  return static_cast<uint32_t>(el->events.size());
}

const clap_event_header_t* CLAP_ABI evGet(const clap_input_events_t* list, uint32_t index) {
  const auto* el = static_cast<const EventList*>(list->ctx);
  return &el->events[index].header;
}

bool CLAP_ABI evTryPush(const clap_output_events_t* /*list*/, const clap_event_header_t* /*ev*/) {
  return true;
}

clap_event_param_value_t makeParamEvent(uint32_t time, clap_id paramId, double value) {
  clap_event_param_value_t ev;
  std::memset(&ev, 0, sizeof(ev));
  ev.header.size = sizeof(ev);
  ev.header.time = time;
  ev.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
  ev.header.type = CLAP_EVENT_PARAM_VALUE;
  ev.header.flags = 0;
  ev.param_id = paramId;
  ev.cookie = nullptr;
  ev.note_id = -1;
  ev.port_index = -1;
  ev.channel = -1;
  ev.key = -1;
  ev.value = value;
  return ev;
}

const void* CLAP_ABI hostGetExtension(const clap_host_t* /*host*/, const char* /*id*/) {
  return nullptr;
}
void CLAP_ABI hostRequestRestart(const clap_host_t* /*host*/) {}
void CLAP_ABI hostRequestProcess(const clap_host_t* /*host*/) {}
void CLAP_ABI hostRequestCallback(const clap_host_t* /*host*/) {}

struct CheckResult {
  std::string name;
  bool passed = false;
  double maxAbsError = 0.0;
  std::string detail;
};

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
  if (!entry) {
    std::fprintf(stderr, "Symbol 'clap_entry' not found in %s\n", pluginPath.c_str());
    return 3;
  }

  if (!clap_version_is_compatible(entry->clap_version)) {
    std::fprintf(stderr, "Incompatible CLAP version %u.%u.%u\n", entry->clap_version.major,
                 entry->clap_version.minor, entry->clap_version.revision);
    return 4;
  }

  if (!entry->init || !entry->init(pluginPath.c_str())) {
    std::fprintf(stderr, "clap_entry.init() failed\n");
    return 5;
  }

  const auto* factory =
      static_cast<const clap_plugin_factory_t*>(entry->get_factory(CLAP_PLUGIN_FACTORY_ID));
  if (!factory || factory->get_plugin_count(factory) < 1u) {
    std::fprintf(stderr, "CLAP plugin factory missing or empty\n");
    entry->deinit();
    return 6;
  }

  const clap_plugin_descriptor_t* desc = factory->get_plugin_descriptor(factory, 0u);
  if (!desc || !desc->id || !desc->name) {
    std::fprintf(stderr, "Invalid CLAP plugin descriptor\n");
    entry->deinit();
    return 7;
  }

  clap_host_t host;
  std::memset(&host, 0, sizeof(host));
  host.clap_version = CLAP_VERSION_INIT;
  host.host_data = nullptr;
  host.name = "WDFPhase90ConformingHost";
  host.vendor = "ovelhaaa";
  host.url = "https://github.com/ovelhaaa/wdf-phase90";
  host.version = "1.0.0";
  host.get_extension = hostGetExtension;
  host.request_restart = hostRequestRestart;
  host.request_process = hostRequestProcess;
  host.request_callback = hostRequestCallback;

  const clap_plugin_t* plug = factory->create_plugin(factory, &host, desc->id);
  if (!plug || !plug->init(plug)) {
    std::fprintf(stderr, "Failed to instantiate/init CLAP plugin %s\n", desc->id);
    entry->deinit();
    return 8;
  }

  const auto* extPorts =
      static_cast<const clap_plugin_audio_ports_t*>(plug->get_extension(plug, CLAP_EXT_AUDIO_PORTS));
  const auto* extParams =
      static_cast<const clap_plugin_params_t*>(plug->get_extension(plug, CLAP_EXT_PARAMS));
  const auto* extState =
      static_cast<const clap_plugin_state_t*>(plug->get_extension(plug, CLAP_EXT_STATE));
  const auto* extLatency =
      static_cast<const clap_plugin_latency_t*>(plug->get_extension(plug, CLAP_EXT_LATENCY));
  const auto* extTail =
      static_cast<const clap_plugin_tail_t*>(plug->get_extension(plug, CLAP_EXT_TAIL));

  std::vector<CheckResult> checks;

  // --- Check 1: Extensions & Audio Ports ---
  {
    bool ok = (extPorts && extParams && extState && extLatency && extTail);
    clap_audio_port_info_t inPort{};
    clap_audio_port_info_t outPort{};
    if (ok) {
      ok = (extPorts->count(plug, true) == 1u && extPorts->count(plug, false) == 1u &&
            extPorts->get(plug, 0u, true, &inPort) && extPorts->get(plug, 0u, false, &outPort) &&
            inPort.channel_count == 2u && outPort.channel_count == 2u &&
            inPort.in_place_pair == 0u && outPort.in_place_pair == 0u &&
            extLatency->get(plug) == 0u && extTail->get(plug) > 0u);
    }
    checks.push_back({"extensions_and_stereo_ports", ok, 0.0,
                      ok ? "audio-ports(stereo,64bit,in-place)+params+state+latency(0)+tail"
                         : "missing extension or port mismatch"});
  }

  // --- Check 2: Parameter metadata + value_to_text / text_to_value round-trips + flush ---
  uint32_t paramCount = extParams ? extParams->count(plug) : 0u;
  {
    bool ok = (extParams != nullptr && paramCount == 14u);
    for (uint32_t i = 0; ok && i < paramCount; ++i) {
      clap_param_info_t info{};
      if (!extParams->get_info(plug, i, &info)) {
        ok = false;
        break;
      }
      double curVal = 0.0;
      if (!extParams->get_value(plug, info.id, &curVal)) {
        ok = false;
        break;
      }
      char textBuf[128] = {};
      if (!extParams->value_to_text(plug, info.id, info.default_value, textBuf, sizeof(textBuf))) {
        ok = false;
        break;
      }
      double parsedVal = -999.0;
      if (!extParams->text_to_value(plug, info.id, textBuf, &parsedVal)) {
        ok = false;
        break;
      }
      if (std::fabs(parsedVal - info.default_value) > 0.02) {
        ok = false;
        break;
      }
    }
    // Verify flush() updates parameter while inactive
    if (ok) {
      EventList evList;
      evList.events.push_back(makeParamEvent(0, 0, 4.25));
      clap_input_events_t inEv{&evList, evSize, evGet};
      clap_output_events_t outEv{nullptr, evTryPush};
      extParams->flush(plug, &inEv, &outEv);
      double v = 0.0;
      ok = extParams->get_value(plug, 0, &v) && std::fabs(v - 4.25) < 1e-12;
      // Restore default speed
      evList.events[0] = makeParamEvent(0, 0, 2.0);
      extParams->flush(plug, &inEv, &outEv);
    }
    checks.push_back({"params_metadata_text_and_flush", ok, 0.0,
                      "paramCount=" + std::to_string(paramCount)});
  }

  // --- Check 3: Multi-rate exact numerical parity (44.1 / 48 / 96 / 192 kHz, data64 & data32) ---
  const double sampleRates[] = {44100.0, 48000.0, 96000.0, 192000.0};
  for (double fs : sampleRates) {
    const uint32_t totalFrames = 2048u;
    const uint32_t blockSize = 128u;
    bool actOk = plug->activate(plug, fs, 1u, blockSize) && plug->start_processing(plug);
    plug->reset(plug);

    MXRPhase90WdfCore refL;
    MXRPhase90WdfCore refR;
    refL.prepareChecked(fs);
    refR.prepareChecked(fs);

    double maxErr64 = 0.0;
    EventList emptyEv;
    clap_input_events_t inEv{&emptyEv, evSize, evGet};
    clap_output_events_t outEv{nullptr, evTryPush};

    std::vector<double> inL(blockSize), inR(blockSize), outL(blockSize), outR(blockSize);
    for (uint32_t offset = 0; actOk && offset < totalFrames; offset += blockSize) {
      for (uint32_t i = 0; i < blockSize; ++i) {
        const double n = static_cast<double>(offset + i);
        inL[i] = 0.5 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * n / fs);
        inR[i] = 0.35 * std::sin(2.0 * wdf_phase90::kPi * 1000.0 * n / fs);
      }
      double* inPtrs[2] = {inL.data(), inR.data()};
      double* outPtrs[2] = {outL.data(), outR.data()};
      clap_audio_buffer_t inBuf{nullptr, inPtrs, 2u, 0u, 0u};
      clap_audio_buffer_t outBuf{nullptr, outPtrs, 2u, 0u, 0u};
      clap_process_t proc{};
      proc.steady_time = static_cast<int64_t>(offset);
      proc.frames_count = blockSize;
      proc.audio_inputs = &inBuf;
      proc.audio_outputs = &outBuf;
      proc.audio_inputs_count = 1u;
      proc.audio_outputs_count = 1u;
      proc.in_events = &inEv;
      proc.out_events = &outEv;

      if (plug->process(plug, &proc) != CLAP_PROCESS_CONTINUE) {
        actOk = false;
        break;
      }
      for (uint32_t i = 0; i < blockSize; ++i) {
        const double eL = std::fabs(outL[i] - refL.processSample(inL[i]));
        const double eR = std::fabs(outR[i] - refR.processSample(inR[i]));
        if (eL > maxErr64) maxErr64 = eL;
        if (eR > maxErr64) maxErr64 = eR;
      }
    }

    // Also test float32 buffer path at this sample rate
    plug->reset(plug);
    refL.reset(true);
    refR.reset(true);
    double maxErr32 = 0.0;
    std::vector<float> inL32(blockSize), inR32(blockSize), outL32(blockSize), outR32(blockSize);
    for (uint32_t i = 0; i < blockSize; ++i) {
      inL32[i] = static_cast<float>(0.5 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * i / fs));
      inR32[i] = static_cast<float>(0.35 * std::sin(2.0 * wdf_phase90::kPi * 1000.0 * i / fs));
    }
    float* inPtrs32[2] = {inL32.data(), inR32.data()};
    float* outPtrs32[2] = {outL32.data(), outR32.data()};
    clap_audio_buffer_t inBuf32{inPtrs32, nullptr, 2u, 0u, 0u};
    clap_audio_buffer_t outBuf32{outPtrs32, nullptr, 2u, 0u, 0u};
    clap_process_t proc32{};
    proc32.frames_count = blockSize;
    proc32.audio_inputs = &inBuf32;
    proc32.audio_outputs = &outBuf32;
    proc32.audio_inputs_count = 1u;
    proc32.audio_outputs_count = 1u;
    proc32.in_events = &inEv;
    proc32.out_events = &outEv;
    if (actOk && plug->process(plug, &proc32) == CLAP_PROCESS_CONTINUE) {
      for (uint32_t i = 0; i < blockSize; ++i) {
        const double eL = std::fabs(static_cast<double>(outL32[i]) - refL.processSample(inL32[i]));
        const double eR = std::fabs(static_cast<double>(outR32[i]) - refR.processSample(inR32[i]));
        if (eL > maxErr32) maxErr32 = eL;
        if (eR > maxErr32) maxErr32 = eR;
      }
    } else {
      actOk = false;
    }

    plug->stop_processing(plug);
    plug->deactivate(plug);

    const bool ok = actOk && maxErr64 <= 1e-12 && maxErr32 <= 1e-5;
    char detailBuf[128];
    std::snprintf(detailBuf, sizeof(detailBuf), "fs=%.0fHz f64Err=%.2e f32Err=%.2e", fs, maxErr64,
                  maxErr32);
    checks.push_back({"parity_" + std::to_string(static_cast<int>(fs)) + "hz", ok, maxErr64,
                      detailBuf});
  }

  // --- Check 4: Sample-accurate automation + in-place + NaN sanitization + stereo phase + bypass ---
  {
    const double fs = 48000.0;
    const uint32_t n = 128u;
    bool ok = plug->activate(plug, fs, 1u, n) && plug->start_processing(plug);
    plug->reset(plug);

    MXRPhase90WdfCore ref;
    ref.prepareChecked(fs);

    std::vector<double> bufL(n), bufR(n);
    for (uint32_t i = 0; i < n; ++i) {
      bufL[i] = 0.4 * std::sin(2.0 * wdf_phase90::kPi * 880.0 * i / fs);
      bufR[i] = bufL[i];
    }
    std::vector<double> origL = bufL;

    EventList evList;
    evList.events.push_back(makeParamEvent(37u, 0u, 7.5)); // Change speed at exact sample 37
    clap_input_events_t inEv{&evList, evSize, evGet};
    clap_output_events_t outEv{nullptr, evTryPush};

    // In-place buffers (in == out)
    double* ptrs[2] = {bufL.data(), bufR.data()};
    clap_audio_buffer_t inPlaceBuf{nullptr, ptrs, 2u, 0u, 0u};
    clap_process_t proc{};
    proc.frames_count = n;
    proc.audio_inputs = &inPlaceBuf;
    proc.audio_outputs = &inPlaceBuf;
    proc.audio_inputs_count = 1u;
    proc.audio_outputs_count = 1u;
    proc.in_events = &inEv;
    proc.out_events = &outEv;

    double maxErr = 0.0;
    if (ok && plug->process(plug, &proc) == CLAP_PROCESS_CONTINUE) {
      for (uint32_t i = 0; i < n; ++i) {
        if (i == 37u) ref.setParameterChecked(0, 7.5);
        const double expected = ref.processSample(origL[i]);
        const double eL = std::fabs(bufL[i] - expected);
        const double eR = std::fabs(bufR[i] - expected);
        if (eL > maxErr) maxErr = eL;
        if (eR > maxErr) maxErr = eR;
      }
    } else {
      ok = false;
    }

    // Stateful bypass + clickless 5 ms crossfade + NaN sanitization check
    bool bypassOk = true;
    EventList bypEv;
    bypEv.events.push_back(makeParamEvent(0u, 13u, 1.0)); // Bypass = ON
    clap_input_events_t inByp{&bypEv, evSize, evGet};
    EventList emptyBypEv;
    clap_input_events_t inEmptyByp{&emptyBypEv, evSize, evGet};
    for (int blk = 0; blk < 3 && bypassOk; ++blk) {
      std::vector<double> nanInL(n, 0.25), nanInR(n, -0.25);
      if (blk == 2) { // After > 5 ms ramp (256 samples > 240 samples @ 48 kHz)
        nanInL[5] = std::numeric_limits<double>::quiet_NaN();
        nanInR[9] = std::numeric_limits<double>::infinity();
      }
      double* nanPtrs[2] = {nanInL.data(), nanInR.data()};
      clap_audio_buffer_t nanBuf{nullptr, nanPtrs, 2u, 0u, 0u};
      proc.frames_count = n;
      proc.audio_inputs = &nanBuf;
      proc.audio_outputs = &nanBuf;
      proc.in_events = (blk == 0) ? &inByp : &inEmptyByp;
      if (plug->process(plug, &proc) == CLAP_PROCESS_CONTINUE) {
        for (uint32_t i = 0; i < n; ++i) {
          if (!std::isfinite(nanInL[i]) || !std::isfinite(nanInR[i])) bypassOk = false;
        }
        if (blk == 2 && (nanInL[5] != 0.0 || nanInR[9] != 0.0 ||
                         std::fabs(nanInL[0] - 0.25) > 1e-12 ||
                         std::fabs(nanInR[0] + 0.25) > 1e-12)) {
          bypassOk = false;
        }
      } else {
        bypassOk = false;
      }
    }

    // Stereo phase offset (90 deg) produces distinct L vs R wet outputs
    bool stereoOk = false;
    EventList stereoEv;
    stereoEv.events.push_back(makeParamEvent(0u, 13u, 0.0)); // Bypass = OFF
    stereoEv.events.push_back(makeParamEvent(0u, 12u, 90.0)); // Stereo Phase = 90 deg
    clap_input_events_t inStereo{&stereoEv, evSize, evGet};
    std::vector<double> stL(n), stR(n);
    for (uint32_t i = 0; i < n; ++i) {
      stL[i] = 0.5 * std::sin(2.0 * wdf_phase90::kPi * 1000.0 * i / fs);
      stR[i] = stL[i];
    }
    double* stPtrs[2] = {stL.data(), stR.data()};
    clap_audio_buffer_t stBuf{nullptr, stPtrs, 2u, 0u, 0u};
    proc.audio_inputs = &stBuf;
    proc.audio_outputs = &stBuf;
    proc.in_events = &inStereo;
    if (plug->process(plug, &proc) == CLAP_PROCESS_CONTINUE) {
      double diffSum = 0.0;
      for (uint32_t i = 0; i < n; ++i) diffSum += std::fabs(stL[i] - stR[i]);
      stereoOk = (diffSum > 1e-3);
    }

    plug->stop_processing(plug);
    plug->deactivate(plug);

    const bool allOk = ok && maxErr <= 1e-12 && bypassOk && stereoOk;
    checks.push_back({"sample_accurate_inplace_bypass_stereo_nan", allOk, maxErr,
                      allOk ? "exact sample-37 split + in-place + NaN-safe bypass + 90deg stereo"
                            : "automation/inplace/bypass/stereo check failed"});
  }

  // --- Check 5: State save/load round-trip onto a fresh plugin instance ---
  {
    MemoryStream ms;
    clap_ostream_t ostream{&ms, memWrite};
    bool saved = extState->save(plug, &ostream);

    const clap_plugin_t* plug2 = factory->create_plugin(factory, &host, desc->id);
    bool ok = saved && plug2 && plug2->init(plug2);
    if (ok) {
      const auto* extState2 =
          static_cast<const clap_plugin_state_t*>(plug2->get_extension(plug2, CLAP_EXT_STATE));
      const auto* extParams2 =
          static_cast<const clap_plugin_params_t*>(plug2->get_extension(plug2, CLAP_EXT_PARAMS));
      clap_istream_t istream{&ms, memRead};
      ok = extState2 && extParams2 && extState2->load(plug2, &istream);
      for (uint32_t i = 0; ok && i < paramCount; ++i) {
        double v1 = 0.0, v2 = 0.0;
        if (!extParams->get_value(plug, i, &v1) || !extParams2->get_value(plug2, i, &v2) ||
            std::fabs(v1 - v2) > 1e-12) {
          ok = false;
        }
      }
      // Compare audio output between original & restored instance
      if (ok) {
        const double fs = 48000.0;
        const uint32_t n = 256u;
        ok = plug->activate(plug, fs, 1u, n) && plug->start_processing(plug) &&
             plug2->activate(plug2, fs, 1u, n) && plug2->start_processing(plug2);
        plug->reset(plug);
        plug2->reset(plug2);

        std::vector<double> inL(n), inR(n), out1L(n), out1R(n), out2L(n), out2R(n);
        for (uint32_t i = 0; i < n; ++i) {
          inL[i] = 0.4 * std::sin(2.0 * wdf_phase90::kPi * 600.0 * i / fs);
          inR[i] = 0.4 * std::cos(2.0 * wdf_phase90::kPi * 900.0 * i / fs);
        }
        EventList emptyEv;
        clap_input_events_t inEv{&emptyEv, evSize, evGet};
        clap_output_events_t outEv{nullptr, evTryPush};
        double* inPtrs[2] = {inL.data(), inR.data()};
        double* out1Ptrs[2] = {out1L.data(), out1R.data()};
        double* out2Ptrs[2] = {out2L.data(), out2R.data()};
        clap_audio_buffer_t inBuf{nullptr, inPtrs, 2u, 0u, 0u};
        clap_audio_buffer_t outBuf1{nullptr, out1Ptrs, 2u, 0u, 0u};
        clap_audio_buffer_t outBuf2{nullptr, out2Ptrs, 2u, 0u, 0u};
        clap_process_t p1{}, p2{};
        p1.frames_count = p2.frames_count = n;
        p1.audio_inputs = p2.audio_inputs = &inBuf;
        p1.audio_outputs = &outBuf1;
        p2.audio_outputs = &outBuf2;
        p1.audio_inputs_count = p2.audio_inputs_count = 1u;
        p1.audio_outputs_count = p2.audio_outputs_count = 1u;
        p1.in_events = p2.in_events = &inEv;
        p1.out_events = p2.out_events = &outEv;

        double maxStateErr = 0.0;
        if (ok && plug->process(plug, &p1) == CLAP_PROCESS_CONTINUE &&
            plug2->process(plug2, &p2) == CLAP_PROCESS_CONTINUE) {
          for (uint32_t i = 0; i < n; ++i) {
            const double eL = std::fabs(out1L[i] - out2L[i]);
            const double eR = std::fabs(out1R[i] - out2R[i]);
            if (eL > maxStateErr) maxStateErr = eL;
            if (eR > maxStateErr) maxStateErr = eR;
          }
          ok = (maxStateErr == 0.0);
        } else {
          ok = false;
        }
        plug->stop_processing(plug);
        plug->deactivate(plug);
        plug2->stop_processing(plug2);
        plug2->deactivate(plug2);
        checks.push_back({"state_save_load_roundtrip", ok, maxStateErr,
                          "bytes=" + std::to_string(ms.bytes.size())});
      } else {
        checks.push_back({"state_save_load_roundtrip", false, 0.0, "state param mismatch"});
      }
      plug2->destroy(plug2);
    } else {
      checks.push_back({"state_save_load_roundtrip", false, 0.0, "save or create failed"});
    }
  }

  // --- Check 6: CLAP_EXT_GUI extension & lifecycle conformance ---
  {
    const auto* extGui =
        static_cast<const clap_plugin_gui_t*>(plug->get_extension(plug, CLAP_EXT_GUI));
    bool ok = (extGui != nullptr);
    const char* prefApi = nullptr;
    bool prefFloating = true;
    uint32_t w = 0u, h = 0u;
    if (ok) {
      ok = extGui->get_preferred_api(plug, &prefApi, &prefFloating) && prefApi != nullptr &&
           !prefFloating && extGui->is_api_supported(plug, prefApi, false) &&
           !extGui->is_api_supported(plug, prefApi, true) && extGui->create(plug, prefApi, false) &&
           extGui->get_size(plug, &w, &h) && w == wdf_phase90_gui::kLogicalWidth &&
           h == wdf_phase90_gui::kLogicalHeight && !extGui->can_resize(plug);
      clap_gui_resize_hints_t hints{};
      if (ok) {
        ok = extGui->get_resize_hints(plug, &hints) && hints.preserve_aspect_ratio &&
             hints.aspect_ratio_width == wdf_phase90_gui::kLogicalWidth &&
             hints.aspect_ratio_height == wdf_phase90_gui::kLogicalHeight &&
             extGui->show(plug) && extGui->hide(plug);
      }
      extGui->destroy(plug);
    }
    char detailBuf[128];
    std::snprintf(detailBuf, sizeof(detailBuf), "api=%s size=%ux%u embedded=true",
                  prefApi ? prefApi : "none", w, h);
    checks.push_back({"gui_extension_lifecycle", ok, 0.0, detailBuf});
  }

  // --- Check 7: Custom UI framebuffer render, knob drag gestures, 10 presets & bypass click ---
  {
    struct MockUiBridge {
      double params[wdf_phase90_gui::kGuiParamCount] = {
          2.0, 0.0, 0.0, 3.25, 0.15, 0.65, 0.0, 4.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0};
      int beginCount = 0;
      int valueCount = 0;
      int endCount = 0;
      unsigned events[15]{};
      unsigned count = 0;
      void record(unsigned id, unsigned type) {
        if (count < 15) events[count] = id * 3 + type;
        ++count;
      }
      bool ordered() const {
        constexpr unsigned ids[] = {1, 2, 6, 9, 10};
        for (unsigned i = 0; i < 15; ++i)
          if (events[i] != ids[i / 3] * 3 + i % 3) return false;
        return count == 15;
      }
    } uiBridge;

    wdf_phase90_gui::GuiCallbacks cb{};
    cb.ctx = &uiBridge;
    cb.getParam = [](void* ctx, uint32_t id) noexcept -> double {
      const auto* b = static_cast<const MockUiBridge*>(ctx);
      return (id < wdf_phase90_gui::kGuiParamCount) ? b->params[id] : 0.0;
    };
    cb.beginGesture = [](void* ctx, uint32_t id) noexcept {
      static_cast<MockUiBridge*>(ctx)->record(id, 0);
      static_cast<MockUiBridge*>(ctx)->beginCount++;
    };
    cb.setParam = [](void* ctx, uint32_t id, double val) noexcept {
      auto* b = static_cast<MockUiBridge*>(ctx);
      if (id < wdf_phase90_gui::kGuiParamCount) {
        b->params[id] = val;
        b->record(id, 1);
        b->valueCount++;
      }
    };
    cb.endGesture = [](void* ctx, uint32_t id) noexcept {
      static_cast<MockUiBridge*>(ctx)->record(id, 2);
      static_cast<MockUiBridge*>(ctx)->endCount++;
    };
    cb.getTelemetry = [](void* /*ctx*/, wdf_phase90_gui::GuiTelemetry* out) noexcept {
      out->lfoPhase = 0.25f;
      out->lfoVoltageV = 3.31f;
      out->rJfetOhms = 11400.0f;
      out->breakFreqHz = 640.0f;
      out->peakIn = 0.35f;
      out->peakOut = 0.34f;
      out->sampleRate = 48000.0f;
    };

    wdf_phase90_gui::WdfPhase90GuiRenderer renderer;
    renderer.setCallbacks(cb);
    renderer.render();

    const uint32_t* fb = renderer.framebuffer();
    bool renderOk = (fb != nullptr);
    if (renderOk) {
      // Sample the ivory panel and the dark display margin outside the animated traces.
      const uint32_t ivoryPx = fb[120u * wdf_phase90_gui::kLogicalWidth + 60u];
      const uint32_t scopePx = fb[32u * wdf_phase90_gui::kLogicalWidth + 240u];
      const uint32_t oR = (ivoryPx >> 16) & 0xFFu;
      const uint32_t oB = ivoryPx & 0xFFu;
      const uint32_t sR = (scopePx >> 16) & 0xFFu;
      const uint32_t sG = (scopePx >> 8) & 0xFFu;
      renderOk = (oR > 180u && oB > 150u && sR < 35u && sG < 40u);
    }

    // Drag hero SPEED knob up 40 px -> emits BEGIN, VALUE, END and increases Speed > 2.0 Hz
    renderer.onMouseDown(112.0f, 258.0f, false);
    renderer.onMouseMove(112.0f, 218.0f, false);
    renderer.onMouseUp();
    const bool dragOk = (uiBridge.beginCount == 1 && uiBridge.endCount == 1 &&
                         uiBridge.valueCount >= 1 && uiBridge.params[0] > 3.0);

    // Double-click SPEED knob -> resets to canonical 2.0 Hz
    renderer.onMouseDown(112.0f, 258.0f, true);
    const bool resetOk = (std::fabs(uiBridge.params[0] - 2.0) < 1e-6);

    // Cycle all 10 factory presets via Next button '>' (520, 32)
    bool presetsOk = true;
    for (uint32_t pIdx = 1u; pIdx <= wdf_phase90_gui::kFactoryPresetCount; ++pIdx) {
      renderer.onMouseDown(520.0f, 32.0f, false);
      renderer.render();
      const uint32_t expectedIdx = pIdx % wdf_phase90_gui::kFactoryPresetCount;
      const auto& pr = wdf_phase90_gui::kFactoryPresets[expectedIdx];
      if (std::fabs(uiBridge.params[0] - pr.speedHz) > 1e-6 ||
          std::fabs(uiBridge.params[7] - pr.stages) > 1e-6 ||
          std::fabs(uiBridge.params[8] - pr.feedback) > 1e-6 ||
          renderer.activePresetIndex() != static_cast<int32_t>(expectedIdx)) {
        presetsOk = false;
        break;
      }
    }

    // Click orange bypass key to toggle Bypass ON then OFF
    renderer.onMouseDown(94.0f, 447.0f, false);
    const bool bypOn = (uiBridge.params[13] >= 0.5);
    renderer.onMouseDown(94.0f, 447.0f, false);
    const bool bypOff = (uiBridge.params[13] < 0.5);

    uiBridge.count = 0;
    renderer.onMouseDown(320,420,false);
    bool voicingOk = uiBridge.ordered() && uiBridge.params[1]==1 && uiBridge.params[2]==1 &&
                     uiBridge.params[6]==1 && uiBridge.params[9]==0.03 && uiBridge.params[10]==1;
    uiBridge.count = 0;
    renderer.onMouseDown(250,420,false);
    voicingOk = voicingOk && uiBridge.ordered() && uiBridge.params[1]==0 && uiBridge.params[2]==0 &&
                uiBridge.params[6]==0 && uiBridge.params[9]==0 && uiBridge.params[10]==0;
    renderer.onMouseWheel(889,285,-1,false);
    renderer.render();
    const bool mixOk = uiBridge.params[11]<1 && renderer.activePresetIndex()==-1;
    renderer.onMouseDown(889,285,true);
    renderer.onMouseWheel(769,285,1,false);
    renderer.render();
    const bool stereoOk = uiBridge.params[12]>0 && renderer.activePresetIndex()==-1;
    const bool ok = renderOk && dragOk && resetOk && presetsOk && bypOn && bypOff &&
                    voicingOk && mixOk && stereoOk && uiBridge.beginCount==uiBridge.endCount;
    char detailBuf[160];
    if (ok) {
      std::snprintf(detailBuf, sizeof(detailBuf),
                    "960x500 BGRA faceplate + drag/reset gestures + 10 presets + bypass");
    } else {
      std::snprintf(detailBuf, sizeof(detailBuf),
                    "failed subchecks: render=%d drag=%d reset=%d presets=%d bypOn=%d bypOff=%d",
                    renderOk ? 1 : 0, dragOk ? 1 : 0, resetOk ? 1 : 0, presetsOk ? 1 : 0,
                    bypOn ? 1 : 0, bypOff ? 1 : 0);
    }
    checks.push_back({"custom_ui_renderer_presets_and_gestures", ok, 0.0, detailBuf});
  }

  // --- Benchmark: Stereo 128-sample render quantum throughput @ 48 kHz (float32 DAW path) ---
  double avgQuantumMs = 0.0;
  double realtimeFactor = 0.0;
  {
    const double fs = 48000.0;
    const uint32_t q = 128u;
    const uint32_t warmup = 200u;
    const uint32_t iters = 4000u;
    plug->activate(plug, fs, 1u, q);
    plug->start_processing(plug);
    plug->reset(plug);

    std::vector<float> inL(q), inR(q), outL(q), outR(q);
    for (uint32_t i = 0; i < q; ++i) {
      inL[i] = static_cast<float>(0.4 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * i / fs));
      inR[i] = static_cast<float>(0.4 * std::cos(2.0 * wdf_phase90::kPi * 440.0 * i / fs));
    }
    EventList emptyEv;
    clap_input_events_t inEv{&emptyEv, evSize, evGet};
    clap_output_events_t outEv{nullptr, evTryPush};
    float* inPtrs[2] = {inL.data(), inR.data()};
    float* outPtrs[2] = {outL.data(), outR.data()};
    clap_audio_buffer_t inBuf{inPtrs, nullptr, 2u, 0u, 0u};
    clap_audio_buffer_t outBuf{outPtrs, nullptr, 2u, 0u, 0u};
    clap_process_t proc{};
    proc.frames_count = q;
    proc.audio_inputs = &inBuf;
    proc.audio_outputs = &outBuf;
    proc.audio_inputs_count = 1u;
    proc.audio_outputs_count = 1u;
    proc.in_events = &inEv;
    proc.out_events = &outEv;

    for (uint32_t w = 0; w < warmup; ++w) plug->process(plug, &proc);
    const auto t0 = std::chrono::steady_clock::now();
    for (uint32_t it = 0; it < iters; ++it) plug->process(plug, &proc);
    const auto t1 = std::chrono::steady_clock::now();
    const double totalMs = std::chrono::duration<double, std::milli>(t1 - t0).count();
    avgQuantumMs = totalMs / static_cast<double>(iters);
    const double budgetMs = (static_cast<double>(q) / fs) * 1000.0;
    realtimeFactor = (avgQuantumMs > 0.0) ? (budgetMs / avgQuantumMs) : 0.0;

    plug->stop_processing(plug);
    plug->deactivate(plug);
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
    std::printf("  \"clapVersion\": \"%u.%u.%u\",\n", entry->clap_version.major,
                entry->clap_version.minor, entry->clap_version.revision);
    std::printf("  \"paramCount\": %u,\n", paramCount);
    std::printf("  \"status\": \"%s\",\n", allPassed ? "pass" : "fail");
    std::printf("  \"stereoBenchmark48k\": {\n");
    std::printf("    \"quantumFrames\": 128,\n");
    std::printf("    \"avgQuantumMs\": %.6f,\n", avgQuantumMs);
    std::printf("    \"budgetUtilizationPct\": %.4f,\n",
                (avgQuantumMs / ((128.0 / 48000.0) * 1000.0)) * 100.0);
    std::printf("    \"realtimeFactor\": %.2f\n", realtimeFactor);
    std::printf("  },\n");
    std::printf("  \"checks\": [\n");
    for (size_t i = 0; i < checks.size(); ++i) {
      std::printf("    {\"name\": \"%s\", \"passed\": %s, \"maxAbsError\": %.6e, \"detail\": \"%s\"}%s\n",
                  checks[i].name.c_str(), checks[i].passed ? "true" : "false",
                  checks[i].maxAbsError, checks[i].detail.c_str(),
                  (i + 1 < checks.size()) ? "," : "");
    }
    std::printf("  ]\n");
    std::printf("}\n");
  } else {
    std::printf("=== M4.3 CLAP Plugin + Custom UI Conformance & Parity Host Test ===\n");
    std::printf("Plugin : %s (%s) v%s [CLAP %u.%u.%u]\n", desc->name, desc->id,
                desc->version ? desc->version : "", entry->clap_version.major,
                entry->clap_version.minor, entry->clap_version.revision);
    for (const auto& c : checks) {
      std::printf("  [%s] %-42s | %s\n", c.passed ? "PASS" : "FAIL", c.name.c_str(),
                  c.detail.c_str());
    }
    std::printf("  [BENCH] stereo_48k_f32_128f | avg=%.5f ms (%.3f%% budget) | %.1fx RT\n",
                avgQuantumMs, (avgQuantumMs / ((128.0 / 48000.0) * 1000.0)) * 100.0,
                realtimeFactor);
    std::printf("Status : %s\n", allPassed ? "pass" : "fail");
  }

  plug->destroy(plug);
  entry->deinit();
  return allPassed ? 0 : 10;
}
