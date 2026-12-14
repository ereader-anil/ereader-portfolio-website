import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDuration, formatNst } from './format';

export interface BillingLineItem {
  sessionId: string;
  invoiceNumber: string;
  transactionRef: string | null;
  paymentMethod: string;
  paymentStatus: string;
  sessionStatus: string;
  startTime: string;
  endTime: string | null;
  durationSeconds: number;
  stationName: string;
  stationCode: string;
  stationAddress: string;
  chargerCode: string;
  connectorType: string;
  connectorNumber: number;
  tariffName: string;
  ratePerKwhNpr: number;
  energyKwh: number;
  energyChargeNpr: number;
  fixedFeeNpr: number;
  serviceFeeNpr: number;
  discountNpr: number;
  taxableSubtotalNpr: number;
  vatRatePercent: number;
  taxAmountNpr: number;
  totalAmountNpr: number;
  operatorName: string;
  operatorCode: string;
  operatorPhone: string;
  operatorRole: string;
  customerId: string | null;
  idTag: string;
}

export interface BillingOrganizationInfo {
  name: string;
  address: string;
  contactEmail: string;
  contactPhone: string;
  taxId: string;
}

export interface BillingSummaryTotals {
  sessionCount: number;
  totalEnergyKwh: number;
  energyChargeNpr: number;
  fixedFeeNpr: number;
  serviceFeeNpr: number;
  discountNpr: number;
  taxableSubtotalNpr: number;
  taxAmountNpr: number;
  grandTotalNpr: number;
}

export interface FleetBillingReportData {
  generatedAt: string;
  statementNumber: string;
  period: 'daily' | 'monthly' | 'yearly';
  periodValue: string;
  organization: BillingOrganizationInfo;
  fleet: {
    id: string;
    name: string;
    companyRegistration: string;
    contactPerson: string;
    contactEmail: string;
    contactPhone: string;
    creditLimitNpr: number;
    activeOperatorCount: number;
  };
  summary: BillingSummaryTotals;
  periodBreakdown: Array<{
    label: string;
    sessions: number;
    energyKwh: number;
    taxableSubtotalNpr: number;
    taxAmountNpr: number;
    totalNpr: number;
  }>;
  operatorBreakdown: Array<{
    operatorCode: string;
    fullName: string;
    phone: string;
    role: string;
    status: string;
    sessions: number;
    energyKwh: number;
    taxableSubtotalNpr: number;
    taxAmountNpr: number;
    totalNpr: number;
  }>;
  sessions: BillingLineItem[];
}

export interface CustomerBillingReportData {
  generatedAt: string;
  statementNumber: string;
  organization: BillingOrganizationInfo;
  customer: {
    id: string;
    customerCode: string;
    fullName: string;
    email: string;
    phone: string;
    walletBalanceNpr: number;
    status: string;
    fleetName: string | null;
  };
  summary: BillingSummaryTotals;
  sessions: BillingLineItem[];
}

const SLATE_900: [number, number, number] = [15, 23, 42];
const SLATE_700: [number, number, number] = [51, 65, 85];
const SLATE_500: [number, number, number] = [100, 116, 139];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_50: [number, number, number] = [248, 250, 252];
const CRIMSON: [number, number, number] = [220, 38, 38];
const WHITE: [number, number, number] = [255, 255, 255];

