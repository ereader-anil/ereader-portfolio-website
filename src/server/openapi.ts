/**
 * @fileoverview OpenAPI 3.0.3 Specification and Swagger/Reference HTML Renderer for PRIME CHARGE CSMS.
 * Covers both `/api/v1` (versioned mobile & partner REST API) and `/api` (web admin SPA backward-compatible alias).
 */

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'PRIME CHARGE — EV CSMS & Mobile REST API',
    version: '1.2.0',
    description:
      'Production Electric Vehicle Charging Station Management System (CSMS) by Prime Renewables Pvt. Ltd. Supports OCPP 1.6J & OCPP 2.0.1 Edition 4, CCS2/GB/T/Type 2 connectors, strict RBAC, NPR billing & 13% VAT ledger, Corporate Fleet multi-operator management, admin-approved onboarding, and Mobile EV Driver REST APIs.',
  },
  servers: [
    { url: '/api/v1', description: 'Versioned CSMS & Mobile REST API (Recommended for Mobile/Partners)' },
    { url: '/api', description: 'Backward-Compatible Web Admin REST API' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'PRIME HMAC Access Token (pc.*) or Firebase ID Token',
      },
    },
    schemas: {
      ApiError: {
        type: 'object',
        properties: {
          error: { type: 'string', example: 'Authentication required. Missing Bearer token.' },
          code: { type: 'string', example: 'RATE_LIMIT_EXCEEDED' },
          timestamp: { type: 'string', format: 'date-time' },
          details: { type: 'object', nullable: true },
        },
        required: ['error'],
      },
      PaginationMeta: {
        type: 'object',
        properties: {
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 42 },
          totalPages: { type: 'integer', example: 3 },
        },
      },
      AuthTokenResponse: {
        type: 'object',
        properties: {
          token: { type: 'string', description: '12-hour HMAC-SHA256 bearer access token (pc.*)' },
          refreshToken: { type: 'string', description: '30-day HMAC-SHA256 refresh token (pc_ref.*)' },
          expiresIn: { type: 'integer', example: 43200 },
          user: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              email: { type: 'string', format: 'email' },
              name: { type: 'string' },
              role: { type: 'string' },
              organizationId: { type: 'string', format: 'uuid', nullable: true },
            },
          },
        },
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': {
      get: {
        tags: ['System'],
        security: [],
        summary: 'Service health check & connected OCPP charger count',
        responses: { '200': { description: 'Healthy' } },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Email & password sign-in (returns access token, refresh token, and user profile)',
        responses: {
          '200': { description: 'Authenticated', content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthTokenResponse' } } } },
          '401': { description: 'Invalid credentials' },
          '429': { description: 'Rate limit exceeded (20 req/min/IP)' },
        },
      },
    },
    '/auth/register': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Submit new user registration request (enters PENDING_APPROVAL awaiting Super Admin approval)',
        responses: { '201': { description: 'Submitted for approval' }, '409': { description: 'Email already exists' } },
      },
    },
    '/auth/login-activities': {
      get: {
        tags: ['Auth'],
        summary: 'Read-only chronological Login Activity history (Super Admin / Admin only)',
        responses: { '200': { description: 'Login activities' }, '403': { description: 'Forbidden' } },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Rotate refresh token (pc_ref.*) for a new access token & refresh token pair',
        responses: { '200': { description: 'Tokens refreshed' }, '401': { description: 'Invalid or expired refresh token' } },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Current authenticated user profile, role & organization',
        responses: { '200': { description: 'User profile' } },
      },
    },
    '/auth/change-password': {
      post: {
        tags: ['Auth'],
        summary: 'Update own password (requires currentPassword when local password is already set)',
        responses: { '200': { description: 'Password updated' }, '400': { description: 'Incorrect current password' } },
      },
    },
    '/mobile/stations': {
      get: {
        tags: ['Mobile Driver API'],
        security: [],
        summary: 'Paginated EV driver station discovery with GPS distance sorting, search, province, connectorType & availability filters',
        responses: { '200': { description: 'Paginated driver-safe station list' } },
      },
    },
    '/mobile/stations/{id}': {
      get: {
        tags: ['Mobile Driver API'],
        security: [],
        summary: 'Driver-safe station detail with chargers, live connector status & active tariff',
        responses: { '200': { description: 'Station detail' }, '404': { description: 'Station not found' } },
      },
    },
    '/mobile/chargers/qr/{qrCode}': {
      get: {
        tags: ['Mobile Driver API'],
        summary: 'Resolve scanned dispenser QR code into station, charger, connector status & tariff preview',
        responses: { '200': { description: 'QR resolved' }, '404': { description: 'Unknown QR code' } },
      },
    },
    '/mobile/profile': {
      get: {
        tags: ['Mobile Driver API'],
        summary: 'Own driver profile, wallet balance, registered EVs, RFID cards & active session',
        responses: { '200': { description: 'Driver profile' } },
      },
      patch: {
        tags: ['Mobile Driver API'],
        summary: 'Update own driver display name or phone number',
        responses: { '200': { description: 'Profile updated' } },
      },
    },
    '/mobile/vehicles': {
      post: {
        tags: ['Mobile Driver API'],
        summary: 'Register an EV to caller profile (CCS2 / GB/T preference)',
        responses: { '201': { description: 'Vehicle created' } },
      },
    },
    '/mobile/vehicles/{id}': {
      delete: {
        tags: ['Mobile Driver API'],
        summary: 'Delete an EV owned by caller',
        responses: { '200': { description: 'Deleted' }, '404': { description: 'Not found' } },
      },
    },
    '/mobile/sessions/start': {
      post: {
        tags: ['Mobile Driver API'],
        summary: 'Start charging session by connectorId or qrCode (dispatches real OCPP remote start when online)',
        responses: { '201': { description: 'Session started' }, '409': { description: 'Connector unavailable' } },
      },
    },
    '/mobile/sessions': {
      get: {
        tags: ['Mobile Driver API'],
        summary: 'Paginated charging history strictly scoped to caller',
        responses: { '200': { description: 'Paginated sessions' } },
      },
    },
    '/mobile/sessions/{id}': {
      get: {
        tags: ['Mobile Driver API'],
        summary: 'Own live/completed session status & latest meter telemetry (power, voltage, current, SoC, NPR total)',
        responses: { '200': { description: 'Session detail' }, '403': { description: 'Ownership denied' } },
      },
    },
    '/mobile/sessions/{id}/stop': {
      post: {
        tags: ['Mobile Driver API'],
        summary: 'Stop own active charging session via OCPP & reconcile NPR VAT bill',
        responses: { '200': { description: 'Session stopped & billed' }, '403': { description: 'Ownership denied' } },
      },
    },
    '/mobile/wallet/transactions': {
      get: {
        tags: ['Mobile Driver API'],
        summary: 'Paginated own wallet balance, payment transactions & invoices',
        responses: { '200': { description: 'Wallet transactions' } },
      },
    },
    '/mobile/support/issues': {
      post: {
        tags: ['Mobile Driver API'],
        summary: 'Submit a charger or station support/safety issue to CPO operations',
        responses: { '201': { description: 'Issue received' } },
      },
    },
    '/organizations': {
      get: { tags: ['CPO Admin'], summary: 'List CPO organizations (tenant-scoped)', responses: { '200': { description: 'Organizations' } } },
      post: { tags: ['CPO Admin'], summary: 'Create new CPO organization (Platform Super Admin)', responses: { '201': { description: 'Created' } } },
    },
    '/dashboard': {
      get: { tags: ['CPO Operations'], summary: 'KPI metrics and daily/monthly/yearly analytics charts (CPO staff only)', responses: { '200': { description: 'Dashboard data' } } },
    },
    '/stations': {
      get: { tags: ['CPO Operations'], summary: 'List charging stations with charger/connector counts (CPO staff only)', responses: { '200': { description: 'Stations' } } },
      post: { tags: ['CPO Operations'], summary: 'Create charging station with optional live camera configuration', responses: { '201': { description: 'Created' } } },
    },
    '/stations/{id}/analytics': {
      get: { tags: ['CPO Operations'], summary: 'Station & charger daily/monthly/yearly energy, revenue & margin analytics', responses: { '200': { description: 'Analytics' } } },
    },
    '/chargers': {
      get: { tags: ['CPO Operations'], summary: 'List chargers with dual-gun telemetry and live OCPP WS status (CPO staff only)', responses: { '200': { description: 'Chargers' } } },
      post: { tags: ['CPO Operations'], summary: 'Register charger with unique ID & CCS2/GB/T gun combination', responses: { '201': { description: 'Created' } } },
    },
    '/ocpp/messages': {
      get: { tags: ['OCPP Gateway'], summary: 'OCPP 1.6J & 2.0.1 live protocol logs & capability matrix (CPO staff only)', responses: { '200': { description: 'Logs' } } },
    },
    '/ocpp/messages/export': {
      get: { tags: ['OCPP Gateway'], summary: 'Export date/time-ranged OCPP logs in .log, .jsonl, or .csv format', responses: { '200': { description: 'Log file stream' } } },
    },
    '/ocpp/commands': {
      get: { tags: ['OCPP Gateway'], summary: 'List remote commands & execution results', responses: { '200': { description: 'Commands' } } },
      post: { tags: ['OCPP Gateway'], summary: 'Dispatch schema-validated OCPP 1.6J/2.0.1 remote command to charger', responses: { '200': { description: 'Command result' } } },
    },
    '/sessions': {
      get: { tags: ['Sessions & Billing'], summary: 'List active and historical charging sessions (CPO staff only)', responses: { '200': { description: 'Sessions' } } },
      post: { tags: ['Sessions & Billing'], summary: 'Initiate charging session (OCPP remote start or CSMS fallback)', responses: { '201': { description: 'Created' } } },
    },
    '/sessions/{id}/stop': {
      post: { tags: ['Sessions & Billing'], summary: 'Stop active session, reconcile meter & calculate NPR VAT bill', responses: { '200': { description: 'Completed session' } } },
    },
    '/customers': {
      get: { tags: ['Customers & Fleets'], summary: 'List EV customers, RFID cards, and vehicles (CPO staff only)', responses: { '200': { description: 'Customers' } } },
    },
    '/customers/{id}/billing-report': {
      get: { tags: ['Customers & Fleets'], summary: 'Customer individual or grouped VAT tax invoice report', responses: { '200': { description: 'Billing report' } } },
    },
    '/fleets': {
      get: { tags: ['Customers & Fleets'], summary: 'List corporate fleets, multi-operator roster, credit limits & spend', responses: { '200': { description: 'Fleets' } } },
      post: { tags: ['Customers & Fleets'], summary: 'Register corporate fleet with multiple operators (phone + password)', responses: { '201': { description: 'Created' } } },
    },
    '/fleets/{id}/members': {
      post: { tags: ['Customers & Fleets'], summary: 'Add corporate fleet operator (requires step-up admin authorization)', responses: { '201': { description: 'Operator added' } } },
    },
    '/fleets/{id}/members/{memberId}/remove': {
      post: { tags: ['Customers & Fleets'], summary: 'Remove corporate fleet operator (requires step-up admin authorization)', responses: { '200': { description: 'Operator removed' } } },
    },
    '/fleets/{id}/billing-report': {
      get: { tags: ['Customers & Fleets'], summary: 'Consolidated Daily / Monthly / Yearly Corporate Fleet VAT billing statement', responses: { '200': { description: 'Fleet statement' } } },
    },
    '/tariffs': {
      get: { tags: ['Finance'], summary: 'List versioned NPR charging tariffs', responses: { '200': { description: 'Tariffs' } } },
      post: { tags: ['Finance'], summary: 'Create new versioned NPR tariff (Finance/Admin only)', responses: { '201': { description: 'Created' } } },
    },
    '/payments': {
      get: { tags: ['Finance'], summary: 'Payments ledger & invoices', responses: { '200': { description: 'Payments' } } },
      post: { tags: ['Finance'], summary: 'Record payment transaction', responses: { '201': { description: 'Created' } } },
    },
    '/reports/financial': {
      get: { tags: ['Finance'], summary: 'Gross revenue, VAT, electricity procurement cost & operating margin', responses: { '200': { description: 'Report' } } },
    },
    '/maintenance': {
      get: { tags: ['Maintenance'], summary: 'Charger faults and technician maintenance tickets', responses: { '200': { description: 'Maintenance' } } },
    },
  },
};

