import crypto from 'crypto';
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  chargers,
  chargingSessions,
  connectors,
  customers,
  faults,
  fleetOperators,
  fleets,
  maintenanceTickets,
  notifications,
  organizations,
  payments,
  rfidTokens,
  stations,
  tariffs,
  users,
  vehicles,
} from '../../db/schema.ts';
import { ensureSeedData } from '../../db/seed.ts';
import {
  type AuthRequest,
  type AuthUser,
  canAccessStation,
  canManageFleetMembers,
  filterByAssignedStations,
  hashPassword,
  requireAuth,
  requireCpoStaff,
  requirePermission,
  resolveTenantScope,
  verifyPassword,
} from '../auth.ts';
import { isValidUuid, verifyEsewaHmacSignature } from '../middleware/security.ts';
import { ocppGateway } from '../ocpp/gateway.ts';

/**
 * @fileoverview CSMS Business, Commercial & Maintenance Routes: Customers, Corporate Fleets,
 * Tariffs, Payments, Financial Reports, Maintenance, Audit Logs, and Customer Portal.
 */
export const businessRouter = Router();

const NST_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;

function toNstDateParts(input: Date | string): {
  year: string;
  month: string;
  day: string;
  dateKey: string;
  monthKey: string;
  hourLabel: string;
} {
  const utcMs = typeof input === 'string' ? new Date(input).getTime() : input.getTime();
  const nst = new Date(utcMs + NST_OFFSET_MS);
  const year = String(nst.getUTCFullYear());
  const month = String(nst.getUTCMonth() + 1).padStart(2, '0');
  const day = String(nst.getUTCDate()).padStart(2, '0');
  const hour = String(nst.getUTCHours()).padStart(2, '0');
  return {
    year,
    month,
    day,
    dateKey: `${year}-${month}-${day}`,
    monthKey: `${year}-${month}`,
    hourLabel: `${hour}:00`,
  };
}

function roundMoney(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function sanitizeFleetOperator(op: typeof fleetOperators.$inferSelect) {
  const { passwordHash: _redacted, ...safe } = op;
  return safe;
}

/**
 * Verifies role authorization AND step-up proof (admin password for local-password accounts,
 * or explicit signed-in admin email confirmation for SSO-only accounts) before adding or removing
 * corporate fleet members.
 */
async function verifyFleetMemberAuthorization(
  actor: AuthUser,
  payload: {
    authorizationReason: string;
    authorizerPassword?: string;
    authorizerEmailConfirm?: string;
  }
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  if (!canManageFleetMembers(actor.role)) {
    return {
      ok: false,
      status: 403,
      error: 'Authorization denied. Only Platform, CPO, Finance, or Fleet Administrators can manage corporate fleet members.',
    };
  }

  const reason = payload.authorizationReason.trim();
  if (reason.length < 4) {
    return {
      ok: false,
      status: 400,
      error: 'An authorization reason (minimum 4 characters) is required for audit compliance.',
    };
  }

  const userRows = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
  if (userRows.length === 0 || userRows[0].status !== 'ACTIVE') {
    return { ok: false, status: 401, error: 'Authorizing account is inactive or not found.' };
  }

  const dbUser = userRows[0];
  if (dbUser.passwordHash) {
    if (!payload.authorizerPassword || !verifyPassword(payload.authorizerPassword, dbUser.passwordHash)) {
      return {
        ok: false,
        status: 403,
        error: 'Authorization failed: invalid administrator password.',
      };
    }
    return { ok: true };
  }

  // SSO-authenticated administrator without local password hash: verify explicit identity email confirmation
  const confirmed = (payload.authorizerEmailConfirm || '').toLowerCase().trim();
  if (!confirmed || confirmed !== actor.email.toLowerCase().trim()) {
    return {
      ok: false,
      status: 403,
      error: `Authorization failed: please enter your signed-in administrator email (${actor.email}) to authorize this action.`,
    };
  }
  return { ok: true };
}

function buildBillingLineItem(
  s: typeof chargingSessions.$inferSelect,
  maps: {
    stationMap: Map<string, typeof stations.$inferSelect>;
    chargerMap: Map<string, typeof chargers.$inferSelect>;
    connectorMap: Map<string, typeof connectors.$inferSelect>;
    paymentBySession: Map<string, typeof payments.$inferSelect>;
    customerMap: Map<string, typeof customers.$inferSelect>;
    operatorByCustomerId: Map<string, typeof fleetOperators.$inferSelect>;
  }
) {
  const st = maps.stationMap.get(s.stationId);
  const ch = maps.chargerMap.get(s.chargerId);
  const cn = maps.connectorMap.get(s.connectorId);
  const pay = maps.paymentBySession.get(s.id);
  const cust = s.customerId ? maps.customerMap.get(s.customerId) : undefined;
  const op = s.customerId ? maps.operatorByCustomerId.get(s.customerId) : undefined;

  const energyKwh = Number(Number(s.energyDeliveredKwh || 0).toFixed(3));
  const energyChargeNpr = roundMoney(Number(s.energyChargeNpr || 0));
  const fixedFeeNpr = roundMoney(Number(s.fixedFeeNpr || 0));
  const serviceFeeNpr = roundMoney(Number(s.serviceFeeNpr || 0));
  const discountNpr = roundMoney(Number(s.discountNpr || 0));
  const taxAmountNpr = roundMoney(Number(s.taxAmountNpr || 0));
  const totalAmountNpr = roundMoney(Number(s.totalAmountNpr || 0));
  const taxableSubtotalNpr = roundMoney(
    Math.max(0, totalAmountNpr - taxAmountNpr)
  );
  const vatRatePercent = Number(s.tariffSnapshot?.taxPercent ?? 13);

  return {
    sessionId: s.id,
    invoiceNumber: pay?.invoiceNumber || `INV-S-${s.id.slice(0, 8).toUpperCase()}`,
    transactionRef: pay?.transactionRef || null,
    paymentMethod: pay?.paymentMethod || (s.fleetId ? 'FLEET_INVOICE' : 'WALLET'),
    paymentStatus: pay?.status || (s.status === 'ACTIVE' ? 'PENDING' : 'COMPLETED'),
    sessionStatus: s.status,
    startTime: s.startTime.toISOString(),
    endTime: s.endTime ? s.endTime.toISOString() : null,
    durationSeconds: s.durationSeconds,
    stationName: st?.name || 'Charging Station',
    stationCode: st?.stationCode || 'STN',
    stationAddress: st ? `${st.address}, ${st.municipality}` : '',
    chargerCode: ch?.chargerCode || 'CHG',
    connectorType: cn?.connectorType || 'CCS2',
    connectorNumber: cn?.connectorNumber ?? 1,
    tariffName: s.tariffSnapshot?.name || 'Standard EV DC Tariff',
    ratePerKwhNpr: Number(s.tariffSnapshot?.pricePerKwh ?? 0),
    energyKwh,
    energyChargeNpr,
    fixedFeeNpr,
    serviceFeeNpr,
    discountNpr,
    taxableSubtotalNpr,
    vatRatePercent,
    taxAmountNpr,
    totalAmountNpr,
    operatorName: op?.fullName || cust?.fullName || 'Fleet Driver',
    operatorCode: op?.operatorCode || cust?.customerCode || '—',
    operatorPhone: op?.phone || cust?.phone || '—',
    operatorRole: op?.operatorRole || 'DRIVER',
    customerId: s.customerId,
    idTag: s.idTag,
  };
}

// ==================== 1. CUSTOMERS, RFID & VEHICLES ====================
businessRouter.get('/customers', requireAuth, requireCpoStaff, requirePermission('view_customers'), async (req: AuthRequest, res) => {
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

    const searchQuery =
      typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    const [custList, vehList, rfidList, sessList, fleetList] = await Promise.all([
      scope.orgId
        ? db.select().from(customers).where(eq(customers.organizationId, scope.orgId)).orderBy(desc(customers.createdAt))
        : db.select().from(customers).orderBy(desc(customers.createdAt)),
      scope.orgId
        ? db.select().from(vehicles).where(eq(vehicles.organizationId, scope.orgId))
        : db.select().from(vehicles),
      scope.orgId
        ? db.select().from(rfidTokens).where(eq(rfidTokens.organizationId, scope.orgId))
        : db.select().from(rfidTokens),
      scope.orgId
        ? db.select().from(chargingSessions).where(eq(chargingSessions.organizationId, scope.orgId))
        : db.select().from(chargingSessions),
      scope.orgId
        ? db.select().from(fleets).where(eq(fleets.organizationId, scope.orgId))
        : db.select().from(fleets),
    ]);

    const fleetMap = new Map(fleetList.map((f) => [f.id, f.name]));

    const enriched = custList
      .filter((c) => {
        if (!searchQuery) return true;
        return (
          c.fullName.toLowerCase().includes(searchQuery) ||
          c.email.toLowerCase().includes(searchQuery) ||
          c.phone.toLowerCase().includes(searchQuery) ||
          c.customerCode.toLowerCase().includes(searchQuery)
        );
      })
      .map((c) => {
        const cSessions = sessList.filter((s) => s.customerId === c.id);
        const totalEnergyKwh = Number(
          cSessions.reduce((acc, s) => acc + Number(s.energyDeliveredKwh || 0), 0).toFixed(2)
        );
        const totalBilledNpr = roundMoney(
          cSessions.reduce((acc, s) => acc + Number(s.totalAmountNpr || 0), 0)
        );
        const totalVatNpr = roundMoney(
          cSessions.reduce((acc, s) => acc + Number(s.taxAmountNpr || 0), 0)
        );
        return {
          ...c,
          fleetName: c.fleetId ? fleetMap.get(c.fleetId) || null : null,
          sessionCount: cSessions.length,
          totalEnergyKwh,
          totalVatNpr,
          totalBilledNpr,
          vehicles: vehList.filter((v) => v.customerId === c.id),
          rfidTokens: rfidList.filter((r) => r.customerId === c.id),
        };
      });

    res.json({ customers: enriched });
  } catch (error) {
    console.error('List customers failed:', error);
    res.status(500).json({ error: 'Failed to load customers.' });
  }
});

