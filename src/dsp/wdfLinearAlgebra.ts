/**
 * Pure Float64 Linear Algebra & Numerical Conditioning Utilities for WDF Core.
 *
 * Design rules (M1.6 & M1.9):
 * - Zero DOM, React, or Web Audio dependencies.
 * - No silent identity/1 fallbacks on singular or ill-conditioned matrices: throws explicit Error.
 * - Provides explicit-norm condition number, residual, and direct-inversion helpers for
 *   offline numerical stability verification without adding overhead to the real-time loop.
 */

export const SINGULARITY_EPS = 1e-18;

export function invertMatrix2x2(A: readonly (readonly number[])[]): number[][] {
  const a00 = A[0][0];
  const a01 = A[0][1];
  const a10 = A[1][0];
  const a11 = A[1][1];
  const det = a00 * a11 - a01 * a10;

  if (!Number.isFinite(det) || Math.abs(det) < SINGULARITY_EPS) {
    throw new Error(`WDF 2x2 matrix inversion failed: singular or non-finite determinant (${det}).`);
  }

  const invDet = 1.0 / det;
  return [
    [a11 * invDet, -a01 * invDet],
    [-a10 * invDet, a00 * invDet],
  ];
}

export function invertMatrix3x3(A: readonly (readonly number[])[]): number[][] {
  const a = A[0][0], b = A[0][1], c = A[0][2];
  const d = A[1][0], e = A[1][1], f = A[1][2];
  const g = A[2][0], h = A[2][1], i = A[2][2];

  const c00 = e * i - f * h;
  const c01 = -(d * i - f * g);
  const c02 = d * h - e * g;
  const det = a * c00 + b * c01 + c * c02;

  if (!Number.isFinite(det) || Math.abs(det) < SINGULARITY_EPS) {
    throw new Error(`WDF 3x3 matrix inversion failed: singular or non-finite determinant (${det}).`);
  }

  const invDet = 1.0 / det;
  return [
    [c00 * invDet, (c * h - b * i) * invDet, (b * f - c * e) * invDet],
    [c01 * invDet, (a * i - c * g) * invDet, (c * d - a * f) * invDet],
    [c02 * invDet, (b * g - a * h) * invDet, (a * e - b * d) * invDet],
  ];
}

/**
 * Gauss-Jordan 4x4 matrix inversion with partial pivoting.
 * Throws explicitly if any pivot is below SINGULARITY_EPS or non-finite.
 */
export function invertMatrix4x4(A: readonly (readonly number[])[]): number[][] {
  const n = 4;
  const aug: number[][] = [
    [A[0][0], A[0][1], A[0][2], A[0][3], 1, 0, 0, 0],
    [A[1][0], A[1][1], A[1][2], A[1][3], 0, 1, 0, 0],
    [A[2][0], A[2][1], A[2][2], A[2][3], 0, 0, 1, 0],
    [A[3][0], A[3][1], A[3][2], A[3][3], 0, 0, 0, 1],
  ];

  for (let i = 0; i < n; i++) {
    let maxRow = i;
    let maxVal = Math.abs(aug[i][i]);
    for (let k = i + 1; k < n; k++) {
      const candidate = Math.abs(aug[k][i]);
      if (candidate > maxVal) {
        maxVal = candidate;
        maxRow = k;
      }
    }
    if (!Number.isFinite(maxVal) || maxVal < SINGULARITY_EPS) {
      throw new Error(`WDF 4x4 matrix inversion failed at column ${i}: singular pivot (${maxVal}).`);
    }
    if (maxRow !== i) {
      const tmp = aug[i];
      aug[i] = aug[maxRow];
      aug[maxRow] = tmp;
    }

    const pivot = aug[i][i];
    const invPivot = 1.0 / pivot;
    for (let j = 0; j < 2 * n; j++) {
      aug[i][j] *= invPivot;
    }

    for (let k = 0; k < n; k++) {
      if (k !== i) {
        const factor = aug[k][i];
        if (factor !== 0) {
          for (let j = 0; j < 2 * n; j++) {
            aug[k][j] -= factor * aug[i][j];
          }
        }
      }
    }
  }

  return [
    [aug[0][4], aug[0][5], aug[0][6], aug[0][7]],
    [aug[1][4], aug[1][5], aug[1][6], aug[1][7]],
    [aug[2][4], aug[2][5], aug[2][6], aug[2][7]],
    [aug[3][4], aug[3][5], aug[3][6], aug[3][7]],
  ];
}

export function matMul(A: readonly (readonly number[])[], B: readonly (readonly number[])[]): number[][] {
  const rows = A.length;
  const inner = B.length;
  const cols = B[0].length;
  const C: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const row = new Array<number>(cols).fill(0);
    for (let c = 0; c < cols; c++) {
      let s = 0;
      for (let k = 0; k < inner; k++) {
        s += A[r][k] * B[k][c];
      }
      row[c] = s;
    }
    C.push(row);
  }
  return C;
}

