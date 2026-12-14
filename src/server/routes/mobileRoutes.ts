/**
 * @fileoverview Mobile Application REST API (`/api/v1/mobile/*` and `/api/mobile/*`).
 *
 * Designed specifically for future iOS / Android EV driver mobile applications:
 * - Strictly isolates driver data from CPO-internal commercial costs, margins, and other tenants' records.
 * - Enforces object-level ownership on every profile, vehicle, session, meter telemetry, and invoice call.
 * - Supports paginated list responses (`page`, `limit`, `total`, `totalPages`) and Haversine geospatial sorting.
 * - Bridges real OCPP 1.6J / 2.0.1 remote start & stop commands when target chargers have active WebSocket links.
 */

import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  chargers,
  chargingSessions,
  connectors,
  customers,
  faults,
  meterValues,
  notifications,
  payments,
  rfidTokens,
  stations,
  tariffs,
  vehicles,
} from '../../db/schema.ts';
import { ensureSeedData } from '../../db/seed.ts';
import { type AuthRequest, type AuthUser, requireAuth } from '../auth.ts';
import { calculateSessionBill } from '../billing.ts';
import { isValidUuid, sendApiError } from '../middleware/security.ts';
import { ocppGateway } from '../ocpp/gateway.ts';

export const mobileRouter = Router();

