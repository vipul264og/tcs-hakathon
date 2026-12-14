// Persistent disk storage and strict schema validation for trained ML model artifacts.
// Supports both in-app TypeScript trained models and portable JSON artifacts
// exported from Scikit-learn (Python / Google Colab).

import fs from 'node:fs';
import path from 'node:path';
import type { RegressionMetrics, SerializedRegressor, TreeNode } from './algorithms.ts';

export type ModelSourceType =
  | 'in_app_trained_artifact'
  | 'python_sklearn_artifact'
  | 'external_fastapi_service';

export interface SavedModelMetricEntry {
  modelName: string;
  isBaseline: boolean;
  isActive: boolean;
  metrics: RegressionMetrics;
}

export interface FeatureImportanceEntry {
  feature: string;
  importance: number;
}

export interface SavedModelArtifact {
  schemaVersion: 'meridian-ml-artifact-v1';
  taskName: 'footfall' | 'waiting_time';
  modelSource: 'in_app_trained_artifact' | 'python_sklearn_artifact';
  trainingRuntime: string;
  activeModelName: string;
  trainedAt: string;
  datasetSeed: string;
  isSyntheticTrainingData: boolean;
  splitStrategy: string;
  trainSize: number;
  testSize: number;
  residualStd: number;
  featureNames: string[];
  featureImportances: FeatureImportanceEntry[];
  metricsByModel: SavedModelMetricEntry[];
  serializedModel: SerializedRegressor;
  metadata: Record<string, unknown>;
}

export const SAVED_MODELS_DIR = path.resolve(process.cwd(), 'ml', 'saved_models');
export const EVAL_DIR = path.resolve(process.cwd(), 'ml', 'evaluation');

const ARTIFACT_FILENAMES: Record<'footfall' | 'waiting_time', string> = {
  footfall: 'footfall_model.artifact.json',
  waiting_time: 'waiting_time_model.artifact.json',
};

export function getArtifactPath(taskName: 'footfall' | 'waiting_time'): string {
  return path.join(SAVED_MODELS_DIR, ARTIFACT_FILENAMES[taskName]);
}

export function getRelativeArtifactPath(taskName: 'footfall' | 'waiting_time'): string {
  return `ml/saved_models/${ARTIFACT_FILENAMES[taskName]}`;
}

function isValidTreeNode(node: unknown, depth = 0): node is TreeNode {
  if (!node || typeof node !== 'object' || depth > 25) return false;
  const n = node as Record<string, unknown>;
  if (typeof n.isLeaf !== 'boolean' || typeof n.value !== 'number' || !Number.isFinite(n.value)) {
    return false;
  }
  if (n.isLeaf) return true;
  if (
    typeof n.featureIndex !== 'number' ||
    !Number.isInteger(n.featureIndex) ||
    n.featureIndex < 0 ||
    typeof n.threshold !== 'number' ||
    !Number.isFinite(n.threshold)
  ) {
    return false;
  }
  return isValidTreeNode(n.left, depth + 1) && isValidTreeNode(n.right, depth + 1);
}

export function validateSerializedRegressor(obj: unknown): obj is SerializedRegressor {
  if (!obj || typeof obj !== 'object') return false;
  const raw = obj as Record<string, unknown>;

  if (raw.algorithm === 'ridge') {
    const validArr = (a: unknown): a is number[] =>
      Array.isArray(a) && a.length > 0 && a.length <= 64 && a.every((v) => typeof v === 'number' && Number.isFinite(v));
    return (
      typeof raw.intercept === 'number' &&
      Number.isFinite(raw.intercept) &&
      validArr(raw.weights) &&
      validArr(raw.means) &&
      validArr(raw.stds) &&
      raw.weights.length === raw.means.length &&
      raw.weights.length === raw.stds.length
    );
  }

  if (raw.algorithm === 'random_forest') {
    return (
      Array.isArray(raw.trees) &&
      raw.trees.length > 0 &&
      raw.trees.length <= 250 &&
      raw.trees.every((t) => isValidTreeNode(t))
    );
  }

  if (raw.algorithm === 'gradient_boosting') {
    return (
      typeof raw.initPrediction === 'number' &&
      Number.isFinite(raw.initPrediction) &&
      typeof raw.learningRate === 'number' &&
      Number.isFinite(raw.learningRate) &&
      Array.isArray(raw.trees) &&
      raw.trees.length > 0 &&
      raw.trees.length <= 250 &&
      raw.trees.every((t) => isValidTreeNode(t))
    );
  }

  return false;
}

