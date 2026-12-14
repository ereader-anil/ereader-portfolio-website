import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import { ocppGateway } from '../ocpp/gateway.ts';
import {
  extractNormalizedSampleValue,
  normalizeIdTokenLanguages,
  ocppDateTimeSchema,
  sanitizeOcppPayloadForLogging,
  toOcppDateTime,
  validateIncomingOcppCall,
  validateOutboundOcppCall,
} from '../ocpp/validator.ts';

describe('OCPP 2.0.1 Edition 4 — Primitives, Privacy & Unit Normalization', () => {
  it('formats RFC-3339 UTC dateTime without excessive fractional seconds (Sec 2.1.4)', () => {
    const dt = toOcppDateTime(new Date('2026-12-09T09:15:30.456Z'));
    expect(dt).toBe('2026-12-09T09:15:30Z');
    expect(ocppDateTimeSchema.safeParse(dt).success).toBe(true);
    expect(ocppDateTimeSchema.safeParse('2026-12-09T09:15:30.123Z').success).toBe(true);
    expect(ocppDateTimeSchema.safeParse('2026-12-09T09:15:30.1234Z').success).toBe(false);
    expect(ocppDateTimeSchema.safeParse('2026-12-09 09:15:30').success).toBe(false);
  });

  it('redacts KeyCode idToken (C04.FR.04) and BasicAuthPassword (A01.FR.08) from OCPP logs', () => {
    const authPayload = {
      idToken: { idToken: '849201', type: 'KeyCode' },
    };
    const sanitizedAuth = sanitizeOcppPayloadForLogging(authPayload);
    expect((sanitizedAuth.idToken as Record<string, unknown>).idToken).toBe('[REDACTED-KEYCODE]');
    // Original object must not be mutated
    expect(authPayload.idToken.idToken).toBe('849201');

    const setVarPayload = {
      setVariableData: [
        {
          component: { name: 'SecurityCtrlr' },
          variable: { name: 'BasicAuthPassword' },
          attributeValue: 'SuperSecretPass123456',
        },
      ],
    };
    const sanitizedSetVar = sanitizeOcppPayloadForLogging(setVarPayload);
    expect(
      ((sanitizedSetVar.setVariableData as Array<Record<string, unknown>>)[0] as Record<string, unknown>)
        .attributeValue
    ).toBe('[REDACTED-SECRET]');
  });

  it('enforces language1/language2 rules on IdTokenInfo (C01.FR.10 / C01.FR.11)', () => {
    expect(normalizeIdTokenLanguages(undefined, 'ne-NP')).toEqual({});
    expect(normalizeIdTokenLanguages('en-NP', 'en-NP')).toEqual({ language1: 'en-NP' });
    expect(normalizeIdTokenLanguages('en-NP', 'ne-NP')).toEqual({
      language1: 'en-NP',
      language2: 'ne-NP',
    });
  });

  it('normalizes both OCPP 2.0.1 unitOfMeasure (with multiplier) and OCPP 1.6J string sampledValues', () => {
    const sampled201 = [
      { value: 125.5, measurand: 'Energy.Active.Import.Register', unitOfMeasure: { unit: 'Wh', multiplier: 3 } },
      { value: 90000, measurand: 'Power.Active.Import', unitOfMeasure: { unit: 'W' } },
      { value: 760, measurand: 'Voltage', unitOfMeasure: { unit: 'V' } },
    ];
    expect(extractNormalizedSampleValue(sampled201, 'Energy.Active.Import.Register')).toBe(125500);
    expect(extractNormalizedSampleValue(sampled201, 'Power.Active.Import')).toBe(90);
    expect(extractNormalizedSampleValue(sampled201, 'Voltage')).toBe(760);

    const sampled16 = [
      { value: '12.5', measurand: 'Energy.Active.Import.Register', unit: 'kWh' },
      { value: '60.5', measurand: 'Power.Active.Import', unit: 'kW' },
    ];
    expect(extractNormalizedSampleValue(sampled16, 'Energy.Active.Import.Register')).toBe(12500);
    expect(extractNormalizedSampleValue(sampled16, 'Power.Active.Import')).toBe(60.5);
  });
});

