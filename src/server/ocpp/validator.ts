import { z } from 'zod';
import type { OcppErrorCode, OcppVersion } from './types.ts';

/**
 * OCPP 2.0.1 Edition 4 (2025-12-03) Part 2 & OCPP 1.6J Normative Schema Validator
 *
 * Implements:
 * - RFC-3339 dateTime formatting & validation (<= 3 fractional seconds, Sec 2.1.4)
 * - identifierString charset validation (Sec 2.1.4)
 * - OCPP 2.0.1 Ed.4 & OCPP 1.6J request/response PDU schemas
 * - Normative OCPP RPC CALLERROR classification (FR.02, FR.03, Table 10)
 * - Privacy & security log redaction (C04.FR.04 KeyCode, A01.FR.08/09 BasicAuthPassword)
 * - Smart Charging K01 business rule validation (K01.FR.03, K01.FR.22, K01.FR.31/35/38/40/41/60)
 */

// ==================== Normative Primitive Datatypes ====================

// RFC-3339 dateTime with at most 3 fractional second digits (OCPP 2.0.1 Ed.4 Sec 2.1.4 / 3.1)
const OCPP_DATETIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

// OCPP 2.0.1 Ed.4 Sec 2.1.4 identifierString charset: a-z A-Z 0-9 * - _ = : + | @ .
const OCPP_IDENTIFIER_REGEX = /^[a-zA-Z0-9*\-_:=+|@.]+$/;

