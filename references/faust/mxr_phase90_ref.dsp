// ============================================================================
// Independent Faust Reference Test Harness — GRAME faustlibraries vaeffects.lib
// ============================================================================
// Calls upstream `(ve.)mxrPhase90(rate)` (author: David Braun, MIT License)
// from https://github.com/grame-cncm/faustlibraries/blob/master/vaeffects.lib
//
// Key documented differences vs. wdf-phase90 (DAFx-24 WDF):
//   1. Uses topology-preserving trapezoidal (TPT) capacitor integrator with
//      tan(min(0.5 * wb / SR, pi/4)) pre-warping instead of un-prewarped WDF.
//   2. Output summing stage uses -1.788 * (dry + wet)/2 with 22.58 Hz HPF
//      (measured from ngspice 2N4125 PNP stage), vs. our Stage 3 WDF (17.38 Hz
//      HPF, analytical 56/365 passive attenuation compensated to unity passband).
//   3. JFET conductance follows polimi-ispl nJFETresistanceApprox.m (no Early
//      factor in ohmic region; 0 below pinch-off).
//
// Usage (when `faust` and `faust2sndfile` are installed locally):
//   faust2sndfile -double references/faust/mxr_phase90_ref.dsp
//   ./mxr_phase90_ref -rate 1.925 references/cache/polimi/example2.wav references/cache/faust_example2.wav
// ============================================================================

import("stdfaust.lib");

rate = hslider("rate [unit:Hz]", 2.0, 0.1, 10.0, 0.001);

process = _ : ve.mxrPhase90(rate) : _;
