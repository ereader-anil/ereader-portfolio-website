// OCPP 1.6J & OCPP 2.0.1 Edition 4 Fault Code, RPC Error & Message Diagnostics Catalog

export interface OcppFaultReference {
  code: string;
  standard: 'OCPP 1.6J' | 'OCPP 2.0.1' | 'OCPP 1.6J / 2.0.1' | 'OCPP-J RPC';
  category: 'Hardware / Electrical' | 'Communication / EV' | 'Protocol / RPC' | 'Transaction / Safety';
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  meaning: string;
  actionNote: string;
}

export const OCPP_FAULT_REFERENCE: OcppFaultReference[] = [
  // OCPP 1.6J ChargePointErrorCode & OCPP 2.0.1 Hardware/Safety Codes
  {
    code: 'NoError',
    standard: 'OCPP 1.6J',
    category: 'Hardware / Electrical',
    severity: 'INFO',
    meaning: 'No error to report. Connector and power electronics are operating normally.',
    actionNote: 'Normal baseline heartbeat/status state; no maintenance required.',
  },
  {
    code: 'ConnectorLockFailure',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'WARNING',
    meaning: 'Failure to lock or unlock the EV charging connector latch actuator.',
    actionNote: 'Try remote UnlockConnector; inspect CCS2/GB/T locking pin for debris or actuator jam.',
  },
  {
    code: 'EVCommunicationError',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Communication / EV',
    severity: 'WARNING',
    meaning: 'Communication failure with the Electric Vehicle over Pilot/PLC (ISO 15118 / DIN 70121) or CAN (GB/T).',
    actionNote: 'Ask driver to unplug and re-seat the gun firmly; inspect CP/PP or CAN pins in connector head.',
  },
  {
    code: 'GroundFailure',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'CRITICAL',
    meaning: 'Ground fault circuit interrupter (GFCI/RCD) or DC insulation monitoring device tripped.',
    actionNote: 'Safety shutdown active. Inspect cable insulation, moisture ingress, and site earthing before resetting.',
  },
  {
    code: 'HighTemperature',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'CRITICAL',
    meaning: 'Temperature inside the power cabinet, rectifier module, or charging gun exceeded thermal threshold.',
    actionNote: 'Power derating or thermal trip triggered. Check cooling fans, air filters, liquid cooling loop, and gun NTC sensors.',
  },
  {
    code: 'InternalError',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'CRITICAL',
    meaning: 'Error in internal hardware or controller software of the Charge Point.',
    actionNote: 'Capture OCPP diagnostic log and perform a Soft or Hard Reset; escalate to vendor if recurring.',
  },
  {
    code: 'LocalListConflict',
    standard: 'OCPP 1.6J',
    category: 'Protocol / RPC',
    severity: 'WARNING',
    meaning: 'Authorization status received from CSMS conflicts with the charger Local Authorization List.',
    actionNote: 'Clear cache (ClearCache) or resend updated Local Authorization List from CSMS.',
  },
  {
    code: 'OverCurrentFailure',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'CRITICAL',
    meaning: 'Over-current protection device tripped on AC input or DC output stage.',
    actionNote: 'Verify vehicle BMS current request, DC contactor health, and site DLM power limit allocation.',
  },
  {
    code: 'OverVoltage',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'CRITICAL',
    meaning: 'Grid AC input voltage or DC bus voltage rose above acceptable operating threshold.',
    actionNote: 'Check NEA feeder voltage stability, transformer tap settings, and surge protection devices.',
  },
  {
    code: 'UnderVoltage',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'WARNING',
    meaning: 'Input voltage dropped below the minimum operating limit required by the power modules.',
    actionNote: 'Verify grid feeder brownout, transformer load balance, or BESS backup transition.',
  },
  {
    code: 'PowerMeterFailure',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'CRITICAL',
    meaning: 'Failure to read energy meter (DC kWh meter / RS485 Modbus communication loss).',
    actionNote: 'Billing accuracy affected. Inspect DC energy meter RS485 wiring and power supply.',
  },
  {
    code: 'PowerSwitchFailure',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'CRITICAL',
    meaning: 'Failure to control or detect state of the main AC breaker or DC output contactor/relay.',
    actionNote: 'Suspected welded contactor or relay coil fault. Dispatch maintenance technician immediately.',
  },
  {
    code: 'ReaderFailure',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'WARNING',
    meaning: 'Failure with the RFID / NFC card reader module.',
    actionNote: 'Remote app/QR start still works; check RFID reader USB/RS232 cable and firmware.',
  },
  {
    code: 'ResetFailure',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'WARNING',
    meaning: 'Charge Point failed to execute a requested Soft or Hard Reset.',
    actionNote: 'Perform physical breaker cycle on-site if charger remains unresponsive.',
  },
  {
    code: 'WeakSignal',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Communication / EV',
    severity: 'WARNING',
    meaning: 'Wireless communication device (4G/LTE modem or Wi-Fi) reports weak cellular signal.',
    actionNote: 'Check external LTE antenna placement or switch to wired Ethernet backhaul.',
  },
  {
    code: 'OtherError',
    standard: 'OCPP 1.6J',
    category: 'Hardware / Electrical',
    severity: 'WARNING',
    meaning: 'Vendor-specific or unclassified error reported by the charger.',
    actionNote: 'Inspect vendorErrorCode and info fields in the StatusNotification payload for exact OEM fault.',
  },
  // OCPP 2.0.1 Common Stop Reasons & Hardware/Safety Events
  {
    code: 'EmergencyStop',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Transaction / Safety',
    severity: 'CRITICAL',
    meaning: 'Physical Emergency Stop (E-Stop) mushroom button was pressed on the charger cabinet.',
    actionNote: 'Ensure site safety first, then twist/release the physical E-Stop button to restore service.',
  },
  {
    code: 'PowerLoss',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Transaction / Safety',
    severity: 'CRITICAL',
    meaning: 'Complete loss of AC mains power or unexpected outage interrupted the charging session.',
    actionNote: 'Check station main breaker, NEA utility supply, and solar/BESS transfer switch.',
  },
  {
    code: 'DeAuthorized',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Transaction / Safety',
    severity: 'INFO',
    meaning: 'Charging session stopped because authorization was revoked or wallet/balance limit reached.',
    actionNote: 'Check customer account status, RFID tag validity, or prepaid balance.',
  },
  {
    code: 'EVDisconnected',
    standard: 'OCPP 1.6J / 2.0.1',
    category: 'Transaction / Safety',
    severity: 'INFO',
    meaning: 'Electric vehicle disconnected from the charging cable or terminated the session.',
    actionNote: 'Normal driver disconnect event; verify connector returned to Available state.',
  },
  {
    code: 'SOCLimitReached',
    standard: 'OCPP 2.0.1',
    category: 'Transaction / Safety',
    severity: 'INFO',
    meaning: 'Vehicle battery reached the configured State of Charge (SoC) target limit.',
    actionNote: 'Normal charging completion event.',
  },
  {
    code: 'InsulationFault',
    standard: 'OCPP 2.0.1',
    category: 'Hardware / Electrical',
    severity: 'CRITICAL',
    meaning: 'DC positive/negative to protective earth insulation resistance failed pre-charge check.',
    actionNote: 'Do not force restart; test cable and vehicle inlet insulation resistance.',
  },
  // OCPP-J RPC CALLERROR Codes (1.6J & 2.0.1)
  {
    code: 'FormatViolation',
    standard: 'OCPP-J RPC',
    category: 'Protocol / RPC',
    severity: 'WARNING',
    meaning: 'OCPP 2.0.1 payload for Action is syntactically incorrect or does not conform to JSON schema.',
    actionNote: 'Inspect raw JSON payload against OCPP 2.0.1 Edition 4 schema fields and types.',
  },
  {
    code: 'FormationViolation',
    standard: 'OCPP-J RPC',
    category: 'Protocol / RPC',
    severity: 'WARNING',
    meaning: 'OCPP 1.6J payload for Action is syntactically incorrect or violates PDU schema structure.',
    actionNote: 'Verify required fields and string lengths per OCPP 1.6J specification.',
  },
  {
    code: 'PropertyConstraintViolation',
    standard: 'OCPP-J RPC',
    category: 'Protocol / RPC',
    severity: 'WARNING',
    meaning: 'Payload is syntactically valid, but a field contains an invalid enum, range, or constraint value.',
    actionNote: 'Check enum casing (e.g., connector status, reason code) and numeric bounds.',
  },
  {
    code: 'OccurrenceConstraintViolation',
    standard: 'OCPP-J RPC',
    category: 'Protocol / RPC',
    severity: 'WARNING',
    meaning: 'Payload is syntactically valid, but one or more mandatory fields are missing or exceed occurrence limits.',
    actionNote: 'Verify required fields (e.g., transactionId, evseId, idToken) in the OCPP frame.',
  },
  {
    code: 'TypeConstraintViolation',
    standard: 'OCPP-J RPC',
    category: 'Protocol / RPC',
    severity: 'WARNING',
    meaning: 'Payload field has an incorrect JSON data type (e.g., string sent where integer is required).',
    actionNote: 'Inspect numeric vs string types in charger firmware configuration.',
  },
  {
    code: 'NotImplemented',
    standard: 'OCPP-J RPC',
    category: 'Protocol / RPC',
    severity: 'WARNING',
    meaning: 'Requested OCPP Action is not recognized or implemented by the receiver.',
    actionNote: 'Verify charger OCPP protocol version (1.6J vs 2.0.1) matches the dispatched action.',
  },
  {
    code: 'NotSupported',
    standard: 'OCPP-J RPC',
    category: 'Protocol / RPC',
    severity: 'INFO',
    meaning: 'Requested OCPP Action is recognized, but the feature profile is not supported by this charger.',
    actionNote: 'Check charger firmware feature profile support (e.g., SmartCharging, LocalAuthList).',
  },
  {
    code: 'ProtocolError',
    standard: 'OCPP-J RPC',
    category: 'Protocol / RPC',
    severity: 'WARNING',
    meaning: 'Payload for Action is incomplete or violates OCPP state-machine sequence.',
    actionNote: 'Ensure BootNotification succeeded before sending transactional frames.',
  },
  {
    code: 'SecurityError',
    standard: 'OCPP-J RPC',
    category: 'Protocol / RPC',
    severity: 'CRITICAL',
    meaning: 'Security error occurred while processing the message (authentication, certificate, or authorization failure).',
    actionNote: 'Check Basic Auth credentials, TLS profile, or SecurityEventNotification logs.',
  },
  {
    code: 'GenericError',
    standard: 'OCPP-J RPC',
    category: 'Protocol / RPC',
    severity: 'WARNING',
    meaning: 'Any other unclassified RPC error occurred on the Charge Point or CSMS.',
    actionNote: 'Inspect errorDescription and errorDetails inside the CALLERROR frame.',
  },
];

