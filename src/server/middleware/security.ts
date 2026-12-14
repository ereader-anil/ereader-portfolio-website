/**
 * @fileoverview Centralized HTTP & WebSocket security middleware for PRIME CHARGE CSMS.
 *
 * Provides:
 * - Configurable CORS allowlist middleware supporting mobile native clients and allowed web origins.
 * - Security response headers preserving iframe preview compatibility.
 * - Bounded, TTL-evicting in-memory rate limiters (preventing brute-force attacks and Map memory leaks).
 * - Per-IP WebSocket upgrade burst limiter protecting PostgreSQL from connection storms.
 * - Standardized JSON API error responses and Express global error handler.
 */

import crypto from 'crypto';
import net from 'net';
import type { NextFunction, Request, Response } from 'express';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Validates whether a string is a RFC-4122 UUID.
 * Used before querying PostgreSQL `uuid` columns to return HTTP 400 instead of DB syntax errors.
 */
export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Returns true if an IPv4 address belongs to loopback, link-local, cloud metadata,
 * private RFC-1918, CGNAT, or reserved ranges that must never be contacted via user-supplied URLs.
 */
export function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC-1918)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC-1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC-1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a >= 224) return true; // multicast / reserved
  return false;
}

/**
 * Validates an external URL against SSRF (Server-Side Request Forgery) and protocol smuggling.
 * Blocks loopback, RFC-1918 private networks, cloud metadata endpoints (169.254.169.254,
 * metadata.google.internal), IPv6 ULA/link-local, and embedded URL credentials.
 */
export function isSafePublicUrl(
  rawUrl: string,
  options?: { requireHttps?: boolean; allowRtsp?: boolean }
): { valid: boolean; reason?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 2048) {
    return { valid: false, reason: 'URL is empty or exceeds maximum length.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'URL is malformed.' };
  }

  const allowedProtocols = options?.requireHttps
    ? ['https:']
    : options?.allowRtsp
      ? ['https:', 'http:', 'rtsp:', 'rtsps:']
      : ['https:', 'http:'];

  if (!allowedProtocols.includes(parsed.protocol)) {
    return {
      valid: false,
      reason: options?.requireHttps
        ? 'Only HTTPS URLs are permitted.'
        : `Unsupported URL protocol: ${parsed.protocol}`,
    };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Embedded credentials in URLs are not permitted.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    return { valid: false, reason: 'URL hostname is missing.' };
  }

  const blockedHostnames = new Set([
    'localhost',
    'localhost.localdomain',
    'metadata.google.internal',
    'metadata.goog',
    'instance-data',
    '169.254.169.254',
    '0.0.0.0',
  ]);
  if (
    blockedHostnames.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    return { valid: false, reason: 'Internal or loopback hostnames are blocked (SSRF protection).' };
  }

  // Block integer/hex/octal obfuscated IP literals (e.g. http://2130706433 or http://0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(hostname)) {
    return { valid: false, reason: 'Obfuscated numeric IP hostnames are not permitted.' };
  }

  const ipVersion = net.isIP(hostname);
  if (ipVersion === 4) {
    if (isPrivateOrReservedIpv4(hostname)) {
      return { valid: false, reason: 'Private, loopback, or metadata IPv4 addresses are blocked.' };
    }
  } else if (ipVersion === 6) {
    const norm = hostname.toLowerCase();
    // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
    if (norm.startsWith('::ffff:')) {
      const mapped = norm.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4 && isPrivateOrReservedIpv4(mapped)) {
        return { valid: false, reason: 'Private IPv4-mapped IPv6 addresses are blocked.' };
      }
      if (mapped.includes(':')) {
        return { valid: false, reason: 'Hex IPv4-mapped IPv6 addresses are blocked.' };
      }
    }
    if (
      norm === '::1' ||
      norm === '::' ||
      norm.startsWith('fc') ||
      norm.startsWith('fd') ||
      norm.startsWith('fe8') ||
      norm.startsWith('fe9') ||
      norm.startsWith('fea') ||
      norm.startsWith('feb')
    ) {
      return { valid: false, reason: 'Loopback, ULA, or link-local IPv6 addresses are blocked.' };
    }
  }

  return { valid: true };
}

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|authorization|apikey|api_key|privatekey|private_key|mfaSecret|keyCode|basicAuth|cvv|cardNumber)/i;

