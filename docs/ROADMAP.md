# WDF MXR Phase 90 — Engineering Roadmap (M1–M8)

Long-term engineering plan for a scientifically grounded, musically compelling, multi-target Wave Digital Filter (WDF) emulation of the MXR Phase 90.

---

## M1 — Physical Model Audit & Reference Core *(Completed)*
- Full traceability audit against Giampiccolo et al. (DAFx-24) and Kirchhoff/WDF first principles.
- Pre-fix & post-fix reproducible baselines at `44.1 / 48 / 96 kHz` (seeded PRNG).
- Root-cause fixes for Stage 1 (`C1`/`RL` port swap & polarity), Stage 2 (`b0` polarity & `+35.7 V` DC runaway), and Stage 3 (native `C3` DC blocking, analytical `365/56` gain compensation).
- Algebraically equilibrated Stage 2 Sherman–Morrison solver (`cond_2` reduced from `3.42e8` to `3.69`, explicit singular-matrix errors).
- Explicit separation of JFET models (`paper_reference` symmetric Shichman–Hodges vs `smooth_musical`) and modeling profiles (`paper_reference` vs `vintage_musical`).
- Audited benchmark runner (`ExternalReferenceVector` import interface, coherent-gain Hann window), automated DSP test suite (`25/25`), and CI workflow.

## M2 — Scientific Validation, Reference Audio & Listening Lab *(Completed)*
- **Post-M1 hardening:** Scalar hot-loop JFET functions (`10,201/10,201` bit-identical), numeric internal dispatch IDs, monomorphic `processBlockF64`/`processBlockF32`, canonical `paper_reference_modified` divergence tracking, full configuration snapshots in all reports, and M1 Section 2.3 `H1` errata fix.
- **Independent Reference Validation:** License-respecting dataset manager (`references/manifest.json`, gitignored `references/cache/`), strictly linear non-warping 5-stage progressive alignment (NO DTW), and real validation against Politecnico di Milano companion WAVs:
  - **vs. Authors' MATLAB WDF (`example{1,2,3}_ours.wav`):** **`63.0–64.5 dB` SNR**, `0.06–0.07% NRMSE`, `r = 1.000000`, `≤ 0.002 dB` active spectral MAE.
  - **vs. Authors' LTspice (`example{1,2,3}_ltspice.wav`):** **`28.3–37.0 dB` SNR**, `1.41–3.84% NRMSE`, `r = 0.9993–0.9999`, `0.13–0.33 dB` active spectral MAE (matching authors' own WDF-vs-LTspice parity).
- **Faust & SPICE Harnesses:** Equation-level audit of `ve.mxrPhase90` (`faustlibraries/vaeffects.lib`, MIT) + reproducible Faust (`references/faust/mxr_phase90_ref.dsp`) and SPICE Model A (`references/spice/mxr_phase90_ideal.cir`) harnesses (CLI execution transparently marked `unavailable` where `faust`/`ngspice` are not installed).
- **Dynamic Modulation & Musical Lab:** 36-phase frozen-LFO notch tracking (`≤ 0.40%` error), bias/spread/harmonic sweeps, 10 curated presets, 12 deterministic signals, offline synchronized **Reference Lab (M2)** with 5 difference visualizations & exploratory ABX tool, dual-branch **Transparent Audio Path** (`Listening` vs `Analysis` mode bypassing limiter safely), `39/39` passing tests, warmed-up multi-rep benchmarks (`47.0x RT` @ `96 kHz` `diagOFF`), and offline-safe CI.

