import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileDown,
  KeyRound,
  Printer,
  RotateCcw,
  Search,
} from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../lib/api';
import {
  downloadInstitutionalTablePdf,
  printTableWithPdfFallback,
  type InstitutionalTablePdfOptions,
} from '../../lib/tablePdf';
import { useAuth } from '../../context/AuthContext';
import type { ClassRecord } from '../../types';
import { ProtectedImage } from '../ProtectedImage';
import {
  DEFAULT_CREST_URL,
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

export interface StudentCredentialRow {
  id: number;
  user_id: number;
  student_code: string;
  full_name: string;
  admission_number: string;
  class_id: number | null;
  class_name: string | null;
  section_name: string | null;
  current_roll_number: number | null;
  status: string;
  account_active: number;
  has_photo: number;
  username: string;
  default_password: string;
  password_display: string | null;
  password_status: 'DEFAULT' | 'CUSTOM_CHANGED' | 'PENDING';
  last_login_at: string | null;
}

interface CredentialsResponse {
  credentials: StudentCredentialRow[];
  summary: {
    total: number;
    defaultCount: number;
    customCount: number;
  };
}

export const StudentCredentialsModule: React.FC = () => {
  const { brand, notify, mediaVersion } = useAuth();
  const [rows, setRows] = useState<StudentCredentialRow[]>([]);
  const [summary, setSummary] = useState({ total: 0, defaultCount: 0, customCount: 0 });
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [showPasswords, setShowPasswords] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [resettingId, setResettingId] = useState<number | null>(null);

  const [customResetTarget, setCustomResetTarget] = useState<StudentCredentialRow | null>(null);
  const [customNewPassword, setCustomNewPassword] = useState('');
  const [savingCustomReset, setSavingCustomReset] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const schoolLogoUrl = brand.hasCustomLogo
    ? `/api/media/school-logo?v=${brand.logoVersion}`
    : DEFAULT_CREST_URL;

  const loadClasses = useCallback(async () => {
    const clsRes = await apiRequest<{ classes: ClassRecord[] }>('/api/admin/classes');
    setClasses(clsRes.classes);
  }, []);

  const loadCredentials = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (classFilter) qs.set('classId', classFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      const res = await apiRequest<CredentialsResponse>(
        `/api/admin/students/credentials?${qs.toString()}`
      );
      setRows(res.credentials);
      setSummary(res.summary);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load student credentials.');
    } finally {
      setLoading(false);
    }
  }, [search, classFilter, statusFilter, notify]);

  useEffect(() => {
    loadClasses().catch(() => {});
  }, [loadClasses]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadCredentials();
    }, 150);
    return () => clearTimeout(t);
  }, [loadCredentials]);

  const handleCopy = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
      notify('success', `Copied ${label}: ${value}`);
    } catch {
      notify('error', 'Unable to copy to clipboard.');
    }
  };

  const handleResetToDefault = async (row: StudentCredentialRow) => {
    setResettingId(row.id);
    try {
      const res = await apiRequest<{ ok: boolean; defaultPassword: string; message: string }>(
        `/api/admin/students/${row.id}/reset-default-password`,
        { method: 'POST' }
      );
      notify('success', res.message || `Reset password to ${res.defaultPassword}.`);
      await loadCredentials();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setResettingId(null);
    }
  };

  const handleCustomResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customResetTarget) return;
    setSavingCustomReset(true);
    try {
      await apiRequest(`/api/admin/users/${customResetTarget.user_id}/reset-password`, {
        method: 'POST',
        body: { newPassword: customNewPassword },
      });
      notify('success', `Updated password for ${customResetTarget.username}.`);
      setCustomResetTarget(null);
      setCustomNewPassword('');
      await loadCredentials();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Password update failed.');
    } finally {
      setSavingCustomReset(false);
    }
  };

  const exportQuery = (() => {
    const qs = new URLSearchParams();
    if (search.trim()) qs.set('search', search.trim());
    if (classFilter) qs.set('classId', classFilter);
    if (statusFilter !== 'ALL') qs.set('status', statusFilter);
    return qs.toString();
  })();

  const buildPdfOptions = (): InstitutionalTablePdfOptions => {
    const selectedClassName = classFilter
      ? classes.find((c) => String(c.id) === classFilter)?.name || 'Class'
      : 'All Classes';
    return {
      title: `Official Student Portal Login List (${selectedClassName})`,
      subtitle: 'Usernames & Passwords for KGN Academy Student Portal',
      schoolAddress: brand.schoolAddress,
      hasCustomLogo: brand.hasCustomLogo,
      logoVersion: brand.logoVersion,
      filename: `KGN_Academy_Student_User_Pass_${selectedClassName.replace(/[^a-z0-9]+/gi, '_')}.pdf`,
      orientation: 'portrait',
      columns: [
        { header: 'Student Name', width: 46, align: 'left', bold: true },
        { header: 'Class', width: 26, align: 'left' },
        { header: 'Roll', width: 14, align: 'right' },
        { header: 'Adm. No.', width: 22, align: 'left' },
        { header: 'Username', width: 32, align: 'left', bold: true },
        { header: 'Password', width: 32, align: 'left', bold: true },
        { header: 'Status', width: 16, align: 'left' },
      ],
      rows: rows.map((r) => [
        r.full_name,
        `${r.class_name || '-'}${r.section_name ? ` - ${r.section_name}` : ''}`,
        r.current_roll_number !== null ? String(r.current_roll_number) : '-',
        r.admission_number,
        { text: r.username, color: [11, 34, 57], bold: true },
        r.password_display
          ? {
              text: showPasswords ? r.password_display : '********',
              color: [21, 128, 61],
              bold: true,
            }
          : r.password_status === 'CUSTOM_CHANGED'
          ? 'Custom (Changed)'
          : 'Pending',
        {
          text: r.status === 'ACTIVE' ? 'Active' : r.status,
          color: r.status === 'ACTIVE' ? [4, 120, 87] : [100, 116, 139],
        },
      ]),
    };
  };

  const handleSavePdf = async () => {
    if (rows.length === 0 || exportingPdf) return;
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

  const handlePrintList = async () => {
    if (rows.length === 0 || exportingPdf) return;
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
      <PageHeader
        title="Student User & Pass"
        description="View all student lowercase login usernames and passwords, filter by class, print, or save PDF."
        actions={
          <>
            <button
              type="button"
              onClick={() => setShowPasswords((v) => !v)}
              className={secondaryBtnClass}
            >
              {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showPasswords ? 'Hide Passwords' : 'Show Passwords'}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                downloadProtectedFile(
                  `/api/admin/students/credentials/export/csv${exportQuery ? `?${exportQuery}` : ''}`,
                  'kgn-student-user-pass.csv'
                ).catch((e) => notify('error', e.message))
              }
              className={secondaryBtnClass}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              disabled={rows.length === 0 || exportingPdf}
              onClick={handlePrintList}
              className={secondaryBtnClass}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              disabled={rows.length === 0 || exportingPdf}
              onClick={handleSavePdf}
              className={greenBtnClass}
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>{exportingPdf ? 'Preparing PDF...' : 'Save PDF (A4)'}</span>
            </button>
          </>
        }
      />

      {/* Print-only Institutional Header */}
      <div className="hidden print:flex items-center justify-between pb-3 mb-4 border-b-2 border-[#0B2239]">
        <div className="flex items-center gap-3">
          <SchoolLogo
            hasCustomLogo={brand.hasCustomLogo}
            logoVersion={brand.logoVersion}
            size="md"
          />
          <div>
            <p className="font-display text-lg font-bold text-[#0B2239]">
              KGN ACADEMY · BERMA BABHANDIH
            </p>
            <p className="text-xs text-slate-600">Official Student Portal Login List (User &amp; Pass)</p>
          </div>
        </div>
        <p className="text-xs font-mono text-slate-600">Total: {rows.length}</p>
      </div>

      {/* Summary Strip */}
      <section className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 no-print">
        <div className="px-5 py-3.5">
          <p className="text-xs text-slate-500">Total Student Accounts</p>
          <p className="font-mono text-2xl font-semibold text-[#0B2239] mt-0.5 tabular-nums">
            {summary.total}
          </p>
        </div>
        <div className="px-5 py-3.5">
          <p className="text-xs text-slate-500">Default Lowercase Passwords (kgn + Adm No.)</p>
          <p className="font-mono text-2xl font-semibold text-[#15803D] mt-0.5 tabular-nums">
            {summary.defaultCount}
          </p>
        </div>
        <div className="px-5 py-3.5">
          <p className="text-xs text-slate-500">Changed to Custom Password by Student/Admin</p>
          <p className="font-mono text-2xl font-semibold text-slate-700 mt-0.5 tabular-nums">
            {summary.customCount}
          </p>
        </div>
      </section>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col lg:flex-row lg:items-center gap-3 no-print">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by student name, username, admission no., roll no., or class..."
            className={`${inputClass} pl-9 py-1.5 text-xs`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
            aria-label="Filter by class"
          >
            <option value="">All Classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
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
        </div>
      </div>

      {/* Credentials Table */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title="No student accounts found"
          description="Try clearing the class filter or search query to view all student usernames and passwords."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Student Name</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Class</th>
                  <th className="px-4 py-3 text-right font-semibold whitespace-nowrap">Roll</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Adm. No.</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Username</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Password</th>
                  <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 text-right font-semibold whitespace-nowrap no-print">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const userCopyId = `u-${r.id}`;
                  const passCopyId = `p-${r.id}`;
                  const passText = r.password_display;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded overflow-hidden border border-slate-200 shrink-0 bg-white no-print">
                            <ProtectedImage
                              src={`/api/media/students/${r.id}`}
                              alt={r.full_name}
                              hasImage={Boolean(r.has_photo)}
                              version={mediaVersion}
                              fallbackLogoSrc={schoolLogoUrl}
                            />
                          </div>
                          <span className="font-medium text-slate-900">{r.full_name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                        {r.class_name || '—'}
                        {r.section_name ? ` — ${r.section_name}` : ''}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {r.current_roll_number ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {r.admission_number}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-[#0B2239]">
                            {r.username}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(userCopyId, r.username, 'username')}
                            className="p-1 text-slate-400 hover:text-[#15803D] rounded no-print cursor-pointer"
                            title="Copy username"
                            aria-label={`Copy username ${r.username}`}
                          >
                            {copiedKey === userCopyId ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {passText ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-[#15803D]">
                              {showPasswords ? passText : '••••••••'}
                            </span>
                            {showPasswords && (
                              <button
                                type="button"
                                onClick={() => handleCopy(passCopyId, passText, 'password')}
                                className="p-1 text-slate-400 hover:text-[#15803D] rounded no-print cursor-pointer"
                                title="Copy password"
                                aria-label={`Copy password for ${r.username}`}
                              >
                                {copiedKey === passCopyId ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500 italic">
                            {r.password_status === 'CUSTOM_CHANGED'
                              ? 'Custom (Changed by Student/Admin)'
                              : 'Pending Setup'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <StatusText status={r.status} />
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap no-print">
                        <div className="inline-flex items-center gap-3 text-xs font-medium">
                          {r.password_status !== 'DEFAULT' && (
                            <button
                              type="button"
                              disabled={resettingId === r.id}
                              onClick={() => handleResetToDefault(r)}
                              className="text-[#15803D] hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              title={`Reset password back to ${r.default_password}`}
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>
                                {resettingId === r.id
                                  ? 'Resetting...'
                                  : `Reset to ${r.default_password}`}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setCustomResetTarget(r);
                              setCustomNewPassword('');
                            }}
                            className="text-[#143554] hover:underline cursor-pointer"
                          >
                            Change PW
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 font-mono tabular-nums">
            Showing {rows.length} {rows.length === 1 ? 'student account' : 'student accounts'}
          </div>
        </div>
      )}

      {/* Custom Password Modal */}
      <Modal
        open={Boolean(customResetTarget)}
        onClose={() => setCustomResetTarget(null)}
        title="Set Custom Student Password"
        subtitle={
          customResetTarget
            ? `${customResetTarget.full_name} (${customResetTarget.username})`
            : ''
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleCustomResetSubmit} className="space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            Set a new password (minimum 8 characters), or use{' '}
            <button
              type="button"
              onClick={async () => {
                if (!customResetTarget) return;
                const target = customResetTarget;
                setCustomResetTarget(null);
                await handleResetToDefault(target);
              }}
              className="font-mono font-semibold text-[#15803D] underline cursor-pointer"
            >
              Reset to Default ({customResetTarget?.default_password})
            </button>{' '}
            to restore the standard lowercase password.
          </p>
          <div>
            <label className={labelClass}>New Password (minimum 8 characters)</label>
            <input
              type="password"
              required
              minLength={8}
              value={customNewPassword}
              onChange={(e) => setCustomNewPassword(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCustomResetTarget(null)}
              className={secondaryBtnClass}
            >
              Cancel
            </button>
            <button type="submit" disabled={savingCustomReset} className={primaryBtnClass}>
              <KeyRound className="w-3.5 h-3.5" />
              <span>{savingCustomReset ? 'Updating...' : 'Update Password'}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
