import { Router } from 'express';
import { fetchAllRows, getSupabase, logActivity, SupabaseQueryError } from '../supabase.ts';
import { getClientIp, handleRouteError, requireAuth, requireRole } from '../security.ts';
import type { AuthedRequest } from '../security.ts';
import {
  buildReportCardPayload,
  calculateSubjectPercentage,
  getGradingScales,
  resolveGrade,
  roundPercentage,
} from '../academics.ts';
import { deleteMediaFile, saveBase64Image } from '../media.ts';

// ===========================================================================
// TEACHER PORTAL ROUTER (Strict server-side assignment verification)
// ===========================================================================
export const teacherRouter = Router();
teacherRouter.use(requireAuth, requireRole('TEACHER'));

async function assertTeacherAssigned(
  teacherId: number,
  academicSessionId: number,
  classId: number,
  subjectId: number,
  sectionId?: number | null
): Promise<{ assigned: boolean; restrictedSectionIds: number[] | null }> {
  const sb = getSupabase();
  const { data: rows, error } = await sb
    .from('teacher_assignments')
    .select('section_id')
    .eq('teacher_id', teacherId)
    .eq('academic_session_id', academicSessionId)
    .eq('class_id', classId)
    .eq('subject_id', subjectId)
    .eq('is_active', 1);

  if (error) throw new SupabaseQueryError(error.message, error.code);
  if (!rows || rows.length === 0) {
    return { assigned: false, restrictedSectionIds: null };
  }

  if (rows.some((r) => r.section_id === null)) {
    return { assigned: true, restrictedSectionIds: null };
  }

  const allowedSections = rows.map((r) => Number(r.section_id));
  if (sectionId && !allowedSections.includes(sectionId)) {
    return { assigned: false, restrictedSectionIds: allowedSections };
  }
  return { assigned: true, restrictedSectionIds: allowedSections };
}

