import React, { useCallback, useEffect, useState } from 'react';
import { Download, Printer, ShieldAlert, Plus, CheckCircle2, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { exportRowsToCsv, formatNpr, formatNst, formatNumber } from '../../lib/format';
import { useAuth } from '../../context/AuthContext';

interface FinancialReport {
  summary: {
    currency: string;
    totalEnergySoldKwh: number;
    grossRevenueNpr: number;
    totalTaxesNpr: number;
    totalRefundsNpr: number;
    gatewayFeesNpr: number;
    electricityProcurementCostNpr: number;
    maintenanceCostNpr: number;
    netReceiptsNpr: number;
    grossOperatingMarginNpr: number;
  };
  stationProfitability: Array<{
    stationId: string;
    stationCode: string;
    stationName: string;
    sessions: number;
    energyKwh: number;
    grossRevenueNpr: number;
    taxNpr: number;
    electricityCostNpr: number;
    grossMarginNpr: number;
    marginPct: number;
  }>;
}

interface MaintenanceResponse {
  faults: Array<{
    id: string;
    stationName: string;
    chargerCode: string;
    faultCode: string;
    severity: string;
    description: string;
    status: string;
    detectedAt: string;
  }>;
  tickets: Array<{
    id: string;
    ticketNumber: string;
    stationName: string;
    chargerCode: string;
    title: string;
    priority: string;
    status: string;
    assignedTechnician: string;
    estimatedCostNpr: string;
    actualCostNpr: string;
    downtimeMinutes: number;
    scheduledDate: string | null;
  }>;
}

export const FinancialEnergyView: React.FC<{
  mode: 'financials' | 'maintenance';
}> = ({ mode }) => {
  const { selectedOrgId, hasPermission } = useAuth();
  const [finData, setFinData] = useState<FinancialReport | null>(null);
  const [maintData, setMaintData] = useState<MaintenanceResponse | null>(null);
  const [chargers, setChargers] = useState<Array<{ id: string; chargerCode: string }>>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const [ticketModal, setTicketModal] = useState(false);
  const [ticketForm, setTicketForm] = useState({
    chargerId: '',
    title: '',
    description: '',
    priority: 'HIGH',
    assignedTechnician: '',
    estimatedCostNpr: '0',
  });

  const canManageMaintenance = hasPermission('manage_maintenance');

  const load = useCallback(async () => {
    const qs = selectedOrgId && selectedOrgId !== 'ALL' ? `?organizationId=${selectedOrgId}` : '';
    try {
      if (mode === 'financials') {
        const res = await apiFetch<FinancialReport>(`/reports/financial${qs}`);
        setFinData(res);
      } else if (mode === 'maintenance') {
        const [mRes, chRes] = await Promise.all([
          apiFetch<MaintenanceResponse>(`/maintenance${qs}`),
          apiFetch<{ chargers: Array<{ id: string; chargerCode: string }> }>(`/chargers${qs}`).catch(
            () => ({ chargers: [] })
          ),
        ]);
        setMaintData(mRes);
        setChargers(chRes.chargers);
        if (!ticketForm.chargerId && chRes.chargers[0]) {
          setTicketForm((f) => ({ ...f, chargerId: chRes.chargers[0].id }));
        }
      }
    } catch {
      // ignore
    }
  }, [mode, selectedOrgId, ticketForm.chargerId]);

  useEffect(() => {
    load();
  }, [load]);

  if (mode === 'financials') {
    if (!finData) return <div className="text-xs text-slate-500">Loading financial report...</div>;
    const { summary, stationProfitability } = finData;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Financial Reports (NPR)
          </h1>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  'prime-charge-financial-report.csv',
                  stationProfitability.map((s) => ({
                    StationCode: s.stationCode,
                    StationName: s.stationName,
                    Sessions: s.sessions,
                    EnergyKWh: s.energyKwh,
                    GrossRevenueNPR: s.grossRevenueNpr,
                    VAT_NPR: s.taxNpr,
                    ElectricityCostNPR: s.electricityCostNpr,
                    GrossMarginNPR: s.grossMarginNpr,
                    MarginPercent: s.marginPct,
                  }))
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" /> Print / PDF
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Gross Revenue (Incl. VAT)', value: formatNpr(summary.grossRevenueNpr) },
            { label: 'VAT Collected (13%)', value: formatNpr(summary.totalTaxesNpr) },
            { label: 'Electricity Cost', value: formatNpr(summary.electricityProcurementCostNpr) },
            { label: 'Gross Operating Margin', value: formatNpr(summary.grossOperatingMarginNpr), highlight: true },
            { label: 'Energy Sold', value: `${formatNumber(summary.totalEnergySoldKwh, 1)} kWh` },
            { label: 'Gateway Charges', value: formatNpr(summary.gatewayFeesNpr) },
            { label: 'Refunds', value: formatNpr(summary.totalRefundsNpr) },
            { label: 'Net Receipts', value: formatNpr(summary.netReceiptsNpr) },
          ].map((card) => (
            <div
              key={card.label}
              className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4"
            >
              <div className="text-xs text-slate-500 dark:text-slate-400">{card.label}</div>
              <div
                className={`mt-2 font-mono text-lg font-semibold tabular-nums ${
                  card.highlight ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-900 dark:text-white'
                }`}
              >
                {card.value}
              </div>
            </div>
          ))}
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="font-display text-sm font-semibold">Station-Wise Profitability</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                  <th className="py-2.5 px-4">Station</th>
                  <th className="py-2.5 px-4 text-right">Sessions</th>
                  <th className="py-2.5 px-4 text-right">Energy (kWh)</th>
                  <th className="py-2.5 px-4 text-right">Gross Revenue</th>
                  <th className="py-2.5 px-4 text-right">VAT</th>
                  <th className="py-2.5 px-4 text-right">Electricity Cost</th>
                  <th className="py-2.5 px-4 text-right">Gross Margin</th>
                  <th className="py-2.5 px-4 text-right">Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {stationProfitability.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center font-sans text-slate-500">
                      No financial data recorded yet.
                    </td>
                  </tr>
                ) : (
                  stationProfitability.map((row) => (
                    <tr key={row.stationId}>
                      <td className="py-2.5 px-4 font-sans font-medium text-slate-900 dark:text-white">
                        {row.stationName}
                      </td>
                      <td className="py-2.5 px-4 text-right">{row.sessions}</td>
                      <td className="py-2.5 px-4 text-right">{formatNumber(row.energyKwh, 1)}</td>
                      <td className="py-2.5 px-4 text-right">{formatNpr(row.grossRevenueNpr)}</td>
                      <td className="py-2.5 px-4 text-right text-slate-500">{formatNpr(row.taxNpr)}</td>
                      <td className="py-2.5 px-4 text-right text-amber-700 dark:text-amber-400">
                        {formatNpr(row.electricityCostNpr)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatNpr(row.grossMarginNpr)}
                      </td>
                      <td className="py-2.5 px-4 text-right">{row.marginPct}%</td>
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

  // ==================== MAINTENANCE & FAULTS ====================
  if (!maintData) return <div className="text-xs text-slate-500">Loading maintenance records...</div>;

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/maintenance/tickets', {
        method: 'POST',
        body: JSON.stringify(ticketForm),
      });
      setTicketModal(false);
      setTicketForm({ ...ticketForm, title: '', description: '' });
      setNotice('Maintenance ticket created.');
      await load();
    } catch (err: unknown) {
      setNotice(err instanceof Error ? err.message : 'Unable to create ticket');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Faults &amp; Maintenance
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
            {maintData.faults.filter((f) => f.status !== 'RESOLVED').length} open faults ·{' '}
            {maintData.tickets.filter((t) => t.status !== 'RESOLVED' && t.status !== 'CLOSED').length} active tickets
          </p>
        </div>
        {canManageMaintenance && (
          <button
            type="button"
            disabled={chargers.length === 0}
            onClick={() => setTicketModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white whitespace-nowrap disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" /> New Ticket
          </button>
        )}
      </div>

      {notice && (
        <div className="px-4 py-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
          {notice}
        </div>
      )}

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-sm font-semibold flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-600" /> Charger Faults
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                <th className="py-2.5 px-4">Detected (NST)</th>
                <th className="py-2.5 px-4">Station / Charger</th>
                <th className="py-2.5 px-4">Fault Code</th>
                <th className="py-2.5 px-4">Severity</th>
                <th className="py-2.5 px-4">Status</th>
                {canManageMaintenance && <th className="py-2.5 px-4 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {maintData.faults.length === 0 ? (
                <tr>
                  <td colSpan={canManageMaintenance ? 6 : 5} className="py-8 text-center text-slate-500">
                    No charger faults recorded.
                  </td>
                </tr>
              ) : (
                maintData.faults.map((f) => (
                  <tr key={f.id}>
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {formatNst(f.detectedAt)}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-mono font-semibold">{f.chargerCode}</div>
                      <div className="text-[11px] text-slate-500">{f.stationName}</div>
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-mono font-semibold text-red-700 dark:text-red-400">
                        {f.faultCode}
                      </div>
                      <div className="text-slate-600 dark:text-slate-300">{f.description}</div>
                    </td>
                    <td className="py-2.5 px-4 font-semibold">{f.severity}</td>
                    <td className="py-2.5 px-4 font-semibold">{f.status}</td>
                    {canManageMaintenance && (
                      <td className="py-2.5 px-4 text-right">
                        {f.status !== 'RESOLVED' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/maintenance/faults/${f.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: 'RESOLVED' }),
                              });
                              await load();
                            }}
                            className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline font-medium"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Resolve
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-sm font-semibold">Maintenance Tickets</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                <th className="py-2.5 px-4">Ticket</th>
                <th className="py-2.5 px-4">Title &amp; Charger</th>
                <th className="py-2.5 px-4">Technician</th>
                <th className="py-2.5 px-4 text-right">Est. Cost</th>
                <th className="py-2.5 px-4 text-right">Downtime</th>
                <th className="py-2.5 px-4">Status</th>
                {canManageMaintenance && <th className="py-2.5 px-4 text-right">Update</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {maintData.tickets.length === 0 ? (
                <tr>
                  <td colSpan={canManageMaintenance ? 7 : 6} className="py-8 text-center text-slate-500">
                    No maintenance tickets found.
                  </td>
                </tr>
              ) : (
                maintData.tickets.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 px-4 font-mono font-semibold">{t.ticketNumber}</td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900 dark:text-white">{t.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {t.chargerCode} · {t.stationName}
                      </div>
                    </td>
                    <td className="py-2.5 px-4">{t.assignedTechnician}</td>
                    <td className="py-2.5 px-4 text-right font-mono">{formatNpr(t.estimatedCostNpr)}</td>
                    <td className="py-2.5 px-4 text-right font-mono">{t.downtimeMinutes} min</td>
                    <td className="py-2.5 px-4 font-semibold">{t.status}</td>
                    {canManageMaintenance && (
                      <td className="py-2.5 px-4 text-right">
                        {t.status !== 'RESOLVED' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/maintenance/tickets/${t.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: 'RESOLVED' }),
                              });
                              await load();
                            }}
                            className="text-emerald-700 dark:text-emerald-400 hover:underline font-medium"
                          >
                            Mark Resolved
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {ticketModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-bold">New Maintenance Ticket</h3>
              <button type="button" onClick={() => setTicketModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateTicket} className="space-y-3 text-xs">
              <select
                required
                value={ticketForm.chargerId}
                onChange={(e) => setTicketForm({ ...ticketForm, chargerId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {chargers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.chargerCode}
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="Ticket Title"
                value={ticketForm.title}
                onChange={(e) => setTicketForm({ ...ticketForm, title: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <textarea
                required
                rows={3}
                placeholder="Scope of work"
                value={ticketForm.description}
                onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  placeholder="Technician Name"
                  value={ticketForm.assignedTechnician}
                  onChange={(e) =>
                    setTicketForm({ ...ticketForm, assignedTechnician: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  type="number"
                  placeholder="Est. Cost (NPR)"
                  value={ticketForm.estimatedCostNpr}
                  onChange={(e) =>
                    setTicketForm({ ...ticketForm, estimatedCostNpr: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTicketModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium"
                >
                  Create Ticket
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
