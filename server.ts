import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { getDb } from './server/db/database.ts';
import { generateSyntheticDataset } from './server/data/generator.ts';
import {
  activateImportedFootfallArtifact,
  getFootfallModel,
  predictBranchFootfallForDate,
  resetFootfallModelCache,
  trainFootfallModels,
} from './server/ml/footfallModel.ts';
import {
  activateImportedWaitingTimeArtifact,
  getWaitingTimeModel,
  predictWaitingTime,
  resetWaitingTimeModelCache,
  trainWaitingTimeModels,
} from './server/ml/waitingTimeModel.ts';
import {
  listSavedArtifactSummaries,
  saveEvaluationSummary,
  validateSavedModelArtifact,
} from './server/ml/artifacts.ts';
import {
  analyzeFeedbackText,
  getSentimentModel,
  resetSentimentModelCache,
  trainSentimentModel,
} from './server/ml/sentimentModel.ts';
import {
  buildDashboardOverview,
  computeRedirectionRecommendations,
  computeStaffOptimization,
  detectServiceBottlenecks,
  getTomorrowDateString,
  listBranchesWithSummary,
  parseBranchRow,
  regenerateRecommendationsAndAlerts,
} from './server/services/analytics.ts';
import {
  claimAdminPassword,
  createAuthMiddleware,
  ensureDemoUsers,
  hashPassword,
  isAdminClaimed,
  isAdminEnvPasscodeConfigured,
  issueSessionToken,
  loadUserById,
  requireRoles,
  verifyAdminCredentials,
  verifyPassword,
} from './server/auth.ts';
import type { AuthenticatedRequest } from './server/auth.ts';
import { SERVICE_CATEGORIES } from './src/types/banking.ts';
import type {
  RecommendationStatus,
  ServiceCategory,
  StaffAvailability,
  UserRole,
} from './src/types/banking.ts';

function readCliArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

const PORT = Number(readCliArg('--port') || process.env.PORT || 3000);
const HOST = readCliArg('--host') || process.env.HOST || '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';
const ML_SERVICE_URL_RAW = (process.env.ML_SERVICE_URL || '').trim().replace(/\/+$/, '');
const ML_SERVICE_URL = /^https?:\/\/[a-zA-Z0-9._:-]+$/.test(ML_SERVICE_URL_RAW)
  ? ML_SERVICE_URL_RAW
  : '';

async function tryExternalMlService<T>(endpointPath: string, payload: Record<string, unknown>): Promise<T | null> {
  if (!ML_SERVICE_URL) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${ML_SERVICE_URL}${endpointPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// Bootstrap SQLite database, synthetic dataset, users, ML models, and operational recommendations
const db = getDb();

function syncEvaluationSummaryFile(): void {
  const ff = getFootfallModel(db);
  const wt = getWaitingTimeModel(db);
  const nlp = getSentimentModel(db);
  saveEvaluationSummary({
    updated_at: new Date().toISOString(),
    data_source: 'sqlite_synthetic_demo',
    footfall: {
      active_model: ff.activeModelName,
      model_source: ff.modelSource,
      training_runtime: ff.trainingRuntime,
      artifact_path: ff.artifactPath,
      split_strategy: ff.splitStrategy,
      train_size: ff.trainSize,
      test_size: ff.testSize,
      feature_importances: ff.featureImportances,
      models: ff.metricsByModel,
    },
    waiting_time: {
      active_model: wt.activeModelName,
      model_source: wt.modelSource,
      training_runtime: wt.trainingRuntime,
      artifact_path: wt.artifactPath,
      split_strategy: wt.splitStrategy,
      train_size: wt.trainSize,
      test_size: wt.testSize,
      feature_importances: wt.featureImportances,
      models: wt.metricsByModel,
    },
    sentiment_nlp: {
      model_name: 'TF-IDF + Multinomial Naive Bayes',
      accuracy: nlp.accuracy,
      macro_f1: nlp.macroF1,
      train_size: nlp.trainSize,
      test_size: nlp.testSize,
    },
  });
}

function bootstrapIfEmpty(): void {
  const branchCount = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM branches`).get() as { cnt: number }
  ).cnt;

  if (branchCount === 0) {
    console.log('[BranchIQ] Seeding initial synthetic demonstration dataset...');
    const summary = generateSyntheticDataset(db, { seed: 20261214, daysBack: 45 });
    console.log(
      `[BranchIQ] Seeded ${summary.branchesCreated} branches, ${summary.visitsCreated} visits, ${summary.staffCreated} staff, ${summary.feedbackCreated} feedback entries.`
    );
  }

  ensureDemoUsers(db);

  // Load persisted trained artifacts from disk or train & save fresh models
  const ff = getFootfallModel(db);
  const wt = getWaitingTimeModel(db);
  const nlp = trainSentimentModel(db);
  syncEvaluationSummaryFile();
  console.log(
    `[BranchIQ] ML pipeline ready — Footfall: ${ff.activeModelName} [${ff.modelSource}] (train=${ff.trainSize}, test=${ff.testSize}), Wait: ${wt.activeModelName} [${wt.modelSource}] (train=${wt.trainSize}, test=${wt.testSize}), NLP Acc=${(nlp.accuracy * 100).toFixed(1)}%.`
  );

  const recCount = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM recommendations`).get() as { cnt: number }
  ).cnt;
  const legacyPendingCount = (
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM recommendations WHERE status = 'Pending' AND (evidence_json IS NULL OR evidence_json = '{}' OR evidence_json = '')`)
      .get() as { cnt: number }
  ).cnt;
  if (recCount === 0 || legacyPendingCount > 0) {
    regenerateRecommendationsAndAlerts(db);
  }
}

let bootstrapPromise: Promise<void> | null = null;

function ensureBootstrapped(): Promise<void> {
  if (!bootstrapPromise) {
    bootstrapPromise = new Promise<void>((resolve) => {
      setImmediate(() => {
        try {
          bootstrapIfEmpty();
        } catch (err) {
          console.error('[BranchIQ] Bootstrap initialization error:', err);
        } finally {
          resolve();
        }
      });
    });
  }
  return bootstrapPromise;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));
app.use('/api', (req, _res, next) => {
  if (req.path === '/health') {
    next();
    return;
  }
  ensureBootstrapped().then(() => next(), next);
});

const authenticate = createAuthMiddleware(db);

const VALID_SERVICES = new Set<string>(SERVICE_CATEGORIES);
const VALID_AVAILABILITY = new Set<string>(['Available', 'Busy', 'On Break', 'Off Duty']);
const VALID_REC_STATUS = new Set<string>(['Pending', 'Approved', 'Rejected', 'Completed']);
const VALID_APPT_STATUS = new Set<string>(['Scheduled', 'Completed', 'Cancelled', 'No-Show']);

// ---------- HEALTH & AUTH ENDPOINTS ----------

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', demoMode: true, timestamp: new Date().toISOString() });
});

app.get('/api/auth/status', (_req, res) => {
  try {
    const rows = db
      .prepare(`
        SELECT u.id, u.username, u.full_name, u.role, u.assigned_branch_id, b.branch_name
        FROM users u
        LEFT JOIN branches b ON u.assigned_branch_id = b.branch_id
        WHERE u.id IN ('USR-OPS', 'USR-MGR-01', 'USR-ADMIN')
        ORDER BY CASE u.role WHEN 'operations_manager' THEN 1 WHEN 'branch_manager' THEN 2 ELSE 3 END
      `)
      .all() as Array<{
      id: string;
      username: string;
      full_name: string;
      role: UserRole;
      assigned_branch_id: string | null;
      branch_name: string | null;
    }>;

    const roleLabels: Record<UserRole, string> = {
      operations_manager: 'Operations Manager',
      branch_manager: 'Branch Manager',
      admin: 'Bank Administrator',
    };

    res.json({
      adminClaimed: isAdminClaimed(db),
      usesEnvPasscode: isAdminEnvPasscodeConfigured(),
      demoPersonas: rows.map((r) => ({
        id: r.id,
        username: r.username,
        role: r.role,
        label: roleLabels[r.role],
        fullName: r.full_name,
        assignedBranchId: r.assigned_branch_id,
        assignedBranchName: r.branch_name,
        requiresPassword: r.role === 'admin',
      })),
    });
  } catch (err) {
    console.error('[API] GET /api/auth/status error:', err);
    res.status(500).json({ error: 'Failed to load authentication status.' });
  }
});

// Safe demonstration session starter for non-admin demonstration personas
app.post('/api/auth/demo-session', (req, res) => {
  const role = String(req.body?.role || 'operations_manager');
  if (role !== 'operations_manager' && role !== 'branch_manager') {
    res.status(400).json({
      error: 'Demo quick-access is restricted to Operations Manager and Branch Manager. Bank Administrator requires password authentication.',
    });
    return;
  }

  const userId = role === 'operations_manager' ? 'USR-OPS' : 'USR-MGR-01';
  const user = loadUserById(db, userId);
  if (!user) {
    res.status(404).json({ error: 'Demo persona account not found.' });
    return;
  }

  const token = issueSessionToken(user);
  res.json({ token, user });
});

// First-run one-time administrator password claim (locked permanently once claimed or if ADMIN_PASSCODE env is set)
app.post('/api/auth/claim-admin', (req, res) => {
  const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
  if (password.length < 8) {
    res.status(400).json({ error: 'Administrator password must be at least 8 characters long.' });
    return;
  }

  if (isAdminEnvPasscodeConfigured()) {
    res.status(409).json({ error: 'Administrator authentication is controlled by server ADMIN_PASSCODE.' });
    return;
  }

  if (isAdminClaimed(db)) {
    res.status(409).json({ error: 'Administrator account has already been claimed. Please sign in.' });
    return;
  }

  const ok = claimAdminPassword(db, password);
  if (!ok) {
    res.status(409).json({ error: 'Administrator account could not be claimed.' });
    return;
  }

  const user = loadUserById(db, 'USR-ADMIN');
  if (!user) {
    res.status(500).json({ error: 'Admin user record missing.' });
    return;
  }

  const token = issueSessionToken(user);
  res.status(201).json({ token, user });
});

// Standard credential login (supports Bank Administrator and any created users)
app.post('/api/auth/login', (req, res) => {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!username || !password) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }

  const row = db
    .prepare(`SELECT id, username, role, password_hash FROM users WHERE username = ? LIMIT 1`)
    .get(username) as { id: string; username: string; role: UserRole; password_hash: string } | undefined;

  if (!row) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  let valid = false;
  if (row.id === 'USR-ADMIN') {
    valid = verifyAdminCredentials(db, password);
  } else {
    valid = verifyPassword(password, row.password_hash);
  }

  if (!valid) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  const user = loadUserById(db, row.id);
  if (!user) {
    res.status(500).json({ error: 'Failed to load user profile.' });
    return;
  }

  const token = issueSessionToken(user);
  res.json({ token, user });
});

app.get('/api/auth/me', authenticate, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.authUser });
});

// ---------- MODULE 1: MAIN DASHBOARD ----------

app.get('/api/dashboard/overview', authenticate, (req: AuthenticatedRequest, res) => {
  try {
    const requestedBranch = typeof req.query.branchId === 'string' ? req.query.branchId : 'ALL';
    // Branch managers default to their assigned branch unless viewing comparative overview
    const effectiveBranch =
      req.authUser?.role === 'branch_manager' && requestedBranch === 'ALL' && req.authUser.assignedBranchId
        ? req.authUser.assignedBranchId
        : requestedBranch;

    const overview = buildDashboardOverview(db, {
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      branchId: effectiveBranch,
      serviceCategory:
        typeof req.query.serviceCategory === 'string' ? req.query.serviceCategory : 'ALL',
      timePeriod: typeof req.query.timePeriod === 'string' ? req.query.timePeriod : 'ALL',
    });
    res.json(overview);
  } catch (err) {
    console.error('[API] /api/dashboard/overview error:', err);
    res.status(500).json({ error: 'Failed to compute dashboard overview.' });
  }
});

// ---------- BRANCH MANAGEMENT ----------

app.get('/api/branches', authenticate, (req, res) => {
  try {
    const cityFilter = typeof req.query.city === 'string' ? req.query.city.trim() : 'ALL';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    let branches = listBranchesWithSummary(db);

    if (cityFilter && cityFilter !== 'ALL') {
      branches = branches.filter((b) => b.city === cityFilter);
    }
    if (search) {
      branches = branches.filter(
        (b) =>
          b.branch_name.toLowerCase().includes(search) ||
          b.branch_id.toLowerCase().includes(search) ||
          b.city.toLowerCase().includes(search)
      );
    }

    const cities = Array.from(
      new Set(
        (db.prepare(`SELECT DISTINCT city FROM branches ORDER BY city ASC`).all() as Array<{ city: string }>).map(
          (r) => r.city
        )
      )
    );

    res.json({ isDemoData: true, branches, cities });
  } catch (err) {
    console.error('[API] GET /api/branches error:', err);
    res.status(500).json({ error: 'Failed to load branches.' });
  }
});

app.get('/api/branches/:branch_id', authenticate, (req, res) => {
  try {
    const branchId = String(req.params.branch_id || '').trim();
    const row = db
      .prepare(`SELECT * FROM branches WHERE branch_id = ? LIMIT 1`)
      .get(branchId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: `Branch ${branchId} not found.` });
      return;
    }

    const branch = parseBranchRow(row);
    const staff = db
      .prepare(`SELECT * FROM staff WHERE branch_id = ? ORDER BY employee_id ASC`)
      .all(branchId);
    const queues = db
      .prepare(`SELECT * FROM queue_records WHERE branch_id = ? ORDER BY current_queue_length DESC`)
      .all(branchId);
    const appointments = db
      .prepare(`
        SELECT * FROM appointments
        WHERE branch_id = ?
        ORDER BY appointment_date DESC, appointment_time ASC
        LIMIT 25
      `)
      .all(branchId);

    res.json({ isDemoData: true, branch, staff, queues, appointments });
  } catch (err) {
    console.error('[API] GET /api/branches/:id error:', err);
    res.status(500).json({ error: 'Failed to load branch details.' });
  }
});

app.post('/api/branches', authenticate, requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  try {
    const branchName = typeof req.body?.branch_name === 'string' ? req.body.branch_name.trim() : '';
    const city = typeof req.body?.city === 'string' ? req.body.city.trim() : '';
    const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
    const latitude = Number(req.body?.latitude);
    const longitude = Number(req.body?.longitude);
    const totalStaff = Number(req.body?.total_staff);
    const operatingHours =
      typeof req.body?.operating_hours === 'string' && req.body.operating_hours.trim()
        ? req.body.operating_hours.trim()
        : '09:00 - 17:00';
    const servicesRaw = Array.isArray(req.body?.available_services) ? req.body.available_services : [];
    const availableServices = servicesRaw.filter((s: unknown) => typeof s === 'string' && VALID_SERVICES.has(s));

    if (!branchName || !city || !address) {
      res.status(400).json({ error: 'Branch name, city, and address are required.' });
      return;
    }
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      res.status(400).json({ error: 'Valid latitude (-90 to 90) and longitude (-180 to 180) are required.' });
      return;
    }
    if (!Number.isInteger(totalStaff) || totalStaff < 1 || totalStaff > 100) {
      res.status(400).json({ error: 'Total staff must be an integer between 1 and 100.' });
      return;
    }
    if (availableServices.length === 0) {
      res.status(400).json({ error: 'Select at least one valid banking service category.' });
      return;
    }

    const nextNum =
      ((db.prepare(`SELECT COUNT(*) AS cnt FROM branches`).get() as { cnt: number }).cnt || 0) + 1;
    const branchId = `BR-${String(nextNum).padStart(3, '0')}-${Date.now().toString().slice(-3)}`;
    const nowIso = new Date().toISOString();

    db.exec('BEGIN TRANSACTION;');
    try {
      db.prepare(`
        INSERT INTO branches (
          branch_id, branch_name, city, address, latitude, longitude,
          available_services, total_staff, operating_hours, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        branchId,
        branchName,
        city,
        address,
        latitude,
        longitude,
        JSON.stringify(availableServices),
        totalStaff,
        operatingHours,
        nowIso
      );

      // Seed initial staff & queue rows for the new branch so analytics never divide by zero
      const insertStaff = db.prepare(`
        INSERT INTO staff (employee_id, branch_id, staff_role, assigned_service, shift_start, shift_end, availability_status, updated_at)
        VALUES (?, ?, ?, ?, '09:00', '17:00', 'Available', ?)
      `);
      for (let i = 0; i < totalStaff; i++) {
        const svc = availableServices[i % availableServices.length];
        insertStaff.run(`EMP-${branchId.slice(-3)}-${i + 1}`, branchId, 'Branch Specialist', svc, nowIso);
      }

      const insertQueue = db.prepare(`
        INSERT INTO queue_records (queue_id, branch_id, service_category, current_queue_length, active_counters, available_staff, timestamp)
        VALUES (?, ?, ?, 2, 1, 1, ?)
      `);
      availableServices.forEach((svc: string, idx: number) => {
        insertQueue.run(`QUE-${branchId.slice(-3)}-${idx + 1}`, branchId, svc, nowIso);
      });

      db.exec('COMMIT;');
    } catch (innerErr) {
      db.exec('ROLLBACK;');
      throw innerErr;
    }

    res.status(201).json({
      branch_id: branchId,
      branch_name: branchName,
      city,
      address,
      latitude,
      longitude,
      available_services: availableServices,
      total_staff: totalStaff,
      operating_hours: operatingHours,
      created_at: nowIso,
    });
  } catch (err) {
    console.error('[API] POST /api/branches error:', err);
    res.status(500).json({ error: 'Failed to create branch record.' });
  }
});