/** Computes great-circle distance in kilometers between two WGS-84 coordinates. */
export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Number((2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

/** Parses standard `page` and `limit` query parameters with safe upper bounds. */
function parsePagination(query: Record<string, unknown>, defaultLimit = 20, maxLimit = 100) {
  const rawPage = Number(query.page ?? 1);
  const rawLimit = Number(query.limit ?? defaultLimit);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(Math.floor(rawLimit), maxLimit)
      : defaultLimit;
  return { page, limit, offset: (page - 1) * limit };
}

/** Resolves (or lazily initializes for an authenticated user) the caller's own `customers` row. */
async function resolveCallerCustomer(user: AuthUser) {
  const byUserId = await db
    .select()
    .from(customers)
    .where(eq(customers.userId, user.id))
    .limit(1);
  if (byUserId[0]) return byUserId[0];

  const byEmail = await db
    .select()
    .from(customers)
    .where(eq(customers.email, user.email.toLowerCase().trim()))
    .limit(1);
  if (byEmail[0]) return byEmail[0];

  if (!user.organizationId) return null;

  const [created] = await db
    .insert(customers)
    .values({
      organizationId: user.organizationId,
      userId: user.id,
      customerCode: `CUST-${Date.now().toString().slice(-6)}`,
      fullName: user.name,
      email: user.email.toLowerCase().trim(),
      phone: '+977-9800000000',
      walletBalanceNpr: '0.00',
      status: 'ACTIVE',
      isDemo: false,
    })
    .returning();
  return created;
}

// ==================== 1. STATION DISCOVERY & QR RESOLUTION ====================

/**
 * GET /mobile/stations
 * Public/authenticated driver station finder with pagination, connector filtering,
 * availability filtering, and optional GPS distance sorting (`lat`, `lng`, `radiusKm`).
 * Exposes ONLY driver-safe metadata (never electricity procurement cost or CPO margins).
 */
mobileRouter.get('/mobile/stations', async (req, res) => {
  try {
    await ensureSeedData();
    const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50);
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const province = typeof req.query.province === 'string' ? req.query.province.trim().toLowerCase() : '';
    const connectorType =
      typeof req.query.connectorType === 'string' ? req.query.connectorType.trim().toUpperCase() : '';
    const availableOnly = req.query.availableOnly === 'true';
    const lat = req.query.lat !== undefined ? Number(req.query.lat) : null;
    const lng = req.query.lng !== undefined ? Number(req.query.lng) : null;
    const radiusKm = req.query.radiusKm !== undefined ? Number(req.query.radiusKm) : null;
    const hasGps = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng);

    const [stRows, chRows, connRows, tariffRows] = await Promise.all([
      db.select().from(stations).where(eq(stations.operatingStatus, 'OPERATIONAL')),
      db.select().from(chargers).where(eq(chargers.isPublic, true)),
      db.select().from(connectors),
      db.select().from(tariffs).where(eq(tariffs.isActive, true)),
    ]);

    const publicChargerById = new Map(chRows.map((c) => [c.id, c]));

    let mapped = stRows
      .filter((s) => chRows.some((ch) => ch.stationId === s.id))
      .map((s) => {
        const sPublicChargers = chRows.filter((ch) => ch.stationId === s.id);
        const sConns = connRows
          .filter((c) => c.stationId === s.id && publicChargerById.has(c.chargerId))
          .map((c) => {
            const ch = publicChargerById.get(c.chargerId)!;
            return {
              id: c.id,
              chargerId: c.chargerId,
              chargerCode: ch.chargerCode,
              ocppVersion: ch.ocppVersion || '1.6J',
              isPublic: true,
              dispenserCode: c.dispenserCode,
              connectorNumber: c.connectorNumber,
              connectorType: c.connectorType,
              maxPowerKw: Number(c.maxPowerKw),
              maxVoltageV: c.maxVoltageV,
              operationalStatus: c.operationalStatus,
              qrCode: c.qrCode,
            };
          });

        const activeTariff =
          tariffRows.find((tr) => tr.stationId === s.id) ||
          tariffRows.find((tr) => tr.organizationId === s.organizationId && tr.tariffScope === 'STANDARD');

        const stationLat = Number(s.latitude);
        const stationLng = Number(s.longitude);
        const distanceKm = hasGps ? haversineDistanceKm(lat!, lng!, stationLat, stationLng) : null;

        return {
          id: s.id,
          stationCode: s.stationCode,
          name: s.name,
          province: s.province,
          district: s.district,
          municipality: s.municipality,
          address: s.address,
          latitude: stationLat,
          longitude: stationLng,
          distanceKm,
          openingHours: s.openingHours,
          operatingStatus: s.operatingStatus,
          imageUrl: s.imageUrl,
          publicChargerCount: sPublicChargers.length,
          pricing: {
            currency: activeTariff?.currency || 'NPR',
            pricePerKwh: activeTariff ? Number(activeTariff.pricePerKwh) : 19.5,
            fixedSessionFee: activeTariff ? Number(activeTariff.fixedSessionFee) : 25,
            taxPercent: activeTariff ? Number(activeTariff.taxPercent) : 13,
          },
          availability: {
            totalConnectors: sConns.length,
            availableConnectors: sConns.filter((c) => c.operationalStatus === 'AVAILABLE').length,
            chargingConnectors: sConns.filter((c) => c.operationalStatus === 'CHARGING').length,
            faultedConnectors: sConns.filter((c) => c.operationalStatus === 'FAULTED').length,
          },
          connectorTypes: Array.from(new Set(sConns.map((c) => c.connectorType))),
          maxPowerKw: sConns.reduce((max, c) => Math.max(max, c.maxPowerKw), 0),
          connectors: sConns,
        };
      });

    if (search) {
      mapped = mapped.filter(
        (s) =>
          s.name.toLowerCase().includes(search) ||
          s.address.toLowerCase().includes(search) ||
          s.municipality.toLowerCase().includes(search) ||
          s.district.toLowerCase().includes(search) ||
          s.stationCode.toLowerCase().includes(search)
      );
    }
    if (province) {
      mapped = mapped.filter((s) => s.province.toLowerCase().includes(province));
    }
    if (connectorType && ['CCS2', 'GBT', 'TYPE2'].includes(connectorType)) {
      mapped = mapped.filter((s) => s.connectorTypes.includes(connectorType));
    }
    if (availableOnly) {
      mapped = mapped.filter((s) => s.availability.availableConnectors > 0);
    }
    if (hasGps && radiusKm !== null && Number.isFinite(radiusKm) && radiusKm > 0) {
      mapped = mapped.filter((s) => s.distanceKm !== null && s.distanceKm <= radiusKm);
    }
    if (hasGps) {
      mapped.sort((a, b) => (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999));
    }

    const total = mapped.length;
    const paged = mapped.slice(offset, offset + limit);

    res.json({
      stations: paged,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error('Mobile station discovery failed:', error);
    sendApiError(res, 500, 'STATIONS_FETCH_FAILED', 'Unable to load charging stations.');
  }
});

/**
 * GET /mobile/stations/:id
 * Returns full driver-safe station details, live connector statuses, and active tariff.
 */
mobileRouter.get('/mobile/stations/:id', async (req, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      sendApiError(res, 400, 'INVALID_STATION_ID', 'Invalid station ID format.');
      return;
    }

    const stRows = await db.select().from(stations).where(eq(stations.id, req.params.id)).limit(1);
    if (stRows.length === 0) {
      sendApiError(res, 404, 'STATION_NOT_FOUND', 'Charging station not found.');
      return;
    }
    const station = stRows[0];

    const [stChargers, stConns, orgTariffs] = await Promise.all([
      db
        .select()
        .from(chargers)
        .where(and(eq(chargers.stationId, station.id), eq(chargers.isPublic, true))),
      db.select().from(connectors).where(eq(connectors.stationId, station.id)),
      db
        .select()
        .from(tariffs)
        .where(and(eq(tariffs.organizationId, station.organizationId), eq(tariffs.isActive, true))),
    ]);

    if (stChargers.length === 0) {
      sendApiError(
        res,
        404,
        'STATION_NOT_PUBLIC',
        'This charging station has no public chargers available on the mobile app.'
      );
      return;
    }

    const activeTariff =
      orgTariffs.find((t) => t.stationId === station.id) ||
      orgTariffs.find((t) => t.tariffScope === 'STANDARD') ||
      orgTariffs[0];

    res.json({
      station: {
        id: station.id,
        stationCode: station.stationCode,
        name: station.name,
        province: station.province,
        district: station.district,
        municipality: station.municipality,
        address: station.address,
        latitude: Number(station.latitude),
        longitude: Number(station.longitude),
        openingHours: station.openingHours,
        operatingStatus: station.operatingStatus,
        imageUrl: station.imageUrl,
        pricing: {
          tariffName: activeTariff?.name || 'Standard EV DC Tariff',
          currency: activeTariff?.currency || 'NPR',
          pricePerKwh: activeTariff ? Number(activeTariff.pricePerKwh) : 19.5,
          fixedSessionFee: activeTariff ? Number(activeTariff.fixedSessionFee) : 25,
          serviceFeePercent: activeTariff ? Number(activeTariff.serviceFeePercent) : 3,
          taxPercent: activeTariff ? Number(activeTariff.taxPercent) : 13,
        },
        chargers: stChargers.map((ch) => ({
          id: ch.id,
          chargerCode: ch.chargerCode,
          manufacturer: ch.manufacturer,
          model: ch.model,
          ocppVersion: ch.ocppVersion,
          isPublic: true,
          imageUrl: ch.imageUrl,
          ratedDcOutputKw: Number(ch.ratedDcOutputKw),
          communicationStatus: ocppGateway.isChargerConnected(ch.chargerCode)
            ? 'ONLINE'
            : ch.communicationStatus,
          connectors: stConns
            .filter((cn) => cn.chargerId === ch.id)
            .sort((a, b) => a.connectorNumber - b.connectorNumber)
            .map((cn) => ({
              id: cn.id,
              dispenserCode: cn.dispenserCode,
              connectorNumber: cn.connectorNumber,
              connectorType: cn.connectorType,
              maxPowerKw: Number(cn.maxPowerKw),
              maxVoltageV: cn.maxVoltageV,
              operationalStatus: cn.operationalStatus,
              qrCode: cn.qrCode,
            })),
        })),
      },
    });
  } catch (error) {
    console.error('Mobile station detail failed:', error);
    sendApiError(res, 500, 'STATION_DETAIL_FAILED', 'Unable to load station details.');
  }
});

