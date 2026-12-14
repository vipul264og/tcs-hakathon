import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;

export function getDatabasePath(): string {
  const envPath = process.env.DATABASE_PATH?.trim();
  if (envPath) {
    return path.resolve(envPath);
  }
  return path.resolve(process.cwd(), 'data', 'branch_optimizer.db');
}

export function getDb(): DatabaseSync {
  if (dbInstance) {
    return dbInstance;
  }

  const dbPath = getDatabasePath();
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  initializeSchema(db);
  dbInstance = db;
  return db;
}

export function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS branches (
      branch_id TEXT PRIMARY KEY,
      branch_name TEXT NOT NULL,
      city TEXT NOT NULL,
      address TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      available_services TEXT NOT NULL,
      total_staff INTEGER NOT NULL CHECK (total_staff >= 1),
      operating_hours TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'branch_manager', 'operations_manager')),
      assigned_branch_id TEXT REFERENCES branches(branch_id) ON DELETE SET NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customer_visits (
      visit_id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(branch_id) ON DELETE CASCADE,
      visit_date TEXT NOT NULL,
      arrival_time TEXT NOT NULL,
      arrival_hour INTEGER NOT NULL CHECK (arrival_hour BETWEEN 0 AND 23),
      day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
      is_weekend INTEGER NOT NULL CHECK (is_weekend IN (0, 1)),
      is_holiday INTEGER NOT NULL CHECK (is_holiday IN (0, 1)),
      service_category TEXT NOT NULL,
      token_number TEXT NOT NULL,
      waiting_time REAL NOT NULL CHECK (waiting_time >= 0),
      service_duration REAL NOT NULL CHECK (service_duration >= 1),
      service_status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff (
      employee_id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(branch_id) ON DELETE CASCADE,
      staff_role TEXT NOT NULL,
      assigned_service TEXT NOT NULL,
      shift_start TEXT NOT NULL,
      shift_end TEXT NOT NULL,
      availability_status TEXT NOT NULL CHECK (availability_status IN ('Available', 'Busy', 'On Break', 'Off Duty')),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS appointments (
      appointment_id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(branch_id) ON DELETE CASCADE,
      appointment_date TEXT NOT NULL,
      appointment_time TEXT NOT NULL,
      service_category TEXT NOT NULL,
      appointment_status TEXT NOT NULL CHECK (appointment_status IN ('Scheduled', 'Completed', 'Cancelled', 'No-Show')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customer_feedback (
      feedback_id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(branch_id) ON DELETE CASCADE,
      feedback_date TEXT NOT NULL,
      service_category TEXT NOT NULL,
      feedback_text TEXT NOT NULL,
      sentiment_label TEXT NOT NULL CHECK (sentiment_label IN ('Positive', 'Neutral', 'Negative')),
      sentiment_confidence REAL NOT NULL,
      detected_topics TEXT NOT NULL,
      satisfaction_score INTEGER NOT NULL CHECK (satisfaction_score BETWEEN 1 AND 5),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS queue_records (
      queue_id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(branch_id) ON DELETE CASCADE,
      service_category TEXT NOT NULL,
      current_queue_length INTEGER NOT NULL CHECK (current_queue_length >= 0),
      active_counters INTEGER NOT NULL CHECK (active_counters >= 1),
      available_staff INTEGER NOT NULL CHECK (available_staff >= 0),
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ml_predictions (
      prediction_id TEXT PRIMARY KEY,
      model_type TEXT NOT NULL CHECK (model_type IN ('footfall', 'waiting_time')),
      branch_id TEXT NOT NULL REFERENCES branches(branch_id) ON DELETE CASCADE,
      target_date TEXT NOT NULL,
      target_hour INTEGER NOT NULL,
      service_category TEXT,
      predicted_value REAL NOT NULL,
      lower_bound REAL NOT NULL,
      upper_bound REAL NOT NULL,
      category_label TEXT NOT NULL,
      model_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recommendations (
      recommendation_id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(branch_id) ON DELETE CASCADE,
      branch_name TEXT NOT NULL,
      category TEXT NOT NULL,
      problem_title TEXT NOT NULL,
      supporting_data TEXT NOT NULL,
      recommended_action TEXT NOT NULL,
      expected_benefit TEXT NOT NULL,
      priority TEXT NOT NULL CHECK (priority IN ('Low', 'Medium', 'High', 'Critical')),
      status TEXT NOT NULL CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Completed')),
      evidence_json TEXT NOT NULL DEFAULT '{}',
      decided_by TEXT,
      decided_by_name TEXT,
      decision_note TEXT,
      decided_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alerts (
      alert_id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(branch_id) ON DELETE CASCADE,
      branch_name TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      priority TEXT NOT NULL CHECK (priority IN ('Low', 'Medium', 'High', 'Critical')),
      suggested_action TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_metrics (
      metric_id TEXT PRIMARY KEY,
      task_name TEXT NOT NULL CHECK (task_name IN ('footfall', 'waiting_time', 'sentiment_nlp')),
      model_name TEXT NOT NULL,
      is_baseline INTEGER NOT NULL CHECK (is_baseline IN (0, 1)),
      is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
      mae REAL,
      rmse REAL,
      r2 REAL,
      accuracy REAL,
      f1_score REAL,
      train_size INTEGER NOT NULL,
      test_size INTEGER NOT NULL,
      split_strategy TEXT NOT NULL,
      trained_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_visits_branch_date ON customer_visits(branch_id, visit_date);
    CREATE INDEX IF NOT EXISTS idx_visits_date_hour ON customer_visits(visit_date, arrival_hour);
    CREATE INDEX IF NOT EXISTS idx_visits_service ON customer_visits(service_category);
    CREATE INDEX IF NOT EXISTS idx_staff_branch ON staff(branch_id);
    CREATE INDEX IF NOT EXISTS idx_queue_branch ON queue_records(branch_id);
    CREATE INDEX IF NOT EXISTS idx_feedback_branch_date ON customer_feedback(branch_id, feedback_date);
    CREATE INDEX IF NOT EXISTS idx_appointments_branch_date ON appointments(branch_id, appointment_date);
  `);

  // Idempotent migration for pre-existing SQLite databases
  const recCols = db
    .prepare(`PRAGMA table_info(recommendations)`)
    .all() as Array<{ name: string }>;
  const existingColNames = new Set(recCols.map((c) => c.name));
  const recMigrations: Array<{ name: string; ddl: string }> = [
    { name: 'evidence_json', ddl: `ALTER TABLE recommendations ADD COLUMN evidence_json TEXT NOT NULL DEFAULT '{}'` },
    { name: 'decided_by', ddl: `ALTER TABLE recommendations ADD COLUMN decided_by TEXT` },
    { name: 'decided_by_name', ddl: `ALTER TABLE recommendations ADD COLUMN decided_by_name TEXT` },
    { name: 'decision_note', ddl: `ALTER TABLE recommendations ADD COLUMN decision_note TEXT` },
    { name: 'decided_at', ddl: `ALTER TABLE recommendations ADD COLUMN decided_at TEXT` },
  ];
  for (const col of recMigrations) {
    if (!existingColNames.has(col.name)) {
      db.exec(col.ddl);
    }
  }
}

export function clearOperationalData(db: DatabaseSync): void {
  db.exec(`
    DELETE FROM ml_predictions;
    DELETE FROM recommendations;
    DELETE FROM alerts;
    DELETE FROM model_metrics;
    DELETE FROM queue_records;
    DELETE FROM customer_feedback;
    DELETE FROM appointments;
    DELETE FROM staff;
    DELETE FROM customer_visits;
    DELETE FROM branches;
  `);
}
