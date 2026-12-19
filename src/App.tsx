/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ADMIN_NAV, AppShell, STUDENT_NAV, TEACHER_NAV } from './components/AppShell';
import { HomePage } from './components/HomePage';
import { LoginPage } from './components/LoginPage';
import { ToastContainer } from './components/UiPrimitives';
import type { RoleCode } from './types';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { StudentAdmissionForm } from './components/admin/StudentAdmissionForm';
import { StudentsModule } from './components/admin/StudentsModule';
import { IdCardsModule } from './components/admin/IdCardsModule';
import { StudentCredentialsModule } from './components/admin/StudentCredentialsModule';
import { TeachersModule } from './components/admin/TeachersModule';
import { StudentAttendanceModule } from './components/admin/StudentAttendanceModule';
import { TeacherAttendanceModule } from './components/admin/TeacherAttendanceModule';
import { TeacherSubjectsModule } from './components/admin/TeacherSubjectsModule';
import { ClassesSessionsModule } from './components/admin/ClassesSessionsModule';
import { SubjectsModule } from './components/admin/SubjectsModule';
import { ExamsMarksModule } from './components/admin/ExamsMarksModule';
import { MeritRankingsModule } from './components/admin/MeritRankingsModule';
import { ReportCardsModule } from './components/admin/ReportCardsModule';
import { PromotionsModule } from './components/admin/PromotionsModule';
import { ActivityLogsModule } from './components/admin/ActivityLogsModule';
import { SettingsModule } from './components/admin/SettingsModule';
import { TeacherPortal } from './components/teacher/TeacherPortal';
import { StudentPortal } from './components/student/StudentPortal';

function getInitialUnauthView(): { view: 'home' | 'login'; role: RoleCode } {
  try {
    const params = new URLSearchParams(window.location.search);
    const portal = params.get('portal')?.toLowerCase();
    if (portal === 'teacher') return { view: 'login', role: 'TEACHER' };
    if (portal === 'student') return { view: 'login', role: 'STUDENT' };
    if (portal === 'admin') return { view: 'login', role: 'SUPER_ADMIN' };
    if (window.location.hash === '#login') return { view: 'login', role: 'SUPER_ADMIN' };
  } catch {
    // Fallback to home page
  }
  return { view: 'home', role: 'SUPER_ADMIN' };
}

const BermaWorkspace: React.FC = () => {
  const { user, initializing, toasts, dismissToast } = useAuth();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [focusStudentSearch, setFocusStudentSearch] = useState(0);
  const [publicRoute, setPublicRoute] = useState(getInitialUnauthView);

  // Reset landing tab when user role changes
  useEffect(() => {
    if (!user) return;
    if (user.role === 'STUDENT') {
      setActiveTab('profile');
    } else {
      setActiveTab('dashboard');
    }
  }, [user?.userId, user?.role]); // eslint-disable-line react-hooks/exhaustive-deps

  const openLoginPortal = (role: RoleCode = 'SUPER_ADMIN') => {
    const slug = role === 'TEACHER' ? 'teacher' : role === 'STUDENT' ? 'student' : 'admin';
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('portal', slug);
      window.history.replaceState({}, '', `${url.pathname}${url.search}`);
    } catch {
      // Ignore history restrictions in sandboxed frames
    }
    setPublicRoute({ view: 'login', role });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const backToHome = () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('portal');
      window.history.replaceState({}, '', url.pathname + url.search);
    } catch {
      // Ignore history restrictions in sandboxed frames
    }
    setPublicRoute((prev) => ({ ...prev, view: 'home' }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (initializing) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAFAFA]">
        <div className="text-center">
          <p className="font-display text-lg font-bold text-[#0B2239] tracking-tight">
            KGN Academy
          </p>
          <p className="text-xs text-slate-500 mt-1">Loading portal...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {publicRoute.view === 'login' ? (
          <LoginPage initialRole={publicRoute.role} onBackHome={backToHome} />
        ) : (
          <HomePage onOpenLogin={openLoginPortal} />
        )}
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const navigateAdmin = (tab: string) => {
    if (tab === 'students-search') {
      setActiveTab('students');
      setFocusStudentSearch((n) => n + 1);
      return;
    }
    setActiveTab(tab);
  };

  if (user.role === 'SUPER_ADMIN') {
    const renderAdminContent = () => {
      switch (activeTab) {
        case 'dashboard':
          return <AdminDashboard onNavigate={navigateAdmin} />;
        case 'admission-form':
          return <StudentAdmissionForm onNavigate={navigateAdmin} />;
        case 'students':
          return (
            <StudentsModule
              onOpenAdmissionForm={() => setActiveTab('admission-form')}
              focusSearchSignal={focusStudentSearch}
            />
          );
        case 'id-cards':
          return <IdCardsModule />;
        case 'student-credentials':
          return <StudentCredentialsModule />;
        case 'teachers':
          return <TeachersModule onOpenAssignments={() => setActiveTab('teacher-subjects')} />;
        case 'student-attendance':
          return <StudentAttendanceModule />;
        case 'teacher-attendance':
          return <TeacherAttendanceModule />;
        case 'teacher-subjects':
          return <TeacherSubjectsModule />;
        case 'classes':
          return <ClassesSessionsModule />;
        case 'subjects':
          return <SubjectsModule onOpenTeacherAssignments={() => setActiveTab('teacher-subjects')} />;
        case 'exams-marks':
          return <ExamsMarksModule />;
        case 'merit-rankings':
          return <MeritRankingsModule />;
        case 'report-cards':
          return <ReportCardsModule />;
        case 'promotions':
          return <PromotionsModule />;
        case 'activity-logs':
          return <ActivityLogsModule />;
        case 'settings':
          return <SettingsModule />;
        default:
          return <AdminDashboard onNavigate={setActiveTab} />;
      }
    };

    return (
      <>
        <AppShell navItems={ADMIN_NAV} activeTab={activeTab} onSelectTab={setActiveTab}>
          {renderAdminContent()}
        </AppShell>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (user.role === 'TEACHER') {
    return (
      <>
        <AppShell navItems={TEACHER_NAV} activeTab={activeTab} onSelectTab={setActiveTab}>
          <TeacherPortal activeTab={activeTab} onNavigate={setActiveTab} />
        </AppShell>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <>
      <AppShell navItems={STUDENT_NAV} activeTab={activeTab} onSelectTab={setActiveTab}>
        <StudentPortal activeTab={activeTab} onNavigate={setActiveTab} />
      </AppShell>
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <BermaWorkspace />
    </AuthProvider>
  );
}