/**
 * GET /mobile/chargers/qr/:qrCode
 * Resolves a scanned dispenser QR code into station, charger, connector status, and tariff preview.
 */
mobileRouter.get('/mobile/chargers/qr/:qrCode', requireAuth, async (req: AuthRequest, res) => {
  try {
    const code = String(req.params.qrCode || '').trim().toUpperCase();
    if (code.length < 3 || code.length > 64) {
      sendApiError(res, 400, 'INVALID_QR_CODE', 'Invalid connector QR code.');
      return;
    }

    const connRows = await db.select().from(connectors).where(eq(connectors.qrCode, code)).limit(1);
    if (connRows.length === 0) {
      sendApiError(res, 404, 'QR_NOT_FOUND', 'No charger connector matched the scanned QR code.');
      return;
    }
    const conn = connRows[0];

    const [stRows, chRows, orgTariffs] = await Promise.all([
      db.select().from(stations).where(eq(stations.id, conn.stationId)).limit(1),
      db.select().from(chargers).where(eq(chargers.id, conn.chargerId)).limit(1),
      db
        .select()
        .from(tariffs)
        .where(and(eq(tariffs.organizationId, conn.organizationId), eq(tariffs.isActive, true))),
    ]);

    const station = stRows[0];
    const charger = chRows[0];
    if (!charger || !charger.isPublic) {
      sendApiError(
        res,
        403,
        'CHARGER_PRIVATE',
        'This charger is set to Private and is not available for public mobile app charging.'
      );
      return;
    }

    const activeTariff =
      orgTariffs.find((t) => t.stationId === conn.stationId) ||
      orgTariffs.find((t) => t.tariffScope === 'STANDARD') ||
      orgTariffs[0];

    res.json({
      qrCode: conn.qrCode,
      readyToCharge: conn.operationalStatus === 'AVAILABLE',
      connector: {
        id: conn.id,
        dispenserCode: conn.dispenserCode,
        connectorNumber: conn.connectorNumber,
        connectorType: conn.connectorType,
        maxPowerKw: Number(conn.maxPowerKw),
        maxVoltageV: conn.maxVoltageV,
        operationalStatus: conn.operationalStatus,
      },
      charger: charger
        ? {
            id: charger.id,
            chargerCode: charger.chargerCode,
            manufacturer: charger.manufacturer,
            model: charger.model,
            ocppVersion: charger.ocppVersion,
            wsConnected: ocppGateway.isChargerConnected(charger.chargerCode),
          }
        : null,
      station: station
        ? {
            id: station.id,
            stationCode: station.stationCode,
            name: station.name,
            address: station.address,
            municipality: station.municipality,
          }
        : null,
      pricing: {
        tariffName: activeTariff?.name || 'Standard EV DC Tariff',
        currency: activeTariff?.currency || 'NPR',
        pricePerKwh: activeTariff ? Number(activeTariff.pricePerKwh) : 19.5,
        fixedSessionFee: activeTariff ? Number(activeTariff.fixedSessionFee) : 25,
        taxPercent: activeTariff ? Number(activeTariff.taxPercent) : 13,
      },
    });
  } catch (error) {
    console.error('QR code lookup failed:', error);
    sendApiError(res, 500, 'QR_LOOKUP_FAILED', 'Unable to resolve connector QR code.');
  }
});

