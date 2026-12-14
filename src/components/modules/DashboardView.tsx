import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  ComposedChart,
  BarChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { RefreshCw, Download, Check } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatNpr, formatNumber } from '../../lib/format';
import {
  type DashboardPeriod,
  type TimeSeriesPoint,
  type StationPeriodDetailRow,
  type ConnectorPeriodDetailRow,
  downloadEnergyAllPeriodsCsv,
  downloadRevenueAllPeriodsCsv,
  downloadStationWiseAllPeriodsCsv,
  downloadConnectorMixAllPeriodsCsv,
} from '../../lib/dashboardExport';
import { useAuth } from '../../context/AuthContext';

interface StationStatRow {
  stationId: string;
  stationCode: string;
  name: string;
  energyKwh: number;
  revenueNpr: number;
  sessions: number;
  utilizationPct: number;
}

interface ConnectorStatRow {
  type: string;
  count: number;
  sessions: number;
  energyKwh: number;
  revenueNpr: number;
}

interface DashboardResponse {
  stationsList?: Array<{ stationId: string; stationCode: string; name: string }>;
  kpis: {
    totalCpos: number;
    totalStations: number;
    totalChargers: number;
    totalConnectors: number;
    onlineChargers: number;
    offlineChargers: number;
    availableConnectors: number;
    chargingConnectors: number;
    faultedConnectors: number;
    activeSessions: number;
    energyTodayKwh: number;
    revenueTodayNpr: number;
    monthlyEnergyKwh: number;
    monthlyRevenueNpr: number;
    yearlyEnergyKwh?: number;
    yearlyRevenueNpr?: number;
    livePowerKw?: number;
    totalCapacityKw?: number;
    totalSessions?: number;
    avgSessionKwh?: number;
    utilizationPct: number;
  };
  charts: {
    dailySeries: TimeSeriesPoint[];
    timeSeries?: Record<DashboardPeriod, TimeSeriesPoint[]>;
    stationStats: StationStatRow[];
    stationStatsByPeriod?: Record<DashboardPeriod, StationStatRow[]>;
    stationPeriodDetails?: Record<DashboardPeriod, StationPeriodDetailRow[]>;
    connectorDistribution: Array<{ type: string; count: number }>;
    connectorStatsByPeriod?: Record<DashboardPeriod, ConnectorStatRow[]>;
    connectorPeriodDetails?: Record<DashboardPeriod, ConnectorPeriodDetailRow[]>;
    availabilityBreakdown: Array<{ status: string; count: number }>;
  };
}

interface DashboardViewProps {
  refreshSignal: number;
}

const PERIOD_LABELS: Record<DashboardPeriod, { short: string; window: string }> = {
  daily: { short: 'Daily', window: 'Last 14 days' },
  monthly: { short: 'Monthly', window: 'Last 12 months' },
  yearly: { short: 'Yearly', window: 'Last 5 years' },
};

const PIE_COLORS_LIGHT = ['#DC2626', '#0F172A', '#16A34A', '#D97706'];
const PIE_COLORS_DARK = ['#EF4444', '#CBD5E1', '#22C55E', '#F59E0B'];

const CARD_3D_CLASS =
  'bg-gradient-to-b from-white to-slate-50/90 dark:from-[#161F32] dark:to-[#0F172A] border border-slate-200/90 border-b-slate-300/90 dark:border-slate-700/70 dark:border-b-slate-950 shadow-[0_6px_16px_-6px_rgba(15,23,42,0.14),0_2px_4px_-1px_rgba(15,23,42,0.08),inset_0_1px_0_rgba(255,255,255,0.95)] dark:shadow-[0_10px_24px_-8px_rgba(0,0,0,0.65),0_2px_6px_-1px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.07)] hover:-translate-y-0.5 hover:shadow-[0_12px_24px_-8px_rgba(15,23,42,0.18),0_4px_8px_-2px_rgba(15,23,42,0.10),inset_0_1px_0_rgba(255,255,255,1)] dark:hover:shadow-[0_16px_28px_-8px_rgba(0,0,0,0.78),0_4px_10px_-2px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.1)] transition-all duration-200';

