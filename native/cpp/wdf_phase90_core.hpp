#pragma once
/**
 * M4 / M5 Native C++17 Static-Memory Precision-Templated WDF Core for the MXR Phase 90
 *
 * Exact 1:1 native mirror of `src/dsp/wdfPhase90.ts` + `src/dsp/wdfLinearAlgebra.ts`
 * (Giampiccolo et al., DAFx-24, "Wave Digital Model of the MXR Phase 90 Based on
 *  a Time-Varying Resistor Approximation of JFET Elements").
 *
 * Precision Modes (`MXRPhase90WdfCoreT<SignalT, StateT>`):
 *   - `WdfCoreF64` (`MXRPhase90WdfCore`): <double, double> — canonical scientific reference
 *   - `WdfCoreMixed`:                     <float,  double> — float32 Stage 2 scattering & JFET +
 *                                                            float64 capacitor/LFO/DC-blocker states
 *   - `WdfCoreF32`:                       <float,  float>  — 100% single-precision hot loop
 *                                                            (zero double promotion under -Wdouble-promotion)
 *
 * Embedded & GeaStack (`geatsc`) portability guarantees:
 *   - Compiles cleanly under `-std=c++17 -fno-exceptions -fno-rtti -Wall -Wextra -Werror`
 *   - Zero heap allocations (no `new`, `malloc`, `std::vector`, or STL containers)
 *   - Static instance footprint <= 2 KB across all precision tiers (`static_assert` enforced)
 *   - Setup-time 2x2/3x3/4x4 matrix inversions run in float64 once per `prepareChecked()`
 *   - Host-independent numeric `setParameterChecked` / `getParameter` contract (IDs 0..41)
 *   - Explicit `WdfStatusCode` integer error returns (zero silent singular fallbacks)
 */

#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <type_traits>