// ==================== 2. DRIVER PROFILE & VEHICLES ====================

/** GET /mobile/profile — Returns caller's customer profile, wallet balance, vehicles, RFID tags & active session. */
mobileRouter.get('/mobile/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const customer = await resolveCallerCustomer(req.authUser!);
    if (!customer) {
      sendApiError(res, 404, 'PROFILE_NOT_FOUND', 'Driver profile could not be initialized.');
      return;
    }

    const [myVehicles, myRfid, activeSessions] = await Promise.all([
      db.select().from(vehicles).where(eq(vehicles.customerId, customer.id)),
      db.select().from(rfidTokens).where(eq(rfidTokens.customerId, customer.id)),
      db
        .select()
        .from(chargingSessions)
        .where(and(eq(chargingSessions.customerId, customer.id), eq(chargingSessions.status, 'ACTIVE')))
        .orderBy(desc(chargingSessions.startTime))
        .limit(1),
    ]);

    res.json({
      profile: {
        id: customer.id,
        customerCode: customer.customerCode,
        fullName: customer.fullName,
        email: customer.email,
        phone: customer.phone,
        walletBalanceNpr: Number(customer.walletBalanceNpr),
        fleetId: customer.fleetId,
        status: customer.status,
      },
      vehicles: myVehicles,
      rfidTokens: myRfid.map((r) => ({
        id: r.id,
        idTag: r.idTag,
        label: r.label,
        status: r.status,
        expiryDate: r.expiryDate,
      })),
      activeSession: activeSessions[0] || null,
    });
  } catch (error) {
    console.error('Mobile profile fetch failed:', error);
    sendApiError(res, 500, 'PROFILE_FETCH_FAILED', 'Unable to load driver profile.');
  }
});

/** PATCH /mobile/profile — Updates own display name or phone number (never wallet balance or fleet). */
mobileRouter.patch('/mobile/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      fullName: z.string().trim().min(2).max(120).optional(),
      phone: z.string().trim().min(7).max(25).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendApiError(res, 400, 'INVALID_PROFILE_UPDATE', 'Invalid profile fields.', parsed.error.flatten());
      return;
    }

    const customer = await resolveCallerCustomer(req.authUser!);
    if (!customer) {
      sendApiError(res, 404, 'PROFILE_NOT_FOUND', 'Driver profile not found.');
      return;
    }

    const [updated] = await db
      .update(customers)
      .set({
        ...(parsed.data.fullName ? { fullName: parsed.data.fullName } : {}),
        ...(parsed.data.phone ? { phone: parsed.data.phone } : {}),
      })
      .where(eq(customers.id, customer.id))
      .returning();

    res.json({
      profile: {
        id: updated.id,
        customerCode: updated.customerCode,
        fullName: updated.fullName,
        email: updated.email,
        phone: updated.phone,
        walletBalanceNpr: Number(updated.walletBalanceNpr),
        status: updated.status,
      },
    });
  } catch (error) {
    console.error('Mobile profile update failed:', error);
    sendApiError(res, 500, 'PROFILE_UPDATE_FAILED', 'Unable to update driver profile.');
  }
});

