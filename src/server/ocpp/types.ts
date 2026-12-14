export type OcppVersion = '1.6J' | '2.0.1';

/**
 * Normative OCPP-J RPC Error Codes (OCPP 2.0.1 Edition 4 Part 4 / Table 10 & OCPP 1.6J RPC)
 */
export type OcppErrorCode =
  | 'FormatViolation'
  | 'FormationViolation'
  | 'GenericError'
  | 'InternalError'
  | 'MessageTypeNotSupported'
  | 'NotImplemented'
  | 'NotSupported'
  | 'OccurrenceConstraintViolation'
  | 'PropertyConstraintViolation'
  | 'ProtocolError'
  | 'RpcFrameworkError'
  | 'SecurityError'
  | 'TypeConstraintViolation';

export type OcppFrame =
  | [2, string, string, Record<string, unknown>] // CALL
  | [3, string, Record<string, unknown>] // CALLRESULT
  | [4, string, OcppErrorCode | string, string, Record<string, unknown>]; // CALLERROR

export interface OcppCommandResult {
  commandId: string;
  accepted: boolean;
  status: string;
  responsePayload?: Record<string, unknown>;
  executionResult: string;
}

export interface LiveBroadcastEvent {
  type:
    | 'CHARGER_STATUS'
    | 'CONNECTOR_STATUS'
    | 'METER_VALUE'
    | 'SESSION_STARTED'
    | 'SESSION_STOPPED'
    | 'OCPP_MESSAGE'
    | 'COMMAND_UPDATE'
    | 'FAULT_ALERT'
    | 'LOAD_UPDATE';
  organizationId?: string | null;
  /** Optional customer owner ID enabling strict event isolation for mobile EV driver WebSocket clients. */
  customerId?: string | null;
  /** Whether the source charger is marked Public for mobile app visibility. Private chargers (false) are never forwarded to CUSTOMER sockets. */
  isPublic?: boolean;
  timestamp: string;
  data: Record<string, unknown>;
}

/**
 * Documented OCPP Implementation Coverage Matrix
 * Validated against:
 * - OCPP 2.0.1 Edition 4 Part 2 Specification (2025-12-03)
 * - OCPP 1.6J (JSON over WebSockets; note OCPP-S 1.6 SOAP over HTTP is distinct per OCPP-S 1.6 Sec 1.3)
 */
