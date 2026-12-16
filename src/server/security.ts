import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import {
  getSupabase,
  isSupabaseConfigured,
  SupabaseNotConfiguredError,
  SupabaseQueryError,
} from './supabase.ts';
import { ensureSupabaseSeeded } from './seed-supabase.ts';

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

export const EXTRA_ADMIN_EMAILS_SETTING_KEY = 'extra_admin_emails';
const GMAIL_REGEX = /^[^\s@]+@gmail\.com$/i;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidGmail(email: string): boolean {
  return GMAIL_REGEX.test(email.trim());
}

export function getAllowedAdminEmails(): string[] {
  const raw = (process.env.ADMIN_ALLOWED_EMAILS || '').trim();
  const envEmail = normalizeEmail(process.env.ADMIN_EMAIL || '');
  const envEmails = raw
    ? raw
        .split(',')
        .map((entry) => normalizeEmail(entry))
        .filter((entry) => GMAIL_REGEX.test(entry))
    : [];
  const merged = [...DEFAULT_ALLOWED_ADMIN_EMAILS, ...envEmails];
  if (isValidGmail(envEmail)) {
    merged.push(envEmail);
  }
  return Array.from(new Set(merged));
}

export function isAllowedAdminEmail(email: string | null | undefined): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = normalizeEmail(email);
  return getAllowedAdminEmails().includes(normalized);
}

export async function getExtraAllowedAdminEmails(): Promise<string[]> {
  if (!isSupabaseConfigured()) return [];
  try {
    const sb = getSupabase();
    const { data } = await sb
      .from('school_settings')
      .select('value')
      .eq('key', EXTRA_ADMIN_EMAILS_SETTING_KEY)
      .maybeSingle();
    if (!data?.value) return [];
    const parsed = JSON.parse(String(data.value));
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .map((item) => (typeof item === 'string' ? normalizeEmail(item) : ''))
          .filter((email) => isValidGmail(email))
      )
    );
  } catch {
    return [];
  }
}