businessRouter.get('/customers/:id/billing-report', requireAuth, requireCpoStaff, requirePermission('view_customers'), async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const customerId = String(req.params.id || '');
    if (!z.string().uuid().safeParse(customerId).success) {
      res.status(400).json({ error: 'Invalid customer ID.' });
      return;
    }

    const custRows = await db.select().from(customers).where(eq(customers.id, customerId)).limit(1);
    if (custRows.length === 0) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const cust = custRows[0];
    const scope = resolveTenantScope(req.authUser!, cust.organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }

    const sessionIdFilter =
      typeof req.query.sessionId === 'string' && req.query.sessionId.trim()
        ? req.query.sessionId.trim()
        : null;
    const fromDate = typeof req.query.from === 'string' && req.query.from.trim() ? req.query.from.trim() : null;
    const toDate = typeof req.query.to === 'string' && req.query.to.trim() ? req.query.to.trim() : null;

    const [orgRows, fleetRows, custSessions, stList, chList, cnList, payList, opList] = await Promise.all([
      db.select().from(organizations).where(eq(organizations.id, cust.organizationId)).limit(1),
      cust.fleetId ? db.select().from(fleets).where(eq(fleets.id, cust.fleetId)).limit(1) : Promise.resolve([]),
      db
        .select()
        .from(chargingSessions)
        .where(eq(chargingSessions.customerId, cust.id))
        .orderBy(desc(chargingSessions.startTime)),
      db.select().from(stations).where(eq(stations.organizationId, cust.organizationId)),
      db.select().from(chargers).where(eq(chargers.organizationId, cust.organizationId)),
      db.select().from(connectors).where(eq(connectors.organizationId, cust.organizationId)),
      db.select().from(payments).where(eq(payments.organizationId, cust.organizationId)),
      db.select().from(fleetOperators).where(eq(fleetOperators.customerId, cust.id)),
    ]);

    const filteredSessions = custSessions.filter((s) => {
      if (sessionIdFilter && s.id !== sessionIdFilter) return false;
      const dKey = toNstDateParts(s.startTime).dateKey;
      if (fromDate && dKey < fromDate) return false;
      if (toDate && dKey > toDate) return false;
      return true;
    });

    const maps = {
      stationMap: new Map(stList.map((x) => [x.id, x])),
      chargerMap: new Map(chList.map((x) => [x.id, x])),
      connectorMap: new Map(cnList.map((x) => [x.id, x])),
      paymentBySession: new Map(payList.filter((p) => p.sessionId).map((p) => [p.sessionId!, p])),
      customerMap: new Map([[cust.id, cust]]),
      operatorByCustomerId: new Map(opList.filter((o) => o.customerId).map((o) => [o.customerId!, o])),
    };

    const items = filteredSessions.map((s) => buildBillingLineItem(s, maps));

    const summary = {
      sessionCount: items.length,
      totalEnergyKwh: Number(items.reduce((a, i) => a + i.energyKwh, 0).toFixed(3)),
      energyChargeNpr: roundMoney(items.reduce((a, i) => a + i.energyChargeNpr, 0)),
      fixedFeeNpr: roundMoney(items.reduce((a, i) => a + i.fixedFeeNpr, 0)),
      serviceFeeNpr: roundMoney(items.reduce((a, i) => a + i.serviceFeeNpr, 0)),
      discountNpr: roundMoney(items.reduce((a, i) => a + i.discountNpr, 0)),
      taxableSubtotalNpr: roundMoney(items.reduce((a, i) => a + i.taxableSubtotalNpr, 0)),
      taxAmountNpr: roundMoney(items.reduce((a, i) => a + i.taxAmountNpr, 0)),
      grandTotalNpr: roundMoney(items.reduce((a, i) => a + i.totalAmountNpr, 0)),
    };

    const org = orgRows[0];
    const fl = fleetRows[0];

    res.json({
      generatedAt: new Date().toISOString(),
      statementNumber: `CUST-BILL-${cust.customerCode}-${Date.now().toString().slice(-6)}`,
      organization: org
        ? {
            name: org.name,
            address: org.address,
            contactEmail: org.contactEmail,
            contactPhone: org.contactPhone,
            taxId: org.taxId || 'PAN/VAT-609812345',
          }
        : {
            name: 'Prime Renewables Pvt. Ltd.',
            address: 'Kathmandu, Nepal',
            contactEmail: 'billing@primerenewables.com.np',
            contactPhone: '+977-1-5970100',
            taxId: 'PAN/VAT-609812345',
          },
      customer: {
        id: cust.id,
        customerCode: cust.customerCode,
        fullName: cust.fullName,
        email: cust.email,
        phone: cust.phone,
        walletBalanceNpr: Number(cust.walletBalanceNpr || 0),
        status: cust.status,
        fleetName: fl?.name || null,
      },
      summary,
      sessions: items,
    });
  } catch (error) {
    console.error('Customer billing report failed:', error);
    res.status(500).json({ error: 'Failed to generate customer billing report.' });
  }
});

businessRouter.post('/customers', requireAuth, requireCpoStaff, requirePermission('manage_customers'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      organizationId: z.string().uuid().optional(),
      fleetId: z.string().uuid().optional().nullable(),
      fullName: z.string().min(2).max(120),
      email: z.string().email(),
      phone: z.string().min(7).max(25),
      walletBalanceNpr: z.coerce.number().min(0).default(0),
      rfidTag: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid customer data', details: parsed.error.flatten() });
      return;
    }
    const scope = resolveTenantScope(req.authUser!, parsed.data.organizationId || null);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    const orgId = scope.orgId || parsed.data.organizationId || req.authUser!.organizationId!;

    const [created] = await db
      .insert(customers)
      .values({
        organizationId: orgId,
        fleetId: parsed.data.fleetId ?? null,
        customerCode: `CUST-${Date.now().toString().slice(-6)}`,
        fullName: parsed.data.fullName.trim(),
        email: parsed.data.email.toLowerCase().trim(),
        phone: parsed.data.phone.trim(),
        walletBalanceNpr: parsed.data.walletBalanceNpr.toFixed(2),
        status: 'ACTIVE',
        isDemo: false,
      })
      .returning();

    if (parsed.data.rfidTag?.trim()) {
      await db.insert(rfidTokens).values({
        organizationId: orgId,
        customerId: created.id,
        idTag: parsed.data.rfidTag.toUpperCase().trim(),
        label: `Card for ${created.fullName}`,
        status: 'ACCEPTED',
        expiryDate: '2029-12-31',
      });
    }

    res.status(201).json({ customer: created });
  } catch (error) {
    console.error('Create customer failed:', error);
    res.status(500).json({ error: 'Failed to create customer.' });
  }
});

businessRouter.post('/customers/:id/wallet-topup', requireAuth, requireCpoStaff, requirePermission('manage_financials'), async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid customer ID.' });
      return;
    }
    const schema = z.object({ amountNpr: z.coerce.number().positive().max(500000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid NPR top-up amount required.' });
      return;
    }
    const rows = await db.select().from(customers).where(eq(customers.id, req.params.id)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const scope = resolveTenantScope(req.authUser!, rows[0].organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    const newBal = Number(rows[0].walletBalanceNpr) + parsed.data.amountNpr;
    const [updated] = await db
      .update(customers)
      .set({ walletBalanceNpr: newBal.toFixed(2) })
      .where(eq(customers.id, rows[0].id))
      .returning();
    res.json({ customer: updated });
  } catch (error) {
    console.error('Wallet top-up failed:', error);
    res.status(500).json({ error: 'Failed to update wallet balance.' });
  }
});

// ==================== 2. CORPORATE FLEETS & MULTI-OPERATOR MANAGEMENT ====================
businessRouter.get('/fleets', requireAuth, requireCpoStaff, requirePermission('view_fleets'), async (req: AuthRequest, res) => {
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
    const [fleetList, vehList, sessList, opList, custList] = await Promise.all([
      scope.orgId
        ? db.select().from(fleets).where(eq(fleets.organizationId, scope.orgId)).orderBy(desc(fleets.createdAt))
        : db.select().from(fleets).orderBy(desc(fleets.createdAt)),
      scope.orgId
        ? db.select().from(vehicles).where(eq(vehicles.organizationId, scope.orgId))
        : db.select().from(vehicles),
      scope.orgId
        ? db.select().from(chargingSessions).where(eq(chargingSessions.organizationId, scope.orgId))
        : db.select().from(chargingSessions),
      scope.orgId
        ? db
            .select()
            .from(fleetOperators)
            .where(eq(fleetOperators.organizationId, scope.orgId))
            .orderBy(desc(fleetOperators.createdAt))
        : db.select().from(fleetOperators).orderBy(desc(fleetOperators.createdAt)),
      scope.orgId
        ? db.select().from(customers).where(eq(customers.organizationId, scope.orgId))
        : db.select().from(customers),
    ]);

    res.json({
      fleets: fleetList.map((f) => {
        const fleetOps = opList.filter((op) => op.fleetId === f.id);
        const fleetCustomerIds = new Set<string>([
          ...custList.filter((c) => c.fleetId === f.id).map((c) => c.id),
          ...fleetOps.filter((op) => op.customerId).map((op) => op.customerId!),
        ]);

        // Consolidate ALL sessions billed directly to fleetId OR initiated by any individual member of this fleet
        const fSessions = sessList.filter(
          (s) => s.fleetId === f.id || (s.customerId !== null && fleetCustomerIds.has(s.customerId))
        );

        const operatorsEnriched = fleetOps.map((op) => {
          const opSessions = op.customerId
            ? fSessions.filter((s) => s.customerId === op.customerId)
            : [];
          return {
            ...sanitizeFleetOperator(op),
            sessionCount: opSessions.length,
            totalEnergyKwh: Number(
              opSessions.reduce((a, s) => a + Number(s.energyDeliveredKwh || 0), 0).toFixed(2)
            ),
            totalBilledNpr: roundMoney(
              opSessions.reduce((a, s) => a + Number(s.totalAmountNpr || 0), 0)
            ),
          };
        });

        return {
          ...f,
          vehicleCount: vehList.filter((v) => v.fleetId === f.id).length,
          activeOperatorCount: operatorsEnriched.filter((op) => op.status === 'ACTIVE').length,
          totalOperatorCount: operatorsEnriched.length,
          operators: operatorsEnriched,
          sessionCount: fSessions.length,
          totalEnergyKwh: Number(
            fSessions.reduce((a, s) => a + Number(s.energyDeliveredKwh || 0), 0).toFixed(2)
          ),
          totalTaxNpr: roundMoney(
            fSessions.reduce((a, s) => a + Number(s.taxAmountNpr || 0), 0)
          ),
          totalSpendNpr: roundMoney(
            fSessions.reduce((a, s) => a + Number(s.totalAmountNpr || 0), 0)
          ),
        };
      }),
    });
  } catch (error) {
    console.error('List fleets failed:', error);
    res.status(500).json({ error: 'Failed to load corporate fleets.' });
  }
});

const fleetOperatorInputSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(7).max(25),
  email: z.string().trim().email().optional().or(z.literal('')),
  password: z.string().min(6).max(128),
  operatorRole: z.enum(['FLEET_ADMIN', 'DISPATCHER', 'DRIVER']).default('DRIVER'),
  rfidTag: z.string().trim().max(40).optional().or(z.literal('')),
});

businessRouter.post('/fleets', requireAuth, requireCpoStaff, requirePermission('manage_fleets'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      organizationId: z.string().uuid().optional(),
      name: z.string().min(2).max(140),
      companyRegistration: z.string().min(2).max(60),
      contactPerson: z.string().min(2).max(100),
      contactEmail: z.string().email(),
      contactPhone: z.string().min(7).max(25),
      creditLimitNpr: z.coerce.number().positive().default(250000),
      tariffId: z.string().uuid().optional().nullable(),
      operators: z.array(fleetOperatorInputSchema).max(50).optional().default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid fleet or operator fields', details: parsed.error.flatten() });
      return;
    }
    const scope = resolveTenantScope(req.authUser!, parsed.data.organizationId || null);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    const orgId = scope.orgId || parsed.data.organizationId || req.authUser!.organizationId!;

    // Validate unique phone numbers across submitted operators
    const normalizedPhones = new Set<string>();
    for (const op of parsed.data.operators) {
      const norm = op.phone.replace(/\s+/g, '');
      if (normalizedPhones.has(norm)) {
        res.status(400).json({ error: `Duplicate operator phone number in request: ${op.phone}` });
        return;
      }
      normalizedPhones.add(norm);
    }

    const [created] = await db
      .insert(fleets)
      .values({
        organizationId: orgId,
        name: parsed.data.name.trim(),
        companyRegistration: parsed.data.companyRegistration.trim(),
        contactPerson: parsed.data.contactPerson.trim(),
        contactEmail: parsed.data.contactEmail.toLowerCase().trim(),
        contactPhone: parsed.data.contactPhone.trim(),
        creditLimitNpr: parsed.data.creditLimitNpr.toFixed(2),
        tariffId: parsed.data.tariffId ?? null,
        status: 'ACTIVE',
        isDemo: false,
      })
      .returning();

    const createdOperators = [];
    for (let i = 0; i < parsed.data.operators.length; i++) {
      const op = parsed.data.operators[i];
      const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
      const operatorCode = `FOP-${suffix}`;
      const customerCode = `FCUST-${suffix}`;
      const opEmail =
        op.email && op.email.trim()
          ? op.email.toLowerCase().trim()
          : `${op.phone.replace(/[^0-9]/g, '') || suffix.toLowerCase()}@${created.name
              .toLowerCase()
              .replace(/[^a-z0-9]/g, '')
              .slice(0, 14) || 'fleet'}.primecsms.np`;

      // Provision individual customer record linked to parent fleet so sessions operate separately & bill to fleet
      const [custRow] = await db
        .insert(customers)
        .values({
          organizationId: orgId,
          fleetId: created.id,
          customerCode,
          fullName: op.fullName.trim(),
          email: opEmail,
          phone: op.phone.trim(),
          walletBalanceNpr: '0.00',
          status: 'ACTIVE',
          isDemo: false,
        })
        .returning();

      if (op.rfidTag && op.rfidTag.trim()) {
        await db
          .insert(rfidTokens)
          .values({
            organizationId: orgId,
            customerId: custRow.id,
            idTag: op.rfidTag.toUpperCase().trim(),
            label: `${created.name} — ${op.fullName.trim()}`,
            status: 'ACCEPTED',
            expiryDate: '2029-12-31',
          })
          .onConflictDoNothing();
      }

      const [opRow] = await db
        .insert(fleetOperators)
        .values({
          organizationId: orgId,
          fleetId: created.id,
          customerId: custRow.id,
          operatorCode,
          fullName: op.fullName.trim(),
          phone: op.phone.trim(),
          email: op.email?.trim() ? op.email.toLowerCase().trim() : null,
          passwordHash: hashPassword(op.password),
          operatorRole: op.operatorRole,
          status: 'ACTIVE',
          addedByEmail: req.authUser!.email,
          authorizationNote: 'Initial corporate fleet onboarding',
        })
        .returning();

      createdOperators.push(sanitizeFleetOperator(opRow));
    }

    await db.insert(auditLogs).values({
      organizationId: orgId,
      actorEmail: req.authUser!.email,
      action: 'CREATE_FLEET',
      entityType: 'FLEET',
      entityId: created.id,
      details: {
        fleetName: created.name,
        operatorCount: createdOperators.length,
        operatorPhones: createdOperators.map((o) => o.phone),
      },
    });

    res.status(201).json({ fleet: created, operators: createdOperators });
  } catch (error) {
    console.error('Create fleet failed:', error);
    res.status(500).json({ error: 'Failed to register fleet.' });
  }
});

// Authorized addition of a new corporate fleet member / operator at any time
businessRouter.post('/fleets/:id/members', requireAuth, async (req: AuthRequest, res) => {
  try {
    const fleetId = String(req.params.id || '');
    if (!z.string().uuid().safeParse(fleetId).success) {
      res.status(400).json({ error: 'Invalid fleet ID.' });
      return;
    }

    const schema = fleetOperatorInputSchema.extend({
      authorizationReason: z.string().trim().min(4).max(240),
      authorizerPassword: z.string().optional(),
      authorizerEmailConfirm: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Please complete all member details, password (min 6 chars), and authorization fields.',
        details: parsed.error.flatten(),
      });
      return;
    }

    const authCheck = await verifyFleetMemberAuthorization(req.authUser!, {
      authorizationReason: parsed.data.authorizationReason,
      authorizerPassword: parsed.data.authorizerPassword,
      authorizerEmailConfirm: parsed.data.authorizerEmailConfirm,
    });
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }

    const fleetRows = await db.select().from(fleets).where(eq(fleets.id, fleetId)).limit(1);
    if (fleetRows.length === 0) {
      res.status(404).json({ error: 'Corporate fleet not found.' });
      return;
    }
    const fleet = fleetRows[0];
    const scope = resolveTenantScope(req.authUser!, fleet.organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }

    const normalizedPhone = parsed.data.phone.trim();
    const existingActive = await db
      .select({ id: fleetOperators.id })
      .from(fleetOperators)
      .where(
        and(
          eq(fleetOperators.fleetId, fleet.id),
          eq(fleetOperators.phone, normalizedPhone),
          eq(fleetOperators.status, 'ACTIVE')
        )
      )
      .limit(1);
    if (existingActive.length > 0) {
      res.status(409).json({
        error: `An active operator with phone number ${normalizedPhone} is already assigned to ${fleet.name}.`,
      });
      return;
    }

    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const operatorCode = `FOP-${suffix}`;
    const customerCode = `FCUST-${suffix}`;
    const opEmail =
      parsed.data.email && parsed.data.email.trim()
        ? parsed.data.email.toLowerCase().trim()
        : `${normalizedPhone.replace(/[^0-9]/g, '') || suffix.toLowerCase()}@${fleet.name
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '')
            .slice(0, 14) || 'fleet'}.primecsms.np`;

    const [custRow] = await db
      .insert(customers)
      .values({
        organizationId: fleet.organizationId,
        fleetId: fleet.id,
        customerCode,
        fullName: parsed.data.fullName.trim(),
        email: opEmail,
        phone: normalizedPhone,
        walletBalanceNpr: '0.00',
        status: 'ACTIVE',
        isDemo: false,
      })
      .returning();

    if (parsed.data.rfidTag && parsed.data.rfidTag.trim()) {
      await db
        .insert(rfidTokens)
        .values({
          organizationId: fleet.organizationId,
          customerId: custRow.id,
          idTag: parsed.data.rfidTag.toUpperCase().trim(),
          label: `${fleet.name} — ${parsed.data.fullName.trim()}`,
          status: 'ACCEPTED',
          expiryDate: '2029-12-31',
        })
        .onConflictDoNothing();
    }

    const [opRow] = await db
      .insert(fleetOperators)
      .values({
        organizationId: fleet.organizationId,
        fleetId: fleet.id,
        customerId: custRow.id,
        operatorCode,
        fullName: parsed.data.fullName.trim(),
        phone: normalizedPhone,
        email: parsed.data.email?.trim() ? parsed.data.email.toLowerCase().trim() : null,
        passwordHash: hashPassword(parsed.data.password),
        operatorRole: parsed.data.operatorRole,
        status: 'ACTIVE',
        addedByEmail: req.authUser!.email,
        authorizationNote: parsed.data.authorizationReason.trim(),
      })
      .returning();

    await db.insert(auditLogs).values({
      organizationId: fleet.organizationId,
      actorEmail: req.authUser!.email,
      action: 'FLEET_MEMBER_ADDED',
      entityType: 'FLEET_MEMBER',
      entityId: opRow.id,
      details: {
        fleetId: fleet.id,
        fleetName: fleet.name,
        operatorCode: opRow.operatorCode,
        fullName: opRow.fullName,
        phone: opRow.phone,
        operatorRole: opRow.operatorRole,
        authorizationReason: parsed.data.authorizationReason.trim(),
      },
    });

    res.status(201).json({ operator: sanitizeFleetOperator(opRow) });
  } catch (error) {
    console.error('Add fleet member failed:', error);
    res.status(500).json({ error: 'Failed to add corporate fleet member.' });
  }
});

