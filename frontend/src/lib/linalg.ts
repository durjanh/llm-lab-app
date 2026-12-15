/* Small dense linear algebra for the pages that fit models in the browser (the hands-free pointer's calibration, the
   brain-controlled arm's decoders): exact solves and ridge regression, for systems of a few hundred unknowns. */

/** Solves A X = B for X (A square, B with one column per right-hand side), by Gauss-Jordan elimination with partial
    pivoting. A near-singular pivot is treated as tiny rather than zero, so the answer is large, not NaN. */
export function solve(A: number[][], B: number[][]): number[][] {
  const n = A.length;
  const cols = B[0].length;
  const M = A.map((row, i) => [...row, ...B[i]]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[pivot][c])) pivot = r;
    [M[c], M[pivot]] = [M[pivot], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      if (f) for (let k = c; k < n + cols; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row.slice(n).map((v) => v / (M[i][i] || 1e-12)));
}

/** Ridge regression: the weights W (one row per feature, one column per output) minimising |X W − Y|² + λ|W|². The
    columns listed in `free` (an intercept, say) are not shrunk. X'X is symmetric, so only half of it is summed. */
export function ridgeFit(X: number[][], Y: number[][], lambda: number, free: number[] = []): number[][] {
  const p = X[0].length;
  const outs = Y[0].length;
  const XtX = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const XtY = Array.from({ length: p }, () => new Array<number>(outs).fill(0));
  X.forEach((x, t) => {
    for (let i = 0; i < p; i++) {
      const xi = x[i];
      if (!xi) continue;
      for (let j = i; j < p; j++) XtX[i][j] += xi * x[j];
      for (let k = 0; k < outs; k++) XtY[i][k] += xi * Y[t][k];
    }
  });
  for (let i = 0; i < p; i++) {
    for (let j = 0; j < i; j++) XtX[i][j] = XtX[j][i];
    if (!free.includes(i)) XtX[i][i] += lambda;
  }
  return solve(XtX, XtY);
}
