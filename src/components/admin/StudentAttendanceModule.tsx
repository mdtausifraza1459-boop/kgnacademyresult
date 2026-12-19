import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCheck,
  Download,
  FileSpreadsheet,
  History,
  Printer,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import { apiRequest, formatDate } from '../../lib/api';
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
  PageHeader,
  greenBtnClass,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';
import { AttendanceSetupBanner } from './AttendanceSetupBanner';

type StudentAttStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'LEAVE';

interface SessionItem {
  id: number;
  name: string;
  is_current: number;
}

interface ClassItem {
  id: number;
  name: string;
  numeric_order: number;
  active_student_count?: number;
  total_student_count?: number;
  sections: Array<{ id: number; name: string }>;
}

interface StudentListItem {
  id: number;
  full_name: string;
  admission_number: string;
  class_name: string | null;
  section_name: string | null;
  current_roll_number: number | null;
}

interface DailyRow {
  attendance_id: number | null;
  student_id: number;
  student_code: string;
  admission_number: string;
  roll_number: number;
  full_name: string;
  guardian_name: string;
  guardian_phone: string;
  class_id?: number;
  class_name?: string;
  section_id: number | null;
  section_name: string | null;
  status: StudentAttStatus | null;
  remarks: string;
  updated_at: string | null;
}

interface StudentHistoryPayload {
  student: {
    id: number;
    student_code: string;
    admission_number: string;
    full_name: string;
    guardian_name: string;
    roll_number: number | null;
    class_name: string;
    section_name: string | null;
  };
  summary: {
    totalDays: number;
    present: number;
    absent: number;
    late: number;
    leave: number;
    percentage: number;
  };
  history: Array<{
    id: number;
    attendance_date: string;
    status: StudentAttStatus;
    remarks: string;
    class_name: string;
    section_name: string | null;
    session_name: string;
    updated_at: string;
  }>;
}

interface StudentReportRow {
  student_id: number;
  admission_number: string;
  roll_number: number;
  full_name: string;
  class_name?: string;
  section_name: string | null;
  total_days: number;
  present: number;
  absent: number;
  late: number;
  leave: number;
  percentage: number;
}

const STATUS_BUTTONS: Array<{ value: StudentAttStatus; label: string; activeCls: string; idleCls: string }> = [
  {
    value: 'PRESENT',
    label: 'Present',
    activeCls: 'bg-[#15803D] text-white border-[#15803D]',
    idleCls: 'bg-white text-slate-600 border-slate-300 hover:border-[#15803D] hover:text-[#15803D]',
  },
  {
    value: 'ABSENT',
    label: 'Absent',
    activeCls: 'bg-red-700 text-white border-red-700',
    idleCls: 'bg-white text-slate-600 border-slate-300 hover:border-red-600 hover:text-red-700',
  },
  {
    value: 'LATE',
    label: 'Late',
    activeCls: 'bg-amber-600 text-white border-amber-600',
    idleCls: 'bg-white text-slate-600 border-slate-300 hover:border-amber-600 hover:text-amber-700',
  },
  {
    value: 'LEAVE',
    label: 'Leave',
    activeCls: 'bg-violet-700 text-white border-violet-700',
    idleCls: 'bg-white text-slate-600 border-slate-300 hover:border-violet-600 hover:text-violet-700',
  },
];

function extractSetupError(err: unknown): string | null {
  if (err instanceof Error && /attendance_migration\.sql|tables are not set up/i.test(err.message)) {
    return err.message;
  }
  return null;
}

