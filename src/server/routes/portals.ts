import { Router } from 'express';
import { getDb, logActivity, runTransaction } from '../db.ts';
import { getClientIp, requireAuth, requireRole } from '../security.ts';
import type { AuthedRequest } from '../security.ts';
import {
  buildReportCardPayload,
  calculateSubjectPercentage,
  getGradingScales,
  resolveGrade,
  roundPercentage,
} from '../academics.ts';

// ===========================================================================
// TEACHER PORTAL ROUTER (Strict server-side assignment verification)
// ===========================================================================
export const teacherRouter = Router();
teacherRouter.use(requireAuth, requireRole('TEACHER'));

function assertTeacherAssigned(
  teacherId: number,
  academicSessionId: number,
  classId: number,
  subjectId: number,
  sectionId?: number | null
): { assigned: boolean; restrictedSectionIds: number[] | null } {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT section_id FROM teacher_assignments
       WHERE teacher_id = ? AND academic_session_id = ? AND class_id = ? AND subject_id = ? AND is_active = 1`
    )
    .all(teacherId, academicSessionId, classId, subjectId) as Array<{ section_id: number | null }>;

  if (rows.length === 0) {
    return { assigned: false, restrictedSectionIds: null };
  }

  // If any assignment has section_id = NULL, teacher covers all sections of that class
  if (rows.some((r) => r.section_id === null)) {
    return { assigned: true, restrictedSectionIds: null };
  }

  const allowedSections = rows.map((r) => r.section_id as number);
  if (sectionId && !allowedSections.includes(sectionId)) {
    return { assigned: false, restrictedSectionIds: allowedSections };
  }
  return { assigned: true, restrictedSectionIds: allowedSections };
}

teacherRouter.get('/dashboard', (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(403).json({ error: 'Teacher profile not found.' });
    return;
  }
  try {
    const db = getDb();
    const assignments = db
      .prepare(
        `SELECT
          ta.id, ta.class_id, ta.section_id, ta.subject_id, ta.academic_session_id,
          c.name AS class_name, sec.name AS section_name,
          s.name AS subject_name, s.code AS subject_code,
          acs.name AS session_name, acs.is_current
         FROM teacher_assignments ta
         JOIN classes c ON c.id = ta.class_id
         LEFT JOIN sections sec ON sec.id = ta.section_id
         JOIN subjects s ON s.id = ta.subject_id
         JOIN academic_sessions acs ON acs.id = ta.academic_session_id
         WHERE ta.teacher_id = ? AND ta.is_active = 1 AND s.is_archived = 0
         ORDER BY acs.is_current DESC, c.numeric_order ASC, s.name ASC`
      )
      .all(teacherId) as Array<Record<string, unknown>>;

    const distinctClasses = new Set(assignments.map((a) => `${a.academic_session_id}:${a.class_id}`));
    const distinctSubjects = new Set(assignments.map((a) => a.subject_id));

    const studentCountRow = db
      .prepare(
        `SELECT COUNT(DISTINCT se.student_id) AS c
         FROM teacher_assignments ta
         JOIN student_enrollments se
           ON se.academic_session_id = ta.academic_session_id
          AND se.class_id = ta.class_id
          AND (ta.section_id IS NULL OR ta.section_id = se.section_id)
         WHERE ta.teacher_id = ? AND ta.is_active = 1 AND se.status != 'WITHDRAWN'`
      )
      .get(teacherId) as { c: number };

    // Count marks ONLY for this teacher's assigned (session, class, subject)
    const marksStats = db
      .prepare(
        `SELECT
          COUNT(CASE WHEN m.status = 'DRAFT' THEN 1 END) AS draft_count,
          COUNT(CASE WHEN m.status = 'SUBMITTED' THEN 1 END) AS submitted_count,
          COUNT(CASE WHEN m.status = 'APPROVED' THEN 1 END) AS approved_count,
          COUNT(CASE WHEN m.status = 'PUBLISHED' THEN 1 END) AS published_count
         FROM marks m
         WHERE EXISTS (
           SELECT 1 FROM teacher_assignments ta
           WHERE ta.teacher_id = ?
             AND ta.is_active = 1
             AND ta.academic_session_id = m.academic_session_id
             AND ta.class_id = m.class_id
             AND ta.subject_id = m.subject_id
             AND (ta.section_id IS NULL OR ta.section_id = m.section_id)
         )`
      )
      .get(teacherId) as {
      draft_count: number;
      submitted_count: number;
      approved_count: number;
      published_count: number;
    };

    res.json({
      stats: {
        assignedClasses: distinctClasses.size,
        assignedSubjects: distinctSubjects.size,
        totalAssignments: assignments.length,
        enrolledStudents: studentCountRow.c,
        draftMarks: marksStats.draft_count,
        submittedMarks: marksStats.submitted_count,
        approvedMarks: marksStats.approved_count,
        publishedMarks: marksStats.published_count,
      },
      assignments,
    });
  } catch (err) {
    console.error('Teacher dashboard error:', err);
    res.status(500).json({ error: 'Failed to load teacher dashboard.' });
  }
});

teacherRouter.get('/assignments', (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(403).json({ error: 'Teacher profile not found.' });
    return;
  }
  try {
    const db = getDb();
    const assignments = db
      .prepare(
        `SELECT
          ta.id, ta.class_id, ta.section_id, ta.subject_id, ta.academic_session_id,
          c.name AS class_name, sec.name AS section_name,
          s.name AS subject_name, s.code AS subject_code,
          acs.name AS session_name, acs.is_current, acs.is_locked,
          (SELECT COUNT(*) FROM student_enrollments se
           WHERE se.academic_session_id = ta.academic_session_id
             AND se.class_id = ta.class_id
             AND (ta.section_id IS NULL OR ta.section_id = se.section_id)
             AND se.status != 'WITHDRAWN') AS student_count
         FROM teacher_assignments ta
         JOIN classes c ON c.id = ta.class_id
         LEFT JOIN sections sec ON sec.id = ta.section_id
         JOIN subjects s ON s.id = ta.subject_id
         JOIN academic_sessions acs ON acs.id = ta.academic_session_id
         WHERE ta.teacher_id = ? AND ta.is_active = 1 AND s.is_archived = 0
         ORDER BY acs.is_current DESC, c.numeric_order ASC, s.name ASC`
      )
      .all(teacherId);

    const examinations = db
      .prepare(
        `SELECT DISTINCT e.id, e.academic_session_id, e.exam_type, e.name, e.status, acs.name AS session_name
         FROM examinations e
         JOIN academic_sessions acs ON acs.id = e.academic_session_id
         JOIN teacher_assignments ta ON ta.academic_session_id = e.academic_session_id
         WHERE ta.teacher_id = ? AND ta.is_active = 1
         ORDER BY acs.is_current DESC, e.id DESC`
      )
      .all(teacherId);

    res.json({ assignments, examinations });
  } catch (err) {
    console.error('Teacher assignments error:', err);
    res.status(500).json({ error: 'Failed to load assigned classes and subjects.' });
  }
});

teacherRouter.get('/students', (req: AuthedRequest, res) => {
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
    const db = getDb();
    const taRows = db
      .prepare(
        `SELECT section_id FROM teacher_assignments
         WHERE teacher_id = ? AND class_id = ? AND academic_session_id = ? AND is_active = 1`
      )
      .all(teacherId, classId, academicSessionId) as Array<{ section_id: number | null }>;

    if (taRows.length === 0) {
      res.status(403).json({ error: 'You are not assigned to this class.' });
      return;
    }

    const coversAll = taRows.some((r) => r.section_id === null);
    const allowedSecIds = taRows.map((r) => r.section_id).filter((x): x is number => x !== null);

    let students: unknown[];
    if (coversAll) {
      students = db
        .prepare(
          `SELECT st.id, st.student_code, st.full_name, st.admission_number,
                  se.roll_number, c.name AS class_name, sec.name AS section_name, st.status,
                  CASE WHEN sp.id IS NOT NULL THEN 1 ELSE 0 END AS has_photo
           FROM student_enrollments se
           JOIN students st ON st.id = se.student_id
           JOIN classes c ON c.id = se.class_id
           LEFT JOIN sections sec ON sec.id = se.section_id
           LEFT JOIN student_photographs sp ON sp.student_id = st.id
           WHERE se.academic_session_id = ? AND se.class_id = ? AND se.status != 'WITHDRAWN'
           ORDER BY sec.name ASC, se.roll_number ASC, st.full_name ASC`
        )
        .all(academicSessionId, classId);
    } else {
      const ph = allowedSecIds.map(() => '?').join(',');
      students = db
        .prepare(
          `SELECT st.id, st.student_code, st.full_name, st.admission_number,
                  se.roll_number, c.name AS class_name, sec.name AS section_name, st.status,
                  CASE WHEN sp.id IS NOT NULL THEN 1 ELSE 0 END AS has_photo
           FROM student_enrollments se
           JOIN students st ON st.id = se.student_id
           JOIN classes c ON c.id = se.class_id
           LEFT JOIN sections sec ON sec.id = se.section_id
           LEFT JOIN student_photographs sp ON sp.student_id = st.id
           WHERE se.academic_session_id = ? AND se.class_id = ? AND se.section_id IN (${ph}) AND se.status != 'WITHDRAWN'
           ORDER BY sec.name ASC, se.roll_number ASC, st.full_name ASC`
        )
        .all(academicSessionId, classId, ...allowedSecIds);
    }

    res.json({ students });
  } catch (err) {
    console.error('Teacher students error:', err);
    res.status(500).json({ error: 'Failed to load students.' });
  }
});

teacherRouter.get('/marks', (req: AuthedRequest, res) => {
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
    const db = getDb();
    const exam = db
      .prepare(`SELECT id, academic_session_id, name, exam_type, status FROM examinations WHERE id = ?`)
      .get(examinationId) as
      | { id: number; academic_session_id: number; name: string; exam_type: string; status: string }
      | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Examination not found.' });
      return;
    }

    const check = assertTeacherAssigned(teacherId, exam.academic_session_id, classId, subjectId, sectionId);
    if (!check.assigned) {
      res.status(403).json({ error: 'Access denied: You are not assigned to this subject and class.' });
      return;
    }

    const subjCfg = (db
      .prepare(
        `SELECT es.max_marks, es.passing_marks, es.is_optional, s.name, s.code
         FROM examination_subjects es JOIN subjects s ON s.id = es.subject_id
         WHERE es.examination_id = ? AND es.class_id = ? AND es.subject_id = ?`
      )
      .get(examinationId, classId, subjectId) ||
      db
        .prepare(
          `SELECT cs.max_marks, cs.passing_marks, cs.is_optional, s.name, s.code
           FROM class_subjects cs JOIN subjects s ON s.id = cs.subject_id
           WHERE cs.class_id = ? AND cs.subject_id = ?`
        )
        .get(classId, subjectId) ||
      db
        .prepare(
          `SELECT default_max_marks AS max_marks, default_passing_marks AS passing_marks, is_optional, name, code
           FROM subjects WHERE id = ?`
        )
        .get(subjectId)) as
      | { max_marks: number; passing_marks: number; is_optional: number; name: string; code: string }
      | undefined;

    if (!subjCfg) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }

    let secFilter = '';
    const params: Array<number> = [examinationId, subjectId, exam.academic_session_id, classId];
    if (sectionId && Number.isInteger(sectionId)) {
      secFilter = 'AND se.section_id = ?';
      params.push(sectionId);
    } else if (check.restrictedSectionIds && check.restrictedSectionIds.length > 0) {
      secFilter = `AND se.section_id IN (${check.restrictedSectionIds.map(() => '?').join(',')})`;
      params.push(...check.restrictedSectionIds);
    }

    const rows = db
      .prepare(
        `SELECT
          se.student_id, se.roll_number, se.section_id, sec.name AS section_name,
          st.full_name, st.admission_number,
          m.id AS mark_id, m.max_marks, m.passing_marks, m.marks_obtained,
          m.is_absent, m.status, m.remarks, m.updated_at
         FROM student_enrollments se
         JOIN students st ON st.id = se.student_id
         LEFT JOIN sections sec ON sec.id = se.section_id
         LEFT JOIN marks m
           ON m.student_id = se.student_id
          AND m.examination_id = ?
          AND m.academic_session_id = se.academic_session_id
          AND m.subject_id = ?
         WHERE se.academic_session_id = ? AND se.class_id = ? AND se.status != 'WITHDRAWN' ${secFilter}
         ORDER BY sec.name ASC, se.roll_number ASC, st.full_name ASC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const grading = getGradingScales();
    res.json({
      exam,
      subjectConfig: subjCfg,
      rows: rows.map((r) => {
        const maxM = r.max_marks !== null && r.max_marks !== undefined ? Number(r.max_marks) : subjCfg.max_marks;
        const passM =
          r.passing_marks !== null && r.passing_marks !== undefined
            ? Number(r.passing_marks)
            : subjCfg.passing_marks;
        const hasMark = r.mark_id !== null && r.mark_id !== undefined;
        const obtained = hasMark ? Number(r.marks_obtained) : null;
        const pct = hasMark && obtained !== null ? calculateSubjectPercentage(r.is_absent ? 0 : obtained, maxM) : null;
        return {
          ...r,
          max_marks: maxM,
          passing_marks: passM,
          percentage: pct,
          grade: pct !== null ? (r.is_absent ? 'AB' : resolveGrade(pct, grading).grade) : null,
          status: hasMark ? r.status : 'NOT_ENTERED',
        };
      }),
    });
  } catch (err) {
    console.error('Teacher marks fetch error:', err);
    res.status(500).json({ error: 'Failed to load marks sheet.' });
  }
});

