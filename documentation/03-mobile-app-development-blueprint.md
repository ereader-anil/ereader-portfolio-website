# Document 3: PRIME CHARGE — Mobile Application Development Blueprint

**Prepared For:** Prime Renewables Pvt. Ltd. Mobile Engineering Team  
**Backend Target:** PRIME CHARGE CSMS REST API v1 (`/api/v1/mobile/*`) & Live Stream (`/ws/live`)  
**Scope:** Production EV Driver Mobile Application (iOS & Android) for Nepal's Public & Corporate Fleet Charging Network  

---

## 1. Mobile App Objectives & Target User Personas

The PRIME CHARGE Mobile Application connects EV drivers and corporate fleet operators directly to Prime Renewables' OCPP-managed charging network without exposing any CPO administrative controls.

**Primary Personas:**
1. **Individual EV Driver (`CUSTOMER`):** Discovers nearby CCS2/GB/T fast chargers across Nepal's highways and cities, scans dispenser QR codes, monitors live charging telemetry (kW, Voltage, Current, SoC%, NPR cost), pays digitally, and downloads VAT receipts.
2. **Corporate Fleet Driver (`CUSTOMER` linked to `fleet_operators` / `fleetId`):** Authenticates individually with assigned credentials, charges on approved corporate stations, and routes session billing automatically to the parent company's consolidated fleet statement.

---

## 2. Recommended Technology Stack

| Concern | Recommended Choice | Rationale |
|---|---|---|
| Framework | **Flutter 3.x** (Dart) or **React Native (Expo SDK 52+, TypeScript)** | Single codebase for iOS & Android; **React Native + TypeScript** shares exact DTO/Zod types with the CSMS backend; **Flutter** excels on low-end Android devices common in Nepal. Either works cleanly with `/api/v1`. |
| Navigation | React Navigation v7 / GoRouter | Native stack transitions, deep linking (`primecharge://qr/:code`) |
| State & Server Cache | TanStack Query (React Query) + Zustand / Riverpod | Automatic retry, stale-while-revalidate station lists, offline cache |
| Maps & Navigation | Google Maps SDK (`react-native-maps` / `google_maps_flutter`) | Accurate Nepal road network + handoff to Google Maps turn-by-turn |
| QR Scanning | `react-native-vision-camera` / `mobile_scanner` | Fast low-light outdoor dispenser QR scanning |
| Secure Storage | iOS Keychain / Android Keystore (`expo-secure-store` / `flutter_secure_storage`) | Hardware-backed encryption for access & refresh tokens |
| Push Notifications | Firebase Cloud Messaging (FCM) + APNs | Session complete, fault interruption, low balance & receipt alerts |

---

## 3. Complete Application Screen Architecture

1. **Onboarding & Auth Flow:** Splash -> Language (`English` / `नेपाली`) -> Login / Register / Forgot Password / Optional Biometric Unlock.
2. **Home Map & Discovery Tab:** Full-screen map with live color-coded pins (Green = Available, Red = Charging, Amber = Faulted, Gray = Offline), bottom sheet list sorted by GPS distance, quick filter chips (`Available Now`, `CCS2`, `GB/T`, `120kW+`).
3. **Station Detail Sheet / Screen:** Station photo, address, opening hours, distance, Navigate button, active NPR/kWh tariff & 13% VAT disclosure, charger list with per-gun (`Gun A` / `Gun B`) live status and direct "Start Charging" CTA.
4. **QR Scanner Screen:** Camera viewfinder with flashlight toggle, manual connector code entry fallback, resolves `GET /api/v1/mobile/chargers/qr/:qrCode` -> opens Pre-Charge Confirmation sheet.
5. **Live Charging Session Screen:** Circular SoC% gauge, real-time Power (kW), Voltage (V), Current (A), Energy Delivered (kWh), Elapsed Time, Live NPR Cost estimate, and Slide-to-Stop safety control.
6. **Session Summary & Receipt Screen:** Energy breakdown, Energy Charge, Fixed Fee, Service Fee, 13% VAT, Grand Total (NPR), payment status, and Share/Download PDF receipt.
7. **Wallet & Payments Tab:** Current NPR balance, top-up triggers (eSewa / Khalti / ConnectIPS / Card — requires production gateway integration), paginated transaction & invoice ledger.
8. **My Vehicles & RFID Tab:** Add/remove EVs (make, model, plate, battery kWh, CCS2/GB/T preference), view linked RFID cards & expiry dates.
9. **Charging History Tab:** Filterable completed/active sessions with energy & spend summaries.
10. **Profile & Support Tab:** Edit name/phone, change password, report station/charger issue (`POST /api/v1/mobile/support/issues`), emergency 24/7 hotline, sign out.

