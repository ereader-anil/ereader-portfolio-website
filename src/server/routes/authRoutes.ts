import crypto from 'crypto';
import { Router, type Request } from 'express';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  customers,
  loginActivities,
  notifications,
  organizations,
  passwordRecoveryRequests,
  passwordResetTokens,
  registrationRequests,
  users,
} from '../../db/schema.ts';
import { ensureSeedData } from '../../db/seed.ts';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  ALL_PERMISSIONS,
  type AuthRequest,
  buildTotpOtpAuthUri,
  decryptSensitiveField,
  encryptSensitiveField,
  generateTotpSecret,
  getDefaultPrimeOrgId,
  getEffectivePermissions,
  hashPassword,
  isPlatformRole,
  isTokenJtiRevoked,
  mapUser,
  requireAuth,
  requireCpoStaff,
  requirePermission,
  revokeTokenJti,
  ROLES,
  signLocalToken,
  signRefreshToken,
  SUPER_ADMIN_ONLY_PERMISSIONS,
  timingSafeStringEqual,
  validatePasswordStrength,
  verifyPassword,
  verifyRefreshToken,
  verifyTotpCode,
} from '../auth.ts';
import {
  ADMIN_APPROVAL_EMAIL,
  sendAccountActivationEmail,
  sendApprovedPasswordResetLinkEmail,
  sendPasswordChangedConfirmationEmail,
  sendPasswordRecoveryApprovalNotification,
  sendRegistrationApprovalNotification,
} from '../email.ts';
import { isValidUuid } from '../middleware/security.ts';

/**
 * @fileoverview Authentication, Login Activity History, Administrator-Approved Registration,
 * Administrator-Approved Password Recovery, Token Refresh, MFA, and Configurable User RBAC routes.
 * Mounted at both `/api` (web SPA) and `/api/v1` (versioned mobile/partner REST API).
 */
export const authRouter = Router();

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const ACCOUNT_LOCKOUT_MS = 15 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;
const APPROVAL_LINK_TTL_MS = 24 * 60 * 60 * 1000;
const ACTIVATION_LINK_TTL_MS = 24 * 60 * 60 * 1000;

const REQUESTABLE_ROLES = [
  'CPO_ADMIN',
  'STATION_MANAGER',
  'OPERATIONS_OPERATOR',
  'FINANCE_MANAGER',
  'MAINTENANCE_TECHNICIAN',
  'FLEET_MANAGER',
  'CUSTOMER',
] as const;

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  mfaCode: z.string().trim().regex(/^\d{6}$/).optional(),
});

const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().min(7).max(25).optional(),
  password: z.string().min(8).max(128),
  requestedRole: z.enum(REQUESTABLE_ROLES).default('OPERATIONS_OPERATOR'),
});

const bootstrapAdminSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
});

const createOrgSchema = z.object({
  code: z.string().min(2).max(32),
  name: z.string().min(2).max(120),
  type: z.enum(['PLATFORM_OWNER', 'CPO']).default('CPO'),
  contactEmail: z.string().email(),
  contactPhone: z.string().min(5).max(30),
  address: z.string().min(3).max(240),
  taxId: z.string().max(64).optional(),
});

const createUserSchema = z.object({
  name: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  role: z.enum(ROLES).default('OPERATIONS_OPERATOR'),
  organizationId: z.string().uuid().optional().nullable(),
  assignedStationIds: z.array(z.string().uuid()).optional(),
  customPermissions: z.array(z.enum(ALL_PERMISSIONS)).optional(),
});

const updateUserPermissionsSchema = z.object({
  role: z.enum(ROLES).optional(),
  assignedStationIds: z.array(z.string().uuid()).optional(),
  customPermissions: z.array(z.enum(ALL_PERMISSIONS)).optional(),
});

const updateUserStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']),
});

function getClientMeta(req: Request) {
  return {
    ipAddress: req.ip || req.socket.remoteAddress || 'unknown',
    userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
  };
}

function getAppBaseUrl(): string {
  return (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

async function writeAudit(params: {
  req: Request;
  organizationId?: string | null;
  actorUserId?: string | null;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  result?: 'SUCCESS' | 'FAILURE' | 'DENIED';
  details?: Record<string, unknown>;
}) {
  const { ipAddress, userAgent } = getClientMeta(params.req);
  await db.insert(auditLogs).values({
    organizationId: params.organizationId ?? null,
    actorUserId: params.actorUserId ?? null,
    actorEmail: params.actorEmail,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId ?? null,
    result: params.result ?? 'SUCCESS',
    ipAddress,
    userAgent,
    details: params.details ?? {},
  });
}

async function recordLoginActivity(params: {
  req: Request;
  organizationId?: string | null;
  userId?: string | null;
  userName: string;
  email: string;
  role: string;
  eventType: 'LOGIN_SUCCESS' | 'LOGIN_FAILED' | 'LOGOUT';
  loginStatus: 'SUCCESSFUL' | 'FAILED' | 'LOGOUT';
  failureReason?: string | null;
}) {
  const { ipAddress, userAgent } = getClientMeta(params.req);
  try {
    await db.insert(loginActivities).values({
      organizationId: params.organizationId ?? null,
      userId: params.userId ?? null,
      userName: params.userName,
      email: params.email,
      role: params.role,
      eventType: params.eventType,
      loginStatus: params.loginStatus,
      ipAddress,
      userAgent,
      failureReason: params.failureReason ?? null,
    });
  } catch (err) {
    console.error('[LOGIN_ACTIVITY] Failed to record login activity:', err);
  }
}

// ==================== First-Run Bootstrap ====================
authRouter.get('/auth/bootstrap-status', async (_req, res) => {
  try {
    await ensureSeedData();
    const envPassConfigured = Boolean(process.env.PRIME_ADMIN_PASSWORD?.trim());
    const admins = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.role, 'PLATFORM_SUPER_ADMIN'));
    const hasLocalPasswordAdmin = admins.some((a) => Boolean(a.passwordHash));
    res.json({
      canClaimLocalAdmin: !envPassConfigured && !hasLocalPasswordAdmin,
      envAdminConfigured: envPassConfigured,
    });
  } catch (error) {
    console.error('Bootstrap status failed:', error);
    res.status(500).json({ error: 'Unable to check authentication status.' });
  }
});

authRouter.post('/auth/bootstrap-admin', async (req, res) => {
  try {
    await ensureSeedData();
    if (process.env.PRIME_ADMIN_PASSWORD?.trim()) {
      res.status(403).json({ error: 'Admin password is managed by server environment configuration.' });
      return;
    }

    const parsed = bootstrapAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid admin details', details: parsed.error.flatten() });
      return;
    }

    const strength = validatePasswordStrength(parsed.data.password);
    if (!strength.valid) {
      res.status(400).json({ error: strength.reason });
      return;
    }

    const existingAdmins = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.role, 'PLATFORM_SUPER_ADMIN'));
    if (existingAdmins.some((a) => Boolean(a.passwordHash))) {
      res.status(409).json({ error: 'Local Super Admin has already been configured.' });
      return;
    }

    const email = parsed.data.email.toLowerCase().trim();
    const defaultOrgId = await getDefaultPrimeOrgId();
    const passwordHash = hashPassword(parsed.data.password);

    const existingUser = await db.select().from(users).where(eq(users.email, email)).limit(1);
    let userRow;
    if (existingUser.length > 0) {
      [userRow] = await db
        .update(users)
        .set({
          name: parsed.data.name,
          passwordHash,
          role: 'PLATFORM_SUPER_ADMIN',
          organizationId: defaultOrgId,
          approvalStatus: 'APPROVED',
          status: 'ACTIVE',
          lastLoginAt: new Date(),
        })
        .where(eq(users.id, existingUser[0].id))
        .returning();
    } else {
      [userRow] = await db
        .insert(users)
        .values({
          uid: `local-${crypto.randomUUID()}`,
          email,
          name: parsed.data.name,
          passwordHash,
          role: 'PLATFORM_SUPER_ADMIN',
          organizationId: defaultOrgId,
          approvalStatus: 'APPROVED',
          status: 'ACTIVE',
          lastLoginAt: new Date(),
        })
        .returning();
    }

    await recordLoginActivity({
      req,
      organizationId: userRow.organizationId,
      userId: userRow.id,
      userName: userRow.name,
      email: userRow.email,
      role: userRow.role,
      eventType: 'LOGIN_SUCCESS',
      loginStatus: 'SUCCESSFUL',
    });

    await writeAudit({
      req,
      organizationId: userRow.organizationId,
      actorUserId: userRow.id,
      actorEmail: userRow.email,
      action: 'BOOTSTRAP_SUPER_ADMIN',
      entityType: 'USER',
      entityId: userRow.id,
      details: { role: userRow.role },
    });

    const token = signLocalToken({
      userId: userRow.id,
      email: userRow.email,
      role: userRow.role,
      tokenVersion: userRow.tokenVersion ?? 1,
    });
    const refreshToken = signRefreshToken({
      userId: userRow.id,
      email: userRow.email,
      tokenVersion: userRow.tokenVersion ?? 1,
    });
    res.status(201).json({
      token,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: mapUser(userRow),
    });
  } catch (error) {
    console.error('Bootstrap admin failed:', error);
    res.status(500).json({ error: 'Failed to initialize administrator account.' });
  }
});

