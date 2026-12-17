#pragma once
/**
 * M5 4-Channel SIMD Batched Float32 WDF Core (Portable SSE / NEON / Scalar)
 *
 * Processes 4 independent MXR Phase 90 channels in lockstep using explicit 128-bit
 * 4-lane float32 SIMD vectors (`__m128` on x86_64 SSE, `float32x4_t` on ARM NEON,
 * or branchless 4-lane scalar fallback) with Structure-of-Arrays (`alignas(16)`) state.
 *
 * Designed to benchmark stereo/quad/polyphonic SIMD acceleration on desktop CPUs
 * and SIMD-capable MCUs (ARM Helium / ESP32-S3 & ESP32-P4 PIE).
 *
 * Zero heap allocations, `-fno-exceptions -fno-rtti` safe, setup inversions in float64.
 */

#include <cmath>
#include <cstddef>
#include <cstdint>

#if defined(__SSE__) || defined(_M_X64) || (defined(_M_IX86_FP) && _M_IX86_FP >= 1)
#define WDF_SIMD_SSE 1
#include <xmmintrin.h>
#elif defined(__ARM_NEON) || defined(__ARM_NEON__)
#define WDF_SIMD_NEON 1
#include <arm_neon.h>
#else
#define WDF_SIMD_SCALAR 1
#endif

#include "wdf_phase90_core.hpp"

namespace wdf_phase90 {

namespace simd_detail {

#if defined(WDF_SIMD_SSE)
struct Vec4f {
  __m128 v;

  static inline Vec4f splat(float x) noexcept { return {_mm_set1_ps(x)}; }
  static inline Vec4f load(const float* p) noexcept { return {_mm_load_ps(p)}; }
  static inline Vec4f set4(float a, float b, float c, float d) noexcept {
    return {_mm_set_ps(d, c, b, a)};
  }
  inline void store(float* p) const noexcept { _mm_store_ps(p, v); }

  inline Vec4f operator+(Vec4f o) const noexcept { return {_mm_add_ps(v, o.v)}; }
  inline Vec4f operator-(Vec4f o) const noexcept { return {_mm_sub_ps(v, o.v)}; }
  inline Vec4f operator*(Vec4f o) const noexcept { return {_mm_mul_ps(v, o.v)}; }
  inline Vec4f operator/(Vec4f o) const noexcept { return {_mm_div_ps(v, o.v)}; }
  inline Vec4f operator-() const noexcept { return {_mm_sub_ps(_mm_setzero_ps(), v)}; }

  static inline Vec4f max(Vec4f a, Vec4f b) noexcept { return {_mm_max_ps(a.v, b.v)}; }
  static inline Vec4f selectGt(Vec4f a, Vec4f b, Vec4f tVal, Vec4f fVal) noexcept {
    const __m128 m = _mm_cmpgt_ps(a.v, b.v);
    return {_mm_or_ps(_mm_and_ps(m, tVal.v), _mm_andnot_ps(m, fVal.v))};
  }
  static inline Vec4f selectGe(Vec4f a, Vec4f b, Vec4f tVal, Vec4f fVal) noexcept {
    const __m128 m = _mm_cmpge_ps(a.v, b.v);
    return {_mm_or_ps(_mm_and_ps(m, tVal.v), _mm_andnot_ps(m, fVal.v))};
  }
  static inline Vec4f selectLt(Vec4f a, Vec4f b, Vec4f tVal, Vec4f fVal) noexcept {
    const __m128 m = _mm_cmplt_ps(a.v, b.v);
    return {_mm_or_ps(_mm_and_ps(m, tVal.v), _mm_andnot_ps(m, fVal.v))};
  }
};
#elif defined(WDF_SIMD_NEON)
struct Vec4f {
  float32x4_t v;

  static inline Vec4f splat(float x) noexcept { return {vdupq_n_f32(x)}; }
  static inline Vec4f load(const float* p) noexcept { return {vld1q_f32(p)}; }
  static inline Vec4f set4(float a, float b, float c, float d) noexcept {
    alignas(16) float tmp[4] = {a, b, c, d};
    return {vld1q_f32(tmp)};
  }
  inline void store(float* p) const noexcept { vst1q_f32(p, v); }

