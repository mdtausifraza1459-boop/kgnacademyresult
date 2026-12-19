import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FileDown, Pencil, Plus, Printer, Search, Settings2, Trash2 } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import {
  downloadInstitutionalTablePdf,
  printTableWithPdfFallback,
  type InstitutionalTablePdfOptions,
} from '../../lib/tablePdf';
import { useAuth } from '../../context/AuthContext';
import type {
  AcademicSession,
  ClassRecord,
  SubjectRecord,
  TeacherAssignmentItem,
} from '../../types';
import {
  ConfirmDialog,
  DEFAULT_SCHOOL_ADDRESS,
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

interface TeacherAssignmentRow {
  id: number;
  teacher_code: string;
  full_name: string;
  qualification: string;
  status: string;
  username: string;
  assignments: TeacherAssignmentItem[];
}

interface GroupedSubjectEntry {
  subjectId: number;
  subjectName: string;
  subjectCode: string;
  classesLabel: string;
  items: TeacherAssignmentItem[];
}

/**
 * Formats a subject's assigned classes into compact institutional labels
 * matching school notation (e.g. "Nursery, LKG, UKG" or "Class 1, Classes 2–3, 4–5").
 */
function formatClassGroupList(items: TeacherAssignmentItem[]): string {
  const sorted = [...items].sort((a, b) => {
    const orderA = a.class_numeric_order ?? 999;
    const orderB = b.class_numeric_order ?? 999;
    if (orderA !== orderB) return orderA - orderB;
    return (a.section_name || '').localeCompare(b.section_name || '');
  });

  const unsectionedNames: string[] = [];
  const sectionedLabels: string[] = [];
  const seenUnsectioned = new Set<string>();

  for (const item of sorted) {
    if (item.section_name) {
      sectionedLabels.push(`${item.class_name} (Sec ${item.section_name})`);
    } else if (!seenUnsectioned.has(item.class_name)) {
      seenUnsectioned.add(item.class_name);
      unsectionedNames.push(item.class_name);
    }
  }

  const tokens: string[] = [];
  const has23 = seenUnsectioned.has('Class 2') && seenUnsectioned.has('Class 3');
  const has45 = seenUnsectioned.has('Class 4') && seenUnsectioned.has('Class 5');
  let addedClassesPrefix = false;

  for (const name of unsectionedNames) {
    if (has23 && (name === 'Class 2' || name === 'Class 3')) {
      if (name === 'Class 2') {
        tokens.push(addedClassesPrefix ? '2–3' : 'Classes 2–3');
        addedClassesPrefix = true;
      }
      continue;
    }
    if (has45 && (name === 'Class 4' || name === 'Class 5')) {
      if (name === 'Class 4') {
        tokens.push(addedClassesPrefix ? '4–5' : 'Classes 4–5');
        addedClassesPrefix = true;
      }
      continue;
    }
    tokens.push(name);
  }

  return [...tokens, ...sectionedLabels].join(', ');
}

function groupTeacherAssignments(assignments: TeacherAssignmentItem[]): GroupedSubjectEntry[] {
  const map = new Map<number, TeacherAssignmentItem[]>();
  const order: number[] = [];

  for (const item of assignments) {
    if (!map.has(item.subject_id)) {
      map.set(item.subject_id, []);
      order.push(item.subject_id);
    }
    map.get(item.subject_id)!.push(item);
  }

  return order.map((subjectId) => {
    const items = map.get(subjectId)!;
    const first = items[0];
    return {
      subjectId,
      subjectName: first.subject_name,
      subjectCode: first.subject_code,
      classesLabel: formatClassGroupList(items),
      items,
    };
  });
}

export const TeacherSubjectsModule: React.FC = () => {
  const { notify, brand } = useAuth();
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [rows, setRows] = useState<TeacherAssignmentRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterClassId, setFilterClassId] = useState('');

  // Add / Edit assignment modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState<TeacherAssignmentItem | null>(null);
  const [targetTeacherId, setTargetTeacherId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [selectedClassIds, setSelectedClassIds] = useState<number[]>([]);
  const [editClassId, setEditClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [saving, setSaving] = useState(false);

  // Manage single teacher modal (keeps main table strictly single-row per teacher)
  const [manageTeacherId, setManageTeacherId] = useState<number | null>(null);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<TeacherAssignmentItem | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const loadMeta = useCallback(async () => {
    const [sessRes, clsRes, subRes] = await Promise.all([
      apiRequest<{ sessions: AcademicSession[] }>('/api/admin/sessions'),
      apiRequest<{ classes: ClassRecord[] }>('/api/admin/classes'),
      apiRequest<{ subjects: SubjectRecord[] }>('/api/admin/subjects'),
    ]);
    setSessions(sessRes.sessions);
    setClasses(clsRes.classes);
    setSubjects(subRes.subjects);
    const current = sessRes.sessions.find((s) => s.is_current) || sessRes.sessions[0];
    if (current) {
      setSelectedSessionId((prev) => prev || String(current.id));
    }
  }, []);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const qs = selectedSessionId ? `?sessionId=${selectedSessionId}` : '';
      const res = await apiRequest<{ rows: TeacherAssignmentRow[] }>(
        `/api/admin/teacher-assignments${qs}`
      );
      setRows(res.rows);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load teacher assignments.');
    } finally {
      setLoading(false);
    }
  }, [selectedSessionId, notify]);

  useEffect(() => {
    loadMeta().catch(() => {});
  }, [loadMeta]);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const classFilterNum = filterClassId ? Number(filterClassId) : null;

    return rows
      .map((teacher) => {
        const visibleAssignments = classFilterNum
          ? teacher.assignments.filter((a) => a.class_id === classFilterNum)
          : teacher.assignments;
        const grouped = groupTeacherAssignments(visibleAssignments);
        const summaryText = grouped
          .map((g) => `${g.subjectName} (${g.classesLabel})`)
          .join('; ');
        return {
          teacher,
          visibleAssignments,
          grouped,
          summaryText,
        };
      })
      .filter(({ teacher, visibleAssignments, summaryText }) => {
        if (classFilterNum && visibleAssignments.length === 0) {
          return false;
        }
        if (!q) return true;
        return (
          teacher.full_name.toLowerCase().includes(q) ||
          teacher.teacher_code.toLowerCase().includes(q) ||
          summaryText.toLowerCase().includes(q) ||
          visibleAssignments.some(
            (a) =>
              a.subject_name.toLowerCase().includes(q) ||
              a.class_name.toLowerCase().includes(q)
          )
        );
      });
  }, [rows, searchQuery, filterClassId]);

  const managedTeacher = useMemo(
    () => (manageTeacherId ? rows.find((r) => r.id === manageTeacherId) ?? null : null),
    [rows, manageTeacherId]
  );

  const openAdd = (teacherId?: number) => {
    setEditingAssignment(null);
    setTargetTeacherId(teacherId ? String(teacherId) : rows[0] ? String(rows[0].id) : '');
    setSubjectId(subjects[0] ? String(subjects[0].id) : '');
    setSelectedClassIds(classes[0] ? [classes[0].id] : []);
    setEditClassId('');
    setSectionId('');
    setModalOpen(true);
  };

  const openEdit = (item: TeacherAssignmentItem) => {
    setEditingAssignment(item);
    setTargetTeacherId(String(item.teacher_id));
    setSubjectId(String(item.subject_id));
    setEditClassId(String(item.class_id));
    setSelectedClassIds([item.class_id]);
    setSectionId(item.section_id ? String(item.section_id) : '');
    setModalOpen(true);
  };

  const toggleClassId = (id: number) => {
    setSelectedClassIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
    setSectionId('');
  };

  const applyClassPreset = (names: string[]) => {
    const nameSet = new Set(names.map((n) => n.toLowerCase()));
    const matched = classes.filter((c) => nameSet.has(c.name.toLowerCase())).map((c) => c.id);
    setSelectedClassIds(matched);
    setSectionId('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSessionId) {
      notify('error', 'Please create and select an academic session first.');
      return;
    }
    if (!editingAssignment && selectedClassIds.length === 0) {
      notify('error', 'Select at least one class to assign.');
      return;
    }
    setSaving(true);
    try {
      if (editingAssignment) {
        await apiRequest(`/api/admin/teacher-assignments/${editingAssignment.id}`, {
          method: 'PUT',
          body: {
            subjectId: Number(subjectId),
            classId: Number(editClassId),
            sectionId: sectionId ? Number(sectionId) : null,
          },
        });
        notify('success', 'Subject assignment updated.');
      } else {
        const res = await apiRequest<{ createdCount?: number; skippedCount?: number }>(
          '/api/admin/teacher-assignments',
          {
            method: 'POST',
            body: {
              teacherId: Number(targetTeacherId),
              subjectId: Number(subjectId),
              classIds: selectedClassIds,
              sectionId: selectedClassIds.length === 1 && sectionId ? Number(sectionId) : null,
              academicSessionId: Number(selectedSessionId),
            },
          }
        );
        const created = res.createdCount ?? selectedClassIds.length;
        const skipped = res.skippedCount ?? 0;
        notify(
          'success',
          skipped > 0
            ? `Assigned across ${created} class(es) (${skipped} already assigned).`
            : `Assigned subject across ${created} class(es).`
        );
      }
      setModalOpen(false);
      loadRows();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save assignment.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/admin/teacher-assignments/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      notify('success', 'Assignment removed (historical marks preserved).');
      setDeleteTarget(null);
      loadRows();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to remove assignment.');
    }
  };

  const singleSelectedClassId = editingAssignment
    ? editClassId
    : selectedClassIds.length === 1
      ? String(selectedClassIds[0])
      : '';
  const chosenClass = classes.find((c) => String(c.id) === singleSelectedClassId);
  const availableSections = chosenClass?.sections.filter((s) => s.is_active) ?? [];
  const activeSession = sessions.find((s) => String(s.id) === selectedSessionId);
  const schoolAddress = brand.schoolAddress || DEFAULT_SCHOOL_ADDRESS;

  const buildPdfOptions = (): InstitutionalTablePdfOptions => ({
    title: 'Teacher-Wise Subject Allocation Sheet',
    subtitle: activeSession ? `Academic Session ${activeSession.name}` : undefined,
    schoolAddress,
    hasCustomLogo: brand.hasCustomLogo,
    logoVersion: brand.logoVersion,
    filename: `KGN_Academy_Teacher_Subjects_${(activeSession?.name || 'Sheet').replace(/[^a-z0-9]+/gi, '_')}.pdf`,
    orientation: 'portrait',
    columns: [
      { header: 'Teacher Name', width: 50, align: 'left', bold: true },
      { header: 'Subjects and Classes', width: 136, align: 'left' },
    ],
    rows: filteredRows.map(({ teacher, summaryText }) => [
      {
        text: teacher.status !== 'ACTIVE' ? `${teacher.full_name} (${teacher.status})` : teacher.full_name,
        color: [11, 34, 57],
        bold: true,
      },
      summaryText || 'No subjects assigned for this session',
    ]),
  });

  const handleSavePdf = async () => {
    if (filteredRows.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    try {
      const filename = await downloadInstitutionalTablePdf(buildPdfOptions());
      notify('success', `Saved ${filename}`);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to generate PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrintSheet = async () => {
    if (filteredRows.length === 0 || exportingPdf) return;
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
    <div className="space-y-5">
      <div className="print:hidden">
        <PageHeader
          title="Teacher-Wise Subject Management"
          description="Each teacher and all of their assigned subjects with classes shown in a single row."
          actions={
            <>
              <select
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
                aria-label="Academic session"
              >
                {sessions.length === 0 ? (
                  <option value="">No sessions</option>
                ) : (
                  sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      Session {s.name} {s.is_current ? '(Current)' : ''}
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                onClick={handlePrintSheet}
                disabled={filteredRows.length === 0 || exportingPdf}
                className={secondaryBtnClass}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
              <button
                type="button"
                onClick={handleSavePdf}
                disabled={filteredRows.length === 0 || exportingPdf}
                className={secondaryBtnClass}
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>{exportingPdf ? 'Preparing PDF...' : 'Save PDF (A4)'}</span>
              </button>
              <button
                type="button"
                onClick={() => openAdd()}
                disabled={
                  rows.length === 0 ||
                  subjects.length === 0 ||
                  classes.length === 0 ||
                  !selectedSessionId
                }
                className={greenBtnClass}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Assign Subject</span>
              </button>
            </>
          }
        />

        {/* Search & Class Filter Bar */}
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by teacher name, subject, or class..."
              className={`${inputClass} pl-8`}
            />
          </div>
          <div className="flex items-center gap-3">
            <select
              value={filterClassId}
              onChange={(e) => setFilterClassId(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
              aria-label="Filter by class"
            >
              <option value="">All Classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <span className="text-xs text-slate-500 whitespace-nowrap font-mono tabular-nums">
              {filteredRows.length} teacher{filteredRows.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>
      </div>

      {/* Print-Only Official KGN Academy Header */}
      <div className="hidden print:flex items-center gap-4 pb-4 border-b-2 border-[#0B2239]">
        <SchoolLogo
          hasCustomLogo={brand.hasCustomLogo}
          logoVersion={brand.logoVersion}
          size="lg"
        />
        <div>
          <h1 className="font-display text-xl font-extrabold text-[#0B2239]">
            KGN ACADEMY · BABHANDIH
          </h1>
          <p className="text-xs text-slate-600">{schoolAddress}</p>
          <p className="text-xs font-semibold text-[#15803D] mt-1">
            Teacher-Wise Subject Allocation
            {activeSession ? ` — Session ${activeSession.name}` : ''}
          </p>
        </div>
      </div>

      {/* Main Single-Row Teacher-Wise Subject Table */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-11 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title="No teachers available"
          description="Add teachers, classes, and subjects first to link teachers with their assigned subjects and classes."
        />
      ) : filteredRows.length === 0 ? (
        <EmptyState
          title="No matching teacher assignments"
          description="Try clearing the search query or selecting All Classes."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs print:shadow-none print:border-slate-400">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-[#0B2239] text-white border-b-2 border-[#16A34A] print:bg-slate-100 print:text-slate-900">
                <tr>
                  <th className="px-5 py-3 text-left font-semibold whitespace-nowrap w-48 border-r border-white/10 print:border-slate-300">
                    Teacher Name
                  </th>
                  <th className="px-5 py-3 text-left font-semibold">
                    Subjects and Classes
                  </th>
                  <th className="px-5 py-3 text-right font-semibold whitespace-nowrap w-44 print:hidden">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredRows.map(({ teacher, grouped }) => (
                  <tr
                    key={teacher.id}
                    className="hover:bg-slate-50/80 transition-colors align-middle"
                  >
                    <td className="px-5 py-3.5 whitespace-nowrap border-r border-slate-100 print:border-slate-300">
                      <span className="font-semibold text-[#0B2239] text-[13px]">
                        {teacher.full_name}
                      </span>
                      {teacher.status !== 'ACTIVE' && (
                        <StatusText status={teacher.status} className="ml-2 text-[11px]" />
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-[13px] leading-relaxed text-slate-800">
                      {grouped.length === 0 ? (
                        <span className="text-xs text-slate-400 italic">
                          No subjects assigned for this session
                        </span>
                      ) : (
                        <p className="text-slate-800">
                          {grouped.map((entry, idx) => (
                            <React.Fragment key={entry.subjectId}>
                              <span className="font-semibold text-slate-900">
                                {entry.subjectName}
                              </span>{' '}
                              <span className="text-[#15803D] font-medium">
                                ({entry.classesLabel})
                              </span>
                              {idx < grouped.length - 1 ? (
                                <span className="text-slate-400 font-normal">; </span>
                              ) : null}
                            </React.Fragment>
                          ))}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap print:hidden">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => openAdd(teacher.id)}
                          disabled={
                            subjects.length === 0 || classes.length === 0 || !selectedSessionId
                          }
                          className="text-xs font-semibold text-[#15803D] hover:text-[#166534] hover:underline disabled:opacity-40 cursor-pointer"
                        >
                          + Assign
                        </button>
                        <button
                          type="button"
                          onClick={() => setManageTeacherId(teacher.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#0B2239] hover:underline cursor-pointer"
                        >
                          <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Manage</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Manage Teacher's Individual Subject-Class Entries Modal */}
      <Modal
        open={Boolean(managedTeacher)}
        onClose={() => setManageTeacherId(null)}
        title={managedTeacher ? `${managedTeacher.full_name} — Assigned Subjects & Classes` : ''}
        subtitle={
          managedTeacher
            ? `${managedTeacher.teacher_code}${activeSession ? ` · Session ${activeSession.name}` : ''}`
            : undefined
        }
        maxWidthClass="max-w-2xl"
      >
        {managedTeacher && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-slate-600">
                Edit or remove individual subject-class entries. Existing marks remain preserved.
              </p>
              <button
                type="button"
                onClick={() => openAdd(managedTeacher.id)}
                className={greenBtnClass}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Subject</span>
              </button>
            </div>

            {managedTeacher.assignments.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-md">
                No subjects assigned for this session yet.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-[55vh] overflow-y-auto">
                {groupTeacherAssignments(managedTeacher.assignments).map((group) => (
                  <div key={group.subjectId} className="p-3.5 bg-white">
                    <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-slate-100">
                      <div>
                        <span className="text-xs font-bold text-[#0B2239]">
                          {group.subjectName}
                        </span>
                        <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                          ({group.subjectCode})
                        </span>
                      </div>
                      <span className="text-[11px] font-medium text-[#15803D]">
                        {group.classesLabel}
                      </span>
                    </div>
                    <div className="mt-2 divide-y divide-slate-50">
                      {group.items.map((item) => (
                        <div
                          key={item.id}
                          className="py-1.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="text-slate-700">
                            {item.class_name}
                            {item.section_name ? ` — Section ${item.section_name}` : ''}
                          </span>
                          <div className="inline-flex items-center gap-3 text-[11px]">
                            <button
                              type="button"
                              onClick={() => openEdit(item)}
                              className="text-slate-600 hover:text-[#0B2239] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(item)}
                              className="text-slate-600 hover:text-red-700 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Remove</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setManageTeacherId(null)}
                className={secondaryBtnClass}
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Add (Multi-Class) / Edit Assignment Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingAssignment ? 'Edit Subject Assignment' : 'Assign Subject & Classes'}
        subtitle={
          editingAssignment
            ? 'Update the subject, class, or section for this entry.'
            : 'Select one or multiple classes to assign this subject to the teacher.'
        }
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className={labelClass}>Teacher *</label>
            <select
              required
              disabled={Boolean(editingAssignment)}
              value={targetTeacherId}
              onChange={(e) => setTargetTeacherId(e.target.value)}
              className={inputClass}
            >
              <option value="">Select teacher</option>
              {rows.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name} ({t.teacher_code})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass}>Subject *</label>
            <select
              required
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className={inputClass}
            >
              <option value="">Select subject</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </div>

          {editingAssignment ? (
            <div>
              <label className={labelClass}>Class *</label>
              <select
                required
                value={editClassId}
                onChange={(e) => {
                  setEditClassId(e.target.value);
                  setSectionId('');
                }}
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
          ) : (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="text-xs font-medium text-slate-700">
                  Classes * ({selectedClassIds.length} selected)
                </label>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => applyClassPreset(['Nursery', 'LKG', 'UKG'])}
                    className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0B2239] cursor-pointer"
                  >
                    Nursery–UKG
                  </button>
                  <button
                    type="button"
                    onClick={() => applyClassPreset(['Class 2', 'Class 3'])}
                    className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0B2239] cursor-pointer"
                  >
                    Classes 2–3
                  </button>
                  <button
                    type="button"
                    onClick={() => applyClassPreset(['Class 4', 'Class 5'])}
                    className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0B2239] cursor-pointer"
                  >
                    Classes 4–5
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applyClassPreset(['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5'])
                    }
                    className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0B2239] cursor-pointer"
                  >
                    Classes 1–5
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 p-3 border border-slate-200 rounded-md bg-slate-50/70 max-h-48 overflow-y-auto">
                {classes.map((c) => {
                  const checked = selectedClassIds.includes(c.id);
                  return (
                    <label
                      key={c.id}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded border text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'bg-[#0B2239] text-white border-[#0B2239] font-medium'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleClassId(c.id)}
                        className="sr-only"
                      />
                      <span className="truncate">{c.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {singleSelectedClassId && availableSections.length > 0 && (
            <div>
              <label className={labelClass}>Section (optional)</label>
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                className={inputClass}
              >
                <option value="">All sections in this class</option>
                {availableSections.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    Section {sec.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className={secondaryBtnClass}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className={editingAssignment ? primaryBtnClass : greenBtnClass}
            >
              {saving ? 'Saving...' : editingAssignment ? 'Update Assignment' : 'Assign Subject'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Remove Subject Assignment"
        message={
          deleteTarget
            ? `Remove ${deleteTarget.subject_name} (${deleteTarget.class_name}${deleteTarget.section_name ? ` — Section ${deleteTarget.section_name}` : ''}) from this teacher? Existing examination marks entered earlier will remain preserved.`
            : ''
        }
        confirmLabel="Remove"
        tone="danger"
      />
    </div>
  );
};
