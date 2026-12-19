import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCheck,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  History,
  Pencil,
  Printer,
  Save,
  Search,
  Settings,
  Trash2,
} from 'lucide-react';
import { apiRequest, formatDate, formatDateTime } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import {
  MONTH_NAMES,
  buildAttendancePdfOptions,
  downloadExcelSheet,
  downloadInstitutionalTablePdf,
  formatAttendanceStatus,
  getTodayDateString,
  printTableWithPdfFallback,
  statusPdfColor,
} from '../../lib/attendanceExports';
import {
  ConfirmDialog,
  EmptyState,
  Modal,
  PageHeader,
  greenBtnClass,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';
import { AttendanceSetupBanner } from './AttendanceSetupBanner';

type TeacherAttStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'HALF_DAY' | 'LEAVE';

interface AttendanceConfig {
  workStartTime: string;
  workEndTime: string;
  lateGraceMinutes: number;
  earlyGraceMinutes: number;
}

interface DashboardStats {
  date: string;
  totalTeachers: number;
  markedToday: number;
  unmarkedToday: number;
  presentToday: number;
  absentToday: number;
  lateToday: number;
  lateArrivalsCount: number;
  halfDayToday: number;
  onLeaveToday: number;
}

interface TeacherDailyRow {
  attendance_id: number | null;
  teacher_id: number;
  teacher_code: string;
  full_name: string;
  qualification: string;
  phone: string;
  teacher_status: string;
  status: TeacherAttStatus | null;
  check_in_time: string;
  check_out_time: string;
  working_hours: number | null;
  is_late_arrival: boolean;
  is_early_departure: boolean;
  late_minutes: number;
  early_minutes: number;
  remarks: string;
  updated_at: string | null;
}

interface TeacherHistoryPayload {
  teacher: {
    id: number;
    teacher_code: string;
    full_name: string;
    qualification: string;
    phone: string;
    email: string;
  };
  summary: {
    totalWorkingDays: number;
    present: number;
    absent: number;
    late: number;
    halfDay: number;
    leave: number;
    lateArrivals: number;
    earlyDepartures: number;
    totalWorkingHours: number;
    percentage: number;
  };
  history: Array<{
    id: number;
    attendance_date: string;
    status: TeacherAttStatus;
    check_in_time: string | null;
    check_out_time: string | null;
    working_hours: number | null;
    is_late_arrival: boolean;
    is_early_departure: boolean;
    late_minutes: number;
    early_minutes: number;
    remarks: string;
  }>;
  editHistory: Array<{
    id: number;
    attendance_date: string;
    action: string;
    previous_data: Record<string, unknown> | null;
    new_data: Record<string, unknown> | null;
    reason: string;
    changed_by_username: string;
    changed_at: string;
  }>;
}

interface TeacherReportRow {
  teacher_id: number;
  teacher_code: string;
  full_name: string;
  qualification: string;
  total_working_days: number;
  present_days: number;
  absent_days: number;
  late_days: number;
  half_days: number;
  leave_days: number;
  late_arrivals: number;
  early_departures: number;
  total_working_hours: number;
  attendance_percentage: number;
}

interface SalarySummaryRow {
  summary_id: number | null;
  teacher_id: number;
  teacher_code: string;
  full_name: string;
  qualification: string;
  total_working_days: number;
  present_days: number;
  absent_days: number;
  late_days: number;
  half_days: number;
  leave_days: number;
  total_working_hours: number;
  attendance_percentage: number;
  monthly_base_salary: number;
  suggested_payable: number;
  approved_payable: number;
  deduction_approved: boolean;
  status: 'DRAFT' | 'APPROVED';
  notes: string;
  approved_at: string | null;
}

const STATUS_BUTTONS: Array<{ value: TeacherAttStatus; label: string; short: string; activeCls: string; idleCls: string }> = [
  {
    value: 'PRESENT',
    label: 'Present',
    short: 'P',
    activeCls: 'bg-[#15803D] text-white border-[#15803D]',
    idleCls: 'bg-white text-slate-600 border-slate-300 hover:border-[#15803D] hover:text-[#15803D]',
  },
  {
    value: 'ABSENT',
    label: 'Absent',
    short: 'A',
    activeCls: 'bg-red-700 text-white border-red-700',
    idleCls: 'bg-white text-slate-600 border-slate-300 hover:border-red-600 hover:text-red-700',
  },
  {
    value: 'LATE',
    label: 'Late',
    short: 'L',
    activeCls: 'bg-amber-600 text-white border-amber-600',
    idleCls: 'bg-white text-slate-600 border-slate-300 hover:border-amber-600 hover:text-amber-700',
  },
  {
    value: 'HALF_DAY',
    label: 'Half Day',
    short: 'HD',
    activeCls: 'bg-blue-700 text-white border-blue-700',
    idleCls: 'bg-white text-slate-600 border-slate-300 hover:border-blue-600 hover:text-blue-700',
  },
  {
    value: 'LEAVE',
    label: 'Leave',
    short: 'LV',
    activeCls: 'bg-violet-700 text-white border-violet-700',
    idleCls: 'bg-white text-slate-600 border-slate-300 hover:border-violet-600 hover:text-violet-700',
  },
];

function previewWorkingHours(checkIn: string, checkOut: string): string {
  if (!checkIn || !checkOut) return '—';
  const [ih, im] = checkIn.split(':').map(Number);
  const [oh, om] = checkOut.split(':').map(Number);
  if ([ih, im, oh, om].some((n) => !Number.isFinite(n))) return '—';
  const diff = oh * 60 + om - (ih * 60 + im);
  if (diff < 0) return 'Invalid';
  return `${(diff / 60).toFixed(2)} hrs`;
}

function toMin(t: string): number | null {
  if (!t || !/^\d{2}:\d{2}$/.test(t)) return null;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

function extractSetupError(err: unknown): string | null {
  if (err instanceof Error && /attendance_migration\.sql|tables are not set up/i.test(err.message)) {
    return err.message;
  }
  return null;
}

function formatHistoryJson(data: Record<string, unknown> | null): string {
  if (!data) return 'None';
  const parts: string[] = [];
  if (data.status) parts.push(`Status: ${formatAttendanceStatus(String(data.status))}`);
  if (data.check_in_time) parts.push(`In: ${data.check_in_time}`);
  if (data.check_out_time) parts.push(`Out: ${data.check_out_time}`);
  if (data.working_hours !== null && data.working_hours !== undefined) parts.push(`${data.working_hours}h`);
  if (data.remarks) parts.push(`Note: "${data.remarks}"`);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

export const TeacherAttendanceModule: React.FC = () => {
  const { brand, notify } = useAuth();
  const now = new Date();

  const [tab, setTab] = useState<'daily' | 'history' | 'reports' | 'salary'>('daily');
  const [setupError, setSetupError] = useState<string | null>(null);

  // Dashboard stats
  const [dashboard, setDashboard] = useState<DashboardStats | null>(null);
  const [config, setConfig] = useState<AttendanceConfig>({
    workStartTime: '08:00',
    workEndTime: '14:00',
    lateGraceMinutes: 10,
    earlyGraceMinutes: 10,
  });

  // Shift settings modal
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<AttendanceConfig>(config);
  const [savingSettings, setSavingSettings] = useState(false);

  // Daily entry
  const [date, setDate] = useState(getTodayDateString());
  const [search, setSearch] = useState('');
  const [dailyRows, setDailyRows] = useState<TeacherDailyRow[]>([]);
  const [edits, setEdits] = useState<
    Record<number, { status: TeacherAttStatus | null; checkInTime: string; checkOutTime: string; remarks: string }>
  >({});
  const [dailyLoading, setDailyLoading] = useState(false);
  const [savingDaily, setSavingDaily] = useState(false);

  // Director correction modal
  const [correctTarget, setCorrectTarget] = useState<TeacherDailyRow | null>(null);
  const [correctForm, setCorrectForm] = useState({
    status: 'PRESENT' as TeacherAttStatus,
    checkInTime: '',
    checkOutTime: '',
    remarks: '',
    reason: '',
  });
  const [correcting, setCorrecting] = useState(false);

  // Delete modal
  const [deleteTarget, setDeleteTarget] = useState<TeacherDailyRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  // History & Edit Log
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [histYear, setHistYear] = useState(String(now.getFullYear()));
  const [histMonth, setHistMonth] = useState('');
  const [historyData, setHistoryData] = useState<TeacherHistoryPayload | null>(null);
  const [histLoading, setHistLoading] = useState(false);

  // Reports
  const [reportMode, setReportMode] = useState<'monthly' | 'yearly'>('monthly');
  const [reportYear, setReportYear] = useState(String(now.getFullYear()));
  const [reportMonth, setReportMonth] = useState(String(now.getMonth() + 1));
  const [reportRows, setReportRows] = useState<TeacherReportRow[]>([]);
  const [reportWorkingDays, setReportWorkingDays] = useState(0);
  const [reportLoading, setReportLoading] = useState(false);

  // Salary Summary
  const [salaryYear, setSalaryYear] = useState(String(now.getFullYear()));
  const [salaryMonth, setSalaryMonth] = useState(String(now.getMonth() + 1));
  const [salaryRows, setSalaryRows] = useState<SalarySummaryRow[]>([]);
  const [salaryWorkingDays, setSalaryWorkingDays] = useState(0);
  const [salaryLoading, setSalaryLoading] = useState(false);
  const [salaryTarget, setSalaryTarget] = useState<SalarySummaryRow | null>(null);
  const [salaryForm, setSalaryForm] = useState({
    monthlyBaseSalary: '',
    deductionApproved: false,
    approvedPayable: '',
    notes: '',
  });
  const [savingSalary, setSavingSalary] = useState(false);

  const [exportBusy, setExportBusy] = useState(false);
  const [currentSessionName, setCurrentSessionName] = useState('');

  useEffect(() => {
    apiRequest<{ sessions: Array<{ name: string; is_current: number }> }>('/api/admin/sessions')
      .then((res) => {
        const cur = res.sessions?.find((s) => Number(s.is_current) === 1) || res.sessions?.[0];
        if (cur) setCurrentSessionName(cur.name);
      })
      .catch(() => {});
  }, []);

  const loadDashboard = useCallback(async (targetDate?: string) => {
    try {
      const qs = targetDate ? `?date=${encodeURIComponent(targetDate)}` : '';
      const res = await apiRequest<DashboardStats>(`/api/admin/attendance/teachers/dashboard${qs}`);
      setDashboard(res);
    } catch (err: unknown) {
      const m = extractSetupError(err);
      if (m) setSetupError(m);
    }
  }, []);

  const loadDaily = useCallback(async () => {
    setDailyLoading(true);
    setSetupError(null);
    try {
      const res = await apiRequest<{
        date: string;
        config: AttendanceConfig;
        rows: TeacherDailyRow[];
      }>(`/api/admin/attendance/teachers?date=${encodeURIComponent(date)}`);
      setConfig(res.config);
      setSettingsDraft(res.config);
      setDailyRows(res.rows || []);
      if (!selectedTeacherId && res.rows?.[0]) {
        setSelectedTeacherId(String(res.rows[0].teacher_id));
      }
      const next: typeof edits = {};
      for (const r of res.rows || []) {
        next[r.teacher_id] = {
          status: r.status,
          checkInTime: r.check_in_time || '',
          checkOutTime: r.check_out_time || '',
          remarks: r.remarks || '',
        };
      }
      setEdits(next);
    } catch (err: unknown) {
      const m = extractSetupError(err);
      if (m) setSetupError(m);
      else notify('error', err instanceof Error ? err.message : 'Failed to load teacher attendance.');
    } finally {
      setDailyLoading(false);
    }
  }, [date, notify, selectedTeacherId]);

  useEffect(() => {
    loadDashboard(date);
    loadDaily();
  }, [date, loadDashboard, loadDaily]);

  const loadHistory = useCallback(async () => {
    if (!selectedTeacherId) return;
    setHistLoading(true);
    setSetupError(null);
    try {
      const qs = new URLSearchParams();
      if (histYear) qs.set('year', histYear);
      if (histYear && histMonth) qs.set('month', histMonth);
      const res = await apiRequest<TeacherHistoryPayload>(
        `/api/admin/attendance/teachers/${selectedTeacherId}/history?${qs.toString()}`
      );
      setHistoryData(res);
    } catch (err: unknown) {
      const m = extractSetupError(err);
      if (m) setSetupError(m);
      else notify('error', err instanceof Error ? err.message : 'Failed to load teacher history.');
    } finally {
      setHistLoading(false);
    }
  }, [selectedTeacherId, histYear, histMonth, notify]);

  useEffect(() => {
    if (tab === 'history' && selectedTeacherId) loadHistory();
  }, [tab, selectedTeacherId, loadHistory]);

  const loadReport = useCallback(async () => {
    setReportLoading(true);
    setSetupError(null);
    try {
      const qs = new URLSearchParams({ mode: reportMode, year: reportYear });
      if (reportMode === 'monthly') qs.set('month', reportMonth);
      const res = await apiRequest<{
        totalWorkingDays: number;
        rows: TeacherReportRow[];
      }>(`/api/admin/attendance/teachers/report?${qs.toString()}`);
      setReportWorkingDays(res.totalWorkingDays || 0);
      setReportRows(res.rows || []);
    } catch (err: unknown) {
      const m = extractSetupError(err);
      if (m) setSetupError(m);
      else notify('error', err instanceof Error ? err.message : 'Failed to load teacher report.');
    } finally {
      setReportLoading(false);
    }
  }, [reportMode, reportYear, reportMonth, notify]);

  useEffect(() => {
    if (tab === 'reports') loadReport();
  }, [tab, loadReport]);

  const loadSalary = useCallback(async () => {
    setSalaryLoading(true);
    setSetupError(null);
    try {
      const res = await apiRequest<{
        monthlyWorkingDays: number;
        rows: SalarySummaryRow[];
      }>(`/api/admin/attendance/teachers/salary-summary?year=${salaryYear}&month=${salaryMonth}`);
      setSalaryWorkingDays(res.monthlyWorkingDays || 0);
      setSalaryRows(res.rows || []);
    } catch (err: unknown) {
      const m = extractSetupError(err);
      if (m) setSetupError(m);
      else notify('error', err instanceof Error ? err.message : 'Failed to load salary summary.');
    } finally {
      setSalaryLoading(false);
    }
  }, [salaryYear, salaryMonth, notify]);

  useEffect(() => {
    if (tab === 'salary') loadSalary();
  }, [tab, loadSalary]);

  const filteredDailyRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return dailyRows;
    return dailyRows.filter((r) =>
      [r.full_name, r.teacher_code, r.qualification, r.phone].join(' ').toLowerCase().includes(q)
    );
  }, [dailyRows, search]);

  const allMarkedPresent = useMemo(
    () =>
      dailyRows.length > 0 &&
      dailyRows.every((r) => (edits[r.teacher_id]?.status ?? null) === 'PRESENT'),
    [dailyRows, edits]
  );

  const handleClearAllPresent = () => {
    setEdits((prev) => {
      const next = { ...prev };
      for (const r of dailyRows) {
        if ((next[r.teacher_id]?.status ?? null) === 'PRESENT') {
          next[r.teacher_id] = {
            status: null,
            checkInTime: '',
            checkOutTime: '',
            remarks: next[r.teacher_id]?.remarks || '',
          };
        }
      }
      return next;
    });
    notify('info', 'Present cleared from all teachers/staff.');
  };

  const handleMarkAllPresent = () => {
    if (allMarkedPresent) {
      handleClearAllPresent();
      return;
    }
    setEdits((prev) => {
      const next = { ...prev };
      for (const r of dailyRows) {
        const cur = next[r.teacher_id];
        next[r.teacher_id] = {
          status: 'PRESENT',
          checkInTime: cur?.checkInTime || config.workStartTime,
          checkOutTime: cur?.checkOutTime || config.workEndTime,
          remarks: cur?.remarks || '',
        };
      }
      return next;
    });
    notify('info', 'All teachers marked Present. Click again or double-click to clear Present.');
  };

  const handleSaveDaily = async () => {
    const records = dailyRows
      .map((r) => {
        const ed = edits[r.teacher_id];
        if (!ed?.status) return null;
        return {
          teacherId: r.teacher_id,
          status: ed.status,
          checkInTime: ed.status === 'ABSENT' || ed.status === 'LEAVE' ? null : ed.checkInTime || null,
          checkOutTime: ed.status === 'ABSENT' || ed.status === 'LEAVE' ? null : ed.checkOutTime || null,
          remarks: ed.remarks || '',
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (records.length === 0) {
      notify('error', 'Mark attendance for at least one teacher/staff member before saving.');
      return;
    }

    setSavingDaily(true);
    try {
      const res = await apiRequest<{ savedCount: number }>('/api/admin/attendance/teachers/bulk', {
        method: 'POST',
        body: { date, records, reason: 'Daily teacher attendance entry' },
      });
      notify('success', `Saved attendance for ${res.savedCount} teacher(s)/staff on ${date}.`);
      await Promise.all([loadDashboard(date), loadDaily()]);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save teacher attendance.');
    } finally {
      setSavingDaily(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await apiRequest<{ config: AttendanceConfig }>('/api/admin/attendance/settings', {
        method: 'PUT',
        body: settingsDraft,
      });
      setConfig(res.config);
      setSettingsOpen(false);
      notify('success', 'Shift timings and grace period updated.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const openCorrection = (row: TeacherDailyRow) => {
    setCorrectTarget(row);
    setCorrectForm({
      status: row.status || 'PRESENT',
      checkInTime: row.check_in_time || '',
      checkOutTime: row.check_out_time || '',
      remarks: row.remarks || '',
      reason: '',
    });
  };

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctTarget?.attendance_id) return;
    if (correctForm.reason.trim().length < 3) {
      notify('error', 'Please enter a brief reason for this Director correction.');
      return;
    }
    setCorrecting(true);
    try {
      await apiRequest(`/api/admin/attendance/teachers/${correctTarget.attendance_id}`, {
        method: 'PUT',
        body: {
          status: correctForm.status,
          checkInTime: correctForm.checkInTime || null,
          checkOutTime: correctForm.checkOutTime || null,
          remarks: correctForm.remarks,
          reason: correctForm.reason.trim(),
        },
      });
      notify('success', `Correction saved and recorded in edit history for ${correctTarget.full_name}.`);
      setCorrectTarget(null);
      await Promise.all([loadDashboard(date), loadDaily()]);
      if (tab === 'history') await loadHistory();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save correction.');
    } finally {
      setCorrecting(false);
    }
  };

  const handleDeleteRecord = async () => {
    if (!deleteTarget?.attendance_id) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/admin/attendance/teachers/${deleteTarget.attendance_id}`, {
        method: 'DELETE',
        body: { reason: 'Removed by Director from daily attendance sheet' },
      });
      notify('success', `Removed attendance record for ${deleteTarget.full_name} (logged to audit history).`);
      setDeleteTarget(null);
      await Promise.all([loadDashboard(date), loadDaily()]);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete record.');
    } finally {
      setDeleting(false);
    }
  };

  const openSalaryModal = (row: SalarySummaryRow) => {
    setSalaryTarget(row);
    setSalaryForm({
      monthlyBaseSalary: row.monthly_base_salary > 0 ? String(row.monthly_base_salary) : '',
      deductionApproved: row.deduction_approved,
      approvedPayable:
        row.approved_payable > 0
          ? String(row.approved_payable)
          : row.monthly_base_salary > 0
            ? String(row.monthly_base_salary)
            : '',
      notes: row.notes || '',
    });
  };

  const handleSaveSalary = async (approve: boolean) => {
    if (!salaryTarget) return;
    const base = Number(salaryForm.monthlyBaseSalary);
    if (!Number.isFinite(base) || base < 0) {
      notify('error', 'Enter a valid monthly base salary.');
      return;
    }
    setSavingSalary(true);
    try {
      await apiRequest('/api/admin/attendance/teachers/salary-summary/save', {
        method: 'POST',
        body: {
          teacherId: salaryTarget.teacher_id,
          year: Number(salaryYear),
          month: Number(salaryMonth),
          monthlyBaseSalary: base,
          deductionApproved: salaryForm.deductionApproved,
          approvedPayable: salaryForm.deductionApproved ? Number(salaryForm.approvedPayable) : base,
          approve,
          notes: salaryForm.notes,
        },
      });
      notify(
        'success',
        approve
          ? `Approved salary attendance summary for ${salaryTarget.full_name}.`
          : `Saved draft salary summary for ${salaryTarget.full_name}.`
      );
      setSalaryTarget(null);
      await loadSalary();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save salary summary.');
    } finally {
      setSavingSalary(false);
    }
  };

  // --- Exports ---
  const exportDailyPdf = async (printMode: boolean) => {
    setExportBusy(true);
    try {
      const opts = buildAttendancePdfOptions({
        title: `Teacher & Staff Daily Attendance`,
        subtitle: `Date: ${formatDate(date)} · Academic Session: ${currentSessionName || 'Current'} · Shift: ${config.workStartTime} - ${config.workEndTime}`,
        filename: `KGN_Teacher_Attendance_${date}.pdf`,
        orientation: 'landscape',
        brand,
        columns: [
          { header: 'Code', width: 24, mono: true },
          { header: 'Teacher / Staff Name', width: 66, bold: true },
          { header: 'Status', width: 28, align: 'center', bold: true },
          { header: 'Check In', width: 22, align: 'center', mono: true },
          { header: 'Check Out', width: 22, align: 'center', mono: true },
          { header: 'Hours', width: 22, align: 'right', mono: true },
          { header: 'Flags', width: 32, align: 'center' },
          { header: 'Remarks', width: 57 },
        ],
        rows: dailyRows.map((r) => {
          const ed = edits[r.teacher_id];
          const st = ed?.status ?? r.status;
          const ci = ed?.checkInTime ?? r.check_in_time;
          const co = ed?.checkOutTime ?? r.check_out_time;
          const flags = [
            r.is_late_arrival ? `Late${r.late_minutes > 0 ? ` (${r.late_minutes}m)` : ''}` : '',
            r.is_early_departure ? `Early${r.early_minutes > 0 ? ` (${r.early_minutes}m)` : ''}` : '',
          ]
            .filter(Boolean)
            .join(', ');
          return [
            r.teacher_code,
            r.full_name,
            { text: formatAttendanceStatus(st), color: statusPdfColor(st), bold: true },
            ci || '-',
            co || '-',
            previewWorkingHours(ci, co),
            flags || '-',
            ed?.remarks || r.remarks || '',
          ];
        }),
      });
      if (printMode) {
        await printTableWithPdfFallback(opts, (fn) =>
          notify('success', `Direct print blocked — downloaded A4 PDF: ${fn}`)
        );
      } else {
        await downloadInstitutionalTablePdf(opts);
        notify('success', 'Teacher daily attendance PDF downloaded.');
      }
    } catch {
      notify('error', 'Failed to export teacher daily PDF.');
    } finally {
      setExportBusy(false);
    }
  };

  const exportDailyExcel = () => {
    downloadExcelSheet({
      filename: `KGN_Teacher_Attendance_${date}.xlsx`,
      sheetName: 'Teacher Daily',
      title: 'Teacher & Staff Daily Attendance',
      subtitle: `Date: ${date} | Academic Session: ${currentSessionName || 'Current'} | Shift: ${config.workStartTime}-${config.workEndTime}`,
      headers: ['Code', 'Teacher / Staff Name', 'Status', 'Check In', 'Check Out', 'Working Hours', 'Late Arrival', 'Early Departure', 'Remarks'],
      rows: dailyRows.map((r) => {
        const ed = edits[r.teacher_id];
        const st = ed?.status ?? r.status;
        const ci = ed?.checkInTime ?? r.check_in_time;
        const co = ed?.checkOutTime ?? r.check_out_time;
        return [
          r.teacher_code,
          r.full_name,
          formatAttendanceStatus(st),
          ci || '',
          co || '',
          previewWorkingHours(ci, co),
          r.is_late_arrival ? `Yes (${r.late_minutes}m)` : 'No',
          r.is_early_departure ? `Yes (${r.early_minutes}m)` : 'No',
          ed?.remarks || r.remarks || '',
        ];
      }),
    });
    notify('success', 'Teacher daily attendance Excel downloaded.');
  };

  const exportReportPdf = async (printMode: boolean) => {
    setExportBusy(true);
    try {
      const periodLabel =
        reportMode === 'monthly'
          ? `${MONTH_NAMES[Number(reportMonth) - 1]} ${reportYear}`
          : `Full Year ${reportYear}`;
      const opts = buildAttendancePdfOptions({
        title: `Teacher & Staff ${reportMode === 'monthly' ? 'Monthly' : 'Yearly'} Attendance Report`,
        subtitle: `Period: ${periodLabel} · Academic Session: ${currentSessionName || 'Current'} · Total Working Days: ${reportWorkingDays}`,
        filename: `KGN_Teacher_Report_${reportMode}_${reportYear}${reportMode === 'monthly' ? `_${reportMonth}` : ''}.pdf`,
        orientation: 'landscape',
        brand,
        columns: [
          { header: 'Code', width: 22, mono: true },
          { header: 'Teacher / Staff', width: 62, bold: true },
          { header: 'Days', width: 18, align: 'right' },
          { header: 'Present', width: 20, align: 'right' },
          { header: 'Absent', width: 20, align: 'right' },
          { header: 'Late', width: 18, align: 'right' },
          { header: 'Half Day', width: 20, align: 'right' },
          { header: 'Leave', width: 18, align: 'right' },
          { header: 'Hours', width: 22, align: 'right', mono: true },
          { header: 'Late Arr.', width: 18, align: 'right' },
          { header: 'Att. %', width: 35, align: 'right', bold: true },
        ],
        rows: reportRows.map((r) => [
          r.teacher_code,
          r.full_name,
          String(r.total_working_days),
          { text: String(r.present_days), color: [21, 128, 61] },
          { text: String(r.absent_days), color: r.absent_days > 0 ? [185, 28, 28] : [51, 65, 85] },
          String(r.late_days),
          String(r.half_days),
          String(r.leave_days),
          `${r.total_working_hours.toFixed(1)}h`,
          String(r.late_arrivals),
          {
            text: `${r.attendance_percentage.toFixed(1)}%`,
            color: r.attendance_percentage >= 80 ? [21, 128, 61] : [185, 28, 28],
            bold: true,
          },
        ]),
      });
      if (printMode) {
        await printTableWithPdfFallback(opts, (fn) =>
          notify('success', `Direct print blocked — downloaded A4 PDF: ${fn}`)
        );
      } else {
        await downloadInstitutionalTablePdf(opts);
        notify('success', 'Teacher attendance report PDF downloaded.');
      }
    } catch {
      notify('error', 'Failed to export teacher report PDF.');
    } finally {
      setExportBusy(false);
    }
  };

  const exportReportExcel = () => {
    const periodLabel =
      reportMode === 'monthly'
        ? `${MONTH_NAMES[Number(reportMonth) - 1]} ${reportYear}`
        : `Year ${reportYear}`;
    downloadExcelSheet({
      filename: `KGN_Teacher_Report_${reportMode}_${reportYear}${reportMode === 'monthly' ? `_${reportMonth}` : ''}.xlsx`,
      sheetName: 'Teacher Report',
      title: `Teacher & Staff ${reportMode === 'monthly' ? 'Monthly' : 'Yearly'} Attendance Report`,
      subtitle: `Period: ${periodLabel} | Academic Session: ${currentSessionName || 'Current'} | Total Working Days: ${reportWorkingDays}`,
      headers: [
        'Code',
        'Teacher / Staff Name',
        'Working Days',
        'Present',
        'Absent',
        'Late',
        'Half Day',
        'Leave',
        'Late Arrivals',
        'Early Departures',
        'Total Hours',
        'Attendance %',
      ],
      rows: reportRows.map((r) => [
        r.teacher_code,
        r.full_name,
        r.total_working_days,
        r.present_days,
        r.absent_days,
        r.late_days,
        r.half_days,
        r.leave_days,
        r.late_arrivals,
        r.early_departures,
        r.total_working_hours,
        `${r.attendance_percentage.toFixed(1)}%`,
      ]),
    });
    notify('success', 'Teacher attendance report Excel downloaded.');
  };

  const exportHistoryPdf = async (printMode: boolean) => {
    if (!historyData) return;
    setExportBusy(true);
    try {
      const t = historyData.teacher;
      const opts = buildAttendancePdfOptions({
        title: `Teacher Attendance History — ${t.full_name}`,
        subtitle: `Code: ${t.teacher_code} · Session: ${currentSessionName || 'Current'} · Working Days: ${historyData.summary.totalWorkingDays} · Hours: ${historyData.summary.totalWorkingHours}h · Attendance: ${historyData.summary.percentage}%`,
        filename: `KGN_Teacher_History_${t.teacher_code}_${histYear || 'All'}.pdf`,
        orientation: 'landscape',
        brand,
        columns: [
          { header: 'Date', width: 28, mono: true },
          { header: 'Status', width: 28, align: 'center', bold: true },
          { header: 'Check In', width: 22, align: 'center', mono: true },
          { header: 'Check Out', width: 22, align: 'center', mono: true },
          { header: 'Hours', width: 22, align: 'right', mono: true },
          { header: 'Late / Early', width: 42, align: 'center' },
          { header: 'Remarks', width: 109 },
        ],
        rows: historyData.history.map((h) => [
          formatDate(h.attendance_date),
          { text: formatAttendanceStatus(h.status), color: statusPdfColor(h.status), bold: true },
          h.check_in_time || '-',
          h.check_out_time || '-',
          h.working_hours !== null ? `${h.working_hours.toFixed(2)}h` : '-',
          [
            h.is_late_arrival ? `Late ${h.late_minutes}m` : '',
            h.is_early_departure ? `Early ${h.early_minutes}m` : '',
          ]
            .filter(Boolean)
            .join(', ') || '-',
          h.remarks || '',
        ]),
      });
      if (printMode) {
        await printTableWithPdfFallback(opts, (fn) =>
          notify('success', `Direct print blocked — downloaded A4 PDF: ${fn}`)
        );
      } else {
        await downloadInstitutionalTablePdf(opts);
        notify('success', 'Teacher history PDF downloaded.');
      }
    } catch {
      notify('error', 'Failed to export teacher history PDF.');
    } finally {
      setExportBusy(false);
    }
  };

  const exportSalaryPdf = async (printMode: boolean) => {
    setExportBusy(true);
    try {
      const periodLabel = `${MONTH_NAMES[Number(salaryMonth) - 1]} ${salaryYear}`;
      const opts = buildAttendancePdfOptions({
        title: `Teacher Salary Attendance Summary — ${periodLabel}`,
        subtitle: `Academic Session: ${currentSessionName || 'Current'} · Monthly Working Days: ${salaryWorkingDays} · Deductions require explicit Director approval`,
        filename: `KGN_Salary_Attendance_Summary_${salaryYear}_${salaryMonth}.pdf`,
        orientation: 'landscape',
        brand,
        columns: [
          { header: 'Code', width: 22, mono: true },
          { header: 'Teacher Name', width: 52, bold: true },
          { header: 'Days', width: 16, align: 'right' },
          { header: 'P / A / L / HD / LV', width: 38, align: 'center', mono: true },
          { header: 'Att %', width: 18, align: 'right' },
          { header: 'Base Salary', width: 26, align: 'right', mono: true },
          { header: 'Suggested', width: 26, align: 'right', mono: true },
          { header: 'Approved Payable', width: 28, align: 'right', mono: true, bold: true },
          { header: 'Deduction', width: 23, align: 'center' },
          { header: 'Status', width: 24, align: 'center', bold: true },
        ],
        rows: salaryRows.map((r) => [
          r.teacher_code,
          r.full_name,
          String(r.total_working_days),
          `${r.present_days}/${r.absent_days}/${r.late_days}/${r.half_days}/${r.leave_days}`,
          `${r.attendance_percentage.toFixed(1)}%`,
          r.monthly_base_salary.toFixed(2),
          r.suggested_payable.toFixed(2),
          { text: r.approved_payable.toFixed(2), bold: true, color: [11, 34, 57] },
          r.deduction_approved ? 'Approved' : 'Not Deducted',
          {
            text: r.status === 'APPROVED' ? 'Approved' : 'Draft',
            color: r.status === 'APPROVED' ? [21, 128, 61] : [100, 116, 139],
            bold: true,
          },
        ]),
      });
      if (printMode) {
        await printTableWithPdfFallback(opts, (fn) =>
          notify('success', `Direct print blocked — downloaded A4 PDF: ${fn}`)
        );
      } else {
        await downloadInstitutionalTablePdf(opts);
        notify('success', 'Salary attendance summary PDF downloaded.');
      }
    } catch {
      notify('error', 'Failed to export salary summary PDF.');
    } finally {
      setExportBusy(false);
    }
  };

  const exportSalaryExcel = () => {
    const periodLabel = `${MONTH_NAMES[Number(salaryMonth) - 1]} ${salaryYear}`;
    downloadExcelSheet({
      filename: `KGN_Salary_Attendance_Summary_${salaryYear}_${salaryMonth}.xlsx`,
      sheetName: 'Salary Summary',
      title: `Teacher Salary Attendance Summary — ${periodLabel}`,
      subtitle: `Academic Session: ${currentSessionName || 'Current'} | Monthly Working Days: ${salaryWorkingDays} | No automatic deduction without Director approval`,
      headers: [
        'Code',
        'Teacher Name',
        'Working Days',
        'Present',
        'Absent',
        'Late',
        'Half Day',
        'Leave',
        'Total Hours',
        'Attendance %',
        'Base Salary',
        'Suggested Payable',
        'Deduction Approved',
        'Approved Payable',
        'Status',
        'Notes',
      ],
      rows: salaryRows.map((r) => [
        r.teacher_code,
        r.full_name,
        r.total_working_days,
        r.present_days,
        r.absent_days,
        r.late_days,
        r.half_days,
        r.leave_days,
        r.total_working_hours,
        `${r.attendance_percentage.toFixed(1)}%`,
        r.monthly_base_salary,
        r.suggested_payable,
        r.deduction_approved ? 'Yes' : 'No',
        r.approved_payable,
        r.status,
        r.notes,
      ]),
    });
    notify('success', 'Salary attendance summary Excel downloaded.');
  };

  const years = [now.getFullYear() + 1, now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2];

  // Live suggested payable preview inside salary modal
  const modalSuggestedPayable = useMemo(() => {
    if (!salaryTarget) return 0;
    const base = Number(salaryForm.monthlyBaseSalary);
    if (!Number.isFinite(base) || base <= 0) return 0;
    if (salaryTarget.total_working_days <= 0) return base;
    const payableUnits =
      salaryTarget.present_days +
      salaryTarget.late_days +
      salaryTarget.leave_days +
      salaryTarget.half_days * 0.5;
    return Math.round(((base * payableUnits) / salaryTarget.total_working_days) * 100) / 100;
  }, [salaryTarget, salaryForm.monthlyBaseSalary]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Teacher & Staff Attendance"
        description="Track daily check-in/out times, working hours, late arrivals, early departures, Director corrections with audit history, and salary attendance summary."
        actions={
          <button
            type="button"
            onClick={() => {
              setSettingsDraft(config);
              setSettingsOpen(true);
            }}
            className={secondaryBtnClass}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Shift Timings ({config.workStartTime}–{config.workEndTime})</span>
          </button>
        }
      />

      {setupError && (
        <AttendanceSetupBanner
          message={setupError}
          onRetry={() => {
            setSetupError(null);
            loadDashboard(date);
            if (tab === 'daily') loadDaily();
            else if (tab === 'history') loadHistory();
            else if (tab === 'reports') loadReport();
            else loadSalary();
          }}
        />
      )}

      {/* Teacher Attendance Dashboard KPIs */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[
          { label: 'Total Teachers', value: dashboard?.totalTeachers ?? dailyRows.length, cls: 'text-[#0B2239]', sub: 'Registered staff' },
          { label: 'Present Today', value: dashboard?.presentToday ?? 0, cls: 'text-[#15803D]', sub: `${formatDate(date)}` },
          { label: 'Absent Today', value: dashboard?.absentToday ?? 0, cls: 'text-red-700', sub: 'Marked absent' },
          { label: 'Late Today', value: dashboard?.lateToday ?? 0, cls: 'text-amber-700', sub: `${dashboard?.lateArrivalsCount ?? 0} late arrival(s)` },
          { label: 'On Leave Today', value: dashboard?.onLeaveToday ?? 0, cls: 'text-violet-700', sub: `${dashboard?.halfDayToday ?? 0} half day` },
        ].map((k) => (
          <div key={k.label} className="bg-white border border-slate-200 rounded-lg px-4 py-3.5 shadow-[0_1px_2px_rgba(11,34,57,0.03)]">
            <p className="text-[11px] font-medium text-slate-500">{k.label}</p>
            <p className={`font-mono text-3xl font-bold tabular-nums mt-1 ${k.cls}`}>{k.value}</p>
            <p className="text-[11px] text-slate-400 mt-1">{k.sub}</p>
          </div>
        ))}
      </section>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2 no-print">
        {(
          [
            { id: 'daily', label: 'Daily Attendance' },
            { id: 'history', label: 'Teacher History & Edit Log' },
            { id: 'reports', label: 'Monthly & Yearly Reports' },
            { id: 'salary', label: 'Salary Attendance Summary' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              tab === t.id
                ? 'bg-[#0B2239] text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ================= TAB 1: DAILY ENTRY ================= */}
      {tab === 'daily' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3 no-print">
            <div className="flex flex-wrap items-end gap-3 w-full lg:w-auto">
              <div>
                <label className={labelClass}>Attendance Date</label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className={`${inputClass} py-1.5 text-xs`}
                />
              </div>
              <div className="relative flex-1 sm:flex-initial min-w-[200px]">
                <label className={labelClass}>Search Staff</label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Name or code..."
                    className={`${inputClass} pl-8 py-1.5 text-xs`}
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={dailyRows.length === 0}
                onClick={handleMarkAllPresent}
                onDoubleClick={(e) => {
                  e.preventDefault();
                  handleClearAllPresent();
                }}
                title="Click to mark all Present · Click again or double-click to clear Present"
                className={
                  allMarkedPresent
                    ? 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] sm:min-h-0 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-400 rounded-md hover:bg-emerald-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer'
                    : secondaryBtnClass
                }
              >
                <CheckCheck className="w-3.5 h-3.5 text-[#15803D]" />
                <span>{allMarkedPresent ? 'Clear All Present' : 'Mark All Present'}</span>
              </button>
              <button
                type="button"
                disabled={exportBusy || dailyRows.length === 0}
                onClick={() => exportDailyPdf(false)}
                className={secondaryBtnClass}
              >
                <Download className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                disabled={dailyRows.length === 0}
                onClick={exportDailyExcel}
                className={secondaryBtnClass}
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D]" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                disabled={exportBusy || dailyRows.length === 0}
                onClick={() => exportDailyPdf(true)}
                className={secondaryBtnClass}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print A4</span>
              </button>
              <button
                type="button"
                disabled={savingDaily || dailyRows.length === 0}
                onClick={handleSaveDaily}
                className={greenBtnClass}
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingDaily ? 'Saving...' : 'Save Attendance'}</span>
              </button>
            </div>
          </div>

          {dailyLoading ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading teachers and staff...</div>
          ) : filteredDailyRows.length === 0 ? (
            <EmptyState
              title="No teachers registered"
              description="Register teachers in the Teachers module to begin marking attendance."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#0B2239] text-white">
                  <tr>
                    <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Teacher / Staff</th>
                    <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Status</th>
                    <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Check In</th>
                    <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Check Out</th>
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Hours</th>
                    <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Remarks</th>
                    <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap no-print">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDailyRows.map((row) => {
                    const ed = edits[row.teacher_id] || {
                      status: row.status,
                      checkInTime: row.check_in_time || '',
                      checkOutTime: row.check_out_time || '',
                      remarks: row.remarks || '',
                    };
                    const timeDisabled = ed.status === 'ABSENT' || ed.status === 'LEAVE';
                    const startMin = toMin(config.workStartTime) ?? 480;
                    const endMin = toMin(config.workEndTime) ?? 840;
                    const inMin = toMin(ed.checkInTime);
                    const outMin = toMin(ed.checkOutTime);
                    const liveLate =
                      !timeDisabled && inMin !== null && inMin > startMin + config.lateGraceMinutes
                        ? inMin - startMin
                        : 0;
                    const liveEarly =
                      !timeDisabled && outMin !== null && outMin < endMin - config.earlyGraceMinutes
                        ? endMin - outMin
                        : 0;

                    return (
                      <tr key={row.teacher_id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <p className="font-semibold text-slate-900">{row.full_name}</p>
                          <p className="text-[10px] font-mono text-slate-500">
                            {row.teacher_code}
                            {row.qualification ? ` · ${row.qualification}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <div className="inline-flex flex-wrap gap-1 no-print">
                            {STATUS_BUTTONS.map((btn) => {
                              const active = ed.status === btn.value;
                              return (
                                <button
                                  key={btn.value}
                                  type="button"
                                  onClick={() =>
                                    setEdits((prev) => ({
                                      ...prev,
                                      [row.teacher_id]: {
                                        ...ed,
                                        status: btn.value,
                                        checkInTime:
                                          btn.value === 'ABSENT' || btn.value === 'LEAVE'
                                            ? ''
                                            : ed.checkInTime || config.workStartTime,
                                        checkOutTime:
                                          btn.value === 'ABSENT' || btn.value === 'LEAVE'
                                            ? ''
                                            : ed.checkOutTime,
                                      },
                                    }))
                                  }
                                  className={`px-2 py-1 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                                    active ? btn.activeCls : btn.idleCls
                                  }`}
                                >
                                  {btn.label}
                                </button>
                              );
                            })}
                          </div>
                          <span className="hidden print:inline font-semibold">
                            {formatAttendanceStatus(ed.status)}
                          </span>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <input
                            type="time"
                            disabled={timeDisabled}
                            value={timeDisabled ? '' : ed.checkInTime}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [row.teacher_id]: { ...ed, checkInTime: e.target.value },
                              }))
                            }
                            className="px-2 py-1 text-xs font-mono border border-slate-300 rounded disabled:bg-slate-100 disabled:text-slate-400"
                          />
                          {liveLate > 0 && (
                            <p className="text-[10px] font-semibold text-amber-700 mt-0.5">
                              Late +{liveLate}m
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <input
                            type="time"
                            disabled={timeDisabled}
                            value={timeDisabled ? '' : ed.checkOutTime}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [row.teacher_id]: { ...ed, checkOutTime: e.target.value },
                              }))
                            }
                            className="px-2 py-1 text-xs font-mono border border-slate-300 rounded disabled:bg-slate-100 disabled:text-slate-400"
                          />
                          {liveEarly > 0 && (
                            <p className="text-[10px] font-semibold text-blue-700 mt-0.5">
                              Early -{liveEarly}m
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {timeDisabled ? '—' : previewWorkingHours(ed.checkInTime, ed.checkOutTime)}
                        </td>
                        <td className="px-3 py-2 min-w-[140px]">
                          <input
                            type="text"
                            value={ed.remarks}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [row.teacher_id]: { ...ed, remarks: e.target.value },
                              }))
                            }
                            placeholder="Optional note..."
                            maxLength={200}
                            className="w-full px-2 py-1 text-xs border border-slate-300 rounded focus:outline-none focus:border-[#15803D]"
                          />
                        </td>
                        <td className="px-3 py-2 text-center whitespace-nowrap no-print">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedTeacherId(String(row.teacher_id));
                                setTab('history');
                              }}
                              title="View History & Edit Audit Log"
                              className="p-1.5 text-slate-600 hover:text-[#0B2239] hover:bg-slate-100 rounded cursor-pointer"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                            {row.attendance_id && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openCorrection(row)}
                                  title="Director Correction (logged in audit history)"
                                  className="p-1.5 text-slate-600 hover:text-[#15803D] hover:bg-emerald-50 rounded cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(row)}
                                  title="Delete saved record"
                                  className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 2: HISTORY & EDIT AUDIT LOG ================= */}
      {tab === 'history' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 no-print">
            <div>
              <label className={labelClass}>Select Teacher / Staff</label>
              <select
                value={selectedTeacherId}
                onChange={(e) => setSelectedTeacherId(e.target.value)}
                className={inputClass}
              >
                {dailyRows.map((t) => (
                  <option key={t.teacher_id} value={t.teacher_id}>
                    {t.full_name} ({t.teacher_code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Year</label>
              <select value={histYear} onChange={(e) => setHistYear(e.target.value)} className={inputClass}>
                <option value="">All Years</option>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Month</label>
              <select
                value={histMonth}
                onChange={(e) => setHistMonth(e.target.value)}
                disabled={!histYear}
                className={inputClass}
              >
                <option value="">Full Year</option>
                {MONTH_NAMES.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {histLoading ? (
            <div className="p-8 text-center text-xs text-slate-500 bg-white border border-slate-200 rounded-lg">
              Loading teacher history and edit log...
            </div>
          ) : !historyData ? (
            <EmptyState title="Select a teacher" description="Choose a teacher above to inspect history and corrections." />
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                {[
                  { label: 'Working Days', value: historyData.summary.totalWorkingDays, cls: 'text-[#0B2239]' },
                  { label: 'Present', value: historyData.summary.present, cls: 'text-[#15803D]' },
                  { label: 'Absent', value: historyData.summary.absent, cls: 'text-red-700' },
                  { label: 'Late', value: historyData.summary.late, cls: 'text-amber-700' },
                  { label: 'Half Day', value: historyData.summary.halfDay, cls: 'text-blue-700' },
                  { label: 'Leave', value: historyData.summary.leave, cls: 'text-violet-700' },
                  {
                    label: 'Attendance %',
                    value: `${historyData.summary.percentage.toFixed(1)}%`,
                    cls: historyData.summary.percentage >= 80 ? 'text-[#15803D]' : 'text-red-700',
                  },
                ].map((k) => (
                  <div key={k.label} className="bg-white border border-slate-200 rounded-lg px-3.5 py-3">
                    <p className="text-[11px] font-medium text-slate-500">{k.label}</p>
                    <p className={`font-mono text-xl font-bold tabular-nums mt-0.5 ${k.cls}`}>{k.value}</p>
                  </div>
                ))}
              </div>

              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#0B2239]">{historyData.teacher.full_name}</h3>
                    <p className="text-xs text-slate-500">
                      {historyData.teacher.teacher_code} · Total Working Hours:{' '}
                      <strong className="text-slate-800">{historyData.summary.totalWorkingHours} hrs</strong> · Late Arrivals: {historyData.summary.lateArrivals} · Early Departures: {historyData.summary.earlyDepartures}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 no-print">
                    <button
                      type="button"
                      disabled={exportBusy || historyData.history.length === 0}
                      onClick={() => exportHistoryPdf(false)}
                      className={secondaryBtnClass}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportBusy || historyData.history.length === 0}
                      onClick={() => exportHistoryPdf(true)}
                      className={primaryBtnClass}
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print A4</span>
                    </button>
                  </div>
                </div>
                {historyData.history.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">No attendance entries found for this period.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-[#0B2239] text-white">
                        <tr>
                          <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Check In</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Check Out</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Hours</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Flags</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Remarks</th>
                          <th className="px-4 py-2.5 text-center font-semibold no-print">Correct</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {historyData.history.map((h) => (
                          <tr key={h.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2.5 font-mono whitespace-nowrap">{formatDate(h.attendance_date)}</td>
                            <td className="px-4 py-2.5 font-semibold whitespace-nowrap">{formatAttendanceStatus(h.status)}</td>
                            <td className="px-4 py-2.5 font-mono whitespace-nowrap">{h.check_in_time || '—'}</td>
                            <td className="px-4 py-2.5 font-mono whitespace-nowrap">{h.check_out_time || '—'}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                              {h.working_hours !== null ? `${h.working_hours.toFixed(2)}h` : '—'}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap text-[11px]">
                              {h.is_late_arrival && <span className="text-amber-700 font-semibold mr-2">Late +{h.late_minutes}m</span>}
                              {h.is_early_departure && <span className="text-blue-700 font-semibold">Early -{h.early_minutes}m</span>}
                              {!h.is_late_arrival && !h.is_early_departure && <span className="text-slate-400">—</span>}
                            </td>
                            <td className="px-4 py-2.5 text-slate-600">{h.remarks || '—'}</td>
                            <td className="px-4 py-2.5 text-center no-print">
                              <button
                                type="button"
                                onClick={() =>
                                  openCorrection({
                                    attendance_id: h.id,
                                    teacher_id: historyData.teacher.id,
                                    teacher_code: historyData.teacher.teacher_code,
                                    full_name: historyData.teacher.full_name,
                                    qualification: historyData.teacher.qualification,
                                    phone: historyData.teacher.phone,
                                    teacher_status: 'ACTIVE',
                                    status: h.status,
                                    check_in_time: h.check_in_time || '',
                                    check_out_time: h.check_out_time || '',
                                    working_hours: h.working_hours,
                                    is_late_arrival: h.is_late_arrival,
                                    is_early_departure: h.is_early_departure,
                                    late_minutes: h.late_minutes,
                                    early_minutes: h.early_minutes,
                                    remarks: h.remarks,
                                    updated_at: null,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#0B2239] bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Correct</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Immutable Audit History */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#0B2239]" />
                  <h3 className="text-sm font-bold text-[#0B2239]">Director Edit History (Audit Log)</h3>
                </div>
                {historyData.editHistory.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">No changes logged for this teacher yet.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2 text-left font-semibold">Date</th>
                          <th className="px-4 py-2 text-left font-semibold">Action</th>
                          <th className="px-4 py-2 text-left font-semibold">Previous Value</th>
                          <th className="px-4 py-2 text-left font-semibold">New Value</th>
                          <th className="px-4 py-2 text-left font-semibold">Reason</th>
                          <th className="px-4 py-2 text-left font-semibold">By / Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {historyData.editHistory.map((log) => (
                          <tr key={log.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2 font-mono whitespace-nowrap">{formatDate(log.attendance_date)}</td>
                            <td className="px-4 py-2 font-semibold whitespace-nowrap text-[#0B2239]">{log.action}</td>
                            <td className="px-4 py-2 text-slate-500">{formatHistoryJson(log.previous_data)}</td>
                            <td className="px-4 py-2 text-slate-800">{formatHistoryJson(log.new_data)}</td>
                            <td className="px-4 py-2 text-slate-700">{log.reason || '—'}</td>
                            <td className="px-4 py-2 text-slate-500 whitespace-nowrap">
                              <span className="font-medium text-slate-700">{log.changed_by_username}</span>
                              <span className="block text-[10px] font-mono">{formatDateTime(log.changed_at)}</span>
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
      )}

      {/* ================= TAB 3: REPORTS ================= */}
      {tab === 'reports' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 no-print">
            <div>
              <label className={labelClass}>Report Type</label>
              <select
                value={reportMode}
                onChange={(e) => setReportMode(e.target.value as 'monthly' | 'yearly')}
                className={inputClass}
              >
                <option value="monthly">Monthly Report</option>
                <option value="yearly">Yearly Report</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Year</label>
              <select value={reportYear} onChange={(e) => setReportYear(e.target.value)} className={inputClass}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            {reportMode === 'monthly' && (
              <div>
                <label className={labelClass}>Month</label>
                <select value={reportMonth} onChange={(e) => setReportMonth(e.target.value)} className={inputClass}>
                  {MONTH_NAMES.map((m, idx) => (
                    <option key={m} value={idx + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#0B2239]">
                  Teacher &amp; Staff {reportMode === 'monthly' ? `${MONTH_NAMES[Number(reportMonth) - 1]} ${reportYear}` : `Year ${reportYear}`} Report
                </h3>
                <p className="text-xs text-slate-500">
                  Recorded Working Days: <strong className="text-slate-800">{reportWorkingDays}</strong>
                </p>
              </div>
              <div className="flex flex-wrap gap-2 no-print">
                <button type="button" disabled={exportBusy || reportRows.length === 0} onClick={() => exportReportPdf(false)} className={secondaryBtnClass}>
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
                <button type="button" disabled={reportRows.length === 0} onClick={exportReportExcel} className={secondaryBtnClass}>
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D]" />
                  <span>Download Excel</span>
                </button>
                <button type="button" disabled={exportBusy || reportRows.length === 0} onClick={() => exportReportPdf(true)} className={primaryBtnClass}>
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print A4</span>
                </button>
              </div>
            </div>

            {reportLoading ? (
              <div className="p-8 text-center text-xs text-slate-500">Generating report...</div>
            ) : reportRows.length === 0 ? (
              <EmptyState title="No records found" description="No teacher attendance recorded for this period yet." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#0B2239] text-white">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold">Code</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Teacher / Staff</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Working Days</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Present</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Absent</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Late</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Half Day</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Leave</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Total Hrs</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Att. %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportRows.map((r) => (
                      <tr key={r.teacher_id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-mono text-slate-600">{r.teacher_code}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">{r.full_name}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{r.total_working_days}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#15803D] font-semibold">{r.present_days}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-700">{r.absent_days}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">{r.late_days}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-blue-700">{r.half_days}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-violet-700">{r.leave_days}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{r.total_working_hours.toFixed(1)}h</td>
                        <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold ${r.attendance_percentage >= 80 ? 'text-[#15803D]' : 'text-red-700'}`}>
                          {r.attendance_percentage.toFixed(1)}%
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

      {/* ================= TAB 4: SALARY ATTENDANCE SUMMARY ================= */}
      {tab === 'salary' && (
        <div className="space-y-4">
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3 text-xs text-emerald-950 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
            <p>
              <strong>Director Approval Protection:</strong> Attendance data calculates a{' '}
              <em>suggested</em> payable amount for reference only. Salaries are{' '}
              <strong>never automatically deducted</strong> unless you explicitly enable deduction approval and approve the record.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 no-print">
            <div>
              <label className={labelClass}>Year</label>
              <select value={salaryYear} onChange={(e) => setSalaryYear(e.target.value)} className={inputClass}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Month</label>
              <select value={salaryMonth} onChange={(e) => setSalaryMonth(e.target.value)} className={inputClass}>
                {MONTH_NAMES.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <div className="text-xs text-slate-600 pb-2">
                Monthly Working Days Recorded:{' '}
                <strong className="text-[#0B2239] font-mono">{salaryWorkingDays}</strong>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#0B2239]">
                Salary Attendance Summary — {MONTH_NAMES[Number(salaryMonth) - 1]} {salaryYear}
              </h3>
              <div className="flex flex-wrap gap-2 no-print">
                <button type="button" disabled={exportBusy || salaryRows.length === 0} onClick={() => exportSalaryPdf(false)} className={secondaryBtnClass}>
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button type="button" disabled={salaryRows.length === 0} onClick={exportSalaryExcel} className={secondaryBtnClass}>
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D]" />
                  <span>Excel</span>
                </button>
                <button type="button" disabled={exportBusy || salaryRows.length === 0} onClick={() => exportSalaryPdf(true)} className={primaryBtnClass}>
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print A4</span>
                </button>
              </div>
            </div>

            {salaryLoading ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading salary attendance summary...</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#0B2239] text-white">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold">Teacher / Staff</th>
                      <th className="px-3 py-2.5 text-center font-semibold">P / A / L / HD / LV</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Att %</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Base Salary</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Suggested</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Approved Payable</th>
                      <th className="px-3 py-2.5 text-center font-semibold">Deduction</th>
                      <th className="px-3 py-2.5 text-center font-semibold">Status</th>
                      <th className="px-3 py-2.5 text-right font-semibold no-print">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {salaryRows.map((r) => (
                      <tr key={r.teacher_id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <p className="font-semibold text-slate-900">{r.full_name}</p>
                          <p className="text-[10px] font-mono text-slate-500">{r.teacher_code}</p>
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono text-slate-700 whitespace-nowrap">
                          {r.present_days} / {r.absent_days} / {r.late_days} / {r.half_days} / {r.leave_days}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {r.attendance_percentage.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          ₹{r.monthly_base_salary.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500">
                          ₹{r.suggested_payable.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-[#0B2239]">
                          ₹{r.approved_payable.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span className={r.deduction_approved ? 'text-amber-700 font-semibold' : 'text-slate-500'}>
                            {r.deduction_approved ? 'Approved' : 'Not Deducted'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span className={r.status === 'APPROVED' ? 'text-[#15803D] font-semibold' : 'text-slate-500'}>
                            {r.status === 'APPROVED' ? 'Approved' : 'Draft'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right no-print">
                          <button
                            type="button"
                            onClick={() => openSalaryModal(r)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-[#0B2239] hover:bg-[#123557] rounded cursor-pointer"
                          >
                            Calculate / Approve
                          </button>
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

      {/* ================= SHIFT TIMINGS MODAL ================= */}
      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="School Shift Timings & Grace Period"
        subtitle="Used to automatically detect late arrivals, early departures, and working hours."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>School Start Time</label>
              <input
                type="time"
                required
                value={settingsDraft.workStartTime}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, workStartTime: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>School End Time</label>
              <input
                type="time"
                required
                value={settingsDraft.workEndTime}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, workEndTime: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Late Grace (minutes)</label>
              <input
                type="number"
                min={0}
                max={180}
                value={settingsDraft.lateGraceMinutes}
                onChange={(e) =>
                  setSettingsDraft({ ...settingsDraft, lateGraceMinutes: Number(e.target.value) || 0 })
                }
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Early Exit Grace (min)</label>
              <input
                type="number"
                min={0}
                max={180}
                value={settingsDraft.earlyGraceMinutes}
                onChange={(e) =>
                  setSettingsDraft({ ...settingsDraft, earlyGraceMinutes: Number(e.target.value) || 0 })
                }
                className={inputClass}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={() => setSettingsOpen(false)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" disabled={savingSettings} className={greenBtnClass}>
              {savingSettings ? 'Saving...' : 'Save Shift Timings'}
            </button>
          </div>
        </form>
      </Modal>

      {/* ================= DIRECTOR CORRECTION MODAL ================= */}
      <Modal
        open={Boolean(correctTarget)}
        onClose={() => setCorrectTarget(null)}
        title="Director Attendance Correction"
        subtitle={correctTarget ? `${correctTarget.full_name} (${correctTarget.teacher_code})` : ''}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveCorrection} className="space-y-4">
          <div>
            <label className={labelClass}>Corrected Status</label>
            <select
              value={correctForm.status}
              onChange={(e) => setCorrectForm({ ...correctForm, status: e.target.value as TeacherAttStatus })}
              className={inputClass}
            >
              {STATUS_BUTTONS.map((b) => (
                <option key={b.value} value={b.value}>
                  {b.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Check In Time</label>
              <input
                type="time"
                value={correctForm.checkInTime}
                disabled={correctForm.status === 'ABSENT' || correctForm.status === 'LEAVE'}
                onChange={(e) => setCorrectForm({ ...correctForm, checkInTime: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Check Out Time</label>
              <input
                type="time"
                value={correctForm.checkOutTime}
                disabled={correctForm.status === 'ABSENT' || correctForm.status === 'LEAVE'}
                onChange={(e) => setCorrectForm({ ...correctForm, checkOutTime: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>
          <div>
            <label className={labelClass}>Remarks</label>
            <input
              type="text"
              maxLength={200}
              value={correctForm.remarks}
              onChange={(e) => setCorrectForm({ ...correctForm, remarks: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Reason for Correction * (Saved in Audit History)</label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={300}
              placeholder="e.g., Forgot morning check-in; verified by Principal"
              value={correctForm.reason}
              onChange={(e) => setCorrectForm({ ...correctForm, reason: e.target.value })}
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={() => setCorrectTarget(null)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" disabled={correcting} className={primaryBtnClass}>
              {correcting ? 'Saving...' : 'Save Correction & Log History'}
            </button>
          </div>
        </form>
      </Modal>

      {/* ================= SALARY CALCULATION & APPROVAL MODAL ================= */}
      <Modal
        open={Boolean(salaryTarget)}
        onClose={() => setSalaryTarget(null)}
        title="Salary Attendance Calculation"
        subtitle={
          salaryTarget
            ? `${salaryTarget.full_name} — ${MONTH_NAMES[Number(salaryMonth) - 1]} ${salaryYear}`
            : ''
        }
        maxWidthClass="max-w-lg"
      >
        {salaryTarget && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 text-xs bg-slate-50 border border-slate-200 rounded-md p-3">
              <div>
                <span className="text-slate-500 block">Working Days</span>
                <strong className="font-mono text-slate-900">{salaryTarget.total_working_days}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">P / A / L / HD / LV</span>
                <strong className="font-mono text-slate-900">
                  {salaryTarget.present_days}/{salaryTarget.absent_days}/{salaryTarget.late_days}/{salaryTarget.half_days}/{salaryTarget.leave_days}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Attendance %</span>
                <strong className="font-mono text-[#15803D]">
                  {salaryTarget.attendance_percentage.toFixed(1)}%
                </strong>
              </div>
            </div>

            <div>
              <label className={labelClass}>Monthly Base Salary (₹)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={salaryForm.monthlyBaseSalary}
                onChange={(e) => {
                  const v = e.target.value;
                  setSalaryForm((prev) => ({
                    ...prev,
                    monthlyBaseSalary: v,
                    approvedPayable: prev.deductionApproved ? prev.approvedPayable : v,
                  }));
                }}
                placeholder="e.g., 18000"
                className={inputClass}
              />
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs flex items-center justify-between">
              <span className="text-slate-600">Suggested payable (based on attendance):</span>
              <strong className="font-mono text-slate-900">
                ₹{modalSuggestedPayable.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
              </strong>
            </div>

            <label className="flex items-start gap-2.5 p-3 border border-amber-200 bg-amber-50 rounded-md text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={salaryForm.deductionApproved}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setSalaryForm((prev) => ({
                    ...prev,
                    deductionApproved: checked,
                    approvedPayable: checked ? String(modalSuggestedPayable) : prev.monthlyBaseSalary,
                  }));
                }}
                className="mt-0.5"
              />
              <span className="text-amber-950">
                <strong>Director Approval for Deduction:</strong> Check this only if you explicitly authorize applying an attendance-based salary deduction. Otherwise, the full base salary is retained.
              </span>
            </label>

            {salaryForm.deductionApproved && (
              <div>
                <label className={labelClass}>Director-Approved Payable Amount (₹)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={salaryForm.approvedPayable}
                  onChange={(e) => setSalaryForm({ ...salaryForm, approvedPayable: e.target.value })}
                  className={inputClass}
                />
              </div>
            )}

            <div>
              <label className={labelClass}>Notes (Optional)</label>
              <input
                type="text"
                maxLength={250}
                value={salaryForm.notes}
                onChange={(e) => setSalaryForm({ ...salaryForm, notes: e.target.value })}
                placeholder="Approval note or adjustment details..."
                className={inputClass}
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setSalaryTarget(null)} className={secondaryBtnClass}>
                Cancel
              </button>
              <button
                type="button"
                disabled={savingSalary}
                onClick={() => handleSaveSalary(false)}
                className={secondaryBtnClass}
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={savingSalary}
                onClick={() => handleSaveSalary(true)}
                className={greenBtnClass}
              >
                {savingSalary ? 'Saving...' : 'Approve Summary'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteRecord}
        title="Delete Teacher Attendance Entry"
        message={
          deleteTarget
            ? `Remove the attendance record for ${deleteTarget.full_name} on ${formatDate(date)}? This deletion will be logged in the Director edit history.`
            : ''
        }
        confirmLabel="Delete & Log"
        tone="danger"
        loading={deleting}
      />
    </div>
  );
};