export const StudentAttendanceModule: React.FC = () => {
  const { brand, notify } = useAuth();
  const now = new Date();

  const [tab, setTab] = useState<'daily' | 'history' | 'reports'>('daily');
  const [setupError, setSetupError] = useState<string | null>(null);

  // Reference metadata
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [studentsList, setStudentsList] = useState<StudentListItem[]>([]);

  // Daily Entry state
  const [sessionId, setSessionId] = useState('');
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [date, setDate] = useState(getTodayDateString());
  const [search, setSearch] = useState('');
  const [dailyRows, setDailyRows] = useState<DailyRow[]>([]);
  const [dailyMeta, setDailyMeta] = useState<{ sessionName: string; className: string }>({
    sessionName: '',
    className: '',
  });
  const [edits, setEdits] = useState<Record<number, { status: StudentAttStatus | null; remarks: string }>>({});
  const [dailyLoading, setDailyLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DailyRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  // History state
  const [studentSearch, setStudentSearch] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [histYear, setHistYear] = useState(String(now.getFullYear()));
  const [histMonth, setHistMonth] = useState('');
  const [historyData, setHistoryData] = useState<StudentHistoryPayload | null>(null);
  const [histLoading, setHistLoading] = useState(false);

  // Reports state
  const [reportMode, setReportMode] = useState<'monthly' | 'yearly'>('monthly');
  const [reportYear, setReportYear] = useState(String(now.getFullYear()));
  const [reportMonth, setReportMonth] = useState(String(now.getMonth() + 1));
  const [reportRows, setReportRows] = useState<StudentReportRow[]>([]);
  const [reportMeta, setReportMeta] = useState<{
    sessionName: string;
    className: string;
    workingDays: number;
  }>({ sessionName: '', className: '', workingDays: 0 });
  const [reportLoading, setReportLoading] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);

  // Load sessions, classes, students
  useEffect(() => {
    Promise.all([
      apiRequest<{ sessions: SessionItem[] }>('/api/admin/sessions'),
      apiRequest<{ classes: ClassItem[] }>('/api/admin/classes'),
      apiRequest<{ students: StudentListItem[] }>('/api/admin/students'),
    ])
      .then(([sRes, cRes, stRes]) => {
        setSessions(sRes.sessions || []);
        const current = (sRes.sessions || []).find((s) => Number(s.is_current) === 1) || sRes.sessions?.[0];
        if (current) setSessionId(String(current.id));

        const sortedClasses = [...(cRes.classes || [])].sort(
          (a, b) => (a.numeric_order ?? 999) - (b.numeric_order ?? 999) || a.name.localeCompare(b.name)
        );
        setClasses(sortedClasses);
        setClassId('ALL');

        setStudentsList(stRes.students || []);
        if (stRes.students?.[0]) setSelectedStudentId(String(stRes.students[0].id));
      })
      .catch((err: unknown) => {
        notify('error', err instanceof Error ? err.message : 'Failed to load class metadata.');
      });
  }, [notify]);

  const activeClass = useMemo(
    () => (classId === 'ALL' ? null : classes.find((c) => String(c.id) === classId) || null),
    [classes, classId]
  );

  const totalStudentsCount = useMemo(
    () =>
      classes.reduce(
        (sum, c) => sum + Number(c.active_student_count ?? c.total_student_count ?? 0),
        0
      ) || studentsList.length,
    [classes, studentsList.length]
  );

  // Reset section if class changes
  useEffect(() => {
    setSectionId('');
  }, [classId]);

  const loadDailySheet = useCallback(async () => {
    if (!sessionId || !classId || !date) return;
    setDailyLoading(true);
    setSetupError(null);
    try {
      const qs = new URLSearchParams({
        academicSessionId: sessionId,
        classId,
        date,
      });
      if (sectionId) qs.set('sectionId', sectionId);
      const res = await apiRequest<{
        sessionName: string;
        className: string;
        rows: DailyRow[];
      }>(`/api/admin/attendance/students?${qs.toString()}`);
      setDailyMeta({ sessionName: res.sessionName, className: res.className });
      setDailyRows(res.rows || []);
      const nextEdits: Record<number, { status: StudentAttStatus | null; remarks: string }> = {};
      for (const r of res.rows || []) {
        nextEdits[r.student_id] = {
          status: r.status,
          remarks: r.remarks || '',
        };
      }
      setEdits(nextEdits);
    } catch (err: unknown) {
      const m = extractSetupError(err);
      if (m) {
        setSetupError(m);
      } else {
        notify('error', err instanceof Error ? err.message : 'Failed to load student attendance.');
      }
    } finally {
      setDailyLoading(false);
    }
  }, [sessionId, classId, sectionId, date, notify]);

  useEffect(() => {
    if (tab === 'daily' && sessionId && classId && date) {
      loadDailySheet();
    }
  }, [tab, loadDailySheet, sessionId, classId, date]);

  const loadHistory = useCallback(async () => {
    if (!selectedStudentId) return;
    setHistLoading(true);
    setSetupError(null);
    try {
      const qs = new URLSearchParams();
      if (histYear) qs.set('year', histYear);
      if (histYear && histMonth) qs.set('month', histMonth);
      const res = await apiRequest<StudentHistoryPayload>(
        `/api/admin/attendance/students/${selectedStudentId}/history?${qs.toString()}`
      );
      setHistoryData(res);
    } catch (err: unknown) {
      const m = extractSetupError(err);
      if (m) setSetupError(m);
      else notify('error', err instanceof Error ? err.message : 'Failed to load student history.');
    } finally {
      setHistLoading(false);
    }
  }, [selectedStudentId, histYear, histMonth, notify]);

  useEffect(() => {
    if (tab === 'history' && selectedStudentId) {
      loadHistory();
    }
  }, [tab, selectedStudentId, loadHistory]);

  const loadReport = useCallback(async () => {
    if (!sessionId || !classId) return;
    setReportLoading(true);
    setSetupError(null);
    try {
      const qs = new URLSearchParams({
        mode: reportMode,
        year: reportYear,
        academicSessionId: sessionId,
        classId,
      });
      if (reportMode === 'monthly') qs.set('month', reportMonth);
      if (sectionId) qs.set('sectionId', sectionId);
      const res = await apiRequest<{
        sessionName: string;
        className: string;
        workingDays: number;
        rows: StudentReportRow[];
      }>(`/api/admin/attendance/students/report?${qs.toString()}`);
      setReportMeta({
        sessionName: res.sessionName,
        className: res.className,
        workingDays: res.workingDays,
      });
      setReportRows(res.rows || []);
    } catch (err: unknown) {
      const m = extractSetupError(err);
      if (m) setSetupError(m);
      else notify('error', err instanceof Error ? err.message : 'Failed to load report.');
    } finally {
      setReportLoading(false);
    }
  }, [sessionId, classId, sectionId, reportMode, reportYear, reportMonth, notify]);

  useEffect(() => {
    if (tab === 'reports' && sessionId && classId) {
      loadReport();
    }
  }, [tab, loadReport, sessionId, classId]);

  // Live daily counts
  const liveSummary = useMemo(() => {
    let present = 0;
    let absent = 0;
    let late = 0;
    let leave = 0;
    let unmarked = 0;
    for (const r of dailyRows) {
      const st = edits[r.student_id]?.status ?? null;
      if (st === 'PRESENT') present += 1;
      else if (st === 'ABSENT') absent += 1;
      else if (st === 'LATE') late += 1;
      else if (st === 'LEAVE') leave += 1;
      else unmarked += 1;
    }
    return { total: dailyRows.length, present, absent, late, leave, unmarked };
  }, [dailyRows, edits]);

  const filteredDailyRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return dailyRows;
    return dailyRows.filter((r) =>
      [r.full_name, r.admission_number, String(r.roll_number), r.section_name || '']
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [dailyRows, search]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return studentsList;
    return studentsList.filter((s) =>
      [s.full_name, s.admission_number, s.class_name || '', String(s.current_roll_number ?? '')]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [studentsList, studentSearch]);

  const allMarkedPresent = useMemo(
    () =>
      dailyRows.length > 0 &&
      dailyRows.every((r) => (edits[r.student_id]?.status ?? null) === 'PRESENT'),
    [dailyRows, edits]
  );

  const handleClearAllPresent = () => {
    setEdits((prev) => {
      const next = { ...prev };
      for (const r of dailyRows) {
        if ((next[r.student_id]?.status ?? null) === 'PRESENT') {
          next[r.student_id] = {
            status: null,
            remarks: next[r.student_id]?.remarks || '',
          };
        }
      }
      return next;
    });
    notify('info', 'Present cleared from all students.');
  };

  const handleMarkAllPresent = () => {
    if (allMarkedPresent) {
      handleClearAllPresent();
      return;
    }
    setEdits((prev) => {
      const next = { ...prev };
      for (const r of dailyRows) {
        next[r.student_id] = {
          status: 'PRESENT',
          remarks: next[r.student_id]?.remarks || '',
        };
      }
      return next;
    });
    notify('info', 'All students marked Present. Click again or double-click to clear Present.');
  };

  const handleSaveDaily = async () => {
    const records = dailyRows
      .map((r) => {
        const ed = edits[r.student_id];
        if (!ed?.status) return null;
        return {
          studentId: r.student_id,
          status: ed.status,
          remarks: ed.remarks || '',
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (records.length === 0) {
      notify('error', 'Mark attendance for at least one student before saving.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ savedCount: number }>('/api/admin/attendance/students/bulk', {
        method: 'POST',
        body: {
          date,
          academicSessionId: Number(sessionId),
          classId: classId === 'ALL' ? 'ALL' : Number(classId),
          records,
        },
      });
      notify('success', `Saved attendance for ${res.savedCount} student(s) on ${date}.`);
      await loadDailySheet();
    } catch (err: unknown) {
      const m = extractSetupError(err);
      if (m) setSetupError(m);
      else notify('error', err instanceof Error ? err.message : 'Failed to save attendance.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRecord = async () => {
    if (!deleteTarget?.attendance_id) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/admin/attendance/students/${deleteTarget.attendance_id}`, {
        method: 'DELETE',
      });
      notify('success', `Deleted attendance for ${deleteTarget.full_name} on ${date}.`);
      setDeleteTarget(null);
      await loadDailySheet();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete attendance.');
    } finally {
      setDeleting(false);
    }
  };

  // --- Exports ---
  const exportDailyPdf = async (printMode: boolean) => {
    setExportBusy(true);
    try {
      const opts = buildAttendancePdfOptions({
        title: `Student Daily Attendance — ${dailyMeta.className || 'Class'}`,
        subtitle: `Date: ${formatDate(date)} · Academic Session: ${dailyMeta.sessionName || 'Current'} · P: ${liveSummary.present} | A: ${liveSummary.absent} | L: ${liveSummary.late} | LV: ${liveSummary.leave}`,
        filename: `KGN_Student_Attendance_${(dailyMeta.className || 'Class').replace(/\s+/g, '_')}_${date}.pdf`,
        orientation: 'portrait',
        brand,
        columns: [
          { header: 'Roll', width: 13, align: 'right', mono: true },
          { header: 'Adm No', width: 20, mono: true },
          { header: 'Student Name', width: 50, bold: true },
          { header: 'Class / Sec', width: 26, align: 'center' },
          { header: 'Status', width: 24, align: 'center', bold: true },
          { header: 'Remarks', width: 53 },
        ],
        rows: dailyRows.map((r) => {
          const st = edits[r.student_id]?.status ?? r.status;
          const clsLabel = [r.class_name || '', r.section_name ? `Sec ${r.section_name}` : '']
            .filter(Boolean)
            .join(' · ');
          return [
            String(r.roll_number),
            r.admission_number,
            r.full_name,
            clsLabel || '-',
            { text: formatAttendanceStatus(st), color: statusPdfColor(st), bold: true },
            edits[r.student_id]?.remarks || r.remarks || '',
          ];
        }),
      });
      if (printMode) {
        await printTableWithPdfFallback(opts, (fn) =>
          notify('success', `Direct print blocked — downloaded A4 PDF: ${fn}`)
        );
      } else {
        const fn = await downloadInstitutionalTablePdf(opts);
        notify('success', `Downloaded ${fn}`);
      }
    } catch {
      notify('error', 'Failed to generate attendance PDF.');
    } finally {
      setExportBusy(false);
    }
  };

  const exportDailyExcel = () => {
    downloadExcelSheet({
      filename: `KGN_Student_Attendance_${(dailyMeta.className || 'Class').replace(/\s+/g, '_')}_${date}.xlsx`,
      sheetName: 'Daily Attendance',
      title: `Student Daily Attendance — ${dailyMeta.className}`,
      subtitle: `Date: ${date} | Academic Session: ${dailyMeta.sessionName}`,
      headers: ['Roll No', 'Admission No', 'Student Name', 'Class', 'Section', 'Status', 'Remarks'],
      rows: dailyRows.map((r) => {
        const st = edits[r.student_id]?.status ?? r.status;
        return [
          r.roll_number,
          r.admission_number,
          r.full_name,
          r.class_name || '',
          r.section_name || '',
          formatAttendanceStatus(st),
          edits[r.student_id]?.remarks || r.remarks || '',
        ];
      }),
    });
    notify('success', 'Excel attendance sheet downloaded.');
  };

  const exportHistoryPdf = async (printMode: boolean) => {
    if (!historyData) return;
    setExportBusy(true);
    try {
      const s = historyData.student;
      const periodLabel = histMonth
        ? `${MONTH_NAMES[Number(histMonth) - 1]} ${histYear}`
        : `Year ${histYear || 'All'}`;
      const opts = buildAttendancePdfOptions({
        title: `Student Attendance History — ${s.full_name}`,
        subtitle: `Adm No: ${s.admission_number} · Class: ${s.class_name}${s.section_name ? ` (${s.section_name})` : ''} · Period: ${periodLabel} · Attendance: ${historyData.summary.percentage}%`,
        filename: `KGN_Student_History_${s.admission_number}_${histYear || 'All'}.pdf`,
        orientation: 'portrait',
        brand,
        columns: [
          { header: 'Date', width: 28, mono: true },
          { header: 'Session', width: 28 },
          { header: 'Class', width: 28 },
          { header: 'Status', width: 28, align: 'center', bold: true },
          { header: 'Remarks', width: 74 },
        ],
        rows: historyData.history.map((h) => [
          formatDate(h.attendance_date),
          h.session_name || '-',
          `${h.class_name}${h.section_name ? ` (${h.section_name})` : ''}`,
          { text: formatAttendanceStatus(h.status), color: statusPdfColor(h.status), bold: true },
          h.remarks || '',
        ]),
      });
      if (printMode) {
        await printTableWithPdfFallback(opts, (fn) =>
          notify('success', `Direct print blocked — downloaded A4 PDF: ${fn}`)
        );
      } else {
        await downloadInstitutionalTablePdf(opts);
        notify('success', 'Student attendance history PDF downloaded.');
      }
    } catch {
      notify('error', 'Failed to export student history PDF.');
    } finally {
      setExportBusy(false);
    }
  };

  const exportHistoryExcel = () => {
    if (!historyData) return;
    const s = historyData.student;
    downloadExcelSheet({
      filename: `KGN_Student_History_${s.admission_number}_${histYear || 'All'}.xlsx`,
      sheetName: 'Student History',
      title: `Student Attendance History — ${s.full_name} (Adm No: ${s.admission_number})`,
      subtitle: `Class: ${s.class_name} | Total: ${historyData.summary.totalDays} | Present: ${historyData.summary.present} | Absent: ${historyData.summary.absent} | Late: ${historyData.summary.late} | Leave: ${historyData.summary.leave} | ${historyData.summary.percentage}%`,
      headers: ['Date', 'Academic Session', 'Class', 'Section', 'Status', 'Remarks'],
      rows: historyData.history.map((h) => [
        h.attendance_date,
        h.session_name,
        h.class_name,
        h.section_name || '',
        formatAttendanceStatus(h.status),
        h.remarks || '',
      ]),
    });
    notify('success', 'Student attendance history Excel downloaded.');
  };

  const exportReportPdf = async (printMode: boolean) => {
    setExportBusy(true);
    try {
      const periodLabel =
        reportMode === 'monthly'
          ? `${MONTH_NAMES[Number(reportMonth) - 1]} ${reportYear}`
          : `Full Year ${reportYear}`;
      const opts = buildAttendancePdfOptions({
        title: `Student ${reportMode === 'monthly' ? 'Monthly' : 'Yearly'} Attendance Report — ${reportMeta.className}`,
        subtitle: `Academic Session: ${reportMeta.sessionName} · Period: ${periodLabel} · Working Days Recorded: ${reportMeta.workingDays}`,
        filename: `KGN_Student_Report_${(reportMeta.className || 'Class').replace(/\s+/g, '_')}_${reportMode}_${reportYear}${reportMode === 'monthly' ? `_${reportMonth}` : ''}.pdf`,
        orientation: 'landscape',
        brand,
        columns: [
          { header: 'Roll', width: 14, align: 'right', mono: true },
          { header: 'Adm No', width: 22, mono: true },
          { header: 'Student Name', width: 62, bold: true },
          { header: 'Class / Sec', width: 28, align: 'center' },
          { header: 'Working Days', width: 25, align: 'right' },
          { header: 'Present', width: 21, align: 'right' },
          { header: 'Absent', width: 21, align: 'right' },
          { header: 'Late', width: 19, align: 'right' },
          { header: 'Leave', width: 19, align: 'right' },
          { header: 'Attendance %', width: 32, align: 'right', bold: true },
        ],
        rows: reportRows.map((r) => [
          String(r.roll_number),
          r.admission_number,
          r.full_name,
          [r.class_name || '', r.section_name ? `Sec ${r.section_name}` : ''].filter(Boolean).join(' · ') || '-',
          String(r.total_days),
          { text: String(r.present), color: [21, 128, 61] },
          { text: String(r.absent), color: r.absent > 0 ? [185, 28, 28] : [51, 65, 85] },
          String(r.late),
          String(r.leave),
          {
            text: `${r.percentage.toFixed(1)}%`,
            color: r.percentage >= 75 ? [21, 128, 61] : [185, 28, 28],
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
        notify('success', 'Student attendance report PDF downloaded.');
      }
    } catch {
      notify('error', 'Failed to generate attendance report PDF.');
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
      filename: `KGN_Student_Report_${(reportMeta.className || 'Class').replace(/\s+/g, '_')}_${reportMode}_${reportYear}${reportMode === 'monthly' ? `_${reportMonth}` : ''}.xlsx`,
      sheetName: 'Attendance Report',
      title: `Student ${reportMode === 'monthly' ? 'Monthly' : 'Yearly'} Attendance Report — ${reportMeta.className}`,
      subtitle: `Academic Session: ${reportMeta.sessionName} | Period: ${periodLabel} | Working Days: ${reportMeta.workingDays}`,
      headers: [
        'Roll No',
        'Admission No',
        'Student Name',
        'Class',
        'Section',
        'Working Days',
        'Present',
        'Absent',
        'Late',
        'Leave',
        'Attendance %',
      ],
      rows: reportRows.map((r) => [
        r.roll_number,
        r.admission_number,
        r.full_name,
        r.class_name || '',
        r.section_name || '',
        r.total_days,
        r.present,
        r.absent,
        r.late,
        r.leave,
        `${r.percentage.toFixed(1)}%`,
      ]),
    });
    notify('success', 'Excel attendance report downloaded.');
  };

  const years = [now.getFullYear() + 1, now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Student Attendance"
        description="Daily class-wise attendance, student history, and monthly or yearly A4 PDF & Excel reports. Independent from exam results."
      />

      {setupError && (
        <AttendanceSetupBanner
          message={setupError}
          onRetry={() => {
            setSetupError(null);
            if (tab === 'daily') loadDailySheet();
            else if (tab === 'history') loadHistory();
            else loadReport();
          }}
        />
      )}

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2 no-print">
        {(
          [
            { id: 'daily', label: 'Daily Entry' },
            { id: 'history', label: 'Student History' },
            { id: 'reports', label: 'Monthly & Yearly Reports' },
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
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
            <div>
              <label className={labelClass}>Academic Session</label>
              <select
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className={inputClass}
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {Number(s.is_current) === 1 ? ' (Current)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Class</label>
              <select value={classId} onChange={(e) => setClassId(e.target.value)} className={inputClass}>
                <option value="ALL">All Classes ({totalStudentsCount})</option>
                {classes.map((c) => {
                  const cnt = c.active_student_count ?? c.total_student_count;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {cnt !== undefined ? ` (${cnt})` : ''}
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label className={labelClass}>Section</label>
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                disabled={classId === 'ALL'}
                className={inputClass}
              >
                <option value="">All Sections</option>
                {(activeClass?.sections || []).map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    Section {sec.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Attendance Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'Total Students', value: liveSummary.total, cls: 'text-[#0B2239]' },
              { label: 'Present', value: liveSummary.present, cls: 'text-[#15803D]' },
              { label: 'Absent', value: liveSummary.absent, cls: 'text-red-700' },
              { label: 'Late', value: liveSummary.late, cls: 'text-amber-700' },
              { label: 'Leave', value: liveSummary.leave, cls: 'text-violet-700' },
              { label: 'Unmarked', value: liveSummary.unmarked, cls: 'text-slate-500' },
            ].map((k) => (
              <div key={k.label} className="bg-white border border-slate-200 rounded-lg px-4 py-3">
                <p className="text-[11px] font-medium text-slate-500">{k.label}</p>
                <p className={`font-mono text-2xl font-bold tabular-nums mt-0.5 ${k.cls}`}>{k.value}</p>
              </div>
            ))}
          </div>

          {/* Action Toolbar */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search student, roll, adm no..."
                  className={`${inputClass} pl-8 py-1.5 text-xs`}
                />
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
                  disabled={saving || dailyRows.length === 0}
                  onClick={handleSaveDaily}
                  className={greenBtnClass}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Saving...' : 'Save Attendance'}</span>
                </button>
              </div>
            </div>

            {dailyLoading ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading student roster...</div>
            ) : filteredDailyRows.length === 0 ? (
              <EmptyState
                title="No students found"
                description="Select a class and academic session with enrolled students to mark daily attendance."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#0B2239] text-white">
                    <tr>
                      <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Roll</th>
                      <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Adm No</th>
                      <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Student Name</th>
                      <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Status</th>
                      <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Remarks</th>
                      <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap no-print">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredDailyRows.map((row) => {
                      const ed = edits[row.student_id] || { status: row.status, remarks: row.remarks || '' };
                      return (
                        <tr key={row.student_id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {row.roll_number}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                            {row.admission_number}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <p className="font-semibold text-slate-900">{row.full_name}</p>
                            {(row.class_name || row.section_name) && (
                              <p className="text-[10px] text-slate-500">
                                {[row.class_name, row.section_name ? `Section ${row.section_name}` : '']
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            )}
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
                                        [row.student_id]: { ...ed, status: btn.value },
                                      }))
                                    }
                                    className={`px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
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
                          <td className="px-3 py-2 min-w-[160px]">
                            <input
                              type="text"
                              value={ed.remarks}
                              onChange={(e) =>
                                setEdits((prev) => ({
                                  ...prev,
                                  [row.student_id]: { ...ed, remarks: e.target.value },
                                }))
                              }
                              placeholder="Optional note..."
                              maxLength={200}
                              className="w-full px-2.5 py-1 text-xs border border-slate-300 rounded focus:outline-none focus:border-[#15803D]"
                            />
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap no-print">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedStudentId(String(row.student_id));
                                  setTab('history');
                                }}
                                title="View Student Attendance History"
                                className="p-1.5 text-slate-600 hover:text-[#0B2239] hover:bg-slate-100 rounded cursor-pointer"
                              >
                                <History className="w-3.5 h-3.5" />
                              </button>
                              {row.attendance_id && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(row)}
                                  title="Delete saved attendance entry"
                                  className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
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
        </div>
      )}

      {/* ================= TAB 2: STUDENT HISTORY ================= */}
      {tab === 'history' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
            <div>
              <label className={labelClass}>Filter Student List</label>
              <input
                type="text"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Name or Admission No..."
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Select Student</label>
              <select
                value={selectedStudentId}
                onChange={(e) => setSelectedStudentId(e.target.value)}
                className={inputClass}
              >
                {filteredStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} (Adm: {s.admission_number}
                    {s.class_name ? ` · ${s.class_name}` : ''})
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
              Loading attendance history...
            </div>
          ) : !historyData ? (
            <EmptyState title="Select a student" description="Choose a student above to inspect attendance records." />
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { label: 'Total Days', value: historyData.summary.totalDays, cls: 'text-[#0B2239]' },
                  { label: 'Present', value: historyData.summary.present, cls: 'text-[#15803D]' },
                  { label: 'Absent', value: historyData.summary.absent, cls: 'text-red-700' },
                  { label: 'Late', value: historyData.summary.late, cls: 'text-amber-700' },
                  { label: 'Leave', value: historyData.summary.leave, cls: 'text-violet-700' },
                  {
                    label: 'Attendance %',
                    value: `${historyData.summary.percentage.toFixed(1)}%`,
                    cls: historyData.summary.percentage >= 75 ? 'text-[#15803D]' : 'text-red-700',
                  },
                ].map((k) => (
                  <div key={k.label} className="bg-white border border-slate-200 rounded-lg px-4 py-3">
                    <p className="text-[11px] font-medium text-slate-500">{k.label}</p>
                    <p className={`font-mono text-2xl font-bold tabular-nums mt-0.5 ${k.cls}`}>{k.value}</p>
                  </div>
                ))}
              </div>

              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#0B2239]">{historyData.student.full_name}</h3>
                    <p className="text-xs text-slate-500">
                      Adm No: {historyData.student.admission_number} · Class: {historyData.student.class_name}
                      {historyData.student.section_name ? ` (${historyData.student.section_name})` : ''}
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
                      disabled={historyData.history.length === 0}
                      onClick={exportHistoryExcel}
                      className={secondaryBtnClass}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D]" />
                      <span>Excel</span>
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
                  <div className="p-8 text-center text-xs text-slate-500">
                    No attendance records found for this student in the selected period.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-[#0B2239] text-white">
                        <tr>
                          <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Session</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Class</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Remarks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {historyData.history.map((h) => (
                          <tr key={h.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2.5 font-mono text-slate-800 whitespace-nowrap">
                              {formatDate(h.attendance_date)}
                            </td>
                            <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{h.session_name}</td>
                            <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                              {h.class_name}
                              {h.section_name ? ` (${h.section_name})` : ''}
                            </td>
                            <td className="px-4 py-2.5 font-semibold whitespace-nowrap">
                              <span
                                className={
                                  h.status === 'PRESENT'
                                    ? 'text-[#15803D]'
                                    : h.status === 'ABSENT'
                                      ? 'text-red-700'
                                      : h.status === 'LATE'
                                        ? 'text-amber-700'
                                        : 'text-violet-700'
                                }
                              >
                                {formatAttendanceStatus(h.status)}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-slate-600">{h.remarks || '—'}</td>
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

      {/* ================= TAB 3: MONTHLY & YEARLY REPORTS ================= */}
      {tab === 'reports' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 no-print">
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
              <label className={labelClass}>Academic Session</label>
              <select value={sessionId} onChange={(e) => setSessionId(e.target.value)} className={inputClass}>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Class</label>
              <select value={classId} onChange={(e) => setClassId(e.target.value)} className={inputClass}>
                <option value="ALL">All Classes ({totalStudentsCount})</option>
                {classes.map((c) => {
                  const cnt = c.active_student_count ?? c.total_student_count;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {cnt !== undefined ? ` (${cnt})` : ''}
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label className={labelClass}>Section</label>
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                disabled={classId === 'ALL'}
                className={inputClass}
              >
                <option value="">All Sections</option>
                {(activeClass?.sections || []).map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    Section {sec.name}
                  </option>
                ))}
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
                <select
                  value={reportMonth}
                  onChange={(e) => setReportMonth(e.target.value)}
                  className={inputClass}
                >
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
                  {reportMode === 'monthly'
                    ? `${MONTH_NAMES[Number(reportMonth) - 1]} ${reportYear}`
                    : `Full Year ${reportYear}`}{' '}
                  — {reportMeta.className || 'Class'}
                </h3>
                <p className="text-xs text-slate-500">
                  Academic Session: {reportMeta.sessionName || '—'} · Recorded Working Days:{' '}
                  <strong className="text-slate-800">{reportMeta.workingDays}</strong>
                </p>
              </div>
              <div className="flex flex-wrap gap-2 no-print">
                <button
                  type="button"
                  disabled={exportBusy || reportRows.length === 0}
                  onClick={() => exportReportPdf(false)}
                  className={secondaryBtnClass}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  disabled={reportRows.length === 0}
                  onClick={exportReportExcel}
                  className={secondaryBtnClass}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D]" />
                  <span>Download Excel</span>
                </button>
                <button
                  type="button"
                  disabled={exportBusy || reportRows.length === 0}
                  onClick={() => exportReportPdf(true)}
                  className={primaryBtnClass}
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print A4</span>
                </button>
              </div>
            </div>

            {reportLoading ? (
              <div className="p-8 text-center text-xs text-slate-500">Generating attendance report...</div>
            ) : reportRows.length === 0 ? (
              <EmptyState
                title="No report rows available"
                description="Select a class with enrolled students and recorded attendance."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#0B2239] text-white">
                    <tr>
                      <th className="px-3 py-2.5 text-right font-semibold">Roll</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Adm No</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Student Name</th>
                      <th className="px-3 py-2.5 text-center font-semibold">Class / Sec</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Working Days</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Present</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Absent</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Late</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Leave</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Attendance %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportRows.map((r) => (
                      <tr key={r.student_id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">
                          {r.roll_number}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600">{r.admission_number}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                          {r.full_name}
                        </td>
                        <td className="px-3 py-2.5 text-center text-slate-600 whitespace-nowrap">
                          {[r.class_name, r.section_name ? `Sec ${r.section_name}` : '']
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{r.total_days}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#15803D] font-semibold">
                          {r.present}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-700">
                          {r.absent}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">
                          {r.late}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-violet-700">
                          {r.leave}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold ${
                            r.percentage >= 75 ? 'text-[#15803D]' : 'text-red-700'
                          }`}
                        >
                          {r.percentage.toFixed(1)}%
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

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteRecord}
        title="Delete Student Attendance Entry"
        message={
          deleteTarget
            ? `Remove the saved attendance record for ${deleteTarget.full_name} on ${formatDate(date)}?`
            : ''
        }
        confirmLabel="Delete Record"
        tone="danger"
        loading={deleting}
      />
    </div>
  );
};