// Authorized removal of a corporate fleet member / operator (preserves historical billing ledger)
businessRouter.post('/fleets/:id/members/:memberId/remove', requireAuth, async (req: AuthRequest, res) => {
  try {
    const fleetId = String(req.params.id || '');
    const memberId = String(req.params.memberId || '');
    if (
      !z.string().uuid().safeParse(fleetId).success ||
      !z.string().uuid().safeParse(memberId).success
    ) {
      res.status(400).json({ error: 'Invalid fleet or member ID.' });
      return;
    }

    const schema = z.object({
      authorizationReason: z.string().trim().min(4).max(240),
      authorizerPassword: z.string().optional(),
      authorizerEmailConfirm: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Authorization reason is required to remove a fleet member.' });
      return;
    }

    const authCheck = await verifyFleetMemberAuthorization(req.authUser!, parsed.data);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }

    const opRows = await db
      .select()
      .from(fleetOperators)
      .where(and(eq(fleetOperators.id, memberId), eq(fleetOperators.fleetId, fleetId)))
      .limit(1);
    if (opRows.length === 0) {
      res.status(404).json({ error: 'Corporate fleet member not found.' });
      return;
    }
    const member = opRows[0];
    const scope = resolveTenantScope(req.authUser!, member.organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    if (member.status === 'REMOVED') {
      res.status(409).json({ error: 'This fleet member has already been removed.' });
      return;
    }

    const [updated] = await db
      .update(fleetOperators)
      .set({
        status: 'REMOVED',
        removedByEmail: req.authUser!.email,
        removalReason: parsed.data.authorizationReason.trim(),
        removedAt: new Date(),
      })
      .where(eq(fleetOperators.id, member.id))
      .returning();

    // Suspend linked customer & block RFID tags while keeping historical sessions intact for billing statements
    if (member.customerId) {
      await db
        .update(customers)
        .set({ status: 'INACTIVE' })
        .where(eq(customers.id, member.customerId));
      await db
        .update(rfidTokens)
        .set({ status: 'BLOCKED' })
        .where(eq(rfidTokens.customerId, member.customerId));
    }

    await db.insert(auditLogs).values({
      organizationId: member.organizationId,
      actorEmail: req.authUser!.email,
      action: 'FLEET_MEMBER_REMOVED',
      entityType: 'FLEET_MEMBER',
      entityId: member.id,
      details: {
        fleetId: member.fleetId,
        operatorCode: member.operatorCode,
        fullName: member.fullName,
        phone: member.phone,
        removalReason: parsed.data.authorizationReason.trim(),
      },
    });

    res.json({ ok: true, operator: sanitizeFleetOperator(updated) });
  } catch (error) {
    console.error('Remove fleet member failed:', error);
    res.status(500).json({ error: 'Failed to remove corporate fleet member.' });
  }
});

// Corporate Fleet Daily / Monthly / Yearly Billing Report (Consolidated across all fleet operators)
businessRouter.get('/fleets/:id/billing-report', requireAuth, requireCpoStaff, requirePermission('view_fleets'), async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const fleetId = String(req.params.id || '');
    if (!z.string().uuid().safeParse(fleetId).success) {
      res.status(400).json({ error: 'Invalid fleet ID.' });
      return;
    }

    const periodParam =
      req.query.period === 'daily' || req.query.period === 'monthly' || req.query.period === 'yearly'
        ? req.query.period
        : 'monthly';

    const nowNst = toNstDateParts(new Date());
    const dateParam =
      typeof req.query.date === 'string' && req.query.date.trim()
        ? req.query.date.trim()
        : periodParam === 'daily'
          ? nowNst.dateKey
          : periodParam === 'monthly'
            ? nowNst.monthKey
            : nowNst.year;

    const fleetRows = await db.select().from(fleets).where(eq(fleets.id, fleetId)).limit(1);
    if (fleetRows.length === 0) {
      res.status(404).json({ error: 'Corporate fleet not found.' });
      return;
    }
    const fleet = fleetRows[0];
    const scope = resolveTenantScope(req.authUser!, fleet.organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }

    const [orgRows, opList, custList, allOrgSessions, stList, chList, cnList, payList] =
      await Promise.all([
        db.select().from(organizations).where(eq(organizations.id, fleet.organizationId)).limit(1),
        db
          .select()
          .from(fleetOperators)
          .where(eq(fleetOperators.fleetId, fleet.id))
          .orderBy(desc(fleetOperators.createdAt)),
        db.select().from(customers).where(eq(customers.organizationId, fleet.organizationId)),
        db
          .select()
          .from(chargingSessions)
          .where(eq(chargingSessions.organizationId, fleet.organizationId))
          .orderBy(desc(chargingSessions.startTime)),
        db.select().from(stations).where(eq(stations.organizationId, fleet.organizationId)),
        db.select().from(chargers).where(eq(chargers.organizationId, fleet.organizationId)),
        db.select().from(connectors).where(eq(connectors.organizationId, fleet.organizationId)),
        db.select().from(payments).where(eq(payments.organizationId, fleet.organizationId)),
      ]);

    const fleetCustomerIds = new Set<string>([
      ...custList.filter((c) => c.fleetId === fleet.id).map((c) => c.id),
      ...opList.filter((op) => op.customerId).map((op) => op.customerId!),
    ]);

    const allFleetSessions = allOrgSessions.filter(
      (s) => s.fleetId === fleet.id || (s.customerId !== null && fleetCustomerIds.has(s.customerId))
    );

    const periodSessions = allFleetSessions.filter((s) => {
      const parts = toNstDateParts(s.startTime);
      if (periodParam === 'daily') return parts.dateKey === dateParam;
      if (periodParam === 'monthly') return parts.monthKey === dateParam;
      return parts.year === dateParam;
    });

    const maps = {
      stationMap: new Map(stList.map((x) => [x.id, x])),
      chargerMap: new Map(chList.map((x) => [x.id, x])),
      connectorMap: new Map(cnList.map((x) => [x.id, x])),
      paymentBySession: new Map(payList.filter((p) => p.sessionId).map((p) => [p.sessionId!, p])),
      customerMap: new Map(custList.map((c) => [c.id, c])),
      operatorByCustomerId: new Map(opList.filter((o) => o.customerId).map((o) => [o.customerId!, o])),
    };

    const items = periodSessions.map((s) => buildBillingLineItem(s, maps));

    const summary = {
      sessionCount: items.length,
      totalEnergyKwh: Number(items.reduce((a, i) => a + i.energyKwh, 0).toFixed(3)),
      energyChargeNpr: roundMoney(items.reduce((a, i) => a + i.energyChargeNpr, 0)),
      fixedFeeNpr: roundMoney(items.reduce((a, i) => a + i.fixedFeeNpr, 0)),
      serviceFeeNpr: roundMoney(items.reduce((a, i) => a + i.serviceFeeNpr, 0)),
      discountNpr: roundMoney(items.reduce((a, i) => a + i.discountNpr, 0)),
      taxableSubtotalNpr: roundMoney(items.reduce((a, i) => a + i.taxableSubtotalNpr, 0)),
      taxAmountNpr: roundMoney(items.reduce((a, i) => a + i.taxAmountNpr, 0)),
      grandTotalNpr: roundMoney(items.reduce((a, i) => a + i.totalAmountNpr, 0)),
    };

    // Period Breakdown (Hour-wise for daily, Day-wise for monthly, Month-wise for yearly)
    const bucketMap = new Map<
      string,
      {
        label: string;
        sessions: number;
        energyKwh: number;
        taxableSubtotalNpr: number;
        taxAmountNpr: number;
        totalNpr: number;
      }
    >();

    for (const item of items) {
      const p = toNstDateParts(item.startTime);
      const bucketKey =
        periodParam === 'daily'
          ? `${p.dateKey} ${p.hourLabel}`
          : periodParam === 'monthly'
            ? p.dateKey
            : p.monthKey;
      const existing = bucketMap.get(bucketKey) || {
        label: bucketKey,
        sessions: 0,
        energyKwh: 0,
        taxableSubtotalNpr: 0,
        taxAmountNpr: 0,
        totalNpr: 0,
      };
      existing.sessions += 1;
      existing.energyKwh = Number((existing.energyKwh + item.energyKwh).toFixed(3));
      existing.taxableSubtotalNpr = roundMoney(existing.taxableSubtotalNpr + item.taxableSubtotalNpr);
      existing.taxAmountNpr = roundMoney(existing.taxAmountNpr + item.taxAmountNpr);
      existing.totalNpr = roundMoney(existing.totalNpr + item.totalAmountNpr);
      bucketMap.set(bucketKey, existing);
    }

    const periodBreakdown = Array.from(bucketMap.values()).sort((a, b) =>
      a.label.localeCompare(b.label)
    );

    // Per-operator breakdown (combines registered fleet_operators + any direct fleet drivers in period)
    const operatorBreakdownMap = new Map<
      string,
      {
        operatorCode: string;
        fullName: string;
        phone: string;
        role: string;
        status: string;
        sessions: number;
        energyKwh: number;
        taxableSubtotalNpr: number;
        taxAmountNpr: number;
        totalNpr: number;
      }
    >();

    for (const op of opList) {
      operatorBreakdownMap.set(op.customerId || op.id, {
        operatorCode: op.operatorCode,
        fullName: op.fullName,
        phone: op.phone,
        role: op.operatorRole,
        status: op.status,
        sessions: 0,
        energyKwh: 0,
        taxableSubtotalNpr: 0,
        taxAmountNpr: 0,
        totalNpr: 0,
      });
    }

    for (const item of items) {
      const key = item.customerId || `UNASSIGNED:${item.operatorPhone}`;
      const existing = operatorBreakdownMap.get(key) || {
        operatorCode: item.operatorCode,
        fullName: item.operatorName,
        phone: item.operatorPhone,
        role: item.operatorRole,
        status: 'ACTIVE',
        sessions: 0,
        energyKwh: 0,
        taxableSubtotalNpr: 0,
        taxAmountNpr: 0,
        totalNpr: 0,
      };
      existing.sessions += 1;
      existing.energyKwh = Number((existing.energyKwh + item.energyKwh).toFixed(3));
      existing.taxableSubtotalNpr = roundMoney(existing.taxableSubtotalNpr + item.taxableSubtotalNpr);
      existing.taxAmountNpr = roundMoney(existing.taxAmountNpr + item.taxAmountNpr);
      existing.totalNpr = roundMoney(existing.totalNpr + item.totalAmountNpr);
      operatorBreakdownMap.set(key, existing);
    }

    const org = orgRows[0];

    res.json({
      generatedAt: new Date().toISOString(),
      statementNumber: `FLT-${periodParam.toUpperCase()}-${dateParam.replace(/[^0-9]/g, '')}-${fleet.id
        .slice(0, 6)
        .toUpperCase()}`,
      period: periodParam,
      periodValue: dateParam,
      organization: org
        ? {
            name: org.name,
            address: org.address,
            contactEmail: org.contactEmail,
            contactPhone: org.contactPhone,
            taxId: org.taxId || 'PAN/VAT-609812345',
          }
        : {
            name: 'Prime Renewables Pvt. Ltd.',
            address: 'Kathmandu, Nepal',
            contactEmail: 'billing@primerenewables.com.np',
            contactPhone: '+977-1-5970100',
            taxId: 'PAN/VAT-609812345',
          },
      fleet: {
        id: fleet.id,
        name: fleet.name,
        companyRegistration: fleet.companyRegistration,
        contactPerson: fleet.contactPerson,
        contactEmail: fleet.contactEmail,
        contactPhone: fleet.contactPhone,
        creditLimitNpr: Number(fleet.creditLimitNpr || 0),
        activeOperatorCount: opList.filter((o) => o.status === 'ACTIVE').length,
      },
      summary,
      periodBreakdown,
      operatorBreakdown: Array.from(operatorBreakdownMap.values()),
      sessions: items,
    });
  } catch (error) {
    console.error('Fleet billing report failed:', error);
    res.status(500).json({ error: 'Failed to generate fleet billing report.' });
  }
});

