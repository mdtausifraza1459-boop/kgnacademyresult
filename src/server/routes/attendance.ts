import { Router, type Response } from 'express';
import {
  fetchAllRows,
  getCurrentSessionId,
  getSupabase,
  logActivity,
  SupabaseQueryError,
} from '../supabase.ts';
import { getClientIp, handleRouteError, requireAuth, requireRole } from '../security.ts';
import type { AuthedRequest } from '../security.ts';

// ===========================================================================
// CONSTANTS & PURE HELPERS
// ===========================================================================
const STUDENT_STATUSES = ['PRESENT', 'ABSENT', 'LATE', 'LEAVE'] as const;
type StudentAttendanceStatus = (typeof STUDENT_STATUSES)[number];

const TEACHER_STATUSES = ['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'LEAVE'] as const;
type TeacherAttendanceStatus = (typeof TEACHER_STATUSES)[number];

const ATTENDANCE_CONFIG_KEY = 'attendance_config';

export interface AttendanceConfig {
  workStartTime: string; // HH:MM
  workEndTime: string; // HH:MM
  lateGraceMinutes: number;
  earlyGraceMinutes: number;
}

const DEFAULT_ATTENDANCE_CONFIG: AttendanceConfig = {
  workStartTime: '08:00',
  workEndTime: '14:00',
  lateGraceMinutes: 10,
  earlyGraceMinutes: 10,
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseTimeToMinutes(value: string | null | undefined): number | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 5);
  const match = TIME_RE.exec(trimmed);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function normalizeTime(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 5);
  return TIME_RE.test(trimmed) ? trimmed : null;
}

function sanitizeRemarks(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, 300);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getMonthDateRange(year: number, month: number): { startDate: string; endDate: string; daysInMonth: number } {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mStr = String(month).padStart(2, '0');
  return {
    startDate: `${year}-${mStr}-01`,
    endDate: `${year}-${mStr}-${String(lastDay).padStart(2, '0')}`,
    daysInMonth: lastDay,
  };
}

function computeTeacherMetrics(
  status: TeacherAttendanceStatus,
  checkInTime: string | null,
  checkOutTime: string | null,
  config: AttendanceConfig
): {
  workingHours: number | null;
  isLateArrival: number;
  isEarlyDeparture: number;
  lateMinutes: number;
  earlyMinutes: number;
} {
  const inMin = parseTimeToMinutes(checkInTime);
  const outMin = parseTimeToMinutes(checkOutTime);
  const startMin = parseTimeToMinutes(config.workStartTime) ?? 8 * 60;
  const endMin = parseTimeToMinutes(config.workEndTime) ?? 14 * 60;

  let workingHours: number | null = null;
  if (inMin !== null && outMin !== null && outMin >= inMin) {
    workingHours = round2((outMin - inMin) / 60);
  }

  if (status === 'ABSENT' || status === 'LEAVE') {
    return {
      workingHours: null,
      isLateArrival: 0,
      isEarlyDeparture: 0,
      lateMinutes: 0,
      earlyMinutes: 0,
    };
  }

  let lateMinutes = 0;
  let isLateArrival = status === 'LATE' ? 1 : 0;
  if (inMin !== null && inMin > startMin + config.lateGraceMinutes) {
    lateMinutes = inMin - startMin;
    isLateArrival = 1;
  } else if (inMin !== null && inMin > startMin && status === 'LATE') {
    lateMinutes = inMin - startMin;
  }

  let earlyMinutes = 0;
  let isEarlyDeparture = 0;
  if (outMin !== null && outMin < endMin - config.earlyGraceMinutes) {
    earlyMinutes = endMin - outMin;
    isEarlyDeparture = 1;
  }

  return {
    workingHours,
    isLateArrival,
    isEarlyDeparture,
    lateMinutes,
    earlyMinutes,
  };
}

function isMissingTableError(err: unknown): boolean {
  if (!(err instanceof SupabaseQueryError)) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  return /relation .* does not exist|could not find the table/i.test(err.message);
}

function handleAttendanceError(res: Response, err: unknown, fallbackMessage: string): void {
  if (isMissingTableError(err)) {
    res.status(503).json({
      error:
        'Attendance tables are not set up in Supabase yet. Please run supabase/attendance_migration.sql in your Supabase SQL Editor to enable Student and Teacher Attendance.',
      code: 'ATTENDANCE_MIGRATION_REQUIRED',
    });
    return;
  }
  if (err instanceof SupabaseQueryError && err.code === '23505') {
    res.status(409).json({
      error: 'An attendance record already exists for this person on the selected date.',
      code: 'DUPLICATE_ATTENDANCE',
    });
    return;
  }
  handleRouteError(res, err, fallbackMessage);
}

async function getAttendanceConfig(): Promise<AttendanceConfig> {
  try {
    const sb = getSupabase();
    const { data } = await sb
      .from('school_settings')
      .select('value')
      .eq('key', ATTENDANCE_CONFIG_KEY)
      .maybeSingle();
    if (!data?.value) return { ...DEFAULT_ATTENDANCE_CONFIG };
    const parsed = JSON.parse(String(data.value)) as Partial<AttendanceConfig>;
    return {
      workStartTime: normalizeTime(parsed.workStartTime) || DEFAULT_ATTENDANCE_CONFIG.workStartTime,
      workEndTime: normalizeTime(parsed.workEndTime) || DEFAULT_ATTENDANCE_CONFIG.workEndTime,
      lateGraceMinutes: Math.max(0, Math.min(180, Number(parsed.lateGraceMinutes ?? DEFAULT_ATTENDANCE_CONFIG.lateGraceMinutes) || 0)),
      earlyGraceMinutes: Math.max(0, Math.min(180, Number(parsed.earlyGraceMinutes ?? DEFAULT_ATTENDANCE_CONFIG.earlyGraceMinutes) || 0)),
    };
  } catch {
    return { ...DEFAULT_ATTENDANCE_CONFIG };
  }
}

async function logTeacherHistory(params: {
  teacherAttendanceId?: number | null;
  teacherId: number;
  attendanceDate: string;
  action: 'CREATE' | 'UPDATE' | 'CORRECT' | 'DELETE';
  previousData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  reason: string;
  changedBy: number;
  changedByUsername: string;
}): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.from('teacher_attendance_history').insert({
    teacher_attendance_id: params.teacherAttendanceId ?? null,
    teacher_id: params.teacherId,
    attendance_date: params.attendanceDate,
    action: params.action,
    previous_data: params.previousData,
    new_data: params.newData,
    reason: params.reason.slice(0, 400),
    changed_by: params.changedBy,
    changed_by_username: params.changedByUsername,
    changed_at: new Date().toISOString(),
  });
  if (error) {
    console.error('Failed to write teacher_attendance_history:', error);
  }
}

// Helper to compute teacher attendance percentage (Present + Late = 1, Half Day = 0.5, Absent/Leave = 0)
function calcTeacherPercentage(
  presentDays: number,
  lateDays: number,
  halfDays: number,
  totalMarked: number
): number {
  if (totalMarked <= 0) return 0;
  const effectivePresent = presentDays + lateDays + halfDays * 0.5;
  return round2((effectivePresent / totalMarked) * 100);
}

// Helper to compute student attendance percentage (Present + Late = 1, Absent/Leave = 0)
function calcStudentPercentage(presentDays: number, lateDays: number, totalMarked: number): number {
  if (totalMarked <= 0) return 0;
  return round2(((presentDays + lateDays) / totalMarked) * 100);
}

// ===========================================================================
// ADMIN / DIRECTOR ATTENDANCE ROUTER (SUPER_ADMIN ONLY)
// ===========================================================================
export const adminAttendanceRouter = Router();
adminAttendanceRouter.use(requireAuth, requireRole('SUPER_ADMIN'));

// --- Settings / Shift Timings ---
adminAttendanceRouter.get('/settings', async (_req: AuthedRequest, res) => {
  try {
    const config = await getAttendanceConfig();
    res.json({ config });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to load attendance settings.');
  }
});

