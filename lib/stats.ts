// Deterministic statistics for the fitted model: seeded PRNG, OLS, logistic regression by IRLS,
// quantiles. No clock, no Math.random: the same snapshot always produces the same numbers.

/** mulberry32: a small seeded PRNG, so bootstrap resamples are the same on every run. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** The median of a non-empty list, taken on a sorted copy so the input order never matters. */
export function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** The t-quantile of an already-sorted list, by the floor-index rule used everywhere in this entry. */
export function quantileSorted(sorted: number[], t: number): number {
  if (sorted.length === 0) return 0;
  return sorted[clamp(Math.floor(t * sorted.length), 0, sorted.length - 1)]!;
}

/** Solve A x = b for a small square system by Gauss-Jordan with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
  const k = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    const tmp = M[c]!;
    M[c] = M[piv]!;
    M[piv] = tmp;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / M[c]![c]!;
      if (f === 0) continue;
      for (let j = c; j <= k; j++) M[r]![j] = M[r]![j]! - f * M[c]![j]!;
    }
  }
  return M.map((row, i) => row[k]! / M[i]![i]!);
}

/** Ordinary least squares: beta for y ~ X beta, by the normal equations with a hair of ridge. */
export function ols(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  const A = Array.from({ length: k }, () => Array<number>(k).fill(0));
  const b = Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    const xi = X[i]!;
    for (let a = 0; a < k; a++) {
      b[a] = b[a]! + xi[a]! * y[i]!;
      for (let c = 0; c < k; c++) A[a]![c] = A[a]![c]! + xi[a]! * xi[c]!;
    }
  }
  for (let a = 0; a < k; a++) A[a]![a] = A[a]![a]! + 1e-9;
  return solve(A, b);
}

/** Logistic regression by iteratively reweighted least squares, a fixed iteration cap, ridge 1e-6. */
export function logitFit(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  let beta = Array<number>(k).fill(0);
  for (let it = 0; it < 50; it++) {
    const g = Array<number>(k).fill(0);
    const H = Array.from({ length: k }, () => Array<number>(k).fill(0));
    for (let i = 0; i < X.length; i++) {
      const xi = X[i]!;
      const pr = sigmoid(dot(beta, xi));
      const w = Math.max(1e-9, pr * (1 - pr));
      for (let a = 0; a < k; a++) {
        g[a] = g[a]! + xi[a]! * (y[i]! - pr);
        for (let c = 0; c < k; c++) H[a]![c] = H[a]![c]! + xi[a]! * xi[c]! * w;
      }
    }
    for (let a = 0; a < k; a++) H[a]![a] = H[a]![a]! + 1e-6;
    const d = solve(H, g);
    let mx = 0;
    for (let a = 0; a < k; a++) {
      beta[a] = beta[a]! + d[a]!;
      mx = Math.max(mx, Math.abs(d[a]!));
    }
    if (mx < 1e-10) break;
  }
  return beta;
}

/** Invert a small square matrix by Gauss-Jordan with partial pivoting. */
export function invert(A: number[][]): number[][] {
  const k = A.length;
  const M = A.map((row, i) => [...row, ...Array.from({ length: k }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    const tmp = M[c]!;
    M[c] = M[piv]!;
    M[piv] = tmp;
    const d = M[c]![c]!;
    for (let j = 0; j < 2 * k; j++) M[c]![j] = M[c]![j]! / d;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = M[r]![c]!;
      if (f === 0) continue;
      for (let j = 0; j < 2 * k; j++) M[r]![j] = M[r]![j]! - f * M[c]![j]!;
    }
  }
  return M.map((row) => row.slice(k));
}

/**
 * Standard errors of a logit fit's coefficients: square roots of the diagonal of the inverse
 * information matrix X'WX at the fitted beta, W the fitted Bernoulli variances, carrying the
 * same 1e-6 ridge the fit itself carries — so the errors belong to the fit that was actually run.
 */
export function logitSE(X: number[][], beta: number[]): number[] {
  const k = beta.length;
  const H = Array.from({ length: k }, () => Array<number>(k).fill(0));
  for (let i = 0; i < X.length; i++) {
    const xi = X[i]!;
    const pr = sigmoid(dot(beta, xi));
    const w = Math.max(1e-9, pr * (1 - pr));
    for (let a = 0; a < k; a++) {
      for (let c = 0; c < k; c++) H[a]![c] = H[a]![c]! + xi[a]! * xi[c]! * w;
    }
  }
  for (let a = 0; a < k; a++) H[a]![a] = H[a]![a]! + 1e-6;
  const inv = invert(H);
  return inv.map((row, i) => Math.sqrt(Math.max(0, row[i]!)));
}

/** The complementary log-log mean at z: 1 − exp(−exp(z)), argument clamped like sigmoid's. */
export function cloglogMu(z: number): number {
  return 1 - Math.exp(-Math.exp(clamp(z, -30, 30)));
}

/** dμ/dz of the clog-log mean: (1 − μ) · exp(z) on the clamped argument. */
function cloglogDmu(z: number, mu: number): number {
  return (1 - mu) * Math.exp(clamp(z, -30, 30));
}

/** Weighted least squares by the normal equations, with the same hair of ridge ols carries. */
function wlsSolve(X: number[][], y: number[], w: number[]): number[] {
  const k = X[0]!.length;
  const A = Array.from({ length: k }, () => Array<number>(k).fill(0));
  const b = Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    const xi = X[i]!;
    for (let a = 0; a < k; a++) {
      b[a] = b[a]! + w[i]! * xi[a]! * y[i]!;
      for (let c = 0; c < k; c++) A[a]![c] = A[a]![c]! + w[i]! * xi[a]! * xi[c]!;
    }
  }
  for (let a = 0; a < k; a++) A[a]![a] = A[a]![a]! + 1e-6;
  return solve(A, b);
}

