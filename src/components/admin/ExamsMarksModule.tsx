import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, CheckCircle2, AlertTriangle, Save, Search, Send, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { apiRequest, formatNum, formatPercent } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import type {
  AcademicSession,
  ClassRecord,
  ExaminationRecord,
  MarksSheetRow,
  SubjectRecord,
} from '../../types';
import {
  ConfirmDialog,
  EmptyState,
  Modal,
  PageHeader,
  StatusText,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

interface PendingQueueRow {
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
}

interface ReadinessPayload {
  classId: number;
  className: string;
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

type SubTab = 'marks' | 'queue' | 'publish' | 'exams';

export const ExamsMarksModule: React.FC = () => {
  const { notify } = useAuth();
  const [subTab, setSubTab] = useState<SubTab>('marks');

  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [allSubjects, setAllSubjects] = useState<SubjectRecord[]>([]);
  const [exams, setExams] = useState<ExaminationRecord[]>([]);

  // Selection state
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [selectedExamId, setSelectedExamId] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');

  // Marks sheet
  const [examSubjects, setExamSubjects] = useState<
    Array<{ subject_id: number; code: string; name: string; max_marks: number; passing_marks: number; is_optional: number }>
  >([]);
  const [sheetRows, setSheetRows] = useState<MarksSheetRow[]>([]);
  const [sheetSubjectCfg, setSheetSubjectCfg] = useState<{
    name: string;
    code: string;
    max_marks: number;
    passing_marks: number;
  } | null>(null);
  const [sheetMaxMarks, setSheetMaxMarks] = useState('100');
  const [sheetPassingMarks, setSheetPassingMarks] = useState('33');
  const [passingEdited, setPassingEdited] = useState(false);
  const [sheetSearch, setSheetSearch] = useState('');
  const [edits, setEdits] = useState<
    Record<number, { marksObtained: string; isAbsent: boolean; remarks: string }>
  >({});
  const [sheetLoading, setSheetLoading] = useState(false);
  const [savingMarks, setSavingMarks] = useState(false);
  const markInputRefs = useRef<Record<number, HTMLInputElement | null>>({});

  // Queue
  const [queue, setQueue] = useState<PendingQueueRow[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);

  // Publish readiness
  const [readiness, setReadiness] = useState<ReadinessPayload | null>(null);
  const [readinessLoading, setReadinessLoading] = useState(false);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);

  // Create exam modal
  const [examModalOpen, setExamModalOpen] = useState(false);
  const [examForm, setExamForm] = useState({
    academicSessionId: '',
    examType: 'HALF_YEARLY' as 'HALF_YEARLY' | 'SECOND_EXAM' | 'ANNUAL',
    name: 'Half-Yearly Examination',
    description: '',
  });

  // Configure exam subjects modal
  const [cfgModalOpen, setCfgModalOpen] = useState(false);
  const [cfgDraft, setCfgDraft] = useState<
    Array<{ subjectId: number; name: string; code: string; enabled: boolean; maxMarks: string; passingMarks: string; isOptional: boolean }>
  >([]);

  const loadBase = useCallback(async () => {
    const [sRes, cRes, subRes] = await Promise.all([
      apiRequest<{ sessions: AcademicSession[] }>('/api/admin/sessions'),
      apiRequest<{ classes: ClassRecord[] }>('/api/admin/classes'),
      apiRequest<{ subjects: SubjectRecord[] }>('/api/admin/subjects'),
    ]);
    setSessions(sRes.sessions);
    setClasses(cRes.classes);
    setAllSubjects(subRes.subjects);

    const cur = sRes.sessions.find((s) => s.is_current) || sRes.sessions[0];
    if (cur) {
      setSelectedSessionId((prev) => prev || String(cur.id));
      setExamForm((prev) => ({ ...prev, academicSessionId: prev.academicSessionId || String(cur.id) }));
    }
    if (cRes.classes[0]) {
      setSelectedClassId((prev) => prev || String(cRes.classes[0].id));
    }
  }, []);

  const loadExams = useCallback(async () => {
    const qs = selectedSessionId ? `?sessionId=${selectedSessionId}` : '';
    const res = await apiRequest<{ examinations: ExaminationRecord[] }>(`/api/admin/examinations${qs}`);
    setExams(res.examinations);
    if (res.examinations.length > 0) {
      setSelectedExamId((prev) =>
        res.examinations.some((e) => String(e.id) === prev) ? prev : String(res.examinations[0].id)
      );
    } else {
      setSelectedExamId('');
    }
  }, [selectedSessionId]);

  const loadExamSubjects = useCallback(async () => {
    if (!selectedExamId || !selectedClassId) {
      setExamSubjects([]);
      setSelectedSubjectId('');
      return;
    }
    const res = await apiRequest<{
      subjects: Array<{ subject_id: number; code: string; name: string; max_marks: number; passing_marks: number; is_optional: number }>;
    }>(`/api/admin/examinations/${selectedExamId}/subjects?classId=${selectedClassId}`);
    setExamSubjects(res.subjects);
    if (res.subjects.length > 0) {
      setSelectedSubjectId((prev) =>
        res.subjects.some((s) => String(s.subject_id) === prev) ? prev : String(res.subjects[0].subject_id)
      );
    } else {
      setSelectedSubjectId('');
    }
  }, [selectedExamId, selectedClassId]);

  const loadMarksSheet = useCallback(async () => {
    if (!selectedExamId || !selectedClassId || !selectedSubjectId) {
      setSheetRows([]);
      setSheetSubjectCfg(null);
      return;
    }
    setSheetLoading(true);
    try {
      const res = await apiRequest<{
        subjectConfig: { name: string; code: string; max_marks: number; passing_marks: number };
        rows: MarksSheetRow[];
      }>(
        `/api/admin/marks?examinationId=${selectedExamId}&classId=${selectedClassId}&subjectId=${selectedSubjectId}`
      );
      setSheetSubjectCfg(res.subjectConfig);
      setSheetMaxMarks(String(res.subjectConfig.max_marks));
      setSheetPassingMarks(String(res.subjectConfig.passing_marks));
      setPassingEdited(false);
      setSheetRows(res.rows);
      const nextEdits: Record<number, { marksObtained: string; isAbsent: boolean; remarks: string }> = {};
      for (const r of res.rows) {
        nextEdits[r.student_id] = {
          marksObtained: r.marks_obtained !== null && r.marks_obtained !== undefined ? String(r.marks_obtained) : '',
          isAbsent: Boolean(r.is_absent),
          remarks: r.remarks || '',
        };
      }
      setEdits(nextEdits);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load marks sheet.');
    } finally {
      setSheetLoading(false);
    }
  }, [selectedExamId, selectedClassId, selectedSubjectId, notify]);

  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    try {
      const qs = selectedSessionId ? `?sessionId=${selectedSessionId}` : '';
      const res = await apiRequest<{ queue: PendingQueueRow[] }>(
        `/api/admin/marks/pending-queue${qs}`
      );
      setQueue(res.queue);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load approval queue.');
    } finally {
      setQueueLoading(false);
    }
  }, [selectedSessionId, notify]);

  const loadReadiness = useCallback(async () => {
    if (!selectedExamId || !selectedClassId) {
      setReadiness(null);
      return;
    }
    setReadinessLoading(true);
    try {
      const res = await apiRequest<{ readiness: ReadinessPayload }>(
        `/api/admin/results/readiness?examinationId=${selectedExamId}&classId=${selectedClassId}`
      );
      setReadiness(res.readiness);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to check readiness.');
    } finally {
      setReadinessLoading(false);
    }
  }, [selectedExamId, selectedClassId, notify]);

  useEffect(() => {
    loadBase().catch(() => {});
  }, [loadBase]);

  useEffect(() => {
    loadExams().catch(() => {});
  }, [loadExams]);

  useEffect(() => {
    loadExamSubjects().catch(() => {});
  }, [loadExamSubjects]);

  useEffect(() => {
    if (subTab === 'marks') loadMarksSheet();
    if (subTab === 'queue') loadQueue();
    if (subTab === 'publish') loadReadiness();
  }, [subTab, loadMarksSheet, loadQueue, loadReadiness]);

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/examinations', {
        method: 'POST',
        body: {
          academicSessionId: Number(examForm.academicSessionId),
          examType: examForm.examType,
          name: examForm.name,
          description: examForm.description,
        },
      });
      notify('success', `Created "${examForm.name}".`);
      setExamModalOpen(false);
      await loadExams();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to create examination.');
    }
  };

  const openSubjectConfigModal = () => {
    if (!selectedExamId || !selectedClassId) return;
    const existingMap = new Map(examSubjects.map((s) => [s.subject_id, s]));
    setCfgDraft(
      allSubjects.map((s) => {
        const ex = existingMap.get(s.id);
        return {
          subjectId: s.id,
          name: s.name,
          code: s.code,
          enabled: Boolean(ex),
          maxMarks: String(ex ? ex.max_marks : s.default_max_marks),
          passingMarks: String(ex ? ex.passing_marks : s.default_passing_marks),
          isOptional: Boolean(ex ? ex.is_optional : s.is_optional),
        };
      })
    );
    setCfgModalOpen(true);
  };

  const handleSaveSubjectConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = cfgDraft
      .filter((x) => x.enabled)
      .map((x) => ({
        subjectId: x.subjectId,
        maxMarks: Number(x.maxMarks),
        passingMarks: Number(x.passingMarks),
        isOptional: x.isOptional,
      }));
    try {
      await apiRequest(`/api/admin/examinations/${selectedExamId}/subjects`, {
        method: 'PUT',
        body: { classId: Number(selectedClassId), subjects: chosen },
      });
      notify('success', 'Examination subject marks configuration saved.');
      setCfgModalOpen(false);
      await loadExamSubjects();
      await loadMarksSheet();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save configuration.');
    }
  };

  const handleSaveMarks = async (targetStatus: 'DRAFT' | 'SUBMITTED' | 'APPROVED') => {
    if (!sheetSubjectCfg) return;
    const parsedMax = Number(sheetMaxMarks);
    if (!Number.isFinite(parsedMax) || parsedMax <= 0 || parsedMax > 100000) {
      notify('error', 'Total / Max marks must be a positive number.');
      return;
    }

    const entries: Array<{ studentId: number; marksObtained: number | null; isAbsent: boolean; remarks: string }> = [];
    let highestEntered = 0;

    for (const row of sheetRows) {
      const ed = edits[row.student_id];
      if (!ed) continue;
      if (ed.isAbsent) {
        entries.push({ studentId: row.student_id, marksObtained: 0, isAbsent: true, remarks: ed.remarks });
      } else if (ed.marksObtained.trim() !== '') {
        const val = Number(ed.marksObtained);
        if (!Number.isFinite(val) || val < 0 || val > 100000) {
          notify(
            'error',
            `Invalid marks for ${row.full_name} (Roll ${row.roll_number}). Must be 0 or greater.`
          );
          return;
        }
        if (val > highestEntered) highestEntered = val;
        entries.push({ studentId: row.student_id, marksObtained: val, isAbsent: false, remarks: ed.remarks });
      }
    }

    if (entries.length === 0) {
      notify('info', 'Enter at least one student’s marks before saving.');
      return;
    }

    const effectiveMax = Math.max(parsedMax, highestEntered);
    const parsedPass = Number(sheetPassingMarks);
    const effectivePassing =
      Number.isFinite(parsedPass) && parsedPass >= 0 && parsedPass <= effectiveMax
        ? parsedPass
        : Math.min(effectiveMax, Math.round(effectiveMax * 0.33));

    setSavingMarks(true);
    try {
      const res = await apiRequest<{ savedCount: number; maxMarks?: number }>('/api/admin/marks/save', {
        method: 'POST',
        body: {
          examinationId: Number(selectedExamId),
          classId: Number(selectedClassId),
          subjectId: Number(selectedSubjectId),
          maxMarks: effectiveMax,
          passingMarks: effectivePassing,
          targetStatus,
          entries,
        },
      });
      notify(
        'success',
        `Saved ${res.savedCount} mark record(s) (Out of ${formatNum(res.maxMarks ?? effectiveMax)}) as ${targetStatus}.`
      );
      await loadMarksSheet();
      loadExams().catch(() => {});
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save marks.');
    } finally {
      setSavingMarks(false);
    }
  };

  const handleQueueAction = async (
    row: PendingQueueRow,
    action: 'APPROVE' | 'RETURN_DRAFT'
  ) => {
    try {
      const res = await apiRequest<{ updatedCount: number }>('/api/admin/marks/approve', {
        method: 'POST',
        body: {
          examinationId: row.examination_id,
          classId: row.class_id,
          subjectId: row.subject_id,
          action,
        },
      });
      notify(
        'success',
        action === 'APPROVE'
          ? `Approved ${res.updatedCount} mark(s) for ${row.subject_name} (${row.class_name}).`
          : `Returned ${res.updatedCount} mark(s) to Draft.`
      );
      loadQueue();
      loadExams().catch(() => {});
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    try {
      const res = await apiRequest<{ processedCount: number }>('/api/admin/results/publish', {
        method: 'POST',
        body: {
          examinationId: Number(selectedExamId),
          classId: Number(selectedClassId),
        },
      });
      notify('success', `Published official results and merit rankings for ${res.processedCount} student(s).`);
      setPublishConfirmOpen(false);
      loadReadiness();
      loadExams().catch(() => {});
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Publishing failed.');
    } finally {
      setPublishing(false);
    }
  };

  const handleUnpublish = async () => {
    try {
      await apiRequest('/api/admin/results/unpublish', {
        method: 'POST',
        body: {
          examinationId: Number(selectedExamId),
          classId: Number(selectedClassId),
        },
      });
      notify('info', 'Results returned to Approved (hidden from student portal).');
      loadReadiness();
      loadExams().catch(() => {});
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to unpublish.');
    }
  };

  const defaultExamNameFor = (t: 'HALF_YEARLY' | 'SECOND_EXAM' | 'ANNUAL') =>
    t === 'HALF_YEARLY'
      ? 'Half-Yearly Examination'
      : t === 'SECOND_EXAM'
        ? 'Second Examination'
        : 'Annual Examination';

  const shortExamTypeLabel = (t: string) =>
    t === 'HALF_YEARLY' ? 'Half-Yearly Exam' : t === 'SECOND_EXAM' ? 'Second Exam' : 'Annual Exam';

  const openExamModal = (defaultType: 'HALF_YEARLY' | 'SECOND_EXAM' | 'ANNUAL' = 'HALF_YEARLY') => {
    setExamForm({
      academicSessionId: selectedSessionId || (sessions[0] ? String(sessions[0].id) : ''),
      examType: defaultType,
      name: defaultExamNameFor(defaultType),
      description: '',
    });
    setExamModalOpen(true);
  };

  return (
    <div>
      <PageHeader
        title="Examinations & Marks"
        description="Manage Half-Yearly, Second, and Annual examinations, validate marks, approve submissions, and publish official results."
        actions={
          <button
            type="button"
            onClick={() => openExamModal('HALF_YEARLY')}
            disabled={sessions.length === 0}
            className={primaryBtnClass}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Examination</span>
          </button>
        }
      />

      {/* Interactive Sub-Tab Bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-md border border-slate-200">
          {(
            [
              { id: 'marks', label: 'Marks Entry' },
              { id: 'queue', label: 'Approval Queue' },
              { id: 'publish', label: 'Publish Results' },
              { id: 'exams', label: 'Examinations' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <select
          value={selectedSessionId}
          onChange={(e) => setSelectedSessionId(e.target.value)}
          className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
          aria-label="Academic session"
        >
          {sessions.length === 0 ? (
            <option value="">No sessions</option>
          ) : (
            sessions.map((s) => (
              <option key={s.id} value={s.id}>
                Session {s.name} {s.is_current ? '(Current)' : ''}
              </option>
            ))
          )}
        </select>
      </div>

      {/* TAB 1: MARKS ENTRY */}
      {subTab === 'marks' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className={labelClass}>Examination</label>
              <select
                value={selectedExamId}
                onChange={(e) => setSelectedExamId(e.target.value)}
                className={inputClass}
              >
                {exams.length === 0 ? (
                  <option value="">No exams in session</option>
                ) : (
                  exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.name} ({shortExamTypeLabel(ex.exam_type)})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className={labelClass}>Class</label>
              <select
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                className={inputClass}
              >
                {classes.length === 0 ? (
                  <option value="">No classes</option>
                ) : (
                  classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className={labelClass}>Subject</label>
              <select
                value={selectedSubjectId}
                onChange={(e) => setSelectedSubjectId(e.target.value)}
                className={inputClass}
              >
                {examSubjects.length === 0 ? (
                  <option value="">No subjects assigned</option>
                ) : (
                  examSubjects.map((s) => (
                    <option key={s.subject_id} value={s.subject_id}>
                      {s.name} (Max {formatNum(s.max_marks)})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={openSubjectConfigModal}
                disabled={!selectedExamId || !selectedClassId}
                className={`${secondaryBtnClass} w-full md:w-auto`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Configure Class Subjects</span>
              </button>
            </div>
          </div>

          {!selectedExamId ? (
            <EmptyState
              title="No examination selected"
              description="Create a Half-Yearly, Second, or Annual examination for this academic session to start entering marks."
              actionLabel={sessions.length > 0 ? 'Create Examination' : undefined}
              onAction={sessions.length > 0 ? () => openExamModal('HALF_YEARLY') : undefined}
            />
          ) : !selectedSubjectId ? (
            <EmptyState
              title="No subjects configured for this class"
              description="Assign subjects and configure their maximum and passing marks for this class examination."
              actionLabel="Configure Class Subjects"
              onAction={openSubjectConfigModal}
            />
          ) : sheetLoading ? (
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
          ) : sheetRows.length === 0 ? (
            <EmptyState
              title="No students enrolled"
              description="Enroll students in this class for the selected academic session to enter marks."
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              {(() => {
                const baseMax = Number(sheetMaxMarks);
                const validBaseMax = Number.isFinite(baseMax) && baseMax > 0 ? baseMax : sheetSubjectCfg?.max_marks || 100;
                let highestMark = 0;
                let enteredCount = 0;
                let absentCount = 0;
                let sumMarks = 0;
                for (const r of sheetRows) {
                  const ed = edits[r.student_id];
                  if (!ed) continue;
                  if (ed.isAbsent) {
                    enteredCount += 1;
                    absentCount += 1;
                  } else if (ed.marksObtained.trim() !== '') {
                    const v = Number(ed.marksObtained);
                    if (Number.isFinite(v) && v >= 0) {
                      enteredCount += 1;
                      sumMarks += v;
                      if (v > highestMark) highestMark = v;
                    }
                  }
                }
                const effectiveSheetMax = Math.max(validBaseMax, highestMark);
                const parsedPass = Number(sheetPassingMarks);
                const effectivePass =
                  Number.isFinite(parsedPass) && parsedPass >= 0 && parsedPass <= effectiveSheetMax
                    ? parsedPass
                    : Math.round(effectiveSheetMax * 0.33);
                const presentCount = enteredCount - absentCount;
                const avgMarks = presentCount > 0 ? sumMarks / presentCount : null;

                const q = sheetSearch.trim().toLowerCase();
                const filteredRows = q
                  ? sheetRows.filter(
                      (r) =>
                        r.full_name.toLowerCase().includes(q) ||
                        String(r.roll_number).includes(q) ||
                        r.admission_number.toLowerCase().includes(q)
                    )
                  : sheetRows;

                return (
                  <>
                    <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
                          <strong className="text-sm text-[#0B2239]">{sheetSubjectCfg?.name}</strong>
                          <span className="text-slate-300">|</span>
                          <label className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                            <span>Total / Out of:</span>
                            <input
                              type="number"
                              min={1}
                              step="any"
                              value={sheetMaxMarks}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setSheetMaxMarks(nextVal);
                                const num = Number(nextVal);
                                if (!passingEdited && Number.isFinite(num) && num > 0) {
                                  const ratio =
                                    sheetSubjectCfg && sheetSubjectCfg.max_marks > 0
                                      ? sheetSubjectCfg.passing_marks / sheetSubjectCfg.max_marks
                                      : 0.33;
                                  setSheetPassingMarks(String(Math.round(num * ratio)));
                                }
                              }}
                              className="w-20 px-2 py-1 text-right font-mono tabular-nums text-xs bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-[#15803D] focus:ring-2 focus:ring-[#15803D]/20"
                            />
                          </label>
                          <label className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                            <span>Passing:</span>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={sheetPassingMarks}
                              onChange={(e) => {
                                setPassingEdited(true);
                                setSheetPassingMarks(e.target.value);
                              }}
                              className="w-20 px-2 py-1 text-right font-mono tabular-nums text-xs bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-[#15803D] focus:ring-2 focus:ring-[#15803D]/20"
                            />
                          </label>
                          {highestMark > validBaseMax && (
                            <span className="text-[11px] font-medium text-[#15803D] bg-emerald-50 border border-emerald-200 rounded px-2 py-0.5">
                              Auto-scaling Total Marks to {formatNum(effectiveSheetMax)} on save
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={savingMarks}
                            onClick={() => handleSaveMarks('DRAFT')}
                            className={secondaryBtnClass}
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>Save Draft</span>
                          </button>
                          <button
                            type="button"
                            disabled={savingMarks}
                            onClick={() => handleSaveMarks('SUBMITTED')}
                            className={secondaryBtnClass}
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>Mark Submitted</span>
                          </button>
                          <button
                            type="button"
                            disabled={savingMarks}
                            onClick={() => handleSaveMarks('APPROVED')}
                            className={primaryBtnClass}
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Save &amp; Approve</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200/80">
                        <div className="relative w-full sm:w-64">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={sheetSearch}
                            onChange={(e) => setSheetSearch(e.target.value)}
                            placeholder="Search student or roll..."
                            className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#0B2239]"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono tabular-nums text-slate-600">
                          <span>
                            Entered: <strong className="text-slate-900">{enteredCount}</strong> / {sheetRows.length}
                          </span>
                          <span>
                            Absent: <strong className="text-slate-900">{absentCount}</strong>
                          </span>
                          <span>
                            Highest: <strong className="text-slate-900">{presentCount > 0 ? formatNum(highestMark) : '—'}</strong>
                          </span>
                          <span>
                            Avg: <strong className="text-slate-900">{avgMarks !== null ? formatNum(Math.round(avgMarks * 100) / 100) : '—'}</strong>
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">Student Name</th>
                            <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Roll Number</th>
                            <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Marks Obtained</th>
                            <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Percentage</th>
                            <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">Status</th>
                            <th className="px-4 py-2.5 text-center font-semibold whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredRows.map((row, idx) => {
                            const ed = edits[row.student_id] || {
                              marksObtained: '',
                              isAbsent: false,
                              remarks: '',
                            };
                            const numVal = ed.marksObtained.trim() === '' ? null : Number(ed.marksObtained);
                            const isInvalid = !ed.isAbsent && numVal !== null && (!Number.isFinite(numVal) || numVal < 0);
                            const livePct = ed.isAbsent
                              ? 0
                              : numVal !== null && Number.isFinite(numVal) && !isInvalid
                              ? Math.round((numVal / effectiveSheetMax) * 10000) / 100
                              : null;
                            const isPassing =
                              ed.isAbsent
                                ? false
                                : numVal !== null && !isInvalid
                                ? numVal >= effectivePass
                                : null;

                            return (
                              <tr key={row.student_id} className="hover:bg-slate-50/60">
                                <td className="px-4 py-2.5 whitespace-nowrap">
                                  <span className="font-medium text-slate-900">{row.full_name}</span>
                                  {row.section_name && (
                                    <span className="text-slate-400 ml-1.5">· Sec {row.section_name}</span>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                                  {row.roll_number}
                                </td>
                                <td className="px-4 py-2 text-right">
                                  <div
                                    className={`inline-flex items-center rounded-md border bg-white overflow-hidden transition-colors ${
                                      isInvalid
                                        ? 'border-red-500 bg-red-50'
                                        : 'border-slate-300 focus-within:border-[#15803D] focus-within:ring-2 focus-within:ring-[#15803D]/20'
                                    } ${ed.isAbsent ? 'bg-slate-100' : ''}`}
                                  >
                                    <input
                                      ref={(el) => {
                                        markInputRefs.current[row.student_id] = el;
                                      }}
                                      type="number"
                                      min={0}
                                      step="any"
                                      disabled={ed.isAbsent}
                                      value={ed.isAbsent ? '0' : ed.marksObtained}
                                      onChange={(e) =>
                                        setEdits((prev) => ({
                                          ...prev,
                                          [row.student_id]: { ...ed, marksObtained: e.target.value },
                                        }))
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          const nextRow = filteredRows[idx + 1];
                                          if (nextRow) {
                                            markInputRefs.current[nextRow.student_id]?.focus();
                                            markInputRefs.current[nextRow.student_id]?.select();
                                          }
                                        }
                                      }}
                                      placeholder="Enter marks"
                                      className="w-24 px-2.5 py-1.5 text-right font-mono tabular-nums text-xs bg-transparent text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:text-slate-400"
                                    />
                                    <span className="px-2 py-1.5 text-[11px] font-mono tabular-nums text-slate-500 bg-slate-50 border-l border-slate-200 select-none">
                                      / {formatNum(effectiveSheetMax)}
                                    </span>
                                  </div>
                                  {isInvalid && (
                                    <p className="text-[10px] text-red-700 mt-0.5">
                                      Enter 0 or higher
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                  {livePct !== null ? (
                                    <span
                                      className={
                                        ed.isAbsent || isPassing === false
                                          ? 'text-red-700 font-medium'
                                          : 'text-emerald-700 font-medium'
                                      }
                                    >
                                      {formatPercent(livePct)}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 whitespace-nowrap">
                                  <StatusText status={ed.isAbsent && row.status !== 'NOT_ENTERED' ? 'ABSENT' : row.status} />
                                </td>
                                <td className="px-4 py-2.5 text-center whitespace-nowrap">
                                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={ed.isAbsent}
                                      onChange={(e) =>
                                        setEdits((prev) => ({
                                          ...prev,
                                          [row.student_id]: {
                                            ...ed,
                                            isAbsent: e.target.checked,
                                            marksObtained: e.target.checked ? '0' : ed.marksObtained,
                                          },
                                        }))
                                      }
                                      className="rounded border-slate-300"
                                    />
                                    <span>Absent</span>
                                  </label>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: APPROVAL QUEUE */}
      {subTab === 'queue' && (
        <div>
          {queueLoading ? (
            <div className="h-32 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ) : queue.length === 0 ? (
            <EmptyState
              title="No pending marks in queue"
              description="Submitted marks from teachers and unpublished drafts will appear here for Admin review and approval."
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold">Examination</th>
                      <th className="px-4 py-3 text-left font-semibold">Class</th>
                      <th className="px-4 py-3 text-left font-semibold">Subject</th>
                      <th className="px-4 py-3 text-right font-semibold">Draft</th>
                      <th className="px-4 py-3 text-right font-semibold">Submitted</th>
                      <th className="px-4 py-3 text-right font-semibold">Approved</th>
                      <th className="px-4 py-3 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {queue.map((q) => (
                      <tr
                        key={`${q.examination_id}-${q.class_id}-${q.subject_id}`}
                        className="hover:bg-slate-50/70"
                      >
                        <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                          {q.examination_name}
                          <span className="text-slate-400 font-normal ml-1.5">· {q.session_name}</span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">{q.class_name}</td>
                        <td className="px-4 py-2.5 text-slate-800 whitespace-nowrap">
                          {q.subject_name}{' '}
                          <span className="font-mono text-slate-400">({q.subject_code})</span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {q.draft_count}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-700 font-semibold">
                          {q.submitted_count}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-blue-700">
                          {q.approved_count}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-3 font-medium">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedExamId(String(q.examination_id));
                                setSelectedClassId(String(q.class_id));
                                setSelectedSubjectId(String(q.subject_id));
                                setSubTab('marks');
                              }}
                              className="text-slate-600 hover:text-slate-900"
                            >
                              Inspect
                            </button>
                            {(q.submitted_count > 0 || q.draft_count > 0) && (
                              <button
                                type="button"
                                onClick={() => handleQueueAction(q, 'APPROVE')}
                                className="text-emerald-700 hover:underline"
                              >
                                Approve All
                              </button>
                            )}
                            {(q.submitted_count > 0 || q.approved_count > 0) && (
                              <button
                                type="button"
                                onClick={() => handleQueueAction(q, 'RETURN_DRAFT')}
                                className="text-amber-700 hover:underline"
                              >
                                Return Draft
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PUBLISH RESULTS */}
      {subTab === 'publish' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className={labelClass}>Examination</label>
              <select
                value={selectedExamId}
                onChange={(e) => setSelectedExamId(e.target.value)}
                className={inputClass}
              >
                {exams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Class</label>
              <select
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                className={inputClass}
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              {readiness && readiness.publishedCount > 0 && (
                <button type="button" onClick={handleUnpublish} className={secondaryBtnClass}>
                  Unpublish
                </button>
              )}
              <button
                type="button"
                disabled={!readiness?.canPublish}
                onClick={() => setPublishConfirmOpen(true)}
                className={primaryBtnClass}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  {readiness && readiness.publishedCount > 0 ? 'Republish Results' : 'Publish Results'}
                </span>
              </button>
            </div>
          </div>

          {readinessLoading ? (
            <div className="h-32 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ) : !readiness ? (
            <EmptyState
              title="Select examination and class"
              description="Choose an examination and class to verify approval completeness before publishing official results."
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-slate-200">
                <div>
                  <p className="text-xs text-slate-500">Enrolled Students</p>
                  <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
                    {readiness.enrolledStudentCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Mandatory Subjects</p>
                  <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
                    {readiness.requiredSubjectCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Complete &amp; Approved</p>
                  <p className="font-mono text-2xl font-semibold text-blue-700 tabular-nums mt-1">
                    {readiness.completeApprovedStudentCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Published Results</p>
                  <p className="font-mono text-2xl font-semibold text-emerald-700 tabular-nums mt-1">
                    {readiness.publishedCount}
                  </p>
                </div>
              </div>

              {readiness.canPublish ? (
                <div className="flex items-start gap-3 p-4 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Ready to publish official results</p>
                    <p className="mt-0.5 text-emerald-800">
                      All {readiness.enrolledStudentCount} enrolled student(s) in {readiness.className}{' '}
                      have approved marks for all {readiness.requiredSubjectCount} mandatory subject(s).
                      Publishing calculates final percentages, grades, and class merit ranks and makes
                      report cards visible on the Student portal.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-start gap-3 p-4 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Publishing blocked — incomplete or unapproved marks</p>
                      <p className="mt-0.5">
                        {readiness.enrolledStudentCount === 0
                          ? 'No students are enrolled in this class for the selected session.'
                          : readiness.requiredSubjectCount === 0
                          ? 'No mandatory subjects are configured for this class.'
                          : `${readiness.incompleteStudents.length} student(s) still have missing or unapproved marks. Official results cannot be published until all mandatory marks are approved.`}
                      </p>
                    </div>
                  </div>

                  {readiness.incompleteStudents.length > 0 && (
                    <div className="overflow-x-auto border border-slate-200 rounded-md">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="px-3 py-2 text-right font-medium w-20">Roll No.</th>
                            <th className="px-3 py-2 text-left font-medium">Student</th>
                            <th className="px-3 py-2 text-left font-medium">Missing Subjects</th>
                            <th className="px-3 py-2 text-left font-medium">Unapproved Subjects</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {readiness.incompleteStudents.map((s) => (
                            <tr key={s.studentId}>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {s.rollNumber}
                              </td>
                              <td className="px-3 py-2 font-medium text-slate-900">{s.fullName}</td>
                              <td className="px-3 py-2 text-red-700">
                                {s.missingSubjects.length > 0 ? s.missingSubjects.join(', ') : '—'}
                              </td>
                              <td className="px-3 py-2 text-amber-700">
                                {s.unapprovedSubjects.length > 0
                                  ? s.unapprovedSubjects
                                      .map((u) => `${u.subjectName} (${u.status})`)
                                      .join(', ')
                                  : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: EXAMINATIONS LIST */}
      {subTab === 'exams' && (
        <div>
          {exams.length === 0 ? (
            <EmptyState
              title="No examinations in this session"
              description="Create separate Half-Yearly, Second, and Annual examinations to record marks and issue report cards."
              actionLabel={sessions.length > 0 ? 'Create Examination' : undefined}
              onAction={sessions.length > 0 ? () => openExamModal('HALF_YEARLY') : undefined}
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold">Examination Name</th>
                      <th className="px-4 py-3 text-left font-semibold">Type</th>
                      <th className="px-4 py-3 text-left font-semibold">Session</th>
                      <th className="px-4 py-3 text-right font-semibold">Draft</th>
                      <th className="px-4 py-3 text-right font-semibold">Submitted</th>
                      <th className="px-4 py-3 text-right font-semibold">Approved</th>
                      <th className="px-4 py-3 text-right font-semibold">Published Results</th>
                      <th className="px-4 py-3 text-left font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {exams.map((ex) => (
                      <tr key={ex.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-medium text-slate-900">{ex.name}</td>
                        <td className="px-4 py-2.5">
                          <StatusText status={ex.exam_type} />
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">{ex.session_name}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {ex.draft_count ?? 0}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-700">
                          {ex.submitted_count ?? 0}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-blue-700">
                          {ex.approved_count ?? 0}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                          {ex.published_results_count ?? 0}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusText status={ex.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create Examination Modal */}
      <Modal
        open={examModalOpen}
        onClose={() => setExamModalOpen(false)}
        title="Create Examination"
        subtitle="BERMA supports separate Half-Yearly, Second, and Annual examinations per academic session."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleCreateExam} className="space-y-4">
          <div>
            <label className={labelClass}>Academic Session *</label>
            <select
              required
              value={examForm.academicSessionId}
              onChange={(e) => setExamForm({ ...examForm, academicSessionId: e.target.value })}
              className={inputClass}
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.is_current ? '(Current)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass}>Examination Type *</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(['HALF_YEARLY', 'SECOND_EXAM', 'ANNUAL'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() =>
                    setExamForm({
                      ...examForm,
                      examType: t,
                      name: defaultExamNameFor(t),
                    })
                  }
                  className={`px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                    examForm.examType === t
                      ? t === 'SECOND_EXAM'
                        ? 'bg-[#15803D] text-white border-[#15803D]'
                        : 'bg-[#0B2239] text-white border-[#0B2239]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {shortExamTypeLabel(t)}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className={labelClass}>Examination Name *</label>
            <input
              type="text"
              required
              value={examForm.name}
              onChange={(e) => setExamForm({ ...examForm, name: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Notes (optional)</label>
            <input
              type="text"
              value={examForm.description}
              onChange={(e) => setExamForm({ ...examForm, description: e.target.value })}
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setExamModalOpen(false)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" className={primaryBtnClass}>
              Create Examination
            </button>
          </div>
        </form>
      </Modal>

      {/* Configure Exam Subjects for Class Modal */}
      <Modal
        open={cfgModalOpen}
        onClose={() => setCfgModalOpen(false)}
        title="Configure Subject Maximum & Passing Marks"
        subtitle="Customize which subjects apply to this class and examination."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSaveSubjectConfig} className="space-y-4">
          {cfgDraft.length === 0 ? (
            <p className="text-xs text-slate-500">No subjects exist yet. Add subjects in Subject Management first.</p>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium w-10">Use</th>
                    <th className="px-3 py-2 text-left font-medium">Subject</th>
                    <th className="px-3 py-2 text-right font-medium w-28">Max Marks</th>
                    <th className="px-3 py-2 text-right font-medium w-28">Pass Marks</th>
                    <th className="px-3 py-2 text-center font-medium w-24">Optional</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cfgDraft.map((item, idx) => (
                    <tr key={item.subjectId}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={(e) =>
                            setCfgDraft((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x))
                            )
                          }
                          className="rounded border-slate-300"
                        />
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900">
                        {item.name}{' '}
                        <span className="font-mono text-slate-400">({item.code})</span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={1}
                          step="any"
                          disabled={!item.enabled}
                          value={item.maxMarks}
                          onChange={(e) =>
                            setCfgDraft((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, maxMarks: e.target.value } : x))
                            )
                          }
                          className="w-20 px-2 py-1 text-right font-mono border border-slate-300 rounded disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          disabled={!item.enabled}
                          value={item.passingMarks}
                          onChange={(e) =>
                            setCfgDraft((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, passingMarks: e.target.value } : x))
                            )
                          }
                          className="w-20 px-2 py-1 text-right font-mono border border-slate-300 rounded disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          disabled={!item.enabled}
                          checked={item.isOptional}
                          onChange={(e) =>
                            setCfgDraft((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, isOptional: e.target.checked } : x))
                            )
                          }
                          className="rounded border-slate-300"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={() => setCfgModalOpen(false)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" className={primaryBtnClass}>
              Save Subject Marks
            </button>
          </div>
        </form>
      </Modal>

      {/* Publish Confirmation */}
      <ConfirmDialog
        open={publishConfirmOpen}
        onClose={() => setPublishConfirmOpen(false)}
        onConfirm={handlePublish}
        title="Publish Official Examination Results"
        message={
          readiness
            ? `Publish official results and class merit rankings for ${readiness.enrolledStudentCount} student(s) in ${readiness.className}? Students will immediately be able to view and print their official report cards.`
            : ''
        }
        confirmLabel="Publish Now"
        loading={publishing}
      />
    </div>
  );
};
