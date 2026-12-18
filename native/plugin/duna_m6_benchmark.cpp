/**
 * M6 Desktop Performance & Resource Benchmark Suite for Duna Stereo Phaser (0.6.0-beta.1)
 *
 * Measures reproducible timing distributions (avg, median, P95, P99, max, budget %, RT factor)
 * plus memory footprint and create/destroy latency across:
 *   1. DSP audio-buffer configs: 44.1/64, 48/64, 48/128, 48/256, 96/128, 192/256
 *   2. Multi-instance DSP scaling: 1, 8, 16, 32 stereo instances @ 48 kHz / 128
 *   3. GUI software renderer: cold chassis cache build vs cached steady-state 30 Hz frame,
 *      continuous knob dragging, and 4 concurrent open editors (measuring plate_ cache impact)
 */

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#if defined(_WIN32)
#define NOMINMAX
#include <windows.h>
#else
#include <dlfcn.h>
#include <sys/resource.h>
#endif

#include <clap/clap.h>
#include "../cpp/wdf_phase90_core.hpp"
#include "gui/wdf_phase90_gui_renderer.hpp"

namespace {

struct DynamicLibrary {
#if defined(_WIN32)
  HMODULE handle = nullptr;
#else
  void* handle = nullptr;
#endif
  bool open(const std::string& path) {
#if defined(_WIN32)
    handle = LoadLibraryA(path.c_str());
    return handle != nullptr;
#else
    handle = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
    return handle != nullptr;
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
  ~DynamicLibrary() {
    if (!handle) return;
#if defined(_WIN32)
    FreeLibrary(handle);
#else
    dlclose(handle);
#endif
  }
};

struct TimingStats {
  double avgMs = 0.0;
  double medianMs = 0.0;
  double p95Ms = 0.0;
  double p99Ms = 0.0;
  double maxMs = 0.0;
};

TimingStats computeStats(std::vector<double> samplesMs) {
  TimingStats s{};
  if (samplesMs.empty()) return s;
  std::sort(samplesMs.begin(), samplesMs.end());
  double sum = 0.0;
  for (double v : samplesMs) sum += v;
  const size_t n = samplesMs.size();
  s.avgMs = sum / static_cast<double>(n);
  s.medianMs = samplesMs[n / 2];
  s.p95Ms = samplesMs[std::min(n - 1, static_cast<size_t>(std::ceil(0.95 * static_cast<double>(n))) - 1)];
  s.p99Ms = samplesMs[std::min(n - 1, static_cast<size_t>(std::ceil(0.99 * static_cast<double>(n))) - 1)];
  s.maxMs = samplesMs.back();
  return s;
}

double currentRssMb() {
#if defined(__linux__)
  FILE* f = std::fopen("/proc/self/statm", "r");
  if (f) {
    unsigned long sizePages = 0, rssPages = 0;
    if (std::fscanf(f, "%lu %lu", &sizePages, &rssPages) == 2) {
      std::fclose(f);
      return (static_cast<double>(rssPages) * 4096.0) / (1024.0 * 1024.0);
    }
    std::fclose(f);
  }
#endif
#if !defined(_WIN32)
  struct rusage ru{};
  if (getrusage(RUSAGE_SELF, &ru) == 0) {
#if defined(__APPLE__)
    return static_cast<double>(ru.ru_maxrss) / (1024.0 * 1024.0);
#else
    return static_cast<double>(ru.ru_maxrss) / 1024.0;
#endif
  }
#endif
  return 0.0;
}

uint32_t CLAP_ABI emptyEvSize(const clap_input_events_t*) { return 0; }
const clap_event_header_t* CLAP_ABI emptyEvGet(const clap_input_events_t*, uint32_t) { return nullptr; }
bool CLAP_ABI emptyEvPush(const clap_output_events_t*, const clap_event_header_t*) { return true; }
const void* CLAP_ABI hostGetExt(const clap_host_t*, const char*) { return nullptr; }
void CLAP_ABI hostNoop(const clap_host_t*) {}

struct DspConfigResult {
  double sampleRate;
  uint32_t blockSize;
  double budgetMs;
  TimingStats stats;
  double budgetPct;
  double realtimeFactor;
};

struct MultiInstanceResult {
  uint32_t instanceCount;
  double budgetMs;
  TimingStats stats;
  double budgetPct;
  double perInstanceAvgMs;
  double rssDeltaMb;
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
  if (!lib.open(pluginPath)) {
    std::fprintf(stderr, "Failed to load %s\n", pluginPath.c_str());
    return 2;
  }
  const auto* entry = static_cast<const clap_plugin_entry_t*>(lib.resolve("clap_entry"));
  if (!entry || !entry->init || !entry->init(pluginPath.c_str())) return 3;
  const auto* factory =
      static_cast<const clap_plugin_factory_t*>(entry->get_factory(CLAP_PLUGIN_FACTORY_ID));
  if (!factory || factory->get_plugin_count(factory) < 1u) {
    entry->deinit();
    return 4;
  }
  const clap_plugin_descriptor_t* desc = factory->get_plugin_descriptor(factory, 0u);

