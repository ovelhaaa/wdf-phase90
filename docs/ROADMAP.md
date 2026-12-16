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

## M2 — External Reference Parity & GeaStack (`geatsc`) C++ PoC
- Import real external reference waveforms & spectra from:
  1. LTspice (`polimi-ispl/mxrphase90/LTspice/MXRphase90.asc`),
  2. Authors' MATLAB reference (`polimi-ispl/mxrphase90/main.m`),
  3. Faust `vaeffects.lib` (`mxrPhase90`).
- Compute local MSE and spectral MAE(dB) via `ExternalReferenceVector` and resolve any remaining subtle gain/phase/JFET discrepancies.
- Refactor hot-loop TS idioms identified in `docs/GEASTACK_FEASIBILITY.md` (scalar JFET helper, numeric flags, flattened setup arrays) and run first `geatsc` TypeScript → C++ PoC with bit-level / `<1e-12` parity tests against the TS reference core.

## M3 — Real-Time Web Engine & AudioWorklet Migration
- Replace deprecated `ScriptProcessorNode` with a dedicated `AudioWorkletProcessor` running off the main UI thread.
- Lock-free parameter smoothing (`AudioParam` / ring-buffer) and zero-allocation diagnostic telemetry downsampling.
- Measure real browser audio-thread latency, glitch/xrun rate, and CPU headroom at 128-sample quantum.

## M4 — Desktop Audio Plugin (CLAP / VST3 / AU)
- Integrate the generated/shared C++ WDF core into a minimal desktop plugin host wrapper (JUCE or CLAP/C++).
- Support stereo/dual-mono operation, DAW automation, host sample rates (`44.1–192 kHz`), and offline bounce bit-parity against the M1/M2 reference suite.

## M5 — Numerical Precision Study (`float64` vs Mixed Precision vs `float32`) & SIMD
- Using the M1.6 equilibrated formulation (`cond_2 ≈ 3.7`), systematically evaluate `float64`, mixed precision (`float64` capacitor states + `float32` scattering), and pure `float32` against the M1 float64 reference across `44.1 / 48 / 96 kHz`.
- Benchmark SIMD/FMA vectorization across 4 stages (note: stages are serially cascaded in time, while stereo/polyphonic channels or batched vector ops within a stage can use NEON/PIE/Helium/AVX).

## M6 — Embedded MCU Bring-Up (STM32H743, RP2350, ESP32-S3, ESP32-P4)
- Compile `-fno-exceptions -fno-rtti` static-memory C++ core for each target:
  - **STM32H743** (Cortex-M7, hardware DP-FPU `float64` — natural first reference MCU!).
  - **ESP32-P4** (RISC-V dual-core with FPU/PIE).
  - **ESP32-S3** (Xtensa LX7 single-precision FPU — informed by M5 precision study).
  - **RP2350** (Cortex-M33 / Hazard3 FPU).
- Measure exact cycles/sample, worst-case ISR jitter, RAM/flash usage, and I2S codec round-trip latency at 48 kHz / 96 kHz.

## M7 — Hardware-in-the-Loop & Physical Analog Pedal Validation
- Capture synchronized stimulus/response datasets (chirps, multi-amplitude sines, guitar DI) from physical Script Logo / Block Logo MXR Phase 90 units.
- Characterize real analog non-idealities (LM1458/TL062 rail slew/clipping, real 2N5952 quad mismatch, actual LFO oscillator waveform & R28/C8 curvature, 9 V power sag) and calibrate the `vintage_musical` profile against measured hardware without altering `paper_reference`.

## M8 — Release, Packaging & Continuous Cross-Target Verification
- Unified CI matrix verifying TS reference tests, C++ native tests, AudioWorklet build, and regression envelopes against external LTspice/hardware vectors on every release.
