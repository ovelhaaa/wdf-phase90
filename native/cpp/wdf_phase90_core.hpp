#pragma once
/**
 * M4 Native C++17 Static-Memory WDF Core for the MXR Phase 90
 *
 * Exact 1:1 native mirror of `src/dsp/wdfPhase90.ts` + `src/dsp/wdfLinearAlgebra.ts`
 * (Giampiccolo et al., DAFx-24, "Wave Digital Model of the MXR Phase 90 Based on
 *  a Time-Varying Resistor Approximation of JFET Elements").
 *
 * Embedded & GeaStack (`geatsc`) portability guarantees:
 *   - Compiles cleanly under `-std=c++17 -fno-exceptions -fno-rtti -Wall -Wextra -Werror`
 *   - Zero heap allocations (no `new`, `malloc`, `std::vector`, or STL containers)
 *   - Static double-precision instance footprint < 2 KB (`static_assert` enforced)
 *   - Host-independent numeric `setParameterChecked` / `getParameter` contract (IDs 0..41)
 *   - Explicit `WdfStatusCode` integer error returns (zero silent singular fallbacks)
 */

#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>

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
// ---------------------------------------------------------------------------

inline double computeJfetConductancePaperReference(
    double vgs, double vds, double Vp, double IS0, double lambda) noexcept {
  const double beta = IS0 / (Vp * Vp);
  const double vov = vgs - Vp;

  if (vds >= 0.0) {
    if (vov <= 0.0) {
      return kJfetPaperGmin;
    }
    const double early = 1.0 + lambda * vds;
    if (vds < vov) {
      const double gRaw = beta * (2.0 * vov - vds) * early;
      return gRaw > kJfetPaperGmin ? gRaw : kJfetPaperGmin;
    }
    const double gRaw = (beta * vov * vov * early) / vds;
    return gRaw > kJfetPaperGmin ? gRaw : kJfetPaperGmin;
  }

  // Reverse mode: vds < 0
  const double vgdMinusVp = vov - vds;
  if (vgdMinusVp <= 0.0) {
    return kJfetPaperGmin;
  }
  const double vsd = -vds;
  const double earlyRev = 1.0 + lambda * vsd;
  if (vov > 0.0) {
    const double gRaw = beta * (2.0 * vov + vsd) * earlyRev;
    return gRaw > kJfetPaperGmin ? gRaw : kJfetPaperGmin;
  }
  const double gRaw = (beta * vgdMinusVp * vgdMinusVp * earlyRev) / vsd;
  return gRaw > kJfetPaperGmin ? gRaw : kJfetPaperGmin;
}

inline double computeJfetConductanceSmoothMusical(
    double vgs, double vds, double Vp, double IS0, double lambda) noexcept {
  const double diff = vgs - Vp;
  constexpr double Vt = 0.028;
  double Veff = 0.0;
  if (diff > 0.25) {
    Veff = diff;
  } else if (diff < -0.25) {
    Veff = Vt * std::exp(diff / Vt);
  } else {
    Veff = Vt * std::log(1.0 + std::exp(diff / Vt));
  }

  const double g0 = (2.0 * IS0) / (Vp * Vp);
  const double gRaw = g0 * Veff * (1.0 + lambda * std::fabs(vds));
  return gRaw > kJfetSmoothGmin ? gRaw : kJfetSmoothGmin;
}

// ---------------------------------------------------------------------------
// Static-Memory Flat Matrix Inverters (Zero Heap Allocations)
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
// Static-Memory MXR Phase 90 WDF Core Class (1:1 Mirror of MXRPhase90WDF)
// ---------------------------------------------------------------------------

class MXRPhase90WdfCore {
 public:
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

  MXRPhase90WdfCore() noexcept {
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
    const WdfStatusCode status = setupWdfChecked();
    if (status != WdfStatusCode::OK) {
      return status;
    }
    reset(initializeAtDcEquilibrium_);
    return WdfStatusCode::OK;
  }