// ==================== Sign In (with Login Activity & Lockout) ====================
authRouter.post('/auth/login', async (req, res) => {
  try {
    await ensureSeedData();
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid email and password.' });
      return;
    }

    const email = parsed.data.email.toLowerCase().trim();
    const { ipAddress } = getClientMeta(req);
    const envAdminPass = process.env.PRIME_ADMIN_PASSWORD?.trim();
    const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);

    // Check per-account temporary lockout before evaluating credentials
    if (rows.length > 0 && rows[0].lockedUntil && rows[0].lockedUntil > new Date()) {
      const retryMinutes = Math.max(
        1,
        Math.ceil((rows[0].lockedUntil.getTime() - Date.now()) / 60_000)
      );
      await recordLoginActivity({
        req,
        organizationId: rows[0].organizationId,
        userId: rows[0].id,
        userName: rows[0].name,
        email: rows[0].email,
        role: rows[0].role,
        eventType: 'LOGIN_FAILED',
        loginStatus: 'FAILED',
        failureReason: 'ACCOUNT_LOCKED',
      });
      res.status(423).json({
        error: `Account temporarily locked due to repeated failed sign-in attempts. Try again in ${retryMinutes} minute(s).`,
        code: 'ACCOUNT_LOCKED',
      });
      return;
    }

    // Support server-configured PRIME_ADMIN_PASSWORD for designated super admin accounts
    if (
      envAdminPass &&
      (email === 'admin@primecharge.com.np' || email === 'anil.prenew@gmail.com') &&
      timingSafeStringEqual(parsed.data.password, envAdminPass)
    ) {
      const defaultOrgId = await getDefaultPrimeOrgId();
      let adminUser = rows[0];
      if (!adminUser) {
        [adminUser] = await db
          .insert(users)
          .values({
            uid: `local-${crypto.randomUUID()}`,
            email,
            name: 'Prime Super Admin',
            role: 'PLATFORM_SUPER_ADMIN',
            organizationId: defaultOrgId,
            approvalStatus: 'APPROVED',
            status: 'ACTIVE',
            lastLoginAt: new Date(),
          })
          .returning();
      } else {
        [adminUser] = await db
          .update(users)
          .set({ lastLoginAt: new Date(), failedLoginAttempts: 0, lockedUntil: null })
          .where(eq(users.id, adminUser.id))
          .returning();
      }
      if (adminUser.mfaEnabled && adminUser.mfaSecretEnc) {
        const secret = decryptSensitiveField(adminUser.mfaSecretEnc);
        if (!parsed.data.mfaCode) {
          res.status(401).json({
            error: 'Multi-factor authentication code is required.',
            code: 'MFA_REQUIRED',
            mfaRequired: true,
          });
          return;
        }
        if (!secret || !verifyTotpCode(secret, parsed.data.mfaCode)) {
          await recordLoginActivity({
            req,
            organizationId: adminUser.organizationId,
            userId: adminUser.id,
            userName: adminUser.name,
            email: adminUser.email,
            role: adminUser.role,
            eventType: 'LOGIN_FAILED',
            loginStatus: 'FAILED',
            failureReason: 'INVALID_MFA_CODE',
          });
          res.status(401).json({ error: 'Invalid multi-factor authentication code.', code: 'INVALID_MFA_CODE' });
          return;
        }
      }
      const token = signLocalToken({
        userId: adminUser.id,
        email: adminUser.email,
        role: adminUser.role,
        tokenVersion: adminUser.tokenVersion ?? 1,
      });
      const refreshToken = signRefreshToken({
        userId: adminUser.id,
        email: adminUser.email,
        tokenVersion: adminUser.tokenVersion ?? 1,
      });
      await recordLoginActivity({
        req,
        organizationId: adminUser.organizationId,
        userId: adminUser.id,
        userName: adminUser.name,
        email: adminUser.email,
        role: adminUser.role,
        eventType: 'LOGIN_SUCCESS',
        loginStatus: 'SUCCESSFUL',
      });
      await writeAudit({
        req,
        organizationId: adminUser.organizationId,
        actorUserId: adminUser.id,
        actorEmail: adminUser.email,
        action: 'LOGIN_SUCCESS',
        entityType: 'USER',
        entityId: adminUser.id,
        details: { method: 'ENV_ADMIN', mfaUsed: Boolean(adminUser.mfaEnabled) },
      });
      res.json({
        token,
        refreshToken,
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        user: mapUser(adminUser),
      });
      return;
    }

    if (rows.length === 0 || !verifyPassword(parsed.data.password, rows[0].passwordHash)) {
      // Check if this email has a pending registration request so the user receives accurate feedback
      if (rows.length === 0) {
        const pendingReg = await db
          .select({ id: registrationRequests.id, fullName: registrationRequests.fullName, requestedRole: registrationRequests.requestedRole, status: registrationRequests.status })
          .from(registrationRequests)
          .where(eq(registrationRequests.email, email))
          .orderBy(desc(registrationRequests.createdAt))
          .limit(1);

        if (pendingReg.length > 0 && pendingReg[0].status === 'PENDING_APPROVAL') {
          await recordLoginActivity({
            req,
            userName: pendingReg[0].fullName,
            email,
            role: pendingReg[0].requestedRole,
            eventType: 'LOGIN_FAILED',
            loginStatus: 'FAILED',
            failureReason: 'PENDING_ADMIN_APPROVAL',
          });
          res.status(403).json({
            error: 'Your registration request is pending Super Administrator approval.',
            code: 'ACCOUNT_PENDING_APPROVAL',
          });
          return;
        }
      }

      if (rows.length > 0) {
        const nextAttempts = (rows[0].failedLoginAttempts ?? 0) + 1;
        const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
        const lockedUntil = shouldLock ? new Date(Date.now() + ACCOUNT_LOCKOUT_MS) : null;

        await db
          .update(users)
          .set({
            failedLoginAttempts: nextAttempts,
            ...(lockedUntil ? { lockedUntil } : {}),
          })
          .where(eq(users.id, rows[0].id));

        await recordLoginActivity({
          req,
          organizationId: rows[0].organizationId,
          userId: rows[0].id,
          userName: rows[0].name,
          email: rows[0].email,
          role: rows[0].role,
          eventType: 'LOGIN_FAILED',
          loginStatus: 'FAILED',
          failureReason: shouldLock ? 'ACCOUNT_LOCKED' : 'INVALID_PASSWORD',
        });

        await writeAudit({
          req,
          organizationId: rows[0].organizationId,
          actorUserId: rows[0].id,
          actorEmail: email,
          action: shouldLock ? 'LOGIN_ACCOUNT_LOCKED' : 'LOGIN_FAILED',
          entityType: 'USER',
          entityId: rows[0].id,
          result: 'FAILURE',
          details: { attempts: nextAttempts, locked: shouldLock },
        });

        if (shouldLock) {
          await db.insert(notifications).values({
            organizationId: rows[0].organizationId,
            category: 'SYSTEM',
            severity: 'WARNING',
            title: `Account Lockout Triggered (${email})`,
            message: `${nextAttempts} consecutive failed sign-in attempts from ${ipAddress}. Account locked for 15 minutes.`,
            isRead: false,
          });
        }
      } else {
        await recordLoginActivity({
          req,
          userName: 'Unknown User',
          email,
          role: 'UNKNOWN',
          eventType: 'LOGIN_FAILED',
          loginStatus: 'FAILED',
          failureReason: 'UNKNOWN_EMAIL',
        });
        await writeAudit({
          req,
          actorEmail: email,
          action: 'LOGIN_FAILED_UNKNOWN_EMAIL',
          entityType: 'USER',
          result: 'FAILURE',
        });
      }
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const userRow = rows[0];
    if (userRow.approvalStatus && userRow.approvalStatus !== 'APPROVED') {
      await recordLoginActivity({
        req,
        organizationId: userRow.organizationId,
        userId: userRow.id,
        userName: userRow.name,
        email: userRow.email,
        role: userRow.role,
        eventType: 'LOGIN_FAILED',
        loginStatus: 'FAILED',
        failureReason: 'PENDING_ADMIN_APPROVAL',
      });
      res.status(403).json({
        error: 'Your account is pending Super Administrator approval.',
        code: 'ACCOUNT_PENDING_APPROVAL',
      });
      return;
    }

    if (userRow.status === 'PENDING_ACTIVATION') {
      await recordLoginActivity({
        req,
        organizationId: userRow.organizationId,
        userId: userRow.id,
        userName: userRow.name,
        email: userRow.email,
        role: userRow.role,
        eventType: 'LOGIN_FAILED',
        loginStatus: 'FAILED',
        failureReason: 'PENDING_ACTIVATION',
      });
      res.status(403).json({
        error: 'Your account has been approved. Please complete activation using the link sent to your email before signing in.',
        code: 'ACCOUNT_PENDING_ACTIVATION',
      });
      return;
    }

    if (userRow.status !== 'ACTIVE') {
      await recordLoginActivity({
        req,
        organizationId: userRow.organizationId,
        userId: userRow.id,
        userName: userRow.name,
        email: userRow.email,
        role: userRow.role,
        eventType: 'LOGIN_FAILED',
        loginStatus: 'FAILED',
        failureReason: 'ACCOUNT_SUSPENDED',
      });
      res.status(403).json({ error: 'This account has been suspended.' });
      return;
    }

    // Enforce TOTP MFA challenge when enabled on the account
    if (userRow.mfaEnabled && userRow.mfaSecretEnc) {
      if (!parsed.data.mfaCode) {
        res.status(401).json({
          error: 'Multi-factor authentication code is required.',
          code: 'MFA_REQUIRED',
          mfaRequired: true,
        });
        return;
      }
      const secret = decryptSensitiveField(userRow.mfaSecretEnc);
      if (!secret || !verifyTotpCode(secret, parsed.data.mfaCode)) {
        const nextAttempts = (userRow.failedLoginAttempts ?? 0) + 1;
        const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
        await db
          .update(users)
          .set({
            failedLoginAttempts: nextAttempts,
            ...(shouldLock ? { lockedUntil: new Date(Date.now() + ACCOUNT_LOCKOUT_MS) } : {}),
          })
          .where(eq(users.id, userRow.id));
        await recordLoginActivity({
          req,
          organizationId: userRow.organizationId,
          userId: userRow.id,
          userName: userRow.name,
          email: userRow.email,
          role: userRow.role,
          eventType: 'LOGIN_FAILED',
          loginStatus: 'FAILED',
          failureReason: 'INVALID_MFA_CODE',
        });
        await writeAudit({
          req,
          organizationId: userRow.organizationId,
          actorUserId: userRow.id,
          actorEmail: userRow.email,
          action: 'LOGIN_MFA_FAILED',
          entityType: 'USER',
          entityId: userRow.id,
          result: 'FAILURE',
          details: { attempts: nextAttempts },
        });
        res.status(401).json({ error: 'Invalid multi-factor authentication code.', code: 'INVALID_MFA_CODE' });
        return;
      }
    }

    const [updatedUser] = await db
      .update(users)
      .set({
        lastLoginAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      })
      .where(eq(users.id, userRow.id))
      .returning();

    const token = signLocalToken({
      userId: updatedUser.id,
      email: updatedUser.email,
      role: updatedUser.role,
      tokenVersion: updatedUser.tokenVersion ?? 1,
    });
    const refreshToken = signRefreshToken({
      userId: updatedUser.id,
      email: updatedUser.email,
      tokenVersion: updatedUser.tokenVersion ?? 1,
    });

    await recordLoginActivity({
      req,
      organizationId: updatedUser.organizationId,
      userId: updatedUser.id,
      userName: updatedUser.name,
      email: updatedUser.email,
      role: updatedUser.role,
      eventType: 'LOGIN_SUCCESS',
      loginStatus: 'SUCCESSFUL',
    });

    await writeAudit({
      req,
      organizationId: updatedUser.organizationId,
      actorUserId: updatedUser.id,
      actorEmail: updatedUser.email,
      action: 'LOGIN_SUCCESS',
      entityType: 'USER',
      entityId: updatedUser.id,
      details: { method: 'LOCAL_PASSWORD', mfaUsed: Boolean(updatedUser.mfaEnabled) },
    });

    res.json({
      token,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: mapUser(updatedUser),
    });
  } catch (error) {
    console.error('Login failed:', error);
    res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

// ==================== Login Activity History (Read-Only, Append-Only) ====================
authRouter.get(
  '/auth/login-activities',
  requireAuth,
  requireCpoStaff,
  requirePermission('view_login_activity'),
  async (req: AuthRequest, res) => {
    try {
      const user = req.authUser!;
      const search = String(req.query.search || '').trim().toLowerCase();
      const statusFilter = String(req.query.status || '').trim().toUpperCase();
      const roleFilter = String(req.query.role || '').trim().toUpperCase();
      const requestedOrgId = req.query.organizationId ? String(req.query.organizationId) : null;
      const limitParam = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);

      const rows = await db
        .select({
          id: loginActivities.id,
          organizationId: loginActivities.organizationId,
          userId: loginActivities.userId,
          userName: loginActivities.userName,
          email: loginActivities.email,
          role: loginActivities.role,
          eventType: loginActivities.eventType,
          loginStatus: loginActivities.loginStatus,
          ipAddress: loginActivities.ipAddress,
          failureReason: loginActivities.failureReason,
          createdAt: loginActivities.createdAt,
          lastLoginAt: users.lastLoginAt,
        })
        .from(loginActivities)
        .leftJoin(users, eq(loginActivities.userId, users.id))
        .orderBy(desc(loginActivities.createdAt))
        .limit(limitParam);

      const filtered = rows.filter((row) => {
        if (!isPlatformRole(user.role)) {
          if (user.organizationId && row.organizationId && row.organizationId !== user.organizationId) {
            return false;
          }
        } else if (requestedOrgId && requestedOrgId !== 'ALL') {
          if (row.organizationId !== requestedOrgId) return false;
        }
        if (statusFilter && statusFilter !== 'ALL' && row.loginStatus !== statusFilter) {
          return false;
        }
        if (roleFilter && roleFilter !== 'ALL' && row.role !== roleFilter) {
          return false;
        }
        if (search) {
          const hay = `${row.userName} ${row.email} ${row.role} ${row.loginStatus}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

      res.json({ activities: filtered });
    } catch (error) {
      console.error('List login activities failed:', error);
      res.status(500).json({ error: 'Failed to load login activity records.' });
    }
  }
);

// ==================== Administrator-Approved User Registration ====================
async function handleRegistrationRequest(req: Request, res: import('express').Response) {
  try {
    await ensureSeedData();
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid registration details', details: parsed.error.flatten() });
      return;
    }

    const strength = validatePasswordStrength(parsed.data.password);
    if (!strength.valid) {
      res.status(400).json({ error: strength.reason });
      return;
    }

    const email = parsed.data.email.toLowerCase().trim();
    const existingUser = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existingUser.length > 0) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const existingPending = await db
      .select({ id: registrationRequests.id, status: registrationRequests.status })
      .from(registrationRequests)
      .where(eq(registrationRequests.email, email))
      .orderBy(desc(registrationRequests.createdAt))
      .limit(1);
    if (
      existingPending.length > 0 &&
      (existingPending[0].status === 'PENDING_APPROVAL' || existingPending[0].status === 'APPROVED')
    ) {
      res.status(409).json({
        error: 'A registration request for this email is already pending approval or activation.',
      });
      return;
    }

    const defaultOrgId = await getDefaultPrimeOrgId();
    const rawApprovalToken = crypto.randomBytes(32).toString('base64url');
    const approvalTokenHash = sha256Hex(rawApprovalToken);
    const approvalTokenExpiresAt = new Date(Date.now() + APPROVAL_LINK_TTL_MS);
    const { ipAddress } = getClientMeta(req);

    const [createdReq] = await db
      .insert(registrationRequests)
      .values({
        fullName: parsed.data.name,
        email,
        phone: parsed.data.phone || null,
        passwordHash: hashPassword(parsed.data.password),
        requestedRole: parsed.data.requestedRole,
        organizationId: defaultOrgId,
        status: 'PENDING_APPROVAL',
        approvalTokenHash,
        approvalTokenExpiresAt,
        requestedIp: ipAddress,
      })
      .returning();

    const emailDelivery = await sendRegistrationApprovalNotification({
      applicantName: createdReq.fullName,
      applicantEmail: createdReq.email,
      requestedRole: createdReq.requestedRole,
      requestedAtIso: createdReq.createdAt.toISOString(),
      approvalToken: rawApprovalToken,
    });

    await db.insert(notifications).values({
      organizationId: defaultOrgId,
      category: 'SYSTEM',
      severity: 'INFO',
      title: `Registration Approval Required: ${createdReq.fullName}`,
      message: `${createdReq.email} requested ${createdReq.requestedRole.replace(/_/g, ' ')} access. Review in Users & Approvals.`,
      isRead: false,
    });

    await writeAudit({
      req,
      organizationId: defaultOrgId,
      actorEmail: email,
      action: 'REGISTRATION_REQUESTED',
      entityType: 'REGISTRATION_REQUEST',
      entityId: createdReq.id,
      details: {
        requestedRole: createdReq.requestedRole,
        approvalRecipient: ADMIN_APPROVAL_EMAIL,
        emailDelivered: emailDelivery.delivered,
        emailChannel: emailDelivery.channel,
      },
    });

    res.status(201).json({
      ok: true,
      status: 'PENDING_APPROVAL',
      requestId: createdReq.id,
      emailDelivery,
      message:
        'Your registration request has been submitted and is awaiting Super Administrator approval. You will receive an activation link once approved.',
    });
  } catch (error) {
    console.error('Registration request failed:', error);
    res.status(500).json({ error: 'Unable to submit registration request.' });
  }
}

authRouter.post('/auth/register', handleRegistrationRequest);
authRouter.post('/auth/register-request', handleRegistrationRequest);

authRouter.get(
  '/auth/registration-requests',
  requireAuth,
  requireCpoStaff,
  requirePermission('approve_registrations'),
  async (_req: AuthRequest, res) => {
    try {
      const rows = await db
        .select({
          id: registrationRequests.id,
          fullName: registrationRequests.fullName,
          email: registrationRequests.email,
          phone: registrationRequests.phone,
          requestedRole: registrationRequests.requestedRole,
          organizationId: registrationRequests.organizationId,
          status: registrationRequests.status,
          reviewedByEmail: registrationRequests.reviewedByEmail,
          reviewNote: registrationRequests.reviewNote,
          reviewedAt: registrationRequests.reviewedAt,
          requestedIp: registrationRequests.requestedIp,
          createdAt: registrationRequests.createdAt,
        })
        .from(registrationRequests)
        .orderBy(desc(registrationRequests.createdAt))
        .limit(150);

      res.json({ requests: rows });
    } catch (error) {
      console.error('List registration requests failed:', error);
      res.status(500).json({ error: 'Failed to load registration requests.' });
    }
  }
);

async function executeRegistrationDecision(params: {
  req: AuthRequest;
  requestRow: typeof registrationRequests.$inferSelect;
  decision: 'APPROVE' | 'REJECT';
  assignedRole?: string;
  assignedStationIds?: string[];
  reviewNote?: string;
}) {
  const actor = params.req.authUser!;
  const row = params.requestRow;

  if (row.status !== 'PENDING_APPROVAL') {
    return { statusCode: 409, body: { error: `Registration request is already ${row.status}.` } };
  }

  if (params.decision === 'REJECT') {
    const now = new Date();
    await db
      .update(registrationRequests)
      .set({
        status: 'REJECTED',
        approvalTokenUsedAt: now,
        reviewedByUserId: actor.id,
        reviewedByEmail: actor.email,
        reviewNote: params.reviewNote || null,
        reviewedAt: now,
      })
      .where(eq(registrationRequests.id, row.id));

    await writeAudit({
      req: params.req,
      organizationId: row.organizationId,
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'REGISTRATION_REJECTED',
      entityType: 'REGISTRATION_REQUEST',
      entityId: row.id,
      details: { applicantEmail: row.email, reviewNote: params.reviewNote || null },
    });

    return { statusCode: 200, body: { ok: true, status: 'REJECTED', requestId: row.id } };
  }

  // APPROVE flow
  const existingUser = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, row.email))
    .limit(1);
  if (existingUser.length > 0) {
    return { statusCode: 409, body: { error: 'A user account with this email already exists.' } };
  }

  const finalRole =
    params.assignedRole && (ROLES as readonly string[]).includes(params.assignedRole)
      ? params.assignedRole
      : row.requestedRole;
  const stationIds = Array.isArray(params.assignedStationIds) ? params.assignedStationIds : [];
  const rawActivationToken = crypto.randomBytes(32).toString('base64url');
  const activationTokenHash = sha256Hex(rawActivationToken);
  const activationTokenExpiresAt = new Date(Date.now() + ACTIVATION_LINK_TTL_MS);
  const defaultOrgId = row.organizationId || (await getDefaultPrimeOrgId());
  const now = new Date();

  const createdUser = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({
        uid: `local-${crypto.randomUUID()}`,
        email: row.email,
        name: row.fullName,
        passwordHash: row.passwordHash,
        role: finalRole,
        organizationId: defaultOrgId,
        assignedStationIds: stationIds,
        customPermissions: [],
        approvalStatus: 'APPROVED',
        status: 'PENDING_ACTIVATION',
      })
      .returning();

    if (finalRole === 'CUSTOMER' && defaultOrgId) {
      await tx.insert(customers).values({
        organizationId: defaultOrgId,
        userId: u.id,
        customerCode: `CUST-${Date.now().toString().slice(-6)}`,
        fullName: u.name,
        email: u.email,
        phone: row.phone || '+977-9800000000',
        walletBalanceNpr: '0.00',
        status: 'ACTIVE',
        isDemo: false,
      });
    }

    await tx
      .update(registrationRequests)
      .set({
        status: 'APPROVED',
        requestedRole: finalRole,
        approvalTokenUsedAt: now,
        activationTokenHash,
        activationTokenExpiresAt,
        reviewedByUserId: actor.id,
        reviewedByEmail: actor.email,
        reviewNote: params.reviewNote || null,
        reviewedAt: now,
      })
      .where(eq(registrationRequests.id, row.id));

    return u;
  });

  const emailDelivery = await sendAccountActivationEmail({
    recipientName: createdUser.name,
    recipientEmail: createdUser.email,
    assignedRole: finalRole,
    activationToken: rawActivationToken,
  });

  await writeAudit({
    req: params.req,
    organizationId: defaultOrgId,
    actorUserId: actor.id,
    actorEmail: actor.email,
    action: 'REGISTRATION_APPROVED',
    entityType: 'USER',
    entityId: createdUser.id,
    details: {
      requestId: row.id,
      applicantEmail: createdUser.email,
      assignedRole: finalRole,
      assignedStationCount: stationIds.length,
      emailDelivered: emailDelivery.delivered,
      emailChannel: emailDelivery.channel,
    },
  });

  const activationUrl = `${getAppBaseUrl()}/?action=activate-account&token=${encodeURIComponent(
    rawActivationToken
  )}`;

  return {
    statusCode: 200,
    body: {
      ok: true,
      status: 'APPROVED',
      requestId: row.id,
      user: mapUser(createdUser),
      emailDelivery,
      ...(emailDelivery.channel === 'NOT_CONFIGURED'
        ? { manualActivationUrl: activationUrl }
        : {}),
    },
  };
}

authRouter.post(
  '/auth/registration-requests/:id/approve',
  requireAuth,
  requireCpoStaff,
  requirePermission('approve_registrations'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid registration request ID.' });
        return;
      }
      const schema = z.object({
        role: z.enum(ROLES).optional(),
        assignedStationIds: z.array(z.string().uuid()).optional(),
        reviewNote: z.string().trim().max(300).optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid approval fields.' });
        return;
      }
      const [row] = await db
        .select()
        .from(registrationRequests)
        .where(eq(registrationRequests.id, req.params.id))
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Registration request not found.' });
        return;
      }
      const result = await executeRegistrationDecision({
        req,
        requestRow: row,
        decision: 'APPROVE',
        assignedRole: parsed.data.role,
        assignedStationIds: parsed.data.assignedStationIds,
        reviewNote: parsed.data.reviewNote,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      console.error('Approve registration failed:', error);
      res.status(500).json({ error: 'Failed to approve registration request.' });
    }
  }
);

authRouter.post(
  '/auth/registration-requests/:id/reject',
  requireAuth,
  requireCpoStaff,
  requirePermission('approve_registrations'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid registration request ID.' });
        return;
      }
      const schema = z.object({ reviewNote: z.string().trim().max(300).optional() });
      const parsed = schema.safeParse(req.body || {});
      const [row] = await db
        .select()
        .from(registrationRequests)
        .where(eq(registrationRequests.id, req.params.id))
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Registration request not found.' });
        return;
      }
      const result = await executeRegistrationDecision({
        req,
        requestRow: row,
        decision: 'REJECT',
        reviewNote: parsed.success ? parsed.data.reviewNote : undefined,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      console.error('Reject registration failed:', error);
      res.status(500).json({ error: 'Failed to reject registration request.' });
    }
  }
);

authRouter.post(
  '/auth/registration-requests/review-by-token',
  requireAuth,
  requireCpoStaff,
  requirePermission('approve_registrations'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        token: z.string().min(20).max(256),
        decision: z.enum(['APPROVE', 'REJECT']),
        role: z.enum(ROLES).optional(),
        assignedStationIds: z.array(z.string().uuid()).optional(),
        reviewNote: z.string().trim().max(300).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid approval token and decision are required.' });
        return;
      }

      const tokenHash = sha256Hex(parsed.data.token.trim());
      const [row] = await db
        .select()
        .from(registrationRequests)
        .where(
          and(
            eq(registrationRequests.approvalTokenHash, tokenHash),
            isNull(registrationRequests.approvalTokenUsedAt)
          )
        )
        .limit(1);

      if (!row || row.approvalTokenExpiresAt < new Date()) {
        res.status(400).json({ error: 'Approval link is invalid, already used, or expired.' });
        return;
      }

      const result = await executeRegistrationDecision({
        req,
        requestRow: row,
        decision: parsed.data.decision,
        assignedRole: parsed.data.role,
        assignedStationIds: parsed.data.assignedStationIds,
        reviewNote: parsed.data.reviewNote,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      console.error('Review registration by token failed:', error);
      res.status(500).json({ error: 'Failed to process approval token.' });
    }
  }
);

authRouter.post('/auth/activate-account', async (req, res) => {
  try {
    const schema = z.object({ token: z.string().min(20).max(256) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'A valid activation token is required.' });
      return;
    }

    const tokenHash = sha256Hex(parsed.data.token.trim());
    const [regRow] = await db
      .select()
      .from(registrationRequests)
      .where(
        and(
          eq(registrationRequests.activationTokenHash, tokenHash),
          isNull(registrationRequests.activationTokenUsedAt)
        )
      )
      .limit(1);

    if (
      !regRow ||
      regRow.status !== 'APPROVED' ||
      !regRow.activationTokenExpiresAt ||
      regRow.activationTokenExpiresAt < new Date()
    ) {
      res.status(400).json({ error: 'Activation link is invalid, already used, or expired.' });
      return;
    }

    const [targetUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, regRow.email))
      .limit(1);
    if (!targetUser) {
      res.status(404).json({ error: 'Approved user account not found.' });
      return;
    }

    const now = new Date();
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ status: 'ACTIVE', approvalStatus: 'APPROVED' })
        .where(eq(users.id, targetUser.id));

      await tx
        .update(registrationRequests)
        .set({ status: 'ACTIVATED', activationTokenUsedAt: now })
        .where(eq(registrationRequests.id, regRow.id));
    });

    await writeAudit({
      req,
      organizationId: targetUser.organizationId,
      actorUserId: targetUser.id,
      actorEmail: targetUser.email,
      action: 'ACCOUNT_ACTIVATED',
      entityType: 'USER',
      entityId: targetUser.id,
      details: { requestId: regRow.id },
    });

    res.json({
      ok: true,
      message: 'Your account is now active. You can sign in using your email and password.',
    });
  } catch (error) {
    console.error('Account activation failed:', error);
    res.status(500).json({ error: 'Unable to activate account.' });
  }
});

// ==================== Logout & Token Refresh ====================
authRouter.post('/auth/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      refreshToken: z.string().min(10).optional(),
      allDevices: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    const actor = req.authUser!;

    if (req.authTokenJti) {
      await revokeTokenJti({
        jti: req.authTokenJti,
        userId: actor.id,
        tokenType: 'ACCESS',
        reason: 'LOGOUT',
        expiresAt: new Date(req.authTokenExp || Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000),
      });
    }

    if (parsed.success && parsed.data.refreshToken) {
      const ref = verifyRefreshToken(parsed.data.refreshToken);
      if (ref && ref.userId === actor.id && ref.jti) {
        await revokeTokenJti({
          jti: ref.jti,
          userId: actor.id,
          tokenType: 'REFRESH',
          reason: 'LOGOUT',
          expiresAt: new Date(ref.exp),
        });
      }
    }

    if (parsed.success && parsed.data.allDevices) {
      await db
        .update(users)
        .set({ tokenVersion: (actor.tokenVersion ?? 1) + 1 })
        .where(eq(users.id, actor.id));
    }

    await recordLoginActivity({
      req,
      organizationId: actor.organizationId,
      userId: actor.id,
      userName: actor.name,
      email: actor.email,
      role: actor.role,
      eventType: 'LOGOUT',
      loginStatus: 'LOGOUT',
    });

    await writeAudit({
      req,
      organizationId: actor.organizationId,
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: parsed.success && parsed.data.allDevices ? 'LOGOUT_ALL_DEVICES' : 'USER_LOGOUT',
      entityType: 'USER',
      entityId: actor.id,
      details: { revokedAccessJti: Boolean(req.authTokenJti) },
    });

    res.json({ ok: true, message: 'Signed out and session token revoked.' });
  } catch (error) {
    console.error('Logout failed:', error);
    res.status(500).json({ error: 'Failed to revoke session.' });
  }
});

authRouter.post('/auth/refresh', async (req, res) => {
  try {
    const schema = z.object({ refreshToken: z.string().min(10) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'A valid refreshToken is required.', code: 'INVALID_REFRESH_TOKEN' });
      return;
    }

    const verified = verifyRefreshToken(parsed.data.refreshToken);
    if (!verified) {
      res.status(401).json({ error: 'Refresh token is invalid or expired.', code: 'REFRESH_TOKEN_EXPIRED' });
      return;
    }

    const rows = await db.select().from(users).where(eq(users.id, verified.userId)).limit(1);
    if (
      rows.length === 0 ||
      rows[0].status !== 'ACTIVE' ||
      (rows[0].approvalStatus && rows[0].approvalStatus !== 'APPROVED')
    ) {
      res.status(401).json({ error: 'Account is inactive or no longer exists.', code: 'ACCOUNT_INACTIVE' });
      return;
    }
    const userRow = rows[0];

    if (verified.jti && (await isTokenJtiRevoked(verified.jti))) {
      await db
        .update(users)
        .set({ tokenVersion: (userRow.tokenVersion ?? 1) + 1 })
        .where(eq(users.id, userRow.id));
      await writeAudit({
        req,
        organizationId: userRow.organizationId,
        actorUserId: userRow.id,
        actorEmail: userRow.email,
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        entityType: 'USER',
        entityId: userRow.id,
        result: 'DENIED',
      });
      await db.insert(notifications).values({
        organizationId: userRow.organizationId,
        category: 'SYSTEM',
        severity: 'CRITICAL',
        title: `Session Hijack Alert: Refresh Token Reuse (${userRow.email})`,
        message: 'A previously rotated refresh token was replayed. All sessions for this account have been revoked.',
        isRead: false,
      });
      res.status(401).json({
        error: 'Refresh token reuse detected. All active sessions have been revoked for security.',
        code: 'REFRESH_TOKEN_REUSE_DETECTED',
      });
      return;
    }

    if ((verified.tv ?? 1) !== (userRow.tokenVersion ?? 1)) {
      res.status(401).json({
        error: 'Refresh token invalidated after password or security change.',
        code: 'TOKEN_VERSION_MISMATCH',
      });
      return;
    }

    if (verified.jti) {
      await revokeTokenJti({
        jti: verified.jti,
        userId: userRow.id,
        tokenType: 'REFRESH',
        reason: 'ROTATED',
        expiresAt: new Date(verified.exp),
      });
    }

    const token = signLocalToken({
      userId: userRow.id,
      email: userRow.email,
      role: userRow.role,
      tokenVersion: userRow.tokenVersion ?? 1,
    });
    const refreshToken = signRefreshToken({
      userId: userRow.id,
      email: userRow.email,
      tokenVersion: userRow.tokenVersion ?? 1,
    });

    res.json({
      token,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: mapUser(userRow),
    });
  } catch (error) {
    console.error('Token refresh failed:', error);
    res.status(500).json({ error: 'Unable to refresh authentication token.' });
  }
});

// ==================== Administrator-Approved Password Recovery Flow ====================
authRouter.post('/auth/password-reset/request', async (req, res) => {
  try {
    const schema = z.object({ email: z.string().trim().email() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }

    const email = parsed.data.email.toLowerCase().trim();
    const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);

    if (
      rows.length > 0 &&
      rows[0].status === 'ACTIVE' &&
      (!rows[0].approvalStatus || rows[0].approvalStatus === 'APPROVED')
    ) {
      const targetUser = rows[0];
      const rawApprovalToken = crypto.randomBytes(32).toString('base64url');
      const approvalTokenHash = sha256Hex(rawApprovalToken);
      const approvalTokenExpiresAt = new Date(Date.now() + APPROVAL_LINK_TTL_MS);
      const { ipAddress } = getClientMeta(req);

      const [recoveryRow] = await db
        .insert(passwordRecoveryRequests)
        .values({
          userId: targetUser.id,
          email: targetUser.email,
          userName: targetUser.name,
          status: 'PENDING_APPROVAL',
          approvalTokenHash,
          approvalTokenExpiresAt,
          requestedIp: ipAddress,
        })
        .returning();

      const emailDelivery = await sendPasswordRecoveryApprovalNotification({
        userName: targetUser.name,
        userEmail: targetUser.email,
        requestedAtIso: recoveryRow.createdAt.toISOString(),
        approvalToken: rawApprovalToken,
      });

      await db.insert(notifications).values({
        organizationId: targetUser.organizationId,
        category: 'SYSTEM',
        severity: 'WARNING',
        title: `Password Recovery Approval Required: ${targetUser.email}`,
        message: `${targetUser.name} requested a password reset. Approve or reject in Users & Approvals.`,
        isRead: false,
      });

      await writeAudit({
        req,
        organizationId: targetUser.organizationId,
        actorUserId: targetUser.id,
        actorEmail: targetUser.email,
        action: 'PASSWORD_RECOVERY_REQUESTED',
        entityType: 'PASSWORD_RECOVERY_REQUEST',
        entityId: recoveryRow.id,
        details: {
          approvalRecipient: ADMIN_APPROVAL_EMAIL,
          emailDelivered: emailDelivery.delivered,
          emailChannel: emailDelivery.channel,
        },
      });
    }

    // Generic response prevents email enumeration
    res.json({
      ok: true,
      status: 'PENDING_APPROVAL',
      message:
        'If an active account exists for this email, a password recovery request has been forwarded to the Super Administrator for approval.',
    });
  } catch (error) {
    console.error('Password recovery request failed:', error);
    res.status(500).json({ error: 'Unable to process password recovery request.' });
  }
});

authRouter.get(
  '/auth/password-recovery-requests',
  requireAuth,
  requireCpoStaff,
  requirePermission('approve_password_recovery'),
  async (_req: AuthRequest, res) => {
    try {
      const rows = await db
        .select({
          id: passwordRecoveryRequests.id,
          userId: passwordRecoveryRequests.userId,
          email: passwordRecoveryRequests.email,
          userName: passwordRecoveryRequests.userName,
          status: passwordRecoveryRequests.status,
          reviewedByEmail: passwordRecoveryRequests.reviewedByEmail,
          reviewNote: passwordRecoveryRequests.reviewNote,
          reviewedAt: passwordRecoveryRequests.reviewedAt,
          requestedIp: passwordRecoveryRequests.requestedIp,
          createdAt: passwordRecoveryRequests.createdAt,
        })
        .from(passwordRecoveryRequests)
        .orderBy(desc(passwordRecoveryRequests.createdAt))
        .limit(150);

      res.json({ requests: rows });
    } catch (error) {
      console.error('List password recovery requests failed:', error);
      res.status(500).json({ error: 'Failed to load password recovery requests.' });
    }
  }
);

async function executePasswordRecoveryDecision(params: {
  req: AuthRequest;
  requestRow: typeof passwordRecoveryRequests.$inferSelect;
  decision: 'APPROVE' | 'REJECT';
  reviewNote?: string;
}) {
  const actor = params.req.authUser!;
  const row = params.requestRow;

  if (row.status !== 'PENDING_APPROVAL') {
    return { statusCode: 409, body: { error: `Password recovery request is already ${row.status}.` } };
  }

  const now = new Date();
  if (params.decision === 'REJECT') {
    await db
      .update(passwordRecoveryRequests)
      .set({
        status: 'REJECTED',
        approvalTokenUsedAt: now,
        reviewedByUserId: actor.id,
        reviewedByEmail: actor.email,
        reviewNote: params.reviewNote || null,
        reviewedAt: now,
      })
      .where(eq(passwordRecoveryRequests.id, row.id));

    await writeAudit({
      req: params.req,
      organizationId: actor.organizationId,
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'PASSWORD_RECOVERY_REJECTED',
      entityType: 'PASSWORD_RECOVERY_REQUEST',
      entityId: row.id,
      details: { targetEmail: row.email, reviewNote: params.reviewNote || null },
    });

    return { statusCode: 200, body: { ok: true, status: 'REJECTED', requestId: row.id } };
  }

  const [targetUser] = await db
    .select()
    .from(users)
    .where(eq(users.id, row.userId))
    .limit(1);
  if (!targetUser || targetUser.status !== 'ACTIVE') {
    return { statusCode: 400, body: { error: 'Target user account is inactive or missing.' } };
  }

  const rawResetToken = crypto.randomBytes(32).toString('base64url');
  const resetTokenHash = sha256Hex(rawResetToken);
  const resetTokenExpiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

  await db.transaction(async (tx) => {
    await tx.insert(passwordResetTokens).values({
      userId: targetUser.id,
      recoveryRequestId: row.id,
      tokenHash: resetTokenHash,
      expiresAt: resetTokenExpiresAt,
      requestedIp: row.requestedIp || 'unknown',
    });

    await tx
      .update(passwordRecoveryRequests)
      .set({
        status: 'APPROVED',
        approvalTokenUsedAt: now,
        resetTokenHash,
        resetTokenExpiresAt,
        reviewedByUserId: actor.id,
        reviewedByEmail: actor.email,
        reviewNote: params.reviewNote || null,
        reviewedAt: now,
      })
      .where(eq(passwordRecoveryRequests.id, row.id));
  });

  const emailDelivery = await sendApprovedPasswordResetLinkEmail({
    recipientName: targetUser.name,
    recipientEmail: targetUser.email,
    resetToken: rawResetToken,
  });

  await writeAudit({
    req: params.req,
    organizationId: targetUser.organizationId,
    actorUserId: actor.id,
    actorEmail: actor.email,
    action: 'PASSWORD_RECOVERY_APPROVED',
    entityType: 'PASSWORD_RECOVERY_REQUEST',
    entityId: row.id,
    details: {
      targetEmail: targetUser.email,
      expiresAt: resetTokenExpiresAt.toISOString(),
      emailDelivered: emailDelivery.delivered,
      emailChannel: emailDelivery.channel,
    },
  });

  const resetUrl = `${getAppBaseUrl()}/?action=reset-password&token=${encodeURIComponent(
    rawResetToken
  )}`;

  return {
    statusCode: 200,
    body: {
      ok: true,
      status: 'APPROVED',
      requestId: row.id,
      expiresAt: resetTokenExpiresAt.toISOString(),
      emailDelivery,
      ...(emailDelivery.channel === 'NOT_CONFIGURED' ? { manualResetUrl: resetUrl } : {}),
    },
  };
}

authRouter.post(
  '/auth/password-recovery-requests/:id/approve',
  requireAuth,
  requireCpoStaff,
  requirePermission('approve_password_recovery'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid recovery request ID.' });
        return;
      }
      const schema = z.object({ reviewNote: z.string().trim().max(300).optional() });
      const parsed = schema.safeParse(req.body || {});
      const [row] = await db
        .select()
        .from(passwordRecoveryRequests)
        .where(eq(passwordRecoveryRequests.id, req.params.id))
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Password recovery request not found.' });
        return;
      }
      const result = await executePasswordRecoveryDecision({
        req,
        requestRow: row,
        decision: 'APPROVE',
        reviewNote: parsed.success ? parsed.data.reviewNote : undefined,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      console.error('Approve password recovery failed:', error);
      res.status(500).json({ error: 'Failed to approve password recovery request.' });
    }
  }
);

authRouter.post(
  '/auth/password-recovery-requests/:id/reject',
  requireAuth,
  requireCpoStaff,
  requirePermission('approve_password_recovery'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid recovery request ID.' });
        return;
      }
      const schema = z.object({ reviewNote: z.string().trim().max(300).optional() });
      const parsed = schema.safeParse(req.body || {});
      const [row] = await db
        .select()
        .from(passwordRecoveryRequests)
        .where(eq(passwordRecoveryRequests.id, req.params.id))
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Password recovery request not found.' });
        return;
      }
      const result = await executePasswordRecoveryDecision({
        req,
        requestRow: row,
        decision: 'REJECT',
        reviewNote: parsed.success ? parsed.data.reviewNote : undefined,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      console.error('Reject password recovery failed:', error);
      res.status(500).json({ error: 'Failed to reject password recovery request.' });
    }
  }
);

authRouter.post(
  '/auth/password-recovery-requests/review-by-token',
  requireAuth,
  requireCpoStaff,
  requirePermission('approve_password_recovery'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        token: z.string().min(20).max(256),
        decision: z.enum(['APPROVE', 'REJECT']),
        reviewNote: z.string().trim().max(300).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid approval token and decision are required.' });
        return;
      }

      const tokenHash = sha256Hex(parsed.data.token.trim());
      const [row] = await db
        .select()
        .from(passwordRecoveryRequests)
        .where(
          and(
            eq(passwordRecoveryRequests.approvalTokenHash, tokenHash),
            isNull(passwordRecoveryRequests.approvalTokenUsedAt)
          )
        )
        .limit(1);

      if (!row || row.approvalTokenExpiresAt < new Date()) {
        res.status(400).json({ error: 'Approval link is invalid, already used, or expired.' });
        return;
      }

      const result = await executePasswordRecoveryDecision({
        req,
        requestRow: row,
        decision: parsed.data.decision,
        reviewNote: parsed.data.reviewNote,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      console.error('Review recovery by token failed:', error);
      res.status(500).json({ error: 'Failed to process recovery approval token.' });
    }
  }
);

authRouter.post('/auth/password-reset/confirm', async (req, res) => {
  try {
    const schema = z.object({
      token: z.string().min(20).max(256),
      newPassword: z.string().min(8).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid reset token and new password are required.' });
      return;
    }

    const strength = validatePasswordStrength(parsed.data.newPassword);
    if (!strength.valid) {
      res.status(400).json({ error: strength.reason });
      return;
    }

    const tokenHash = sha256Hex(parsed.data.token.trim());
    const resetRows = await db
      .select()
      .from(passwordResetTokens)
      .where(and(eq(passwordResetTokens.tokenHash, tokenHash), isNull(passwordResetTokens.usedAt)))
      .limit(1);

    if (resetRows.length === 0 || resetRows[0].expiresAt < new Date()) {
      res.status(400).json({ error: 'Password reset token is invalid, already used, or expired.' });
      return;
    }

    const resetRow = resetRows[0];
    if (resetRow.recoveryRequestId) {
      const [recRow] = await db
        .select({ status: passwordRecoveryRequests.status })
        .from(passwordRecoveryRequests)
        .where(eq(passwordRecoveryRequests.id, resetRow.recoveryRequestId))
        .limit(1);
      if (!recRow || recRow.status !== 'APPROVED') {
        res.status(403).json({ error: 'Password recovery request has not been approved.' });
        return;
      }
    }

    const [targetUser] = await db
      .select()
      .from(users)
      .where(eq(users.id, resetRow.userId))
      .limit(1);

    if (!targetUser || targetUser.status !== 'ACTIVE') {
      res.status(400).json({ error: 'Target account is inactive.' });
      return;
    }

    const now = new Date();
    await db.transaction(async (tx) => {
      await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(eq(passwordResetTokens.id, resetRow.id));

      if (resetRow.recoveryRequestId) {
        await tx
          .update(passwordRecoveryRequests)
          .set({ status: 'COMPLETED', resetTokenUsedAt: now })
          .where(eq(passwordRecoveryRequests.id, resetRow.recoveryRequestId));
      }

      await tx
        .update(users)
        .set({
          passwordHash: hashPassword(parsed.data.newPassword),
          mustChangePassword: false,
          tokenVersion: (targetUser.tokenVersion ?? 1) + 1,
          failedLoginAttempts: 0,
          lockedUntil: null,
        })
        .where(eq(users.id, targetUser.id));
    });

    await writeAudit({
      req,
      organizationId: targetUser.organizationId,
      actorUserId: targetUser.id,
      actorEmail: targetUser.email,
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'USER',
      entityId: targetUser.id,
      details: { sessionsInvalidated: true, recoveryRequestId: resetRow.recoveryRequestId },
    });

    await sendPasswordChangedConfirmationEmail({
      recipientName: targetUser.name,
      recipientEmail: targetUser.email,
    });

    res.json({ ok: true, message: 'Password has been reset and all prior sessions have been invalidated.' });
  } catch (error) {
    console.error('Password reset confirm failed:', error);
    res.status(500).json({ error: 'Failed to complete password reset.' });
  }
});

// ==================== TOTP Multi-Factor Authentication (MFA) ====================
authRouter.post('/auth/mfa/setup', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = req.authUser!;
    const secret = generateTotpSecret();
    const encrypted = encryptSensitiveField(secret);

    await db
      .update(users)
      .set({ mfaSecretEnc: encrypted, mfaEnabled: false })
      .where(eq(users.id, actor.id));

    await writeAudit({
      req,
      organizationId: actor.organizationId,
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'MFA_SETUP_INITIATED',
      entityType: 'USER',
      entityId: actor.id,
      details: { algorithm: 'TOTP-SHA1-6' },
    });

    res.json({
      secret,
      otpAuthUri: buildTotpOtpAuthUri(actor.email, secret),
      message: 'Scan the otpAuthUri in an authenticator app and confirm via POST /auth/mfa/verify.',
    });
  } catch (error) {
    console.error('MFA setup failed:', error);
    res.status(500).json({ error: 'Unable to initialize MFA.' });
  }
});

authRouter.post('/auth/mfa/verify', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({ code: z.string().trim().regex(/^\d{6}$/) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'A valid 6-digit authenticator code is required.' });
      return;
    }

    const [userRow] = await db.select().from(users).where(eq(users.id, req.authUser!.id)).limit(1);
    if (!userRow || !userRow.mfaSecretEnc) {
      res.status(400).json({ error: 'MFA setup has not been initiated for this account.' });
      return;
    }

    const secret = decryptSensitiveField(userRow.mfaSecretEnc);
    if (!secret || !verifyTotpCode(secret, parsed.data.code)) {
      res.status(400).json({ error: 'Invalid verification code. Ensure your device clock is synchronized.' });
      return;
    }

    await db.update(users).set({ mfaEnabled: true }).where(eq(users.id, userRow.id));
    await writeAudit({
      req,
      organizationId: userRow.organizationId,
      actorUserId: userRow.id,
      actorEmail: userRow.email,
      action: 'MFA_ENABLED',
      entityType: 'USER',
      entityId: userRow.id,
      details: { mfaEnabled: true },
    });

    res.json({ ok: true, mfaEnabled: true, message: 'Multi-factor authentication is now enabled.' });
  } catch (error) {
    console.error('MFA verify failed:', error);
    res.status(500).json({ error: 'Unable to verify MFA code.' });
  }
});

authRouter.post('/auth/mfa/disable', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      code: z.string().trim().regex(/^\d{6}$/),
      currentPassword: z.string().min(1).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Current 6-digit MFA code is required.' });
      return;
    }

    const [userRow] = await db.select().from(users).where(eq(users.id, req.authUser!.id)).limit(1);
    if (!userRow || !userRow.mfaEnabled || !userRow.mfaSecretEnc) {
      res.status(400).json({ error: 'MFA is not currently enabled on this account.' });
      return;
    }

    if (userRow.passwordHash) {
      if (!parsed.data.currentPassword || !verifyPassword(parsed.data.currentPassword, userRow.passwordHash)) {
        res.status(401).json({ error: 'Current password is required to disable MFA.' });
        return;
      }
    }

    const secret = decryptSensitiveField(userRow.mfaSecretEnc);
    if (!secret || !verifyTotpCode(secret, parsed.data.code)) {
      res.status(401).json({ error: 'Invalid MFA verification code.' });
      return;
    }

    const nextVersion = (userRow.tokenVersion ?? 1) + 1;
    await db
      .update(users)
      .set({ mfaEnabled: false, mfaSecretEnc: null, tokenVersion: nextVersion })
      .where(eq(users.id, userRow.id));

    await writeAudit({
      req,
      organizationId: userRow.organizationId,
      actorUserId: userRow.id,
      actorEmail: userRow.email,
      action: 'MFA_DISABLED',
      entityType: 'USER',
      entityId: userRow.id,
      details: { sessionsInvalidated: true },
    });

    const token = signLocalToken({
      userId: userRow.id,
      email: userRow.email,
      role: userRow.role,
      tokenVersion: nextVersion,
    });
    const refreshToken = signRefreshToken({
      userId: userRow.id,
      email: userRow.email,
      tokenVersion: nextVersion,
    });

    res.json({ ok: true, mfaEnabled: false, token, refreshToken });
  } catch (error) {
    console.error('MFA disable failed:', error);
    res.status(500).json({ error: 'Unable to disable MFA.' });
  }
});

// ==================== Current Authenticated User Profile ====================
authRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    let org = null;
    if (authUser.organizationId) {
      const orgRows = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, authUser.organizationId))
        .limit(1);
      org = orgRows[0] || null;
    }
    res.json({ user: authUser, organization: org });
  } catch (error) {
    console.error('Fetch /auth/me failed:', error);
    res.status(500).json({ error: 'Failed to load profile.' });
  }
});

// Change own password (invalidates all previous tokens via tokenVersion increment)
authRouter.post('/auth/change-password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      currentPassword: z.string().min(1).optional(),
      newPassword: z.string().min(8).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }

    const strength = validatePasswordStrength(parsed.data.newPassword);
    if (!strength.valid) {
      res.status(400).json({ error: strength.reason });
      return;
    }

    const rows = await db.select().from(users).where(eq(users.id, req.authUser!.id)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (rows[0].passwordHash && !rows[0].mustChangePassword) {
      if (!parsed.data.currentPassword || !verifyPassword(parsed.data.currentPassword, rows[0].passwordHash)) {
        res.status(400).json({ error: 'Current password is required and must be correct.' });
        return;
      }
    }

    const nextVersion = (rows[0].tokenVersion ?? 1) + 1;
    await db
      .update(users)
      .set({
        passwordHash: hashPassword(parsed.data.newPassword),
        mustChangePassword: false,
        tokenVersion: nextVersion,
      })
      .where(eq(users.id, req.authUser!.id));

    await writeAudit({
      req,
      organizationId: rows[0].organizationId,
      actorUserId: rows[0].id,
      actorEmail: rows[0].email,
      action: 'PASSWORD_CHANGED',
      entityType: 'USER',
      entityId: rows[0].id,
      details: { previousSessionsInvalidated: true },
    });

    await sendPasswordChangedConfirmationEmail({
      recipientName: rows[0].name,
      recipientEmail: rows[0].email,
    });

    const token = signLocalToken({
      userId: rows[0].id,
      email: rows[0].email,
      role: rows[0].role,
      tokenVersion: nextVersion,
    });
    const refreshToken = signRefreshToken({
      userId: rows[0].id,
      email: rows[0].email,
      tokenVersion: nextVersion,
    });

    res.json({
      ok: true,
      token,
      refreshToken,
      message: 'Password updated successfully. All other sessions have been signed out.',
    });
  } catch (error) {
    console.error('Change password failed:', error);
    res.status(500).json({ error: 'Unable to update password.' });
  }
});

// ==================== Organizations (Core Ownership Scope) ====================
authRouter.get('/organizations', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const user = req.authUser!;
    if (isPlatformRole(user.role)) {
      const list = await db.select().from(organizations).orderBy(desc(organizations.createdAt));
      res.json({ organizations: list });
      return;
    }
    if (!user.organizationId) {
      res.json({ organizations: [] });
      return;
    }
    const list = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, user.organizationId));
    res.json({ organizations: list });
  } catch (error) {
    console.error('List organizations failed:', error);
    res.status(500).json({ error: 'Failed to load organizations.' });
  }
});

authRouter.post(
  '/organizations',
  requireAuth,
  requireCpoStaff,
  requirePermission('manage_system_config'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = createOrgSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid organization fields', details: parsed.error.flatten() });
        return;
      }

      const [created] = await db
        .insert(organizations)
        .values({
          code: parsed.data.code.toUpperCase().trim(),
          name: parsed.data.name.trim(),
          type: parsed.data.type,
          contactEmail: parsed.data.contactEmail.toLowerCase().trim(),
          contactPhone: parsed.data.contactPhone.trim(),
          address: parsed.data.address.trim(),
          taxId: parsed.data.taxId?.trim() || null,
          status: 'ACTIVE',
          isDemo: false,
        })
        .returning();

      await writeAudit({
        req,
        organizationId: created.id,
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'CREATE_ORGANIZATION',
        entityType: 'ORGANIZATION',
        entityId: created.id,
        details: { code: created.code, name: created.name },
      });

      res.status(201).json({ organization: created });
    } catch (error) {
      console.error('Create organization failed:', error);
      res.status(500).json({ error: 'Failed to create organization (code may already exist).' });
    }
  }
);

authRouter.patch(
  '/organizations/:id',
  requireAuth,
  requireCpoStaff,
  requirePermission('manage_system_config'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid organization ID.' });
        return;
      }
      const schema = z.object({
        name: z.string().min(2).max(120).optional(),
        status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
        contactEmail: z.string().email().optional(),
        contactPhone: z.string().min(5).max(30).optional(),
        address: z.string().min(3).max(240).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid update fields' });
        return;
      }
      const [updated] = await db
        .update(organizations)
        .set(parsed.data)
        .where(eq(organizations.id, req.params.id))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Organization not found.' });
        return;
      }
      await writeAudit({
        req,
        organizationId: updated.id,
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'UPDATE_ORGANIZATION',
        entityType: 'ORGANIZATION',
        entityId: updated.id,
        details: parsed.data as Record<string, unknown>,
      });
      res.json({ organization: updated });
    } catch (error) {
      console.error('Update organization failed:', error);
      res.status(500).json({ error: 'Failed to update organization.' });
    }
  }
);

// ==================== Users & Configurable RBAC Management ====================
authRouter.get(
  '/users',
  requireAuth,
  requireCpoStaff,
  requirePermission('manage_users'),
  async (req: AuthRequest, res) => {
    try {
      const user = req.authUser!;
      const rows = isPlatformRole(user.role)
        ? await db.select().from(users).orderBy(desc(users.createdAt))
        : await db
            .select()
            .from(users)
            .where(eq(users.organizationId, user.organizationId!))
            .orderBy(desc(users.createdAt));

      res.json({
        users: rows.map((r) => ({
          id: r.id,
          email: r.email,
          name: r.name,
          role: r.role,
          organizationId: r.organizationId,
          assignedStationIds: Array.isArray(r.assignedStationIds) ? r.assignedStationIds : [],
          customPermissions: Array.isArray(r.customPermissions) ? r.customPermissions : [],
          permissions: getEffectivePermissions(r.role, r.customPermissions),
          approvalStatus: r.approvalStatus,
          status: r.status,
          lastLoginAt: r.lastLoginAt,
          createdAt: r.createdAt,
        })),
        allPermissions: ALL_PERMISSIONS,
      });
    } catch (error) {
      console.error('List users failed:', error);
      res.status(500).json({ error: 'Failed to load users.' });
    }
  }
);

authRouter.post(
  '/users',
  requireAuth,
  requireCpoStaff,
  requirePermission('manage_users'),
  async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const parsed = createUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid user details', details: parsed.error.flatten() });
        return;
      }

      const strength = validatePasswordStrength(parsed.data.password);
      if (!strength.valid) {
        res.status(400).json({ error: strength.reason });
        return;
      }

      const normalizedEmail = parsed.data.email.toLowerCase().trim();
      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (existing.length > 0) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const targetRole = parsed.data.role;
      if (actor.role !== 'PLATFORM_SUPER_ADMIN' && isPlatformRole(targetRole)) {
        res.status(403).json({ error: 'Only Super Administrator can create platform-level accounts.' });
        return;
      }

      const sanitizedCustomPerms = (parsed.data.customPermissions || []).filter(
        (p) =>
          actor.role === 'PLATFORM_SUPER_ADMIN' ||
          !(SUPER_ADMIN_ONLY_PERMISSIONS as readonly string[]).includes(p)
      );

      const targetOrgId =
        actor.role === 'PLATFORM_SUPER_ADMIN'
          ? parsed.data.organizationId || actor.organizationId
          : actor.organizationId;

      const derivedName =
        parsed.data.name && parsed.data.name.trim().length >= 2
          ? parsed.data.name.trim()
          : normalizedEmail
              .split('@')[0]
              .replace(/[._-]+/g, ' ')
              .replace(/\b\w/g, (c) => c.toUpperCase());

      const [created] = await db
        .insert(users)
        .values({
          uid: `local-${crypto.randomUUID()}`,
          email: normalizedEmail,
          name: derivedName,
          passwordHash: hashPassword(parsed.data.password),
          role: targetRole,
          organizationId: targetOrgId,
          assignedStationIds: parsed.data.assignedStationIds || [],
          customPermissions: sanitizedCustomPerms,
          approvalStatus: 'APPROVED',
          status: 'ACTIVE',
        })
        .returning();

      await writeAudit({
        req,
        organizationId: targetOrgId,
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'CREATE_USER',
        entityType: 'USER',
        entityId: created.id,
        details: {
          email: created.email,
          role: created.role,
          assignedStationIds: created.assignedStationIds,
          customPermissions: created.customPermissions,
        },
      });

      res.status(201).json({ user: mapUser(created) });
    } catch (error) {
      console.error('Create user failed:', error);
      res.status(500).json({ error: 'Failed to create user.' });
    }
  }
);

authRouter.patch(
  '/users/:id/permissions',
  requireAuth,
  requireCpoStaff,
  requirePermission('manage_users'),
  async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const userId = String(req.params.id || '');
      if (!isValidUuid(userId)) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const parsed = updateUserPermissionsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid permission payload', details: parsed.error.flatten() });
        return;
      }

      const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      if (userId === actor.id && parsed.data.role && parsed.data.role !== target.role) {
        res.status(400).json({ error: 'You cannot change your own role.' });
        return;
      }

      // Strict anti-privilege-escalation checks
      if (actor.role !== 'PLATFORM_SUPER_ADMIN') {
        if (isPlatformRole(target.role) || target.organizationId !== actor.organizationId) {
          res.status(403).json({ error: 'Cross-tenant or platform user modification denied.' });
          return;
        }
        if (parsed.data.role && isPlatformRole(parsed.data.role)) {
          res.status(403).json({ error: 'Privilege escalation denied: cannot assign platform roles.' });
          return;
        }
        if (
          parsed.data.customPermissions?.some((p) =>
            (SUPER_ADMIN_ONLY_PERMISSIONS as readonly string[]).includes(p)
          )
        ) {
          res.status(403).json({
            error: 'Privilege escalation denied: Super Admin permissions cannot be granted by your role.',
          });
          return;
        }
      }

      const nextRole = parsed.data.role ?? target.role;
      const nextStations =
        parsed.data.assignedStationIds !== undefined
          ? parsed.data.assignedStationIds
          : target.assignedStationIds;
      const nextCustomPerms =
        parsed.data.customPermissions !== undefined
          ? parsed.data.customPermissions
          : target.customPermissions;

      const [updated] = await db
        .update(users)
        .set({
          role: nextRole,
          assignedStationIds: nextStations,
          customPermissions: nextCustomPerms,
          tokenVersion: (target.tokenVersion ?? 1) + 1,
        })
        .where(eq(users.id, userId))
        .returning();

      await writeAudit({
        req,
        organizationId: target.organizationId,
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'USER_PERMISSIONS_UPDATED',
        entityType: 'USER',
        entityId: updated.id,
        details: {
          targetEmail: updated.email,
          previousRole: target.role,
          newRole: updated.role,
          assignedStationIds: updated.assignedStationIds,
          customPermissions: updated.customPermissions,
        },
      });

      res.json({ user: mapUser(updated) });
    } catch (error) {
      console.error('Update user permissions failed:', error);
      res.status(500).json({ error: 'Failed to update user role and permissions.' });
    }
  }
);

authRouter.patch(
  '/users/:id/status',
  requireAuth,
  requireCpoStaff,
  requirePermission('manage_users'),
  async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const userId = String(req.params.id || '');
      if (!isValidUuid(userId)) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      if (userId === actor.id) {
        res.status(400).json({ error: 'You cannot change the status of your own account.' });
        return;
      }

      const parsed = updateUserStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status value.' });
        return;
      }

      const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      if (actor.role !== 'PLATFORM_SUPER_ADMIN') {
        if (isPlatformRole(target.role) || target.organizationId !== actor.organizationId) {
          res.status(403).json({ error: 'Cross-tenant or platform user modification denied.' });
          return;
        }
      }

      const [updated] = await db
        .update(users)
        .set({
          status: parsed.data.status,
          ...(parsed.data.status === 'SUSPENDED'
            ? { tokenVersion: (target.tokenVersion ?? 1) + 1 }
            : {}),
        })
        .where(eq(users.id, userId))
        .returning();

      await writeAudit({
        req,
        organizationId: target.organizationId,
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'UPDATE_USER_STATUS',
        entityType: 'USER',
        entityId: updated.id,
        details: { email: updated.email, status: updated.status },
      });

      res.json({ user: mapUser(updated) });
    } catch (error) {
      console.error('Update user status failed:', error);
      res.status(500).json({ error: 'Failed to update user status.' });
    }
  }
);