app.put('/api/branches/:branch_id', authenticate, requireRoles('admin'), (req, res) => {
  try {
    const branchId = String(req.params.branch_id || '').trim();
    const existingRow = db
      .prepare(`SELECT * FROM branches WHERE branch_id = ? LIMIT 1`)
      .get(branchId) as Record<string, unknown> | undefined;
    if (!existingRow) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }

    const current = parseBranchRow(existingRow);
    const branchName =
      typeof req.body?.branch_name === 'string' && req.body.branch_name.trim()
        ? req.body.branch_name.trim()
        : current.branch_name;
    const city =
      typeof req.body?.city === 'string' && req.body.city.trim()
        ? req.body.city.trim()
        : current.city;
    const address =
      typeof req.body?.address === 'string' && req.body.address.trim()
        ? req.body.address.trim()
        : current.address;
    const operatingHours =
      typeof req.body?.operating_hours === 'string' && req.body.operating_hours.trim()
        ? req.body.operating_hours.trim()
        : current.operating_hours;
    const totalStaff =
      req.body?.total_staff !== undefined ? Number(req.body.total_staff) : current.total_staff;
    const servicesRaw = Array.isArray(req.body?.available_services)
      ? req.body.available_services.filter((s: unknown) => typeof s === 'string' && VALID_SERVICES.has(s))
      : current.available_services;

    if (!Number.isInteger(totalStaff) || totalStaff < 1 || totalStaff > 100) {
      res.status(400).json({ error: 'Total staff must be an integer between 1 and 100.' });
      return;
    }
    if (servicesRaw.length === 0) {
      res.status(400).json({ error: 'Select at least one valid banking service category.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.exec('BEGIN TRANSACTION;');
    try {
      db.prepare(`
        UPDATE branches
        SET branch_name = ?, city = ?, address = ?, operating_hours = ?, total_staff = ?, available_services = ?
        WHERE branch_id = ?
      `).run(
        branchName,
        city,
        address,
        operatingHours,
        totalStaff,
        JSON.stringify(servicesRaw),
        branchId
      );

      // Sync queue_records for any newly added or removed services
      const existingQueues = db
        .prepare(`SELECT queue_id, service_category FROM queue_records WHERE branch_id = ?`)
        .all(branchId) as Array<{ queue_id: string; service_category: string }>;
      const existingSvcSet = new Set(existingQueues.map((q) => q.service_category));

      for (const q of existingQueues) {
        if (!servicesRaw.includes(q.service_category)) {
          db.prepare(`DELETE FROM queue_records WHERE queue_id = ?`).run(q.queue_id);
        }
      }
      const insertQueue = db.prepare(`
        INSERT INTO queue_records (queue_id, branch_id, service_category, current_queue_length, active_counters, available_staff, timestamp)
        VALUES (?, ?, ?, 2, 1, 1, ?)
      `);
      servicesRaw.forEach((svc: string, idx: number) => {
        if (!existingSvcSet.has(svc)) {
          insertQueue.run(`QUE-${branchId.slice(-3)}-${Date.now().toString().slice(-3)}-${idx}`, branchId, svc, nowIso);
        }
      });

      db.exec('COMMIT;');
    } catch (innerErr) {
      db.exec('ROLLBACK;');
      throw innerErr;
    }

    res.json({
      ...current,
      branch_name: branchName,
      city,
      address,
      operating_hours: operatingHours,
      total_staff: totalStaff,
      available_services: servicesRaw,
    });
  } catch (err) {
    console.error('[API] PUT /api/branches/:id error:', err);
    res.status(500).json({ error: 'Failed to update branch.' });
  }
});

app.delete('/api/branches/:branch_id', authenticate, requireRoles('admin'), (req, res) => {
  try {
    const branchId = String(req.params.branch_id || '').trim();
    const resDel = db.prepare(`DELETE FROM branches WHERE branch_id = ?`).run(branchId);
    if (Number(resDel.changes) === 0) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    res.json({ deleted: true, branch_id: branchId });
  } catch (err) {
    console.error('[API] DELETE /api/branches/:id error:', err);
    res.status(500).json({ error: 'Failed to delete branch.' });
  }
});

// Live Queue Snapshot Update (persisted to SQLite)
app.put('/api/queues/:queue_id', authenticate, (req: AuthenticatedRequest, res) => {
  try {
    const queueId = String(req.params.queue_id || '').trim();
    const existing = db
      .prepare(`SELECT queue_id, branch_id FROM queue_records WHERE queue_id = ? LIMIT 1`)
      .get(queueId) as { queue_id: string; branch_id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Queue record not found.' });
      return;
    }

    if (
      req.authUser?.role === 'branch_manager' &&
      req.authUser.assignedBranchId &&
      existing.branch_id !== req.authUser.assignedBranchId
    ) {
      res.status(403).json({ error: 'Branch managers can only update queues for their assigned branch.' });
      return;
    }

    const queueLength = Number(req.body?.current_queue_length);
    const activeCounters = Number(req.body?.active_counters);
    const availableStaff = Number(req.body?.available_staff);

    if (!Number.isInteger(queueLength) || queueLength < 0 || queueLength > 120) {
      res.status(400).json({ error: 'Queue length must be an integer between 0 and 120.' });
      return;
    }
    if (!Number.isInteger(activeCounters) || activeCounters < 1 || activeCounters > 30) {
      res.status(400).json({ error: 'Active counters must be an integer between 1 and 30.' });
      return;
    }
    if (!Number.isInteger(availableStaff) || availableStaff < 0 || availableStaff > 50) {
      res.status(400).json({ error: 'Available staff must be an integer between 0 and 50.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE queue_records
      SET current_queue_length = ?, active_counters = ?, available_staff = ?, timestamp = ?
      WHERE queue_id = ?
    `).run(queueLength, activeCounters, availableStaff, nowIso, queueId);

    res.json({
      queue_id: queueId,
      branch_id: existing.branch_id,
      current_queue_length: queueLength,
      active_counters: activeCounters,
      available_staff: availableStaff,
      timestamp: nowIso,
    });
  } catch (err) {
    console.error('[API] PUT /api/queues/:id error:', err);
    res.status(500).json({ error: 'Failed to update queue snapshot.' });
  }
});

// ---------- MODULE 2: CUSTOMER FOOTFALL PREDICTION ----------

app.get('/api/footfall/predict', authenticate, (req, res) => {
  try {
    const branches = listBranchesWithSummary(db);
    if (branches.length === 0) {
      res.status(404).json({ error: 'No branches available for prediction.' });
      return;
    }

    const branchId =
      typeof req.query.branchId === 'string' && req.query.branchId.trim()
        ? req.query.branchId.trim()
        : branches[0].branch_id;

    const targetDate =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getTomorrowDateString();

    const isHoliday = req.query.isHoliday === 'true';

    const selectedBranch = branches.find((b) => b.branch_id === branchId);
    if (!selectedBranch) {
      res.status(404).json({ error: `Branch ${branchId} not found.` });
      return;
    }

    const forecast = predictBranchFootfallForDate(db, branchId, targetDate, isHoliday);

    // Branch-wise comparison for the same date
    const branchComparison = branches.map((b) => {
      const f = predictBranchFootfallForDate(db, b.branch_id, targetDate, isHoliday);
      return {
        branchId: b.branch_id,
        branchName: b.branch_name,
        city: b.city,
        expectedCustomers: f.totalExpectedCustomers,
        trafficCategory: f.dailyTrafficCategory,
        peakHours: f.peakHours,
      };
    });

    // Store snapshot prediction in ml_predictions table
    const nowIso = new Date().toISOString();
    const peakHr = forecast.hourlyForecast.reduce(
      (max, cur) => (cur.expectedCustomers > max.expectedCustomers ? cur : max),
      forecast.hourlyForecast[0]
    );
    if (peakHr) {
      db.prepare(`
        INSERT OR REPLACE INTO ml_predictions (
          prediction_id, model_type, branch_id, target_date, target_hour,
          service_category, predicted_value, lower_bound, upper_bound,
          category_label, model_name, created_at
        ) VALUES (?, 'footfall', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
      `).run(
        `PRD-FF-${branchId}-${targetDate}`,
        branchId,
        targetDate,
        peakHr.hour,
        forecast.totalExpectedCustomers,
        Math.round(forecast.hourlyForecast.reduce((s, h) => s + h.lowerBound, 0)),
        Math.round(forecast.hourlyForecast.reduce((s, h) => s + h.upperBound, 0)),
        forecast.dailyTrafficCategory,
        forecast.modelName,
        nowIso
      );
    }

    const modelInfo = getFootfallModel(db);

    res.json({
      isDemoData: true,
      branchName: selectedBranch.branch_name,
      isHoliday,
      forecast,
      branchComparison: branchComparison.sort((a, b) => b.expectedCustomers - a.expectedCustomers),
      modelComparison: modelInfo.metricsByModel,
    });
  } catch (err) {
    console.error('[API] GET /api/footfall/predict error:', err);
    res.status(500).json({ error: 'Failed to generate footfall prediction.' });
  }
});

// ---------- MODULE 3: WAITING TIME PREDICTION ----------

app.get('/api/waiting-time/predict', authenticate, (req, res) => {
  try {
    const branches = listBranchesWithSummary(db);
    if (branches.length === 0) {
      res.status(404).json({ error: 'No branches available.' });
      return;
    }

    const branchId =
      typeof req.query.branchId === 'string' && req.query.branchId.trim()
        ? req.query.branchId.trim()
        : branches[0].branch_id;
    const branch = branches.find((b) => b.branch_id === branchId);
    if (!branch) {
      res.status(404).json({ error: `Branch ${branchId} not found.` });
      return;
    }

    const serviceCategoryRaw =
      typeof req.query.serviceCategory === 'string' ? req.query.serviceCategory : branch.available_services[0];
    const serviceCategory: ServiceCategory = VALID_SERVICES.has(serviceCategoryRaw)
      ? (serviceCategoryRaw as ServiceCategory)
      : 'Cash deposit';

    const liveQueueRow = db
      .prepare(`
        SELECT current_queue_length, active_counters, available_staff
        FROM queue_records
        WHERE branch_id = ? AND service_category = ?
        LIMIT 1
      `)
      .get(branchId, serviceCategory) as
      | { current_queue_length: number; active_counters: number; available_staff: number }
      | undefined;

    const liveBranchSnapshot = {
      currentQueueLength:
        liveQueueRow?.current_queue_length ??
        Math.max(2, Math.round((branch.current_queue_total ?? 8) / Math.max(1, branch.available_services.length))),
      availableEmployees: Math.max(1, branch.available_staff_count ?? branch.total_staff),
      activeCounters: Math.max(
        1,
        liveQueueRow?.active_counters ?? Math.round((branch.available_staff_count ?? 4) * 0.75)
      ),
      expectedArrivalRate: Math.max(2, Math.round((branch.recent_daily_footfall ?? 40) / 8)),
    };

    const currentQueueLength = Math.min(
      60,
      Math.max(0, Number(req.query.queueLength ?? liveBranchSnapshot.currentQueueLength))
    );
    const availableEmployees = Math.min(
      30,
      Math.max(1, Number(req.query.availableEmployees ?? liveBranchSnapshot.availableEmployees))
    );
    const activeCounters = Math.min(
      20,
      Math.max(1, Number(req.query.activeCounters ?? liveBranchSnapshot.activeCounters))
    );
    const expectedArrivalRate = Math.min(
      50,
      Math.max(1, Number(req.query.arrivalRate ?? liveBranchSnapshot.expectedArrivalRate))
    );
    const hour = Math.min(17, Math.max(9, Number(req.query.hour ?? 12)));

    const prediction = predictWaitingTime(db, {
      branchId,
      serviceCategory,
      currentQueueLength,
      availableEmployees,
      activeCounters,
      expectedArrivalRate,
      hour,
    });

    // Persist waiting-time prediction snapshot in SQLite ml_predictions table
    const nowIso = new Date().toISOString();
    const todayStr = nowIso.slice(0, 10);
    db.prepare(`
      INSERT OR REPLACE INTO ml_predictions (
        prediction_id, model_type, branch_id, target_date, target_hour,
        service_category, predicted_value, lower_bound, upper_bound,
        category_label, model_name, created_at
      ) VALUES (?, 'waiting_time', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `PRD-WT-${branchId}-${serviceCategory.replace(/\s+/g, '')}-${hour}`,
      branchId,
      todayStr,
      hour,
      serviceCategory,
      prediction.predictedWaitMinutes,
      prediction.lowerBound,
      prediction.upperBound,
      prediction.waitCategory,
      prediction.modelName,
      nowIso
    );

    // Hourly actual vs predicted waiting time trend for this branch
    const actualByHour = db
      .prepare(`
        SELECT arrival_hour AS hour, ROUND(AVG(waiting_time), 1) AS actual_wait, COUNT(*) AS visits
        FROM customer_visits
        WHERE branch_id = ?
        GROUP BY arrival_hour
        ORDER BY arrival_hour ASC
      `)
      .all(branchId) as Array<{ hour: number; actual_wait: number; visits: number }>;

    const hourlyTrend = [9, 10, 11, 12, 13, 14, 15, 16].map((hr) => {
      const actual = actualByHour.find((a) => a.hour === hr);
      const predHr = predictWaitingTime(db, {
        branchId,
        serviceCategory,
        currentQueueLength: Math.max(1, Math.round(currentQueueLength * (hr >= 11 && hr <= 13 ? 1.15 : 0.85))),
        availableEmployees,
        activeCounters,
        expectedArrivalRate,
        hour: hr,
      });
      return {
        hourLabel: `${String(hr).padStart(2, '0')}:00`,
        actualMeasuredWait: actual?.actual_wait ?? null,
        predictedWait: predHr.predictedWaitMinutes,
      };
    });

    // Branch-level comparison (actual historical vs current predicted wait)
    const branchComparison = branches.map((b) => {
      const svc = b.available_services.includes(serviceCategory)
        ? serviceCategory
        : b.available_services[0];
      const pred = predictWaitingTime(db, {
        branchId: b.branch_id,
        serviceCategory: svc,
        currentQueueLength: Math.max(2, Math.round((b.current_queue_total ?? 10) / Math.max(1, b.available_services.length))),
        availableEmployees: Math.max(2, b.available_staff_count ?? 5),
        activeCounters: Math.max(2, Math.round((b.available_staff_count ?? 5) * 0.75)),
        expectedArrivalRate: Math.max(3, Math.round((b.recent_daily_footfall ?? 40) / 8)),
        hour,
      });
      return {
        branchId: b.branch_id,
        branchName: b.branch_name,
        actualMeasuredWait: b.avg_wait_time ?? 0,
        predictedWait: pred.predictedWaitMinutes,
        waitCategory: pred.waitCategory,
      };
    });

    const modelInfo = getWaitingTimeModel(db);

    res.json({
      isDemoData: true,
      liveBranchSnapshot,
      inputs: {
        branchId,
        branchName: branch.branch_name,
        serviceCategory,
        currentQueueLength,
        availableEmployees,
        activeCounters,
        expectedArrivalRate,
        hour,
      },
      prediction,
      hourlyTrend,
      branchComparison,
      modelComparison: modelInfo.metricsByModel,
    });
  } catch (err) {
    console.error('[API] GET /api/waiting-time/predict error:', err);
    res.status(500).json({ error: 'Failed to generate waiting time prediction.' });
  }
});

// Persisted ML prediction history from SQLite ml_predictions table
app.get('/api/predictions/history', authenticate, (req, res) => {
  try {
    const modelType = typeof req.query.modelType === 'string' ? req.query.modelType : 'ALL';
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : 'ALL';

    const where: string[] = ['1=1'];
    const params: string[] = [];
    if (modelType === 'footfall' || modelType === 'waiting_time') {
      where.push('p.model_type = ?');
      params.push(modelType);
    }
    if (branchId !== 'ALL') {
      where.push('p.branch_id = ?');
      params.push(branchId);
    }

    const records = db
      .prepare(`
        SELECT p.*, b.branch_name
        FROM ml_predictions p
        JOIN branches b ON p.branch_id = b.branch_id
        WHERE ${where.join(' AND ')}
        ORDER BY p.created_at DESC
        LIMIT 25
      `)
      .all(...params);

    res.json({ isDemoData: true, predictions: records });
  } catch (err) {
    console.error('[API] GET /api/predictions/history error:', err);
    res.status(500).json({ error: 'Failed to load prediction history.' });
  }
});

// Dedicated JSON ML Prediction APIs (supports external FastAPI via ML_SERVICE_URL or saved disk artifacts)
app.post('/api/ml/footfall/predict', authenticate, async (req, res) => {
  try {
    const branchId = typeof req.body?.branchId === 'string' ? req.body.branchId.trim() : '';
    const targetDate =
      typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
        ? req.body.date
        : getTomorrowDateString();
    const isHoliday = Boolean(req.body?.isHoliday);

    const branchRow = db
      .prepare(`SELECT branch_id, branch_name FROM branches WHERE branch_id = ?`)
      .get(branchId) as { branch_id: string; branch_name: string } | undefined;
    if (!branchRow) {
      res.status(404).json({ error: `Branch ${branchId || '(empty)'} not found.` });
      return;
    }

    const apptRows = db
      .prepare(`
        SELECT CAST(substr(appointment_time, 1, 2) AS INTEGER) AS appt_hour, COUNT(*) AS cnt
        FROM appointments
        WHERE branch_id = ? AND appointment_date = ? AND appointment_status != 'Cancelled'
        GROUP BY appt_hour
      `)
      .all(branchId, targetDate) as Array<{ appt_hour: number; cnt: number }>;
    const apptsByHour: Record<number, number> = {};
    for (const r of apptRows) apptsByHour[r.appt_hour] = r.cnt;

    const externalResult = await tryExternalMlService<Record<string, unknown>>('/predict/footfall', {
      branch_id: branchId,
      target_date: targetDate,
      is_holiday: isHoliday,
      scheduled_appointments_by_hour: apptsByHour,
    });

    if (externalResult) {
      res.json({
        isDemoData: true,
        branchName: branchRow.branch_name,
        isHoliday,
        forecast: externalResult,
      });
      return;
    }

    const forecast = predictBranchFootfallForDate(db, branchId, targetDate, isHoliday);
    const modelState = getFootfallModel(db);
    res.json({
      isDemoData: true,
      branchName: branchRow.branch_name,
      isHoliday,
      forecast,
      featureImportances: modelState.featureImportances,
      modelComparison: modelState.metricsByModel,
    });
  } catch (err) {
    console.error('[API] POST /api/ml/footfall/predict error:', err);
    res.status(500).json({ error: 'Failed to run footfall model inference.' });
  }
});

app.post('/api/ml/waiting-time/predict', authenticate, async (req, res) => {
  try {
    const branchId = typeof req.body?.branchId === 'string' ? req.body.branchId.trim() : '';
    const serviceCategoryRaw = String(req.body?.serviceCategory || '').trim();
    const branchRow = db
      .prepare(`SELECT branch_id, branch_name FROM branches WHERE branch_id = ?`)
      .get(branchId) as { branch_id: string; branch_name: string } | undefined;
    if (!branchRow) {
      res.status(404).json({ error: `Branch ${branchId || '(empty)'} not found.` });
      return;
    }
    if (!VALID_SERVICES.has(serviceCategoryRaw)) {
      res.status(400).json({ error: 'Valid serviceCategory is required.' });
      return;
    }
    const serviceCategory = serviceCategoryRaw as ServiceCategory;
    const currentQueueLength = Math.min(100, Math.max(0, Number(req.body?.currentQueueLength ?? 8)));
    const availableEmployees = Math.min(50, Math.max(1, Number(req.body?.availableEmployees ?? 5)));
    const activeCounters = Math.min(30, Math.max(1, Number(req.body?.activeCounters ?? 4)));
    const expectedArrivalRate = Math.min(100, Math.max(1, Number(req.body?.expectedArrivalRate ?? 10)));
    const hour = Math.min(19, Math.max(8, Math.round(Number(req.body?.hour ?? 12))));
    const avgServiceDuration =
      req.body?.avgServiceDuration !== undefined && Number.isFinite(Number(req.body.avgServiceDuration))
        ? Math.min(90, Math.max(1, Number(req.body.avgServiceDuration)))
        : undefined;

    const externalResult = await tryExternalMlService<Record<string, unknown>>('/predict/waiting-time', {
      branch_id: branchId,
      service_category: serviceCategory,
      current_queue_length: currentQueueLength,
      available_employees: availableEmployees,
      active_counters: activeCounters,
      expected_arrival_rate: expectedArrivalRate,
      hour,
      avg_service_duration: avgServiceDuration ?? null,
    });

    if (externalResult) {
      res.json({
        isDemoData: true,
        branchName: branchRow.branch_name,
        inputs: {
          branchId,
          serviceCategory,
          currentQueueLength,
          availableEmployees,
          activeCounters,
          expectedArrivalRate,
          hour,
        },
        prediction: externalResult,
      });
      return;
    }

    const prediction = predictWaitingTime(db, {
      branchId,
      serviceCategory,
      currentQueueLength,
      availableEmployees,
      activeCounters,
      expectedArrivalRate,
      hour,
      avgServiceDuration,
    });
    const modelState = getWaitingTimeModel(db);
    res.json({
      isDemoData: true,
      branchName: branchRow.branch_name,
      inputs: {
        branchId,
        serviceCategory,
        currentQueueLength,
        availableEmployees,
        activeCounters,
        expectedArrivalRate,
        hour,
      },
      prediction,
      featureImportances: modelState.featureImportances,
      modelComparison: modelState.metricsByModel,
    });
  } catch (err) {
    console.error('[API] POST /api/ml/waiting-time/predict error:', err);
    res.status(500).json({ error: 'Failed to run waiting-time model inference.' });
  }
});

// ---------- MODULE 4: STAFF OPTIMIZATION & STAFF MANAGEMENT ----------

app.get('/api/staff/optimization', authenticate, (req, res) => {
  try {
    const targetDate =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getTomorrowDateString();
    const branchFilter = typeof req.query.branchId === 'string' ? req.query.branchId : 'ALL';

    const availabilityFilter =
      typeof req.query.availability === 'string' ? req.query.availability : 'ALL';
    const searchFilter =
      typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    const opt = computeStaffOptimization(db, targetDate);

    const rosterWhere: string[] = ['1=1'];
    const rosterParams: string[] = [];
    if (branchFilter !== 'ALL') {
      rosterWhere.push('s.branch_id = ?');
      rosterParams.push(branchFilter);
    }
    if (availabilityFilter !== 'ALL' && VALID_AVAILABILITY.has(availabilityFilter)) {
      rosterWhere.push('s.availability_status = ?');
      rosterParams.push(availabilityFilter);
    }
    if (searchFilter) {
      rosterWhere.push(
        '(LOWER(s.employee_id) LIKE ? OR LOWER(s.staff_role) LIKE ? OR LOWER(s.assigned_service) LIKE ? OR LOWER(b.branch_name) LIKE ?)'
      );
      const like = `%${searchFilter}%`;
      rosterParams.push(like, like, like, like);
    }

    const staffRoster = db
      .prepare(`
        SELECT s.*, b.branch_name
        FROM staff s
        JOIN branches b ON s.branch_id = b.branch_id
        WHERE ${rosterWhere.join(' AND ')}
        ORDER BY s.branch_id ASC, s.employee_id ASC
      `)
      .all(...rosterParams);

    res.json({
      ...opt,
      branches:
        branchFilter === 'ALL'
          ? opt.branches
          : opt.branches.filter((b) => b.branchId === branchFilter),
      staffRoster,
    });
  } catch (err) {
    console.error('[API] GET /api/staff/optimization error:', err);
    res.status(500).json({ error: 'Failed to compute staff optimization.' });
  }
});

app.put('/api/staff/:employee_id/availability', authenticate, (req: AuthenticatedRequest, res) => {
  try {
    const employeeId = String(req.params.employee_id || '').trim();
    const availabilityStatus = String(req.body?.availability_status || '').trim();

    if (!VALID_AVAILABILITY.has(availabilityStatus)) {
      res.status(400).json({
        error: 'Invalid availability status. Must be Available, Busy, On Break, or Off Duty.',
      });
      return;
    }

    const existing = db
      .prepare(`SELECT employee_id, branch_id FROM staff WHERE employee_id = ? LIMIT 1`)
      .get(employeeId) as { employee_id: string; branch_id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }

    // Branch managers can only update staff in their assigned branch
    if (
      req.authUser?.role === 'branch_manager' &&
      req.authUser.assignedBranchId &&
      existing.branch_id !== req.authUser.assignedBranchId
    ) {
      res.status(403).json({ error: 'Branch managers can only update staff within their assigned branch.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE staff SET availability_status = ?, updated_at = ?
      WHERE employee_id = ?
    `).run(availabilityStatus as StaffAvailability, nowIso, employeeId);

    res.json({
      employee_id: employeeId,
      availability_status: availabilityStatus,
      updated_at: nowIso,
    });
  } catch (err) {
    console.error('[API] PUT /api/staff/:id/availability error:', err);
    res.status(500).json({ error: 'Failed to update staff availability.' });
  }
});

// ---------- APPOINTMENTS MANAGEMENT ----------

app.get('/api/appointments', authenticate, (req, res) => {
  try {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : 'ALL';
    const rows = db
      .prepare(`
        SELECT a.*, b.branch_name
        FROM appointments a
        JOIN branches b ON a.branch_id = b.branch_id
        ${branchId !== 'ALL' ? 'WHERE a.branch_id = ?' : ''}
        ORDER BY a.appointment_date DESC, a.appointment_time ASC
        LIMIT 80
      `)
      .all(...(branchId !== 'ALL' ? [branchId] : []));
    res.json({ isDemoData: true, appointments: rows });
  } catch (err) {
    console.error('[API] GET /api/appointments error:', err);
    res.status(500).json({ error: 'Failed to load appointments.' });
  }
});

app.post('/api/appointments', authenticate, (req: AuthenticatedRequest, res) => {
  try {
    const branchId = String(req.body?.branch_id || '').trim();
    const appointmentDate = String(req.body?.appointment_date || '').trim();
    const appointmentTime = String(req.body?.appointment_time || '').trim();
    const serviceCategory = String(req.body?.service_category || '').trim();

    if (!branchId || !/^\d{4}-\d{2}-\d{2}$/.test(appointmentDate) || !/^\d{2}:\d{2}$/.test(appointmentTime)) {
      res.status(400).json({ error: 'Valid branch_id, appointment_date (YYYY-MM-DD), and appointment_time (HH:MM) are required.' });
      return;
    }
    if (
      req.authUser?.role === 'branch_manager' &&
      req.authUser.assignedBranchId &&
      branchId !== req.authUser.assignedBranchId
    ) {
      res.status(403).json({ error: 'Branch managers can only schedule appointments for their assigned branch.' });
      return;
    }
    if (!VALID_SERVICES.has(serviceCategory)) {
      res.status(400).json({ error: 'Invalid service category.' });
      return;
    }

    const branchRow = db
      .prepare(`SELECT available_services FROM branches WHERE branch_id = ? LIMIT 1`)
      .get(branchId) as { available_services: string } | undefined;

    if (!branchRow) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const offered = JSON.parse(branchRow.available_services) as string[];
    if (!offered.includes(serviceCategory)) {
      res.status(400).json({ error: `Selected branch does not offer ${serviceCategory}.` });
      return;
    }

    const id = `APT-${Date.now().toString().slice(-6)}`;
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO appointments (
        appointment_id, branch_id, appointment_date, appointment_time,
        service_category, appointment_status, created_at
      ) VALUES (?, ?, ?, ?, ?, 'Scheduled', ?)
    `).run(id, branchId, appointmentDate, appointmentTime, serviceCategory, nowIso);

    res.status(201).json({
      appointment_id: id,
      branch_id: branchId,
      appointment_date: appointmentDate,
      appointment_time: appointmentTime,
      service_category: serviceCategory,
      appointment_status: 'Scheduled',
      created_at: nowIso,
    });
  } catch (err) {
    console.error('[API] POST /api/appointments error:', err);
    res.status(500).json({ error: 'Failed to create appointment.' });
  }
});

app.put('/api/appointments/:appointment_id', authenticate, (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.appointment_id || '').trim();
    const status = String(req.body?.appointment_status || '').trim();
    if (!VALID_APPT_STATUS.has(status)) {
      res.status(400).json({ error: 'Invalid appointment status.' });
      return;
    }
    const existing = db
      .prepare(`SELECT appointment_id, branch_id FROM appointments WHERE appointment_id = ? LIMIT 1`)
      .get(id) as { appointment_id: string; branch_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }
    if (
      req.authUser?.role === 'branch_manager' &&
      req.authUser.assignedBranchId &&
      existing.branch_id !== req.authUser.assignedBranchId
    ) {
      res.status(403).json({ error: 'Branch managers can only update appointments for their assigned branch.' });
      return;
    }
    db.prepare(`UPDATE appointments SET appointment_status = ? WHERE appointment_id = ?`).run(status, id);
    res.json({ appointment_id: id, appointment_status: status });
  } catch (err) {
    console.error('[API] PUT /api/appointments/:id error:', err);
    res.status(500).json({ error: 'Failed to update appointment.' });
  }
});

// ---------- MODULE 5: SERVICE BOTTLENECK DETECTION ----------

app.get('/api/bottlenecks', authenticate, (req, res) => {
  try {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : 'ALL';
    const data = detectServiceBottlenecks(db, branchId);
    res.json(data);
  } catch (err) {
    console.error('[API] GET /api/bottlenecks error:', err);
    res.status(500).json({ error: 'Failed to analyze service bottlenecks.' });
  }
});

// ---------- MODULE 6: CUSTOMER REDIRECTION ENGINE ----------

app.get('/api/redirection/recommendations', authenticate, (req, res) => {
  try {
    const branches = listBranchesWithSummary(db);
    if (branches.length === 0) {
      res.status(404).json({ error: 'No branches available.' });
      return;
    }
    const branchId =
      typeof req.query.branchId === 'string' && req.query.branchId.trim()
        ? req.query.branchId.trim()
        : branches[0].branch_id;
    const serviceRaw =
      typeof req.query.serviceCategory === 'string' ? req.query.serviceCategory : 'Account opening';
    const serviceCategory: ServiceCategory = VALID_SERVICES.has(serviceRaw)
      ? (serviceRaw as ServiceCategory)
      : 'Account opening';

    const result = computeRedirectionRecommendations(db, branchId, serviceCategory);
    if (!result) {
      res.status(404).json({ error: `Branch ${branchId} not found.` });
      return;
    }
    res.json(result);
  } catch (err) {
    console.error('[API] GET /api/redirection/recommendations error:', err);
    res.status(500).json({ error: 'Failed to compute redirection recommendations.' });
  }
});

// ---------- MODULE 7: CUSTOMER FEEDBACK ANALYTICS & NLP ----------

app.get('/api/feedback/analytics', authenticate, (req, res) => {
  try {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : 'ALL';
    const sentimentFilter = typeof req.query.sentiment === 'string' ? req.query.sentiment : 'ALL';
    const serviceFilter =
      typeof req.query.serviceCategory === 'string' ? req.query.serviceCategory : 'ALL';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    const where: string[] = ['1=1'];
    const params: string[] = [];
    if (branchId !== 'ALL') {
      where.push('f.branch_id = ?');
      params.push(branchId);
    }
    if (sentimentFilter !== 'ALL' && ['Positive', 'Neutral', 'Negative'].includes(sentimentFilter)) {
      where.push('f.sentiment_label = ?');
      params.push(sentimentFilter);
    }
    if (serviceFilter !== 'ALL' && VALID_SERVICES.has(serviceFilter)) {
      where.push('f.service_category = ?');
      params.push(serviceFilter);
    }
    if (search) {
      where.push('(LOWER(f.feedback_text) LIKE ? OR LOWER(f.service_category) LIKE ? OR LOWER(b.branch_name) LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const whereSql = where.join(' AND ');

    const entries = db
      .prepare(`
        SELECT f.*, b.branch_name
        FROM customer_feedback f
        JOIN branches b ON f.branch_id = b.branch_id
        WHERE ${whereSql}
        ORDER BY f.feedback_date DESC, f.created_at DESC
        LIMIT 150
      `)
      .all(...params) as Array<Record<string, unknown>>;

    const parsedEntries = entries.map((e) => ({
      ...e,
      detected_topics: (() => {
        try {
          return JSON.parse(String(e.detected_topics));
        } catch {
          return [];
        }
      })(),
    }));

    const sentimentDist = db
      .prepare(`
        SELECT sentiment_label AS label, COUNT(*) AS count
        FROM customer_feedback f
        WHERE ${branchId !== 'ALL' ? 'f.branch_id = ?' : '1=1'}
        GROUP BY sentiment_label
      `)
      .all(...(branchId !== 'ALL' ? [branchId] : [])) as Array<{ label: string; count: number }>;

    // Topic frequency across filtered branch
    const allBranchFeedback = db
      .prepare(`
        SELECT detected_topics, sentiment_label, service_category, satisfaction_score, feedback_date
        FROM customer_feedback
        ${branchId !== 'ALL' ? 'WHERE branch_id = ?' : ''}
      `)
      .all(...(branchId !== 'ALL' ? [branchId] : [])) as Array<{
      detected_topics: string;
      sentiment_label: string;
      service_category: string;
      satisfaction_score: number;
      feedback_date: string;
    }>;

    const topicMap = new Map<string, { total: number; negative: number }>();
    const serviceNegMap = new Map<string, { total: number; negative: number; scoreSum: number }>();

    for (const row of allBranchFeedback) {
      let topics: string[] = [];
      try {
        topics = JSON.parse(row.detected_topics) as string[];
      } catch {
        topics = [];
      }
      for (const t of topics) {
        const cur = topicMap.get(t) ?? { total: 0, negative: 0 };
        cur.total++;
        if (row.sentiment_label === 'Negative') cur.negative++;
        topicMap.set(t, cur);
      }

      const svc = serviceNegMap.get(row.service_category) ?? { total: 0, negative: 0, scoreSum: 0 };
      svc.total++;
      svc.scoreSum += row.satisfaction_score;
      if (row.sentiment_label === 'Negative') svc.negative++;
      serviceNegMap.set(row.service_category, svc);
    }

    const topicBreakdown = Array.from(topicMap.entries())
      .map(([topic, stats]) => ({
        topic,
        mentions: stats.total,
        negativeMentions: stats.negative,
      }))
      .sort((a, b) => b.mentions - a.mentions);

    const complaintsByService = Array.from(serviceNegMap.entries())
      .map(([service, stats]) => ({
        service,
        totalReviews: stats.total,
        negativeCount: stats.negative,
        negativePct: Math.round((stats.negative / Math.max(1, stats.total)) * 100),
        avgScore: Number((stats.scoreSum / Math.max(1, stats.total)).toFixed(2)),
      }))
      .sort((a, b) => b.negativeCount - a.negativeCount);

    const trends = db
      .prepare(`
        SELECT
          feedback_date AS date,
          ROUND(AVG(satisfaction_score), 2) AS avgScore,
          COUNT(*) AS totalCount,
          SUM(CASE WHEN sentiment_label = 'Negative' THEN 1 ELSE 0 END) AS negativeCount
        FROM customer_feedback
        ${branchId !== 'ALL' ? 'WHERE branch_id = ?' : ''}
        GROUP BY feedback_date
        ORDER BY feedback_date ASC
      `)
      .all(...(branchId !== 'ALL' ? [branchId] : []));

    const nlpModel = getSentimentModel(db);

    const samplePrompts = (
      db
        .prepare(`
          SELECT DISTINCT feedback_text
          FROM customer_feedback
          ORDER BY feedback_id ASC
          LIMIT 4
        `)
        .all() as Array<{ feedback_text: string }>
    ).map((r) => r.feedback_text);

    res.json({
      isDemoData: true,
      nlpModelInfo: {
        modelName: 'TF-IDF + Multinomial Naive Bayes',
        accuracy: nlpModel.accuracy,
        macroF1: nlpModel.macroF1,
        trainSize: nlpModel.trainSize,
        testSize: nlpModel.testSize,
      },
      sentimentDistribution: sentimentDist,
      topicBreakdown,
      complaintsByService,
      satisfactionTrends: trends,
      samplePrompts,
      entries: parsedEntries,
    });
  } catch (err) {
    console.error('[API] GET /api/feedback/analytics error:', err);
    res.status(500).json({ error: 'Failed to load feedback analytics.' });
  }
});

app.post('/api/feedback', authenticate, (req, res) => {
  try {
    const branchId = String(req.body?.branch_id || '').trim();
    const serviceCategory = String(req.body?.service_category || '').trim();
    const feedbackText = typeof req.body?.feedback_text === 'string' ? req.body.feedback_text.trim() : '';
    const explicitScore = req.body?.satisfaction_score !== undefined ? Number(req.body.satisfaction_score) : null;

    if (!branchId || !VALID_SERVICES.has(serviceCategory)) {
      res.status(400).json({ error: 'Valid branch_id and service_category are required.' });
      return;
    }
    if (feedbackText.length < 5 || feedbackText.length > 1000) {
      res.status(400).json({ error: 'Feedback text must be between 5 and 1000 characters.' });
      return;
    }

    const branchExists = db
      .prepare(`SELECT branch_id, branch_name FROM branches WHERE branch_id = ? LIMIT 1`)
      .get(branchId) as { branch_id: string; branch_name: string } | undefined;
    if (!branchExists) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }

    const analysis = analyzeFeedbackText(db, feedbackText);
    const score =
      explicitScore !== null && Number.isInteger(explicitScore) && explicitScore >= 1 && explicitScore <= 5
        ? explicitScore
        : analysis.suggestedScore;

    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const id = `FBK-${Date.now().toString().slice(-6)}`;

    db.prepare(`
      INSERT INTO customer_feedback (
        feedback_id, branch_id, feedback_date, service_category,
        feedback_text, sentiment_label, sentiment_confidence,
        detected_topics, satisfaction_score, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      branchId,
      dateStr,
      serviceCategory,
      analysis.sanitizedText,
      analysis.sentiment,
      analysis.confidence,
      JSON.stringify(analysis.topics),
      score,
      now.toISOString()
    );

    // If severe negative feedback is submitted, generate an immediate alert
    if (analysis.sentiment === 'Negative' && score <= 2) {
      db.prepare(`
        INSERT INTO alerts (
          alert_id, branch_id, branch_name, title, description,
          category, priority, suggested_action, is_read, created_at
        ) VALUES (?, ?, ?, ?, ?, 'Customer Feedback', 'High', ?, 0, ?)
      `).run(
        `ALT-FB-${Date.now().toString().slice(-6)}`,
        branchId,
        branchExists.branch_name,
        `Negative Feedback Logged (${serviceCategory})`,
        `New customer feedback classified as Negative (${Math.round(analysis.confidence * 100)}% confidence) mentioning ${analysis.topics.join(', ')}.`,
        `Review branch service handling for ${serviceCategory}.`,
        now.toISOString()
      );
    }

    res.status(201).json({
      feedback_id: id,
      branch_id: branchId,
      branch_name: branchExists.branch_name,
      feedback_date: dateStr,
      service_category: serviceCategory,
      feedback_text: analysis.sanitizedText,
      piiRedacted: analysis.piiRedacted,
      sentiment_label: analysis.sentiment,
      sentiment_confidence: analysis.confidence,
      detected_topics: analysis.topics,
      satisfaction_score: score,
      created_at: now.toISOString(),
    });
  } catch (err) {
    console.error('[API] POST /api/feedback error:', err);
    res.status(500).json({ error: 'Failed to analyze and save feedback.' });
  }
});

// ---------- MODULE 8: AI RECOMMENDATION CENTER ----------

function formatRecommendationRow(row: Record<string, unknown>) {
  let evidence: Record<string, unknown> | undefined;
  try {
    const raw = typeof row.evidence_json === 'string' ? row.evidence_json : '{}';
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && Object.keys(parsed).length > 0) {
      evidence = parsed;
    }
  } catch {
    evidence = undefined;
  }
  return {
    recommendation_id: String(row.recommendation_id),
    branch_id: String(row.branch_id),
    branch_name: String(row.branch_name),
    category: String(row.category),
    problem_title: String(row.problem_title),
    supporting_data: String(row.supporting_data),
    recommended_action: String(row.recommended_action),
    expected_benefit: String(row.expected_benefit),
    priority: String(row.priority),
    status: String(row.status),
    evidence,
    decided_by: row.decided_by ? String(row.decided_by) : null,
    decided_by_name: row.decided_by_name ? String(row.decided_by_name) : null,
    decision_note: row.decision_note ? String(row.decision_note) : null,
    decided_at: row.decided_at ? String(row.decided_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

app.get('/api/recommendations', authenticate, (req, res) => {
  try {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : 'ALL';
    const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
    const priority = typeof req.query.priority === 'string' ? req.query.priority : 'ALL';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : 'ALL';

    const where: string[] = ['1=1'];
    const params: string[] = [];
    if (branchId !== 'ALL') {
      where.push('branch_id = ?');
      params.push(branchId);
    }
    if (status !== 'ALL' && VALID_REC_STATUS.has(status)) {
      where.push('status = ?');
      params.push(status);
    }
    if (priority !== 'ALL' && ['Low', 'Medium', 'High', 'Critical'].includes(priority)) {
      where.push('priority = ?');
      params.push(priority);
    }
    if (category !== 'ALL' && category.length > 0 && category.length <= 64) {
      where.push('category = ?');
      params.push(category);
    }

    const rows = db
      .prepare(`
        SELECT * FROM recommendations
        WHERE ${where.join(' AND ')}
        ORDER BY
          CASE priority WHEN 'Critical' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END,
          CASE status WHEN 'Pending' THEN 1 WHEN 'Approved' THEN 2 WHEN 'Completed' THEN 3 ELSE 4 END,
          created_at DESC
      `)
      .all(...params) as Record<string, unknown>[];

    // Summary counts scoped to branchId (ignoring status/priority filter so executive counters stay informative)
    const summaryWhere = branchId !== 'ALL' ? 'WHERE branch_id = ?' : '';
    const summaryParams = branchId !== 'ALL' ? [branchId] : [];
    const summaryRow = db
      .prepare(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END) AS approved,
          SUM(CASE WHEN status = 'Rejected' THEN 1 ELSE 0 END) AS rejected,
          SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed,
          SUM(CASE WHEN status = 'Pending' AND priority IN ('Critical', 'High') THEN 1 ELSE 0 END) AS high_priority_pending
        FROM recommendations
        ${summaryWhere}
      `)
      .get(...summaryParams) as {
      total: number;
      pending: number | null;
      approved: number | null;
      rejected: number | null;
      completed: number | null;
      high_priority_pending: number | null;
    };

    const categoryRows = db
      .prepare(`SELECT DISTINCT category FROM recommendations ORDER BY category ASC`)
      .all() as Array<{ category: string }>;

    const ff = getFootfallModel(db);
    const wt = getWaitingTimeModel(db);

    res.json({
      isDemoData: true,
      recommendations: rows.map(formatRecommendationRow),
      summary: {
        total: summaryRow.total ?? 0,
        pending: summaryRow.pending ?? 0,
        approved: summaryRow.approved ?? 0,
        rejected: summaryRow.rejected ?? 0,
        completed: summaryRow.completed ?? 0,
        highPriorityPending: summaryRow.high_priority_pending ?? 0,
      },
      categories: categoryRows.map((c) => c.category),
      modelSources: {
        footfallModel: ff.activeModelName,
        footfallSource: ff.modelSource,
        footfallTrainedAt: ff.trainedAt,
        waitingTimeModel: wt.activeModelName,
        waitingTimeSource: wt.modelSource,
        waitingTimeTrainedAt: wt.trainedAt,
        targetForecastDate: getTomorrowDateString(),
      },
    });
  } catch (err) {
    console.error('[API] GET /api/recommendations error:', err);
    res.status(500).json({ error: 'Failed to fetch recommendations.' });
  }
});

function handleRecommendationDecision(
  req: AuthenticatedRequest,
  res: express.Response,
  forcedStatus?: RecommendationStatus
) {
  try {
    const id = String(req.params.recommendation_id || '').trim();
    const status = (forcedStatus ?? String(req.body?.status || '').trim()) as RecommendationStatus;
    const rawNote = req.body?.decision_note;

    if (!VALID_REC_STATUS.has(status)) {
      res.status(400).json({ error: 'Invalid status. Allowed: Pending, Approved, Rejected, Completed.' });
      return;
    }

    let decisionNote: string | null | undefined;
    if (rawNote !== undefined && rawNote !== null) {
      if (typeof rawNote !== 'string') {
        res.status(400).json({ error: 'decision_note must be a string.' });
        return;
      }
      const trimmed = rawNote.trim();
      if (trimmed.length > 500) {
        res.status(400).json({ error: 'decision_note must be 500 characters or fewer.' });
        return;
      }
      decisionNote = trimmed.length > 0 ? trimmed : null;
    }

    const existing = db
      .prepare(`SELECT recommendation_id, branch_id, decision_note FROM recommendations WHERE recommendation_id = ? LIMIT 1`)
      .get(id) as { recommendation_id: string; branch_id: string; decision_note: string | null } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Recommendation not found.' });
      return;
    }

    if (
      req.authUser?.role === 'branch_manager' &&
      req.authUser.assignedBranchId &&
      existing.branch_id !== req.authUser.assignedBranchId
    ) {
      res.status(403).json({
        error: 'Branch managers can only approve, reject, or update recommendations for their assigned branch.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    if (status === 'Pending') {
      db.prepare(`
        UPDATE recommendations
        SET status = ?, decided_by = NULL, decided_by_name = NULL, decision_note = ?, decided_at = NULL, updated_at = ?
        WHERE recommendation_id = ?
      `).run(status, decisionNote !== undefined ? decisionNote : null, nowIso, id);
    } else {
      const finalNote =
        decisionNote !== undefined
          ? decisionNote
          : status === 'Completed'
            ? existing.decision_note
            : null;
      db.prepare(`
        UPDATE recommendations
        SET status = ?, decided_by = ?, decided_by_name = ?, decision_note = ?, decided_at = ?, updated_at = ?
        WHERE recommendation_id = ?
      `).run(
        status,
        req.authUser?.id ?? null,
        req.authUser?.fullName ?? null,
        finalNote,
        nowIso,
        nowIso,
        id
      );
    }

    const updated = db
      .prepare(`SELECT * FROM recommendations WHERE recommendation_id = ? LIMIT 1`)
      .get(id) as Record<string, unknown>;

    res.json({
      recommendation_id: id,
      status,
      updated_at: nowIso,
      recommendation: formatRecommendationRow(updated),
    });
  } catch (err) {
    console.error('[API] Recommendation decision error:', err);
    res.status(500).json({ error: 'Failed to update recommendation status.' });
  }
}

app.put('/api/recommendations/:recommendation_id/status', authenticate, (req: AuthenticatedRequest, res) => {
  handleRecommendationDecision(req, res);
});

app.post('/api/recommendations/:recommendation_id/approve', authenticate, (req: AuthenticatedRequest, res) => {
  handleRecommendationDecision(req, res, 'Approved');
});

app.post('/api/recommendations/:recommendation_id/reject', authenticate, (req: AuthenticatedRequest, res) => {
  handleRecommendationDecision(req, res, 'Rejected');
});

app.post('/api/recommendations/refresh', authenticate, requireRoles('admin', 'operations_manager'), (_req, res) => {
  try {
    const counts = regenerateRecommendationsAndAlerts(db);
    res.json({ refreshed: true, ...counts });
  } catch (err) {
    console.error('[API] POST /api/recommendations/refresh error:', err);
    res.status(500).json({ error: 'Failed to refresh recommendations.' });
  }
});

// ---------- MODULE 10: ALERTS & NOTIFICATIONS ----------

app.get('/api/alerts', authenticate, (req, res) => {
  try {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : 'ALL';
    const priority = typeof req.query.priority === 'string' ? req.query.priority : 'ALL';
    const unreadOnly = req.query.unreadOnly === 'true';

    const where: string[] = ['1=1'];
    const params: (string | number)[] = [];
    if (branchId !== 'ALL') {
      where.push('branch_id = ?');
      params.push(branchId);
    }
    if (priority !== 'ALL' && ['Low', 'Medium', 'High', 'Critical'].includes(priority)) {
      where.push('priority = ?');
      params.push(priority);
    }
    if (unreadOnly) {
      where.push('is_read = 0');
    }

    const alerts = db
      .prepare(`
        SELECT * FROM alerts
        WHERE ${where.join(' AND ')}
        ORDER BY is_read ASC,
          CASE priority WHEN 'Critical' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END,
          created_at DESC
      `)
      .all(...params);

    const unreadCount = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM alerts WHERE is_read = 0`).get() as { cnt: number }
    ).cnt;

    res.json({ isDemoData: true, unreadCount, alerts });
  } catch (err) {
    console.error('[API] GET /api/alerts error:', err);
    res.status(500).json({ error: 'Failed to fetch alerts.' });
  }
});

app.put('/api/alerts/:alert_id/read', authenticate, (req, res) => {
  try {
    const alertId = String(req.params.alert_id || '').trim();
    const isRead = req.body?.is_read ? 1 : 0;
    const result = db
      .prepare(`UPDATE alerts SET is_read = ? WHERE alert_id = ?`)
      .run(isRead, alertId);
    if (Number(result.changes) === 0) {
      res.status(404).json({ error: 'Alert not found.' });
      return;
    }
    res.json({ alert_id: alertId, is_read: isRead });
  } catch (err) {
    console.error('[API] PUT /api/alerts/:id/read error:', err);
    res.status(500).json({ error: 'Failed to update alert status.' });
  }
});

app.put('/api/alerts/mark-all-read', authenticate, (_req, res) => {
  try {
    db.prepare(`UPDATE alerts SET is_read = 1 WHERE is_read = 0`).run();
    res.json({ ok: true });
  } catch (err) {
    console.error('[API] PUT /api/alerts/mark-all-read error:', err);
    res.status(500).json({ error: 'Failed to mark alerts as read.' });
  }
});

// ---------- MODULE 11: MODEL PERFORMANCE & RETRAINING ----------

app.get('/api/models/performance', authenticate, (_req, res) => {
  try {
    const metrics = db
      .prepare(`SELECT * FROM model_metrics ORDER BY task_name ASC, is_active DESC, is_baseline ASC`)
      .all();

    const datasetStats = {
      branches: (db.prepare(`SELECT COUNT(*) AS c FROM branches`).get() as { c: number }).c,
      visits: (db.prepare(`SELECT COUNT(*) AS c FROM customer_visits`).get() as { c: number }).c,
      appointments: (db.prepare(`SELECT COUNT(*) AS c FROM appointments`).get() as { c: number }).c,
      feedback: (db.prepare(`SELECT COUNT(*) AS c FROM customer_feedback`).get() as { c: number }).c,
      seed: (db.prepare(`SELECT value FROM app_meta WHERE key = 'dataset_seed'`).get() as { value: string } | undefined)?.value ?? '20261214',
      generatedAt: (db.prepare(`SELECT value FROM app_meta WHERE key = 'dataset_generated_at'`).get() as { value: string } | undefined)?.value ?? '',
    };

    const ff = getFootfallModel(db);
    const wt = getWaitingTimeModel(db);
    const artifacts = listSavedArtifactSummaries();

    res.json({
      isDemoData: true,
      datasetStats,
      metrics,
      artifacts,
      featureImportances: {
        footfall: ff.featureImportances,
        waiting_time: wt.featureImportances,
      },
      runtimeEnvironment: {
        nodeVersion: process.version,
        pythonScikitLearnAvailableInContainer: false,
        externalFastApiConfigured: Boolean(ML_SERVICE_URL),
        activeInferenceModes: {
          footfall: ML_SERVICE_URL ? 'external_fastapi_service' : ff.modelSource,
          waiting_time: ML_SERVICE_URL ? 'external_fastapi_service' : wt.modelSource,
        },
      },
      externalColabIntegration: {
        supported: true,
        scriptPath: 'ml/training/train_models.py',
        footfallScriptPath: 'ml/training/train_footfall_model.py',
        waitingTimeScriptPath: 'ml/training/train_waiting_time_model.py',
        fastApiPath: 'ml/serving/inference_api.py',
        notebooks: [
          {
            title: 'Customer Footfall Prediction (Google Colab)',
            path: 'ml/notebooks/01_footfall_prediction_colab.ipynb',
            task: 'footfall',
          },
          {
            title: 'Waiting-Time Regression (Google Colab)',
            path: 'ml/notebooks/02_waiting_time_prediction_colab.ipynb',
            task: 'waiting_time',
          },
        ],
        artifactContract: 'POST /api/models/import-artifact (Admin only)',
        notes:
          'Active inference uses serialized saved model artifacts trained on strict chronological 80/20 splits (no random predictions and no heuristic wait-time blending). Upload portable .artifact.json files exported from our Google Colab notebooks to run Scikit-learn trained models directly inside the app, or connect ml/serving/inference_api.py via ML_SERVICE_URL.',
      },
    });
  } catch (err) {
    console.error('[API] GET /api/models/performance error:', err);
    res.status(500).json({ error: 'Failed to load model performance metrics.' });
  }
});

app.get('/api/models/artifacts', authenticate, (_req, res) => {
  try {
    const artifacts = listSavedArtifactSummaries();
    res.json({
      isDemoData: true,
      externalFastApiConfigured: Boolean(ML_SERVICE_URL),
      pythonScikitLearnAvailableInContainer: false,
      artifacts,
      pythonWorkflow: {
        requirements: 'ml/requirements.txt',
        datasetGenerator: 'ml/training/generate_synthetic_dataset.py',
        footfallTrainer: 'ml/training/train_footfall_model.py',
        waitingTimeTrainer: 'ml/training/train_waiting_time_model.py',
        artifactExporter: 'ml/training/artifact_exporter.py',
        fastApiServer: 'ml/serving/inference_api.py',
        colabNotebooks: [
          'ml/notebooks/01_footfall_prediction_colab.ipynb',
          'ml/notebooks/02_waiting_time_prediction_colab.ipynb',
        ],
      },
    });
  } catch (err) {
    console.error('[API] GET /api/models/artifacts error:', err);
    res.status(500).json({ error: 'Failed to inspect saved model artifacts.' });
  }
});

app.post('/api/models/import-artifact', authenticate, requireRoles('admin'), (req, res) => {
  try {
    const check = validateSavedModelArtifact(req.body);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
    const artifact = check.artifact;
    if (artifact.taskName === 'footfall') {
      const hydrated = activateImportedFootfallArtifact(db, artifact);
      syncEvaluationSummaryFile();
      res.status(201).json({
        imported: true,
        taskName: 'footfall',
        activeModelName: hydrated.activeModelName,
        modelSource: hydrated.modelSource,
        trainingRuntime: hydrated.trainingRuntime,
        artifactPath: hydrated.artifactPath,
        trainedAt: hydrated.trainedAt,
      });
      return;
    }

    const hydrated = activateImportedWaitingTimeArtifact(db, artifact);
    syncEvaluationSummaryFile();
    res.status(201).json({
      imported: true,
      taskName: 'waiting_time',
      activeModelName: hydrated.activeModelName,
      modelSource: hydrated.modelSource,
      trainingRuntime: hydrated.trainingRuntime,
      artifactPath: hydrated.artifactPath,
      trainedAt: hydrated.trainedAt,
    });
  } catch (err) {
    console.error('[API] POST /api/models/import-artifact error:', err);
    res.status(500).json({ error: 'Failed to import portable Scikit-learn model artifact.' });
  }
});

app.post('/api/models/retrain', authenticate, requireRoles('admin', 'operations_manager'), (_req, res) => {
  try {
    resetFootfallModelCache(true);
    resetWaitingTimeModelCache(true);
    resetSentimentModelCache();

    const ff = trainFootfallModels(db);
    const wt = trainWaitingTimeModels(db);
    const nlp = trainSentimentModel(db);
    syncEvaluationSummaryFile();
    const synth = regenerateRecommendationsAndAlerts(db);

    res.json({
      retrained: true,
      footfallActive: ff.activeModelName,
      waitingTimeActive: wt.activeModelName,
      nlpAccuracy: nlp.accuracy,
      artifactsSaved: [ff.artifactPath, wt.artifactPath],
      ...synth,
    });
  } catch (err) {
    console.error('[API] POST /api/models/retrain error:', err);
    res.status(500).json({ error: 'Failed to retrain ML models.' });
  }
});

app.post('/api/models/import-external', authenticate, requireRoles('admin'), (req, res) => {
  try {
    const taskName = String(req.body?.task_name || '').trim();
    const modelName = typeof req.body?.model_name === 'string' ? req.body.model_name.trim() : '';
    const splitStrategy =
      typeof req.body?.split_strategy === 'string' && req.body.split_strategy.trim()
        ? req.body.split_strategy.trim()
        : 'External Python / Colab evaluation';
    const trainSize = Number(req.body?.train_size);
    const testSize = Number(req.body?.test_size);

    if (!['footfall', 'waiting_time', 'sentiment_nlp'].includes(taskName)) {
      res.status(400).json({ error: 'task_name must be footfall, waiting_time, or sentiment_nlp.' });
      return;
    }
    if (!modelName || modelName.length > 100) {
      res.status(400).json({ error: 'model_name is required (max 100 chars).' });
      return;
    }
    if (!Number.isInteger(trainSize) || trainSize < 1 || !Number.isInteger(testSize) || testSize < 1) {
      res.status(400).json({ error: 'Valid positive integer train_size and test_size are required.' });
      return;
    }

    const mae = req.body?.mae !== undefined && req.body?.mae !== null ? Number(req.body.mae) : null;
    const rmse = req.body?.rmse !== undefined && req.body?.rmse !== null ? Number(req.body.rmse) : null;
    const r2 = req.body?.r2 !== undefined && req.body?.r2 !== null ? Number(req.body.r2) : null;
    const accuracy =
      req.body?.accuracy !== undefined && req.body?.accuracy !== null ? Number(req.body.accuracy) : null;
    const f1Score =
      req.body?.f1_score !== undefined && req.body?.f1_score !== null ? Number(req.body.f1_score) : null;

    if (taskName === 'sentiment_nlp') {
      if (accuracy === null || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 1) {
        res.status(400).json({ error: 'For sentiment_nlp, accuracy (0 to 1) is required.' });
        return;
      }
    } else {
      if (mae === null || rmse === null || r2 === null || !Number.isFinite(mae) || !Number.isFinite(rmse) || !Number.isFinite(r2)) {
        res.status(400).json({ error: 'For regression tasks, numeric mae, rmse, and r2 are required.' });
        return;
      }
    }

    const metricId = `MET-EXT-${Date.now().toString().slice(-6)}`;
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO model_metrics (
        metric_id, task_name, model_name, is_baseline, is_active,
        mae, rmse, r2, accuracy, f1_score, train_size, test_size, split_strategy, trained_at
      ) VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      metricId,
      taskName,
      `${modelName} (External Colab)`,
      mae,
      rmse,
      r2,
      accuracy,
      f1Score,
      trainSize,
      testSize,
      splitStrategy,
      nowIso
    );

    res.status(201).json({
      imported: true,
      metric_id: metricId,
      task_name: taskName,
      model_name: `${modelName} (External Colab)`,
      trained_at: nowIso,
    });
  } catch (err) {
    console.error('[API] POST /api/models/import-external error:', err);
    res.status(500).json({ error: 'Failed to import external model evaluation metrics.' });
  }
});

// ---------- ADMIN: DATASET GENERATION/RESET & USER MANAGEMENT ----------

app.get('/api/admin/dataset/status', authenticate, requireRoles('admin'), (_req, res) => {
  try {
    const getCount = (table: string): number =>
      (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;

    const seedRow = db
      .prepare(`SELECT value FROM app_meta WHERE key = 'dataset_seed'`)
      .get() as { value: string } | undefined;
    const genRow = db
      .prepare(`SELECT value FROM app_meta WHERE key = 'dataset_generated_at'`)
      .get() as { value: string } | undefined;
    const dateRange = db
      .prepare(`SELECT MIN(visit_date) AS min_d, MAX(visit_date) AS max_d, COUNT(DISTINCT visit_date) AS active_days FROM customer_visits`)
      .get() as { min_d: string | null; max_d: string | null; active_days: number };

    res.json({
      seed: seedRow?.value ?? '',
      generatedAt: genRow?.value ?? '',
      dateRangeStart: dateRange.min_d ?? '',
      dateRangeEnd: dateRange.max_d ?? '',
      activeVisitDays: dateRange.active_days ?? 0,
      counts: {
        branches: getCount('branches'),
        visits: getCount('customer_visits'),
        staff: getCount('staff'),
        appointments: getCount('appointments'),
        feedback: getCount('customer_feedback'),
        queues: getCount('queue_records'),
        predictions: getCount('ml_predictions'),
        recommendations: getCount('recommendations'),
        alerts: getCount('alerts'),
      },
    });
  } catch (err) {
    console.error('[API] GET /api/admin/dataset/status error:', err);
    res.status(500).json({ error: 'Failed to load dataset status.' });
  }
});

app.post('/api/admin/dataset/regenerate', authenticate, requireRoles('admin'), (req, res) => {
  try {
    const seedInput = Number(req.body?.seed);
    const daysInput = Number(req.body?.daysBack);
    const seed = Number.isInteger(seedInput) && seedInput > 0 ? seedInput : Math.floor(100000 + Math.random() * 899999);
    const daysBack = Number.isInteger(daysInput) && daysInput >= 21 && daysInput <= 90 ? daysInput : 45;

    const summary = generateSyntheticDataset(db, { seed, daysBack });

    resetFootfallModelCache(true);
    resetWaitingTimeModelCache(true);
    resetSentimentModelCache();

    trainFootfallModels(db);
    trainWaitingTimeModels(db);
    trainSentimentModel(db);
    syncEvaluationSummaryFile();
    const synth = regenerateRecommendationsAndAlerts(db);

    res.json({
      regenerated: true,
      dataset: summary,
      ...synth,
    });
  } catch (err) {
    console.error('[API] POST /api/admin/dataset/regenerate error:', err);
    res.status(500).json({ error: 'Failed to regenerate demonstration dataset.' });
  }
});

app.get('/api/admin/users', authenticate, requireRoles('admin'), (_req, res) => {
  try {
    const users = db
      .prepare(`
        SELECT u.id, u.username, u.full_name, u.email, u.role, u.assigned_branch_id, b.branch_name, u.created_at
        FROM users u
        LEFT JOIN branches b ON u.assigned_branch_id = b.branch_id
        ORDER BY u.created_at ASC
      `)
      .all();
    res.json({ users });
  } catch (err) {
    console.error('[API] GET /api/admin/users error:', err);
    res.status(500).json({ error: 'Failed to load users.' });
  }
});

app.post('/api/admin/users', authenticate, requireRoles('admin'), (req, res) => {
  try {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const role = String(req.body?.role || '') as UserRole;
    const assignedBranchId =
      typeof req.body?.assigned_branch_id === 'string' && req.body.assigned_branch_id.trim()
        ? req.body.assigned_branch_id.trim()
        : null;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!/^[a-z0-9._-]{3,32}$/.test(username) || !fullName || !email.includes('@')) {
      res.status(400).json({ error: 'Valid username (3-32 chars), full name, and email are required.' });
      return;
    }
    if (!['admin', 'branch_manager', 'operations_manager'].includes(role)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    const id = `USR-${Date.now().toString().slice(-6)}`;
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (id, username, full_name, email, role, assigned_branch_id, password_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, username, fullName, email, role, assignedBranchId, hashPassword(password), nowIso);

    res.status(201).json({
      id,
      username,
      full_name: fullName,
      email,
      role,
      assigned_branch_id: assignedBranchId,
      created_at: nowIso,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes('UNIQUE')) {
      res.status(409).json({ error: 'Username already exists.' });
      return;
    }
    console.error('[API] POST /api/admin/users error:', err);
    res.status(500).json({ error: 'Failed to create user.' });
  }
});

app.delete('/api/admin/users/:user_id', authenticate, requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  try {
    const userId = String(req.params.user_id || '').trim();
    if (userId === 'USR-ADMIN' || userId === req.authUser?.id) {
      res.status(400).json({ error: 'Primary administrator or currently signed-in account cannot be deleted.' });
      return;
    }
    const result = db.prepare(`DELETE FROM users WHERE id = ?`).run(userId);
    if (Number(result.changes) === 0) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ deleted: true, id: userId });
  } catch (err) {
    console.error('[API] DELETE /api/admin/users/:id error:', err);
    res.status(500).json({ error: 'Failed to delete user.' });
  }
});

// Unknown API routes return clean JSON 404
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// ---------- FRONTEND VITE DEV MIDDLEWARE / STATIC PRODUCTION SERVING ----------

async function startServer(): Promise<void> {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`[BranchIQ] Server listening on http://${HOST}:${PORT}`);
    void ensureBootstrapped();
  });

  server.on('error', (err) => {
    console.error('[BranchIQ] HTTP server error:', err);
    process.exit(1);
  });
}

startServer().catch((err) => {
  console.error('[BranchIQ] Fatal server startup error:', err);
  process.exit(1);
});
