# External Scientific References & Dataset Manager (M2.2)

This directory manages **external scientific reference metadata, reproducible local fetch rules, idealized SPICE netlists, and Faust verification harnesses** for `wdf-phase90`.

## Licensing & Redistribution Policy

- **No third-party audio files or non-permissive binary artifacts are committed to Git.**
- All fetched external audio files (`polimi-ispl.github.io/mxrphase90/audio/*.wav`) and upstream source snapshots are stored exclusively inside `references/cache/`, which is listed in `.gitignore`.
- Every reference is tracked in `references/manifest.json` with origin URL, license, SHA-256 verification metadata, sample rate, duration, LFO configuration, scientific category (1–6), and explicit limitations.

## Scientific Evidence Hierarchy

1. **Category 1 — Analytical / Theoretical:** Exact Kirchhoff/WDF equations, bilinear-warped all-pass notch locations, Stage 1/3 RC transfer functions, and Shichman–Hodges JFET limits.
2. **Category 2 — SPICE Circuit Simulation:** Authors' published LTspice WAV simulations (`example{1,2,3}_ltspice.wav`), `MXRphase90.asc`, and local idealized DAFx-24 SPICE netlist (`references/spice/mxr_phase90_ideal.cir`).
3. **Category 3 — DAFx-24 Authors' WDF Reference:** `polimi-ispl/mxrphase90` (`main.m`, `nJFETresistanceApprox.m`, MIT License) and companion WDF audio renders (`example{1,2,3}_ours.wav`).
4. **Category 4 — Independent Implementation Reference:** GRAME Faust `vaeffects.lib` (`ve.mxrPhase90`, author David Braun, MIT License) + local harness `references/faust/mxr_phase90_ref.dsp`.
5. **Category 5 — Physical Hardware Recordings:** No verified public dataset of a calibrated 1974 MXR Phase 90 pedal with synchronized dry/wet DI and measured component values is currently bundled; explicitly marked `unavailable_no_public_dataset`.
6. **Category 6 — Qualitative Musical Material:** Companion dry guitar tracks (`example{1,2,3}.wav`) and deterministic synthetic musical evaluation signals in `src/dsp/musicalPresets.ts`.

## Commands

```bash
# Fetch publicly available external references into gitignored references/cache/
npm run references:fetch

# Inspect manifest, local cache availability, WAV headers & SHA-256 hashes
npm run references:inspect

# Run scientific validation against analytical + locally cached external references
npm run validate:references
```
