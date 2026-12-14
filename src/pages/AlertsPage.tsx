import React, { useEffect, useState, useCallback, useRef } from 'react';
import { CheckCheck } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../services/api';
import type { AlertRecord, BranchRecord } from '../types/banking';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  SectionPanel,
  SemanticText,
  SkeletonCard,
} from '../components/ui';
import { springs } from '../lib/motion';

export function AlertsPage({
  branches,
  onAlertsChanged,
}: {
  branches: BranchRecord[];
  onAlertsChanged: (unreadCount: number) => void;
}) {
  const [branchId, setBranchId] = useState('ALL');
  const [priority, setPriority] = useState('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const onAlertsChangedRef = useRef(onAlertsChanged);
  onAlertsChangedRef.current = onAlertsChanged;

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAlerts({ branchId, priority, unreadOnly });
      setAlerts(res.alerts);
      setUnreadCount(res.unreadCount);
      onAlertsChangedRef.current(res.unreadCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load alerts.');
    } finally {
      setLoading(false);
    }
  }, [branchId, priority, unreadOnly]);

  useEffect(() => {
    loadAlerts();
  }, [loadAlerts]);

  const handleToggleRead = async (alert: AlertRecord) => {
    try {
      await api.setAlertRead(alert.alert_id, alert.is_read === 0);
      await loadAlerts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update alert status.');
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllAlertsRead();
      await loadAlerts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark all alerts read.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alerts & Notifications"
        subtitle="Proactive operational alerts generated from high predicted footfall, waiting-time thresholds, staffing shortages, service bottlenecks, and negative feedback spikes."
        actions={
          unreadCount > 0 ? (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark All Read ({unreadCount})
            </button>
          ) : undefined
        }
      />

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter alerts by priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Priorities</option>
            <option value="Critical">Critical</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>

          <select
            aria-label="Filter alerts by branch"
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

        <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
            className="rounded border-slate-300 text-blue-700"
          />
          <span>Show unread alerts only</span>
        </label>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadAlerts} />}

      <SectionPanel
        title={`Operational Alert Feed (${alerts.length})`}
        subtitle="Filter by priority or branch and acknowledge reviewed notifications"
      >
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, idx) => (
              <SkeletonCard key={idx} lines={3} />
            ))}
          </div>
        ) : alerts.length === 0 ? (
          <EmptyState
            title="No alerts match the current filter"
            description="All matching notifications have been reviewed or cleared."
          />
        ) : (
          <div className="divide-y divide-slate-200">
            <AnimatePresence mode="popLayout" initial={false}>
              {alerts.map((alert) => (
                <motion.div
                  key={alert.alert_id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: alert.is_read ? 0.65 : 1, y: 0 }}
                  exit={{ opacity: 0, x: -12 }}
                  transition={springs.snappy}
                  className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3"
                >
                  <div className="space-y-1 max-w-3xl">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      {!alert.is_read && alert.priority === 'Critical' && (
                        <span className="relative flex h-2 w-2" aria-hidden="true">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-red-600" />
                        </span>
                      )}
                      <SemanticText level={alert.priority} label={`${alert.priority} Priority`} />
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-800">{alert.branch_name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{alert.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        {new Date(alert.created_at).toLocaleString()}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium">
                        {alert.is_read ? 'Read' : 'Unread'}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900">{alert.title}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{alert.description}</p>
                    <p className="text-xs text-blue-800 pt-0.5">
                      Suggested action: {alert.suggested_action}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleToggleRead(alert)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {alert.is_read ? 'Mark Unread' : 'Mark Read'}
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </SectionPanel>
    </div>
  );
}
