import { Router } from 'express';
import {
  computeNextSessionInfo,
  getCalendarAcademicSession,
  getDb,
  logActivity,
  runTransaction,
  seedSessionDefaults,
  syncAutoAdvanceSession,
} from '../db.ts';
import {
  csvEscape,
  getClientIp,
  hashPassword,
  requireAuth,
  requireRole,
  revokeUserSessions,
  validatePasswordStrength,
  validateUsername,
} from '../security.ts';
import type { AuthedRequest } from '../security.ts';
import { deleteMediaFile, saveBase64Image } from '../media.ts';

export const adminPeopleRouter = Router();
adminPeopleRouter.use(requireAuth, requireRole('SUPER_ADMIN'));

function nextCode(prefix: string, table: 'students' | 'teachers', column: string): string {
  const db = getDb();
  const row = db
    .prepare(`SELECT MAX(id) AS maxId FROM ${table}`)
    .get() as { maxId: number | null };
  const n = (row.maxId ?? 0) + 1;
  let candidate = `${prefix}-${String(n).padStart(4, '0')}`;
  let offset = 1;
  while (db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ?`).get(candidate)) {
    candidate = `${prefix}-${String(n + offset).padStart(4, '0')}`;
    offset += 1;
  }
  return candidate;
}

function getCurrentSessionId(): number | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT id FROM academic_sessions ORDER BY is_current DESC, id DESC LIMIT 1`)
    .get() as { id: number } | undefined;
  return row ? row.id : null;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const cleaned = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r') {
        if (cleaned[i + 1] === '\n') i += 1;
        row.push(field.trim());
        if (row.some((cell) => cell.length > 0)) rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field.trim());
        if (row.some((cell) => cell.length > 0)) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

// ---------------------------------------------------------------------------
// DASHBOARD STATISTICS (All actual DB records)
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/dashboard', (_req, res) => {
  try {
    const db = getDb();
    const totalStudents = (db.prepare(`SELECT COUNT(*) AS c FROM students`).get() as { c: number }).c;
    const activeStudents = (
      db.prepare(`SELECT COUNT(*) AS c FROM students WHERE status = 'ACTIVE'`).get() as { c: number }
    ).c;
    const inactiveStudents = (
      db.prepare(`SELECT COUNT(*) AS c FROM students WHERE status != 'ACTIVE'`).get() as { c: number }
    ).c;
    const totalTeachers = (
      db.prepare(`SELECT COUNT(*) AS c FROM teachers WHERE status != 'REMOVED'`).get() as { c: number }
    ).c;
    const activeTeachers = (
      db.prepare(`SELECT COUNT(*) AS c FROM teachers WHERE status = 'ACTIVE'`).get() as { c: number }
    ).c;
    const totalClasses = (
      db.prepare(`SELECT COUNT(*) AS c FROM classes WHERE is_active = 1`).get() as { c: number }
    ).c;
    const totalSubjects = (
      db.prepare(`SELECT COUNT(*) AS c FROM subjects WHERE is_archived = 0`).get() as { c: number }
    ).c;
    const totalSessions = (
      db.prepare(`SELECT COUNT(*) AS c FROM academic_sessions`).get() as { c: number }
    ).c;
    const totalExams = (
      db.prepare(`SELECT COUNT(*) AS c FROM examinations`).get() as { c: number }
    ).c;
    const halfYearlyExams = (
      db.prepare(`SELECT COUNT(*) AS c FROM examinations WHERE exam_type = 'HALF_YEARLY'`).get() as {
        c: number;
      }
    ).c;
    const secondExams = (
      db.prepare(`SELECT COUNT(*) AS c FROM examinations WHERE exam_type = 'SECOND_EXAM'`).get() as {
        c: number;
      }
    ).c;
    const annualExams = (
      db.prepare(`SELECT COUNT(*) AS c FROM examinations WHERE exam_type = 'ANNUAL'`).get() as {
        c: number;
      }
    ).c;
    const resultsPublished = (
      db.prepare(`SELECT COUNT(*) AS c FROM results WHERE status = 'PUBLISHED'`).get() as { c: number }
    ).c;
    const marksPendingApproval = (
      db.prepare(`SELECT COUNT(*) AS c FROM marks WHERE status = 'SUBMITTED'`).get() as { c: number }
    ).c;
    const marksDraft = (
      db.prepare(`SELECT COUNT(*) AS c FROM marks WHERE status = 'DRAFT'`).get() as { c: number }
    ).c;
    const marksApprovedUnpublished = (
      db.prepare(`SELECT COUNT(*) AS c FROM marks WHERE status = 'APPROVED'`).get() as { c: number }
    ).c;
    const resultsPendingPublish = (
      db.prepare(`SELECT COUNT(*) AS c FROM results WHERE status = 'APPROVED'`).get() as { c: number }
    ).c;
    const hasPrincipalSignature = Boolean(
      db.prepare(`SELECT 1 FROM principal_signature WHERE is_active = 1 LIMIT 1`).get()
    );

    const currentSession = db
      .prepare(`SELECT id, name, is_current, is_locked FROM academic_sessions WHERE is_current = 1 LIMIT 1`)
      .get() as { id: number; name: string; is_current: number; is_locked: number } | undefined;

    const classBreakdown = db
      .prepare(
        `SELECT c.id, c.name,
                COUNT(CASE WHEN st.status = 'ACTIVE' THEN 1 END) AS active_count,
                COUNT(st.id) AS total_count
         FROM classes c
         LEFT JOIN students st ON st.current_class_id = c.id
         WHERE c.is_active = 1
         GROUP BY c.id, c.name
         ORDER BY c.numeric_order ASC, c.name ASC`
      )
      .all();

    const examSummary = db
      .prepare(
        `SELECT e.id, e.name, e.exam_type, e.status, acs.name AS session_name,
                (SELECT COUNT(*) FROM marks m WHERE m.examination_id = e.id AND m.status = 'DRAFT') AS draft_marks,
                (SELECT COUNT(*) FROM marks m WHERE m.examination_id = e.id AND m.status = 'SUBMITTED') AS submitted_marks,
                (SELECT COUNT(*) FROM marks m WHERE m.examination_id = e.id AND m.status = 'APPROVED') AS approved_marks,
                (SELECT COUNT(*) FROM results r WHERE r.examination_id = e.id AND r.status = 'PUBLISHED') AS published_results
         FROM examinations e
         JOIN academic_sessions acs ON acs.id = e.academic_session_id
         ORDER BY e.id DESC
         LIMIT 8`
      )
      .all();

    const recentActivities = db
      .prepare(
        `SELECT id, actor_username, actor_role, action, entity_type, summary, created_at
         FROM activity_logs
         ORDER BY id DESC
         LIMIT 12`
      )
      .all();

    res.json({
      stats: {
        totalStudents,
        activeStudents,
        inactiveStudents,
        totalTeachers,
        activeTeachers,
        totalClasses,
        totalSubjects,
        totalSessions,
        totalExams,
        halfYearlyExams,
        secondExams,
        annualExams,
        resultsPublished,
        resultsPendingApproval: marksPendingApproval,
        resultsPendingPublish,
        marksDraft,
        marksApprovedUnpublished,
        hasPrincipalSignature,
      },
      currentSession: currentSession || null,
      classBreakdown,
      examSummary,
      recentActivities,
    });
  } catch (err) {
    console.error('Dashboard stats error:', err);
    res.status(500).json({ error: 'Unable to load dashboard statistics.' });
  }
});

// ---------------------------------------------------------------------------
// ACADEMIC SESSIONS
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/sessions', (_req, res) => {
  try {
    const db = getDb();
    const syncResult = syncAutoAdvanceSession(db);
    if (syncResult.advanced && syncResult.createdName) {
      logActivity({
        actorUsername: 'system',
        actorRole: 'SYSTEM',
        action: 'AUTO_ADVANCE_SESSION',
        entityType: 'academic_session',
        summary: `Automatically created new academic session "${syncResult.createdName}" for the current calendar year.`,
      });
    }

    const rows = db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM student_enrollments se WHERE se.academic_session_id = s.id) AS enrollment_count,
                (SELECT COUNT(*) FROM examinations e WHERE e.academic_session_id = s.id) AS exam_count
         FROM academic_sessions s
         ORDER BY s.is_current DESC, s.name DESC`
      )
      .all() as Array<{ id: number; name: string; is_current: number }>;

    const settingRow = db
      .prepare(`SELECT value FROM school_settings WHERE key = 'auto_advance_session'`)
      .get() as { value: string } | undefined;
    const autoAdvance = settingRow?.value !== '0';

    const sortedByNameDesc = [...rows].sort((a, b) => b.name.localeCompare(a.name));
    const latestName = sortedByNameDesc[0]?.name ?? null;

    res.json({
      sessions: rows,
      autoAdvance,
      detectedCalendarSession: getCalendarAcademicSession(),
      suggestedNextSession: computeNextSessionInfo(latestName),
      justAutoAdvanced: syncResult.advanced ? syncResult.createdName : null,
    });
  } catch (err) {
    console.error('Sessions fetch error:', err);
    res.status(500).json({ error: 'Failed to load academic sessions.' });
  }
});

adminPeopleRouter.put('/sessions/auto-advance', (req: AuthedRequest, res) => {
  const { enabled } = req.body ?? {};
  const isEnabled = Boolean(enabled);
  try {
    const db = getDb();
    db.prepare(
      `INSERT INTO school_settings (key, value, updated_at)
       VALUES ('auto_advance_session', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    ).run(isEnabled ? '1' : '0');

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_AUTO_SESSION',
      entityType: 'school_settings',
      summary: `${isEnabled ? 'Enabled' : 'Disabled'} automatic yearly academic session rollover.`,
      ipAddress: getClientIp(req),
    });

    res.json({ autoAdvance: isEnabled });
  } catch (err) {
    console.error('Auto-advance setting error:', err);
    res.status(500).json({ error: 'Failed to update automatic yearly session setting.' });
  }
});