---

## 4. End-to-End Authentication & Session Token Architecture

```text
Mobile App                                    PRIME CSMS (/api/v1)
   |--- POST /auth/login (email, pass) ------------>|
   |<-- 200 { token (12h), refreshToken (30d) } ----|
   | [Store both in iOS Keychain / Android Keystore]|
   |                                                |
   |--- GET /mobile/profile (Bearer token) -------->|
   |<-- 401 (after 12h expiry) ---------------------|
   |--- POST /auth/refresh { refreshToken } ------->| [Verifies HMAC + DB status === ACTIVE]
   |<-- 200 { new token, rotated refreshToken } ----|
```

- **Token Storage Rules:** NEVER store tokens in `AsyncStorage`, `SharedPreferences`, or plaintext SQLite. Always use OS hardware-backed Keychain / Keystore.
- **Single-Flight Refresh Interceptor:** Queue concurrent 401 requests behind one `POST /api/v1/auth/refresh` promise so multiple API calls don't race.
- **Logout Hygiene:** Clear secure storage, close `/ws/live` WebSocket, wipe cached private session data, and deregister the FCM push token.
- **Firebase SSO Option:** If Google Sign-In is enabled on mobile, pass the Firebase ID Token directly as `Authorization: Bearer <firebase_id_token>`; the backend auto-provisions the user as `CUSTOMER`.

---

## 5. Exact Backend API Contract Mapping

| Mobile Feature | Backend Endpoint | Notes |
|---|---|---|
| Station Map & List | `GET /api/v1/mobile/stations?lat=...&lng=...&connectorType=CCS2&availableOnly=true&page=1&limit=20` | Sorted by Haversine `distanceKm`; driver-safe pricing only |
| Station Detail | `GET /api/v1/mobile/stations/:id` | Chargers, connectors, live status, NPR tariff |
| QR Code Lookup | `GET /api/v1/mobile/chargers/qr/:qrCode` | Pre-charge verification (`readyToCharge` boolean) |
| Start Charging | `POST /api/v1/mobile/sessions/start` | Body: `{ qrCode }` or `{ connectorId, vehicleId }` |
| Live Session Poll | `GET /api/v1/mobile/sessions/:id` | Fallback polling + initial hydration for live screen |
| Stop Charging | `POST /api/v1/mobile/sessions/:id/stop` | Triggers OCPP RemoteStop & returns final VAT bill + invoice |
| Session History | `GET /api/v1/mobile/sessions?page=1&limit=20` | Ownership-scoped paginated history |
| Driver Profile | `GET /api/v1/mobile/profile` & `PATCH /api/v1/mobile/profile` | Profile, wallet balance, vehicles, RFID, active session |
| Manage EVs | `POST /api/v1/mobile/vehicles` & `DELETE /api/v1/mobile/vehicles/:id` | Ownership enforced |
| Wallet Ledger | `GET /api/v1/mobile/wallet/transactions?page=1&limit=20` | Balance + paginated invoices |
| Report Fault/Issue | `POST /api/v1/mobile/support/issues` | Creates CPO alert + optional fault record |

---

## 6. Real-Time Live Charging Telemetry Architecture

