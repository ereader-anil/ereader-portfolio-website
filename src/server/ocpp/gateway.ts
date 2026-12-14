import crypto from 'crypto';
import type { IncomingMessage } from 'http';
import type { WebSocket } from 'ws';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  chargers,
  chargingSessions,
  connectors,
  customers,
  faults,
  meterValues,
  notifications,
  ocppMessages,
  remoteCommands,
  rfidTokens,
  tariffs,
} from '../../db/schema.ts';
import { verifyPassword } from '../auth.ts';
import { calculateSessionBill } from '../billing.ts';
import { isSafePublicUrl } from '../middleware/security.ts';
import type {
  LiveBroadcastEvent,
  OcppCommandResult,
  OcppErrorCode,
  OcppFrame,
  OcppVersion,
} from './types.ts';
import {
  extractNormalizedSampleValue,
  normalizeIdTokenLanguages,
  sanitizeOcppPayloadForLogging,
  toOcppDateTime,
  validateIncomingOcppCall,
  validateOutboundOcppCall,
} from './validator.ts';

/**
 * Active OCPP WebSocket session metadata tracked in memory for each connected charge point.
 * Note: For horizontal multi-instance scaling, synchronize connection routing via Redis Pub/Sub.
 */
interface ConnectedCharger {
  chargerId: string;
  chargerCode: string;
  organizationId: string;
  stationId: string;
  ocppVersion: OcppVersion;
  isPublic: boolean;
  isDemo: boolean;
  ws: WebSocket;
  connectedAt: Date;
  lastHeartbeatAt: Date;
  lastActivityAt: Date;
  bootStatus: 'Accepted' | 'Pending' | 'Rejected';
  seenResponses: Map<string, OcppFrame>;
  // OCPP 2.0.1 string transactionId (UUID) <-> DB integer ocppTransactionId bidirectional map
  txStringToNumeric: Map<string, number>;
  txNumericToString: Map<number, string>;
}

