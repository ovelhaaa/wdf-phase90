# GeaStack (`geatsc`) Feasibility & Core Portability Audit

**Milestones:** M1.9 (Initial Audit) → M2.13 (Hot-Loop Lowering) → **M3.10 (Host-Independent Numeric Parameter Contract Completed)**  
**Target Reference:** `https://github.com/geastack/compiler`  
**Audited Core Modules:** `src/dsp/wdfPhase90.ts`, `src/dsp/wdfLinearAlgebra.ts`, `src/audio/parameterContract.ts`, `src/audio/realtimePhase90Adapter.ts`  
**Status:** Core DSP kernel and numeric parameter contract (`setParameter`/`getParameter`) are ready for the M4 native C++ / `geatsc` pilot (`geatsc` intentionally NOT invoked in M3; `float64` precision preserved throughout).

---

## 1. Portability Progress Achieved (M1 + M2.13 + M3.10)

| Requirement | M1 Status | M2.13 Status | **M3.10 Status** | Verified Evidence |
|---|---|---|---|---|
| Zero DOM / React / Web Audio imports in core & RT adapter | Ready | Ready | **Ready** | `src/dsp/wdfPhase90.ts`, `src/dsp/wdfLinearAlgebra.ts`, `src/audio/parameterContract.ts`, and `src/audio/realtimePhase90Adapter.ts` have zero browser/DOM/Node imports. |
| Fixed-size preallocated state buffers | Ready | Ready | **Ready** | `Float64Array` members (`S_in`, `b_in`, `M0_eq_inv`, `smU`, `smV`, `unit_c2_b`, `unit_v2`, `S_out`, `b_out`, `stageVp`, `stageIS0`); `< 2 KB` per 4-stage instance. |
| Scalar-only hot-loop JFET evaluation (no temp objects/strings) | Pending | Completed | **Verified (+ Independent Golden Vectors)** | `computeJfetConductancePaperReference()` and `computeJfetConductanceSmoothMusical()` verified bit-identical (`10,201/10,201`) plus `8` independent analytical 2N5952 golden vectors across all 5 regions. |
| Numeric internal dispatch IDs in `processSample()` | Pending | Completed | **Verified** | Integer dispatch constants (`JFET_MODEL_*_ID`, `LFO_SHAPE_*_ID`) + cached makeup gain and polarity multiplier. |
| Monomorphic typed-array block APIs | Pending | Completed | **Verified** | `processBlockF64(Float64Array, Float64Array)` and `processBlockF32(Float32Array, Float32Array)` plus bit-identical settled `RealtimePhase90Adapter` fast path. |
| Host-independent integer parameter contract | Pending | Planned | **Completed (M3.10)** | `MXRPhase90WDF.setParameter(parameterId: number, value: number)` & `getParameter(parameterId: number)` directly on core (`IDs 0..16`, zero external imports), aligned with versioned `3.0.0` `Phase90ParamId` schema (`src/audio/parameterContract.ts`). |
| Real-time lifecycle decoupled from core | Pending | Planned | **Completed (M3.3–M3.5)** | Smoothing, atomic preset validation, `stateful`/`cpu_saving` bypass crossfading, channel policy, calibration, and telemetry live cleanly in `RealtimePhase90Adapter` outside `MXRPhase90WDF`. |
| Float64 precision preservation | Ready | Preserved | **Preserved** | No premature `float32` conversion; precision study deferred to M5. |

---

## 2. M4 Static-Memory Lowering & Native C++17 Pilot *(Completed)*

All three previously remaining lowering items for M4 have now been implemented and verified:

1. **Setup-time matrices flattened (`src/dsp/wdfLinearAlgebra.ts`, `src/dsp/wdfPhase90.ts`):**
   - `setupWdfChecked()` uses exclusively preallocated flat `Float64Array` buffers and flat `invertFlat2x2` / `invertFlat3x3` / `invertFlat4x4` inverters — zero `number[][]` allocations even during `prepare()`.
2. **Non-throwing `-fno-exceptions` status-code API (`WdfStatusCode`):**
   - Added `prepareChecked`, `setParameterChecked`, `processBlockF64Checked`, and `processBlockF32Checked` returning integer `WdfStatusCode` values (`0..5`) without throwing exceptions.
3. **Header-only C++17 core verified (`native/cpp/wdf_phase90_core.hpp`):**
   - Compiles cleanly with `g++ -std=c++17 -O3 -fno-exceptions -fno-rtti -Wall -Wextra -Werror`.
   - Static instance footprint: **`sizeof(MXRPhase90WdfCore) = 1,040 bytes`** (`static_assert <= 2048 B`), zero heap allocations, zero STL containers.
   - Cross-language parity (`reports/m4-native-cpp-validation.json`): **`0.00e+0` max abs error (`1,242,474 / 1,242,474` exact bit-identical samples across all 3 DAFx-24 companion WAVs and all `paper_reference` test suites)**, and `<= 4.80e-15` (~2 ULPs) in `smooth_musical`/`vintage_musical` transcendental modes.

---

## 3. Target Hardware & Caution Note

- **Measured Static Footprint:** **`1,040 bytes`** of `double` state per 4-stage instance (fits comfortably in SRAM/DTCM of `STM32H743`, `RP2350`, `ESP32-S3`, and `ESP32-P4`).
- **Host Benchmark Context:** On `x86_64` Linux (`g++ 12.2 -O3`), the native C++17 core averages **`0.01509 ms`** per `128`-sample quantum (`0.566%` budget, **`176.8x RT`**) at `48 kHz` and **`88.3x RT`** at `96 kHz` in `paper_reference` (`reports/m4-native-cpp-validation.json`). **Do NOT extrapolate desktop `x86_64` throughput linearly to embedded MCUs** — real cycle counts, FPU throughput (`float64` vs `float32`), and ISR jitter must be measured directly on target silicon during M5–M6.