  void reset(bool initAtDcEquilibrium) noexcept {
    initializeAtDcEquilibrium_ = initAtDcEquilibrium;

    for (int i = 0; i < 4; ++i) b_in_[i] = 0.0;
    b_in_[3] = Vref;
    b_in_[1] = initAtDcEquilibrium ? -Vref : 0.0;

    for (int i = 0; i < 4; ++i) {
      unit_c2_b_[i] = 0.0;
      unit_v2_[i] = 0.0;
    }

    for (int i = 0; i < 6; ++i) b_out_[i] = 0.0;
    b_out_[2] = initAtDcEquilibrium ? -(R7 / (1.5 * R6 + R7)) * Vref : 0.0;

    prevV2Relative_ = 0.0;
    dcPrevIn_ = 0.0;
    dcPrevOut_ = 0.0;
    lfoPhase_ = 0.0;
    lfoSmoothState_ = lfoOffset_;
  }

  void setLfoPhase(double phase) noexcept {
    if (!std::isfinite(phase)) return;
    double p = std::fmod(phase, 1.0);
    if (p < 0.0) p += 1.0;
    lfoPhase_ = p;
    lfoSmoothState_ = lfoOffset_ + lfoAmplitude_ * evaluateTriangle(lfoPhase_);
  }

  double getLfoPhase() const noexcept { return lfoPhase_; }