// ==================== 3. TARIFFS ENGINE ====================
businessRouter.get('/tariffs', requireAuth, requireCpoStaff, requirePermission('view_financials'), async (req: AuthRequest, res) => {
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
    const list = scope.orgId
      ? await db.select().from(tariffs).where(eq(tariffs.organizationId, scope.orgId)).orderBy(desc(tariffs.createdAt))
      : await db.select().from(tariffs).orderBy(desc(tariffs.createdAt));
    res.json({ tariffs: list });
  } catch (error) {
    console.error('List tariffs failed:', error);
    res.status(500).json({ error: 'Failed to load tariffs.' });
  }
});

businessRouter.post('/tariffs', requireAuth, requireCpoStaff, requirePermission('manage_financials'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      organizationId: z.string().uuid().optional(),
      stationId: z.string().uuid().optional().nullable(),
      name: z.string().min(2).max(120),
      tariffScope: z.enum(['STANDARD', 'STATION', 'FLEET', 'CUSTOMER']).default('STANDARD'),
      pricePerKwh: z.coerce.number().positive(),
      fixedSessionFee: z.coerce.number().min(0).default(0),
      timePricePerMin: z.coerce.number().min(0).default(0),
      serviceFeePercent: z.coerce.number().min(0).max(30).default(3),
      taxPercent: z.coerce.number().min(0).max(30).default(13),
      todPeakMultiplier: z.coerce.number().min(1).max(3).default(1.15),
      todPeakStartHour: z.coerce.number().int().min(0).max(23).default(18),
      todPeakEndHour: z.coerce.number().int().min(0).max(23).default(22),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tariff fields', details: parsed.error.flatten() });
      return;
    }
    const scope = resolveTenantScope(req.authUser!, parsed.data.organizationId || null);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    const orgId = scope.orgId || parsed.data.organizationId || req.authUser!.organizationId!;

    const [created] = await db
      .insert(tariffs)
      .values({
        organizationId: orgId,
        stationId: parsed.data.stationId ?? null,
        name: parsed.data.name.trim(),
        tariffScope: parsed.data.tariffScope,
        currency: 'NPR',
        pricePerKwh: parsed.data.pricePerKwh.toFixed(2),
        fixedSessionFee: parsed.data.fixedSessionFee.toFixed(2),
        timePricePerMin: parsed.data.timePricePerMin.toFixed(2),
        serviceFeePercent: parsed.data.serviceFeePercent.toFixed(2),
        taxPercent: parsed.data.taxPercent.toFixed(2),
        todPeakMultiplier: parsed.data.todPeakMultiplier.toFixed(2),
        todPeakStartHour: parsed.data.todPeakStartHour,
        todPeakEndHour: parsed.data.todPeakEndHour,
        version: 1,
        isActive: true,
        isDemo: false,
      })
      .returning();

    res.status(201).json({ tariff: created });
  } catch (error) {
    console.error('Create tariff failed:', error);
    res.status(500).json({ error: 'Failed to create tariff.' });
  }
});

// ==================== 4. PAYMENTS & LEDGER ====================
businessRouter.get('/payments', requireAuth, requireCpoStaff, requirePermission('view_financials'), async (req: AuthRequest, res) => {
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
    const list = scope.orgId
      ? await db.select().from(payments).where(eq(payments.organizationId, scope.orgId)).orderBy(desc(payments.createdAt)).limit(100)
      : await db.select().from(payments).orderBy(desc(payments.createdAt)).limit(100);
    res.json({ payments: list });
  } catch (error) {
    console.error('List payments failed:', error);
    res.status(500).json({ error: 'Failed to load payments.' });
  }
});

businessRouter.post('/payments', requireAuth, requireCpoStaff, requirePermission('manage_financials'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      organizationId: z.string().uuid().optional(),
      sessionId: z.string().uuid().optional().nullable(),
      customerId: z.string().uuid().optional().nullable(),
      amountNpr: z.coerce.number().positive().max(1_000_000),
      paymentMethod: z.enum(['WALLET', 'SIMULATED_ESEWA', 'SIMULATED_KHALTI', 'SIMULATED_CARD', 'FLEET_INVOICE']),
      simulateOutcome: z.enum(['COMPLETED', 'PENDING', 'FAILED']).default('COMPLETED'),
      idempotencyKey: z.string().trim().min(6).max(128).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment payload', details: parsed.error.flatten() });
      return;
    }
    const scope = resolveTenantScope(req.authUser!, parsed.data.organizationId || null);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    const orgId = scope.orgId || parsed.data.organizationId || req.authUser!.organizationId!;

    const headerKey = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : '';
    const idempotencyKey = (headerKey || parsed.data.idempotencyKey || '').slice(0, 128) || null;

    if (idempotencyKey) {
      const existingIdem = await db
        .select()
        .from(payments)
        .where(and(eq(payments.organizationId, orgId), eq(payments.idempotencyKey, idempotencyKey)))
        .limit(1);
      if (existingIdem.length > 0) {
        res.status(200).json({ payment: existingIdem[0], idempotentReplay: true });
        return;
      }
    }

    // Server-side session integrity: verify session belongs to org, isn't already settled, and matches billed amount
    let verifiedAmountNpr = parsed.data.amountNpr;
    if (parsed.data.sessionId) {
      const sessRows = await db
        .select()
        .from(chargingSessions)
        .where(eq(chargingSessions.id, parsed.data.sessionId))
        .limit(1);
      if (sessRows.length === 0) {
        res.status(404).json({ error: 'Referenced charging session not found.' });
        return;
      }
      if (sessRows[0].organizationId !== orgId) {
        res.status(403).json({ error: 'Cross-tenant session payment denied.' });
        return;
      }
      const existingCompleted = await db
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.sessionId, parsed.data.sessionId), eq(payments.status, 'COMPLETED')))
        .limit(1);
      if (existingCompleted.length > 0) {
        res.status(409).json({ error: 'This charging session already has a completed payment record.' });
        return;
      }
      const serverSessionTotal = Number(sessRows[0].totalAmountNpr || 0);
      if (serverSessionTotal > 0) {
        verifiedAmountNpr = serverSessionTotal;
      }
    }

    const gatewayFee =
      parsed.data.paymentMethod === 'WALLET' || parsed.data.paymentMethod === 'FLEET_INVOICE'
        ? 0
        : Number((verifiedAmountNpr * 0.015).toFixed(2));
    const taxEstimate = Number((verifiedAmountNpr * (13 / 113)).toFixed(2));

    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(payments)
        .values({
          organizationId: orgId,
          sessionId: parsed.data.sessionId ?? null,
          customerId: parsed.data.customerId ?? null,
          invoiceNumber: `INV-PR-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
          amountNpr: verifiedAmountNpr.toFixed(2),
          gatewayFeeNpr: gatewayFee.toFixed(2),
          taxAmountNpr: taxEstimate.toFixed(2),
          paymentMethod: parsed.data.paymentMethod,
          gatewayProvider: `${parsed.data.paymentMethod} (CPO Ledger)`,
          transactionRef: `TXN-${Date.now().toString().slice(-8)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
          status: parsed.data.simulateOutcome,
          idempotencyKey,
          gatewayVerified: false,
          isDemo: false,
        })
        .returning();

      await tx.insert(auditLogs).values({
        organizationId: orgId,
        actorEmail: req.authUser!.email,
        action: 'PAYMENT_RECORDED',
        entityType: 'PAYMENT',
        entityId: row.id,
        details: {
          amountNpr: Number(row.amountNpr),
          paymentMethod: row.paymentMethod,
          status: row.status,
          sessionId: row.sessionId,
        },
      });

      return row;
    });

    res.status(201).json({ payment: created });
  } catch (error) {
    console.error('Record payment failed:', error);
    res.status(500).json({ error: 'Failed to process payment.' });
  }
});

/**
 * Server-side Payment Gateway Verification (eSewa v2 HMAC-SHA256 & Khalti Lookup API).
 * Prevents client-side amount tampering, forged payment statuses, and duplicate settlements.
 */
