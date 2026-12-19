import React, { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { downloadReportCardsPdf, printReportCardsWithFallback } from '../../lib/reportCardPdf';
import { useAuth } from '../../context/AuthContext';
import type {
  AcademicSession,
  ClassRecord,
  ExaminationRecord,
  ReportCardPayload,
  StudentRecord,
} from '../../types';
import { ReportCardSheet } from '../ReportCardSheet';
import {
  EmptyState,
  PageHeader,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

export const ReportCardsModule: React.FC = () => {
  const { notify, brand, mediaVersion } = useAuth();
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);

  const [sessionId, setSessionId] = useState('');
  const [examId, setExamId] = useState('');
  const [classId, setClassId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [mode, setMode] = useState<'single' | 'batch'>('single');

  const [cards, setCards] = useState<ReportCardPayload[]>([]);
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

  useEffect(() => {
    if (!sessionId || !classId) {
      setStudents([]);
      setStudentId('');
      return;
    }
    apiRequest<{ students: StudentRecord[] }>(
      `/api/admin/students?sessionId=${sessionId}&classId=${classId}`
    )
      .then((res) => {
        setStudents(res.students);
        setStudentId(res.students[0] ? String(res.students[0].id) : '');
      })
      .catch(() => {});
  }, [sessionId, classId]);

  useEffect(() => {
    if (!sessionId || !examId || !classId) {
      setCards([]);
      return;
    }
    if (mode === 'single' && !studentId) {
      setCards([]);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const req =
      mode === 'single'
        ? apiRequest<{ reportCard: ReportCardPayload }>(
            `/api/admin/report-cards/student?studentId=${studentId}&examinationId=${examId}&academicSessionId=${sessionId}`
          ).then((res) => [res.reportCard])
        : apiRequest<{ reportCards: ReportCardPayload[] }>(
            `/api/admin/report-cards/class-batch?classId=${classId}&examinationId=${examId}&academicSessionId=${sessionId}`
          ).then((res) => res.reportCards);

    req
      .then((list) => {
        if (!cancelled) setCards(list);
      })
      .catch(() => {
        if (!cancelled) setCards([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, examId, classId, studentId, mode, notify]);

  const handleDownloadPdf = async () => {
    if (cards.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    try {
      const filename = await downloadReportCardsPdf(cards, brand.logoVersion);
      notify('success', `Saved ${filename}`);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to generate PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrint = async () => {
    if (cards.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    try {
      await printReportCardsWithFallback(cards, brand.logoVersion, (filename) => {
        notify(
          'info',
          `Browser print dialog is blocked here — downloaded ${filename} so you can print or share it.`
        );
      });
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to print or save PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Official Report Cards"
        description="Preview, print on 1 single A4 page, or download official PDF report cards with Teacher’s & Principal’s signatures."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={cards.length === 0 || exportingPdf}
              onClick={handlePrint}
              className={secondaryBtnClass}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              disabled={cards.length === 0 || exportingPdf}
              onClick={handleDownloadPdf}
              className={primaryBtnClass}
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {exportingPdf
                  ? 'Preparing PDF...'
                  : mode === 'batch' && cards.length > 1
                  ? `Save PDF (${cards.length} Cards)`
                  : 'Save PDF (A4)'}
              </span>
            </button>
          </div>
        }
      />

      <div className="bg-white border border-slate-200 rounded-lg p-4 mb-6 space-y-3 no-print">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="inline-flex p-0.5 bg-slate-100 border border-slate-200 rounded-md">
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`px-3 py-1 text-xs font-medium rounded ${
                mode === 'single' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Single Student
            </button>
            <button
              type="button"
              onClick={() => setMode('batch')}
              className={`px-3 py-1 text-xs font-medium rounded ${
                mode === 'batch' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Full Class Batch
            </button>
          </div>
          <p className="text-xs text-slate-500">
            Use <strong>Save PDF (A4)</strong> for direct download on any phone or computer, or <strong>Print</strong> for a paper copy.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
          {mode === 'single' && (
            <div>
              <label className={labelClass}>Student</label>
              <select
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                className={inputClass}
              >
                {students.length === 0 ? (
                  <option value="">No enrolled students</option>
                ) : (
                  students.map((st) => (
                    <option key={st.id} value={st.id}>
                      Roll {st.current_roll_number} — {st.full_name}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <div className="h-96 max-w-[210mm] mx-auto bg-white border border-slate-200 rounded-lg animate-pulse no-print" />
      ) : cards.length === 0 ? (
        <div className="no-print">
          <EmptyState
            title="No report card available"
            description="Report cards become available once all mandatory subject marks for a student are approved or published."
          />
        </div>
      ) : (
        <div className="space-y-8 print:space-y-0">
          {cards.map((card) => (
            <ReportCardSheet
              key={`${card.student.id}-${card.examination.id}`}
              data={card}
              mediaVersion={mediaVersion}
              logoVersion={brand.logoVersion}
            />
          ))}
        </div>
      )}
    </div>
  );
};
