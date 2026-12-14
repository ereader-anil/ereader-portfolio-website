import React, { useCallback, useEffect, useState } from 'react';
import {
  UserPlus,
  Mail,
  Lock,
  User,
  ShieldCheck,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Copy,
  Sliders,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatNst } from '../../lib/format';
import { useAuth } from '../../context/AuthContext';

interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  organizationId: string | null;
  assignedStationIds?: string[];
  customPermissions?: string[];
  permissions?: string[];
  approvalStatus?: string;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
}

interface StationOption {
  id: string;
  stationCode: string;
  name: string;
}

interface RegistrationRequestRow {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  requestedRole: string;
  status: string;
  reviewedByEmail: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

interface RecoveryRequestRow {
  id: string;
  userId: string;
  email: string;
  userName: string;
  status: string;
  reviewedByEmail: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

const ROLE_OPTIONS = [
  { value: 'PLATFORM_SUPER_ADMIN', label: 'Super Administrator', platformOnly: true },
  { value: 'PLATFORM_SUPPORT_ADMIN', label: 'Platform Support', platformOnly: true },
  { value: 'CPO_ADMIN', label: 'Administrator', platformOnly: false },
  { value: 'STATION_MANAGER', label: 'Station Manager', platformOnly: false },
  { value: 'OPERATIONS_OPERATOR', label: 'Operator', platformOnly: false },
  { value: 'FINANCE_MANAGER', label: 'Finance', platformOnly: false },
  { value: 'MAINTENANCE_TECHNICIAN', label: 'Maintenance', platformOnly: false },
  { value: 'FLEET_MANAGER', label: 'Fleet Manager', platformOnly: false },
];

export const AddAdminView: React.FC<{
  globalSearch: string;
  initialApprovalAction?: 'approve-registration' | 'approve-recovery';
  initialApprovalToken?: string;
}> = ({ globalSearch, initialApprovalAction, initialApprovalToken }) => {
  const { user, organizations, hasPermission } = useAuth();
  const isSuperAdmin = user?.role === 'PLATFORM_SUPER_ADMIN';
  const canApproveReg = hasPermission('approve_registrations');
  const canApproveRec = hasPermission('approve_password_recovery');
  const canManageUsers = hasPermission('manage_users');

  const [subTab, setSubTab] = useState<'approvals' | 'users' | 'create'>(
    initialApprovalToken || canApproveReg ? 'approvals' : 'users'
  );
  const [usersList, setUsersList] = useState<AdminUserRow[]>([]);
  const [allPermissions, setAllPermissions] = useState<string[]>([]);
  const [stations, setStations] = useState<StationOption[]>([]);
  const [regRequests, setRegRequests] = useState<RegistrationRequestRow[]>([]);
  const [recRequests, setRecRequests] = useState<RecoveryRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [manualLinkNotice, setManualLinkNotice] = useState<{ label: string; url: string } | null>(null);

  // Per-request role override state for pending registration approvals
  const [approvalRoles, setApprovalRoles] = useState<Record<string, string>>({});

  // Edit user permissions modal
  const [editingUser, setEditingUser] = useState<AdminUserRow | null>(null);
  const [editRole, setEditRole] = useState('');
  const [editStationIds, setEditStationIds] = useState<string[]>([]);
  const [editCustomPerms, setEditCustomPerms] = useState<string[]>([]);

  // Deep-link token approval banner state
  const [tokenAction, setTokenAction] = useState(initialApprovalAction);
  const [tokenValue, setTokenValue] = useState(initialApprovalToken || '');

  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
    role: 'OPERATIONS_OPERATOR',
    organizationId: user?.organizationId || organizations[0]?.id || '',
    assignedStationIds: [] as string[],
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const promises: Promise<unknown>[] = [];
      if (canManageUsers) {
        promises.push(
          apiFetch<{ users: AdminUserRow[]; allPermissions?: string[] }>('/users').then((res) => {
            setUsersList(res.users);
            if (Array.isArray(res.allPermissions)) setAllPermissions(res.allPermissions);
          })
        );
      }
      promises.push(
        apiFetch<{ stations: StationOption[] }>('/stations')
          .then((res) => setStations(res.stations))
          .catch(() => setStations([]))
      );
      if (canApproveReg) {
        promises.push(
          apiFetch<{ requests: RegistrationRequestRow[] }>('/auth/registration-requests')
            .then((res) => setRegRequests(res.requests))
            .catch(() => setRegRequests([]))
        );
      }
      if (canApproveRec) {
        promises.push(
          apiFetch<{ requests: RecoveryRequestRow[] }>('/auth/password-recovery-requests')
            .then((res) => setRecRequests(res.requests))
            .catch(() => setRecRequests([]))
        );
      }
      await Promise.all(promises);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load access management data.');
    } finally {
      setLoading(false);
    }
  }, [canManageUsers, canApproveReg, canApproveRec]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const clearUrlToken = () => {
    setTokenAction(undefined);
    setTokenValue('');
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('action');
      url.searchParams.delete('token');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore
    }
  };

  const handleTokenDecision = async (decision: 'APPROVE' | 'REJECT') => {
    if (!tokenAction || !tokenValue) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setManualLinkNotice(null);
    setBusyId('token');
    try {
      const endpoint =
        tokenAction === 'approve-registration'
          ? '/auth/registration-requests/review-by-token'
          : '/auth/password-recovery-requests/review-by-token';
      const res = await apiFetch<{
        status: string;
        manualActivationUrl?: string;
        manualResetUrl?: string;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ token: tokenValue, decision }),
      });
      setSuccessMsg(`Request ${res.status.toLowerCase()}.`);
      if (res.manualActivationUrl) {
        setManualLinkNotice({
          label: 'SMTP not configured — copy single-use activation link for applicant:',
          url: res.manualActivationUrl,
        });
      } else if (res.manualResetUrl) {
        setManualLinkNotice({
          label: 'SMTP not configured — copy single-use 15-min reset link for user:',
          url: res.manualResetUrl,
        });
      }
      clearUrlToken();
      await loadData();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to process approval link.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRegistrationDecision = async (reqRow: RegistrationRequestRow, decision: 'approve' | 'reject') => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setManualLinkNotice(null);
    setBusyId(reqRow.id);
    try {
      const role = approvalRoles[reqRow.id] || reqRow.requestedRole;
      const res = await apiFetch<{
        status: string;
        manualActivationUrl?: string;
        emailDelivery?: { delivered: boolean; channel: string };
      }>(`/auth/registration-requests/${reqRow.id}/${decision}`, {
        method: 'POST',
        body: JSON.stringify(decision === 'approve' ? { role } : {}),
      });
      setSuccessMsg(
        decision === 'approve'
          ? `Approved ${reqRow.email} (${role.replace(/_/g, ' ')}).${
              res.emailDelivery?.delivered ? ' Activation email sent.' : ''
            }`
          : `Rejected registration request for ${reqRow.email}.`
      );
      if (res.manualActivationUrl) {
        setManualLinkNotice({
          label: 'SMTP not configured — copy single-use activation link:',
          url: res.manualActivationUrl,
        });
      }
      await loadData();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update registration request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRecoveryDecision = async (reqRow: RecoveryRequestRow, decision: 'approve' | 'reject') => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setManualLinkNotice(null);
    setBusyId(reqRow.id);
    try {
      const res = await apiFetch<{
        status: string;
        manualResetUrl?: string;
        emailDelivery?: { delivered: boolean; channel: string };
      }>(`/auth/password-recovery-requests/${reqRow.id}/${decision}`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setSuccessMsg(
        decision === 'approve'
          ? `Approved password recovery for ${reqRow.email}.${
              res.emailDelivery?.delivered ? ' Reset link emailed.' : ''
            }`
          : `Rejected password recovery for ${reqRow.email}.`
      );
      if (res.manualResetUrl) {
        setManualLinkNotice({
          label: 'SMTP not configured — copy single-use 15-min password reset link:',
          url: res.manualResetUrl,
        });
      }
      await loadData();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update recovery request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (form.password !== form.confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: AdminUserRow }>('/users', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name.trim() || undefined,
          email: form.email.trim().toLowerCase(),
          password: form.password,
          role: form.role,
          organizationId: isSuperAdmin
            ? form.organizationId || user?.organizationId || organizations[0]?.id || null
            : user?.organizationId || null,
          assignedStationIds: form.assignedStationIds,
        }),
      });
      setSuccessMsg(`Created account ${res.user.email} (${res.user.role.replace(/_/g, ' ')}).`);
      setForm((prev) => ({
        ...prev,
        name: '',
        email: '',
        password: '',
        confirmPassword: '',
        assignedStationIds: [],
      }));
      await loadData();
      setSubTab('users');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (target: AdminUserRow) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const nextStatus = target.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    setBusyId(target.id);
    try {
      await apiFetch(`/users/${target.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadData();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setBusyId(null);
    }
  };

  const openEditPermissions = (target: AdminUserRow) => {
    setEditingUser(target);
    setEditRole(target.role);
    setEditStationIds(Array.isArray(target.assignedStationIds) ? target.assignedStationIds : []);
    setEditCustomPerms(Array.isArray(target.customPermissions) ? target.customPermissions : []);
  };

  const handleSavePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyId(editingUser.id);
    try {
      await apiFetch(`/users/${editingUser.id}/permissions`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: editRole,
          assignedStationIds: editStationIds,
          customPermissions: editCustomPerms,
        }),
      });
      setSuccessMsg(`Updated role and permissions for ${editingUser.email}.`);
      setEditingUser(null);
      await loadData();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save permissions.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingRegCount = regRequests.filter((r) => r.status === 'PENDING_APPROVAL').length;
  const pendingRecCount = recRequests.filter((r) => r.status === 'PENDING_APPROVAL').length;
  const availableRoles = ROLE_OPTIONS.filter((opt) => isSuperAdmin || !opt.platformOnly);

  const visibleUsers = usersList.filter((u) => {
    if (u.role === 'CUSTOMER') return false;
    if (!globalSearch.trim()) return true;
    const q = globalSearch.toLowerCase();
    return (
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
  });

  const stationNameById = new Map(stations.map((s) => [s.id, s.name]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Users, Permissions &amp; Approvals
        </h1>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg text-xs">
          {(canApproveReg || canApproveRec) && (
            <button
              type="button"
              onClick={() => setSubTab('approvals')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                subTab === 'approvals'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Approvals ({pendingRegCount + pendingRecCount})
            </button>
          )}
          {canManageUsers && (
            <>
              <button
                type="button"
                onClick={() => setSubTab('users')}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                  subTab === 'users'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Users &amp; Roles ({visibleUsers.length})
              </button>
              <button
                type="button"
                onClick={() => setSubTab('create')}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                  subTab === 'create'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Create User
              </button>
            </>
          )}
        </div>
      </div>

      {/* Secure Approval Email Deep-Link Handler */}
      {tokenAction && tokenValue && (canApproveReg || canApproveRec) && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              {tokenAction === 'approve-registration'
                ? 'Registration Approval Token Detected'
                : 'Password Recovery Approval Token Detected'}
            </div>
            <div className="text-amber-800 dark:text-amber-300 font-mono text-[11px] mt-0.5">
              Token: {tokenValue.slice(0, 14)}...
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyId === 'token'}
              onClick={() => handleTokenDecision('APPROVE')}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
            >
              Approve
            </button>
            <button
              type="button"
              disabled={busyId === 'token'}
              onClick={() => handleTokenDecision('REJECT')}
              className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium"
            >
              Reject
            </button>
            <button
              type="button"
              onClick={clearUrlToken}
              className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      {manualLinkNotice && (
        <div className="p-3.5 rounded-lg bg-slate-900 text-slate-100 border border-slate-700 text-xs space-y-2">
          <div className="font-medium text-amber-300">{manualLinkNotice.label}</div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={manualLinkNotice.url}
              className="flex-1 px-2.5 py-1.5 rounded bg-slate-800 border border-slate-700 font-mono text-[11px] text-slate-100"
            />
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(manualLinkNotice.url)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-red-600 hover:bg-red-700 text-white font-medium shrink-0"
            >
              <Copy className="w-3.5 h-3.5" /> Copy
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: SUPER ADMIN APPROVALS */}
      {subTab === 'approvals' && (canApproveReg || canApproveRec) && (
        <div className="space-y-6">
          {/* Registration Requests */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold">
                Registration Requests ({pendingRegCount} pending)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                    <th className="py-2.5 px-4">Applicant</th>
                    <th className="py-2.5 px-4">Role</th>
                    <th className="py-2.5 px-4">Requested (NST)</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {regRequests.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        No registration requests found.
                      </td>
                    </tr>
                  ) : (
                    regRequests.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">{r.fullName}</div>
                          <div className="font-mono text-[11px] text-slate-500">{r.email}</div>
                        </td>
                        <td className="py-2.5 px-4">
                          {r.status === 'PENDING_APPROVAL' ? (
                            <select
                              value={approvalRoles[r.id] || r.requestedRole}
                              onChange={(e) =>
                                setApprovalRoles((prev) => ({ ...prev, [r.id]: e.target.value }))
                              }
                              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                            >
                              {availableRoles.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span>{r.requestedRole.replace(/_/g, ' ')}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {formatNst(r.createdAt)}
                        </td>
                        <td className="py-2.5 px-4 font-semibold">
                          <span
                            className={
                              r.status === 'PENDING_APPROVAL'
                                ? 'text-amber-700 dark:text-amber-400'
                                : r.status === 'REJECTED'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }
                          >
                            {r.status.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {r.status === 'PENDING_APPROVAL' ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() => handleRegistrationDecision(r, 'approve')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-medium disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3" /> Approve
                              </button>
                              <button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() => handleRegistrationDecision(r, 'reject')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-medium disabled:opacity-50"
                              >
                                <XCircle className="w-3 h-3" /> Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {r.reviewedByEmail || 'Processed'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Password Recovery Requests */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold">
                Password Recovery Requests ({pendingRecCount} pending)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                    <th className="py-2.5 px-4">User</th>
                    <th className="py-2.5 px-4">Requested (NST)</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {recRequests.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-500">
                        No password recovery requests found.
                      </td>
                    </tr>
                  ) : (
                    recRequests.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">{r.userName}</div>
                          <div className="font-mono text-[11px] text-slate-500">{r.email}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {formatNst(r.createdAt)}
                        </td>
                        <td className="py-2.5 px-4 font-semibold">
                          <span
                            className={
                              r.status === 'PENDING_APPROVAL'
                                ? 'text-amber-700 dark:text-amber-400'
                                : r.status === 'REJECTED'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }
                          >
                            {r.status.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {r.status === 'PENDING_APPROVAL' ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() => handleRecoveryDecision(r, 'approve')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-medium disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3" /> Approve Reset
                              </button>
                              <button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() => handleRecoveryDecision(r, 'reject')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-medium disabled:opacity-50"
                              >
                                <XCircle className="w-3 h-3" /> Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {r.reviewedByEmail || 'Processed'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: USERS & CONFIGURABLE RBAC */}
      {subTab === 'users' && canManageUsers && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                  <th className="py-3 px-4 font-semibold">User</th>
                  <th className="py-3 px-4 font-semibold">Role</th>
                  <th className="py-3 px-4 font-semibold">Station Scope</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold">Last Login</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-500">
                      Loading users...
                    </td>
                  </tr>
                ) : visibleUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-500">
                      No staff accounts found.
                    </td>
                  </tr>
                ) : (
                  visibleUsers.map((u) => {
                    const isSelf = u.id === user?.id;
                    const isActive = u.status === 'ACTIVE';
                    const assignedNames = (u.assignedStationIds || [])
                      .map((id) => stationNameById.get(id) || id.slice(0, 8))
                      .join(', ');
                    return (
                      <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {u.name} {isSelf && <span className="text-[10px] font-mono text-slate-400">(You)</span>}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">{u.email}</div>
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-800 dark:text-slate-200">
                          {u.role.replace(/_/g, ' ')}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                          {assignedNames || 'All Assigned Scope'}
                        </td>
                        <td className="py-3 px-4 font-semibold">
                          <span
                            className={
                              isActive
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-700 dark:text-red-400'
                            }
                          >
                            {u.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {u.lastLoginAt ? formatNst(u.lastLoginAt) : 'Never'}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-3">
                          <button
                            type="button"
                            onClick={() => openEditPermissions(u)}
                            className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 hover:text-red-600 font-medium"
                          >
                            <Sliders className="w-3 h-3" /> Permissions
                          </button>
                          {!isSelf && (
                            <button
                              type="button"
                              disabled={busyId === u.id}
                              onClick={() => handleToggleStatus(u)}
                              className={`font-medium hover:underline ${
                                isActive
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {isActive ? 'Suspend' : 'Activate'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CREATE USER */}
      {subTab === 'create' && canManageUsers && (
        <div className="max-w-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <form onSubmit={handleCreateUser} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Email *
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="user@primerenewables.com.np"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Full Name"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Password *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder="Min. 8 chars (letters + numbers)"
                    className="w-full pl-9 pr-9 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Confirm Password *
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={form.confirmPassword}
                  onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                  placeholder="Repeat password"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Role *
              </label>
              <div className="relative">
                <ShieldCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value })}
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {availableRoles.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {stations.length > 0 && (
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Assigned Stations (leave empty for all org stations)
                </label>
                <div className="grid grid-cols-2 gap-2 max-h-32 overflow-y-auto p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  {stations.map((s) => {
                    const checked = form.assignedStationIds.includes(s.id);
                    return (
                      <label key={s.id} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setForm((prev) => ({
                              ...prev,
                              assignedStationIds: checked
                                ? prev.assignedStationIds.filter((id) => id !== s.id)
                                : [...prev.assignedStationIds, s.id],
                            }))
                          }
                        />
                        <span className="truncate">{s.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-60"
            >
              <UserPlus className="w-4 h-4" />
              <span>{submitting ? 'Creating...' : 'Create User Account'}</span>
            </button>
          </form>
        </div>
      )}

      {/* Edit User Permissions Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-display text-base font-bold">Configure Role &amp; Permissions</h3>
                <div className="text-xs font-mono text-slate-500">{editingUser.email}</div>
              </div>
              <button type="button" onClick={() => setEditingUser(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSavePermissions} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium mb-1">Assigned Role</label>
                <select
                  disabled={editingUser.id === user?.id}
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {availableRoles.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {stations.length > 0 && (
                <div>
                  <label className="block font-medium mb-1.5">Assigned Stations</label>
                  <div className="grid grid-cols-2 gap-2 max-h-32 overflow-y-auto p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                    {stations.map((s) => {
                      const checked = editStationIds.includes(s.id);
                      return (
                        <label key={s.id} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setEditStationIds((prev) =>
                                checked ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                              )
                            }
                          />
                          <span className="truncate">{s.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {allPermissions.length > 0 && (
                <div>
                  <label className="block font-medium mb-1.5">Additional Explicit Permissions</label>
                  <div className="grid grid-cols-2 gap-1.5 max-h-44 overflow-y-auto p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                    {allPermissions
                      .filter(
                        (p) =>
                          isSuperAdmin ||
                          !['approve_registrations', 'approve_password_recovery', 'manage_system_config'].includes(p)
                      )
                      .map((perm) => {
                        const checked = editCustomPerms.includes(perm);
                        return (
                          <label key={perm} className="flex items-center gap-2 cursor-pointer font-mono text-[11px]">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setEditCustomPerms((prev) =>
                                  checked ? prev.filter((x) => x !== perm) : [...prev, perm]
                                )
                              }
                            />
                            <span className="truncate">{perm}</span>
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === editingUser.id}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
