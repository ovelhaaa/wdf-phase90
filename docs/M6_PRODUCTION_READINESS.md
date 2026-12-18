# M6 Production Readiness Report — Duna Stereo Phaser (`0.6.0-beta.1`)

**Milestone:** M6 — Desktop Plugin Production Readiness & Private Beta  
**Product:** Duna Stereo Phaser (`io.github.ovelhaaa.wdf-phase90`)  
**Target Version:** `0.6.0-beta.1` (numeric `0.6.0`)  
**Overall Readiness Verdict:** **YELLOW — Conditionally Ready for Private Beta (Pending CI Cross-Platform Validator Execution & Live DAW Smoke Test)**

> Why **YELLOW** and not **GREEN**? Every local offline C++ build, parity check (`0.00e+0`), comprehensive stress test, state fuzz test, click-suppression check, **ASan + UBSan** run, **TSan** run, and performance benchmark is **PASS**. However, in this local offline sandbox neither `cmake`/`clap-wrapper` VST3 builds nor `clap-validator`/`pluginval` nor real desktop DAWs are installed. Those external validators are now wired into `.github/workflows/desktop-plugin.yml` and must pass on Windows, Linux, and macOS runners after pushing, followed by a quick manual DAW smoke test before sharing zip links with external testers.

---

## 1. Confirmed Defects Discovered & Fixed in M6

See `docs/M6_INITIAL_AUDIT.md` for the full pre-hardening audit. Every confirmed **P0** and **P1** defect (plus key **P2** issues) was fixed without altering the Duna `960×500` visual identity or scientific DSP behavior:

| ID | Severity | Defect Summary | Fix Applied & Verification |
|---|---|---|---|
| **P0-1** | P0 | Data race on non-atomic `sampleRate` and `isActive` read/written across audio and main threads. | Converted `sampleRate` (`std::atomic<double>`) and `isActive` (`std::atomic<bool>`) to lock-free atomics (`is_always_lock_free == true`). Verified race-free under **TSan**. |
| **P0-2** | P0 | Queue saturation in `GuiEventRingBuffer` could drop `EndGesture`, leaving DAW automation lanes permanently latched open. | Added `openGestureCount_` slot reservation in `GuiEventRingBuffer` (regular events yield when `avail <= openGestureCount_`, guaranteeing `EndGesture` always fits) + `activeGuiGestures[14]` balance guard. Verified `beginCount == endCount` under 400-event saturation in `duna_m6_gui_queue_stress_test`. |
| **P0-3** | P0 | `extStateLoad()` accepted `NaN`/`Inf` payload doubles silently and could mutate state before detecting corrupt values; pre-load queued GUI events could overwrite restored state. | Pre-validates all `count` doubles for `std::isfinite()` into a temporary buffer before mutating any state (zero partial mutation on failure), cancels active GUI drag, and tags GUI events with `stateGen` so stale pre-load events are discarded. Verified across 15 malformed-state fuzz cases + stale-load white-box test. |
| **P0-4** | P0 | Unchecked `pluginOnMainThread()` null pointer, dangling `plate_` after renderer destruction, and unchecked `text` pointer in `engrave()`. | Added null guards in `pluginOnMainThread()` and `engrave()`, and nulled `plate_` in `~WdfPhase90GuiRenderer()`. Verified clean under **ASan + UBSan**. |
| **P1-1** | P1 | Hard Bypass toggle and Mix jumps produced audible step clicks (`0.339` sample-to-sample jump on 440 Hz sine). | Added zero-latency **5 ms linear crossfade ramp** (`currentWetGain` / `wetRampStep`) for Bypass & Mix transitions, snapped cleanly on `activate()`, `reset()`, inactive `flush()`, and inactive `extStateLoad()`. Steady-state parity remains **`0.00e+0`**. Measured click suppression: **`0.339 → 0.0461` (`35.4 dB` excess-step reduction)**; Mix jump delta **`0.0210`**; 5 s long-bypass reactivation delta **`0.0281`**. |
| **P1-2** | P1 | Weak `activate()`/`process()` defensive guards (`fs <= 0`, `min_frames == 0`, `frames_count == 0`, `constant_mask`, extra output channels `> 2`). | Added strict `activate()` validation (`8 kHz–768 kHz`, `1 <= min <= max`), safe `nframes == 0` return, `constant_mask = 0`, and zeroing of output channels `>= 2`. Verified in `lifecycle_and_audio_matrix`. |
| **P1-3** | P1 | Win32 and Cocoa mouse/wheel hit-testing broke at `125%/150%/200%` display scaling (passed physical coordinates directly to `960×500` logical space). | Mapped Win32 (`GetClientRect`) and Cocoa (`bounds`) pointer/wheel coordinates proportionally into `960×500` logical canvas coordinates. |
| **P1-4** | P1 | X11 `setScale()` returned `true` while ignoring scale; missing 32-bpp depth guard. | X11 `setScale()` now honestly returns `false` per CLAP spec; added `bits_per_pixel == 32` guard before blit. |
| **P1-5** | P1 | Stranded mouse drags and background timer overhead on `hide()`, `destroy()`, focus loss, or capture loss across Win32/X11/Cocoa/CLAP. | Added `cancelActiveDrag()` across all GUI backends on `hide()`, `destroy()`, `WM_CAPTURECHANGED`/`WM_CANCELMODE`/`WM_KILLFOCUS`, X11 `FocusOut`, Cocoa `resignFirstResponder`/`viewWillMoveToWindow:nil`; stopped Win32 `WM_TIMER` & CLAP timer on `hide()`. |
| **P1-6** | P1 | Toggling `Shift` mid-drag caused an abrupt parameter jump due to rescaling total `dragStartY - y`. | Switched to incremental `lastDragY_` / `dragAccumNorm_` accumulation. Verified **`0.00e+0`** jump on Shift press and release in `duna_m6_gui_queue_stress_test`. |
| **P1-7** | P1 | Scattered version strings (`0.4.3`, `0.5.1`) and missing Git commit metadata. | Unified via `native/plugin/VERSION.json` (`0.6.0-beta.1`) + `native/plugin/duna_version.hpp` + CMake JSON parsing & safe Git commit fallback. |
| **P2-1..5** | P2 | Idle `WM_MOUSEMOVE`/`mouseMoved:` redundant full-frame repaints, X11 double-blit on timer tick, non-batched discrete clicks. | Guarded hover invalidation to only repaint on hover-index change, removed X11 redundant blit, and wrapped standalone `emitDiscreteClick()` in `beginBatch(3)` / `commitBatch()`. |

