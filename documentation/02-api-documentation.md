# Document 2: PRIME CHARGE CSMS — REST & WebSocket API Documentation

**Base URLs:**
- **Versioned Mobile & Partner REST API (Recommended):** `https://<host>/api/v1`
- **Web Admin Console REST API (Backward-Compatible Alias):** `https://<host>/api`
- **Interactive OpenAPI Reference:** `GET /api/v1/docs` | Raw JSON: `GET /api/v1/docs/openapi.json`

---

## 1. Conventions, Authentication, Rate Limits & Errors

### 1.1 Authentication Header
Include the bearer token returned by `/auth/login`, `/auth/register`, or Firebase Auth:
```http
Authorization: Bearer <access_token>
```

### 1.2 Standard Error Envelope
All validation, auth, rate-limit, and server errors return JSON (never HTML stack traces):
```json
{
  "error": "Human-readable error description.",
  "code": "MACHINE_READABLE_ERROR_CODE",
  "timestamp": "2026-12-11T07:50:26.975Z",
  "details": {}
}
```
Common HTTP status codes: `400` (Bad Request / Invalid UUID / Malformed JSON), `401` (Unauthenticated / Expired Token), `403` (Forbidden / RBAC or Tenant Violation), `404` (Not Found), `409` (Conflict / Connector Unavailable), `429` (Rate Limit Exceeded), `500` (Internal Error).

### 1.3 Rate Limiting Headers
Every `/api` and `/api/v1` response includes:
- `X-RateLimit-Limit`
- `X-RateLimit-Remaining`
- `X-RateLimit-Reset` (Unix epoch seconds)
- `Retry-After` (returned on HTTP `429`)

| Route Group | Limit | Window |
|---|---|---|
| `/auth/login`, `/auth/register`, `/auth/refresh`, `/auth/bootstrap-admin` | 20 requests / IP | 60 seconds |
| All other `/api/*` & `/api/v1/*` routes | 300 requests / IP | 60 seconds |
| WebSocket upgrade handshakes (`/ocpp/*`, `/ws/live`) | 60 upgrades / IP | 60 seconds |

### 1.4 Pagination Format (Mobile & Collection Endpoints)
Query params: `?page=1&limit=20` (max `limit` capped server-side).
```json
{
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 48,
    "totalPages": 3
  }
}
```

---

## 2. System & Authentication Endpoints

| Method | Path (under `/api/v1`) | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | Public | Health check, `apiVersion`, connected OCPP charger count |
| `GET` | `/auth/bootstrap-status` | Public | Checks whether first-run local admin setup is available |
| `POST` | `/auth/bootstrap-admin` | Public (one-time) | Claims initial local `PLATFORM_SUPER_ADMIN` |
| `POST` | `/auth/login` | Public | Email + password login -> `{ token, refreshToken, expiresIn, user }` |
| `POST` | `/auth/register` | Public | EV driver registration -> `{ token, refreshToken, expiresIn, user }` |
| `POST` | `/auth/refresh` | Public | Exchanges `refreshToken` (`pc_ref.*`) for rotated access + refresh tokens |
| `GET` | `/auth/me` | Bearer | Current user profile, role & organization |
| `POST` | `/auth/change-password` | Bearer | Updates password (`currentPassword` required if local password exists) |

### Example: `POST /api/v1/auth/login`
**Request:**
```json
{ "email": "driver@example.com", "password": "StrongPassword123" }
```
**Response (`200 OK`):**
```json
{
  "token": "pc.<base64url>.<hmac>",
  "refreshToken": "pc_ref.<base64url>.<hmac>",
  "expiresIn": 43200,
  "user": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "email": "driver@example.com",
    "name": "Aarav Shrestha",
    "role": "CUSTOMER",
    "organizationId": "..."
  }
}
```

### Example: `POST /api/v1/auth/refresh`
**Request:**
```json
{ "refreshToken": "pc_ref.<base64url>.<hmac>" }
```
**Response (`200 OK`):** Fresh `{ token, refreshToken, expiresIn, user }`. Returns `401 REFRESH_TOKEN_EXPIRED` if invalid/expired or `401 ACCOUNT_INACTIVE` if user was suspended.

---

## 3. Mobile EV Driver API (`/api/v1/mobile/*`)

All driver endpoints strictly enforce object-level ownership and never return CPO-internal electricity procurement costs, transformer margins, or other customers' data.