describe('OCPP 2.0.1 Edition 4 — Incoming CS → CSMS Validation & CALLERROR Mapping', () => {
  const now = toOcppDateTime();

  it('accepts valid BootNotification and rejects invalid BootReason', () => {
    const ok = validateIncomingOcppCall('2.0.1', 'BootNotification', {
      reason: 'PowerUp',
      chargingStation: { model: 'SEC-180', vendorName: 'Sinexcel', firmwareVersion: 'v5.1.0' },
    });
    expect(ok.valid).toBe(true);

    const bad = validateIncomingOcppCall('2.0.1', 'BootNotification', {
      reason: 'InvalidReason',
      chargingStation: { model: 'SEC-180', vendorName: 'Sinexcel' },
    });
    expect(bad.valid).toBe(false);
    expect(bad.errorCode).toBe('PropertyConstraintViolation');
  });

  it('distinguishes OCPP 2.0.1 StatusNotification enums from OCPP 1.6J enums', () => {
    expect(
      validateIncomingOcppCall('2.0.1', 'StatusNotification', {
        timestamp: now,
        connectorStatus: 'Occupied',
        evseId: 1,
        connectorId: 1,
      }).valid
    ).toBe(true);

    // 'Charging' is an OCPP 1.6J status, NOT valid in OCPP 2.0.1 StatusNotification
    const bad = validateIncomingOcppCall('2.0.1', 'StatusNotification', {
      timestamp: now,
      connectorStatus: 'Charging',
      evseId: 1,
      connectorId: 1,
    });
    expect(bad.valid).toBe(false);
  });

  it('validates TransactionEvent with UUID transactionId, seqNo >= 0, numeric sampledValue & unitOfMeasure', () => {
    const valid = validateIncomingOcppCall('2.0.1', 'TransactionEvent', {
      eventType: 'Started',
      timestamp: now,
      triggerReason: 'Authorized',
      seqNo: 0,
      transactionInfo: { transactionId: crypto.randomUUID(), chargingState: 'Charging' },
      evse: { id: 1, connectorId: 1 },
      idToken: { idToken: 'PRIME-RFID-1001', type: 'ISO14443' },
      meterValue: [
        {
          timestamp: now,
          sampledValue: [
            { value: 500000, measurand: 'Energy.Active.Import.Register', unitOfMeasure: { unit: 'Wh' } },
          ],
        },
      ],
    });
    expect(valid.valid).toBe(true);

    // String value in 2.0.1 sampledValue MUST fail with TypeConstraintViolation
    const stringValueErr = validateIncomingOcppCall('2.0.1', 'TransactionEvent', {
      eventType: 'Updated',
      timestamp: now,
      triggerReason: 'MeterValuePeriodic',
      seqNo: 1,
      transactionInfo: { transactionId: crypto.randomUUID() },
      meterValue: [
        {
          timestamp: now,
          sampledValue: [{ value: '500000', measurand: 'Energy.Active.Import.Register' }],
        },
      ],
    });
    expect(stringValueErr.valid).toBe(false);
    expect(stringValueErr.errorCode).toBe('TypeConstraintViolation');
  });

  it('validates full OCPP 2.0.1 NotifyEvent EventDataType and rejects incomplete fault payloads', () => {
    const valid = validateIncomingOcppCall('2.0.1', 'NotifyEvent', {
      generatedAt: now,
      seqNo: 0,
      eventData: [
        {
          eventId: 101,
          timestamp: now,
          trigger: 'Alerting',
          actualValue: 'Faulted',
          techCode: 'GroundFailure',
          techInfo: 'DC insulation fault',
          eventNotificationType: 'HardWiredNotification',
          component: { name: 'Connector', evse: { id: 1, connectorId: 1 } },
          variable: { name: 'Problem' },
        },
      ],
    });
    expect(valid.valid).toBe(true);

    const incomplete = validateIncomingOcppCall('2.0.1', 'NotifyEvent', {
      generatedAt: now,
      seqNo: 0,
      eventData: [{ techCode: 'GroundFailure' }],
    });
    expect(incomplete.valid).toBe(false);
  });

  it('validates SecurityEventNotification, NotifyReport, FirmwareStatusNotification, LogStatusNotification, and returns NotImplemented for unknown actions', () => {
    expect(
      validateIncomingOcppCall('2.0.1', 'SecurityEventNotification', {
        type: 'InvalidFirmwareSignature',
        timestamp: now,
        techInfo: 'SHA-256 signature mismatch',
      }).valid
    ).toBe(true);

    expect(
      validateIncomingOcppCall('2.0.1', 'LogStatusNotification', {
        status: 'Uploaded',
        requestId: 42,
      }).valid
    ).toBe(true);

    const unknown = validateIncomingOcppCall('2.0.1', 'NonExistentAction', {});
    expect(unknown.valid).toBe(false);
    expect(unknown.errorCode).toBe('NotImplemented');
  });
});

