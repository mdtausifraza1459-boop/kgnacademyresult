import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarSync,
  Lock,
  Pencil,
  Plus,
  Trash2,
  Unlock,
} from 'lucide-react';
import { apiRequest, formatDate } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import type { AcademicSession, ClassRecord } from '../../types';
import {
  ConfirmDialog,
  EmptyState,
  Modal,
  PageHeader,
  StatusText,
  greenBtnClass,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

interface SessionSuggestion {
  name: string;
  startDate: string;
  endDate: string;
  startYear: number;
  endYear: number;
}

export const ClassesSessionsModule: React.FC = () => {
  const { notify } = useAuth();
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [detectedSession, setDetectedSession] = useState<SessionSuggestion | null>(null);
  const [suggestedNext, setSuggestedNext] = useState<SessionSuggestion | null>(null);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [togglingAuto, setTogglingAuto] = useState(false);

  // Add / Edit / Advance Session modal
  const [sessOpen, setSessOpen] = useState(false);
  const [sessMode, setSessMode] = useState<'add' | 'edit' | 'advance'>('add');
  const [editingSession, setEditingSession] = useState<AcademicSession | null>(null);
  const [sessSaving, setSessSaving] = useState(false);
  const [sessForm, setSessForm] = useState({
    name: '',
    startDate: '',
    endDate: '',
    isCurrent: true,
    copyTeacherAssignments: true,
    createDefaultExams: true,
  });

  // Delete empty session confirm
  const [deleteSessionTarget, setDeleteSessionTarget] = useState<AcademicSession | null>(null);

  // Class modal
  const [classOpen, setClassOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<ClassRecord | null>(null);
  const [classForm, setClassForm] = useState({
    name: '',
    numericOrder: '1',
    description: '',
    sectionsText: 'A',
  });

  // Inline section input per class
  const [newSectionMap, setNewSectionMap] = useState<Record<number, string>>({});

  const yearPresets = useMemo(() => {
    const baseYear = new Date().getFullYear();
    return [baseYear - 1, baseYear, baseYear + 1, baseYear + 2, baseYear + 3].map((yr) => ({
      rangeName: `${yr}-${yr + 1}`,
      rangeStart: `${yr}-04-01`,
      rangeEnd: `${yr + 1}-03-31`,
      singleName: `${yr}`,
      singleStart: `${yr}-01-01`,
      singleEnd: `${yr}-12-31`,
    }));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, cRes] = await Promise.all([
        apiRequest<{
          sessions: AcademicSession[];
          autoAdvance?: boolean;
          detectedCalendarSession?: SessionSuggestion;
          suggestedNextSession?: SessionSuggestion;
          justAutoAdvanced?: string | null;
        }>('/api/admin/sessions'),
        apiRequest<{ classes: ClassRecord[] }>('/api/admin/classes'),
      ]);
      setSessions(sRes.sessions);
      setAutoAdvance(sRes.autoAdvance !== false);
      setDetectedSession(sRes.detectedCalendarSession ?? null);
      setSuggestedNext(sRes.suggestedNextSession ?? null);
      setClasses(cRes.classes);
      if (sRes.justAutoAdvanced) {
        notify(
          'info',
          `Academic session automatically updated to ${sRes.justAutoAdvanced} for the new year.`
        );
      }
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load data.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const openAddSession = () => {
    const base = suggestedNext || detectedSession;
    setSessMode('add');
    setEditingSession(null);
    setSessForm({
      name: base?.name || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`,
      startDate: base?.startDate || `${new Date().getFullYear()}-04-01`,
      endDate: base?.endDate || `${new Date().getFullYear() + 1}-03-31`,
      isCurrent: sessions.length === 0,
      copyTeacherAssignments: true,
      createDefaultExams: true,
    });
    setSessOpen(true);
  };

  const openAdvanceSession = () => {
    const next = suggestedNext || detectedSession;
    const yr = new Date().getFullYear() + 1;
    setSessMode('advance');
    setEditingSession(null);
    setSessForm({
      name: next?.name || `${yr}-${yr + 1}`,
      startDate: next?.startDate || `${yr}-04-01`,
      endDate: next?.endDate || `${yr + 1}-03-31`,
      isCurrent: true,
      copyTeacherAssignments: true,
      createDefaultExams: true,
    });
    setSessOpen(true);
  };

  const openEditSession = (s: AcademicSession) => {
    setSessMode('edit');
    setEditingSession(s);
    setSessForm({
      name: s.name,
      startDate: s.start_date || '',
      endDate: s.end_date || '',
      isCurrent: Boolean(s.is_current),
      copyTeacherAssignments: false,
      createDefaultExams: false,
    });
    setSessOpen(true);
  };

  const handleSaveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setSessSaving(true);
    try {
      if (sessMode === 'edit' && editingSession) {
        await apiRequest(`/api/admin/sessions/${editingSession.id}`, {
          method: 'PUT',
          body: {
            name: sessForm.name.trim(),
            startDate: sessForm.startDate || null,
            endDate: sessForm.endDate || null,
            isCurrent: sessForm.isCurrent,
          },
        });
        notify('success', `Updated academic session to "${sessForm.name.trim()}".`);
      } else if (sessMode === 'advance') {
        await apiRequest('/api/admin/sessions/advance', {
          method: 'POST',
          body: {
            name: sessForm.name.trim(),
            startDate: sessForm.startDate || null,
            endDate: sessForm.endDate || null,
            setCurrent: sessForm.isCurrent,
            copyTeacherAssignments: sessForm.copyTeacherAssignments,
            createDefaultExams: sessForm.createDefaultExams,
          },
        });
        notify('success', `Started next academic session "${sessForm.name.trim()}".`);
      } else {
        await apiRequest('/api/admin/sessions', {
          method: 'POST',
          body: {
            name: sessForm.name.trim(),
            startDate: sessForm.startDate || null,
            endDate: sessForm.endDate || null,
            isCurrent: sessForm.isCurrent,
            copyTeacherAssignments: sessForm.copyTeacherAssignments,
            createDefaultExams: sessForm.createDefaultExams,
          },
        });
        notify('success', `Created academic session "${sessForm.name.trim()}".`);
      }
      setSessOpen(false);
      load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save session.');
    } finally {
      setSessSaving(false);
    }
  };

  const handleToggleAutoAdvance = async () => {
    setTogglingAuto(true);
    try {
      const next = !autoAdvance;
      const res = await apiRequest<{ autoAdvance: boolean }>('/api/admin/sessions/auto-advance', {
        method: 'PUT',
        body: { enabled: next },
      });
      setAutoAdvance(res.autoAdvance);
      notify(
        'success',
        res.autoAdvance
          ? 'Automatic yearly academic session rollover enabled.'
          : 'Automatic yearly academic session rollover paused.'
      );
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to update auto-advance setting.');
    } finally {
      setTogglingAuto(false);
    }
  };

  const handleSessionFlag = async (
    s: AcademicSession,
    patch: { isCurrent?: boolean; isLocked?: boolean }
  ) => {
    try {
      await apiRequest(`/api/admin/sessions/${s.id}`, {
        method: 'PUT',
        body: patch,
      });
      notify('success', `Updated session "${s.name}".`);
      load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to update session.');
    }
  };

  const handleDeleteSession = async () => {
    if (!deleteSessionTarget) return;
    try {
      const res = await apiRequest<{ message?: string }>(
        `/api/admin/sessions/${deleteSessionTarget.id}`,
        { method: 'DELETE' }
      );
      notify('success', res.message || 'Academic session deleted.');
      setDeleteSessionTarget(null);
      load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete session.');
    }
  };

  const openAddClass = () => {
    setEditingClass(null);
    setClassForm({
      name: '',
      numericOrder: String(classes.length + 1),
      description: '',
      sectionsText: 'A',
    });
    setClassOpen(true);
  };

  const openEditClass = (c: ClassRecord) => {
    setEditingClass(c);
    setClassForm({
      name: c.name,
      numericOrder: String(c.numeric_order),
      description: c.description || '',
      sectionsText: '',
    });
    setClassOpen(true);
  };

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingClass) {
        await apiRequest(`/api/admin/classes/${editingClass.id}`, {
          method: 'PUT',
          body: {
            name: classForm.name,
            numericOrder: Number(classForm.numericOrder),
            description: classForm.description,
          },
        });
        notify('success', `Updated class "${classForm.name}".`);
      } else {
        const sections = classForm.sectionsText
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
        await apiRequest('/api/admin/classes', {
          method: 'POST',
          body: {
            name: classForm.name,
            numericOrder: Number(classForm.numericOrder),
            description: classForm.description,
            sections,
          },
        });
        notify('success', `Created class "${classForm.name}".`);
      }
      setClassOpen(false);
      load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save class.');
    }
  };

  const handleAddSection = async (classId: number) => {
    const name = (newSectionMap[classId] || '').trim();
    if (!name) return;
    try {
      await apiRequest(`/api/admin/classes/${classId}/sections`, {
        method: 'POST',
        body: { name },
      });
      setNewSectionMap((prev) => ({ ...prev, [classId]: '' }));
      notify('success', `Added section "${name}".`);
      load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to add section.');
    }
  };

  const handleRemoveSection = async (secId: number) => {
    try {
      const res = await apiRequest<{ archived?: boolean; message?: string }>(
        `/api/admin/sections/${secId}`,
        { method: 'DELETE' }
      );
      notify('success', res.message || 'Section removed.');
      load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to remove section.');
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Classes & Academic Sessions"
        description="Manage automatic yearly academic sessions (editable anytime), classes, and section divisions."
        actions={
          <>
            <button type="button" onClick={openAddSession} className={secondaryBtnClass}>
              <Plus className="w-3.5 h-3.5" />
              <span>Add Session</span>
            </button>
            <button type="button" onClick={openAddClass} className={primaryBtnClass}>
              <Plus className="w-3.5 h-3.5" />
              <span>Add Class</span>
            </button>
          </>
        }
      />

      {/* Academic Sessions */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#0B2239]">Academic Sessions</h2>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {sessions.length} total
          </span>
        </div>

        {/* Yearly Auto-Advance Control Banner */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-l-4 border-l-[#15803D]">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-md bg-[#0B2239] text-emerald-400 flex items-center justify-center shrink-0">
              <CalendarSync className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#0B2239]">
                Automatic Yearly Session Rollover:{' '}
                <span className={autoAdvance ? 'text-[#15803D]' : 'text-slate-500'}>
                  {autoAdvance ? 'ON' : 'OFF'}
                </span>
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                Every new academic year (April 1), the system automatically creates the next session
                (e.g., <span className="font-mono font-medium">2026-2027</span> →{' '}
                <span className="font-mono font-medium">2027-2028</span>) with teacher-wise subjects
                and all 3 exam terms while preserving past records. You can also edit any session
                name or dates anytime.
                {detectedSession ? (
                  <>
                    {' '}
                    Current calendar year detected:{' '}
                    <span className="font-mono font-semibold text-[#0B2239]">
                      {detectedSession.name}
                    </span>
                    .
                  </>
                ) : null}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleAutoAdvance}
              disabled={togglingAuto}
              className={secondaryBtnClass}
            >
              <span>{autoAdvance ? 'Pause Auto-Change' : 'Enable Auto-Change'}</span>
            </button>
            <button type="button" onClick={openAdvanceSession} className={greenBtnClass}>
              <span>Start Next Year ({suggestedNext?.name || 'Next'})</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
        ) : sessions.length === 0 ? (
          <EmptyState
            title="No academic sessions yet"
            description="Create your active academic session (for example, 2026-2027) to enroll students and conduct examinations."
            actionLabel="Add Session"
            onAction={openAddSession}
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#0B2239] text-white border-b-2 border-[#16A34A]">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold">Session Name</th>
                    <th className="px-4 py-3 text-left font-semibold">Period</th>
                    <th className="px-4 py-3 text-right font-semibold">Enrollments</th>
                    <th className="px-4 py-3 text-right font-semibold">Examinations</th>
                    <th className="px-4 py-3 text-left font-semibold">State</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessions.map((s) => {
                    const canDelete = sessions.length > 1 && (s.enrollment_count ?? 0) === 0;
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-[#0B2239] whitespace-nowrap text-[13px]">
                          {s.name}
                        </td>
                        <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                          {s.start_date || s.end_date
                            ? `${formatDate(s.start_date)} — ${formatDate(s.end_date)}`
                            : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800">
                          {s.enrollment_count ?? 0}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800">
                          {s.exam_count ?? 0}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {s.is_current ? (
                            <span className="text-[#15803D] font-semibold">Current</span>
                          ) : (
                            <span className="text-slate-500">Previous / Planned</span>
                          )}
                          {s.is_locked ? (
                            <>
                              <span className="text-slate-300 mx-1.5">·</span>
                              <StatusText status="LOCKED" />
                            </>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-3 font-medium">
                            <button
                              type="button"
                              onClick={() => openEditSession(s)}
                              className="text-[#0B2239] hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            {!s.is_current && (
                              <button
                                type="button"
                                onClick={() => handleSessionFlag(s, { isCurrent: true })}
                                className="text-[#15803D] hover:underline cursor-pointer"
                              >
                                Set Current
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleSessionFlag(s, { isLocked: !s.is_locked })}
                              className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                            >
                              {s.is_locked ? (
                                <>
                                  <Unlock className="w-3 h-3" />
                                  <span>Unlock</span>
                                </>
                              ) : (
                                <>
                                  <Lock className="w-3 h-3" />
                                  <span>Lock</span>
                                </>
                              )}
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setDeleteSessionTarget(s)}
                                className="text-slate-400 hover:text-red-700 inline-flex items-center gap-1 cursor-pointer"
                                title="Delete empty session"
                                aria-label={`Delete session ${s.name}`}
                              >
                                <Trash2 className="w-3 h-3" />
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
          </div>
        )}
      </section>

      {/* Classes & Sections */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#0B2239]">Classes &amp; Sections</h2>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {classes.length} total
          </span>
        </div>
        {loading ? (
          <div className="h-32 bg-white border border-slate-200 rounded-lg animate-pulse" />
        ) : classes.length === 0 ? (
          <EmptyState
            title="No classes configured"
            description="Add classes (such as Nursery, LKG, UKG, Class 1 to Class 10) and optional sections (A, B, C)."
            actionLabel="Add Class"
            onAction={openAddClass}
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 text-right font-semibold w-16">Order</th>
                    <th className="px-4 py-3 text-left font-semibold">Class Name</th>
                    <th className="px-4 py-3 text-left font-semibold">Sections</th>
                    <th className="px-4 py-3 text-right font-semibold">Active Students</th>
                    <th className="px-4 py-3 text-right font-semibold">Subjects</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {classes.map((c) => {
                    const activeSecs = c.sections.filter((s) => s.is_active);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">
                          {c.numeric_order}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <p className="font-semibold text-slate-900">{c.name}</p>
                          {c.description && (
                            <p className="text-[11px] text-slate-500">{c.description}</p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                            {activeSecs.length === 0 ? (
                              <span className="text-slate-400">None</span>
                            ) : (
                              activeSecs.map((sec) => (
                                <span
                                  key={sec.id}
                                  className="inline-flex items-center gap-1 text-slate-800 font-medium"
                                >
                                  <span>Section {sec.name}</span>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveSection(sec.id)}
                                    className="text-slate-400 hover:text-red-700"
                                    title={`Remove Section ${sec.name}`}
                                    aria-label={`Remove Section ${sec.name}`}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </span>
                              ))
                            )}
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleAddSection(c.id);
                              }}
                              className="inline-flex items-center gap-1 ml-1"
                            >
                              <input
                                type="text"
                                value={newSectionMap[c.id] || ''}
                                onChange={(e) =>
                                  setNewSectionMap((prev) => ({ ...prev, [c.id]: e.target.value }))
                                }
                                placeholder="+ Sec"
                                className="w-16 px-2 py-0.5 text-[11px] border border-slate-300 rounded bg-white"
                              />
                              {(newSectionMap[c.id] || '').trim() && (
                                <button
                                  type="submit"
                                  className="text-[11px] font-medium text-[#0B2239] hover:underline"
                                >
                                  Add
                                </button>
                              )}
                            </form>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800">
                          {c.active_student_count}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800">
                          {c.subject_count}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditClass(c)}
                            className="text-[#0B2239] font-medium hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Add / Edit / Advance Academic Session Modal */}
      <Modal
        open={sessOpen}
        onClose={() => setSessOpen(false)}
        title={
          sessMode === 'edit' && editingSession
            ? `Edit Academic Session — ${editingSession.name}`
            : sessMode === 'advance'
              ? 'Start Next Year Academic Session'
              : 'Add Academic Session'
        }
        subtitle="Type any year (e.g., 2026-2027, 2027-2028, or 2027) or pick a quick preset below."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveSession} className="space-y-4">
          {/* Quick Year Presets */}
          <div>
            <p className="text-[11px] font-medium text-slate-600 mb-1.5">Quick Year Presets</p>
            <div className="flex flex-wrap gap-1.5">
              {yearPresets.map((p) => (
                <button
                  key={p.rangeName}
                  type="button"
                  onClick={() =>
                    setSessForm((prev) => ({
                      ...prev,
                      name: p.rangeName,
                      startDate: p.rangeStart,
                      endDate: p.rangeEnd,
                    }))
                  }
                  className={`px-2 py-1 text-[11px] font-mono rounded border transition-colors cursor-pointer ${
                    sessForm.name === p.rangeName
                      ? 'bg-[#0B2239] text-white border-[#0B2239]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-[#0B2239]'
                  }`}
                >
                  {p.rangeName}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5 mt-1.5">
              {yearPresets.map((p) => (
                <button
                  key={p.singleName}
                  type="button"
                  onClick={() =>
                    setSessForm((prev) => ({
                      ...prev,
                      name: p.singleName,
                      startDate: p.singleStart,
                      endDate: p.singleEnd,
                    }))
                  }
                  className={`px-2 py-0.5 text-[11px] font-mono rounded border transition-colors cursor-pointer ${
                    sessForm.name === p.singleName
                      ? 'bg-[#15803D] text-white border-[#15803D]'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-[#15803D]'
                  }`}
                >
                  {p.singleName}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className={labelClass}>Session Name *</label>
            <input
              type="text"
              required
              minLength={4}
              maxLength={40}
              value={sessForm.name}
              onChange={(e) => setSessForm({ ...sessForm, name: e.target.value })}
              placeholder="e.g., 2026-2027 or 2027"
              className={`${inputClass} font-mono`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Start Date</label>
              <input
                type="date"
                value={sessForm.startDate}
                onChange={(e) => setSessForm({ ...sessForm, startDate: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>End Date</label>
              <input
                type="date"
                value={sessForm.endDate}
                onChange={(e) => setSessForm({ ...sessForm, endDate: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={sessForm.isCurrent}
                onChange={(e) => setSessForm({ ...sessForm, isCurrent: e.target.checked })}
                className="rounded border-slate-300"
              />
              <span>Set as active current academic session</span>
            </label>

            {sessMode !== 'edit' && (
              <>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sessForm.copyTeacherAssignments}
                    onChange={(e) =>
                      setSessForm({ ...sessForm, copyTeacherAssignments: e.target.checked })
                    }
                    className="rounded border-slate-300"
                  />
                  <span>Carry forward current Teacher-Wise Subject assignments</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sessForm.createDefaultExams}
                    onChange={(e) =>
                      setSessForm({ ...sessForm, createDefaultExams: e.target.checked })
                    }
                    className="rounded border-slate-300"
                  />
                  <span>
                    Create Half-Yearly, Second Exam, and Annual Examination terms automatically
                  </span>
                </label>
              </>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setSessOpen(false)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={sessSaving}
              className={sessMode === 'edit' ? primaryBtnClass : greenBtnClass}
            >
              {sessSaving
                ? 'Saving...'
                : sessMode === 'edit'
                  ? 'Save Changes'
                  : sessMode === 'advance'
                    ? `Start ${sessForm.name || 'Next Session'}`
                    : 'Create Session'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add / Edit Class Modal */}
      <Modal
        open={classOpen}
        onClose={() => setClassOpen(false)}
        title={editingClass ? `Edit Class — ${editingClass.name}` : 'Add New Class'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveClass} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>Class Name *</label>
              <input
                type="text"
                required
                value={classForm.name}
                onChange={(e) => setClassForm({ ...classForm, name: e.target.value })}
                placeholder="e.g., Class 10"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Sort Order *</label>
              <input
                type="number"
                required
                value={classForm.numericOrder}
                onChange={(e) => setClassForm({ ...classForm, numericOrder: e.target.value })}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
          </div>
          <div>
            <label className={labelClass}>Description (optional)</label>
            <input
              type="text"
              value={classForm.description}
              onChange={(e) => setClassForm({ ...classForm, description: e.target.value })}
              placeholder="e.g., Secondary wing"
              className={inputClass}
            />
          </div>
          {!editingClass && (
            <div>
              <label className={labelClass}>Initial Sections (comma-separated, optional)</label>
              <input
                type="text"
                value={classForm.sectionsText}
                onChange={(e) => setClassForm({ ...classForm, sectionsText: e.target.value })}
                placeholder="A, B, C"
                className={inputClass}
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setClassOpen(false)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" className={primaryBtnClass}>
              {editingClass ? 'Save Changes' : 'Create Class'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteSessionTarget)}
        onClose={() => setDeleteSessionTarget(null)}
        onConfirm={handleDeleteSession}
        title="Delete Empty Academic Session"
        message={
          deleteSessionTarget
            ? `Delete academic session "${deleteSessionTarget.name}"? Only sessions with zero student enrollments, marks, and results can be deleted.`
            : ''
        }
        confirmLabel="Delete Session"
        tone="danger"
      />
    </div>
  );
};
