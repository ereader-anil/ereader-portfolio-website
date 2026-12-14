import React, { useState } from 'react';
import { Globe, Lock, X } from 'lucide-react';
import { formatNpr, formatNumber } from '../../lib/format';
import type { ChargerItem, ConnectorItem } from './ChargersOcppView';

interface LiveChargerCardProps {
  charger: ChargerItem;
  sendingCmd: boolean;
  canSendCommands?: boolean;
  onDispatchCommand: (
    chargerId: string,
    commandType: string,
    payload: Record<string, unknown>
  ) => void;
  onToggleVisibility?: (
    chargerId: string,
    chargerCode: string,
    isPublic: boolean
  ) => void;
}

/**
 * Red-glowing EV Charger + Electric Vehicle line-art illustration
 * displayed inside any connector panel when no vehicle is connected.
 */
const IdleVehicleGraphic: React.FC<{ faulted?: boolean; offline?: boolean }> = ({
  faulted,
  offline,
}) => {
  const uid = React.useId().replace(/:/g, '');
  const glowId = `redGlow-${uid}`;
  const strokeMain = offline ? '#64748B' : faulted ? '#F59E0B' : '#EF4444';
  const strokeSoft = offline ? '#94A3B8' : faulted ? '#FCD34D' : '#FCA5A5';

  return (
    <svg
      viewBox="0 0 360 175"
      className="w-full max-w-[320px] h-auto mx-auto select-none"
      aria-hidden="true"
    >
      <defs>
        <filter id={glowId} x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="3.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Ground baseline */}
      <line
        x1="10"
        y1="154"
        x2="136"
        y2="154"
        stroke={strokeMain}
        strokeWidth="1.6"
        opacity="0.7"
        filter={`url(#${glowId})`}
      />

      {/* EV Fast Charger Tower (Left) */}
      <g filter={`url(#${glowId})`}>
        <rect
          x="64"
          y="22"
          width="38"
          height="132"
          rx="2.5"
          fill="#0B0F1A"
          stroke={strokeMain}
          strokeWidth="1.8"
        />
        {/* Charger HMI screen */}
        <rect
          x="74"
          y="46"
          width="18"
          height="11"
          rx="2"
          fill="none"
          stroke={strokeSoft}
          strokeWidth="1.4"
        />
        {/* RFID reader square */}
        <rect
          x="79"
          y="64"
          width="8"
          height="6"
          rx="1"
          fill="none"
          stroke={strokeMain}
          strokeWidth="1.2"
        />
        {/* Gun socket bay */}
        <rect
          x="71"
          y="78"
          width="24"
          height="16"
          rx="1.5"
          fill="none"
          stroke={strokeMain}
          strokeWidth="1.3"
        />

        {/* Left holstered cable loop */}
        <path
          d="M 64 38 C 48 64, 48 134, 62 150 C 72 158, 82 140, 81 94"
          fill="none"
          stroke={strokeMain}
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <rect x="78" y="80" width="5.5" height="12" rx="2" fill={strokeSoft} />

        {/* Right active sweeping charging cable to EV */}
        <path
          d="M 102 36 C 110 88, 126 146, 174 153 C 204 157, 218 142, 216 112"
          fill="none"
          stroke={strokeMain}
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        {/* Plug nozzle connected to EV fender port */}
        <rect x="212" y="100" width="7.5" height="14" rx="2.5" fill={strokeSoft} />
      </g>

      {/* Modern EV Front-Half Silhouette (Right) */}
      <g filter={`url(#${glowId})`}>
        {/* Sweeping roof + hood contour */}
        <path
          d="M 164 102 C 186 95, 224 78, 286 76 C 314 75, 336 79, 352 85"
          fill="none"
          stroke={strokeSoft}
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        {/* Windshield / window line */}
        <path
          d="M 256 97 C 282 86, 316 83, 350 88"
          fill="none"
          stroke={strokeMain}
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.85"
        />
        {/* Front nose & bumper */}
        <path
          d="M 164 102 C 158 112, 160 126, 168 136 C 174 143, 181 146, 188 147"
          fill="none"
          stroke={strokeMain}
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        {/* Sharp LED Headlight accent */}
        <path
          d="M 164 106 L 182 108 L 166 114 Z"
          fill={strokeSoft}
          opacity="0.85"
        />
        {/* Front wheel arch */}
        <path
          d="M 188 146 C 186 122, 206 110, 226 120"
          fill="none"
          stroke={strokeSoft}
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        {/* Side sill / lower rocker line */}
        <path
          d="M 244 134 C 276 142, 316 146, 352 146"
          fill="none"
          stroke={strokeMain}
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.8"
        />
        {/* Upper shoulder crease */}
        <path
          d="M 252 104 C 286 109, 322 112, 352 112"
          fill="none"
          stroke={strokeMain}
          strokeWidth="1.2"
          strokeLinecap="round"
          opacity="0.6"
        />
      </g>
    </svg>
  );
};