1. **Primary Channel — Authenticated WebSocket (`wss://<host>/ws/live`):**
   - Pass access token via `Authorization: Bearer <token>` header (native WS client) or `Sec-WebSocket-Protocol: prime-auth.<token>` — **avoid** `?token=` query strings in mobile code so tokens never appear in carrier/proxy logs.
   - Listen for:
     - `CONNECTOR_STATUS` -> update map pins & station detail gun badges immediately.
     - `SESSION_STARTED` -> transition from "Connecting to charger..." spinner to active charging gauge.
     - `METER_VALUE` -> animate `powerKw`, `voltageV`, `currentA`, `socPercent`, `energyDeliveredKwh`, `totalAmountNpr`.
     - `SESSION_STOPPED` -> navigate automatically to Final Receipt screen.
2. **Resilient Fallback:** Whenever the WebSocket drops (common along Prithvi Highway / Mugling cellular dead zones), fall back to exponential-backoff reconnection (2s -> 4s -> 8s -> max 30s) paired with `GET /api/v1/mobile/sessions/:id` polling every 10 seconds while a session is active.

---

## 7. Charging Lifecycle State Machine (Mobile UX)

```text
[IDLE] -> Scan QR / Select Gun -> [VERIFYING_QR]
   -> Confirm Tariff & Tap Start -> [AWAITING_CHARGER_ACCEPT] (15s timeout)
   -> Charger accepts OCPP RemoteStart -> [CHARGING_ACTIVE]
       |-- Live METER_VALUE ticks every 5–15s
       |-- Tap "Slide to Stop" -> [STOPPING] -> OCPP RemoteStop -> [COMPLETED_RECEIPT]
       |-- EV reaches 100% / unplugged -> SESSION_STOPPED -> [COMPLETED_RECEIPT]
       |-- Charger reports FAULTED -> Alert Banner + Support CTA -> [FAULT_INTERRUPTED]
```

Handle OCPP asynchronous delay gracefully: when `POST /api/v1/mobile/sessions/start` returns `{ initiatedViaOcpp: true, command }`, show `"Authorizing with charger... Plug in vehicle if not connected"` until `SESSION_STARTED` arrives or `GET /api/v1/mobile/profile` shows `activeSession !== null`.

---

## 8. QR Code Format & Deep Linking Strategy

- **Current CSMS QR Format:** `QR-<CHARGER_CODE>-<GUN_LABEL>` (e.g., `QR-CHG-KTM-1001-A`).
- **Recommended Universal Deep Link Sticker Format for Dispenser Hardware:**
  `https://app.primerenewables.com.np/charge?qr=QR-CHG-KTM-1001-A`
  - If the user scans via the in-app scanner, parse either raw `QR-...` or extract the `qr` query param.
  - If scanned via native iOS Camera / Android Lens, Universal Links / App Links launch PRIME CHARGE directly into the Pre-Charge sheet (or fall back to App Store / Play Store if uninstalled).

---

## 9. Payment Gateway Integration Blueprint (Nepal Market)

**Current Backend State:** The CSMS currently includes a **local payment simulator** (`WALLET`, `SIMULATED_ESEWA`, `SIMULATED_KHALTI`, `SIMULATED_CARD`, `FLEET_INVOICE`). **No live merchant gateway credentials are active yet.**

**Required Production Integration Before Public Launch:**
1. **eSewa ePay v2 / Khalti ePayment v2 / ConnectIPS / Fonepay QR:**
   - **Never** trust client-reported payment success (`simulateOutcome` must NOT be exposed to mobile customers — already blocked server-side via `requireCpoStaff`).
   - Implement server-side `POST /api/v1/mobile/wallet/topup/initiate` returning signed gateway payment URL / `pidx`.
   - Implement server-to-server webhook / lookup verification (`POST /api/v1/payments/webhooks/esewa`, `/khalti`) validating HMAC signatures and calling the merchant lookup API before crediting `customers.wallet_balance_npr` inside a PostgreSQL `SERIALIZABLE` transaction with idempotency key (`transaction_ref UNIQUE`).
2. **Minimum Pre-Charge Wallet Reserve:** Enforce a configurable minimum NPR balance (e.g., NPR 300) before authorizing individual `CUSTOMER` sessions, while exempting verified `FLEET_INVOICE` corporate drivers up to their fleet's `creditLimitNpr`.