function money(val: number): string {
  const num = Number.isFinite(val) ? val : 0;
  return `NPR ${num.toLocaleString('en-NP', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function safeSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
}

function getFinalY(doc: jsPDF, fallback: number): number {
  const d = doc as unknown as { lastAutoTable?: { finalY?: number } };
  return d.lastAutoTable?.finalY ?? fallback;
}

function drawInvoiceHeader(
  doc: jsPDF,
  opts: {
    docTitle: string;
    docSubtitle: string;
    statementNumber: string;
    issuedAt: string;
    periodLabel?: string;
    org: BillingOrganizationInfo;
  }
) {
  const pageWidth = doc.internal.pageSize.getWidth();

  // Top dark banner
  doc.setFillColor(...SLATE_900);
  doc.rect(0, 0, pageWidth, 34, 'F');
  // Crimson accent bottom edge
  doc.setFillColor(...CRIMSON);
  doc.rect(0, 34, pageWidth, 1.5, 'F');

  // Brand mark left
  doc.setTextColor(...WHITE);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('PRIME CSMS', 14, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(203, 213, 225);
  doc.text('CHARGING STATIONS MANAGEMENT SYSTEM', 14, 19.5);

  doc.setFontSize(8);
  doc.setTextColor(226, 232, 240);
  doc.text(`${opts.org.name}  |  ${opts.org.address}`, 14, 26);
  doc.text(
    `PAN/VAT: ${opts.org.taxId}  |  ${opts.org.contactEmail}  |  ${opts.org.contactPhone}`,
    14,
    30.5
  );

  // Document title right
  doc.setTextColor(...WHITE);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(opts.docTitle, pageWidth - 14, 13.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(254, 202, 202);
  doc.text(opts.docSubtitle, pageWidth - 14, 18.8, { align: 'right' });

  doc.setTextColor(226, 232, 240);
  doc.setFontSize(7.8);
  doc.text(`Ref #: ${opts.statementNumber}`, pageWidth - 14, 24.5, { align: 'right' });
  doc.text(
    opts.periodLabel ? `Period: ${opts.periodLabel}  |  Issued: ${opts.issuedAt}` : `Issued: ${opts.issuedAt}`,
    pageWidth - 14,
    29.5,
    { align: 'right' }
  );
}

function drawTaxSummaryBox(
  doc: jsPDF,
  startY: number,
  summary: BillingSummaryTotals,
  extraNote?: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let y = startY;

  if (y + 62 > pageHeight - 16) {
    doc.addPage();
    y = 18;
  }

  // Left notes / payment terms
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.roundedRect(14, y, 95, 52, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...SLATE_900);
  doc.text('BILLING & TAX COMPLIANCE NOTES', 18, y + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...SLATE_700);
  const notes = [
    '• All amounts are billed in Nepalese Rupees (NPR).',
    '• Nepal Value Added Tax (VAT @ 13%) is computed on taxable subtotal.',
    '• Timestamps follow Nepal Standard Time (NST, UTC+05:45).',
    extraNote || '• Computer-generated official tax statement from PRIME CSMS.',
  ];
  notes.forEach((line, idx) => {
    doc.text(line, 18, y + 14 + idx * 5.2, { maxWidth: 87 });
  });

  doc.setDrawColor(...SLATE_200);
  doc.line(18, y + 41, 68, y + 41);
  doc.setFontSize(7);
  doc.setTextColor(...SLATE_500);
  doc.text('Authorized Finance Signatory — PRIME CSMS', 18, y + 46);

  // Right financial totals box
  const boxX = 114;
  const boxW = pageWidth - 14 - boxX;
  doc.setFillColor(...WHITE);
  doc.setDrawColor(...SLATE_200);
  doc.roundedRect(boxX, y, boxW, 52, 2, 2, 'FD');

  const rows: Array<[string, string, boolean?]> = [
    ['Energy Charges', money(summary.energyChargeNpr)],
    ['Fixed Session Fees', money(summary.fixedFeeNpr)],
    ['Platform / Service Fees', money(summary.serviceFeeNpr)],
    ['Discounts', summary.discountNpr > 0 ? `- ${money(summary.discountNpr)}` : money(0)],
    ['Taxable Subtotal', money(summary.taxableSubtotalNpr), true],
    ['Nepal VAT (13%)', money(summary.taxAmountNpr)],
  ];

  let ry = y + 7.5;
  rows.forEach(([label, value, bold]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...(bold ? SLATE_900 : SLATE_700));
    doc.text(label, boxX + 4, ry);
    doc.text(value, boxX + boxW - 4, ry, { align: 'right' });
    ry += 5.7;
  });

  // Grand total crimson footer strip inside box
  doc.setFillColor(...SLATE_900);
  doc.roundedRect(boxX + 2, y + 41.5, boxW - 4, 8.8, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...WHITE);
  doc.text('GRAND TOTAL (INCL. VAT)', boxX + 5, y + 47.2);
  doc.text(money(summary.grandTotalNpr), boxX + boxW - 5, y + 47.2, { align: 'right' });

  return y + 58;
}

