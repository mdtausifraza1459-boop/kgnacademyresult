import React, { useCallback, useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { apiRequest, formatDate } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import {
  MONTH_NAMES,
  buildAttendancePdfOptions,
  downloadInstitutionalTablePdf,
  formatAttendanceStatus,
  printTableWithPdfFallback,
  statusPdfColor,
} from '../../lib/attendanceExports';
import { EmptyState, PageHeader, inputClass, labelClass, primaryBtnClass, secondaryBtnClass } from '../UiPrimitives';

interface MyAttendanceResponse {
  teacher: {
    id: number;
    teacher_code: string;
    full_name: string;
    qualification: string;
  } | null;
  mode: 'monthly' | 'yearly';
  year: number;
  month: number | null;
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
  records: Array<{
    id: number;
    attendance_date: string;
    status: string;
    check_in_time: string | null;
    check_out_time: string | null;
    working_hours: number | null;
    is_late_arrival: boolean;
    is_early_departure: boolean;
    late_minutes: number;
    early_minutes: number;
    remarks: string;
  }>;
}

export const TeacherAttendanceView: React.FC = () => {
  const { brand, notify } = useAuth();
  const now = new Date();
  const [mode, setMode] = useState<'monthly' | 'yearly'>('monthly');
  const [year, setYear] = useState(String(now.getFullYear()));
  const [month, setMonth] = useState(String(now.getMonth() + 1));
  const [data, setData] = useState<MyAttendanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ mode, year });
      if (mode === 'monthly') qs.set('month', month);
      const res = await apiRequest<MyAttendanceResponse>(`/api/teacher/attendance/me?${qs.toString()}`);
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load your attendance records.');
    } finally {
      setLoading(false);
    }
  }, [mode, year, month]);

  useEffect(() => {
    load();
  }, [load]);

  const exportPdf = async (printMode: boolean) => {
    if (!data || !data.teacher) return;
    setExportBusy(true);
    try {
      const periodLabel = mode === 'monthly' ? `${MONTH_NAMES[Number(month) - 1]} ${year}` : `Year ${year}`;
      const opts = buildAttendancePdfOptions({
        title: `My Attendance Report — ${data.teacher.full_name}`,
        subtitle: `Code: ${data.teacher.teacher_code} · Period: ${periodLabel} · Working Days: ${data.summary.totalWorkingDays} · Attendance: ${data.summary.percentage}%`,
        filename: `KGN_My_Attendance_${data.teacher.teacher_code}_${year}${mode === 'monthly' ? `_${month}` : ''}.pdf`,
        orientation: 'portrait',
        brand,
        columns: [
          { header: 'Date', width: 28, mono: true },
          { header: 'Status', width: 28, align: 'center', bold: true },
          { header: 'In', width: 20, align: 'center', mono: true },
          { header: 'Out', width: 20, align: 'center', mono: true },
          { header: 'Hours', width: 22, align: 'right', mono: true },
          { header: 'Remarks', width: 68 },
        ],
        rows: data.records.map((r) => [
          formatDate(r.attendance_date),
          { text: formatAttendanceStatus(r.status), color: statusPdfColor(r.status), bold: true },
          r.check_in_time || '-',
          r.check_out_time || '-',
          r.working_hours !== null ? `${r.working_hours.toFixed(2)}h` : '-',
          r.remarks || '',
        ]),
      });
      if (printMode) {
        await printTableWithPdfFallback(opts, (fn) =>
          notify('success', `Direct print blocked — downloaded A4 PDF: ${fn}`)
        );
      } else {
        await downloadInstitutionalTablePdf(opts);
        notify('success', 'Attendance PDF downloaded.');
      }
    } catch {
      notify('error', 'Failed to generate attendance PDF.');
    } finally {
      setExportBusy(false);
    }
  };

  const years = [now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2];

  return (
    <div className="space-y-5">
      <PageHeader
        title="My Attendance"
        description="Read-only view of your attendance records and monthly summary. Contact the Director for any correction."
      />

      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 no-print">
        <div>
          <label className={labelClass}>View Mode</label>
          <select value={mode} onChange={(e) => setMode(e.target.value as 'monthly' | 'yearly')} className={inputClass}>
            <option value="monthly">Monthly Summary</option>
            <option value="yearly">Yearly Summary</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>Year</label>
          <select value={year} onChange={(e) => setYear(e.target.value)} className={inputClass}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
        {mode === 'monthly' && (
          <div>
            <label className={labelClass}>Month</label>
            <select value={month} onChange={(e) => setMonth(e.target.value)} className={inputClass}>
              {MONTH_NAMES.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {loading ? (
        <div className="p-8 text-center text-xs text-slate-500 bg-white border border-slate-200 rounded-lg">
          Loading your attendance...
        </div>
      ) : error ? (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-5 text-xs text-amber-900">
          {error}
        </div>
      ) : !data ? (
        <EmptyState title="No attendance data" description="No attendance records were returned for your account." />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              { label: 'Working Days', value: data.summary.totalWorkingDays, cls: 'text-[#0B2239]' },
              { label: 'Present', value: data.summary.present, cls: 'text-[#15803D]' },
              { label: 'Absent', value: data.summary.absent, cls: 'text-red-700' },
              { label: 'Late', value: data.summary.late, cls: 'text-amber-700' },
              { label: 'Half Day', value: data.summary.halfDay, cls: 'text-blue-700' },
              { label: 'Leave', value: data.summary.leave, cls: 'text-violet-700' },
              {
                label: 'Attendance %',
                value: `${data.summary.percentage.toFixed(1)}%`,
                cls: data.summary.percentage >= 80 ? 'text-[#15803D]' : 'text-red-700',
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
              <div className="text-xs text-slate-600">
                Total Working Hours:{' '}
                <strong className="text-[#0B2239] font-mono">{data.summary.totalWorkingHours} hrs</strong> ·
                Late Arrivals: {data.summary.lateArrivals} · Early Departures: {data.summary.earlyDepartures}
              </div>
              <div className="flex gap-2 no-print">
                <button type="button" disabled={exportBusy || data.records.length === 0} onClick={() => exportPdf(false)} className={secondaryBtnClass}>
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button type="button" disabled={exportBusy || data.records.length === 0} onClick={() => exportPdf(true)} className={primaryBtnClass}>
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print A4</span>
                </button>
              </div>
            </div>

            {data.records.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No attendance entries recorded for the selected period yet.
              </div>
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
                      <th className="px-4 py-2.5 text-left font-semibold">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.records.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono whitespace-nowrap">{formatDate(r.attendance_date)}</td>
                        <td className="px-4 py-2.5 font-semibold whitespace-nowrap">{formatAttendanceStatus(r.status)}</td>
                        <td className="px-4 py-2.5 font-mono whitespace-nowrap">{r.check_in_time || '—'}</td>
                        <td className="px-4 py-2.5 font-mono whitespace-nowrap">{r.check_out_time || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {r.working_hours !== null ? `${r.working_hours.toFixed(2)}h` : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{r.remarks || '—'}</td>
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
};