  clap_host_t host{};
  host.clap_version = CLAP_VERSION_INIT;
  host.name = "DunaM6BenchmarkHost";
  host.vendor = "ovelhaaa";
  host.url = "https://github.com/ovelhaaa/wdf-phase90";
  host.version = "0.6.0-beta.1";
  host.get_extension = hostGetExt;
  host.request_restart = hostNoop;
  host.request_process = hostNoop;
  host.request_callback = hostNoop;

  clap_input_events_t inEv{nullptr, emptyEvSize, emptyEvGet};
  clap_output_events_t outEv{nullptr, emptyEvPush};

  // --- 1. Create/Destroy lifecycle timing (50 cycles) ---
  std::vector<double> createDestroySamples;
  createDestroySamples.reserve(50);
  for (int i = 0; i < 50; ++i) {
    const auto t0 = std::chrono::steady_clock::now();
    const clap_plugin_t* p = factory->create_plugin(factory, &host, desc->id);
    if (p) {
      p->init(p);
      p->destroy(p);
    }
    const auto t1 = std::chrono::steady_clock::now();
    createDestroySamples.push_back(std::chrono::duration<double, std::milli>(t1 - t0).count());
  }
  const TimingStats createDestroyStats = computeStats(createDestroySamples);

  // --- 2. Single-instance DSP matrix (6 audio configs) ---
  struct ConfigSpec {
    double fs;
    uint32_t bs;
  };
  const ConfigSpec configs[] = {
      {44100.0, 64},  {48000.0, 64},  {48000.0, 128},
      {48000.0, 256}, {96000.0, 128}, {192000.0, 256},
  };
  std::vector<DspConfigResult> dspResults;
  const clap_plugin_t* plug = factory->create_plugin(factory, &host, desc->id);
  plug->init(plug);

  for (const auto& cfg : configs) {
    plug->activate(plug, cfg.fs, 1u, cfg.bs);
    plug->start_processing(plug);
    plug->reset(plug);

    std::vector<float> inL(cfg.bs), inR(cfg.bs), outL(cfg.bs), outR(cfg.bs);
    for (uint32_t i = 0; i < cfg.bs; ++i) {
      inL[i] = static_cast<float>(0.4 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * i / cfg.fs));
      inR[i] = static_cast<float>(0.4 * std::cos(2.0 * wdf_phase90::kPi * 660.0 * i / cfg.fs));
    }
    float* inP[2] = {inL.data(), inR.data()};
    float* outP[2] = {outL.data(), outR.data()};
    clap_audio_buffer_t inB{inP, nullptr, 2, 0, 0};
    clap_audio_buffer_t outB{outP, nullptr, 2, 0, 0};
    clap_process_t pr{};
    pr.frames_count = cfg.bs;
    pr.audio_inputs = &inB;
    pr.audio_outputs = &outB;
    pr.audio_inputs_count = 1;
    pr.audio_outputs_count = 1;
    pr.in_events = &inEv;
    pr.out_events = &outEv;