function addPageFooters(doc: jsPDF, reference: string) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(...SLATE_200);
    doc.line(14, pageHeight - 12, pageWidth - 14, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_500);
    doc.text(`PRIME CSMS Official Billing Document  |  Ref: ${reference}`, 14, pageHeight - 7);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - 14, pageHeight - 7, { align: 'right' });
  }
}

export function downloadFleetBillingPdf(report: FleetBillingReportData): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const periodTitle =
    report.period === 'daily'
      ? `Daily Statement (${report.periodValue})`
      : report.period === 'monthly'
        ? `Monthly Statement (${report.periodValue})`
        : `Annual Statement (${report.periodValue})`;

  drawInvoiceHeader(doc, {
    docTitle: 'CORPORATE FLEET TAX BILL',
    docSubtitle: periodTitle,
    statementNumber: report.statementNumber,
    issuedAt: formatNst(report.generatedAt),
    periodLabel: report.periodValue,
    org: report.organization,
  });

  // Two-column Account & Billing Metadata
  let y = 41;
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.roundedRect(14, y, 92, 27, 2, 2, 'FD');
  doc.roundedRect(110, y, pageWidth - 124, 27, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...CRIMSON);
  doc.text('BILL TO — CORPORATE FLEET ACCOUNT', 18, y + 5.5);

  doc.setFontSize(10);
  doc.setTextColor(...SLATE_900);
  doc.text(report.fleet.name, 18, y + 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...SLATE_700);
  doc.text(`Reg / PAN: ${report.fleet.companyRegistration}`, 18, y + 15.8);
  doc.text(`Fleet Manager: ${report.fleet.contactPerson}`, 18, y + 20.1);
  doc.text(`${report.fleet.contactEmail}  |  ${report.fleet.contactPhone}`, 18, y + 24.4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...CRIMSON);
  doc.text('ACCOUNT SUMMARY', 114, y + 5.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...SLATE_700);
  doc.text(`Billing Cycle: ${report.period.toUpperCase()} (${report.periodValue})`, 114, y + 11);
  doc.text(`Active Fleet Operators: ${report.fleet.activeOperatorCount}`, 114, y + 15.8);
  doc.text(`Credit Limit: ${money(report.fleet.creditLimitNpr)}`, 114, y + 20.1);
  doc.text(`Sessions Consolidated: ${report.summary.sessionCount}`, 114, y + 24.4);

  // 4-Column Executive KPI Strip
  y += 32;
  const kpiW = (pageWidth - 28 - 9) / 4;
  const kpis = [
    { label: 'TOTAL SESSIONS', value: String(report.summary.sessionCount) },
    { label: 'TOTAL ENERGY', value: `${report.summary.totalEnergyKwh.toFixed(2)} kWh` },
    { label: 'TAXABLE SUBTOTAL', value: money(report.summary.taxableSubtotalNpr) },
    { label: 'TOTAL DUE (INCL. 13% VAT)', value: money(report.summary.grandTotalNpr), highlight: true },
  ];
  kpis.forEach((k, idx) => {
    const x = 14 + idx * (kpiW + 3);
    doc.setFillColor(...(k.highlight ? SLATE_900 : WHITE));
    doc.setDrawColor(...(k.highlight ? SLATE_900 : SLATE_200));
    doc.roundedRect(x, y, kpiW, 16, 1.8, 1.8, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...(k.highlight ? [254, 202, 202] as [number, number, number] : SLATE_500));
    doc.text(k.label, x + 3, y + 5.5);
    doc.setFontSize(9.5);
    doc.setTextColor(...(k.highlight ? WHITE : SLATE_900));
    doc.text(k.value, x + 3, y + 12.2);
  });

  y += 22;

  // Section 1: Period Breakdown Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_900);
  doc.text(
    report.period === 'daily'
      ? '1. Hourly Fleet Consumption Breakdown'
      : report.period === 'monthly'
        ? '1. Day-Wise Fleet Consumption Breakdown'
        : '1. Month-Wise Fleet Consumption Breakdown',
    14,
    y
  );

  autoTable(doc, {
    startY: y + 2.5,
    margin: { left: 14, right: 14 },
    head: [['Period Slot', 'Sessions', 'Energy (kWh)', 'Taxable Subtotal', 'VAT (13%)', 'Total Billed']],
    body:
      report.periodBreakdown.length > 0
        ? report.periodBreakdown.map((b) => [
            b.label,
            String(b.sessions),
            b.energyKwh.toFixed(2),
            money(b.taxableSubtotalNpr),
            money(b.taxAmountNpr),
            money(b.totalNpr),
          ])
        : [['No charging sessions recorded in this period', '0', '0.00', money(0), money(0), money(0)]],
    styles: { fontSize: 7.5, cellPadding: 2.2, textColor: SLATE_700 },
    headStyles: { fillColor: SLATE_900, textColor: WHITE, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: SLATE_50 },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
    },
  });

  y = getFinalY(doc, y + 16) + 8;

  // Section 2: Per-Operator Consolidated Breakdown
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_900);
  doc.text('2. Individual Fleet Operator Usage (Consolidated to Fleet Bill)', 14, y);

  autoTable(doc, {
    startY: y + 2.5,
    margin: { left: 14, right: 14 },
    head: [['Operator / Driver', 'Phone', 'Role', 'Status', 'Sessions', 'Energy (kWh)', 'Total Billed']],
    body:
      report.operatorBreakdown.length > 0
        ? report.operatorBreakdown.map((op) => [
            `${op.fullName} (${op.operatorCode})`,
            op.phone,
            op.role,
            op.status,
            String(op.sessions),
            op.energyKwh.toFixed(2),
            money(op.totalNpr),
          ])
        : [['No fleet operators registered yet', '—', '—', '—', '0', '0.00', money(0)]],
    styles: { fontSize: 7.5, cellPadding: 2.2, textColor: SLATE_700 },
    headStyles: { fillColor: SLATE_900, textColor: WHITE, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: SLATE_50 },
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right', fontStyle: 'bold' },
    },
  });

  y = getFinalY(doc, y + 16) + 8;

  // Section 3: Itemized Charging Sessions Ledger
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_900);
  doc.text('3. Itemized Charging Sessions Ledger', 14, y);

  autoTable(doc, {
    startY: y + 2.5,
    margin: { left: 14, right: 14 },
    head: [
      [
        'Invoice #',
        'Date/Time (NST)',
        'Operator',
        'Station / Charger',
        'kWh',
        'Subtotal',
        'VAT 13%',
        'Total NPR',
      ],
    ],
    body:
      report.sessions.length > 0
        ? report.sessions.map((s) => [
            s.invoiceNumber,
            formatNst(s.startTime),
            `${s.operatorName}\n${s.operatorPhone}`,
            `${s.stationName}\n${s.chargerCode} (${s.connectorType})`,
            s.energyKwh.toFixed(2),
            money(s.taxableSubtotalNpr),
            money(s.taxAmountNpr),
            money(s.totalAmountNpr),
          ])
        : [['—', 'No itemized sessions for the selected period', '—', '—', '0.00', money(0), money(0), money(0)]],
    styles: { fontSize: 6.9, cellPadding: 2, textColor: SLATE_700, valign: 'middle' },
    headStyles: { fillColor: SLATE_900, textColor: WHITE, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: SLATE_50 },
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right', fontStyle: 'bold' },
    },
  });

  y = getFinalY(doc, y + 16) + 8;
  drawTaxSummaryBox(
    doc,
    y,
    report.summary,
    '• All individual fleet operator charges are consolidated into this corporate fleet statement.'
  );

  addPageFooters(doc, report.statementNumber);
  doc.save(
    `prime-csms-fleet-bill-${safeSlug(report.fleet.name)}-${report.period}-${report.periodValue}.pdf`
  );
}

