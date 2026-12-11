import { Router } from 'express';
import { fetchAllRows, getSupabase, logActivity, SupabaseQueryError } from '../supabase.ts';
import { csvEscape, getClientIp, handleRouteError, requireAuth, requireRole } from '../security.ts';
import type { AuthedRequest } from '../security.ts';
import {
  assignMeritRanks,
  buildReportCardPayload,
  calculateSubjectPercentage,
  computeAndStoreClassResults,
  evaluateClassReadiness,
  getExamSubjectsConfig,
  getGradingScales,
  getRankingPolicy,
  resolveGrade,
  roundPercentage,
} from '../academics.ts';
import { deleteMediaFile, saveBase64Image } from '../media.ts';

export const adminExamsRouter = Router();
adminExamsRouter.use(requireAuth, requireRole('SUPER_ADMIN'));

// ---------------------------------------------------------------------------
// EXAMINATIONS (HALF_YEARLY, SECOND_EXAM & ANNUAL)
// ---------------------------------------------------------------------------
adminExamsRouter.get('/examinations', async (req, res) => {
  try {
    const sb = getSupabase();
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;
    const examType = typeof req.query.examType === 'string' ? req.query.examType.toUpperCase() : '';

    let examQuery = sb.from('examinations').select('*');
    if (sessionId && Number.isInteger(sessionId)) {
      examQuery = examQuery.eq('academic_session_id', sessionId);
    }
    if (examType === 'HALF_YEARLY' || examType === 'SECOND_EXAM' || examType === 'ANNUAL') {
      examQuery = examQuery.eq('exam_type', examType);
    }

    const [{ data: exams, error: exErr }, sessions, allMarks, pubResults] = await Promise.all([
      examQuery,
      fetchAllRows<{ id: number; name: string; is_current: number }>((from, to) =>
        sb.from('academic_sessions').select('id, name, is_current').range(from, to)
      ),
      fetchAllRows<{ examination_id: number; status: string }>((from, to) =>
        sb.from('marks').select('examination_id, status').range(from, to)
      ),
      fetchAllRows<{ examination_id: number }>((from, to) =>
        sb.from('results').select('examination_id').eq('status', 'PUBLISHED').range(from, to)
      ),
    ]);

    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);

    const sessMap = new Map(sessions.map((s) => [Number(s.id), s]));
    const markStatsByExam = new Map<
      number,
      { draft: number; submitted: number; approved: number; published: number }
    >();

    for (const m of allMarks) {
      const eid = Number(m.examination_id);
      const bucket = markStatsByExam.get(eid) ?? { draft: 0, submitted: 0, approved: 0, published: 0 };
      if (m.status === 'DRAFT') bucket.draft += 1;
      else if (m.status === 'SUBMITTED') bucket.submitted += 1;
      else if (m.status === 'APPROVED') bucket.approved += 1;
      else if (m.status === 'PUBLISHED') bucket.published += 1;
      markStatsByExam.set(eid, bucket);
    }

    const pubResCountByExam = new Map<number, number>();
    for (const r of pubResults) {
      const eid = Number(r.examination_id);
      pubResCountByExam.set(eid, (pubResCountByExam.get(eid) ?? 0) + 1);
    }

    const rows = (exams ?? [])
      .map((e) => {
        const eid = Number(e.id);
        const sess = sessMap.get(Number(e.academic_session_id));
        const st = markStatsByExam.get(eid) ?? { draft: 0, submitted: 0, approved: 0, published: 0 };
        return {
          ...e,
          session_name: sess?.name || '',
          is_current_session: sess ? Number(sess.is_current) : 0,
          draft_count: st.draft,
          submitted_count: st.submitted,
          approved_count: st.approved,
          published_marks_count: st.published,
          published_results_count: pubResCountByExam.get(eid) ?? 0,
        };
      })
      .sort(
        (a, b) =>
          b.is_current_session - a.is_current_session ||
          b.session_name.localeCompare(a.session_name) ||
          Number(b.id) - Number(a.id)
      );

    res.json({ examinations: rows });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load examinations.');
  }
});

adminExamsRouter.post('/examinations', async (req: AuthedRequest, res) => {
  const { academicSessionId, examType, name, description } = req.body ?? {};
  const sessId = Number(academicSessionId);
  const type =
    examType === 'ANNUAL'
      ? 'ANNUAL'
      : examType === 'SECOND_EXAM'
        ? 'SECOND_EXAM'
        : examType === 'HALF_YEARLY'
          ? 'HALF_YEARLY'
          : '';
  const cleanName =
    typeof name === 'string' && name.trim()
      ? name.trim()
      : type === 'HALF_YEARLY'
        ? 'Half-Yearly Examination'
        : type === 'SECOND_EXAM'
          ? 'Second Examination'
          : 'Annual Examination';

  if (!Number.isInteger(sessId) || sessId <= 0 || !type) {
    res.status(400).json({
      error:
        'Academic session and valid examination type (HALF_YEARLY, SECOND_EXAM, or ANNUAL) are required.',
    });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: inserted, error: exErr } = await sb
      .from('examinations')
      .insert({
        academic_session_id: sessId,
        exam_type: type,
        name: cleanName.slice(0, 120),
        description: typeof description === 'string' ? description.trim().slice(0, 250) : '',
        status: 'OPEN',
      })
      .select('id')
      .single();

    if (exErr) {
      if (exErr.code === '23505') {
        res.status(409).json({
          error: 'An examination with this name and type already exists in this session.',
        });
        return;
      }
      throw new SupabaseQueryError(exErr.message, exErr.code);
    }

    const examId = Number(inserted!.id);
    const [activeSubs, classSubjects] = await Promise.all([
      fetchAllRows<{ id: number }>((from, to) =>
        sb.from('subjects').select('id').eq('is_archived', 0).range(from, to)
      ),
      fetchAllRows<{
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
      ),
    ]);
    const activeSet = new Set(activeSubs.map((s) => Number(s.id)));
    const defaults = classSubjects
      .filter((cs) => activeSet.has(Number(cs.subject_id)))
      .map((cs) => ({
        examination_id: examId,
        class_id: cs.class_id,
        subject_id: cs.subject_id,
        max_marks: cs.max_marks,
        passing_marks: cs.passing_marks,
        is_optional: cs.is_optional,
      }));

    if (defaults.length > 0) {
      await sb.from('examination_subjects').upsert(defaults, {
        onConflict: 'examination_id,class_id,subject_id',
        ignoreDuplicates: true,
      });
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CREATE_EXAMINATION',
      entityType: 'examination',
      entityId: examId,
      summary: `Created ${type} examination "${cleanName}".`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: examId });
  } catch (err) {
    handleRouteError(res, err, 'Failed to create examination.');
  }
});

