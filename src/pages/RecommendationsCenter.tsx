import React, { useEffect, useState, useCallback } from 'react';
import { Check, RefreshCw, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../services/api';
import type {
  AuthUser,
  BranchRecord,
  RecommendationEvidence,
  RecommendationRecord,
  RecommendationStatus,
} from '../types/banking';
import {
  EmptyState,
  ErrorBanner,
  MetricTile,
  PageHeader,
  SectionPanel,
  SemanticText,
  SkeletonCard,
} from '../components/ui';
import { springs } from '../lib/motion';

interface RecommendationSummary {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  completed: number;
  highPriorityPending: number;
}

interface RecommendationModelSources {
  footfallModel: string;
  footfallSource: string;
  footfallTrainedAt: string;
  waitingTimeModel: string;
  waitingTimeSource: string;
  waitingTimeTrainedAt: string;
  targetForecastDate: string;
}

function formatModelSourceLabel(source: string): string {
  if (source === 'python_sklearn_artifact') return 'Python Scikit-learn Artifact';
  if (source === 'external_fastapi_service') return 'External FastAPI ML Service';
  return 'In-App Trained ML Artifact';
}

function EvidenceGrid({ evidence }: { evidence: RecommendationEvidence }) {
  return (
    <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 border-b border-slate-200 pb-2">
        <div>
          <span className="font-medium text-slate-800">Signals Connected: </span>
          <span>{evidence.signalsUsed.join(' · ')}</span>
        </div>
        <div className="font-mono tabular-nums text-slate-700">
          Severity Score {evidence.priorityScore}/100 · Forecast {evidence.targetDate}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        {evidence.footfall && (
          <div className="bg-white border border-slate-200 rounded px-3 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
              Footfall Prediction
            </div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
              {evidence.footfall.predictedDailyCustomers} visits{' '}
              <span className="font-sans text-xs font-medium text-slate-600">
                ({evidence.footfall.trafficCategory})
              </span>
            </div>
            <div className="mt-1 text-slate-600 tabular-nums">
              Peak {evidence.footfall.peakHourExpected}/hr ({evidence.footfall.peakHourRange[0]}–
              {evidence.footfall.peakHourRange[1]}) at{' '}
              {evidence.footfall.peakHours.join(', ') || 'standard hours'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {evidence.footfall.modelName} · {evidence.footfall.scheduledAppointments} appts
            </div>
          </div>
        )}

        {evidence.waitingTime && (
          <div className="bg-white border border-slate-200 rounded px-3 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
              Waiting-Time Prediction
            </div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
              {evidence.waitingTime.baselinePredictedMinutes} min{' '}
              <span className="font-sans text-xs font-medium text-slate-600">
                ({evidence.waitingTime.waitCategory})
              </span>
            </div>
            <div className="mt-1 text-slate-600 tabular-nums">
              Range {evidence.waitingTime.baselineRange[0]}–{evidence.waitingTime.baselineRange[1]}{' '}
              min · Hist {evidence.waitingTime.historicalAvgWait} min
            </div>
            {evidence.waitingTime.counterfactualPredictedMinutes !== undefined && (
              <div className="mt-0.5 text-[11px] font-medium text-blue-800 tabular-nums">
                {evidence.waitingTime.counterfactualLabel}:{' '}
                {evidence.waitingTime.counterfactualPredictedMinutes} min
                {evidence.waitingTime.modeledWaitDeltaMinutes !== undefined &&
                  evidence.waitingTime.modeledWaitDeltaMinutes > 0 &&
                  ` (-${evidence.waitingTime.modeledWaitDeltaMinutes} min)`}
              </div>
            )}
            <div className="mt-0.5 text-[11px] text-slate-500">
              {evidence.waitingTime.modelName} · {evidence.waitingTime.serviceCategory}
            </div>
          </div>
        )}

        {evidence.staffing && (
          <div className="bg-white border border-slate-200 rounded px-3 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
              Live Staff Availability
            </div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
              {evidence.staffing.availableStaff + evidence.staffing.busyStaff} active /{' '}
              {evidence.staffing.recommendedStaff} rec
            </div>
            <div className="mt-1 text-slate-600 tabular-nums">
              {evidence.staffing.availableStaff} Avail · {evidence.staffing.busyStaff} Busy ·{' '}
              {evidence.staffing.onBreakStaff} Break · {evidence.staffing.offDutyStaff} Off
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              Peak utilization {evidence.staffing.utilizationPct}%
              {evidence.staffing.staffGap > 0
                ? ` · Gap +${evidence.staffing.staffGap}`
                : evidence.staffing.staffGap < 0
                  ? ` · Surplus ${Math.abs(evidence.staffing.staffGap)}`
                  : ' · Balanced'}
            </div>
            {evidence.staffing.surplusDonorBranch && (
              <div className="mt-0.5 text-[11px] font-medium text-emerald-800 tabular-nums">
                Donor: {evidence.staffing.surplusDonorBranch.branchName} (
                {evidence.staffing.surplusDonorBranch.surplusStaff} surplus,{' '}
                {evidence.staffing.surplusDonorBranch.sampleDistanceKm} km)
              </div>
            )}
          </div>
        )}

        {evidence.branchService && (
          <div className="bg-white border border-slate-200 rounded px-3 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
              Branch Service & Queue
            </div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
              Queue {evidence.branchService.currentQueueLength} ·{' '}
              {evidence.branchService.activeCounters} counter(s)
            </div>
            <div className="mt-1 text-slate-600">
              {evidence.branchService.targetService
                ? `${evidence.branchService.targetService} (${evidence.branchService.targetServiceSupported ? 'Supported' : 'Unsupported'})`
                : `${evidence.branchService.supportedServicesCount} offered services`}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {evidence.branchService.operatingHours} · {evidence.branchService.supportedServicesCount}{' '}
              services
            </div>
            {evidence.branchService.alternativeBranch && (
              <div className="mt-0.5 text-[11px] font-medium text-blue-800 tabular-nums">
                Alt: {evidence.branchService.alternativeBranch.branchName} (
                {evidence.branchService.alternativeBranch.predictedWaitMinutes} min,{' '}
                {evidence.branchService.alternativeBranch.sampleDistanceKm} km)
              </div>
            )}
          </div>
        )}

        {evidence.bottleneck && (
          <div className="bg-white border border-slate-200 rounded px-3 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
              Bottleneck Detection
            </div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
              Z = {evidence.bottleneck.waitZScore}{' '}
              <span className="font-sans text-xs font-medium text-slate-600">
                ({evidence.bottleneck.severity})
              </span>
            </div>
            <div className="mt-1 text-slate-600 tabular-nums">
              Branch {evidence.bottleneck.branchAvgWait} min vs Network{' '}
              {evidence.bottleneck.networkServiceAvgWait} min
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {evidence.bottleneck.serviceCategory} · Peak delay {evidence.bottleneck.peakDelayHour}
            </div>
          </div>
        )}

        {evidence.feedback && (
          <div className="bg-white border border-slate-200 rounded px-3 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
              Customer Sentiment
            </div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
              {evidence.feedback.negativePct}% Negative{' '}
              <span className="font-sans text-xs font-medium text-slate-600">
                ({evidence.feedback.avgScore}/5)
              </span>
            </div>
            <div className="mt-1 text-slate-600 tabular-nums">
              {evidence.feedback.negativeReviews} of {evidence.feedback.totalReviews} logged reviews
            </div>
          </div>
        )}
      </div>

      <div className="text-[11px] text-slate-500 leading-relaxed">
        <span className="font-medium text-slate-700">Priority Rationale: </span>
        {evidence.priorityRationale}
      </div>
    </div>
  );
}

export function RecommendationsCenter({
  user,
  branches,
  onUpdated,
}: {
  user: AuthUser;
  branches: BranchRecord[];
  onUpdated?: () => void;
}) {
  const [branchId, setBranchId] = useState(
    user.role === 'branch_manager' && user.assignedBranchId ? user.assignedBranchId : 'ALL'
  );
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');

  const [recs, setRecs] = useState<RecommendationRecord[]>([]);
  const [summary, setSummary] = useState<RecommendationSummary | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [modelSources, setModelSources] = useState<RecommendationModelSources | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Active inline decision prompt (for approving or rejecting with optional rationale note)
  const [pendingDecision, setPendingDecision] = useState<{
    id: string;
    action: 'Approved' | 'Rejected';
    note: string;
  } | null>(null);

  useEffect(() => {
    setBranchId(
      user.role === 'branch_manager' && user.assignedBranchId ? user.assignedBranchId : 'ALL'
    );
  }, [user.role, user.assignedBranchId]);

  const loadRecommendations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getRecommendations({
        branchId,
        status: statusFilter,
        priority: priorityFilter,
        category: categoryFilter,
      });
      setRecs(res.recommendations);
      setSummary(res.summary);
      setCategories(res.categories);
      setModelSources(res.modelSources);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load recommendations.');
    } finally {
      setLoading(false);
    }
  }, [branchId, statusFilter, priorityFilter, categoryFilter]);

  useEffect(() => {
    loadRecommendations();
  }, [loadRecommendations]);

  const handleDecisionSubmit = async (
    id: string,
    status: RecommendationStatus,
    decisionNote?: string
  ) => {
    setBusyId(id);
    setError(null);
    try {
      if (status === 'Approved') {
        await api.approveRecommendation(id, decisionNote);
      } else if (status === 'Rejected') {
        await api.rejectRecommendation(id, decisionNote);
      } else {
        await api.updateRecommendationStatus(id, status, decisionNote);
      }
      setPendingDecision(null);
      await loadRecommendations();
      if (onUpdated) onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update recommendation status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRefreshSynthesis = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await api.refreshRecommendations();
      await loadRecommendations();
      if (onUpdated) onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh recommendation engine.');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Recommendation Center"
        subtitle="Connects trained footfall predictions, trained waiting-time predictions (with counterfactual simulation), live staff availability, verified branch service catalogs, and bottleneck Z-scores into explainable actions requiring authorized approval."
        actions={
          user.role === 'admin' || user.role === 'operations_manager' ? (
            <button
              type="button"
              disabled={refreshing}
              onClick={handleRefreshSynthesis}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Synthesizing...' : 'Re-Run Engine'}
            </button>
          ) : undefined
        }
      />

      {/* Executive Summary KPIs */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <MetricTile
            label="Pending Review"
            value={summary.pending}
            meta={`${summary.total} total logged`}
            tone={summary.pending > 0 ? 'warning' : 'default'}
          />
          <MetricTile
            label="Critical / High Pending"
            value={summary.highPriorityPending}
            meta="Require prompt action"
            tone={summary.highPriorityPending > 0 ? 'critical' : 'positive'}
          />
          <MetricTile
            label="Approved"
            value={summary.approved}
            meta="Authorized by management"
            tone="positive"
          />
          <MetricTile
            label="Completed"
            value={summary.completed}
            meta="Executed in branches"
            tone="default"
          />
          <MetricTile
            label="Rejected"
            value={summary.rejected}
            meta="Declined with audit trail"
            tone="default"
          />
        </div>
      )}

      {/* Active ML Provenance Bar */}
      {modelSources && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              <strong className="text-slate-800">Footfall Model:</strong>{' '}
              {modelSources.footfallModel} ({formatModelSourceLabel(modelSources.footfallSource)})
            </span>
            <span aria-hidden="true" className="text-slate-300">
              |
            </span>
            <span>
              <strong className="text-slate-800">Waiting-Time Model:</strong>{' '}
              {modelSources.waitingTimeModel} (
              {formatModelSourceLabel(modelSources.waitingTimeSource)})
            </span>
          </div>
          <div className="font-mono tabular-nums text-slate-500">
            Forecast Target: {modelSources.targetForecastDate}
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {['ALL', 'Pending', 'Approved', 'Completed', 'Rejected'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'ALL' ? 'All Statuses' : st}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter recommendations by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter recommendations by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Priorities</option>
            <option value="Critical">Critical</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>

          <select
            aria-label="Filter recommendations by branch"
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Branches</option>
            {branches.map((b) => (
              <option key={b.branch_id} value={b.branch_id}>
                {b.branch_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadRecommendations} />}

      <SectionPanel
        title={`Explainable Operational Recommendations (${recs.length})`}
        subtitle="Every expected benefit is computed from live database records and actual baseline vs. counterfactual runs of the saved ML models — no synthetic estimates or fabricated percentages."
      >
        {loading ? (
          <div className="space-y-4">
            {Array.from({ length: 3 }).map((_, idx) => (
              <SkeletonCard key={idx} lines={4} />
            ))}
          </div>
        ) : recs.length === 0 ? (
          <EmptyState
            title="No recommendations match the selected filters"
            description="Adjust branch, category, priority, or status filters to inspect other recommendations."
          />
        ) : (
          <div className="divide-y divide-slate-200">
            <AnimatePresence mode="popLayout" initial={false}>
              {recs.map((rec) => {
                const canUpdate =
                  user.role !== 'branch_manager' ||
                  !user.assignedBranchId ||
                  rec.branch_id === user.assignedBranchId;
                const isPrompting = pendingDecision?.id === rec.recommendation_id;

                return (
                  <motion.article
                    key={rec.recommendation_id}
                    layout
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.98 }}
                    transition={springs.snappy}
                    className="py-6 first:pt-0 last:pb-0 space-y-4"
                  >
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-slate-900">{rec.branch_name}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-700">{rec.category}</span>
                        <span aria-hidden="true">·</span>
                        <SemanticText
                          level={rec.priority}
                          label={
                            rec.evidence
                              ? `${rec.priority} Priority (${rec.evidence.priorityScore}/100)`
                              : `${rec.priority} Priority`
                          }
                        />
                        <span aria-hidden="true">·</span>
                        <SemanticText level={rec.status} />
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-[11px]">
                          {rec.recommendation_id}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(rec.created_at).toLocaleString()}
                        </span>
                      </div>

                      <h3 className="text-base font-semibold text-slate-900">
                        {rec.problem_title}
                      </h3>
                    </div>

                    {/* Action Controls */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canUpdate ? (
                        <>
                          {rec.status !== 'Approved' && (
                            <button
                              type="button"
                              disabled={busyId === rec.recommendation_id}
                              onClick={() =>
                                setPendingDecision({
                                  id: rec.recommendation_id,
                                  action: 'Approved',
                                  note: rec.decision_note ?? '',
                                })
                              }
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Approve
                            </button>
                          )}
                          {rec.status !== 'Rejected' && (
                            <button
                              type="button"
                              disabled={busyId === rec.recommendation_id}
                              onClick={() =>
                                setPendingDecision({
                                  id: rec.recommendation_id,
                                  action: 'Rejected',
                                  note: rec.decision_note ?? '',
                                })
                              }
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
                            >
                              <X className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          )}
                          {rec.status === 'Approved' && (
                            <button
                              type="button"
                              disabled={busyId === rec.recommendation_id}
                              onClick={() =>
                                handleDecisionSubmit(rec.recommendation_id, 'Completed')
                              }
                              className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                            >
                              Mark Completed
                            </button>
                          )}
                          {rec.status !== 'Pending' && (
                            <button
                              type="button"
                              disabled={busyId === rec.recommendation_id}
                              onClick={() => handleDecisionSubmit(rec.recommendation_id, 'Pending')}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                            >
                              Reopen
                            </button>
                          )}
                        </>
                      ) : (
                        <span className="text-xs text-slate-400">
                          Read-only (outside assigned branch)
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Inline Decision Note Confirmation Drawer */}
                  <AnimatePresence>
                    {isPrompting && pendingDecision && (
                      <motion.div
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={springs.snappy}
                        className="bg-slate-50 border border-slate-300 rounded-md p-3.5 space-y-2.5"
                      >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">
                          {pendingDecision.action === 'Approved'
                            ? 'Confirm Approval & Optional Operational Note'
                            : 'Confirm Rejection & Optional Rationale'}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Recorded under {user.fullName}
                        </span>
                      </div>
                      <input
                        type="text"
                        maxLength={500}
                        value={pendingDecision.note}
                        onChange={(e) =>
                          setPendingDecision({ ...pendingDecision, note: e.target.value })
                        }
                        placeholder={
                          pendingDecision.action === 'Approved'
                            ? 'Optional note (e.g., Approved — shifting 1 teller for 11:00–13:00 peak)...'
                            : 'Optional reason (e.g., Rejected — cross-trained officer on scheduled training)...'
                        }
                        className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-600"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setPendingDecision(null)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busyId === rec.recommendation_id}
                          onClick={() =>
                            handleDecisionSubmit(
                              rec.recommendation_id,
                              pendingDecision.action,
                              pendingDecision.note
                            )
                          }
                          className={`px-3.5 py-1.5 text-xs font-medium text-white rounded-md disabled:opacity-50 ${
                            pendingDecision.action === 'Approved'
                              ? 'bg-blue-700 hover:bg-blue-800'
                              : 'bg-red-700 hover:bg-red-800'
                          }`}
                        >
                          {busyId === rec.recommendation_id
                            ? 'Saving...'
                            : pendingDecision.action === 'Approved'
                              ? 'Confirm Approval'
                              : 'Confirm Rejection'}
                        </button>
                      </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Structured Supporting Evidence Cards */}
                  {rec.evidence && <EvidenceGrid evidence={rec.evidence} />}

                  {/* Supporting Narrative, Recommended Action, and Modeled Expected Benefit */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                    <div>
                      <div className="font-medium text-slate-500 mb-1">Supporting Evidence</div>
                      <p className="text-slate-700 leading-relaxed">{rec.supporting_data}</p>
                    </div>
                    <div>
                      <div className="font-medium text-slate-500 mb-1">Recommended Action</div>
                      <p className="text-slate-900 leading-relaxed font-medium">
                        {rec.recommended_action}
                      </p>
                    </div>
                    <div>
                      <div className="font-medium text-slate-500 mb-1">Expected Benefit</div>
                      <p className="text-slate-700 leading-relaxed">{rec.expected_benefit}</p>
                    </div>
                  </div>

                  {/* Decision Audit Trail */}
                  {(rec.decided_by_name || rec.decision_note) && rec.status !== 'Pending' && (
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <div>
                        <span className="font-medium text-slate-800">{rec.status}</span>
                        {rec.decided_by_name && <span> by {rec.decided_by_name}</span>}
                        {rec.decided_at && (
                          <span className="font-mono tabular-nums text-slate-500">
                            {' '}
                            · {new Date(rec.decided_at).toLocaleString()}
                          </span>
                        )}
                      </div>
                      {rec.decision_note && (
                        <div className="text-slate-700 italic">Note: &ldquo;{rec.decision_note}&rdquo;</div>
                      )}
                    </div>
                  )}
                </motion.article>
              );
            })}
            </AnimatePresence>
          </div>
        )}
      </SectionPanel>
    </div>
  );
}
