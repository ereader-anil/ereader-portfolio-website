import React, { useEffect, useMemo, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AuthScreen } from './components/AuthScreen';
import { Layout, TAB_REQUIRED_PERMISSIONS, type NavTab } from './components/Layout';
import { DashboardView } from './components/modules/DashboardView';
import { StationsMapView } from './components/modules/StationsMapView';
import { ChargersOcppView } from './components/modules/ChargersOcppView';
import { SessionsBillingView } from './components/modules/SessionsBillingView';
import { CustomersFleetsView } from './components/modules/CustomersFleetsView';
import { FinancialEnergyView } from './components/modules/FinancialEnergyView';
import { AddAdminView } from './components/modules/AddAdminView';
import { LoginActivityView } from './components/modules/LoginActivityView';
import { connectLiveWebSocket } from './lib/api';

const ALL_TABS: NavTab[] = [
  'dashboard',
  'stations',
  'chargers',
  'sessions',
  'customers',
  'tariffs',
  'financials',
  'maintenance',
  'add-admin',
  'login-activity',
];

function getInitialUrlContext(): {
  tab: NavTab | null;
  action: string | null;
  token: string | null;
} {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawTab = params.get('tab') as NavTab | null;
    const tab = rawTab && ALL_TABS.includes(rawTab) ? rawTab : null;
    const action = params.get('action');
    const token = params.get('token');
    return { tab, action, token };
  } catch {
    return { tab: null, action: null, token: null };
  }
}

const AppContent: React.FC = () => {
  const { user, loading, logout, hasPermission } = useAuth();
  const urlCtx = useMemo(() => getInitialUrlContext(), []);
  const [activeTab, setActiveTab] = useState<NavTab>(urlCtx.tab || 'dashboard');
  const [globalSearch, setGlobalSearch] = useState('');
  const [refreshSignal, setRefreshSignal] = useState(0);

  const canAccessTab = (tab: NavTab): boolean => {
    const reqPerms = TAB_REQUIRED_PERMISSIONS[tab];
    return reqPerms.some((p) => hasPermission(p));
  };

  // Auto-open Users & Approvals if Super Admin visits a secure approval deep-link
  useEffect(() => {
    if (
      user &&
      (urlCtx.action === 'approve-registration' || urlCtx.action === 'approve-recovery') &&
      urlCtx.token &&
      canAccessTab('add-admin')
    ) {
      setActiveTab('add-admin');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, urlCtx.action, urlCtx.token]);

  // Enforce strict RBAC route/tab protection against direct URL navigation
  useEffect(() => {
    if (!user || user.role === 'CUSTOMER') return;
    if (!canAccessTab(activeTab)) {
      const firstPermitted = ALL_TABS.find((t) => canAccessTab(t));
      if (firstPermitted) {
        setActiveTab(firstPermitted);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, activeTab]);

  useEffect(() => {
    if (!user) return;
    const disconnect = connectLiveWebSocket(() => {
      setRefreshSignal((n) => n + 1);
    });
    return disconnect;
  }, [user]);

  const handleSelectTab = (tab: NavTab) => {
    if (!canAccessTab(tab)) return;
    setActiveTab(tab);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', tab);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore history errors
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] text-sm text-slate-500">
        Loading PRIME CSMS...
      </div>
    );
  }

  // Always show AuthScreen for public account activation or password reset deep-links even if logged out
  if (
    !user ||
    urlCtx.action === 'activate-account' ||
    urlCtx.action === 'reset-password'
  ) {
    if (!user) {
      return <AuthScreen />;
    }
  }

  // Strictly block CUSTOMER role from accessing CSMS operator console
  if (user.role === 'CUSTOMER') {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#0B1120]">
        <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-4">
          <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Staff Access Required
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Signed in as <span className="font-medium text-slate-800 dark:text-slate-200">{user.email}</span>.
          </p>
          <button
            type="button"
            onClick={logout}
            className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium transition-colors"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const permitted = canAccessTab(activeTab);

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      globalSearch={globalSearch}
      onGlobalSearchChange={setGlobalSearch}
    >
      {!permitted ? (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Access Denied
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Your role ({user.role.replace(/_/g, ' ')}) is not authorized to view this module.
          </p>
        </div>
      ) : (
        <>
          {activeTab === 'dashboard' && <DashboardView refreshSignal={refreshSignal} />}
          {activeTab === 'stations' && <StationsMapView globalSearch={globalSearch} />}
          {activeTab === 'chargers' && (
            <ChargersOcppView globalSearch={globalSearch} refreshSignal={refreshSignal} />
          )}
          {activeTab === 'sessions' && (
            <SessionsBillingView
              mode="sessions"
              globalSearch={globalSearch}
              refreshSignal={refreshSignal}
            />
          )}
          {activeTab === 'tariffs' && (
            <SessionsBillingView
              mode="tariffs"
              globalSearch={globalSearch}
              refreshSignal={refreshSignal}
            />
          )}
          {activeTab === 'customers' && <CustomersFleetsView globalSearch={globalSearch} />}
          {activeTab === 'financials' && <FinancialEnergyView mode="financials" />}
          {activeTab === 'maintenance' && <FinancialEnergyView mode="maintenance" />}
          {activeTab === 'login-activity' && <LoginActivityView globalSearch={globalSearch} />}
          {activeTab === 'add-admin' && (
            <AddAdminView
              globalSearch={globalSearch}
              initialApprovalAction={
                urlCtx.action === 'approve-registration' || urlCtx.action === 'approve-recovery'
                  ? urlCtx.action
                  : undefined
              }
              initialApprovalToken={urlCtx.token || undefined}
            />
          )}
        </>
      )}
    </Layout>
  );
};

export default function App() {
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  return (
    <AuthProvider>
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      <AppContent />
    </AuthProvider>
  );
}
