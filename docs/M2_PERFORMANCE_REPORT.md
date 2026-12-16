# M2 Performance & Allocation-Hygiene Benchmark Report

**Milestone:** M2.1.4.1 / M2.13 / M2.15 — Scalar Hot-Loop Refactor & Multi-Repetition Benchmarks  
**Artifact:** `reports/m2-performance-report.json` (`scripts/run-performance-benchmark.ts`)  
**Runtime:** Node.js `v22.24.0`, Linux `x64`, `2` JIT warm-up runs + `7` measured runs per case (median, mean, std, IQR).

> **Important Scope Disclaimer:** All measurements below reflect V8 JIT-compiled TypeScript on a host `x64` CPU. They **MUST NOT** be extrapolated linearly to embedded microcontrollers (`ESP32-P4`, `ESP32-S3`, `STM32H743`, `RP2350`), where native C++ compiler codegen, FPU precision (`float64` vs `float32`), cache hierarchy, and ISR jitter determine real-time headroom. Likewise, code inspection confirms zero explicit object/string literal allocations in `processSample()`, `computeGJFET()`, and `processBlockF64/F32()`, but Node.js heap/V8 escape-analysis profiling is not a formal proof of zero runtime GC across all JS engines.

---

## 1. M1 vs. M2 Methodology Difference

- **M1 (`reports/m1-benchmark-report.json`):** Single-shot cold `96 kHz` run (`96,000` samples) with `diagnosticsEnabled = true`, measuring `~107.2 ms` (`895 kS/s`, `9.3x RT`).
- **M2 (`reports/m2-performance-report.json`):** Warmed-up multi-repetition benchmark (`2` warm-up + `7` measured runs) reporting median & IQR separately for `diagnosticsEnabled = true` and `diagnosticsEnabled = false`, after refactoring `computeGJFET()` to pure scalar `computeJfetConductance*()` functions and replacing string comparisons inside `processSample()` with numeric internal IDs.

---

## 2. Isolated JFET Microbenchmark (`192,000` Evaluations/Run)

| Routine | Median (ms) | IQR (ms) | Throughput (M evals/s) | Speedup / Note |
|---|---:|---:|---:|---|
| M1 Object `evaluateJfetPaperReference` | `14.151` | `3.132` | `13.57 M/s` | Returns `{ conductance, resistance, id, region }` |
| **M2 Scalar `computeJfetConductancePaperReference`** | **`13.225`** | **`0.329`** | **`14.52 M/s`** | **`1.07x` faster median; `9.5x` lower IQR jitter** |
| M1 Object `evaluateJfetSmoothMusical` | `22.423` | `0.954` | `8.56 M/s` | Dominated by `Math.exp`/`Math.log` softplus |
| **M2 Scalar `computeJfetConductanceSmoothMusical`** | **`22.516`** | **`1.609`** | **`8.53 M/s`** | Bit-identical; removes object/string return for AOT C++ |

*(Bit-equivalence check in `reports/m2-jfet-equivalence.json`: `10,201 / 10,201` exact IEEE-754 bit matches with `0 S` max difference for both models.)*

---

## 3. Full 4-Stage WDF Engine Matrix (`48,000` Samples/Run, Warmed-Up Median)

| Model | Sample Rate | Diagnostics | Median (ms) | IQR (ms) | Median Throughput | Real-Time Factor |
|---|---:|---|---:|---:|---:|---:|
| `paper_reference` | `44,100 Hz` | ON | `14.160` | `1.741` | `3.39 MS/s` | `76.87x RT` |
| `paper_reference` | `44,100 Hz` | **OFF** | **`10.436`** | **`0.669`** | **`4.60 MS/s`** | **`104.30x RT`** |
| `paper_reference` | `48,000 Hz` | ON | `13.413` | `0.276` | `3.58 MS/s` | `74.56x RT` |
| `paper_reference` | `48,000 Hz` | **OFF** | **`10.969`** | **`0.855`** | **`4.38 MS/s`** | **`91.17x RT`** |
| `paper_reference` | `96,000 Hz` | ON | `14.028` | `1.479` | `3.42 MS/s` | `35.64x RT` |
| `paper_reference` | `96,000 Hz` | **OFF** | **`10.635`** | **`0.556`** | **`4.51 MS/s`** | **`47.01x RT`** |
| `smooth_musical` | `44,100 Hz` | ON / OFF | `26.205` / `26.472` | `1.012` / `5.268` | `1.83` / `1.81 MS/s` | `41.5x` / `41.1x RT` |
| `smooth_musical` | `48,000 Hz` | ON / OFF | `25.208` / `21.787` | `1.016` / `0.408` | `1.90` / `2.20 MS/s` | `39.7x` / `45.9x RT` |
| `smooth_musical` | `96,000 Hz` | ON / OFF | `26.780` / `22.837` | `1.250` / `2.276` | `1.79` / `2.10 MS/s` | `18.7x` / `21.9x RT` |

- **Diagnostics-OFF Speedup (`paper_reference` @ `96 kHz`):** **`1.32x`** (`35.64x RT` → `47.01x RT`) with bit-identical output (`4,096 / 4,096` exact bit matches).
- **`paper_reference` vs `smooth_musical`:** `paper_reference` is **`~2.1x` faster** than `smooth_musical` because piecewise algebraic Shichman–Hodges avoids per-sample `Math.exp`/`Math.log` calls!

---

## 4. Stage Scaling & Block-Size Matrix (`48,000 Hz`, `paper_reference`, `diagOFF`)

| Active Stages | Median (ms) | Throughput | Real-Time Factor |
|---:|---:|---:|---:|
| `1` stage | `5.462` | `8.79 MS/s` | `183.07x RT` |
| `2` stages | `8.000` | `6.00 MS/s` | `125.01x RT` |
| `3` stages | `9.901` | `4.85 MS/s` | `101.00x RT` |
| `4` stages | `10.091` | `4.76 MS/s` | `99.10x RT` |

| Block Mode (`4` stages, `48 kHz`) | `processBlockF64` (Median ms / RT) | `processBlockF32` (Median ms / RT) |
|---|---|---|
| Sample-by-sample (`processSample`) | `10.131 ms` (`98.71x RT`) | — |
| Block size `64` | `10.918 ms` (`91.60x RT`) | `10.932 ms` (`91.47x RT`) |
| Block size `128` (Web Audio quantum) | `10.355 ms` (`96.58x RT`) | `10.243 ms` (`97.63x RT`) |
| Block size `256` | `10.078 ms` (`99.23x RT`) | `9.908 ms` (`100.93x RT`) |
| Block size `512` | `12.727 ms` (`78.57x RT`) | `10.048 ms` (`99.53x RT`) |
| Block size `1024` | `10.043 ms` (`99.57x RT`) | `10.126 ms` (`98.76x RT`) |
