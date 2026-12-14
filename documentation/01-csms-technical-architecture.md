# Document 1: PRIME CHARGE CSMS — Technical Architecture

**Organization:** Prime Renewables Pvt. Ltd. (Nepal)  
**Platform:** PRIME CHARGE EV Charging Station Management System (CSMS)  
**Document Version:** 1.1.0 (Post-Audit & Mobile-Readiness Baseline)  
**Last Verified:** 2026-12-11  

---

## 1. System Overview & Architectural Topology

PRIME CHARGE CSMS is a multi-tenant, full-stack Electric Vehicle Charging Station Management System engineered for Nepal's commercial DC fast-charging and corporate fleet corridors. It combines a single-page React 19 administrative console, a modular Express 5 TypeScript backend, a dual-version OCPP WebSocket gateway (`ocpp1.6` & `ocpp2.0.1`), a live monitoring WebSocket broadcaster (`/ws/live`), and a PostgreSQL relational database managed via Drizzle ORM.

```text
+---------------------------+        +---------------------------+        +---------------------------+
|  Web Admin Console (SPA)  |        |  Future Mobile App        |        |  Physical / Sim Chargers  |
|  React 19 + Tailwind CSS  |        |  (iOS / Android EV App)   |        |  CCS2 / GB/T / Type 2     |
+-------------+-------------+        +-------------+-------------+        +-------------+-------------+
              | HTTPS REST (/api/*)                | HTTPS REST (/api/v1/mobile/*)      | WSS / WS
              | WSS (/ws/live)                     | WSS (/ws/live - isolated)          | /ocpp/:chargerCode
              v                                    v                                    v
+-----------------------------------------------------------------------------------------------------+
|                    PRIME CHARGE Unified Node.js / Express 5 Server (Port 3000)                      |
|  +-----------------------------------------------------------------------------------------------+  |
|  | Security Layer: Helmet/Headers | CORS Allowlist | Bounded TTL Rate Limiters | Global Errors   |  |
|  +-----------------------------------------------------------------------------------------------+  |
|  | REST Routers (Dual-mounted at /api & /api/v1):                                                |  |
|  |   authRoutes.ts  |  operationsRoutes.ts  |  businessRoutes.ts  |  mobileRoutes.ts             |  |
|  +-----------------------------------------------------------------------------------------------+  |
|  | Real-Time & Domain Engines:                                                                   |  |
|  |   ocppGateway (OCPP 1.6J + 2.0.1 Ed.4 + Validator + Ping/Pong Watchdog)                       |  |
|  |   billing.ts (NPR ToD Tariff, Fixed/Service Fees, 13% VAT, 480 kW DLM Allocator)              |  |
|  |   simulator.ts (Real WebSocket OCPP 1.6J / 2.0.1 Charger Simulator)                           |  |
|  +-----------------------------------------------------------------------------------------------+  |
+--------------------------------------------------+--------------------------------------------------+
                                                   | Drizzle ORM (Parameterized SQL)
                                                   v
                                    +-----------------------------+
                                    | PostgreSQL 16 (Cloud SQL)   |
                                    | 24 Relational Tables        |
                                    +-----------------------------+
```

---

## 2. Technology Stack

| Layer | Technology | Version (from `package.json`) | Purpose |
|---|---|---|---|
| Frontend UI | React, TypeScript, Tailwind CSS v4 | React `19.0.0`, TS `5.8.2`, TW `4.1.14` | Multi-module CPO operations console |
| Charts & PDFs | Recharts, jsPDF, jspdf-autotable, Lucide | Recharts `3.8.1`, jsPDF `4.2.1` | Analytics visualizations & Nepal PAN/VAT PDF invoices |
| Build Tooling | Vite, tsx, Vitest | Vite `6.2.0`, tsx `4.21.0`, Vitest `4.1.2` | SPA bundling, TypeScript runtime, automated tests |
| Backend Runtime | Node.js, Express, `ws`, Zod | Express `4.21.2`, `ws 8.20.0`, Zod `4.3.6` | REST API, OCPP WebSocket gateway, schema validation |
| Database & ORM | PostgreSQL 16 (Cloud SQL), Drizzle ORM | `pg 8.20.3`, `drizzle-orm 0.45.1` | ACID relational storage & schema migrations |
| Identity Provider | Firebase Auth / `firebase-admin` + Local HMAC | `firebase 12.11.0`, `firebase-admin 13.7.0` | Google SSO + local scrypt/HMAC bearer & refresh tokens |
| Containerization | Docker Multi-Stage + `docker-compose.yml` | Node 22 Alpine, Postgres 16, Redis 7 | Self-hosted/cloud container deployment |