/**
 * Recursively redacts sensitive fields (passwords, tokens, secrets, authorization headers)
 * before writing structured payloads to application or audit logs.
 */
export function sanitizeLogObject<T>(input: T, depth = 0): T {
  if (depth > 6 || input === null || input === undefined) return input;
  if (typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeLogObject(item, depth + 1)) as unknown as T;
  }
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      output[key] = '[REDACTED]';
    } else if (value && typeof value === 'object') {
      output[key] = sanitizeLogObject(value, depth + 1);
    } else {
      output[key] = value;
    }
  }
  return output as T;
}

/**
 * Computes and verifies an eSewa v2 HMAC-SHA256 signature in constant time.
 * Signature input follows eSewa's signed_field_names order (e.g. "total_amount,transaction_uuid,product_code").
 */
export function computeEsewaHmacSignature(
  fields: Record<string, string | number>,
  signedFieldNames: string,
  secretKey: string
): string {
  const message = signedFieldNames
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => `${name}=${fields[name] ?? ''}`)
    .join(',');
  return crypto.createHmac('sha256', secretKey).update(message, 'utf8').digest('base64');
}

export function verifyEsewaHmacSignature(params: {
  fields: Record<string, string | number>;
  signedFieldNames: string;
  signature: string;
  secretKey: string;
}): boolean {
  if (!params.secretKey || !params.signature || !params.signedFieldNames) return false;
  const expected = computeEsewaHmacSignature(
    params.fields,
    params.signedFieldNames,
    params.secretKey
  );
  const a = Buffer.from(params.signature.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Standardized JSON error envelope compatible with both the existing web SPA (`error` field)
 * and mobile/v1 API consumers (`code`, `timestamp`, optional `details`).
 */
export function sendApiError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  res.status(status).json({
    error: message,
    code,
    timestamp: new Date().toISOString(),
    ...(details !== undefined ? { details } : {}),
  });
}

/**
 * Parses allowed CORS origins from the `CORS_ALLOWED_ORIGINS` environment variable
 * (comma-separated list) combined with `APP_URL`.
 */
export function getAllowedCorsOrigins(): Set<string> {
  const allowed = new Set<string>();
  const raw = [process.env.CORS_ALLOWED_ORIGINS || '', process.env.APP_URL || '']
    .join(',')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  for (const origin of raw) {
    try {
      const parsed = new URL(origin);
      allowed.add(parsed.origin);
    } catch {
      // Ignore malformed origin entries in env configuration
    }
  }
  return allowed;
}

/**
 * CORS allowlist middleware for REST endpoints.
 * - Native iOS/Android mobile apps typically omit the `Origin` header and pass through cleanly.
 * - Browser cross-origin requests are permitted only when matching the same host or `CORS_ALLOWED_ORIGINS`.
 */
export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin) {
    const allowed = getAllowedCorsOrigins();
    const requestHost = req.headers.host;
    let isSameHost = false;
    if (requestHost) {
      try {
        isSameHost = new URL(origin).host === requestHost;
      } catch {
        isSameHost = false;
      }
    }

    if (isSameHost || allowed.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, Idempotency-Key, X-Requested-With, X-Client-Platform, X-App-Version'
      );
      res.setHeader('Access-Control-Max-Age', '600');
    } else if (req.method === 'OPTIONS') {
      sendApiError(res, 403, 'CORS_ORIGIN_DENIED', 'Origin is not permitted by CORS policy.');
      return;
    }
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

/**
 * Enforces HTTPS in production when `ENFORCE_HTTPS=true` is configured behind a TLS-terminating
 * reverse proxy (checks `x-forwarded-proto` or TLS socket). Exempts `/api/health` liveness probes.
 */
