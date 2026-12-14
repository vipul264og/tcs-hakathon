import React, { useEffect, useState, useCallback } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Building2,
  Clock,
  Cpu,
  GitBranch,
  LayoutDashboard,
  Lightbulb,
  Menu,
  MessageSquare,
  Settings,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { api, setSessionToken } from './services/api';
import type { AuthUser, BranchRecord } from './types/banking';
import { OverviewDashboard } from './pages/OverviewDashboard';
import { BranchManagement } from './pages/BranchManagement';
import { FootfallPrediction } from './pages/FootfallPrediction';
import { WaitingTimePrediction } from './pages/WaitingTimePrediction';
import { StaffOptimization } from './pages/StaffOptimization';
import { BottleneckDetection } from './pages/BottleneckDetection';
import { CustomerRedirection } from './pages/CustomerRedirection';
import { CustomerFeedback } from './pages/CustomerFeedback';
import { RecommendationsCenter } from './pages/RecommendationsCenter';
import { AlertsPage } from './pages/AlertsPage';
import { ModelPerformance } from './pages/ModelPerformance';
import { SettingsPage } from './pages/SettingsPage';
import { ErrorBanner, LoadingBlock } from './components/ui';
import { pageTransition, springs } from './lib/motion';

type NavPage =
  | 'overview'
  | 'branches'
  | 'footfall'
  | 'waiting-time'
  | 'staff'
  | 'bottlenecks'
  | 'redirection'
  | 'feedback'
  | 'recommendations'
  | 'alerts'
  | 'models'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavPage; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview Dashboard', icon: LayoutDashboard },
  { id: 'branches', label: 'Branch Management', icon: Building2 },
  { id: 'footfall', label: 'Footfall Prediction', icon: TrendingUp },
  { id: 'waiting-time', label: 'Waiting Time Prediction', icon: Clock },
  { id: 'staff', label: 'Staff Optimization', icon: Users },
  { id: 'bottlenecks', label: 'Bottleneck Detection', icon: AlertTriangle },
  { id: 'redirection', label: 'Customer Redirection', icon: GitBranch },
  { id: 'feedback', label: 'Customer Feedback', icon: MessageSquare },
  { id: 'recommendations', label: 'AI Recommendations', icon: Lightbulb },
  { id: 'alerts', label: 'Alerts & Notifications', icon: Bell },
  { id: 'models', label: 'Model Performance', icon: Cpu },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const ROLE_LABELS: Record<AuthUser['role'], string> = {
  admin: 'Bank Administrator',
  operations_manager: 'Operations Manager',
  branch_manager: 'Branch Manager',
};

