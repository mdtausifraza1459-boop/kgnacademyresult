import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from './db.ts';

export type RoleCode = 'SUPER_ADMIN' | 'TEACHER' | 'STUDENT';

export interface AuthContextUser {
  userId: number;
  username: string;
  fullName: string;
  email: string | null;
  role: RoleCode;
  isActive: boolean;
  mustChangePassword: boolean;
  teacherId: number | null;
  studentId: number | null;
  sessionTokenHash: string;
}

export interface AuthedRequest extends Request {
  auth?: AuthContextUser;
}

const SESSION_DURATION_MS = 8 * 60 * 60 * 1000; // 8 hours
const SCRYPT_KEYLEN = 64;

const DEFAULT_ALLOWED_ADMIN_EMAILS = [
  'mdtausifraza1459@gmail.com',
  'sabirali8292929156@gmail.com',
] as const;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function getAllowedAdminEmails(): string[] {
  const raw = (process.env.ADMIN_ALLOWED_EMAILS || '').trim();
  if (raw) {
    const parsed = raw
      .split(',')
      .map((entry) => normalizeEmail(entry))
      .filter((entry) => /^[^\s@]+@gmail\.com$/i.test(entry));
    if (parsed.length > 0) {
      return Array.from(new Set(parsed));
    }
  }
  return [...DEFAULT_ALLOWED_ADMIN_EMAILS];
}

export function isAllowedAdminEmail(email: string | null | undefined): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = normalizeEmail(email);
  return getAllowedAdminEmails().includes(normalized);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt:')) {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 3) {
    return false;
  }
  const salt = parts[1];
  const expectedHex = parts[2];
  if (!salt || !expectedHex) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = crypto.scryptSync(password, salt, expectedBuf.length);
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function safeStringEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  const maxLen = Math.max(aBuf.length, bBuf.length, 1);
  const aPad = Buffer.alloc(maxLen);
  const bPad = Buffer.alloc(maxLen);
  aBuf.copy(aPad);
  bBuf.copy(bPad);
  return crypto.timingSafeEqual(aPad, bPad) && aBuf.length === bBuf.length;
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: number, ipAddress: string | null, userAgent: string | null): {
  token: string;
  expiresAt: string;
} {
  const db = getDb();
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();

  // Prune expired sessions lazily
  db.prepare(`DELETE FROM sessions WHERE expires_at <= ?`).run(new Date().toISOString());

  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, expires_at, ip_address, user_agent)
     VALUES (?, ?, ?, ?, ?)`
  ).run(tokenHash, userId, expiresAt, ipAddress, userAgent ? userAgent.slice(0, 255) : null);

  return { token, expiresAt };
}

export function revokeSessionByHash(tokenHash: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
}

export function revokeUserSessions(userId: number, exceptTokenHash?: string): void {
  const db = getDb();
  if (exceptTokenHash) {
    db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?`).run(userId, exceptTokenHash);
  } else {
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  }
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return (req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

// Sliding-window login rate limiter (in-memory)
interface RateBucket {
  timestamps: number[];
}

const loginIpBuckets = new Map<string, RateBucket>();
const loginAccountBuckets = new Map<string, RateBucket>();
const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 min
const MAX_ATTEMPTS_PER_ACCOUNT = 8;
const MAX_ATTEMPTS_PER_IP = 25;

export function checkLoginRateLimit(ip: string, username: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const acctKey = `${ip}::${username.toLowerCase().trim()}`;

  const clean = (map: Map<string, RateBucket>, key: string): number[] => {
    const existing = map.get(key);
    if (!existing) return [];
    const recent = existing.timestamps.filter((t) => now - t < RATE_WINDOW_MS);
    if (recent.length === 0) {
      map.delete(key);
    } else {
      existing.timestamps = recent;
    }
    return recent;
  };

  const ipRecent = clean(loginIpBuckets, ip);
  if (ipRecent.length >= MAX_ATTEMPTS_PER_IP) {
    const oldest = ipRecent[0];
    return { allowed: false, retryAfterSec: Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000) };
  }

  const acctRecent = clean(loginAccountBuckets, acctKey);
  if (acctRecent.length >= MAX_ATTEMPTS_PER_ACCOUNT) {
    const oldest = acctRecent[0];
    return { allowed: false, retryAfterSec: Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000) };
  }

  return { allowed: true, retryAfterSec: 0 };
}