  inline Vec4f operator+(Vec4f o) const noexcept { return {vaddq_f32(v, o.v)}; }
  inline Vec4f operator-(Vec4f o) const noexcept { return {vsubq_f32(v, o.v)}; }
  inline Vec4f operator*(Vec4f o) const noexcept { return {vmulq_f32(v, o.v)}; }
  inline Vec4f operator/(Vec4f o) const noexcept { return {vdivq_f32(v, o.v)}; }
  inline Vec4f operator-() const noexcept { return {vnegq_f32(v)}; }

  static inline Vec4f max(Vec4f a, Vec4f b) noexcept { return {vmaxq_f32(a.v, b.v)}; }
  static inline Vec4f selectGt(Vec4f a, Vec4f b, Vec4f tVal, Vec4f fVal) noexcept {
    return {vbslq_f32(vcgtq_f32(a.v, b.v), tVal.v, fVal.v)};
  }
  static inline Vec4f selectGe(Vec4f a, Vec4f b, Vec4f tVal, Vec4f fVal) noexcept {
    return {vbslq_f32(vcgeq_f32(a.v, b.v), tVal.v, fVal.v)};
  }
  static inline Vec4f selectLt(Vec4f a, Vec4f b, Vec4f tVal, Vec4f fVal) noexcept {
    return {vbslq_f32(vcltq_f32(a.v, b.v), tVal.v, fVal.v)};
  }
};
#else
struct Vec4f {
  alignas(16) float v[4];

  static inline Vec4f splat(float x) noexcept { return {{x, x, x, x}}; }
  static inline Vec4f load(const float* p) noexcept { return {{p[0], p[1], p[2], p[3]}}; }
  static inline Vec4f set4(float a, float b, float c, float d) noexcept { return {{a, b, c, d}}; }
  inline void store(float* p) const noexcept {
    p[0] = v[0]; p[1] = v[1]; p[2] = v[2]; p[3] = v[3];
  }

  inline Vec4f operator+(Vec4f o) const noexcept {
    return {{v[0] + o.v[0], v[1] + o.v[1], v[2] + o.v[2], v[3] + o.v[3]}};
  }
  inline Vec4f operator-(Vec4f o) const noexcept {
    return {{v[0] - o.v[0], v[1] - o.v[1], v[2] - o.v[2], v[3] - o.v[3]}};
  }
  inline Vec4f operator*(Vec4f o) const noexcept {
    return {{v[0] * o.v[0], v[1] * o.v[1], v[2] * o.v[2], v[3] * o.v[3]}};
  }
  inline Vec4f operator/(Vec4f o) const noexcept {
    return {{v[0] / o.v[0], v[1] / o.v[1], v[2] / o.v[2], v[3] / o.v[3]}};
  }
  inline Vec4f operator-() const noexcept { return {{-v[0], -v[1], -v[2], -v[3]}}; }

  static inline Vec4f max(Vec4f a, Vec4f b) noexcept {
    return {{a.v[0] > b.v[0] ? a.v[0] : b.v[0], a.v[1] > b.v[1] ? a.v[1] : b.v[1],
             a.v[2] > b.v[2] ? a.v[2] : b.v[2], a.v[3] > b.v[3] ? a.v[3] : b.v[3]}};
  }
  static inline Vec4f selectGt(Vec4f a, Vec4f b, Vec4f tVal, Vec4f fVal) noexcept {
    return {{a.v[0] > b.v[0] ? tVal.v[0] : fVal.v[0], a.v[1] > b.v[1] ? tVal.v[1] : fVal.v[1],
             a.v[2] > b.v[2] ? tVal.v[2] : fVal.v[2], a.v[3] > b.v[3] ? tVal.v[3] : fVal.v[3]}};
  }
  static inline Vec4f selectGe(Vec4f a, Vec4f b, Vec4f tVal, Vec4f fVal) noexcept {
    return {{a.v[0] >= b.v[0] ? tVal.v[0] : fVal.v[0], a.v[1] >= b.v[1] ? tVal.v[1] : fVal.v[1],
             a.v[2] >= b.v[2] ? tVal.v[2] : fVal.v[2], a.v[3] >= b.v[3] ? tVal.v[3] : fVal.v[3]}};
  }
  static inline Vec4f selectLt(Vec4f a, Vec4f b, Vec4f tVal, Vec4f fVal) noexcept {
    return {{a.v[0] < b.v[0] ? tVal.v[0] : fVal.v[0], a.v[1] < b.v[1] ? tVal.v[1] : fVal.v[1],
             a.v[2] < b.v[2] ? tVal.v[2] : fVal.v[2], a.v[3] < b.v[3] ? tVal.v[3] : fVal.v[3]}};
  }
};
#endif

} // namespace simd_detail

class MXRPhase90Wdf4ChBatchF32 {
 public:
  static constexpr int kLanes = 4;

