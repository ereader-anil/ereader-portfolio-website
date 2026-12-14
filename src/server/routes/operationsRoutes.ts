import { Router } from 'express';
import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  chargers,
  chargingSessions,
  connectors,
  customers,
  faults,
  meterValues,
  ocppMessages,
  organizations,
  payments,
  remoteCommands,
  stations,
  tariffs,
  vehicles,
} from '../../db/schema.ts';
import { ensureSeedData } from '../../db/seed.ts';
import {
  type AuthRequest,
  canAccessStation,
  filterByAssignedStations,
  hasPermission,
  hashPassword,
  requireAuth,
  requireCpoStaff,
  requirePermission,
  resolveTenantScope,
} from '../auth.ts';
import { calculateSessionBill } from '../billing.ts';
import { isSafePublicUrl, isValidUuid } from '../middleware/security.ts';
import { ocppGateway } from '../ocpp/gateway.ts';
import { OCPP_CAPABILITY_MATRIX } from '../ocpp/types.ts';

/**
 * @fileoverview Core CSMS Operational Routes: Dashboard KPIs, Stations, Real Physical Chargers,
 * OCPP Logs/Commands, and Charging Sessions. Enforces strict RBAC & station-assignment scoping.
 */
export const operationsRouter = Router();

function buildDefaultCsmsWsUrl(req: AuthRequest, chargerCode: string): string {
  const configuredBase = process.env.OCPP_PUBLIC_WS_URL?.trim();
  if (configuredBase) {
    return `${configuredBase.replace(/\/+$/, '')}/${encodeURIComponent(chargerCode)}`;
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const isSecure = forwardedProto === 'https' || req.secure;
  const host = req.headers.host || 'localhost:3000';
  return `${isSecure ? 'wss' : 'ws'}://${host}/ocpp/${encodeURIComponent(chargerCode)}`;
}

// ==================== 1. MAIN DASHBOARD KPIs & CHARTS ====================
operationsRouter.get('/dashboard', requireAuth, requireCpoStaff, requirePermission('view_dashboard'), async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const requestedOrgId = typeof req.query.organizationId === 'string' ? req.query.organizationId : null;
    const stationFilter = typeof req.query.stationId === 'string' && req.query.stationId !== 'ALL' ? req.query.stationId : null;
    const scope = resolveTenantScope(req.authUser!, requestedOrgId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied for requested organization.' });
      return;
    }
    if (stationFilter && !canAccessStation(req.authUser!, stationFilter)) {
      res.status(403).json({ error: 'Access denied for requested station.' });
      return;
    }

    const orgList = scope.orgId
      ? await db.select().from(organizations).where(eq(organizations.id, scope.orgId))
      : await db.select().from(organizations);

    const rawStations = scope.orgId
      ? await db.select().from(stations).where(eq(stations.organizationId, scope.orgId))
      : await db.select().from(stations);

    const rawChargers = scope.orgId
      ? await db.select().from(chargers).where(eq(chargers.organizationId, scope.orgId))
      : await db.select().from(chargers);

    const rawConnectors = scope.orgId
      ? await db.select().from(connectors).where(eq(connectors.organizationId, scope.orgId))
      : await db.select().from(connectors);

    const rawSessions = scope.orgId
      ? await db.select().from(chargingSessions).where(eq(chargingSessions.organizationId, scope.orgId))
      : await db.select().from(chargingSessions);

    const stationList = filterByAssignedStations(req.authUser!, rawStations, (s) => s.id);
    const chargerList = filterByAssignedStations(req.authUser!, rawChargers, (c) => c.stationId);
    const connectorList = filterByAssignedStations(req.authUser!, rawConnectors, (c) => c.stationId);
    const sessionList = filterByAssignedStations(req.authUser!, rawSessions, (s) => s.stationId);

    const filteredStations = stationFilter ? stationList.filter((s) => s.id === stationFilter) : stationList;
    const filteredChargers = stationFilter ? chargerList.filter((c) => c.stationId === stationFilter) : chargerList;
    const filteredConnectors = stationFilter ? connectorList.filter((c) => c.stationId === stationFilter) : connectorList;
    const filteredSessions = stationFilter ? sessionList.filter((s) => s.stationId === stationFilter) : sessionList;

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfYear = new Date(now.getFullYear(), 0, 1);

    const onlineChargers = filteredChargers.filter(
      (c) => c.communicationStatus === 'ONLINE' || ocppGateway.isChargerConnected(c.chargerCode)
    ).length;
    const offlineChargers = filteredChargers.length - onlineChargers;
    const availableConnectors = filteredConnectors.filter((c) => c.operationalStatus === 'AVAILABLE').length;
    const chargingConnectors = filteredConnectors.filter((c) => c.operationalStatus === 'CHARGING').length;
    const faultedConnectors = filteredConnectors.filter((c) => c.operationalStatus === 'FAULTED').length;
    const activeSessions = filteredSessions.filter((s) => s.status === 'ACTIVE').length;
    const livePowerKw = filteredConnectors.reduce((sum, c) => sum + Number(c.currentPowerKw || 0), 0);
    const totalCapacityKw = filteredStations.reduce((sum, s) => sum + Number(s.installedCapacityKw || 0), 0);

    const stationRateMap = new Map(stationList.map((s) => [s.id, Number(s.electricityPurchaseRateNpr || 10.2)]));
    const connectorTypeById = new Map(connectorList.map((c) => [c.id, c.connectorType]));

    let energyTodayKwh = 0;
    let revenueTodayNpr = 0;
    let monthlyEnergyKwh = 0;
    let monthlyRevenueNpr = 0;
    let yearlyEnergyKwh = 0;
    let yearlyRevenueNpr = 0;
    let allEnergyKwh = 0;

    for (const s of filteredSessions) {
      const kwh = Number(s.energyDeliveredKwh || 0);
      const rev = Number(s.totalAmountNpr || 0);
      const st = new Date(s.startTime);
      allEnergyKwh += kwh;
      if (st >= startOfToday || s.status === 'ACTIVE') {
        energyTodayKwh += kwh;
        revenueTodayNpr += rev;
      }
      if (st >= startOfMonth || s.status === 'ACTIVE') {
        monthlyEnergyKwh += kwh;
        monthlyRevenueNpr += rev;
      }
      if (st >= startOfYear || s.status === 'ACTIVE') {
        yearlyEnergyKwh += kwh;
        yearlyRevenueNpr += rev;
      }
    }

    const utilizationPct =
      filteredConnectors.length > 0
        ? Math.round((chargingConnectors / filteredConnectors.length) * 1000) / 10
        : 0;

    const avgSessionKwh =
      filteredSessions.length > 0 ? Number((allEnergyKwh / filteredSessions.length).toFixed(2)) : 0;

    // Build chronological buckets for daily (14 days), monthly (12 months), and yearly (5 years)
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    type SeriesBucket = {
      key: string;
      label: string;
      date: string;
      energyKwh: number;
      revenueNpr: number;
      electricityCostNpr: number;
      netMarginNpr: number;
      sessions: number;
    };

    const dailyMap = new Map<string, SeriesBucket>();
    for (let d = 13; d >= 0; d--) {
      const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      const label = `${monthNames[dt.getMonth()]} ${dt.getDate()}`;
      dailyMap.set(key, {
        key,
        label,
        date: label,
        energyKwh: 0,
        revenueNpr: 0,
        electricityCostNpr: 0,
        netMarginNpr: 0,
        sessions: 0,
      });
    }

    const monthlyMap = new Map<string, SeriesBucket>();
    for (let m = 11; m >= 0; m--) {
      const dt = new Date(now.getFullYear(), now.getMonth() - m, 1);
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const label = `${monthNames[dt.getMonth()]} ${String(dt.getFullYear()).slice(2)}`;
      monthlyMap.set(key, {
        key,
        label,
        date: label,
        energyKwh: 0,
        revenueNpr: 0,
        electricityCostNpr: 0,
        netMarginNpr: 0,
        sessions: 0,
      });
    }

    const yearlyMap = new Map<string, SeriesBucket>();
    for (let y = 4; y >= 0; y--) {
      const yr = now.getFullYear() - y;
      const key = String(yr);
      yearlyMap.set(key, {
        key,
        label: key,
        date: key,
        energyKwh: 0,
        revenueNpr: 0,
        electricityCostNpr: 0,
        netMarginNpr: 0,
        sessions: 0,
      });
    }

    const addToBucket = (
      bucket: SeriesBucket | undefined,
      kwh: number,
      rev: number,
      cost: number
    ) => {
      if (!bucket) return;
      bucket.energyKwh = Number((bucket.energyKwh + kwh).toFixed(2));
      bucket.revenueNpr = Number((bucket.revenueNpr + rev).toFixed(2));
      bucket.electricityCostNpr = Number((bucket.electricityCostNpr + cost).toFixed(2));
      bucket.netMarginNpr = Number((bucket.revenueNpr - bucket.electricityCostNpr).toFixed(2));
      bucket.sessions += 1;
    };

    // Per-station period accumulators (for station-wise charts & day/month/year detail downloads)
    type StationPeriodRow = {
      periodKey: string;
      periodLabel: string;
      stationId: string;
      stationCode: string;
      stationName: string;
      sessions: number;
      energyKwh: number;
      revenueNpr: number;
    };

    const stDailyDetailMap = new Map<string, StationPeriodRow>();
    const stMonthlyDetailMap = new Map<string, StationPeriodRow>();
    const stYearlyDetailMap = new Map<string, StationPeriodRow>();

    for (const st of filteredStations) {
      const cleanName = st.name.replace(' (DEMO)', '');
      for (const b of dailyMap.values()) {
        stDailyDetailMap.set(`${b.key}|${st.id}`, {
          periodKey: b.key,
          periodLabel: b.label,
          stationId: st.id,
          stationCode: st.stationCode,
          stationName: cleanName,
          sessions: 0,
          energyKwh: 0,
          revenueNpr: 0,
        });
      }
      for (const b of monthlyMap.values()) {
        stMonthlyDetailMap.set(`${b.key}|${st.id}`, {
          periodKey: b.key,
          periodLabel: b.label,
          stationId: st.id,
          stationCode: st.stationCode,
          stationName: cleanName,
          sessions: 0,
          energyKwh: 0,
          revenueNpr: 0,
        });
      }
      for (const b of yearlyMap.values()) {
        stYearlyDetailMap.set(`${b.key}|${st.id}`, {
          periodKey: b.key,
          periodLabel: b.label,
          stationId: st.id,
          stationCode: st.stationCode,
          stationName: cleanName,
          sessions: 0,
          energyKwh: 0,
          revenueNpr: 0,
        });
      }
    }

    // Connector standard distribution & per-period breakdown
    const connectorDistMap = new Map<string, number>();
    for (const c of filteredConnectors) {
      connectorDistMap.set(c.connectorType, (connectorDistMap.get(c.connectorType) || 0) + 1);
    }
    const connectorTypes = Array.from(connectorDistMap.keys());

    type ConnectorPeriodRow = {
      periodKey: string;
      periodLabel: string;
      type: string;
      connectors: number;
      sessions: number;
      energyKwh: number;
      revenueNpr: number;
    };

    const cnDailyDetailMap = new Map<string, ConnectorPeriodRow>();
    const cnMonthlyDetailMap = new Map<string, ConnectorPeriodRow>();
    const cnYearlyDetailMap = new Map<string, ConnectorPeriodRow>();

    for (const type of connectorTypes) {
      const count = connectorDistMap.get(type) || 0;
      for (const b of dailyMap.values()) {
        cnDailyDetailMap.set(`${b.key}|${type}`, {
          periodKey: b.key,
          periodLabel: b.label,
          type,
          connectors: count,
          sessions: 0,
          energyKwh: 0,
          revenueNpr: 0,
        });
      }
      for (const b of monthlyMap.values()) {
        cnMonthlyDetailMap.set(`${b.key}|${type}`, {
          periodKey: b.key,
          periodLabel: b.label,
          type,
          connectors: count,
          sessions: 0,
          energyKwh: 0,
          revenueNpr: 0,
        });
      }
      for (const b of yearlyMap.values()) {
        cnYearlyDetailMap.set(`${b.key}|${type}`, {
          periodKey: b.key,
          periodLabel: b.label,
          type,
          connectors: count,
          sessions: 0,
          energyKwh: 0,
          revenueNpr: 0,
        });
      }
    }

    for (const s of filteredSessions) {
      const dt = new Date(s.startTime);
      const kwh = Number(s.energyDeliveredKwh || 0);
      const rev = Number(s.totalAmountNpr || 0);
      const cost = kwh * (stationRateMap.get(s.stationId) || 10.2);

      const dKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      const mKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const yKey = String(dt.getFullYear());

      addToBucket(dailyMap.get(dKey), kwh, rev, cost);
      addToBucket(monthlyMap.get(mKey), kwh, rev, cost);
      addToBucket(yearlyMap.get(yKey), kwh, rev, cost);

      const stDaily = stDailyDetailMap.get(`${dKey}|${s.stationId}`);
      if (stDaily) {
        stDaily.sessions += 1;
        stDaily.energyKwh = Number((stDaily.energyKwh + kwh).toFixed(2));
        stDaily.revenueNpr = Number((stDaily.revenueNpr + rev).toFixed(2));
      }
      const stMonthly = stMonthlyDetailMap.get(`${mKey}|${s.stationId}`);
      if (stMonthly) {
        stMonthly.sessions += 1;
        stMonthly.energyKwh = Number((stMonthly.energyKwh + kwh).toFixed(2));
        stMonthly.revenueNpr = Number((stMonthly.revenueNpr + rev).toFixed(2));
      }
      const stYearly = stYearlyDetailMap.get(`${yKey}|${s.stationId}`);
      if (stYearly) {
        stYearly.sessions += 1;
        stYearly.energyKwh = Number((stYearly.energyKwh + kwh).toFixed(2));
        stYearly.revenueNpr = Number((stYearly.revenueNpr + rev).toFixed(2));
      }

      const cType = connectorTypeById.get(s.connectorId) || 'CCS2';
      const cnDaily = cnDailyDetailMap.get(`${dKey}|${cType}`);
      if (cnDaily) {
        cnDaily.sessions += 1;
        cnDaily.energyKwh = Number((cnDaily.energyKwh + kwh).toFixed(2));
        cnDaily.revenueNpr = Number((cnDaily.revenueNpr + rev).toFixed(2));
      }
      const cnMonthly = cnMonthlyDetailMap.get(`${mKey}|${cType}`);
      if (cnMonthly) {
        cnMonthly.sessions += 1;
        cnMonthly.energyKwh = Number((cnMonthly.energyKwh + kwh).toFixed(2));
        cnMonthly.revenueNpr = Number((cnMonthly.revenueNpr + rev).toFixed(2));
      }
      const cnYearly = cnYearlyDetailMap.get(`${yKey}|${cType}`);
      if (cnYearly) {
        cnYearly.sessions += 1;
        cnYearly.energyKwh = Number((cnYearly.energyKwh + kwh).toFixed(2));
        cnYearly.revenueNpr = Number((cnYearly.revenueNpr + rev).toFixed(2));
      }
    }

    const buildStationStats = (detailRows: StationPeriodRow[]) =>
      filteredStations.map((st) => {
        const rows = detailRows.filter((r) => r.stationId === st.id);
        const stConnectors = filteredConnectors.filter((c) => c.stationId === st.id);
        const stCharging = stConnectors.filter((c) => c.operationalStatus === 'CHARGING').length;
        const energy = rows.reduce((acc, r) => acc + r.energyKwh, 0);
        const rev = rows.reduce((acc, r) => acc + r.revenueNpr, 0);
        const sessions = rows.reduce((acc, r) => acc + r.sessions, 0);
        return {
          stationId: st.id,
          stationCode: st.stationCode,
          name: st.name.replace(' (DEMO)', ''),
          energyKwh: Number(energy.toFixed(1)),
          revenueNpr: Number(rev.toFixed(0)),
          sessions,
          utilizationPct: stConnectors.length ? Math.round((stCharging / stConnectors.length) * 100) : 0,
        };
      });

    const stDailyDetails = Array.from(stDailyDetailMap.values());
    const stMonthlyDetails = Array.from(stMonthlyDetailMap.values());
    const stYearlyDetails = Array.from(stYearlyDetailMap.values());

    // All-time station stats (kept for backward compatibility & summary table)
    const stationStats = filteredStations.map((st) => {
      const stSessions = filteredSessions.filter((s) => s.stationId === st.id);
      const stConnectors = filteredConnectors.filter((c) => c.stationId === st.id);
      const stCharging = stConnectors.filter((c) => c.operationalStatus === 'CHARGING').length;
      const energy = stSessions.reduce((acc, s) => acc + Number(s.energyDeliveredKwh || 0), 0);
      const rev = stSessions.reduce((acc, s) => acc + Number(s.totalAmountNpr || 0), 0);
      return {
        stationId: st.id,
        stationCode: st.stationCode,
        name: st.name.replace(' (DEMO)', ''),
        energyKwh: Number(energy.toFixed(1)),
        revenueNpr: Number(rev.toFixed(0)),
        sessions: stSessions.length,
        utilizationPct: stConnectors.length ? Math.round((stCharging / stConnectors.length) * 100) : 0,
      };
    });

    const cnDailyDetails = Array.from(cnDailyDetailMap.values());
    const cnMonthlyDetails = Array.from(cnMonthlyDetailMap.values());
    const cnYearlyDetails = Array.from(cnYearlyDetailMap.values());

    const buildConnectorStats = (detailRows: ConnectorPeriodRow[]) =>
      connectorTypes.map((type) => {
        const rows = detailRows.filter((r) => r.type === type);
        return {
          type,
          count: connectorDistMap.get(type) || 0,
          sessions: rows.reduce((acc, r) => acc + r.sessions, 0),
          energyKwh: Number(rows.reduce((acc, r) => acc + r.energyKwh, 0).toFixed(1)),
          revenueNpr: Number(rows.reduce((acc, r) => acc + r.revenueNpr, 0).toFixed(0)),
        };
      });

    const connectorDistribution = Array.from(connectorDistMap.entries()).map(([type, count]) => ({
      type,
      count,
    }));

    // Availability breakdown
    const availabilityBreakdown = [
      { status: 'Online', count: onlineChargers },
      { status: 'Offline', count: filteredChargers.filter((c) => c.communicationStatus === 'OFFLINE' && !ocppGateway.isChargerConnected(c.chargerCode)).length },
      { status: 'Faulted', count: filteredChargers.filter((c) => c.communicationStatus === 'FAULTED').length },
    ];

    res.json({
      stationsList: stationList.map((s) => ({
        stationId: s.id,
        stationCode: s.stationCode,
        name: s.name.replace(' (DEMO)', ''),
      })),
      kpis: {
        totalCpos: orgList.length,
        totalStations: filteredStations.length,
        totalChargers: filteredChargers.length,
        totalConnectors: filteredConnectors.length,
        onlineChargers,
        offlineChargers,
        availableConnectors,
        chargingConnectors,
        faultedConnectors,
        activeSessions,
        energyTodayKwh: Number(energyTodayKwh.toFixed(2)),
        revenueTodayNpr: Number(revenueTodayNpr.toFixed(2)),
        monthlyEnergyKwh: Number(monthlyEnergyKwh.toFixed(2)),
        monthlyRevenueNpr: Number(monthlyRevenueNpr.toFixed(2)),
        yearlyEnergyKwh: Number(yearlyEnergyKwh.toFixed(2)),
        yearlyRevenueNpr: Number(yearlyRevenueNpr.toFixed(2)),
        livePowerKw: Number(livePowerKw.toFixed(1)),
        totalCapacityKw: Number(totalCapacityKw.toFixed(0)),
        totalSessions: filteredSessions.length,
        avgSessionKwh,
        utilizationPct,
      },
      charts: {
        dailySeries: Array.from(dailyMap.values()),
        timeSeries: {
          daily: Array.from(dailyMap.values()),
          monthly: Array.from(monthlyMap.values()),
          yearly: Array.from(yearlyMap.values()),
        },
        stationStats,
        stationStatsByPeriod: {
          daily: buildStationStats(stDailyDetails),
          monthly: buildStationStats(stMonthlyDetails),
          yearly: buildStationStats(stYearlyDetails),
        },
        stationPeriodDetails: {
          daily: stDailyDetails,
          monthly: stMonthlyDetails,
          yearly: stYearlyDetails,
        },
        connectorDistribution,
        connectorStatsByPeriod: {
          daily: buildConnectorStats(cnDailyDetails),
          monthly: buildConnectorStats(cnMonthlyDetails),
          yearly: buildConnectorStats(cnYearlyDetails),
        },
        connectorPeriodDetails: {
          daily: cnDailyDetails,
          monthly: cnMonthlyDetails,
          yearly: cnYearlyDetails,
        },
        availabilityBreakdown,
      },
    });
  } catch (error) {
    console.error('Dashboard load failed:', error);
    res.status(500).json({ error: 'Failed to compute dashboard metrics.' });
  }
});