---

## 10. Corporate Fleet Operator Support in Mobile App

- Fleet drivers provisioned via the CPO Admin Console (`fleet_operators` table) have individual phone numbers, passwords, and linked `customers` rows (`fleetId != null`).
- **Recommended Next Backend Addition for Fleet Mobile Login:** Add a `POST /api/v1/auth/fleet-login` endpoint authenticating against `fleet_operators` (phone + `verifyPassword(password, op.passwordHash)` where `status === 'ACTIVE'`) and issuing a scoped `CUSTOMER` token bound to that operator's `customerId` and `fleetId`.
- In the mobile UI, display a **"Corporate Fleet Account — Billed to <Fleet Name>"** badge and hide personal wallet top-up prompts when `profile.fleetId !== null`.

---

## 11. Offline Resilience & Low-Connectivity Handling (Nepal Corridors)

- **Station Cache:** Persist last-fetched station list & coordinates locally so drivers can view station locations and emergency hotlines in mountain tunnels or weak 3G/4G zones.
- **Network Status Banner:** Display a non-blocking offline indicator when `NetInfo` detects no connectivity; disable "Start Charging" until online while preserving the last known active session telemetry.
- **Idempotency Keys:** Send a UUID `Idempotency-Key` header on session start, stop, and wallet top-up calls so flaky cellular retries never double-charge or start duplicate sessions.

---

## 12. Push Notifications Architecture (FCM & APNs)

**Backend Addition Needed Before Mobile Release:**
- Add a `device_push_tokens` table (`id`, `userId`, `platform` (`IOS`|`ANDROID`), `fcmToken`, `updatedAt`) and endpoints `POST /api/v1/mobile/devices/register` and `DELETE /api/v1/mobile/devices/:token`.
- Trigger Firebase Cloud Messaging via the already-installed `firebase-admin` SDK (`admin.messaging().send(...)`) on:
  1. `SESSION_STARTED` (confirmation with charger ID & tariff)
  2. `SoC >= 80%` milestone (optional idle-fee warning)
  3. `SESSION_STOPPED` (final kWh & NPR VAT receipt summary)
  4. `FAULT_ALERT` (immediate notice if active session aborted due to charger fault)

---

## 13. Mobile Security Hardening Checklist

- **TLS 1.2+ Only:** Enforce HTTPS (`https://`) and `wss://` in production; block cleartext HTTP in Android `network_security_config.xml` and iOS App Transport Security (ATS).
- **Certificate Pinning:** Pin the leaf/intermediate SPKI hash of `api.primerenewables.com.np` (with backup pin for smooth rotation) to mitigate MITM attacks on public Wi-Fi.
- **No Secrets in App Binary:** Never embed `AUTH_TOKEN_SECRET`, merchant secret keys, or admin credentials in mobile builds. Restrict Google Maps mobile API keys by iOS Bundle ID and Android SHA-1 package fingerprint.
- **Root / Jailbreak Awareness:** Warn users or restrict saved card actions on compromised devices.
- **Biometric Re-Auth:** Optional Face ID / Fingerprint gate for wallet top-ups and account changes.

---

## 14. Connector Standard UX (CCS2 vs. GB/T vs. Type 2)

Nepal's EV fleet uniquely mixes **CCS2** (Tata, Hyundai, Kia, MG, BYD Atto 3 EU-spec) and **GB/T DC** (BYD China-spec, Neta, Seres, Dongfeng, Changan).
- During vehicle onboarding, require selecting `connectorPreference` (`CCS2` or `GBT`) and automatically highlight compatible guns on station cards.
- Before starting a session via QR scan, warn the user if the scanned gun's `connectorType` does not match their primary vehicle's `connectorPreference`.
- Display clear visual plug diagrams for CCS2 vs. GB/T on the connector selector so drivers never force the wrong gun.

---

## 15. Internationalization (English & Nepali) & Local Formatting

- Support instant switching between **English (`en`)** and **Nepali (`ne`)**.
- Format all currency in **NPR (`Rs. 1,250.50`)** with explicit **13% Nepal VAT** line-item transparency.
- Render all session timestamps in **Nepal Standard Time (NST, UTC+05:45)** while exchanging UTC ISO-8601 timestamps over the API.

