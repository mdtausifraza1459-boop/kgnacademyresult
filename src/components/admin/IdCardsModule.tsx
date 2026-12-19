import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  FileDown,
  Palette,
  Pencil,
  PenTool,
  Printer,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, readImageFileAsDataUrl } from '../../lib/api';
import { downloadIdCardsPdf, printIdCardsWithFallback } from '../../lib/idCardPdf';
import { useAuth } from '../../context/AuthContext';
import type {
  ClassRecord,
  IdCardStudentOverride,
  IdCardTemplateConfig,
  StudentRecord,
} from '../../types';
import { ProtectedImage } from '../ProtectedImage';
import { DEFAULT_ID_CARD_TEMPLATE, StudentIdCard } from '../StudentIdCard';
import {
  DEFAULT_SCHOOL_ADDRESS,
  EmptyState,
  Modal,
  PageHeader,
  greenBtnClass,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

const COLOR_PRESETS = [
  {
    name: 'Classic Charcoal & Red',
    headerBg: '#1B1E24',
    headerTextColor: '#FFFFFF',
    subtitleColor: '#D8B467',
    accentColor: '#DC2626',
    cardBg: '#FFFFFF',
    nameColor: '#000000',
  },
  {
    name: 'KGN Navy & Crimson',
    headerBg: '#0B2239',
    headerTextColor: '#FFFFFF',
    subtitleColor: '#D8B467',
    accentColor: '#DC2626',
    cardBg: '#FFFFFF',
    nameColor: '#000000',
  },
  {
    name: 'KGN Navy & Emerald',
    headerBg: '#0B2239',
    headerTextColor: '#FFFFFF',
    subtitleColor: '#D8B467',
    accentColor: '#16A34A',
    cardBg: '#FFFFFF',
    nameColor: '#000000',
  },
  {
    name: 'Charcoal & Royal Blue',
    headerBg: '#1B1E24',
    headerTextColor: '#FFFFFF',
    subtitleColor: '#FDE68A',
    accentColor: '#2563EB',
    cardBg: '#FFFFFF',
    nameColor: '#000000',
  },
  {
    name: 'Dark Maroon & Gold',
    headerBg: '#4C0519',
    headerTextColor: '#FFFFFF',
    subtitleColor: '#FCD34D',
    accentColor: '#B45309',
    cardBg: '#FFFFFF',
    nameColor: '#000000',
  },
];

const SAMPLE_PREVIEW_STUDENT: StudentRecord = {
  id: 0,
  student_code: 'SAMPLE',
  user_id: 0,
  full_name: 'Aarav Kumar',
  admission_number: '101',
  current_class_id: null,
  current_section_id: null,
  current_roll_number: 1,
  class_name: 'Class 5',
  section_name: 'A',
  date_of_birth: '2015-05-12',
  gender: 'Male',
  guardian_name: 'Rajesh Kumar',
  guardian_phone: '9876543210',
  address: 'Babhandih, Berma, Palamu',
  status: 'ACTIVE',
  username: 'aarav',
  account_active: 1,
  last_login_at: null,
  has_photo: 0,
  created_at: '',
};

const ColorField: React.FC<{
  label: string;
  value: string;
  onChange: (hex: string) => void;
}> = ({ label, value, onChange }) => (
  <div>
    <label className={labelClass}>{label}</label>
    <div className="flex items-center gap-2">
      <input
        type="color"
        value={/^#[0-9A-Fa-f]{6}$/.test(value) ? value : '#000000'}
        onChange={(e) => onChange(e.target.value)}
        className="w-9 h-9 p-0.5 bg-white border border-slate-300 rounded cursor-pointer shrink-0"
        aria-label={label}
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputClass} font-mono text-xs uppercase`}
        maxLength={7}
      />
    </div>
  </div>
);

export const IdCardsModule: React.FC = () => {
  const { brand, notify, mediaVersion, bumpMediaVersion, refreshBrand } = useAuth();
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [template, setTemplate] = useState<IdCardTemplateConfig>(DEFAULT_ID_CARD_TEMPLATE);
  const [studentMeta, setStudentMeta] = useState<Record<string, IdCardStudentOverride>>({});
  const [hasPrincipalSignature, setHasPrincipalSignature] = useState(false);
  const [loading, setLoading] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Master ID editor state
  const [masterOpen, setMasterOpen] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [sigBusy, setSigBusy] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const sigInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ALL'>('ACTIVE');

  // Single student edit modal
  const [editingStudent, setEditingStudent] = useState<StudentRecord | null>(null);
  const [savingStudent, setSavingStudent] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [editForm, setEditForm] = useState({
    fullName: '',
    admissionNumber: '',
    classId: '',
    sectionId: '',
    rollNumber: '',
    guardianName: '',
    guardianPhone: '',
    dateOfBirth: '',
    address: '',
    bloodGroup: '',
    customSubtitle: '',
    validThru: '',
    photoDataUrl: '',
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [stRes, clsRes, cfgRes] = await Promise.all([
        apiRequest<{ students: StudentRecord[] }>('/api/admin/students'),
        apiRequest<{ classes: ClassRecord[] }>('/api/admin/classes'),
        apiRequest<{
          template: IdCardTemplateConfig;
          studentMeta: Record<string, IdCardStudentOverride>;
          hasPrincipalSignature?: boolean;
        }>('/api/admin/id-cards/config').catch(() => ({
          template: DEFAULT_ID_CARD_TEMPLATE,
          studentMeta: {},
          hasPrincipalSignature: false,
        })),
      ]);
      setStudents(stRes.students);
      setClasses(clsRes.classes);
      setTemplate({ ...DEFAULT_ID_CARD_TEMPLATE, ...cfgRes.template });
      setStudentMeta(cfgRes.studentMeta || {});
      setHasPrincipalSignature(Boolean(cfgRes.hasPrincipalSignature));
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to load students for ID cards.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((st) => {
      if (statusFilter === 'ACTIVE' && st.status !== 'ACTIVE') return false;
      if (classFilter && String(st.current_class_id || '') !== classFilter) return false;
      if (!q) return true;
      const hay = [
        st.full_name,
        st.student_code,
        st.admission_number,
        st.class_name || '',
        st.guardian_name || '',
        st.guardian_phone || '',
        st.current_roll_number !== null ? String(st.current_roll_number) : '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [students, statusFilter, classFilter, search]);

  const previewStudent = filteredStudents[0] || students[0] || SAMPLE_PREVIEW_STUDENT;

  const handleSaveMasterTemplate = async () => {
    setSavingTemplate(true);
    try {
      const res = await apiRequest<{ template: IdCardTemplateConfig }>('/api/admin/id-cards/config', {
        method: 'PUT',
        body: { template: { ...template, templateVersion: 2 } },
      });
      setTemplate({ ...DEFAULT_ID_CARD_TEMPLATE, ...res.template });
      notify('success', 'Master ID design saved and applied to all student ID cards.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to save Master ID.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handlePrincipalSignatureUpload = async (file: File) => {
    setSigBusy(true);
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      await apiRequest('/api/admin/principal-signature', {
        method: 'POST',
        body: {
          signatureDataUrl: dataUrl,
          label: template.principalTitle || 'Principal',
        },
      });
      setHasPrincipalSignature(true);
      bumpMediaVersion();
      notify('success', 'Principal signature uploaded — applied to all ID cards and report cards.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to upload principal signature.');
    } finally {
      setSigBusy(false);
    }
  };

  const handlePrincipalSignatureRemove = async () => {
    setSigBusy(true);
    try {
      await apiRequest('/api/admin/principal-signature', { method: 'DELETE' });
      setHasPrincipalSignature(false);
      bumpMediaVersion();
      notify('success', 'Principal signature removed.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to remove signature.');
    } finally {
      setSigBusy(false);
    }
  };

  const handleSchoolLogoUpload = async (file: File) => {
    setLogoBusy(true);
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      await apiRequest('/api/admin/school-logo', {
        method: 'POST',
        body: { logoDataUrl: dataUrl },
      });
      await refreshBrand();
      bumpMediaVersion();
      notify('success', 'School logo updated on Master ID and all ID cards.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to upload school logo.');
    } finally {
      setLogoBusy(false);
    }
  };

  const openEditCard = (st: StudentRecord) => {
    const ov = studentMeta[String(st.id)] || {};
    setEditingStudent(st);
    setEditForm({
      fullName: st.full_name,
      admissionNumber: st.admission_number,
      classId: st.current_class_id ? String(st.current_class_id) : '',
      sectionId: st.current_section_id ? String(st.current_section_id) : '',
      rollNumber: st.current_roll_number !== null ? String(st.current_roll_number) : '',
      guardianName: st.guardian_name || '',
      guardianPhone: st.guardian_phone || '',
      dateOfBirth: st.date_of_birth ? st.date_of_birth.slice(0, 10) : '',
      address: st.address || '',
      bloodGroup: ov.bloodGroup || '',
      customSubtitle: ov.customSubtitle || '',
      validThru: ov.validThru || '',
      photoDataUrl: '',
    });
  };

  const selectedEditClass = classes.find((c) => String(c.id) === editForm.classId);
  const editSections = selectedEditClass?.sections || [];

  const handlePickPhoto = async (file: File) => {
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      setEditForm((prev) => ({ ...prev, photoDataUrl: dataUrl }));
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Invalid photo file.');
    }
  };

  const handleRemoveExistingPhoto = async () => {
    if (!editingStudent) return;
    setPhotoBusy(true);
    try {
      await apiRequest(`/api/admin/students/${editingStudent.id}/photo`, { method: 'DELETE' });
      bumpMediaVersion();
      setEditingStudent((prev) => (prev ? { ...prev, has_photo: 0 } : null));
      setEditForm((prev) => ({ ...prev, photoDataUrl: '' }));
      notify('success', 'Student photograph removed.');
      await loadAll();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to remove photograph.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleSaveCardEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent) return;
    setSavingStudent(true);
    try {
      await apiRequest(`/api/admin/students/${editingStudent.id}`, {
        method: 'PUT',
        body: {
          fullName: editForm.fullName.trim(),
          admissionNumber: editForm.admissionNumber.trim(),
          classId: editForm.classId ? Number(editForm.classId) : editingStudent.current_class_id,
          sectionId: editForm.sectionId ? Number(editForm.sectionId) : null,
          rollNumber: editForm.rollNumber
            ? Number(editForm.rollNumber)
            : editingStudent.current_roll_number,
          guardianName: editForm.guardianName.trim(),
          guardianPhone: editForm.guardianPhone.trim(),
          dateOfBirth: editForm.dateOfBirth || null,
          address: editForm.address.trim(),
        },
      });

      if (editForm.photoDataUrl) {
        await apiRequest(`/api/admin/students/${editingStudent.id}/photo`, {
          method: 'POST',
          body: { photoDataUrl: editForm.photoDataUrl },
        });
        bumpMediaVersion();
      }

      const cfgRes = await apiRequest<{
        studentMeta: Record<string, IdCardStudentOverride>;
      }>('/api/admin/id-cards/config', {
        method: 'PUT',
        body: {
          studentId: editingStudent.id,
          override: {
            bloodGroup: editForm.bloodGroup,
            customSubtitle: editForm.customSubtitle,
            validThru: editForm.validThru,
          },
        },
      });
      setStudentMeta(cfgRes.studentMeta || {});
      notify('success', `Updated ID card & student record for "${editForm.fullName}".`);
      setEditingStudent(null);
      await loadAll();
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to save ID card changes.');
    } finally {
      setSavingStudent(false);
    }
  };

  const handleDownloadAllPdf = async () => {
    if (filteredStudents.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    try {
      const clsName = classFilter
        ? classes.find((c) => String(c.id) === classFilter)?.name || 'Class'
        : 'All_Classes';
      const filename = await downloadIdCardsPdf({
        students: filteredStudents,
        template,
        studentMeta,
        hasCustomLogo: brand.hasCustomLogo,
        hasPrincipalSignature,
        logoVersion: brand.logoVersion,
        filename: `KGN_Academy_ID_Cards_${clsName.replace(/[^a-z0-9]+/gi, '_')}.pdf`,
      });
      notify('success', `Saved ${filename}`);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to generate ID cards PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadSinglePdf = async (st: StudentRecord) => {
    if (exportingPdf) return;
    setExportingPdf(true);
    try {
      const filename = await downloadIdCardsPdf({
        students: [st],
        template,
        studentMeta,
        hasCustomLogo: brand.hasCustomLogo,
        hasPrincipalSignature,
        logoVersion: brand.logoVersion,
      });
      notify('success', `Saved ${filename}`);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to generate ID card PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrintAll = async () => {
    if (filteredStudents.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    try {
      await printIdCardsWithFallback(
        {
          students: filteredStudents,
          template,
          studentMeta,
          hasCustomLogo: brand.hasCustomLogo,
          hasPrincipalSignature,
          logoVersion: brand.logoVersion,
        },
        (filename) => {
          notify(
            'info',
            `Browser print dialog is blocked here — downloaded ${filename} (9 ID cards per A4 page) so you can print it.`
          );
        }
      );
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to print ID cards.');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Student ID Cards"
        description="Auto-generated from student records with Principal signature & Admission Number. Edit the Master ID to customize every card at once."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMasterOpen((v) => !v)}
              className={masterOpen ? greenBtnClass : secondaryBtnClass}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{masterOpen ? 'Close Master ID' : 'Master ID Editor'}</span>
            </button>
            <button
              type="button"
              disabled={filteredStudents.length === 0 || exportingPdf}
              onClick={handlePrintAll}
              className={secondaryBtnClass}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              disabled={filteredStudents.length === 0 || exportingPdf}
              onClick={handleDownloadAllPdf}
              className={primaryBtnClass}
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>
                {exportingPdf
                  ? 'Preparing PDF...'
                  : `Save All PDF (${filteredStudents.length})`}
              </span>
            </button>
          </div>
        }
      />

      {/* MASTER ID EDITOR (Live Preview + Full Color, Heading, Principal Sign, Logo & Field Controls) */}
      {masterOpen && (
        <section className="bg-white border-2 border-[#0B2239]/20 rounded-xl p-4 sm:p-6 space-y-5 shadow-sm no-print">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#0B2239] text-white flex items-center justify-center shrink-0">
                <Palette className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-[#0B2239]">
                  Master ID Editor — Edit Once, Update All Cards
                </h2>
                <p className="text-xs text-slate-500">
                  Change heading, colors, Principal signature, school logo, and visible student details for all ID cards together.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setTemplate(DEFAULT_ID_CARD_TEMPLATE)}
                className={secondaryBtnClass}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Default</span>
              </button>
              <button
                type="button"
                disabled={savingTemplate}
                onClick={handleSaveMasterTemplate}
                className={greenBtnClass}
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingTemplate ? 'Saving...' : 'Save Master ID'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left: All Master ID Controls */}
            <div className="xl:col-span-8 space-y-5">
              {/* Text & Headings */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  1. Headings &amp; Labels
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className={labelClass}>School Heading</label>
                    <input
                      type="text"
                      value={template.headerTitle}
                      onChange={(e) => setTemplate({ ...template, headerTitle: e.target.value })}
                      className={inputClass}
                      placeholder="KGN ACADEMY"
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Subheading / Tagline</label>
                    <input
                      type="text"
                      value={template.headerSubtitle}
                      onChange={(e) => setTemplate({ ...template, headerSubtitle: e.target.value })}
                      className={inputClass}
                      placeholder="BABHANDIH · STUDENT ID"
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Admission Number Label</label>
                    <input
                      type="text"
                      value={template.idLabel}
                      onChange={(e) => setTemplate({ ...template, idLabel: e.target.value })}
                      className={inputClass}
                      placeholder="Adm No"
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Session / Valid Thru</label>
                    <input
                      type="text"
                      value={template.validThru}
                      onChange={(e) => setTemplate({ ...template, validThru: e.target.value })}
                      className={inputClass}
                      placeholder="e.g. 2026-2027"
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Principal Title Label</label>
                    <input
                      type="text"
                      value={template.principalTitle}
                      onChange={(e) => setTemplate({ ...template, principalTitle: e.target.value })}
                      className={inputClass}
                      placeholder="Principal"
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Bottom Footer Text (optional)</label>
                    <input
                      type="text"
                      value={template.footerText}
                      onChange={(e) => setTemplate({ ...template, footerText: e.target.value })}
                      className={inputClass}
                      placeholder="e.g. Raza Nagar, Berma"
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-3 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <label className="text-xs font-medium text-slate-700">
                        Master / Default Address (for ID cards)
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setTemplate((prev) => ({
                            ...prev,
                            defaultAddress: brand.schoolAddress || DEFAULT_SCHOOL_ADDRESS,
                            showAddress: true,
                          }))
                        }
                        className="text-[11px] font-semibold text-[#15803D] hover:underline cursor-pointer"
                      >
                        Use School Address
                      </button>
                    </div>
                    <input
                      type="text"
                      value={template.defaultAddress}
                      onChange={(e) => {
                        const val = e.target.value;
                        setTemplate((prev) => ({
                          ...prev,
                          defaultAddress: val,
                          showAddress: val.trim() ? true : prev.showAddress,
                        }));
                      }}
                      className={inputClass}
                      placeholder="e.g. Raza Nagar, Berma, Babhandih, Palamu, Jharkhand"
                    />
                    <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(template.applyDefaultAddressToAll)}
                        onChange={(e) =>
                          setTemplate({
                            ...template,
                            applyDefaultAddressToAll: e.target.checked,
                            showAddress: e.target.checked ? true : template.showAddress,
                          })
                        }
                        className="rounded border-slate-300 text-[#0B2239]"
                      />
                      <span>
                        Apply this Master Address to <strong>ALL</strong> student ID cards (otherwise used when a student&apos;s own address is blank)
                      </span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Colors */}
              <div className="space-y-3 pt-4 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    2. Colors &amp; Theme
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {COLOR_PRESETS.map((p) => {
                      const active =
                        template.headerBg.toLowerCase() === p.headerBg.toLowerCase() &&
                        template.accentColor.toLowerCase() === p.accentColor.toLowerCase();
                      return (
                        <button
                          key={p.name}
                          type="button"
                          title={p.name}
                          onClick={() =>
                            setTemplate({
                              ...template,
                              headerBg: p.headerBg,
                              headerTextColor: p.headerTextColor,
                              subtitleColor: p.subtitleColor,
                              accentColor: p.accentColor,
                              cardBg: p.cardBg,
                              nameColor: p.nameColor,
                            })
                          }
                          className={`w-7 h-7 rounded overflow-hidden border-2 cursor-pointer flex flex-col ${
                            active ? 'border-slate-900 ring-2 ring-slate-300' : 'border-slate-200'
                          }`}
                        >
                          <span className="w-full h-1/2" style={{ backgroundColor: p.headerBg }} />
                          <span className="w-full h-1/2" style={{ backgroundColor: p.accentColor }} />
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <ColorField
                    label="Header BG"
                    value={template.headerBg}
                    onChange={(v) => setTemplate({ ...template, headerBg: v })}
                  />
                  <ColorField
                    label="Ribbon / Border"
                    value={template.accentColor}
                    onChange={(v) => setTemplate({ ...template, accentColor: v })}
                  />
                  <ColorField
                    label="Heading Text"
                    value={template.headerTextColor}
                    onChange={(v) => setTemplate({ ...template, headerTextColor: v })}
                  />
                  <ColorField
                    label="Subheading"
                    value={template.subtitleColor}
                    onChange={(v) => setTemplate({ ...template, subtitleColor: v })}
                  />
                  <ColorField
                    label="Student Name"
                    value={template.nameColor}
                    onChange={(v) => setTemplate({ ...template, nameColor: v })}
                  />
                  <ColorField
                    label="Card BG"
                    value={template.cardBg}
                    onChange={(v) => setTemplate({ ...template, cardBg: v })}
                  />
                </div>
              </div>

              {/* Principal Signature & School Logo Upload */}
              <div className="space-y-3 pt-4 border-t border-slate-100">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  3. Principal Signature &amp; School Logo
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Principal Signature Card */}
                  <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="w-24 h-12 bg-white border border-slate-200 rounded flex items-center justify-center overflow-hidden shrink-0 p-1">
                      {hasPrincipalSignature ? (
                        <ProtectedImage
                          src="/api/media/principal-signature"
                          alt="Principal Signature"
                          hasImage={true}
                          version={mediaVersion}
                          variant="signature"
                          className="max-h-10 max-w-full object-contain"
                          placeholderLabel="No Sign"
                        />
                      ) : (
                        <PenTool className="w-4 h-4 text-slate-300" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <p className="text-xs font-semibold text-slate-800">Principal Signature</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          ref={sigInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handlePrincipalSignatureUpload(f);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          disabled={sigBusy}
                          onClick={() => sigInputRef.current?.click()}
                          className={secondaryBtnClass}
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>
                            {sigBusy
                              ? 'Uploading...'
                              : hasPrincipalSignature
                              ? 'Replace Sign'
                              : 'Upload Sign'}
                          </span>
                        </button>
                        {hasPrincipalSignature && (
                          <button
                            type="button"
                            disabled={sigBusy}
                            onClick={handlePrincipalSignatureRemove}
                            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* School Logo Upload */}
                  <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="w-12 h-12 bg-white border border-slate-200 rounded-full flex items-center justify-center overflow-hidden shrink-0 p-0.5">
                      <img
                        src={
                          brand.hasCustomLogo
                            ? `/api/media/school-logo?v=${brand.logoVersion}`
                            : '/assets/aistudio/1000070230_305b42ef.jpg'
                        }
                        alt="School Logo"
                        className="w-full h-full object-contain rounded-full"
                      />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <p className="text-xs font-semibold text-slate-800">School Logo</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          ref={logoInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleSchoolLogoUpload(f);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          disabled={logoBusy}
                          onClick={() => logoInputRef.current?.click()}
                          className={secondaryBtnClass}
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{logoBusy ? 'Uploading...' : 'Change Logo'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Visible Fields */}
              <div className="pt-4 border-t border-slate-100">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                  4. Fields Shown on Every ID Card
                </h3>
                <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-700">
                  {[
                    { key: 'showIdNo', label: 'Admission No.' },
                    { key: 'showClassRoll', label: 'Class' },
                    { key: 'showBloodGroup', label: 'Blood Group' },
                    { key: 'showGuardian', label: 'Father / Guardian' },
                    { key: 'showPhone', label: 'Phone' },
                    { key: 'showDob', label: 'Date of Birth' },
                    { key: 'showValidThru', label: 'Valid Thru' },
                    { key: 'showAddress', label: 'Address' },
                    { key: 'showPrincipalSign', label: 'Principal Signature' },
                    { key: 'showBarcode', label: 'Barcode (Optional)' },
                  ].map((item) => {
                    const k = item.key as keyof IdCardTemplateConfig;
                    return (
                      <label key={item.key} className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(template[k])}
                          onChange={(e) => setTemplate({ ...template, [k]: e.target.checked })}
                          className="rounded border-slate-300 text-[#0B2239]"
                        />
                        <span>{item.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right: Live Master ID Preview */}
            <div className="xl:col-span-4 flex flex-col items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Live Master Preview
              </p>
              <StudentIdCard
                student={previewStudent}
                template={template}
                override={studentMeta[String(previewStudent.id)]}
                hasCustomLogo={brand.hasCustomLogo}
                hasPrincipalSignature={hasPrincipalSignature}
                logoVersion={brand.logoVersion}
                mediaVersion={mediaVersion}
              />
              <p className="text-[11px] text-slate-500 text-center">
                Click <strong>Save Master ID</strong> above to apply this design to all student cards.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Search & Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col lg:flex-row lg:items-center gap-3 no-print">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by student name, admission no., roll no., or phone..."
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
            {(['ACTIVE', 'ALL'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'ACTIVE' ? 'Active Students' : 'All Students'}
              </button>
            ))}
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 pl-1">
            {filteredStudents.length} card{filteredStudents.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {/* ID Card Grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5 no-print">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-[390px] bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : filteredStudents.length === 0 ? (
        <EmptyState
          title="No students found"
          description="Try clearing the search query or class filter to view student ID cards."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 print:grid-cols-3 print:gap-3">
          {filteredStudents.map((student) => (
            <div key={student.id} className="flex flex-col items-center gap-2.5">
              <StudentIdCard
                student={student}
                template={template}
                override={studentMeta[String(student.id)]}
                hasCustomLogo={brand.hasCustomLogo}
                hasPrincipalSignature={hasPrincipalSignature}
                logoVersion={brand.logoVersion}
                mediaVersion={mediaVersion}
              />
              <div className="w-full max-w-[264px] flex items-center gap-2 no-print">
                <button
                  type="button"
                  onClick={() => openEditCard(student)}
                  className={`${secondaryBtnClass} flex-1 justify-center py-1.5`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit ID</span>
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => handleDownloadSinglePdf(student)}
                  className={`${primaryBtnClass} flex-1 justify-center py-1.5`}
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>Save PDF</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Edit Student & ID Card Modal */}
      <Modal
        open={Boolean(editingStudent)}
        onClose={() => setEditingStudent(null)}
        title={editingStudent ? `Edit ID Card — ${editingStudent.full_name}` : 'Edit ID Card'}
        subtitle="Changes saved here automatically update both this student's ID card and student database record."
        maxWidthClass="max-w-2xl"
      >
        {editingStudent && (
          <form onSubmit={handleSaveCardEdit} className="space-y-4">
            {/* Photo Row */}
            <div className="flex flex-wrap items-center gap-4 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
              <div
                className="w-16 h-16 rounded-full overflow-hidden border-2 bg-white shrink-0"
                style={{ borderColor: template.accentColor || '#DC2626' }}
              >
                {editForm.photoDataUrl ? (
                  <img
                    src={editForm.photoDataUrl}
                    alt="Preview"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ProtectedImage
                    src={`/api/media/students/${editingStudent.id}`}
                    alt={editingStudent.full_name}
                    hasImage={Boolean(editingStudent.has_photo)}
                    version={mediaVersion}
                    className="w-full h-full object-cover"
                    placeholderLabel="Photo"
                  />
                )}
              </div>
              <div className="flex-1 min-w-[200px] space-y-2">
                <p className="text-xs font-semibold text-slate-800">Student Portrait Photograph</p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handlePickPhoto(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className={secondaryBtnClass}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>
                      {editingStudent.has_photo || editForm.photoDataUrl
                        ? 'Change Photo'
                        : 'Upload Photo'}
                    </span>
                  </button>
                  {(Boolean(editingStudent.has_photo) || Boolean(editForm.photoDataUrl)) && (
                    <button
                      type="button"
                      disabled={photoBusy}
                      onClick={handleRemoveExistingPhoto}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Editable Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Student Full Name *</label>
                <input
                  type="text"
                  required
                  value={editForm.fullName}
                  onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Admission Number *</label>
                <input
                  type="text"
                  required
                  value={editForm.admissionNumber}
                  onChange={(e) => setEditForm({ ...editForm, admissionNumber: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Class *</label>
                <select
                  required
                  value={editForm.classId}
                  onChange={(e) =>
                    setEditForm({ ...editForm, classId: e.target.value, sectionId: '' })
                  }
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
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={labelClass}>Section</label>
                  <select
                    value={editForm.sectionId}
                    onChange={(e) => setEditForm({ ...editForm, sectionId: e.target.value })}
                    className={inputClass}
                  >
                    <option value="">None</option>
                    {editSections.map((sec) => (
                      <option key={sec.id} value={sec.id}>
                        Sec {sec.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Roll Number *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={editForm.rollNumber}
                    onChange={(e) => setEditForm({ ...editForm, rollNumber: e.target.value })}
                    className={inputClass}
                  />
                </div>
              </div>
              <div>
                <label className={labelClass}>Father / Guardian Name</label>
                <input
                  type="text"
                  value={editForm.guardianName}
                  onChange={(e) => setEditForm({ ...editForm, guardianName: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Phone Number</label>
                <input
                  type="text"
                  value={editForm.guardianPhone}
                  onChange={(e) => setEditForm({ ...editForm, guardianPhone: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Blood Group (ID Card)</label>
                <input
                  type="text"
                  value={editForm.bloodGroup}
                  onChange={(e) => setEditForm({ ...editForm, bloodGroup: e.target.value })}
                  placeholder="e.g. O+, B+, AB+"
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Date of Birth</label>
                <input
                  type="date"
                  value={editForm.dateOfBirth}
                  onChange={(e) => setEditForm({ ...editForm, dateOfBirth: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Custom Subtitle (optional)</label>
                <input
                  type="text"
                  value={editForm.customSubtitle}
                  onChange={(e) => setEditForm({ ...editForm, customSubtitle: e.target.value })}
                  placeholder="Leave blank for Class · Roll"
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Valid Thru (optional override)</label>
                <input
                  type="text"
                  value={editForm.validThru}
                  onChange={(e) => setEditForm({ ...editForm, validThru: e.target.value })}
                  placeholder="e.g. Mar 2027"
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelClass}>Address</label>
                <input
                  type="text"
                  value={editForm.address}
                  onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                  className={inputClass}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                className={secondaryBtnClass}
              >
                Cancel
              </button>
              <button type="submit" disabled={savingStudent} className={greenBtnClass}>
                <Save className="w-3.5 h-3.5" />
                <span>{savingStudent ? 'Saving...' : 'Save ID Card'}</span>
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
