# PRIME CHARGE — EV Charging Station Management System (CSMS)

**PRIME CHARGE** is a full-stack, multi-tenant Electric Vehicle Charging Station Management System built for **Prime Renewables Pvt. Ltd.** (Nepal). It manages Charge Point Operators (CPOs), charging stations, CCS2 and GB/T connectors, real-time OCPP 1.6J / OCPP 2.0.1 charger telemetry, charging sessions, NPR tariff billing, fleet & RFID accounts, grid/solar/BESS energy management, fail-safe Dynamic Load Management, and a dedicated EV driver web portal.

---

## Core Architecture

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Tailwind CSS, Recharts, Lucide Icons |
| Backend | Node.js, Express, TypeScript (`tsx`), OpenAPI 3.0 Docs (`/api/docs`) |
| Real-Time & OCPP | Native WebSocket Gateway (`ws`) for `/ocpp/:chargerCode` (OCPP 1.6J & 2.0.1) and `/ws/live` |
| Database | PostgreSQL 16 + Drizzle ORM (23 normalized tables, UUID keys, fixed-precision `numeric` NPR/kWh fields) |
| Caching / Local Stack | Redis 7 + Docker Compose |
| Authentication | Firebase Google Sign-In + scrypt local email/password auth with 9-role RBAC & strict tenant isolation |

---

## Running Locally on Windows (Docker Desktop)

### 1. Prerequisites
1. Install **Docker Desktop for Windows** (with WSL 2 enabled) and make sure Docker Desktop is running.
2. Open **PowerShell** or **Command Prompt** in this project directory.

### 2. Configure Environment Variables (Optional for Local Testing)
Copy `.env.example` to `.env` and optionally set `PRIME_ADMIN_PASSWORD` and `PRIME_AUTH_SECRET`:
```powershell
copy .env.example .env
```
If you leave `PRIME_ADMIN_PASSWORD` empty, you can set your Super Admin password directly on the sign-in screen during first-run setup.

### 3. Start the Full Stack
```powershell
docker compose up --build
```
Docker Compose automatically:
1. Starts PostgreSQL 16 and Redis 7 with health checks.
2. Builds the PRIME CHARGE frontend and backend container.
3. Pushes all 23 Drizzle PostgreSQL tables.
4. Seeds realistic Nepal demo data on first API request (3 CPOs, 5 stations, 10 chargers, 20 CCS2/GB/T connectors, 30 historical sessions, 5 active sessions, fleets, tariffs, energy meters, and BESS/load profiles).

### 4. Local URLs
- **PRIME CHARGE CSMS & Customer Portal**: `http://localhost:3000`
- **Interactive OpenAPI / Swagger Documentation**: `http://localhost:3000/api/docs`
- **OCPP WebSocket Gateway**: `ws://localhost:3000/ocpp/<chargerCode>` (supports subprotocols `ocpp1.6` and `ocpp2.0.1`)
- **Live Telemetry Stream**: `ws://localhost:3000/ws/live`

### 5. Stop & Reset Commands
- **Stop containers (preserve database data)**:
  ```powershell
  docker compose down
  ```
- **Stop containers and wipe database volumes for a clean re-seed**:
  ```powershell
  docker compose down -v
  ```

---

## Running Locally Without Docker (Node.js 22+)

1. Ensure a PostgreSQL 16 instance is reachable and configure `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_ADMIN_USER`, and `SQL_ADMIN_PASSWORD` in `.env`.
2. Install dependencies, push schema, and start the dev server:
   ```bash
   npm install
   npm run db:push
   npm run dev
   ```
3. Run the automated Vitest test suite:
   ```bash
   npm test
   ```

---

## First-Run Login & Roles

1. **Google Sign-In**: Signing in with `anil.prenew@gmail.com` automatically grants `PLATFORM_SUPER_ADMIN`.
2. **Local Email/Password Admin Setup**: On first run, open the **Set Up Local Admin** tab on the login screen (or configure `PRIME_ADMIN_PASSWORD` in `.env`) to claim the local `PLATFORM_SUPER_ADMIN` account (`anil.prenew@gmail.com`).
3. **Demo Customer Registration**: New users can register a Driver / Customer account directly from the login screen to access the isolated **EV Driver Portal** (no CPO admin data is exposed to customers).
4. **Role-Based Access Control (9 Roles)**:
   - `PLATFORM_SUPER_ADMIN`, `PLATFORM_SUPPORT_ADMIN` (cross-organization scope)
   - `CPO_ADMIN`, `STATION_MANAGER`, `OPERATIONS_OPERATOR`, `FINANCE_MANAGER`, `MAINTENANCE_TECHNICIAN`, `FLEET_MANAGER` (strictly scoped to their assigned `organizationId` in all backend APIs and SQL queries)
   - `CUSTOMER` (strictly scoped to their own sessions, RFID cards, vehicles, and wallet)

---

## OCPP 1.6J & OCPP 2.0.1 Coverage & Production Readiness

### Implemented Today (Live WebSocket Gateway + Multi-Charger Simulator)
- **OCPP 1.6J (`ocpp1.6`)**: `BootNotification`, `Heartbeat`, `StatusNotification`, `Authorize`, `StartTransaction`, `StopTransaction`, `MeterValues`, `RemoteStartTransaction`, `RemoteStopTransaction`, `Reset`, `UnlockConnector`, `ChangeAvailability`, `SetChargingProfile`.
- **OCPP 2.0.1 (`ocpp2.0.1`)**: `BootNotification`, `Heartbeat`, `StatusNotification`, `Authorize`, `TransactionEvent` (`Started` / `Updated` / `Ended`), `MeterValues`, `RequestStartTransaction`, `RequestStopTransaction`, `Reset`, `UnlockConnector`, `ChangeAvailability`, `SetChargingProfile`.
- **Protocol Integrity**: Strict RPC message framing (`CALL`, `CALLRESULT`, `CALLERROR`), duplicate message ID deduplication, persistent audit logging in `ocpp_messages`, and real command acknowledgement tracking (`PENDING` → `ACCEPTED` / `REJECTED` / `FAILED`).

### Production Hardware Rollout Roadmap (Before Connecting Field Chargers)
- Terminate TLS (`wss://`) via a reverse proxy (Nginx / Caddy / Cloud Run) with OCPP Security Profile 2 (HTTP Basic Auth per Charge Point) or Profile 3 (mutual TLS client certificates).
- Add firmware update management (`UpdateFirmware` / `SignedUpdateFirmware`) and local authorization list sync (`SendLocalList`) as required by specific charger OEMs.
- Connect real eSewa / Khalti / Fonepay merchant webhooks in place of the simulated payment gateway endpoints.

---

## Troubleshooting

| Symptom | Resolution |
|---|---|
| Port `3000` or `5432` already in use | Stop any existing local Node/Postgres service or change the host port mapping in `docker-compose.yml` (e.g. `"3001:3000"`). |
| Docker build fails on WSL 2 | Ensure Docker Desktop is running and WSL 2 integration is enabled in Docker Desktop → Settings → Resources. |
| Simulated charger shows Disconnected | Open **OCPP Simulator** in the sidebar and click **Connect** on one or more chargers to open live WebSocket links to `/ocpp/:chargerCode`. |
| Forgot local admin password | Set `PRIME_ADMIN_PASSWORD` in `.env` and restart the container (`docker compose up -d`). |