---

## 2. Scientific, DSP & Compatibility Verification

| Check | Command | Status | Key Measured Result |
|---|---|---|---|
| Full TypeScript DSP & RT Suite | `npm run test:all` | **PASS** | `54/54` tests passing |
| Native C++17 Core Parity | `npm run validate:native` | **PASS** | `0.00e+0` bit-identical parity (`1,242,474` samples) |
| M5 Precision Study (`f64`/`mixed`/`f32` + SIMD) | `npm run validate:precision` | **PASS** | All precision metrics preserved unchanged |
| CLAP Host Conformance + 4-Rate Parity | `npm run validate:plugin` | **PASS** | `10/10` checks, `0.00e+0` f64 parity (`44.1/48/96/192 kHz`), `1.48e-08` f32 parity |
| `"WP90"` v1 State Backward Compatibility | `duna_m6_stress_test` | **PASS** | Exact 124-byte v0.4.3/v0.5.1 fixture loaded & round-tripped byte-for-byte with 1-byte chunked I/O |
| Parameter IDs (`0..13`), Ranges & Defaults | `duna_m6_stress_test` | **PASS** | All 14 frozen specs verified unchanged |

---

## 3. Stress, Sanitizer & Independent Validator Results

Source report: `reports/m6-desktop-validation.json` and `reports/m6-host-compatibility.json`.

| Suite / Validator | Status | Details |
|---|---|---|
| `wdf_phase90_clap_host_test` (Release) | **PASS** | 10/10 checks, `Duna Stereo Phaser v0.6.0-beta.1 [CLAP 1.2.6]` |
| `gui_queue_test` | **PASS** | 252-slot backpressure, ring wrap, host retry ordering |
| `duna_m6_gui_queue_stress_test` | **PASS** | Shift mid-drag `0.0` jump, 400-event saturation gesture balance, stale-load rejection |
| `duna_m6_stress_test` (Release `-O3`) | **PASS** | 66 rate×block combos (`44.1–192 kHz` × `1–4096 f`), variable blocks, 0-frame, mono/stereo/4ch, 10s silence (`3.4e-13` peak), 20× create/activate/GUI cycles, 16 concurrent instances, 15 malformed-state fuzz cases (0 mutations), 600-block multithreaded stress |
| **ASan + UBSan** (`-fsanitize=address,undefined`) | **PASS** | Both `.clap` stress suite and GUI queue stress suite ran with zero memory/UB violations (`detect_leaks=0` due to container ptrace restriction) |
| **TSan** (`-fsanitize=thread`) | **PASS** | Concurrent audio thread (600 blocks) + main thread (40 concurrent state save/load, param inspect, `on_main_thread`, GUI lifecycle cycles): **zero data races** |
| **`clap-validator` (`0.4.1`)** | **NOT_RUN** *(local)* | Not installed in offline container. Configured & enforced (fail-on-error) in `.github/workflows/desktop-plugin.yml` for Windows, Linux, and macOS. |
| **`pluginval` (`v1.0.4`, strictness `5`)** | **NOT_RUN** *(local)* | Neither `pluginval` nor CMake/`clap-wrapper` VST3 build exists in offline container. Configured & enforced in `.github/workflows/desktop-plugin.yml` (under `xvfb-run` on Linux, native on Windows/macOS). |
| **Live DAW Matrix** (REAPER, Bitwig, Ableton Live, FL Studio, Cubase, Studio One, Ardour) | **MANUAL_VALIDATION_REQUIRED** | Awaiting Wave 1 manual verification using CI-built CLAP + VST3 archives. |

