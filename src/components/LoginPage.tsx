import React, { useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  GraduationCap,
  Lock,
  Mail,
  MapPin,
  ShieldCheck,
  UserCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { AuthUser, RoleCode } from '../types';
import {
  CAMPUS_HERO_URL,
  DEFAULT_CREST_URL,
  DEFAULT_SCHOOL_ADDRESS,
  SchoolLogo,
  greenBtnClass,
  inputClass,
  labelClass,
  primaryBtnClass,
} from './UiPrimitives';

const ROLE_TABS: Array<{
  code: RoleCode;
  slug: 'admin' | 'teacher' | 'student';
  label: string;
  portalTitle: string;
  badge: string;
  hint: string;
  fieldLabel: string;
  placeholder: string;
  inputType: 'email' | 'text';
  autoComplete: string;
  footerNote: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    code: 'SUPER_ADMIN',
    slug: 'admin',
    label: 'Admin',
    portalTitle: 'Admin Gmail Portal',
    badge: 'Authorized Gmail Only',
    hint: 'Strictly limited to the two authorized KGN Academy Admin Gmail accounts.',
    fieldLabel: 'Authorized Admin Gmail',
    placeholder: 'yourname@gmail.com',
    inputType: 'email',
    autoComplete: 'email',
    footerNote: 'Only the registered KGN Academy Admin Gmail accounts can open this portal.',
    icon: ShieldCheck,
  },
  {
    code: 'TEACHER',
    slug: 'teacher',
    label: 'Teacher',
    portalTitle: 'Teacher Portal',
    badge: 'Faculty Login',
    hint: 'Separate faculty portal to view assigned classes, subjects, and enter marks.',
    fieldLabel: 'Teacher Username',
    placeholder: 'Enter teacher username',
    inputType: 'text',
    autoComplete: 'username',
    footerNote: 'Teacher accounts and subject assignments are managed by the Admin.',
    icon: GraduationCap,
  },
  {
    code: 'STUDENT',
    slug: 'student',
    label: 'Student',
    portalTitle: 'Student Portal',
    badge: 'Student Login',
    hint: 'Separate student portal for profile, exam results, and printable report cards.',
    fieldLabel: 'Student Username (Admission ID)',
    placeholder: 'e.g., kgn18',
    inputType: 'text',
    autoComplete: 'username',
    footerNote: 'Use your Admission ID credentials (e.g., kgn18) issued by the school office.',
    icon: UserCircle,
  },
];

function getInitialPortalRole(): RoleCode {
  try {
    const param = new URLSearchParams(window.location.search).get('portal')?.toLowerCase();
    if (param === 'teacher') return 'TEACHER';
    if (param === 'student') return 'STUDENT';
    if (param === 'admin') return 'SUPER_ADMIN';
  } catch {
    // Default safely to Admin portal
  }
  return 'SUPER_ADMIN';
}

