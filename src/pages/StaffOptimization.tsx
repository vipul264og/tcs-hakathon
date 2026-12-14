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
import { motion } from 'motion/react';
import { api } from '../services/api';
import type { AuthUser, BranchRecord, StaffAvailability } from '../types/banking';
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

export function StaffOptimization({
  user,
  branches,
}: {
  user: AuthUser;
  branches: BranchRecord[];
}) {
  const [targetDate, setTargetDate] = useState(getTomorrowIso());
  const [branchId, setBranchId] = useState(
    user.role === 'branch_manager' && user.assignedBranchId ? user.assignedBranchId : 'ALL'
  );
  const [availabilityFilter, setAvailabilityFilter] = useState('ALL');
  const [rosterSearch, setRosterSearch] = useState('');
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getStaffOptimization>> | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingEmp, setUpdatingEmp] = useState<string | null>(null);

  useEffect(() => {
    setBranchId(
      user.role === 'branch_manager' && user.assignedBranchId ? user.assignedBranchId : 'ALL'
    );
  }, [user.role, user.assignedBranchId]);

  const loadOptimization = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getStaffOptimization({
        date: targetDate,
        branchId,
        availability: availabilityFilter,
        search: rosterSearch,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load staff optimization.');
    } finally {
      setLoading(false);
    }
  }, [targetDate, branchId, availabilityFilter, rosterSearch]);

  useEffect(() => {
    loadOptimization();
  }, [loadOptimization]);

  const handleAvailabilityChange = async (employeeId: string, status: StaffAvailability) => {
    setUpdatingEmp(employeeId);
    setError(null);
    try {
      await api.updateStaffAvailability(employeeId, status);
      await loadOptimization();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update staff availability.');
    } finally {
      setUpdatingEmp(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff Optimization Engine"
        subtitle="Analyzes predicted customer footfall, service duration mix, and live staff availability to recommend optimal staffing. All staffing changes remain advisory and require manager approval."
      />

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label htmlFor="so-date" className="block text-xs font-medium text-slate-600 mb-1">
              Planning Date
            </label>
            <input
              id="so-date"
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="w-full h-9 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label htmlFor="so-branch" className="block text-xs font-medium text-slate-600 mb-1">
              Branch Scope
            </label>
            <select
              id="so-branch"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="ALL">All Branches</option>
              {branches.map((b) => (
                <option key={b.branch_id} value={b.branch_id}>
                  {b.branch_name}
                </option>
              ))}
            </select>
          </div>
          <div className="text-right">
            <button
              type="button"
              onClick={loadOptimization}
              className="h-9 px-4 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800"
            >
              Recalculate Staffing
            </button>
          </div>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadOptimization} />}

      {loading && !data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <SkeletonCard key={idx} />
            ))}
          </div>
          <SkeletonChart />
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
                label="Branches with Shortage"
                value={<AnimatedNumber value={data.summary.branchesWithShortage} />}
                meta={`Total shortage: ${data.summary.totalStaffShortage} staff`}
                tone={data.summary.branchesWithShortage > 0 ? 'critical' : 'positive'}
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Branches with Surplus"
                value={<AnimatedNumber value={data.summary.branchesWithSurplus} />}
                meta={`Reallocatable pool: ${data.summary.totalStaffSurplus} staff`}
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Network Avg Peak Utilization"
                value={<AnimatedNumber value={data.summary.avgUtilizationPct} suffix="%" />}
                meta="Target operating range: 70%–85%"
                tone={data.summary.avgUtilizationPct > 90 ? 'warning' : 'positive'}
              />
            </motion.div>
            <motion.div variants={staggerItem}>
              <MetricTile
                label="Planning Target Date"
                value={data.targetDate}
                meta="Advisory plan — no auto-scheduling"
              />
            </motion.div>
          </motion.div>

          <SectionPanel
            title="Current Available vs Recommended Staff by Branch"
            subtitle="Compares active shift availability against peak-hour workload demand"
          >
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.branches.map((b) => ({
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
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="currentAvailableStaff"
                    name="Current Active Staff"
                    fill="#475569"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    dataKey="recommendedStaff"
                    name="Recommended Staff"
                    fill="#1d4ed8"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionPanel>

          <SectionPanel
            title="Branch Staffing Recommendations"
            subtitle="Advisory shortage/surplus calculation based on predicted footfall and average service duration"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 pr-3 font-medium">Branch</th>
                    <th className="py-2.5 px-2 text-right font-medium">Current</th>
                    <th className="py-2.5 px-2 text-right font-medium">Recommended</th>
                    <th className="py-2.5 px-2 text-right font-medium">Gap</th>
                    <th className="py-2.5 px-2 text-right font-medium">Utilization</th>
                    <th className="py-2.5 px-2 font-medium">Peak Hours</th>
                    <th className="py-2.5 px-2 font-medium">Status</th>
                    <th className="py-2.5 pl-2 font-medium">Manager Advisory</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.branches.map((b) => (
                    <tr key={b.branchId} className="align-top">
                      <td className="py-3 pr-3 font-medium text-slate-900 whitespace-nowrap">
                        {b.branchName}
                        <div className="font-mono text-slate-400 font-normal">
                          {b.branchId} · {b.expectedDailyCustomers} exp. visits
                        </div>
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-700">
                        {b.currentAvailableStaff}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {b.recommendedStaff}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums font-semibold">
                        {b.staffGap > 0
                          ? `-${b.staffGap}`
                          : b.staffGap < 0
                          ? `+${Math.abs(b.staffGap)}`
                          : '0'}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-700 min-w-[100px]">
                        <div>{b.utilizationPct}%</div>
                        <div className="mt-1 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${Math.min(100, b.utilizationPct)}%` }}
                            transition={springs.gentle}
                            className={`h-full rounded-full ${
                              b.utilizationPct >= 95
                                ? 'bg-red-500'
                                : b.utilizationPct >= 80
                                ? 'bg-amber-500'
                                : 'bg-blue-600'
                            }`}
                          />
                        </div>
                      </td>
                      <td className="py-3 px-2 font-mono text-slate-600 whitespace-nowrap">
                        {b.peakHours.join(', ') || 'No peak spike'}
                      </td>
                      <td className="py-3 px-2">
                        <SemanticText level={b.status} />
                      </td>
                      <td className="py-3 pl-2 text-slate-600 max-w-sm leading-relaxed">
                        {b.advisoryNote}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionPanel>

          <SectionPanel
            title={`Live Staff Availability Roster (${data.staffRoster.length})`}
            subtitle="Update synthetic employee availability status (persisted to SQLite and immediately reflected in staffing utilization)"
            headerRight={
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  aria-label="Search staff roster"
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder="Search ID, role, service..."
                  className="h-8 w-44 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                />
                <select
                  aria-label="Filter staff by availability"
                  value={availabilityFilter}
                  onChange={(e) => setAvailabilityFilter(e.target.value)}
                  className="h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Available">Available</option>
                  <option value="Busy">Busy</option>
                  <option value="On Break">On Break</option>
                  <option value="Off Duty">Off Duty</option>
                </select>
              </div>
            }
          >
            {data.staffRoster.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No staff members match the active availability and search filters.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="sticky top-0 bg-white border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Employee ID</th>
                      <th className="py-2 px-2 font-medium">Branch</th>
                      <th className="py-2 px-2 font-medium">Role</th>
                      <th className="py-2 px-2 font-medium">Assigned Service</th>
                      <th className="py-2 px-2 font-medium">Shift</th>
                      <th className="py-2 pl-2 text-right font-medium">Availability</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.staffRoster.map((emp) => {
                      const canEdit =
                        user.role !== 'branch_manager' ||
                        !user.assignedBranchId ||
                        emp.branch_id === user.assignedBranchId;
                      return (
                        <tr key={emp.employee_id}>
                          <td className="py-2 pr-3 font-mono text-slate-700">{emp.employee_id}</td>
                          <td className="py-2 px-2 text-slate-800">{emp.branch_name}</td>
                          <td className="py-2 px-2 text-slate-600">{emp.staff_role}</td>
                          <td className="py-2 px-2 text-slate-700">{emp.assigned_service}</td>
                          <td className="py-2 px-2 font-mono text-slate-500">
                            {emp.shift_start}–{emp.shift_end}
                          </td>
                          <td className="py-2 pl-2 text-right">
                            <select
                              aria-label={`Availability for ${emp.employee_id}`}
                              disabled={!canEdit || updatingEmp === emp.employee_id}
                              value={emp.availability_status}
                              onChange={(e) =>
                                handleAvailabilityChange(
                                  emp.employee_id,
                                  e.target.value as StaffAvailability
                                )
                              }
                              className="h-7 px-2 text-xs border border-slate-300 rounded bg-white text-slate-800 disabled:opacity-50"
                            >
                              <option value="Available">Available</option>
                              <option value="Busy">Busy</option>
                              <option value="On Break">On Break</option>
                              <option value="Off Duty">Off Duty</option>
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SectionPanel>
        </>
      ) : null}
    </div>
  );
}
