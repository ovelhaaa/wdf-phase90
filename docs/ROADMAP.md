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

## M3 — Real-Time Web Engine & AudioWorklet Migration *(Next)*
- Replace deprecated `ScriptProcessorNode` with a dedicated `AudioWorkletProcessor` running off the main UI thread.
- Lock-free parameter smoothing (`AudioParam` / ring-buffer) and zero-allocation diagnostic telemetry downsampling.
- Measure real browser audio-thread latency, glitch/xrun rate, and CPU headroom at 128-sample quantum.

## M4 — GeaStack (`geatsc`) Native C++ Core & Desktop Audio Plugin (CLAP / VST3 / AU)
- Extract the minimal static-memory `geatsc` kernel (flattening setup-time arrays and `-fno-exceptions` status codes) and run native TypeScript → C++ compilation with bit-level / `<1e-12` parity verification against the TS reference core.
- Integrate into a minimal desktop plugin host wrapper (CLAP / JUCE) supporting stereo/dual-mono operation, DAW automation, host sample rates (`44.1–192 kHz`), and optional local `faust`/`ngspice` cross-checks.

## M5 — Numerical Precision Study (`float64` vs Mixed Precision vs `float32`) & SIMD
- Using the M1.6 equilibrated formulation (`cond_2 ≈ 3.7`), systematically evaluate `float64`, mixed precision (`float64` capacitor states + `float32` scattering), and pure `float32` against the M1/M2 float64 reference across `44.1 / 48 / 96 kHz`.
- Benchmark SIMD/FMA vectorization across stereo/polyphonic channels and batched stage ops (NEON/PIE/Helium/AVX).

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
