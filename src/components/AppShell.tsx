import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  GraduationCap,
  BookOpen,
  Link2,
  Building2,
  ClipboardCheck,
  Award,
  FileText,
  ArrowUpRight,
  History,
  Settings,
  LogOut,
  Menu,
  X,
  UserCircle,
  UserPlus,
  KeyRound,
  IdCard,
  CalendarCheck2,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { SchoolLogo } from './UiPrimitives';

export interface NavItem {
  id: string;
  label: string;
  icon: React.FC<{ className?: string }>;
  group?: string;
}

export const ADMIN_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Overview' },
  { id: 'admission-form', label: 'Student Admission Form', icon: UserPlus, group: 'Directory' },
  { id: 'students', label: 'Students', icon: Users, group: 'Directory' },
  { id: 'id-cards', label: 'ID Cards', icon: IdCard, group: 'Directory' },
  { id: 'student-credentials', label: 'User & Pass', icon: KeyRound, group: 'Directory' },
  { id: 'teachers', label: 'Teachers', icon: GraduationCap, group: 'Directory' },
  { id: 'student-attendance', label: 'Student Attendance', icon: CalendarCheck2, group: 'Attendance' },
  { id: 'teacher-attendance', label: 'Teacher Attendance', icon: UserCheck, group: 'Attendance' },
  { id: 'teacher-subjects', label: 'Teacher & Subjects', icon: Link2, group: 'Academics' },
  { id: 'classes', label: 'Classes & Sessions', icon: Building2, group: 'Academics' },
  { id: 'subjects', label: 'Subjects', icon: BookOpen, group: 'Academics' },
  { id: 'exams-marks', label: 'Exams & Marks', icon: ClipboardCheck, group: 'Results' },
  { id: 'merit-rankings', label: 'Merit Rankings', icon: Award, group: 'Results' },
  { id: 'report-cards', label: 'Report Cards', icon: FileText, group: 'Results' },
  { id: 'promotions', label: 'Promote Students', icon: ArrowUpRight, group: 'Results' },
  { id: 'activity-logs', label: 'Activity Logs', icon: History, group: 'Administration' },
  { id: 'settings', label: 'Settings', icon: Settings, group: 'Administration' },
];

export const TEACHER_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Workspace' },
  { id: 'assignments', label: 'My Classes & Subjects', icon: BookOpen, group: 'Workspace' },
  { id: 'marks', label: 'Enter Marks', icon: ClipboardCheck, group: 'Workspace' },
  { id: 'attendance', label: 'My Attendance', icon: CalendarCheck2, group: 'Workspace' },
  { id: 'profile', label: 'Profile & Password', icon: UserCircle, group: 'Account' },
];

export const STUDENT_NAV: NavItem[] = [
  { id: 'profile', label: 'My Profile', icon: UserCircle, group: 'Student Portal' },
  { id: 'results', label: 'My Results', icon: Award, group: 'Student Portal' },
  { id: 'report-card', label: 'Report Card', icon: FileText, group: 'Student Portal' },
  { id: 'password', label: 'Change Password', icon: KeyRound, group: 'Account' },
];

const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin',
  TEACHER: 'Teacher',
  STUDENT: 'Student',
} as const;

