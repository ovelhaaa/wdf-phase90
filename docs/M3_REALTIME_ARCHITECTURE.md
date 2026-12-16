# M3 — Real-Time Audio Architecture

**Milestone:** M3 — Real-Time Audio Architecture & Scientific Regression Hardening  
**Primary Modules:**
- `src/dsp/wdfPhase90.ts` (authoritative physical WDF core — unchanged equations)
- `src/audio/parameterContract.ts` (versioned `3.0.0` host-independent parameter contract)
- `src/audio/realtimePhase90Adapter.ts` (zero-DOM real-time smoothing, atomic presets, bypass, channel policy & calibration)
- `src/audio/Phase90AudioWorkletProcessor.ts` (dedicated `AudioWorkletProcessor` running on browser audio thread)
- `src/audio/workletAudioEngine.ts` (`WorkletAudioEngine` — AudioWorklet primary + explicit non-silent ScriptProcessor fallback + latency-safe monitoring)
- `src/dsp/audioEngine.ts` (backwards-compatible re-export of `WorkletAudioEngine as AudioEngine`)

---

## 1. Strict Separation of Offline Reference Core and Real-Time Adapter

A central engineering invariant of M3 is that **no real-time convenience mechanism is allowed to contaminate the offline DAFx-24 physical circuit kernel (`MXRPhase90WDF`)**:

| Layer | File | Responsibilities | Explicitly Excluded |
|---|---|---|---|
| **Offline Physical Core** | `src/dsp/wdfPhase90.ts`, `src/dsp/wdfLinearAlgebra.ts` | Exact Giampiccolo et al. (DAFx-24) WDF scattering, equilibrated Stage 2 Sherman–Morrison solver (`cond_2 ≈ 3.69`), symmetric 5-region Shichman–Hodges 2N5952 JFET model, deterministic LFO, M3.10 numeric `setParameter`/`getParameter` hooks | Parameter smoothing, bypass crossfades, input calibration gains, dynamics protection, DOM/Web Audio APIs |
| **Host-Independent Real-Time Adapter** | `src/audio/realtimePhase90Adapter.ts` | Sample-rate-independent 1-pole exponential smoothing, de-clicked discrete configuration transitions, atomic pre-validated preset application, `stateful` & `cpu_saving` bypass crossfades, mono/stereo channel policy, dBFS-to-Volts calibration, `NaN`/`Infinity` sanitization, preallocated 1024-sample scope ring buffers, bounded telemetry/timing snapshots | DOM, React, `AudioContext`, `AudioWorkletProcessor`, `MessagePort` |
| **Web Audio Host & Processor** | `src/audio/Phase90AudioWorkletProcessor.ts`, `src/audio/workletAudioEngine.ts` | AudioWorklet module registration (`wdf-phase90-processor`), MessagePort protocol (`3.0.0`), explicit non-silent `ScriptProcessorNode` fallback, mutually-exclusive 3-phase Listening/Analysis monitoring graph, UI telemetry subscription | Duplicated WDF equations |

### Settled Numerical Equivalence Guarantee
When all continuous smoothers have settled, bypass is inactive (`bypassMix = 1`), and input calibration/gains are unity (`unity_1v_fs`, `1.0`), `RealtimePhase90Adapter.processBlockF64()` takes a fast path directly into `MXRPhase90WDF.processBlockF64()`, achieving **exact bit-for-bit (`0.0` max abs diff) equivalence** across `paper_reference`, `smooth_musical`, and `vintage_musical` profiles (verified in `tests/audio/m3_realtime_adapter.test.ts`).

---

## 2. Audio Channel Policy & Signal Calibration (M3.5)

### Channel Policy
The physical 1974 MXR Phase 90 is a **mono** analog circuit. The real-time adapter enforces an explicit, documented mono reference contract:
- **`stereo_downmix_avg` (default):** If a stereo source (`>= 2` channels) is connected, the adapter computes the documented equal-power-safe linear average `x_mono = 0.5 * (L + R)` before applying input calibration and feeding `MXRPhase90WDF`.
- **`mono_left`:** Uses channel 0 exclusively when the user wants unmodified single-channel input.
- **Output routing:** The mono WDF output is duplicated identically (dual-mono) to all output channels (`L = R = y_mono`) so stereo monitoring never drops a channel.
- **Disconnected / Silent inputs:** If `inputs[0]` is empty or disconnected, the adapter feeds exact `0.0` (maintaining WDF DC equilibrium cleanly without NaN propagation).

### Signal Calibration (dBFS to Physical Volts)
Because the 2N5952 JFET exhibits amplitude-dependent distortion (driven by `v_ds` across each all-pass stage), mapping digital full-scale (`0 dBFS = 1.0`) directly to `1.0 V` can overdrive the JFET compared to a passive single-coil guitar pickup. M3 introduces explicit calibration presets in `INPUT_CALIBRATION_PRESETS` (`src/audio/parameterContract.ts`):

