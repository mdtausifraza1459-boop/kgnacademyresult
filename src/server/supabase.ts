import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let supabaseClient: SupabaseClient | null = null;
let cachedConfigKey = '';

export class SupabaseNotConfiguredError extends Error {
  readonly status = 503;
  constructor() {
    super(
      'Supabase database is not configured yet. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in your environment variables and run supabase/schema.sql in your Supabase SQL Editor.'
    );
    this.name = 'SupabaseNotConfiguredError';
  }
}

export class SupabaseQueryError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'SupabaseQueryError';
    this.code = code;
  }
}

function getSupabaseCredentials(): { url: string; serviceKey: string } {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, serviceKey };
}

export function isSupabaseConfigured(): boolean {
  const { url, serviceKey } = getSupabaseCredentials();
  return Boolean(url && /^https?:\/\//i.test(url) && serviceKey);
}

export function getSupabase(): SupabaseClient {
  const { url, serviceKey } = getSupabaseCredentials();
  if (!url || !/^https?:\/\//i.test(url) || !serviceKey) {
    throw new SupabaseNotConfiguredError();
  }
  const key = `${url}::${serviceKey}`;
  if (!supabaseClient || cachedConfigKey !== key) {
    supabaseClient = createClient(url, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    cachedConfigKey = key;
  }
  return supabaseClient;
}

export function unwrapSupabase<T>(result: {
  data: T | null;
  error: { message: string; code?: string } | null;
}): T {
  if (result.error) {
    throw new SupabaseQueryError(result.error.message, result.error.code);
  }
  return result.data as T;
}

export async function fetchAllRows<T = Record<string, unknown>>(
  buildQuery: (from: number, to: number) => PromiseLike<{
    data: T[] | null;
    error: { message: string; code?: string } | null;
  }>,
  pageSize = 1000
): Promise<T[]> {
  const all: T[] = [];
  let from = 0;
  while (true) {
    const to = from + pageSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) {
      throw new SupabaseQueryError(error.message, error.code);
    }
    const batch = data ?? [];
    all.push(...batch);
    if (batch.length < pageSize) {
      break;
    }
    from += pageSize;
  }
  return all;
}

export interface SessionSuggestion {
  name: string;
  startDate: string;
  endDate: string;
  startYear: number;
  endYear: number;
}

/**
 * Returns the active school academic session based on the current calendar date
 * (April–March Indian academic calendar: e.g. Dec 2026 -> 2026-2027, Apr 2027 -> 2027-2028).
 */
export function getCalendarAcademicSession(now: Date = new Date()): SessionSuggestion {
  const year = now.getFullYear();
  const month = now.getMonth(); // 0 = Jan, 3 = Apr
  const startYear = month >= 3 ? year : year - 1;
  const endYear = startYear + 1;
  return {
    name: `${startYear}-${endYear}`,
    startDate: `${startYear}-04-01`,
    endDate: `${endYear}-03-31`,
    startYear,
    endYear,
  };
}

/**
 * Computes the next sequential session from an existing session name
 * (e.g. "2026-2027" -> "2027-2028", "2026" -> "2027").
 */
export function computeNextSessionInfo(latestName?: string | null, now: Date = new Date()): SessionSuggestion {
  const trimmed = (latestName || '').trim();
  const rangeMatch = /^(\d{4})\s*[-–/]\s*(\d{2,4})$/.exec(trimmed);
  if (rangeMatch) {
    const startYear = Number(rangeMatch[1]) + 1;
    const endYear = startYear + 1;
    return {
      name: `${startYear}-${endYear}`,
      startDate: `${startYear}-04-01`,
      endDate: `${endYear}-03-31`,
      startYear,
      endYear,
    };
  }
  const singleYearMatch = /^(\d{4})$/.exec(trimmed);
  if (singleYearMatch) {
    const nextYear = Number(singleYearMatch[1]) + 1;
    return {
      name: `${nextYear}`,
      startDate: `${nextYear}-01-01`,
      endDate: `${nextYear}-12-31`,
      startYear: nextYear,
      endYear: nextYear,
    };
  }
  const cal = getCalendarAcademicSession(now);
  const nextStart = cal.startYear + 1;
  return {
    name: `${nextStart}-${nextStart + 1}`,
    startDate: `${nextStart}-04-01`,
    endDate: `${nextStart + 1}-03-31`,
    startYear: nextStart,
    endYear: nextStart + 1,
  };
}

function extractSessionStartYear(name: string): number | null {
  const m = /(\d{4})/.exec(name);
  return m ? Number(m[1]) : null;
}

export async function getCurrentSessionId(): Promise<number | null> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('academic_sessions')
    .select('id')
    .order('is_current', { ascending: false })
    .order('id', { ascending: false })
    .limit(1);
  if (error) throw new SupabaseQueryError(error.message, error.code);
  return data && data[0] ? Number(data[0].id) : null;
}

