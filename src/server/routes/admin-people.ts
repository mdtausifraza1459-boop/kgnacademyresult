import { Router } from 'express';
import {
  computeNextSessionInfo,
  fetchAllRows,
  getCalendarAcademicSession,
  getCurrentSessionId,
  getSupabase,
  logActivity,
  nextCode,
  seedSessionDefaults,
  SupabaseQueryError,
  syncAutoAdvanceSession,
} from '../supabase.ts';
import {
  csvEscape,
  getClientIp,
  handleRouteError,
  hashPassword,
  requireAuth,
  requireRole,
  revokeUserSessions,
  validatePasswordStrength,
  validateUsername,
  verifyPasswordAsync,
} from '../security.ts';
import type { AuthedRequest } from '../security.ts';
import { deleteMediaFile, saveBase64Image } from '../media.ts';
import {
  buildDefaultStudentPassword,
  pickUniqueStudentUsername,
} from '../../lib/studentCredentials.ts';
import {
  loadTakenUsernamesLower,
  resolveUniqueStudentUsername,
} from '../student-credentials.ts';

export const adminPeopleRouter = Router();
adminPeopleRouter.use(requireAuth, requireRole('SUPER_ADMIN'));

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

function isPgUniqueError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  const msg = (err as { message?: string }).message || '';
  return code === '23505' || msg.toLowerCase().includes('duplicate key') || msg.includes('UNIQUE');
}

function pgErrorText(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  return `${(err as { message?: string }).message || ''} ${(err as { details?: string }).details || ''}`;
}

async function countTable(
  table: string,
  apply?: (q: any) => any
): Promise<number> {
  const sb = getSupabase();
  let query = sb.from(table).select('id', { count: 'exact', head: true });
  if (apply) {
    query = apply(query);
  }
  const { count, error } = await query;
  if (error) throw new SupabaseQueryError(error.message, error.code);
  return count ?? 0;
}

// ---------------------------------------------------------------------------
// DASHBOARD STATISTICS (All actual DB records)
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/dashboard', async (_req, res) => {
  try {
    const sb = getSupabase();

    const [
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
      marksPendingApproval,
      marksDraft,
      marksApprovedUnpublished,
      resultsPendingPublish,
      sigRowsRes,
      currentSessRes,
      classes,
      allStudents,
      examsRes,
      sessionsList,
      recentActRes,
    ] = await Promise.all([
      countTable('students'),
      countTable('students', (q) => q.eq('status', 'ACTIVE')),
      countTable('students', (q) => q.neq('status', 'ACTIVE')),
      countTable('teachers', (q) => q.neq('status', 'REMOVED')),
      countTable('teachers', (q) => q.eq('status', 'ACTIVE')),
      countTable('classes', (q) => q.eq('is_active', 1)),
      countTable('subjects', (q) => q.eq('is_archived', 0)),
      countTable('academic_sessions'),
      countTable('examinations'),
      countTable('examinations', (q) => q.eq('exam_type', 'HALF_YEARLY')),
      countTable('examinations', (q) => q.eq('exam_type', 'SECOND_EXAM')),
      countTable('examinations', (q) => q.eq('exam_type', 'ANNUAL')),
      countTable('results', (q) => q.eq('status', 'PUBLISHED')),
      countTable('marks', (q) => q.eq('status', 'SUBMITTED')),
      countTable('marks', (q) => q.eq('status', 'DRAFT')),
      countTable('marks', (q) => q.eq('status', 'APPROVED')),
      countTable('results', (q) => q.eq('status', 'APPROVED')),
      sb.from('principal_signature').select('id').eq('is_active', 1).limit(1),
      sb
        .from('academic_sessions')
        .select('id, name, is_current, is_locked')
        .eq('is_current', 1)
        .limit(1),
      fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
        sb
          .from('classes')
          .select('id, name, numeric_order')
          .eq('is_active', 1)
          .order('numeric_order', { ascending: true })
          .order('name', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<{ id: number; current_class_id: number | null; status: string }>((from, to) =>
        sb.from('students').select('id, current_class_id, status').range(from, to)
      ),
      sb
        .from('examinations')
        .select('id, name, exam_type, status, academic_session_id')
        .order('id', { ascending: false })
        .limit(8),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('academic_sessions').select('id, name').range(from, to)
      ),
      sb
        .from('activity_logs')
        .select('id, actor_username, actor_role, action, entity_type, summary, created_at')
        .order('id', { ascending: false })
        .limit(12),
    ]);

    if (sigRowsRes.error) throw new SupabaseQueryError(sigRowsRes.error.message, sigRowsRes.error.code);
    if (currentSessRes.error) throw new SupabaseQueryError(currentSessRes.error.message, currentSessRes.error.code);
    if (examsRes.error) throw new SupabaseQueryError(examsRes.error.message, examsRes.error.code);
    if (recentActRes.error) throw new SupabaseQueryError(recentActRes.error.message, recentActRes.error.code);

    const hasPrincipalSignature = (sigRowsRes.data?.length ?? 0) > 0;
    const currentSession = currentSessRes.data?.[0] ?? null;

    const studentCountsByClass = new Map<number, { active: number; total: number }>();
    for (const st of allStudents) {
      if (!st.current_class_id) continue;
      const cid = Number(st.current_class_id);
      const entry = studentCountsByClass.get(cid) ?? { active: 0, total: 0 };
      entry.total += 1;
      if (st.status === 'ACTIVE') entry.active += 1;
      studentCountsByClass.set(cid, entry);
    }

    const classBreakdown = classes.map((c) => {
      const counts = studentCountsByClass.get(Number(c.id)) ?? { active: 0, total: 0 };
      return {
        id: Number(c.id),
        name: c.name,
        active_count: counts.active,
        total_count: counts.total,
      };
    });

    const sessNameById = new Map(sessionsList.map((s) => [Number(s.id), s.name]));
    const recentExams = examsRes.data ?? [];
    const examIds = recentExams.map((e) => Number(e.id));

    const [examMarksRows, examResultsRows] =
      examIds.length > 0
        ? await Promise.all([
            fetchAllRows<{ examination_id: number; status: string }>((from, to) =>
              sb
                .from('marks')
                .select('examination_id, status')
                .in('examination_id', examIds)
                .range(from, to)
            ),
            fetchAllRows<{ examination_id: number; status: string }>((from, to) =>
              sb
                .from('results')
                .select('examination_id, status')
                .in('examination_id', examIds)
                .eq('status', 'PUBLISHED')
                .range(from, to)
            ),
          ])
        : [[], []];

    const examSummary = recentExams.map((e) => {
      const eid = Number(e.id);
      let draft_marks = 0;
      let submitted_marks = 0;
      let approved_marks = 0;
      for (const m of examMarksRows) {
        if (Number(m.examination_id) !== eid) continue;
        if (m.status === 'DRAFT') draft_marks += 1;
        else if (m.status === 'SUBMITTED') submitted_marks += 1;
        else if (m.status === 'APPROVED') approved_marks += 1;
      }
      let published_results = 0;
      for (const r of examResultsRows) {
        if (Number(r.examination_id) === eid) published_results += 1;
      }
      return {
        id: eid,
        name: e.name,
        exam_type: e.exam_type,
        status: e.status,
        session_name: sessNameById.get(Number(e.academic_session_id)) ?? '',
        draft_marks,
        submitted_marks,
        approved_marks,
        published_results,
      };
    });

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
      currentSession,
      classBreakdown,
      examSummary,
      recentActivities: recentActRes.data ?? [],
    });
  } catch (err) {
    handleRouteError(res, err, 'Unable to load dashboard statistics.');
  }
});

// ---------------------------------------------------------------------------
// ACADEMIC SESSIONS
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/sessions', async (_req, res) => {
  try {
    const sb = getSupabase();
    const syncResult = await syncAutoAdvanceSession();
    if (syncResult.advanced && syncResult.createdName) {
      await logActivity({
        actorUsername: 'system',
        actorRole: 'SYSTEM',
        action: 'AUTO_ADVANCE_SESSION',
        entityType: 'academic_session',
        summary: `Automatically created new academic session "${syncResult.createdName}" for the current calendar year.`,
      });
    }

    const [sessions, enrollments, exams, settingRes] = await Promise.all([
      fetchAllRows<{
        id: number;
        name: string;
        start_date: string | null;
        end_date: string | null;
        is_current: number;
        is_locked: number;
        created_at: string;
      }>((from, to) =>
        sb
          .from('academic_sessions')
          .select('*')
          .order('is_current', { ascending: false })
          .order('name', { ascending: false })
          .range(from, to)
      ),
      fetchAllRows<{ academic_session_id: number }>((from, to) =>
        sb.from('student_enrollments').select('academic_session_id').range(from, to)
      ),
      fetchAllRows<{ academic_session_id: number }>((from, to) =>
        sb.from('examinations').select('academic_session_id').range(from, to)
      ),
      sb.from('school_settings').select('value').eq('key', 'auto_advance_session').maybeSingle(),
    ]);

    if (settingRes.error) throw new SupabaseQueryError(settingRes.error.message, settingRes.error.code);

    const enrollCount = new Map<number, number>();
    for (const e of enrollments) {
      const sid = Number(e.academic_session_id);
      enrollCount.set(sid, (enrollCount.get(sid) ?? 0) + 1);
    }

    const examCount = new Map<number, number>();
    for (const ex of exams) {
      const sid = Number(ex.academic_session_id);
      examCount.set(sid, (examCount.get(sid) ?? 0) + 1);
    }

    const enriched = sessions.map((s) => ({
      ...s,
      enrollment_count: enrollCount.get(Number(s.id)) ?? 0,
      exam_count: examCount.get(Number(s.id)) ?? 0,
    }));

    const autoAdvance = settingRes.data?.value !== '0';
    const sortedByNameDesc = [...sessions].sort((a, b) => b.name.localeCompare(a.name));
    const latestName = sortedByNameDesc[0]?.name ?? null;

    res.json({
      sessions: enriched,
      autoAdvance,
      detectedCalendarSession: getCalendarAcademicSession(),
      suggestedNextSession: computeNextSessionInfo(latestName),
      justAutoAdvanced: syncResult.advanced ? syncResult.createdName : null,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load academic sessions.');
  }
});

