import { Router } from 'express';
import { getDb, logActivity, runTransaction } from '../db.ts';
import { csvEscape, getClientIp, requireAuth, requireRole } from '../security.ts';
import type { AuthedRequest } from '../security.ts';
import {
  assignMeritRanks,
  buildReportCardPayload,
  calculateSubjectPercentage,
  computeAndStoreClassResults,
  evaluateClassReadiness,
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
adminExamsRouter.get('/examinations', (req, res) => {
  try {
    const db = getDb();
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;
    const examType = typeof req.query.examType === 'string' ? req.query.examType.toUpperCase() : '';

    const conditions: string[] = [];
    const params: Array<string | number> = [];
    if (sessionId && Number.isInteger(sessionId)) {
      conditions.push(`e.academic_session_id = ?`);
      params.push(sessionId);
    }
    if (examType === 'HALF_YEARLY' || examType === 'SECOND_EXAM' || examType === 'ANNUAL') {
      conditions.push(`e.exam_type = ?`);
      params.push(examType);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const rows = db
      .prepare(
        `SELECT e.*, acs.name AS session_name,
                (SELECT COUNT(*) FROM marks m WHERE m.examination_id = e.id AND m.status = 'DRAFT') AS draft_count,
                (SELECT COUNT(*) FROM marks m WHERE m.examination_id = e.id AND m.status = 'SUBMITTED') AS submitted_count,
                (SELECT COUNT(*) FROM marks m WHERE m.examination_id = e.id AND m.status = 'APPROVED') AS approved_count,
                (SELECT COUNT(*) FROM marks m WHERE m.examination_id = e.id AND m.status = 'PUBLISHED') AS published_marks_count,
                (SELECT COUNT(*) FROM results r WHERE r.examination_id = e.id AND r.status = 'PUBLISHED') AS published_results_count
         FROM examinations e
         JOIN academic_sessions acs ON acs.id = e.academic_session_id
         ${whereClause}
         ORDER BY acs.is_current DESC, acs.name DESC, e.id DESC`
      )
      .all(...params);

    res.json({ examinations: rows });
  } catch (err) {
    console.error('Examinations fetch error:', err);
    res.status(500).json({ error: 'Failed to load examinations.' });
  }
});

adminExamsRouter.post('/examinations', (req: AuthedRequest, res) => {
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
    const examId = runTransaction((db) => {
      const info = db
        .prepare(
          `INSERT INTO examinations (academic_session_id, exam_type, name, description, status)
           VALUES (?, ?, ?, ?, 'OPEN')`
        )
        .run(sessId, type, cleanName.slice(0, 120), typeof description === 'string' ? description.trim().slice(0, 250) : '');
      const id = Number(info.lastInsertRowid);

      // Copy existing class_subjects configuration into examination_subjects as initial defaults
      const classSubjects = db
        .prepare(
          `SELECT cs.class_id, cs.subject_id, cs.max_marks, cs.passing_marks, cs.is_optional
           FROM class_subjects cs
           JOIN subjects s ON s.id = cs.subject_id
           WHERE s.is_archived = 0`
        )
        .all() as Array<{
        class_id: number;
        subject_id: number;
        max_marks: number;
        passing_marks: number;
        is_optional: number;
      }>;

      const ins = db.prepare(
        `INSERT OR IGNORE INTO examination_subjects (examination_id, class_id, subject_id, max_marks, passing_marks, is_optional)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const cs of classSubjects) {
        ins.run(id, cs.class_id, cs.subject_id, cs.max_marks, cs.passing_marks, cs.is_optional);
      }

      return id;
    });

    logActivity({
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
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'An examination with this name and type already exists in this session.' });
      return;
    }
    console.error('Exam create error:', err);
    res.status(500).json({ error: 'Failed to create examination.' });
  }
});

adminExamsRouter.get('/examinations/:examId/subjects', (req, res) => {
  const examId = Number(req.params.examId);
  const classId = Number(req.query.classId);
  if (!Number.isInteger(examId) || !Number.isInteger(classId)) {
    res.status(400).json({ error: 'Examination ID and Class ID are required.' });
    return;
  }
  try {
    const db = getDb();
    let rows = db
      .prepare(
        `SELECT es.id, es.subject_id, s.code, s.name, es.max_marks, es.passing_marks, es.is_optional
         FROM examination_subjects es
         JOIN subjects s ON s.id = es.subject_id
         WHERE es.examination_id = ? AND es.class_id = ?
         ORDER BY es.is_optional ASC, s.name ASC`
      )
      .all(examId, classId);

    if (rows.length === 0) {
      rows = db
        .prepare(
          `SELECT NULL AS id, cs.subject_id, s.code, s.name, cs.max_marks, cs.passing_marks, cs.is_optional
           FROM class_subjects cs
           JOIN subjects s ON s.id = cs.subject_id
           WHERE cs.class_id = ? AND s.is_archived = 0
           ORDER BY cs.is_optional ASC, s.name ASC`
        )
        .all(classId);
    }

    res.json({ subjects: rows });
  } catch (err) {
    console.error('Exam subjects error:', err);
    res.status(500).json({ error: 'Failed to load examination subjects.' });
  }
});

adminExamsRouter.put('/examinations/:examId/subjects', (req: AuthedRequest, res) => {
  const examId = Number(req.params.examId);
  const { classId, subjects } = req.body ?? {};
  const cid = Number(classId);
  if (!Number.isInteger(examId) || !Number.isInteger(cid) || !Array.isArray(subjects)) {
    res.status(400).json({ error: 'Valid examination, class, and subject list are required.' });
    return;
  }

  try {
    runTransaction((db) => {
      const keepIds = new Set<number>();
      const upsert = db.prepare(
        `INSERT INTO examination_subjects (examination_id, class_id, subject_id, max_marks, passing_marks, is_optional)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (examination_id, class_id, subject_id) DO UPDATE SET
           max_marks = excluded.max_marks,
           passing_marks = excluded.passing_marks,
           is_optional = excluded.is_optional`
      );

      for (const item of subjects) {
        const subId = Number(item.subjectId);
        const maxM = Number(item.maxMarks);
        const passM = Number(item.passingMarks);
        const opt = item.isOptional ? 1 : 0;
        if (!Number.isInteger(subId) || !Number.isFinite(maxM) || maxM <= 0 || !Number.isFinite(passM) || passM < 0 || passM > maxM) {
          throw new Error('VALIDATION:Invalid subject max/passing marks configuration.');
        }
        keepIds.add(subId);
        upsert.run(examId, cid, subId, maxM, passM, opt);
      }

      const existing = db
        .prepare(`SELECT subject_id FROM examination_subjects WHERE examination_id = ? AND class_id = ?`)
        .all(examId, cid) as Array<{ subject_id: number }>;

      for (const row of existing) {
        if (!keepIds.has(row.subject_id)) {
          const hasMarks = db
            .prepare(`SELECT 1 FROM marks WHERE examination_id = ? AND class_id = ? AND subject_id = ? LIMIT 1`)
            .get(examId, cid, row.subject_id);
          if (!hasMarks) {
            db.prepare(
              `DELETE FROM examination_subjects WHERE examination_id = ? AND class_id = ? AND subject_id = ?`
            ).run(examId, cid, row.subject_id);
          }
        }
      }
    });

    logActivity({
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
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.slice(11) });
      return;
    }
    console.error('Exam subjects update error:', err);
    res.status(500).json({ error: 'Failed to save examination subject configuration.' });
  }
});

// ---------------------------------------------------------------------------
// MARKS ENTRY, APPROVAL & QUEUE
// ---------------------------------------------------------------------------
adminExamsRouter.get('/marks', (req, res) => {
  const examinationId = Number(req.query.examinationId);
  const classId = Number(req.query.classId);
  const subjectId = Number(req.query.subjectId);
  const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;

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

    const subjCfg = (db
      .prepare(
        `SELECT es.max_marks, es.passing_marks, es.is_optional, s.name, s.code
         FROM examination_subjects es
         JOIN subjects s ON s.id = es.subject_id
         WHERE es.examination_id = ? AND es.class_id = ? AND es.subject_id = ?`
      )
      .get(examinationId, classId, subjectId) ||
      db
        .prepare(
          `SELECT cs.max_marks, cs.passing_marks, cs.is_optional, s.name, s.code
           FROM class_subjects cs
           JOIN subjects s ON s.id = cs.subject_id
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

    const rows = db
      .prepare(
        `SELECT
          se.student_id, se.roll_number, se.section_id,
          sec.name AS section_name,
          st.full_name, st.admission_number, st.student_code,
          m.id AS mark_id, m.max_marks, m.passing_marks, m.marks_obtained,
          m.is_absent, m.status, m.remarks, m.updated_at,
          eu.username AS entered_by_username,
          au.username AS approved_by_username
         FROM student_enrollments se
         JOIN students st ON st.id = se.student_id
         LEFT JOIN sections sec ON sec.id = se.section_id
         LEFT JOIN marks m
           ON m.student_id = se.student_id
          AND m.examination_id = ?
          AND m.academic_session_id = se.academic_session_id
          AND m.subject_id = ?
         LEFT JOIN users eu ON eu.id = m.entered_by
         LEFT JOIN users au ON au.id = m.approved_by
         WHERE se.academic_session_id = ? AND se.class_id = ? AND se.status != 'WITHDRAWN'
           ${sectionId && Number.isInteger(sectionId) ? 'AND se.section_id = ?' : ''}
         ORDER BY sec.name ASC, se.roll_number ASC, st.full_name ASC`
      )
      .all(
        ...(sectionId && Number.isInteger(sectionId)
          ? [examinationId, subjectId, exam.academic_session_id, classId, sectionId]
          : [examinationId, subjectId, exam.academic_session_id, classId])
      ) as Array<Record<string, unknown>>;

    const grading = getGradingScales();
    const sheet = rows.map((r) => {
      const maxM = r.max_marks !== null && r.max_marks !== undefined ? Number(r.max_marks) : subjCfg.max_marks;
      const passM =
        r.passing_marks !== null && r.passing_marks !== undefined
          ? Number(r.passing_marks)
          : subjCfg.passing_marks;
      const hasMark = r.mark_id !== null && r.mark_id !== undefined;
      const obtained = hasMark ? Number(r.marks_obtained) : null;
      const pct = hasMark && obtained !== null ? calculateSubjectPercentage(r.is_absent ? 0 : obtained, maxM) : null;
      const grade = pct !== null ? (r.is_absent ? 'AB' : resolveGrade(pct, grading).grade) : null;
      return {
        ...r,
        max_marks: maxM,
        passing_marks: passM,
        percentage: pct,
        grade,
        status: hasMark ? r.status : 'NOT_ENTERED',
      };
    });

    res.json({ exam, subjectConfig: subjCfg, rows: sheet });
  } catch (err) {
    console.error('Admin marks fetch error:', err);
    res.status(500).json({ error: 'Failed to load marks sheet.' });
  }
});

adminExamsRouter.get('/marks/pending-queue', (req, res) => {
  try {
    const db = getDb();
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;
    const rows = db
      .prepare(
        `SELECT
          m.academic_session_id, acs.name AS session_name,
          m.examination_id, e.name AS examination_name, e.exam_type,
          m.class_id, c.name AS class_name,
          m.subject_id, s.name AS subject_name, s.code AS subject_code,
          COUNT(CASE WHEN m.status = 'SUBMITTED' THEN 1 END) AS submitted_count,
          COUNT(CASE WHEN m.status = 'DRAFT' THEN 1 END) AS draft_count,
          COUNT(CASE WHEN m.status = 'APPROVED' THEN 1 END) AS approved_count,
          COUNT(CASE WHEN m.status = 'PUBLISHED' THEN 1 END) AS published_count,
          MAX(m.submitted_at) AS last_submitted_at
         FROM marks m
         JOIN academic_sessions acs ON acs.id = m.academic_session_id
         JOIN examinations e ON e.id = m.examination_id
         JOIN classes c ON c.id = m.class_id
         JOIN subjects s ON s.id = m.subject_id
         ${sessionId && Number.isInteger(sessionId) ? 'WHERE m.academic_session_id = ?' : ''}
         GROUP BY m.academic_session_id, m.examination_id, m.class_id, m.subject_id
         HAVING submitted_count > 0 OR draft_count > 0 OR approved_count > 0
         ORDER BY submitted_count DESC, last_submitted_at DESC`
      )
      .all(...(sessionId && Number.isInteger(sessionId) ? [sessionId] : []));
    res.json({ queue: rows });
  } catch (err) {
    console.error('Pending queue error:', err);
    res.status(500).json({ error: 'Failed to load approval queue.' });
  }
});

adminExamsRouter.post('/marks/save', (req: AuthedRequest, res) => {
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

  if (!Number.isInteger(examId) || !Number.isInteger(cid) || !Number.isInteger(subId) || !Array.isArray(entries)) {
    res.status(400).json({ error: 'Valid examination, class, subject, and entries array are required.' });
    return;
  }

  try {
    const savedCount = runTransaction((db) => {
      const exam = db
        .prepare(`SELECT id, academic_session_id FROM examinations WHERE id = ?`)
        .get(examId) as { id: number; academic_session_id: number } | undefined;
      if (!exam) throw new Error('VALIDATION:Examination not found.');

      const sess = db
        .prepare(`SELECT is_locked FROM academic_sessions WHERE id = ?`)
        .get(exam.academic_session_id) as { is_locked: number } | undefined;
      if (sess?.is_locked) {
        throw new Error('VALIDATION:This academic session is locked. Unlock it in settings to edit marks.');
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
           WHERE examination_id = ? AND academic_session_id = ? AND class_id = ? AND subject_id = ?`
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
      const upsert = db.prepare(
        `INSERT INTO marks (
          student_id, subject_id, examination_id, academic_session_id, class_id, section_id,
          max_marks, passing_marks, marks_obtained, is_absent, status,
          entered_by, submitted_at, approved_by, approved_at, remarks, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (student_id, subject_id, examination_id, academic_session_id) DO UPDATE SET
          max_marks = excluded.max_marks,
          passing_marks = excluded.passing_marks,
          marks_obtained = excluded.marks_obtained,
          is_absent = excluded.is_absent,
          status = excluded.status,
          entered_by = COALESCE(marks.entered_by, excluded.entered_by),
          submitted_at = COALESCE(excluded.submitted_at, marks.submitted_at),
          approved_by = CASE WHEN excluded.status = 'APPROVED' THEN excluded.approved_by ELSE NULL END,
          approved_at = CASE WHEN excluded.status = 'APPROVED' THEN excluded.approved_at ELSE NULL END,
          remarks = excluded.remarks,
          updated_at = excluded.updated_at`
      );

      let count = 0;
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
          throw new Error(
            `VALIDATION:Marks for student #${studentId} must be between 0 and ${effectiveMax}.`
          );
        }

        const enroll = db
          .prepare(
            `SELECT section_id FROM student_enrollments
             WHERE student_id = ? AND academic_session_id = ? AND class_id = ?`
          )
          .get(studentId, exam.academic_session_id, cid) as { section_id: number | null } | undefined;
        if (!enroll) {
          throw new Error(`VALIDATION:Student #${studentId} is not enrolled in this class for this session.`);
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
          status,
          req.auth!.userId,
          status === 'SUBMITTED' || status === 'APPROVED' ? nowIso : null,
          status === 'APPROVED' ? req.auth!.userId : null,
          status === 'APPROVED' ? nowIso : null,
          typeof entry.remarks === 'string' ? entry.remarks.trim().slice(0, 200) : '',
          nowIso
        );
        count += 1;
      }

      return { count, sessionId: exam.academic_session_id, maxMarks: effectiveMax, passingMarks: effectivePassing };
    });

    // If marks were approved, automatically refresh APPROVED merit rankings (without publishing)
    if (status === 'APPROVED') {
      try {
        computeAndStoreClassResults({
          academicSessionId: savedCount.sessionId,
          examinationId: examId,
          classId: cid,
          publish: false,
          actorUserId: req.auth!.userId,
        });
      } catch {
        // Incomplete subjects are excluded automatically; ignore non-publish error
      }
    }

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: `SAVE_MARKS_${status}`,
      entityType: 'marks',
      entityId: `${examId}:${cid}:${subId}`,
      summary: `Saved ${savedCount.count} mark record(s) (Max ${savedCount.maxMarks}) as ${status} (Exam #${examId}, Class #${cid}, Subject #${subId}).`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      savedCount: savedCount.count,
      status,
      maxMarks: savedCount.maxMarks,
      passingMarks: savedCount.passingMarks,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.slice(11) });
      return;
    }
    console.error('Admin marks save error:', err);
    res.status(500).json({ error: 'Failed to save marks.' });
  }
});

