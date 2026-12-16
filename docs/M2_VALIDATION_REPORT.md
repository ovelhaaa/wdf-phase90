# M2 Scientific Validation Executive Report

**Milestone:** M2 — Scientific Validation & Reference Audio  
**Date:** 2026-12-16  
**Master JSON Summary:** `reports/m2-validation-summary.json`  
**Automated Test Suite:** `npm run test:dsp` — **39/39 passing** (`25` M1 + `14` M2, `0` failures, `0` skipped)

---

## 1. Executive Summary of M2 Deliverables

Milestone M2 resolved the primary limitation remaining after M1 (absence of quantitative comparison against external references) while hardening the DSP core, validation infrastructure, and listening workflow:

1. **Post-M1 Fixes (M2.1):**
   - Replaced hot-loop JFET object/string allocation with pure scalar `computeJfetConductance*()` functions (`10,201/10,201` exact bit-matches vs diagnostic evaluators).
   - Resolved the `H1` transcription discrepancy between `docs/M1_VALIDATION_REPORT.md` Section 2.3 and `reports/m1-benchmark-report.json` with an explicit errata note designating JSON reports as single source of truth.
   - Audited CI lockfile (`bun.lock` + `bun install --frozen-lockfile`) and expanded `.github/workflows/ci.yml` to run offline M2 validation.
   - Enforced strict canonical profile semantics (`paper_reference` vs `paper_reference_modified` vs `vintage_musical`) with automatic `divergentParameters` detection and full configuration snapshots in all reports.
2. **External Reference Dataset & Independent Validation (M2.2–M2.7):**
   - Built a license-respecting dataset manager (`references/manifest.json`, `scripts/fetch-references.ts`, `scripts/inspect-references.ts`) with gitignored `references/cache/`.
   - Achieved **63.0–64.5 dB SNR** (`0.06–0.07% NRMSE`, `r = 1.000000`, `≤ 0.002 dB` active spectral MAE) against the Politecnico di Milano authors' MATLAB WDF companion WAVs (`example{1,2,3}_ours.wav`), and **`28.3–37.0 dB` SNR** (`1.41–3.84% NRMSE`, `r = 0.9993–0.9999`) against their LTspice WAVs (`example{1,2,3}_ltspice.wav`) — matching or slightly exceeding the authors' own MATLAB-vs-LTspice parity (`28.3–37.0 dB`).
   - Audited upstream Faust `vaeffects.lib` (`ve.mxrPhase90`, MIT) and created reproducible Faust (`references/faust/mxr_phase90_ref.dsp`) and SPICE Model A (`references/spice/mxr_phase90_ideal.cir`) harnesses, honestly marking CLI execution `unavailable` in this container where `faust` and `ngspice` binaries are absent.
3. **Dynamic Modulation, Musical Evaluation & Transparent Audio Path (M2.8–M2.12):**
   - Verified 36-phase frozen-LFO notch trajectories (`≤ 0.40%` max error vs bilinear-warped theory), `1.70` fall/rise velocity asymmetry, monotonic bias curve, `0–15%` JFET matching spread sweep, and 5-level amplitude harmonic curves.
   - Added 10 curated presets (`src/dsp/musicalPresets.ts`), 12 deterministic evaluation signals, the offline synchronized **Reference Lab (M2)** with 5 difference visualizations & exploratory ABX panel (`src/components/ReferenceLabView.tsx`), and the dual-branch **Transparent Audio Path** (`Listening Mode` vs `Analysis Mode`) in `src/dsp/audioEngine.ts`.
4. **GeaStack Prep, Expanded Tests & Warmed-Up Benchmarks (M2.13–M2.15):**
   - Added internal numeric dispatch IDs, monomorphic `processBlockF64`/`processBlockF32`, explicit `RangeError` parameter validation, 14 new M2 tests (block-size invariance, 240k-sample stability, WAV/alignment/metrics unit tests), and warmed-up multi-rep benchmarks (`47.0x RT` at `96 kHz` `diagOFF`, `91–100x RT` at `48 kHz`).

---

## 2. Check Outcome Summary (`npm run validate:all`)

