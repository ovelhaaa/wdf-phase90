# M2 Musical Evaluation, Presets & Reference Listening Lab

**Milestone:** M2.9–M2.12 — Musical Preset Bank, Deterministic Signals, Reference Lab (A/B/X), and Transparent Audio Path  
**Source Modules:** `src/dsp/musicalPresets.ts`, `src/components/ReferenceLabView.tsx`, `src/dsp/audioEngine.ts`

---

## 1. Curated M2.9 Preset Bank (10 Presets)

The preset bank strictly separates **canonical paper-reference calibration** from **creative musical configurations** (`classification: 'canonical_reference' | 'creative_musical'` in `src/dsp/musicalPresets.ts`):

| # | Preset ID | Display Name | Classification | Description / Voicing Intent |
|---:|---|---|---|---|
| 1 | `reference_calibration` | Reference Calibration | **`canonical_reference`** | Exact DAFx-24 Section 5 setup (`2.0 Hz` pure triangle, `3.25 V`, 4 matched stages, `paper_reference` JFET, `stage3_analytical`) |
| 2 | `script_slow` | Script Slow | `creative_musical` | Slow `0.365 Hz` sweep (Example #1 rate) with `smooth_musical` JFET & `curved_analog` LFO |
| 3 | `script_classic` | Script Classic | `creative_musical` | Mid-speed Script-era inspired `vintage_musical` voicing (`3%` JFET spread) |
| 4 | `script_fast` | Script Fast | `creative_musical` | Fast rotary/Leslie-style sweep speed with `vintage_musical` smoothing |
| 5 | `deep_sweep` | Deep Sweep | `creative_musical` | Wide LFO amplitude excursion sweeping across extended notch span |
| 6 | `funk_phase` | Funk Phase | `creative_musical` | Tight midrange sweep tuned for percussive rhythm guitar |
| 7 | `vintage_mismatch` | Vintage Mismatch | `creative_musical` | Elevated JFET quad mismatch spread (`8%`) with physical `paper_reference` JFET |
| 8 | `block_resonance` | Block Resonance | `creative_musical` | Resonant Block-era inspired feedback loop (`feedbackEnabled: true`) |
| 9 | `subtle_synth` | Subtle Synth | `creative_musical` | 2-stage subtle movement (`activeStages: 2`) for pads and electric pianos |
| 10 | `experimental_bias` | Experimental Bias | `creative_musical` | Offset bias trimpot shifting notches upward for harmonic exploration |

*(Note: Presets 2–10 are creative musical presets inspired by classic Phase 90/45 applications and DAFx-14/16/24 insights, and are explicitly labeled as **NOT** certified recreations or calibrated measurements of commercial MXR hardware units.)*

---

## 2. Deterministic Evaluation Signal Library (12 Signals)

All 12 signals in `src/dsp/musicalPresets.ts` use fixed-seed Mulberry32 PRNG and analytical synthesis so every offline test and Reference Lab render is 100% reproducible across browsers and Node.js:

1. `clean_guitar_di` — Clean plucked guitar DI arpeggio
2. `sustained_chords` — Sustained clean guitar chords
3. `funk_riff` — Percussive rhythmic funk guitar riff
4. `sustained_note` — Long sustained guitar note (exposes continuous sweep & JFET decay harmonics)
5. `drive_guitar` — Overdriven midrange guitar riff (tests JFET nonlinear interaction)
6. `electric_bass` — Fundamental-heavy bass line (tests `C1` / `C3` low-end coupling)
7. `electric_piano` — Bell-like electric piano sustain
8. `warm_pad` — Warm lush synth pad
9. `saw_synth` — Rich sawtooth synthesizer (high-contrast comb notch visualization)
10. `pink_noise` — Calibrated pink noise
11. `multitone` — Logarithmically spaced multitone test grid
12. `sine_1khz` — DAFx-24 Section 5 reference `1 kHz` sine wave

---

## 3. Reference Listening Lab (`ReferenceLabView.tsx`) & Difference Visualizations

The **Reference Lab (M2)** tab provides offline, synchronized comparison without altering the live real-time stompbox path:
- **Models & External WAV Import:** Compare any two of `Dry Input`, `Paper Reference (365/56)`, `Paper Reference (Raw)`, `Paper Reference (Authors mkup12)`, `Smooth Musical`, `Vintage Musical`, or an **Imported External Reference WAV** (e.g., `example1_ours.wav`, `example1_ltspice.wav`, Faust output, or hardware capture), with optional custom Dry DI WAV upload.
- **Synchronized Seamless A / B / Dry Loop Playback:** Equal-RMS loudness matching toggle (explicitly reporting applied gain offset in dB) and sample-accurate loop switching.
- **5 Difference Visualizations (Canvas):**
  1. Time-domain Overlay + Amplified Residual (`yA - yB`)
  2. Welch Magnitude Spectrum + Delta Curve (dB)
  3. STFT Spectrogram (`A`, `B`, and `|A - B|` dB difference heatmap)
  4. Dynamic Frozen-LFO Notch Trajectory (`Notch 1` & `Notch 2` vs LFO phase)
  5. Amplitude-Dependent Harmonic Profile (`H2/H1`, `H3/H1`, `THD%` across `0.05–1.0 V`)
- **Exploratory Blind ABX Panel:** Local browser session tool with randomized `X ∈ {A, B}`, trial counter, and exact binomial `p`-value calculation. Explicitly labeled as an **informal exploratory tool**, NOT a formal peer-reviewed psychoacoustic listening test (and no fabricated human listening results are reported in M2).

---

## 4. Transparent Audio Path (`Listening Mode` vs. `Analysis Mode` — M2.12)

To resolve the M1 limitation where `DynamicsCompressorNode` always sat on the live Web Audio output, `src/dsp/audioEngine.ts` now implements a dual-branch monitoring graph controlled directly from the top navigation bar:
- **`LISTENING (LIM ON)` (Default):** Signal passes through `DynamicsCompressorNode` safety limiter with live gain-reduction metering (`LIM GR` in dB).
- **`ANALYSIS (LIM BYP)`:** Completely bypasses `DynamicsCompressorNode` via a click-free `25 ms` crossfade, automatically applies `-6.0 dB` safe monitoring attenuation so toggling the limiter never causes an abrupt loudness jump, and exposes live pre-attenuation raw WDF DSP telemetry (`RAW PK` in Volts and `CLIP(N)` sample counter with click-to-reset).
- **Oscilloscope Integrity:** The oscilloscope ring buffers (`oscTimeVin`, `oscTimeVout`, `oscTimeV2`) always tap the **raw WDF output before the limiter and monitoring gain**, ensuring visual diagnostics are never colored by listening protection.