export function httpsEnforcementMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (process.env.ENFORCE_HTTPS !== 'true' || process.env.NODE_ENV !== 'production') {
    next();
    return;
  }
  if (req.path === '/api/health' || req.path === '/api/v1/health') {
    next();
    return;
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isHttps = req.secure || forwardedProto === 'https';
  if (!isHttps) {
    if (req.path.startsWith('/api')) {
      sendApiError(res, 426, 'HTTPS_REQUIRED', 'HTTPS is required for API communication.');
      return;
    }
    const host = req.headers.host;
    if (host) {
      res.redirect(301, `https://${host}${req.originalUrl}`);
      return;
    }
    sendApiError(res, 426, 'HTTPS_REQUIRED', 'HTTPS is required.');
    return;
  }
  next();
}

/**
 * Applies defensive HTTP security headers while preserving AI Studio iframe compatibility
 * (intentionally avoids `X-Frame-Options: DENY`).
 */
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' ws: wss: https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://*.tile.openstreetmap.org; object-src 'none'; base-uri 'self'; form-action 'self'"
  );
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  /** Sliding/fixed window duration in milliseconds. */
  windowMs: number;
  /** Maximum permitted requests per key within `windowMs`. */
  maxRequests: number;
  /** Human-readable error message returned on HTTP 429. */
  message: string;
  /** Maximum distinct keys retained in memory before forced eviction of expired/oldest buckets. */
  maxBuckets?: number;
}

/**
 * Creates a bounded, memory-safe in-memory rate limiter with periodic TTL cleanup.
 * In multi-instance production deployments, replace or back this store with Redis.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, RateBucket>();
  const maxBuckets = options.maxBuckets ?? 10000;
  let lastSweepAt = Date.now();

  const sweepExpired = (now: number) => {
    if (now - lastSweepAt < options.windowMs && buckets.size < maxBuckets) return;
    lastSweepAt = now;
    for (const [k, b] of buckets.entries()) {
      if (now >= b.resetAt) {
        buckets.delete(k);
      }
    }
    // Hard cap safeguard against IP-spray memory exhaustion
    if (buckets.size >= maxBuckets) {
      const overflow = buckets.size - Math.floor(maxBuckets * 0.8);
      let removed = 0;
      for (const key of buckets.keys()) {
        buckets.delete(key);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  };

  const check = (key: string): { allowed: boolean; remaining: number; resetAt: number } => {
    const now = Date.now();
    sweepExpired(now);

    const existing = buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      const resetAt = now + options.windowMs;
      buckets.set(key, { count: 1, resetAt });
      return { allowed: true, remaining: Math.max(0, options.maxRequests - 1), resetAt };
    }

    existing.count += 1;
    const allowed = existing.count <= options.maxRequests;
    const remaining = Math.max(0, options.maxRequests - existing.count);
    return { allowed, remaining, resetAt: existing.resetAt };
  };

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const result = check(key);
    const retryAfterSec = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));

    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(retryAfterSec));
      sendApiError(res, 429, 'RATE_LIMIT_EXCEEDED', options.message);
      return;
    }
    next();
  };

  return {
    middleware,
    check,
    reset: () => buckets.clear(),
    size: () => buckets.size,
  };
}

/** Strict brute-force limiter for authentication & token refresh endpoints (20 req/min/IP). */
export const authRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  message: 'Too many authentication requests. Please wait one minute before retrying.',
});

/** General API limiter protecting all `/api` and `/api/v1` endpoints (300 req/min/IP). */
export const generalApiRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 300,
  message: 'API rate limit exceeded. Please slow down your requests.',
});

/** WebSocket upgrade flood limiter (60 upgrades/min/IP) protecting OCPP & live WS handshakes. */
export const wsUpgradeRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  message: 'Too many WebSocket connection attempts.',
});

/**
 * Express terminal error-handling middleware.
 * Catches malformed JSON bodies (`SyntaxError`) and unhandled route exceptions
 * without leaking internal stack traces to API callers.
 */
export function globalErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (res.headersSent) return;

  if (err instanceof SyntaxError && 'body' in err) {
    sendApiError(res, 400, 'INVALID_JSON', 'Request body contains malformed JSON.');
    return;
  }

  console.error('[PRIME CSMS] Unhandled API error:', err);
  sendApiError(res, 500, 'INTERNAL_SERVER_ERROR', 'An unexpected server error occurred.');
}
