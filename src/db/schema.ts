import {
  pgTable,
  uuid,
  text,
  integer,
  numeric,
  boolean,
  timestamp,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';

// 1. Organizations (Core platform owner / CPO ownership boundary)
export const organizations = pgTable('organizations', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  type: text('type').notNull().default('CPO'), // PLATFORM_OWNER | CPO
  contactEmail: text('contact_email').notNull(),
  contactPhone: text('contact_phone').notNull(),
  address: text('address').notNull(),
  taxId: text('tax_id'),
  status: text('status').notNull().default('ACTIVE'), // ACTIVE | SUSPENDED
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// 2. Users & Strict Role-Based Access Control (RBAC)
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    uid: text('uid').notNull().unique(), // Firebase Auth UID or local auth UUID
    email: text('email').notNull().unique(),
    name: text('name').notNull(),
    passwordHash: text('password_hash'), // scrypt hash for local email/password users
    role: text('role').notNull().default('CUSTOMER'),
    // Primary Roles: PLATFORM_SUPER_ADMIN | CPO_ADMIN | STATION_MANAGER | OPERATIONS_OPERATOR | FINANCE_MANAGER
    // Legacy/Additional Roles: PLATFORM_SUPPORT_ADMIN | MAINTENANCE_TECHNICIAN | FLEET_MANAGER | CUSTOMER
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    assignedStationIds: jsonb('assigned_station_ids').$type<string[]>().default([]),
    customPermissions: jsonb('custom_permissions').$type<string[]>().default([]),
    approvalStatus: text('approval_status').notNull().default('APPROVED'), // PENDING_APPROVAL | APPROVED | REJECTED
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | PENDING_ACTIVATION | SUSPENDED
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    tokenVersion: integer('token_version').notNull().default(1),
    mfaEnabled: boolean('mfa_enabled').notNull().default(false),
    mfaSecretEnc: text('mfa_secret_enc'),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_users_org').on(table.organizationId)]
);

// 3. Charging Stations (Nepal Geo & Electrical Details)
export const stations = pgTable(
  'stations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    stationCode: text('station_code').notNull().unique(),
    name: text('name').notNull(),
    province: text('province').notNull(),
    district: text('district').notNull(),
    municipality: text('municipality').notNull(),
    address: text('address').notNull(),
    latitude: numeric('latitude', { precision: 10, scale: 6 }).notNull(),
    longitude: numeric('longitude', { precision: 10, scale: 6 }).notNull(),
    installedCapacityKw: numeric('installed_capacity_kw', { precision: 10, scale: 2 }).notNull(),
    transformerRatingKva: numeric('transformer_rating_kva', { precision: 10, scale: 2 }).notNull(),
    gridConnectionDetails: text('grid_connection_details').notNull(),
    openingHours: text('opening_hours').notNull().default('24/7'),
    operatingStatus: text('operating_status').notNull().default('OPERATIONAL'),
    stationManagerName: text('station_manager_name').notNull(),
    imageUrl: text('image_url'),
    cameraStreamUrl: text('camera_stream_url'),
    cameraLabel: text('camera_label'),
    cameraProtocol: text('camera_protocol'),
    cameraLocationNote: text('camera_location_note'),
    installationDate: text('installation_date').notNull(),
    electricityPurchaseRateNpr: numeric('electricity_purchase_rate_npr', {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default('10.50'),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_stations_org').on(table.organizationId)]
);

// 4. Physical Chargers / EVSE Controllers (Real Hardware OCPP Identity)
export const chargers = pgTable(
  'chargers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    stationId: uuid('station_id')
      .notNull()
      .references(() => stations.id, { onDelete: 'cascade' }),
    chargerName: text('charger_name').notNull().default(''),
    chargerCode: text('charger_code').notNull().unique(), // Unique Charge Point ID (OCPP identity)
    manufacturer: text('manufacturer').notNull(),
    model: text('model').notNull(),
    serialNumber: text('serial_number').notNull().unique(),
    firmwareVersion: text('firmware_version').notNull(),
    communicationProtocol: text('communication_protocol').notNull().default('OCPP_JSON'),
    ocppVersion: text('ocpp_version').notNull().default('1.6J'), // 1.6J | 2.0.1
    csmsServerUrl: text('csms_server_url'),
    architectureType: text('architecture_type').notNull().default('ALL_IN_ONE'),
    ratedAcInputKw: numeric('rated_ac_input_kw', { precision: 10, scale: 2 }).notNull(),
    ratedDcOutputKw: numeric('rated_dc_output_kw', { precision: 10, scale: 2 }).notNull(),
    maxDcVoltageV: integer('max_dc_voltage_v').notNull().default(1000),
    maxDcCurrentA: integer('max_dc_current_a').notNull().default(250),
    communicationStatus: text('communication_status').notNull().default('OFFLINE'), // ONLINE | OFFLINE | FAULTED
    lastCommunicationAt: timestamp('last_communication_at', { withTimezone: true }),
    lastConnectionError: text('last_connection_error'),
    isPublic: boolean('is_public').notNull().default(false),
    imageUrl: text('image_url'),
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
    installationDate: text('installation_date').notNull(),
    warrantyExpiryDate: text('warranty_expiry_date').notNull(),
    configJson: jsonb('config_json').$type<Record<string, string>>().default({}),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_chargers_org').on(table.organizationId),
    index('idx_chargers_station').on(table.stationId),
  ]
);

// 5. Connectors / Guns (CCS2, GB/T, Type 2)
export const connectors = pgTable(
  'connectors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    stationId: uuid('station_id')
      .notNull()
      .references(() => stations.id, { onDelete: 'cascade' }),
    chargerId: uuid('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),
    evseId: integer('evse_id').notNull().default(1),
    dispenserCode: text('dispenser_code').notNull().default('DISP-01'),
    connectorNumber: integer('connector_number').notNull(),
    connectorType: text('connector_type').notNull(), // CCS2 | GBT | TYPE2
    maxPowerKw: numeric('max_power_kw', { precision: 10, scale: 2 }).notNull(),
    maxVoltageV: integer('max_voltage_v').notNull().default(1000),
    maxCurrentA: integer('max_current_a').notNull().default(250),
    operationalStatus: text('operational_status').notNull().default('AVAILABLE'),
    // AVAILABLE | PREPARING | CHARGING | SUSPENDED_EV | FINISHING | RESERVED | UNAVAILABLE | FAULTED
    currentPowerKw: numeric('current_power_kw', { precision: 10, scale: 2 }).notNull().default('0'),
    currentVoltageV: numeric('current_voltage_v', { precision: 10, scale: 2 }).notNull().default('0'),
    currentAmpA: numeric('current_amp_a', { precision: 10, scale: 2 }).notNull().default('0'),
    allocatedPowerLimitKw: numeric('allocated_power_limit_kw', { precision: 10, scale: 2 }).notNull().default('120'),
    qrCode: text('qr_code').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_connectors_charger').on(table.chargerId),
    index('idx_connectors_station').on(table.stationId),
  ]
);

// 6. OCPP Protocol Message Log
export const ocppMessages = pgTable(
  'ocpp_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    chargerId: uuid('charger_id').references(() => chargers.id, { onDelete: 'set null' }),
    chargerCode: text('charger_code').notNull(),
    protocolVersion: text('protocol_version').notNull().default('1.6J'),
    direction: text('direction').notNull(), // INCOMING | OUTGOING
    messageType: text('message_type').notNull(), // CALL | CALLRESULT | CALLERROR
    messageId: text('message_id').notNull(),
    action: text('action').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status').notNull().default('ACCEPTED'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_ocpp_charger_created').on(table.chargerCode, table.createdAt)]
);

