import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, downloadProtectedFile, readImageFileAsDataUrl } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { ProtectedImage } from '../ProtectedImage';
import {
  PageHeader,
  SchoolLogo,
  greenBtnClass,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

interface AuthorizedAdminAccount {
  email: string;
  fullName: string;
  hasPassword: boolean;
  managedByEnv: boolean;
  isCurrentUser: boolean;
  lastLoginAt: string | null;
}

interface GradeDraft {
  grade: string;
  minPercentage: string;
  maxPercentage: string;
  remark: string;
  isPassing: boolean;
}

export const SettingsModule: React.FC = () => {
  const { notify, brand, refreshBrand, mediaVersion, bumpMediaVersion, markPasswordChanged } =
    useAuth();
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingGrades, setSavingGrades] = useState(false);

  const [schoolForm, setSchoolForm] = useState({
    schoolSubtitle: '',
    schoolAddress: '',
    schoolPhone: '',
    schoolEmail: '',
    rankingPolicy: 'COMPETITION' as 'COMPETITION' | 'DENSE',
    principalTitle: 'Principal',
    hasCustomLogo: false,
  });

  const [hasSignature, setHasSignature] = useState(false);
  const [sigLabel, setSigLabel] = useState('Principal');
  const [grades, setGrades] = useState<GradeDraft[]>([]);

  // Authorized Admin Gmail accounts
  const [adminAccounts, setAdminAccounts] = useState<AuthorizedAdminAccount[]>([]);
  const [editingAdminEmail, setEditingAdminEmail] = useState<string | null>(null);
  const [adminPwForm, setAdminPwForm] = useState({
    fullName: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [showAdminPw, setShowAdminPw] = useState(false);
  const [savingAdminPw, setSavingAdminPw] = useState(false);

  // Password change
  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [pwSaving, setPwSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, accountsRes] = await Promise.all([
        apiRequest<{
          settings: {
            schoolName: string;
            schoolSubtitle: string;
            schoolAddress: string;
            schoolPhone: string;
            schoolEmail: string;
            rankingPolicy: 'COMPETITION' | 'DENSE';
            principalTitle: string;
            hasCustomLogo: boolean;
          };
          principalSignature: { id: number; label: string; uploaded_at: string } | null;
          gradingScale: Array<{
            grade: string;
            min_percentage: number;
            max_percentage: number;
            remark: string;
            is_passing: number;
          }>;
        }>('/api/admin/settings'),
        apiRequest<{ accounts: AuthorizedAdminAccount[] }>('/api/admin/admin-accounts'),
      ]);

      setAdminAccounts(accountsRes.accounts);
      setSchoolForm({
        schoolSubtitle: res.settings.schoolSubtitle,
        schoolAddress: res.settings.schoolAddress,
        schoolPhone: res.settings.schoolPhone,
        schoolEmail: res.settings.schoolEmail,
        rankingPolicy: res.settings.rankingPolicy,
        principalTitle: res.settings.principalTitle,
        hasCustomLogo: res.settings.hasCustomLogo,
      });
      setHasSignature(Boolean(res.principalSignature));
      setSigLabel(res.principalSignature?.label || res.settings.principalTitle || 'Principal');
      setGrades(
        res.gradingScale.map((g) => ({
          grade: g.grade,
          minPercentage: String(g.min_percentage),
          maxPercentage: String(g.max_percentage),
          remark: g.remark,
          isPassing: Boolean(g.is_passing),
        }))
      );
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load settings.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await apiRequest('/api/admin/settings', {
        method: 'PUT',
        body: schoolForm,
      });
      await refreshBrand();
      notify('success', 'BERMA settings updated.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSignatureUpload = async (file: File) => {
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      await apiRequest('/api/admin/principal-signature', {
        method: 'POST',
        body: { signatureDataUrl: dataUrl, label: sigLabel || 'Principal' },
      });
      setHasSignature(true);
      bumpMediaVersion();
      notify('success', 'Principal’s signature uploaded.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to upload signature.');
    }
  };

  const handleSignatureRemove = async () => {
    try {
      await apiRequest('/api/admin/principal-signature', { method: 'DELETE' });
      setHasSignature(false);
      bumpMediaVersion();
      notify('success', 'Principal’s signature removed.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to remove signature.');
    }
  };

  const handleLogoUpload = async (file: File) => {
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      await apiRequest('/api/admin/school-logo', {
        method: 'POST',
        body: { logoDataUrl: dataUrl },
      });
      setSchoolForm((prev) => ({ ...prev, hasCustomLogo: true }));
      await refreshBrand();
      notify('success', 'Custom school logo uploaded.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to upload logo.');
    }
  };

  const handleLogoRemove = async () => {
    try {
      await apiRequest('/api/admin/school-logo', { method: 'DELETE' });
      setSchoolForm((prev) => ({ ...prev, hasCustomLogo: false }));
      await refreshBrand();
      notify('success', 'Reverted to default BERMA crest.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to reset logo.');
    }
  };

  const handleSaveGrades = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGrades(true);
    try {
      await apiRequest('/api/admin/grading-scales', {
        method: 'PUT',
        body: {
          scales: grades.map((g) => ({
            grade: g.grade,
            minPercentage: Number(g.minPercentage),
            maxPercentage: Number(g.maxPercentage),
            remark: g.remark,
            isPassing: g.isPassing,
          })),
        },
      });
      notify('success', 'Grading scale saved.');
      load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save grading scale.');
    } finally {
      setSavingGrades(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      notify('error', 'New passwords do not match.');
      return;
    }
    setPwSaving(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: {
          currentPassword: pwForm.currentPassword,
          newPassword: pwForm.newPassword,
        },
      });
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      markPasswordChanged();
      notify('success', 'Your password has been updated.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to change password.');
    } finally {
      setPwSaving(false);
    }
  };

  const handleSaveAdminGmailPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAdminEmail) return;
    if (adminPwForm.newPassword !== adminPwForm.confirmPassword) {
      notify('error', 'Passwords do not match.');
      return;
    }
    setSavingAdminPw(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/admin/admin-accounts/set-password', {
        method: 'POST',
        body: {
          email: editingAdminEmail,
          fullName: adminPwForm.fullName.trim(),
          newPassword: adminPwForm.newPassword,
        },
      });
      notify('success', res.message || 'Admin Gmail password updated.');
      setEditingAdminEmail(null);
      setAdminPwForm({ fullName: '', newPassword: '', confirmPassword: '' });
      setShowAdminPw(false);
      await load();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to save Admin Gmail password.');
    } finally {
      setSavingAdminPw(false);
    }
  };

  if (loading) {
    return (
      <div>
        <PageHeader title="Settings & Backups" />
        <div className="h-48 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Settings & Backups"
        description="Configure BERMA branding, Principal’s signature for report cards, grading scale, ranking policy, and backups."
        actions={
          <button
            type="button"
            onClick={() =>
              downloadProtectedFile(
                '/api/admin/backup',
                `berma-backup-${new Date().toISOString().slice(0, 10)}.json`
              )
                .then(() => notify('success', 'Database backup downloaded.'))
                .catch((e) => notify('error', e.message))
            }
            className={secondaryBtnClass}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download JSON Backup</span>
          </button>
        }
      />

      {/* Authorized Admin Gmail Accounts (Strict Allowlist) */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-md bg-[#0B2239] text-emerald-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#0B2239]">
              Authorized Admin Gmail Accounts
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Only the Gmail addresses listed below can open the Admin portal. All other emails and
              plain usernames are blocked on the server. Teachers and Students sign in on their own
              separate login tabs.
            </p>
          </div>
        </div>

        <div className="mt-5 divide-y divide-slate-200 border border-slate-200 rounded-md">
          {adminAccounts.map((acct) => {
            const isEditing = editingAdminEmail === acct.email;
            return (
              <div key={acct.email} className="p-4 bg-white">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Mail className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
                      <span className="text-sm font-semibold text-slate-900 break-all">
                        {acct.email}
                      </span>
                      {acct.isCurrentUser && (
                        <span className="text-[11px] font-medium text-[#0B2239] bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                          Signed In
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-slate-500">
                      <span>{acct.fullName}</span>
                      <span>·</span>
                      {acct.hasPassword ? (
                        <span className="inline-flex items-center gap-1 text-[#15803D] font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {acct.managedByEnv ? 'Active (Server Secret)' : 'Active'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                          <Clock className="w-3.5 h-3.5" />
                          Password Not Set Yet
                        </span>
                      )}
                      {acct.lastLoginAt && (
                        <>
                          <span>·</span>
                          <span>Last login: {new Date(acct.lastLoginAt).toLocaleDateString()}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {!acct.managedByEnv && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingAdminEmail(null);
                          setAdminPwForm({ fullName: '', newPassword: '', confirmPassword: '' });
                        } else {
                          setEditingAdminEmail(acct.email);
                          setAdminPwForm({
                            fullName:
                              acct.fullName === 'Authorized Administrator' ? '' : acct.fullName,
                            newPassword: '',
                            confirmPassword: '',
                          });
                          setShowAdminPw(false);
                        }
                      }}
                      className={acct.hasPassword ? secondaryBtnClass : greenBtnClass}
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>
                        {isEditing
                          ? 'Cancel'
                          : acct.hasPassword
                            ? 'Reset Password'
                            : 'Set Password'}
                      </span>
                    </button>
                  )}
                </div>

                {isEditing && (
                  <form
                    onSubmit={handleSaveAdminGmailPassword}
                    className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-3"
                  >
                    <div>
                      <label className={labelClass}>Administrator Name</label>
                      <input
                        type="text"
                        value={adminPwForm.fullName}
                        onChange={(e) =>
                          setAdminPwForm({ ...adminPwForm, fullName: e.target.value })
                        }
                        placeholder="e.g., Sabir Ali"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-medium text-slate-700">
                          New Password (min 8)
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowAdminPw((v) => !v)}
                          className="text-[11px] font-medium text-[#15803D] hover:underline"
                        >
                          {showAdminPw ? 'Hide' : 'Show'}
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          type={showAdminPw ? 'text' : 'password'}
                          required
                          minLength={8}
                          value={adminPwForm.newPassword}
                          onChange={(e) =>
                            setAdminPwForm({ ...adminPwForm, newPassword: e.target.value })
                          }
                          autoComplete="new-password"
                          className={`${inputClass} pr-9`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowAdminPw((v) => !v)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                          aria-label={showAdminPw ? 'Hide password' : 'Show password'}
                        >
                          {showAdminPw ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className={labelClass}>Confirm Password</label>
                      <input
                        type={showAdminPw ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={adminPwForm.confirmPassword}
                        onChange={(e) =>
                          setAdminPwForm({ ...adminPwForm, confirmPassword: e.target.value })
                        }
                        autoComplete="new-password"
                        className={inputClass}
                      />
                    </div>
                    <div className="md:col-span-3 flex justify-end">
                      <button type="submit" disabled={savingAdminPw} className={greenBtnClass}>
                        {savingAdminPw ? 'Saving...' : `Save Password for ${acct.email}`}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Principal's Signature (ONLY signature shown on report cards) */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h2 className="text-sm font-semibold text-slate-900">Principal&apos;s Official Signature</h2>
        <p className="text-xs text-slate-500 mt-1">
          Displayed exclusively on official BERMA A4 report cards and PDF exports. No other staff signatures appear.
        </p>

        <div className="mt-5 flex flex-col sm:flex-row sm:items-end gap-6">
          <div className="w-64 h-24 border border-dashed border-slate-300 rounded-md bg-slate-50 flex items-center justify-center p-2">
            <ProtectedImage
              src="/api/media/principal-signature"
              alt="Principal's Signature"
              hasImage={hasSignature}
              version={mediaVersion}
              variant="signature"
              className="max-h-20 max-w-full object-contain"
              placeholderClassName="text-center"
              placeholderLabel="No signature uploaded yet"
            />
          </div>
          <div className="space-y-3 flex-1 max-w-sm">
            <div>
              <label className={labelClass}>Signatory Title</label>
              <input
                type="text"
                value={sigLabel}
                onChange={(e) => setSigLabel(e.target.value)}
                placeholder="Principal"
                className={inputClass}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className={`${primaryBtnClass} cursor-pointer`}>
                <Upload className="w-3.5 h-3.5" />
                <span>{hasSignature ? 'Replace Signature' : 'Upload Signature'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleSignatureUpload(f);
                    e.target.value = '';
                  }}
                />
              </label>
              {hasSignature && (
                <button
                  type="button"
                  onClick={handleSignatureRemove}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              Recommended: transparent PNG with dark ink, max 2 MB.
            </p>
          </div>
        </div>
      </section>

      {/* School Profile & Logo */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div className="flex items-center gap-4">
            <SchoolLogo
              hasCustomLogo={schoolForm.hasCustomLogo}
              logoVersion={brand.logoVersion}
              size="lg"
            />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">BERMA School Profile &amp; Logo</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Printed in the header of every official report card.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <label className={`${secondaryBtnClass} cursor-pointer`}>
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Logo</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleLogoUpload(f);
                  e.target.value = '';
                }}
              />
            </label>
            {schoolForm.hasCustomLogo && (
              <button type="button" onClick={handleLogoRemove} className={secondaryBtnClass}>
                Reset Crest
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>School Name (Canonical)</label>
            <input type="text" value="BERMA" disabled className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Subtitle / Tagline</label>
            <input
              type="text"
              value={schoolForm.schoolSubtitle}
              onChange={(e) => setSchoolForm({ ...schoolForm, schoolSubtitle: e.target.value })}
              className={inputClass}
            />
          </div>
          <div className="md:col-span-2">
            <label className={labelClass}>Campus Address</label>
            <input
              type="text"
              value={schoolForm.schoolAddress}
              onChange={(e) => setSchoolForm({ ...schoolForm, schoolAddress: e.target.value })}
              placeholder="Street, City, Postal Code"
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Contact Phone</label>
            <input
              type="text"
              value={schoolForm.schoolPhone}
              onChange={(e) => setSchoolForm({ ...schoolForm, schoolPhone: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Official Email</label>
            <input
              type="email"
              value={schoolForm.schoolEmail}
              onChange={(e) => setSchoolForm({ ...schoolForm, schoolEmail: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Merit Ranking Tie Policy</label>
            <select
              value={schoolForm.rankingPolicy}
              onChange={(e) =>
                setSchoolForm({
                  ...schoolForm,
                  rankingPolicy: e.target.value === 'DENSE' ? 'DENSE' : 'COMPETITION',
                })
              }
              className={inputClass}
            >
              <option value="COMPETITION">Standard Competition (1, 2, 2, 4)</option>
              <option value="DENSE">Dense Ranking (1, 2, 2, 3)</option>
            </select>
          </div>
          <div>
            <label className={labelClass}>Default Signatory Title</label>
            <input
              type="text"
              value={schoolForm.principalTitle}
              onChange={(e) => setSchoolForm({ ...schoolForm, principalTitle: e.target.value })}
              className={inputClass}
            />
          </div>
        </div>

        <div className="flex justify-end pt-2 border-t border-slate-100">
          <button type="submit" disabled={savingSettings} className={primaryBtnClass}>
            {savingSettings ? 'Saving...' : 'Save School Settings'}
          </button>
        </div>
      </form>

      {/* Grading Scale Editor */}
      <form
        onSubmit={handleSaveGrades}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Grading Scale</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Applied to subject percentages and final overall percentages across all report cards.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setGrades((prev) => [
                ...prev,
                { grade: '', minPercentage: '0', maxPercentage: '0', remark: '', isPassing: true },
              ])
            }
            className={secondaryBtnClass}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Grade Band</span>
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium w-24">Grade</th>
                <th className="px-3 py-2 text-right font-medium w-28">Min %</th>
                <th className="px-3 py-2 text-right font-medium w-28">Max %</th>
                <th className="px-3 py-2 text-left font-medium">Remark</th>
                <th className="px-3 py-2 text-center font-medium w-24">Passing</th>
                <th className="px-3 py-2 w-12"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {grades.map((g, idx) => (
                <tr key={idx}>
                  <td className="px-3 py-1.5">
                    <input
                      type="text"
                      required
                      value={g.grade}
                      onChange={(e) =>
                        setGrades((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, grade: e.target.value } : x))
                        )
                      }
                      className="w-16 px-2 py-1 font-mono border border-slate-300 rounded"
                    />
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <input
                      type="number"
                      step="any"
                      min={0}
                      max={100}
                      required
                      value={g.minPercentage}
                      onChange={(e) =>
                        setGrades((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, minPercentage: e.target.value } : x
                          )
                        )
                      }
                      className="w-20 px-2 py-1 text-right font-mono border border-slate-300 rounded"
                    />
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <input
                      type="number"
                      step="any"
                      min={0}
                      max={100}
                      required
                      value={g.maxPercentage}
                      onChange={(e) =>
                        setGrades((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, maxPercentage: e.target.value } : x
                          )
                        )
                      }
                      className="w-20 px-2 py-1 text-right font-mono border border-slate-300 rounded"
                    />
                  </td>
                  <td className="px-3 py-1.5">
                    <input
                      type="text"
                      value={g.remark}
                      onChange={(e) =>
                        setGrades((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, remark: e.target.value } : x))
                        )
                      }
                      className="w-full px-2 py-1 border border-slate-300 rounded"
                    />
                  </td>
                  <td className="px-3 py-1.5 text-center">
                    <input
                      type="checkbox"
                      checked={g.isPassing}
                      onChange={(e) =>
                        setGrades((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, isPassing: e.target.checked } : x))
                        )
                      }
                      className="rounded border-slate-300"
                    />
                  </td>
                  <td className="px-3 py-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => setGrades((prev) => prev.filter((_, i) => i !== idx))}
                      disabled={grades.length <= 1}
                      className="text-slate-400 hover:text-red-700 disabled:opacity-30"
                      aria-label="Remove grade band"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end pt-2 border-t border-slate-100">
          <button type="submit" disabled={savingGrades} className={primaryBtnClass}>
            {savingGrades ? 'Saving...' : 'Save Grading Scale'}
          </button>
        </div>
      </form>

      {/* Change Admin Password */}
      <form
        onSubmit={handlePasswordChange}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 max-w-xl"
      >
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Change Your Password</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Updates your administrator password and signs out all other active sessions.
          </p>
        </div>
        <div>
          <label className={labelClass}>Current Password</label>
          <input
            type="password"
            required
            value={pwForm.currentPassword}
            onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
            className={inputClass}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>New Password (min 8 chars)</label>
            <input
              type="password"
              required
              minLength={8}
              value={pwForm.newPassword}
              onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Confirm New Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={pwForm.confirmPassword}
              onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
              className={inputClass}
            />
          </div>
        </div>
        <div className="flex justify-end pt-2 border-t border-slate-100">
          <button type="submit" disabled={pwSaving} className={primaryBtnClass}>
            <KeyRound className="w-3.5 h-3.5" />
            <span>{pwSaving ? 'Updating...' : 'Update Password'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
