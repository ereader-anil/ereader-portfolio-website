# External EV Charging Simulator – Development & Integration Guide

**Platform:** Prime Renewables EV Charging Station Management System (PRIME CHARGE CSMS)  
**Supported Protocols:** OCPP 1.6J (JSON over WebSocket) and OCPP 2.0.1 (JSON over WebSocket)  
**Document Purpose:** Complete architectural and protocol specification for building and connecting an **external standalone EV charger simulator** to PRIME CHARGE CSMS now that the internal simulator has been permanently removed from the CSMS codebase.

---

## 1. System Overview

PRIME CHARGE CSMS operates strictly as a real-time Charging Station Management System (CSMS) designed to communicate with physical EV Supply Equipment (EVSE) and standards-compliant external simulators over OCPP WebSockets.

To keep the production CSMS free of synthetic state, simulated telemetry, or demo shortcuts:
- The internal browser/server simulator has been completely removed from the CSMS.
- Every newly registered charger begins in `OFFLINE` state with `wsConnected: false`.
- A charger only transitions to `ONLINE` when a real OCPP WebSocket client connects to `/ocpp/<chargerCode>`, negotiates the OCPP subprotocol (`ocpp1.6` or `ocpp2.0.1`), and completes a valid `BootNotification` handshake.
- Closing or dropping the WebSocket immediately returns the charger to `OFFLINE` and records disconnect timestamps and error details.

An external simulator is therefore treated by the CSMS identically to a physical ABB, Huawei, StarCharge, Tritium, or Kempower charger.

---

## 2. CSMS Connection Architecture

Do **not** confuse the web portal URL used by human operators with the OCPP WebSocket endpoint used by EV chargers or simulators.

| Endpoint Type | Protocol | Example URL | Purpose |
| :--- | :--- | :--- | :--- |
| **CSMS Web Dashboard URL** | HTTPS | `https://csms.primerenewables.com` | Browser portal for administrators, operators, and finance staff |
| **CSMS REST API Base URL** | HTTPS | `https://csms.primerenewables.com/api` | Authenticated REST API for web dashboard & mobile app |
| **OCPP Charger Server URL** | WSS (TLS) | `wss://csms.primerenewables.com/ocpp/<chargerCode>` | Dedicated OCPP 1.6J / 2.0.1 WebSocket endpoint for physical EV chargers & external simulators |
| **Local Dev OCPP URL** | WS | `ws://127.0.0.1:3000/ocpp/<chargerCode>` | Local development/staging testing only (never use plaintext `ws://` in production) |

### Architecture Flow

```
[External Simulator Process / EVSE]
        │
        │  WSS (TLS 1.2/1.3)
        │  Sec-WebSocket-Protocol: ocpp1.6 | ocpp2.0.1
        │  Authorization: Basic base64(<chargerCode>:<basicAuthPassword>)
        ▼
wss://<csms-host>/ocpp/<chargerCode>
        │
        ▼
[PRIME CHARGE OCPP Gateway (src/server/ocpp/gateway.ts)]
        ├── Validates registered chargerCode in PostgreSQL (chargers table)
        ├── Verifies Basic Auth password hash (scrypt) when configured/required
        ├── Persists raw CALL / CALLRESULT / CALLERROR frames (ocpp_messages)
        ├── Updates charger communicationStatus, lastCommunicationAt, connector states
        ├── Creates/updates charging_sessions & meter_values & calculates Nepal 13% VAT
        └── Broadcasts real-time state updates to dashboard via /ws/live
```

---

## 3. Charger Identity & Registration Requirements

Before an external simulator can connect, the target Charge Point Identity (`chargerCode`) **must first be pre-registered** in PRIME CHARGE CSMS by a Super Administrator or authorized Administrator (`Chargers & OCPP -> Register Physical Charger`).

### Mandatory Pre-Registration Rules

1. **Charge Point ID (`chargerCode`):**
   - Must be globally unique in the CSMS (e.g., `SIM-KTM-DC120-01`).
   - Must **not** contain the `:` character (required by OCPP 2.0.1 `A00.FR.204` so HTTP Basic Auth `username:password` parsing cannot be corrupted).
   - Must match the final path segment of the WebSocket URL (`/ocpp/<chargerCode>`).
