# GeaStack (`geatsc`) Feasibility & Core Portability Audit

**Milestones:** M1.9 (Initial Audit) → **M2.13 (Hot-Loop Lowering & Scalar Refactor Completed)**  
**Target Reference:** `https://github.com/geastack/compiler`  
**Audited Core Modules:** `src/dsp/wdfPhase90.ts`, `src/dsp/wdfLinearAlgebra.ts`  
**Status:** Hot-loop kernel prepared for M4 native C++ / `geatsc` PoC (`geatsc` intentionally NOT invoked in M2; `float64` precision preserved throughout).

---

## 1. Portability Progress Achieved (M1 + M2.13)

| Requirement | M1 Status | **M2.13 Status** | Verified Evidence |
|---|---|---|---|
| Zero DOM / React / Web Audio imports in core | Ready | **Ready** | `src/dsp/wdfPhase90.ts` and `src/dsp/wdfLinearAlgebra.ts` have zero browser/Node imports. |
| Fixed-size preallocated state buffers | Ready | **Ready** | `Float64Array` members (`S_in`, `b_in`, `M0_eq_inv`, `smU`, `smV`, `unit_c2_b`, `unit_v2`, `S_out`, `b_out`, `stageVp`, `stageIS0`); `< 2 KB` per 4-stage instance. |
| Scalar-only hot-loop JFET evaluation (no temp objects/strings) | Pending | **Completed** | `computeJfetConductancePaperReference()` and `computeJfetConductanceSmoothMusical()` return raw `number` (S) with zero object/string literals; verified `10,201/10,201` exact bit-matches (`0 S` diff) against diagnostic `evaluateJfet*()`. |
| Numeric internal dispatch IDs in `processSample()` | Pending | **Completed** | String-union checks replaced in hot loop by integer constants (`JFET_MODEL_PAPER_ID = 0`, `JFET_MODEL_SMOOTH_ID = 1`, `LFO_SHAPE_TRIANGLE_ID = 0`, `LFO_SHAPE_CURVED_ID = 1`) plus pre-cached `cachedMakeUpGain` and `outputSignMultiplier`. |
| Monomorphic typed-array block APIs | Pending | **Completed** | Added explicit `processBlockF64(Float64Array, Float64Array)` and `processBlockF32(Float32Array, Float32Array)` with bit-identity (`4,096/4,096`) and block-size invariance (`1..1024`) tests. |
| Float64 precision preservation | Ready | **Preserved** | No premature `float32` conversion; precision study deferred to M5. |

---

## 2. Remaining Lowering Items for M4 (`geatsc` PoC) & M6 (MCU Targets)

1. **Setup-time `number[][]` matrices in `setupWDF()` & `wdfLinearAlgebra.ts`:**
   - Executed only during `prepare(sampleRate)`, never per-sample. Flattening setup arrays to static `Float64Array(16)` / `Float64Array(9)` will make initialization 100% static-memory compatible for MCUs.
2. **Error handling (`RangeError` / `Error` exceptions):**
   - Ideal for JS/TS and desktop C++ tests (`M2.14` invalid-parameter rejection policy). For embedded MCU builds compiled with `-fno-exceptions`, wrap setup checks behind integer status codes (`int32_t`) in the C++ adapter layer.
3. **Configuration adapter separation:**
   - Keep `Partial<WDFPhase90Parameters>` (`setParameters`, `getConfigurationSnapshot`, `getProfileStatus`) in the TypeScript host adapter layer while feeding flat numeric setters (`prepare`, `setSpeed`, `setLfoParams`, `setActiveStages`, `processBlockF64`) directly into the `geatsc` kernel module.

---

## 3. Target Hardware & Caution Note

- **Instance State Footprint:** `< 2 KB` of `float64` state (fits comfortably in SRAM/DTCM of `STM32H743`, `RP2350`, `ESP32-S3`, and `ESP32-P4`).
- **Host Benchmark Context:** On Node.js `v22.24.0` (`x64`), warmed-up `paper_reference` achieves `47.0x RT` at `96 kHz` (`diagOFF`) and `99.1x RT` at `48 kHz` (`diagOFF`). **Do NOT extrapolate V8 JIT throughput linearly to embedded MCUs** — real cycle counts, FPU throughput (`float64` vs `float32`), and ISR jitter must be measured directly on target silicon during M5–M6.
