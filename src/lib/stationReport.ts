import { formatNpr, formatNst } from './format';

export interface StationAnalyticsPayload {
  period: 'daily' | 'monthly' | 'yearly';
  selectedChargerId: string;
  station: {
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
    electricityPurchaseRateNpr: string;
  };
  kpis: {
    totalEnergyKwh: number;
    totalRevenueNpr: number;
    electricityCostNpr: number;
    netMarginNpr: number;
    sessionCount: number;
    avgSessionKwh: number;
    activeSessions: number;
    onlineChargers: number;
    totalChargers: number;
    publicChargers?: number;
    privateChargers?: number;
    availableConnectors: number;
    chargingConnectors: number;
    faultedConnectors: number;
    totalConnectors: number;
    livePowerKw: number;
  };
  series: Array<{
    key: string;
    label: string;
    energyKwh: number;
    revenueNpr: number;
    electricityCostNpr: number;
    netMarginNpr: number;
    sessions: number;
  }>;
  chargers: Array<{
    id: string;
    chargerCode: string;
    manufacturer: string;
    model: string;
    ocppVersion: string;
    ratedDcOutputKw: string;
    communicationStatus: string;
    isPublic?: boolean;
    wsConnected: boolean;
    sessionCount: number;
    totalEnergyKwh: number;
    totalRevenueNpr: number;
    connectors: Array<{
      id: string;
      connectorNumber: number;
      connectorType: string;
      maxPowerKw: string;
      operationalStatus: string;
      currentPowerKw: string;
    }>;
  }>;
  faults: Array<{
    id: string;
    faultCode: string;
    severity: string;
    description: string;
    status: string;
    detectedAt?: string;
  }>;
  recentSessions: Array<{
    id: string;
    chargerId: string;
    status: string;
    energyDeliveredKwh: string;
    totalAmountNpr: string;
    startTime: string;
    endTime?: string | null;
  }>;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildBarChartSvg(
  data: Array<{ label: string; value: number }>,
  barColor: string,
  unitSuffix: string
): string {
  const width = 560;
  const height = 190;
  const padLeft = 48;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 34;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;
  const maxVal = Math.max(...data.map((d) => d.value), 1);
  const step = innerW / Math.max(data.length, 1);
  const barW = Math.max(8, Math.min(28, step * 0.58));

  const gridLines = [0, 0.5, 1]
    .map((ratio) => {
      const y = padTop + innerH * (1 - ratio);
      const val = Math.round(maxVal * ratio);
      return `
        <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" stroke="#E2E8F0" stroke-dasharray="3 3" />
        <text x="${padLeft - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#64748B" font-family="ui-monospace, monospace">${val}</text>
      `;
    })
    .join('');

  const bars = data
    .map((d, i) => {
      const h = (d.value / maxVal) * innerH;
      const x = padLeft + i * step + (step - barW) / 2;
      const y = padTop + innerH - h;
      const showLabel = data.length <= 12 || i % 2 === 0;
      return `
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(h, 1.5).toFixed(1)}" rx="3" fill="${barColor}">
          <title>${escapeHtml(d.label)}: ${d.value.toFixed(1)} ${escapeHtml(unitSuffix)}</title>
        </rect>
        ${
          showLabel
            ? `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 12}" text-anchor="middle" font-size="9" fill="#64748B" font-family="ui-monospace, monospace">${escapeHtml(d.label)}</text>`
            : ''
        }
      `;
    })
    .join('');

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" xmlns="http://www.w3.org/2000/svg">${gridLines}${bars}</svg>`;
}

export function downloadBeautifulStationReport(data: StationAnalyticsPayload): string {
  const { station, kpis, series, chargers, recentSessions, faults, period, selectedChargerId } = data;
  const selectedCharger =
    selectedChargerId !== 'ALL' ? chargers.find((c) => c.id === selectedChargerId) || null : null;
  const scopeLabel = selectedCharger
    ? `${selectedCharger.chargerCode} (${selectedCharger.manufacturer} ${selectedCharger.model})`
    : `All Chargers in Station (${chargers.length})`;
  const periodLabel =
    period === 'daily'
      ? 'Daily Performance (Last 14 Days)'
      : period === 'monthly'
        ? 'Monthly Performance (Last 12 Months)'
        : 'Yearly Performance (Last 5 Years)';

  const energySvg = buildBarChartSvg(
    series.map((s) => ({ label: s.label, value: s.energyKwh })),
    '#DC2626',
    'kWh'
  );
  const revenueSvg = buildBarChartSvg(
    series.map((s) => ({ label: s.label, value: s.revenueNpr })),
    '#059669',
    'NPR'
  );

  const visibleChargers = selectedCharger ? [selectedCharger] : chargers;
  const chargerCodeById = chargers.reduce<Record<string, string>>((acc, c) => {
    acc[c.id] = c.chargerCode;
    return acc;
  }, {});

  const marginPct =
    kpis.totalRevenueNpr > 0 ? ((kpis.netMarginNpr / kpis.totalRevenueNpr) * 100).toFixed(1) : '0.0';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PRIME CHARGE Report — ${escapeHtml(station.stationCode)} (${escapeHtml(period.toUpperCase())})</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      background: #F1F5F9;
      color: #0F172A;
      line-height: 1.5;
    }
    .sheet {
      max-width: 1020px;
      margin: 0 auto;
      background: #FFFFFF;
      border-radius: 16px;
      border: 1px solid #E2E8F0;
      overflow: hidden;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08);
    }
    .accent-bar {
      height: 6px;
      background: linear-gradient(90deg, #DC2626 0%, #EF4444 55%, #0F172A 100%);
    }
    .header {
      padding: 28px 34px;
      background: #0F172A;
      color: #FFFFFF;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 20px;
      flex-wrap: wrap;
    }
    .brand {
      font-size: 11px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #FCA5A5;
      font-weight: 700;
    }
    .title {
      margin: 6px 0 4px;
      font-size: 24px;
      font-weight: 800;
      letter-spacing: -0.02em;
    }
    .subtitle {
      margin: 0;
      font-size: 13px;
      color: #CBD5E1;
    }
    .meta-box {
      text-align: right;
      font-size: 12px;
      color: #CBD5E1;
    }
    .meta-box strong { color: #FFFFFF; }
    .print-btn {
      margin-top: 10px;
      padding: 8px 16px;
      background: #DC2626;
      color: #FFFFFF;
      border: none;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .content { padding: 30px 34px; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 26px;
    }
    .kpi {
      background: #F8FAFC;
      border: 1px solid #E2E8F0;
      border-radius: 12px;
      padding: 14px 16px;
    }
    .kpi-label { font-size: 11px; color: #64748B; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
    .kpi-val { font-size: 20px; font-weight: 800; color: #0F172A; margin-top: 4px; font-family: ui-monospace, monospace; }
    .kpi-sub { font-size: 11px; color: #475569; margin-top: 3px; }
    .section-title {
      font-size: 14px;
      font-weight: 700;
      color: #0F172A;
      margin: 26px 0 12px;
      padding-bottom: 6px;
      border-bottom: 2px solid #F1F5F9;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .charts-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 18px;
      margin-bottom: 10px;
    }
    .chart-card {
      border: 1px solid #E2E8F0;
      border-radius: 12px;
      padding: 16px;
      background: #FFFFFF;
    }
    .chart-title { font-size: 13px; font-weight: 700; margin: 0 0 2px; }
    .chart-sub { font-size: 11px; color: #64748B; margin: 0 0 10px; }
    .info-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      background: #F8FAFC;
      border: 1px solid #E2E8F0;
      border-radius: 12px;
      padding: 16px;
      font-size: 12px;
    }
    .info-label { font-size: 11px; color: #64748B; }
    .info-val { font-weight: 600; color: #0F172A; margin-top: 2px; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
      margin-top: 6px;
    }
    th {
      text-align: left;
      background: #F8FAFC;
      color: #475569;
      font-weight: 600;
      padding: 9px 10px;
      border-bottom: 1px solid #CBD5E1;
    }
    td {
      padding: 8px 10px;
      border-bottom: 1px solid #E2E8F0;
      vertical-align: top;
    }
    .num { text-align: right; font-family: ui-monospace, monospace; }
    .mono { font-family: ui-monospace, monospace; }
    .status-ok { color: #047857; font-weight: 700; }
    .status-warn { color: #B45309; font-weight: 700; }
    .status-err { color: #B91C1C; font-weight: 700; }
    .footer {
      padding: 18px 34px;
      background: #F8FAFC;
      border-top: 1px solid #E2E8F0;
      font-size: 11px;
      color: #64748B;
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
    }
    @media (max-width: 780px) {
      .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .charts-grid, .info-grid { grid-template-columns: 1fr; }
    }
    @media print {
      body { background: #FFFFFF; padding: 0; }
      .sheet { box-shadow: none; border: none; border-radius: 0; }
      .print-btn { display: none; }
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="accent-bar"></div>
    <div class="header">
      <div>
        <div class="brand">PRIME CHARGE CSMS · EXECUTIVE STATION PERFORMANCE REPORT</div>
        <h1 class="title">${escapeHtml(station.name)}</h1>
        <p class="subtitle">
          Station Code: <span class="mono">${escapeHtml(station.stationCode)}</span> · ${escapeHtml(station.municipality)}, ${escapeHtml(station.district)}, ${escapeHtml(station.province)}
        </p>
        <p class="subtitle" style="margin-top:4px;">
          Scope: <strong>${escapeHtml(scopeLabel)}</strong> · Period: <strong>${escapeHtml(periodLabel)}</strong>
        </p>
      </div>
      <div class="meta-box">
        <div>Organization: <strong>${escapeHtml(station.organizationName)}</strong></div>
        <div>Status: <strong>${escapeHtml(station.operatingStatus)}</strong></div>
        <div>Generated (NST): <strong>${escapeHtml(formatNst(new Date().toISOString()))}</strong></div>
        <button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
      </div>
    </div>

    <div class="content">
      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-label">Energy Delivered</div>
          <div class="kpi-val">${kpis.totalEnergyKwh.toFixed(1)} kWh</div>
          <div class="kpi-sub">Avg ${kpis.avgSessionKwh.toFixed(1)} kWh / session</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Gross Revenue</div>
          <div class="kpi-val">${escapeHtml(formatNpr(kpis.totalRevenueNpr))}</div>
          <div class="kpi-sub">${kpis.sessionCount} charging sessions</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Electricity Cost</div>
          <div class="kpi-val">${escapeHtml(formatNpr(kpis.electricityCostNpr))}</div>
          <div class="kpi-sub">@ NPR ${Number(station.electricityPurchaseRateNpr).toFixed(2)} / kWh</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Net Margin</div>
          <div class="kpi-val" style="color:#047857;">${escapeHtml(formatNpr(kpis.netMarginNpr))}</div>
          <div class="kpi-sub">${marginPct}% gross margin</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Hardware Status</div>
          <div class="kpi-val">${kpis.onlineChargers}/${kpis.totalChargers}</div>
          <div class="kpi-sub">${kpis.availableConnectors} avail · ${kpis.chargingConnectors} chg · ${kpis.faultedConnectors} fault</div>
        </div>
      </div>

      <div class="charts-grid">
        <div class="chart-card">
          <h3 class="chart-title">Energy Consumption (${escapeHtml(period.toUpperCase())})</h3>
          <p class="chart-sub">Total kWh delivered across ${escapeHtml(scopeLabel)}</p>
          ${energySvg}
        </div>
        <div class="chart-card">
          <h3 class="chart-title">Revenue Breakdown (${escapeHtml(period.toUpperCase())})</h3>
          <p class="chart-sub">Gross revenue in NPR for selected time horizon</p>
          ${revenueSvg}
        </div>
      </div>

      <div class="section-title">
        <span>Station Infrastructure &amp; Site Profile</span>
        <span class="mono" style="font-size:11px;color:#64748B;">GPS ${Number(station.latitude).toFixed(4)}, ${Number(station.longitude).toFixed(4)}</span>
      </div>
      <div class="info-grid">
        <div><div class="info-label">Address</div><div class="info-val">${escapeHtml(station.address)}</div></div>
        <div><div class="info-label">Station Manager</div><div class="info-val">${escapeHtml(station.stationManagerName)}</div></div>
        <div><div class="info-label">Opening Hours</div><div class="info-val">${escapeHtml(station.openingHours)}</div></div>
        <div><div class="info-label">Installed Capacity</div><div class="info-val mono">${Number(station.installedCapacityKw)} kW</div></div>
        <div><div class="info-label">Transformer Rating</div><div class="info-val mono">${Number(station.transformerRatingKva)} kVA</div></div>
        <div><div class="info-label">Grid / Solar / BESS</div><div class="info-val">${escapeHtml(station.gridConnectionDetails)}</div></div>
        <div><div class="info-label">Commissioned Date</div><div class="info-val mono">${escapeHtml(station.installationDate)}</div></div>
        <div><div class="info-label">Electricity Purchase Rate</div><div class="info-val mono">NPR ${Number(station.electricityPurchaseRateNpr).toFixed(2)} / kWh</div></div>
        <div><div class="info-label">Live Camera Feed</div><div class="info-val">${station.cameraStreamUrl ? escapeHtml(`${station.cameraLabel || 'CCTV'} (${station.cameraProtocol || 'EMBED'})`) : 'Not configured'}</div></div>
      </div>

      <div class="section-title">
        <span>${escapeHtml(periodLabel)} — Energy &amp; Revenue Schedule</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Period</th>
            <th class="num">Sessions</th>
            <th class="num">Energy (kWh)</th>
            <th class="num">Gross Revenue</th>
            <th class="num">Electricity Cost</th>
            <th class="num">Net Margin</th>
          </tr>
        </thead>
        <tbody>
          ${series
            .map(
              (row) => `
            <tr>
              <td class="mono">${escapeHtml(row.label)}</td>
              <td class="num">${row.sessions}</td>
              <td class="num">${row.energyKwh.toFixed(2)}</td>
              <td class="num">${escapeHtml(formatNpr(row.revenueNpr))}</td>
              <td class="num">${escapeHtml(formatNpr(row.electricityCostNpr))}</td>
              <td class="num" style="color:${row.netMarginNpr >= 0 ? '#047857' : '#B91C1C'};font-weight:600;">${escapeHtml(formatNpr(row.netMarginNpr))}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>

      <div class="section-title">
        <span>Chargers &amp; Live Connector Topology (${visibleChargers.length})</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Charger ID</th>
            <th>Hardware &amp; OCPP</th>
            <th>Mobile Access</th>
            <th>Status</th>
            <th>Connectors</th>
            <th class="num">Sessions</th>
            <th class="num">Energy (kWh)</th>
            <th class="num">Revenue</th>
          </tr>
        </thead>
        <tbody>
          ${visibleChargers
            .map((ch) => {
              const statusClass =
                ch.wsConnected || ch.communicationStatus === 'ONLINE'
                  ? 'status-ok'
                  : ch.communicationStatus === 'FAULTED'
                    ? 'status-err'
                    : 'status-warn';
              const connsText = ch.connectors
                .map((cn) => `#${cn.connectorNumber} ${cn.connectorType} (${cn.operationalStatus})`)
                .join(' · ');
              return `
                <tr>
                  <td class="mono" style="font-weight:700;">${escapeHtml(ch.chargerCode)}</td>
                  <td>${escapeHtml(ch.manufacturer)} ${escapeHtml(ch.model)} <span class="mono">(${escapeHtml(ch.ocppVersion)} · ${Number(ch.ratedDcOutputKw)} kW)</span></td>
                  <td class="${ch.isPublic ? 'status-ok' : 'status-warn'}">${ch.isPublic ? 'PUBLIC (Mobile App)' : 'PRIVATE'}</td>
                  <td class="${statusClass}">${ch.wsConnected ? 'WS LIVE' : escapeHtml(ch.communicationStatus)}</td>
                  <td>${escapeHtml(connsText || 'No connectors')}</td>
                  <td class="num">${ch.sessionCount}</td>
                  <td class="num">${ch.totalEnergyKwh.toFixed(2)}</td>
                  <td class="num">${escapeHtml(formatNpr(ch.totalRevenueNpr))}</td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>

      <div class="section-title">
        <span>Recent Charging Sessions (${recentSessions.length})</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Start Time (NST)</th>
            <th>Charger</th>
            <th>Status</th>
            <th class="num">Energy (kWh)</th>
            <th class="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${
            recentSessions.length === 0
              ? `<tr><td colspan="5" style="text-align:center;color:#64748B;">No sessions recorded for this scope yet.</td></tr>`
              : recentSessions
                  .slice(0, 15)
                  .map(
                    (s) => `
                  <tr>
                    <td class="mono">${escapeHtml(formatNst(s.startTime))}</td>
                    <td class="mono">${escapeHtml(chargerCodeById[s.chargerId] || s.chargerId.slice(0, 8))}</td>
                    <td>${escapeHtml(s.status)}</td>
                    <td class="num">${Number(s.energyDeliveredKwh).toFixed(2)}</td>
                    <td class="num">${escapeHtml(formatNpr(s.totalAmountNpr))}</td>
                  </tr>
                `
                  )
                  .join('')
          }
        </tbody>
      </table>

      ${
        faults.length > 0
          ? `
      <div class="section-title">
        <span>Logged Station Faults (${faults.length})</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Fault Code</th>
            <th>Severity</th>
            <th>Status</th>
            <th>Description</th>
          </tr>
        </thead>
        <tbody>
          ${faults
            .slice(0, 10)
            .map(
              (f) => `
            <tr>
              <td class="mono" style="font-weight:700;">${escapeHtml(f.faultCode)}</td>
              <td class="${f.severity === 'CRITICAL' ? 'status-err' : 'status-warn'}">${escapeHtml(f.severity)}</td>
              <td>${escapeHtml(f.status)}</td>
              <td>${escapeHtml(f.description)}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
      `
          : ''
      }
    </div>

    <div class="footer">
      <span>PRIME CHARGE EV Charging Station Management System — Prime Renewables Pvt. Ltd.</span>
      <span>Confidential Operational &amp; Financial Report</span>
    </div>
  </div>
</body>
</html>`;

  const safeCode = station.stationCode.replace(/[^A-Za-z0-9_-]/g, '_');
  const suffix = selectedCharger ? `_${selectedCharger.chargerCode.replace(/[^A-Za-z0-9_-]/g, '_')}` : '';
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `PRIME_CHARGE_Report_${safeCode}${suffix}_${period}_${dateStamp}.html`;

  const blob = new Blob([html], { type: 'text/html; charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  return filename;
}