## M3 — Real-Time Audio Architecture & Scientific Regression Hardening *(Completed)*
- **M3.1 Scientific Regression Hardening:** Per-example 9-metric companion guardrails (`reports/m3-regression-report.json`), pinned SHA-256 + WAV metadata + paired dry integrity verification across all `12` real manifest entries (`manifest.json` v3.0.0), separate offline CI (`.github/workflows/ci.yml`) vs strict external-reference CI (`.github/workflows/external-references.yml`), `8` independent analytical 2N5952 golden JFET vectors, and explicit scientific claim boundaries.
- **M3.2–M3.7 AudioWorklet & Real-Time Engine:** Dedicated `Phase90AudioWorkletProcessor` (`wdf-phase90-processor`) compiled as a standalone Vite ES module (`dist/assets/Phase90AudioWorkletProcessor-*.js`, relative `./assets/` GitHub-Pages-safe base), explicit non-silent `ScriptProcessorNode` secondary fallback, zero-DOM `RealtimePhase90Adapter` (bit-identical settled equivalence vs offline `MXRPhase90WDF`), versioned `3.0.0` `Phase90ParamId` contract, sample-rate-independent smoothing, atomic pre-validated presets preserving LFO phase, `stateful` & `cpu_saving` bypass modes, explicit channel policy + dBFS-to-Volts calibration, latency-safe mutually-exclusive 3-phase Listening (`DynamicsCompressorNode` dynamics protection) vs Analysis (`Raw DSP`) switching, and bounded `10 / 20 / 30 Hz` MessagePort telemetry with tab-gated diagnostics.
- **M3.8–M3.11 Benchmarks, Reference Lab, Portability & Tests:** Node host 128-sample render-quantum benchmark (`reports/m3-realtime-performance.json`: `0.0314 ms` avg / `1.18%` budget @ `48 kHz` `paper_reference` `diagOFF`; real browser audio-thread capture explicitly marked `pending_browser_environment`), Reference Lab Web Worker (`referenceLabWorker.ts`) with exact active-buffer RMS matching, symmetric external WAV import, and gated exploratory ABX (`>= 0.4 s` gate + exact binomial `p`-value), M3.10 core `setParameter`/`getParameter` numeric hooks, `51/51` passing automated tests (`44` DSP + `7` RT adapter), and production bundle verification (`npm run test:browser`).

## M4 — GeaStack (`geatsc`) Native C++ Core & Desktop Audio Plugin *(Completed)*
- **M4.1 Static-Memory Core & Native C++17 Pilot *(Completed)*:**
  - Flattened all setup-time matrices in `src/dsp/wdfPhase90.ts` & `src/dsp/wdfLinearAlgebra.ts` to zero-allocation `Float64Array` buffers and added non-throwing `WdfStatusCode` APIs (`prepareChecked`, `setParameterChecked`, `processBlock*Checked`).
  - Built header-only C++17 core (`native/cpp/wdf_phase90_core.hpp`, **`sizeof = 1,040 B`**, `-fno-exceptions -fno-rtti -Wall -Wextra -Werror`) achieving **`0.00e+0` bit-identical parity (`1,242,474 / 1,242,474` samples)** against TypeScript across all 3 DAFx-24 companion WAVs and **`176.8x–623x RT` @ 48 kHz** across host CPUs (`reports/m4-native-cpp-validation.json`).
  - Wired **Playwright Chromium live AudioWorklet CI** (`scripts/test-playwright-audioworklet.ts` in `.github/workflows/ci.yml`) and automated **`ngspice` + `faust` external toolchain CI** (`scripts/run-external-toolchains.ts` in `.github/workflows/external-references.yml`).
- **M4.2 Cross-Platform Desktop Audio Plugin — CLAP + VST3 *(Completed)*:**
  - Wrapped `native/cpp/wdf_phase90_core.hpp` in a zero-allocation CLAP 1.2 stereo/dual-mono desktop plugin (`native/plugin/wdf_phase90_clap.cpp`) with 14 automatable parameters, sample-accurate event splitting, endian-safe state save/load, native 32-bit/64-bit audio buffers, in-place processing, stateful bypass, and zero latency.
  - Added cross-platform CMake (`native/plugin/CMakeLists.txt` via `free-audio/clap` v1.2.6 + `free-audio/clap-wrapper`) and GitHub Actions release builds (`.github/workflows/desktop-plugin.yml`) producing downloadable **Windows x64 (`.clap` + `.vst3`)**, **Linux x64 (`.clap` + `.vst3`)**, and **macOS (`.clap` + `.vst3`)** bundles verified by the native C++ CLAP host conformance & multi-rate (`44.1–192 kHz`) parity harness (`npm run validate:plugin`).
- **M4.3 Custom Hardware-Inspired Plugin UI & Factory Presets *(Completed)*:**
  - Built a zero-dependency pure C++17 anti-aliased software UI renderer (`native/plugin/gui/wdf_phase90_gui_renderer.hpp`, `760 × 440` logical px) with anodized MXR Phase 90 hero **SPEED** knob, pulsing live LFO LED, metallic **BYPASS** stomp footswitch, real-time LFO sweep oscilloscope + `V_LFO` / `R_JFET` / notch `f_b` telemetry + IN/OUT meters, 7 secondary knobs, circuit switches, and all **10 curated factory presets** (`native/plugin/gui/wdf_phase90_presets.hpp`).
  - Implemented native OS windowing backends for **Windows (Win32 `HWND` + `StretchDIBits`)**, **Linux (X11 `Window` + `XPutImage` + `CLAP_EXT_TIMER_SUPPORT`)**, and **macOS (Cocoa `NSView` + `CGImage`)** over `CLAP_EXT_GUI` (automatically bridged to VST3 by `clap-wrapper`), with lock-free SPSC GUI-to-audio gesture events (`CLAP_EVENT_PARAM_GESTURE_BEGIN/VALUE/END`) and automated host verification (`npm run validate:plugin`).