/** POST /mobile/vehicles — Registers a new EV under the authenticated driver's profile. */
mobileRouter.post('/mobile/vehicles', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      plateNumber: z.string().trim().min(3).max(30),
      make: z.string().trim().min(2).max(50),
      model: z.string().trim().min(1).max(60),
      batteryCapacityKwh: z.coerce.number().positive().max(300),
      connectorPreference: z.enum(['CCS2', 'GBT']).default('CCS2'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendApiError(res, 400, 'INVALID_VEHICLE', 'Invalid vehicle registration details.', parsed.error.flatten());
      return;
    }

    const customer = await resolveCallerCustomer(req.authUser!);
    if (!customer) {
      sendApiError(res, 404, 'PROFILE_NOT_FOUND', 'Driver profile not initialized.');
      return;
    }

    const [created] = await db
      .insert(vehicles)
      .values({
        organizationId: customer.organizationId,
        customerId: customer.id,
        fleetId: customer.fleetId,
        plateNumber: parsed.data.plateNumber.toUpperCase(),
        make: parsed.data.make,
        model: parsed.data.model,
        batteryCapacityKwh: parsed.data.batteryCapacityKwh.toFixed(2),
        connectorPreference: parsed.data.connectorPreference,
        isDemo: false,
      })
      .returning();

    res.status(201).json({ vehicle: created });
  } catch (error) {
    console.error('Mobile add vehicle failed:', error);
    sendApiError(res, 409, 'VEHICLE_CREATE_FAILED', 'Unable to register vehicle (plate number may already exist).');
  }
});

/** DELETE /mobile/vehicles/:id — Removes a vehicle owned by the authenticated driver. */
mobileRouter.delete('/mobile/vehicles/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      sendApiError(res, 400, 'INVALID_VEHICLE_ID', 'Invalid vehicle ID.');
      return;
    }
    const customer = await resolveCallerCustomer(req.authUser!);
    if (!customer) {
      sendApiError(res, 404, 'PROFILE_NOT_FOUND', 'Driver profile not found.');
      return;
    }

    const rows = await db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.id, req.params.id), eq(vehicles.customerId, customer.id)))
      .limit(1);
    if (rows.length === 0) {
      sendApiError(res, 404, 'VEHICLE_NOT_FOUND', 'Vehicle not found in your account.');
      return;
    }

    await db.delete(vehicles).where(eq(vehicles.id, rows[0].id));
    res.json({ deleted: true, vehicleId: rows[0].id });
  } catch (error) {
    console.error('Mobile delete vehicle failed:', error);
    sendApiError(res, 500, 'VEHICLE_DELETE_FAILED', 'Unable to delete vehicle.');
  }
});

// ==================== 3. CHARGING SESSIONS (START / MONITOR / STOP / HISTORY) ====================

/**
 * POST /mobile/sessions/start
 * Starts a charging session for the authenticated driver using either `connectorId` or `qrCode`.
 * Dispatches authentic OCPP RemoteStart/RequestStart when the charger is live on WebSocket.
 */