    for (int w = 0; w < 200; ++w) plug->process(plug, &pr);

    constexpr int kIters = 1500;
    std::vector<double> samplesMs;
    samplesMs.reserve(kIters);
    for (int it = 0; it < kIters; ++it) {
      const auto t0 = std::chrono::steady_clock::now();
      plug->process(plug, &pr);
      const auto t1 = std::chrono::steady_clock::now();
      samplesMs.push_back(std::chrono::duration<double, std::milli>(t1 - t0).count());
    }
    plug->stop_processing(plug);
    plug->deactivate(plug);

    const double budgetMs = (static_cast<double>(cfg.bs) / cfg.fs) * 1000.0;
    const TimingStats st = computeStats(samplesMs);
    dspResults.push_back({cfg.fs, cfg.bs, budgetMs, st, (st.avgMs / budgetMs) * 100.0,
                          (st.avgMs > 0.0) ? (budgetMs / st.avgMs) : 0.0});
  }
  plug->destroy(plug);

  // --- 3. Multi-instance DSP scaling (1, 8, 16, 32 instances @ 48 kHz / 128) ---
  const uint32_t instCounts[] = {1, 8, 16, 32};
  std::vector<MultiInstanceResult> multiResults;
  for (uint32_t count : instCounts) {
    const double rssBefore = currentRssMb();
    std::vector<const clap_plugin_t*> insts(count, nullptr);
    for (uint32_t k = 0; k < count; ++k) {
      insts[k] = factory->create_plugin(factory, &host, desc->id);
      insts[k]->init(insts[k]);
      insts[k]->activate(insts[k], 48000.0, 1u, 128u);
      insts[k]->start_processing(insts[k]);
    }
    std::vector<float> inL(128), inR(128), outL(128), outR(128);
    for (uint32_t i = 0; i < 128; ++i) {
      inL[i] = static_cast<float>(0.4 * std::sin(2.0 * wdf_phase90::kPi * 440.0 * i / 48000.0));
      inR[i] = static_cast<float>(0.4 * std::cos(2.0 * wdf_phase90::kPi * 660.0 * i / 48000.0));
    }
    float* inP[2] = {inL.data(), inR.data()};
    float* outP[2] = {outL.data(), outR.data()};
    clap_audio_buffer_t inB{inP, nullptr, 2, 0, 0};
    clap_audio_buffer_t outB{outP, nullptr, 2, 0, 0};
    clap_process_t pr{};
    pr.frames_count = 128;
    pr.audio_inputs = &inB;
    pr.audio_outputs = &outB;
    pr.audio_inputs_count = 1;
    pr.audio_outputs_count = 1;
    pr.in_events = &inEv;
    pr.out_events = &outEv;

    for (int w = 0; w < 50; ++w) {
      for (uint32_t k = 0; k < count; ++k) insts[k]->process(insts[k], &pr);
    }
    const double rssAfter = currentRssMb();

    constexpr int kIters = 400;
    std::vector<double> samplesMs;
    samplesMs.reserve(kIters);
    for (int it = 0; it < kIters; ++it) {
      const auto t0 = std::chrono::steady_clock::now();
      for (uint32_t k = 0; k < count; ++k) insts[k]->process(insts[k], &pr);
      const auto t1 = std::chrono::steady_clock::now();
      samplesMs.push_back(std::chrono::duration<double, std::milli>(t1 - t0).count());
    }

    for (uint32_t k = 0; k < count; ++k) {
      insts[k]->stop_processing(insts[k]);
      insts[k]->deactivate(insts[k]);
      insts[k]->destroy(insts[k]);
    }
    const double budgetMs = (128.0 / 48000.0) * 1000.0;
    const TimingStats st = computeStats(samplesMs);
    multiResults.push_back({count, budgetMs, st, (st.avgMs / budgetMs) * 100.0,
                            st.avgMs / static_cast<double>(count),
                            std::max(0.0, rssAfter - rssBefore)});
  }