2. **Station Assignment (`stationId`):**
   - The charger must belong to an existing station in the CSMS.
3. **Protocol & Version:**
   - `communicationProtocol`: `OCPP_JSON` (for 1.6J) or `OCPP_201_JSON` (for 2.0.1).
   - `ocppVersion`: `1.6J` or `2.0.1`.
4. **Connector Configuration:**
   - Define the exact connector IDs and gun types (`CCS2`, `GBT`, `TYPE2`) and maximum power ratings (kW) so `StatusNotification` and `StartTransaction` / `TransactionEvent` map accurately to CSMS connector records (`connectorNumber`: `1`, `2`, etc.).
5. **Security Credentials (Recommended / Required in Production):**
   - Provision a `basicAuthPassword` (minimum 16 characters) either at registration time or via `POST /api/chargers/:id/ocpp-credentials`.
   - The CSMS stores only a salted `scrypt` hash (`basicAuthPasswordHash`) and never exposes the plaintext password again.
6. **Public vs. Private Visibility:**
   - Set `isPublic = true` if you want the simulated charger to be discoverable by the Prime Charge mobile app APIs (`/api/mobile/stations`). Keep `isPublic = false` for private commissioning/testing.

---

## 4. OCPP Protocol Communication Flow

OCPP-J uses JSON array frames over WebSocket:

- **CALL (Request):** `[2, "<UniqueMessageId>", "<Action>", { ...payload }]`
- **CALLRESULT (Success Response):** `[3, "<UniqueMessageId>", { ...payload }]`
- **CALLERROR (Error Response):** `[4, "<UniqueMessageId>", "<ErrorCode>", "<ErrorDescription>", { ...details }]`

### Standard Startup Sequence

#### OCPP 1.6J
1. Open WebSocket to `wss://<host>/ocpp/<chargerCode>` with subprotocol `ocpp1.6`.
2. Send `BootNotification` -> Receive `{ status: "Accepted", currentTime, interval }`.
3. Send `StatusNotification` for connector `0` (charge point) and each physical connector (`1`, `2`, ...) with `status: "Available"`.
4. Start periodic `Heartbeat` timer using the `interval` returned by `BootNotification` (typically 60 seconds).
5. Listen for CSMS-initiated remote commands (`RemoteStartTransaction`, `RemoteStopTransaction`, `Reset`, `UnlockConnector`, `ChangeAvailability`, `ChangeConfiguration`, `TriggerMessage`, `UpdateFirmware`, `GetDiagnostics`).

#### OCPP 2.0.1
1. Open WebSocket to `wss://<host>/ocpp/<chargerCode>` with subprotocol `ocpp2.0.1`.
2. Send `BootNotification` with `chargingStation` object and `reason: "PowerUp"` -> Receive `{ status: "Accepted", currentTime, interval }`.
3. Send `StatusNotification` per EVSE/connector (`evseId`, `connectorId`, `connectorStatus: "Available"`).
4. Start periodic `Heartbeat` timer.
5. Listen for CSMS-initiated remote commands (`RequestStartTransaction`, `RequestStopTransaction`, `Reset`, `UnlockConnector`, `ChangeAvailability`, `GetVariables`, `SetVariables`, `TriggerMessage`, `UpdateFirmware`).

---

## 5. Supported OCPP Messages & JSON Payloads

All frames below match the exact handlers implemented in `src/server/ocpp/gateway.ts`.

### 5.1 BootNotification

**OCPP 1.6J (Charger -> CSMS):**
```json
[2, "msg-boot-01", "BootNotification", {
  "chargePointVendor": "PrimeSim",
  "chargePointModel": "DC-120-DUAL",
  "chargePointSerialNumber": "PSIM-2026-0001",
  "firmwareVersion": "v1.6.12"
}]
```