mobileRouter.post('/mobile/sessions/start', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z
      .object({
        connectorId: z.string().uuid().optional(),
        qrCode: z.string().trim().min(3).max(64).optional(),
        vehicleId: z.string().uuid().optional().nullable(),
      })
      .refine((v) => Boolean(v.connectorId || v.qrCode), {
        message: 'Either connectorId or qrCode is required.',
      });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendApiError(res, 400, 'INVALID_START_REQUEST', 'Provide a valid connectorId or qrCode.', parsed.error.flatten());
      return;
    }

    const customer = await resolveCallerCustomer(req.authUser!);
    if (!customer) {
      sendApiError(res, 404, 'PROFILE_NOT_FOUND', 'Driver profile not found.');
      return;
    }

    const connRows = parsed.data.connectorId
      ? await db.select().from(connectors).where(eq(connectors.id, parsed.data.connectorId)).limit(1)
      : await db
          .select()
          .from(connectors)
          .where(eq(connectors.qrCode, parsed.data.qrCode!.toUpperCase()))
          .limit(1);

    if (connRows.length === 0) {
      sendApiError(res, 404, 'CONNECTOR_NOT_FOUND', 'Target charging connector not found.');
      return;
    }
    const conn = connRows[0];
    if (conn.operationalStatus !== 'AVAILABLE') {
      sendApiError(res, 409, 'CONNECTOR_UNAVAILABLE', `Connector is currently ${conn.operationalStatus}.`);
      return;
    }

    // Verify optional vehicle belongs to caller
    let verifiedVehicleId: string | null = null;
    if (parsed.data.vehicleId) {
      const vRows = await db
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(and(eq(vehicles.id, parsed.data.vehicleId), eq(vehicles.customerId, customer.id)))
        .limit(1);
      if (vRows.length === 0) {
        sendApiError(res, 403, 'VEHICLE_OWNERSHIP_DENIED', 'Selected vehicle does not belong to your account.');
        return;
      }
      verifiedVehicleId = vRows[0].id;
    }

    const idTag = `APP-${customer.customerCode}`.slice(0, 20);
    const chRows = await db.select().from(chargers).where(eq(chargers.id, conn.chargerId)).limit(1);
    const charger = chRows[0];
    if (!charger || !charger.isPublic) {
      sendApiError(
        res,
        403,
        'CHARGER_PRIVATE',
        'This charger is set to Private and cannot receive public mobile app commands.'
      );
      return;
    }

    if (ocppGateway.isChargerConnected(charger.chargerCode)) {
      const command = await ocppGateway.sendRemoteCommand({
        chargerId: charger.id,
        connectorId: conn.id,
        organizationId: conn.organizationId,
        requestedByEmail: req.authUser!.email,
        commandType: 'RemoteStartTransaction',
        payload: { connectorId: conn.connectorNumber, idTag },
      });
      res.status(201).json({
        initiatedViaOcpp: true,
        command,
        connectorId: conn.id,
      });
      return;
    }

    // Fallback: CSMS-managed charging session when hardware charger is offline/simulated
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
    const [session] = await db
      .insert(chargingSessions)
      .values({
        organizationId: conn.organizationId,
        stationId: conn.stationId,
        chargerId: conn.chargerId,
        connectorId: conn.id,
        customerId: customer.id,
        fleetId: customer.fleetId,
        vehicleId: verifiedVehicleId,
        ocppTransactionId: Math.floor(600000 + Math.random() * 300000),
        idTag,
        status: 'ACTIVE',
        startTime: new Date(),
        meterStartWh: '300000.00',
        energyDeliveredKwh: '0.250',
        peakPowerKw: powerKw.toFixed(2),
        durationSeconds: 15,
        tariffId: activeTariff?.id ?? null,
        tariffSnapshot,
        isSimulated: true,
        isDemo: false,
      })
      .returning();

    await db
      .update(connectors)
      .set({
        operationalStatus: 'CHARGING',
        currentPowerKw: powerKw.toFixed(2),
        currentVoltageV: '750.00',
        currentAmpA: ((powerKw * 1000) / 750).toFixed(2),
      })
      .where(eq(connectors.id, conn.id));

    ocppGateway.broadcast({
      type: 'SESSION_STARTED',
      organizationId: conn.organizationId,
      customerId: customer.id,
      timestamp: new Date().toISOString(),
      data: { sessionId: session.id, connectorId: conn.id },
    });

    res.status(201).json({ initiatedViaOcpp: false, session });
  } catch (error) {
    console.error('Mobile start session failed:', error);
    sendApiError(res, 500, 'SESSION_START_FAILED', 'Unable to start charging session.');
  }
});

/** GET /mobile/sessions — Paginated charging session history strictly scoped to caller. */
mobileRouter.get('/mobile/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const customer = await resolveCallerCustomer(req.authUser!);
    if (!customer) {
      res.json({ sessions: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } });
      return;
    }

    const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50);
    const statusFilter =
      typeof req.query.status === 'string' && req.query.status !== 'ALL'
        ? req.query.status.toUpperCase()
        : null;

    const [allMySessions, stRows, chRows, cnRows] = await Promise.all([
      db
        .select()
        .from(chargingSessions)
        .where(eq(chargingSessions.customerId, customer.id))
        .orderBy(desc(chargingSessions.startTime)),
      db.select().from(stations).where(eq(stations.organizationId, customer.organizationId)),
      db.select().from(chargers).where(eq(chargers.organizationId, customer.organizationId)),
      db.select().from(connectors).where(eq(connectors.organizationId, customer.organizationId)),
    ]);

    const filtered = statusFilter
      ? allMySessions.filter((s) => s.status === statusFilter)
      : allMySessions;

    const stMap = new Map(stRows.map((s) => [s.id, s]));
    const chMap = new Map(chRows.map((c) => [c.id, c]));
    const cnMap = new Map(cnRows.map((c) => [c.id, c]));

    const paged = filtered.slice(offset, offset + limit).map((s) => ({
      ...s,
      stationName: stMap.get(s.stationId)?.name || 'Charging Station',
      stationAddress: stMap.get(s.stationId)?.address || '',
      chargerCode: chMap.get(s.chargerId)?.chargerCode || '',
      connectorType: cnMap.get(s.connectorId)?.connectorType || 'CCS2',
      connectorNumber: cnMap.get(s.connectorId)?.connectorNumber ?? 1,
    }));

    res.json({
      sessions: paged,
      pagination: {
        page,
        limit,
        total: filtered.length,
        totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
      },
    });
  } catch (error) {
    console.error('Mobile sessions list failed:', error);
    sendApiError(res, 500, 'SESSIONS_FETCH_FAILED', 'Unable to load charging history.');
  }
});

