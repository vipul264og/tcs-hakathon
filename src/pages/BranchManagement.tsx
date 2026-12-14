import React, { useEffect, useState, useCallback } from 'react';
import { Plus, Search, Trash2, Calendar, Pencil, Check } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../services/api';
import { SERVICE_CATEGORIES } from '../types/banking';
import type {
  AppointmentRecord,
  AuthUser,
  BranchRecord,
  ServiceCategory,
  StaffAvailability,
} from '../types/banking';
import {
  AnimatedNumber,
  EmptyState,
  ErrorBanner,
  getTomorrowIso,
  MetricTile,
  PageHeader,
  SectionPanel,
  SemanticText,
  SkeletonCard,
} from '../components/ui';
import { springs, staggerContainer, staggerItem } from '../lib/motion';

export function BranchManagement({
  user,
  branches,
  onBranchesChanged,
}: {
  user: AuthUser;
  branches: BranchRecord[];
  onBranchesChanged: () => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [directoryBranches, setDirectoryBranches] = useState<BranchRecord[]>(branches);
  const [cities, setCities] = useState<string[]>(
    Array.from(new Set(branches.map((b) => b.city))).sort()
  );
  const [selectedBranchId, setSelectedBranchId] = useState<string>(branches[0]?.branch_id || '');
  const [detail, setDetail] = useState<{
    branch: BranchRecord;
    staff: Array<{
      employee_id: string;
      staff_role: string;
      assigned_service: ServiceCategory;
      shift_start: string;
      shift_end: string;
      availability_status: StaffAvailability;
    }>;
    queues: Array<{
      queue_id: string;
      service_category: ServiceCategory;
      current_queue_length: number;
      active_counters: number;
      available_staff: number;
      timestamp: string;
    }>;
    appointments: AppointmentRecord[];
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingBranch, setEditingBranch] = useState(false);
  const [confirmDeleteBranchId, setConfirmDeleteBranchId] = useState<string | null>(null);

  // Create branch form state (Admin only)
  const [newName, setNewName] = useState('');
  const [newCity, setNewCity] = useState('Metro Core');
  const [newAddress, setNewAddress] = useState('');
  const [newLat, setNewLat] = useState('40.7350');
  const [newLng, setNewLng] = useState('-73.9910');
  const [newStaffCount, setNewStaffCount] = useState('8');
  const [newHours, setNewHours] = useState('09:00 - 17:00');
  const [newServices, setNewServices] = useState<ServiceCategory[]>([
    'Cash deposit',
    'Cash withdrawal',
    'Account opening',
    'KYC updates',
    'Customer support',
  ]);
  const [creating, setCreating] = useState(false);

  // Edit branch form state (Admin only)
  const [editName, setEditName] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editHours, setEditHours] = useState('');
  const [editStaffCount, setEditStaffCount] = useState('8');
  const [editServices, setEditServices] = useState<ServiceCategory[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  // Live queue inline edit state
  const [queueDrafts, setQueueDrafts] = useState<
    Record<string, { queue: number; counters: number; staff: number }>
  >({});
  const [savingQueueId, setSavingQueueId] = useState<string | null>(null);

  // New appointment state
  const [apptDate, setApptDate] = useState(getTomorrowIso());
  const [apptTime, setApptTime] = useState('10:30');
  const [apptService, setApptService] = useState<ServiceCategory>('Account opening');
  const [apptSaving, setApptSaving] = useState(false);

  const loadDirectory = useCallback(async () => {
    try {
      const res = await api.getBranches({ city: cityFilter, search });
      setDirectoryBranches(res.branches);
      if (res.cities && res.cities.length > 0) {
        setCities(res.cities);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to query branches.');
    }
  }, [cityFilter, search]);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory, branches]);

  const loadDetail = useCallback(async (branchId: string) => {
    if (!branchId) return;
    setLoadingDetail(true);
    setError(null);
    try {
      const res = await api.getBranchDetail(branchId);
      setDetail(res);
      setEditingBranch(false);
      setEditName(res.branch.branch_name);
      setEditCity(res.branch.city);
      setEditAddress(res.branch.address);
      setEditHours(res.branch.operating_hours);
      setEditStaffCount(String(res.branch.total_staff));
      setEditServices(res.branch.available_services);
      const drafts: Record<string, { queue: number; counters: number; staff: number }> = {};
      for (const q of res.queues) {
        drafts[q.queue_id] = {
          queue: q.current_queue_length,
          counters: q.active_counters,
          staff: q.available_staff,
        };
      }
      setQueueDrafts(drafts);
      if (res.branch.available_services.length > 0) {
        setApptService(res.branch.available_services[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load branch details.');
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    if (selectedBranchId && branches.some((b) => b.branch_id === selectedBranchId)) {
      loadDetail(selectedBranchId);
    } else if (branches.length > 0) {
      setSelectedBranchId(branches[0].branch_id);
    }
  }, [selectedBranchId, branches, loadDetail]);

  const toggleService = (
    svc: ServiceCategory,
    setter: React.Dispatch<React.SetStateAction<ServiceCategory[]>>
  ) => {
    setter((prev) => (prev.includes(svc) ? prev.filter((s) => s !== svc) : [...prev, svc]));
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const created = await api.createBranch({
        branch_name: newName,
        city: newCity,
        address: newAddress,
        latitude: Number(newLat),
        longitude: Number(newLng),
        total_staff: Number(newStaffCount),
        operating_hours: newHours,
        available_services: newServices,
      });
      await onBranchesChanged();
      setSelectedBranchId(created.branch_id);
      setShowCreateForm(false);
      setNewName('');
      setNewAddress('');
      setNotice(`Branch "${created.branch_name}" saved to SQLite.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create branch.');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveBranchEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSavingEdit(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateBranch(detail.branch.branch_id, {
        branch_name: editName,
        city: editCity,
        address: editAddress,
        operating_hours: editHours,
        total_staff: Number(editStaffCount),
        available_services: editServices,
      });
      await onBranchesChanged();
      await loadDetail(detail.branch.branch_id);
      setEditingBranch(false);
      setNotice('Branch configuration updated in SQLite.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update branch.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteBranch = async (branchId: string) => {
    setError(null);
    setNotice(null);
    try {
      await api.deleteBranch(branchId);
      setConfirmDeleteBranchId(null);
      await onBranchesChanged();
      const remaining = branches.filter((b) => b.branch_id !== branchId);
      setSelectedBranchId(remaining[0]?.branch_id || '');
      setNotice(`Branch ${branchId} deleted from SQLite.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete branch.');
    }
  };

  const handleSaveQueue = async (queueId: string) => {
    const draft = queueDrafts[queueId];
    if (!draft) return;
    setSavingQueueId(queueId);
    setError(null);
    setNotice(null);
    try {
      await api.updateQueue(queueId, {
        current_queue_length: draft.queue,
        active_counters: draft.counters,
        available_staff: draft.staff,
      });
      await Promise.all([loadDetail(selectedBranchId), onBranchesChanged()]);
      setNotice('Live queue snapshot persisted to SQLite.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update queue record.');
    } finally {
      setSavingQueueId(null);
    }
  };

  const handleAddAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBranchId) return;
    setApptSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.createAppointment({
        branch_id: selectedBranchId,
        appointment_date: apptDate,
        appointment_time: apptTime,
        service_category: apptService,
      });
      await loadDetail(selectedBranchId);
      setNotice('Appointment scheduled in SQLite.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule appointment.');
    } finally {
      setApptSaving(false);
    }
  };

  const handleUpdateApptStatus = async (id: string, status: string) => {
    try {
      await api.updateAppointmentStatus(id, status);
      await loadDetail(selectedBranchId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update appointment.');
    }
  };

  const canEditQueues =
    detail &&
    (user.role !== 'branch_manager' ||
      !user.assignedBranchId ||
      detail.branch.branch_id === user.assignedBranchId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Branch Management"
        subtitle="Inspect and update fictional branch service capabilities, live queue snapshots, assigned staff, and upcoming customer appointments."
        actions={
          user.role === 'admin' ? (
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {showCreateForm ? 'Close Form' : 'Add Branch'}
            </button>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} />}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-4 py-3 text-xs">
          {notice}
        </div>
      )}

      {/* Network Summary KPI Grid */}
      <motion.div
        variants={staggerContainer}
        initial="hidden"
        animate="visible"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <motion.div variants={staggerItem}>
          <MetricTile
            label="Monitored Branches"
            value={<AnimatedNumber value={directoryBranches.length} />}
            meta={`${cities.length} city zones`}
          />
        </motion.div>
        <motion.div variants={staggerItem}>
          <MetricTile
            label="Active Staff on Shift"
            value={
              <>
                <AnimatedNumber
                  value={directoryBranches.reduce((s, b) => s + (b.available_staff_count ?? 0), 0)}
                />
                {' / '}
                <AnimatedNumber
                  value={directoryBranches.reduce((s, b) => s + b.total_staff, 0)}
                />
              </>
            }
            meta="Across filtered directory"
          />
        </motion.div>
        <motion.div variants={staggerItem}>
          <MetricTile
            label="Live Queue Total"
            value={
              <AnimatedNumber
                value={directoryBranches.reduce((s, b) => s + (b.current_queue_total ?? 0), 0)}
              />
            }
            meta="Customers currently waiting"
          />
        </motion.div>
        <motion.div variants={staggerItem}>
          <MetricTile
            label="High / Critical Load"
            value={
              <AnimatedNumber
                value={
                  directoryBranches.filter(
                    (b) => b.traffic_status === 'High' || b.traffic_status === 'Critical'
                  ).length
                }
              />
            }
            meta="Branches needing attention"
            tone={
              directoryBranches.some((b) => b.traffic_status === 'Critical')
                ? 'critical'
                : 'default'
            }
          />
        </motion.div>
      </motion.div>

      <AnimatePresence>
        {showCreateForm && user.role === 'admin' && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={springs.snappy}
          >
            <SectionPanel
          title="Register New Demonstration Branch"
          subtitle="Administrator action — creates branch record, initial staff roster, and queue rows in SQLite"
        >
          <form onSubmit={handleCreateBranch} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Branch Name</label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., Lakeside Financial Center"
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">City / Zone</label>
                <input
                  required
                  value={newCity}
                  onChange={(e) => setNewCity(e.target.value)}
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <input
                  required
                  value={newAddress}
                  onChange={(e) => setNewAddress(e.target.value)}
                  placeholder="240 Harbor Plaza"
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Sample Latitude
                </label>
                <input
                  required
                  type="number"
                  step="0.0001"
                  value={newLat}
                  onChange={(e) => setNewLat(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Sample Longitude
                </label>
                <input
                  required
                  type="number"
                  step="0.0001"
                  value={newLng}
                  onChange={(e) => setNewLng(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Total Staff</label>
                  <input
                    required
                    type="number"
                    min={1}
                    max={100}
                    value={newStaffCount}
                    onChange={(e) => setNewStaffCount(e.target.value)}
                    className="w-full h-9 px-3 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Hours</label>
                  <input
                    required
                    value={newHours}
                    onChange={(e) => setNewHours(e.target.value)}
                    className="w-full h-9 px-3 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-700 mb-2">Supported Services</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {SERVICE_CATEGORIES.map((svc) => (
                  <label
                    key={svc}
                    className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={newServices.includes(svc)}
                      onChange={() => toggleService(svc, setNewServices)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    <span>{svc}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating || newServices.length === 0}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
              >
                {creating ? 'Creating...' : 'Save Branch'}
              </button>
            </div>
          </form>
        </SectionPanel>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Directory + Detail Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7">
          <SectionPanel
            title="Branch Directory"
            subtitle="Backend-filtered SQLite directory — select any row to inspect or edit live queues and appointments"
            headerRight={
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search branch..."
                    className="h-8 pl-8 pr-3 text-xs border border-slate-300 rounded-md w-44"
                  />
                </div>
                <select
                  aria-label="Filter branches by city zone"
                  value={cityFilter}
                  onChange={(e) => setCityFilter(e.target.value)}
                  className="h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="ALL">All Zones</option>
                  {cities.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            }
          >
            {directoryBranches.length === 0 ? (
              <EmptyState
                title="No matching branches"
                description="Try clearing your search or zone filter."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2.5 pr-3 font-medium">Branch</th>
                      <th className="py-2.5 px-2 font-medium text-right">Daily Visits</th>
                      <th className="py-2.5 px-2 font-medium text-right">Avg Wait</th>
                      <th className="py-2.5 px-2 font-medium text-right">Queue</th>
                      <th className="py-2.5 px-2 font-medium text-right">Active Staff</th>
                      <th className="py-2.5 pl-2 font-medium text-right">Traffic</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {directoryBranches.map((b) => {
                      const isSelected = b.branch_id === selectedBranchId;
                      return (
                        <tr
                          key={b.branch_id}
                          onClick={() => setSelectedBranchId(b.branch_id)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-slate-900">{b.branch_name}</div>
                            <div className="text-xs text-slate-500">
                              <span className="font-mono">{b.branch_id}</span>
                              <span className="mx-1.5">·</span>
                              <span>{b.city}</span>
                              <span className="mx-1.5">·</span>
                              <span>{b.available_services.length} services</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700">
                            {b.recent_daily_footfall ?? 0}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700">
                            {b.avg_wait_time ?? 0}m
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700">
                            {b.current_queue_total ?? 0}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700">
                            {b.available_staff_count ?? 0}/{b.total_staff}
                          </td>
                          <td className="py-2.5 pl-2 text-right">
                            <SemanticText level={b.traffic_status || 'Medium'} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SectionPanel>
        </div>

        <div className="lg:col-span-5 space-y-6">
          <AnimatePresence mode="wait">
            {loadingDetail ? (
              <motion.div
                key="branch-detail-loading"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-4"
              >
                <SkeletonCard lines={3} />
                <SkeletonCard lines={3} />
              </motion.div>
            ) : detail ? (
              <motion.div
                key={detail.branch.branch_id}
                initial={{ opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={springs.snappy}
                className="space-y-6"
              >
              <SectionPanel
                title={detail.branch.branch_name}
                subtitle={`${detail.branch.branch_id} · ${detail.branch.address} · ${detail.branch.operating_hours}`}
                headerRight={
                  user.role === 'admin' ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingBranch((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 border border-slate-300 rounded-md"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        {editingBranch ? 'Close' : 'Edit'}
                      </button>
                      {branches.length > 1 &&
                        (confirmDeleteBranchId === detail.branch.branch_id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteBranch(detail.branch.branch_id)}
                              className="px-2.5 py-1.5 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-md whitespace-nowrap"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBranchId(null)}
                              className="px-2 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBranchId(detail.branch.branch_id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 border border-red-200 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        ))}
                    </div>
                  ) : undefined
                }
              >
                <div className="space-y-4">
                  {editingBranch && user.role === 'admin' ? (
                    <form
                      onSubmit={handleSaveBranchEdit}
                      className="space-y-3 pb-4 border-b border-slate-200"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          required
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          placeholder="Branch Name"
                          className="h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                        />
                        <input
                          required
                          value={editCity}
                          onChange={(e) => setEditCity(e.target.value)}
                          placeholder="City / Zone"
                          className="h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                        />
                        <input
                          required
                          value={editAddress}
                          onChange={(e) => setEditAddress(e.target.value)}
                          placeholder="Address"
                          className="h-8 px-2.5 text-xs border border-slate-300 rounded-md sm:col-span-2"
                        />
                        <input
                          required
                          value={editHours}
                          onChange={(e) => setEditHours(e.target.value)}
                          placeholder="Operating Hours"
                          className="h-8 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                        />
                        <input
                          required
                          type="number"
                          min={1}
                          max={100}
                          value={editStaffCount}
                          onChange={(e) => setEditStaffCount(e.target.value)}
                          placeholder="Total Staff"
                          className="h-8 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {SERVICE_CATEGORIES.map((svc) => (
                          <label
                            key={svc}
                            className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={editServices.includes(svc)}
                              onChange={() => toggleService(svc, setEditServices)}
                              className="rounded border-slate-300 text-blue-700"
                            />
                            <span className="truncate">{svc}</span>
                          </label>
                        ))}
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingBranch(false)}
                          className="px-3 py-1.5 text-xs text-slate-700 bg-slate-100 rounded-md"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingEdit || editServices.length === 0}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
                        >
                          {savingEdit ? 'Saving...' : 'Save Changes'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div>
                      <div className="text-xs font-medium text-slate-500 mb-1">
                        Supported Services ({detail.branch.available_services.length})
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">
                        {detail.branch.available_services.join(' · ')}
                      </p>
                    </div>
                  )}

                  <div className="border-t border-slate-100 pt-3">
                    <div className="text-xs font-medium text-slate-500 mb-2">
                      Live Queue Snapshot (Editable · Persists to SQLite)
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-slate-500 border-b border-slate-100">
                            <th className="py-1.5 text-left font-medium">Service</th>
                            <th className="py-1.5 text-right font-medium">Queue</th>
                            <th className="py-1.5 text-right font-medium">Counters</th>
                            <th className="py-1.5 text-right font-medium">Staff</th>
                            {canEditQueues && <th className="py-1.5 text-right font-medium">Save</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {detail.queues.map((q) => {
                            const d = queueDrafts[q.queue_id] ?? {
                              queue: q.current_queue_length,
                              counters: q.active_counters,
                              staff: q.available_staff,
                            };
                            const isDirty =
                              d.queue !== q.current_queue_length ||
                              d.counters !== q.active_counters ||
                              d.staff !== q.available_staff;
                            return (
                              <tr key={q.queue_id}>
                                <td className="py-1.5 text-slate-800 pr-2">{q.service_category}</td>
                                <td className="py-1.5 text-right">
                                  <input
                                    type="number"
                                    min={0}
                                    max={120}
                                    disabled={!canEditQueues}
                                    aria-label={`Queue length for ${q.service_category}`}
                                    value={d.queue}
                                    onChange={(e) =>
                                      setQueueDrafts((prev) => ({
                                        ...prev,
                                        [q.queue_id]: { ...d, queue: Math.max(0, Number(e.target.value)) },
                                      }))
                                    }
                                    className="w-12 h-7 px-1 text-right font-mono tabular-nums border border-slate-200 rounded bg-white disabled:bg-slate-50"
                                  />
                                </td>
                                <td className="py-1.5 text-right">
                                  <input
                                    type="number"
                                    min={1}
                                    max={30}
                                    disabled={!canEditQueues}
                                    aria-label={`Active counters for ${q.service_category}`}
                                    value={d.counters}
                                    onChange={(e) =>
                                      setQueueDrafts((prev) => ({
                                        ...prev,
                                        [q.queue_id]: { ...d, counters: Math.max(1, Number(e.target.value)) },
                                      }))
                                    }
                                    className="w-12 h-7 px-1 text-right font-mono tabular-nums border border-slate-200 rounded bg-white disabled:bg-slate-50"
                                  />
                                </td>
                                <td className="py-1.5 text-right">
                                  <input
                                    type="number"
                                    min={0}
                                    max={50}
                                    disabled={!canEditQueues}
                                    aria-label={`Available staff for ${q.service_category}`}
                                    value={d.staff}
                                    onChange={(e) =>
                                      setQueueDrafts((prev) => ({
                                        ...prev,
                                        [q.queue_id]: { ...d, staff: Math.max(0, Number(e.target.value)) },
                                      }))
                                    }
                                    className="w-12 h-7 px-1 text-right font-mono tabular-nums border border-slate-200 rounded bg-white disabled:bg-slate-50"
                                  />
                                </td>
                                {canEditQueues && (
                                  <td className="py-1.5 text-right pl-1">
                                    <button
                                      type="button"
                                      disabled={!isDirty || savingQueueId === q.queue_id}
                                      onClick={() => handleSaveQueue(q.queue_id)}
                                      className="inline-flex items-center gap-0.5 px-2 py-1 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800 disabled:opacity-30"
                                    >
                                      <Check className="w-3 h-3" />
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </SectionPanel>

              <SectionPanel
                title="Branch Appointments"
                subtitle={
                  canEditQueues
                    ? 'Schedule and update appointment records used in footfall forecasting'
                    : 'Read-only view (Branch Managers can schedule and update appointments only at their assigned branch)'
                }
              >
                {canEditQueues && (
                  <form
                    onSubmit={handleAddAppointment}
                    className="grid grid-cols-2 sm:grid-cols-4 gap-2 pb-4 mb-4 border-b border-slate-100"
                  >
                    <input
                      type="date"
                      required
                      value={apptDate}
                      onChange={(e) => setApptDate(e.target.value)}
                      className="h-8 px-2 text-xs font-mono border border-slate-300 rounded-md"
                    />
                    <input
                      type="time"
                      required
                      value={apptTime}
                      onChange={(e) => setApptTime(e.target.value)}
                      className="h-8 px-2 text-xs font-mono border border-slate-300 rounded-md"
                    />
                    <select
                      value={apptService}
                      onChange={(e) => setApptService(e.target.value as ServiceCategory)}
                      className="h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                    >
                      {detail.branch.available_services.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      disabled={apptSaving}
                      className="inline-flex items-center justify-center gap-1 h-8 px-3 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Calendar className="w-3 h-3" />
                      Schedule
                    </button>
                  </form>
                )}

                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
                  {detail.appointments.slice(0, 12).map((a) => (
                    <div
                      key={a.appointment_id}
                      className="py-2 flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-medium text-slate-800">{a.service_category}</div>
                        <div className="text-slate-500 font-mono">
                          {a.appointment_date} · {a.appointment_time} · {a.appointment_id}
                        </div>
                      </div>
                      <select
                        aria-label={`Status for ${a.appointment_id}`}
                        disabled={!canEditQueues}
                        value={a.appointment_status}
                        onChange={(e) => handleUpdateApptStatus(a.appointment_id, e.target.value)}
                        className="h-7 px-2 text-xs border border-slate-200 rounded bg-white text-slate-700 disabled:bg-slate-50 disabled:text-slate-500"
                      >
                        <option value="Scheduled">Scheduled</option>
                        <option value="Completed">Completed</option>
                        <option value="Cancelled">Cancelled</option>
                        <option value="No-Show">No-Show</option>
                      </select>
                    </div>
                  ))}
                </div>
              </SectionPanel>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
