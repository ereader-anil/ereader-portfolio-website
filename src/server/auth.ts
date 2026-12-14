import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { auditLogs, organizations, revokedTokens, users } from '../db/schema.ts';
import { ensureSeedData } from '../db/seed.ts';

/**
 * @fileoverview Authentication, Password Hashing, Signed Session Tokens, and Strict RBAC for PRIME CHARGE CSMS.
 *
 * Authentication supports two interoperable credential modes:
 * 1. Local server-signed HMAC-SHA256 bearer tokens (`pc.<payload>.<sig>`, 12h TTL) paired with
 *    long-lived refresh tokens (`pc_ref.<payload>.<sig>`, 30d TTL) for CPO staff, Docker deployments,
 *    and mobile EV driver clients.
 * 2. Firebase Authentication ID tokens verified via `firebase-admin` (Google Sign-In / SSO).
 *
 * Password hashing uses Node.js `crypto.scryptSync` with per-user 16-byte random salts and
 * constant-time `crypto.timingSafeEqual` verification.
 */

export const ROLES = [
  'PLATFORM_SUPER_ADMIN',
  'PLATFORM_SUPPORT_ADMIN',
  'CPO_ADMIN',
  'STATION_MANAGER',
  'OPERATIONS_OPERATOR',
  'FINANCE_MANAGER',
  'MAINTENANCE_TECHNICIAN',
  'FLEET_MANAGER',
  'CUSTOMER',
] as const;

export type UserRole = (typeof ROLES)[number];

export const ALL_PERMISSIONS = [
  'view_dashboard',
  'view_stations',
  'manage_stations',
  'view_chargers',
  'manage_chargers',
  'send_remote_commands',
  'view_ocpp_logs',
  'view_sessions',
  'manage_sessions',
  'view_customers',
  'manage_customers',
  'view_fleets',
  'manage_fleets',
  'view_financials',
  'manage_financials',
  'view_maintenance',
  'manage_maintenance',
  'view_login_activity',
  'view_audit_logs',
  'manage_users',
  'approve_registrations',
  'approve_password_recovery',
  'manage_system_config',
] as const;

export type Permission = (typeof ALL_PERMISSIONS)[number];

/** Permissions restricted strictly to Super Administrator to prevent privilege escalation. */
export const SUPER_ADMIN_ONLY_PERMISSIONS: readonly Permission[] = [
  'approve_registrations',
  'approve_password_recovery',
  'manage_system_config',
];

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  PLATFORM_SUPER_ADMIN: [...ALL_PERMISSIONS],
  PLATFORM_SUPPORT_ADMIN: [
    'view_dashboard',
    'view_stations',
    'view_chargers',
    'view_ocpp_logs',
    'view_sessions',
    'view_customers',
    'view_fleets',
    'view_maintenance',
    'manage_maintenance',
    'view_login_activity',
    'view_audit_logs',
  ],
  CPO_ADMIN: [
    'view_dashboard',
    'view_stations',
    'manage_stations',
    'view_chargers',
    'manage_chargers',
    'send_remote_commands',
    'view_ocpp_logs',
    'view_sessions',
    'manage_sessions',
    'view_customers',
    'manage_customers',
    'view_fleets',
    'manage_fleets',
    'view_financials',
    'manage_financials',
    'view_maintenance',
    'manage_maintenance',
    'view_login_activity',
    'view_audit_logs',
    'manage_users',
  ],
  STATION_MANAGER: [
    'view_dashboard',
    'view_stations',
    'manage_stations',
    'view_chargers',
    'manage_chargers',
    'send_remote_commands',
    'view_ocpp_logs',
    'view_sessions',
    'manage_sessions',
    'view_customers',
    'view_maintenance',
    'manage_maintenance',
  ],
  OPERATIONS_OPERATOR: [
    'view_dashboard',
    'view_stations',
    'view_chargers',
    'send_remote_commands',
    'view_ocpp_logs',
    'view_sessions',
    'manage_sessions',
    'view_customers',
    'view_maintenance',
  ],
  FINANCE_MANAGER: [
    'view_dashboard',
    'view_sessions',
    'view_customers',
    'manage_customers',
    'view_fleets',
    'manage_fleets',
    'view_financials',
    'manage_financials',
  ],
  MAINTENANCE_TECHNICIAN: [
    'view_dashboard',
    'view_stations',
    'view_chargers',
    'view_ocpp_logs',
    'view_maintenance',
    'manage_maintenance',
  ],
  FLEET_MANAGER: [
    'view_dashboard',
    'view_sessions',
    'view_customers',
    'view_fleets',
    'manage_fleets',
  ],
  CUSTOMER: [],
};