export const LiveChargerCard: React.FC<LiveChargerCardProps> = ({
  charger,
  sendingCmd,
  canSendCommands = true,
  onDispatchCommand,
  onToggleVisibility,
}) => {
  const [vehicleDetailGun, setVehicleDetailGun] = useState<{
    connectorLabel: string;
    connector: ConnectorItem;
  } | null>(null);
  const [photoPreviewOpen, setPhotoPreviewOpen] = useState(false);

  const isOnline = charger.wsConnected || charger.communicationStatus === 'ONLINE';
  const hasAnyCharging = charger.connectors.some(
    (cn) => cn.operationalStatus === 'CHARGING' || Boolean(cn.activeSession)
  );
  const statusLabel = hasAnyCharging
    ? 'CHARGING'
    : charger.wsConnected
      ? 'ONLINE'
      : charger.communicationStatus;

  const cleanStationName = charger.stationName.replace(' (DEMO)', '');

  // Ensure two connector slots (Connector A & Connector B) matching the dual-gun HMI card
  const connectorSlots = charger.connectors.slice(0, 2);

  return (
    <>
      <article className="relative rounded-2xl bg-[#090C15] text-slate-100 border border-red-600/50 shadow-[0_14px_34px_-12px_rgba(0,0,0,0.75),0_0_24px_-6px_rgba(220,38,38,0.28),inset_0_1px_0_rgba(248,113,113,0.25)] overflow-hidden transition-transform duration-200 hover:-translate-y-0.5">
        {/* Top architectural HMI accent rail */}
        <div
          aria-hidden="true"
          className="h-1 w-full bg-gradient-to-r from-red-700/20 via-red-500 to-red-700/20"
        />

        {/* Top Bar: Station Name (Left) & Live Status Capsule (Right) */}
        <div className="px-6 pt-4 pb-2 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {charger.imageUrl && (
              <button
                type="button"
                onClick={() => setPhotoPreviewOpen(true)}
                title="View charger photo"
                className="w-10 h-10 rounded-lg overflow-hidden border border-red-500/60 shrink-0 hover:ring-2 hover:ring-red-500/50 transition-all cursor-pointer"
              >
                <img
                  src={charger.imageUrl}
                  alt={charger.chargerCode}
                  className="w-full h-full object-cover"
                />
              </button>
            )}
            <h3 className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
              {cleanStationName}
            </h3>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onToggleVisibility && (
              <div
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-900/90 border border-slate-700/80"
                role="group"
                aria-label="Charger Mobile App Visibility"
              >
                <button
                  type="button"
                  disabled={sendingCmd}
                  onClick={() =>
                    !charger.isPublic &&
                    onToggleVisibility(charger.id, charger.chargerCode, true)
                  }
                  title="Make Public on Mobile App"
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    charger.isPublic
                      ? 'bg-emerald-600 text-white shadow-[0_0_10px_rgba(16,185,129,0.4)]'
                      : 'text-slate-400 hover:text-emerald-300'
                  }`}
                >
                  <Globe className="w-3 h-3" />
                  <span>Public</span>
                </button>
                <button
                  type="button"
                  disabled={sendingCmd}
                  onClick={() =>
                    charger.isPublic &&
                    onToggleVisibility(charger.id, charger.chargerCode, false)
                  }
                  title="Keep Private (hidden from Mobile App)"
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    !charger.isPublic
                      ? 'bg-red-600 text-white shadow-[0_0_10px_rgba(220,38,38,0.4)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Lock className="w-3 h-3" />
                  <span>Private</span>
                </button>
              </div>
            )}

            <div
              className={`px-3.5 py-1 rounded-lg border text-xs font-mono font-semibold tracking-wider shrink-0 ${
                hasAnyCharging
                  ? 'border-red-500/80 bg-red-950/50 text-red-300 shadow-[0_0_14px_rgba(220,38,38,0.35)]'
                  : isOnline
                    ? 'border-emerald-500/50 bg-emerald-950/30 text-emerald-300'
                    : charger.communicationStatus === 'FAULTED'
                      ? 'border-red-500/70 bg-red-950/50 text-red-300'
                      : 'border-slate-700 bg-slate-900/70 text-slate-400'
              }`}
            >
              {statusLabel}
            </div>
          </div>
        </div>

        {/* Side-by-Side Dual Connector HMI Panels (Connector A & Connector B) */}
        <div className="px-6 py-4 grid grid-cols-1 md:grid-cols-2 gap-6">
          {connectorSlots.map((cn, idx) => {
            const connectorLetter = idx === 0 ? 'A' : 'B';
            const connectorTitle = `Connector ${connectorLetter}`;
            const isConnected =
              cn.operationalStatus === 'CHARGING' ||
              cn.operationalStatus === 'PREPARING' ||
              cn.operationalStatus === 'SUSPENDED_EV' ||
              cn.operationalStatus === 'FINISHING' ||
              Boolean(cn.activeSession);
            const isFaulted = cn.operationalStatus === 'FAULTED';
            const isUnavailable = cn.operationalStatus === 'UNAVAILABLE' || !isOnline;

            const sess = cn.activeSession;
            const chargingVoltageV = sess?.chargingVoltageV ?? Number(cn.currentVoltageV || 0);
            const chargingCurrentA = sess?.chargingCurrentA ?? Number(cn.currentAmpA || 0);
            const chargingPowerKw = sess?.chargingPowerKw ?? Number(cn.currentPowerKw || 0);
            const energyKwh = sess?.energyDeliveredKwh ?? 0;
            const reqVoltageV =
              sess?.vehicleReqVoltageV ??
              (chargingVoltageV > 0 ? Math.round(chargingVoltageV + 20) : 750);
            const reqCurrentA = sess?.vehicleReqCurrentA ?? Math.max(150, Math.round(chargingCurrentA * 1.1));
            const maxPermittedCurrentA = sess?.maxPermittedCurrentA ?? Number(cn.maxCurrentA || 250);
            const batteryType = sess?.batteryType || 'LFP (LiFePO4)';
            const chargingMinutes = sess
              ? Math.max(1, Math.round((sess.durationSeconds || 0) / 60))
              : 0;
            const socPercent = sess?.socPercent ?? 0;

            return (
              <div key={cn.id} className="flex flex-col">
                {/* Centered Connector Heading above Glowing Screen */}
                <div className="text-center mb-3 flex items-center justify-center gap-2">
                  <span className="font-display text-lg font-semibold text-red-400 tracking-wide">
                    {connectorTitle}
                  </span>
                  <span className="text-xs font-mono text-slate-400">
                    ({cn.connectorType === 'GBT' ? 'GB/T' : cn.connectorType})
                  </span>
                </div>

                {/* Red-Glowing Rounded HMI Bay */}
                <div
                  className={`flex-1 rounded-[24px] px-5 py-5 flex flex-col justify-between min-h-[340px] border transition-all duration-200 ${
                    isConnected
                      ? 'bg-[#0F121D] border-red-500/70 shadow-[0_0_32px_rgba(220,38,38,0.45),inset_0_0_24px_rgba(220,38,38,0.12)]'
                      : isFaulted
                        ? 'bg-[#140D12] border-red-600/75 shadow-[0_0_26px_rgba(220,38,38,0.42),inset_0_0_18px_rgba(220,38,38,0.14)]'
                        : 'bg-[#0E111B] border-red-500/45 shadow-[0_0_28px_rgba(220,38,38,0.32),inset_0_0_20px_rgba(220,38,38,0.08)]'
                  }`}
                >
                  {isConnected ? (
                    <>
                      {/* Dynamic Live Charging Parameters */}
                      <div className="space-y-2.5 text-xs sm:text-[13px]">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-red-300/90">Vehicle Requirements:</span>
                          <span className="font-mono font-semibold text-white tabular-nums whitespace-nowrap">
                            {formatNumber(reqVoltageV, 0)} V / {formatNumber(reqCurrentA, 0)} A
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-red-300/90">Charging Information:</span>
                          <span className="font-mono font-semibold text-white tabular-nums whitespace-nowrap">
                            {formatNumber(chargingVoltageV, 1)} V / {formatNumber(chargingCurrentA, 1)} A
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-red-300/90">Charging Time:</span>
                          <span className="font-mono font-semibold text-white tabular-nums whitespace-nowrap">
                            {chargingMinutes} Minutes
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-red-300/90">Maximum Permitted Current of Vehicle:</span>
                          <span className="font-mono font-semibold text-white tabular-nums whitespace-nowrap">
                            {formatNumber(maxPermittedCurrentA, 0)} A
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-red-300/90">Battery Type:</span>
                          <span className="font-mono font-semibold text-white whitespace-nowrap">
                            {batteryType}
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-red-300/90">Charged Energy:</span>
                          <span className="font-mono font-semibold text-emerald-400 tabular-nums whitespace-nowrap">
                            {formatNumber(energyKwh, 2)} kWh
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between gap-2 pt-0.5">
                          <span className="text-red-300/90">Charging Power:</span>
                          <span className="font-mono font-semibold text-red-400 tabular-nums whitespace-nowrap">
                            {formatNumber(chargingPowerKw, 1)} kW
                          </span>
                        </div>
                      </div>

                      {/* Large Centered SOC % Display */}
                      <div className="my-4 text-center">
                        <span className="font-display text-2xl sm:text-3xl font-bold tracking-wider text-red-400 mr-3">
                          SOC
                        </span>
                        <span className="font-mono text-3xl sm:text-4xl font-bold text-white tabular-nums drop-shadow-[0_0_12px_rgba(239,68,68,0.55)]">
                          {socPercent}
                        </span>
                        <span className="font-display text-2xl font-bold text-red-400 ml-1">%</span>
                      </div>

                      {/* Bottom Dual Outline Buttons: Vehicle Details & Stop Charging */}
                      <div className="flex items-center justify-between gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            setVehicleDetailGun({
                              connectorLabel: connectorTitle,
                              connector: cn,
                            })
                          }
                          className="px-4 py-1.5 rounded-full border border-red-400/75 text-xs font-medium text-red-200 hover:bg-red-500/15 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Vehicle Details
                        </button>

                        {canSendCommands && (
                          <button
                            type="button"
                            disabled={sendingCmd}
                            onClick={() =>
                              onDispatchCommand(charger.id, 'RemoteStopTransaction', {
                                transactionId: sess?.ocppTransactionId ?? 0,
                                connectorId: cn.connectorNumber,
                              })
                            }
                            className="px-4 py-1.5 rounded-full border border-red-500 bg-red-600/20 hover:bg-red-600 text-xs font-semibold text-red-300 hover:text-white transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer shadow-[0_0_12px_rgba(220,38,38,0.3)]"
                          >
                            Stop Charging
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    /* Not Connected / Idle Vehicle View */
                    <div className="flex-1 flex flex-col items-center justify-between py-2 text-center">
                      <div className="space-y-1">
                        <div
                          className={`font-display text-lg sm:text-xl font-semibold tracking-wide ${
                            isFaulted
                              ? 'text-red-400'
                              : isUnavailable
                                ? 'text-slate-400'
                                : 'text-white'
                          }`}
                        >
                          {isFaulted
                            ? 'Connector Faulted'
                            : isUnavailable
                              ? 'Connector Offline'
                              : 'Please Plug in to Charge!'}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {isFaulted
                            ? 'Hardware interlock active'
                            : isUnavailable
                              ? 'Awaiting OCPP connection'
                              : `Available · Up to ${Number(cn.maxPowerKw)} kW`}
                        </div>
                      </div>

                      <div className="w-full my-3">
                        <IdleVehicleGraphic faulted={isFaulted} offline={isUnavailable} />
                      </div>

                      {!isFaulted && !isUnavailable && canSendCommands ? (
                        <button
                          type="button"
                          disabled={sendingCmd}
                          onClick={() =>
                            onDispatchCommand(charger.id, 'RemoteStartTransaction', {
                              connectorId: cn.connectorNumber,
                              idTag: 'REMOTE-ADMIN',
                            })
                          }
                          className="px-5 py-1.5 rounded-full border border-red-500/75 text-xs font-medium text-red-200 hover:bg-red-600 hover:text-white transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                        >
                          Start Charging
                        </button>
                      ) : (
                        <div className="h-7" />
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom Footer: Charger Identity & Real OCPP Link Metadata */}
        <div className="px-6 py-3 border-t border-red-900/40 bg-[#070911] flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs sm:text-sm font-medium text-red-400">
            Charger Code:{' '}
            <span className="font-mono font-bold text-white ml-1.5 tracking-wide">
              {charger.chargerCode}
            </span>
            {charger.chargerName && (
              <span className="text-xs text-slate-400 ml-2">({charger.chargerName})</span>
            )}
          </div>
          <div className="text-[11px] font-mono text-slate-400 flex items-center gap-2">
            <span>OCPP {charger.ocppVersion}</span>
            <span>·</span>
            <span>{charger.stationCode}</span>
            {charger.lastConnectionError && !charger.wsConnected && (
              <>
                <span>·</span>
                <span className="text-amber-400 truncate max-w-[200px]" title={charger.lastConnectionError}>
                  {charger.lastConnectionError}
                </span>
              </>
            )}
          </div>
        </div>
      </article>

      {/* Vehicle Details Modal */}
      {vehicleDetailGun && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setVehicleDetailGun(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0D111C] text-slate-100 border border-red-500/60 shadow-[0_0_36px_rgba(220,38,38,0.35)] p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h4 className="font-display text-base font-bold text-white">
                  Connected Vehicle Details
                </h4>
                <p className="text-xs text-red-400 font-mono mt-0.5">
                  {charger.chargerCode} · {vehicleDetailGun.connectorLabel} (
                  {vehicleDetailGun.connector.connectorType})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVehicleDetailGun(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-800/80">
                <span className="text-slate-400">Vehicle Model</span>
                <span className="font-semibold text-white">
                  {vehicleDetailGun.connector.activeSession?.vehicle
                    ? `${vehicleDetailGun.connector.activeSession.vehicle.make} ${vehicleDetailGun.connector.activeSession.vehicle.model}`
                    : 'Connected EV (OCPP Session)'}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-800/80">
                <span className="text-slate-400">Registration Plate</span>
                <span className="font-mono font-semibold text-white">
                  {vehicleDetailGun.connector.activeSession?.vehicle?.plateNumber || 'Not registered'}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-800/80">
                <span className="text-slate-400">Battery Chemistry / Capacity</span>
                <span className="font-mono text-white">
                  {vehicleDetailGun.connector.activeSession?.batteryType || 'LFP (LiFePO4)'}
                  {vehicleDetailGun.connector.activeSession?.vehicle?.batteryCapacityKwh
                    ? ` · ${vehicleDetailGun.connector.activeSession.vehicle.batteryCapacityKwh} kWh`
                    : ''}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-800/80">
                <span className="text-slate-400">RFID / IdTag</span>
                <span className="font-mono text-white">
                  {vehicleDetailGun.connector.activeSession?.idTag || '—'}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-800/80">
                <span className="text-slate-400">OCPP Transaction ID</span>
                <span className="font-mono text-white">
                  #{vehicleDetailGun.connector.activeSession?.ocppTransactionId || '—'}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-800/80">
                <span className="text-slate-400">Energy Consumed</span>
                <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                  {formatNumber(
                    vehicleDetailGun.connector.activeSession?.energyDeliveredKwh || 0,
                    2
                  )}{' '}
                  kWh
                </span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-400">Running Session Amount</span>
                <span className="font-mono font-semibold text-red-400 tabular-nums">
                  {formatNpr(vehicleDetailGun.connector.activeSession?.totalAmountNpr || 0)}
                </span>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setVehicleDetailGun(null)}
                className="px-4 py-1.5 rounded-lg border border-red-500/70 text-xs font-medium text-red-200 hover:bg-red-600 hover:text-white transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Charger Photo Lightbox Modal */}
      {photoPreviewOpen && charger.imageUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPhotoPreviewOpen(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-[#0D111C] border border-red-500/60 shadow-[0_0_36px_rgba(220,38,38,0.35)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h4 className="font-display text-sm font-bold text-white">{cleanStationName}</h4>
                <p className="text-xs font-mono text-red-400">{charger.chargerCode}</p>
              </div>
              <button
                type="button"
                onClick={() => setPhotoPreviewOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black max-h-[75vh] flex items-center justify-center">
              <img
                src={charger.imageUrl}
                alt={charger.chargerCode}
                className="w-full max-h-[75vh] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};
