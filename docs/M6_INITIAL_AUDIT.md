# M6 Initial Audit — Duna Stereo Phaser (`0.6.0-beta.1` Pre-Hardening Audit)

**Audit Target:** `ovelhaaa/wdf-phase90` — Desktop Audio Plugin (**Duna Stereo Phaser**)  
**Audit Date:** 2026-12-17  
**Scope:** Full read-only inspection of `README.md`, `docs/ROADMAP.md`, `docs/M4_DESKTOP_PLUGIN.md`, `docs/M4_NATIVE_CPP_PILOT.md`, `docs/M5_PRECISION_STUDY.md`, `native/cpp/`, `native/plugin/`, `native/plugin/gui/`, `scripts/`, `package.json`, `.github/workflows/`, and existing validation reports before any M6 edits.

---

## 1. Current Architecture & Identity

- **DSP Core (`native/cpp/wdf_phase90_core.hpp`):** Header-only, static-memory C++17 Wave Digital Filter core (`MXRPhase90WdfCore` = `WdfCoreF64`, `sizeof = 1,088 B`, zero heap allocations, `-fno-exceptions -fno-rtti`). Bit-identical (`0.00e+0`) to the TypeScript DAFx-24 reference across `44.1 / 48 / 96 kHz`.
- **CLAP 1.2 Plugin Wrapper (`native/plugin/wdf_phase90_clap.cpp` + `wdf_phase90_clap_entry.cpp`):**
  - Dual-mono/stereo (`MXRPhase90WdfCore cores[2]`), 14 automatable parameters (`id = 0..13`), sample-accurate `CLAP_EVENT_PARAM_VALUE` block splitting, `CLAP_EXT_AUDIO_PORTS`, `CLAP_EXT_PARAMS`, `CLAP_EXT_STATE` (`"WP90"` v1, 124 bytes), `CLAP_EXT_LATENCY` (`0`), `CLAP_EXT_TAIL`, `CLAP_EXT_GUI`, and `CLAP_EXT_TIMER_SUPPORT`.
  - Bidirectional GUI ↔ Audio communication via lock-free SPSC ring buffer (`GuiEventRingBuffer`, capacity 256) with atomic batch commits (`beginBatch`/`publish`) and audio-to-GUI telemetry atomics.
- **Native Hardware UI (`native/plugin/gui/`):**
  - Recently polished **Duna Stereo Phaser** faceplate (`960 × 500` logical px, 32-bit BGRA software canvas, per-instance cached chassis framebuffer `plate_` + `pixels_`, 8 knobs, 10 factory presets, animated stereo sweep curve, orange bypass key + lamp).
  - Native OS wrappers: Win32 child `HWND` (`wdf_phase90_gui_platform.cpp`), Linux X11 child `Window` (`wdf_phase90_gui_platform.cpp`), macOS Cocoa `NSView` (`wdf_phase90_gui_macos.mm`), plus headless fallback for container CI.
- **Supported Formats & Identity (Pre-M6):**
  - **Product Name:** `Duna Stereo Phaser` (CMake `OUTPUT_NAME`, CLAP `kPluginName`).
  - **Plugin ID / Bundle ID:** `io.github.ovelhaaa.wdf-phase90` (must remain unchanged for DAW project recall).
  - **Formats:** Native **CLAP** (`.clap`) + **VST3** (`.vst3`, wrapped via `free-audio/clap-wrapper`).
  - **Current Version Drift:** `CMakeLists.txt` and `wdf_phase90_clap.cpp` report `0.5.1`; stale `reports/m4-plugin-validation.json` still reports `WDF Phase 90` `v0.4.3` (`760x440`). No single authoritative version header or Git commit metadata exists.

---

## 2. Actual Automated Test Coverage (Pre-M6)