**OCPP 2.0.1 (Charger -> CSMS):**
```json
[2, "msg-boot-201", "BootNotification", {
  "reason": "PowerUp",
  "chargingStation": {
    "vendorName": "PrimeSim",
    "model": "DC-120-DUAL",
    "serialNumber": "PSIM-2026-0001",
    "firmwareVersion": "v2.0.1-r4"
  }
}]
```

**CSMS Response (`CALLRESULT`):**
```json
[3, "msg-boot-01", {
  "currentTime": "2026-12-14T08:00:00.000Z",
  "interval": 60,
  "status": "Accepted"
}]
```

### 5.2 Heartbeat

**Charger -> CSMS:**
```json
[2, "msg-hb-01", "Heartbeat", {}]
```

**CSMS -> Charger:**
```json
[3, "msg-hb-01", {
  "currentTime": "2026-12-14T08:01:00.000Z"
}]
```

### 5.3 StatusNotification

**OCPP 1.6J:**
```json
[2, "msg-st-01", "StatusNotification", {
  "connectorId": 1,
  "errorCode": "NoError",
  "status": "Available",
  "timestamp": "2026-12-14T08:00:05.000Z"
}]
```

**OCPP 2.0.1:**
```json
[2, "msg-st-201", "StatusNotification", {
  "timestamp": "2026-12-14T08:00:05.000Z",
  "connectorStatus": "Available",
  "evseId": 1,
  "connectorId": 1
}]
```

### 5.4 Authorize

**OCPP 1.6J:**
```json
[2, "msg-auth-01", "Authorize", {
  "idTag": "RFID-PRIME-0001"
}]
```

**OCPP 2.0.1:**
```json
[2, "msg-auth-201", "Authorize", {
  "idToken": {
    "idToken": "RFID-PRIME-0001",
    "type": "ISO14443"
  }
}]
```

### 5.5 StartTransaction (OCPP 1.6J) & TransactionEvent Started (OCPP 2.0.1)

**OCPP 1.6J `StartTransaction`:**
```json
[2, "msg-start-01", "StartTransaction", {
  "connectorId": 1,
  "idTag": "RFID-PRIME-0001",
  "meterStart": 15000,
  "timestamp": "2026-12-14T08:05:00.000Z"
}]
```

**CSMS Response (`StartTransaction`):**
```json
[3, "msg-start-01", {
  "transactionId": 10042,
  "idTagInfo": { "status": "Accepted" }
}]
```

**OCPP 2.0.1 `TransactionEvent` (`Started`):**
```json
[2, "msg-tx-start-201", "TransactionEvent", {
  "eventType": "Started",
  "timestamp": "2026-12-14T08:05:00.000Z",
  "triggerReason": "Authorized",
  "seqNo": 0,
  "transactionInfo": {
    "transactionId": "TX-2026-0001",
    "chargingState": "Charging"
  },
  "evse": { "id": 1, "connectorId": 1 },
  "idToken": { "idToken": "RFID-PRIME-0001", "type": "ISO14443" },
  "meterValue": [{
    "timestamp": "2026-12-14T08:05:00.000Z",
    "sampledValue": [
      { "value": 15000, "measurand": "Energy.Active.Import.Register", "unitOfMeasure": { "unit": "Wh" } }
    ]
  }]
}]
```

### 5.6 MeterValues (OCPP 1.6J) / TransactionEvent Updated (OCPP 2.0.1)

**OCPP 1.6J `MeterValues`:**
```json
[2, "msg-mv-01", "MeterValues", {
  "connectorId": 1,
  "transactionId": 10042,
  "meterValue": [{
    "timestamp": "2026-12-14T08:10:00.000Z",
    "sampledValue": [
      { "value": "22500", "measurand": "Energy.Active.Import.Register", "unit": "Wh" },
      { "value": "88.4", "measurand": "Power.Active.Import", "unit": "kW" },
      { "value": "680", "measurand": "Voltage", "unit": "V" },
      { "value": "130", "measurand": "Current.Import", "unit": "A" },
      { "value": "54", "measurand": "SoC", "unit": "Percent" },
      { "value": "34.2", "measurand": "Temperature", "unit": "Celsius" }
    ]
  }]
}]
```

