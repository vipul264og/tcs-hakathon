import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { NextFunction, Request, Response } from 'express';
import type { AuthUser, UserRole } from '../src/types/banking.ts';

// Runtime HMAC signing secret (process.env or ephemeral random 32-byte key in memory)
const SIGNING_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function safeCompareSecret(input: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function ensureDemoUsers(db: DatabaseSync): void {
  const existingCount = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM users`).get() as { cnt: number }
  ).cnt;

  if (existingCount > 0) return;

  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT INTO users (id, username, full_name, email, role, assigned_branch_id, password_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Non-privileged demonstration personas + unclaimed admin placeholder (empty hash until claimed or env passcode set)
  const firstBranch = db
    .prepare(`SELECT branch_id FROM branches ORDER BY branch_id ASC LIMIT 1`)
    .get() as { branch_id: string } | undefined;

  insert.run(
    'USR-ADMIN',
    'bank.admin',
    'Claire Henderson',
    'admin@meridian-demo.local',
    'admin',
    null,
    'UNCLAIMED',
    now
  );
  insert.run(
    'USR-OPS',
    'ops.manager',
    'David Okafor',
    'operations@meridian-demo.local',
    'operations_manager',
    null,
    hashPassword('demo-ops-session'),
    now
  );
  insert.run(
    'USR-MGR-01',
    'branch.manager',
    'Priya Subramanian',
    'central.manager@meridian-demo.local',
    'branch_manager',
    firstBranch?.branch_id ?? null,
    hashPassword('demo-branch-session'),
    now
  );
}

export function isAdminEnvPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
}

export function isAdminClaimed(db: DatabaseSync): boolean {
  if (isAdminEnvPasscodeConfigured()) return true;
  const row = db
    .prepare(`SELECT password_hash FROM users WHERE id = 'USR-ADMIN' LIMIT 1`)
    .get() as { password_hash: string } | undefined;
  return Boolean(row && row.password_hash !== 'UNCLAIMED' && row.password_hash.includes(':'));
}

export function claimAdminPassword(db: DatabaseSync, password: string): boolean {
  if (isAdminEnvPasscodeConfigured()) return false;
  if (isAdminClaimed(db)) return false;

  const hashed = hashPassword(password);
  const res = db
    .prepare(`UPDATE users SET password_hash = ? WHERE id = 'USR-ADMIN' AND password_hash = 'UNCLAIMED'`)
    .run(hashed);
  return Number(res.changes) === 1;
}

export function verifyAdminCredentials(db: DatabaseSync, password: string): boolean {
  if (isAdminEnvPasscodeConfigured()) {
    return safeCompareSecret(password, process.env.ADMIN_PASSCODE!.trim());
  }
  const row = db
    .prepare(`SELECT password_hash FROM users WHERE id = 'USR-ADMIN' LIMIT 1`)
    .get() as { password_hash: string } | undefined;
  if (!row || row.password_hash === 'UNCLAIMED') return false;
  return verifyPassword(password, row.password_hash);
}

interface TokenPayload {
  sub: string;
  role: UserRole;
  assignedBranchId: string | null;
  exp: number;
}

export function issueSessionToken(user: AuthUser): string {
  const payload: TokenPayload = {
    sub: user.id,
    role: user.role,
    assignedBranchId: user.assignedBranchId,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.sub || !parsed.role || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function loadUserById(db: DatabaseSync, userId: string): AuthUser | null {
  const row = db
    .prepare(`
      SELECT u.id, u.username, u.full_name, u.email, u.role, u.assigned_branch_id, b.branch_name
      FROM users u
      LEFT JOIN branches b ON u.assigned_branch_id = b.branch_id
      WHERE u.id = ?
      LIMIT 1
    `)
    .get(userId) as
    | {
        id: string;
        username: string;
        full_name: string;
        email: string;
        role: UserRole;
        assigned_branch_id: string | null;
        branch_name: string | null;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    assignedBranchId: row.assigned_branch_id,
    assignedBranchName: row.branch_name,
  };
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

export function createAuthMiddleware(db: DatabaseSync) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Missing Bearer session token.' });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Session token is invalid or expired.' });
      return;
    }

    const user = loadUserById(db, payload.sub);
    if (!user) {
      res.status(401).json({ error: 'User account not found.' });
      return;
    }

    req.authUser = user;
    next();
  };
}

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        error: `Access denied. Required role: ${allowedRoles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}
