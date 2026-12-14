import React, { useEffect, useState, useCallback } from 'react';
import { Database, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { api } from '../services/api';
import type { AuthUser, BranchRecord, UserRole } from '../types/banking';
import { ErrorBanner, PageHeader, SectionPanel } from '../components/ui';

export function SettingsPage({
  user,
  branches,
  onSessionChange,
  onDatasetRegenerated,
}: {
  user: AuthUser;
  branches: BranchRecord[];
  onSessionChange: (token: string, nextUser: AuthUser) => void;
  onDatasetRegenerated: () => Promise<void>;
}) {
  const [authStatus, setAuthStatus] = useState<Awaited<
    ReturnType<typeof api.getAuthStatus>
  > | null>(null);
  const [datasetStatus, setDatasetStatus] = useState<Awaited<
    ReturnType<typeof api.getDatasetStatus>
  > | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Admin claim / login form state
  const [adminPassword, setAdminPassword] = useState('');
  const [loginUsername, setLoginUsername] = useState('bank.admin');
  const [loginPassword, setLoginPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Dataset regeneration state (Admin only)
  const [seedInput, setSeedInput] = useState('');
  const [daysBack, setDaysBack] = useState('45');
  const [regenBusy, setRegenBusy] = useState(false);

  // User management state (Admin only)
  const [usersList, setUsersList] = useState<
    Array<{
      id: string;
      username: string;
      full_name: string;
      email: string;
      role: UserRole;
      assigned_branch_id: string | null;
      branch_name: string | null;
    }>
  >([]);
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('branch_manager');
  const [newBranchId, setNewBranchId] = useState(branches[0]?.branch_id || '');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);

  useEffect(() => {
    if (!newBranchId && branches.length > 0) {
      setNewBranchId(branches[0].branch_id);
    }
  }, [branches, newBranchId]);

  const loadSettingsData = useCallback(async () => {
    try {
      const st = await api.getAuthStatus();
      setAuthStatus(st);
      if (user.role === 'admin') {
        const [uRes, dsRes] = await Promise.all([api.getAdminUsers(), api.getDatasetStatus()]);
        setUsersList(uRes.users);
        setDatasetStatus(dsRes);
        setSeedInput((prev) => prev || dsRes.seed);
      } else {
        setUsersList([]);
        setDatasetStatus(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings state.');
    }
  }, [user.role]);

  useEffect(() => {
    loadSettingsData();
  }, [loadSettingsData]);

  const handleSwitchDemoRole = async (role: 'operations_manager' | 'branch_manager') => {
    setAuthBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.startDemoSession(role);
      onSessionChange(res.token, res.user);
      setNotice(`Switched active session to ${res.user.fullName} (${res.user.role}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch role.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.claimAdmin(adminPassword);
      onSessionChange(res.token, res.user);
      setAdminPassword('');
      setNotice('Bank Administrator password configured and session activated.');
      await loadSettingsData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to claim administrator access.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.login(loginUsername, loginPassword);
      onSessionChange(res.token, res.user);
      setLoginPassword('');
      setNotice(`Signed in as ${res.user.fullName} (${res.user.role}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRegenerateDataset = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegenBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.regenerateDataset({
        seed: Number(seedInput) || undefined,
        daysBack: Number(daysBack) || 45,
      });
      await onDatasetRegenerated();
      setSeedInput(String(res.dataset.seed));
      await loadSettingsData();
      setNotice(
        `Dataset regenerated (seed ${res.dataset.seed}): ${res.dataset.branchesCreated} branches, ${res.dataset.visitsCreated} visits, ${res.dataset.staffCreated} staff, ${res.dataset.feedbackCreated} reviews. All ML models retrained.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to regenerate dataset.');
    } finally {
      setRegenBusy(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.createAdminUser({
        username: newUsername,
        full_name: newFullName,
        email: newEmail,
        role: newRole,
        assigned_branch_id: newRole === 'branch_manager' ? newBranchId || null : null,
        password: newUserPassword,
      });
      setNewUsername('');
      setNewFullName('');
      setNewEmail('');
      setNewUserPassword('');
      setNotice('New user account created with scrypt-hashed credentials.');
      await loadSettingsData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    }
  };

  const handleDeleteUser = async (targetUserId: string, username: string) => {
    setDeletingUserId(targetUserId);
    setError(null);
    setNotice(null);
    try {
      await api.deleteAdminUser(targetUserId);
      setNotice(`Removed user account ${username}.`);
      await loadSettingsData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user.');
    } finally {
      setDeletingUserId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings & Role Access"
        subtitle="Manage demonstration role sessions, Bank Administrator authentication, synthetic dataset generation, and user accounts."
      />

      {error && <ErrorBanner message={error} />}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-4 py-3 text-xs">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Role & Session Panel */}
        <SectionPanel
          title="Current Session & Demonstration Personas"
          subtitle="Non-privileged roles can switch directly; Bank Administrator requires server-verified password"
        >
          <div className="space-y-4">
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-1">
              <div className="text-slate-500">Active Signed-In Account</div>
              <div className="text-sm font-semibold text-slate-900">{user.fullName}</div>
              <div className="font-mono text-slate-600">
                {user.username} · Role: {user.role}
                {user.assignedBranchName ? ` · Assigned: ${user.assignedBranchName}` : ''}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-700 mb-2">
                Quick-Switch Demonstration Roles (Read/Operational Access)
              </div>
              <div className="flex flex-wrap gap-2">
                {(authStatus?.demoPersonas ?? [])
                  .filter(
                    (p): p is typeof p & { role: 'operations_manager' | 'branch_manager' } =>
                      !p.requiresPassword &&
                      (p.role === 'operations_manager' || p.role === 'branch_manager')
                  )
                  .map((persona) => (
                    <button
                      key={persona.id}
                      type="button"
                      disabled={authBusy}
                      onClick={() => handleSwitchDemoRole(persona.role)}
                      className={`px-3.5 py-2 text-xs font-medium rounded-md border transition-colors ${
                        user.role === persona.role
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {persona.label}
                      {persona.assignedBranchName ? ` (${persona.assignedBranchName})` : ''}
                    </button>
                  ))}
              </div>
            </div>
          </div>
        </SectionPanel>

        {/* Administrator Authentication / First-Run Claim */}
        <SectionPanel
          title="Bank Administrator Authentication"
          subtitle="Required for adding/deleting branches, resetting synthetic datasets, and managing user accounts"
        >
          {authStatus && !authStatus.adminClaimed && !authStatus.usesEnvPasscode ? (
            <form onSubmit={handleClaimAdmin} className="space-y-3">
              <div className="flex items-start gap-2 text-xs text-slate-600">
                <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                <span>
                  First-run administrator setup: choose a password (minimum 8 characters) to claim
                  the <code className="font-mono">bank.admin</code> account. It is hashed on the
                  server with scrypt and stored in SQLite.
                </span>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  New Administrator Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy || adminPassword.length < 8}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
              >
                {authBusy ? 'Claiming...' : 'Set Password & Sign In as Admin'}
              </button>
            </form>
          ) : (
            <form onSubmit={handlePasswordLogin} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Username</label>
                  <input
                    type="text"
                    required
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    className="w-full h-9 px-3 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    className="w-full h-9 px-3 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
              >
                {authBusy ? 'Verifying...' : 'Sign In'}
              </button>
            </form>
          )}
        </SectionPanel>
      </div>

      {/* Admin-Only Tools */}
      {user.role === 'admin' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <SectionPanel
            title="Synthetic Dataset Generator & Reset"
            subtitle="Administrator only — rebuilds branches, historical visits, appointments, staff, queues, feedback, and retrains ML models"
          >
            {datasetStatus && (
              <div className="mb-4 p-3 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">
                    Active SQLite Corpus · Seed{' '}
                    <span className="font-mono">{datasetStatus.seed}</span>
                  </span>
                  <span className="font-mono text-slate-500">
                    {datasetStatus.dateRangeStart} to {datasetStatus.dateRangeEnd} (
                    {datasetStatus.activeVisitDays} days)
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 font-mono tabular-nums text-slate-700">
                  <div>Branches: {datasetStatus.counts.branches}</div>
                  <div>Visits: {datasetStatus.counts.visits.toLocaleString()}</div>
                  <div>Staff: {datasetStatus.counts.staff}</div>
                  <div>Appointments: {datasetStatus.counts.appointments}</div>
                  <div>Queues: {datasetStatus.counts.queues}</div>
                  <div>Reviews: {datasetStatus.counts.feedback}</div>
                  <div>Predictions: {datasetStatus.counts.predictions}</div>
                  <div>Recs: {datasetStatus.counts.recommendations}</div>
                  <div>Alerts: {datasetStatus.counts.alerts}</div>
                </div>
              </div>
            )}
            <form onSubmit={handleRegenerateDataset} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Random Seed
                  </label>
                  <input
                    type="number"
                    value={seedInput}
                    onChange={(e) => setSeedInput(e.target.value)}
                    className="w-full h-9 px-3 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Historical Days (21–90)
                  </label>
                  <input
                    type="number"
                    min={21}
                    max={90}
                    value={daysBack}
                    onChange={(e) => setDaysBack(e.target.value)}
                    className="w-full h-9 px-3 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={regenBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
                >
                  <Database className="w-3.5 h-3.5" />
                  {regenBusy ? 'Regenerating & Retraining...' : 'Regenerate Demo Dataset'}
                </button>
                <button
                  type="button"
                  onClick={() => setSeedInput(String(Math.floor(100000 + Math.random() * 899999)))}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200"
                >
                  Randomize Seed
                </button>
              </div>
            </form>
          </SectionPanel>

          <SectionPanel
            title="User & Role Management"
            subtitle="Administrator only — manage demonstration platform accounts"
          >
            <form onSubmit={handleCreateUser} className="space-y-3 pb-4 mb-4 border-b border-slate-200">
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  placeholder="Username (e.g. north.mgr)"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className="h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
                <input
                  required
                  placeholder="Full Name"
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  className="h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
                <input
                  required
                  type="email"
                  placeholder="Email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
                <input
                  required
                  type="password"
                  minLength={8}
                  placeholder="Password (8+ chars)"
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  className="h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="branch_manager">Branch Manager</option>
                  <option value="operations_manager">Operations Manager</option>
                  <option value="admin">Bank Administrator</option>
                </select>
                {newRole === 'branch_manager' && (
                  <select
                    value={newBranchId}
                    onChange={(e) => setNewBranchId(e.target.value)}
                    className="h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    {branches.map((b) => (
                      <option key={b.branch_id} value={b.branch_id}>
                        {b.branch_name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add User Account
              </button>
            </form>

            <div className="divide-y divide-slate-100 text-xs">
              {usersList.map((u) => {
                const canDelete = u.id !== 'USR-ADMIN' && u.id !== user.id;
                return (
                  <div key={u.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-slate-900">{u.full_name}</div>
                      <div className="text-slate-500 font-mono">
                        {u.username} · {u.email}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right font-mono text-slate-600">
                        <div>{u.role}</div>
                        {u.branch_name && <div className="text-slate-400">{u.branch_name}</div>}
                      </div>
                      {canDelete && (
                        <button
                          type="button"
                          disabled={deletingUserId === u.id}
                          onClick={() => handleDeleteUser(u.id, u.username)}
                          aria-label={`Delete user ${u.username}`}
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50 disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </SectionPanel>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg p-5 text-xs text-slate-600">
          Administrative controls (branch creation/deletion, synthetic dataset regeneration, and
          user account management) are restricted to the <strong className="text-slate-900">Bank Administrator</strong> role and enforced on the server API.
        </div>
      )}
    </div>
  );
}