export function toOcppDateTime(date: Date = new Date()): string {
  // OCPP 2.0.1 Ed.4 Sec 2.1.4 recommends UTC ('Z') and omitting fractional seconds
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export const ocppDateTimeSchema = z
  .string()
  .regex(OCPP_DATETIME_REGEX, 'Must be valid RFC-3339 dateTime with at most 3 fractional second digits');

export const ocppIdentifierString = (maxLen: number) =>
  z
    .string()
    .min(1)
    .max(maxLen)
    .regex(OCPP_IDENTIFIER_REGEX, 'Contains characters outside OCPP identifierString charset');

// Decimal with at most 1 fractional digit (OCPP 2.0.1 ChargingSchedulePeriod.limit / minChargingRate)
const oneDecimalNumber = z.number().finite().refine((n) => {
  const scaled = Math.round(n * 10);
  return Math.abs(n * 10 - scaled) < 1e-6;
}, 'Decimal accepts at most 1 fractional digit');

// ==================== OCPP 2.0.1 Edition 4 Shared Types ====================

export const BootReasonEnum201 = z.enum([
  'ApplicationReset',
  'FirmwareUpdate',
  'LocalReset',
  'PowerUp',
  'RemoteReset',
  'ScheduledReset',
  'Triggered',
  'Unknown',
  'Watchdog',
]);

export const RegistrationStatusEnum201 = z.enum(['Accepted', 'Pending', 'Rejected']);

export const ConnectorStatusEnum201 = z.enum([
  'Available',
  'Occupied',
  'Reserved',
  'Unavailable',
  'Faulted',
]);

export const IdTokenEnum201 = z.enum([
  'Central',
  'eMAID',
  'ISO14443',
  'ISO15693',
  'KeyCode',
  'Local',
  'MacAddress',
  'NoAuthorization',
]);

export const AuthorizationStatusEnum201 = z.enum([
  'Accepted',
  'Blocked',
  'ConcurrentTx',
  'Expired',
  'Invalid',
  'NoCredit',
  'NotAllowedTypeEVSE',
  'NotAtThisLocation',
  'NotAtThisTime',
  'Unknown',
]);

export const TransactionEventEnum201 = z.enum(['Started', 'Updated', 'Ended']);

export const TriggerReasonEnum201 = z.enum([
  'Authorized',
  'CablePluggedIn',
  'ChargingRateChanged',
  'ChargingStateChanged',
  'Deauthorized',
  'EnergyLimitReached',
  'EVCommunicationLost',
  'EVConnectTimeout',
  'MeterValueClock',
  'MeterValuePeriodic',
  'TimeLimitReached',
  'Trigger',
  'UnlockCommand',
  'StopAuthorized',
  'EVDeparted',
  'EVDetected',
  'RemoteStop',
  'RemoteStart',
  'AbnormalCondition',
  'SignedDataReceived',
  'ResetCommand',
]);

export const ChargingStateEnum201 = z.enum([
  'Charging',
  'EVConnected',
  'SuspendedEV',
  'SuspendedEVSE',
  'Idle',
]);

export const ReasonEnum201 = z.enum([
  'DeAuthorized',
  'EmergencyStop',
  'EnergyLimitReached',
  'EVDisconnected',
  'GroundFault',
  'ImmediateReset',
  'Local',
  'LocalOutOfCredit',
  'MasterPass',
  'Other',
  'OvercurrentFault',
  'PowerLoss',
  'PowerQuality',
  'Reboot',
  'Remote',
  'SOCLimitReached',
  'StoppedByEV',
  'TimeLimitReached',
  'Timeout',
]);

export const MeasurandEnum = z.enum([
  'Current.Export',
  'Current.Import',
  'Current.Offered',
  'Energy.Active.Export.Register',
  'Energy.Active.Import.Register',
  'Energy.Reactive.Export.Register',
  'Energy.Reactive.Import.Register',
  'Energy.Active.Export.Interval',
  'Energy.Active.Import.Interval',
  'Energy.Active.Net',
  'Energy.Reactive.Export.Interval',
  'Energy.Reactive.Import.Interval',
  'Energy.Reactive.Net',
  'Energy.Apparent.Net',
  'Energy.Apparent.Import',
  'Energy.Apparent.Export',
  'Frequency',
  'Power.Active.Export',
  'Power.Active.Import',
  'Power.Factor',
  'Power.Offered',
  'Power.Reactive.Export',
  'Power.Reactive.Import',
  'SoC',
  'Voltage',
]);

export const ReadingContextEnum = z.enum([
  'Interruption.Begin',
  'Interruption.End',
  'Other',
  'Sample.Clock',
  'Sample.Periodic',
  'Transaction.Begin',
  'Transaction.End',
  'Trigger',
]);

export const LocationEnum = z.enum(['Body', 'Cable', 'EV', 'Inlet', 'Outlet']);

export const PhaseEnum = z.enum([
  'L1',
  'L2',
  'L3',
  'N',
  'L1-N',
  'L2-N',
  'L3-N',
  'L1-L2',
  'L2-L3',
  'L3-L1',
]);

export const ResetEnum201 = z.enum(['Immediate', 'OnIdle']);
export const OperationalStatusEnum201 = z.enum(['Inoperative', 'Operative']);
export const AttributeEnum201 = z.enum(['Actual', 'Target', 'MinSet', 'MaxSet']);
export const ChargingProfilePurposeEnum201 = z.enum([
  'ChargingStationExternalConstraints',
  'ChargingStationMaxProfile',
  'TxDefaultProfile',
  'TxProfile',
]);
export const ChargingProfileKindEnum201 = z.enum(['Absolute', 'Recurring', 'Relative']);
export const RecurrencyKindEnum = z.enum(['Daily', 'Weekly']);
export const ChargingRateUnitEnum = z.enum(['W', 'A']);

export const IdTokenType201 = z.object({
  idToken: ocppIdentifierString(36),
  type: IdTokenEnum201,
  additionalInfo: z
    .array(
      z.object({
        additionalIdToken: ocppIdentifierString(36),
        type: z.string().min(1).max(50),
      })
    )
    .min(1)
    .optional(),
});

export const EVSEType201 = z.object({
  id: z.number().int().positive(),
  connectorId: z.number().int().positive().optional(),
});

export const ComponentType201 = z.object({
  name: ocppIdentifierString(50),
  instance: ocppIdentifierString(50).optional(),
  evse: EVSEType201.optional(),
});

export const VariableType201 = z.object({
  name: ocppIdentifierString(50),
  instance: ocppIdentifierString(50).optional(),
});

export const UnitOfMeasureType201 = z.object({
  unit: z.string().min(1).max(20).optional(),
  multiplier: z.number().int().optional(),
});

export const SampledValueType201 = z.object({
  value: z.number().finite(),
  context: ReadingContextEnum.optional(),
  measurand: MeasurandEnum.optional(),
  phase: PhaseEnum.optional(),
  location: LocationEnum.optional(),
  signedMeterValue: z
    .object({
      signedMeterData: z.string().max(2500),
      signingMethod: z.string().max(50),
      encodingMethod: z.string().max(50),
      publicKey: z.string().max(2500),
    })
    .optional(),
  unitOfMeasure: UnitOfMeasureType201.optional(),
});

export const MeterValueType201 = z.object({
  timestamp: ocppDateTimeSchema,
  sampledValue: z.array(SampledValueType201).min(1),
});

export const ChargingSchedulePeriodType201 = z.object({
  startPeriod: z.number().int().min(0),
  limit: oneDecimalNumber,
  numberPhases: z.number().int().min(1).max(3).optional(),
  phaseToUse: z.number().int().min(1).max(3).optional(),
});

export const ChargingScheduleType201 = z.object({
  id: z.number().int(),
  startSchedule: ocppDateTimeSchema.optional(),
  duration: z.number().int().optional(),
  chargingRateUnit: ChargingRateUnitEnum,
  minChargingRate: oneDecimalNumber.optional(),
  chargingSchedulePeriod: z.array(ChargingSchedulePeriodType201).min(1).max(1024),
});

export const ChargingProfileType201 = z
  .object({
    id: z.number().int(),
    stackLevel: z.number().int().min(0),
    chargingProfilePurpose: ChargingProfilePurposeEnum201,
    chargingProfileKind: ChargingProfileKindEnum201,
    recurrencyKind: RecurrencyKindEnum.optional(),
    validFrom: ocppDateTimeSchema.optional(),
    validTo: ocppDateTimeSchema.optional(),
    transactionId: ocppIdentifierString(36).optional(),
    chargingSchedule: z.array(ChargingScheduleType201).min(1).max(3),
  })
  .superRefine((profile, ctx) => {
    // K01.FR.22: CSMS SHALL NOT set ChargingStationExternalConstraints
    if (profile.chargingProfilePurpose === 'ChargingStationExternalConstraints') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['chargingProfilePurpose'],
        message: 'K01.FR.22: CSMS SHALL NOT send ChargingStationExternalConstraints',
      });
    }
    // K01.FR.38: ChargingStationMaxProfile SHALL NOT have kind Relative
    if (
      profile.chargingProfilePurpose === 'ChargingStationMaxProfile' &&
      profile.chargingProfileKind === 'Relative'
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['chargingProfileKind'],
        message: 'K01.FR.38: ChargingStationMaxProfile SHALL NOT have chargingProfileKind Relative',
      });
    }
    // K01.FR.60: recurrencyKind MUST be set iff chargingProfileKind === 'Recurring'
    if (profile.chargingProfileKind === 'Recurring' && !profile.recurrencyKind) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['recurrencyKind'],
        message: 'K01.FR.60: recurrencyKind is required when chargingProfileKind is Recurring',
      });
    }
    if (profile.chargingProfileKind !== 'Recurring' && profile.recurrencyKind) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['recurrencyKind'],
        message: 'K01.FR.60: recurrencyKind MUST NOT be set unless chargingProfileKind is Recurring',
      });
    }
    // K01.FR.31, K01.FR.35, K01.FR.40, K01.FR.41
    for (let i = 0; i < profile.chargingSchedule.length; i++) {
      const sched = profile.chargingSchedule[i];
      if (profile.chargingProfileKind === 'Relative' && sched.startSchedule) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['chargingSchedule', i, 'startSchedule'],
          message: 'K01.FR.41: startSchedule MUST NOT be present when chargingProfileKind is Relative',
        });
      }
      if (
        (profile.chargingProfileKind === 'Absolute' || profile.chargingProfileKind === 'Recurring') &&
        !sched.startSchedule
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['chargingSchedule', i, 'startSchedule'],
          message: 'K01.FR.40: startSchedule is required for Absolute/Recurring profiles',
        });
      }
      if (sched.chargingSchedulePeriod[0]?.startPeriod !== 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['chargingSchedule', i, 'chargingSchedulePeriod', 0, 'startPeriod'],
          message: 'K01.FR.31: First chargingSchedulePeriod.startPeriod MUST be 0',
        });
      }
      for (let p = 1; p < sched.chargingSchedulePeriod.length; p++) {
        if (
          sched.chargingSchedulePeriod[p].startPeriod <=
          sched.chargingSchedulePeriod[p - 1].startPeriod
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['chargingSchedule', i, 'chargingSchedulePeriod', p, 'startPeriod'],
            message: 'K01.FR.35: chargingSchedulePeriod.startPeriod values MUST strictly increase',
          });
        }
      }
    }
  });

