import { describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import type { WebSocket } from 'ws';
import {
  type AuthRequest,
  isCpoStaff,
  requireCpoStaff,
  ROLES,
  signLocalToken,
  signRefreshToken,
  timingSafeStringEqual,
  verifyLocalToken,
  verifyRefreshToken,
} from '../auth.ts';
import {
  createRateLimiter,
  isValidUuid,
  securityHeadersMiddleware,
} from '../middleware/security.ts';
import { haversineDistanceKm } from '../routes/mobileRoutes.ts';
import { ocppGateway } from '../ocpp/gateway.ts';
import { openApiSpec } from '../openapi.ts';

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let jsonBody: unknown = null;
  const resObj: {
    headersSent: boolean;
    setHeader: (key: string, value: string) => void;
    status: (code: number) => typeof resObj;
    json: (body: unknown) => typeof resObj;
  } = {
    headersSent: false,
    setHeader(key: string, value: string) {
      headers[key] = value;
    },
    status(code: number) {
      statusCode = code;
      return resObj;
    },
    json(body: unknown) {
      jsonBody = body;
      resObj.headersSent = true;
      return resObj;
    },
  };
  const res = resObj as unknown as Response;
  return {
    res,
    getHeaders: () => headers,
    getStatus: () => statusCode,
    getJson: () => jsonBody,
  };
}

describe('Security Hardening — Token Signing, Refresh Rotation & Constant-Time Checks', () => {
  it('signs and verifies refresh tokens independently from access tokens (cross-type rejection)', () => {
    const access = signLocalToken({
      userId: '11111111-1111-4111-8111-111111111111',
      email: 'driver@prime.np',
      role: 'CUSTOMER',
    });
    const refresh = signRefreshToken({
      userId: '11111111-1111-4111-8111-111111111111',
      email: 'driver@prime.np',
    });

    expect(access.startsWith('pc.')).toBe(true);
    expect(refresh.startsWith('pc_ref.')).toBe(true);
    expect(verifyLocalToken(access)?.email).toBe('driver@prime.np');
    expect(verifyRefreshToken(refresh)?.email).toBe('driver@prime.np');

    // Cross-type token confusion must fail
    expect(verifyRefreshToken(access)).toBeNull();
    expect(verifyLocalToken(refresh)).toBeNull();

    // Signature tampering must fail
    const tampered = `${refresh.slice(0, -4)}AAAA`;
    expect(verifyRefreshToken(tampered)).toBeNull();
  });

  it('compares secrets in constant time regardless of length', () => {
    expect(timingSafeStringEqual('PrimeSuperSecret#2026', 'PrimeSuperSecret#2026')).toBe(true);
    expect(timingSafeStringEqual('PrimeSuperSecret#2026', 'PrimeSuperSecret#2025')).toBe(false);
    expect(timingSafeStringEqual('short', 'a-much-longer-secret-string')).toBe(false);
  });

  it('validates RFC-4122 UUIDs and rejects malformed or injection strings', () => {
    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isValidUuid('not-a-uuid')).toBe(false);
    expect(isValidUuid("' OR 1=1 --")).toBe(false);
    expect(isValidUuid('')).toBe(false);
    expect(isValidUuid(undefined)).toBe(false);
  });
});

describe('Security Hardening — RBAC & CPO Staff Isolation', () => {
  it('permits all 8 CPO/Platform roles and strictly blocks CUSTOMER role', () => {
    for (const role of ROLES) {
      if (role === 'CUSTOMER') {
        expect(isCpoStaff(role)).toBe(false);
      } else {
        expect(isCpoStaff(role)).toBe(true);
      }
    }
    expect(isCpoStaff('UNKNOWN_ROLE')).toBe(false);
  });

  it('requireCpoStaff middleware returns 403 for CUSTOMER and invokes next() for CPO_ADMIN', () => {
    const customerReq = {
      authUser: {
        id: 'u-1',
        uid: 'uid-1',
        email: 'driver@ev.np',
        name: 'Driver',
        role: 'CUSTOMER',
        organizationId: 'org-prime',
        status: 'ACTIVE',
        mustChangePassword: false,
      },
    } as AuthRequest;
    const mockCustomerRes = createMockRes();
    const nextDenied = vi.fn();
    requireCpoStaff(customerReq, mockCustomerRes.res, nextDenied);
    expect(nextDenied).not.toHaveBeenCalled();
    expect(mockCustomerRes.getStatus()).toBe(403);
    expect((mockCustomerRes.getJson() as { code?: string })?.code).toBe('CPO_STAFF_REQUIRED');

    const staffReq = {
      authUser: { ...customerReq.authUser!, role: 'CPO_ADMIN' },
    } as AuthRequest;
    const mockStaffRes = createMockRes();
    const nextAllowed = vi.fn();
    requireCpoStaff(staffReq, mockStaffRes.res, nextAllowed);
    expect(nextAllowed).toHaveBeenCalledTimes(1);
  });
});

