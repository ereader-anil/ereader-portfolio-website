import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatNst } from '../../lib/format';
import { useAuth } from '../../context/AuthContext';

interface LoginActivityRow {
  id: string;
  userId: string | null;
  userName: string;
  email: string;
  role: string;
  eventType: string;
  loginStatus: 'SUCCESSFUL' | 'FAILED' | 'LOGOUT' | string;
  ipAddress: string | null;
  failureReason: string | null;
  createdAt: string;
  lastLoginAt: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  SUCCESSFUL: 'Successful',
  FAILED: 'Failed',
  LOGOUT: 'Logout',
};

function formatNstDateOnly(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kathmandu',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function formatNstTimeOnly(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kathmandu',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso.slice(11, 19);
  }
}

export const LoginActivityView: React.FC<{ globalSearch: string }> = ({ globalSearch }) => {
  const { selectedOrgId } = useAuth();
  const [rows, setRows] = useState<LoginActivityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [roleFilter, setRoleFilter] = useState('ALL');

  const loadActivities = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (selectedOrgId && selectedOrgId !== 'ALL') {
        params.set('organizationId', selectedOrgId);
      }
      const effectiveSearch = (search || globalSearch).trim();
      if (effectiveSearch) params.set('search', effectiveSearch);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (roleFilter !== 'ALL') params.set('role', roleFilter);

      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await apiFetch<{ activities: LoginActivityRow[] }>(`/auth/login-activities${qs}`);
      setRows(res.activities);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load login activity records.');
    } finally {
      setLoading(false);
    }
  }, [selectedOrgId, search, globalSearch, statusFilter, roleFilter]);

  useEffect(() => {
    loadActivities();
  }, [loadActivities]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Login Activity
          </h1>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
            <ShieldCheck className="w-3 h-3" /> Read-Only Audit Log
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, role..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500/30"
            />
          </div>

          <select
            aria-label="Filter by login status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200"
          >
            <option value="ALL">All Statuses</option>
            <option value="SUCCESSFUL">Successful</option>
            <option value="FAILED">Failed</option>
            <option value="LOGOUT">Logout</option>
          </select>

          <select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200"
          >
            <option value="ALL">All Roles</option>
            <option value="PLATFORM_SUPER_ADMIN">Super Admin</option>
            <option value="CPO_ADMIN">Administrator</option>
            <option value="STATION_MANAGER">Station Manager</option>
            <option value="OPERATIONS_OPERATOR">Operator</option>
            <option value="FINANCE_MANAGER">Finance</option>
            <option value="MAINTENANCE_TECHNICIAN">Maintenance</option>
          </select>

          <button
            type="button"
            onClick={loadActivities}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-semibold">User Name</th>
                <th className="py-3 px-4 font-semibold">Email</th>
                <th className="py-3 px-4 font-semibold">Role</th>
                <th className="py-3 px-4 font-semibold">Login Date</th>
                <th className="py-3 px-4 font-semibold">Login Time</th>
                <th className="py-3 px-4 font-semibold">Last Login</th>
                <th className="py-3 px-4 font-semibold">Login Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Loading login activity...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No login activity records found.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const statusLabel = STATUS_LABELS[row.loginStatus] || row.loginStatus;
                  const statusClass =
                    row.loginStatus === 'SUCCESSFUL'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : row.loginStatus === 'FAILED'
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-slate-600 dark:text-slate-400';

                  return (
                    <tr
                      key={row.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {row.userName}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {row.email}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {row.role.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatNstDateOnly(row.createdAt)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatNstTimeOnly(row.createdAt)} NST
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {row.lastLoginAt ? formatNst(row.lastLoginAt) : '—'}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span className={`font-semibold ${statusClass}`}>{statusLabel}</span>
                        {row.failureReason && row.loginStatus === 'FAILED' && (
                          <span className="ml-1.5 text-[10px] font-mono text-slate-400">
                            ({row.failureReason.replace(/_/g, ' ')})
                          </span>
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
    </div>
  );
};
