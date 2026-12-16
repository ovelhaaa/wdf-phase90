# M1 Physical Model Audit & Traceability Matrix

**Repository:** `ovelhaaa/wdf-phase90`
**Milestone:** M1 — Physical Model Audit & Reference Core
**Primary Reference:** R. Giampiccolo, S. Del Moro, C. Eutizi, M. Massimi, O. Massi, and A. Bernardini, *"Wave Digital Model of the MXR Phase 90 Based on a Time-Varying Resistor Approximation of JFET Elements"*, Proc. DAFx-24, Guildford, UK, 2024.
**Complementary References:** `polimi-ispl/mxrphase90`, Faust `vaeffects.lib` (`mxrPhase90`), Eichas et al. (DAFx-14), Kiiski et al. (DAFx-16), Huovilainen (DAFx-05).

---

## 1. Scope & Scientific Honesty Statement

This audit inspects every mathematical component of the WDF MXR Phase 90 implementation against Kirchhoff's laws, Wave Digital Filter (WDF) theory, and DAFx-24. Where exact internal files of external repositories (such as raw MATLAB/LTspice simulation waveforms from `polimi-ispl/mxrphase90`) were not available locally in this environment, every topological matrix, port polarity, transfer function, and JFET conductance expression was derived analytically from first principles and verified numerically. **No equivalence to physical hardware or LTspice is claimed until external reference vectors are imported and compared directly.**

---

## 2. Traceability Matrix (DAFx-24 vs. Implementation)