businessRouter.post('/payments/verify-gateway', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      provider: z.enum(['ESEWA', 'KHALTI']),
      transactionRef: z.string().trim().min(4).max(128),
      sessionId: z.string().uuid().optional().nullable(),
      amountNpr: z.coerce.number().positive().max(250_000),
      // eSewa v2 signed callback payload fields
      signedFieldNames: z.string().max(256).optional(),
      signature: z.string().max(256).optional(),
      fields: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
      // Khalti lookup identifier
      pidx: z.string().max(128).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid gateway verification payload.', details: parsed.error.flatten() });
      return;
    }

    const headerKey = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : '';
    const idempotencyKey = (headerKey || `${parsed.data.provider}:${parsed.data.transactionRef}`).slice(0, 128);

    // Duplicate transactionRef / idempotency protection
    const existing = await db
      .select()
      .from(payments)
      .where(eq(payments.transactionRef, parsed.data.transactionRef))
      .limit(1);
    if (existing.length > 0) {
      res.status(409).json({
        error: 'This gateway transaction reference has already been processed.',
        code: 'DUPLICATE_TRANSACTION_REF',
      });
      return;
    }

    const existingIdem = await db
      .select()
      .from(payments)
      .where(eq(payments.idempotencyKey, idempotencyKey))
      .limit(1);
    if (existingIdem.length > 0) {
      res.status(200).json({ payment: existingIdem[0], idempotentReplay: true });
      return;
    }

    // Resolve actor's customer profile (if CUSTOMER) or org scope
    const actor = req.authUser!;
    let customerRow: typeof customers.$inferSelect | null = null;
    if (actor.role === 'CUSTOMER') {
      const cRows = await db.select().from(customers).where(eq(customers.email, actor.email)).limit(1);
      customerRow = cRows[0] || null;
      if (!customerRow) {
        res.status(404).json({ error: 'Customer profile not found.' });
        return;
      }
    }

    // If settling a session, enforce server-calculated amount (client cannot lower billed amount!)
    let expectedAmountNpr = parsed.data.amountNpr;
    let targetOrgId = customerRow?.organizationId || actor.organizationId!;
    if (parsed.data.sessionId) {
      const sRows = await db
        .select()
        .from(chargingSessions)
        .where(eq(chargingSessions.id, parsed.data.sessionId))
        .limit(1);
      if (sRows.length === 0) {
        res.status(404).json({ error: 'Charging session not found.' });
        return;
      }
      const sess = sRows[0];
      if (actor.role === 'CUSTOMER' && sess.customerId !== customerRow?.id) {
        res.status(403).json({ error: 'You cannot settle another customer’s charging session.' });
        return;
      }
      if (actor.role !== 'CUSTOMER') {
        const scope = resolveTenantScope(actor, sess.organizationId);
        if (!scope.allowed) {
          res.status(403).json({ error: 'Tenant access denied.' });
          return;
        }
      }
      targetOrgId = sess.organizationId;
      const billedTotal = Number(sess.totalAmountNpr || 0);
      if (billedTotal > 0 && Math.abs(parsed.data.amountNpr - billedTotal) > 0.05) {
        res.status(400).json({
          error: 'Payment amount does not match server-calculated session bill.',
          code: 'AMOUNT_MISMATCH',
        });
        return;
      }
      expectedAmountNpr = billedTotal > 0 ? billedTotal : parsed.data.amountNpr;
    }

    // Cryptographic / server-to-server provider verification
    if (parsed.data.provider === 'ESEWA') {
      const secretKey = process.env.ESEWA_SECRET_KEY?.trim();
      if (!secretKey) {
        res.status(503).json({
          error: 'eSewa server verification key is not configured on the backend.',
          code: 'GATEWAY_NOT_CONFIGURED',
        });
        return;
      }
      if (!parsed.data.signature || !parsed.data.signedFieldNames || !parsed.data.fields) {
        res.status(400).json({
          error: 'Missing eSewa signed_field_names, fields, or HMAC signature.',
          code: 'MISSING_GATEWAY_SIGNATURE',
        });
        return;
      }
      const validSig = verifyEsewaHmacSignature({
        fields: parsed.data.fields,
        signedFieldNames: parsed.data.signedFieldNames,
        signature: parsed.data.signature,
        secretKey,
      });
      if (!validSig) {
        await db.insert(auditLogs).values({
          organizationId: targetOrgId,
          actorEmail: actor.email,
          action: 'PAYMENT_SIGNATURE_FAILED',
          entityType: 'PAYMENT',
          entityId: parsed.data.transactionRef,
          details: { provider: 'ESEWA', amountNpr: expectedAmountNpr },
        });
        res.status(400).json({
          error: 'Invalid eSewa cryptographic HMAC signature.',
          code: 'INVALID_GATEWAY_SIGNATURE',
        });
        return;
      }
      const signedAmount = Number(parsed.data.fields.total_amount ?? NaN);
      if (!Number.isFinite(signedAmount) || Math.abs(signedAmount - expectedAmountNpr) > 0.05) {
        res.status(400).json({
          error: 'Signed eSewa total_amount does not match expected settlement amount.',
          code: 'SIGNED_AMOUNT_MISMATCH',
        });
        return;
      }
    } else if (parsed.data.provider === 'KHALTI') {
      const khaltiKey = process.env.KHALTI_SECRET_KEY?.trim();
      if (!khaltiKey) {
        res.status(503).json({
          error: 'Khalti server verification key is not configured on the backend.',
          code: 'GATEWAY_NOT_CONFIGURED',
        });
        return;
      }
      if (!parsed.data.pidx) {
        res.status(400).json({ error: 'Khalti pidx is required for server-side lookup verification.' });
        return;
      }
      const lookupUrl =
        process.env.KHALTI_LOOKUP_URL?.trim() || 'https://khalti.com/api/v2/epayment/lookup/';
      const lookupRes = await fetch(lookupUrl, {
        method: 'POST',
        headers: {
          Authorization: `Key ${khaltiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ pidx: parsed.data.pidx }),
      });
      const lookupData = (await lookupRes.json().catch(() => ({}))) as {
        status?: string;
        total_amount?: number;
      };
      const expectedPaisa = Math.round(expectedAmountNpr * 100);
      if (!lookupRes.ok || lookupData.status !== 'Completed' || Number(lookupData.total_amount) !== expectedPaisa) {
        await db.insert(auditLogs).values({
          organizationId: targetOrgId,
          actorEmail: actor.email,
          action: 'PAYMENT_VERIFICATION_FAILED',
          entityType: 'PAYMENT',
          entityId: parsed.data.transactionRef,
          details: { provider: 'KHALTI', status: lookupData.status || 'ERROR' },
        });
        res.status(400).json({
          error: 'Khalti server-side transaction verification failed or amount mismatched.',
          code: 'KHALTI_VERIFICATION_FAILED',
        });
        return;
      }
    }

    const gatewayFee = Number((expectedAmountNpr * 0.015).toFixed(2));
    const taxEstimate = Number((expectedAmountNpr * (13 / 113)).toFixed(2));

    const settled = await db.transaction(async (tx) => {
      const [payRow] = await tx
        .insert(payments)
        .values({
          organizationId: targetOrgId,
          sessionId: parsed.data.sessionId ?? null,
          customerId: customerRow?.id ?? null,
          invoiceNumber: `INV-GW-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
          amountNpr: expectedAmountNpr.toFixed(2),
          gatewayFeeNpr: gatewayFee.toFixed(2),
          taxAmountNpr: taxEstimate.toFixed(2),
          paymentMethod: parsed.data.provider === 'ESEWA' ? 'ESEWA' : 'KHALTI',
          gatewayProvider: `${parsed.data.provider} Verified Server-Side`,
          transactionRef: parsed.data.transactionRef,
          status: 'COMPLETED',
          idempotencyKey,
          gatewayVerified: true,
          isDemo: false,
        })
        .returning();

      // If this was a wallet top-up (no sessionId) by a customer, credit wallet atomically
      if (!parsed.data.sessionId && customerRow) {
        const nextBalance = Number(customerRow.walletBalanceNpr || 0) + expectedAmountNpr;
        await tx
          .update(customers)
          .set({ walletBalanceNpr: nextBalance.toFixed(2) })
          .where(eq(customers.id, customerRow.id));
      }

      await tx.insert(auditLogs).values({
        organizationId: targetOrgId,
        actorEmail: actor.email,
        action: 'PAYMENT_GATEWAY_VERIFIED',
        entityType: 'PAYMENT',
        entityId: payRow.id,
        details: {
          provider: parsed.data.provider,
          transactionRef: parsed.data.transactionRef,
          amountNpr: expectedAmountNpr,
          sessionId: parsed.data.sessionId ?? null,
        },
      });

      return payRow;
    });

    res.status(201).json({ payment: settled, verified: true });
  } catch (error) {
    console.error('Gateway verification failed:', error);
    res.status(500).json({ error: 'Unable to verify gateway payment.' });
  }
});

businessRouter.post('/payments/:id/refund', requireAuth, requireCpoStaff, requirePermission('manage_financials'), async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid payment ID.' });
      return;
    }
    const schema = z.object({ reason: z.string().trim().min(3).max(240) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Refund reason is required.' });
      return;
    }
    const rows = await db.select().from(payments).where(eq(payments.id, req.params.id)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Payment not found.' });
      return;
    }
    const scope = resolveTenantScope(req.authUser!, rows[0].organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    if (rows[0].status === 'REFUNDED') {
      res.status(409).json({ error: 'This payment has already been refunded.' });
      return;
    }
    if (rows[0].status !== 'COMPLETED') {
      res.status(400).json({ error: `Cannot refund a payment with status ${rows[0].status}.` });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const [payRow] = await tx
        .update(payments)
        .set({
          status: 'REFUNDED',
          refundedAmountNpr: rows[0].amountNpr,
          refundReason: parsed.data.reason,
        })
        .where(eq(payments.id, rows[0].id))
        .returning();

      await tx.insert(auditLogs).values({
        organizationId: rows[0].organizationId,
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'PAYMENT_REFUNDED',
        entityType: 'PAYMENT',
        entityId: payRow.id,
        result: 'SUCCESS',
        ipAddress: req.ip || req.socket.remoteAddress || 'unknown',
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
        details: {
          invoiceNumber: payRow.invoiceNumber,
          refundedAmountNpr: Number(payRow.refundedAmountNpr),
          reason: parsed.data.reason,
        },
      });

      return payRow;
    });

    res.json({ payment: updated });
  } catch (error) {
    console.error('Refund failed:', error);
    res.status(500).json({ error: 'Failed to process refund.' });
  }
});

// Financial Ledger Reconciliation Report (detects unpaid sessions, billing mismatches, or duplicate settlements)
businessRouter.get('/reports/reconciliation', requireAuth, requireCpoStaff, requirePermission('view_financials'), async (req: AuthRequest, res) => {
  try {
    const scope = resolveTenantScope(
      req.authUser!,
      typeof req.query.organizationId === 'string' ? req.query.organizationId : null
    );
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }

    const [sessList, payList] = await Promise.all([
      scope.orgId
        ? db.select().from(chargingSessions).where(eq(chargingSessions.organizationId, scope.orgId))
        : db.select().from(chargingSessions),
      scope.orgId
        ? db.select().from(payments).where(eq(payments.organizationId, scope.orgId))
        : db.select().from(payments),
    ]);

    const payBySession = new Map<string, Array<typeof payments.$inferSelect>>();
    for (const p of payList) {
      if (!p.sessionId) continue;
      const arr = payBySession.get(p.sessionId) || [];
      arr.push(p);
      payBySession.set(p.sessionId, arr);
    }

    const discrepancies: Array<{
      sessionId: string;
      issue: string;
      sessionAmountNpr: number;
      paidAmountNpr: number;
    }> = [];

    let completedSessionsTotalNpr = 0;
    let settledPaymentsTotalNpr = 0;

    for (const s of sessList) {
      if (s.status === 'ACTIVE') continue;
      const billed = Number(s.totalAmountNpr || 0);
      completedSessionsTotalNpr += billed;
      const linked = payBySession.get(s.id) || [];
      const completedPays = linked.filter((p) => p.status === 'COMPLETED');
      const paidTotal = completedPays.reduce((a, p) => a + Number(p.amountNpr || 0), 0);
      settledPaymentsTotalNpr += paidTotal;

      if (completedPays.length > 1) {
        discrepancies.push({
          sessionId: s.id,
          issue: 'DUPLICATE_COMPLETED_PAYMENT',
          sessionAmountNpr: billed,
          paidAmountNpr: paidTotal,
        });
      } else if (billed > 0 && linked.length === 0) {
        discrepancies.push({
          sessionId: s.id,
          issue: 'MISSING_INVOICE',
          sessionAmountNpr: billed,
          paidAmountNpr: 0,
        });
      } else if (completedPays.length === 1 && Math.abs(billed - paidTotal) > 0.05) {
        discrepancies.push({
          sessionId: s.id,
          issue: 'AMOUNT_MISMATCH',
          sessionAmountNpr: billed,
          paidAmountNpr: paidTotal,
        });
      }
    }

    res.json({
      reconciledAt: new Date().toISOString(),
      completedSessionsCount: sessList.filter((s) => s.status !== 'ACTIVE').length,
      completedSessionsTotalNpr: Number(completedSessionsTotalNpr.toFixed(2)),
      settledPaymentsTotalNpr: Number(settledPaymentsTotalNpr.toFixed(2)),
      discrepancyCount: discrepancies.length,
      discrepancies: discrepancies.slice(0, 100),
    });
  } catch (error) {
    console.error('Ledger reconciliation failed:', error);
    res.status(500).json({ error: 'Failed to run financial reconciliation.' });
  }
});

