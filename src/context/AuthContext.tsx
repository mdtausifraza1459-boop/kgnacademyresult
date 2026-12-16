import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, setAuthToken, setUnauthorizedHandler } from '../lib/api';
import type { AuthUser, BrandInfo, ToastMessage } from '../types';

interface AuthContextValue {
  user: AuthUser | null;
  brand: BrandInfo;
  needsBootstrap: boolean;
  envAdminConfigured: boolean;
  supabaseConfigured: boolean;
  initializing: boolean;
  toasts: ToastMessage[];
  mediaVersion: number;
  bumpMediaVersion: () => void;
  refreshBrand: () => Promise<void>;
  refreshAuthStatus: () => Promise<void>;
  loginWithToken: (token: string, user: AuthUser) => void;
  logout: () => Promise<void>;
  markPasswordChanged: () => void;
  updateUserFullName: (fullName: string) => void;
  notify: (type: ToastMessage['type'], message: string) => void;
  dismissToast: (id: number) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [envAdminConfigured, setEnvAdminConfigured] = useState(false);
  const [supabaseConfigured, setSupabaseConfigured] = useState(true);
  const [initializing, setInitializing] = useState(true);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [mediaVersion, setMediaVersion] = useState(1);
  const [brand, setBrand] = useState<BrandInfo>({
    schoolName: 'BERMA',
    schoolSubtitle: 'KGN Academy · Education: Faith & Excellence',
    schoolAddress: 'Raza Nagar, Berma, Babhandih, Palamu, Jharkhand, 822110',
    hasCustomLogo: false,
    logoVersion: 1,
  });

  const notify = useCallback((type: ToastMessage['type'], message: string) => {
    const id = Date.now() + Math.floor(Math.random() * 10000);
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshBrand = useCallback(async () => {
    try {
      const data = await apiRequest<{
        schoolName: string;
        schoolSubtitle: string;
        schoolAddress?: string;
        hasCustomLogo: boolean;
        currentSessionName?: string;
        studentCount?: number;
        teacherCount?: number;
        classCount?: number;
        supabaseConfigured?: boolean;
      }>('/api/public/brand', { skipAuthRedirect: true });
      if (typeof data.supabaseConfigured === 'boolean') {
        setSupabaseConfigured(data.supabaseConfigured);
      }
      setBrand((prev) => ({
        schoolName: data.schoolName || 'BERMA',
        schoolSubtitle: data.schoolSubtitle || 'KGN Academy · Education: Faith & Excellence',
        schoolAddress:
          data.schoolAddress || 'Raza Nagar, Berma, Babhandih, Palamu, Jharkhand, 822110',
        hasCustomLogo: Boolean(data.hasCustomLogo),
        logoVersion: prev.logoVersion + 1,
        currentSessionName: data.currentSessionName || prev.currentSessionName,
        studentCount: typeof data.studentCount === 'number' ? data.studentCount : prev.studentCount,
        teacherCount: typeof data.teacherCount === 'number' ? data.teacherCount : prev.teacherCount,
        classCount: typeof data.classCount === 'number' ? data.classCount : prev.classCount,
      }));
    } catch {
      // Keep default BERMA branding
    }
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    const status = await apiRequest<{
      needsBootstrap: boolean;
      envAdminConfigured: boolean;
      supabaseConfigured?: boolean;
    }>('/api/auth/status', { skipAuthRedirect: true });
    setNeedsBootstrap(Boolean(status.needsBootstrap));
    setEnvAdminConfigured(Boolean(status.envAdminConfigured));
    if (typeof status.supabaseConfigured === 'boolean') {
      setSupabaseConfigured(status.supabaseConfigured);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      notify('error', 'Your session expired. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [notify]);

  useEffect(() => {
    const iconSrc = brand.hasCustomLogo
      ? `/api/media/school-logo?v=${brand.logoVersion}`
      : '/assets/aistudio/1000070230_305b42ef.jpg';
    const iconLink = document.querySelector<HTMLLinkElement>("link[rel='icon']");
    if (iconLink) {
      iconLink.href = iconSrc;
    }
    const appleIcon = document.querySelector<HTMLLinkElement>("link[rel='apple-touch-icon']");
    if (appleIcon) {
      appleIcon.href = iconSrc;
    }
  }, [brand.hasCustomLogo, brand.logoVersion]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await Promise.all([refreshBrand(), refreshAuthStatus()]);
      } catch {
        // Handled cleanly on login view
      } finally {
        if (active) setInitializing(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshBrand, refreshAuthStatus]);

  const loginWithToken = useCallback((token: string, nextUser: AuthUser) => {
    setAuthToken(token);
    setUser(nextUser);
    setNeedsBootstrap(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST', skipAuthRedirect: true });
    } catch {
      // Clear local session regardless
    }
    setAuthToken(null);
    setUser(null);
    await refreshAuthStatus().catch(() => {});
  }, [refreshAuthStatus]);

  const markPasswordChanged = useCallback(() => {
    setUser((prev) => (prev ? { ...prev, mustChangePassword: false } : null));
  }, []);

  const updateUserFullName = useCallback((fullName: string) => {
    setUser((prev) => (prev ? { ...prev, fullName } : null));
  }, []);

  const bumpMediaVersion = useCallback(() => {
    setMediaVersion((v) => v + 1);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        brand,
        needsBootstrap,
        envAdminConfigured,
        supabaseConfigured,
        initializing,
        toasts,
        mediaVersion,
        bumpMediaVersion,
        refreshBrand,
        refreshAuthStatus,
        loginWithToken,
        logout,
        markPasswordChanged,
        updateUserFullName,
        notify,
        dismissToast,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