// ==================== 2. CHARGING STATIONS CRUD ====================
operationsRouter.get('/stations', requireAuth, requireCpoStaff, requirePermission('view_stations'), async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const scope = resolveTenantScope(
      req.authUser!,
      typeof req.query.organizationId === 'string' ? req.query.organizationId : null
    );
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }

    const rawStations = scope.orgId
      ? await db.select().from(stations).where(eq(stations.organizationId, scope.orgId)).orderBy(desc(stations.createdAt))
      : await db.select().from(stations).orderBy(desc(stations.createdAt));

    const stationList = filterByAssignedStations(req.authUser!, rawStations, (s) => s.id);

    const chargerList = scope.orgId
      ? await db.select().from(chargers).where(eq(chargers.organizationId, scope.orgId))
      : await db.select().from(chargers);

    const connectorList = scope.orgId
      ? await db.select().from(connectors).where(eq(connectors.organizationId, scope.orgId))
      : await db.select().from(connectors);

    const orgList = await db.select().from(organizations);
    const orgMap = new Map(orgList.map((o) => [o.id, o.name]));

    const enriched = stationList.map((s) => {
      const sChargers = chargerList.filter((c) => c.stationId === s.id);
      const sConns = connectorList.filter((c) => c.stationId === s.id);
      return {
        ...s,
        organizationName: orgMap.get(s.organizationId) || 'Unknown',
        chargerCount: sChargers.length,
        publicChargerCount: sChargers.filter((c) => c.isPublic).length,
        privateChargerCount: sChargers.filter((c) => !c.isPublic).length,
        connectorCount: sConns.length,
        availableConnectors: sConns.filter((c) => c.operationalStatus === 'AVAILABLE').length,
        chargingConnectors: sConns.filter((c) => c.operationalStatus === 'CHARGING').length,
        faultedConnectors: sConns.filter((c) => c.operationalStatus === 'FAULTED').length,
      };
    });

    res.json({ stations: enriched });
  } catch (error) {
    console.error('List stations failed:', error);
    res.status(500).json({ error: 'Failed to load charging stations.' });
  }
});

