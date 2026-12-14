import type { DatabaseSync } from 'node:sqlite';
import {
  computePermutationImportances,
  computeRegressionMetrics,
  deserializeRegressor,
  GradientBoostingRegressor,
  RandomForestRegressor,
  RidgeRegressor,
} from './algorithms.ts';
import type { RegressionMetrics, RegressorPredictor } from './algorithms.ts';
import {
  deleteSavedModelArtifact,
  getRelativeArtifactPath,
  loadModelArtifactFromDisk,
  saveModelArtifactToDisk,
} from './artifacts.ts';
import type { FeatureImportanceEntry, SavedModelArtifact } from './artifacts.ts';
import { SERVICE_CATEGORIES } from '../../src/types/banking.ts';
import type { ServiceCategory, WaitCategory } from '../../src/types/banking.ts';
import { SERVICE_PROFILE } from '../data/generator.ts';

export const WAITING_TIME_FEATURE_NAMES = [
  'current_queue_length',
  'available_employees',
  'service_category_idx',
  'service_duration',
  'expected_arrival_rate',
  'active_counters',
  'arrival_hour',
  'branch_idx',
  'hist_branch_service_wait',
  'queue_per_counter',
];

interface VisitWaitRow {
  branch_id: string;
  visit_date: string;
  arrival_hour: number;
  service_category: ServiceCategory;
  waiting_time: number;
  service_duration: number;
  hourly_arrivals: number;
  branch_total_staff: number;
}

export interface TrainedWaitModel {
  activeModelName: string;
  modelSource: 'in_app_trained_artifact' | 'python_sklearn_artifact';
  trainingRuntime: string;
  artifactPath: string;
  isSyntheticTrainingData: boolean;
  splitStrategy: string;
  model: RegressorPredictor;
  branchIndexMap: Map<string, number>;
  serviceIndexMap: Map<string, number>;
  branchServiceHistWait: Map<string, number>;
  residualStd: number;
  trainSize: number;
  testSize: number;
  featureNames: string[];
  featureImportances: FeatureImportanceEntry[];
  metricsByModel: Array<{
    modelName: string;
    isBaseline: boolean;
    isActive: boolean;
    metrics: RegressionMetrics;
  }>;
  trainedAt: string;
}

let cachedWaitModel: TrainedWaitModel | null = null;