teacherRouter.get('/dashboard', async (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(403).json({ error: 'Teacher profile not found.' });
    return;
  }
  try {
    const sb = getSupabase();
    const [taRows, classesList, sectionsList, subjectsList, sessionsList] = await Promise.all([
      fetchAllRows<{
        id: number;
        class_id: number;
        section_id: number | null;
        subject_id: number;
        academic_session_id: number;
      }>((from, to) =>
        sb
          .from('teacher_assignments')
          .select('id, class_id, section_id, subject_id, academic_session_id')
          .eq('teacher_id', teacherId)
          .eq('is_active', 1)
          .range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
        sb.from('classes').select('id, name, numeric_order').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('sections').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; code: string; is_archived: number }>((from, to) =>
        sb.from('subjects').select('id, name, code, is_archived').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; is_current: number }>((from, to) =>
        sb.from('academic_sessions').select('id, name, is_current').range(from, to)
      ),
    ]);

    const classMap = new Map(classesList.map((c) => [Number(c.id), c]));
    const secMap = new Map(sectionsList.map((s) => [Number(s.id), s.name]));
    const subMap = new Map(subjectsList.map((s) => [Number(s.id), s]));
    const sessMap = new Map(sessionsList.map((s) => [Number(s.id), s]));

    const assignments = taRows
      .map((ta) => {
        const sub = subMap.get(Number(ta.subject_id));
        const cls = classMap.get(Number(ta.class_id));
        const sess = sessMap.get(Number(ta.academic_session_id));
        if (!sub || sub.is_archived || !cls || !sess) return null;
        return {
          id: Number(ta.id),
          class_id: Number(ta.class_id),
          section_id: ta.section_id ? Number(ta.section_id) : null,
          subject_id: Number(ta.subject_id),
          academic_session_id: Number(ta.academic_session_id),
          class_name: cls.name,
          class_numeric_order: cls.numeric_order,
          section_name: ta.section_id ? secMap.get(Number(ta.section_id)) ?? null : null,
          subject_name: sub.name,
          subject_code: sub.code,
          session_name: sess.name,
          is_current: Number(sess.is_current),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort(
        (a, b) =>
          b.is_current - a.is_current ||
          a.class_numeric_order - b.class_numeric_order ||
          a.subject_name.localeCompare(b.subject_name)
      );

    const distinctClasses = new Set(assignments.map((a) => `${a.academic_session_id}:${a.class_id}`));
    const distinctSubjects = new Set(assignments.map((a) => a.subject_id));

    const assignedSessionIds = Array.from(new Set(assignments.map((a) => a.academic_session_id)));
    const assignedClassIds = Array.from(new Set(assignments.map((a) => a.class_id)));

    const enrolledStudentIds = new Set<number>();
    let draftMarks = 0;
    let submittedMarks = 0;
    let approvedMarks = 0;
    let publishedMarks = 0;

    if (assignedSessionIds.length > 0 && assignedClassIds.length > 0) {
      const [enrollments, marks] = await Promise.all([
        fetchAllRows<{
          student_id: number;
          academic_session_id: number;
          class_id: number;
          section_id: number | null;
        }>((from, to) =>
          sb
            .from('student_enrollments')
            .select('student_id, academic_session_id, class_id, section_id')
            .in('academic_session_id', assignedSessionIds)
            .in('class_id', assignedClassIds)
            .neq('status', 'WITHDRAWN')
            .range(from, to)
        ),
        fetchAllRows<{
          academic_session_id: number;
          class_id: number;
          subject_id: number;
          section_id: number | null;
          status: string;
        }>((from, to) =>
          sb
            .from('marks')
            .select('academic_session_id, class_id, subject_id, section_id, status')
            .in('academic_session_id', assignedSessionIds)
            .in('class_id', assignedClassIds)
            .range(from, to)
        ),
      ]);

      for (const se of enrollments) {
        const matches = assignments.some(
          (a) =>
            a.academic_session_id === Number(se.academic_session_id) &&
            a.class_id === Number(se.class_id) &&
            (a.section_id === null || a.section_id === (se.section_id ? Number(se.section_id) : null))
        );
        if (matches) enrolledStudentIds.add(Number(se.student_id));
      }

      for (const m of marks) {
        const matches = assignments.some(
          (a) =>
            a.academic_session_id === Number(m.academic_session_id) &&
            a.class_id === Number(m.class_id) &&
            a.subject_id === Number(m.subject_id) &&
            (a.section_id === null || a.section_id === (m.section_id ? Number(m.section_id) : null))
        );
        if (!matches) continue;
        if (m.status === 'DRAFT') draftMarks += 1;
        else if (m.status === 'SUBMITTED') submittedMarks += 1;
        else if (m.status === 'APPROVED') approvedMarks += 1;
        else if (m.status === 'PUBLISHED') publishedMarks += 1;
      }
    }

    res.json({
      stats: {
        assignedClasses: distinctClasses.size,
        assignedSubjects: distinctSubjects.size,
        totalAssignments: assignments.length,
        enrolledStudents: enrolledStudentIds.size,
        draftMarks,
        submittedMarks,
        approvedMarks,
        publishedMarks,
      },
      assignments,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load teacher dashboard.');
  }
});

teacherRouter.get('/assignments', async (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(403).json({ error: 'Teacher profile not found.' });
    return;
  }
  try {
    const sb = getSupabase();
    const [taRows, classesList, sectionsList, subjectsList, sessionsList] = await Promise.all([
      fetchAllRows<{
        id: number;
        class_id: number;
        section_id: number | null;
        subject_id: number;
        academic_session_id: number;
      }>((from, to) =>
        sb
          .from('teacher_assignments')
          .select('id, class_id, section_id, subject_id, academic_session_id')
          .eq('teacher_id', teacherId)
          .eq('is_active', 1)
          .range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; numeric_order: number }>((from, to) =>
        sb.from('classes').select('id, name, numeric_order').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string }>((from, to) =>
        sb.from('sections').select('id, name').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; code: string; is_archived: number }>((from, to) =>
        sb.from('subjects').select('id, name, code, is_archived').range(from, to)
      ),
      fetchAllRows<{ id: number; name: string; is_current: number; is_locked: number }>((from, to) =>
        sb.from('academic_sessions').select('id, name, is_current, is_locked').range(from, to)
      ),
    ]);

    const classMap = new Map(classesList.map((c) => [Number(c.id), c]));
    const secMap = new Map(sectionsList.map((s) => [Number(s.id), s.name]));
    const subMap = new Map(subjectsList.map((s) => [Number(s.id), s]));
    const sessMap = new Map(sessionsList.map((s) => [Number(s.id), s]));

    const sessionIds = Array.from(new Set(taRows.map((t) => Number(t.academic_session_id))));
    const classIds = Array.from(new Set(taRows.map((t) => Number(t.class_id))));

    const [enrollments, exams] =
      sessionIds.length > 0 && classIds.length > 0
        ? await Promise.all([
            fetchAllRows<{
              academic_session_id: number;
              class_id: number;
              section_id: number | null;
            }>((from, to) =>
              sb
                .from('student_enrollments')
                .select('academic_session_id, class_id, section_id')
                .in('academic_session_id', sessionIds)
                .in('class_id', classIds)
                .neq('status', 'WITHDRAWN')
                .range(from, to)
            ),
            fetchAllRows<{
              id: number;
              academic_session_id: number;
              exam_type: string;
              name: string;
              status: string;
            }>((from, to) =>
              sb
                .from('examinations')
                .select('id, academic_session_id, exam_type, name, status')
                .in('academic_session_id', sessionIds)
                .range(from, to)
            ),
          ])
        : [[], []];

    const assignments = taRows
      .map((ta) => {
        const sub = subMap.get(Number(ta.subject_id));
        const cls = classMap.get(Number(ta.class_id));
        const sess = sessMap.get(Number(ta.academic_session_id));
        if (!sub || sub.is_archived || !cls || !sess) return null;
        const secId = ta.section_id ? Number(ta.section_id) : null;
        const studentCount = enrollments.filter(
          (se) =>
            Number(se.academic_session_id) === Number(ta.academic_session_id) &&
            Number(se.class_id) === Number(ta.class_id) &&
            (secId === null || secId === (se.section_id ? Number(se.section_id) : null))
        ).length;

        return {
          id: Number(ta.id),
          class_id: Number(ta.class_id),
          section_id: secId,
          subject_id: Number(ta.subject_id),
          academic_session_id: Number(ta.academic_session_id),
          class_name: cls.name,
          class_numeric_order: cls.numeric_order,
          section_name: secId ? secMap.get(secId) ?? null : null,
          subject_name: sub.name,
          subject_code: sub.code,
          session_name: sess.name,
          is_current: Number(sess.is_current),
          is_locked: Number(sess.is_locked),
          student_count: studentCount,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort(
        (a, b) =>
          b.is_current - a.is_current ||
          a.class_numeric_order - b.class_numeric_order ||
          a.subject_name.localeCompare(b.subject_name)
      );

    const enrichedExams = exams
      .map((e) => {
        const sess = sessMap.get(Number(e.academic_session_id));
        return {
          id: Number(e.id),
          academic_session_id: Number(e.academic_session_id),
          exam_type: e.exam_type,
          name: e.name,
          status: e.status,
          session_name: sess?.name || '',
          is_current: sess ? Number(sess.is_current) : 0,
        };
      })
      .sort((a, b) => b.is_current - a.is_current || b.id - a.id);

    res.json({ assignments, examinations: enrichedExams });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load assigned classes and subjects.');
  }
});

teacherRouter.get('/students', async (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  const classId = Number(req.query.classId);
  const academicSessionId = Number(req.query.academicSessionId);

  if (!teacherId) {
    res.status(403).json({ error: 'Teacher profile not found.' });
    return;
  }
  if (!Number.isInteger(classId) || !Number.isInteger(academicSessionId)) {
    res.status(400).json({ error: 'classId and academicSessionId are required.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: taRows, error: taErr } = await sb
      .from('teacher_assignments')
      .select('section_id')
      .eq('teacher_id', teacherId)
      .eq('class_id', classId)
      .eq('academic_session_id', academicSessionId)
      .eq('is_active', 1);

    if (taErr) throw new SupabaseQueryError(taErr.message, taErr.code);
    if (!taRows || taRows.length === 0) {
      res.status(403).json({ error: 'You are not assigned to this class.' });
      return;
    }

    const coversAll = taRows.some((r) => r.section_id === null);
    const allowedSecIds = taRows.map((r) => r.section_id).filter((x): x is number => x !== null);

    let enrollQuery = sb
      .from('student_enrollments')
      .select('student_id, roll_number, section_id')
      .eq('academic_session_id', academicSessionId)
      .eq('class_id', classId)
      .neq('status', 'WITHDRAWN');

    if (!coversAll && allowedSecIds.length > 0) {
      enrollQuery = enrollQuery.in('section_id', allowedSecIds);
    }

    const { data: enrollments, error: enErr } = await enrollQuery;
    if (enErr) throw new SupabaseQueryError(enErr.message, enErr.code);

    const studentIds = (enrollments ?? []).map((e) => Number(e.student_id));
    if (studentIds.length === 0) {
      res.json({ students: [] });
      return;
    }

    const [{ data: stRows }, { data: classRow }, { data: secRows }, { data: photoRows }] =
      await Promise.all([
        sb
          .from('students')
          .select('id, student_code, full_name, admission_number, status')
          .in('id', studentIds),
        sb.from('classes').select('name').eq('id', classId).maybeSingle(),
        sb.from('sections').select('id, name').eq('class_id', classId),
        sb.from('student_photographs').select('student_id').in('student_id', studentIds),
      ]);

    const stMap = new Map((stRows ?? []).map((s) => [Number(s.id), s]));
    const secMap = new Map((secRows ?? []).map((s) => [Number(s.id), String(s.name)]));
    const photoSet = new Set((photoRows ?? []).map((p) => Number(p.student_id)));

    const students = (enrollments ?? [])
      .map((se) => {
        const st = stMap.get(Number(se.student_id));
        if (!st) return null;
        return {
          id: Number(st.id),
          student_code: st.student_code,
          full_name: st.full_name,
          admission_number: st.admission_number,
          roll_number: Number(se.roll_number),
          class_name: classRow?.name || '',
          section_name: se.section_id ? secMap.get(Number(se.section_id)) ?? null : null,
          status: st.status,
          has_photo: photoSet.has(Number(st.id)) ? 1 : 0,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort(
        (a, b) =>
          (a.section_name || '').localeCompare(b.section_name || '') ||
          a.roll_number - b.roll_number ||
          String(a.full_name).localeCompare(String(b.full_name))
      );

    res.json({ students });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load students.');
  }
});

teacherRouter.get('/marks', async (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  const examinationId = Number(req.query.examinationId);
  const classId = Number(req.query.classId);
  const subjectId = Number(req.query.subjectId);
  const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;

  if (!teacherId) {
    res.status(403).json({ error: 'Teacher profile not found.' });
    return;
  }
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

    const check = await assertTeacherAssigned(
      teacherId,
      Number(exam.academic_session_id),
      classId,
      subjectId,
      sectionId
    );
    if (!check.assigned) {
      res.status(403).json({ error: 'Access denied: You are not assigned to this subject and class.' });
      return;
    }

    const [{ data: subRow }, { data: esRow }, { data: csRow }] = await Promise.all([
      sb
        .from('subjects')
        .select('name, code, default_max_marks, default_passing_marks, is_optional')
        .eq('id', subjectId)
        .maybeSingle(),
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
      .eq('academic_session_id', Number(exam.academic_session_id))
      .eq('class_id', classId)
      .neq('status', 'WITHDRAWN');

    if (sectionId && Number.isInteger(sectionId)) {
      enrollQuery = enrollQuery.eq('section_id', sectionId);
    } else if (check.restrictedSectionIds && check.restrictedSectionIds.length > 0) {
      enrollQuery = enrollQuery.in('section_id', check.restrictedSectionIds);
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
      }>((from, to) =>
        sb
          .from('marks')
          .select('id, student_id, max_marks, passing_marks, marks_obtained, is_absent, status, remarks, updated_at')
          .eq('examination_id', examinationId)
          .eq('academic_session_id', Number(exam.academic_session_id))
          .eq('subject_id', subjectId)
          .range(from, to)
      ),
      getGradingScales(),
    ]);

    const studentIds = (enrollments ?? []).map((e) => Number(e.student_id));
    const stRows =
      studentIds.length > 0
        ? await fetchAllRows<{ id: number; full_name: string; admission_number: string }>((from, to) =>
            sb.from('students').select('id, full_name, admission_number').in('id', studentIds).range(from, to)
          )
        : [];

    const stMap = new Map(stRows.map((s) => [Number(s.id), s]));
    const secMap = new Map((secRows ?? []).map((s) => [Number(s.id), String(s.name)]));
    const markByStudent = new Map(marksRows.map((m) => [Number(m.student_id), m]));

    const rows = (enrollments ?? [])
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
          mark_id: m ? Number(m.id) : null,
          max_marks: maxM,
          passing_marks: passM,
          marks_obtained: obtained,
          is_absent: isAbsent,
          status: m ? m.status : 'NOT_ENTERED',
          remarks: m ? m.remarks : '',
          updated_at: m ? m.updated_at : null,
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

    res.json({ exam, subjectConfig: subjCfg, rows });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load marks sheet.');
  }
});

teacherRouter.post('/marks/save', async (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  const { examinationId, classId, subjectId, mode, entries, maxMarks, passingMarks } = req.body ?? {};
  // Teachers can ONLY save as DRAFT or SUBMITTED — NEVER APPROVED or PUBLISHED!
  const targetStatus: 'DRAFT' | 'SUBMITTED' = mode === 'SUBMIT' ? 'SUBMITTED' : 'DRAFT';
  const examId = Number(examinationId);
  const cid = Number(classId);
  const subId = Number(subjectId);

  if (!teacherId) {
    res.status(403).json({ error: 'Teacher profile not found.' });
    return;
  }
  if (
    !Number.isInteger(examId) ||
    !Number.isInteger(cid) ||
    !Number.isInteger(subId) ||
    !Array.isArray(entries)
  ) {
    res.status(400).json({ error: 'Valid examination, class, subject, and entries are required.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: exam } = await sb
      .from('examinations')
      .select('id, academic_session_id, status')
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
      res.status(400).json({ error: 'This academic session is locked.' });
      return;
    }

    const check = await assertTeacherAssigned(teacherId, sessionId, cid, subId);
    if (!check.assigned) {
      res.status(403).json({ error: 'You are not assigned to this subject and class.' });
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
        .eq('subject_id', subId)
        .in('status', ['DRAFT', 'SUBMITTED']);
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
      fetchAllRows<{ student_id: number; status: string; submitted_at: string | null }>((from, to) =>
        sb
          .from('marks')
          .select('student_id, status, submitted_at')
          .eq('examination_id', examId)
          .eq('academic_session_id', sessionId)
          .eq('subject_id', subId)
          .range(from, to)
      ),
    ]);

    const enrollMap = new Map(
      enrollRows.map((e) => [Number(e.student_id), e.section_id ? Number(e.section_id) : null])
    );
    const existingMarkMap = new Map(existingMarks.map((m) => [Number(m.student_id), m]));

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
        res.status(400).json({ error: `Marks must be between 0 and ${effectiveMax}.` });
        return;
      }

      if (!enrollMap.has(studentId)) {
        res.status(400).json({ error: 'One or more students are not enrolled in this class.' });
        return;
      }
      const studentSectionId = enrollMap.get(studentId) ?? null;

      if (
        check.restrictedSectionIds &&
        (studentSectionId === null || !check.restrictedSectionIds.includes(studentSectionId))
      ) {
        res.status(403).json({ error: 'You are not assigned to this student’s section.' });
        return;
      }

      const prevMark = existingMarkMap.get(studentId);
      if (prevMark && (prevMark.status === 'APPROVED' || prevMark.status === 'PUBLISHED')) {
        continue;
      }

      upserts.push({
        student_id: studentId,
        subject_id: subId,
        examination_id: examId,
        academic_session_id: sessionId,
        class_id: cid,
        section_id: studentSectionId,
        max_marks: effectiveMax,
        passing_marks: effectivePassing,
        marks_obtained: roundPercentage(marksVal),
        is_absent: isAbsent ? 1 : 0,
        status: targetStatus,
        entered_by: req.auth!.userId,
        submitted_at: targetStatus === 'SUBMITTED' ? nowIso : (prevMark?.submitted_at ?? null),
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

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: 'TEACHER',
      action: targetStatus === 'SUBMITTED' ? 'TEACHER_SUBMIT_MARKS' : 'TEACHER_SAVE_DRAFT',
      entityType: 'marks',
      entityId: `${examId}:${cid}:${subId}`,
      summary: `Teacher ${req.auth!.username} saved ${upserts.length} mark(s) (Max ${effectiveMax}) as ${targetStatus}.`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      savedCount: upserts.length,
      status: targetStatus,
      maxMarks: effectiveMax,
      passingMarks: effectivePassing,
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to save marks.');
  }
});

teacherRouter.get('/profile', async (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(404).json({ error: 'Teacher profile not found.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: tRow } = await sb
      .from('teachers')
      .select('id, teacher_code, user_id, full_name, qualification, phone, email, address, status, photo_filename')
      .eq('id', teacherId)
      .maybeSingle();

    if (!tRow) {
      res.json({ profile: null });
      return;
    }

    const { data: uRow } = await sb
      .from('users')
      .select('username, last_login_at')
      .eq('id', Number(tRow.user_id))
      .maybeSingle();

    res.json({
      profile: {
        id: Number(tRow.id),
        teacher_code: tRow.teacher_code,
        full_name: tRow.full_name,
        qualification: tRow.qualification,
        phone: tRow.phone,
        email: tRow.email,
        address: tRow.address,
        status: tRow.status,
        has_photo: tRow.photo_filename ? 1 : 0,
        username: uRow?.username || req.auth!.username,
        last_login_at: uRow?.last_login_at || null,
      },
    });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load profile.');
  }
});

teacherRouter.put('/profile', async (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(404).json({ error: 'Teacher profile not found.' });
    return;
  }
  const { fullName, phone, email, address, qualification } = req.body ?? {};
  const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
  const cleanEmail = typeof email === 'string' ? email.trim() : '';

  if (fullName !== undefined && (cleanName.length < 2 || cleanName.length > 100)) {
    res.status(400).json({ error: 'Full name must be between 2 and 100 characters.' });
    return;
  }
  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: currentRow } = await sb
      .from('teachers')
      .select('full_name')
      .eq('id', teacherId)
      .maybeSingle();
    if (!currentRow) {
      res.status(404).json({ error: 'Teacher profile not found.' });
      return;
    }

    const finalName = cleanName || String(currentRow.full_name);
    const now = new Date().toISOString();
    const { error: tErr } = await sb
      .from('teachers')
      .update({
        full_name: finalName,
        phone: typeof phone === 'string' ? phone.trim().slice(0, 40) : '',
        email: cleanEmail,
        address: typeof address === 'string' ? address.trim().slice(0, 300) : '',
        qualification: typeof qualification === 'string' ? qualification.trim().slice(0, 120) : '',
        updated_at: now,
      })
      .eq('id', teacherId);
    if (tErr) throw new SupabaseQueryError(tErr.message, tErr.code);

    const { error: uErr } = await sb
      .from('users')
      .update({
        full_name: finalName,
        email: cleanEmail || null,
        updated_at: now,
      })
      .eq('id', req.auth!.userId);
    if (uErr) throw new SupabaseQueryError(uErr.message, uErr.code);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: 'TEACHER',
      action: 'UPDATE_OWN_PROFILE',
      entityType: 'teacher',
      entityId: teacherId,
      summary: `Teacher ${req.auth!.username} updated their profile details.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, fullName: finalName });
  } catch (err) {
    handleRouteError(res, err, 'Failed to update profile.');
  }
});

teacherRouter.post('/profile/photo', async (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(404).json({ error: 'Teacher profile not found.' });
    return;
  }
  const { photoDataUrl } = req.body ?? {};
  if (typeof photoDataUrl !== 'string' || !photoDataUrl) {
    res.status(400).json({ error: 'Photo data is required.' });
    return;
  }

  let saved: { filename: string; mimeType: string; fileSize: number } | null = null;
  try {
    const sb = getSupabase();
    const { data: existing, error: exErr } = await sb
      .from('teachers')
      .select('id, photo_filename')
      .eq('id', teacherId)
      .maybeSingle();
    if (exErr) throw new SupabaseQueryError(exErr.message, exErr.code);
    if (!existing) {
      res.status(404).json({ error: 'Teacher profile not found.' });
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
      .eq('id', teacherId);
    if (updErr) throw new SupabaseQueryError(updErr.message, updErr.code);

    if (existing.photo_filename) {
      await deleteMediaFile('teachers', existing.photo_filename);
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: 'TEACHER',
      action: 'UPLOAD_OWN_PHOTO',
      entityType: 'teacher',
      entityId: teacherId,
      summary: `Teacher ${req.auth!.username} updated their profile photograph.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, hasPhoto: true });
  } catch (err) {
    if (saved) await deleteMediaFile('teachers', saved.filename);
    handleRouteError(res, err, 'Failed to save profile photograph.');
  }
});

teacherRouter.delete('/profile/photo', async (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(404).json({ error: 'Teacher profile not found.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: existing } = await sb
      .from('teachers')
      .select('photo_filename')
      .eq('id', teacherId)
      .maybeSingle();

    await sb
      .from('teachers')
      .update({
        photo_filename: null,
        photo_mime_type: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', teacherId);

    if (existing?.photo_filename) {
      await deleteMediaFile('teachers', existing.photo_filename);
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: 'TEACHER',
      action: 'REMOVE_OWN_PHOTO',
      entityType: 'teacher',
      entityId: teacherId,
      summary: `Teacher ${req.auth!.username} removed their profile photograph.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, hasPhoto: false });
  } catch (err) {
    handleRouteError(res, err, 'Failed to remove profile photograph.');
  }
});

// ===========================================================================
// STUDENT PORTAL ROUTER (Strict ownership + PUBLISHED results only)
// ===========================================================================
export const studentRouter = Router();
studentRouter.use(requireAuth, requireRole('STUDENT'));

studentRouter.get('/profile', async (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId;
  if (!studentId) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }
  try {
    const sb = getSupabase();
    const [{ data: st }, { data: photo }, { data: rawEnrolls }, classes, sections, sessions] =
      await Promise.all([
        sb.from('students').select('*').eq('id', studentId).maybeSingle(),
        sb.from('student_photographs').select('id').eq('student_id', studentId).maybeSingle(),
        sb
          .from('student_enrollments')
          .select('id, academic_session_id, class_id, section_id, roll_number, status')
          .eq('student_id', studentId)
          .order('id', { ascending: false }),
        fetchAllRows<{ id: number; name: string }>((from, to) =>
          sb.from('classes').select('id, name').range(from, to)
        ),
        fetchAllRows<{ id: number; name: string }>((from, to) =>
          sb.from('sections').select('id, name').range(from, to)
        ),
        fetchAllRows<{ id: number; name: string }>((from, to) =>
          sb.from('academic_sessions').select('id, name').range(from, to)
        ),
      ]);

    if (!st) {
      res.status(404).json({ error: 'Student profile not found.' });
      return;
    }

    const { data: uRow } = await sb
      .from('users')
      .select('username, last_login_at')
      .eq('id', Number(st.user_id))
      .maybeSingle();

    const classMap = new Map(classes.map((c) => [Number(c.id), c.name]));
    const secMap = new Map(sections.map((s) => [Number(s.id), s.name]));
    const sessMap = new Map(sessions.map((s) => [Number(s.id), s.name]));

    const profile = {
      id: Number(st.id),
      student_code: st.student_code,
      full_name: st.full_name,
      admission_number: st.admission_number,
      current_roll_number: st.current_roll_number,
      date_of_birth: st.date_of_birth,
      gender: st.gender,
      guardian_name: st.guardian_name,
      guardian_phone: st.guardian_phone,
      address: st.address,
      status: st.status,
      class_name: st.current_class_id ? classMap.get(Number(st.current_class_id)) ?? null : null,
      section_name: st.current_section_id ? secMap.get(Number(st.current_section_id)) ?? null : null,
      username: uRow?.username || req.auth!.username,
      last_login_at: uRow?.last_login_at || null,
      has_photo: photo ? 1 : 0,
    };

    const enrollments = (rawEnrolls ?? []).map((se) => ({
      id: Number(se.id),
      academic_session_id: Number(se.academic_session_id),
      session_name: sessMap.get(Number(se.academic_session_id)) || '',
      class_name: classMap.get(Number(se.class_id)) || '',
      section_name: se.section_id ? secMap.get(Number(se.section_id)) ?? null : null,
      roll_number: Number(se.roll_number),
      status: se.status,
    }));

    res.json({ profile, enrollments });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load student profile.');
  }
});

studentRouter.put('/profile', async (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId;
  if (!studentId) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const { fullName, dateOfBirth, gender, guardianName, guardianPhone, address } = req.body ?? {};
  const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
  if (cleanName.length < 2 || cleanName.length > 100) {
    res.status(400).json({ error: 'Full name must be between 2 and 100 characters.' });
    return;
  }

  const cleanDob = typeof dateOfBirth === 'string' ? dateOfBirth.trim() : '';
  if (cleanDob && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDob)) {
    res.status(400).json({ error: 'Date of birth must be in YYYY-MM-DD format.' });
    return;
  }

  const cleanGender = typeof gender === 'string' ? gender.trim() : '';
  if (cleanGender && !['Male', 'Female', 'Other'].includes(cleanGender)) {
    res.status(400).json({ error: 'Invalid gender selection.' });
    return;
  }

  const cleanGuardianName = typeof guardianName === 'string' ? guardianName.trim().slice(0, 100) : '';
  const cleanGuardianPhone = typeof guardianPhone === 'string' ? guardianPhone.trim().slice(0, 30) : '';
  const cleanAddress = typeof address === 'string' ? address.trim().slice(0, 300) : '';

  try {
    const sb = getSupabase();
    const { data: existing } = await sb
      .from('students')
      .select('id')
      .eq('id', studentId)
      .maybeSingle();
    if (!existing) {
      res.status(404).json({ error: 'Student profile not found.' });
      return;
    }

    const now = new Date().toISOString();
    const { error: stErr } = await sb
      .from('students')
      .update({
        full_name: cleanName,
        date_of_birth: cleanDob || null,
        gender: cleanGender || null,
        guardian_name: cleanGuardianName,
        guardian_phone: cleanGuardianPhone,
        address: cleanAddress,
        updated_at: now,
      })
      .eq('id', studentId);
    if (stErr) throw new SupabaseQueryError(stErr.message, stErr.code);

    const { error: uErr } = await sb
      .from('users')
      .update({ full_name: cleanName, updated_at: now })
      .eq('id', req.auth!.userId);
    if (uErr) throw new SupabaseQueryError(uErr.message, uErr.code);

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: 'STUDENT',
      action: 'UPDATE_OWN_PROFILE',
      entityType: 'student',
      entityId: studentId,
      summary: `Student ${req.auth!.username} updated their personal profile details.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, fullName: cleanName });
  } catch (err) {
    handleRouteError(res, err, 'Failed to update student profile.');
  }
});

studentRouter.post('/profile/photo', async (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId;
  if (!studentId) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }
  const { photoDataUrl } = req.body ?? {};
  if (typeof photoDataUrl !== 'string' || !photoDataUrl) {
    res.status(400).json({ error: 'Photo data is required.' });
    return;
  }

  let saved: { filename: string; mimeType: string; fileSize: number } | null = null;
  try {
    const sb = getSupabase();
    const { data: st } = await sb
      .from('students')
      .select('id')
      .eq('id', studentId)
      .maybeSingle();
    if (!st) {
      res.status(404).json({ error: 'Student profile not found.' });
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
      .eq('student_id', studentId)
      .maybeSingle();

    const { error: upsErr } = await sb.from('student_photographs').upsert(
      {
        student_id: studentId,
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
      actorRole: 'STUDENT',
      action: 'UPLOAD_OWN_PHOTO',
      entityType: 'student',
      entityId: studentId,
      summary: `Student ${req.auth!.username} updated their profile photograph.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, hasPhoto: true });
  } catch (err) {
    if (saved) await deleteMediaFile('students', saved.filename);
    handleRouteError(res, err, 'Failed to save profile photograph.');
  }
});

studentRouter.delete('/profile/photo', async (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId;
  if (!studentId) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }
  try {
    const sb = getSupabase();
    const { data: prev } = await sb
      .from('student_photographs')
      .select('storage_filename')
      .eq('student_id', studentId)
      .maybeSingle();

    await sb.from('student_photographs').delete().eq('student_id', studentId);
    if (prev?.storage_filename) {
      await deleteMediaFile('students', prev.storage_filename);
    }

    await logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: 'STUDENT',
      action: 'REMOVE_OWN_PHOTO',
      entityType: 'student',
      entityId: studentId,
      summary: `Student ${req.auth!.username} removed their profile photograph.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, hasPhoto: false });
  } catch (err) {
    handleRouteError(res, err, 'Failed to remove profile photograph.');
  }
});

studentRouter.get('/results', async (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId;
  if (!studentId) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }
  try {
    const sb = getSupabase();
    const [{ data: rawResults }, exams, sessions, classes, sections] = await Promise.all([
      sb
        .from('results')
        .select('*')
        .eq('student_id', studentId)
        .eq('status', 'PUBLISHED')
        .order('published_at', { ascending: false })
        .order('id', { ascending: false }),
      fetchAllRows<{ id: number; name: string; exam_type: string }>((from, to) =>
        sb.from('examinations').select('id, name, exam_type').range(from, to)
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
    ]);

    const examMap = new Map(exams.map((e) => [Number(e.id), e]));
    const sessMap = new Map(sessions.map((s) => [Number(s.id), s.name]));
    const classMap = new Map(classes.map((c) => [Number(c.id), c.name]));
    const secMap = new Map(sections.map((s) => [Number(s.id), s.name]));

    const results = await Promise.all(
      (rawResults ?? []).map(async (r) => {
        const exam = examMap.get(Number(r.examination_id));
        const { count: classTotal } = await sb
          .from('results')
          .select('*', { count: 'exact', head: true })
          .eq('academic_session_id', Number(r.academic_session_id))
          .eq('examination_id', Number(r.examination_id))
          .eq('class_id', Number(r.class_id))
          .eq('status', 'PUBLISHED');

        return {
          id: Number(r.id),
          examination_id: Number(r.examination_id),
          academic_session_id: Number(r.academic_session_id),
          class_id: Number(r.class_id),
          roll_number: Number(r.snapshot_roll_number),
          total_max_marks: Number(r.total_max_marks),
          total_obtained_marks: Number(r.total_obtained_marks),
          overall_percentage: Number(r.overall_percentage),
          final_grade: r.final_grade,
          pass_fail_status: r.pass_fail_status,
          subject_count: Number(r.subject_count),
          merit_rank: r.merit_rank ? Number(r.merit_rank) : null,
          published_at: r.published_at,
          examination_name: exam?.name || '',
          exam_type: exam?.exam_type || '',
          session_name: sessMap.get(Number(r.academic_session_id)) || '',
          class_name: classMap.get(Number(r.class_id)) || '',
          section_name: r.section_id ? secMap.get(Number(r.section_id)) ?? null : null,
          class_total_ranked: classTotal ?? 0,
        };
      })
    );

    results.sort(
      (a, b) =>
        b.session_name.localeCompare(a.session_name) ||
        String(b.published_at || '').localeCompare(String(a.published_at || '')) ||
        b.id - a.id
    );

    res.json({ results });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load published results.');
  }
});

studentRouter.get('/report-card', async (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId;
  const examinationId = Number(req.query.examinationId);
  const academicSessionId = Number(req.query.academicSessionId);

  if (!studentId) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }
  if (!Number.isInteger(examinationId) || !Number.isInteger(academicSessionId)) {
    res.status(400).json({ error: 'examinationId and academicSessionId are required.' });
    return;
  }

  try {
    const card = await buildReportCardPayload({
      studentId,
      examinationId,
      academicSessionId,
      requirePublished: true,
    });

    if (!card) {
      res.status(404).json({ error: 'Published result not available for the selected examination.' });
      return;
    }

    res.json({ reportCard: card });
  } catch (err) {
    handleRouteError(res, err, 'Failed to load report card.');
  }
});
