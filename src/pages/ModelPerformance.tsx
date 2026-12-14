import React, { useEffect, useState, useCallback } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FileCode2, RefreshCw, Upload } from 'lucide-react';
import { motion } from 'motion/react';
import { api } from '../services/api';
import type { AuthUser } from '../types/banking';
import {
  AnimatedNumber,
  ErrorBanner,
  MetricTile,
  PageHeader,
  SectionPanel,
  SkeletonCard,
  SkeletonChart,
} from '../components/ui';
import { springs, staggerContainer, staggerItem } from '../lib/motion';

export function ModelPerformance({ user }: { user: AuthUser }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getModelPerformance>> | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [retraining, setRetraining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Admin-only external Colab metric import state
  const [showImport, setShowImport] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importTask, setImportTask] = useState<'footfall' | 'waiting_time' | 'sentiment_nlp'>(
    'footfall'
  );
  const [importModelName, setImportModelName] = useState('XGBoost Regressor (Colab)');
  const [importMae, setImportMae] = useState('2.14');
  const [importRmse, setImportRmse] = useState('2.85');
  const [importR2, setImportR2] = useState('0.912');
  const [importAccuracy, setImportAccuracy] = useState('0.915');
  const [importF1, setImportF1] = useState('0.908');
  const [importTrainSize, setImportTrainSize] = useState('3200');
  const [importTestSize, setImportTestSize] = useState('800');
  const [importSplit, setImportSplit] = useState('Time-based 80/20 split (Colab scikit-learn)');

  const loadMetrics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getModelPerformance();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load model evaluation metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMetrics();
  }, [loadMetrics]);

  const handleRetrain = async () => {
    setRetraining(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.retrainModels();
      setNotice(
        `Retrained all ML models successfully. Active Footfall: ${res.footfallActive}; Active Wait-Time: ${res.waitingTimeActive}; Sentiment NLP Accuracy: ${(res.nlpAccuracy * 100).toFixed(1)}%.`
      );
      await loadMetrics();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model retraining failed.');
    } finally {
      setRetraining(false);
    }
  };

  const handleImportExternal = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload =
        importTask === 'sentiment_nlp'
          ? {
              task_name: importTask,
              model_name: importModelName.trim(),
              accuracy: Number(importAccuracy),
              f1_score: Number(importF1),
              train_size: Number(importTrainSize),
              test_size: Number(importTestSize),
              split_strategy: importSplit.trim(),
            }
          : {
              task_name: importTask,
              model_name: importModelName.trim(),
              mae: Number(importMae),
              rmse: Number(importRmse),
              r2: Number(importR2),
              train_size: Number(importTrainSize),
              test_size: Number(importTestSize),
              split_strategy: importSplit.trim(),
            };
      const res = await api.importExternalModel(payload);
      setNotice(`Imported external evaluation record "${res.model_name}" into SQLite.`);
      setShowImport(false);
      await loadMetrics();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import external model metrics.');
    } finally {
      setImportBusy(false);
    }
  };

  const [artifactUploadBusy, setArtifactUploadBusy] = useState(false);
  const [taskFocus, setTaskFocus] = useState<'all' | 'footfall' | 'waiting_time'>('all');

  const handleArtifactFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setArtifactUploadBusy(true);
    setError(null);
    setNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.importModelArtifact(parsed);
      setNotice(
        `Activated portable Scikit-learn artifact for ${res.taskName}: ${res.activeModelName} (${res.trainingRuntime}) saved to ${res.artifactPath}.`
      );
      await loadMetrics();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to import portable .artifact.json model file.'
      );
    } finally {
      setArtifactUploadBusy(false);
      e.target.value = '';
    }
  };

  const footfallMetrics = data?.metrics.filter((m) => m.task_name === 'footfall') ?? [];
  const waitMetrics = data?.metrics.filter((m) => m.task_name === 'waiting_time') ?? [];
  const nlpMetrics = data?.metrics.filter((m) => m.task_name === 'sentiment_nlp') ?? [];

  const activeFootfall = footfallMetrics.find((m) => m.is_active === 1);
  const activeWait = waitMetrics.find((m) => m.is_active === 1);
  const activeNlp = nlpMetrics[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Machine Learning Model Performance"
        subtitle="Honest out-of-sample evaluation metrics computed on strict time-based 80/20 splits (no future leakage) and stratified 80/20 splits on the synthetic banking dataset."
        actions={
          user.role === 'admin' || user.role === 'operations_manager' ? (
            <button
              type="button"
              disabled={retraining}
              onClick={handleRetrain}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retraining ? 'animate-spin' : ''}`} />
              {retraining ? 'Retraining Pipeline...' : 'Retrain All Models'}
            </button>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadMetrics} />}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-4 py-3 text-xs">
          {notice}
        </div>
      )}

      {loading && !data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <SkeletonCard key={idx} />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SkeletonChart heightClass="h-60" />
            <SkeletonChart heightClass="h-60" />
          </div>
        </div>
      ) : data ? (
        <>
          <motion.div
            variants={staggerContainer}
            initial="hidden"
            animate="visible"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Active Footfall Model R²"
                value={
                  activeFootfall?.r2 !== undefined && activeFootfall?.r2 !== null ? (
                    <AnimatedNumber value={activeFootfall.r2} decimals={4} locale={false} />
                  ) : (
                    '—'
                  )
                }
                meta={`${activeFootfall?.model_name ?? ''} · MAE ${activeFootfall?.mae ?? '—'}`}
                tone="positive"
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Active Wait-Time Model R²"
                value={
                  activeWait?.r2 !== undefined && activeWait?.r2 !== null ? (
                    <AnimatedNumber value={activeWait.r2} decimals={4} locale={false} />
                  ) : (
                    '—'
                  )
                }
                meta={`${activeWait?.model_name ?? ''} · RMSE ${activeWait?.rmse ?? '—'} min`}
                tone="positive"
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Sentiment NLP Accuracy"
                value={
                  activeNlp?.accuracy ? (
                    <AnimatedNumber value={activeNlp.accuracy * 100} decimals={1} suffix="%" />
                  ) : (
                    '—'
                  )
                }
                meta={`Macro F1: ${activeNlp?.f1_score?.toFixed(3) ?? '—'} (held-out 20% test)`}
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Training Corpus Volume"
                value={<AnimatedNumber value={data.datasetStats.visits} />}
                meta={`${data.datasetStats.branches} branches · ${data.datasetStats.feedback} reviews · Seed ${data.datasetStats.seed}`}
              />
            </motion.div>
          </motion.div>

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="text-xs font-medium text-slate-600">Benchmark View</span>
            <div
              role="group"
              aria-label="Benchmark task filter"
              className="inline-flex p-0.5 bg-slate-100 rounded-md border border-slate-200"
            >
              {[
                { id: 'all', label: 'All Tasks' },
                { id: 'footfall', label: 'Footfall Regression' },
                { id: 'waiting_time', label: 'Wait-Time Regression' },
              ].map((tab) => {
                const active = taskFocus === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTaskFocus(tab.id as typeof taskFocus)}
                    className={`relative px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                      active ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="model-task-pill"
                        transition={springs.snappy}
                        className="absolute inset-0 bg-white rounded shadow-xs border border-slate-200/80"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={`grid grid-cols-1 ${taskFocus === 'all' ? 'lg:grid-cols-2' : ''} gap-6`}>
            {(taskFocus === 'all' || taskFocus === 'footfall') && (
            <SectionPanel
              title="Footfall Regression: Baseline vs Advanced Models"
              subtitle={footfallMetrics[0]?.split_strategy ?? 'Time-based split'}
            >
              <div className="h-60 w-full mb-4">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={footfallMetrics.map((m) => ({
                      model: m.model_name.replace(' (Baseline)', '').replace(' Regressor', ''),
                      MAE: m.mae ?? 0,
                      RMSE: m.rmse ?? 0,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="model" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="MAE" name="Test MAE (customers/hr)" fill="#1d4ed8" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="RMSE" name="Test RMSE (customers/hr)" fill="#0f172a" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 font-medium">Model</th>
                      <th className="py-2 text-right font-medium">MAE</th>
                      <th className="py-2 text-right font-medium">RMSE</th>
                      <th className="py-2 text-right font-medium">R²</th>
                      <th className="py-2 text-right font-medium">Train / Test</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {footfallMetrics.map((m) => (
                      <tr key={m.metric_id} className={m.is_active ? 'bg-blue-50/50' : ''}>
                        <td className="py-2 font-medium text-slate-900">
                          {m.model_name} {m.is_active ? '· Active' : ''}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums">{m.mae}</td>
                        <td className="py-2 text-right font-mono tabular-nums">{m.rmse}</td>
                        <td className="py-2 text-right font-mono tabular-nums font-semibold">
                          {m.r2}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                          {m.train_size} / {m.test_size}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionPanel>
            )}

            {(taskFocus === 'all' || taskFocus === 'waiting_time') && (
            <SectionPanel
              title="Waiting Time Regression: Baseline vs Advanced Models"
              subtitle={waitMetrics[0]?.split_strategy ?? 'Time-based split'}
            >
              <div className="h-60 w-full mb-4">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={waitMetrics.map((m) => ({
                      model: m.model_name.replace(' (Baseline)', '').replace(' Regressor', ''),
                      MAE: m.mae ?? 0,
                      RMSE: m.rmse ?? 0,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="model" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} unit="m" />
                    <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="MAE" name="Test MAE (min)" fill="#d97706" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="RMSE" name="Test RMSE (min)" fill="#0f172a" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 font-medium">Model</th>
                      <th className="py-2 text-right font-medium">MAE (min)</th>
                      <th className="py-2 text-right font-medium">RMSE (min)</th>
                      <th className="py-2 text-right font-medium">R²</th>
                      <th className="py-2 text-right font-medium">Train / Test</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {waitMetrics.map((m) => (
                      <tr key={m.metric_id} className={m.is_active ? 'bg-blue-50/50' : ''}>
                        <td className="py-2 font-medium text-slate-900">
                          {m.model_name} {m.is_active ? '· Active' : ''}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums">{m.mae}</td>
                        <td className="py-2 text-right font-mono tabular-nums">{m.rmse}</td>
                        <td className="py-2 text-right font-mono tabular-nums font-semibold">
                          {m.r2}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                          {m.train_size} / {m.test_size}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionPanel>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SectionPanel
              title="Footfall Model: Held-Out Feature Importance (%)"
              subtitle="Permutation RMSE impact computed strictly on the chronological test split"
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={(data.featureImportances?.footfall ?? []).slice(0, 8)}
                    layout="vertical"
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 11, fill: '#64748b' }} unit="%" />
                    <YAxis
                      type="category"
                      dataKey="feature"
                      width={130}
                      tick={{ fontSize: 11, fill: '#334155' }}
                    />
                    <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                    <Bar
                      dataKey="importance"
                      name="Relative Importance (%)"
                      fill="#1d4ed8"
                      radius={[0, 3, 3, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionPanel>

            <SectionPanel
              title="Waiting-Time Model: Held-Out Feature Importance (%)"
              subtitle="Permutation RMSE impact computed strictly on the chronological test split"
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={(data.featureImportances?.waiting_time ?? []).slice(0, 8)}
                    layout="vertical"
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 11, fill: '#64748b' }} unit="%" />
                    <YAxis
                      type="category"
                      dataKey="feature"
                      width={145}
                      tick={{ fontSize: 11, fill: '#334155' }}
                    />
                    <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                    <Bar
                      dataKey="importance"
                      name="Relative Importance (%)"
                      fill="#0f172a"
                      radius={[0, 3, 3, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionPanel>
          </div>

          <SectionPanel
            title="Persisted Trained Model Artifacts on Disk"
            subtitle="Separates live trained serialized model files from synthetic demonstration data and external Python/Colab artifacts"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">Task</th>
                    <th className="py-2 px-2 font-medium">Artifact File</th>
                    <th className="py-2 px-2 font-medium">Active Model</th>
                    <th className="py-2 px-2 font-medium">Origin / Runtime</th>
                    <th className="py-2 px-2 text-right font-medium">File Size</th>
                    <th className="py-2 pl-2 text-right font-medium">Trained At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data.artifacts ?? []).map((art) => (
                    <tr key={art.taskName}>
                      <td className="py-2.5 pr-3 font-medium text-slate-900 capitalize">
                        {art.taskName.replace('_', ' ')}
                      </td>
                      <td className="py-2.5 px-2 font-mono text-slate-700">{art.artifactPath}</td>
                      <td className="py-2.5 px-2 text-slate-900">{art.activeModelName ?? '—'}</td>
                      <td className="py-2.5 px-2 text-slate-600">
                        <div className="font-medium text-slate-800">
                          {art.modelSource === 'python_sklearn_artifact'
                            ? 'Imported Python / Scikit-learn Artifact'
                            : 'In-App Trained Disk Artifact'}
                        </div>
                        <div className="text-slate-500">{art.trainingRuntime ?? '—'}</div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700">
                        {art.exists ? `${(art.sizeBytes / 1024).toFixed(1)} KB` : 'Not saved'}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono text-slate-500 whitespace-nowrap">
                        {art.trainedAt ? new Date(art.trainedAt).toLocaleString() : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionPanel>

          <SectionPanel
            title="Sentiment NLP Evaluation Records"
            subtitle="Held-out 20% stratified test metrics for active local and imported external classifiers"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 font-medium">Model</th>
                    <th className="py-2 text-right font-medium">Accuracy</th>
                    <th className="py-2 text-right font-medium">Macro F1</th>
                    <th className="py-2 text-right font-medium">Train / Test</th>
                    <th className="py-2 pl-3 font-medium">Split Strategy</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {nlpMetrics.map((m) => (
                    <tr key={m.metric_id} className={m.is_active ? 'bg-blue-50/50' : ''}>
                      <td className="py-2 font-medium text-slate-900">
                        {m.model_name} {m.is_active ? '· Active' : ''}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums font-semibold">
                        {m.accuracy !== null ? `${(m.accuracy * 100).toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums">
                        {m.f1_score !== null ? m.f1_score.toFixed(3) : '—'}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                        {m.train_size} / {m.test_size}
                      </td>
                      <td className="py-2 pl-3 text-slate-500">{m.split_strategy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionPanel>

          <SectionPanel
            title="External Python / Google Colab Training & Artifact Integration"
            subtitle="Pandas, NumPy, and Scikit-learn training scripts, Colab notebooks, and FastAPI inference microservice"
            headerRight={
              user.role === 'admin' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer whitespace-nowrap">
                    <FileCode2 className="w-3.5 h-3.5" />
                    {artifactUploadBusy ? 'Validating Artifact...' : 'Import Scikit-learn Artifact'}
                    <input
                      type="file"
                      accept=".json"
                      disabled={artifactUploadBusy}
                      onChange={handleArtifactFileUpload}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowImport((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {showImport ? 'Cancel Metrics Form' : 'Log External Metrics'}
                  </button>
                </div>
              ) : undefined
            }
          >
            {showImport && user.role === 'admin' && (
              <form
                onSubmit={handleImportExternal}
                className="mb-5 pb-5 border-b border-slate-200 space-y-3"
              >
                <div className="text-xs font-semibold text-slate-900">
                  Import External Evaluation Record into SQLite (POST /api/models/import-external)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Task</label>
                    <select
                      value={importTask}
                      onChange={(e) =>
                        setImportTask(
                          e.target.value as 'footfall' | 'waiting_time' | 'sentiment_nlp'
                        )
                      }
                      className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="footfall">Footfall Forecasting</option>
                      <option value="waiting_time">Waiting Time Regression</option>
                      <option value="sentiment_nlp">Sentiment NLP</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Model Name
                    </label>
                    <input
                      required
                      value={importModelName}
                      onChange={(e) => setImportModelName(e.target.value)}
                      placeholder="e.g. XGBoost Regressor (Colab)"
                      className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Split Strategy
                    </label>
                    <input
                      value={importSplit}
                      onChange={(e) => setImportSplit(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {importTask === 'sentiment_nlp' ? (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Accuracy (0–1)
                        </label>
                        <input
                          required
                          type="number"
                          step="0.001"
                          min="0"
                          max="1"
                          value={importAccuracy}
                          onChange={(e) => setImportAccuracy(e.target.value)}
                          className="w-full h-9 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Macro F1 (0–1)
                        </label>
                        <input
                          required
                          type="number"
                          step="0.001"
                          min="0"
                          max="1"
                          value={importF1}
                          onChange={(e) => setImportF1(e.target.value)}
                          className="w-full h-9 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">MAE</label>
                        <input
                          required
                          type="number"
                          step="0.01"
                          min="0"
                          value={importMae}
                          onChange={(e) => setImportMae(e.target.value)}
                          className="w-full h-9 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">RMSE</label>
                        <input
                          required
                          type="number"
                          step="0.01"
                          min="0"
                          value={importRmse}
                          onChange={(e) => setImportRmse(e.target.value)}
                          className="w-full h-9 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">R²</label>
                        <input
                          required
                          type="number"
                          step="0.001"
                          min="-1"
                          max="1"
                          value={importR2}
                          onChange={(e) => setImportR2(e.target.value)}
                          className="w-full h-9 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                        />
                      </div>
                    </>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Train Rows
                    </label>
                    <input
                      required
                      type="number"
                      min="1"
                      value={importTrainSize}
                      onChange={(e) => setImportTrainSize(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Test Rows
                    </label>
                    <input
                      required
                      type="number"
                      min="1"
                      value={importTestSize}
                      onChange={(e) => setImportTestSize(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                </div>

                <div>
                  <button
                    type="submit"
                    disabled={importBusy}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
                  >
                    {importBusy ? 'Importing...' : 'Save External Model Metrics'}
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs text-slate-700 leading-relaxed">
              <div className="space-y-2">
                <div className="font-semibold text-slate-900">
                  Trained Models vs Synthetic Demonstration Data
                </div>
                <p>{data.externalColabIntegration.notes}</p>
                <p className="text-slate-500">
                  Runtime Status: Python <code className="font-mono">scikit-learn</code> is not
                  installed in this Node.js container (
                  <code className="font-mono">{data.runtimeEnvironment?.nodeVersion ?? 'Node.js'}</code>
                  ). Live predictions execute from the saved disk artifacts above, or forward to
                  FastAPI when <code className="font-mono">ML_SERVICE_URL</code> is configured (
                  {data.runtimeEnvironment?.externalFastApiConfigured
                    ? 'Configured'
                    : 'Not configured'}
                  ).
                </p>
              </div>
              <div className="space-y-2">
                <div className="font-semibold text-slate-900">
                  Google Colab Notebooks, Python Scripts & FastAPI Server
                </div>
                <ul className="space-y-1 text-slate-600">
                  {(data.externalColabIntegration.notebooks ?? []).map((nb) => (
                    <li key={nb.path}>
                      <span className="font-medium text-slate-800">{nb.title}:</span>{' '}
                      <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">{nb.path}</code>
                    </li>
                  ))}
                  <li>
                    <span className="font-medium text-slate-800">Footfall Trainer:</span>{' '}
                    <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">
                      {data.externalColabIntegration.footfallScriptPath}
                    </code>
                  </li>
                  <li>
                    <span className="font-medium text-slate-800">Waiting-Time Trainer:</span>{' '}
                    <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">
                      {data.externalColabIntegration.waitingTimeScriptPath}
                    </code>
                  </li>
                  <li>
                    <span className="font-medium text-slate-800">FastAPI Inference API:</span>{' '}
                    <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">
                      {data.externalColabIntegration.fastApiPath}
                    </code>
                  </li>
                </ul>
              </div>
            </div>
          </SectionPanel>
        </>
      ) : null}
    </div>
  );
}
