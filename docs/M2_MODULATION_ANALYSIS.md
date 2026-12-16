# M2 Dynamic Modulation, Bias, Matching Spread & Nonlinear Harmonic Analysis

**Milestone:** M2.8 — Dynamic Phaser Modulation Analysis  
**Artifact:** `reports/m2-modulation-analysis.json` (`npm run validate:modulation`)  
**Configuration:** Canonical `paper_reference` (`2N5952`: `Vp = -2.021 V`, `IS0 = 5.367 mA`, `λ = 0.004 V⁻¹`, `VLFO = 3.25 ± 0.15 V`, `65%` rising triangle, `2.0 Hz`, 4 active stages, feedback OFF, `stage3_analytical`).

---

## 1. Full-Cycle Multi-Phase Frozen-LFO Notch Trajectories (36 Phases)

To eliminate moving-LFO FFT smearing, instantaneous transfer functions were measured via small-signal (`1 mV`) frozen-LFO impulse responses across 36 evenly spaced LFO phases `φ ∈ [0, 1)` and compared against exact bilinear-warped all-pass notch theory:
$$f_d = \frac{f_s}{\pi} \arctan\!\left(\frac{\pi f_a}{f_s}\right), \qquad f_a = f_b (\sqrt{2} \pm 1), \qquad f_b = \frac{1}{2\pi (R_5 \parallel R_{\text{JFET}}) C_2}$$

| Metric | `48,000 Hz` | `96,000 Hz` | Analytical Target / Tolerance |
|---|---:|---:|---|
| **Notch 1 Sweep Range** | `135.7 – 1219.9 Hz` | `135.7 – 1219.9 Hz` | `135.8 – 1221.6 Hz` |
| **Notch 1 Geometric Center / Span** | `406.8 Hz` / `3.17 oct` | `406.8 Hz` / `3.17 oct` | `> 3.0 oct` |
| **Notch 1 Mean Depth / Deepest** | `-54.0 dB` / `-67.7 dB` | `-53.3 dB` / `-72.6 dB` | Deep cancellation (`< -30 dB`) |
| **Notch 1 Max Freq Error vs Theory** | **`0.360%`** | **`0.400%`** | **`< 2.0%` (PASS)** |
| **Notch 2 Sweep Range** | `788.6 – 6682.5 Hz` | `794.4 – 6985.7 Hz` | Bilinear warping lowers 48 kHz upper notch |
| **Notch 2 Geometric Center / Span** | `2295.6 Hz` / `3.08 oct` | `2355.7 Hz` / `3.14 oct` | — |
| **Notch 2 Mean Depth / Deepest** | `-54.2 dB` / `-71.7 dB` | `-53.6 dB` / `-64.2 dB` | Deep cancellation (`< -30 dB`) |
| **Notch 2 Max Freq Error vs Theory** | **`0.350%`** | **`0.351%`** | **`< 2.0%` (PASS)** |
| **Mean Notch Ratio (`f_N2 / f_N1`)** | `5.684` | `5.797` | Ideal analog `3 + 2√2 = 5.828` |
| **Peak Rise Velocity (`oct/s`)** | `31.49 oct/s` | `30.72 oct/s` | Slow rise (`65%` period) |
| **Peak Fall Velocity (`oct/s`)** | `52.23 oct/s` | `52.23 oct/s` | Fast fall (`35%` period) |
| **Fall / Rise Velocity Asymmetry** | **`1.66`** | **`1.70`** | Theoretical `65/35 = 1.86 ± 25%` **(PASS)** |

**Physical Insight:** Because `R_JFET` scales inversely with `(V_gs - V_p)`, a linear triangular LFO voltage produces a strongly nonlinear sweep speed in octaves per second (fastest near pinch-off at the bottom of the sweep), while the `65%/35%` LFO duty cycle produces an asymmetric fall/rise velocity ratio of `1.70` at `96 kHz`.

---

## 2. Internal Bias Trimpot Sweep (`V_bias = 3.15 V → 3.55 V`, `96 kHz`)

| `V_bias` (V) | `V_gs` (V) | `R_JFET` (Ω) | Break Freq `f_b` (Hz) | Notch 1 (Hz) | Notch 1 Depth (dB) | Notch 2 (Hz) | Notch 2 Depth (dB) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| `3.15` | `-1.95` | `5,372` | `772.9` | `320.0` | `-60.0` | `1,859.4` | `-54.0` |
| `3.25` | `-1.85` | `2,225` | `1,662.9` | `690.3` | `-48.1` | `3,923.9` | `-62.2` |
| `3.35` | `-1.75` | `1,404` | `2,552.8` | `1,052.2` | `-46.5` | `5,849.7` | `-54.2` |
| `3.45` | `-1.65` | `1,026` | `3,442.7` | `1,424.8` | `-50.9` | `7,633.9` | `-46.2` |
| `3.55` | `-1.55` | `808` | `4,332.6` | `1,791.9` | `-47.4` | `9,184.0` | `-52.2` |

