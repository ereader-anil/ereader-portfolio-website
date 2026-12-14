# Document 4: PRIME CHARGE CSMS — Developer Maintenance & Operations Guide

**Audience:** Backend, Frontend, DevOps & Field Operations Engineers  
**Maintainer:** Prime Renewables Pvt. Ltd. Engineering  

---

## 1. Local Development & Environment Setup

### 1.1 Prerequisites
- Node.js `>= 22.x` (LTS)
- PostgreSQL `16.x` (or Docker Desktop for `docker-compose.yml`)
- Optional Redis `7.x` (reserved for future horizontal scaling)

### 1.2 Environment Variables (`.env`)
Copy `.env.example` to `.env` and populate secrets securely (never commit `.env`):

| Variable | Required | Description |
|---|---|---|
| `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` | Yes | PostgreSQL application credentials |
| `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` | For migrations | Elevated DB role for Drizzle schema pushes |
| `AUTH_TOKEN_SECRET` | **Required in Prod** | 64-char random hex secret for HMAC-SHA256 bearer & refresh tokens. If omitted, an ephemeral random secret is generated per restart (invalidating active tokens on restart). |
| `CORS_ALLOWED_ORIGINS` | Optional | Comma-separated external origins permitted to call `/api/*` & `/api/v1/*` |
| `PRIME_ADMIN_PASSWORD` | Optional | Server-managed emergency super-admin password (leave empty to use DB scrypt credentials) |
| `APP_URL`, `PORT` | Yes | Public origin & HTTP/WS listening port (`3000`) |
| `VITE_GOOGLE_MAPS_API_KEY` | Optional | Client browser key for optional Maps usage |

### 1.3 Core Commands
```bash
npm install                                           # Install dependencies
npx drizzle-kit push --config=src/db/drizzle.config.ts # Sync PostgreSQL schema
npm run lint                                          # TypeScript strict check (tsc --noEmit)
npm run build                                         # Production Vite SPA build -> dist/
npm test                                              # Run all Vitest unit, OCPP & security tests
npm run start                                         # Start production server (tsx server.ts)
```

---

## 2. Database Maintenance & Schema Migration Workflow

1. All 24 tables are defined in `src/db/schema.ts`.
2. **Never modify or drop columns destructively** on production `charging_sessions`, `payments`, `audit_logs`, or `fleet_operators` without a tested backward-compatible migration and verified database snapshot.
3. For additive schema updates:
   - Edit `src/db/schema.ts`.
   - Generate or push migration via Drizzle Kit (`npx drizzle-kit push --config=src/db/drizzle.config.ts`).
   - Run `npm run lint && npm test` before restarting the server.
4. **Backups & Retention:**
   - Enable automated daily Cloud SQL / `pg_dump` backups with Point-in-Time Recovery (PITR) enabled.
   - Monitor table sizes of `ocpp_messages` and `meter_values`; archive rows older than 90–180 days to cold object storage (GCS/S3) once network throughput grows.

---

## 3. Onboarding Physical Chargers (OCPP 1.6J & 2.0.1)

1. Register the charger in **Chargers & OCPP** (auto-assigns unique ID such as `CHG-KTM-1012` and dual-gun layout: `2×CCS2`, `2×GB/T`, `CCS2+GB/T`, or `GB/T+CCS2`).
2. Configure the charger's CSMS WebSocket URL:
   - `wss://<production-domain>/ocpp/<CHARGER_CODE>`
   - Set OCPP subprotocol to `ocpp1.6` or `ocpp2.0.1` matching the charger's firmware.
3. **Strongly Recommended (OCPP Security Profile 2):** Provision a charger Basic Auth password hash (`scrypt:...`) into `chargers.configJson.BasicAuthPasswordHash` and configure the matching Basic Auth password on the charger hardware so unauthorized devices cannot impersonate `<CHARGER_CODE>`.
4. Verify `BootNotification` -> `Accepted`, `StatusNotification`, and periodic `Heartbeat` frames in **OCPP 1.6J / 2.0.1 Logs**.

---

## 4. Monitoring, Logging & Incident Troubleshooting

### 4.1 Health & Diagnostics Endpoints
- `GET /api/v1/health` — Returns HTTP `200`, current timestamp, and live `connectedOcppChargers` count.
- `GET /api/v1/docs` — Live OpenAPI 3.0.3 API catalog.

### 4.2 Common Operational Issues & Fixes

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Charger stuck `OFFLINE` in UI | Wrong WebSocket URL, subprotocol mismatch, or Basic Auth password mismatch | Inspect server logs for `[OCPP]` close codes (`1008` = unknown ID or auth fail); verify `chargerCode` matches URL path exactly (case-sensitive). |
| Mobile users logged out after server restart | `AUTH_TOKEN_SECRET` env var not set | Generate a persistent 32-byte hex secret (`openssl rand -hex 32`) and set `AUTH_TOKEN_SECRET` in production secrets manager. |
| HTTP `429 RATE_LIMIT_EXCEEDED` on login | Brute-force guard triggered (>20 req/min/IP) or reverse proxy IP forwarding misconfigured | Verify `X-Forwarded-For` header from load balancer (`app.set('trust proxy', 1)` is enabled in `server.ts`). |
| `CUSTOMER` token gets `403 CPO_STAFF_REQUIRED` | Mobile client calling a CPO admin route (`/api/v1/stations` instead of `/api/v1/mobile/stations`) | Switch mobile client to `/api/v1/mobile/*` endpoints. |
| Remote command returns `TIMEOUT` | Charger did not reply with `CALLRESULT` within 8 seconds | Check cellular signal at station, inspect OCPP terminal logs for dropped connection, or wait for 60s watchdog to refresh status. |
| OCPP 2.0.1 `TransactionEvent` rejected with `CALLERROR` | Firmware sending string `value` in `sampledValue` (1.6J format) on a `2.0.1` connection | Verify charger firmware protocol setting; switch subprotocol to `ocpp1.6` if charger speaks 1.6J JSON. |

---

## 5. Production Deployment Checklist

- [ ] Set persistent, high-entropy `AUTH_TOKEN_SECRET` in secret manager.
- [ ] Configure `CORS_ALLOWED_ORIGINS` with exact production frontend origins (no wildcards).
- [ ] Terminate TLS 1.2+/1.3 at load balancer / reverse proxy (Nginx, Cloud Run, GCP Load Balancer) with WebSocket upgrade pass-through (`Upgrade` & `Connection` headers + idle timeout >= 300s).
- [ ] Verify PostgreSQL SSL/TLS encryption in transit and restricted VPC/firewall access.
- [ ] Run `npm run lint && npm run build && npm test` in CI before deploying container image.
- [ ] Rotate any default/initial admin credentials and review `/api/v1/audit-logs` periodically.

---

## 6. Scaling Roadmap for Multi-Instance Production

When running more than one Node.js container behind a load balancer:
1. **Sticky Sessions / Redis OCPP Routing:** Route OCPP WebSocket connections and publish outbound remote commands over Redis Pub/Sub so any API replica can reach a charger connected to another replica.
2. **Distributed Rate Limiting:** Swap the in-memory Map in `src/server/middleware/security.ts` for a Redis sliding-window store (`INCR` + `EXPIRE`).
3. **Structured JSON Logging & Telemetry:** Forward stdout logs to Google Cloud Logging / Datadog / Grafana Loki and attach Prometheus metrics for connected chargers, OCPP error rates, and billing reconciliation latency.
