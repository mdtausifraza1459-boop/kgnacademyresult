import { Router } from 'express';
import fs from 'node:fs';
import { getDb, logActivity, runTransaction } from '../db.ts';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  createSession,
  getAllowedAdminEmails,
  getClientIp,
  hashPassword,
  isAllowedAdminEmail,
  normalizeEmail,
  recordLoginFailure,
  requireAuth,
  requireRole,
  revokeSessionByHash,
  revokeUserSessions,
  safeStringEqual,
  validatePasswordStrength,
  verifyPassword,
} from '../security.ts';
import type { AuthedRequest, RoleCode } from '../security.ts';
import { resolveSafeMediaPath } from '../media.ts';

export const authRouter = Router();

function getEnvAdminConfig(): { configured: boolean; email: string; password: string } {
  const password = (process.env.ADMIN_PASSWORD || '').trim();
  const rawEmail = (process.env.ADMIN_EMAIL || process.env.ADMIN_USERNAME || '').trim();
  const email = rawEmail ? normalizeEmail(rawEmail) : '';
  return {
    configured: password.length >= 8 && isAllowedAdminEmail(email),
    email,
    password,
  };
}

function getAuthorizedSuperAdminCount(): number {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT u.email, u.password_hash
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE r.code = 'SUPER_ADMIN' AND u.is_active = 1`
    )
    .all() as Array<{ email: string | null; password_hash: string }>;

  return rows.filter(
    (row) => isAllowedAdminEmail(row.email) && row.password_hash.startsWith('scrypt:')
  ).length;
}

// Public branding (non-sensitive school title, logo availability, and aggregate institutional counts only)
authRouter.get('/public/brand', (_req, res) => {
  try {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT key, value FROM school_settings
         WHERE key IN ('school_name', 'school_subtitle', 'school_address', 'school_logo_filename')`
      )
      .all() as Array<{ key: string; value: string }>;
    const map: Record<string, string> = {};
    for (const r of rows) map[r.key] = r.value;

    const currentSession = db
      .prepare(`SELECT name FROM academic_sessions WHERE is_current = 1 LIMIT 1`)
      .get() as { name: string } | undefined;
    const studentCount = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM students WHERE status = 'ACTIVE'`).get() as {
        cnt: number;
      }
    ).cnt;
    const teacherCount = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM teachers WHERE status = 'ACTIVE'`).get() as {
        cnt: number;
      }
    ).cnt;
    const classCount = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM classes WHERE is_active = 1`).get() as {
        cnt: number;
      }
    ).cnt;

    res.json({
      schoolName: map.school_name || 'BERMA',
      schoolSubtitle: map.school_subtitle || 'KGN Academy · Education: Faith & Excellence',
      schoolAddress:
        map.school_address || 'Raza Nagar, Berma, Babhandih, Palamu, Jharkhand, 822110',
      hasCustomLogo: Boolean(map.school_logo_filename),
      currentSessionName: currentSession?.name || '2026-2027',
      studentCount,
      teacherCount,
      classCount,
    });
  } catch (err) {
    console.error('Brand fetch error:', err);
    res.status(500).json({ error: 'Unable to load school branding.' });
  }
});

// Public logo endpoint (school crest only — no private data)
authRouter.get('/media/school-logo', (_req, res) => {
  try {
    const db = getDb();
    const fileRow = db
      .prepare(`SELECT value FROM school_settings WHERE key = 'school_logo_filename'`)
      .get() as { value: string } | undefined;
    const mimeRow = db
      .prepare(`SELECT value FROM school_settings WHERE key = 'school_logo_mime'`)
      .get() as { value: string } | undefined;

    if (!fileRow?.value) {
      res.status(404).json({ error: 'No custom school logo uploaded.' });
      return;
    }

    const safePath = resolveSafeMediaPath('branding', fileRow.value);
    if (!safePath) {
      res.status(404).json({ error: 'School logo file not found.' });
      return;
    }

    res.setHeader('Content-Type', mimeRow?.value || 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(fs.readFileSync(safePath));
  } catch (err) {
    console.error('School logo read error:', err);
    res.status(500).json({ error: 'Failed to retrieve school logo.' });
  }
});

// Auth initialization status
authRouter.get('/auth/status', (_req, res) => {
  try {
    const envCfg = getEnvAdminConfig();
    const adminCount = getAuthorizedSuperAdminCount();
    res.json({
      needsBootstrap: !envCfg.configured && adminCount === 0,
      envAdminConfigured: envCfg.configured,
      hasSuperAdmin: envCfg.configured || adminCount > 0,
      adminGmailOnly: true,
    });
  } catch (err) {
    console.error('Auth status error:', err);
    res.status(500).json({ error: 'Unable to check initialization status.' });
  }
});

// One-time atomic first-run Super Admin setup (restricted strictly to authorized Admin Gmail accounts)
authRouter.post('/auth/bootstrap', (req, res) => {
  const envCfg = getEnvAdminConfig();
  if (envCfg.configured) {
    res.status(409).json({
      error: 'Super Admin credentials are managed via server environment variables.',
    });
    return;
  }

  const { fullName, email, username, password } = req.body ?? {};
  const rawEmail =
    typeof email === 'string' && email.trim()
      ? email
      : typeof username === 'string'
        ? username
        : '';
  const cleanEmail = normalizeEmail(rawEmail);
  const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
  const cleanPass = typeof password === 'string' ? password : '';

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please enter a valid authorized Gmail address.' });
    return;
  }
  if (!isAllowedAdminEmail(cleanEmail)) {
    logActivity({
      actorUsername: cleanEmail,
      actorRole: 'ANONYMOUS',
      action: 'BOOTSTRAP_DENIED',
      entityType: 'auth',
      summary: `Rejected unauthorized Admin bootstrap attempt for "${cleanEmail}".`,
      ipAddress: getClientIp(req),
    });
    res.status(403).json({
      error: 'Access denied. Only authorized KGN Academy Admin Gmail accounts can activate the Admin portal.',
    });
    return;
  }
  if (cleanName.length < 2 || cleanName.length > 100) {
    res.status(400).json({ error: 'Full name must be between 2 and 100 characters.' });
    return;
  }
  const passErr = validatePasswordStrength(cleanPass);
  if (passErr) {
    res.status(400).json({ error: passErr });
    return;
  }

  const ip = getClientIp(req);
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null;

  try {
    const created = runTransaction((db) => {
      const existingRows = db
        .prepare(
          `SELECT u.id, u.email, u.password_hash
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE r.code = 'SUPER_ADMIN' AND u.is_active = 1`
        )
        .all() as Array<{ id: number; email: string | null; password_hash: string }>;

      const hasAuthorized = existingRows.some(
        (row) => isAllowedAdminEmail(row.email) && row.password_hash.startsWith('scrypt:')
      );
      if (hasAuthorized) {
        return null;
      }

      const roleRow = db
        .prepare(`SELECT id FROM roles WHERE code = 'SUPER_ADMIN'`)
        .get() as { id: number };

      // Deactivate any legacy non-allowlisted SUPER_ADMIN rows and revoke their sessions
      for (const legacy of existingRows) {
        if (!isAllowedAdminEmail(legacy.email)) {
          db.prepare(`UPDATE users SET is_active = 0, updated_at = ? WHERE id = ?`).run(
            new Date().toISOString(),
            legacy.id
          );
          db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(legacy.id);
        }
      }

      const passwordHash = hashPassword(cleanPass);
      const existingTarget = db
        .prepare(
          `SELECT id FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1`
        )
        .get(cleanEmail, cleanEmail) as { id: number } | undefined;

      let userId: number;
      if (existingTarget) {
        db.prepare(
          `UPDATE users
           SET username = ?, email = ?, full_name = ?, password_hash = ?, role_id = ?, is_active = 1, must_change_password = 0, updated_at = ?
           WHERE id = ?`
        ).run(
          cleanEmail,
          cleanEmail,
          cleanName,
          passwordHash,
          roleRow.id,
          new Date().toISOString(),
          existingTarget.id
        );
        userId = existingTarget.id;
      } else {
        const info = db
          .prepare(
            `INSERT INTO users (username, email, full_name, password_hash, role_id, is_active, must_change_password)
             VALUES (?, ?, ?, ?, ?, 1, 0)`
          )
          .run(cleanEmail, cleanEmail, cleanName, passwordHash, roleRow.id);
        userId = Number(info.lastInsertRowid);
      }

      return { userId, username: cleanEmail, fullName: cleanName, email: cleanEmail };
    });

    if (!created) {
      res.status(409).json({
        error: 'Super Admin account has already been initialized. Please sign in with your authorized Gmail.',
      });
      return;
    }

    const session = createSession(created.userId, ip, ua);
    logActivity({
      actorUserId: created.userId,
      actorUsername: created.email,
      actorRole: 'SUPER_ADMIN',
      action: 'BOOTSTRAP_ADMIN',
      entityType: 'user',
      entityId: created.userId,
      summary: `Authorized Super Admin Gmail (${created.email}) activated.`,
      ipAddress: ip,
    });

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        userId: created.userId,
        username: created.username,
        fullName: created.fullName,
        email: created.email,
        role: 'SUPER_ADMIN' as RoleCode,
        mustChangePassword: false,
        teacherId: null,
        studentId: null,
      },
    });
  } catch (err) {
    console.error('Bootstrap error:', err);
    res.status(500).json({ error: 'Unable to initialize Super Admin account.' });
  }
});

// Login endpoint (rate-limited, timing-safe, strict role portal isolation + Gmail-only Super Admin)
authRouter.post('/auth/login', (req, res) => {
  const { username, email, password, expectedRole } = req.body ?? {};
  const rawIdentifier =
    typeof email === 'string' && email.trim()
      ? email
      : typeof username === 'string'
        ? username
        : '';
  const cleanUser = rawIdentifier.trim();
  const cleanPass = typeof password === 'string' ? password : '';

  if (
    expectedRole !== undefined &&
    expectedRole !== null &&
    !['SUPER_ADMIN', 'TEACHER', 'STUDENT'].includes(String(expectedRole))
  ) {
    res.status(400).json({ error: 'Invalid portal role selected.' });
    return;
  }

  const targetRole = expectedRole ? (String(expectedRole) as RoleCode) : null;

  if (!cleanUser || !cleanPass) {
    res.status(400).json({
      error:
        targetRole === 'SUPER_ADMIN'
          ? 'Authorized Gmail address and password are required.'
          : 'Username and password are required.',
    });
    return;
  }

  const ip = getClientIp(req);
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null;

  const limit = checkLoginRateLimit(ip, cleanUser);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    res.status(429).json({
      error: `Too many failed login attempts. Please wait ${Math.ceil(limit.retryAfterSec / 60)} minute(s) before trying again.`,
    });
    return;
  }

  try {
    const db = getDb();
    const envCfg = getEnvAdminConfig();
    const normalizedInput = normalizeEmail(cleanUser);

    // STRICT GMAIL-ONLY ADMIN PORTAL
    if (targetRole === 'SUPER_ADMIN') {
      if (!isAllowedAdminEmail(normalizedInput)) {
        recordLoginFailure(ip, normalizedInput);
        logActivity({
          actorUsername: normalizedInput,
          actorRole: 'ANONYMOUS',
          action: 'LOGIN_DENIED_ADMIN_EMAIL',
          entityType: 'auth',
          summary: `Blocked unauthorized Admin login attempt for "${normalizedInput}".`,
          ipAddress: ip,
        });
        res.status(403).json({
          error:
            'Access denied. Only authorized KGN Academy Admin Gmail accounts can open the Admin portal.',
        });
        return;
      }

      // Environment-configured Admin Gmail override (only valid for allowlisted Gmail)
      if (envCfg.configured && normalizedInput === envCfg.email) {
        if (!safeStringEqual(cleanPass, envCfg.password)) {
          recordLoginFailure(ip, normalizedInput);
          logActivity({
            actorUsername: normalizedInput,
            actorRole: 'ANONYMOUS',
            action: 'LOGIN_FAILED',
            entityType: 'auth',
            summary: `Failed Super Admin Gmail login attempt for ${normalizedInput}.`,
            ipAddress: ip,
          });
          res.status(401).json({ error: 'Invalid Gmail address or password.' });
          return;
        }

        const roleRow = db
          .prepare(`SELECT id FROM roles WHERE code = 'SUPER_ADMIN'`)
          .get() as { id: number };
        let adminRow = db
          .prepare(
            `SELECT id, username, full_name, email FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1`
          )
          .get(envCfg.email, envCfg.email) as
          | { id: number; username: string; full_name: string; email: string | null }
          | undefined;

        if (!adminRow) {
          const info = db
            .prepare(
              `INSERT INTO users (username, email, full_name, password_hash, role_id, is_active, must_change_password)
               VALUES (?, ?, ?, ?, ?, 1, 0)`
            )
            .run(
              envCfg.email,
              envCfg.email,
              'KGN Academy Super Admin',
              hashPassword(envCfg.password),
              roleRow.id
            );
          adminRow = {
            id: Number(info.lastInsertRowid),
            username: envCfg.email,
            full_name: 'KGN Academy Super Admin',
            email: envCfg.email,
          };
        } else {
          db.prepare(
            `UPDATE users SET email = ?, last_login_at = ?, is_active = 1, updated_at = ? WHERE id = ?`
          ).run(envCfg.email, new Date().toISOString(), new Date().toISOString(), adminRow.id);
          adminRow.email = envCfg.email;
        }

        clearLoginFailures(ip, normalizedInput);
        const session = createSession(adminRow.id, ip, ua);
        logActivity({
          actorUserId: adminRow.id,
          actorUsername: envCfg.email,
          actorRole: 'SUPER_ADMIN',
          action: 'LOGIN_SUCCESS',
          entityType: 'auth',
          entityId: adminRow.id,
          summary: `Super Admin ${envCfg.email} signed in.`,
          ipAddress: ip,
        });

        res.json({
          token: session.token,
          expiresAt: session.expiresAt,
          user: {
            userId: adminRow.id,
            username: adminRow.email || adminRow.username,
            fullName: adminRow.full_name,
            email: envCfg.email,
            role: 'SUPER_ADMIN' as RoleCode,
            mustChangePassword: false,
            teacherId: null,
            studentId: null,
          },
        });
        return;
      }

      const adminUser = db
        .prepare(
          `SELECT
            u.id,
            u.username,
            u.full_name,
            u.email,
            u.password_hash,
            u.is_active,
            u.must_change_password,
            r.code AS role_code
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE r.code = 'SUPER_ADMIN'
             AND (LOWER(u.email) = ? OR LOWER(u.username) = ?)
           LIMIT 1`
        )
        .get(normalizedInput, normalizedInput) as
        | {
            id: number;
            username: string;
            full_name: string;
            email: string | null;
            password_hash: string;
            is_active: number;
            must_change_password: number;
            role_code: RoleCode;
          }
        | undefined;

      if (
        !adminUser ||
        !isAllowedAdminEmail(adminUser.email) ||
        !verifyPassword(cleanPass, adminUser.password_hash)
      ) {
        recordLoginFailure(ip, normalizedInput);
        logActivity({
          actorUsername: normalizedInput,
          actorRole: 'ANONYMOUS',
          action: 'LOGIN_FAILED',
          entityType: 'auth',
          summary: `Failed Admin Gmail login attempt for "${normalizedInput}".`,
          ipAddress: ip,
        });
        res.status(401).json({
          error: !adminUser
            ? 'This authorized Gmail does not have a password set yet. Ask the primary admin to set it in Settings.'
            : 'Invalid Gmail address or password.',
        });
        return;
      }

      if (!adminUser.is_active) {
        res.status(403).json({ error: 'This admin account has been deactivated.' });
        return;
      }

      clearLoginFailures(ip, normalizedInput);
      const nowIso = new Date().toISOString();
      db.prepare(`UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?`).run(
        nowIso,
        nowIso,
        adminUser.id
      );

      const session = createSession(adminUser.id, ip, ua);
      logActivity({
        actorUserId: adminUser.id,
        actorUsername: adminUser.email || adminUser.username,
        actorRole: 'SUPER_ADMIN',
        action: 'LOGIN_SUCCESS',
        entityType: 'auth',
        entityId: adminUser.id,
        summary: `${adminUser.full_name} (${adminUser.email}) signed in as Super Admin.`,
        ipAddress: ip,
      });

      res.json({
        token: session.token,
        expiresAt: session.expiresAt,
        user: {
          userId: adminUser.id,
          username: adminUser.email || adminUser.username,
          fullName: adminUser.full_name,
          email: adminUser.email,
          role: 'SUPER_ADMIN' as RoleCode,
          mustChangePassword: Boolean(adminUser.must_change_password),
          teacherId: null,
          studentId: null,
        },
      });
      return;
    }

    // SEPARATE TEACHER & STUDENT PORTALS
    const row = db
      .prepare(
        `SELECT
          u.id,
          u.username,
          u.full_name,
          u.email,
          u.password_hash,
          u.is_active,
          u.must_change_password,
          r.code AS role_code,
          t.id AS teacher_id,
          t.status AS teacher_status,
          st.id AS student_id,
          st.status AS student_status
         FROM users u
         JOIN roles r ON r.id = u.role_id
         LEFT JOIN teachers t ON t.user_id = u.id
         LEFT JOIN students st ON st.user_id = u.id
         WHERE u.username = ? OR (r.code = 'SUPER_ADMIN' AND LOWER(u.email) = ?)`
      )
      .get(cleanUser, normalizedInput) as
      | {
          id: number;
          username: string;
          full_name: string;
          email: string | null;
          password_hash: string;
          is_active: number;
          must_change_password: number;
          role_code: RoleCode;
          teacher_id: number | null;
          teacher_status: string | null;
          student_id: number | null;
          student_status: string | null;
        }
      | undefined;

    // Never allow Super Admin accounts via non-Admin portal or non-allowlisted plain usernames
    if (row?.role_code === 'SUPER_ADMIN') {
      recordLoginFailure(ip, cleanUser);
      if (targetRole) {
        res.status(401).json({
          error: 'Admin accounts must sign in through the separate Admin Gmail portal.',
        });
        return;
      }
      if (!isAllowedAdminEmail(normalizedInput) || !isAllowedAdminEmail(row.email)) {
        res.status(403).json({
          error:
            'Access denied. Only authorized KGN Academy Admin Gmail accounts can open the Admin portal.',
        });
        return;
      }
    }

    if (!row || !verifyPassword(cleanPass, row.password_hash)) {
      recordLoginFailure(ip, cleanUser);
      logActivity({
        actorUsername: cleanUser,
        actorRole: 'ANONYMOUS',
        action: 'LOGIN_FAILED',
        entityType: 'auth',
        summary: `Failed login attempt for username "${cleanUser}".`,
        ipAddress: ip,
      });
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (targetRole && row.role_code !== targetRole) {
      recordLoginFailure(ip, cleanUser);
      res.status(401).json({
        error:
          row.role_code === 'TEACHER'
            ? 'Please use the separate Teacher Login portal.'
            : 'Please use the separate Student Login portal.',
      });
      return;
    }

    if (!row.is_active) {
      res.status(403).json({ error: 'This account has been deactivated. Contact KGN Academy administration.' });
      return;
    }

    if (row.role_code === 'TEACHER' && row.teacher_status && row.teacher_status !== 'ACTIVE') {
      res.status(403).json({ error: 'This teacher account is no longer active.' });
      return;
    }

    if (row.role_code === 'STUDENT' && row.student_status === 'INACTIVE') {
      res.status(403).json({ error: 'This student account is currently deactivated.' });
      return;
    }

    clearLoginFailures(ip, cleanUser);
    db.prepare(`UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      new Date().toISOString(),
      row.id
    );

    const session = createSession(row.id, ip, ua);
    logActivity({
      actorUserId: row.id,
      actorUsername: row.username,
      actorRole: row.role_code,
      action: 'LOGIN_SUCCESS',
      entityType: 'auth',
      entityId: row.id,
      summary: `${row.full_name} (${row.role_code}) signed in.`,
      ipAddress: ip,
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        userId: row.id,
        username: row.username,
        fullName: row.full_name,
        email: row.email,
        role: row.role_code,
        mustChangePassword: Boolean(row.must_change_password),
        teacherId: row.teacher_id ?? null,
        studentId: row.student_id ?? null,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Sign-in failed. Please try again.' });
  }
});