Both notches shift strictly monotonically upward with increasing `V_bias`, matching the physical JFET channel conductance curve.

---

## 3. JFET Quad Matching Spread Sensitivity (`0% → 15%`, Frozen `3.25 V`, `96 kHz`)

| Spread (%) | Stage Break Frequencies `f_b[1..4]` (Hz) | Notch 1 (Hz) | Depth 1 (dB) | Shift vs Ideal (Hz) | Notch 2 (Hz) | Depth 2 (dB) | Shift vs Ideal (Hz) |
|---:|---|---:|---:|---:|---:|---:|---:|
| `0%` | `1663 / 1663 / 1663 / 1663` | `687.1` | `-52.3` | `0.0` | `3,916.1` | `-49.2` | `0.0` |
| `1%` | `1574 / 1761 / 1615 / 1722` | `687.1` | `-47.4` | `0.0` | `3,942.5` | `-52.1` | `+26.4` |
| `3%` | `1383 / 1942 / 1517 / 1836` | `678.0` | `-47.7` | `-9.2` | `3,942.5` | `-46.7` | `+26.4` |
| `5%` | `1175 / 2105 / 1413 / 1942` | `655.6` | `-64.1` | `-31.6` | `3,889.9` | `-60.2` | `-26.2` |
| `8%` | `828 / 2317 / 1249 / 2089` | `584.8` | `-51.1` | `-102.3` | `3,761.3` | `-51.5` | `-154.7` |
| `15%` | `141 / 2683 / 818 / 2380` | `255.9` | `-56.6` | `-431.2` | `3,310.5` | `-58.7` | `-605.5` |

Even at `15%` quad mismatch, all four stages remain strictly passive all-pass networks (`|H(jω)| = 1` per stage), so combined `50/50` dry+wet cancellation preserves deep notches (`< -46 dB`) while pulling the lower notch downward by `431 Hz` as Stage 1 approaches pinch-off.

---

## 4. Amplitude-Dependent Harmonics (`1 kHz` Sine, Frozen `VLFO = 3.25 V`, `96 kHz`, No Limiter)

Single source of truth matching `reports/m2-modulation-analysis.json` and `reports/m1-benchmark-report.json`:

| JFET Model | Input Amp (V) | `H1` (V) | `H2 / H1` (dB) | `H3 / H1` (dB) | THD (%) | `V2` DC Shift (mV) |
|---|---:|---:|---:|---:|---:|---:|
| `paper_reference` | `0.05` | `0.0278` | `-36.63` | `-61.00` | `1.48%` | `-0.16` |
| `paper_reference` | `0.15` | `0.0922` | `-27.40` | `-42.77` | `4.33%` | `-1.62` |
| `paper_reference` | `0.25` | `0.1878` | `-23.40` | `-36.11` | `6.94%` | `-18.62` |
| `paper_reference` | `0.50` | `0.4276` | `-17.11` | `-31.75` | `14.23%` | `-62.29` |
| `paper_reference` | `1.00` | `0.6206` | `-27.98` | `-41.81` | `4.44%` | `-27.25` |
| `smooth_musical` | `0.05` | `0.0274` | `-127.21` | `-99.62` | `0.001%` | `-0.15` |
| `smooth_musical` | `0.15` | `0.0822` | `-127.21` | `-90.10` | `0.003%` | `-0.44` |
| `smooth_musical` | `0.25` | `0.1370` | `-127.21` | `-85.66` | `0.005%` | `-0.73` |
| `smooth_musical` | `0.50` | `0.2737` | `-127.21` | `-79.63` | `0.010%` | `-1.47` |
| `smooth_musical` | `1.00` | `0.5462` | `-127.21` | `-73.58` | `0.021%` | `-2.93` |

**Physical Interpretation:** In `paper_reference`, `1 kHz` sits near the lower notch (`690 Hz`). As input amplitude rises from `0.05 V` to `0.50 V`, asymmetric `vds` enters forward saturation (`vov = 0.171 V`), generating strong even-order (`H2`) distortion peaking at `14.23%` THD at `0.50 V` along with `-62.3 mV` DC rectification on `V2` (blocked natively by `C3`). At `1.00 V`, large-signal channel modulation shifts the effective notch away from `1 kHz`, raising `H1` relative to `H2` and reducing relative THD% to `4.44%`. Conversely, `smooth_musical` suppresses even harmonics to `-127.2 dB` (`THD ≤ 0.021%`) because it uses symmetric `|vds|`.
