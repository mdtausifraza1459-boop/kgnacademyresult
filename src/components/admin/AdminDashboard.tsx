import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarCheck2,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Eye,
  EyeOff,
  IdCard,
  KeyRound,
  LogOut,
  MapPin,
  Search,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiRequest, formatDateTime } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import type { StudentCredentialRow } from './StudentCredentialsModule';
import {
  DEFAULT_SCHOOL_ADDRESS,
  PageHeader,
  SchoolLogo,
  StatusText,
  greenBtnClass,
  inputClass,
  secondaryBtnClass,
} from '../UiPrimitives';

interface DashboardData {
  stats: {
    totalStudents: number;
    activeStudents: number;
    inactiveStudents: number;
    totalTeachers: number;
    activeTeachers: number;
    totalClasses: number;
    totalSubjects: number;
    totalSessions: number;
    totalExams: number;
    halfYearlyExams: number;
    secondExams: number;
    annualExams: number;
    resultsPublished: number;
    resultsPendingApproval: number;
    resultsPendingPublish: number;
    marksDraft: number;
    marksApprovedUnpublished: number;
    hasPrincipalSignature: boolean;
  };
  currentSession: { id: number; name: string; is_current: number; is_locked: number } | null;
  classBreakdown: Array<{ id: number; name: string; active_count: number; total_count: number }>;
  examSummary: Array<{
    id: number;
    name: string;
    exam_type: string;
    status: string;
    session_name: string;
    draft_marks: number;
    submitted_marks: number;
    approved_marks: number;
    published_results: number;
  }>;
  recentActivities: Array<{
    id: number;
    actor_username: string;
    actor_role: string;
    action: string;
    entity_type: string;
    summary: string;
    created_at: string;
  }>;
}