export async function saveExtraAllowedAdminEmails(emails: string[]): Promise<void> {
  const sb = getSupabase();
  const cleaned = Array.from(
    new Set(emails.map((e) => normalizeEmail(e)).filter((e) => isValidGmail(e)))
  );
  const { error } = await sb.from('school_settings').upsert(
    {
      key: EXTRA_ADMIN_EMAILS_SETTING_KEY,
      value: JSON.stringify(cleaned),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );
  if (error) {
    throw new SupabaseQueryError(error.message, error.code);
  }
}

export async function getAllowedAdminEmailsAsync(): Promise<string[]> {
  const base = getAllowedAdminEmails();
  const extra = await getExtraAllowedAdminEmails();
  return Array.from(new Set([...base, ...extra]));
}

export async function isAllowedAdminEmailAsync(email: string | null | undefined): Promise<boolean> {
  if (!email || typeof email !== 'string') return false;
  if (isAllowedAdminEmail(email)) return true;
  const normalized = normalizeEmail(email);
  const extra = await getExtraAllowedAdminEmails();
  return extra.includes(normalized);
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

export async function verifyPasswordAsync(password: string, storedHash: string): Promise<boolean> {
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
  const actualBuf = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, expectedBuf.length, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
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

export async function createSession(
  userId: number,
  ipAddress: string | null,
  userAgent: string | null
): Promise<{
  token: string;
  expiresAt: string;
}> {
  const sb = getSupabase();
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();

  // Prune expired sessions lazily
  await sb.from('sessions').delete().lte('expires_at', new Date().toISOString());

  const { error } = await sb.from('sessions').insert({
    token_hash: tokenHash,
    user_id: userId,
    expires_at: expiresAt,
    ip_address: ipAddress,
    user_agent: userAgent ? userAgent.slice(0, 255) : null,
  });

  if (error) {
    throw new SupabaseQueryError(error.message, error.code);
  }

  return { token, expiresAt };
}

export async function revokeSessionByHash(tokenHash: string): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = getSupabase();
  await sb.from('sessions').delete().eq('token_hash', tokenHash);
}

export async function revokeUserSessions(userId: number, exceptTokenHash?: string): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = getSupabase();
  if (exceptTokenHash) {
    await sb.from('sessions').delete().eq('user_id', userId).neq('token_hash', exceptTokenHash);
  } else {
    await sb.from('sessions').delete().eq('user_id', userId);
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

export function handleRouteError(res: Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof SupabaseNotConfiguredError) {
    res.status(503).json({
      error: err.message,
      code: 'SUPABASE_NOT_CONFIGURED',
    });
    return;
  }
  if (err instanceof SupabaseQueryError && err.code === '42501') {
    res.status(503).json({
      error:
        'Supabase service_role permission missing on public tables. Run GRANT USAGE ON SCHEMA public TO service_role; GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role; GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role; in Supabase SQL Editor.',
      code: 'SUPABASE_PERMISSIONS_MISSING',
    });
    return;
  }
  console.error(fallbackMessage, err);
  res.status(500).json({ error: fallbackMessage });
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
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

  if (!isSupabaseConfigured()) {
    res.status(503).json({
      error: new SupabaseNotConfiguredError().message,
      code: 'SUPABASE_NOT_CONFIGURED',
    });
    return;
  }

  try {
    await ensureSupabaseSeeded();
    const sb = getSupabase();
    const tokenHash = hashSessionToken(token);
    const nowIso = new Date().toISOString();

    const { data: sess, error: sessErr } = await sb
      .from('sessions')
      .select('token_hash, expires_at, user_id')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (sessErr) {
      throw new SupabaseQueryError(sessErr.message, sessErr.code);
    }

    if (!sess) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    if (String(sess.expires_at) <= nowIso) {
      await sb.from('sessions').delete().eq('token_hash', tokenHash);
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    const userId = Number(sess.user_id);
    const { data: userRow, error: userErr } = await sb
      .from('users')
      .select('id, username, full_name, email, is_active, must_change_password, role_id')
      .eq('id', userId)
      .maybeSingle();

    if (userErr || !userRow) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    const { data: roleRow } = await sb
      .from('roles')
      .select('code')
      .eq('id', Number(userRow.role_id))
      .maybeSingle();

    const roleCode = (roleRow?.code || 'STUDENT') as RoleCode;

    if (!userRow.is_active) {
      await sb.from('sessions').delete().eq('user_id', userId);
      res.status(403).json({ error: 'Your account has been deactivated. Contact the administrator.' });
      return;
    }

    if (roleCode === 'SUPER_ADMIN' && !(await isAllowedAdminEmailAsync(userRow.email as string | null))) {
      await sb.from('sessions').delete().eq('user_id', userId);
      res.status(403).json({
        error: 'Admin access is restricted strictly to authorized Gmail accounts.',
      });
      return;
    }

    let teacherId: number | null = null;
    let studentId: number | null = null;

    if (roleCode === 'TEACHER') {
      const { data: tRow } = await sb
        .from('teachers')
        .select('id, status')
        .eq('user_id', userId)
        .maybeSingle();
      if (tRow) {
        teacherId = Number(tRow.id);
        if (tRow.status && tRow.status !== 'ACTIVE') {
          res.status(403).json({ error: 'This teacher account is inactive.' });
          return;
        }
      }
    } else if (roleCode === 'STUDENT') {
      const { data: stRow } = await sb
        .from('students')
        .select('id, status')
        .eq('user_id', userId)
        .maybeSingle();
      if (stRow) {
        studentId = Number(stRow.id);
      }
    }

    req.auth = {
      userId,
      username: String(userRow.username),
      fullName: String(userRow.full_name),
      email: (userRow.email as string | null) ?? null,
      role: roleCode,
      isActive: Boolean(userRow.is_active),
      mustChangePassword: Boolean(userRow.must_change_password),
      teacherId,
      studentId,
      sessionTokenHash: String(sess.token_hash),
    };

    next();
  } catch (err) {
    handleRouteError(res, err, 'Authentication verification error.');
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
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
