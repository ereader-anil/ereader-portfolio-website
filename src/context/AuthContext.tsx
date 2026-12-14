import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as fbSignOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import { apiFetch, setAccessToken } from '../lib/api';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: string;
  organizationId: string | null;
  assignedStationIds?: string[];
  customPermissions?: string[];
  permissions?: string[];
  approvalStatus?: string;
  status?: string;
  mustChangePassword?: boolean;
  hasLocalPassword?: boolean;
  mfaEnabled?: boolean;
}

export interface OrganizationSummary {
  id: string;
  code: string;
  name: string;
  type: string;
  status: string;
}

export interface RegistrationSubmitResponse {
  ok: boolean;
  status: string;
  requestId?: string;
  message: string;
  emailDelivery?: {
    delivered: boolean;
    channel: 'SMTP' | 'NOT_CONFIGURED';
    recipient: string;
    error?: string;
  };
}

interface AuthContextValue {
  user: UserProfile | null;
  organization: OrganizationSummary | null;
  organizations: OrganizationSummary[];
  selectedOrgId: string;
  setSelectedOrgId: (id: string) => void;
  loading: boolean;
  darkMode: boolean;
  toggleDarkMode: () => void;
  hasPermission: (permission: string) => boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithPassword: (email: string, password: string, mfaCode?: string) => Promise<void>;
  submitRegistrationRequest: (data: {
    name: string;
    email: string;
    phone?: string;
    password: string;
    requestedRole?: string;
  }) => Promise<RegistrationSubmitResponse>;
  bootstrapLocalAdmin: (data: { name: string; email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  refreshOrganizations: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [organization, setOrganization] = useState<OrganizationSummary | null>(null);
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [darkMode, setDarkMode] = useState(false);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      return next;
    });
  }, []);

  const hasPermission = useCallback(
    (permission: string): boolean => {
      if (!user) return false;
      if (user.role === 'PLATFORM_SUPER_ADMIN') return true;
      return Array.isArray(user.permissions) && user.permissions.includes(permission);
    },
    [user]
  );

  const hydrateSession = useCallback(async () => {
    const me = await apiFetch<{ user: UserProfile; organization: OrganizationSummary | null }>('/auth/me');
    setUser(me.user);
    setOrganization(me.organization);
    const isPlatform =
      me.user.role === 'PLATFORM_SUPER_ADMIN' || me.user.role === 'PLATFORM_SUPPORT_ADMIN';
    setSelectedOrgId(isPlatform ? 'ALL' : me.user.organizationId || 'ALL');

    try {
      const orgRes = await apiFetch<{ organizations: OrganizationSummary[] }>('/organizations');
      setOrganizations(orgRes.organizations);
    } catch {
      setOrganizations(me.organization ? [me.organization] : []);
    }
  }, []);

  const refreshOrganizations = useCallback(async () => {
    try {
      const orgRes = await apiFetch<{ organizations: OrganizationSummary[] }>('/organizations');
      setOrganizations(orgRes.organizations);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          setAccessToken(idToken);
          await hydrateSession();
        } catch (err) {
          console.error('Firebase session sync failed:', err);
          setAccessToken(null);
          setUser(null);
        }
      }
      setLoading(false);
    });
    return () => unsub();
  }, [hydrateSession]);

  const signInWithGoogle = useCallback(async () => {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    const idToken = await cred.user.getIdToken();
    setAccessToken(idToken);
    await hydrateSession();
  }, [hydrateSession]);

  const signInWithPassword = useCallback(
    async (email: string, password: string, mfaCode?: string) => {
      const res = await apiFetch<{ token: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, ...(mfaCode ? { mfaCode } : {}) }),
      });
      setAccessToken(res.token);
      await hydrateSession();
    },
    [hydrateSession]
  );

  const submitRegistrationRequest = useCallback(
    async (data: {
      name: string;
      email: string;
      phone?: string;
      password: string;
      requestedRole?: string;
    }) => {
      return apiFetch<RegistrationSubmitResponse>('/auth/register-request', {
        method: 'POST',
        body: JSON.stringify(data),
      });
    },
    []
  );

  const bootstrapLocalAdmin = useCallback(
    async (data: { name: string; email: string; password: string }) => {
      const res = await apiFetch<{ token: string }>('/auth/bootstrap-admin', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      setAccessToken(res.token);
      await hydrateSession();
    },
    [hydrateSession]
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch {
      // Ignore logout network failures; always clear client session state
    }
    setAccessToken(null);
    setUser(null);
    setOrganization(null);
    setOrganizations([]);
    try {
      await fbSignOut(auth);
    } catch {
      // ignore if local token session
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        organization,
        organizations,
        selectedOrgId,
        setSelectedOrgId,
        loading,
        darkMode,
        toggleDarkMode,
        hasPermission,
        signInWithGoogle,
        signInWithPassword,
        submitRegistrationRequest,
        bootstrapLocalAdmin,
        logout,
        refreshOrganizations,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