adminPeopleRouter.post('/sessions/advance', (req: AuthedRequest, res) => {
  const {
    name,
    startDate,
    endDate,
    setCurrent = true,
    copyTeacherAssignments = true,
    createDefaultExams = true,
  } = req.body ?? {};

  try {
    const created = runTransaction((db) => {
      const existingRows = db
        .prepare(`SELECT id, name, is_current FROM academic_sessions ORDER BY name DESC`)
        .all() as Array<{ id: number; name: string; is_current: number }>;
      const prevCurrent = existingRows.find((r) => r.is_current === 1) || existingRows[0];
      const suggestion = computeNextSessionInfo(existingRows[0]?.name ?? null);

      const cleanName = typeof name === 'string' && name.trim() ? name.trim() : suggestion.name;
      if (cleanName.length < 4 || cleanName.length > 40) {
        throw new Error('INVALID_SESSION_NAME');
      }
      const cleanStart =
        typeof startDate === 'string' && startDate.trim() ? startDate.trim() : suggestion.startDate;
      const cleanEnd =
        typeof endDate === 'string' && endDate.trim() ? endDate.trim() : suggestion.endDate;

      const makeCurrent = Boolean(setCurrent) || existingRows.length === 0;
      if (makeCurrent) {
        db.prepare(`UPDATE academic_sessions SET is_current = 0`).run();
      }

      const info = db
        .prepare(
          `INSERT INTO academic_sessions (name, start_date, end_date, is_current, is_locked)
           VALUES (?, ?, ?, ?, 0)`
        )
        .run(cleanName, cleanStart, cleanEnd, makeCurrent ? 1 : 0);
      const newId = Number(info.lastInsertRowid);

      seedSessionDefaults(db, newId, {
        copyTeacherAssignmentsFromSessionId: copyTeacherAssignments ? (prevCurrent?.id ?? null) : null,
        createDefaultExams: Boolean(createDefaultExams),
      });

      return db.prepare(`SELECT * FROM academic_sessions WHERE id = ?`).get(newId) as {
        id: number;
        name: string;
      };
    });

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'ADVANCE_SESSION',
      entityType: 'academic_session',
      entityId: created.id,
      summary: `Advanced academic session to "${created.name}".`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ session: created });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'INVALID_SESSION_NAME') {
      res.status(400).json({ error: 'Session name must be between 4 and 40 characters (e.g., 2027-2028).' });
      return;
    }
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'An academic session with this name already exists.' });
      return;
    }
    console.error('Advance session error:', err);
    res.status(500).json({ error: 'Failed to create next-year academic session.' });
  }
});

adminPeopleRouter.post('/sessions', (req: AuthedRequest, res) => {
  const {
    name,
    startDate,
    endDate,
    isCurrent,
    copyTeacherAssignments = true,
    createDefaultExams = true,
  } = req.body ?? {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (cleanName.length < 4 || cleanName.length > 40) {
    res.status(400).json({ error: 'Academic session name is required (e.g., 2026-2027).' });
    return;
  }

  try {
    const created = runTransaction((db) => {
      const existingRows = db
        .prepare(`SELECT id, is_current FROM academic_sessions ORDER BY is_current DESC, id DESC`)
        .all() as Array<{ id: number; is_current: number }>;
      const prevCurrent = existingRows[0];
      const makeCurrent = Boolean(isCurrent) || existingRows.length === 0;
      if (makeCurrent) {
        db.prepare(`UPDATE academic_sessions SET is_current = 0`).run();
      }
      const info = db
        .prepare(
          `INSERT INTO academic_sessions (name, start_date, end_date, is_current, is_locked)
           VALUES (?, ?, ?, ?, 0)`
        )
        .run(
          cleanName,
          typeof startDate === 'string' && startDate.trim() ? startDate.trim() : null,
          typeof endDate === 'string' && endDate.trim() ? endDate.trim() : null,
          makeCurrent ? 1 : 0
        );
      const newId = Number(info.lastInsertRowid);
      seedSessionDefaults(db, newId, {
        copyTeacherAssignmentsFromSessionId: copyTeacherAssignments ? (prevCurrent?.id ?? null) : null,
        createDefaultExams: Boolean(createDefaultExams),
      });
      return db.prepare(`SELECT * FROM academic_sessions WHERE id = ?`).get(newId);
    });

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_SESSION',
      entityType: 'academic_session',
      entityId: (created as { id: number }).id,
      summary: `Created academic session "${cleanName}".`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ session: created });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'An academic session with this name already exists.' });
      return;
    }
    console.error('Session create error:', err);
    res.status(500).json({ error: 'Failed to create academic session.' });
  }
});

adminPeopleRouter.put('/sessions/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  const { name, startDate, endDate, isCurrent, isLocked } = req.body ?? {};
  if (name !== undefined) {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (trimmed.length < 4 || trimmed.length > 40) {
      res.status(400).json({ error: 'Session name must be between 4 and 40 characters (e.g., 2026-2027 or 2027).' });
      return;
    }
  }

  try {
    const updated = runTransaction((db) => {
      const existing = db.prepare(`SELECT * FROM academic_sessions WHERE id = ?`).get(id) as
        | { id: number; name: string; start_date: string | null; end_date: string | null; is_current: number; is_locked: number }
        | undefined;
      if (!existing) return null;

      if (isCurrent === true) {
        db.prepare(`UPDATE academic_sessions SET is_current = 0`).run();
      }
      db.prepare(
        `UPDATE academic_sessions
         SET name = ?, start_date = ?, end_date = ?, is_current = ?, is_locked = ?
         WHERE id = ?`
      ).run(
        typeof name === 'string' && name.trim() ? name.trim() : existing.name,
        startDate !== undefined ? (startDate ? String(startDate).trim() : null) : existing.start_date,
        endDate !== undefined ? (endDate ? String(endDate).trim() : null) : existing.end_date,
        isCurrent !== undefined ? (isCurrent ? 1 : 0) : existing.is_current,
        isLocked !== undefined ? (isLocked ? 1 : 0) : existing.is_locked,
        id
      );
      return db.prepare(`SELECT * FROM academic_sessions WHERE id = ?`).get(id);
    });

    if (!updated) {
      res.status(404).json({ error: 'Academic session not found.' });
      return;
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_SESSION',
      entityType: 'academic_session',
      entityId: id,
      summary: `Updated academic session "${(updated as { name: string }).name}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ session: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'Another academic session already has that name.' });
      return;
    }
    console.error('Session update error:', err);
    res.status(500).json({ error: 'Failed to update academic session.' });
  }
});

adminPeopleRouter.delete('/sessions/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  try {
    const deletedName = runTransaction((db) => {
      const total = (db.prepare(`SELECT COUNT(*) AS c FROM academic_sessions`).get() as { c: number }).c;
      if (total <= 1) throw new Error('LAST_SESSION');

      const existing = db
        .prepare(`SELECT id, name, is_current FROM academic_sessions WHERE id = ?`)
        .get(id) as { id: number; name: string; is_current: number } | undefined;
      if (!existing) return null;

      const enrolls = (
        db.prepare(`SELECT COUNT(*) AS c FROM student_enrollments WHERE academic_session_id = ?`).get(id) as { c: number }
      ).c;
      const marks = (
        db.prepare(`SELECT COUNT(*) AS c FROM marks WHERE academic_session_id = ?`).get(id) as { c: number }
      ).c;
      const results = (
        db.prepare(`SELECT COUNT(*) AS c FROM results WHERE academic_session_id = ?`).get(id) as { c: number }
      ).c;
      if (enrolls > 0 || marks > 0 || results > 0) {
        throw new Error('SESSION_HAS_RECORDS');
      }

      db.prepare(`DELETE FROM teacher_assignments WHERE academic_session_id = ?`).run(id);
      db.prepare(`DELETE FROM examinations WHERE academic_session_id = ?`).run(id);
      db.prepare(`DELETE FROM academic_sessions WHERE id = ?`).run(id);

      if (existing.is_current) {
        const nextRow = db
          .prepare(`SELECT id FROM academic_sessions ORDER BY name DESC LIMIT 1`)
          .get() as { id: number } | undefined;
        if (nextRow) {
          db.prepare(`UPDATE academic_sessions SET is_current = 1 WHERE id = ?`).run(nextRow.id);
        }
      }
      return existing.name;
    });

    if (!deletedName) {
      res.status(404).json({ error: 'Academic session not found.' });
      return;
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'DELETE_SESSION',
      entityType: 'academic_session',
      entityId: id,
      summary: `Deleted empty academic session "${deletedName}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, message: `Deleted session "${deletedName}".` });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'LAST_SESSION') {
      res.status(400).json({ error: 'Cannot delete the only remaining academic session. Edit it instead.' });
      return;
    }
    if (msg === 'SESSION_HAS_RECORDS') {
      res.status(409).json({
        error: 'This session has student enrollments, marks, or results. Lock it instead of deleting.',
      });
      return;
    }
    console.error('Delete session error:', err);
    res.status(500).json({ error: 'Failed to delete academic session.' });
  }
});

// ---------------------------------------------------------------------------
// CLASSES & SECTIONS
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/classes', (_req, res) => {
  try {
    const db = getDb();
    const classes = db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM students st WHERE st.current_class_id = c.id AND st.status = 'ACTIVE') AS active_student_count,
                (SELECT COUNT(*) FROM students st WHERE st.current_class_id = c.id) AS total_student_count,
                (SELECT COUNT(*) FROM class_subjects cs JOIN subjects s ON s.id = cs.subject_id WHERE cs.class_id = c.id AND s.is_archived = 0) AS subject_count
         FROM classes c
         ORDER BY c.numeric_order ASC, c.name ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const sections = db
      .prepare(`SELECT * FROM sections ORDER BY class_id ASC, name ASC`)
      .all() as Array<Record<string, unknown>>;

    const sectionsByClass = new Map<number, Array<Record<string, unknown>>>();
    for (const sec of sections) {
      const cid = Number(sec.class_id);
      const list = sectionsByClass.get(cid) ?? [];
      list.push(sec);
      sectionsByClass.set(cid, list);
    }

    const enriched = classes.map((c) => ({
      ...c,
      sections: sectionsByClass.get(Number(c.id)) ?? [],
    }));

    res.json({ classes: enriched });
  } catch (err) {
    console.error('Classes fetch error:', err);
    res.status(500).json({ error: 'Failed to load classes.' });
  }
});

adminPeopleRouter.post('/classes', (req: AuthedRequest, res) => {
  const { name, numericOrder, description, sections } = req.body ?? {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (cleanName.length < 1 || cleanName.length > 60) {
    res.status(400).json({ error: 'Class name is required (1–60 characters).' });
    return;
  }
  const order = Number.isFinite(Number(numericOrder)) ? Number(numericOrder) : 1;
  const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 250) : '';

  try {
    const createdId = runTransaction((db) => {
      const info = db
        .prepare(
          `INSERT INTO classes (name, numeric_order, description, is_active) VALUES (?, ?, ?, 1)`
        )
        .run(cleanName, order, cleanDesc);
      const classId = Number(info.lastInsertRowid);

      const secList: string[] = Array.isArray(sections)
        ? sections.map((s) => String(s).trim()).filter(Boolean)
        : [];
      const insertSec = db.prepare(
        `INSERT OR IGNORE INTO sections (class_id, name, is_active) VALUES (?, ?, 1)`
      );
      for (const secName of secList) {
        insertSec.run(classId, secName.slice(0, 20));
      }
      return classId;
    });

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_CLASS',
      entityType: 'class',
      entityId: createdId,
      summary: `Created class "${cleanName}".`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: createdId });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'A class with this name already exists.' });
      return;
    }
    console.error('Class create error:', err);
    res.status(500).json({ error: 'Failed to create class.' });
  }
});