| Circuit / WDF Element | DAFx-24 Reference | Code Location | Mathematical Correspondence (Post-Fix) | Pre-Fix Divergences Identified | Physical / Numerical / Musical Impact | M1 Status |
|---|---|---|---|---|---|---|
| **Voltage-wave definitions** | Sec. 2 (`a = v + Zi`, `b = v - Zi`) | `src/dsp/wdfPhase90.ts` (`processSample`) | Exact: `v = (a+b)/2`, `i = Z^-1(a-b)/2`, adapted load (`b=0`) yields `v = a/2`, trapezoidal cap `b[k] = a[k-1]`. | Stage 1 & Stage 2 input source signs (`b0`) inverted relative to `QV`/`QI` port orientation. | Caused `-5.1 V` resting `V1` and `+35.7 V` resting `V2`. | **Fixed** |
| **Stage 1: Input Buffer `QV_in`, `QI_in`** | Fig. 1, Sec. 3 & 5, Eq. (6), (20) | `MXRPhase90WDF.setupWDF`, `processSample` | `QV_in = [[1,0,-1,-1],[0,1,-1,-1]]`, `QI_in = [[1,0,0,-1],[0,1,0,-1]]`. Ports: `0:(Vin+R1, b0=-Vin)`, `1:(C1=10nF)`, `2:(RL=1GΩ, norator V1)`, `3:(Vref+R2, b3=+5.1V)`. | **Critical bug:** Ports 1 and 2 were swapped (`Z_in = [R1, RL, Z_C1, R2]`). Column 2 of `QI_in` is `[0,0]^T`, so `C1` had **zero** coupling to `V1`, while `RL=1GΩ` sat in series in the input loop! Also `b0=+Vin` inverted sign. | Resting `V1 = -5.098 V` instead of `+5.100 V`; `C1` high-pass filter (`fc = 33.16 Hz`) completely absent (`-0.004 dB` at 10 Hz instead of `-10.97 dB`). | **Fixed** |
| **Stage 1: `R1, C1, R2, Vref, RL`** | Sec. 3 (`10k, 10nF, 470k, 5.1V, 1GΩ`) | `MXRPhase90WDF` constants | Exact nominal values; passband gain `470/480 = -0.183 dB`, `-3 dB` corner `33.16 Hz`. | Values matched, but topology bug prevented `C1` and `R2` from functioning correctly. | Corrected response now matches analytical `H(jw)` within `<0.15 dB` from 10 Hz to 1 kHz. | **Fixed** |
| **Stage 2: All-Pass `QV_ps`, `QI_ps`** | Fig. 2(b), Sec. 5, Eq. (6), (21) | `MXRPhase90WDF.setupWDF`, `processSample` | Exact 8-port nullor matrices. Port 0 (`Vps_in`) uses `b0 = -Vps_in`, Port 7 (`Vref`) uses `b7 = +5.1 V`, Port 5 (`RJFET`) gives `vds = w1`, Port 6 (`RL`) gives `Vps_out = -(w0+w2+w3)`. | **Critical bug:** `b0 = +Vps_in` with `b7 = +5.1 V` produced `Vout(DC) = +V_in + 2*Vref` instead of `2*Vref - V_in`. Each stage added `+10.2 V` DC (`-5.1 → +5.1 → +15.3 → +25.5 → +35.7 V`). | Severe `+35.7 V` DC runaway across 4 stages; long startup transient (`+0.146 V` residual after 2000-sample warmup); corrupted `v2` diagnostics and feedback DC offset. | **Fixed** |
| **Stage 2: Sherman–Morrison `M0` Update** | Sec. 5 (rank-1 update for `g5 = 1/R_JFET`) | `MXRPhase90WDF.setupWDF`, `processSample` | Algebraically equilibrated `M_eq(g5) = M0_eq + (g5/gC2) e1 e1^T`, symbolically eliminating `g_s - g_s` cancellation (`g_s = 1e4`). | Raw `M0` mixed `g_s = 1e4` with `g_R5 = 4.17e-5`, giving `cond_2(M0) ≈ 3.42e8` and residual `~9.3e-10`; silent identity fallback on singular pivot. | Reduced `cond_2` from `3.42e8` to `3.69` (`>7` orders of magnitude improvement) and residual to `~1e-16`. Explicit `Error` thrown on singularity. | **Fixed** |
| **JFET Time-Varying Resistor `R_JFET`** | Sec. 4, Table 1, Eq. (11)–(19) | `evaluateJfetPaperReference`, `evaluateJfetSmoothMusical` | `paper_reference`: full symmetric Shichman–Hodges piecewise model (`cutoff`, `forward_ohmic`, `forward_saturation`, `reverse_ohmic`, `reverse_saturation`) with `Vp = -2.021 V`, `IS0 = 5.367 mA`, `lambda = 4e-3`, `GMIN = 1e-8 S`, `v2[k] ≈ v2[k-1]`. | Pre-fix code had **removed** the piecewise model completely and replaced it with a symmetric softplus model (`Vt = 28 mV`, `|v2|`). `JfetExplorer.tsx` still plotted a different piecewise equation. | Pre-fix suppressed physical asymmetric JFET even harmonics (`H2 ≈ -148 dB` vs physical `-23 to -36 dB` in `paper_reference`). Now both models are explicitly separated and shared with UI. | **Fixed** |
| **4-Stage All-Pass Cascade** | Fig. 6 | `MXRPhase90WDF.processSample` | 4 identical stages in `paper_reference` (`activeStages = 4`, `0%` tolerance); 1–4 selectable in `vintage_musical`. | Resting DC cascaded to `+35.7 V`; `prevV2` feedback injected `+7.85 V` DC offset into stage 2. | Now every stage rests at exactly `+5.100000 V` DC; feedback (musical approximation) is strictly AC-coupled around `Vref`. | **Fixed** |
| **Stage 3: Output Mixer `Q_out`** | Fig. 3, Sec. 5, Eq. (4), (22) | `MXRPhase90WDF.setupWDF`, `processSample` | Reciprocal 6-port `Q_out` with `R6 = 150k`, `R7 = 56k`, `C3 = 47nF`. `C3` natively forms a `17.38 Hz` high-pass filter blocking the `+5.1 V` DC rail to `0.000000 V`. | Exact `Q_out` was mathematically valid, but masked by a redundant post-WDF 22 Hz HPF (`dcAlpha`) and an undocumented `makeUpGain = 7.52` (+1.24 dB excess). | Redundant `dcAlpha` disabled by default (`extraDcBlockerEnabled = false`); analytical Stage 3 compensation `365/56 ≈ 6.517857` (plus `'raw'` = `1.0` and `'unity_total'` = `6.656535`). | **Fixed** |
| **LFO Specification** | Sec. 5 (`3.25 V`, `0.15 V`, `65%` duty, `2 Hz` triangle) | `MXRPhase90WDF.stepLFO` | `pure_triangle` in `paper_reference`; `curved_analog` RC smoothing (`tau = 35 ms`) isolated to `vintage_musical`. Added deterministic `setLfoFrozen(frozen, phase)`. | Default constructor used `curved_analog`; `setSpeed` clamped minimum to `0.05 Hz` preventing offline LFO freeze. | Exact triangle periodicity and duty cycle verified across `44.1 / 48 / 96 kHz`. | **Fixed** |
| **Initialization & Warmup** | Deterministic initial state | `MXRPhase90WDF.reset` | Exact analytical DC equilibrium states (`b_in[1] = -Vref`, `unit_c2_b = 0`, `b_out[2] = -(R7/(1.5*R6+R7))*Vref`), plus `initializeAtDcEquilibrium: false` option for cold-start transient tests. | Ad-hoc 2000-sample warmup at `vin = 0` was insufficient for the `+35.7 V` bug (`+0.146 V` residual at 44.1 kHz, worse at 96 kHz). | Zero startup artifact at DC equilibrium (`<1e-10 V`); genuine physical RC charging observable on cold-start. | **Fixed** |
| **Block Logo Feedback / Op-Amp Warmth / Matching Spread** | Not in DAFx-24 (DAFx-14/16/05 musical extensions) | `VINTAGE_MUSICAL_PRESET` | Explicitly isolated to `vintage_musical` profile (`feedbackAmount = 0.22` documented as musical approximation, `jfetMatchingSpread = 0.03`, `analogWarmth = true`). | Mixed into default constructor without profile boundary; feedback injected raw DC bias. | Clean separation between `paper_reference` and `vintage_musical`. | **Fixed** |
| **Benchmark & Diagnostics UI** | Sec. 5, Figs. 7–8 | `benchmarkRunner.ts`, `BenchmarkView.tsx`, `OscilloscopeCanvas.tsx`, `PaperCircuitView.tsx` | Hann window fixed to coherent-gain normalization (`2 / sum(w)`); strict separation of paper-reported vs local vs pending external reference metrics; `oscTimeV2` plots `v2Relative` (AC). | Hann window divided by `N/2` (-6.02 dB error); presented paper `MSE = 4.1e-4` / `MAE = 1.62 dB` as "PUBLISHED ACCURACY" without clarifying it was not locally measured; `oscTimeV2` plotted raw `+35.7 V` DC. | Scientifically transparent reporting + `ExternalReferenceVector` import API ready for LTspice/Faust/MATLAB data. | **Fixed** |