adminExamsRouter.post('/marks/approve', (req: AuthedRequest, res) => {
  const { examinationId, classId, subjectId, action } = req.body ?? {}; // action: 'APPROVE' | 'RETURN_DRAFT'
  const examId = Number(examinationId);
  const cid = Number(classId);
  const subId = subjectId ? Number(subjectId) : null;
  if (!Number.isInteger(examId) || !Number.isInteger(cid)) {
    res.status(400).json({ error: 'examinationId and classId are required.' });
    return;
  }

  try {
    const db = getDb();
    const exam = db
      .prepare(`SELECT academic_session_id FROM examinations WHERE id = ?`)
      .get(examId) as { academic_session_id: number } | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Examination not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    let changes = 0;

    if (action === 'RETURN_DRAFT') {
      const stmt = subId
        ? db.prepare(
            `UPDATE marks SET status = 'DRAFT', approved_by = NULL, approved_at = NULL, updated_at = ?
             WHERE examination_id = ? AND class_id = ? AND subject_id = ? AND status IN ('SUBMITTED', 'APPROVED')`
          )
        : db.prepare(
            `UPDATE marks SET status = 'DRAFT', approved_by = NULL, approved_at = NULL, updated_at = ?
             WHERE examination_id = ? AND class_id = ? AND status IN ('SUBMITTED', 'APPROVED')`
          );
      const info = subId ? stmt.run(nowIso, examId, cid, subId) : stmt.run(nowIso, examId, cid);
      changes = Number(info.changes);
    } else {
      const stmt = subId
        ? db.prepare(
            `UPDATE marks SET status = 'APPROVED', approved_by = ?, approved_at = ?, updated_at = ?
             WHERE examination_id = ? AND class_id = ? AND subject_id = ? AND status IN ('DRAFT', 'SUBMITTED')`
          )
        : db.prepare(
            `UPDATE marks SET status = 'APPROVED', approved_by = ?, approved_at = ?, updated_at = ?
             WHERE examination_id = ? AND class_id = ? AND status IN ('DRAFT', 'SUBMITTED')`
          );
      const info = subId
        ? stmt.run(req.auth!.userId, nowIso, nowIso, examId, cid, subId)
        : stmt.run(req.auth!.userId, nowIso, nowIso, examId, cid);
      changes = Number(info.changes);

      computeAndStoreClassResults({
        academicSessionId: exam.academic_session_id,
        examinationId: examId,
        classId: cid,
        publish: false,
        actorUserId: req.auth!.userId,
      });
    }

    logActivity({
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
    console.error('Approve marks error:', err);
    res.status(500).json({ error: 'Failed to update marks approval status.' });
  }
});

// ---------------------------------------------------------------------------
// RESULTS READINESS & PUBLISHING
// ---------------------------------------------------------------------------
adminExamsRouter.get('/results/readiness', (req, res) => {
  const examinationId = Number(req.query.examinationId);
  const classId = Number(req.query.classId);
  if (!Number.isInteger(examinationId) || !Number.isInteger(classId)) {
    res.status(400).json({ error: 'examinationId and classId are required.' });
    return;
  }
  try {
    const db = getDb();
    const exam = db
      .prepare(`SELECT academic_session_id FROM examinations WHERE id = ?`)
      .get(examinationId) as { academic_session_id: number } | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Examination not found.' });
      return;
    }
    const readiness = evaluateClassReadiness(exam.academic_session_id, examinationId, classId);
    res.json({ readiness });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to evaluate readiness.' });
  }
});

adminExamsRouter.post('/results/publish', (req: AuthedRequest, res) => {
  const { examinationId, classId } = req.body ?? {};
  const examId = Number(examinationId);
  const cid = Number(classId);
  if (!Number.isInteger(examId) || !Number.isInteger(cid)) {
    res.status(400).json({ error: 'examinationId and classId are required.' });
    return;
  }
  try {
    const db = getDb();
    const exam = db
      .prepare(`SELECT academic_session_id, name FROM examinations WHERE id = ?`)
      .get(examId) as { academic_session_id: number; name: string } | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Examination not found.' });
      return;
    }

    const result = computeAndStoreClassResults({
      academicSessionId: exam.academic_session_id,
      examinationId: examId,
      classId: cid,
      publish: true,
      actorUserId: req.auth!.userId,
    });

    logActivity({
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

adminExamsRouter.post('/results/unpublish', (req: AuthedRequest, res) => {
  const { examinationId, classId } = req.body ?? {};
  const examId = Number(examinationId);
  const cid = Number(classId);
  if (!Number.isInteger(examId) || !Number.isInteger(cid)) {
    res.status(400).json({ error: 'examinationId and classId are required.' });
    return;
  }
  try {
    runTransaction((db) => {
      const nowIso = new Date().toISOString();
      db.prepare(
        `UPDATE results SET status = 'APPROVED', updated_at = ?
         WHERE examination_id = ? AND class_id = ? AND status = 'PUBLISHED'`
      ).run(nowIso, examId, cid);
      db.prepare(
        `UPDATE marks SET status = 'APPROVED', updated_at = ?
         WHERE examination_id = ? AND class_id = ? AND status = 'PUBLISHED'`
      ).run(nowIso, examId, cid);
      db.prepare(
        `UPDATE merit_rankings SET is_published = 0
         WHERE examination_id = ? AND class_id = ?`
      ).run(examId, cid);
    });

    logActivity({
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
    console.error('Unpublish error:', err);
    res.status(500).json({ error: 'Failed to unpublish results.' });
  }
});

// ---------------------------------------------------------------------------
// CLASS-WISE MERIT RANKINGS (Only complete approved/published results)
// ---------------------------------------------------------------------------
adminExamsRouter.get('/merit-rankings', (req, res) => {
  const academicSessionId = Number(req.query.academicSessionId);
  const examinationId = Number(req.query.examinationId);
  const classId = Number(req.query.classId);

  if (!Number.isInteger(academicSessionId) || !Number.isInteger(examinationId) || !Number.isInteger(classId)) {
    res.status(400).json({ error: 'academicSessionId, examinationId, and classId are required.' });
    return;
  }

  try {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT
          mr.rank_position,
          mr.overall_percentage,
          mr.total_obtained_marks,
          mr.total_max_marks,
          mr.ranking_policy,
          mr.is_published,
          mr.calculated_at,
          st.id AS student_id,
          st.student_code,
          st.full_name,
          st.admission_number,
          r.snapshot_roll_number AS roll_number,
          r.final_grade,
          r.pass_fail_status,
          r.status AS result_status,
          r.subject_count,
          sec.name AS section_name
         FROM merit_rankings mr
         JOIN students st ON st.id = mr.student_id
         JOIN results r
           ON r.student_id = mr.student_id
          AND r.examination_id = mr.examination_id
          AND r.academic_session_id = mr.academic_session_id
         LEFT JOIN sections sec ON sec.id = r.section_id
         WHERE mr.academic_session_id = ? AND mr.examination_id = ? AND mr.class_id = ?
         ORDER BY mr.rank_position ASC, mr.total_obtained_marks DESC, st.full_name ASC`
      )
      .all(academicSessionId, examinationId, classId);

    const readiness = evaluateClassReadiness(academicSessionId, examinationId, classId);
    res.json({
      rankings: rows,
      rankingPolicy: getRankingPolicy(),
      excludedIncompleteCount: readiness.incompleteStudents.length,
      enrolledCount: readiness.enrolledStudentCount,
    });
  } catch (err) {
    console.error('Merit rankings error:', err);
    res.status(500).json({ error: 'Failed to load merit rankings.' });
  }
});

adminExamsRouter.post('/merit-rankings/recalculate', (req: AuthedRequest, res) => {
  const { academicSessionId, examinationId, classId } = req.body ?? {};
  const sessId = Number(academicSessionId);
  const examId = Number(examinationId);
  const cid = Number(classId);
  if (!Number.isInteger(sessId) || !Number.isInteger(examId) || !Number.isInteger(cid)) {
    res.status(400).json({ error: 'academicSessionId, examinationId, and classId are required.' });
    return;
  }
  try {
    const db = getDb();
    const alreadyPub = db
      .prepare(
        `SELECT COUNT(*) AS c FROM results
         WHERE academic_session_id = ? AND examination_id = ? AND class_id = ? AND status = 'PUBLISHED'`
      )
      .get(sessId, examId, cid) as { c: number };

    const result = computeAndStoreClassResults({
      academicSessionId: sessId,
      examinationId: examId,
      classId: cid,
      publish: alreadyPub.c > 0 && evaluateClassReadiness(sessId, examId, cid).canPublish,
      actorUserId: req.auth!.userId,
    });
    res.json({ ok: true, ...result });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Recalculation failed.' });
  }
});

adminExamsRouter.get('/merit-rankings/export/csv', (req, res) => {
  const academicSessionId = Number(req.query.academicSessionId);
  const examinationId = Number(req.query.examinationId);
  const classId = Number(req.query.classId);
  if (!Number.isInteger(academicSessionId) || !Number.isInteger(examinationId) || !Number.isInteger(classId)) {
    res.status(400).json({ error: 'academicSessionId, examinationId, and classId are required.' });
    return;
  }
  try {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT mr.rank_position, st.full_name, st.admission_number, sec.name AS section_name,
                r.snapshot_roll_number, mr.total_obtained_marks, mr.total_max_marks,
                mr.overall_percentage, r.final_grade, r.pass_fail_status, r.status
         FROM merit_rankings mr
         JOIN students st ON st.id = mr.student_id
         JOIN results r
           ON r.student_id = mr.student_id
          AND r.examination_id = mr.examination_id
          AND r.academic_session_id = mr.academic_session_id
         LEFT JOIN sections sec ON sec.id = r.section_id
         WHERE mr.academic_session_id = ? AND mr.examination_id = ? AND mr.class_id = ?
         ORDER BY mr.rank_position ASC, st.full_name ASC`
      )
      .all(academicSessionId, examinationId, classId) as Array<Record<string, unknown>>;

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
    console.error('Merit CSV error:', err);
    res.status(500).json({ error: 'Failed to export merit list CSV.' });
  }
});

// ---------------------------------------------------------------------------
// REPORT CARDS (Single & Batch)
// ---------------------------------------------------------------------------
adminExamsRouter.get('/report-cards/student', (req, res) => {
  const studentId = Number(req.query.studentId);
  const examinationId = Number(req.query.examinationId);
  const academicSessionId = Number(req.query.academicSessionId);

  if (!Number.isInteger(studentId) || !Number.isInteger(examinationId) || !Number.isInteger(academicSessionId)) {
    res.status(400).json({ error: 'studentId, examinationId, and academicSessionId are required.' });
    return;
  }

  try {
    const card = buildReportCardPayload({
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
    console.error('Report card error:', err);
    res.status(500).json({ error: 'Failed to generate report card.' });
  }
});

adminExamsRouter.get('/report-cards/class-batch', (req, res) => {
  const classId = Number(req.query.classId);
  const examinationId = Number(req.query.examinationId);
  const academicSessionId = Number(req.query.academicSessionId);

  if (!Number.isInteger(classId) || !Number.isInteger(examinationId) || !Number.isInteger(academicSessionId)) {
    res.status(400).json({ error: 'classId, examinationId, and academicSessionId are required.' });
    return;
  }

  try {
    const db = getDb();
    const studentRows = db
      .prepare(
        `SELECT student_id FROM results
         WHERE academic_session_id = ? AND examination_id = ? AND class_id = ?
         ORDER BY snapshot_roll_number ASC, student_id ASC`
      )
      .all(academicSessionId, examinationId, classId) as Array<{ student_id: number }>;

    const cards = studentRows
      .map((r) =>
        buildReportCardPayload({
          studentId: r.student_id,
          examinationId,
          academicSessionId,
          requirePublished: false,
        })
      )
      .filter(Boolean);

    res.json({ reportCards: cards });
  } catch (err) {
    console.error('Batch report cards error:', err);
    res.status(500).json({ error: 'Failed to load class report cards.' });
  }
});

// ---------------------------------------------------------------------------
// AUTOMATIC STUDENT PROMOTION & MERIT-BASED ROLL NUMBER REASSIGNMENT
// ---------------------------------------------------------------------------
adminExamsRouter.post('/promotions/preview', (req, res) => {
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

  if (!Number.isInteger(fromSess) || !Number.isInteger(toSess) || !Number.isInteger(toClass) || !Number.isInteger(examId) || fromClasses.length === 0) {
    res.status(400).json({
      error: 'Source session, target session, at least one source class, target class, and ranking examination are required.',
    });
    return;
  }
  if (fromSess === toSess) {
    res.status(400).json({
      error: 'Target academic session must be different from the source academic session to preserve historical records.',
    });
    return;
  }

  try {
    const db = getDb();
    const placeholders = fromClasses.map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT
          r.student_id,
          r.class_id AS from_class_id,
          c.name AS from_class_name,
          r.section_id AS from_section_id,
          sec.name AS from_section_name,
          r.snapshot_roll_number AS from_roll_number,
          r.total_obtained_marks,
          r.total_max_marks,
          r.overall_percentage,
          r.final_grade,
          r.pass_fail_status,
          r.status AS result_status,
          st.full_name,
          st.admission_number,
          st.status AS student_status,
          CASE WHEN existing_target.id IS NOT NULL THEN 1 ELSE 0 END AS already_in_target_session
         FROM results r
         JOIN students st ON st.id = r.student_id
         JOIN classes c ON c.id = r.class_id
         LEFT JOIN sections sec ON sec.id = r.section_id
         LEFT JOIN student_enrollments existing_target
           ON existing_target.student_id = r.student_id AND existing_target.academic_session_id = ?
         WHERE r.academic_session_id = ?
           AND r.examination_id = ?
           AND r.class_id IN (${placeholders})
           AND r.status IN ('APPROVED', 'PUBLISHED')
           AND st.status = 'ACTIVE'`
      )
      .all(toSess, fromSess, examId, ...fromClasses) as Array<{
      student_id: number;
      from_class_id: number;
      from_class_name: string;
      from_section_id: number | null;
      from_section_name: string | null;
      from_roll_number: number;
      total_obtained_marks: number;
      total_max_marks: number;
      overall_percentage: number;
      final_grade: string;
      pass_fail_status: 'PASS' | 'FAIL';
      result_status: string;
      full_name: string;
      admission_number: string;
      student_status: string;
      already_in_target_session: number;
    }>;

    // Determine starting roll offset if other students are already enrolled in target class/section/session
    const maxRollRow = (toSec !== null
      ? db
          .prepare(
            `SELECT MAX(roll_number) AS maxRoll FROM student_enrollments
             WHERE academic_session_id = ? AND class_id = ? AND section_id = ?`
          )
          .get(toSess, toClass, toSec)
      : db
          .prepare(
            `SELECT MAX(roll_number) AS maxRoll FROM student_enrollments
             WHERE academic_session_id = ? AND class_id = ? AND section_id IS NULL`
          )
          .get(toSess, toClass)) as { maxRoll: number | null };

    const existingOffset = maxRollRow?.maxRoll ?? 0;

    const eligibleRaw = rows.filter(
      (r) => !r.already_in_target_session && (includeFailed ? true : r.pass_fail_status === 'PASS')
    );

    const skippedAlreadyPromoted = rows.filter((r) => Boolean(r.already_in_target_session));
    const skippedFailed = includeFailed
      ? []
      : rows.filter((r) => !r.already_in_target_session && r.pass_fail_status === 'FAIL');

    // Deterministic tie-breaker for unique sequential roll numbers:
    // highest overall_percentage -> highest total_obtained_marks -> alphabetical name -> student_id
    const sortedForRoll = [...eligibleRaw].sort((a, b) => {
      if (b.overall_percentage !== a.overall_percentage) return b.overall_percentage - a.overall_percentage;
      if (b.total_obtained_marks !== a.total_obtained_marks) return b.total_obtained_marks - a.total_obtained_marks;
      const nameCmp = a.full_name.localeCompare(b.full_name);
      if (nameCmp !== 0) return nameCmp;
      return a.student_id - b.student_id;
    });

    const policy = getRankingPolicy();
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
    console.error('Promotion preview error:', err);
    res.status(500).json({ error: 'Failed to generate promotion preview.' });
  }
});

adminExamsRouter.post('/promotions/execute', (req: AuthedRequest, res) => {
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

  if (!Number.isInteger(fromSess) || !Number.isInteger(toSess) || !Number.isInteger(toClass) || !Number.isInteger(examId) || fromClasses.length === 0) {
    res.status(400).json({ error: 'Incomplete promotion parameters.' });
    return;
  }
  if (fromSess === toSess) {
    res.status(400).json({ error: 'Source and target academic sessions must be different.' });
    return;
  }

  try {
    const promotedCount = runTransaction((db) => {
      if (toSec !== null) {
        const secOk = db
          .prepare(`SELECT 1 FROM sections WHERE id = ? AND class_id = ?`)
          .get(toSec, toClass);
        if (!secOk) throw new Error('VALIDATION:Target section does not belong to target class.');
      }

      const placeholders = fromClasses.map(() => '?').join(',');
      const rows = db
        .prepare(
          `SELECT
            r.student_id, r.class_id AS from_class_id, r.section_id AS from_section_id,
            r.snapshot_roll_number AS from_roll_number, r.total_obtained_marks,
            r.overall_percentage, r.pass_fail_status, st.full_name
           FROM results r
           JOIN students st ON st.id = r.student_id
           LEFT JOIN student_enrollments existing_target
             ON existing_target.student_id = r.student_id AND existing_target.academic_session_id = ?
           WHERE r.academic_session_id = ?
             AND r.examination_id = ?
             AND r.class_id IN (${placeholders})
             AND r.status IN ('APPROVED', 'PUBLISHED')
             AND st.status = 'ACTIVE'
             AND existing_target.id IS NULL`
        )
        .all(toSess, fromSess, examId, ...fromClasses) as Array<{
        student_id: number;
        from_class_id: number;
        from_section_id: number | null;
        from_roll_number: number;
        total_obtained_marks: number;
        overall_percentage: number;
        pass_fail_status: 'PASS' | 'FAIL';
        full_name: string;
      }>;

      const eligible = includeFailed ? rows : rows.filter((r) => r.pass_fail_status === 'PASS');
      if (eligible.length === 0) {
        throw new Error('VALIDATION:No eligible students found to promote.');
      }

      const maxRollRow = (toSec !== null
        ? db
            .prepare(
              `SELECT MAX(roll_number) AS maxRoll FROM student_enrollments
               WHERE academic_session_id = ? AND class_id = ? AND section_id = ?`
            )
            .get(toSess, toClass, toSec)
        : db
            .prepare(
              `SELECT MAX(roll_number) AS maxRoll FROM student_enrollments
               WHERE academic_session_id = ? AND class_id = ? AND section_id IS NULL`
            )
            .get(toSess, toClass)) as { maxRoll: number | null };

      const offset = maxRollRow?.maxRoll ?? 0;

      const sorted = [...eligible].sort((a, b) => {
        if (b.overall_percentage !== a.overall_percentage) return b.overall_percentage - a.overall_percentage;
        if (b.total_obtained_marks !== a.total_obtained_marks) return b.total_obtained_marks - a.total_obtained_marks;
        const cmp = a.full_name.localeCompare(b.full_name);
        if (cmp !== 0) return cmp;
        return a.student_id - b.student_id;
      });

      const ranked = assignMeritRanks(
        sorted.map((r) => ({ ...r, overallPercentage: r.overall_percentage })),
        getRankingPolicy()
      );

      const nowIso = new Date().toISOString();
      const insertEnroll = db.prepare(
        `INSERT INTO student_enrollments (
          student_id, academic_session_id, class_id, section_id, roll_number, status
        ) VALUES (?, ?, ?, ?, ?, 'ENROLLED')`
      );
      const markOldPromoted = db.prepare(
        `UPDATE student_enrollments SET status = 'PROMOTED'
         WHERE student_id = ? AND academic_session_id = ?`
      );
      const updateStudentCurrent = db.prepare(
        `UPDATE students
         SET current_class_id = ?, current_section_id = ?, current_roll_number = ?, updated_at = ?
         WHERE id = ?`
      );
      const insertHistory = db.prepare(
        `INSERT INTO promotion_history (
          student_id, from_session_id, to_session_id,
          from_class_id, from_section_id, from_roll_number,
          to_class_id, to_section_id, to_roll_number,
          source_examination_id, overall_percentage, merit_rank, promoted_by, promoted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (let i = 0; i < ranked.length; i++) {
        const item = ranked[i];
        const newRoll = offset + i + 1;

        // Create NEW enrollment row for target session — historical session enrollment remains completely untouched!
        insertEnroll.run(item.student_id, toSess, toClass, toSec, newRoll);
        markOldPromoted.run(item.student_id, fromSess);
        updateStudentCurrent.run(toClass, toSec, newRoll, nowIso, item.student_id);
        insertHistory.run(
          item.student_id,
          fromSess,
          toSess,
          item.from_class_id,
          item.from_section_id,
          item.from_roll_number,
          toClass,
          toSec,
          newRoll,
          examId,
          item.overall_percentage,
          item.rank,
          req.auth!.userId,
          nowIso
        );
      }

      return ranked.length;
    });

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'PROMOTE_STUDENTS',
      entityType: 'promotion',
      entityId: `${fromSess}->${toSess}:${toClass}`,
      summary: `Promoted ${promotedCount} student(s) to class #${toClass} (session #${toSess}) with merit-based roll numbers.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, promotedCount });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.slice(11) });
      return;
    }
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'Duplicate roll number or enrollment detected in target class/session.' });
      return;
    }
    console.error('Promotion execute error:', err);
    res.status(500).json({ error: 'Failed to execute student promotion.' });
  }
});

adminExamsRouter.get('/promotions/history', (_req, res) => {
  try {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT
          ph.*,
          st.full_name, st.admission_number,
          fs.name AS from_session_name, ts.name AS to_session_name,
          fc.name AS from_class_name, tc.name AS to_class_name,
          fsec.name AS from_section_name, tsec.name AS to_section_name,
          e.name AS examination_name,
          u.username AS promoted_by_username
         FROM promotion_history ph
         JOIN students st ON st.id = ph.student_id
         JOIN academic_sessions fs ON fs.id = ph.from_session_id
         JOIN academic_sessions ts ON ts.id = ph.to_session_id
         JOIN classes fc ON fc.id = ph.from_class_id
         JOIN classes tc ON tc.id = ph.to_class_id
         LEFT JOIN sections fsec ON fsec.id = ph.from_section_id
         LEFT JOIN sections tsec ON tsec.id = ph.to_section_id
         JOIN examinations e ON e.id = ph.source_examination_id
         LEFT JOIN users u ON u.id = ph.promoted_by
         ORDER BY ph.id DESC
         LIMIT 200`
      )
      .all();
    res.json({ history: rows });
  } catch (err) {
    console.error('Promotion history error:', err);
    res.status(500).json({ error: 'Failed to load promotion history.' });
  }
});

// ---------------------------------------------------------------------------
// SETTINGS, PRINCIPAL SIGNATURE, SCHOOL LOGO, GRADING SCALE, LOGS & BACKUP
// ---------------------------------------------------------------------------
adminExamsRouter.get('/settings', (_req, res) => {
  try {
    const db = getDb();
    const rows = db.prepare(`SELECT key, value FROM school_settings`).all() as Array<{
      key: string;
      value: string;
    }>;
    const settings: Record<string, string> = {};
    for (const r of rows) settings[r.key] = r.value;

    const sig = db
      .prepare(
        `SELECT id, label, mime_type, file_size, uploaded_at
         FROM principal_signature
         WHERE is_active = 1
         ORDER BY id DESC LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;

    const gradingScale = getGradingScales();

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
    console.error('Settings fetch error:', err);
    res.status(500).json({ error: 'Failed to load settings.' });
  }
});

adminExamsRouter.put('/settings', (req: AuthedRequest, res) => {
  const { schoolSubtitle, schoolAddress, schoolPhone, schoolEmail, rankingPolicy, principalTitle } =
    req.body ?? {};
  try {
    runTransaction((db) => {
      const upsert = db.prepare(
        `INSERT INTO school_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      );
      const now = new Date().toISOString();
      // Keep BERMA spelling canonical
      upsert.run('school_name', 'BERMA', now);
      if (schoolSubtitle !== undefined) upsert.run('school_subtitle', String(schoolSubtitle).trim().slice(0, 160), now);
      if (schoolAddress !== undefined) upsert.run('school_address', String(schoolAddress).trim().slice(0, 250), now);
      if (schoolPhone !== undefined) upsert.run('school_phone', String(schoolPhone).trim().slice(0, 40), now);
      if (schoolEmail !== undefined) upsert.run('school_email', String(schoolEmail).trim().slice(0, 120), now);
      if (rankingPolicy === 'COMPETITION' || rankingPolicy === 'DENSE') {
        upsert.run('ranking_policy', rankingPolicy, now);
      }
      if (principalTitle !== undefined && String(principalTitle).trim()) {
        upsert.run('principal_title', String(principalTitle).trim().slice(0, 60), now);
      }
    });

    logActivity({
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
    console.error('Settings update error:', err);
    res.status(500).json({ error: 'Failed to save settings.' });
  }
});

adminExamsRouter.put('/grading-scales', (req: AuthedRequest, res) => {
  const { scales } = req.body ?? {};
  if (!Array.isArray(scales) || scales.length === 0) {
    res.status(400).json({ error: 'At least one grading rule is required.' });
    return;
  }
  try {
    runTransaction((db) => {
      db.prepare(`DELETE FROM grading_scales`).run();
      const ins = db.prepare(
        `INSERT INTO grading_scales (grade, min_percentage, max_percentage, remark, is_passing, sort_order)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      scales.forEach((s, idx) => {
        const grade = String(s.grade || '').trim().slice(0, 10);
        const minP = Number(s.minPercentage);
        const maxP = Number(s.maxPercentage);
        if (!grade || !Number.isFinite(minP) || !Number.isFinite(maxP) || minP < 0 || maxP > 100 || minP > maxP) {
          throw new Error('VALIDATION:Each grade requires a valid label and percentage range (0–100).');
        }
        ins.run(
          grade,
          minP,
          maxP,
          String(s.remark || '').trim().slice(0, 60),
          s.isPassing ? 1 : 0,
          idx + 1
        );
      });
    });

    logActivity({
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
    console.error('Grading scale error:', err);
    res.status(500).json({ error: 'Failed to update grading scale.' });
  }
});

adminExamsRouter.post('/principal-signature', (req: AuthedRequest, res) => {
  const { signatureDataUrl, label } = req.body ?? {};
  if (typeof signatureDataUrl !== 'string' || !signatureDataUrl.trim()) {
    res.status(400).json({ error: 'Signature image is required.' });
    return;
  }

  let saved: { filename: string; mimeType: string; fileSize: number };
  try {
    saved = saveBase64Image('signatures', signatureDataUrl.trim());
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid signature image.' });
    return;
  }

  try {
    const db = getDb();
    const oldRows = db
      .prepare(`SELECT storage_filename FROM principal_signature WHERE is_active = 1`)
      .all() as Array<{ storage_filename: string }>;

    runTransaction((tx) => {
      tx.prepare(`UPDATE principal_signature SET is_active = 0 WHERE is_active = 1`).run();
      tx.prepare(
        `INSERT INTO principal_signature (label, storage_filename, mime_type, file_size, uploaded_by, uploaded_at, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 1)`
      ).run(
        typeof label === 'string' && label.trim() ? label.trim().slice(0, 60) : 'Principal',
        saved.filename,
        saved.mimeType,
        saved.fileSize,
        req.auth!.userId,
        new Date().toISOString()
      );
    });

    for (const old of oldRows) {
      deleteMediaFile('signatures', old.storage_filename);
    }

    logActivity({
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
    deleteMediaFile('signatures', saved.filename);
    console.error('Signature upload error:', err);
    res.status(500).json({ error: 'Failed to save Principal signature.' });
  }
});

adminExamsRouter.delete('/principal-signature', (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const oldRows = db
      .prepare(`SELECT storage_filename FROM principal_signature WHERE is_active = 1`)
      .all() as Array<{ storage_filename: string }>;
    db.prepare(`UPDATE principal_signature SET is_active = 0 WHERE is_active = 1`).run();
    for (const old of oldRows) {
      deleteMediaFile('signatures', old.storage_filename);
    }

    logActivity({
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
    console.error('Signature delete error:', err);
    res.status(500).json({ error: 'Failed to remove Principal signature.' });
  }
});

adminExamsRouter.post('/school-logo', (req: AuthedRequest, res) => {
  const { logoDataUrl } = req.body ?? {};
  if (typeof logoDataUrl !== 'string' || !logoDataUrl.trim()) {
    res.status(400).json({ error: 'Logo image is required.' });
    return;
  }
  let saved: { filename: string; mimeType: string; fileSize: number };
  try {
    saved = saveBase64Image('branding', logoDataUrl.trim());
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid logo image.' });
    return;
  }
  try {
    const db = getDb();
    const prev = db
      .prepare(`SELECT value FROM school_settings WHERE key = 'school_logo_filename'`)
      .get() as { value: string } | undefined;
    const now = new Date().toISOString();
    const upsert = db.prepare(
      `INSERT INTO school_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );
    upsert.run('school_logo_filename', saved.filename, now);
    upsert.run('school_logo_mime', saved.mimeType, now);
    if (prev?.value) deleteMediaFile('branding', prev.value);

    logActivity({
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
    deleteMediaFile('branding', saved.filename);
    console.error('Logo upload error:', err);
    res.status(500).json({ error: 'Failed to save school logo.' });
  }
});

adminExamsRouter.delete('/school-logo', (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const prev = db
      .prepare(`SELECT value FROM school_settings WHERE key = 'school_logo_filename'`)
      .get() as { value: string } | undefined;
    const now = new Date().toISOString();
    db.prepare(`UPDATE school_settings SET value = '', updated_at = ? WHERE key IN ('school_logo_filename', 'school_logo_mime')`).run(now);
    if (prev?.value) deleteMediaFile('branding', prev.value);
    res.json({ ok: true });
  } catch (err) {
    console.error('Logo remove error:', err);
    res.status(500).json({ error: 'Failed to remove custom school logo.' });
  }
});

adminExamsRouter.get('/activity-logs', (req, res) => {
  try {
    const db = getDb();
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const role = typeof req.query.role === 'string' ? req.query.role.trim().toUpperCase() : '';
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 10), 500);

    const conditions: string[] = [];
    const params: Array<string | number> = [];
    if (search) {
      conditions.push(`(LOWER(summary) LIKE ? OR LOWER(actor_username) LIKE ? OR LOWER(action) LIKE ?)`);
      const p = `%${search}%`;
      params.push(p, p, p);
    }
    if (role && ['SUPER_ADMIN', 'TEACHER', 'STUDENT', 'ANONYMOUS', 'SYSTEM'].includes(role)) {
      conditions.push(`actor_role = ?`);
      params.push(role);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const logs = db
      .prepare(
        `SELECT id, actor_username, actor_role, action, entity_type, entity_id, summary, ip_address, created_at
         FROM activity_logs
         ${whereClause}
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(...params, limit);
    res.json({ logs });
  } catch (err) {
    console.error('Activity logs error:', err);
    res.status(500).json({ error: 'Failed to load activity logs.' });
  }
});

// Safe JSON backup export (excludes password hashes & active session tokens!)
adminExamsRouter.get('/backup', (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const payload = {
      exportedAt: new Date().toISOString(),
      system: 'BERMA School Management System',
      exportedBy: req.auth!.username,
      tables: {
        school_settings: db.prepare(`SELECT * FROM school_settings`).all(),
        grading_scales: db.prepare(`SELECT * FROM grading_scales`).all(),
        academic_sessions: db.prepare(`SELECT * FROM academic_sessions`).all(),
        classes: db.prepare(`SELECT * FROM classes`).all(),
        sections: db.prepare(`SELECT * FROM sections`).all(),
        subjects: db.prepare(`SELECT * FROM subjects`).all(),
        class_subjects: db.prepare(`SELECT * FROM class_subjects`).all(),
        students: db
          .prepare(
            `SELECT st.*, u.username, u.is_active AS account_active
             FROM students st JOIN users u ON u.id = st.user_id`
          )
          .all(),
        student_enrollments: db.prepare(`SELECT * FROM student_enrollments`).all(),
        teachers: db
          .prepare(
            `SELECT t.id, t.teacher_code, t.full_name, t.qualification, t.phone, t.email, t.address, t.status, u.username
             FROM teachers t JOIN users u ON u.id = t.user_id`
          )
          .all(),
        teacher_assignments: db.prepare(`SELECT * FROM teacher_assignments`).all(),
        examinations: db.prepare(`SELECT * FROM examinations`).all(),
        examination_subjects: db.prepare(`SELECT * FROM examination_subjects`).all(),
        marks: db.prepare(`SELECT * FROM marks`).all(),
        results: db.prepare(`SELECT * FROM results`).all(),
        merit_rankings: db.prepare(`SELECT * FROM merit_rankings`).all(),
        promotion_history: db.prepare(`SELECT * FROM promotion_history`).all(),
      },
    };

    logActivity({
      actorUserId: req.auth!.userId,
      actorUsername: req.auth!.username,
      actorRole: req.auth!.role,
      action: 'EXPORT_BACKUP',
      entityType: 'system',
      summary: 'Exported sanitized database JSON backup (credentials excluded).',
      ipAddress: getClientIp(req),
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="berma-backup-${dateTag}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    console.error('Backup export error:', err);
    res.status(500).json({ error: 'Failed to export backup.' });
  }
});
