import React, { useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  FileSpreadsheet,
  GraduationCap,
  Layers,
  Lock,
  LogIn,
  MapPin,
  Menu,
  ShieldCheck,
  TrendingUp,
  UserCircle,
  Users,
  X,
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

interface HomePageProps {
  onOpenLogin: (role?: RoleCode) => void;
}

const ACADEMIC_STAGES = [
  {
    code: '01',
    stage: 'Early Foundation',
    classes: 'Nursery · LKG · UKG',
    accent: 'from-[#0B2239] to-[#15803D]',
    subjects: 'English, English + Rhymes, Maths, Maths Table, Hindi, Basic Knowledge, General Knowledge',
    summary:
      'Foundational literacy, numeracy, oral recitation, and structured early learning prepared for young learners.',
    icon: BookOpen,
  },
  {
    code: '02',
    stage: 'Primary Wing',
    classes: 'Class 1 · Class 2 · Class 3',
    accent: 'from-[#123557] to-[#16A34A]',
    subjects: 'English, Spoken English + Grammar, Maths, Hindi, EVS, General Knowledge, Computer, Urdu',
    summary:
      'Balanced bilingual and core-subject curriculum combining language fluency, mathematics, environmental studies, and computer literacy.',
    icon: Layers,
  },
  {
    code: '03',
    stage: 'Upper Primary',
    classes: 'Class 4 · Class 5',
    accent: 'from-[#15803D] to-[#0B2239]',
    subjects: 'English, Spoken English + Grammar, Maths, Hindi, EVS, General Knowledge, Computer, Urdu',
    summary:
      'Comprehensive primary mastery across science concepts, grammar, computation, general knowledge, and term examinations.',
    icon: GraduationCap,
  },
  {
    code: '04',
    stage: 'Secondary Wing',
    classes: 'Class 6 – Class 10',
    accent: 'from-[#0B2239] to-[#1A4873]',
    subjects: 'English, Hindi, Mathematics, Science, Social Science, Computer & Core Electives',
    summary:
      'Subject-wise academic progression with Half-Yearly, Second, and Annual examinations, merit ranking, and official transcripts.',
    icon: Award,
  },
];

const SCHOOL_FEATURES = [
  {
    title: 'Three-Term Examination System',
    description:
      'Structured Half-Yearly Exam, Second Exam, and Annual Exam evaluations with transparent subject-wise marks and pass status.',
    icon: ClipboardCheck,
  },
  {
    title: 'Role-Separated Digital Portals',
    description:
      'Dedicated, isolated sign-in portals for authorized Admin Gmail accounts, Teachers, and Students.',
    icon: ShieldCheck,
  },
  {
    title: 'Official A4 Report Cards',
    description:
      'Printable official A4 marksheets with overall grades, percentage calculation, class rank, and Principal’s signature.',
    icon: FileSpreadsheet,
  },
  {
    title: 'Subject-Wise Merit Rankings',
    description:
      'Automated class position and merit calculation across examinations to recognize top student achievement.',
    icon: Award,
  },
  {
    title: 'Complete Academic Records',
    description:
      'Persistent admission records, guardian details, and teacher-wise subject allocation across Nursery to Class 10.',
    icon: Users,
  },
  {
    title: 'Year-to-Year Session Progression',
    description:
      'Seamless annual session management and student class promotions preserving complete historical report cards.',
    icon: TrendingUp,
  },
];

export const HomePage: React.FC<HomePageProps> = ({ onOpenLogin }) => {
  const { brand, loginWithToken, notify } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [heroError, setHeroError] = useState(false);

  // Inline Student Result Portal form state
  const [studentIdInput, setStudentIdInput] = useState('');
  const [studentPassword, setStudentPassword] = useState('');
  const [showStudentPassword, setShowStudentPassword] = useState(false);
  const [checkingResult, setCheckingResult] = useState(false);
  const [resultError, setResultError] = useState<string | null>(null);

  const schoolAddress = brand.schoolAddress || DEFAULT_SCHOOL_ADDRESS;
  const isDefaultName = !brand.schoolName || brand.schoolName.toUpperCase() === 'BERMA';
  const displaySchoolTitle = isDefaultName ? 'KGN Academy' : brand.schoolName;
  const currentSession = brand.currentSessionName || '2026-2027';
  const logoSrc = brand.hasCustomLogo
    ? `/api/media/school-logo?v=${brand.logoVersion}`
    : DEFAULT_CREST_URL;

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleStudentResultLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setResultError(null);
    const cleanUsername = studentIdInput.trim();
    if (!cleanUsername) {
      setResultError('Please enter your Student Admission ID or username.');
      return;
    }

    setCheckingResult(true);
    try {
      const data = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: {
          username: cleanUsername,
          password: studentPassword,
          expectedRole: 'STUDENT',
        },
        skipAuthRedirect: true,
      });
      loginWithToken(data.token, data.user);
      notify('success', `Welcome, ${data.user.fullName}. Opening your student portal.`);
    } catch (err: unknown) {
      setResultError(
        err instanceof Error ? err.message : 'Unable to sign in. Please verify your credentials.'
      );
    } finally {
      setCheckingResult(false);
    }
  };

  return (
    <div id="top" className="min-h-screen bg-[#FAFAFA] text-slate-900 flex flex-col">
      {/* Sticky Official Top Bar (Strict 3-Zone Contract: Brand | Nav Links | Actions) */}
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-slate-200/90 shadow-xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          {/* Zone 1: Clean Brand Lockup */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              scrollToSection('top');
            }}
            className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 lg:flex-initial"
          >
            <SchoolLogo
              hasCustomLogo={brand.hasCustomLogo}
              logoVersion={brand.logoVersion}
              size="sm"
              className="border-[#15803D]/50"
            />
            <span className="font-display text-sm sm:text-lg font-extrabold tracking-tight text-[#0B2239] truncate">
              {displaySchoolTitle}
            </span>
          </a>

          {/* Zone 2: Clean Single-Line Section Links */}
          <nav
            className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-600"
            aria-label="Primary navigation"
          >
            <a
              href="#about"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('about');
              }}
              className="hover:text-[#15803D] transition-colors whitespace-nowrap shrink-0"
            >
              About
            </a>
            <a
              href="#classes"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('classes');
              }}
              className="hover:text-[#15803D] transition-colors whitespace-nowrap shrink-0"
            >
              Classes
            </a>
            <a
              href="#features"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('features');
              }}
              className="hover:text-[#15803D] transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#portals"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('portals');
              }}
              className="hover:text-[#15803D] transition-colors whitespace-nowrap shrink-0"
            >
              Portals
            </a>
            <a
              href="#contact"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('contact');
              }}
              className="hover:text-[#15803D] transition-colors whitespace-nowrap shrink-0"
            >
              Contact
            </a>
          </nav>

          {/* Zone 3: Check Result + Portal Login CTA */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => scrollToSection('check-result')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-200 bg-white text-xs font-semibold text-[#0B2239] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Award className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
              <span>Check Result</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenLogin('SUPER_ADMIN')}
              className={`${greenBtnClass} px-3 sm:px-4 py-2 text-xs shadow-sm cursor-pointer`}
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Portal Login</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden min-w-[44px] min-h-[44px] rounded-md border border-slate-200 bg-white text-[#0B2239] flex items-center justify-center cursor-pointer"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2 pb-2.5 border-b border-slate-100">
              {[
                { id: 'about', label: 'About' },
                { id: 'classes', label: 'Classes' },
                { id: 'features', label: 'Features' },
                { id: 'portals', label: 'Portals' },
                { id: 'check-result', label: 'Results' },
                { id: 'contact', label: 'Contact' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className="py-2 min-h-[40px] text-left font-medium text-slate-700 hover:text-[#15803D]"
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenLogin('SUPER_ADMIN');
                }}
                className="py-2.5 min-h-[42px] px-2 rounded-md border border-slate-200 font-semibold text-[#0B2239] text-center"
              >
                Admin
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenLogin('TEACHER');
                }}
                className="py-2.5 min-h-[42px] px-2 rounded-md border border-slate-200 font-semibold text-[#0B2239] text-center"
              >
                Teacher
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenLogin('STUDENT');
                }}
                className="py-2.5 min-h-[42px] px-2 rounded-md bg-[#15803D] text-white font-semibold text-center"
              >
                Student
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Full-Bleed Institutional Hero Banner (Modeled on Reference Landing Architecture) */}
      <section className="relative overflow-hidden min-h-[420px] sm:min-h-[580px] md:min-h-[650px] flex items-end bg-[#071629]">
        {!heroError && (
          <img
            src={CAMPUS_HERO_URL}
            alt="KGN Academy Berma Campus Building"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover object-center"
            onError={() => setHeroError(true)}
          />
        )}
        {/* Atmospheric Dark-Navy & Green Gradient Veil for High-Contrast Foreground Typography */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#06182C]/35 via-[#071B30]/65 to-[#061526]/95" />

        {/* Subtle Watermark Crest Behind Hero Headline */}
        <div
          className="absolute inset-0 flex items-start justify-center pt-8 sm:pt-10 pointer-events-none select-none opacity-[0.09]"
          aria-hidden="true"
        >
          <img
            src={logoSrc}
            alt=""
            referrerPolicy="no-referrer"
            className="w-48 h-48 sm:w-80 sm:h-80 object-contain rounded-full"
          />
        </div>

        <div className="relative z-10 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-20 sm:pt-40 md:pt-48 pb-12 sm:pb-16 md:pb-20 text-center">
          <p className="text-[11px] sm:text-sm font-semibold tracking-[0.16em] sm:tracking-[0.22em] text-emerald-300 uppercase drop-shadow mb-2.5 sm:mb-3">
            Academic Session {currentSession} · BERMA
          </p>
          <h1
            className="font-display font-extrabold text-white leading-[1.08] tracking-tight [text-wrap:balance] drop-shadow-[0_4px_18px_rgba(0,0,0,0.6)]"
            style={{ fontSize: 'clamp(1.9rem, 6vw, 4.15rem)' }}
          >
            {isDefaultName ? 'KGN ACADEMY' : brand.schoolName}
            <span className="block text-emerald-400 mt-1">BERMA BABHANDIH</span>
          </h1>
          <p className="mt-2.5 sm:mt-3 text-[11px] sm:text-sm font-semibold text-white/90 tracking-[0.14em] sm:tracking-[0.22em] uppercase drop-shadow">
            Raza Nagar · Babhandih · Jharkhand 822110
          </p>

          <div className="mt-3.5 sm:mt-4 flex flex-wrap items-center justify-center gap-2 sm:gap-3.5 text-white/90 text-xs sm:text-sm md:text-base font-medium drop-shadow">
            <span>Education</span>
            <span className="text-emerald-400" aria-hidden="true">
              •
            </span>
            <span>Faith</span>
            <span className="text-emerald-400" aria-hidden="true">
              •
            </span>
            <span>Excellence</span>
            <span className="text-emerald-400" aria-hidden="true">
              •
            </span>
            <span>Discipline</span>
          </div>

          <div className="mt-6 sm:mt-8 flex flex-wrap items-center justify-center gap-2.5 sm:gap-4">
            <button
              type="button"
              onClick={() => onOpenLogin('SUPER_ADMIN')}
              className="inline-flex items-center justify-center gap-2 px-5 sm:px-6 py-2.5 sm:py-3 min-h-[44px] rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-xs sm:text-sm font-semibold shadow-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Portal Login</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('check-result')}
              className="px-5 sm:px-6 py-2.5 sm:py-3 min-h-[44px] rounded-lg bg-white text-[#0B2239] hover:bg-slate-100 text-xs sm:text-sm font-semibold shadow-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Check Result
            </button>
            <button
              type="button"
              onClick={() => onOpenLogin('TEACHER')}
              className="px-4 sm:px-5 py-2.5 sm:py-3 min-h-[44px] rounded-lg bg-[#0B2239]/85 hover:bg-[#123557] text-white border border-white/25 text-xs sm:text-sm font-semibold shadow-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Teacher Login
            </button>
          </div>
        </div>

        {/* Smooth Bottom Fade into Main Canvas */}
        <div className="pointer-events-none absolute bottom-0 inset-x-0 h-16 bg-gradient-to-t from-[#FAFAFA] via-[#FAFAFA]/70 to-transparent" />
      </section>

      {/* Online Result Portal Section (Right Below Hero, Matching Reference Flow) */}
      <section
        id="check-result"
        className="py-10 sm:py-12 md:py-16 bg-slate-100/80 border-b border-slate-200/80"
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-5 sm:space-y-6">
          <div className="text-center max-w-2xl mx-auto">
            <p className="text-xs font-semibold tracking-widest text-[#15803D] uppercase mb-1.5">
              Online Result Portal
            </p>
            <h2 className="font-display text-2xl md:text-3xl font-bold text-[#0B2239] tracking-tight">
              Check, Print &amp; Download Your Result
            </h2>
            <p className="mt-2 text-xs sm:text-sm text-slate-600">
              Students can sign in directly below using their lowercase first-name username (e.g.,{' '}
              <span className="font-mono font-semibold text-[#0B2239]">dilshad</span>) and password
              (<span className="font-mono font-semibold text-[#0B2239]">kgn + Admission No.</span>,
              e.g., <span className="font-mono font-semibold text-[#0B2239]">kgn160</span>) to open
              their dashboard, results, and printable report cards.
            </p>
          </div>

          <form
            onSubmit={handleStudentResultLogin}
            className="max-w-xl mx-auto bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-8 space-y-4"
          >
            <div className="text-center space-y-1">
              <div className="flex justify-center mb-2">
                <SchoolLogo
                  hasCustomLogo={brand.hasCustomLogo}
                  logoVersion={brand.logoVersion}
                  size="md"
                  className="border-[#15803D]/40 shadow-xs"
                />
              </div>
              <h3 className="font-display text-lg font-bold text-[#0B2239]">
                Student Result Sign In
              </h3>
              <p className="text-xs text-slate-500">
                Enter your Student Username and password to open your dashboard &amp; marksheet.
              </p>
            </div>

            {resultError && (
              <p
                role="alert"
                className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 font-medium"
              >
                {resultError}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="home-student-id" className={labelClass}>
                  Student Username *
                </label>
                <input
                  id="home-student-id"
                  type="text"
                  required
                  value={studentIdInput}
                  onChange={(e) => setStudentIdInput(e.target.value)}
                  placeholder="e.g., dilshad"
                  autoComplete="username"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="home-student-pass" className={labelClass}>
                  Password *
                </label>
                <div className="relative">
                  <input
                    id="home-student-pass"
                    type={showStudentPassword ? 'text' : 'password'}
                    required
                    value={studentPassword}
                    onChange={(e) => setStudentPassword(e.target.value)}
                    placeholder="Enter password"
                    autoComplete="current-password"
                    className={`${inputClass} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowStudentPassword((v) => !v)}
                    aria-label={showStudentPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {showStudentPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
              <button
                type="submit"
                disabled={checkingResult}
                className={`${greenBtnClass} flex-1 py-2.5 text-sm cursor-pointer`}
              >
                <Lock className="w-4 h-4" aria-hidden="true" />
                <span>{checkingResult ? 'Opening Student Portal...' : 'View Student Result'}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenLogin('STUDENT')}
                className="px-4 py-2.5 rounded-md border border-slate-200 bg-white text-xs font-semibold text-[#0B2239] hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                Full Login Page
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* About Us Section */}
      <section id="about" className="py-12 sm:py-16 md:py-24">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="max-w-3xl mx-auto text-center">
            <p className="text-xs font-semibold tracking-widest text-[#15803D] uppercase mb-2">
              About Us
            </p>
            <h2 className="font-display text-2xl sm:text-3xl md:text-4xl font-bold text-[#0B2239] tracking-tight">
              Education: Faith &amp; Excellence
            </h2>
            <p className="mt-4 sm:mt-5 text-slate-600 leading-relaxed text-sm sm:text-lg">
              {displaySchoolTitle}, located in{' '}
              <span className="font-semibold text-[#0B2239]">{schoolAddress}</span>, is committed to
              building strong academic foundations alongside moral character. From Nursery to Class
              10, our faculty delivers structured instruction, regular term evaluations, and
              transparent academic progress for every student.
            </p>
            <div className="mt-6 inline-flex flex-col sm:flex-row items-center gap-1.5 sm:gap-3 px-4 sm:px-5 py-3 rounded-xl bg-white border border-slate-200 shadow-xs text-sm">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#15803D]">
                Institution
              </span>
              <span className="hidden sm:inline text-slate-300">·</span>
              <span className="font-bold text-[#0B2239]">{displaySchoolTitle} (BERMA)</span>
              <span className="text-xs text-slate-500">Estd. 2025 · Palamu, Jharkhand</span>
            </div>
          </div>

          <div className="mt-8 sm:mt-12 grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-6 max-w-4xl mx-auto">
            {[
              {
                label: 'Active Students',
                value: brand.studentCount ? `${brand.studentCount}+` : '212+',
                icon: Users,
              },
              {
                label: 'Academic Classes',
                value: 'Nursery – 10',
                icon: GraduationCap,
              },
              {
                label: 'Exam Terms',
                value: '3 Yearly Exams',
                icon: Award,
              },
              {
                label: 'Current Session',
                value: currentSession,
                icon: CalendarDays,
              },
            ].map((stat) => {
              const Icon = stat.icon;
              return (
                <div
                  key={stat.label}
                  className="text-center p-4 sm:p-5 rounded-xl bg-white border border-slate-200 shadow-xs"
                >
                  <Icon className="w-6 h-6 text-[#15803D] mx-auto mb-2" aria-hidden="true" />
                  <div className="font-display font-bold text-[#0B2239] text-sm sm:text-base tabular-nums">
                    {stat.value}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">{stat.label}</div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Academic Programs / Classes Section (Strictly No Timetables or Class Timings) */}
      <section
        id="classes"
        className="py-12 sm:py-16 md:py-24 bg-slate-100/80 border-y border-slate-200/80"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-8 sm:mb-12">
            <p className="text-xs font-semibold tracking-widest text-[#15803D] uppercase mb-2">
              Our Classes
            </p>
            <h2 className="font-display text-2xl sm:text-3xl md:text-4xl font-bold text-[#0B2239] tracking-tight">
              Academic Programs &amp; Subjects
            </h2>
            <p className="mt-2.5 text-sm text-slate-600 max-w-2xl mx-auto">
              Structured subject instruction across every stage with dedicated faculty assignments
              and Half-Yearly, Second, and Annual examinations.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {ACADEMIC_STAGES.map((stage) => {
              const Icon = stage.icon;
              return (
                <div
                  key={stage.code}
                  className="bg-white rounded-xl border border-slate-200 shadow-xs hover:shadow-md transition-shadow overflow-hidden flex flex-col justify-between"
                >
                  <div>
                    <div className={`h-1.5 bg-gradient-to-r ${stage.accent}`} />
                    <div className="p-5">
                      <div className="flex items-center justify-between mb-4">
                        <div className="w-11 h-11 rounded-xl bg-[#0B2239] flex items-center justify-center">
                          <Icon className="w-5 h-5 text-emerald-300" aria-hidden="true" />
                        </div>
                        <span className="font-mono text-xs font-semibold text-slate-400">
                          {stage.code}
                        </span>
                      </div>
                      <h3 className="font-display font-bold text-[#0B2239] text-lg">
                        {stage.stage}
                      </h3>
                      <p className="text-xs font-semibold text-[#15803D] mt-0.5">{stage.classes}</p>
                      <p className="mt-2.5 text-xs text-slate-600 leading-relaxed">
                        {stage.summary}
                      </p>
                    </div>
                  </div>
                  <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/60 text-[11px] text-slate-600 leading-relaxed">
                    <span className="font-semibold text-[#0B2239]">Subjects: </span>
                    {stage.subjects}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Education Features Section */}
      <section id="features" className="py-12 sm:py-16 md:py-24">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-8 sm:mb-12">
            <p className="text-xs font-semibold tracking-widest text-[#15803D] uppercase mb-2">
              Why Choose KGN Academy
            </p>
            <h2 className="font-display text-2xl sm:text-3xl md:text-4xl font-bold text-[#0B2239] tracking-tight">
              Portal &amp; Academic Capabilities
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {SCHOOL_FEATURES.map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="flex gap-3.5 sm:gap-4 p-4 sm:p-5 rounded-xl bg-white border border-slate-200 shadow-xs hover:border-[#15803D]/50 transition-colors"
                >
                  <div className="w-11 h-11 rounded-xl bg-[#0B2239]/6 text-[#15803D] flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="font-display font-bold text-[#0B2239] text-sm">{feat.title}</h3>
                    <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                      {feat.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Separate Role Portals Section */}
      <section
        id="portals"
        className="py-12 sm:py-16 md:py-20 bg-slate-100/80 border-y border-slate-200/80"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-8 sm:mb-10">
            <p className="text-xs font-semibold tracking-widest text-[#15803D] uppercase mb-2">
              Dedicated Access
            </p>
            <h2 className="font-display text-2xl sm:text-3xl md:text-4xl font-bold text-[#0B2239] tracking-tight">
              Separate Login Portals
            </h2>
            <p className="mt-2 text-sm text-slate-600 max-w-xl mx-auto">
              Select your designated portal below to sign in securely.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
            <div className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 shadow-xs flex flex-col justify-between">
              <div>
                <div className="w-11 h-11 rounded-xl bg-[#0B2239] text-emerald-300 flex items-center justify-center mb-4">
                  <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                </div>
                <h3 className="font-display text-lg font-bold text-[#0B2239]">
                  Admin Gmail Portal
                </h3>
                <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                  Strictly limited to authorized KGN Academy Admin Gmail accounts for admissions,
                  session control, teacher subject mapping, approvals, and report cards.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenLogin('SUPER_ADMIN')}
                className={`${primaryBtnClass} w-full mt-5 py-2.5 min-h-[42px] text-xs cursor-pointer`}
              >
                <span>Open Admin Login</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 shadow-xs flex flex-col justify-between">
              <div>
                <div className="w-11 h-11 rounded-xl bg-[#123557] text-emerald-300 flex items-center justify-center mb-4">
                  <GraduationCap className="w-5 h-5" aria-hidden="true" />
                </div>
                <h3 className="font-display text-lg font-bold text-[#0B2239]">
                  Teacher Faculty Portal
                </h3>
                <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                  Faculty workspace to view assigned classes and subjects and upload Half-Yearly,
                  Second, and Annual exam marks with flexible total marks.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenLogin('TEACHER')}
                className={`${primaryBtnClass} w-full mt-5 py-2.5 min-h-[42px] text-xs cursor-pointer`}
              >
                <span>Open Teacher Login</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 shadow-xs flex flex-col justify-between">
              <div>
                <div className="w-11 h-11 rounded-xl bg-[#15803D] text-white flex items-center justify-center mb-4">
                  <UserCircle className="w-5 h-5" aria-hidden="true" />
                </div>
                <h3 className="font-display text-lg font-bold text-[#0B2239]">
                  Student Result Portal
                </h3>
                <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                  Student portal to review academic profile, published examination marks, rank, and
                  download or print official A4 report cards.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenLogin('STUDENT')}
                className={`${greenBtnClass} w-full mt-5 py-2.5 min-h-[42px] text-xs cursor-pointer`}
              >
                <span>Open Student Login</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Contact & Campus Section */}
      <section id="contact" className="py-12 sm:py-16 md:py-24">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 text-center">
          <p className="text-xs font-semibold tracking-widest text-[#15803D] uppercase mb-2">
            School Office
          </p>
          <h2 className="font-display text-2xl sm:text-3xl md:text-4xl font-bold text-[#0B2239] tracking-tight">
            Campus &amp; Portal Information
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Visit the KGN Academy school office for new student admissions, portal credentials, or
            official academic records.
          </p>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-4 text-left">
            <div className="flex items-start gap-3.5 p-5 rounded-xl bg-white border border-slate-200 shadow-xs">
              <div className="w-11 h-11 rounded-xl bg-[#0B2239]/6 text-[#15803D] flex items-center justify-center shrink-0">
                <MapPin className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#15803D]">
                  School Address
                </p>
                <p className="text-sm font-bold text-[#0B2239] mt-0.5">{displaySchoolTitle}</p>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{schoolAddress}</p>
              </div>
            </div>

            <div className="flex items-start gap-3.5 p-5 rounded-xl bg-white border border-slate-200 shadow-xs">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 text-[#15803D] flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#15803D]">
                  Examination &amp; Session
                </p>
                <p className="text-sm font-bold text-[#0B2239] mt-0.5">
                  Session {currentSession}
                </p>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Half-Yearly Exam · Second Exam · Annual Exam · Nursery to Class 10
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Official Institutional Dark-Blue Footer */}
      <footer className="bg-gradient-to-br from-[#071629] to-[#0B2239] border-t-[4px] border-[#16A34A] py-10 text-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 text-center space-y-2.5">
          <div className="flex items-center justify-center gap-2.5 mb-2">
            <SchoolLogo
              hasCustomLogo={brand.hasCustomLogo}
              logoVersion={brand.logoVersion}
              size="sm"
              className="border-emerald-400/70"
            />
            <span className="font-display font-bold text-white text-base">
              {displaySchoolTitle} · BERMA
            </span>
          </div>
          <p className="text-xs text-emerald-300 font-medium">
            Education: Faith &amp; Excellence · Estd. 2025
          </p>
          <p className="text-xs text-slate-300">{schoolAddress}</p>
          <div className="pt-3 flex flex-wrap items-center justify-center gap-5 text-xs">
            <button
              type="button"
              onClick={() => onOpenLogin('SUPER_ADMIN')}
              className="text-slate-200 hover:text-emerald-300 underline cursor-pointer"
            >
              Admin Login
            </button>
            <button
              type="button"
              onClick={() => onOpenLogin('TEACHER')}
              className="text-slate-200 hover:text-emerald-300 underline cursor-pointer"
            >
              Teacher Login
            </button>
            <button
              type="button"
              onClick={() => onOpenLogin('STUDENT')}
              className="text-slate-200 hover:text-emerald-300 underline cursor-pointer"
            >
              Student Login
            </button>
          </div>
          <p className="pt-2 text-[11px] text-slate-400">
            © {new Date().getFullYear()} {displaySchoolTitle} (BERMA). All Rights Reserved.
          </p>
        </div>
      </footer>
    </div>
  );
};