teacherRouter.post('/marks/save', (req: AuthedRequest, res) => {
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
  if (!Number.isInteger(examId) || !Number.isInteger(cid) || !Number.isInteger(subId) || !Array.isArray(entries)) {
    res.status(400).json({ error: 'Valid examination, class, subject, and entries are required.' });
    return;
  }

  try {
    const result = runTransaction((db) => {
      const exam = db
        .prepare(`SELECT id, academic_session_id, status FROM examinations WHERE id = ?`)
        .get(examId) as { id: number; academic_session_id: number; status: string } | undefined;
      if (!exam) throw new Error('VALIDATION:Examination not found.');

      const sess = db
        .prepare(`SELECT is_locked FROM academic_sessions WHERE id = ?`)
        .get(exam.academic_session_id) as { is_locked: number } | undefined;
      if (sess?.is_locked) {
        throw new Error('VALIDATION:This academic session is locked.');
      }

      const check = assertTeacherAssigned(teacherId, exam.academic_session_id, cid, subId);
      if (!check.assigned) {
        throw new Error('FORBIDDEN:You are not assigned to this subject and class.');
      }

      const subjCfg = (db
        .prepare(
          `SELECT max_marks, passing_marks, is_optional FROM examination_subjects
           WHERE examination_id = ? AND class_id = ? AND subject_id = ?`
        )
        .get(examId, cid, subId) ||
        db
          .prepare(`SELECT max_marks, passing_marks, is_optional FROM class_subjects WHERE class_id = ? AND subject_id = ?`)
          .get(cid, subId) ||
        db
          .prepare(`SELECT default_max_marks AS max_marks, default_passing_marks AS passing_marks, is_optional FROM subjects WHERE id = ?`)
          .get(subId)) as { max_marks: number; passing_marks: number; is_optional: number } | undefined;

      if (!subjCfg) throw new Error('VALIDATION:Subject configuration not found.');

      let effectiveMax = subjCfg.max_marks;
      if (maxMarks !== undefined && maxMarks !== null && String(maxMarks).trim() !== '') {
        const parsedMax = Number(maxMarks);
        if (!Number.isFinite(parsedMax) || parsedMax <= 0 || parsedMax > 100000) {
          throw new Error('VALIDATION:Maximum marks must be a positive number up to 100000.');
        }
        effectiveMax = roundPercentage(parsedMax);
      }

      // Inspect non-absent marks so any value uploaded by the teacher is accepted without a 0-100 cap
      let highestEntered = 0;
      for (const entry of entries) {
        if (Boolean(entry?.isAbsent)) continue;
        const rawVal = entry?.marksObtained;
        if (rawVal === null || rawVal === undefined || rawVal === '') continue;
        const marksVal = Number(rawVal);
        if (!Number.isFinite(marksVal) || marksVal < 0 || marksVal > 100000) {
          throw new Error('VALIDATION:Marks obtained must be 0 or greater (up to 100000).');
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
          throw new Error(`VALIDATION:Passing marks must be between 0 and ${effectiveMax}.`);
        }
        effectivePassing = roundPercentage(parsedPass);
      } else if (effectiveMax !== subjCfg.max_marks) {
        const ratio = subjCfg.max_marks > 0 ? subjCfg.passing_marks / subjCfg.max_marks : 0.33;
        effectivePassing = Math.min(effectiveMax, Math.round(effectiveMax * ratio));
      } else if (effectivePassing > effectiveMax) {
        effectivePassing = effectiveMax;
      }

      if (effectiveMax !== subjCfg.max_marks || effectivePassing !== subjCfg.passing_marks) {
        db.prepare(
          `INSERT INTO examination_subjects (examination_id, class_id, subject_id, max_marks, passing_marks, is_optional)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (examination_id, class_id, subject_id) DO UPDATE SET
             max_marks = excluded.max_marks,
             passing_marks = excluded.passing_marks`
        ).run(examId, cid, subId, effectiveMax, effectivePassing, subjCfg.is_optional ? 1 : 0);

        db.prepare(
          `UPDATE marks
           SET max_marks = ?, passing_marks = ?, updated_at = ?
           WHERE examination_id = ? AND academic_session_id = ? AND class_id = ? AND subject_id = ?
             AND status IN ('DRAFT', 'SUBMITTED')`
        ).run(
          effectiveMax,
          effectivePassing,
          new Date().toISOString(),
          examId,
          exam.academic_session_id,
          cid,
          subId
        );
      }

      const nowIso = new Date().toISOString();
      let count = 0;

      const upsert = db.prepare(
        `INSERT INTO marks (
          student_id, subject_id, examination_id, academic_session_id, class_id, section_id,
          max_marks, passing_marks, marks_obtained, is_absent, status,
          entered_by, submitted_at, remarks, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (student_id, subject_id, examination_id, academic_session_id) DO UPDATE SET
          max_marks = excluded.max_marks,
          passing_marks = excluded.passing_marks,
          marks_obtained = excluded.marks_obtained,
          is_absent = excluded.is_absent,
          status = excluded.status,
          entered_by = excluded.entered_by,
          submitted_at = COALESCE(excluded.submitted_at, marks.submitted_at),
          remarks = excluded.remarks,
          updated_at = excluded.updated_at`
      );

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
          throw new Error(`VALIDATION:Marks must be between 0 and ${effectiveMax}.`);
        }

        const enroll = db
          .prepare(
            `SELECT section_id FROM student_enrollments
             WHERE student_id = ? AND academic_session_id = ? AND class_id = ?`
          )
          .get(studentId, exam.academic_session_id, cid) as { section_id: number | null } | undefined;
        if (!enroll) {
          throw new Error('VALIDATION:One or more students are not enrolled in this class.');
        }

        if (
          check.restrictedSectionIds &&
          (enroll.section_id === null || !check.restrictedSectionIds.includes(enroll.section_id))
        ) {
          throw new Error('FORBIDDEN:You are not assigned to this student’s section.');
        }

        const existingMark = db
          .prepare(
            `SELECT status FROM marks
             WHERE student_id = ? AND subject_id = ? AND examination_id = ? AND academic_session_id = ?`
          )
          .get(studentId, subId, examId, exam.academic_session_id) as { status: string } | undefined;

        if (existingMark && (existingMark.status === 'APPROVED' || existingMark.status === 'PUBLISHED')) {
          continue; // Locked once approved or published; cannot be overwritten by teacher
        }

        upsert.run(
          studentId,
          subId,
          examId,
          exam.academic_session_id,
          cid,
          enroll.section_id,
          effectiveMax,
          effectivePassing,
          roundPercentage(marksVal),
          isAbsent ? 1 : 0,
          targetStatus,
          req.auth!.userId,
          targetStatus === 'SUBMITTED' ? nowIso : null,
          typeof entry.remarks === 'string' ? entry.remarks.trim().slice(0, 200) : '',
          nowIso
        );
        count += 1;
      }

      return { count, maxMarks: effectiveMax, passingMarks: effectivePassing };
    });

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: 'TEACHER',
      action: targetStatus === 'SUBMITTED' ? 'TEACHER_SUBMIT_MARKS' : 'TEACHER_SAVE_DRAFT',
      entityType: 'marks',
      entityId: `${examId}:${cid}:${subId}`,
      summary: `Teacher ${req.auth!.username} saved ${result.count} mark(s) (Max ${result.maxMarks}) as ${targetStatus}.`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      savedCount: result.count,
      status: targetStatus,
      maxMarks: result.maxMarks,
      passingMarks: result.passingMarks,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('FORBIDDEN:')) {
      res.status(403).json({ error: msg.slice(10) });
      return;
    }
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.slice(11) });
      return;
    }
    console.error('Teacher marks save error:', err);
    res.status(500).json({ error: 'Failed to save marks.' });
  }
});