  // --- 4. GUI Software Renderer Benchmarks (plate_ cache impact, steady 30 Hz, dragging, 4 editors) ---
  struct BenchUiState {
    double params[wdf_phase90_gui::kGuiParamCount] = {
        2.0, 1.0, 1.0, 3.25, 0.15, 0.65, 1.0, 4.0, 0.22, 0.03, 1.0, 1.0, 45.0, 0.0};
    float phase = 0.0f;
  } uiState;

  wdf_phase90_gui::GuiCallbacks uiCb{};
  uiCb.ctx = &uiState;
  uiCb.getParam = [](void* c, uint32_t id) noexcept -> double {
    const auto* s = static_cast<const BenchUiState*>(c);
    return id < wdf_phase90_gui::kGuiParamCount ? s->params[id] : 0.0;
  };
  uiCb.setParam = [](void* c, uint32_t id, double v) noexcept {
    auto* s = static_cast<BenchUiState*>(c);
    if (id < wdf_phase90_gui::kGuiParamCount) s->params[id] = v;
  };
  uiCb.getTelemetry = [](void* c, wdf_phase90_gui::GuiTelemetry* out) noexcept {
    auto* s = static_cast<BenchUiState*>(c);
    s->phase = std::fmod(s->phase + 0.03f, 1.0f);
    out->lfoPhase = s->phase;
    out->lfoVoltageV = 3.25f + 0.15f * std::sin(2.0f * 3.14159265f * s->phase);
    out->rJfetOhms = 12000.0f + 4000.0f * std::cos(2.0f * 3.14159265f * s->phase);
    out->breakFreqHz = 620.0f + 220.0f * std::sin(2.0f * 3.14159265f * s->phase);
    out->peakIn = 0.42f;
    out->peakOut = 0.40f;
    out->sampleRate = 48000.0f;
  };

  // 4a. Cold chassis cache build (constructor + first render, i.e. uncached paintChassis cost)
  std::vector<double> guiColdSamples;
  for (int i = 0; i < 8; ++i) {
    const auto t0 = std::chrono::steady_clock::now();
    wdf_phase90_gui::WdfPhase90GuiRenderer r;
    r.setCallbacks(uiCb);
    r.render();
    const auto t1 = std::chrono::steady_clock::now();
    guiColdSamples.push_back(std::chrono::duration<double, std::milli>(t1 - t0).count());
  }
  const TimingStats guiColdStats = computeStats(guiColdSamples);

  // 4b. Steady-state cached animated frame (30 Hz editor open)
  wdf_phase90_gui::WdfPhase90GuiRenderer ui;
  ui.setCallbacks(uiCb);
  ui.render(); // warm plate_ cache
  std::vector<double> guiAnimSamples;
  guiAnimSamples.reserve(120);
  for (int f = 0; f < 120; ++f) {
    const auto t0 = std::chrono::steady_clock::now();
    ui.render();
    const auto t1 = std::chrono::steady_clock::now();
    guiAnimSamples.push_back(std::chrono::duration<double, std::milli>(t1 - t0).count());
  }
  const TimingStats guiAnimStats = computeStats(guiAnimSamples);

  // 4c. Continuous knob dragging + render
  std::vector<double> guiDragSamples;
  guiDragSamples.reserve(120);
  ui.onMouseDown(112.0f, 258.0f, false);
  for (int f = 0; f < 120; ++f) {
    const float y = 258.0f - static_cast<float>(f % 60);
    const auto t0 = std::chrono::steady_clock::now();
    ui.onMouseMove(112.0f, y, false);
    ui.render();
    const auto t1 = std::chrono::steady_clock::now();
    guiDragSamples.push_back(std::chrono::duration<double, std::milli>(t1 - t0).count());
  }
  ui.onMouseUp();
  const TimingStats guiDragStats = computeStats(guiDragSamples);