export function renderSwaggerHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>PRIME CHARGE CSMS — OpenAPI 3.0 Documentation</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 32px; max-width: 1120px; margin-inline: auto; }
    h1 { color: #0f172a; border-bottom: 2px solid #dc2626; padding-bottom: 12px; }
    .endpoint { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin-bottom: 10px; }
    .method { display: inline-block; font-family: monospace; font-weight: 700; font-size: 12px; padding: 2px 8px; border-radius: 4px; margin-right: 10px; }
    .GET { background: #dcfce7; color: #166534; }
    .POST { background: #fee2e2; color: #991b1b; }
    .PATCH { background: #fef3c7; color: #92400e; }
    .DELETE { background: #e2e8f0; color: #334155; }
    code { font-family: monospace; font-size: 13px; }
  </style>
</head>
<body>
  <h1>PRIME CHARGE CSMS — OpenAPI 3.0.3 Documentation (v1.1.0)</h1>
  <p>Prime Renewables Pvt. Ltd. | Raw JSON specification available at <a href="/api/v1/docs/openapi.json"><code>/api/v1/docs/openapi.json</code></a></p>
  <p><strong>Versioned REST Base URL:</strong> <code>/api/v1</code> (Web Admin alias: <code>/api</code>)<br/>
  <strong>OCPP WebSocket Gateway:</strong> <code>ws://&lt;host&gt;/ocpp/:chargerCode</code> (subprotocols: <code>ocpp1.6</code>, <code>ocpp2.0.1</code>)<br/>
  <strong>Live Dashboard / Mobile Stream:</strong> <code>ws://&lt;host&gt;/ws/live</code> (Auth via <code>Authorization: Bearer</code>, <code>Sec-WebSocket-Protocol: prime-auth.&lt;token&gt;</code>, or <code>?token=</code>)</p>
  ${Object.entries(openApiSpec.paths)
    .map(([path, methods]) =>
      Object.entries(methods)
        .map(
          ([m, info]) =>
            `<div class="endpoint"><span class="method ${m.toUpperCase()}">${m.toUpperCase()}</span><code>/api/v1${path}</code> — ${(info as { summary: string }).summary}</div>`
        )
        .join('')
    )
    .join('')}
</body>
</html>`;
}