export const AdminDashboard: React.FC<{ onNavigate: (tab: string) => void }> = ({ onNavigate }) => {
  const { brand, logout, notify } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [credentials, setCredentials] = useState<StudentCredentialRow[]>([]);
  const [credSearch, setCredSearch] = useState('');
  const [showDashPass, setShowDashPass] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, credRes] = await Promise.all([
        apiRequest<DashboardData>('/api/admin/dashboard'),
        apiRequest<{ credentials: StudentCredentialRow[] }>('/api/admin/students/credentials').catch(
          () => ({ credentials: [] })
        ),
      ]);
      setData(res);
      setCredentials(credRes.credentials);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const copyText = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1500);
      notify('success', `Copied ${label}: ${value}`);
    } catch {
      notify('error', 'Unable to copy.');
    }
  };

  if (loading) {
    return (
      <div>
        <PageHeader title="Dashboard" description="Live school and examination overview." />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div>
        <PageHeader title="Dashboard" />
        <div className="bg-white border border-red-200 rounded-lg p-6 text-sm text-red-700">
          {error || 'Dashboard data unavailable.'}
          <button onClick={load} className={`${secondaryBtnClass} ml-4`}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  const { stats, currentSession, classBreakdown, examSummary, recentActivities } = data;

  const setupSteps = [
    { label: 'Create an academic session', done: stats.totalSessions > 0, tab: 'classes' },
    { label: 'Add classes and sections', done: stats.totalClasses > 0, tab: 'classes' },
    { label: 'Configure subjects and marks', done: stats.totalSubjects > 0, tab: 'subjects' },
    { label: 'Register teachers and assign subjects', done: stats.totalTeachers > 0, tab: 'teachers' },
    { label: 'Enroll students or import CSV', done: stats.totalStudents > 0, tab: 'students' },
    { label: 'Upload Principal’s official signature', done: stats.hasPrincipalSignature, tab: 'settings' },
    { label: 'Create Half-Yearly, Second, or Annual examination', done: stats.totalExams > 0, tab: 'exams-marks' },
  ];
  const incompleteSetup = setupSteps.some((s) => !s.done);

  const primaryMetrics = [
    {
      label: 'Total Students',
      value: stats.totalStudents,
      sub: `${stats.activeStudents} active · ${stats.inactiveStudents} inactive`,
      tab: 'students',
    },
    {
      label: 'Total Teachers',
      value: stats.totalTeachers,
      sub: `${stats.activeTeachers} active faculty`,
      tab: 'teachers',
    },
    {
      label: 'Total Classes',
      value: stats.totalClasses,
      sub: currentSession ? `Session ${currentSession.name}` : 'No active session',
      tab: 'classes',
    },
    {
      label: 'Total Subjects',
      value: stats.totalSubjects,
      sub: 'Active curriculum subjects',
      tab: 'subjects',
    },
  ];

  const examMetrics = [
    { label: 'Active Students', value: stats.activeStudents, tone: 'text-emerald-700' },
    { label: 'Inactive Students', value: stats.inactiveStudents, tone: 'text-slate-600' },
    { label: 'Results Published', value: stats.resultsPublished, tone: 'text-emerald-700' },
    { label: 'Marks Pending Approval', value: stats.resultsPendingApproval, tone: 'text-amber-700' },
  ];

  const displaySchoolTitle =
    !brand.schoolName || brand.schoolName.toUpperCase() === 'BERMA'
      ? 'KGN ACADEMY'
      : brand.schoolName;
  const schoolAddress = brand.schoolAddress || DEFAULT_SCHOOL_ADDRESS;

  return (
    <div className="space-y-6">
      {/* Official KGN Academy Branded Header Banner */}
      <section className="bg-[#0B2239] text-white rounded-lg border-b-[4px] border-[#16A34A] px-4 sm:px-7 py-4 sm:py-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-full bg-white p-1 ring-2 ring-[#22C55E] shrink-0 flex items-center justify-center">
            <SchoolLogo
              hasCustomLogo={brand.hasCustomLogo}
              logoVersion={brand.logoVersion}
              size="lg"
              className="w-full h-full border-0 p-0"
            />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-300">
              Admin Dashboard · BERMA
            </p>
            <h1 className="font-display text-lg sm:text-2xl font-extrabold tracking-wide text-white truncate">
              {displaySchoolTitle}
            </h1>
            <p className="text-xs text-slate-200/90 mt-0.5 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
              <span className="truncate">{schoolAddress}</span>
            </p>
            <p className="text-[11px] text-slate-300 mt-1">
              {currentSession
                ? `Active Academic Session: ${currentSession.name}${currentSession.is_locked ? ' (Locked)' : ''}`
                : 'No academic session configured yet.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('admission-form')}
            className={`${greenBtnClass} py-2.5 cursor-pointer`}
          >
            <UserPlus className="w-4 h-4" aria-hidden="true" />
            <span>Add New Student Admission</span>
          </button>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center justify-center px-3.5 py-2.5 min-h-[40px] sm:min-h-0 text-xs font-medium text-white bg-white/10 hover:bg-white/18 border border-white/20 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            Refresh
          </button>
        </div>
      </section>

      {/* Admin Quick Actions Grid */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('admission-form')}
          className="flex flex-col items-start gap-2 p-3.5 bg-white border border-slate-200 hover:border-[#15803D] rounded-lg text-left transition-colors cursor-pointer group"
        >
          <UserPlus className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[#0B2239] group-hover:text-[#15803D] leading-snug">
            Add New Student Admission
          </span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('student-attendance')}
          className="flex flex-col items-start gap-2 p-3.5 bg-white border border-slate-200 hover:border-[#15803D] rounded-lg text-left transition-colors cursor-pointer group"
        >
          <CalendarCheck2 className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[#0B2239] group-hover:text-[#15803D] leading-snug">
            Student Attendance
          </span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('teacher-attendance')}
          className="flex flex-col items-start gap-2 p-3.5 bg-white border border-slate-200 hover:border-[#0B2239] rounded-lg text-left transition-colors cursor-pointer group"
        >
          <UserCheck className="w-4 h-4 text-[#0B2239]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[#0B2239] group-hover:text-[#15803D] leading-snug">
            Teacher Attendance
          </span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('id-cards')}
          className="flex flex-col items-start gap-2 p-3.5 bg-white border border-slate-200 hover:border-[#DC2626] rounded-lg text-left transition-colors cursor-pointer group"
        >
          <IdCard className="w-4 h-4 text-[#DC2626]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[#0B2239] group-hover:text-[#DC2626] leading-snug">
            Student ID Cards
          </span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className="flex flex-col items-start gap-2 p-3.5 bg-white border border-slate-200 hover:border-[#15803D] rounded-lg text-left transition-colors cursor-pointer group"
        >
          <ShieldCheck className="w-4 h-4 text-[#0B2239]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[#0B2239] group-hover:text-[#15803D] leading-snug">
            Add / Manage Admins
          </span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('students')}
          className="flex flex-col items-start gap-2 p-3.5 bg-white border border-slate-200 hover:border-[#15803D] rounded-lg text-left transition-colors cursor-pointer group"
        >
          <Users className="w-4 h-4 text-[#0B2239]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[#0B2239] group-hover:text-[#15803D] leading-snug">
            View All Students
          </span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('students-search')}
          className="flex flex-col items-start gap-2 p-3.5 bg-white border border-slate-200 hover:border-[#15803D] rounded-lg text-left transition-colors cursor-pointer group"
        >
          <Search className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[#0B2239] group-hover:text-[#15803D] leading-snug">
            Search Student Records
          </span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('student-credentials')}
          className="flex flex-col items-start gap-2 p-3.5 bg-white border border-slate-200 hover:border-[#15803D] rounded-lg text-left transition-colors cursor-pointer group"
        >
          <KeyRound className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[#0B2239] group-hover:text-[#15803D] leading-snug">
            Student User &amp; Pass
          </span>
        </button>
        <button
          type="button"
          onClick={logout}
          className="flex flex-col items-start gap-2 p-3.5 bg-white border border-slate-200 hover:border-red-300 hover:bg-red-50/40 rounded-lg text-left transition-colors cursor-pointer group"
        >
          <LogOut className="w-4 h-4 text-red-700" aria-hidden="true" />
          <span className="text-xs font-semibold text-slate-800 group-hover:text-red-700 leading-snug">
            Logout
          </span>
        </button>
      </section>

      {/* Primary KPI Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {primaryMetrics.map((m) => (
          <button
            key={m.label}
            type="button"
            onClick={() => onNavigate(m.tab)}
            className="text-left bg-white border border-slate-200 rounded-lg p-5 hover:border-slate-300 transition-colors group"
          >
            <p className="text-xs font-medium text-slate-500">{m.label}</p>
            <p className="font-mono text-3xl font-semibold text-slate-900 mt-2 tabular-nums">
              {m.value}
            </p>
            <p className="text-xs text-slate-500 mt-2 flex items-center justify-between gap-2">
              <span className="truncate">{m.sub}</span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#143554] shrink-0 transition-transform group-hover:translate-x-0.5" />
            </p>
          </button>
        ))}
      </section>

      {/* Secondary Status Strip */}
      <section className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {examMetrics.map((m) => (
          <div key={m.label} className="px-5 py-4">
            <p className="text-xs text-slate-500">{m.label}</p>
            <p className={`font-mono text-xl font-semibold mt-1 tabular-nums ${m.tone}`}>
              {m.value}
            </p>
          </div>
        ))}
      </section>

      {/* Setup Checklist (shown cleanly while initial records are being added) */}
      {incompleteSetup && (
        <section className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">School Setup Checklist</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                All statistics reflect actual database records. Complete these steps to configure BERMA.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600">
              {setupSteps.filter((s) => s.done).length} / {setupSteps.length} completed
            </span>
          </div>
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {setupSteps.map((step) => (
              <button
                key={step.label}
                type="button"
                onClick={() => onNavigate(step.tab)}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md border border-slate-200 hover:bg-slate-50 transition-colors text-left"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {step.done ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <Circle className="w-4 h-4 text-slate-300 shrink-0" />
                  )}
                  <span
                    className={`text-xs truncate ${
                      step.done ? 'text-slate-500 line-through' : 'text-slate-800 font-medium'
                    }`}
                  >
                    {step.label}
                  </span>
                </span>
                {!step.done && (
                  <span className="text-[11px] font-medium text-[#143554] whitespace-nowrap shrink-0">
                    Open
                  </span>
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Examinations & Class Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Examination Statistics</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {stats.halfYearlyExams} Half-Yearly · {stats.secondExams ?? 0} Second · {stats.annualExams} Annual · {stats.marksDraft} draft mark entries
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('exams-marks')}
              className="text-xs font-medium text-[#143554] hover:underline whitespace-nowrap"
            >
              Manage exams
            </button>
          </div>
          {examSummary.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No examinations have been created yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-medium">Examination</th>
                    <th className="px-4 py-2.5 text-left font-medium">Session</th>
                    <th className="px-4 py-2.5 text-right font-medium">Submitted</th>
                    <th className="px-4 py-2.5 text-right font-medium">Approved</th>
                    <th className="px-4 py-2.5 text-right font-medium">Published</th>
                    <th className="px-4 py-2.5 text-left font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {examSummary.map((ex) => (
                    <tr key={ex.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                        {ex.name}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 font-mono tabular-nums whitespace-nowrap">
                        {ex.session_name}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-700">
                        {ex.submitted_marks}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-blue-700">
                        {ex.approved_marks}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                        {ex.published_results}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusText status={ex.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Class Enrollment</h2>
            <button
              type="button"
              onClick={() => onNavigate('students')}
              className="text-xs font-medium text-[#143554] hover:underline whitespace-nowrap"
            >
              View roster
            </button>
          </div>
          {classBreakdown.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No classes configured yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-medium">Class</th>
                    <th className="px-4 py-2.5 text-right font-medium">Active</th>
                    <th className="px-4 py-2.5 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {classBreakdown.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium text-slate-900">{c.name}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                        {c.active_count}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                        {c.total_count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Student User & Pass Directory Section */}
      {(() => {
        const q = credSearch.trim().toLowerCase();
        const filteredCreds = q
          ? credentials.filter((c) =>
              [
                c.full_name,
                c.username,
                c.admission_number,
                c.class_name ?? '',
                c.current_roll_number !== null ? String(c.current_roll_number) : '',
              ]
                .join(' ')
                .toLowerCase()
                .includes(q)
            )
          : credentials;
        return (
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Student User &amp; Pass ({filteredCreds.length})
                  </h2>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  All student lowercase login usernames and passwords (name / kgn + admission no.).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:flex-initial min-w-[160px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={credSearch}
                    onChange={(e) => setCredSearch(e.target.value)}
                    placeholder="Search student, class, adm no..."
                    className={`${inputClass} pl-8 py-1.5 text-xs w-full sm:w-56`}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowDashPass((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] sm:min-h-0 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  {showDashPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{showDashPass ? 'Hide' : 'Show'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('student-credentials')}
                  className="text-xs font-semibold text-[#15803D] hover:underline whitespace-nowrap cursor-pointer"
                >
                  Open full User &amp; Pass →
                </button>
              </div>
            </div>
            {filteredCreds.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No matching student accounts found.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-medium">Student Name</th>
                      <th className="px-4 py-2.5 text-left font-medium">Class</th>
                      <th className="px-4 py-2.5 text-right font-medium">Roll</th>
                      <th className="px-4 py-2.5 text-left font-medium">Adm. No.</th>
                      <th className="px-4 py-2.5 text-left font-medium">Username</th>
                      <th className="px-4 py-2.5 text-left font-medium">Password</th>
                      <th className="px-4 py-2.5 text-left font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCreds.map((c) => {
                      const uKey = `du-${c.id}`;
                      const pKey = `dp-${c.id}`;
                      return (
                        <tr key={c.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2 font-medium text-slate-900 whitespace-nowrap">
                            {c.full_name}
                          </td>
                          <td className="px-4 py-2 text-slate-600 whitespace-nowrap">
                            {c.class_name || '—'}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-700">
                            {c.current_roll_number ?? '—'}
                          </td>
                          <td className="px-4 py-2 font-mono tabular-nums text-slate-700">
                            {c.admission_number}
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#0B2239]">
                              {c.username}
                              <button
                                type="button"
                                onClick={() => copyText(uKey, c.username, 'username')}
                                className="text-slate-400 hover:text-[#15803D] cursor-pointer"
                                aria-label={`Copy ${c.username}`}
                              >
                                {copiedId === uKey ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </span>
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap">
                            {c.password_display ? (
                              <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#15803D]">
                                {showDashPass ? c.password_display : '••••••'}
                                {showDashPass && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyText(pKey, c.password_display!, 'password')
                                    }
                                    className="text-slate-400 hover:text-[#15803D] cursor-pointer"
                                    aria-label={`Copy password for ${c.username}`}
                                  >
                                    {copiedId === pKey ? (
                                      <Check className="w-3 h-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                  </button>
                                )}
                              </span>
                            ) : (
                              <span className="text-slate-500 italic">Custom Changed</span>
                            )}
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap">
                            <StatusText status={c.status} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })()}

      {/* Recent Activity Log */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Recent Activities</h2>
          <button
            type="button"
            onClick={() => onNavigate('activity-logs')}
            className="text-xs font-medium text-[#143554] hover:underline whitespace-nowrap"
          >
            View full log
          </button>
        </div>
        {recentActivities.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No recorded activity yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Activity</th>
                  <th className="px-4 py-2.5 text-left font-medium">Actor</th>
                  <th className="px-4 py-2.5 text-right font-medium">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentActivities.map((act) => (
                  <tr key={act.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 text-slate-800">{act.summary}</td>
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                      {act.actor_username}
                      <span className="text-slate-300 mx-1.5">·</span>
                      <span className="text-slate-400">{act.actor_role}</span>
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-500 font-mono tabular-nums whitespace-nowrap">
                      {formatDateTime(act.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
