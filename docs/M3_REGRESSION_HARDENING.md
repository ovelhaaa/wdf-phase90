# M3.1 — Scientific Regression Hardening Report

**Milestone:** M3.1 — Post-M2 Scientific Regression Hardening  
**Modules & Workflows:**
- `src/validation/regressionThresholds.ts`
- `references/manifest.json` (`schemaVersion: "3.0.0"`)
- `scripts/fetch-references.ts`, `scripts/inspect-references.ts`, `scripts/run-reference-validation.ts`
- `tests/dsp/m3_regression_hardening.test.ts`
- `.github/workflows/ci.yml` (offline-safe) & `.github/workflows/external-references.yml` (strict external)
- Generated artifact: `reports/m3-regression-report.json`

---

## 1. Per-Example Multi-Metric Companion Guardrails (M3.1.2.1)

In M2, external companion validation checks primarily enforced permissive Pearson correlation thresholds. M3.1 replaces those with **explicit, per-example multi-metric regression guardrails** derived directly from the committed M2 measurements — without modifying or tuning a single physical model parameter.

Each companion target (`example1`, `example2`, `example3` × `authors_wdf`, `ltspice`) is checked simultaneously against **9 quantitative criteria**:
1. `rawNrmsePercent` (upper bound)
2. `alignedNrmsePercent` (upper bound)
3. `rawSnrDb` (lower bound)
4. `alignedSnrDb` (lower bound)
5. `pearsonCorrelation` (lower bound)
6. `activeSpectralMaeDb` (upper bound)
7. `|lagSamples|` (upper bound)
8. `polarity` and `gainScalar` interval
9. Circular initial LFO phase distance `circularPhaseDistance(lfoPhase, 0.0)` (handling `0.9998 <-> 0.0000` wraparound cleanly)

### Authors' MATLAB WDF Guardrails vs Measured M3 Results (`reports/m3-regression-report.json`)

| Example (`f_LFO`) | Metric | M3.1 Guardrail | Measured M3 Result | Status |
|---|---|---|---|---|
| **example1** (`0.365 Hz`) | Raw SNR / Aligned SNR | `≥ 48.0 dB` / `≥ 56.0 dB` | **`64.35 dB` / `64.46 dB`** | **PASS** |
| | Aligned NRMSE / Pearson `r` | `≤ 0.15%` / `≥ 0.9999` | **`0.060%` / `1.000000`** | **PASS** |
| | Active Spectral MAE / Lag / Gain / LFO `Δφ` | `≤ 0.02 dB` / `≤ 1` / `[0.985, 1.015]` / `≤ 0.005` | **`0.0019 dB` / `0` / `0.9999` / `0.0000`** | **PASS** |
| **example2** (`1.925 Hz`) | Raw SNR / Aligned SNR | `≥ 48.0 dB` / `≥ 56.0 dB` | **`63.01 dB` / `63.03 dB`** | **PASS** |
| | Aligned NRMSE / Pearson `r` | `≤ 0.15%` / `≥ 0.9999` | **`0.071%` / `1.000000`** | **PASS** |
| | Active Spectral MAE / Lag / Gain / LFO `Δφ` | `≤ 0.02 dB` / `≤ 1` / `[0.985, 1.015]` / `≤ 0.005` | **`0.0015 dB` / `0` / `1.0000` / `0.0000`** | **PASS** |
| **example3** (`7.675 Hz`) | Raw SNR / Aligned SNR | `≥ 48.0 dB` / `≥ 56.0 dB` | **`51.84 dB` / `64.01 dB`** | **PASS** |
| | Aligned NRMSE / Pearson `r` | `≤ 0.15%` / `≥ 0.9999` | **`0.063%` / `1.000000`** | **PASS** |
| | Active Spectral MAE / Lag / Gain / LFO `Δφ` | `≤ 0.02 dB` / `≤ 1` / `[0.985, 1.015]` / `≤ 0.005` | **`0.0010 dB` / `0` / `1.0000` / `0.0002`** | **PASS** |

### Authors' LTspice Guardrails vs Measured M3 Results

LTspice tolerances are anchored to both our M2 baseline and the authors' own MATLAB-WDF-vs-LTspice floor (physical full schematic with BJT buffer and full 2N5952 SPICE model):

