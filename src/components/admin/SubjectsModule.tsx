import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Archive, Link2 } from 'lucide-react';
import { apiRequest, formatNum } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import type { ClassRecord, SubjectRecord } from '../../types';
import {
  ConfirmDialog,
  EmptyState,
  Modal,
  PageHeader,
  StatusText,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

export const SubjectsModule: React.FC<{ onOpenTeacherAssignments: () => void }> = ({
  onOpenTeacherAssignments,
}) => {
  const { notify } = useAuth();
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);

  // Form modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SubjectRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    code: '',
    name: '',
    defaultMaxMarks: '100',
    defaultPassingMarks: '33',
    isOptional: false,
    classIds: [] as number[],
  });

  // Delete / Archive confirmation
  const [removeTarget, setRemoveTarget] = useState<SubjectRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, cRes] = await Promise.all([
        apiRequest<{ subjects: SubjectRecord[] }>(
          `/api/admin/subjects${showArchived ? '?includeArchived=1' : ''}`
        ),
        apiRequest<{ classes: ClassRecord[] }>('/api/admin/classes'),
      ]);
      setSubjects(sRes.subjects);
      setClasses(cRes.classes);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load subjects.');
    } finally {
      setLoading(false);
    }
  }, [showArchived, notify]);

  useEffect(() => {
    load();
  }, [load]);

  const openAdd = () => {
    setEditing(null);
    setForm({
      code: '',
      name: '',
      defaultMaxMarks: '100',
      defaultPassingMarks: '33',
      isOptional: false,
      classIds: [],
    });
    setFormOpen(true);
  };

  const openEdit = (s: SubjectRecord) => {
    setEditing(s);
    setForm({
      code: s.code,
      name: s.name,
      defaultMaxMarks: String(s.default_max_marks),
      defaultPassingMarks: String(s.default_passing_marks),
      isOptional: Boolean(s.is_optional),
      classIds: s.assignedClasses.map((c) => c.class_id),
    });
    setFormOpen(true);
  };

  const toggleClassId = (cid: number) => {
    setForm((prev) => ({
      ...prev,
      classIds: prev.classIds.includes(cid)
        ? prev.classIds.filter((x) => x !== cid)
        : [...prev.classIds, cid],
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        code: form.code,
        name: form.name,
        defaultMaxMarks: Number(form.defaultMaxMarks),
        defaultPassingMarks: Number(form.defaultPassingMarks),
        isOptional: form.isOptional,
        classIds: form.classIds,
      };
      if (editing) {
        await apiRequest(`/api/admin/subjects/${editing.id}`, {
          method: 'PUT',
          body: payload,
        });
        notify('success', `Updated subject "${form.name}".`);
      } else {
        await apiRequest('/api/admin/subjects', {
          method: 'POST',
          body: payload,
        });
        notify('success', `Created subject "${form.name}".`);
      }
      setFormOpen(false);
      load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save subject.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!removeTarget) return;
    try {
      const res = await apiRequest<{ archived: boolean; preservedMarksCount: number }>(
        `/api/admin/subjects/${removeTarget.id}`,
        { method: 'DELETE' }
      );
      if (res.archived) {
        notify(
          'success',
          `Archived "${removeTarget.name}" to preserve ${res.preservedMarksCount} historical mark record(s).`
        );
      } else {
        notify('success', `Deleted unused subject "${removeTarget.name}".`);
      }
      setRemoveTarget(null);
      load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to remove subject.');
    }
  };

  const handleRestore = async (s: SubjectRecord) => {
    try {
      await apiRequest(`/api/admin/subjects/${s.id}`, {
        method: 'PUT',
        body: { isArchived: false },
      });
      notify('success', `Restored subject "${s.name}".`);
      load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to restore subject.');
    }
  };

  return (
    <div>
      <PageHeader
        title="Subjects"
        description="Configure curriculum subjects, maximum & passing marks, optional flags, and class mappings."
        actions={
          <>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 mr-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Show archived</span>
            </label>
            <button type="button" onClick={onOpenTeacherAssignments} className={secondaryBtnClass}>
              <Link2 className="w-3.5 h-3.5" />
              <span>Assign Teachers</span>
            </button>
            <button type="button" onClick={openAdd} className={primaryBtnClass}>
              <Plus className="w-3.5 h-3.5" />
              <span>Add Subject</span>
            </button>
          </>
        }
      />

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : subjects.length === 0 ? (
        <EmptyState
          title="No subjects configured"
          description="Add subjects with their default maximum marks (for example, 100 or 50) and passing marks."
          actionLabel="Add Subject"
          onAction={openAdd}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Code</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Subject Name</th>
                  <th className="px-4 py-3 text-right font-semibold whitespace-nowrap">Max Marks</th>
                  <th className="px-4 py-3 text-right font-semibold whitespace-nowrap">Passing Marks</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Type</th>
                  <th className="px-4 py-3 text-left font-semibold">Assigned Classes</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 text-right font-semibold whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {subjects.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-700 whitespace-nowrap">
                      {s.code}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                      {s.name}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                      {formatNum(s.default_max_marks)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {formatNum(s.default_passing_marks)}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                      {s.is_optional ? 'Optional' : 'Mandatory'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">
                      {s.assignedClasses.length > 0 ? (
                        s.assignedClasses.map((c) => c.class_name).join(', ')
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <StatusText status={s.is_archived ? 'ARCHIVED' : 'ACTIVE'} />
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3 font-medium">
                        {!s.is_archived ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(s)}
                              className="text-[#143554] hover:underline inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setRemoveTarget(s)}
                              className="text-red-700 hover:underline inline-flex items-center gap-1"
                            >
                              <Archive className="w-3.5 h-3.5" />
                              <span>{s.historical_marks_count > 0 ? 'Archive' : 'Remove'}</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleRestore(s)}
                            className="text-emerald-700 hover:underline"
                          >
                            Restore
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Subject Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit Subject — ${editing.name}` : 'Add New Subject'}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>Code *</label>
              <input
                type="text"
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="ENG"
                className={`${inputClass} font-mono`}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Subject Name *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g., English"
                className={inputClass}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Default Maximum Marks *</label>
              <input
                type="number"
                required
                min={1}
                max={1000}
                step="any"
                value={form.defaultMaxMarks}
                onChange={(e) => setForm({ ...form, defaultMaxMarks: e.target.value })}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
            <div>
              <label className={labelClass}>Default Passing Marks *</label>
              <input
                type="number"
                required
                min={0}
                step="any"
                value={form.defaultPassingMarks}
                onChange={(e) => setForm({ ...form, defaultPassingMarks: e.target.value })}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isOptional}
              onChange={(e) => setForm({ ...form, isOptional: e.target.checked })}
              className="rounded border-slate-300"
            />
            <span>Optional subject (not required for mandatory result completeness)</span>
          </label>

          <div className="pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-medium text-slate-700">Assign to Classes</label>
              {classes.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      classIds:
                        prev.classIds.length === classes.length ? [] : classes.map((c) => c.id),
                    }))
                  }
                  className="text-[11px] font-medium text-[#143554] hover:underline"
                >
                  {form.classIds.length === classes.length ? 'Clear all' : 'Select all'}
                </button>
              )}
            </div>
            {classes.length === 0 ? (
              <p className="text-xs text-slate-400">No classes created yet.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-40 overflow-y-auto p-2 bg-slate-50 border border-slate-200 rounded-md">
                {classes.map((c) => (
                  <label
                    key={c.id}
                    className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={form.classIds.includes(c.id)}
                      onChange={() => toggleClassId(c.id)}
                      className="rounded border-slate-300"
                    />
                    <span className="truncate">{c.name}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setFormOpen(false)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClass}>
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Subject'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        onConfirm={handleRemove}
        title={
          removeTarget && removeTarget.historical_marks_count > 0
            ? 'Archive Subject'
            : 'Remove Subject'
        }
        message={
          removeTarget
            ? `Are you sure you want to remove "${removeTarget.name}" (${removeTarget.code})?`
            : ''
        }
        warning={
          removeTarget && removeTarget.historical_marks_count > 0
            ? `This subject has ${removeTarget.historical_marks_count} historical examination mark record(s). It will be archived instead of permanently deleted so all past results and report cards remain intact.`
            : undefined
        }
        confirmLabel={
          removeTarget && removeTarget.historical_marks_count > 0 ? 'Archive Subject' : 'Remove'
        }
        tone="danger"
      />
    </div>
  );
};