// ==================== OCPP 2.0.1 Edition 4 CS -> CSMS Request Schemas ====================

export const OCPP_201_CS_TO_CSMS_SCHEMAS: Record<string, z.ZodTypeAny> = {
  BootNotification: z.object({
    reason: BootReasonEnum201,
    chargingStation: z.object({
      model: z.string().min(1).max(20),
      vendorName: z.string().min(1).max(50),
      serialNumber: z.string().max(25).optional(),
      firmwareVersion: z.string().max(50).optional(),
      modem: z
        .object({
          iccid: ocppIdentifierString(20).optional(),
          imsi: ocppIdentifierString(20).optional(),
        })
        .optional(),
    }),
  }),

  Heartbeat: z.object({}).strict(),

  StatusNotification: z.object({
    timestamp: ocppDateTimeSchema,
    connectorStatus: ConnectorStatusEnum201,
    evseId: z.number().int().min(0),
    connectorId: z.number().int().min(0),
  }),

  Authorize: z.object({
    idToken: IdTokenType201,
    certificate: z.string().max(5500).optional(),
    iso15118CertificateHashData: z
      .array(
        z.object({
          hashAlgorithm: z.enum(['SHA256', 'SHA384', 'SHA512']),
          issuerNameHash: ocppIdentifierString(128),
          issuerKeyHash: z.string().max(128),
          serialNumber: ocppIdentifierString(40),
          responderURL: z.string().max(512),
        })
      )
      .max(4)
      .optional(),
  }),

  TransactionEvent: z.object({
    eventType: TransactionEventEnum201,
    timestamp: ocppDateTimeSchema,
    triggerReason: TriggerReasonEnum201,
    seqNo: z.number().int().min(0),
    offline: z.boolean().optional(),
    numberOfPhasesUsed: z.number().int().min(0).max(3).optional(),
    cableMaxCurrent: z.number().int().min(0).optional(),
    reservationId: z.number().int().optional(),
    transactionInfo: z.object({
      transactionId: ocppIdentifierString(36),
      chargingState: ChargingStateEnum201.optional(),
      timeSpentCharging: z.number().int().min(0).optional(),
      stoppedReason: ReasonEnum201.optional(),
      remoteStartId: z.number().int().optional(),
    }),
    idToken: IdTokenType201.optional(),
    evse: EVSEType201.optional(),
    meterValue: z.array(MeterValueType201).min(1).optional(),
  }),

  MeterValues: z.object({
    evseId: z.number().int().min(0),
    meterValue: z.array(MeterValueType201).min(1),
  }),

  NotifyEvent: z.object({
    generatedAt: ocppDateTimeSchema,
    tbc: z.boolean().optional(),
    seqNo: z.number().int().min(0),
    eventData: z
      .array(
        z.object({
          eventId: z.number().int(),
          timestamp: ocppDateTimeSchema,
          trigger: z.enum(['Alerting', 'Delta', 'Periodic']),
          cause: z.number().int().optional(),
          actualValue: z.string().max(2500),
          techCode: z.string().max(50).optional(),
          techInfo: z.string().max(500).optional(),
          cleared: z.boolean().optional(),
          transactionId: ocppIdentifierString(36).optional(),
          component: ComponentType201,
          variableMonitoringId: z.number().int().optional(),
          eventNotificationType: z.enum([
            'HardWiredNotification',
            'HardWiredMonitor',
            'PreconfiguredMonitor',
            'CustomMonitor',
          ]),
          variable: VariableType201,
        })
      )
      .min(1),
  }),

  SecurityEventNotification: z.object({
    type: z.string().min(1).max(50),
    timestamp: ocppDateTimeSchema,
    techInfo: z.string().max(255).optional(),
  }),

  FirmwareStatusNotification: z.object({
    status: z.enum([
      'Downloaded',
      'DownloadFailed',
      'Downloading',
      'DownloadScheduled',
      'DownloadPaused',
      'Idle',
      'InstallationFailed',
      'Installing',
      'Installed',
      'InstallRebooting',
      'InstallScheduled',
      'InstallVerificationFailed',
      'InvalidSignature',
      'SignatureVerified',
    ]),
    requestId: z.number().int().optional(),
  }),

  LogStatusNotification: z.object({
    status: z.enum([
      'BadMessage',
      'Idle',
      'NotSupportedOperation',
      'PermissionDenied',
      'Uploaded',
      'UploadFailure',
      'Uploading',
      'AcceptedCanceled',
    ]),
    requestId: z.number().int().optional(),
  }),

  NotifyReport: z.object({
    requestId: z.number().int(),
    generatedAt: ocppDateTimeSchema,
    tbc: z.boolean().optional(),
    seqNo: z.number().int().min(0),
    reportData: z
      .array(
        z.object({
          component: ComponentType201,
          variable: VariableType201,
          variableAttribute: z
            .array(
              z.object({
                type: AttributeEnum201.optional(),
                value: z.string().max(2500).optional(),
                mutability: z.enum(['ReadOnly', 'WriteOnly', 'ReadWrite']).optional(),
                persistent: z.boolean().optional(),
                constant: z.boolean().optional(),
              })
            )
            .min(1)
            .max(4),
          variableCharacteristics: z
            .object({
              unit: z.string().max(16).optional(),
              dataType: z.enum([
                'string',
                'decimal',
                'integer',
                'dateTime',
                'boolean',
                'OptionList',
                'SequenceList',
                'MemberList',
              ]),
              minLimit: z.number().optional(),
              maxLimit: z.number().optional(),
              valuesList: z.string().max(1000).optional(),
              supportsMonitoring: z.boolean(),
            })
            .optional(),
        })
      )
      .min(1)
      .optional(),
  }),

  NotifyChargingLimit: z.object({
    evseId: z.number().int().min(0).optional(),
    chargingLimit: z.object({
      chargingLimitSource: z.enum(['EMS', 'Other', 'SO', 'CSO']),
      isGridCritical: z.boolean().optional(),
    }),
    chargingSchedule: z.array(ChargingScheduleType201).min(1).optional(),
  }),

  ClearedChargingLimit: z.object({
    chargingLimitSource: z.enum(['EMS', 'Other', 'SO', 'CSO']),
    evseId: z.number().int().min(0).optional(),
  }),

  DataTransfer: z.object({
    vendorId: z.string().min(1).max(255),
    messageId: z.string().max(50).optional(),
    data: z.unknown().optional(),
  }),
};

