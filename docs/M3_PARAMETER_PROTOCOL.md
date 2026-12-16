# M3 — Host-Independent Parameter Protocol & Lifecycle

**Milestone:** M3.3 / M3.4 / M3.10  
**Protocol Version:** `3.0.0`  
**Primary Modules:**
- `src/audio/parameterContract.ts`
- `src/audio/phase90WorkletProtocol.ts`
- `src/audio/realtimePhase90Adapter.ts`
- `src/dsp/wdfPhase90.ts` (`setParameter` / `getParameter` M3.10 numeric hooks)

---

## 1. Parameter Classification & Versioning

Every controllable parameter is assigned a stable integer ID (`Phase90ParamId`), explicit category, physical unit, valid range, default value, and smoothing policy in `PARAMETER_DESCRIPTORS` (`src/audio/parameterContract.ts`):

- **`continuous_rt`:** Safe to automate smoothly at audio rate via sample-rate-independent 1-pole exponential smoothing (`alpha = 1 - exp(-1 / (tau_s * fs))`).
- **`discrete_config`:** Structural or topological circuit change; applied atomically during a short symmetric de-click micro-crossfade (`8 ms` fade-out → atomic update → `8 ms` fade-in) to avoid audible step clicks.
- **`diagnostic_monitoring`:** Real-time telemetry rate or diagnostic toggles; zero effect on audio output samples.
- **`init_only`:** Sample rate (`prepare(sampleRate)`), handled via worklet context creation / reset.

### Complete `Phase90ParamId` Table (`SCHEMA_VERSION = "3.0.0"`)

| ID | Symbol | Category | Unit | Range | Default | Smoothing `tau` |
|---:|---|---|---|---|---:|---:|
| `0` | `SPEED_HZ` | `continuous_rt` | `Hz` | `[0.05, 25.0]` | `1.925` | `12 ms` |
| `1` | `LFO_AMPLITUDE_V` | `continuous_rt` | `V` | `[0.0, 2.5]` | `0.35` | `15 ms` |
| `2` | `LFO_OFFSET_V` | `continuous_rt` | `V` | `[1.5, 4.8]` | `3.25` | `15 ms` |
| `3` | `LFO_DUTY_CYCLE` | `continuous_rt` | `ratio` | `[0.05, 0.95]` | `0.65` | `15 ms` |
| `4` | `FEEDBACK_AMOUNT` | `continuous_rt` | `ratio` | `[0.0, 1.8]` | `1.0` | `10 ms` |
| `5` | `INPUT_GAIN` | `continuous_rt` | `linear` | `[0.0, 4.0]` | `1.0` | `8 ms` |
| `6` | `OUTPUT_GAIN` | `continuous_rt` | `linear` | `[0.0, 4.0]` | `1.0` | `8 ms` |
| `7` | `JFET_MATCHING_SPREAD` | `continuous_rt` | `ratio` | `[0.0, 0.15]` | `0.0` | `15 ms` |
| `8` | `JFET_VP` | `continuous_rt` | `V` | `[-6.0, -0.3]` | `-2.021` | `15 ms` |
| `9` | `JFET_IS0` | `continuous_rt` | `A` | `[1e-5, 0.1]` | `5.367e-3` | `15 ms` |
| `10` | `JFET_LAMBDA` | `continuous_rt` | `1/V` | `[0.0, 0.1]` | `4e-3` | `15 ms` |
| `11` | `PROFILE_ID` | `discrete_config` | `enum` | `{0: paper_reference, 1: smooth_musical, 2: vintage_musical}` | `0` | De-click `8 ms` |
| `12` | `JFET_MODEL_ID` | `discrete_config` | `enum` | `{0: paper_reference, 1: smooth_musical}` | `0` | De-click `8 ms` |
| `13` | `LFO_SHAPE_ID` | `discrete_config` | `enum` | `{0: paper_triangle, 1: vintage_curved}` | `0` | De-click `8 ms` |
| `14` | `OUTPUT_GAIN_MODE_ID` | `discrete_config` | `enum` | `{0: raw, 1: stage3_analytical, 2: authors_mkup12}` | `1` | De-click `8 ms` |
| `15` | `ACTIVE_STAGES` | `discrete_config` | `count` | `[1, 4]` (integer) | `4` | De-click `8 ms` |
| `16` | `FEEDBACK_ENABLED` | `discrete_config` | `bool` | `{0, 1}` | `1` | De-click `8 ms` |
| `17` | `BYPASS_ENABLED` | `discrete_config` | `bool` | `{0, 1}` | `0` | Bypass xfade `10 ms` |
| `18` | `BYPASS_MODE_ID` | `discrete_config` | `enum` | `{0: stateful, 1: cpu_saving}` | `0` | Immediate |
| `19` | `CHANNEL_POLICY_ID` | `discrete_config` | `enum` | `{0: stereo_downmix_avg, 1: mono_left}` | `0` | Immediate |
| `20` | `INPUT_CALIBRATION_ID` | `continuous_rt` | `enum` | `[0, 4]` (maps to calibration gain) | `0` | `10 ms` |
| `21` | `TELEMETRY_RATE_HZ` | `diagnostic_monitoring` | `Hz` | `{10, 20, 30}` | `20` | None |