| Method | Path (under `/api/v1`) | Auth | Description |
|---|---|---|---|
| `GET` | `/mobile/stations` | Public / Bearer | Paginated station discovery (`search`, `province`, `connectorType=CCS2\|GBT\|TYPE2`, `availableOnly=true`, `lat`, `lng`, `radiusKm`, `page`, `limit`) |
| `GET` | `/mobile/stations/:id` | Public / Bearer | Station detail, chargers, live connector status & active NPR tariff |
| `GET` | `/mobile/chargers/qr/:qrCode` | Bearer | Resolves dispenser QR code into station, charger, connector status & tariff |
| `GET` | `/mobile/profile` | Bearer | Own profile, wallet balance, vehicles, RFID tokens & active session |
| `PATCH` | `/mobile/profile` | Bearer | Updates own `fullName` and/or `phone` |
| `POST` | `/mobile/vehicles` | Bearer | Registers an EV (`plateNumber`, `make`, `model`, `batteryCapacityKwh`, `connectorPreference`) |
| `DELETE` | `/mobile/vehicles/:id` | Bearer | Deletes own EV (ownership verified) |
| `POST` | `/mobile/sessions/start` | Bearer | Starts session via `connectorId` or `qrCode` (+ optional `vehicleId`). Uses real OCPP remote start if online |
| `GET` | `/mobile/sessions` | Bearer | Paginated own charging history (`page`, `limit`, `status`) |
| `GET` | `/mobile/sessions/:id` | Bearer | Own live/completed session status + `liveTelemetry` (`powerKw`, `voltageV`, `currentA`, `socPercent`, `energyDeliveredKwh`, `totalAmountNpr`) |
| `POST` | `/mobile/sessions/:id/stop` | Bearer | Stops own active session via OCPP + reconciles NPR 13% VAT bill & invoice |
| `GET` | `/mobile/wallet/transactions` | Bearer | Paginated own wallet balance, invoices & payment records |
| `POST` | `/mobile/support/issues` | Bearer | Submits station/charger support or safety report to CPO ops |

---

## 4. CPO Operations, OCPP, Billing & Administration API (`/api/v1/*` & `/api/*`)

All routes below enforce `requireCpoStaff` (HTTP `403 CPO_STAFF_REQUIRED` for `CUSTOMER` tokens) plus granular role permissions and tenant isolation (`resolveTenantScope`).

### 4.1 Organizations & Users
- `GET /organizations` — Tenant-scoped organization list
- `POST /organizations` (`PLATFORM_SUPER_ADMIN`) — Create CPO organization
- `PATCH /organizations/:id` (`PLATFORM_SUPER_ADMIN`) — Update org details/status
- `GET /users` (`PLATFORM_SUPER_ADMIN`, `PLATFORM_SUPPORT_ADMIN`, `CPO_ADMIN`) — List staff users
- `POST /users` (`PLATFORM_SUPER_ADMIN`, `CPO_ADMIN`) — Provision staff account
- `PATCH /users/:id/status` (`PLATFORM_SUPER_ADMIN`, `CPO_ADMIN`) — Activate/suspend account

### 4.2 Dashboard, Stations & Chargers
- `GET /dashboard?stationId=ALL` — Network KPIs and daily (14d), monthly (12m), yearly (5y) analytics
- `GET /stations` | `POST /stations` (`canManageOperations`) — List/create stations (including live camera configuration)
- `GET /stations/:id` | `PATCH /stations/:id` — Station details & updates
- `GET /stations/:id/analytics?period=daily|monthly|yearly&chargerId=ALL` — Detailed station & charger performance + CSV/PDF export backing
- `GET /chargers` | `GET /chargers/next-id?stationId=...` | `POST /chargers` (`canManageOperations`) — Dual-gun charger inventory & unique-ID registration (`CCS2`, `GBT`, `TYPE2`)