/** GET /mobile/sessions/:id — Live or completed session detail with latest meter telemetry (ownership verified). */
mobileRouter.get('/mobile/sessions/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      sendApiError(res, 400, 'INVALID_SESSION_ID', 'Invalid session ID.');
      return;
    }

    const customer = await resolveCallerCustomer(req.authUser!);
    if (!customer) {
      sendApiError(res, 404, 'PROFILE_NOT_FOUND', 'Driver profile not found.');
      return;
    }

    const sRows = await db
      .select()
      .from(chargingSessions)
      .where(eq(chargingSessions.id, req.params.id))
      .limit(1);
    if (sRows.length === 0) {
      sendApiError(res, 404, 'SESSION_NOT_FOUND', 'Charging session not found.');
      return;
    }
    const session = sRows[0];
    if (session.customerId !== customer.id) {
      sendApiError(res, 403, 'SESSION_ACCESS_DENIED', 'You do not have access to this charging session.');
      return;
    }

    const [stRows, chRows, cnRows, mvRows] = await Promise.all([
      db.select().from(stations).where(eq(stations.id, session.stationId)).limit(1),
      db.select().from(chargers).where(eq(chargers.id, session.chargerId)).limit(1),
      db.select().from(connectors).where(eq(connectors.id, session.connectorId)).limit(1),
      db
        .select()
        .from(meterValues)
        .where(eq(meterValues.sessionId, session.id))
        .orderBy(desc(meterValues.timestamp))
        .limit(20),
    ]);

    const latestMeter = mvRows[0] || null;
    const conn = cnRows[0];

    res.json({
      session: {
        ...session,
        stationName: stRows[0]?.name || 'Charging Station',
        chargerCode: chRows[0]?.chargerCode || '',
        connectorType: conn?.connectorType || 'CCS2',
        connectorNumber: conn?.connectorNumber ?? 1,
        liveTelemetry: {
          powerKw: Number(conn?.currentPowerKw || latestMeter?.powerKw || 0),
          voltageV: Number(conn?.currentVoltageV || latestMeter?.voltageV || 0),
          currentA: Number(conn?.currentAmpA || latestMeter?.currentA || 0),
          socPercent: latestMeter?.socPercent ?? null,
          energyDeliveredKwh: Number(session.energyDeliveredKwh || 0),
          totalAmountNpr: Number(session.totalAmountNpr || 0),
        },
      },
      meterValues: mvRows,
    });
  } catch (error) {
    console.error('Mobile session detail failed:', error);
    sendApiError(res, 500, 'SESSION_DETAIL_FAILED', 'Unable to load session details.');
  }
});

/** POST /mobile/sessions/:id/stop — Stops the caller's own active charging session and reconciles NPR VAT bill. */
mobileRouter.post('/mobile/sessions/:id/stop', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      sendApiError(res, 400, 'INVALID_SESSION_ID', 'Invalid session ID.');
      return;
    }

    const customer = await resolveCallerCustomer(req.authUser!);
    if (!customer) {
      sendApiError(res, 404, 'PROFILE_NOT_FOUND', 'Driver profile not found.');
      return;
    }

    const sRows = await db
      .select()
      .from(chargingSessions)
      .where(eq(chargingSessions.id, req.params.id))
      .limit(1);
    if (sRows.length === 0) {
      sendApiError(res, 404, 'SESSION_NOT_FOUND', 'Charging session not found.');
      return;
    }
    const session = sRows[0];
    if (session.customerId !== customer.id) {
      sendApiError(res, 403, 'SESSION_ACCESS_DENIED', 'You can only stop your own charging session.');
      return;
    }
    if (session.status !== 'ACTIVE') {
      sendApiError(res, 400, 'SESSION_NOT_ACTIVE', `Session is already ${session.status}.`);
      return;
    }

    const chRows = await db.select().from(chargers).where(eq(chargers.id, session.chargerId)).limit(1);
    const charger = chRows[0];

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

    const [updated] = await db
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

    await db
      .update(connectors)
      .set({
        operationalStatus: 'AVAILABLE',
        currentPowerKw: '0',
        currentVoltageV: '0',
        currentAmpA: '0',
      })
      .where(eq(connectors.id, session.connectorId));

    const existingPay = await db
      .select({ id: payments.id })
      .from(payments)
      .where(eq(payments.sessionId, session.id))
      .limit(1);

    let invoice = null;
    if (existingPay.length === 0) {
      [invoice] = await db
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
          paymentMethod: session.fleetId ? 'FLEET_INVOICE' : 'WALLET',
          gatewayProvider: 'Prime Billing Engine',
          transactionRef: `TXN-${Date.now().toString().slice(-8)}`,
          status: 'PENDING',
          isDemo: false,
        })
        .returning();
    }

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
    console.error('Mobile stop session failed:', error);
    sendApiError(res, 500, 'SESSION_STOP_FAILED', 'Unable to stop charging session.');
  }
});