  MXRPhase90Wdf4ChBatchF32() noexcept { (void)prepareChecked(48000.0); }

  WdfStatusCode prepareChecked(double sampleRate) noexcept {
    if (!std::isfinite(sampleRate) || sampleRate <= 0.0) {
      return WdfStatusCode::ERR_INVALID_SAMPLE_RATE;
    }
    fs_ = sampleRate;
    lfoStep_ = static_cast<float>(speedHz_ / fs_);

    // Stage 1 setup in float64 -> float32
    static constexpr double kQvIn[8] = {1.0, 0.0, -1.0, -1.0, 0.0, 1.0, -1.0, -1.0};
    static constexpr double kQiIn[8] = {1.0, 0.0, 0.0, -1.0, 0.0, 1.0, 0.0, -1.0};
    const double invZIn[4] = {1.0 / WdfCoreF64::R1, 2.0 * fs_ * WdfCoreF64::C1,
                              1.0 / WdfCoreF64::RL, 1.0 / WdfCoreF64::R2};
    double mIn[4], mInInv[4], sIn[16];
    for (int r = 0; r < 2; ++r) {
      for (int c = 0; c < 2; ++c) {
        double sum = 0.0;
        for (int k = 0; k < 4; ++k) sum += kQiIn[r * 4 + k] * invZIn[k] * kQvIn[c * 4 + k];
        mIn[r * 2 + c] = sum;
      }
    }
    if (invertFlat2x2(mIn, mInInv) != 0) return WdfStatusCode::ERR_SINGULAR_MATRIX;
    for (int i = 0; i < 4; ++i) {
      for (int j = 0; j < 4; ++j) {
        double sum = 0.0;
        for (int r = 0; r < 2; ++r)
          for (int c = 0; c < 2; ++c)
            sum += kQvIn[r * 4 + i] * mInInv[r * 2 + c] * kQiIn[c * 4 + j] * invZIn[j];
        sIn[i * 4 + j] = 2.0 * sum - (i == j ? 1.0 : 0.0);
      }
    }
    sIn10_ = static_cast<float>(sIn[4]);
    sIn11_ = static_cast<float>(sIn[5]);
    sIn13_ = static_cast<float>(sIn[7]);
    sIn20_ = static_cast<float>(sIn[8]);
    sIn21_ = static_cast<float>(sIn[9]);
    sIn23_ = static_cast<float>(sIn[11]);

    // Stage 2 equilibrated Sherman-Morrison in float64 -> float32
    const double gC2 = 2.0 * fs_ * WdfCoreF64::C2;
    const double invGC2 = 1.0 / gC2;
    const double rsGc2 = WdfCoreF64::Rs * gC2;
    const double gR3 = 1.0 / WdfCoreF64::R3;
    const double gR4 = 1.0 / WdfCoreF64::R4;
    const double gR5 = 1.0 / WdfCoreF64::R5;
    const double m0Eq[16] = {
        1.0, 0.0, 0.0, -WdfCoreF64::Rs * (gR3 + gC2),
        0.0, gR5 * invGC2, 0.0, -1.0,
        0.0, 0.0, 1.0, -gR3 / gR4,
        0.0, 1.0, 0.0, 1.0 + WdfCoreF64::Rs * (gR3 + 2.0 * gC2),
    };
    double m0Inv[16];
    if (invertFlat4x4(m0Eq, m0Inv) != 0) return WdfStatusCode::ERR_SINGULAR_MATRIX;
    for (int i = 0; i < 16; ++i) M0_eq_inv_[i] = static_cast<float>(m0Inv[i]);
    invGC2_ = static_cast<float>(invGC2);
    rsGc2_ = static_cast<float>(rsGc2);
    smU_[0] = M0_eq_inv_[1];
    smU_[1] = M0_eq_inv_[5];
    smU_[2] = M0_eq_inv_[9];
    smU_[3] = M0_eq_inv_[13];
    smV_[0] = M0_eq_inv_[4];
    smV_[1] = M0_eq_inv_[5];
    smV_[2] = M0_eq_inv_[6];
    smV_[3] = M0_eq_inv_[7];
    smAlpha_ = M0_eq_inv_[5];

    // Stage 3 setup in float64 -> float32
    static constexpr double kQOut[18] = {
        1.0, 0.0, 0.0, -1.0, 1.0, -1.0,
        0.0, 1.0, 0.0, -1.0, 0.0, -1.0,
        0.0, 0.0, 1.0,  0.0, 0.0, -1.0,
    };
    const double invZOut[6] = {1.0 / WdfCoreF64::R6, 1.0 / WdfCoreF64::R6, 2.0 * fs_ * WdfCoreF64::C3,
                               1.0 / WdfCoreF64::R7, 1.0 / WdfCoreF64::R6, 1.0 / WdfCoreF64::R6};
    double mOut[9], mOutInv[9], sOut[36];
    for (int r = 0; r < 3; ++r) {
      for (int c = 0; c < 3; ++c) {
        double sum = 0.0;
        for (int k = 0; k < 6; ++k) sum += kQOut[r * 6 + k] * invZOut[k] * kQOut[c * 6 + k];
        mOut[r * 3 + c] = sum;
      }
    }
    if (invertFlat3x3(mOut, mOutInv) != 0) return WdfStatusCode::ERR_SINGULAR_MATRIX;
    for (int i = 0; i < 6; ++i) {
      for (int j = 0; j < 6; ++j) {
        double sum = 0.0;
        for (int r = 0; r < 3; ++r)
          for (int c = 0; c < 3; ++c)
            sum += kQOut[r * 6 + i] * mOutInv[r * 3 + c] * kQOut[c * 6 + j] * invZOut[j];
        sOut[i * 6 + j] = 2.0 * sum - (i == j ? 1.0 : 0.0);
      }
    }
    sOut20_ = static_cast<float>(sOut[12]);
    sOut22_ = static_cast<float>(sOut[14]);
    sOut24_ = static_cast<float>(sOut[16]);
    sOut50_ = static_cast<float>(sOut[30]);
    sOut52_ = static_cast<float>(sOut[32]);
    sOut54_ = static_cast<float>(sOut[34]);

    reset();
    return WdfStatusCode::OK;
  }

