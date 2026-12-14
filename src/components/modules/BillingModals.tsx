import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  FileText,
  Lock,
  ShieldAlert,
  ShieldCheck,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatNpr, formatNst } from '../../lib/format';
import {
  type CustomerBillingReportData,
  type FleetBillingReportData,
  downloadCustomerBillingPdf,
  downloadFleetBillingPdf,
} from '../../lib/billingPdf';
import { useAuth } from '../../context/AuthContext';

export interface FleetOperatorRow {
  id: string;
  operatorCode: string;
  fullName: string;
  phone: string;
  email: string | null;
  operatorRole: string;
  status: string;
  addedByEmail: string;
  authorizationNote: string | null;
  removedByEmail: string | null;
  removalReason: string | null;
  removedAt: string | null;
  createdAt: string;
  sessionCount: number;
  totalEnergyKwh: number;
  totalBilledNpr: number;
}

export interface FleetSummaryRow {
  id: string;
  name: string;
  companyRegistration: string;
  contactPerson: string;
  contactEmail: string;
  contactPhone: string;
  creditLimitNpr: string;
  balanceNpr: string;
  status: string;
  vehicleCount: number;
  activeOperatorCount: number;
  totalOperatorCount: number;
  operators: FleetOperatorRow[];
  sessionCount: number;
  totalEnergyKwh: number;
  totalTaxNpr: number;
  totalSpendNpr: number;
}

function getTodayNstParts(): { date: string; month: string; year: string } {
  const nst = new Date(Date.now() + (5 * 60 + 45) * 60 * 1000);
  const year = String(nst.getUTCFullYear());
  const month = String(nst.getUTCMonth() + 1).padStart(2, '0');
  const day = String(nst.getUTCDate()).padStart(2, '0');
  return { date: `${year}-${month}-${day}`, month: `${year}-${month}`, year };
}