// ==================== OCPP 2.0.1 Edition 4 CSMS -> CS Outbound Schemas ====================

export const OCPP_201_CSMS_TO_CS_SCHEMAS: Record<string, z.ZodTypeAny> = {
  RequestStartTransaction: z
    .object({
      evseId: z.number().int().positive().optional(),
      remoteStartId: z.number().int(),
      idToken: IdTokenType201,
      groupIdToken: IdTokenType201.optional(),
      chargingProfile: ChargingProfileType201.optional(),
    })
    .superRefine((req, ctx) => {
      // F01.FR.09 & F01.FR.11
      if (req.chargingProfile) {
        if (req.chargingProfile.chargingProfilePurpose !== 'TxProfile') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['chargingProfile', 'chargingProfilePurpose'],
            message: 'F01.FR.09: chargingProfile in RequestStartTransaction MUST have purpose TxProfile',
          });
        }
        if (req.chargingProfile.transactionId !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['chargingProfile', 'transactionId'],
            message: 'F01.FR.11: chargingProfile.transactionId MUST NOT be set in RequestStartTransaction',
          });
        }
      }
    }),

  RequestStopTransaction: z.object({
    transactionId: ocppIdentifierString(36),
  }),

  Reset: z.object({
    type: ResetEnum201,
    evseId: z.number().int().positive().optional(),
  }),

  UnlockConnector: z.object({
    evseId: z.number().int().positive(),
    connectorId: z.number().int().positive(),
  }),

  ChangeAvailability: z.object({
    operationalStatus: OperationalStatusEnum201,
    evse: EVSEType201.optional(),
  }),

  GetVariables: z.object({
    getVariableData: z
      .array(
        z.object({
          attributeType: AttributeEnum201.optional(),
          component: ComponentType201,
          variable: VariableType201,
        })
      )
      .min(1),
  }),

  SetVariables: z
    .object({
      setVariableData: z
        .array(
          z.object({
            attributeType: AttributeEnum201.optional(),
            attributeValue: z.string().max(1000),
            component: ComponentType201,
            variable: VariableType201,
          })
        )
        .min(1),
    })
    .superRefine((req, ctx) => {
      // B05.FR.13: CSMS SHALL NOT send duplicate component+variable+attributeType
      const seen = new Set<string>();
      for (let i = 0; i < req.setVariableData.length; i++) {
        const d = req.setVariableData[i];
        const key = `${d.component.name}|${d.component.instance || ''}|${d.component.evse?.id || ''}|${d.component.evse?.connectorId || ''}|${d.variable.name}|${d.variable.instance || ''}|${d.attributeType || 'Actual'}`;
        if (seen.has(key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['setVariableData', i],
            message: 'B05.FR.13: Duplicate component+variable+attributeType in SetVariablesRequest',
          });
        }
        seen.add(key);
      }
    }),

  GetBaseReport: z.object({
    requestId: z.number().int(),
    reportBase: z.enum(['ConfigurationInventory', 'FullInventory', 'SummaryInventory']),
  }),

  SetChargingProfile: z
    .object({
      evseId: z.number().int().min(0),
      chargingProfile: ChargingProfileType201,
    })
    .superRefine((req, ctx) => {
      // K01.FR.03: TxProfile in SetChargingProfileRequest REQUIRES transactionId
      if (
        req.chargingProfile.chargingProfilePurpose === 'TxProfile' &&
        !req.chargingProfile.transactionId
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['chargingProfile', 'transactionId'],
          message: 'K01.FR.03: transactionId is required when chargingProfilePurpose is TxProfile',
        });
      }
      // K01.FR.39: ChargingStationMaxProfile requires evseId === 0
      if (
        req.chargingProfile.chargingProfilePurpose === 'ChargingStationMaxProfile' &&
        req.evseId !== 0
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['evseId'],
          message: 'K01.FR.39: evseId MUST be 0 for ChargingStationMaxProfile',
        });
      }
    }),

  ClearChargingProfile: z.object({
    chargingProfileId: z.number().int().optional(),
    chargingProfileCriteria: z
      .object({
        evseId: z.number().int().min(0).optional(),
        chargingProfilePurpose: ChargingProfilePurposeEnum201.optional(),
        stackLevel: z.number().int().min(0).optional(),
      })
      .optional(),
  }),

  TriggerMessage: z
    .object({
      requestedMessage: z.enum([
        'BootNotification',
        'LogStatusNotification',
        'FirmwareStatusNotification',
        'Heartbeat',
        'MeterValues',
        'SignChargingStationCertificate',
        'SignV2GCertificate',
        'StatusNotification',
        'TransactionEvent',
        'SignCombinedCertificate',
        'PublishFirmwareStatusNotification',
      ]),
      evse: EVSEType201.optional(),
    })
    .superRefine((req, ctx) => {
      // F06.FR.13: For StatusNotification, CSMS SHALL include evse.connectorId
      if (req.requestedMessage === 'StatusNotification' && !req.evse?.connectorId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['evse', 'connectorId'],
          message: 'F06.FR.13: evse.connectorId is required when triggering StatusNotification',
        });
      }
    }),

  ClearCache: z.object({}).strict(),

  UpdateFirmware: z.object({
    retries: z.number().int().min(0).optional(),
    retryInterval: z.number().int().min(0).optional(),
    requestId: z.number().int(),
    firmware: z.object({
      location: z.string().min(1).max(512),
      retrieveDateTime: ocppDateTimeSchema,
      installDateTime: ocppDateTimeSchema.optional(),
      signingCertificate: z.string().max(5500).optional(),
      signature: z.string().max(800).optional(),
    }),
  }),

  GetLog: z.object({
    logType: z.enum(['DiagnosticsLog', 'SecurityLog']),
    requestId: z.number().int(),
    retries: z.number().int().min(0).optional(),
    retryInterval: z.number().int().min(0).optional(),
    log: z.object({
      remoteLocation: z.string().min(1).max(512),
      oldestTimestamp: ocppDateTimeSchema.optional(),
      latestTimestamp: ocppDateTimeSchema.optional(),
    }),
  }),

  DataTransfer: z.object({
    vendorId: z.string().min(1).max(255),
    messageId: z.string().max(50).optional(),
    data: z.unknown().optional(),
  }),
};

