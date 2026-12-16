# M2 Reference Validation Report

**Milestone:** M2 — Scientific Validation & Reference Audio  
**Artifacts:** `reports/m2-reference-validation.json`, `reports/m2-reference-manifest.json`, `reports/m2-jfet-equivalence.json`  
**Methodology:** Strict 6-tier scientific evidence hierarchy and strictly linear, non-warping 5-stage progressive alignment (NO DTW / NO time-warping).

---

## 1. Scientific Evidence Hierarchy & External Tool Status

| Category | Reference Source | Availability Status | Evaluated in M2? |
|---|---|---|---|
| **Category 1** | Analytical / Theoretical Equations (WDF, bilinear-warped notches, Stage 3 reciprocal gain) | Available in repo | **Yes (PASS)** |
| **Category 2** | **Authors' LTspice Simulations** (`polimi-ispl.github.io/mxrphase90/audio/example{1,2,3}_ltspice.wav`) | Cached locally (`references/cache/polimi/`) | **Yes (3/3 PASS)** |
| **Category 2** | Local idealized SPICE Model A (`references/spice/mxr_phase90_ideal.cir`) | Netlist in repo; `ngspice` binary NOT installed | **Unavailable (`ngspice` missing)** |
| **Category 3** | **Authors' MATLAB WDF** (`polimi-ispl/mxrphase90/main.m` & `example{1,2,3}_ours.wav`) | Cached locally (`references/cache/polimi/`) | **Yes (3/3 PASS + code audit)** |
| **Category 4** | Independent Faust `vaeffects.lib` (`ve.mxrPhase90`, David Braun, MIT) | Harness in `references/faust/mxr_phase90_ref.dsp`; `faust` CLI NOT installed | **Equation audit done; CLI render unavailable** |
| **Category 5** | Physical 1974 MXR Phase 90 Hardware Capture | No calibrated open-licensed dataset | **Unavailable (NOT claimed)** |
| **Category 6** | Dry Musical Guitar DI (`example{1,2,3}.wav`) & Deterministic M2.9 Test Signals | Cached locally / generated deterministically | **Yes** |

---

## 2. DAFx-24 Section 5 Protocol Across Output Gain Modes (`96 kHz`, `1 kHz` 1 V Sine)

Executed on canonical `paper_reference` (`2 Hz` 65% triangle LFO, `1.0 s`, last `50 ms` = `4,800` samples, Hann coherent-gain normalized `2 / sum(w)`):

| `outputGainMode` | Make-Up Scalar | Sign Convention | Peak `+` (V) | Peak `-` (V) | RMS (V) | `V1` DC (V) | `V2` DC (V) | `1 kHz` Fund (dBV) |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| `raw` | `1.0000` | Inverting (`-a5/2`) | `0.054002` | `-0.036568` | `0.021527` | `5.1000` | `5.1734` | `-36.053` |
| `stage3_analytical` | `6.5179` (`365/56`) | Inverting (`-365/56 · a5/2`) | `0.351974` | `-0.238344` | `0.140311` | `5.1000` | `5.1734` | `-19.771` |
| `authors_mkup12` | `12.0000` | Non-inverting (`+12 · a5/2`) | `0.438814` | `-0.648018` | `0.258326` | `5.1000` | `5.1734` | `-14.469` |

- Verified exact reciprocal ratio: `RMS(stage3_analytical) / RMS(raw) = 6.517908` vs analytical `365/56 = 6.517857` (within `1e-4`).
- Cross-model divergence (`smooth_musical` vs `paper_reference` at `1 V`, `1 kHz`, `[0.95–1.00 s]`): `NRMSE = 379.62%`, `r = 0.1605`, `H2 delta = -101.28 dB`, confirming strong physical JFET asymmetry in `paper_reference` vs symmetric small-signal behavior in `smooth_musical`.

---

## 3. Quantitative Comparison Against Politecnico di Milano DAFx-24 Companion Audio (`44.1 kHz`, `9.39 s` Guitar DI)

