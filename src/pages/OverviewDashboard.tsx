import React, { useEffect, useState, useCallback } from 'react';
import {
  Area,
  AreaChart,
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
import { RefreshCw } from 'lucide-react';
import { motion } from 'motion/react';
import { api } from '../services/api';
import { SERVICE_CATEGORIES } from '../types/banking';
import type { BranchRecord, DashboardOverviewResponse } from '../types/banking';
import {
  AnimatedNumber,
  EmptyState,
  ErrorBanner,
  MetricTile,
  PageHeader,
  SectionPanel,
  SkeletonCard,
  SkeletonChart,
} from '../components/ui';
import { staggerContainer, staggerItem } from '../lib/motion';

export function OverviewDashboard({
  branches,
  defaultBranchId,
}: {
  branches: BranchRecord[];
  defaultBranchId?: string | null;
}) {
  const [branchId, setBranchId] = useState<string>(defaultBranchId || 'ALL');
  const [serviceCategory, setServiceCategory] = useState<string>('ALL');
  const [timePeriod, setTimePeriod] = useState<string>('ALL');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [data, setData] = useState<DashboardOverviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBranchId(defaultBranchId || 'ALL');
  }, [defaultBranchId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDashboardOverview({
        branchId,
        serviceCategory,
        timePeriod,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard overview.');
    } finally {
      setLoading(false);
    }
  }, [branchId, serviceCategory, timePeriod, startDate, endDate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleResetFilters = () => {
    setBranchId(defaultBranchId || 'ALL');
    setServiceCategory('ALL');
    setTimePeriod('ALL');
    setStartDate('');
    setEndDate('');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Executive Operations Overview"
        subtitle="Network-wide customer footfall, waiting-time forecasts, staff availability, service mix, and customer satisfaction across fictional banking branches."
        actions={
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Data
          </button>
        }
      />

      {/* Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label htmlFor="dash-branch" className="block text-xs font-medium text-slate-600 mb-1">
              Branch
            </label>
            <select
              id="dash-branch"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">All Branches ({branches.length})</option>
              {branches.map((b) => (
                <option key={b.branch_id} value={b.branch_id}>
                  {b.branch_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="dash-service" className="block text-xs font-medium text-slate-600 mb-1">
              Service Category
            </label>
            <select
              id="dash-service"
              value={serviceCategory}
              onChange={(e) => setServiceCategory(e.target.value)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">All Services</option>
              {SERVICE_CATEGORIES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="dash-period" className="block text-xs font-medium text-slate-600 mb-1">
              Time Period
            </label>
            <select
              id="dash-period"
              value={timePeriod}
              onChange={(e) => setTimePeriod(e.target.value)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">Full Operating Day</option>
              <option value="morning">Morning (09:00–12:00)</option>
              <option value="midday">Midday Peak (12:00–15:00)</option>
              <option value="afternoon">Afternoon (15:00–18:00)</option>
            </select>
          </div>

          <div>
            <label htmlFor="dash-start" className="block text-xs font-medium text-slate-600 mb-1">
              Start Date
            </label>
            <input
              id="dash-start"
              type="date"
              value={startDate || data?.filtersApplied.startDate || ''}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full h-9 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="dash-end" className="block text-xs font-medium text-slate-600 mb-1">
              End Date
            </label>
            <input
              id="dash-end"
              type="date"
              value={endDate || data?.filtersApplied.endDate || ''}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full h-9 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <button
              type="button"
              onClick={handleResetFilters}
              className="w-full h-9 px-3 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              Reset Filters
            </button>
          </div>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {loading && !data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
            {Array.from({ length: 9 }).map((_, idx) => (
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
          {/* 9 Executive KPI Tiles */}
          <motion.div
            variants={staggerContainer}
            initial="hidden"
            animate="visible"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4"
          >
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Total Branches"
                value={<AnimatedNumber value={data.kpis.totalBranches} />}
                meta="Active monitored locations"
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Customers Served"
                value={<AnimatedNumber value={data.kpis.totalCustomersServed} />}
                meta={`${data.filtersApplied.startDate} to ${data.filtersApplied.endDate}`}
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Expected Next-Day Footfall"
                value={<AnimatedNumber value={data.kpis.expectedDailyFootfall} />}
                meta="ML forecast across scope"
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Average Waiting Time"
                value={<AnimatedNumber value={data.kpis.avgWaitingTime} decimals={1} suffix=" min" />}
                meta="Measured visit average"
                tone={
                  data.kpis.avgWaitingTime >= 24
                    ? 'critical'
                    : data.kpis.avgWaitingTime >= 15
                    ? 'warning'
                    : 'positive'
                }
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Average Service Time"
                value={<AnimatedNumber value={data.kpis.avgServiceTime} decimals={1} suffix=" min" />}
                meta="Counter handling duration"
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Staff Availability"
                value={
                  <>
                    <AnimatedNumber value={data.kpis.availableStaff} />
                    {' / '}
                    <AnimatedNumber value={data.kpis.totalStaff} />
                  </>
                }
                meta={`${Math.round((data.kpis.availableStaff / Math.max(1, data.kpis.totalStaff)) * 100)}% active on shift`}
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="High-Traffic Branches"
                value={<AnimatedNumber value={data.kpis.highTrafficBranches} />}
                meta="Predicted High or Critical load"
                tone={data.kpis.highTrafficBranches >= 3 ? 'warning' : 'default'}
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Customer Satisfaction"
                value={
                  <AnimatedNumber
                    value={data.kpis.customerSatisfactionScore}
                    decimals={2}
                    suffix=" / 5"
                  />
                }
                meta="NLP-scored feedback average"
                tone={
                  data.kpis.customerSatisfactionScore >= 3.8
                    ? 'positive'
                    : data.kpis.customerSatisfactionScore >= 3.0
                    ? 'warning'
                    : 'critical'
                }
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Active Unread Alerts"
                value={<AnimatedNumber value={data.kpis.activeAlertsCount} />}
                meta="Pending operational review"
                tone={data.kpis.activeAlertsCount > 0 ? 'critical' : 'positive'}
              />
            </motion.div>
          </motion.div>

          {data.kpis.totalCustomersServed === 0 ? (
            <EmptyState
              title="No visit records match the selected filters"
              description="Adjust the date range, branch, service category, or time period to view traffic charts."
              action={
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800"
                >
                  Clear All Filters
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Chart 1: Footfall over time */}
              <SectionPanel
                title="Customer Footfall Over Time"
                subtitle="Daily measured customer visits and average wait time"
              >
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.charts.footfallOverTime}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '6px',
                          borderColor: '#cbd5e1',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Area
                        type="monotone"
                        dataKey="visits"
                        name="Daily Visits"
                        stroke="#1d4ed8"
                        fill="#dbeafe"
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </SectionPanel>

              {/* Chart 2: Branch-wise traffic comparison */}
              <SectionPanel
                title="Branch-Wise Traffic Comparison"
                subtitle="Period total visits vs ML-predicted next-day footfall"
              >
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.charts.branchTrafficComparison.map((b) => ({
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
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="visits" name="Measured Visits" fill="#1e3a8a" radius={[3, 3, 0, 0]} />
                      <Bar
                        dataKey="expectedFootfall"
                        name="Next-Day Forecast"
                        fill="#3b82f6"
                        radius={[3, 3, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </SectionPanel>

              {/* Chart 3: Average waiting time by branch (Measured vs Predicted) */}
              <SectionPanel
                title="Average Waiting Time by Branch"
                subtitle="Measured historical wait time vs ML-predicted current wait (minutes)"
              >
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.charts.avgWaitByBranch.map((b) => ({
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
                        dataKey="actualWait"
                        name="Measured Avg Wait (min)"
                        fill="#475569"
                        radius={[3, 3, 0, 0]}
                      />
                      <Bar
                        dataKey="predictedWait"
                        name="Predicted Wait (min)"
                        fill="#d97706"
                        radius={[3, 3, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </SectionPanel>

              {/* Chart 4: Service category distribution */}
              <SectionPanel
                title="Service Category Distribution"
                subtitle="Customer volume and average wait across supported banking services"
              >
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.charts.serviceDistribution} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis type="number" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis
                        type="category"
                        dataKey="service"
                        width={135}
                        tick={{ fontSize: 11, fill: '#334155' }}
                      />
                      <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="count" name="Visit Count" fill="#2563eb" radius={[0, 3, 3, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </SectionPanel>

              {/* Chart 5: Staff utilization */}
              <SectionPanel
                title="Projected Peak Staff Utilization"
                subtitle="Branch-level workload utilization percentage (target band 70–85%)"
              >
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.charts.staffUtilization.map((s) => ({
                        ...s,
                        shortName: s.branchName.split(' ').slice(0, 2).join(' '),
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
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} unit="%" />
                      <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                      <Bar
                        dataKey="utilizationPct"
                        name="Peak Utilization %"
                        fill="#0f172a"
                        radius={[3, 3, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </SectionPanel>

              {/* Chart 6: Customer satisfaction trends */}
              <SectionPanel
                title="Customer Satisfaction Trends"
                subtitle="Daily average rating (1–5 scale) from anonymized customer feedback"
              >
                <div className="h-72 w-full">
                  {data.charts.satisfactionTrends.length === 0 ? (
                    <EmptyState
                      title="No feedback records in range"
                      description="Submit customer feedback or expand the date filter to plot satisfaction trends."
                    />
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.charts.satisfactionTrends}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                        <YAxis domain={[1, 5]} tick={{ fontSize: 11, fill: '#64748b' }} />
                        <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Line
                          type="monotone"
                          dataKey="avgScore"
                          name="Avg Satisfaction (1–5)"
                          stroke="#16a34a"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </SectionPanel>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
