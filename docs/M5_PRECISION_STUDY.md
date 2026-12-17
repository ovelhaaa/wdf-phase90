# M5 — Numerical Precision Study (`float64` vs. Mixed Precision vs. `float32`) & 4-Channel SIMD

This report documents the empirical M5 numerical precision and SIMD study for the MXR Phase 90 Wave Digital Filter (WDF) C++17 core (`native/cpp/wdf_phase90_core.hpp` and `native/cpp/wdf_phase90_simd_batch.hpp`). All numbers are reproduced automatically via `npm run validate:precision` and archived in `reports/m5-precision-study.json`.

---

## 1. Precision Variants & Zero-Double-Promotion Proof

`native/cpp/wdf_phase90_core.hpp` is templated as `MXRPhase90WdfCoreT<SignalT, StateT>`, with setup-time small matrix inversions (`2×2`, `4×4`, `3×3`) always executed once in `float64` before casting scattering coefficients to `SignalT`/`StateT`.

| Type Alias | `SignalT` (Stage 2 Sherman–Morrison + JFET) | `StateT` (`C1`, `C2[0..3]`, `C3` Waves, LFO Accumulator, DC Blocker) | `sizeof` (DTCM) | Backward Parity vs. TypeScript |
| :--- | :---: | :---: | :---: | :--- |
| **`WdfCoreF64`** (`MXRPhase90WdfCore`) | `double` (`float64`) | `double` (`float64`) | **`1,088 B`** | **`0.00e+0` bit-identical** (`validate:native` 7/7 PASS) |
| **`WdfCoreMixed`** | `float` (`float32`) | `double` (`float64`) | **`920 B`** | Studio-transparent (`112.5–116.5 dB` SNR across 44.1–96 kHz) |
| **`WdfCoreF32`** | `float` (`float32`) | `float` (`float32`) | **`600 B`** | **Verified `0` double promotions** (`-Wdouble-promotion -Werror`) |
| **`MXRPhase90Wdf4ChBatchF32`** | 4-lane `Vec4f` (`float32`) | 4-lane `alignas(16)` `float32` | **`352 B`** (`88 B/ch`) | `9.83e-7` max abs diff vs. 4× scalar `WdfCoreF32` |

> **Hardware SP-FPU Verification:** `WdfCoreF32::processSample(float)` compiles cleanly under `g++ -std=c++17 -O3 -fno-exceptions -fno-rtti -Wall -Wextra -Wdouble-promotion -Werror`, proving **zero accidental `double` conversions** in the inner audio loop for single-precision-only MCUs (ESP32-S3, ESP32-P4, RP2350 SP-FPU).

---

## 2. Waveform Accuracy vs. `float64` Reference (`44.1 / 48 / 96 kHz`)

Each regime is evaluated over 1 second (44,100 / 48,000 / 96,000 samples) against `WdfCoreF64`:

| Sample Rate | Regime | Precision Mode | SNR (dB) | NRMSE (%) | DC Diff (mV) | Peak Spectral Err (dB) |
| :---: | :--- | :--- | :---: | :---: | :---: | :---: |
| `44.1 kHz` | `paper_ref_sine_1khz` | **`mixed_f32_f64state`** | **`116.47`** | `0.0001%` | `0.0000` | `0.000` |
| `44.1 kHz` | `paper_ref_sine_1khz` | `float32` | `58.28` | `0.1220%` | `0.0427` | `0.001` |
| `44.1 kHz` | `paper_ref_multitone` | **`mixed_f32_f64state`** | **`114.07`** | `0.0002%` | `0.0000` | `0.000` |
| `44.1 kHz` | `paper_ref_multitone` | `float32` | `59.34` | `0.1079%` | `0.0436` | `0.001` |
| `44.1 kHz` | `vintage_musical_fb` | **`mixed_f32_f64state`** | **`115.32`** | `0.0002%` | `0.0000` | `0.000` |
| `44.1 kHz` | `vintage_musical_fb` | `float32` | `55.48` | `0.1683%` | `0.0441` | `0.006` |
| `48 kHz` | `paper_ref_sine_1khz` | **`mixed_f32_f64state`** | **`116.13`** | `0.0002%` | `0.0000` | `0.000` |
| `48 kHz` | `paper_ref_sine_1khz` | `float32` | `61.49` | `0.0842%` | `0.0056` | `0.000` |
| `48 kHz` | `paper_ref_multitone` | **`mixed_f32_f64state`** | **`114.18`** | `0.0002%` | `0.0000` | `0.000` |
| `48 kHz` | `paper_ref_multitone` | `float32` | `63.00` | `0.0708%` | `0.0075` | `0.001` |
| `48 kHz` | `vintage_musical_fb` | **`mixed_f32_f64state`** | **`115.40`** | `0.0002%` | `0.0000` | `0.000` |
| `48 kHz` | `vintage_musical_fb` | `float32` | `58.12` | `0.1242%` | `0.0064` | `0.005` |
| `96 kHz` | `paper_ref_sine_1khz` | **`mixed_f32_f64state`** | **`116.35`** | `0.0002%` | `0.0000` | `0.000` |
| `96 kHz` | `paper_ref_sine_1khz` | `float32` | **`43.64`** | `0.6575%` | `0.0821` | `0.004` |
| `96 kHz` | `paper_ref_multitone` | **`mixed_f32_f64state`** | **`112.54`** | `0.0002%` | `0.0000` | `0.000` |
| `96 kHz` | `paper_ref_multitone` | `float32` | **`44.64`** | `0.5863%` | `0.0834` | `0.006` |
| `96 kHz` | `vintage_musical_fb` | **`mixed_f32_f64state`** | **`113.84`** | `0.0002%` | `0.0000` | `0.000` |
| `96 kHz` | `vintage_musical_fb` | `float32` | **`50.49`** | `0.2990%` | `0.0811` | `0.018` |