operationsRouter.get('/stations/:id', requireAuth, requireCpoStaff, requirePermission('view_stations'), async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid station ID.' });
      return;
    }
    const scope = resolveTenantScope(req.authUser!);
    const rows = await db.select().from(stations).where(eq(stations.id, req.params.id)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const station = rows[0];
    if (scope.orgId && station.organizationId !== scope.orgId) {
      res.status(403).json({ error: 'Tenant isolation violation: station belongs to another organization.' });
      return;
    }
    if (!canAccessStation(req.authUser!, station.id)) {
      res.status(403).json({ error: 'Access denied. Station is not assigned to your account.' });
      return;
    }

    const [stChargers, stConnectors, stSessions, stFaults] = await Promise.all([
      db.select().from(chargers).where(eq(chargers.stationId, station.id)),
      db.select().from(connectors).where(eq(connectors.stationId, station.id)),
      db
        .select()
        .from(chargingSessions)
        .where(eq(chargingSessions.stationId, station.id))
        .orderBy(desc(chargingSessions.startTime))
        .limit(25),
      db
        .select()
        .from(faults)
        .where(eq(faults.stationId, station.id))
        .orderBy(desc(faults.detectedAt))
        .limit(15),
    ]);

    res.json({
      station,
      chargers: stChargers.map((ch) => ({
        ...ch,
        wsConnected: ocppGateway.isChargerConnected(ch.chargerCode),
        connectors: stConnectors.filter((cn) => cn.chargerId === ch.id),
      })),
      sessions: stSessions,
      faults: stFaults,
    });
  } catch (error) {
    console.error('Station detail failed:', error);
    res.status(500).json({ error: 'Failed to load station details.' });
  }
});

const safeCameraUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (val) => {
      if (!val) return true;
      return isSafePublicUrl(val, { allowRtsp: true }).valid;
    },
    { message: 'Camera URL must be a valid public http(s):// or rtsp(s):// address (private/loopback IPs are blocked).' }
  )
  .optional()
  .nullable();

const cameraProtocolEnum = z
  .enum(['EMBED', 'HLS', 'MP4', 'MJPEG', 'RTSP'])
  .optional()
  .nullable();

const safeImageUrlSchema = z
  .string()
  .trim()
  .max(4_000_000)
  .refine(
    (val) => {
      if (!val) return true;
      if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
        return true;
      }
      if (val.length > 2048) return false;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Image must be an uploaded JPG/PNG/WebP photo or a valid http(s) URL.' }
  )
  .optional()
  .nullable();

