import { Router } from 'express';
import {
  getSupabase,
  isSupabaseConfigured,
  logActivity,
  SupabaseQueryError,
} from '../supabase.ts';
import { ensureSupabaseSeeded } from '../seed-supabase.ts';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  createSession,
  getAllowedAdminEmails,
  getAllowedAdminEmailsAsync,
  getClientIp,
  getExtraAllowedAdminEmails,
  handleRouteError,
  hashPassword,
  isAllowedAdminEmail,
  isAllowedAdminEmailAsync,
  isValidGmail,
  normalizeEmail,
  recordLoginFailure,
  requireAuth,
  requireRole,
  revokeSessionByHash,
  revokeUserSessions,
  safeStringEqual,
  saveExtraAllowedAdminEmails,
  validatePasswordStrength,
  verifyPassword,
} from '../security.ts';
import type { AuthedRequest, RoleCode } from '../security.ts';
import { getMediaAsset } from '../media.ts';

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

async function getAuthorizedSuperAdmins(): Promise<
  Array<{ id: number; email: string | null; username: string; full_name: string; password_hash: string; is_active: number; last_login_at: string | null }>
> {
  const sb = getSupabase();
  const { data: roleRow, error: rErr } = await sb
    .from('roles')
    .select('id')
    .eq('code', 'SUPER_ADMIN')
    .maybeSingle();
  if (rErr) throw new SupabaseQueryError(rErr.message, rErr.code);
  if (!roleRow) return [];

  const { data: rows, error: uErr } = await sb
    .from('users')
    .select('id, email, username, full_name, password_hash, is_active, last_login_at')
    .eq('role_id', Number(roleRow.id));
  if (uErr) throw new SupabaseQueryError(uErr.message, uErr.code);
  return (rows ?? []) as Array<{
    id: number;
    email: string | null;
    username: string;
    full_name: string;
    password_hash: string;
    is_active: number;
    last_login_at: string | null;
  }>;
}

async function getAuthorizedSuperAdminCount(): Promise<number> {
  const [rows, allowed] = await Promise.all([
    getAuthorizedSuperAdmins(),
    getAllowedAdminEmailsAsync(),
  ]);
  return rows.filter(
    (row) =>
      Number(row.is_active) === 1 &&
      Boolean(row.email) &&
      allowed.includes(normalizeEmail(String(row.email))) &&
      String(row.password_hash || '').startsWith('scrypt:')
  ).length;
}

// Public branding (non-sensitive school title, logo availability, and aggregate counts only)
authRouter.get('/public/brand', async (_req, res) => {
  if (!isSupabaseConfigured()) {
    res.json({
      schoolName: 'BERMA',
      schoolSubtitle: 'KGN Academy · Education: Faith & Excellence',
      schoolAddress: 'Raza Nagar, Berma, Babhandih, Palamu, Jharkhand, 822110',
      hasCustomLogo: false,
      currentSessionName: '2026-2027',
      studentCount: 212,
      teacherCount: 6,
      classCount: 13,
      supabaseConfigured: false,
    });
    return;
  }

  try {
    await ensureSupabaseSeeded();
    const sb = getSupabase();

    const [
      { data: rows },
      { data: curSess },
      { count: studentCount },
      { count: teacherCount },
      { count: classCount },
    ] = await Promise.all([
      sb
        .from('school_settings')
        .select('key, value')
        .in('key', ['school_name', 'school_subtitle', 'school_address', 'school_logo_filename']),
      sb
        .from('academic_sessions')
        .select('name')
        .eq('is_current', 1)
        .limit(1)
        .maybeSingle(),
      sb.from('students').select('*', { count: 'exact', head: true }).eq('status', 'ACTIVE'),
      sb.from('teachers').select('*', { count: 'exact', head: true }).eq('status', 'ACTIVE'),
      sb.from('classes').select('*', { count: 'exact', head: true }).eq('is_active', 1),
    ]);

    const map: Record<string, string> = {};
    for (const r of rows ?? []) map[String(r.key)] = String(r.value);

    res.json({
      schoolName: map.school_name || 'BERMA',
      schoolSubtitle: map.school_subtitle || 'KGN Academy · Education: Faith & Excellence',
      schoolAddress:
        map.school_address || 'Raza Nagar, Berma, Babhandih, Palamu, Jharkhand, 822110',
      hasCustomLogo: Boolean(map.school_logo_filename),
      currentSessionName: (curSess?.name as string) || '2026-2027',
      studentCount: studentCount ?? 0,
      teacherCount: teacherCount ?? 0,
      classCount: classCount ?? 0,
      supabaseConfigured: true,
    });
  } catch (err) {
    handleRouteError(res, err, 'Unable to load school branding.');
  }
});