adminPeopleRouter.put('/classes/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid class ID.' });
    return;
  }
  const { name, numericOrder, description, isActive } = req.body ?? {};
  try {
    const db = getDb();
    const existing = db.prepare(`SELECT * FROM classes WHERE id = ?`).get(id) as
      | { id: number; name: string; numeric_order: number; description: string; is_active: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Class not found.' });
      return;
    }
    db.prepare(
      `UPDATE classes SET name = ?, numeric_order = ?, description = ?, is_active = ? WHERE id = ?`
    ).run(
      typeof name === 'string' && name.trim() ? name.trim() : existing.name,
      numericOrder !== undefined && Number.isFinite(Number(numericOrder))
        ? Number(numericOrder)
        : existing.numeric_order,
      description !== undefined ? String(description).trim().slice(0, 250) : existing.description,
      isActive !== undefined ? (isActive ? 1 : 0) : existing.is_active,
      id
    );

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_CLASS',
      entityType: 'class',
      entityId: id,
      summary: `Updated class "${typeof name === 'string' && name.trim() ? name.trim() : existing.name}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'Another class already uses this name.' });
      return;
    }
    console.error('Class update error:', err);
    res.status(500).json({ error: 'Failed to update class.' });
  }
});

adminPeopleRouter.post('/classes/:classId/sections', (req: AuthedRequest, res) => {
  const classId = Number(req.params.classId);
  const { name } = req.body ?? {};
  const cleanName = typeof name === 'string' ? name.trim().slice(0, 20) : '';
  if (!Number.isInteger(classId) || classId <= 0 || !cleanName) {
    res.status(400).json({ error: 'Valid class ID and section name are required.' });
    return;
  }
  try {
    const db = getDb();
    const info = db
      .prepare(`INSERT INTO sections (class_id, name, is_active) VALUES (?, ?, 1)`)
      .run(classId, cleanName);

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_SECTION',
      entityType: 'section',
      entityId: Number(info.lastInsertRowid),
      summary: `Added section "${cleanName}" to class #${classId}.`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: Number(info.lastInsertRowid), class_id: classId, name: cleanName, is_active: 1 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'This section already exists in the selected class.' });
      return;
    }
    console.error('Section create error:', err);
    res.status(500).json({ error: 'Failed to add section.' });
  }
});

adminPeopleRouter.delete('/sections/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid section ID.' });
    return;
  }
  try {
    const db = getDb();
    const inUse = db
      .prepare(
        `SELECT (
           (SELECT COUNT(*) FROM students WHERE current_section_id = ?) +
           (SELECT COUNT(*) FROM student_enrollments WHERE section_id = ?) +
           (SELECT COUNT(*) FROM marks WHERE section_id = ?)
         ) AS c`
      )
      .get(id, id, id) as { c: number };

    if (inUse.c > 0) {
      db.prepare(`UPDATE sections SET is_active = 0 WHERE id = ?`).run(id);
      res.json({ ok: true, archived: true, message: 'Section has linked historical records and was deactivated instead of deleted.' });
      return;
    }

    db.prepare(`DELETE FROM sections WHERE id = ?`).run(id);
    res.json({ ok: true, archived: false });
  } catch (err) {
    console.error('Section delete error:', err);
    res.status(500).json({ error: 'Failed to remove section.' });
  }
});

// ---------------------------------------------------------------------------
// STUDENT MANAGEMENT
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/students', (req, res) => {
  try {
    const db = getDb();
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;

    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (search) {
      conditions.push(
        `(LOWER(st.full_name) LIKE ? OR LOWER(st.admission_number) LIKE ? OR LOWER(u.username) LIKE ? OR LOWER(st.student_code) LIKE ? OR LOWER(st.guardian_name) LIKE ? OR LOWER(st.mother_name) LIKE ? OR LOWER(st.guardian_phone) LIKE ? OR CAST(st.current_roll_number AS TEXT) LIKE ?)`
      );
      const pattern = `%${search}%`;
      params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }

    if (classId && Number.isInteger(classId)) {
      if (sessionId && Number.isInteger(sessionId)) {
        conditions.push(`se.class_id = ?`);
      } else {
        conditions.push(`st.current_class_id = ?`);
      }
      params.push(classId);
    }

    if (status && ['ACTIVE', 'INACTIVE', 'ALUMNI'].includes(status)) {
      conditions.push(`st.status = ?`);
      params.push(status);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    let rows: unknown[];
    if (sessionId && Number.isInteger(sessionId)) {
      rows = db
        .prepare(
          `SELECT
            st.id, st.student_code, st.user_id, st.full_name, st.admission_number,
            se.class_id AS current_class_id, se.section_id AS current_section_id,
            se.roll_number AS current_roll_number,
            c.name AS class_name, sec.name AS section_name,
            st.date_of_birth, st.gender, st.guardian_name, st.mother_name,
            st.guardian_phone, st.previous_school, st.admission_date, st.address,
            st.status, u.username, u.is_active AS account_active, u.last_login_at,
            CASE WHEN sp.id IS NOT NULL THEN 1 ELSE 0 END AS has_photo,
            sp.uploaded_at AS photo_updated_at,
            st.created_at
           FROM student_enrollments se
           JOIN students st ON st.id = se.student_id
           JOIN users u ON u.id = st.user_id
           LEFT JOIN classes c ON c.id = se.class_id
           LEFT JOIN sections sec ON sec.id = se.section_id
           LEFT JOIN student_photographs sp ON sp.student_id = st.id
           WHERE se.academic_session_id = ? ${conditions.length > 0 ? 'AND ' + conditions.join(' AND ') : ''}
           ORDER BY c.numeric_order ASC, sec.name ASC, se.roll_number ASC, st.full_name ASC`
        )
        .all(sessionId, ...params);
    } else {
      rows = db
        .prepare(
          `SELECT
            st.id, st.student_code, st.user_id, st.full_name, st.admission_number,
            st.current_class_id, st.current_section_id, st.current_roll_number,
            c.name AS class_name, sec.name AS section_name,
            st.date_of_birth, st.gender, st.guardian_name, st.mother_name,
            st.guardian_phone, st.previous_school, st.admission_date, st.address,
            st.status, u.username, u.is_active AS account_active, u.last_login_at,
            CASE WHEN sp.id IS NOT NULL THEN 1 ELSE 0 END AS has_photo,
            sp.uploaded_at AS photo_updated_at,
            st.created_at
           FROM students st
           JOIN users u ON u.id = st.user_id
           LEFT JOIN classes c ON c.id = st.current_class_id
           LEFT JOIN sections sec ON sec.id = st.current_section_id
           LEFT JOIN student_photographs sp ON sp.student_id = st.id
           ${whereClause}
           ORDER BY c.numeric_order ASC, sec.name ASC, st.current_roll_number ASC, st.full_name ASC`
        )
        .all(...params);
    }

    res.json({ students: rows });
  } catch (err) {
    console.error('Students fetch error:', err);
    res.status(500).json({ error: 'Failed to load students.' });
  }
});

