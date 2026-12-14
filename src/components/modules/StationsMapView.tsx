import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Plus,
  MapPin,
  X,
  Building2,
  Zap,
  Camera,
  Image as ImageIcon,
  FileDown,
  Video,
  Settings2,
  Activity,
  TrendingUp,
  Clock,
  AlertTriangle,
  Copy,
  Check,
  CheckCircle2,
  Upload,
  Trash2,
  Globe,
  Lock,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { apiFetch } from '../../lib/api';
import { formatNpr, formatNst } from '../../lib/format';
import { useAuth } from '../../context/AuthContext';
import {
  downloadBeautifulStationReport,
  type StationAnalyticsPayload,
} from '../../lib/stationReport';
import { processImageFileToDataUrl } from '../../lib/imageUpload';

export interface StationRow {
  id: string;
  organizationId: string;
  organizationName: string;
  stationCode: string;
  name: string;
  province: string;
  district: string;
  municipality: string;
  address: string;
  latitude: string;
  longitude: string;
  installedCapacityKw: string;
  transformerRatingKva: string;
  gridConnectionDetails: string;
  openingHours: string;
  operatingStatus: string;
  stationManagerName: string;
  imageUrl?: string | null;
  cameraStreamUrl?: string | null;
  cameraLabel?: string | null;
  cameraProtocol?: string | null;
  cameraLocationNote?: string | null;
  installationDate: string;
  electricityPurchaseRateNpr?: string;
  chargerCount: number;
  publicChargerCount?: number;
  privateChargerCount?: number;
  connectorCount: number;
  availableConnectors: number;
  chargingConnectors: number;
  faultedConnectors: number;
  isDemo: boolean;
}

function isSafeBrowserUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isRtspUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'rtsp:' || parsed.protocol === 'rtsps:';
  } catch {
    return false;
  }
}