function getActiveDatasetSeed(db: DatabaseSync): string {
  const row = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'dataset_seed'`)
    .get() as { value: string } | undefined;
  return row?.value ?? 'default';
}

export function classifyWaitCategory(waitMinutes: number): WaitCategory {
  if (waitMinutes >= 32) return 'Critical';
  if (waitMinutes >= 20) return 'Long';
  if (waitMinutes >= 10) return 'Moderate';
  return 'Short';
}

function hydrateWaitingTimeArtifact(artifact: SavedModelArtifact): TrainedWaitModel {
  const meta = artifact.metadata ?? {};
  const branchIndexObj = (meta.branchIndexMap as Record<string, number> | undefined) ?? {};
  const serviceIndexObj = (meta.serviceIndexMap as Record<string, number> | undefined) ?? {};
  const branchServiceHistWaitObj =
    (meta.branchServiceHistWait as Record<string, number> | undefined) ?? {};

  return {
    activeModelName: artifact.activeModelName,
    modelSource: artifact.modelSource,
    trainingRuntime: artifact.trainingRuntime,
    artifactPath: getRelativeArtifactPath('waiting_time'),
    isSyntheticTrainingData: artifact.isSyntheticTrainingData,
    splitStrategy: artifact.splitStrategy,
    model: deserializeRegressor(artifact.serializedModel),
    branchIndexMap: new Map(Object.entries(branchIndexObj).map(([k, v]) => [k, Number(v)])),
    serviceIndexMap: new Map(Object.entries(serviceIndexObj).map(([k, v]) => [k, Number(v)])),
    branchServiceHistWait: new Map(
      Object.entries(branchServiceHistWaitObj).map(([k, v]) => [k, Number(v)])
    ),
    residualStd: Number(artifact.residualStd) || 3.5,
    trainSize: artifact.trainSize,
    testSize: artifact.testSize,
    featureNames: artifact.featureNames,
    featureImportances: artifact.featureImportances ?? [],
    metricsByModel: artifact.metricsByModel,
    trainedAt: artifact.trainedAt,
  };
}

function persistWaitingTimeMetricsToDb(
  db: DatabaseSync,
  metricsByModel: Array<{
    modelName: string;
    isBaseline: boolean;
    isActive: boolean;
    metrics: RegressionMetrics;
  }>,
  trainSize: number,
  testSize: number,
  splitStrategy: string,
  trainedAt: string,
  idPrefix = 'MET-WT'
): void {
  db.prepare(`DELETE FROM model_metrics WHERE task_name = 'waiting_time'`).run();
  const insertMetric = db.prepare(`
    INSERT INTO model_metrics (
      metric_id, task_name, model_name, is_baseline, is_active,
      mae, rmse, r2, accuracy, f1_score, train_size, test_size, split_strategy, trained_at
    ) VALUES (?, 'waiting_time', ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)
  `);

  metricsByModel.forEach((c, idx) => {
    insertMetric.run(
      `${idPrefix}-${idx + 1}`,
      c.modelName,
      c.isBaseline ? 1 : 0,
      c.isActive ? 1 : 0,
      c.metrics.mae,
      c.metrics.rmse,
      c.metrics.r2,
      trainSize,
      testSize,
      splitStrategy,
      trainedAt
    );
  });
}

export function trainWaitingTimeModels(db: DatabaseSync): TrainedWaitModel {
  const branches = db
    .prepare(`SELECT branch_id, total_staff FROM branches ORDER BY branch_id ASC`)
    .all() as Array<{ branch_id: string; total_staff: number }>;

  const branchIndexMap = new Map<string, number>();
  branches.forEach((b, idx) => branchIndexMap.set(b.branch_id, idx));

  const serviceIndexMap = new Map<string, number>();
  SERVICE_CATEGORIES.forEach((s, idx) => serviceIndexMap.set(s, idx));

  const rows = db
    .prepare(`
      WITH hourly_counts AS (
        SELECT branch_id, visit_date, arrival_hour, COUNT(*) AS hourly_arrivals
        FROM customer_visits
        GROUP BY branch_id, visit_date, arrival_hour
      )
      SELECT
        v.branch_id,
        v.visit_date,
        v.arrival_hour,
        v.service_category,
        v.waiting_time,
        v.service_duration,
        hc.hourly_arrivals,
        b.total_staff AS branch_total_staff
      FROM customer_visits v
      JOIN hourly_counts hc
        ON v.branch_id = hc.branch_id
        AND v.visit_date = hc.visit_date
        AND v.arrival_hour = hc.arrival_hour
      JOIN branches b ON v.branch_id = b.branch_id
      ORDER BY v.visit_date ASC, v.arrival_hour ASC
    `)
    .all() as unknown as VisitWaitRow[];

  const uniqueDates = Array.from(new Set(rows.map((r) => r.visit_date))).sort();
  const splitIdx = Math.max(1, Math.floor(uniqueDates.length * 0.8));
  const splitDate = uniqueDates[splitIdx] ?? uniqueDates[uniqueDates.length - 1] ?? '2026-01-01';

  // Leakage-free historical waiting time computed STRICTLY on training dates (< splitDate)
  const histSum = new Map<string, { sum: number; count: number }>();
  for (const r of rows) {
    if (r.visit_date >= splitDate) continue;
    const key = `${r.branch_id}|${r.service_category}`;
    const entry = histSum.get(key) ?? { sum: 0, count: 0 };
    entry.sum += r.waiting_time;
    entry.count += 1;
    histSum.set(key, entry);
  }

  const branchServiceHistWait = new Map<string, number>();
  for (const [k, v] of histSum.entries()) {
    branchServiceHistWait.set(k, v.sum / v.count);
  }

  const XTrain: number[][] = [];
  const yTrain: number[] = [];
  const XTest: number[][] = [];
  const yTest: number[] = [];

  const trainRowsAll = rows.filter((r) => r.visit_date < splitDate);
  const testRowsAll = rows.filter((r) => r.visit_date >= splitDate);
  const trainStride = Math.max(1, Math.floor(trainRowsAll.length / 2800));
  const testStride = Math.max(1, Math.floor(testRowsAll.length / 950));

  const buildFeatures = (r: VisitWaitRow): number[] => {
    const branchIdx = branchIndexMap.get(r.branch_id) ?? 0;
    const svcIdx = serviceIndexMap.get(r.service_category) ?? 0;
    const lunchShiftFactor = r.arrival_hour >= 12 && r.arrival_hour <= 13 ? 0.54 : 0.66;
    const availableStaff = Math.max(2, Math.round(r.branch_total_staff * lunchShiftFactor));
    const activeCounters = Math.max(2, Math.min(availableStaff, Math.round(r.branch_total_staff * 0.58)));
    const estQueueLength = Math.max(1, Math.round(r.hourly_arrivals * 0.72));
    const histWait = branchServiceHistWait.get(`${r.branch_id}|${r.service_category}`) ?? 12.0;
    const queuePerCounter = Number((estQueueLength / Math.max(1, activeCounters)).toFixed(3));

    return [
      estQueueLength,
      availableStaff,
      svcIdx,
      r.service_duration,
      r.hourly_arrivals,
      activeCounters,
      r.arrival_hour,
      branchIdx,
      histWait,
      queuePerCounter,
    ];
  };

  for (let i = 0; i < trainRowsAll.length; i += trainStride) {
    XTrain.push(buildFeatures(trainRowsAll[i]));
    yTrain.push(trainRowsAll[i].waiting_time);
  }

  for (let i = 0; i < testRowsAll.length; i += testStride) {
    XTest.push(buildFeatures(testRowsAll[i]));
    yTest.push(testRowsAll[i].waiting_time);
  }

  // Train Baseline (Ridge) vs Advanced Ensemble Models (Random Forest & Gradient Boosting)
  const ridge = new RidgeRegressor(1.5);
  ridge.fit(XTrain, yTrain);
  const ridgePreds = ridge.predict(XTest).map((v) => Math.max(1, v));
  const ridgeMetrics = computeRegressionMetrics(yTest, ridgePreds);

  const rf = new RandomForestRegressor({ nEstimators: 18, maxDepth: 7, minSamplesLeaf: 6, seed: 88 });
  rf.fit(XTrain, yTrain);
  const rfPreds = rf.predict(XTest).map((v) => Math.max(1, v));
  const rfMetrics = computeRegressionMetrics(yTest, rfPreds);

  const gbrt = new GradientBoostingRegressor({
    nEstimators: 34,
    learningRate: 0.1,
    maxDepth: 4,
    minSamplesLeaf: 7,
  });
  gbrt.fit(XTrain, yTrain);
  const gbrtPreds = gbrt.predict(XTest).map((v) => Math.max(1, v));
  const gbrtMetrics = computeRegressionMetrics(yTest, gbrtPreds);

  const candidates = [
    {
      modelName: 'Ridge Linear Regression (Baseline)',
      isBaseline: true,
      model: ridge as RegressorPredictor,
      metrics: ridgeMetrics,
    },
    {
      modelName: 'Random Forest Regressor',
      isBaseline: false,
      model: rf as RegressorPredictor,
      metrics: rfMetrics,
    },
    {
      modelName: 'Gradient Boosting Regressor',
      isBaseline: false,
      model: gbrt as RegressorPredictor,
      metrics: gbrtMetrics,
    },
  ];

  let best = candidates[0];
  for (const c of candidates) {
    if (
      c.metrics.r2 > best.metrics.r2 ||
      (c.metrics.r2 === best.metrics.r2 && c.metrics.rmse < best.metrics.rmse)
    ) {
      best = c;
    }
  }

  const trainedAt = new Date().toISOString();
  const splitStrategy = `Time-based 80/20 split (cutoff ${splitDate})`;
  const datasetSeed = getActiveDatasetSeed(db);
  const featureImportances = computePermutationImportances(
    best.model,
    XTest,
    yTest,
    WAITING_TIME_FEATURE_NAMES,
    202
  );

  const metricsByModel = candidates.map((c) => ({
    modelName: c.modelName,
    isBaseline: c.isBaseline,
    isActive: c.modelName === best.modelName,
    metrics: c.metrics,
  }));

  persistWaitingTimeMetricsToDb(
    db,
    metricsByModel,
    XTrain.length,
    XTest.length,
    splitStrategy,
    trainedAt
  );

  const artifact: SavedModelArtifact = {
    schemaVersion: 'meridian-ml-artifact-v1',
    taskName: 'waiting_time',
    modelSource: 'in_app_trained_artifact',
    trainingRuntime: `Node.js ${process.version} (In-App Pure TypeScript ML Engine)`,
    activeModelName: best.modelName,
    trainedAt,
    datasetSeed,
    isSyntheticTrainingData: true,
    splitStrategy,
    trainSize: XTrain.length,
    testSize: XTest.length,
    residualStd: best.metrics.residualStd,
    featureNames: WAITING_TIME_FEATURE_NAMES,
    featureImportances,
    metricsByModel,
    serializedModel: best.model.serialize(),
    metadata: {
      branchIndexMap: Object.fromEntries(branchIndexMap.entries()),
      serviceIndexMap: Object.fromEntries(serviceIndexMap.entries()),
      branchServiceHistWait: Object.fromEntries(branchServiceHistWait.entries()),
    },
  };
  saveModelArtifactToDisk(artifact);

  cachedWaitModel = hydrateWaitingTimeArtifact(artifact);
  return cachedWaitModel;
}

export function activateImportedWaitingTimeArtifact(
  db: DatabaseSync,
  artifact: SavedModelArtifact
): TrainedWaitModel {
  saveModelArtifactToDisk(artifact);
  persistWaitingTimeMetricsToDb(
    db,
    artifact.metricsByModel,
    artifact.trainSize,
    artifact.testSize,
    artifact.splitStrategy,
    artifact.trainedAt,
    'MET-WT-SK'
  );
  cachedWaitModel = hydrateWaitingTimeArtifact(artifact);
  return cachedWaitModel;
}

export function getWaitingTimeModel(db: DatabaseSync): TrainedWaitModel {
  if (cachedWaitModel) return cachedWaitModel;

  const saved = loadModelArtifactFromDisk('waiting_time');
  const activeSeed = getActiveDatasetSeed(db);
  if (
    saved &&
    (saved.modelSource === 'python_sklearn_artifact' || saved.datasetSeed === activeSeed)
  ) {
    cachedWaitModel = hydrateWaitingTimeArtifact(saved);
    return cachedWaitModel;
  }

  return trainWaitingTimeModels(db);
}

export function resetWaitingTimeModelCache(removeDiskArtifact = false): void {
  cachedWaitModel = null;
  if (removeDiskArtifact) {
    deleteSavedModelArtifact('waiting_time');
  }
}

export interface WaitPredictionInput {
  branchId: string;
  serviceCategory: ServiceCategory;
  currentQueueLength: number;
  availableEmployees: number;
  activeCounters: number;
  expectedArrivalRate: number;
  hour: number;
  avgServiceDuration?: number;
}

export function predictWaitingTime(
  db: DatabaseSync,
  input: WaitPredictionInput
): {
  predictedWaitMinutes: number;
  lowerBound: number;
  upperBound: number;
  waitCategory: WaitCategory;
  historicalAvgWait: number;
  queuePerCounter: number;
  modelName: string;
  modelProvenance: {
    source: 'in_app_trained_artifact' | 'python_sklearn_artifact';
    trainingRuntime: string;
    artifactPath: string;
    trainedAt: string;
    isSyntheticTrainingData: boolean;
    pureModelInference: true;
  };
} {
  const modelState = getWaitingTimeModel(db);
  const branchIdx = modelState.branchIndexMap.get(input.branchId) ?? 0;
  const svcIdx = modelState.serviceIndexMap.get(input.serviceCategory) ?? 0;
  const profile = SERVICE_PROFILE[input.serviceCategory] ?? { avgDuration: 10, complexity: 1.0 };
  const serviceDuration = input.avgServiceDuration ?? profile.avgDuration;
  const histWait =
    modelState.branchServiceHistWait.get(`${input.branchId}|${input.serviceCategory}`) ?? 12.5;
  const effectiveCounters = Math.max(1, Math.min(input.availableEmployees, input.activeCounters));
  const queuePerCounter = Number((input.currentQueueLength / effectiveCounters).toFixed(3));

  const features = [
    input.currentQueueLength,
    input.availableEmployees,
    svcIdx,
    serviceDuration,
    input.expectedArrivalRate,
    input.activeCounters,
    input.hour,
    branchIdx,
    histWait,
    queuePerCounter,
  ];

  // Pure trained ML model inference — no random noise and no heuristic blending
  const rawPred = modelState.model.predictOne(features);
  const predictedWaitMinutes = Number(Math.max(1.0, Math.min(90.0, rawPred)).toFixed(1));
  const margin = Math.max(1.0, Number((1.4 * modelState.residualStd).toFixed(1)));

  return {
    predictedWaitMinutes,
    lowerBound: Math.max(1.0, Number((predictedWaitMinutes - margin).toFixed(1))),
    upperBound: Number((predictedWaitMinutes + margin).toFixed(1)),
    waitCategory: classifyWaitCategory(predictedWaitMinutes),
    historicalAvgWait: Number(histWait.toFixed(1)),
    queuePerCounter,
    modelName: modelState.activeModelName,
    modelProvenance: {
      source: modelState.modelSource,
      trainingRuntime: modelState.trainingRuntime,
      artifactPath: modelState.artifactPath,
      trainedAt: modelState.trainedAt,
      isSyntheticTrainingData: modelState.isSyntheticTrainingData,
      pureModelInference: true,
    },
  };
}
