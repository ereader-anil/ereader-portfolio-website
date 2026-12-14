import React, { useCallback, useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  FileText,
  Plus,
  Search,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatNpr } from '../../lib/format';
import { useAuth } from '../../context/AuthContext';
import {
  CustomerBillingModal,
  FleetBillingModal,
  FleetMembersModal,
  type FleetSummaryRow,
} from './BillingModals';

interface CustomerRow {
  id: string;
  customerCode: string;
  fullName: string;
  email: string;
  phone: string;
  walletBalanceNpr: string;
  status: string;
  fleetId?: string | null;
  fleetName?: string | null;
  sessionCount?: number;
  totalEnergyKwh?: number;
  totalVatNpr?: number;
  totalBilledNpr?: number;
  vehicles: Array<{
    id: string;
    plateNumber: string;
    make: string;
    model: string;
    connectorPreference: string;
  }>;
  rfidTokens: Array<{ id: string; idTag: string; status: string }>;
}

interface DraftOperator {
  fullName: string;
  phone: string;
  password: string;
  email: string;
  operatorRole: 'DRIVER' | 'DISPATCHER' | 'FLEET_ADMIN';
  rfidTag: string;
}

const createEmptyOperator = (): DraftOperator => ({
  fullName: '',
  phone: '+977-98',
  password: '',
  email: '',
  operatorRole: 'DRIVER',
  rfidTag: '',
});

