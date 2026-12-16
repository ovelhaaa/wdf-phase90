/**
 * M1.4 JFET Model Audit & Validation Tests
 * Validates both 'paper_reference' (DAFx24 symmetric Shichman-Hodges piecewise model)
 * and 'smooth_musical' (experimental softplus approximation).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_2N5952_PARAMS,
  JFET_PAPER_GMIN,
  MXRPhase90WDF,
  evaluateJfetPaperReference,
  evaluateJfetSmoothMusical,
} from '../../src/dsp/wdfPhase90';

const { Vp, IS0, lambda } = DEFAULT_2N5952_PARAMS;

describe('M1.4 JFET Models (paper_reference vs smooth_musical)', () => {
  it('identifies all 5 physical regions in paper_reference model', () => {
    // 1. Cutoff (vgs < Vp, vds >= 0)
    const cut = evaluateJfetPaperReference(-2.2, 0.2, Vp, IS0, lambda);
    assert.equal(cut.region, 'cutoff');
    assert.equal(cut.conductance, JFET_PAPER_GMIN);

    // 2. Forward ohmic (vgs > Vp, 0 <= vds < vgs - Vp)
    const fOhm = evaluateJfetPaperReference(-1.7, 0.1, Vp, IS0, lambda);
    assert.equal(fOhm.region, 'forward_ohmic');
    assert.ok(fOhm.id > 0);

    // 3. Forward saturation (vgs > Vp, vds >= vgs - Vp)
    const fSat = evaluateJfetPaperReference(-1.85, 0.5, Vp, IS0, lambda);
    assert.equal(fSat.region, 'forward_saturation');
    assert.ok(fSat.id > 0);

    // 4. Reverse ohmic (vgs > Vp, vds < 0)
    const rOhm = evaluateJfetPaperReference(-1.85, -0.2, Vp, IS0, lambda);
    assert.equal(rOhm.region, 'reverse_ohmic');
    assert.ok(rOhm.id < 0);

    // 5. Reverse saturation (vgs <= Vp, vgs - vds > Vp => vds < vgs - Vp <= 0)
    const rSat = evaluateJfetPaperReference(-2.05, -0.3, Vp, IS0, lambda);
    assert.equal(rSat.region, 'reverse_saturation');
    assert.ok(rSat.id < 0);
  });

  it('matches exact analytical small-signal conductance at vds = 0 with zero singularity', () => {
    const vgs = -1.85; // vov = 0.171 V
    const expectedG = ((2 * IS0) / (Vp * Vp)) * (vgs - Vp);
    const res0 = evaluateJfetPaperReference(vgs, 0, Vp, IS0, lambda);
    const resPos = evaluateJfetPaperReference(vgs, 1e-9, Vp, IS0, lambda);
    const resNeg = evaluateJfetPaperReference(vgs, -1e-9, Vp, IS0, lambda);

    assert.ok(Math.abs(res0.conductance - expectedG) < 1e-12);
    assert.ok(Math.abs(resPos.conductance - expectedG) < 1e-10);
    assert.ok(Math.abs(resNeg.conductance - expectedG) < 1e-10);
  });

  it('maintains global conductance continuity across all region boundaries', () => {
    const eps = 1e-7;
    const vgs = -1.85;
    const vov = vgs - Vp; // 0.171 V

    // Boundary 1: Forward ohmic <-> Forward saturation (vds = vov)
    const gLeft = evaluateJfetPaperReference(vgs, vov - eps, Vp, IS0, lambda).conductance;
    const gRight = evaluateJfetPaperReference(vgs, vov + eps, Vp, IS0, lambda).conductance;
    assert.ok(
      Math.abs(gLeft - gRight) / gLeft < 1e-5,
      `Discontinuity at forward ohmic/sat boundary: ${gLeft} vs ${gRight}`
    );

    // Boundary 2: Forward saturation <-> Cutoff (vgs = Vp, vds = +0.2)
    const gAbove = evaluateJfetPaperReference(Vp + 1e-4, 0.2, Vp, IS0, lambda).conductance;
    const gBelow = evaluateJfetPaperReference(Vp - 1e-4, 0.2, Vp, IS0, lambda).conductance;
    assert.ok(Math.abs(gAbove - gBelow) < 1e-6, `Jump at pinch-off cutoff: ${gAbove} vs ${gBelow}`);

    // Boundary 3: Reverse ohmic <-> Reverse saturation (vgs = Vp, vds = -0.2)
    const gRevAbove = evaluateJfetPaperReference(Vp + eps, -0.2, Vp, IS0, lambda).conductance;
    const gRevBelow = evaluateJfetPaperReference(Vp - eps, -0.2, Vp, IS0, lambda).conductance;
    assert.ok(
      Math.abs(gRevAbove - gRevBelow) / gRevAbove < 1e-5,
      `Discontinuity at reverse ohmic/sat boundary: ${gRevAbove} vs ${gRevBelow}`
    );
  });

  it('satisfies passivity (vds * id >= 0), monotonic R(vgs), and physical vds asymmetry vs smooth_musical', () => {
    // Passivity & finiteness across grid
    for (let vgs = -2.4; vgs <= -1.2; vgs += 0.1) {
      for (let vds = -1.5; vds <= 1.5; vds += 0.05) {
        const p = evaluateJfetPaperReference(vgs, vds, Vp, IS0, lambda);
        const s = evaluateJfetSmoothMusical(vgs, vds, Vp, IS0, lambda);
        assert.ok(Number.isFinite(p.resistance) && p.resistance > 0);
        assert.ok(Number.isFinite(s.resistance) && s.resistance > 0);
        assert.ok(vds * p.id >= -1e-18, `Passivity violation at (${vgs}, ${vds})`);
        assert.ok(vds * s.id >= -1e-18);
      }
    }

    // Monotonicity of R vs Vgs (at vds = 0): increasing vgs decreases R
    let prevR = Infinity;
    for (let vgs = -2.0; vgs <= -1.5; vgs += 0.05) {
      const r = evaluateJfetPaperReference(vgs, 0, Vp, IS0, lambda).resistance;
      assert.ok(r < prevR, `R should decrease monotonically as vgs increases: ${r} vs ${prevR}`);
      prevR = r;
    }

    // Physical asymmetry in paper_reference: R(+vds) > R(-vds) in conduction
    const rPosPaper = evaluateJfetPaperReference(-1.85, +0.1, Vp, IS0, lambda).resistance;
    const rNegPaper = evaluateJfetPaperReference(-1.85, -0.1, Vp, IS0, lambda).resistance;
    assert.ok(
      rPosPaper > rNegPaper * 1.3,
      `Expected physical vds asymmetry in paper_reference: R(+0.1)=${rPosPaper}, R(-0.1)=${rNegPaper}`
    );

    // Symmetry in smooth_musical: R(+vds) === R(-vds)
    const rPosSmooth = evaluateJfetSmoothMusical(-1.85, +0.1, Vp, IS0, lambda).resistance;
    const rNegSmooth = evaluateJfetSmoothMusical(-1.85, -0.1, Vp, IS0, lambda).resistance;
    assert.ok(Math.abs(rPosSmooth - rNegSmooth) < 1e-12);
  });

  it('produces zero NaN/Infinity across extreme input amplitudes and JFET parameter sweeps', () => {
    const paramVariants = [
      { Vp: -1.5, IS0: 3e-3, lambda: 2e-3 },
      { Vp: -2.021, IS0: 5.367e-3, lambda: 4e-3 },
      { Vp: -2.8, IS0: 9e-3, lambda: 8e-3 },
    ];
    for (const model of ['paper_reference', 'smooth_musical'] as const) {
      for (const jfetParams of paramVariants) {
        for (const amp of [0.01, 0.5, 2.0, 5.0]) {
          const wdf = new MXRPhase90WDF({
            profile: 'paper_reference',
            jfetModel: model,
            jfetParams,
            sampleRate: 48000,
            speedHz: 2.0,
          });
          for (let i = 0; i < 2048; i++) {
            const y = wdf.processSample(amp * Math.sin((2 * Math.PI * 1000 * i) / 48000));
            assert.ok(
              Number.isFinite(y),
              `Non-finite output for model=${model}, Vp=${jfetParams.Vp}, amp=${amp} at sample ${i}`
            );
          }
        }
      }
    }
  });
});