adminPeopleRouter.get('/students/export/csv', (req, res) => {
  try {
    const db = getDb();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rows = db
      .prepare(
        `SELECT
          st.student_code, st.full_name, st.admission_number,
          c.name AS class_name, sec.name AS section_name, st.current_roll_number,
          st.date_of_birth, st.gender, st.guardian_name, st.guardian_phone,
          st.address, u.username, st.status
         FROM students st
         JOIN users u ON u.id = st.user_id
         LEFT JOIN classes c ON c.id = st.current_class_id
         LEFT JOIN sections sec ON sec.id = st.current_section_id
         ${classId && Number.isInteger(classId) ? 'WHERE st.current_class_id = ?' : ''}
         ORDER BY c.numeric_order ASC, sec.name ASC, st.current_roll_number ASC, st.full_name ASC`
      )
      .all(...(classId && Number.isInteger(classId) ? [classId] : [])) as Array<Record<string, unknown>>;

    const headers = [
      'Student ID',
      'Full Name',
      'Admission Number',
      'Class',
      'Section',
      'Roll Number',
      'Date of Birth',
      'Gender',
      'Parent/Guardian Name',
      'Parent Contact Number',
      'Address',
      'Username',
      'Status',
    ];

    const lines = [headers.map(csvEscape).join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.student_code,
          r.full_name,
          r.admission_number,
          r.class_name ?? '',
          r.section_name ?? '',
          r.current_roll_number ?? '',
          r.date_of_birth ?? '',
          r.gender ?? '',
          r.guardian_name ?? '',
          r.guardian_phone ?? '',
          r.address ?? '',
          r.username ?? '',
          r.status ?? '',
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="berma-students.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
  } catch (err) {
    console.error('Student CSV export error:', err);
    res.status(500).json({ error: 'Failed to export students CSV.' });
  }
});

adminPeopleRouter.post('/students/import/csv', (req: AuthedRequest, res) => {
  const { csvText, academicSessionId } = req.body ?? {};
  if (typeof csvText !== 'string' || !csvText.trim()) {
    res.status(400).json({ error: 'CSV content is required.' });
    return;
  }

  const targetSessionId = academicSessionId ? Number(academicSessionId) : getCurrentSessionId();
  if (!targetSessionId) {
    res.status(400).json({ error: 'Please create an Academic Session before importing students.' });
    return;
  }

  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    res.status(400).json({ error: 'CSV must contain a header row and at least one student row.' });
    return;
  }

  const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = (...candidates: string[]): number => {
    for (const c of candidates) {
      const idx = headers.indexOf(c);
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const iName = col('fullname', 'studentname', 'name');
  const iAdm = col('admissionnumber', 'admissionno', 'admno');
  const iClass = col('class', 'classname', 'grade');
  const iSec = col('section', 'sectionname');
  const iRoll = col('rollnumber', 'rollno', 'roll');
  const iDob = col('dateofbirth', 'dob');
  const iGender = col('gender', 'sex');
  const iGuard = col('parentguardianname', 'guardianname', 'parentname');
  const iPhone = col('parentcontactnumber', 'guardianphone', 'phone', 'contact');
  const iAddr = col('address');
  const iUser = col('username', 'login');
  const iPass = col('password', 'initialpassword');

  if (iName === -1 || iAdm === -1 || iClass === -1 || iRoll === -1 || iUser === -1 || iPass === -1) {
    res.status(400).json({
      error:
        'Missing required CSV columns. Required: Full Name, Admission Number, Class, Roll Number, Username, Password.',
    });
    return;
  }

  const db = getDb();
  const studentRole = db.prepare(`SELECT id FROM roles WHERE code = 'STUDENT'`).get() as { id: number };
  const classes = db.prepare(`SELECT id, name FROM classes`).all() as Array<{ id: number; name: string }>;
  const classMap = new Map(classes.map((c) => [c.name.toLowerCase(), c.id]));

  const imported: number[] = [];
  const errors: Array<{ row: number; reason: string }> = [];

  for (let r = 1; r < rows.length; r++) {
    const vals = rows[r];
    const lineNum = r + 1;
    const fullName = (vals[iName] || '').trim();
    const admissionNumber = (vals[iAdm] || '').trim();
    const className = (vals[iClass] || '').trim();
    const sectionName = iSec !== -1 ? (vals[iSec] || '').trim() : '';
    const rollNum = Number(vals[iRoll]);
    const username = (vals[iUser] || '').trim();
    const password = (vals[iPass] || '').trim();

    if (!fullName || !admissionNumber || !className || !username || !password) {
      errors.push({ row: lineNum, reason: 'Missing required field(s).' });
      continue;
    }
    const uErr = validateUsername(username);
    if (uErr) {
      errors.push({ row: lineNum, reason: uErr });
      continue;
    }
    const pErr = validatePasswordStrength(password);
    if (pErr) {
      errors.push({ row: lineNum, reason: pErr });
      continue;
    }
    if (!Number.isInteger(rollNum) || rollNum <= 0) {
      errors.push({ row: lineNum, reason: 'Roll Number must be a positive integer.' });
      continue;
    }
    const classId = classMap.get(className.toLowerCase());
    if (!classId) {
      errors.push({ row: lineNum, reason: `Class "${className}" does not exist. Create it first.` });
      continue;
    }

    let sectionId: number | null = null;
    if (sectionName) {
      const secRow = db
        .prepare(`SELECT id FROM sections WHERE class_id = ? AND LOWER(name) = LOWER(?)`)
        .get(classId, sectionName) as { id: number } | undefined;
      if (!secRow) {
        errors.push({ row: lineNum, reason: `Section "${sectionName}" not found in "${className}".` });
        continue;
      }
      sectionId = secRow.id;
    }

    try {
      const sid = runTransaction((tx) => {
        const uInfo = tx
          .prepare(
            `INSERT INTO users (username, full_name, password_hash, role_id, is_active, must_change_password)
             VALUES (?, ?, ?, ?, 1, 1)`
          )
          .run(username, fullName, hashPassword(password), studentRole.id);
        const userId = Number(uInfo.lastInsertRowid);
        const studentCode = nextCode('BRM-S', 'students', 'student_code');
        const stInfo = tx
          .prepare(
            `INSERT INTO students (
              student_code, user_id, full_name, admission_number,
              current_class_id, current_section_id, current_roll_number,
              date_of_birth, gender, guardian_name, guardian_phone, address, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`
          )
          .run(
            studentCode,
            userId,
            fullName,
            admissionNumber,
            classId,
            sectionId,
            rollNum,
            iDob !== -1 && vals[iDob] ? vals[iDob].trim() : null,
            iGender !== -1 && vals[iGender] ? vals[iGender].trim() : null,
            iGuard !== -1 && vals[iGuard] ? vals[iGuard].trim() : '',
            iPhone !== -1 && vals[iPhone] ? vals[iPhone].trim() : '',
            iAddr !== -1 && vals[iAddr] ? vals[iAddr].trim() : ''
          );
        const studentId = Number(stInfo.lastInsertRowid);
        tx.prepare(
          `INSERT INTO student_enrollments (
            student_id, academic_session_id, class_id, section_id, roll_number, status
          ) VALUES (?, ?, ?, ?, ?, 'ENROLLED')`
        ).run(studentId, targetSessionId, classId, sectionId, rollNum);
        return studentId;
      });
      imported.push(sid);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Database constraint error';
      if (msg.includes('users.username')) {
        errors.push({ row: lineNum, reason: `Username "${username}" already exists.` });
      } else if (msg.includes('admission_number')) {
        errors.push({ row: lineNum, reason: `Admission number "${admissionNumber}" already exists.` });
      } else if (msg.includes('idx_enrollment_unique_roll')) {
        errors.push({ row: lineNum, reason: `Roll number ${rollNum} is already assigned in ${className}.` });
      } else {
        errors.push({ row: lineNum, reason: 'Duplicate or invalid record.' });
      }
    }
  }

  logActivity({
    actorUserId: req.auth!.userId,
    actorUsername: req.auth!.username,
    actorRole: req.auth!.role,
    action: 'IMPORT_STUDENTS_CSV',
    entityType: 'student',
    summary: `Imported ${imported.length} student(s) via CSV (${errors.length} skipped).`,
    details: { importedCount: imported.length, errorCount: errors.length },
    ipAddress: getClientIp(req),
  });

  res.json({ importedCount: imported.length, errors });
});

adminPeopleRouter.get('/students/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid student ID.' });
    return;
  }
  try {
    const db = getDb();
    const student = db
      .prepare(
        `SELECT
          st.*, c.name AS class_name, sec.name AS section_name,
          u.username, u.is_active AS account_active, u.last_login_at,
          CASE WHEN sp.id IS NOT NULL THEN 1 ELSE 0 END AS has_photo,
          sp.uploaded_at AS photo_updated_at
         FROM students st
         JOIN users u ON u.id = st.user_id
         LEFT JOIN classes c ON c.id = st.current_class_id
         LEFT JOIN sections sec ON sec.id = st.current_section_id
         LEFT JOIN student_photographs sp ON sp.student_id = st.id
         WHERE st.id = ?`
      )
      .get(id);

    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const enrollments = db
      .prepare(
        `SELECT se.*, acs.name AS session_name, c.name AS class_name, sec.name AS section_name
         FROM student_enrollments se
         JOIN academic_sessions acs ON acs.id = se.academic_session_id
         JOIN classes c ON c.id = se.class_id
         LEFT JOIN sections sec ON sec.id = se.section_id
         WHERE se.student_id = ?
         ORDER BY se.id DESC`
      )
      .all(id);

    const results = db
      .prepare(
        `SELECT r.*, e.name AS examination_name, e.exam_type, acs.name AS session_name, c.name AS class_name
         FROM results r
         JOIN examinations e ON e.id = r.examination_id
         JOIN academic_sessions acs ON acs.id = r.academic_session_id
         JOIN classes c ON c.id = r.class_id
         WHERE r.student_id = ?
         ORDER BY r.id DESC`
      )
      .all(id);

    res.json({ student, enrollments, results });
  } catch (err) {
    console.error('Student detail error:', err);
    res.status(500).json({ error: 'Failed to load student details.' });
  }
});

adminPeopleRouter.post('/students', (req: AuthedRequest, res) => {
  const {
    fullName,
    admissionNumber,
    classId,
    sectionId,
    rollNumber,
    academicSessionId,
    dateOfBirth,
    gender,
    guardianName,
    motherName,
    guardianPhone,
    previousSchool,
    admissionDate,
    address,
    username,
    password,
    photoDataUrl,
  } = req.body ?? {};

  const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
  const cleanAdm = typeof admissionNumber === 'string' ? admissionNumber.trim() : '';
  const admSlug = cleanAdm.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  const cleanUser =
    typeof username === 'string' && username.trim()
      ? username.trim()
      : admSlug
      ? `kgn${admSlug}`
      : '';
  const cleanPass =
    typeof password === 'string' && password.length > 0 ? password : cleanUser;
  const cid = Number(classId);
  const sid = sectionId ? Number(sectionId) : null;
  const parsedRoll =
    rollNumber !== undefined && rollNumber !== null && String(rollNumber).trim() !== ''
      ? Number(rollNumber)
      : null;
  const sessId = academicSessionId ? Number(academicSessionId) : getCurrentSessionId();

  if (cleanName.length < 2 || cleanName.length > 120) {
    res.status(400).json({ error: 'Student full name is required (2–120 characters).' });
    return;
  }
  if (!cleanAdm || cleanAdm.length > 50) {
    res.status(400).json({ error: 'Admission number is required.' });
    return;
  }
  if (!Number.isInteger(cid) || cid <= 0) {
    res.status(400).json({ error: 'Please select a valid class.' });
    return;
  }
  if (parsedRoll !== null && (!Number.isInteger(parsedRoll) || parsedRoll <= 0)) {
    res.status(400).json({ error: 'Roll number must be a positive whole number.' });
    return;
  }
  if (!sessId) {
    res.status(400).json({ error: 'Please create an Academic Session first.' });
    return;
  }
  const uErr = validateUsername(cleanUser);
  if (uErr) {
    res.status(400).json({ error: uErr });
    return;
  }
  if (typeof cleanPass !== 'string' || cleanPass.length < 4 || cleanPass.length > 128) {
    res.status(400).json({ error: 'Initial student password must be 4–128 characters.' });
    return;
  }

  let savedPhoto: { filename: string; mimeType: string; fileSize: number } | null = null;
  if (typeof photoDataUrl === 'string' && photoDataUrl.trim()) {
    try {
      savedPhoto = saveBase64Image('students', photoDataUrl.trim());
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid photograph.' });
      return;
    }
  }

  try {
    const created = runTransaction((db) => {
      if (sid !== null) {
        const secCheck = db
          .prepare(`SELECT 1 FROM sections WHERE id = ? AND class_id = ?`)
          .get(sid, cid);
        if (!secCheck) {
          throw new Error('SECTION_MISMATCH');
        }
      }

      let roll = parsedRoll;
      if (roll === null) {
        const maxRow = (
          sid !== null
            ? db
                .prepare(
                  `SELECT MAX(roll_number) AS maxRoll FROM student_enrollments
                   WHERE academic_session_id = ? AND class_id = ? AND section_id = ?`
                )
                .get(sessId, cid, sid)
            : db
                .prepare(
                  `SELECT MAX(roll_number) AS maxRoll FROM student_enrollments
                   WHERE academic_session_id = ? AND class_id = ? AND section_id IS NULL`
                )
                .get(sessId, cid)
        ) as { maxRoll: number | null };
        roll = (maxRow?.maxRoll ?? 0) + 1;
      }

      const roleRow = db.prepare(`SELECT id FROM roles WHERE code = 'STUDENT'`).get() as { id: number };
      const uInfo = db
        .prepare(
          `INSERT INTO users (username, full_name, password_hash, role_id, is_active, must_change_password)
           VALUES (?, ?, ?, ?, 1, 0)`
        )
        .run(cleanUser, cleanName, hashPassword(cleanPass), roleRow.id);
      const userId = Number(uInfo.lastInsertRowid);
      const studentCode = nextCode('KGN-S', 'students', 'student_code');

      const stInfo = db
        .prepare(
          `INSERT INTO students (
            student_code, user_id, full_name, admission_number,
            current_class_id, current_section_id, current_roll_number,
            date_of_birth, gender, guardian_name, mother_name, guardian_phone,
            previous_school, admission_date, address, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`
        )
        .run(
          studentCode,
          userId,
          cleanName,
          cleanAdm,
          cid,
          sid,
          roll,
          typeof dateOfBirth === 'string' && dateOfBirth.trim() ? dateOfBirth.trim() : null,
          typeof gender === 'string' && gender.trim() ? gender.trim() : null,
          typeof guardianName === 'string' ? guardianName.trim().slice(0, 120) : '',
          typeof motherName === 'string' ? motherName.trim().slice(0, 120) : '',
          typeof guardianPhone === 'string' ? guardianPhone.trim().slice(0, 40) : '',
          typeof previousSchool === 'string' ? previousSchool.trim().slice(0, 160) : '',
          typeof admissionDate === 'string' && admissionDate.trim() ? admissionDate.trim() : null,
          typeof address === 'string' ? address.trim().slice(0, 300) : ''
        );
      const studentId = Number(stInfo.lastInsertRowid);

      db.prepare(
        `INSERT INTO student_enrollments (
          student_id, academic_session_id, class_id, section_id, roll_number, status
        ) VALUES (?, ?, ?, ?, ?, 'ENROLLED')`
      ).run(studentId, sessId, cid, sid, roll);

      if (savedPhoto) {
        db.prepare(
          `INSERT INTO student_photographs (student_id, storage_filename, mime_type, file_size, uploaded_by)
           VALUES (?, ?, ?, ?, ?)`
        ).run(studentId, savedPhoto.filename, savedPhoto.mimeType, savedPhoto.fileSize, req.auth!.userId);
      }

      return { id: studentId, rollNumber: roll, username: cleanUser, studentCode };
    });
    const createdId = created.id;

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_STUDENT',
      entityType: 'student',
      entityId: createdId,
      summary: `Added student "${cleanName}" (Admission: ${cleanAdm}).`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      id: createdId,
      rollNumber: created.rollNumber,
      username: created.username,
      studentCode: created.studentCode,
    });
  } catch (err: unknown) {
    if (savedPhoto) deleteMediaFile('students', savedPhoto.filename);
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'SECTION_MISMATCH') {
      res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
      return;
    }
    if (msg.includes('users.username')) {
      res.status(409).json({ error: 'Username is already taken.' });
      return;
    }
    if (msg.includes('admission_number')) {
      res.status(409).json({ error: 'Admission number already exists.' });
      return;
    }
    if (msg.includes('idx_enrollment_unique_roll')) {
      res.status(409).json({ error: 'This roll number is already assigned in the selected class/section for this academic session.' });
      return;
    }
    console.error('Student create error:', err);
    res.status(500).json({ error: 'Failed to create student.' });
  }
});