export interface AuthUser {
  id: string;
  uid: string;
  email: string;
  name: string;
  role: UserRole;
  organizationId: string | null;
  assignedStationIds: string[];
  customPermissions: Permission[];
  permissions: Permission[];
  approvalStatus: string;
  status: string;
  mustChangePassword: boolean;
  hasLocalPassword?: boolean;
  mfaEnabled?: boolean;
  tokenVersion?: number;
}

export interface AuthRequest extends Request {
  authUser?: AuthUser;
  authTokenJti?: string;
  authTokenExp?: number;
}

/** Access token lifetime in seconds (12 hours). */
export const ACCESS_TOKEN_TTL_SECONDS = 12 * 60 * 60;

/** Refresh token lifetime in seconds (30 days) for persistent mobile app sessions. */
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

const TOKEN_SECRET = process.env.AUTH_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');
const DATA_ENCRYPTION_KEY = crypto
  .createHash('sha256')
  .update(process.env.DATA_ENCRYPTION_KEY || `${TOKEN_SECRET}:data-enc-v1`, 'utf8')
  .digest();
const INITIAL_SUPER_ADMIN_EMAIL = 'anil.prenew@gmail.com';

if (process.env.NODE_ENV === 'production' && !process.env.AUTH_TOKEN_SECRET) {
  console.warn(
    '[SECURITY WARNING] AUTH_TOKEN_SECRET is not set in production; using an ephemeral process secret. Configure a 64-char AUTH_TOKEN_SECRET in your environment.'
  );
}

/**
 * Constant-time string comparison using SHA-256 digests so comparison timing
 * does not reveal either secret content or secret length.
 */
export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/** Computes effective permissions from base role plus any explicitly assigned valid custom permissions. */
export function getEffectivePermissions(
  role: string,
  customPermissions?: string[] | null
): Permission[] {
  const base = ROLE_PERMISSIONS[role as UserRole] ?? [];
  const merged = new Set<Permission>(base);
  const validSet = new Set<string>(ALL_PERMISSIONS);
  if (Array.isArray(customPermissions)) {
    for (const p of customPermissions) {
      if (validSet.has(p)) {
        // Guard against privilege escalation on non-Super-Admin accounts
        if (
          role !== 'PLATFORM_SUPER_ADMIN' &&
          (SUPER_ADMIN_ONLY_PERMISSIONS as readonly string[]).includes(p)
        ) {
          continue;
        }
        merged.add(p as Permission);
      }
    }
  }
  return Array.from(merged);
}

/** Returns true if the authenticated user holds the specified granular permission. */
export function hasPermission(user: AuthUser | undefined, permission: Permission): boolean {
  if (!user) return false;
  if (user.role === 'PLATFORM_SUPER_ADMIN') return true;
  return user.permissions.includes(permission);
}

/** Express middleware enforcing a required RBAC permission and logging denied attempts. */
export function requirePermission(permission: Permission) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!hasPermission(req.authUser, permission)) {
      const actor = req.authUser;
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const userAgent = String(req.headers['user-agent'] || '').slice(0, 240);
      void db
        .insert(auditLogs)
        .values({
          organizationId: actor.organizationId,
          actorUserId: actor.id,
          actorEmail: actor.email,
          action: 'ACCESS_DENIED',
          entityType: 'RBAC',
          entityId: permission,
          result: 'DENIED',
          ipAddress: clientIp,
          userAgent,
          details: {
            role: actor.role,
            requiredPermission: permission,
            method: req.method,
            path: req.originalUrl,
          },
        })
        .catch(() => {
          // ignore audit failure
        });
      res.status(403).json({
        error: `Access denied. Your role (${actor.role.replace(/_/g, ' ')}) does not have permission for this action.`,
        code: 'FORBIDDEN_PERMISSION',
        requiredPermission: permission,
      });
      return;
    }
    next();
  };
}