  WdfStatusCode setParameterChecked(int32_t parameterId, double value) noexcept {
    if (!std::isfinite(value)) {
      return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
    }
    switch (parameterId) {
      case 0: // LFO_RATE_HZ
        if (value < 0.0 || value > 50.0) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        speedHz_ = value;
        return WdfStatusCode::OK;
      case 1: // LFO_BIAS_V
        if (value < 2.0 || value > 4.5) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        lfoOffset_ = value;
        return WdfStatusCode::OK;
      case 2: // LFO_AMPLITUDE_V
        if (value < 0.0) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        lfoAmplitude_ = value;
        return WdfStatusCode::OK;
      case 3: // LFO_DUTY_CYCLE
        if (value <= 0.0 || value >= 1.0) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        lfoDutyCycle_ = value;
        return WdfStatusCode::OK;
      case 4: // FEEDBACK_AMOUNT
        if (value < 0.0 || value > 0.95) return WdfStatusCode::ERR_INVALID_PARAM_VALUE;
        feedbackAmount_ = value;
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
          lfoPhase_ = p;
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

  inline double processSample(double vin) noexcept {
    // Stage 1: Input Buffer (Fig. 1, Eq. 20)
    const double bIn0 = -vin;
    const double bIn1 = b_in_[1];
    const double bIn3 = Vref;
    b_in_[0] = bIn0;
    b_in_[2] = 0.0;
    b_in_[3] = bIn3;

    const double a1_in = S_in_[4] * bIn0 + S_in_[5] * bIn1 + S_in_[7] * bIn3;
    const double a2_in = S_in_[8] * bIn0 + S_in_[9] * bIn1 + S_in_[11] * bIn3;

    b_in_[1] = a1_in;
    const double V1 = a2_in * 0.5;

    // LFO Modulation
    const double VLFO = stepLFO();
    const double vgs = VLFO - Vref;

    // Stage 2: 4-Stage All-Pass Cascade (Equilibrated Sherman-Morrison)
    double Vps_curr = V1;
    const bool fbEnabled = feedbackEnabled_;
    const double fbSignal = fbEnabled ? prevV2Relative_ * feedbackAmount_ : 0.0;

    const double* invM = M0_eq_inv_;
    const double u0 = smU_[0], u1 = smU_[1], u2 = smU_[2], u3 = smU_[3];
    const double v0 = smV_[0], v1 = smV_[1], v3 = smV_[3];
    const double smAlpha = smAlpha_;
    const double invGC2 = invGC2_;
    const double rsGc2 = rsGc2_;
    const int32_t activeStages =
        (activeStages_ < 1) ? 1 : (activeStages_ > 4 ? 4 : activeStages_);
    const int32_t jfetModelId = jfetModelId_;
    const double lambda = jfetLambda_;

    for (int32_t s = 0; s < activeStages; ++s) {
      const double stageVin = (s == 1 && fbEnabled) ? (Vps_curr - fbSignal) : Vps_curr;
      const double b0 = -stageVin;
      const double b3 = unit_c2_b_[s];
      const double vdsPrev = unit_v2_[s];

      const double g5 =
          (jfetModelId == 0)
              ? computeJfetConductancePaperReference(vgs, vdsPrev, stageVp_[s], stageIS0_[s], lambda)
              : computeJfetConductanceSmoothMusical(vgs, vdsPrev, stageVp_[s], stageIS0_[s], lambda);
      const double g5Scaled = g5 * invGC2;

      const double y0 = b0 - rsGc2 * b3;
      const double y1 = -b3;
      const double y3 = -(b0 + Vref) + 2.0 * rsGc2 * b3;

      const double w0_0 = invM[0] * y0 + invM[1] * y1 + invM[3] * y3;
      const double w0_1 = invM[4] * y0 + invM[5] * y1 + invM[7] * y3;
      const double w0_2 = invM[8] * y0 + invM[9] * y1 + invM[11] * y3;
      const double w0_3 = invM[12] * y0 + invM[13] * y1 + invM[15] * y3;

      const double vDotY = v0 * y0 + v1 * y1 + v3 * y3;
      const double beta = g5Scaled / (1.0 + smAlpha * g5Scaled);
      const double scale = beta * vDotY;

      const double w0 = w0_0 - scale * u0;
      const double w1 = w0_1 - scale * u1;
      const double w2 = w0_2 - scale * u2;
      const double w3 = w0_3 - scale * u3;

      const double a3 = 2.0 * w3 - b3;
      unit_c2_b_[s] = a3;
      unit_v2_[s] = w1;
      Vps_curr = -(w0 + w2 + w3);
    }

    const double V2 = Vps_curr;
    prevV2Relative_ = V2 - Vref;

    // Stage 3: Output Mixer & Passive High-Pass (C3 = 47 nF)
    const double bOut2 = b_out_[2];
    b_out_[0] = V2;
    b_out_[1] = 0.0;
    b_out_[3] = 0.0;
    b_out_[4] = V1;
    b_out_[5] = 0.0;

    const double a2_out = S_out_[12] * V2 + S_out_[14] * bOut2 + S_out_[16] * V1;
    const double a5_out = S_out_[30] * V2 + S_out_[32] * bOut2 + S_out_[34] * V1;

    b_out_[2] = a2_out;

    const double compensatedOut = outputSignMultiplier_ * (a5_out * 0.5) * cachedMakeUpGain_;

    double outVal = compensatedOut;
    if (analogWarmth_) {
      constexpr double threshold = 1.2;
      const double absOut = std::fabs(compensatedOut);
      if (absOut > threshold) {
        const double excess = absOut - threshold;
        const double sign = compensatedOut >= 0.0 ? 1.0 : -1.0;
        outVal = sign * (threshold + 0.5 * std::tanh(excess / 0.5));
      }
    }

    if (extraDcBlockerEnabled_) {
      const double hp = dcAlpha_ * (dcPrevOut_ + outVal - dcPrevIn_);
      dcPrevIn_ = outVal;
      dcPrevOut_ = hp;
      outVal = hp;
    }

    return outVal;
  }

  WdfStatusCode processBlockF64Checked(const double* input, double* output, size_t len) noexcept {
    if ((input == nullptr || output == nullptr) && len > 0) {
      return WdfStatusCode::ERR_BUFFER_LENGTH_MISMATCH;
    }
    for (size_t i = 0; i < len; ++i) {
      output[i] = processSample(input[i]);
    }
    return WdfStatusCode::OK;
  }

  WdfStatusCode processBlockF32Checked(const float* input, float* output, size_t len) noexcept {
    if ((input == nullptr || output == nullptr) && len > 0) {
      return WdfStatusCode::ERR_BUFFER_LENGTH_MISMATCH;
    }
    for (size_t i = 0; i < len; ++i) {
      output[i] = static_cast<float>(processSample(static_cast<double>(input[i])));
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
  }

  void syncInternalIds() noexcept {
    if (outputGainModeId_ == 2) {
      cachedMakeUpGain_ = 1.0;
      outputSignMultiplier_ = -1.0;
    } else if (outputGainModeId_ == 1) {
      cachedMakeUpGain_ = kTotalAnalyticalCompGain;
      outputSignMultiplier_ = -1.0;
    } else if (outputGainModeId_ == 3) {
      cachedMakeUpGain_ = kAuthorsMatlabMkupGain;
      outputSignMultiplier_ = 1.0;
    } else {
      cachedMakeUpGain_ = kStage3AnalyticalCompGain;
      outputSignMultiplier_ = -1.0;
    }
  }

  void updateStageJfetParams() noexcept {
    static constexpr double kDeltas[4] = {-0.65, 0.75, -0.35, 0.45};
    for (int u = 0; u < 4; ++u) {
      stageVp_[u] = jfetVp_ * (1.0 + jfetMatchingSpread_ * kDeltas[u]);
      stageIS0_[u] = jfetIS0_ * (1.0 - jfetMatchingSpread_ * kDeltas[u]);
    }
  }

  inline double evaluateTriangle(double phase) const noexcept {
    if (phase < lfoDutyCycle_) {
      return (phase / lfoDutyCycle_) * 2.0 - 1.0;
    }
    return 1.0 - ((phase - lfoDutyCycle_) / (1.0 - lfoDutyCycle_)) * 2.0;
  }

  inline double stepLFO() noexcept {
    if (lfoFrozen_) {
      const double frozenVoltage = lfoOffset_ + lfoAmplitude_ * evaluateTriangle(lfoFrozenPhase_);
      lfoSmoothState_ = frozenVoltage;
      return frozenVoltage;
    }

    lfoPhase_ += speedHz_ / fs_;
    if (lfoPhase_ >= 1.0) {
      lfoPhase_ -= std::floor(lfoPhase_);
    }

    const double rawVoltage = lfoOffset_ + lfoAmplitude_ * evaluateTriangle(lfoPhase_);
    if (lfoShapeId_ == 1) {
      lfoSmoothState_ += lfoFilterAlpha_ * (rawVoltage - lfoSmoothState_);
      return lfoSmoothState_;
    }
    return rawVoltage;
  }

  WdfStatusCode setupWdfChecked() noexcept {
    const double dt = 1.0 / fs_;
    const double rcDc = 1.0 / (2.0 * kPi * 22.0);
    dcAlpha_ = rcDc / (rcDc + dt);

    constexpr double rcLfo = 0.035;
    lfoFilterAlpha_ = 1.0 - std::exp(-dt / rcLfo);

    // 1. Stage 1: Input Buffer (4-port Eq. 20)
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
        S_in_[i * 4 + j] = 2.0 * sum - (i == j ? 1.0 : 0.0);
      }
    }

    // 2. Stage 2: Equilibrated Phase-Shifting Unit (Eq. 21 + M1.6)
    gC2_ = 2.0 * fs_ * C2;
    invGC2_ = 1.0 / gC2_;
    rsGc2_ = Rs * gC2_;
    const double gR3 = 1.0 / R3;
    const double gR4 = 1.0 / R4;
    const double gR5 = 1.0 / R5;

    const double m0Eq[16] = {
        1.0, 0.0, 0.0, -Rs * (gR3 + gC2_),
        0.0, gR5 * invGC2_, 0.0, -1.0,
        0.0, 0.0, 1.0, -gR3 / gR4,
        0.0, 1.0, 0.0, 1.0 + Rs * (gR3 + 2.0 * gC2_),
    };
    if (invertFlat4x4(m0Eq, M0_eq_inv_) != 0) {
      return WdfStatusCode::ERR_SINGULAR_MATRIX;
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

    // 3. Stage 3: Output Mixer & High-Pass (6-port Eq. 22)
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
        S_out_[i * 6 + j] = 2.0 * sum - (i == j ? 1.0 : 0.0);
      }
    }

    return WdfStatusCode::OK;
  }