adminPeopleRouter.put('/students/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid student ID.' });
    return;
  }

  const {
    fullName,
    admissionNumber,
    classId,
    sectionId,
    rollNumber,
    dateOfBirth,
    gender,
    guardianName,
    motherName,
    guardianPhone,
    previousSchool,
    admissionDate,
    address,
    username,
    status,
  } = req.body ?? {};

  try {
    const updated = runTransaction((db) => {
      const existing = db
        .prepare(`SELECT * FROM students WHERE id = ?`)
        .get(id) as Record<string, unknown> | undefined;
      if (!existing) return null;

      const cleanName = typeof fullName === 'string' && fullName.trim() ? fullName.trim() : String(existing.full_name);
      const cleanAdm =
        typeof admissionNumber === 'string' && admissionNumber.trim()
          ? admissionNumber.trim()
          : String(existing.admission_number);
      const nextClassId = classId !== undefined ? Number(classId) : Number(existing.current_class_id);
      const nextSectionId =
        sectionId !== undefined ? (sectionId ? Number(sectionId) : null) : (existing.current_section_id as number | null);
      const nextRoll =
        rollNumber !== undefined ? Number(rollNumber) : Number(existing.current_roll_number);
      const nextStatus =
        typeof status === 'string' && ['ACTIVE', 'INACTIVE', 'ALUMNI'].includes(status)
          ? status
          : String(existing.status);

      if (nextSectionId !== null) {
        const secCheck = db
          .prepare(`SELECT 1 FROM sections WHERE id = ? AND class_id = ?`)
          .get(nextSectionId, nextClassId);
        if (!secCheck) throw new Error('SECTION_MISMATCH');
      }

      if (typeof username === 'string' && username.trim()) {
        const uErr = validateUsername(username.trim());
        if (uErr) throw new Error(`VALIDATION:${uErr}`);
        db.prepare(`UPDATE users SET username = ?, full_name = ?, is_active = ?, updated_at = ? WHERE id = ?`).run(
          username.trim(),
          cleanName,
          nextStatus === 'ACTIVE' ? 1 : 0,
          new Date().toISOString(),
          existing.user_id as number
        );
      } else {
        db.prepare(`UPDATE users SET full_name = ?, is_active = ?, updated_at = ? WHERE id = ?`).run(
          cleanName,
          nextStatus === 'ACTIVE' ? 1 : 0,
          new Date().toISOString(),
          existing.user_id as number
        );
      }

      if (nextStatus !== 'ACTIVE') {
        revokeUserSessions(existing.user_id as number);
      }

      db.prepare(
        `UPDATE students SET
          full_name = ?, admission_number = ?, current_class_id = ?, current_section_id = ?,
          current_roll_number = ?, date_of_birth = ?, gender = ?, guardian_name = ?,
          mother_name = ?, guardian_phone = ?, previous_school = ?, admission_date = ?,
          address = ?, status = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        cleanName,
        cleanAdm,
        nextClassId,
        nextSectionId,
        nextRoll,
        dateOfBirth !== undefined ? (dateOfBirth ? String(dateOfBirth).trim() : null) : (existing.date_of_birth as string | null),
        gender !== undefined ? (gender ? String(gender).trim() : null) : (existing.gender as string | null),
        guardianName !== undefined ? String(guardianName).trim().slice(0, 120) : String(existing.guardian_name ?? ''),
        motherName !== undefined ? String(motherName).trim().slice(0, 120) : String(existing.mother_name ?? ''),
        guardianPhone !== undefined ? String(guardianPhone).trim().slice(0, 40) : String(existing.guardian_phone ?? ''),
        previousSchool !== undefined ? String(previousSchool).trim().slice(0, 160) : String(existing.previous_school ?? ''),
        admissionDate !== undefined ? (admissionDate ? String(admissionDate).trim() : null) : (existing.admission_date as string | null),
        address !== undefined ? String(address).trim().slice(0, 300) : String(existing.address ?? ''),
        nextStatus,
        new Date().toISOString(),
        id
      );

      // Update ONLY the current academic session enrollment (never overwrite locked historical sessions)
      const currentSessId = getCurrentSessionId();
      if (currentSessId && Number.isInteger(nextClassId) && Number.isInteger(nextRoll) && nextRoll > 0) {
        const curEnroll = db
          .prepare(`SELECT id FROM student_enrollments WHERE student_id = ? AND academic_session_id = ?`)
          .get(id, currentSessId) as { id: number } | undefined;
        if (curEnroll) {
          db.prepare(
            `UPDATE student_enrollments SET class_id = ?, section_id = ?, roll_number = ? WHERE id = ?`
          ).run(nextClassId, nextSectionId, nextRoll, curEnroll.id);
        } else {
          db.prepare(
            `INSERT INTO student_enrollments (student_id, academic_session_id, class_id, section_id, roll_number, status)
             VALUES (?, ?, ?, ?, ?, 'ENROLLED')`
          ).run(id, currentSessId, nextClassId, nextSectionId, nextRoll);
        }
      }

      return cleanName;
    });

    if (!updated) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_STUDENT',
      entityType: 'student',
      entityId: id,
      summary: `Updated student "${updated}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.slice(11) });
      return;
    }
    if (msg === 'SECTION_MISMATCH') {
      res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
      return;
    }
    if (msg.includes('users.username')) {
      res.status(409).json({ error: 'Username is already in use.' });
      return;
    }
    if (msg.includes('admission_number')) {
      res.status(409).json({ error: 'Admission number is already in use.' });
      return;
    }
    if (msg.includes('idx_enrollment_unique_roll')) {
      res.status(409).json({ error: 'Roll number is already taken in this class/section for the current session.' });
      return;
    }
    console.error('Student update error:', err);
    res.status(500).json({ error: 'Failed to update student.' });
  }
});

adminPeopleRouter.post('/students/:id/status', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { status } = req.body ?? {};
  if (!Number.isInteger(id) || id <= 0 || !['ACTIVE', 'INACTIVE', 'ALUMNI'].includes(status)) {
    res.status(400).json({ error: 'Invalid student ID or status.' });
    return;
  }
  try {
    const db = getDb();
    const st = db.prepare(`SELECT user_id, full_name FROM students WHERE id = ?`).get(id) as
      | { user_id: number; full_name: string }
      | undefined;
    if (!st) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    db.prepare(`UPDATE students SET status = ?, updated_at = ? WHERE id = ?`).run(
      status,
      new Date().toISOString(),
      id
    );
    db.prepare(`UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?`).run(
      status === 'ACTIVE' ? 1 : 0,
      new Date().toISOString(),
      st.user_id
    );
    if (status !== 'ACTIVE') revokeUserSessions(st.user_id);

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CHANGE_STUDENT_STATUS',
      entityType: 'student',
      entityId: id,
      summary: `Set student "${st.full_name}" status to ${status}.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Student status error:', err);
    res.status(500).json({ error: 'Failed to update student status.' });
  }
});

adminPeopleRouter.post('/students/:id/photo', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { photoDataUrl } = req.body ?? {};
  if (!Number.isInteger(id) || id <= 0 || typeof photoDataUrl !== 'string') {
    res.status(400).json({ error: 'Valid student ID and image data are required.' });
    return;
  }
  const db = getDb();
  const st = db.prepare(`SELECT id, full_name FROM students WHERE id = ?`).get(id) as
    | { id: number; full_name: string }
    | undefined;
  if (!st) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  let saved: { filename: string; mimeType: string; fileSize: number };
  try {
    saved = saveBase64Image('students', photoDataUrl);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid image upload.' });
    return;
  }

  try {
    const prev = db
      .prepare(`SELECT storage_filename FROM student_photographs WHERE student_id = ?`)
      .get(id) as { storage_filename: string } | undefined;

    db.prepare(
      `INSERT INTO student_photographs (student_id, storage_filename, mime_type, file_size, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (student_id) DO UPDATE SET
         storage_filename = excluded.storage_filename,
         mime_type = excluded.mime_type,
         file_size = excluded.file_size,
         uploaded_by = excluded.uploaded_by,
         uploaded_at = excluded.uploaded_at`
    ).run(id, saved.filename, saved.mimeType, saved.fileSize, req.auth!.userId, new Date().toISOString());

    if (prev?.storage_filename) {
      deleteMediaFile('students', prev.storage_filename);
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPLOAD_STUDENT_PHOTO',
      entityType: 'student',
      entityId: id,
      summary: `Updated photograph for student "${st.full_name}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, hasPhoto: true });
  } catch (err) {
    deleteMediaFile('students', saved.filename);
    console.error('Student photo save error:', err);
    res.status(500).json({ error: 'Failed to save student photograph.' });
  }
});