// ==================== OCPP 1.6J Schemas (JSON over WebSockets) ====================

export const ChargePointErrorCode16 = z.enum([
  'ConnectorLockFailure',
  'EVCommunicationError',
  'GroundFailure',
  'HighTemperature',
  'InternalError',
  'LocalListConflict',
  'NoError',
  'OtherError',
  'OverCurrentFailure',
  'PowerMeterFailure',
  'PowerSwitchFailure',
  'ReaderFailure',
  'ResetFailure',
  'UnderVoltage',
  'OverVoltage',
  'WeakSignal',
]);

export const ChargePointStatus16 = z.enum([
  'Available',
  'Preparing',
  'Charging',
  'SuspendedEVSE',
  'SuspendedEV',
  'Finishing',
  'Reserved',
  'Unavailable',
  'Faulted',
]);

export const StopReason16 = z.enum([
  'EmergencyStop',
  'EVDisconnected',
  'HardReset',
  'Local',
  'Other',
  'PowerLoss',
  'Reboot',
  'Remote',
  'SoftReset',
  'UnlockCommand',
  'DeAuthorized',
]);

export const SampledValue16Schema = z.object({
  value: z.string().min(1), // MUST be string in OCPP 1.6J!
  context: ReadingContextEnum.optional(),
  format: z.enum(['Raw', 'SignedData']).optional(),
  measurand: z.string().optional(),
  phase: PhaseEnum.optional(),
  location: LocationEnum.optional(),
  unit: z
    .enum([
      'Wh',
      'kWh',
      'varh',
      'kvarh',
      'W',
      'kW',
      'VA',
      'kVA',
      'var',
      'kvar',
      'A',
      'V',
      'K',
      'Celcius',
      'Celsius',
      'Fahrenheit',
      'Percent',
    ])
    .optional(),
});