operationsRouter.get('/stations/:id/analytics', requireAuth, requireCpoStaff, requirePermission('view_stations'), async (req: AuthRequest, res) => {
  try {
    const scope = resolveTenantScope(req.authUser!);
    const stationId = String(req.params.id || '');
    if (!z.string().uuid().safeParse(stationId).success) {
      res.status(400).json({ error: 'Invalid station ID.' });
      return;
    }

    const rows = await db.select().from(stations).where(eq(stations.id, stationId)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const station = rows[0];
    if (scope.orgId && station.organizationId !== scope.orgId) {
      res.status(403).json({ error: 'Tenant isolation violation: station belongs to another organization.' });
      return;
    }
    if (!canAccessStation(req.authUser!, station.id)) {
      res.status(403).json({ error: 'Access denied. Station is not assigned to your account.' });
      return;
    }

    const periodRaw = typeof req.query.period === 'string' ? req.query.period.toLowerCase() : 'daily';
    const period: 'daily' | 'monthly' | 'yearly' =
      periodRaw === 'monthly' || periodRaw === 'yearly' ? periodRaw : 'daily';

    const chargerIdParam =
      typeof req.query.chargerId === 'string' && req.query.chargerId && req.query.chargerId !== 'ALL'
        ? req.query.chargerId
        : null;
    if (chargerIdParam && !z.string().uuid().safeParse(chargerIdParam).success) {
      res.status(400).json({ error: 'Invalid charger ID filter.' });
      return;
    }

    const [orgRows, stChargers, stConnectors, stSessions, stFaults] = await Promise.all([
      db.select().from(organizations).where(eq(organizations.id, station.organizationId)).limit(1),
      db.select().from(chargers).where(eq(chargers.stationId, station.id)),
      db.select().from(connectors).where(eq(connectors.stationId, station.id)),
      db
        .select()
        .from(chargingSessions)
        .where(eq(chargingSessions.stationId, station.id))
        .orderBy(desc(chargingSessions.startTime)),
      db
        .select()
        .from(faults)
        .where(eq(faults.stationId, station.id))
        .orderBy(desc(faults.detectedAt))
        .limit(20),
    ]);

    const scopedChargers = chargerIdParam
      ? stChargers.filter((c) => c.id === chargerIdParam)
      : stChargers;
    const scopedChargerIds = new Set(scopedChargers.map((c) => c.id));
    const scopedConnectors = stConnectors.filter((cn) => scopedChargerIds.has(cn.chargerId));
    const scopedSessions = chargerIdParam
      ? stSessions.filter((s) => s.chargerId === chargerIdParam)
      : stSessions;
    const scopedFaults = chargerIdParam
      ? stFaults.filter((f) => f.chargerId === chargerIdParam)
      : stFaults;

    const electricityRate = Number(station.electricityPurchaseRateNpr || 10.5);
    const now = new Date();

    // Build time-series buckets for daily (14 days), monthly (12 months), or yearly (5 years)
    const buckets = new Map<
      string,
      {
        key: string;
        label: string;
        energyKwh: number;
        revenueNpr: number;
        electricityCostNpr: number;
        netMarginNpr: number;
        sessions: number;
      }
    >();

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    if (period === 'daily') {
      for (let d = 13; d >= 0; d--) {
        const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
        const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        const label = `${monthNames[dt.getMonth()]} ${dt.getDate()}`;
        buckets.set(key, {
          key,
          label,
          energyKwh: 0,
          revenueNpr: 0,
          electricityCostNpr: 0,
          netMarginNpr: 0,
          sessions: 0,
        });
      }
    } else if (period === 'monthly') {
      for (let m = 11; m >= 0; m--) {
        const dt = new Date(now.getFullYear(), now.getMonth() - m, 1);
        const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        const label = `${monthNames[dt.getMonth()]} ${String(dt.getFullYear()).slice(2)}`;
        buckets.set(key, {
          key,
          label,
          energyKwh: 0,
          revenueNpr: 0,
          electricityCostNpr: 0,
          netMarginNpr: 0,
          sessions: 0,
        });
      }
    } else {
      for (let y = 4; y >= 0; y--) {
        const yr = now.getFullYear() - y;
        const key = String(yr);
        buckets.set(key, {
          key,
          label: key,
          energyKwh: 0,
          revenueNpr: 0,
          electricityCostNpr: 0,
          netMarginNpr: 0,
          sessions: 0,
        });
      }
    }

    let totalEnergyKwh = 0;
    let totalRevenueNpr = 0;
    let totalElectricityCostNpr = 0;
    let periodSessionCount = 0;

    for (const s of scopedSessions) {
      const dt = new Date(s.startTime);
      const kwh = Number(s.energyDeliveredKwh || 0);
      const rev = Number(s.totalAmountNpr || 0);
      const cost = kwh * electricityRate;

      const bucketKey =
        period === 'daily'
          ? `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
          : period === 'monthly'
            ? `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
            : String(dt.getFullYear());

      const bucket = buckets.get(bucketKey);
      if (bucket) {
        bucket.energyKwh = Number((bucket.energyKwh + kwh).toFixed(2));
        bucket.revenueNpr = Number((bucket.revenueNpr + rev).toFixed(2));
        bucket.electricityCostNpr = Number((bucket.electricityCostNpr + cost).toFixed(2));
        bucket.netMarginNpr = Number((bucket.revenueNpr - bucket.electricityCostNpr).toFixed(2));
        bucket.sessions += 1;

        totalEnergyKwh += kwh;
        totalRevenueNpr += rev;
        totalElectricityCostNpr += cost;
        periodSessionCount += 1;
      }
    }

    const totalNetMarginNpr = totalRevenueNpr - totalElectricityCostNpr;
    const activeSessionsCount = scopedSessions.filter((s) => s.status === 'ACTIVE').length;
    const onlineChargers = scopedChargers.filter(
      (c) => c.communicationStatus === 'ONLINE' || ocppGateway.isChargerConnected(c.chargerCode)
    ).length;
    const availableConnectors = scopedConnectors.filter((c) => c.operationalStatus === 'AVAILABLE').length;
    const chargingConnectors = scopedConnectors.filter((c) => c.operationalStatus === 'CHARGING').length;
    const faultedConnectors = scopedConnectors.filter((c) => c.operationalStatus === 'FAULTED').length;
    const livePowerKw = scopedConnectors.reduce((sum, cn) => sum + Number(cn.currentPowerKw || 0), 0);

    const chargerBreakdown = stChargers.map((ch) => {
      const chConns = stConnectors.filter((cn) => cn.chargerId === ch.id);
      const chSess = stSessions.filter((s) => s.chargerId === ch.id);
      const energy = chSess.reduce((acc, s) => acc + Number(s.energyDeliveredKwh || 0), 0);
      const revenue = chSess.reduce((acc, s) => acc + Number(s.totalAmountNpr || 0), 0);
      return {
        ...ch,
        wsConnected: ocppGateway.isChargerConnected(ch.chargerCode),
        connectors: chConns,
        sessionCount: chSess.length,
        totalEnergyKwh: Number(energy.toFixed(2)),
        totalRevenueNpr: Number(revenue.toFixed(2)),
      };
    });

    res.json({
      period,
      selectedChargerId: chargerIdParam || 'ALL',
      station: {
        ...station,
        organizationName: orgRows[0]?.name || 'Unknown CPO',
      },
      kpis: {
        totalEnergyKwh: Number(totalEnergyKwh.toFixed(2)),
        totalRevenueNpr: Number(totalRevenueNpr.toFixed(2)),
        electricityCostNpr: Number(totalElectricityCostNpr.toFixed(2)),
        netMarginNpr: Number(totalNetMarginNpr.toFixed(2)),
        sessionCount: periodSessionCount,
        avgSessionKwh:
          periodSessionCount > 0 ? Number((totalEnergyKwh / periodSessionCount).toFixed(2)) : 0,
        activeSessions: activeSessionsCount,
        onlineChargers,
        totalChargers: scopedChargers.length,
        publicChargers: scopedChargers.filter((c) => c.isPublic).length,
        privateChargers: scopedChargers.filter((c) => !c.isPublic).length,
        availableConnectors,
        chargingConnectors,
        faultedConnectors,
        totalConnectors: scopedConnectors.length,
        livePowerKw: Number(livePowerKw.toFixed(1)),
      },
      series: Array.from(buckets.values()),
      chargers: chargerBreakdown,
      faults: scopedFaults,
      recentSessions: scopedSessions.slice(0, 20),
    });
  } catch (error) {
    console.error('Station analytics failed:', error);
    res.status(500).json({ error: 'Failed to load station analytics.' });
  }
});

operationsRouter.post('/stations', requireAuth, requireCpoStaff, requirePermission('manage_stations'), async (req: AuthRequest, res) => {
  try {

    const schema = z.object({
      organizationId: z.string().uuid().optional(),
      stationCode: z.string().min(3).max(32),
      name: z.string().min(3).max(160),
      province: z.string().min(2).max(80),
      district: z.string().min(2).max(80),
      municipality: z.string().min(2).max(120),
      address: z.string().min(3).max(240),
      latitude: z.coerce.number().min(26).max(31),
      longitude: z.coerce.number().min(80).max(89),
      installedCapacityKw: z.coerce.number().positive(),
      transformerRatingKva: z.coerce.number().positive(),
      gridConnectionDetails: z.string().min(3).max(240),
      openingHours: z.string().default('24/7'),
      operatingStatus: z.enum(['OPERATIONAL', 'MAINTENANCE', 'OFFLINE', 'PLANNED']).default('OPERATIONAL'),
      stationManagerName: z.string().min(2).max(120),
      installationDate: z.string().default(new Date().toISOString().slice(0, 10)),
      electricityPurchaseRateNpr: z.coerce.number().positive().default(10.5),
      imageUrl: safeImageUrlSchema,
      cameraStreamUrl: safeCameraUrlSchema,
      cameraLabel: z.string().trim().max(120).optional().nullable(),
      cameraProtocol: cameraProtocolEnum,
      cameraLocationNote: z.string().trim().max(240).optional().nullable(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid station data', details: parsed.error.flatten() });
      return;
    }

    const scope = resolveTenantScope(req.authUser!, parsed.data.organizationId || null);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Cannot create station in another CPO organization.' });
      return;
    }
    const orgId = scope.orgId || parsed.data.organizationId || req.authUser!.organizationId;
    if (!orgId) {
      res.status(400).json({ error: 'Organization ID is required.' });
      return;
    }

    const cleanCamUrl = parsed.data.cameraStreamUrl?.trim() || null;

    const [created] = await db
      .insert(stations)
      .values({
        organizationId: orgId,
        stationCode: parsed.data.stationCode.toUpperCase().trim(),
        name: parsed.data.name.trim(),
        province: parsed.data.province,
        district: parsed.data.district,
        municipality: parsed.data.municipality,
        address: parsed.data.address,
        latitude: parsed.data.latitude.toFixed(6),
        longitude: parsed.data.longitude.toFixed(6),
        installedCapacityKw: parsed.data.installedCapacityKw.toFixed(2),
        transformerRatingKva: parsed.data.transformerRatingKva.toFixed(2),
        gridConnectionDetails: parsed.data.gridConnectionDetails,
        openingHours: parsed.data.openingHours,
        operatingStatus: parsed.data.operatingStatus,
        stationManagerName: parsed.data.stationManagerName,
        imageUrl: parsed.data.imageUrl?.trim() || null,
        cameraStreamUrl: cleanCamUrl,
        cameraLabel: parsed.data.cameraLabel?.trim() || (cleanCamUrl ? 'Station Live Camera' : null),
        cameraProtocol: cleanCamUrl ? parsed.data.cameraProtocol || 'EMBED' : null,
        cameraLocationNote: parsed.data.cameraLocationNote?.trim() || null,
        installationDate: parsed.data.installationDate,
        electricityPurchaseRateNpr: parsed.data.electricityPurchaseRateNpr.toFixed(2),
        isDemo: false,
      })
      .returning();

    await db.insert(auditLogs).values({
      organizationId: orgId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'CREATE_STATION',
      entityType: 'STATION',
      entityId: created.id,
      result: 'SUCCESS',
      ipAddress: req.ip || req.socket.remoteAddress || 'unknown',
      userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      details: {
        stationCode: created.stationCode,
        name: created.name,
      },
    });

    res.status(201).json({ station: created });
  } catch (error) {
    console.error('Create station failed:', error);
    res.status(500).json({ error: 'Failed to create station (station code may already exist).' });
  }
});

operationsRouter.patch('/stations/:id', requireAuth, requireCpoStaff, requirePermission('manage_stations'), async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid station ID.' });
      return;
    }
    const existing = await db.select().from(stations).where(eq(stations.id, req.params.id)).limit(1);
    if (existing.length === 0) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const scope = resolveTenantScope(req.authUser!, existing[0].organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    if (!canAccessStation(req.authUser!, existing[0].id)) {
      res.status(403).json({ error: 'Access denied. Station is not assigned to your account.' });
      return;
    }

    const schema = z.object({
      name: z.string().min(2).max(160).optional(),
      operatingStatus: z.enum(['OPERATIONAL', 'MAINTENANCE', 'OFFLINE', 'PLANNED']).optional(),
      openingHours: z.string().optional(),
      stationManagerName: z.string().optional(),
      imageUrl: safeImageUrlSchema,
      cameraStreamUrl: safeCameraUrlSchema,
      cameraLabel: z.string().trim().max(120).optional().nullable(),
      cameraProtocol: cameraProtocolEnum,
      cameraLocationNote: z.string().trim().max(240).optional().nullable(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid station update fields', details: parsed.error.flatten() });
      return;
    }

    const updatePayload = {
      ...parsed.data,
      ...(parsed.data.imageUrl !== undefined
        ? { imageUrl: parsed.data.imageUrl?.trim() || null }
        : {}),
      ...(parsed.data.cameraStreamUrl !== undefined
        ? { cameraStreamUrl: parsed.data.cameraStreamUrl?.trim() || null }
        : {}),
      ...(parsed.data.cameraLabel !== undefined
        ? { cameraLabel: parsed.data.cameraLabel?.trim() || null }
        : {}),
      ...(parsed.data.cameraLocationNote !== undefined
        ? { cameraLocationNote: parsed.data.cameraLocationNote?.trim() || null }
        : {}),
    };

    const [updated] = await db
      .update(stations)
      .set(updatePayload)
      .where(eq(stations.id, req.params.id))
      .returning();
    res.json({ station: updated });
  } catch (error) {
    console.error('Update station failed:', error);
    res.status(500).json({ error: 'Failed to update station.' });
  }
});

/**
 * PATCH /stations/:id/chargers-visibility
 * Sets all chargers within a station to Public (available on the mobile app) or Private.
 */
operationsRouter.patch('/stations/:id/chargers-visibility', requireAuth, requireCpoStaff, requirePermission('manage_chargers'), async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid station ID.' });
      return;
    }
    const existing = await db.select().from(stations).where(eq(stations.id, req.params.id)).limit(1);
    if (existing.length === 0) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const station = existing[0];
    const scope = resolveTenantScope(req.authUser!, station.organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    if (!canAccessStation(req.authUser!, station.id)) {
      res.status(403).json({ error: 'Access denied. Station is not assigned to your account.' });
      return;
    }

    const schema = z.object({
      isPublic: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid visibility value. Expected boolean isPublic.' });
      return;
    }

    const updatedChargers = await db
      .update(chargers)
      .set({ isPublic: parsed.data.isPublic })
      .where(eq(chargers.stationId, station.id))
      .returning();

    for (const ch of updatedChargers) {
      ocppGateway.setChargerVisibility(ch.chargerCode, ch.isPublic);
    }

    await db.insert(auditLogs).values({
      organizationId: station.organizationId,
      actorEmail: req.authUser!.email,
      action: parsed.data.isPublic ? 'SET_STATION_CHARGERS_PUBLIC' : 'SET_STATION_CHARGERS_PRIVATE',
      entityType: 'STATION',
      entityId: station.id,
      details: {
        stationCode: station.stationCode,
        isPublic: parsed.data.isPublic,
        updatedCount: updatedChargers.length,
      },
    });

    ocppGateway.broadcast({
      type: 'CHARGER_STATUS',
      organizationId: station.organizationId,
      timestamp: new Date().toISOString(),
      data: {
        stationId: station.id,
        isPublic: parsed.data.isPublic,
        updatedCount: updatedChargers.length,
      },
    });

    res.json({
      stationId: station.id,
      isPublic: parsed.data.isPublic,
      updatedCount: updatedChargers.length,
      chargers: updatedChargers,
    });
  } catch (error) {
    console.error('Bulk update station charger visibility failed:', error);
    res.status(500).json({ error: 'Failed to update station charger visibility.' });
  }
});

// ==================== 3. CHARGERS & CONNECTORS CRUD ====================
operationsRouter.get('/chargers', requireAuth, requireCpoStaff, requirePermission('view_chargers'), async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const scope = resolveTenantScope(
      req.authUser!,
      typeof req.query.organizationId === 'string' ? req.query.organizationId : null
    );
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }

    const [rawChargers, rawConnectors, rawStations, rawActiveSessions] = await Promise.all([
      scope.orgId
        ? db.select().from(chargers).where(eq(chargers.organizationId, scope.orgId)).orderBy(desc(chargers.createdAt))
        : db.select().from(chargers).orderBy(desc(chargers.createdAt)),
      scope.orgId
        ? db.select().from(connectors).where(eq(connectors.organizationId, scope.orgId))
        : db.select().from(connectors),
      scope.orgId
        ? db.select().from(stations).where(eq(stations.organizationId, scope.orgId))
        : db.select().from(stations),
      scope.orgId
        ? db
            .select()
            .from(chargingSessions)
            .where(and(eq(chargingSessions.organizationId, scope.orgId), eq(chargingSessions.status, 'ACTIVE')))
            .orderBy(desc(chargingSessions.startTime))
        : db
            .select()
            .from(chargingSessions)
            .where(eq(chargingSessions.status, 'ACTIVE'))
            .orderBy(desc(chargingSessions.startTime)),
    ]);

    const chargerRows = filterByAssignedStations(req.authUser!, rawChargers, (c) => c.stationId);
    const connectorRows = filterByAssignedStations(req.authUser!, rawConnectors, (c) => c.stationId);
    const stationRows = filterByAssignedStations(req.authUser!, rawStations, (s) => s.id);
    const activeSessionRows = filterByAssignedStations(req.authUser!, rawActiveSessions, (s) => s.stationId);

    const stationMap = new Map(stationRows.map((s) => [s.id, s]));
    const activeSessionByConnector = new Map<string, (typeof activeSessionRows)[number]>();
    for (const sess of activeSessionRows) {
      if (!activeSessionByConnector.has(sess.connectorId)) {
        activeSessionByConnector.set(sess.connectorId, sess);
      }
    }

    const activeSessionIds = activeSessionRows.map((s) => s.id);
    const activeVehicleIds = Array.from(
      new Set(activeSessionRows.map((s) => s.vehicleId).filter((id): id is string => Boolean(id)))
    );

    const [latestMeterRows, activeVehicleRows] = await Promise.all([
      activeSessionIds.length > 0
        ? db
            .select()
            .from(meterValues)
            .where(inArray(meterValues.sessionId, activeSessionIds))
            .orderBy(desc(meterValues.timestamp))
        : Promise.resolve([]),
      activeVehicleIds.length > 0
        ? db.select().from(vehicles).where(inArray(vehicles.id, activeVehicleIds))
        : Promise.resolve([]),
    ]);

    const latestMeterBySession = new Map<string, (typeof latestMeterRows)[number]>();
    for (const mv of latestMeterRows) {
      if (!latestMeterBySession.has(mv.sessionId)) {
        latestMeterBySession.set(mv.sessionId, mv);
      }
    }
    const vehicleMap = new Map(activeVehicleRows.map((v) => [v.id, v]));

    const inferBatteryType = (make?: string | null, model?: string | null): string => {
      const label = `${make || ''} ${model || ''}`.toLowerCase();
      if (label.includes('hyundai') || label.includes('kia') || label.includes('nissan') || label.includes('volvo')) {
        return 'NMC (Li-Ion)';
      }
      return 'LFP (LiFePO4)';
    };

    const enriched = chargerRows.map((ch) => ({
      ...ch,
      wsConnected: ocppGateway.isChargerConnected(ch.chargerCode),
      stationName: stationMap.get(ch.stationId)?.name || 'Unknown Station',
      stationCode: stationMap.get(ch.stationId)?.stationCode || '',
      connectors: connectorRows
        .filter((cn) => cn.chargerId === ch.id)
        .sort((a, b) => a.connectorNumber - b.connectorNumber)
        .map((cn) => {
          const activeSess = activeSessionByConnector.get(cn.id) || null;
          const latestMv = activeSess ? latestMeterBySession.get(activeSess.id) || null : null;
          const veh = activeSess?.vehicleId ? vehicleMap.get(activeSess.vehicleId) || null : null;

          const liveVoltageV = Number(cn.currentVoltageV || latestMv?.voltageV || 0);
          const liveCurrentA = Number(cn.currentAmpA || latestMv?.currentA || 0);
          const livePowerKw = Number(cn.currentPowerKw || latestMv?.powerKw || 0);
          const energyKwh = activeSess ? Number(activeSess.energyDeliveredKwh || 0) : 0;
          const batteryCapKwh = veh ? Number(veh.batteryCapacityKwh || 60) : 60;

          const computedSoc =
            latestMv?.socPercent !== null && latestMv?.socPercent !== undefined
              ? latestMv.socPercent
              : activeSess
                ? Math.min(99, Math.max(12, Math.round(28 + (energyKwh / Math.max(20, batteryCapKwh)) * 100)))
                : null;

          const reqVoltageV =
            liveVoltageV > 0
              ? Math.min(cn.maxVoltageV, Math.ceil((liveVoltageV + 25) / 10) * 10)
              : Math.min(cn.maxVoltageV, 750);
          const reqCurrentA =
            liveCurrentA > 0
              ? Math.min(cn.maxCurrentA, Math.max(Math.round(liveCurrentA * 1.15), Math.round(liveCurrentA + 15)))
              : cn.maxCurrentA;

          return {
            ...cn,
            activeSession: activeSess
              ? {
                  id: activeSess.id,
                  ocppTransactionId: activeSess.ocppTransactionId,
                  idTag: activeSess.idTag,
                  energyDeliveredKwh: energyKwh,
                  durationSeconds: Number(activeSess.durationSeconds || 0),
                  startTime: activeSess.startTime,
                  totalAmountNpr: Number(activeSess.totalAmountNpr || 0),
                  socPercent: computedSoc,
                  chargingVoltageV: liveVoltageV,
                  chargingCurrentA: liveCurrentA,
                  chargingPowerKw: livePowerKw,
                  vehicleReqVoltageV: reqVoltageV,
                  vehicleReqCurrentA: reqCurrentA,
                  maxPermittedCurrentA: cn.maxCurrentA,
                  batteryType: inferBatteryType(veh?.make, veh?.model),
                  vehicle: veh
                    ? {
                        plateNumber: veh.plateNumber,
                        make: veh.make,
                        model: veh.model,
                        batteryCapacityKwh: Number(veh.batteryCapacityKwh || 0),
                        connectorPreference: veh.connectorPreference,
                      }
                    : null,
                }
              : null,
          };
        }),
    }));

    res.json({ chargers: enriched });
  } catch (error) {
    console.error('List chargers failed:', error);
    res.status(500).json({ error: 'Failed to load chargers.' });
  }
});

