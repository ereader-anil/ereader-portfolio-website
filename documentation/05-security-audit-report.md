# Document 5: PRIME CHARGE CSMS — Cybersecurity Audit Report

**Audit Scope:** Full-Stack Codebase (`server.ts`, `src/server/**`, `src/db/**`, `src/lib/**`, `package.json`, `Dockerfile`, `docker-compose.yml`)  
**Audit Date:** 2026-12-11  
**Baseline Status:** All identified High & Medium code-level vulnerabilities remediated and verified without altering web UI or database schema.  

---

## 1. Executive Summary

A full-codebase security audit was conducted across authentication, authorization, multi-tenant isolation, API input handling, WebSocket gateways (OCPP & `/ws/live`), billing/wallet operations, rate limiting, HTTP security headers, and third-party dependencies.

- **Critical / High Issues Found & Fixed:** 4
- **Medium Issues Found & Fixed:** 6
- **Low / Operational Hardening Items Fixed:** 3
- **Remaining External / Infrastructure Prerequisites Documented:** 5 (dependency advisories, production TLS/mTLS, OCPP Security Profile 3 certificates, Redis-backed rate limiting, live payment gateway webhooks)

---

## 2. Vulnerability Register & Remediation Verification

| ID | Risk Level | Component | Finding Description | Remediation Implemented | Verification Status |
|---|---|---|---|---|---|
| **SEC-01** | **CRITICAL** | `src/server/routes/businessRoutes.ts`, `operationsRoutes.ts` | **Broken Function-Level Access Control (`CUSTOMER` -> CPO Admin):** Self-registered EV drivers (`CUSTOMER` role) share `organizationId = PRIME-RENEW`, allowing `resolveTenantScope()` to pass on CPO endpoints. A `CUSTOMER` could list all customers, credit any customer's wallet up to NPR 500,000 (`POST /customers/:id/wallet-topup`), forge `COMPLETED` payments (`POST /payments`), view financial margins, read OCPP logs, and view audit logs. | Added `isCpoStaff()` and `requireCpoStaff` middleware in `src/server/auth.ts` and enforced it on all CPO operational, financial, customer-management, fleet, OCPP, simulator, maintenance, notification, and audit endpoints. Enforced `canManageFinance`/`canManageOperations` on wallet top-up, customer creation, and payment recording, and `canManageMaintenance` on fault resolution. | **FIXED & VERIFIED** (Unit tests in `security-and-mobile.test.ts` prove HTTP `403 CPO_STAFF_REQUIRED`) |
| **SEC-02** | **HIGH** | `src/server/routes/operationsRoutes.ts` | **Broken Object-Level Authorization (BOLA/IDOR) on Sessions:** `POST /sessions/:id/stop`, `GET /sessions/:id/meter-values`, and `POST /sessions` contained `if (!scope.allowed && role !== 'CUSTOMER')`, allowing any `CUSTOMER` to stop another customer's active charging session across any organization, read other drivers' live meter telemetry, or start sessions billed to another `customerId`. | Replaced the bypass with strict ownership verification: when `role === 'CUSTOMER'`, the handler resolves the caller's own `customers` row by email and enforces `session.customerId === myCust.id` (returning HTTP `403` otherwise) and forces `customerId` on session start to the caller's own customer ID. | **FIXED & VERIFIED** |
| **SEC-03** | **HIGH** | `src/server/routes/operationsRoutes.ts` | **Unrestricted Simulator Mutation Endpoints:** `POST /simulator/disconnect`, `/start-session`, `/stop-session`, `/fault`, and `/clear-fault` checked only `requireAuth` without `canManageOperations()`, permitting non-operations roles or `CUSTOMER` accounts to disconnect chargers or inject hardware faults. | Added explicit `canManageOperations(req.authUser!.role)` checks (HTTP `403` on unauthorized roles) on all 5 simulator control routes. | **FIXED & VERIFIED** |
| **SEC-04** | **HIGH** | `server.ts`, `src/server/ocpp/gateway.ts` | **Live WebSocket Privilege Leakage & Inactive User Bypass (`/ws/live`):** `/ws/live` accepted tokens without checking `dbUser.status === 'ACTIVE'` (allowing suspended accounts to keep streaming) and broadcast CPO-wide operational frames (`OCPP_MESSAGE`, `COMMAND_UPDATE`, `FAULT_ALERT`, and other customers' sessions) to `CUSTOMER` sockets. | Enforced `dbUser.status === 'ACTIVE'` during `/ws/live` upgrade handshake; added `role` and `customerId` tracking on `LiveSubscriber`; restricted `CUSTOMER` clients in `ocppGateway.broadcast()` strictly to public `CONNECTOR_STATUS` and their own `SESSION_STARTED`/`METER_VALUE`/`SESSION_STOPPED` events. Added `Authorization` header and `Sec-WebSocket-Protocol` token transport to avoid leaking mobile tokens in URL query strings. | **FIXED & VERIFIED** (Unit test in `security-and-mobile.test.ts` verifies strict event isolation) |
| **SEC-05** | **MEDIUM** | `src/server/routes/authRoutes.ts` | **Password Change Bypass Without Current Password:** `POST /auth/change-password` verified `currentPassword` only if the caller supplied it (`if (passwordHash && parsed.data.currentPassword)`). A hijacked session could overwrite a password by omitting `currentPassword`. | Updated handler to require and verify `currentPassword` whenever `rows[0].passwordHash` is set and `mustChangePassword` is `false`. | **FIXED & VERIFIED** |
| **SEC-06** | **MEDIUM** | `src/server/routes/authRoutes.ts` | **Timing Side-Channel on `PRIME_ADMIN_PASSWORD`:** Server-side env password used plain `===` string comparison. | Implemented `timingSafeStringEqual()` in `src/server/auth.ts` comparing SHA-256 digests with `crypto.timingSafeEqual` (constant-time regardless of length). | **FIXED & VERIFIED** |
| **SEC-07** | **MEDIUM** | `server.ts`, `src/server/middleware/security.ts` | **WebSocket Frame Exhaustion & Upgrade Flood Risk:** `ocppWss` and `liveWss` had no `maxPayload` cap and no per-IP upgrade throttle, allowing multi-megabyte WS payloads or handshake floods to exhaust Node.js memory and PostgreSQL connections. | Set `maxPayload: 256 * 1024` on `ocppWss`, `maxPayload: 64 * 1024` on `liveWss`, added `wsUpgradeRateLimiter` (60 upgrades/min/IP), and enforced max `chargerCode` length (48 chars). | **FIXED & VERIFIED** |
| **SEC-08** | **MEDIUM** | `server.ts`, `src/server/middleware/security.ts` | **Unbounded In-Memory Rate Limiter & Permissive Login Limit:** Original `rateBuckets` Map never evicted expired entries (memory leak risk under IP rotation), permitted 60 login attempts/min, and did not rate-limit general REST endpoints. | Created bounded, TTL-sweeping `createRateLimiter` (`maxBuckets: 10000`) with `X-RateLimit-*` & `Retry-After` headers: tightened auth endpoints to `20 req/min/IP` and added general API limiter at `300 req/min/IP`. | **FIXED & VERIFIED** (Unit + live HTTP tests) |
| **SEC-09** | **MEDIUM** | `server.ts`, `src/server/middleware/security.ts` | **Missing CORS Allowlist & Server Banner Disclosure:** No configurable CORS middleware for mobile/cross-origin clients, `X-Powered-By: Express` exposed framework version, and malformed JSON bodies returned default Express HTML errors. | Disabled `x-powered-by`, added `corsMiddleware` (`CORS_ALLOWED_ORIGINS` + same-host allowlist + `OPTIONS` preflight), added `Permissions-Policy` & production HSTS headers, and mounted JSON `globalErrorHandler`. | **FIXED & VERIFIED** (Live curl verification) |
| **SEC-10** | **MEDIUM** | `operationsRoutes.ts`, `businessRoutes.ts`, `authRoutes.ts` | **Unvalidated UUID Path Parameters:** Malformed `:id` params reached PostgreSQL queries and triggered unhandled 500 database syntax errors instead of clean 400 responses. | Added `isValidUuid()` validation on `:id` routes across `authRoutes`, `operationsRoutes`, `businessRoutes`, and `mobileRoutes`. | **FIXED & VERIFIED** (Live HTTP `400` check) |
| **SEC-11** | **LOW** | `src/server/ocpp/gateway.ts` | **Stale Half-Open OCPP Sockets:** Silent cellular/WAN disconnects left chargers stuck `ONLINE` in memory and PostgreSQL. | Added 60-second WebSocket ping/pong & 180-second idle termination watchdog (`ocppGateway.startWatchdog()`). | **FIXED & VERIFIED** |
| **SEC-12** | **LOW** | `src/server/auth.ts`, `authRoutes.ts` | **Missing Refresh Token Mechanism for Mobile Clients:** 12-hour access tokens had no refresh path, encouraging insecure credential caching on mobile devices. | Added independent `pc_ref.*` HMAC-SHA256 refresh tokens (distinct HMAC key namespace + `typ: 'refresh'`) with `POST /api/v1/auth/refresh` rotating tokens and checking DB `status === 'ACTIVE'`. | **FIXED & VERIFIED** |
| **SEC-13** | **LOW** | `src/server/ocpp/gateway.ts` | **Simulated/Demo Flag Hardcoded on Real OCPP Sessions & Faults:** `startInternalSession` and `recordFault` hardcoded `isSimulated: true, isDemo: true` even for physical chargers. | Propagated actual `charger.isSimulated` and `charger.isDemo` flags from PostgreSQL `chargers` row into `ConnectedCharger`, sessions, and faults. | **FIXED & VERIFIED** |

---

## 3. Existing Security Strengths Verified

- **SQL Injection Defense:** 100% of database queries use Drizzle ORM parameterized builders (`eq`, `and`, `inArray`, `gte`, `lte`) — zero raw interpolated SQL strings found.
- **Password Cryptography:** Local passwords and corporate fleet operator passwords use Node.js `crypto.scryptSync` with 16-byte random per-user salts and `crypto.timingSafeEqual`.
- **Client Token Storage:** Web frontend (`src/lib/api.ts`) stores bearer tokens strictly in JavaScript module memory (zero `localStorage` or `sessionStorage` token exposure).
- **OCPP Privacy Redaction:** `sanitizeOcppPayloadForLogging()` redacts `KeyCode` tokens (OCPP 2.0.1 C04.FR.04) and `BasicAuthPassword` (A01.FR.08) before writing to `ocpp_messages` or broadcasting over `/ws/live`.
- **Step-Up Corporate Fleet Authorization:** Adding or removing corporate fleet members requires administrator password re-verification (or SSO email confirmation) + mandatory audit reason written to `audit_logs`.
- **Safe URL Validation:** Station live camera URLs are validated with strict protocol allowlist (`http:`, `https:`, `rtsp:`, `rtsps:`), preventing `javascript:` URI injection.

---

## 4. Third-Party Dependency Audit (`bun audit`)

Executed on 2026-12-11 against `bun.lock`:

| Package | Advisory | Severity | Dependency Chain | Assessment & Action |
|---|---|---|---|---|
| `@grpc/grpc-js` (`1.9.16`, `1.14.7`) | `GHSA-m9gg-hp2v-232j` (`<1.13.6`), `GHSA-f596-whhp-79r4` | High / Low (transitive) | `firebase` / `firebase-admin` -> `@google-cloud/firestore` -> `google-gax` | PRIME CHARGE uses Cloud SQL PostgreSQL (not gRPC Firestore) and Firebase Admin strictly for HTTPS REST ID-token verification. Upgrade `firebase` & `firebase-admin` during next scheduled dependency maintenance window and verify build. |
| `esbuild` (`0.18.20` via `drizzle-kit`, `0.25.12` via `vite`, `0.28.2` via `tsx`) | `GHSA-67mh-4wv8-2f99` (`<=0.24.2`, dev server CORS) | Moderate (dev tooling only) | `drizzle-kit` -> `esbuild@0.18.20` | Affects only `esbuild serve` development server; **not** used at runtime in production Node.js server. Upgrade `drizzle-kit` in next tooling cycle. |

---

## 5. Remaining Production Security Prerequisites (Outside Application Code)

1. **Mandatory Persistent `AUTH_TOKEN_SECRET`:** Configure a 256-bit random secret in production secrets manager (e.g., GCP Secret Manager).
2. **TLS 1.2+/1.3 Termination (`HTTPS` & `WSS`):** Enforce HTTPS and `wss://` at the edge reverse proxy/load balancer for both REST APIs and physical charger `/ocpp/:chargerCode` connections.
3. **OCPP Security Profile 2 & 3:** Enforce per-charger `BasicAuthPasswordHash` on every physical charger in production; implement client-certificate (mTLS) verification at the TLS terminator if Security Profile 3 is contractually required by hardware OEMs.
4. **Live Payment Gateway Webhooks:** Never enable client-controlled payment outcomes for drivers; implement server-verified eSewa/Khalti/ConnectIPS webhooks before public mobile launch.
5. **Distributed Rate Limiting:** Migrate in-memory rate limiters to Redis before scaling beyond 1 backend container replica.
