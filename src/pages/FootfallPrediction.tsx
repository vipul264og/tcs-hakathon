import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { motion } from 'motion/react';
import { api } from '../services/api';
import type { BranchRecord } from '../types/banking';
import {
  AnimatedNumber,
  ErrorBanner,
  getTomorrowIso,
  MetricTile,
  PageHeader,
  SectionPanel,
  SemanticText,
  SkeletonCard,
  SkeletonChart,
} from '../components/ui';
import { springs, staggerContainer, staggerItem } from '../lib/motion';

export function FootfallPrediction({
  branches,
  defaultBranchId,
}: {
  branches: BranchRecord[];
  defaultBranchId?: string | null;
}) {
  const [branchId, setBranchId] = useState(defaultBranchId || branches[0]?.branch_id || '');
  const [targetDate, setTargetDate] = useState(getTomorrowIso());
  const [isHoliday, setIsHoliday] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof api.predictFootfall>> | null>(null);
  const [history, setHistory] = useState<
    Awaited<ReturnType<typeof api.getPredictionHistory>>['predictions']
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const prevDefaultRef = useRef<string | null | undefined>(defaultBranchId);

  useEffect(() => {
    if (prevDefaultRef.current !== defaultBranchId) {
      prevDefaultRef.current = defaultBranchId;
      if (defaultBranchId && branches.some((b) => b.branch_id === defaultBranchId)) {
        setBranchId(defaultBranchId);
      }
    }
  }, [defaultBranchId, branches]);

  useEffect(() => {
    if (branches.length === 0) return;
    setBranchId((current) => {
      if (current && branches.some((b) => b.branch_id === current)) return current;
      if (defaultBranchId && branches.some((b) => b.branch_id === defaultBranchId)) {
        return defaultBranchId;
      }
      return branches[0].branch_id;
    });
  }, [branches, defaultBranchId]);

  const loadPrediction = useCallback(async () => {
    if (!branchId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.predictFootfall({ branchId, date: targetDate, isHoliday });
      setData(res);
      const hist = await api.getPredictionHistory({ modelType: 'footfall' });
      setHistory(hist.predictions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run footfall prediction.');
    } finally {
      setLoading(false);
    }
  }, [branchId, targetDate, isHoliday]);

  useEffect(() => {
    loadPrediction();
  }, [loadPrediction]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer Footfall Prediction"
        subtitle="ML regression forecast trained on time-split historical visits, appointment schedules, calendar features, and lagged hourly traffic."
      />

      {/* Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
          <div>
            <label htmlFor="ff-branch" className="block text-xs font-medium text-slate-600 mb-1">
              Target Branch
            </label>
            <select
              id="ff-branch"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md"
            >
              {branches.map((b) => (
                <option key={b.branch_id} value={b.branch_id}>
                  {b.branch_name} ({b.branch_id})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ff-date" className="block text-xs font-medium text-slate-600 mb-1">
              Forecast Date
            </label>
            <input
              id="ff-date"
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="w-full h-9 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-600 mb-1">Day Type</span>
            <div
              role="group"
              aria-label="Day type selection"
              className="inline-flex h-9 w-full p-0.5 bg-slate-100 rounded-md border border-slate-200"
            >
              {[
                { label: 'Standard Day', value: false },
                { label: 'Bank Holiday', value: true },
              ].map((opt) => {
                const active = isHoliday === opt.value;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setIsHoliday(opt.value)}
                    className={`relative flex-1 text-xs font-medium rounded px-2 transition-colors ${
                      active ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="footfall-daytype-pill"
                        transition={springs.snappy}
                        className="absolute inset-0 bg-white rounded shadow-xs border border-slate-200/80"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="text-right">
            <button
              type="button"
              onClick={loadPrediction}
              className="h-9 px-4 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
            >
              Update Forecast
            </button>
          </div>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadPrediction} />}

      {loading && !data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <SkeletonCard key={idx} />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7">
              <SkeletonChart heightClass="h-80" />
            </div>
            <div className="lg:col-span-5">
              <SkeletonChart heightClass="h-80" />
            </div>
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
                label="Predicted Daily Customers"
                value={<AnimatedNumber value={data.forecast.totalExpectedCustomers} />}
                meta={`${data.branchName} · ${data.forecast.targetDate}`}
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Expected Traffic Level"
                value={data.forecast.dailyTrafficCategory}
                meta="Based on daily branch throughput bands"
                tone={
                  data.forecast.dailyTrafficCategory === 'Critical'
                    ? 'critical'
                    : data.forecast.dailyTrafficCategory === 'High'
                    ? 'warning'
                    : 'positive'
                }
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Predicted Peak Hours"
                value={data.forecast.peakHours.length > 0 ? data.forecast.peakHours.join(', ') : 'None'}
                meta="Hours exceeding 86% of daily maximum"
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Active Forecasting Model"
                value={data.forecast.modelName.replace(' Regressor', '')}
                meta={
                  data.forecast.modelProvenance
                    ? `${data.forecast.modelProvenance.source === 'python_sklearn_artifact' ? 'Scikit-learn Artifact' : data.forecast.modelProvenance.source === 'external_fastapi_service' ? 'FastAPI Scikit-learn' : 'Saved Trained Artifact'} · Pure ML Inference`
                    : 'Selected automatically via held-out R²'
                }
              />
            </motion.div>
          </motion.div>

          {data.forecast.modelProvenance && (
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-slate-900">Trained Model Provenance:</span>{' '}
                <span>{data.forecast.modelProvenance.trainingRuntime}</span>
                <span className="mx-1.5 text-slate-300">|</span>
                <code className="font-mono text-slate-700">
                  {data.forecast.modelProvenance.artifactPath}
                </code>
              </div>
              <div className="font-mono text-slate-500">
                Pure ML inference · Trained on synthetic demo corpus (
                {new Date(data.forecast.modelProvenance.trainedAt).toLocaleString()})
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7">
              <SectionPanel
                title="Hourly Customer Arrival Forecast"
                subtitle={data.forecast.confidenceNote}
              >
                <div className="h-80 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={data.forecast.hourlyForecast}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="hourLabel" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Area
                        type="monotone"
                        dataKey="upperBound"
                        name="Upper 90% Bound"
                        stroke="none"
                        fill="#dbeafe"
                        fillOpacity={0.7}
                      />
                      <Area
                        type="monotone"
                        dataKey="lowerBound"
                        name="Lower 90% Bound"
                        stroke="none"
                        fill="#ffffff"
                        fillOpacity={1}
                      />
                      <Bar
                        dataKey="scheduledAppointments"
                        name="Scheduled Appointments"
                        fill="#94a3b8"
                        barSize={18}
                        radius={[2, 2, 0, 0]}
                      />
                      <Line
                        type="monotone"
                        dataKey="expectedCustomers"
                        name="Predicted Customers"
                        stroke="#1d4ed8"
                        strokeWidth={2.5}
                        dot={{ r: 4 }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </SectionPanel>
            </div>

            <div className="lg:col-span-5">
              <SectionPanel
                title="Hourly Forecast Schedule"
                subtitle="Predicted arrivals, uncertainty range, and traffic category"
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 text-left font-medium">Hour</th>
                        <th className="py-2 text-right font-medium">Predicted</th>
                        <th className="py-2 text-right font-medium">90% Interval</th>
                        <th className="py-2 text-right font-medium">Appts</th>
                        <th className="py-2 text-right font-medium">Traffic</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.forecast.hourlyForecast.map((h) => (
                        <tr key={h.hour} className={h.isPeakHour ? 'bg-amber-50/50' : ''}>
                          <td className="py-2 font-mono text-slate-800">
                            {h.hourLabel} {h.isPeakHour ? '· Peak' : ''}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {h.expectedCustomers}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                            {h.lowerBound}–{h.upperBound}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums text-slate-600">
                            {h.scheduledAppointments}
                          </td>
                          <td className="py-2 text-right">
                            <SemanticText level={h.trafficCategory} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SectionPanel>
            </div>
          </div>

          <SectionPanel
            title={`Network-Wide Branch Footfall Comparison (${data.forecast.targetDate})`}
            subtitle="Predicted total daily visits across all fictional branches for the selected date"
          >
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.branchComparison.map((b) => ({
                    ...b,
                    shortName: b.branchName.split(' ').slice(0, 2).join(' '),
                  }))}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="shortName"
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    interval={0}
                    angle={-20}
                    textAnchor="end"
                    height={52}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                  <Bar
                    dataKey="expectedCustomers"
                    name="Predicted Daily Footfall"
                    fill="#1e3a8a"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionPanel>

          {history.length > 0 && (
            <SectionPanel
              title="Persisted Footfall Prediction Log"
              subtitle="Saved snapshots retrieved from the SQLite ml_predictions table"
            >
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 font-medium">Branch</th>
                      <th className="py-2 font-medium">Target Date</th>
                      <th className="py-2 text-right font-medium">Predicted Total</th>
                      <th className="py-2 text-right font-medium">Interval</th>
                      <th className="py-2 text-right font-medium">Traffic</th>
                      <th className="py-2 font-medium pl-3">Model</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {history.slice(0, 8).map((row) => (
                      <tr key={row.prediction_id}>
                        <td className="py-2 font-medium text-slate-900">{row.branch_name}</td>
                        <td className="py-2 font-mono text-slate-600">{row.target_date}</td>
                        <td className="py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {Math.round(row.predicted_value)}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                          {Math.round(row.lower_bound)}–{Math.round(row.upper_bound)}
                        </td>
                        <td className="py-2 text-right">
                          <SemanticText
                            level={
                              (row.category_label as 'Low' | 'Medium' | 'High' | 'Critical') ||
                              'Medium'
                            }
                          />
                        </td>
                        <td className="py-2 pl-3 text-slate-600">{row.model_name}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionPanel>
          )}
        </>
      ) : null}
    </div>
  );
}