export const MeterValue16Schema = z.object({
  timestamp: ocppDateTimeSchema,
  sampledValue: z.array(SampledValue16Schema).min(1),
});

export const OCPP_16J_CP_TO_CSMS_SCHEMAS: Record<string, z.ZodTypeAny> = {
  BootNotification: z.object({
    chargePointVendor: z.string().min(1).max(20),
    chargePointModel: z.string().min(1).max(20),
    chargePointSerialNumber: z.string().max(25).optional(),
    chargeBoxSerialNumber: z.string().max(25).optional(),
    firmwareVersion: z.string().max(50).optional(),
    iccid: z.string().max(20).optional(),
    imsi: z.string().max(20).optional(),
    meterType: z.string().max(25).optional(),
    meterSerialNumber: z.string().max(25).optional(),
  }),

  Heartbeat: z.object({}).strict(),

  StatusNotification: z.object({
    connectorId: z.number().int().min(0),
    errorCode: ChargePointErrorCode16,
    info: z.string().max(50).optional(),
    status: ChargePointStatus16,
    timestamp: ocppDateTimeSchema.optional(),
    vendorId: z.string().max(255).optional(),
    vendorErrorCode: z.string().max(50).optional(),
  }),

  Authorize: z.object({
    idTag: z.string().min(1).max(20),
  }),

  StartTransaction: z.object({
    connectorId: z.number().int().positive(),
    idTag: z.string().min(1).max(20),
    meterStart: z.number().int(),
    reservationId: z.number().int().optional(),
    timestamp: ocppDateTimeSchema,
  }),

  StopTransaction: z.object({
    idTag: z.string().max(20).optional(),
    meterStop: z.number().int(),
    timestamp: ocppDateTimeSchema,
    transactionId: z.number().int(),
    reason: StopReason16.optional(),
    transactionData: z.array(MeterValue16Schema).optional(),
  }),

  MeterValues: z.object({
    connectorId: z.number().int().min(0),
    transactionId: z.number().int().optional(),
    meterValue: z.array(MeterValue16Schema).min(1),
  }),

  FirmwareStatusNotification: z.object({
    status: z.enum([
      'Downloaded',
      'DownloadFailed',
      'Downloading',
      'Idle',
      'InstallationFailed',
      'Installing',
      'Installed',
    ]),
  }),

  DiagnosticsStatusNotification: z.object({
    status: z.enum(['Idle', 'Uploaded', 'UploadFailed', 'Uploading']),
  }),

  DataTransfer: z.object({
    vendorId: z.string().min(1).max(255),
    messageId: z.string().max(50).optional(),
    data: z.string().optional(),
  }),
};

