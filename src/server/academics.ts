import { getDb, runTransaction } from './db.ts';

export interface GradeRule {
  id: number;
  grade: string;
  min_percentage: number;
  max_percentage: number;
  remark: string;
  is_passing: number;
  sort_order: number;
}

export function roundPercentage(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateSubjectPercentage(marksObtained: number, maxMarks: number): number {
  if (maxMarks <= 0) return 0;
  return roundPercentage((marksObtained / maxMarks) * 100);
}

export function getGradingScales(): GradeRule[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, grade, min_percentage, max_percentage, remark, is_passing, sort_order
       FROM grading_scales
       ORDER BY min_percentage DESC, sort_order ASC`
    )
    .all() as unknown as GradeRule[];
}

export function resolveGrade(percentage: number, rules: GradeRule[]): { grade: string; remark: string; isPassing: boolean } {
  const pct = roundPercentage(percentage);
  for (const r of rules) {
    if (pct >= r.min_percentage && pct <= r.max_percentage + 0.009) {
      return { grade: r.grade, remark: r.remark, isPassing: Boolean(r.is_passing) };
    }
  }
  if (rules.length > 0) {
    if (pct > rules[0].max_percentage) {
      return { grade: rules[0].grade, remark: rules[0].remark, isPassing: Boolean(rules[0].is_passing) };
    }
    const last = rules[rules.length - 1];
    return { grade: last.grade, remark: last.remark, isPassing: Boolean(last.is_passing) };
  }
  return { grade: pct >= 33 ? 'P' : 'F', remark: '', isPassing: pct >= 33 };
}

export function getRankingPolicy(): 'COMPETITION' | 'DENSE' {
  const db = getDb();
  const row = db
    .prepare(`SELECT value FROM school_settings WHERE key = 'ranking_policy'`)
    .get() as { value: string } | undefined;
  return row?.value === 'DENSE' ? 'DENSE' : 'COMPETITION';
}

export function assignMeritRanks<T extends { overallPercentage: number }>(
  items: T[],
  policy: 'COMPETITION' | 'DENSE'
): Array<T & { rank: number }> {
  const sorted = [...items].sort((a, b) => b.overallPercentage - a.overallPercentage);
  let lastPct: number | null = null;
  let lastRank = 0;

  return sorted.map((item, idx) => {
    const rounded = roundPercentage(item.overallPercentage);
    let rank: number;
    if (lastPct !== null && rounded === lastPct) {
      rank = lastRank;
    } else if (policy === 'DENSE') {
      rank = lastRank + 1;
    } else {
      // Standard competition ranking (1, 2, 2, 4)
      rank = idx + 1;
    }
    lastPct = rounded;
    lastRank = rank;
    return { ...item, rank };
  });
}

export interface ClassPublishReadiness {
  classId: number;
  className: string;
  examinationId: number;
  academicSessionId: number;
  requiredSubjectIds: number[];
  requiredSubjectCount: number;
  enrolledStudentCount: number;
  completeApprovedStudentCount: number;
  incompleteStudents: Array<{
    studentId: number;
    fullName: string;
    rollNumber: number;
    missingSubjects: string[];
    unapprovedSubjects: Array<{ subjectName: string; status: string }>;
  }>;
  canPublish: boolean;
  publishedCount: number;
}

/**
 * Evaluates whether a class has complete, APPROVED (or PUBLISHED) marks for all configured mandatory subjects.
 */
export function evaluateClassReadiness(
  academicSessionId: number,
  examinationId: number,
  classId: number
): ClassPublishReadiness {
  const db = getDb();

  const classRow = db
    .prepare(`SELECT id, name FROM classes WHERE id = ?`)
    .get(classId) as { id: number; name: string } | undefined;

  if (!classRow) {
    throw new Error('Class not found.');
  }

  // Required subjects come from examination_subjects; fallback to class_subjects if none explicitly overridden for exam
  let examSubjects = db
    .prepare(
      `SELECT es.subject_id, s.name AS subject_name, es.max_marks, es.passing_marks, es.is_optional
       FROM examination_subjects es
       JOIN subjects s ON s.id = es.subject_id
       WHERE es.examination_id = ? AND es.class_id = ?
       ORDER BY s.name ASC`
    )
    .all(examinationId, classId) as Array<{
    subject_id: number;
    subject_name: string;
    max_marks: number;
    passing_marks: number;
    is_optional: number;
  }>;

  if (examSubjects.length === 0) {
    examSubjects = db
      .prepare(
        `SELECT cs.subject_id, s.name AS subject_name, cs.max_marks, cs.passing_marks, cs.is_optional
         FROM class_subjects cs
         JOIN subjects s ON s.id = cs.subject_id
         WHERE cs.class_id = ? AND s.is_archived = 0
         ORDER BY s.name ASC`
      )
      .all(classId) as Array<{
      subject_id: number;
      subject_name: string;
      max_marks: number;
      passing_marks: number;
      is_optional: number;
    }>;
  }

  const mandatorySubjects = examSubjects.filter((s) => !s.is_optional);

  // Students enrolled in this session + class (preserving historical roster)
  const enrolled = db
    .prepare(
      `SELECT se.student_id, se.roll_number, se.section_id, st.full_name, st.status AS student_status
       FROM student_enrollments se
       JOIN students st ON st.id = se.student_id
       WHERE se.academic_session_id = ? AND se.class_id = ? AND se.status != 'WITHDRAWN'
       ORDER BY se.roll_number ASC, st.full_name ASC`
    )
    .all(academicSessionId, classId) as Array<{
    student_id: number;
    roll_number: number;
    section_id: number | null;
    full_name: string;
    student_status: string;
  }>;

  const marksRows = db
    .prepare(
      `SELECT student_id, subject_id, status
       FROM marks
       WHERE academic_session_id = ? AND examination_id = ? AND class_id = ?`
    )
    .all(academicSessionId, examinationId, classId) as Array<{
    student_id: number;
    subject_id: number;
    status: string;
  }>;

  const markStatusMap = new Map<string, string>();
  for (const m of marksRows) {
    markStatusMap.set(`${m.student_id}:${m.subject_id}`, m.status);
  }

  const incompleteStudents: ClassPublishReadiness['incompleteStudents'] = [];
  let completeApprovedCount = 0;

  for (const st of enrolled) {
    const missingSubjects: string[] = [];
    const unapprovedSubjects: Array<{ subjectName: string; status: string }> = [];

    for (const subj of mandatorySubjects) {
      const status = markStatusMap.get(`${st.student_id}:${subj.subject_id}`);
      if (!status) {
        missingSubjects.push(subj.subject_name);
      } else if (status !== 'APPROVED' && status !== 'PUBLISHED') {
        unapprovedSubjects.push({ subjectName: subj.subject_name, status });
      }
    }

    // Also check optional subjects if marks were entered — any entered optional mark must be approved before publishing
    for (const subj of examSubjects.filter((s) => s.is_optional)) {
      const status = markStatusMap.get(`${st.student_id}:${subj.subject_id}`);
      if (status && status !== 'APPROVED' && status !== 'PUBLISHED') {
        unapprovedSubjects.push({ subjectName: subj.subject_name, status });
      }
    }

    if (missingSubjects.length > 0 || unapprovedSubjects.length > 0) {
      incompleteStudents.push({
        studentId: st.student_id,
        fullName: st.full_name,
        rollNumber: st.roll_number,
        missingSubjects,
        unapprovedSubjects,
      });
    } else if (mandatorySubjects.length > 0) {
      completeApprovedCount += 1;
    }
  }

  const publishedRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM results
       WHERE academic_session_id = ? AND examination_id = ? AND class_id = ? AND status = 'PUBLISHED'`
    )
    .get(academicSessionId, examinationId, classId) as { cnt: number };

  const canPublish =
    enrolled.length > 0 && mandatorySubjects.length > 0 && incompleteStudents.length === 0;

  return {
    classId: classRow.id,
    className: classRow.name,
    examinationId,
    academicSessionId,
    requiredSubjectIds: mandatorySubjects.map((s) => s.subject_id),
    requiredSubjectCount: mandatorySubjects.length,
    enrolledStudentCount: enrolled.length,
    completeApprovedStudentCount: completeApprovedCount,
    incompleteStudents,
    canPublish,
    publishedCount: publishedRow.cnt,
  };
}