| Suite | Command | What It Actually Verifies | Major Gaps |
| :--- | :--- | :--- | :--- |
| TypeScript DSP + RT | `npm run test:all` (`54` tests) | WDF math, biasing, JFET golden vectors, M2/M3 regressions, AudioWorklet adapter | Does not test compiled desktop `.clap` or `.vst3` binaries |
| Native C++ Core | `npm run validate:native` | 7 TS-vs-C++ parity vectors (`0.00e+0`), `-fno-exceptions -fno-rtti`, mono throughput | Core only; no CLAP/VST3/GUI/threading |
| Precision & SIMD | `npm run validate:precision` | `float64`/`mixed`/`float32` SNR, notch accuracy, 10s drift, 4-ch SIMD (`3.26×`) | Core only |
| Local CLAP Host Test | `npm run validate:plugin` | 10 basic checks (`wdf_phase90_clap_host_test.cpp`) + `gui_queue_test.cpp` | Single block size (`128`/`256`), no malformed state tests, no sanitizer runs, no multi-instance stress, no automation click tests, no `clap-validator`, no `pluginval` / VST3 validation |
| Desktop Plugin CI | `.github/workflows/desktop-plugin.yml` | Builds Win/Linux/macOS `.clap` + `.vst3` via CMake and runs `wdf_phase90_clap_host_test` on `.clap` only | **Zero independent validation of compiled `.vst3` binaries**; no `clap-validator`; no `pluginval`; no beta packaging (`INSTALL.txt`, `BUILD_INFO.json`, `SHA256SUMS.txt`) |

---

## 3. Untested Assumptions

1. **VST3 wrapper runtime behavior:** `desktop-plugin.yml` compiles `.vst3` via `clap-wrapper` but never loads or validates the `.vst3` binary with `pluginval` or any VST3 host.
2. **Thread safety under sanitizers:** Neither ASan, UBSan, nor TSan has ever been run against the plugin, GUI renderer, or concurrent audio/main-thread parameter/state/editor lifecycles.
3. **Host edge cases:** Block sizes `1, 7, 16, 32, 64, 256, 512, 1024, 2048, 4096`, variable per-block frame lengths, `0`-frame process calls, `88.2 / 176.4 kHz`, mono bus configs, and repeated activate/deactivate/create/destroy cycles are untested.
4. **Malformed state streams:** Truncated streams, invalid sizes, NaN/Inf payloads, unsupported versions, and partial 1-byte reads/writes have never been tested against `extStateLoad` / `extStateSave`.
5. **Click-free live automation & bypass:** Bypass toggle and rapid parameter automation during audio playback have never been quantitatively measured for step discontinuities.
6. **GUI scaling & drag edge cases:** Win32 `125%/150%/200%` DPI coordinate alignment when host resizes `HWND`, Shift toggling mid-drag, focus loss mid-drag, and timer shutdown when hidden have not been tested.

---

## 4. Confirmed Defects vs. Theoretical Risks

### P0 — Crash, Data Corruption, Unsafe Audio Output, or Severe RT/Lifecycle Violation

| ID | Classification | Status | Location | Description |
| :--- | :---: | :---: | :--- | :--- |
| **P0-1** | **P0** | **CONFIRMED** | `wdf_phase90_clap.cpp:1183` | `pluginOnMainThread()` dereferences `plugin->plugin_data` without null-checking `plugin` or `plugin->plugin_data`. |
| **P0-2** | **P0** | **CONFIRMED** | `wdf_phase90_clap.cpp:196-197, 474, 786, 810, 1012` | `double sampleRate` and `bool isActive` are plain non-atomic fields accessed across main thread (`guiGetTelemetry`, `pluginActivate`, `extStateLoad`, `extTailGet`) and audio thread (`extTailGet`, `pluginProcess`), constituting a C++17 data race (UB under TSan). |
| **P0-3** | **P0** | **CONFIRMED** | `wdf_phase90_clap.cpp:772-779` | `extStateLoad()` silently coerces `NaN`/`Inf` doubles in corrupted state streams to defaults via `clampParamValue()` instead of rejecting malformed state and leaving current state untouched. |
| **P0-4** | **P0** | **CONFIRMED** | `wdf_phase90_clap.cpp:442-464`, `wdf_phase90_gui_renderer.hpp:236-248, 405-409` | **Automation gesture leak under queue saturation / interrupted drags:** (a) When `GuiEventRingBuffer` fills up during a knob drag, `guiEndGesture()` silently drops `EndGesture`, permanently stranding an open host automation gesture (`BEGIN` without `END`). (b) `emitDiscreteClick()` on single controls (Bypass, switches, wheel, double-click) does not use `beginBatch(3)`/`commitBatch()`, allowing partial `BEGIN` without `END` near queue capacity. (c) Starting a new click/double-click or destroying/hiding the GUI mid-drag clears or destroys `dragKnob_` without emitting `EndGesture`. |