// 7. Remote Charger Commands & Execution Tracking
export const remoteCommands = pgTable(
  'remote_commands',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    chargerId: uuid('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),
    connectorId: uuid('connector_id').references(() => connectors.id, { onDelete: 'set null' }),
    requestedByEmail: text('requested_by_email').notNull(),
    commandType: text('command_type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().default({}),
    status: text('status').notNull().default('PENDING'),
    // PENDING | ACCEPTED | EXECUTED | REJECTED | OFFLINE_ERROR | TIMEOUT | FAILED
    responsePayload: jsonb('response_payload').$type<Record<string, unknown>>(),
    executionResult: text('execution_result'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [index('idx_remote_cmd_org').on(table.organizationId)]
);

// 8. Tariffs & Pricing Engine (NPR)
export const tariffs = pgTable(
  'tariffs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    stationId: uuid('station_id').references(() => stations.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    tariffScope: text('tariff_scope').notNull().default('STANDARD'), // STANDARD | STATION | FLEET | CUSTOMER
    currency: text('currency').notNull().default('NPR'),
    pricePerKwh: numeric('price_per_kwh', { precision: 10, scale: 2 }).notNull(),
    fixedSessionFee: numeric('fixed_session_fee', { precision: 10, scale: 2 }).notNull().default('0.00'),
    timePricePerMin: numeric('time_price_per_min', { precision: 10, scale: 2 }).notNull().default('0.00'),
    serviceFeePercent: numeric('service_fee_percent', { precision: 5, scale: 2 }).notNull().default('3.00'),
    taxPercent: numeric('tax_percent', { precision: 5, scale: 2 }).notNull().default('13.00'), // Nepal VAT
    todPeakMultiplier: numeric('tod_peak_multiplier', { precision: 5, scale: 2 }).notNull().default('1.15'),
    todPeakStartHour: integer('tod_peak_start_hour').notNull().default(18),
    todPeakEndHour: integer('tod_peak_end_hour').notNull().default(22),
    version: integer('version').notNull().default(1),
    isActive: boolean('is_active').notNull().default(true),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_tariffs_org').on(table.organizationId)]
);

// 9. Corporate Fleets
export const fleets = pgTable(
  'fleets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    companyRegistration: text('company_registration').notNull(),
    contactPerson: text('contact_person').notNull(),
    contactEmail: text('contact_email').notNull(),
    contactPhone: text('contact_phone').notNull(),
    creditLimitNpr: numeric('credit_limit_npr', { precision: 12, scale: 2 }).notNull().default('250000.00'),
    balanceNpr: numeric('balance_npr', { precision: 12, scale: 2 }).notNull().default('0.00'),
    tariffId: uuid('tariff_id').references(() => tariffs.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('ACTIVE'),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_fleets_org').on(table.organizationId)]
);

// 9b. Corporate Fleet Operators / Members (Individual credentials, consolidated fleet billing)
export const fleetOperators = pgTable(
  'fleet_operators',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    fleetId: uuid('fleet_id')
      .notNull()
      .references(() => fleets.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    operatorCode: text('operator_code').notNull().unique(),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull(),
    email: text('email'),
    passwordHash: text('password_hash').notNull(),
    operatorRole: text('operator_role').notNull().default('DRIVER'), // FLEET_ADMIN | DISPATCHER | DRIVER
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | REMOVED
    addedByEmail: text('added_by_email').notNull(),
    authorizationNote: text('authorization_note'),
    removedByEmail: text('removed_by_email'),
    removalReason: text('removal_reason'),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_fleet_operators_fleet').on(table.fleetId),
    index('idx_fleet_operators_org').on(table.organizationId),
    index('idx_fleet_operators_phone').on(table.phone),
  ]
);

// 10. Customers / EV Drivers
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    fleetId: uuid('fleet_id').references(() => fleets.id, { onDelete: 'set null' }),
    customerCode: text('customer_code').notNull().unique(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    walletBalanceNpr: numeric('wallet_balance_npr', { precision: 12, scale: 2 }).notNull().default('0.00'),
    status: text('status').notNull().default('ACTIVE'),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_customers_org').on(table.organizationId)]
);

// 11. Vehicles
export const vehicles = pgTable(
  'vehicles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    fleetId: uuid('fleet_id').references(() => fleets.id, { onDelete: 'set null' }),
    plateNumber: text('plate_number').notNull().unique(),
    make: text('make').notNull(),
    model: text('model').notNull(),
    batteryCapacityKwh: numeric('battery_capacity_kwh', { precision: 8, scale: 2 }).notNull(),
    connectorPreference: text('connector_preference').notNull().default('CCS2'),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_vehicles_org').on(table.organizationId)]
);

// 12. RFID Tokens
export const rfidTokens = pgTable(
  'rfid_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    idTag: text('id_tag').notNull().unique(),
    label: text('label').notNull(),
    status: text('status').notNull().default('ACCEPTED'), // ACCEPTED | BLOCKED | EXPIRED
    expiryDate: text('expiry_date'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_rfid_org').on(table.organizationId)]
);

// 13. Charging Sessions (UTC Timestamps + Immutable Tariff Snapshot + Financial Ledger)
export const chargingSessions = pgTable(
  'charging_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    stationId: uuid('station_id')
      .notNull()
      .references(() => stations.id, { onDelete: 'cascade' }),
    chargerId: uuid('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),
    connectorId: uuid('connector_id')
      .notNull()
      .references(() => connectors.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    fleetId: uuid('fleet_id').references(() => fleets.id, { onDelete: 'set null' }),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    ocppTransactionId: integer('ocpp_transaction_id'),
    idTag: text('id_tag').notNull().default('APP-SESSION'),
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | COMPLETED | STOPPED_REMOTE | FAILED
    startTime: timestamp('start_time', { withTimezone: true }).defaultNow().notNull(),
    endTime: timestamp('end_time', { withTimezone: true }),
    meterStartWh: numeric('meter_start_wh', { precision: 14, scale: 2 }).notNull().default('0'),
    meterEndWh: numeric('meter_end_wh', { precision: 14, scale: 2 }),
    energyDeliveredKwh: numeric('energy_delivered_kwh', { precision: 12, scale: 3 }).notNull().default('0'),
    peakPowerKw: numeric('peak_power_kw', { precision: 10, scale: 2 }).notNull().default('0'),
    durationSeconds: integer('duration_seconds').notNull().default(0),
    tariffId: uuid('tariff_id').references(() => tariffs.id, { onDelete: 'set null' }),
    tariffSnapshot: jsonb('tariff_snapshot').$type<{
      name: string;
      version: number;
      pricePerKwh: number;
      fixedSessionFee: number;
      timePricePerMin: number;
      serviceFeePercent: number;
      taxPercent: number;
      currency: string;
    }>(),
    energyChargeNpr: numeric('energy_charge_npr', { precision: 12, scale: 2 }).notNull().default('0.00'),
    fixedFeeNpr: numeric('fixed_fee_npr', { precision: 12, scale: 2 }).notNull().default('0.00'),
    serviceFeeNpr: numeric('service_fee_npr', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxAmountNpr: numeric('tax_amount_npr', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountNpr: numeric('discount_npr', { precision: 12, scale: 2 }).notNull().default('0.00'),
    totalAmountNpr: numeric('total_amount_npr', { precision: 12, scale: 2 }).notNull().default('0.00'),
    stopReason: text('stop_reason'),
    isSimulated: boolean('is_simulated').notNull().default(false),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_sessions_org').on(table.organizationId),
    index('idx_sessions_station').on(table.stationId),
    index('idx_sessions_status').on(table.status),
  ]
);

// 14. Meter Values Telemetry
export const meterValues = pgTable(
  'meter_values',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => chargingSessions.id, { onDelete: 'cascade' }),
    chargerId: uuid('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),
    connectorId: uuid('connector_id')
      .notNull()
      .references(() => connectors.id, { onDelete: 'cascade' }),
    timestamp: timestamp('timestamp', { withTimezone: true }).defaultNow().notNull(),
    energyWh: numeric('energy_wh', { precision: 14, scale: 2 }).notNull(),
    powerKw: numeric('power_kw', { precision: 10, scale: 2 }).notNull(),
    voltageV: numeric('voltage_v', { precision: 10, scale: 2 }).notNull(),
    currentA: numeric('current_amp_a', { precision: 10, scale: 2 }).notNull(),
    socPercent: integer('soc_percent'),
  },
  (table) => [index('idx_meter_session').on(table.sessionId)]
);

// 15. Payments, Invoices & Refunds (Immutable Ledger Entries)
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').references(() => chargingSessions.id, { onDelete: 'set null' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    fleetId: uuid('fleet_id').references(() => fleets.id, { onDelete: 'set null' }),
    invoiceNumber: text('invoice_number').notNull().unique(),
    amountNpr: numeric('amount_npr', { precision: 12, scale: 2 }).notNull(),
    gatewayFeeNpr: numeric('gateway_fee_npr', { precision: 10, scale: 2 }).notNull().default('0.00'),
    taxAmountNpr: numeric('tax_amount_npr', { precision: 10, scale: 2 }).notNull().default('0.00'),
    paymentMethod: text('payment_method').notNull(), // WALLET | ESEWA | KHALTI | CARD | FLEET_INVOICE
    gatewayProvider: text('gateway_provider').notNull().default('PRIME_GATEWAY'),
    transactionRef: text('transaction_ref').notNull().unique(),
    status: text('status').notNull().default('COMPLETED'), // COMPLETED | PENDING | FAILED | REFUNDED
    idempotencyKey: text('idempotency_key'),
    gatewayVerified: boolean('gateway_verified').notNull().default(false),
    refundedAmountNpr: numeric('refunded_amount_npr', { precision: 12, scale: 2 }).notNull().default('0.00'),
    refundReason: text('refund_reason'),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_payments_org').on(table.organizationId),
    index('idx_payments_idempotency').on(table.idempotencyKey),
  ]
);

// 16. Fault Records
export const faults = pgTable(
  'faults',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    stationId: uuid('station_id')
      .notNull()
      .references(() => stations.id, { onDelete: 'cascade' }),
    chargerId: uuid('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),
    connectorId: uuid('connector_id').references(() => connectors.id, { onDelete: 'set null' }),
    faultCode: text('fault_code').notNull(),
    severity: text('severity').notNull().default('CRITICAL'), // CRITICAL | WARNING | INFO
    description: text('description').notNull(),
    status: text('status').notNull().default('OPEN'), // OPEN | ACKNOWLEDGED | RESOLVED
    detectedAt: timestamp('detected_at', { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    isDemo: boolean('is_demo').notNull().default(false),
  },
  (table) => [index('idx_faults_org').on(table.organizationId)]
);

// 17. Maintenance Tickets
export const maintenanceTickets = pgTable(
  'maintenance_tickets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    stationId: uuid('station_id')
      .notNull()
      .references(() => stations.id, { onDelete: 'cascade' }),
    chargerId: uuid('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),
    faultId: uuid('fault_id').references(() => faults.id, { onDelete: 'set null' }),
    ticketNumber: text('ticket_number').notNull().unique(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    priority: text('priority').notNull().default('HIGH'), // HIGH | MEDIUM | LOW
    status: text('status').notNull().default('OPEN'), // OPEN | IN_PROGRESS | RESOLVED | CLOSED
    assignedTechnician: text('assigned_technician').notNull(),
    estimatedCostNpr: numeric('estimated_cost_npr', { precision: 10, scale: 2 }).notNull().default('0.00'),
    actualCostNpr: numeric('actual_cost_npr', { precision: 10, scale: 2 }).notNull().default('0.00'),
    downtimeMinutes: integer('downtime_minutes').notNull().default(0),
    scheduledDate: text('scheduled_date'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_tickets_org').on(table.organizationId)]
);

// 18. Notifications
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    category: text('category').notNull(), // FAULT | SESSION | PAYMENT | OCPP | SYSTEM
    severity: text('severity').notNull().default('INFO'), // CRITICAL | WARNING | INFO
    title: text('title').notNull(),
    message: text('message').notNull(),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_notif_org').on(table.organizationId)]
);

// 19. Audit Logs (Append-Only System Activity Record)
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    result: text('result').notNull().default('SUCCESS'), // SUCCESS | FAILURE | DENIED
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    details: jsonb('details').$type<Record<string, unknown>>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_audit_org_created').on(table.organizationId, table.createdAt)]
);

// 20. Login Activity History (Dedicated Append-Only Record for Login Activity UI)
export const loginActivities = pgTable(
  'login_activities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    userName: text('user_name').notNull(),
    email: text('email').notNull(),
    role: text('role').notNull(),
    eventType: text('event_type').notNull().default('LOGIN_SUCCESS'), // LOGIN_SUCCESS | LOGIN_FAILED | LOGOUT
    loginStatus: text('login_status').notNull().default('SUCCESSFUL'), // SUCCESSFUL | FAILED | LOGOUT
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    failureReason: text('failure_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_login_activity_created').on(table.createdAt),
    index('idx_login_activity_email').on(table.email),
    index('idx_login_activity_org').on(table.organizationId),
  ]
);

// 21. Administrator-Approved User Registration Requests
export const registrationRequests = pgTable(
  'registration_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    passwordHash: text('password_hash').notNull(),
    requestedRole: text('requested_role').notNull().default('OPERATIONS_OPERATOR'),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('PENDING_APPROVAL'), // PENDING_APPROVAL | APPROVED | REJECTED | ACTIVATED
    approvalTokenHash: text('approval_token_hash').notNull().unique(),
    approvalTokenExpiresAt: timestamp('approval_token_expires_at', { withTimezone: true }).notNull(),
    approvalTokenUsedAt: timestamp('approval_token_used_at', { withTimezone: true }),
    activationTokenHash: text('activation_token_hash'),
    activationTokenExpiresAt: timestamp('activation_token_expires_at', { withTimezone: true }),
    activationTokenUsedAt: timestamp('activation_token_used_at', { withTimezone: true }),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    reviewedByEmail: text('reviewed_by_email'),
    reviewNote: text('review_note'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    requestedIp: text('requested_ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_reg_req_email').on(table.email),
    index('idx_reg_req_status').on(table.status),
  ]
);

// 22. Administrator-Approved Password Recovery Requests
export const passwordRecoveryRequests = pgTable(
  'password_recovery_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    userName: text('user_name').notNull(),
    status: text('status').notNull().default('PENDING_APPROVAL'), // PENDING_APPROVAL | APPROVED | REJECTED | COMPLETED
    approvalTokenHash: text('approval_token_hash').notNull().unique(),
    approvalTokenExpiresAt: timestamp('approval_token_expires_at', { withTimezone: true }).notNull(),
    approvalTokenUsedAt: timestamp('approval_token_used_at', { withTimezone: true }),
    resetTokenHash: text('reset_token_hash'),
    resetTokenExpiresAt: timestamp('reset_token_expires_at', { withTimezone: true }),
    resetTokenUsedAt: timestamp('reset_token_used_at', { withTimezone: true }),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    reviewedByEmail: text('reviewed_by_email'),
    reviewNote: text('review_note'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    requestedIp: text('requested_ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_pw_rec_user').on(table.userId),
    index('idx_pw_rec_status').on(table.status),
  ]
);

// 23. Revoked Session & Refresh Tokens (Server-side Logout & Refresh Reuse Detection)
export const revokedTokens = pgTable(
  'revoked_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jti: text('jti').notNull().unique(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    tokenType: text('token_type').notNull().default('ACCESS'), // ACCESS | REFRESH
    reason: text('reason').notNull().default('LOGOUT'), // LOGOUT | ROTATED | REUSE_DETECTED | ADMIN_REVOKE
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_revoked_tokens_user').on(table.userId),
    index('idx_revoked_tokens_expires').on(table.expiresAt),
  ]
);

// 24. Single-Use Expiring Password Reset Tokens (SHA-256 hashed at rest)
export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recoveryRequestId: uuid('recovery_request_id').references(() => passwordRecoveryRequests.id, {
      onDelete: 'set null',
    }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    requestedIp: text('requested_ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_pw_reset_user').on(table.userId),
    index('idx_pw_reset_expires').on(table.expiresAt),
  ]
);