/** Returns a Set of assigned station IDs when station-level restriction is active, or null for unrestricted org access. */
export function getAssignedStationSet(user: AuthUser): Set<string> | null {
  if (isPlatformRole(user.role)) return null;
  if (Array.isArray(user.assignedStationIds) && user.assignedStationIds.length > 0) {
    return new Set(user.assignedStationIds);
  }
  return null;
}

/** Returns true if the user is authorized to access a specific station ID. */
export function canAccessStation(user: AuthUser, stationId: string): boolean {
  const assigned = getAssignedStationSet(user);
  if (!assigned) return true;
  return assigned.has(stationId);
}

/** Filters an array of station-scoped records according to the user's assigned stations. */
export function filterByAssignedStations<T>(
  user: AuthUser,
  rows: T[],
  getStationId: (row: T) => string | null | undefined
): T[] {
  const assigned = getAssignedStationSet(user);
  if (!assigned) return rows;
  return rows.filter((row) => {
    const sid = getStationId(row);
    return Boolean(sid && assigned.has(sid));
  });
}

/** Returns true if the role is a platform-wide super/support administrator. */
export function isPlatformRole(role: string): boolean {
  return role === 'PLATFORM_SUPER_ADMIN' || role === 'PLATFORM_SUPPORT_ADMIN';
}

/**
 * Returns true for any CPO or Platform staff role (i.e., any active role other than EV `CUSTOMER`).
 * Used to strictly isolate CPO administrative, operational, financial, and OCPP endpoints from EV drivers.
 */
export function isCpoStaff(role: string): boolean {
  return role !== 'CUSTOMER' && (ROLES as readonly string[]).includes(role);
}

/** Express middleware that restricts a route to CPO / Platform staff roles (blocks `CUSTOMER` role). */
export function requireCpoStaff(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!isCpoStaff(req.authUser.role)) {
    res.status(403).json({
      error: 'Access denied. This endpoint is restricted to authorized CSMS staff.',
      code: 'CPO_STAFF_REQUIRED',
    });
    return;
  }
  next();
}

export function canManageOperations(role: string): boolean {
  return [
    'PLATFORM_SUPER_ADMIN',
    'CPO_ADMIN',
    'STATION_MANAGER',
    'OPERATIONS_OPERATOR',
  ].includes(role);
}

export function canManageStationsOrChargers(role: string): boolean {
  return ['PLATFORM_SUPER_ADMIN', 'CPO_ADMIN', 'STATION_MANAGER'].includes(role);
}

export function canManageFinance(role: string): boolean {
  return ['PLATFORM_SUPER_ADMIN', 'CPO_ADMIN', 'FINANCE_MANAGER'].includes(role);
}

export function canManageMaintenance(role: string): boolean {
  return [
    'PLATFORM_SUPER_ADMIN',
    'PLATFORM_SUPPORT_ADMIN',
    'CPO_ADMIN',
    'STATION_MANAGER',
    'MAINTENANCE_TECHNICIAN',
  ].includes(role);
}

export function canManageFleetMembers(role: string): boolean {
  return [
    'PLATFORM_SUPER_ADMIN',
    'CPO_ADMIN',
    'FINANCE_MANAGER',
    'FLEET_MANAGER',
  ].includes(role);
}

/**
 * Validates baseline password strength for new accounts and password changes.
 * Requires >= 8 characters containing at least one letter and one digit.
 */
