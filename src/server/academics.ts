import { fetchAllRows, getSupabase, SupabaseQueryError } from './supabase.ts';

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

export async function getGradingScales(): Promise<GradeRule[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('grading_scales')
    .select('id, grade, min_percentage, max_percentage, remark, is_passing, sort_order')
    .order('min_percentage', { ascending: false })
    .order('sort_order', { ascending: true });
  if (error) throw new SupabaseQueryError(error.message, error.code);
  return (data ?? []) as GradeRule[];
}

export function resolveGrade(
  percentage: number,
  rules: GradeRule[]
): { grade: string; remark: string; isPassing: boolean } {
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

export async function getRankingPolicy(): Promise<'COMPETITION' | 'DENSE'> {
  const sb = getSupabase();
  const { data } = await sb
    .from('school_settings')
    .select('value')
    .eq('key', 'ranking_policy')
    .maybeSingle();
  return data?.value === 'DENSE' ? 'DENSE' : 'COMPETITION';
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

export async function getExamSubjectsConfig(
  examinationId: number,
  classId: number
): Promise<
  Array<{
    subject_id: number;
    subject_name: string;
    subject_code: string;
    max_marks: number;
    passing_marks: number;
    is_optional: number;
  }>
> {
  const sb = getSupabase();
  const subjects = await fetchAllRows<{
    id: number;
    name: string;
    code: string;
    is_archived: number;
  }>((from, to) => sb.from('subjects').select('id, name, code, is_archived').range(from, to));
  const subjectById = new Map(subjects.map((s) => [Number(s.id), s]));

  const { data: examSubRows, error: esErr } = await sb
    .from('examination_subjects')
    .select('subject_id, max_marks, passing_marks, is_optional')
    .eq('examination_id', examinationId)
    .eq('class_id', classId);
  if (esErr) throw new SupabaseQueryError(esErr.message, esErr.code);

  if (examSubRows && examSubRows.length > 0) {
    return examSubRows
      .map((es) => {
        const sub = subjectById.get(Number(es.subject_id));
        if (!sub) return null;
        return {
          subject_id: Number(es.subject_id),
          subject_name: sub.name,
          subject_code: sub.code,
          max_marks: Number(es.max_marks),
          passing_marks: Number(es.passing_marks),
          is_optional: Number(es.is_optional),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.subject_name.localeCompare(b.subject_name));
  }

  const { data: classSubRows, error: csErr } = await sb
    .from('class_subjects')
    .select('subject_id, max_marks, passing_marks, is_optional')
    .eq('class_id', classId);
  if (csErr) throw new SupabaseQueryError(csErr.message, csErr.code);

  return (classSubRows ?? [])
    .map((cs) => {
      const sub = subjectById.get(Number(cs.subject_id));
      if (!sub || sub.is_archived) return null;
      return {
        subject_id: Number(cs.subject_id),
        subject_name: sub.name,
        subject_code: sub.code,
        max_marks: Number(cs.max_marks),
        passing_marks: Number(cs.passing_marks),
        is_optional: Number(cs.is_optional),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.subject_name.localeCompare(b.subject_name));
}

export async function evaluateClassReadiness(
  academicSessionId: number,
  examinationId: number,
  classId: number
): Promise<ClassPublishReadiness> {
  const sb = getSupabase();

  const { data: classRow, error: cErr } = await sb
    .from('classes')
    .select('id, name')
    .eq('id', classId)
    .maybeSingle();

  if (cErr) throw new SupabaseQueryError(cErr.message, cErr.code);
  if (!classRow) {
    throw new Error('Class not found.');
  }

  const examSubjects = await getExamSubjectsConfig(examinationId, classId);
  const mandatorySubjects = examSubjects.filter((s) => !s.is_optional);

  const enrollments = await fetchAllRows<{
    student_id: number;
    roll_number: number;
    section_id: number | null;
  }>((from, to) =>
    sb
      .from('student_enrollments')
      .select('student_id, roll_number, section_id')
      .eq('academic_session_id', academicSessionId)
      .eq('class_id', classId)
      .neq('status', 'WITHDRAWN')
      .range(from, to)
  );

  const studentIds = enrollments.map((e) => Number(e.student_id));
  const studentMap = new Map<number, { full_name: string; status: string }>();
  if (studentIds.length > 0) {
    const stRows = await fetchAllRows<{ id: number; full_name: string; status: string }>((from, to) =>
      sb.from('students').select('id, full_name, status').in('id', studentIds).range(from, to)
    );
    for (const s of stRows) {
      studentMap.set(Number(s.id), { full_name: String(s.full_name), status: String(s.status) });
    }
  }

  const enrolled = enrollments
    .map((e) => {
      const st = studentMap.get(Number(e.student_id));
      return {
        student_id: Number(e.student_id),
        roll_number: Number(e.roll_number),
        section_id: e.section_id ? Number(e.section_id) : null,
        full_name: st?.full_name || '',
        student_status: st?.status || 'ACTIVE',
      };
    })
    .sort((a, b) => a.roll_number - b.roll_number || a.full_name.localeCompare(b.full_name));

  const marksRows = await fetchAllRows<{ student_id: number; subject_id: number; status: string }>(
    (from, to) =>
      sb
        .from('marks')
        .select('student_id, subject_id, status')
        .eq('academic_session_id', academicSessionId)
        .eq('examination_id', examinationId)
        .eq('class_id', classId)
        .range(from, to)
  );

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

  const { count: publishedCount } = await sb
    .from('results')
    .select('*', { count: 'exact', head: true })
    .eq('academic_session_id', academicSessionId)
    .eq('examination_id', examinationId)
    .eq('class_id', classId)
    .eq('status', 'PUBLISHED');

  const canPublish =
    enrolled.length > 0 && mandatorySubjects.length > 0 && incompleteStudents.length === 0;

  return {
    classId: Number(classRow.id),
    className: String(classRow.name),
    examinationId,
    academicSessionId,
    requiredSubjectIds: mandatorySubjects.map((s) => s.subject_id),
    requiredSubjectCount: mandatorySubjects.length,
    enrolledStudentCount: enrolled.length,
    completeApprovedStudentCount: completeApprovedCount,
    incompleteStudents,
    canPublish,
    publishedCount: publishedCount ?? 0,
  };
}

export async function computeAndStoreClassResults(params: {
  academicSessionId: number;
  examinationId: number;
  classId: number;
  publish: boolean;
  actorUserId: number;
}): Promise<{ processedCount: number; published: boolean }> {
  const { academicSessionId, examinationId, classId, publish, actorUserId } = params;
  const sb = getSupabase();
  const readiness = await evaluateClassReadiness(academicSessionId, examinationId, classId);

  if (publish && !readiness.canPublish) {
    if (readiness.enrolledStudentCount === 0) {
      throw new Error(
        'Cannot publish results: No students are enrolled in this class for the selected session.'
      );
    }
    if (readiness.requiredSubjectCount === 0) {
      throw new Error(
        'Cannot publish results: No subjects are configured for this class and examination.'
      );
    }
    throw new Error(
      `Cannot publish incomplete or unapproved results. ${readiness.incompleteStudents.length} student(s) have missing or unapproved subject marks.`
    );
  }

  const [gradingRules, policy] = await Promise.all([getGradingScales(), getRankingPolicy()]);

  const enrollments = await fetchAllRows<{
    student_id: number;
    roll_number: number;
    section_id: number | null;
  }>((from, to) =>
    sb
      .from('student_enrollments')
      .select('student_id, roll_number, section_id')
      .eq('academic_session_id', academicSessionId)
      .eq('class_id', classId)
      .neq('status', 'WITHDRAWN')
      .range(from, to)
  );

  const incompleteSet = new Set(readiness.incompleteStudents.map((s) => s.studentId));
  const eligibleStudents = enrollments.filter((st) => !incompleteSet.has(Number(st.student_id)));

  // Preload optional flags & marks for all eligible students in one batch
  const [subjects, examSubRows, classSubRows, allMarks] = await Promise.all([
    fetchAllRows<{ id: number; is_optional: number }>((from, to) =>
      sb.from('subjects').select('id, is_optional').range(from, to)
    ),
    fetchAllRows<{ subject_id: number; is_optional: number }>((from, to) =>
      sb
        .from('examination_subjects')
        .select('subject_id, is_optional')
        .eq('examination_id', examinationId)
        .eq('class_id', classId)
        .range(from, to)
    ),
    fetchAllRows<{ subject_id: number; is_optional: number }>((from, to) =>
      sb
        .from('class_subjects')
        .select('subject_id, is_optional')
        .eq('class_id', classId)
        .range(from, to)
    ),
    fetchAllRows<{
      student_id: number;
      subject_id: number;
      max_marks: number;
      passing_marks: number;
      marks_obtained: number;
      is_absent: number;
      status: string;
    }>((from, to) =>
      sb
        .from('marks')
        .select('student_id, subject_id, max_marks, passing_marks, marks_obtained, is_absent, status')
        .eq('academic_session_id', academicSessionId)
        .eq('examination_id', examinationId)
        .eq('class_id', classId)
        .in('status', ['APPROVED', 'PUBLISHED'])
        .range(from, to)
    ),
  ]);

  const subOptMap = new Map(subjects.map((s) => [Number(s.id), Number(s.is_optional)]));
  const classOptMap = new Map(classSubRows.map((s) => [Number(s.subject_id), Number(s.is_optional)]));
  const examOptMap = new Map(examSubRows.map((s) => [Number(s.subject_id), Number(s.is_optional)]));

  const marksByStudent = new Map<number, typeof allMarks>();
  for (const m of allMarks) {
    const sid = Number(m.student_id);
    const list = marksByStudent.get(sid) ?? [];
    list.push(m);
    marksByStudent.set(sid, list);
  }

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
    const sid = Number(st.student_id);
    const studentMarks = marksByStudent.get(sid) ?? [];
    if (studentMarks.length === 0) continue;

    let totalMax = 0;
    let totalObtained = 0;
    let failedMandatory = false;

    for (const m of studentMarks) {
      const subId = Number(m.subject_id);
      const isOptional = Boolean(
        examOptMap.get(subId) ?? classOptMap.get(subId) ?? subOptMap.get(subId) ?? 0
      );
      totalMax += Number(m.max_marks);
      totalObtained += m.is_absent ? 0 : Number(m.marks_obtained);
      if (!isOptional && (m.is_absent || Number(m.marks_obtained) < Number(m.passing_marks))) {
        failedMandatory = true;
      }
    }

    const overallPercentage = totalMax > 0 ? roundPercentage((totalObtained / totalMax) * 100) : 0;
    const gradeInfo = resolveGrade(overallPercentage, gradingRules);
    const passFailStatus: 'PASS' | 'FAIL' = !failedMandatory && gradeInfo.isPassing ? 'PASS' : 'FAIL';

    preparedResults.push({
      studentId: sid,
      sectionId: st.section_id ? Number(st.section_id) : null,
      rollNumber: Number(st.roll_number),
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
  await sb
    .from('merit_rankings')
    .delete()
    .eq('academic_session_id', academicSessionId)
    .eq('examination_id', examinationId)
    .eq('class_id', classId);

  // Fetch existing results so non-publish runs preserve existing PUBLISHED status/timestamps
  const existingResRows = await fetchAllRows<{
    student_id: number;
    status: string;
    published_by: number | null;
    published_at: string | null;
  }>((from, to) =>
    sb
      .from('results')
      .select('student_id, status, published_by, published_at')
      .eq('academic_session_id', academicSessionId)
      .eq('examination_id', examinationId)
      .range(from, to)
  );
  const existingResMap = new Map(existingResRows.map((r) => [Number(r.student_id), r]));

  if (ranked.length > 0) {
    const resultUpserts = ranked.map((item) => {
      const prev = existingResMap.get(item.studentId);
      const keepPublished = publish || prev?.status === 'PUBLISHED';
      return {
        student_id: item.studentId,
        examination_id: examinationId,
        academic_session_id: academicSessionId,
        class_id: classId,
        section_id: item.sectionId,
        snapshot_roll_number: item.rollNumber,
        total_max_marks: item.totalMax,
        total_obtained_marks: item.totalObtained,
        overall_percentage: item.overallPercentage,
        final_grade: item.finalGrade,
        pass_fail_status: item.passFailStatus,
        subject_count: item.subjectCount,
        merit_rank: item.rank,
        status: keepPublished ? 'PUBLISHED' : 'APPROVED',
        published_by: publish ? actorUserId : (prev?.published_by ?? null),
        published_at: publish ? nowIso : (prev?.published_at ?? null),
        updated_at: nowIso,
      };
    });

    const { error: resErr } = await sb.from('results').upsert(resultUpserts, {
      onConflict: 'student_id,examination_id,academic_session_id',
    });
    if (resErr) throw new SupabaseQueryError(resErr.message, resErr.code);

    const rankingInserts = ranked.map((item) => ({
      academic_session_id: academicSessionId,
      examination_id: examinationId,
      class_id: classId,
      student_id: item.studentId,
      overall_percentage: item.overallPercentage,
      total_obtained_marks: item.totalObtained,
      total_max_marks: item.totalMax,
      rank_position: item.rank,
      ranking_policy: policy,
      is_published: publish ? 1 : 0,
      calculated_at: nowIso,
    }));

    const { error: mrErr } = await sb.from('merit_rankings').insert(rankingInserts);
    if (mrErr) throw new SupabaseQueryError(mrErr.message, mrErr.code);
  }

  if (publish) {
    await sb
      .from('marks')
      .update({ status: 'PUBLISHED', updated_at: nowIso })
      .eq('academic_session_id', academicSessionId)
      .eq('examination_id', examinationId)
      .eq('class_id', classId)
      .eq('status', 'APPROVED');

    const { data: examRow } = await sb
      .from('examinations')
      .select('published_at')
      .eq('id', examinationId)
      .maybeSingle();

    await sb
      .from('examinations')
      .update({
        status: 'PUBLISHED',
        published_at: examRow?.published_at || nowIso,
      })
      .eq('id', examinationId);
  }

  return { processedCount: ranked.length, published: publish };
}

export async function buildReportCardPayload(params: {
  studentId: number;
  examinationId: number;
  academicSessionId: number;
  requirePublished: boolean;
}) {
  const sb = getSupabase();
  const { studentId, examinationId, academicSessionId, requirePublished } = params;

  const { data: resultRow, error: resErr } = await sb
    .from('results')
    .select('*')
    .eq('student_id', studentId)
    .eq('examination_id', examinationId)
    .eq('academic_session_id', academicSessionId)
    .maybeSingle();

  if (resErr) throw new SupabaseQueryError(resErr.message, resErr.code);
  if (!resultRow) return null;
  if (requirePublished && resultRow.status !== 'PUBLISHED') return null;

  const classId = Number(resultRow.class_id);
  const sectionId = resultRow.section_id ? Number(resultRow.section_id) : null;

  const [
    { data: stRow },
    { data: classRow },
    { data: secRow },
    { data: examRow },
    { data: sessRow },
    { data: photoRow },
    { data: marksRows },
    subjectsList,
    { data: examSubRows },
    { data: classSubRows },
    gradingRules,
    { count: classTotalCount },
    { data: settingsRows },
    { data: sigRow },
  ] = await Promise.all([
    sb.from('students').select('*').eq('id', studentId).maybeSingle(),
    sb.from('classes').select('name').eq('id', classId).maybeSingle(),
    sectionId ? sb.from('sections').select('name').eq('id', sectionId).maybeSingle() : Promise.resolve({ data: null }),
    sb.from('examinations').select('name, exam_type').eq('id', examinationId).maybeSingle(),
    sb.from('academic_sessions').select('name').eq('id', academicSessionId).maybeSingle(),
    sb.from('student_photographs').select('id').eq('student_id', studentId).maybeSingle(),
    sb
      .from('marks')
      .select('subject_id, max_marks, passing_marks, marks_obtained, is_absent, remarks, status')
      .eq('student_id', studentId)
      .eq('examination_id', examinationId)
      .eq('academic_session_id', academicSessionId)
      .in('status', requirePublished ? ['PUBLISHED'] : ['APPROVED', 'PUBLISHED']),
    fetchAllRows<{ id: number; code: string; name: string; is_optional: number }>((from, to) =>
      sb.from('subjects').select('id, code, name, is_optional').range(from, to)
    ),
    sb
      .from('examination_subjects')
      .select('subject_id, is_optional')
      .eq('examination_id', examinationId)
      .eq('class_id', classId),
    sb.from('class_subjects').select('subject_id, is_optional').eq('class_id', classId),
    getGradingScales(),
    sb
      .from('results')
      .select('*', { count: 'exact', head: true })
      .eq('academic_session_id', academicSessionId)
      .eq('examination_id', examinationId)
      .eq('class_id', classId),
    sb.from('school_settings').select('key, value'),
    sb
      .from('principal_signature')
      .select('id, label, uploaded_at')
      .eq('is_active', 1)
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (!stRow) return null;

  const subjectById = new Map(subjectsList.map((s) => [Number(s.id), s]));
  const examOptMap = new Map((examSubRows ?? []).map((e) => [Number(e.subject_id), Number(e.is_optional)]));
  const classOptMap = new Map((classSubRows ?? []).map((c) => [Number(c.subject_id), Number(c.is_optional)]));

  const enrichedMarks = (marksRows ?? [])
    .map((m) => {
      const sub = subjectById.get(Number(m.subject_id));
      if (!sub) return null;
      const isOptional = Boolean(
        examOptMap.get(Number(m.subject_id)) ??
          classOptMap.get(Number(m.subject_id)) ??
          sub.is_optional
      );
      return {
        subject_id: Number(m.subject_id),
        subject_code: sub.code,
        subject_name: sub.name,
        max_marks: Number(m.max_marks),
        passing_marks: Number(m.passing_marks),
        marks_obtained: Number(m.marks_obtained),
        is_absent: Number(m.is_absent),
        remarks: String(m.remarks || ''),
        is_optional: isOptional ? 1 : 0,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.is_optional - b.is_optional || a.subject_name.localeCompare(b.subject_name));

  const subjects = enrichedMarks.map((m) => {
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

  const settings: Record<string, string> = {};
  for (const r of settingsRows ?? []) settings[String(r.key)] = String(r.value);

  return {
    school: {
      name: settings.school_name || 'BERMA',
      subtitle: settings.school_subtitle || '',
      address: settings.school_address || '',
      phone: settings.school_phone || '',
      email: settings.school_email || '',
      hasCustomLogo: Boolean(settings.school_logo_filename),
      principalTitle: (sigRow?.label as string | undefined) || settings.principal_title || 'Principal',
      hasPrincipalSignature: Boolean(sigRow),
    },
    examination: {
      id: resultRow.examination_id,
      name: examRow?.name || '',
      examType: examRow?.exam_type || '',
      academicSessionId: resultRow.academic_session_id,
      academicSessionName: sessRow?.name || '',
      status: resultRow.status,
      publishedAt: resultRow.published_at,
    },
    student: {
      id: resultRow.student_id,
      studentCode: stRow.student_code,
      fullName: stRow.full_name,
      admissionNumber: stRow.admission_number,
      classId: resultRow.class_id,
      className: classRow?.name || '',
      sectionName: (secRow?.name as string | undefined) || null,
      rollNumber: resultRow.snapshot_roll_number,
      dateOfBirth: stRow.date_of_birth,
      gender: stRow.gender,
      guardianName: stRow.guardian_name,
      guardianPhone: stRow.guardian_phone,
      address: stRow.address,
      hasPhoto: Boolean(photoRow),
    },
    subjects,
    summary: {
      totalMaxMarks: resultRow.total_max_marks,
      totalObtainedMarks: resultRow.total_obtained_marks,
      overallPercentage: resultRow.overall_percentage,
      finalGrade: resultRow.final_grade,
      passFailStatus: resultRow.pass_fail_status,
      meritRank: resultRow.merit_rank,
      classTotalRanked: classTotalCount ?? 0,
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