### P1 — Audible Defect, Broken Automation, State Loss, Host Incompatibility, or Major Usability Defect

| ID | Classification | Status | Location | Description |
| :--- | :---: | :---: | :--- | :--- |
| **P1-1** | **P1** | **CONFIRMED** | `wdf_phase90_clap.cpp:1111-1143` | **Audible step click on Bypass & Mix transitions:** `outL = bypassed ? inL : (dryMix * inL + wetMix * wetL)` switches instantaneously in 1 sample. Because the 4-stage all-pass phaser shifts signal phase up to 180°–360°, toggling Bypass or jumping Mix mid-waveform causes a full-amplitude step discontinuity (audible pop/click). |
| **P1-2** | **P1** | **CONFIRMED** | `wdf_phase90_clap.cpp:784-789, 1058-1059` | **Stale pre-load GUI events can overwrite restored state:** If `extStateLoad()` runs while unconsumed GUI events sit in `guiQueue`, `syncFromMainThreadIfNeeded()` applies the restored state and `drainGuiEvents()` immediately overwrites it with older pre-load GUI events. |
| **P1-3** | **P1** | **CONFIRMED** | `wdf_phase90_gui_platform.cpp:83-91` | **Win32 HiDPI hit-testing drift:** `paintToDc()` stretches `960×500` to `GetClientRect()` (`dstW × dstH`), while `toLogicalX()`/`toLogicalY()` divide by cached `scale` instead of actual client rect dimensions. If a VST3/CLAP host scales the child `HWND` at 125%/150%/200% without calling `set_scale()`, mouse clicks miss controls. Same defensive mapping needed in `wdf_phase90_gui_macos.mm`. |
| **P1-4** | **P1** | **CONFIRMED** | `wdf_phase90_gui_platform.cpp:456-460` | **X11 `set_scale` CLAP spec violation:** `WdfPhase90GuiWindow::setScale()` on Linux X11 returns `true` while ignoring `scale` (`scale_ = 1.0`) and returning unscaled `960×500` in `getSize()`. Per CLAP spec (and `clap-validator`), non-scaling backends must return `false`. |
| **P1-5** | **P1** | **CONFIRMED** | `wdf_phase90_gui_platform.cpp:286-292`, `wdf_phase90_clap.cpp:941-946` | **Hidden editor keeps timer running at 30 Hz:** Win32 `hide()` never calls `KillTimer()`, and `extGuiHide()` on Linux X11 never calls `unregisterGuiTimer()`, causing continuous background timer wakeups while hidden. |
| **P1-6** | **P1** | **CONFIRMED** | `wdf_phase90_gui_renderer.hpp:191-198` | **Parameter jump when pressing Shift mid-drag:** `onMouseMove` divides total drag distance `dragStartY_ - y` by `shiftDown ? 520 : 145`, causing an immediate backward jump in knob value whenever Shift is pressed or released during a drag. |
| **P1-7** | **P1** | **CONFIRMED** | `wdf_phase90_clap.cpp:1005-1018, 1061-1087` | **CLAP edge-case hardening:** `pluginActivate()` does not reject `min_frames_count == 0` or `max_frames_count < min_frames_count`; `pluginProcess()` returns `CLAP_PROCESS_ERROR` on `nframes == 0` if output buffers are null instead of continuing after handling events; `outBuf->constant_mask` is not cleared; extra output channels `>= 2` are not zeroed. |
| **P1-8** | **P1** | **CONFIRMED** | `.github/workflows/desktop-plugin.yml` | **Distribution & Validation Blocker:** No independent `clap-validator` (CLAP) or `pluginval` (VST3) validation against compiled artifacts, and no structured private-beta distribution archives (`Duna-Stereo-Phaser-0.6.0-beta.1-<OS>.zip` with `INSTALL.txt`, `QUICK_START.md`, `KNOWN_ISSUES.md`, `BETA_TEST_GUIDE_PT_BR.md`, `BUILD_INFO.json`, `SHA256SUMS.txt`, notices). |

