import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  MapPin,
  RotateCcw,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiRequest, readImageFileAsDataUrl } from '../../lib/api';
import {
  buildDefaultStudentPassword,
  buildStudentUsernameCandidate,
} from '../../lib/studentCredentials';
import { useAuth } from '../../context/AuthContext';
import type { AcademicSession, ClassRecord } from '../../types';
import {
  DEFAULT_CREST_URL,
  DEFAULT_SCHOOL_ADDRESS,
  PageHeader,
  greenBtnClass,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../UiPrimitives';

interface StudentAdmissionFormProps {
  onNavigate: (tab: string) => void;
}

interface SavedSummary {
  id: number;
  fullName: string;
  admissionNumber: string;
  studentCode: string;
  className: string;
  rollNumber: number;
  username: string;
  initialPassword: string;
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const StudentAdmissionForm: React.FC<StudentAdmissionFormProps> = ({ onNavigate }) => {
  const { brand, notify, bumpMediaVersion } = useAuth();
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedSummary, setSavedSummary] = useState<SavedSummary | null>(null);

  const [usernameEdited, setUsernameEdited] = useState(false);
  const [autoDefaultPassword, setAutoDefaultPassword] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    fullName: '',
    dateOfBirth: '',
    gender: '',
    classId: '',
    sectionId: '',
    rollNumber: '',
    admissionNumber: '',
    admissionDate: todayIso(),
    academicSessionId: '',
    guardianName: '',
    motherName: '',
    guardianPhone: '',
    previousSchool: '',
    address: '',
    username: '',
    password: '',
    photoDataUrl: '',
  });

  const loadMeta = useCallback(async () => {
    setLoadingMeta(true);
    try {
      const [clsRes, sessRes] = await Promise.all([
        apiRequest<{ classes: ClassRecord[] }>('/api/admin/classes'),
        apiRequest<{ sessions: AcademicSession[] }>('/api/admin/sessions'),
      ]);
      setClasses(clsRes.classes);
      setSessions(sessRes.sessions);
      const currentSess = sessRes.sessions.find((s) => s.is_current) || sessRes.sessions[0];
      setForm((prev) => ({
        ...prev,
        classId: prev.classId || (clsRes.classes[0] ? String(clsRes.classes[0].id) : ''),
        academicSessionId: prev.academicSessionId || (currentSess ? String(currentSess.id) : ''),
      }));
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Unable to load classes and sessions.');
    } finally {
      setLoadingMeta(false);
    }
  }, [notify]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const selectedClass = classes.find((c) => String(c.id) === form.classId);
  const availableSections = selectedClass?.sections || [];

  const handleFullNameChange = (value: string) => {
    setForm((prev) => ({
      ...prev,
      fullName: value,
      username: usernameEdited
        ? prev.username
        : buildStudentUsernameCandidate(value, prev.admissionNumber),
    }));
  };

  const handleAdmissionNoChange = (value: string) => {
    setForm((prev) => ({
      ...prev,
      admissionNumber: value,
      username: usernameEdited
        ? prev.username
        : buildStudentUsernameCandidate(prev.fullName, value),
      password: autoDefaultPassword ? buildDefaultStudentPassword(value) : prev.password,
    }));
  };

  const handleUsernameChange = (value: string) => {
    setUsernameEdited(true);
    setForm((prev) => ({
      ...prev,
      username: value.toLowerCase(),
    }));
  };

  const handlePhotoPick = async (file: File) => {
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      setForm((prev) => ({ ...prev, photoDataUrl: dataUrl }));
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Invalid photograph file.');
    }
  };

  const resetForm = () => {
    const currentSess = sessions.find((s) => s.is_current) || sessions[0];
    setUsernameEdited(false);
    setAutoDefaultPassword(true);
    setErrorMsg(null);
    setForm({
      fullName: '',
      dateOfBirth: '',
      gender: '',
      classId: classes[0] ? String(classes[0].id) : '',
      sectionId: '',
      rollNumber: '',
      admissionNumber: '',
      admissionDate: todayIso(),
      academicSessionId: currentSess ? String(currentSess.id) : '',
      guardianName: '',
      motherName: '',
      guardianPhone: '',
      previousSchool: '',
      address: '',
      username: '',
      password: '',
      photoDataUrl: '',
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!form.academicSessionId) {
      setErrorMsg('Please select or create an Academic Session first (Classes & Sessions).');
      return;
    }
    if (!form.classId) {
      setErrorMsg('Please select a class.');
      return;
    }

    const finalUsername = (
      form.username.trim() ||
      buildStudentUsernameCandidate(form.fullName, form.admissionNumber)
    ).toLowerCase();
    const finalPassword = (
      autoDefaultPassword
        ? buildDefaultStudentPassword(form.admissionNumber)
        : form.password
    ).toLowerCase();

    if (!finalUsername || finalUsername.length < 3) {
      setErrorMsg('Login username must be at least 3 characters.');
      return;
    }
    if (!finalPassword || finalPassword.length < 4) {
      setErrorMsg('Initial password must be at least 4 characters (e.g., kgn + admission no.).');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{
        id: number;
        rollNumber: number;
        username: string;
        studentCode: string;
      }>('/api/admin/students', {
        method: 'POST',
        body: {
          fullName: form.fullName.trim(),
          admissionNumber: form.admissionNumber.trim(),
          admissionDate: form.admissionDate || null,
          academicSessionId: Number(form.academicSessionId),
          classId: Number(form.classId),
          sectionId: form.sectionId ? Number(form.sectionId) : null,
          rollNumber: form.rollNumber.trim() ? Number(form.rollNumber) : undefined,
          dateOfBirth: form.dateOfBirth || null,
          gender: form.gender || null,
          guardianName: form.guardianName.trim(),
          motherName: form.motherName.trim(),
          guardianPhone: form.guardianPhone.trim(),
          previousSchool: form.previousSchool.trim(),
          address: form.address.trim(),
          username: finalUsername,
          autoUsername: !usernameEdited,
          password: finalPassword,
          photoDataUrl: form.photoDataUrl || undefined,
        },
      });

      bumpMediaVersion();
      const clsName = selectedClass?.name || 'Selected Class';
      setSavedSummary({
        id: res.id,
        fullName: form.fullName.trim(),
        admissionNumber: form.admissionNumber.trim(),
        studentCode: res.studentCode,
        className: clsName,
        rollNumber: res.rollNumber,
        username: res.username,
        initialPassword: finalPassword,
      });
      notify(
        'success',
        `Admission saved: ${form.fullName.trim()} — Dashboard ready (Username: ${res.username}).`
      );
      resetForm();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to save student admission.';
      setErrorMsg(msg);
      notify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const logoSrc = brand.hasCustomLogo
    ? `/api/media/school-logo?v=${brand.logoVersion}`
    : DEFAULT_CREST_URL;
  const schoolAddress = brand.schoolAddress || DEFAULT_SCHOOL_ADDRESS;
  const displaySchoolTitle =
    !brand.schoolName || brand.schoolName.toUpperCase() === 'BERMA'
      ? 'KGN ACADEMY'
      : brand.schoolName;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Student Admission Form"
        description="Register a new student admission directly into the official KGN Academy database."
        actions={
          <>
            <button
              type="button"
              onClick={() => onNavigate('students')}
              className={secondaryBtnClass}
            >
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
              <span>View All Students</span>
            </button>
          </>
        }
      />

      {savedSummary && (
        <div
          role="status"
          className="bg-emerald-50 border border-emerald-300 rounded-lg p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-xs sm:text-sm text-emerald-950">
              <p className="font-semibold">
                Student admission saved successfully — {savedSummary.fullName}
              </p>
              <p className="text-xs text-emerald-900/90 mt-1 font-mono tabular-nums">
                Adm. No. {savedSummary.admissionNumber} · {savedSummary.className} · Roll No.{' '}
                {savedSummary.rollNumber} · Username: {savedSummary.username} · Password:{' '}
                {savedSummary.initialPassword}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSavedSummary(null)}
              className={secondaryBtnClass}
            >
              Dismiss
            </button>
            <button
              type="button"
              onClick={() => onNavigate('students')}
              className={primaryBtnClass}
            >
              View Student Records
            </button>
          </div>
        </div>
      )}

      {/* Official Admission Form Sheet with Header Logo & Subtle Transparent Logo Watermark */}
      <div className="relative bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden max-w-5xl mx-auto">
        {/* Official Dark-Blue & Emerald-Green Institutional Form Header */}
        <div className="bg-[#0B2239] text-white px-6 sm:px-8 py-6 border-b-[4px] border-[#16A34A]">
          <div className="flex flex-col sm:flex-row items-center gap-5 text-center sm:text-left">
            <div className="w-24 h-24 rounded-full bg-white p-1.5 ring-2 ring-[#22C55E] shadow-md shrink-0 flex items-center justify-center">
              <img
                src={logoSrc}
                alt="KGN Academy Official Logo"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain rounded-full"
              />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-300">
                Official Admission Application · BERMA
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-wide text-white mt-0.5 leading-tight">
                {displaySchoolTitle}
              </h2>
              <p className="text-xs text-slate-200/90 mt-1">
                Education: Faith &amp; Excellence · Estd. 2025
              </p>
              <p className="mt-1.5 inline-flex items-center justify-center sm:justify-start gap-1.5 text-xs text-slate-200/95">
                <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>{schoolAddress}</span>
              </p>
            </div>
            <div className="text-center sm:text-right shrink-0 border-t sm:border-t-0 sm:border-l border-white/15 pt-3 sm:pt-0 sm:pl-5">
              <p className="text-[11px] uppercase tracking-wider text-emerald-300 font-semibold">
                Form Type
              </p>
              <p className="font-display text-sm font-bold text-white mt-0.5">
                Student Admission
              </p>
              <p className="text-[11px] text-slate-300 mt-0.5">Nursery – Class 10</p>
            </div>
          </div>
        </div>

        {/* Form Body with Subtle Uncropped KGN Academy Logo Watermark */}
        <div className="relative p-6 sm:p-8">
          <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none select-none overflow-hidden z-0"
            aria-hidden="true"
          >
            <img
              src={logoSrc}
              alt=""
              referrerPolicy="no-referrer"
              className="w-[380px] h-[380px] sm:w-[460px] sm:h-[460px] object-contain opacity-[0.045]"
            />
          </div>

          {loadingMeta ? (
            <div className="relative z-10 py-14 text-center text-sm text-slate-500">
              Loading classes and academic sessions...
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="relative z-10 space-y-8">
              {/* Section 1: Admission & Class Placement + Passport Photograph */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-9 space-y-4">
                  <div className="pb-2 border-b border-slate-200 flex items-center justify-between">
                    <h3 className="font-display text-sm font-bold text-[#0B2239]">
                      1. Admission &amp; Academic Details
                    </h3>
                    <span className="text-[11px] text-slate-500">* Required fields</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="adm-number" className={labelClass}>
                        Admission Number *
                      </label>
                      <input
                        id="adm-number"
                        type="text"
                        required
                        value={form.admissionNumber}
                        onChange={(e) => handleAdmissionNoChange(e.target.value)}
                        placeholder="e.g., 203"
                        className={`${inputClass} font-mono bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                      />
                    </div>

                    <div>
                      <label htmlFor="adm-date" className={labelClass}>
                        Admission Date
                      </label>
                      <input
                        id="adm-date"
                        type="date"
                        value={form.admissionDate}
                        onChange={(e) => setForm({ ...form, admissionDate: e.target.value })}
                        className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                      />
                    </div>

                    <div>
                      <label htmlFor="adm-session" className={labelClass}>
                        Academic Session *
                      </label>
                      <select
                        id="adm-session"
                        required
                        value={form.academicSessionId}
                        onChange={(e) => setForm({ ...form, academicSessionId: e.target.value })}
                        className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                      >
                        <option value="">Select session</option>
                        {sessions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} {s.is_current ? '(Current)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="adm-class" className={labelClass}>
                        Class (Nursery – Class 10) *
                      </label>
                      <select
                        id="adm-class"
                        required
                        value={form.classId}
                        onChange={(e) =>
                          setForm({ ...form, classId: e.target.value, sectionId: '' })
                        }
                        className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                      >
                        <option value="">Select class</option>
                        {classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="adm-section" className={labelClass}>
                        Section (Optional)
                      </label>
                      <select
                        id="adm-section"
                        value={form.sectionId}
                        onChange={(e) => setForm({ ...form, sectionId: e.target.value })}
                        className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                      >
                        <option value="">No Section</option>
                        {availableSections.map((sec) => (
                          <option key={sec.id} value={sec.id}>
                            Section {sec.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="adm-roll" className={labelClass}>
                        Roll Number (Auto if blank)
                      </label>
                      <input
                        id="adm-roll"
                        type="number"
                        min={1}
                        step={1}
                        value={form.rollNumber}
                        onChange={(e) => setForm({ ...form, rollNumber: e.target.value })}
                        placeholder="Auto-assign next"
                        className={`${inputClass} font-mono tabular-nums bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                      />
                    </div>
                  </div>
                </div>

                {/* Passport Student Photograph Box */}
                <div className="lg:col-span-3 flex flex-col items-center">
                  <p className="text-xs font-medium text-slate-700 mb-2">Student Photo</p>
                  <div className="w-32 h-40 rounded-md border-2 border-dashed border-slate-300 bg-slate-50/90 overflow-hidden flex flex-col items-center justify-center text-center p-2">
                    {form.photoDataUrl ? (
                      <img
                        src={form.photoDataUrl}
                        alt="Student preview"
                        className="w-full h-full object-cover rounded"
                      />
                    ) : (
                      <div className="text-slate-400 space-y-1.5">
                        <Camera className="w-6 h-6 mx-auto" aria-hidden="true" />
                        <p className="text-[11px] leading-tight">Passport Photo</p>
                        <p className="text-[10px]">JPG / PNG / WebP</p>
                      </div>
                    )}
                  </div>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handlePhotoPick(f);
                      e.target.value = '';
                    }}
                  />
                  <div className="mt-2.5 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="px-2.5 py-1.5 text-[11px] font-medium text-[#0B2239] bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                    >
                      {form.photoDataUrl ? 'Change Photo' : 'Upload Photo'}
                    </button>
                    {form.photoDataUrl && (
                      <button
                        type="button"
                        onClick={() => setForm((prev) => ({ ...prev, photoDataUrl: '' }))}
                        className="p-1.5 text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 cursor-pointer"
                        aria-label="Remove uploaded photo"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 2: Student Personal Details */}
              <div className="space-y-4">
                <div className="pb-2 border-b border-slate-200">
                  <h3 className="font-display text-sm font-bold text-[#0B2239]">
                    2. Student Personal Information
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="sm:col-span-2">
                    <label htmlFor="adm-fullname" className={labelClass}>
                      Student Full Name *
                    </label>
                    <input
                      id="adm-fullname"
                      type="text"
                      required
                      value={form.fullName}
                      onChange={(e) => handleFullNameChange(e.target.value)}
                      placeholder="e.g., Dilshad Ansari"
                      className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                    />
                  </div>

                  <div>
                    <label htmlFor="adm-dob" className={labelClass}>
                      Date of Birth
                    </label>
                    <input
                      id="adm-dob"
                      type="date"
                      value={form.dateOfBirth}
                      onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                      className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                    />
                  </div>

                  <div>
                    <label htmlFor="adm-gender" className={labelClass}>
                      Gender
                    </label>
                    <select
                      id="adm-gender"
                      value={form.gender}
                      onChange={(e) => setForm({ ...form, gender: e.target.value })}
                      className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                    >
                      <option value="">Select gender</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Section 3: Parents, Contact & Background */}
              <div className="space-y-4">
                <div className="pb-2 border-b border-slate-200">
                  <h3 className="font-display text-sm font-bold text-[#0B2239]">
                    3. Parent, Contact &amp; Address Details
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="adm-father" className={labelClass}>
                      Father&apos;s Name
                    </label>
                    <input
                      id="adm-father"
                      type="text"
                      value={form.guardianName}
                      onChange={(e) => setForm({ ...form, guardianName: e.target.value })}
                      placeholder="Enter father's full name"
                      className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                    />
                  </div>

                  <div>
                    <label htmlFor="adm-mother" className={labelClass}>
                      Mother&apos;s Name
                    </label>
                    <input
                      id="adm-mother"
                      type="text"
                      value={form.motherName}
                      onChange={(e) => setForm({ ...form, motherName: e.target.value })}
                      placeholder="Enter mother's full name"
                      className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                    />
                  </div>

                  <div>
                    <label htmlFor="adm-mobile" className={labelClass}>
                      Mobile Number
                    </label>
                    <input
                      id="adm-mobile"
                      type="tel"
                      value={form.guardianPhone}
                      onChange={(e) => setForm({ ...form, guardianPhone: e.target.value })}
                      placeholder="10-digit mobile number"
                      className={`${inputClass} font-mono bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                    />
                  </div>

                  <div className="sm:col-span-2 lg:col-span-1">
                    <label htmlFor="adm-prevschool" className={labelClass}>
                      Previous School Name
                    </label>
                    <input
                      id="adm-prevschool"
                      type="text"
                      value={form.previousSchool}
                      onChange={(e) => setForm({ ...form, previousSchool: e.target.value })}
                      placeholder="If transferred (optional)"
                      className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="adm-address" className={labelClass}>
                      Complete Address
                    </label>
                    <input
                      id="adm-address"
                      type="text"
                      value={form.address}
                      onChange={(e) => setForm({ ...form, address: e.target.value })}
                      placeholder="Village / Mohalla, Post, District, State, PIN code"
                      className={`${inputClass} bg-white/90 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                    />
                  </div>
                </div>
              </div>

              {/* Section 4: Student Portal Login Account */}
              <div className="space-y-4">
                <div className="pb-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#0B2239]">
                    4. Automatic Student Dashboard Account
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    Auto-format (lowercase): <span className="font-mono text-slate-700">first name</span> (e.g., dilshad) · Password:{' '}
                    <span className="font-mono text-slate-700">kgn&lt;admNo&gt;</span> (e.g., kgn160)
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50/90 border border-slate-200 rounded-md p-4">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="adm-username" className="text-xs font-medium text-slate-700">
                        Student Username * (small letters)
                      </label>
                      {usernameEdited && (
                        <button
                          type="button"
                          onClick={() => {
                            setUsernameEdited(false);
                            setForm((prev) => ({
                              ...prev,
                              username: buildStudentUsernameCandidate(
                                prev.fullName,
                                prev.admissionNumber
                              ),
                            }));
                          }}
                          className="text-[11px] font-medium text-[#15803D] hover:underline cursor-pointer"
                        >
                          Use First Name
                        </button>
                      )}
                    </div>
                    <input
                      id="adm-username"
                      type="text"
                      required
                      value={form.username}
                      onChange={(e) => handleUsernameChange(e.target.value)}
                      placeholder="e.g., dilshad"
                      className={`${inputClass} font-mono lowercase bg-white focus:border-[#15803D] focus:ring-[#15803D]/20`}
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="adm-password" className="text-xs font-medium text-slate-700">
                        Initial Password * (small letters)
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoDefaultPassword}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setAutoDefaultPassword(checked);
                            if (checked) {
                              setForm((prev) => ({
                                ...prev,
                                password: buildDefaultStudentPassword(prev.admissionNumber),
                              }));
                            }
                          }}
                          className="rounded border-slate-300 accent-[#15803D]"
                        />
                        <span>Auto: kgn + Admission No.</span>
                      </label>
                    </div>
                    <div className="relative">
                      <input
                        id="adm-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={4}
                        disabled={autoDefaultPassword}
                        value={
                          autoDefaultPassword
                            ? buildDefaultStudentPassword(form.admissionNumber)
                            : form.password
                        }
                        onChange={(e) =>
                          setForm({ ...form, password: e.target.value.toLowerCase() })
                        }
                        placeholder="e.g., kgn160"
                        className={`${inputClass} font-mono lowercase bg-white pr-10 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Student dashboard is created automatically. Students can change this password inside My Profile.
                    </p>
                  </div>
                </div>
              </div>

              {errorMsg && (
                <p
                  role="alert"
                  className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3.5 py-2.5"
                >
                  {errorMsg}
                </p>
              )}

              {/* Actions */}
              <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={resetForm}
                  disabled={saving}
                  className={secondaryBtnClass}
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear Form</span>
                </button>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onNavigate('students')}
                    disabled={saving}
                    className={secondaryBtnClass}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className={`${greenBtnClass} px-6 py-2.5 text-sm cursor-pointer`}
                  >
                    <UserPlus className="w-4 h-4" aria-hidden="true" />
                    <span>{saving ? 'Saving Admission...' : 'Save Student Admission'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