### Physical Root Cause of Pure `float32` Degradation at `96 kHz`
Even with the M1.6 equilibrated Stage 2 matrix (`cond_2 ≈ 3.69`), the input/output DC coupling capacitors (`C1 = 10 nF`, `C3 = 10 nF`) and all-pass capacitors (`C2 = 47 nF`) sit on the `+5.1 V` DC rail (`Vref`) with bilinear-transform poles tightly clustered near `z = +1` as `f_s` increases (`2 f_s R C >> 1`). Storing those 6 wave-variable states in 24-bit `float32` mantissa loses ~8–10 bits to the `5.1 V` bias rail and integrator pole quantization, dropping pure `float32` SNR by **~17 dB** when moving from `48 kHz` (`61.5 dB`) to `96 kHz` (`43.6 dB`).

Keeping **only** those 6 capacitor wave states (`b_in_1`, `c2_b[0..3]`, `b_out_2`) + the LFO phase accumulator and DC blocker in `float64` (`WdfCoreMixed`) while executing the entire 4-stage JFET + Sherman–Morrison scattering kernel in `float32` recovers **+53 to +72 dB of SNR** (`112.5–116.5 dB` across all rates).

---

## 3. Frozen-LFO Notch Accuracy (12 LFO Phases)

Evaluated across 12 evenly spaced frozen LFO phases via 16,384-sample impulse response FFT against `WdfCoreF64`:

| Sample Rate | Precision Mode | Max Notch Freq Error (Hz) | Max Notch Freq Error (%) | Max Notch Depth Error (dB) |
| :---: | :--- | :---: | :---: | :---: |
| `48 kHz` | **`mixed_f32_f64state`** | **`0.165 Hz`** | **`0.0167%`** | **`0.766 dB`** |
| `48 kHz` | `float32` | `5.527 Hz` | `0.7753%` | `1.042 dB` |
| `96 kHz` | **`mixed_f32_f64state`** | **`0.264 Hz`** | **`0.0321%`** | **`0.513 dB`** |
| `96 kHz` | `float32` | **`31.154 Hz`** | **`7.7612%`** | **`18.076 dB`** |

At `96 kHz`, pure `float32` loses **`18.08 dB`** of notch cancellation depth and drifts **`31.15 Hz` (`7.76%`)** in notch center frequency, confirming that pure `float32` should **not** be deployed at `96 kHz`. `WdfCoreMixed` remains within **`0.26 Hz` (`0.032%`)** and **`0.51 dB`** at `96 kHz`.

---

## 4. 10-Second DC Stability, Silence Noise Floor & LFO Phase Drift

10 seconds of continuous zero-input processing (`480,000` / `960,000` samples) at `speed = 2.0 Hz`:

| Sample Rate | Precision Mode | Silence DC Offset (mV) | Silence Limit-Cycle Floor (dBFS) | 10-Second LFO Phase Drift (deg) |
| :---: | :--- | :---: | :---: | :---: |
| `48 kHz` | `float64` | `0.00000 mV` | `-240.0 dBFS` | `0.00000°` |
| `48 kHz` | **`mixed_f32_f64state`** | **`0.00000 mV`** | **`-240.0 dBFS`** | **`0.00000°`** |
| `48 kHz` | `float32` | `0.04701 mV` | `-86.6 dBFS` | `1.00486°` |
| `96 kHz` | `float64` | `0.00000 mV` | `-234.7 dBFS` | `0.00000°` |
| `96 kHz` | **`mixed_f32_f64state`** | **`0.00000 mV`** | **`-234.4 dBFS`** | **`0.00000°`** |
| `96 kHz` | `float32` | `0.28826 mV` | `-70.8 dBFS` | `1.98528°` |

