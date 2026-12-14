// Pure TypeScript Machine Learning algorithms for real server-side training,
// serialization, and deterministic inference.
// Supports Ridge Regression (baseline), CART Regression Tree, Random Forest,
// Gradient Boosted Trees, and portable Scikit-learn JSON model artifacts.

export interface RegressionMetrics {
  mae: number;
  rmse: number;
  r2: number;
  mape: number;
  residualStd: number;
}

export function computeRegressionMetrics(yTrue: number[], yPred: number[]): RegressionMetrics {
  const n = yTrue.length;
  if (n === 0) {
    return { mae: 0, rmse: 0, r2: 0, mape: 0, residualStd: 0 };
  }

  let absErrSum = 0;
  let sqErrSum = 0;
  let apeSum = 0;
  let apeCount = 0;
  let meanY = 0;
  for (let i = 0; i < n; i++) {
    meanY += yTrue[i];
  }
  meanY /= n;

  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const err = yTrue[i] - yPred[i];
    absErrSum += Math.abs(err);
    sqErrSum += err * err;
    if (Math.abs(yTrue[i]) > 1e-6) {
      apeSum += Math.abs(err / yTrue[i]);
      apeCount += 1;
    }
    const diffMean = yTrue[i] - meanY;
    ssTot += diffMean * diffMean;
  }

  const mae = absErrSum / n;
  const rmse = Math.sqrt(sqErrSum / n);
  const r2 = ssTot > 1e-9 ? 1 - sqErrSum / ssTot : 0;
  const mape = apeCount > 0 ? (apeSum / apeCount) * 100 : 0;
  const residualStd = Math.sqrt(sqErrSum / Math.max(1, n - 1));

  return {
    mae: Number(mae.toFixed(3)),
    rmse: Number(rmse.toFixed(3)),
    r2: Number(r2.toFixed(4)),
    mape: Number(mape.toFixed(2)),
    residualStd: Number(residualStd.toFixed(3)),
  };
}

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Serialized Portable Model Types (TS & Scikit-learn compatible) ----------

export interface TreeNode {
  isLeaf: boolean;
  value: number;
  featureIndex?: number;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
}

export interface SerializedRidgeModel {
  algorithm: 'ridge';
  alpha: number;
  intercept: number;
  weights: number[];
  means: number[];
  stds: number[];
}

export interface SerializedRandomForestModel {
  algorithm: 'random_forest';
  trees: TreeNode[];
}

export interface SerializedGradientBoostingModel {
  algorithm: 'gradient_boosting';
  initPrediction: number;
  learningRate: number;
  trees: TreeNode[];
}

export type SerializedRegressor =
  | SerializedRidgeModel
  | SerializedRandomForestModel
  | SerializedGradientBoostingModel;

export interface RegressorPredictor {
  predictOne(x: number[]): number;
  predict(X: number[][]): number[];
  serialize(): SerializedRegressor;
}

// ---------- 1. Baseline Ridge Linear Regression ----------

export class RidgeRegressor implements RegressorPredictor {
  private weights: number[] = [];
  private intercept = 0;
  private means: number[] = [];
  private stds: number[] = [];
  private alpha: number;

  constructor(alpha = 1.0) {
    this.alpha = alpha;
  }

  static fromSerialized(data: SerializedRidgeModel): RidgeRegressor {
    const model = new RidgeRegressor(data.alpha ?? 1.0);
    model.intercept = Number(data.intercept);
    model.weights = data.weights.map(Number);
    model.means = data.means.map(Number);
    model.stds = data.stds.map((v) => (Math.abs(Number(v)) > 1e-8 ? Number(v) : 1));
    return model;
  }

  serialize(): SerializedRidgeModel {
    return {
      algorithm: 'ridge',
      alpha: this.alpha,
      intercept: this.intercept,
      weights: this.weights.slice(),
      means: this.means.slice(),
      stds: this.stds.slice(),
    };
  }

  fit(X: number[][], y: number[]): void {
    const n = X.length;
    if (n === 0) return;
    const d = X[0].length;

    // Standardize features for numerical stability
    this.means = new Array(d).fill(0);
    this.stds = new Array(d).fill(1);
    for (let j = 0; j < d; j++) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += X[i][j];
      this.means[j] = sum / n;

      let sq = 0;
      for (let i = 0; i < n; i++) {
        const diff = X[i][j] - this.means[j];
        sq += diff * diff;
      }
      const std = Math.sqrt(sq / n);
      this.stds[j] = std > 1e-8 ? std : 1;
    }

    let meanY = 0;
    for (let i = 0; i < n; i++) meanY += y[i];
    meanY /= n;
    this.intercept = meanY;

    // Build (X^T X + alpha * I) and X^T (y - meanY)
    const A: number[][] = Array.from({ length: d }, () => new Array(d).fill(0));
    const b: number[] = new Array(d).fill(0);