export function validateSavedModelArtifact(
  obj: unknown,
  expectedTask?: 'footfall' | 'waiting_time'
): { valid: true; artifact: SavedModelArtifact } | { valid: false; error: string } {
  if (!obj || typeof obj !== 'object') {
    return { valid: false, error: 'Artifact payload must be a JSON object.' };
  }
  const a = obj as Record<string, unknown>;
  if (a.schemaVersion !== 'meridian-ml-artifact-v1') {
    return { valid: false, error: 'schemaVersion must be "meridian-ml-artifact-v1".' };
  }
  if (a.taskName !== 'footfall' && a.taskName !== 'waiting_time') {
    return { valid: false, error: 'taskName must be "footfall" or "waiting_time".' };
  }
  if (expectedTask && a.taskName !== expectedTask) {
    return { valid: false, error: `Expected taskName "${expectedTask}", received "${a.taskName}".` };
  }
  if (
    a.modelSource !== 'in_app_trained_artifact' &&
    a.modelSource !== 'python_sklearn_artifact'
  ) {
    return {
      valid: false,
      error: 'modelSource must be "in_app_trained_artifact" or "python_sklearn_artifact".',
    };
  }
  if (typeof a.activeModelName !== 'string' || !a.activeModelName.trim()) {
    return { valid: false, error: 'activeModelName is required.' };
  }
  if (!Array.isArray(a.featureNames) || a.featureNames.length === 0) {
    return { valid: false, error: 'featureNames array is required.' };
  }
  if (!validateSerializedRegressor(a.serializedModel)) {
    return {
      valid: false,
      error: 'serializedModel failed structural validation (ridge, random_forest, or gradient_boosting required).',
    };
  }
  if (!Array.isArray(a.metricsByModel) || a.metricsByModel.length === 0) {
    return { valid: false, error: 'metricsByModel array with real held-out evaluation metrics is required.' };
  }

  return { valid: true, artifact: a as unknown as SavedModelArtifact };
}

export function saveModelArtifactToDisk(artifact: SavedModelArtifact): {
  filePath: string;
  sizeBytes: number;
} {
  fs.mkdirSync(SAVED_MODELS_DIR, { recursive: true });
  const filePath = getArtifactPath(artifact.taskName);
  const serialized = JSON.stringify(artifact, null, 2);
  fs.writeFileSync(filePath, serialized, 'utf-8');
  return {
    filePath: getRelativeArtifactPath(artifact.taskName),
    sizeBytes: Buffer.byteLength(serialized, 'utf-8'),
  };
}

export function loadModelArtifactFromDisk(
  taskName: 'footfall' | 'waiting_time'
): SavedModelArtifact | null {
  const filePath = getArtifactPath(taskName);
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    const check = validateSavedModelArtifact(parsed, taskName);
    return check.valid ? check.artifact : null;
  } catch {
    return null;
  }
}

export function deleteSavedModelArtifact(taskName: 'footfall' | 'waiting_time'): void {
  const filePath = getArtifactPath(taskName);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

export function saveEvaluationSummary(summary: Record<string, unknown>): string {
  fs.mkdirSync(EVAL_DIR, { recursive: true });
  const outPath = path.join(EVAL_DIR, 'metrics_summary.json');
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2), 'utf-8');
  return 'ml/evaluation/metrics_summary.json';
}

export function listSavedArtifactSummaries(): Array<{
  taskName: 'footfall' | 'waiting_time';
  exists: boolean;
  artifactPath: string;
  sizeBytes: number;
  modelSource: ModelSourceType | null;
  trainingRuntime: string | null;
  activeModelName: string | null;
  trainedAt: string | null;
  datasetSeed: string | null;
  isSyntheticTrainingData: boolean;
  splitStrategy: string | null;
  trainSize: number;
  testSize: number;
  featureNames: string[];
  featureImportances: FeatureImportanceEntry[];
}> {
  return (['footfall', 'waiting_time'] as const).map((taskName) => {
    const fullPath = getArtifactPath(taskName);
    const relPath = getRelativeArtifactPath(taskName);
    if (!fs.existsSync(fullPath)) {
      return {
        taskName,
        exists: false,
        artifactPath: relPath,
        sizeBytes: 0,
        modelSource: null,
        trainingRuntime: null,
        activeModelName: null,
        trainedAt: null,
        datasetSeed: null,
        isSyntheticTrainingData: true,
        splitStrategy: null,
        trainSize: 0,
        testSize: 0,
        featureNames: [],
        featureImportances: [],
      };
    }

    const stat = fs.statSync(fullPath);
    const artifact = loadModelArtifactFromDisk(taskName);
    if (!artifact) {
      return {
        taskName,
        exists: false,
        artifactPath: relPath,
        sizeBytes: stat.size,
        modelSource: null,
        trainingRuntime: null,
        activeModelName: null,
        trainedAt: null,
        datasetSeed: null,
        isSyntheticTrainingData: true,
        splitStrategy: null,
        trainSize: 0,
        testSize: 0,
        featureNames: [],
        featureImportances: [],
      };
    }

    return {
      taskName,
      exists: true,
      artifactPath: relPath,
      sizeBytes: stat.size,
      modelSource: artifact.modelSource,
      trainingRuntime: artifact.trainingRuntime,
      activeModelName: artifact.activeModelName,
      trainedAt: artifact.trainedAt,
      datasetSeed: artifact.datasetSeed,
      isSyntheticTrainingData: artifact.isSyntheticTrainingData,
      splitStrategy: artifact.splitStrategy,
      trainSize: artifact.trainSize,
      testSize: artifact.testSize,
      featureNames: artifact.featureNames,
      featureImportances: artifact.featureImportances ?? [],
    };
  });
}