adminExamsRouter.get('/examinations/:examId/subjects', async (req, res) => {
  const examId = Number(req.params.examId);
  const classId = Number(req.query.classId);
  if (!Number.isInteger(examId) || !Number.isInteger(classId)) {
    res.status(400).json({ error: 'Examination ID and Class ID are required.' });
    return;
  }
  try {
    const sb = getSupabase();
    const subjects = await fetchAllRows<{ id: number; code: string; name: string; is_archived: number }>(
      (from, to) => sb.from('subjects').select('id, code, name, is_archived').range(from, to)
    );
    const subMap = new Map(subjects.map((s) => [Number(s.id), s]));

    const { data: esRows } = await sb
      .from('examination_subjects')
      .select('id, subject_id, max_marks, passing_marks, is_optional')
      .eq('examination_id', examId)
      .eq('class_id', classId);

    let rows: Array<Record<string, unknown>> = [];
    if (esRows && esRows.length > 0) {
      rows = esRows
        .map((es) => {
          const s = subMap.get(Number(es.subject_id));
          if (!s) return null;
          return {
            id: Number(es.id),
            subject_id: Number(es.subject_id),
            code: s.code,
            name: s.name,
            max_marks: Number(es.max_marks),
            passing_marks: Number(es.passing_marks),
            is_optional: Number(es.is_optional),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
    } else {
      const { data: csRows } = await sb
        .from('class_subjects')
        .select('subject_id, max_marks, passing_marks, is_optional')
        .eq('class_id', classId);
      rows = (csRows ?? [])
        .map((cs) => {
          const s = subMap.get(Number(cs.subject_id));
          if (!s || s.is_archived) return null;
          return {
            id: null,
            subject_id: Number(cs.subject_id),
            code: s.code,
            name: s.name,
            max_marks: Number(cs.max_marks),
            passing_marks: Number(cs.passing_marks),
            is_optional: Number(cs.is_optional),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
    }

    rows.sort(
      (a, b) =>
        Number(a.is_optional) - Number(b.is_optional) ||
        String(a.name).localeCompare(String(b.name))
    );

    res.json({ subjects: rows });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load examination subjects.');
  }
});

adminExamsRouter.put('/examinations/:examId/subjects', async (req: AuthedRequest, res) => {
  const examId = Number(req.params.examId);
  const { classId, subjects } = req.body ?? {};
  const cid = Number(classId);
  if (!Number.isInteger(examId) || !Number.isInteger(cid) || !Array.isArray(subjects)) {
    res.status(400).json({ error: 'Valid examination, class, and subject list are required.' });
    return;
  }

  try {
    const sb = getSupabase();
    const keepIds = new Set<number>();
    const upserts: Array<Record<string, unknown>> = [];

    for (const item of subjects) {
      const subId = Number(item.subjectId);
      const maxM = Number(item.maxMarks);
      const passM = Number(item.passingMarks);
      const opt = item.isOptional ? 1 : 0;
      if (
        !Number.isInteger(subId) ||
        !Number.isFinite(maxM) ||
        maxM <= 0 ||
        !Number.isFinite(passM) ||
        passM < 0 ||
        passM > maxM
      ) {
        res.status(400).json({ error: 'Invalid subject max/passing marks configuration.' });
        return;
      }
      keepIds.add(subId);
      upserts.push({
        examination_id: examId,
        class_id: cid,
        subject_id: subId,
        max_marks: maxM,
        passing_marks: passM,
        is_optional: opt,
      });
    }

    if (upserts.length > 0) {
      const { error: upErr } = await sb.from('examination_subjects').upsert(upserts, {
        onConflict: 'examination_id,class_id,subject_id',
      });
      if (upErr) throw new SupabaseQueryError(upErr.message, upErr.code);
    }

    const { data: existing } = await sb
      .from('examination_subjects')
      .select('subject_id')
      .eq('examination_id', examId)
      .eq('class_id', cid);

    for (const row of existing ?? []) {
      const sid = Number(row.subject_id);
      if (!keepIds.has(sid)) {
        const { data: hasMarks } = await sb
          .from('marks')
          .select('id')
          .eq('examination_id', examId)
          .eq('class_id', cid)
          .eq('subject_id', sid)
          .limit(1)
          .maybeSingle();
        if (!hasMarks) {
          await sb
            .from('examination_subjects')
            .delete()
            .eq('examination_id', examId)
            .eq('class_id', cid)
            .eq('subject_id', sid);
        }
      }
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'CONFIG_EXAM_SUBJECTS',
      entityType: 'examination',
      entityId: examId,
      summary: `Updated subject max/passing marks for exam #${examId}, class #${cid}.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, 'Failed to save examination subject configuration.');
  }
});

// ---------------------------------------------------------------------------
// MARKS ENTRY, APPROVAL & QUEUE
// ---------------------------------------------------------------------------
adminExamsRouter.get('/marks', async (req, res) => {
  const examinationId = Number(req.query.examinationId);
  const classId = Number(req.query.classId);
  const subjectId = Number(req.query.subjectId);
  const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;

  if (!Number.isInteger(examinationId) || !Number.isInteger(classId) || !Number.isInteger(subjectId)) {
    res.status(400).json({ error: 'examinationId, classId, and subjectId are required.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: exam } = await sb
      .from('examinations')
      .select('id, academic_session_id, name, exam_type, status')
      .eq('id', examinationId)
      .maybeSingle();

    if (!exam) {
      res.status(404).json({ error: 'Examination not found.' });
      return;
    }

    const sessionId = Number(exam.academic_session_id);

    const [{ data: esRow }, { data: csRow }, { data: subRow }] = await Promise.all([
      sb
        .from('examination_subjects')
        .select('max_marks, passing_marks, is_optional')
        .eq('examination_id', examinationId)
        .eq('class_id', classId)
        .eq('subject_id', subjectId)
        .maybeSingle(),
      sb
        .from('class_subjects')
        .select('max_marks, passing_marks, is_optional')
        .eq('class_id', classId)
        .eq('subject_id', subjectId)
        .maybeSingle(),
      sb
        .from('subjects')
        .select('name, code, default_max_marks, default_passing_marks, is_optional')
        .eq('id', subjectId)
        .maybeSingle(),
    ]);

    if (!subRow) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }

    const subjCfg = {
      max_marks: Number(esRow?.max_marks ?? csRow?.max_marks ?? subRow.default_max_marks),
      passing_marks: Number(esRow?.passing_marks ?? csRow?.passing_marks ?? subRow.default_passing_marks),
      is_optional: Number(esRow?.is_optional ?? csRow?.is_optional ?? subRow.is_optional),
      name: String(subRow.name),
      code: String(subRow.code),
    };

    let enrollQuery = sb
      .from('student_enrollments')
      .select('student_id, roll_number, section_id')
      .eq('academic_session_id', sessionId)
      .eq('class_id', classId)
      .neq('status', 'WITHDRAWN');
    if (sectionId && Number.isInteger(sectionId)) {
      enrollQuery = enrollQuery.eq('section_id', sectionId);
    }

    const [{ data: enrollments }, { data: secRows }, marksRows, grading] = await Promise.all([
      enrollQuery,
      sb.from('sections').select('id, name').eq('class_id', classId),
      fetchAllRows<{
        id: number;
        student_id: number;
        max_marks: number;
        passing_marks: number;
        marks_obtained: number;
        is_absent: number;
        status: string;
        remarks: string;
        updated_at: string;
        entered_by: number | null;
        approved_by: number | null;
      }>((from, to) =>
        sb
          .from('marks')
          .select(
            'id, student_id, max_marks, passing_marks, marks_obtained, is_absent, status, remarks, updated_at, entered_by, approved_by'
          )
          .eq('examination_id', examinationId)
          .eq('academic_session_id', sessionId)
          .eq('subject_id', subjectId)
          .range(from, to)
      ),
      getGradingScales(),
    ]);

    const studentIds = (enrollments ?? []).map((e) => Number(e.student_id));
    const userIds = Array.from(
      new Set(
        marksRows
          .flatMap((m) => [m.entered_by, m.approved_by])
          .filter((x): x is number => x !== null && x !== undefined)
      )
    );

    const [stRows, userRows] = await Promise.all([
      studentIds.length > 0
        ? fetchAllRows<{
            id: number;
            full_name: string;
            admission_number: string;
            student_code: string;
          }>((from, to) =>
            sb
              .from('students')
              .select('id, full_name, admission_number, student_code')
              .in('id', studentIds)
              .range(from, to)
          )
        : Promise.resolve([]),
      userIds.length > 0
        ? fetchAllRows<{ id: number; username: string }>((from, to) =>
            sb.from('users').select('id, username').in('id', userIds).range(from, to)
          )
        : Promise.resolve([]),
    ]);

    const stMap = new Map(stRows.map((s) => [Number(s.id), s]));
    const secMap = new Map((secRows ?? []).map((s) => [Number(s.id), String(s.name)]));
    const userMap = new Map(userRows.map((u) => [Number(u.id), u.username]));
    const markByStudent = new Map(marksRows.map((m) => [Number(m.student_id), m]));

    const sheet = (enrollments ?? [])
      .map((se) => {
        const sid = Number(se.student_id);
        const st = stMap.get(sid);
        if (!st) return null;
        const m = markByStudent.get(sid);
        const secName = se.section_id ? secMap.get(Number(se.section_id)) ?? null : null;
        const maxM = m ? Number(m.max_marks) : subjCfg.max_marks;
        const passM = m ? Number(m.passing_marks) : subjCfg.passing_marks;
        const hasMark = Boolean(m);
        const obtained = m ? Number(m.marks_obtained) : null;
        const isAbsent = m ? Number(m.is_absent) : 0;
        const pct =
          hasMark && obtained !== null
            ? calculateSubjectPercentage(isAbsent ? 0 : obtained, maxM)
            : null;
        return {
          student_id: sid,
          roll_number: Number(se.roll_number),
          section_id: se.section_id ? Number(se.section_id) : null,
          section_name: secName,
          full_name: st.full_name,
          admission_number: st.admission_number,
          student_code: st.student_code,
          mark_id: m ? Number(m.id) : null,
          max_marks: maxM,
          passing_marks: passM,
          marks_obtained: obtained,
          is_absent: isAbsent,
          status: m ? m.status : 'NOT_ENTERED',
          remarks: m ? m.remarks : '',
          updated_at: m ? m.updated_at : null,
          entered_by_username: m?.entered_by ? userMap.get(Number(m.entered_by)) ?? null : null,
          approved_by_username: m?.approved_by ? userMap.get(Number(m.approved_by)) ?? null : null,
          percentage: pct,
          grade: pct !== null ? (isAbsent ? 'AB' : resolveGrade(pct, grading).grade) : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort(
        (a, b) =>
          (a.section_name || '').localeCompare(b.section_name || '') ||
          a.roll_number - b.roll_number ||
          String(a.full_name).localeCompare(String(b.full_name))
      );

    res.json({ exam, subjectConfig: subjCfg, rows: sheet });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load marks sheet.');
  }
});

adminExamsRouter.get('/marks/pending-queue', async (req, res) => {
  try {
    const sb = getSupabase();
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;

    const [marks, sessions, exams, classes, subjects] = await Promise.all([
      fetchAllRows<{
        academic_session_id: number;
        examination_id: number;
        class_id: number;
        subject_id: number;
        status: string;
        submitted_at: string | null;
      }>((from, to) => {
        let q = sb
          .from('marks')
          .select('academic_session_id, examination_id, class_id, subject_id, status, submitted_at');
        if (sessionId && Number.isInteger(sessionId)) {
          q = q.eq('academic_session_id', sessionId);
        }
        return q.range(from, to);
      }),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('academic_sessions').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; exam_type: string }>((from, to) =>
        sb.from('examinations').select('id, name, exam_type').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('classes').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; code: string }>((from, to) =>
        sb.from('subjects').select('id, name, code').range(from, to)
      ),
    ]);

    const sessMap = new Map(sessions.map((s) => [Number(s.id), s.name]));
    const examMap = new Map(exams.map((e) => [Number(e.id), e]));
    const classMap = new Map(classes.map((c) => [Number(c.id), c.name]));
    const subMap = new Map(subjects.map((s) => [Number(s.id), s]));

    const grouped = new Map<
      string,
      {
        academic_session_id: number;
        session_name: string;
        examination_id: number;
        examination_name: string;
        exam_type: string;
        class_id: number;
        class_name: string;
        subject_id: number;
        subject_name: string;
        subject_code: string;
        submitted_count: number;
        draft_count: number;
        approved_count: number;
        published_count: number;
        last_submitted_at: string | null;
      }
    >();

    for (const m of marks) {
      const key = `${m.academic_session_id}:${m.examination_id}:${m.class_id}:${m.subject_id}`;
      let item = grouped.get(key);
      if (!item) {
        const ex = examMap.get(Number(m.examination_id));
        const sub = subMap.get(Number(m.subject_id));
        item = {
          academic_session_id: Number(m.academic_session_id),
          session_name: sessMap.get(Number(m.academic_session_id)) || '',
          examination_id: Number(m.examination_id),
          examination_name: ex?.name || '',
          exam_type: ex?.exam_type || '',
          class_id: Number(m.class_id),
          class_name: classMap.get(Number(m.class_id)) || '',
          subject_id: Number(m.subject_id),
          subject_name: sub?.name || '',
          subject_code: sub?.code || '',
          submitted_count: 0,
          draft_count: 0,
          approved_count: 0,
          published_count: 0,
          last_submitted_at: null,
        };
        grouped.set(key, item);
      }

      if (m.status === 'SUBMITTED') item.submitted_count += 1;
      else if (m.status === 'DRAFT') item.draft_count += 1;
      else if (m.status === 'APPROVED') item.approved_count += 1;
      else if (m.status === 'PUBLISHED') item.published_count += 1;

      if (m.submitted_at && (!item.last_submitted_at || m.submitted_at > item.last_submitted_at)) {
        item.last_submitted_at = m.submitted_at;
      }
    }

    const queue = Array.from(grouped.values())
      .filter((q) => q.submitted_count > 0 || q.draft_count > 0 || q.approved_count > 0)
      .sort(
        (a, b) =>
          b.submitted_count - a.submitted_count ||
          String(b.last_submitted_at || '').localeCompare(String(a.last_submitted_at || ''))
      );

    res.json({ queue });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load approval queue.');
  }
});

adminExamsRouter.post('/marks/save', async (req: AuthedRequest, res) => {
  const { examinationId, classId, subjectId, targetStatus, entries, maxMarks, passingMarks } = req.body ?? {};
  const examId = Number(examinationId);
  const cid = Number(classId);
  const subId = Number(subjectId);
  const status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' =
    targetStatus === 'APPROVED'
      ? 'APPROVED'
      : targetStatus === 'SUBMITTED'
        ? 'SUBMITTED'
        : 'DRAFT';

  if (
    !Number.isInteger(examId) ||
    !Number.isInteger(cid) ||
    !Number.isInteger(subId) ||
    !Array.isArray(entries)
  ) {
    res.status(400).json({ error: 'Valid examination, class, subject, and entries array are required.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: exam } = await sb
      .from('examinations')
      .select('id, academic_session_id')
      .eq('id', examId)
      .maybeSingle();

    if (!exam) {
      res.status(400).json({ error: 'Examination not found.' });
      return;
    }

    const sessionId = Number(exam.academic_session_id);
    const { data: sess } = await sb
      .from('academic_sessions')
      .select('is_locked')
      .eq('id', sessionId)
      .maybeSingle();
    if (sess?.is_locked) {
      res.status(400).json({
        error: 'This academic session is locked. Unlock it in settings to edit marks.',
      });
      return;
    }

    const [{ data: esRow }, { data: csRow }, { data: subRow }] = await Promise.all([
      sb
        .from('examination_subjects')
        .select('max_marks, passing_marks, is_optional')
        .eq('examination_id', examId)
        .eq('class_id', cid)
        .eq('subject_id', subId)
        .maybeSingle(),
      sb
        .from('class_subjects')
        .select('max_marks, passing_marks, is_optional')
        .eq('class_id', cid)
        .eq('subject_id', subId)
        .maybeSingle(),
      sb
        .from('subjects')
        .select('default_max_marks, default_passing_marks, is_optional')
        .eq('id', subId)
        .maybeSingle(),
    ]);

    if (!subRow) {
      res.status(400).json({ error: 'Subject configuration not found.' });
      return;
    }

    const subjCfg = {
      max_marks: Number(esRow?.max_marks ?? csRow?.max_marks ?? subRow.default_max_marks),
      passing_marks: Number(esRow?.passing_marks ?? csRow?.passing_marks ?? subRow.default_passing_marks),
      is_optional: Number(esRow?.is_optional ?? csRow?.is_optional ?? subRow.is_optional),
    };

    let effectiveMax = subjCfg.max_marks;
    if (maxMarks !== undefined && maxMarks !== null && String(maxMarks).trim() !== '') {
      const parsedMax = Number(maxMarks);
      if (!Number.isFinite(parsedMax) || parsedMax <= 0 || parsedMax > 100000) {
        res.status(400).json({ error: 'Maximum marks must be a positive number up to 100000.' });
        return;
      }
      effectiveMax = roundPercentage(parsedMax);
    }

    let highestEntered = 0;
    for (const entry of entries) {
      if (Boolean(entry?.isAbsent)) continue;
      const rawVal = entry?.marksObtained;
      if (rawVal === null || rawVal === undefined || rawVal === '') continue;
      const marksVal = Number(rawVal);
      if (!Number.isFinite(marksVal) || marksVal < 0 || marksVal > 100000) {
        res.status(400).json({ error: 'Marks obtained must be 0 or greater (up to 100000).' });
        return;
      }
      if (marksVal > highestEntered) highestEntered = marksVal;
    }

    if (highestEntered > effectiveMax) {
      effectiveMax = roundPercentage(highestEntered);
    }

    let effectivePassing = subjCfg.passing_marks;
    if (passingMarks !== undefined && passingMarks !== null && String(passingMarks).trim() !== '') {
      const parsedPass = Number(passingMarks);
      if (!Number.isFinite(parsedPass) || parsedPass < 0 || parsedPass > effectiveMax) {
        res.status(400).json({ error: `Passing marks must be between 0 and ${effectiveMax}.` });
        return;
      }
      effectivePassing = roundPercentage(parsedPass);
    } else if (effectiveMax !== subjCfg.max_marks) {
      const ratio = subjCfg.max_marks > 0 ? subjCfg.passing_marks / subjCfg.max_marks : 0.33;
      effectivePassing = Math.min(effectiveMax, Math.round(effectiveMax * ratio));
    } else if (effectivePassing > effectiveMax) {
      effectivePassing = effectiveMax;
    }

    const nowIso = new Date().toISOString();

    if (effectiveMax !== subjCfg.max_marks || effectivePassing !== subjCfg.passing_marks) {
      await sb.from('examination_subjects').upsert(
        {
          examination_id: examId,
          class_id: cid,
          subject_id: subId,
          max_marks: effectiveMax,
          passing_marks: effectivePassing,
          is_optional: subjCfg.is_optional ? 1 : 0,
        },
        { onConflict: 'examination_id,class_id,subject_id' }
      );

      await sb
        .from('marks')
        .update({ max_marks: effectiveMax, passing_marks: effectivePassing, updated_at: nowIso })
        .eq('examination_id', examId)
        .eq('academic_session_id', sessionId)
        .eq('class_id', cid)
        .eq('subject_id', subId);
    }

    const [enrollRows, existingMarks] = await Promise.all([
      fetchAllRows<{ student_id: number; section_id: number | null }>((from, to) =>
        sb
          .from('student_enrollments')
          .select('student_id, section_id')
          .eq('academic_session_id', sessionId)
          .eq('class_id', cid)
          .range(from, to)
      ),
      fetchAllRows<{ student_id: number; entered_by: number | null; submitted_at: string | null }>(
        (from, to) =>
          sb
            .from('marks')
            .select('student_id, entered_by, submitted_at')
            .eq('examination_id', examId)
            .eq('academic_session_id', sessionId)
            .eq('subject_id', subId)
            .range(from, to)
      ),
    ]);

    const enrollMap = new Map(
      enrollRows.map((e) => [Number(e.student_id), e.section_id ? Number(e.section_id) : null])
    );
    const prevMarkMap = new Map(existingMarks.map((m) => [Number(m.student_id), m]));

    const upserts: Array<Record<string, unknown>> = [];
    for (const entry of entries) {
      const studentId = Number(entry.studentId);
      if (!Number.isInteger(studentId) || studentId <= 0) continue;

      const isAbsent = Boolean(entry.isAbsent);
      const rawVal = entry.marksObtained;
      if (!isAbsent && (rawVal === null || rawVal === undefined || rawVal === '')) {
        continue;
      }
      const marksVal = isAbsent ? 0 : Number(rawVal);
      if (!Number.isFinite(marksVal) || marksVal < 0 || marksVal > effectiveMax) {
        res.status(400).json({
          error: `Marks for student #${studentId} must be between 0 and ${effectiveMax}.`,
        });
        return;
      }

      if (!enrollMap.has(studentId)) {
        res.status(400).json({
          error: `Student #${studentId} is not enrolled in this class for this session.`,
        });
        return;
      }

      const prev = prevMarkMap.get(studentId);
      upserts.push({
        student_id: studentId,
        subject_id: subId,
        examination_id: examId,
        academic_session_id: sessionId,
        class_id: cid,
        section_id: enrollMap.get(studentId) ?? null,
        max_marks: effectiveMax,
        passing_marks: effectivePassing,
        marks_obtained: roundPercentage(marksVal),
        is_absent: isAbsent ? 1 : 0,
        status,
        entered_by: prev?.entered_by ?? req.auth!.userId,
        submitted_at:
          status === 'SUBMITTED' || status === 'APPROVED'
            ? (prev?.submitted_at ?? nowIso)
            : (prev?.submitted_at ?? null),
        approved_by: status === 'APPROVED' ? req.auth!.userId : null,
        approved_at: status === 'APPROVED' ? nowIso : null,
        remarks: typeof entry.remarks === 'string' ? entry.remarks.trim().slice(0, 200) : '',
        updated_at: nowIso,
      });
    }

    if (upserts.length > 0) {
      const { error: upErr } = await sb.from('marks').upsert(upserts, {
        onConflict: 'student_id,subject_id,examination_id,academic_session_id',
      });
      if (upErr) throw new SupabaseQueryError(upErr.message, upErr.code);
    }

    if (status === 'APPROVED') {
      try {
        await computeAndStoreClassResults({
          academicSessionId: sessionId,
          examinationId: examId,
          classId: cid,
          publish: false,
          actorUserId: req.auth!.userId,
        });
      } catch {
        // Incomplete subjects are excluded automatically
      }
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: `SAVE_MARKS_${status}`,
      entityType: 'marks',
      entityId: `${examId}:${cid}:${subId}`,
      summary: `Saved ${upserts.length} mark record(s) (Max ${effectiveMax}) as ${status} (Exam #${examId}, Class #${cid}, Subject #${subId}).`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      savedCount: upserts.length,
      status,
      maxMarks: effectiveMax,
      passingMarks: effectivePassing,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to save marks.');
  }
});

adminExamsRouter.post('/marks/approve', async (req: AuthedRequest, res) => {
  const { examinationId, classId, subjectId, action } = req.body ?? {};
  const examId = Number(examinationId);
  const cid = Number(classId);
  const subId = subjectId ? Number(subjectId) : null;
  if (!Number.isInteger(examId) || !Number.isInteger(cid)) {
    res.status(400).json({ error: 'examinationId and classId are required.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: exam } = await sb
      .from('examinations')
      .select('academic_session_id')
      .eq('id', examId)
      .maybeSingle();

    if (!exam) {
      res.status(404).json({ error: 'Examination not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    let changes = 0;

    if (action === 'RETURN_DRAFT') {
      let q = sb
        .from('marks')
        .update({ status: 'DRAFT', approved_by: null, approved_at: null, updated_at: nowIso })
        .eq('examination_id', examId)
        .eq('class_id', cid)
        .in('status', ['SUBMITTED', 'APPROVED']);
      if (subId) q = q.eq('subject_id', subId);
      const { data: updated } = await q.select('id');
      changes = updated?.length ?? 0;
    } else {
      let q = sb
        .from('marks')
        .update({
          status: 'APPROVED',
          approved_by: req.auth!.userId,
          approved_at: nowIso,
          updated_at: nowIso,
        })
        .eq('examination_id', examId)
        .eq('class_id', cid)
        .in('status', ['DRAFT', 'SUBMITTED']);
      if (subId) q = q.eq('subject_id', subId);
      const { data: updated } = await q.select('id');
      changes = updated?.length ?? 0;

      await computeAndStoreClassResults({
        academicSessionId: Number(exam.academic_session_id),
        examinationId: examId,
        classId: cid,
        publish: false,
        actorUserId: req.auth!.userId,
      });
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: action === 'RETURN_DRAFT' ? 'RETURN_MARKS_DRAFT' : 'APPROVE_MARKS',
      entityType: 'marks',
      entityId: `${examId}:${cid}:${subId ?? 'ALL'}`,
      summary: `${action === 'RETURN_DRAFT' ? 'Returned' : 'Approved'} ${changes} mark record(s) for exam #${examId}, class #${cid}.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, updatedCount: changes });
  } catch (err) {
    handleRouteError(res, err, 'Failed to update marks approval status.');
  }
});

// ---------------------------------------------------------------------------
// RESULTS READINESS & PUBLISHING
// ---------------------------------------------------------------------------
adminExamsRouter.get('/results/readiness', async (req, res) => {
  const examinationId = Number(req.query.examinationId);
  const classId = Number(req.query.classId);
  if (!Number.isInteger(examinationId) || !Number.isInteger(classId)) {
    res.status(400).json({ error: 'examinationId and classId are required.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: exam } = await sb
      .from('examinations')
      .select('academic_session_id')
      .eq('id', examinationId)
      .maybeSingle();
    if (!exam) {
      res.status(404).json({ error: 'Examination not found.' });
      return;
    }
    const readiness = await evaluateClassReadiness(
      Number(exam.academic_session_id),
      examinationId,
      classId
    );
    res.json({ readiness });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to evaluate readiness.' });
  }
});

adminExamsRouter.post('/results/publish', async (req: AuthedRequest, res) => {
  const { examinationId, classId } = req.body ?? {};
  const examId = Number(examinationId);
  const cid = Number(classId);
  if (!Number.isInteger(examId) || !Number.isInteger(cid)) {
    res.status(400).json({ error: 'examinationId and classId are required.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: exam } = await sb
      .from('examinations')
      .select('academic_session_id, name')
      .eq('id', examId)
      .maybeSingle();
    if (!exam) {
      res.status(404).json({ error: 'Examination not found.' });
      return;
    }

    const result = await computeAndStoreClassResults({
      academicSessionId: Number(exam.academic_session_id),
      examinationId: examId,
      classId: cid,
      publish: true,
      actorUserId: req.auth!.userId,
    });

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'PUBLISH_RESULTS',
      entityType: 'results',
      entityId: `${examId}:${cid}`,
      summary: `Published ${result.processedCount} official result(s) for "${exam.name}", class #${cid}.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, ...result });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to publish results.' });
  }
});

adminExamsRouter.post('/results/unpublish', async (req: AuthedRequest, res) => {
  const { examinationId, classId } = req.body ?? {};
  const examId = Number(examinationId);
  const cid = Number(classId);
  if (!Number.isInteger(examId) || !Number.isInteger(cid)) {
    res.status(400).json({ error: 'examinationId and classId are required.' });
    return;
  }
  try {
    const sb = getSupabase();
    const nowIso = new Date().toISOString();

    await Promise.all([
      sb
        .from('results')
        .update({ status: 'APPROVED', updated_at: nowIso })
        .eq('examination_id', examId)
        .eq('class_id', cid)
        .eq('status', 'PUBLISHED'),
      sb
        .from('marks')
        .update({ status: 'APPROVED', updated_at: nowIso })
        .eq('examination_id', examId)
        .eq('class_id', cid)
        .eq('status', 'PUBLISHED'),
      sb
        .from('merit_rankings')
        .update({ is_published: 0 })
        .eq('examination_id', examId)
        .eq('class_id', cid),
    ]);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UNPUBLISH_RESULTS',
      entityType: 'results',
      entityId: `${examId}:${cid}`,
      summary: `Unpublished results back to APPROVED for exam #${examId}, class #${cid}.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, 'Failed to unpublish results.');
  }
});

// ---------------------------------------------------------------------------
// CLASS-WISE MERIT RANKINGS
// ---------------------------------------------------------------------------
async function loadMeritRankingsList(academicSessionId: number, examinationId: number, classId: number) {
  const sb = getSupabase();
  const [mrRows, resRows, secRows] = await Promise.all([
    fetchAllRows<Record<string, unknown>>((from, to) =>
      sb
        .from('merit_rankings')
        .select('*')
        .eq('academic_session_id', academicSessionId)
        .eq('examination_id', examinationId)
        .eq('class_id', classId)
        .range(from, to)
    ),
    fetchAllRows<Record<string, unknown>>((from, to) =>
      sb
        .from('results')
        .select('*')
        .eq('academic_session_id', academicSessionId)
        .eq('examination_id', examinationId)
        .eq('class_id', classId)
        .range(from, to)
    ),
    fetchAllRows<{ id: number; name: string }>((from, to) =>
      sb.from('sections').select('id, name').eq('class_id', classId).range(from, to)
    ),
  ]);

  const studentIds = mrRows.map((m) => Number(m.student_id));
  const stRows =
    studentIds.length > 0
      ? await fetchAllRows<{
          id: number;
          student_code: string;
          full_name: string;
          admission_number: string;
        }>((from, to) =>
          sb
            .from('students')
            .select('id, student_code, full_name, admission_number')
            .in('id', studentIds)
            .range(from, to)
        )
      : [];

  const stMap = new Map(stRows.map((s) => [Number(s.id), s]));
  const resMap = new Map(resRows.map((r) => [Number(r.student_id), r]));
  const secMap = new Map(secRows.map((s) => [Number(s.id), s.name]));

  return mrRows
    .map((mr) => {
      const sid = Number(mr.student_id);
      const st = stMap.get(sid);
      const r = resMap.get(sid);
      if (!st || !r) return null;
      return {
        rank_position: Number(mr.rank_position),
        overall_percentage: Number(mr.overall_percentage),
        total_obtained_marks: Number(mr.total_obtained_marks),
        total_max_marks: Number(mr.total_max_marks),
        ranking_policy: mr.ranking_policy,
        is_published: Number(mr.is_published),
        calculated_at: mr.calculated_at,
        student_id: sid,
        student_code: st.student_code,
        full_name: st.full_name,
        admission_number: st.admission_number,
        roll_number: Number(r.snapshot_roll_number),
        snapshot_roll_number: Number(r.snapshot_roll_number),
        final_grade: r.final_grade,
        pass_fail_status: r.pass_fail_status,
        result_status: r.status,
        status: r.status,
        subject_count: Number(r.subject_count),
        section_name: r.section_id ? secMap.get(Number(r.section_id)) ?? null : null,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort(
      (a, b) =>
        a.rank_position - b.rank_position ||
        b.total_obtained_marks - a.total_obtained_marks ||
        String(a.full_name).localeCompare(String(b.full_name))
    );
}

adminExamsRouter.get('/merit-rankings', async (req, res) => {
  const academicSessionId = Number(req.query.academicSessionId);
  const examinationId = Number(req.query.examinationId);
  const classId = Number(req.query.classId);

  if (
    !Number.isInteger(academicSessionId) ||
    !Number.isInteger(examinationId) ||
    !Number.isInteger(classId)
  ) {
    res.status(400).json({ error: 'academicSessionId, examinationId, and classId are required.' });
    return;
  }

  try {
    const [rows, readiness, rankingPolicy] = await Promise.all([
      loadMeritRankingsList(academicSessionId, examinationId, classId),
      evaluateClassReadiness(academicSessionId, examinationId, classId),
      getRankingPolicy(),
    ]);

    res.json({
      rankings: rows,
      rankingPolicy,
      excludedIncompleteCount: readiness.incompleteStudents.length,
      enrolledCount: readiness.enrolledStudentCount,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load merit rankings.');
  }
});

adminExamsRouter.post('/merit-rankings/recalculate', async (req: AuthedRequest, res) => {
  const { academicSessionId, examinationId, classId } = req.body ?? {};
  const sessId = Number(academicSessionId);
  const examId = Number(examinationId);
  const cid = Number(classId);
  if (!Number.isInteger(sessId) || !Number.isInteger(examId) || !Number.isInteger(cid)) {
    res.status(400).json({ error: 'academicSessionId, examinationId, and classId are required.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { count: pubCount } = await sb
      .from('results')
      .select('*', { count: 'exact', head: true })
      .eq('academic_session_id', sessId)
      .eq('examination_id', examId)
      .eq('class_id', cid)
      .eq('status', 'PUBLISHED');

    const readiness = await evaluateClassReadiness(sessId, examId, cid);
    const result = await computeAndStoreClassResults({
      academicSessionId: sessId,
      examinationId: examId,
      classId: cid,
      publish: (pubCount ?? 0) > 0 && readiness.canPublish,
      actorUserId: req.auth!.userId,
    });
    res.json({ ok: true, ...result });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Recalculation failed.' });
  }
});

adminExamsRouter.get('/merit-rankings/export/csv', async (req, res) => {
  const academicSessionId = Number(req.query.academicSessionId);
  const examinationId = Number(req.query.examinationId);
  const classId = Number(req.query.classId);
  if (
    !Number.isInteger(academicSessionId) ||
    !Number.isInteger(examinationId) ||
    !Number.isInteger(classId)
  ) {
    res.status(400).json({ error: 'academicSessionId, examinationId, and classId are required.' });
    return;
  }
  try {
    const rows = await loadMeritRankingsList(academicSessionId, examinationId, classId);

    const headers = [
      'Merit Rank',
      'Student Name',
      'Admission Number',
      'Section',
      'Roll Number',
      'Marks Obtained',
      'Maximum Marks',
      'Overall Percentage (%)',
      'Final Grade',
      'Pass/Fail',
      'Result Status',
    ];
    const lines = [headers.map(csvEscape).join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.rank_position,
          r.full_name,
          r.admission_number,
          r.section_name ?? '',
          r.snapshot_roll_number,
          r.total_obtained_marks,
          r.total_max_marks,
          r.overall_percentage,
          r.final_grade,
          r.pass_fail_status,
          r.status,
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="berma-merit-list.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
  } catch (err) {
    handleRouteError(res, err, 'Failed to export merit list CSV.');
  }
});

// ---------------------------------------------------------------------------
// REPORT CARDS (Single & Batch)
// ---------------------------------------------------------------------------
adminExamsRouter.get('/report-cards/student', async (req, res) => {
  const studentId = Number(req.query.studentId);
  const examinationId = Number(req.query.examinationId);
  const academicSessionId = Number(req.query.academicSessionId);

  if (!Number.isInteger(studentId) || !Number.isInteger(examinationId) || !Number.isInteger(academicSessionId)) {
    res.status(400).json({ error: 'studentId, examinationId, and academicSessionId are required.' });
    return;
  }

  try {
    const card = await buildReportCardPayload({
      studentId,
      examinationId,
      academicSessionId,
      requirePublished: false,
    });
    if (!card) {
      res.status(404).json({
        error: 'No approved or published result found for this student in the selected examination.',
      });
      return;
    }
    res.json({ reportCard: card });
  } catch (err) {
    handleRouteError(res, err, 'Failed to generate report card.');
  }
});

adminExamsRouter.get('/report-cards/class-batch', async (req, res) => {
  const classId = Number(req.query.classId);
  const examinationId = Number(req.query.examinationId);
  const academicSessionId = Number(req.query.academicSessionId);

  if (!Number.isInteger(classId) || !Number.isInteger(examinationId) || !Number.isInteger(academicSessionId)) {
    res.status(400).json({ error: 'classId, examinationId, and academicSessionId are required.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: studentRows, error } = await sb
      .from('results')
      .select('student_id')
      .eq('academic_session_id', academicSessionId)
      .eq('examination_id', examinationId)
      .eq('class_id', classId)
      .order('snapshot_roll_number', { ascending: true })
      .order('student_id', { ascending: true });

    if (error) throw new SupabaseQueryError(error.message, error.code);

    const cards = (
      await Promise.all(
        (studentRows ?? []).map((r) =>
          buildReportCardPayload({
            studentId: Number(r.student_id),
            examinationId,
            academicSessionId,
            requirePublished: false,
          })
        )
      )
    ).filter(Boolean);

    res.json({ reportCards: cards });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load class report cards.');
  }
});

// ---------------------------------------------------------------------------
// AUTOMATIC STUDENT PROMOTION & MERIT-BASED ROLL NUMBER REASSIGNMENT
// ---------------------------------------------------------------------------
async function getTargetMaxRoll(toSess: number, toClass: number, toSec: number | null): Promise<number> {
  const sb = getSupabase();
  let q = sb
    .from('student_enrollments')
    .select('roll_number')
    .eq('academic_session_id', toSess)
    .eq('class_id', toClass)
    .order('roll_number', { ascending: false })
    .limit(1);
  if (toSec !== null) {
    q = q.eq('section_id', toSec);
  } else {
    q = q.is('section_id', null);
  }
  const { data } = await q;
  return data && data[0] ? Number(data[0].roll_number) : 0;
}

adminExamsRouter.post('/promotions/preview', async (req, res) => {
  const {
    sourceSessionId,
    targetSessionId,
    sourceClassIds,
    targetClassId,
    targetSectionId,
    sourceExaminationId,
    includeFailed,
  } = req.body ?? {};

  const fromSess = Number(sourceSessionId);
  const toSess = Number(targetSessionId);
  const toClass = Number(targetClassId);
  const toSec = targetSectionId ? Number(targetSectionId) : null;
  const examId = Number(sourceExaminationId);
  const fromClasses: number[] = Array.isArray(sourceClassIds)
    ? sourceClassIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)
    : [];

  if (
    !Number.isInteger(fromSess) ||
    !Number.isInteger(toSess) ||
    !Number.isInteger(toClass) ||
    !Number.isInteger(examId) ||
    fromClasses.length === 0
  ) {
    res.status(400).json({
      error:
        'Source session, target session, at least one source class, target class, and ranking examination are required.',
    });
    return;
  }
  if (fromSess === toSess) {
    res.status(400).json({
      error:
        'Target academic session must be different from the source academic session to preserve historical records.',
    });
    return;
  }

  try {
    const sb = getSupabase();
    const [resRows, targetEnrolls, classesList, sectionsList, existingOffset, policy] =
      await Promise.all([
        fetchAllRows<Record<string, unknown>>((from, to) =>
          sb
            .from('results')
            .select('*')
            .eq('academic_session_id', fromSess)
            .eq('examination_id', examId)
            .in('class_id', fromClasses)
            .in('status', ['APPROVED', 'PUBLISHED'])
            .range(from, to)
        ),
        fetchAllRows<{ student_id: number }>((from, to) =>
          sb
            .from('student_enrollments')
            .select('student_id')
            .eq('academic_session_id', toSess)
            .range(from, to)
        ),
        fetchAllRows<{ id: number; name: string }>((from, to) =>
          sb.from('classes').select('id, name').range(from, to)
        ),
        fetchAllRows<{ id: number; name: string }>((from, to) =>
          sb.from('sections').select('id, name').range(from, to)
        ),
        getTargetMaxRoll(toSess, toClass, toSec),
        getRankingPolicy(),
      ]);

    const studentIds = resRows.map((r) => Number(r.student_id));
    const stRows =
      studentIds.length > 0
        ? await fetchAllRows<{
            id: number;
            full_name: string;
            admission_number: string;
            status: string;
          }>((from, to) =>
            sb
              .from('students')
              .select('id, full_name, admission_number, status')
              .in('id', studentIds)
              .eq('status', 'ACTIVE')
              .range(from, to)
          )
        : [];

    const stMap = new Map(stRows.map((s) => [Number(s.id), s]));
    const targetSet = new Set(targetEnrolls.map((e) => Number(e.student_id)));
    const classMap = new Map(classesList.map((c) => [Number(c.id), c.name]));
    const secMap = new Map(sectionsList.map((s) => [Number(s.id), s.name]));

    const rows = resRows
      .map((r) => {
        const sid = Number(r.student_id);
        const st = stMap.get(sid);
        if (!st) return null;
        return {
          student_id: sid,
          from_class_id: Number(r.class_id),
          from_class_name: classMap.get(Number(r.class_id)) || '',
          from_section_id: r.section_id ? Number(r.section_id) : null,
          from_section_name: r.section_id ? secMap.get(Number(r.section_id)) ?? null : null,
          from_roll_number: Number(r.snapshot_roll_number),
          total_obtained_marks: Number(r.total_obtained_marks),
          total_max_marks: Number(r.total_max_marks),
          overall_percentage: Number(r.overall_percentage),
          final_grade: String(r.final_grade),
          pass_fail_status: r.pass_fail_status as 'PASS' | 'FAIL',
          result_status: String(r.status),
          full_name: st.full_name,
          admission_number: st.admission_number,
          student_status: st.status,
          already_in_target_session: targetSet.has(sid) ? 1 : 0,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const eligibleRaw = rows.filter(
      (r) => !r.already_in_target_session && (includeFailed ? true : r.pass_fail_status === 'PASS')
    );
    const skippedAlreadyPromoted = rows.filter((r) => Boolean(r.already_in_target_session));
    const skippedFailed = includeFailed
      ? []
      : rows.filter((r) => !r.already_in_target_session && r.pass_fail_status === 'FAIL');

    const sortedForRoll = [...eligibleRaw].sort((a, b) => {
      if (b.overall_percentage !== a.overall_percentage) return b.overall_percentage - a.overall_percentage;
      if (b.total_obtained_marks !== a.total_obtained_marks) return b.total_obtained_marks - a.total_obtained_marks;
      const nameCmp = a.full_name.localeCompare(b.full_name);
      if (nameCmp !== 0) return nameCmp;
      return a.student_id - b.student_id;
    });

    const ranked = assignMeritRanks(
      sortedForRoll.map((r) => ({ ...r, overallPercentage: r.overall_percentage })),
      policy
    );

    const preview = ranked.map((r, idx) => ({
      studentId: r.student_id,
      fullName: r.full_name,
      admissionNumber: r.admission_number,
      fromClassId: r.from_class_id,
      fromClassName: r.from_class_name,
      fromSectionId: r.from_section_id,
      fromSectionName: r.from_section_name,
      fromRollNumber: r.from_roll_number,
      totalObtainedMarks: r.total_obtained_marks,
      totalMaxMarks: r.total_max_marks,
      overallPercentage: r.overall_percentage,
      finalGrade: r.final_grade,
      passFailStatus: r.pass_fail_status,
      meritRank: r.rank,
      newRollNumber: existingOffset + idx + 1,
    }));

    res.json({
      rankingPolicy: policy,
      existingTargetRollOffset: existingOffset,
      preview,
      skippedAlreadyPromotedCount: skippedAlreadyPromoted.length,
      skippedFailedCount: skippedFailed.length,
      skippedFailed: skippedFailed.map((s) => ({
        studentId: s.student_id,
        fullName: s.full_name,
        fromClassName: s.from_class_name,
        fromRollNumber: s.from_roll_number,
        overallPercentage: s.overall_percentage,
      })),
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to generate promotion preview.');
  }
});

adminExamsRouter.post('/promotions/execute', async (req: AuthedRequest, res) => {
  const {
    sourceSessionId,
    targetSessionId,
    sourceClassIds,
    targetClassId,
    targetSectionId,
    sourceExaminationId,
    includeFailed,
    confirmed,
  } = req.body ?? {};

  if (confirmed !== true) {
    res.status(400).json({ error: 'Explicit Admin confirmation is required before promoting students.' });
    return;
  }

  const fromSess = Number(sourceSessionId);
  const toSess = Number(targetSessionId);
  const toClass = Number(targetClassId);
  const toSec = targetSectionId ? Number(targetSectionId) : null;
  const examId = Number(sourceExaminationId);
  const fromClasses: number[] = Array.isArray(sourceClassIds)
    ? sourceClassIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)
    : [];

  if (
    !Number.isInteger(fromSess) ||
    !Number.isInteger(toSess) ||
    !Number.isInteger(toClass) ||
    !Number.isInteger(examId) ||
    fromClasses.length === 0
  ) {
    res.status(400).json({ error: 'Incomplete promotion parameters.' });
    return;
  }
  if (fromSess === toSess) {
    res.status(400).json({ error: 'Source and target academic sessions must be different.' });
    return;
  }

  try {
    const sb = getSupabase();
    if (toSec !== null) {
      const { data: secOk } = await sb
        .from('sections')
        .select('id')
        .eq('id', toSec)
        .eq('class_id', toClass)
        .maybeSingle();
      if (!secOk) {
        res.status(400).json({ error: 'Target section does not belong to target class.' });
        return;
      }
    }

    const [resRows, targetEnrolls, offset, policy] = await Promise.all([
      fetchAllRows<Record<string, unknown>>((from, to) =>
        sb
          .from('results')
          .select('*')
          .eq('academic_session_id', fromSess)
          .eq('examination_id', examId)
          .in('class_id', fromClasses)
          .in('status', ['APPROVED', 'PUBLISHED'])
          .range(from, to)
      ),
      fetchAllRows<{ student_id: number }>((from, to) =>
        sb.from('student_enrollments').select('student_id').eq('academic_session_id', toSess).range(from, to)
      ),
      getTargetMaxRoll(toSess, toClass, toSec),
      getRankingPolicy(),
    ]);

    const studentIds = resRows.map((r) => Number(r.student_id));
    const stRows =
      studentIds.length > 0
        ? await fetchAllRows<{ id: number; full_name: string }>((from, to) =>
            sb
              .from('students')
              .select('id, full_name')
              .in('id', studentIds)
              .eq('status', 'ACTIVE')
              .range(from, to)
          )
        : [];
    const stMap = new Map(stRows.map((s) => [Number(s.id), s]));
    const targetSet = new Set(targetEnrolls.map((e) => Number(e.student_id)));

    const candidateRows = resRows
      .map((r) => {
        const sid = Number(r.student_id);
        const st = stMap.get(sid);
        if (!st || targetSet.has(sid)) return null;
        return {
          student_id: sid,
          from_class_id: Number(r.class_id),
          from_section_id: r.section_id ? Number(r.section_id) : null,
          from_roll_number: Number(r.snapshot_roll_number),
          total_obtained_marks: Number(r.total_obtained_marks),
          overall_percentage: Number(r.overall_percentage),
          pass_fail_status: r.pass_fail_status as 'PASS' | 'FAIL',
          full_name: st.full_name,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const eligible = includeFailed
      ? candidateRows
      : candidateRows.filter((r) => r.pass_fail_status === 'PASS');

    if (eligible.length === 0) {
      res.status(400).json({ error: 'No eligible students found to promote.' });
      return;
    }

    const sorted = [...eligible].sort((a, b) => {
      if (b.overall_percentage !== a.overall_percentage) return b.overall_percentage - a.overall_percentage;
      if (b.total_obtained_marks !== a.total_obtained_marks) return b.total_obtained_marks - a.total_obtained_marks;
      const cmp = a.full_name.localeCompare(b.full_name);
      if (cmp !== 0) return cmp;
      return a.student_id - b.student_id;
    });

    const ranked = assignMeritRanks(
      sorted.map((r) => ({ ...r, overallPercentage: r.overall_percentage })),
      policy
    );

    const nowIso = new Date().toISOString();
    const newEnrolls = ranked.map((item, i) => ({
      student_id: item.student_id,
      academic_session_id: toSess,
      class_id: toClass,
      section_id: toSec,
      roll_number: offset + i + 1,
      status: 'ENROLLED',
    }));

    const { error: enErr } = await sb.from('student_enrollments').insert(newEnrolls);
    if (enErr) {
      if (enErr.code === '23505') {
        res.status(409).json({
          error: 'Duplicate roll number or enrollment detected in target class/session.',
        });
        return;
      }
      throw new SupabaseQueryError(enErr.message, enErr.code);
    }

    const promotedIds = ranked.map((r) => r.student_id);
    await sb
      .from('student_enrollments')
      .update({ status: 'PROMOTED' })
      .eq('academic_session_id', fromSess)
      .in('student_id', promotedIds);

    await Promise.all(
      ranked.map((item, i) =>
        sb
          .from('students')
          .update({
            current_class_id: toClass,
            current_section_id: toSec,
            current_roll_number: offset + i + 1,
            updated_at: nowIso,
          })
          .eq('id', item.student_id)
      )
    );

    const historyInserts = ranked.map((item, i) => ({
      student_id: item.student_id,
      from_session_id: fromSess,
      to_session_id: toSess,
      from_class_id: item.from_class_id,
      from_section_id: item.from_section_id,
      from_roll_number: item.from_roll_number,
      to_class_id: toClass,
      to_section_id: toSec,
      to_roll_number: offset + i + 1,
      source_examination_id: examId,
      overall_percentage: item.overall_percentage,
      merit_rank: item.rank,
      promoted_by: req.auth!.userId,
      promoted_at: nowIso,
    }));
    await sb.from('promotion_history').insert(historyInserts);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'PROMOTE_STUDENTS',
      entityType: 'promotion',
      entityId: `${fromSess}->${toSess}:${toClass}`,
      summary: `Promoted ${ranked.length} student(s) to class #${toClass} (session #${toSess}) with merit-based roll numbers.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, promotedCount: ranked.length });
  } catch (err) {
    handleRouteError(res, err, 'Failed to execute student promotion.');
  }
});

adminExamsRouter.get('/promotions/history', async (_req, res) => {
  try {
    const sb = getSupabase();
    const { data: rows, error } = await sb
      .from('promotion_history')
      .select('*')
      .order('id', { ascending: false })
      .limit(200);

    if (error) throw new SupabaseQueryError(error.message, error.code);
    if (!rows || rows.length === 0) {
      res.json({ history: [] });
      return;
    }

    const [students, sessions, classes, sections, exams, users] = await Promise.all([
      fetchAllRows<{ id: number; full_name: string; admission_number: string }>((from, to) =>
        sb.from('students').select('id, full_name, admission_number').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('academic_sessions').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('classes').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('sections').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('examinations').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; username: string }>((from, to) =>
        sb.from('users').select('id, username').range(from, to)
      ),
    ]);

    const stMap = new Map(students.map((s) => [Number(s.id), s]));
    const sessMap = new Map(sessions.map((s) => [Number(s.id), s.name]));
    const classMap = new Map(classes.map((c) => [Number(c.id), c.name]));
    const secMap = new Map(sections.map((s) => [Number(s.id), s.name]));
    const examMap = new Map(exams.map((e) => [Number(e.id), e.name]));
    const userMap = new Map(users.map((u) => [Number(u.id), u.username]));

    const history = rows.map((ph) => {
      const st = stMap.get(Number(ph.student_id));
      return {
        ...ph,
        full_name: st?.full_name || '',
        admission_number: st?.admission_number || '',
        from_session_name: sessMap.get(Number(ph.from_session_id)) || '',
        to_session_name: sessMap.get(Number(ph.to_session_id)) || '',
        from_class_name: classMap.get(Number(ph.from_class_id)) || '',
        to_class_name: classMap.get(Number(ph.to_class_id)) || '',
        from_section_name: ph.from_section_id ? secMap.get(Number(ph.from_section_id)) ?? null : null,
        to_section_name: ph.to_section_id ? secMap.get(Number(ph.to_section_id)) ?? null : null,
        examination_name: examMap.get(Number(ph.source_examination_id)) || '',
        promoted_by_username: ph.promoted_by ? userMap.get(Number(ph.promoted_by)) ?? null : null,
      };
    });

    res.json({ history });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load promotion history.');
  }
});

// ---------------------------------------------------------------------------
// SETTINGS, PRINCIPAL SIGNATURE, SCHOOL LOGO, GRADING SCALE, LOGS & BACKUP
// ---------------------------------------------------------------------------
adminExamsRouter.get('/settings', async (_req, res) => {
  try {
    const sb = getSupabase();
    const [{ data: rows }, { data: sig }, gradingScale] = await Promise.all([
      sb.from('school_settings').select('key, value'),
      sb
        .from('principal_signature')
        .select('id, label, mime_type, file_size, uploaded_at')
        .eq('is_active', 1)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle(),
      getGradingScales(),
    ]);

    const settings: Record<string, string> = {};
    for (const r of rows ?? []) settings[String(r.key)] = String(r.value);

    res.json({
      settings: {
        schoolName: settings.school_name || 'BERMA',
        schoolSubtitle: settings.school_subtitle || '',
        schoolAddress: settings.school_address || '',
        schoolPhone: settings.school_phone || '',
        schoolEmail: settings.school_email || '',
        rankingPolicy: settings.ranking_policy === 'DENSE' ? 'DENSE' : 'COMPETITION',
        principalTitle: settings.principal_title || 'Principal',
        hasCustomLogo: Boolean(settings.school_logo_filename),
      },
      principalSignature: sig || null,
      gradingScale,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load settings.');
  }
});

adminExamsRouter.put('/settings', async (req: AuthedRequest, res) => {
  const { schoolSubtitle, schoolAddress, schoolPhone, schoolEmail, rankingPolicy, principalTitle } =
    req.body ?? {};
  try {
    const sb = getSupabase();
    const now = new Date().toISOString();
    const upserts: Array<{ key: string; value: string; updated_at: string }> = [
      { key: 'school_name', value: 'BERMA', updated_at: now },
    ];
    if (schoolSubtitle !== undefined) {
      upserts.push({ key: 'school_subtitle', value: String(schoolSubtitle).trim().slice(0, 160), updated_at: now });
    }
    if (schoolAddress !== undefined) {
      upserts.push({ key: 'school_address', value: String(schoolAddress).trim().slice(0, 250), updated_at: now });
    }
    if (schoolPhone !== undefined) {
      upserts.push({ key: 'school_phone', value: String(schoolPhone).trim().slice(0, 40), updated_at: now });
    }
    if (schoolEmail !== undefined) {
      upserts.push({ key: 'school_email', value: String(schoolEmail).trim().slice(0, 120), updated_at: now });
    }
    if (rankingPolicy === 'COMPETITION' || rankingPolicy === 'DENSE') {
      upserts.push({ key: 'ranking_policy', value: rankingPolicy, updated_at: now });
    }
    if (principalTitle !== undefined && String(principalTitle).trim()) {
      upserts.push({ key: 'principal_title', value: String(principalTitle).trim().slice(0, 60), updated_at: now });
    }

    const { error } = await sb.from('school_settings').upsert(upserts, { onConflict: 'key' });
    if (error) throw new SupabaseQueryError(error.message, error.code);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_SETTINGS',
      entityType: 'settings',
      summary: 'Updated BERMA school settings.',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, 'Failed to save settings.');
  }
});

adminExamsRouter.put('/grading-scales', async (req: AuthedRequest, res) => {
  const { scales } = req.body ?? {};
  if (!Array.isArray(scales) || scales.length === 0) {
    res.status(400).json({ error: 'At least one grading rule is required.' });
    return;
  }
  try {
    const validated = scales.map((s, idx) => {
      const grade = String(s.grade || '').trim().slice(0, 10);
      const minP = Number(s.minPercentage);
      const maxP = Number(s.maxPercentage);
      if (
        !grade ||
        !Number.isFinite(minP) ||
        !Number.isFinite(maxP) ||
        minP < 0 ||
        maxP > 100 ||
        minP > maxP
      ) {
        throw new Error('VALIDATION:Each grade requires a valid label and percentage range (0–100).');
      }
      return {
        grade,
        min_percentage: minP,
        max_percentage: maxP,
        remark: String(s.remark || '').trim().slice(0, 60),
        is_passing: s.isPassing ? 1 : 0,
        sort_order: idx + 1,
      };
    });

    const sb = getSupabase();
    await sb.from('grading_scales').delete().neq('id', 0);
    const { error } = await sb.from('grading_scales').insert(validated);
    if (error) throw new SupabaseQueryError(error.message, error.code);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPDATE_GRADING_SCALE',
      entityType: 'grading_scales',
      summary: `Updated grading scale (${scales.length} bands).`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.slice(11) });
      return;
    }
    handleRouteError(res, err, 'Failed to update grading scale.');
  }
});

adminExamsRouter.post('/principal-signature', async (req: AuthedRequest, res) => {
  const { signatureDataUrl, label } = req.body ?? {};
  if (typeof signatureDataUrl !== 'string' || !signatureDataUrl.trim()) {
    res.status(400).json({ error: 'Signature image is required.' });
    return;
  }

  let saved: { filename: string; mimeType: string; fileSize: number };
  try {
    saved = await saveBase64Image('signatures', signatureDataUrl.trim());
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid signature image.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: oldRows } = await sb
      .from('principal_signature')
      .select('storage_filename')
      .eq('is_active', 1);

    await sb.from('principal_signature').update({ is_active: 0 }).eq('is_active', 1);
    const { error: insErr } = await sb.from('principal_signature').insert({
      label: typeof label === 'string' && label.trim() ? label.trim().slice(0, 60) : 'Principal',
      storage_filename: saved.filename,
      mime_type: saved.mimeType,
      file_size: saved.fileSize,
      uploaded_by: req.auth!.userId,
      uploaded_at: new Date().toISOString(),
      is_active: 1,
    });
    if (insErr) throw new SupabaseQueryError(insErr.message, insErr.code);

    for (const old of oldRows ?? []) {
      await deleteMediaFile('signatures', String(old.storage_filename));
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPLOAD_PRINCIPAL_SIGNATURE',
      entityType: 'principal_signature',
      summary: 'Uploaded/updated official Principal signature.',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    await deleteMediaFile('signatures', saved.filename);
    handleRouteError(res, err, 'Failed to save Principal signature.');
  }
});

adminExamsRouter.delete('/principal-signature', async (req: AuthedRequest, res) => {
  try {
    const sb = getSupabase();
    const { data: oldRows } = await sb
      .from('principal_signature')
      .select('storage_filename')
      .eq('is_active', 1);
    await sb.from('principal_signature').update({ is_active: 0 }).eq('is_active', 1);
    for (const old of oldRows ?? []) {
      await deleteMediaFile('signatures', String(old.storage_filename));
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'REMOVE_PRINCIPAL_SIGNATURE',
      entityType: 'principal_signature',
      summary: 'Removed Principal signature.',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, 'Failed to remove Principal signature.');
  }
});

adminExamsRouter.post('/school-logo', async (req: AuthedRequest, res) => {
  const { logoDataUrl } = req.body ?? {};
  if (typeof logoDataUrl !== 'string' || !logoDataUrl.trim()) {
    res.status(400).json({ error: 'Logo image is required.' });
    return;
  }
  let saved: { filename: string; mimeType: string; fileSize: number };
  try {
    saved = await saveBase64Image('branding', logoDataUrl.trim());
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid logo image.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: prev } = await sb
      .from('school_settings')
      .select('value')
      .eq('key', 'school_logo_filename')
      .maybeSingle();

    const now = new Date().toISOString();
    await sb.from('school_settings').upsert(
      [
        { key: 'school_logo_filename', value: saved.filename, updated_at: now },
        { key: 'school_logo_mime', value: saved.mimeType, updated_at: now },
      ],
      { onConflict: 'key' }
    );
    if (prev?.value) await deleteMediaFile('branding', String(prev.value));

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'UPLOAD_SCHOOL_LOGO',
      entityType: 'settings',
      summary: 'Uploaded custom BERMA school logo.',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    await deleteMediaFile('branding', saved.filename);
    handleRouteError(res, err, 'Failed to save school logo.');
  }
});

adminExamsRouter.delete('/school-logo', async (_req: AuthedRequest, res) => {
  try {
    const sb = getSupabase();
    const { data: prev } = await sb
      .from('school_settings')
      .select('value')
      .eq('key', 'school_logo_filename')
      .maybeSingle();
    const now = new Date().toISOString();
    await sb
      .from('school_settings')
      .update({ value: '', updated_at: now })
      .in('key', ['school_logo_filename', 'school_logo_mime']);
    if (prev?.value) await deleteMediaFile('branding', String(prev.value));
    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, 'Failed to remove custom school logo.');
  }
});

adminExamsRouter.get('/activity-logs', async (req, res) => {
  try {
    const sb = getSupabase();
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const role = typeof req.query.role === 'string' ? req.query.role.trim().toUpperCase() : '';
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 10), 500);

    let q = sb
      .from('activity_logs')
      .select('id, actor_username, actor_role, action, entity_type, entity_id, summary, ip_address, created_at')
      .order('id', { ascending: false })
      .limit(limit);

    if (role && ['SUPER_ADMIN', 'TEACHER', 'STUDENT', 'ANONYMOUS', 'SYSTEM'].includes(role)) {
      q = q.eq('actor_role', role);
    }

    const { data, error } = await q;
    if (error) throw new SupabaseQueryError(error.message, error.code);

    const logs = search
      ? (data ?? []).filter(
          (l) =>
            String(l.summary || '').toLowerCase().includes(search) ||
            String(l.actor_username || '').toLowerCase().includes(search) ||
            String(l.action || '').toLowerCase().includes(search)
        )
      : (data ?? []);

    res.json({ logs });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load activity logs.');
  }
});

adminExamsRouter.get('/backup', async (req: AuthedRequest, res) => {
  try {
    const sb = getSupabase();
    const [
      school_settings,
      grading_scales,
      academic_sessions,
      classes,
      sections,
      subjects,
      class_subjects,
      rawStudents,
      users,
      student_enrollments,
      rawTeachers,
      teacher_assignments,
      examinations,
      examination_subjects,
      marks,
      results,
      merit_rankings,
      promotion_history,
    ] = await Promise.all([
      fetchAllRows((f, t) => sb.from('school_settings').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('grading_scales').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('academic_sessions').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('classes').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('sections').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('subjects').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('class_subjects').select('*').range(f, t)),
      fetchAllRows<Record<string, unknown>>((f, t) => sb.from('students').select('*').range(f, t)),
      fetchAllRows<{ id: number; username: string; is_active: number }>((f, t) =>
        sb.from('users').select('id, username, is_active').range(f, t)
      ),
      fetchAllRows((f, t) => sb.from('student_enrollments').select('*').range(f, t)),
      fetchAllRows<Record<string, unknown>>((f, t) =>
        sb
          .from('teachers')
          .select('id, teacher_code, user_id, full_name, qualification, phone, email, address, status')
          .range(f, t)
      ),
      fetchAllRows((f, t) => sb.from('teacher_assignments').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('examinations').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('examination_subjects').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('marks').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('results').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('merit_rankings').select('*').range(f, t)),
      fetchAllRows((f, t) => sb.from('promotion_history').select('*').range(f, t)),
    ]);

    const userMap = new Map(users.map((u) => [Number(u.id), u]));

    const payload = {
      exportedAt: new Date().toISOString(),
      system: 'BERMA School Management System (Supabase)',
      exportedBy: req.auth!.username,
      tables: {
        school_settings,
        grading_scales,
        academic_sessions,
        classes,
        sections,
        subjects,
        class_subjects,
        students: rawStudents.map((st) => {
          const u = userMap.get(Number(st.user_id));
          return { ...st, username: u?.username ?? null, account_active: u?.is_active ?? 1 };
        }),
        student_enrollments,
        teachers: rawTeachers.map((t) => {
          const u = userMap.get(Number(t.user_id));
          return { ...t, username: u?.username ?? null };
        }),
        teacher_assignments,
        examinations,
        examination_subjects,
        marks,
        results,
        merit_rankings,
        promotion_history,
      },
    };

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'EXPORT_BACKUP',
      entityType: 'system',
      summary: 'Exported sanitized Supabase database JSON backup (credentials excluded).',
      ipAddress: getClientIp(req),
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="berma-backup-${dateTag}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    handleRouteError(res, err, 'Failed to export backup.');
  }
});
