# M4.1 — Native C++17 Static-Memory Core Pilot & CI Toolchain Automation

**Deliverables Covered:**
- **Phase 1 (CI & Toolchain Gap Closure):**
  - `scripts/test-playwright-audioworklet.ts` + `.github/workflows/ci.yml` (`browser-audioworklet` job)
  - `scripts/run-external-toolchains.ts` + `.github/workflows/external-references.yml` (`ngspice` + `faust` auto-installed on `ubuntu-latest`)
- **Phase 2 (M4 Static-Memory Core Lowering & Native C++17 Pilot):**
  - `src/dsp/wdfLinearAlgebra.ts` (`invertFlat2x2`, `invertFlat3x3`, `invertFlat4x4` zero-allocation flat inverters)
  - `src/dsp/wdfPhase90.ts` (`WdfStatusCode`, zero-allocation flat `setupWdfChecked()`, `prepareChecked`, `setParameterChecked`, `processBlockF64Checked`, `processBlockF32Checked`)
  - `native/cpp/wdf_phase90_core.hpp` (header-only C++17 static-memory WDF core, `-fno-exceptions -fno-rtti`, `sizeof = 1,040 B`)
  - `native/cpp/wdf_phase90_cli.cpp` (self-test, cross-language parity, and native `-O3` benchmark CLI)
  - `scripts/run-native-cpp-validation.ts` (`npm run validate:native`) → `reports/m4-native-cpp-validation.json`
  - `tests/dsp/m4_static_core_and_cpp.test.ts`

---

## 1. Phase 1 — Browser AudioWorklet & External Toolchain CI Automation

### Live Chromium AudioWorklet CI (`npm run test:browser:live`)
`scripts/test-playwright-audioworklet.ts` serves `dist/` on an ephemeral local HTTP server supporting both root (`/`) and GitHub Pages subpath (`/wdf-phase90/`), launches headless Chromium with Web Audio enabled, and verifies:
- Zero uncaught page errors or 404 asset responses at both `/` and `/wdf-phase90/`.
- `OfflineAudioContext` + compiled `Phase90AudioWorkletProcessor-*.js` produces finite, non-silent phased output.
- Live `AudioContext` (`48 kHz`) renders real audio-thread quanta through `AudioWorkletNode('wdf-phase90-processor')`, exercises live `setParam`, `applyPresetAtomic`, and `setBypass`, verifies `nonFiniteOutputCount === 0` and `processorErrorCount === 0`, and captures real Chromium `WorkletTimingStats` in `reports/m3-browser-audioworklet-live.json`.
- Wired into `.github/workflows/ci.yml` (`browser-audioworklet` job installing Playwright Chromium on `ubuntu-latest`). Locally in this container (where Playwright/Chromium are not installed), it cleanly reports `status: "pending_playwright_or_browser"` without fabricating browser results.

### Automated `ngspice` & `faust` Validation (`npm run validate:toolchains`)
`scripts/run-external-toolchains.ts` runs automatically in `.github/workflows/external-references.yml` (which installs `ngspice` and `faust` via `apt-get` on `ubuntu-latest`):
- **`ngspice` Model A:** Executes `ngspice -b references/spice/mxr_phase90_ideal.cir`, interpolates transient `v(v1)`, `v(v2)`, and `v(vout_raw)` over `[0.95 s, 1.00 s]` @ `96 kHz`, and verifies DC node bias and non-warping waveform/spectral alignment against `MXRPhase90WDF` (`reports/m3-ngspice-validation.json`).
- **`faust` (`ve.mxrPhase90`):** Compiles `references/faust/mxr_phase90_ref.dsp` via `faust -double -cn FaustMXRPhase90` and links a zero-dependency C++ Float64 driver with `g++` (no `libsndfile` required), comparing TS WDF vs Faust across `example1/2/3` (`reports/m3-faust-validation.json`).
- `scripts/run-reference-validation.ts` automatically ingests both JSON reports when present, replacing `unavailable` with real measured metrics.

---

## 2. Phase 2 — Static-Memory Lowering & Native C++17 Pilot (`reports/m4-native-cpp-validation.json`)

### TypeScript Core Lowering (`src/dsp/wdfLinearAlgebra.ts`, `src/dsp/wdfPhase90.ts`)
- Replaced all setup-time `number[][]` matrix allocations in `setupWDF()` with preallocated flat `Float64Array` work buffers and flat `invertFlat2x2` / `invertFlat3x3` / `invertFlat4x4` inverters.
- Added `-fno-exceptions`-ready status-code methods (`prepareChecked`, `setParameterChecked`, `processBlockF64Checked`, `processBlockF32Checked`) returning `WdfStatusCode` (`OK = 0`..`ERR_BUFFER_LENGTH_MISMATCH = 5`) while preserving backwards-compatible throwing wrappers.