adminPeopleRouter.put('/sessions/auto-advance', async (req: AuthedRequest, res) => {
  const { enabled } = req.body ?? {};
  const isEnabled = Boolean(enabled);
  try {
    const sb = getSupabase();
    const { error } = await sb.from('school_settings').upsert(
      {
        key: 'auto_advance_session',
        value: isEnabled ? '1' : '0',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
    if (error) throw new SupabaseQueryError(error.message, error.code);

    await logActivity({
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
    handleRouteError(res, err, 'Failed to update automatic yearly session setting.');
  }
});

adminPeopleRouter.post('/sessions/advance', async (req: AuthedRequest, res) => {
  const {
    name,
    startDate,
    endDate,
    setCurrent = true,
    copyTeacherAssignments = true,
    createDefaultExams = true,
  } = req.body ?? {};

  try {
    const sb = getSupabase();
    const { data: existingRows, error: exErr } = await sb
      .from('academic_sessions')
      .select('id, name, is_current')
      .order('name', { ascending: false });
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);

    const prevCurrent =
      (existingRows ?? []).find((r) => Number(r.is_current) === 1) || existingRows?.[0];
    const suggestion = computeNextSessionInfo(existingRows?.[0]?.name ?? null);

    const cleanName = typeof name === 'string' && name.trim() ? name.trim() : suggestion.name;
    if (cleanName.length < 4 || cleanName.length > 40) {
      res.status(400).json({ error: 'Session name must be between 4 and 40 characters (e.g., 2027-2028).' });
      return;
    }
    const cleanStart =
      typeof startDate === 'string' && startDate.trim() ? startDate.trim() : suggestion.startDate;
    const cleanEnd =
      typeof endDate === 'string' && endDate.trim() ? endDate.trim() : suggestion.endDate;

    const makeCurrent = Boolean(setCurrent) || (existingRows?.length ?? 0) === 0;
    if (makeCurrent) {
      const { error: resetErr } = await sb
        .from('academic_sessions')
        .update({ is_current: 0 })
        .neq('id', 0);
      if (resetErr) throw new SupabaseQueryError(resetErr.message, resetErr.code);
    }

    const { data: created, error: insErr } = await sb
      .from('academic_sessions')
      .insert({
        name: cleanName,
        start_date: cleanStart,
        end_date: cleanEnd,
        is_current: makeCurrent ? 1 : 0,
        is_locked: 0,
      })
      .select('*')
      .single();

    if (insErr) {
      if (isPgUniqueError(insErr)) {
        res.status(409).json({ error: 'An academic session with this name already exists.' });
        return;
      }
      throw new SupabaseQueryError(insErr.message, insErr.code);
    }

    await seedSessionDefaults(Number(created.id), {
      copyTeacherAssignmentsFromSessionId: copyTeacherAssignments
        ? (prevCurrent ? Number(prevCurrent.id) : null)
        : null,
      createDefaultExams: Boolean(createDefaultExams),
    });

    await logActivity({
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
  } catch (err) {
    handleRouteError(res, err, 'Failed to create next-year academic session.');
  }
});

adminPeopleRouter.post('/sessions', async (req: AuthedRequest, res) => {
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
    const sb = getSupabase();
    const { data: existingRows, error: exErr } = await sb
      .from('academic_sessions')
      .select('id, is_current')
      .order('is_current', { ascending: false })
      .order('id', { ascending: false });
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);

    const prevCurrent = existingRows?.[0];
    const makeCurrent = Boolean(isCurrent) || (existingRows?.length ?? 0) === 0;
    if (makeCurrent) {
      const { error: resetErr } = await sb
        .from('academic_sessions')
        .update({ is_current: 0 })
        .neq('id', 0);
      if (resetErr) throw new SupabaseQueryError(resetErr.message, resetErr.code);
    }

    const { data: created, error: insErr } = await sb
      .from('academic_sessions')
      .insert({
        name: cleanName,
        start_date: typeof startDate === 'string' && startDate.trim() ? startDate.trim() : null,
        end_date: typeof endDate === 'string' && endDate.trim() ? endDate.trim() : null,
        is_current: makeCurrent ? 1 : 0,
        is_locked: 0,
      })
      .select('*')
      .single();

    if (insErr) {
      if (isPgUniqueError(insErr)) {
        res.status(409).json({ error: 'An academic session with this name already exists.' });
        return;
      }
      throw new SupabaseQueryError(insErr.message, insErr.code);
    }

    await seedSessionDefaults(Number(created.id), {
      copyTeacherAssignmentsFromSessionId: copyTeacherAssignments
        ? (prevCurrent ? Number(prevCurrent.id) : null)
        : null,
      createDefaultExams: Boolean(createDefaultExams),
    });

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_SESSION',
      entityType: 'academic_session',
      entityId: created.id,
      summary: `Created academic session "${cleanName}".`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ session: created });
  } catch (err) {
    handleRouteError(res, err, 'Failed to create academic session.');
  }
});

adminPeopleRouter.put('/sessions/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  const { name, startDate, endDate, isCurrent, isLocked } = req.body ?? {};
  if (name !== undefined) {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (trimmed.length < 4 || trimmed.length > 40) {
      res.status(400).json({
        error: 'Session name must be between 4 and 40 characters (e.g., 2026-2027 or 2027).',
      });
      return;
    }
  }

  try {
    const sb = getSupabase();
    const { data: existing, error: exErr } = await sb
      .from('academic_sessions')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing) {
      res.status(404).json({ error: 'Academic session not found.' });
      return;
    }

    if (isCurrent === true) {
      const { error: resetErr } = await sb
        .from('academic_sessions')
        .update({ is_current: 0 })
        .neq('id', 0);
      if (resetErr) throw new SupabaseQueryError(resetErr.message, resetErr.code);
    }

    const { data: updated, error: updErr } = await sb
      .from('academic_sessions')
      .update({
        name: typeof name === 'string' && name.trim() ? name.trim() : existing.name,
        start_date:
          startDate !== undefined ? (startDate ? String(startDate).trim() : null) : existing.start_date,
        end_date:
          endDate !== undefined ? (endDate ? String(endDate).trim() : null) : existing.end_date,
        is_current: isCurrent !== undefined ? (isCurrent ? 1 : 0) : existing.is_current,
        is_locked: isLocked !== undefined ? (isLocked ? 1 : 0) : existing.is_locked,
      })
      .eq('id', id)
      .select('*')
      .single();

    if (updErr) {
      if (isPgUniqueError(updErr)) {
        res.status(409).json({ error: 'Another academic session already has that name.' });
        return;
      }
      throw new SupabaseQueryError(updErr.message, updErr.code);
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_SESSION',
      entityType: 'academic_session',
      entityId: id,
      summary: `Updated academic session "${updated.name}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ session: updated });
  } catch (err) {
    handleRouteError(res, err, 'Failed to update academic session.');
  }
});

adminPeopleRouter.delete('/sessions/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  try {
    const sb = getSupabase();
    const total = await countTable('academic_sessions');
    if (total <= 1) {
      res.status(400).json({ error: 'Cannot delete the only remaining academic session. Edit it instead.' });
      return;
    }

    const { data: existing, error: exErr } = await sb
      .from('academic_sessions')
      .select('id, name, is_current')
      .eq('id', id)
      .maybeSingle();
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing) {
      res.status(404).json({ error: 'Academic session not found.' });
      return;
    }

    const [enrolls, marksCount, resultsCount] = await Promise.all([
      countTable('student_enrollments', (q) => q.eq('academic_session_id', id)),
      countTable('marks', (q) => q.eq('academic_session_id', id)),
      countTable('results', (q) => q.eq('academic_session_id', id)),
    ]);

    if (enrolls > 0 || marksCount > 0 || resultsCount > 0) {
      res.status(409).json({
        error: 'This session has student enrollments, marks, or results. Lock it instead of deleting.',
      });
      return;
    }

    await sb.from('teacher_assignments').delete().eq('academic_session_id', id);
    await sb.from('examinations').delete().eq('academic_session_id', id);
    const { error: delErr } = await sb.from('academic_sessions').delete().eq('id', id);
    if (delErr) throw new SupabaseQueryError(delErr.message, delErr.code);

    if (existing.is_current) {
      const { data: nextRows } = await sb
        .from('academic_sessions')
        .select('id')
        .order('name', { ascending: false })
        .limit(1);
      if (nextRows?.[0]) {
        await sb.from('academic_sessions').update({ is_current: 1 }).eq('id', nextRows[0].id);
      }
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'DELETE_SESSION',
      entityType: 'academic_session',
      entityId: id,
      summary: `Deleted empty academic session "${existing.name}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, message: `Deleted session "${existing.name}".` });
  } catch (err) {
    handleRouteError(res, err, 'Failed to delete academic session.');
  }
});

// ---------------------------------------------------------------------------
// CLASSES & SECTIONS
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/classes', async (_req, res) => {
  try {
    const sb = getSupabase();
    const [classes, sections, students, classSubjects, subjects] = await Promise.all([
      fetchAllRows<Record<string, unknown>>((from, to) =>
        sb
          .from('classes')
          .select('*')
          .order('numeric_order', { ascending: true })
          .order('name', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<Record<string, unknown>>((from, to) =>
        sb
          .from('sections')
          .select('*')
          .order('class_id', { ascending: true })
          .order('name', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<{ id: number; current_class_id: number | null; status: string }>((from, to) =>
        sb.from('students').select('id, current_class_id, status').range(from, to)
      ),
      fetchAllRows<{ class_id: number; subject_id: number }>((from, to) =>
        sb.from('class_subjects').select('class_id, subject_id').range(from, to)
      ),
      fetchAllRows<{ id: number; is_archived: number }>((from, to) =>
        sb.from('subjects').select('id, is_archived').eq('is_archived', 0).range(from, to)
      ),
    ]);

    const activeSubjectIds = new Set(subjects.map((s) => Number(s.id)));
    const studentCountMap = new Map<number, { active: number; total: number }>();
    for (const st of students) {
      if (!st.current_class_id) continue;
      const cid = Number(st.current_class_id);
      const entry = studentCountMap.get(cid) ?? { active: 0, total: 0 };
      entry.total += 1;
      if (st.status === 'ACTIVE') entry.active += 1;
      studentCountMap.set(cid, entry);
    }

    const subjCountMap = new Map<number, number>();
    for (const cs of classSubjects) {
      if (!activeSubjectIds.has(Number(cs.subject_id))) continue;
      const cid = Number(cs.class_id);
      subjCountMap.set(cid, (subjCountMap.get(cid) ?? 0) + 1);
    }

    const sectionsByClass = new Map<number, Array<Record<string, unknown>>>();
    for (const sec of sections) {
      const cid = Number(sec.class_id);
      const list = sectionsByClass.get(cid) ?? [];
      list.push(sec);
      sectionsByClass.set(cid, list);
    }

    const enriched = classes.map((c) => {
      const cid = Number(c.id);
      const counts = studentCountMap.get(cid) ?? { active: 0, total: 0 };
      return {
        ...c,
        active_student_count: counts.active,
        total_student_count: counts.total,
        subject_count: subjCountMap.get(cid) ?? 0,
        sections: sectionsByClass.get(cid) ?? [],
      };
    });

    res.json({ classes: enriched });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load classes.');
  }
});

adminPeopleRouter.post('/classes', async (req: AuthedRequest, res) => {
  const { name, numericOrder, description, sections } = req.body ?? {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (cleanName.length < 1 || cleanName.length > 60) {
    res.status(400).json({ error: 'Class name is required (1–60 characters).' });
    return;
  }
  const order = Number.isFinite(Number(numericOrder)) ? Number(numericOrder) : 1;
  const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 250) : '';

  try {
    const sb = getSupabase();
    const { data: created, error: insErr } = await sb
      .from('classes')
      .insert({
        name: cleanName,
        numeric_order: order,
        description: cleanDesc,
        is_active: 1,
      })
      .select('id')
      .single();

    if (insErr) {
      if (isPgUniqueError(insErr)) {
        res.status(409).json({ error: 'A class with this name already exists.' });
        return;
      }
      throw new SupabaseQueryError(insErr.message, insErr.code);
    }

    const classId = Number(created.id);
    const secList: string[] = Array.isArray(sections)
      ? Array.from(new Set(sections.map((s) => String(s).trim().slice(0, 20)).filter(Boolean)))
      : [];

    if (secList.length > 0) {
      await sb.from('sections').upsert(
        secList.map((secName) => ({ class_id: classId, name: secName, is_active: 1 })),
        { onConflict: 'class_id,name', ignoreDuplicates: true }
      );
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_CLASS',
      entityType: 'class',
      entityId: classId,
      summary: `Created class "${cleanName}".`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: classId });
  } catch (err) {
    handleRouteError(res, err, 'Failed to create class.');
  }
});

adminPeopleRouter.put('/classes/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid class ID.' });
    return;
  }
  const { name, numericOrder, description, isActive } = req.body ?? {};
  try {
    const sb = getSupabase();
    const { data: existing, error: exErr } = await sb
      .from('classes')
      .select('id, name, numeric_order, description, is_active')
      .eq('id', id)
      .maybeSingle();
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing) {
      res.status(404).json({ error: 'Class not found.' });
      return;
    }

    const nextName = typeof name === 'string' && name.trim() ? name.trim() : existing.name;
    const { error: updErr } = await sb
      .from('classes')
      .update({
        name: nextName,
        numeric_order:
          numericOrder !== undefined && Number.isFinite(Number(numericOrder))
            ? Number(numericOrder)
            : existing.numeric_order,
        description:
          description !== undefined ? String(description).trim().slice(0, 250) : existing.description,
        is_active: isActive !== undefined ? (isActive ? 1 : 0) : existing.is_active,
      })
      .eq('id', id);

    if (updErr) {
      if (isPgUniqueError(updErr)) {
        res.status(409).json({ error: 'Another class already uses this name.' });
        return;
      }
      throw new SupabaseQueryError(updErr.message, updErr.code);
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_CLASS',
      entityType: 'class',
      entityId: id,
      summary: `Updated class "${nextName}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, 'Failed to update class.');
  }
});

adminPeopleRouter.post('/classes/:classId/sections', async (req: AuthedRequest, res) => {
  const classId = Number(req.params.classId);
  const { name } = req.body ?? {};
  const cleanName = typeof name === 'string' ? name.trim().slice(0, 20) : '';
  if (!Number.isInteger(classId) || classId <= 0 || !cleanName) {
    res.status(400).json({ error: 'Valid class ID and section name are required.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: created, error: insErr } = await sb
      .from('sections')
      .insert({ class_id: classId, name: cleanName, is_active: 1 })
      .select('id')
      .single();

    if (insErr) {
      if (isPgUniqueError(insErr)) {
        res.status(409).json({ error: 'This section already exists in the selected class.' });
        return;
      }
      throw new SupabaseQueryError(insErr.message, insErr.code);
    }

    const secId = Number(created.id);
    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_SECTION',
      entityType: 'section',
      entityId: secId,
      summary: `Added section "${cleanName}" to class #${classId}.`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: secId, class_id: classId, name: cleanName, is_active: 1 });
  } catch (err) {
    handleRouteError(res, err, 'Failed to add section.');
  }
});

adminPeopleRouter.delete('/sections/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid section ID.' });
    return;
  }
  try {
    const sb = getSupabase();
    const [c1, c2, c3] = await Promise.all([
      countTable('students', (q) => q.eq('current_section_id', id)),
      countTable('student_enrollments', (q) => q.eq('section_id', id)),
      countTable('marks', (q) => q.eq('section_id', id)),
    ]);

    if (c1 + c2 + c3 > 0) {
      await sb.from('sections').update({ is_active: 0 }).eq('id', id);
      res.json({
        ok: true,
        archived: true,
        message: 'Section has linked historical records and was deactivated instead of deleted.',
      });
      return;
    }

    await sb.from('sections').delete().eq('id', id);
    res.json({ ok: true, archived: false });
  } catch (err) {
    handleRouteError(res, err, 'Failed to remove section.');
  }
});