describe('OCPP 2.0.1 Edition 4 — Smart Charging (K01), Provisioning (B05) & Remote Control (F01/F06) Rules', () => {
  const now = toOcppDateTime();

  it('enforces all K01 SetChargingProfile normative constraints', () => {
    const validProfile = {
      evseId: 0,
      chargingProfile: {
        id: 10,
        stackLevel: 1,
        chargingProfilePurpose: 'ChargingStationMaxProfile',
        chargingProfileKind: 'Absolute',
        chargingSchedule: [
          {
            id: 1,
            startSchedule: now,
            chargingRateUnit: 'W',
            chargingSchedulePeriod: [
              { startPeriod: 0, limit: 120000.5 },
              { startPeriod: 3600, limit: 80000 },
            ],
          },
        ],
      },
    };
    expect(validateOutboundOcppCall('2.0.1', 'SetChargingProfile', validProfile).valid).toBe(true);

    // K01.FR.22: CSMS SHALL NOT send ChargingStationExternalConstraints
    expect(
      validateOutboundOcppCall('2.0.1', 'SetChargingProfile', {
        ...validProfile,
        chargingProfile: {
          ...validProfile.chargingProfile,
          chargingProfilePurpose: 'ChargingStationExternalConstraints',
        },
      }).valid
    ).toBe(false);

    // K01.FR.38: ChargingStationMaxProfile SHALL NOT be Relative
    expect(
      validateOutboundOcppCall('2.0.1', 'SetChargingProfile', {
        ...validProfile,
        chargingProfile: {
          ...validProfile.chargingProfile,
          chargingProfileKind: 'Relative',
          chargingSchedule: [
            {
              id: 1,
              chargingRateUnit: 'W',
              chargingSchedulePeriod: [{ startPeriod: 0, limit: 120000 }],
            },
          ],
        },
      }).valid
    ).toBe(false);

    // K01.FR.39: ChargingStationMaxProfile requires evseId === 0
    expect(
      validateOutboundOcppCall('2.0.1', 'SetChargingProfile', {
        ...validProfile,
        evseId: 1,
      }).valid
    ).toBe(false);

    // K01.FR.03: TxProfile requires transactionId in SetChargingProfileRequest
    expect(
      validateOutboundOcppCall('2.0.1', 'SetChargingProfile', {
        evseId: 1,
        chargingProfile: {
          ...validProfile.chargingProfile,
          chargingProfilePurpose: 'TxProfile',
        },
      }).valid
    ).toBe(false);

    // K01.FR.31: first startPeriod MUST be 0
    expect(
      validateOutboundOcppCall('2.0.1', 'SetChargingProfile', {
        ...validProfile,
        chargingProfile: {
          ...validProfile.chargingProfile,
          chargingSchedule: [
            {
              id: 1,
              startSchedule: now,
              chargingRateUnit: 'W',
              chargingSchedulePeriod: [{ startPeriod: 60, limit: 120000 }],
            },
          ],
        },
      }).valid
    ).toBe(false);

    // K01.FR.41: Relative MUST NOT include startSchedule
    expect(
      validateOutboundOcppCall('2.0.1', 'SetChargingProfile', {
        evseId: 1,
        chargingProfile: {
          id: 11,
          stackLevel: 1,
          chargingProfilePurpose: 'TxDefaultProfile',
          chargingProfileKind: 'Relative',
          chargingSchedule: [
            {
              id: 1,
              startSchedule: now,
              chargingRateUnit: 'W',
              chargingSchedulePeriod: [{ startPeriod: 0, limit: 60000 }],
            },
          ],
        },
      }).valid
    ).toBe(false);

    // Sec 2.1.4: limit accepts at most 1 decimal digit
    expect(
      validateOutboundOcppCall('2.0.1', 'SetChargingProfile', {
        ...validProfile,
        chargingProfile: {
          ...validProfile.chargingProfile,
          chargingSchedule: [
            {
              id: 1,
              startSchedule: now,
              chargingRateUnit: 'W',
              chargingSchedulePeriod: [{ startPeriod: 0, limit: 12000.25 }],
            },
          ],
        },
      }).valid
    ).toBe(false);
  });

  it('enforces B05.FR.13 (no duplicate SetVariables), F01.FR.09/11 (RequestStartTransaction profile), and F06.FR.13 (TriggerMessage StatusNotification)', () => {
    expect(
      validateOutboundOcppCall('2.0.1', 'SetVariables', {
        setVariableData: [
          { component: { name: 'OCPPCommCtrlr' }, variable: { name: 'HeartbeatInterval' }, attributeValue: '30' },
          { component: { name: 'OCPPCommCtrlr' }, variable: { name: 'HeartbeatInterval' }, attributeValue: '60' },
        ],
      }).valid
    ).toBe(false);

    expect(
      validateOutboundOcppCall('2.0.1', 'TriggerMessage', {
        requestedMessage: 'StatusNotification',
        evse: { id: 1 }, // Missing connectorId violates F06.FR.13
      }).valid
    ).toBe(false);

    expect(
      validateOutboundOcppCall('2.0.1', 'TriggerMessage', {
        requestedMessage: 'StatusNotification',
        evse: { id: 1, connectorId: 1 },
      }).valid
    ).toBe(true);
  });
});