interface PendingCall {
  commandId: string;
  chargerCode: string;
  ocppVersion: OcppVersion;
  action: string;
  resolve: (result: OcppCommandResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface LiveSubscriber {
  ws: WebSocket;
  organizationId: string | null; // null = platform super admin sees all
  role: string;
  customerId: string | null;
}

function stableHashToPositiveInt32(input: string): number {
  const hash = crypto.createHash('sha256').update(input).digest();
  // Keep within positive 31-bit signed int range (100000 .. 2147483000)
  const val = hash.readUInt32BE(0) & 0x7fffffff;
  return val < 100000 ? val + 100000 : val;
}

/**
 * Core OCPP 1.6J & OCPP 2.0.1 Edition 4 WebSocket Gateway Service.
 *
 * Responsibilities:
 * - Authenticates charger WebSocket connections (OCPP Security Profile 1/2 HTTP Basic Auth when configured).
 * - Validates incoming and outgoing OCPP-J RPC frames (`CALL`, `CALLRESULT`, `CALLERROR`).
 * - Persists sessions, meter telemetry, faults, and redacted OCPP message logs in PostgreSQL.
 * - Monitors connection liveness via periodic WebSocket ping/pong + idle timeout watchdog.
 * - Broadcasts tenant- and role-scoped real-time events to CPO dashboards and mobile EV drivers.
 */
class OcppGatewayService {
  private connectedChargers = new Map<string, ConnectedCharger>();
  private pendingCalls = new Map<string, PendingCall>();
  private liveSubscribers = new Set<LiveSubscriber>();
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * Starts the periodic WebSocket ping/pong & stale-connection watchdog (60s cadence).
   * Chargers with no OCPP frame or WebSocket pong for > 180 seconds are terminated cleanly
   * so half-open cellular/WAN drops never leave chargers stuck in `ONLINE` state.
   */
  public startWatchdog(): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      const now = Date.now();
      const staleThresholdMs = 180_000;
      for (const [code, conn] of this.connectedChargers.entries()) {
        if (conn.ws.readyState !== 1) {
          this.connectedChargers.delete(code);
          continue;
        }
        if (now - conn.lastActivityAt.getTime() > staleThresholdMs) {
          try {
            conn.ws.terminate();
          } catch {
            // ignore termination error
          }
          continue;
        }
        try {
          conn.ws.ping();
        } catch {
          // ignore ping error; close listener handles cleanup
        }
      }
    }, 60_000);
    // Allow clean Node process exit during tests or shutdown
    this.watchdogTimer.unref?.();
  }

  /** Stops the background connection watchdog (used during graceful shutdown or test teardown). */
  public stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  /**
   * Registers a real-time WebSocket client (`/ws/live`).
   * - CPO staff receive tenant-scoped operational events.
   * - `CUSTOMER` clients are strictly isolated: they receive only public connector status updates
   *   and session/meter events explicitly belonging to their own `customerId`.
   */
  public registerLiveClient(
    ws: WebSocket,
    organizationId: string | null,
    options?: { role?: string; customerId?: string | null }
  ): void {
    const sub: LiveSubscriber = {
      ws,
      organizationId,
      role: options?.role || 'CPO_ADMIN',
      customerId: options?.customerId ?? null,
    };
    this.liveSubscribers.add(sub);
    ws.on('close', () => {
      this.liveSubscribers.delete(sub);
    });
  }

  public broadcast(event: LiveBroadcastEvent): void {
    const serialized = JSON.stringify(event);
    for (const sub of this.liveSubscribers) {
      if (sub.ws.readyState !== 1) continue;

      // Strict isolation for mobile/driver CUSTOMER subscribers: never leak CPO operational frames or PRIVATE chargers
      if (sub.role === 'CUSTOMER') {
        const isPublicConnectorEvent =
          event.type === 'CONNECTOR_STATUS' && event.isPublic !== false;
        const isOwnSessionEvent =
          (event.type === 'METER_VALUE' ||
            event.type === 'SESSION_STARTED' ||
            event.type === 'SESSION_STOPPED') &&
          Boolean(sub.customerId) &&
          event.customerId === sub.customerId;
        if (!isPublicConnectorEvent && !isOwnSessionEvent) {
          continue;
        }
      } else if (
        sub.organizationId &&
        event.organizationId &&
        sub.organizationId !== event.organizationId
      ) {
        continue;
      }

      try {
        sub.ws.send(serialized);
      } catch {
        // Ignore broken sockets; close listener removes them
      }
    }
  }

  public getConnectedChargerCodes(): string[] {
    return Array.from(this.connectedChargers.keys());
  }

  public isChargerConnected(chargerCode: string): boolean {
    const conn = this.connectedChargers.get(chargerCode);
    return Boolean(conn && conn.ws.readyState === 1);
  }

  /** Synchronizes in-memory charger visibility when a CPO toggles a charger between Public and Private. */
  public setChargerVisibility(chargerCode: string, isPublic: boolean): void {
    const conn = this.connectedChargers.get(chargerCode);
    if (conn) {
      conn.isPublic = Boolean(isPublic);
    }
  }

  public async handleChargerConnection(
    ws: WebSocket,
    req: IncomingMessage,
    chargerCode: string
  ): Promise<void> {
    // Attach listeners synchronously BEFORE any await so immediate BootNotification frames
    // sent right after WebSocket upgrade are never dropped while PostgreSQL lookup completes.
    let activeConn: ConnectedCharger | null = null;
    let closedEarly = false;
    const earlyMessages: string[] = [];

    ws.on('pong', () => {
      if (activeConn) {
        activeConn.lastActivityAt = new Date();
      }
    });

    ws.on('message', (raw) => {
      const text = raw.toString();
      if (!activeConn) {
        earlyMessages.push(text);
        return;
      }
      activeConn.lastActivityAt = new Date();
      void this.onChargerMessage(activeConn, text);
    });

    ws.on('close', async () => {
      closedEarly = true;
      if (!activeConn) return;
      const current = this.connectedChargers.get(chargerCode);
      if (current && current.ws === ws) {
        this.connectedChargers.delete(chargerCode);
        try {
          await db
            .update(chargers)
            .set({ communicationStatus: 'OFFLINE' })
            .where(eq(chargers.id, activeConn.chargerId));
        } catch {
          // ignore db close error
        }

        this.broadcast({
          type: 'CHARGER_STATUS',
          organizationId: activeConn.organizationId,
          timestamp: toOcppDateTime(),
          data: {
            chargerId: activeConn.chargerId,
            chargerCode: activeConn.chargerCode,
            communicationStatus: 'OFFLINE',
          },
        });
      }
    });

    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown');
    const logAuthFailure = async (
      reason: string,
      orgId: string | null = null,
      chargerId: string | null = null
    ) => {
      try {
        if (chargerId) {
          await db
            .update(chargers)
            .set({
              communicationStatus: 'OFFLINE',
              lastConnectionError: `${reason} (${clientIp})`,
            })
            .where(eq(chargers.id, chargerId));
        }
        await db.insert(auditLogs).values({
          organizationId: orgId,
          actorEmail: `charger:${chargerCode || 'UNKNOWN'}`,
          action: 'OCPP_AUTH_FAILED',
          entityType: 'CHARGER',
          entityId: chargerId,
          result: 'FAILURE',
          ipAddress: clientIp,
          details: { chargerCode, reason, ip: clientIp },
        });
        if (orgId) {
          await db.insert(notifications).values({
            organizationId: orgId,
            category: 'OCPP',
            severity: 'WARNING',
            title: `OCPP Auth Rejected: ${chargerCode}`,
            message: `${reason} (source IP: ${clientIp})`,
            isRead: false,
          });
        }
      } catch {
        // never crash WebSocket teardown on audit error
      }
    };

    try {
      // Production WSS/TLS enforcement (OCPP Security Profile 2/3)
      if (process.env.OCPP_REQUIRE_TLS === 'true') {
        const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
          .split(',')[0]
          .trim()
          .toLowerCase();
        const isTls = Boolean((req.socket as { encrypted?: boolean }).encrypted) || forwardedProto === 'https';
        if (!isTls) {
          await logAuthFailure('Plaintext ws:// rejected because OCPP_REQUIRE_TLS=true');
          ws.close(1008, 'WSS/TLS transport is required for OCPP charger connections');
          return;
        }
      }

      // OCPP 2.0.1 Ed.4 A00.FR.204: Charging Station identity MUST NOT contain ':'
      if (!chargerCode || chargerCode.includes(':') || chargerCode.length > 64) {
        await logAuthFailure('Invalid Charging Station identity format');
        ws.close(1008, 'Invalid Charging Station identity (OCPP 2.0.1 A00.FR.204)');
        return;
      }

      const rows = await db
        .select()
        .from(chargers)
        .where(eq(chargers.chargerCode, chargerCode))
        .limit(1);

      if (rows.length === 0) {
        await logAuthFailure('Unregistered charger identity attempted connection');
        ws.close(1008, `Unknown charger identity: ${chargerCode}`);
        return;
      }

      const charger = rows[0];

      // OCPP 2.0.1 Security Profile 1/2 (A00.FR.205, A01.FR.08): Verify HTTP Basic Auth
      const storedPasswordHash = charger.configJson?.BasicAuthPasswordHash;
      if (process.env.OCPP_REQUIRE_AUTH === 'true' && !storedPasswordHash) {
        await logAuthFailure(
          'OCPP_REQUIRE_AUTH=true but charger has no BasicAuthPasswordHash provisioned',
          charger.organizationId,
          charger.id
        );
        ws.close(1008, 'Charger authentication credentials are not configured');
        return;
      }

      if (storedPasswordHash) {
        const authHeader = req.headers.authorization || '';
        if (!authHeader.startsWith('Basic ')) {
          await logAuthFailure('Missing HTTP Basic Authorization header', charger.organizationId, charger.id);
          ws.close(1008, 'Missing HTTP Basic Authorization header');
          return;
        }
        const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
        const sepIdx = decoded.indexOf(':');
        const username = sepIdx >= 0 ? decoded.slice(0, sepIdx) : '';
        const password = sepIdx >= 0 ? decoded.slice(sepIdx + 1) : '';
        if (username !== chargerCode || !verifyPassword(password, storedPasswordHash)) {
          await logAuthFailure('Invalid HTTP Basic Auth credentials', charger.organizationId, charger.id);
          ws.close(1008, 'Invalid HTTP Basic Auth credentials');
          return;
        }
      }

      if (closedEarly || ws.readyState !== 1) return;

      const protocolHeader = (req.headers['sec-websocket-protocol'] || '').toString();
      const negotiatedVersion: OcppVersion = protocolHeader.includes('ocpp2.0.1')
        ? '2.0.1'
        : protocolHeader.includes('ocpp1.6')
          ? '1.6J'
          : (charger.ocppVersion as OcppVersion) || '1.6J';

      // Close previous stale socket if reconnecting
      const existing = this.connectedChargers.get(chargerCode);
      if (existing && existing.ws !== ws) {
        try {
          existing.ws.close(1000, 'Superseded by reconnection');
        } catch {
          // ignore
        }
      }

      // Support explicit registration gating via charger config (OCPP 2.0.1 B02/B03 & FR.04)
      const configuredBootStatus = charger.configJson?.RegistrationStatus;
      const initialBootStatus: 'Accepted' | 'Pending' | 'Rejected' =
        configuredBootStatus === 'Pending' || configuredBootStatus === 'Rejected'
          ? configuredBootStatus
          : 'Accepted';

      const conn: ConnectedCharger = {
        chargerId: charger.id,
        chargerCode: charger.chargerCode,
        organizationId: charger.organizationId,
        stationId: charger.stationId,
        ocppVersion: negotiatedVersion,
        isPublic: Boolean(charger.isPublic),
        isDemo: Boolean(charger.isDemo),
        ws,
        connectedAt: new Date(),
        lastHeartbeatAt: new Date(),
        lastActivityAt: new Date(),
        bootStatus: initialBootStatus,
        seenResponses: new Map(),
        txStringToNumeric: new Map(),
        txNumericToString: new Map(),
      };
      activeConn = conn;
      this.connectedChargers.set(chargerCode, conn);

      // Clear any previous connection error on valid WebSocket handshake; charger becomes ONLINE on BootNotification/Heartbeat
      await db
        .update(chargers)
        .set({
          lastConnectionError: null,
          lastCommunicationAt: new Date(),
        })
        .where(eq(chargers.id, charger.id));

      // Flush any OCPP frames that arrived while DB lookup was in flight
      while (earlyMessages.length > 0 && ws.readyState === 1) {
        const queued = earlyMessages.shift()!;
        await this.onChargerMessage(conn, queued);
      }
    } catch (error) {
      console.error(`[OCPP] Connection error for ${chargerCode}:`, error);
      ws.close(1011, 'Internal CSMS error');
    }
  }

  private async logOcppMessage(params: {
    organizationId: string;
    chargerId: string;
    chargerCode: string;
    protocolVersion: OcppVersion;
    direction: 'INCOMING' | 'OUTGOING';
    messageType: 'CALL' | 'CALLRESULT' | 'CALLERROR';
    messageId: string;
    action: string;
    payload: Record<string, unknown>;
    status: string;
  }): Promise<void> {
    try {
      // OCPP 2.0.1 Ed.4 C04.FR.04 (KeyCode redaction) & A01.FR.08/09 (BasicAuthPassword redaction)
      const sanitizedPayload = sanitizeOcppPayloadForLogging(params.payload);
      await db.insert(ocppMessages).values({ ...params, payload: sanitizedPayload });
      this.broadcast({
        type: 'OCPP_MESSAGE',
        organizationId: params.organizationId,
        timestamp: toOcppDateTime(),
        data: {
          chargerCode: params.chargerCode,
          protocolVersion: params.protocolVersion,
          direction: params.direction,
          messageType: params.messageType,
          action: params.action,
          messageId: params.messageId,
          status: params.status,
          payload: sanitizedPayload,
        },
      });
    } catch (err) {
      console.error('[OCPP] Failed to log OCPP message:', err);
    }
  }

  private async sendCallError(
    conn: ConnectedCharger,
    messageId: string,
    action: string,
    errorCode: OcppErrorCode,
    errorDescription: string,
    errorDetails: Record<string, unknown> = {}
  ): Promise<void> {
    const errorFrame: OcppFrame = [4, messageId, errorCode, errorDescription, errorDetails];
    if (conn.ws.readyState === 1) {
      conn.ws.send(JSON.stringify(errorFrame));
    }
    await this.logOcppMessage({
      organizationId: conn.organizationId,
      chargerId: conn.chargerId,
      chargerCode: conn.chargerCode,
      protocolVersion: conn.ocppVersion,
      direction: 'OUTGOING',
      messageType: 'CALLERROR',
      messageId,
      action,
      payload: { errorCode, errorDescription, errorDetails },
      status: errorCode,
    });
  }

  private evaluateCallResultAcceptance(
    version: OcppVersion,
    action: string,
    payload: Record<string, unknown>
  ): { accepted: boolean; statusText: string } {
    // OCPP 1.6J empty/filename responses without top-level status
    if (version === '1.6J') {
      if (action === 'GetConfiguration') {
        return { accepted: Array.isArray(payload.configurationKey) || Array.isArray(payload.unknownKey), statusText: 'Accepted' };
      }
      if (action === 'UpdateFirmware' || action === 'GetDiagnostics') {
        return { accepted: true, statusText: payload.fileName ? `Accepted (${payload.fileName})` : 'Accepted' };
      }
    }

    // OCPP 2.0.1 Device Model GetVariables / SetVariables return result arrays without top-level status
    if (version === '2.0.1') {
      if (action === 'GetVariables' && Array.isArray(payload.getVariableResult)) {
        const results = payload.getVariableResult as Array<{ attributeStatus?: string }>;
        const anyAccepted = results.some((r) => r.attributeStatus === 'Accepted');
        const statuses = results.map((r) => r.attributeStatus || 'Unknown').join(', ');
        return { accepted: anyAccepted, statusText: statuses || 'Accepted' };
      }
      if (action === 'SetVariables' && Array.isArray(payload.setVariableResult)) {
        const results = payload.setVariableResult as Array<{ attributeStatus?: string }>;
        const allOk =
          results.length > 0 &&
          results.every((r) => r.attributeStatus === 'Accepted' || r.attributeStatus === 'RebootRequired');
        const statuses = results.map((r) => r.attributeStatus || 'Unknown').join(', ');
        return { accepted: allOk, statusText: statuses || 'Accepted' };
      }
    }

    const statusText = String(payload?.status || 'Accepted');
    const accepted = ['Accepted', 'Unlocked', 'Scheduled', 'RebootRequired', 'AcceptedCanceled'].includes(
      statusText
    );
    return { accepted, statusText };
  }

  private async onChargerMessage(conn: ConnectedCharger, text: string): Promise<void> {
    let rawFrame: unknown;
    try {
      rawFrame = JSON.parse(text);
    } catch {
      await this.sendCallError(
        conn,
        '0',
        'ParseError',
        'FormationViolation',
        'Payload is not valid JSON'
      );
      return;
    }

    if (!Array.isArray(rawFrame) || rawFrame.length < 3) {
      await this.sendCallError(
        conn,
        '0',
        'RpcFramework',
        'FormationViolation',
        'OCPP-J frame must be a JSON array [MessageTypeId, UniqueId, ...]'
      );
      return;
    }

    const [msgType, messageId] = rawFrame;
    if (typeof messageId !== 'string' || messageId.length === 0 || messageId.length > 36) {
      await this.sendCallError(
        conn,
        '0',
        'RpcFramework',
        'FormationViolation',
        'UniqueId must be a non-empty string (max 36 chars)'
      );
      return;
    }

    if (msgType !== 2 && msgType !== 3 && msgType !== 4) {
      await this.sendCallError(
        conn,
        messageId,
        'RpcFramework',
        'MessageTypeNotSupported',
        `Unsupported OCPP MessageTypeId: ${String(msgType)}`
      );
      return;
    }

    // Handle CALLRESULT (3) or CALLERROR (4) from charger in response to CSMS command
    if (msgType === 3 || msgType === 4) {
      const pending = this.pendingCalls.get(messageId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pendingCalls.delete(messageId);

      const responsePayload =
        msgType === 3
          ? ((rawFrame[2] || {}) as Record<string, unknown>)
          : {
              errorCode: String(rawFrame[2] || 'GenericError'),
              errorDescription: String(rawFrame[3] || ''),
              errorDetails: (rawFrame[4] || {}) as Record<string, unknown>,
            };

      const evalResult =
        msgType === 3
          ? this.evaluateCallResultAcceptance(pending.ocppVersion, pending.action, responsePayload)
          : { accepted: false, statusText: String(responsePayload.errorCode || 'CALLERROR') };

      const isImmediateCompletion = [
        'GetConfiguration',
        'ChangeConfiguration',
        'GetVariables',
        'SetVariables',
        'UnlockConnector',
        'SetChargingProfile',
        'ClearChargingProfile',
        'ClearCache',
        'DataTransfer',
      ].includes(pending.action);

      const dbStatus = !evalResult.accepted
        ? 'REJECTED'
        : isImmediateCompletion
          ? 'EXECUTED'
          : 'ACCEPTED';
      const executionResult = !evalResult.accepted
        ? `Charger rejected ${pending.action}: ${evalResult.statusText}`
        : isImmediateCompletion
          ? `${pending.action} confirmed by charger (${evalResult.statusText})`
          : `Charger accepted ${pending.action} (${evalResult.statusText}); awaiting asynchronous state/report confirmation`;

      await db
        .update(remoteCommands)
        .set({
          status: dbStatus,
          responsePayload,
          executionResult,
          completedAt: isImmediateCompletion || !evalResult.accepted ? new Date() : null,
        })
        .where(eq(remoteCommands.id, pending.commandId));

      await this.logOcppMessage({
        organizationId: conn.organizationId,
        chargerId: conn.chargerId,
        chargerCode: conn.chargerCode,
        protocolVersion: conn.ocppVersion,
        direction: 'INCOMING',
        messageType: msgType === 3 ? 'CALLRESULT' : 'CALLERROR',
        messageId,
        action: pending.action,
        payload: responsePayload,
        status: dbStatus,
      });

      this.broadcast({
        type: 'COMMAND_UPDATE',
        organizationId: conn.organizationId,
        timestamp: toOcppDateTime(),
        data: {
          commandId: pending.commandId,
          chargerCode: conn.chargerCode,
          commandType: pending.action,
          status: dbStatus,
          executionResult,
          responsePayload,
        },
      });

      pending.resolve({
        commandId: pending.commandId,
        accepted: evalResult.accepted,
        status: dbStatus,
        responsePayload,
        executionResult,
      });
      return;
    }

    // Handle CALL (2) initiated by charger
    if (rawFrame.length !== 4 || typeof rawFrame[2] !== 'string' || typeof rawFrame[3] !== 'object' || rawFrame[3] === null || Array.isArray(rawFrame[3])) {
      await this.sendCallError(
        conn,
        messageId,
        String(rawFrame[2] || 'Unknown'),
        'FormationViolation',
        'CALL frame must have exact shape [2, UniqueId, Action, PayloadObject]'
      );
      return;
    }

    const action = rawFrame[2];
    const payload = rawFrame[3] as Record<string, unknown>;

    // Idempotent duplicate replay: return exact previously computed compliant frame
    const cachedFrame = conn.seenResponses.get(messageId);
    if (cachedFrame) {
      if (conn.ws.readyState === 1) {
        conn.ws.send(JSON.stringify(cachedFrame));
      }
      return;
    }

    // OCPP 2.0.1 Ed.4 FR.04 / B01.FR.10 / B02.FR.09 / B03.FR.07:
    // While BootNotification registration status is Pending or Rejected, CSMS SHALL reject unsolicited CALLs with SecurityError
    if (conn.ocppVersion === '2.0.1' && conn.bootStatus !== 'Accepted') {
      const allowedWhilePending =
        conn.bootStatus === 'Pending' &&
        ['BootNotification', 'NotifyReport', 'StatusNotification'].includes(action);
      if (action !== 'BootNotification' && !allowedWhilePending) {
        await this.sendCallError(
          conn,
          messageId,
          action,
          'SecurityError',
          `Charging Station registration status is ${conn.bootStatus}; only BootNotification is permitted (OCPP 2.0.1 FR.04)`
        );
        return;
      }
    }

    // Normative OCPP 2.0.1 Ed.4 / OCPP 1.6J JSON Schema Validation (FR.02 / FR.03)
    const validation = validateIncomingOcppCall(conn.ocppVersion, action, payload);
    if (!validation.valid) {
      await this.logOcppMessage({
        organizationId: conn.organizationId,
        chargerId: conn.chargerId,
        chargerCode: conn.chargerCode,
        protocolVersion: conn.ocppVersion,
        direction: 'INCOMING',
        messageType: 'CALL',
        messageId,
        action,
        payload,
        status: validation.errorCode || 'FormationViolation',
      });
      await this.sendCallError(
        conn,
        messageId,
        action,
        validation.errorCode || 'FormationViolation',
        validation.errorDescription || 'Invalid OCPP payload',
        validation.errorDetails || {}
      );
      return;
    }

    await this.logOcppMessage({
      organizationId: conn.organizationId,
      chargerId: conn.chargerId,
      chargerCode: conn.chargerCode,
      protocolVersion: conn.ocppVersion,
      direction: 'INCOMING',
      messageType: 'CALL',
      messageId,
      action,
      payload,
      status: 'ACCEPTED',
    });

    try {
      const response =
        conn.ocppVersion === '2.0.1'
          ? await this.handleOcpp201Call(conn, action, payload)
          : await this.handleOcpp16Call(conn, action, payload);

      const responseFrame: OcppFrame = [3, messageId, response];
      conn.seenResponses.set(messageId, responseFrame);
      if (conn.seenResponses.size > 500) {
        const firstKey = conn.seenResponses.keys().next().value;
        if (firstKey) conn.seenResponses.delete(firstKey);
      }

      if (conn.ws.readyState === 1) {
        conn.ws.send(JSON.stringify(responseFrame));
      }
    } catch (err) {
      console.error(`[OCPP] Internal error handling ${conn.ocppVersion} ${action}:`, err);
      await this.sendCallError(
        conn,
        messageId,
        action,
        'InternalError',
        'Internal CSMS error while processing request'
      );
    }
  }

  // ==================== OCPP 1.6J Protocol Adapter ====================
  private async handleOcpp16Call(
    conn: ConnectedCharger,
    action: string,
    payload: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    switch (action) {
      case 'BootNotification': {
        conn.bootStatus = 'Accepted';
        const now = new Date();
        conn.lastHeartbeatAt = now;
        await db
          .update(chargers)
          .set({
            communicationStatus: 'ONLINE',
            firmwareVersion: String(payload.firmwareVersion || 'v3.9-ocpp16j'),
            lastHeartbeatAt: now,
            lastCommunicationAt: now,
            lastConnectionError: null,
          })
          .where(eq(chargers.id, conn.chargerId));
        this.broadcast({
          type: 'CHARGER_STATUS',
          organizationId: conn.organizationId,
          timestamp: toOcppDateTime(now),
          data: {
            chargerId: conn.chargerId,
            chargerCode: conn.chargerCode,
            communicationStatus: 'ONLINE',
            ocppVersion: conn.ocppVersion,
          },
        });
        return { status: 'Accepted', currentTime: toOcppDateTime(now), interval: 30 };
      }
      case 'Heartbeat': {
        const now = new Date();
        conn.lastHeartbeatAt = now;
        await db
          .update(chargers)
          .set({
            lastHeartbeatAt: now,
            lastCommunicationAt: now,
            lastConnectionError: null,
            communicationStatus: 'ONLINE',
          })
          .where(eq(chargers.id, conn.chargerId));
        return { currentTime: toOcppDateTime(now) };
      }
      case 'StatusNotification': {
        const connectorNumber = Number(payload.connectorId);
        const rawStatus = String(payload.status || 'Available').toUpperCase();
        const errorCode = String(payload.errorCode || 'NoError');
        if (connectorNumber === 0) {
          await db
            .update(chargers)
            .set({ communicationStatus: rawStatus === 'FAULTED' ? 'FAULTED' : 'ONLINE' })
            .where(eq(chargers.id, conn.chargerId));
          if (rawStatus === 'FAULTED' && errorCode !== 'NoError') {
            await this.recordFault(conn, 0, errorCode, `Charge Point (connector 0) reported ${errorCode}`);
          }
        } else {
          await this.applyConnectorStatus(conn, connectorNumber, rawStatus, errorCode);
        }
        return {};
      }
      case 'Authorize': {
        const idTag = String(payload.idTag || '');
        const tokenCheck = await this.resolveIdTagStatus(conn.organizationId, idTag, '1.6J');
        return {
          idTagInfo: {
            status: tokenCheck.status,
            ...(tokenCheck.expiryDate ? { expiryDate: tokenCheck.expiryDate } : {}),
          },
        };
      }
      case 'StartTransaction': {
        const connectorNumber = Number(payload.connectorId || 1);
        const idTag = String(payload.idTag || 'SIM-RFID');
        const meterStartWh = Number(payload.meterStart || 0);
        const tokenCheck = await this.resolveIdTagStatus(conn.organizationId, idTag, '1.6J');
        const txId = await this.startInternalSession(conn, connectorNumber, idTag, meterStartWh);
        return {
          transactionId: txId,
          idTagInfo: {
            status: tokenCheck.status === 'Invalid' ? 'Accepted' : tokenCheck.status,
            ...(tokenCheck.expiryDate ? { expiryDate: tokenCheck.expiryDate } : {}),
          },
        };
      }
      case 'MeterValues': {
        const connectorNumber = Number(payload.connectorId || 1);
        const txId = Number(payload.transactionId || 0);
        const mvList = Array.isArray(payload.meterValue) ? payload.meterValue : [];
        const latest = mvList[mvList.length - 1] as Record<string, unknown> | undefined;
        const sampled = Array.isArray(latest?.sampledValue)
          ? (latest.sampledValue as Array<Record<string, unknown>>)
          : [];
        await this.ingestNormalizedMeterValues(conn, connectorNumber, txId, sampled);
        return {};
      }
      case 'StopTransaction': {
        const txId = Number(payload.transactionId || 0);
        const meterStopWh = Number(payload.meterStop || 0);
        const reason = String(payload.reason || 'Local');
        await this.stopInternalSession(conn, txId, meterStopWh, reason);
        return { idTagInfo: { status: 'Accepted' } };
      }
      case 'FirmwareStatusNotification':
      case 'DiagnosticsStatusNotification': {
        const status = String(payload.status || 'Idle');
        if (status === 'Installed' || status === 'Uploaded') {
          await this.completePendingAsyncCommand(conn.chargerId, `${action}: ${status}`);
        }
        return {};
      }
      case 'DataTransfer': {
        return { status: 'Accepted' };
      }
      default:
        throw new Error(`Unhandled OCPP 1.6J action: ${action}`);
    }
  }

  // ==================== OCPP 2.0.1 Edition 4 Protocol Adapter ====================
  private resolveOcpp201TxNumericId(conn: ConnectedCharger, rawTxId: string): number {
    const existing = conn.txStringToNumeric.get(rawTxId);
    if (existing !== undefined) return existing;
    const numeric = /^\d+$/.test(rawTxId) && Number(rawTxId) > 0 && Number(rawTxId) < 2147483000
      ? Number(rawTxId)
      : stableHashToPositiveInt32(`${conn.chargerCode}:${rawTxId}`);
    conn.txStringToNumeric.set(rawTxId, numeric);
    conn.txNumericToString.set(numeric, rawTxId);
    return numeric;
  }

  private async handleOcpp201Call(
    conn: ConnectedCharger,
    action: string,
    payload: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    switch (action) {
      case 'BootNotification': {
        const cs = (payload.chargingStation || {}) as Record<string, unknown>;
        conn.bootStatus = 'Accepted';
        const now = new Date();
        conn.lastHeartbeatAt = now;
        await db
          .update(chargers)
          .set({
            communicationStatus: 'ONLINE',
            firmwareVersion: String(cs.firmwareVersion || 'v5.1-ocpp201'),
            lastHeartbeatAt: now,
            lastCommunicationAt: now,
            lastConnectionError: null,
          })
          .where(eq(chargers.id, conn.chargerId));
        this.broadcast({
          type: 'CHARGER_STATUS',
          organizationId: conn.organizationId,
          timestamp: toOcppDateTime(now),
          data: {
            chargerId: conn.chargerId,
            chargerCode: conn.chargerCode,
            communicationStatus: 'ONLINE',
            ocppVersion: conn.ocppVersion,
          },
        });
        return { currentTime: toOcppDateTime(now), interval: 30, status: 'Accepted' };
      }
      case 'Heartbeat': {
        const now = new Date();
        conn.lastHeartbeatAt = now;
        await db
          .update(chargers)
          .set({
            lastHeartbeatAt: now,
            lastCommunicationAt: now,
            lastConnectionError: null,
            communicationStatus: 'ONLINE',
          })
          .where(eq(chargers.id, conn.chargerId));
        return { currentTime: toOcppDateTime(now) };
      }
      case 'StatusNotification': {
        const connectorNumber = Number(payload.connectorId || payload.evseId || 1);
        const rawStatus = String(payload.connectorStatus || 'Available').toUpperCase();
        await this.applyConnectorStatus(conn, connectorNumber, rawStatus, 'NoError');
        return {};
      }
      case 'Authorize': {
        const idToken = (payload.idToken || {}) as Record<string, unknown>;
        const tokenType = String(idToken.type || 'ISO14443');
        const tokenValue = String(idToken.idToken || '');
        if (tokenType === 'NoAuthorization') {
          return { idTokenInfo: { status: 'Accepted', ...normalizeIdTokenLanguages('en-NP', 'ne-NP') } };
        }
        const tokenCheck = await this.resolveIdTagStatus(conn.organizationId, tokenValue, '2.0.1');
        return {
          idTokenInfo: {
            status: tokenCheck.status,
            ...(tokenCheck.expiryDate ? { cacheExpiryDateTime: tokenCheck.expiryDate } : {}),
            ...normalizeIdTokenLanguages('en-NP', 'ne-NP'),
          },
        };
      }
      case 'TransactionEvent': {
        const eventType = String(payload.eventType || 'Updated');
        const evse = (payload.evse || {}) as Record<string, unknown>;
        const connectorNumber = Number(evse.connectorId || evse.id || 1);
        const txInfo = (payload.transactionInfo || {}) as Record<string, unknown>;
        const rawTxId = String(txInfo.transactionId || crypto.randomUUID());
        const txNumericId = this.resolveOcpp201TxNumericId(conn, rawTxId);

        const hasIdToken = Boolean(payload.idToken && typeof payload.idToken === 'object');
        const idToken = (payload.idToken || {}) as Record<string, unknown>;
        const idTokenType = String(idToken.type || 'ISO14443');
        const idTokenVal = String(idToken.idToken || 'OCPP201-TAG');

        // OCPP 2.0.1 Ed.4 Sec 1.60.2 / C02.FR.02: Whenever idToken is sent, CSMS SHALL return idTokenInfo
        let idTokenInfo: Record<string, unknown> | undefined;
        if (hasIdToken) {
          if (idTokenType === 'NoAuthorization') {
            idTokenInfo = { status: 'Accepted' };
          } else {
            const check = await this.resolveIdTagStatus(conn.organizationId, idTokenVal, '2.0.1');
            idTokenInfo = {
              status: check.status === 'Unknown' && eventType === 'Started' ? 'Accepted' : check.status,
              ...(check.expiryDate ? { cacheExpiryDateTime: check.expiryDate } : {}),
            };
          }
        }

        const meterValArr = Array.isArray(payload.meterValue) ? payload.meterValue : [];
        const latestMv = meterValArr[meterValArr.length - 1] as Record<string, unknown> | undefined;
        const sampled = Array.isArray(latestMv?.sampledValue)
          ? (latestMv.sampledValue as Array<Record<string, unknown>>)
          : [];

        if (eventType === 'Started') {
          const startWh = extractNormalizedSampleValue(sampled, 'Energy.Active.Import.Register') || 0;
          await this.startInternalSession(
            conn,
            connectorNumber,
            idTokenType === 'KeyCode' ? '[KEYCODE]' : idTokenVal,
            startWh,
            txNumericId
          );
          return {
            ...(idTokenInfo ? { idTokenInfo } : {}),
          };
        }
        if (eventType === 'Updated') {
          const runningCost = await this.ingestNormalizedMeterValues(
            conn,
            connectorNumber,
            txNumericId,
            sampled
          );
          return {
            ...(runningCost !== null ? { totalCost: runningCost } : {}),
            ...(idTokenInfo ? { idTokenInfo } : {}),
          };
        }
        if (eventType === 'Ended') {
          const stopWh = extractNormalizedSampleValue(sampled, 'Energy.Active.Import.Register') || 0;
          const finalCost = await this.stopInternalSession(
            conn,
            txNumericId,
            stopWh,
            String(txInfo.stoppedReason || 'Local')
          );
          conn.txStringToNumeric.delete(rawTxId);
          conn.txNumericToString.delete(txNumericId);
          return {
            totalCost: finalCost ?? 0,
            ...(idTokenInfo ? { idTokenInfo } : {}),
          };
        }
        return {};
      }
      case 'MeterValues': {
        const connectorNumber = Number(payload.evseId || 1);
        const mvArr = Array.isArray(payload.meterValue) ? payload.meterValue : [];
        const latestMv = mvArr[mvArr.length - 1] as Record<string, unknown> | undefined;
        const sampled = Array.isArray(latestMv?.sampledValue)
          ? (latestMv.sampledValue as Array<Record<string, unknown>>)
          : [];
        await this.ingestNormalizedMeterValues(conn, connectorNumber, 0, sampled);
        return {};
      }
      case 'NotifyEvent': {
        const eventData = Array.isArray(payload.eventData) ? payload.eventData : [];
        for (const ev of eventData as Array<Record<string, unknown>>) {
          const comp = (ev.component || {}) as Record<string, unknown>;
          const evse = (comp.evse || {}) as Record<string, unknown>;
          const connNum = Number(evse.connectorId || evse.id || 1);
          const faultCode = String(ev.techCode || `${String(comp.name || 'Device')}Fault`);
          const desc = String(
            ev.techInfo ||
              `OCPP 2.0.1 NotifyEvent (${String(comp.name || 'Component')}.${String((ev.variable as Record<string, unknown>)?.name || 'State')} = ${String(ev.actualValue || '')})`
          );
          if (ev.cleared !== true) {
            await this.recordFault(conn, connNum, faultCode, desc);
          }
        }
        return {};
      }
      case 'SecurityEventNotification': {
        const secType = String(payload.type || 'SecurityEvent');
        const techInfo = String(payload.techInfo || 'Security event reported by Charging Station');
        await db.insert(notifications).values({
          organizationId: conn.organizationId,
          category: 'OCPP',
          severity: 'CRITICAL',
          title: `OCPP 2.0.1 SecurityEvent: ${secType} (${conn.chargerCode})`,
          message: techInfo,
          isRead: false,
        });
        return {};
      }
      case 'FirmwareStatusNotification':
      case 'LogStatusNotification': {
        const status = String(payload.status || 'Idle');
        if (['Installed', 'Uploaded'].includes(status)) {
          await this.completePendingAsyncCommand(conn.chargerId, `${action}: ${status}`);
        }
        return {};
      }
      case 'NotifyReport': {
        if (payload.tbc !== true) {
          await this.completePendingAsyncCommand(
            conn.chargerId,
            `NotifyReport received (requestId=${String(payload.requestId)}, seqNo=${String(payload.seqNo)})`
          );
        }
        return {};
      }
      case 'NotifyChargingLimit':
      case 'ClearedChargingLimit': {
        return {};
      }
      case 'DataTransfer': {
        return { status: 'Accepted' };
      }
      default:
        throw new Error(`Unhandled OCPP 2.0.1 action: ${action}`);
    }
  }

  // ==================== Common Internal CSMS Event Model ====================
  private async completePendingAsyncCommand(chargerId: string, detail: string): Promise<void> {
    await db
      .update(remoteCommands)
      .set({
        status: 'EXECUTED',
        executionResult: detail,
        completedAt: new Date(),
      })
      .where(and(eq(remoteCommands.chargerId, chargerId), eq(remoteCommands.status, 'ACCEPTED')));
  }

  private async resolveIdTagStatus(
    organizationId: string,
    idTag: string,
    version: OcppVersion
  ): Promise<{ status: string; expiryDate?: string }> {
    if (!idTag) return { status: version === '2.0.1' ? 'Unknown' : 'Invalid' };
    if (
      idTag.startsWith('SIM-') ||
      idTag.startsWith('APP-') ||
      idTag.startsWith('REMOTE-') ||
      idTag.startsWith('PRIME-RFID-')
    ) {
      return { status: 'Accepted' };
    }

    const found = await db
      .select()
      .from(rfidTokens)
      .where(and(eq(rfidTokens.organizationId, organizationId), eq(rfidTokens.idTag, idTag)))
      .limit(1);

    if (found.length === 0) {
      return { status: version === '2.0.1' ? 'Unknown' : 'Invalid' };
    }

    const token = found[0];
    const expiryIso = token.expiryDate
      ? toOcppDateTime(new Date(`${token.expiryDate}T23:59:59Z`))
      : undefined;

    if (token.status === 'BLOCKED') {
      return { status: 'Blocked', expiryDate: expiryIso };
    }
    if (token.status === 'EXPIRED' || (token.expiryDate && new Date(`${token.expiryDate}T23:59:59Z`) < new Date())) {
      return { status: 'Expired', expiryDate: expiryIso };
    }
    return { status: 'Accepted', expiryDate: expiryIso };
  }

  private async applyConnectorStatus(
    conn: ConnectedCharger,
    connectorNumber: number,
    rawStatus: string,
    errorCode: string
  ): Promise<void> {
    const normalized =
      rawStatus === 'OCCUPIED'
        ? 'CHARGING'
        : rawStatus === 'FAULTED'
          ? 'FAULTED'
          : rawStatus === 'UNAVAILABLE'
            ? 'UNAVAILABLE'
            : rawStatus === 'RESERVED'
              ? 'RESERVED'
              : rawStatus === 'SUSPENDEDEV' || rawStatus === 'SUSPENDEDEVSE'
                ? 'SUSPENDED_EV'
                : rawStatus === 'CHARGING'
                  ? 'CHARGING'
                  : rawStatus === 'PREPARING'
                    ? 'PREPARING'
                    : rawStatus === 'FINISHING'
                      ? 'FINISHING'
                      : 'AVAILABLE';

    const conns = await db
      .select()
      .from(connectors)
      .where(
        and(eq(connectors.chargerId, conn.chargerId), eq(connectors.connectorNumber, connectorNumber))
      )
      .limit(1);

    if (conns.length === 0) return;
    const targetConn = conns[0];

    await db
      .update(connectors)
      .set({
        operationalStatus: normalized,
        ...(normalized !== 'CHARGING'
          ? { currentPowerKw: '0', currentVoltageV: '0', currentAmpA: '0' }
          : {}),
      })
      .where(eq(connectors.id, targetConn.id));

    if (normalized === 'FAULTED' && errorCode !== 'NoError') {
      await this.recordFault(
        conn,
        connectorNumber,
        errorCode,
        `OCPP StatusNotification reported ${errorCode} on connector #${connectorNumber}`
      );
      await db
        .update(chargers)
        .set({ communicationStatus: 'FAULTED' })
        .where(eq(chargers.id, conn.chargerId));
    } else if (normalized === 'AVAILABLE') {
      await db
        .update(chargers)
        .set({ communicationStatus: 'ONLINE' })
        .where(eq(chargers.id, conn.chargerId));
    }

    this.broadcast({
      type: 'CONNECTOR_STATUS',
      organizationId: conn.organizationId,
      isPublic: conn.isPublic,
      timestamp: toOcppDateTime(),
      data: {
        chargerId: conn.chargerId,
        chargerCode: conn.chargerCode,
        connectorId: targetConn.id,
        connectorNumber,
        operationalStatus: normalized,
        errorCode,
      },
    });
  }

  private async recordFault(
    conn: ConnectedCharger,
    connectorNumber: number,
    faultCode: string,
    description: string
  ): Promise<void> {
    const conns =
      connectorNumber > 0
        ? await db
            .select()
            .from(connectors)
            .where(
              and(
                eq(connectors.chargerId, conn.chargerId),
                eq(connectors.connectorNumber, connectorNumber)
              )
            )
            .limit(1)
        : [];

    const [created] = await db
      .insert(faults)
      .values({
        organizationId: conn.organizationId,
        stationId: conn.stationId,
        chargerId: conn.chargerId,
        connectorId: conns[0]?.id ?? null,
        faultCode,
        severity: 'CRITICAL',
        description,
        status: 'OPEN',
        isDemo: conn.isDemo,
      })
      .returning();

    await db.insert(notifications).values({
      organizationId: conn.organizationId,
      category: 'FAULT',
      severity: 'CRITICAL',
      title: `Fault ${faultCode} on ${conn.chargerCode}`,
      message: description,
      isRead: false,
    });

    this.broadcast({
      type: 'FAULT_ALERT',
      organizationId: conn.organizationId,
      timestamp: toOcppDateTime(),
      data: {
        faultId: created.id,
        chargerCode: conn.chargerCode,
        faultCode,
        description,
      },
    });
  }

  private async startInternalSession(
    conn: ConnectedCharger,
    connectorNumber: number,
    idTag: string,
    meterStartWh: number,
    explicitTxId?: number
  ): Promise<number> {
    const conns = await db
      .select()
      .from(connectors)
      .where(
        and(eq(connectors.chargerId, conn.chargerId), eq(connectors.connectorNumber, connectorNumber))
      )
      .limit(1);
    const targetConn = conns[0];
    if (!targetConn) return explicitTxId || Math.floor(100000 + Math.random() * 899999);

    const txId = explicitTxId || Math.floor(300000 + Math.random() * 699999);

    const stationTariffs = await db
      .select()
      .from(tariffs)
      .where(and(eq(tariffs.organizationId, conn.organizationId), eq(tariffs.isActive, true)));
    const activeTariff =
      stationTariffs.find((t) => t.stationId === conn.stationId) || stationTariffs[0];

    const tariffSnapshot = activeTariff
      ? {
          name: activeTariff.name,
          version: activeTariff.version,
          pricePerKwh: Number(activeTariff.pricePerKwh),
          fixedSessionFee: Number(activeTariff.fixedSessionFee),
          timePricePerMin: Number(activeTariff.timePricePerMin),
          serviceFeePercent: Number(activeTariff.serviceFeePercent),
          taxPercent: Number(activeTariff.taxPercent),
          currency: activeTariff.currency,
        }
      : {
          name: 'Default Standard Tariff',
          version: 1,
          pricePerKwh: 19.5,
          fixedSessionFee: 20,
          timePricePerMin: 0,
          serviceFeePercent: 3,
          taxPercent: 13,
          currency: 'NPR',
        };

    // Automatically attribute OCPP sessions to the registered RFID customer & corporate fleet (if matched)
    let resolvedCustomerId: string | null = null;
    let resolvedFleetId: string | null = null;
    if (idTag) {
      const rfidRows = await db
        .select({ customerId: rfidTokens.customerId })
        .from(rfidTokens)
        .where(
          and(
            eq(rfidTokens.organizationId, conn.organizationId),
            eq(rfidTokens.idTag, idTag.trim().toUpperCase())
          )
        )
        .limit(1);
      if (rfidRows[0]?.customerId) {
        resolvedCustomerId = rfidRows[0].customerId;
        const custRows = await db
          .select({ fleetId: customers.fleetId })
          .from(customers)
          .where(eq(customers.id, resolvedCustomerId))
          .limit(1);
        resolvedFleetId = custRows[0]?.fleetId ?? null;
      }
    }

    const [session] = await db
      .insert(chargingSessions)
      .values({
        organizationId: conn.organizationId,
        stationId: conn.stationId,
        chargerId: conn.chargerId,
        connectorId: targetConn.id,
        customerId: resolvedCustomerId,
        fleetId: resolvedFleetId,
        ocppTransactionId: txId,
        idTag,
        status: 'ACTIVE',
        startTime: new Date(),
        meterStartWh: meterStartWh.toFixed(2),
        tariffId: activeTariff?.id ?? null,
        tariffSnapshot,
        isSimulated: false,
        isDemo: conn.isDemo,
      })
      .returning();

    await db
      .update(connectors)
      .set({ operationalStatus: 'CHARGING' })
      .where(eq(connectors.id, targetConn.id));

    await db
      .update(remoteCommands)
      .set({
        status: 'EXECUTED',
        executionResult: `Session ${session.id.slice(0, 8)} started (OCPP Tx #${txId})`,
        completedAt: new Date(),
      })
      .where(
        and(eq(remoteCommands.chargerId, conn.chargerId), eq(remoteCommands.status, 'ACCEPTED'))
      );

    this.broadcast({
      type: 'SESSION_STARTED',
      organizationId: conn.organizationId,
      customerId: session.customerId,
      timestamp: toOcppDateTime(),
      data: {
        sessionId: session.id,
        ocppTransactionId: txId,
        chargerCode: conn.chargerCode,
        connectorNumber,
        idTag,
      },
    });

    return txId;
  }

  private async ingestNormalizedMeterValues(
    conn: ConnectedCharger,
    connectorNumber: number,
    txId: number,
    sampled: Array<Record<string, unknown>>
  ): Promise<number | null> {
    if (sampled.length === 0) return null;

    const powerKw = extractNormalizedSampleValue(sampled, 'Power.Active.Import') ?? 0;
    const voltageV = extractNormalizedSampleValue(sampled, 'Voltage') ?? 750;
    const currentA = extractNormalizedSampleValue(sampled, 'Current.Import') ?? 0;
    const energyWh = extractNormalizedSampleValue(sampled, 'Energy.Active.Import.Register') ?? 0;
    const soc = extractNormalizedSampleValue(sampled, 'SoC');

    const activeSessions = await db
      .select()
      .from(chargingSessions)
      .where(
        and(eq(chargingSessions.chargerId, conn.chargerId), eq(chargingSessions.status, 'ACTIVE'))
      );

    const session =
      (txId ? activeSessions.find((s) => s.ocppTransactionId === txId) : null) || activeSessions[0];

    if (!session) return null;

    const deliveredKwh = Math.max(0, (energyWh - Number(session.meterStartWh)) / 1000);
    const durationSec = Math.max(
      1,
      Math.round((Date.now() - new Date(session.startTime).getTime()) / 1000)
    );
    const peakKw = Math.max(Number(session.peakPowerKw), powerKw);

    const snap = session.tariffSnapshot || {
      name: 'Standard',
      version: 1,
      pricePerKwh: 19.5,
      fixedSessionFee: 20,
      timePricePerMin: 0,
      serviceFeePercent: 3,
      taxPercent: 13,
      currency: 'NPR',
    };

    const bill = calculateSessionBill({
      energyDeliveredKwh: deliveredKwh,
      durationSeconds: durationSec,
      tariff: snap,
      startTimeUtc: new Date(session.startTime),
    });

    await db.insert(meterValues).values({
      organizationId: conn.organizationId,
      sessionId: session.id,
      chargerId: conn.chargerId,
      connectorId: session.connectorId,
      energyWh: energyWh.toFixed(2),
      powerKw: powerKw.toFixed(2),
      voltageV: voltageV.toFixed(2),
      currentA: currentA.toFixed(2),
      socPercent: soc !== null ? Math.round(soc) : null,
    });

    await db
      .update(chargingSessions)
      .set({
        energyDeliveredKwh: deliveredKwh.toFixed(3),
        peakPowerKw: peakKw.toFixed(2),
        durationSeconds: durationSec,
        energyChargeNpr: bill.energyChargeNpr.toFixed(2),
        fixedFeeNpr: bill.fixedFeeNpr.toFixed(2),
        serviceFeeNpr: bill.serviceFeeNpr.toFixed(2),
        taxAmountNpr: bill.taxAmountNpr.toFixed(2),
        totalAmountNpr: bill.totalAmountNpr.toFixed(2),
      })
      .where(eq(chargingSessions.id, session.id));

    await db
      .update(connectors)
      .set({
        operationalStatus: 'CHARGING',
        currentPowerKw: powerKw.toFixed(2),
        currentVoltageV: voltageV.toFixed(2),
        currentAmpA: currentA.toFixed(2),
      })
      .where(eq(connectors.id, session.connectorId));

    this.broadcast({
      type: 'METER_VALUE',
      organizationId: conn.organizationId,
      customerId: session.customerId,
      timestamp: toOcppDateTime(),
      data: {
        sessionId: session.id,
        chargerId: conn.chargerId,
        chargerCode: conn.chargerCode,
        connectorId: session.connectorId,
        connectorNumber,
        powerKw,
        voltageV,
        currentA,
        energyDeliveredKwh: Number(deliveredKwh.toFixed(3)),
        socPercent: soc !== null ? Math.round(soc) : null,
        totalAmountNpr: bill.totalAmountNpr,
        durationSeconds: durationSec,
      },
    });

    return bill.totalAmountNpr;
  }

  private async stopInternalSession(
    conn: ConnectedCharger,
    txId: number,
    meterStopWh: number,
    stopReason: string
  ): Promise<number | null> {
    const activeSessions = await db
      .select()
      .from(chargingSessions)
      .where(
        and(eq(chargingSessions.chargerId, conn.chargerId), eq(chargingSessions.status, 'ACTIVE'))
      );

    const session =
      (txId ? activeSessions.find((s) => s.ocppTransactionId === txId) : null) || activeSessions[0];
    if (!session) return null;

    const endTime = new Date();
    const durationSec = Math.max(
      1,
      Math.round((endTime.getTime() - new Date(session.startTime).getTime()) / 1000)
    );
    const finalMeterWh = Math.max(Number(session.meterStartWh), meterStopWh);
    const deliveredKwh =
      finalMeterWh > Number(session.meterStartWh)
        ? (finalMeterWh - Number(session.meterStartWh)) / 1000
        : Number(session.energyDeliveredKwh);

    const snap = session.tariffSnapshot || {
      name: 'Standard',
      version: 1,
      pricePerKwh: 19.5,
      fixedSessionFee: 20,
      timePricePerMin: 0,
      serviceFeePercent: 3,
      taxPercent: 13,
      currency: 'NPR',
    };

    const bill = calculateSessionBill({
      energyDeliveredKwh: deliveredKwh,
      durationSeconds: durationSec,
      tariff: snap,
      startTimeUtc: new Date(session.startTime),
    });

    await db
      .update(chargingSessions)
      .set({
        status: stopReason === 'Remote' ? 'STOPPED_REMOTE' : 'COMPLETED',
        endTime,
        meterEndWh: finalMeterWh.toFixed(2),
        energyDeliveredKwh: bill.energyKwh.toFixed(3),
        durationSeconds: durationSec,
        energyChargeNpr: bill.energyChargeNpr.toFixed(2),
        fixedFeeNpr: bill.fixedFeeNpr.toFixed(2),
        serviceFeeNpr: bill.serviceFeeNpr.toFixed(2),
        taxAmountNpr: bill.taxAmountNpr.toFixed(2),
        totalAmountNpr: bill.totalAmountNpr.toFixed(2),
        stopReason,
      })
      .where(eq(chargingSessions.id, session.id));

    await db
      .update(connectors)
      .set({
        operationalStatus: 'AVAILABLE',
        currentPowerKw: '0',
        currentVoltageV: '0',
        currentAmpA: '0',
      })
      .where(eq(connectors.id, session.connectorId));

    await db
      .update(remoteCommands)
      .set({
        status: 'EXECUTED',
        executionResult: `Session terminated (${bill.energyKwh.toFixed(2)} kWh, NPR ${bill.totalAmountNpr.toFixed(2)})`,
        completedAt: endTime,
      })
      .where(
        and(eq(remoteCommands.chargerId, conn.chargerId), eq(remoteCommands.status, 'ACCEPTED'))
      );

    this.broadcast({
      type: 'SESSION_STOPPED',
      organizationId: conn.organizationId,
      customerId: session.customerId,
      timestamp: toOcppDateTime(endTime),
      data: {
        sessionId: session.id,
        chargerCode: conn.chargerCode,
        energyDeliveredKwh: bill.energyKwh,
        totalAmountNpr: bill.totalAmountNpr,
        stopReason,
      },
    });

    return bill.totalAmountNpr;
  }

  // ==================== CSMS → Charger Outbound Remote Commands ====================
  public async sendRemoteCommand(params: {
    chargerId: string;
    connectorId?: string | null;
    organizationId: string;
    requestedByEmail: string;
    commandType: string;
    payload: Record<string, unknown>;
  }): Promise<OcppCommandResult> {
    const chRows = await db
      .select()
      .from(chargers)
      .where(eq(chargers.id, params.chargerId))
      .limit(1);

    if (chRows.length === 0) {
      throw new Error('Target charger not found');
    }

    const charger = chRows[0];

    // Defense-in-depth cross-charger tenant isolation check
    if (charger.organizationId !== params.organizationId) {
      throw new Error('Cross-tenant remote command dispatch denied');
    }

    const conn = this.connectedChargers.get(charger.chargerCode);

    if (!conn || conn.ws.readyState !== 1) {
      const [cmdRecord] = await db
        .insert(remoteCommands)
        .values({
          organizationId: params.organizationId,
          chargerId: charger.id,
          connectorId: params.connectorId ?? null,
          requestedByEmail: params.requestedByEmail,
          commandType: params.commandType,
          payload: sanitizeOcppPayloadForLogging(params.payload),
          status: 'OFFLINE_ERROR',
          executionResult: `Cannot execute ${params.commandType}: charger ${charger.chargerCode} has no active OCPP WebSocket session. Verify the physical charger is powered on and configured with the CSMS WebSocket endpoint.`,
          completedAt: new Date(),
        })
        .returning();

      return {
        commandId: cmdRecord.id,
        accepted: false,
        status: 'OFFLINE_ERROR',
        executionResult: cmdRecord.executionResult || 'Charger not connected',
      };
    }

    const translated = this.translateOutboundCommand(
      conn.ocppVersion,
      params.commandType,
      params.payload,
      conn
    );

    // Firmware & diagnostic URL SSRF + HTTPS + SHA-256 integrity validation
    if (['UpdateFirmware', 'GetDiagnostics', 'GetLog'].includes(translated.action)) {
      const targetUrl =
        translated.action === 'UpdateFirmware'
          ? String(
              (translated.payload.firmware as Record<string, unknown> | undefined)?.location ||
                translated.payload.location ||
                ''
            )
          : String(
              (translated.payload.log as Record<string, unknown> | undefined)?.remoteLocation ||
                translated.payload.location ||
                ''
            );

      const urlCheck = isSafePublicUrl(targetUrl, { requireHttps: true });
      if (!urlCheck.valid) {
        const [cmdRecord] = await db
          .insert(remoteCommands)
          .values({
            organizationId: params.organizationId,
            chargerId: charger.id,
            connectorId: params.connectorId ?? null,
            requestedByEmail: params.requestedByEmail,
            commandType: translated.action,
            payload: sanitizeOcppPayloadForLogging(translated.payload),
            status: 'FAILED',
            executionResult: `Blocked unsafe ${translated.action} URL: ${urlCheck.reason}`,
            completedAt: new Date(),
          })
          .returning();

        return {
          commandId: cmdRecord.id,
          accepted: false,
          status: 'FAILED',
          executionResult: cmdRecord.executionResult || 'Blocked unsafe firmware/log URL',
        };
      }

      if (translated.action === 'UpdateFirmware' && params.payload.sha256 !== undefined) {
        const sha = String(params.payload.sha256).trim();
        if (!/^[a-fA-F0-9]{64}$/.test(sha)) {
          return {
            commandId: '',
            accepted: false,
            status: 'FAILED',
            executionResult: 'Firmware integrity checksum (sha256) must be a valid 64-character hexadecimal SHA-256 digest.',
          };
        }
      }
    }

    // Duplicate in-flight command replay guard per charger + action
    for (const pending of this.pendingCalls.values()) {
      if (pending.chargerCode === charger.chargerCode && pending.action === translated.action) {
        return {
          commandId: pending.commandId,
          accepted: false,
          status: 'FAILED',
          executionResult: `An identical ${translated.action} command is already in flight for ${charger.chargerCode}. Wait for completion before retrying.`,
        };
      }
    }

    // Validate CSMS outbound PDU against OCPP 2.0.1 Ed.4 / 1.6J schema before sending on wire!
    const outboundCheck = validateOutboundOcppCall(
      conn.ocppVersion,
      translated.action,
      translated.payload
    );
    if (!outboundCheck.valid) {
      const [cmdRecord] = await db
        .insert(remoteCommands)
        .values({
          organizationId: params.organizationId,
          chargerId: charger.id,
          connectorId: params.connectorId ?? null,
          requestedByEmail: params.requestedByEmail,
          commandType: translated.action,
          payload: sanitizeOcppPayloadForLogging(translated.payload),
          status: 'FAILED',
          executionResult: `OCPP ${conn.ocppVersion} schema validation rejected outbound command: ${outboundCheck.errorDescription}`,
          completedAt: new Date(),
        })
        .returning();

      return {
        commandId: cmdRecord.id,
        accepted: false,
        status: 'FAILED',
        executionResult: cmdRecord.executionResult || 'Outbound OCPP schema validation failed',
      };
    }

    const messageId = crypto.randomUUID();

    const [cmdRecord] = await db
      .insert(remoteCommands)
      .values({
        organizationId: params.organizationId,
        chargerId: charger.id,
        connectorId: params.connectorId ?? null,
        requestedByEmail: params.requestedByEmail,
        commandType: translated.action,
        payload: sanitizeOcppPayloadForLogging(translated.payload),
        status: 'PENDING',
      })
      .returning();

    await db.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorEmail: params.requestedByEmail,
      action: `OCPP_COMMAND_${translated.action.toUpperCase()}`,
      entityType: 'CHARGER',
      entityId: charger.id,
      details: {
        chargerCode: charger.chargerCode,
        commandId: cmdRecord.id,
        ocppVersion: conn.ocppVersion,
        ...(params.payload.sha256 ? { firmwareSha256: String(params.payload.sha256) } : {}),
      },
    });

    await this.logOcppMessage({
      organizationId: conn.organizationId,
      chargerId: conn.chargerId,
      chargerCode: conn.chargerCode,
      protocolVersion: conn.ocppVersion,
      direction: 'OUTGOING',
      messageType: 'CALL',
      messageId,
      action: translated.action,
      payload: translated.payload,
      status: 'PENDING',
    });

    return await new Promise<OcppCommandResult>((resolve) => {
      const timer = setTimeout(async () => {
        this.pendingCalls.delete(messageId);
        await db
          .update(remoteCommands)
          .set({
            status: 'TIMEOUT',
            executionResult: `No CALLRESULT received from ${charger.chargerCode} within 8 seconds.`,
            completedAt: new Date(),
          })
          .where(eq(remoteCommands.id, cmdRecord.id));
        resolve({
          commandId: cmdRecord.id,
          accepted: false,
          status: 'TIMEOUT',
          executionResult: `Command timed out waiting for ${charger.chargerCode}`,
        });
      }, 8000);

      this.pendingCalls.set(messageId, {
        commandId: cmdRecord.id,
        chargerCode: charger.chargerCode,
        ocppVersion: conn.ocppVersion,
        action: translated.action,
        resolve,
        timer,
      });

      conn.ws.send(JSON.stringify([2, messageId, translated.action, translated.payload]));
    });
  }

  public translateOutboundCommand(
    version: OcppVersion,
    commandType: string,
    payload: Record<string, unknown>,
    conn?: ConnectedCharger
  ): { action: string; payload: Record<string, unknown> } {
    const nowIso = toOcppDateTime();
    const connectorNum = Math.max(0, Math.round(Number(payload.evseId ?? payload.connectorId ?? 1)));

    if (version === '2.0.1') {
      switch (commandType) {
        case 'RemoteStartTransaction':
        case 'RequestStartTransaction':
          return {
            action: 'RequestStartTransaction',
            payload: {
              evseId: Math.max(1, connectorNum),
              remoteStartId: Math.floor(1000 + Math.random() * 899999),
              idToken: {
                idToken: String(payload.idTag || 'REMOTE-ADMIN').slice(0, 36),
                type: 'Central',
              },
            },
          };

        case 'RemoteStopTransaction':
        case 'RequestStopTransaction': {
          const rawId = payload.transactionId;
          let txString = String(rawId || '0');
          if (conn && typeof rawId === 'number' && conn.txNumericToString.has(rawId)) {
            txString = conn.txNumericToString.get(rawId)!;
          } else if (conn && (!rawId || rawId === 0 || rawId === '0') && conn.txNumericToString.size > 0) {
            txString = Array.from(conn.txNumericToString.values())[0];
          }
          return {
            action: 'RequestStopTransaction',
            payload: { transactionId: txString.slice(0, 36) },
          };
        }

        case 'Reset': {
          const rawType = String(payload.type || 'OnIdle');
          const resetType =
            rawType === 'Hard' || rawType === 'Immediate' ? 'Immediate' : 'OnIdle';
          return {
            action: 'Reset',
            payload: {
              type: resetType,
              ...(payload.evseId ? { evseId: Math.max(1, Number(payload.evseId)) } : {}),
            },
          };
        }

        case 'UnlockConnector':
          return {
            action: 'UnlockConnector',
            payload: {
              evseId: Math.max(1, Number(payload.evseId ?? payload.connectorId ?? 1)),
              connectorId: Math.max(1, Number(payload.connectorId ?? 1)),
            },
          };

        case 'ChangeAvailability': {
          const rawOp = String(payload.operationalStatus || payload.type || 'Operative');
          const operationalStatus = rawOp === 'Inoperative' ? 'Inoperative' : 'Operative';
          // G04.FR.01: omit evse for whole Charging Station (connectorNum === 0)
          return {
            action: 'ChangeAvailability',
            payload: {
              operationalStatus,
              ...(connectorNum > 0
                ? { evse: { id: connectorNum, connectorId: connectorNum } }
                : {}),
            },
          };
        }

        case 'GetConfiguration':
        case 'GetVariables':
          return {
            action: 'GetVariables',
            payload: {
              getVariableData: Array.isArray(payload.getVariableData)
                ? payload.getVariableData
                : [
                    {
                      attributeType: 'Actual',
                      component: { name: 'OCPPCommCtrlr' },
                      variable: { name: String(payload.key || 'HeartbeatInterval') },
                    },
                  ],
            },
          };

        case 'ChangeConfiguration':
        case 'SetVariables':
          return {
            action: 'SetVariables',
            payload: {
              setVariableData: Array.isArray(payload.setVariableData)
                ? payload.setVariableData
                : [
                    {
                      attributeType: 'Actual',
                      attributeValue: String(payload.value ?? '30'),
                      component: { name: 'OCPPCommCtrlr' },
                      variable: { name: String(payload.key || 'HeartbeatInterval') },
                    },
                  ],
            },
          };

        case 'GetBaseReport':
          return {
            action: 'GetBaseReport',
            payload: {
              requestId: Math.floor(1000 + Math.random() * 899999),
              reportBase:
                payload.reportBase === 'FullInventory' || payload.reportBase === 'SummaryInventory'
                  ? payload.reportBase
                  : 'ConfigurationInventory',
            },
          };

        case 'SetChargingProfile': {
          // If caller already supplied full OCPP 2.0.1 chargingProfile object, pass through
          if (payload.chargingProfile && typeof payload.chargingProfile === 'object') {
            return {
              action: 'SetChargingProfile',
              payload: {
                evseId: connectorNum,
                chargingProfile: payload.chargingProfile,
              },
            };
          }
          const limitKw = Math.max(1, Number(payload.limitKw || 60));
          const limitWatts = Math.round(limitKw * 1000);
          const isStationWide = connectorNum === 0;
          return {
            action: 'SetChargingProfile',
            payload: {
              evseId: isStationWide ? 0 : connectorNum,
              chargingProfile: {
                id: Math.floor(1 + Math.random() * 9999),
                stackLevel: 1,
                chargingProfilePurpose: isStationWide
                  ? 'ChargingStationMaxProfile'
                  : 'TxDefaultProfile',
                chargingProfileKind: 'Absolute',
                chargingSchedule: [
                  {
                    id: 1,
                    startSchedule: nowIso,
                    chargingRateUnit: 'W',
                    chargingSchedulePeriod: [{ startPeriod: 0, limit: limitWatts }],
                  },
                ],
              },
            },
          };
        }

        case 'ClearChargingProfile':
          return {
            action: 'ClearChargingProfile',
            payload:
              connectorNum > 0
                ? { chargingProfileCriteria: { evseId: connectorNum } }
                : {},
          };

        case 'ClearCache':
          return { action: 'ClearCache', payload: {} };

        case 'TriggerMessage': {
          const reqMsg = String(payload.requestedMessage || 'Heartbeat');
          return {
            action: 'TriggerMessage',
            payload: {
              requestedMessage: reqMsg,
              ...(reqMsg === 'StatusNotification'
                ? { evse: { id: Math.max(1, connectorNum), connectorId: Math.max(1, connectorNum) } }
                : connectorNum > 0
                  ? { evse: { id: connectorNum } }
                  : {}),
            },
          };
        }

        case 'UpdateFirmware':
          return {
            action: 'UpdateFirmware',
            payload: {
              requestId: Math.floor(1000 + Math.random() * 899999),
              retries: Number(payload.retries ?? 3),
              retryInterval: Number(payload.retryInterval ?? 60),
              firmware: {
                location: String(
                  payload.location || 'https://firmware.primerenewables.com.np/ocpp201/v5.2.0.bin'
                ),
                retrieveDateTime: String(payload.retrieveDateTime || nowIso),
              },
            },
          };

        case 'GetDiagnostics':
        case 'GetLog':
          return {
            action: 'GetLog',
            payload: {
              logType: payload.logType === 'SecurityLog' ? 'SecurityLog' : 'DiagnosticsLog',
              requestId: Math.floor(1000 + Math.random() * 899999),
              retries: Number(payload.retries ?? 2),
              retryInterval: Number(payload.retryInterval ?? 30),
              log: {
                remoteLocation: String(
                  payload.location || 'https://logs.primerenewables.com.np/upload'
                ),
              },
            },
          };

        case 'DataTransfer':
          return {
            action: 'DataTransfer',
            payload: {
              vendorId: String(payload.vendorId || 'PrimeRenewables'),
              ...(payload.messageId ? { messageId: String(payload.messageId) } : {}),
              ...(payload.data !== undefined ? { data: payload.data } : {}),
            },
          };

        default:
          return { action: commandType, payload };
      }
    }

    // ==================== OCPP 1.6J Outbound Translation ====================
    switch (commandType) {
      case 'RequestStartTransaction':
      case 'RemoteStartTransaction':
        return {
          action: 'RemoteStartTransaction',
          payload: {
            connectorId: Math.max(1, connectorNum),
            idTag: String(payload.idTag || 'REMOTE-ADMIN').slice(0, 20),
          },
        };

      case 'RequestStopTransaction':
      case 'RemoteStopTransaction':
        return {
          action: 'RemoteStopTransaction',
          payload: { transactionId: Math.round(Number(payload.transactionId || 0)) },
        };

      case 'Reset': {
        const rawType = String(payload.type || 'Soft');
        return {
          action: 'Reset',
          payload: {
            type: rawType === 'Hard' || rawType === 'Immediate' ? 'Hard' : 'Soft',
          },
        };
      }

      case 'UnlockConnector':
        return {
          action: 'UnlockConnector',
          payload: { connectorId: Math.max(1, connectorNum) },
        };

      case 'ChangeAvailability': {
        const rawType = String(payload.type || payload.operationalStatus || 'Operative');
        return {
          action: 'ChangeAvailability',
          payload: {
            connectorId: connectorNum,
            type: rawType === 'Inoperative' ? 'Inoperative' : 'Operative',
          },
        };
      }

      case 'GetVariables':
      case 'GetConfiguration':
        return {
          action: 'GetConfiguration',
          payload: payload.key ? { key: [String(payload.key)] } : {},
        };

      case 'SetVariables':
      case 'ChangeConfiguration':
        return {
          action: 'ChangeConfiguration',
          payload: {
            key: String(payload.key || 'HeartbeatInterval').slice(0, 50),
            value: String(payload.value ?? '30').slice(0, 500),
          },
        };

      case 'SetChargingProfile': {
        if (payload.csChargingProfiles && typeof payload.csChargingProfiles === 'object') {
          return {
            action: 'SetChargingProfile',
            payload: {
              connectorId: connectorNum,
              csChargingProfiles: payload.csChargingProfiles,
            },
          };
        }
        const limitKw = Math.max(1, Number(payload.limitKw || 60));
        const limitWatts = Math.round(limitKw * 1000);
        const isChargePointWide = connectorNum === 0;
        return {
          action: 'SetChargingProfile',
          payload: {
            connectorId: isChargePointWide ? 0 : connectorNum,
            csChargingProfiles: {
              chargingProfileId: Math.floor(1 + Math.random() * 9999),
              stackLevel: 1,
              chargingProfilePurpose: isChargePointWide
                ? 'ChargePointMaxProfile'
                : 'TxDefaultProfile',
              chargingProfileKind: 'Absolute',
              chargingSchedule: {
                startSchedule: nowIso,
                chargingRateUnit: 'W',
                chargingSchedulePeriod: [{ startPeriod: 0, limit: limitWatts }],
              },
            },
          },
        };
      }

      case 'ClearChargingProfile':
        return {
          action: 'ClearChargingProfile',
          payload: connectorNum > 0 ? { connectorId: connectorNum } : {},
        };

      case 'ClearCache':
        return { action: 'ClearCache', payload: {} };

      case 'TriggerMessage':
        return {
          action: 'TriggerMessage',
          payload: {
            requestedMessage: String(payload.requestedMessage || 'Heartbeat'),
            ...(connectorNum > 0 ? { connectorId: connectorNum } : {}),
          },
        };

      case 'UpdateFirmware':
        return {
          action: 'UpdateFirmware',
          payload: {
            location: String(
              payload.location || 'https://firmware.primerenewables.com.np/ocpp16j/v4.2.0.bin'
            ),
            retrieveDate: String(payload.retrieveDate || nowIso),
            retries: Number(payload.retries ?? 3),
            retryInterval: Number(payload.retryInterval ?? 60),
          },
        };

      case 'GetLog':
      case 'GetDiagnostics':
        return {
          action: 'GetDiagnostics',
          payload: {
            location: String(payload.location || 'https://logs.primerenewables.com.np/upload'),
            retries: Number(payload.retries ?? 2),
            retryInterval: Number(payload.retryInterval ?? 30),
          },
        };

      case 'DataTransfer':
        return {
          action: 'DataTransfer',
          payload: {
            vendorId: String(payload.vendorId || 'PrimeRenewables'),
            ...(payload.messageId ? { messageId: String(payload.messageId) } : {}),
            ...(payload.data !== undefined ? { data: String(payload.data) } : {}),
          },
        };

      default:
        return { action: commandType, payload };
    }
  }
}

export const ocppGateway = new OcppGatewayService();
