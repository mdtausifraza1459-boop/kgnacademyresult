import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Search, Upload, Download, Camera, Trash2, KeyRound, Eye, Pencil } from 'lucide-react';
import {
  apiRequest,
  downloadProtectedFile,
  formatDate,
  formatPercent,
  readImageFileAsDataUrl,
} from '../../lib/api';
import {
  buildDefaultStudentPassword,
  buildStudentUsernameCandidate,
} from '../../lib/studentCredentials';
import { useAuth } from '../../context/AuthContext';
import type { AcademicSession, ClassRecord, StudentRecord } from '../../types';
import { ProtectedImage } from '../ProtectedImage';
import {
  ConfirmDialog,
  DEFAULT_CREST_URL,
  EmptyState,
  Modal,
  PageHeader,
  SchoolLogo,
  StatusText,
  greenBtnClass,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

interface StudentDetailPayload {
  student: StudentRecord;
  enrollments: Array<{
    id: number;
    session_name: string;
    class_name: string;
    section_name: string | null;
    roll_number: number;
    status: string;
  }>;
  results: Array<{
    id: number;
    examination_name: string;
    exam_type: string;
    session_name: string;
    class_name: string;
    snapshot_roll_number: number;
    total_obtained_marks: number;
    total_max_marks: number;
    overall_percentage: number;
    final_grade: string;
    pass_fail_status: string;
    merit_rank: number | null;
    status: string;
  }>;
}

interface StudentsModuleProps {
  onOpenAdmissionForm?: () => void;
  focusSearchSignal?: number;
}

export const StudentsModule: React.FC<StudentsModuleProps> = ({
  onOpenAdmissionForm,
  focusSearchSignal = 0,
}) => {
  const { brand, notify, mediaVersion, bumpMediaVersion } = useAuth();
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [loading, setLoading] = useState(true);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [sessionFilter, setSessionFilter] = useState('');

  // Add/Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StudentRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalUsernameEdited, setModalUsernameEdited] = useState(false);
  const [modalAutoPassword, setModalAutoPassword] = useState(true);
  const [form, setForm] = useState({
    fullName: '',
    admissionNumber: '',
    admissionDate: '',
    classId: '',
    sectionId: '',
    rollNumber: '',
    academicSessionId: '',
    dateOfBirth: '',
    gender: '',
    guardianName: '',
    motherName: '',
    guardianPhone: '',
    previousSchool: '',
    address: '',
    username: '',
    password: '',
    status: 'ACTIVE',
    photoDataUrl: '',
  });

  // Detail modal
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailData, setDetailData] = useState<StudentDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  // Status confirmation
  const [statusTarget, setStatusTarget] = useState<StudentRecord | null>(null);

  // Password reset modal
  const [resetTarget, setResetTarget] = useState<StudentRecord | null>(null);
  const [newPassword, setNewPassword] = useState('');

  // CSV import modal
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importSessionId, setImportSessionId] = useState('');
  const [importResult, setImportResult] = useState<{
    importedCount: number;
    errors: Array<{ row: number; reason: string }>;
  } | null>(null);
  const [importing, setImporting] = useState(false);

  const loadMeta = useCallback(async () => {
    const [clsRes, sessRes] = await Promise.all([
      apiRequest<{ classes: ClassRecord[] }>('/api/admin/classes'),
      apiRequest<{ sessions: AcademicSession[] }>('/api/admin/sessions'),
    ]);
    setClasses(clsRes.classes);
    setSessions(sessRes.sessions);
    const current = sessRes.sessions.find((s) => s.is_current) || sessRes.sessions[0];
    if (current) {
      setImportSessionId((prev) => prev || String(current.id));
    }
  }, []);

  const loadStudents = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (classFilter) qs.set('classId', classFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (sessionFilter) qs.set('sessionId', sessionFilter);
      const data = await apiRequest<{ students: StudentRecord[] }>(
        `/api/admin/students?${qs.toString()}`
      );
      setStudents(data.students);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load students.');
    } finally {
      setLoading(false);
    }
  }, [search, classFilter, statusFilter, sessionFilter, notify]);

  useEffect(() => {
    loadMeta().catch(() => {});
  }, [loadMeta]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadStudents();
    }, 150);
    return () => clearTimeout(t);
  }, [loadStudents]);

  useEffect(() => {
    if (focusSearchSignal > 0) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [focusSearchSignal]);

  const openAdd = () => {
    if (onOpenAdmissionForm) {
      onOpenAdmissionForm();
      return;
    }
    const curSess = sessions.find((s) => s.is_current) || sessions[0];
    setEditing(null);
    setModalUsernameEdited(false);
    setModalAutoPassword(true);
    setForm({
      fullName: '',
      admissionNumber: '',
      admissionDate: '',
      classId: classes[0] ? String(classes[0].id) : '',
      sectionId: '',
      rollNumber: '',
      academicSessionId: curSess ? String(curSess.id) : '',
      dateOfBirth: '',
      gender: '',
      guardianName: '',
      motherName: '',
      guardianPhone: '',
      previousSchool: '',
      address: '',
      username: '',
      password: '',
      status: 'ACTIVE',
      photoDataUrl: '',
    });
    setFormOpen(true);
  };

  const openEdit = (st: StudentRecord) => {
    setEditing(st);
    setModalUsernameEdited(true);
    setModalAutoPassword(false);
    setForm({
      fullName: st.full_name,
      admissionNumber: st.admission_number,
      admissionDate: st.admission_date || '',
      classId: st.current_class_id ? String(st.current_class_id) : '',
      sectionId: st.current_section_id ? String(st.current_section_id) : '',
      rollNumber: st.current_roll_number ? String(st.current_roll_number) : '',
      academicSessionId: '',
      dateOfBirth: st.date_of_birth || '',
      gender: st.gender || '',
      guardianName: st.guardian_name || '',
      motherName: st.mother_name || '',
      guardianPhone: st.guardian_phone || '',
      previousSchool: st.previous_school || '',
      address: st.address || '',
      username: st.username,
      password: '',
      status: st.status,
      photoDataUrl: '',
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await apiRequest(`/api/admin/students/${editing.id}`, {
          method: 'PUT',
          body: {
            fullName: form.fullName,
            admissionNumber: form.admissionNumber,
            admissionDate: form.admissionDate || null,
            classId: Number(form.classId),
            sectionId: form.sectionId ? Number(form.sectionId) : null,
            rollNumber: Number(form.rollNumber),
            dateOfBirth: form.dateOfBirth || null,
            gender: form.gender || null,
            guardianName: form.guardianName,
            motherName: form.motherName,
            guardianPhone: form.guardianPhone,
            previousSchool: form.previousSchool,
            address: form.address,
            username: form.username,
            status: form.status,
          },
        });
        if (form.photoDataUrl) {
          await apiRequest(`/api/admin/students/${editing.id}/photo`, {
            method: 'POST',
            body: { photoDataUrl: form.photoDataUrl },
          });
          bumpMediaVersion();
        }
        notify('success', `Updated student "${form.fullName}".`);
      } else {
        await apiRequest('/api/admin/students', {
          method: 'POST',
          body: {
            fullName: form.fullName,
            admissionNumber: form.admissionNumber,
            admissionDate: form.admissionDate || null,
            classId: Number(form.classId),
            sectionId: form.sectionId ? Number(form.sectionId) : null,
            rollNumber: form.rollNumber ? Number(form.rollNumber) : undefined,
            academicSessionId: form.academicSessionId ? Number(form.academicSessionId) : undefined,
            dateOfBirth: form.dateOfBirth || null,
            gender: form.gender || null,
            guardianName: form.guardianName,
            motherName: form.motherName,
            guardianPhone: form.guardianPhone,
            previousSchool: form.previousSchool,
            address: form.address,
            username: (
              form.username.trim() ||
              buildStudentUsernameCandidate(form.fullName, form.admissionNumber)
            ).toLowerCase(),
            autoUsername: !modalUsernameEdited,
            password: (modalAutoPassword
              ? buildDefaultStudentPassword(form.admissionNumber)
              : form.password
            ).toLowerCase(),
            photoDataUrl: form.photoDataUrl || undefined,
          },
        });
        bumpMediaVersion();
        notify('success', `Added student "${form.fullName}".`);
      }
      setFormOpen(false);
      await loadStudents();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save student.');
    } finally {
      setSaving(false);
    }
  };

  const openDetail = async (st: StudentRecord) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailData(null);
    try {
      const res = await apiRequest<StudentDetailPayload>(`/api/admin/students/${st.id}`);
      setDetailData(res);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load student profile.');
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDetailPhotoUpload = async (file: File, studentId: number) => {
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      await apiRequest(`/api/admin/students/${studentId}/photo`, {
        method: 'POST',
        body: { photoDataUrl: dataUrl },
      });
      bumpMediaVersion();
      notify('success', 'Student photograph updated.');
      const refreshed = await apiRequest<StudentDetailPayload>(`/api/admin/students/${studentId}`);
      setDetailData(refreshed);
      loadStudents();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to upload photograph.');
    }
  };

  const handleDetailPhotoRemove = async (studentId: number) => {
    try {
      await apiRequest(`/api/admin/students/${studentId}/photo`, { method: 'DELETE' });
      bumpMediaVersion();
      notify('success', 'Student photograph removed.');
      const refreshed = await apiRequest<StudentDetailPayload>(`/api/admin/students/${studentId}`);
      setDetailData(refreshed);
      loadStudents();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to remove photograph.');
    }
  };

  const handleToggleStatus = async () => {
    if (!statusTarget) return;
    const nextStatus = statusTarget.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await apiRequest(`/api/admin/students/${statusTarget.id}/status`, {
        method: 'POST',
        body: { status: nextStatus },
      });
      notify(
        'success',
        `${statusTarget.full_name} is now ${nextStatus === 'ACTIVE' ? 'active' : 'inactive'}.`
      );
      setStatusTarget(null);
      loadStudents();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await apiRequest(`/api/admin/users/${resetTarget.user_id}/reset-password`, {
        method: 'POST',
        body: { newPassword },
      });
      notify('success', `Password reset for ${resetTarget.username}.`);
      setResetTarget(null);
      setNewPassword('');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Password reset failed.');
    }
  };

  const handleDownloadTemplate = () => {
    const template =
      'Full Name,Admission Number,Class,Section,Roll Number,Date of Birth,Gender,Parent/Guardian Name,Parent Contact Number,Address,Username,Password\r\n' +
      'Dilshad Ansari,160,Class 2,,1,,,Ashik Ansari,8871621875,,dilshad,kgn160\r\n';
    const blob = new Blob(['\uFEFF' + template], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'berma-students-import-template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportCsv = async () => {
    if (!csvText.trim()) return;
    setImporting(true);
    setImportResult(null);
    try {
      const res = await apiRequest<{
        importedCount: number;
        errors: Array<{ row: number; reason: string }>;
      }>('/api/admin/students/import/csv', {
        method: 'POST',
        body: {
          csvText,
          academicSessionId: importSessionId ? Number(importSessionId) : undefined,
        },
      });
      setImportResult(res);
      if (res.importedCount > 0) {
        notify('success', `Imported ${res.importedCount} student(s).`);
        loadStudents();
      }
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'CSV import failed.');
    } finally {
      setImporting(false);
    }
  };

  const selectedFormClass = classes.find((c) => String(c.id) === form.classId);
  const availableSections = selectedFormClass?.sections.filter((s) => s.is_active) ?? [];
  const schoolLogoUrl = brand.hasCustomLogo
    ? `/api/media/school-logo?v=${brand.logoVersion}`
    : DEFAULT_CREST_URL;

  return (
    <div>
      <PageHeader
        title="Students"
        description="Manage student profiles, photographs, enrollments, and login accounts."
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                setCsvText('');
                setImportResult(null);
                setImportOpen(true);
              }}
              className={secondaryBtnClass}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import CSV</span>
            </button>
            <button
              type="button"
              onClick={() =>
                downloadProtectedFile(
                  `/api/admin/students/export/csv${classFilter ? `?classId=${classFilter}` : ''}`,
                  'berma-students.csv'
                ).catch((e) => notify('error', e.message))
              }
              className={secondaryBtnClass}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button type="button" onClick={openAdd} className={greenBtnClass}>
              <Plus className="w-3.5 h-3.5" />
              <span>Add New Student Admission</span>
            </button>
          </>
        }
      />

      {/* Search & Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 mb-4 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by student name, father's name, admission no., mobile, username, or roll no..."
            className={`${inputClass} pl-9 py-1.5 text-xs`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
            aria-label="Filter by class"
          >
            <option value="">All Classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
            aria-label="Filter by academic session"
          >
            <option value="">Current Profiles</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                Session {s.name}
              </option>
            ))}
          </select>
          <div className="flex items-center p-0.5 bg-slate-100 rounded-md border border-slate-200">
            {(['ALL', 'ACTIVE', 'INACTIVE'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'ALL' ? 'All' : st === 'ACTIVE' ? 'Active' : 'Inactive'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Horizontal One-Row-Per-Student Table */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : students.length === 0 ? (
        <EmptyState
          title="No students found"
          description={
            search || classFilter || statusFilter !== 'ALL'
              ? 'No student records match your current search or filters.'
              : classes.length === 0 || sessions.length === 0
              ? 'Create an academic session and at least one class before adding students.'
              : 'Add your first student record manually or import a CSV spreadsheet.'
          }
          actionLabel={classes.length > 0 && sessions.length > 0 ? 'Add Student' : undefined}
          onAction={classes.length > 0 && sessions.length > 0 ? openAdd : undefined}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Student Name</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Father&apos;s Name</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Phone</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Class</th>
                  <th className="px-4 py-3 text-right font-semibold whitespace-nowrap">Roll Number</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Admission Number</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Username</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 text-right font-semibold whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {students.map((st) => (
                  <tr key={st.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded overflow-hidden border border-slate-200 shrink-0 bg-slate-100">
                          <ProtectedImage
                            src={`/api/media/students/${st.id}`}
                            alt={st.full_name}
                            hasImage={Boolean(st.has_photo)}
                            version={mediaVersion}
                            fallbackLogoSrc={schoolLogoUrl}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => openDetail(st)}
                          className="font-medium text-slate-900 hover:text-[#143554] hover:underline text-left"
                        >
                          {st.full_name}
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                      {st.guardian_name || '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {st.guardian_phone || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                      {st.class_name || '—'}
                      {st.section_name ? ` — ${st.section_name}` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {st.current_roll_number ?? '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {st.admission_number}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                      {st.username}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <StatusText status={st.status} />
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3 text-xs font-medium">
                        <button
                          type="button"
                          onClick={() => openDetail(st)}
                          className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
                          title="View profile and photograph"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(st)}
                          className="text-[#143554] hover:underline inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(st);
                            setNewPassword('');
                          }}
                          className="text-slate-600 hover:text-slate-900"
                          title="Reset student password"
                        >
                          Reset PW
                        </button>
                        <button
                          type="button"
                          onClick={() => setStatusTarget(st)}
                          className={
                            st.status === 'ACTIVE'
                              ? 'text-red-700 hover:underline'
                              : 'text-emerald-700 hover:underline'
                          }
                        >
                          {st.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 font-mono tabular-nums">
            Showing {students.length} {students.length === 1 ? 'student' : 'students'}
          </div>
        </div>
      )}

      {/* Add / Edit Student Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit Student — ${editing.full_name}` : 'Add New Student'}
        subtitle={
          editing
            ? `Student ID: ${editing.student_code}`
            : 'Creates student profile, current session enrollment, and login account.'
        }
      >
        <div className="flex items-center gap-3 pb-3 mb-4 border-b border-slate-200">
          <SchoolLogo
            hasCustomLogo={brand.hasCustomLogo}
            logoVersion={brand.logoVersion}
            size="md"
            className="border-emerald-600/50"
          />
          <div>
            <p className="font-display text-sm font-bold text-[#0B2239]">KGN ACADEMY · BERMA</p>
            <p className="text-[11px] text-slate-500">
              {brand.schoolAddress || 'Raza Nagar, Berma, Babhandih, Palamu, Jharkhand, 822110'}
            </p>
          </div>
        </div>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Full Name *</label>
              <input
                type="text"
                required
                value={form.fullName}
                onChange={(e) => {
                  const val = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    fullName: val,
                    username:
                      !editing && !modalUsernameEdited
                        ? buildStudentUsernameCandidate(val, prev.admissionNumber)
                        : prev.username,
                  }));
                }}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Admission Number *</label>
              <input
                type="text"
                required
                value={form.admissionNumber}
                onChange={(e) => {
                  const val = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    admissionNumber: val,
                    username:
                      !editing && !modalUsernameEdited
                        ? buildStudentUsernameCandidate(prev.fullName, val)
                        : prev.username,
                    password:
                      !editing && modalAutoPassword
                        ? buildDefaultStudentPassword(val)
                        : prev.password,
                  }));
                }}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Admission Date</label>
              <input
                type="date"
                value={form.admissionDate}
                onChange={(e) => setForm({ ...form, admissionDate: e.target.value })}
                className={inputClass}
              />
            </div>
            {!editing && (
              <div>
                <label className={labelClass}>Academic Session *</label>
                <select
                  required
                  value={form.academicSessionId}
                  onChange={(e) => setForm({ ...form, academicSessionId: e.target.value })}
                  className={inputClass}
                >
                  <option value="">Select session</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.is_current ? '(Current)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className={labelClass}>Class *</label>
              <select
                required
                value={form.classId}
                onChange={(e) => setForm({ ...form, classId: e.target.value, sectionId: '' })}
                className={inputClass}
              >
                <option value="">Select class</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Section</label>
              <select
                value={form.sectionId}
                onChange={(e) => setForm({ ...form, sectionId: e.target.value })}
                className={inputClass}
              >
                <option value="">No Section</option>
                {availableSections.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    Section {sec.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Roll Number *</label>
              <input
                type="number"
                required
                min={1}
                step={1}
                value={form.rollNumber}
                onChange={(e) => setForm({ ...form, rollNumber: e.target.value })}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
            <div>
              <label className={labelClass}>Date of Birth</label>
              <input
                type="date"
                value={form.dateOfBirth}
                onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Gender</label>
              <select
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value })}
                className={inputClass}
              >
                <option value="">Not specified</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Father&apos;s Name</label>
              <input
                type="text"
                value={form.guardianName}
                onChange={(e) => setForm({ ...form, guardianName: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Mother&apos;s Name</label>
              <input
                type="text"
                value={form.motherName}
                onChange={(e) => setForm({ ...form, motherName: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Mobile Number</label>
              <input
                type="text"
                value={form.guardianPhone}
                onChange={(e) => setForm({ ...form, guardianPhone: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Previous School Name</label>
              <input
                type="text"
                value={form.previousSchool}
                onChange={(e) => setForm({ ...form, previousSchool: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label className={labelClass}>Complete Address</label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className={inputClass}
            />
          </div>

          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Login Username * (lowercase name)</label>
              <input
                type="text"
                required
                value={form.username}
                onChange={(e) => {
                  setModalUsernameEdited(true);
                  setForm({ ...form, username: e.target.value.toLowerCase() });
                }}
                placeholder="e.g., dilshad"
                className={`${inputClass} font-mono lowercase`}
              />
            </div>
            {!editing ? (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-700">
                    Initial Password * (lowercase)
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={modalAutoPassword}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setModalAutoPassword(checked);
                        if (checked) {
                          setForm((prev) => ({
                            ...prev,
                            password: buildDefaultStudentPassword(prev.admissionNumber),
                          }));
                        }
                      }}
                      className="rounded border-slate-300 accent-[#15803D]"
                    />
                    <span>Auto: kgn + Adm No.</span>
                  </label>
                </div>
                <input
                  type={modalAutoPassword ? 'text' : 'password'}
                  required
                  minLength={4}
                  disabled={modalAutoPassword}
                  value={
                    modalAutoPassword
                      ? buildDefaultStudentPassword(form.admissionNumber)
                      : form.password
                  }
                  onChange={(e) => setForm({ ...form, password: e.target.value.toLowerCase() })}
                  placeholder="e.g., kgn160"
                  className={`${inputClass} font-mono lowercase`}
                />
              </div>
            ) : (
              <div>
                <label className={labelClass}>Account Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className={inputClass}
                >
                  <option value="ACTIVE">Active</option>
                  <option value="INACTIVE">Inactive</option>
                  <option value="ALUMNI">Alumni</option>
                </select>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100">
            <label className={labelClass}>
              Student Photograph (PNG, JPEG, or WebP — max 2 MB)
            </label>
            <div className="flex items-center gap-4">
              {form.photoDataUrl ? (
                <img
                  src={form.photoDataUrl}
                  alt="Preview"
                  className="w-16 h-20 object-cover rounded border border-slate-300"
                />
              ) : editing?.has_photo ? (
                <div className="w-16 h-20 rounded overflow-hidden border border-slate-300">
                  <ProtectedImage
                    src={`/api/media/students/${editing.id}`}
                    alt={editing.full_name}
                    hasImage={true}
                    version={mediaVersion}
                  />
                </div>
              ) : null}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const dataUrl = await readImageFileAsDataUrl(file);
                    setForm((prev) => ({ ...prev, photoDataUrl: dataUrl }));
                  } catch (err: unknown) {
                    notify('error', err instanceof Error ? err.message : 'Invalid image file.');
                  }
                }}
                className="text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-white file:text-slate-700 hover:file:bg-slate-50"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setFormOpen(false)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClass}>
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Student'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Student Profile & Photograph Detail Modal */}
      <Modal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detailData?.student.full_name || 'Student Profile'}
        subtitle={
          detailData
            ? `${detailData.student.student_code} · Admission ${detailData.student.admission_number}`
            : ''
        }
        maxWidthClass="max-w-3xl"
      >
        {detailLoading || !detailData ? (
          <div className="py-10 text-center text-xs text-slate-500">Loading profile...</div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row gap-6">
              <div className="shrink-0 flex flex-col items-center gap-2">
                <div className="w-28 h-36 rounded-md overflow-hidden border border-slate-300 bg-slate-50">
                  <ProtectedImage
                    src={`/api/media/students/${detailData.student.id}`}
                    alt={detailData.student.full_name}
                    hasImage={Boolean(detailData.student.has_photo)}
                    version={mediaVersion}
                    fallbackLogoSrc={schoolLogoUrl}
                    placeholderLabel="No Photo"
                  />
                </div>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleDetailPhotoUpload(file, detailData.student.id);
                    e.target.value = '';
                  }}
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                  >
                    <Camera className="w-3 h-3" />
                    <span>{detailData.student.has_photo ? 'Change' : 'Upload'}</span>
                  </button>
                  {Boolean(detailData.student.has_photo) && (
                    <button
                      type="button"
                      onClick={() => handleDetailPhotoRemove(detailData.student.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50"
                      aria-label="Remove photograph"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs">
                <div>
                  <p className="text-slate-500">Current Class</p>
                  <p className="font-medium text-slate-900 mt-0.5">
                    {detailData.student.class_name || '—'}
                    {detailData.student.section_name ? ` — ${detailData.student.section_name}` : ''}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Current Roll Number</p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {detailData.student.current_roll_number ?? '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Username</p>
                  <p className="font-mono text-slate-800 mt-0.5">{detailData.student.username}</p>
                </div>
                <div>
                  <p className="text-slate-500">Status</p>
                  <div className="mt-0.5">
                    <StatusText status={detailData.student.status} />
                  </div>
                </div>
                <div>
                  <p className="text-slate-500">Date of Birth</p>
                  <p className="text-slate-800 mt-0.5">{formatDate(detailData.student.date_of_birth)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Gender</p>
                  <p className="text-slate-800 mt-0.5">{detailData.student.gender || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Father&apos;s Name</p>
                  <p className="text-slate-800 mt-0.5">{detailData.student.guardian_name || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Mother&apos;s Name</p>
                  <p className="text-slate-800 mt-0.5">{detailData.student.mother_name || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Mobile Number</p>
                  <p className="font-mono text-slate-800 mt-0.5">
                    {detailData.student.guardian_phone || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Admission Date</p>
                  <p className="text-slate-800 mt-0.5">
                    {formatDate(detailData.student.admission_date || null)}
                  </p>
                </div>
                <div className="col-span-1 sm:col-span-2">
                  <p className="text-slate-500">Previous School</p>
                  <p className="text-slate-800 mt-0.5">
                    {detailData.student.previous_school || '—'}
                  </p>
                </div>
                <div className="col-span-1 sm:col-span-2">
                  <p className="text-slate-500">Complete Address</p>
                  <p className="text-slate-800 mt-0.5 break-words">{detailData.student.address || '—'}</p>
                </div>
              </div>
            </div>

            {/* Historical Enrollments */}
            <div className="pt-4 border-t border-slate-200">
              <h3 className="text-xs font-semibold text-slate-900 mb-2">
                Session Enrollment History (Preserved)
              </h3>
              {detailData.enrollments.length === 0 ? (
                <p className="text-xs text-slate-500">No enrollment records.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Session</th>
                        <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Class</th>
                        <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Roll Number</th>
                        <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detailData.enrollments.map((en) => (
                        <tr key={en.id}>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">{en.session_name}</td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {en.class_name}
                            {en.section_name ? ` — ${en.section_name}` : ''}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{en.roll_number}</td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <StatusText status={en.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Historical Examination Results */}
            <div className="pt-4 border-t border-slate-200">
              <h3 className="text-xs font-semibold text-slate-900 mb-2">Examination Results History</h3>
              {detailData.results.length === 0 ? (
                <p className="text-xs text-slate-500">No approved or published results yet.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Session</th>
                        <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Examination</th>
                        <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Class</th>
                        <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Roll</th>
                        <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Percentage</th>
                        <th className="px-3 py-2 text-center font-medium whitespace-nowrap">Rank</th>
                        <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detailData.results.map((r) => (
                        <tr key={r.id}>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">{r.session_name}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{r.examination_name}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{r.class_name}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                            {r.snapshot_roll_number}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatPercent(r.overall_percentage)} ({r.final_grade})
                          </td>
                          <td className="px-3 py-2 text-center font-mono tabular-nums whitespace-nowrap">
                            {r.merit_rank ? `#${r.merit_rank}` : '—'}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <StatusText status={r.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Deactivate / Activate Confirmation */}
      <ConfirmDialog
        open={Boolean(statusTarget)}
        onClose={() => setStatusTarget(null)}
        onConfirm={handleToggleStatus}
        title={
          statusTarget?.status === 'ACTIVE' ? 'Deactivate Student Account' : 'Activate Student Account'
        }
        message={
          statusTarget?.status === 'ACTIVE'
            ? `Deactivate ${statusTarget.full_name} (${statusTarget.admission_number})? They will no longer be able to sign in. All historical marks, results, and enrollment records will remain preserved.`
            : `Reactivate ${statusTarget?.full_name}'s student account and restore login access?`
        }
        confirmLabel={statusTarget?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
        tone={statusTarget?.status === 'ACTIVE' ? 'danger' : 'primary'}
      />

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title="Reset Student Password"
        subtitle={resetTarget ? `${resetTarget.full_name} (${resetTarget.username})` : ''}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            Set a temporary password (minimum 8 characters). Active student sessions will be signed out
            immediately, and the student will be prompted to change their password after signing in.
          </p>
          <div>
            <label className={labelClass}>New Temporary Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={() => setResetTarget(null)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" className={primaryBtnClass}>
              <KeyRound className="w-3.5 h-3.5" />
              <span>Reset Password</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* CSV Import Modal */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Students from Excel / CSV"
        subtitle="Bulk-create student accounts and enrollments without overwriting existing records."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Required: Full Name, Admission Number, Class, Roll Number. Username uses lowercase
              name only (e.g., dilshad) and Password uses lowercase kgn + Admission No. (e.g.,
              kgn160) automatically when blank.
            </span>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="text-[#143554] font-medium hover:underline whitespace-nowrap"
            >
              Download CSV template
            </button>
          </div>
          <div>
            <label className={labelClass}>Target Academic Session</label>
            <select
              value={importSessionId}
              onChange={(e) => setImportSessionId(e.target.value)}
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
            <label className={labelClass}>Upload CSV File</label>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                f.text().then(setCsvText).catch(() => notify('error', 'Failed to read CSV file.'));
              }}
              className="text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-white file:text-slate-700 hover:file:bg-slate-50"
            />
          </div>
          <div>
            <label className={labelClass}>Or Paste CSV Content</label>
            <textarea
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Full Name,Admission Number,Class,Section,Roll Number,Date of Birth,Gender,Parent/Guardian Name,Parent Contact Number,Address,Username,Password"
              className={`${inputClass} font-mono text-xs`}
            />
          </div>

          {importResult && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-2">
              <p className="font-semibold text-slate-900">
                Imported {importResult.importedCount} student(s) · {importResult.errors.length} skipped
              </p>
              {importResult.errors.length > 0 && (
                <ul className="max-h-36 overflow-y-auto space-y-1 text-red-700">
                  {importResult.errors.map((e, i) => (
                    <li key={i}>
                      Row {e.row}: {e.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={() => setImportOpen(false)} className={secondaryBtnClass}>
              Close
            </button>
            <button
              type="button"
              onClick={handleImportCsv}
              disabled={importing || !csvText.trim()}
              className={primaryBtnClass}
            >
              {importing ? 'Importing...' : 'Run Import'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