const FAULT_BY_CODE = OCPP_FAULT_REFERENCE.reduce<Record<string, OcppFaultReference>>((acc, item) => {
  acc[item.code.toLowerCase()] = item;
  return acc;
}, {});

export function lookupOcppFault(code: string | null | undefined): OcppFaultReference | null {
  if (!code) return null;
  const trimmed = code.trim();
  if (!trimmed) return null;
  const direct = FAULT_BY_CODE[trimmed.toLowerCase()];
  if (direct) return direct;
  // Partial / normalized match (e.g., "OVER_CURRENT" -> "OverCurrentFailure")
  const normalized = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
  const fuzzy = OCPP_FAULT_REFERENCE.find((r) => {
    const refNorm = r.code.toLowerCase().replace(/[^a-z0-9]/g, '');
    return refNorm === normalized || refNorm.includes(normalized) || normalized.includes(refNorm);
  });
  return fuzzy || null;
}

export interface DecodedOcppMessage {
  summary: string;
  faultCode: string | null;
  faultRef: OcppFaultReference | null;
  vendorDetail: string | null;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
}

export function decodeOcppFrameMessage(msg: {
  direction: string;
  messageType: string;
  action: string;
  status: string;
  payload: Record<string, unknown>;
  protocolVersion: string;
}): DecodedOcppMessage {
  const p = msg.payload || {};
  const isIncoming = msg.direction === 'INCOMING';
  const dirLabel = isIncoming ? 'Charger reported' : 'CSMS sent';

  // 1. CALLERROR frame
  if (msg.messageType === 'CALLERROR') {
    const errCode =
      (typeof p.errorCode === 'string' && p.errorCode) ||
      (msg.status && msg.status !== 'ACCEPTED' ? msg.status : 'GenericError');
    const errDesc = typeof p.errorDescription === 'string' ? p.errorDescription : null;
    const faultRef = lookupOcppFault(errCode);
    return {
      summary: faultRef
        ? `${errCode}: ${faultRef.meaning}`
        : `${dirLabel} RPC CALLERROR (${errCode})${errDesc ? ` — ${errDesc}` : ''}`,
      faultCode: errCode,
      faultRef,
      vendorDetail: errDesc,
      severity: faultRef?.severity || 'WARNING',
    };
  }

  // 2. StatusNotification (1.6J & 2.0.1)
  if (msg.action === 'StatusNotification') {
    const status = String(p.connectorStatus || p.status || 'Unknown');
    const errCode = typeof p.errorCode === 'string' ? p.errorCode : null;
    const info = typeof p.info === 'string' ? p.info : null;
    const vendorCode = typeof p.vendorErrorCode === 'string' ? p.vendorErrorCode : null;
    const conn = p.connectorId ?? p.evseId ?? '?';
    const hasFault = Boolean(errCode && errCode !== 'NoError') || status === 'Faulted';
    const faultRef = hasFault ? lookupOcppFault(errCode || (status === 'Faulted' ? 'InternalError' : null)) : null;

    const detailParts = [vendorCode ? `VendorCode: ${vendorCode}` : null, info].filter(Boolean);
    const vendorDetail = detailParts.length > 0 ? detailParts.join(' · ') : null;

    return {
      summary: hasFault
        ? `Connector #${conn} reported ${status} (${errCode || 'Faulted'}). ${faultRef?.meaning || 'Hardware fault detected on connector.'}`
        : `Connector #${conn} transitioned to ${status} state (operating normally).`,
      faultCode: hasFault ? errCode || 'Faulted' : null,
      faultRef,
      vendorDetail,
      severity: hasFault ? faultRef?.severity || 'CRITICAL' : 'INFO',
    };
  }

  // 3. NotifyEvent (2.0.1)
  if (msg.action === 'NotifyEvent') {
    const events = Array.isArray(p.eventData) ? (p.eventData as Array<Record<string, unknown>>) : [];
    const first = events[0] || {};
    const techCode = typeof first.techCode === 'string' ? first.techCode : null;
    const techInfo = typeof first.techInfo === 'string' ? first.techInfo : null;
    const actualValue = typeof first.actualValue === 'string' ? first.actualValue : null;
    const faultRef = lookupOcppFault(techCode || actualValue);
    return {
      summary: faultRef
        ? `OCPP 2.0.1 Event (${faultRef.code}): ${faultRef.meaning}`
        : `OCPP 2.0.1 NotifyEvent: ${techInfo || actualValue || techCode || 'Device telemetry/fault event reported.'}`,
      faultCode: techCode || (faultRef ? faultRef.code : null),
      faultRef,
      vendorDetail: techInfo || actualValue,
      severity: faultRef?.severity || (techCode ? 'WARNING' : 'INFO'),
    };
  }

  // 4. SecurityEventNotification (1.6J Security / 2.0.1)
  if (msg.action === 'SecurityEventNotification') {
    const type = typeof p.type === 'string' ? p.type : 'SecurityEvent';
    const techInfo = typeof p.techInfo === 'string' ? p.techInfo : null;
    const faultRef = lookupOcppFault('SecurityError');
    return {
      summary: `Security alert "${type}" raised by charger.${techInfo ? ` ${techInfo}` : ''}`,
      faultCode: type,
      faultRef,
      vendorDetail: techInfo,
      severity: 'CRITICAL',
    };
  }

  // 5. StopTransaction / TransactionEvent with abnormal reason
  if (msg.action === 'StopTransaction' || msg.action === 'TransactionEvent') {
    const txInfo = (p.transactionInfo as Record<string, unknown> | undefined) || {};
    const reason =
      (typeof p.reason === 'string' && p.reason) ||
      (typeof txInfo.stoppedReason === 'string' && txInfo.stoppedReason) ||
      null;
    const eventType = typeof p.eventType === 'string' ? p.eventType : null;
    const faultRef = reason ? lookupOcppFault(reason) : null;
    const isAbnormal = Boolean(
      reason && ['EmergencyStop', 'PowerLoss', 'HardReset', 'GroundFault', 'OverCurrentFailure', 'HighTemperature'].includes(reason)
    );
    return {
      summary:
        msg.action === 'StopTransaction'
          ? `Session stopped${reason ? ` (Reason: ${reason})` : ''}.${faultRef ? ` ${faultRef.meaning}` : ''}`
          : `OCPP 2.0.1 TransactionEvent (${eventType || 'Updated'})${reason ? ` · Reason: ${reason}` : ''}.${faultRef ? ` ${faultRef.meaning}` : ''}`,
      faultCode: isAbnormal ? reason : null,
      faultRef: isAbnormal ? faultRef : null,
      vendorDetail: reason ? `StoppedReason: ${reason}` : null,
      severity: isAbnormal ? faultRef?.severity || 'CRITICAL' : 'INFO',
    };
  }

  // 6. Standard operational OCPP actions
  const actionNotes: Record<string, string> = {
    BootNotification: isIncoming
      ? 'Charger booted and registered vendor, model, and firmware version with CSMS.'
      : 'CSMS responded with registration status, current UTC clock, and heartbeat interval.',
    Heartbeat: isIncoming
      ? 'Periodic keep-alive ping confirming WebSocket connectivity with CSMS.'
      : 'CSMS returned synchronized UTC currentTime to the charger.',
    Authorize: isIncoming
      ? 'Charger requested authorization for an RFID tag or driver token before starting power delivery.'
      : 'CSMS returned token authorization status (Accepted / Blocked / Invalid).',
    StartTransaction: isIncoming
      ? 'Charger initiated a new charging transaction and reported initial meterStart (Wh).'
      : 'CSMS assigned an integer transactionId and confirmed authorization.',
    MeterValues: isIncoming
      ? 'Live electrical telemetry sample (kW power, Wh energy, DC voltage, current, SoC).'
      : 'CSMS acknowledged receipt of energy and power meter telemetry.',
    RemoteStartTransaction: 'CSMS commanded the charger to start a charging session remotely.',
    RequestStartTransaction: 'CSMS commanded the OCPP 2.0.1 charger to initiate a remote charging session.',
    RemoteStopTransaction: 'CSMS commanded the charger to stop an active charging session.',
    RequestStopTransaction: 'CSMS commanded the OCPP 2.0.1 charger to stop an active charging session.',
    Reset: 'CSMS commanded the charger to perform a Soft/OnIdle or Hard/Immediate reboot.',
    UnlockConnector: 'CSMS commanded the charger to release the physical cable lock actuator.',
    ChangeAvailability: 'CSMS updated connector availability (Operative / Inoperative).',
    SetChargingProfile: 'CSMS applied a Dynamic Load Management (DLM) power/current limit schedule.',
    ClearChargingProfile: 'CSMS cleared active smart charging power limits on the charger.',
    TriggerMessage: 'CSMS requested the charger to immediately transmit a specific telemetry or status frame.',
    GetDiagnostics: 'CSMS requested the charger to upload diagnostic log archives.',
    GetLog: 'CSMS requested OCPP 2.0.1 diagnostics or security log upload.',
    UpdateFirmware: 'CSMS scheduled a firmware package download and installation.',
    GetConfiguration: 'CSMS queried charger configuration keys and values.',
    ChangeConfiguration: 'CSMS modified a charger configuration parameter.',
    GetVariables: 'CSMS queried OCPP 2.0.1 Device Model component variables.',
    SetVariables: 'CSMS updated OCPP 2.0.1 Device Model component variables.',
    GetBaseReport: 'CSMS requested a full OCPP 2.0.1 Device Model inventory report.',
  };

  return {
    summary:
      actionNotes[msg.action] ||
      `${dirLabel} ${msg.protocolVersion} ${msg.messageType} for action "${msg.action}" (status: ${msg.status}).`,
    faultCode: null,
    faultRef: null,
    vendorDetail: null,
    severity: 'INFO',
  };
}

/**
 * Formats a persisted or live OCPP record into canonical OCPP-J wire array syntax:
 * CALL       -> [2, "<messageId>", "<action>", {<payload>}]
 * CALLRESULT -> [3, "<messageId>", {<payload>}]
 * CALLERROR  -> [4, "<messageId>", "<errorCode>", "<errorDescription>", {<errorDetails>}]
 */
export function formatOcppWireFrame(msg: {
  messageType: string;
  messageId: string;
  action: string;
  status: string;
  payload: Record<string, unknown>;
}): string {
  const p = msg.payload || {};
  if (msg.messageType === 'CALLRESULT') {
    return JSON.stringify([3, msg.messageId || '0', p]);
  }
  if (msg.messageType === 'CALLERROR') {
    const errorCode =
      (typeof p.errorCode === 'string' && p.errorCode) || msg.status || 'GenericError';
    const errorDescription =
      typeof p.errorDescription === 'string' ? p.errorDescription : '';
    const errorDetails =
      p.errorDetails && typeof p.errorDetails === 'object' ? p.errorDetails : {};
    return JSON.stringify([4, msg.messageId || '0', errorCode, errorDescription, errorDetails]);
  }
  return JSON.stringify([2, msg.messageId || '0', msg.action, p]);
}