### 5.7 StopTransaction (OCPP 1.6J) / TransactionEvent Ended (OCPP 2.0.1)

**OCPP 1.6J `StopTransaction`:**
```json
[2, "msg-stop-01", "StopTransaction", {
  "transactionId": 10042,
  "idTag": "RFID-PRIME-0001",
  "meterStop": 42500,
  "timestamp": "2026-12-14T08:30:00.000Z",
  "reason": "Local"
}]
```

### 5.8 CSMS-to-Charger Remote Commands

The external simulator must handle incoming `[2, msgId, action, payload]` frames from the CSMS and respond with `[3, msgId, { "status": "Accepted" }]`:

| OCPP 1.6J Action | OCPP 2.0.1 Action | Expected Simulator Behavior |
| :--- | :--- | :--- |
| `RemoteStartTransaction` | `RequestStartTransaction` | Reply `Accepted`, transition connector to `Preparing` -> `Charging`, send `StartTransaction` / `TransactionEvent(Started)` |
| `RemoteStopTransaction` | `RequestStopTransaction` | Reply `Accepted`, ramp current to 0A, send `StopTransaction` / `TransactionEvent(Ended)`, transition connector to `Finishing` -> `Available` |
| `Reset` (`Soft` / `Hard`) | `Reset` (`Immediate` / `OnIdle`) | Reply `Accepted`, close WebSocket cleanly, reconnect after 3–5 seconds and resend `BootNotification` |
| `UnlockConnector` | `UnlockConnector` | Reply `Unlocked` (or `UnlockFailed` if active session) |
| `ChangeAvailability` | `ChangeAvailability` | Reply `Accepted` and emit `StatusNotification` (`Unavailable` or `Available`) |
| `TriggerMessage` | `TriggerMessage` | Reply `Accepted` and immediately transmit requested `BootNotification`, `Heartbeat`, `StatusNotification`, or `MeterValues` |
| `GetConfiguration` / `ChangeConfiguration` | `GetVariables` / `SetVariables` | Read/write simulator runtime parameters (e.g., `HeartbeatInterval`, `MeterValueSampleInterval`) |

---

## 6. WebSocket Connection & Authentication Details

### 6.1 Required WebSocket Headers

```http
GET /ocpp/SIM-KTM-DC120-01 HTTP/1.1
Host: csms.primerenewables.com
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Protocol: ocpp1.6
Authorization: Basic U0lNLU tUTS1EQzEyMC0wMTpTdHJvbmdQYXNzMTIzNDU2Nzg=
```

### 6.2 Authentication Rules (OCPP Security Profile 1 & 2)

- **Username:** Must equal `<chargerCode>` in the URL path.
- **Password:** Plaintext charger Basic Auth password (minimum 16 characters), Base64-encoded as `Basic <base64(chargerCode:password)>`.
- **Enforcement Flags on CSMS:**
  - `OCPP_REQUIRE_TLS=true` (recommended in production): rejects non-TLS WebSocket connections with close/HTTP failure.
  - `OCPP_REQUIRE_AUTH=true` (recommended in production): rejects any charger connecting without valid HTTP Basic Auth credentials.
  - Whenever a charger has a `basicAuthPasswordHash` configured in the database, Basic Auth is **always** enforced regardless of `OCPP_REQUIRE_AUTH`.
  - Failed OCPP authentication attempts are logged in `audit_logs`, recorded in `chargers.lastConnectionError`, and trigger a `CRITICAL` security notification.

### 6.3 Keep-Alive & Reconnection Policy

- Implement exponential backoff reconnect: `2s -> 4s -> 8s -> 16s -> max 60s` with ±20% jitter.
- Respond automatically to WebSocket `PING` frames with `PONG`.
- After every reconnect, resend `BootNotification` and current `StatusNotification` for all connectors.

---

## 7. Charging Session Lifecycle