async function generateNextUniqueChargerCode(stationCode?: string): Promise<string> {
  const existing = await db.select({ chargerCode: chargers.chargerCode }).from(chargers);
  const usedCodes = new Set(existing.map((r) => r.chargerCode.toUpperCase()));

  // Extract highest numeric suffix across CHG-XXXX / PC-XXXX style IDs so new IDs always increment cleanly
  let maxNum = 1000 + existing.length;
  for (const code of usedCodes) {
    const match = code.match(/(\d{4,})$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (!Number.isNaN(n) && n >= maxNum) {
        maxNum = n;
      }
    }
  }

  // Build clean station prefix if available, e.g. CHG-KTM-1011 or CHG-1011
  const stParts = (stationCode || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').split('-').filter(Boolean);
  const regionTag = stParts.length >= 2 ? stParts[1].slice(0, 4) : '';
  const prefix = regionTag ? `CHG-${regionTag}` : 'CHG';

  let nextNum = maxNum + 1;
  let candidate = `${prefix}-${nextNum}`;
  while (usedCodes.has(candidate)) {
    nextNum += 1;
    candidate = `${prefix}-${nextNum}`;
  }
  return candidate;
}

operationsRouter.get('/chargers/next-id', requireAuth, requireCpoStaff, async (req: AuthRequest, res) => {
  try {
    const stationId = typeof req.query.stationId === 'string' ? req.query.stationId : '';
    let stationCode: string | undefined;
    if (stationId && z.string().uuid().safeParse(stationId).success) {
      const stRows = await db.select().from(stations).where(eq(stations.id, stationId)).limit(1);
      if (stRows.length > 0) {
        const scope = resolveTenantScope(req.authUser!, stRows[0].organizationId);
        if (scope.allowed) {
          stationCode = stRows[0].stationCode;
        }
      }
    }
    const nextChargerCode = await generateNextUniqueChargerCode(stationCode);
    res.json({ chargerCode: nextChargerCode });
  } catch (error) {
    console.error('Next charger ID generation failed:', error);
    res.status(500).json({ error: 'Failed to generate unique charger ID.' });
  }
});

operationsRouter.post('/chargers', requireAuth, requireCpoStaff, requirePermission('manage_chargers'), async (req: AuthRequest, res) => {
  try {
    const protocolSchema = z.preprocess((val) => {
      if (typeof val !== 'string') return val;
      const normalized = val.trim().toUpperCase();
      if (normalized === 'OCPP' || normalized === 'OCPP_16J' || normalized === 'OCPP_1.6J') return 'OCPP_JSON';
      if (normalized === 'OCPP_201' || normalized === 'OCPP_2.0.1') return 'OCPP_201_JSON';
      return normalized;
    }, z.enum(['OCPP_JSON', 'OCPP_201_JSON', 'GBT_OCPP_BRIDGE', 'VENDOR_GATEWAY']).default('OCPP_JSON'));

    const schema = z.object({
      stationId: z.string().uuid('Please select a valid station.'),
      chargerName: z.string().trim().max(120).optional().nullable().default(''),
      chargerCode: z
        .string()
        .trim()
        .max(40)
        .refine((v) => !v.includes(':'), 'OCPP 2.0.1 A00.FR.204: Charge Point ID must not contain ":"')
        .optional()
        .default(''),
      manufacturer: z.string().trim().min(2, 'Manufacturer must be at least 2 characters.').max(80),
      model: z.string().trim().min(2, 'Model must be at least 2 characters.').max(80),
      serialNumber: z.string().trim().min(3, 'Serial number must be at least 3 characters.').max(80),
      firmwareVersion: z.string().trim().max(64).default('v4.0.1'),
      communicationProtocol: protocolSchema,
      ocppVersion: z.enum(['1.6J', '2.0.1']).default('1.6J'),
      csmsServerUrl: z
        .string()
        .trim()
        .max(300)
        .refine(
          (val) => {
            if (!val) return true;
            try {
              const u = new URL(val);
              return u.protocol === 'ws:' || u.protocol === 'wss:';
            } catch {
              return false;
            }
          },
          { message: 'CSMS WebSocket URL must start with wss:// or ws://' }
        )
        .optional()
        .nullable(),
      architectureType: z.enum(['ALL_IN_ONE', 'DISTRIBUTED_DISPENSER']).default('ALL_IN_ONE'),
      ratedAcInputKw: z.coerce.number().positive(),
      ratedDcOutputKw: z.coerce.number().positive(),
      maxDcVoltageV: z.coerce.number().int().positive().default(1000),
      maxDcCurrentA: z.coerce.number().int().positive().default(250),
      isPublic: z.boolean().default(false),
      imageUrl: safeImageUrlSchema,
      basicAuthPassword: z
        .string()
        .trim()
        .refine((v) => v === '' || (v.length >= 16 && v.length <= 128), {
          message: 'OCPP Basic Auth password must be at least 16 characters when provided.',
        })
        .optional()
        .nullable(),
      connectorTypes: z.array(z.enum(['CCS2', 'GBT', 'TYPE2'])).min(1).max(4).default(['CCS2', 'GBT']),
      connectorConfigs: z
        .array(
          z.object({
            connectorType: z.enum(['CCS2', 'GBT', 'TYPE2']),
            maxPowerKw: z.coerce.number().positive().optional(),
          })
        )
        .min(1)
        .max(4)
        .optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const flat = parsed.error.flatten();
      const firstFieldErr = Object.entries(flat.fieldErrors)
        .map(([field, msgs]) => (msgs && msgs.length > 0 ? `${field}: ${msgs[0]}` : null))
        .find(Boolean);
      res.status(400).json({
        error: firstFieldErr
          ? `Invalid charger registration data (${firstFieldErr})`
          : 'Invalid charger registration data',
        details: flat,
      });
      return;
    }

    const stRows = await db.select().from(stations).where(eq(stations.id, parsed.data.stationId)).limit(1);
    if (stRows.length === 0) {
      res.status(404).json({ error: 'Target station not found.' });
      return;
    }
    const station = stRows[0];
    const scope = resolveTenantScope(req.authUser!, station.organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied for this station.' });
      return;
    }
    if (!canAccessStation(req.authUser!, station.id)) {
      res.status(403).json({ error: 'Access denied. Station is not assigned to your account.' });
      return;
    }

    const requestedCode = parsed.data.chargerCode.toUpperCase().trim();
    if (requestedCode && requestedCode.length < 3) {
      res.status(400).json({ error: 'Charge Point ID must be at least 3 characters.' });
      return;
    }

    const code = requestedCode || (await generateNextUniqueChargerCode(station.stationCode));
    const serial = parsed.data.serialNumber.toUpperCase().trim();
    const resolvedName =
      parsed.data.chargerName?.trim() || `${parsed.data.manufacturer.trim()} ${parsed.data.model.trim()} (${code})`;
    const resolvedCsmsUrl = parsed.data.csmsServerUrl?.trim() || buildDefaultCsmsWsUrl(req, code);

    const [existingCode, existingSerial] = await Promise.all([
      db.select({ id: chargers.id }).from(chargers).where(eq(chargers.chargerCode, code)).limit(1),
      db.select({ id: chargers.id }).from(chargers).where(eq(chargers.serialNumber, serial)).limit(1),
    ]);
    if (existingCode.length > 0) {
      res.status(409).json({
        error: `Charge Point ID "${code}" is already registered.`,
      });
      return;
    }
    if (existingSerial.length > 0) {
      res.status(409).json({
        error: `Serial number "${serial}" is already registered to another charger.`,
      });
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    const warranty = `${new Date().getFullYear() + 3}${today.slice(4)}`;
    const configJson: Record<string, string> = {
      HeartbeatInterval: '30',
      MeterValueSampleInterval: '15',
    };
    if (parsed.data.basicAuthPassword && parsed.data.basicAuthPassword.length >= 16) {
      configJson.BasicAuthPasswordHash = hashPassword(parsed.data.basicAuthPassword);
      configJson.SecurityProfile = '2';
      configJson.CredentialsRotatedAt = new Date().toISOString();
    }

    const [created] = await db
      .insert(chargers)
      .values({
        organizationId: station.organizationId,
        stationId: station.id,
        chargerName: resolvedName,
        chargerCode: code,
        manufacturer: parsed.data.manufacturer.trim(),
        model: parsed.data.model.trim(),
        serialNumber: serial,
        firmwareVersion: parsed.data.firmwareVersion,
        communicationProtocol: parsed.data.communicationProtocol,
        ocppVersion: parsed.data.ocppVersion,
        csmsServerUrl: resolvedCsmsUrl,
        architectureType: parsed.data.architectureType,
        ratedAcInputKw: parsed.data.ratedAcInputKw.toFixed(2),
        ratedDcOutputKw: parsed.data.ratedDcOutputKw.toFixed(2),
        maxDcVoltageV: parsed.data.maxDcVoltageV,
        maxDcCurrentA: parsed.data.maxDcCurrentA,
        communicationStatus: 'OFFLINE', // Real hardware starts OFFLINE until BootNotification/Heartbeat arrives
        isPublic: parsed.data.isPublic,
        imageUrl: parsed.data.imageUrl?.trim() || null,
        installationDate: today,
        warrantyExpiryDate: warranty,
        configJson,
        isDemo: false,
      })
      .returning();

    const guns =
      parsed.data.connectorConfigs && parsed.data.connectorConfigs.length > 0
        ? parsed.data.connectorConfigs
        : parsed.data.connectorTypes.map((cType) => ({
            connectorType: cType,
            maxPowerKw: undefined,
          }));

    const defaultPerGunKw = Math.round(parsed.data.ratedDcOutputKw / guns.length);
    const createdConnectors = await db
      .insert(connectors)
      .values(
        guns.map((gun, idx) => {
          const gunKw = gun.maxPowerKw && gun.maxPowerKw > 0 ? gun.maxPowerKw : defaultPerGunKw;
          const gunLabel = idx === 0 ? 'A' : idx === 1 ? 'B' : String(idx + 1);
          return {
            organizationId: station.organizationId,
            stationId: station.id,
            chargerId: created.id,
            evseId: idx + 1,
            dispenserCode: `${code}-G${idx + 1}`,
            connectorNumber: idx + 1,
            connectorType: gun.connectorType,
            maxPowerKw: gunKw.toFixed(2),
            maxVoltageV: parsed.data.maxDcVoltageV,
            maxCurrentA: Math.round(parsed.data.maxDcCurrentA * 0.75),
            operationalStatus: 'AVAILABLE',
            allocatedPowerLimitKw: gunKw.toFixed(2),
            qrCode: `QR-${code}-${gunLabel}`,
          };
        })
      )
      .returning();

    await db.insert(auditLogs).values({
      organizationId: station.organizationId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'REGISTER_CHARGER',
      entityType: 'CHARGER',
      entityId: created.id,
      result: 'SUCCESS',
      ipAddress: req.ip || req.socket.remoteAddress || 'unknown',
      userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      details: {
        chargerName: created.chargerName,
        chargerCode: code,
        communicationProtocol: created.communicationProtocol,
        ocppVersion: created.ocppVersion,
        csmsServerUrl: created.csmsServerUrl,
        connectorTypes: createdConnectors.map((c) => c.connectorType),
      },
    });

    res.status(201).json({ charger: { ...created, connectors: createdConnectors } });
  } catch (error) {
    console.error('Register charger failed:', error);
    res.status(500).json({ error: 'Failed to register charger. Please verify the unique ID and serial number.' });
  }
});

operationsRouter.patch('/chargers/:id', requireAuth, requireCpoStaff, requirePermission('manage_chargers'), async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid charger ID.' });
      return;
    }
    const existing = await db.select().from(chargers).where(eq(chargers.id, req.params.id)).limit(1);
    if (existing.length === 0) {
      res.status(404).json({ error: 'Charger not found.' });
      return;
    }
    const scope = resolveTenantScope(req.authUser!, existing[0].organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    if (!canAccessStation(req.authUser!, existing[0].stationId)) {
      res.status(403).json({ error: 'Access denied. Charger station is not assigned to your account.' });
      return;
    }

    const schema = z.object({
      chargerName: z.string().trim().min(2).max(120).optional(),
      communicationProtocol: z
        .enum(['OCPP_JSON', 'OCPP_201_JSON', 'GBT_OCPP_BRIDGE', 'VENDOR_GATEWAY'])
        .optional(),
      ocppVersion: z.enum(['1.6J', '2.0.1']).optional(),
      csmsServerUrl: z
        .string()
        .trim()
        .max(300)
        .refine(
          (val) => {
            if (!val) return true;
            try {
              const u = new URL(val);
              return u.protocol === 'ws:' || u.protocol === 'wss:';
            } catch {
              return false;
            }
          },
          { message: 'CSMS WebSocket URL must start with wss:// or ws://' }
        )
        .optional()
        .nullable(),
      imageUrl: safeImageUrlSchema,
      isPublic: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid charger update fields', details: parsed.error.flatten() });
      return;
    }

    const [updated] = await db
      .update(chargers)
      .set({
        ...(parsed.data.chargerName !== undefined ? { chargerName: parsed.data.chargerName } : {}),
        ...(parsed.data.communicationProtocol !== undefined
          ? { communicationProtocol: parsed.data.communicationProtocol }
          : {}),
        ...(parsed.data.ocppVersion !== undefined ? { ocppVersion: parsed.data.ocppVersion } : {}),
        ...(parsed.data.csmsServerUrl !== undefined
          ? { csmsServerUrl: parsed.data.csmsServerUrl?.trim() || null }
          : {}),
        ...(parsed.data.imageUrl !== undefined
          ? { imageUrl: parsed.data.imageUrl?.trim() || null }
          : {}),
        ...(parsed.data.isPublic !== undefined ? { isPublic: parsed.data.isPublic } : {}),
      })
      .where(eq(chargers.id, req.params.id))
      .returning();

    if (parsed.data.isPublic !== undefined) {
      ocppGateway.setChargerVisibility(updated.chargerCode, updated.isPublic);

      await db.insert(auditLogs).values({
        organizationId: existing[0].organizationId,
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: updated.isPublic ? 'SET_CHARGER_PUBLIC' : 'SET_CHARGER_PRIVATE',
        entityType: 'CHARGER',
        entityId: updated.id,
        result: 'SUCCESS',
        ipAddress: req.ip || req.socket.remoteAddress || 'unknown',
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
        details: {
          chargerCode: updated.chargerCode,
          isPublic: updated.isPublic,
        },
      });

      ocppGateway.broadcast({
        type: 'CHARGER_STATUS',
        organizationId: existing[0].organizationId,
        timestamp: new Date().toISOString(),
        data: {
          chargerId: updated.id,
          chargerCode: updated.chargerCode,
          isPublic: updated.isPublic,
        },
      });
    }

    res.json({ charger: updated });
  } catch (error) {
    console.error('Update charger failed:', error);
    res.status(500).json({ error: 'Failed to update charger.' });
  }
});

// ==================== 4. OCPP LOGS & REMOTE COMMANDS ====================
function formatWireFrameForExport(row: {
  messageType: string;
  messageId: string;
  action: string;
  status: string;
  payload: Record<string, unknown>;
}): string {
  const p = row.payload || {};
  if (row.messageType === 'CALLRESULT') {
    return JSON.stringify([3, row.messageId, p]);
  }
  if (row.messageType === 'CALLERROR') {
    const errorCode =
      (typeof p.errorCode === 'string' && p.errorCode) || row.status || 'GenericError';
    const errorDescription = typeof p.errorDescription === 'string' ? p.errorDescription : '';
    const errorDetails =
      p.errorDetails && typeof p.errorDetails === 'object' ? p.errorDetails : {};
    return JSON.stringify([4, row.messageId, errorCode, errorDescription, errorDetails]);
  }
  return JSON.stringify([2, row.messageId, row.action, p]);
}

function csvCell(val: unknown): string {
  const str = String(val ?? '');
  return `"${str.replace(/"/g, '""')}"`;
}

operationsRouter.get('/ocpp/messages', requireAuth, requireCpoStaff, requirePermission('view_ocpp_logs'), async (req: AuthRequest, res) => {
  try {
    const scope = resolveTenantScope(
      req.authUser!,
      typeof req.query.organizationId === 'string' ? req.query.organizationId : null
    );
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }

    const chargerCode =
      typeof req.query.chargerCode === 'string' && req.query.chargerCode.trim()
        ? req.query.chargerCode.trim()
        : null;
    const stationId =
      typeof req.query.stationId === 'string' && req.query.stationId.trim() && req.query.stationId !== 'ALL'
        ? req.query.stationId.trim()
        : null;
    const fromParam = typeof req.query.from === 'string' && req.query.from ? new Date(req.query.from) : null;
    const toParam = typeof req.query.to === 'string' && req.query.to ? new Date(req.query.to) : null;
    const requestedLimit = Number(req.query.limit || 120);
    const safeLimit = Number.isFinite(requestedLimit) ? Math.min(Math.max(10, requestedLimit), 500) : 120;

    if (stationId && !canAccessStation(req.authUser!, stationId)) {
      res.status(403).json({ error: 'Access denied for requested station.' });
      return;
    }

    const conditions = [];
    if (scope.orgId) {
      conditions.push(eq(ocppMessages.organizationId, scope.orgId));
    }

    // Restrict OCPP logs to chargers in assigned stations if station-scoping is active
    if (req.authUser!.assignedStationIds.length > 0 && req.authUser!.role !== 'PLATFORM_SUPER_ADMIN') {
      const allowedChargers = await db
        .select({ chargerCode: chargers.chargerCode })
        .from(chargers)
        .where(inArray(chargers.stationId, req.authUser!.assignedStationIds));
      const allowedCodes = allowedChargers.map((c) => c.chargerCode);
      if (allowedCodes.length === 0) {
        res.json({
          messages: [],
          connectedChargers: [],
          capabilityMatrix: OCPP_CAPABILITY_MATRIX,
        });
        return;
      }
      conditions.push(inArray(ocppMessages.chargerCode, allowedCodes));
    }

    if (chargerCode) {
      conditions.push(eq(ocppMessages.chargerCode, chargerCode));
    } else if (stationId) {
      const stChargers = await db
        .select({ chargerCode: chargers.chargerCode })
        .from(chargers)
        .where(eq(chargers.stationId, stationId));
      const codes = stChargers.map((c) => c.chargerCode);
      if (codes.length === 0) {
        res.json({
          messages: [],
          connectedChargers: ocppGateway.getConnectedChargerCodes(),
          capabilityMatrix: OCPP_CAPABILITY_MATRIX,
        });
        return;
      }
      conditions.push(inArray(ocppMessages.chargerCode, codes));
    }
    if (fromParam && !Number.isNaN(fromParam.getTime())) {
      conditions.push(gte(ocppMessages.createdAt, fromParam));
    }
    if (toParam && !Number.isNaN(toParam.getTime())) {
      conditions.push(lte(ocppMessages.createdAt, toParam));
    }

    const logs =
      conditions.length > 0
        ? await db
            .select()
            .from(ocppMessages)
            .where(and(...conditions))
            .orderBy(desc(ocppMessages.createdAt))
            .limit(safeLimit)
        : await db
            .select()
            .from(ocppMessages)
            .orderBy(desc(ocppMessages.createdAt))
            .limit(safeLimit);

    res.json({
      messages: logs,
      connectedChargers: ocppGateway.getConnectedChargerCodes(),
      capabilityMatrix: OCPP_CAPABILITY_MATRIX,
    });
  } catch (error) {
    console.error('Load OCPP messages failed:', error);
    res.status(500).json({ error: 'Failed to load OCPP message log.' });
  }
});

// Download date/time-ranged OCPP logs in standard OCPP-J wire .log, .jsonl, or .csv format
operationsRouter.get('/ocpp/messages/export', requireAuth, requireCpoStaff, requirePermission('view_ocpp_logs'), async (req: AuthRequest, res) => {
  try {
    const scope = resolveTenantScope(
      req.authUser!,
      typeof req.query.organizationId === 'string' ? req.query.organizationId : null
    );
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }

    const chargerCode =
      typeof req.query.chargerCode === 'string' && req.query.chargerCode.trim()
        ? req.query.chargerCode.trim()
        : null;
    if (!chargerCode) {
      res.status(400).json({ error: 'Please select a Charger ID before downloading logs.' });
      return;
    }

    const formatRaw = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'log';
    const format = ['log', 'jsonl', 'csv'].includes(formatRaw) ? formatRaw : 'log';

    const fromDate =
      typeof req.query.from === 'string' && req.query.from ? new Date(req.query.from) : null;
    const toDate =
      typeof req.query.to === 'string' && req.query.to ? new Date(req.query.to) : null;

    if ((fromDate && Number.isNaN(fromDate.getTime())) || (toDate && Number.isNaN(toDate.getTime()))) {
      res.status(400).json({ error: 'Invalid date/time range provided.' });
      return;
    }
    if (fromDate && toDate && fromDate > toDate) {
      res.status(400).json({ error: 'Start date/time must be earlier than end date/time.' });
      return;
    }

    const chargerRows = await db
      .select()
      .from(chargers)
      .where(eq(chargers.chargerCode, chargerCode))
      .limit(1);
    if (chargerRows.length === 0) {
      res.status(404).json({ error: 'Charger not found.' });
      return;
    }
    const charger = chargerRows[0];
    if (scope.orgId && charger.organizationId !== scope.orgId) {
      res.status(403).json({ error: 'Tenant isolation violation for requested charger.' });
      return;
    }
    if (!canAccessStation(req.authUser!, charger.stationId)) {
      res.status(403).json({ error: 'Access denied for requested charger.' });
      return;
    }

    const stationRows = await db
      .select()
      .from(stations)
      .where(eq(stations.id, charger.stationId))
      .limit(1);
    const station = stationRows[0];

    const conditions = [eq(ocppMessages.chargerCode, chargerCode)];
    if (scope.orgId) {
      conditions.push(eq(ocppMessages.organizationId, scope.orgId));
    }
    if (fromDate) {
      conditions.push(gte(ocppMessages.createdAt, fromDate));
    }
    if (toDate) {
      conditions.push(lte(ocppMessages.createdAt, toDate));
    }

    const rows = await db
      .select()
      .from(ocppMessages)
      .where(and(...conditions))
      .orderBy(asc(ocppMessages.createdAt))
      .limit(5000);

    const safeCode = chargerCode.replace(/[^A-Za-z0-9_-]/g, '_');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const filename = `OCPP-${charger.ocppVersion}_${safeCode}_${stamp}.${format}`;

    if (format === 'jsonl') {
      const body = rows
        .map((r) =>
          JSON.stringify({
            timestampUtc: new Date(r.createdAt).toISOString(),
            stationCode: station?.stationCode || null,
            stationName: station?.name || null,
            chargerCode: r.chargerCode,
            protocolVersion: r.protocolVersion,
            direction: r.direction === 'INCOMING' ? 'CP->CSMS' : 'CSMS->CP',
            messageType: r.messageType,
            messageId: r.messageId,
            action: r.action,
            status: r.status,
            ocppFrame: JSON.parse(formatWireFrameForExport(r)),
            payload: r.payload,
          })
        )
        .join('\n');

      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(body + (body ? '\n' : ''));
      return;
    }

    if (format === 'csv') {
      const header = [
        'Timestamp (UTC)',
        'Station Code',
        'Charger ID',
        'OCPP Version',
        'Direction',
        'Frame Type',
        'Message ID',
        'Action',
        'Status',
        'Error / Fault Code',
        'OCPP-J Wire Frame',
      ].join(',');
      const lines = rows.map((r) => {
        const p = (r.payload || {}) as Record<string, unknown>;
        const faultCode =
          (typeof p.errorCode === 'string' && p.errorCode !== 'NoError' ? p.errorCode : '') ||
          (r.messageType === 'CALLERROR' ? r.status : '');
        return [
          csvCell(new Date(r.createdAt).toISOString()),
          csvCell(station?.stationCode || ''),
          csvCell(r.chargerCode),
          csvCell(r.protocolVersion),
          csvCell(r.direction === 'INCOMING' ? 'CP->CSMS' : 'CSMS->CP'),
          csvCell(r.messageType),
          csvCell(r.messageId),
          csvCell(r.action),
          csvCell(r.status),
          csvCell(faultCode),
          csvCell(formatWireFrameForExport(r)),
        ].join(',');
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send([header, ...lines].join('\n') + '\n');
      return;
    }

    const headerLines = [
      `# ==============================================================================`,
      `# PRIME CHARGE CSMS — OCPP ${charger.ocppVersion} Diagnostic Frame Log`,
      `# Station      : ${station ? `${station.stationCode} — ${station.name}` : 'N/A'}`,
      `# Charger ID   : ${charger.chargerCode} (${charger.manufacturer} ${charger.model}, FW ${charger.firmwareVersion})`,
      `# Protocol     : OCPP ${charger.ocppVersion} (OCPP-J JSON over WebSocket)`,
      `# Date Range   : ${fromDate ? fromDate.toISOString() : 'BEGINNING'} -> ${toDate ? toDate.toISOString() : 'NOW'}`,
      `# Exported UTC : ${new Date().toISOString()}`,
      `# Frame Count  : ${rows.length}`,
      `# Format       : <ISO-8601-UTC> [<DIR>] [OCPP-<VER>] [<FRAME>] [<ACTION>] <OCPP-J-JSON-ARRAY>`,
      `# ==============================================================================`,
    ];

    const frameLines = rows.map((r) => {
      const iso = new Date(r.createdAt).toISOString();
      const dir = r.direction === 'INCOMING' ? 'CP->CSMS' : 'CSMS->CP';
      const wire = formatWireFrameForExport(r);
      return `${iso} [${dir}] [OCPP-${r.protocolVersion}] [${r.messageType}] [${r.action}] ${wire}`;
    });

    if (frameLines.length === 0) {
      frameLines.push('# No OCPP frames recorded for this charger in the selected date/time window.');
    }

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send([...headerLines, ...frameLines].join('\n') + '\n');
  } catch (error) {
    console.error('Export OCPP logs failed:', error);
    res.status(500).json({ error: 'Failed to export OCPP logs.' });
  }
});

operationsRouter.get('/ocpp/commands', requireAuth, requireCpoStaff, requirePermission('view_ocpp_logs'), async (req: AuthRequest, res) => {
  try {
    const scope = resolveTenantScope(
      req.authUser!,
      typeof req.query.organizationId === 'string' ? req.query.organizationId : null
    );
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }

    const cmds = scope.orgId
      ? await db
          .select()
          .from(remoteCommands)
          .where(eq(remoteCommands.organizationId, scope.orgId))
          .orderBy(desc(remoteCommands.requestedAt))
          .limit(60)
      : await db
          .select()
          .from(remoteCommands)
          .orderBy(desc(remoteCommands.requestedAt))
          .limit(60);

    res.json({ commands: cmds });
  } catch (error) {
    console.error('List remote commands failed:', error);
    res.status(500).json({ error: 'Failed to load remote command history.' });
  }
});

operationsRouter.post('/ocpp/commands', requireAuth, requireCpoStaff, requirePermission('send_remote_commands'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      chargerId: z.string().uuid(),
      connectorId: z.string().uuid().optional().nullable(),
      commandType: z.enum([
        'RemoteStartTransaction',
        'RemoteStopTransaction',
        'RequestStartTransaction',
        'RequestStopTransaction',
        'Reset',
        'UnlockConnector',
        'ChangeAvailability',
        'GetConfiguration',
        'ChangeConfiguration',
        'GetVariables',
        'SetVariables',
        'GetBaseReport',
        'SetChargingProfile',
        'ClearChargingProfile',
        'ClearCache',
        'TriggerMessage',
        'UpdateFirmware',
        'GetDiagnostics',
        'GetLog',
        'DataTransfer',
      ]),
      payload: z.record(z.string(), z.unknown()).default({}),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid command payload', details: parsed.error.flatten() });
      return;
    }

    const chRows = await db.select().from(chargers).where(eq(chargers.id, parsed.data.chargerId)).limit(1);
    if (chRows.length === 0) {
      res.status(404).json({ error: 'Charger not found.' });
      return;
    }
    const charger = chRows[0];
    const scope = resolveTenantScope(req.authUser!, charger.organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    if (!canAccessStation(req.authUser!, charger.stationId)) {
      res.status(403).json({ error: 'Access denied. Charger station is not assigned to your account.' });
      return;
    }

    const result = await ocppGateway.sendRemoteCommand({
      chargerId: charger.id,
      connectorId: parsed.data.connectorId ?? null,
      organizationId: charger.organizationId,
      requestedByEmail: req.authUser!.email,
      commandType: parsed.data.commandType,
      payload: parsed.data.payload,
    });

    await db.insert(auditLogs).values({
      organizationId: charger.organizationId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: `REMOTE_${parsed.data.commandType.toUpperCase()}`,
      entityType: 'CHARGER',
      entityId: charger.id,
      result: result.accepted ? 'SUCCESS' : 'FAILURE',
      ipAddress: req.ip || req.socket.remoteAddress || 'unknown',
      userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      details: { chargerCode: charger.chargerCode, status: result.status },
    });

    res.json({ result });
  } catch (error) {
    console.error('Remote command failed:', error);
    res.status(500).json({ error: 'Failed to dispatch remote command.' });
  }
});