authRouter.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.auth) {
      revokeSessionByHash(req.auth.sessionTokenHash);
      logActivity({
        actorUserId: req.auth.userId,
        actorUsername: req.auth.username,
        actorRole: req.auth.role,
        action: 'LOGOUT',
        entityType: 'auth',
        entityId: req.auth.userId,
        summary: `${req.auth.username} signed out.`,
        ipAddress: getClientIp(req),
      });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('Logout error:', err);
    res.status(500).json({ error: 'Logout failed.' });
  }
});

authRouter.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  res.json({
    user: {
      userId: auth.userId,
      username: auth.username,
      fullName: auth.fullName,
      email: auth.email,
      role: auth.role,
      mustChangePassword: auth.mustChangePassword,
      teacherId: auth.teacherId,
      studentId: auth.studentId,
    },
  });
});

authRouter.post('/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const { currentPassword, newPassword } = req.body ?? {};
  const cur = typeof currentPassword === 'string' ? currentPassword : '';
  const next = typeof newPassword === 'string' ? newPassword : '';

  const envCfg = getEnvAdminConfig();
  if (
    auth.role === 'SUPER_ADMIN' &&
    envCfg.configured &&
    normalizeEmail(auth.email || auth.username) === envCfg.email
  ) {
    res.status(400).json({
      error: 'This Super Admin password is set via environment variables (ADMIN_PASSWORD). Update it in your server secrets.',
    });
    return;
  }

  if (!cur || !next) {
    res.status(400).json({ error: 'Both current password and new password are required.' });
    return;
  }

  const strengthErr = validatePasswordStrength(next);
  if (strengthErr) {
    res.status(400).json({ error: strengthErr });
    return;
  }

  if (cur === next) {
    res.status(400).json({ error: 'New password must be different from the current password.' });
    return;
  }

  try {
    const db = getDb();
    const userRow = db
      .prepare(`SELECT password_hash FROM users WHERE id = ?`)
      .get(auth.userId) as { password_hash: string } | undefined;

    if (!userRow || !verifyPassword(cur, userRow.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const newHash = hashPassword(next);
    db.prepare(
      `UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?`
    ).run(newHash, new Date().toISOString(), auth.userId);

    // Revoke all other active sessions for this user
    revokeUserSessions(auth.userId, auth.sessionTokenHash);

    logActivity({
      actorUserId: auth.userId,
      actorUsername: auth.email || auth.username,
      actorRole: auth.role,
      action: 'CHANGE_PASSWORD',
      entityType: 'user',
      entityId: auth.userId,
      summary: `${auth.email || auth.username} changed their password.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, message: 'Password updated successfully.' });
  } catch (err) {
    console.error('Password change error:', err);
    res.status(500).json({ error: 'Unable to update password.' });
  }
});

// PROTECTED: View the strict list of authorized Admin Gmail accounts & activation status
authRouter.get(
  '/admin/admin-accounts',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  (req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const allowedEmails = getAllowedAdminEmails();
      const envCfg = getEnvAdminConfig();
      const currentEmail = normalizeEmail(req.auth?.email || req.auth?.username || '');

      const dbRows = db
        .prepare(
          `SELECT u.id, u.email, u.username, u.full_name, u.password_hash, u.is_active, u.last_login_at
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE r.code = 'SUPER_ADMIN'`
        )
        .all() as Array<{
        id: number;
        email: string | null;
        username: string;
        full_name: string;
        password_hash: string;
        is_active: number;
        last_login_at: string | null;
      }>;

      const byEmail = new Map<string, (typeof dbRows)[number]>();
      for (const row of dbRows) {
        const key = normalizeEmail(row.email || row.username);
        if (isAllowedAdminEmail(key)) {
          byEmail.set(key, row);
        }
      }

      const accounts = allowedEmails.map((email) => {
        const record = byEmail.get(email);
        const managedByEnv = envCfg.configured && envCfg.email === email;
        const hasPassword =
          managedByEnv || Boolean(record && record.password_hash.startsWith('scrypt:') && record.is_active);
        return {
          email,
          fullName: record?.full_name || 'Authorized Administrator',
          hasPassword,
          managedByEnv,
          isCurrentUser: currentEmail === email,
          lastLoginAt: record?.last_login_at || null,
        };
      });

      res.json({ accounts });
    } catch (err) {
      console.error('Admin accounts list error:', err);
      res.status(500).json({ error: 'Unable to load authorized Admin Gmail accounts.' });
    }
  }
);

// PROTECTED: Set or reset the password for one of the authorized Admin Gmail accounts only
authRouter.post(
  '/admin/admin-accounts/set-password',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { email, fullName, newPassword } = req.body ?? {};
    const cleanEmail = typeof email === 'string' ? normalizeEmail(email) : '';
    const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
    const cleanPass = typeof newPassword === 'string' ? newPassword : '';

    if (!isAllowedAdminEmail(cleanEmail)) {
      res.status(403).json({
        error: 'Only authorized KGN Academy Admin Gmail accounts can be configured here.',
      });
      return;
    }

    const envCfg = getEnvAdminConfig();
    if (envCfg.configured && envCfg.email === cleanEmail) {
      res.status(400).json({
        error: 'This Admin Gmail password is managed via server secrets (ADMIN_PASSWORD).',
      });
      return;
    }

    if (cleanName && (cleanName.length < 2 || cleanName.length > 100)) {
      res.status(400).json({ error: 'Full name must be between 2 and 100 characters.' });
      return;
    }

    const passErr = validatePasswordStrength(cleanPass);
    if (passErr) {
      res.status(400).json({ error: passErr });
      return;
    }

    try {
      const targetUserId = runTransaction((db) => {
        const roleRow = db
          .prepare(`SELECT id FROM roles WHERE code = 'SUPER_ADMIN'`)
          .get() as { id: number };
        const existing = db
          .prepare(
            `SELECT u.id, u.full_name, r.code AS role_code
             FROM users u
             JOIN roles r ON r.id = u.role_id
             WHERE LOWER(u.email) = ? OR LOWER(u.username) = ?
             LIMIT 1`
          )
          .get(cleanEmail, cleanEmail) as
          | { id: number; full_name: string; role_code: RoleCode }
          | undefined;

        const nowIso = new Date().toISOString();
        const passwordHash = hashPassword(cleanPass);

        if (existing) {
          if (existing.role_code !== 'SUPER_ADMIN') {
            throw new Error('EMAIL_IN_USE_OTHER_ROLE');
          }
          db.prepare(
            `UPDATE users
             SET username = ?, email = ?, full_name = ?, password_hash = ?, is_active = 1, must_change_password = 0, updated_at = ?
             WHERE id = ?`
          ).run(
            cleanEmail,
            cleanEmail,
            cleanName || existing.full_name,
            passwordHash,
            nowIso,
            existing.id
          );
          return existing.id;
        }

        const displayName = cleanName || 'KGN Academy Administrator';
        const info = db
          .prepare(
            `INSERT INTO users (username, email, full_name, password_hash, role_id, is_active, must_change_password)
             VALUES (?, ?, ?, ?, ?, 1, 0)`
          )
          .run(cleanEmail, cleanEmail, displayName, passwordHash, roleRow.id);
        return Number(info.lastInsertRowid);
      });

      // Revoke active sessions for that account (keeping current admin's active token if updating self)
      if (targetUserId === auth.userId) {
        revokeUserSessions(targetUserId, auth.sessionTokenHash);
      } else {
        revokeUserSessions(targetUserId);
      }

      logActivity({
        actorUserId: auth.userId,
        actorUsername: auth.email || auth.username,
        actorRole: 'SUPER_ADMIN',
        action: 'ADMIN_GMAIL_PASSWORD_SET',
        entityType: 'user',
        entityId: targetUserId,
        summary: `Updated password for authorized Admin Gmail (${cleanEmail}).`,
        ipAddress: getClientIp(req),
      });

      res.json({
        ok: true,
        message: `Password saved for ${cleanEmail}. This Gmail can now sign in to the Admin portal.`,
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'EMAIL_IN_USE_OTHER_ROLE') {
        res.status(409).json({
          error: 'This email is already assigned to a non-admin account.',
        });
        return;
      }
      console.error('Admin Gmail password setup error:', err);
      res.status(500).json({ error: 'Unable to save password for this Admin Gmail.' });
    }
  }
);

// PROTECTED Student photograph retrieval (enforces strict ownership / role check)
authRouter.get('/media/students/:studentId', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const studentId = Number(req.params.studentId);
  if (!Number.isInteger(studentId) || studentId <= 0) {
    res.status(400).json({ error: 'Invalid student ID.' });
    return;
  }

  try {
    const db = getDb();

    if (auth.role === 'STUDENT' && auth.studentId !== studentId) {
      res.status(403).json({ error: 'You are not authorized to view another student’s photograph.' });
      return;
    }

    if (auth.role === 'TEACHER') {
      if (!auth.teacherId) {
        res.status(403).json({ error: 'Teacher record not linked.' });
        return;
      }
      // Verify the teacher is assigned to a class containing this student
      const allowed = db
        .prepare(
          `SELECT 1 AS ok
           FROM teacher_assignments ta
           JOIN student_enrollments se
             ON se.class_id = ta.class_id
            AND se.academic_session_id = ta.academic_session_id
            AND (ta.section_id IS NULL OR ta.section_id = se.section_id)
           WHERE ta.teacher_id = ? AND ta.is_active = 1 AND se.student_id = ?
           LIMIT 1`
        )
        .get(auth.teacherId, studentId);
      if (!allowed) {
        res.status(403).json({ error: 'You can only view photographs of students in your assigned classes.' });
        return;
      }
    }

    const photo = db
      .prepare(`SELECT storage_filename, mime_type FROM student_photographs WHERE student_id = ?`)
      .get(studentId) as { storage_filename: string; mime_type: string } | undefined;

    if (!photo) {
      res.status(404).json({ error: 'No photograph available.' });
      return;
    }

    const safePath = resolveSafeMediaPath('students', photo.storage_filename);
    if (!safePath) {
      res.status(404).json({ error: 'Photograph file not found.' });
      return;
    }

    res.setHeader('Content-Type', photo.mime_type);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(fs.readFileSync(safePath));
  } catch (err) {
    console.error('Student photo fetch error:', err);
    res.status(500).json({ error: 'Failed to retrieve photograph.' });
  }
});

// PROTECTED Teacher photograph retrieval
authRouter.get('/media/teachers/:teacherId', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const teacherId = Number(req.params.teacherId);
  if (!Number.isInteger(teacherId) || teacherId <= 0) {
    res.status(400).json({ error: 'Invalid teacher ID.' });
    return;
  }

  if (auth.role === 'STUDENT') {
    res.status(403).json({ error: 'Unauthorized.' });
    return;
  }
  if (auth.role === 'TEACHER' && auth.teacherId !== teacherId) {
    res.status(403).json({ error: 'You can only view your own profile photograph.' });
    return;
  }

  try {
    const db = getDb();
    const row = db
      .prepare(`SELECT photo_filename, photo_mime_type FROM teachers WHERE id = ?`)
      .get(teacherId) as { photo_filename: string | null; photo_mime_type: string | null } | undefined;

    if (!row?.photo_filename) {
      res.status(404).json({ error: 'No photograph available.' });
      return;
    }

    const safePath = resolveSafeMediaPath('teachers', row.photo_filename);
    if (!safePath) {
      res.status(404).json({ error: 'Photograph file not found.' });
      return;
    }

    res.setHeader('Content-Type', row.photo_mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(fs.readFileSync(safePath));
  } catch (err) {
    console.error('Teacher photo fetch error:', err);
    res.status(500).json({ error: 'Failed to retrieve photograph.' });
  }
});

// PROTECTED Principal signature retrieval (authenticated users only — used on official report cards)
authRouter.get('/media/principal-signature', requireAuth, (_req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT storage_filename, mime_type
         FROM principal_signature
         WHERE is_active = 1
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { storage_filename: string; mime_type: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'No Principal signature uploaded.' });
      return;
    }

    const safePath = resolveSafeMediaPath('signatures', row.storage_filename);
    if (!safePath) {
      res.status(404).json({ error: 'Signature file not found.' });
      return;
    }

    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(fs.readFileSync(safePath));
  } catch (err) {
    console.error('Principal signature read error:', err);
    res.status(500).json({ error: 'Failed to retrieve signature.' });
  }
});