export const ChargingProfile16Schema = z.object({
  chargingProfileId: z.number().int(),
  transactionId: z.number().int().optional(),
  stackLevel: z.number().int().min(0),
  chargingProfilePurpose: z.enum(['ChargePointMaxProfile', 'TxDefaultProfile', 'TxProfile']),
  chargingProfileKind: z.enum(['Absolute', 'Recurring', 'Relative']),
  recurrencyKind: RecurrencyKindEnum.optional(),
  validFrom: ocppDateTimeSchema.optional(),
  validTo: ocppDateTimeSchema.optional(),
  chargingSchedule: z.object({
    duration: z.number().int().optional(),
    startSchedule: ocppDateTimeSchema.optional(),
    chargingRateUnit: ChargingRateUnitEnum,
    chargingSchedulePeriod: z
      .array(
        z.object({
          startPeriod: z.number().int().min(0),
          limit: oneDecimalNumber,
          numberPhases: z.number().int().min(1).max(3).optional(),
        })
      )
      .min(1),
    minChargingRate: oneDecimalNumber.optional(),
  }),
});

export const OCPP_16J_CSMS_TO_CP_SCHEMAS: Record<string, z.ZodTypeAny> = {
  RemoteStartTransaction: z.object({
    connectorId: z.number().int().positive().optional(),
    idTag: z.string().min(1).max(20),
    chargingProfile: ChargingProfile16Schema.optional(),
  }),

  RemoteStopTransaction: z.object({
    transactionId: z.number().int(),
  }),

  Reset: z.object({
    type: z.enum(['Hard', 'Soft']),
  }),

  UnlockConnector: z.object({
    connectorId: z.number().int().positive(),
  }),

  ChangeAvailability: z.object({
    connectorId: z.number().int().min(0),
    type: z.enum(['Inoperative', 'Operative']),
  }),

  GetConfiguration: z.object({
    key: z.array(z.string().max(50)).optional(),
  }),

  ChangeConfiguration: z.object({
    key: z.string().min(1).max(50),
    value: z.string().max(500),
  }),

  SetChargingProfile: z.object({
    connectorId: z.number().int().min(0),
    csChargingProfiles: ChargingProfile16Schema,
  }),

  ClearChargingProfile: z.object({
    id: z.number().int().optional(),
    connectorId: z.number().int().min(0).optional(),
    chargingProfilePurpose: z
      .enum(['ChargePointMaxProfile', 'TxDefaultProfile', 'TxProfile'])
      .optional(),
    stackLevel: z.number().int().min(0).optional(),
  }),

  ClearCache: z.object({}).strict(),

  TriggerMessage: z.object({
    requestedMessage: z.enum([
      'BootNotification',
      'DiagnosticsStatusNotification',
      'FirmwareStatusNotification',
      'Heartbeat',
      'MeterValues',
      'StatusNotification',
    ]),
    connectorId: z.number().int().positive().optional(),
  }),

  UpdateFirmware: z.object({
    location: z.string().min(1),
    retries: z.number().int().min(0).optional(),
    retrieveDate: ocppDateTimeSchema,
    retryInterval: z.number().int().min(0).optional(),
  }),

  GetDiagnostics: z.object({
    location: z.string().min(1),
    retries: z.number().int().min(0).optional(),
    retryInterval: z.number().int().min(0).optional(),
    startTime: ocppDateTimeSchema.optional(),
    stopTime: ocppDateTimeSchema.optional(),
  }),

  DataTransfer: z.object({
    vendorId: z.string().min(1).max(255),
    messageId: z.string().max(50).optional(),
    data: z.string().optional(),
  }),
};

// ==================== Validation Engine & CALLERROR Classifier ====================

export interface OcppValidationResult {
  valid: boolean;
  errorCode?: OcppErrorCode;
  errorDescription?: string;
  errorDetails?: Record<string, unknown>;
}

function classifyZodError(err: z.ZodError): {
  errorCode: OcppErrorCode;
  errorDescription: string;
  errorDetails: Record<string, unknown>;
} {
  const first = err.issues[0];
  let errorCode: OcppErrorCode = 'FormationViolation';

  if (first) {
    if (first.code === 'invalid_type') {
      const msg = first.message.toLowerCase();
      if (msg.includes('received undefined') || msg.includes('required')) {
        errorCode = 'OccurrenceConstraintViolation';
      } else {
        errorCode = 'TypeConstraintViolation';
      }
    } else if (first.code === 'too_small' || first.code === 'too_big') {
      errorCode = 'PropertyConstraintViolation';
    } else if (first.code === 'unrecognized_keys') {
      errorCode = 'FormationViolation';
    } else if (first.code === 'custom') {
      errorCode = 'PropertyConstraintViolation';
    } else {
      errorCode = 'PropertyConstraintViolation';
    }
  }

  const path = first?.path?.length ? first.path.join('.') : 'payload';
  return {
    errorCode,
    errorDescription: `Invalid OCPP field '${path}': ${first?.message || 'Schema validation failed'}`,
    errorDetails: {
      issues: err.issues.slice(0, 5).map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      })),
    },
  };
}

