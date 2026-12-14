import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  MapPin,
  Cpu,
  Zap,
  Users,
  Receipt,
  BarChart3,
  Wrench,
  History,
  Bell,
  Search,
  Sun,
  Moon,
  LogOut,
  ChevronDown,
  ChevronsUpDown,
  Menu,
  X,
  KeyRound,
  UserPlus,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { formatNst } from '../lib/format';

export type NavTab =
  | 'dashboard'
  | 'stations'
  | 'chargers'
  | 'sessions'
  | 'customers'
  | 'tariffs'
  | 'financials'
  | 'maintenance'
  | 'login-activity'
  | 'add-admin';

export const TAB_REQUIRED_PERMISSIONS: Record<NavTab, string[]> = {
  dashboard: ['view_dashboard'],
  stations: ['view_stations'],
  chargers: ['view_chargers'],
  sessions: ['view_sessions'],
  customers: ['view_customers', 'view_fleets'],
  tariffs: ['view_financials'],
  financials: ['view_financials'],
  maintenance: ['view_maintenance'],
  'login-activity': ['view_login_activity'],
  'add-admin': ['manage_users', 'approve_registrations', 'approve_password_recovery'],
};

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  globalSearch: string;
  onGlobalSearchChange: (q: string) => void;
  children: React.ReactNode;
}

interface NotificationItem {
  id: string;
  category: string;
  severity: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

const NAV_GROUPS: Array<{
  id: string;
  label: string;
  items: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    id: 'overview',
    label: 'Overview',
    items: [
      { id: 'dashboard', label: 'Network Dashboard', icon: LayoutDashboard },
      { id: 'stations', label: 'Stations & Monitor', icon: MapPin },
    ],
  },
  {
    id: 'operations',
    label: 'OCPP & Operations',
    items: [
      { id: 'chargers', label: 'Chargers & Live OCPP', icon: Cpu },
      { id: 'sessions', label: 'Charging Sessions', icon: Zap },
    ],
  },
  {
    id: 'commercial',
    label: 'Commercial',
    items: [
      { id: 'customers', label: 'Customers & Fleets', icon: Users },
      { id: 'tariffs', label: 'Tariffs & Payments', icon: Receipt },
      { id: 'financials', label: 'Financial Reports', icon: BarChart3 },
    ],
  },
  {
    id: 'maintenance',
    label: 'Maintenance',
    items: [{ id: 'maintenance', label: 'Faults & Maintenance', icon: Wrench }],
  },
  {
    id: 'platform',
    label: 'Access & Security',
    items: [
      { id: 'add-admin', label: 'Users & Approvals', icon: UserPlus },
      { id: 'login-activity', label: 'Login Activity', icon: History },
    ],
  },
];

const SIDEBAR_COLLAPSED_KEY = 'prime_csms_sidebar_collapsed';

function getUserInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export const Layout: React.FC<LayoutProps> = ({
  activeTab,
  onSelectTab,
  globalSearch,
  onGlobalSearchChange,
  children,
}) => {
  const {
    user,
    organization,
    organizations,
    selectedOrgId,
    setSelectedOrgId,
    darkMode,
    toggleDarkMode,
    hasPermission,
    logout,
  } = useAuth();

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(NAV_GROUPS.map((g) => [g.id, true]))
  );
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwdStatus, setPwdStatus] = useState<string | null>(null);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mainScrollRef = useRef<HTMLElement>(null);

  const isPlatformAdmin =
    user?.role === 'PLATFORM_SUPER_ADMIN' || user?.role === 'PLATFORM_SUPPORT_ADMIN';

  // Strictly filter navigation groups by authenticated user's RBAC permissions
  const visibleGroups = useMemo(() => {
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        const reqPerms = TAB_REQUIRED_PERMISSIONS[item.id];
        return reqPerms.some((p) => hasPermission(p));
      }),
    })).filter((group) => group.items.length > 0);
  }, [hasPermission]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    const parentGroup = visibleGroups.find((g) => g.items.some((item) => item.id === activeTab));
    if (parentGroup) {
      setExpandedGroups((prev) => (prev[parentGroup.id] ? prev : { ...prev, [parentGroup.id]: true }));
    }
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [activeTab, visibleGroups]);

  useEffect(() => {
    apiFetch<{ notifications: NotificationItem[] }>('/notifications')
      .then((res) => setNotifications(res.notifications))
      .catch(() => {});
  }, [activeTab]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNotifOpen(false);
        setProfileOpen(false);
        setMobileDrawerOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/notifications/mark-read', { method: 'POST' });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    } catch {
      // ignore
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdStatus(null);
    setPwdError(null);
    try {
      await apiFetch('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          ...(currentPassword ? { currentPassword } : {}),
          newPassword,
        }),
      });
      setPwdStatus('Password updated.');
      setCurrentPassword('');
      setNewPassword('');
      setTimeout(() => {
        setPwdModalOpen(false);
        setPwdStatus(null);
      }, 900);
    } catch (err: unknown) {
      setPwdError(err instanceof Error ? err.message : 'Failed to update password.');
    }
  };

  const handleExpandAndSearch = () => {
    setSidebarCollapsed(false);
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, 'false');
    } catch {
      // ignore
    }
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 180);
  };

  const initials = getUserInitials(user?.name, user?.email);

  return (
    <div className="h-screen w-full overflow-hidden flex bg-[#F8FAFC] dark:bg-[#0B1120] text-[#0F172A] dark:text-slate-100">
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileDrawerOpen(false)}
        />
      )}

      <aside
        className={`fixed lg:relative inset-y-0 left-0 z-40 h-screen shrink-0 bg-white dark:bg-[#0F172A] border-r border-slate-200 dark:border-slate-800 flex flex-col transition-all duration-200 ease-out ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-[252px]'
        } w-[256px] ${
          mobileDrawerOpen ? 'translate-x-0 shadow-2xl lg:shadow-none' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div
          className={`h-10 px-3 flex items-center border-b border-slate-200 dark:border-slate-800 shrink-0 ${
            sidebarCollapsed ? 'lg:justify-center' : 'justify-between'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              const firstTab = visibleGroups[0]?.items[0]?.id || 'dashboard';
              onSelectTab(firstTab);
              setMobileDrawerOpen(false);
            }}
            className={`flex items-center gap-2.5 text-left whitespace-nowrap min-w-0 ${
              sidebarCollapsed ? 'lg:hidden' : ''
            }`}
          >
            <div className="w-7 h-7 rounded-lg bg-red-600 flex items-center justify-center shrink-0">
              <Zap className="w-3.5 h-3.5 text-white" />
            </div>
            <div className="min-w-0">
              <span className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-white block leading-none truncate">
                PRIME CSMS
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5 truncate">
                Prime Renewables
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            title={sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            aria-label={sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileDrawerOpen(false)}
            aria-label="Close navigation"
            className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          className={`px-3 pt-2.5 pb-2 border-b border-slate-100 dark:border-slate-800/80 space-y-2 shrink-0 ${
            sidebarCollapsed ? 'lg:px-2 lg:flex lg:flex-col lg:items-center' : ''
          }`}
        >
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={handleExpandAndSearch}
              title="Search..."
              aria-label="Open search"
              className="hidden lg:inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <Search className="w-4 h-4" />
            </button>
          ) : null}

          <div className={sidebarCollapsed ? 'lg:hidden space-y-2 w-full' : 'space-y-2 w-full'}>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={globalSearch}
                onChange={(e) => onGlobalSearchChange(e.target.value)}
                placeholder="Quick search..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-500/50 transition-colors"
              />
            </div>

            {isPlatformAdmin && organizations.length > 1 ? (
              <select
                aria-label="Filter by Organization"
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="w-full text-[11px] font-medium px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 truncate focus:outline-none focus:ring-2 focus:ring-red-500/30"
              >
                <option value="ALL">All Organizations ({organizations.length})</option>
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            ) : organization?.name ? (
              <div className="px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {organization.name}
              </div>
            ) : null}
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-3 space-y-2.5">
          {visibleGroups.map((group, groupIndex) => {
            const isExpanded = expandedGroups[group.id] ?? true;
            const hasActiveChild = group.items.some((item) => item.id === activeTab);

            return (
              <div key={group.id}>
                {sidebarCollapsed ? (
                  groupIndex > 0 ? (
                    <div className="hidden lg:block my-2 mx-2 border-t border-slate-200/80 dark:border-slate-800" />
                  ) : null
                ) : null}

                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className={`w-full flex items-center justify-between px-2.5 py-1 mb-0.5 rounded-md text-[11px] font-semibold tracking-wide transition-colors ${
                    sidebarCollapsed ? 'lg:hidden' : ''
                  } ${
                    hasActiveChild
                      ? 'text-slate-700 dark:text-slate-200'
                      : 'text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300'
                  }`}
                >
                  <span className="truncate">{group.label}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                      isExpanded ? 'rotate-0' : '-rotate-90'
                    }`}
                  />
                </button>

                <div
                  className={`space-y-0.5 transition-all duration-200 ${
                    !isExpanded && !sidebarCollapsed ? 'hidden' : 'block'
                  }`}
                >
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={sidebarCollapsed ? item.label : undefined}
                        onClick={() => {
                          onSelectTab(item.id);
                          setMobileDrawerOpen(false);
                        }}
                        className={`group relative w-full flex items-center rounded-lg text-[13px] font-medium transition-all duration-150 whitespace-nowrap ${
                          sidebarCollapsed
                            ? 'lg:justify-center lg:px-0 lg:py-2.5 gap-2.5 px-2.5 py-2'
                            : 'gap-2.5 px-2.5 py-2'
                        } ${
                          active
                            ? 'bg-red-50 dark:bg-red-950/45 text-red-700 dark:text-red-400 font-semibold shadow-2xs'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/75 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 transition-transform duration-150 group-hover:scale-105 ${
                            active
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                          }`}
                        />
                        <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                          {item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div
          ref={profileRef}
          className="relative p-2.5 border-t border-slate-200 dark:border-slate-800 shrink-0"
        >
          <button
            type="button"
            onClick={() => {
              setProfileOpen((v) => !v);
              setNotifOpen(false);
            }}
            title={sidebarCollapsed ? `${user?.name || 'Operator'} (${user?.email || ''})` : undefined}
            className={`w-full flex items-center rounded-xl transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/80 ${
              sidebarCollapsed ? 'lg:justify-center lg:p-1.5 gap-2.5 p-2' : 'gap-2.5 p-2'
            }`}
          >
            <div className="w-9 h-9 rounded-full overflow-hidden ring-2 ring-red-500/30 dark:ring-red-500/40 bg-red-600 text-white flex items-center justify-center shrink-0">
              {!avatarError ? (
                <img
                  src="/src/assets/images/avatar_admin_anil_1796803981955.jpg"
                  alt={user?.name || 'Operator'}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-xs font-bold tracking-wide">{initials}</span>
              )}
            </div>

            <div
              className={`flex-1 min-w-0 text-left leading-tight ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                {user?.name || 'Operator'}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {user?.role.replace(/_/g, ' ')}
              </div>
            </div>

            <ChevronsUpDown
              className={`w-3.5 h-3.5 text-slate-400 shrink-0 ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
            />
          </button>

          {profileOpen && (
            <div
              className={`absolute z-50 w-60 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl p-2 ${
                sidebarCollapsed
                  ? 'lg:left-full lg:bottom-2 lg:ml-2 bottom-full left-2 mb-2'
                  : 'bottom-full left-2.5 right-2.5 mb-2 w-auto'
              }`}
            >
              <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 mb-1 flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full overflow-hidden ring-1 ring-red-500/30 bg-red-600 text-white flex items-center justify-center shrink-0">
                  {!avatarError ? (
                    <img
                      src="/src/assets/images/avatar_admin_anil_1796803981955.jpg"
                      alt={user?.name || 'Operator'}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarError(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-[11px] font-bold">{initials}</span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {user?.name}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{user?.email}</div>
                  <div className="text-[10px] text-red-600 dark:text-red-400 mt-0.5 font-medium truncate">
                    {user?.role.replace(/_/g, ' ')}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  setPwdModalOpen(true);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Change Password</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  logout();
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        <header className="h-10 bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-sm border-b border-slate-200/80 dark:border-slate-800/80 px-3 lg:px-5 flex items-center justify-between lg:justify-end gap-2 shrink-0 z-20">
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Open navigation menu"
            className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setProfileOpen(false);
                }}
                className="relative inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
                title="Notifications"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute top-0.5 right-0.5 min-w-[14px] h-3.5 px-1 rounded-full bg-red-600 text-white text-[9px] font-mono font-semibold flex items-center justify-center leading-none">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-1.5 w-80 sm:w-96 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllRead}
                        className="text-xs text-red-600 dark:text-red-400 hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        No active notifications.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`p-3.5 text-xs ${
                            !n.isRead ? 'bg-slate-50 dark:bg-slate-900/60' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span
                              className={`font-semibold ${
                                n.severity === 'CRITICAL'
                                  ? 'text-red-700 dark:text-red-400'
                                  : n.severity === 'WARNING'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-slate-900 dark:text-white'
                              }`}
                            >
                              {n.title}
                            </span>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {n.category}
                            </span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                            {n.message}
                          </p>
                          <div className="text-[10px] text-slate-400 mt-1 font-mono">
                            {formatNst(n.createdAt)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={toggleDarkMode}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
              title="Toggle light or dark mode"
              aria-label="Toggle light or dark mode"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main ref={mainScrollRef} className="flex-1 overflow-y-auto overflow-x-hidden p-4 lg:p-6">
          {children}
        </main>
      </div>

      {pwdModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-4">
              Change Password
            </h3>
            <form onSubmit={handleChangePassword} className="space-y-3">
              {user?.hasLocalPassword && !user?.mustChangePassword && (
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              )}
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min. 8 chars, letters + numbers)"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              {pwdError && <div className="text-xs text-red-600 dark:text-red-400">{pwdError}</div>}
              {pwdStatus && (
                <div className="text-xs text-emerald-700 dark:text-emerald-400">{pwdStatus}</div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setPwdModalOpen(false);
                    setPwdError(null);
                    setPwdStatus(null);
                  }}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white"
                >
                  Save Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