export function validatePasswordStrength(password: string): { valid: boolean; reason?: string } {
  if (typeof password !== 'string' || password.length < 8) {
    return { valid: false, reason: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { valid: false, reason: 'Password must not exceed 128 characters.' };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return {
      valid: false,
      reason: 'Password must include at least one letter and one number.',
    };
  }
  return { valid: true };
}

/**
 * Encrypts sensitive string values (such as TOTP MFA seeds) at rest using AES-256-GCM.
 * Format: `enc:v1:<ivHex>:<authTagHex>:<cipherHex>`.
 */
export function encryptSensitiveField(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DATA_ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/** Decrypts an AES-256-GCM field encrypted with `encryptSensitiveField`. */
export function decryptSensitiveField(encoded: string | null | undefined): string | null {
  if (!encoded || !encoded.startsWith('enc:v1:')) return null;
  const parts = encoded.split(':');
  if (parts.length !== 5) return null;
  try {
    const [, , ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      DATA_ENCRYPTION_KEY,
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

// ==================== RFC-6238 TOTP Multi-Factor Authentication ====================
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str: string): Buffer {
  const cleaned = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Generates a 160-bit Base32 TOTP secret compatible with Google Authenticator / Authy. */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/** Computes a 6-digit RFC-6238 TOTP code for a given Base32 secret and timestamp. */
export function generateTotpCode(
  secretBase32: string,
  timestampMs = Date.now(),
  stepSeconds = 30,
  digits = 6
): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** Verifies a 6-digit TOTP code across `[-windowSteps, +windowSteps]` time steps in constant time. */
export function verifyTotpCode(
  secretBase32: string,
  code: string,
  windowSteps = 1,
  timestampMs = Date.now()
): boolean {
  const normalized = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  for (let offset = -windowSteps; offset <= windowSteps; offset += 1) {
    const candidate = generateTotpCode(secretBase32, timestampMs + offset * 30_000);
    if (timingSafeStringEqual(normalized, candidate)) {
      return true;
    }
  }
  return false;
}

/** Builds an `otpauth://totp/...` URI for QR code enrollment in authenticator apps. */
export function buildTotpOtpAuthUri(
  email: string,
  secretBase32: string,
  issuer = 'PRIME CHARGE CSMS'
): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const encIssuer = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encIssuer}&algorithm=SHA1&digits=6&period=30`;
}

/** Hashes a plaintext password with a 128-bit random salt using scrypt (64-byte derived key). */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

/** Verifies a plaintext password against a stored `scrypt:<salt>:<hex>` hash in constant time. */
export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt:')) return false;
  const [, salt, originalHex] = storedHash.split(':');
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

/** Signs a 12-hour HMAC-SHA256 bearer access token (`pc.<base64url>.<sig>`) with unique `jti` & `tv`. */
export function signLocalToken(payload: {
  userId: string;
  email: string;
  role: string;
  tokenVersion?: number;
}): string {
  const exp = Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000;
  const jti = crypto.randomBytes(12).toString('hex');
  const tv = payload.tokenVersion ?? 1;
  const body = Buffer.from(
    JSON.stringify({
      userId: payload.userId,
      email: payload.email,
      role: payload.role,
      tv,
      jti,
      typ: 'access',
      exp,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  return `pc.${body}.${sig}`;
}

/** Verifies an HMAC-SHA256 bearer access token (`pc.*`) and checks expiration. */
export function verifyLocalToken(token: string): {
  userId: string;
  email: string;
  role: string;
  jti?: string;
  tv?: number;
  exp: number;
} | null {
  if (!token.startsWith('pc.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, body, sig] = parts;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (parsed.typ && parsed.typ !== 'access') return null;
    return {
      userId: parsed.userId,
      email: parsed.email,
      role: parsed.role,
      jti: typeof parsed.jti === 'string' ? parsed.jti : undefined,
      tv: typeof parsed.tv === 'number' ? parsed.tv : 1,
      exp: Number(parsed.exp),
    };
  } catch {
    return null;
  }
}

/**
 * Signs a 30-day HMAC-SHA256 refresh token (`pc_ref.<base64url>.<sig>`) intended for
 * mobile application token rotation via `POST /api/v1/auth/refresh`.
 */
export function signRefreshToken(payload: {
  userId: string;
  email: string;
  tokenVersion?: number;
}): string {
  const exp = Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000;
  const jti = crypto.randomBytes(12).toString('hex');
  const tv = payload.tokenVersion ?? 1;
  const body = Buffer.from(
    JSON.stringify({
      userId: payload.userId,
      email: payload.email,
      tv,
      typ: 'refresh',
      jti,
      exp,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', `${TOKEN_SECRET}:refresh`)
    .update(body)
    .digest('base64url');
  return `pc_ref.${body}.${sig}`;
}

/** Verifies a refresh token (`pc_ref.*`) in constant time and checks expiration. */
export function verifyRefreshToken(token: string): {
  userId: string;
  email: string;
  jti?: string;
  tv?: number;
  exp: number;
} | null {
  if (!token.startsWith('pc_ref.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', `${TOKEN_SECRET}:refresh`)
    .update(body)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (parsed.typ !== 'refresh' || !parsed.exp || Date.now() > parsed.exp) return null;
    if (typeof parsed.userId !== 'string' || typeof parsed.email !== 'string') return null;
    return {
      userId: parsed.userId,
      email: parsed.email,
      jti: typeof parsed.jti === 'string' ? parsed.jti : undefined,
      tv: typeof parsed.tv === 'number' ? parsed.tv : 1,
      exp: Number(parsed.exp),
    };
  } catch {
    return null;
  }
}

/** Persists a revoked token JTI in PostgreSQL for logout and refresh-token reuse detection. */
export async function revokeTokenJti(params: {
  jti: string;
  userId?: string | null;
  tokenType: 'ACCESS' | 'REFRESH';
  reason: 'LOGOUT' | 'ROTATED' | 'REUSE_DETECTED' | 'ADMIN_REVOKE';
  expiresAt: Date;
}): Promise<void> {
  await db
    .insert(revokedTokens)
    .values({
      jti: params.jti,
      userId: params.userId ?? null,
      tokenType: params.tokenType,
      reason: params.reason,
      expiresAt: params.expiresAt,
    })
    .onConflictDoNothing({ target: revokedTokens.jti });
}

/** Returns true if a token JTI has been explicitly revoked or rotated. */
export async function isTokenJtiRevoked(jti: string | undefined): Promise<boolean> {
  if (!jti) return false;
  const rows = await db
    .select({ id: revokedTokens.id })
    .from(revokedTokens)
    .where(eq(revokedTokens.jti, jti))
    .limit(1);
  return rows.length > 0;
}

export async function getDefaultPrimeOrgId(): Promise<string | null> {
  await ensureSeedData();
  const rows = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.code, 'PRIME-RENEW'))
    .limit(1);
  return rows[0]?.id ?? null;
}

export async function upsertFirebaseUser(params: {
  uid: string;
  email: string;
  name?: string;
}): Promise<AuthUser> {
  await ensureSeedData();
  const normalizedEmail = params.email.toLowerCase().trim();

  // Check if a user with this email was already provisioned (e.g. invited CPO admin)
  const byEmail = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);

  if (byEmail.length > 0) {
    const [updated] = await db
      .update(users)
      .set({
        uid: params.uid,
        name: params.name || byEmail[0].name,
        lastLoginAt: new Date(),
      })
      .where(eq(users.id, byEmail[0].id))
      .returning();
    return mapUser(updated);
  }

  // Determine initial role: Platform Super Admin for owner email or first user ever
  const existingAdmins = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'PLATFORM_SUPER_ADMIN'))
    .limit(1);

  const shouldBeSuperAdmin =
    normalizedEmail === INITIAL_SUPER_ADMIN_EMAIL || existingAdmins.length === 0;
  const defaultOrgId = await getDefaultPrimeOrgId();

  const [inserted] = await db
    .insert(users)
    .values({
      uid: params.uid,
      email: normalizedEmail,
      name: params.name || normalizedEmail.split('@')[0],
      role: shouldBeSuperAdmin ? 'PLATFORM_SUPER_ADMIN' : 'CUSTOMER',
      organizationId: defaultOrgId,
      status: 'ACTIVE',
      lastLoginAt: new Date(),
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email: normalizedEmail,
        lastLoginAt: new Date(),
      },
    })
    .returning();

  return mapUser(inserted);
}

export function mapUser(row: typeof users.$inferSelect): AuthUser {
  const assignedStationIds = Array.isArray(row.assignedStationIds)
    ? row.assignedStationIds.filter((s): s is string => typeof s === 'string')
    : [];
  const rawCustom = Array.isArray(row.customPermissions)
    ? row.customPermissions.filter((p): p is string => typeof p === 'string')
    : [];
  const permissions = getEffectivePermissions(row.role, rawCustom);
  const customPermissions = rawCustom.filter((p): p is Permission =>
    (ALL_PERMISSIONS as readonly string[]).includes(p)
  );
  return {
    id: row.id,
    uid: row.uid,
    email: row.email,
    name: row.name,
    role: row.role as UserRole,
    organizationId: row.organizationId,
    assignedStationIds,
    customPermissions,
    permissions,
    approvalStatus: row.approvalStatus || 'APPROVED',
    status: row.status,
    mustChangePassword: row.mustChangePassword,
    hasLocalPassword: Boolean(row.passwordHash),
    mfaEnabled: Boolean(row.mfaEnabled),
    tokenVersion: row.tokenVersion ?? 1,
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Missing Bearer token.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Empty token.' });
    return;
  }

  try {
    // 1. Check local server-signed token (for CPO accounts, customers, & local Docker)
    if (token.startsWith('pc.')) {
      const verified = verifyLocalToken(token);
      if (!verified) {
        res.status(401).json({ error: 'Session expired or invalid token.' });
        return;
      }
      if (await isTokenJtiRevoked(verified.jti)) {
        res.status(401).json({ error: 'Session has been revoked. Please sign in again.', code: 'TOKEN_REVOKED' });
        return;
      }
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.id, verified.userId))
        .limit(1);
      if (rows.length === 0) {
        res.status(401).json({ error: 'User account not found.' });
        return;
      }
      if (rows[0].approvalStatus && rows[0].approvalStatus !== 'APPROVED') {
        res.status(403).json({
          error: 'Account registration has not been approved by the Super Administrator.',
          code: 'ACCOUNT_PENDING_APPROVAL',
        });
        return;
      }
      if (rows[0].status !== 'ACTIVE') {
        res.status(401).json({ error: 'User account is inactive or pending activation.' });
        return;
      }
      const currentVersion = rows[0].tokenVersion ?? 1;
      if ((verified.tv ?? 1) !== currentVersion) {
        res.status(401).json({
          error: 'Session invalidated after security update. Please sign in again.',
          code: 'TOKEN_VERSION_MISMATCH',
        });
        return;
      }
      req.authUser = mapUser(rows[0]);
      req.authTokenJti = verified.jti;
      req.authTokenExp = verified.exp;
      next();
      return;
    }

    // 2. Verify Firebase Auth ID Token
    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email || `${decoded.uid}@firebase.local`;
    const authUser = await upsertFirebaseUser({
      uid: decoded.uid,
      email,
      name: decoded.name || email.split('@')[0],
    });

    if (authUser.approvalStatus !== 'APPROVED') {
      res.status(403).json({
        error: 'Account is awaiting Super Administrator approval.',
        code: 'ACCOUNT_PENDING_APPROVAL',
      });
      return;
    }

    if (authUser.status !== 'ACTIVE') {
      res.status(403).json({ error: 'Account is suspended or awaiting activation.' });
      return;
    }

    req.authUser = authUser;
    next();
  } catch (error) {
    console.error('Authentication verification failed:', error);
    res.status(401).json({ error: 'Invalid or expired authentication credentials.' });
  }
};

/**
 * Resolves the effective tenant organizationId for database queries.
 * - Platform admins may query all orgs (returns null) or filter to a specific requestedOrgId.
 * - Non-platform roles are STRICTLY confined to their own organizationId.
 */
export function resolveTenantScope(
  user: AuthUser,
  requestedOrgId?: string | null
): { allowed: boolean; orgId: string | null } {
  if (isPlatformRole(user.role)) {
    if (requestedOrgId && requestedOrgId !== 'ALL') {
      return { allowed: true, orgId: requestedOrgId };
    }
    return { allowed: true, orgId: null };
  }

  if (!user.organizationId) {
    return { allowed: false, orgId: null };
  }

  if (requestedOrgId && requestedOrgId !== 'ALL' && requestedOrgId !== user.organizationId) {
    return { allowed: false, orgId: user.organizationId };
  }

  return { allowed: true, orgId: user.organizationId };
}