adminPeopleRouter.delete('/students/:id/photo', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid student ID.' });
    return;
  }
  try {
    const db = getDb();
    const prev = db
      .prepare(`SELECT storage_filename FROM student_photographs WHERE student_id = ?`)
      .get(id) as { storage_filename: string } | undefined;

    db.prepare(`DELETE FROM student_photographs WHERE student_id = ?`).run(id);
    if (prev?.storage_filename) {
      deleteMediaFile('students', prev.storage_filename);
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'REMOVE_STUDENT_PHOTO',
      entityType: 'student',
      entityId: id,
      summary: `Removed photograph for student #${id}.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, hasPhoto: false });
  } catch (err) {
    console.error('Student photo remove error:', err);
    res.status(500).json({ error: 'Failed to remove student photograph.' });
  }
});

// Admin password reset for any Student or Teacher user
adminPeopleRouter.post('/users/:userId/reset-password', (req: AuthedRequest, res) => {
  const userId = Number(req.params.userId);
  const { newPassword } = req.body ?? {};
  if (!Number.isInteger(userId) || userId <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const cleanPass = typeof newPassword === 'string' ? newPassword : '';
  const pErr = validatePasswordStrength(cleanPass);
  if (pErr) {
    res.status(400).json({ error: pErr });
    return;
  }
  try {
    const db = getDb();
    const target = db
      .prepare(`SELECT u.id, u.username, r.code AS role_code FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`)
      .get(userId) as { id: number; username: string; role_code: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    db.prepare(
      `UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?`
    ).run(hashPassword(cleanPass), new Date().toISOString(), userId);

    revokeUserSessions(userId, userId === req.auth!.userId ? req.auth!.sessionTokenHash : undefined);

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'ADMIN_RESET_PASSWORD',
      entityType: 'user',
      entityId: userId,
      summary: `Reset password for ${target.role_code} account "${target.username}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, message: `Password reset for "${target.username}".` });
  } catch (err) {
    console.error('Password reset error:', err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// ---------------------------------------------------------------------------
// TEACHER MANAGEMENT
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/teachers', (req, res) => {
  try {
    const db = getDb();
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
    const includeRemoved = req.query.includeRemoved === '1';

    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (!includeRemoved) {
      conditions.push(`t.status != 'REMOVED'`);
    }
    if (status && ['ACTIVE', 'INACTIVE', 'REMOVED'].includes(status)) {
      conditions.push(`t.status = ?`);
      params.push(status);
    }
    if (search) {
      conditions.push(
        `(LOWER(t.full_name) LIKE ? OR LOWER(t.email) LIKE ? OR LOWER(t.phone) LIKE ? OR LOWER(u.username) LIKE ? OR LOWER(t.teacher_code) LIKE ? OR LOWER(t.qualification) LIKE ?)`
      );
      const p = `%${search}%`;
      params.push(p, p, p, p, p, p);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const teachers = db
      .prepare(
        `SELECT
          t.id, t.teacher_code, t.user_id, t.full_name, t.qualification,
          t.phone, t.email, t.address, t.status,
          CASE WHEN t.photo_filename IS NOT NULL THEN 1 ELSE 0 END AS has_photo,
          u.username, u.is_active AS account_active, u.last_login_at,
          (SELECT COUNT(*) FROM marks m WHERE m.entered_by = t.user_id) AS historical_marks_count,
          t.created_at
         FROM teachers t
         JOIN users u ON u.id = t.user_id
         ${whereClause}
         ORDER BY t.full_name ASC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const assignments = db
      .prepare(
        `SELECT
          ta.id, ta.teacher_id, ta.subject_id, ta.class_id, ta.section_id, ta.academic_session_id,
          s.name AS subject_name, s.code AS subject_code,
          c.name AS class_name, sec.name AS section_name,
          acs.name AS session_name, acs.is_current
         FROM teacher_assignments ta
         JOIN subjects s ON s.id = ta.subject_id
         JOIN classes c ON c.id = ta.class_id
         LEFT JOIN sections sec ON sec.id = ta.section_id
         JOIN academic_sessions acs ON acs.id = ta.academic_session_id
         WHERE ta.is_active = 1
         ORDER BY acs.is_current DESC, s.name ASC, c.numeric_order ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const byTeacher = new Map<number, Array<Record<string, unknown>>>();
    for (const a of assignments) {
      const tid = Number(a.teacher_id);
      const arr = byTeacher.get(tid) ?? [];
      arr.push(a);
      byTeacher.set(tid, arr);
    }

    res.json({
      teachers: teachers.map((t) => ({
        ...t,
        assignments: byTeacher.get(Number(t.id)) ?? [],
      })),
    });
  } catch (err) {
    console.error('Teachers fetch error:', err);
    res.status(500).json({ error: 'Failed to load teachers.' });
  }
});

adminPeopleRouter.post('/teachers', (req: AuthedRequest, res) => {
  const { fullName, qualification, phone, email, address, username, password, photoDataUrl } = req.body ?? {};
  const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
  const cleanUser = typeof username === 'string' ? username.trim() : '';
  const cleanPass = typeof password === 'string' ? password : '';
  const cleanEmail = typeof email === 'string' ? email.trim() : '';

  if (cleanName.length < 2 || cleanName.length > 120) {
    res.status(400).json({ error: 'Teacher full name is required (2–120 characters).' });
    return;
  }
  const uErr = validateUsername(cleanUser);
  if (uErr) {
    res.status(400).json({ error: uErr });
    return;
  }
  const pErr = validatePasswordStrength(cleanPass);
  if (pErr) {
    res.status(400).json({ error: pErr });
    return;
  }
  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  let savedPhoto: { filename: string; mimeType: string; fileSize: number } | null = null;
  if (typeof photoDataUrl === 'string' && photoDataUrl.trim()) {
    try {
      savedPhoto = saveBase64Image('teachers', photoDataUrl.trim());
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid photograph.' });
      return;
    }
  }

  try {
    const teacherId = runTransaction((db) => {
      const roleRow = db.prepare(`SELECT id FROM roles WHERE code = 'TEACHER'`).get() as { id: number };
      const uInfo = db
        .prepare(
          `INSERT INTO users (username, email, full_name, password_hash, role_id, is_active, must_change_password)
           VALUES (?, ?, ?, ?, ?, 1, 0)`
        )
        .run(cleanUser, cleanEmail || null, cleanName, hashPassword(cleanPass), roleRow.id);
      const userId = Number(uInfo.lastInsertRowid);
      const teacherCode = nextCode('BRM-T', 'teachers', 'teacher_code');

      const tInfo = db
        .prepare(
          `INSERT INTO teachers (
            teacher_code, user_id, full_name, qualification, phone, email, address,
            photo_filename, photo_mime_type, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`
        )
        .run(
          teacherCode,
          userId,
          cleanName,
          typeof qualification === 'string' ? qualification.trim().slice(0, 120) : '',
          typeof phone === 'string' ? phone.trim().slice(0, 40) : '',
          cleanEmail,
          typeof address === 'string' ? address.trim().slice(0, 300) : '',
          savedPhoto?.filename ?? null,
          savedPhoto?.mimeType ?? null
        );
      return Number(tInfo.lastInsertRowid);
    });

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_TEACHER',
      entityType: 'teacher',
      entityId: teacherId,
      summary: `Added teacher "${cleanName}" (${cleanUser}).`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: teacherId });
  } catch (err: unknown) {
    if (savedPhoto) deleteMediaFile('teachers', savedPhoto.filename);
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('users.username')) {
      res.status(409).json({ error: 'Username is already taken.' });
      return;
    }
    console.error('Teacher create error:', err);
    res.status(500).json({ error: 'Failed to create teacher.' });
  }
});

adminPeopleRouter.put('/teachers/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid teacher ID.' });
    return;
  }
  const { fullName, qualification, phone, email, address, username, status } = req.body ?? {};
  try {
    const cleanName = runTransaction((db) => {
      const existing = db.prepare(`SELECT * FROM teachers WHERE id = ?`).get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) return null;

      const nextName =
        typeof fullName === 'string' && fullName.trim() ? fullName.trim() : String(existing.full_name);
      const nextEmail = email !== undefined ? String(email).trim() : String(existing.email);
      const nextStatus =
        typeof status === 'string' && ['ACTIVE', 'INACTIVE', 'REMOVED'].includes(status)
          ? status
          : String(existing.status);

      if (nextEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        throw new Error('VALIDATION:Please provide a valid email address.');
      }

      if (typeof username === 'string' && username.trim()) {
        const uErr = validateUsername(username.trim());
        if (uErr) throw new Error(`VALIDATION:${uErr}`);
        db.prepare(
          `UPDATE users SET username = ?, email = ?, full_name = ?, is_active = ?, updated_at = ? WHERE id = ?`
        ).run(
          username.trim(),
          nextEmail || null,
          nextName,
          nextStatus === 'ACTIVE' ? 1 : 0,
          new Date().toISOString(),
          existing.user_id as number
        );
      } else {
        db.prepare(
          `UPDATE users SET email = ?, full_name = ?, is_active = ?, updated_at = ? WHERE id = ?`
        ).run(
          nextEmail || null,
          nextName,
          nextStatus === 'ACTIVE' ? 1 : 0,
          new Date().toISOString(),
          existing.user_id as number
        );
      }

      if (nextStatus !== 'ACTIVE') {
        revokeUserSessions(existing.user_id as number);
      }

      db.prepare(
        `UPDATE teachers SET
          full_name = ?, qualification = ?, phone = ?, email = ?, address = ?, status = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        nextName,
        qualification !== undefined ? String(qualification).trim().slice(0, 120) : String(existing.qualification),
        phone !== undefined ? String(phone).trim().slice(0, 40) : String(existing.phone),
        nextEmail,
        address !== undefined ? String(address).trim().slice(0, 300) : String(existing.address),
        nextStatus,
        new Date().toISOString(),
        id
      );

      return nextName;
    });

    if (!cleanName) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_TEACHER',
      entityType: 'teacher',
      entityId: id,
      summary: `Updated teacher "${cleanName}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.slice(11) });
      return;
    }
    if (msg.includes('users.username')) {
      res.status(409).json({ error: 'Username is already in use.' });
      return;
    }
    console.error('Teacher update error:', err);
    res.status(500).json({ error: 'Failed to update teacher.' });
  }
});

