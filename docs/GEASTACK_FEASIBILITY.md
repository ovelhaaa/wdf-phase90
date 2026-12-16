# GeaStack (`geatsc`) Feasibility & Core Portability Audit

**Milestone:** M1.9 — Preparing the DSP Core for Future Native C++ Compilation via GeaStack (`geatsc`)
**Target Reference:** `https://github.com/geastack/compiler`
**Audited Core Modules:** `src/dsp/wdfPhase90.ts`, `src/dsp/wdfLinearAlgebra.ts`
**Status:** Prepared for M2 PoC (GeaStack NOT installed or executed in M1).

---

## 1. Architectural Separation Achieved in M1

The DSP core is now strictly isolated from browser, DOM, React, and Web Audio APIs:

| Requirement | M1 Status | Evidence |
|---|---|---|
| Zero DOM / React / Web Audio imports in core | **Ready** | `src/dsp/wdfPhase90.ts` and `src/dsp/wdfLinearAlgebra.ts` have zero browser/Node imports; run identically in Node CLI (`tsx`) and browser (`vite`). |
| Fixed-size preallocated state buffers | **Ready** | `S_in` (`Float64Array(16)`), `b_in` (`Float64Array(4)`), `M0_eq_inv` (`Float64Array(16)`), `smU`/`smV` (`Float64Array(4)`), `unit_c2_b`/`unit_v2` (`Float64Array(4)`), `S_out` (`Float64Array(36)`), `b_out` (`Float64Array(6)`), `stageVp`/`stageIS0` (`Float64Array(4)`). |
| Zero per-sample heap allocations in real-time path | **Ready** | `processSample()` and `processBlock()` perform strictly scalar `float64` arithmetic and indexed reads/writes on preallocated `Float64Array` members (verified bit-identical with `diagnosticsEnabled = false`). |
| Explicit, portable DSP lifecycle API | **Ready** | `prepare(sampleRate)`, `reset(initializeAtDcEquilibrium?)`, `setParameters(params)`, `processSample(vin)`, `processBlock(input, output)`, `getDiagnostics()`, `setDiagnosticsEnabled(enabled)`. |
| Backwards compatibility for web app | **Ready** | Legacy setters (`setSampleRate`, `setSpeed`, `processBuffer`, etc.) preserved as thin wrappers around core API. |

---

## 2. TypeScript Construct Audit for `geatsc` (AOT TS → C++)

While the real-time kernel is already allocation-free and scalar-heavy, the following specific TypeScript constructs in the current core should be audited or lowered into a thin `geatsc`-strict kernel wrapper during the **M2 GeaStack PoC**:

1. **Object-literal returns in `evaluateJfetPaperReference` / `evaluateJfetSmoothMusical`:**
   - Currently these pure helpers return `{ conductance, resistance, id, region }` for clarity and reuse in tests and `JfetExplorer.tsx`.
   - Inside `processSample()`, `computeGJFET()` calls `evaluateJfet*().conductance`. V8 escape-analyzes/inlines this in JS, but an AOT TS→C++ compiler (`geatsc`) may either require scalar-only helper functions (`computeJfetConductancePaperReference(): number`) or allocate a small struct/object if string field `region` is included.
   - **M2 Action:** Split out scalar-only `computeJfetConductance*(): number` for the hot loop so `processSample` never constructs any object literal or string literal, even without escape analysis.
2. **String-literal union types (`ModelingProfile`, `JfetModelType`, `LfoShapeType`, `OutputGainMode`):**
   - String comparisons inside `processSample()` (`this.jfetModel === 'paper_reference'`, `this.lfoShape === 'curved_analog'`) are cheap in JS, but map much cleaner to integer `enum` fields (`0 / 1`) in AOT C++ (`enum class` / `int32_t`).
   - **M2 Action:** Maintain integer enum flags internally inside the kernel while keeping string-union public wrappers for TypeScript/Web callers.
3. **Partial object parameter bags (`setParameters(params: Partial<WDFPhase90Parameters>)`) & spread syntax (`{ ...preset }`):**
   - Convenient for JS/React configuration, but `Partial<T>` / object spread / optional properties often have restricted or boxed lowering in AOT TS compilers.
   - **M2 Action:** Expose flat numeric setters (`setSpeedHz(f: number)`, `setLfoOffset(v: number)`, etc.) on the minimal `geatsc` kernel class, with `setParameters()` in the TS adapter layer.
4. **Union typed-array signature in `processBlock(input: Float64Array | Float32Array, ...)`:**
   - AOT compilers generally prefer monomorphic typed-array signatures (`processBlockF64(Float64Array, Float64Array)` and `processBlockF32(Float32Array, Float32Array)`).
5. **Exception throwing (`throw new Error(...)`) in `wdfLinearAlgebra.ts` & `prepare()`:**
   - Ideal for JS/TS and desktop C++ tests, whereas MCU targets (`ESP32-S3/P4`, `STM32H743`, `RP2350`) typically compile with `-fno-exceptions`.
   - **M2/M6 Action:** Keep explicit error checks in setup, returning an explicit status code (`int32_t`) in embedded C++ targets while throwing in the JS/TS wrapper.
6. **Nested `number[][]` temporary matrices in `setupWDF()` (non-real-time init only):**
   - Only executed on `prepare(sampleRate)`, never per-sample. Flattening setup arrays to fixed `Float64Array(16)` / `Float64Array(9)` will make `setupWDF()` 100% static-memory compatible for MCUs.

---

## 3. Target Hardware & Feasibility Summary

- **Memory footprint of one 4-stage `MXRPhase90WDF` instance:** `< 2 KB` of `float64` state (easily fits in SRAM/DTCM of `STM32H743`, `RP2350`, `ESP32-S3`, and `ESP32-P4`).
- **Arithmetic cost per sample (4 stages, equilibrated Sherman–Morrison):** ~140–180 FLOPs/sample + 4 divisions (`1 / g5` avoided in hot loop when `diagnosticsEnabled = false`!).
- **Verdict:** **Highly feasible** for M2 `geatsc` C++ PoC after lowering the 4 hot-loop TS idioms listed above (scalar JFET conductance helper, numeric internal flags, monomorphic `processBlock`, flattened setup buffers) without altering any WDF mathematics.
