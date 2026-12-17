/**
 * M5 Numerical Precision Study (float64 vs. Mixed-Precision vs. float32) & SIMD Benchmark
 *
 * Evaluates `WdfCoreF64` (<double,double>), `WdfCoreMixed` (<float,double>),
 * `WdfCoreF32` (<float,float>), and `MXRPhase90Wdf4ChBatchF32` across:
 *   1. Waveform fidelity (SNR dB, NRMSE %, max abs err, residual DC mV, spectral MAE dB)
 *      at 44.1 / 48 / 96 kHz across Paper Reference sine, 12-tone broadband, and Vintage Musical+FB
 *   2. Frozen-LFO notch frequency accuracy (12 phases @ 48 & 96 kHz: max Hz, max %, max depth dB)
 *   3. Long-duration (10.0 s) DC stability, silence limit-cycle noise floor & LFO phase drift
 *   4. 128-sample render quantum throughput + 4-channel scalar vs SoA SIMD vectorization speedup
 *
 * Emits structured JSON to stdout for `scripts/run-precision-study.ts`.
 */

#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "wdf_phase90_core.hpp"
#include "wdf_phase90_simd_batch.hpp"

namespace {

using wdf_phase90::kPi;
using wdf_phase90::MXRPhase90Wdf4ChBatchF32;
using wdf_phase90::WdfCoreF32;
using wdf_phase90::WdfCoreF64;
using wdf_phase90::WdfCoreMixed;

struct AccuracyMetrics {
  double snrDb = 0.0;
  double nrmsePct = 0.0;
  double maxAbsErr = 0.0;
  double dcDiffMv = 0.0;
  double peakSpectralErrDb = 0.0;
  bool allFinite = true;
};

struct ScenarioRow {
  std::string scenario;
  int sampleRate = 48000;
  std::string precision;
  AccuracyMetrics m;
};

struct NotchRow {
  int sampleRate = 48000;
  std::string precision;
  double maxNotchFreqErrHz = 0.0;
  double maxNotchFreqErrPct = 0.0;
  double maxNotchDepthErrDb = 0.0;
};

struct DriftRow {
  int sampleRate = 48000;
  std::string precision;
  double silenceDcOffsetMv = 0.0;
  double silenceNoiseFloorDbfs = -180.0;
  double lfoPhaseDriftDeg10s = 0.0;
  bool allFinite = true;
};

struct BenchRow {
  std::string name;
  int sampleRate = 48000;
  double avgQuantumMs = 0.0;
  double budgetPct = 0.0;
  double realtimeFactor = 0.0;
};

// Evaluate Hann-windowed DFT magnitude at a single frequency (Goertzel / direct trig)
double evalToneMagDb(const std::vector<double>& x, double fs, double freqHz) {
  const size_t n = x.size();
  double re = 0.0, im = 0.0, wSum = 0.0;
  const double wStep = 2.0 * kPi * freqHz / fs;
  const double nMinus1 = static_cast<double>(n - 1);
  for (size_t i = 0; i < n; ++i) {
    const double win = 0.5 * (1.0 - std::cos(2.0 * kPi * static_cast<double>(i) / nMinus1));
    const double s = x[i] * win;
    const double ang = wStep * static_cast<double>(i);
    re += s * std::cos(ang);
    im -= s * std::sin(ang);
    wSum += win;
  }
  const double mag = (2.0 * std::sqrt(re * re + im * im)) / (wSum > 0.0 ? wSum : 1.0);
  return 20.0 * std::log10(mag > 1e-12 ? mag : 1e-12);
}

AccuracyMetrics compareAgainstRef(const std::vector<double>& ref,
                                  const std::vector<double>& cand,
                                  double fs,
                                  const std::vector<double>& probeFreqs) {
  AccuracyMetrics out;
  const size_t n = ref.size();
  double sigEnergy = 0.0;
  double errEnergy = 0.0;
  double sumRef = 0.0;
  double sumCand = 0.0;

  for (size_t i = 0; i < n; ++i) {
    const double r = ref[i];
    const double c = cand[i];
    if (!std::isfinite(c)) out.allFinite = false;
    const double e = c - r;
    const double ae = std::fabs(e);
    if (ae > out.maxAbsErr) out.maxAbsErr = ae;
    sigEnergy += r * r;
    errEnergy += e * e;
    sumRef += r;
    sumCand += c;
  }

  if (errEnergy <= 1e-30) {
    out.snrDb = 300.0;
    out.nrmsePct = 0.0;
  } else {
    out.snrDb = 10.0 * std::log10((sigEnergy > 1e-30 ? sigEnergy : 1e-30) / errEnergy);
    out.nrmsePct = 100.0 * std::sqrt(errEnergy / (sigEnergy > 1e-30 ? sigEnergy : 1e-30));
  }
  out.dcDiffMv = std::fabs((sumCand - sumRef) / static_cast<double>(n)) * 1000.0;

  // Evaluate spectral magnitude difference on active probe bins
  double maxSpecErr = 0.0;
  for (double f : probeFreqs) {
    if (f >= fs * 0.45) continue;
    const double mRef = evalToneMagDb(ref, fs, f);
    const double mCand = evalToneMagDb(cand, fs, f);
    if (mRef > -60.0) {
      const double diff = std::fabs(mCand - mRef);
      if (diff > maxSpecErr) maxSpecErr = diff;
    }
  }
  out.peakSpectralErrDb = maxSpecErr;
  return out;
}

template <typename CoreT>
void configureScenario(CoreT& core, const std::string& scenario, double fs) {
  core.prepareChecked(fs);
  if (scenario == "vintage_musical_fb") {
    core.setParameterChecked(10, 1.0); // vintage_musical
    core.setParameterChecked(11, 1.0); // smooth_musical JFET
    core.setParameterChecked(14, 1.0); // curved_analog LFO
    core.setParameterChecked(0, 1.4);  // 1.4 Hz
    core.setParameterChecked(4, 0.22); // 22% feedback
    core.setParameterChecked(13, 1.0); // feedback ON
    core.setParameterChecked(15, 0.03); // 3% JFET spread
    core.setParameterChecked(16, 1.0);  // analog warmth ON
  } else {
    core.setParameterChecked(10, 0.0); // paper_reference
    core.setParameterChecked(0, 2.0);
  }
  core.reset(true);
}

std::vector<double> buildSignal(const std::string& scenario, double fs, size_t n, std::vector<double>& probeFreqs) {
  std::vector<double> x(n, 0.0);
  probeFreqs.clear();
  if (scenario == "paper_ref_sine_1khz") {
    probeFreqs = {1000.0, 2000.0, 3000.0};
    for (size_t i = 0; i < n; ++i) {
      x[i] = std::sin(2.0 * kPi * 1000.0 * static_cast<double>(i) / fs);
    }
  } else {
    // 12 log-spaced tones 120 Hz .. 8000 Hz (broadband guitar/synth spectrum)
    for (int k = 0; k < 12; ++k) {
      probeFreqs.push_back(120.0 * std::pow(8000.0 / 120.0, static_cast<double>(k) / 11.0));
    }
    const double amp = 0.40 / std::sqrt(static_cast<double>(probeFreqs.size()));
    for (size_t i = 0; i < n; ++i) {
      const double t = static_cast<double>(i) / fs;
      double s = 0.0;
      for (size_t k = 0; k < probeFreqs.size(); ++k) {
        s += std::sin(2.0 * kPi * probeFreqs[k] * t + static_cast<double>(k) * 0.73);
      }
      x[i] = s * amp;
    }
  }
  return x;
}

template <typename CoreT>
std::pair<double, double> measureFirstNotch(double fs, double frozenPhase) {
  CoreT core;
  core.prepareChecked(fs);
  core.setParameterChecked(10, 0.0);
  core.setParameterChecked(23, 1.0);         // LFO_FROZEN = true
  core.setParameterChecked(24, frozenPhase); // LFO_FROZEN_PHASE
  core.reset(true);

  // Settle DC equilibrium for 256 samples, then capture 4096-sample impulse response
  for (int i = 0; i < 256; ++i) (void)core.processSample(static_cast<typename CoreT::signal_type>(0.0));

  constexpr size_t kIrLen = 4096;
  std::vector<double> ir(kIrLen, 0.0);
  for (size_t i = 0; i < kIrLen; ++i) {
    const double imp = (i == 0) ? 0.1 : 0.0; // small-signal 0.1 V impulse for linear transfer function
    ir[i] = static_cast<double>(core.processSample(static_cast<typename CoreT::signal_type>(imp))) / 0.1;
  }

  // Evaluate |H(f)| across 120 Hz .. 3500 Hz in 240 log-spaced bins to locate deep notch #1
  auto evalHMagDb = [&](double freqHz) {
    double re = 0.0, im = 0.0;
    const double w = 2.0 * kPi * freqHz / fs;
    for (size_t i = 0; i < kIrLen; ++i) {
      const double ang = w * static_cast<double>(i);
      re += ir[i] * std::cos(ang);
      im -= ir[i] * std::sin(ang);
    }
    const double mag = std::sqrt(re * re + im * im);
    return 20.0 * std::log10(mag > 1e-9 ? mag : 1e-9);
  };

  double bestFreq = 500.0;
  double bestDb = 100.0;
  constexpr int kCoarse = 240;
  for (int k = 0; k <= kCoarse; ++k) {
    const double f = 120.0 * std::pow(3500.0 / 120.0, static_cast<double>(k) / static_cast<double>(kCoarse));
    const double db = evalHMagDb(f);
    if (db < bestDb) {
      bestDb = db;
      bestFreq = f;
    }
  }
  // Fine golden-section refinement around bestFreq (+/- 3%)
  double lo = bestFreq * 0.96;
  double hi = bestFreq * 1.04;
  for (int it = 0; it < 20; ++it) {
    const double m1 = lo + (hi - lo) * 0.381966;
    const double m2 = hi - (hi - lo) * 0.381966;
    if (evalHMagDb(m1) < evalHMagDb(m2)) {
      hi = m2;
    } else {
      lo = m1;
    }
  }
  const double refinedF = 0.5 * (lo + hi);
  return {refinedF, evalHMagDb(refinedF)};
}

template <typename CoreT>
DriftRow runDriftTest(const std::string& label, int fsInt, double refFinalPhase) {
  const double fs = static_cast<double>(fsInt);
  const size_t totalSamples = static_cast<size_t>(fsInt) * 10u; // 10.0 seconds continuous
  const size_t burstSamples = static_cast<size_t>(fsInt) / 2u;  // 0.5 s excitation
  const size_t tailSamples = static_cast<size_t>(fsInt);        // final 1.0 s silence window

  CoreT core;
  core.prepareChecked(fs);
  core.setParameterChecked(10, 0.0);
  core.setParameterChecked(0, 1.5); // 1.5 Hz -> exactly 15.0 full cycles in 10 s
  core.reset(true);

  DriftRow row;
  row.sampleRate = fsInt;
  row.precision = label;

  double tailSum = 0.0;
  double tailSqSum = 0.0;
  const size_t tailStart = totalSamples - tailSamples;

  for (size_t i = 0; i < totalSamples; ++i) {
    double vin = 0.0;
    if (i < burstSamples) {
      const double env = 1.0 - static_cast<double>(i) / static_cast<double>(burstSamples);
      vin = 0.5 * env * std::sin(2.0 * kPi * 330.0 * static_cast<double>(i) / fs);
    }
    const double y = static_cast<double>(core.processSample(static_cast<typename CoreT::signal_type>(vin)));
    if (!std::isfinite(y)) row.allFinite = false;
    if (i >= tailStart) {
      tailSum += y;
      tailSqSum += y * y;
    }
  }

  const double meanTail = tailSum / static_cast<double>(tailSamples);
  const double rmsTail = std::sqrt(tailSqSum / static_cast<double>(tailSamples));
  row.silenceDcOffsetMv = std::fabs(meanTail) * 1000.0;
  row.silenceNoiseFloorDbfs = (rmsTail > 1e-12) ? (20.0 * std::log10(rmsTail)) : -240.0;

  double dPhase = core.getLfoPhase() - refFinalPhase;
  while (dPhase > 0.5) dPhase -= 1.0;
  while (dPhase < -0.5) dPhase += 1.0;
  row.lfoPhaseDriftDeg10s = std::fabs(dPhase) * 360.0;
  return row;
}

template <typename CoreT>
BenchRow benchmarkMono(const std::string& name, int fsInt, bool vintage) {
  const double fs = static_cast<double>(fsInt);
  constexpr size_t kQ = 128;
  constexpr int kWarmup = 400;
  constexpr int kIters = 10000;

  CoreT core;
  core.prepareChecked(fs);
  if (vintage) {
    core.setParameterChecked(10, 1.0);
    core.setParameterChecked(4, 0.22);
    core.setParameterChecked(13, 1.0);
  }
  core.reset(true);

  std::vector<float> in(kQ), out(kQ);
  for (size_t i = 0; i < kQ; ++i) {
    in[i] = static_cast<float>(0.45 * std::sin(2.0 * kPi * 440.0 * static_cast<double>(i) / fs));
  }

  for (int w = 0; w < kWarmup; ++w) core.processBlockF32Checked(in.data(), out.data(), kQ);
  volatile float sink = 0.0f;
  const auto t0 = std::chrono::steady_clock::now();
  for (int it = 0; it < kIters; ++it) {
    core.processBlockF32Checked(in.data(), out.data(), kQ);
    sink = out[kQ - 1];
  }
  const auto t1 = std::chrono::steady_clock::now();
  (void)sink;

  const double avgMs = std::chrono::duration<double, std::milli>(t1 - t0).count() / static_cast<double>(kIters);
  const double budgetMs = (static_cast<double>(kQ) / fs) * 1000.0;
  return {name, fsInt, avgMs, (avgMs / budgetMs) * 100.0, budgetMs / avgMs};
}

} // namespace

