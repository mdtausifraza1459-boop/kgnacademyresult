import React, { useCallback, useEffect, useState } from 'react';
import { Download, FileDown, RefreshCw, Printer } from 'lucide-react';
import { apiRequest, downloadProtectedFile, formatNum, formatPercent } from '../../lib/api';
import {
  downloadInstitutionalTablePdf,
  printTableWithPdfFallback,
  type InstitutionalTablePdfOptions,
} from '../../lib/tablePdf';
import { useAuth } from '../../context/AuthContext';
import type { AcademicSession, ClassRecord, ExaminationRecord } from '../../types';
import {
  EmptyState,
  PageHeader,
  StatusText,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

interface RankingRow {
  rank_position: number;
  overall_percentage: number;
  total_obtained_marks: number;
  total_max_marks: number;
  ranking_policy: string;
  is_published: number;
  student_id: number;
  student_code: string;
  full_name: string;
  admission_number: string;
  roll_number: number;
  final_grade: string;
  pass_fail_status: string;
  result_status: string;
  subject_count: number;
  section_name: string | null;
}

export const MeritRankingsModule: React.FC = () => {
  const { notify, brand } = useAuth();
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [exams, setExams] = useState<ExaminationRecord[]>([]);

  const [sessionId, setSessionId] = useState('');
  const [examId, setExamId] = useState('');
  const [classId, setClassId] = useState('');

  const [rankings, setRankings] = useState<RankingRow[]>([]);
  const [policy, setPolicy] = useState<'COMPETITION' | 'DENSE'>('COMPETITION');
  const [excludedCount, setExcludedCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    Promise.all([
      apiRequest<{ sessions: AcademicSession[] }>('/api/admin/sessions'),
      apiRequest<{ classes: ClassRecord[] }>('/api/admin/classes'),
    ])
      .then(([sRes, cRes]) => {
        setSessions(sRes.sessions);
        setClasses(cRes.classes);
        const cur = sRes.sessions.find((s) => s.is_current) || sRes.sessions[0];
        if (cur) setSessionId(String(cur.id));
        if (cRes.classes[0]) setClassId(String(cRes.classes[0].id));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!sessionId) {
      setExams([]);
      setExamId('');
      return;
    }
    apiRequest<{ examinations: ExaminationRecord[] }>(`/api/admin/examinations?sessionId=${sessionId}`)
      .then((res) => {
        setExams(res.examinations);
        setExamId(res.examinations[0] ? String(res.examinations[0].id) : '');
      })
      .catch(() => {});
  }, [sessionId]);

  const loadRankings = useCallback(async () => {
    if (!sessionId || !examId || !classId) {
      setRankings([]);
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{
        rankings: RankingRow[];
        rankingPolicy: 'COMPETITION' | 'DENSE';
        excludedIncompleteCount: number;
      }>(
        `/api/admin/merit-rankings?academicSessionId=${sessionId}&examinationId=${examId}&classId=${classId}`
      );
      setRankings(res.rankings);
      setPolicy(res.rankingPolicy);
      setExcludedCount(res.excludedIncompleteCount);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load merit rankings.');
    } finally {
      setLoading(false);
    }
  }, [sessionId, examId, classId, notify]);

  useEffect(() => {
    loadRankings();
  }, [loadRankings]);

  const handleRecalculate = async () => {
    if (!sessionId || !examId || !classId) return;
    try {
      const res = await apiRequest<{ processedCount: number }>('/api/admin/merit-rankings/recalculate', {
        method: 'POST',
        body: {
          academicSessionId: Number(sessionId),
          examinationId: Number(examId),
          classId: Number(classId),
        },
      });
      notify('success', `Recalculated merit rankings for ${res.processedCount} eligible student(s).`);
      loadRankings();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Recalculation failed.');
    }
  };

  const activeSession = sessions.find((s) => String(s.id) === sessionId);
  const activeExam = exams.find((e) => String(e.id) === examId);
  const activeClass = classes.find((c) => String(c.id) === classId);

  const buildPdfOptions = (): InstitutionalTablePdfOptions => {
    const classClean = (activeClass?.name || 'Class').replace(/[^a-z0-9]+/gi, '_');
    const examClean = (activeExam?.name || 'Exam').replace(/[^a-z0-9]+/gi, '_');
    return {
      title: `${activeClass?.name || 'Class'} — Official Merit Ranking List`,
      subtitle: `${activeExam?.name || ''} · Session ${activeSession?.name || ''} · Tie Policy: ${
        policy === 'DENSE' ? 'Dense (1, 2, 2, 3)' : 'Standard Competition (1, 2, 2, 4)'
      }`,
      schoolAddress: brand.schoolAddress,
      hasCustomLogo: brand.hasCustomLogo,
      logoVersion: brand.logoVersion,
      filename: `KGN_Academy_Merit_List_${classClean}_${examClean}.pdf`,
      orientation: 'portrait',
      columns: [
        { header: 'Rank', width: 14, align: 'center', bold: true },
        { header: 'Student Name', width: 46, align: 'left', bold: true },
        { header: 'Adm. No.', width: 22, align: 'left' },
        { header: 'Roll', width: 14, align: 'right' },
        { header: 'Total Marks', width: 26, align: 'right' },
        { header: 'Overall %', width: 20, align: 'right', bold: true },
        { header: 'Grade', width: 14, align: 'center', bold: true },
        { header: 'Result', width: 15, align: 'left', bold: true },
        { header: 'Status', width: 17, align: 'left' },
      ],
      rows: rankings.map((r) => [
        { text: `#${r.rank_position}`, color: [15, 36, 56], bold: true },
        r.section_name ? `${r.full_name} (Sec ${r.section_name})` : r.full_name,
        r.admission_number,
        String(r.roll_number),
        `${formatNum(r.total_obtained_marks)} / ${formatNum(r.total_max_marks)}`,
        formatPercent(r.overall_percentage),
        r.final_grade,
        {
          text: r.pass_fail_status === 'PASS' ? 'Pass' : 'Fail',
          color: r.pass_fail_status === 'PASS' ? [4, 120, 87] : [185, 28, 28],
          bold: true,
        },
        r.result_status === 'PUBLISHED' ? 'Published' : r.result_status,
      ]),
    };
  };

  const handleSavePdf = async () => {
    if (rankings.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    try {
      const filename = await downloadInstitutionalTablePdf(buildPdfOptions());
      notify('success', `Saved ${filename}`);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to generate Merit List PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrintList = async () => {
    if (rankings.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    try {
      await printTableWithPdfFallback(buildPdfOptions(), (filename) => {
        notify(
          'info',
          `Browser print dialog is blocked here — downloaded ${filename} so you can print or share it.`
        );
      });
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to print or download PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Class-Wise Merit Rankings"
        description="Official rankings calculated strictly from complete, approved examination results."
        actions={
          <>
            <button
              type="button"
              onClick={handleRecalculate}
              disabled={!sessionId || !examId || !classId}
              className={secondaryBtnClass}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Recalculate</span>
            </button>
            <button
              type="button"
              onClick={() =>
                downloadProtectedFile(
                  `/api/admin/merit-rankings/export/csv?academicSessionId=${sessionId}&examinationId=${examId}&classId=${classId}`,
                  'kgn-merit-list.csv'
                ).catch((e) => notify('error', e.message))
              }
              disabled={rankings.length === 0}
              className={secondaryBtnClass}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={handlePrintList}
              disabled={rankings.length === 0 || exportingPdf}
              className={secondaryBtnClass}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              onClick={handleSavePdf}
              disabled={rankings.length === 0 || exportingPdf}
              className={primaryBtnClass}
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>{exportingPdf ? 'Preparing PDF...' : 'Save PDF (A4)'}</span>
            </button>
          </>
        }
      />

      <div className="bg-white border border-slate-200 rounded-lg p-4 mb-5 grid grid-cols-1 md:grid-cols-3 gap-3 no-print">
        <div>
          <label className={labelClass}>Academic Session</label>
          <select value={sessionId} onChange={(e) => setSessionId(e.target.value)} className={inputClass}>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} {s.is_current ? '(Current)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass}>Examination</label>
          <select value={examId} onChange={(e) => setExamId(e.target.value)} className={inputClass}>
            {exams.length === 0 ? (
              <option value="">No examinations</option>
            ) : (
              exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.name}
                </option>
              ))
            )}
          </select>
        </div>
        <div>
          <label className={labelClass}>Class</label>
          <select value={classId} onChange={(e) => setClassId(e.target.value)} className={inputClass}>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {excludedCount > 0 && (
        <div className="mb-4 px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 no-print">
          {excludedCount} enrolled student(s) with incomplete or unapproved marks are excluded from the
          official merit ranking.
        </div>
      )}

      {loading ? (
        <div className="h-40 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : rankings.length === 0 ? (
        <EmptyState
          title="No ranked students yet"
          description="Approve all mandatory subject marks for students in this class and click Recalculate or Publish Results."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                KGN Academy — {activeClass?.name} Merit List
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {activeExam?.name} · Session {activeSession?.name} · Tie policy:{' '}
                {policy === 'DENSE' ? 'Dense (1, 2, 2, 3)' : 'Standard Competition (1, 2, 2, 4)'}
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600">
              {rankings.length} ranked
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-center font-semibold w-20">Rank</th>
                  <th className="px-4 py-3 text-left font-semibold">Student Name</th>
                  <th className="px-4 py-3 text-left font-semibold">Admission No.</th>
                  <th className="px-4 py-3 text-right font-semibold">Roll No.</th>
                  <th className="px-4 py-3 text-right font-semibold">Total Marks</th>
                  <th className="px-4 py-3 text-right font-semibold">Overall %</th>
                  <th className="px-4 py-3 text-center font-semibold">Grade</th>
                  <th className="px-4 py-3 text-left font-semibold">Result</th>
                  <th className="px-4 py-3 text-left font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rankings.map((r) => (
                  <tr key={r.student_id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 text-center font-mono font-bold text-[#0F2438] tabular-nums">
                      #{r.rank_position}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                      {r.full_name}
                      {r.section_name && (
                        <span className="text-slate-400 font-normal ml-1.5">· Sec {r.section_name}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{r.admission_number}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {r.roll_number}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                      {formatNum(r.total_obtained_marks)} / {formatNum(r.total_max_marks)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {formatPercent(r.overall_percentage)}
                    </td>
                    <td className="px-4 py-2.5 text-center font-mono font-semibold text-slate-900">
                      {r.final_grade}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusText status={r.pass_fail_status} />
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusText status={r.result_status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
