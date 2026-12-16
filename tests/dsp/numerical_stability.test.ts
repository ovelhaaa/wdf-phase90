/**
 * M1.6 Numerical Conditioning, Matrix Stabilization & Error Handling Tests
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMatrixConditionMetrics,
  invertMatrix2x2,
  invertMatrix3x3,
  invertMatrix4x4,
} from '../../src/dsp/wdfLinearAlgebra';
import { MXRPhase90WDF } from '../../src/dsp/wdfPhase90';

describe('M1.6 Numerical Stability & Matrix Conditioning', () => {
  it('throws explicit errors on singular matrices (no silent identity/1 fallback)', () => {
    assert.throws(() => invertMatrix2x2([[1, 2], [2, 4]]), /singular/i);
    assert.throws(
      () =>
        invertMatrix3x3([
          [1, 2, 3],
          [4, 5, 6],
          [7, 8, 9],
        ]),
      /singular/i
    );
    assert.throws(
      () =>
        invertMatrix4x4([
          [1, 0, 0, 0],
          [0, 0, 0, 0],
          [0, 0, 1, 0],
          [0, 0, 0, 1],
        ]),
      /singular/i
    );
  });

  for (const fs of [44100, 48000, 96000]) {
    it(`reduces Stage 2 condition number from ~1e8-1e9 to <5 at fs=${fs} Hz`, () => {
      const wdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: fs });
      const insp = wdf.inspectStage2Matrices(2225);

      const rawInv = invertMatrix4x4(insp.M0_raw);
      const eqInv = invertMatrix4x4(insp.M0_equilibrated);

      const rawMetrics = computeMatrixConditionMetrics(insp.M0_raw, rawInv);
      const eqMetrics = computeMatrixConditionMetrics(insp.M0_equilibrated, eqInv);

      // Quantify ill-conditioning of unstabilized M0_raw
      assert.ok(
        rawMetrics.cond2 > 1e8,
        `Expected raw M0 cond_2 > 1e8, got ${rawMetrics.cond2}`
      );
      // Verify dramatic stabilization in equilibrated M0_equilibrated
      assert.ok(
        eqMetrics.cond2 < 5.0,
        `Expected equilibrated M0 cond_2 < 5, got ${eqMetrics.cond2}`
      );
      assert.ok(
        eqMetrics.cond1 < 12.0 && eqMetrics.condInf < 6.0,
        `Expected equilibrated M0 cond_1 < 12 & cond_inf < 6, got ${eqMetrics.cond1}/${eqMetrics.condInf}`
      );
      assert.ok(
        eqMetrics.inversionResidualInf < 1e-14,
        `Expected equilibrated residual < 1e-14, got ${eqMetrics.inversionResidualInf}`
      );
    });
  }

  it('matches equilibrated Sherman-Morrison exactly against independent direct matrix inversion across R_JFET range', () => {
    const fs = 48000;
    const wdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: fs });
    const rSweep = [200, 500, 1000, 2225, 10000, 50000, 1e6, 1e8];

    // Precompute M0_eq^-1 for Sherman-Morrison
    const baseInsp = wdf.inspectStage2Matrices(1000);
    const M0_inv = invertMatrix4x4(baseInsp.M0_equilibrated);
    const u = [M0_inv[0][1], M0_inv[1][1], M0_inv[2][1], M0_inv[3][1]];
    const v = [M0_inv[1][0], M0_inv[1][1], M0_inv[1][2], M0_inv[1][3]];
    const alpha = M0_inv[1][1];

    // Representative RHS vector y = [b0 - rsGc2*b3, -b3, 0, -(b0+Vref) + 2*rsGc2*b3]
    const b0 = -5.6;
    const b3 = 0.25;
    const rsGc2 = wdf.Rs * baseInsp.gC2;
    const y = [b0 - rsGc2 * b3, -b3, 0.0, -(b0 + wdf.Vref) + 2.0 * rsGc2 * b3];

    for (const rJfet of rSweep) {
      const insp = wdf.inspectStage2Matrices(rJfet);
      const directInv = invertMatrix4x4(insp.M_equilibrated);

      // Direct reference w_direct = M_eq(g5)^-1 * y
      const wDirect = [0, 0, 0, 0];
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) wDirect[r] += directInv[r][c] * y[c];
      }

      // Sherman-Morrison w_sm = M0_inv*y - beta*(v.y)*u
      const g5Scaled = insp.g5 / insp.gC2;
      const beta = g5Scaled / (1.0 + alpha * g5Scaled);
      let vDotY = 0;
      for (let c = 0; c < 4; c++) vDotY += v[c] * y[c];
      const wSm = [0, 0, 0, 0];
      for (let r = 0; r < 4; r++) {
        let base = 0;
        for (let c = 0; c < 4; c++) base += M0_inv[r][c] * y[c];
        wSm[r] = base - beta * vDotY * u[r];
      }

      let maxDiff = 0;
      for (let r = 0; r < 4; r++) {
        const d = Math.abs(wSm[r] - wDirect[r]);
        if (d > maxDiff) maxDiff = d;
      }
      assert.ok(
        maxDiff < 1e-13,
        `Sherman-Morrison diverged from direct inversion at R_JFET=${rJfet} Ohm: maxDiff=${maxDiff}`
      );
    }
  });

  it('remains well-conditioned as Rs -> 0 (including ideal Rs = 0 limit)', () => {
    const wdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 96000 });
    for (const Rs of [1e-2, 1e-4, 1e-6, 1e-9, 0.0]) {
      const insp = wdf.inspectStage2Matrices(2225, Rs);
      const eqInv = invertMatrix4x4(insp.M_equilibrated);
      const metrics = computeMatrixConditionMetrics(insp.M_equilibrated, eqInv);
      assert.ok(
        metrics.cond2 < 5.0 && metrics.inversionResidualInf < 1e-14,
        `Equilibrated matrix degraded at Rs=${Rs}: cond2=${metrics.cond2}, res=${metrics.inversionResidualInf}`
      );
    }
  });
});
