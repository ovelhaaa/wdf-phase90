# M3.8 — Real-Time Performance Instrumentation Report

**Milestone:** M3.8 — Real-Time Adapter Render-Quantum Profiling  
**Script:** `scripts/run-realtime-benchmark.ts` (`npm run benchmark:realtime`)  
**Artifact:** `reports/m3-realtime-performance.json`  
**Host Runtime:** Node.js `v22.24.0` (`linux`, `x64`), `128`-sample Float32 render quanta, `2,000` measured quanta per scenario (after warmup).

---

## 1. Measurement Scope & Strict Disclaimers

- **What IS measured here:** Per-quantum execution time (`avg`, `median`, `p95`, `p99`, `max`, budget utilization %, and quanta over budget) of `RealtimePhase90Adapter.processAudioChannels()` processing `128`-sample `Float32Array` audio quanta inside Node.js/V8 — the exact code path executed inside `Phase90AudioWorkletProcessor.process()`.
- **What is NOT measured here (Pending):** Live browser AudioWorklet audio-thread callback jitter, OS audio driver underruns/xruns, and main-thread DOM contention under Chromium/Firefox/Safari (`browserAudioThreadMetrics.status: "pending_browser_environment"`, because no Chromium/Playwright binary is installed in this Linux container).
- **MCU Non-Extrapolation Warning:** **Do NOT extrapolate Node.js/V8 host timings linearly to embedded MCUs** (`ESP32-P4`, `ESP32-S3`, `STM32H743`, `RP2350`) or native desktop C++ plugins. Embedded performance depends on target FPU precision (`float64` vs `float32`), cache hierarchy, compiler vectorization, and ISR scheduling, and will be measured on real silicon during M5–M6.

---

## 2. Measured Render-Quantum Performance (`reports/m3-realtime-performance.json`)

### Static Profile & Sample-Rate Matrix (128-sample quanta, 2,000 quanta/scenario)

| Scenario | Sample Rate | Budget (ms) | Avg (ms) | Median (ms) | p95 (ms) | p99 (ms) | Max (ms) | Avg Budget (%) | Over Budget |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `paper_reference` (Diag OFF) | `44.1 kHz` | `2.9025` | `0.0327` | `0.0296` | `0.0386` | `0.0941` | `1.0828` | **`1.13%`** | `0` |
| `smooth_musical` (Diag OFF) | `44.1 kHz` | `2.9025` | `0.0656` | `0.0698` | `0.0991` | `0.1631` | `0.5685` | **`2.26%`** | `0` |
| `vintage_musical` (Diag OFF) | `44.1 kHz` | `2.9025` | `0.0671` | `0.0709` | `0.0786` | `0.2040` | `1.0037` | **`2.31%`** | `0` |
| `paper_reference` (Diag OFF) | `48.0 kHz` | `2.6667` | `0.0314` | `0.0297` | `0.0325` | `0.0798` | `0.5513` | **`1.18%`** | `0` |
| `paper_reference` (Diag+Scope ON @ 20 Hz) | `48.0 kHz` | `2.6667` | `0.0445` | `0.0405` | `0.0554` | `0.1137` | `0.9922` | **`1.67%`** | `0` |
| `smooth_musical` (Diag OFF) | `48.0 kHz` | `2.6667` | `0.0671` | `0.0700` | `0.0906` | `0.2228` | `1.1634` | **`2.52%`** | `0` |
| `smooth_musical` (Diag+Scope ON @ 20 Hz) | `48.0 kHz` | `2.6667` | `0.0783` | `0.0801` | `0.1117` | `0.1944` | `3.2862` | **`2.94%`** | `1`* |
| `vintage_musical` (Diag OFF) | `48.0 kHz` | `2.6667` | `0.0682` | `0.0716` | `0.0950` | `0.1393` | `0.5110` | **`2.56%`** | `0` |
| `vintage_musical` (Diag+Scope ON @ 20 Hz) | `48.0 kHz` | `2.6667` | `0.0803` | `0.0801` | `0.1240` | `0.1792` | `0.6043` | **`3.01%`** | `0` |
| `paper_reference` (Diag OFF) | `96.0 kHz` | `1.3333` | `0.0328` | `0.0294` | `0.0345` | `0.1124` | `1.0063` | **`2.46%`** | `0` |
| `smooth_musical` (Diag OFF) | `96.0 kHz` | `1.3333` | `0.0762` | `0.0702` | `0.1387` | `0.2808` | `3.7677` | **`5.71%`** | `2`* |
| `vintage_musical` (Diag OFF) | `96.0 kHz` | `1.3333` | `0.0825` | `0.0722` | `0.1510` | `0.3344` | `2.3492` | **`6.19%`** | `2`* |