| Example (`f_LFO`) | Authors WDF vs LTspice Floor | M3.1 Aligned SNR Guardrail | Measured M3 Result (Raw / Aligned SNR, NRMSE, `r`, Spec MAE) | Status |
|---|---|---|---|---|
| **example1** (`0.365 Hz`) | `28.32 dB` (`3.837%`) | `≥ 26.5 dB` (`≤ 4.6%`) | **`26.82 / 28.32 dB`**, `3.839%`, `r=0.999263`, `0.3343 dB` | **PASS** |
| **example2** (`1.925 Hz`) | `31.78 dB` (`2.576%`) | `≥ 29.8 dB` (`≤ 3.2%`) | **`28.88 / 31.77 dB`**, `2.579%`, `r=0.999667`, `0.2655 dB` | **PASS** |
| **example3** (`7.675 Hz`) | `37.00 dB` (`1.412%`) | `≥ 34.5 dB` (`≤ 1.9%`) | **`29.78 / 37.02 dB`**, `1.409%`, `r=0.999901`, `0.1266 dB` | **PASS** |

---

## 2. Reference Integrity & Pinned SHA-256 Verification (M3.1.2.2)

`references/manifest.json` (`schemaVersion: "3.0.0"`) now pins verified `sha256Expected` digests and exact audio metadata (`sampleRate`, `channels`, `bitsPerSample`, `durationSec`) for all 12 real entries (10 external `polimi-ispl` files + 2 repo harnesses):

- `scripts/fetch-references.ts --strict` verifies SHA-256 immediately upon download or cache reuse and fails non-zero on any hash mismatch or missing external file.
- `scripts/inspect-references.ts --strict` runs `verifyReferenceEntryIntegrity()` across every manifest entry, checking SHA-256, WAV header metadata (`PCM_16 44100 Hz`, `2ch`/`1ch`, `9.3913 s`), and paired dry-input sample-rate consistency.
- `scripts/run-reference-validation.ts` executes integrity verification **before** running any companion comparison and refuses silently corrupted cached files.

---

## 3. Offline CI vs Strict External-Reference CI (M3.1.2.3)

| Workflow | File | Triggers | External Refs Policy |
|---|---|---|---|
| **Offline-Safe CI** | `.github/workflows/ci.yml` | Every `push` & `pull_request` | Never requires network access; runs `lint`, `test:all`, `benchmark:dsp`, `references:inspect`, `validate:all`, `build`, `test:browser`, and uploads M1/M2/M3 reports. |
| **Strict External Reference CI** | `.github/workflows/external-references.yml` | Weekly schedule + manual `workflow_dispatch` | Fetches pinned Politecnico di Milano companion WAVs with `references:fetch -- --strict`, verifies all 12 SHA-256 digests (`references:inspect -- --strict`), and runs `npm run validate:external` (failing on any missing file, hash mismatch, or guardrail breach). |

---

## 4. Independent Analytical Golden JFET Vectors (M3.1.2.4)

To eliminate shared-implementation blind spots (where scalar and diagnostic functions could share a bug), `INDEPENDENT_JFET_GOLDEN_VECTORS` in `src/validation/regressionThresholds.ts` stores **8 analytically derived 2N5952 conductance vectors** from DAFx-24 Table 1 (`Vp = -2.021 V`, `IS0 = 5.367e-3 A`, `lambda = 4e-3 1/V`, `beta = IS0 / Vp^2 = 0.0013140109013693674 S/V`), covering all 5 Shichman–Hodges operating regions (`cutoff` forward & reverse, `forward_ohmic` at `vds = 0` and `0.05 V`, `forward_saturation`, `reverse_ohmic`, `reverse_saturation`) plus `smooth_musical` softplus. Verified to `≤ 1e-11` relative error (`≤ 1e-10` for softplus) in both `tests/dsp/m3_regression_hardening.test.ts` and `scripts/run-reference-validation.ts`.

---

## 5. Explicit Scientific Claim Boundaries (M3.1.2.4)

Recorded programmatically in `M3_SCIENTIFIC_CLAIM_BOUNDARIES` and every generated `reports/m3-regression-report.json`:
1. **Bit-identical internal regression:** **Verified** (sample vs block, diagnostics ON/OFF, variable quanta `32..512`, settled RT adapter vs offline core).
2. **Politecnico di Milano MATLAB WDF companion audio agreement (Category 3):** **Verified** (`63.03–64.46 dB` aligned SNR, `≤ 0.071%` NRMSE, `≤ 0.0019 dB` active spectral MAE).
3. **Politecnico di Milano LTspice schematic agreement (Category 2):** **Verified** (`28.32–37.02 dB` aligned SNR, matching authors' own MATLAB-vs-LTspice floor). Local `ngspice` execution of `references/spice/mxr_phase90_ideal.cir` remains pending `ngspice` installation.
4. **Independent Faust native execution (Category 4):** Equation-level audit completed; native `faust` CLI WAV rendering remains pending `faust` installation.
5. **Physical 1974 MXR Phase 90 hardware fidelity (Category 5):** **Explicitly NOT claimed** (no calibrated open-licensed physical pedal dataset is available in this repository).