---

## 3. Repository & Module Structure

```text
/
├── server.ts                          # Unified HTTP/REST/WebSocket server entrypoint (port 3000)
├── src/
│   ├── App.tsx                        # Main React SPA router & state shell
│   ├── context/
│   │   ├── AuthContext.tsx            # In-memory auth session & tenant selector context
│   │   └── ThemeContext.tsx           # Light/Dark theme persistence
│   ├── lib/
│   │   ├── api.ts                     # In-memory Bearer token fetch wrapper & /ws/live client
│   │   ├── firebase.ts                # Client Firebase Auth SDK bootstrap
│   │   ├── firebase-admin.ts          # Server Firebase Admin ID token verifier
│   │   ├── format.ts                  # NST (UTC+05:45) date & NPR currency formatters
│   │   └── pdfReports.ts              # Station analytics, Fleet & Customer VAT PDF generators
│   ├── components/
│   │   ├── AuthScreen.tsx             # CPO login & first-run bootstrap screen
│   │   ├── Layout.tsx                 # Fixed collapsible drawer + compact top header
│   │   └── modules/                   # 11 operational UI modules (Dashboard, Stations, Chargers,
│   │                                  # OCPP Terminal Logs, LiveChargerCard, Simulator,
│   │                                  # Sessions/Billing, Customers/Fleets, BillingModals,
│   │                                  # Financial/Energy, AddAdmin)
│   ├── db/
│   │   ├── index.ts                   # PostgreSQL pg.Pool & Drizzle client
│   │   ├── schema.ts                  # 24 relational tables (organizations .. fleet_operators)
│   │   ├── seed.ts                    # Idempotent initial Prime Renewables seed data
│   │   └── drizzle.config.ts          # Drizzle Kit migration config
│   └── server/
│       ├── auth.ts                    # scrypt KDF, HMAC access/refresh tokens, RBAC helpers
│       ├── billing.ts                 # Nepal NPR tariff/VAT calculator & 480 kW DLM engine
│       ├── openapi.ts                 # OpenAPI 3.0.3 JSON specification & HTML viewer
│       ├── middleware/
│       │   └── security.ts            # CORS allowlist, headers, bounded TTL rate limiters, errors
│       ├── ocpp/
│       │   ├── types.ts               # OCPP frames, error codes, broadcast types, capability matrix
│       │   ├── validator.ts           # Strict OCPP 1.6J & 2.0.1 Ed.4 Zod validators & redaction
│       │   ├── gateway.ts             # OCPP WebSocket server, message handlers, ping/pong watchdog
│       │   └── simulator.ts           # Real WebSocket OCPP 1.6J / 2.0.1 charge point simulator
│       ├── routes/
│       │   ├── authRoutes.ts          # Login, register, refresh, bootstrap, orgs, users
│       │   ├── operationsRoutes.ts    # Dashboard, stations, chargers, OCPP, simulator, sessions
│       │   ├── businessRoutes.ts      # Customers, fleets, tariffs, payments, energy, maintenance
│       │   └── mobileRoutes.ts        # Versioned mobile EV driver REST endpoints (/api/v1/mobile/*)
│       └── __tests__/                 # Vitest unit, OCPP conformance, security & mobile tests
└── documentation/                     # Complete technical documentation suite
```

---

## 4. Database Schema Architecture (24 Tables)

All tables reside in PostgreSQL (`src/db/schema.ts`) using UUID primary keys and strict foreign-key cascades:

1. **Identity & Multi-Tenancy:** `organizations`, `users`, `audit_logs`, `notifications`
2. **Station & Charger Infrastructure:** `stations`, `power_cabinets`, `chargers`, `connectors`
3. **Customers, Vehicles & Corporate Fleets:** `fleets`, `fleet_operators`, `customers`, `vehicles`, `rfid_tokens`
4. **Charging & Telemetry:** `charging_sessions`, `meter_values`, `ocpp_messages`, `remote_commands`
5. **Commercial & Financial:** `tariffs`, `payments`
6. **Energy & Load Management:** `energy_meters`, `energy_readings`, `load_profiles`
7. **Operations & Maintenance:** `faults`, `maintenance_tickets`

