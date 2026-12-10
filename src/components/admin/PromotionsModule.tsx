import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Eye } from 'lucide-react';
import { apiRequest, formatDateTime, formatNum, formatPercent } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import type { AcademicSession, ClassRecord, ExaminationRecord } from '../../types';
import {
  ConfirmDialog,
  EmptyState,
  PageHeader,
  StatusText,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

interface PromotionPreviewRow {
  studentId: number;
  fullName: string;
  admissionNumber: string;
  fromClassName: string;
  fromSectionName: string | null;
  fromRollNumber: number;
  totalObtainedMarks: number;
  totalMaxMarks: number;
  overallPercentage: number;
  finalGrade: string;
  passFailStatus: 'PASS' | 'FAIL';
  meritRank: number;
  newRollNumber: number;
}

interface PromotionHistoryRow {
  id: number;
  full_name: string;
  admission_number: string;
  from_session_name: string;
  to_session_name: string;
  from_class_name: string;
  to_class_name: string;
  from_roll_number: number;
  to_roll_number: number;
  examination_name: string;
  overall_percentage: number;
  merit_rank: number;
  promoted_by_username: string | null;
  promoted_at: string;
}

export const PromotionsModule: React.FC = () => {
  const { notify } = useAuth();
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [sourceExams, setSourceExams] = useState<ExaminationRecord[]>([]);
  const [history, setHistory] = useState<PromotionHistoryRow[]>([]);

  const [sourceSessionId, setSourceSessionId] = useState('');
  const [targetSessionId, setTargetSessionId] = useState('');
  const [sourceClassIds, setSourceClassIds] = useState<number[]>([]);
  const [targetClassId, setTargetClassId] = useState('');
  const [targetSectionId, setTargetSectionId] = useState('');
  const [sourceExamId, setSourceExamId] = useState('');
  const [includeFailed, setIncludeFailed] = useState(false);

  const [preview, setPreview] = useState<PromotionPreviewRow[] | null>(null);
  const [skippedAlready, setSkippedAlready] = useState(0);
  const [skippedFailedCount, setSkippedFailedCount] = useState(0);
  const [existingOffset, setExistingOffset] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [executing, setExecuting] = useState(false);

  const loadHistory = useCallback(async () => {
    try {
      const res = await apiRequest<{ history: PromotionHistoryRow[] }>('/api/admin/promotions/history');
      setHistory(res.history);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    Promise.all([
      apiRequest<{ sessions: AcademicSession[] }>('/api/admin/sessions'),
      apiRequest<{ classes: ClassRecord[] }>('/api/admin/classes'),
    ])
      .then(([sRes, cRes]) => {
        setSessions(sRes.sessions);
        setClasses(cRes.classes);
        if (sRes.sessions.length > 0) {
          setSourceSessionId(String(sRes.sessions[0].id));
          if (sRes.sessions.length > 1) {
            setTargetSessionId(String(sRes.sessions[1].id));
          }
        }
        if (cRes.classes.length >= 2) {
          setSourceClassIds([cRes.classes[0].id]);
          setTargetClassId(String(cRes.classes[1].id));
        } else if (cRes.classes.length === 1) {
          setSourceClassIds([cRes.classes[0].id]);
        }
      })
      .catch(() => {});
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    if (!sourceSessionId) {
      setSourceExams([]);
      setSourceExamId('');
      return;
    }
    apiRequest<{ examinations: ExaminationRecord[] }>(
      `/api/admin/examinations?sessionId=${sourceSessionId}`
    )
      .then((res) => {
        setSourceExams(res.examinations);
        const annual = res.examinations.find((e) => e.exam_type === 'ANNUAL') || res.examinations[0];
        setSourceExamId(annual ? String(annual.id) : '');
      })
      .catch(() => {});
  }, [sourceSessionId]);

  const toggleSourceClass = (cid: number) => {
    setPreview(null);
    setSourceClassIds((prev) =>
      prev.includes(cid) ? prev.filter((x) => x !== cid) : [...prev, cid]
    );
  };

  const handlePreview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sourceClassIds.length === 0) {
      notify('error', 'Select at least one previous class to promote from.');
      return;
    }
    setPreviewLoading(true);
    try {
      const res = await apiRequest<{
        preview: PromotionPreviewRow[];
        skippedAlreadyPromotedCount: number;
        skippedFailedCount: number;
        existingTargetRollOffset: number;
      }>('/api/admin/promotions/preview', {
        method: 'POST',
        body: {
          sourceSessionId: Number(sourceSessionId),
          targetSessionId: Number(targetSessionId),
          sourceClassIds,
          targetClassId: Number(targetClassId),
          targetSectionId: targetSectionId ? Number(targetSectionId) : null,
          sourceExaminationId: Number(sourceExamId),
          includeFailed,
        },
      });
      setPreview(res.preview);
      setSkippedAlready(res.skippedAlreadyPromotedCount);
      setSkippedFailedCount(res.skippedFailedCount);
      setExistingOffset(res.existingTargetRollOffset);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleExecute = async () => {
    setExecuting(true);
    try {
      const res = await apiRequest<{ promotedCount: number }>('/api/admin/promotions/execute', {
        method: 'POST',
        body: {
          sourceSessionId: Number(sourceSessionId),
          targetSessionId: Number(targetSessionId),
          sourceClassIds,
          targetClassId: Number(targetClassId),
          targetSectionId: targetSectionId ? Number(targetSectionId) : null,
          sourceExaminationId: Number(sourceExamId),
          includeFailed,
          confirmed: true,
        },
      });
      notify(
        'success',
        `Promoted ${res.promotedCount} student(s) with merit-based roll numbers. All historical records preserved.`
      );
      setConfirmOpen(false);
      setPreview(null);
      loadHistory();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Promotion failed.');
    } finally {
      setExecuting(false);
    }
  };

  const targetClassObj = classes.find((c) => String(c.id) === targetClassId);
  const targetSections = targetClassObj?.sections.filter((s) => s.is_active) ?? [];
  const targetSessionObj = sessions.find((s) => String(s.id) === targetSessionId);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Promote Students & Reassign Roll Numbers"
        description="Rank eligible students by examination percentage and assign sequential roll numbers (highest % = Roll No. 1) while preserving all historical sessions."
      />

      {sessions.length < 2 ? (
        <EmptyState
          title="Two academic sessions required"
          description="To preserve historical roll numbers, marks, and report cards without overwriting past data, create the next academic session (in Classes & Sessions) before promoting students."
        />
      ) : (
        <form
          onSubmit={handlePreview}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>Previous Academic Session *</label>
              <select
                required
                value={sourceSessionId}
                onChange={(e) => {
                  setSourceSessionId(e.target.value);
                  setPreview(null);
                }}
                className={inputClass}
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Examination Used for Ranking *</label>
              <select
                required
                value={sourceExamId}
                onChange={(e) => {
                  setSourceExamId(e.target.value);
                  setPreview(null);
                }}
                className={inputClass}
              >
                {sourceExams.length === 0 ? (
                  <option value="">No examinations in session</option>
                ) : (
                  sourceExams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.name}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className={labelClass}>New Academic Session *</label>
              <select
                required
                value={targetSessionId}
                onChange={(e) => {
                  setTargetSessionId(e.target.value);
                  setPreview(null);
                }}
                className={inputClass}
              >
                <option value="">Select new session</option>
                {sessions
                  .filter((s) => String(s.id) !== sourceSessionId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-3 border-t border-slate-100">
            <div className="md:col-span-6">
              <label className={labelClass}>
                Previous Class(es) * — select multiple to merge &amp; rank together
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-3 bg-slate-50 border border-slate-200 rounded-md max-h-40 overflow-y-auto">
                {classes.map((c) => (
                  <label
                    key={c.id}
                    className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={sourceClassIds.includes(c.id)}
                      onChange={() => toggleSourceClass(c.id)}
                      className="rounded border-slate-300"
                    />
                    <span className="truncate">{c.name}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="md:col-span-3">
              <label className={labelClass}>New Target Class *</label>
              <select
                required
                value={targetClassId}
                onChange={(e) => {
                  setTargetClassId(e.target.value);
                  setTargetSectionId('');
                  setPreview(null);
                }}
                className={inputClass}
              >
                <option value="">Select target class</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-3">
              <label className={labelClass}>Target Section (optional)</label>
              <select
                value={targetSectionId}
                onChange={(e) => {
                  setTargetSectionId(e.target.value);
                  setPreview(null);
                }}
                className={inputClass}
              >
                <option value="">No Section</option>
                {targetSections.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    Section {sec.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeFailed}
                onChange={(e) => {
                  setIncludeFailed(e.target.checked);
                  setPreview(null);
                }}
                className="rounded border-slate-300"
              />
              <span>Include students with FAIL result (otherwise only PASS students are promoted)</span>
            </label>
            <button
              type="submit"
              disabled={previewLoading || !sourceExamId || !targetSessionId || !targetClassId}
              className={secondaryBtnClass}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{previewLoading ? 'Calculating Preview...' : 'Preview Merit & Roll Numbers'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Promotion Preview Table */}
      {preview !== null && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Promotion Preview ({preview.length} eligible{' '}
                {preview.length === 1 ? 'student' : 'students'})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {skippedAlready > 0 && `${skippedAlready} already enrolled in target session · `}
                {skippedFailedCount > 0 && `${skippedFailedCount} skipped (Fail status) · `}
                {existingOffset > 0
                  ? `Target class already has roll numbers up to ${existingOffset}; new numbers start at ${existingOffset + 1}.`
                  : 'Highest percentage assigned Roll No. 1.'}
              </p>
            </div>
            {preview.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                className={primaryBtnClass}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Confirm &amp; Execute Promotion</span>
              </button>
            )}
          </div>
          {preview.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No eligible students found with approved/published results for this selection.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 text-center font-semibold">New Roll No.</th>
                    <th className="px-4 py-2.5 text-center font-semibold">Merit Rank</th>
                    <th className="px-4 py-2.5 text-left font-semibold">Student Name</th>
                    <th className="px-4 py-2.5 text-left font-semibold">Previous Class &amp; Roll</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Total Marks</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Overall %</th>
                    <th className="px-4 py-2.5 text-left font-semibold">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.map((row) => (
                    <tr key={row.studentId} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 text-center font-mono font-bold text-emerald-700 tabular-nums">
                        {row.newRollNumber}
                      </td>
                      <td className="px-4 py-2.5 text-center font-mono tabular-nums text-slate-700">
                        #{row.meritRank}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                        {row.fullName}
                        <span className="font-mono text-[11px] text-slate-400 ml-1.5">
                          ({row.admissionNumber})
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                        {row.fromClassName}
                        {row.fromSectionName ? `-${row.fromSectionName}` : ''} · Roll{' '}
                        <span className="font-mono tabular-nums">{row.fromRollNumber}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {formatNum(row.totalObtainedMarks)} / {formatNum(row.totalMaxMarks)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {formatPercent(row.overallPercentage)} ({row.finalGrade})
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusText status={row.passFailStatus} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Historical Promotion Log */}
      <section>
        <h2 className="text-sm font-semibold text-slate-900 mb-3">Promotion History</h2>
        {history.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-6 text-center text-xs text-slate-500">
            No promotions have been executed yet.
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-semibold">Student</th>
                    <th className="px-4 py-2.5 text-left font-semibold">From Session / Class / Roll</th>
                    <th className="px-4 py-2.5 text-center font-semibold w-8"></th>
                    <th className="px-4 py-2.5 text-left font-semibold">To Session / Class / Roll</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Ranking %</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Promoted At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {history.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                        {h.full_name}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                        <span className="font-mono">{h.from_session_name}</span> · {h.from_class_name} ·
                        Roll <span className="font-mono tabular-nums">{h.from_roll_number}</span>
                      </td>
                      <td className="px-2 py-2.5 text-center text-slate-400">
                        <ArrowRight className="w-3.5 h-3.5 inline" />
                      </td>
                      <td className="px-4 py-2.5 text-slate-900 font-medium whitespace-nowrap">
                        <span className="font-mono">{h.to_session_name}</span> · {h.to_class_name} · Roll{' '}
                        <span className="font-mono tabular-nums text-emerald-700">
                          {h.to_roll_number}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {formatPercent(h.overall_percentage)} (#{h.merit_rank})
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTime(h.promoted_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleExecute}
        title="Confirm Student Promotion"
        message={`Promote ${preview?.length ?? 0} student(s) into ${targetClassObj?.name || 'target class'} for academic session ${targetSessionObj?.name || ''} with sequential merit-based roll numbers?`}
        warning="All historical roll numbers, class enrollments, examination marks, results, and report cards from previous sessions will remain permanently preserved and untouched."
        confirmLabel="Promote Students"
        loading={executing}
      />
    </div>
  );
};
