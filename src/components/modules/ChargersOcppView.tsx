import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Globe, Image as ImageIcon, Lock, Plus, RefreshCw, RotateCcw, Settings, Trash2, Upload, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatNst } from '../../lib/format';
import { processImageFileToDataUrl } from '../../lib/imageUpload';
import { useAuth } from '../../context/AuthContext';
import { OcppTerminalLogsView } from './OcppTerminalLogsView';
import { LiveChargerCard } from './LiveChargerCard';

export interface ActiveConnectorSession {
  id: string;
  ocppTransactionId: number;
  idTag: string;
  energyDeliveredKwh: number;
  durationSeconds: number;
  startTime: string;
  totalAmountNpr: number;
  socPercent?: number | null;
  chargingVoltageV?: number;
  chargingCurrentA?: number;
  chargingPowerKw?: number;
  vehicleReqVoltageV?: number;
  vehicleReqCurrentA?: number;
  maxPermittedCurrentA?: number;
  batteryType?: string;
  vehicle?: {
    plateNumber: string;
    make: string;
    model: string;
    batteryCapacityKwh: number;
    connectorPreference: string;
  } | null;
}

export interface ConnectorItem {
  id: string;
  connectorNumber: number;
  connectorType: string;
  dispenserCode: string;
  maxPowerKw: string;
  maxVoltageV?: number;
  maxCurrentA?: number;
  operationalStatus: string;
  currentPowerKw: string;
  currentVoltageV: string;
  currentAmpA: string;
  allocatedPowerLimitKw: string;
  qrCode: string;
  activeSession?: ActiveConnectorSession | null;
}

export interface ChargerItem {
  id: string;
  organizationId: string;
  stationId: string;
  stationName: string;
  stationCode: string;
  chargerCode: string;
  chargerName?: string | null;
  manufacturer: string;
  model: string;
  serialNumber: string;
  firmwareVersion: string;
  communicationProtocol?: string;
  ocppVersion: string;
  csmsServerUrl?: string | null;
  architectureType: string;
  ratedAcInputKw: string;
  ratedDcOutputKw: string;
  maxDcVoltageV: number;
  maxDcCurrentA: number;
  communicationStatus: string;
  wsConnected: boolean;
  isPublic: boolean;
  imageUrl?: string | null;
  lastHeartbeatAt: string | null;
  lastCommunicationAt?: string | null;
  lastConnectionError?: string | null;
  warrantyExpiryDate: string;
  connectors: ConnectorItem[];
}

interface RemoteCommandRow {
  id: string;
  chargerId: string;
  commandType: string;
  status: string;
  executionResult: string | null;
  requestedByEmail: string;
  requestedAt: string;
  completedAt: string | null;
}

interface StationOption {
  id: string;
  stationCode: string;
  name: string;
}