export function validateIncomingOcppCall(
  version: OcppVersion,
  action: string,
  payload: unknown
): OcppValidationResult {
  const registry = version === '2.0.1' ? OCPP_201_CS_TO_CSMS_SCHEMAS : OCPP_16J_CP_TO_CSMS_SCHEMAS;
  const schema = registry[action];
  if (!schema) {
    return {
      valid: false,
      errorCode: 'NotImplemented',
      errorDescription: `Action '${action}' is not implemented for OCPP ${version}`,
      errorDetails: { version, action },
    };
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    const classified = classifyZodError(parsed.error);
    return {
      valid: false,
      ...classified,
    };
  }

  return { valid: true };
}

export function validateOutboundOcppCall(
  version: OcppVersion,
  action: string,
  payload: unknown
): OcppValidationResult {
  const registry = version === '2.0.1' ? OCPP_201_CSMS_TO_CS_SCHEMAS : OCPP_16J_CSMS_TO_CP_SCHEMAS;
  const schema = registry[action];
  if (!schema) {
    return {
      valid: false,
      errorCode: 'NotImplemented',
      errorDescription: `Outbound action '${action}' is not supported for OCPP ${version}`,
      errorDetails: { version, action },
    };
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    const classified = classifyZodError(parsed.error);
    return {
      valid: false,
      ...classified,
    };
  }

  return { valid: true };
}

/**
 * Validates OCPP 2.0.1 C01.FR.10/11 language1 & language2 rules on AuthorizeResponse / IdTokenInfo
 */
export function normalizeIdTokenLanguages(language1?: string, language2?: string): {
  language1?: string;
  language2?: string;
} {
  if (!language1) return {};
  if (language2 && language2.toLowerCase() !== language1.toLowerCase()) {
    return { language1, language2 };
  }
  return { language1 };
}

/**
 * OCPP 2.0.1 Edition 4 Privacy & Security Log Redaction:
 * - C04.FR.04: CSMS SHALL NOT log idToken when idToken.type === 'KeyCode'
 * - A01.FR.08/09: CSMS SHALL NOT log BasicAuthPassword in SetVariables/GetVariables
 */
export function sanitizeOcppPayloadForLogging(
  payload: Record<string, unknown>
): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;

  const redactTokenObj = (obj: unknown): void => {
    if (!obj || typeof obj !== 'object') return;
    const rec = obj as Record<string, unknown>;
    if (rec.type === 'KeyCode' && typeof rec.idToken === 'string') {
      rec.idToken = '[REDACTED-KEYCODE]';
    }
  };

  redactTokenObj(clone.idToken);
  redactTokenObj(clone.groupIdToken);

  if (Array.isArray(clone.setVariableData)) {
    for (const item of clone.setVariableData) {
      if (item && typeof item === 'object') {
        const entry = item as Record<string, unknown>;
        const variable = entry.variable as Record<string, unknown> | undefined;
        if (variable?.name === 'BasicAuthPassword' && typeof entry.attributeValue === 'string') {
          entry.attributeValue = '[REDACTED-SECRET]';
        }
      }
    }
  }

  if (Array.isArray(clone.getVariableResult)) {
    for (const item of clone.getVariableResult) {
      if (item && typeof item === 'object') {
        const entry = item as Record<string, unknown>;
        const variable = entry.variable as Record<string, unknown> | undefined;
        if (variable?.name === 'BasicAuthPassword' && typeof entry.attributeValue === 'string') {
          entry.attributeValue = '[REDACTED-SECRET]';
        }
      }
    }
  }

  return clone;
}

/**
 * Normalizes a sampledValue entry from either OCPP 1.6J (string value + flat unit)
 * or OCPP 2.0.1 (numeric value + unitOfMeasure { unit, multiplier }) to base CSMS units:
 * - Energy.Active.Import.Register -> Wh
 * - Power.Active.Import           -> kW
 * - Voltage                       -> V
 * - Current.Import                -> A
 * - SoC                           -> Percent (0..100)
 */
export function extractNormalizedSampleValue(
  sampled: Array<Record<string, unknown>>,
  measurand: string
): number | null {
  const found = sampled.find((s) => {
    // OCPP 1.6J & 2.0.1 default measurand when omitted is Energy.Active.Import.Register
    const m = typeof s.measurand === 'string' ? s.measurand : 'Energy.Active.Import.Register';
    return m === measurand;
  });
  if (!found) return null;

  const raw = Number(found.value);
  if (!Number.isFinite(raw)) return null;

  // Resolve unit and 10^multiplier across both 2.0.1 (unitOfMeasure) and 1.6J (flat unit)
  const uom = found.unitOfMeasure as { unit?: string; multiplier?: number } | undefined;
  const unit = (uom?.unit || (typeof found.unit === 'string' ? found.unit : '')).trim();
  const multiplier = typeof uom?.multiplier === 'number' ? uom.multiplier : 0;
  const scaled = raw * Math.pow(10, multiplier);

  if (measurand === 'Energy.Active.Import.Register') {
    if (unit === 'kWh') return scaled * 1000;
    return scaled; // default unit is Wh
  }
  if (measurand === 'Power.Active.Import') {
    if (unit === 'kW') return scaled;
    if (unit === 'W' || unit === '') return scaled / 1000; // OCPP default for Power.Active.Import is W
    return scaled;
  }
  return scaled;
}