int main() {
  const int sampleRates[3] = {44100, 48000, 96000};
  const std::string scenarios[3] = {"paper_ref_sine_1khz", "paper_ref_multitone", "vintage_musical_fb"};

  std::vector<ScenarioRow> scenarioRows;

  // 1. Waveform & Spectral Accuracy across 44.1 / 48 / 96 kHz
  for (int fsInt : sampleRates) {
    const double fs = static_cast<double>(fsInt);
    const size_t n = static_cast<size_t>(fsInt); // 1.0 s each
    for (const auto& sc : scenarios) {
      std::vector<double> probeFreqs;
      const std::vector<double> input = buildSignal(sc, fs, n, probeFreqs);

      WdfCoreF64 c64;
      WdfCoreMixed cMix;
      WdfCoreF32 c32;
      configureScenario(c64, sc, fs);
      configureScenario(cMix, sc, fs);
      configureScenario(c32, sc, fs);

      std::vector<double> out64(n), outMix(n), out32(n);
      c64.processBlockF64Checked(input.data(), out64.data(), n);
      cMix.processBlockF64Checked(input.data(), outMix.data(), n);
      c32.processBlockF64Checked(input.data(), out32.data(), n);

      scenarioRows.push_back({sc, fsInt, "mixed_f32_f64state", compareAgainstRef(out64, outMix, fs, probeFreqs)});
      scenarioRows.push_back({sc, fsInt, "float32", compareAgainstRef(out64, out32, fs, probeFreqs)});
    }
  }

  // 2. Frozen-LFO Notch Accuracy Sweep (12 phases @ 48 & 96 kHz)
  std::vector<NotchRow> notchRows;
  for (int fsInt : {48000, 96000}) {
    const double fs = static_cast<double>(fsInt);
    NotchRow nMix{fsInt, "mixed_f32_f64state", 0.0, 0.0, 0.0};
    NotchRow nF32{fsInt, "float32", 0.0, 0.0, 0.0};
    for (int p = 0; p < 12; ++p) {
      const double ph = static_cast<double>(p) / 12.0;
      const auto r64 = measureFirstNotch<WdfCoreF64>(fs, ph);
      const auto rMix = measureFirstNotch<WdfCoreMixed>(fs, ph);
      const auto r32 = measureFirstNotch<WdfCoreF32>(fs, ph);

      const double fErrMix = std::fabs(rMix.first - r64.first);
      const double pErrMix = (r64.first > 1.0) ? (100.0 * fErrMix / r64.first) : 0.0;
      const double dErrMix = std::fabs(rMix.second - r64.second);
      if (fErrMix > nMix.maxNotchFreqErrHz) nMix.maxNotchFreqErrHz = fErrMix;
      if (pErrMix > nMix.maxNotchFreqErrPct) nMix.maxNotchFreqErrPct = pErrMix;
      if (dErrMix > nMix.maxNotchDepthErrDb) nMix.maxNotchDepthErrDb = dErrMix;

      const double fErr32 = std::fabs(r32.first - r64.first);
      const double pErr32 = (r64.first > 1.0) ? (100.0 * fErr32 / r64.first) : 0.0;
      const double dErr32 = std::fabs(r32.second - r64.second);
      if (fErr32 > nF32.maxNotchFreqErrHz) nF32.maxNotchFreqErrHz = fErr32;
      if (pErr32 > nF32.maxNotchFreqErrPct) nF32.maxNotchFreqErrPct = pErr32;
      if (dErr32 > nF32.maxNotchDepthErrDb) nF32.maxNotchDepthErrDb = dErr32;
    }
    notchRows.push_back(nMix);
    notchRows.push_back(nF32);
  }

  // 3. Long-Duration (10 s) DC Stability, Silence Noise Floor & LFO Phase Drift
  std::vector<DriftRow> driftRows;
  for (int fsInt : {48000, 96000}) {
    WdfCoreF64 refDrift;
    refDrift.prepareChecked(static_cast<double>(fsInt));
    refDrift.setParameterChecked(10, 0.0);
    refDrift.setParameterChecked(0, 1.5);
    refDrift.reset(true);
    const size_t totalSamples = static_cast<size_t>(fsInt) * 10u;
    const size_t burstSamples = static_cast<size_t>(fsInt) / 2u;
    for (size_t i = 0; i < totalSamples; ++i) {
      double vin = 0.0;
      if (i < burstSamples) {
        const double env = 1.0 - static_cast<double>(i) / static_cast<double>(burstSamples);
        vin = 0.5 * env * std::sin(2.0 * kPi * 330.0 * static_cast<double>(i) / static_cast<double>(fsInt));
      }
      (void)refDrift.processSample(vin);
    }
    const double refPhase = refDrift.getLfoPhase();

    driftRows.push_back(runDriftTest<WdfCoreF64>("float64", fsInt, refPhase));
    driftRows.push_back(runDriftTest<WdfCoreMixed>("mixed_f32_f64state", fsInt, refPhase));
    driftRows.push_back(runDriftTest<WdfCoreF32>("float32", fsInt, refPhase));
  }

  // 4. Throughput Benchmarks (128-sample quantum)
  std::vector<BenchRow> benches;
  benches.push_back(benchmarkMono<WdfCoreF64>("mono_f64_paper_48k", 48000, false));
  benches.push_back(benchmarkMono<WdfCoreMixed>("mono_mixed_paper_48k", 48000, false));
  benches.push_back(benchmarkMono<WdfCoreF32>("mono_f32_paper_48k", 48000, false));
  benches.push_back(benchmarkMono<WdfCoreF64>("mono_f64_paper_96k", 96000, false));
  benches.push_back(benchmarkMono<WdfCoreMixed>("mono_mixed_paper_96k", 96000, false));
  benches.push_back(benchmarkMono<WdfCoreF32>("mono_f32_paper_96k", 96000, false));
  benches.push_back(benchmarkMono<WdfCoreF64>("mono_f64_vintage_48k", 48000, true));
  benches.push_back(benchmarkMono<WdfCoreMixed>("mono_mixed_vintage_48k", 48000, true));
  benches.push_back(benchmarkMono<WdfCoreF32>("mono_f32_vintage_48k", 48000, true));

  // 5. 4-Channel Scalar vs 4-Lane SoA SIMD Batch Benchmark & Parity @ 48 kHz
  double simdScalar4ChMs = 0.0;
  double simdBatch4ChMs = 0.0;
  double simdBatchParityMaxErr = 0.0;
  {
    constexpr double fs = 48000.0;
    constexpr size_t kQ = 128;
    constexpr int kIters = 6000;

    WdfCoreF32 scalar4[4];
    MXRPhase90Wdf4ChBatchF32 batch4;
    batch4.prepareChecked(fs);
    for (int l = 0; l < 4; ++l) {
      scalar4[l].prepareChecked(fs);
      scalar4[l].setLfoPhase(static_cast<double>(l) * 0.25);
      batch4.setLanePhase(l, static_cast<float>(l) * 0.25f);
    }

    std::vector<float> in[4], outSc[4], outBt[4];
    for (int l = 0; l < 4; ++l) {
      in[l].resize(kQ);
      outSc[l].resize(kQ);
      outBt[l].resize(kQ);
      for (size_t i = 0; i < kQ; ++i) {
        in[l][i] = static_cast<float>(0.4 * std::sin(2.0 * kPi * (300.0 + 170.0 * l) * static_cast<double>(i) / fs));
      }
    }

    // Verify 4-lane batch matches 4x scalar WdfCoreF32 closely
    for (int l = 0; l < 4; ++l) scalar4[l].processBlockF32Checked(in[l].data(), outSc[l].data(), kQ);
    batch4.processBlock4Ch(in[0].data(), in[1].data(), in[2].data(), in[3].data(),
                           outBt[0].data(), outBt[1].data(), outBt[2].data(), outBt[3].data(), kQ);
    for (int l = 0; l < 4; ++l) {
      for (size_t i = 0; i < kQ; ++i) {
        const double e = std::fabs(static_cast<double>(outBt[l][i]) - static_cast<double>(outSc[l][i]));
        if (e > simdBatchParityMaxErr) simdBatchParityMaxErr = e;
      }
    }

    volatile float sink = 0.0f;
    const auto t0 = std::chrono::steady_clock::now();
    for (int it = 0; it < kIters; ++it) {
      for (int l = 0; l < 4; ++l) {
        scalar4[l].processBlockF32Checked(in[l].data(), outSc[l].data(), kQ);
      }
      sink = outSc[3][kQ - 1];
    }
    const auto t1 = std::chrono::steady_clock::now();
    for (int it = 0; it < kIters; ++it) {
      batch4.processBlock4Ch(in[0].data(), in[1].data(), in[2].data(), in[3].data(),
                             outBt[0].data(), outBt[1].data(), outBt[2].data(), outBt[3].data(), kQ);
      sink = outBt[3][kQ - 1];
    }
    const auto t2 = std::chrono::steady_clock::now();
    (void)sink;

    simdScalar4ChMs = std::chrono::duration<double, std::milli>(t1 - t0).count() / static_cast<double>(kIters);
    simdBatch4ChMs = std::chrono::duration<double, std::milli>(t2 - t1).count() / static_cast<double>(kIters);
  }

  // Emit structured JSON
  std::printf("{\n");
  std::printf("  \"footprintsBytes\": {\n");
  std::printf("    \"float64\": %zu,\n", sizeof(WdfCoreF64));
  std::printf("    \"mixed_f32_f64state\": %zu,\n", sizeof(WdfCoreMixed));
  std::printf("    \"float32\": %zu,\n", sizeof(WdfCoreF32));
  std::printf("    \"simd_batch_4ch_f32\": %zu\n", sizeof(MXRPhase90Wdf4ChBatchF32));
  std::printf("  },\n");

  std::printf("  \"waveformAccuracy\": [\n");
  for (size_t i = 0; i < scenarioRows.size(); ++i) {
    const auto& r = scenarioRows[i];
    std::printf("    {\"scenario\": \"%s\", \"sampleRate\": %d, \"precision\": \"%s\", "
                "\"snrDb\": %.3f, \"nrmsePct\": %.6f, \"maxAbsErr\": %.6e, "
                "\"dcDiffMv\": %.6f, \"peakSpectralErrDb\": %.4f, \"allFinite\": %s}%s\n",
                r.scenario.c_str(), r.sampleRate, r.precision.c_str(), r.m.snrDb, r.m.nrmsePct,
                r.m.maxAbsErr, r.m.dcDiffMv, r.m.peakSpectralErrDb,
                r.m.allFinite ? "true" : "false", (i + 1 < scenarioRows.size()) ? "," : "");
  }
  std::printf("  ],\n");

  std::printf("  \"notchAccuracy\": [\n");
  for (size_t i = 0; i < notchRows.size(); ++i) {
    const auto& r = notchRows[i];
    std::printf("    {\"sampleRate\": %d, \"precision\": \"%s\", \"maxNotchFreqErrHz\": %.4f, "
                "\"maxNotchFreqErrPct\": %.5f, \"maxNotchDepthErrDb\": %.4f}%s\n",
                r.sampleRate, r.precision.c_str(), r.maxNotchFreqErrHz, r.maxNotchFreqErrPct,
                r.maxNotchDepthErrDb, (i + 1 < notchRows.size()) ? "," : "");
  }
  std::printf("  ],\n");

  std::printf("  \"longDurationStability10s\": [\n");
  for (size_t i = 0; i < driftRows.size(); ++i) {
    const auto& r = driftRows[i];
    std::printf("    {\"sampleRate\": %d, \"precision\": \"%s\", \"silenceDcOffsetMv\": %.6f, "
                "\"silenceNoiseFloorDbfs\": %.2f, \"lfoPhaseDriftDeg10s\": %.6f, \"allFinite\": %s}%s\n",
                r.sampleRate, r.precision.c_str(), r.silenceDcOffsetMv, r.silenceNoiseFloorDbfs,
                r.lfoPhaseDriftDeg10s, r.allFinite ? "true" : "false",
                (i + 1 < driftRows.size()) ? "," : "");
  }
  std::printf("  ],\n");

  std::printf("  \"throughputBenchmarks128f\": [\n");
  for (size_t i = 0; i < benches.size(); ++i) {
    const auto& b = benches[i];
    std::printf("    {\"name\": \"%s\", \"sampleRate\": %d, \"avgQuantumMs\": %.6f, "
                "\"budgetPct\": %.4f, \"realtimeFactor\": %.2f}%s\n",
                b.name.c_str(), b.sampleRate, b.avgQuantumMs, b.budgetPct, b.realtimeFactor,
                (i + 1 < benches.size()) ? "," : "");
  }
  std::printf("  ],\n");

  const double simdSpeedup = (simdBatch4ChMs > 0.0) ? (simdScalar4ChMs / simdBatch4ChMs) : 0.0;
  std::printf("  \"simd4ChComparison48k\": {\n");
  std::printf("    \"scalar4ChAvgQuantumMs\": %.6f,\n", simdScalar4ChMs);
  std::printf("    \"soaSimd4ChAvgQuantumMs\": %.6f,\n", simdBatch4ChMs);
  std::printf("    \"speedupFactor\": %.3f,\n", simdSpeedup);
  std::printf("    \"parityMaxAbsErrVsScalarF32\": %.6e\n", simdBatchParityMaxErr);
  std::printf("  }\n");
  std::printf("}\n");
  return 0;
}