export const LoginPage: React.FC = () => {
  const { brand, needsBootstrap, envAdminConfigured, loginWithToken, notify } = useAuth();
  const [selectedRole, setSelectedRole] = useState<RoleCode>(getInitialPortalRole);
  const [heroError, setHeroError] = useState(false);
  const identifierInputRef = useRef<HTMLInputElement | null>(null);

  // Separate form state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // First-run Authorized Admin Gmail activation state
  const [bootFullName, setBootFullName] = useState('');
  const [bootEmail, setBootEmail] = useState('');
  const [bootPassword, setBootPassword] = useState('');
  const [bootConfirm, setBootConfirm] = useState('');

  const schoolAddress = brand.schoolAddress || DEFAULT_SCHOOL_ADDRESS;
  const isDefaultName = !brand.schoolName || brand.schoolName.toUpperCase() === 'BERMA';
  const displaySchoolTitle = isDefaultName ? 'KGN ACADEMY' : brand.schoolName;
  const logoSrc = brand.hasCustomLogo
    ? `/api/media/school-logo?v=${brand.logoVersion}`
    : DEFAULT_CREST_URL;
  const activeTab = ROLE_TABS.find((t) => t.code === selectedRole)!;

  const selectPortalRole = (role: RoleCode, focusInput = false) => {
    if (role !== selectedRole) {
      setSelectedRole(role);
      setIdentifier('');
      setPassword('');
      setShowPassword(false);
      setErrorMsg(null);
      try {
        const nextSlug = ROLE_TABS.find((t) => t.code === role)?.slug || 'admin';
        const url = new URL(window.location.href);
        url.searchParams.set('portal', nextSlug);
        window.history.replaceState({}, '', `${url.pathname}${url.search}`);
      } catch {
        // Ignore history restrictions in sandboxed frames
      }
    } else {
      setErrorMsg(null);
    }
    if (focusInput) {
      requestAnimationFrame(() => {
        identifierInputRef.current?.focus();
      });
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const trimmedEmail = bootEmail.trim().toLowerCase();
    if (!trimmedEmail.endsWith('@gmail.com')) {
      setErrorMsg('Please enter an authorized @gmail.com address.');
      return;
    }
    if (bootPassword !== bootConfirm) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const data = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/bootstrap', {
        method: 'POST',
        body: {
          fullName: bootFullName.trim(),
          email: trimmedEmail,
          password: bootPassword,
        },
        skipAuthRedirect: true,
      });
      loginWithToken(data.token, data.user);
      notify(
        'success',
        'Authorized Admin Gmail activated. You can set the second admin Gmail password in Settings.'
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to activate Admin Gmail account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanId = identifier.trim();

    if (selectedRole === 'SUPER_ADMIN' && !/^[^\s@]+@gmail\.com$/i.test(cleanId)) {
      setErrorMsg('Admin login requires an authorized @gmail.com address.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body:
          selectedRole === 'SUPER_ADMIN'
            ? {
                email: cleanId.toLowerCase(),
                password,
                expectedRole: 'SUPER_ADMIN',
              }
            : {
                username: cleanId,
                password,
                expectedRole: selectedRole,
              },
        skipAuthRedirect: true,
      });
      loginWithToken(data.token, data.user);
      notify('success', `Signed in as ${data.user.fullName}.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const showAdminBootstrap = selectedRole === 'SUPER_ADMIN' && needsBootstrap;

  return (
    <div className="relative min-h-screen flex flex-col justify-between bg-[#071B30] text-slate-900 overflow-x-hidden">
      {/* Full-Page Institutional Background: Campus Photo + Dark-Blue & Green Overlay + Official Logo Watermark */}
      <div
        className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden"
        aria-hidden="true"
      >
        {!heroError ? (
          <img
            src={CAMPUS_HERO_URL}
            alt=""
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center opacity-35"
            onError={() => setHeroError(true)}
          />
        ) : null}

        {/* Deep Official Dark-Blue & Emerald-Green Gradient Veil */}
        <div className="absolute inset-0 bg-gradient-to-br from-[#06182C]/92 via-[#0B2846]/82 to-[#093226]/86" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#051322]/90 via-transparent to-[#06182C]/75" />

        {/* Subtle, Transparent Full-Page Official KGN Academy Logo Watermark (Uncropped & Undistorted) */}
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <img
            src={logoSrc}
            alt=""
            referrerPolicy="no-referrer"
            className="w-[460px] h-[460px] sm:w-[620px] sm:h-[620px] lg:w-[740px] lg:h-[740px] max-w-[92vw] max-h-[84vh] object-contain rounded-full opacity-[0.09] drop-shadow-2xl"
          />
        </div>
      </div>

      {/* Top Official Institutional Header Bar (Dark Blue + Emerald Green Accent Rule) */}
      <header className="relative z-10 border-t-[4px] border-[#16A34A] bg-[#081C32]/95 backdrop-blur-md border-b border-white/12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <SchoolLogo
              hasCustomLogo={brand.hasCustomLogo}
              logoVersion={brand.logoVersion}
              size="md"
              className="border-2 border-[#16A34A]/80 shadow-sm"
            />
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="font-display text-sm sm:text-base font-extrabold tracking-wide text-white truncate">
                  {displaySchoolTitle}
                </span>
                <span className="hidden sm:inline text-xs font-semibold text-emerald-400 whitespace-nowrap">
                  · BERMA
                </span>
              </div>
              <p className="text-[11px] text-slate-300/90 truncate">
                Education: Faith &amp; Excellence · Estd. 2025
              </p>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-3 text-xs text-slate-200/90 shrink-0">
            <span className="whitespace-nowrap">Official School Website</span>
            <span className="text-white/25" aria-hidden="true">
              ·
            </span>
            <span className="whitespace-nowrap text-emerald-300 font-medium">
              Nursery – Class 10
            </span>
            <span className="text-white/25" aria-hidden="true">
              ·
            </span>
            <span className="whitespace-nowrap">Palamu, Jharkhand</span>
          </div>
        </div>
      </header>

      {/* Main Responsive Two-Column Institutional Layout */}
      <main className="relative z-10 flex-1 flex items-center py-8 sm:py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left Institutional Presentation (Desktop) */}
          <section className="hidden lg:flex lg:col-span-7 flex-col justify-center pr-4 space-y-6">
            <div className="space-y-4 max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-400">
                Official Academic &amp; Result Portal · BERMA
              </p>
              <h1 className="font-display text-4xl xl:text-[44px] font-extrabold tracking-tight text-white leading-[1.14] [text-wrap:balance]">
                {displaySchoolTitle}
                <span className="block text-xl xl:text-2xl font-semibold text-slate-200/95 mt-2">
                  A Place for Learning · Faith &amp; Excellence
                </span>
              </h1>
              <p className="text-sm text-slate-200/90 leading-relaxed max-w-xl">
                Official digital management portal of KGN Academy, Berma — with separate access
                portals for authorized Admin Gmail accounts, Teachers, and Students covering
                admissions, records, Half-Yearly, Second &amp; Annual examinations, merit rankings, and
                printable report cards.
              </p>
            </div>

            {/* Clean Framed Real School Campus Preview Window */}
            {!heroError && (
              <div className="max-w-xl rounded-lg overflow-hidden border border-white/20 shadow-2xl bg-[#071728]/80">
                <div className="aspect-[16/7] w-full overflow-hidden">
                  <img
                    src={CAMPUS_HERO_URL}
                    alt="KGN Academy Berma Campus Building"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover object-center"
                  />
                </div>
                <div className="px-4 py-3 bg-[#081C32]/95 border-t border-emerald-500/40 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-slate-100 min-w-0">
                    <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                    <span className="truncate">{schoolAddress}</span>
                  </div>
                  <span className="text-emerald-300 font-medium whitespace-nowrap shrink-0">
                    Estd. 2025
                  </span>
                </div>
              </div>
            )}

            {/* Three Dedicated Portal Launchers */}
            <div className="grid grid-cols-3 gap-3 max-w-xl pt-1">
              {ROLE_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = selectedRole === tab.code;
                return (
                  <button
                    key={tab.code}
                    type="button"
                    onClick={() => selectPortalRole(tab.code, true)}
                    className={`text-left px-3.5 py-3 rounded-md border transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-white/14 border-emerald-400 text-white shadow-sm'
                        : 'bg-[#081C32]/70 border-white/15 text-slate-200/90 hover:bg-white/10 hover:border-white/30'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-emerald-300' : 'text-slate-300'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-semibold truncate">{tab.label} Login</span>
                    </div>
                    <p className="text-[10px] text-slate-300/85 mt-1 truncate">{tab.badge}</p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Right Official White Login Card with Exact Uploaded Logo Above Form */}
          <section className="lg:col-span-5 w-full max-w-md mx-auto lg:ml-auto lg:mr-0">
            <div className="relative bg-white rounded-lg border border-slate-200/90 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.6)] overflow-hidden">
              {/* Subtle Inner Watermark Behind Form Inputs (Very Soft for Crisp Readability) */}
              <div
                className="absolute inset-x-0 bottom-4 flex justify-center pointer-events-none select-none z-0"
                aria-hidden="true"
              >
                <img
                  src={logoSrc}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-56 h-56 object-contain opacity-[0.045]"
                />
              </div>

              {/* Official Dark-Blue Crest & Address Header Above Login Form */}
              <div className="relative z-10 bg-gradient-to-b from-[#0B2239] to-[#0F2E4D] text-white px-6 pt-6 pb-5 text-center border-b-[4px] border-[#16A34A]">
                <div className="flex justify-center">
                  <div className="w-[106px] h-[106px] sm:w-[116px] sm:h-[116px] rounded-full bg-white p-1.5 ring-2 ring-[#22C55E] shadow-xl flex items-center justify-center">
                    <img
                      src={logoSrc}
                      alt="KGN Academy Official Logo"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain rounded-full"
                    />
                  </div>
                </div>
                <h2 className="font-display text-xl sm:text-2xl font-extrabold tracking-wide text-white mt-3.5 leading-tight">
                  {displaySchoolTitle}
                </h2>
                <p className="text-[11px] font-semibold tracking-[0.14em] uppercase text-emerald-300 mt-0.5">
                  BERMA · Education: Faith &amp; Excellence
                </p>
                <p className="mt-2.5 flex items-start justify-center gap-1.5 text-xs text-slate-100/95 leading-snug max-w-xs mx-auto">
                  <MapPin
                    className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{schoolAddress}</span>
                </p>
              </div>

              {/* Form Body — Always Keeps Admin, Teacher, and Student Portals Separate */}
              <div className="relative z-10 p-6 sm:p-7">
                <div className="text-center">
                  <h3 className="font-display text-lg font-bold text-[#0B2239] tracking-tight">
                    {activeTab.portalTitle}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Separate login portals for Admin, Teacher, and Student.
                  </p>
                </div>

                {/* Interactive 3-Role Segmented Portal Switcher */}
                <div
                  className="mt-4 grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md border border-slate-200"
                  role="tablist"
                  aria-label="Select login portal"
                >
                  {ROLE_TABS.map((tab) => {
                    const Icon = tab.icon;
                    const active = selectedRole === tab.code;
                    return (
                      <button
                        key={tab.code}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => selectPortalRole(tab.code)}
                        className={`flex items-center justify-center gap-1.5 px-2 py-2.5 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer min-h-[40px] ${
                          active
                            ? tab.code === 'STUDENT'
                              ? 'bg-[#15803D] text-white shadow-sm'
                              : tab.code === 'TEACHER'
                                ? 'bg-[#123557] text-white shadow-sm'
                                : 'bg-[#0B2239] text-white shadow-sm'
                            : 'text-slate-700 hover:text-[#0B2239] hover:bg-white/70'
                        }`}
                      >
                        <Icon
                          className={`w-3.5 h-3.5 shrink-0 ${
                            active ? 'text-emerald-300' : 'text-slate-500'
                          }`}
                          aria-hidden="true"
                        />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Role Context Strip */}
                <div
                  className={`mt-3 px-3 py-2 rounded-md border text-[11px] leading-relaxed ${
                    selectedRole === 'SUPER_ADMIN'
                      ? 'bg-[#0B2239]/5 border-[#0B2239]/15 text-[#0B2239]'
                      : selectedRole === 'TEACHER'
                        ? 'bg-sky-50/70 border-sky-200/80 text-slate-700'
                        : 'bg-emerald-50/70 border-emerald-200/80 text-emerald-950'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {selectedRole === 'SUPER_ADMIN' ? (
                      <Mail className="w-3.5 h-3.5 text-[#15803D] shrink-0 mt-0.5" aria-hidden="true" />
                    ) : selectedRole === 'TEACHER' ? (
                      <GraduationCap className="w-3.5 h-3.5 text-[#123557] shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <UserCircle className="w-3.5 h-3.5 text-[#15803D] shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <span>{activeTab.hint}</span>
                  </div>
                </div>

                {showAdminBootstrap ? (
                  <form onSubmit={handleBootstrap} className="mt-4 space-y-3.5">
                    <p className="text-[11px] font-medium text-[#15803D]">
                      First-time activation: Enter one of the authorized Admin Gmail addresses and
                      choose a password (min 8 characters).
                    </p>
                    <div>
                      <label htmlFor="boot-email" className={labelClass}>
                        Authorized Admin Gmail
                      </label>
                      <input
                        ref={identifierInputRef}
                        id="boot-email"
                        type="email"
                        required
                        value={bootEmail}
                        onChange={(e) => setBootEmail(e.target.value)}
                        placeholder="yourname@gmail.com"
                        autoComplete="email"
                        className={`${inputClass} py-2.5 bg-white/95 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                      />
                    </div>
                    <div>
                      <label htmlFor="boot-name" className={labelClass}>
                        Administrator Full Name
                      </label>
                      <input
                        id="boot-name"
                        type="text"
                        required
                        value={bootFullName}
                        onChange={(e) => setBootFullName(e.target.value)}
                        placeholder="e.g., Principal or School Administrator"
                        className={`${inputClass} py-2.5 bg-white/95`}
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="boot-pass" className="text-xs font-medium text-slate-700">
                          Create Password (min 8 characters)
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="text-[11px] font-medium text-[#15803D] hover:text-[#166534] cursor-pointer"
                        >
                          {showPassword ? 'Hide' : 'Show'}
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          id="boot-pass"
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={8}
                          value={bootPassword}
                          onChange={(e) => setBootPassword(e.target.value)}
                          autoComplete="new-password"
                          placeholder="Minimum 8 characters"
                          className={`${inputClass} py-2.5 pr-10 bg-white/95`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="boot-confirm" className={labelClass}>
                        Confirm Password
                      </label>
                      <input
                        id="boot-confirm"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={bootConfirm}
                        onChange={(e) => setBootConfirm(e.target.value)}
                        autoComplete="new-password"
                        placeholder="Re-enter password"
                        className={`${inputClass} py-2.5 bg-white/95`}
                      />
                    </div>

                    {errorMsg && (
                      <p
                        role="alert"
                        className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2"
                      >
                        {errorMsg}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className={`${greenBtnClass} w-full py-2.5 text-sm min-h-[44px] shadow-sm cursor-pointer`}
                    >
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <span>{submitting ? 'Activating...' : 'Activate Authorized Admin Gmail'}</span>
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleLogin} className="mt-4 space-y-4">
                    <div>
                      <label htmlFor="login-identifier" className={labelClass}>
                        {activeTab.fieldLabel}
                      </label>
                      <input
                        ref={identifierInputRef}
                        id="login-identifier"
                        type={activeTab.inputType}
                        required
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        autoComplete={activeTab.autoComplete}
                        placeholder={activeTab.placeholder}
                        className={`${inputClass} py-2.5 bg-white/95 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="login-pass" className="text-xs font-medium text-slate-700">
                          Password
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="text-[11px] font-medium text-[#15803D] hover:text-[#166534] transition-colors cursor-pointer"
                        >
                          {showPassword ? 'Hide password' : 'Show password'}
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          id="login-pass"
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          autoComplete="current-password"
                          placeholder="Enter your password"
                          className={`${inputClass} py-2.5 pr-10 bg-white/95 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {errorMsg && (
                      <p
                        role="alert"
                        className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2"
                      >
                        {errorMsg}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className={`${
                        selectedRole === 'TEACHER' ? primaryBtnClass : greenBtnClass
                      } w-full py-2.5 text-sm min-h-[44px] shadow-sm cursor-pointer`}
                    >
                      <Lock className="w-3.5 h-3.5 opacity-90" aria-hidden="true" />
                      <span>
                        {submitting ? 'Signing in...' : `Login to ${activeTab.portalTitle}`}
                      </span>
                    </button>
                  </form>
                )}

                <div className="mt-5 pt-4 border-t border-slate-200/80 text-[11px] text-slate-500 text-center">
                  {selectedRole === 'SUPER_ADMIN' && envAdminConfigured ? (
                    <p>Primary Admin Gmail access is also protected by server secrets.</p>
                  ) : (
                    <p>{activeTab.footerNote}</p>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Official Bottom Institutional Footer Bar */}
      <footer className="relative z-10 bg-[#061628]/95 backdrop-blur-sm border-t border-emerald-500/30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-300/90 text-center sm:text-left">
          <span>
            © {new Date().getFullYear()} {displaySchoolTitle} · BERMA · All Rights Reserved
          </span>
          <span className="text-slate-300/80">{schoolAddress}</span>
        </div>
      </footer>
    </div>
  );
};
