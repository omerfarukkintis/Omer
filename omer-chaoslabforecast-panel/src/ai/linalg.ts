export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Solves Ax = b for a dense n x n matrix stored row-major in a flat Float64Array,
 * using Gaussian elimination with partial pivoting.
 */
export function solveLinearSystem(aFlat: Float64Array, bVec: Float64Array, n: number): Float64Array {
  const A = new Float64Array(aFlat);
  const b = new Float64Array(bVec);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotVal = Math.abs(A[col * n + col]);
    for (let row = col + 1; row < n; row++) {
      const candidate = Math.abs(A[row * n + col]);
      if (candidate > pivotVal) {
        pivotVal = candidate;
        pivotRow = row;
      }
    }

    if (pivotVal < 1e-12) {
      A[col * n + col] = 1e-12;
      continue;
    }

    if (pivotRow !== col) {
      for (let k = col; k < n; k++) {
        const tmp = A[col * n + k];
        A[col * n + k] = A[pivotRow * n + k];
        A[pivotRow * n + k] = tmp;
      }
      const tmpB = b[col];
      b[col] = b[pivotRow];
      b[pivotRow] = tmpB;
    }

    const diag = A[col * n + col];
    for (let row = col + 1; row < n; row++) {
      const factor = A[row * n + col] / diag;
      if (factor === 0) {
        continue;
      }
      for (let k = col + 1; k < n; k++) {
        A[row * n + k] -= factor * A[col * n + k];
      }
      b[row] -= factor * b[col];
    }
  }

  const x = new Float64Array(n);
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row];
    for (let k = row + 1; k < n; k++) {
      sum -= A[row * n + k] * x[k];
    }
    const diag = A[row * n + row];
    x[row] = Math.abs(diag) > 1e-12 ? sum / diag : 0;
  }
  return x;
}

/**
 * Fits Tikhonov-regularized weights w = (X^T X + lambda I)^(-1) X^T y.
 * Column 0 is left unregularized when it represents an intercept term.
 */
export function fitRidgeRegression(
  rows: Float64Array[],
  targets: number[],
  lambda: number,
  skipFirstRegularization = true
): Float64Array {
  const m = rows.length;
  if (m === 0) {
    return new Float64Array(0);
  }
  const d = rows[0].length;
  const xtx = new Float64Array(d * d);
  const xty = new Float64Array(d);

  for (let r = 0; r < m; r++) {
    const row = rows[r];
    const y = targets[r];
    for (let i = 0; i < d; i++) {
      const xi = row[i];
      if (xi === 0) {
        continue;
      }
      xty[i] += xi * y;
      const base = i * d;
      for (let j = i; j < d; j++) {
        xtx[base + j] += xi * row[j];
      }
    }
  }

  for (let i = 0; i < d; i++) {
    for (let j = 0; j < i; j++) {
      xtx[i * d + j] = xtx[j * d + i];
    }
    if (!skipFirstRegularization || i > 0) {
      xtx[i * d + i] += Math.max(1e-8, lambda);
    } else {
      xtx[i * d + i] += 1e-8;
    }
  }

  return solveLinearSystem(xtx, xty, d);
}

/**
 * Estimates the largest singular/eigenvalue magnitude via power iteration so the
 * recurrent weight matrix can be scaled to an exact spectral radius.
 */
export function estimateSpectralRadius(wFlat: Float64Array, n: number, iterations = 30): number {
  let v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    v[i] = ((i % 2 === 0 ? 1 : -1) * (1 + (i % 5) * 0.13)) / Math.sqrt(n);
  }
  let radius = 0;

  for (let it = 0; it < iterations; it++) {
    const next = new Float64Array(n);
    let normSq = 0;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      const base = i * n;
      for (let j = 0; j < n; j++) {
        sum += wFlat[base + j] * v[j];
      }
      next[i] = sum;
      normSq += sum * sum;
    }
    const norm = Math.sqrt(normSq);
    if (norm < 1e-12) {
      return 0;
    }
    radius = norm;
    for (let i = 0; i < n; i++) {
      v[i] = next[i] / norm;
    }
  }
  return radius;
}
