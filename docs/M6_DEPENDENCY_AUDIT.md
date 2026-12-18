# M6 Dependency, Licensing & Commercial Readiness Audit

**Product:** Duna Stereo Phaser (`0.6.0-beta.1`)  
**Plugin ID:** `io.github.ovelhaaa.wdf-phase90`  
**Audit Scope:** All native desktop plugin build, runtime, DSP, UI, and validation dependencies as of Milestone M6.

---

## 1. Native Desktop Plugin Dependency Inventory

| Component | Source / Location | Version / Pinning | License | Usage in Duna Stereo Phaser | Commercial Review Notes |
|---|---|---|---|---|---|
| **CLAP C ABI Headers** | `https://github.com/free-audio/clap` (`FetchContent` in `CMakeLists.txt`) | Pinned tag **`1.2.6`** (authoritative via `native/plugin/VERSION.json`) | **MIT License** | Primary plugin ABI (`clap/clap.h`, audio ports, params, state, latency, tail, GUI, timer). | Permissive MIT. Include copyright notice in `THIRD_PARTY_NOTICES.txt` (done). |
| **Offline CLAP Compat Header** | `native/plugin/offline_clap_compat/clap/clap.h` | Local offline C11/C++17 header subset matching CLAP 1.2.6 | Original repository file | Used ONLY for offline container builds without CMake/network (`npm run validate:plugin`, `validate:desktop`). Not used in CMake CI builds. | Clean; never shipped in end-user binaries built by CMake. |
| **clap-wrapper** | `https://github.com/free-audio/clap-wrapper` (`FetchContent` in `CMakeLists.txt`) | Configurable `WDF_CLAP_WRAPPER_TAG` (currently `main`; resolved commit hash recorded in `BUILD_INFO.json` during CI build) | **MIT License** | Wraps the native CLAP plugin into a cross-platform **VST3** bundle (`Duna Stereo Phaser.vst3`) on Windows, Linux, and macOS. | Permissive MIT for wrapper code. **Action item before M8/1.0:** pin `WDF_CLAP_WRAPPER_TAG` to a specific immutable release tag or commit SHA rather than tracking `main`. |
| **VST 3 SDK Headers / Hosting Interfaces** | Downloaded automatically by `clap-wrapper` (`CLAP_WRAPPER_DOWNLOAD_DEPENDENCIES=ON`) | Managed by `clap-wrapper` | **Steinberg VST 3 SDK Dual License (GPLv3 or Proprietary Steinberg VST3 License Agreement)** | Required exclusively for producing `.vst3` bundles via `clap-wrapper`. | **UNRESOLVED COMMERCIAL REQUIREMENT:** Private non-commercial beta testing is distinct from commercial sale. Before any closed-source or commercial VST3 distribution, review and execute Steinberg's VST 3 License Agreement (or confirm compliance with the current Steinberg VST 3 license terms and trademark guidelines for "VST" / "VST 3"). CLAP distribution has **no** Steinberg dependency. |
| **`{fmt}` Header-Only Library** | Bundled inside `clap-wrapper` (`_deps/clap-wrapper-src`) | Bundled with `clap-wrapper` | **MIT License** | Internal formatting used by `clap-wrapper` when compiling the VST3 wrapper target. | Permissive MIT. Attribution included in `THIRD_PARTY_NOTICES.txt`. |
| **WDF Phase 90 C++17 DSP Core** | `native/cpp/wdf_phase90_core.hpp` | Original clean-room C++17 implementation in this repository | Repository license | Dual-mono stereo Wave Digital Filter circuit solver (`MXRPhase90WdfCore`). Zero external dependencies beyond C++17 standard library (`<cmath>`, `<cstdint>`, `<cstring>`). | Clean original code. Based on published academic WDF equations (Giampiccolo et al., DAFx-24; Kiiski et al., DAFx-16). **No** upstream MATLAB code from `polimi-ispl/mxrphase90` is copied, linked, or distributed in the plugin. |
| **Duna Software UI Renderer & Embedded Font** | `native/plugin/gui/wdf_phase90_gui_renderer.hpp`, `wdf_phase90_presets.hpp`, `wdf_phase90_gui_bridge.hpp` | Original clean-room C++17 software rasterizer + 5×7 bitmap glyph table | Repository license | Renders the `960×500` hardware-inspired Duna faceplate directly to a 32-bit BGRA framebuffer. Zero third-party GUI frameworks (no JUCE, Qt, Skia, Cairo, FreeType, or licensed font files). | Zero external font or GUI framework licensing exposure! |
| **OS Platform Libraries** | Windows: `user32`, `gdi32`<br>Linux: `libX11`, `libm`, `libdl`<br>macOS: `Cocoa`, `CoreGraphics` | System OS SDK libraries | System OS runtime libraries | Native child window embedding (`HWND` / X11 `Window` / Cocoa `NSView`), framebuffer blit, and mouse/timer input. | Standard OS system libraries; zero bundled third-party binaries. |

---

## 2. CI / Validation-Only Tooling (Never Distributed in Beta Packages)

| Tool | Version | License | Purpose |
|---|---|---|---|
| **clap-validator** (`free-audio/clap-validator`) | Pinned tag **`0.4.1`** | ISC / MIT | Independent CLAP specification conformance validator executed in CI (`desktop-plugin.yml`). |
| **pluginval** (`Tracktion/pluginval`) | Pinned release **`v1.0.4`** | GPLv3 (standalone CLI tool) | Independent VST3 host validator run at strictness `>= 5` in CI (`desktop-plugin.yml`). Not linked into or distributed with the plugin. |
| **DAFx-24 Companion WAVs & MATLAB Reference** (`polimi-ispl/mxrphase90`) | Manifest v3.0.0 (`references/manifest.json`) | Academic / non-redistributed | Gitignored (`references/cache/`); used exclusively for scientific regression verification in dev/CI. Never shipped in plugin binaries or beta zips. |

---

## 3. Summary of Open Commercial & Distribution Items

1. **Steinberg VST 3 Licensing & Trademark Review *(Required before commercial distribution)*:** Confirm compliance with Steinberg's current VST 3 SDK license terms (GPLv3 vs. signed Steinberg VST 3 License Agreement for proprietary distribution) and trademark notice rules before selling or publicly distributing `.vst3` builds.
2. **Pin `clap-wrapper` to an Immutable Tag/SHA *(Recommended before M7/beta.2)*:** Currently `WDF_CLAP_WRAPPER_TAG` defaults to `main` (while recording the exact resolved commit in `BUILD_INFO.json`). Pinning a release tag guarantees fully reproducible future builds.
3. **Code Signing & Notarization *(Deferred to M8)*:**
   - Windows Authenticode certificate (to prevent SmartScreen warnings).
   - Apple Developer ID Application certificate + `notarytool` notarization (required for frictionless macOS Gatekeeper acceptance).
4. **No Proprietary / Unlicensed Assets:** All faceplate graphics, bitmap glyphs, DSP equations, and factory presets in the shipped plugin binary are original repository code with zero external fonts, images, or copied upstream MATLAB code.