interface GraphControlsProps {
  label: string;
  period: DashboardPeriod;
  onPeriodChange: (period: DashboardPeriod) => void;
  onDownload: () => void;
  downloaded: boolean;
}

const GraphControls: React.FC<GraphControlsProps> = ({
  label,
  period,
  onPeriodChange,
  onDownload,
  downloaded,
}) => (
  <div className="flex items-center gap-2 shrink-0">
    <select
      aria-label={`${label} timeframe`}
      value={period}
      onChange={(e) => onPeriodChange(e.target.value as DashboardPeriod)}
      className="h-8 px-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-red-500/30 cursor-pointer"
    >
      <option value="daily">Daily</option>
      <option value="monthly">Monthly</option>
      <option value="yearly">Yearly</option>
    </select>

    <button
      type="button"
      onClick={onDownload}
      title="Download all day-wise, month-wise, and year-wise details (CSV)"
      className="h-8 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-red-300 hover:text-red-700 dark:hover:border-red-800 dark:hover:text-red-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      {downloaded ? (
        <>
          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span className="text-emerald-700 dark:text-emerald-400">Saved</span>
        </>
      ) : (
        <>
          <Download className="w-3.5 h-3.5" />
          <span>Download</span>
        </>
      )}
    </button>
  </div>
);

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string;
  payload?: Record<string, unknown>;
}