export const StationsMapView: React.FC<{ globalSearch: string }> = ({ globalSearch }) => {
  const { selectedOrgId, organizations, user, hasPermission } = useAuth();
  const canManageStations = hasPermission('manage_stations');
  const canManageChargers = hasPermission('manage_chargers');
  const [stations, setStations] = useState<StationRow[]>([]);
  const [selectedStationId, setSelectedStationId] = useState<string>('');
  const [selectedChargerId, setSelectedChargerId] = useState<string>('ALL');
  const [period, setPeriod] = useState<'daily' | 'monthly' | 'yearly'>('daily');
  const [mediaMode, setMediaMode] = useState<'image' | 'camera'>('image');

  const [analytics, setAnalytics] = useState<StationAnalyticsPayload | null>(null);
  const [loadingStations, setLoadingStations] = useState(true);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingCamera, setSavingCamera] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [copiedRtsp, setCopiedRtsp] = useState(false);
  const [uploadingCreateImage, setUploadingCreateImage] = useState(false);
  const [uploadingStationImage, setUploadingStationImage] = useState(false);
  const [togglingVisibilityId, setTogglingVisibilityId] = useState<string | null>(null);
  const createImageInputRef = useRef<HTMLInputElement | null>(null);
  const updateImageInputRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState({
    organizationId: '',
    stationCode: '',
    name: '',
    province: 'Bagmati Province',
    district: 'Kathmandu',
    municipality: 'Kathmandu Metropolitan City',
    address: '',
    latitude: '27.7172',
    longitude: '85.3240',
    installedCapacityKw: '240',
    transformerRatingKva: '315',
    gridConnectionDetails: 'NEA 11kV Dedicated Feeder',
    openingHours: '24/7',
    stationManagerName: '',
    electricityPurchaseRateNpr: '10.20',
    imageUrl: '',
    cameraLabel: '',
    cameraProtocol: 'EMBED' as 'EMBED' | 'HLS' | 'MP4' | 'MJPEG' | 'RTSP',
    cameraStreamUrl: '',
    cameraLocationNote: '',
  });

  const [cameraForm, setCameraForm] = useState({
    cameraLabel: '',
    cameraProtocol: 'EMBED' as 'EMBED' | 'HLS' | 'MP4' | 'MJPEG' | 'RTSP',
    cameraStreamUrl: '',
    cameraLocationNote: '',
  });

  const loadStations = useCallback(async () => {
    setLoadingStations(true);
    try {
      const qs = selectedOrgId && selectedOrgId !== 'ALL' ? `?organizationId=${selectedOrgId}` : '';
      const res = await apiFetch<{ stations: StationRow[] }>(`/stations${qs}`);
      setStations(res.stations);
      setSelectedStationId((prev) => {
        if (prev && res.stations.some((s) => s.id === prev)) return prev;
        return res.stations[0]?.id || '';
      });
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to load stations');
    } finally {
      setLoadingStations(false);
    }
  }, [selectedOrgId]);

  useEffect(() => {
    loadStations();
  }, [loadStations]);

  const loadAnalytics = useCallback(async () => {
    if (!selectedStationId) {
      setAnalytics(null);
      return;
    }
    setLoadingAnalytics(true);
    setErrMsg(null);
    try {
      const params = new URLSearchParams();
      params.set('period', period);
      if (selectedChargerId && selectedChargerId !== 'ALL') {
        params.set('chargerId', selectedChargerId);
      }
      const res = await apiFetch<StationAnalyticsPayload>(
        `/stations/${selectedStationId}/analytics?${params.toString()}`
      );
      setAnalytics(res);
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to load station analytics');
    } finally {
      setLoadingAnalytics(false);
    }
  }, [selectedStationId, selectedChargerId, period]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  // Filter station dropdown options if global search is active
  const visibleStationOptions = stations.filter((s) => {
    if (!globalSearch.trim()) return true;
    const q = globalSearch.toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      s.stationCode.toLowerCase().includes(q) ||
      s.district.toLowerCase().includes(q) ||
      s.province.toLowerCase().includes(q)
    );
  });

  const handleStationSelect = (nextId: string) => {
    setSelectedStationId(nextId);
    setSelectedChargerId('ALL');
    setMediaMode('image');
  };

  const openCameraEditor = () => {
    const st = analytics?.station;
    setCameraForm({
      cameraLabel: st?.cameraLabel || 'Main Canopy Live Camera',
      cameraProtocol: (st?.cameraProtocol as 'EMBED' | 'HLS' | 'MP4' | 'MJPEG' | 'RTSP') || 'EMBED',
      cameraStreamUrl: st?.cameraStreamUrl || '',
      cameraLocationNote: st?.cameraLocationNote || '',
    });
    setCameraModalOpen(true);
  };

  const handleSaveCamera = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStationId) return;
    setSavingCamera(true);
    setErrMsg(null);
    try {
      await apiFetch(`/stations/${selectedStationId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          cameraLabel: cameraForm.cameraLabel.trim() || null,
          cameraProtocol: cameraForm.cameraProtocol,
          cameraStreamUrl: cameraForm.cameraStreamUrl.trim() || null,
          cameraLocationNote: cameraForm.cameraLocationNote.trim() || null,
        }),
      });
      setCameraModalOpen(false);
      setStatusToast('Live camera configuration saved for this station.');
      await Promise.all([loadStations(), loadAnalytics()]);
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to save live camera details');
    } finally {
      setSavingCamera(false);
    }
  };

  const handleCreateImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingCreateImage(true);
    setErrMsg(null);
    try {
      const dataUrl = await processImageFileToDataUrl(file);
      setForm((prev) => ({ ...prev, imageUrl: dataUrl }));
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to process station image');
    } finally {
      setUploadingCreateImage(false);
    }
  };

  const handleQuickStationImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedStationId) return;
    setUploadingStationImage(true);
    setErrMsg(null);
    try {
      const dataUrl = await processImageFileToDataUrl(file);
      await apiFetch(`/stations/${selectedStationId}`, {
        method: 'PATCH',
        body: JSON.stringify({ imageUrl: dataUrl }),
      });
      setStatusToast('Station photo uploaded successfully.');
      await Promise.all([loadStations(), loadAnalytics()]);
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to upload station photo');
    } finally {
      setUploadingStationImage(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrMsg(null);
    try {
      const createdRes = await apiFetch<{ station: StationRow }>('/stations', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          organizationId: form.organizationId || user?.organizationId || organizations[0]?.id,
          imageUrl: form.imageUrl.trim() || null,
          cameraStreamUrl: form.cameraStreamUrl.trim() || null,
          cameraLabel: form.cameraLabel.trim() || null,
          cameraProtocol: form.cameraStreamUrl.trim() ? form.cameraProtocol : null,
          cameraLocationNote: form.cameraLocationNote.trim() || null,
        }),
      });
      setCreateOpen(false);
      setForm({
        ...form,
        stationCode: '',
        name: '',
        address: '',
        stationManagerName: '',
        imageUrl: '',
        cameraLabel: '',
        cameraStreamUrl: '',
        cameraLocationNote: '',
      });
      await loadStations();
      if (createdRes.station?.id) {
        setSelectedStationId(createdRes.station.id);
        setSelectedChargerId('ALL');
      }
      setStatusToast(`Charging station "${createdRes.station?.stationCode || ''}" registered successfully.`);
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to create station');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadReport = () => {
    if (!analytics) return;
    const filename = downloadBeautifulStationReport(analytics);
    setStatusToast(`Downloaded executive station report: ${filename}`);
  };

  const handleSetChargerVisibility = async (
    chargerId: string,
    chargerCode: string,
    isPublic: boolean
  ) => {
    setTogglingVisibilityId(chargerId);
    setErrMsg(null);
    try {
      await apiFetch(`/chargers/${chargerId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isPublic }),
      });
      setStatusToast(
        isPublic
          ? `Charger ${chargerCode} is now PUBLIC — visible in the mobile app and ready for driver commands.`
          : `Charger ${chargerCode} is now PRIVATE — hidden from public mobile app access.`
      );
      await Promise.all([loadStations(), loadAnalytics()]);
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to update charger visibility');
    } finally {
      setTogglingVisibilityId(null);
    }
  };

  const handleSetScopeVisibility = async (isPublic: boolean) => {
    if (!selectedStationId || !analytics) return;
    if (selectedChargerId !== 'ALL') {
      const target = analytics.chargers.find((c) => c.id === selectedChargerId);
      if (target) {
        await handleSetChargerVisibility(target.id, target.chargerCode, isPublic);
      }
      return;
    }

    if (analytics.chargers.length === 0) {
      setErrMsg('Register at least one charger at this station before setting mobile app visibility.');
      return;
    }

    setTogglingVisibilityId('STATION_ALL');
    setErrMsg(null);
    try {
      const res = await apiFetch<{ updatedCount: number }>(
        `/stations/${selectedStationId}/chargers-visibility`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isPublic }),
        }
      );
      setStatusToast(
        isPublic
          ? `All ${res.updatedCount} station charger(s) are now PUBLIC — available on the mobile app for connection & remote commands.`
          : `All ${res.updatedCount} station charger(s) are now PRIVATE — removed from public mobile app discovery.`
      );
      await Promise.all([loadStations(), loadAnalytics()]);
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to update station visibility');
    } finally {
      setTogglingVisibilityId(null);
    }
  };

  const st = analytics?.station || null;
  const kpis = analytics?.kpis || null;
  const series = analytics?.series || [];
  const stationChargers = analytics?.chargers || [];
  const displayedChargers =
    selectedChargerId === 'ALL'
      ? stationChargers
      : stationChargers.filter((c) => c.id === selectedChargerId);
  const selectedChargerObj =
    selectedChargerId !== 'ALL'
      ? stationChargers.find((c) => c.id === selectedChargerId) || null
      : null;
  const publicChargerCount = stationChargers.filter((c) => Boolean(c.isPublic)).length;
  const privateChargerCount = stationChargers.length - publicChargerCount;
  const isScopePublicActive = selectedChargerObj
    ? Boolean(selectedChargerObj.isPublic)
    : stationChargers.length > 0 && publicChargerCount === stationChargers.length;
  const isScopePrivateActive = selectedChargerObj
    ? !selectedChargerObj.isPublic
    : stationChargers.length > 0 && publicChargerCount === 0;

  const periodHeading =
    period === 'daily'
      ? 'Daily (Last 14 Days)'
      : period === 'monthly'
        ? 'Monthly (Last 12 Months)'
        : 'Yearly (Last 5 Years)';

  const renderLiveCameraViewer = () => {
    const camUrl = st?.cameraStreamUrl?.trim() || '';
    const proto = st?.cameraProtocol || 'EMBED';

    if (!camUrl) {
      return (
        <div className="h-[300px] sm:h-[340px] w-full bg-[#090E1A] flex flex-col items-center justify-center p-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center text-slate-400">
            <Video className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-sm">
            <p className="text-sm font-semibold text-white">No Live Camera Configured Yet</p>
            <p className="text-xs text-slate-400">
              Add an HTTPS embed player, HLS/MP4 video feed, MJPEG camera snapshot URL, or RTSP stream for{' '}
              <span className="text-slate-200 font-medium">{st?.name}</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={openCameraEditor}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Add Live Camera Feed</span>
          </button>
        </div>
      );
    }

    if (proto === 'RTSP' || isRtspUrl(camUrl)) {
      return (
        <div className="h-[300px] sm:h-[340px] w-full bg-[#090E1A] flex flex-col justify-between p-5 text-slate-200">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-mono text-emerald-400 font-semibold">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              RTSP CAMERA REGISTERED
            </span>
            <span className="font-mono text-[11px] text-slate-400">{st?.cameraLabel || 'Site CCTV'}</span>
          </div>

          <div className="my-auto text-center space-y-3 max-w-md mx-auto">
            <Video className="w-8 h-8 text-red-500 mx-auto" />
            <p className="text-xs text-slate-300">
              Native RTSP streams require an NVR/VLC client or a WebRTC/HLS gateway URL for direct browser playback.
            </p>
            <div className="flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-[11px] font-mono text-slate-200">
              <span className="truncate flex-1 text-left">{camUrl}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(camUrl).catch(() => {});
                  setCopiedRtsp(true);
                  setTimeout(() => setCopiedRtsp(false), 1500);
                }}
                className="inline-flex items-center gap-1 text-emerald-400 hover:underline shrink-0"
              >
                {copiedRtsp ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedRtsp ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-400 border-t border-slate-800 pt-2.5">
            <span className="truncate">{st?.cameraLocationNote || 'Site security & charging bay monitor'}</span>
            <button
              type="button"
              onClick={openCameraEditor}
              className="text-slate-200 hover:text-white underline shrink-0 ml-2"
            >
              Edit Camera
            </button>
          </div>
        </div>
      );
    }

    if (!isSafeBrowserUrl(camUrl)) {
      return (
        <div className="h-[300px] sm:h-[340px] w-full bg-[#090E1A] flex items-center justify-center p-6 text-center text-xs text-amber-300">
          Invalid camera stream URL scheme. Please update the station camera with an http:// or https:// URL.
        </div>
      );
    }

    return (
      <div className="relative h-[300px] sm:h-[340px] w-full bg-[#090E1A] overflow-hidden">
        {proto === 'MJPEG' ? (
          <img
            src={camUrl}
            alt={st?.cameraLabel || 'Station Live Camera'}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : proto === 'MP4' || proto === 'HLS' ? (
          <video
            src={camUrl}
            controls
            autoPlay
            muted
            playsInline
            className="w-full h-full object-cover bg-black"
          />
        ) : (
          <iframe
            src={camUrl}
            title={st?.cameraLabel || 'Station Live Camera'}
            sandbox="allow-scripts allow-same-origin allow-presentation"
            allow="autoplay; fullscreen"
            className="w-full h-full border-0"
          />
        )}

        <div className="absolute top-3 left-3 flex items-center gap-2 bg-slate-950/80 text-white px-2.5 py-1 rounded-md text-[11px] font-mono backdrop-blur-xs">
          <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
          <span>LIVE CAM</span>
          <span className="text-slate-400">·</span>
          <span>{st?.cameraLabel || 'Station Feed'}</span>
        </div>

        <button
          type="button"
          onClick={openCameraEditor}
          className="absolute top-3 right-3 inline-flex items-center gap-1 bg-slate-950/80 hover:bg-slate-900 text-slate-100 px-2.5 py-1 rounded-md text-[11px] font-medium backdrop-blur-xs"
        >
          <Settings2 className="w-3 h-3" />
          <span>Edit Feed</span>
        </button>

        {st?.cameraLocationNote && (
          <div className="absolute bottom-3 left-3 right-3 bg-slate-950/75 text-slate-200 px-3 py-1.5 rounded-md text-[11px] truncate backdrop-blur-xs">
            {st.cameraLocationNote}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Charging Station Monitor &amp; Analytics
        </h1>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={!analytics}
            onClick={handleDownloadReport}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <FileDown className="w-4 h-4 text-red-600" />
            <span>Download Station Report</span>
          </button>

          {canManageStations && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Charging Station</span>
            </button>
          )}
        </div>
      </div>

      {errMsg && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
          <span>{errMsg}</span>
          <button type="button" onClick={() => setErrMsg(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {statusToast && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {statusToast}
          </span>
          <button type="button" onClick={() => setStatusToast(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Dropdown Selection Controls: Station + Charger + Daily/Monthly/Yearly */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 text-xs">
          <div className="md:col-span-5">
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              1. Charging Station
            </label>
            <select
              value={selectedStationId}
              onChange={(e) => handleStationSelect(e.target.value)}
              disabled={loadingStations || visibleStationOptions.length === 0}
              className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500/30"
            >
              {visibleStationOptions.length === 0 ? (
                <option value="">No stations available</option>
              ) : (
                visibleStationOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.stationCode} — {s.name} ({s.district})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="md:col-span-4">
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              2. Station Charger
            </label>
            <select
              value={selectedChargerId}
              onChange={(e) => setSelectedChargerId(e.target.value)}
              disabled={!analytics}
              className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-red-500/30"
            >
              <option value="ALL">All Station Chargers ({stationChargers.length})</option>
              {stationChargers.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.chargerCode} · {Number(ch.ratedDcOutputKw)}kW · {ch.isPublic ? 'PUBLIC' : 'PRIVATE'} ·{' '}
                  {ch.wsConnected ? 'LIVE' : ch.communicationStatus}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              3. Data Period
            </label>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as 'daily' | 'monthly' | 'yearly')}
              className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500/30"
            >
              <option value="daily">Daily Data (14 Days)</option>
              <option value="monthly">Monthly Data (12 Months)</option>
              <option value="yearly">Yearly Data (5 Years)</option>
            </select>
          </div>
        </div>
      </div>

      {loadingAnalytics && !analytics ? (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-xs text-slate-500">
          Loading station visual feed, hardware status, and {period} analytics...
        </div>
      ) : !analytics || !st || !kpis ? (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-xs text-slate-500">
          Select a charging station from the dropdown above or register a new station to view analytics.
        </div>
      ) : (
        <>
          {/* Station Visual Panel (Image <-> Live Camera Switch) + Site Details & Status */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-red-600 dark:text-red-400">
                      {st.stationCode}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                      {st.name}
                    </h2>
                  </div>
                </div>

                {/* Switch Button between Station Image and Live Camera */}
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 shrink-0">
                  <button
                    type="button"
                    onClick={() => setMediaMode('image')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                      mediaMode === 'image'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Station Image</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMediaMode('camera')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                      mediaMode === 'camera'
                        ? 'bg-red-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Live Camera</span>
                  </button>
                </div>
              </div>

              {mediaMode === 'image' ? (
                <div className="relative h-[300px] sm:h-[340px] w-full bg-[#090E1A] overflow-hidden">
                  <input
                    ref={updateImageInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleQuickStationImageUpload}
                    className="hidden"
                  />
                  {st.imageUrl ? (
                    <>
                      <img
                        src={st.imageUrl}
                        alt={st.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/15 to-transparent" />
                      <div className="absolute top-3 left-3 flex items-center gap-2">
                        <span
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold tracking-wide ${
                            st.operatingStatus === 'OPERATIONAL'
                              ? 'bg-emerald-600 text-white'
                              : st.operatingStatus === 'MAINTENANCE'
                                ? 'bg-amber-600 text-white'
                                : 'bg-red-600 text-white'
                          }`}
                        >
                          {st.operatingStatus}
                        </span>
                        <span className="px-2.5 py-1 rounded-md text-[11px] font-mono bg-slate-950/75 text-white backdrop-blur-xs">
                          Live Output: {kpis.livePowerKw.toFixed(1)} kW
                        </span>
                      </div>
                      {canManageStations && (
                        <button
                          type="button"
                          disabled={uploadingStationImage}
                          onClick={() => updateImageInputRef.current?.click()}
                          className="absolute top-3 right-3 inline-flex items-center gap-1.5 bg-slate-950/80 hover:bg-slate-900 text-slate-100 px-2.5 py-1.5 rounded-md text-[11px] font-medium backdrop-blur-xs cursor-pointer disabled:opacity-60"
                        >
                          <Upload className="w-3 h-3 text-red-400" />
                          <span>{uploadingStationImage ? 'Uploading...' : 'Change Image'}</span>
                        </button>
                      )}
                      <div className="absolute bottom-3.5 left-4 right-4 flex flex-wrap items-end justify-between gap-2 text-white">
                        <div>
                          <div className="text-xs font-medium text-slate-200 flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-red-400 shrink-0" />
                            <span>
                              {st.address} ({st.municipality}, {st.district})
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-300 mt-0.5">
                            {st.province} · GPS {Number(st.latitude).toFixed(4)}°N, {Number(st.longitude).toFixed(4)}°E
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setMediaMode('camera')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950/80 hover:bg-slate-900 border border-white/20 text-xs font-medium text-white backdrop-blur-xs"
                        >
                          <Camera className="w-3.5 h-3.5 text-red-400" />
                          <span>Switch to Live Camera</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center space-y-3">
                      <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center text-slate-400">
                        <ImageIcon className="w-6 h-6" />
                      </div>
                      <div className="space-y-1 max-w-sm">
                        <p className="text-sm font-semibold text-white">No Station Image Uploaded</p>
                      </div>
                      {canManageStations && (
                        <button
                          type="button"
                          disabled={uploadingStationImage}
                          onClick={() => updateImageInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{uploadingStationImage ? 'Uploading...' : 'Add Station Image'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                renderLiveCameraViewer()
              )}
            </div>

            {/* Right: Station Profile, Electrical Specs & Live Hardware Status */}
            <div className="lg:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      Station Details &amp; Live Status
                    </h3>
                    <p className="text-xs text-slate-500">{st.organizationName}</p>
                  </div>

                  {/* Mobile App Access Toggle: Public vs Private */}
                  {canManageChargers && (
                    <div
                      className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 shrink-0"
                      role="group"
                      aria-label="Mobile App Visibility"
                    >
                      <button
                        type="button"
                        disabled={
                          stationChargers.length === 0 || togglingVisibilityId !== null
                        }
                        onClick={() => handleSetScopeVisibility(true)}
                        title={
                          selectedChargerObj
                            ? `Make ${selectedChargerObj.chargerCode} Public on the Mobile App`
                            : 'Make all chargers at this station Public on the Mobile App'
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          isScopePublicActive
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400'
                        }`}
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Public</span>
                      </button>
                      <button
                        type="button"
                        disabled={
                          stationChargers.length === 0 || togglingVisibilityId !== null
                        }
                        onClick={() => handleSetScopeVisibility(false)}
                        title={
                          selectedChargerObj
                            ? `Make ${selectedChargerObj.chargerCode} Private (hidden from Mobile App)`
                            : 'Make all chargers at this station Private (hidden from Mobile App)'
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          isScopePrivateActive
                            ? 'bg-slate-900 dark:bg-red-600 text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>Private</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-500">Installed Capacity</div>
                    <div className="font-mono font-bold text-sm text-slate-900 dark:text-white mt-0.5">
                      {Number(st.installedCapacityKw)} kW
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-500">Transformer Rating</div>
                    <div className="font-mono font-bold text-sm text-slate-900 dark:text-white mt-0.5">
                      {Number(st.transformerRatingKva)} kVA
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-500">Station Manager</div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                      {st.stationManagerName}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-500">Electricity Rate</div>
                    <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                      NPR {Number(st.electricityPurchaseRateNpr).toFixed(2)} / kWh
                    </div>
                  </div>
                </div>

                <div className="text-xs space-y-1.5 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Grid / Solar / BESS</span>
                    <span className="font-medium text-slate-800 dark:text-slate-200 text-right truncate max-w-[230px]" title={st.gridConnectionDetails}>
                      {st.gridConnectionDetails}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Operating Hours</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">{st.openingHours}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Commissioned</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">{st.installationDate}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Mobile App Access</span>
                    <span
                      className={`font-semibold ${
                        selectedChargerObj
                          ? selectedChargerObj.isPublic
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-600 dark:text-slate-400'
                          : publicChargerCount > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {stationChargers.length === 0
                        ? 'No chargers registered'
                        : selectedChargerObj
                          ? selectedChargerObj.isPublic
                            ? `${selectedChargerObj.chargerCode}: Public (Live on Mobile App)`
                            : `${selectedChargerObj.chargerCode}: Private (Hidden)`
                          : `${publicChargerCount} Public · ${privateChargerCount} Private`}
                    </span>
                  </div>
                </div>
              </div>

              {/* Connector Live Availability Bar */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-2 text-center text-xs">
                <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40">
                  <div className="font-mono font-bold text-base text-emerald-700 dark:text-emerald-400">
                    {kpis.availableConnectors}
                  </div>
                  <div className="text-[11px] text-emerald-800 dark:text-emerald-300">Available</div>
                </div>
                <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40">
                  <div className="font-mono font-bold text-base text-amber-700 dark:text-amber-400">
                    {kpis.chargingConnectors}
                  </div>
                  <div className="text-[11px] text-amber-800 dark:text-amber-300">Charging</div>
                </div>
                <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/40">
                  <div className="font-mono font-bold text-base text-red-700 dark:text-red-400">
                    {kpis.faultedConnectors}
                  </div>
                  <div className="text-[11px] text-red-800 dark:text-red-300">Faulted</div>
                </div>
              </div>
            </div>
          </div>

          {/* 5-Card KPI Strip for Selected Station / Charger / Period */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] font-medium text-slate-500">Energy Consumed ({period})</div>
              <div className="font-mono text-xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {kpis.totalEnergyKwh.toFixed(1)} <span className="text-xs font-normal text-slate-500">kWh</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Avg {kpis.avgSessionKwh.toFixed(1)} kWh / session
              </div>
            </div>

            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] font-medium text-slate-500">Gross Revenue ({period})</div>
              <div className="font-mono text-xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {formatNpr(kpis.totalRevenueNpr)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {kpis.sessionCount} billed sessions
              </div>
            </div>

            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] font-medium text-slate-500">Net Margin ({period})</div>
              <div className="font-mono text-xl font-bold text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
                {formatNpr(kpis.netMarginNpr)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Energy Cost: {formatNpr(kpis.electricityCostNpr)}
              </div>
            </div>

            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] font-medium text-slate-500">Active / Total Sessions</div>
              <div className="font-mono text-xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {kpis.activeSessions} <span className="text-xs font-normal text-slate-500">live / {kpis.sessionCount}</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Live Draw: {kpis.livePowerKw.toFixed(1)} kW
              </div>
            </div>

            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 col-span-2 lg:col-span-1">
              <div className="text-[11px] font-medium text-slate-500">Online Chargers</div>
              <div className="font-mono text-xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {kpis.onlineChargers} / {kpis.totalChargers}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {kpis.totalConnectors} connectors monitored
              </div>
            </div>
          </div>

          {/* Analytics Graphs Row: Energy Consumption + Revenue & Net Margin */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Graph 1: Energy Consumption */}
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Zap className="w-4 h-4 text-red-600" />
                    <span>Energy Consumption (kWh)</span>
                  </h3>
                  <p className="text-xs text-slate-500">{periodHeading}</p>
                </div>
                <span className="font-mono text-xs font-semibold text-red-600 dark:text-red-400">
                  {kpis.totalEnergyKwh.toFixed(1)} kWh
                </span>
              </div>

              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={series} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="stationEnergyGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#DC2626" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="#DC2626" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" strokeOpacity={0.2} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#64748B" />
                    <YAxis tick={{ fontSize: 11 }} stroke="#64748B" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        border: '1px solid #334155',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#F8FAFC',
                      }}
                      formatter={(val: unknown) => [`${Number(val).toFixed(2)} kWh`, 'Energy']}
                    />
                    <Area
                      type="monotone"
                      dataKey="energyKwh"
                      name="Energy (kWh)"
                      stroke="#DC2626"
                      strokeWidth={2.2}
                      fill="url(#stationEnergyGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Graph 2: Revenue, Electricity Cost & Net Margin */}
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-emerald-600" />
                    <span>Revenue, Cost &amp; Net Margin (NPR)</span>
                  </h3>
                  <p className="text-xs text-slate-500">{periodHeading}</p>
                </div>
                <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  {formatNpr(kpis.totalRevenueNpr)}
                </span>
              </div>

              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={series} margin={{ top: 8, right: 10, left: -4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" strokeOpacity={0.2} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#64748B" />
                    <YAxis tick={{ fontSize: 11 }} stroke="#64748B" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        border: '1px solid #334155',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#F8FAFC',
                      }}
                      formatter={(val: unknown, name: unknown) => [formatNpr(Number(val)), String(name)]}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="revenueNpr" name="Gross Revenue" fill="#059669" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="electricityCostNpr" name="Electricity Cost" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                    <Line
                      type="monotone"
                      dataKey="netMarginNpr"
                      name="Net Margin"
                      stroke="#F59E0B"
                      strokeWidth={2.2}
                      dot={{ r: 3 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Sessions Chart + Selected Charger Hardware Status */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Graph 3: Charging Sessions Volume */}
            <div className="lg:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Activity className="w-4 h-4 text-sky-600" />
                    <span>Charging Sessions Volume</span>
                  </h3>
                  <p className="text-xs text-slate-500">{periodHeading}</p>
                </div>
                <span className="font-mono text-xs text-slate-500">{kpis.sessionCount} total</span>
              </div>
              <div className="h-[230px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series} margin={{ top: 8, right: 10, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" strokeOpacity={0.2} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#64748B" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#64748B" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        border: '1px solid #334155',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#F8FAFC',
                      }}
                    />
                    <Bar dataKey="sessions" name="Sessions" fill="#0284C7" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Selected Charger(s) Live Status & Connector Details */}
            <div className="lg:col-span-7 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-red-600" />
                  <span>
                    {selectedChargerId === 'ALL'
                      ? `Station Chargers & Connectors (${displayedChargers.length})`
                      : `Selected Charger Status — ${displayedChargers[0]?.chargerCode || ''}`}
                  </span>
                </h3>
              </div>

              {displayedChargers.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center">
                  No chargers registered at this station yet.
                </div>
              ) : (
                <div className="space-y-3 max-h-[260px] overflow-y-auto pr-1">
                  {displayedChargers.map((ch) => (
                    <div
                      key={ch.id}
                      className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            {ch.chargerCode}
                          </span>{' '}
                          <span className="text-slate-500">
                            · {ch.manufacturer} {ch.model} · OCPP {ch.ocppVersion} · {Number(ch.ratedDcOutputKw)} kW
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5 font-mono">
                          {/* Per-Charger Public / Private Mobile App Toggle */}
                          {canManageChargers ? (
                            <div className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-sans">
                              <button
                                type="button"
                                disabled={togglingVisibilityId !== null}
                                onClick={() => handleSetChargerVisibility(ch.id, ch.chargerCode, true)}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                                  ch.isPublic
                                    ? 'bg-emerald-600 text-white'
                                    : 'text-slate-500 dark:text-slate-400 hover:text-emerald-600'
                                }`}
                              >
                                <Globe className="w-3 h-3" />
                                <span>Public</span>
                              </button>
                              <button
                                type="button"
                                disabled={togglingVisibilityId !== null}
                                onClick={() => handleSetChargerVisibility(ch.id, ch.chargerCode, false)}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                                  !ch.isPublic
                                    ? 'bg-slate-900 dark:bg-red-600 text-white'
                                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                }`}
                              >
                                <Lock className="w-3 h-3" />
                                <span>Private</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] font-sans text-slate-500">
                              {ch.isPublic ? 'Public' : 'Private'}
                            </span>
                          )}
                          <span className="text-slate-600 dark:text-slate-300">
                            {ch.totalEnergyKwh.toFixed(1)} kWh · {formatNpr(ch.totalRevenueNpr)}
                          </span>
                          <span
                            className={`font-bold ${
                              ch.wsConnected || ch.communicationStatus === 'ONLINE'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : ch.communicationStatus === 'FAULTED'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {ch.wsConnected ? 'WS LIVE' : ch.communicationStatus}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        {ch.connectors.map((cn) => (
                          <div
                            key={cn.id}
                            className="px-3 py-2 rounded-md bg-slate-50 dark:bg-slate-900/70 flex items-center justify-between"
                          >
                            <span className="font-mono text-slate-800 dark:text-slate-200">
                              #{cn.connectorNumber} {cn.connectorType} ({Number(cn.maxPowerKw)} kW)
                            </span>
                            <span
                              className={`font-semibold ${
                                cn.operationalStatus === 'AVAILABLE'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : cn.operationalStatus === 'CHARGING'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-red-700 dark:text-red-400'
                              }`}
                            >
                              {cn.operationalStatus === 'CHARGING'
                                ? `${Number(cn.currentPowerKw).toFixed(1)} kW`
                                : cn.operationalStatus}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Recent Sessions & Active Faults for Selected Scope */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-slate-500" />
                  <span>Recent Charging Sessions ({analytics.recentSessions.length})</span>
                </h3>
              </div>
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                      <th className="py-2.5 px-4 font-medium">Start Time (NST)</th>
                      <th className="py-2.5 px-4 font-medium text-right">Energy</th>
                      <th className="py-2.5 px-4 font-medium text-right">Revenue</th>
                      <th className="py-2.5 px-4 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {analytics.recentSessions.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="p-6 text-center text-slate-500">
                          No charging sessions recorded for this selection yet.
                        </td>
                      </tr>
                    ) : (
                      analytics.recentSessions.slice(0, 10).map((s) => (
                        <tr key={s.id}>
                          <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                            {formatNst(s.startTime)}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-right">
                            {Number(s.energyDeliveredKwh).toFixed(2)} kWh
                          </td>
                          <td className="py-2.5 px-4 font-mono font-semibold text-right">
                            {formatNpr(s.totalAmountNpr)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-semibold">
                            <span
                              className={
                                s.status === 'ACTIVE'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }
                            >
                              {s.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span>Station Faults</span>
                </h3>
              </div>
              <div className="p-4 space-y-3 max-h-64 overflow-y-auto text-xs">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">
                    Fault Alerts ({analytics.faults.length})
                  </div>
                  {analytics.faults.length === 0 ? (
                    <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400">
                      No active or recent faults logged for this selection.
                    </div>
                  ) : (
                    analytics.faults.slice(0, 6).map((f) => (
                      <div
                        key={f.id}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-0.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-red-700 dark:text-red-400">
                            {f.faultCode}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {f.severity} · {f.status}
                          </span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-300">{f.description}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Quick Configure Live Camera Modal */}
      {cameraModalOpen && st && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Camera className="w-4 h-4 text-red-600" />
                <span>Live Camera Settings — {st.stationCode}</span>
              </h3>
              <button
                type="button"
                onClick={() => setCameraModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCamera} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium mb-1">Camera Label / Name</label>
                <input
                  value={cameraForm.cameraLabel}
                  onChange={(e) => setCameraForm({ ...cameraForm, cameraLabel: e.target.value })}
                  placeholder="Main Canopy PTZ Camera"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Stream Protocol / Feed Type</label>
                <select
                  value={cameraForm.cameraProtocol}
                  onChange={(e) =>
                    setCameraForm({
                      ...cameraForm,
                      cameraProtocol: e.target.value as 'EMBED' | 'HLS' | 'MP4' | 'MJPEG' | 'RTSP',
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="EMBED">Web Player / Embed URL (HTTPS iframe)</option>
                  <option value="HLS">HLS Live Stream (.m3u8)</option>
                  <option value="MP4">Direct Video Stream (.mp4 / .webm)</option>
                  <option value="MJPEG">MJPEG / Live Snapshot URL</option>
                  <option value="RTSP">RTSP IP Camera URL (rtsp://)</option>
                </select>
              </div>

              <div>
                <label className="block font-medium mb-1">Live Camera Stream URL</label>
                <input
                  value={cameraForm.cameraStreamUrl}
                  onChange={(e) => setCameraForm({ ...cameraForm, cameraStreamUrl: e.target.value })}
                  placeholder="https://camera-gateway.primerenewables.com.np/embed/ktm-01"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Supports https://, http://, or rtsp:// endpoints. Leave blank to clear camera feed.
                </p>
              </div>

              <div>
                <label className="block font-medium mb-1">Mounting &amp; Coverage Note</label>
                <input
                  value={cameraForm.cameraLocationNote}
                  onChange={(e) => setCameraForm({ ...cameraForm, cameraLocationNote: e.target.value })}
                  placeholder="Pole-mounted 4MP camera covering CCS2 & GB/T charging bays"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCameraModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCamera}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-60"
                >
                  {savingCamera ? 'Saving...' : 'Save Live Camera'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Charging Station Modal (with Live Camera Details Section) */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <MapPin className="w-4 h-4 text-red-600" /> Register New Charging Station
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-medium mb-1">CPO Organization</label>
                <select
                  value={form.organizationId || organizations[0]?.id || ''}
                  onChange={(e) => setForm({ ...form, organizationId: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {organizations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Station Code *</label>
                <input
                  required
                  value={form.stationCode}
                  onChange={(e) => setForm({ ...form, stationCode: e.target.value })}
                  placeholder="NP-KTM-006"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Station Name *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Prime Fast Hub — Bhaktapur Suryabinayak"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Province *</label>
                <select
                  value={form.province}
                  onChange={(e) => setForm({ ...form, province: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {[
                    'Koshi Province',
                    'Madhesh Province',
                    'Bagmati Province',
                    'Gandaki Province',
                    'Lumbini Province',
                    'Karnali Province',
                    'Sudurpashchim Province',
                  ].map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">District *</label>
                <input
                  required
                  value={form.district}
                  onChange={(e) => setForm({ ...form, district: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Municipality *</label>
                <input
                  required
                  value={form.municipality}
                  onChange={(e) => setForm({ ...form, municipality: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Station Manager *</label>
                <input
                  required
                  value={form.stationManagerName}
                  onChange={(e) => setForm({ ...form, stationManagerName: e.target.value })}
                  placeholder="Suresh Basnet"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Full Address *</label>
                <input
                  required
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  placeholder="Araniko Highway, Ward 6, Suryabinayak, Bhaktapur"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Latitude (26–31)</label>
                <input
                  type="number"
                  step="0.0001"
                  required
                  value={form.latitude}
                  onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Longitude (80–89)</label>
                <input
                  type="number"
                  step="0.0001"
                  required
                  value={form.longitude}
                  onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Installed Capacity (kW)</label>
                <input
                  type="number"
                  required
                  value={form.installedCapacityKw}
                  onChange={(e) => setForm({ ...form, installedCapacityKw: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Transformer Rating (kVA)</label>
                <input
                  type="number"
                  required
                  value={form.transformerRatingKva}
                  onChange={(e) => setForm({ ...form, transformerRatingKva: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Grid / Solar / BESS Connection Details</label>
                <input
                  required
                  value={form.gridConnectionDetails}
                  onChange={(e) => setForm({ ...form, gridConnectionDetails: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>

              {/* Dedicated Station Photo Upload Section */}
              <div className="sm:col-span-2 pt-3 mt-1 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-red-600" />
                    <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white">
                      Station Image
                    </h4>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={createImageInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleCreateImageSelect}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingCreateImage}
                      onClick={() => createImageInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {uploadingCreateImage
                          ? 'Processing...'
                          : form.imageUrl
                            ? 'Change Image'
                            : 'Add Image'}
                      </span>
                    </button>
                    {form.imageUrl && (
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, imageUrl: '' })}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-600 text-xs cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>

                {form.imageUrl ? (
                  <div className="relative h-36 w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950">
                    <img
                      src={form.imageUrl}
                      alt="Station preview"
                      className="w-full h-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 px-4 py-4 text-center text-[11px] text-slate-500">
                    Click <span className="font-semibold text-slate-700 dark:text-slate-300">Add Image</span> to upload a JPG, PNG, or WebP photo of this charging station.
                  </div>
                )}
              </div>

              {/* Dedicated Live Camera Details Section */}
              <div className="sm:col-span-2 pt-3 mt-1 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center gap-2">
                  <Camera className="w-4 h-4 text-red-600" />
                  <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white">
                    Live Camera Details (Optional Site CCTV Feed)
                  </h4>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium mb-1">Camera Label</label>
                    <input
                      value={form.cameraLabel}
                      onChange={(e) => setForm({ ...form, cameraLabel: e.target.value })}
                      placeholder="Canopy PTZ Camera #1"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Stream Protocol</label>
                    <select
                      value={form.cameraProtocol}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          cameraProtocol: e.target.value as 'EMBED' | 'HLS' | 'MP4' | 'MJPEG' | 'RTSP',
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="EMBED">Web Player / Embed URL (HTTPS)</option>
                      <option value="HLS">HLS Live Stream (.m3u8)</option>
                      <option value="MP4">Direct Video Stream (.mp4)</option>
                      <option value="MJPEG">MJPEG / Live Snapshot URL</option>
                      <option value="RTSP">RTSP Camera Stream (rtsp://)</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium mb-1">Live Camera Stream URL</label>
                    <input
                      value={form.cameraStreamUrl}
                      onChange={(e) => setForm({ ...form, cameraStreamUrl: e.target.value })}
                      placeholder="https://camera.primerenewables.com.np/embed/site-01"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium mb-1">Camera Location / Coverage Note</label>
                    <input
                      value={form.cameraLocationNote}
                      onChange={(e) => setForm({ ...form, cameraLocationNote: e.target.value })}
                      placeholder="North pole camera covering charging bays 1-4 and entry lane"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>
              </div>

              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Create Station'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