adminPeopleRouter.post('/teachers/:id/photo', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { photoDataUrl } = req.body ?? {};
  if (!Number.isInteger(id) || id <= 0 || typeof photoDataUrl !== 'string') {
    res.status(400).json({ error: 'Valid teacher ID and image data are required.' });
    return;
  }
  const db = getDb();
  const existing = db
    .prepare(`SELECT id, full_name, photo_filename FROM teachers WHERE id = ?`)
    .get(id) as { id: number; full_name: string; photo_filename: string | null } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Teacher not found.' });
    return;
  }

  let saved: { filename: string; mimeType: string; fileSize: number };
  try {
    saved = saveBase64Image('teachers', photoDataUrl);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid image upload.' });
    return;
  }

  try {
    db.prepare(`UPDATE teachers SET photo_filename = ?, photo_mime_type = ?, updated_at = ? WHERE id = ?`).run(
      saved.filename,
      saved.mimeType,
      new Date().toISOString(),
      id
    );
    if (existing.photo_filename) deleteMediaFile('teachers', existing.photo_filename);
    res.json({ ok: true, hasPhoto: true });
  } catch (err) {
    deleteMediaFile('teachers', saved.filename);
    console.error('Teacher photo error:', err);
    res.status(500).json({ error: 'Failed to save teacher photograph.' });
  }
});

adminPeopleRouter.delete('/teachers/:id/photo', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid teacher ID.' });
    return;
  }
  try {
    const db = getDb();
    const existing = db
      .prepare(`SELECT photo_filename FROM teachers WHERE id = ?`)
      .get(id) as { photo_filename: string | null } | undefined;
    db.prepare(`UPDATE teachers SET photo_filename = NULL, photo_mime_type = NULL, updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      id
    );
    if (existing?.photo_filename) deleteMediaFile('teachers', existing.photo_filename);
    res.json({ ok: true, hasPhoto: false });
  } catch (err) {
    console.error('Teacher photo delete error:', err);
    res.status(500).json({ error: 'Failed to remove teacher photograph.' });
  }
});

// Safe removal / deactivation — NEVER deletes historical examination marks or student results!
adminPeopleRouter.post('/teachers/:id/remove', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { mode } = req.body ?? {}; // 'DEACTIVATE' | 'SAFE_REMOVE' | 'REACTIVATE'
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid teacher ID.' });
    return;
  }
  const targetStatus =
    mode === 'REACTIVATE' ? 'ACTIVE' : mode === 'SAFE_REMOVE' ? 'REMOVED' : 'INACTIVE';

  try {
    const info = runTransaction((db) => {
      const t = db
        .prepare(`SELECT id, user_id, full_name FROM teachers WHERE id = ?`)
        .get(id) as { id: number; user_id: number; full_name: string } | undefined;
      if (!t) return null;

      db.prepare(`UPDATE teachers SET status = ?, updated_at = ? WHERE id = ?`).run(
        targetStatus,
        new Date().toISOString(),
        id
      );
      db.prepare(`UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?`).run(
        targetStatus === 'ACTIVE' ? 1 : 0,
        new Date().toISOString(),
        t.user_id
      );

      if (targetStatus === 'REMOVED') {
        // Deactivate active assignments so removed teacher no longer appears on active rosters,
        // while preserving all historical examination marks & results intact.
        db.prepare(`UPDATE teacher_assignments SET is_active = 0 WHERE teacher_id = ?`).run(id);
      }

      if (targetStatus !== 'ACTIVE') {
        revokeUserSessions(t.user_id);
      }

      const preservedMarks = (
        db.prepare(`SELECT COUNT(*) AS c FROM marks WHERE entered_by = ?`).get(t.user_id) as { c: number }
      ).c;

      return { fullName: t.full_name, preservedMarks };
    });

    if (!info) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: targetStatus === 'ACTIVE' ? 'REACTIVATE_TEACHER' : targetStatus === 'REMOVED' ? 'REMOVE_TEACHER_SAFE' : 'DEACTIVATE_TEACHER',
      entityType: 'teacher',
      entityId: id,
      summary: `Set teacher "${info.fullName}" to ${targetStatus} (${info.preservedMarks} historical mark record(s) preserved).`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      status: targetStatus,
      preservedMarksCount: info.preservedMarks,
    });
  } catch (err) {
    console.error('Teacher safe remove error:', err);
    res.status(500).json({ error: 'Failed to update teacher status.' });
  }
});

// ---------------------------------------------------------------------------
// SUBJECT MANAGEMENT
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/subjects', (req, res) => {
  try {
    const db = getDb();
    const includeArchived = req.query.includeArchived === '1';
    const subjects = db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM marks m WHERE m.subject_id = s.id) AS historical_marks_count
         FROM subjects s
         ${includeArchived ? '' : 'WHERE s.is_archived = 0'}
         ORDER BY s.is_archived ASC, s.is_optional ASC, s.name ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const classLinks = db
      .prepare(
        `SELECT cs.*, c.name AS class_name
         FROM class_subjects cs
         JOIN classes c ON c.id = cs.class_id
         ORDER BY c.numeric_order ASC, c.name ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const teacherLinks = db
      .prepare(
        `SELECT ta.id, ta.subject_id, ta.teacher_id, ta.class_id, t.full_name AS teacher_name,
                c.name AS class_name, acs.name AS session_name
         FROM teacher_assignments ta
         JOIN teachers t ON t.id = ta.teacher_id
         JOIN classes c ON c.id = ta.class_id
         JOIN academic_sessions acs ON acs.id = ta.academic_session_id
         WHERE ta.is_active = 1 AND t.status != 'REMOVED'
         ORDER BY c.numeric_order ASC, t.full_name ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const classesBySubj = new Map<number, Array<Record<string, unknown>>>();
    for (const cl of classLinks) {
      const sid = Number(cl.subject_id);
      const list = classesBySubj.get(sid) ?? [];
      list.push(cl);
      classesBySubj.set(sid, list);
    }

    const teachersBySubj = new Map<number, Array<Record<string, unknown>>>();
    for (const tl of teacherLinks) {
      const sid = Number(tl.subject_id);
      const list = teachersBySubj.get(sid) ?? [];
      list.push(tl);
      teachersBySubj.set(sid, list);
    }

    res.json({
      subjects: subjects.map((s) => ({
        ...s,
        assignedClasses: classesBySubj.get(Number(s.id)) ?? [],
        assignedTeachers: teachersBySubj.get(Number(s.id)) ?? [],
      })),
    });
  } catch (err) {
    console.error('Subjects fetch error:', err);
    res.status(500).json({ error: 'Failed to load subjects.' });
  }
});

adminPeopleRouter.post('/subjects', (req: AuthedRequest, res) => {
  const { code, name, defaultMaxMarks, defaultPassingMarks, isOptional, classIds } = req.body ?? {};
  const cleanCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const maxM = Number(defaultMaxMarks ?? 100);
  const passM = Number(defaultPassingMarks ?? 33);

  if (!cleanCode || cleanCode.length > 24) {
    res.status(400).json({ error: 'Subject code is required (e.g., ENG, MATH).' });
    return;
  }
  if (!cleanName || cleanName.length > 100) {
    res.status(400).json({ error: 'Subject name is required.' });
    return;
  }
  if (!Number.isFinite(maxM) || maxM <= 0 || maxM > 1000) {
    res.status(400).json({ error: 'Maximum marks must be a positive number (up to 1000).' });
    return;
  }
  if (!Number.isFinite(passM) || passM < 0 || passM > maxM) {
    res.status(400).json({ error: 'Passing marks must be between 0 and maximum marks.' });
    return;
  }

  try {
    const subjectId = runTransaction((db) => {
      const info = db
        .prepare(
          `INSERT INTO subjects (code, name, default_max_marks, default_passing_marks, is_optional, is_archived)
           VALUES (?, ?, ?, ?, ?, 0)`
        )
        .run(cleanCode, cleanName, maxM, passM, isOptional ? 1 : 0);
      const id = Number(info.lastInsertRowid);

      if (Array.isArray(classIds)) {
        const ins = db.prepare(
          `INSERT OR IGNORE INTO class_subjects (class_id, subject_id, max_marks, passing_marks, is_optional)
           VALUES (?, ?, ?, ?, ?)`
        );
        for (const cid of classIds) {
          const numCid = Number(cid);
          if (Number.isInteger(numCid) && numCid > 0) {
            ins.run(numCid, id, maxM, passM, isOptional ? 1 : 0);
          }
        }
      }
      return id;
    });

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_SUBJECT',
      entityType: 'subject',
      entityId: subjectId,
      summary: `Created subject "${cleanName}" (${cleanCode}, Max ${maxM}, Pass ${passM}).`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: subjectId });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'A subject with this code already exists.' });
      return;
    }
    console.error('Subject create error:', err);
    res.status(500).json({ error: 'Failed to create subject.' });
  }
});

adminPeopleRouter.put('/subjects/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid subject ID.' });
    return;
  }
  const { code, name, defaultMaxMarks, defaultPassingMarks, isOptional, isArchived, classIds } =
    req.body ?? {};
  try {
    const updatedName = runTransaction((db) => {
      const existing = db.prepare(`SELECT * FROM subjects WHERE id = ?`).get(id) as
        | {
            id: number;
            code: string;
            name: string;
            default_max_marks: number;
            default_passing_marks: number;
            is_optional: number;
            is_archived: number;
          }
        | undefined;
      if (!existing) return null;

      const nextCodeVal =
        typeof code === 'string' && code.trim() ? code.trim().toUpperCase() : existing.code;
      const nextName = typeof name === 'string' && name.trim() ? name.trim() : existing.name;
      const maxM = defaultMaxMarks !== undefined ? Number(defaultMaxMarks) : existing.default_max_marks;
      const passM =
        defaultPassingMarks !== undefined ? Number(defaultPassingMarks) : existing.default_passing_marks;
      const opt = isOptional !== undefined ? (isOptional ? 1 : 0) : existing.is_optional;
      const arch = isArchived !== undefined ? (isArchived ? 1 : 0) : existing.is_archived;

      if (!Number.isFinite(maxM) || maxM <= 0 || maxM > 1000) {
        throw new Error('VALIDATION:Maximum marks must be between 1 and 1000.');
      }
      if (!Number.isFinite(passM) || passM < 0 || passM > maxM) {
        throw new Error('VALIDATION:Passing marks must be between 0 and maximum marks.');
      }

      db.prepare(
        `UPDATE subjects
         SET code = ?, name = ?, default_max_marks = ?, default_passing_marks = ?, is_optional = ?, is_archived = ?, updated_at = ?
         WHERE id = ?`
      ).run(nextCodeVal, nextName, maxM, passM, opt, arch, new Date().toISOString(), id);

      if (Array.isArray(classIds)) {
        const cleanIds = classIds
          .map((x) => Number(x))
          .filter((x) => Number.isInteger(x) && x > 0);
        const currentRows = db
          .prepare(`SELECT class_id FROM class_subjects WHERE subject_id = ?`)
          .all(id) as Array<{ class_id: number }>;
        const currentSet = new Set(currentRows.map((r) => r.class_id));
        const nextSet = new Set(cleanIds);

        for (const cid of currentSet) {
          if (!nextSet.has(cid)) {
            db.prepare(`DELETE FROM class_subjects WHERE subject_id = ? AND class_id = ?`).run(id, cid);
          }
        }
        const upsert = db.prepare(
          `INSERT INTO class_subjects (class_id, subject_id, max_marks, passing_marks, is_optional)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (class_id, subject_id) DO UPDATE SET
             max_marks = excluded.max_marks,
             passing_marks = excluded.passing_marks,
             is_optional = excluded.is_optional`
        );
        for (const cid of nextSet) {
          upsert.run(cid, id, maxM, passM, opt);
        }
      }

      return nextName;
    });

    if (!updatedName) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_SUBJECT',
      entityType: 'subject',
      entityId: id,
      summary: `Updated subject "${updatedName}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.slice(11) });
      return;
    }
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'Another subject already uses this code.' });
      return;
    }
    console.error('Subject update error:', err);
    res.status(500).json({ error: 'Failed to update subject.' });
  }
});

