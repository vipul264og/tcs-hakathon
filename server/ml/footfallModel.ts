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
import type { TrafficLevel } from '../../src/types/banking.ts';

export const FOOTFALL_FEATURE_NAMES = [
  'branch_idx',
  'day_of_week',
  'month',
  'day_of_month',
  'is_month_end',
  'arrival_hour',
  'is_weekend',
  'is_holiday',
  'hist_bh_avg',
  'prev_footfall',
  'rolling_8h_trend',
  'appointment_count',
  'complex_ratio',
];

interface HourlyRow {
  branch_id: string;
  visit_date: string;
  arrival_hour: number;
  day_of_week: number;
  is_weekend: number;
  is_holiday: number;
  footfall: number;
  complex_demand_ratio: number;
}

export interface TrainedFootfallModel {
  activeModelName: string;
  modelSource: 'in_app_trained_artifact' | 'python_sklearn_artifact';
  trainingRuntime: string;
  artifactPath: string;
  isSyntheticTrainingData: boolean;
  splitStrategy: string;
  model: RegressorPredictor;
  branchIndexMap: Map<string, number>;
  branchHourAvg: Map<string, number>;
  branchRecentAvg: Map<string, number>;
  branchComplexRatio: Map<string, number>;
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

let cachedFootfallModel: TrainedFootfallModel | null = null;

function getActiveDatasetSeed(db: DatabaseSync): string {
  const row = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'dataset_seed'`)
    .get() as { value: string } | undefined;
  return row?.value ?? 'default';
}

export function classifyTrafficLevel(hourlyFootfall: number): TrafficLevel {
  if (hourlyFootfall >= 11) return 'Critical';
  if (hourlyFootfall >= 8) return 'High';
  if (hourlyFootfall >= 5) return 'Medium';
  return 'Low';
}

export function classifyDailyTrafficLevel(dailyFootfall: number): TrafficLevel {
  if (dailyFootfall >= 72) return 'Critical';
  if (dailyFootfall >= 54) return 'High';
  if (dailyFootfall >= 34) return 'Medium';
  return 'Low';
}

function hydrateFootfallArtifact(artifact: SavedModelArtifact): TrainedFootfallModel {
  const meta = artifact.metadata ?? {};
  const branchIndexObj = (meta.branchIndexMap as Record<string, number> | undefined) ?? {};
  const branchHourAvgObj = (meta.branchHourAvg as Record<string, number> | undefined) ?? {};
  const branchRecentAvgObj = (meta.branchRecentAvg as Record<string, number> | undefined) ?? {};
  const branchComplexRatioObj = (meta.branchComplexRatio as Record<string, number> | undefined) ?? {};

  return {
    activeModelName: artifact.activeModelName,
    modelSource: artifact.modelSource,
    trainingRuntime: artifact.trainingRuntime,
    artifactPath: getRelativeArtifactPath('footfall'),
    isSyntheticTrainingData: artifact.isSyntheticTrainingData,
    splitStrategy: artifact.splitStrategy,
    model: deserializeRegressor(artifact.serializedModel),
    branchIndexMap: new Map(Object.entries(branchIndexObj).map(([k, v]) => [k, Number(v)])),
    branchHourAvg: new Map(Object.entries(branchHourAvgObj).map(([k, v]) => [k, Number(v)])),
    branchRecentAvg: new Map(Object.entries(branchRecentAvgObj).map(([k, v]) => [k, Number(v)])),
    branchComplexRatio: new Map(
      Object.entries(branchComplexRatioObj).map(([k, v]) => [k, Number(v)])
    ),
    residualStd: Number(artifact.residualStd) || 1.5,
    trainSize: artifact.trainSize,
    testSize: artifact.testSize,
    featureNames: artifact.featureNames,
    featureImportances: artifact.featureImportances ?? [],
    metricsByModel: artifact.metricsByModel,
    trainedAt: artifact.trainedAt,
  };
}

function persistFootfallMetricsToDb(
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
  idPrefix = 'MET-FF'
): void {
  db.prepare(`DELETE FROM model_metrics WHERE task_name = 'footfall'`).run();
  const insertMetric = db.prepare(`
    INSERT INTO model_metrics (
      metric_id, task_name, model_name, is_baseline, is_active,
      mae, rmse, r2, accuracy, f1_score, train_size, test_size, split_strategy, trained_at
    ) VALUES (?, 'footfall', ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)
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

export function trainFootfallModels(db: DatabaseSync): TrainedFootfallModel {
  const branches = db
    .prepare(`SELECT branch_id FROM branches ORDER BY branch_id ASC`)
    .all() as Array<{ branch_id: string }>;

  const branchIndexMap = new Map<string, number>();
  branches.forEach((b, idx) => branchIndexMap.set(b.branch_id, idx));

  const hourlyRows = db
    .prepare(`
      SELECT
        branch_id,
        visit_date,
        arrival_hour,
        day_of_week,
        is_weekend,
        is_holiday,
        COUNT(*) AS footfall,
        AVG(CASE WHEN service_category IN ('Loan processing', 'Account opening', 'Loan enquiry', 'KYC updates') THEN 1.0 ELSE 0.0 END) AS complex_demand_ratio
      FROM customer_visits
      GROUP BY branch_id, visit_date, arrival_hour
      ORDER BY visit_date ASC, arrival_hour ASC, branch_id ASC
    `)
    .all() as unknown as HourlyRow[];

  const apptRows = db
    .prepare(`
      SELECT
        branch_id,
        appointment_date,
        CAST(substr(appointment_time, 1, 2) AS INTEGER) AS appt_hour,
        COUNT(*) AS appt_count
      FROM appointments
      WHERE appointment_status != 'Cancelled'
      GROUP BY branch_id, appointment_date, appt_hour
    `)
    .all() as Array<{
    branch_id: string;
    appointment_date: string;
    appt_hour: number;
    appt_count: number;
  }>;

  const apptMap = new Map<string, number>();
  for (const r of apptRows) {
    apptMap.set(`${r.branch_id}|${r.appointment_date}|${r.appt_hour}`, r.appt_count);
  }

  // Strict time-based split (first 80% unique dates for train, last 20% for test)
  const uniqueDates = Array.from(new Set(hourlyRows.map((r) => r.visit_date))).sort();
  const splitIdx = Math.max(1, Math.floor(uniqueDates.length * 0.8));
  const splitDate = uniqueDates[splitIdx] ?? uniqueDates[uniqueDates.length - 1] ?? '2026-01-01';

  // Leakage-free historical lookup tables computed STRICTLY on training dates (< splitDate)
  const trainBranchHourSum = new Map<string, { sum: number; count: number }>();
  const trainBranchSum = new Map<string, { sum: number; count: number }>();
  const trainBranchComplex = new Map<string, { sum: number; count: number }>();

  for (const row of hourlyRows) {
    if (row.visit_date >= splitDate) continue;
    const bhKey = `${row.branch_id}|${row.arrival_hour}`;
    const bh = trainBranchHourSum.get(bhKey) ?? { sum: 0, count: 0 };
    bh.sum += row.footfall;
    bh.count += 1;
    trainBranchHourSum.set(bhKey, bh);

    const b = trainBranchSum.get(row.branch_id) ?? { sum: 0, count: 0 };
    b.sum += row.footfall;
    b.count += 1;
    trainBranchSum.set(row.branch_id, b);

    const bc = trainBranchComplex.get(row.branch_id) ?? { sum: 0, count: 0 };
    bc.sum += row.complex_demand_ratio;
    bc.count += 1;
    trainBranchComplex.set(row.branch_id, bc);
  }

  const branchHourAvg = new Map<string, number>();
  for (const [k, v] of trainBranchHourSum.entries()) {
    branchHourAvg.set(k, v.sum / v.count);
  }

  const branchRecentAvg = new Map<string, number>();
  for (const [k, v] of trainBranchSum.entries()) {
    branchRecentAvg.set(k, v.sum / v.count);
  }

  const branchComplexRatio = new Map<string, number>();
  for (const [k, v] of trainBranchComplex.entries()) {
    branchComplexRatio.set(k, v.sum / v.count);
  }

  const XTrain: number[][] = [];
  const yTrain: number[] = [];
  const XTest: number[][] = [];
  const yTest: number[] = [];

  const lastObservedByBranch = new Map<string, number[]>();

  for (const row of hourlyRows) {
    const branchIdx = branchIndexMap.get(row.branch_id) ?? 0;
    const dateParts = row.visit_date.split('-').map(Number);
    const month = dateParts[1] ?? 1;
    const dayOfMonth = dateParts[2] ?? 1;
    const isMonthEnd = dayOfMonth >= 27 || dayOfMonth <= 2 ? 1 : 0;

    const bhAvg = branchHourAvg.get(`${row.branch_id}|${row.arrival_hour}`) ?? 5.0;
    const history = lastObservedByBranch.get(row.branch_id) ?? [];
    const prevFootfall = history.length > 0 ? history[history.length - 1] : bhAvg;
    const recentWindow = history.slice(-8);
    const recentTrend =
      recentWindow.length > 0
        ? recentWindow.reduce((a, b) => a + b, 0) / recentWindow.length
        : bhAvg;
    const apptCount = apptMap.get(`${row.branch_id}|${row.visit_date}|${row.arrival_hour}`) ?? 0;

    const features = [
      branchIdx,
      row.day_of_week,
      month,
      dayOfMonth,
      isMonthEnd,
      row.arrival_hour,
      row.is_weekend,
      row.is_holiday,
      bhAvg,
      prevFootfall,
      recentTrend,
      apptCount,
      row.complex_demand_ratio,
    ];

    if (row.visit_date < splitDate) {
      XTrain.push(features);
      yTrain.push(row.footfall);
    } else {
      XTest.push(features);
      yTest.push(row.footfall);
    }

    history.push(row.footfall);
    if (history.length > 24) history.shift();
    lastObservedByBranch.set(row.branch_id, history);
  }

  for (const [bId, hist] of lastObservedByBranch.entries()) {
    if (hist.length > 0) {
      const avg = hist.reduce((a, b) => a + b, 0) / hist.length;
      branchRecentAvg.set(bId, avg);
    }
  }

  // Train Baseline (Ridge) vs Advanced Ensemble Models (Random Forest & Gradient Boosting)
  const ridge = new RidgeRegressor(1.5);
  ridge.fit(XTrain, yTrain);
  const ridgePreds = ridge.predict(XTest).map((v) => Math.max(0, v));
  const ridgeMetrics = computeRegressionMetrics(yTest, ridgePreds);

  const rf = new RandomForestRegressor({ nEstimators: 18, maxDepth: 7, minSamplesLeaf: 5, seed: 42 });
  rf.fit(XTrain, yTrain);
  const rfPreds = rf.predict(XTest).map((v) => Math.max(0, v));
  const rfMetrics = computeRegressionMetrics(yTest, rfPreds);

  const gbrt = new GradientBoostingRegressor({
    nEstimators: 32,
    learningRate: 0.1,
    maxDepth: 4,
    minSamplesLeaf: 6,
  });
  gbrt.fit(XTrain, yTrain);
  const gbrtPreds = gbrt.predict(XTest).map((v) => Math.max(0, v));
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

  // Select best performing model by held-out test R² (tie-break by lowest RMSE)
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
    FOOTFALL_FEATURE_NAMES,
    101
  );

  const metricsByModel = candidates.map((c) => ({
    modelName: c.modelName,
    isBaseline: c.isBaseline,
    isActive: c.modelName === best.modelName,
    metrics: c.metrics,
  }));

  persistFootfallMetricsToDb(db, metricsByModel, XTrain.length, XTest.length, splitStrategy, trainedAt);

  // Serialize and save trained model artifact to disk
  const artifact: SavedModelArtifact = {
    schemaVersion: 'meridian-ml-artifact-v1',
    taskName: 'footfall',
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
    featureNames: FOOTFALL_FEATURE_NAMES,
    featureImportances,
    metricsByModel,
    serializedModel: best.model.serialize(),
    metadata: {
      branchIndexMap: Object.fromEntries(branchIndexMap.entries()),
      branchHourAvg: Object.fromEntries(branchHourAvg.entries()),
      branchRecentAvg: Object.fromEntries(branchRecentAvg.entries()),
      branchComplexRatio: Object.fromEntries(branchComplexRatio.entries()),
    },
  };
  saveModelArtifactToDisk(artifact);

  cachedFootfallModel = hydrateFootfallArtifact(artifact);
  return cachedFootfallModel;
}

export function activateImportedFootfallArtifact(
  db: DatabaseSync,
  artifact: SavedModelArtifact
): TrainedFootfallModel {
  saveModelArtifactToDisk(artifact);
  persistFootfallMetricsToDb(
    db,
    artifact.metricsByModel,
    artifact.trainSize,
    artifact.testSize,
    artifact.splitStrategy,
    artifact.trainedAt,
    'MET-FF-SK'
  );
  cachedFootfallModel = hydrateFootfallArtifact(artifact);
  return cachedFootfallModel;
}

export function getFootfallModel(db: DatabaseSync): TrainedFootfallModel {
  if (cachedFootfallModel) return cachedFootfallModel;

  const saved = loadModelArtifactFromDisk('footfall');
  const activeSeed = getActiveDatasetSeed(db);
  if (
    saved &&
    (saved.modelSource === 'python_sklearn_artifact' || saved.datasetSeed === activeSeed)
  ) {
    cachedFootfallModel = hydrateFootfallArtifact(saved);
    return cachedFootfallModel;
  }

  return trainFootfallModels(db);
}

export function resetFootfallModelCache(removeDiskArtifact = false): void {
  cachedFootfallModel = null;
  if (removeDiskArtifact) {
    deleteSavedModelArtifact('footfall');
  }
}

export interface HourlyFootfallForecast {
  hour: number;
  hourLabel: string;
  expectedCustomers: number;
  lowerBound: number;
  upperBound: number;
  trafficCategory: TrafficLevel;
  scheduledAppointments: number;
  isPeakHour: boolean;
}

export function predictBranchFootfallForDate(
  db: DatabaseSync,
  branchId: string,
  targetDateStr: string,
  isHolidayOverride?: boolean
): {
  branchId: string;
  targetDate: string;
  modelName: string;
  modelProvenance: {
    source: 'in_app_trained_artifact' | 'python_sklearn_artifact';
    trainingRuntime: string;
    artifactPath: string;
    trainedAt: string;
    isSyntheticTrainingData: boolean;
    pureModelInference: true;
  };
  totalExpectedCustomers: number;
  dailyTrafficCategory: TrafficLevel;
  peakHours: string[];
  hourlyForecast: HourlyFootfallForecast[];
  confidenceNote: string;
} {
  const modelState = getFootfallModel(db);
  const parsed = new Date(`${targetDateStr}T12:00:00`);
  const dayOfWeek = Number.isNaN(parsed.getTime()) ? new Date().getDay() : parsed.getDay();
  const month = Number.isNaN(parsed.getTime()) ? new Date().getMonth() + 1 : parsed.getMonth() + 1;
  const dayOfMonth = Number.isNaN(parsed.getTime()) ? new Date().getDate() : parsed.getDate();
  const isWeekend = dayOfWeek === 6 || dayOfWeek === 0 ? 1 : 0;
  const isMonthEnd = dayOfMonth >= 27 || dayOfMonth <= 2 ? 1 : 0;
  const isHoliday = isHolidayOverride ? 1 : 0;

  const hours = isWeekend ? [9, 10, 11, 12, 13] : [9, 10, 11, 12, 13, 14, 15, 16];
  const branchIdx = modelState.branchIndexMap.get(branchId) ?? 0;
  const recentAvg = modelState.branchRecentAvg.get(branchId) ?? 6.0;
  const complexRatio = modelState.branchComplexRatio.get(branchId) ?? 0.35;

  const apptRows = db
    .prepare(`
      SELECT CAST(substr(appointment_time, 1, 2) AS INTEGER) AS appt_hour, COUNT(*) AS cnt
      FROM appointments
      WHERE branch_id = ? AND appointment_date = ? AND appointment_status != 'Cancelled'
      GROUP BY appt_hour
    `)
    .all(branchId, targetDateStr) as Array<{ appt_hour: number; cnt: number }>;

  const apptMap = new Map<number, number>();
  for (const r of apptRows) apptMap.set(r.appt_hour, r.cnt);

  let rollingPrev = recentAvg;
  const hourlyForecast: HourlyFootfallForecast[] = [];

  for (const hour of hours) {
    const bhAvg = modelState.branchHourAvg.get(`${branchId}|${hour}`) ?? recentAvg;
    const apptCount = apptMap.get(hour) ?? 0;

    const features = [
      branchIdx,
      dayOfWeek,
      month,
      dayOfMonth,
      isMonthEnd,
      hour,
      isWeekend,
      isHoliday,
      bhAvg,
      rollingPrev,
      recentAvg,
      apptCount,
      complexRatio,
    ];

    const rawPred = Math.max(0, modelState.model.predictOne(features));
    const expected = Number(rawPred.toFixed(1));
    const margin = Math.max(0.5, Number((1.64 * modelState.residualStd).toFixed(1)));
    const lower = Math.max(0, Number((expected - margin).toFixed(1)));
    const upper = Number((expected + margin).toFixed(1));

    hourlyForecast.push({
      hour,
      hourLabel: `${String(hour).padStart(2, '0')}:00`,
      expectedCustomers: expected,
      lowerBound: lower,
      upperBound: upper,
      trafficCategory: classifyTrafficLevel(expected),
      scheduledAppointments: apptCount,
      isPeakHour: false,
    });

    rollingPrev = expected;
  }

  const maxVal = Math.max(...hourlyForecast.map((h) => h.expectedCustomers), 0);
  const peakHours: string[] = [];
  for (const h of hourlyForecast) {
    if (h.expectedCustomers >= maxVal * 0.86 && h.expectedCustomers >= 5.5) {
      h.isPeakHour = true;
      peakHours.push(h.hourLabel);
    }
  }

  const totalExpectedCustomers = Math.round(
    hourlyForecast.reduce((sum, h) => sum + h.expectedCustomers, 0)
  );

  return {
    branchId,
    targetDate: targetDateStr,
    modelName: modelState.activeModelName,
    modelProvenance: {
      source: modelState.modelSource,
      trainingRuntime: modelState.trainingRuntime,
      artifactPath: modelState.artifactPath,
      trainedAt: modelState.trainedAt,
      isSyntheticTrainingData: modelState.isSyntheticTrainingData,
      pureModelInference: true,
    },
    totalExpectedCustomers,
    dailyTrafficCategory: classifyDailyTrafficLevel(totalExpectedCustomers),
    peakHours,
    hourlyForecast,
    confidenceNote: `90% prediction interval derived strictly from held-out time-split residual σ = ${modelState.residualStd.toFixed(2)} customers/hr.`,
  };
}
