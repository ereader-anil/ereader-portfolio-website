import { describe, expect, it } from 'vitest';
import { calculateSessionBill } from '../billing.ts';
import {
  canAccessStation,
  canManageFinance,
  canManageMaintenance,
  canManageOperations,
  getEffectivePermissions,
  hashPassword,
  hasPermission,
  isPlatformRole,
  resolveTenantScope,
  signLocalToken,
  verifyLocalToken,
  verifyPassword,
  type AuthUser,
} from '../auth.ts';
import { OCPP_CAPABILITY_MATRIX } from '../ocpp/types.ts';

describe('PRIME CHARGE — NPR Billing & Tariff Engine', () => {
  const dcFastTariff = {
    name: 'Nepal Highway DC Fast Standard',
    version: 2,
    pricePerKwh: 22.0,
    fixedSessionFee: 50.0,
    timePricePerMin: 0,
    serviceFeePercent: 5,
    taxPercent: 13,
    currency: 'NPR',
    todPeakMultiplier: 1.25,
    todPeakStartHour: 17,
    todPeakEndHour: 22,
  };

  it('computes off-peak NPR bill with energy, fixed fee, service fee, 13% VAT, and immutable snapshot', () => {
    // 06:15 UTC = 12:00 NST (off-peak)
    const bill = calculateSessionBill({
      energyDeliveredKwh: 30,
      durationSeconds: 2400,
      tariff: dcFastTariff,
      startTimeUtc: new Date('2026-05-10T06:15:00Z'),
    });

    expect(bill.effectivePricePerKwh).toBe(22);
    expect(bill.energyChargeNpr).toBe(660);
    expect(bill.fixedFeeNpr).toBe(50);
    // baseSubtotal = 710, 5% serviceFee = 35.5, taxable = 745.5, 13% VAT = 96.92, total = 842.42
    expect(bill.serviceFeeNpr).toBe(35.5);
    expect(bill.taxAmountNpr).toBe(96.92);
    expect(bill.totalAmountNpr).toBe(842.42);
    expect(bill.tariffSnapshot.currency).toBe('NPR');
    expect(bill.tariffSnapshot.version).toBe(2);
    expect(bill.tariffSnapshot.pricePerKwh).toBe(22);
  });

  it('applies Nepal Standard Time (UTC+5:45) evening peak ToD multiplier correctly', () => {
    // 13:15 UTC = 19:00 NST (inside 17:00-22:00 peak window)
    const peakBill = calculateSessionBill({
      energyDeliveredKwh: 20,
      durationSeconds: 1800,
      tariff: dcFastTariff,
      startTimeUtc: new Date('2026-05-10T13:15:00Z'),
    });

    expect(peakBill.effectivePricePerKwh).toBe(27.5);
    expect(peakBill.energyChargeNpr).toBe(550);
    expect(peakBill.tariffSnapshot.pricePerKwh).toBe(27.5);
  });

  it('applies discounts safely and never produces a negative bill', () => {
    const bill = calculateSessionBill({
      energyDeliveredKwh: 1,
      durationSeconds: 300,
      tariff: dcFastTariff,
      discountNpr: 5000,
    });

    expect(bill.taxAmountNpr).toBe(0);
    expect(bill.totalAmountNpr).toBe(0);
  });
});

function makeTestUser(
  overrides: Partial<AuthUser> & Pick<AuthUser, 'id' | 'email' | 'name' | 'role'>
): AuthUser {
  const customPermissions = overrides.customPermissions ?? [];
  return {
    uid: `uid-${overrides.id}`,
    organizationId: 'org-prime',
    assignedStationIds: [],
    customPermissions,
    permissions: getEffectivePermissions(overrides.role, customPermissions),
    approvalStatus: 'APPROVED',
    status: 'ACTIVE',
    mustChangePassword: false,
    ...overrides,
  };
}

describe('PRIME CHARGE — Strict RBAC Permissions & Station Scoping', () => {
  const superAdminUser = makeTestUser({
    id: 'u-sa',
    email: 'anil.prenew@gmail.com',
    name: 'Super Admin',
    role: 'PLATFORM_SUPER_ADMIN',
  });

  const financeUser = makeTestUser({
    id: 'u-fin',
    email: 'finance@prime.np',
    name: 'Finance Manager',
    role: 'FINANCE_MANAGER',
  });

  const stationManagerUser = makeTestUser({
    id: 'u-sm',
    email: 'sm@prime.np',
    name: 'Station Manager',
    role: 'STATION_MANAGER',
    assignedStationIds: ['st-1', 'st-2'],
  });

  const operatorUser = makeTestUser({
    id: 'u-op',
    email: 'op@prime.np',
    name: 'Operator',
    role: 'OPERATIONS_OPERATOR',
    assignedStationIds: ['st-1'],
  });

  it('grants Finance Manager financial access while strictly blocking charger control and user management', () => {
    expect(hasPermission(financeUser, 'view_financials')).toBe(true);
    expect(hasPermission(financeUser, 'manage_financials')).toBe(true);
    expect(hasPermission(financeUser, 'view_fleets')).toBe(true);
    expect(hasPermission(financeUser, 'manage_chargers')).toBe(false);
    expect(hasPermission(financeUser, 'send_remote_commands')).toBe(false);
    expect(hasPermission(financeUser, 'manage_users')).toBe(false);
    expect(hasPermission(financeUser, 'view_login_activity')).toBe(false);
    expect(hasPermission(financeUser, 'approve_registrations')).toBe(false);
  });

  it('restricts Station Manager and Operator to assigned stations only while Super Admin accesses all', () => {
    expect(canAccessStation(superAdminUser, 'st-any')).toBe(true);
    expect(canAccessStation(stationManagerUser, 'st-1')).toBe(true);
    expect(canAccessStation(stationManagerUser, 'st-2')).toBe(true);
    expect(canAccessStation(stationManagerUser, 'st-99')).toBe(false);

    expect(canAccessStation(operatorUser, 'st-1')).toBe(true);
    expect(canAccessStation(operatorUser, 'st-2')).toBe(false);
    expect(hasPermission(operatorUser, 'view_financials')).toBe(false);
    expect(hasPermission(operatorUser, 'send_remote_commands')).toBe(true);
  });

  it('prevents non-Super-Admin roles from acquiring Super-Admin-only permissions via customPermissions', () => {
    const perms = getEffectivePermissions(financeUser.role, [
      'approve_registrations',
      'approve_password_recovery',
      'manage_system_config',
      'view_chargers',
    ]);
    expect(perms).toContain('view_chargers');
    expect(perms).not.toContain('approve_registrations');
    expect(perms).not.toContain('approve_password_recovery');
    expect(perms).not.toContain('manage_system_config');
  });
});