### Native C++17 Core Verification (`native/cpp/wdf_phase90_core.hpp`)
- **Compiler:** `g++ (Debian 12.2.0-14+deb12u1) 12.2.0`
- **Flags Verified:**
  - Strict IEEE-754: `-std=c++17 -O3 -ffp-contract=off -fno-exceptions -fno-rtti -Wall -Wextra -Werror`
  - Fast FMA: `-std=c++17 -O3 -fno-exceptions -fno-rtti -Wall -Wextra -Werror`
- **Static Memory Footprint:** **`sizeof(MXRPhase90WdfCore) = 1,040 bytes`** (`static_assert <= 2048 B`, zero heap allocations, zero STL containers).
- **Self-Test:** `8 / 8` independent analytical 2N5952 golden JFET vectors passed, `-fno-exceptions` status codes verified, deterministic reset repeatability verified.

### Cross-Language TypeScript vs Native C++17 Parity Results

| Test Case | Sample Rate | Samples | Strict IEEE Max Abs Error | Exact Bit Matches | Fast FMA Max Abs Error | Status |
|---|---:|---:|---:|---:|---:|---|
| `paper_ref_44100_sine` | `44.1 kHz` | `44,100` | **`0.00e+0`** | **`44,100 / 44,100`** | `0.00e+0` | **PASS** |
| `paper_ref_48000_chirp` | `48.0 kHz` | `48,000` | **`0.00e+0`** | **`48,000 / 48,000`** | `0.00e+0` | **PASS** |
| `paper_ref_96000_dafx24_raw` | `96.0 kHz` | `96,000` | **`0.00e+0`** | **`96,000 / 96,000`** | `0.00e+0` | **PASS** |
| `paper_ref_frozen_lfo_48000` | `48.0 kHz` | `16,384` | **`0.00e+0`** | **`16,384 / 16,384`** | `0.00e+0` | **PASS** |
| `two_stage_48000` | `48.0 kHz` | `24,000` | **`0.00e+0`** | **`24,000 / 24,000`** | `0.00e+0` | **PASS** |
| `smooth_musical_48000_noise` | `48.0 kHz` | `48,000` | `2.55e-15` | `46,360 / 48,000` | `2.55e-15` | **PASS** |
| `vintage_musical_feedback_spread_48000` | `48.0 kHz` | `48,000` | `4.80e-15` | `31,187 / 48,000` | `4.80e-15` | **PASS** |
| **DAFx-24 Companion `example1` (`0.365 Hz`)** | `44.1 kHz` | `414,158` | **`0.00e+0`** | **`414,158 / 414,158`** | — | **PASS** (`64.46 dB` vs Authors WDF) |
| **DAFx-24 Companion `example2` (`1.925 Hz`)** | `44.1 kHz` | `414,158` | **`0.00e+0`** | **`414,158 / 414,158`** | — | **PASS** (`63.03 dB` vs Authors WDF) |
| **DAFx-24 Companion `example3` (`7.675 Hz`)** | `44.1 kHz` | `414,158` | **`0.00e+0`** | **`414,158 / 414,158`** | — | **PASS** (`51.84 dB` raw vs Authors WDF) |

### Host Native C++17 (`g++ -O3`) Render-Quantum Throughput (`128`-sample quanta, `4,000` quanta/scenario)

| Scenario | Sample Rate | Avg (ms) | Median (ms) | p99 (ms) | Budget Utilization | Realtime Factor |
|---|---:|---:|---:|---:|---:|---:|
| `paper_reference` | `44.1 kHz` | `0.01650` | `0.01321` | `0.06828` | `0.568%` | **`175.9x RT`** |
| `paper_reference` | `48.0 kHz` | `0.01509` | `0.01307` | `0.07527` | `0.566%` | **`176.8x RT`** |
| `paper_reference` | `96.0 kHz` | `0.01509` | `0.01321` | `0.06954` | `1.132%` | **`88.3x RT`** |
| `smooth_musical` | `48.0 kHz` | `0.02305` | — | — | `0.865%` | **`115.7x RT`** |
| `vintage_musical` | `48.0 kHz` | `0.02749` | — | — | `1.031%` | **`97.0x RT`** |
| `vintage_musical` | `96.0 kHz` | `0.02615` | — | — | `1.961%` | **`51.0x RT`** |

> **Hardware Disclaimer:** Desktop `x86_64` `g++ -O3` throughput must **not** be extrapolated linearly to embedded MCUs (`STM32H743`, `RP2350`, `ESP32-S3`, `ESP32-P4`). Target-silicon profiling and `float64` vs. mixed-precision vs. `float32` tradeoffs remain scheduled for Milestones M5–M6.