---

## 16. Telemetry, Crash Reporting & Analytics

- **Crash Reporting:** Sentry or Firebase Crashlytics (scrub `Authorization` headers, tokens, phone numbers, and passwords before upload).
- **Operational Funnel Metrics:** Track QR scan -> start request -> charger accept latency -> stop completion rate -> payment success rate to detect hardware/firmware friction by charger OEM.

---

## 17. Automated Mobile Testing Strategy

1. **Unit Tests:** Token refresh interceptor, tariff/cost estimator, Haversine distance formatting, QR parser.
2. **Contract Tests:** Validate mobile DTOs against `/api/v1/docs/openapi.json` in CI.
3. **End-to-End Integration:** Run Detox / Maestro / Flutter Integration Test against a staging CSMS instance connected to the built-in OCPP WebSocket Charger Simulator (`CHG-KTM-1001`, etc.) to verify full Start -> MeterValues -> Stop -> Invoice flows.
4. **Field Hardware Testing:** Mandatory physical validation on both CCS2 and GB/T guns under 4G/3G switching before Play Store / App Store release.

---

## 18. CI/CD, App Store & Play Store Release Pipeline

- **Environments:** `dev` (local/staging CSMS), `staging` (staging Cloud SQL + sandbox eSewa/Khalti), `production` (`api.primerenewables.com.np`).
- **Build Automation:** Fastlane / EAS Build / Codemagic generating signed `.aab` (Google Play) and `.ipa` (TestFlight / App Store Connect).
- **API Version Header:** Send `X-Client-Platform: ios|android` and `X-App-Version: 1.0.0` headers (already allowlisted in CSMS CORS middleware) so the backend can enforce minimum supported app versions gracefully.

---

## 19. Backend Gaps to Complete Before Public Mobile Launch

| Priority | Backend Enhancement Required | Status Today |
|---|---|---|
| **P0 (Blocker)** | Live Nepal payment gateway integration (eSewa / Khalti / ConnectIPS) with server-verified webhooks | Simulated only |
| **P0 (Blocker)** | Fleet operator phone+password login endpoint (`POST /api/v1/auth/fleet-login`) | Table & scrypt hashes ready; endpoint pending |
| **P1 (High)** | Push notification token registry (`device_push_tokens`) + FCM dispatch hooks | `firebase-admin` installed; table & hooks pending |
| **P1 (High)** | Password reset flow (SMS OTP / email verification link with short-lived token) | Pending SMS/SMTP provider |
| **P2 (Medium)** | Driver downloadable PDF receipt endpoint (`GET /api/v1/mobile/sessions/:id/receipt`) | JSON invoice ready; mobile PDF generator pending |
| **P2 (Medium)** | Redis-backed session/WS pub-sub & distributed rate limiter for multi-replica scaling | Redis container in `docker-compose.yml`; wiring pending |

---

## 20. Suggested Delivery Roadmap (12-Week Phased Plan)

- **Weeks 1–2 (Foundation):** Mobile scaffold, secure token storage, `/api/v1/auth/*` login/register/refresh, profile & vehicle management.
- **Weeks 3–4 (Discovery & Maps):** Google Maps station pins, `/api/v1/mobile/stations` GPS sorting, CCS2/GB/T filters, station details.
- **Weeks 5–7 (QR & Live OCPP Charging):** QR scanner, `/ws/live` WebSocket client + polling fallback, Start/Monitor/Stop flow tested against CSMS OCPP Simulator.
- **Weeks 8–9 (Payments, Fleet & Push):** Production eSewa/Khalti webhooks, wallet reserve rules, corporate fleet driver login, FCM push alerts.
- **Weeks 10–11 (Field Testing & Security Audit):** Physical CCS2 & GB/T charger testing in Kathmandu/Pokhara, certificate pinning, penetration test.
- **Week 12 (Store Launch):** Google Play & Apple App Store rollout with staged 10% -> 50% -> 100% release.
