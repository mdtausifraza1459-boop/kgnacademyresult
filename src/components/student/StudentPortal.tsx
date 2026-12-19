import React, { useCallback, useEffect, useState } from 'react';
import { Award, Download, Eye, EyeOff, FileText, KeyRound, Pencil, Printer, Save, Trash2, Upload } from 'lucide-react';
import { apiRequest, formatDate, formatNum, formatPercent, readImageFileAsDataUrl } from '../../lib/api';
import { downloadReportCardsPdf, printReportCardsWithFallback } from '../../lib/reportCardPdf';
import { useAuth } from '../../context/AuthContext';
import type { ReportCardPayload } from '../../types';
import { ProtectedImage } from '../ProtectedImage';
import { ReportCardSheet } from '../ReportCardSheet';
import {
  DEFAULT_CREST_URL,
  EmptyState,
  PageHeader,
  SchoolLogo,
  StatusText,
  greenBtnClass,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

interface StudentProfileData {
  profile: {
    id: number;
    student_code: string;
    full_name: string;
    admission_number: string;
    current_roll_number: number | null;
    date_of_birth: string | null;
    gender: string | null;
    guardian_name: string;
    guardian_phone: string;
    address: string;
    status: string;
    class_name: string | null;
    section_name: string | null;
    username: string;
    has_photo: number;
  };
  enrollments: Array<{
    id: number;
    academic_session_id: number;
    session_name: string;
    class_name: string;
    section_name: string | null;
    roll_number: number;
    status: string;
  }>;
}

interface PublishedResultRow {
  id: number;
  examination_id: number;
  academic_session_id: number;
  class_id: number;
  roll_number: number;
  total_max_marks: number;
  total_obtained_marks: number;
  overall_percentage: number;
  final_grade: string;
  pass_fail_status: 'PASS' | 'FAIL';
  subject_count: number;
  merit_rank: number | null;
  class_total_ranked: number;
  published_at: string | null;
  examination_name: string;
  exam_type: 'HALF_YEARLY' | 'SECOND_EXAM' | 'ANNUAL';
  session_name: string;
  class_name: string;
  section_name: string | null;
}

export const StudentPortal: React.FC<{
  activeTab: string;
  onNavigate: (tab: string) => void;
}> = ({ activeTab, onNavigate }) => {
  const { notify, brand, mediaVersion, bumpMediaVersion, markPasswordChanged, updateUserFullName } =
    useAuth();
  const [profileData, setProfileData] = useState<StudentProfileData | null>(null);
  const [results, setResults] = useState<PublishedResultRow[]>([]);
  const [examFilter, setExamFilter] = useState<'ALL' | 'HALF_YEARLY' | 'SECOND_EXAM' | 'ANNUAL'>('ALL');
  const [selectedResultKey, setSelectedResultKey] = useState('');
  const [reportCard, setReportCard] = useState<ReportCardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [cardLoading, setCardLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [profileForm, setProfileForm] = useState({
    fullName: '',
    dateOfBirth: '',
    gender: '',
    guardianName: '',
    guardianPhone: '',
    address: '',
  });

  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [showPwFields, setShowPwFields] = useState(false);
  const [savingPw, setSavingPw] = useState(false);

  const syncProfileForm = useCallback((p: StudentProfileData['profile']) => {
    setProfileForm({
      fullName: p.full_name || '',
      dateOfBirth: p.date_of_birth ? p.date_of_birth.slice(0, 10) : '',
      gender: p.gender || '',
      guardianName: p.guardian_name || '',
      guardianPhone: p.guardian_phone || '',
      address: p.address || '',
    });
  }, []);

  const loadBase = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, rRes] = await Promise.all([
        apiRequest<StudentProfileData>('/api/student/profile'),
        apiRequest<{ results: PublishedResultRow[] }>('/api/student/results'),
      ]);
      setProfileData(pRes);
      if (pRes.profile) syncProfileForm(pRes.profile);
      setResults(rRes.results);
      if (rRes.results[0]) {
        const key = `${rRes.results[0].academic_session_id}:${rRes.results[0].examination_id}`;
        setSelectedResultKey((prev) => prev || key);
      }
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load student data.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (!selectedResultKey) {
      setReportCard(null);
      return;
    }
    const [sessId, examId] = selectedResultKey.split(':');
    if (!sessId || !examId) return;
    setCardLoading(true);
    apiRequest<{ reportCard: ReportCardPayload }>(
      `/api/student/report-card?academicSessionId=${sessId}&examinationId=${examId}`
    )
      .then((res) => setReportCard(res.reportCard))
      .catch(() => setReportCard(null))
      .finally(() => setCardLoading(false));
  }, [selectedResultKey]);

  const handlePasswordChange = async (e: React.FormEvent) => {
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
      notify('success', 'Your password has been updated.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSavingPw(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await apiRequest<{ ok: boolean; fullName: string }>('/api/student/profile', {
        method: 'PUT',
        body: {
          fullName: profileForm.fullName.trim(),
          dateOfBirth: profileForm.dateOfBirth,
          gender: profileForm.gender,
          guardianName: profileForm.guardianName.trim(),
          guardianPhone: profileForm.guardianPhone.trim(),
          address: profileForm.address.trim(),
        },
      });
      if (res.fullName) updateUserFullName(res.fullName);
      setEditingProfile(false);
      notify('success', 'Your profile details have been updated.');
      await loadBase();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePhotoUpload = async (file: File) => {
    setPhotoBusy(true);
    try {
      const photoDataUrl = await readImageFileAsDataUrl(file);
      await apiRequest('/api/student/profile/photo', {
        method: 'POST',
        body: { photoDataUrl },
      });
      bumpMediaVersion();
      notify('success', 'Profile photo updated.');
      await loadBase();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to upload photo.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handlePhotoRemove = async () => {
    setPhotoBusy(true);
    try {
      await apiRequest('/api/student/profile/photo', { method: 'DELETE' });
      bumpMediaVersion();
      notify('success', 'Profile photo removed.');
      await loadBase();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to remove photo.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const schoolLogoUrl = brand.hasCustomLogo
    ? `/api/media/school-logo?v=${brand.logoVersion}`
    : DEFAULT_CREST_URL;

  if (activeTab === 'profile') {
    const p = profileData?.profile;
    const latestResult = results[0] ?? null;
    return (
      <div className="space-y-6">
        <PageHeader
          title="My Profile & Dashboard"
          description="Your KGN Academy student dashboard, academic profile, and password settings."
          actions={
            <>
              <button
                type="button"
                onClick={() => onNavigate('results')}
                className={secondaryBtnClass}
              >
                <Award className="w-3.5 h-3.5" aria-hidden="true" />
                <span>My Results</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('report-card')}
                className={greenBtnClass}
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Report Card</span>
              </button>
            </>
          }
        />
        {loading || !p ? (
          <div className="h-48 bg-white border border-slate-200 rounded-lg animate-pulse" />
        ) : (
          <>
            {/* Official KGN Academy Student Dashboard Banner */}
            <section className="bg-[#0B2239] text-white rounded-lg border-b-[4px] border-[#16A34A] px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 shadow-sm">
              <div className="flex items-center gap-3 sm:gap-3.5 min-w-0">
                <div className="w-12 h-12 rounded-full bg-white p-0.5 ring-2 ring-[#22C55E] shrink-0 flex items-center justify-center">
                  <SchoolLogo
                    hasCustomLogo={brand.hasCustomLogo}
                    logoVersion={brand.logoVersion}
                    size="md"
                    className="w-full h-full border-0 p-0"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-300">
                    KGN ACADEMY · STUDENT DASHBOARD
                  </p>
                  <p className="font-display text-lg font-bold text-white truncate">
                    {p.full_name}
                  </p>
                  <p className="text-xs text-slate-300 truncate">
                    Username: <span className="font-mono text-emerald-300">{p.username}</span> · Adm. No.{' '}
                    <span className="font-mono">{p.admission_number}</span>
                  </p>
                </div>
              </div>
              <div className="text-left sm:text-right text-xs text-slate-300 shrink-0">
                <p className="font-medium text-white">
                  {p.class_name || '—'}
                  {p.section_name ? ` — ${p.section_name}` : ''}
                </p>
                <p className="font-mono tabular-nums text-[11px] text-emerald-300">
                  Roll No. {p.current_roll_number ?? '—'}
                </p>
              </div>
            </section>

            {/* Quick Student Dashboard Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                  Current Class &amp; Roll
                </p>
                <p className="font-display text-lg font-bold text-[#0B2239] mt-1">
                  {p.class_name || '—'}
                  {p.section_name ? ` — ${p.section_name}` : ''}
                </p>
                <p className="text-xs text-slate-600 font-mono tabular-nums mt-0.5">
                  Roll No. {p.current_roll_number ?? '—'} · Adm. No. {p.admission_number}
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
                <div>
                  <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                    Published Results
                  </p>
                  <p className="font-display text-lg font-bold text-[#0B2239] mt-1 tabular-nums">
                    {results.length} {results.length === 1 ? 'Examination' : 'Examinations'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('results')}
                  className="mt-1.5 text-left text-xs font-semibold text-[#15803D] hover:underline cursor-pointer"
                >
                  Open My Results →
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
                <div>
                  <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                    Latest Result Summary
                  </p>
                  <p className="font-display text-lg font-bold text-[#0B2239] mt-1 tabular-nums">
                    {latestResult
                      ? `${formatPercent(latestResult.overall_percentage)} (${latestResult.final_grade})`
                      : 'Awaiting Publication'}
                  </p>
                </div>
                <p className="text-xs text-slate-500 mt-1 truncate">
                  {latestResult ? latestResult.examination_name : 'Published exam results appear here'}
                </p>
              </div>
            </div>

            <section className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 flex flex-col sm:flex-row gap-5 sm:gap-6">
              <div className="flex flex-col items-center gap-2 shrink-0 mx-auto sm:mx-0">
                <div className="w-32 h-40 rounded-md overflow-hidden border border-slate-300 bg-slate-50">
                  <ProtectedImage
                    src={`/api/media/students/${p.id}`}
                    alt={`Photograph of ${p.full_name}`}
                    hasImage={Boolean(p.has_photo)}
                    version={mediaVersion}
                    fallbackLogoSrc={schoolLogoUrl}
                    placeholderLabel="KGN Academy"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#0B2239] bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded cursor-pointer">
                    <Upload className="w-3 h-3" />
                    <span>{photoBusy ? 'Saving...' : p.has_photo ? 'Change Photo' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={photoBusy}
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handlePhotoUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {Boolean(p.has_photo) && (
                    <button
                      type="button"
                      disabled={photoBusy}
                      onClick={handlePhotoRemove}
                      className="inline-flex items-center p-1 text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 cursor-pointer"
                      aria-label="Remove profile photo"
                      title="Remove Photo"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 space-y-4">
                <div className="pb-3 border-b border-slate-100 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-xl font-bold text-slate-900">{p.full_name}</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      <span className="font-mono">{p.student_code}</span>
                      <span className="mx-2 text-slate-300">·</span>
                      <span>
                        {p.class_name || '—'}
                        {p.section_name ? `, Section ${p.section_name}` : ''}
                      </span>
                      <span className="mx-2 text-slate-300">·</span>
                      <StatusText status={p.status} />
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (editingProfile) {
                        syncProfileForm(p);
                        setEditingProfile(false);
                      } else {
                        syncProfileForm(p);
                        setEditingProfile(true);
                      }
                    }}
                    className={editingProfile ? secondaryBtnClass : primaryBtnClass}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{editingProfile ? 'Cancel Edit' : 'Edit Profile'}</span>
                  </button>
                </div>

                {editingProfile ? (
                  <form onSubmit={handleSaveProfile} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="sm:col-span-2">
                        <label htmlFor="stu-edit-name" className={labelClass}>
                          Full Name *
                        </label>
                        <input
                          id="stu-edit-name"
                          type="text"
                          required
                          minLength={2}
                          maxLength={100}
                          value={profileForm.fullName}
                          onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="stu-edit-dob" className={labelClass}>
                          Date of Birth
                        </label>
                        <input
                          id="stu-edit-dob"
                          type="date"
                          value={profileForm.dateOfBirth}
                          onChange={(e) =>
                            setProfileForm({ ...profileForm, dateOfBirth: e.target.value })
                          }
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="stu-edit-gender" className={labelClass}>
                          Gender
                        </label>
                        <select
                          id="stu-edit-gender"
                          value={profileForm.gender}
                          onChange={(e) => setProfileForm({ ...profileForm, gender: e.target.value })}
                          className={inputClass}
                        >
                          <option value="">Select</option>
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="stu-edit-gname" className={labelClass}>
                          Parent / Guardian Name
                        </label>
                        <input
                          id="stu-edit-gname"
                          type="text"
                          maxLength={100}
                          value={profileForm.guardianName}
                          onChange={(e) =>
                            setProfileForm({ ...profileForm, guardianName: e.target.value })
                          }
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="stu-edit-gphone" className={labelClass}>
                          Parent Contact
                        </label>
                        <input
                          id="stu-edit-gphone"
                          type="text"
                          maxLength={30}
                          value={profileForm.guardianPhone}
                          onChange={(e) =>
                            setProfileForm({ ...profileForm, guardianPhone: e.target.value })
                          }
                          className={inputClass}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="stu-edit-addr" className={labelClass}>
                          Address
                        </label>
                        <input
                          id="stu-edit-addr"
                          type="text"
                          maxLength={300}
                          value={profileForm.address}
                          onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })}
                          className={inputClass}
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-slate-100">
                      <p className="text-[11px] text-slate-500">
                        Class, Roll No., and Admission No. are managed by school administration.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            syncProfileForm(p);
                            setEditingProfile(false);
                          }}
                          className={secondaryBtnClass}
                        >
                          Cancel
                        </button>
                        <button type="submit" disabled={savingProfile} className={greenBtnClass}>
                          <Save className="w-3.5 h-3.5" />
                          <span>{savingProfile ? 'Saving...' : 'Save Profile'}</span>
                        </button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-3 text-xs">
                    <div>
                      <p className="text-slate-500">Admission Number</p>
                      <p className="font-mono font-semibold text-slate-900 mt-0.5">
                        {p.admission_number}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Roll Number</p>
                      <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                        {p.current_roll_number ?? '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Login Username</p>
                      <p className="font-mono font-semibold text-[#15803D] mt-0.5">{p.username}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Date of Birth</p>
                      <p className="text-slate-800 mt-0.5">{formatDate(p.date_of_birth)}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Gender</p>
                      <p className="text-slate-800 mt-0.5">{p.gender || '—'}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Parent / Guardian</p>
                      <p className="text-slate-800 mt-0.5">{p.guardian_name || '—'}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Parent Contact</p>
                      <p className="font-mono text-slate-800 mt-0.5">{p.guardian_phone || '—'}</p>
                    </div>
                    <div className="col-span-1 sm:col-span-2">
                      <p className="text-slate-500">Address</p>
                      <p className="text-slate-800 mt-0.5 break-words">{p.address || '—'}</p>
                    </div>
                  </div>
                )}
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Academic Session Enrollments</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">Session</th>
                      <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">Class</th>
                      <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Roll Number</th>
                      <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {profileData.enrollments.map((en) => (
                      <tr key={en.id}>
                        <td className="px-4 py-2.5 font-mono text-slate-900 whitespace-nowrap">{en.session_name}</td>
                        <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                          {en.class_name}
                          {en.section_name ? ` — Section ${en.section_name}` : ''}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {en.roll_number}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <StatusText status={en.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Change Password directly inside My Profile */}
            <section
              id="profile-change-password"
              className="bg-white border border-slate-200 rounded-lg overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Change Account Password</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Username: <span className="font-mono font-medium text-slate-700">{p.username}</span>{' '}
                    · Initial default password is <span className="font-mono">kgn + Admission No.</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPwFields((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D] hover:underline cursor-pointer"
                >
                  {showPwFields ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{showPwFields ? 'Hide Passwords' : 'Show Passwords'}</span>
                </button>
              </div>
              <form onSubmit={handlePasswordChange} className="p-4 sm:p-5 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="profile-cur-pw" className={labelClass}>
                      Current Password
                    </label>
                    <input
                      id="profile-cur-pw"
                      type={showPwFields ? 'text' : 'password'}
                      required
                      value={pwForm.currentPassword}
                      onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                      placeholder="e.g., kgn160"
                      autoComplete="current-password"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="profile-new-pw" className={labelClass}>
                      New Password (min 8 characters)
                    </label>
                    <input
                      id="profile-new-pw"
                      type={showPwFields ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={pwForm.newPassword}
                      onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                      placeholder="Minimum 8 characters"
                      autoComplete="new-password"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="profile-confirm-pw" className={labelClass}>
                      Confirm New Password
                    </label>
                    <input
                      id="profile-confirm-pw"
                      type={showPwFields ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={pwForm.confirmPassword}
                      onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
                      placeholder="Re-enter new password"
                      autoComplete="new-password"
                      className={inputClass}
                    />
                  </div>
                </div>
                <div className="flex justify-end pt-2 border-t border-slate-100">
                  <button type="submit" disabled={savingPw} className={greenBtnClass}>
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{savingPw ? 'Updating Password...' : 'Update Password'}</span>
                  </button>
                </div>
              </form>
            </section>
          </>
        )}
      </div>
    );
  }

  if (activeTab === 'results') {
    const filtered =
      examFilter === 'ALL' ? results : results.filter((r) => r.exam_type === examFilter);
    return (
      <div className="space-y-6">
        <PageHeader
          title="My Examination Results"
          description="Only official published Half-Yearly, Second, and Annual results are shown."
          actions={
            <div className="inline-flex flex-wrap p-0.5 bg-slate-200/70 rounded-md border border-slate-200">
              {(['ALL', 'HALF_YEARLY', 'SECOND_EXAM', 'ANNUAL'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setExamFilter(f)}
                  className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                    examFilter === f ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {f === 'ALL'
                    ? 'All Exams'
                    : f === 'HALF_YEARLY'
                      ? 'Half-Yearly'
                      : f === 'SECOND_EXAM'
                        ? 'Second Exam'
                        : 'Annual'}
                </button>
              ))}
            </div>
          }
        />

        {loading ? (
          <div className="h-40 bg-white border border-slate-200 rounded-lg animate-pulse" />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No published results yet"
            description="Your Half-Yearly, Second, and Annual examination results will appear here once approved and published by BERMA administration."
          />
        ) : (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold">Session</th>
                      <th className="px-4 py-3 text-left font-semibold">Examination</th>
                      <th className="px-4 py-3 text-left font-semibold">Class &amp; Roll</th>
                      <th className="px-4 py-3 text-right font-semibold">Total Marks</th>
                      <th className="px-4 py-3 text-right font-semibold">Overall %</th>
                      <th className="px-4 py-3 text-center font-semibold">Grade</th>
                      <th className="px-4 py-3 text-center font-semibold">Merit Rank</th>
                      <th className="px-4 py-3 text-left font-semibold">Result</th>
                      <th className="px-4 py-3 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filtered.map((r) => {
                      const key = `${r.academic_session_id}:${r.examination_id}`;
                      const isSelected = key === selectedResultKey;
                      return (
                        <tr
                          key={r.id}
                          className={isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/70'}
                        >
                          <td className="px-4 py-2.5 font-mono text-slate-700">{r.session_name}</td>
                          <td className="px-4 py-2.5 font-medium text-slate-900">
                            {r.examination_name}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                            {r.class_name} · Roll{' '}
                            <span className="font-mono tabular-nums">{r.roll_number}</span>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                            {formatNum(r.total_obtained_marks)} / {formatNum(r.total_max_marks)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {formatPercent(r.overall_percentage)}
                          </td>
                          <td className="px-4 py-2.5 text-center font-mono font-semibold">
                            {r.final_grade}
                          </td>
                          <td className="px-4 py-2.5 text-center font-mono font-bold text-[#0F2438] tabular-nums">
                            {r.merit_rank ? `#${r.merit_rank} / ${r.class_total_ranked}` : '—'}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusText status={r.pass_fail_status} />
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-3 font-medium">
                              <button
                                type="button"
                                onClick={() => setSelectedResultKey(key)}
                                className="text-slate-600 hover:text-slate-900"
                              >
                                Breakdown
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedResultKey(key);
                                  onNavigate('report-card');
                                }}
                                className="text-[#143554] hover:underline inline-flex items-center gap-1"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>Report Card</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Subject-wise marks detail with student photograph */}
            {reportCard && (
              <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-12 h-14 rounded overflow-hidden border border-slate-200 bg-slate-50 shrink-0">
                      <ProtectedImage
                        src={`/api/media/students/${reportCard.student.id}`}
                        alt={reportCard.student.fullName}
                        hasImage={reportCard.student.hasPhoto}
                        version={mediaVersion}
                        fallbackLogoSrc={schoolLogoUrl}
                      />
                    </div>
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">
                        {reportCard.examination.name} — Subject-Wise Breakdown
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Session {reportCard.examination.academicSessionName} ·{' '}
                        {reportCard.student.className} · Roll No. {reportCard.student.rollNumber} ·
                        Merit Rank #{reportCard.summary.meritRank} of{' '}
                        {reportCard.summary.classTotalRanked}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('report-card')}
                    className={primaryBtnClass}
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print / Save Report Card</span>
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2.5 text-left font-semibold">Subject</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Maximum Marks</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Marks Obtained</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Percentage (100%)</th>
                        <th className="px-4 py-2.5 text-center font-semibold">Grade</th>
                        <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reportCard.subjects.map((sub) => (
                        <tr key={sub.subjectId}>
                          <td className="px-4 py-2.5 font-medium text-slate-900">
                            {sub.subjectName}
                            {sub.isOptional && (
                              <span className="text-slate-400 font-normal ml-1.5">(Optional)</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                            {formatNum(sub.maxMarks)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {sub.isAbsent ? 'AB' : formatNum(sub.marksObtained)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                            {formatPercent(sub.percentage)}
                          </td>
                          <td className="px-4 py-2.5 text-center font-mono font-semibold">
                            {sub.grade}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusText status={sub.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                      <tr>
                        <td className="px-4 py-2.5">Total</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatNum(reportCard.summary.totalMaxMarks)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatNum(reportCard.summary.totalObtainedMarks)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatPercent(reportCard.summary.overallPercentage)}
                        </td>
                        <td className="px-4 py-2.5 text-center font-mono">
                          {reportCard.summary.finalGrade}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusText status={reportCard.summary.passFailStatus} />
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    );
  }

  const handleDownloadReportPdf = async () => {
    if (!reportCard || exportingPdf) return;
    setExportingPdf(true);
    try {
      const filename = await downloadReportCardsPdf([reportCard], brand.logoVersion);
      notify('success', `Downloaded ${filename}`);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to generate PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrintReport = async () => {
    if (!reportCard || exportingPdf) return;
    setExportingPdf(true);
    try {
      await printReportCardsWithFallback([reportCard], brand.logoVersion, (filename) => {
        notify(
          'info',
          `Browser print dialog is blocked here — downloaded ${filename} so you can print or save it.`
        );
      });
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to print or download PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  if (activeTab === 'report-card') {
    return (
      <div>
        <PageHeader
          title="My Official Report Card"
          description="Download your 1-page A4 PDF directly or print from your browser."
          actions={
            <>
              {results.length > 0 && (
                <select
                  value={selectedResultKey}
                  onChange={(e) => setSelectedResultKey(e.target.value)}
                  className="w-full sm:w-auto max-w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
                  aria-label="Select examination"
                >
                  {results.map((r) => (
                    <option
                      key={r.id}
                      value={`${r.academic_session_id}:${r.examination_id}`}
                    >
                      {r.session_name} — {r.examination_name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                disabled={!reportCard || exportingPdf}
                onClick={handlePrintReport}
                className={secondaryBtnClass}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
              <button
                type="button"
                disabled={!reportCard || exportingPdf}
                onClick={handleDownloadReportPdf}
                className={primaryBtnClass}
              >
                <Download className="w-3.5 h-3.5" />
                <span>{exportingPdf ? 'Preparing PDF...' : 'Save PDF (A4)'}</span>
              </button>
            </>
          }
        />

        {cardLoading ? (
          <div className="h-96 max-w-[210mm] mx-auto bg-white border border-slate-200 rounded-lg animate-pulse no-print" />
        ) : !reportCard ? (
          <div className="no-print">
            <EmptyState
              title="No published report card available"
              description="Once BERMA publishes your examination results, your official A4 report card will appear here ready for printing and PDF download."
            />
          </div>
        ) : (
          <ReportCardSheet
            data={reportCard}
            mediaVersion={mediaVersion}
            logoVersion={brand.logoVersion}
          />
        )}
      </div>
    );
  }

  // CHANGE PASSWORD
  return (
    <div className="max-w-lg">
      <PageHeader
        title="Change Password"
        description="Update your BERMA student account password."
      />
      <form
        onSubmit={handlePasswordChange}
        className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-4"
      >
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
        <div>
          <label className={labelClass}>New Password (minimum 8 characters)</label>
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
