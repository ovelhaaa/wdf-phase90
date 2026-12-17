# M4.2 — Desktop Audio Plugin (CLAP + VST3 + AU)

The **WDF Phase 90** desktop audio plugin wraps the verified zero-allocation C++17 Wave Digital Filter core (`native/cpp/wdf_phase90_core.hpp`, Giampiccolo et al. DAFx-24) using a **CLAP-first** architecture (`free-audio/clap` v1.2.6 + `free-audio/clap-wrapper`).

From a single C++17 source file (`native/plugin/wdf_phase90_clap.cpp`), CMake automatically compiles:

| Platform | Built Formats | Install Paths |
|---|---|---|
| **Windows (x64)** | **`WDF Phase 90.clap`** + **`WDF Phase 90.vst3`** | CLAP: `C:\Program Files\Common Files\CLAP\`<br>VST3: `C:\Program Files\Common Files\VST3\` |
| **Linux (x64)** | **`WDF Phase 90.clap`** + **`WDF Phase 90.vst3`** | CLAP: `~/.clap/` or `/usr/lib/clap/`<br>VST3: `~/.vst3/` or `/usr/lib/vst3/` |
| **macOS** | **`WDF Phase 90.clap`** + **`WDF Phase 90.vst3`** + **`WDF Phase 90.component`** (AUv2) | CLAP: `~/Library/Audio/Plug-Ins/CLAP/`<br>VST3: `~/Library/Audio/Plug-Ins/VST3/`<br>AU: `~/Library/Audio/Plug-Ins/Components/` |

---

## Windows DAW Compatibility

- **Native CLAP (`.clap`)**: REAPER, Bitwig Studio, FL Studio (2024+), Studio One (6.5+), Renoise (3.5+), Carla, Element.
- **VST3 (`.vst3`, built automatically via `clap-wrapper`)**: Ableton Live, Cubase / Nuendo, Audacity, Cakewalk, Waveform, REAPER, FL Studio, Studio One, Bitwig.

You can download pre-built **Windows x64 (`.clap` + `.vst3`)**, **Linux x64**, and **macOS** bundles directly from the **`M4.2 Desktop Audio Plugin Build`** GitHub Actions workflow artifacts.

---

## DSP & Host Capabilities

- **Dual-Mono / Stereo Processing**: Two independent `MXRPhase90WdfCore` instances (`1,040 B` each) with optional **Stereo Phase** offset (`0°` = exact mono-linked phase lock; `90°`/`180°` = stereo sweep).
- **Double & Single Precision**: Native 64-bit (`data64`, `0.00e+0` bit-identical to `MXRPhase90WdfCore`) and 32-bit (`data32`) audio buffer support, safe in-place processing (`in == out`), and NaN/Inf input sanitization.
- **Sample-Accurate Automation**: Splits audio blocks on exact `CLAP_EVENT_PARAM_VALUE` timestamps across all 14 parameters, with `value_to_text` / `text_to_value` formatting and inactive `flush()`.
- **Deterministic State Persistence**: Endian-safe binary `CLAP_EXT_STATE` save/load (`"WP90"` v1 header).
- **Zero-Latency + Analytical Tail**: Reports `0` samples latency (`CLAP_EXT_LATENCY`) and feedback-aware decay tail (`CLAP_EXT_TAIL`).
- **Real-Time Safety**: Zero heap allocations, zero locks, and `-fno-exceptions -fno-rtti` compatible on the audio thread.

### Exposed Parameters (14)

| ID | Name | Range | Default | Notes |
|---|---|---|---|---|
| 0 | Speed | `0.05 – 20.0 Hz` | `2.00 Hz` | LFO rate |
| 1 | Model Profile | `0` / `1` | `0` | `Paper Reference (DAFx-24)` / `Vintage Musical` |
| 2 | JFET Model | `0` / `1` | `0` | `Paper Reference (2N5952)` / `Smooth Musical` |
| 3 | LFO Bias | `2.80 – 3.70 V` | `3.250 V` | DAFx-24 Section 5 DC bias |
| 4 | LFO Depth | `0.00 – 0.50 V` | `0.150 V` | Peak LFO swing |
| 5 | LFO Duty | `10 – 90 %` | `65.0 %` | Asymmetric triangle rising duty |
| 6 | LFO Shape | `0` / `1` | `0` | `Pure Triangle` / `Curved Analog` |
| 7 | All-Pass Stages | `1 – 4` | `4` | Active WDF all-pass cascade stages |
| 8 | Feedback | `0 – 90 %` | `0.0 %` | Optional Block-Logo musical feedback |
| 9 | JFET Spread | `0 – 15 %` | `0.0 %` | Optional DAFx-14 quad mismatch |
| 10 | Analog Warmth | `Off` / `On` | `Off` | Optional soft output saturation |
| 11 | Mix | `0 – 100 %` | `100.0 %` | Dry/Wet blend |
| 12 | Stereo Phase | `0 – 180 deg` | `0.0 deg` | L/R LFO phase offset |
| 13 | Bypass | `Active` / `Bypassed` | `Active` | Stateful bypass preserving LFO phase |

---

## Building Locally

### Windows (Visual Studio 2022 / CMake 3.20+)

```powershell
cmake -S native/plugin -B build-plugin -G "Visual Studio 17 2022" -A x64 -DWDF_BUILD_CLAP_WRAPPER=ON
cmake --build build-plugin --config Release --parallel
```

Then copy the generated `WDF Phase 90.clap` to `C:\Program Files\Common Files\CLAP\` and/or `WDF Phase 90.vst3` to `C:\Program Files\Common Files\VST3\`.

### Linux / macOS (CMake 3.20+)

```bash
cmake -S native/plugin -B build-plugin -DCMAKE_BUILD_TYPE=Release -DWDF_BUILD_CLAP_WRAPPER=ON
cmake --build build-plugin --parallel
```

### Offline Fast Validation (No CMake Required)

```bash
npm run validate:plugin
```

Compiles `references/cache/wdf_phase90.clap` with `g++ -std=c++17 -O3 -shared -fPIC -fno-exceptions -fno-rtti -Wall -Wextra -Werror` and runs the C++ CLAP host conformance & multi-rate (`44.1 / 48 / 96 / 192 kHz`) parity suite, saving `reports/m4-plugin-validation.json`.