export function recordLoginFailure(ip: string, username: string): void {
  const now = Date.now();
  const acctKey = `${ip}::${username.toLowerCase().trim()}`;

  const push = (map: Map<string, RateBucket>, key: string) => {
    const existing = map.get(key);
    if (existing) {
      existing.timestamps.push(now);
    } else {
      map.set(key, { timestamps: [now] });
    }
  };
  push(loginIpBuckets, ip);
  push(loginAccountBuckets, acctKey);
}

export function clearLoginFailures(ip: string, username: string): void {
  const acctKey = `${ip}::${username.toLowerCase().trim()}`;
  loginAccountBuckets.delete(acctKey);
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (password.length > 128) {
    return 'Password must be 128 characters or fewer.';
  }
  return null;
}

export function validateUsername(username: string): string | null {
  const trimmed = username.trim();
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(trimmed)) {
    return 'Username must be 3–40 characters using letters, numbers, dots, underscores, or hyphens.';
  }
  return null;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token || token.length < 20) {
    res.status(401).json({ error: 'Invalid session token.' });
    return;
  }

  try {
    const db = getDb();
    const tokenHash = hashSessionToken(token);
    const nowIso = new Date().toISOString();

    const row = db
      .prepare(
        `SELECT
          s.token_hash,
          s.expires_at,
          u.id AS user_id,
          u.username,
          u.full_name,
          u.email,
          u.is_active,
          u.must_change_password,
          r.code AS role_code,
          t.id AS teacher_id,
          t.status AS teacher_status,
          st.id AS student_id,
          st.status AS student_status
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        JOIN roles r ON r.id = u.role_id
        LEFT JOIN teachers t ON t.user_id = u.id
        LEFT JOIN students st ON st.user_id = u.id
        WHERE s.token_hash = ?`
      )
      .get(tokenHash) as
      | {
          token_hash: string;
          expires_at: string;
          user_id: number;
          username: string;
          full_name: string;
          email: string | null;
          is_active: number;
          must_change_password: number;
          role_code: RoleCode;
          teacher_id: number | null;
          teacher_status: string | null;
          student_id: number | null;
          student_status: string | null;
        }
      | undefined;

    if (!row) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    if (row.expires_at <= nowIso) {
      db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    if (!row.is_active) {
      db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(row.user_id);
      res.status(403).json({ error: 'Your account has been deactivated. Contact the administrator.' });
      return;
    }

    if (row.role_code === 'SUPER_ADMIN' && !isAllowedAdminEmail(row.email)) {
      db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(row.user_id);
      res.status(403).json({
        error: 'Admin access is restricted strictly to authorized Gmail accounts.',
      });
      return;
    }

    if (row.role_code === 'TEACHER' && row.teacher_status && row.teacher_status !== 'ACTIVE') {
      res.status(403).json({ error: 'This teacher account is inactive.' });
      return;
    }

    req.auth = {
      userId: row.user_id,
      username: row.username,
      fullName: row.full_name,
      email: row.email,
      role: row.role_code,
      isActive: Boolean(row.is_active),
      mustChangePassword: Boolean(row.must_change_password),
      teacherId: row.teacher_id ?? null,
      studentId: row.student_id ?? null,
      sessionTokenHash: row.token_hash,
    };

    next();
  } catch (err) {
    console.error('Authentication check failed:', err);
    res.status(500).json({ error: 'Authentication verification error.' });
  }
}

export function requireRole(...allowedRoles: RoleCode[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.auth.role)) {
      res.status(403).json({ error: 'You do not have permission to access this resource.' });
      return;
    }
    next();
  };
}

export function csvEscape(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