  void setSpeedHz(double speedHz) noexcept {
    speedHz_ = speedHz;
    lfoStep_ = static_cast<float>(speedHz_ / fs_);
  }

  void setLanePhase(int lane, float phase) noexcept {
    if (lane >= 0 && lane < kLanes) {
      lfoPhase_[lane] = phase;
    }
  }

  void reset() noexcept {
    const float initBOut2 =
        static_cast<float>(-(WdfCoreF64::R7 / (1.5 * WdfCoreF64::R6 + WdfCoreF64::R7)) * WdfCoreF64::Vref);
    for (int l = 0; l < kLanes; ++l) {
      bIn1_[l] = -static_cast<float>(WdfCoreF64::Vref);
      bOut2_[l] = initBOut2;
      lfoPhase_[l] = 0.0f;
      for (int s = 0; s < 4; ++s) {
        c2b_[s][l] = 0.0f;
        v2_[s][l] = 0.0f;
      }
    }
  }

  void processBlock4Ch(const float* in0,
                       const float* in1,
                       const float* in2,
                       const float* in3,
                       float* out0,
                       float* out1,
                       float* out2,
                       float* out3,
                       size_t frames) noexcept {
    using V = simd_detail::Vec4f;

    const V kZero = V::splat(0.0f);
    const V kHalf = V::splat(0.5f);
    const V kOne = V::splat(1.0f);
    const V kTwo = V::splat(2.0f);
    const V kEps = V::splat(1e-12f);
    const V kVref = V::splat(static_cast<float>(WdfCoreF64::Vref));
    const V kBias = V::splat(3.25f);
    const V kAmp = V::splat(0.15f);
    const V kDuty = V::splat(0.65f);
    const V kInvDuty2 = V::splat(2.0f / 0.65f);
    const V kInvOneMinusDuty2 = V::splat(2.0f / 0.35f);
    const V kVp = V::splat(static_cast<float>(kDefaultVp));
    const V kBeta = V::splat(static_cast<float>(kDefaultIS0 / (kDefaultVp * kDefaultVp)));
    const V kLambda = V::splat(static_cast<float>(kDefaultLambda));
    const V kGmin = V::splat(static_cast<float>(kJfetPaperGmin));
    const V kOutGain = V::splat(-0.5f * static_cast<float>(WdfCoreF64::kStage3AnalyticalCompGain));

    const V sIn10 = V::splat(sIn10_), sIn11 = V::splat(sIn11_), sIn13Vref = V::splat(sIn13_ * static_cast<float>(WdfCoreF64::Vref));
    const V sIn20 = V::splat(sIn20_), sIn21 = V::splat(sIn21_), sIn23Vref = V::splat(sIn23_ * static_cast<float>(WdfCoreF64::Vref));
    const V sOut20 = V::splat(sOut20_), sOut22 = V::splat(sOut22_), sOut24 = V::splat(sOut24_);
    const V sOut50 = V::splat(sOut50_), sOut52 = V::splat(sOut52_), sOut54 = V::splat(sOut54_);

    const V m00 = V::splat(M0_eq_inv_[0]), m01 = V::splat(M0_eq_inv_[1]), m03 = V::splat(M0_eq_inv_[3]);
    const V m10 = V::splat(M0_eq_inv_[4]), m11 = V::splat(M0_eq_inv_[5]), m13 = V::splat(M0_eq_inv_[7]);
    const V m20 = V::splat(M0_eq_inv_[8]), m21 = V::splat(M0_eq_inv_[9]), m23 = V::splat(M0_eq_inv_[11]);
    const V m30 = V::splat(M0_eq_inv_[12]), m31 = V::splat(M0_eq_inv_[13]), m33 = V::splat(M0_eq_inv_[15]);
    const V u0 = V::splat(smU_[0]), u1 = V::splat(smU_[1]), u2 = V::splat(smU_[2]), u3 = V::splat(smU_[3]);
    const V v0 = V::splat(smV_[0]), v1 = V::splat(smV_[1]), v3 = V::splat(smV_[3]);
    const V smAlpha = V::splat(smAlpha_);
    const V invGC2 = V::splat(invGC2_);
    const V rsGc2 = V::splat(rsGc2_);
    const V twoRsGc2 = V::splat(2.0f * rsGc2_);
    const V lfoStep = V::splat(lfoStep_);

    // Keep all 4-channel states in SIMD registers across the entire block!
    V bIn1 = V::load(bIn1_);
    V bOut2 = V::load(bOut2_);
    V lfoPh = V::load(lfoPhase_);
    V c2b0 = V::load(c2b_[0]), c2b1 = V::load(c2b_[1]), c2b2 = V::load(c2b_[2]), c2b3 = V::load(c2b_[3]);
    V v2_0 = V::load(v2_[0]),  v2_1 = V::load(v2_[1]),  v2_2 = V::load(v2_[2]),  v2_3 = V::load(v2_[3]);

    auto runStage = [&](V Vps, V vgs, V& c2b, V& v2) noexcept -> V {
      const V b0 = -Vps;
      const V b3 = c2b;
      const V vds = v2;

      // Branchless 4-lane symmetric Shichman-Hodges JFET conductance
      const V vov = vgs - kVp;
      const V vgdMinusVp = vov - vds;
      const V vsd = -vds;

      const V earlyF = kOne + kLambda * vds;
      const V gLinF = kBeta * (kTwo * vov - vds) * earlyF;
      const V gSatF = (kBeta * vov * vov * earlyF) / V::max(vds, kEps);
      const V gFwdActive = V::selectLt(vds, vov, gLinF, gSatF);
      const V gFwd = V::selectGt(vov, kZero, gFwdActive, kGmin);

      const V earlyR = kOne + kLambda * vsd;
      const V gLinR = kBeta * (kTwo * vov + vsd) * earlyR;
      const V gSatR = (kBeta * vgdMinusVp * vgdMinusVp * earlyR) / V::max(vsd, kEps);
      const V gRevActive = V::selectGt(vov, kZero, gLinR, gSatR);
      const V gRev = V::selectGt(vgdMinusVp, kZero, gRevActive, kGmin);

      const V g5 = V::max(V::selectGe(vds, kZero, gFwd, gRev), kGmin);

      const V g5s = g5 * invGC2;
      const V y0 = b0 - rsGc2 * b3;
      const V y1 = -b3;
      const V y3 = -(b0 + kVref) + twoRsGc2 * b3;

      const V w0_0 = m00 * y0 + m01 * y1 + m03 * y3;
      const V w0_1 = m10 * y0 + m11 * y1 + m13 * y3;
      const V w0_2 = m20 * y0 + m21 * y1 + m23 * y3;
      const V w0_3 = m30 * y0 + m31 * y1 + m33 * y3;

      const V vDotY = v0 * y0 + v1 * y1 + v3 * y3;
      const V scale = (g5s / (kOne + smAlpha * g5s)) * vDotY;

      const V w0 = w0_0 - scale * u0;
      const V w1 = w0_1 - scale * u1;
      const V w2 = w0_2 - scale * u2;
      const V w3 = w0_3 - scale * u3;

      c2b = kTwo * w3 - b3;
      v2 = w1;
      return -(w0 + w2 + w3);
    };

    alignas(16) float outTmp[4];
    for (size_t i = 0; i < frames; ++i) {
      const V vin = V::set4(in0[i], in1[i], in2[i], in3[i]);
      const V bIn0 = -vin;
      const V a1 = sIn10 * bIn0 + sIn11 * bIn1 + sIn13Vref;
      const V a2 = sIn20 * bIn0 + sIn21 * bIn1 + sIn23Vref;
      bIn1 = a1;
      const V V1 = a2 * kHalf;

      // Branchless 4-lane LFO step + asymmetric triangle
      const V nextPh = lfoPh + lfoStep;
      lfoPh = V::selectGe(nextPh, kOne, nextPh - kOne, nextPh);
      const V triRise = lfoPh * kInvDuty2 - kOne;
      const V triFall = kOne - (lfoPh - kDuty) * kInvOneMinusDuty2;
      const V tri = V::selectLt(lfoPh, kDuty, triRise, triFall);
      const V vgs = (kBias + kAmp * tri) - kVref;

      // 4 cascaded all-pass stages in 128-bit SIMD registers
      V Vps = runStage(V1, vgs, c2b0, v2_0);
      Vps = runStage(Vps, vgs, c2b1, v2_1);
      Vps = runStage(Vps, vgs, c2b2, v2_2);
      Vps = runStage(Vps, vgs, c2b3, v2_3);

      // Stage 3 output buffer & wet/dry mixing
      const V outA2 = sOut20 * Vps + sOut22 * bOut2 + sOut24 * V1;
      const V outA5 = sOut50 * Vps + sOut52 * bOut2 + sOut54 * V1;
      bOut2 = outA2;
      const V outV = outA5 * kOutGain;

      outV.store(outTmp);
      out0[i] = outTmp[0];
      out1[i] = outTmp[1];
      out2[i] = outTmp[2];
      out3[i] = outTmp[3];
    }

    bIn1.store(bIn1_);
    bOut2.store(bOut2_);
    lfoPh.store(lfoPhase_);
    c2b0.store(c2b_[0]); c2b1.store(c2b_[1]); c2b2.store(c2b_[2]); c2b3.store(c2b_[3]);
    v2_0.store(v2_[0]);  v2_1.store(v2_[1]);  v2_2.store(v2_[2]);  v2_3.store(v2_[3]);
  }