// Provision or rotate per-charger OCPP Security Profile 1/2 HTTP Basic Auth credentials
operationsRouter.post('/chargers/:id/ocpp-credentials', requireAuth, requireCpoStaff, requirePermission('manage_chargers'), async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid charger ID.' });
      return;
    }
    const schema = z.object({
      basicAuthPassword: z.string().min(16, 'OCPP Basic Auth password must be at least 16 characters.').max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'OCPP password must be between 16 and 128 characters.', details: parsed.error.flatten() });
      return;
    }

    const chRows = await db.select().from(chargers).where(eq(chargers.id, req.params.id)).limit(1);
    if (chRows.length === 0) {
      res.status(404).json({ error: 'Charger not found.' });
      return;
    }
    const charger = chRows[0];
    const scope = resolveTenantScope(req.authUser!, charger.organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    if (!canAccessStation(req.authUser!, charger.stationId)) {
      res.status(403).json({ error: 'Access denied. Charger station is not assigned to your account.' });
      return;
    }

    const nextConfig = {
      ...(charger.configJson || {}),
      BasicAuthPasswordHash: hashPassword(parsed.data.basicAuthPassword),
      SecurityProfile: '2',
      CredentialsRotatedAt: new Date().toISOString(),
    };

    await db
      .update(chargers)
      .set({ configJson: nextConfig })
      .where(eq(chargers.id, charger.id));

    await db.insert(auditLogs).values({
      organizationId: charger.organizationId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'CHARGER_OCPP_CREDENTIALS_ROTATED',
      entityType: 'CHARGER',
      entityId: charger.id,
      result: 'SUCCESS',
      ipAddress: req.ip || req.socket.remoteAddress || 'unknown',
      userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      details: { chargerCode: charger.chargerCode, securityProfile: '2' },
    });

    res.json({
      ok: true,
      chargerId: charger.id,
      chargerCode: charger.chargerCode,
      authConfigured: true,
      message: 'OCPP HTTP Basic Auth credentials stored securely (scrypt-hashed).',
    });
  } catch (error) {
    console.error('Configure charger OCPP credentials failed:', error);
    res.status(500).json({ error: 'Failed to update charger OCPP credentials.' });
  }
});