---

## 3. Root-Cause Proof of M1.3 Biasing Defects

### 3.1 Stage 1 (`QV_in`, `QI_in`) — Port Swap & Polarity Inversion
From `QV_in = [[1, 0, -1, -1], [0, 1, -1, -1]]` and `QI_in = [[1, 0, 0, -1], [0, 1, 0, -1]]`:
- KCL ($Q_I \mathbf{i} = 0$) enforces $i_0 = i_1 = i_3$ while leaving **$i_2$ completely unconstrained**. In a nullor WDF junction, the unconstrained current port MUST be the op-amp output load ($R_L$), NOT $C_1$.
- KVL ($\mathbf{v} = Q_V^T \mathbf{v}_T$) enforces $v_2 = v_3 = -(v_0 + v_1)$, meaning $v_{\text{port2}} = v_{\text{port3}}$ (output node $V_1$ equals the voltage across $R_2 + V_{\text{ref}}$) and $v_0 + v_1 + v_3 = 0$ (series loop of $R_1$, $C_1$, and $R_2$).
- Because the pre-fix code defined `Z_in = [R1, RL, Z_C1, R2]`, it placed $R_L = 1\text{ G}\Omega$ inside the input loop and $C_1$ on the unconstrained output port. That forced $v_1 \approx -(V_{\text{in}} + V_{\text{ref}}) = -5.098\text{ V}$ and completely disconnected $C_1$ from $V_1$.
- Correcting port order to `Z_in = [R1, Z_C1, RL, R2]` with `b_in[0] = -vin`, `b_in[3] = +Vref` yields exact DC bias $V_1 = +5.100000\text{ V}$ and exact transfer function $H_1(s) = \frac{s R_2 C_1}{1 + s(R_1+R_2)C_1}$.