All 3 companion examples (`example1 = 0.365 Hz`, `example2 = 1.925 Hz`, `example3 = 7.675 Hz`) were downloaded locally via `npm run references:fetch` into gitignored `references/cache/polimi/`. Our TS WDF was evaluated using canonical `paper_reference` with `outputGainMode = 'authors_mkup12'` (matching `polimi-ispl/mxrphase90/main.m`'s `mkupGain = 12 * a_out(6)/2`).

### 3.1 TS WDF (`paper_reference`) vs. Authors' MATLAB WDF (`example*_ours.wav` — Category 3)

| Example (LFO Rate) | Stage 1 **RAW** NRMSE / SNR / `r` / Active Spec MAE | Stage 5 **Aligned** (`lag`, `pol`, `gain`, `lfoPhase`) | Stage 5 **MSE** | Stage 5 **NRMSE** | Stage 5 **SNR** | Stage 5 **Pearson `r`** | Stage 5 **Active Spec MAE** |
|---|---|---|---|---:|---:|---:|---:|
| **Example 1 (`0.365 Hz`)** | `0.061%` / `64.35 dB` / `1.000000` / `0.0020 dB` | `lag=0, pol=+1, gain=0.9999, φ=0.0000` | `6.43e-10` | **`0.060%`** | **`64.46 dB`** | **`1.000000`** | **`0.0019 dB`** |
| **Example 2 (`1.925 Hz`)** | `0.071%` / `63.01 dB` / `1.000000` / `0.0015 dB` | `lag=0, pol=+1, gain=1.0000, φ=0.0000` | `1.22e-9` | **`0.071%`** | **`63.03 dB`** | **`1.000000`** | **`0.0015 dB`** |
| **Example 3 (`7.675 Hz`)** | `0.256%` / `51.84 dB` / `0.999997` / `0.0019 dB` | `lag=0, pol=+1, gain=1.0000, φ=0.9998` | `1.27e-9` | **`0.063%`** | **`64.01 dB`** | **`1.000000`** | **`0.0010 dB`** |

**Interpretation:** Even at **Stage 1 Raw** (`lag = 0`, `polarity = +1`, `gain = 1.0`, `LFO phase = 0`), our TypeScript WDF reproduces the Politecnico di Milano authors' MATLAB WDF output to **63–64.5 dB SNR** on Examples 1–2 and **51.8 dB** raw / **64.0 dB** with a `-0.0002` cycle (`~26 µs`) initial LFO phase alignment on Example 3 — approaching the 16-bit PCM quantization floor of the published companion WAV files.

### 3.2 TS WDF (`paper_reference`) vs. Authors' LTspice (`example*_ltspice.wav` — Category 2)

For direct context, the table includes the baseline distance between the **authors' own MATLAB WDF** and their **LTspice** WAVs on the same files:

| Example | Comparison Pair | Stage 1 **RAW** NRMSE / SNR / `r` | Final Aligned Stage (`lag`, `pol`, `gain`, `φ`) | Aligned **MSE** | Aligned **NRMSE** | Aligned **SNR** | Aligned **Pearson `r`** | Aligned **Active Spec MAE** |
|---|---|---|---|---:|---:|---:|---:|---:|
| **Example 1** (`0.365 Hz`) | **TS WDF vs LTspice** | `4.562%` / `26.82 dB` / `0.999259` | `lag=0, +1, g=0.9761, φ=0.0002` | `2.53e-6` | **`3.839%`** | **`28.32 dB`** | **`0.999263`** | **`0.334 dB`** |
| **Example 1** (`0.365 Hz`) | *Authors' WDF vs LTspice* | `4.557%` / `26.83 dB` / `0.999259` | `lag=0, +1, g=0.9762, n/a` | `2.54e-6` | *`3.849%`* | *`28.29 dB`* | *`0.999259`* | *`0.335 dB`* |
| **Example 2** (`1.925 Hz`) | **TS WDF vs LTspice** | `3.599%` / `28.88 dB` / `0.999661` | `lag=0, +1, g=0.9756, φ=0.9997` | `1.55e-6` | **`2.579%`** | **`31.77 dB`** | **`0.999667`** | **`0.266 dB`** |
| **Example 2** (`1.925 Hz`) | *Authors' WDF vs LTspice* | `3.594%` / `28.89 dB` / `0.999662` | `lag=0, +1, g=0.9758, n/a` | `1.57e-6` | *`2.599%`* | *`31.70 dB`* | *`0.999662`* | *`0.267 dB`* |
| **Example 3** (`7.675 Hz`) | **TS WDF vs LTspice** | `3.245%` / `29.78 dB` / `0.999896` | `lag=0, +1, g=0.9717, φ=0.9998` | `6.02e-7` | **`1.409%`** | **`37.02 dB`** | **`0.999901`** | **`0.127 dB`** |
| **Example 3** (`7.675 Hz`) | *Authors' WDF vs LTspice* | `3.232%` / `29.81 dB` / `0.999900` | `lag=0, +1, g=0.9717, n/a` | `6.04e-7` | *`1.412%`* | *`37.00 dB`* | *`0.999900`* | *`0.127 dB`* |

### 3.3 Control Experiment: `smooth_musical` vs. Authors' MATLAB WDF

| Example | Stage 1 **RAW** NRMSE / SNR / Active Spec MAE | Stage 5 **Aligned** NRMSE / SNR / `r` / Active Spec MAE |
|---|---|---|
| **Example 1 (`0.365 Hz`)** | `27.880%` / `11.09 dB` / `4.883 dB` | `27.739%` / `11.14 dB` / `0.960758` / `5.067 dB` |
| **Example 2 (`1.925 Hz`)** | `23.504%` / `12.58 dB` / `4.766 dB` | `23.207%` / `12.69 dB` / `0.972700` / `4.762 dB` |
| **Example 3 (`7.675 Hz`)** | `29.651%` / `10.56 dB` / `0.959 dB` | `30.054%` / `10.44 dB` / `0.953768` / `1.027 dB` |

This quantitatively validates the M1 architectural separation: `smooth_musical` diverges by `23–30% NRMSE` (`~11–12.7 dB` SNR) from the physical DAFx-24 model, whereas `paper_reference` matches it within `0.06–0.07% NRMSE` (`63–64.5 dB` SNR).

---

## 4. Upstream Equation-Level Audits

### 4.1 `polimi-ispl/mxrphase90` (`main.m`, `nJFETresistanceApprox.m`, MIT License)
Direct inspection of upstream MATLAB code confirmed three exact micro-differences relative to our `paper_reference`:
1. **Stage 3 Output Make-Up & Polarity:** `main.m` applies non-inverting `mkupGain = 12` to `a_out(6)/2` (explicitly supported in our engine as `outputGainMode: 'authors_mkup12'`), whereas our default `stage3_analytical` applies inverting `-365/56 = -6.5179` matching the physical common-emitter PNP stage.
2. **Voltage-Source Series Resistance:** `main.m` sets `Rs = 1e-6 Ω`, while our equilibrated solver uses `Rs = 1e-4 Ω` (verified in M1.6 to remain well-conditioned down to the `Rs = 0` ideal limit).
3. **JFET Ohmic Early-Effect Factor:** `nJFETresistanceApprox.m` omits `(1 + λ|Vds|)` in the triode/ohmic region (`≤ 0.4%` at `1 V`) and clamps cutoff resistance at `1e12 Ω`, whereas our `paper_reference` retains SPICE Shichman–Hodges `(1 + λ|Vds|)` in both triode and saturation with `gMin = 1e-8 S` (`100 MΩ`). That tiny Early-effect retention explains why our TS WDF agrees slightly closer (`+0.02–0.07 dB` SNR) with LTspice than the authors' MATLAB script on all 3 examples.

### 4.2 Independent Faust Reference (`ve.mxrPhase90` in `grame-cncm/faustlibraries/vaeffects.lib`, MIT License)
Direct inspection of upstream `vaeffects.lib` (authored by David Braun) confirms:
- **Topology:** 4 cascaded 1st-order all-pass stages modeled via Topology-Preserving Transform (TPT) trapezoidal integrators with bilinear pre-warping `tan(min(0.5 * wb / SR, pi/4))`, followed by a 1st-order output HPF (`C2 = 47 nF`, `R2 = 150 kΩ`, `fc = 22.58 Hz`) and ngspice-calibrated inverting mixer `-1.788 * (dry + wet)/2`.
- **Key Physical Differences vs DAFx-24 WDF:** Faust uses a linear time-varying resistance per stage without signal-dependent `vds`-driven JFET Shichman–Hodges nonlinearity or `C1` input buffer high-pass coupling.
- **Execution Status:** A reproducible Faust harness is stored in `references/faust/mxr_phase90_ref.dsp`, but the `faust` CLI binary is not installed in this container; therefore **no Faust audio metrics are claimed or fabricated**.

### 4.3 Local SPICE Model A (`references/spice/mxr_phase90_ideal.cir`)
- Idealized DAFx-24 Model A netlist (VCVS ideal op-amps, exact `2N5952` `NJF` parameters `VTO=-2.021, BETA=1.314011m, LAMBDA=0.004`, `5.1 V` bias rail, `C1/C2/C3` passive values) is included and audited.
- Because `ngspice` is not installed in this container, local Model A execution is explicitly marked **`unavailable`**; all Category 2 SPICE numbers in Section 3.2 come strictly from the Politecnico di Milano authors' published LTspice WAV simulations.