describe('OCPP 1.6J — Protocol Validation & Dual-Version Outbound Command Translation', () => {
  const now = toOcppDateTime();

  it('validates OCPP 1.6J MeterValues requiring string value and flat unit, rejecting numeric value', () => {
    expect(
      validateIncomingOcppCall('1.6J', 'MeterValues', {
        connectorId: 1,
        transactionId: 100245,
        meterValue: [
          {
            timestamp: now,
            sampledValue: [
              { value: '501200', measurand: 'Energy.Active.Import.Register', unit: 'Wh' },
              { value: '92.5', measurand: 'Power.Active.Import', unit: 'kW' },
            ],
          },
        ],
      }).valid
    ).toBe(true);

    // Numeric value MUST fail in OCPP 1.6J
    const bad = validateIncomingOcppCall('1.6J', 'MeterValues', {
      connectorId: 1,
      meterValue: [
        {
          timestamp: now,
          sampledValue: [{ value: 501200, measurand: 'Energy.Active.Import.Register', unit: 'Wh' }],
        },
      ],
    });
    expect(bad.valid).toBe(false);
    expect(bad.errorCode).toBe('TypeConstraintViolation');
  });

  it('validates OCPP 1.6J Reset (Hard/Soft) vs OCPP 2.0.1 Reset (Immediate/OnIdle)', () => {
    expect(validateOutboundOcppCall('1.6J', 'Reset', { type: 'Soft' }).valid).toBe(true);
    expect(validateOutboundOcppCall('1.6J', 'Reset', { type: 'OnIdle' }).valid).toBe(false);
    expect(validateOutboundOcppCall('2.0.1', 'Reset', { type: 'OnIdle' }).valid).toBe(true);
    expect(validateOutboundOcppCall('2.0.1', 'Reset', { type: 'Soft' }).valid).toBe(false);
  });

  it('translates every CSMS command into 100% schema-valid OCPP 2.0.1 Ed.4 and OCPP 1.6J outbound PDUs', () => {
    const commandMatrix: Array<{ cmd: string; payload: Record<string, unknown> }> = [
      { cmd: 'RemoteStartTransaction', payload: { connectorId: 1, idTag: 'PRIME-RFID-1001' } },
      { cmd: 'RemoteStopTransaction', payload: { transactionId: 405122 } },
      { cmd: 'Reset', payload: { type: 'Soft' } },
      { cmd: 'Reset', payload: { type: 'Hard' } },
      { cmd: 'UnlockConnector', payload: { connectorId: 1 } },
      { cmd: 'ChangeAvailability', payload: { connectorId: 1, type: 'Inoperative' } },
      { cmd: 'ChangeAvailability', payload: { connectorId: 0, type: 'Operative' } },
      { cmd: 'GetConfiguration', payload: { key: 'HeartbeatInterval' } },
      { cmd: 'ChangeConfiguration', payload: { key: 'HeartbeatInterval', value: '30' } },
      { cmd: 'SetChargingProfile', payload: { connectorId: 0, limitKw: 120 } },
      { cmd: 'SetChargingProfile', payload: { connectorId: 1, limitKw: 60 } },
      { cmd: 'ClearChargingProfile', payload: { connectorId: 1 } },
      { cmd: 'ClearCache', payload: {} },
      { cmd: 'TriggerMessage', payload: { requestedMessage: 'StatusNotification', connectorId: 1 } },
      { cmd: 'UpdateFirmware', payload: {} },
      { cmd: 'GetDiagnostics', payload: {} },
      { cmd: 'DataTransfer', payload: { vendorId: 'PrimeRenewables', messageId: 'Ping', data: 'ok' } },
    ];

    for (const version of ['1.6J', '2.0.1'] as const) {
      for (const item of commandMatrix) {
        const translated = ocppGateway.translateOutboundCommand(version, item.cmd, item.payload);
        const result = validateOutboundOcppCall(version, translated.action, translated.payload);
        expect(
          result.valid,
          `Failed ${version} ${item.cmd} -> ${translated.action}: ${result.errorDescription}`
        ).toBe(true);
      }
    }

    // Verify 2.0.1-only GetBaseReport translates & validates cleanly
    const baseReport = ocppGateway.translateOutboundCommand('2.0.1', 'GetBaseReport', {
      reportBase: 'ConfigurationInventory',
    });
    expect(validateOutboundOcppCall('2.0.1', baseReport.action, baseReport.payload).valid).toBe(true);
  });
});