### 4.3 OCPP Gateway & WebSocket Charger Simulator
- `GET /ocpp/messages?stationId=...&chargerCode=...&from=...&to=...&limit=120` — Filtered OCPP 1.6J/2.0.1 message stream + capability matrix
- `GET /ocpp/messages/export?chargerCode=...&from=...&to=...&format=log|jsonl|csv` — OCPP-J compliant downloadable diagnostic logs
- `GET /ocpp/commands` | `POST /ocpp/commands` (`canManageOperations`) — Remote command history & dispatch (`RemoteStartTransaction`, `RemoteStopTransaction`, `RequestStartTransaction`, `RequestStopTransaction`, `Reset`, `UnlockConnector`, `ChangeAvailability`, `GetConfiguration`, `ChangeConfiguration`, `GetVariables`, `SetVariables`, `GetBaseReport`, `SetChargingProfile`, `ClearChargingProfile`, `ClearCache`, `TriggerMessage`, `UpdateFirmware`, `GetDiagnostics`, `GetLog`, `DataTransfer`)
- `GET /simulator` | `POST /simulator/connect|disconnect|start-session|stop-session|fault|clear-fault` (`canManageOperations`)

### 4.4 Sessions, Customers, Fleets, Finance, Energy & Maintenance
- `GET /sessions` (CPO staff) | `POST /sessions` | `POST /sessions/:id/stop` | `GET /sessions/:id/meter-values` (ownership-checked for `CUSTOMER`)
- `GET /customers?search=...` | `POST /customers` | `POST /customers/:id/wallet-topup` | `GET /customers/:id/billing-report`
- `GET /fleets` | `POST /fleets` (`canManageFleetMembers`) — Multi-operator corporate fleets
- `POST /fleets/:id/members` | `POST /fleets/:id/members/:memberId/remove` — Step-up admin-authorized member lifecycle
- `GET /fleets/:id/billing-report?period=daily|monthly|yearly&date=...` — Consolidated fleet VAT billing statement
- `GET /tariffs` | `POST /tariffs` (`canManageFinance`)
- `GET /payments` | `POST /payments` | `POST /payments/:id/refund` (`canManageFinance`)
- `GET /reports/financial` — Revenue, VAT, electricity procurement cost & operating margin
- `GET /energy` | `PATCH /energy/load-profiles/:id` (`canManageOperations`) — Grid/Solar/BESS & 480 kW DLM
- `GET /maintenance` | `POST /maintenance/tickets` | `PATCH /maintenance/tickets/:id` | `PATCH /maintenance/faults/:id` (`canManageMaintenance`)
- `GET /notifications` | `POST /notifications/mark-read` | `GET /audit-logs`

---

## 5. WebSocket Interfaces

### 5.1 OCPP Charge Point Gateway: `wss://<host>/ocpp/:chargerCode`
- **Subprotocols:** `ocpp2.0.1` (preferred) or `ocpp1.6`
- **Authentication:** Optional HTTP Basic Auth (`Authorization: Basic base64(chargerCode:password)`) enforced when `configJson.BasicAuthPasswordHash` is stored on the charger record.
- **Max Frame Size:** `262,144` bytes (256 KB).
- **Keepalive:** Server sends WebSocket `ping` every 60 seconds; idle connections exceeding 180 seconds without OCPP frame or `pong` are terminated and marked `OFFLINE`.

### 5.2 Real-Time Dashboard & Mobile Stream: `wss://<host>/ws/live`
- **Authentication (choose one):**
  1. **Recommended (Mobile Native):** `Authorization: Bearer <access_token>` header during WebSocket upgrade.
  2. **Recommended (Browser/Cross-Platform):** `Sec-WebSocket-Protocol: prime-auth.<access_token>`.
  3. **Legacy Web SPA Compatibility:** `?token=<access_token>` query parameter.
- **Max Frame Size:** `65,536` bytes (64 KB).
- **Event Payload Format:**
```json
{
  "type": "METER_VALUE",
  "organizationId": "...",
  "customerId": "...",
  "timestamp": "2026-12-11T07:50:30Z",
  "data": {
    "sessionId": "...",
    "chargerCode": "CHG-KTM-1001",
    "connectorNumber": 1,
    "powerKw": 84.5,
    "voltageV": 748,
    "currentA": 112.9,
    "energyDeliveredKwh": 14.22,
    "socPercent": 64,
    "totalAmountNpr": 342.15,
    "durationSeconds": 612
  }
}
```
- **Role-Based Event Filtering:**
  - `CUSTOMER` clients receive **only** `CONNECTOR_STATUS` (public availability) and their own `SESSION_STARTED`, `METER_VALUE`, and `SESSION_STOPPED` events.
  - CPO staff receive all tenant-scoped events including `CHARGER_STATUS`, `OCPP_MESSAGE`, `COMMAND_UPDATE`, `FAULT_ALERT`, and `LOAD_UPDATE`.
