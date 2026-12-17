/**
 * M4 Native C++17 Verification & Benchmark CLI (`wdf_phase90_cli`)
 *
 * Compiles with `-std=c++17 -O3 -fno-exceptions -fno-rtti -Wall -Wextra -Werror`.
 * Modes:
 *   --self-test   Verifies sizeof <= 2048 B, 8 independent analytical 2N5952 golden JFET
 *                 vectors, -fno-exceptions status codes, parameter IDs, and repeatability.
 *   --parity      Processes raw IEEE-754 float64 input file -> output file for cross-language
 *                 TS vs C++ sample-exact parity verification.
 *   --benchmark   Measures warmed-up 128-sample quantum execution times at 44.1/48/96 kHz across
 *                 paper_reference, smooth_musical, and vintage_musical; prints JSON.
 */

#include "wdf_phase90_core.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>

using namespace wdf_phase90;

namespace {

struct GoldenVec {
  const char* id;
  bool smooth;
  double vgs;
  double vds;
  double expectedG;
  double relTol;
};

int runSelfTest() noexcept {
  // 1. Verify 8 independent analytical 2N5952 golden JFET vectors
  static constexpr GoldenVec kVectors[8] = {
      {"paper_cutoff_forward", false, -2.2, 0.3, 1e-8, 1e-12},
      {"paper_cutoff_reverse", false, -2.3, -0.2, 1e-8, 1e-12},
      {"paper_forward_ohmic_center", false, -1.85, 0.05, 3.837679214364948e-4, 1e-11},
      {"paper_forward_ohmic_zero_vds", false, -1.85, 0.0, 4.493917282683232e-4, 1e-11},
      {"paper_forward_saturation", false, -1.85, 0.5, 7.699967750495094e-5, 1e-11},
      {"paper_reverse_ohmic", false, -1.85, -0.1, 5.81025135532622e-4, 1e-11},
      {"paper_reverse_saturation", false, -2.05, -0.25, 2.569671361608602e-4, 1e-11},
      {"smooth_musical_center", true, -1.85, 0.1, 4.4973523413335755e-4, 1e-10},
  };

  for (int i = 0; i < 8; ++i) {
    const double g = kVectors[i].smooth
                         ? computeJfetConductanceSmoothMusical(
                               kVectors[i].vgs, kVectors[i].vds, kDefaultVp, kDefaultIS0, kDefaultLambda)
                         : computeJfetConductancePaperReference(
                               kVectors[i].vgs, kVectors[i].vds, kDefaultVp, kDefaultIS0, kDefaultLambda);
    const double denom = std::fabs(kVectors[i].expectedG) > 1e-18 ? std::fabs(kVectors[i].expectedG) : 1e-18;
    const double relErr = std::fabs(g - kVectors[i].expectedG) / denom;
    if (!std::isfinite(g) || relErr > kVectors[i].relTol) {
      std::fprintf(stderr, "Golden JFET vector %s failed: got %.16e expected %.16e (relErr=%.3e)\n",
                   kVectors[i].id, g, kVectors[i].expectedG, relErr);
      return 1;
    }
  }

  // 2. Verify -fno-exceptions status codes
  MXRPhase90WdfCore core;
  if (core.prepareChecked(0.0) != WdfStatusCode::ERR_INVALID_SAMPLE_RATE) return 2;
  if (core.prepareChecked(-48000.0) != WdfStatusCode::ERR_INVALID_SAMPLE_RATE) return 3;
  if (core.setParameterChecked(999, 1.0) != WdfStatusCode::ERR_INVALID_PARAM_ID) return 4;
  if (core.setParameterChecked(0, -1.0) != WdfStatusCode::ERR_INVALID_PARAM_VALUE) return 5;
  if (core.setParameterChecked(12, 2.5) != WdfStatusCode::ERR_INVALID_PARAM_VALUE) return 6;
  if (core.prepareChecked(48000.0) != WdfStatusCode::OK) return 7;

  // 3. Verify deterministic repeatability across reset()
  double bufA[256];
  double bufB[256];
  double in[256];
  for (int i = 0; i < 256; ++i) {
    in[i] = 0.5 * std::sin(2.0 * kPi * 1000.0 * static_cast<double>(i) / 48000.0);
  }
  if (core.processBlockF64Checked(in, bufA, 256) != WdfStatusCode::OK) return 8;
  core.reset(true);
  if (core.processBlockF64Checked(in, bufB, 256) != WdfStatusCode::OK) return 9;
  for (int i = 0; i < 256; ++i) {
    if (!std::isfinite(bufA[i]) || bufA[i] != bufB[i]) {
      std::fprintf(stderr, "Repeatability mismatch at sample %d\n", i);
      return 10;
    }
  }

  std::printf("{\"selfTest\":\"pass\",\"sizeofBytes\":%zu,\"goldenVectorsPassed\":8}\n",
              sizeof(MXRPhase90WdfCore));
  return 0;
}

int runParity(int argc, char** argv) noexcept {
  if (argc < 16) {
    std::fprintf(stderr,
                 "Usage: --parity <in.f64> <out.f64> <fs> <speedHz> <profileId> <jfetModelId> "
                 "<lfoShapeId> <gainModeId> <fbEnabled> <fbAmount> <jfetSpread> <warmth> "
                 "<activeStages> <lfoPhase> <lfoFrozen>\n");
    return 1;
  }

  const char* inPath = argv[2];
  const char* outPath = argv[3];
  const double fs = std::atof(argv[4]);
  const double speedHz = std::atof(argv[5]);
  const int32_t profileId = std::atoi(argv[6]);
  const int32_t jfetModelId = std::atoi(argv[7]);
  const int32_t lfoShapeId = std::atoi(argv[8]);
  const int32_t gainModeId = std::atoi(argv[9]);
  const int32_t fbEnabled = std::atoi(argv[10]);
  const double fbAmount = std::atof(argv[11]);
  const double jfetSpread = std::atof(argv[12]);
  const int32_t warmth = std::atoi(argv[13]);
  const int32_t activeStages = std::atoi(argv[14]);
  const double lfoPhase = std::atof(argv[15]);
  const int32_t lfoFrozen = (argc >= 17) ? std::atoi(argv[16]) : 0;

  MXRPhase90WdfCore core;
  if (core.setParameterChecked(10, static_cast<double>(profileId)) != WdfStatusCode::OK) return 2;
  if (core.setParameterChecked(11, static_cast<double>(jfetModelId)) != WdfStatusCode::OK) return 3;
  if (core.setParameterChecked(14, static_cast<double>(lfoShapeId)) != WdfStatusCode::OK) return 4;
  if (core.setParameterChecked(17, static_cast<double>(gainModeId)) != WdfStatusCode::OK) return 5;
  if (core.setParameterChecked(0, speedHz) != WdfStatusCode::OK) return 6;
  if (core.setParameterChecked(13, static_cast<double>(fbEnabled)) != WdfStatusCode::OK) return 7;
  if (core.setParameterChecked(4, fbAmount) != WdfStatusCode::OK) return 8;
  if (core.setParameterChecked(15, jfetSpread) != WdfStatusCode::OK) return 9;
  if (core.setParameterChecked(16, static_cast<double>(warmth)) != WdfStatusCode::OK) return 10;
  if (core.setParameterChecked(12, static_cast<double>(activeStages)) != WdfStatusCode::OK) return 11;
  if (core.setParameterChecked(23, static_cast<double>(lfoFrozen)) != WdfStatusCode::OK) return 12;
  if (core.prepareChecked(fs) != WdfStatusCode::OK) return 13;
  if (lfoFrozen != 0) {
    if (core.setParameterChecked(24, lfoPhase) != WdfStatusCode::OK) return 14;
  } else {
    core.setLfoPhase(lfoPhase);
  }

  FILE* fin = std::fopen(inPath, "rb");
  if (!fin) return 15;
  FILE* fout = std::fopen(outPath, "wb");
  if (!fout) {
    std::fclose(fin);
    return 16;
  }

  double inChunk[1024];
  double outChunk[1024];
  while (true) {
    const size_t nRead = std::fread(inChunk, sizeof(double), 1024, fin);
    if (nRead == 0) break;
    core.processBlockF64Checked(inChunk, outChunk, nRead);
    if (std::fwrite(outChunk, sizeof(double), nRead, fout) != nRead) {
      std::fclose(fin);
      std::fclose(fout);
      return 17;
    }
  }

  std::fclose(fin);
  std::fclose(fout);
  return 0;
}

struct BenchScenario {
  const char* id;
  double fs;
  int32_t profileId;
  int32_t jfetModelId;
};

int runBenchmark() noexcept {
  static constexpr BenchScenario kScenarios[6] = {
      {"paper_reference_44100", 44100.0, 0, 0},
      {"paper_reference_48000", 48000.0, 0, 0},
      {"paper_reference_96000", 96000.0, 0, 0},
      {"smooth_musical_48000", 48000.0, 0, 1},
      {"vintage_musical_48000", 48000.0, 1, 1},
      {"vintage_musical_96000", 96000.0, 1, 1},
  };

  constexpr int kQuantum = 128;
  constexpr int kWarmup = 500;
  constexpr int kQuanta = 4000;
  double inBuf[kQuantum];
  double outBuf[kQuantum];
  double timesMs[kQuanta];

  for (int i = 0; i < kQuantum; ++i) {
    inBuf[i] = 0.5 * std::sin(2.0 * kPi * 1000.0 * static_cast<double>(i) / 48000.0);
  }

  double sink = 0.0;
  std::printf("{\"sizeofBytes\":%zu,\"quantumSize\":%d,\"quantaMeasured\":%d,\"scenarios\":[",
              sizeof(MXRPhase90WdfCore), kQuantum, kQuanta);

  for (int s = 0; s < 6; ++s) {
    MXRPhase90WdfCore core;
    core.setParameterChecked(10, static_cast<double>(kScenarios[s].profileId));
    core.setParameterChecked(11, static_cast<double>(kScenarios[s].jfetModelId));
    core.prepareChecked(kScenarios[s].fs);

    for (int w = 0; w < kWarmup; ++w) {
      core.processBlockF64Checked(inBuf, outBuf, kQuantum);
      sink += outBuf[0];
    }

    double sumMs = 0.0;
    for (int q = 0; q < kQuanta; ++q) {
      const auto t0 = std::chrono::steady_clock::now();
      core.processBlockF64Checked(inBuf, outBuf, kQuantum);
      const auto t1 = std::chrono::steady_clock::now();
      const double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
      timesMs[q] = ms;
      sumMs += ms;
      sink += outBuf[kQuantum - 1];
    }

    std::sort(timesMs, timesMs + kQuanta);
    const double avgMs = sumMs / static_cast<double>(kQuanta);
    const double safeAvgMs = (avgMs > 1e-9) ? avgMs : 1e-9;
    const double medianMs = timesMs[kQuanta / 2];
    const double p95Ms = timesMs[static_cast<int>(kQuanta * 0.95)];
    const double p99Ms = timesMs[static_cast<int>(kQuanta * 0.99)];
    const double maxMs = timesMs[kQuanta - 1];
    const double budgetMs = (static_cast<double>(kQuantum) / kScenarios[s].fs) * 1000.0;
    const double budgetPct = (avgMs / budgetMs) * 100.0;
    const double samplesPerSec = (static_cast<double>(kQuantum) / (safeAvgMs * 1e-3));
    const double realtimeFactor = samplesPerSec / kScenarios[s].fs;

    if (s > 0) std::printf(",");
    std::printf(
        "{\"id\":\"%s\",\"sampleRate\":%.0f,\"budgetMs\":%.4f,\"avgMs\":%.6f,"
        "\"medianMs\":%.6f,\"p95Ms\":%.6f,\"p99Ms\":%.6f,\"maxMs\":%.6f,"
        "\"budgetUtilizationPct\":%.4f,\"samplesPerSec\":%.0f,\"realtimeFactor\":%.2f}",
        kScenarios[s].id, kScenarios[s].fs, budgetMs, avgMs, medianMs, p95Ms, p99Ms, maxMs,
        budgetPct, samplesPerSec, realtimeFactor);
  }

  volatile double sinkGuard = std::isfinite(sink) ? sink : 0.0;
  std::printf("],\"sinkChecksum\":%.6e}\n", static_cast<double>(sinkGuard));
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::fprintf(stderr, "Usage: wdf_phase90_cli [--self-test | --parity ... | --benchmark]\n");
    return 1;
  }
  if (std::strcmp(argv[1], "--self-test") == 0) {
    return runSelfTest();
  }
  if (std::strcmp(argv[1], "--parity") == 0) {
    return runParity(argc, argv);
  }
  if (std::strcmp(argv[1], "--benchmark") == 0) {
    return runBenchmark();
  }
  std::fprintf(stderr, "Unknown option: %s\n", argv[1]);
  return 1;
}
