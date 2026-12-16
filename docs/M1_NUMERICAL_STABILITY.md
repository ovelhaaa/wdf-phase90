# M1 Numerical Stability & Matrix Conditioning Report

**Milestone:** M1.6 — Numerical Conditioning & Stabilization of the WDF Core
**Core Modules:** `src/dsp/wdfLinearAlgebra.ts`, `src/dsp/wdfPhase90.ts`
**Verification Suite:** `tests/dsp/numerical_stability.test.ts`, `scripts/run-benchmark.ts`

---

## 1. Root Cause of Pre-Fix Ill-Conditioning

In Stage 2 (8-port all-pass unit, DAFx-24 Eq. 21), the scattering matrix requires inverting:
$$M(g_5) = Q_{I,\text{ps}} Z^{-1} Q_{V,\text{ps}}^T = M_0 + g_5 \mathbf{e}_1 \mathbf{e}_1^T$$
Explicitly:
$$M(g_5) = \begin{bmatrix}
2 g_s & g_s & 0 & g_s - g_{R3} \\
g_s & g_{R5} + g_5 + g_s & 0 & g_s \\
0 & 0 & g_{R4} & -g_{R3} \\
g_s & g_s & 0 & g_{C2} + g_s
\end{bmatrix}$$
where $g_s = 1/R_s = 10^4\text{ S}$ ($R_s = 10^{-4}\ \Omega$), whereas the physical circuit conductances are $g_{R5} = 4.167 \times 10^{-5}\text{ S}$, $g_{R3} = g_{R4} = 10^{-4}\text{ S}$, and $g_{C2} = 2 f_s C_2 \in [4.15 \times 10^{-3}, 9.02 \times 10^{-3}]\text{ S}$.

Because $g_s = 10^4$ dominates rows 0, 1, and 3 by **8 to 9 orders of magnitude**, direct numerical inversion of $M_0$ suffers catastrophic cancellation ($10^4 - 10^4$ against $4.17 \times 10^{-5}$), producing $\kappa_2(M_0) \approx 3.42 \times 10^8$ and losing ~9 digits of float64 precision before Sherman–Morrison even runs.

*(Note: Port 6 load $R_L = 10^9\ \Omega$ has column `[0, 0, 0, 0]^T` in $Q_{I,\text{ps}}$ and column `[0, 0]^T` in corrected $Q_{I,\text{in}}$, so $g_L = 10^{-9}$ never enters $M_{\text{in}}$ or $M_{\text{ps}}$.)*

---

## 2. Exact Algebraic Equilibration & Symbolic Cancellation

Applying the exact, invertible left transformation $T$ (elementary row differences + diagonal scaling) to $M(g_5)\mathbf{w} = \mathbf{y}$:
1. $\text{Row } 0' = R_s (\text{Row } 0 - \text{Row } 3)$
2. $\text{Row } 1' = g_{C2}^{-1} (\text{Row } 1 - \text{Row } 3)$
3. $\text{Row } 2' = R_4 \cdot \text{Row } 2$
4. $\text{Row } 3' = R_s (2\cdot \text{Row } 3 - \text{Row } 0)$

cancels $g_s - g_s = 0$ **symbolically** (zero approximation, mathematically identical for every $R_s \ge 0$), yielding the equilibrated system $\tilde{M}(g_5)\mathbf{w} = \tilde{\mathbf{y}}$:
$$\tilde{M}(g_5) = \underbrace{\begin{bmatrix}
1 & 0 & 0 & -R_s(g_{R3} + g_{C2}) \\
0 & g_{R5}/g_{C2} & 0 & -1 \\
0 & 0 & 1 & -g_{R3}/g_{R4} \\
0 & 1 & 0 & 1 + R_s(g_{R3} + 2 g_{C2})
\end{bmatrix}}_{\tilde{M}_0} + \frac{g_5}{g_{C2}} \mathbf{e}_1 \mathbf{e}_1^T$$
with right-hand side:
$$\tilde{\mathbf{y}} = \begin{bmatrix} b_0 - R_s g_{C2} b_3 \\ -b_3 \\ 0 \\ -(b_0 + b_7) + 2 R_s g_{C2} b_3 \end{bmatrix}$$