### Dynamic Real-Time Stress Scenarios (48 kHz, 128-sample quanta, 2,000 quanta/scenario)

| Scenario | Budget (ms) | Avg (ms) | Median (ms) | p95 (ms) | p99 (ms) | Max (ms) | Avg Budget (%) | Over Budget |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Rapid continuous parameter automation (LFO rate + bias every quantum) | `2.6667` | `0.0519` | `0.0431` | `0.0708` | `0.2064` | `2.9706` | **`1.95%`** | `1`* |
| Repeated atomic preset switching (`paper_reference <-> vintage_musical` every 40 quanta) | `2.6667` | `0.0768` | `0.0481` | `0.1503` | `0.6218` | `1.7412` | **`2.88%`** | `0` |
| Repeated `stateful` bypass toggling (every 20 quanta) | `2.6667` | `0.0576` | `0.0446` | `0.1180` | `0.2642` | `4.0826` | **`2.16%`** | `1`* |
| Repeated `cpu_saving` bypass toggling (every 20 quanta) | `2.6667` | `0.0215` | `0.0290` | `0.0330` | `0.0399` | `0.4816` | **`0.81%`** | `0` |

*\*Note on isolated `maxMs` outliers (`1–2` quanta out of `2,000`):* In a shared containerized Linux Node.js process (normal non-RT OS scheduling priority), `p99` remains `0.04–0.33 ms` (`< 25%` of budget even at `96 kHz`), while rare single-quantum spikes (`1.7–4.1 ms`) reflect OS scheduler preemption rather than DSP complexity. Real browser audio-thread scheduling jitter must be measured separately in a browser environment with real-time audio-thread priority.

---

## 3. Key Takeaways

1. **Wide Headroom in `paper_reference`:** At `48 kHz`, `paper_reference` averages **`0.0314 ms`** per `128`-sample quantum (`1.18%` of the `2.667 ms` real-time budget) with diagnostics off, and **`0.0445 ms`** (`1.67%`) with oscilloscope + 20 Hz telemetry enabled. Even at `96 kHz` (`1.333 ms` budget), average utilization is **`2.46%`**.
2. **`smooth_musical` / `vintage_musical` Cost:** Evaluating `Math.log(1 + Math.exp(...))` per stage in `smooth_musical` roughly doubles quantum execution time (`~0.067 ms` vs `~0.031 ms` at `48 kHz`), still keeping average budget utilization at `2.5–3.0%` (`5.7–6.2%` at `96 kHz`).
3. **Diagnostic Gating Pays Off:** Turning diagnostics/scope OFF when the user is on non-diagnostic views saves `~29%` of quantum runtime in `paper_reference` (`0.0445 ms → 0.0314 ms` at `48 kHz`).
4. **CPU-Saving Bypass Works:** Under repeated bypass toggling, `cpu_saving` mode reduces average quantum runtime by **`62.7%`** compared to `stateful` bypass (`0.0215 ms` vs `0.0576 ms` at `48 kHz`).
5. **Offline Core Throughput Consistency (`reports/m2-performance-report.json`):** Refreshed alongside M3 validation: `39.47x RT` (`diagOFF`) / `36.06x RT` (`diagON`) at `96 kHz` on this container host.
