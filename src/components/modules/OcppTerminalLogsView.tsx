import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Terminal,
  Download,
  Pause,
  Play,
  Trash2,
  RefreshCw,
  AlertTriangle,
  Info,
  CheckCircle2,
  Copy,
  Check,
  Search,
  ChevronDown,
  ChevronUp,
  Radio,
} from 'lucide-react';
import { apiFetch, connectLiveWebSocket, getAccessToken } from '../../lib/api';
import { formatNst } from '../../lib/format';
import {
  decodeOcppFrameMessage,
  formatOcppWireFrame,
  OCPP_FAULT_REFERENCE,
  type OcppFaultReference,
} from '../../lib/ocppDiagnostics';
import type { ChargerItem } from './ChargersOcppView';

export interface OcppMessageRow {
  id: string;
  chargerCode: string;
  protocolVersion: string;
  direction: string;
  messageType: string;
  messageId?: string;
  action: string;
  status: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

interface StationOption {
  id: string;
  stationCode: string;
  name: string;
}

interface CapabilityMatrix {
  protocol16J: Array<{ action: string; direction: string; status: string }>;
  protocol201: Array<{ action: string; direction: string; status: string }>;
  productionNotes: string;
}

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatTerminalClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--.---';
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export const OcppTerminalLogsView: React.FC<{
  stations: StationOption[];
  chargers: ChargerItem[];
  selectedOrgId: string;
  capabilityMatrix: CapabilityMatrix | null;
}> = ({ stations, chargers, selectedOrgId, capabilityMatrix }) => {
  const [selectedStationId, setSelectedStationId] = useState<string>('ALL');
  const [selectedChargerCode, setSelectedChargerCode] = useState<string>('');
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'INCOMING' | 'OUTGOING' | 'ERRORS'>('ALL');
  const [paused, setPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [terminalFrames, setTerminalFrames] = useState<OcppMessageRow[]>([]);
  const [loadingFrames, setLoadingFrames] = useState(false);
  const [streamConnected, setStreamConnected] = useState(false);
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Date/time export state (default: last 24 hours)
  const [exportFrom, setExportFrom] = useState<string>(() =>
    toDatetimeLocalValue(new Date(Date.now() - 24 * 60 * 60 * 1000))
  );
  const [exportTo, setExportTo] = useState<string>(() => toDatetimeLocalValue(new Date()));
  const [exportFormat, setExportFormat] = useState<'log' | 'jsonl' | 'csv'>('log');
  const [downloading, setDownloading] = useState(false);
  const [exportBanner, setExportBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // Fault reference filter & capability matrix collapse
  const [faultSearch, setFaultSearch] = useState('');
  const [faultCategory, setFaultCategory] = useState<string>('ALL');
  const [showMatrix, setShowMatrix] = useState(false);

  const terminalEndRef = useRef<HTMLDivElement | null>(null);
  const pausedRef = useRef(paused);
  const selectedCodeRef = useRef(selectedChargerCode);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    selectedCodeRef.current = selectedChargerCode;
  }, [selectedChargerCode]);

  // Chargers filtered by chosen station
  const stationChargers = useMemo(() => {
    if (selectedStationId === 'ALL') return chargers;
    return chargers.filter((c) => c.stationId === selectedStationId);
  }, [chargers, selectedStationId]);

  const activeCharger = useMemo(
    () => chargers.find((c) => c.chargerCode === selectedChargerCode) || null,
    [chargers, selectedChargerCode]
  );

  // When station changes, clear charger selection if it no longer belongs to that station
  const handleStationChange = (nextStationId: string) => {
    setSelectedStationId(nextStationId);
    if (nextStationId !== 'ALL') {
      const stillMatches = chargers.some(
        (c) => c.stationId === nextStationId && c.chargerCode === selectedChargerCode
      );
      if (!stillMatches) {
        const firstInStation = chargers.find((c) => c.stationId === nextStationId);
        setSelectedChargerCode(firstInStation ? firstInStation.chargerCode : '');
        setSelectedFrameId(null);
      }
    }
  };

  // Load recent persisted frames strictly for the selected charger
  const loadChargerFrames = useCallback(async () => {
    if (!selectedChargerCode) {
      setTerminalFrames([]);
      return;
    }
    setLoadingFrames(true);
    try {
      const params = new URLSearchParams();
      params.set('chargerCode', selectedChargerCode);
      params.set('limit', '150');
      if (selectedOrgId && selectedOrgId !== 'ALL') {
        params.set('organizationId', selectedOrgId);
      }
      const res = await apiFetch<{ messages: OcppMessageRow[] }>(`/ocpp/messages?${params.toString()}`);
      // Chronological order (oldest -> newest) for terminal tail feel
      const ordered = [...res.messages].reverse();
      setTerminalFrames(ordered);
    } catch {
      setTerminalFrames([]);
    } finally {
      setLoadingFrames(false);
    }
  }, [selectedChargerCode, selectedOrgId]);

  useEffect(() => {
    loadChargerFrames();
    setSelectedFrameId(null);
    setExportBanner(null);
  }, [loadChargerFrames]);

  // Subscribe to real-time WebSocket stream and append ONLY frames for the selected charger
  useEffect(() => {
    const disconnect = connectLiveWebSocket(
      (event) => {
        if (event.type !== 'OCPP_MESSAGE') return;
        if (pausedRef.current) return;
        const targetCode = selectedCodeRef.current;
        if (!targetCode) return;

        const d = event.data || {};
        if (String(d.chargerCode || '') !== targetCode) return;

        const liveRow: OcppMessageRow = {
          id: `live-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          chargerCode: String(d.chargerCode || targetCode),
          protocolVersion: String(d.protocolVersion || '1.6J'),
          direction: String(d.direction || 'INCOMING'),
          messageType: String(d.messageType || 'CALL'),
          messageId: String(d.messageId || '0'),
          action: String(d.action || 'Unknown'),
          status: String(d.status || 'ACCEPTED'),
          payload: (d.payload && typeof d.payload === 'object'
            ? (d.payload as Record<string, unknown>)
            : {}) as Record<string, unknown>,
          createdAt: event.timestamp || new Date().toISOString(),
        };

        setTerminalFrames((prev) => [...prev.slice(-249), liveRow]);
      },
      (connected) => setStreamConnected(connected)
    );
    return disconnect;
  }, []);

  // Auto-scroll terminal to newest line when enabled
  useEffect(() => {
    if (autoScroll && !paused && terminalEndRef.current) {
      terminalEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [terminalFrames.length, autoScroll, paused]);

  const visibleFrames = useMemo(() => {
    return terminalFrames.filter((m) => {
      if (directionFilter === 'INCOMING') return m.direction === 'INCOMING';
      if (directionFilter === 'OUTGOING') return m.direction === 'OUTGOING';
      if (directionFilter === 'ERRORS') {
        const decoded = decodeOcppFrameMessage(m);
        return m.messageType === 'CALLERROR' || Boolean(decoded.faultCode);
      }
      return true;
    });
  }, [terminalFrames, directionFilter]);

  // Extract fault / error messages emitted by the selected charger for the bottom notes panel
  const detectedChargerFaults = useMemo(() => {
    const items: Array<{
      frame: OcppMessageRow;
      faultCode: string;
      severity: 'CRITICAL' | 'WARNING' | 'INFO';
      meaning: string;
      actionNote: string;
      vendorDetail: string | null;
    }> = [];

    for (let i = terminalFrames.length - 1; i >= 0; i--) {
      const frame = terminalFrames[i];
      const decoded = decodeOcppFrameMessage(frame);
      if (decoded.faultCode) {
        items.push({
          frame,
          faultCode: decoded.faultCode,
          severity: decoded.severity,
          meaning: decoded.faultRef?.meaning || decoded.summary,
          actionNote:
            decoded.faultRef?.actionNote ||
            'Inspect raw OCPP frame payload and charger controller status.',
          vendorDetail: decoded.vendorDetail,
        });
      }
    }
    return items;
  }, [terminalFrames]);

  const selectedFrame = useMemo(
    () => terminalFrames.find((f) => f.id === selectedFrameId) || null,
    [terminalFrames, selectedFrameId]
  );

  const selectedFrameDecoded = useMemo(
    () => (selectedFrame ? decodeOcppFrameMessage(selectedFrame) : null),
    [selectedFrame]
  );

  const filteredReference = useMemo(() => {
    return OCPP_FAULT_REFERENCE.filter((ref: OcppFaultReference) => {
      if (faultCategory !== 'ALL' && ref.category !== faultCategory) return false;
      if (!faultSearch.trim()) return true;
      const q = faultSearch.toLowerCase();
      return (
        ref.code.toLowerCase().includes(q) ||
        ref.meaning.toLowerCase().includes(q) ||
        ref.actionNote.toLowerCase().includes(q) ||
        ref.standard.toLowerCase().includes(q)
      );
    });
  }, [faultCategory, faultSearch]);

  const applyQuickRange = (hours: number) => {
    const now = new Date();
    const start = new Date(now.getTime() - hours * 60 * 60 * 1000);
    setExportFrom(toDatetimeLocalValue(start));
    setExportTo(toDatetimeLocalValue(now));
  };

  const handleDownloadLogs = async () => {
    setExportBanner(null);
    if (!selectedChargerCode) {
      setExportBanner({ ok: false, text: 'Please select a Station and Charger ID first.' });
      return;
    }
    const fromIso = exportFrom ? new Date(exportFrom).toISOString() : '';
    const toIso = exportTo ? new Date(exportTo).toISOString() : '';
    if (fromIso && toIso && new Date(fromIso) > new Date(toIso)) {
      setExportBanner({ ok: false, text: 'Start date/time must be earlier than end date/time.' });
      return;
    }

    setDownloading(true);
    try {
      const params = new URLSearchParams();
      params.set('chargerCode', selectedChargerCode);
      params.set('format', exportFormat);
      if (fromIso) params.set('from', fromIso);
      if (toIso) params.set('to', toIso);
      if (selectedOrgId && selectedOrgId !== 'ALL') {
        params.set('organizationId', selectedOrgId);
      }

      const token = getAccessToken();
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(`/api/ocpp/messages/export?${params.toString()}`, { headers });
      if (!res.ok) {
        const errPayload = await res.json().catch(() => ({}));
        throw new Error(errPayload?.error || `Export failed (${res.status})`);
      }

      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match?.[1] || `OCPP_${selectedChargerCode}.${exportFormat}`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setExportBanner({
        ok: true,
        text: `Downloaded ${filename} (${(blob.size / 1024).toFixed(1)} KB) in OCPP ${exportFormat.toUpperCase()} format.`,
      });
    } catch (err: unknown) {
      setExportBanner({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to download OCPP logs.',
      });
    } finally {
      setDownloading(false);
    }
  };

  const handleCopyFrame = (frame: OcppMessageRow) => {
    const raw = formatOcppWireFrame({
      messageType: frame.messageType,
      messageId: frame.messageId || '0',
      action: frame.action,
      status: frame.status,
      payload: frame.payload,
    });
    navigator.clipboard?.writeText(raw).catch(() => {});
    setCopiedId(frame.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-6">
      {/* 1. Station & Charger Target Selector Bar */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Terminal className="w-4 h-4 text-red-600" />
              <span>OCPP 1.6J / 2.0.1 Live Charger Diagnostic Terminal</span>
            </h2>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-mono text-[11px] font-medium ${
                streamConnected
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-900'
              }`}
            >
              <Radio className="w-3 h-3" />
              {streamConnected ? 'LIVE BUS READY' : 'RECONNECTING'}
            </span>
          </div>
        </div>

        {/* Cascading Station + Charger ID Dropdowns */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
          <div className="md:col-span-4">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              1. Select Charging Station
            </label>
            <select
              value={selectedStationId}
              onChange={(e) => handleStationChange(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500/30"
            >
              <option value="ALL">All Stations ({stations.length})</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.stationCode} — {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-5">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              2. Select Charger ID (OCPP Endpoint)
            </label>
            <select
              value={selectedChargerCode}
              onChange={(e) => setSelectedChargerCode(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-red-500/30"
            >
              <option value="">-- Choose a Charger ID to attach terminal --</option>
              {stationChargers.map((c) => (
                <option key={c.id} value={c.chargerCode}>
                  {c.chargerCode} · OCPP {c.ocppVersion} · {c.wsConnected ? 'LIVE WS' : c.communicationStatus} ({c.manufacturer} {c.model})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Frame Filter
            </label>
            <select
              value={directionFilter}
              onChange={(e) =>
                setDirectionFilter(e.target.value as 'ALL' | 'INCOMING' | 'OUTGOING' | 'ERRORS')
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500/30"
            >
              <option value="ALL">All OCPP Frames</option>
              <option value="INCOMING">Charger → CSMS Only</option>
              <option value="OUTGOING">CSMS → Charger Only</option>
              <option value="ERRORS">Faults &amp; CALLERROR Only</option>
            </select>
          </div>
        </div>

        {/* 2. Live OCPP Terminal Console Window */}
        <div className="rounded-xl overflow-hidden border border-slate-800 bg-[#090E1A] text-slate-200 shadow-inner">
          {/* Terminal Chrome Header */}
          <div className="px-4 py-2.5 bg-[#0F172A] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80" />
              </div>
              <span className="text-slate-300 truncate">
                {activeCharger ? (
                  <>
                    <span className="text-emerald-400">prime-csms$</span> ocpp-tail{' '}
                    <span className="text-white font-semibold">{activeCharger.chargerCode}</span>{' '}
                    <span className="text-slate-400">
                      [OCPP {activeCharger.ocppVersion} ·{' '}
                      {activeCharger.wsConnected ? 'WS CONNECTED' : activeCharger.communicationStatus}]
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-slate-500">prime-csms$</span> awaiting charger selection...
                  </>
                )}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-slate-400 mr-1 hidden sm:inline">
                {visibleFrames.length} frames
              </span>
              <button
                type="button"
                disabled={!selectedChargerCode}
                onClick={() => setPaused((p) => !p)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] transition-colors disabled:opacity-40 ${
                  paused
                    ? 'border-amber-600/60 bg-amber-950/50 text-amber-300'
                    : 'border-slate-700 bg-slate-800/70 text-slate-200 hover:bg-slate-700'
                }`}
                title={paused ? 'Resume live stream' : 'Pause live stream'}
              >
                {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                <span>{paused ? 'Resume' : 'Pause'}</span>
              </button>

              <button
                type="button"
                disabled={!selectedChargerCode}
                onClick={() => setAutoScroll((v) => !v)}
                className={`px-2 py-1 rounded border text-[11px] transition-colors disabled:opacity-40 ${
                  autoScroll
                    ? 'border-emerald-700/60 bg-emerald-950/40 text-emerald-300'
                    : 'border-slate-700 bg-slate-800/70 text-slate-400'
                }`}
                title="Toggle auto-scroll on new frames"
              >
                Auto-scroll: {autoScroll ? 'ON' : 'OFF'}
              </button>

              <button
                type="button"
                disabled={!selectedChargerCode}
                onClick={loadChargerFrames}
                className="p-1.5 rounded border border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-700 disabled:opacity-40"
                title="Reload charger frame history"
              >
                <RefreshCw className={`w-3 h-3 ${loadingFrames ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                disabled={!selectedChargerCode || terminalFrames.length === 0}
                onClick={() => {
                  setTerminalFrames([]);
                  setSelectedFrameId(null);
                }}
                className="p-1.5 rounded border border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-700 disabled:opacity-40"
                title="Clear terminal screen"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Terminal Output Area */}
          <div className="h-[340px] sm:h-[380px] overflow-y-auto p-3 font-mono text-[11.5px] leading-relaxed space-y-1">
            {!selectedChargerCode ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-2 text-slate-400">
                <Terminal className="w-7 h-7 text-slate-600" />
                <p className="text-xs font-semibold text-slate-300">
                  No Charger Attached to Terminal
                </p>
                <p className="text-[11px] max-w-md text-slate-500">
                  Select a <span className="text-slate-300">Station</span> and{' '}
                  <span className="text-slate-300">Charger ID</span> from the dropdowns above to
                  stream live OCPP 1.6J / 2.0.1 messages exclusively from that charger.
                </p>
              </div>
            ) : loadingFrames ? (
              <div className="text-slate-400 py-4 px-2">
                [csms] Loading persisted OCPP frames for {selectedChargerCode}...
              </div>
            ) : visibleFrames.length === 0 ? (
              <div className="text-slate-400 py-4 px-2 space-y-1">
                <div>
                  [csms] Attached to <span className="text-emerald-400">{selectedChargerCode}</span>{' '}
                  (OCPP {activeCharger?.ocppVersion || '1.6J'}) — listening on{' '}
                  <span className="text-sky-400">ws://&lt;host&gt;/ocpp/{selectedChargerCode}</span>
                </div>
                <div className="text-slate-500">
                  No frames recorded yet. Connect the physical charger or an external OCPP client to{' '}
                  <span className="text-slate-300">
                    {typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss' : 'ws'}://
                    {typeof window !== 'undefined' ? window.location.host : '<host>'}/ocpp/{selectedChargerCode}
                  </span>
                  .
                </div>
              </div>
            ) : (
              visibleFrames.map((m) => {
                const wire = formatOcppWireFrame({
                  messageType: m.messageType,
                  messageId: m.messageId || '0',
                  action: m.action,
                  status: m.status,
                  payload: m.payload,
                });
                const decoded = decodeOcppFrameMessage(m);
                const isErr = m.messageType === 'CALLERROR' || Boolean(decoded.faultCode);
                const isSelected = selectedFrameId === m.id;

                return (
                  <div
                    key={m.id}
                    onClick={() => setSelectedFrameId(isSelected ? null : m.id)}
                    className={`px-2 py-1 rounded cursor-pointer transition-colors flex items-start gap-2 ${
                      isSelected
                        ? 'bg-slate-800/95 ring-1 ring-sky-500/60'
                        : isErr
                          ? 'bg-red-950/35 hover:bg-red-950/55'
                          : 'hover:bg-slate-800/60'
                    }`}
                  >
                    <span className="text-slate-500 shrink-0 select-none">
                      {formatTerminalClock(m.createdAt)}
                    </span>
                    <span
                      className={`shrink-0 font-semibold ${
                        m.direction === 'INCOMING' ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {m.direction === 'INCOMING' ? 'CP→CSMS' : 'CSMS→CP'}
                    </span>
                    <span
                      className={`shrink-0 ${
                        m.messageType === 'CALLERROR'
                          ? 'text-red-400 font-bold'
                          : m.messageType === 'CALLRESULT'
                            ? 'text-sky-400'
                            : 'text-violet-300'
                      }`}
                    >
                      [{m.messageType}]
                    </span>
                    <span className="text-white font-semibold shrink-0">{m.action}</span>
                    {decoded.faultCode && (
                      <span className="shrink-0 px-1.5 py-0.2 rounded bg-red-600/30 border border-red-500/50 text-red-300 text-[10px]">
                        FAULT:{decoded.faultCode}
                      </span>
                    )}
                    <span className="text-slate-400 truncate flex-1">{wire}</span>
                  </div>
                );
              })
            )}
            <div ref={terminalEndRef} />
          </div>

          {/* Click-to-Inspect Frame Meaning Bar inside Terminal */}
          {selectedFrame && selectedFrameDecoded && (
            <div className="border-t border-slate-800 bg-[#0F172A] px-4 py-3 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-mono">
                  <span className="text-sky-400 font-semibold">{selectedFrame.action}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-400">{formatNst(selectedFrame.createdAt)}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-400">OCPP {selectedFrame.protocolVersion}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyFrame(selectedFrame)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-700 text-[11px] text-slate-300 hover:bg-slate-800"
                >
                  {copiedId === selectedFrame.id ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" /> Copy Wire Frame
                    </>
                  )}
                </button>
              </div>
              <div className="text-slate-200 leading-relaxed">
                <span className="text-slate-400 font-semibold">Message Meaning: </span>
                {selectedFrameDecoded.summary}
                {selectedFrameDecoded.faultRef && (
                  <span className="block text-amber-300 mt-1">
                    Technician Note: {selectedFrameDecoded.faultRef.actionNote}
                  </span>
                )}
              </div>
              <pre className="p-2.5 rounded bg-[#090E1A] border border-slate-800 text-[11px] font-mono text-emerald-300/90 overflow-x-auto max-h-40">
                {JSON.stringify(selectedFrame.payload, null, 2)}
              </pre>
            </div>
          )}

          {/* 3. Bottom Date & Time Range OCPP Log Download Bar */}
          <div className="border-t border-slate-800 bg-[#111827] px-4 py-3 flex flex-wrap items-end justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-end gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">From Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={exportFrom}
                  onChange={(e) => setExportFrom(e.target.value)}
                  className="px-2.5 py-1.5 rounded-md border border-slate-700 bg-[#090E1A] text-slate-100 font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-red-500"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">To Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={exportTo}
                  onChange={(e) => setExportTo(e.target.value)}
                  className="px-2.5 py-1.5 rounded-md border border-slate-700 bg-[#090E1A] text-slate-100 font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-red-500"
                />
              </div>

              <div className="flex items-center gap-1 pb-0.5">
                {[
                  { label: '1h', hours: 1 },
                  { label: '24h', hours: 24 },
                  { label: '7d', hours: 168 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyQuickRange(preset.hours)}
                    className="px-2 py-1.5 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-[11px] font-mono text-slate-300"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">OCPP Export Format</label>
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'log' | 'jsonl' | 'csv')}
                  className="px-2.5 py-1.5 rounded-md border border-slate-700 bg-[#090E1A] text-slate-100 text-[11px] focus:outline-none focus:ring-1 focus:ring-red-500"
                >
                  <option value="log">OCPP-J Diagnostic Log (.log)</option>
                  <option value="jsonl">OCPP JSON Lines (.jsonl)</option>
                  <option value="csv">OCPP CSV Audit (.csv)</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              disabled={!selectedChargerCode || downloading}
              onClick={handleDownloadLogs}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold text-xs transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloading ? 'Preparing OCPP Log...' : 'Download OCPP Logs'}</span>
            </button>
          </div>
        </div>

        {exportBanner && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center gap-2 ${
              exportBanner.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
            }`}
          >
            {exportBanner.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{exportBanner.text}</span>
          </div>
        )}
      </div>

      {/* 4. Bottom Panel A: Detected Fault Codes & Decoded Messages from Selected Charger */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>
                Charger Fault Codes &amp; Message Notes
                {selectedChargerCode ? ` — ${selectedChargerCode}` : ''}
              </span>
            </h3>
          </div>
          <span className="font-mono text-xs text-slate-500">
            {detectedChargerFaults.length} fault / error event(s)
          </span>
        </div>

        <div className="p-4">
          {!selectedChargerCode ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">
              Select a Charger ID above to inspect its live fault codes and decoded charger messages.
            </div>
          ) : detectedChargerFaults.length === 0 ? (
            <div className="flex items-center gap-2.5 p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/70 text-xs text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                No fault codes or CALLERROR frames detected for{' '}
                <strong className="font-mono">{selectedChargerCode}</strong> in the current terminal
                buffer. Click any line in the terminal above to decode its OCPP message meaning.
              </span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                    <th className="py-2.5 px-3 font-medium">Time (NST)</th>
                    <th className="py-2.5 px-3 font-medium">Fault / Error Code</th>
                    <th className="py-2.5 px-3 font-medium">Severity</th>
                    <th className="py-2.5 px-3 font-medium">Meaning of Charger Message</th>
                    <th className="py-2.5 px-3 font-medium">Diagnostic Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {detectedChargerFaults.map((item) => (
                    <tr
                      key={item.frame.id}
                      onClick={() => setSelectedFrameId(item.frame.id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                    >
                      <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                        {formatNst(item.frame.createdAt)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-bold text-red-700 dark:text-red-400">
                          {item.faultCode}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">
                          {item.frame.action} ({item.frame.messageType})
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-semibold">
                        <span
                          className={
                            item.severity === 'CRITICAL'
                              ? 'text-red-700 dark:text-red-400'
                              : item.severity === 'WARNING'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-sky-700 dark:text-sky-400'
                          }
                        >
                          {item.severity}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200 max-w-sm">
                        <div>{item.meaning}</div>
                        {item.vendorDetail && (
                          <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                            Charger detail: {item.vendorDetail}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 max-w-xs">
                        {item.actionNote}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* 5. Bottom Panel B: OCPP 1.6J & 2.0.1 Fault Code & Message Reference Guide (Note) */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Info className="w-4 h-4 text-red-600" />
              <span>OCPP 1.6J &amp; 2.0.1 Fault Code Reference</span>
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={faultSearch}
                onChange={(e) => setFaultSearch(e.target.value)}
                placeholder="Search fault code or meaning..."
                className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-52 focus:outline-none focus:ring-2 focus:ring-red-500/30"
              />
            </div>

            <select
              value={faultCategory}
              onChange={(e) => setFaultCategory(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200"
            >
              <option value="ALL">All Categories</option>
              <option value="Hardware / Electrical">Hardware / Electrical</option>
              <option value="Communication / EV">Communication / EV</option>
              <option value="Protocol / RPC">Protocol / RPC</option>
              <option value="Transaction / Safety">Transaction / Safety</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-500">
                <th className="py-2.5 px-4 font-medium">Fault / Error Code</th>
                <th className="py-2.5 px-4 font-medium">Standard</th>
                <th className="py-2.5 px-4 font-medium">Severity</th>
                <th className="py-2.5 px-4 font-medium">Meaning of Charger Message</th>
                <th className="py-2.5 px-4 font-medium">Field / Operator Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredReference.map((ref) => (
                <tr key={ref.code} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                    {ref.code}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {ref.standard}
                  </td>
                  <td className="py-2.5 px-4 font-semibold whitespace-nowrap">
                    <span
                      className={
                        ref.severity === 'CRITICAL'
                          ? 'text-red-700 dark:text-red-400'
                          : ref.severity === 'WARNING'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }
                    >
                      {ref.severity}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-slate-700 dark:text-slate-200">{ref.meaning}</td>
                  <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400">{ref.actionNote}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 6. Collapsible OCPP 1.6J & 2.0.1 Protocol Adapter Coverage */}
      {capabilityMatrix && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowMatrix((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
          >
            <div>
              <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                OCPP 1.6J ({capabilityMatrix.protocol16J.length} Actions) &amp; OCPP 2.0.1 ({capabilityMatrix.protocol201.length} Actions) Protocol Coverage
              </span>
            </div>
            {showMatrix ? (
              <ChevronUp className="w-4 h-4 text-slate-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500" />
            )}
          </button>

          {showMatrix && (
            <div className="p-5 pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div>
                <h4 className="font-display text-xs font-semibold text-slate-500 mb-2">
                  OCPP 1.6J Adapter Actions
                </h4>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {capabilityMatrix.protocol16J.map((row) => (
                    <div key={row.action} className="py-1.5 flex items-center justify-between">
                      <span className="font-mono font-medium">{row.action}</span>
                      <span className="text-slate-500">
                        {row.direction} ·{' '}
                        <span className="text-emerald-700 dark:text-emerald-400">{row.status}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="font-display text-xs font-semibold text-slate-500 mb-2">
                  OCPP 2.0.1 Adapter Actions
                </h4>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {capabilityMatrix.protocol201.map((row) => (
                    <div key={row.action} className="py-1.5 flex items-center justify-between">
                      <span className="font-mono font-medium">{row.action}</span>
                      <span className="text-slate-500">
                        {row.direction} ·{' '}
                        <span className="text-emerald-700 dark:text-emerald-400">{row.status}</span>
                      </span>
                    </div>
                  ))}
                </div>
                <p className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 leading-relaxed">
                  {capabilityMatrix.productionNotes}
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
