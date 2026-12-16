# WDF MXR Phase 90 Simulator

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
  - Zero browser, DOM, React, or Web Audio dependencies; runs identically in browser and Node.js.
  - Equilibrated Stage 2 Sherman–Morrison solver (`cond_2 ≈ 3.69` vs `3.42 × 10⁸` raw).
  - Pure scalar hot-loop JFET conductance evaluators (`computeJfetConductancePaperReference`, `computeJfetConductanceSmoothMusical`), internal numeric dispatch IDs, and monomorphic `processBlockF64` / `processBlockF32` APIs.
  - Explicit separation of `paper_reference` (canonical DAFx-24 equations), `paper_reference_modified` (auto-flagged when canonical parameters diverge), and `vintage_musical` (creative vintage extensions).
- **Transparent Live Audio Path (`src/dsp/audioEngine.ts`):**
  - **`Listening Mode` (`LIM ON`):** `DynamicsCompressorNode` safety limiter active with gain-reduction metering.
  - **`Analysis Mode` (`LIM BYP`):** Bypasses the limiter with click-free `25 ms` crossfade, safe `-6 dB` monitoring attenuation, and live raw WDF peak / clipping counters.
- **Validation & Reference Lab (`src/validation/*`, `src/components/ReferenceLabView.tsx`):**
  - Zero-dependency RIFF/WAVE decoder/encoder, float64 waveform/spectral/STFT/modulation metrics, and strictly linear non-warping 5-stage progressive alignment (NO DTW).
  - Offline synchronized A/B/X comparison, external WAV import, 5 Canvas difference visualizations, and 10 curated presets (`src/dsp/musicalPresets.ts`).

---

## Package Manager & Commands

This repository tracks dependencies with `bun.lock` (`bun install --frozen-lockfile` in CI) and exposes standard npm scripts runnable via `npm run ...` or `bun run ...`:

| Command | Purpose |
|---|---|
| `npm run dev` | Start Vite development server on port `3000` |
| `npm run build` | Production Vite web bundle |
| `npm run lint` | Strict TypeScript type-check (`tsc --noEmit`) |
| `npm run test:dsp` | Run full M1 + M2 DSP & validation test suite (`39` tests) |
| `npm run benchmark:dsp` | Run M1 DAFx-24 Section 5 benchmark & matrix conditioning report |
| `npm run references:fetch` | Download external `polimi-ispl` reference WAVs & `main.m` locally into gitignored `references/cache/` |
| `npm run references:inspect` | Inspect reference manifest, SHA-256 hashes, WAV metadata, and local toolchain availability |
| `npm run validate:references` | Run M2 reference validation (DAFx-24 protocol, cached companion WAVs, Faust/SPICE status) |
| `npm run validate:modulation` | Run M2 36-phase frozen-LFO notch tracking, bias, spread, and harmonic analysis |
| `npm run validate:all` | Run complete offline-safe M2 validation pipeline & regenerate `reports/m2-*.json` |

---

## External References & Licensing Policy

External companion audio (`polimi-ispl.github.io/mxrphase90`) and upstream MATLAB sources are **not committed to Git**. Run `npm run references:fetch` to download them locally into `references/cache/` (gitignored). Without cached external WAVs, `npm run validate:all` remains **100% offline-safe** and explicitly marks uncached external items rather than failing CI.

---

## Scientific Verification Summary & Disclaimers

- **Verified (M1 + M2):**
  - `39/39` automated DSP & validation tests passing.
  - **`63.0–64.5 dB` SNR** (`0.06–0.07% NRMSE`, `r = 1.000000`, `≤ 0.002 dB` active spectral MAE) against Politecnico di Milano's MATLAB WDF companion WAVs across `0.365 / 1.925 / 7.675 Hz`.
  - **`28.3–37.0 dB` SNR** (`1.41–3.84% NRMSE`, `r = 0.9993–0.9999`) against Politecnico di Milano's LTspice simulations — matching the authors' own MATLAB-vs-LTspice parity.
  - Full-cycle 36-phase notch accuracy **`≤ 0.40%`** vs bilinear-warped analytical theory.
- **Explicitly Unverified / Deferred:**
  - Native `faust` CLI (`references/faust/mxr_phase90_ref.dsp`) and local `ngspice` Model A (`references/spice/mxr_phase90_ideal.cir`) execution require installing `faust` / `ngspice` locally.
  - Physical 1974 MXR Phase 90 hardware measurements (Category 5) have not yet been captured or imported; hardware equivalence is **not claimed**.
  - Host Node.js/V8 throughput (`47.0x RT` @ `96 kHz` `diagOFF`) must **not** be extrapolated linearly to embedded MCUs (`ESP32-P4/S3`, `STM32H743`, `RP2350`).

See `docs/M2_VALIDATION_REPORT.md` and `docs/ROADMAP.md` for detailed scientific reports and upcoming milestones (M3 AudioWorklet, M4 GeaStack C++ PoC).
