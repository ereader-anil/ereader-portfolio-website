import { exportRowsToCsv } from './format';

export type DashboardPeriod = 'daily' | 'monthly' | 'yearly';

export interface TimeSeriesPoint {
  key: string;
  label: string;
  date: string;
  energyKwh: number;
  revenueNpr: number;
  electricityCostNpr: number;
  netMarginNpr: number;
  sessions: number;
}

export interface StationPeriodDetailRow {
  periodKey: string;
  periodLabel: string;
  stationId: string;
  stationCode: string;
  stationName: string;
  sessions: number;
  energyKwh: number;
  revenueNpr: number;
}

export interface ConnectorPeriodDetailRow {
  periodKey: string;
  periodLabel: string;
  type: string;
  connectors: number;
  sessions: number;
  energyKwh: number;
  revenueNpr: number;
}

function todayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

function sanitizeSlug(label: string): string {
  return label
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'All_Stations';
}

/**
 * Downloads Day-wise, Month-wise, and Year-wise Energy Delivered details in one structured CSV.
 */
export function downloadEnergyAllPeriodsCsv(
  timeSeries: Record<DashboardPeriod, TimeSeriesPoint[]>,
  scopeLabel: string
): void {
  const rows: Record<string, unknown>[] = [];
  const periods: Array<{ key: DashboardPeriod; tag: string }> = [
    { key: 'daily', tag: 'DAY_WISE' },
    { key: 'monthly', tag: 'MONTH_WISE' },
    { key: 'yearly', tag: 'YEAR_WISE' },
  ];

  for (const { key, tag } of periods) {
    for (const pt of timeSeries[key] || []) {
      rows.push({
        Granularity: tag,
        Period_Key: pt.key,
        Period_Label: pt.label,
        Scope: scopeLabel,
        Energy_Delivered_kWh: Number(pt.energyKwh.toFixed(2)),
        Sessions: pt.sessions,
        Avg_kWh_Per_Session: pt.sessions > 0 ? Number((pt.energyKwh / pt.sessions).toFixed(2)) : 0,
      });
    }
  }

  exportRowsToCsv(
    `PRIME_CHARGE_Energy_DayMonthYear_${sanitizeSlug(scopeLabel)}_${todayStamp()}.csv`,
    rows
  );
}

/**
 * Downloads Day-wise, Month-wise, and Year-wise Revenue, Cost, Net Margin & Sessions details.
 */
export function downloadRevenueAllPeriodsCsv(
  timeSeries: Record<DashboardPeriod, TimeSeriesPoint[]>,
  scopeLabel: string
): void {
  const rows: Record<string, unknown>[] = [];
  const periods: Array<{ key: DashboardPeriod; tag: string }> = [
    { key: 'daily', tag: 'DAY_WISE' },
    { key: 'monthly', tag: 'MONTH_WISE' },
    { key: 'yearly', tag: 'YEAR_WISE' },
  ];

  for (const { key, tag } of periods) {
    for (const pt of timeSeries[key] || []) {
      rows.push({
        Granularity: tag,
        Period_Key: pt.key,
        Period_Label: pt.label,
        Scope: scopeLabel,
        Gross_Revenue_NPR: Number(pt.revenueNpr.toFixed(2)),
        Electricity_Cost_NPR: Number(pt.electricityCostNpr.toFixed(2)),
        Net_Margin_NPR: Number(pt.netMarginNpr.toFixed(2)),
        Sessions: pt.sessions,
        Energy_kWh: Number(pt.energyKwh.toFixed(2)),
        Avg_Revenue_Per_Session_NPR:
          pt.sessions > 0 ? Number((pt.revenueNpr / pt.sessions).toFixed(2)) : 0,
      });
    }
  }

  exportRowsToCsv(
    `PRIME_CHARGE_Revenue_DayMonthYear_${sanitizeSlug(scopeLabel)}_${todayStamp()}.csv`,
    rows
  );
}

/**
 * Downloads Day-wise, Month-wise, and Year-wise Station Performance details.
 */
export function downloadStationWiseAllPeriodsCsv(
  stationPeriodDetails: Record<DashboardPeriod, StationPeriodDetailRow[]>,
  scopeLabel: string
): void {
  const rows: Record<string, unknown>[] = [];
  const periods: Array<{ key: DashboardPeriod; tag: string }> = [
    { key: 'daily', tag: 'DAY_WISE' },
    { key: 'monthly', tag: 'MONTH_WISE' },
    { key: 'yearly', tag: 'YEAR_WISE' },
  ];

  for (const { key, tag } of periods) {
    for (const item of stationPeriodDetails[key] || []) {
      rows.push({
        Granularity: tag,
        Period_Key: item.periodKey,
        Period_Label: item.periodLabel,
        Station_Code: item.stationCode,
        Station_Name: item.stationName,
        Sessions: item.sessions,
        Energy_Delivered_kWh: Number(item.energyKwh.toFixed(2)),
        Gross_Revenue_NPR: Number(item.revenueNpr.toFixed(2)),
      });
    }
  }

  exportRowsToCsv(
    `PRIME_CHARGE_StationWise_DayMonthYear_${sanitizeSlug(scopeLabel)}_${todayStamp()}.csv`,
    rows
  );
}

/**
 * Downloads Day-wise, Month-wise, and Year-wise Connector Standard Mix (CCS2 vs GB/T) details.
 */
export function downloadConnectorMixAllPeriodsCsv(
  connectorPeriodDetails: Record<DashboardPeriod, ConnectorPeriodDetailRow[]>,
  scopeLabel: string
): void {
  const rows: Record<string, unknown>[] = [];
  const periods: Array<{ key: DashboardPeriod; tag: string }> = [
    { key: 'daily', tag: 'DAY_WISE' },
    { key: 'monthly', tag: 'MONTH_WISE' },
    { key: 'yearly', tag: 'YEAR_WISE' },
  ];

  for (const { key, tag } of periods) {
    for (const item of connectorPeriodDetails[key] || []) {
      rows.push({
        Granularity: tag,
        Period_Key: item.periodKey,
        Period_Label: item.periodLabel,
        Scope: scopeLabel,
        Connector_Standard: item.type,
        Installed_Connectors: item.connectors,
        Sessions: item.sessions,
        Energy_Delivered_kWh: Number(item.energyKwh.toFixed(2)),
        Gross_Revenue_NPR: Number(item.revenueNpr.toFixed(2)),
      });
    }
  }

  exportRowsToCsv(
    `PRIME_CHARGE_ConnectorMix_DayMonthYear_${sanitizeSlug(scopeLabel)}_${todayStamp()}.csv`,
    rows
  );
}