interface AppShellProps {
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  navItems,
  activeTab,
  onSelectTab,
  children,
}) => {
  const { user, brand, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const currentNav = navItems.find((n) => n.id === activeTab);

  // Preserve ordered groups
  const groups: Array<{ name: string; items: NavItem[] }> = [];
  for (const item of navItems) {
    const gName = item.group || 'Menu';
    let grp = groups.find((g) => g.name === gName);
    if (!grp) {
      grp = { name: gName, items: [] };
      groups.push(grp);
    }
    grp.items.push(item);
  }

  const handleNavClick = (id: string) => {
    onSelectTab(id);
    setMobileOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0B2239] text-slate-200">
      <div className="flex items-center justify-between px-5 h-16 border-b border-white/10 border-t-[3px] border-t-[#16A34A] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <SchoolLogo
            hasCustomLogo={brand.hasCustomLogo}
            logoVersion={brand.logoVersion}
            size="sm"
            className="border-2 border-[#22C55E]/80"
          />
          <div className="min-w-0">
            <p className="font-display text-sm font-extrabold tracking-wide text-white truncate leading-tight">
              {brand.schoolName === 'BERMA' ? 'KGN ACADEMY' : brand.schoolName}
            </p>
            <p className="text-[10px] text-emerald-300 tracking-wider uppercase truncate mt-0.5">
              BERMA · Palamu
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-300 hover:text-white rounded"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Primary navigation">
        {groups.map((grp) => (
          <div key={grp.name}>
            <p className="px-3 mb-1.5 text-[11px] font-medium text-slate-400 tracking-wide">
              {grp.name}
            </p>
            <ul className="space-y-0.5">
              {grp.items.map((item) => {
                const Icon = item.icon;
                const active = item.id === activeTab;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 lg:py-2 min-h-[44px] lg:min-h-0 text-[13px] font-medium rounded-md transition-colors text-left whitespace-nowrap ${
                        active
                          ? 'bg-[#15803D] text-white shadow-sm'
                          : 'text-slate-300 hover:bg-white/8 hover:text-white'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-emerald-300/80'}`} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="px-4 py-3.5 border-t border-white/10 shrink-0">
        <div className="mb-2.5 px-1 min-w-0">
          <p className="text-xs font-semibold text-white truncate">{user?.fullName}</p>
          <p className="text-[11px] text-slate-400 truncate">
            {user ? `${ROLE_LABELS[user.role]} · ${user.username}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2.5 lg:py-2 min-h-[44px] lg:min-h-0 text-xs font-medium text-slate-200 bg-white/8 hover:bg-white/14 rounded-md transition-colors whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F6F7F9]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 border-t-[3px] border-t-[#16A34A] lg:border-t-0 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 no-print">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 sm:gap-2.5 text-sm min-w-0">
              <SchoolLogo
                hasCustomLogo={brand.hasCustomLogo}
                logoVersion={brand.logoVersion}
                size="sm"
                className="w-7 h-7 border-emerald-600/40"
              />
              <span className="font-display font-bold text-[#0B2239] truncate max-w-[110px] sm:max-w-none shrink-0">
                {brand.schoolName === 'BERMA' ? 'KGN Academy' : brand.schoolName}
              </span>
              <span className="text-slate-300 shrink-0" aria-hidden="true">/</span>
              <span className="font-medium text-slate-700 truncate text-xs sm:text-sm">
                {currentNav?.label || 'Workspace'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 sm:gap-4 text-xs text-slate-600 shrink-0">
            <span className="hidden sm:inline truncate max-w-[220px]">
              {user?.fullName}
              <span className="text-slate-300 mx-1.5" aria-hidden="true">·</span>
              <span className="text-[#15803D] font-medium">{user ? ROLE_LABELS[user.role] : ''}</span>
            </span>
            <button
              type="button"
              onClick={logout}
              className="min-h-[36px] px-2 flex items-center text-xs font-medium text-slate-600 hover:text-red-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Logout
            </button>
          </div>
        </header>

        <main className="flex-1 px-3 sm:px-6 lg:px-8 py-4 sm:py-6 max-w-[1440px] w-full mx-auto min-w-0 print-only-container">
          {user?.mustChangePassword && (
            <div className="mb-5 px-4 py-3 bg-amber-50 border border-amber-200 rounded-md flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 no-print">
              <span>
                Your password was recently reset by an administrator. Please update it to a private password.
              </span>
              <button
                type="button"
                onClick={() =>
                  onSelectTab(
                    user.role === 'SUPER_ADMIN'
                      ? 'settings'
                      : user.role === 'TEACHER'
                      ? 'profile'
                      : 'password'
                  )
                }
                className="font-semibold underline hover:text-amber-950 whitespace-nowrap"
              >
                Update Password
              </button>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
};
