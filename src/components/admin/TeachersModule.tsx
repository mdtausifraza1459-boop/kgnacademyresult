import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search, Pencil, KeyRound, Link2 } from 'lucide-react';
import { apiRequest, readImageFileAsDataUrl } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import type { TeacherRecord } from '../../types';
import { ProtectedImage } from '../ProtectedImage';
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

export const TeachersModule: React.FC<{ onOpenAssignments: () => void }> = ({
  onOpenAssignments,
}) => {
  const { notify, mediaVersion, bumpMediaVersion } = useAuth();
  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [showRemoved, setShowRemoved] = useState(false);

  // Add/Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<TeacherRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    fullName: '',
    qualification: '',
    phone: '',
    email: '',
    address: '',
    username: '',
    password: '',
    status: 'ACTIVE',
    photoDataUrl: '',
  });

  // Remove / Deactivate confirmation dialog
  const [removeTarget, setRemoveTarget] = useState<TeacherRecord | null>(null);
  const [removing, setRemoving] = useState(false);

  // Password reset
  const [resetTarget, setResetTarget] = useState<TeacherRecord | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const loadTeachers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (showRemoved) qs.set('includeRemoved', '1');
      const res = await apiRequest<{ teachers: TeacherRecord[] }>(
        `/api/admin/teachers?${qs.toString()}`
      );
      setTeachers(res.teachers);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load teachers.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, showRemoved, notify]);

  useEffect(() => {
    const t = setTimeout(loadTeachers, 150);
    return () => clearTimeout(t);
  }, [loadTeachers]);

  const openAdd = () => {
    setEditing(null);
    setForm({
      fullName: '',
      qualification: '',
      phone: '',
      email: '',
      address: '',
      username: '',
      password: '',
      status: 'ACTIVE',
      photoDataUrl: '',
    });
    setFormOpen(true);
  };

  const openEdit = (t: TeacherRecord) => {
    setEditing(t);
    setForm({
      fullName: t.full_name,
      qualification: t.qualification || '',
      phone: t.phone || '',
      email: t.email || '',
      address: t.address || '',
      username: t.username,
      password: '',
      status: t.status,
      photoDataUrl: '',
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await apiRequest(`/api/admin/teachers/${editing.id}`, {
          method: 'PUT',
          body: {
            fullName: form.fullName,
            qualification: form.qualification,
            phone: form.phone,
            email: form.email,
            address: form.address,
            username: form.username,
            status: form.status,
          },
        });
        if (form.photoDataUrl) {
          await apiRequest(`/api/admin/teachers/${editing.id}/photo`, {
            method: 'POST',
            body: { photoDataUrl: form.photoDataUrl },
          });
          bumpMediaVersion();
        }
        notify('success', `Updated teacher "${form.fullName}".`);
      } else {
        await apiRequest('/api/admin/teachers', {
          method: 'POST',
          body: {
            fullName: form.fullName,
            qualification: form.qualification,
            phone: form.phone,
            email: form.email,
            address: form.address,
            username: form.username,
            password: form.password,
            photoDataUrl: form.photoDataUrl || undefined,
          },
        });
        bumpMediaVersion();
        notify('success', `Added teacher "${form.fullName}".`);
      }
      setFormOpen(false);
      loadTeachers();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save teacher.');
    } finally {
      setSaving(false);
    }
  };

  const handleTeacherAction = async (mode: 'DEACTIVATE' | 'SAFE_REMOVE' | 'REACTIVATE', teacher: TeacherRecord) => {
    setRemoving(true);
    try {
      const res = await apiRequest<{ preservedMarksCount: number }>(
        `/api/admin/teachers/${teacher.id}/remove`,
        {
          method: 'POST',
          body: { mode },
        }
      );
      if (mode === 'REACTIVATE') {
        notify('success', `Reactivated ${teacher.full_name}.`);
      } else if (mode === 'SAFE_REMOVE') {
        notify(
          'success',
          `Safely removed ${teacher.full_name}. ${res.preservedMarksCount} historical mark record(s) preserved.`
        );
      } else {
        notify('success', `Deactivated ${teacher.full_name}. Historical records preserved.`);
      }
      setRemoveTarget(null);
      loadTeachers();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setRemoving(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await apiRequest(`/api/admin/users/${resetTarget.user_id}/reset-password`, {
        method: 'POST',
        body: { newPassword },
      });
      notify('success', `Password reset for ${resetTarget.username}.`);
      setResetTarget(null);
      setNewPassword('');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Password reset failed.');
    }
  };

  return (
    <div>
      <PageHeader
        title="Teachers"
        description="Manage faculty accounts, qualifications, and safe deactivation while preserving historical marks."
        actions={
          <>
            <button type="button" onClick={onOpenAssignments} className={secondaryBtnClass}>
              <Link2 className="w-3.5 h-3.5" />
              <span>Assign Subjects &amp; Classes</span>
            </button>
            <button type="button" onClick={openAdd} className={primaryBtnClass}>
              <Plus className="w-3.5 h-3.5" />
              <span>Add Teacher</span>
            </button>
          </>
        }
      />

      <div className="bg-white border border-slate-200 rounded-lg p-3.5 mb-4 flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, qualification, email, phone, or username..."
            className={`${inputClass} pl-9 py-1.5 text-xs`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center p-0.5 bg-slate-100 rounded-md border border-slate-200">
            {(['ALL', 'ACTIVE', 'INACTIVE'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'ALL' ? 'All' : st === 'ACTIVE' ? 'Active' : 'Inactive'}
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={showRemoved}
              onChange={(e) => setShowRemoved(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Show archived</span>
          </label>
        </div>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : teachers.length === 0 ? (
        <EmptyState
          title="No teachers found"
          description={
            search || statusFilter !== 'ALL'
              ? 'No teachers match your search or filter criteria.'
              : 'Add faculty accounts so teachers can sign in and enter examination marks for their assigned subjects.'
          }
          actionLabel="Add Teacher"
          onAction={openAdd}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Teacher Name</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Qualification</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Phone / Email</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Username</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Assigned Subjects</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 text-right font-semibold whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {teachers.map((t) => {
                  const uniqueSummary = t.assignments
                    .map((a) => `${a.subject_name} (${a.class_name}${a.section_name ? `-${a.section_name}` : ''})`)
                    .join(', ');
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
                            <ProtectedImage
                              src={`/api/media/teachers/${t.id}`}
                              alt={t.full_name}
                              hasImage={Boolean(t.has_photo)}
                              version={mediaVersion}
                            />
                          </div>
                          <div>
                            <p className="font-medium text-slate-900">{t.full_name}</p>
                            <p className="text-[11px] font-mono text-slate-400">{t.teacher_code}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                        {t.qualification || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                        {t.phone || t.email ? (
                          <span>
                            {t.phone || '—'}
                            {t.email ? (
                              <>
                                <span className="text-slate-300 mx-1.5">·</span>
                                <span className="text-slate-500">{t.email}</span>
                              </>
                            ) : null}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {t.username}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 max-w-xs truncate" title={uniqueSummary}>
                        {uniqueSummary || <span className="text-slate-400">Unassigned</span>}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <StatusText status={t.status} />
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3 font-medium">
                          <button
                            type="button"
                            onClick={() => openEdit(t)}
                            className="text-[#143554] hover:underline inline-flex items-center gap-1"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(t);
                              setNewPassword('');
                            }}
                            className="text-slate-600 hover:text-slate-900"
                          >
                            Reset PW
                          </button>
                          {t.status === 'ACTIVE' ? (
                            <button
                              type="button"
                              onClick={() => setRemoveTarget(t)}
                              className="text-red-700 hover:underline"
                            >
                              Remove
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleTeacherAction('REACTIVATE', t)}
                              className="text-emerald-700 hover:underline"
                            >
                              Reactivate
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
          <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 font-mono tabular-nums">
            Showing {teachers.length} {teachers.length === 1 ? 'teacher' : 'teachers'}
          </div>
        </div>
      )}

      {/* Add / Edit Teacher Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit Teacher — ${editing.full_name}` : 'Add New Teacher'}
        subtitle={editing ? `Teacher ID: ${editing.teacher_code}` : 'Creates teacher profile and login account.'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Full Name *</label>
              <input
                type="text"
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Qualification</label>
              <input
                type="text"
                value={form.qualification}
                onChange={(e) => setForm({ ...form, qualification: e.target.value })}
                placeholder="e.g., M.Sc. Mathematics, B.Ed."
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Phone Number</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>
          <div>
            <label className={labelClass}>Address</label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className={inputClass}
            />
          </div>
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Login Username *</label>
              <input
                type="text"
                required
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
            {!editing ? (
              <div>
                <label className={labelClass}>Initial Password * (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className={inputClass}
                />
              </div>
            ) : (
              <div>
                <label className={labelClass}>Account Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className={inputClass}
                >
                  <option value="ACTIVE">Active</option>
                  <option value="INACTIVE">Inactive</option>
                </select>
              </div>
            )}
          </div>
          <div className="pt-3 border-t border-slate-100">
            <label className={labelClass}>Profile Photograph (optional, max 2 MB)</label>
            <div className="flex items-center gap-3">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const dataUrl = await readImageFileAsDataUrl(file);
                    setForm((prev) => ({ ...prev, photoDataUrl: dataUrl }));
                  } catch (err: unknown) {
                    notify('error', err instanceof Error ? err.message : 'Invalid image.');
                  }
                }}
                className="text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-white file:text-slate-700 hover:file:bg-slate-50"
              />
              {editing?.has_photo ? (
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/admin/teachers/${editing.id}/photo`, { method: 'DELETE' });
                    bumpMediaVersion();
                    setEditing({ ...editing, has_photo: 0 });
                    loadTeachers();
                    notify('success', 'Teacher photograph removed.');
                  }}
                  className="text-xs text-red-700 hover:underline whitespace-nowrap"
                >
                  Remove photo
                </button>
              ) : null}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setFormOpen(false)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClass}>
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Teacher'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Safe Remove / Deactivate Teacher Confirmation */}
      <ConfirmDialog
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => removeTarget && handleTeacherAction('SAFE_REMOVE', removeTarget)}
        secondaryAction={
          removeTarget
            ? {
                label: 'Deactivate Instead',
                onClick: () => handleTeacherAction('DEACTIVATE', removeTarget),
              }
            : undefined
        }
        title="Remove or Deactivate Teacher"
        message={
          removeTarget
            ? `Choose whether to safely remove or temporarily deactivate ${removeTarget.full_name} (${removeTarget.teacher_code}). Historical examination marks (${removeTarget.historical_marks_count} record(s)) and student results will NEVER be deleted.`
            : ''
        }
        warning={
          removeTarget && removeTarget.assignments.length > 0
            ? `Warning: This teacher currently has ${removeTarget.assignments.length} active subject/class assignment(s). Safely removing them will archive their account and clear those active assignments so they can be reassigned.`
            : undefined
        }
        confirmLabel="Safe Remove"
        tone="danger"
        loading={removing}
      />

      {/* Password Reset */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title="Reset Teacher Password"
        subtitle={resetTarget ? `${resetTarget.full_name} (${resetTarget.username})` : ''}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          <div>
            <label className={labelClass}>New Temporary Password (min 8 chars)</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={() => setResetTarget(null)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" className={primaryBtnClass}>
              <KeyRound className="w-3.5 h-3.5" />
              <span>Reset Password</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