This preserves the exact WDF Sherman–Morrison rank-1 real-time solver (zero matrix inversion in the per-sample loop, zero float32 degradation) while completely eliminating $10^4 - 10^4$ cancellation.

---

## 3. Measured Conditioning Metrics (Before vs. After)

All metrics computed in `float64` via `computeMatrixConditionMetrics()` (`src/dsp/wdfLinearAlgebra.ts`), with explicit norms:
- $\kappa_1(A) = \|A\|_1 \|A^{-1}\|_1$ (max column sum)
- $\kappa_\infty(A) = \|A\|_\infty \|A^{-1}\|_\infty$ (max row sum)
- $\kappa_2(A) = \|A\|_2 \|A^{-1}\|_2$ (exact spectral norm via cyclic Jacobi eigenvalues of $A^T A$)
- Inversion residual: $\|A A^{-1} - I\|_\infty$

| Sample Rate | Matrix | $\kappa_1$ | $\kappa_\infty$ | $\kappa_2$ | Residual $\|A A^{-1} - I\|_\infty$ |
|---:|---|---:|---:|---:|---:|
| **44,100 Hz** | Raw `M0_raw` (pre-fix) | `~6.0e+8` | `~6.0e+8` | **`3.42e+8`** | `9.31e-10` |
| **44,100 Hz** | Equilibrated `M0_eq` (M1.6) | `8.9104` | `4.0000` | **`3.6893`** | **`1.73e-18`** |
| **48,000 Hz** | Raw `M0_raw` (pre-fix) | `~6.0e+8` | `~6.0e+8` | **`3.42e+8`** | `9.31e-10` |
| **48,000 Hz** | Equilibrated `M0_eq` (M1.6) | `8.9177` | `4.0000` | **`3.6927`** | **`0.00e+00`** |
| **96,000 Hz** | Raw `M0_raw` (pre-fix) | `~6.0e+8` | `~6.0e+8` | **`3.41e+8`** | `2.33e-10` |
| **96,000 Hz** | Equilibrated `M0_eq` (M1.6) | `8.9587` | `4.0000` | **`3.7123`** | **`2.23e-16`** |

**Improvement:** Condition number reduced by **~8 orders of magnitude** (`3.42e8 → 3.69`); inversion residual improved from `~1e-9` to full IEEE-754 float64 machine precision (`0` to `2.23e-16`).

---

## 4. Sensitivity & Reference Cross-Checks (`tests/dsp/numerical_stability.test.ts`)

1. **Sherman–Morrison vs. Independent Direct Matrix Inversion:** Across $R_{\text{JFET}} \in \{200, 500, 1000, 2225, 10\text{k}, 50\text{k}, 1\text{M}, 100\text{M}\}\ \Omega$, maximum component-wise error $\|\mathbf{w}_{\text{SM}} - \mathbf{w}_{\text{direct}}\|_\infty < 10^{-13}$ (full float64 agreement).
2. **Source Impedance Sensitivity ($R_s \to 0$):** Tested across $R_s \in \{10^{-2}, 10^{-4}, 10^{-6}, 10^{-9}, 0.0\}\ \Omega$ at 96 kHz. In every case—including the exact ideal limit $R_s = 0$—$\kappa_2(\tilde{M}) < 5$ and $\|A A^{-1} - I\|_\infty < 10^{-14}$.
3. **Stage 1 & Stage 3 Matrices:** With corrected Stage 1 port order (`Z_in = [R1, Z_C1, RL, R2]`), $R_L = 1\text{ G}\Omega$ drops out of $M_{\text{in}}$, reducing $\kappa_2(M_{\text{in}})$ from `~5e4` to `~8.7`. Stage 3 `M_out` only involves `R6`, `R7`, `Z_C3` and is well-conditioned.
4. **Removal of Silent Fallbacks:** `invertMatrix2x2`, `invertMatrix3x3`, and `invertMatrix4x4` in `src/dsp/wdfLinearAlgebra.ts` throw explicit `Error` exceptions whenever $|\det|$ or $|\text{pivot}| < 10^{-18}$ or non-finite, replacing all pre-fix silent identity/`1` fallbacks.