export default function App() {
  const [activePage, setActivePage] = useState<NavPage>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [unreadAlerts, setUnreadAlerts] = useState<number>(0);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const loadCoreData = useCallback(async () => {
    const [bRes, aRes] = await Promise.all([
      api.getBranches(),
      api.getAlerts({ unreadOnly: true }),
    ]);
    setBranches(bRes.branches);
    setUnreadAlerts(aRes.unreadCount);
  }, []);

  const bootstrapSession = useCallback(async () => {
    setBootLoading(true);
    setBootError(null);
    try {
      // Automatically open safe demonstration Operations Manager session on first launch
      const session = await api.startDemoSession('operations_manager');
      setSessionToken(session.token);
      setUser(session.user);
      await loadCoreData();
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Failed to initialize BranchIQ workspace.');
    } finally {
      setBootLoading(false);
    }
  }, [loadCoreData]);

  useEffect(() => {
    bootstrapSession();
  }, [bootstrapSession]);

  const handleSessionChange = (token: string, nextUser: AuthUser) => {
    setSessionToken(token);
    setUser(nextUser);
    loadCoreData().catch(() => {});
  };

  const handleSelectNav = (id: NavPage) => {
    setActivePage(id);
    setMobileMenuOpen(false);
  };

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activePage)?.label ?? 'Overview Dashboard';

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-slate-950/50 z-40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Primary Dark Navy Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-slate-900 text-slate-200 flex flex-col border-r border-slate-800 transform transition-transform duration-200 lg:translate-x-0 lg:static lg:shrink-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <Activity className="w-5 h-5 text-blue-400 shrink-0" />
            <span className="font-display font-semibold text-base tracking-tight text-white whitespace-nowrap truncate">
              Meridian BranchIQ
            </span>
          </div>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                className={`relative w-full flex items-center justify-between gap-2.5 px-3 py-2 text-sm rounded-md transition-colors text-left whitespace-nowrap ${
                  isActive
                    ? 'text-white font-medium'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="sidebar-active-pill"
                    transition={springs.snappy}
                    className="absolute inset-0 rounded-md bg-blue-700 shadow-[0_1px_8px_rgba(29,78,216,0.45)]"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0 opacity-85" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'alerts' && unreadAlerts > 0 && (
                  <span className="relative z-10 font-mono text-xs font-semibold text-amber-300 tabular-nums">
                    {unreadAlerts}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {user && (
          <div className="p-4 border-t border-slate-800 text-xs">
            <div className="font-medium text-white truncate">{user.fullName}</div>
            <div className="text-slate-400 mt-0.5 truncate">{ROLE_LABELS[user.role]}</div>
            <button
              type="button"
              onClick={() => handleSelectNav('settings')}
              className="mt-2.5 text-blue-400 hover:text-blue-300 font-medium transition-colors"
            >
              Switch Role / Settings
            </button>
          </div>
        )}
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Enterprise Top Bar (SaaS Workspace Contract) */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                Branch Operations
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-display font-semibold text-slate-900 truncate">
                {currentNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {user && (
              <div className="hidden md:flex items-center gap-2 text-xs text-slate-600 whitespace-nowrap">
                <span className="font-medium text-slate-800">{ROLE_LABELS[user.role]}</span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-blue-700 font-semibold">DEMO DATA</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => handleSelectNav('alerts')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Alerts ({unreadAlerts})</span>
            </button>
          </div>
        </header>

        {/* Active Page Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {bootLoading ? (
            <LoadingBlock rows={8} />
          ) : bootError || !user ? (
            <ErrorBanner
              message={bootError ?? 'Session initialization failed.'}
              onRetry={bootstrapSession}
            />
          ) : (
            <AnimatePresence mode="wait">
              <motion.div
                key={activePage}
                variants={pageTransition}
                initial="initial"
                animate="animate"
                exit="exit"
              >
                {activePage === 'overview' && (
                  <OverviewDashboard
                    branches={branches}
                    defaultBranchId={user.assignedBranchId}
                  />
                )}
                {activePage === 'branches' && (
                  <BranchManagement
                    user={user}
                    branches={branches}
                    onBranchesChanged={loadCoreData}
                  />
                )}
                {activePage === 'footfall' && (
                  <FootfallPrediction
                    branches={branches}
                    defaultBranchId={user.assignedBranchId}
                  />
                )}
                {activePage === 'waiting-time' && (
                  <WaitingTimePrediction
                    branches={branches}
                    defaultBranchId={user.assignedBranchId}
                  />
                )}
                {activePage === 'staff' && (
                  <StaffOptimization user={user} branches={branches} />
                )}
                {activePage === 'bottlenecks' && <BottleneckDetection branches={branches} />}
                {activePage === 'redirection' && (
                  <CustomerRedirection
                    branches={branches}
                    defaultBranchId={user.assignedBranchId}
                  />
                )}
                {activePage === 'feedback' && (
                  <CustomerFeedback
                    branches={branches}
                    defaultBranchId={user.assignedBranchId}
                    onAlertCreated={() => loadCoreData().catch(() => {})}
                  />
                )}
                {activePage === 'recommendations' && (
                  <RecommendationsCenter
                    user={user}
                    branches={branches}
                    onUpdated={() => loadCoreData().catch(() => {})}
                  />
                )}
                {activePage === 'alerts' && (
                  <AlertsPage
                    branches={branches}
                    onAlertsChanged={setUnreadAlerts}
                  />
                )}
                {activePage === 'models' && <ModelPerformance user={user} />}
                {activePage === 'settings' && (
                  <SettingsPage
                    user={user}
                    branches={branches}
                    onSessionChange={handleSessionChange}
                    onDatasetRegenerated={loadCoreData}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
      </div>
    </div>
    </MotionConfig>
  );
}