// ==================== 5. FINANCIAL REPORTING & PROFITABILITY ====================
businessRouter.get('/reports/financial', requireAuth, requireCpoStaff, requirePermission('view_financials'), async (req: AuthRequest, res) => {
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

    const [stList, sessList, payList, ticketList] = await Promise.all([
      scope.orgId
        ? db.select().from(stations).where(eq(stations.organizationId, scope.orgId))
        : db.select().from(stations),
      scope.orgId
        ? db.select().from(chargingSessions).where(eq(chargingSessions.organizationId, scope.orgId))
        : db.select().from(chargingSessions),
      scope.orgId
        ? db.select().from(payments).where(eq(payments.organizationId, scope.orgId))
        : db.select().from(payments),
      scope.orgId
        ? db.select().from(maintenanceTickets).where(eq(maintenanceTickets.organizationId, scope.orgId))
        : db.select().from(maintenanceTickets),
    ]);

    const stationRateMap = new Map(stList.map((s) => [s.id, Number(s.electricityPurchaseRateNpr || 10.2)]));

    let grossRevenueNpr = 0;
    let totalTaxesNpr = 0;
    let totalEnergyKwh = 0;
    let electricityCostNpr = 0;

    for (const s of sessList) {
      const kwh = Number(s.energyDeliveredKwh || 0);
      totalEnergyKwh += kwh;
      grossRevenueNpr += Number(s.totalAmountNpr || 0);
      totalTaxesNpr += Number(s.taxAmountNpr || 0);
      electricityCostNpr += kwh * (stationRateMap.get(s.stationId) || 10.2);
    }

    const totalRefundsNpr = payList.reduce((a, p) => a + Number(p.refundedAmountNpr || 0), 0);
    const gatewayFeesNpr = payList.reduce((a, p) => a + Number(p.gatewayFeeNpr || 0), 0);
    const maintenanceCostNpr = ticketList.reduce(
      (a, t) => a + Number(t.actualCostNpr || t.estimatedCostNpr || 0),
      0
    );
    const netRevenueExTax = grossRevenueNpr - totalTaxesNpr - totalRefundsNpr;
    const grossOperatingMarginNpr = netRevenueExTax - electricityCostNpr - gatewayFeesNpr;

    const stationProfitability = stList.map((st) => {
      const stSessions = sessList.filter((s) => s.stationId === st.id);
      const energy = stSessions.reduce((a, s) => a + Number(s.energyDeliveredKwh || 0), 0);
      const rev = stSessions.reduce((a, s) => a + Number(s.totalAmountNpr || 0), 0);
      const tax = stSessions.reduce((a, s) => a + Number(s.taxAmountNpr || 0), 0);
      const elecCost = energy * Number(st.electricityPurchaseRateNpr || 10.2);
      const margin = rev - tax - elecCost;
      return {
        stationId: st.id,
        stationCode: st.stationCode,
        stationName: st.name,
        sessions: stSessions.length,
        energyKwh: Number(energy.toFixed(2)),
        grossRevenueNpr: Number(rev.toFixed(2)),
        taxNpr: Number(tax.toFixed(2)),
        electricityCostNpr: Number(elecCost.toFixed(2)),
        grossMarginNpr: Number(margin.toFixed(2)),
        marginPct: rev > 0 ? Number(((margin / rev) * 100).toFixed(1)) : 0,
      };
    });

    res.json({
      summary: {
        currency: 'NPR',
        totalEnergySoldKwh: Number(totalEnergyKwh.toFixed(2)),
        grossRevenueNpr: Number(grossRevenueNpr.toFixed(2)),
        totalTaxesNpr: Number(totalTaxesNpr.toFixed(2)),
        totalRefundsNpr: Number(totalRefundsNpr.toFixed(2)),
        gatewayFeesNpr: Number(gatewayFeesNpr.toFixed(2)),
        electricityProcurementCostNpr: Number(electricityCostNpr.toFixed(2)),
        maintenanceCostNpr: Number(maintenanceCostNpr.toFixed(2)),
        netReceiptsNpr: Number((grossRevenueNpr - totalRefundsNpr - gatewayFeesNpr).toFixed(2)),
        grossOperatingMarginNpr: Number(grossOperatingMarginNpr.toFixed(2)),
      },
      stationProfitability,
    });
  } catch (error) {
    console.error('Financial report failed:', error);
    res.status(500).json({ error: 'Failed to generate financial report.' });
  }
});

// ==================== 6. MAINTENANCE & FAULT MANAGEMENT ====================
businessRouter.get('/maintenance', requireAuth, requireCpoStaff, requirePermission('view_maintenance'), async (req: AuthRequest, res) => {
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

    const [rawFaults, rawTickets, rawStations, rawChargers] = await Promise.all([
      scope.orgId
        ? db.select().from(faults).where(eq(faults.organizationId, scope.orgId)).orderBy(desc(faults.detectedAt))
        : db.select().from(faults).orderBy(desc(faults.detectedAt)),
      scope.orgId
        ? db.select().from(maintenanceTickets).where(eq(maintenanceTickets.organizationId, scope.orgId)).orderBy(desc(maintenanceTickets.createdAt))
        : db.select().from(maintenanceTickets).orderBy(desc(maintenanceTickets.createdAt)),
      scope.orgId
        ? db.select().from(stations).where(eq(stations.organizationId, scope.orgId))
        : db.select().from(stations),
      scope.orgId
        ? db.select().from(chargers).where(eq(chargers.organizationId, scope.orgId))
        : db.select().from(chargers),
    ]);

    const faultRows = filterByAssignedStations(req.authUser!, rawFaults, (f) => f.stationId);
    const ticketRows = filterByAssignedStations(req.authUser!, rawTickets, (t) => t.stationId);
    const stRows = filterByAssignedStations(req.authUser!, rawStations, (s) => s.id);
    const chRows = filterByAssignedStations(req.authUser!, rawChargers, (c) => c.stationId);

    const stMap = new Map(stRows.map((s) => [s.id, s.name]));
    const chMap = new Map(chRows.map((c) => [c.id, c.chargerCode]));

    res.json({
      faults: faultRows.map((f) => ({
        ...f,
        stationName: stMap.get(f.stationId) || 'Unknown',
        chargerCode: chMap.get(f.chargerId) || 'Unknown',
      })),
      tickets: ticketRows.map((t) => ({
        ...t,
        stationName: stMap.get(t.stationId) || 'Unknown',
        chargerCode: chMap.get(t.chargerId) || 'Unknown',
      })),
    });
  } catch (error) {
    console.error('Load maintenance failed:', error);
    res.status(500).json({ error: 'Failed to load faults and tickets.' });
  }
});

businessRouter.post('/maintenance/tickets', requireAuth, requireCpoStaff, requirePermission('manage_maintenance'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      chargerId: z.string().uuid(),
      faultId: z.string().uuid().optional().nullable(),
      title: z.string().min(3).max(160),
      description: z.string().min(3).max(500),
      priority: z.enum(['HIGH', 'MEDIUM', 'LOW']).default('HIGH'),
      assignedTechnician: z.string().min(2).max(100),
      estimatedCostNpr: z.coerce.number().min(0).default(0),
      scheduledDate: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid ticket fields' });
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
      res.status(403).json({ error: 'Access denied for this station.' });
      return;
    }

    const [created] = await db
      .insert(maintenanceTickets)
      .values({
        organizationId: charger.organizationId,
        stationId: charger.stationId,
        chargerId: charger.id,
        faultId: parsed.data.faultId ?? null,
        ticketNumber: `MNT-${Date.now().toString().slice(-5)}`,
        title: parsed.data.title.trim(),
        description: parsed.data.description.trim(),
        priority: parsed.data.priority,
        status: 'OPEN',
        assignedTechnician: parsed.data.assignedTechnician.trim(),
        estimatedCostNpr: parsed.data.estimatedCostNpr.toFixed(2),
        scheduledDate: parsed.data.scheduledDate || new Date().toISOString().slice(0, 10),
        isDemo: false,
      })
      .returning();

    res.status(201).json({ ticket: created });
  } catch (error) {
    console.error('Create ticket failed:', error);
    res.status(500).json({ error: 'Failed to create maintenance ticket.' });
  }
});

businessRouter.patch('/maintenance/tickets/:id', requireAuth, requireCpoStaff, requirePermission('manage_maintenance'), async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid ticket ID.' });
      return;
    }
    const schema = z.object({
      status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
      actualCostNpr: z.coerce.number().min(0).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid ticket update' });
      return;
    }
    const rows = await db
      .select()
      .from(maintenanceTickets)
      .where(eq(maintenanceTickets.id, req.params.id))
      .limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    const scope = resolveTenantScope(req.authUser!, rows[0].organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    if (!canAccessStation(req.authUser!, rows[0].stationId)) {
      res.status(403).json({ error: 'Access denied for this station.' });
      return;
    }

    const [updated] = await db
      .update(maintenanceTickets)
      .set({
        status: parsed.data.status,
        ...(parsed.data.actualCostNpr !== undefined
          ? { actualCostNpr: parsed.data.actualCostNpr.toFixed(2) }
          : {}),
        ...(parsed.data.status === 'RESOLVED' || parsed.data.status === 'CLOSED'
          ? { resolvedAt: new Date() }
          : {}),
      })
      .where(eq(maintenanceTickets.id, rows[0].id))
      .returning();

    res.json({ ticket: updated });
  } catch (error) {
    console.error('Update ticket failed:', error);
    res.status(500).json({ error: 'Failed to update ticket.' });
  }
});

