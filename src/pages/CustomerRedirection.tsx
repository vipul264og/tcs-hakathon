import React, { useEffect, useState, useCallback, useRef } from 'react';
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
import { motion } from 'motion/react';
import { api } from '../services/api';
import { SERVICE_CATEGORIES } from '../types/banking';
import type { BranchRecord, ServiceCategory } from '../types/banking';
import {
  AnimatedNumber,
  EmptyState,
  ErrorBanner,
  MetricTile,
  PageHeader,
  SectionPanel,
  SemanticText,
  SkeletonCard,
  SkeletonChart,
} from '../components/ui';
import { springs, staggerContainer, staggerItem } from '../lib/motion';

export function CustomerRedirection({
  branches,
  defaultBranchId,
}: {
  branches: BranchRecord[];
  defaultBranchId?: string | null;
}) {
  const [branchId, setBranchId] = useState(defaultBranchId || branches[0]?.branch_id || '');
  const [serviceCategory, setServiceCategory] = useState<ServiceCategory>('Loan processing');
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getRedirection>> | null>(null);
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

  const loadRedirection = useCallback(async () => {
    if (!branchId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getRedirection(branchId, serviceCategory);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compute redirection alternatives.');
    } finally {
      setLoading(false);
    }
  }, [branchId, serviceCategory]);

  useEffect(() => {
    loadRedirection();
  }, [loadRedirection]);

  const chartData = data
    ? [
        {
          name: `${data.sourceBranch.branchName.split(' ').slice(0, 2).join(' ')} (Selected)`,
          predictedWait: data.sourceBranch.predictedWaitMinutes,
          sampleTravel: 0,
        },
        ...data.recommendedAlternatives.map((alt) => ({
          name: alt.branchName.split(' ').slice(0, 2).join(' '),
          predictedWait: alt.predictedWaitMinutes,
          sampleTravel: alt.estimatedTravelMinutes,
        })),
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer Redirection Engine"
        subtitle="Compares predicted waiting time, queue depth, staff availability, and sample demonstration distances to suggest less crowded branches that strictly support the requested service."
      />

      {/* Selector */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label htmlFor="rd-branch" className="block text-xs font-medium text-slate-600 mb-1">
              Customer&apos;s Selected Branch
            </label>
            <select
              id="rd-branch"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md"
            >
              {branches.map((b) => (
                <option key={b.branch_id} value={b.branch_id}>
                  {b.branch_name} ({b.city})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rd-service" className="block text-xs font-medium text-slate-600 mb-1">
              Requested Service Category
            </label>
            <select
              id="rd-service"
              value={serviceCategory}
              onChange={(e) => setServiceCategory(e.target.value as ServiceCategory)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md"
            >
              {SERVICE_CATEGORIES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="text-right">
            <button
              type="button"
              onClick={loadRedirection}
              className="h-9 px-4 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800"
            >
              Evaluate Alternatives
            </button>
          </div>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadRedirection} />}

      {loading && !data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <SkeletonCard key={idx} />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5">
              <SkeletonChart />
            </div>
            <div className="lg:col-span-7">
              <SkeletonChart />
            </div>
          </div>
        </div>
      ) : data ? (
        <>
          {/* Clear Advisory Summary & Sample Distance Disclosure */}
          <div className="bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg p-5">
            <div className="text-xs font-medium text-blue-700 mb-1">
              Redirection Advisory · Human Approval Required
            </div>
            <p className="text-sm font-medium text-slate-900 leading-relaxed">
              {data.summaryRecommendation}
            </p>
            <p className="text-xs text-slate-500 mt-2">
              {data.distanceDisclaimer} · Strictly excluded {data.excludedUnsupportedBranches}{' '}
              branch(es) that do not support {data.requestedService}.
            </p>
          </div>

          <motion.div
            variants={staggerContainer}
            initial="hidden"
            animate="visible"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Selected Branch Predicted Wait"
                value={
                  data.sourceBranch.supportsService ? (
                    <AnimatedNumber
                      value={data.sourceBranch.predictedWaitMinutes}
                      decimals={1}
                      suffix=" min"
                    />
                  ) : (
                    'Unsupported'
                  )
                }
                meta={data.sourceBranch.branchName}
                tone={
                  !data.sourceBranch.supportsService || data.sourceBranch.waitCategory === 'Critical'
                    ? 'critical'
                    : data.sourceBranch.waitCategory === 'Long'
                    ? 'warning'
                    : 'default'
                }
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Best Alternative Wait"
                value={
                  data.recommendedAlternatives[0] ? (
                    <AnimatedNumber
                      value={data.recommendedAlternatives[0].predictedWaitMinutes}
                      decimals={1}
                      suffix=" min"
                    />
                  ) : (
                    'N/A'
                  )
                }
                meta={data.recommendedAlternatives[0]?.branchName ?? 'No eligible alternative'}
                tone="positive"
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Sample Distance to Best Alt"
                value={
                  data.recommendedAlternatives[0] ? (
                    <AnimatedNumber
                      value={data.recommendedAlternatives[0].sampleDistanceKm}
                      decimals={1}
                      suffix=" km"
                    />
                  ) : (
                    '—'
                  )
                }
                meta="Demo coordinates (not live GPS)"
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Eligible Supporting Branches"
                value={<AnimatedNumber value={data.recommendedAlternatives.length} />}
                meta={`${data.excludedUnsupportedBranches} excluded (service unavailable)`}
              />
            </motion.div>
          </motion.div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5">
              <SectionPanel
                title="Wait & Sample Travel Comparison"
                subtitle="Predicted waiting time plus estimated travel minutes (sample demo distances)"
              >
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 10, fill: '#64748b' }}
                        interval={0}
                        angle={-20}
                        textAnchor="end"
                        height={54}
                      />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} unit="m" />
                      <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar
                        dataKey="predictedWait"
                        name="Predicted Wait (min)"
                        stackId="a"
                        fill="#1d4ed8"
                      />
                      <Bar
                        dataKey="sampleTravel"
                        name="Sample Travel (min)"
                        stackId="a"
                        fill="#94a3b8"
                        radius={[3, 3, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </SectionPanel>
            </div>

            <div className="lg:col-span-7">
              <SectionPanel
                title={`Eligible Alternative Branches Supporting ${data.requestedService}`}
                subtitle="Ranked by combined predicted waiting time and sample distance"
              >
                {data.recommendedAlternatives.length === 0 ? (
                  <EmptyState
                    title="No eligible alternative branches found"
                    description={`No other branch in the dataset currently supports ${data.requestedService}.`}
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-3 font-medium">Alternative Branch</th>
                          <th className="py-2 px-2 text-right font-medium">Sample Dist</th>
                          <th className="py-2 px-2 text-right font-medium">Predicted Wait</th>
                          <th className="py-2 px-2 text-right font-medium">Queue</th>
                          <th className="py-2 px-2 text-right font-medium">Avail. Staff</th>
                          <th className="py-2 pl-2 text-right font-medium">Wait Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.recommendedAlternatives.map((alt, idx) => (
                          <tr key={alt.branchId} className={idx === 0 ? 'bg-emerald-50/40' : ''}>
                            <td className="py-2.5 pr-3">
                              <div className="font-medium text-slate-900">
                                {idx === 0 ? 'Top Match · ' : ''}
                                {alt.branchName}
                              </div>
                              <div className="text-slate-500 font-mono">
                                {alt.branchId} · {alt.city}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700">
                              {alt.sampleDistanceKm} km
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 min-w-[96px]">
                              <div>{alt.predictedWaitMinutes} min</div>
                              <div className="mt-1 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                <motion.div
                                  initial={{ width: 0 }}
                                  animate={{
                                    width: `${Math.min(
                                      100,
                                      Math.round(
                                        (alt.predictedWaitMinutes /
                                          Math.max(1, data.sourceBranch.predictedWaitMinutes || 40)) *
                                          100
                                      )
                                    )}%`,
                                  }}
                                  transition={springs.gentle}
                                  className={`h-full rounded-full ${
                                    idx === 0 ? 'bg-emerald-600' : 'bg-blue-600'
                                  }`}
                                />
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700">
                              {alt.currentQueueLength}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700">
                              {alt.availableStaff}
                            </td>
                            <td className="py-2.5 pl-2 text-right">
                              <SemanticText level={alt.waitCategory} label={`${alt.waitCategory} wait`} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </SectionPanel>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
