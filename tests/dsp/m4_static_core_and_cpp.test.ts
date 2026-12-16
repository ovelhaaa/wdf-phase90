/**
 * M4 Static-Memory Core Lowering & Native C++17 (-fno-exceptions -fno-rtti) Parity Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { MXRPhase90WDF, WdfStatusCode } from '../../src/dsp/wdfPhase90';
import {
  invertFlat2x2,
  invertFlat3x3,
  invertFlat4x4,
  invertMatrix2x2,
  invertMatrix3x3,
  invertMatrix4x4,
} from '../../src/dsp/wdfLinearAlgebra';

test('M4.1 Static-memory flat matrix inverters match nested-array reference inverters and reject singular matrices', () => {
  // 2x2
  const a2 = new Float64Array([4, 7, 2, 6]);
  const inv2 = new Float64Array(4);
  assert.equal(invertFlat2x2(a2, inv2), 0);
  const ref2 = invertMatrix2x2([
    [4, 7],
    [2, 6],
  ]);
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      assert.ok(Math.abs(inv2[r * 2 + c] - ref2[r][c]) < 1e-15);
    }
  }
  assert.equal(invertFlat2x2(new Float64Array([1, 2, 2, 4]), inv2), -1);

  // 3x3
  const a3 = new Float64Array([2, -1, 0, -1, 2, -1, 0, -1, 2]);
  const inv3 = new Float64Array(9);
  assert.equal(invertFlat3x3(a3, inv3), 0);
  const ref3 = invertMatrix3x3([
    [2, -1, 0],
    [-1, 2, -1],
    [0, -1, 2],
  ]);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      assert.ok(Math.abs(inv3[r * 3 + c] - ref3[r][c]) < 1e-15);
    }
  }
  assert.equal(invertFlat3x3(new Float64Array([1, 2, 3, 2, 4, 6, 0, 0, 1]), inv3), -1);

  // 4x4
  const a4 = new Float64Array([
    1, 0, 0, -0.004,
    0, 0.009, 0, -1,
    0, 0, 1, -1,
    0, 1, 0, 1.009,
  ]);
  const inv4 = new Float64Array(16);
  const scratch = new Float64Array(32);
  assert.equal(invertFlat4x4(a4, inv4, scratch), 0);
  const ref4 = invertMatrix4x4([
    [1, 0, 0, -0.004],
    [0, 0.009, 0, -1],
    [0, 0, 1, -1],
    [0, 1, 0, 1.009],
  ]);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      assert.ok(Math.abs(inv4[r * 4 + c] - ref4[r][c]) < 1e-15);
    }
  }
  assert.equal(invertFlat4x4(new Float64Array(16), inv4, scratch), -1);
});

test('M4.1 Non-throwing WdfStatusCode APIs (-fno-exceptions contract) handle valid & invalid calls without throwing', () => {
  const wdf = new MXRPhase90WDF({ profile: 'paper_reference', sampleRate: 48000 });

  assert.equal(wdf.prepareChecked(0), WdfStatusCode.ERR_INVALID_SAMPLE_RATE);
  assert.equal(wdf.prepareChecked(-44100), WdfStatusCode.ERR_INVALID_SAMPLE_RATE);
  assert.equal(wdf.prepareChecked(Number.NaN), WdfStatusCode.ERR_INVALID_SAMPLE_RATE);
  assert.equal(wdf.prepareChecked(96000), WdfStatusCode.OK);
  assert.equal(wdf.fs, 96000);

  assert.equal(wdf.setParameterChecked(999, 1.0), WdfStatusCode.ERR_INVALID_PARAM_ID);
  assert.equal(wdf.setParameterChecked(0, -1.0), WdfStatusCode.ERR_INVALID_PARAM_VALUE);
  assert.equal(wdf.setParameterChecked(0, Number.POSITIVE_INFINITY), WdfStatusCode.ERR_INVALID_PARAM_VALUE);
  assert.equal(wdf.setParameterChecked(12, 2.5), WdfStatusCode.ERR_INVALID_PARAM_VALUE);
  assert.equal(wdf.setParameterChecked(0, 3.25), WdfStatusCode.OK);
  assert.equal(wdf.getParameter(0), 3.25);

  const in64 = new Float64Array(64);
  const out64Short = new Float64Array(32);
  const out64 = new Float64Array(64);
  assert.equal(wdf.processBlockF64Checked(in64, out64Short), WdfStatusCode.ERR_BUFFER_LENGTH_MISMATCH);
  assert.equal(wdf.processBlockF64Checked(in64, out64), WdfStatusCode.OK);

  const in32 = new Float32Array(64);
  const out32Short = new Float32Array(16);
  const out32 = new Float32Array(64);
  assert.equal(wdf.processBlockF32Checked(in32, out32Short), WdfStatusCode.ERR_BUFFER_LENGTH_MISMATCH);
  assert.equal(wdf.processBlockF32Checked(in32, out32), WdfStatusCode.OK);
});

test('M4.2 Native C++17 core compiles cleanly with -fno-exceptions -fno-rtti and passes self-test', (t) => {
  let hasGpp = false;
  try {
    execSync('which g++', { stdio: 'ignore' });
    hasGpp = true;
  } catch {
    hasGpp = false;
  }
  if (!hasGpp) {
    t.skip('g++ is not installed in this environment');
    return;
  }

  mkdirSync('native/build', { recursive: true });
  const binPath = 'native/build/wdf_phase90_unit_test';
  execSync(
    `g++ -std=c++17 -O3 -ffp-contract=off -fno-exceptions -fno-rtti -Wall -Wextra -Werror native/cpp/wdf_phase90_cli.cpp -o ${binPath}`,
    { stdio: 'pipe' }
  );
  const out = JSON.parse(execSync(`${binPath} --self-test`).toString().trim()) as {
    selfTest: string;
    sizeofBytes: number;
    goldenVectorsPassed: number;
  };
  assert.equal(out.selfTest, 'pass');
  assert.equal(out.goldenVectorsPassed, 8);
  assert.ok(out.sizeofBytes > 0 && out.sizeofBytes <= 2048);
});