## M5 — Numerical Precision Study (`float64` vs Mixed Precision vs `float32`) & SIMD *(Completed)*
- Refactored `native/cpp/wdf_phase90_core.hpp` into precision-templated `MXRPhase90WdfCoreT<SignalT, StateT>` with `WdfCoreF64` (`1,088 B`, preserving `0.00e+0` bit-identical parity), `WdfCoreMixed` (`920 B`, `float32` Stage 2 Sherman–Morrison & JFET + `float64` `C1`/`C2`/`C3` wave states & LFO accumulator), and `WdfCoreF32` (`600 B`, verified **zero double-precision promotion** under `-Wdouble-promotion -Werror`).
- Measured exact accuracy across `44.1 / 48 / 96 kHz` (`npm run validate:precision`, `reports/m5-precision-study.json`, `docs/M5_PRECISION_STUDY.md`):
  - **`WdfCoreMixed`:** **`112.5–116.5 dB` SNR** across `44.1–96 kHz`, **`<= 0.032%` (`0.26 Hz`)** frozen-LFO notch error, **`-234 to -240 dBFS`** 10-second silence floor, and **`0.00000°`** LFO phase drift.
  - **Pure `WdfCoreF32`:** **`58.1–63.0 dB` SNR**, `0.78%` notch error, `-86.6 dBFS` floor at `48 kHz` (usable for budget-constrained 48 kHz live pedal), but degrades sharply at `96 kHz` (`43.6 dB` SNR, `18.08 dB` notch depth loss, `-70.8 dBFS` floor) — proving `WdfCoreMixed` is mandatory at `96 kHz` on SP-FPU MCUs.
- Built portable 4-channel 128-bit SIMD Structure-of-Arrays core (`native/cpp/wdf_phase90_simd_batch.hpp`, SSE/NEON/scalar, **`352 B` total / `88 B/ch`**) achieving **`3.26×` real speedup** (`0.00924 ms` vs `0.03009 ms` per 128-sample @ `48 kHz` quantum, `9.83e-7` parity vs. scalar `WdfCoreF32`).
- Produced the evidence-based M6 MCU suitability matrix: **`WdfCoreF64`** for **STM32H743**, **`WdfCoreMixed`** for **RP2350** (SP-FPU + DCP) and **ESP32-P4**, and **`WdfCoreMixed`** (or **`WdfCoreF32`** @ 48 kHz only) for **ESP32-S3**.

## M6 — Embedded MCU Bring-Up (STM32H743, RP2350, ESP32-S3, ESP32-P4)
- Compile `-fno-exceptions -fno-rtti` static-memory C++ core for each target:
  - **STM32H743** (Cortex-M7, hardware DP-FPU `float64` — natural first reference MCU).
  - **ESP32-P4** (RISC-V dual-core with FPU/PIE).
  - **ESP32-S3** (Xtensa LX7 single-precision FPU — informed by M5 precision study).
  - **RP2350** (Cortex-M33 / Hazard3 FPU).
- Measure exact cycles/sample, worst-case ISR jitter, RAM/flash usage, and I2S codec round-trip latency at `48 kHz` / `96 kHz`.

## M7 — Hardware-in-the-Loop & Physical Analog Pedal Validation
- Capture synchronized stimulus/response datasets (chirps, multi-amplitude sines, guitar DI) from physical Script Logo / Block Logo MXR Phase 90 units with calibrated voltage scaling (Category 5 evidence).
- Characterize real analog non-idealities (LM1458/TL062 rail slew/clipping, real 2N5952 quad mismatch, actual LFO oscillator waveform & R28/C8 curvature, 9 V power sag) and calibrate `vintage_musical` against measured hardware without altering `paper_reference`.

## M8 — Release, Packaging & Continuous Cross-Target Verification
- Unified CI matrix verifying TS reference tests, C++ native tests, AudioWorklet build, and regression envelopes against external LTspice/Faust/hardware vectors on every release.