namespace wdf_phase90 {

constexpr double kPi = 3.141592653589793238462643383279502884;
constexpr double kSingularityEps = 1e-18;
constexpr double kJfetPaperGmin = 1e-8;
constexpr double kJfetSmoothGmin = 1e-7;

constexpr double kDefaultVp = -2.021;
constexpr double kDefaultIS0 = 5.367e-3;
constexpr double kDefaultLambda = 4e-3;

enum class WdfStatusCode : int32_t {
  OK = 0,
  ERR_INVALID_SAMPLE_RATE = 1,
  ERR_INVALID_PARAM_ID = 2,
  ERR_INVALID_PARAM_VALUE = 3,
  ERR_SINGULAR_MATRIX = 4,
  ERR_BUFFER_LENGTH_MISMATCH = 5,
};

// ---------------------------------------------------------------------------
// Pure Scalar Hot-Loop JFET Conductance Functions (Exact DAFx-24 Table 1)
// Templated so float32 builds execute zero double-precision promotions.
// ---------------------------------------------------------------------------

template <typename T>
inline T computeJfetConductancePaperReference(
    T vgs, T vds, T Vp, T IS0, T lambda) noexcept {
  constexpr T kZero = static_cast<T>(0.0);
  constexpr T kOne = static_cast<T>(1.0);
  constexpr T kTwo = static_cast<T>(2.0);
  constexpr T kGmin = static_cast<T>(kJfetPaperGmin);

  const T beta = IS0 / (Vp * Vp);
  const T vov = vgs - Vp;

  if (vds >= kZero) {
    if (vov <= kZero) {
      return kGmin;
    }
    const T early = kOne + lambda * vds;
    if (vds < vov) {
      const T gRaw = beta * (kTwo * vov - vds) * early;
      return gRaw > kGmin ? gRaw : kGmin;
    }
    const T gRaw = (beta * vov * vov * early) / vds;
    return gRaw > kGmin ? gRaw : kGmin;
  }

  // Reverse mode: vds < 0
  const T vgdMinusVp = vov - vds;
  if (vgdMinusVp <= kZero) {
    return kGmin;
  }
  const T vsd = -vds;
  const T earlyRev = kOne + lambda * vsd;
  if (vov > kZero) {
    const T gRaw = beta * (kTwo * vov + vsd) * earlyRev;
    return gRaw > kGmin ? gRaw : kGmin;
  }
  const T gRaw = (beta * vgdMinusVp * vgdMinusVp * earlyRev) / vsd;
  return gRaw > kGmin ? gRaw : kGmin;
}

template <typename T>
inline T computeJfetConductanceSmoothMusical(
    T vgs, T vds, T Vp, T IS0, T lambda) noexcept {
  constexpr T kOne = static_cast<T>(1.0);
  constexpr T kTwo = static_cast<T>(2.0);
  constexpr T kVt = static_cast<T>(0.028);
  constexpr T kBound = static_cast<T>(0.25);
  constexpr T kGmin = static_cast<T>(kJfetSmoothGmin);

  const T diff = vgs - Vp;
  T Veff = static_cast<T>(0.0);
  if (diff > kBound) {
    Veff = diff;
  } else if (diff < -kBound) {
    Veff = kVt * std::exp(diff / kVt);
  } else {
    Veff = kVt * std::log(kOne + std::exp(diff / kVt));
  }

  const T g0 = (kTwo * IS0) / (Vp * Vp);
  const T gRaw = g0 * Veff * (kOne + lambda * std::fabs(vds));
  return gRaw > kGmin ? gRaw : kGmin;
}

// ---------------------------------------------------------------------------
// Static-Memory Flat Matrix Inverters (Setup-Time Float64, Zero Heap Allocs)
// ---------------------------------------------------------------------------

inline int32_t invertFlat2x2(const double* A, double* outInv) noexcept {
  const double a00 = A[0];
  const double a01 = A[1];
  const double a10 = A[2];
  const double a11 = A[3];
  const double det = a00 * a11 - a01 * a10;
  if (!std::isfinite(det) || std::fabs(det) < kSingularityEps) {
    return -1;
  }
  const double invDet = 1.0 / det;
  outInv[0] = a11 * invDet;
  outInv[1] = -a01 * invDet;
  outInv[2] = -a10 * invDet;
  outInv[3] = a00 * invDet;
  return 0;
}

inline int32_t invertFlat3x3(const double* A, double* outInv) noexcept {
  const double a = A[0], b = A[1], c = A[2];
  const double d = A[3], e = A[4], f = A[5];
  const double g = A[6], h = A[7], i = A[8];

  const double c00 = e * i - f * h;
  const double c01 = -(d * i - f * g);
  const double c02 = d * h - e * g;
  const double det = a * c00 + b * c01 + c * c02;

  if (!std::isfinite(det) || std::fabs(det) < kSingularityEps) {
    return -1;
  }
  const double invDet = 1.0 / det;
  outInv[0] = c00 * invDet;
  outInv[1] = (c * h - b * i) * invDet;
  outInv[2] = (b * f - c * e) * invDet;
  outInv[3] = c01 * invDet;
  outInv[4] = (a * i - c * g) * invDet;
  outInv[5] = (c * d - a * f) * invDet;
  outInv[6] = c02 * invDet;
  outInv[7] = (b * g - a * h) * invDet;
  outInv[8] = (a * e - b * d) * invDet;
  return 0;
}

inline int32_t invertFlat4x4(const double* A, double* outInv) noexcept {
  double aug[32];
  for (int r = 0; r < 4; ++r) {
    const int base = r * 8;
    const int src = r * 4;
    aug[base + 0] = A[src + 0];
    aug[base + 1] = A[src + 1];
    aug[base + 2] = A[src + 2];
    aug[base + 3] = A[src + 3];
    aug[base + 4] = (r == 0) ? 1.0 : 0.0;
    aug[base + 5] = (r == 1) ? 1.0 : 0.0;
    aug[base + 6] = (r == 2) ? 1.0 : 0.0;
    aug[base + 7] = (r == 3) ? 1.0 : 0.0;
  }

  for (int i = 0; i < 4; ++i) {
    int maxRow = i;
    double maxVal = std::fabs(aug[i * 8 + i]);
    for (int k = i + 1; k < 4; ++k) {
      const double candidate = std::fabs(aug[k * 8 + i]);
      if (candidate > maxVal) {
        maxVal = candidate;
        maxRow = k;
      }
    }
    if (!std::isfinite(maxVal) || maxVal < kSingularityEps) {
      return -1;
    }
    if (maxRow != i) {
      const int rowI = i * 8;
      const int rowM = maxRow * 8;
      for (int j = 0; j < 8; ++j) {
        const double tmp = aug[rowI + j];
        aug[rowI + j] = aug[rowM + j];
        aug[rowM + j] = tmp;
      }
    }

    const int rowI = i * 8;
    const double invPivot = 1.0 / aug[rowI + i];
    for (int j = 0; j < 8; ++j) {
      aug[rowI + j] *= invPivot;
    }

    for (int k = 0; k < 4; ++k) {
      if (k != i) {
        const int rowK = k * 8;
        const double factor = aug[rowK + i];
        if (factor != 0.0) {
          for (int j = 0; j < 8; ++j) {
            aug[rowK + j] -= factor * aug[rowI + j];
          }
        }
      }
    }
  }

  for (int r = 0; r < 4; ++r) {
    const int base = r * 8 + 4;
    const int dst = r * 4;
    outInv[dst + 0] = aug[base + 0];
    outInv[dst + 1] = aug[base + 1];
    outInv[dst + 2] = aug[base + 2];
    outInv[dst + 3] = aug[base + 3];
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Precision-Templated Static-Memory MXR Phase 90 WDF Core
//   SignalT: inner-loop scattering & JFET arithmetic precision (float or double)
//   StateT:  capacitor waves (C1, C2[4], C3), LFO accumulator & DC blocker (float or double)
// ---------------------------------------------------------------------------

template <typename SignalT, typename StateT = SignalT>
class MXRPhase90WdfCoreT {
  static_assert(std::is_floating_point<SignalT>::value, "SignalT must be float or double");
  static_assert(std::is_floating_point<StateT>::value, "StateT must be float or double");

 public:
  using signal_type = SignalT;
  using state_type = StateT;

  // DAFx-24 Section 3 physical component values
  static constexpr double R1 = 10000.0;
  static constexpr double C1 = 0.01e-6;
  static constexpr double R2 = 470000.0;
  static constexpr double Vref = 5.1;
  static constexpr double RL = 1e9;

  static constexpr double R3 = 10000.0;
  static constexpr double R4 = 10000.0;
  static constexpr double R5 = 24000.0;
  static constexpr double C2 = 47e-9;
  static constexpr double Rs = 1e-4;

  static constexpr double C3 = 47e-9;
  static constexpr double R6 = 150000.0;
  static constexpr double R7 = 56000.0;

  static constexpr double kStage3AnalyticalCompGain = 365.0 / 56.0;
  static constexpr double kTotalAnalyticalCompGain = (365.0 / 56.0) * (480.0 / 470.0);
  static constexpr double kAuthorsMatlabMkupGain = 12.0;

  MXRPhase90WdfCoreT() noexcept {
    applyPaperReferenceDefaults();
    updateStageJfetParams();
    syncInternalIds();
    (void)prepareChecked(44100.0);
  }

  WdfStatusCode prepareChecked(double sampleRate) noexcept {
    if (!std::isfinite(sampleRate) || sampleRate <= 0.0) {
      return WdfStatusCode::ERR_INVALID_SAMPLE_RATE;
    }
    fs_ = sampleRate;
    syncLfoStep();
    const WdfStatusCode status = setupWdfChecked();
    if (status != WdfStatusCode::OK) {
      return status;
    }
    reset(initializeAtDcEquilibrium_);
    return WdfStatusCode::OK;
  }

  void reset(bool initAtDcEquilibrium) noexcept {
    initializeAtDcEquilibrium_ = initAtDcEquilibrium;

    for (int i = 0; i < 4; ++i) b_in_[i] = static_cast<StateT>(0.0);
    b_in_[3] = static_cast<StateT>(Vref);
    b_in_[1] = initAtDcEquilibrium ? static_cast<StateT>(-Vref) : static_cast<StateT>(0.0);

    for (int i = 0; i < 4; ++i) {
      unit_c2_b_[i] = static_cast<StateT>(0.0);
      unit_v2_[i] = static_cast<SignalT>(0.0);
    }

    for (int i = 0; i < 6; ++i) b_out_[i] = static_cast<StateT>(0.0);
    b_out_[2] = initAtDcEquilibrium
                    ? static_cast<StateT>(-(R7 / (1.5 * R6 + R7)) * Vref)
                    : static_cast<StateT>(0.0);

    prevV2Relative_ = static_cast<SignalT>(0.0);
    dcPrevIn_ = static_cast<StateT>(0.0);
    dcPrevOut_ = static_cast<StateT>(0.0);
    lfoPhase_ = static_cast<StateT>(0.0);
    lfoSmoothState_ = lfoOffsetState_;
  }

  void setLfoPhase(double phase) noexcept {
    if (!std::isfinite(phase)) return;
    double p = std::fmod(phase, 1.0);
    if (p < 0.0) p += 1.0;
    lfoPhase_ = static_cast<StateT>(p);
    lfoSmoothState_ = lfoOffsetState_ + lfoAmplitudeState_ * evaluateTriangle(lfoPhase_);
  }

  // Read-only, at the end of a render block on the audio thread.
  static constexpr double kDeltas[4] = {-0.65, 0.75, -0.35, 0.45};
  double getLfoVoltage() const noexcept {
    if (lfoShapeId_ == 1 || lfoFrozen_) return static_cast<double>(lfoSmoothState_);
    return static_cast<double>(lfoOffsetState_ + lfoAmplitudeState_ * evaluateTriangle(lfoPhase_));
  }

  double getLfoPhase() const noexcept { return static_cast<double>(lfoPhase_); }

  WdfStatusCode setParameterChecked(int32_t parameterId, double value) noexcept {
    if (!std::isfinite(value)) {
      return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
    }
    switch (parameterId) {
      case 0: // LFO_RATE_HZ
        if (value < 0.0 || value > 50.0) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        speedHz_ = value;
        syncLfoStep();
        return WdfStatusCode::OK;
      case 1: // LFO_BIAS_V
        if (value < 2.0 || value > 4.5) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        lfoOffset_ = value;
        lfoOffsetState_ = static_cast<StateT>(value);
        return WdfStatusCode::OK;
      case 2: // LFO_AMPLITUDE_V
        if (value < 0.0) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        lfoAmplitude_ = value;
        lfoAmplitudeState_ = static_cast<StateT>(value);
        return WdfStatusCode::OK;
      case 3: // LFO_DUTY_CYCLE
        if (value <= 0.0 || value >= 1.0) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        lfoDutyCycle_ = value;
        lfoDutyCycleState_ = static_cast<StateT>(value);
        return WdfStatusCode::OK;
      case 4: // FEEDBACK_AMOUNT
        if (value < 0.0 || value > 0.95) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        feedbackAmount_ = value;
        feedbackAmountSig_ = static_cast<SignalT>(value);
        return WdfStatusCode::OK;
      case 10: // PROFILE (0=paper_reference, 1=vintage_musical)
        if (value == 0.0) {
          applyPaperReferenceDefaults();
        } else if (value == 1.0) {
          applyVintageMusicalDefaults();
        } else {
          return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        }
        updateStageJfetParams();
        syncInternalIds();
        syncLfoStep();
        return WdfStatusCode::OK;
      case 11: // JFET_MODEL (0=paper_reference, 1=smooth_musical)
        if (value != 0.0 && value != 1.0) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        jfetModelId_ = static_cast<int32_t>(value);
        return WdfStatusCode::OK;
      case 12: // ACTIVE_STAGES
        if (std::floor(value) != value || value < 1.0 || value > 4.0) {
          return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        }
        activeStages_ = static_cast<int32_t>(value);
        return WdfStatusCode::OK;
      case 13: // FEEDBACK_ENABLED
        feedbackEnabled_ = (value != 0.0);
        return WdfStatusCode::OK;
      case 14: // LFO_SHAPE (0=pure_triangle, 1=curved_analog)
        if (value != 0.0 && value != 1.0) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        lfoShapeId_ = static_cast<int32_t>(value);
        return WdfStatusCode::OK;
      case 15: // JFET_MATCHING_SPREAD
        if (value < 0.0 || value > 0.25) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        jfetMatchingSpread_ = value;
        updateStageJfetParams();
        return WdfStatusCode::OK;
      case 16: // ANALOG_WARMTH
        analogWarmth_ = (value != 0.0);
        return WdfStatusCode::OK;
      case 17: // OUTPUT_GAIN_MODE (0=stage3_analytical, 1=unity_total, 2=raw, 3=authors_mkup12)
        if (value != 0.0 && value != 1.0 && value != 2.0 && value != 3.0) {
          return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        }
        outputGainModeId_ = static_cast<int32_t>(value);
        syncInternalIds();
        return WdfStatusCode::OK;
      case 22: // EXTRA_DC_BLOCKER
        extraDcBlockerEnabled_ = (value != 0.0);
        return WdfStatusCode::OK;
      case 23: // LFO_FROZEN
        lfoFrozen_ = (value != 0.0);
        return WdfStatusCode::OK;
      case 24: // LFO_FROZEN_PHASE
        {
          double p = std::fmod(value, 1.0);
          if (p < 0.0) p += 1.0;
          lfoFrozenPhase_ = p;
          lfoFrozenPhaseState_ = static_cast<StateT>(p);
          lfoPhase_ = static_cast<StateT>(p);
        }
        return WdfStatusCode::OK;
      case 30: // SAMPLE_RATE
        return prepareChecked(value);
      case 31: // INIT_AT_DC_EQUILIBRIUM
        initializeAtDcEquilibrium_ = (value != 0.0);
        return WdfStatusCode::OK;
      case 41: // DIAGNOSTICS_ENABLED (no-op on lean core)
        return WdfStatusCode::OK;
      default:
        return WdfStatusCode::ERR_INVALID_PARAM_ID;
    }
  }

  double getParameter(int32_t parameterId) const noexcept {
    switch (parameterId) {
      case 0: return speedHz_;
      case 1: return lfoOffset_;
      case 2: return lfoAmplitude_;
      case 3: return lfoDutyCycle_;
      case 4: return feedbackAmount_;
      case 10: return static_cast<double>(profileId_);
      case 11: return static_cast<double>(jfetModelId_);
      case 12: return static_cast<double>(activeStages_);
      case 13: return feedbackEnabled_ ? 1.0 : 0.0;
      case 14: return static_cast<double>(lfoShapeId_);
      case 15: return jfetMatchingSpread_;
      case 16: return analogWarmth_ ? 1.0 : 0.0;
      case 17: return static_cast<double>(outputGainModeId_);
      case 22: return extraDcBlockerEnabled_ ? 1.0 : 0.0;
      case 23: return lfoFrozen_ ? 1.0 : 0.0;
      case 24: return lfoFrozenPhase_;
      case 30: return fs_;
      case 31: return initializeAtDcEquilibrium_ ? 1.0 : 0.0;
      case 41: return 0.0;
      default: return std::numeric_limits<double>::quiet_NaN();
    }
  }

  // Native-precision hot-loop sample entry point (zero double promotion when SignalT=StateT=float)
  inline SignalT processSample(SignalT vin) noexcept {
    constexpr StateT kZeroState = static_cast<StateT>(0.0);
    constexpr StateT kHalfState = static_cast<StateT>(0.5);
    constexpr StateT kTwoState = static_cast<StateT>(2.0);
    constexpr StateT kVrefState = static_cast<StateT>(Vref);
    constexpr SignalT kZeroSig = static_cast<SignalT>(0.0);
    constexpr SignalT kOneSig = static_cast<SignalT>(1.0);
    constexpr SignalT kTwoSig = static_cast<SignalT>(2.0);
    constexpr SignalT kVrefSig = static_cast<SignalT>(Vref);

    // Stage 1: Input Buffer (Fig. 1, Eq. 20) — capacitor C1 wave update in StateT
    const StateT bIn0 = -static_cast<StateT>(vin);
    const StateT bIn1 = b_in_[1];
    const StateT bIn3 = kVrefState;
    b_in_[0] = bIn0;
    b_in_[2] = kZeroState;
    b_in_[3] = bIn3;

    const StateT a1_in = S_in_[4] * bIn0 + S_in_[5] * bIn1 + S_in_[7] * bIn3;
    const StateT a2_in = S_in_[8] * bIn0 + S_in_[9] * bIn1 + S_in_[11] * bIn3;

    b_in_[1] = a1_in;
    const SignalT V1 = static_cast<SignalT>(a2_in * kHalfState);

    // LFO Modulation — phase & smooth filter in StateT
    const StateT VLFO = stepLFO();
    const SignalT vgs = static_cast<SignalT>(VLFO - kVrefState);

    // Stage 2: 4-Stage All-Pass Cascade (Equilibrated Sherman-Morrison in SignalT,
    //          capacitor C2 wave storage & reflection update in StateT)
    SignalT Vps_curr = V1;
    const bool fbEnabled = feedbackEnabled_;
    const SignalT fbSignal = fbEnabled ? (prevV2Relative_ * feedbackAmountSig_) : kZeroSig;

    const SignalT* invM = M0_eq_inv_;
    const SignalT u0 = smU_[0], u1 = smU_[1], u2 = smU_[2], u3 = smU_[3];
    const SignalT v0 = smV_[0], v1 = smV_[1], v3 = smV_[3];
    const SignalT smAlpha = smAlpha_;
    const SignalT invGC2 = invGC2_;
    const SignalT rsGc2 = rsGc2_;
    const int32_t activeStages =
        (activeStages_ < 1) ? 1 : (activeStages_ > 4 ? 4 : activeStages_);
    const int32_t jfetModelId = jfetModelId_;
    const SignalT lambda = jfetLambdaSig_;

    for (int32_t s = 0; s < activeStages; ++s) {
      const SignalT stageVin = (s == 1 && fbEnabled) ? (Vps_curr - fbSignal) : Vps_curr;
      const SignalT b0 = -stageVin;
      const StateT b3State = unit_c2_b_[s];
      const SignalT b3 = static_cast<SignalT>(b3State);
      const SignalT vdsPrev = unit_v2_[s];

      const SignalT g5 =
          (jfetModelId == 0)
              ? computeJfetConductancePaperReference<SignalT>(vgs, vdsPrev, stageVp_[s], stageIS0_[s], lambda)
              : computeJfetConductanceSmoothMusical<SignalT>(vgs, vdsPrev, stageVp_[s], stageIS0_[s], lambda);
      const SignalT g5Scaled = g5 * invGC2;

      const SignalT y0 = b0 - rsGc2 * b3;
      const SignalT y1 = -b3;
      const SignalT y3 = -(b0 + kVrefSig) + kTwoSig * rsGc2 * b3;

      const SignalT w0_0 = invM[0] * y0 + invM[1] * y1 + invM[3] * y3;
      const SignalT w0_1 = invM[4] * y0 + invM[5] * y1 + invM[7] * y3;
      const SignalT w0_2 = invM[8] * y0 + invM[9] * y1 + invM[11] * y3;
      const SignalT w0_3 = invM[12] * y0 + invM[13] * y1 + invM[15] * y3;

      const SignalT vDotY = v0 * y0 + v1 * y1 + v3 * y3;
      const SignalT beta = g5Scaled / (kOneSig + smAlpha * g5Scaled);
      const SignalT scale = beta * vDotY;

      const SignalT w0 = w0_0 - scale * u0;
      const SignalT w1 = w0_1 - scale * u1;
      const SignalT w2 = w0_2 - scale * u2;
      const SignalT w3 = w0_3 - scale * u3;

      const StateT a3 = kTwoState * static_cast<StateT>(w3) - b3State;
      unit_c2_b_[s] = a3;
      unit_v2_[s] = w1;
      Vps_curr = -(w0 + w2 + w3);
    }

    const SignalT V2 = Vps_curr;
    prevV2Relative_ = V2 - kVrefSig;

    // Stage 3: Output Mixer & Passive High-Pass (C3 = 47 nF) — C3 wave update in StateT
    const StateT V2State = static_cast<StateT>(V2);
    const StateT V1State = static_cast<StateT>(V1);
    const StateT bOut2 = b_out_[2];
    b_out_[0] = V2State;
    b_out_[1] = kZeroState;
    b_out_[3] = kZeroState;
    b_out_[4] = V1State;
    b_out_[5] = kZeroState;

    const StateT a2_out = S_out_[12] * V2State + S_out_[14] * bOut2 + S_out_[16] * V1State;
    const StateT a5_out = S_out_[30] * V2State + S_out_[32] * bOut2 + S_out_[34] * V1State;

    b_out_[2] = a2_out;

    const StateT compensatedOut =
        outputSignMultiplierState_ * (a5_out * kHalfState) * cachedMakeUpGainState_;

    StateT outVal = compensatedOut;
    if (analogWarmth_) {
      constexpr StateT kThreshold = static_cast<StateT>(1.2);
      constexpr StateT kHalf = static_cast<StateT>(0.5);
      constexpr StateT kPosOne = static_cast<StateT>(1.0);
      constexpr StateT kNegOne = static_cast<StateT>(-1.0);
      const StateT absOut = std::fabs(compensatedOut);
      if (absOut > kThreshold) {
        const StateT excess = absOut - kThreshold;
        const StateT sign = compensatedOut >= kZeroState ? kPosOne : kNegOne;
        outVal = sign * (kThreshold + kHalf * std::tanh(excess / kHalf));
      }
    }

    if (extraDcBlockerEnabled_) {
      const StateT hp = dcAlphaState_ * (dcPrevOut_ + outVal - dcPrevIn_);
      dcPrevIn_ = outVal;
      dcPrevOut_ = hp;
      outVal = hp;
    }

    return static_cast<SignalT>(outVal);
  }

  WdfStatusCode processBlockF64Checked(const double* input, double* output, size_t len) noexcept {
    if ((input == nullptr || output == nullptr) && len > 0) {
      return WdfStatusCode::ERR_BUFFER_LENGTH_MISMATCH;
    }
    for (size_t i = 0; i < len; ++i) {
      output[i] = static_cast<double>(processSample(static_cast<SignalT>(input[i])));
    }
    return WdfStatusCode::OK;
  }

  WdfStatusCode processBlockF32Checked(const float* input, float* output, size_t len) noexcept {
    if ((input == nullptr || output == nullptr) && len > 0) {
      return WdfStatusCode::ERR_BUFFER_LENGTH_MISMATCH;
    }
    for (size_t i = 0; i < len; ++i) {
      output[i] = static_cast<float>(processSample(static_cast<SignalT>(input[i])));
    }
    return WdfStatusCode::OK;
  }

 private:
  void applyPaperReferenceDefaults() noexcept {
    profileId_ = 0;
    jfetModelId_ = 0;
    speedHz_ = 2.0;
    lfoOffset_ = 3.25;
    lfoAmplitude_ = 0.15;
    lfoDutyCycle_ = 0.65;
    lfoShapeId_ = 0;
    lfoFrozen_ = false;
    lfoFrozenPhase_ = 0.325;
    feedbackEnabled_ = false;
    feedbackAmount_ = 0.22;
    activeStages_ = 4;
    jfetVp_ = kDefaultVp;
    jfetIS0_ = kDefaultIS0;
    jfetLambda_ = kDefaultLambda;
    jfetMatchingSpread_ = 0.0;
    analogWarmth_ = false;
    outputGainModeId_ = 0;
    extraDcBlockerEnabled_ = false;
    initializeAtDcEquilibrium_ = true;

    lfoOffsetState_ = static_cast<StateT>(lfoOffset_);
    lfoAmplitudeState_ = static_cast<StateT>(lfoAmplitude_);
    lfoDutyCycleState_ = static_cast<StateT>(lfoDutyCycle_);
    lfoFrozenPhaseState_ = static_cast<StateT>(lfoFrozenPhase_);
    feedbackAmountSig_ = static_cast<SignalT>(feedbackAmount_);
    jfetLambdaSig_ = static_cast<SignalT>(jfetLambda_);
  }

  void applyVintageMusicalDefaults() noexcept {
    profileId_ = 1;
    jfetModelId_ = 1;
    speedHz_ = 1.5;
    lfoOffset_ = 3.25;
    lfoAmplitude_ = 0.15;
    lfoDutyCycle_ = 0.65;
    lfoShapeId_ = 1;
    lfoFrozen_ = false;
    lfoFrozenPhase_ = 0.325;
    feedbackEnabled_ = false;
    feedbackAmount_ = 0.22;
    activeStages_ = 4;
    jfetVp_ = kDefaultVp;
    jfetIS0_ = kDefaultIS0;
    jfetLambda_ = kDefaultLambda;
    jfetMatchingSpread_ = 0.03;
    analogWarmth_ = true;
    outputGainModeId_ = 0;
    extraDcBlockerEnabled_ = false;
    initializeAtDcEquilibrium_ = true;

    lfoOffsetState_ = static_cast<StateT>(lfoOffset_);
    lfoAmplitudeState_ = static_cast<StateT>(lfoAmplitude_);
    lfoDutyCycleState_ = static_cast<StateT>(lfoDutyCycle_);
    lfoFrozenPhaseState_ = static_cast<StateT>(lfoFrozenPhase_);
    feedbackAmountSig_ = static_cast<SignalT>(feedbackAmount_);
    jfetLambdaSig_ = static_cast<SignalT>(jfetLambda_);
  }

  void syncLfoStep() noexcept {
    lfoPhaseStepState_ = static_cast<StateT>(speedHz_ / fs_);
  }

  void syncInternalIds() noexcept {
    double gain = kStage3AnalyticalCompGain;
    double sign = -1.0;
    if (outputGainModeId_ == 2) {
      gain = 1.0;
      sign = -1.0;
    } else if (outputGainModeId_ == 1) {
      gain = kTotalAnalyticalCompGain;
      sign = -1.0;
    } else if (outputGainModeId_ == 3) {
      gain = kAuthorsMatlabMkupGain;
      sign = 1.0;
    }
    cachedMakeUpGainState_ = static_cast<StateT>(gain);
    outputSignMultiplierState_ = static_cast<StateT>(sign);
  }

  void updateStageJfetParams() noexcept {

    for (int u = 0; u < 4; ++u) {
      stageVp_[u] = static_cast<SignalT>(jfetVp_ * (1.0 + jfetMatchingSpread_ * kDeltas[u]));
      stageIS0_[u] = static_cast<SignalT>(jfetIS0_ * (1.0 - jfetMatchingSpread_ * kDeltas[u]));
    }
    jfetLambdaSig_ = static_cast<SignalT>(jfetLambda_);
  }

  inline StateT evaluateTriangle(StateT phase) const noexcept {
    constexpr StateT kOne = static_cast<StateT>(1.0);
    constexpr StateT kTwo = static_cast<StateT>(2.0);
    if (phase < lfoDutyCycleState_) {
      return (phase / lfoDutyCycleState_) * kTwo - kOne;
    }
    return kOne - ((phase - lfoDutyCycleState_) / (kOne - lfoDutyCycleState_)) * kTwo;
  }

  inline StateT stepLFO() noexcept {
    constexpr StateT kOne = static_cast<StateT>(1.0);
    if (lfoFrozen_) {
      const StateT frozenVoltage =
          lfoOffsetState_ + lfoAmplitudeState_ * evaluateTriangle(lfoFrozenPhaseState_);
      lfoSmoothState_ = frozenVoltage;
      return frozenVoltage;
    }

    lfoPhase_ += lfoPhaseStepState_;
    if (lfoPhase_ >= kOne) {
      lfoPhase_ -= std::floor(lfoPhase_);
    }

    const StateT rawVoltage = lfoOffsetState_ + lfoAmplitudeState_ * evaluateTriangle(lfoPhase_);
    if (lfoShapeId_ == 1) {
      lfoSmoothState_ += lfoFilterAlphaState_ * (rawVoltage - lfoSmoothState_);
      return lfoSmoothState_;
    }
    return rawVoltage;
  }

  WdfStatusCode setupWdfChecked() noexcept {
    const double dt = 1.0 / fs_;
    const double rcDc = 1.0 / (2.0 * kPi * 22.0);
    dcAlphaState_ = static_cast<StateT>(rcDc / (rcDc + dt));

    constexpr double rcLfo = 0.035;
    lfoFilterAlphaState_ = static_cast<StateT>(1.0 - std::exp(-dt / rcLfo));

    // 1. Stage 1: Input Buffer (4-port Eq. 20) — invert in float64, store in StateT
    static constexpr double kQvIn[8] = {1.0, 0.0, -1.0, -1.0, 0.0, 1.0, -1.0, -1.0};
    static constexpr double kQiIn[8] = {1.0, 0.0, 0.0, -1.0, 0.0, 1.0, 0.0, -1.0};
    const double invZIn[4] = {1.0 / R1, 2.0 * fs_ * C1, 1.0 / RL, 1.0 / R2};
    double mIn[4];
    for (int r = 0; r < 2; ++r) {
      for (int c = 0; c < 2; ++c) {
        double sum = 0.0;
        for (int k = 0; k < 4; ++k) {
          sum += kQiIn[r * 4 + k] * invZIn[k] * kQvIn[c * 4 + k];
        }
        mIn[r * 2 + c] = sum;
      }
    }
    double mInInv[4];
    if (invertFlat2x2(mIn, mInInv) != 0) {
      return WdfStatusCode::ERR_SINGULAR_MATRIX;
    }
    for (int i = 0; i < 4; ++i) {
      for (int j = 0; j < 4; ++j) {
        double sum = 0.0;
        for (int r = 0; r < 2; ++r) {
          const double qvRI = kQvIn[r * 4 + i];
          for (int c = 0; c < 2; ++c) {
            sum += qvRI * mInInv[r * 2 + c] * kQiIn[c * 4 + j] * invZIn[j];
          }
        }
        S_in_[i * 4 + j] = static_cast<StateT>(2.0 * sum - (i == j ? 1.0 : 0.0));
      }
    }

    // 2. Stage 2: Equilibrated Phase-Shifting Unit (Eq. 21 + M1.6) — invert in float64, store in SignalT
    const double gC2 = 2.0 * fs_ * C2;
    const double invGC2 = 1.0 / gC2;
    const double rsGc2 = Rs * gC2;
    const double gR3 = 1.0 / R3;
    const double gR4 = 1.0 / R4;
    const double gR5 = 1.0 / R5;

    const double m0Eq[16] = {
        1.0, 0.0, 0.0, -Rs * (gR3 + gC2),
        0.0, gR5 * invGC2, 0.0, -1.0,
        0.0, 0.0, 1.0, -gR3 / gR4,
        0.0, 1.0, 0.0, 1.0 + Rs * (gR3 + 2.0 * gC2),
    };
    double m0EqInvF64[16];
    if (invertFlat4x4(m0Eq, m0EqInvF64) != 0) {
      return WdfStatusCode::ERR_SINGULAR_MATRIX;
    }

    invGC2_ = static_cast<SignalT>(invGC2);
    rsGc2_ = static_cast<SignalT>(rsGc2);
    for (int i = 0; i < 16; ++i) {
      M0_eq_inv_[i] = static_cast<SignalT>(m0EqInvF64[i]);
    }

    smU_[0] = M0_eq_inv_[1];
    smU_[1] = M0_eq_inv_[5];
    smU_[2] = M0_eq_inv_[9];
    smU_[3] = M0_eq_inv_[13];

    smV_[0] = M0_eq_inv_[4];
    smV_[1] = M0_eq_inv_[5];
    smV_[2] = M0_eq_inv_[6];
    smV_[3] = M0_eq_inv_[7];

    smAlpha_ = M0_eq_inv_[5];

    // 3. Stage 3: Output Mixer & High-Pass (6-port Eq. 22) — invert in float64, store in StateT
    static constexpr double kQOut[18] = {
        1.0, 0.0, 0.0, -1.0, 1.0, -1.0,
        0.0, 1.0, 0.0, -1.0, 0.0, -1.0,
        0.0, 0.0, 1.0,  0.0, 0.0, -1.0,
    };
    const double invZOut[6] = {1.0 / R6, 1.0 / R6, 2.0 * fs_ * C3, 1.0 / R7, 1.0 / R6, 1.0 / R6};
    double mOut[9];
    for (int r = 0; r < 3; ++r) {
      for (int c = 0; c < 3; ++c) {
        double sum = 0.0;
        for (int k = 0; k < 6; ++k) {
          sum += kQOut[r * 6 + k] * invZOut[k] * kQOut[c * 6 + k];
        }
        mOut[r * 3 + c] = sum;
      }
    }
    double mOutInv[9];
    if (invertFlat3x3(mOut, mOutInv) != 0) {
      return WdfStatusCode::ERR_SINGULAR_MATRIX;
    }
    for (int i = 0; i < 6; ++i) {
      for (int j = 0; j < 6; ++j) {
        double sum = 0.0;
        for (int r = 0; r < 3; ++r) {
          const double qRI = kQOut[r * 6 + i];
          for (int c = 0; c < 3; ++c) {
            sum += qRI * mOutInv[r * 3 + c] * kQOut[c * 6 + j] * invZOut[j];
          }
        }
        S_out_[i * 6 + j] = static_cast<StateT>(2.0 * sum - (i == j ? 1.0 : 0.0));
      }
    }

    return WdfStatusCode::OK;
  }

  // Control-rate parameter mirror (double for host/parameter API fidelity)
  double fs_ = 44100.0;
  double speedHz_ = 2.0;
  double lfoOffset_ = 3.25;
  double lfoAmplitude_ = 0.15;
  double lfoDutyCycle_ = 0.65;
  double lfoFrozenPhase_ = 0.325;
  double feedbackAmount_ = 0.22;
  double jfetVp_ = kDefaultVp;
  double jfetIS0_ = kDefaultIS0;
  double jfetLambda_ = kDefaultLambda;
  double jfetMatchingSpread_ = 0.0;

  // Hot-loop StateT scalars (capacitor, LFO, DC-blocker, Stage 1/3)
  StateT lfoOffsetState_ = static_cast<StateT>(3.25);
  StateT lfoAmplitudeState_ = static_cast<StateT>(0.15);
  StateT lfoDutyCycleState_ = static_cast<StateT>(0.65);
  StateT lfoFrozenPhaseState_ = static_cast<StateT>(0.325);
  StateT lfoPhaseStepState_ = static_cast<StateT>(2.0 / 44100.0);
  StateT lfoPhase_ = static_cast<StateT>(0.0);
  StateT lfoSmoothState_ = static_cast<StateT>(3.25);
  StateT lfoFilterAlphaState_ = static_cast<StateT>(0.05);
  StateT cachedMakeUpGainState_ = static_cast<StateT>(kStage3AnalyticalCompGain);
  StateT outputSignMultiplierState_ = static_cast<StateT>(-1.0);
  StateT dcAlphaState_ = static_cast<StateT>(0.9968);
  StateT dcPrevIn_ = static_cast<StateT>(0.0);
  StateT dcPrevOut_ = static_cast<StateT>(0.0);

  // Hot-loop SignalT scalars (Stage 2 Sherman-Morrison & JFET)
  SignalT smAlpha_ = static_cast<SignalT>(0.0);
  SignalT invGC2_ = static_cast<SignalT>(0.0);
  SignalT rsGc2_ = static_cast<SignalT>(0.0);
  SignalT prevV2Relative_ = static_cast<SignalT>(0.0);
  SignalT feedbackAmountSig_ = static_cast<SignalT>(0.22);
  SignalT jfetLambdaSig_ = static_cast<SignalT>(kDefaultLambda);

  // Fixed-size preallocated WDF matrices & states
  SignalT stageVp_[4] = {};
  SignalT stageIS0_[4] = {};
  SignalT M0_eq_inv_[16] = {};
  SignalT smU_[4] = {};
  SignalT smV_[4] = {};
  SignalT unit_v2_[4] = {};

  StateT S_in_[16] = {};
  StateT b_in_[4] = {};
  StateT unit_c2_b_[4] = {};
  StateT S_out_[36] = {};
  StateT b_out_[6] = {};

  int32_t profileId_ = 0;
  int32_t jfetModelId_ = 0;
  int32_t lfoShapeId_ = 0;
  int32_t outputGainModeId_ = 0;
  int32_t activeStages_ = 4;

  bool lfoFrozen_ = false;
  bool feedbackEnabled_ = false;
  bool analogWarmth_ = false;
  bool extraDcBlockerEnabled_ = false;
  bool initializeAtDcEquilibrium_ = true;
};

using WdfCoreF64 = MXRPhase90WdfCoreT<double, double>;
using WdfCoreMixed = MXRPhase90WdfCoreT<float, double>;
using WdfCoreF32 = MXRPhase90WdfCoreT<float, float>;

// Canonical backward-compatible alias (bit-identical to M4.1 / TypeScript reference)
using MXRPhase90WdfCore = WdfCoreF64;

static_assert(sizeof(WdfCoreF64) <= 2048,
              "WdfCoreF64 static instance footprint must stay <= 2 KB for MCU DTCM/SRAM.");
static_assert(sizeof(WdfCoreMixed) <= 1280,
              "WdfCoreMixed static instance footprint must stay <= 1.25 KB.");
static_assert(sizeof(WdfCoreF32) <= 768,
              "WdfCoreF32 static instance footprint must stay <= 768 B.");

} // namespace wdf_phase90