    for (let i = 0; i < n; i++) {
      const z = new Array(d);
      for (let j = 0; j < d; j++) {
        z[j] = (X[i][j] - this.means[j]) / this.stds[j];
      }
      const yc = y[i] - meanY;
      for (let j = 0; j < d; j++) {
        b[j] += z[j] * yc;
        for (let k = j; k < d; k++) {
          A[j][k] += z[j] * z[k];
        }
      }
    }

    for (let j = 0; j < d; j++) {
      A[j][j] += this.alpha;
      for (let k = 0; k < j; k++) {
        A[j][k] = A[k][j];
      }
    }

    this.weights = solveLinearSystem(A, b);
  }

  predictOne(x: number[]): number {
    if (this.weights.length === 0) return this.intercept;
    let sum = this.intercept;
    for (let j = 0; j < this.weights.length; j++) {
      sum += ((x[j] - this.means[j]) / this.stds[j]) * this.weights[j];
    }
    return sum;
  }

  predict(X: number[][]): number[] {
    return X.map((row) => this.predictOne(row));
  }
}

function solveLinearSystem(AInput: number[][], bInput: number[]): number[] {
  const n = bInput.length;
  const A = AInput.map((row) => row.slice());
  const b = bInput.slice();

  for (let col = 0; col < n; col++) {
    let maxRow = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(A[row][col]);
      if (val > maxVal) {
        maxVal = val;
        maxRow = row;
      }
    }

    if (maxRow !== col) {
      const tmpRow = A[col];
      A[col] = A[maxRow];
      A[maxRow] = tmpRow;
      const tmpB = b[col];
      b[col] = b[maxRow];
      b[maxRow] = tmpB;
    }

    const pivot = A[col][col];
    if (Math.abs(pivot) < 1e-12) continue;

    for (let row = col + 1; row < n; row++) {
      const factor = A[row][col] / pivot;
      for (let k = col; k < n; k++) {
        A[row][k] -= factor * A[col][k];
      }
      b[row] -= factor * b[col];
    }
  }

  const x = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row];
    for (let k = row + 1; k < n; k++) {
      sum -= A[row][k] * x[k];
    }
    x[row] = Math.abs(A[row][row]) > 1e-12 ? sum / A[row][row] : 0;
  }
  return x;
}

// ---------- 2. CART Regression Tree ----------

export class CARTRegressionTree {
  private root: TreeNode | null = null;
  private maxDepth: number;
  private minSamplesLeaf: number;
  private maxFeatures: number | null;
  private rng: () => number;

  constructor(options: {
    maxDepth?: number;
    minSamplesLeaf?: number;
    maxFeatures?: number | null;
    seed?: number;
  } = {}) {
    this.maxDepth = options.maxDepth ?? 6;
    this.minSamplesLeaf = options.minSamplesLeaf ?? 5;
    this.maxFeatures = options.maxFeatures ?? null;
    this.rng = createSeededRng(options.seed ?? 42);
  }

  static fromRoot(root: TreeNode): CARTRegressionTree {
    const tree = new CARTRegressionTree();
    tree.root = root;
    return tree;
  }

  getRoot(): TreeNode {
    return this.root ?? { isLeaf: true, value: 0 };
  }

  fit(X: number[][], y: number[], sampleIndices?: number[]): void {
    const indices = sampleIndices ?? Array.from({ length: X.length }, (_, i) => i);
    this.root = this.buildNode(X, y, indices, 0);
  }

  private buildNode(X: number[][], y: number[], indices: number[], depth: number): TreeNode {
    const n = indices.length;
    let sumY = 0;
    for (let i = 0; i < n; i++) sumY += y[indices[i]];
    const mean = n > 0 ? sumY / n : 0;

    if (depth >= this.maxDepth || n < this.minSamplesLeaf * 2) {
      return { isLeaf: true, value: mean };
    }

    let totalVar = 0;
    for (let i = 0; i < n; i++) {
      const diff = y[indices[i]] - mean;
      totalVar += diff * diff;
    }
    if (totalVar < 1e-6) {
      return { isLeaf: true, value: mean };
    }

    const numFeatures = X[0].length;
    const featureCandidates = this.selectFeatureSubset(numFeatures);

    let bestGain = 0;
    let bestFeature = -1;
    let bestThreshold = 0;

    for (const fIdx of featureCandidates) {
      const values = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        values[i] = X[indices[i]][fIdx];
      }
      values.sort((a, b) => a - b);
      if (values[0] === values[n - 1]) continue;

      const thresholds: number[] = [];
      const steps = Math.min(14, n - 1);
      for (let s = 1; s <= steps; s++) {
        const pos = Math.floor((s * n) / (steps + 1));
        const val = values[pos];
        if (thresholds.length === 0 || val !== thresholds[thresholds.length - 1]) {
          thresholds.push(val);
        }
      }

      for (const thresh of thresholds) {
        let leftCount = 0;
        let leftSum = 0;
        let leftSq = 0;
        let rightCount = 0;
        let rightSum = 0;
        let rightSq = 0;

        for (let i = 0; i < n; i++) {
          const idx = indices[i];
          const yi = y[idx];
          if (X[idx][fIdx] <= thresh) {
            leftCount++;
            leftSum += yi;
            leftSq += yi * yi;
          } else {
            rightCount++;
            rightSum += yi;
            rightSq += yi * yi;
          }
        }

        if (leftCount < this.minSamplesLeaf || rightCount < this.minSamplesLeaf) continue;

        const leftVar = leftSq - (leftSum * leftSum) / leftCount;
        const rightVar = rightSq - (rightSum * rightSum) / rightCount;
        const gain = totalVar - (leftVar + rightVar);

        if (gain > bestGain) {
          bestGain = gain;
          bestFeature = fIdx;
          bestThreshold = thresh;
        }
      }
    }