### P2 — Performance, Maintainability, or Minor Usability Issues

| ID | Classification | Status | Location | Description |
| :--- | :---: | :---: | :--- | :--- |
| **P2-1** | **P2** | **CONFIRMED** | `wdf_phase90_gui_platform.cpp:510-515` | Linux X11 `onTimerTick()` calls `pumpEvents()` (which calls `blit()` if `needsRedraw`) and then unconditionally calls `blit()` a second time in the same tick. |
| **P2-2** | **P2** | **CONFIRMED** | `wdf_phase90_gui_platform.cpp:324-339` | Linux X11 `XCreateImage` assumes `bits_per_pixel == 32` without verifying `xImage->bits_per_pixel == 32` before pointing `xImage->data` at the 32-bit BGRA framebuffer. |
| **P2-3** | **P2** | **CONFIRMED** | `wdf_phase90_gui_platform.cpp:134-139, 377-390` | Win32 `WM_MOUSEMOVE` calls `InvalidateRect` on every move even when neither dragging nor changing hover; X11 does not cancel drag on `FocusOut` or when `MotionNotify` arrives without `Button1Mask`. |
| **P2-4** | **P2** | **CONFIRMED** | `native/plugin/CMakeLists.txt:72-77` | `free-audio/clap-wrapper` is fetched from floating `GIT_TAG main`. Should remain configurable via `WDF_CLAP_WRAPPER_TAG` and record exact resolved commit SHA in `BUILD_INFO.json`. |
| **P2-5** | **P2** | **CONFIRMED** | `wdf_phase90_gui_renderer.hpp:170, 966` | `~WdfPhase90GuiRenderer()` does not null `plate_` after `delete[] plate_`; `engrave()` does not guard `text == nullptr`. *(Note: Audit confirms `plate_` is per-instance heap memory allocated on main thread, NOT a shared static global; zero cross-instance mutable state sharing exists.)* |

### P3 — Cosmetic / Future Improvements (Deferred to M7+)

| ID | Classification | Status | Location | Description |
| :--- | :---: | :---: | :--- | :--- |
| **P3-1** | **P3** | **THEORETICAL / FUTURE** | `native/plugin/gui/` | Fixed `960×500` canvas; full vector/arbitrary-DPI native resizing and user preset management belong to M7. |
| **P3-2** | **P3** | **THEORETICAL / FUTURE** | Distribution | Code signing / Apple notarization / Windows Authenticode signing are unavailable in current private beta; unsigned binary status must be documented honestly without advising users to disable OS security. |
| **P3-3** | **P3** | **THEORETICAL / FUTURE** | `wdf_phase90_gui_macos.mm` | macOS Retina (`2.0×`) displays upscale the `960×500` logical bitmap cleanly via CoreGraphics; native `2×` backing rasterization belongs to M7. |

---

## 5. Audit Conclusion & M6 Execution Priority

All **4 confirmed P0 defects** (`P0-1..P0-4`) and **8 confirmed P1 defects** (`P1-1..P1-8`), plus confirmed P2 hygiene fixes (`P2-1..P2-5`), will be resolved in M6 without changing DSP equations, parameter IDs, plugin ID (`io.github.ovelhaaa.wdf-phase90`), state binary layout (`"WP90"` v1), or the `960×500` Duna visual design.