adminAttendanceRouter.put('/settings', async (req: AuthedRequest, res) => {
  const { workStartTime, workEndTime, lateGraceMinutes, earlyGraceMinutes } = req.body ?? {};
  const start = normalizeTime(workStartTime);
  const end = normalizeTime(workEndTime);
  if (!start || !end) {
    res.status(400).json({ error: 'Valid start and end times (HH:MM) are required.' });
    return;
  }
  if ((parseTimeToMinutes(end) ?? 0) <= (parseTimeToMinutes(start) ?? 0)) {
    res.status(400).json({ error: 'School end time must be after start time.' });
    return;
  }
  const lateGrace = Math.max(0, Math.min(180, Math.round(Number(lateGraceMinutes ?? 10) || 0)));
  const earlyGrace = Math.max(0, Math.min(180, Math.round(Number(earlyGraceMinutes ?? 10) || 0)));

  const nextConfig: AttendanceConfig = {
    workStartTime: start,
    workEndTime: end,
    lateGraceMinutes: lateGrace,
    earlyGraceMinutes: earlyGrace,
  };

  try {
    const sb = getSupabase();
    const { error } = await sb.from('school_settings').upsert(
      {
        key: ATTENDANCE_CONFIG_KEY,
        value: JSON.stringify(nextConfig),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
    if (error) throw new SupabaseQueryError(error.message, error.code);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_ATTENDANCE_SETTINGS',
      entityType: 'school_settings',
      entityId: ATTENDANCE_CONFIG_KEY,
      summary: `Updated attendance shift timing (${start} - ${end}, grace ${lateGrace}m/${earlyGrace}m).`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, config: nextConfig });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to save attendance settings.');
  }
});

// ===========================================================================
// 1. STUDENT ATTENDANCE (Admin / Director)
// ===========================================================================

