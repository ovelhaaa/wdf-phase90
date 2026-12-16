# M1 Validation Report

**Milestone:** M1 — Physical Model Audit & Reference Core
**Date:** 2026-12-16
**Artifacts:**
- Pre-fix baseline: `baselines/m1-baseline-pre-fix.json`
- Post-fix baseline: `baselines/m1-baseline-post-fix.json`
- Automated benchmark & conditioning report: `reports/m1-benchmark-report.json`
- Automated DSP test suite: `tests/dsp/*.test.ts` (`npm run test:dsp` — **25/25 passing**)

---

## 1. Pre-Fix vs. Post-Fix Baseline Comparison (M1.2 / M1.3)

Captured deterministically using fixed PRNG seed (`0x50483930`, Mulberry32) across `44,100 Hz`, `48,000 Hz`, and `96,000 Hz` (`scripts/capture-baseline.ts`):

| Metric (`paper_reference` config, frozen LFO @ `3.25 V`) | Pre-Fix (44.1 / 48 / 96 kHz) | Post-Fix (44.1 / 48 / 96 kHz) | Analytical Target |
|---|---:|---:|---:|
| Resting `V1` (Input Buffer absolute) | `-5.097553 V` | **`+5.100000 V`** | `+5.100000 V` |
| Resting `V2` (4-Stage Cascade absolute) | `+35.702446 V` | **`+5.100000 V`** | `+5.100000 V` |
| Resting `V2` across 1 / 2 / 3 / 4 stages | `+5.10 / +15.30 / +25.50 / +35.70 V` | **`+5.10 / +5.10 / +5.10 / +5.10 V`** | `+5.10 V` (all stages) |
| Silence startup peak residual (`peakAbs`) | `0.146 V / 0.218 V / ...` | **`0.000000 V`** | `0.000000 V` |
| Stage 1 `C1` response @ `10 Hz` (`V1 / Vin`) | `-0.0042 dB` (no filtering!) | **`-10.967 dB`** | `-10.971 dB` |
| Stage 1 `C1` response @ `1000 Hz` (`V1 / Vin`) | `-0.0042 dB` | **`-0.1876 dB`** | `-0.1829 dB` |
| 4-Stage Lower Notch (48-pt coarse grid) | Swamped by `+35.7 V` transient | **`680.7 Hz (-35.8 dB)`** | `688.8 Hz` |
| 4-Stage Upper Notch (48-pt coarse grid) | Swamped by `+35.7 V` transient | **`3971.0 Hz (-41.4 dB @ 96k)`** | `4014.4 Hz` |
| Throughput (`1.0 s`, 1 kHz 1 V sine, modulated) | `0.99 / 1.67 / 1.99 MS/s` | `0.74 / 1.20 / 1.45 MS/s` | `> 0.096 MS/s` (>7x–15x RT) |

*(Note: throughput in `capture-baseline.ts` includes full diagnostics updates per sample; disabling diagnostics via `setDiagnosticsEnabled(false)` yields bit-identical audio output with lower overhead.)*

---

## 2. Automated Musical Validation Results (M1.7)

### 2.1 Frequency Response & Notches (Frozen LFO, 300-pt Dense Grid @ 96 kHz)
- **4 Stages (`VLFO = 3.25 V`, `vgs = -1.85 V`, `R_JFET = 2225 Ω`, `fb = 1663 Hz`):**
  - Detected exactly **2 deep notches** matching bilinear-warped $f_b (\sqrt{2} - 1)$ and $f_b (\sqrt{2} + 1)$ within `< 2.0%` frequency error and `< -30 dB` depth.
  - Center peak passband gain at $f_b$: `-0.183 dB ± 0.2 dB` (matches analytical `470/480` Stage 1 divider with exact `365/56` Stage 3 compensation).
- **2 Stages:** Single deep cancellation notch (`< -30 dB`) precisely at bilinear-warped $f_b$.
- **Bias Trimpot Sweep (`3.15 V → 3.25 V → 3.35 V`):** Lower notch shifts strictly monotonically upward.
- **JFET Matching Spread (`0%` vs `8%`):** Staggers stage break frequencies and measurably shifts combined notch frequency (`> 10 Hz`) while preserving full all-pass cancellation.

### 2.2 LFO Verification (44.1 / 48 / 96 kHz)
- Verified `2.0 Hz` rate, `0.15 V` amplitude (`±0.002 V`), `3.25 V` offset (`±0.002 V`), `65%` rising duty cycle (`±1%`), exact period-to-period repeatability (`< 1e-6 V` drift), and sample-rate independence.