// ==================== 1. CUSTOMER TAX BILLING & PDF MODAL ====================
export const CustomerBillingModal: React.FC<{
  customerId: string;
  customerName: string;
  onClose: () => void;
}> = ({ customerId, customerName, onClose }) => {
  const [report, setReport] = useState<CustomerBillingReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const qs = params.toString() ? `?${params.toString()}` : '';
      const data = await apiFetch<CustomerBillingReportData>(
        `/customers/${customerId}/billing-report${qs}`
      );
      setReport(data);
      setSelectedIds(data.sessions.map((s) => s.sessionId));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load customer billing statement.');
    } finally {
      setLoading(false);
    }
  }, [customerId, fromDate, toDate]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const toggleSelect = (sessionId: string) => {
    setSelectedIds((prev) =>
      prev.includes(sessionId) ? prev.filter((id) => id !== sessionId) : [...prev, sessionId]
    );
  };

  const toggleSelectAll = () => {
    if (!report) return;
    if (selectedIds.length === report.sessions.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(report.sessions.map((s) => s.sessionId));
    }
  };

  const chosenSessions = report
    ? report.sessions.filter((s) => selectedIds.includes(s.sessionId))
    : [];
  const selectedSubtotal = chosenSessions.reduce((a, s) => a + s.taxableSubtotalNpr, 0);
  const selectedVat = chosenSessions.reduce((a, s) => a + s.taxAmountNpr, 0);
  const selectedTotal = chosenSessions.reduce((a, s) => a + s.totalAmountNpr, 0);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[90vh] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Customer Tax Bills &amp; Invoices — {customerName}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Download consolidated group bills or individual session tax invoices with Nepal 13% VAT breakdown
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Date Filter & Group Download Action Bar */}
          <div className="flex flex-wrap items-end justify-between gap-3 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="flex flex-wrap items-end gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date (NST)</label>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date (NST)</label>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                />
              </div>
              {(fromDate || toDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setFromDate('');
                    setToDate('');
                  }}
                  className="px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:underline"
                >
                  Clear dates
                </button>
              )}
            </div>

            <button
              type="button"
              disabled={!report || chosenSessions.length === 0}
              onClick={() => report && downloadCustomerBillingPdf(report, 'group', selectedIds)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                Download Group Bill PDF ({chosenSessions.length}{' '}
                {chosenSessions.length === 1 ? 'Session' : 'Sessions'})
              </span>
            </button>
          </div>

          {error && (
            <div className="px-4 py-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Loading customer billing statement...
            </div>
          ) : report ? (
            <>
              {/* Customer Metadata & Tax Totals */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50">
                  <div className="text-[11px] text-slate-500">Selected Sessions</div>
                  <div className="text-lg font-mono font-bold tabular-nums mt-0.5 text-slate-900 dark:text-white">
                    {chosenSessions.length} / {report.sessions.length}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate mt-0.5">
                    {report.customer.email} · {report.customer.phone}
                  </div>
                </div>
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50">
                  <div className="text-[11px] text-slate-500">Taxable Subtotal</div>
                  <div className="text-lg font-mono font-bold tabular-nums mt-0.5 text-slate-900 dark:text-white">
                    {formatNpr(selectedSubtotal)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Energy + Fixed + Service</div>
                </div>
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50">
                  <div className="text-[11px] text-slate-500">Nepal VAT (13%)</div>
                  <div className="text-lg font-mono font-bold tabular-nums mt-0.5 text-slate-900 dark:text-white">
                    {formatNpr(selectedVat)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Statutory Tax Included</div>
                </div>
                <div className="p-3.5 rounded-lg border border-slate-900 dark:border-red-900/60 bg-slate-900 text-white">
                  <div className="text-[11px] text-slate-300">Grand Total (Incl. VAT)</div>
                  <div className="text-lg font-mono font-bold tabular-nums mt-0.5">
                    {formatNpr(selectedTotal)}
                  </div>
                  <div className="text-[11px] text-slate-300 mt-0.5">
                    Wallet: {formatNpr(report.customer.walletBalanceNpr)}
                  </div>
                </div>
              </div>

              {/* Sessions Table with Individual Session PDF Download */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-slate-500">
                        <th className="py-2.5 px-3 w-8">
                          <input
                            type="checkbox"
                            checked={
                              report.sessions.length > 0 &&
                              selectedIds.length === report.sessions.length
                            }
                            onChange={toggleSelectAll}
                            aria-label="Select all sessions"
                            className="accent-red-600 rounded"
                          />
                        </th>
                        <th className="py-2.5 px-3">Invoice / Date (NST)</th>
                        <th className="py-2.5 px-3">Station &amp; Charger</th>
                        <th className="py-2.5 px-3 text-right">Energy</th>
                        <th className="py-2.5 px-3 text-right">Subtotal</th>
                        <th className="py-2.5 px-3 text-right">VAT 13%</th>
                        <th className="py-2.5 px-3 text-right">Total NPR</th>
                        <th className="py-2.5 px-3 text-right">Individual Bill</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {report.sessions.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-slate-500">
                            No charging sessions found for this customer in the selected date range.
                          </td>
                        </tr>
                      ) : (
                        report.sessions.map((s) => (
                          <tr
                            key={s.sessionId}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-2.5 px-3">
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(s.sessionId)}
                                onChange={() => toggleSelect(s.sessionId)}
                                aria-label={`Select session ${s.invoiceNumber}`}
                                className="accent-red-600 rounded"
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-mono font-semibold text-slate-900 dark:text-white">
                                {s.invoiceNumber}
                              </div>
                              <div className="text-[11px] text-slate-400 font-mono">
                                {formatNst(s.startTime)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-medium text-slate-800 dark:text-slate-200">
                                {s.stationName}
                              </div>
                              <div className="text-[11px] text-slate-400 font-mono">
                                {s.chargerCode} · {s.connectorType}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {s.energyKwh.toFixed(2)} kWh
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {formatNpr(s.taxableSubtotalNpr)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {formatNpr(s.taxAmountNpr)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                              {formatNpr(s.totalAmountNpr)}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  downloadCustomerBillingPdf(report, 'single', [s.sessionId])
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-red-50 hover:border-red-300 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-300 font-medium whitespace-nowrap transition-colors"
                              >
                                <FileText className="w-3 h-3" />
                                <span>Session PDF</span>
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};

// ==================== 2. CORPORATE FLEET BILLING REPORT PDF MODAL ====================
export const FleetBillingModal: React.FC<{
  fleetId: string;
  fleetName: string;
  onClose: () => void;
}> = ({ fleetId, fleetName, onClose }) => {
  const defaults = getTodayNstParts();
  const [period, setPeriod] = useState<'daily' | 'monthly' | 'yearly'>('monthly');
  const [dateValue, setDateValue] = useState(defaults.month);
  const [report, setReport] = useState<FleetBillingReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const handleChangePeriod = (next: 'daily' | 'monthly' | 'yearly') => {
    setPeriod(next);
    if (next === 'daily') setDateValue(defaults.date);
    else if (next === 'monthly') setDateValue(defaults.month);
    else setDateValue(defaults.year);
  };

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ period, date: dateValue }).toString();
      const data = await apiFetch<FleetBillingReportData>(
        `/fleets/${fleetId}/billing-report?${qs}`
      );
      setReport(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load fleet billing report.');
    } finally {
      setLoading(false);
    }
  }, [fleetId, period, dateValue]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const currentYear = Number(defaults.year);
  const yearOptions = Array.from({ length: 6 }, (_, i) => String(currentYear - i));

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[90vh] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Corporate Fleet Billing Statement — {fleetName}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Consolidated Daily, Monthly, and Yearly billing PDF across all fleet operators with Nepal 13% VAT
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Period Controls & PDF Download */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
                {(['daily', 'monthly', 'yearly'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => handleChangePeriod(p)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                      period === p
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>

              {period === 'daily' && (
                <input
                  type="date"
                  value={dateValue}
                  onChange={(e) => setDateValue(e.target.value)}
                  className="px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              )}
              {period === 'monthly' && (
                <input
                  type="month"
                  value={dateValue}
                  onChange={(e) => setDateValue(e.target.value)}
                  className="px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              )}
              {period === 'yearly' && (
                <select
                  value={dateValue}
                  onChange={(e) => setDateValue(e.target.value)}
                  className="px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      Year {y}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <button
              type="button"
              disabled={!report || loading}
              onClick={() => report && downloadFleetBillingPdf(report)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download {period.charAt(0).toUpperCase() + period.slice(1)} Billing PDF</span>
            </button>
          </div>

          {error && (
            <div className="px-4 py-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Calculating consolidated fleet statement...
            </div>
          ) : report ? (
            <>
              {/* KPI Summary Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">Sessions ({report.periodValue})</div>
                  <div className="text-lg font-mono font-bold tabular-nums mt-0.5">
                    {report.summary.sessionCount}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {report.summary.totalEnergyKwh.toFixed(2)} kWh delivered
                  </div>
                </div>
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">Taxable Subtotal</div>
                  <div className="text-lg font-mono font-bold tabular-nums mt-0.5">
                    {formatNpr(report.summary.taxableSubtotalNpr)}
                  </div>
                  <div className="text-[11px] text-slate-400">Before VAT</div>
                </div>
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">Nepal VAT (13%)</div>
                  <div className="text-lg font-mono font-bold tabular-nums mt-0.5">
                    {formatNpr(report.summary.taxAmountNpr)}
                  </div>
                  <div className="text-[11px] text-slate-400">Statutory Tax</div>
                </div>
                <div className="p-3.5 rounded-lg border border-slate-900 dark:border-red-900/60 bg-slate-900 text-white">
                  <div className="text-[11px] text-slate-300">Consolidated Fleet Total</div>
                  <div className="text-lg font-mono font-bold tabular-nums mt-0.5">
                    {formatNpr(report.summary.grandTotalNpr)}
                  </div>
                  <div className="text-[11px] text-slate-300">Incl. 13% VAT</div>
                </div>
              </div>

              {/* Per-Operator Consolidated Breakdown */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Individual Operator Spend (Consolidated to Fleet Bill)
                </h4>
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-slate-500">
                        <th className="py-2.5 px-3">Operator</th>
                        <th className="py-2.5 px-3">Phone</th>
                        <th className="py-2.5 px-3">Role / Status</th>
                        <th className="py-2.5 px-3 text-right">Sessions</th>
                        <th className="py-2.5 px-3 text-right">Energy</th>
                        <th className="py-2.5 px-3 text-right">Total Billed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {report.operatorBreakdown.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-5 text-center text-slate-500">
                            No operator activity recorded for this period.
                          </td>
                        </tr>
                      ) : (
                        report.operatorBreakdown.map((op) => (
                          <tr key={`${op.operatorCode}-${op.phone}`}>
                            <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">
                              {op.fullName}{' '}
                              <span className="font-mono text-[11px] text-slate-400">
                                ({op.operatorCode})
                              </span>
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-300">
                              {op.phone}
                            </td>
                            <td className="py-2 px-3 text-slate-500">
                              {op.role} ·{' '}
                              <span
                                className={
                                  op.status === 'ACTIVE'
                                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                    : 'text-slate-400'
                                }
                              >
                                {op.status}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {op.sessions}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {op.energyKwh.toFixed(2)} kWh
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                              {formatNpr(op.totalNpr)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Itemized Sessions Preview */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Itemized Charging Sessions ({report.sessions.length})
                </h4>
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-slate-500">
                          <th className="py-2 px-3">Invoice #</th>
                          <th className="py-2 px-3">Date/Time (NST)</th>
                          <th className="py-2 px-3">Operator</th>
                          <th className="py-2 px-3">Station / Charger</th>
                          <th className="py-2 px-3 text-right">kWh</th>
                          <th className="py-2 px-3 text-right">VAT 13%</th>
                          <th className="py-2 px-3 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {report.sessions.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-6 text-center text-slate-500">
                              No charging sessions found in {report.periodValue}. You can still download the zero-activity PDF statement.
                            </td>
                          </tr>
                        ) : (
                          report.sessions.map((s) => (
                            <tr key={s.sessionId}>
                              <td className="py-2 px-3 font-mono font-medium">{s.invoiceNumber}</td>
                              <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                                {formatNst(s.startTime)}
                              </td>
                              <td className="py-2 px-3">
                                <div>{s.operatorName}</div>
                                <div className="font-mono text-[10px] text-slate-400">
                                  {s.operatorPhone}
                                </div>
                              </td>
                              <td className="py-2 px-3">
                                <div>{s.stationName}</div>
                                <div className="font-mono text-[10px] text-slate-400">
                                  {s.chargerCode} · {s.connectorType}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">
                                {s.energyKwh.toFixed(2)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">
                                {formatNpr(s.taxAmountNpr)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                                {formatNpr(s.totalAmountNpr)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};

// ==================== 3. CORPORATE FLEET MEMBERS & AUTHORIZATION MODAL ====================
export const FleetMembersModal: React.FC<{
  fleet: FleetSummaryRow;
  onClose: () => void;
  onUpdated: (message: string) => Promise<void>;
}> = ({ fleet, onClose, onUpdated }) => {
  const { user } = useAuth();
  const [showAddForm, setShowAddForm] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);
  const [removingMember, setRemovingMember] = useState<FleetOperatorRow | null>(null);
  const [showMemberPwd, setShowMemberPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [addForm, setAddForm] = useState({
    fullName: '',
    phone: '+977-98',
    email: '',
    password: '',
    operatorRole: 'DRIVER' as 'DRIVER' | 'DISPATCHER' | 'FLEET_ADMIN',
    rfidTag: '',
    authorizationReason: '',
    authorizerPassword: '',
    authorizerEmailConfirm: '',
  });

  const [removeForm, setRemoveForm] = useState({
    authorizationReason: '',
    authorizerPassword: '',
    authorizerEmailConfirm: '',
  });

  const requiresPassword = Boolean(user?.hasLocalPassword);
  const activeMembers = fleet.operators.filter((op) => op.status === 'ACTIVE');
  const removedMembers = fleet.operators.filter((op) => op.status !== 'ACTIVE');

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/fleets/${fleet.id}/members`, {
        method: 'POST',
        body: JSON.stringify(addForm),
      });
      setAddForm({
        fullName: '',
        phone: '+977-98',
        email: '',
        password: '',
        operatorRole: 'DRIVER',
        rfidTag: '',
        authorizationReason: '',
        authorizerPassword: '',
        authorizerEmailConfirm: '',
      });
      setShowAddForm(false);
      await onUpdated(`Authorized addition of operator to ${fleet.name}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authorization failed while adding member.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!removingMember) return;
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/fleets/${fleet.id}/members/${removingMember.id}/remove`, {
        method: 'POST',
        body: JSON.stringify(removeForm),
      });
      const removedName = removingMember.fullName;
      setRemovingMember(null);
      setRemoveForm({
        authorizationReason: '',
        authorizerPassword: '',
        authorizerEmailConfirm: '',
      });
      await onUpdated(`Authorized removal of ${removedName} from ${fleet.name}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authorization failed while removing member.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[90vh] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Corporate Fleet Operators — {fleet.name}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Each operator uses separate phone/password access while all charges consolidate to {fleet.name}. Adding or removing members requires administrator authorization.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              <span className="font-semibold text-slate-900 dark:text-white">
                {activeMembers.length} active operator{activeMembers.length === 1 ? '' : 's'}
              </span>
              {removedMembers.length > 0 && (
                <>
                  {' '}
                  ·{' '}
                  <button
                    type="button"
                    onClick={() => setShowRemoved((v) => !v)}
                    className="text-red-600 dark:text-red-400 hover:underline font-medium"
                  >
                    {showRemoved
                      ? 'Hide removed history'
                      : `View ${removedMembers.length} removed member${removedMembers.length === 1 ? '' : 's'}`}
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setShowAddForm((v) => !v);
                setRemovingMember(null);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white whitespace-nowrap transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{showAddForm ? 'Close Add Form' : 'Add Authorized Member'}</span>
            </button>
          </div>

          {error && (
            <div className="px-4 py-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Authorized Add Member Form */}
          {showAddForm && (
            <form
              onSubmit={handleAddMember}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 space-y-4 text-xs"
            >
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <ShieldCheck className="w-4 h-4 text-red-600" />
                <span>Add New Corporate Fleet Operator (Authorization Required)</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Operator Full Name *
                  </label>
                  <input
                    required
                    value={addForm.fullName}
                    onChange={(e) => setAddForm({ ...addForm, fullName: e.target.value })}
                    placeholder="Suresh Tamang"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Operator Phone Number *
                  </label>
                  <input
                    required
                    value={addForm.phone}
                    onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
                    placeholder="+977-9841000000"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Assigned Password * (min 6 chars)
                  </label>
                  <div className="relative">
                    <input
                      type={showMemberPwd ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={addForm.password}
                      onChange={(e) => setAddForm({ ...addForm, password: e.target.value })}
                      placeholder="Set operator password"
                      className="w-full pl-3 pr-8 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowMemberPwd((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      {showMemberPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Operator Role
                  </label>
                  <select
                    value={addForm.operatorRole}
                    onChange={(e) =>
                      setAddForm({
                        ...addForm,
                        operatorRole: e.target.value as 'DRIVER' | 'DISPATCHER' | 'FLEET_ADMIN',
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="DRIVER">Fleet Driver</option>
                    <option value="DISPATCHER">Fleet Dispatcher</option>
                    <option value="FLEET_ADMIN">Fleet Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Email (optional)
                  </label>
                  <input
                    type="email"
                    value={addForm.email}
                    onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                    placeholder="driver@company.com.np"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    RFID Tag (optional)
                  </label>
                  <input
                    value={addForm.rfidTag}
                    onChange={(e) => setAddForm({ ...addForm, rfidTag: e.target.value })}
                    placeholder="RFID-FLT-01"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
              </div>

              {/* Step-up Authorization Verification Block */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-red-700 dark:text-red-400">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Administrator Authorization Verification (Logged to Audit Trail)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Authorization Reason *
                    </label>
                    <input
                      required
                      minLength={4}
                      value={addForm.authorizationReason}
                      onChange={(e) =>
                        setAddForm({ ...addForm, authorizationReason: e.target.value })
                      }
                      placeholder="e.g., Approved by Fleet Manager — New EV Driver onboarding"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {requiresPassword
                        ? 'Your Administrator Password *'
                        : `Confirm Your Admin Email (${user?.email}) *`}
                    </label>
                    {requiresPassword ? (
                      <input
                        type="password"
                        required
                        value={addForm.authorizerPassword}
                        onChange={(e) =>
                          setAddForm({ ...addForm, authorizerPassword: e.target.value })
                        }
                        placeholder="Enter your CSMS admin password"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    ) : (
                      <input
                        type="email"
                        required
                        value={addForm.authorizerEmailConfirm}
                        onChange={(e) =>
                          setAddForm({ ...addForm, authorizerEmailConfirm: e.target.value })
                        }
                        placeholder={user?.email || 'admin@company.com'}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    )}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
                >
                  {submitting ? 'Authorizing...' : 'Authorize & Add Member'}
                </button>
              </div>
            </form>
          )}

          {/* Authorized Member Removal Confirmation Panel */}
          {removingMember && (
            <form
              onSubmit={handleRemoveMember}
              className="p-4 rounded-xl border border-red-300 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-red-800 dark:text-red-300">
                  <ShieldAlert className="w-4 h-4" />
                  <span>
                    Authorize Removal of {removingMember.fullName} ({removingMember.phone})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setRemovingMember(null)}
                  className="text-slate-500 hover:text-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[11px] text-red-700 dark:text-red-300">
                Removing this corporate fleet member revokes their active charging access and RFID cards while preserving all historical charging sessions on the corporate fleet billing ledger.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-red-800 dark:text-red-300 mb-1">
                    Removal Authorization Reason *
                  </label>
                  <input
                    required
                    minLength={4}
                    value={removeForm.authorizationReason}
                    onChange={(e) =>
                      setRemoveForm({ ...removeForm, authorizationReason: e.target.value })
                    }
                    placeholder="e.g., Driver left company / Fleet Manager request"
                    className="w-full px-3 py-2 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-red-800 dark:text-red-300 mb-1">
                    {requiresPassword
                      ? 'Your Administrator Password *'
                      : `Confirm Your Admin Email (${user?.email}) *`}
                  </label>
                  {requiresPassword ? (
                    <input
                      type="password"
                      required
                      value={removeForm.authorizerPassword}
                      onChange={(e) =>
                        setRemoveForm({ ...removeForm, authorizerPassword: e.target.value })
                      }
                      placeholder="Enter your CSMS admin password"
                      className="w-full px-3 py-2 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-slate-900"
                    />
                  ) : (
                    <input
                      type="email"
                      required
                      value={removeForm.authorizerEmailConfirm}
                      onChange={(e) =>
                        setRemoveForm({ ...removeForm, authorizerEmailConfirm: e.target.value })
                      }
                      placeholder={user?.email || 'admin@company.com'}
                      className="w-full px-3 py-2 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-slate-900"
                    />
                  )}
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRemovingMember(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
                >
                  {submitting ? 'Authorizing...' : 'Confirm Authorized Removal'}
                </button>
              </div>
            </form>
          )}

          {/* Active Members Table */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-slate-500">
                    <th className="py-2.5 px-3.5">Operator / Code</th>
                    <th className="py-2.5 px-3.5">Phone &amp; Role</th>
                    <th className="py-2.5 px-3.5">Authorized By</th>
                    <th className="py-2.5 px-3.5 text-right">Sessions</th>
                    <th className="py-2.5 px-3.5 text-right">Energy</th>
                    <th className="py-2.5 px-3.5 text-right">Billed to Fleet</th>
                    <th className="py-2.5 px-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeMembers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No active operators registered under {fleet.name} yet. Click &ldquo;Add Authorized Member&rdquo; to assign phone/password access.
                      </td>
                    </tr>
                  ) : (
                    activeMembers.map((op) => (
                      <tr key={op.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3.5">
                          <div className="font-medium text-slate-900 dark:text-white">
                            {op.fullName}
                          </div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {op.operatorCode}
                            {op.email ? ` · ${op.email}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5">
                          <div className="font-mono text-slate-800 dark:text-slate-200">{op.phone}</div>
                          <div className="text-[11px] text-slate-400">{op.operatorRole} · Password Set</div>
                        </td>
                        <td className="py-2.5 px-3.5">
                          <div className="text-slate-600 dark:text-slate-300 truncate max-w-[160px]">
                            {op.addedByEmail}
                          </div>
                          {op.authorizationNote && (
                            <div className="text-[10px] text-slate-400 truncate max-w-[180px]">
                              {op.authorizationNote}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                          {op.sessionCount}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                          {op.totalEnergyKwh.toFixed(1)} kWh
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono font-semibold tabular-nums">
                          {formatNpr(op.totalBilledNpr)}
                        </td>
                        <td className="py-2.5 px-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setRemovingMember(op);
                              setShowAddForm(false);
                              setError(null);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 font-medium whitespace-nowrap transition-colors"
                          >
                            <UserMinus className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Removed Members Audit History */}
          {showRemoved && removedMembers.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Removed Corporate Fleet Members (Audit Trail)
              </h4>
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-slate-500">
                      <th className="py-2 px-3">Operator</th>
                      <th className="py-2 px-3">Phone</th>
                      <th className="py-2 px-3">Removed By</th>
                      <th className="py-2 px-3">Reason &amp; Date</th>
                      <th className="py-2 px-3 text-right">Historical Billed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {removedMembers.map((op) => (
                      <tr key={op.id} className="text-slate-500">
                        <td className="py-2 px-3">
                          {op.fullName} ({op.operatorCode})
                        </td>
                        <td className="py-2 px-3 font-mono">{op.phone}</td>
                        <td className="py-2 px-3">{op.removedByEmail || '—'}</td>
                        <td className="py-2 px-3">
                          <div>{op.removalReason || '—'}</div>
                          {op.removedAt && (
                            <div className="text-[10px] font-mono text-slate-400">
                              {formatNst(op.removedAt)}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {formatNpr(op.totalBilledNpr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
