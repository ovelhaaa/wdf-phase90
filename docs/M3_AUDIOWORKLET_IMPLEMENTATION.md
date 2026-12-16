# M3 — AudioWorklet Implementation & Bundling Report

**Milestone:** M3.2 — Dedicated AudioWorklet Engine  
**Files:**
- `src/audio/Phase90AudioWorkletProcessor.ts`
- `src/audio/phase90WorkletProtocol.ts`
- `src/audio/workletAudioEngine.ts`
- `vite.config.ts`
- `scripts/test-browser-audioworklet.ts`

---

## 1. Architecture Overview

In M1/M2, live browser playback ran inside a deprecated `ScriptProcessorNode` on the main UI thread, coupling audio rendering to React renders, Canvas repaints, and garbage collection pauses.

In M3, `WorkletAudioEngine` elevates **`AudioWorkletNode` (`wdf-phase90-processor`)** to the primary live audio execution backend:

```
Audio Source (Mic / Oscillator / Synth / Guitar Loop / File)
    │
    ▼
inputGainNode ──► inputAnalyser (Pre-WDF FFT)
    │
    ▼
┌───────────────────────────────────────────────────────────┐
│ AudioWorkletNode ('wdf-phase90-processor') [Audio Thread] │
│  └─ Phase90AudioWorkletProcessor                          │
│      └─ RealtimePhase90Adapter (zero-alloc hot loop)      │
│          └─ MXRPhase90WDF (single authoritative core)     │
│                                                           │
│  MessagePort (protocol v3.0.0) ◄──► Main Thread Engine    │
│    • setParam / applyPresetAtomic / setBypass / config    │
│    • telemetry (10/20/30 Hz) + scope + processorError     │
└───────────────────────────────────────────────────────────┘
    │
    ├──► Listening Branch (DynamicsCompressorNode + dynGain) ──┐
    │                                                          ├──► outputAnalyser ──► masterGain ──► destination
    └──► Analysis Branch  (Raw DSP, -6 dB safe attenuator)   ──┘
         (Mutually-exclusive 15ms-10ms-15ms zero-overlap switch)
```

---

## 2. Production Bundling & GitHub Pages Compatibility

A common failure mode with TypeScript AudioWorklets in Vite is passing an uncompiled `.ts` path (`new URL('./processor.ts', import.meta.url)`), which works under `vite dev` but breaks in `vite build` or on subpath deployments such as GitHub Pages (`/wdf-phase90/`).

M3 solves this cleanly using:
1. **Vite Worker URL import:**
   ```ts
   import phase90WorkletUrl from './Phase90AudioWorkletProcessor.ts?worker&url';
   ```
   Vite/Rolldown compiles `Phase90AudioWorkletProcessor.ts` and its full DSP dependency graph (`RealtimePhase90Adapter`, `MXRPhase90WDF`, `wdfLinearAlgebra`, `parameterContract`) into a self-contained ES JavaScript asset under `dist/assets/`.
2. **Relative Base Path & ES Worker Format (`vite.config.ts`):**
   ```ts
   base: process.env.VITE_BASE_PATH || './',
   worker: { format: 'es' as const },
   ```
3. **Automated Production Bundle Verification (`npm run test:browser`):**
   `scripts/test-browser-audioworklet.ts` inspects `dist/` after `npm run build` and verifies:
   - Standalone compiled AudioWorklet bundle exists: `dist/assets/Phase90AudioWorkletProcessor-wFxrL9dW.js` (`58.24 kB`) containing `registerProcessor` and `'wdf-phase90-processor'`.
   - Standalone compiled Reference Lab Web Worker exists: `dist/assets/referenceLabWorker-Cz9aut6l.js` (`39.31 kB`).
   - `dist/index.html` emits relative `./assets/` paths (`relativeBaseHtml: true`).

---

## 3. Audio-Thread Safety & Error Recovery

Inside `Phase90AudioWorkletProcessor.process(inputs, outputs)`:
- **Zero steady-state heap allocations:** The DSP hot loop operates exclusively on preallocated `Float64Array` / `Float32Array` buffers inside `MXRPhase90WDF` and `RealtimePhase90Adapter`.
- **Zero console logging, DOM calls, or `async`/`await`:** All diagnostic reporting is deferred to bounded `10 / 20 / 30 Hz` MessagePort snapshots.
- **Arbitrary render quantum lengths:** Supports `32`, `64`, `128`, `256`, `512`, or irregular quantum sizes (verified in `tests/audio/m3_realtime_adapter.test.ts`).
- **Exception containment & recovery:** Any unexpected exception inside `process()` silences the current output quantum (`fill(0)`), resets the WDF core to DC equilibrium, and emits a cooldown-throttled `processorError` message to the UI so errors are never hidden silently.
- **Non-finite sanitization:** `RealtimePhase90Adapter` detects and zeroes any `NaN` or `Infinity` sample at both input and output boundaries while incrementing `nonFiniteInputCount` / `nonFiniteOutputCount` telemetry counters.

---

## 4. Explicit Non-Silent `ScriptProcessorNode` Fallback

If `AudioWorklet` is unavailable (e.g., an older browser or restricted insecure context) or `audioWorklet.addModule()` throws:
1. `WorkletAudioEngine` explicitly transitions `backendType` to `'scriptprocessor_fallback'` and records the human-readable `backendFallbackReason`.
2. The fallback wraps the **exact same `RealtimePhase90Adapter` + `MXRPhase90WDF`** instance (so smoothing, bypass, calibration, and WDF fidelity remain identical).
3. The UI displays a prominent amber **FALLBACK (SPN)** backend badge and warning banner explaining why AudioWorklet was not active. Fallback is **never silent**.

---

## 5. Honest Browser Audio-Thread Verification Status

| Verification Layer | Status | Evidence |
|---|---|---|
| Production Vite AudioWorklet & Worker ES bundle generation | **Verified** | `reports/m3-browser-audioworklet-check.json` (`bundleVerification.status: "pass"`) |
| `RealtimePhase90Adapter` Float32 channel path, variable quanta, smoothing, presets, bypass, NaN handling | **Verified** | `tests/audio/m3_realtime_adapter.test.ts` (`7/7` passing) |
| Live Chromium / Firefox / Safari AudioWorklet audio-thread execution & xrun count | **Pending (`pending_browser_binary`)** | No Chromium/Playwright binary is installed in this Linux container (`chromium=false`). Real browser audio-thread execution is explicitly reported as pending and **not** misrepresented as verified by Node unit tests. |