/**
 * Complementary log-log regression by Fisher scoring: each pass is a weighted least squares
 * on the working response z + (y − μ)/μ′, with weights μ′² / (μ(1 − μ)) — the link's expected
 * information. Same fixed iteration cap and convergence rule as logitFit. The clog-log link
 * is the discrete-hazard form: μ = 1 − exp(−exp(z)) reads z as a log cumulative hazard, so a
 * coefficient on ln exposure is a hazard shape, not a log-odds slope.
 */
export function cloglogFit(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  let beta = Array<number>(k).fill(0);
  for (let it = 0; it < 50; it++) {
    const w: number[] = [];
    const resp: number[] = [];
    for (let i = 0; i < X.length; i++) {
      const z = dot(beta, X[i]!);
      const mu = Math.min(1 - 1e-10, Math.max(1e-10, cloglogMu(z)));
      const d = Math.max(1e-12, cloglogDmu(z, mu));
      w.push((d * d) / (mu * (1 - mu)));
      resp.push(z + (y[i]! - mu) / d);
    }
    const next = wlsSolve(X, resp, w);
    let mx = 0;
    for (let a = 0; a < k; a++) mx = Math.max(mx, Math.abs(next[a]! - beta[a]!));
    beta = next;
    if (mx < 1e-10) break;
  }
  return beta;
}

/**
 * Standard errors of a clog-log fit's coefficients: square roots of the diagonal of the
 * inverse expected-information matrix X'WX at the fitted beta, W the Fisher-scoring weights
 * μ′² / (μ(1 − μ)), carrying the same 1e-6 ridge the fit itself carries — the errors belong
 * to the fit that was actually run, as with logitSE.
 */
export function cloglogSE(X: number[][], beta: number[]): number[] {
  const k = beta.length;
  const H = Array.from({ length: k }, () => Array<number>(k).fill(0));
  for (let i = 0; i < X.length; i++) {
    const xi = X[i]!;
    const z = dot(beta, xi);
    const mu = Math.min(1 - 1e-10, Math.max(1e-10, cloglogMu(z)));
    const d = Math.max(1e-12, cloglogDmu(z, mu));
    const w = (d * d) / (mu * (1 - mu));
    for (let a = 0; a < k; a++) {
      for (let c = 0; c < k; c++) H[a]![c] = H[a]![c]! + xi[a]! * xi[c]! * w;
    }
  }
  for (let a = 0; a < k; a++) H[a]![a] = H[a]![a]! + 1e-6;
  const inv = invert(H);
  return inv.map((row, i) => Math.sqrt(Math.max(0, row[i]!)));
}

/** The dot product of a coefficient vector and a feature vector. */
export function dot(beta: number[], x: number[]): number {
  return x.reduce((s, v, i) => s + v * beta[i]!, 0);
}

/** The logistic function, with the argument clamped so exp never overflows. */
export function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-clamp(z, -30, 30)));
}

/** FNV-1a, 32-bit, over a string's UTF-16 code units: the board's seal, identical in any JS engine. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