describe('Security Hardening — Bounded Rate Limiter & Headers', () => {
  it('enforces maxRequests within window, returns 429 with Retry-After, and bounds memory growth', () => {
    const limiter = createRateLimiter({
      windowMs: 60_000,
      maxRequests: 3,
      message: 'Rate limit reached',
      maxBuckets: 10,
    });

    const req = { ip: '203.0.113.10', socket: { remoteAddress: '203.0.113.10' } } as AuthRequest;
    for (let i = 0; i < 3; i++) {
      const m = createMockRes();
      const next = vi.fn();
      limiter.middleware(req, m.res, next);
      expect(next).toHaveBeenCalledTimes(1);
    }

    const blocked = createMockRes();
    const nextBlocked = vi.fn();
    limiter.middleware(req, blocked.res, nextBlocked);
    expect(nextBlocked).not.toHaveBeenCalled();
    expect(blocked.getStatus()).toBe(429);
    expect(blocked.getHeaders()['Retry-After']).toBeDefined();

    // Verify hard bucket cap prevents unbounded memory leak under IP spray
    for (let ip = 1; ip <= 25; ip++) {
      limiter.check(`198.51.100.${ip}`);
    }
    expect(limiter.size()).toBeLessThanOrEqual(10);
  });

  it('sets defensive security headers without breaking iframe preview', () => {
    const m = createMockRes();
    const next = vi.fn();
    securityHeadersMiddleware({} as AuthRequest, m.res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(m.getHeaders()['X-Content-Type-Options']).toBe('nosniff');
    expect(m.getHeaders()['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(m.getHeaders()['X-Frame-Options']).toBeUndefined();
  });
});

describe('Security Hardening — Live WebSocket Customer Event Isolation', () => {
  it('prevents CUSTOMER live WebSocket subscribers from receiving CPO OCPP frames or other drivers telemetry', () => {
    const customerReceived: string[] = [];
    const staffReceived: string[] = [];

    const makeFakeWs = (sink: string[]) =>
      ({
        readyState: 1,
        send: (msg: string) => sink.push(msg),
        on: () => {},
      }) as unknown as WebSocket;

    ocppGateway.registerLiveClient(makeFakeWs(customerReceived), 'org-prime', {
      role: 'CUSTOMER',
      customerId: 'cust-A',
    });
    ocppGateway.registerLiveClient(makeFakeWs(staffReceived), 'org-prime', {
      role: 'CPO_ADMIN',
      customerId: null,
    });

    // 1. Sensitive OCPP protocol frame -> CPO staff only, MUST NOT reach CUSTOMER
    ocppGateway.broadcast({
      type: 'OCPP_MESSAGE',
      organizationId: 'org-prime',
      timestamp: '2026-12-10T10:00:00Z',
      data: { action: 'Authorize', idTag: 'SECRET-TAG' },
    });

    // 2. Another customer's active meter telemetry -> CPO staff only, MUST NOT reach cust-A
    ocppGateway.broadcast({
      type: 'METER_VALUE',
      organizationId: 'org-prime',
      customerId: 'cust-B',
      timestamp: '2026-12-10T10:00:01Z',
      data: { sessionId: 'sess-B', powerKw: 88 },
    });

    // 3. cust-A's own session telemetry -> reaches BOTH cust-A and CPO staff
    ocppGateway.broadcast({
      type: 'METER_VALUE',
      organizationId: 'org-prime',
      customerId: 'cust-A',
      timestamp: '2026-12-10T10:00:02Z',
      data: { sessionId: 'sess-A', powerKw: 62 },
    });

    // 4. Public connector status update -> reaches BOTH cust-A and CPO staff
    ocppGateway.broadcast({
      type: 'CONNECTOR_STATUS',
      organizationId: 'org-prime',
      isPublic: true,
      timestamp: '2026-12-10T10:00:03Z',
      data: { chargerCode: 'PUB-01', connectorNumber: 1, operationalStatus: 'AVAILABLE' },
    });

    // 5. Private charger connector status update -> CPO staff ONLY, MUST NOT reach CUSTOMER mobile app
    ocppGateway.broadcast({
      type: 'CONNECTOR_STATUS',
      organizationId: 'org-prime',
      isPublic: false,
      timestamp: '2026-12-10T10:00:04Z',
      data: { chargerCode: 'PRIV-99', connectorNumber: 1, operationalStatus: 'AVAILABLE' },
    });

    expect(staffReceived.length).toBe(5);
    expect(customerReceived.length).toBe(2);
    expect(
      customerReceived.every(
        (raw) => !raw.includes('SECRET-TAG') && !raw.includes('sess-B') && !raw.includes('PRIV-99')
      )
    ).toBe(true);
  });
});

describe('Mobile App Readiness — Geospatial Calculation & OpenAPI v1 Contract', () => {
  it('computes accurate Haversine distance between Kathmandu and Pokhara', () => {
    const km = haversineDistanceKm(27.7172, 85.324, 28.2096, 83.9856);
    expect(km).toBeGreaterThan(140);
    expect(km).toBeLessThan(155);
    expect(haversineDistanceKm(27.7172, 85.324, 27.7172, 85.324)).toBe(0);
  });

  it('publishes /api/v1 OpenAPI 3.0.3 contract with auth refresh and mobile driver endpoints', () => {
    expect(openApiSpec.openapi).toBe('3.0.3');
    expect(openApiSpec.servers.some((s) => s.url === '/api/v1')).toBe(true);
    expect(openApiSpec.paths).toHaveProperty('/auth/refresh');
    expect(openApiSpec.paths).toHaveProperty('/mobile/stations');
    expect(openApiSpec.paths).toHaveProperty('/mobile/chargers/qr/{qrCode}');
    expect(openApiSpec.paths).toHaveProperty('/mobile/sessions/start');
    expect(openApiSpec.paths).toHaveProperty('/mobile/sessions/{id}/stop');
    expect(openApiSpec.paths).toHaveProperty('/mobile/wallet/transactions');
  });
});