### 3.2 Stage 2 (`QV_ps`, `QI_ps`) — Port 0 Sign Convention
Solving $Q_{I,\text{ps}} Z^{-1} Q_{V,\text{ps}}^T \mathbf{w} = Q_{I,\text{ps}} Z^{-1} \mathbf{b}$ algebraically yields:
$$v_6(s) = b_0 \frac{1 - s R_p C_2}{1 + s R_p C_2} + b_7 \frac{2}{1 + s R_p C_2}$$
Comparing against the physical circuit (Fig. 2(b)) with $R_3 = R_4$:
$$V_{\text{out}}(s) = -V_{\text{in}}(s) \frac{1 - s R_p C_2}{1 + s R_p C_2} + V_{\text{ref}} \frac{2}{1 + s R_p C_2}$$
shows that Port 0 is oriented with $b_0 = -V_{\text{ps,in}}$ while Port 7 is oriented with $b_7 = +V_{\text{ref}}$. Using $b_0 = +V_{\text{ps,in}}$ added $+2 V_{\text{ref}} = +10.2\text{ V}$ at every stage (`-5.1 → +5.1 → +15.3 → +25.5 → +35.7 V`). With $b_0 = -V_{\text{ps,in}}$, every stage maintains exact DC equilibrium $V_{\text{out}} = 2(5.1) - 5.1 = +5.100000\text{ V}$ and $v_{\text{ds}} = 0.000000\text{ V}$.

---

## 4. Explicit Registry of Remaining Modeling Idealizations & Approximations

1. **Ideal nullor op-amps:** Infinite open-loop gain, infinite bandwidth, no rail clipping at 0 V / 9 V (`paper_reference` follows DAFx-24 Sec. 3 ideal nullor model).
2. **One-sample JFET voltage delay (`v2[k] ≈ v2[k-1]`):** Explicit approximation from DAFx-24 Sec. 4 to eliminate delay-free nonlinear loops; accurate at audio frequencies and high `fs` (especially 96 kHz).
3. **JFET cutoff floor (`GMIN = 1e-8 S`):** Standard SPICE-like `100 MΩ` off-state floor; in parallel with `R5 = 24 kΩ`, error is `0.024%` relative to infinite resistance.
4. **Stage 3 output gain convention:** Default `stage3_analytical` applies `365/56 ≈ 6.517857` (exact reciprocal of the passive resistive divider of Fig. 3/Eq. 22) with inverting sign convention; raw physical Stage 3 load voltage (`voutRawStage3`, gain `1.0`) is preserved in diagnostics and selectable via `outputGainMode: 'raw'`.
5. **Musical extensions (isolated to `vintage_musical`):** `smooth_musical` softplus JFET, `curved_analog` RC LFO smoothing (`tau = 35 ms`), Block-Logo AC-coupled feedback scalar (`0.22`), `jfetMatchingSpread`, and `analogWarmth` soft limiter are explicitly documented as musical approximations outside DAFx-24.
