import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { motion } from 'motion/react';
import { api } from '../services/api';
import { SERVICE_CATEGORIES } from '../types/banking';
import type { BranchRecord, ServiceCategory } from '../types/banking';
import {
  AnimatedNumber,
  ErrorBanner,
  MetricTile,
  PageHeader,
  SectionPanel,
  SemanticText,
  SkeletonCard,
  SkeletonChart,
} from '../components/ui';
import { springs, staggerContainer, staggerItem } from '../lib/motion';

export function WaitingTimePrediction({
  branches,
  defaultBranchId,
}: {
  branches: BranchRecord[];
  defaultBranchId?: string | null;
}) {
  const [branchId, setBranchId] = useState(defaultBranchId || branches[0]?.branch_id || '');
  const [serviceCategory, setServiceCategory] = useState<ServiceCategory>('Account opening');
  const [queueLength, setQueueLength] = useState<number | undefined>(undefined);
  const [availableEmployees, setAvailableEmployees] = useState<number | undefined>(undefined);
  const [activeCounters, setActiveCounters] = useState<number | undefined>(undefined);
  const [arrivalRate, setArrivalRate] = useState<number | undefined>(undefined);
  const [hour, setHour] = useState(12);

  const [data, setData] = useState<Awaited<ReturnType<typeof api.predictWaitingTime>> | null>(null);
  const [history, setHistory] = useState<
    Awaited<ReturnType<typeof api.getPredictionHistory>>['predictions']
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const prevDefaultRef = useRef<string | null | undefined>(defaultBranchId);
  const skipNextAutoFetchRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedBranch = branches.find((b) => b.branch_id === branchId) ?? null;
  const serviceSupportedByBranch =
    !selectedBranch || selectedBranch.available_services.includes(serviceCategory);

  useEffect(() => {
    if (prevDefaultRef.current !== defaultBranchId) {
      prevDefaultRef.current = defaultBranchId;
      if (defaultBranchId && branches.some((b) => b.branch_id === defaultBranchId)) {
        setBranchId(defaultBranchId);
        setQueueLength(undefined);
        setAvailableEmployees(undefined);
        setActiveCounters(undefined);
        setArrivalRate(undefined);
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

  const executePrediction = useCallback(
    async (params: {
      branchId: string;
      serviceCategory: ServiceCategory;
      queueLength?: number;
      availableEmployees?: number;
      activeCounters?: number;
      arrivalRate?: number;
      hour: number;
      hydrateFromLive?: boolean;
    }) => {
      if (!params.branchId) return;
      setLoading(true);
      setError(null);
      try {
        const res = await api.predictWaitingTime({
          branchId: params.branchId,
          serviceCategory: params.serviceCategory,
          queueLength: params.queueLength,
          availableEmployees: params.availableEmployees,
          activeCounters: params.activeCounters,
          arrivalRate: params.arrivalRate,
          hour: params.hour,
        });
        setData(res);
        if (params.hydrateFromLive) {
          // Avoid re-triggering the debounced slider effect immediately after hydrating live DB defaults
          skipNextAutoFetchRef.current = true;
          setQueueLength(res.liveBranchSnapshot.currentQueueLength);
          setAvailableEmployees(res.liveBranchSnapshot.availableEmployees);
          setActiveCounters(res.liveBranchSnapshot.activeCounters);
          setArrivalRate(res.liveBranchSnapshot.expectedArrivalRate);
        }

        const hist = await api.getPredictionHistory({ modelType: 'waiting_time' });
        setHistory(hist.predictions);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to predict waiting time.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // Run immediately when branch, service, or hour changes (hydrating live DB snapshot when sliders were cleared)
  useEffect(() => {
    if (!branchId) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const needsHydration =
      queueLength === undefined ||
      availableEmployees === undefined ||
      activeCounters === undefined ||
      arrivalRate === undefined;

    if (needsHydration) {
      executePrediction({
        branchId,
        serviceCategory,
        queueLength,
        availableEmployees,
        activeCounters,
        arrivalRate,
        hour,
        hydrateFromLive: true,
      });
      return;
    }

    if (skipNextAutoFetchRef.current) {
      skipNextAutoFetchRef.current = false;
      return;
    }

    // Debounce slider-driven adjustments so dragging ranges doesn't flood the API or prediction log
    debounceTimerRef.current = setTimeout(() => {
      executePrediction({
        branchId,
        serviceCategory,
        queueLength,
        availableEmployees,
        activeCounters,
        arrivalRate,
        hour,
      });
    }, 250);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [
    branchId,
    serviceCategory,
    queueLength,
    availableEmployees,
    activeCounters,
    arrivalRate,
    hour,
    executePrediction,
  ]);

  const handleManualRecalculate = () => {
    if (!branchId) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    executePrediction({
      branchId,
      serviceCategory,
      queueLength,
      availableEmployees,
      activeCounters,
      arrivalRate,
      hour,
    });
  };

  const handleBranchOrServiceChange = (nextBranch: string, nextService: ServiceCategory) => {
    const targetBranch = branches.find((b) => b.branch_id === nextBranch);
    let resolvedService = nextService;
    if (
      nextBranch !== branchId &&
      targetBranch &&
      targetBranch.available_services.length > 0 &&
      !targetBranch.available_services.includes(nextService)
    ) {
      resolvedService = targetBranch.available_services[0];
    }
    setBranchId(nextBranch);
    setServiceCategory(resolvedService);
    // Reset sliders to undefined so backend populates real live SQLite branch queue/staff snapshot
    setQueueLength(undefined);
    setAvailableEmployees(undefined);
    setActiveCounters(undefined);
    setArrivalRate(undefined);
  };

  const handleSyncLiveSnapshot = () => {
    if (!branchId) return;
    setQueueLength(undefined);
    setAvailableEmployees(undefined);
    setActiveCounters(undefined);
    setArrivalRate(undefined);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Waiting Time Prediction"
        subtitle="Dedicated regression model predicting customer wait duration from queue depth, staffing, active counters, service complexity, and arrival rate. Predicted values are explicitly separated from measured historical waits."
      />

      {/* Interactive Feature Simulator */}
      <SectionPanel
        title="Prediction Input Parameters"
        subtitle="Adjust live queue and staffing conditions to evaluate expected customer wait time"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="wt-branch" className="block text-xs font-medium text-slate-600 mb-1">
              Branch
            </label>
            <select
              id="wt-branch"
              value={branchId}
              onChange={(e) => handleBranchOrServiceChange(e.target.value, serviceCategory)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md"
            >
              {branches.map((b) => (
                <option key={b.branch_id} value={b.branch_id}>
                  {b.branch_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="wt-service" className="block text-xs font-medium text-slate-600 mb-1">
              Service Category
            </label>
            <select
              id="wt-service"
              value={serviceCategory}
              onChange={(e) =>
                handleBranchOrServiceChange(branchId, e.target.value as ServiceCategory)
              }
              className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md"
            >
              {SERVICE_CATEGORIES.map((s) => {
                const offered = !selectedBranch || selectedBranch.available_services.includes(s);
                return (
                  <option key={s} value={s}>
                    {offered ? s : `${s} (not offered at branch)`}
                  </option>
                );
              })}
            </select>
            {!serviceSupportedByBranch && (
              <p className="text-[11px] text-amber-700 mt-1">
                Simulation only: this service is not currently offered at {selectedBranch?.branch_name}.
              </p>
            )}
          </div>

          <div className="lg:col-span-2">
            <span className="block text-xs font-medium text-slate-600 mb-1">Time of Day</span>
            <div
              role="group"
              aria-label="Time of day"
              className="flex h-9 p-0.5 bg-slate-100 rounded-md border border-slate-200 overflow-x-auto"
            >
              {[9, 10, 11, 12, 13, 14, 15, 16].map((h) => {
                const active = hour === h;
                return (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setHour(h)}
                    className={`relative flex-1 min-w-[44px] text-xs font-mono font-medium rounded px-1.5 transition-colors ${
                      active ? 'text-slate-900' : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="wait-hour-pill"
                        transition={springs.snappy}
                        className="absolute inset-0 bg-white rounded shadow-xs border border-slate-200/80"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{String(h).padStart(2, '0')}:00</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="wt-queue" className="block text-xs font-medium text-slate-600 mb-1">
              Current Queue Length:{' '}
              <span className="font-mono font-semibold">{queueLength ?? '—'}</span>
            </label>
            <input
              id="wt-queue"
              type="range"
              min={0}
              max={35}
              value={queueLength ?? 0}
              onChange={(e) => setQueueLength(Number(e.target.value))}
              className="w-full accent-blue-700 mt-2"
            />
          </div>

          <div>
            <label htmlFor="wt-staff" className="block text-xs font-medium text-slate-600 mb-1">
              Available Employees:{' '}
              <span className="font-mono font-semibold">{availableEmployees ?? '—'}</span>
            </label>
            <input
              id="wt-staff"
              type="range"
              min={1}
              max={16}
              value={availableEmployees ?? 1}
              onChange={(e) => setAvailableEmployees(Number(e.target.value))}
              className="w-full accent-blue-700 mt-2"
            />
          </div>

          <div>
            <label htmlFor="wt-counters" className="block text-xs font-medium text-slate-600 mb-1">
              Active Service Counters:{' '}
              <span className="font-mono font-semibold">{activeCounters ?? '—'}</span>
            </label>
            <input
              id="wt-counters"
              type="range"
              min={1}
              max={12}
              value={activeCounters ?? 1}
              onChange={(e) => setActiveCounters(Number(e.target.value))}
              className="w-full accent-blue-700 mt-2"
            />
          </div>

          <div>
            <label htmlFor="wt-arrival" className="block text-xs font-medium text-slate-600 mb-1">
              Expected Arrival Rate:{' '}
              <span className="font-mono font-semibold">{arrivalRate ?? '—'}/hr</span>
            </label>
            <input
              id="wt-arrival"
              type="range"
              min={2}
              max={30}
              value={arrivalRate ?? 2}
              onChange={(e) => setArrivalRate(Number(e.target.value))}
              className="w-full accent-blue-700 mt-2"
            />
          </div>

          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={handleSyncLiveSnapshot}
              className="h-9 px-3 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 whitespace-nowrap"
            >
              Load Live DB
            </button>
            <button
              type="button"
              onClick={handleManualRecalculate}
              className="flex-1 h-9 px-3 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
            >
              Recalculate
            </button>
          </div>
        </div>
      </SectionPanel>

      {error && <ErrorBanner message={error} onRetry={handleManualRecalculate} />}

      {loading && !data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <SkeletonCard key={idx} />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SkeletonChart />
            <SkeletonChart />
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
                label="Predicted Waiting Time"
                value={
                  <AnimatedNumber value={data.prediction.predictedWaitMinutes} decimals={1} suffix=" min" />
                }
                meta={`Estimated range: ${data.prediction.lowerBound}–${data.prediction.upperBound} min`}
                tone={
                  data.prediction.waitCategory === 'Critical'
                    ? 'critical'
                    : data.prediction.waitCategory === 'Long'
                    ? 'warning'
                    : data.prediction.waitCategory === 'Moderate'
                    ? 'default'
                    : 'positive'
                }
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Waiting-Time Category"
                value={`${data.prediction.waitCategory} wait`}
                meta="Short <10m · Moderate 10–19m · Long 20–31m · Critical ≥32m"
                tone={
                  data.prediction.waitCategory === 'Critical'
                    ? 'critical'
                    : data.prediction.waitCategory === 'Long'
                    ? 'warning'
                    : 'positive'
                }
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Measured Historical Average"
                value={<AnimatedNumber value={data.prediction.historicalAvgWait} decimals={1} suffix=" min" />}
                meta={`Measured baseline for ${data.inputs.serviceCategory}`}
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Active Wait-Time Model"
                value={data.prediction.modelName.replace(' Regressor', '')}
                meta={
                  data.prediction.modelProvenance
                    ? `${data.prediction.modelProvenance.source === 'python_sklearn_artifact' ? 'Scikit-learn Artifact' : data.prediction.modelProvenance.source === 'external_fastapi_service' ? 'FastAPI Scikit-learn' : 'Saved Trained Artifact'} · Pure ML Inference`
                    : 'Trained on time-split visit records'
                }
              />
            </motion.div>
          </motion.div>

          {data.prediction.modelProvenance && (
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-slate-900">Trained Model Provenance:</span>{' '}
                <span>{data.prediction.modelProvenance.trainingRuntime}</span>
                <span className="mx-1.5 text-slate-300">|</span>
                <code className="font-mono text-slate-700">
                  {data.prediction.modelProvenance.artifactPath}
                </code>
              </div>
              <div className="font-mono text-slate-500">
                Pure ML inference (no heuristic blending) · Synthetic demo corpus (
                {new Date(data.prediction.modelProvenance.trainedAt).toLocaleString()})
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SectionPanel
              title="Measured Historical vs Predicted Hourly Wait"
              subtitle={`${data.inputs.branchName} — comparing actual measured averages with live scenario predictions`}
            >
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.hourlyTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="hourLabel" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} unit="m" />
                    <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Line
                      type="monotone"
                      dataKey="actualMeasuredWait"
                      name="Measured Historical Wait (min)"
                      stroke="#475569"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="predictedWait"
                      name="Predicted Scenario Wait (min)"
                      stroke="#dc2626"
                      strokeWidth={2.5}
                      strokeDasharray="5 4"
                      dot={{ r: 4 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </SectionPanel>

            <SectionPanel
              title="Branch-Level Measured vs Predicted Wait Comparison"
              subtitle="Network comparison showing current predicted load alongside measured averages"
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
                      angle={-22}
                      textAnchor="end"
                      height={54}
                    />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} unit="m" />
                    <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="actualMeasuredWait"
                      name="Measured Wait (min)"
                      fill="#64748b"
                      radius={[3, 3, 0, 0]}
                    />
                    <Bar
                      dataKey="predictedWait"
                      name="Predicted Wait (min)"
                      fill="#1d4ed8"
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionPanel>
          </div>

          <SectionPanel
            title="Branch Waiting-Time Classification Matrix"
            subtitle="Explicit semantic thresholds across all branches"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 font-medium">Branch</th>
                    <th className="py-2 text-right font-medium">Measured Avg Wait</th>
                    <th className="py-2 text-right font-medium">Predicted Wait</th>
                    <th className="py-2 text-right font-medium">Delta</th>
                    <th className="py-2 text-right font-medium">Category</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.branchComparison.map((b) => {
                    const delta = Number((b.predictedWait - b.actualMeasuredWait).toFixed(1));
                    return (
                      <tr key={b.branchId}>
                        <td className="py-2 font-medium text-slate-900">
                          {b.branchName}{' '}
                          <span className="font-mono text-slate-400">· {b.branchId}</span>
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-600">
                          {b.actualMeasuredWait} min
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {b.predictedWait} min
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-600">
                          {delta >= 0 ? `+${delta}` : delta} min
                        </td>
                        <td className="py-2 text-right">
                          <SemanticText level={b.waitCategory} label={`${b.waitCategory} wait`} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionPanel>

          {history.length > 0 && (
            <SectionPanel
              title="Persisted Waiting-Time Prediction Log"
              subtitle="Saved snapshots retrieved from the SQLite ml_predictions table"
            >
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 font-medium">Branch</th>
                      <th className="py-2 font-medium">Service</th>
                      <th className="py-2 font-medium">Hour</th>
                      <th className="py-2 text-right font-medium">Predicted Wait</th>
                      <th className="py-2 text-right font-medium">Range</th>
                      <th className="py-2 text-right font-medium">Category</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {history.slice(0, 8).map((row) => (
                      <tr key={row.prediction_id}>
                        <td className="py-2 font-medium text-slate-900">{row.branch_name}</td>
                        <td className="py-2 text-slate-700">{row.service_category ?? '—'}</td>
                        <td className="py-2 font-mono text-slate-600">
                          {String(row.target_hour).padStart(2, '0')}:00
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {row.predicted_value} min
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                          {row.lower_bound}–{row.upper_bound} min
                        </td>
                        <td className="py-2 text-right">
                          <SemanticText
                            level={
                              (row.category_label as 'Short' | 'Moderate' | 'Long' | 'Critical') ||
                              'Moderate'
                            }
                            label={`${row.category_label} wait`}
                          />
                        </td>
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