// ---------------------------------------------------------------------------
// STUDENT MANAGEMENT
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/students', async (req, res) => {
  try {
    const sb = getSupabase();
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;

    const [students, users, classes, sections, photos, enrollments] = await Promise.all([
      fetchAllRows<Record<string, unknown>>((from, to) =>
        sb.from('students').select('*').range(from, to)
      ),
      fetchAllRows<{ id: number; username: string; is_active: number; last_login_at: string | null }>((from, to) =>
        sb.from('users').select('id, username, is_active, last_login_at').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
        sb.from('classes').select('id, name, numeric_order').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('sections').select('id, name').range(from, to)
      ),
      fetchAllRows<{ student_id: number; uploaded_at: string }>((from, to) =>
        sb.from('student_photographs').select('student_id, uploaded_at').range(from, to)
      ),
      sessionId && Number.isInteger(sessionId)
        ? fetchAllRows<{
            student_id: number;
            class_id: number;
            section_id: number | null;
            roll_number: number;
          }>((from, to) =>
            sb
              .from('student_enrollments')
              .select('student_id, class_id, section_id, roll_number')
              .eq('academic_session_id', sessionId)
              .range(from, to)
          )
        : Promise.resolve([]),
    ]);

    const userMap = new Map(users.map((u) => [Number(u.id), u]));
    const classMap = new Map(classes.map((c) => [Number(c.id), c]));
    const sectionMap = new Map(sections.map((s) => [Number(s.id), s.name]));
    const photoMap = new Map(photos.map((p) => [Number(p.student_id), p.uploaded_at]));
    const studentMap = new Map(students.map((st) => [Number(st.id), st]));

    type StudentRowView = {
      id: number;
      student_code: string;
      user_id: number;
      full_name: string;
      admission_number: string;
      current_class_id: number | null;
      current_section_id: number | null;
      current_roll_number: number | null;
      class_name: string | null;
      section_name: string | null;
      _class_order: number;
      date_of_birth: string | null;
      gender: string | null;
      guardian_name: string;
      mother_name: string;
      guardian_phone: string;
      previous_school: string;
      admission_date: string | null;
      address: string;
      status: string;
      username: string;
      account_active: number;
      last_login_at: string | null;
      has_photo: number;
      photo_updated_at: string | null;
      created_at: string;
    };

    const rawList: StudentRowView[] = [];

    if (sessionId && Number.isInteger(sessionId)) {
      for (const se of enrollments) {
        const st = studentMap.get(Number(se.student_id));
        if (!st) continue;
        const u = userMap.get(Number(st.user_id));
        if (!u) continue;
        const cid = Number(se.class_id);
        const secId = se.section_id ? Number(se.section_id) : null;
        const cls = classMap.get(cid);
        const photoAt = photoMap.get(Number(st.id)) ?? null;
        rawList.push({
          id: Number(st.id),
          student_code: String(st.student_code),
          user_id: Number(st.user_id),
          full_name: String(st.full_name),
          admission_number: String(st.admission_number),
          current_class_id: cid,
          current_section_id: secId,
          current_roll_number: Number(se.roll_number),
          class_name: cls?.name ?? null,
          section_name: secId ? (sectionMap.get(secId) ?? null) : null,
          _class_order: cls?.numeric_order ?? 999,
          date_of_birth: (st.date_of_birth as string | null) ?? null,
          gender: (st.gender as string | null) ?? null,
          guardian_name: String(st.guardian_name ?? ''),
          mother_name: String(st.mother_name ?? ''),
          guardian_phone: String(st.guardian_phone ?? ''),
          previous_school: String(st.previous_school ?? ''),
          admission_date: (st.admission_date as string | null) ?? null,
          address: String(st.address ?? ''),
          status: String(st.status),
          username: u.username,
          account_active: u.is_active,
          last_login_at: u.last_login_at,
          has_photo: photoAt ? 1 : 0,
          photo_updated_at: photoAt,
          created_at: String(st.created_at),
        });
      }
    } else {
      for (const st of students) {
        const u = userMap.get(Number(st.user_id));
        if (!u) continue;
        const cid = st.current_class_id ? Number(st.current_class_id) : null;
        const secId = st.current_section_id ? Number(st.current_section_id) : null;
        const cls = cid ? classMap.get(cid) : undefined;
        const photoAt = photoMap.get(Number(st.id)) ?? null;
        rawList.push({
          id: Number(st.id),
          student_code: String(st.student_code),
          user_id: Number(st.user_id),
          full_name: String(st.full_name),
          admission_number: String(st.admission_number),
          current_class_id: cid,
          current_section_id: secId,
          current_roll_number: st.current_roll_number !== null && st.current_roll_number !== undefined ? Number(st.current_roll_number) : null,
          class_name: cls?.name ?? null,
          section_name: secId ? (sectionMap.get(secId) ?? null) : null,
          _class_order: cls?.numeric_order ?? 999,
          date_of_birth: (st.date_of_birth as string | null) ?? null,
          gender: (st.gender as string | null) ?? null,
          guardian_name: String(st.guardian_name ?? ''),
          mother_name: String(st.mother_name ?? ''),
          guardian_phone: String(st.guardian_phone ?? ''),
          previous_school: String(st.previous_school ?? ''),
          admission_date: (st.admission_date as string | null) ?? null,
          address: String(st.address ?? ''),
          status: String(st.status),
          username: u.username,
          account_active: u.is_active,
          last_login_at: u.last_login_at,
          has_photo: photoAt ? 1 : 0,
          photo_updated_at: photoAt,
          created_at: String(st.created_at),
        });
      }
    }

    const filtered = rawList.filter((r) => {
      if (classId && Number.isInteger(classId) && r.current_class_id !== classId) {
        return false;
      }
      if (status && ['ACTIVE', 'INACTIVE', 'ALUMNI'].includes(status) && r.status !== status) {
        return false;
      }
      if (search) {
        const hay = [
          r.full_name,
          r.admission_number,
          r.username,
          r.student_code,
          r.guardian_name,
          r.mother_name,
          r.guardian_phone,
          r.current_roll_number !== null ? String(r.current_roll_number) : '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (a._class_order !== b._class_order) return a._class_order - b._class_order;
      const secCmp = (a.section_name || '').localeCompare(b.section_name || '');
      if (secCmp !== 0) return secCmp;
      const rollA = a.current_roll_number ?? 999999;
      const rollB = b.current_roll_number ?? 999999;
      if (rollA !== rollB) return rollA - rollB;
      return a.full_name.localeCompare(b.full_name);
    });

    const sanitized = filtered.map(({ _class_order: _ignored, ...rest }) => rest);
    res.json({ students: sanitized });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load students.');
  }
});

adminPeopleRouter.get('/students/export/csv', async (req, res) => {
  try {
    const sb = getSupabase();
    const classId = req.query.classId ? Number(req.query.classId) : null;

    const [students, users, classes, sections] = await Promise.all([
      fetchAllRows<Record<string, unknown>>((from, to) => {
        let q = sb.from('students').select('*');
        if (classId && Number.isInteger(classId)) {
          q = q.eq('current_class_id', classId);
        }
        return q.range(from, to);
      }),
      fetchAllRows<{ id: number; username: string }>((from, to) =>
        sb.from('users').select('id, username').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
        sb.from('classes').select('id, name, numeric_order').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('sections').select('id, name').range(from, to)
      ),
    ]);

    const userMap = new Map(users.map((u) => [Number(u.id), u.username]));
    const classMap = new Map(classes.map((c) => [Number(c.id), c]));
    const sectionMap = new Map(sections.map((s) => [Number(s.id), s.name]));

    const rows = students
      .map((st) => {
        const cls = st.current_class_id ? classMap.get(Number(st.current_class_id)) : undefined;
        const secName = st.current_section_id ? sectionMap.get(Number(st.current_section_id)) ?? '' : '';
        return {
          student_code: st.student_code,
          full_name: String(st.full_name),
          admission_number: st.admission_number,
          class_name: cls?.name ?? '',
          section_name: secName,
          current_roll_number: st.current_roll_number ?? '',
          date_of_birth: st.date_of_birth ?? '',
          gender: st.gender ?? '',
          guardian_name: st.guardian_name ?? '',
          guardian_phone: st.guardian_phone ?? '',
          address: st.address ?? '',
          username: userMap.get(Number(st.user_id)) ?? '',
          status: st.status ?? '',
          _class_order: cls?.numeric_order ?? 999,
        };
      })
      .sort((a, b) => {
        if (a._class_order !== b._class_order) return a._class_order - b._class_order;
        const secCmp = a.section_name.localeCompare(b.section_name);
        if (secCmp !== 0) return secCmp;
        const rollA = Number(a.current_roll_number || 999999);
        const rollB = Number(b.current_roll_number || 999999);
        if (rollA !== rollB) return rollA - rollB;
        return a.full_name.localeCompare(b.full_name);
      });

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
          r.class_name,
          r.section_name,
          r.current_roll_number,
          r.date_of_birth,
          r.gender,
          r.guardian_name,
          r.guardian_phone,
          r.address,
          r.username,
          r.status,
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="berma-students.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
  } catch (err) {
    handleRouteError(res, err, 'Failed to export students CSV.');
  }
});

const defaultPasswordVerifyCache = new Map<
  number,
  { hash: string; defaultPass: string; matchesDefault: boolean }
>();

async function isStudentUsingDefaultPassword(
  userId: number,
  passwordHash: string,
  defaultPass: string
): Promise<boolean> {
  if (!passwordHash || !passwordHash.startsWith('scrypt:') || !defaultPass) {
    return false;
  }
  const cached = defaultPasswordVerifyCache.get(userId);
  if (cached && cached.hash === passwordHash && cached.defaultPass === defaultPass) {
    return cached.matchesDefault;
  }
  const matches = await verifyPasswordAsync(defaultPass, passwordHash);
  defaultPasswordVerifyCache.set(userId, {
    hash: passwordHash,
    defaultPass,
    matchesDefault: matches,
  });
  return matches;
}