---

## 2. Sample-Rate-Independent Smoothing & LFO Phase Continuity

Continuous parameters use a 1-pole exponential smoother whose per-sample coefficient is computed strictly from `sampleRate`:

$$\alpha = 1 - \exp\!\left(\frac{-1}{\tau \cdot f_s}\right)$$

- Verified in `tests/audio/m3_realtime_adapter.test.ts` that convergence time in milliseconds matches across `44.1 kHz`, `48 kHz`, and `96 kHz`.
- Updating `SPEED_HZ` smoothly modifies the phase increment `speedHz / fs` without resetting `lfoPhase`, ensuring glitch-free, continuous LFO sweeps during rapid automation.

---

## 3. Atomic Preset Application (M3.4)

`RealtimePhase90Adapter.applyPresetAtomic(config, options)` enforces **all-or-nothing pre-validation** via `validateWdfConfigPatch(config)`:
1. Every numeric field (`speedHz`, `lfoAmplitude`, `lfoOffset`, `lfoDutyCycle`, `feedbackAmount`, `jfetMatchingSpread`, `activeStages`, `jfetParams.*`) and enum (`profile`, `jfetModel`, `lfoShape`, `outputGainMode`) is validated **before** mutating a single property on the live `MXRPhase90WDF` instance.
2. If any field is invalid (`NaN`, `Infinity`, out-of-range, non-integer stage count, unknown enum), an error is thrown and **zero internal state is mutated** (verified in `tests/audio/m3_realtime_adapter.test.ts`).
3. Valid preset transitions preserve `lfoPhase` by default (`preserveLfoPhase: true`) and execute discrete topological changes through the symmetric `8 ms` de-click fade envelope.

---

## 4. Bypass Architecture (`stateful` vs `cpu_saving`)

`RealtimePhase90Adapter` implements click-resistant `10 ms` linear crossfading between calibrated dry input and WDF wet output under two explicit modes:
- **`stateful` (default):** Continues advancing `MXRPhase90WDF` while bypassed so the LFO phase and all-pass capacitor states remain live and warm when re-engaged (musical pedal behavior).
- **`cpu_saving`:** Once the bypass fade reaches `bypassMix === 0`, suspends WDF sample evaluation completely (reducing 48 kHz average quantum utilization from `2.16%` to `0.81%` under repeated toggling in `reports/m3-realtime-performance.json`). When re-engaged, resets WDF states cleanly to DC equilibrium and crossfades smoothly back in without pops or instability — even under high feedback (`feedbackAmount = 1.6`).

---

## 5. Native-Portability Core Contract (M3.10)

To prepare for M4 native C++ (`geatsc`) compilation and future CLAP/VST3/MCU hosts without polluting `MXRPhase90WDF` with browser or UI imports, `MXRPhase90WDF` directly exposes:

```ts
setParameter(parameterId: number, value: number): void;
getParameter(parameterId: number): number;
```

- Uses self-contained integer IDs (`0..16`) matching `Phase90ParamId` (`SPEED_HZ` through `FEEDBACK_ENABLED`) with **zero imports** from `src/audio/` or DOM modules.
- Rejects non-finite or unknown parameter IDs with `RangeError`.
- Preserves full `float64` internal state and zero per-sample allocations.
- Verified in `tests/dsp/m3_regression_hardening.test.ts` across all 17 core IDs.