const DashboardTooltip: React.FC<{
  active?: boolean;
  label?: string;
  payload?: CustomTooltipPayloadItem[];
  mode: 'energy' | 'revenue' | 'station' | 'connector';
}> = ({ active, label, payload, mode }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload || {};

  return (
    <div className="bg-slate-950/95 text-slate-100 border border-slate-800 rounded-xl px-3.5 py-2.5 shadow-xl text-xs min-w-[180px]">
      <div className="font-display font-semibold text-white pb-1.5 mb-1.5 border-b border-slate-800">
        {mode === 'station'
          ? String(row.name || label || '')
          : mode === 'connector'
            ? `${String(row.type || label || '')} Connector`
            : String(label || '')}
      </div>

      {mode === 'energy' && (
        <div className="space-y-1 font-mono tabular-nums">
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Energy</span>
            <span className="text-red-400 font-semibold">
              {formatNumber(Number(row.energyKwh || 0), 2)} kWh
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Sessions</span>
            <span className="text-white">{Number(row.sessions || 0)}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Avg / Session</span>
            <span className="text-slate-200">
              {Number(row.sessions || 0) > 0
                ? `${formatNumber(Number(row.energyKwh || 0) / Number(row.sessions || 1), 1)} kWh`
                : '0.0 kWh'}
            </span>
          </div>
        </div>
      )}

      {mode === 'revenue' && (
        <div className="space-y-1 font-mono tabular-nums">
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Gross Revenue</span>
            <span className="text-white font-semibold">
              {formatNpr(Number(row.revenueNpr || 0))}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Power Cost</span>
            <span className="text-slate-300">
              {formatNpr(Number(row.electricityCostNpr || 0))}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Net Margin</span>
            <span className="text-emerald-400 font-semibold">
              {formatNpr(Number(row.netMarginNpr || 0))}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-800/80">
            <span className="text-slate-400">Sessions</span>
            <span className="text-amber-300">{Number(row.sessions || 0)}</span>
          </div>
        </div>
      )}

      {mode === 'station' && (
        <div className="space-y-1 font-mono tabular-nums">
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Energy</span>
            <span className="text-red-400 font-semibold">
              {formatNumber(Number(row.energyKwh || 0), 1)} kWh
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Revenue</span>
            <span className="text-white">{formatNpr(Number(row.revenueNpr || 0))}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Sessions</span>
            <span className="text-slate-200">{Number(row.sessions || 0)}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Live Utilization</span>
            <span className="text-emerald-400">{Number(row.utilizationPct || 0)}%</span>
          </div>
        </div>
      )}

      {mode === 'connector' && (
        <div className="space-y-1 font-mono tabular-nums">
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Installed Guns</span>
            <span className="text-white font-semibold">{Number(row.count || 0)}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Energy</span>
            <span className="text-red-400">{formatNumber(Number(row.energyKwh || 0), 1)} kWh</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Revenue</span>
            <span className="text-slate-200">{formatNpr(Number(row.revenueNpr || 0))}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Sessions</span>
            <span className="text-emerald-400">{Number(row.sessions || 0)}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export const DashboardView: React.FC<DashboardViewProps> = ({ refreshSignal }) => {
  const { selectedOrgId, darkMode } = useAuth();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [stationFilter, setStationFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Per-graph independent Daily / Monthly / Yearly selectors
  const [energyPeriod, setEnergyPeriod] = useState<DashboardPeriod>('daily');
  const [revenuePeriod, setRevenuePeriod] = useState<DashboardPeriod>('daily');
  const [stationPeriod, setStationPeriod] = useState<DashboardPeriod>('monthly');
  const [connectorPeriod, setConnectorPeriod] = useState<DashboardPeriod>('monthly');
  const [downloadedChart, setDownloadedChart] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (selectedOrgId && selectedOrgId !== 'ALL') qs.set('organizationId', selectedOrgId);
      if (stationFilter && stationFilter !== 'ALL') qs.set('stationId', stationFilter);
      const res = await apiFetch<DashboardResponse>(`/dashboard?${qs.toString()}`);
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard analytics.');
    } finally {
      setLoading(false);
    }
  }, [selectedOrgId, stationFilter]);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const markDownloaded = (key: string) => {
    setDownloadedChart(key);
    window.setTimeout(() => {
      setDownloadedChart((curr) => (curr === key ? null : curr));
    }, 1600);
  };

  const stationOptions = useMemo(() => {
    if (!data) return [];
    if (data.stationsList && data.stationsList.length > 0) return data.stationsList;
    return data.charts.stationStats.map((s) => ({
      stationId: s.stationId,
      stationCode: s.stationCode,
      name: s.name,
    }));
  }, [data]);

  const activeScopeLabel = useMemo(() => {
    if (stationFilter === 'ALL') return 'All Stations';
    const found = stationOptions.find((s) => s.stationId === stationFilter);
    return found ? `${found.stationCode} ${found.name}` : 'Selected Station';
  }, [stationFilter, stationOptions]);

  if (loading && !data) {
    return (
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        {Array.from({ length: 10 }).map((_, idx) => (
          <div
            key={idx}
            className="h-24 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
        {error}
      </div>
    );
  }

  if (!data) return null;
  const { kpis, charts } = data;

  const fallbackTimeSeries: Record<DashboardPeriod, TimeSeriesPoint[]> = charts.timeSeries || {
    daily: charts.dailySeries,
    monthly: charts.dailySeries,
    yearly: charts.dailySeries,
  };

  const energyData = fallbackTimeSeries[energyPeriod] || charts.dailySeries;
  const revenueData = fallbackTimeSeries[revenuePeriod] || charts.dailySeries;

  const stationChartData =
    charts.stationStatsByPeriod?.[stationPeriod] || charts.stationStats;

  const connectorChartData: ConnectorStatRow[] =
    charts.connectorStatsByPeriod?.[connectorPeriod] ||
    charts.connectorDistribution.map((c) => ({
      type: c.type,
      count: c.count,
      sessions: 0,
      energyKwh: 0,
      revenueNpr: 0,
    }));

  const energyWindowTotal = energyData.reduce((acc, p) => acc + p.energyKwh, 0);
  const energyWindowSessions = energyData.reduce((acc, p) => acc + p.sessions, 0);

  const revenueWindowTotal = revenueData.reduce((acc, p) => acc + p.revenueNpr, 0);
  const revenueWindowMargin = revenueData.reduce((acc, p) => acc + p.netMarginNpr, 0);
  const revenueWindowSessions = revenueData.reduce((acc, p) => acc + p.sessions, 0);

  const stationWindowEnergy = stationChartData.reduce((acc, s) => acc + s.energyKwh, 0);
  const stationWindowRevenue = stationChartData.reduce((acc, s) => acc + s.revenueNpr, 0);

  const connectorTotalEnergy = connectorChartData.reduce((acc, c) => acc + c.energyKwh, 0);
  const connectorTotalHardware = connectorChartData.reduce((acc, c) => acc + c.count, 0);
  const connectorPieDataKey = connectorTotalEnergy > 0 ? 'energyKwh' : 'count';

  const pieColors = darkMode ? PIE_COLORS_DARK : PIE_COLORS_LIGHT;
  const gridStroke = darkMode ? '#1E293B' : '#E2E8F0';
  const axisTickColor = darkMode ? '#94A3B8' : '#64748B';
  const revenueBarFill = darkMode ? '#CBD5E1' : '#0F172A';

  const handleDownloadEnergy = () => {
    downloadEnergyAllPeriodsCsv(fallbackTimeSeries, activeScopeLabel);
    markDownloaded('energy');
  };

  const handleDownloadRevenue = () => {
    downloadRevenueAllPeriodsCsv(fallbackTimeSeries, activeScopeLabel);
    markDownloaded('revenue');
  };

  const handleDownloadStations = () => {
    const details = charts.stationPeriodDetails || {
      daily: [],
      monthly: [],
      yearly: [],
    };
    downloadStationWiseAllPeriodsCsv(details, activeScopeLabel);
    markDownloaded('stations');
  };

  const handleDownloadConnectors = () => {
    const details = charts.connectorPeriodDetails || {
      daily: [],
      monthly: [],
      yearly: [],
    };
    downloadConnectorMixAllPeriodsCsv(details, activeScopeLabel);
    markDownloaded('connectors');
  };

  const kpiCards = [
    { label: 'Organizations', value: String(kpis.totalCpos), sub: 'Active operators', tone: 'neutral' },
    { label: 'Charging Stations', value: String(kpis.totalStations), sub: 'Across Nepal', tone: 'neutral' },
    { label: 'Total Chargers', value: String(kpis.totalChargers), sub: `${kpis.totalConnectors} connectors`, tone: 'neutral' },
    { label: 'Online Chargers', value: String(kpis.onlineChargers), sub: `${kpis.offlineChargers} offline`, tone: 'good' },
    { label: 'Available Connectors', value: String(kpis.availableConnectors), sub: 'Ready to charge', tone: 'good' },
    { label: 'Charging Connectors', value: String(kpis.chargingConnectors), sub: `${kpis.activeSessions} active sessions`, tone: 'warn' },
    { label: 'Faulted Connectors', value: String(kpis.faultedConnectors), sub: 'Requires attention', tone: kpis.faultedConnectors > 0 ? 'bad' : 'good' },
    { label: 'Energy Today', value: `${formatNumber(kpis.energyTodayKwh, 1)} kWh`, sub: 'Delivered today', tone: 'neutral' },
    { label: 'Revenue Today', value: formatNpr(kpis.revenueTodayNpr), sub: 'Gross NPR incl. VAT', tone: 'neutral' },
    { label: 'Monthly Energy', value: `${formatNumber(kpis.monthlyEnergyKwh, 1)} kWh`, sub: `${kpis.utilizationPct}% utilization`, tone: 'neutral' },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Network Performance Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Live database metrics · Monthly revenue {formatNpr(kpis.monthlyRevenueNpr)} · Nepal Standard Time (UTC+5:45)
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <select
            aria-label="Filter by Station"
            value={stationFilter}
            onChange={(e) => setStationFilter(e.target.value)}
            className="text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-200 shadow-xs"
          >
            <option value="ALL">All Stations ({stationOptions.length})</option>
            {stationOptions.map((st) => (
              <option key={st.stationId} value={st.stationId}>
                {st.stationCode} — {st.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shadow-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* 10-Card Structured KPI Grid with Subtle 3D Elevation */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className={`rounded-xl p-4 ${CARD_3D_CLASS}`}
          >
            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              {card.label}
            </div>
            <div
              className={`mt-2 font-mono text-xl font-semibold tabular-nums truncate ${
                card.tone === 'good'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : card.tone === 'warn'
                    ? 'text-amber-700 dark:text-amber-400'
                    : card.tone === 'bad'
                      ? 'text-red-700 dark:text-red-400'
                      : 'text-slate-900 dark:text-white'
              }`}
            >
              {card.value}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Primary Charts Row: Energy Delivered + Charging Revenue & Sessions */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Chart 1: Energy Delivered */}
        <div className={`rounded-2xl p-5 flex flex-col ${CARD_3D_CLASS}`}>
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {PERIOD_LABELS[energyPeriod].short} Energy Delivered (kWh)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                {PERIOD_LABELS[energyPeriod].window} · {formatNumber(energyWindowTotal, 1)} kWh ·{' '}
                {energyWindowSessions} sessions
              </p>
            </div>

            <GraphControls
              label="Energy Delivered"
              period={energyPeriod}
              onPeriodChange={setEnergyPeriod}
              onDownload={handleDownloadEnergy}
              downloaded={downloadedChart === 'energy'}
            />
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={energyData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <defs>
                  <linearGradient id="primeEnergyGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#DC2626" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#DC2626" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: axisTickColor }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: axisTickColor }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <Tooltip content={<DashboardTooltip mode="energy" />} />
                <Area
                  type="monotone"
                  dataKey="energyKwh"
                  name="Energy (kWh)"
                  stroke="#DC2626"
                  fill="url(#primeEnergyGradient)"
                  strokeWidth={2.5}
                  activeDot={{ r: 5, fill: '#DC2626', stroke: '#FFFFFF', strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Revenue & Sessions */}
        <div className={`rounded-2xl p-5 flex flex-col ${CARD_3D_CLASS}`}>
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {PERIOD_LABELS[revenuePeriod].short} Revenue (NPR) &amp; Sessions
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                {PERIOD_LABELS[revenuePeriod].window} · {formatNpr(revenueWindowTotal)} · Net{' '}
                {formatNpr(revenueWindowMargin)} · {revenueWindowSessions} sessions
              </p>
            </div>

            <GraphControls
              label="Revenue and Sessions"
              period={revenuePeriod}
              onPeriodChange={setRevenuePeriod}
              onDownload={handleDownloadRevenue}
              downloaded={downloadedChart === 'revenue'}
            />
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={revenueData} margin={{ top: 8, right: 8, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: axisTickColor }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fontSize: 11, fill: axisTickColor }}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fontSize: 11, fill: '#16A34A' }}
                  axisLine={false}
                  tickLine={false}
                  width={34}
                  allowDecimals={false}
                />
                <Tooltip content={<DashboardTooltip mode="revenue" />} />
                <Bar
                  yAxisId="left"
                  dataKey="revenueNpr"
                  name="Revenue (NPR)"
                  fill={revenueBarFill}
                  radius={[5, 5, 0, 0]}
                  maxBarSize={32}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="sessions"
                  name="Sessions"
                  stroke="#16A34A"
                  strokeWidth={2.25}
                  dot={{ r: 3, fill: '#16A34A', strokeWidth: 0 }}
                  activeDot={{ r: 5, fill: '#16A34A', stroke: '#FFFFFF', strokeWidth: 2 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Secondary Charts Row: Station-Wise Sales + Connector Standard Mix */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Chart 3: Station-Wise Energy Sales */}
        <div className={`lg:col-span-7 xl:col-span-8 rounded-2xl p-5 flex flex-col ${CARD_3D_CLASS}`}>
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Station-Wise Energy Sales ({PERIOD_LABELS[stationPeriod].short})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                {PERIOD_LABELS[stationPeriod].window} · {formatNumber(stationWindowEnergy, 1)} kWh ·{' '}
                {formatNpr(stationWindowRevenue)} across {stationChartData.length}{' '}
                {stationChartData.length === 1 ? 'hub' : 'hubs'}
              </p>
            </div>

            <GraphControls
              label="Station-Wise Energy Sales"
              period={stationPeriod}
              onPeriodChange={setStationPeriod}
              onDownload={handleDownloadStations}
              downloaded={downloadedChart === 'stations'}
            />
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={stationChartData}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 12, bottom: 4 }}
              >
                <defs>
                  <linearGradient id="stationBarGradient" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#991B1B" />
                    <stop offset="100%" stopColor="#DC2626" />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fontSize: 11, fill: axisTickColor }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                />
                <YAxis
                  dataKey="stationCode"
                  type="category"
                  tick={{ fontSize: 11, fill: axisTickColor }}
                  axisLine={false}
                  tickLine={false}
                  width={90}
                />
                <Tooltip content={<DashboardTooltip mode="station" />} />
                <Bar
                  dataKey="energyKwh"
                  name="Energy (kWh)"
                  fill="url(#stationBarGradient)"
                  radius={[0, 6, 6, 0]}
                  barSize={22}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 4: Connector Standard Mix & Hardware Availability */}
        <div className={`lg:col-span-5 xl:col-span-4 rounded-2xl p-5 flex flex-col justify-between ${CARD_3D_CLASS}`}>
          <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Connector Standard Mix
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                CCS2 vs GB/T · {PERIOD_LABELS[connectorPeriod].window}
              </p>
            </div>

            <GraphControls
              label="Connector Standard Mix"
              period={connectorPeriod}
              onPeriodChange={setConnectorPeriod}
              onDownload={handleDownloadConnectors}
              downloaded={downloadedChart === 'connectors'}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3 items-center my-1">
            <div className="relative h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={connectorChartData}
                    dataKey={connectorPieDataKey}
                    nameKey="type"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={70}
                    paddingAngle={3}
                    strokeWidth={0}
                  >
                    {connectorChartData.map((entry, idx) => (
                      <Cell key={entry.type} fill={pieColors[idx % pieColors.length]} />
                    ))}
                  </Pie>
                  <Tooltip content={<DashboardTooltip mode="connector" />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-mono text-lg font-semibold text-slate-900 dark:text-white tabular-nums leading-none">
                  {connectorTotalEnergy > 0
                    ? `${formatNumber(connectorTotalEnergy, 0)}`
                    : connectorTotalHardware}
                </span>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                  {connectorTotalEnergy > 0 ? 'kWh total' : 'connectors'}
                </span>
              </div>
            </div>

            <div className="space-y-3">
              {connectorChartData.map((entry, idx) => {
                const shareBase =
                  connectorPieDataKey === 'energyKwh'
                    ? connectorTotalEnergy
                    : connectorTotalHardware;
                const shareVal =
                  connectorPieDataKey === 'energyKwh' ? entry.energyKwh : entry.count;
                const sharePct = shareBase > 0 ? Math.round((shareVal / shareBase) * 100) : 0;

                return (
                  <div key={entry.type} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: pieColors[idx % pieColors.length] }}
                        />
                        {entry.type}
                      </span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 font-medium">
                        {sharePct}%
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {entry.count} guns · {formatNumber(entry.energyKwh, 1)} kWh · {entry.sessions} sess.
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-2 text-center">
            {charts.availabilityBreakdown.map((item) => (
              <div key={item.status}>
                <div
                  className={`font-mono text-base font-semibold tabular-nums ${
                    item.status === 'Online'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : item.status === 'Faulted' && item.count > 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {item.count}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.status}</div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