// Public logo endpoint
authRouter.get('/media/school-logo', async (_req, res) => {
  if (!isSupabaseConfigured()) {
    res.status(404).json({ error: 'No custom school logo uploaded.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: fileRow } = await sb
      .from('school_settings')
      .select('value')
      .eq('key', 'school_logo_filename')
      .maybeSingle();

    if (!fileRow?.value) {
      res.status(404).json({ error: 'No custom school logo uploaded.' });
      return;
    }

    const asset = await getMediaAsset('branding', String(fileRow.value));
    if (!asset) {
      res.status(404).json({ error: 'School logo file not found.' });
      return;
    }

    res.setHeader('Content-Type', asset.mimeType || 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(asset.buffer);
  } catch (err) {
    handleRouteError(res, err, 'Failed to retrieve school logo.');
  }
});

// Auth initialization status
authRouter.get('/auth/status', async (_req, res) => {
  const envCfg = getEnvAdminConfig();
  if (!isSupabaseConfigured()) {
    res.json({
      needsBootstrap: false,
      envAdminConfigured: envCfg.configured,
      hasSuperAdmin: false,
      adminGmailOnly: true,
      supabaseConfigured: false,
    });
    return;
  }
  try {
    await ensureSupabaseSeeded();
    const adminCount = await getAuthorizedSuperAdminCount();
    res.json({
      needsBootstrap: !envCfg.configured && adminCount === 0,
      envAdminConfigured: envCfg.configured,
      hasSuperAdmin: envCfg.configured || adminCount > 0,
      adminGmailOnly: true,
      supabaseConfigured: true,
    });
  } catch (err) {
    handleRouteError(res, err, 'Unable to check initialization status.');
  }
});

// One-time atomic first-run Super Admin setup
authRouter.post('/auth/bootstrap', async (req, res) => {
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
  if (!(await isAllowedAdminEmailAsync(cleanEmail))) {
    await logActivity({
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
    await ensureSupabaseSeeded();
    const sb = getSupabase();

    const [existingAdmins, allowedEmails] = await Promise.all([
      getAuthorizedSuperAdmins(),
      getAllowedAdminEmailsAsync(),
    ]);
    const hasAuthorized = existingAdmins.some(
      (row) =>
        Number(row.is_active) === 1 &&
        Boolean(row.email) &&
        allowedEmails.includes(normalizeEmail(String(row.email))) &&
        String(row.password_hash || '').startsWith('scrypt:')
    );

    if (hasAuthorized) {
      res.status(409).json({
        error: 'Super Admin account has already been initialized. Please sign in with your authorized Gmail.',
      });
      return;
    }

    const { data: roleRow } = await sb
      .from('roles')
      .select('id')
      .eq('code', 'SUPER_ADMIN')
      .single();

    const nowIso = new Date().toISOString();
    for (const legacy of existingAdmins) {
      const legacyEmail = legacy.email ? normalizeEmail(legacy.email) : '';
      if (Number(legacy.is_active) === 1 && !allowedEmails.includes(legacyEmail)) {
        await sb.from('users').update({ is_active: 0, updated_at: nowIso }).eq('id', legacy.id);
        await sb.from('sessions').delete().eq('user_id', legacy.id);
      }
    }

    const passwordHash = hashPassword(cleanPass);
    const { data: existingTarget } = await sb
      .from('users')
      .select('id')
      .or(`username.ilike.${cleanEmail},email.ilike.${cleanEmail}`)
      .limit(1)
      .maybeSingle();

    let userId: number;
    if (existingTarget) {
      userId = Number(existingTarget.id);
      const { error: updErr } = await sb
        .from('users')
        .update({
          username: cleanEmail,
          email: cleanEmail,
          full_name: cleanName,
          password_hash: passwordHash,
          role_id: Number(roleRow!.id),
          is_active: 1,
          must_change_password: 0,
          updated_at: nowIso,
        })
        .eq('id', userId);
      if (updErr) throw new SupabaseQueryError(updErr.message, updErr.code);
    } else {
      const { data: insertedUser, error: insErr } = await sb
        .from('users')
        .insert({
          username: cleanEmail,
          email: cleanEmail,
          full_name: cleanName,
          password_hash: passwordHash,
          role_id: Number(roleRow!.id),
          is_active: 1,
          must_change_password: 0,
        })
        .select('id')
        .single();
      if (insErr || !insertedUser) throw new SupabaseQueryError(insErr?.message || 'Insert failed', insErr?.code);
      userId = Number(insertedUser.id);
    }

    const session = await createSession(userId, ip, ua);
    await logActivity({
      actorUserId: userId,
      actorUsername: cleanEmail,
      actorRole: 'SUPER_ADMIN',
      action: 'BOOTSTRAP_ADMIN',
      entityType: 'user',
      entityId: userId,
      summary: `Authorized Super Admin Gmail (${cleanEmail}) activated.`,
      ipAddress: ip,
    });

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        userId,
        username: cleanEmail,
        fullName: cleanName,
        email: cleanEmail,
        role: 'SUPER_ADMIN' as RoleCode,
        mustChangePassword: false,
        teacherId: null,
        studentId: null,
      },
    });
  } catch (err) {
    handleRouteError(res, err, 'Unable to initialize Super Admin account.');
  }
});

// Login endpoint
authRouter.post('/auth/login', async (req, res) => {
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
    await ensureSupabaseSeeded();
    const sb = getSupabase();
    const envCfg = getEnvAdminConfig();
    const normalizedInput = normalizeEmail(cleanUser);

    // STRICT GMAIL-ONLY ADMIN PORTAL
    if (targetRole === 'SUPER_ADMIN') {
      if (!(await isAllowedAdminEmailAsync(normalizedInput))) {
        recordLoginFailure(ip, normalizedInput);
        await logActivity({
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

      if (envCfg.configured && normalizedInput === envCfg.email) {
        if (!safeStringEqual(cleanPass, envCfg.password)) {
          recordLoginFailure(ip, normalizedInput);
          await logActivity({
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

        const { data: roleRow } = await sb
          .from('roles')
          .select('id')
          .eq('code', 'SUPER_ADMIN')
          .single();

        let { data: adminRow } = await sb
          .from('users')
          .select('id, username, full_name, email')
          .or(`email.ilike.${envCfg.email},username.ilike.${envCfg.email}`)
          .limit(1)
          .maybeSingle();

        const nowIso = new Date().toISOString();
        if (!adminRow) {
          const { data: ins, error: insErr } = await sb
            .from('users')
            .insert({
              username: envCfg.email,
              email: envCfg.email,
              full_name: 'KGN Academy Super Admin',
              password_hash: hashPassword(envCfg.password),
              role_id: Number(roleRow!.id),
              is_active: 1,
              must_change_password: 0,
            })
            .select('id, username, full_name, email')
            .single();
          if (insErr || !ins) throw new SupabaseQueryError(insErr?.message || 'Insert failed', insErr?.code);
          adminRow = ins;
        } else {
          await sb
            .from('users')
            .update({
              email: envCfg.email,
              last_login_at: nowIso,
              is_active: 1,
              updated_at: nowIso,
            })
            .eq('id', Number(adminRow.id));
          adminRow.email = envCfg.email;
        }

        clearLoginFailures(ip, normalizedInput);
        const adminId = Number(adminRow.id);
        const session = await createSession(adminId, ip, ua);
        await logActivity({
          actorUserId: adminId,
          actorUsername: envCfg.email,
          actorRole: 'SUPER_ADMIN',
          action: 'LOGIN_SUCCESS',
          entityType: 'auth',
          entityId: adminId,
          summary: `Super Admin ${envCfg.email} signed in.`,
          ipAddress: ip,
        });

        res.json({
          token: session.token,
          expiresAt: session.expiresAt,
          user: {
            userId: adminId,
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

      const { data: roleRow } = await sb
        .from('roles')
        .select('id')
        .eq('code', 'SUPER_ADMIN')
        .single();

      const { data: adminUser } = await sb
        .from('users')
        .select('id, username, full_name, email, password_hash, is_active, must_change_password')
        .eq('role_id', Number(roleRow!.id))
        .or(`email.ilike.${normalizedInput},username.ilike.${normalizedInput}`)
        .limit(1)
        .maybeSingle();

      if (
        !adminUser ||
        !(await isAllowedAdminEmailAsync(adminUser.email as string | null)) ||
        !verifyPassword(cleanPass, String(adminUser.password_hash || ''))
      ) {
        recordLoginFailure(ip, normalizedInput);
        await logActivity({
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
      const adminId = Number(adminUser.id);
      await sb
        .from('users')
        .update({ last_login_at: nowIso, updated_at: nowIso })
        .eq('id', adminId);

      const session = await createSession(adminId, ip, ua);
      await logActivity({
        actorUserId: adminId,
        actorUsername: String(adminUser.email || adminUser.username),
        actorRole: 'SUPER_ADMIN',
        action: 'LOGIN_SUCCESS',
        entityType: 'auth',
        entityId: adminId,
        summary: `${adminUser.full_name} (${adminUser.email}) signed in as Super Admin.`,
        ipAddress: ip,
      });

      res.json({
        token: session.token,
        expiresAt: session.expiresAt,
        user: {
          userId: adminId,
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
    const { data: row } = await sb
      .from('users')
      .select('id, username, full_name, email, password_hash, is_active, must_change_password, role_id')
      .ilike('username', cleanUser)
      .limit(1)
      .maybeSingle();

    let roleCode: RoleCode | null = null;
    if (row) {
      const { data: roleObj } = await sb
        .from('roles')
        .select('code')
        .eq('id', Number(row.role_id))
        .maybeSingle();
      roleCode = (roleObj?.code as RoleCode) || null;
    }

    if (roleCode === 'SUPER_ADMIN') {
      recordLoginFailure(ip, cleanUser);
      res.status(401).json({
        error: 'Admin accounts must sign in through the separate Admin Gmail portal.',
      });
      return;
    }

    if (!row || !roleCode || !verifyPassword(cleanPass, String(row.password_hash || ''))) {
      recordLoginFailure(ip, cleanUser);
      await logActivity({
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

    if (targetRole && roleCode !== targetRole) {
      recordLoginFailure(ip, cleanUser);
      res.status(401).json({
        error:
          roleCode === 'TEACHER'
            ? 'Please use the separate Teacher Login portal.'
            : 'Please use the separate Student Login portal.',
      });
      return;
    }

    if (!row.is_active) {
      res.status(403).json({
        error: 'This account has been deactivated. Contact KGN Academy administration.',
      });
      return;
    }

    const userId = Number(row.id);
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
          res.status(403).json({ error: 'This teacher account is no longer active.' });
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
        if (stRow.status === 'INACTIVE') {
          res.status(403).json({ error: 'This student account is currently deactivated.' });
          return;
        }
      }
    }

    clearLoginFailures(ip, cleanUser);
    const nowIso = new Date().toISOString();
    await sb.from('users').update({ last_login_at: nowIso, updated_at: nowIso }).eq('id', userId);

    const session = await createSession(userId, ip, ua);
    await logActivity({
      actorUserId: userId,
      actorUsername: String(row.username),
      actorRole: roleCode,
      action: 'LOGIN_SUCCESS',
      entityType: 'auth',
      entityId: userId,
      summary: `${row.full_name} (${roleCode}) signed in.`,
      ipAddress: ip,
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        userId,
        username: row.username,
        fullName: row.full_name,
        email: row.email,
        role: roleCode,
        mustChangePassword: Boolean(row.must_change_password),
        teacherId,
        studentId,
      },
    });
  } catch (err) {
    handleRouteError(res, err, 'Sign-in failed. Please try again.');
  }
});

authRouter.post('/auth/logout', requireAuth, async (req: AuthedRequest, res) => {
  try {
    if (req.auth) {
      await revokeSessionByHash(req.auth.sessionTokenHash);
      await logActivity({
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
    handleRouteError(res, err, 'Logout failed.');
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

authRouter.post('/auth/change-password', requireAuth, async (req: AuthedRequest, res) => {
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
      error:
        'This Super Admin password is set via environment variables (ADMIN_PASSWORD). Update it in your server secrets.',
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
    const sb = getSupabase();
    const { data: userRow } = await sb
      .from('users')
      .select('password_hash')
      .eq('id', auth.userId)
      .maybeSingle();

    if (!userRow || !verifyPassword(cur, String(userRow.password_hash || ''))) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const newHash = hashPassword(next);
    await sb
      .from('users')
      .update({
        password_hash: newHash,
        must_change_password: 0,
        updated_at: new Date().toISOString(),
      })
      .eq('id', auth.userId);

    await revokeUserSessions(auth.userId, auth.sessionTokenHash);

    await logActivity({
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
    handleRouteError(res, err, 'Unable to update password.');
  }
});

// PROTECTED: View authorized Admin Gmail accounts & activation status
authRouter.get(
  '/admin/admin-accounts',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  async (req: AuthedRequest, res) => {
    try {
      const baseEmails = getAllowedAdminEmails();
      const allowedEmails = await getAllowedAdminEmailsAsync();
      const envCfg = getEnvAdminConfig();
      const currentEmail = normalizeEmail(req.auth?.email || req.auth?.username || '');
      const dbRows = await getAuthorizedSuperAdmins();

      const byEmail = new Map<string, (typeof dbRows)[number]>();
      for (const row of dbRows) {
        const key = normalizeEmail(row.email || row.username);
        if (allowedEmails.includes(key)) {
          byEmail.set(key, row);
        }
      }

      const activeCount = allowedEmails.filter((email) => {
        const record = byEmail.get(email);
        const managedByEnv = envCfg.configured && envCfg.email === email;
        return (
          managedByEnv ||
          Boolean(
            record && String(record.password_hash || '').startsWith('scrypt:') && record.is_active
          )
        );
      }).length;

      const accounts = allowedEmails.map((email) => {
        const record = byEmail.get(email);
        const managedByEnv = envCfg.configured && envCfg.email === email;
        const isDefault = baseEmails.includes(email);
        const hasPassword =
          managedByEnv ||
          Boolean(
            record && String(record.password_hash || '').startsWith('scrypt:') && record.is_active
          );
        const isCurrentUser = currentEmail === email;
        return {
          email,
          fullName: record?.full_name || 'Authorized Administrator',
          hasPassword,
          managedByEnv,
          isDefault,
          isCurrentUser,
          canRemove: !isCurrentUser && !managedByEnv && (!hasPassword || activeCount > 1),
          lastLoginAt: record?.last_login_at || null,
        };
      });

      res.json({ accounts });
    } catch (err) {
      handleRouteError(res, err, 'Unable to load authorized Admin Gmail accounts.');
    }
  }
);

// PROTECTED: Add a new Admin Gmail account (so two or more people can be Admin)
authRouter.post(
  '/admin/admin-accounts',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { email, fullName, password } = req.body ?? {};
    const cleanEmail = typeof email === 'string' ? normalizeEmail(email) : '';
    const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
    const cleanPass = typeof password === 'string' ? password : '';

    if (!cleanEmail || !isValidGmail(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid @gmail.com address.' });
      return;
    }
    if (cleanName.length < 2 || cleanName.length > 100) {
      res.status(400).json({ error: 'Administrator full name must be between 2 and 100 characters.' });
      return;
    }
    const passErr = validatePasswordStrength(cleanPass);
    if (passErr) {
      res.status(400).json({ error: passErr });
      return;
    }

    try {
      const sb = getSupabase();
      const { data: roleRow } = await sb
        .from('roles')
        .select('id')
        .eq('code', 'SUPER_ADMIN')
        .single();

      const { data: existing } = await sb
        .from('users')
        .select('id, role_id, is_active, password_hash')
        .or(`email.ilike.${cleanEmail},username.ilike.${cleanEmail}`)
        .limit(1)
        .maybeSingle();

      const nowIso = new Date().toISOString();
      const passwordHash = hashPassword(cleanPass);
      let targetUserId: number;

      if (existing) {
        const { data: existingRole } = await sb
          .from('roles')
          .select('code')
          .eq('id', Number(existing.role_id))
          .maybeSingle();
        if (existingRole?.code !== 'SUPER_ADMIN') {
          res.status(409).json({
            error: 'This email or username is already assigned to a Teacher or Student account.',
          });
          return;
        }
        const alreadyAllowed = await isAllowedAdminEmailAsync(cleanEmail);
        if (
          alreadyAllowed &&
          Number(existing.is_active) === 1 &&
          String(existing.password_hash || '').startsWith('scrypt:')
        ) {
          res.status(409).json({
            error: 'This Admin Gmail account is already active. Use Reset Password to change its password.',
          });
          return;
        }
        targetUserId = Number(existing.id);
        const { error: updErr } = await sb
          .from('users')
          .update({
            username: cleanEmail,
            email: cleanEmail,
            full_name: cleanName,
            password_hash: passwordHash,
            is_active: 1,
            must_change_password: 0,
            updated_at: nowIso,
          })
          .eq('id', targetUserId);
        if (updErr) throw new SupabaseQueryError(updErr.message, updErr.code);
        await revokeUserSessions(targetUserId);
      } else {
        const { data: inserted, error: insErr } = await sb
          .from('users')
          .insert({
            username: cleanEmail,
            email: cleanEmail,
            full_name: cleanName,
            password_hash: passwordHash,
            role_id: Number(roleRow!.id),
            is_active: 1,
            must_change_password: 0,
          })
          .select('id')
          .single();
        if (insErr || !inserted) {
          throw new SupabaseQueryError(insErr?.message || 'Insert failed', insErr?.code);
        }
        targetUserId = Number(inserted.id);
      }

      if (!isAllowedAdminEmail(cleanEmail)) {
        const extra = await getExtraAllowedAdminEmails();
        if (!extra.includes(cleanEmail)) {
          await saveExtraAllowedAdminEmails([...extra, cleanEmail]);
        }
      }

      await logActivity({
        actorUserId: auth.userId,
        actorUsername: auth.email || auth.username,
        actorRole: 'SUPER_ADMIN',
        action: 'CREATE_ADMIN_ACCOUNT',
        entityType: 'user',
        entityId: targetUserId,
        summary: `Added Admin Gmail account ${cleanName} (${cleanEmail}).`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        ok: true,
        message: `Admin account created for ${cleanEmail}. They can now sign in on the Admin portal.`,
        account: {
          email: cleanEmail,
          fullName: cleanName,
          hasPassword: true,
          managedByEnv: false,
          isDefault: isAllowedAdminEmail(cleanEmail),
          isCurrentUser: false,
          canRemove: true,
          lastLoginAt: null,
        },
      });
    } catch (err) {
      handleRouteError(res, err, 'Unable to add Admin Gmail account.');
    }
  }
);

// PROTECTED: Deactivate / remove another Admin Gmail account
authRouter.delete(
  '/admin/admin-accounts/:email',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rawParam = Array.isArray(req.params.email) ? req.params.email[0] : req.params.email;
    const cleanEmail = normalizeEmail(decodeURIComponent(String(rawParam || '')));
    const currentEmail = normalizeEmail(auth.email || auth.username || '');

    if (!cleanEmail || !isValidGmail(cleanEmail)) {
      res.status(400).json({ error: 'Invalid Admin Gmail address.' });
      return;
    }
    if (cleanEmail === currentEmail) {
      res.status(400).json({ error: 'You cannot remove your own currently signed-in Admin account.' });
      return;
    }

    const envCfg = getEnvAdminConfig();
    if (envCfg.configured && envCfg.email === cleanEmail) {
      res.status(400).json({ error: 'Primary Admin managed by server secrets cannot be removed.' });
      return;
    }

    try {
      const sb = getSupabase();
      const [dbRows, allowedEmails] = await Promise.all([
        getAuthorizedSuperAdmins(),
        getAllowedAdminEmailsAsync(),
      ]);

      const activeRemaining = dbRows.filter((row) => {
        const em = normalizeEmail(row.email || row.username);
        return (
          em !== cleanEmail &&
          Number(row.is_active) === 1 &&
          allowedEmails.includes(em) &&
          String(row.password_hash || '').startsWith('scrypt:')
        );
      }).length;

      const targetRow = dbRows.find((r) => normalizeEmail(r.email || r.username) === cleanEmail);
      const targetIsActive =
        Boolean(targetRow) &&
        Number(targetRow?.is_active) === 1 &&
        String(targetRow?.password_hash || '').startsWith('scrypt:');

      if (targetIsActive && activeRemaining < 1 && !envCfg.configured) {
        res.status(400).json({ error: 'At least one active Admin account must remain.' });
        return;
      }

      if (targetRow) {
        await sb
          .from('users')
          .update({ is_active: 0, updated_at: new Date().toISOString() })
          .eq('id', Number(targetRow.id));
        await revokeUserSessions(Number(targetRow.id));
      }

      if (!isAllowedAdminEmail(cleanEmail)) {
        const extra = await getExtraAllowedAdminEmails();
        await saveExtraAllowedAdminEmails(extra.filter((e) => e !== cleanEmail));
      }

      await logActivity({
        actorUserId: auth.userId,
        actorUsername: auth.email || auth.username,
        actorRole: 'SUPER_ADMIN',
        action: 'REMOVE_ADMIN_ACCOUNT',
        entityType: 'user',
        entityId: targetRow ? Number(targetRow.id) : null,
        summary: `Removed Admin access for ${cleanEmail}.`,
        ipAddress: getClientIp(req),
      });

      res.json({
        ok: true,
        message: `Admin access removed for ${cleanEmail}.`,
      });
    } catch (err) {
      handleRouteError(res, err, 'Unable to remove Admin account.');
    }
  }
);

// PROTECTED: Set or reset password for an authorized Admin Gmail account
authRouter.post(
  '/admin/admin-accounts/set-password',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { email, fullName, newPassword } = req.body ?? {};
    const cleanEmail = typeof email === 'string' ? normalizeEmail(email) : '';
    const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
    const cleanPass = typeof newPassword === 'string' ? newPassword : '';

    if (!(await isAllowedAdminEmailAsync(cleanEmail))) {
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
      const sb = getSupabase();
      const { data: roleRow } = await sb
        .from('roles')
        .select('id')
        .eq('code', 'SUPER_ADMIN')
        .single();
      const { data: existing } = await sb
        .from('users')
        .select('id, full_name, role_id')
        .or(`email.ilike.${cleanEmail},username.ilike.${cleanEmail}`)
        .limit(1)
        .maybeSingle();

      const nowIso = new Date().toISOString();
      const passwordHash = hashPassword(cleanPass);
      let targetUserId: number;

      if (existing) {
        const { data: existingRole } = await sb
          .from('roles')
          .select('code')
          .eq('id', Number(existing.role_id))
          .maybeSingle();
        if (existingRole?.code !== 'SUPER_ADMIN') {
          res.status(409).json({
            error: 'This email is already assigned to a non-admin account.',
          });
          return;
        }
        targetUserId = Number(existing.id);
        await sb
          .from('users')
          .update({
            username: cleanEmail,
            email: cleanEmail,
            full_name: cleanName || existing.full_name,
            password_hash: passwordHash,
            is_active: 1,
            must_change_password: 0,
            updated_at: nowIso,
          })
          .eq('id', targetUserId);
      } else {
        const displayName = cleanName || 'KGN Academy Administrator';
        const { data: inserted, error: insErr } = await sb
          .from('users')
          .insert({
            username: cleanEmail,
            email: cleanEmail,
            full_name: displayName,
            password_hash: passwordHash,
            role_id: Number(roleRow!.id),
            is_active: 1,
            must_change_password: 0,
          })
          .select('id')
          .single();
        if (insErr || !inserted) throw new SupabaseQueryError(insErr?.message || 'Insert failed', insErr?.code);
        targetUserId = Number(inserted.id);
      }

      if (targetUserId === auth.userId) {
        await revokeUserSessions(targetUserId, auth.sessionTokenHash);
      } else {
        await revokeUserSessions(targetUserId);
      }

      await logActivity({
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
    } catch (err) {
      handleRouteError(res, err, 'Unable to save password for this Admin Gmail.');
    }
  }
);

// PROTECTED Student photograph retrieval
authRouter.get('/media/students/:studentId', requireAuth, async (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const studentId = Number(req.params.studentId);
  if (!Number.isInteger(studentId) || studentId <= 0) {
    res.status(400).json({ error: 'Invalid student ID.' });
    return;
  }

  try {
    const sb = getSupabase();
    if (auth.role === 'STUDENT' && auth.studentId !== studentId) {
      res.status(403).json({ error: 'You are not authorized to view another student’s photograph.' });
      return;
    }

    if (auth.role === 'TEACHER') {
      if (!auth.teacherId) {
        res.status(403).json({ error: 'Teacher record not linked.' });
        return;
      }
      const { data: taRows } = await sb
        .from('teacher_assignments')
        .select('class_id, section_id, academic_session_id')
        .eq('teacher_id', auth.teacherId)
        .eq('is_active', 1);

      const { data: enrRows } = await sb
        .from('student_enrollments')
        .select('class_id, section_id, academic_session_id')
        .eq('student_id', studentId);

      const allowed = (taRows ?? []).some((ta) =>
        (enrRows ?? []).some(
          (se) =>
            Number(se.class_id) === Number(ta.class_id) &&
            Number(se.academic_session_id) === Number(ta.academic_session_id) &&
            (ta.section_id === null || Number(ta.section_id) === Number(se.section_id))
        )
      );

      if (!allowed) {
        res.status(403).json({
          error: 'You can only view photographs of students in your assigned classes.',
        });
        return;
      }
    }

    const { data: photo } = await sb
      .from('student_photographs')
      .select('storage_filename, mime_type')
      .eq('student_id', studentId)
      .maybeSingle();

    if (!photo) {
      res.status(404).json({ error: 'No photograph available.' });
      return;
    }

    const asset = await getMediaAsset('students', String(photo.storage_filename));
    if (!asset) {
      res.status(404).json({ error: 'Photograph file not found.' });
      return;
    }

    res.setHeader('Content-Type', String(photo.mime_type || asset.mimeType));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(asset.buffer);
  } catch (err) {
    handleRouteError(res, err, 'Failed to retrieve photograph.');
  }
});

// PROTECTED Teacher photograph retrieval
authRouter.get('/media/teachers/:teacherId', requireAuth, async (req: AuthedRequest, res) => {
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
    const sb = getSupabase();
    const { data: row } = await sb
      .from('teachers')
      .select('photo_filename, photo_mime_type')
      .eq('id', teacherId)
      .maybeSingle();

    if (!row?.photo_filename) {
      res.status(404).json({ error: 'No photograph available.' });
      return;
    }

    const asset = await getMediaAsset('teachers', String(row.photo_filename));
    if (!asset) {
      res.status(404).json({ error: 'Photograph file not found.' });
      return;
    }

    res.setHeader('Content-Type', String(row.photo_mime_type || asset.mimeType || 'image/jpeg'));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(asset.buffer);
  } catch (err) {
    handleRouteError(res, err, 'Failed to retrieve photograph.');
  }
});

// PROTECTED Principal signature retrieval
authRouter.get('/media/principal-signature', requireAuth, async (_req: AuthedRequest, res) => {
  try {
    const sb = getSupabase();
    const { data: row } = await sb
      .from('principal_signature')
      .select('storage_filename, mime_type')
      .eq('is_active', 1)
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!row) {
      res.status(404).json({ error: 'No Principal signature uploaded.' });
      return;
    }

    const asset = await getMediaAsset('signatures', String(row.storage_filename));
    if (!asset) {
      res.status(404).json({ error: 'Signature file not found.' });
      return;
    }

    res.setHeader('Content-Type', String(row.mime_type || asset.mimeType));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(asset.buffer);
  } catch (err) {
    handleRouteError(res, err, 'Failed to retrieve signature.');
  }
});