| Preset ID | Gain (dB) | Linear Multiplier | Typical Use Case |
|---|---|---|---|
| `unity_1v_fs` | `0.0 dB` | `1.0000` | Canonical DAFx-24 scientific reference (`1.0 FS = 1.0 V`) |
| `guitar_pickup_minus12db` | `-12.0 dB` | `0.2512` | Typical passive single-coil guitar DI (`~0.25 Vpeak` at `0 dBFS`) |
| `hot_humbucker_minus15db` | `-15.0 dB` | `0.1778` | High-output humbucker / normalized loud DI |
| `bass_active_minus6db` | `-6.0 dB` | `0.5012` | Active bass / moderate pedalboard level |
| `line_synth_0db` | `0.0 dB` | `1.0000` | Line / synth signal (matches `unity_1v_fs`) |

Both the active calibration preset and linear multiplier are reported in `RealtimeTelemetrySnapshot` so users always know the exact voltage scale entering the WDF circuit.

---

## 3. Latency-Safe Mutually-Exclusive Monitoring Modes (M3.6)

`WorkletAudioEngine` maintains two monitoring paths downstream of the WDF processor (and downstream of the raw-DSP peak/clip meters):

1. **`Listening Mode` (`LISTENING (DYN PROT)`):** Routes through a configured Web Audio `DynamicsCompressorNode` (`threshold: -1.5 dB`, `knee: 6 dB`, `ratio: 12`, `attack: 0.002 s`, `release: 0.08 s`) for comfortable live monitoring dynamics protection.
   - **Honest Engineering Note:** Web Audio's `DynamicsCompressorNode` is a configurable lookahead dynamics processor (`~6 ms` internal lookahead in Chromium/WebKit), **not a guaranteed sample-accurate brickwall true-peak limiter**. Fast inter-sample or sub-millisecond transients can briefly exceed the threshold. All UI badges, tooltips, and documentation accurately describe it as *Monitoring Dynamics Protection*.
2. **`Analysis Mode` (`ANALYSIS (RAW DSP)`):** Routes around `DynamicsCompressorNode` directly through a clean `-6 dB` (`0.5×`) safe monitoring attenuator so `AnalyserNode` spectra and raw headphone/line listening inspect the unmodified WDF output without compressor coloration.

### Eliminating Comb-Filtering During Mode Switches
Because `DynamicsCompressorNode` introduces ~6 ms of internal lookahead delay while the raw analysis branch has `0 ms` delay, a naive simultaneous crossfade would momentarily sum delayed and undelayed copies of the same signal, causing audible comb-filtering and level dips.

M3 replaces simultaneous crossfading with a **3-phase mutually-exclusive scheduled transition** (`setMonitoringMode` in `src/audio/workletAudioEngine.ts`):
1. **Phase 1 (`15 ms`):** Linearly ramp active branch gain to `0.0` (`[t0, t0 + 0.015]`).
2. **Phase 2 (`10 ms` zero-overlap guard):** Hold both branches at `0.0` (`[t0 + 0.015, t0 + 0.025]`), strictly exceeding the `~6 ms` `DynamicsCompressorNode` lookahead window.
3. **Phase 3 (`15 ms`):** Linearly ramp the target branch gain up (`1.0` for Listening, `0.5` for Analysis) (`[t0 + 0.025, t0 + 0.040]`).

---

## 4. Decoupled Bounded Diagnostics & Telemetry (M3.7)

- **No 60 Hz React Polling:** `App.tsx` no longer reads `engine.wdf` inside a `requestAnimationFrame` loop. Instead, it subscribes to `engine.subscribeTelemetry(listener)` which fires only when the audio thread posts a bounded `RealtimeTelemetrySnapshot` at the configured rate (`10 Hz`, `20 Hz` default, or `30 Hz`).
- **Tab-Aware Diagnostic Gating:** When the user is on the `Reference Lab (M2)` tab or other non-scope views, `WorkletAudioEngine` sends `{ type: 'setTelemetryConfig', scopeEnabled: false }` so the audio thread skips oscilloscope ring-buffer copy/publication work entirely.
- **Zero-Allocation Canvas Rendering:** `SpectrumCanvas.tsx` preallocates `Float32Array<ArrayBuffer>` scratch buffers in refs (`inputFftRef`, `outputFftRef`), eliminating per-frame `new Float32Array(...)` allocations during animation frames.
- **No Mandatory `SharedArrayBuffer`:** Telemetry and scope snapshots use standard structured-clone `MessagePort.postMessage()` over bounded typed arrays, ensuring full compatibility on GitHub Pages without requiring `COOP`/`COEP` headers.
