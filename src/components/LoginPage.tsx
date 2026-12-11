import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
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

function getInitialPortalRole(fallback?: RoleCode): RoleCode {
  if (fallback) return fallback;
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

interface LoginPageProps {
  initialRole?: RoleCode;
  onBackHome?: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ initialRole, onBackHome }) => {
  const { brand, needsBootstrap, envAdminConfigured, supabaseConfigured, loginWithToken, notify } =
    useAuth();
  const [selectedRole, setSelectedRole] = useState<RoleCode>(() =>
    getInitialPortalRole(initialRole)
  );
  const identifierInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialRole) {
      setSelectedRole(initialRole);
      setErrorMsg(null);
    }
  }, [initialRole]);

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
  const displaySchoolTitle = isDefaultName ? 'KGN Academy' : brand.schoolName;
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
    <div className="relative min-h-screen bg-[#FAFAFA] text-slate-900 flex flex-col justify-between p-4 sm:p-8 overflow-x-hidden">
      {/* Subtle Full-Page Transparent School Logo Watermark */}
      <div
        className="fixed inset-0 z-0 pointer-events-none select-none flex items-center justify-center p-6"
        aria-hidden="true"
      >
        <img
          src={logoSrc}
          alt=""
          referrerPolicy="no-referrer"
          className="w-[420px] h-[420px] sm:w-[560px] sm:h-[560px] max-w-[90vw] max-h-[82vh] object-contain rounded-full opacity-[0.04]"
        />
      </div>

      {/* Top Institutional Bar (Matching Reference Login Page Layout) */}
      <header className="relative z-10 flex items-center justify-between gap-4 max-w-5xl w-full mx-auto">
        <div className="flex items-center gap-3 min-w-0">
          <SchoolLogo
            hasCustomLogo={brand.hasCustomLogo}
            logoVersion={brand.logoVersion}
            size="md"
            className="border-[#15803D]/50 shadow-xs"
          />
          <div className="min-w-0">
            <div className="font-display text-sm sm:text-base font-bold text-[#0B2239] truncate">
              {displaySchoolTitle} · BERMA
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 truncate">{schoolAddress}</div>
          </div>
        </div>

        {onBackHome && (
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-[#0B2239] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Home</span>
          </button>
        )}
      </header>

      {/* Centered Portal Authentication Card */}
      <main className="relative z-10 w-full max-w-md mx-auto my-8">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-[#0B2239] via-[#123557] to-[#16A34A]" />

          <div className="p-6 sm:p-8">
            {/* School Crest Above Portal Title */}
            <div className="text-center mb-5">
              <div className="flex justify-center mb-3">
                <div className="w-20 h-20 rounded-full bg-white p-1 ring-2 ring-[#15803D]/35 shadow-sm flex items-center justify-center">
                  <img
                    src={logoSrc}
                    alt="KGN Academy Official Logo"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain rounded-full"
                  />
                </div>
              </div>
              <h1 className="font-display text-xl font-bold text-[#0B2239] tracking-tight">
                {displaySchoolTitle} Management Portal
              </h1>
              <p className="text-xs font-medium text-[#15803D] mt-0.5">
                {activeTab.portalTitle} · Education: Faith &amp; Excellence
              </p>
            </div>

            {/* Interactive 3-Role Segmented Switcher (Strictly Separated Portals) */}
            <div
              className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200/80 mb-4"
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
                    onClick={() => selectPortalRole(tab.code, true)}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer min-h-[38px] ${
                      active
                        ? tab.code === 'STUDENT'
                          ? 'bg-[#15803D] text-white shadow-xs'
                          : tab.code === 'TEACHER'
                            ? 'bg-[#123557] text-white shadow-xs'
                            : 'bg-[#0B2239] text-white shadow-xs'
                        : 'text-slate-600 hover:text-[#0B2239] hover:bg-white/70'
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? 'text-emerald-300' : 'text-slate-400'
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
              className={`mb-4 px-3 py-2 rounded-lg border text-[11px] leading-relaxed ${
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
                  <GraduationCap
                    className="w-3.5 h-3.5 text-[#123557] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : (
                  <UserCircle
                    className="w-3.5 h-3.5 text-[#15803D] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                )}
                <span>{activeTab.hint}</span>
              </div>
            </div>

            {!supabaseConfigured && (
              <div
                role="status"
                className="mb-4 px-3.5 py-2.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 text-[11px] leading-relaxed flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <span className="font-semibold">Supabase Connection Required:</span> Add{' '}
                  <code className="font-mono bg-amber-100 px-1 rounded">SUPABASE_URL</code> and{' '}
                  <code className="font-mono bg-amber-100 px-1 rounded">
                    SUPABASE_SERVICE_ROLE_KEY
                  </code>{' '}
                  in your environment variables and run{' '}
                  <code className="font-mono bg-amber-100 px-1 rounded">supabase/schema.sql</code> in
                  Supabase SQL Editor.
                </div>
              </div>
            )}

            {showAdminBootstrap ? (
              <form onSubmit={handleBootstrap} className="space-y-3.5">
                <p className="text-[11px] font-medium text-[#15803D]">
                  First-time activation: Enter one of the authorized Admin Gmail addresses and choose
                  a password (min 8 characters).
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
                    className={`${inputClass} py-2.5 focus:border-[#15803D] focus:ring-[#15803D]/20`}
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
                    className={`${inputClass} py-2.5`}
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
                      className={`${inputClass} py-2.5 pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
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
                    className={`${inputClass} py-2.5`}
                  />
                </div>

                {errorMsg && (
                  <p
                    role="alert"
                    className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 font-medium"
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
              <form onSubmit={handleLogin} className="space-y-4">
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
                    className={`${inputClass} py-2.5 focus:border-[#15803D] focus:ring-[#15803D]/20`}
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
                      className={`${inputClass} py-2.5 pr-10 focus:border-[#15803D] focus:ring-[#15803D]/20`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {errorMsg && (
                  <p
                    role="alert"
                    className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 font-medium"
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
                  <span>{submitting ? 'Signing in...' : `Sign In to ${activeTab.portalTitle}`}</span>
                </button>
              </form>
            )}

            <div className="mt-6 pt-4 border-t border-slate-100 text-center space-y-2">
              <p className="text-[11px] text-slate-500">
                {selectedRole === 'SUPER_ADMIN' && envAdminConfigured
                  ? 'Primary Admin Gmail access is also protected by server secrets.'
                  : activeTab.footerNote}
              </p>
              <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
                <MapPin className="w-3 h-3 text-[#15803D] shrink-0" aria-hidden="true" />
                <span>{schoolAddress}</span>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Quiet Institutional Footer */}
      <footer className="relative z-10 max-w-5xl w-full mx-auto text-center text-[11px] text-slate-500 py-2">
        © {new Date().getFullYear()} {displaySchoolTitle} · BERMA · All Rights Reserved
      </footer>
    </div>
  );
};