/**
 * Recomputes official approved/published results and class-wise merit rankings for a class & examination.
 * Strictly excludes incomplete or unapproved students.
 */
export function computeAndStoreClassResults(params: {
  academicSessionId: number;
  examinationId: number;
  classId: number;
  publish: boolean;
  actorUserId: number;
}): { processedCount: number; published: boolean } {
  const { academicSessionId, examinationId, classId, publish, actorUserId } = params;
  const readiness = evaluateClassReadiness(academicSessionId, examinationId, classId);

  if (publish && !readiness.canPublish) {
    if (readiness.enrolledStudentCount === 0) {
      throw new Error('Cannot publish results: No students are enrolled in this class for the selected session.');
    }
    if (readiness.requiredSubjectCount === 0) {
      throw new Error('Cannot publish results: No subjects are configured for this class and examination.');
    }
    throw new Error(
      `Cannot publish incomplete or unapproved results. ${readiness.incompleteStudents.length} student(s) have missing or unapproved subject marks.`
    );
  }

  const gradingRules = getGradingScales();
  const policy = getRankingPolicy();

  return runTransaction((db) => {
    const enrolled = db
      .prepare(
        `SELECT se.student_id, se.roll_number, se.section_id, st.full_name
         FROM student_enrollments se
         JOIN students st ON st.id = se.student_id
         WHERE se.academic_session_id = ? AND se.class_id = ? AND se.status != 'WITHDRAWN'`
      )
      .all(academicSessionId, classId) as Array<{
      student_id: number;
      roll_number: number;
      section_id: number | null;
      full_name: string;
    }>;

    const incompleteSet = new Set(readiness.incompleteStudents.map((s) => s.studentId));
    const eligibleStudents = enrolled.filter((st) => !incompleteSet.has(st.student_id));

    const preparedResults: Array<{
      studentId: number;
      sectionId: number | null;
      rollNumber: number;
      totalMax: number;
      totalObtained: number;
      overallPercentage: number;
      finalGrade: string;
      passFailStatus: 'PASS' | 'FAIL';
      subjectCount: number;
    }> = [];

    for (const st of eligibleStudents) {
      const studentMarks = db
        .prepare(
          `SELECT m.subject_id, m.max_marks, m.passing_marks, m.marks_obtained, m.is_absent, m.status,
                  COALESCE(es.is_optional, cs.is_optional, s.is_optional) AS is_optional
           FROM marks m
           JOIN subjects s ON s.id = m.subject_id
           LEFT JOIN examination_subjects es
             ON es.examination_id = m.examination_id AND es.class_id = m.class_id AND es.subject_id = m.subject_id
           LEFT JOIN class_subjects cs
             ON cs.class_id = m.class_id AND cs.subject_id = m.subject_id
           WHERE m.academic_session_id = ? AND m.examination_id = ? AND m.class_id = ? AND m.student_id = ?
             AND m.status IN ('APPROVED', 'PUBLISHED')`
        )
        .all(academicSessionId, examinationId, classId, st.student_id) as Array<{
        subject_id: number;
        max_marks: number;
        passing_marks: number;
        marks_obtained: number;
        is_absent: number;
        status: string;
        is_optional: number;
      }>;

      if (studentMarks.length === 0) continue;

      let totalMax = 0;
      let totalObtained = 0;
      let failedMandatory = false;

      for (const m of studentMarks) {
        totalMax += m.max_marks;
        totalObtained += m.is_absent ? 0 : m.marks_obtained;
        if (!m.is_optional && (m.is_absent || m.marks_obtained < m.passing_marks)) {
          failedMandatory = true;
        }
      }

      const overallPercentage = totalMax > 0 ? roundPercentage((totalObtained / totalMax) * 100) : 0;
      const gradeInfo = resolveGrade(overallPercentage, gradingRules);
      const passFailStatus: 'PASS' | 'FAIL' = !failedMandatory && gradeInfo.isPassing ? 'PASS' : 'FAIL';

      preparedResults.push({
        studentId: st.student_id,
        sectionId: st.section_id,
        rollNumber: st.roll_number,
        totalMax: roundPercentage(totalMax),
        totalObtained: roundPercentage(totalObtained),
        overallPercentage,
        finalGrade: gradeInfo.grade,
        passFailStatus,
        subjectCount: studentMarks.length,
      });
    }

    const ranked = assignMeritRanks(preparedResults, policy);
    const nowIso = new Date().toISOString();

    // Clear stale rankings for this class & exam before rewriting
    db.prepare(
      `DELETE FROM merit_rankings
       WHERE academic_session_id = ? AND examination_id = ? AND class_id = ?`
    ).run(academicSessionId, examinationId, classId);

    const upsertResult = db.prepare(
      `INSERT INTO results (
        student_id, examination_id, academic_session_id, class_id, section_id,
        snapshot_roll_number, total_max_marks, total_obtained_marks, overall_percentage,
        final_grade, pass_fail_status, subject_count, merit_rank, status,
        published_by, published_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (student_id, examination_id, academic_session_id) DO UPDATE SET
        class_id = excluded.class_id,
        section_id = excluded.section_id,
        snapshot_roll_number = excluded.snapshot_roll_number,
        total_max_marks = excluded.total_max_marks,
        total_obtained_marks = excluded.total_obtained_marks,
        overall_percentage = excluded.overall_percentage,
        final_grade = excluded.final_grade,
        pass_fail_status = excluded.pass_fail_status,
        subject_count = excluded.subject_count,
        merit_rank = excluded.merit_rank,
        status = CASE WHEN excluded.status = 'PUBLISHED' THEN 'PUBLISHED' ELSE results.status END,
        published_by = CASE WHEN excluded.status = 'PUBLISHED' THEN excluded.published_by ELSE results.published_by END,
        published_at = CASE WHEN excluded.status = 'PUBLISHED' THEN excluded.published_at ELSE results.published_at END,
        updated_at = excluded.updated_at`
    );

    const insertRanking = db.prepare(
      `INSERT INTO merit_rankings (
        academic_session_id, examination_id, class_id, student_id,
        overall_percentage, total_obtained_marks, total_max_marks,
        rank_position, ranking_policy, is_published, calculated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const item of ranked) {
      upsertResult.run(
        item.studentId,
        examinationId,
        academicSessionId,
        classId,
        item.sectionId,
        item.rollNumber,
        item.totalMax,
        item.totalObtained,
        item.overallPercentage,
        item.finalGrade,
        item.passFailStatus,
        item.subjectCount,
        item.rank,
        publish ? 'PUBLISHED' : 'APPROVED',
        publish ? actorUserId : null,
        publish ? nowIso : null,
        nowIso
      );

      insertRanking.run(
        academicSessionId,
        examinationId,
        classId,
        item.studentId,
        item.overallPercentage,
        item.totalObtained,
        item.totalMax,
        item.rank,
        policy,
        publish ? 1 : 0,
        nowIso
      );
    }

    if (publish) {
      db.prepare(
        `UPDATE marks
         SET status = 'PUBLISHED', updated_at = ?
         WHERE academic_session_id = ? AND examination_id = ? AND class_id = ? AND status = 'APPROVED'`
      ).run(nowIso, academicSessionId, examinationId, classId);

      // Update examination status to PUBLISHED if at least one class result is published
      db.prepare(
        `UPDATE examinations SET status = 'PUBLISHED', published_at = COALESCE(published_at, ?)
         WHERE id = ?`
      ).run(nowIso, examinationId);
    }

    return { processedCount: ranked.length, published: publish };
  });
}

export function buildReportCardPayload(params: {
  studentId: number;
  examinationId: number;
  academicSessionId: number;
  requirePublished: boolean;
}) {
  const db = getDb();
  const { studentId, examinationId, academicSessionId, requirePublished } = params;

  const resultRow = db
    .prepare(
      `SELECT
        r.*,
        c.name AS class_name,
        sec.name AS section_name,
        e.name AS examination_name,
        e.exam_type,
        acs.name AS academic_session_name,
        st.student_code,
        st.full_name,
        st.admission_number,
        st.date_of_birth,
        st.gender,
        st.guardian_name,
        st.guardian_phone,
        st.address,
        CASE WHEN sp.id IS NOT NULL THEN 1 ELSE 0 END AS has_photo
       FROM results r
       JOIN students st ON st.id = r.student_id
       JOIN classes c ON c.id = r.class_id
       LEFT JOIN sections sec ON sec.id = r.section_id
       JOIN examinations e ON e.id = r.examination_id
       JOIN academic_sessions acs ON acs.id = r.academic_session_id
       LEFT JOIN student_photographs sp ON sp.student_id = st.id
       WHERE r.student_id = ? AND r.examination_id = ? AND r.academic_session_id = ?`
    )
    .get(studentId, examinationId, academicSessionId) as Record<string, unknown> | undefined;

  if (!resultRow) {
    return null;
  }

  if (requirePublished && resultRow.status !== 'PUBLISHED') {
    return null;
  }

  const allowedStatuses = requirePublished ? `('PUBLISHED')` : `('APPROVED', 'PUBLISHED')`;
  const subjectMarks = db
    .prepare(
      `SELECT
        m.subject_id,
        s.code AS subject_code,
        s.name AS subject_name,
        m.max_marks,
        m.passing_marks,
        m.marks_obtained,
        m.is_absent,
        m.remarks,
        COALESCE(es.is_optional, cs.is_optional, s.is_optional) AS is_optional
       FROM marks m
       JOIN subjects s ON s.id = m.subject_id
       LEFT JOIN examination_subjects es
         ON es.examination_id = m.examination_id AND es.class_id = m.class_id AND es.subject_id = m.subject_id
       LEFT JOIN class_subjects cs
         ON cs.class_id = m.class_id AND cs.subject_id = m.subject_id
       WHERE m.student_id = ? AND m.examination_id = ? AND m.academic_session_id = ?
         AND m.status IN ${allowedStatuses}
       ORDER BY is_optional ASC, s.name ASC`
    )
    .all(studentId, examinationId, academicSessionId) as Array<{
    subject_id: number;
    subject_code: string;
    subject_name: string;
    max_marks: number;
    passing_marks: number;
    marks_obtained: number;
    is_absent: number;
    remarks: string;
    is_optional: number;
  }>;

  const gradingRules = getGradingScales();
  const subjects = subjectMarks.map((m) => {
    const effectiveMarks = m.is_absent ? 0 : m.marks_obtained;
    const subjectPercentage = calculateSubjectPercentage(effectiveMarks, m.max_marks);
    const gradeInfo = resolveGrade(subjectPercentage, gradingRules);
    const passed = !m.is_absent && effectiveMarks >= m.passing_marks;
    return {
      subjectId: m.subject_id,
      subjectCode: m.subject_code,
      subjectName: m.subject_name,
      maxMarks: m.max_marks,
      passingMarks: m.passing_marks,
      marksObtained: effectiveMarks,
      isAbsent: Boolean(m.is_absent),
      isOptional: Boolean(m.is_optional),
      percentage: subjectPercentage,
      grade: m.is_absent ? 'AB' : gradeInfo.grade,
      remark: m.is_absent ? 'Absent' : gradeInfo.remark,
      status: m.is_absent ? 'ABSENT' : passed ? 'PASS' : 'FAIL',
    };
  });

  const classTotalRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM results
       WHERE academic_session_id = ? AND examination_id = ? AND class_id = ?`
    )
    .get(academicSessionId, examinationId, resultRow.class_id as number) as { cnt: number };

  const settingsRows = db
    .prepare(`SELECT key, value FROM school_settings`)
    .all() as Array<{ key: string; value: string }>;
  const settings: Record<string, string> = {};
  for (const r of settingsRows) settings[r.key] = r.value;

  const sigRow = db
    .prepare(`SELECT id, label, uploaded_at FROM principal_signature WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
    .get() as { id: number; label: string; uploaded_at: string } | undefined;

  return {
    school: {
      name: settings.school_name || 'BERMA',
      subtitle: settings.school_subtitle || '',
      address: settings.school_address || '',
      phone: settings.school_phone || '',
      email: settings.school_email || '',
      hasCustomLogo: Boolean(settings.school_logo_filename),
      principalTitle: sigRow?.label || settings.principal_title || 'Principal',
      hasPrincipalSignature: Boolean(sigRow),
    },
    examination: {
      id: resultRow.examination_id,
      name: resultRow.examination_name,
      examType: resultRow.exam_type,
      academicSessionId: resultRow.academic_session_id,
      academicSessionName: resultRow.academic_session_name,
      status: resultRow.status,
      publishedAt: resultRow.published_at,
    },
    student: {
      id: resultRow.student_id,
      studentCode: resultRow.student_code,
      fullName: resultRow.full_name,
      admissionNumber: resultRow.admission_number,
      classId: resultRow.class_id,
      className: resultRow.class_name,
      sectionName: resultRow.section_name || null,
      rollNumber: resultRow.snapshot_roll_number,
      dateOfBirth: resultRow.date_of_birth,
      gender: resultRow.gender,
      guardianName: resultRow.guardian_name,
      guardianPhone: resultRow.guardian_phone,
      address: resultRow.address,
      hasPhoto: Boolean(resultRow.has_photo),
    },
    subjects,
    summary: {
      totalMaxMarks: resultRow.total_max_marks,
      totalObtainedMarks: resultRow.total_obtained_marks,
      overallPercentage: resultRow.overall_percentage,
      finalGrade: resultRow.final_grade,
      passFailStatus: resultRow.pass_fail_status,
      meritRank: resultRow.merit_rank,
      classTotalRanked: classTotalRow.cnt,
      subjectCount: resultRow.subject_count,
    },
    gradingScale: gradingRules.map((g) => ({
      grade: g.grade,
      minPercentage: g.min_percentage,
      maxPercentage: g.max_percentage,
      remark: g.remark,
      isPassing: Boolean(g.is_passing),
    })),
  };
}