1. **Connector Idle:** Connector reports `Available` (`0 kW`, `0 V`, `0 A`).
2. **Vehicle Plug-in:** Simulator transitions connector to `Preparing` (1.6J) or `Occupied` (2.0.1).
3. **Authorization:**
   - **RFID / Local:** Simulator sends `Authorize` with `idTag` / `idToken`. Proceed only when CSMS returns `Accepted`.
   - **Mobile App / Dashboard Remote Start:** CSMS sends `RemoteStartTransaction` / `RequestStartTransaction`.
4. **Session Start:** Simulator sends `StartTransaction` (1.6J) or `TransactionEvent(Started)` (2.0.1) with starting cumulative meter reading (`meterStart` in Wh). CSMS creates an `ACTIVE` record in `charging_sessions`.
5. **Active Telemetry Loop:** Every 10–30 seconds (configurable via `MeterValueSampleInterval`), simulator increments cumulative Wh based on `powerKw * deltaSeconds / 3600`, updates SoC (`%`), voltage (`V`), current (`A`), and cable temperature (`°C`), and sends `MeterValues` / `TransactionEvent(Updated)`.
6. **Session Stop:** Triggered locally (SoC reaches 100% or user unplugs) or remotely (`RemoteStopTransaction` / `RequestStopTransaction`). Simulator sends `StopTransaction` / `TransactionEvent(Ended)` with final `meterStop` (Wh).
7. **Billing & Nepal VAT Calculation:** CSMS computes delivered kWh (`(meterStop - meterStart) / 1000`), applies the active station tariff, adds **13% Nepal VAT**, records the finalized session & invoice breakdown, and updates dashboard/mobile views in real time.
8. **Connector Release:** Simulator sends `StatusNotification` -> `Finishing` -> `Available`.

---

## 8. Error & Fault Handling Scenarios

To thoroughly test CSMS alerting, maintenance ticketing, and recovery workflows, the external simulator should support fault injection:

1. **Protocol `CALLERROR` Frames:**
   - Unsupported actions must return `[4, msgId, "NotImplemented", "Action not supported", {}]`.
   - Invalid payloads must return `[4, msgId, "FormationViolation", "Schema validation failed", {}]`.
2. **Hardware Fault Injection (`StatusNotification` / `NotifyEvent`):**
   - `GroundFailure`, `OverVoltage`, `UnderVoltage`, `OverCurrentFailure`, `HighTemperature`, `ConnectorLockFailure`, `EVCommunicationError`, `PowerMeterFailure`.
   - Verify that PRIME CHARGE CSMS marks the connector `FAULTED`, raises a fault entry in `faults`, and displays the alert on the live charger HMI card.
3. **Offline Buffering & Replay:**
   - Drop the WebSocket mid-session, continue accumulating `meterWh`, and upon reconnect send queued `MeterValues` and `StopTransaction` with original ISO-8601 timestamps.
4. **Duplicate Message / Timeout Handling:**
   - Verify CSMS rejects concurrent duplicate remote commands while an identical command is still in flight.

---

## 9. Testing Scenarios & Verification Checklist

| # | Test Scenario | Expected CSMS Result |
| :--- | :--- | :--- |
| 1 | Unregistered `chargerCode` connects to `/ocpp/UNKNOWN-01` | CSMS rejects connection (`404` / close) and logs failure |
| 2 | Wrong Basic Auth password for registered charger | CSMS rejects with `401`, records `lastConnectionError`, raises security alert |
| 3 | Registered charger opens WSS & sends `BootNotification` | CSMS replies `Accepted`; charger flips `OFFLINE -> ONLINE`; `lastCommunicationAt` updates |
| 4 | Simulator sends `Heartbeat` & `StatusNotification(Available)` | Connector turns `AVAILABLE` on live dashboard; raw frames appear in OCPP Terminal |
| 5 | Remote Start issued from CSMS dashboard (Admin/Operator role) | Simulator receives `RemoteStartTransaction`, replies `Accepted`, starts session |
| 6 | Continuous `MeterValues` (kW, V, A, SoC, Wh) for 60 seconds | Live red-glow HMI gun card updates kW, SoC%, energy, and live NPR cost in real time |
| 7 | Remote Stop issued from CSMS dashboard | Session closes cleanly; Nepal 13% VAT bill finalized in Sessions & Billing |
| 8 | Finance role attempts Remote Start / Reset | CSMS API returns `403 Forbidden`; zero OCPP frames sent to simulator |
| 9 | Hardware fault (`HighTemperature`) injected on Gun 2 | Connector 2 flips to `FAULTED`; fault logged in Maintenance & Alerts |
| 10 | Simulator drops TCP/WebSocket abruptly | Charger flips back to `OFFLINE`, `wsConnected: false` |
| 11 | Public toggle (`isPublic = true` vs `false`) | Charger appears/disappears in `/api/mobile/stations` accordingly |