  // 4d. 4 concurrent editors rendering one 30 Hz frame
  wdf_phase90_gui::WdfPhase90GuiRenderer multiUi[4];
  for (auto& u : multiUi) {
    u.setCallbacks(uiCb);
    u.render();
  }
  std::vector<double> gui4Samples;
  gui4Samples.reserve(60);
  for (int f = 0; f < 60; ++f) {
    const auto t0 = std::chrono::steady_clock::now();
    for (auto& u : multiUi) u.render();
    const auto t1 = std::chrono::steady_clock::now();
    gui4Samples.push_back(std::chrono::duration<double, std::milli>(t1 - t0).count());
  }
  const TimingStats gui4Stats = computeStats(gui4Samples);

  const double plateCacheSpeedup =
      (guiAnimStats.avgMs > 0.0) ? (guiColdStats.avgMs / guiAnimStats.avgMs) : 0.0;
  const double editorFbMemMb =
      static_cast<double>(wdf_phase90_gui::kLogicalWidth * wdf_phase90_gui::kLogicalHeight * 4u * 2u) /
      (1024.0 * 1024.0);

  if (jsonMode) {
    auto printStats = [](const TimingStats& s) {
      std::printf(
          "\"avgMs\": %.6f, \"medianMs\": %.6f, \"p95Ms\": %.6f, \"p99Ms\": %.6f, \"maxMs\": %.6f",
          s.avgMs, s.medianMs, s.p95Ms, s.p99Ms, s.maxMs);
    };
    std::printf("{\n");
    std::printf("  \"pluginName\": \"%s\",\n", desc->name);
    std::printf("  \"pluginVersion\": \"%s\",\n", desc->version ? desc->version : "");
    std::printf("  \"createDestroyMs\": { ");
    printStats(createDestroyStats);
    std::printf(" },\n");
    std::printf("  \"dspSingleInstance\": [\n");
    for (size_t i = 0; i < dspResults.size(); ++i) {
      const auto& r = dspResults[i];
      std::printf("    {\"sampleRateHz\": %.0f, \"blockSize\": %u, \"budgetMs\": %.4f, ",
                  r.sampleRate, r.blockSize, r.budgetMs);
      printStats(r.stats);
      std::printf(", \"budgetUtilizationPct\": %.4f, \"realtimeFactor\": %.2f}%s\n", r.budgetPct,
                  r.realtimeFactor, (i + 1 < dspResults.size()) ? "," : "");
    }
    std::printf("  ],\n");
    std::printf("  \"dspMultiInstance48k128\": [\n");
    for (size_t i = 0; i < multiResults.size(); ++i) {
      const auto& r = multiResults[i];
      std::printf("    {\"instances\": %u, \"budgetMs\": %.4f, ", r.instanceCount, r.budgetMs);
      printStats(r.stats);
      std::printf(", \"budgetUtilizationPct\": %.4f, \"perInstanceAvgMs\": %.6f, \"rssDeltaMb\": %.3f}%s\n",
                  r.budgetPct, r.perInstanceAvgMs, r.rssDeltaMb,
                  (i + 1 < multiResults.size()) ? "," : "");
    }
    std::printf("  ],\n");
    std::printf("  \"guiRenderer\": {\n");
    std::printf("    \"logicalSize\": \"%ux%u\",\n", wdf_phase90_gui::kLogicalWidth,
                wdf_phase90_gui::kLogicalHeight);
    std::printf("    \"targetFps\": 30,\n");
    std::printf("    \"frameBudgetMs\": 33.3333,\n");
    std::printf("    \"editorBufferMemoryMb\": %.3f,\n", editorFbMemMb);
    std::printf("    \"plateCacheSpeedup\": %.2f,\n", plateCacheSpeedup);
    std::printf("    \"coldFirstFrameWithChassisBuild\": { ");
    printStats(guiColdStats);
    std::printf(" },\n");
    std::printf("    \"steadyAnimatedFrame30Hz\": { ");
    printStats(guiAnimStats);
    std::printf(", \"cpuPctAt30Hz\": %.3f },\n", (guiAnimStats.avgMs / 33.333333) * 100.0);
    std::printf("    \"continuousKnobDragFrame\": { ");
    printStats(guiDragStats);
    std::printf(", \"cpuPctAt30Hz\": %.3f },\n", (guiDragStats.avgMs / 33.333333) * 100.0);
    std::printf("    \"fourOpenEditorsCombinedFrame\": { ");
    printStats(gui4Stats);
    std::printf(", \"cpuPctAt30Hz\": %.3f }\n", (gui4Stats.avgMs / 33.333333) * 100.0);
    std::printf("  }\n");
    std::printf("}\n");
  } else {
    std::printf("=== M6 Desktop Performance Benchmark (%s v%s) ===\n", desc->name,
                desc->version ? desc->version : "");
    std::printf("Create/Destroy : avg=%.4f ms  p95=%.4f ms  max=%.4f ms\n",
                createDestroyStats.avgMs, createDestroyStats.p95Ms, createDestroyStats.maxMs);
    std::printf("\n[Single Stereo Instance DSP]\n");
    for (const auto& r : dspResults) {
      std::printf("  %6.0f Hz / %3u f | budget=%6.3f ms | avg=%.5f med=%.5f p95=%.5f p99=%.5f max=%.5f ms | %6.3f%% | %6.1fx RT\n",
                  r.sampleRate, r.blockSize, r.budgetMs, r.stats.avgMs, r.stats.medianMs,
                  r.stats.p95Ms, r.stats.p99Ms, r.stats.maxMs, r.budgetPct, r.realtimeFactor);
    }
    std::printf("\n[Multi-Instance Scaling @ 48 kHz / 128 f]\n");
    for (const auto& r : multiResults) {
      std::printf("  %2u instances | avg=%.5f med=%.5f p95=%.5f p99=%.5f max=%.5f ms | %6.3f%% budget | %.5f ms/inst\n",
                  r.instanceCount, r.stats.avgMs, r.stats.medianMs, r.stats.p95Ms, r.stats.p99Ms,
                  r.stats.maxMs, r.budgetPct, r.perInstanceAvgMs);
    }
    std::printf("\n[GUI Renderer 960x500 (30 Hz = 33.33 ms budget, %.2f MB/editor)]\n", editorFbMemMb);
    std::printf("  Cold 1st frame (paintChassis): avg=%.3f ms  max=%.3f ms\n", guiColdStats.avgMs,
                guiColdStats.maxMs);
    std::printf("  Cached animated frame (30Hz) : avg=%.3f ms  p95=%.3f ms  max=%.3f ms (%.2f%% @ 30Hz, %.2fx vs cold)\n",
                guiAnimStats.avgMs, guiAnimStats.p95Ms, guiAnimStats.maxMs,
                (guiAnimStats.avgMs / 33.333333) * 100.0, plateCacheSpeedup);
    std::printf("  Continuous drag + render     : avg=%.3f ms  p95=%.3f ms  max=%.3f ms (%.2f%% @ 30Hz)\n",
                guiDragStats.avgMs, guiDragStats.p95Ms, guiDragStats.maxMs,
                (guiDragStats.avgMs / 33.333333) * 100.0);
    std::printf("  4 open editors combined      : avg=%.3f ms  p95=%.3f ms  max=%.3f ms (%.2f%% @ 30Hz)\n",
                gui4Stats.avgMs, gui4Stats.p95Ms, gui4Stats.maxMs,
                (gui4Stats.avgMs / 33.333333) * 100.0);
  }

  entry->deinit();
  return 0;
}