async function buildStudentCredentialsRows(filters: {
  search?: string;
  classId?: number | null;
  status?: string;
}) {
  const sb = getSupabase();
  const [students, users, classes, sections, photos] = await Promise.all([
    fetchAllRows<{
      id: number;
      student_code: string;
      user_id: number;
      full_name: string;
      admission_number: string;
      current_class_id: number | null;
      current_section_id: number | null;
      current_roll_number: number | null;
      status: string;
    }>((from, to) =>
      sb
        .from('students')
        .select(
          'id, student_code, user_id, full_name, admission_number, current_class_id, current_section_id, current_roll_number, status'
        )
        .range(from, to)
    ),
    fetchAllRows<{
      id: number;
      username: string;
      password_hash: string;
      is_active: number;
      must_change_password: number;
      last_login_at: string | null;
    }>((from, to) =>
      sb
        .from('users')
        .select('id, username, password_hash, is_active, must_change_password, last_login_at')
        .range(from, to)
    ),
    fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
      sb.from('classes').select('id, name, numeric_order').range(from, to)
    ),
    fetchAllRows<{ id: number; name: string }>((from, to) =>
      sb.from('sections').select('id, name').range(from, to)
    ),
    fetchAllRows<{ student_id: number }>((from, to) =>
      sb.from('student_photographs').select('student_id').range(from, to)
    ),
  ]);

  const userMap = new Map(users.map((u) => [Number(u.id), u]));
  const classMap = new Map(classes.map((c) => [Number(c.id), c]));
  const sectionMap = new Map(sections.map((s) => [Number(s.id), s.name]));
  const photoSet = new Set(photos.map((p) => Number(p.student_id)));

  const search = (filters.search || '').trim().toLowerCase();
  const classId = filters.classId && Number.isInteger(filters.classId) ? filters.classId : null;
  const status = (filters.status || '').trim().toUpperCase();

  const preliminary = students
    .map((st) => {
      const u = userMap.get(Number(st.user_id));
      if (!u) return null;
      const cid = st.current_class_id ? Number(st.current_class_id) : null;
      const secId = st.current_section_id ? Number(st.current_section_id) : null;
      const cls = cid ? classMap.get(cid) : undefined;
      return {
        st,
        u,
        cid,
        secId,
        cls,
        class_name: cls?.name ?? null,
        section_name: secId ? (sectionMap.get(secId) ?? null) : null,
        class_order: cls?.numeric_order ?? 999,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .filter((item) => {
      if (classId && item.cid !== classId) return false;
      if (status && ['ACTIVE', 'INACTIVE', 'ALUMNI'].includes(status) && item.st.status !== status) {
        return false;
      }
      if (search) {
        const hay = [
          item.st.full_name,
          item.st.admission_number,
          item.u.username,
          item.st.student_code,
          item.class_name ?? '',
          item.st.current_roll_number !== null ? String(item.st.current_roll_number) : '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

  preliminary.sort((a, b) => {
    if (a.class_order !== b.class_order) return a.class_order - b.class_order;
    const secCmp = (a.section_name || '').localeCompare(b.section_name || '');
    if (secCmp !== 0) return secCmp;
    const rollA = a.st.current_roll_number ?? 999999;
    const rollB = b.st.current_roll_number ?? 999999;
    if (rollA !== rollB) return rollA - rollB;
    return a.st.full_name.localeCompare(b.st.full_name);
  });

  const BATCH = 20;
  const rows: Array<{
    id: number;
    user_id: number;
    student_code: string;
    full_name: string;
    admission_number: string;
    class_id: number | null;
    class_name: string | null;
    section_name: string | null;
    current_roll_number: number | null;
    status: string;
    account_active: number;
    has_photo: number;
    username: string;
    default_password: string;
    password_display: string | null;
    password_status: 'DEFAULT' | 'CUSTOM_CHANGED' | 'PENDING';
    last_login_at: string | null;
  }> = [];

  for (let i = 0; i < preliminary.length; i += BATCH) {
    const slice = preliminary.slice(i, i + BATCH);
    const verified = await Promise.all(
      slice.map(async (item) => {
        const defaultPass = (
          buildDefaultStudentPassword(String(item.st.admission_number || '')) || 'kgn123'
        ).toLowerCase();
        const hash = String(item.u.password_hash || '');
        if (!hash.startsWith('scrypt:')) {
          return { item, defaultPass, passwordStatus: 'PENDING' as const, passwordDisplay: null };
        }
        const matchesDefault = await isStudentUsingDefaultPassword(
          Number(item.u.id),
          hash,
          defaultPass
        );
        return {
          item,
          defaultPass,
          passwordStatus: matchesDefault ? ('DEFAULT' as const) : ('CUSTOM_CHANGED' as const),
          passwordDisplay: matchesDefault ? defaultPass : null,
        };
      })
    );

    for (const v of verified) {
      rows.push({
        id: Number(v.item.st.id),
        user_id: Number(v.item.st.user_id),
        student_code: String(v.item.st.student_code),
        full_name: String(v.item.st.full_name),
        admission_number: String(v.item.st.admission_number),
        class_id: v.item.cid,
        class_name: v.item.class_name,
        section_name: v.item.section_name,
        current_roll_number:
          v.item.st.current_roll_number !== null && v.item.st.current_roll_number !== undefined
            ? Number(v.item.st.current_roll_number)
            : null,
        status: String(v.item.st.status),
        account_active: Number(v.item.u.is_active),
        has_photo: photoSet.has(Number(v.item.st.id)) ? 1 : 0,
        username: String(v.item.u.username).toLowerCase(),
        default_password: v.defaultPass,
        password_display: v.passwordDisplay,
        password_status: v.passwordStatus,
        last_login_at: v.item.u.last_login_at,
      });
    }
  }

  return rows;
}

adminPeopleRouter.get('/students/credentials', async (req, res) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const credentials = await buildStudentCredentialsRows({ search, classId, status });
    const defaultCount = credentials.filter((c) => c.password_status === 'DEFAULT').length;
    const customCount = credentials.filter((c) => c.password_status === 'CUSTOM_CHANGED').length;
    res.json({
      credentials,
      summary: {
        total: credentials.length,
        defaultCount,
        customCount,
      },
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load student usernames and passwords.');
  }
});

adminPeopleRouter.get('/students/credentials/export/csv', async (req, res) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const credentials = await buildStudentCredentialsRows({ search, classId, status });

    const headers = [
      'Student Name',
      'Class',
      'Section',
      'Roll Number',
      'Admission Number',
      'Username',
      'Password',
      'Password Type',
      'Status',
    ];
    const lines = [headers.map(csvEscape).join(',')];
    for (const c of credentials) {
      lines.push(
        [
          c.full_name,
          c.class_name ?? '',
          c.section_name ?? '',
          c.current_roll_number ?? '',
          c.admission_number,
          c.username,
          c.password_display ?? 'Custom (Changed by Student)',
          c.password_status === 'DEFAULT'
            ? 'Default (kgn + Adm No.)'
            : c.password_status === 'CUSTOM_CHANGED'
              ? 'Custom Changed'
              : 'Pending',
          c.status,
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="kgn-student-user-pass.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
  } catch (err) {
    handleRouteError(res, err, 'Failed to export student user & password list.');
  }
});

adminPeopleRouter.post('/students/import/csv', async (req: AuthedRequest, res) => {
  const { csvText, academicSessionId } = req.body ?? {};
  if (typeof csvText !== 'string' || !csvText.trim()) {
    res.status(400).json({ error: 'CSV content is required.' });
    return;
  }

  try {
    const sb = getSupabase();
    const targetSessionId = academicSessionId
      ? Number(academicSessionId)
      : await getCurrentSessionId();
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

    if (iName === -1 || iAdm === -1 || iClass === -1 || iRoll === -1) {
      res.status(400).json({
        error:
          'Missing required CSV columns. Required: Full Name, Admission Number, Class, Roll Number (Username and Password are optional and auto-generated if omitted).',
      });
      return;
    }

    const [{ data: studentRole }, classes, sections, takenLower] = await Promise.all([
      sb.from('roles').select('id').eq('code', 'STUDENT').single(),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('classes').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; class_id: number; name: string }>((from, to) =>
        sb.from('sections').select('id, class_id, name').range(from, to)
      ),
      loadTakenUsernamesLower(sb),
    ]);

    if (!studentRole) {
      res.status(500).json({ error: 'Student role missing in database.' });
      return;
    }

    const classMap = new Map(classes.map((c) => [c.name.toLowerCase(), Number(c.id)]));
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
      const rawUsername = iUser !== -1 ? (vals[iUser] || '').trim() : '';
      const rawPassword = iPass !== -1 ? (vals[iPass] || '').trim() : '';

      if (!fullName || !admissionNumber || !className) {
        errors.push({ row: lineNum, reason: 'Missing required field(s).' });
        continue;
      }

      const username = (
        rawUsername || pickUniqueStudentUsername(fullName, admissionNumber, takenLower)
      ).toLowerCase();
      const rawOrDefaultPass =
        !rawPassword ||
        rawPassword.toLowerCase() === admissionNumber.trim().toLowerCase()
          ? buildDefaultStudentPassword(admissionNumber)
          : rawPassword;
      const password = rawOrDefaultPass.toLowerCase();

      if (rawUsername) {
        const uErr = validateUsername(username);
        if (uErr) {
          errors.push({ row: lineNum, reason: uErr });
          continue;
        }
        takenLower.add(username.toLowerCase());
      }
      if (!password || password.length < 4 || password.length > 128) {
        errors.push({
          row: lineNum,
          reason: 'Student password must be 4–128 characters.',
        });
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
        const secRow = sections.find(
          (s) => Number(s.class_id) === classId && s.name.toLowerCase() === sectionName.toLowerCase()
        );
        if (!secRow) {
          errors.push({ row: lineNum, reason: `Section "${sectionName}" not found in "${className}".` });
          continue;
        }
        sectionId = Number(secRow.id);
      }

      let createdUserId: number | null = null;
      let createdStudentId: number | null = null;
      try {
        const { data: uData, error: uInsErr } = await sb
          .from('users')
          .insert({
            username,
            full_name: fullName,
            password_hash: hashPassword(password),
            role_id: studentRole.id,
            is_active: 1,
            must_change_password: 0,
          })
          .select('id')
          .single();

        if (uInsErr) throw uInsErr;
        createdUserId = Number(uData.id);

        const studentCode = await nextCode('BRM-S', 'students', 'student_code');
        const { data: stData, error: stInsErr } = await sb
          .from('students')
          .insert({
            student_code: studentCode,
            user_id: createdUserId,
            full_name: fullName,
            admission_number: admissionNumber,
            current_class_id: classId,
            current_section_id: sectionId,
            current_roll_number: rollNum,
            date_of_birth: iDob !== -1 && vals[iDob] ? vals[iDob].trim() : null,
            gender: iGender !== -1 && vals[iGender] ? vals[iGender].trim() : null,
            guardian_name: iGuard !== -1 && vals[iGuard] ? vals[iGuard].trim() : '',
            guardian_phone: iPhone !== -1 && vals[iPhone] ? vals[iPhone].trim() : '',
            address: iAddr !== -1 && vals[iAddr] ? vals[iAddr].trim() : '',
            status: 'ACTIVE',
          })
          .select('id')
          .single();

        if (stInsErr) throw stInsErr;
        createdStudentId = Number(stData.id);

        const { error: enrErr } = await sb.from('student_enrollments').insert({
          student_id: createdStudentId,
          academic_session_id: targetSessionId,
          class_id: classId,
          section_id: sectionId,
          roll_number: rollNum,
          status: 'ENROLLED',
        });

        if (enrErr) throw enrErr;
        imported.push(createdStudentId);
      } catch (err: unknown) {
        if (createdStudentId) {
          await sb.from('students').delete().eq('id', createdStudentId);
        }
        if (createdUserId) {
          await sb.from('users').delete().eq('id', createdUserId);
        }
        const errStr = pgErrorText(err);
        if (errStr.includes('idx_users_username_lower') || errStr.includes('username')) {
          errors.push({ row: lineNum, reason: `Username "${username}" already exists.` });
        } else if (errStr.includes('idx_students_adm_lower') || errStr.includes('admission_number')) {
          errors.push({ row: lineNum, reason: `Admission number "${admissionNumber}" already exists.` });
        } else if (errStr.includes('idx_enrollment_unique_roll')) {
          errors.push({ row: lineNum, reason: `Roll number ${rollNum} is already assigned in ${className}.` });
        } else {
          errors.push({ row: lineNum, reason: 'Duplicate or invalid record.' });
        }
      }
    }

    await logActivity({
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
  } catch (err) {
    handleRouteError(res, err, 'Failed to import students from CSV.');
  }
});

adminPeopleRouter.get('/students/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid student ID.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: st, error: stErr } = await sb
      .from('students')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (stErr) throw new SupabaseQueryError(stErr.message, stErr.code);
    if (!st) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const [
      { data: userRow },
      { data: photoRow },
      classes,
      sections,
      sessions,
      enrollRes,
      resRes,
      exams,
    ] = await Promise.all([
      sb
        .from('users')
        .select('username, is_active, last_login_at')
        .eq('id', Number(st.user_id))
        .maybeSingle(),
      sb
        .from('student_photographs')
        .select('id, uploaded_at')
        .eq('student_id', id)
        .maybeSingle(),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('classes').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('sections').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('academic_sessions').select('id, name').range(from, to)
      ),
      sb
        .from('student_enrollments')
        .select('*')
        .eq('student_id', id)
        .order('id', { ascending: false }),
      sb
        .from('results')
        .select('*')
        .eq('student_id', id)
        .order('id', { ascending: false }),
      fetchAllRows<{ id: number; name: string; exam_type: string }>((from, to) =>
        sb.from('examinations').select('id, name, exam_type').range(from, to)
      ),
    ]);

    const classMap = new Map(classes.map((c) => [Number(c.id), c.name]));
    const secMap = new Map(sections.map((s) => [Number(s.id), s.name]));
    const sessMap = new Map(sessions.map((s) => [Number(s.id), s.name]));
    const examMap = new Map(exams.map((e) => [Number(e.id), e]));

    const student = {
      ...st,
      class_name: st.current_class_id ? classMap.get(Number(st.current_class_id)) ?? null : null,
      section_name: st.current_section_id ? secMap.get(Number(st.current_section_id)) ?? null : null,
      username: userRow?.username ?? '',
      account_active: userRow?.is_active ?? 0,
      last_login_at: userRow?.last_login_at ?? null,
      has_photo: photoRow ? 1 : 0,
      photo_updated_at: photoRow?.uploaded_at ?? null,
    };

    const enrollments = (enrollRes.data ?? []).map((se) => ({
      ...se,
      session_name: sessMap.get(Number(se.academic_session_id)) ?? '',
      class_name: classMap.get(Number(se.class_id)) ?? '',
      section_name: se.section_id ? secMap.get(Number(se.section_id)) ?? null : null,
    }));

    const results = (resRes.data ?? []).map((r) => {
      const ex = examMap.get(Number(r.examination_id));
      return {
        ...r,
        examination_name: ex?.name ?? '',
        exam_type: ex?.exam_type ?? '',
        session_name: sessMap.get(Number(r.academic_session_id)) ?? '',
        class_name: classMap.get(Number(r.class_id)) ?? '',
      };
    });

    res.json({ student, enrollments, results });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load student details.');
  }
});

adminPeopleRouter.post('/students', async (req: AuthedRequest, res) => {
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
    autoUsername,
    password,
    photoDataUrl,
  } = req.body ?? {};

  const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
  const cleanAdm = typeof admissionNumber === 'string' ? admissionNumber.trim() : '';
  const rawUser = typeof username === 'string' ? username.trim().toLowerCase() : '';
  const shouldAutoResolveUser = !rawUser || autoUsername === true;
  const cleanPass = (
    typeof password === 'string' && password.length > 0
      ? password
      : buildDefaultStudentPassword(cleanAdm)
  ).toLowerCase();
  const cid = Number(classId);
  const sid = sectionId ? Number(sectionId) : null;
  const parsedRoll =
    rollNumber !== undefined && rollNumber !== null && String(rollNumber).trim() !== ''
      ? Number(rollNumber)
      : null;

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
  if (!shouldAutoResolveUser) {
    const uErr = validateUsername(rawUser);
    if (uErr) {
      res.status(400).json({ error: uErr });
      return;
    }
  }
  if (typeof cleanPass !== 'string' || cleanPass.length < 4 || cleanPass.length > 128) {
    res.status(400).json({ error: 'Initial student password must be 4–128 characters.' });
    return;
  }

  let savedPhoto: { filename: string; mimeType: string; fileSize: number } | null = null;
  let createdUserId: number | null = null;
  let createdStudentId: number | null = null;

  try {
    const sb = getSupabase();
    const sessId = academicSessionId ? Number(academicSessionId) : await getCurrentSessionId();
    if (!sessId) {
      res.status(400).json({ error: 'Please create an Academic Session first.' });
      return;
    }

    if (sid !== null) {
      const { data: secCheck, error: secErr } = await sb
        .from('sections')
        .select('id')
        .eq('id', sid)
        .eq('class_id', cid)
        .maybeSingle();
      if (secErr) throw new SupabaseQueryError(secErr.message, secErr.code);
      if (!secCheck) {
        res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
        return;
      }
    }

    if (typeof photoDataUrl === 'string' && photoDataUrl.trim()) {
      try {
        savedPhoto = await saveBase64Image('students', photoDataUrl.trim());
      } catch (err: unknown) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid photograph.' });
        return;
      }
    }

    let roll = parsedRoll;
    if (roll === null) {
      let q = sb
        .from('student_enrollments')
        .select('roll_number')
        .eq('academic_session_id', sessId)
        .eq('class_id', cid);
      q = sid !== null ? q.eq('section_id', sid) : q.is('section_id', null);
      const { data: maxRows, error: maxErr } = await q
        .order('roll_number', { ascending: false })
        .limit(1);
      if (maxErr) throw new SupabaseQueryError(maxErr.message, maxErr.code);
      roll = (maxRows?.[0]?.roll_number ? Number(maxRows[0].roll_number) : 0) + 1;
    }

    const cleanUser = (
      shouldAutoResolveUser
        ? await resolveUniqueStudentUsername(sb, cleanName, cleanAdm)
        : rawUser
    ).toLowerCase();

    const uErr = validateUsername(cleanUser);
    if (uErr) {
      res.status(400).json({ error: uErr });
      return;
    }

    const { data: roleRow, error: roleErr } = await sb
      .from('roles')
      .select('id')
      .eq('code', 'STUDENT')
      .single();
    if (roleErr || !roleRow) throw new SupabaseQueryError(roleErr?.message || 'Student role missing.');

    const { data: userRow, error: uInsErr } = await sb
      .from('users')
      .insert({
        username: cleanUser,
        full_name: cleanName,
        password_hash: hashPassword(cleanPass),
        role_id: roleRow.id,
        is_active: 1,
        must_change_password: 0,
      })
      .select('id')
      .single();

    if (uInsErr) throw uInsErr;
    createdUserId = Number(userRow.id);

    const studentCode = await nextCode('KGN-S', 'students', 'student_code');
    const { data: stRow, error: stInsErr } = await sb
      .from('students')
      .insert({
        student_code: studentCode,
        user_id: createdUserId,
        full_name: cleanName,
        admission_number: cleanAdm,
        current_class_id: cid,
        current_section_id: sid,
        current_roll_number: roll,
        date_of_birth: typeof dateOfBirth === 'string' && dateOfBirth.trim() ? dateOfBirth.trim() : null,
        gender: typeof gender === 'string' && gender.trim() ? gender.trim() : null,
        guardian_name: typeof guardianName === 'string' ? guardianName.trim().slice(0, 120) : '',
        mother_name: typeof motherName === 'string' ? motherName.trim().slice(0, 120) : '',
        guardian_phone: typeof guardianPhone === 'string' ? guardianPhone.trim().slice(0, 40) : '',
        previous_school: typeof previousSchool === 'string' ? previousSchool.trim().slice(0, 160) : '',
        admission_date: typeof admissionDate === 'string' && admissionDate.trim() ? admissionDate.trim() : null,
        address: typeof address === 'string' ? address.trim().slice(0, 300) : '',
        status: 'ACTIVE',
      })
      .select('id')
      .single();

    if (stInsErr) throw stInsErr;
    createdStudentId = Number(stRow.id);

    const { error: enrErr } = await sb.from('student_enrollments').insert({
      student_id: createdStudentId,
      academic_session_id: sessId,
      class_id: cid,
      section_id: sid,
      roll_number: roll,
      status: 'ENROLLED',
    });
    if (enrErr) throw enrErr;

    if (savedPhoto) {
      const { error: photoErr } = await sb.from('student_photographs').insert({
        student_id: createdStudentId,
        storage_filename: savedPhoto.filename,
        mime_type: savedPhoto.mimeType,
        file_size: savedPhoto.fileSize,
        uploaded_by: req.auth!.userId,
      });
      if (photoErr) throw photoErr;
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_STUDENT',
      entityType: 'student',
      entityId: createdStudentId,
      summary: `Added student "${cleanName}" (Admission: ${cleanAdm}).`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      id: createdStudentId,
      rollNumber: roll,
      username: cleanUser,
      studentCode,
    });
  } catch (err: unknown) {
    const sb = getSupabase();
    if (createdStudentId) {
      await sb.from('student_enrollments').delete().eq('student_id', createdStudentId);
      await sb.from('students').delete().eq('id', createdStudentId);
    }
    if (createdUserId) {
      await sb.from('users').delete().eq('id', createdUserId);
    }
    if (savedPhoto) await deleteMediaFile('students', savedPhoto.filename);

    const errStr = pgErrorText(err);
    if (isPgUniqueError(err)) {
      if (errStr.includes('idx_users_username_lower') || errStr.includes('username')) {
        res.status(409).json({ error: 'Username is already taken.' });
        return;
      }
      if (errStr.includes('idx_students_adm_lower') || errStr.includes('admission_number')) {
        res.status(409).json({ error: 'Admission number already exists.' });
        return;
      }
      if (errStr.includes('idx_enrollment_unique_roll')) {
        res.status(409).json({
          error: 'This roll number is already assigned in the selected class/section for this academic session.',
        });
        return;
      }
    }
    handleRouteError(res, err, 'Failed to create student.');
  }
});

adminPeopleRouter.put('/students/:id', async (req: AuthedRequest, res) => {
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
    const sb = getSupabase();
    const { data: existing, error: exErr } = await sb
      .from('students')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const cleanName =
      typeof fullName === 'string' && fullName.trim() ? fullName.trim() : String(existing.full_name);
    const cleanAdm =
      typeof admissionNumber === 'string' && admissionNumber.trim()
        ? admissionNumber.trim()
        : String(existing.admission_number);
    const nextClassId = classId !== undefined ? Number(classId) : Number(existing.current_class_id);
    const nextSectionId =
      sectionId !== undefined
        ? sectionId
          ? Number(sectionId)
          : null
        : (existing.current_section_id as number | null);
    const nextRoll =
      rollNumber !== undefined ? Number(rollNumber) : Number(existing.current_roll_number);
    const nextStatus =
      typeof status === 'string' && ['ACTIVE', 'INACTIVE', 'ALUMNI'].includes(status)
        ? status
        : String(existing.status);

    if (nextSectionId !== null) {
      const { data: secCheck, error: secErr } = await sb
        .from('sections')
        .select('id')
        .eq('id', nextSectionId)
        .eq('class_id', nextClassId)
        .maybeSingle();
      if (secErr) throw new SupabaseQueryError(secErr.message, secErr.code);
      if (!secCheck) {
        res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const userId = Number(existing.user_id);

    if (typeof username === 'string' && username.trim()) {
      const normalizedUsername = username.trim().toLowerCase();
      const uErr = validateUsername(normalizedUsername);
      if (uErr) {
        res.status(400).json({ error: uErr });
        return;
      }
      const { error: uUpdErr } = await sb
        .from('users')
        .update({
          username: normalizedUsername,
          full_name: cleanName,
          is_active: nextStatus === 'ACTIVE' ? 1 : 0,
          updated_at: nowIso,
        })
        .eq('id', userId);
      if (uUpdErr) {
        if (isPgUniqueError(uUpdErr)) {
          res.status(409).json({ error: 'Username is already in use.' });
          return;
        }
        throw new SupabaseQueryError(uUpdErr.message, uUpdErr.code);
      }
    } else {
      const { error: uUpdErr } = await sb
        .from('users')
        .update({
          full_name: cleanName,
          is_active: nextStatus === 'ACTIVE' ? 1 : 0,
          updated_at: nowIso,
        })
        .eq('id', userId);
      if (uUpdErr) throw new SupabaseQueryError(uUpdErr.message, uUpdErr.code);
    }

    if (nextStatus !== 'ACTIVE') {
      await revokeUserSessions(userId);
    }

    const { error: stUpdErr } = await sb
      .from('students')
      .update({
        full_name: cleanName,
        admission_number: cleanAdm,
        current_class_id: nextClassId,
        current_section_id: nextSectionId,
        current_roll_number: nextRoll,
        date_of_birth:
          dateOfBirth !== undefined
            ? dateOfBirth
              ? String(dateOfBirth).trim()
              : null
            : existing.date_of_birth,
        gender: gender !== undefined ? (gender ? String(gender).trim() : null) : existing.gender,
        guardian_name:
          guardianName !== undefined
            ? String(guardianName).trim().slice(0, 120)
            : String(existing.guardian_name ?? ''),
        mother_name:
          motherName !== undefined
            ? String(motherName).trim().slice(0, 120)
            : String(existing.mother_name ?? ''),
        guardian_phone:
          guardianPhone !== undefined
            ? String(guardianPhone).trim().slice(0, 40)
            : String(existing.guardian_phone ?? ''),
        previous_school:
          previousSchool !== undefined
            ? String(previousSchool).trim().slice(0, 160)
            : String(existing.previous_school ?? ''),
        admission_date:
          admissionDate !== undefined
            ? admissionDate
              ? String(admissionDate).trim()
              : null
            : existing.admission_date,
        address:
          address !== undefined ? String(address).trim().slice(0, 300) : String(existing.address ?? ''),
        status: nextStatus,
        updated_at: nowIso,
      })
      .eq('id', id);

    if (stUpdErr) {
      if (isPgUniqueError(stUpdErr)) {
        res.status(409).json({ error: 'Admission number is already in use.' });
        return;
      }
      throw new SupabaseQueryError(stUpdErr.message, stUpdErr.code);
    }

    // Update ONLY the current academic session enrollment (never overwrite locked historical sessions)
    const currentSessId = await getCurrentSessionId();
    if (currentSessId && Number.isInteger(nextClassId) && Number.isInteger(nextRoll) && nextRoll > 0) {
      const { data: curEnroll } = await sb
        .from('student_enrollments')
        .select('id')
        .eq('student_id', id)
        .eq('academic_session_id', currentSessId)
        .maybeSingle();

      if (curEnroll) {
        const { error: eUpdErr } = await sb
          .from('student_enrollments')
          .update({
            class_id: nextClassId,
            section_id: nextSectionId,
            roll_number: nextRoll,
          })
          .eq('id', curEnroll.id);
        if (eUpdErr) {
          if (isPgUniqueError(eUpdErr)) {
            res.status(409).json({
              error: 'Roll number is already taken in this class/section for the current session.',
            });
            return;
          }
          throw new SupabaseQueryError(eUpdErr.message, eUpdErr.code);
        }
      } else {
        const { error: eInsErr } = await sb.from('student_enrollments').insert({
          student_id: id,
          academic_session_id: currentSessId,
          class_id: nextClassId,
          section_id: nextSectionId,
          roll_number: nextRoll,
          status: 'ENROLLED',
        });
        if (eInsErr) {
          if (isPgUniqueError(eInsErr)) {
            res.status(409).json({
              error: 'Roll number is already taken in this class/section for the current session.',
            });
            return;
          }
          throw new SupabaseQueryError(eInsErr.message, eInsErr.code);
        }
      }
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_STUDENT',
      entityType: 'student',
      entityId: id,
      summary: `Updated student "${cleanName}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, 'Failed to update student.');
  }
});

adminPeopleRouter.post('/students/:id/status', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { status } = req.body ?? {};
  if (!Number.isInteger(id) || id <= 0 || !['ACTIVE', 'INACTIVE', 'ALUMNI'].includes(status)) {
    res.status(400).json({ error: 'Invalid student ID or status.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: st, error: stErr } = await sb
      .from('students')
      .select('user_id, full_name')
      .eq('id', id)
      .maybeSingle();
    if (stErr) throw new SupabaseQueryError(stErr.message, stErr.code);
    if (!st) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    await sb.from('students').update({ status, updated_at: nowIso }).eq('id', id);
    await sb
      .from('users')
      .update({ is_active: status === 'ACTIVE' ? 1 : 0, updated_at: nowIso })
      .eq('id', st.user_id);

    if (status !== 'ACTIVE') {
      await revokeUserSessions(Number(st.user_id));
    }

    await logActivity({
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
    handleRouteError(res, err, 'Failed to update student status.');
  }
});

adminPeopleRouter.post('/students/:id/photo', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { photoDataUrl } = req.body ?? {};
  if (!Number.isInteger(id) || id <= 0 || typeof photoDataUrl !== 'string') {
    res.status(400).json({ error: 'Valid student ID and image data are required.' });
    return;
  }

  let saved: { filename: string; mimeType: string; fileSize: number } | null = null;
  try {
    const sb = getSupabase();
    const { data: st, error: stErr } = await sb
      .from('students')
      .select('id, full_name')
      .eq('id', id)
      .maybeSingle();
    if (stErr) throw new SupabaseQueryError(stErr.message, stErr.code);
    if (!st) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    try {
      saved = await saveBase64Image('students', photoDataUrl);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid image upload.' });
      return;
    }

    const { data: prev } = await sb
      .from('student_photographs')
      .select('storage_filename')
      .eq('student_id', id)
      .maybeSingle();

    const { error: upsErr } = await sb.from('student_photographs').upsert(
      {
        student_id: id,
        storage_filename: saved.filename,
        mime_type: saved.mimeType,
        file_size: saved.fileSize,
        uploaded_by: req.auth!.userId,
        uploaded_at: new Date().toISOString(),
      },
      { onConflict: 'student_id' }
    );
    if (upsErr) throw new SupabaseQueryError(upsErr.message, upsErr.code);

    if (prev?.storage_filename) {
      await deleteMediaFile('students', prev.storage_filename);
    }

    await logActivity({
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
    if (saved) await deleteMediaFile('students', saved.filename);
    handleRouteError(res, err, 'Failed to save student photograph.');
  }
});

adminPeopleRouter.delete('/students/:id/photo', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid student ID.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: prev } = await sb
      .from('student_photographs')
      .select('storage_filename')
      .eq('student_id', id)
      .maybeSingle();

    await sb.from('student_photographs').delete().eq('student_id', id);
    if (prev?.storage_filename) {
      await deleteMediaFile('students', prev.storage_filename);
    }

    await logActivity({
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
    handleRouteError(res, err, 'Failed to remove student photograph.');
  }
});

// Admin password reset for any Student or Teacher user
adminPeopleRouter.post('/users/:userId/reset-password', async (req: AuthedRequest, res) => {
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
    const sb = getSupabase();
    const { data: target, error: tErr } = await sb
      .from('users')
      .select('id, username, role_id')
      .eq('id', userId)
      .maybeSingle();
    if (tErr) throw new SupabaseQueryError(tErr.message, tErr.code);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const { data: roleRow } = await sb
      .from('roles')
      .select('code')
      .eq('id', Number(target.role_id))
      .maybeSingle();

    const { error: updErr } = await sb
      .from('users')
      .update({
        password_hash: hashPassword(cleanPass),
        must_change_password: 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);
    if (updErr) throw new SupabaseQueryError(updErr.message, updErr.code);

    await revokeUserSessions(
      userId,
      userId === req.auth!.userId ? req.auth!.sessionTokenHash : undefined
    );

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'ADMIN_RESET_PASSWORD',
      entityType: 'user',
      entityId: userId,
      summary: `Reset password for ${roleRow?.code || 'USER'} account "${target.username}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, message: `Password reset for "${target.username}".` });
  } catch (err) {
    handleRouteError(res, err, 'Failed to reset password.');
  }
});

// Reset a student's password back to standard lowercase kgn + Admission No.
adminPeopleRouter.post('/students/:id/reset-default-password', async (req: AuthedRequest, res) => {
  const studentId = Number(req.params.id);
  if (!Number.isInteger(studentId) || studentId <= 0) {
    res.status(400).json({ error: 'Invalid student ID.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: st, error: stErr } = await sb
      .from('students')
      .select('id, user_id, full_name, admission_number')
      .eq('id', studentId)
      .maybeSingle();
    if (stErr) throw new SupabaseQueryError(stErr.message, stErr.code);
    if (!st) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const userId = Number(st.user_id);
    const { data: uRow, error: uErr } = await sb
      .from('users')
      .select('id, username')
      .eq('id', userId)
      .maybeSingle();
    if (uErr) throw new SupabaseQueryError(uErr.message, uErr.code);
    if (!uRow) {
      res.status(404).json({ error: 'Linked user account not found.' });
      return;
    }

    const defaultPass = (
      buildDefaultStudentPassword(String(st.admission_number || '')) || 'kgn123'
    ).toLowerCase();
    const newHash = hashPassword(defaultPass);

    const { error: updErr } = await sb
      .from('users')
      .update({
        password_hash: newHash,
        must_change_password: 0,
        is_active: 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);
    if (updErr) throw new SupabaseQueryError(updErr.message, updErr.code);

    defaultPasswordVerifyCache.set(userId, {
      hash: newHash,
      defaultPass,
      matchesDefault: true,
    });

    await revokeUserSessions(userId);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'RESET_STUDENT_DEFAULT_PASSWORD',
      entityType: 'student',
      entityId: studentId,
      summary: `Reset "${st.full_name}" (${uRow.username}) back to default lowercase password.`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      username: String(uRow.username).toLowerCase(),
      defaultPassword: defaultPass,
      message: `Password reset to ${defaultPass} for ${uRow.username}.`,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to reset student password to default.');
  }
});

// ---------------------------------------------------------------------------
// TEACHER MANAGEMENT
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/teachers', async (req, res) => {
  try {
    const sb = getSupabase();
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
    const includeRemoved = req.query.includeRemoved === '1';

    const [teachers, users, marksEnteredRows, assignments, subjects, classes, sections, sessions] =
      await Promise.all([
        fetchAllRows<Record<string, unknown>>((from, to) =>
          sb.from('teachers').select('*').order('full_name', { ascending: true }).range(from, to)
        ),
        fetchAllRows<{ id: number; username: string; is_active: number; last_login_at: string | null }>(
          (from, to) =>
            sb.from('users').select('id, username, is_active, last_login_at').range(from, to)
        ),
        fetchAllRows<{ entered_by: number | null }>((from, to) =>
          sb.from('marks').select('entered_by').not('entered_by', 'is', null).range(from, to)
        ),
        fetchAllRows<Record<string, unknown>>((from, to) =>
          sb.from('teacher_assignments').select('*').eq('is_active', 1).range(from, to)
        ),
        fetchAllRows<{ id: number; name: string; code: string }>((from, to) =>
          sb.from('subjects').select('id, name, code').range(from, to)
        ),
        fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
          sb.from('classes').select('id, name, numeric_order').range(from, to)
        ),
        fetchAllRows<{ id: number; name: string }>((from, to) =>
          sb.from('sections').select('id, name').range(from, to)
        ),
        fetchAllRows<{ id: number; name: string; is_current: number }>((from, to) =>
          sb.from('academic_sessions').select('id, name, is_current').range(from, to)
        ),
      ]);

    const userMap = new Map(users.map((u) => [Number(u.id), u]));
    const marksByUser = new Map<number, number>();
    for (const m of marksEnteredRows) {
      if (!m.entered_by) continue;
      const uid = Number(m.entered_by);
      marksByUser.set(uid, (marksByUser.get(uid) ?? 0) + 1);
    }

    const subjMap = new Map(subjects.map((s) => [Number(s.id), s]));
    const classMap = new Map(classes.map((c) => [Number(c.id), c]));
    const secMap = new Map(sections.map((s) => [Number(s.id), s.name]));
    const sessMap = new Map(sessions.map((s) => [Number(s.id), s]));

    const byTeacher = new Map<number, Array<Record<string, unknown>>>();
    const enrichedAssignments = assignments
      .map((a) => {
        const sub = subjMap.get(Number(a.subject_id));
        const cls = classMap.get(Number(a.class_id));
        const sess = sessMap.get(Number(a.academic_session_id));
        const secName = a.section_id ? secMap.get(Number(a.section_id)) ?? null : null;
        return {
          id: Number(a.id),
          teacher_id: Number(a.teacher_id),
          subject_id: Number(a.subject_id),
          class_id: Number(a.class_id),
          section_id: a.section_id ? Number(a.section_id) : null,
          academic_session_id: Number(a.academic_session_id),
          subject_name: sub?.name ?? '',
          subject_code: sub?.code ?? '',
          class_name: cls?.name ?? '',
          section_name: secName,
          session_name: sess?.name ?? '',
          is_current: sess?.is_current ?? 0,
          _class_order: cls?.numeric_order ?? 999,
        };
      })
      .sort((a, b) => {
        if (b.is_current !== a.is_current) return b.is_current - a.is_current;
        const sCmp = a.subject_name.localeCompare(b.subject_name);
        if (sCmp !== 0) return sCmp;
        return a._class_order - b._class_order;
      });

    for (const { _class_order: _ignored, ...a } of enrichedAssignments) {
      const tid = Number(a.teacher_id);
      const arr = byTeacher.get(tid) ?? [];
      arr.push(a);
      byTeacher.set(tid, arr);
    }

    const filteredTeachers = teachers
      .map((t) => {
        const u = userMap.get(Number(t.user_id));
        if (!u) return null;
        return {
          id: Number(t.id),
          teacher_code: String(t.teacher_code),
          user_id: Number(t.user_id),
          full_name: String(t.full_name),
          qualification: String(t.qualification ?? ''),
          phone: String(t.phone ?? ''),
          email: String(t.email ?? ''),
          address: String(t.address ?? ''),
          status: String(t.status),
          has_photo: t.photo_filename ? 1 : 0,
          username: u.username,
          account_active: u.is_active,
          last_login_at: u.last_login_at,
          historical_marks_count: marksByUser.get(Number(t.user_id)) ?? 0,
          created_at: t.created_at,
          assignments: byTeacher.get(Number(t.id)) ?? [],
        };
      })
      .filter((t): t is NonNullable<typeof t> => {
        if (!t) return false;
        if (!includeRemoved && t.status === 'REMOVED') return false;
        if (status && ['ACTIVE', 'INACTIVE', 'REMOVED'].includes(status) && t.status !== status) {
          return false;
        }
        if (search) {
          const hay = [
            t.full_name,
            t.email,
            t.phone,
            t.username,
            t.teacher_code,
            t.qualification,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

    res.json({ teachers: filteredTeachers });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load teachers.');
  }
});

adminPeopleRouter.post('/teachers', async (req: AuthedRequest, res) => {
  const { fullName, qualification, phone, email, address, username, password, photoDataUrl } =
    req.body ?? {};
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
  let createdUserId: number | null = null;

  try {
    const sb = getSupabase();
    if (typeof photoDataUrl === 'string' && photoDataUrl.trim()) {
      try {
        savedPhoto = await saveBase64Image('teachers', photoDataUrl.trim());
      } catch (err: unknown) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid photograph.' });
        return;
      }
    }

    const { data: roleRow, error: rErr } = await sb
      .from('roles')
      .select('id')
      .eq('code', 'TEACHER')
      .single();
    if (rErr || !roleRow) throw new SupabaseQueryError(rErr?.message || 'Teacher role missing.');

    const { data: uRow, error: uInsErr } = await sb
      .from('users')
      .insert({
        username: cleanUser,
        email: cleanEmail || null,
        full_name: cleanName,
        password_hash: hashPassword(cleanPass),
        role_id: roleRow.id,
        is_active: 1,
        must_change_password: 0,
      })
      .select('id')
      .single();
    if (uInsErr) throw uInsErr;
    createdUserId = Number(uRow.id);

    const teacherCode = await nextCode('BRM-T', 'teachers', 'teacher_code');
    const { data: tRow, error: tInsErr } = await sb
      .from('teachers')
      .insert({
        teacher_code: teacherCode,
        user_id: createdUserId,
        full_name: cleanName,
        qualification: typeof qualification === 'string' ? qualification.trim().slice(0, 120) : '',
        phone: typeof phone === 'string' ? phone.trim().slice(0, 40) : '',
        email: cleanEmail,
        address: typeof address === 'string' ? address.trim().slice(0, 300) : '',
        photo_filename: savedPhoto?.filename ?? null,
        photo_mime_type: savedPhoto?.mimeType ?? null,
        status: 'ACTIVE',
      })
      .select('id')
      .single();
    if (tInsErr) throw tInsErr;

    const teacherId = Number(tRow.id);
    await logActivity({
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
    if (createdUserId) {
      await getSupabase().from('users').delete().eq('id', createdUserId);
    }
    if (savedPhoto) await deleteMediaFile('teachers', savedPhoto.filename);

    const errStr = pgErrorText(err);
    if (isPgUniqueError(err) && (errStr.includes('idx_users_username_lower') || errStr.includes('username'))) {
      res.status(409).json({ error: 'Username is already taken.' });
      return;
    }
    handleRouteError(res, err, 'Failed to create teacher.');
  }
});

adminPeopleRouter.put('/teachers/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid teacher ID.' });
    return;
  }
  const { fullName, qualification, phone, email, address, username, status } = req.body ?? {};
  try {
    const sb = getSupabase();
    const { data: existing, error: exErr } = await sb
      .from('teachers')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }

    const nextName =
      typeof fullName === 'string' && fullName.trim() ? fullName.trim() : String(existing.full_name);
    const nextEmail = email !== undefined ? String(email).trim() : String(existing.email ?? '');
    const nextStatus =
      typeof status === 'string' && ['ACTIVE', 'INACTIVE', 'REMOVED'].includes(status)
        ? status
        : String(existing.status);

    if (nextEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }

    const userId = Number(existing.user_id);
    const nowIso = new Date().toISOString();

    if (typeof username === 'string' && username.trim()) {
      const uErr = validateUsername(username.trim());
      if (uErr) {
        res.status(400).json({ error: uErr });
        return;
      }
      const { error: uUpdErr } = await sb
        .from('users')
        .update({
          username: username.trim(),
          email: nextEmail || null,
          full_name: nextName,
          is_active: nextStatus === 'ACTIVE' ? 1 : 0,
          updated_at: nowIso,
        })
        .eq('id', userId);
      if (uUpdErr) {
        if (isPgUniqueError(uUpdErr)) {
          res.status(409).json({ error: 'Username is already in use.' });
          return;
        }
        throw new SupabaseQueryError(uUpdErr.message, uUpdErr.code);
      }
    } else {
      const { error: uUpdErr } = await sb
        .from('users')
        .update({
          email: nextEmail || null,
          full_name: nextName,
          is_active: nextStatus === 'ACTIVE' ? 1 : 0,
          updated_at: nowIso,
        })
        .eq('id', userId);
      if (uUpdErr) throw new SupabaseQueryError(uUpdErr.message, uUpdErr.code);
    }

    if (nextStatus !== 'ACTIVE') {
      await revokeUserSessions(userId);
    }

    const { error: tUpdErr } = await sb
      .from('teachers')
      .update({
        full_name: nextName,
        qualification:
          qualification !== undefined
            ? String(qualification).trim().slice(0, 120)
            : String(existing.qualification ?? ''),
        phone: phone !== undefined ? String(phone).trim().slice(0, 40) : String(existing.phone ?? ''),
        email: nextEmail,
        address:
          address !== undefined ? String(address).trim().slice(0, 300) : String(existing.address ?? ''),
        status: nextStatus,
        updated_at: nowIso,
      })
      .eq('id', id);
    if (tUpdErr) throw new SupabaseQueryError(tUpdErr.message, tUpdErr.code);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_TEACHER',
      entityType: 'teacher',
      entityId: id,
      summary: `Updated teacher "${nextName}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, 'Failed to update teacher.');
  }
});

adminPeopleRouter.post('/teachers/:id/photo', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { photoDataUrl } = req.body ?? {};
  if (!Number.isInteger(id) || id <= 0 || typeof photoDataUrl !== 'string') {
    res.status(400).json({ error: 'Valid teacher ID and image data are required.' });
    return;
  }

  let saved: { filename: string; mimeType: string; fileSize: number } | null = null;
  try {
    const sb = getSupabase();
    const { data: existing, error: exErr } = await sb
      .from('teachers')
      .select('id, full_name, photo_filename')
      .eq('id', id)
      .maybeSingle();
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }

    try {
      saved = await saveBase64Image('teachers', photoDataUrl);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid image upload.' });
      return;
    }

    const { error: updErr } = await sb
      .from('teachers')
      .update({
        photo_filename: saved.filename,
        photo_mime_type: saved.mimeType,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (updErr) throw new SupabaseQueryError(updErr.message, updErr.code);

    if (existing.photo_filename) {
      await deleteMediaFile('teachers', existing.photo_filename);
    }
    res.json({ ok: true, hasPhoto: true });
  } catch (err) {
    if (saved) await deleteMediaFile('teachers', saved.filename);
    handleRouteError(res, err, 'Failed to save teacher photograph.');
  }
});

adminPeopleRouter.delete('/teachers/:id/photo', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid teacher ID.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: existing } = await sb
      .from('teachers')
      .select('photo_filename')
      .eq('id', id)
      .maybeSingle();

    await sb
      .from('teachers')
      .update({
        photo_filename: null,
        photo_mime_type: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (existing?.photo_filename) {
      await deleteMediaFile('teachers', existing.photo_filename);
    }
    res.json({ ok: true, hasPhoto: false });
  } catch (err) {
    handleRouteError(res, err, 'Failed to remove teacher photograph.');
  }
});

// Safe removal / deactivation — NEVER deletes historical examination marks or student results!
adminPeopleRouter.post('/teachers/:id/remove', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { mode } = req.body ?? {}; // 'DEACTIVATE' | 'SAFE_REMOVE' | 'REACTIVATE'
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid teacher ID.' });
    return;
  }
  const targetStatus =
    mode === 'REACTIVATE' ? 'ACTIVE' : mode === 'SAFE_REMOVE' ? 'REMOVED' : 'INACTIVE';

  try {
    const sb = getSupabase();
    const { data: t, error: tErr } = await sb
      .from('teachers')
      .select('id, user_id, full_name')
      .eq('id', id)
      .maybeSingle();
    if (tErr) throw new SupabaseQueryError(tErr.message, tErr.code);
    if (!t) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const userId = Number(t.user_id);

    await sb.from('teachers').update({ status: targetStatus, updated_at: nowIso }).eq('id', id);
    await sb
      .from('users')
      .update({ is_active: targetStatus === 'ACTIVE' ? 1 : 0, updated_at: nowIso })
      .eq('id', userId);

    if (targetStatus === 'REMOVED') {
      await sb.from('teacher_assignments').update({ is_active: 0 }).eq('teacher_id', id);
    }

    if (targetStatus !== 'ACTIVE') {
      await revokeUserSessions(userId);
    }

    const preservedMarks = await countTable('marks', (q) => q.eq('entered_by', userId));

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action:
        targetStatus === 'ACTIVE'
          ? 'REACTIVATE_TEACHER'
          : targetStatus === 'REMOVED'
            ? 'REMOVE_TEACHER_SAFE'
            : 'DEACTIVATE_TEACHER',
      entityType: 'teacher',
      entityId: id,
      summary: `Set teacher "${t.full_name}" to ${targetStatus} (${preservedMarks} historical mark record(s) preserved).`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      status: targetStatus,
      preservedMarksCount: preservedMarks,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to update teacher status.');
  }
});

// ---------------------------------------------------------------------------
// SUBJECT MANAGEMENT
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/subjects', async (req, res) => {
  try {
    const sb = getSupabase();
    const includeArchived = req.query.includeArchived === '1';

    const [subjects, marksRows, classSubjects, classes, teacherAssignments, teachers, sessions] =
      await Promise.all([
        fetchAllRows<Record<string, unknown>>((from, to) => {
          let q = sb.from('subjects').select('*');
          if (!includeArchived) q = q.eq('is_archived', 0);
          return q
            .order('is_archived', { ascending: true })
            .order('is_optional', { ascending: true })
            .order('name', { ascending: true })
            .range(from, to);
        }),
        fetchAllRows<{ subject_id: number }>((from, to) =>
          sb.from('marks').select('subject_id').range(from, to)
        ),
        fetchAllRows<Record<string, unknown>>((from, to) =>
          sb.from('class_subjects').select('*').range(from, to)
        ),
        fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
          sb.from('classes').select('id, name, numeric_order').range(from, to)
        ),
        fetchAllRows<{
          id: number;
          subject_id: number;
          teacher_id: number;
          class_id: number;
          academic_session_id: number;
        }>((from, to) =>
          sb
            .from('teacher_assignments')
            .select('id, subject_id, teacher_id, class_id, academic_session_id')
            .eq('is_active', 1)
            .range(from, to)
        ),
        fetchAllRows<{ id: number; full_name: string; status: string }>((from, to) =>
          sb.from('teachers').select('id, full_name, status').neq('status', 'REMOVED').range(from, to)
        ),
        fetchAllRows<{ id: number; name: string }>((from, to) =>
          sb.from('academic_sessions').select('id, name').range(from, to)
        ),
      ]);

    const marksCountMap = new Map<number, number>();
    for (const m of marksRows) {
      const sid = Number(m.subject_id);
      marksCountMap.set(sid, (marksCountMap.get(sid) ?? 0) + 1);
    }

    const classMap = new Map(classes.map((c) => [Number(c.id), c]));
    const teacherMap = new Map(teachers.map((t) => [Number(t.id), t]));
    const sessMap = new Map(sessions.map((s) => [Number(s.id), s.name]));

    const classesBySubj = new Map<number, Array<Record<string, unknown>>>();
    const sortedClassSubjects = [...classSubjects].sort((a, b) => {
      const ca = classMap.get(Number(a.class_id));
      const cb = classMap.get(Number(b.class_id));
      const ordDiff = (ca?.numeric_order ?? 999) - (cb?.numeric_order ?? 999);
      if (ordDiff !== 0) return ordDiff;
      return (ca?.name || '').localeCompare(cb?.name || '');
    });
    for (const cl of sortedClassSubjects) {
      const sid = Number(cl.subject_id);
      const list = classesBySubj.get(sid) ?? [];
      list.push({
        ...cl,
        class_name: classMap.get(Number(cl.class_id))?.name ?? '',
      });
      classesBySubj.set(sid, list);
    }

    const teachersBySubj = new Map<number, Array<Record<string, unknown>>>();
    const sortedTeacherLinks = teacherAssignments
      .map((ta) => {
        const t = teacherMap.get(Number(ta.teacher_id));
        if (!t) return null;
        const c = classMap.get(Number(ta.class_id));
        return {
          id: Number(ta.id),
          subject_id: Number(ta.subject_id),
          teacher_id: Number(ta.teacher_id),
          class_id: Number(ta.class_id),
          teacher_name: t.full_name,
          class_name: c?.name ?? '',
          session_name: sessMap.get(Number(ta.academic_session_id)) ?? '',
          _class_order: c?.numeric_order ?? 999,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => {
        if (a._class_order !== b._class_order) return a._class_order - b._class_order;
        return a.teacher_name.localeCompare(b.teacher_name);
      });

    for (const { _class_order: _ignored, ...tl } of sortedTeacherLinks) {
      const sid = Number(tl.subject_id);
      const list = teachersBySubj.get(sid) ?? [];
      list.push(tl);
      teachersBySubj.set(sid, list);
    }

    res.json({
      subjects: subjects.map((s) => ({
        ...s,
        historical_marks_count: marksCountMap.get(Number(s.id)) ?? 0,
        assignedClasses: classesBySubj.get(Number(s.id)) ?? [],
        assignedTeachers: teachersBySubj.get(Number(s.id)) ?? [],
      })),
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load subjects.');
  }
});

adminPeopleRouter.post('/subjects', async (req: AuthedRequest, res) => {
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
    const sb = getSupabase();
    const { data: created, error: insErr } = await sb
      .from('subjects')
      .insert({
        code: cleanCode,
        name: cleanName,
        default_max_marks: maxM,
        default_passing_marks: passM,
        is_optional: isOptional ? 1 : 0,
        is_archived: 0,
      })
      .select('id')
      .single();

    if (insErr) {
      if (isPgUniqueError(insErr)) {
        res.status(409).json({ error: 'A subject with this code already exists.' });
        return;
      }
      throw new SupabaseQueryError(insErr.message, insErr.code);
    }

    const subjectId = Number(created.id);
    if (Array.isArray(classIds)) {
      const validIds = Array.from(
        new Set(classIds.map((c) => Number(c)).filter((n) => Number.isInteger(n) && n > 0))
      );
      if (validIds.length > 0) {
        await sb.from('class_subjects').upsert(
          validIds.map((cid) => ({
            class_id: cid,
            subject_id: subjectId,
            max_marks: maxM,
            passing_marks: passM,
            is_optional: isOptional ? 1 : 0,
          })),
          { onConflict: 'class_id,subject_id', ignoreDuplicates: true }
        );
      }
    }

    await logActivity({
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
  } catch (err) {
    handleRouteError(res, err, 'Failed to create subject.');
  }
});

adminPeopleRouter.put('/subjects/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid subject ID.' });
    return;
  }
  const { code, name, defaultMaxMarks, defaultPassingMarks, isOptional, isArchived, classIds } =
    req.body ?? {};
  try {
    const sb = getSupabase();
    const { data: existing, error: exErr } = await sb
      .from('subjects')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }

    const nextCodeVal =
      typeof code === 'string' && code.trim() ? code.trim().toUpperCase() : String(existing.code);
    const nextName =
      typeof name === 'string' && name.trim() ? name.trim() : String(existing.name);
    const maxM =
      defaultMaxMarks !== undefined ? Number(defaultMaxMarks) : Number(existing.default_max_marks);
    const passM =
      defaultPassingMarks !== undefined
        ? Number(defaultPassingMarks)
        : Number(existing.default_passing_marks);
    const opt = isOptional !== undefined ? (isOptional ? 1 : 0) : Number(existing.is_optional);
    const arch = isArchived !== undefined ? (isArchived ? 1 : 0) : Number(existing.is_archived);

    if (!Number.isFinite(maxM) || maxM <= 0 || maxM > 1000) {
      res.status(400).json({ error: 'Maximum marks must be between 1 and 1000.' });
      return;
    }
    if (!Number.isFinite(passM) || passM < 0 || passM > maxM) {
      res.status(400).json({ error: 'Passing marks must be between 0 and maximum marks.' });
      return;
    }

    const { error: updErr } = await sb
      .from('subjects')
      .update({
        code: nextCodeVal,
        name: nextName,
        default_max_marks: maxM,
        default_passing_marks: passM,
        is_optional: opt,
        is_archived: arch,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (updErr) {
      if (isPgUniqueError(updErr)) {
        res.status(409).json({ error: 'Another subject already uses this code.' });
        return;
      }
      throw new SupabaseQueryError(updErr.message, updErr.code);
    }

    if (Array.isArray(classIds)) {
      const cleanIds = Array.from(
        new Set(classIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))
      );
      const { data: currentRows } = await sb
        .from('class_subjects')
        .select('class_id')
        .eq('subject_id', id);
      const currentSet = new Set((currentRows ?? []).map((r) => Number(r.class_id)));
      const nextSet = new Set(cleanIds);

      const toRemove = [...currentSet].filter((cid) => !nextSet.has(cid));
      if (toRemove.length > 0) {
        await sb
          .from('class_subjects')
          .delete()
          .eq('subject_id', id)
          .in('class_id', toRemove);
      }

      if (cleanIds.length > 0) {
        await sb.from('class_subjects').upsert(
          cleanIds.map((cid) => ({
            class_id: cid,
            subject_id: id,
            max_marks: maxM,
            passing_marks: passM,
            is_optional: opt,
          })),
          { onConflict: 'class_id,subject_id' }
        );
      }
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_SUBJECT',
      entityType: 'subject',
      entityId: id,
      summary: `Updated subject "${nextName}".`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, 'Failed to update subject.');
  }
});

// Archive if historical marks exist; delete only if completely unused
adminPeopleRouter.delete('/subjects/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid subject ID.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: subj, error: sErr } = await sb
      .from('subjects')
      .select('id, name')
      .eq('id', id)
      .maybeSingle();
    if (sErr) throw new SupabaseQueryError(sErr.message, sErr.code);
    if (!subj) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }

    const [marksCount, examSubjCount] = await Promise.all([
      countTable('marks', (q) => q.eq('subject_id', id)),
      countTable('examination_subjects', (q) => q.eq('subject_id', id)),
    ]);

    let archived = false;
    if (marksCount > 0 || examSubjCount > 0) {
      archived = true;
      await sb
        .from('subjects')
        .update({ is_archived: 1, updated_at: new Date().toISOString() })
        .eq('id', id);
      await sb.from('teacher_assignments').update({ is_active: 0 }).eq('subject_id', id);
    } else {
      await sb.from('teacher_assignments').delete().eq('subject_id', id);
      await sb.from('class_subjects').delete().eq('subject_id', id);
      await sb.from('subjects').delete().eq('id', id);
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: archived ? 'ARCHIVE_SUBJECT' : 'DELETE_SUBJECT',
      entityType: 'subject',
      entityId: id,
      summary: archived
        ? `Archived subject "${subj.name}" to preserve ${marksCount} historical mark record(s).`
        : `Deleted unused subject "${subj.name}".`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      archived,
      preservedMarksCount: archived ? marksCount : 0,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to remove subject.');
  }
});

// ---------------------------------------------------------------------------
// TEACHER & SUBJECTS (TEACHER-WISE ASSIGNMENT MANAGEMENT)
// ---------------------------------------------------------------------------
adminPeopleRouter.get('/teacher-assignments', async (req, res) => {
  try {
    const sb = getSupabase();
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : await getCurrentSessionId();

    const [teachers, users, rawAssignments, subjects, classes, sections, sessions] = await Promise.all([
      fetchAllRows<{
        id: number;
        user_id: number;
        teacher_code: string;
        full_name: string;
        qualification: string;
        status: string;
      }>((from, to) =>
        sb
          .from('teachers')
          .select('id, user_id, teacher_code, full_name, qualification, status')
          .neq('status', 'REMOVED')
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<{ id: number; username: string }>((from, to) =>
        sb.from('users').select('id, username').range(from, to)
      ),
      sessionId
        ? fetchAllRows<Record<string, unknown>>((from, to) =>
            sb
              .from('teacher_assignments')
              .select('*')
              .eq('is_active', 1)
              .eq('academic_session_id', sessionId)
              .order('id', { ascending: true })
              .range(from, to)
          )
        : Promise.resolve([]),
      fetchAllRows<{ id: number; name: string; code: string }>((from, to) =>
        sb.from('subjects').select('id, name, code').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
        sb.from('classes').select('id, name, numeric_order').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('sections').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('academic_sessions').select('id, name').range(from, to)
      ),
    ]);

    const userMap = new Map(users.map((u) => [Number(u.id), u.username]));
    const subjMap = new Map(subjects.map((s) => [Number(s.id), s]));
    const classMap = new Map(classes.map((c) => [Number(c.id), c]));
    const secMap = new Map(sections.map((s) => [Number(s.id), s.name]));
    const sessMap = new Map(sessions.map((s) => [Number(s.id), s.name]));

    const enrichedAssignments = rawAssignments
      .map((ta) => {
        const sub = subjMap.get(Number(ta.subject_id));
        const cls = classMap.get(Number(ta.class_id));
        const secName = ta.section_id ? secMap.get(Number(ta.section_id)) ?? null : null;
        return {
          id: Number(ta.id),
          teacher_id: Number(ta.teacher_id),
          subject_id: Number(ta.subject_id),
          class_id: Number(ta.class_id),
          section_id: ta.section_id ? Number(ta.section_id) : null,
          academic_session_id: Number(ta.academic_session_id),
          subject_name: sub?.name ?? '',
          subject_code: sub?.code ?? '',
          class_name: cls?.name ?? '',
          class_numeric_order: cls?.numeric_order ?? 999,
          section_name: secName,
          session_name: sessMap.get(Number(ta.academic_session_id)) ?? '',
        };
      })
      .sort((a, b) => {
        if (a.id !== b.id) return a.id - b.id;
        if (a.class_numeric_order !== b.class_numeric_order) {
          return a.class_numeric_order - b.class_numeric_order;
        }
        return (a.section_name || '').localeCompare(b.section_name || '');
      });

    const byTeacher = new Map<number, Array<Record<string, unknown>>>();
    for (const a of enrichedAssignments) {
      const tid = Number(a.teacher_id);
      const list = byTeacher.get(tid) ?? [];
      list.push(a);
      byTeacher.set(tid, list);
    }

    res.json({
      sessionId,
      rows: teachers.map((t) => ({
        id: Number(t.id),
        teacher_code: t.teacher_code,
        full_name: t.full_name,
        qualification: t.qualification,
        status: t.status,
        username: userMap.get(Number(t.user_id)) ?? '',
        assignments: byTeacher.get(Number(t.id)) ?? [],
      })),
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load teacher subject assignments.');
  }
});

adminPeopleRouter.post('/teacher-assignments', async (req: AuthedRequest, res) => {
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

  try {
    const sb = getSupabase();
    const sessId = academicSessionId ? Number(academicSessionId) : await getCurrentSessionId();

    if (!Number.isInteger(tid) || !Number.isInteger(subId) || rawClassIds.length === 0 || !sessId) {
      res.status(400).json({
        error: 'Teacher, subject, at least one class, and academic session are required.',
      });
      return;
    }

    const { data: subj } = await sb
      .from('subjects')
      .select('default_max_marks, default_passing_marks, is_optional')
      .eq('id', subId)
      .maybeSingle();

    const createdIds: number[] = [];
    let skipped = 0;

    for (const cid of rawClassIds) {
      if (secId !== null) {
        const { data: secOk } = await sb
          .from('sections')
          .select('id')
          .eq('id', secId)
          .eq('class_id', cid)
          .maybeSingle();
        if (!secOk) {
          res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
          return;
        }
      }

      let existQ = sb
        .from('teacher_assignments')
        .select('id')
        .eq('teacher_id', tid)
        .eq('subject_id', subId)
        .eq('class_id', cid)
        .eq('academic_session_id', sessId)
        .eq('is_active', 1);
      existQ = secId === null ? existQ.is('section_id', null) : existQ.eq('section_id', secId);
      const { data: existing } = await existQ.maybeSingle();

      if (existing) {
        if (rawClassIds.length === 1) {
          res.status(409).json({
            error: 'This teacher is already assigned to that subject and class in this session.',
          });
          return;
        }
        skipped += 1;
        continue;
      }

      const { data: inserted, error: insErr } = await sb
        .from('teacher_assignments')
        .insert({
          teacher_id: tid,
          subject_id: subId,
          class_id: cid,
          section_id: secId,
          academic_session_id: sessId,
          is_active: 1,
        })
        .select('id')
        .single();

      if (insErr) {
        if (isPgUniqueError(insErr)) {
          if (rawClassIds.length === 1) {
            res.status(409).json({
              error: 'This teacher is already assigned to that subject and class in this session.',
            });
            return;
          }
          skipped += 1;
          continue;
        }
        throw new SupabaseQueryError(insErr.message, insErr.code);
      }

      createdIds.push(Number(inserted.id));

      if (subj) {
        await sb.from('class_subjects').upsert(
          {
            class_id: cid,
            subject_id: subId,
            max_marks: subj.default_max_marks,
            passing_marks: subj.default_passing_marks,
            is_optional: subj.is_optional,
          },
          { onConflict: 'class_id,subject_id', ignoreDuplicates: true }
        );
      }
    }

    if (createdIds.length === 0) {
      res.status(409).json({
        error: 'This teacher is already assigned to the selected subject and class(es) in this session.',
      });
      return;
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'ASSIGN_TEACHER_SUBJECT',
      entityType: 'teacher_assignment',
      entityId: createdIds[0],
      summary: `Assigned subject #${subId} across ${createdIds.length} class(es) to teacher #${tid}.`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      id: createdIds[0],
      createdCount: createdIds.length,
      skippedCount: skipped,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to save teacher assignment.');
  }
});

adminPeopleRouter.put('/teacher-assignments/:id', async (req: AuthedRequest, res) => {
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
    const sb = getSupabase();
    const { data: existing, error: exErr } = await sb
      .from('teacher_assignments')
      .select('id')
      .eq('id', id)
      .maybeSingle();
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing) {
      res.status(404).json({ error: 'Assignment not found.' });
      return;
    }

    if (secId !== null) {
      const { data: secOk } = await sb
        .from('sections')
        .select('id')
        .eq('id', secId)
        .eq('class_id', cid)
        .maybeSingle();
      if (!secOk) {
        res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
        return;
      }
    }

    const { error: updErr } = await sb
      .from('teacher_assignments')
      .update({
        subject_id: subId,
        class_id: cid,
        section_id: secId,
      })
      .eq('id', id);

    if (updErr) {
      if (isPgUniqueError(updErr)) {
        res.status(409).json({ error: 'Duplicate assignment already exists for this teacher.' });
        return;
      }
      throw new SupabaseQueryError(updErr.message, updErr.code);
    }

    await logActivity({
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
  } catch (err) {
    handleRouteError(res, err, 'Failed to update assignment.');
  }
});

adminPeopleRouter.delete('/teacher-assignments/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid assignment ID.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { error } = await sb
      .from('teacher_assignments')
      .update({ is_active: 0 })
      .eq('id', id);
    if (error) throw new SupabaseQueryError(error.message, error.code);

    await logActivity({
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
    handleRouteError(res, err, 'Failed to remove assignment.');
  }
});

// ---------------------------------------------------------------------------
// STUDENT ID CARD MASTER TEMPLATE & PER-STUDENT OVERRIDES
// ---------------------------------------------------------------------------
const DEFAULT_ID_CARD_TEMPLATE = {
  templateVersion: 2,
  headerTitle: 'KGN ACADEMY',
  headerSubtitle: 'BABHANDIH · STUDENT ID',
  validThru: '',
  idLabel: 'Adm No',
  principalTitle: 'Principal',
  footerText: '',
  defaultAddress: '',
  applyDefaultAddressToAll: false,
  headerBg: '#1B1E24',
  headerTextColor: '#FFFFFF',
  subtitleColor: '#D8B467',
  accentColor: '#DC2626',
  cardBg: '#FFFFFF',
  nameColor: '#000000',
  showIdNo: true,
  showClassRoll: true,
  showBloodGroup: true,
  showGuardian: true,
  showPhone: true,
  showDob: false,
  showAddress: false,
  showValidThru: false,
  showPrincipalSign: true,
  showBarcode: false,
};

function normalizeIdCardTemplate(raw: Record<string, unknown> | null | undefined) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_ID_CARD_TEMPLATE };
  const merged = { ...DEFAULT_ID_CARD_TEMPLATE, ...raw };
  // Upgrade older v1 saved templates once so requested defaults (no barcode, black name, principal sign) apply immediately
  if (Number(raw.templateVersion) < 2 || !raw.templateVersion) {
    merged.templateVersion = 2;
    merged.showBarcode = false;
    merged.showPrincipalSign = true;
    merged.nameColor = '#000000';
    merged.idLabel = 'Adm No';
  }
  return merged;
}

adminPeopleRouter.get('/id-cards/config', async (_req, res) => {
  try {
    const sb = getSupabase();
    const [{ data: rows, error }, { data: sigRow }] = await Promise.all([
      sb
        .from('school_settings')
        .select('key, value')
        .in('key', ['id_card_template', 'id_card_student_meta', 'principal_title']),
      sb
        .from('principal_signature')
        .select('id, label, uploaded_at')
        .eq('is_active', 1)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (error) throw new SupabaseQueryError(error.message, error.code);

    const map = new Map((rows ?? []).map((r) => [String(r.key), String(r.value)]));
    let template = { ...DEFAULT_ID_CARD_TEMPLATE };
    const rawTemplate = map.get('id_card_template');
    if (rawTemplate) {
      try {
        template = normalizeIdCardTemplate(JSON.parse(rawTemplate) as Record<string, unknown>);
      } catch {
        // fallback to default
      }
    } else if (map.get('principal_title')) {
      template.principalTitle = String(map.get('principal_title')).slice(0, 60);
    }

    let studentMeta: Record<string, { bloodGroup?: string; customSubtitle?: string; validThru?: string }> = {};
    const rawMeta = map.get('id_card_student_meta');
    if (rawMeta) {
      try {
        studentMeta = JSON.parse(rawMeta) as typeof studentMeta;
      } catch {
        studentMeta = {};
      }
    }

    res.json({
      template,
      studentMeta,
      hasPrincipalSignature: Boolean(sigRow),
      principalSignature: sigRow || null,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load ID card configuration.');
  }
});

adminPeopleRouter.put('/id-cards/config', async (req: AuthedRequest, res) => {
  const { template, studentId, override } = req.body ?? {};
  try {
    const sb = getSupabase();
    const now = new Date().toISOString();

    const { data: existingRows, error: fetchErr } = await sb
      .from('school_settings')
      .select('key, value')
      .in('key', ['id_card_template', 'id_card_student_meta']);
    if (fetchErr) throw new SupabaseQueryError(fetchErr.message, fetchErr.code);

    const existingMap = new Map((existingRows ?? []).map((r) => [String(r.key), String(r.value)]));
    const upserts: Array<{ key: string; value: string; updated_at: string }> = [];

    let nextTemplate = { ...DEFAULT_ID_CARD_TEMPLATE };
    try {
      if (existingMap.get('id_card_template')) {
        nextTemplate = normalizeIdCardTemplate(
          JSON.parse(existingMap.get('id_card_template')!) as Record<string, unknown>
        );
      }
    } catch {
      // ignore
    }

    const pickHex = (val: unknown, fallback: string) =>
      typeof val === 'string' && /^#[0-9A-Fa-f]{6}$/.test(val.trim()) ? val.trim() : fallback;

    if (template && typeof template === 'object') {
      const t = template as Record<string, unknown>;
      nextTemplate = {
        templateVersion: 2,
        headerTitle:
          typeof t.headerTitle === 'string' && t.headerTitle.trim()
            ? t.headerTitle.trim().slice(0, 60)
            : nextTemplate.headerTitle,
        headerSubtitle:
          typeof t.headerSubtitle === 'string'
            ? t.headerSubtitle.trim().slice(0, 80)
            : nextTemplate.headerSubtitle,
        validThru:
          typeof t.validThru === 'string' ? t.validThru.trim().slice(0, 40) : nextTemplate.validThru,
        idLabel:
          typeof t.idLabel === 'string' && t.idLabel.trim()
            ? t.idLabel.trim().slice(0, 20)
            : nextTemplate.idLabel,
        principalTitle:
          typeof t.principalTitle === 'string' && t.principalTitle.trim()
            ? t.principalTitle.trim().slice(0, 40)
            : nextTemplate.principalTitle,
        footerText:
          typeof t.footerText === 'string'
            ? t.footerText.trim().slice(0, 120)
            : nextTemplate.footerText,
        defaultAddress:
          typeof t.defaultAddress === 'string'
            ? t.defaultAddress.trim().slice(0, 160)
            : nextTemplate.defaultAddress,
        applyDefaultAddressToAll:
          typeof t.applyDefaultAddressToAll === 'boolean'
            ? t.applyDefaultAddressToAll
            : nextTemplate.applyDefaultAddressToAll,
        headerBg: pickHex(t.headerBg, nextTemplate.headerBg),
        headerTextColor: pickHex(t.headerTextColor, nextTemplate.headerTextColor),
        subtitleColor: pickHex(t.subtitleColor, nextTemplate.subtitleColor),
        accentColor: pickHex(t.accentColor, nextTemplate.accentColor),
        cardBg: pickHex(t.cardBg, nextTemplate.cardBg),
        nameColor: pickHex(t.nameColor, nextTemplate.nameColor),
        showIdNo: typeof t.showIdNo === 'boolean' ? t.showIdNo : nextTemplate.showIdNo,
        showClassRoll: typeof t.showClassRoll === 'boolean' ? t.showClassRoll : nextTemplate.showClassRoll,
        showBloodGroup: typeof t.showBloodGroup === 'boolean' ? t.showBloodGroup : nextTemplate.showBloodGroup,
        showGuardian: typeof t.showGuardian === 'boolean' ? t.showGuardian : nextTemplate.showGuardian,
        showPhone: typeof t.showPhone === 'boolean' ? t.showPhone : nextTemplate.showPhone,
        showDob: typeof t.showDob === 'boolean' ? t.showDob : nextTemplate.showDob,
        showAddress: typeof t.showAddress === 'boolean' ? t.showAddress : nextTemplate.showAddress,
        showValidThru: typeof t.showValidThru === 'boolean' ? t.showValidThru : nextTemplate.showValidThru,
        showPrincipalSign:
          typeof t.showPrincipalSign === 'boolean'
            ? t.showPrincipalSign
            : nextTemplate.showPrincipalSign,
        showBarcode: typeof t.showBarcode === 'boolean' ? t.showBarcode : nextTemplate.showBarcode,
      };
      upserts.push({
        key: 'id_card_template',
        value: JSON.stringify(nextTemplate),
        updated_at: now,
      });
    }

    let nextMeta: Record<string, { bloodGroup?: string; customSubtitle?: string; validThru?: string }> = {};
    try {
      if (existingMap.get('id_card_student_meta')) {
        nextMeta = JSON.parse(existingMap.get('id_card_student_meta')!) as typeof nextMeta;
      }
    } catch {
      nextMeta = {};
    }

    if (studentId !== undefined && Number(studentId) > 0 && override && typeof override === 'object') {
      const key = String(Number(studentId));
      const ov = override as Record<string, unknown>;
      const cleaned = {
        bloodGroup: typeof ov.bloodGroup === 'string' ? ov.bloodGroup.trim().slice(0, 12) : '',
        customSubtitle:
          typeof ov.customSubtitle === 'string' ? ov.customSubtitle.trim().slice(0, 60) : '',
        validThru: typeof ov.validThru === 'string' ? ov.validThru.trim().slice(0, 30) : '',
      };
      if (!cleaned.bloodGroup && !cleaned.customSubtitle && !cleaned.validThru) {
        delete nextMeta[key];
      } else {
        nextMeta[key] = cleaned;
      }
      upserts.push({
        key: 'id_card_student_meta',
        value: JSON.stringify(nextMeta),
        updated_at: now,
      });
    }

    if (upserts.length > 0) {
      const { error: upErr } = await sb
        .from('school_settings')
        .upsert(upserts, { onConflict: 'key' });
      if (upErr) throw new SupabaseQueryError(upErr.message, upErr.code);

      await logActivity({
        actorUserId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.role,
        action: 'UPDATE_ID_CARD_CONFIG',
        entityType: 'id_card',
        entityId: studentId ? Number(studentId) : undefined,
        summary: studentId
          ? `Updated ID card details for student #${studentId}.`
          : 'Updated Master Student ID Card template.',
        ipAddress: getClientIp(req),
      });
    }

    res.json({ ok: true, template: nextTemplate, studentMeta: nextMeta });
  } catch (err) {
    handleRouteError(res, err, 'Failed to save ID card configuration.');
  }
});


