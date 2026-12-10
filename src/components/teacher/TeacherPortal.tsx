import React, { useCallback, useEffect, useState } from 'react';
import { Save, Send, KeyRound, Users } from 'lucide-react';
import { apiRequest, formatNum, formatPercent } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import type { ExaminationRecord, MarksSheetRow, TeacherAssignmentItem } from '../../types';
import { ProtectedImage } from '../ProtectedImage';
import {
  EmptyState,
  PageHeader,
  StatusText,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

interface TeacherDashboardData {
  stats: {
    assignedClasses: number;
    assignedSubjects: number;
    totalAssignments: number;
    enrolledStudents: number;
    draftMarks: number;
    submittedMarks: number;
    approvedMarks: number;
    publishedMarks: number;
  };
  assignments: TeacherAssignmentItem[];
}

interface RosterStudent {
  id: number;
  student_code: string;
  full_name: string;
  admission_number: string;
  roll_number: number;
  class_name: string;
  section_name: string | null;
  status: string;
  has_photo: number;
}

export const TeacherPortal: React.FC<{
  activeTab: string;
  onNavigate: (tab: string) => void;
}> = ({ activeTab, onNavigate }) => {
  const { notify, mediaVersion, markPasswordChanged } = useAuth();

  // Dashboard
  const [dash, setDash] = useState<TeacherDashboardData | null>(null);
  const [dashLoading, setDashLoading] = useState(true);

  // Assignments & Roster
  const [assignments, setAssignments] = useState<TeacherAssignmentItem[]>([]);
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [selectedRosterKey, setSelectedRosterKey] = useState('');
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);

  // Marks entry
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [selectedExamId, setSelectedExamId] = useState('');
  const [sheetRows, setSheetRows] = useState<MarksSheetRow[]>([]);
  const [sheetSubj, setSheetSubj] = useState<{
    name: string;
    code: string;
    max_marks: number;
    passing_marks: number;
  } | null>(null);
  const [edits, setEdits] = useState<
    Record<number, { marksObtained: string; isAbsent: boolean; remarks: string }>
  >({});
  const [sheetLoading, setSheetLoading] = useState(false);
  const [savingMarks, setSavingMarks] = useState(false);

  // Profile & password
  const [profile, setProfile] = useState<{
    id: number;
    teacher_code: string;
    full_name: string;
    qualification: string;
    phone: string;
    email: string;
    address: string;
    username: string;
    has_photo: number;
  } | null>(null);
  const [profileForm, setProfileForm] = useState({
    qualification: '',
    phone: '',
    email: '',
    address: '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [savingPw, setSavingPw] = useState(false);

  const loadDashboard = useCallback(async () => {
    setDashLoading(true);
    try {
      const res = await apiRequest<TeacherDashboardData>('/api/teacher/dashboard');
      setDash(res);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load dashboard.');
    } finally {
      setDashLoading(false);
    }
  }, [notify]);

  const loadAssignments = useCallback(async () => {
    try {
      const res = await apiRequest<{
        assignments: TeacherAssignmentItem[];
        examinations: ExaminationRecord[];
      }>('/api/teacher/assignments');
      setAssignments(res.assignments);
      setExams(res.examinations);
      if (res.assignments[0]) {
        setSelectedAssignmentId((prev) =>
          res.assignments.some((a) => String(a.id) === prev) ? prev : String(res.assignments[0].id)
        );
        const firstKey = `${res.assignments[0].academic_session_id}:${res.assignments[0].class_id}`;
        setSelectedRosterKey((prev) => prev || firstKey);
      }
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load assignments.');
    }
  }, [notify]);

  const loadProfile = useCallback(async () => {
    try {
      const res = await apiRequest<{ profile: typeof profile }>('/api/teacher/profile');
      if (res.profile) {
        setProfile(res.profile);
        setProfileForm({
          qualification: res.profile.qualification || '',
          phone: res.profile.phone || '',
          email: res.profile.email || '',
          address: res.profile.address || '',
        });
      }
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load profile.');
    }
  }, [notify]);

  useEffect(() => {
    if (activeTab === 'dashboard') loadDashboard();
    if (activeTab === 'assignments' || activeTab === 'marks') loadAssignments();
    if (activeTab === 'profile') loadProfile();
  }, [activeTab, loadDashboard, loadAssignments, loadProfile]);

  // Keep exam selection synced to assignment's session
  const activeAssignment = assignments.find((a) => String(a.id) === selectedAssignmentId) || null;
  const sessionExams = activeAssignment
    ? exams.filter((e) => e.academic_session_id === activeAssignment.academic_session_id)
    : [];

  useEffect(() => {
    if (sessionExams.length > 0) {
      setSelectedExamId((prev) =>
        sessionExams.some((e) => String(e.id) === prev) ? prev : String(sessionExams[0].id)
      );
    } else {
      setSelectedExamId('');
    }
  }, [selectedAssignmentId, exams.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load enrolled roster for selected assigned class
  useEffect(() => {
    if (activeTab !== 'assignments' || !selectedRosterKey) return;
    const [sessId, clsId] = selectedRosterKey.split(':');
    if (!sessId || !clsId) return;
    setRosterLoading(true);
    apiRequest<{ students: RosterStudent[] }>(
      `/api/teacher/students?academicSessionId=${sessId}&classId=${clsId}`
    )
      .then((res) => setRoster(res.students))
      .catch((err: unknown) =>
        notify('error', err instanceof Error ? err.message : 'Failed to load class roster.')
      )
      .finally(() => setRosterLoading(false));
  }, [activeTab, selectedRosterKey, notify]);

  const loadMarksSheet = useCallback(async () => {
    if (!activeAssignment || !selectedExamId) {
      setSheetRows([]);
      setSheetSubj(null);
      return;
    }
    setSheetLoading(true);
    try {
      const qs = new URLSearchParams({
        examinationId: selectedExamId,
        classId: String(activeAssignment.class_id),
        subjectId: String(activeAssignment.subject_id),
      });
      if (activeAssignment.section_id) qs.set('sectionId', String(activeAssignment.section_id));
      const res = await apiRequest<{
        subjectConfig: { name: string; code: string; max_marks: number; passing_marks: number };
        rows: MarksSheetRow[];
      }>(`/api/teacher/marks?${qs.toString()}`);
      setSheetSubj(res.subjectConfig);
      setSheetRows(res.rows);
      const next: Record<number, { marksObtained: string; isAbsent: boolean; remarks: string }> = {};
      for (const r of res.rows) {
        next[r.student_id] = {
          marksObtained:
            r.marks_obtained !== null && r.marks_obtained !== undefined
              ? String(r.marks_obtained)
              : '',
          isAbsent: Boolean(r.is_absent),
          remarks: r.remarks || '',
        };
      }
      setEdits(next);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load marks sheet.');
    } finally {
      setSheetLoading(false);
    }
  }, [activeAssignment, selectedExamId, notify]);

  useEffect(() => {
    if (activeTab === 'marks') loadMarksSheet();
  }, [activeTab, loadMarksSheet]);

  const handleSaveMarks = async (mode: 'DRAFT' | 'SUBMIT') => {
    if (!activeAssignment || !selectedExamId || !sheetSubj) return;
    const entries: Array<{
      studentId: number;
      marksObtained: number | null;
      isAbsent: boolean;
      remarks: string;
    }> = [];

    for (const row of sheetRows) {
      if (row.status === 'APPROVED' || row.status === 'PUBLISHED') continue;
      const ed = edits[row.student_id];
      if (!ed) continue;
      if (ed.isAbsent) {
        entries.push({ studentId: row.student_id, marksObtained: 0, isAbsent: true, remarks: ed.remarks });
      } else if (ed.marksObtained.trim() !== '') {
        const val = Number(ed.marksObtained);
        if (!Number.isFinite(val) || val < 0 || val > sheetSubj.max_marks) {
          notify(
            'error',
            `Marks for ${row.full_name} (Roll ${row.roll_number}) must be between 0 and ${sheetSubj.max_marks}.`
          );
          return;
        }
        entries.push({ studentId: row.student_id, marksObtained: val, isAbsent: false, remarks: ed.remarks });
      }
    }

    if (entries.length === 0) {
      notify('info', 'No editable marks entered to save.');
      return;
    }

    setSavingMarks(true);
    try {
      const res = await apiRequest<{ savedCount: number }>('/api/teacher/marks/save', {
        method: 'POST',
        body: {
          examinationId: Number(selectedExamId),
          classId: activeAssignment.class_id,
          subjectId: activeAssignment.subject_id,
          mode,
          entries,
        },
      });
      notify(
        'success',
        mode === 'SUBMIT'
          ? `Submitted ${res.savedCount} mark record(s) for Admin approval.`
          : `Saved ${res.savedCount} mark record(s) as Draft.`
      );
      await loadMarksSheet();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save marks.');
    } finally {
      setSavingMarks(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiRequest('/api/teacher/profile', {
        method: 'PUT',
        body: profileForm,
      });
      notify('success', 'Personal details updated.');
      loadProfile();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      notify('error', 'New passwords do not match.');
      return;
    }
    setSavingPw(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: {
          currentPassword: pwForm.currentPassword,
          newPassword: pwForm.newPassword,
        },
      });
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      markPasswordChanged();
      notify('success', 'Password updated successfully.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to change password.');
    } finally {
      setSavingPw(false);
    }
  };

  // Distinct assigned classes for roster selector
  const distinctClasses = Array.from(
    new Map(
      assignments.map((a) => [
        `${a.academic_session_id}:${a.class_id}`,
        {
          key: `${a.academic_session_id}:${a.class_id}`,
          label: `${a.class_name} · Session ${a.session_name}`,
        },
      ])
    ).values()
  );

  // DASHBOARD VIEW
  if (activeTab === 'dashboard') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Teacher Workspace"
          description="View your assigned classes and subjects and submit examination marks for Admin approval."
        />
        {dashLoading || !dash ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : (
          <>
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <p className="text-xs text-slate-500">Assigned Classes</p>
                <p className="font-mono text-3xl font-semibold text-slate-900 tabular-nums mt-2">
                  {dash.stats.assignedClasses}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <p className="text-xs text-slate-500">Assigned Subjects</p>
                <p className="font-mono text-3xl font-semibold text-slate-900 tabular-nums mt-2">
                  {dash.stats.assignedSubjects}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <p className="text-xs text-slate-500">Enrolled Students</p>
                <p className="font-mono text-3xl font-semibold text-slate-900 tabular-nums mt-2">
                  {dash.stats.enrolledStudents}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <p className="text-xs text-slate-500">Marks Submitted</p>
                <p className="font-mono text-3xl font-semibold text-amber-700 tabular-nums mt-2">
                  {dash.stats.submittedMarks}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {dash.stats.draftMarks} draft · {dash.stats.approvedMarks + dash.stats.publishedMarks}{' '}
                  approved
                </p>
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Your Assigned Subjects</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('marks')}
                  className="text-xs font-medium text-[#143554] hover:underline"
                >
                  Open marks entry
                </button>
              </div>
              {dash.assignments.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No subjects or classes have been assigned to you yet. Contact the Super Admin.
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-semibold">Subject</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Class</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Session</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dash.assignments.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {a.subject_name}{' '}
                          <span className="font-mono text-slate-400">({a.subject_code})</span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">
                          {a.class_name}
                          {a.section_name ? `, Section ${a.section_name}` : ' (All Sections)'}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">{a.session_name}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedAssignmentId(String(a.id));
                              onNavigate('marks');
                            }}
                            className="font-medium text-[#143554] hover:underline"
                          >
                            Enter Marks
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </>
        )}
      </div>
    );
  }

  // ASSIGNMENTS & STUDENT ROSTER VIEW
  if (activeTab === 'assignments') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="My Classes & Subjects"
          description="Read-only roster of students enrolled in your assigned classes."
        />
        {assignments.length === 0 ? (
          <EmptyState
            title="No assigned classes or subjects"
            description="Only subjects assigned to you by the BERMA Super Admin appear here."
          />
        ) : (
          <>
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold">Subject</th>
                    <th className="px-4 py-3 text-left font-semibold">Class &amp; Section</th>
                    <th className="px-4 py-3 text-left font-semibold">Academic Session</th>
                    <th className="px-4 py-3 text-right font-semibold">Students</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {assignments.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        {a.subject_name}{' '}
                        <span className="font-mono text-slate-400">({a.subject_code})</span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        {a.class_name}
                        {a.section_name ? `, Section ${a.section_name}` : ' (All Sections)'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">{a.session_name}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                        {a.student_count ?? 0}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-500" />
                  <h2 className="text-sm font-semibold text-slate-900">Enrolled Students</h2>
                </div>
                <select
                  value={selectedRosterKey}
                  onChange={(e) => setSelectedRosterKey(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {distinctClasses.map((dc) => (
                    <option key={dc.key} value={dc.key}>
                      {dc.label}
                    </option>
                  ))}
                </select>
              </div>
              {rosterLoading ? (
                <div className="p-6 text-xs text-slate-500">Loading students...</div>
              ) : roster.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No students enrolled in this class yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2.5 text-left font-semibold">Student Name</th>
                        <th className="px-4 py-2.5 text-left font-semibold">Class</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Roll Number</th>
                        <th className="px-4 py-2.5 text-left font-semibold">Admission Number</th>
                        <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {roster.map((st) => (
                        <tr key={st.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                            {st.full_name}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                            {st.class_name}
                            {st.section_name ? ` — ${st.section_name}` : ''}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                            {st.roll_number}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-600">
                            {st.admission_number}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusText status={st.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  // ENTER MARKS VIEW (STRICTLY ASSIGNED SUBJECTS ONLY; DRAFT OR SUBMIT ONLY)
  if (activeTab === 'marks') {
    const hasEditableRows = sheetRows.some(
      (r) => r.status !== 'APPROVED' && r.status !== 'PUBLISHED'
    );
    return (
      <div className="space-y-4">
        <PageHeader
          title="Enter Examination Marks"
          description="Save draft marks or submit completed marks for Admin approval. Approved and published marks are locked."
        />

        {assignments.length === 0 ? (
          <EmptyState
            title="No assigned subjects"
            description="You can only enter marks for subjects and classes assigned to you by the Super Admin."
          />
        ) : (
          <>
            <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>Assigned Subject &amp; Class</label>
                <select
                  value={selectedAssignmentId}
                  onChange={(e) => setSelectedAssignmentId(e.target.value)}
                  className={inputClass}
                >
                  {assignments.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.subject_name} ({a.subject_code}) — {a.class_name}
                      {a.section_name ? ` Sec ${a.section_name}` : ''} · {a.session_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>Examination</label>
                <select
                  value={selectedExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  className={inputClass}
                >
                  {sessionExams.length === 0 ? (
                    <option value="">No examinations in this session</option>
                  ) : (
                    sessionExams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.name} (
                        {ex.exam_type === 'HALF_YEARLY'
                          ? 'Half-Yearly Exam'
                          : ex.exam_type === 'SECOND_EXAM'
                            ? 'Second Exam'
                            : 'Annual Exam'}
                        )
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {!selectedExamId ? (
              <EmptyState
                title="No examination available"
                description="Ask the Super Admin to create the Half-Yearly, Second, or Annual examination for this session."
              />
            ) : sheetLoading ? (
              <div className="h-40 bg-white border border-slate-200 rounded-lg animate-pulse" />
            ) : sheetRows.length === 0 ? (
              <EmptyState
                title="No enrolled students"
                description="No students are currently enrolled in this assigned class."
              />
            ) : (
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-700">
                    <strong className="text-slate-900">{sheetSubj?.name}</strong>
                    <span className="mx-2 text-slate-300">·</span>
                    <span className="font-mono tabular-nums">
                      Max Marks: {formatNum(sheetSubj?.max_marks)}
                    </span>
                    <span className="mx-2 text-slate-300">·</span>
                    <span className="font-mono tabular-nums">
                      Passing: {formatNum(sheetSubj?.passing_marks)}
                    </span>
                  </div>
                  {hasEditableRows && (
                    <div className="flex items-center gap-2">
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
                        onClick={() => handleSaveMarks('SUBMIT')}
                        className={primaryBtnClass}
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Submit for Approval</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2.5 text-left font-semibold">Student Name</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Roll Number</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Maximum Marks</th>
                        <th className="px-4 py-2.5 text-right font-semibold w-40">Marks Obtained</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Percentage</th>
                        <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                        <th className="px-4 py-2.5 text-center font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sheetRows.map((row) => {
                        const locked = row.status === 'APPROVED' || row.status === 'PUBLISHED';
                        const ed = edits[row.student_id] || {
                          marksObtained: '',
                          isAbsent: false,
                          remarks: '',
                        };
                        const maxM = sheetSubj?.max_marks ?? row.max_marks;
                        const numVal = ed.marksObtained.trim() === '' ? null : Number(ed.marksObtained);
                        const invalid = !ed.isAbsent && numVal !== null && (numVal < 0 || numVal > maxM);
                        const pct = ed.isAbsent
                          ? 0
                          : numVal !== null && Number.isFinite(numVal) && !invalid
                          ? Math.round((numVal / maxM) * 10000) / 100
                          : null;

                        return (
                          <tr key={row.student_id} className="hover:bg-slate-50/60">
                            <td className="px-4 py-2 font-medium text-slate-900 whitespace-nowrap">
                              {row.full_name}
                              {row.section_name && (
                                <span className="text-slate-400 font-normal ml-1.5">
                                  · Sec {row.section_name}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-800">
                              {row.roll_number}
                            </td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600">
                              {formatNum(maxM)}
                            </td>
                            <td className="px-4 py-2 text-right">
                              <input
                                type="number"
                                min={0}
                                max={maxM}
                                step="any"
                                disabled={locked || ed.isAbsent}
                                value={ed.isAbsent ? '0' : ed.marksObtained}
                                onChange={(e) =>
                                  setEdits((prev) => ({
                                    ...prev,
                                    [row.student_id]: { ...ed, marksObtained: e.target.value },
                                  }))
                                }
                                placeholder={`0–${formatNum(maxM)}`}
                                className={`w-28 px-2.5 py-1 text-right font-mono tabular-nums text-xs border rounded ${
                                  invalid
                                    ? 'border-red-500 bg-red-50 text-red-800'
                                    : 'border-slate-300 bg-white text-slate-900'
                                } disabled:bg-slate-100 disabled:text-slate-500`}
                              />
                              {invalid && (
                                <p className="text-[10px] text-red-700 mt-0.5">
                                  Max {formatNum(maxM)}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-700">
                              {pct !== null ? formatPercent(pct) : '—'}
                            </td>
                            <td className="px-4 py-2 whitespace-nowrap">
                              <StatusText status={row.status} />
                            </td>
                            <td className="px-4 py-2 text-center whitespace-nowrap">
                              {locked ? (
                                <span className="text-[11px] text-slate-400">Locked</span>
                              ) : (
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
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  // PROFILE & PASSWORD VIEW
  return (
    <div className="space-y-6 max-w-2xl">
      <PageHeader
        title="Profile & Password"
        description="Update permitted contact information and manage your login password."
      />

      {profile && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
        >
          <div className="flex items-center gap-4 pb-4 border-b border-slate-100">
            <div className="w-16 h-16 rounded-md overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
              <ProtectedImage
                src={`/api/media/teachers/${profile.id}`}
                alt={profile.full_name}
                hasImage={Boolean(profile.has_photo)}
                version={mediaVersion}
              />
            </div>
            <div>
              <p className="font-semibold text-slate-900">{profile.full_name}</p>
              <p className="text-xs text-slate-500 font-mono">
                {profile.teacher_code} · @{profile.username}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Qualification</label>
              <input
                type="text"
                value={profileForm.qualification}
                onChange={(e) => setProfileForm({ ...profileForm, qualification: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Phone Number</label>
              <input
                type="text"
                value={profileForm.phone}
                onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                className={inputClass}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Email Address</label>
              <input
                type="email"
                value={profileForm.email}
                onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                className={inputClass}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Address</label>
              <input
                type="text"
                value={profileForm.address}
                onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button type="submit" disabled={savingProfile} className={primaryBtnClass}>
              {savingProfile ? 'Saving...' : 'Save Personal Info'}
            </button>
          </div>
        </form>
      )}

      <form
        onSubmit={handleSavePassword}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
      >
        <h2 className="text-sm font-semibold text-slate-900">Change Password</h2>
        <div>
          <label className={labelClass}>Current Password</label>
          <input
            type="password"
            required
            value={pwForm.currentPassword}
            onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
            className={inputClass}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>New Password (min 8 chars)</label>
            <input
              type="password"
              required
              minLength={8}
              value={pwForm.newPassword}
              onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Confirm New Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={pwForm.confirmPassword}
              onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
              className={inputClass}
            />
          </div>
        </div>
        <div className="flex justify-end pt-2 border-t border-slate-100">
          <button type="submit" disabled={savingPw} className={primaryBtnClass}>
            <KeyRound className="w-3.5 h-3.5" />
            <span>{savingPw ? 'Updating...' : 'Update Password'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
