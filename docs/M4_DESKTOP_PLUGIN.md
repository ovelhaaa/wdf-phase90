# Duna Stereo Phaser (CLAP + VST3 + Custom Hardware UI)

The **Duna Stereo Phaser** desktop audio plugin wraps the verified zero-allocation C++17 Wave Digital Filter core (`native/cpp/wdf_phase90_core.hpp`, Giampiccolo et al. DAFx-24) using a **CLAP-first** architecture (`free-audio/clap` v1.2.6 + `free-audio/clap-wrapper`) paired with a **zero-dependency custom hardware-inspired UI (`CLAP_EXT_GUI`)** and **10 curated factory presets**.

From a single cross-platform C++17 codebase (`native/plugin/`), CMake automatically compiles:

| Platform | Built Formats | Native GUI Backend | Install Paths |
|---|---|---|---|
| **Windows (x64)** | **`Duna Stereo Phaser.clap`** + **`Duna Stereo Phaser.vst3`** | Win32 child `HWND` + `StretchDIBits` (`user32` / `gdi32`, HiDPI aware) | CLAP: `C:\Program Files\Common Files\CLAP\`<br>VST3: `C:\Program Files\Common Files\VST3\` |
| **Linux (x64)** | **`Duna Stereo Phaser.clap`** + **`Duna Stereo Phaser.vst3`** | X11 child `Window` + `XPutImage` (`libX11` + `CLAP_EXT_TIMER_SUPPORT`) | CLAP: `~/.clap/` or `/usr/lib/clap/`<br>VST3: `~/.vst3/` or `/usr/lib/vst3/` |
| **macOS** | **`Duna Stereo Phaser.clap`** + **`Duna Stereo Phaser.vst3`** | Cocoa `NSView` + `CGImage` (`Cocoa` / `CoreGraphics`, Retina ready) | CLAP: `~/Library/Audio/Plug-Ins/CLAP/`<br>VST3: `~/Library/Audio/Plug-Ins/VST3/` |

---

## Windows DAW Compatibility

- **Native CLAP (`.clap`)**: REAPER, Bitwig Studio, FL Studio (2024+), Studio One (6.5+), Renoise (3.5+), Carla, Element.
- **VST3 (`.vst3`, built automatically via `clap-wrapper`)**: Ableton Live, Cubase / Nuendo, Audacity, Cakewalk, Waveform, REAPER, FL Studio, Studio One, Bitwig.

Pre-built **Windows x64**, **Linux x64**, and **macOS** bundles are uploaded automatically by the **`Duna Desktop Audio Plugin Build`** GitHub Actions workflow.

---

## Duna Native Editor & Factory Presets (`960 × 500`)

| Reference Calibration (`CANONICAL`) | Block Resonance (`MUSICAL`) |
|---|---|
| ![Reference Calibration](images/plugin-ui-reference.png) | ![Block Resonance](images/plugin-ui-block-resonance.png) |

*Bypassed state (`Subtle Synth`, 2 stages):*

![Bypassed State](images/plugin-ui-bypassed.png)

![Duna Stereo Phase at 90 degrees](images/plugin-ui-stereo.png)

- **Zero-Dependency C++17 Renderer (`native/plugin/gui/wdf_phase90_gui_renderer.hpp`)**: Anti-aliased 32-bit BGRA software canvas with zero external GUI frameworks (no JUCE, Qt, or Cairo bloat).
- **Speed and bypass** — logarithmic Speed (0.05–20 Hz) and orange bypass key. The lamp is lit when processing is engaged.
- **Sweep display** — the bright line estimates the ideal dry + all-pass magnitude at the current left gate voltage. Dim lines are the previous 13 GUI frames. The pale right trace appears with stereo phase offset. This small-signal model includes stage count, JFET model, spread and frequency warping. It excludes feedback, external Mix, clipping, coupling filters and input-level effects. The screenshots show the native renderer with simulated telemetry.
- **Profile** — clicking Paper or Vintage sets the JFET model, LFO shape, spread and warmth as separate host gestures. Existing automation of the profile ID alone retains the original override semantics. Speed, bias, depth, duty, stages, feedback, stereo and mix remain editable.
- **Upgrading** — replace the old WDF Phase 90 binaries and rescan. Do not install both names together. Plugin ID, bundle ID, parameter IDs and state encoding are unchanged. Verify session recall in your host before overwriting existing sessions.

- **Tactile Controls & Bidirectional DAW Automation**: Vertical knob drag, `Shift` fine-adjust, mouse wheel support, double-click reset to default, and a lock-free SPSC ring buffer emitting `CLAP_EVENT_PARAM_GESTURE_BEGIN` -> `CLAP_EVENT_PARAM_VALUE` -> `CLAP_EVENT_PARAM_GESTURE_END` to the host.
- **10 Built-In Factory Presets (`native/plugin/gui/wdf_phase90_presets.hpp`)**: Exact 1:1 mirror of `M2_MUSICAL_PRESETS` (`Reference Calibration [CANONICAL]`, `Script Slow`, `Script Classic`, `Script Fast`, `Deep Sweep`, `Funk Phase`, `Vintage Mismatch`, `Block Resonance`, `Subtle Synth`, `Experimental Bias`).

---

## DSP & Host Capabilities

- **Dual-Mono / Stereo Processing**: Two independent `MXRPhase90WdfCore` instances (`1,088 B` each) with optional **Stereo Phase** offset (`0°` = exact mono-linked phase lock; `90°`/`180°` = stereo sweep).
- **Double & Single Precision**: Native 64-bit (`data64`, `0.00e+0` bit-identical to `MXRPhase90WdfCore`) and 32-bit (`data32`) audio buffer support, safe in-place processing (`in == out`), and NaN/Inf input sanitization.
- **Sample-Accurate Automation**: Splits audio blocks on exact `CLAP_EVENT_PARAM_VALUE` timestamps across all 14 parameters, with `value_to_text` / `text_to_value` formatting and inactive `flush()`.
- **Deterministic State Persistence**: Endian-safe binary `CLAP_EXT_STATE` save/load (`"WP90"` v1 header).
- **Zero-Latency + Analytical Tail**: Reports `0` samples latency (`CLAP_EXT_LATENCY`) and feedback-aware decay tail (`CLAP_EXT_TAIL`).
- **Real-Time Safety**: Zero heap allocations, zero locks, and `-fno-exceptions -fno-rtti` compatible on the audio thread.

---

## Building Locally

### Windows (Visual Studio 2022+ / CMake 3.20+)

```powershell
cmake -S native/plugin -B build-plugin -A x64 -DWDF_BUILD_CLAP_WRAPPER=ON
cmake --build build-plugin --config Release --parallel
```

Then copy `Duna Stereo Phaser.clap` to `C:\Program Files\Common Files\CLAP\` and/or `Duna Stereo Phaser.vst3` to `C:\Program Files\Common Files\VST3\`.

### Linux / macOS (CMake 3.20+)

```bash
cmake -S native/plugin -B build-plugin -DCMAKE_BUILD_TYPE=Release -DWDF_BUILD_CLAP_WRAPPER=ON
cmake --build build-plugin --parallel
```

### Offline Fast Validation (No CMake Required)

```bash
npm run validate:plugin
```

Compiles `references/cache/wdf_phase90.clap` with `g++ -std=c++17 -O3 -shared -fPIC -fno-exceptions -fno-rtti -Wall -Wextra -Werror` and runs the 10-check C++ CLAP host conformance, `CLAP_EXT_GUI` lifecycle, custom UI renderer/preset/gesture, and multi-rate (`44.1 / 48 / 96 / 192 kHz`) parity suite, saving `reports/m4-plugin-validation.json`.