export const OCPP_CAPABILITY_MATRIX = {
  protocol16J: [
    { action: 'BootNotification', direction: 'CP → CSMS', status: 'Validated (OCPP 1.6J Schema)' },
    { action: 'Heartbeat', direction: 'CP → CSMS', status: 'Validated (RFC-3339 UTC)' },
    { action: 'StatusNotification', direction: 'CP → CSMS', status: 'Validated (1.6 Status & ErrorCode)' },
    { action: 'Authorize', direction: 'CP → CSMS', status: 'Validated (DB RFID + Expiry/Blocked)' },
    { action: 'StartTransaction', direction: 'CP → CSMS', status: 'Validated (Integer TxId + IdTagInfo)' },
    { action: 'StopTransaction', direction: 'CP → CSMS', status: 'Validated (Reconciliation & Billing)' },
    { action: 'MeterValues', direction: 'CP → CSMS', status: 'Validated (String Value + Flat Unit)' },
    { action: 'FirmwareStatusNotification', direction: 'CP → CSMS', status: 'Validated (1.6J Firmware Lifecycle)' },
    { action: 'DiagnosticsStatusNotification', direction: 'CP → CSMS', status: 'Validated (1.6J Diagnostics Upload)' },
    { action: 'DataTransfer', direction: 'Bidirectional', status: 'Validated (Vendor Extension)' },
    { action: 'RemoteStartTransaction', direction: 'CSMS → CP', status: 'Validated (1.6J Strict Schema)' },
    { action: 'RemoteStopTransaction', direction: 'CSMS → CP', status: 'Validated (Integer TransactionId)' },
    { action: 'Reset', direction: 'CSMS → CP', status: 'Validated (Hard / Soft)' },
    { action: 'UnlockConnector', direction: 'CSMS → CP', status: 'Validated (ConnectorId > 0)' },
    { action: 'ChangeAvailability', direction: 'CSMS → CP', status: 'Validated (Operative / Inoperative)' },
    { action: 'GetConfiguration', direction: 'CSMS → CP', status: 'Validated (configurationKey / unknownKey)' },
    { action: 'ChangeConfiguration', direction: 'CSMS → CP', status: 'Validated (Key/Value 50/500 Max)' },
    { action: 'SetChargingProfile', direction: 'CSMS → CP', status: 'Validated (csChargingProfiles + DLM)' },
    { action: 'ClearChargingProfile', direction: 'CSMS → CP', status: 'Validated (1.6J Criteria)' },
    { action: 'ClearCache', direction: 'CSMS → CP', status: 'Validated (Auth Cache Clear)' },
    { action: 'TriggerMessage', direction: 'CSMS → CP', status: 'Validated (RequestedMessage)' },
    { action: 'UpdateFirmware', direction: 'CSMS → CP', status: 'Validated (location + retrieveDate)' },
    { action: 'GetDiagnostics', direction: 'CSMS → CP', status: 'Validated (location + fileName)' },
  ],
  protocol201: [
    { action: 'BootNotification', direction: 'CS → CSMS', status: 'Validated (Ed.4 B01-B03 + FR.04 Gate)' },
    { action: 'Heartbeat', direction: 'CS → CSMS', status: 'Validated (Ed.4 RFC-3339 UTC)' },
    { action: 'StatusNotification', direction: 'CS → CSMS', status: 'Validated (Ed.4 EVSE + ConnectorStatus)' },
    { action: 'Authorize', direction: 'CS → CSMS', status: 'Validated (Ed.4 IdToken + C04.FR.04 Redact)' },
    { action: 'TransactionEvent', direction: 'CS → CSMS', status: 'Validated (Ed.4 UUID TxId + seqNo + totalCost)' },
    { action: 'MeterValues', direction: 'CS → CSMS', status: 'Validated (Ed.4 Numeric Value + unitOfMeasure)' },
    { action: 'NotifyEvent', direction: 'CS → CSMS', status: 'Validated (Ed.4 Full EventDataType)' },
    { action: 'SecurityEventNotification', direction: 'CS → CSMS', status: 'Validated (Ed.4 Block A Security Audit)' },
    { action: 'FirmwareStatusNotification', direction: 'CS → CSMS', status: 'Validated (Ed.4 Block L requestId)' },
    { action: 'LogStatusNotification', direction: 'CS → CSMS', status: 'Validated (Ed.4 Block M requestId)' },
    { action: 'NotifyReport', direction: 'CS → CSMS', status: 'Validated (Ed.4 B07 Device Model Report)' },
    { action: 'NotifyChargingLimit', direction: 'CS → CSMS', status: 'Validated (Ed.4 Block K External Limit)' },
    { action: 'ClearedChargingLimit', direction: 'CS → CSMS', status: 'Validated (Ed.4 Block K Clear)' },
    { action: 'DataTransfer', direction: 'Bidirectional', status: 'Validated (Ed.4 Block P Vendor Extension)' },
    { action: 'RequestStartTransaction', direction: 'CSMS → CS', status: 'Validated (Ed.4 F01 remoteStartId + IdToken)' },
    { action: 'RequestStopTransaction', direction: 'CSMS → CS', status: 'Validated (Ed.4 F03 String TransactionId)' },
    { action: 'Reset', direction: 'CSMS → CS', status: 'Validated (Ed.4 B12 Immediate / OnIdle)' },
    { action: 'UnlockConnector', direction: 'CSMS → CS', status: 'Validated (Ed.4 F05 evseId + connectorId)' },
    { action: 'ChangeAvailability', direction: 'CSMS → CS', status: 'Validated (Ed.4 G04 operationalStatus + evse)' },
    { action: 'GetVariables', direction: 'CSMS → CS', status: 'Validated (Ed.4 B06 Device Model)' },
    { action: 'SetVariables', direction: 'CSMS → CS', status: 'Validated (Ed.4 B05 + Dedup Check)' },
    { action: 'GetBaseReport', direction: 'CSMS → CS', status: 'Validated (Ed.4 B07 Inventory)' },
    { action: 'SetChargingProfile', direction: 'CSMS → CS', status: 'Validated (Ed.4 K01 All FR Rules + DLM)' },
    { action: 'ClearChargingProfile', direction: 'CSMS → CS', status: 'Validated (Ed.4 K10 Criteria)' },
    { action: 'TriggerMessage', direction: 'CSMS → CS', status: 'Validated (Ed.4 F06 + connectorId Rule)' },
    { action: 'ClearCache', direction: 'CSMS → CS', status: 'Validated (Ed.4 C11)' },
    { action: 'UpdateFirmware', direction: 'CSMS → CS', status: 'Validated (Ed.4 L01 requestId + firmware)' },
    { action: 'GetLog', direction: 'CSMS → CS', status: 'Validated (Ed.4 N01 DiagnosticsLog / SecurityLog)' },
  ],
  productionNotes:
    'Strict runtime Zod schema validation against OCPP 2.0.1 Edition 4 (2025-12-03) and OCPP 1.6J JSON-over-WebSockets (subprotocols ocpp2.0.1 and ocpp1.6; OCPP-S 1.6 SOAP/HTTP is intentionally not used for WebSocket chargers). Includes normative CALLERROR replies, FR.04 registration state gating, C04.FR.04 KeyCode log redaction, HTTP Basic Auth (Security Profile 1/2), and K01 Smart Charging enforcement. Production TLS 1.2+ / mTLS Profile 3 and ISO 15118 Plug & Charge certificates require field OEM validation.',
};