---

## 5. 128-Sample Throughput & 4-Channel 128-Bit SIMD Acceleration

Measured on host x86_64 Linux (`g++ 12.2.0 -O3 -fno-exceptions -fno-rtti`):

| Benchmark (`128` frames / quantum) | Avg Quantum (ms) | Real-Time Budget (%) | Real-Time Factor |
| :--- | :---: | :---: | :---: |
| `mono_f64_paper_48k` | `0.00810 ms` | `0.304%` | `329.1× RT` |
| `mono_mixed_paper_48k` | `0.01027 ms` | `0.385%` | `259.6× RT` |
| `mono_f32_paper_48k` | `0.00770 ms` | `0.289%` | `346.4× RT` |
| `mono_f64_paper_96k` | `0.00825 ms` | `0.619%` | `161.7× RT` |
| `mono_mixed_paper_96k` | `0.00853 ms` | `0.640%` | `156.3× RT` |
| `mono_f32_paper_96k` | `0.00788 ms` | `0.591%` | `169.1× RT` |
| `mono_f64_vintage_48k` | `0.01606 ms` | `0.602%` | `166.1× RT` |
| `mono_mixed_vintage_48k` | `0.01586 ms` | `0.595%` | `168.2× RT` |
| `mono_f32_vintage_48k` | `0.01374 ms` | `0.515%` | `194.1× RT` |
| **4-Channel Scalar `WdfCoreF32` @ 48 kHz** | `0.03009 ms` | `1.128%` | `88.6× RT` (4 ch) |
| **4-Channel SoA SIMD `MXRPhase90Wdf4ChBatchF32` @ 48 kHz** | **`0.00924 ms`** | **`0.347%`** | **`288.6× RT` (4 ch) — `3.26×` speedup** |

Using portable 128-bit `Vec4f` (`__m128` SSE / `float32x4_t` NEON / branchless scalar fallback) with Structure-of-Arrays (`alignas(16)`) state layout and branchless symmetric Shichman–Hodges JFET math yields a **`3.26×` real speedup** over 4 scalar `WdfCoreF32` instances while maintaining **`9.83e-7`** max absolute parity.

---

## 6. Embedded MCU Target Suitability Matrix (M6 Bring-Up Guidance)

| Target MCU | Architecture & FPU/SIMD | Recommended @ `48 kHz` | Recommended @ `96 kHz` | DTCM / Ch | Engineering Rationale |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **STM32H743** | ARM Cortex-M7 @ 480 MHz (HW **DP-FPU `float64`** + SP-FPU, 128 KB DTCM) | **`WdfCoreF64`** (`float64`) | **`WdfCoreF64`** (`float64`) | **`1,088 B`** | Hardware double-precision FPU runs full DAFx-24 reference precision (`0.00e+0`, `-240 dBFS` floor, `0.000°` drift) with zero soft-float penalty. |
| **RP2350** | Dual ARM Cortex-M33 @ 150 MHz (HW SP-FPU + **HW DCP double coprocessor**) | **`WdfCoreMixed`** (`float32` + `float64` states) | **`WdfCoreMixed`** (`float32` + `float64` states) | **`920 B`** | Heavy Stage 2 Sherman–Morrison & JFET run on single-cycle SP-FPU; 6 capacitor states & LFO use the built-in DCP coprocessor for `>112 dB` SNR & `<=0.032%` notch error. |
| **ESP32-P4** | Dual RISC-V @ 400 MHz (HW SP-FPU + PIE 128-bit SIMD, soft `float64`) | **`WdfCoreMixed`** | **`WdfCoreMixed`** | **`920 B`** | 400 MHz clock easily absorbs the 6 soft-`float64` state/LFO updates/sample while running Stage 2 on HW SP-FPU; pure `float32` (`600 B`, `58–63 dB` SNR) is viable at `48 kHz` only for dense PIE-SIMD polyphony. |
| **ESP32-S3** | Dual Xtensa LX7 @ 240 MHz (HW SP-FPU + PIE SIMD, soft `float64`) | **`WdfCoreMixed`** *(or `WdfCoreF32` for tight 48 kHz pedal budget)* | **`WdfCoreMixed`** *(never pure `float32`)* | **`920 B`** *(or `600 B` F32)* | Zero double-promotion lets `WdfCoreF32` run 100% on SP-FPU at `48 kHz` (`58–63 dB` SNR, `0.78%` notch err, `-86.6 dBFS` floor), whereas `96 kHz` requires `WdfCoreMixed` to prevent `43.6 dB` SNR / `18.1 dB` notch collapse. |
