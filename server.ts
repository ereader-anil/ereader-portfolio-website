/**
 * @fileoverview PRIME CHARGE EV CSMS — Unified HTTP, REST API (`/api` & `/api/v1`),
 * OCPP 1.6J / 2.0.1 WebSocket Gateway (`/ocpp/:chargerCode`), and Live Stream (`/ws/live`) Server.
 *
 * Security & Architecture Notes:
 * - Disables `X-Powered-By`, enforces security headers & configurable CORS allowlist.
 * - Protects auth routes with strict 20 req/min/IP rate limiting and general API with 300 req/min/IP.
 * - Protects WebSocket upgrades with per-IP burst throttling and strict `maxPayload` caps
 *   (256 KB for OCPP-J charger frames, 64 KB for live UI/mobile subscribers).
 * - Preserves 100% backward compatibility on `/api/*` for the web admin console while exposing
 *   versioned `/api/v1/*` and `/api/v1/mobile/*` endpoints for iOS/Android mobile applications.
 */

import http from 'http';
import path from 'path';
import express from 'express';
import dotenv from 'dotenv';
import { WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { eq } from 'drizzle-orm';
import { authRouter } from './src/server/routes/authRoutes.ts';
import { operationsRouter } from './src/server/routes/operationsRoutes.ts';
import { businessRouter } from './src/server/routes/businessRoutes.ts';
import { mobileRouter } from './src/server/routes/mobileRoutes.ts';
import { ocppGateway } from './src/server/ocpp/gateway.ts';
import { openApiSpec, renderSwaggerHtml } from './src/server/openapi.ts';
import { isTokenJtiRevoked, verifyLocalToken } from './src/server/auth.ts';
import {
  authRateLimiter,
  corsMiddleware,
  generalApiRateLimiter,
  globalErrorHandler,
  httpsEnforcementMiddleware,
  securityHeadersMiddleware,
  wsUpgradeRateLimiter,
} from './src/server/middleware/security.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { db } from './src/db/index.ts';
import { customers, users } from './src/db/schema.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

/** Extracts a bearer token from WebSocket upgrade headers (`Authorization`, `Sec-WebSocket-Protocol`) or legacy `?token=` query param. */
function extractLiveWsToken(req: http.IncomingMessage, url: URL): { token: string; matchedProtocol?: string } {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return { token };
  }

  const wsProtoHeader = req.headers['sec-websocket-protocol'];
  if (typeof wsProtoHeader === 'string') {
    const protocols = wsProtoHeader.split(',').map((p) => p.trim());
    const authProto = protocols.find((p) => p.startsWith('prime-auth.'));
    if (authProto) {
      return { token: authProto.slice('prime-auth.'.length), matchedProtocol: authProto };
    }
  }

  return { token: url.searchParams.get('token') || '' };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '6mb' }));
  app.use(httpsEnforcementMiddleware);
  app.use(securityHeadersMiddleware);
  app.use('/api', corsMiddleware);
  app.use('/api', generalApiRateLimiter.middleware);

  const healthHandler = (_req: express.Request, res: express.Response) => {
    res.json({
      status: 'ok',
      service: 'PRIME CHARGE CSMS',
      apiVersion: 'v1',
      timestamp: new Date().toISOString(),
      connectedOcppChargers: ocppGateway.getConnectedChargerCodes().length,
    });
  };

  // Health & OpenAPI Documentation (available under both /api and /api/v1)
  app.get('/api/health', healthHandler);
  app.get('/api/v1/health', healthHandler);

  const docsEnabled = !IS_PROD || process.env.ENABLE_API_DOCS === 'true';
  if (docsEnabled) {
    app.get('/api/docs', (_req, res) => {
      res.type('html').send(renderSwaggerHtml());
    });
    app.get('/api/v1/docs', (_req, res) => {
      res.type('html').send(renderSwaggerHtml());
    });
    app.get('/api/docs/openapi.json', (_req, res) => {
      res.json(openApiSpec);
    });
    app.get('/api/v1/docs/openapi.json', (_req, res) => {
      res.json(openApiSpec);
    });
  }

  // Strict brute-force rate limiting on authentication, registration approval, MFA, password recovery & token rotation endpoints
  for (const prefix of ['/api', '/api/v1']) {
    app.use(`${prefix}/auth/login`, authRateLimiter.middleware);
    app.use(`${prefix}/auth/register`, authRateLimiter.middleware);
    app.use(`${prefix}/auth/register-request`, authRateLimiter.middleware);
    app.use(`${prefix}/auth/activate-account`, authRateLimiter.middleware);
    app.use(`${prefix}/auth/bootstrap-admin`, authRateLimiter.middleware);
    app.use(`${prefix}/auth/refresh`, authRateLimiter.middleware);
    app.use(`${prefix}/auth/password-reset/request`, authRateLimiter.middleware);
    app.use(`${prefix}/auth/password-reset/confirm`, authRateLimiter.middleware);
    app.use(`${prefix}/auth/mfa/verify`, authRateLimiter.middleware);
    app.use(`${prefix}/auth/mfa/disable`, authRateLimiter.middleware);
  }

  // Mount Modular CSMS & Mobile Routers on both `/api` (web SPA) and `/api/v1` (versioned mobile/partner API)
  for (const prefix of ['/api', '/api/v1']) {
    app.use(prefix, authRouter);
    app.use(prefix, operationsRouter);
    app.use(prefix, businessRouter);
    app.use(prefix, mobileRouter);
  }

  // Explicit JSON 404 for removed or unknown `/api/*` routes (prevents SPA HTML fallback)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Terminal JSON error handler for `/api` and `/api/v1`
  app.use('/api', globalErrorHandler);

  // Create HTTP server so Express + Vite + OCPP WebSocket + Live Dashboard WebSocket share port 3000
  const server = http.createServer(app);
  ocppGateway.startWatchdog();

  // Bounded OCPP-J WebSocket server (256 KB max frame prevents memory exhaustion DoS)
  const ocppWss = new WebSocketServer({
    noServer: true,
    maxPayload: 256 * 1024,
    handleProtocols: (protocols) => {
      if (protocols.has('ocpp2.0.1')) return 'ocpp2.0.1';
      if (protocols.has('ocpp1.6')) return 'ocpp1.6';
      return false;
    },
  });

  // Bounded Live Stream WebSocket server (64 KB max frame)
  const liveWss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
    handleProtocols: (protocols) => {
      for (const proto of protocols) {
        if (proto.startsWith('prime-auth.')) return proto;
      }
      return false;
    },
  });

  server.on('upgrade', async (req, socket, head) => {
    const clientIp =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ||
      req.socket.remoteAddress ||
      'unknown';

    if (!wsUpgradeRateLimiter.check(clientIp).allowed) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    // 1. OCPP 1.6J / 2.0.1 Charger WebSocket Endpoint: /ocpp/:chargerCode
    if (url.pathname.startsWith('/ocpp/')) {
      const chargerCode = decodeURIComponent(url.pathname.slice('/ocpp/'.length).split('/')[0] || '');
      if (!chargerCode || chargerCode.length > 48) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }
      ocppWss.handleUpgrade(req, socket, head, (ws) => {
        ocppGateway.handleChargerConnection(ws, req, chargerCode);
      });
      return;
    }

    // 2. Live CSMS & Mobile Driver WebSocket Endpoint: /ws/live
    // Supports Authorization header, Sec-WebSocket-Protocol (`prime-auth.<token>`), or `?token=` query param
    if (url.pathname === '/ws/live') {
      const { token } = extractLiveWsToken(req, url);
      let orgId: string | null = null;
      let role = 'CUSTOMER';
      let customerId: string | null = null;
      let authenticated = false;

      try {
        let dbUser: typeof users.$inferSelect | undefined;
        let tokenVersionMatches = true;
        if (token.startsWith('pc.')) {
          const verified = verifyLocalToken(token);
          if (verified && !(await isTokenJtiRevoked(verified.jti))) {
            const rows = await db.select().from(users).where(eq(users.id, verified.userId)).limit(1);
            dbUser = rows[0];
            if (dbUser && (verified.tv ?? 1) !== (dbUser.tokenVersion ?? 1)) {
              tokenVersionMatches = false;
            }
          }
        } else if (token) {
          const decoded = await adminAuth.verifyIdToken(token);
          const rows = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);
          dbUser = rows[0];
        }

        // Strictly enforce ACTIVE + APPROVED account status and tokenVersion for live WebSocket subscriptions
        if (
          dbUser &&
          dbUser.status === 'ACTIVE' &&
          dbUser.approvalStatus === 'APPROVED' &&
          tokenVersionMatches
        ) {
          authenticated = true;
          role = dbUser.role;
          orgId =
            dbUser.role === 'PLATFORM_SUPER_ADMIN' || dbUser.role === 'PLATFORM_SUPPORT_ADMIN'
              ? null
              : dbUser.organizationId;

          if (dbUser.role === 'CUSTOMER') {
            const custRows = await db
              .select({ id: customers.id })
              .from(customers)
              .where(eq(customers.email, dbUser.email))
              .limit(1);
            customerId = custRows[0]?.id ?? null;
          }
        }
      } catch {
        authenticated = false;
      }

      if (!authenticated) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      liveWss.handleUpgrade(req, socket, head, (ws) => {
        ocppGateway.registerLiveClient(ws, orgId, { role, customerId });
      });
      return;
    }

    socket.destroy();
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[PRIME CHARGE CSMS] Server listening on http://0.0.0.0:${PORT}`);
    console.log(`[PRIME CHARGE CSMS] OpenAPI Docs: http://localhost:${PORT}/api/v1/docs`);
    console.log(`[PRIME CHARGE CSMS] OCPP WS Gateway: ws://localhost:${PORT}/ocpp/:chargerCode`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PRIME CHARGE CSMS server:', err);
  process.exit(1);
});
