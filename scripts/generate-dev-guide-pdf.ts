/**
 * Generates the comprehensive PRIME CHARGE CSMS Developer, Modification & Debugging Guide PDF.
 * Outputs to both:
 *   - documentation/PRIME-CHARGE-CSMS-Developer-Debugging-Guide.pdf
 *   - public/documentation/PRIME-CHARGE-CSMS-Developer-Debugging-Guide.pdf
 *
 * Run anytime to regenerate: npx tsx scripts/generate-dev-guide-pdf.ts
 */

import fs from 'fs';
import path from 'path';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

const BRAND_RED: [number, number, number] = [200, 16, 46];
const DARK_SLATE: [number, number, number] = [15, 23, 42];
const MUTED_SLATE: [number, number, number] = [71, 85, 105];
const LIGHT_BG: [number, number, number] = [248, 250, 252];
const BORDER_GRAY: [number, number, number] = [226, 232, 240];

function buildGuidePdf(): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let cursorY = 18;

  const ensureSpace = (neededMm: number) => {
    if (cursorY + neededMm > pageHeight - 18) {
      doc.addPage();
      cursorY = 18;
    }
  };

  const cleanText = (value: string) => value.replace(/`/g, '').replace(/\*\*/g, '');

  const addSectionHeader = (num: string, title: string, subtitle?: string) => {
    ensureSpace(46);
    doc.setFillColor(...BRAND_RED);
    doc.rect(marginX, cursorY, 3, 8.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...DARK_SLATE);
    doc.text(`${num}. ${cleanText(title)}`, marginX + 6, cursorY + 6.2);
    cursorY += 13.5;
    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.8);
      doc.setTextColor(...MUTED_SLATE);
      const lines = doc.splitTextToSize(cleanText(subtitle), contentWidth);
      doc.text(lines, marginX, cursorY);
      cursorY += lines.length * 4.3 + 3.2;
    } else {
      cursorY += 2;
    }
  };

  const addSubHeader = (title: string) => {
    ensureSpace(16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.2);
    doc.setTextColor(...BRAND_RED);
    doc.text(cleanText(title), marginX, cursorY);
    cursorY += 5.8;
  };

  const addBulletList = (items: Array<{ lead: string; text: string }>) => {
    for (const item of items) {
      const lead = cleanText(item.lead);
      const text = cleanText(item.text);
      doc.setFontSize(8.5);
      const combined = `${lead}: ${text}`;
      const wrapped = doc.splitTextToSize(combined, contentWidth - 5);
      ensureSpace(wrapped.length * 4.2 + 2.5);
      doc.setFillColor(...BRAND_RED);
      doc.circle(marginX + 1.5, cursorY - 1.2, 0.85, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...DARK_SLATE);
      const leadText = `${lead}: `;
      const leadW = doc.getTextWidth(leadText);
      if (leadW < contentWidth - 25) {
        doc.text(leadText, marginX + 4.5, cursorY);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(30, 41, 59);
        const firstRest = wrapped[0].slice(lead.length + 1).trimStart();
        doc.text(firstRest, marginX + 4.5 + leadW, cursorY);
        if (wrapped.length > 1) {
          doc.text(wrapped.slice(1), marginX + 4.5, cursorY + 4.1);
        }
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(30, 41, 59);
        doc.text(wrapped, marginX + 4.5, cursorY);
      }
      cursorY += wrapped.length * 4.1 + 2.0;
    }
    cursorY += 2;
  };

  const addCodeBlock = (lines: string[]) => {
    const height = lines.length * 4.1 + 5;
    ensureSpace(height + 3);
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(marginX, cursorY - 2, contentWidth, height, 1.8, 1.8, 'F');
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(226, 232, 240);
    lines.forEach((line, idx) => {
      doc.text(line, marginX + 3.5, cursorY + 2.5 + idx * 4.1);
    });
    cursorY += height + 3;
  };

  const addTable = (head: string[], body: string[][], colWidths?: Record<number, { cellWidth: number }>) => {
    ensureSpace(24);
    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX, bottom: 16 },
      head: [head.map(cleanText)],
      body: body.map((row) => row.map(cleanText)),
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7.7,
        cellPadding: 2.2,
        textColor: [30, 41, 59],
        lineColor: BORDER_GRAY,
        lineWidth: 0.2,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: DARK_SLATE,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.9,
      },
      alternateRowStyles: {
        fillColor: LIGHT_BG,
      },
      columnStyles: colWidths,
    });
    cursorY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  };

  // ==================== COVER / TITLE HEADER ====================
  doc.setFillColor(...DARK_SLATE);
  doc.rect(0, 0, pageWidth, 64, 'F');
  doc.setFillColor(...BRAND_RED);
  doc.rect(0, 61, pageWidth, 3, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(248, 113, 113);
  doc.text('PRIME RENEWABLES PVT. LTD.  |  TECHNICAL HANDBOOK', marginX, 16);

  doc.setFontSize(22);
  doc.setTextColor(255, 255, 255);
  doc.text('PRIME CHARGE CSMS', marginX, 29);

  doc.setFontSize(13);
  doc.setTextColor(226, 232, 240);
  doc.text('Complete Architecture, Code Modification & Debugging Guide', marginX, 38);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    'Covers every frontend module, backend route, PostgreSQL table, OCPP 1.6J/2.0.1 WebSocket gateway,',
    marginX,
    48
  );
  doc.text(
    'security & MFA subsystem, mobile API, payment gateway verification, and step-by-step debugging workflows.',
    marginX,
    53
  );

  cursorY = 74;

  // Quick Metadata Strip
  addTable(
    ['Stack Layer', 'Technology & Entry Point', 'Primary Purpose'],
    [
      ['Frontend SPA', 'React 19 + Vite 8 + Tailwind CSS v4 (src/App.tsx)', 'Admin/CPO operator console, live charger cards, maps, billing PDFs'],
      ['Backend HTTP & WS', 'Node.js + Express 4 + ws (server.ts, port 3000)', 'REST API (/api & /api/v1), OCPP gateway (/ocpp/:code), live stream (/ws/live)'],
      ['Database & ORM', 'PostgreSQL (Cloud SQL) + Drizzle ORM (src/db/schema.ts)', '26 relational tables covering stations, chargers, OCPP, sessions, fleets, billing, auth'],
      ['Auth & Security', 'Local scrypt + HMAC tokens + TOTP MFA + Firebase Auth', 'RBAC (9 roles), multi-tenant CPO isolation, session revocation, audit logs'],
      ['Testing & Export', 'Vitest 5 (48 tests) + jsPDF + jspdf-autotable', 'Automated security/OCPP/billing tests + Nepal VAT invoice & fleet PDF reports'],
    ],
    { 0: { cellWidth: 30 }, 1: { cellWidth: 72 } }
  );

  // ==================== SECTION 1: QUICK START & COMMANDS ====================
  addSectionHeader(
    '1',
    'Essential Commands & Local Development Workflow',
    'Run these commands from the project root directory to develop, validate types, run automated tests, sync the PostgreSQL schema, and build for production.'
  );

  addTable(
    ['Command', 'What It Runs', 'When To Use'],
    [
      ['npm run dev', 'tsx server.ts (Express + Vite middleware on port 3000)', 'Local development with unified API, OCPP WS, and React SPA'],
      ['npm run lint', 'tsc --noEmit', 'Verify zero TypeScript errors across frontend & backend before deploying'],
      ['npm run build', 'vite build', 'Compile production frontend bundle into /dist'],
      ['npm run start', 'node --import tsx server.ts', 'Start production server serving /dist + API + WebSockets'],
      ['npm test', 'vitest run', 'Run all 48 automated tests (OCPP, billing, security hardening, mobile API)'],
      ['npm run db:push', 'drizzle-kit push --config=src/db/drizzle.config.ts', 'Push schema changes from src/db/schema.ts to PostgreSQL'],
      ['npx tsx scripts/generate-dev-guide-pdf.ts', 'Regenerates this developer PDF guide', 'Re-run after major architectural changes to update the PDF manual'],
    ],
    { 0: { cellWidth: 56 }, 1: { cellWidth: 64 } }
  );

  // ==================== SECTION 2: COMPLETE CODEBASE DIRECTORY MAP ====================
  addSectionHeader(
    '2',
    'Complete Project Directory Map',
    'Use this map to locate the exact file responsible for any UI view, backend route, OCPP message, utility, or database table.'
  );

  addTable(
    ['Path / File', 'Responsibility & Where To Edit'],
    [
      ['server.ts', 'Main server entry point: Express setup, middleware order, rate limiters, /api + /api/v1 router mounts, /ocpp/:chargerCode & /ws/live WebSocket upgrade handlers, Vite dev / static dist serving.'],
      ['vite.config.ts / index.html / src/index.css', 'Vite build config, HTML page title/meta, Tailwind CSS v4 global theme tokens & custom dark/red glow styling.'],
      ['Dockerfile / docker-compose.yml / .env.example', 'Hardened non-root production container, isolated Postgres/Redis Docker compose stack, and complete environment variable reference.'],
      ['src/App.tsx', 'Top-level React router/tab switcher (12 operator tabs), live WebSocket refresh listener, CUSTOMER role block, Google Maps quota banner.'],
      ['src/context/AuthContext.tsx', 'Client auth state, token storage/refresh, organization tenant switcher, login/logout/change-password helpers, Firebase auth sync.'],
      ['src/components/AuthScreen.tsx', 'Login & first-run admin setup UI, including conditional 6-digit TOTP MFA verification step when backend returns MFA_REQUIRED.'],
      ['src/components/Layout.tsx', 'Fixed collapsible sidebar drawer, dynamic navigation groups, compact header (theme toggle + notifications), circular user profile menu & Change Password modal.'],
      ['src/components/modules/*.tsx (11 files)', 'Individual feature modules (Dashboard, Stations Map, Chargers & OCPP, Live Charger Card, OCPP Logs, Simulator, Sessions & Tariffs, Customers & Fleets, Billing Modals, Financial/Energy/Maintenance/Orgs, Add Admin).'],
      ['src/lib/*.ts (9 files)', 'Frontend API client (api.ts), Nepal VAT invoice & fleet billing PDF generator (billingPdf.ts), station/dashboard exports, image compression/upload helper, Firebase client/admin SDKs, OCPP fault diagnostics.'],
      ['src/db/schema.ts & src/db/index.ts', 'All 26 Drizzle PostgreSQL table definitions + PostgreSQL connection pool with optional SSL/TLS (SQL_SSL).'],
      ['src/db/seed.ts & src/db/drizzle.config.ts', 'Drizzle Kit config and legacy demo seed script (ensureSeedData() is disabled in production so removed demo records never reappear).'],
      ['src/server/auth.ts', 'scrypt password hashing, strength validation, AES-256-GCM field encryption, RFC-6238 TOTP MFA, HMAC access/refresh token signing with jti & tokenVersion, JTI revocation helpers, RBAC & tenant guards.'],
      ['src/server/billing.ts', 'Nepal EV charging tariff & VAT calculation engine (energy charge + idle fee + service fee + 13% VAT + CPO electricity cost/margin).'],
      ['src/server/middleware/security.ts', 'Security headers (CSP, nosniff, Referrer-Policy, Permissions-Policy, HSTS), HTTPS enforcement, CORS allowlist, bounded IP rate limiters, SSRF URL validator, UUID validator, eSewa HMAC-SHA256 helper, log redaction, global JSON error handler.'],
      ['src/server/routes/authRoutes.ts', 'Login, registration, first-run bootstrap, MFA setup/verify/disable, logout, refresh rotation + reuse detection, password reset, organizations CRUD, user CRUD & status control.'],
      ['src/server/routes/operationsRoutes.ts', 'Stations, Power Cabinets, Chargers (gun configs, unique chargerCode, public/private toggle, OCPP credential provisioning), Connectors, OCPP Logs, Remote Commands, Simulator controls, Charging Sessions start/stop.'],
      ['src/server/routes/businessRoutes.ts', 'Tariffs, Customers, Vehicles, RFID tokens, Fleets & multi-operator auth, Payments, eSewa/Khalti gateway verification, Refunds, Financial Reconciliation, Energy Meters/Load Profiles, Faults, Maintenance, Notifications, Audit Logs.'],
      ['src/server/routes/mobileRoutes.ts', 'Dedicated mobile driver API (/api/v1/mobile/* & /api/mobile/*): public station discovery with Haversine distance, QR resolution, driver profile/vehicles, remote start/stop, receipts, wallet top-ups.'],
      ['src/server/ocpp/{gateway,validator,simulator,types}.ts', 'OCPP 1.6J / 2.0.1 WebSocket server, schema validator, TLS/Basic Auth enforcement, firmware SSRF/SHA-256 guard, in-flight command dedupe, and virtual charger simulator.'],
      ['src/server/openapi.ts', 'OpenAPI 3.1 JSON spec & Swagger HTML renderer (served at /api/docs in dev or when ENABLE_API_DOCS=true).'],
      ['src/server/__tests__/*.test.ts (4 files)', '48 Vitest unit/integration tests covering OCPP conformance, billing math, mobile API isolation, and mandatory security hardening controls.'],
    ],
    { 0: { cellWidth: 58 } }
  );

  // ==================== SECTION 3: FRONTEND MODULES & HOW TO MODIFY ====================
  addSectionHeader(
    '3',
    'Frontend Architecture — Where & How to Make UI Changes',
    'Every tab in the CSMS operator console maps cleanly to a modular component under src/components/modules/. All API calls pass through apiFetch() in src/lib/api.ts, which automatically attaches the Bearer token and handles token refresh.'
  );

  addTable(
    ['UI Tab / Component', 'File Path', 'What It Controls & Key Edit Points'],
    [
      ['Dashboard', 'modules/DashboardView.tsx', 'KPI summary cards, real-time station/charger counts, revenue/energy charts (Recharts), dashboard CSV/PDF export via lib/dashboardExport.ts.'],
      ['Stations & Map', 'modules/StationsMapView.tsx', 'Interactive Google Map (@vis.gl/react-google-maps), Station Details & Live Status, station image upload, and Public/Private visibility toggle per charger.'],
      ['Chargers & OCPP', 'modules/ChargersOcppView.tsx', 'Charger registration (unique chargerCode, gun combinations: 2x CCS2, 2x GB/T, CCS2 + GB/T, image upload), OCPP credentials, remote start/stop/reset commands, public/private status.'],
      ['Live Charger Card', 'modules/LiveChargerCard.tsx', 'Dual-connector A/B live display with red glow theme, Station Name + unique Charger Code, EV graphic when standby/disconnected, live Voltage/Current/Power/SOC/Energy/Time parameters when charging.'],
      ['OCPP Terminal Logs', 'modules/OcppTerminalLogsView.tsx', 'Raw OCPP 1.6J / 2.0.1 CALL / CALLRESULT / CALLERROR frame viewer with search, direction filters, and fault diagnostics via lib/ocppDiagnostics.ts.'],
      ['Charger Simulator', 'modules/SimulatorView.tsx', 'Virtual OCPP charger launcher for testing BootNotification, StatusNotification, MeterValues, Start/StopTransaction, and Fault injection without physical hardware.'],
      ['Sessions & Tariffs', 'modules/SessionsBillingView.tsx', 'Active/historical charging sessions, manual start/stop, tariff rule management (per-kWh, idle fee, VAT %), individual/group invoice triggers.'],
      ['Customers & Fleets', 'modules/CustomersFleetsView.tsx', 'Customer directory (filter by email/phone), vehicle & RFID management, corporate Fleet creation, multi-operator phone + password management (with authorizer confirmation), fleet daily/monthly/yearly billing PDFs.'],
      ['Billing Modals & PDFs', 'modules/BillingModals.tsx & lib/billingPdf.ts', 'Modal workflows for recording payments, refunds, group/individual customer bills, and jsPDF Nepal VAT bill layout (company header, PAN/VAT, itemized kWh, 13% VAT, totals).'],
      ['Financial / Energy / Maint / Orgs', 'modules/FinancialEnergyView.tsx', 'Multi-mode view controlled by `mode` prop: payments & reconciliation, energy meters & load profiles, fault/maintenance tickets, and multi-tenant CPO organizations.'],
      ['Add Admin & Users', 'modules/AddAdminView.tsx', 'Create staff/admin accounts, assign any of the 9 RBAC roles, toggle ACTIVE/SUSPENDED status, view role permissions.'],
    ],
    { 0: { cellWidth: 32 }, 1: { cellWidth: 46 } }
  );

  addSubHeader('Common Frontend Modification Recipes');
  addBulletList([
    {
      lead: 'Add a new sidebar tab',
      text: '1) Add the new tab ID to `NavTab` and `NAV_GROUPS` in `src/components/Layout.tsx`. 2) Create your component in `src/components/modules/`. 3) Render it conditionally inside `src/App.tsx` where `activeTab === ...`.',
    },
    {
      lead: 'Change Live Charger Card fields or glow color',
      text: 'Edit `src/components/modules/LiveChargerCard.tsx`. The red neon glow uses Tailwind shadow/border classes (`shadow-[0_0_...]`, `border-red-500/...`). Disconnected state renders the EV silhouette SVG; connected state renders dynamic `meterValues` / `connector` telemetry.',
    },
    {
      lead: 'Modify VAT rate, currency, or PDF bill design',
      text: 'Update billing calculations in `src/server/billing.ts` (backend source of truth, default 13% Nepal VAT) and update PDF visual formatting/headers/columns in `src/lib/billingPdf.ts`.',
    },
    {
      lead: 'Change image upload limits or compression',
      text: 'Edit `src/lib/imageUpload.ts` (client-side base64 resize/compression) and verify `express.json({ limit: "6mb" })` in `server.ts`.',
    },
    {
      lead: 'Update Live WebSocket reconnection or event handling',
      text: 'Edit `connectLiveWebSocket()` in `src/lib/api.ts`. Auth token is sent via `Sec-WebSocket-Protocol: ["prime-auth.<token>"]` (never in URL query string).',
    },
  ]);

  // ==================== SECTION 4: BACKEND API, AUTH & RBAC ====================
  addSectionHeader(
    '4',
    'Backend API Architecture, Auth & RBAC',
    'All API routers are mounted twice in server.ts: under /api (used by the web admin SPA) and under /api/v1 (versioned REST contract for mobile apps and external partners).'
  );

  addTable(
    ['Router File', 'Key Endpoint Groups', 'Auth & Security Controls Applied'],
    [
      ['routes/authRoutes.ts', '/auth/login, /register, /logout, /refresh, /me, /change-password, /bootstrap-admin, /auth/mfa/{setup,verify,disable}, /auth/password-reset/{request,confirm}, /organizations, /users', 'Strict 20 req/min/IP rate limit, 5-attempt 15-min lockout, TOTP MFA, JTI revocation, refresh reuse detection, strong password checks, zero initial customer wallet balance.'],
      ['routes/operationsRoutes.ts', '/stations, /power-cabinets, /chargers, /chargers/:id/ocpp-credentials, /connectors, /ocpp/logs, /ocpp/commands, /simulator/*, /sessions, /sessions/:id/stop', 'requireAuth + requireCpoStaff (or customer ownership for public chargers), tenant isolation on all 5 simulator endpoints, SSRF check on camera URLs, db.transaction on session start/stop.'],
      ['routes/businessRoutes.ts', '/tariffs, /customers, /vehicles, /rfid-tokens, /fleets, /fleets/:id/operators, /payments, /payments/verify-gateway, /payments/:id/refund, /reports/reconciliation, /energy/*, /faults, /maintenance, /notifications, /audit-logs', 'Granular finance/maintenance/ops RBAC, Idempotency-Key + db.transaction on payments & refunds, server-side eSewa HMAC-SHA256 & Khalti lookup verification, fleet operator authorizer password check.'],
      ['routes/mobileRoutes.ts', '/mobile/stations, /mobile/stations/:id, /mobile/qr/:code, /mobile/profile, /mobile/vehicles, /mobile/sessions, /mobile/sessions/start, /mobile/sessions/:id/stop, /mobile/payments', 'Exposes ONLY public chargers (isPublic = true), strips CPO internal costs/margins, strict driver object ownership on every read/write, UUID path validation.'],
    ],
    { 0: { cellWidth: 38 }, 1: { cellWidth: 68 } }
  );

  addSubHeader('Where Credentials, Tokens & Roles Are Managed');
  addBulletList([
    {
      lead: 'Main user accounts',
      text: 'Stored in PostgreSQL `users` table (`email`, salted scrypt `password_hash`, `role`, `organization_id`, `token_version`, `mfa_enabled`, AES-256-GCM `mfa_secret_enc`, `failed_login_attempts`, `locked_until`).',
    },
    {
      lead: 'Fleet individual operators',
      text: 'Stored in PostgreSQL `fleet_operators` table (`fleet_id`, `full_name`, `phone`, salted scrypt `password_hash`, `status`). Adding/removing operators requires authorizer password verification.',
    },
    {
      lead: '9 Enterprise RBAC Roles (src/server/auth.ts)',
      text: '`PLATFORM_SUPER_ADMIN`, `PLATFORM_SUPPORT_ADMIN` (cross-tenant), `CPO_ADMIN`, `STATION_MANAGER`, `OPERATIONS_OPERATOR`, `FINANCE_MANAGER`, `MAINTENANCE_TECHNICIAN`, `FLEET_MANAGER` (tenant-scoped), and `CUSTOMER` (strictly blocked from CPO admin routes with 403 `CPO_STAFF_REQUIRED`).',
    },
    {
      lead: 'Token formats',
      text: 'Local access tokens use `pc_loc.<payload>.<hmac>` (1h TTL); refresh tokens use `pc_ref.<payload>.<hmac>` (14d TTL). Both embed `jti` (revoked in `revoked_tokens`) and `tv` (matched against `users.token_version`). Firebase ID tokens are verified via `firebase-admin`.',
    },
  ]);

  // ==================== SECTION 5: DATABASE SCHEMA & MIGRATIONS ====================
  addSectionHeader(
    '5',
    'PostgreSQL Database Schema (26 Tables) & Safe Migrations',
    'Defined in src/db/schema.ts using Drizzle ORM and connected via pg.Pool in src/db/index.ts. All queries use parameterized Drizzle builders to prevent SQL injection.'
  );

  addTable(
    ['Domain', 'PostgreSQL Tables (src/db/schema.ts)', 'Key Relationships & Notes'],
    [
      ['Multi-Tenant & Security (5)', 'organizations, users, revoked_tokens, password_reset_tokens, audit_logs', 'Every tenant record references organizations.id. revoked_tokens stores logged-out/rotated JTIs. audit_logs records security & financial events.'],
      ['Charging Infrastructure (4)', 'stations, power_cabinets, chargers, connectors', 'stations -> chargers (chargerCode, gunConfig, isPublic, ocppAuthPasswordHash) -> connectors (connectorNumber, connectorType, qrCode, operationalStatus).'],
      ['OCPP & Telemetry (3)', 'ocpp_messages, remote_commands, meter_values', 'Full OCPP JSON-RPC frame log, remote command status queue, and live per-session V/A/kW/kWh/SoC telemetry samples.'],
      ['Customers & Fleets (5)', 'fleets, fleet_operators, customers, vehicles, rfid_tokens', 'fleets have multiple fleet_operators (separate phone/password) whose sessions bill to the parent fleet. customers link to users, vehicles, and RFID tags.'],
      ['Billing & Payments (3)', 'tariffs, charging_sessions, payments', 'charging_sessions links charger/connector/customer/fleet/tariff and stores calculated subtotal, VAT, total, cost & margin. payments has indexed idempotency_key and gateway_verified.'],
      ['Energy, Health & Alerts (6)', 'energy_meters, energy_readings, load_profiles, faults, maintenance_tickets, notifications', 'Grid/solar/BESS meter logs, dynamic load profiles, charger fault history, technician work orders, and admin security/operational notifications.'],
    ],
    { 0: { cellWidth: 36 }, 1: { cellWidth: 66 } }
  );

  addSubHeader('Safe Schema Modification Rules');
  addBulletList([
    {
      lead: 'Adding columns or tables',
      text: 'Edit `src/db/schema.ts`, then run `npm run db:push` (or Cloud SQL schema update). Always give new columns on non-empty tables a `.default(...)` or allow `NULL`.',
    },
    {
      lead: 'Avoid interactive Drizzle prompts on non-empty tables',
      text: 'Do not add `.unique()` directly to a brand-new column on a populated table via non-interactive `drizzle-kit push` (Drizzle may prompt to truncate). Instead, add a standard `index(...)` and enforce uniqueness in application transactions (as done for `payments.idempotencyKey`), or add the unique constraint via explicit SQL after backfilling.',
    },
    {
      lead: 'Production PostgreSQL TLS',
      text: 'In `src/db/index.ts`, set `SQL_SSL=true` and optionally `SQL_SSL_CA` to encrypt DB traffic in production.',
    },
  ]);

  // ==================== SECTION 6: OCPP GATEWAY & WEBSOCKETS ====================
  addSectionHeader(
    '6',
    'OCPP 1.6J / 2.0.1 Gateway & Real-Time WebSockets',
    'Hardware EV chargers connect over WebSocket to /ocpp/:chargerCode; the web admin console and mobile apps receive live telemetry over /ws/live.'
  );

  addBulletList([
    {
      lead: 'OCPP Connection URL',
      text: '`wss://<your-domain>/ocpp/<CHARGER_CODE>` with subprotocol `ocpp1.6` or `ocpp2.0.1`. Frame payload cap is `256 KB` with a 60-second ping/pong watchdog.',
    },
    {
      lead: 'Charger Authentication (Basic Auth)',
      text: 'Provision per-charger credentials via `POST /api/chargers/:id/ocpp-credentials` (stores scrypt hash in `chargers.ocpp_auth_password_hash`). Set `OCPP_REQUIRE_TLS=true` and `OCPP_REQUIRE_AUTH=true` in production. Failed handshakes return HTTP 401 and log `OCPP_AUTH_FAILED` in `audit_logs` + `notifications`.',
    },
    {
      lead: 'Supported OCPP Actions (src/server/ocpp/gateway.ts)',
      text: 'Inbound: `BootNotification`, `Heartbeat`, `StatusNotification`, `Authorize`, `StartTransaction`, `StopTransaction`, `MeterValues`, `TransactionEvent` (2.0.1), `SecurityEventNotification`. Outbound remote commands: `RemoteStartTransaction`, `RemoteStopTransaction`, `Reset`, `UnlockConnector`, `ChangeAvailability`, `ChangeConfiguration`, `UpdateFirmware`, `GetDiagnostics`, `GetLog`.',
    },
    {
      lead: 'Adding a new OCPP action',
      text: '1) Add payload schema in `src/server/ocpp/validator.ts`. 2) Add handler branch inside `handleOcppCall()` or `sendRemoteCommand()` in `src/server/ocpp/gateway.ts`. 3) Add unit test in `src/server/__tests__/ocpp-conformance.test.ts`.',
    },
    {
      lead: 'Firmware & Diagnostics URL Security',
      text: '`UpdateFirmware`, `GetDiagnostics`, and `GetLog` enforce `isSafePublicUrl(..., { requireHttps: true })` (blocks private/loopback/metadata IPs) and validate optional 64-hex-character `firmwareChecksumSha256`.',
    },
    {
      lead: 'Live Event Stream (/ws/live)',
      text: 'Authenticates via `Sec-WebSocket-Protocol: prime-auth.<token>` (or `Authorization: Bearer` header for native mobile), verifies active status, JTI revocation, and `tokenVersion`, and isolates events by organization & role (customers never receive CPO OCPP frames or other drivers\' telemetry).',
    },
  ]);

  // ==================== SECTION 7: ENVIRONMENT VARIABLES ====================
  addSectionHeader(
    '7',
    'Environment Variables Reference (.env.example)',
    'Never commit `.env` or put server secrets in `VITE_*` variables. Only `VITE_*` variables are bundled into frontend JavaScript.'
  );

  addTable(
    ['Variable', 'Dev Default', 'Production Requirement / Purpose'],
    [
      ['SQL_HOST / PORT / DB_NAME / USER / PASSWORD', 'localhost / 5432', 'Cloud SQL or PostgreSQL credentials (use least-privilege app DB user in prod)'],
      ['SQL_SSL / SQL_SSL_REJECT_UNAUTHORIZED / SQL_SSL_CA', 'false / true', 'Set SQL_SSL=true in production to enforce TLS to PostgreSQL'],
      ['AUTH_TOKEN_SECRET', 'ephemeral warning', 'REQUIRED in prod (openssl rand -hex 32); signs local access & refresh tokens'],
      ['DATA_ENCRYPTION_KEY', 'fallback dev key', 'REQUIRED in prod (openssl rand -hex 32); AES-256-GCM key for TOTP MFA secrets'],
      ['ENFORCE_HTTPS', 'false', 'Set true in production behind TLS proxy to reject/redirect plaintext HTTP'],
      ['OCPP_REQUIRE_TLS / OCPP_REQUIRE_AUTH', 'false / false', 'Set BOTH true in production to mandate WSS/TLS and charger Basic Auth'],
      ['ENABLE_API_DOCS', 'true (non-prod)', 'Keep false in production to hide /api/docs Swagger UI'],
      ['CORS_ALLOWED_ORIGINS', 'same-origin only', 'Comma-separated list of allowed external frontend/mobile origins'],
      ['ESEWA_SECRET_KEY / KHALTI_SECRET_KEY', 'empty (fail-closed)', 'Server-only merchant keys for /api/payments/verify-gateway'],
      ['PRIME_ADMIN_PASSWORD', 'optional', 'Optional env override password for anil.prenew@gmail.com / admin@primecharge.com.np'],
      ['VITE_GOOGLE_MAPS_API_KEY', 'optional', 'Public browser Maps API key (restrict by HTTP referrer in GCP Console)'],
      ['PORT / APP_URL / REDIS_*', '3000 / localhost', 'Server listen port (3000), canonical public URL, optional Redis credentials'],
    ],
    { 0: { cellWidth: 62 }, 1: { cellWidth: 32 } }
  );

  // ==================== SECTION 8: COMPREHENSIVE DEBUGGING PLAYBOOK ====================
  addSectionHeader(
    '8',
    'Complete Debugging & Troubleshooting Playbook',
    'Step-by-step diagnosis and resolution procedures for every common backend, frontend, database, OCPP, payment, and security issue.'
  );

  addTable(
    ['Symptom / Error Code', 'Likely Root Cause', 'Exact Diagnostic & Fix Steps'],
    [
      ['Dev server fails to start or hangs on port 3000', 'Port 3000 already bound, syntax error in server.ts, or bad DB env var', '1) Run `npm run lint` to catch TS errors. 2) Check `GET /api/health`. 3) Verify `.env` SQL_HOST/SQL_PASSWORD. 4) Check terminal logs for stack trace.'],
      ['401 TOKEN_REVOKED or TOKEN_VERSION_MISMATCH', 'User logged out, changed password, was suspended, or a rotated refresh token was replayed', 'Expected security behavior. Sign in fresh via `/api/auth/login`. Check `audit_logs` for `REFRESH_TOKEN_REUSE_DETECTED` if unexpected.'],
      ['401 MFA_REQUIRED / INVALID_MFA_CODE', 'Account has TOTP MFA enabled (`users.mfa_enabled = true`) or device clock is skewed', 'Enter current 6-digit authenticator code in the MFA prompt. Ensure server & phone clocks use NTP. To reset MFA manually in emergency, clear `mfa_enabled=false, mfa_secret_enc=NULL` in `users`.'],
      ['423 ACCOUNT_LOCKED', '5 consecutive failed password or MFA attempts locked account for 15 minutes', 'Wait 15 minutes, or reset `failed_login_attempts=0, locked_until=NULL` on the row in `users`. Check `audit_logs` & `notifications` for source IP.'],
      ['429 RATE_LIMIT_EXCEEDED', 'Exceeded 20 req/min on auth routes or 300 req/min on general API from same IP', 'Read `Retry-After` response header. In dev/testing, wait 60s or restart server (in-memory bucket resets). Check `trust proxy` setting behind load balancers.'],
      ['403 CPO_STAFF_REQUIRED or Cross-Tenant 403', 'Logged-in user has `CUSTOMER` role or belongs to a different `organization_id`', 'Inspect `users.role` and `users.organization_id`. Super admins can switch active tenant via the sidebar organization selector (`X-Organization-Id` header).'],
      ['403 CORS_ORIGIN_DENIED', 'Browser request Origin is not in `CORS_ALLOWED_ORIGINS` or `APP_URL`', 'Add exact scheme+host+port (no trailing slash) to `CORS_ALLOWED_ORIGINS` in `.env` and restart server.'],
      ['OCPP charger fails to connect (HTTP 401/403/404)', 'ChargerCode not registered in `chargers`, wrong Basic Auth, missing `ocpp1.6` subprotocol, or `OCPP_REQUIRE_TLS=true` without proxy header', '1) Verify `chargers.charger_code` matches URL `/ocpp/<CODE>` (case-sensitive). 2) Re-provision credentials via `POST /api/chargers/:id/ocpp-credentials`. 3) Check `audit_logs` for `OCPP_AUTH_FAILED`. 4) Ensure Nginx forwards `X-Forwarded-Proto: https`, `Upgrade`, `Connection`, `Authorization`.'],
      ['Live dashboard cards not updating automatically', '`/ws/live` WebSocket blocked by proxy or missing `Sec-WebSocket-Protocol` forwarding', 'Open Browser DevTools -> Network -> WS -> inspect `/ws/live`. Confirm HTTP 101 Switching Protocols and `Sec-WebSocket-Protocol: prime-auth.<token>` header is forwarded by reverse proxy.'],
      ['Charger missing from Mobile App (`/api/mobile/stations`)', 'Charger is set to Private (`is_public = false`) or station is not `OPERATIONAL`', 'Go to Stations -> Station Details & Live Status -> toggle charger from Private to **Public**, and confirm station operating status is `OPERATIONAL`.'],
      ['Camera URL or OCPP Firmware URL rejected (400)', 'SSRF protection (`isSafePublicUrl`) blocked localhost, RFC-1918 private IP, HTTP (for firmware), or cloud metadata URL', 'Use a valid public HTTPS hostname/URL. Never pass `127.0.0.1`, `10.x`, `192.168.x`, or `169.254.169.254`.'],
      ['Payment verification returns 400 or 503', '`ESEWA_SECRET_KEY` / `KHALTI_SECRET_KEY` missing (503 fail-closed), HMAC signature mismatch, or duplicate `Idempotency-Key`', 'Verify merchant secrets in `.env`. Confirm `signed_field_names` and `total_amount` match eSewa callback exactly. Use `GET /api/reports/reconciliation` to audit settled payments vs completed sessions.'],
      ['Drizzle `db:push` fails with TTY prompt', 'Schema change requires destructive confirmation (e.g., adding UNIQUE on non-empty table)', 'Replace `.unique()` with `index()` in `src/db/schema.ts`, or run explicit SQL migration first before pushing schema.'],
      ['Google Maps fails or shows quota banner', 'Missing/invalid `VITE_GOOGLE_MAPS_API_KEY` or billing quota exceeded', 'Set valid referrer-restricted key in `.env` (`VITE_GOOGLE_MAPS_API_KEY`), rebuild frontend (`npm run build`), and verify Maps JavaScript API is enabled in GCP.'],
    ],
    { 0: { cellWidth: 42 }, 1: { cellWidth: 50 } }
  );

  // ==================== SECTION 9: DIAGNOSTIC COMMANDS & HEALTH VERIFICATION ====================
  addSectionHeader(
    '9',
    'Quick Diagnostic Commands & Verification Checklist',
    'Copy-paste these commands during debugging, incident triage, or pre-deployment verification.'
  );

  addCodeBlock([
    '# 1. Verify TypeScript types, production bundle, and all 48 automated tests',
    'npm run lint && npm run build && npm test',
    '',
    '# 2. Check live backend health & connected OCPP charger count',
    'curl -s http://localhost:3000/api/health | jq .',
    '',
    '# 3. Inspect security headers on root response (expect nosniff, CSP, no X-Powered-By)',
    'curl -sI http://localhost:3000/ | grep -iE "x-content-type|content-security|referrer-policy|x-powered-by"',
    '',
    '# 4. Verify unauthenticated protection & SQLi UUID rejection',
    'curl -s -o /dev/null -w "Unauth /api/stations: %{http_code}\\n" http://localhost:3000/api/stations',
    'curl -s -o /dev/null -w "Bad UUID: %{http_code}\\n" "http://localhost:3000/api/mobile/stations/invalid-id"',
    '',
    '# 5. Useful PostgreSQL debugging queries (run in psql / Cloud SQL Studio)',
    'SELECT email, role, status, mfa_enabled, failed_login_attempts, locked_until FROM users;',
    'SELECT action, actor_email, entity_type, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 25;',
    'SELECT charger_code, direction, action, created_at FROM ocpp_messages ORDER BY created_at DESC LIMIT 25;',
    'SELECT id, charger_code, is_public, ocpp_status, last_heartbeat_at FROM chargers;',
  ]);

  addSubHeader('Pre-Release Checklist Before Any Code Change Goes Live');
  addBulletList([
    { lead: '1. Static & Build Checks', text: '`npm run lint` passes with 0 errors and `npm run build` succeeds.' },
    { lead: '2. Automated Test Suite', text: '`npm test` passes 100% across all 4 suites (`ocpp-conformance`, `csms`, `security-and-mobile`, `security-hardening`).' },
    { lead: '3. Database Sync', text: 'Any `src/db/schema.ts` edit has been pushed cleanly and verified without truncating live tables.' },
    { lead: '4. Security & Multi-Tenancy', text: 'Every new route uses `requireAuth`, appropriate role/tenant checks (`resolveTenantOrganizationId`), Zod validation, and `db.transaction` for financial writes.' },
    { lead: '5. Audit Trail', text: 'Sensitive mutations write an entry to `audit_logs` and critical failures notify admins in `notifications`.' },
  ]);

  // ==================== FOOTERS & PAGE NUMBERS ON ALL PAGES ====================
  const totalPages = doc.getNumberOfPages();
  const generatedDate = new Date().toISOString().slice(0, 10);
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(...BORDER_GRAY);
    doc.setLineWidth(0.3);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED_SLATE);
    doc.text(
      `PRIME CHARGE CSMS — Developer & Debugging Manual  |  Generated ${generatedDate}`,
      marginX,
      pageHeight - 7.5
    );
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - marginX, pageHeight - 7.5, { align: 'right' });
  }

  return doc;
}

const pdfDoc = buildGuidePdf();
const arrayBuf = pdfDoc.output('arraybuffer');
const buffer = Buffer.from(arrayBuf);

const outPaths = [
  path.resolve(process.cwd(), 'documentation', 'PRIME-CHARGE-CSMS-Developer-Debugging-Guide.pdf'),
  path.resolve(process.cwd(), 'public', 'documentation', 'PRIME-CHARGE-CSMS-Developer-Debugging-Guide.pdf'),
];

for (const target of outPaths) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  console.log(`Generated: ${target} (${(buffer.length / 1024).toFixed(1)} KB, ${pdfDoc.getNumberOfPages()} pages)`);
}