export function downloadCustomerBillingPdf(
  report: CustomerBillingReportData,
  mode: 'group' | 'single',
  selectedSessionIds?: string[]
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  const chosenSessions =
    selectedSessionIds && selectedSessionIds.length > 0
      ? report.sessions.filter((s) => selectedSessionIds.includes(s.sessionId))
      : report.sessions;

  const summary: BillingSummaryTotals = {
    sessionCount: chosenSessions.length,
    totalEnergyKwh: Number(chosenSessions.reduce((a, i) => a + i.energyKwh, 0).toFixed(3)),
    energyChargeNpr: Number(chosenSessions.reduce((a, i) => a + i.energyChargeNpr, 0).toFixed(2)),
    fixedFeeNpr: Number(chosenSessions.reduce((a, i) => a + i.fixedFeeNpr, 0).toFixed(2)),
    serviceFeeNpr: Number(chosenSessions.reduce((a, i) => a + i.serviceFeeNpr, 0).toFixed(2)),
    discountNpr: Number(chosenSessions.reduce((a, i) => a + i.discountNpr, 0).toFixed(2)),
    taxableSubtotalNpr: Number(
      chosenSessions.reduce((a, i) => a + i.taxableSubtotalNpr, 0).toFixed(2)
    ),
    taxAmountNpr: Number(chosenSessions.reduce((a, i) => a + i.taxAmountNpr, 0).toFixed(2)),
    grandTotalNpr: Number(chosenSessions.reduce((a, i) => a + i.totalAmountNpr, 0).toFixed(2)),
  };

  const singleItem = mode === 'single' ? chosenSessions[0] : undefined;
  const docRef = singleItem ? singleItem.invoiceNumber : report.statementNumber;

  drawInvoiceHeader(doc, {
    docTitle: mode === 'single' ? 'EV CHARGING TAX INVOICE' : 'CONSOLIDATED CUSTOMER TAX BILL',
    docSubtitle:
      mode === 'single'
        ? 'Individual Session Tax Invoice (Nepal VAT)'
        : `Consolidated Group Statement (${chosenSessions.length} Session${chosenSessions.length === 1 ? '' : 's'})`,
    statementNumber: docRef,
    issuedAt: formatNst(report.generatedAt),
    org: report.organization,
  });

  // Two-column Customer & Bill Metadata
  let y = 41;
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.roundedRect(14, y, 92, 27, 2, 2, 'FD');
  doc.roundedRect(110, y, pageWidth - 124, 27, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...CRIMSON);
  doc.text('BILL TO — EV CUSTOMER', 18, y + 5.5);

  doc.setFontSize(10);
  doc.setTextColor(...SLATE_900);
  doc.text(report.customer.fullName, 18, y + 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...SLATE_700);
  doc.text(`Customer ID: ${report.customer.customerCode}`, 18, y + 15.8);
  doc.text(`Email: ${report.customer.email}`, 18, y + 20.1);
  doc.text(`Phone: ${report.customer.phone}`, 18, y + 24.4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...CRIMSON);
  doc.text('BILLING DETAILS', 114, y + 5.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...SLATE_700);
  doc.text(
    `Bill Format: ${mode === 'single' ? 'Individual Session Tax Invoice' : 'Consolidated Group Tax Bill'}`,
    114,
    y + 11
  );
  doc.text(`Fleet Affiliation: ${report.customer.fleetName || 'Individual EV Driver'}`, 114, y + 15.8);
  doc.text(`Current Wallet Balance: ${money(report.customer.walletBalanceNpr)}`, 114, y + 20.1);
  doc.text(`Sessions Included: ${summary.sessionCount}`, 114, y + 24.4);

  y += 33;

  if (mode === 'single' && singleItem) {
    // Detailed single session metadata panel
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...SLATE_900);
    doc.text('Charging Session Details', 14, y);

    autoTable(doc, {
      startY: y + 2.5,
      margin: { left: 14, right: 14 },
      head: [['Field', 'Session Information', 'Field', 'Telemetry & Payment']],
      body: [
        [
          'Station',
          `${singleItem.stationName} (${singleItem.stationCode})`,
          'Energy Delivered',
          `${singleItem.energyKwh.toFixed(3)} kWh`,
        ],
        [
          'Charger / Gun',
          `${singleItem.chargerCode} — Gun #${singleItem.connectorNumber} (${singleItem.connectorType})`,
          'Duration',
          formatDuration(singleItem.durationSeconds),
        ],
        [
          'Start Time (NST)',
          formatNst(singleItem.startTime),
          'Applied Tariff',
          `${singleItem.tariffName} (${money(singleItem.ratePerKwhNpr)}/kWh)`,
        ],
        [
          'End Time (NST)',
          singleItem.endTime ? formatNst(singleItem.endTime) : 'Active / In Progress',
          'Payment Method',
          `${singleItem.paymentMethod} (${singleItem.paymentStatus})`,
        ],
      ],
      styles: { fontSize: 7.8, cellPadding: 2.5, textColor: SLATE_700 },
      headStyles: { fillColor: SLATE_900, textColor: WHITE, fontStyle: 'bold' },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 32, fillColor: SLATE_50 },
        2: { fontStyle: 'bold', cellWidth: 32, fillColor: SLATE_50 },
      },
    });

    y = getFinalY(doc, y + 26) + 8;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...SLATE_900);
    doc.text('Itemized Charges & Tax Breakdown', 14, y);

    autoTable(doc, {
      startY: y + 2.5,
      margin: { left: 14, right: 14 },
      head: [['Description', 'Quantity / Rate', 'Amount (NPR)']],
      body: [
        [
          `EV Charging Energy (${singleItem.tariffName})`,
          `${singleItem.energyKwh.toFixed(3)} kWh × ${money(singleItem.ratePerKwhNpr)}/kWh`,
          money(singleItem.energyChargeNpr),
        ],
        ['Fixed Session Connection Fee', '1 Session', money(singleItem.fixedFeeNpr)],
        ['CSMS Platform & Service Fee', 'Tariff Schedule', money(singleItem.serviceFeeNpr)],
        [
          'Discount / Promotional Credit',
          'Applied',
          singleItem.discountNpr > 0 ? `- ${money(singleItem.discountNpr)}` : money(0),
        ],
        ['Taxable Subtotal', 'Before VAT', money(singleItem.taxableSubtotalNpr)],
        [`Nepal Value Added Tax (VAT @ ${singleItem.vatRatePercent}%)`, 'Statutory Tax', money(singleItem.taxAmountNpr)],
      ],
      styles: { fontSize: 8, cellPadding: 2.6, textColor: SLATE_700 },
      headStyles: { fillColor: SLATE_900, textColor: WHITE, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: SLATE_50 },
      columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } },
    });

    y = getFinalY(doc, y + 36) + 8;
  } else {
    // Group / Consolidated Customer Bill
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...SLATE_900);
    doc.text('Consolidated Charging Sessions Ledger', 14, y);

    autoTable(doc, {
      startY: y + 2.5,
      margin: { left: 14, right: 14 },
      head: [
        [
          'Invoice #',
          'Date/Time (NST)',
          'Station / Charger',
          'kWh',
          'Energy + Fees',
          'VAT 13%',
          'Total NPR',
          'Status',
        ],
      ],
      body:
        chosenSessions.length > 0
          ? chosenSessions.map((s) => [
              s.invoiceNumber,
              formatNst(s.startTime),
              `${s.stationName}\n${s.chargerCode} (${s.connectorType})`,
              s.energyKwh.toFixed(2),
              money(s.taxableSubtotalNpr),
              money(s.taxAmountNpr),
              money(s.totalAmountNpr),
              s.paymentStatus,
            ])
          : [['—', 'No charging sessions recorded for this customer', '—', '0.00', money(0), money(0), money(0), '—']],
      styles: { fontSize: 7.1, cellPadding: 2.1, textColor: SLATE_700, valign: 'middle' },
      headStyles: { fillColor: SLATE_900, textColor: WHITE, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: SLATE_50 },
      columnStyles: {
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right', fontStyle: 'bold' },
      },
    });

    y = getFinalY(doc, y + 24) + 8;
  }

  drawTaxSummaryBox(
    doc,
    y,
    summary,
    mode === 'single'
      ? '• Individual EV charging session tax invoice compliant with Nepal 13% VAT.'
      : '• Consolidated customer group tax statement covering all selected charging sessions.'
  );

  addPageFooters(doc, docRef);
  const fileTag =
    mode === 'single' && singleItem
      ? `session-${safeSlug(singleItem.invoiceNumber)}`
      : `group-${safeSlug(report.customer.customerCode)}`;
  doc.save(`prime-csms-customer-bill-${fileTag}.pdf`);
}