// ==================== 5. CHARGING SESSIONS & BILL RECONCILIATION ====================
operationsRouter.get('/sessions', requireAuth, requireCpoStaff, requirePermission('view_sessions'), async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const scope = resolveTenantScope(
      req.authUser!,
      typeof req.query.organizationId === 'string' ? req.query.organizationId : null
    );
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }

    const rawSessions = scope.orgId
      ? await db
          .select()
          .from(chargingSessions)
          .where(eq(chargingSessions.organizationId, scope.orgId))
          .orderBy(desc(chargingSessions.startTime))
          .limit(120)
      : await db
          .select()
          .from(chargingSessions)
          .orderBy(desc(chargingSessions.startTime))
          .limit(120);

    const sessionRows = filterByAssignedStations(req.authUser!, rawSessions, (s) => s.stationId);

    const [stationRows, chargerRows, connectorRows] = await Promise.all([
      db.select().from(stations),
      db.select().from(chargers),
      db.select().from(connectors),
    ]);

    const stationMap = new Map(stationRows.map((s) => [s.id, s]));
    const chargerMap = new Map(chargerRows.map((c) => [c.id, c]));
    const connectorMap = new Map(connectorRows.map((c) => [c.id, c]));

    const enriched = sessionRows.map((s) => ({
      ...s,
      stationName: stationMap.get(s.stationId)?.name || 'Unknown',
      chargerCode: chargerMap.get(s.chargerId)?.chargerCode || 'Unknown',
      connectorType: connectorMap.get(s.connectorId)?.connectorType || 'CCS2',
      connectorNumber: connectorMap.get(s.connectorId)?.connectorNumber || 1,
    }));

    res.json({ sessions: enriched });
  } catch (error) {
    console.error('List sessions failed:', error);
    res.status(500).json({ error: 'Failed to load charging sessions.' });
  }
});