    if (bestFeature === -1 || bestGain <= 1e-6) {
      return { isLeaf: true, value: mean };
    }

    const leftIndices: number[] = [];
    const rightIndices: number[] = [];
    for (let i = 0; i < n; i++) {
      const idx = indices[i];
      if (X[idx][bestFeature] <= bestThreshold) {
        leftIndices.push(idx);
      } else {
        rightIndices.push(idx);
      }
    }

    return {
      isLeaf: false,
      value: mean,
      featureIndex: bestFeature,
      threshold: bestThreshold,
      left: this.buildNode(X, y, leftIndices, depth + 1),
      right: this.buildNode(X, y, rightIndices, depth + 1),
    };
  }

  private selectFeatureSubset(numFeatures: number): number[] {
    const all = Array.from({ length: numFeatures }, (_, i) => i);
    if (!this.maxFeatures || this.maxFeatures >= numFeatures) {
      return all;
    }
    for (let i = 0; i < this.maxFeatures; i++) {
      const swapIdx = i + Math.floor(this.rng() * (numFeatures - i));
      const tmp = all[i];
      all[i] = all[swapIdx];
      all[swapIdx] = tmp;
    }
    return all.slice(0, this.maxFeatures);
  }

  predictOne(x: number[]): number {
    let node = this.root;
    while (node && !node.isLeaf) {
      if (x[node.featureIndex!] <= node.threshold!) {
        node = node.left!;
      } else {
        node = node.right!;
      }
    }
    return node ? node.value : 0;
  }

  predict(X: number[][]): number[] {
    return X.map((row) => this.predictOne(row));
  }
}

// ---------- 3. Random Forest Regressor ----------

export class RandomForestRegressor implements RegressorPredictor {
  private trees: CARTRegressionTree[] = [];
  private nEstimators: number;
  private maxDepth: number;
  private minSamplesLeaf: number;
  private seed: number;

  constructor(options: {
    nEstimators?: number;
    maxDepth?: number;
    minSamplesLeaf?: number;
    seed?: number;
  } = {}) {
    this.nEstimators = options.nEstimators ?? 16;
    this.maxDepth = options.maxDepth ?? 7;
    this.minSamplesLeaf = options.minSamplesLeaf ?? 5;
    this.seed = options.seed ?? 101;
  }

  static fromSerialized(data: SerializedRandomForestModel): RandomForestRegressor {
    const model = new RandomForestRegressor({ nEstimators: data.trees.length });
    model.trees = data.trees.map((root) => CARTRegressionTree.fromRoot(root));
    return model;
  }

  serialize(): SerializedRandomForestModel {
    return {
      algorithm: 'random_forest',
      trees: this.trees.map((t) => t.getRoot()),
    };
  }

  fit(X: number[][], y: number[]): void {
    const n = X.length;
    if (n === 0) return;
    const d = X[0].length;
    const maxFeatures = Math.max(2, Math.round(d * 0.7));
    const rng = createSeededRng(this.seed);

    this.trees = [];
    for (let t = 0; t < this.nEstimators; t++) {
      const bagIndices = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        bagIndices[i] = Math.floor(rng() * n);
      }

      const tree = new CARTRegressionTree({
        maxDepth: this.maxDepth,
        minSamplesLeaf: this.minSamplesLeaf,
        maxFeatures,
        seed: this.seed + t * 37,
      });
      tree.fit(X, y, bagIndices);
      this.trees.push(tree);
    }
  }

  predictOne(x: number[]): number {
    if (this.trees.length === 0) return 0;
    let sum = 0;
    for (let t = 0; t < this.trees.length; t++) {
      sum += this.trees[t].predictOne(x);
    }
    return sum / this.trees.length;
  }

  predict(X: number[][]): number[] {
    return X.map((row) => this.predictOne(row));
  }
}