describe('PRIME CHARGE — Authentication, RBAC & Multi-Tenant Isolation', () => {
  const superAdmin = makeTestUser({
    id: 'u-super',
    uid: 'uid-super',
    email: 'anil.prenew@gmail.com',
    name: 'Anil Super Admin',
    role: 'PLATFORM_SUPER_ADMIN',
    organizationId: 'org-prime',
  });

  const cpoAdminA = makeTestUser({
    id: 'u-cpo-a',
    uid: 'uid-cpo-a',
    email: 'ops@cpo-a.np',
    name: 'CPO A Admin',
    role: 'CPO_ADMIN',
    organizationId: 'org-cpo-a',
  });

  const customer = makeTestUser({
    id: 'u-cust',
    uid: 'uid-cust',
    email: 'driver@ev.np',
    name: 'EV Driver',
    role: 'CUSTOMER',
    organizationId: 'org-prime',
  });

  it('hashes and verifies passwords with per-user scrypt salt', () => {
    const hashA = hashPassword('PrimeCharge#2026!');
    const hashB = hashPassword('PrimeCharge#2026!');

    expect(hashA).toMatch(/^scrypt:/);
    expect(hashA).not.toBe(hashB);
    expect(verifyPassword('PrimeCharge#2026!', hashA)).toBe(true);
    expect(verifyPassword('WrongPassword', hashA)).toBe(false);
    expect(verifyPassword('PrimeCharge#2026!', null)).toBe(false);
  });

  it('signs and verifies HMAC local session tokens and rejects tampered tokens', () => {
    const token = signLocalToken({
      userId: superAdmin.id,
      email: superAdmin.email,
      role: superAdmin.role,
    });

    const decoded = verifyLocalToken(token);
    expect(decoded?.userId).toBe(superAdmin.id);
    expect(decoded?.role).toBe('PLATFORM_SUPER_ADMIN');

    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(verifyLocalToken(tampered)).toBeNull();
  });

  it('enforces strict multi-tenant isolation for non-platform CPO roles', () => {
    // Platform admin can query all organizations or scope to a specific CPO
    expect(resolveTenantScope(superAdmin, null)).toEqual({ allowed: true, orgId: null });
    expect(resolveTenantScope(superAdmin, 'org-cpo-a')).toEqual({ allowed: true, orgId: 'org-cpo-a' });

    // CPO Admin A can access their own organization
    expect(resolveTenantScope(cpoAdminA, null)).toEqual({ allowed: true, orgId: 'org-cpo-a' });
    expect(resolveTenantScope(cpoAdminA, 'org-cpo-a')).toEqual({ allowed: true, orgId: 'org-cpo-a' });

    // CPO Admin A is strictly BLOCKED from querying CPO B or Prime Renewables
    expect(resolveTenantScope(cpoAdminA, 'org-prime').allowed).toBe(false);
    expect(resolveTenantScope(cpoAdminA, 'org-cpo-b').allowed).toBe(false);
  });

  it('enforces role-based permissions accurately across platform, operations, finance, and customer roles', () => {
    expect(isPlatformRole(superAdmin.role)).toBe(true);
    expect(isPlatformRole(cpoAdminA.role)).toBe(false);
    expect(canManageOperations(cpoAdminA.role)).toBe(true);
    expect(canManageOperations(customer.role)).toBe(false);
    expect(canManageFinance('FINANCE_MANAGER')).toBe(true);
    expect(canManageFinance('OPERATIONS_OPERATOR')).toBe(false);
    expect(canManageMaintenance('MAINTENANCE_TECHNICIAN')).toBe(true);
    expect(canManageMaintenance('CUSTOMER')).toBe(false);
  });
});

describe('PRIME CHARGE — OCPP 1.6J & 2.0.1 Capability Coverage', () => {
  it('declares core OCPP 1.6J and OCPP 2.0.1 operations for dual-protocol CSMS compliance', () => {
    const actions16 = OCPP_CAPABILITY_MATRIX.protocol16J.map((m) => m.action);
    const actions201 = OCPP_CAPABILITY_MATRIX.protocol201.map((m) => m.action);

    expect(actions16).toContain('BootNotification');
    expect(actions16).toContain('StartTransaction');
    expect(actions16).toContain('StopTransaction');
    expect(actions16).toContain('MeterValues');
    expect(actions16).toContain('RemoteStartTransaction');
    expect(actions16).toContain('SetChargingProfile');

    expect(actions201).toContain('BootNotification');
    expect(actions201).toContain('TransactionEvent');
    expect(actions201).toContain('RequestStartTransaction');
    expect(actions201).toContain('RequestStopTransaction');
    expect(actions201).toContain('SetChargingProfile');
  });
});