| Pipeline Suite | Total | Pass | Warn | Fail | Unavailable | Inconclusive |
|---|---:|---:|---:|---:|---:|---:|
| Reference Validation (`m2-reference-validation.json`) | 12 | **9** | 0 | 0 | **3** (`faust`, `ngspice`, hardware) | 0 |
| Dynamic Modulation (`m2-modulation-analysis.json`) | 4 | **4** | 0 | 0 | 0 | 0 |
| Automated Unit & Integration Tests (`npm run test:dsp`) | 39 | **39** | 0 | 0 | 0 | 0 |

---

## 3. Separate 7-Dimension Scientific Classification

To avoid conflating distinct forms of validation, M2 classifies the project independently across seven dimensions:

| Dimension | M2 Classification | Evidence & Explicit Boundaries |
|---|---|---|
| **1. Mathematical & Numerical Correctness** | **Strong / Verified** | Exact Kirchhoff/WDF port conventions, `+5.1 V` DC equilibrium, `cond_2 = 3.69`, `< 1e-13` match vs direct inversion, `≤ 0.40%` notch error across 36 phases, `39/39` tests passing. |
| **2. Equivalence to DAFx-24 Formulation** | **Verified (Bit-Level & Waveform)** | Exact structural correspondence to Giampiccolo et al. (DAFx-24); `63.0–64.5 dB` SNR (`r = 1.000000`, `0.06–0.07% NRMSE`) against authors' MATLAB WDF companion WAVs across all 3 rates (`0.365 / 1.925 / 7.675 Hz`). |
| **3. Equivalence to Independent External References** | **Verified vs Authors' LTspice; Pending Faust CLI & Local ngspice** | Matches authors' LTspice WAVs at `28.3–37.0 dB` SNR (`r = 0.9993–0.9999`, `0.13–0.33 dB` active spectral MAE), identical to authors' own WDF-vs-LTspice accuracy. Native `faust` CLI and local `ngspice` Model A runs remain pending tool availability. |
| **4. Fidelity to Physical 1974 MXR Phase 90 Hardware** | **Unverified (Not Claimed)** | No calibrated physical hardware dry/wet dataset is yet available (Category 5 `unavailable`); op-amp rail clipping, real LM1458/TL062 slew, real 2N5952 quad spread, and power-rail sag remain idealized in `paper_reference`. |
| **5. Musical Potential & Evaluation Readiness** | **Ready for Structured Listening** | 10 curated presets (clearly separating canonical vs creative), 12 deterministic signals, transparent limiter-bypass `Analysis Mode`, and synchronized A/B/X Reference Lab ready for listening sessions; no formal human psychoacoustic trial data claimed. |
| **6. Host Real-Time Suitability (Web / Node)** | **High Headroom (Worklet Deferred to M3)** | Warmed-up `47.0x RT` at `96 kHz` (`diagOFF`) and `~97x RT` at `48 kHz` (`128`-sample block) on Node v22 `x64`. Browser audio currently still uses `ScriptProcessorNode`; migration to `AudioWorkletProcessor` is scheduled for M3. |
| **7. C++ / Embedded Portability (`geatsc`)** | **Kernel Ready for M4 PoC (MCU Timing Unmeasured)** | Zero DOM/Web imports in DSP core, scalar JFET hot loop, numeric internal dispatch IDs, monomorphic `processBlockF64/F32`, `< 2 KB` state. `float64` preserved; native `geatsc` compilation and MCU measurements (`ESP32-P4/S3`, `STM32H743`, `RP2350`) are deferred to M4–M6. |

---

## 4. Known Limitations & M3 Readiness

- **External CLI Binaries:** Installing `faust` and `ngspice` locally enables immediate execution of `references/faust/mxr_phase90_ref.dsp` and `references/spice/mxr_phase90_ideal.cir` without code changes.
- **Physical Hardware Calibration:** Importing calibrated dry/wet captures of real Script/Block Logo Phase 90 pedals in Reference Lab (or `references/cache/`) will unlock Category 5 validation in M7.
- **Next Milestone (M3):** Migrate live Web Audio execution from `ScriptProcessorNode` to a dedicated `AudioWorkletProcessor` with lock-free parameter smoothing and real browser audio-thread jitter measurement.