export const CustomersFleetsView: React.FC<{ globalSearch: string }> = ({ globalSearch }) => {
  const { selectedOrgId, hasPermission } = useAuth();
  const canManageCustomers = hasPermission('manage_customers');
  const canManageFleets = hasPermission('manage_fleets');
  const [tab, setTab] = useState<'customers' | 'fleets'>('customers');
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [fleets, setFleets] = useState<FleetSummaryRow[]>([]);
  const [contactFilter, setContactFilter] = useState('');
  const [fleetFilter, setFleetFilter] = useState('');
  const [custModal, setCustModal] = useState(false);
  const [fleetModal, setFleetModal] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Active modals for billing PDFs and authorized fleet operator management
  const [billingCustomer, setBillingCustomer] = useState<{ id: string; name: string } | null>(null);
  const [billingFleet, setBillingFleet] = useState<{ id: string; name: string } | null>(null);
  const [managingFleetId, setManagingFleetId] = useState<string | null>(null);

  const [custForm, setCustForm] = useState({
    fullName: '',
    email: '',
    phone: '+977-98',
    walletBalanceNpr: '1500',
    rfidTag: '',
  });

  const [fleetForm, setFleetForm] = useState({
    name: '',
    companyRegistration: '',
    contactPerson: '',
    contactEmail: '',
    contactPhone: '+977-98',
    creditLimitNpr: '300000',
  });
  const [draftOperators, setDraftOperators] = useState<DraftOperator[]>([createEmptyOperator()]);
  const [visibleOpPasswords, setVisibleOpPasswords] = useState<Record<number, boolean>>({});

  const load = useCallback(async () => {
    const qs = selectedOrgId && selectedOrgId !== 'ALL' ? `?organizationId=${selectedOrgId}` : '';
    try {
      const [cRes, fRes] = await Promise.all([
        apiFetch<{ customers: CustomerRow[] }>(`/customers${qs}`),
        apiFetch<{ fleets: FleetSummaryRow[] }>(`/fleets${qs}`),
      ]);
      setCustomers(cRes.customers);
      setFleets(fRes.fleets);
    } catch {
      // ignore
    }
  }, [selectedOrgId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      await apiFetch('/customers', {
        method: 'POST',
        body: JSON.stringify({
          ...custForm,
          organizationId: selectedOrgId !== 'ALL' ? selectedOrgId : undefined,
        }),
      });
      setCustModal(false);
      setCustForm({ fullName: '', email: '', phone: '+977-98', walletBalanceNpr: '1500', rfidTag: '' });
      setNotice('Customer registered successfully.');
      await load();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to create customer');
    } finally {
      setSaving(false);
    }
  };

  const handleTopUp = async (id: string) => {
    try {
      await apiFetch(`/customers/${id}/wallet-topup`, {
        method: 'POST',
        body: JSON.stringify({ amountNpr: 1000 }),
      });
      setNotice('Added NPR 1,000.00 to customer wallet.');
      await load();
    } catch (err: unknown) {
      setNotice(err instanceof Error ? err.message : 'Top-up failed');
    }
  };

  const updateDraftOperator = (idx: number, patch: Partial<DraftOperator>) => {
    setDraftOperators((prev) => prev.map((op, i) => (i === idx ? { ...op, ...patch } : op)));
  };

  const addDraftOperatorRow = () => {
    setDraftOperators((prev) => [...prev, createEmptyOperator()]);
  };

  const removeDraftOperatorRow = (idx: number) => {
    setDraftOperators((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  };

  const handleCreateFleet = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const populatedOperators = draftOperators.filter(
      (op) => op.fullName.trim() || op.password.trim() || (op.phone.trim() && op.phone.trim() !== '+977-98')
    );

    for (let i = 0; i < populatedOperators.length; i++) {
      const op = populatedOperators[i];
      if (op.fullName.trim().length < 2) {
        setFormError(`Operator #${i + 1}: please enter a full name.`);
        return;
      }
      if (op.phone.trim().length < 7) {
        setFormError(`Operator #${i + 1}: please enter a valid phone number.`);
        return;
      }
      if (op.password.length < 6) {
        setFormError(`Operator #${i + 1}: password must be at least 6 characters.`);
        return;
      }
    }

    setSaving(true);
    try {
      await apiFetch('/fleets', {
        method: 'POST',
        body: JSON.stringify({
          ...fleetForm,
          organizationId: selectedOrgId !== 'ALL' ? selectedOrgId : undefined,
          operators: populatedOperators.map((op) => ({
            fullName: op.fullName.trim(),
            phone: op.phone.trim(),
            password: op.password,
            email: op.email.trim() || undefined,
            operatorRole: op.operatorRole,
            rfidTag: op.rfidTag.trim() || undefined,
          })),
        }),
      });
      setFleetModal(false);
      setFleetForm({
        name: '',
        companyRegistration: '',
        contactPerson: '',
        contactEmail: '',
        contactPhone: '+977-98',
        creditLimitNpr: '300000',
      });
      setDraftOperators([createEmptyOperator()]);
      setVisibleOpPasswords({});
      setNotice(
        populatedOperators.length > 0
          ? `Corporate fleet account created with ${populatedOperators.length} operator account${populatedOperators.length === 1 ? '' : 's'}.`
          : 'Corporate fleet account created.'
      );
      await load();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to create fleet');
    } finally {
      setSaving(false);
    }
  };

  // Filter customers by dedicated email/phone filter AND globalSearch
  const effectiveCustomerQuery = (contactFilter || globalSearch).trim().toLowerCase();
  const filteredCustomers = customers.filter((c) => {
    if (!effectiveCustomerQuery) return true;
    return (
      c.email.toLowerCase().includes(effectiveCustomerQuery) ||
      c.phone.toLowerCase().includes(effectiveCustomerQuery) ||
      c.fullName.toLowerCase().includes(effectiveCustomerQuery) ||
      c.customerCode.toLowerCase().includes(effectiveCustomerQuery) ||
      (c.fleetName ? c.fleetName.toLowerCase().includes(effectiveCustomerQuery) : false)
    );
  });

  const effectiveFleetQuery = (fleetFilter || globalSearch).trim().toLowerCase();
  const filteredFleets = fleets.filter((f) => {
    if (!effectiveFleetQuery) return true;
    const matchesFleet =
      f.name.toLowerCase().includes(effectiveFleetQuery) ||
      f.companyRegistration.toLowerCase().includes(effectiveFleetQuery) ||
      f.contactEmail.toLowerCase().includes(effectiveFleetQuery) ||
      f.contactPhone.toLowerCase().includes(effectiveFleetQuery) ||
      f.contactPerson.toLowerCase().includes(effectiveFleetQuery);
    const matchesOp = f.operators.some(
      (op) =>
        op.fullName.toLowerCase().includes(effectiveFleetQuery) ||
        op.phone.toLowerCase().includes(effectiveFleetQuery) ||
        op.operatorCode.toLowerCase().includes(effectiveFleetQuery)
    );
    return matchesFleet || matchesOp;
  });

  const activeManagingFleet = managingFleetId
    ? fleets.find((f) => f.id === managingFleetId) || null
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            EV Customers, RFID Cards &amp; Corporate Fleets
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {customers.length} registered drivers · {fleets.length} corporate EV fleet accounts
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('customers')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === 'customers'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Customers ({customers.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('fleets')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === 'fleets'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Corporate Fleets ({fleets.length})
            </button>
          </div>

          {((tab === 'customers' && canManageCustomers) ||
            (tab === 'fleets' && canManageFleets)) && (
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                if (tab === 'customers') {
                  setCustModal(true);
                } else {
                  setDraftOperators([createEmptyOperator()]);
                  setFleetModal(true);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white whitespace-nowrap transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{tab === 'customers' ? 'Add Customer' : 'Add Fleet'}</span>
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="px-4 py-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-emerald-700 dark:text-emerald-300">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {tab === 'customers' ? (
        <div className="space-y-4">
          {/* Customer Contact Email / Phone Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={contactFilter}
                onChange={(e) => setContactFilter(e.target.value)}
                placeholder="Filter customers by contact email, phone number, name, or ID..."
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500/30"
              />
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Showing <strong className="text-slate-900 dark:text-white">{filteredCustomers.length}</strong> of{' '}
                {customers.length} customers
              </span>
              {contactFilter && (
                <button
                  type="button"
                  onClick={() => setContactFilter('')}
                  className="text-red-600 dark:text-red-400 hover:underline font-medium"
                >
                  Clear filter
                </button>
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Contact Email &amp; Phone</th>
                    <th className="py-3 px-4">RFID / Vehicles</th>
                    <th className="py-3 px-4 text-right">Sessions &amp; Billed</th>
                    <th className="py-3 px-4 text-right">Wallet Balance</th>
                    <th className="py-3 px-4 text-right">Billing &amp; Wallet</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500">
                        {effectiveCustomerQuery
                          ? `No customers match "${effectiveCustomerQuery}".`
                          : 'No customers registered yet.'}
                      </td>
                    </tr>
                  ) : (
                    filteredCustomers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900 dark:text-white">{c.fullName}</div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {c.customerCode}
                            {c.fleetName ? ` · Fleet: ${c.fleetName}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                          <div>{c.email}</div>
                          <div className="font-mono text-[11px] text-slate-400">{c.phone}</div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                          <div className="font-mono text-[11px]">
                            {c.rfidTokens.length > 0 ? c.rfidTokens.map((r) => r.idTag).join(', ') : 'No RFID'}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {c.vehicles.length > 0
                              ? c.vehicles.map((v) => `${v.make} ${v.model} (${v.plateNumber})`).join(', ')
                              : 'No vehicle linked'}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {formatNpr(c.totalBilledNpr ?? 0)}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {c.sessionCount ?? 0} sessions · {(c.totalEnergyKwh ?? 0).toFixed(1)} kWh
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">
                          {formatNpr(c.walletBalanceNpr)}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setBillingCustomer({ id: c.id, name: c.fullName })}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-300 font-medium whitespace-nowrap transition-colors"
                            >
                              <FileText className="w-3 h-3" />
                              <span>Bills &amp; PDF</span>
                            </button>
                            {canManageCustomers && (
                              <button
                                type="button"
                                onClick={() => handleTopUp(c.id)}
                                className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 hover:underline font-medium whitespace-nowrap"
                              >
                                <Wallet className="w-3 h-3" /> +NPR 1,000
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Corporate Fleet Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={fleetFilter}
                onChange={(e) => setFleetFilter(e.target.value)}
                placeholder="Filter fleets by company name, email, contact phone, or operator phone..."
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500/30"
              />
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Showing <strong className="text-slate-900 dark:text-white">{filteredFleets.length}</strong> corporate fleets
            </div>
          </div>

          {filteredFleets.length === 0 ? (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
              {effectiveFleetQuery
                ? `No corporate fleets match "${effectiveFleetQuery}".`
                : 'No corporate fleets registered yet.'}
            </div>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredFleets.map((f) => {
              const activeOps = f.operators.filter((op) => op.status === 'ACTIVE');
              return (
                <div
                  key={f.id}
                  className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div>
                      <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        {f.name}
                      </h3>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Reg: {f.companyRegistration} · {f.contactPerson}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {f.contactEmail} · {f.contactPhone}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div>
                        <div className="text-slate-500">Credit Limit</div>
                        <div className="font-mono font-semibold tabular-nums">
                          {formatNpr(f.creditLimitNpr)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Fleet Energy</div>
                        <div className="font-mono font-semibold tabular-nums">
                          {f.totalEnergyKwh.toFixed(1)} kWh
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Active Operators</div>
                        <div className="font-mono font-semibold tabular-nums">
                          {f.activeOperatorCount} operator{f.activeOperatorCount === 1 ? '' : 's'} ·{' '}
                          {f.vehicleCount} EVs
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Consolidated Billed</div>
                        <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                          {formatNpr(f.totalSpendNpr)}
                        </div>
                      </div>
                    </div>

                    {/* Active Operator Phone Preview */}
                    <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                      {activeOps.length > 0 ? (
                        <div className="space-y-1">
                          <div className="font-medium text-slate-600 dark:text-slate-300">
                            Assigned Fleet Operators ({activeOps.length})
                          </div>
                          {activeOps.slice(0, 3).map((op) => (
                            <div
                              key={op.id}
                              className="flex items-center justify-between gap-2 font-mono text-[11px]"
                            >
                              <span className="truncate text-slate-700 dark:text-slate-300">
                                {op.fullName} · {op.phone}
                              </span>
                              <span className="shrink-0 text-slate-500">
                                {formatNpr(op.totalBilledNpr)}
                              </span>
                            </div>
                          ))}
                          {activeOps.length > 3 && (
                            <div className="text-[10px] text-slate-400">
                              +{activeOps.length - 3} more operator{activeOps.length - 3 === 1 ? '' : 's'}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span>No individual operators assigned yet.</span>
                      )}
                    </div>
                  </div>

                  {/* Fleet Action Buttons */}
                  <div className="flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                    {canManageFleets && (
                      <button
                        type="button"
                        onClick={() => setManagingFleetId(f.id)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>Manage Operators</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setBillingFleet({ id: f.id, name: f.name })}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-red-600 dark:hover:bg-red-700 text-white transition-colors whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Billing PDF</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          )}
        </div>
      )}

      {/* Customer Registration Modal */}
      {custModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-bold">Register EV Customer</h3>
              <button type="button" onClick={() => setCustModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            {formError && (
              <div className="mb-3 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {formError}
              </div>
            )}
            <form onSubmit={handleCreateCustomer} className="space-y-3 text-xs">
              <input
                required
                placeholder="Full Name"
                value={custForm.fullName}
                onChange={(e) => setCustForm({ ...custForm, fullName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="email"
                required
                placeholder="Email"
                value={custForm.email}
                onChange={(e) => setCustForm({ ...custForm, email: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                required
                placeholder="Phone (+977-98...)"
                value={custForm.phone}
                onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  placeholder="Initial Wallet (NPR)"
                  value={custForm.walletBalanceNpr}
                  onChange={(e) => setCustForm({ ...custForm, walletBalanceNpr: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <input
                  placeholder="RFID Tag (optional)"
                  value={custForm.rfidTag}
                  onChange={(e) => setCustForm({ ...custForm, rfidTag: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCustModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Corporate Fleet Registration Modal (with Multiple Operator Phones & Passwords) */}
      {fleetModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[90vh] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Create Corporate Fleet Account
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Assign multiple operator phone numbers and passwords; all individual usage bills consolidate into this fleet.
                </p>
              </div>
              <button type="button" onClick={() => setFleetModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateFleet} className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
              {formError && (
                <div className="px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}

              {/* Fleet Company Details */}
              <div className="space-y-3">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  1. Corporate Fleet Details
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    required
                    placeholder="Company / Fleet Name *"
                    value={fleetForm.name}
                    onChange={(e) => setFleetForm({ ...fleetForm, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    required
                    placeholder="OCR / PAN / VAT Registration No. *"
                    value={fleetForm.companyRegistration}
                    onChange={(e) =>
                      setFleetForm({ ...fleetForm, companyRegistration: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    required
                    placeholder="Fleet Manager Name *"
                    value={fleetForm.contactPerson}
                    onChange={(e) => setFleetForm({ ...fleetForm, contactPerson: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    type="email"
                    required
                    placeholder="Primary Billing Email *"
                    value={fleetForm.contactEmail}
                    onChange={(e) => setFleetForm({ ...fleetForm, contactEmail: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    required
                    placeholder="Primary Office Phone *"
                    value={fleetForm.contactPhone}
                    onChange={(e) => setFleetForm({ ...fleetForm, contactPhone: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
                <div className="max-w-xs">
                  <label className="block text-[11px] text-slate-500 mb-1">
                    Corporate Credit Limit (NPR) *
                  </label>
                  <input
                    type="number"
                    required
                    min={1000}
                    value={fleetForm.creditLimitNpr}
                    onChange={(e) => setFleetForm({ ...fleetForm, creditLimitNpr: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
              </div>

              {/* Multi-Operator Phone Numbers & Passwords */}
              <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      2. Fleet Operators — Multiple Phone Numbers &amp; Passwords
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Each operator operates separately with their own phone &amp; password; all billed amounts add to this fleet.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addDraftOperatorRow}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Operator Phone</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {draftOperators.map((op, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          Operator #{idx + 1}
                        </span>
                        {draftOperators.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeDraftOperatorRow(idx)}
                            className="inline-flex items-center gap-1 text-[11px] text-red-600 dark:text-red-400 hover:underline"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove row</span>
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <input
                          placeholder="Operator Full Name"
                          value={op.fullName}
                          onChange={(e) => updateDraftOperator(idx, { fullName: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                        <input
                          placeholder="Phone (+977-98...)"
                          value={op.phone}
                          onChange={(e) => updateDraftOperator(idx, { phone: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                        />
                        <div className="relative">
                          <input
                            type={visibleOpPasswords[idx] ? 'text' : 'password'}
                            placeholder="Password (min 6 chars)"
                            value={op.password}
                            onChange={(e) => updateDraftOperator(idx, { password: e.target.value })}
                            className="w-full pl-2.5 pr-8 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setVisibleOpPasswords((prev) => ({ ...prev, [idx]: !prev[idx] }))
                            }
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          >
                            {visibleOpPasswords[idx] ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <select
                          value={op.operatorRole}
                          onChange={(e) =>
                            updateDraftOperator(idx, {
                              operatorRole: e.target.value as 'DRIVER' | 'DISPATCHER' | 'FLEET_ADMIN',
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="DRIVER">Role: Fleet Driver</option>
                          <option value="DISPATCHER">Role: Dispatcher</option>
                          <option value="FLEET_ADMIN">Role: Fleet Admin</option>
                        </select>
                        <input
                          type="email"
                          placeholder="Email (optional)"
                          value={op.email}
                          onChange={(e) => updateDraftOperator(idx, { email: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                        <input
                          placeholder="RFID Tag (optional)"
                          value={op.rfidTag}
                          onChange={(e) => updateDraftOperator(idx, { rfidTag: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setFleetModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
                >
                  {saving ? 'Creating Fleet...' : 'Save Corporate Fleet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer Billing & PDF Tax Invoice Modal */}
      {billingCustomer && (
        <CustomerBillingModal
          customerId={billingCustomer.id}
          customerName={billingCustomer.name}
          onClose={() => setBillingCustomer(null)}
        />
      )}

      {/* Corporate Fleet Daily/Monthly/Yearly Billing PDF Modal */}
      {billingFleet && (
        <FleetBillingModal
          fleetId={billingFleet.id}
          fleetName={billingFleet.name}
          onClose={() => setBillingFleet(null)}
        />
      )}

      {/* Authorized Corporate Fleet Operators Management Modal */}
      {activeManagingFleet && (
        <FleetMembersModal
          fleet={activeManagingFleet}
          onClose={() => setManagingFleetId(null)}
          onUpdated={async (msg) => {
            setNotice(msg);
            await load();
          }}
        />
      )}
    </div>
  );
};
