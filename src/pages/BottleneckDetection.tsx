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
import { api } from '../services/api';
import type { BranchRecord } from '../types/banking';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
  SectionPanel,
  SemanticText,
} from '../components/ui';

export function BottleneckDetection({ branches }: { branches: BranchRecord[] }) {
  const [branchId, setBranchId] = useState('ALL');
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getBottlenecks>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadBottlenecks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getBottlenecks(branchId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to detect service bottlenecks.');
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    loadBottlenecks();
  }, [loadBottlenecks]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Service Bottleneck Detection"
        subtitle="Statistical Z-score anomaly detection across all 9 banking service categories comparing waiting time, handling duration, queue length, and assigned staff."
        actions={
          <select
            aria-label="Filter bottlenecks by branch"
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="h-9 px-3 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Branches</option>
            {branches.map((b) => (
              <option key={b.branch_id} value={b.branch_id}>
                {b.branch_name}
              </option>
            ))}
          </select>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadBottlenecks} />}

      {loading && !data ? (
        <LoadingBlock rows={5} />
      ) : data ? (
        <>
          <SectionPanel
            title="Network Service Benchmarks: Waiting Time vs Service Duration"
            subtitle="Average customer wait time and counter handling time across all 9 supported services (minutes)"
          >
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.serviceBenchmarks}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="serviceCategory"
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    interval={0}
                    angle={-18}
                    textAnchor="end"
                    height={56}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} unit="m" />
                  <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="avgWaitTime"
                    name="Avg Waiting Time (min)"
                    fill="#dc2626"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    dataKey="avgServiceDuration"
                    name="Avg Service Duration (min)"
                    fill="#1d4ed8"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionPanel>

          <SectionPanel
            title={`Detected Operational Bottlenecks (${data.bottlenecks.length})`}
            subtitle="Flagged where branch-service wait significantly exceeds network baseline (Z ≥ 0.85), exceeds 24 min, or queue-to-staff ratio spikes"
          >
            {data.bottlenecks.length === 0 ? (
              <EmptyState
                title="No anomalous bottlenecks detected for this scope"
                description="All services at the selected branch are operating within normal wait-time variance."
              />
            ) : (
              <div className="divide-y divide-slate-200">
                {data.bottlenecks.map((bn) => (
                  <div key={bn.id} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          {bn.serviceCategory} — {bn.branchName}
                        </h3>
                        <div className="text-xs text-slate-500 font-mono mt-0.5">
                          <span>{bn.branchId}</span>
                          <span className="mx-1.5">·</span>
                          <span>Avg Wait: {bn.avgWaitTime}m</span>
                          <span className="mx-1.5">·</span>
                          <span>Network Mean: {bn.networkServiceAvgWait}m</span>
                          <span className="mx-1.5">·</span>
                          <span>Z-Score: {bn.waitZScore}</span>
                          <span className="mx-1.5">·</span>
                          <span>Peak Delay: {bn.peakDelayHour}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        <div className="text-right text-xs font-mono text-slate-600">
                          Queue {bn.currentQueueLength} / Staff {bn.assignedStaff}
                        </div>
                        <SemanticText level={bn.severity} label={`${bn.severity} Severity`} />
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 mt-2 leading-relaxed">{bn.explanation}</p>
                  </div>
                ))}
              </div>
            )}
          </SectionPanel>
        </>
      ) : null}
    </div>
  );
}
