export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function sigmoid(z: number): number {
  if (z >= 0) {
    const ez = Math.exp(-z);
    return 1 / (1 + ez);
  }
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

export function logit(p: number): number {
  const c = clamp(p, 1e-6, 1 - 1e-6);
  return Math.log(c / (1 - c));
}

export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

export function stdDev(values: number[]): number {
  if (values.length <= 1) return 1;
  const m = mean(values);
  const variance = values.reduce((acc, v) => acc + (v - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(Math.max(variance, 1e-6));
}

export function normalCdf(x: number): number {
  // Abramowitz & Stegun 7.1.26 erf approximation
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-absX * absX);
  return 0.5 * (1 + sign * y);
}

export function poissonPmf(k: number, lambda: number): number {
  if (k < 0 || lambda <= 0) return k === 0 ? 1 : 0;
  let logFact = 0;
  for (let i = 2; i <= k; i++) {
    logFact += Math.log(i);
  }
  return Math.exp(k * Math.log(lambda) - lambda - logFact);
}

export interface TrainedLogisticModel {
  weights: number[];
  bias: number;
  means: number[];
  stds: number[];
  predictProb: (x: number[]) => number;
  standardize: (x: number[]) => number[];
}

export function fitLogisticRegressionGD(
  X: number[][],
  y: number[],
  l2 = 0.08,
  learningRate = 0.12,
  epochs = 350
): TrainedLogisticModel {
  const n = X.length;
  const d = X[0]?.length ?? 0;
  if (n === 0 || d === 0) {
    return {
      weights: new Array(d).fill(0),
      bias: 0,
      means: new Array(d).fill(0),
      stds: new Array(d).fill(1),
      predictProb: () => 0.5,
      standardize: (x) => x,
    };
  }

  const means: number[] = [];
  const stds: number[] = [];
  for (let j = 0; j < d; j++) {
    const col = X.map((row) => row[j]);
    means.push(mean(col));
    const s = stdDev(col);
    stds.push(s > 1e-6 ? s : 1);
  }

  const standardize = (row: number[]) => row.map((v, j) => (v - means[j]) / stds[j]);
  const Z = X.map(standardize);

  const weights = new Array(d).fill(0);
  let bias = 0;

  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradW = new Array(d).fill(0);
    let gradB = 0;

    for (let i = 0; i < n; i++) {
      let z = bias;
      for (let j = 0; j < d; j++) {
        z += weights[j] * Z[i][j];
      }
      const p = sigmoid(z);
      const err = p - y[i];
      gradB += err;
      for (let j = 0; j < d; j++) {
        gradW[j] += err * Z[i][j];
      }
    }

    bias -= learningRate * (gradB / n);
    for (let j = 0; j < d; j++) {
      const reg = (l2 / n) * weights[j];
      weights[j] -= learningRate * (gradW[j] / n + reg);
    }
  }

  return {
    weights,
    bias,
    means,
    stds,
    standardize,
    predictProb: (x: number[]) => {
      const zRow = standardize(x);
      let z = bias;
      for (let j = 0; j < d; j++) {
        z += weights[j] * zRow[j];
      }
      return clamp(sigmoid(z), 0.02, 0.98);
    },
  };
}

export interface TrainedRidgeModel {
  weights: number[];
  bias: number;
  means: number[];
  stds: number[];
  residualStd: number;
  predict: (x: number[]) => number;
  standardize: (x: number[]) => number[];
}

function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let maxRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[maxRow][col])) {
        maxRow = row;
      }
    }
    const tmp = M[col];
    M[col] = M[maxRow];
    M[maxRow] = tmp;

    const pivot = Math.abs(M[col][col]) < 1e-10 ? 1e-10 : M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

export function fitRidgeRegression(
  X: number[][],
  y: number[],
  l2 = 2.5,
  defaultStd = 1.0
): TrainedRidgeModel {
  const n = X.length;
  const d = X[0]?.length ?? 0;
  if (n === 0 || d === 0) {
    return {
      weights: new Array(d).fill(0),
      bias: mean(y),
      means: new Array(d).fill(0),
      stds: new Array(d).fill(1),
      residualStd: defaultStd,
      predict: () => mean(y),
      standardize: (x) => x,
    };
  }

  const means: number[] = [];
  const stds: number[] = [];
  for (let j = 0; j < d; j++) {
    const col = X.map((row) => row[j]);
    means.push(mean(col));
    const s = stdDev(col);
    stds.push(s > 1e-6 ? s : 1);
  }

  const standardize = (row: number[]) => row.map((v, j) => (v - means[j]) / stds[j]);
  const Z = X.map(standardize);
  const yMean = mean(y);

  // Build (Z^T Z + l2 * I) w = Z^T (y - yMean)
  const XtX: number[][] = Array.from({ length: d }, () => new Array(d).fill(0));
  const Xty: number[] = new Array(d).fill(0);

  for (let i = 0; i < n; i++) {
    const yi = y[i] - yMean;
    for (let j = 0; j < d; j++) {
      Xty[j] += Z[i][j] * yi;
      for (let k = 0; k < d; k++) {
        XtX[j][k] += Z[i][j] * Z[i][k];
      }
    }
  }

  for (let j = 0; j < d; j++) {
    XtX[j][j] += l2;
  }

  const weights = solveLinearSystem(XtX, Xty);

  const residuals: number[] = [];
  for (let i = 0; i < n; i++) {
    let pred = yMean;
    for (let j = 0; j < d; j++) {
      pred += weights[j] * Z[i][j];
    }
    residuals.push(y[i] - pred);
  }
  const residualStd = Math.max(defaultStd * 0.5, stdDev(residuals));

  return {
    weights,
    bias: yMean,
    means,
    stds,
    residualStd,
    standardize,
    predict: (x: number[]) => {
      const zRow = standardize(x);
      let pred = yMean;
      for (let j = 0; j < d; j++) {
        pred += weights[j] * zRow[j];
      }
      return pred;
    },
  };
}

export function fitTemperaturePlattScaling(rawProbs: number[], outcomes: number[]): number {
  if (rawProbs.length < 10) return 1.0;

  let bestT = 1.0;
  let bestLoss = Infinity;

  for (let t = 0.65; t <= 1.85; t += 0.05) {
    let loss = 0;
    for (let i = 0; i < rawProbs.length; i++) {
      const pCal = clamp(sigmoid(logit(rawProbs[i]) / t), 1e-6, 1 - 1e-6);
      const y = outcomes[i];
      loss -= y * Math.log(pCal) + (1 - y) * Math.log(1 - pCal);
    }
    loss /= rawProbs.length;
    if (loss < bestLoss) {
      bestLoss = loss;
      bestT = Number(t.toFixed(2));
    }
  }

  return bestT;
}

export function applyTemperatureScaling(prob: number, temperature: number): number {
  return clamp(sigmoid(logit(prob) / temperature), 0.02, 0.98);
}