export async function nextCode(
  prefix: string,
  table: 'students' | 'teachers',
  column: 'student_code' | 'teacher_code'
): Promise<string> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from(table)
    .select('id')
    .order('id', { ascending: false })
    .limit(1);
  if (error) throw new SupabaseQueryError(error.message, error.code);
  const maxId = data && data[0] ? Number(data[0].id) : 0;
  const n = maxId + 1;
  let offset = 0;
  while (true) {
    const candidate = `${prefix}-${String(n + offset).padStart(4, '0')}`;
    const { data: existing, error: exErr } = await sb
      .from(table)
      .select('id')
      .eq(column, candidate)
      .limit(1);
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing || existing.length === 0) {
      return candidate;
    }
    offset += 1;
  }
}

export async function seedSessionDefaults(
  newSessionId: number,
  options: { copyTeacherAssignmentsFromSessionId?: number | null; createDefaultExams?: boolean }
): Promise<void> {
  const sb = getSupabase();

  if (options.copyTeacherAssignmentsFromSessionId) {
    const prevAssignments = await fetchAllRows<{
      teacher_id: number;
      subject_id: number;
      class_id: number;
      section_id: number | null;
    }>((from, to) =>
      sb
        .from('teacher_assignments')
        .select('teacher_id, subject_id, class_id, section_id')
        .eq('academic_session_id', options.copyTeacherAssignmentsFromSessionId!)
        .eq('is_active', 1)
        .range(from, to)
    );

    if (prevAssignments.length > 0) {
      const payload = prevAssignments.map((a) => ({
        teacher_id: a.teacher_id,
        subject_id: a.subject_id,
        class_id: a.class_id,
        section_id: a.section_id,
        academic_session_id: newSessionId,
        is_active: 1,
      }));
      // Insert safely one by one or batch with fallback if partial unique index collides
      for (const row of payload) {
        await sb.from('teacher_assignments').insert(row);
      }
    }
  }

  if (options.createDefaultExams) {
    const subjects = await fetchAllRows<{ id: number; is_archived: number }>((from, to) =>
      sb.from('subjects').select('id, is_archived').eq('is_archived', 0).range(from, to)
    );
    const activeSubjectIds = new Set(subjects.map((s) => Number(s.id)));

    const classSubjects = (
      await fetchAllRows<{
        class_id: number;
        subject_id: number;
        max_marks: number;
        passing_marks: number;
        is_optional: number;
      }>((from, to) =>
        sb
          .from('class_subjects')
          .select('class_id, subject_id, max_marks, passing_marks, is_optional')
          .range(from, to)
      )
    ).filter((cs) => activeSubjectIds.has(Number(cs.subject_id)));

    const defaultExams: Array<['HALF_YEARLY' | 'SECOND_EXAM' | 'ANNUAL', string]> = [
      ['HALF_YEARLY', 'Half-Yearly Examination'],
      ['SECOND_EXAM', 'Second Examination'],
      ['ANNUAL', 'Annual Examination'],
    ];

    for (const [eType, eName] of defaultExams) {
      const { data: examRow, error: exErr } = await sb
        .from('examinations')
        .upsert(
          {
            academic_session_id: newSessionId,
            exam_type: eType,
            name: eName,
            description: '',
            status: 'OPEN',
          },
          { onConflict: 'academic_session_id,exam_type,name', ignoreDuplicates: true }
        )
        .select('id')
        .maybeSingle();

      if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);

      let examId = examRow ? Number(examRow.id) : 0;
      if (!examId) {
        const { data: existingExam } = await sb
          .from('examinations')
          .select('id')
          .eq('academic_session_id', newSessionId)
          .eq('exam_type', eType)
          .eq('name', eName)
          .maybeSingle();
        examId = existingExam ? Number(existingExam.id) : 0;
      }

      if (examId > 0 && classSubjects.length > 0) {
        await sb.from('examination_subjects').upsert(
          classSubjects.map((cs) => ({
            examination_id: examId,
            class_id: cs.class_id,
            subject_id: cs.subject_id,
            max_marks: cs.max_marks,
            passing_marks: cs.passing_marks,
            is_optional: cs.is_optional,
          })),
          { onConflict: 'examination_id,class_id,subject_id', ignoreDuplicates: true }
        );
      }
    }
  }
}