---

## 4. Measured Desktop Performance (Linux x64 Offline Container)

Source report: `reports/m6-desktop-performance.json`  
Environment: `g++ (Debian 12.2.0-14+deb12u1) 12.2.0`, `-std=c++17 -O3 -fno-exceptions -fno-rtti`, 2-core container (`linux 4.19.0-gvisor`, x64).  
Instance create/destroy latency: **`0.00175 ms` avg** (`0.00134 ms` P95, `0.0255 ms` max).

### Single Stereo Instance DSP Throughput
| Sample Rate | Block Size | Budget (ms) | Avg (ms) | Median (ms) | P95 (ms) | P99 (ms) | Max (ms) | Budget % | RT Factor |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 44.1 kHz | 64 | 1.4512 | 0.00850 | 0.00833 | 0.00983 | 0.01284 | 0.04886 | 0.586% | 170.7× |
| 48.0 kHz | 64 | 1.3333 | 0.00821 | 0.00802 | 0.00932 | 0.01294 | 0.04299 | 0.616% | 162.4× |
| 48.0 kHz | 128 | 2.6667 | 0.01775 | 0.01635 | 0.02111 | 0.04627 | 0.20509 | 0.666% | 150.3× |
| 48.0 kHz | 256 | 5.3333 | 0.03945 | 0.03359 | 0.04260 | 0.12409 | 2.88208 | 0.740% | 135.2× |
| 96.0 kHz | 128 | 1.3333 | 0.01633 | 0.01566 | 0.01748 | 0.02752 | 0.17151 | 1.225% | 81.7× |
| 192.0 kHz | 256 | 1.3333 | 0.03315 | 0.03204 | 0.03525 | 0.04932 | 0.79629 | 2.486% | 40.2× |

### Multi-Instance DSP Scaling (`48 kHz / 128 samples`)
| Stereo Instances | Avg (ms) | Median (ms) | P95 (ms) | P99 (ms) | Budget % | Avg / Instance (ms) | RSS Delta (MB) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 0.01651 | 0.01613 | 0.01714 | 0.02123 | 0.619% | 0.01651 | 0.000 |
| 8 | 0.13324 | 0.12771 | 0.15950 | 0.28435 | 4.996% | 0.01666 | 0.129 |
| 16 | 0.26552 | 0.25451 | 0.31616 | 0.51385 | 9.957% | 0.01660 | 0.129 |
| 32 | 0.53053 | 0.51632 | 0.62260 | 0.75074 | 19.895% | 0.01658 | 0.262 |

Linear scaling (`0.0165–0.0167 ms/instance` from 1 to 32 instances) confirms zero shared mutable state and zero lock contention.

### GUI Software Renderer (`960×500` BGRA, 30 Hz = `33.33 ms` Frame Budget)
- **Memory per open editor:** `3.662 MB` (`1.83 MB` active framebuffer + `1.83 MB` instance-owned `plate_` chassis cache; `0 MB` when editor is closed).
- **Static chassis cache (`plate_`) impact:** Cold first frame (`paintChassis()`) averages **`17.54 ms`**; steady-state cached animated frame averages **`4.98 ms`** (**`3.52×` speedup**, `14.95%` of a single 33.3 ms frame budget).
- **Continuous knob dragging + render:** **`5.20 ms` avg** (`8.16 ms` P95, `15.59%` of 30 Hz frame).
- **4 open editors rendering simultaneously:** **`17.75 ms` avg** (`21.66 ms` P95, `53.25%` of 30 Hz frame).

---

## 5. Remaining Risks & Pre-Commercial Gaps

1. **CI Validator Runs Pending Push:** `clap-validator` (`0.4.1`) and `pluginval` (`v1.0.4`, strictness 5) must be observed passing on Windows, Linux, and macOS GitHub Actions runners before sending builds to testers.
2. **Unsigned / Unnotarized Binaries:** Expected friction on macOS Gatekeeper and Windows SmartScreen; addressed honestly in `INSTALL.txt`, `KNOWN_ISSUES.md`, and `BETA_TEST_GUIDE_PT_BR.md` (deferred to M8).
3. **macOS Architecture Scope:** GitHub Actions `macos-latest` builds `macOS-arm64` (Apple Silicon). Universal (`arm64 + x86_64`) macOS binaries are not yet built or verified.
4. **Fixed Canvas Window:** `960×500` logical canvas does not yet support free user drag-resizing (deferred to M7/M8).
5. **VST3 Commercial Licensing:** Review Steinberg VST 3 license terms prior to any commercial VST3 release (see `docs/M6_DEPENDENCY_AUDIT.md`).