### 2.3 Nonlinear Distortion Analysis (Frozen LFO @ `3.25 V`, `1 kHz` Sine, `96 kHz`, No Limiter)

> **M2.1.4.2 Errata Note:** An audit during Milestone M2 identified a hand-transcription discrepancy in the `H1 (V)` column of the original M1 markdown table (`0.0258 / 0.1436 / 0.7859 V` and `0.0324 / 0.1617 / 0.6448 V`), whereas `H2/H1`, `H3/H1`, and `THD (%)` matched `reports/m1-benchmark-report.json` identically. The table below has been corrected to match the deterministic automated output in `reports/m1-benchmark-report.json` and `reports/m2-modulation-analysis.json` (single source of truth).

| JFET Model | Input Amp | `H1` (V) | `H2 / H1` (dB) | `H3 / H1` (dB) | THD (%) | Physical Observation |
|---|---:|---:|---:|---:|---:|---|
| `paper_reference` | `0.05 V` | `0.0278` | `-36.63` | `-61.00` | `1.48%` | Mild asymmetric triode curvature |
| `paper_reference` | `0.25 V` | `0.1878` | `-23.40` | `-36.11` | `6.94%` | Forward saturation onset (`vds > vov = 0.171 V`) while `H1` is near notch |
| `paper_reference` | `1.00 V` | `0.6206` | `-27.98` | `-41.81` | `4.44%` | Signal-dependent notch shift boosts `H1` while absolute harmonic voltage grows monotonically; DC rectification on `V2` blocked natively by `C3` |
| `smooth_musical` | `0.05 V` | `0.0274` | `-127.21` | `-99.62` | `0.001%` | Even harmonics suppressed by symmetric `|vds|` approximation |
| `smooth_musical` | `0.25 V` | `0.1370` | `-127.21` | `-85.66` | `0.005%` | Quasi-linear small-signal response |
| `smooth_musical` | `1.00 V` | `0.5462` | `-127.21` | `-73.58` | `0.021%` | Only odd-order Early-effect harmonics remain |

---

## 3. DAFx-24 Section 5 Benchmark Audit (M1.8)

Executed via `npm run benchmark:dsp` (`96 kHz`, `1 kHz` 1 V sine, `1.0 s`, last `50 ms` window = `4,800` samples, Hann window coherent-gain normalized by `2 / sum(w)`):
- **Locally Computed Metrics (`paper_reference`):**
  - Runtime: `~98–115 ms` (`838–974 kSamples/s`, `8.7x–10.1x` real-time at `96 kHz`)
  - Window `[0.95–1.00 s]` `1 kHz` fundamental: `-19.77 dBV`
  - Node DC averages: `V1 = 5.1000 V`, `V2 = 5.1734 V` (`+73.4 mV` physical JFET rectification), `Vout` DC `≈ 0 V` (blocked natively by `C3`)
  - Non-finite samples: `0`
- **Paper-Reported Metrics (NOT locally computed):**
  - `MSE = 4.1 × 10^-4`, `MAE = 1.62 dB` (Giampiccolo et al., DAFx-24 Sec. 5, authors' MATLAB model vs. LTspice).
- **External Reference Comparison:**
  - **Status: `PENDING`** — Ready to compute exact local MSE and MAE(dB) once reference vectors from LTspice (`MXRphase90.asc`), `polimi-ispl/mxrphase90` MATLAB (`main.m`), or Faust `vaeffects.lib` are imported via `ExternalReferenceVector`.

---

## 4. What Is Validated vs. What Remains Pending

- **Validated in M1:**
  - Exact Kirchhoff / WDF topology, port polarities, DC operating point (`+5.1 V`), native `C1` (`33.16 Hz`) & `C3` (`17.38 Hz`) filtering, and cold-start settling.
  - Numerically equilibrated Stage 2 Sherman–Morrison solver (`cond_2 ≈ 3.7`, `<1e-13` match vs. direct inversion, explicit singular-matrix errors).
  - Global continuity, passivity, and region behavior of `paper_reference` and `smooth_musical` JFET models.
  - Analytical bilinear-warped notch locations, LFO fidelity, nonlinear harmonic generation, and automated CI regression checks (`25/25` tests passing).
- **Pending for M2 (Not Yet Proven):**
  - Sample-by-sample MSE and spectral MAE(dB) parity against external LTspice (`MXRphase90.asc`), `polimi-ispl` MATLAB, Faust `vaeffects.lib`, and physical 1974 MXR Phase 90 hardware measurements.