export async function syncAutoAdvanceSession(): Promise<{ advanced: boolean; createdName: string | null }> {
  const sb = getSupabase();
  const { data: setting } = await sb
    .from('school_settings')
    .select('value')
    .eq('key', 'auto_advance_session')
    .maybeSingle();

  if (setting?.value === '0') {
    return { advanced: false, createdName: null };
  }

  const cal = getCalendarAcademicSession();
  const { data: allSessions, error } = await sb
    .from('academic_sessions')
    .select('id, name, is_current')
    .order('id', { ascending: false });

  if (error || !allSessions || allSessions.length === 0) {
    return { advanced: false, createdName: null };
  }

  const hasCurrentOrNewer = allSessions.some((s) => {
    const startYr = extractSessionStartYear(String(s.name));
    return startYr !== null && startYr >= cal.startYear;
  });

  if (hasCurrentOrNewer) {
    return { advanced: false, createdName: null };
  }

  const prevCurrent = allSessions.find((s) => Number(s.is_current) === 1) || allSessions[0];
  try {
    await sb.from('academic_sessions').update({ is_current: 0 }).neq('id', 0);
    const { data: inserted, error: insErr } = await sb
      .from('academic_sessions')
      .insert({
        name: cal.name,
        start_date: cal.startDate,
        end_date: cal.endDate,
        is_current: 1,
        is_locked: 0,
      })
      .select('id')
      .single();

    if (insErr || !inserted) {
      return { advanced: false, createdName: null };
    }

    await seedSessionDefaults(Number(inserted.id), {
      copyTeacherAssignmentsFromSessionId: prevCurrent ? Number(prevCurrent.id) : null,
      createDefaultExams: true,
    });
    return { advanced: true, createdName: cal.name };
  } catch {
    return { advanced: false, createdName: null };
  }
}

export async function logActivity(params: {
  actorUserId?: number | null;
  actorUsername?: string;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  summary: string;
  details?: Record<string, unknown> | null;
  ipAddress?: string | null;
}): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    const sb = getSupabase();
    await sb.from('activity_logs').insert({
      actor_user_id: params.actorUserId ?? null,
      actor_username: params.actorUsername ?? 'system',
      actor_role: params.actorRole ?? 'SYSTEM',
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
      summary: params.summary,
      details_json: params.details ? JSON.stringify(params.details) : null,
      ip_address: params.ipAddress ?? null,
    });
  } catch (err) {
    console.error('Activity log insert failed:', err);
  }
}