// ---------- 4. Gradient Boosted Regression Trees (GBRT) ----------

export class GradientBoostingRegressor implements RegressorPredictor {
  private trees: CARTRegressionTree[] = [];
  private initPrediction = 0;
  private nEstimators: number;
  private learningRate: number;
  private maxDepth: number;
  private minSamplesLeaf: number;

  constructor(options: {
    nEstimators?: number;
    learningRate?: number;
    maxDepth?: number;
    minSamplesLeaf?: number;
  } = {}) {
    this.nEstimators = options.nEstimators ?? 32;
    this.learningRate = options.learningRate ?? 0.12;
    this.maxDepth = options.maxDepth ?? 4;
    this.minSamplesLeaf = options.minSamplesLeaf ?? 6;
  }

  static fromSerialized(data: SerializedGradientBoostingModel): GradientBoostingRegressor {
    const model = new GradientBoostingRegressor({
      nEstimators: data.trees.length,
      learningRate: data.learningRate,
    });
    model.initPrediction = Number(data.initPrediction);
    model.trees = data.trees.map((root) => CARTRegressionTree.fromRoot(root));
    return model;
  }

  serialize(): SerializedGradientBoostingModel {
    return {
      algorithm: 'gradient_boosting',
      initPrediction: this.initPrediction,
      learningRate: this.learningRate,
      trees: this.trees.map((t) => t.getRoot()),
    };
  }

  fit(X: number[][], y: number[]): void {
    const n = X.length;
    if (n === 0) return;

    let mean = 0;
    for (let i = 0; i < n; i++) mean += y[i];
    mean /= n;
    this.initPrediction = mean;

    const preds = new Array<number>(n).fill(mean);
    this.trees = [];

    for (let m = 0; m < this.nEstimators; m++) {
      const residuals = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        residuals[i] = y[i] - preds[i];
      }

      const tree = new CARTRegressionTree({
        maxDepth: this.maxDepth,
        minSamplesLeaf: this.minSamplesLeaf,
        maxFeatures: null,
        seed: 700 + m * 19,
      });
      tree.fit(X, residuals);
      this.trees.push(tree);

      for (let i = 0; i < n; i++) {
        preds[i] += this.learningRate * tree.predictOne(X[i]);
      }
    }
  }

  predictOne(x: number[]): number {
    let pred = this.initPrediction;
    for (let m = 0; m < this.trees.length; m++) {
      pred += this.learningRate * this.trees[m].predictOne(x);
    }
    return pred;
  }

  predict(X: number[][]): number[] {
    return X.map((row) => this.predictOne(row));
  }
}

export function deserializeRegressor(data: SerializedRegressor): RegressorPredictor {
  if (data.algorithm === 'ridge') {
    return RidgeRegressor.fromSerialized(data);
  }
  if (data.algorithm === 'random_forest') {
    return RandomForestRegressor.fromSerialized(data);
  }
  if (data.algorithm === 'gradient_boosting') {
    return GradientBoostingRegressor.fromSerialized(data);
  }
  throw new Error(`Unsupported serialized regressor algorithm.`);
}

// ---------- 5. Permutation Feature Importance on Held-Out Test Set ----------

export function computePermutationImportances(
  model: RegressorPredictor,
  XTest: number[][],
  yTest: number[],
  featureNames: string[],
  seed = 1337
): Array<{ feature: string; importance: number }> {
  if (XTest.length === 0 || featureNames.length === 0) {
    return featureNames.map((feature) => ({ feature, importance: 0 }));
  }

  const basePreds = model.predict(XTest);
  const baseRmse = computeRegressionMetrics(yTest, basePreds).rmse;
  const rng = createSeededRng(seed);
  const rawDeltas: number[] = [];

  for (let col = 0; col < featureNames.length; col++) {
    const permutedCol = XTest.map((row) => row[col]);
    // Deterministic Fisher-Yates shuffle
    for (let i = permutedCol.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = permutedCol[i];
      permutedCol[i] = permutedCol[j];
      permutedCol[j] = tmp;
    }

    const XPerm = XTest.map((row, idx) => {
      const copy = row.slice();
      copy[col] = permutedCol[idx];
      return copy;
    });
    const permRmse = computeRegressionMetrics(yTest, model.predict(XPerm)).rmse;
    rawDeltas.push(Math.max(0, permRmse - baseRmse));
  }

  const total = rawDeltas.reduce((a, b) => a + b, 0);
  return featureNames
    .map((feature, idx) => ({
      feature,
      importance: total > 1e-9 ? Number(((rawDeltas[idx] / total) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.importance - a.importance);
}