businessRouter.patch('/maintenance/faults/:id', requireAuth, requireCpoStaff, requirePermission('manage_maintenance'), async (req: AuthRequest, res) => {
  try {
    if (!isValidUuid(req.params.id)) {
      res.status(400).json({ error: 'Invalid fault ID.' });
      return;
    }
    const schema = z.object({ status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid fault status.' });
      return;
    }
    const rows = await db.select().from(faults).where(eq(faults.id, req.params.id)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Fault not found.' });
      return;
    }
    const scope = resolveTenantScope(req.authUser!, rows[0].organizationId);
    if (!scope.allowed) {
      res.status(403).json({ error: 'Tenant access denied.' });
      return;
    }
    if (!canAccessStation(req.authUser!, rows[0].stationId)) {
      res.status(403).json({ error: 'Access denied for this station.' });
      return;
    }
    const [updated] = await db
      .update(faults)
      .set({
        status: parsed.data.status,
        ...(parsed.data.status === 'RESOLVED' ? { resolvedAt: new Date() } : {}),
      })
      .where(eq(faults.id, rows[0].id))
      .returning();
    res.json({ fault: updated });
  } catch (error) {
    console.error('Update fault failed:', error);
    res.status(500).json({ error: 'Failed to update fault.' });
  }
});

// ==================== 7. NOTIFICATIONS & AUDIT LOGS ====================
businessRouter.get('/notifications', requireAuth, requireCpoStaff, async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const scope = resolveTenantScope(req.authUser!);
    const rows = scope.orgId
      ? await db
          .select()
          .from(notifications)
          .where(eq(notifications.organizationId, scope.orgId))
          .orderBy(desc(notifications.createdAt))
          .limit(30)
      : await db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(30);
    res.json({ notifications: rows });
  } catch (error) {
    console.error('Load notifications failed:', error);
    res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

businessRouter.post('/notifications/mark-read', requireAuth, requireCpoStaff, async (req: AuthRequest, res) => {
  try {
    const scope = resolveTenantScope(req.authUser!);
    if (scope.orgId) {
      await db.update(notifications).set({ isRead: true }).where(eq(notifications.organizationId, scope.orgId));
    } else {
      await db.update(notifications).set({ isRead: true });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Mark read failed:', error);
    res.status(500).json({ error: 'Failed to mark notifications as read.' });
  }
});

businessRouter.get('/audit-logs', requireAuth, requireCpoStaff, requirePermission('view_audit_logs'), async (req: AuthRequest, res) => {
  try {
    const scope = resolveTenantScope(req.authUser!);
    const rows = scope.orgId
      ? await db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.organizationId, scope.orgId))
          .orderBy(desc(auditLogs.createdAt))
          .limit(100)
      : await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100);
    res.json({ auditLogs: rows });
  } catch (error) {
    console.error('Audit logs failed:', error);
    res.status(500).json({ error: 'Failed to load audit logs.' });
  }
});

// ==================== 9. CUSTOMER-FACING WEB PORTAL (NO CPO ADMIN DATA) ====================
businessRouter.get('/customer-portal/stations', async (_req, res) => {
  try {
    await ensureSeedData();
    const [stRows, publicChargers, connRows, tariffRows] = await Promise.all([
      db.select().from(stations).where(eq(stations.operatingStatus, 'OPERATIONAL')),
      db.select().from(chargers).where(eq(chargers.isPublic, true)),
      db.select().from(connectors),
      db.select().from(tariffs).where(eq(tariffs.isActive, true)),
    ]);

    const publicChargerIds = new Set(publicChargers.map((ch) => ch.id));

    // Strictly return only public driver-facing fields and connectors on PUBLIC chargers
    const publicStations = stRows
      .map((s) => {
        const sConns = connRows
          .filter((c) => c.stationId === s.id && publicChargerIds.has(c.chargerId))
          .map((c) => ({
            id: c.id,
            dispenserCode: c.dispenserCode,
            connectorNumber: c.connectorNumber,
            connectorType: c.connectorType,
            maxPowerKw: Number(c.maxPowerKw),
            operationalStatus: c.operationalStatus,
            qrCode: c.qrCode,
          }));
        const t =
          tariffRows.find((tr) => tr.stationId === s.id) ||
          tariffRows.find((tr) => tr.organizationId === s.organizationId && tr.tariffScope === 'STANDARD');

        return {
          id: s.id,
          stationCode: s.stationCode,
          name: s.name,
          province: s.province,
          district: s.district,
          municipality: s.municipality,
          address: s.address,
          latitude: Number(s.latitude),
          longitude: Number(s.longitude),
          openingHours: s.openingHours,
          imageUrl: s.imageUrl,
          pricePerKwhNpr: t ? Number(t.pricePerKwh) : 19.5,
          fixedFeeNpr: t ? Number(t.fixedSessionFee) : 25,
          connectors: sConns,
        };
      })
      .filter((s) => s.connectors.length > 0);

    res.json({ stations: publicStations });
  } catch (error) {
    console.error('Customer portal stations failed:', error);
    res.status(500).json({ error: 'Failed to load public charging stations.' });
  }
});

businessRouter.get('/customer-portal/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    let custRows = await db.select().from(customers).where(eq(customers.email, user.email)).limit(1);
    if (custRows.length === 0 && user.organizationId) {
      const [created] = await db
        .insert(customers)
        .values({
          organizationId: user.organizationId,
          userId: user.id,
          customerCode: `CUST-${Date.now().toString().slice(-6)}`,
          fullName: user.name,
          email: user.email,
          phone: '+977-9800000000',
          walletBalanceNpr: '0.00',
          status: 'ACTIVE',
          isDemo: false,
        })
        .returning();
      custRows = [created];
    }

    const customer = custRows[0];
    if (!customer) {
      res.json({ customer: null, vehicles: [], sessions: [], payments: [] });
      return;
    }

    const [myVehicles, mySessions, myPayments] = await Promise.all([
      db.select().from(vehicles).where(eq(vehicles.customerId, customer.id)),
      db
        .select()
        .from(chargingSessions)
        .where(eq(chargingSessions.customerId, customer.id))
        .orderBy(desc(chargingSessions.startTime))
        .limit(25),
      db
        .select()
        .from(payments)
        .where(eq(payments.customerId, customer.id))
        .orderBy(desc(payments.createdAt))
        .limit(25),
    ]);

    res.json({
      customer,
      vehicles: myVehicles,
      sessions: mySessions,
      payments: myPayments,
    });
  } catch (error) {
    console.error('Customer profile failed:', error);
    res.status(500).json({ error: 'Failed to load customer account.' });
  }
});

businessRouter.post('/customer-portal/vehicles', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      plateNumber: z.string().min(3).max(30),
      make: z.string().min(2).max(50),
      model: z.string().min(1).max(60),
      batteryCapacityKwh: z.coerce.number().positive(),
      connectorPreference: z.enum(['CCS2', 'GBT']).default('CCS2'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid vehicle details.' });
      return;
    }

    const custRows = await db
      .select()
      .from(customers)
      .where(eq(customers.email, req.authUser!.email))
      .limit(1);
    if (custRows.length === 0) {
      res.status(404).json({ error: 'Customer profile not initialized.' });
      return;
    }
    const cust = custRows[0];

    const [created] = await db
      .insert(vehicles)
      .values({
        organizationId: cust.organizationId,
        customerId: cust.id,
        plateNumber: parsed.data.plateNumber.toUpperCase().trim(),
        make: parsed.data.make.trim(),
        model: parsed.data.model.trim(),
        batteryCapacityKwh: parsed.data.batteryCapacityKwh.toFixed(2),
        connectorPreference: parsed.data.connectorPreference,
        isDemo: false,
      })
      .returning();

    res.status(201).json({ vehicle: created });
  } catch (error) {
    console.error('Add customer vehicle failed:', error);
    res.status(500).json({ error: 'Failed to add vehicle (plate number may already exist).' });
  }
});

businessRouter.post('/customer-portal/start-by-qr', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      qrCode: z.string().min(3),
      vehicleId: z.string().uuid().optional().nullable(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid QR code is required.' });
      return;
    }

    const connRows = await db
      .select()
      .from(connectors)
      .where(eq(connectors.qrCode, parsed.data.qrCode.trim().toUpperCase()))
      .limit(1);
    if (connRows.length === 0) {
      res.status(404).json({ error: 'Connector QR code not recognized.' });
      return;
    }
    const conn = connRows[0];
    const chRows = await db.select().from(chargers).where(eq(chargers.id, conn.chargerId)).limit(1);
    if (!chRows[0] || !chRows[0].isPublic) {
      res.status(403).json({ error: 'This charger is private and cannot be initiated via public QR.' });
      return;
    }

    if (conn.operationalStatus !== 'AVAILABLE') {
      res.status(409).json({ error: `Connector is currently ${conn.operationalStatus}.` });
      return;
    }

    const custRows = await db
      .select()
      .from(customers)
      .where(eq(customers.email, req.authUser!.email))
      .limit(1);
    const customer = custRows[0];

    if (parsed.data.vehicleId) {
      const vehRows = await db
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(
          and(
            eq(vehicles.id, parsed.data.vehicleId),
            eq(vehicles.customerId, customer?.id || '00000000-0000-0000-0000-000000000000')
          )
        )
        .limit(1);
      if (vehRows.length === 0) {
        res.status(403).json({ error: 'Selected vehicle does not belong to your customer profile.' });
        return;
      }
    }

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

    const powerKw = Math.min(Number(conn.maxPowerKw), 90);
    const session = await db.transaction(async (tx) => {
      const [sess] = await tx
        .insert(chargingSessions)
        .values({
          organizationId: conn.organizationId,
          stationId: conn.stationId,
          chargerId: conn.chargerId,
          connectorId: conn.id,
          customerId: customer?.id ?? null,
          vehicleId: parsed.data.vehicleId ?? null,
          ocppTransactionId: Math.floor(600000 + Math.random() * 300000),
          idTag: `QR-${customer?.customerCode || 'DRIVER'}`,
          status: 'ACTIVE',
          startTime: new Date(),
          meterStartWh: '320000.00',
          energyDeliveredKwh: '0.620',
          peakPowerKw: powerKw.toFixed(2),
          durationSeconds: 30,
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
          currentVoltageV: '750.00',
          currentAmpA: ((powerKw * 1000) / 750).toFixed(2),
        })
        .where(eq(connectors.id, conn.id));

      return sess;
    });

    ocppGateway.broadcast({
      type: 'SESSION_STARTED',
      organizationId: conn.organizationId,
      customerId: session.customerId,
      timestamp: new Date().toISOString(),
      data: { sessionId: session.id, connectorId: conn.id },
    });

    res.status(201).json({ session });
  } catch (error) {
    console.error('QR start session failed:', error);
    res.status(500).json({ error: 'Unable to initiate charging via QR code.' });
  }
});