  // Scalar configuration & state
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
  double cachedMakeUpGain_ = kStage3AnalyticalCompGain;
  double outputSignMultiplier_ = -1.0;

  double dcAlpha_ = 0.9968;
  double dcPrevIn_ = 0.0;
  double dcPrevOut_ = 0.0;
  double smAlpha_ = 0.0;
  double gC2_ = 0.0;
  double invGC2_ = 0.0;
  double rsGc2_ = 0.0;
  double prevV2Relative_ = 0.0;
  double lfoPhase_ = 0.0;
  double lfoSmoothState_ = 3.25;
  double lfoFilterAlpha_ = 0.05;

  // Fixed-size preallocated float64 WDF matrices & states
  double stageVp_[4] = {};
  double stageIS0_[4] = {};
  double S_in_[16] = {};
  double b_in_[4] = {};
  double M0_eq_inv_[16] = {};
  double smU_[4] = {};
  double smV_[4] = {};
  double unit_c2_b_[4] = {};
  double unit_v2_[4] = {};
  double S_out_[36] = {};
  double b_out_[6] = {};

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

static_assert(sizeof(MXRPhase90WdfCore) <= 2048,
              "MXRPhase90WdfCore static instance footprint must stay <= 2 KB for MCU DTCM/SRAM.");

}  // namespace wdf_phase90
