# M6 Private Beta Release Checklist — Duna Stereo Phaser (`0.6.0-beta.1`)

Use this checklist before distributing private beta archives to external musicians, producers, or commercial reviewers.

---

## 1. Identity, Versioning & Compatibility
- [x] Single authoritative version manifest (`native/plugin/VERSION.json` + `native/plugin/duna_version.hpp`) set to `0.6.0-beta.1` (numeric `0.6.0`).
- [x] Plugin ID frozen: `io.github.ovelhaaa.wdf-phase90`.
- [x] Product display name: `Duna Stereo Phaser`.
- [x] All 14 parameter IDs (`0..13`), ranges, defaults, and automation semantics preserved unchanged.
- [x] `"WP90"` v1 state format preserved and verified against a frozen 124-byte backward-compatibility binary fixture.
- [x] Existing Duna `960×500` hardware-inspired faceplate preserved with zero visual redesign.

## 2. Scientific & DSP Integrity
- [x] `npm run test:all` passes (`54/54` DSP + real-time adapter tests).
- [x] `npm run validate:native` passes with `0.00e+0` bit-identical C++ vs. TypeScript parity.
- [x] `npm run validate:plugin` passes with `0.00e+0` float64 parity across `44.1 / 48 / 96 / 192 kHz`.
- [x] `npm run validate:precision` passes (M5 precision study untouched).
- [x] 5 ms clickless Bypass/Mix crossfade verified (`35.4 dB` click suppression, `0.00e+0` steady-state parity, zero latency).

## 3. Hardening, Stress & Sanitizers
- [x] All confirmed P0 and P1 defects from `docs/M6_INITIAL_AUDIT.md` resolved.
- [x] `npm run validate:desktop` passes:
  - [x] Host conformance + 4-rate numerical parity (`PASS`)
  - [x] `gui_queue_test` backpressure & retry ordering (`PASS`)
  - [x] `duna_m6_gui_queue_stress_test` (Shift mid-drag continuity, queue saturation gesture balance, stale pre-load event rejection) (`PASS`)
  - [x] `duna_m6_stress_test` Release (`PASS` — 6 sample rates × 11 block sizes, variable blocks, 0-frame, mono/stereo/4ch, 10s silence, 20× lifecycle cycles, 16 concurrent instances, 15 malformed-state fuzz cases with zero partial mutation, multithreaded concurrency)
  - [x] `duna_m6_stress_test` + GUI queue stress under **ASan + UBSan** (`PASS`)
  - [x] `duna_m6_stress_test` under **TSan** (`PASS` — zero data races)
- [x] `npm run benchmark:desktop` executed and recorded in `reports/m6-desktop-performance.json`.

## 4. Cross-Platform CI Build & Independent Validators *(Requires GitHub Actions Run After Push/PR)*
- [ ] GitHub Actions `desktop-plugin.yml` green on **Windows x64** (`CLAP` + `VST3`).
- [ ] GitHub Actions `desktop-plugin.yml` green on **Linux x64** (`CLAP` + `VST3`).
- [ ] GitHub Actions `desktop-plugin.yml` green on **macOS arm64** (`CLAP` + `VST3`).
- [ ] `clap-validator` (`0.4.1`) **PASS** on Windows x64, Linux x64, and macOS arm64.
- [ ] `pluginval` (`v1.0.4`, `--strictness-level 5`) **PASS** on Windows x64, Linux x64 (Xvfb), and macOS arm64 VST3 bundles.
- [ ] GitHub Actions `ci.yml` offline + Playwright browser jobs green.

## 5. Private Beta Package Integrity
- [x] `npm run package:beta` produces clean zip archive containing ONLY end-user binaries, `INSTALL.txt`, `QUICK_START.md`, `KNOWN_ISSUES.md`, `BETA_TEST_GUIDE_PT_BR.md`, `THIRD_PARTY_NOTICES.txt`, `BUILD_INFO.json`, and `SHA256SUMS.txt`.
- [x] Zero build directories, intermediate object files, or test executables inside beta zips.
- [x] Unsigned/unnotarized status documented honestly without advising users to disable OS security or antivirus.
- [ ] Verify downloaded GitHub Actions zip archives (`Duna-Stereo-Phaser-0.6.0-beta.1-{Windows-x64,Linux-x64,macOS-arm64}.zip`) match `.sha256` checksums before sharing with beta testers.

## 6. Manual DAW Smoke Check *(Before Sending to External Testers)*
- [ ] Load CLAP + VST3 in at least one Windows DAW (e.g., REAPER or Ableton Live) and confirm `0.6.0-beta.1`, clean UI scaling (100% + HiDPI), bypass/automation, and project save/reload.
- [ ] Load CLAP + VST3 in at least one macOS DAW (if targeting macOS testers in Wave 1).
- [ ] Load CLAP + VST3 in at least one Linux DAW (if targeting Linux testers in Wave 1).
- [ ] Share `BETA_TEST_GUIDE_PT_BR.md` and `BETA_FEEDBACK_TEMPLATE_PT_BR.md` alongside the zip link.
