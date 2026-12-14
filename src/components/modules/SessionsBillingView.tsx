import React, { useCallback, useEffect, useState } from 'react';
import { Download, Square, Plus, CreditCard, RotateCcw, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { exportRowsToCsv, formatDuration, formatNpr, formatNst } from '../../lib/format';
import { useAuth } from '../../context/AuthContext';

interface SessionRow {
  id: string;
  stationName: string;
  chargerCode: string;
  connectorNumber: number;
  connectorType: string;
  idTag: string;
  status: string;
  startTime: string;
  endTime: string | null;
  energyDeliveredKwh: string;
  peakPowerKw: string;
  durationSeconds: number;
  energyChargeNpr: string;
  serviceFeeNpr: string;
  taxAmountNpr: string;
  totalAmountNpr: string;
  stopReason: string | null;
  isDemo: boolean;
}

interface TariffRow {
  id: string;
  name: string;
  tariffScope: string;
  pricePerKwh: string;
  fixedSessionFee: string;
  timePricePerMin: string;
  serviceFeePercent: string;
  taxPercent: string;
  todPeakMultiplier: string;
  todPeakStartHour: number;
  todPeakEndHour: number;
  version: number;
  isActive: boolean;
}

interface PaymentRow {
  id: string;
  invoiceNumber: string;
  sessionId: string | null;
  amountNpr: string;
  gatewayFeeNpr: string;
  taxAmountNpr: string;
  paymentMethod: string;
  gatewayProvider: string;
  transactionRef: string;
  status: string;
  refundedAmountNpr: string;
  refundReason: string | null;
  createdAt: string;
}

export const SessionsBillingView: React.FC<{
  mode: 'sessions' | 'tariffs';
  globalSearch: string;
  refreshSignal: number;
}> = ({ mode, globalSearch, refreshSignal }) => {
  const { selectedOrgId, hasPermission } = useAuth();
  const canManageSessions = hasPermission('manage_sessions');
  const canManageFinancials = hasPermission('manage_financials');
  const canManageTariffs = canManageFinancials;
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [tariffs, setTariffs] = useState<TariffRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'COMPLETED'>('ALL');
  const [message, setMessage] = useState<string | null>(null);

  const [tariffModalOpen, setTariffModalOpen] = useState(false);
  const [payModalOpen, setPayModalOpen] = useState(false);

  const [tariffForm, setTariffForm] = useState({
    name: '',
    tariffScope: 'STANDARD',
    pricePerKwh: '20.00',
    fixedSessionFee: '25.00',
    timePricePerMin: '0.00',
    serviceFeePercent: '3.00',
    taxPercent: '13.00',
    todPeakMultiplier: '1.15',
  });

  const [payForm, setPayForm] = useState({
    amountNpr: '850.00',
    paymentMethod: 'SIMULATED_ESEWA',
    simulateOutcome: 'COMPLETED',
  });

  const load = useCallback(async () => {
    const qs = selectedOrgId && selectedOrgId !== 'ALL' ? `?organizationId=${selectedOrgId}` : '';
    try {
      const [sRes, tRes, pRes] = await Promise.all([
        apiFetch<{ sessions: SessionRow[] }>(`/sessions${qs}`),
        apiFetch<{ tariffs: TariffRow[] }>(`/tariffs${qs}`),
        apiFetch<{ payments: PaymentRow[] }>(`/payments${qs}`),
      ]);
      setSessions(sRes.sessions);
      setTariffs(tRes.tariffs);
      setPayments(pRes.payments);
    } catch {
      // ignore
    }
  }, [selectedOrgId]);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const handleStopSession = async (sessionId: string) => {
    setMessage(null);
    try {
      const res = await apiFetch<{
        bill: { energyKwh: number; totalAmountNpr: number };
      }>(`/sessions/${sessionId}/stop`, { method: 'POST' });
      setMessage(
        `Session stopped & reconciled: ${res.bill.energyKwh.toFixed(2)} kWh · Final bill ${formatNpr(res.bill.totalAmountNpr)} (invoice created).`
      );
      await load();
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : 'Unable to stop session');
    }
  };

  const handleCreateTariff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/tariffs', {
        method: 'POST',
        body: JSON.stringify({
          ...tariffForm,
          organizationId: selectedOrgId !== 'ALL' ? selectedOrgId : undefined,
        }),
      });
      setTariffModalOpen(false);
      setTariffForm({ ...tariffForm, name: '' });
      setMessage('New NPR tariff saved.');
      await load();
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : 'Failed to create tariff');
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ payment: PaymentRow }>('/payments', {
        method: 'POST',
        body: JSON.stringify({
          ...payForm,
          organizationId: selectedOrgId !== 'ALL' ? selectedOrgId : undefined,
        }),
      });
      setPayModalOpen(false);
      setMessage(
        `Payment ${res.payment.invoiceNumber} recorded with status ${res.payment.status}.`
      );
      await load();
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : 'Payment failed');
    }
  };

  const handleRefund = async (paymentId: string) => {
    try {
      await apiFetch(`/payments/${paymentId}/refund`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Operator billing adjustment refund' }),
      });
      setMessage('Refund recorded on immutable payment ledger.');
      await load();
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : 'Refund failed');
    }
  };

  const filteredSessions = sessions.filter((s) => {
    if (statusFilter === 'ACTIVE' && s.status !== 'ACTIVE') return false;
    if (statusFilter === 'COMPLETED' && s.status === 'ACTIVE') return false;
    if (globalSearch.trim()) {
      const q = globalSearch.toLowerCase();
      return (
        s.stationName.toLowerCase().includes(q) ||
        s.chargerCode.toLowerCase().includes(q) ||
        s.idTag.toLowerCase().includes(q)
      );
    }
    return true;
  });

  if (mode === 'sessions') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Charging Sessions &amp; Meter Reconciliation
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {sessions.filter((s) => s.status === 'ACTIVE').length} active sessions · Stored in UTC, displayed in Nepal Standard Time (NST)
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
              {(['ALL', 'ACTIVE', 'COMPLETED'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setStatusFilter(f)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                    statusFilter === f
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {f === 'ALL' ? 'All' : f === 'ACTIVE' ? 'Active' : 'Completed'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  'prime-charge-sessions.csv',
                  filteredSessions.map((s) => ({
                    SessionID: s.id,
                    Station: s.stationName,
                    Charger: s.chargerCode,
                    Connector: `${s.connectorType} #${s.connectorNumber}`,
                    Status: s.status,
                    StartNST: formatNst(s.startTime),
                    EnergyKWh: s.energyDeliveredKwh,
                    PeakKW: s.peakPowerKw,
                    TotalNPR: s.totalAmountNpr,
                  }))
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {message && (
          <div className="px-4 py-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
            {message}
          </div>
        )}

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                  <th className="py-3 px-4 font-medium">Start Time (NST)</th>
                  <th className="py-3 px-4 font-medium">Station / Charger</th>
                  <th className="py-3 px-4 font-medium">IdTag / Gun</th>
                  <th className="py-3 px-4 font-medium text-right">Energy (kWh)</th>
                  <th className="py-3 px-4 font-medium text-right">Duration</th>
                  <th className="py-3 px-4 font-medium text-right">Total Bill (NPR)</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredSessions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      No charging sessions recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredSessions.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatNst(s.startTime)}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-white">
                          {s.stationName}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{s.chargerCode}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                        {s.idTag} · {s.connectorType} #{s.connectorNumber}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                        {Number(s.energyDeliveredKwh).toFixed(2)} kWh
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                        {formatDuration(s.durationSeconds)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {formatNpr(s.totalAmountNpr)}
                      </td>
                      <td className="py-2.5 px-4 font-semibold">
                        <span
                          className={
                            s.status === 'ACTIVE'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }
                        >
                          {s.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {s.status === 'ACTIVE' && canManageSessions ? (
                          <button
                            type="button"
                            onClick={() => handleStopSession(s.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-medium whitespace-nowrap"
                          >
                            <Square className="w-3 h-3" /> Stop &amp; Bill
                          </button>
                        ) : (
                          <span className="text-slate-400 font-mono">
                            VAT {formatNpr(s.taxAmountNpr)}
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
    );
  }

  // MODE === 'tariffs' (Tariff Engine + Payments Ledger)
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Tariff Engine &amp; Payments Ledger (NPR)
        </h1>

        <div className="flex items-center gap-2.5">
          {canManageTariffs && (
            <button
              type="button"
              onClick={() => setTariffModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" /> New NPR Tariff
            </button>
          )}
          {canManageFinancials && (
            <button
              type="button"
              onClick={() => setPayModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
            >
              <CreditCard className="w-3.5 h-3.5" /> Record Payment
            </button>
          )}
        </div>
      </div>

      {message && (
        <div className="px-4 py-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
          {message}
        </div>
      )}

      {/* Active NPR Tariffs */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-sm font-semibold">Configured Charging Tariffs</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                <th className="py-2.5 px-4">Tariff Name</th>
                <th className="py-2.5 px-4">Scope</th>
                <th className="py-2.5 px-4 text-right">NPR / kWh</th>
                <th className="py-2.5 px-4 text-right">Fixed Fee</th>
                <th className="py-2.5 px-4 text-right">Service / VAT</th>
                <th className="py-2.5 px-4 text-right">ToD Peak</th>
                <th className="py-2.5 px-4 text-right">Version</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {tariffs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No charging tariffs configured yet.
                  </td>
                </tr>
              ) : (
                tariffs.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white">{t.name}</td>
                    <td className="py-2.5 px-4 text-slate-500">{t.tariffScope}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">
                      NPR {Number(t.pricePerKwh).toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      NPR {Number(t.fixedSessionFee).toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {Number(t.serviceFeePercent)}% / {Number(t.taxPercent)}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {Number(t.todPeakMultiplier)}x ({t.todPeakStartHour}:00–{t.todPeakEndHour}:00)
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono">v{t.version}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payments & Invoices Ledger */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-sm font-semibold">
            Invoices, Payments &amp; Refunds Ledger ({payments.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                <th className="py-2.5 px-4">Invoice / Ref</th>
                <th className="py-2.5 px-4">Date (NST)</th>
                <th className="py-2.5 px-4">Method &amp; Gateway</th>
                <th className="py-2.5 px-4 text-right">Amount (NPR)</th>
                <th className="py-2.5 px-4 text-right">VAT / Fee</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No payment transactions recorded yet.
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 px-4 font-mono">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {p.invoiceNumber}
                      </div>
                      <div className="text-[11px] text-slate-400">{p.transactionRef}</div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {formatNst(p.createdAt)}
                    </td>
                    <td className="py-2.5 px-4">
                      <div>{p.paymentMethod}</div>
                      <div className="text-[11px] text-slate-400">{p.gatewayProvider}</div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">
                      {formatNpr(p.amountNpr)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-500 tabular-nums">
                      {formatNpr(p.taxAmountNpr)} / {formatNpr(p.gatewayFeeNpr)}
                    </td>
                    <td className="py-2.5 px-4 font-semibold">
                      <span
                        className={
                          p.status === 'COMPLETED'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : p.status === 'PENDING'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-red-700 dark:text-red-400'
                        }
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {p.status === 'COMPLETED' && canManageFinancials && (
                        <button
                          type="button"
                          onClick={() => handleRefund(p.id)}
                          className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 hover:underline font-medium"
                        >
                          <RotateCcw className="w-3 h-3" /> Refund
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Tariff Modal */}
      {tariffModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-bold">Create NPR Charging Tariff</h3>
              <button type="button" onClick={() => setTariffModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateTariff} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Tariff Name *</label>
                <input
                  required
                  value={tariffForm.name}
                  onChange={(e) => setTariffForm({ ...tariffForm, name: e.target.value })}
                  placeholder="Kathmandu Night Off-Peak DC"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Price per kWh (NPR)</label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={tariffForm.pricePerKwh}
                    onChange={(e) => setTariffForm({ ...tariffForm, pricePerKwh: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Fixed Session Fee (NPR)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={tariffForm.fixedSessionFee}
                    onChange={(e) => setTariffForm({ ...tariffForm, fixedSessionFee: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Service Fee (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={tariffForm.serviceFeePercent}
                    onChange={(e) => setTariffForm({ ...tariffForm, serviceFeePercent: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">VAT / Tax (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={tariffForm.taxPercent}
                    onChange={(e) => setTariffForm({ ...tariffForm, taxPercent: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTariffModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium"
                >
                  Save Tariff
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Payment Modal */}
      {payModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-bold">Record Payment</h3>
              <button type="button" onClick={() => setPayModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Amount (NPR)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={payForm.amountNpr}
                  onChange={(e) => setPayForm({ ...payForm, amountNpr: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Payment Method</label>
                <select
                  value={payForm.paymentMethod}
                  onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="SIMULATED_ESEWA">eSewa</option>
                  <option value="SIMULATED_KHALTI">Khalti</option>
                  <option value="WALLET">Prime Wallet Balance</option>
                  <option value="SIMULATED_CARD">Debit/Credit Card</option>
                  <option value="FLEET_INVOICE">Corporate Fleet Monthly Invoice</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Settlement Status</label>
                <select
                  value={payForm.simulateOutcome}
                  onChange={(e) => setPayForm({ ...payForm, simulateOutcome: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="COMPLETED">Completed</option>
                  <option value="PENDING">Pending Settlement</option>
                  <option value="FAILED">Failed</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium"
                >
                  Process Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