 private:
  double fs_ = 48000.0;
  double speedHz_ = 2.0;
  float lfoStep_ = static_cast<float>(2.0 / 48000.0);

  float sIn10_ = 0.0f, sIn11_ = 0.0f, sIn13_ = 0.0f;
  float sIn20_ = 0.0f, sIn21_ = 0.0f, sIn23_ = 0.0f;
  float sOut20_ = 0.0f, sOut22_ = 0.0f, sOut24_ = 0.0f;
  float sOut50_ = 0.0f, sOut52_ = 0.0f, sOut54_ = 0.0f;

  float M0_eq_inv_[16] = {};
  float smU_[4] = {};
  float smV_[4] = {};
  float smAlpha_ = 0.0f;
  float invGC2_ = 0.0f;
  float rsGc2_ = 0.0f;

  alignas(16) float bIn1_[4] = {};
  alignas(16) float bOut2_[4] = {};
  alignas(16) float lfoPhase_[4] = {};
  alignas(16) float c2b_[4][4] = {};
  alignas(16) float v2_[4][4] = {};
};

static_assert(sizeof(MXRPhase90Wdf4ChBatchF32) <= 512,
              "4-channel batched F32 WDF core must stay <= 512 B for MCU DTCM.");

} // namespace wdf_phase90