teacherRouter.get('/profile', (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(404).json({ error: 'Teacher profile not found.' });
    return;
  }
  try {
    const db = getDb();
    const profile = db
      .prepare(
        `SELECT t.id, t.teacher_code, t.full_name, t.qualification, t.phone, t.email, t.address, t.status,
                CASE WHEN t.photo_filename IS NOT NULL THEN 1 ELSE 0 END AS has_photo,
                u.username, u.last_login_at
         FROM teachers t JOIN users u ON u.id = t.user_id
         WHERE t.id = ?`
      )
      .get(teacherId);
    res.json({ profile });
  } catch (err) {
    console.error('Teacher profile error:', err);
    res.status(500).json({ error: 'Failed to load profile.' });
  }
});

// Permitted personal fields only — teacher cannot modify role, username, status, or assignments!
teacherRouter.put('/profile', (req: AuthedRequest, res) => {
  const teacherId = req.auth!.teacherId;
  if (!teacherId) {
    res.status(404).json({ error: 'Teacher profile not found.' });
    return;
  }
  const { phone, email, address, qualification } = req.body ?? {};
  const cleanEmail = typeof email === 'string' ? email.trim() : '';
  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  try {
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE teachers SET phone = ?, email = ?, address = ?, qualification = ?, updated_at = ? WHERE id = ?`
    ).run(
      typeof phone === 'string' ? phone.trim().slice(0, 40) : '',
      cleanEmail,
      typeof address === 'string' ? address.trim().slice(0, 300) : '',
      typeof qualification === 'string' ? qualification.trim().slice(0, 120) : '',
      now,
      teacherId
    );
    db.prepare(`UPDATE users SET email = ?, updated_at = ? WHERE id = ?`).run(
      cleanEmail || null,
      now,
      req.auth!.userId
    );

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: 'TEACHER',
      action: 'UPDATE_OWN_PROFILE',
      entityType: 'teacher',
      entityId: teacherId,
      summary: `Teacher ${req.auth!.username} updated permitted contact details.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Teacher profile update error:', err);
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

// ===========================================================================
// STUDENT PORTAL ROUTER (Strict ownership + PUBLISHED results only)
// ===========================================================================
export const studentRouter = Router();
studentRouter.use(requireAuth, requireRole('STUDENT'));

studentRouter.get('/profile', (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId;
  if (!studentId) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }
  try {
    const db = getDb();
    const profile = db
      .prepare(
        `SELECT
          st.id, st.student_code, st.full_name, st.admission_number,
          st.current_roll_number, st.date_of_birth, st.gender,
          st.guardian_name, st.guardian_phone, st.address, st.status,
          c.name AS class_name, sec.name AS section_name,
          u.username, u.last_login_at,
          CASE WHEN sp.id IS NOT NULL THEN 1 ELSE 0 END AS has_photo
         FROM students st
         JOIN users u ON u.id = st.user_id
         LEFT JOIN classes c ON c.id = st.current_class_id
         LEFT JOIN sections sec ON sec.id = st.current_section_id
         LEFT JOIN student_photographs sp ON sp.student_id = st.id
         WHERE st.id = ?`
      )
      .get(studentId);

    const enrollments = db
      .prepare(
        `SELECT se.id, se.academic_session_id, acs.name AS session_name,
                c.name AS class_name, sec.name AS section_name,
                se.roll_number, se.status
         FROM student_enrollments se
         JOIN academic_sessions acs ON acs.id = se.academic_session_id
         JOIN classes c ON c.id = se.class_id
         LEFT JOIN sections sec ON sec.id = se.section_id
         WHERE se.student_id = ?
         ORDER BY se.id DESC`
      )
      .all(studentId);

    res.json({ profile, enrollments });
  } catch (err) {
    console.error('Student profile error:', err);
    res.status(500).json({ error: 'Failed to load student profile.' });
  }
});

studentRouter.get('/results', (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId;
  if (!studentId) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }
  try {
    const db = getDb();
    // Strictly own PUBLISHED results only!
    const results = db
      .prepare(
        `SELECT
          r.id, r.examination_id, r.academic_session_id, r.class_id,
          r.snapshot_roll_number AS roll_number,
          r.total_max_marks, r.total_obtained_marks, r.overall_percentage,
          r.final_grade, r.pass_fail_status, r.subject_count, r.merit_rank,
          r.published_at,
          e.name AS examination_name, e.exam_type,
          acs.name AS session_name,
          c.name AS class_name, sec.name AS section_name,
          (SELECT COUNT(*) FROM results r2
           WHERE r2.academic_session_id = r.academic_session_id
             AND r2.examination_id = r.examination_id
             AND r2.class_id = r.class_id
             AND r2.status = 'PUBLISHED') AS class_total_ranked
         FROM results r
         JOIN examinations e ON e.id = r.examination_id
         JOIN academic_sessions acs ON acs.id = r.academic_session_id
         JOIN classes c ON c.id = r.class_id
         LEFT JOIN sections sec ON sec.id = r.section_id
         WHERE r.student_id = ? AND r.status = 'PUBLISHED'
         ORDER BY acs.name DESC, r.published_at DESC, r.id DESC`
      )
      .all(studentId);

    res.json({ results });
  } catch (err) {
    console.error('Student results error:', err);
    res.status(500).json({ error: 'Failed to load published results.' });
  }
});

studentRouter.get('/report-card', (req: AuthedRequest, res) => {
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
    // Student ID is ALWAYS derived from req.auth.studentId and requires PUBLISHED status
    const card = buildReportCardPayload({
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
    console.error('Student report card error:', err);
    res.status(500).json({ error: 'Failed to load report card.' });
  }
});
