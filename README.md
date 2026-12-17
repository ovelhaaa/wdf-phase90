# Duna Stereo Phaser

![Duna native editor](docs/images/plugin-ui-reference.png)

[Desktop plugin and installation](docs/M4_DESKTOP_PLUGIN.md) · CLAP and VST3. The web simulator and scientific validation tools retain their WDF Phase 90 names.

A scientifically grounded, Wave Digital Filter (WDF) virtual-analog simulation of the 1974 **MXR Phase 90** guitar phaser pedal, implementing the time-varying JFET resistor formulation of Giampiccolo et al. (DAFx-24) with an interactive studio UI, offline Reference Listening Lab, and reproducible automated validation suite.

---

## Scientific Basis & References

- **Primary Paper (DAFx-24):** Giampiccolo et al., *Wave Digital Model of the MXR Phase 90 Based on a Time-Varying Resistor Approximation of JFET Elements*, DAFx-24 ([paper](https://www.dafx.de/paper-archive/details/l7OAwF88JPEE1sFRdc9Q2Q), [companion page](https://polimi-ispl.github.io/mxrphase90/), [MATLAB repo](https://github.com/polimi-ispl/mxrphase90)).
- **Independent Reference (Faust):** `ve.mxrPhase90` in GRAME `faustlibraries/vaeffects.lib` ([docs](https://faustlibraries.grame.fr/libs/vaeffects/), MIT license).
- **Supporting Analog Literature:** DAFx-14 / DAFx-16 MXR Phase 90 modeling notes (analog LFO RC curvature, JFET quad matching tolerance, bias trimpot sensitivity).
- **Future Native C++ Target:** GeaStack compiler (`geatsc`, [github.com/geastack/compiler](https://github.com/geastack/compiler)).

---

## Architecture Highlights

- **Pure TypeScript WDF Core (`src/dsp/wdfPhase90.ts`, `src/dsp/wdfLinearAlgebra.ts`):**
  - Zero browser, DOM, React, or Web Audio dependencies; runs identically in browser, AudioWorklet, Web Worker, and Node.js.
  - Equilibrated Stage 2 Sherman–Morrison solver (`cond_2 ≈ 3.69` vs `3.42 × 10⁸` raw).
  - Pure scalar hot-loop JFET conductance evaluators (`computeJfetConductancePaperReference`, `computeJfetConductanceSmoothMusical`), internal numeric dispatch IDs, monomorphic `processBlockF64` / `processBlockF32` APIs, and M3.10 host-independent numeric `setParameter(id, value)` / `getParameter(id)` hooks.
  - Explicit separation of `paper_reference` (canonical DAFx-24 equations), `paper_reference_modified` (auto-flagged when canonical parameters diverge), and `vintage_musical` (creative vintage extensions).
- **Real-Time AudioWorklet Engine (`src/audio/*`, `src/dsp/audioEngine.ts`):**
  - **Primary AudioWorklet Backend:** Dedicated `Phase90AudioWorkletProcessor` (`wdf-phase90-processor`) bundled as a standalone Vite ES module (`?worker&url`, GitHub-Pages-safe relative `./assets/` base) wrapping the zero-DOM `RealtimePhase90Adapter` and single authoritative `MXRPhase90WDF` core.
  - **Explicit Non-Silent Fallback:** Falls back to `ScriptProcessorNode` (sharing the exact same `RealtimePhase90Adapter`) **only** when `AudioWorklet` is unavailable, surfaced prominently via UI badges and banners.
  - **Versioned Parameter Contract (`3.0.0`) & Lifecycle:** Sample-rate-independent smoothing preserving LFO phase continuity, pre-validated atomic preset transitions, `stateful` & `cpu_saving` bypass modes, documented mono/stereo downmix policy, explicit dBFS-to-Volts calibration presets, and bounded `10 / 20 / 30 Hz` MessagePort telemetry with tab-aware diagnostic gating.
  - **Latency-Safe Monitoring Modes:** Mutually-exclusive 3-phase transition (`15 ms` fade-out → `10 ms` zero-overlap guard → `15 ms` fade-in) between **`Listening (Dyn Prot)`** (`DynamicsCompressorNode` monitoring dynamics protection — explicitly documented as *not* a guaranteed brickwall limiter) and **`Analysis (Raw DSP)`** (`-6 dB` clean bypass with live raw peak/clip counters).
- **Validation & Reference Lab (`src/validation/*`, `src/components/ReferenceLabView.tsx`):**
  - Dedicated ES Web Worker (`src/validation/referenceLabWorker.ts`) for off-main-thread Float64 rendering, zero-dependency RIFF/WAVE decoding, strictly linear non-warping 5-stage progressive alignment (NO DTW), and Welch/STFT analysis.
  - Exact active-buffer RMS matching, symmetric external WAV import on Input A or B with explicit resampling/truncation warnings, gated exploratory ABX (`≥ 0.4 s` A/B/X listening gate + exact one-sided binomial `p`-value + auto-reset on config change), and 10 curated presets (`src/dsp/musicalPresets.ts`).

---

## Package Manager & Commands

This repository tracks dependencies with `bun.lock` (`bun install --frozen-lockfile` in CI) and exposes standard npm scripts runnable via `npm run ...` or `bun run ...`:

| Command | Purpose |
|---|---|
| `npm run dev` | Start Vite development server on port `3000` |
| `npm run build` | Production Vite web bundle (including standalone AudioWorklet & Web Worker ES assets) |
| `npm run lint` | Strict TypeScript type-check (`tsc --noEmit`) |
| `npm run test:dsp` | Run M1–M4 DSP, regression hardening & static-memory C++ tests (`47` tests) |
| `npm run test:realtime` | Run M3 real-time adapter equivalence, smoothing, preset, bypass & calibration tests (`7` tests) |
| `npm run test:all` | Run complete automated test suite (`54` tests) |
| `npm run test:browser` | Verify compiled Vite AudioWorklet & Reference Lab Worker bundles + report browser binary status |
| `npm run test:browser:live` | Run live Playwright Chromium AudioWorklet audio-thread verification across `/` & `/wdf-phase90/` |
| `npm run benchmark:dsp` | Run M1 DAFx-24 Section 5 benchmark & matrix conditioning report |
| `npm run benchmark:realtime` | Run M3.8 128-sample render-quantum real-time adapter benchmark (`reports/m3-realtime-performance.json`) |
| `npm run references:fetch` | Download external `polimi-ispl` reference WAVs & `main.m` locally into gitignored `references/cache/` (`-- --strict` enforces SHA-256) |
| `npm run references:inspect` | Inspect reference manifest v3.0.0, pinned SHA-256 hashes, WAV metadata, and local toolchain availability |
| `npm run validate:references` | Run offline-safe reference validation (golden JFET vectors + cached companion WAVs if present) |
| `npm run validate:external` | Run strict external-reference validation (enforces SHA-256 + all 9 M3.1 multi-metric companion guardrails) |
| `npm run validate:toolchains` | Run automated `ngspice` Model A & `faust` `ve.mxrPhase90` validation when installed (enabled in external CI) |
| `npm run validate:native` | Compile native C++17 core (`-fno-exceptions -fno-rtti`), verify bit-level TS parity & run `-O3` benchmarks |
| `npm run validate:modulation` | Run M2 36-phase frozen-LFO notch tracking, bias, spread, and harmonic analysis |
| `npm run validate:all` | Run complete offline-safe M2 + M3 validation & benchmark pipeline (`reports/m2-*.json`, `reports/m3-*.json`) |

---

## External References & Licensing Policy

External companion audio (`polimi-ispl.github.io/mxrphase90`) and upstream MATLAB sources are **not committed to Git**. Run `npm run references:fetch -- --strict` to download and SHA-256-verify them locally into `references/cache/` (gitignored). Without cached external WAVs, offline CI (`.github/workflows/ci.yml` + `npm run validate:all`) remains **100% offline-safe** (plus a Playwright Chromium `browser-audioworklet` job and native C++17 parity check), while dedicated strict external CI (`.github/workflows/external-references.yml`) installs `ngspice` + `faust`, enforces pinned SHA-256 integrity, and runs `validate:toolchains`, `validate:external`, and `validate:native`.

---

## Scientific Verification Summary & Disclaimers

- **Verified (M1 + M2 + M3 + M4.1):**
  - `54/54` automated tests passing (`47` DSP/regression/M4 tests + `7` real-time adapter tests), including `8` independent analytical 2N5952 golden JFET vectors and bit-identical settled real-time adapter vs offline core equivalence.
  - **`63.03–64.46 dB` aligned SNR** (`0.060–0.071%` NRMSE, `r = 1.000000`, `≤ 0.0019 dB` active spectral MAE) against Politecnico di Milano's MATLAB WDF companion WAVs across `0.365 / 1.925 / 7.675 Hz` — passing all 9 M3.1 multi-metric regression guardrails with pinned SHA-256 verification.
  - **`28.32–37.02 dB` aligned SNR** (`1.409–3.839%` NRMSE, `r = 0.9993–0.9999`) against Politecnico di Milano's LTspice simulations — matching the authors' own MATLAB-vs-LTspice parity.
  - **M4.1 Native C++17 Core (`native/cpp/wdf_phase90_core.hpp`):** Compiles cleanly with `g++ -std=c++17 -O3 -fno-exceptions -fno-rtti -Wall -Wextra -Werror`, **`1,040 B`** static footprint, **`0.00e+0` bit-identical parity** (`1,242,474 / 1,242,474` companion WAV samples), and **`176.8x RT` @ `48 kHz` / `88.3x RT` @ `96 kHz`** on desktop `x86_64`.
  - Full-cycle 36-phase notch accuracy **`≤ 0.40%`** vs bilinear-warped analytical theory, plus verified standalone Vite AudioWorklet/Worker production bundles.
- **Explicitly Pending / Unavailable in Local Headless Container (Automated in GitHub Actions CI):**
  - Live Chromium AudioWorklet audio-thread execution (`npm run test:browser:live`) runs in GitHub Actions (`browser-audioworklet` job) and reports `pending_playwright_or_browser` locally where Chromium/Playwright are absent.
  - Native `faust` CLI (`references/faust/mxr_phase90_ref.dsp`) and local `ngspice` Model A (`references/spice/mxr_phase90_ideal.cir`) run in GitHub Actions (`external-references.yml`) and report `unavailable` locally without those binaries.
  - Physical 1974 MXR Phase 90 hardware measurements (Category 5) have not yet been captured or imported; hardware equivalence is **not claimed**.
  - Desktop Node.js/V8 and `x86_64` C++ timings must **not** be extrapolated linearly to embedded MCUs (`ESP32-P4/S3`, `STM32H743`, `RP2350`).

See `docs/M4_NATIVE_CPP_PILOT.md`, `docs/M3_VALIDATION_REPORT.md`, `docs/M3_REALTIME_ARCHITECTURE.md`, and `docs/ROADMAP.md` for full engineering reports and upcoming milestones.