export const ChargersOcppView: React.FC<{
  globalSearch: string;
  refreshSignal: number;
}> = ({ globalSearch, refreshSignal }) => {
  const { selectedOrgId, hasPermission } = useAuth();
  const canManageChargers = hasPermission('manage_chargers');
  const canSendCommands = hasPermission('send_remote_commands');
  const [subTab, setSubTab] = useState<'live' | 'remote' | 'ocpp'>('live');
  const [chargers, setChargers] = useState<ChargerItem[]>([]);
  const [stations, setStations] = useState<StationOption[]>([]);
  const [commands, setCommands] = useState<RemoteCommandRow[]>([]);
  const [capabilityMatrix, setCapabilityMatrix] = useState<{
    protocol16J: Array<{ action: string; direction: string; status: string }>;
    protocol201: Array<{ action: string; direction: string; status: string }>;
    productionNotes: string;
  } | null>(null);

  const [registerOpen, setRegisterOpen] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);
  const [loadingNextId, setLoadingNextId] = useState(false);
  const [uploadingChargerImage, setUploadingChargerImage] = useState(false);
  const chargerImageInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedChargerId, setSelectedChargerId] = useState<string>('');
  const [cmdType, setCmdType] = useState<string>('RemoteStartTransaction');
  const [cmdConnectorNum, setCmdConnectorNum] = useState('1');
  const [cmdIdTag, setCmdIdTag] = useState('PRIME-RFID-1001');
  const [cmdLimitKw, setCmdLimitKw] = useState('90');
  const [cmdConfigKey, setCmdConfigKey] = useState('HeartbeatInterval');
  const [cmdConfigValue, setCmdConfigValue] = useState('30');
  const [cmdResultBanner, setCmdResultBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [sendingCmd, setSendingCmd] = useState(false);

  const buildDefaultCsmsUrl = useCallback((chargerCode: string) => {
    const proto =
      typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss' : 'ws';
    const host =
      typeof window !== 'undefined' && window.location.host
        ? window.location.host
        : 'csms.primerenewables.com.np';
    const code = (chargerCode || 'CHG-ID').trim();
    return `${proto}://${host}/ocpp/${code}`;
  }, []);

  const [newForm, setNewForm] = useState<{
    stationId: string;
    chargerName: string;
    chargerCode: string;
    manufacturer: string;
    model: string;
    serialNumber: string;
    firmwareVersion: string;
    communicationProtocol: string;
    ocppVersion: string;
    csmsServerUrl: string;
    basicAuthPassword: string;
    architectureType: string;
    ratedAcInputKw: string;
    ratedDcOutputKw: string;
    maxDcVoltageV: string;
    maxDcCurrentA: string;
    isPublic: boolean;
    imageUrl: string;
    gunAType: 'CCS2' | 'GBT' | 'TYPE2';
    gunBType: 'CCS2' | 'GBT' | 'TYPE2';
    gunAMaxKw: string;
    gunBMaxKw: string;
  }>({
    stationId: '',
    chargerName: '',
    chargerCode: '',
    manufacturer: 'Sinexcel',
    model: 'SEC-180 Dual',
    serialNumber: '',
    firmwareVersion: 'v4.1.0',
    communicationProtocol: 'OCPP_JSON',
    ocppVersion: '1.6J',
    csmsServerUrl: '',
    basicAuthPassword: '',
    architectureType: 'ALL_IN_ONE',
    ratedAcInputKw: '188',
    ratedDcOutputKw: '180',
    maxDcVoltageV: '1000',
    maxDcCurrentA: '250',
    isPublic: false,
    imageUrl: '',
    gunAType: 'CCS2',
    gunBType: 'GBT',
    gunAMaxKw: '90',
    gunBMaxKw: '90',
  });

  const fetchNextUniqueChargerId = useCallback(
    async (stationIdForId: string) => {
      setLoadingNextId(true);
      try {
        const qs = stationIdForId ? `?stationId=${encodeURIComponent(stationIdForId)}` : '';
        const res = await apiFetch<{ chargerCode: string }>(`/chargers/next-id${qs}`);
        setNewForm((f) => ({
          ...f,
          chargerCode: res.chargerCode,
          csmsServerUrl: buildDefaultCsmsUrl(res.chargerCode),
        }));
      } catch {
        // keep existing value or let server assign on submit
      } finally {
        setLoadingNextId(false);
      }
    },
    [buildDefaultCsmsUrl]
  );

  const openRegisterModal = () => {
    const defaultStationId = newForm.stationId || stations[0]?.id || '';
    setRegisterError(null);
    setNewForm((f) => ({
      ...f,
      stationId: defaultStationId,
      serialNumber: f.serialNumber || `SN-${Date.now().toString().slice(-6)}`,
      csmsServerUrl: f.csmsServerUrl || buildDefaultCsmsUrl(f.chargerCode),
    }));
    setRegisterOpen(true);
    fetchNextUniqueChargerId(defaultStationId);
  };

  const loadAll = useCallback(async () => {
    const qs = selectedOrgId && selectedOrgId !== 'ALL' ? `?organizationId=${selectedOrgId}` : '';
    try {
      const [chRes, stRes, cmdRes, msgRes] = await Promise.all([
        apiFetch<{ chargers: ChargerItem[] }>(`/chargers${qs}`),
        apiFetch<{ stations: StationOption[] }>(`/stations${qs}`),
        apiFetch<{ commands: RemoteCommandRow[] }>(`/ocpp/commands${qs}`),
        apiFetch<{
          capabilityMatrix: {
            protocol16J: Array<{ action: string; direction: string; status: string }>;
            protocol201: Array<{ action: string; direction: string; status: string }>;
            productionNotes: string;
          };
        }>(`/ocpp/messages${qs ? `${qs}&limit=10` : '?limit=10'}`),
      ]);
      setChargers(chRes.chargers);
      setStations(stRes.stations);
      setCommands(cmdRes.commands);
      setCapabilityMatrix(msgRes.capabilityMatrix);
      if (!selectedChargerId && chRes.chargers.length > 0) {
        setSelectedChargerId(chRes.chargers[0].id);
      }
      if (!newForm.stationId && stRes.stations.length > 0) {
        setNewForm((f) => ({ ...f, stationId: stRes.stations[0].id }));
      }
    } catch {
      // handled gracefully
    }
  }, [selectedOrgId, selectedChargerId, newForm.stationId]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshSignal]);

  const dispatchCommand = async (
    chargerId: string,
    commandType: string,
    payload: Record<string, unknown>
  ) => {
    setSendingCmd(true);
    setCmdResultBanner(null);
    try {
      const res = await apiFetch<{
        result: { accepted: boolean; status: string; executionResult: string };
      }>('/ocpp/commands', {
        method: 'POST',
        body: JSON.stringify({ chargerId, commandType, payload }),
      });
      setCmdResultBanner({
        ok: res.result.accepted,
        text: `[${res.result.status}] ${res.result.executionResult}`,
      });
      await loadAll();
    } catch (err: unknown) {
      setCmdResultBanner({
        ok: false,
        text: err instanceof Error ? err.message : 'Remote command failed',
      });
    } finally {
      setSendingCmd(false);
    }
  };

  const handleToggleChargerVisibility = async (
    chargerId: string,
    chargerCode: string,
    isPublic: boolean
  ) => {
    setSendingCmd(true);
    setCmdResultBanner(null);
    try {
      await apiFetch(`/chargers/${chargerId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isPublic }),
      });
      setCmdResultBanner({
        ok: true,
        text: isPublic
          ? `Charger ${chargerCode} set to PUBLIC — now visible in the mobile app for connection & charging commands.`
          : `Charger ${chargerCode} set to PRIVATE — hidden from public mobile app users.`,
      });
      await loadAll();
    } catch (err: unknown) {
      setCmdResultBanner({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update charger visibility',
      });
    } finally {
      setSendingCmd(false);
    }
  };

  const handleChargerImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingChargerImage(true);
    setRegisterError(null);
    try {
      const dataUrl = await processImageFileToDataUrl(file);
      setNewForm((f) => ({ ...f, imageUrl: dataUrl }));
    } catch (err: unknown) {
      setRegisterError(err instanceof Error ? err.message : 'Failed to process charger image');
    } finally {
      setUploadingChargerImage(false);
    }
  };

  const handleRegisterCharger = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegisterError(null);
    const resolvedStationId = newForm.stationId || stations[0]?.id || '';
    if (!resolvedStationId) {
      setRegisterError('Please create a charging station first under Charging Stations before registering a charger.');
      return;
    }
    const trimmedAuthPass = newForm.basicAuthPassword.trim();
    if (trimmedAuthPass && trimmedAuthPass.length < 16) {
      setRegisterError('OCPP Basic Auth password must be at least 16 characters when provided (or leave blank).');
      return;
    }
    setRegistering(true);
    try {
      const gunALabel = newForm.gunAType === 'GBT' ? 'GB/T' : newForm.gunAType;
      const gunBLabel = newForm.gunBType === 'GBT' ? 'GB/T' : newForm.gunBType;
      const res = await apiFetch<{ charger: { chargerCode: string } }>('/chargers', {
        method: 'POST',
        body: JSON.stringify({
          stationId: resolvedStationId,
          chargerName: newForm.chargerName.trim() || undefined,
          chargerCode: newForm.chargerCode.trim(),
          manufacturer: newForm.manufacturer.trim(),
          model: newForm.model.trim(),
          serialNumber: newForm.serialNumber.trim(),
          firmwareVersion: newForm.firmwareVersion.trim() || 'v4.1.0',
          communicationProtocol: newForm.communicationProtocol,
          ocppVersion: newForm.ocppVersion,
          csmsServerUrl:
            newForm.csmsServerUrl.trim() || buildDefaultCsmsUrl(newForm.chargerCode.trim()),
          basicAuthPassword: trimmedAuthPass || undefined,
          architectureType: newForm.architectureType,
          ratedAcInputKw: Number(newForm.ratedAcInputKw),
          ratedDcOutputKw: Number(newForm.ratedDcOutputKw),
          maxDcVoltageV: Number(newForm.maxDcVoltageV),
          maxDcCurrentA: Number(newForm.maxDcCurrentA),
          isPublic: newForm.isPublic,
          imageUrl: newForm.imageUrl.trim() || null,
          connectorTypes: [newForm.gunAType, newForm.gunBType],
          connectorConfigs: [
            {
              connectorType: newForm.gunAType,
              maxPowerKw: Number(newForm.gunAMaxKw) || Math.round(Number(newForm.ratedDcOutputKw) / 2),
            },
            {
              connectorType: newForm.gunBType,
              maxPowerKw: Number(newForm.gunBMaxKw) || Math.round(Number(newForm.ratedDcOutputKw) / 2),
            },
          ],
        }),
      });
      setRegisterOpen(false);
      setNewForm((f) => ({
        ...f,
        chargerName: '',
        chargerCode: '',
        serialNumber: '',
        csmsServerUrl: '',
        basicAuthPassword: '',
        imageUrl: '',
        isPublic: false,
      }));
      setCmdResultBanner({
        ok: true,
        text: `Charger ${res.charger.chargerCode} registered (${newForm.isPublic ? 'PUBLIC' : 'PRIVATE'}, OFFLINE until OCPP connection) with Connector A (${gunALabel}) & Connector B (${gunBLabel}).`,
      });
      await loadAll();
    } catch (err: unknown) {
      setRegisterError(err instanceof Error ? err.message : 'Failed to register charger');
    } finally {
      setRegistering(false);
    }
  };

  const filteredChargers = chargers.filter((c) => {
    if (!globalSearch.trim()) return true;
    const q = globalSearch.toLowerCase();
    return (
      c.chargerCode.toLowerCase().includes(q) ||
      c.stationName.toLowerCase().includes(q) ||
      c.manufacturer.toLowerCase().includes(q) ||
      c.model.toLowerCase().includes(q)
    );
  });

  const chargerCodeMap = new Map(chargers.map((c) => [c.id, c.chargerCode]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Live Charger Monitoring &amp; OCPP Control
          </h1>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            {[
              { id: 'live', label: 'Live Chargers' },
              { id: 'remote', label: 'Remote Operations' },
              { id: 'ocpp', label: 'OCPP 1.6J / 2.0.1 Logs' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id as 'live' | 'remote' | 'ocpp')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  subTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {canManageChargers && (
            <button
              type="button"
              onClick={openRegisterModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Register Charger</span>
            </button>
          )}
        </div>
      </div>

      {cmdResultBanner && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs flex items-center justify-between ${
            cmdResultBanner.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
              : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
          }`}
        >
          <span>{cmdResultBanner.text}</span>
          <button type="button" onClick={() => setCmdResultBanner(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* SUB-TAB 1: LIVE CHARGER MONITORING GRID (3D DUAL-GUN CARDS) */}
      {subTab === 'live' && (
        filteredChargers.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              No Chargers Registered Yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {canManageChargers
                ? 'Register a physical charger and point its OCPP WebSocket URL to this CSMS.'
                : 'No chargers are assigned to your scope.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 min-[1750px]:grid-cols-2 gap-6">
            {filteredChargers.map((ch) => (
              <LiveChargerCard
                key={ch.id}
                charger={ch}
                sendingCmd={sendingCmd}
                canSendCommands={canSendCommands}
                onDispatchCommand={dispatchCommand}
                onToggleVisibility={canManageChargers ? handleToggleChargerVisibility : undefined}
              />
            ))}
          </div>
        )
      )}

      {/* SUB-TAB 2: REMOTE CHARGER COMMANDS */}
      {subTab === 'remote' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Settings className="w-4 h-4 text-red-600" /> Dispatch OCPP Remote Command
            </h2>
            {!canSendCommands && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
                Your role has read-only access to remote command history.
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Target Charger</label>
                <select
                  value={selectedChargerId}
                  onChange={(e) => setSelectedChargerId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {chargers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.chargerCode} ({c.ocppVersion}) — {c.wsConnected ? 'LIVE WS' : 'DISCONNECTED'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium mb-1">Command Type</label>
                <select
                  value={cmdType}
                  onChange={(e) => setCmdType(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="RemoteStartTransaction">Remote Start Transaction (1.6J / 2.0.1)</option>
                  <option value="RemoteStopTransaction">Remote Stop Transaction (1.6J / 2.0.1)</option>
                  <option value="Reset">Remote Reset (Soft/OnIdle · Hard/Immediate)</option>
                  <option value="UnlockConnector">Unlock Connector (EVSE + Connector)</option>
                  <option value="ChangeAvailability">Change Availability (Operative/Inoperative)</option>
                  <option value="GetConfiguration">Get Configuration / GetVariables</option>
                  <option value="ChangeConfiguration">Change Configuration / SetVariables</option>
                  <option value="GetBaseReport">Get Base Report (2.0.1 Inventory)</option>
                  <option value="SetChargingProfile">Set Charging Profile (Smart Charging)</option>
                  <option value="ClearChargingProfile">Clear Charging Profile</option>
                  <option value="TriggerMessage">Trigger Message (Heartbeat / Status)</option>
                  <option value="ClearCache">Clear Authorization Cache</option>
                  <option value="UpdateFirmware">Update Firmware (1.6J / 2.0.1)</option>
                  <option value="GetDiagnostics">Get Diagnostics (1.6J) / GetLog (2.0.1)</option>
                </select>
              </div>

              {(cmdType === 'RemoteStartTransaction' ||
                cmdType === 'UnlockConnector' ||
                cmdType === 'ChangeAvailability') && (
                <div>
                  <label className="block font-medium mb-1">Connector Number</label>
                  <input
                    type="number"
                    min="1"
                    max="4"
                    value={cmdConnectorNum}
                    onChange={(e) => setCmdConnectorNum(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
              )}

              {cmdType === 'RemoteStartTransaction' && (
                <div>
                  <label className="block font-medium mb-1">RFID / IdTag</label>
                  <input
                    value={cmdIdTag}
                    onChange={(e) => setCmdIdTag(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
              )}

              {cmdType === 'SetChargingProfile' && (
                <div>
                  <label className="block font-medium mb-1">Power Limit (kW)</label>
                  <input
                    type="number"
                    value={cmdLimitKw}
                    onChange={(e) => setCmdLimitKw(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
              )}

              {cmdType === 'ChangeConfiguration' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium mb-1">Key</label>
                    <input
                      value={cmdConfigKey}
                      onChange={(e) => setCmdConfigKey(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Value</label>
                    <input
                      value={cmdConfigValue}
                      onChange={(e) => setCmdConfigValue(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={sendingCmd || !selectedChargerId || !canSendCommands}
                onClick={() => {
                  const payload: Record<string, unknown> = {
                    connectorId: Number(cmdConnectorNum),
                    idTag: cmdIdTag,
                    limitKw: Number(cmdLimitKw),
                    key: cmdConfigKey,
                    value: cmdConfigValue,
                    type: cmdType === 'Reset' ? 'Soft' : 'Operative',
                  };
                  dispatchCommand(selectedChargerId, cmdType, payload);
                }}
                className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{sendingCmd ? 'Executing via OCPP...' : `Execute ${cmdType}`}</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-2 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Remote Command Execution Ledger
              </h2>
              <button
                type="button"
                onClick={loadAll}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                    <th className="py-2.5 px-4 font-medium">Time (NST)</th>
                    <th className="py-2.5 px-4 font-medium">Charger</th>
                    <th className="py-2.5 px-4 font-medium">Command</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">Execution Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {commands.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-slate-500">
                        No remote commands dispatched yet.
                      </td>
                    </tr>
                  ) : (
                    commands.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 px-4 font-mono whitespace-nowrap text-slate-500">
                          {formatNst(c.requestedAt)}
                        </td>
                        <td className="py-2.5 px-4 font-mono font-medium">
                          {chargerCodeMap.get(c.chargerId) || c.chargerId.slice(0, 8)}
                        </td>
                        <td className="py-2.5 px-4 font-mono">{c.commandType}</td>
                        <td className="py-2.5 px-4 font-semibold">
                          <span
                            className={
                              c.status === 'EXECUTED' || c.status === 'ACCEPTED'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-700 dark:text-red-400'
                            }
                          >
                            {c.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                          {c.executionResult || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: OCPP LIVE DIAGNOSTIC TERMINAL, LOG EXPORT & FAULT NOTES */}
      {subTab === 'ocpp' && (
        <OcppTerminalLogsView
          stations={stations}
          chargers={chargers}
          selectedOrgId={selectedOrgId}
          capabilityMatrix={capabilityMatrix}
        />
      )}

      {/* Register Charger Modal */}
      {registerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-start sm:items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-2xl my-auto">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Register Physical EV Charger
              </h3>
              <button
                type="button"
                onClick={() => setRegisterOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {registerError && (
              <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {registerError}
              </div>
            )}

            <form onSubmit={handleRegisterCharger} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Assigned Station *
                </label>
                <select
                  required
                  value={newForm.stationId}
                  onChange={(e) => {
                    const stId = e.target.value;
                    setNewForm({ ...newForm, stationId: stId });
                    fetchNextUniqueChargerId(stId);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  {stations.length === 0 ? (
                    <option value="">No stations available — add a station first</option>
                  ) : (
                    stations.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.stationCode} — {s.name}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Charger Name
                </label>
                <input
                  value={newForm.chargerName}
                  onChange={(e) => setNewForm({ ...newForm, chargerName: e.target.value })}
                  placeholder="Bay 1 DC Fast Charger"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium text-slate-700 dark:text-slate-300">
                    Charger ID (OCPP Identity) *
                  </label>
                  <button
                    type="button"
                    disabled={loadingNextId}
                    onClick={() => fetchNextUniqueChargerId(newForm.stationId)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingNextId ? 'animate-spin' : ''}`} />
                    <span>Auto-Assign</span>
                  </button>
                </div>
                <input
                  required
                  value={newForm.chargerCode}
                  onChange={(e) => {
                    const code = e.target.value.toUpperCase();
                    setNewForm((f) => ({
                      ...f,
                      chargerCode: code,
                      csmsServerUrl: buildDefaultCsmsUrl(code),
                    }));
                  }}
                  placeholder="CHG-KTM-1011"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono font-semibold"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hardware Serial Number *
                </label>
                <input
                  required
                  value={newForm.serialNumber}
                  onChange={(e) =>
                    setNewForm({ ...newForm, serialNumber: e.target.value.toUpperCase() })
                  }
                  placeholder="SNX-2026-0991"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Manufacturer *
                </label>
                <input
                  required
                  value={newForm.manufacturer}
                  onChange={(e) => setNewForm({ ...newForm, manufacturer: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Model *
                </label>
                <input
                  required
                  value={newForm.model}
                  onChange={(e) => setNewForm({ ...newForm, model: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Communication Protocol
                </label>
                <select
                  value={newForm.communicationProtocol}
                  onChange={(e) => {
                    const proto = e.target.value;
                    setNewForm({
                      ...newForm,
                      communicationProtocol: proto,
                      ocppVersion: proto === 'OCPP_201_JSON' ? '2.0.1' : proto === 'OCPP_JSON' ? '1.6J' : newForm.ocppVersion,
                    });
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                >
                  <option value="OCPP_JSON">OCPP 1.6J (WebSocket JSON)</option>
                  <option value="OCPP_201_JSON">OCPP 2.0.1 (WebSocket JSON)</option>
                  <option value="GBT_OCPP_BRIDGE">GB/T – OCPP Bridge</option>
                  <option value="VENDOR_GATEWAY">Vendor OCPP Gateway</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  OCPP Version
                </label>
                <select
                  value={newForm.ocppVersion}
                  onChange={(e) => {
                    const ver = e.target.value;
                    setNewForm({
                      ...newForm,
                      ocppVersion: ver,
                      communicationProtocol: ver === '2.0.1' ? 'OCPP_201_JSON' : 'OCPP_JSON',
                    });
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                >
                  <option value="1.6J">OCPP 1.6J</option>
                  <option value="2.0.1">OCPP 2.0.1</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  CSMS OCPP WebSocket Endpoint URL (Dedicated Charger Endpoint — Separate from Web Dashboard URL)
                </label>
                <input
                  value={newForm.csmsServerUrl}
                  onChange={(e) => setNewForm({ ...newForm, csmsServerUrl: e.target.value })}
                  placeholder="wss://csms.primerenewables.com.np/ocpp/CHG-KTM-1011"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Total Rated DC Output (kW) *
                </label>
                <input
                  type="number"
                  min="7"
                  max="1000"
                  required
                  value={newForm.ratedDcOutputKw}
                  onChange={(e) => {
                    const totalKw = e.target.value;
                    const half = Math.max(7, Math.round(Number(totalKw || 0) / 2));
                    setNewForm({
                      ...newForm,
                      ratedDcOutputKw: totalKw,
                      ratedAcInputKw: String(Math.round(Number(totalKw || 0) * 1.05) || 188),
                      gunAMaxKw: String(half),
                      gunBMaxKw: String(half),
                    });
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Firmware Version
                </label>
                <input
                  value={newForm.firmwareVersion}
                  onChange={(e) => setNewForm({ ...newForm, firmwareVersion: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Max DC Voltage (V) / Current (A)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min="200"
                    max="1500"
                    value={newForm.maxDcVoltageV}
                    onChange={(e) => setNewForm({ ...newForm, maxDcVoltageV: e.target.value })}
                    placeholder="1000 V"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                  />
                  <input
                    type="number"
                    min="16"
                    max="1000"
                    value={newForm.maxDcCurrentA}
                    onChange={(e) => setNewForm({ ...newForm, maxDcCurrentA: e.target.value })}
                    placeholder="250 A"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  OCPP Basic Auth Password (Optional, min 16 chars)
                </label>
                <input
                  type="password"
                  value={newForm.basicAuthPassword}
                  onChange={(e) => setNewForm({ ...newForm, basicAuthPassword: e.target.value })}
                  placeholder="Leave blank or enter 16+ char key"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                />
              </div>

              {/* Dual-Gun Combination & Individual Connector Configuration */}
              <div className="sm:col-span-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Gun Type Combination (Connector A &amp; Connector B)
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    {newForm.gunAType === 'GBT' ? 'GB/T' : newForm.gunAType} +{' '}
                    {newForm.gunBType === 'GBT' ? 'GB/T' : newForm.gunBType}
                  </span>
                </div>

                {/* Quick Presets */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { label: '2 × CCS2', a: 'CCS2', b: 'CCS2' },
                      { label: '2 × GB/T', a: 'GBT', b: 'GBT' },
                      { label: 'CCS2 + GB/T', a: 'CCS2', b: 'GBT' },
                      { label: 'GB/T + CCS2', a: 'GBT', b: 'CCS2' },
                    ] as const
                  ).map((preset) => {
                    const active = newForm.gunAType === preset.a && newForm.gunBType === preset.b;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setNewForm((f) => ({ ...f, gunAType: preset.a, gunBType: preset.b }))
                        }
                        className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-red-600 border-red-600 text-white shadow-xs'
                            : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-red-400'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                {/* Per-Gun Fine Configuration */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      Connector A (Gun #1)
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Gun Standard</label>
                        <select
                          value={newForm.gunAType}
                          onChange={(e) =>
                            setNewForm({
                              ...newForm,
                              gunAType: e.target.value as 'CCS2' | 'GBT' | 'TYPE2',
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                        >
                          <option value="CCS2">CCS2 (DC)</option>
                          <option value="GBT">GB/T (DC)</option>
                          <option value="TYPE2">Type 2 (AC)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Max Power (kW)</label>
                        <input
                          type="number"
                          min="7"
                          max="600"
                          value={newForm.gunAMaxKw}
                          onChange={(e) => setNewForm({ ...newForm, gunAMaxKw: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      Connector B (Gun #2)
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Gun Standard</label>
                        <select
                          value={newForm.gunBType}
                          onChange={(e) =>
                            setNewForm({
                              ...newForm,
                              gunBType: e.target.value as 'CCS2' | 'GBT' | 'TYPE2',
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                        >
                          <option value="CCS2">CCS2 (DC)</option>
                          <option value="GBT">GB/T (DC)</option>
                          <option value="TYPE2">Type 2 (AC)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Max Power (kW)</label>
                        <input
                          type="number"
                          min="7"
                          max="600"
                          value={newForm.gunBMaxKw}
                          onChange={(e) => setNewForm({ ...newForm, gunBMaxKw: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Dedicated Charger Photo Upload Section */}
              <div className="sm:col-span-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-red-600" />
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Charger Image
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={chargerImageInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleChargerImageSelect}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingChargerImage}
                      onClick={() => chargerImageInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {uploadingChargerImage
                          ? 'Processing...'
                          : newForm.imageUrl
                            ? 'Change Image'
                            : 'Add Image'}
                      </span>
                    </button>
                    {newForm.imageUrl && (
                      <button
                        type="button"
                        onClick={() => setNewForm((f) => ({ ...f, imageUrl: '' }))}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-600 text-xs cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>

                {newForm.imageUrl ? (
                  <div className="relative h-32 w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950">
                    <img
                      src={newForm.imageUrl}
                      alt="Charger preview"
                      className="w-full h-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 px-4 py-3 text-center text-[11px] text-slate-500">
                    Click <span className="font-semibold text-slate-700 dark:text-slate-300">Add Image</span> to attach a JPG, PNG, or WebP photo of this charger unit.
                  </div>
                )}
              </div>

              {/* Mobile App Visibility Option: Public vs Private */}
              <div className="sm:col-span-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Mobile App Access (Public / Private)
                    </span>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Public chargers appear in the mobile app and accept remote start/stop commands. Private chargers remain hidden.
                    </p>
                  </div>
                  <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
                    <button
                      type="button"
                      onClick={() => setNewForm((f) => ({ ...f, isPublic: true }))}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        newForm.isPublic
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-emerald-700'
                      }`}
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>Public</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewForm((f) => ({ ...f, isPublic: false }))}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        !newForm.isPublic
                          ? 'bg-slate-900 dark:bg-red-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Private</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="sm:col-span-2 flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setRegisterOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={registering}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium disabled:opacity-50 cursor-pointer"
                >
                  {registering ? 'Registering...' : 'Register Charger'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