// Archive if historical marks exist; delete only if completely unused
adminPeopleRouter.delete('/subjects/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid subject ID.' });
    return;
  }
  try {
    const result = runTransaction((db) => {
      const subj = db.prepare(`SELECT id, name FROM subjects WHERE id = ?`).get(id) as
        | { id: number; name: string }
        | undefined;
      if (!subj) return null;

      const marksCount = (
        db.prepare(`SELECT COUNT(*) AS c FROM marks WHERE subject_id = ?`).get(id) as { c: number }
      ).c;
      const examSubjCount = (
        db.prepare(`SELECT COUNT(*) AS c FROM examination_subjects WHERE subject_id = ?`).get(id) as {
          c: number;
        }
      ).c;

      if (marksCount > 0 || examSubjCount > 0) {
        db.prepare(`UPDATE subjects SET is_archived = 1, updated_at = ? WHERE id = ?`).run(
          new Date().toISOString(),
          id
        );
        db.prepare(`UPDATE teacher_assignments SET is_active = 0 WHERE subject_id = ?`).run(id);
        return { name: subj.name, archived: true, marksCount };
      }

      db.prepare(`DELETE FROM teacher_assignments WHERE subject_id = ?`).run(id);
      db.prepare(`DELETE FROM class_subjects WHERE subject_id = ?`).run(id);
      db.prepare(`DELETE FROM subjects WHERE id = ?`).run(id);
      return { name: subj.name, archived: false, marksCount: 0 };
    });

    if (!result) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: result.archived ? 'ARCHIVE_SUBJECT' : 'DELETE_SUBJECT',
      entityType: 'subject',
      entityId: id,
      summary: result.archived
        ? `Archived subject "${result.name}" to preserve ${result.marksCount} historical mark record(s).`
        : `Deleted unused subject "${result.name}".`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      archived: result.archived,
      preservedMarksCount: result.marksCount,
    });
  } catch (err) {
    console.error('Subject remove error:', err);
    res.status(500).json({ error: 'Failed to remove subject.' });
  }
});

// ---------------------------------------------------------------------------
// TEACHER & SUBJECTS (TEACHER-WISE ASSIGNMENT MANAGEMENT)
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/teacher-assignments', (req, res) => {
  try {
    const db = getDb();
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : getCurrentSessionId();

    const teachers = db
      .prepare(
        `SELECT t.id, t.teacher_code, t.full_name, t.qualification, t.status, u.username
         FROM teachers t
         JOIN users u ON u.id = t.user_id
         WHERE t.status != 'REMOVED'
         ORDER BY t.id ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const rawAssignments = sessionId
      ? (db
          .prepare(
            `SELECT
              ta.id, ta.teacher_id, ta.subject_id, ta.class_id, ta.section_id, ta.academic_session_id,
              s.name AS subject_name, s.code AS subject_code,
              c.name AS class_name, c.numeric_order AS class_numeric_order,
              sec.name AS section_name,
              acs.name AS session_name
             FROM teacher_assignments ta
             JOIN subjects s ON s.id = ta.subject_id
             JOIN classes c ON c.id = ta.class_id
             LEFT JOIN sections sec ON sec.id = ta.section_id
             JOIN academic_sessions acs ON acs.id = ta.academic_session_id
             WHERE ta.is_active = 1 AND ta.academic_session_id = ?
             ORDER BY ta.id ASC, c.numeric_order ASC, sec.name ASC`
          )
          .all(sessionId) as Array<Record<string, unknown>>)
      : [];

    const byTeacher = new Map<number, Array<Record<string, unknown>>>();
    for (const a of rawAssignments) {
      const tid = Number(a.teacher_id);
      const list = byTeacher.get(tid) ?? [];
      list.push(a);
      byTeacher.set(tid, list);
    }

    res.json({
      sessionId,
      rows: teachers.map((t) => ({
        ...t,
        assignments: byTeacher.get(Number(t.id)) ?? [],
      })),
    });
  } catch (err) {
    console.error('Teacher assignments fetch error:', err);
    res.status(500).json({ error: 'Failed to load teacher subject assignments.' });
  }
});

adminPeopleRouter.post('/teacher-assignments', (req: AuthedRequest, res) => {
  const { teacherId, subjectId, classId, classIds, sectionId, academicSessionId } = req.body ?? {};
  const tid = Number(teacherId);
  const subId = Number(subjectId);
  const rawClassIds: number[] = Array.isArray(classIds)
    ? Array.from(
        new Set(
          classIds
            .map((v) => Number(v))
            .filter((n) => Number.isInteger(n) && n > 0)
        )
      )
    : Number.isInteger(Number(classId)) && Number(classId) > 0
      ? [Number(classId)]
      : [];
  const secId = rawClassIds.length === 1 && sectionId ? Number(sectionId) : null;
  const sessId = academicSessionId ? Number(academicSessionId) : getCurrentSessionId();

  if (!Number.isInteger(tid) || !Number.isInteger(subId) || rawClassIds.length === 0 || !sessId) {
    res.status(400).json({ error: 'Teacher, subject, at least one class, and academic session are required.' });
    return;
  }

  try {
    const result = runTransaction((db) => {
      const subj = db
        .prepare(`SELECT default_max_marks, default_passing_marks, is_optional FROM subjects WHERE id = ?`)
        .get(subId) as
        | { default_max_marks: number; default_passing_marks: number; is_optional: number }
        | undefined;

      const createdIds: number[] = [];
      let skipped = 0;

      for (const cid of rawClassIds) {
        if (secId !== null) {
          const secOk = db
            .prepare(`SELECT 1 FROM sections WHERE id = ? AND class_id = ?`)
            .get(secId, cid);
          if (!secOk) throw new Error('SECTION_MISMATCH');
        }

        const existing =
          secId === null
            ? db
                .prepare(
                  `SELECT id FROM teacher_assignments
                   WHERE teacher_id = ? AND subject_id = ? AND class_id = ? AND section_id IS NULL AND academic_session_id = ? AND is_active = 1`
                )
                .get(tid, subId, cid, sessId)
            : db
                .prepare(
                  `SELECT id FROM teacher_assignments
                   WHERE teacher_id = ? AND subject_id = ? AND class_id = ? AND section_id = ? AND academic_session_id = ? AND is_active = 1`
                )
                .get(tid, subId, cid, secId, sessId);

        if (existing) {
          if (rawClassIds.length === 1) {
            throw new Error('UNIQUE_ASSIGNMENT');
          }
          skipped += 1;
          continue;
        }

        const info = db
          .prepare(
            `INSERT INTO teacher_assignments (teacher_id, subject_id, class_id, section_id, academic_session_id, is_active)
             VALUES (?, ?, ?, ?, ?, 1)`
          )
          .run(tid, subId, cid, secId, sessId);
        createdIds.push(Number(info.lastInsertRowid));

        if (subj) {
          db.prepare(
            `INSERT OR IGNORE INTO class_subjects (class_id, subject_id, max_marks, passing_marks, is_optional)
             VALUES (?, ?, ?, ?, ?)`
          ).run(cid, subId, subj.default_max_marks, subj.default_passing_marks, subj.is_optional);
        }
      }

      return { createdIds, skipped };
    });

    if (result.createdIds.length === 0) {
      res.status(409).json({
        error: 'This teacher is already assigned to the selected subject and class(es) in this session.',
      });
      return;
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'ASSIGN_TEACHER_SUBJECT',
      entityType: 'teacher_assignment',
      entityId: result.createdIds[0],
      summary: `Assigned subject #${subId} across ${result.createdIds.length} class(es) to teacher #${tid}.`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      id: result.createdIds[0],
      createdCount: result.createdIds.length,
      skippedCount: result.skipped,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'SECTION_MISMATCH') {
      res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
      return;
    }
    if (msg === 'UNIQUE_ASSIGNMENT' || msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'This teacher is already assigned to that subject and class in this session.' });
      return;
    }
    console.error('Assign teacher error:', err);
    res.status(500).json({ error: 'Failed to save teacher assignment.' });
  }
});

adminPeopleRouter.put('/teacher-assignments/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { subjectId, classId, sectionId } = req.body ?? {};
  const subId = Number(subjectId);
  const cid = Number(classId);
  const secId = sectionId ? Number(sectionId) : null;
  if (!Number.isInteger(id) || !Number.isInteger(subId) || !Number.isInteger(cid)) {
    res.status(400).json({ error: 'Valid assignment, subject, and class are required.' });
    return;
  }
  try {
    const db = getDb();
    const existing = db.prepare(`SELECT * FROM teacher_assignments WHERE id = ?`).get(id);
    if (!existing) {
      res.status(404).json({ error: 'Assignment not found.' });
      return;
    }
    if (secId !== null) {
      const secOk = db.prepare(`SELECT 1 FROM sections WHERE id = ? AND class_id = ?`).get(secId, cid);
      if (!secOk) {
        res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
        return;
      }
    }
    db.prepare(
      `UPDATE teacher_assignments SET subject_id = ?, class_id = ?, section_id = ? WHERE id = ?`
    ).run(subId, cid, secId, id);

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_TEACHER_ASSIGNMENT',
      entityType: 'teacher_assignment',
      entityId: id,
      summary: `Updated teacher assignment #${id}.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'Duplicate assignment already exists for this teacher.' });
      return;
    }
    console.error('Assignment update error:', err);
    res.status(500).json({ error: 'Failed to update assignment.' });
  }
});

adminPeopleRouter.delete('/teacher-assignments/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid assignment ID.' });
    return;
  }
  try {
    const db = getDb();
    db.prepare(`UPDATE teacher_assignments SET is_active = 0 WHERE id = ?`).run(id);
    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'REMOVE_TEACHER_ASSIGNMENT',
      entityType: 'teacher_assignment',
      entityId: id,
      summary: `Removed active teacher assignment #${id} (historical marks preserved).`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Assignment delete error:', err);
    res.status(500).json({ error: 'Failed to remove assignment.' });
  }
});