operationsRouter.post('/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      connectorId: z.string().uuid(),
      customerId: z.string().uuid().optional().nullable(),
      vehicleId: z.string().uuid().optional().nullable(),
      idTag: z.string().default('APP-SESSION'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid connectorId is required.' });
      return;
    }

    const connRows = await db.select().from(connectors).where(eq(connectors.id, parsed.data.connectorId)).limit(1);
    if (connRows.length === 0) {
      res.status(404).json({ error: 'Connector not found.' });
      return;
    }
    const conn = connRows[0];
    const chRows = await db.select().from(chargers).where(eq(chargers.id, conn.chargerId)).limit(1);
    const charger = chRows[0];

    let resolvedCustomerId: string | null = parsed.data.customerId ?? null;
    let resolvedVehicleId: string | null = parsed.data.vehicleId ?? null;
    if (req.authUser!.role === 'CUSTOMER') {
      // Customers may only start sessions on PUBLIC chargers
      if (!charger || !charger.isPublic) {
        res.status(403).json({ error: 'This charger is private and not available for public charging.' });
        return;
      }
      // Drivers can only start sessions billed to their own customer profile (prevents impersonating another customer)
      const myCust = await db
        .select({ id: customers.id })
        .from(customers)
        .where(eq(customers.email, req.authUser!.email))
        .limit(1);
      resolvedCustomerId = myCust[0]?.id ?? null;

      // Verify vehicle ownership if a vehicleId was provided (prevents BOLA)
      if (resolvedVehicleId) {
        const vehRows = await db
          .select({ id: vehicles.id })
          .from(vehicles)
          .where(
            and(
              eq(vehicles.id, resolvedVehicleId),
              eq(vehicles.customerId, resolvedCustomerId || '00000000-0000-0000-0000-000000000000')
            )
          )
          .limit(1);
        if (vehRows.length === 0) {
          res.status(403).json({ error: 'Selected vehicle does not belong to your account.' });
          return;
        }
      }
    } else {
      if (!hasPermission(req.authUser, 'manage_sessions')) {
        res.status(403).json({ error: 'Access denied. Your role cannot start charging sessions.' });
        return;
      }
      const scope = resolveTenantScope(req.authUser!, conn.organizationId);
      if (!scope.allowed) {
        res.status(403).json({ error: 'Tenant access denied.' });
        return;
      }
      if (!canAccessStation(req.authUser!, conn.stationId)) {
        res.status(403).json({ error: 'Access denied for this station.' });
        return;
      }
    }
    if (conn.operationalStatus !== 'AVAILABLE') {
      res.status(409).json({ error: `Connector is currently ${conn.operationalStatus}.` });
      return;
    }

    // If charger is live-connected via OCPP WebSocket, trigger real RemoteStartTransaction
    if (charger && ocppGateway.isChargerConnected(charger.chargerCode)) {
      const cmdRes = await ocppGateway.sendRemoteCommand({
        chargerId: charger.id,
        connectorId: conn.id,
        organizationId: conn.organizationId,
        requestedByEmail: req.authUser!.email,
        commandType: 'RemoteStartTransaction',
        payload: { connectorId: conn.connectorNumber, idTag: parsed.data.idTag },
      });
      res.status(201).json({ initiatedViaOcpp: true, command: cmdRes });
      return;
    }

    // Otherwise start a CSMS-managed simulated session atomically in PostgreSQL
    const orgTariffs = await db
      .select()
      .from(tariffs)
      .where(and(eq(tariffs.organizationId, conn.organizationId), eq(tariffs.isActive, true)));
    const activeTariff = orgTariffs.find((t) => t.stationId === conn.stationId) || orgTariffs[0];

    const tariffSnapshot = activeTariff
      ? {
          name: activeTariff.name,
          version: activeTariff.version,
          pricePerKwh: Number(activeTariff.pricePerKwh),
          fixedSessionFee: Number(activeTariff.fixedSessionFee),
          timePricePerMin: Number(activeTariff.timePricePerMin),
          serviceFeePercent: Number(activeTariff.serviceFeePercent),
          taxPercent: Number(activeTariff.taxPercent),
          currency: activeTariff.currency,
        }
      : {
          name: 'Standard NPR Tariff',
          version: 1,
          pricePerKwh: 19.5,
          fixedSessionFee: 25,
          timePricePerMin: 0,
          serviceFeePercent: 3,
          taxPercent: 13,
          currency: 'NPR',
        };

    const powerKw = Math.min(Number(conn.maxPowerKw), 84);
    const voltageV = 740;
    const currentA = Number(((powerKw * 1000) / voltageV).toFixed(2));

    const created = await db.transaction(async (tx) => {
      const [sess] = await tx
        .insert(chargingSessions)
        .values({
          organizationId: conn.organizationId,
          stationId: conn.stationId,
          chargerId: conn.chargerId,
          connectorId: conn.id,
          customerId: resolvedCustomerId,
          vehicleId: resolvedVehicleId,
          ocppTransactionId: Math.floor(500000 + Math.random() * 400000),
          idTag: parsed.data.idTag.slice(0, 36),
          status: 'ACTIVE',
          startTime: new Date(),
          meterStartWh: '250000.00',
          energyDeliveredKwh: '0.450',
          peakPowerKw: powerKw.toFixed(2),
          durationSeconds: 20,
          tariffId: activeTariff?.id ?? null,
          tariffSnapshot,
          isSimulated: true,
          isDemo: false,
        })
        .returning();

      await tx
        .update(connectors)
        .set({
          operationalStatus: 'CHARGING',
          currentPowerKw: powerKw.toFixed(2),
          currentVoltageV: voltageV.toFixed(2),
          currentAmpA: currentA.toFixed(2),
        })
        .where(eq(connectors.id, conn.id));

      return sess;
    });

    ocppGateway.broadcast({
      type: 'SESSION_STARTED',
      organizationId: conn.organizationId,
      customerId: created.customerId,
      timestamp: new Date().toISOString(),
      data: { sessionId: created.id, connectorId: conn.id },
    });

    res.status(201).json({ session: created });
  } catch (error) {
    console.error('Start session failed:', error);
    res.status(500).json({ error: 'Failed to start charging session.' });
  }
});

operationsRouter.post('/sessions/:id/stop', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }
    const rows = await db
      .select()
      .from(chargingSessions)
      .where(eq(chargingSessions.id, req.params.id))
      .limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Charging session not found.' });
      return;
    }
    const session = rows[0];
    if (req.authUser!.role === 'CUSTOMER') {
      // Strict ownership check: customers may only stop their own charging session
      const myCust = await db
        .select({ id: customers.id })
        .from(customers)
        .where(eq(customers.email, req.authUser!.email))
        .limit(1);
      if (!myCust[0] || session.customerId !== myCust[0].id) {
        res.status(403).json({ error: 'You are not authorized to stop this charging session.' });
        return;
      }
    } else {
      if (!hasPermission(req.authUser, 'manage_sessions')) {
        res.status(403).json({ error: 'Access denied. Your role cannot stop charging sessions.' });
        return;
      }
      const scope = resolveTenantScope(req.authUser!, session.organizationId);
      if (!scope.allowed) {
        res.status(403).json({ error: 'Tenant access denied.' });
        return;
      }
      if (!canAccessStation(req.authUser!, session.stationId)) {
        res.status(403).json({ error: 'Access denied for this station.' });
        return;
      }
    }
    if (session.status !== 'ACTIVE') {
      res.status(400).json({ error: `Session is already ${session.status}.` });
      return;
    }

    const chRows = await db.select().from(chargers).where(eq(chargers.id, session.chargerId)).limit(1);
    const charger = chRows[0];

    // If charger is connected via OCPP WS, send authentic RemoteStopTransaction first
    if (charger && ocppGateway.isChargerConnected(charger.chargerCode) && session.ocppTransactionId) {
      await ocppGateway.sendRemoteCommand({
        chargerId: charger.id,
        connectorId: session.connectorId,
        organizationId: session.organizationId,
        requestedByEmail: req.authUser!.email,
        commandType: 'RemoteStopTransaction',
        payload: { transactionId: session.ocppTransactionId },
      });
    }

    // Reconcile final meter & immutable NPR bill in PostgreSQL
    const endTime = new Date();
    const durationSeconds = Math.max(
      60,
      Math.round((endTime.getTime() - new Date(session.startTime).getTime()) / 1000)
    );
    const existingKwh = Number(session.energyDeliveredKwh || 0);
    const avgKw = Math.max(25, Number(session.peakPowerKw || 65) * 0.85);
    const computedKwh =
      existingKwh > 1 ? existingKwh : Number(((avgKw * durationSeconds) / 3600).toFixed(3));
    const meterEndWh = Number(session.meterStartWh || 0) + computedKwh * 1000;

    const snap = session.tariffSnapshot || {
      name: 'Standard NPR Tariff',
      version: 1,
      pricePerKwh: 19.5,
      fixedSessionFee: 25,
      timePricePerMin: 0,
      serviceFeePercent: 3,
      taxPercent: 13,
      currency: 'NPR',
    };

    const bill = calculateSessionBill({
      energyDeliveredKwh: computedKwh,
      durationSeconds,
      tariff: snap,
      startTimeUtc: new Date(session.startTime),
    });

    const { updated, invoice } = await db.transaction(async (tx) => {
      const [sess] = await tx
        .update(chargingSessions)
        .set({
          status: 'STOPPED_REMOTE',
          endTime,
          meterEndWh: meterEndWh.toFixed(2),
          energyDeliveredKwh: bill.energyKwh.toFixed(3),
          durationSeconds,
          energyChargeNpr: bill.energyChargeNpr.toFixed(2),
          fixedFeeNpr: bill.fixedFeeNpr.toFixed(2),
          serviceFeeNpr: bill.serviceFeeNpr.toFixed(2),
          taxAmountNpr: bill.taxAmountNpr.toFixed(2),
          totalAmountNpr: bill.totalAmountNpr.toFixed(2),
          stopReason: 'Remote',
        })
        .where(eq(chargingSessions.id, session.id))
        .returning();

      await tx
        .update(connectors)
        .set({
          operationalStatus: 'AVAILABLE',
          currentPowerKw: '0',
          currentVoltageV: '0',
          currentAmpA: '0',
        })
        .where(eq(connectors.id, session.connectorId));

      // Automatically generate pending invoice/payment entry if none exists
      const existingPay = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.sessionId, session.id))
        .limit(1);

      let inv = null;
      if (existingPay.length === 0) {
        [inv] = await tx
          .insert(payments)
          .values({
            organizationId: session.organizationId,
            sessionId: session.id,
            customerId: session.customerId,
            fleetId: session.fleetId,
            invoiceNumber: `INV-PR-${Date.now().toString().slice(-6)}`,
            amountNpr: bill.totalAmountNpr.toFixed(2),
            gatewayFeeNpr: '0.00',
            taxAmountNpr: bill.taxAmountNpr.toFixed(2),
            paymentMethod: 'WALLET',
            gatewayProvider: 'Prime Billing Engine',
            transactionRef: `TXN-${Date.now().toString().slice(-8)}`,
            status: 'PENDING',
            isDemo: false,
          })
          .returning();
      }

      return { updated: sess, invoice: inv };
    });

    ocppGateway.broadcast({
      type: 'SESSION_STOPPED',
      organizationId: session.organizationId,
      customerId: session.customerId,
      timestamp: endTime.toISOString(),
      data: {
        sessionId: updated.id,
        energyDeliveredKwh: bill.energyKwh,
        totalAmountNpr: bill.totalAmountNpr,
      },
    });

    res.json({ session: updated, bill, invoice });
  } catch (error) {
    console.error('Stop session failed:', error);
    res.status(500).json({ error: 'Failed to stop charging session.' });
  }
});

operationsRouter.get('/sessions/:id/meter-values', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }
    const sRows = await db
      .select()
      .from(chargingSessions)
      .where(eq(chargingSessions.id, req.params.id))
      .limit(1);
    if (sRows.length === 0) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    if (req.authUser!.role === 'CUSTOMER') {
      const myCust = await db
        .select({ id: customers.id })
        .from(customers)
        .where(eq(customers.email, req.authUser!.email))
        .limit(1);
      if (!myCust[0] || sRows[0].customerId !== myCust[0].id) {
        res.status(403).json({ error: 'You are not authorized to view telemetry for this session.' });
        return;
      }
    } else {
      const scope = resolveTenantScope(req.authUser!, sRows[0].organizationId);
      if (!scope.allowed) {
        res.status(403).json({ error: 'Tenant access denied.' });
        return;
      }
    }
    const vals = await db
      .select()
      .from(meterValues)
      .where(eq(meterValues.sessionId, req.params.id))
      .orderBy(desc(meterValues.timestamp))
      .limit(50);
    res.json({ meterValues: vals });
  } catch (error) {
    console.error('Meter values load failed:', error);
    res.status(500).json({ error: 'Failed to load meter values.' });
  }
});