**Key Data-Integrity Design Patterns:**
- **Immutable Tariff Snapshots:** Every `charging_sessions` row stores a `tariff_snapshot` JSONB copy of the active tariff at session start so future tariff edits never alter historical VAT bills.
- **Multi-Operator Corporate Fleets:** `fleet_operators` stores per-driver phone credentials (`passwordHash` via scrypt) linked 1:1 with a `customers` row (`fleetId` set), enabling individual operation while automatically consolidating billing into parent fleet daily/monthly/yearly VAT reports.
- **Multi-Tenant Partitioning:** Every domain table carries `organization_id` and is enforced server-side via `resolveTenantScope()`.

---

## 5. Authentication, Authorization & Real-Time Data Flow

### 5.1 Authentication Flows
- **CPO Web Staff:** Authenticate via Firebase Google SSO or `POST /api/auth/login`. Access tokens are held strictly in browser memory (`src/lib/api.ts`)—never stored in `localStorage` or `sessionStorage`.
- **Mobile EV Drivers:** Authenticate via `POST /api/v1/auth/login` or `POST /api/v1/auth/register`, receiving a 12-hour bearer access token (`pc.*`) and a 30-day refresh token (`pc_ref.*`). Drivers rotate tokens seamlessly via `POST /api/v1/auth/refresh`.
- **OCPP Chargers:** Connect to `wss://<host>/ocpp/<chargerCode>` with negotiated subprotocol `ocpp1.6` or `ocpp2.0.1`. When `configJson.BasicAuthPasswordHash` is configured on the charger record, the gateway enforces HTTP Basic Auth (`username === chargerCode`, password verified via scrypt + `timingSafeEqual`).

### 5.2 Role-Based Access Control (9 Roles)
| Role | Tenant Scope | Capabilities |
|---|---|---|
| `PLATFORM_SUPER_ADMIN` | All CPOs | Full platform, org provisioning, user/RBAC management, all operations |
| `PLATFORM_SUPPORT_ADMIN` | All CPOs | Cross-tenant diagnostics, operations, maintenance, support |
| `CPO_ADMIN` | Own Org | Full organization operations, finance, fleets, user creation (non-platform) |
| `STATION_MANAGER` | Own Org | Station, charger, OCPP commands, simulator, maintenance |
| `OPERATIONS_OPERATOR` | Own Org | Live charger monitoring, sessions, OCPP remote start/stop |
| `FINANCE_MANAGER` | Own Org | Tariffs, payments, refunds, financial reports, fleet billing |
| `MAINTENANCE_TECHNICIAN` | Own Org | Fault lifecycle & maintenance tickets |
| `FLEET_MANAGER` | Own Org | Corporate fleet & multi-operator management (with step-up auth) |
| `CUSTOMER` | Self Only | Strictly isolated to `/api/v1/mobile/*`, `/api/customer-portal/*`, own sessions & isolated `/ws/live` events |

### 5.3 Real-Time Architecture
1. Charger sends OCPP-J frame -> `ocppGateway.onChargerMessage()` validates schema -> persists state/telemetry in PostgreSQL -> calls `ocppGateway.broadcast()`.
2. `ocppGateway.broadcast()` fans out events over `/ws/live`:
   - Platform admins receive all events.
   - CPO staff receive events matching their `organizationId`.
   - `CUSTOMER` mobile clients receive **only** public `CONNECTOR_STATUS` updates and `SESSION_STARTED` / `METER_VALUE` / `SESSION_STOPPED` events matching their own `customerId`.
3. A background WebSocket watchdog runs every 60 seconds, pinging connected chargers and marking unresponsive sockets (>180 s idle) `OFFLINE` in PostgreSQL.

---

## 6. Known Architectural Scaling Considerations

- **Single-Process WebSocket Registry:** `connectedChargers` and `liveSubscribers` live in Node.js process memory. For horizontal multi-instance deployment (2+ replicas), introduce Redis Pub/Sub (container already provisioned in `docker-compose.yml`) to route outbound OCPP commands and `/ws/live` fanout across instances, and back rate limiters with Redis.
- **High-Frequency Telemetry Archival:** As active DC charger count scales beyond 50+ simultaneous sessions, partition `meter_values` and `ocpp_messages` monthly (e.g., PostgreSQL declarative range partitioning or TimescaleDB) and configure retention policies.