adminAttendanceRouter.get('/students', async (req: AuthedRequest, res) => {
  try {
    const sb = getSupabase();
    const dateParam = typeof req.query.date === 'string' ? req.query.date : getTodayIso();
    if (!isValidDate(dateParam)) {
      res.status(400).json({ error: 'Valid attendance date (YYYY-MM-DD) is required.' });
      return;
    }

    const sessionIdParam = Number(req.query.academicSessionId);
    const sessionId =
      Number.isInteger(sessionIdParam) && sessionIdParam > 0
        ? sessionIdParam
        : await getCurrentSessionId();

    const rawClassId = typeof req.query.classId === 'string' ? req.query.classId.trim() : 'ALL';
    const isAllClasses = !rawClassId || rawClassId.toUpperCase() === 'ALL' || rawClassId === '0';
    const classId = isAllClasses ? null : Number(rawClassId);
    const sectionId = !isAllClasses && req.query.sectionId ? Number(req.query.sectionId) : null;

    if (!sessionId || (!isAllClasses && (!Number.isInteger(classId) || (classId ?? 0) <= 0))) {
      res.status(400).json({ error: 'Valid academicSessionId and classId (or ALL) are required.' });
      return;
    }

    const [enrollments, secRows, allClasses, { data: sessRow }] = await Promise.all([
      fetchAllRows<{
        student_id: number;
        class_id: number;
        roll_number: number;
        section_id: number | null;
      }>((from, to) => {
        let q = sb
          .from('student_enrollments')
          .select('student_id, class_id, roll_number, section_id')
          .eq('academic_session_id', sessionId)
          .neq('status', 'WITHDRAWN');
        if (!isAllClasses && classId) {
          q = q.eq('class_id', classId);
        }
        if (sectionId && Number.isInteger(sectionId) && sectionId > 0) {
          q = q.eq('section_id', sectionId);
        }
        return q.range(from, to);
      }),
      fetchAllRows<{ id: number; name: string }>((from, to) => {
        let q = sb.from('sections').select('id, name');
        if (!isAllClasses && classId) q = q.eq('class_id', classId);
        return q.range(from, to);
      }),
      fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
        sb.from('classes').select('id, name, numeric_order').range(from, to)
      ),
      sb.from('academic_sessions').select('id, name').eq('id', sessionId).maybeSingle(),
    ]);

    const classMap = new Map(allClasses.map((c) => [Number(c.id), c]));
    const activeClassName = isAllClasses
      ? 'All Classes'
      : classId
        ? classMap.get(classId)?.name || ''
        : '';

    const studentIds = (enrollments ?? []).map((e) => Number(e.student_id));
    if (studentIds.length === 0) {
      res.json({
        date: dateParam,
        academicSessionId: sessionId,
        sessionName: sessRow?.name || '',
        classId: isAllClasses ? 'ALL' : classId,
        className: activeClassName,
        sectionId,
        rows: [],
        summary: { total: 0, marked: 0, present: 0, absent: 0, late: 0, leave: 0, unmarked: 0 },
      });
      return;
    }

    const [studentsRows, attRows] = await Promise.all([
      fetchAllRows<{
        id: number;
        student_code: string;
        admission_number: string;
        full_name: string;
        guardian_name: string;
        guardian_phone: string;
        status: string;
      }>((from, to) =>
        sb
          .from('students')
          .select('id, student_code, admission_number, full_name, guardian_name, guardian_phone, status')
          .in('id', studentIds)
          .range(from, to)
      ),
      fetchAllRows<{
        id: number;
        student_id: number;
        status: StudentAttendanceStatus;
        remarks: string;
        updated_at: string;
        created_at: string;
      }>((from, to) =>
        sb
          .from('student_attendance')
          .select('id, student_id, status, remarks, updated_at, created_at')
          .eq('attendance_date', dateParam)
          .in('student_id', studentIds)
          .range(from, to)
      ),
    ]);

    const stMap = new Map(studentsRows.map((s) => [Number(s.id), s]));
    const secMap = new Map((secRows ?? []).map((s) => [Number(s.id), String(s.name)]));
    const attMap = new Map(attRows.map((a) => [Number(a.student_id), a]));

    let present = 0;
    let absent = 0;
    let late = 0;
    let leave = 0;
    let unmarked = 0;

    const rows = (enrollments ?? [])
      .map((se) => {
        const sid = Number(se.student_id);
        const st = stMap.get(sid);
        if (!st || st.status === 'REMOVED') return null;
        const att = attMap.get(sid);
        if (att?.status === 'PRESENT') present += 1;
        else if (att?.status === 'ABSENT') absent += 1;
        else if (att?.status === 'LATE') late += 1;
        else if (att?.status === 'LEAVE') leave += 1;
        else unmarked += 1;

        const clsInfo = classMap.get(Number(se.class_id));
        return {
          attendance_id: att ? Number(att.id) : null,
          student_id: sid,
          student_code: st.student_code,
          admission_number: st.admission_number,
          roll_number: Number(se.roll_number),
          full_name: st.full_name,
          guardian_name: st.guardian_name || '',
          guardian_phone: st.guardian_phone || '',
          class_id: Number(se.class_id),
          class_name: clsInfo?.name || '',
          _class_order: clsInfo?.numeric_order ?? 999,
          section_id: se.section_id ? Number(se.section_id) : null,
          section_name: se.section_id ? secMap.get(Number(se.section_id)) ?? null : null,
          status: att ? att.status : null,
          remarks: att ? att.remarks || '' : '',
          updated_at: att ? att.updated_at : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort(
        (a, b) =>
          a._class_order - b._class_order ||
          a.class_name.localeCompare(b.class_name) ||
          (a.section_name || '').localeCompare(b.section_name || '') ||
          a.roll_number - b.roll_number ||
          a.full_name.localeCompare(b.full_name)
      )
      .map(({ _class_order: _ignored, ...rest }) => rest);

    res.json({
      date: dateParam,
      academicSessionId: sessionId,
      sessionName: sessRow?.name || '',
      classId: isAllClasses ? 'ALL' : classId,
      className: activeClassName,
      sectionId,
      rows,
      summary: {
        total: rows.length,
        marked: rows.length - unmarked,
        present,
        absent,
        late,
        leave,
        unmarked,
      },
    });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to load student attendance sheet.');
  }
});

adminAttendanceRouter.post('/students/bulk', async (req: AuthedRequest, res) => {
  const { date, academicSessionId, classId, records } = req.body ?? {};
  if (!isValidDate(date)) {
    res.status(400).json({ error: 'Valid attendance date (YYYY-MM-DD) is required.' });
    return;
  }
  const sessionId = Number(academicSessionId);
  const isAllClasses =
    classId === undefined ||
    classId === null ||
    String(classId).trim().toUpperCase() === 'ALL' ||
    Number(classId) === 0;
  const cid = isAllClasses ? null : Number(classId);

  if (!Number.isInteger(sessionId) || sessionId <= 0 || (!isAllClasses && (!Number.isInteger(cid) || (cid ?? 0) <= 0))) {
    res.status(400).json({ error: 'Valid academicSessionId and classId (or ALL) are required.' });
    return;
  }
  if (!Array.isArray(records) || records.length === 0) {
    res.status(400).json({ error: 'At least one student attendance entry is required.' });
    return;
  }

  try {
    const sb = getSupabase();
    const enrollments = await fetchAllRows<{
      student_id: number;
      class_id: number;
      section_id: number | null;
    }>((from, to) => {
      let q = sb
        .from('student_enrollments')
        .select('student_id, class_id, section_id')
        .eq('academic_session_id', sessionId)
        .neq('status', 'WITHDRAWN');
      if (!isAllClasses && cid) {
        q = q.eq('class_id', cid);
      }
      return q.range(from, to);
    });

    const enrolledMap = new Map(
      enrollments.map((e) => [
        Number(e.student_id),
        {
          classId: Number(e.class_id),
          sectionId: e.section_id ? Number(e.section_id) : null,
        },
      ])
    );

    const nowIso = new Date().toISOString();
    const upserts: Array<Record<string, unknown>> = [];
    const seen = new Set<number>();

    for (const rec of records) {
      const studentId = Number(rec?.studentId);
      const status = typeof rec?.status === 'string' ? rec.status.toUpperCase() : '';
      if (!Number.isInteger(studentId) || studentId <= 0 || seen.has(studentId)) continue;
      if (!STUDENT_STATUSES.includes(status as StudentAttendanceStatus)) {
        res.status(400).json({ error: `Invalid attendance status "${status}".` });
        return;
      }
      const enr = enrolledMap.get(studentId);
      if (!enr) {
        res.status(400).json({ error: `Student ID ${studentId} is not enrolled in this class/session.` });
        return;
      }
      seen.add(studentId);
      upserts.push({
        student_id: studentId,
        academic_session_id: sessionId,
        class_id: enr.classId,
        section_id: enr.sectionId,
        attendance_date: date,
        status,
        remarks: sanitizeRemarks(rec?.remarks),
        marked_by: req.auth!.userId,
        updated_at: nowIso,
      });
    }

    if (upserts.length === 0) {
      res.status(400).json({ error: 'No valid student attendance records to save.' });
      return;
    }

    // Save in safe chunks of 200 rows
    for (let i = 0; i < upserts.length; i += 200) {
      const batch = upserts.slice(i, i + 200);
      const { error: upErr } = await sb
        .from('student_attendance')
        .upsert(batch, { onConflict: 'student_id,attendance_date' });
      if (upErr) throw new SupabaseQueryError(upErr.message, upErr.code);
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'SAVE_STUDENT_ATTENDANCE',
      entityType: 'student_attendance',
      entityId: `${isAllClasses ? 'ALL' : cid}:${date}`,
      summary: `Saved attendance for ${upserts.length} student(s) on ${date}.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, savedCount: upserts.length, date });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to save student attendance.');
  }
});

adminAttendanceRouter.delete('/students/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid attendance record ID.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: existing, error: exErr } = await sb
      .from('student_attendance')
      .select('id, student_id, attendance_date, status')
      .eq('id', id)
      .maybeSingle();
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing) {
      res.status(404).json({ error: 'Attendance record not found.' });
      return;
    }
    const { error } = await sb.from('student_attendance').delete().eq('id', id);
    if (error) throw new SupabaseQueryError(error.message, error.code);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'DELETE_STUDENT_ATTENDANCE',
      entityType: 'student_attendance',
      entityId: id,
      summary: `Deleted student attendance #${id} (${existing.attendance_date}, ${existing.status}).`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to delete student attendance record.');
  }
});

adminAttendanceRouter.get('/students/:studentId/history', async (req: AuthedRequest, res) => {
  const studentId = Number(req.params.studentId);
  if (!Number.isInteger(studentId) || studentId <= 0) {
    res.status(400).json({ error: 'Invalid student ID.' });
    return;
  }
  const year = req.query.year ? Number(req.query.year) : null;
  const month = req.query.month ? Number(req.query.month) : null;
  const sessionId = req.query.academicSessionId ? Number(req.query.academicSessionId) : null;

  try {
    const sb = getSupabase();
    const [{ data: student }, { data: classes }, { data: sections }, { data: sessions }] =
      await Promise.all([
        sb
          .from('students')
          .select('id, student_code, admission_number, full_name, current_class_id, current_section_id, current_roll_number, guardian_name')
          .eq('id', studentId)
          .maybeSingle(),
        sb.from('classes').select('id, name'),
        sb.from('sections').select('id, name'),
        sb.from('academic_sessions').select('id, name'),
      ]);

    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const records = await fetchAllRows<{
      id: number;
      attendance_date: string;
      status: StudentAttendanceStatus;
      remarks: string;
      class_id: number;
      section_id: number | null;
      academic_session_id: number;
      updated_at: string;
    }>((from, to) => {
      let q = sb
        .from('student_attendance')
        .select('id, attendance_date, status, remarks, class_id, section_id, academic_session_id, updated_at')
        .eq('student_id', studentId)
        .order('attendance_date', { ascending: false });

      if (sessionId && Number.isInteger(sessionId) && sessionId > 0) {
        q = q.eq('academic_session_id', sessionId);
      }
      if (year && Number.isInteger(year) && year >= 2000 && year <= 2100) {
        if (month && Number.isInteger(month) && month >= 1 && month <= 12) {
          const { startDate, endDate } = getMonthDateRange(year, month);
          q = q.gte('attendance_date', startDate).lte('attendance_date', endDate);
        } else {
          q = q.gte('attendance_date', `${year}-01-01`).lte('attendance_date', `${year}-12-31`);
        }
      }
      return q.range(from, to);
    });

    const classMap = new Map((classes ?? []).map((c) => [Number(c.id), String(c.name)]));
    const secMap = new Map((sections ?? []).map((s) => [Number(s.id), String(s.name)]));
    const sessMap = new Map((sessions ?? []).map((s) => [Number(s.id), String(s.name)]));

    let present = 0;
    let absent = 0;
    let late = 0;
    let leave = 0;

    const history = records.map((r) => {
      if (r.status === 'PRESENT') present += 1;
      else if (r.status === 'ABSENT') absent += 1;
      else if (r.status === 'LATE') late += 1;
      else if (r.status === 'LEAVE') leave += 1;
      return {
        id: Number(r.id),
        attendance_date: r.attendance_date,
        status: r.status,
        remarks: r.remarks || '',
        class_name: classMap.get(Number(r.class_id)) || '',
        section_name: r.section_id ? secMap.get(Number(r.section_id)) ?? null : null,
        session_name: sessMap.get(Number(r.academic_session_id)) || '',
        updated_at: r.updated_at,
      };
    });

    const totalDays = history.length;
    res.json({
      student: {
        id: Number(student.id),
        student_code: student.student_code,
        admission_number: student.admission_number,
        full_name: student.full_name,
        guardian_name: student.guardian_name || '',
        roll_number: student.current_roll_number,
        class_name: student.current_class_id ? classMap.get(Number(student.current_class_id)) || '' : '',
        section_name: student.current_section_id ? secMap.get(Number(student.current_section_id)) || null : null,
      },
      summary: {
        totalDays,
        present,
        absent,
        late,
        leave,
        percentage: calcStudentPercentage(present, late, totalDays),
      },
      history,
    });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to load student attendance history.');
  }
});

adminAttendanceRouter.get('/students/report', async (req: AuthedRequest, res) => {
  try {
    const sb = getSupabase();
    const mode = req.query.mode === 'yearly' ? 'yearly' : 'monthly';
    const now = new Date();
    const year = Math.max(2000, Math.min(2100, Number(req.query.year) || now.getFullYear()));
    const month = Math.max(1, Math.min(12, Number(req.query.month) || now.getMonth() + 1));
    const rawClassId = typeof req.query.classId === 'string' ? req.query.classId.trim() : 'ALL';
    const isAllClasses = !rawClassId || rawClassId.toUpperCase() === 'ALL' || rawClassId === '0';
    const classId = isAllClasses ? null : Number(rawClassId);
    const sectionId = !isAllClasses && req.query.sectionId ? Number(req.query.sectionId) : null;
    const sessionIdParam = Number(req.query.academicSessionId);
    const sessionId =
      Number.isInteger(sessionIdParam) && sessionIdParam > 0
        ? sessionIdParam
        : await getCurrentSessionId();

    if (!sessionId || (!isAllClasses && (!Number.isInteger(classId) || (classId ?? 0) <= 0))) {
      res.status(400).json({ error: 'Valid academicSessionId and classId (or ALL) are required.' });
      return;
    }

    const range =
      mode === 'monthly'
        ? getMonthDateRange(year, month)
        : { startDate: `${year}-01-01`, endDate: `${year}-12-31`, daysInMonth: 365 };

    const [enrollments, allClasses, { data: sessRow }, secRows] = await Promise.all([
      fetchAllRows<{
        student_id: number;
        class_id: number;
        roll_number: number;
        section_id: number | null;
      }>((from, to) => {
        let q = sb
          .from('student_enrollments')
          .select('student_id, class_id, roll_number, section_id')
          .eq('academic_session_id', sessionId)
          .neq('status', 'WITHDRAWN');
        if (!isAllClasses && classId) {
          q = q.eq('class_id', classId);
        }
        if (sectionId && Number.isInteger(sectionId) && sectionId > 0) {
          q = q.eq('section_id', sectionId);
        }
        return q.range(from, to);
      }),
      fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
        sb.from('classes').select('id, name, numeric_order').range(from, to)
      ),
      sb.from('academic_sessions').select('id, name').eq('id', sessionId).maybeSingle(),
      fetchAllRows<{ id: number; name: string }>((from, to) => {
        let q = sb.from('sections').select('id, name');
        if (!isAllClasses && classId) q = q.eq('class_id', classId);
        return q.range(from, to);
      }),
    ]);

    const classMap = new Map(allClasses.map((c) => [Number(c.id), c]));
    const activeClassName = isAllClasses
      ? 'All Classes'
      : classId
        ? classMap.get(classId)?.name || ''
        : '';

    const studentIds = (enrollments ?? []).map((e) => Number(e.student_id));
    if (studentIds.length === 0) {
      res.json({
        mode,
        year,
        month: mode === 'monthly' ? month : null,
        sessionName: sessRow?.name || '',
        className: activeClassName,
        workingDays: 0,
        rows: [],
      });
      return;
    }

    const [stRows, attRows] = await Promise.all([
      fetchAllRows<{ id: number; admission_number: string; full_name: string; status: string }>(
        (from, to) =>
          sb
            .from('students')
            .select('id, admission_number, full_name, status')
            .in('id', studentIds)
            .range(from, to)
      ),
      fetchAllRows<{ student_id: number; attendance_date: string; status: StudentAttendanceStatus }>(
        (from, to) =>
          sb
            .from('student_attendance')
            .select('student_id, attendance_date, status')
            .in('student_id', studentIds)
            .gte('attendance_date', range.startDate)
            .lte('attendance_date', range.endDate)
            .range(from, to)
      ),
    ]);

    const stMap = new Map(stRows.map((s) => [Number(s.id), s]));
    const secMap = new Map((secRows ?? []).map((s) => [Number(s.id), String(s.name)]));
    const distinctDates = new Set<string>();
    const byStudent = new Map<
      number,
      { present: number; absent: number; late: number; leave: number; total: number }
    >();

    for (const r of attRows) {
      distinctDates.add(r.attendance_date);
      const sid = Number(r.student_id);
      const cur = byStudent.get(sid) || { present: 0, absent: 0, late: 0, leave: 0, total: 0 };
      cur.total += 1;
      if (r.status === 'PRESENT') cur.present += 1;
      else if (r.status === 'ABSENT') cur.absent += 1;
      else if (r.status === 'LATE') cur.late += 1;
      else if (r.status === 'LEAVE') cur.leave += 1;
      byStudent.set(sid, cur);
    }

    const rows = (enrollments ?? [])
      .map((se) => {
        const sid = Number(se.student_id);
        const st = stMap.get(sid);
        if (!st || st.status === 'REMOVED') return null;
        const agg = byStudent.get(sid) || { present: 0, absent: 0, late: 0, leave: 0, total: 0 };
        const clsInfo = classMap.get(Number(se.class_id));
        return {
          student_id: sid,
          admission_number: st.admission_number,
          roll_number: Number(se.roll_number),
          full_name: st.full_name,
          class_name: clsInfo?.name || '',
          _class_order: clsInfo?.numeric_order ?? 999,
          section_name: se.section_id ? secMap.get(Number(se.section_id)) ?? null : null,
          total_days: agg.total,
          present: agg.present,
          absent: agg.absent,
          late: agg.late,
          leave: agg.leave,
          percentage: calcStudentPercentage(agg.present, agg.late, agg.total),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort(
        (a, b) =>
          a._class_order - b._class_order ||
          a.class_name.localeCompare(b.class_name) ||
          (a.section_name || '').localeCompare(b.section_name || '') ||
          a.roll_number - b.roll_number ||
          a.full_name.localeCompare(b.full_name)
      )
      .map(({ _class_order: _ignored, ...rest }) => rest);

    res.json({
      mode,
      year,
      month: mode === 'monthly' ? month : null,
      startDate: range.startDate,
      endDate: range.endDate,
      sessionName: sessRow?.name || '',
      className: activeClassName,
      workingDays: distinctDates.size,
      rows,
    });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to generate student attendance report.');
  }
});

// ===========================================================================
// 2. TEACHER & STAFF ATTENDANCE (Admin / Director)
// ===========================================================================

adminAttendanceRouter.get('/teachers/dashboard', async (req: AuthedRequest, res) => {
  try {
    const sb = getSupabase();
    const dateParam = typeof req.query.date === 'string' && isValidDate(req.query.date)
      ? req.query.date
      : getTodayIso();

    const [teachersRows, attRows] = await Promise.all([
      fetchAllRows<{ id: number; status: string }>((from, to) =>
        sb.from('teachers').select('id, status').neq('status', 'REMOVED').range(from, to)
      ),
      fetchAllRows<{ teacher_id: number; status: TeacherAttendanceStatus; is_late_arrival: number }>(
        (from, to) =>
          sb
            .from('teacher_attendance')
            .select('teacher_id, status, is_late_arrival')
            .eq('attendance_date', dateParam)
            .range(from, to)
      ),
    ]);

    const activeTeacherIds = new Set(teachersRows.map((t) => Number(t.id)));
    let presentToday = 0;
    let absentToday = 0;
    let lateToday = 0;
    let halfDayToday = 0;
    let onLeaveToday = 0;
    let markedToday = 0;

    for (const r of attRows) {
      if (!activeTeacherIds.has(Number(r.teacher_id))) continue;
      markedToday += 1;
      if (r.status === 'PRESENT') presentToday += 1;
      else if (r.status === 'ABSENT') absentToday += 1;
      else if (r.status === 'LATE') lateToday += 1;
      else if (r.status === 'HALF_DAY') halfDayToday += 1;
      else if (r.status === 'LEAVE') onLeaveToday += 1;
      // Also reflect late arrival flag when status is PRESENT? Keep primary status mutually exclusive + provide lateArrivals count
    }

    const lateArrivalsCount = attRows.filter(
      (r) => activeTeacherIds.has(Number(r.teacher_id)) && (r.status === 'LATE' || Number(r.is_late_arrival) === 1)
    ).length;

    res.json({
      date: dateParam,
      totalTeachers: teachersRows.length,
      markedToday,
      unmarkedToday: Math.max(0, teachersRows.length - markedToday),
      presentToday,
      absentToday,
      lateToday,
      lateArrivalsCount,
      halfDayToday,
      onLeaveToday,
    });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to load teacher attendance dashboard.');
  }
});

adminAttendanceRouter.get('/teachers', async (req: AuthedRequest, res) => {
  try {
    const sb = getSupabase();
    const dateParam = typeof req.query.date === 'string' ? req.query.date : getTodayIso();
    if (!isValidDate(dateParam)) {
      res.status(400).json({ error: 'Valid attendance date (YYYY-MM-DD) is required.' });
      return;
    }

    const [config, teachersRows, attRows] = await Promise.all([
      getAttendanceConfig(),
      fetchAllRows<{
        id: number;
        teacher_code: string;
        full_name: string;
        qualification: string;
        phone: string;
        status: string;
      }>((from, to) =>
        sb
          .from('teachers')
          .select('id, teacher_code, full_name, qualification, phone, status')
          .neq('status', 'REMOVED')
          .range(from, to)
      ),
      fetchAllRows<{
        id: number;
        teacher_id: number;
        status: TeacherAttendanceStatus;
        check_in_time: string | null;
        check_out_time: string | null;
        working_hours: number | null;
        is_late_arrival: number;
        is_early_departure: number;
        late_minutes: number;
        early_minutes: number;
        remarks: string;
        updated_at: string;
      }>((from, to) =>
        sb
          .from('teacher_attendance')
          .select(
            'id, teacher_id, status, check_in_time, check_out_time, working_hours, is_late_arrival, is_early_departure, late_minutes, early_minutes, remarks, updated_at'
          )
          .eq('attendance_date', dateParam)
          .range(from, to)
      ),
    ]);

    const attMap = new Map(attRows.map((a) => [Number(a.teacher_id), a]));

    const rows = teachersRows
      .map((t) => {
        const att = attMap.get(Number(t.id));
        return {
          attendance_id: att ? Number(att.id) : null,
          teacher_id: Number(t.id),
          teacher_code: t.teacher_code,
          full_name: t.full_name,
          qualification: t.qualification || '',
          phone: t.phone || '',
          teacher_status: t.status,
          status: att ? att.status : null,
          check_in_time: att?.check_in_time || '',
          check_out_time: att?.check_out_time || '',
          working_hours: att?.working_hours ?? null,
          is_late_arrival: att ? Boolean(att.is_late_arrival) : false,
          is_early_departure: att ? Boolean(att.is_early_departure) : false,
          late_minutes: att ? Number(att.late_minutes || 0) : 0,
          early_minutes: att ? Number(att.early_minutes || 0) : 0,
          remarks: att?.remarks || '',
          updated_at: att?.updated_at || null,
        };
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name));

    res.json({ date: dateParam, config, rows });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to load teacher attendance sheet.');
  }
});

adminAttendanceRouter.post('/teachers/bulk', async (req: AuthedRequest, res) => {
  const { date, academicSessionId, records, reason } = req.body ?? {};
  if (!isValidDate(date)) {
    res.status(400).json({ error: 'Valid attendance date (YYYY-MM-DD) is required.' });
    return;
  }
  if (!Array.isArray(records) || records.length === 0) {
    res.status(400).json({ error: 'At least one teacher attendance entry is required.' });
    return;
  }

  try {
    const sb = getSupabase();
    const sessionId =
      Number.isInteger(Number(academicSessionId)) && Number(academicSessionId) > 0
        ? Number(academicSessionId)
        : await getCurrentSessionId();
    const [config, validTeachers, existingRows] = await Promise.all([
      getAttendanceConfig(),
      fetchAllRows<{ id: number }>((from, to) =>
        sb.from('teachers').select('id').neq('status', 'REMOVED').range(from, to)
      ),
      fetchAllRows<{
        id: number;
        teacher_id: number;
        status: string;
        check_in_time: string | null;
        check_out_time: string | null;
        working_hours: number | null;
        remarks: string;
      }>((from, to) =>
        sb
          .from('teacher_attendance')
          .select('id, teacher_id, status, check_in_time, check_out_time, working_hours, remarks')
          .eq('attendance_date', date)
          .range(from, to)
      ),
    ]);

    const validSet = new Set(validTeachers.map((t) => Number(t.id)));
    const existingMap = new Map(existingRows.map((r) => [Number(r.teacher_id), r]));
    const nowIso = new Date().toISOString();
    const cleanReason = sanitizeRemarks(reason) || 'Daily teacher attendance entry';

    let savedCount = 0;
    const seen = new Set<number>();

    for (const rec of records) {
      const teacherId = Number(rec?.teacherId);
      const status = typeof rec?.status === 'string' ? rec.status.toUpperCase() : '';
      if (!Number.isInteger(teacherId) || teacherId <= 0 || seen.has(teacherId)) continue;
      if (!validSet.has(teacherId)) {
        res.status(400).json({ error: `Teacher ID ${teacherId} is not a valid active teacher.` });
        return;
      }
      if (!TEACHER_STATUSES.includes(status as TeacherAttendanceStatus)) {
        res.status(400).json({ error: `Invalid teacher attendance status "${status}".` });
        return;
      }

      const checkIn = status === 'ABSENT' || status === 'LEAVE' ? null : normalizeTime(rec?.checkInTime);
      const checkOut = status === 'ABSENT' || status === 'LEAVE' ? null : normalizeTime(rec?.checkOutTime);
      if (checkIn && checkOut && (parseTimeToMinutes(checkOut) ?? 0) < (parseTimeToMinutes(checkIn) ?? 0)) {
        res.status(400).json({ error: 'Check-out time cannot be earlier than check-in time.' });
        return;
      }

      const metrics = computeTeacherMetrics(status as TeacherAttendanceStatus, checkIn, checkOut, config);
      const remarks = sanitizeRemarks(rec?.remarks);
      const prev = existingMap.get(teacherId);
      seen.add(teacherId);

      const payload = {
        teacher_id: teacherId,
        academic_session_id: sessionId,
        attendance_date: date,
        status,
        check_in_time: checkIn,
        check_out_time: checkOut,
        working_hours: metrics.workingHours,
        is_late_arrival: metrics.isLateArrival,
        is_early_departure: metrics.isEarlyDeparture,
        late_minutes: metrics.lateMinutes,
        early_minutes: metrics.earlyMinutes,
        remarks,
        marked_by: prev ? undefined : req.auth!.userId,
        updated_by: req.auth!.userId,
        updated_at: nowIso,
      };

      const { data: savedRow, error: upErr } = await sb
        .from('teacher_attendance')
        .upsert(payload, { onConflict: 'teacher_id,attendance_date' })
        .select('id')
        .single();
      if (upErr) throw new SupabaseQueryError(upErr.message, upErr.code);

      const changed =
        !prev ||
        prev.status !== status ||
        (prev.check_in_time || null) !== checkIn ||
        (prev.check_out_time || null) !== checkOut ||
        (prev.remarks || '') !== remarks;

      if (changed) {
        await logTeacherHistory({
          teacherAttendanceId: savedRow ? Number(savedRow.id) : null,
          teacherId,
          attendanceDate: date,
          action: prev ? 'UPDATE' : 'CREATE',
          previousData: prev
            ? {
                status: prev.status,
                check_in_time: prev.check_in_time,
                check_out_time: prev.check_out_time,
                working_hours: prev.working_hours,
                remarks: prev.remarks,
              }
            : null,
          newData: {
            status,
            check_in_time: checkIn,
            check_out_time: checkOut,
            working_hours: metrics.workingHours,
            remarks,
          },
          reason: cleanReason,
          changedBy: req.auth!.userId,
          changedByUsername: req.auth!.username,
        });
      }
      savedCount += 1;
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'SAVE_TEACHER_ATTENDANCE',
      entityType: 'teacher_attendance',
      entityId: date,
      summary: `Saved attendance for ${savedCount} teacher(s)/staff on ${date}.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, savedCount, date });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to save teacher attendance.');
  }
});

// Director correction endpoint (mandatory reason + edit history audit log)
adminAttendanceRouter.put('/teachers/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid teacher attendance record ID.' });
    return;
  }

  const { status, checkInTime, checkOutTime, remarks, reason } = req.body ?? {};
  const cleanStatus = typeof status === 'string' ? status.toUpperCase() : '';
  if (!TEACHER_STATUSES.includes(cleanStatus as TeacherAttendanceStatus)) {
    res.status(400).json({ error: 'Valid attendance status is required.' });
    return;
  }
  const cleanReason = sanitizeRemarks(reason);
  if (cleanReason.length < 3) {
    res.status(400).json({ error: 'Please provide a brief reason for this attendance correction.' });
    return;
  }

  const checkIn = cleanStatus === 'ABSENT' || cleanStatus === 'LEAVE' ? null : normalizeTime(checkInTime);
  const checkOut = cleanStatus === 'ABSENT' || cleanStatus === 'LEAVE' ? null : normalizeTime(checkOutTime);
  if (checkIn && checkOut && (parseTimeToMinutes(checkOut) ?? 0) < (parseTimeToMinutes(checkIn) ?? 0)) {
    res.status(400).json({ error: 'Check-out time cannot be earlier than check-in time.' });
    return;
  }

  try {
    const sb = getSupabase();
    const [config, { data: prev, error: prevErr }] = await Promise.all([
      getAttendanceConfig(),
      sb
        .from('teacher_attendance')
        .select('*')
        .eq('id', id)
        .maybeSingle(),
    ]);
    if (prevErr) throw new SupabaseQueryError(prevErr.message, prevErr.code);
    if (!prev) {
      res.status(404).json({ error: 'Teacher attendance record not found.' });
      return;
    }

    const metrics = computeTeacherMetrics(cleanStatus as TeacherAttendanceStatus, checkIn, checkOut, config);
    const cleanRemarks = sanitizeRemarks(remarks);
    const nowIso = new Date().toISOString();

    const { data: updated, error: upErr } = await sb
      .from('teacher_attendance')
      .update({
        status: cleanStatus,
        check_in_time: checkIn,
        check_out_time: checkOut,
        working_hours: metrics.workingHours,
        is_late_arrival: metrics.isLateArrival,
        is_early_departure: metrics.isEarlyDeparture,
        late_minutes: metrics.lateMinutes,
        early_minutes: metrics.earlyMinutes,
        remarks: cleanRemarks,
        updated_by: req.auth!.userId,
        updated_at: nowIso,
      })
      .eq('id', id)
      .select('*')
      .single();
    if (upErr) throw new SupabaseQueryError(upErr.message, upErr.code);

    await logTeacherHistory({
      teacherAttendanceId: id,
      teacherId: Number(prev.teacher_id),
      attendanceDate: String(prev.attendance_date),
      action: 'CORRECT',
      previousData: {
        status: prev.status,
        check_in_time: prev.check_in_time,
        check_out_time: prev.check_out_time,
        working_hours: prev.working_hours,
        remarks: prev.remarks,
      },
      newData: {
        status: cleanStatus,
        check_in_time: checkIn,
        check_out_time: checkOut,
        working_hours: metrics.workingHours,
        remarks: cleanRemarks,
      },
      reason: cleanReason,
      changedBy: req.auth!.userId,
      changedByUsername: req.auth!.username,
    });

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CORRECT_TEACHER_ATTENDANCE',
      entityType: 'teacher_attendance',
      entityId: id,
      summary: `Corrected teacher attendance #${id} (${prev.attendance_date}) to ${cleanStatus}. Reason: ${cleanReason}`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, record: updated });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to correct teacher attendance.');
  }
});

adminAttendanceRouter.delete('/teachers/:id', async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid teacher attendance record ID.' });
    return;
  }
  const cleanReason = sanitizeRemarks(req.body?.reason || req.query?.reason) || 'Removed by Director';

  try {
    const sb = getSupabase();
    const { data: prev, error: prevErr } = await sb
      .from('teacher_attendance')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (prevErr) throw new SupabaseQueryError(prevErr.message, prevErr.code);
    if (!prev) {
      res.status(404).json({ error: 'Teacher attendance record not found.' });
      return;
    }

    await logTeacherHistory({
      teacherAttendanceId: null,
      teacherId: Number(prev.teacher_id),
      attendanceDate: String(prev.attendance_date),
      action: 'DELETE',
      previousData: {
        status: prev.status,
        check_in_time: prev.check_in_time,
        check_out_time: prev.check_out_time,
        working_hours: prev.working_hours,
        remarks: prev.remarks,
      },
      newData: null,
      reason: cleanReason,
      changedBy: req.auth!.userId,
      changedByUsername: req.auth!.username,
    });

    const { error } = await sb.from('teacher_attendance').delete().eq('id', id);
    if (error) throw new SupabaseQueryError(error.message, error.code);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'DELETE_TEACHER_ATTENDANCE',
      entityType: 'teacher_attendance',
      entityId: id,
      summary: `Deleted teacher attendance #${id} (${prev.attendance_date}, ${prev.status}).`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to delete teacher attendance record.');
  }
});

adminAttendanceRouter.get('/teachers/:teacherId/history', async (req: AuthedRequest, res) => {
  const teacherId = Number(req.params.teacherId);
  if (!Number.isInteger(teacherId) || teacherId <= 0) {
    res.status(400).json({ error: 'Invalid teacher ID.' });
    return;
  }
  const year = req.query.year ? Number(req.query.year) : null;
  const month = req.query.month ? Number(req.query.month) : null;

  try {
    const sb = getSupabase();
    const { data: teacher } = await sb
      .from('teachers')
      .select('id, teacher_code, full_name, qualification, phone, email, status')
      .eq('id', teacherId)
      .maybeSingle();
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }

    const [records, editHistory] = await Promise.all([
      fetchAllRows<{
        id: number;
        attendance_date: string;
        status: TeacherAttendanceStatus;
        check_in_time: string | null;
        check_out_time: string | null;
        working_hours: number | null;
        is_late_arrival: number;
        is_early_departure: number;
        late_minutes: number;
        early_minutes: number;
        remarks: string;
        updated_at: string;
      }>((from, to) => {
        let q = sb
          .from('teacher_attendance')
          .select('*')
          .eq('teacher_id', teacherId)
          .order('attendance_date', { ascending: false });
        if (year && Number.isInteger(year) && year >= 2000 && year <= 2100) {
          if (month && Number.isInteger(month) && month >= 1 && month <= 12) {
            const { startDate, endDate } = getMonthDateRange(year, month);
            q = q.gte('attendance_date', startDate).lte('attendance_date', endDate);
          } else {
            q = q.gte('attendance_date', `${year}-01-01`).lte('attendance_date', `${year}-12-31`);
          }
        }
        return q.range(from, to);
      }),
      fetchAllRows<{
        id: number;
        teacher_attendance_id: number | null;
        attendance_date: string;
        action: string;
        previous_data: Record<string, unknown> | null;
        new_data: Record<string, unknown> | null;
        reason: string;
        changed_by_username: string;
        changed_at: string;
      }>((from, to) =>
        sb
          .from('teacher_attendance_history')
          .select('*')
          .eq('teacher_id', teacherId)
          .order('changed_at', { ascending: false })
          .range(from, to)
      ),
    ]);

    let present = 0;
    let absent = 0;
    let late = 0;
    let halfDay = 0;
    let leave = 0;
    let lateArrivals = 0;
    let earlyDepartures = 0;
    let totalHours = 0;

    for (const r of records) {
      if (r.status === 'PRESENT') present += 1;
      else if (r.status === 'ABSENT') absent += 1;
      else if (r.status === 'LATE') late += 1;
      else if (r.status === 'HALF_DAY') halfDay += 1;
      else if (r.status === 'LEAVE') leave += 1;
      if (r.is_late_arrival) lateArrivals += 1;
      if (r.is_early_departure) earlyDepartures += 1;
      if (typeof r.working_hours === 'number') totalHours += r.working_hours;
    }

    const totalWorkingDays = records.length;
    res.json({
      teacher,
      summary: {
        totalWorkingDays,
        present,
        absent,
        late,
        halfDay,
        leave,
        lateArrivals,
        earlyDepartures,
        totalWorkingHours: round2(totalHours),
        percentage: calcTeacherPercentage(present, late, halfDay, totalWorkingDays),
      },
      history: records.map((r) => ({
        ...r,
        id: Number(r.id),
        is_late_arrival: Boolean(r.is_late_arrival),
        is_early_departure: Boolean(r.is_early_departure),
      })),
      editHistory,
    });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to load teacher attendance history.');
  }
});

adminAttendanceRouter.get('/teachers/report', async (req: AuthedRequest, res) => {
  try {
    const sb = getSupabase();
    const mode = req.query.mode === 'yearly' ? 'yearly' : 'monthly';
    const now = new Date();
    const year = Math.max(2000, Math.min(2100, Number(req.query.year) || now.getFullYear()));
    const month = Math.max(1, Math.min(12, Number(req.query.month) || now.getMonth() + 1));

    const range =
      mode === 'monthly'
        ? getMonthDateRange(year, month)
        : { startDate: `${year}-01-01`, endDate: `${year}-12-31`, daysInMonth: 365 };

    const [teachersRows, attRows] = await Promise.all([
      fetchAllRows<{ id: number; teacher_code: string; full_name: string; qualification: string }>(
        (from, to) =>
          sb
            .from('teachers')
            .select('id, teacher_code, full_name, qualification')
            .neq('status', 'REMOVED')
            .range(from, to)
      ),
      fetchAllRows<{
        teacher_id: number;
        attendance_date: string;
        status: TeacherAttendanceStatus;
        working_hours: number | null;
        is_late_arrival: number;
        is_early_departure: number;
      }>((from, to) =>
        sb
          .from('teacher_attendance')
          .select('teacher_id, attendance_date, status, working_hours, is_late_arrival, is_early_departure')
          .gte('attendance_date', range.startDate)
          .lte('attendance_date', range.endDate)
          .range(from, to)
      ),
    ]);

    const distinctDates = new Set<string>();
    const byTeacher = new Map<
      number,
      {
        present: number;
        absent: number;
        late: number;
        halfDay: number;
        leave: number;
        lateArrivals: number;
        earlyDepartures: number;
        totalHours: number;
        total: number;
      }
    >();

    for (const r of attRows) {
      distinctDates.add(r.attendance_date);
      const tid = Number(r.teacher_id);
      const cur = byTeacher.get(tid) || {
        present: 0,
        absent: 0,
        late: 0,
        halfDay: 0,
        leave: 0,
        lateArrivals: 0,
        earlyDepartures: 0,
        totalHours: 0,
        total: 0,
      };
      cur.total += 1;
      if (r.status === 'PRESENT') cur.present += 1;
      else if (r.status === 'ABSENT') cur.absent += 1;
      else if (r.status === 'LATE') cur.late += 1;
      else if (r.status === 'HALF_DAY') cur.halfDay += 1;
      else if (r.status === 'LEAVE') cur.leave += 1;
      if (r.is_late_arrival) cur.lateArrivals += 1;
      if (r.is_early_departure) cur.earlyDepartures += 1;
      if (typeof r.working_hours === 'number') cur.totalHours += r.working_hours;
      byTeacher.set(tid, cur);
    }

    const rows = teachersRows
      .map((t) => {
        const tid = Number(t.id);
        const agg = byTeacher.get(tid) || {
          present: 0,
          absent: 0,
          late: 0,
          halfDay: 0,
          leave: 0,
          lateArrivals: 0,
          earlyDepartures: 0,
          totalHours: 0,
          total: 0,
        };
        return {
          teacher_id: tid,
          teacher_code: t.teacher_code,
          full_name: t.full_name,
          qualification: t.qualification || '',
          total_working_days: agg.total,
          present_days: agg.present,
          absent_days: agg.absent,
          late_days: agg.late,
          half_days: agg.halfDay,
          leave_days: agg.leave,
          late_arrivals: agg.lateArrivals,
          early_departures: agg.earlyDepartures,
          total_working_hours: round2(agg.totalHours),
          attendance_percentage: calcTeacherPercentage(agg.present, agg.late, agg.halfDay, agg.total),
        };
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name));

    res.json({
      mode,
      year,
      month: mode === 'monthly' ? month : null,
      startDate: range.startDate,
      endDate: range.endDate,
      totalWorkingDays: distinctDates.size,
      rows,
    });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to generate teacher attendance report.');
  }
});

// ===========================================================================
// 3. SALARY ATTENDANCE SUMMARY (No automatic deduction without Director approval)
// ===========================================================================

adminAttendanceRouter.get('/teachers/salary-summary', async (req: AuthedRequest, res) => {
  try {
    const sb = getSupabase();
    const now = new Date();
    const year = Math.max(2000, Math.min(2100, Number(req.query.year) || now.getFullYear()));
    const month = Math.max(1, Math.min(12, Number(req.query.month) || now.getMonth() + 1));
    const { startDate, endDate } = getMonthDateRange(year, month);

    const [teachersRows, attRows, salaryRows] = await Promise.all([
      fetchAllRows<{ id: number; teacher_code: string; full_name: string; qualification: string }>(
        (from, to) =>
          sb
            .from('teachers')
            .select('id, teacher_code, full_name, qualification')
            .neq('status', 'REMOVED')
            .range(from, to)
      ),
      fetchAllRows<{
        teacher_id: number;
        attendance_date: string;
        status: TeacherAttendanceStatus;
        working_hours: number | null;
      }>((from, to) =>
        sb
          .from('teacher_attendance')
          .select('teacher_id, attendance_date, status, working_hours')
          .gte('attendance_date', startDate)
          .lte('attendance_date', endDate)
          .range(from, to)
      ),
      fetchAllRows<{
        id: number;
        teacher_id: number;
        monthly_base_salary: number;
        suggested_payable: number;
        approved_payable: number;
        deduction_approved: number;
        status: 'DRAFT' | 'APPROVED';
        notes: string;
        approved_at: string | null;
        updated_at: string;
      }>((from, to) =>
        sb
          .from('teacher_salary_summaries')
          .select('*')
          .eq('year', year)
          .eq('month', month)
          .range(from, to)
      ),
    ]);

    const schoolDates = new Set<string>();
    const attByTeacher = new Map<
      number,
      { present: number; absent: number; late: number; halfDay: number; leave: number; hours: number; total: number }
    >();
    for (const r of attRows) {
      schoolDates.add(r.attendance_date);
      const tid = Number(r.teacher_id);
      const cur = attByTeacher.get(tid) || {
        present: 0,
        absent: 0,
        late: 0,
        halfDay: 0,
        leave: 0,
        hours: 0,
        total: 0,
      };
      cur.total += 1;
      if (r.status === 'PRESENT') cur.present += 1;
      else if (r.status === 'ABSENT') cur.absent += 1;
      else if (r.status === 'LATE') cur.late += 1;
      else if (r.status === 'HALF_DAY') cur.halfDay += 1;
      else if (r.status === 'LEAVE') cur.leave += 1;
      if (typeof r.working_hours === 'number') cur.hours += r.working_hours;
      attByTeacher.set(tid, cur);
    }

    const salaryMap = new Map(salaryRows.map((s) => [Number(s.teacher_id), s]));
    const monthlyWorkingDays = schoolDates.size;

    const rows = teachersRows
      .map((t) => {
        const tid = Number(t.id);
        const agg = attByTeacher.get(tid) || {
          present: 0,
          absent: 0,
          late: 0,
          halfDay: 0,
          leave: 0,
          hours: 0,
          total: 0,
        };
        const saved = salaryMap.get(tid);
        const baseSalary = saved ? Number(saved.monthly_base_salary || 0) : 0;
        const pct = calcTeacherPercentage(agg.present, agg.late, agg.halfDay, agg.total);
        // Suggested payable strictly informational until Director explicitly approves deduction
        const payableUnits = agg.present + agg.late + agg.leave + agg.halfDay * 0.5;
        const suggestedPayable =
          agg.total > 0 && baseSalary > 0
            ? round2((baseSalary * payableUnits) / agg.total)
            : baseSalary;

        const deductionApproved = saved ? Boolean(saved.deduction_approved) : false;
        const approvedPayable = saved
          ? Number(saved.approved_payable)
          : baseSalary;

        return {
          summary_id: saved ? Number(saved.id) : null,
          teacher_id: tid,
          teacher_code: t.teacher_code,
          full_name: t.full_name,
          qualification: t.qualification || '',
          total_working_days: agg.total,
          present_days: agg.present,
          absent_days: agg.absent,
          late_days: agg.late,
          half_days: agg.halfDay,
          leave_days: agg.leave,
          total_working_hours: round2(agg.hours),
          attendance_percentage: pct,
          monthly_base_salary: baseSalary,
          suggested_payable: suggestedPayable,
          approved_payable: approvedPayable,
          deduction_approved: deductionApproved,
          status: saved ? saved.status : 'DRAFT',
          notes: saved?.notes || '',
          approved_at: saved?.approved_at || null,
        };
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name));

    res.json({
      year,
      month,
      startDate,
      endDate,
      monthlyWorkingDays,
      rows,
    });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to load salary attendance summary.');
  }
});

adminAttendanceRouter.post('/teachers/salary-summary/save', async (req: AuthedRequest, res) => {
  const {
    teacherId,
    year,
    month,
    monthlyBaseSalary,
    deductionApproved,
    approvedPayable,
    approve,
    notes,
  } = req.body ?? {};

  const tid = Number(teacherId);
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(tid) || tid <= 0) {
    res.status(400).json({ error: 'Valid teacherId is required.' });
    return;
  }
  if (!Number.isInteger(y) || y < 2000 || y > 2100 || !Number.isInteger(m) || m < 1 || m > 12) {
    res.status(400).json({ error: 'Valid year and month are required.' });
    return;
  }

  const baseSalary = Number(monthlyBaseSalary);
  if (!Number.isFinite(baseSalary) || baseSalary < 0 || baseSalary > 10000000) {
    res.status(400).json({ error: 'Monthly base salary must be a valid non-negative amount.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { startDate, endDate } = getMonthDateRange(y, m);
    const [sessionId, attRows] = await Promise.all([
      getCurrentSessionId(),
      fetchAllRows<{ status: TeacherAttendanceStatus }>((from, to) =>
        sb
          .from('teacher_attendance')
          .select('status')
          .eq('teacher_id', tid)
          .gte('attendance_date', startDate)
          .lte('attendance_date', endDate)
          .range(from, to)
      ),
    ]);

    let present = 0;
    let absent = 0;
    let late = 0;
    let halfDay = 0;
    let leave = 0;
    for (const r of attRows) {
      if (r.status === 'PRESENT') present += 1;
      else if (r.status === 'ABSENT') absent += 1;
      else if (r.status === 'LATE') late += 1;
      else if (r.status === 'HALF_DAY') halfDay += 1;
      else if (r.status === 'LEAVE') leave += 1;
    }

    const total = attRows.length;
    const pct = calcTeacherPercentage(present, late, halfDay, total);
    const payableUnits = present + late + leave + halfDay * 0.5;
    const suggestedPayable =
      total > 0 && baseSalary > 0 ? round2((baseSalary * payableUnits) / total) : round2(baseSalary);

    // Crucial business rule: NEVER automatically deduct salary without explicit Director approval!
    const isDeductionApproved = Boolean(deductionApproved);
    const parsedOverride =
      approvedPayable !== undefined && approvedPayable !== null && approvedPayable !== ''
        ? Number(approvedPayable)
        : null;

    let finalPayable = round2(baseSalary);
    if (isDeductionApproved) {
      if (parsedOverride !== null && Number.isFinite(parsedOverride) && parsedOverride >= 0 && parsedOverride <= 10000000) {
        finalPayable = round2(parsedOverride);
      } else {
        finalPayable = suggestedPayable;
      }
    }

    const isApproved = Boolean(approve);
    const nowIso = new Date().toISOString();

    const { error } = await sb.from('teacher_salary_summaries').upsert(
      {
        teacher_id: tid,
        academic_session_id: sessionId,
        year: y,
        month: m,
        monthly_base_salary: round2(baseSalary),
        total_working_days: total,
        present_days: present,
        absent_days: absent,
        late_days: late,
        half_days: halfDay,
        leave_days: leave,
        attendance_percentage: pct,
        suggested_payable: suggestedPayable,
        approved_payable: finalPayable,
        deduction_approved: isDeductionApproved ? 1 : 0,
        status: isApproved ? 'APPROVED' : 'DRAFT',
        notes: sanitizeRemarks(notes),
        approved_by: isApproved ? req.auth!.userId : null,
        approved_at: isApproved ? nowIso : null,
        updated_at: nowIso,
      },
      { onConflict: 'teacher_id,year,month' }
    );
    if (error) throw new SupabaseQueryError(error.message, error.code);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: isApproved ? 'APPROVE_TEACHER_SALARY_SUMMARY' : 'SAVE_TEACHER_SALARY_SUMMARY',
      entityType: 'teacher_salary_summaries',
      entityId: `${tid}:${y}-${m}`,
      summary: `${isApproved ? 'Approved' : 'Saved'} salary attendance summary for teacher #${tid} (${y}-${String(m).padStart(2, '0')}). Deduction approved: ${isDeductionApproved ? 'Yes' : 'No'}.`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      suggestedPayable,
      approvedPayable: finalPayable,
      deductionApproved: isDeductionApproved,
      status: isApproved ? 'APPROVED' : 'DRAFT',
    });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to save salary attendance summary.');
  }
});

// ===========================================================================
// 4. TEACHER SELF-SERVICE ATTENDANCE ROUTER (STRICTLY READ-ONLY!)
// ===========================================================================
export const teacherAttendanceRouter = Router();
teacherAttendanceRouter.use(requireAuth, requireRole('TEACHER'));

teacherAttendanceRouter.get('/me', async (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(403).json({ error: 'Teacher profile not found.' });
    return;
  }

  try {
    const sb = getSupabase();
    const mode = req.query.mode === 'yearly' ? 'yearly' : 'monthly';
    const now = new Date();
    const year = Math.max(2000, Math.min(2100, Number(req.query.year) || now.getFullYear()));
    const month = Math.max(1, Math.min(12, Number(req.query.month) || now.getMonth() + 1));
    const range =
      mode === 'monthly'
        ? getMonthDateRange(year, month)
        : { startDate: `${year}-01-01`, endDate: `${year}-12-31`, daysInMonth: 365 };

    const [{ data: teacher }, records] = await Promise.all([
      sb
        .from('teachers')
        .select('id, teacher_code, full_name, qualification')
        .eq('id', teacherId)
        .maybeSingle(),
      fetchAllRows<{
        id: number;
        attendance_date: string;
        status: TeacherAttendanceStatus;
        check_in_time: string | null;
        check_out_time: string | null;
        working_hours: number | null;
        is_late_arrival: number;
        is_early_departure: number;
        late_minutes: number;
        early_minutes: number;
        remarks: string;
        updated_at: string;
      }>((from, to) =>
        sb
          .from('teacher_attendance')
          .select(
            'id, attendance_date, status, check_in_time, check_out_time, working_hours, is_late_arrival, is_early_departure, late_minutes, early_minutes, remarks, updated_at'
          )
          .eq('teacher_id', teacherId)
          .gte('attendance_date', range.startDate)
          .lte('attendance_date', range.endDate)
          .order('attendance_date', { ascending: false })
          .range(from, to)
      ),
    ]);

    let present = 0;
    let absent = 0;
    let late = 0;
    let halfDay = 0;
    let leave = 0;
    let lateArrivals = 0;
    let earlyDepartures = 0;
    let totalHours = 0;

    for (const r of records) {
      if (r.status === 'PRESENT') present += 1;
      else if (r.status === 'ABSENT') absent += 1;
      else if (r.status === 'LATE') late += 1;
      else if (r.status === 'HALF_DAY') halfDay += 1;
      else if (r.status === 'LEAVE') leave += 1;
      if (r.is_late_arrival) lateArrivals += 1;
      if (r.is_early_departure) earlyDepartures += 1;
      if (typeof r.working_hours === 'number') totalHours += r.working_hours;
    }

    const totalWorkingDays = records.length;
    res.json({
      teacher,
      mode,
      year,
      month: mode === 'monthly' ? month : null,
      startDate: range.startDate,
      endDate: range.endDate,
      summary: {
        totalWorkingDays,
        present,
        absent,
        late,
        halfDay,
        leave,
        lateArrivals,
        earlyDepartures,
        totalWorkingHours: round2(totalHours),
        percentage: calcTeacherPercentage(present, late, halfDay, totalWorkingDays),
      },
      records: records.map((r) => ({
        ...r,
        id: Number(r.id),
        is_late_arrival: Boolean(r.is_late_arrival),
        is_early_departure: Boolean(r.is_early_departure),
      })),
    });
  } catch (err) {
    handleAttendanceError(res, err, 'Failed to load your attendance records.');
  }
});