---

## 10. Recommended Simulator Architecture & Technology Stack

Keep the external simulator in its **own standalone Git repository** completely decoupled from PRIME CHARGE CSMS.

### Recommended Stack Option A: Node.js + TypeScript (Fastest Protocol Parity)
- **Runtime:** Node.js 20 LTS + TypeScript 5
- **WebSocket Client:** `ws` (supports custom `Sec-WebSocket-Protocol`, `Authorization` headers, and TLS client certs)
- **Validation:** `zod` or `ajv` against official OCA OCPP 1.6J / 2.0.1 JSON Schemas
- **Optional Control UI:** Lightweight React/Vite dashboard or CLI (`commander`) to spawn 1–100 concurrent simulated chargers, adjust charging curve (CC/CV SoC taper), and inject faults.

### Recommended Stack Option B: Python 3.11+ (`ocpp` Library)
- **Libraries:** `websockets`, `ocpp` (MobilityHouse official Python OCPP 1.6 & 2.0.1 library), `asyncio`, `FastAPI` (for scenario control API)
- **Advantage:** Built-in dataclass validation for all OCPP 1.6J and 2.0.1 message schemas.

### Minimal Reference Client Snippet (Node.js)

```ts
import WebSocket from 'ws';

const chargerCode = process.env.CHARGER_CODE!; // e.g. SIM-KTM-DC120-01
const basicPass = process.env.OCPP_PASSWORD || '';
const csmsUrl = `${process.env.CSMS_WS_BASE}/ocpp/${encodeURIComponent(chargerCode)}`;

const headers: Record<string, string> = {};
if (basicPass) {
  headers.Authorization = `Basic ${Buffer.from(`${chargerCode}:${basicPass}`).toString('base64')}`;
}

const ws = new WebSocket(csmsUrl, ['ocpp1.6'], { headers });

ws.on('open', () => {
  ws.send(JSON.stringify([2, 'boot-1', 'BootNotification', {
    chargePointVendor: 'PrimeSim',
    chargePointModel: 'DC-120-DUAL',
    chargePointSerialNumber: 'PSIM-001',
    firmwareVersion: 'v1.6.12',
  }]));
});

ws.on('message', (raw) => {
  const [msgType, msgId, actionOrPayload, payload] = JSON.parse(raw.toString());
  if (msgType === 2 && actionOrPayload === 'RemoteStartTransaction') {
    ws.send(JSON.stringify([3, msgId, { status: 'Accepted' }]));
    // Trigger StartTransaction & MeterValues loop here
  }
});
```

---

## 11. Security Considerations

1. **Always Use `wss://` in Staging & Production:** Never transmit Basic Auth credentials or transaction data over unencrypted `ws://` across public networks.
2. **Isolate Test Chargers:** Register simulated chargers under a dedicated staging station with `isPublic = false` so mobile app drivers never see test chargers or attempt real payments on them.
3. **Rotate Credentials Regularly:** Store simulator Basic Auth passwords in environment variables or a secret manager — never commit them to Git.
4. **Prevent Credential Reuse:** Assign a unique 16+ character Basic Auth password per simulated charger ID.
5. **Respect Rate Limits & Backoff:** Avoid tight infinite reconnect loops (under 1 second) that could trigger CSMS ingress rate limiting.
6. **Zero Privilege Leakage:** The external simulator should never hold CSMS admin JWT tokens; it communicates strictly through the OCPP WebSocket protocol.