export function matrixOneNorm(A: readonly (readonly number[])[]): number {
  const rows = A.length;
  const cols = A[0].length;
  let maxColSum = 0;
  for (let c = 0; c < cols; c++) {
    let colSum = 0;
    for (let r = 0; r < rows; r++) {
      colSum += Math.abs(A[r][c]);
    }
    if (colSum > maxColSum) maxColSum = colSum;
  }
  return maxColSum;
}

export function matrixInfNorm(A: readonly (readonly number[])[]): number {
  const rows = A.length;
  const cols = A[0].length;
  let maxRowSum = 0;
  for (let r = 0; r < rows; r++) {
    let rowSum = 0;
    for (let c = 0; c < cols; c++) {
      rowSum += Math.abs(A[r][c]);
    }
    if (rowSum > maxRowSum) maxRowSum = rowSum;
  }
  return maxRowSum;
}

export function matrixFrobeniusNorm(A: readonly (readonly number[])[]): number {
  let sumSq = 0;
  for (let r = 0; r < A.length; r++) {
    for (let c = 0; c < A[r].length; c++) {
      sumSq += A[r][c] * A[r][c];
    }
  }
  return Math.sqrt(sumSq);
}

/**
 * Exact eigenvalues of a small symmetric matrix via cyclic Jacobi rotations.
 * Used to compute exact spectral 2-norm condition number kappa_2(A) = sqrt(lam_max(A^T A) / lam_min(A^T A)).
 */
function symmetricEigenvaluesJacobi(S: readonly (readonly number[])[]): number[] {
  const n = S.length;
  const M = S.map((r) => [...r]);
  for (let iter = 0; iter < 100; iter++) {
    let p = 0;
    let q = 1;
    let maxOff = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const val = Math.abs(M[i][j]);
        if (val > maxOff) {
          maxOff = val;
          p = i;
          q = j;
        }
      }
    }
    if (maxOff < 1e-15) break;

    const app = M[p][p];
    const aqq = M[q][q];
    const apq = M[p][q];
    const tau = (aqq - app) / (2 * apq);
    const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;

    for (let k = 0; k < n; k++) {
      if (k !== p && k !== q) {
        const mkp = M[k][p];
        const mkq = M[k][q];
        M[k][p] = c * mkp - s * mkq;
        M[p][k] = M[k][p];
        M[k][q] = s * mkp + c * mkq;
        M[q][k] = M[k][q];
      }
    }
    M[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    M[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    M[p][q] = 0;
    M[q][p] = 0;
  }
  const eigs: number[] = [];
  for (let i = 0; i < n; i++) eigs.push(M[i][i]);
  return eigs.sort((a, b) => a - b);
}

export function matrixSpectralNorm2(A: readonly (readonly number[])[]): number {
  const n = A.length;
  const AtA: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let k = 0; k < n; k++) sum += A[k][i] * A[k][j];
      AtA[i][j] = sum;
    }
  }
  const eigs = symmetricEigenvaluesJacobi(AtA);
  const maxEig = Math.max(0, eigs[eigs.length - 1]);
  return Math.sqrt(maxEig);
}

export interface MatrixConditionMetrics {
  norm1: number;
  normInf: number;
  norm2: number;
  cond1: number;
  condInf: number;
  cond2: number;
  inversionResidualInf: number; // ||A * A^-1 - I||_inf
  inversionResidualFrob: number; // ||A * A^-1 - I||_F
}

export function computeMatrixConditionMetrics(
  A: readonly (readonly number[])[],
  Ainv: readonly (readonly number[])[]
): MatrixConditionMetrics {
  const n = A.length;
  const prod = matMul(A, Ainv);
  const diff: number[][] = [];
  for (let r = 0; r < n; r++) {
    const row: number[] = [];
    for (let c = 0; c < n; c++) {
      row.push(prod[r][c] - (r === c ? 1 : 0));
    }
    diff.push(row);
  }

  const norm1 = matrixOneNorm(A);
  const normInf = matrixInfNorm(A);
  const norm2 = matrixSpectralNorm2(A);
  const invNorm1 = matrixOneNorm(Ainv);
  const invNormInf = matrixInfNorm(Ainv);
  const invNorm2 = matrixSpectralNorm2(Ainv);

  return {
    norm1,
    normInf,
    norm2,
    cond1: norm1 * invNorm1,
    condInf: normInf * invNormInf,
    cond2: norm2 * invNorm2,
    inversionResidualInf: matrixInfNorm(diff),
    inversionResidualFrob: matrixFrobeniusNorm(diff),
  };
}