// ==================== 4. WALLET TRANSACTIONS, NOTIFICATIONS & SUPPORT ====================

/** GET /mobile/wallet/transactions — Paginated payments & invoices belonging strictly to caller. */
mobileRouter.get('/mobile/wallet/transactions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const customer = await resolveCallerCustomer(req.authUser!);
    if (!customer) {
      res.json({
        walletBalanceNpr: 0,
        transactions: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 1 },
      });
      return;
    }

    const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50);
    const allPayments = await db
      .select()
      .from(payments)
      .where(eq(payments.customerId, customer.id))
      .orderBy(desc(payments.createdAt));

    res.json({
      walletBalanceNpr: Number(customer.walletBalanceNpr),
      transactions: allPayments.slice(offset, offset + limit),
      pagination: {
        page,
        limit,
        total: allPayments.length,
        totalPages: Math.max(1, Math.ceil(allPayments.length / limit)),
      },
    });
  } catch (error) {
    console.error('Mobile wallet transactions failed:', error);
    sendApiError(res, 500, 'WALLET_FETCH_FAILED', 'Unable to load wallet transactions.');
  }
});

/** POST /mobile/support/issues — Allows an EV driver to report a charger/connector issue to CPO operations. */
mobileRouter.post('/mobile/support/issues', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      stationId: z.string().uuid(),
      chargerId: z.string().uuid().optional().nullable(),
      connectorId: z.string().uuid().optional().nullable(),
      category: z.enum(['CONNECTOR_DAMAGE', 'PAYMENT_ISSUE', 'CHARGER_OFFLINE', 'SAFETY', 'OTHER']).default('OTHER'),
      description: z.string().trim().min(5).max(500),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendApiError(res, 400, 'INVALID_ISSUE_REPORT', 'Please provide stationId and a description (min 5 chars).', parsed.error.flatten());
      return;
    }

    const stRows = await db.select().from(stations).where(eq(stations.id, parsed.data.stationId)).limit(1);
    if (stRows.length === 0) {
      sendApiError(res, 404, 'STATION_NOT_FOUND', 'Reported station was not found.');
      return;
    }
    const station = stRows[0];

    // Verify the station has at least one public charger before accepting public mobile reports
    const stationPublicChargers = await db
      .select({ id: chargers.id })
      .from(chargers)
      .where(and(eq(chargers.stationId, station.id), eq(chargers.isPublic, true)))
      .limit(1);
    if (stationPublicChargers.length === 0) {
      sendApiError(res, 403, 'STATION_PRIVATE', 'This station is not publicly accessible on the mobile app.');
      return;
    }

    const [notif] = await db
      .insert(notifications)
      .values({
        organizationId: station.organizationId,
        category: 'SUPPORT',
        severity: parsed.data.category === 'SAFETY' ? 'CRITICAL' : 'WARNING',
        title: `Mobile Driver Report (${parsed.data.category}) — ${station.stationCode}`,
        message: `${req.authUser!.email}: ${parsed.data.description}`,
        isRead: false,
      })
      .returning();

    // If a specific public chargerId was supplied and exists at the station, also log an operational fault record
    let faultRecord = null;
    if (parsed.data.chargerId) {
      const chRows = await db
        .select()
        .from(chargers)
        .where(
          and(
            eq(chargers.id, parsed.data.chargerId),
            eq(chargers.stationId, station.id),
            eq(chargers.isPublic, true)
          )
        )
        .limit(1);
      if (chRows[0]) {
        [faultRecord] = await db
          .insert(faults)
          .values({
            organizationId: station.organizationId,
            stationId: station.id,
            chargerId: chRows[0].id,
            connectorId: parsed.data.connectorId ?? null,
            faultCode: `DRIVER_${parsed.data.category}`,
            severity: parsed.data.category === 'SAFETY' ? 'CRITICAL' : 'WARNING',
            description: `Reported by ${req.authUser!.email}: ${parsed.data.description}`,
            status: 'OPEN',
            isDemo: false,
          })
          .returning();
      }
    }

    res.status(201).json({
      ticketId: notif.id,
      faultId: faultRecord?.id ?? null,
      status: 'RECEIVED',
      message: 'Issue report submitted to Prime Renewables support operations.',
    });
  } catch (error) {
    console.error('Mobile support issue failed:', error);
    sendApiError(res, 500, 'SUPPORT_SUBMIT_FAILED', 'Unable to submit support issue.');
  }
});
