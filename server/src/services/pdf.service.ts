import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import puppeteer from 'puppeteer-core';
import sharp from 'sharp';
import { logger } from '../utils/logger.js';
import { formatINR, paiseToIndianWords } from '../utils/money.js';
import { formatDateDDMMYYYY, formatDateTimeDDMMYYYYIST } from '../utils/time.js';

export interface ReceiptPdfInput {
  clinicName: string;
  clinicAddress: string;
  clinicPhone: string;
  clinicRegistrationNo: string;
  clinicGstin?: string;
  receiptNo: string;
  paidAt: Date;
  patientName: string;
  patientUhid: string;
  patientMobile: string;
  invoiceRef: string;
  invoiceTotalPaise: number;
  invoicePaidPaise: number;
  invoiceBalancePaise: number;
  amountPaise: number;
  mode: string;
  reference?: string;
  note?: string;
  receivedByName: string;
  isReversal?: boolean;
  reversalOfReceiptNo?: string;
  reversalReason?: string;
}

const MODE_LABELS: Record<string, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank_transfer: 'Bank Transfer',
  cheque: 'Cheque',
};

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function findBrowserExecutable(): string | null {
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function renderReceiptHtml(data: ReceiptPdfInput): string {
  const modeLabel = MODE_LABELS[data.mode] ?? data.mode;
  const amountText = formatINR(data.amountPaise);
  const amountWords = paiseToIndianWords(data.amountPaise);
  const dateText = formatDateTimeDDMMYYYYIST(data.paidAt);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Receipt ${escapeHtml(data.receiptNo)}</title>
  <style>
    @page { size: A4; margin: 18mm; }
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 13px; line-height: 1.45; }
    .card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 24px; max-width: 720px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f766e; padding-bottom: 14px; margin-bottom: 18px; }
    .clinic-name { font-size: 20px; font-weight: 700; color: #0f766e; margin: 0 0 4px; }
    .muted { color: #475569; font-size: 12px; margin: 2px 0; }
    .badge-title { text-align: right; }
    .doc-label { font-size: 16px; font-weight: 700; letter-spacing: 0.06em; color: #0f172a; margin: 0; }
    .receipt-no { font-family: ui-monospace, monospace; font-size: 14px; font-weight: 600; color: #0f766e; margin: 4px 0 0; }
    .reversal-banner { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 10px 12px; border-radius: 4px; margin-bottom: 16px; font-size: 12px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 18px; }
    .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 12px; }
    .box-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; margin: 0 0 4px; }
    .box-val { font-size: 13px; font-weight: 600; margin: 0 0 2px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
    th, td { border: 1px solid #e2e8f0; padding: 9px 11px; text-align: left; }
    th { background: #f1f5f9; font-size: 12px; color: #334155; }
    .num { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
    .summary { display: flex; justify-content: space-between; align-items: flex-end; border-top: 1px solid #cbd5e1; padding-top: 14px; margin-top: 12px; font-size: 12px; }
    .totals { text-align: right; }
    .totals p { margin: 2px 0; }
    .footer-note { margin-top: 20px; font-size: 11px; color: #64748b; text-align: center; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <h1 class="clinic-name">${escapeHtml(data.clinicName)}</h1>
        ${data.clinicAddress ? `<p class="muted">${escapeHtml(data.clinicAddress)}</p>` : ''}
        <p class="muted">
          ${[
            data.clinicPhone ? `Phone: ${escapeHtml(data.clinicPhone)}` : '',
            data.clinicRegistrationNo ? `Reg: ${escapeHtml(data.clinicRegistrationNo)}` : '',
            data.clinicGstin ? `GSTIN: ${escapeHtml(data.clinicGstin)}` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <div class="badge-title">
        <p class="doc-label">${data.isReversal ? 'REVERSAL RECEIPT' : 'PAYMENT RECEIPT'}</p>
        <p class="receipt-no">${escapeHtml(data.receiptNo)}</p>
        <p class="muted">${escapeHtml(dateText)}</p>
      </div>
    </div>

    ${
      data.isReversal
        ? `<div class="reversal-banner">
            <strong>Reversal Entry:</strong> Reverses receipt <strong>${escapeHtml(data.reversalOfReceiptNo ?? '')}</strong>.
            ${data.reversalReason ? `Reason: ${escapeHtml(data.reversalReason)}` : ''}
          </div>`
        : ''
    }

    <div class="grid">
      <div class="box">
        <p class="box-label">Patient</p>
        <p class="box-val">${escapeHtml(data.patientName)}</p>
        <p class="muted">Patient ID: ${escapeHtml(data.patientUhid)}</p>
        <p class="muted">Mobile: ${escapeHtml(data.patientMobile)}</p>
      </div>
      <div class="box">
        <p class="box-label">Payment Details</p>
        <p class="box-val">Mode: ${escapeHtml(modeLabel)}</p>
        <p class="muted">Invoice Ref: ${escapeHtml(data.invoiceRef)}</p>
        ${data.reference ? `<p class="muted">Reference: ${escapeHtml(data.reference)}</p>` : ''}
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Description</th>
          <th>Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            ${data.isReversal ? 'Payment Reversal' : 'Payment Received'} (${escapeHtml(modeLabel)})
            ${data.note ? `<div class="muted">${escapeHtml(data.note)}</div>` : ''}
          </td>
          <td class="num">${escapeHtml(amountText)}</td>
        </tr>
      </tbody>
    </table>

    <div class="summary">
      <div>
        <p style="margin:0 0 4px;"><strong>Amount in words:</strong> ${escapeHtml(amountWords)}</p>
        <p class="muted" style="margin:0;">Recorded by: ${escapeHtml(data.receivedByName)}</p>
      </div>
      <div class="totals">
        <p>Invoice Total: <strong>${escapeHtml(formatINR(data.invoiceTotalPaise))}</strong></p>
        <p>Total Paid to Date: <strong>${escapeHtml(formatINR(data.invoicePaidPaise))}</strong></p>
        <p>Balance Due: <strong>${escapeHtml(formatINR(data.invoiceBalancePaise))}</strong></p>
      </div>
    </div>

    <p class="footer-note">Computer-generated clinic payment receipt · Time zone Asia/Kolkata</p>
  </div>
</body>
</html>`;
}

export async function generateReceiptPdfWithPuppeteer(html: string): Promise<Buffer> {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new Error('No Chromium/Chrome/Edge executable found on host');
  }

  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    timeout: 15_000,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const uint8 = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '14mm', right: '14mm', bottom: '14mm', left: '14mm' },
    });
    return Buffer.from(uint8);
  } finally {
    await browser.close();
  }
}

export async function generateReceiptPdfWithPdfKit(data: ReceiptPdfInput): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const modeLabel = MODE_LABELS[data.mode] ?? data.mode;
    const dateText = formatDateTimeDDMMYYYYIST(data.paidAt);

    doc.fontSize(18).fillColor('#0f766e').text(data.clinicName);
    doc.fontSize(10).fillColor('#475569');
    if (data.clinicAddress) doc.text(data.clinicAddress);
    const metaParts = [
      data.clinicPhone ? `Phone: ${data.clinicPhone}` : '',
      data.clinicRegistrationNo ? `Reg: ${data.clinicRegistrationNo}` : '',
      data.clinicGstin ? `GSTIN: ${data.clinicGstin}` : '',
    ].filter(Boolean);
    if (metaParts.length > 0) doc.text(metaParts.join(' | '));

    doc.moveDown(0.8);
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#0f766e').lineWidth(1.5).stroke();
    doc.moveDown(0.8);

    doc
      .fontSize(14)
      .fillColor('#0f172a')
      .text(data.isReversal ? 'REVERSAL RECEIPT' : 'PAYMENT RECEIPT', { continued: true })
      .fontSize(12)
      .fillColor('#0f766e')
      .text(`   ${data.receiptNo}`, { align: 'right' });

    doc.fontSize(10).fillColor('#475569').text(`Date/Time: ${dateText}`);

    if (data.isReversal) {
      doc.moveDown(0.6);
      doc
        .fontSize(10)
        .fillColor('#991b1b')
        .text(
          `REVERSAL ENTRY: Reverses ${data.reversalOfReceiptNo ?? ''}. Reason: ${data.reversalReason ?? ''}`,
        );
    }

    doc.moveDown(0.8);
    doc
      .fontSize(11)
      .fillColor('#0f172a')
      .text(`Patient: ${data.patientName} (${data.patientUhid})`);
    doc.fontSize(10).fillColor('#475569').text(`Mobile: ${data.patientMobile}`);
    doc.text(`Invoice Reference: ${data.invoiceRef}`);
    doc.text(`Payment Mode: ${modeLabel}${data.reference ? ` | Ref: ${data.reference}` : ''}`);
    if (data.note) doc.text(`Note: ${data.note}`);

    doc.moveDown(1);
    doc
      .fontSize(13)
      .fillColor('#0f172a')
      .text(`Amount: ${formatINR(data.amountPaise, { asciiPrefix: true })}`);
    doc
      .fontSize(10)
      .fillColor('#334155')
      .text(`In Words: ${paiseToIndianWords(data.amountPaise)}`);

    doc.moveDown(0.8);
    doc
      .fontSize(10)
      .fillColor('#0f172a')
      .text(`Invoice Total: ${formatINR(data.invoiceTotalPaise, { asciiPrefix: true })}`)
      .text(`Total Paid to Date: ${formatINR(data.invoicePaidPaise, { asciiPrefix: true })}`)
      .text(`Balance Due: ${formatINR(data.invoiceBalancePaise, { asciiPrefix: true })}`);

    doc.moveDown(1);
    doc.fontSize(10).fillColor('#475569').text(`Recorded by: ${data.receivedByName}`);
    doc.moveDown(1.5);
    doc
      .fontSize(9)
      .fillColor('#64748b')
      .text('Computer-generated clinic payment receipt (Asia/Kolkata)', { align: 'center' });

    doc.end();
  });
}

export async function generatePaymentReceiptPdf(data: ReceiptPdfInput): Promise<{
  buffer: Buffer;
  engine: 'puppeteer' | 'pdfkit';
}> {
  const preferPdfKit =
    process.env.PDF_ENGINE === 'pdfkit' ||
    process.env.NODE_ENV === 'test' ||
    Boolean(process.env.VERCEL);
  if (!preferPdfKit) {
    try {
      const html = renderReceiptHtml(data);
      const buffer = await generateReceiptPdfWithPuppeteer(html);
      return { buffer, engine: 'puppeteer' };
    } catch (err) {
      logger.warn('Puppeteer PDF generation unavailable, falling back to PDFKit', {
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  }
  const buffer = await generateReceiptPdfWithPdfKit(data);
  return { buffer, engine: 'pdfkit' };
}

export interface InvoicePdfLineItem {
  description: string;
  quantity: number;
  ratePaise: number;
  discountPaise: number;
  taxPct: number;
  taxPaise: number;
  amountPaise: number;
}

export interface InvoicePdfPaymentEntry {
  receiptNo: string;
  paidAt: Date;
  mode: string;
  reference?: string;
  amountPaise: number;
}

export interface InvoicePdfInput {
  kind: 'invoice' | 'credit_note';
  status: 'draft' | 'finalized' | 'cancelled';
  isDuplicate: boolean;
  hasCreditNote?: boolean;
  creditNoteNo?: string;
  invoiceNo: string;
  issuedAt: Date;
  creditNoteForInvoiceNo?: string;
  creditNoteReason?: string;
  clinic: {
    name: string;
    address: string;
    phone: string;
    registrationNo: string;
    gstin?: string;
    logoDataUri?: string;
    logoBuffer?: Buffer;
    stampDataUri?: string;
    stampBuffer?: Buffer;
  };
  patient: {
    name: string;
    uhid: string;
    ageYears?: number | null;
    gender: string;
    mobile: string;
  };
  doctor: {
    name: string;
    speciality?: string;
    registrationNo?: string;
    signatureDataUri?: string;
    signatureBuffer?: Buffer;
    allowSignatureOnBills: boolean;
  } | null;
  items: InvoicePdfLineItem[];
  subtotalPaise: number;
  invoiceDiscountPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  payments: InvoicePdfPaymentEntry[];
  paidPaise: number;
  balancePaise: number;
  paymentStatus: 'PAID' | 'PARTLY PAID' | 'DUE';
  notes?: string;
  verificationUrl?: string;
  qrDataUri?: string;
  qrBuffer?: Buffer;
}

function formatGenderLabel(gender: string): string {
  const g = gender.trim().toLowerCase();
  if (g === 'male') return 'Male';
  if (g === 'female') return 'Female';
  if (g === 'other') return 'Other';
  return gender;
}

function paymentStatusColors(status: InvoicePdfInput['paymentStatus']): {
  bg: string;
  border: string;
  text: string;
} {
  if (status === 'PAID') {
    return { bg: '#ecfdf5', border: '#a7f3d0', text: '#065f46' };
  }
  if (status === 'PARTLY PAID') {
    return { bg: '#fffbeb', border: '#fde68a', text: '#92400e' };
  }
  return { bg: '#fef2f2', border: '#fecaca', text: '#991b1b' };
}

export function renderInvoiceHtml(data: InvoicePdfInput): string {
  const isCreditNote = data.kind === 'credit_note';
  const docTitle = isCreditNote
    ? 'CREDIT NOTE'
    : data.status === 'draft'
      ? 'PROFORMA INVOICE (DRAFT)'
      : 'INVOICE';
  const issuedDate = formatDateDDMMYYYY(data.issuedAt);
  const totalWords = paiseToIndianWords(data.totalPaise);
  const statusPalette = paymentStatusColors(data.paymentStatus);
  const hasAnyTax = data.taxPaise > 0 || data.items.some((item) => item.taxPct > 0);
  const ageSexText = [
    data.patient.ageYears !== undefined && data.patient.ageYears !== null
      ? `${data.patient.ageYears} yrs`
      : null,
    data.patient.gender ? formatGenderLabel(data.patient.gender) : null,
  ]
    .filter(Boolean)
    .join(' / ');

  const watermarkText =
    data.status === 'draft'
      ? 'DRAFT'
      : data.isDuplicate
        ? 'DUPLICATE COPY'
        : data.status === 'cancelled'
          ? 'CANCELLED'
          : '';

  const showDoctorSig = Boolean(
    data.doctor && data.doctor.allowSignatureOnBills && data.doctor.signatureDataUri,
  );

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(data.invoiceNo)} — ${escapeHtml(data.clinic.name)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 12px; line-height: 1.45; }
    .sheet { position: relative; border: 1px solid #cbd5e1; border-radius: 6px; padding: 22px 24px; max-width: 780px; margin: 0 auto; background: #fff; overflow: hidden; }
    .watermark {
      position: fixed;
      top: 44%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-32deg);
      font-size: 56px;
      font-weight: 800;
      letter-spacing: 0.14em;
      color: rgba(100, 116, 139, 0.14);
      pointer-events: none;
      white-space: nowrap;
      z-index: 10;
      text-transform: uppercase;
    }
    .content { position: relative; z-index: 2; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #0f766e; padding-bottom: 12px; margin-bottom: 14px; }
    .brand { display: flex; align-items: flex-start; gap: 12px; }
    .logo { max-width: 68px; max-height: 68px; object-fit: contain; border-radius: 4px; }
    .clinic-name { font-size: 19px; font-weight: 700; color: #0f766e; margin: 0 0 3px; }
    .muted { color: #475569; font-size: 11px; margin: 1px 0; }
    .doc-meta { text-align: right; }
    .doc-title { font-size: 15px; font-weight: 800; letter-spacing: 0.06em; color: #0f172a; margin: 0; }
    .inv-no { font-family: ui-monospace, monospace; font-size: 13px; font-weight: 700; color: #0f766e; margin: 3px 0; }
    .pay-status-pill {
      display: inline-block;
      margin-top: 4px;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.05em;
      background: ${statusPalette.bg};
      border: 1px solid ${statusPalette.border};
      color: ${statusPalette.text};
    }
    .duplicate-tag {
      display: inline-block;
      margin-top: 4px;
      margin-left: 4px;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 10px;
      font-weight: 700;
      background: #f1f5f9;
      border: 1px solid #94a3b8;
      color: #334155;
    }
    .cn-banner { background: #fff7ed; border: 1px solid #fed7aa; color: #9a3412; border-radius: 4px; padding: 8px 12px; margin-bottom: 12px; font-size: 11px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px; }
    .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 10px 12px; }
    .box-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin: 0 0 3px; font-weight: 600; }
    .box-val { font-size: 13px; font-weight: 700; margin: 0 0 2px; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    th, td { border: 1px solid #e2e8f0; padding: 7px 9px; text-align: left; }
    th { background: #f1f5f9; font-size: 11px; color: #334155; font-weight: 600; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .totals-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 14px; }
    .words-box { flex: 1; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 10px 12px; font-size: 11px; }
    .summary-table { width: 260px; margin-bottom: 0; }
    .summary-table td { border: 1px solid #e2e8f0; padding: 5px 9px; font-size: 11px; }
    .summary-table .grand td { background: #f0fdfa; font-weight: 700; font-size: 12px; color: #0f766e; }
    .payments-section { margin-bottom: 14px; }
    .section-heading { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; margin: 0 0 6px; }
    .footer { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-top: 1px solid #cbd5e1; padding-top: 14px; margin-top: 12px; }
    .qr-box { display: flex; align-items: center; gap: 10px; }
    .qr-img { width: 74px; height: 74px; border: 1px solid #e2e8f0; padding: 2px; background: #fff; }
    .auth-block { text-align: right; min-width: 220px; }
    .stamp-sig-box { position: relative; width: 220px; height: 88px; margin-left: auto; }
    .doctor-sig { position: absolute; left: 8px; bottom: 4px; max-width: 142px; max-height: 52px; object-fit: contain; z-index: 1; }
    .clinic-stamp { position: absolute; right: 6px; top: 2px; max-width: 88px; max-height: 78px; object-fit: contain; opacity: 0.88; z-index: 2; }
    .auth-meta { border-top: 1px solid #cbd5e1; padding-top: 4px; margin-top: 4px; }
    .auth-name { font-size: 12px; font-weight: 700; color: #0f172a; margin: 0; }
    .footer-note { margin-top: 12px; font-size: 10px; color: #64748b; text-align: center; }
  </style>
</head>
<body>
  <div class="sheet">
    ${watermarkText ? `<div class="watermark">${escapeHtml(watermarkText)}</div>` : ''}
    <div class="content">
      <div class="header">
        <div class="brand">
          ${data.clinic.logoDataUri ? `<img class="logo" src="${data.clinic.logoDataUri}" alt="Clinic logo" />` : ''}
          <div>
            <h1 class="clinic-name">${escapeHtml(data.clinic.name)}</h1>
            ${data.clinic.address ? `<p class="muted">${escapeHtml(data.clinic.address)}</p>` : ''}
            <p class="muted">
              ${[
                data.clinic.phone ? `Phone: ${escapeHtml(data.clinic.phone)}` : '',
                data.clinic.registrationNo ? `Reg: ${escapeHtml(data.clinic.registrationNo)}` : '',
                data.clinic.gstin ? `GSTIN: ${escapeHtml(data.clinic.gstin)}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>
        <div class="doc-meta">
          <p class="doc-title">${escapeHtml(docTitle)}</p>
          <p class="inv-no">${escapeHtml(data.invoiceNo)}</p>
          <p class="muted">Date: ${escapeHtml(issuedDate)}</p>
          <div>
            ${
              !isCreditNote
                ? data.hasCreditNote
                  ? `<span class="pay-status-pill" style="background:#fff7ed;border-color:#fed7aa;color:#9a3412;">CREDITED / VOID</span>`
                  : `<span class="pay-status-pill">${escapeHtml(data.paymentStatus)}</span>`
                : ''
            }
            ${data.isDuplicate ? `<span class="duplicate-tag">DUPLICATE COPY</span>` : ''}
          </div>
        </div>
      </div>

      ${
        isCreditNote
          ? `<div class="cn-banner">
              <strong>Credit Note Against Invoice:</strong> ${escapeHtml(data.creditNoteForInvoiceNo ?? '')}
              ${data.creditNoteReason ? ` · Reason: ${escapeHtml(data.creditNoteReason)}` : ''}
            </div>`
          : data.hasCreditNote
            ? `<div class="cn-banner">
                <strong>Voided by Credit Note:</strong> ${escapeHtml(data.creditNoteNo ?? '')}
              </div>`
            : ''
      }

      <div class="grid">
        <div class="box">
          <p class="box-label">Patient Details</p>
          <p class="box-val">${escapeHtml(data.patient.name)}</p>
          <p class="muted">Patient ID: ${escapeHtml(data.patient.uhid)}${ageSexText ? ` · ${escapeHtml(ageSexText)}` : ''}</p>
          <p class="muted">Mobile: ${escapeHtml(data.patient.mobile)}</p>
        </div>
        <div class="box">
          <p class="box-label">Consulting Doctor</p>
          ${
            data.doctor
              ? `<p class="box-val">${escapeHtml(data.doctor.name)}</p>
                 ${data.doctor.speciality ? `<p class="muted">${escapeHtml(data.doctor.speciality)}</p>` : ''}
                 ${data.doctor.registrationNo ? `<p class="muted">Reg. No: ${escapeHtml(data.doctor.registrationNo)}</p>` : ''}`
              : `<p class="box-val">Outpatient Clinic Billing</p>
                 <p class="muted">No specific doctor assigned</p>`
          }
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th style="width: 34px;">#</th>
            <th>Description</th>
            <th class="num" style="width: 48px;">Qty</th>
            <th class="num" style="width: 90px;">Rate</th>
            <th class="num" style="width: 82px;">Discount</th>
            ${hasAnyTax ? '<th class="num" style="width: 86px;">Tax</th>' : ''}
            <th class="num" style="width: 98px;">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${data.items
            .map(
              (item, idx) => `<tr>
              <td>${idx + 1}</td>
              <td>${escapeHtml(item.description)}</td>
              <td class="num">${item.quantity}</td>
              <td class="num">${escapeHtml(formatINR(item.ratePaise))}</td>
              <td class="num">${item.discountPaise > 0 ? escapeHtml(formatINR(item.discountPaise)) : '—'}</td>
              ${
                hasAnyTax
                  ? `<td class="num">${item.taxPaise > 0 ? `${escapeHtml(formatINR(item.taxPaise))} (${item.taxPct}%)` : '—'}</td>`
                  : ''
              }
              <td class="num"><strong>${escapeHtml(formatINR(item.amountPaise))}</strong></td>
            </tr>`,
            )
            .join('')}
        </tbody>
      </table>

      <div class="totals-row">
        <div class="words-box">
          <p style="margin: 0 0 4px;"><strong>Amount in words:</strong> ${escapeHtml(totalWords)}</p>
          ${data.notes ? `<p class="muted" style="margin: 4px 0 0;">Note: ${escapeHtml(data.notes)}</p>` : ''}
        </div>
        <table class="summary-table">
          <tbody>
            <tr>
              <td>Subtotal</td>
              <td class="num">${escapeHtml(formatINR(data.subtotalPaise))}</td>
            </tr>
            ${
              data.discountPaise > 0
                ? `<tr><td>Total Discount</td><td class="num">-${escapeHtml(formatINR(data.discountPaise))}</td></tr>`
                : ''
            }
            ${
              hasAnyTax
                ? `<tr><td>Tax</td><td class="num">${escapeHtml(formatINR(data.taxPaise))}</td></tr>`
                : ''
            }
            <tr class="grand">
              <td>${isCreditNote ? 'Credit Total' : 'Invoice Total'}</td>
              <td class="num">${escapeHtml(formatINR(data.totalPaise))}</td>
            </tr>
            ${
              !isCreditNote
                ? `<tr><td>Paid to Date</td><td class="num">${escapeHtml(formatINR(data.paidPaise))}</td></tr>
                   <tr><td><strong>Balance Due</strong></td><td class="num"><strong>${escapeHtml(formatINR(data.balancePaise))}</strong></td></tr>`
                : ''
            }
          </tbody>
        </table>
      </div>

      ${
        !isCreditNote && data.payments.length > 0
          ? `<div class="payments-section">
              <p class="section-heading">Payments Recorded</p>
              <table>
                <thead>
                  <tr>
                    <th>Receipt No.</th>
                    <th>Date</th>
                    <th>Mode</th>
                    <th>Reference</th>
                    <th class="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  ${data.payments
                    .map(
                      (p) => `<tr>
                      <td style="font-family: ui-monospace, monospace;">${escapeHtml(p.receiptNo)}</td>
                      <td>${escapeHtml(formatDateDDMMYYYY(p.paidAt))}</td>
                      <td>${escapeHtml(MODE_LABELS[p.mode] ?? p.mode)}</td>
                      <td>${p.reference ? escapeHtml(p.reference) : '—'}</td>
                      <td class="num">${escapeHtml(formatINR(p.amountPaise))}</td>
                    </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
          : ''
      }

      <div class="footer">
        <div>
          ${
            data.qrDataUri
              ? `<div class="qr-box">
                  <img class="qr-img" src="${data.qrDataUri}" alt="Verification QR" />
                  <div>
                    <p style="margin: 0 0 2px; font-weight: 700; font-size: 11px;">Verify Invoice</p>
                    <p class="muted">Scan QR code to verify invoice number, date, and amount.</p>
                  </div>
                </div>`
              : `<p class="muted">Draft bill preview — finalize to generate official invoice number and verification QR.</p>`
          }
        </div>
        <div class="auth-block">
          <div class="stamp-sig-box">
            ${showDoctorSig ? `<img class="doctor-sig" src="${data.doctor!.signatureDataUri}" alt="Doctor signature" />` : ''}
            ${data.clinic.stampDataUri ? `<img class="clinic-stamp" src="${data.clinic.stampDataUri}" alt="Clinic stamp" />` : ''}
          </div>
          <div class="auth-meta">
            ${
              data.doctor
                ? `<p class="auth-name">${escapeHtml(data.doctor.name)}</p>
                   ${data.doctor.registrationNo ? `<p class="muted">Reg. No: ${escapeHtml(data.doctor.registrationNo)}</p>` : ''}`
                : `<p class="auth-name">${escapeHtml(data.clinic.name)}</p>
                   <p class="muted">Authorized Signatory</p>`
            }
          </div>
        </div>
      </div>

      <p class="footer-note">Computer-generated outpatient clinic bill · Time zone Asia/Kolkata</p>
    </div>
  </div>
</body>
</html>`;
}

async function toPdfKitPngBuffer(buffer: Buffer | undefined): Promise<Buffer | null> {
  if (!buffer) return null;
  try {
    return await sharp(buffer).png().toBuffer();
  } catch {
    return null;
  }
}

export async function generateInvoicePdfWithPuppeteer(html: string): Promise<Buffer> {
  return generateReceiptPdfWithPuppeteer(html);
}

export async function generateInvoicePdfWithPdfKit(data: InvoicePdfInput): Promise<Buffer> {
  const [logoPng, stampPng, sigPng] = await Promise.all([
    toPdfKitPngBuffer(data.clinic.logoBuffer),
    toPdfKitPngBuffer(data.clinic.stampBuffer),
    data.doctor?.allowSignatureOnBills ? toPdfKitPngBuffer(data.doctor.signatureBuffer) : null,
  ]);

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const isCreditNote = data.kind === 'credit_note';
    const docTitle = isCreditNote
      ? 'CREDIT NOTE'
      : data.status === 'draft'
        ? 'PROFORMA INVOICE (DRAFT)'
        : 'INVOICE';
    const issuedDate = formatDateDDMMYYYY(data.issuedAt);
    const hasAnyTax = data.taxPaise > 0 || data.items.some((item) => item.taxPct > 0);
    const watermarkText =
      data.status === 'draft'
        ? 'DRAFT'
        : data.isDuplicate
          ? 'DUPLICATE COPY'
          : data.status === 'cancelled'
            ? 'CANCELLED'
            : '';

    const drawWatermark = () => {
      if (!watermarkText) return;
      doc.save();
      doc.rotate(-32, { origin: [297, 420] });
      doc.opacity(0.14).fontSize(52).fillColor('#64748b').text(watermarkText, 80, 390, {
        width: 440,
        align: 'center',
      });
      doc.restore();
    };

    drawWatermark();

    // Header
    const headerTop = doc.y;
    let textStartX = 42;
    if (logoPng) {
      try {
        doc.image(logoPng, 42, headerTop, { fit: [52, 52] });
        textStartX = 104;
      } catch {
        // Skip invalid image safely
      }
    }

    doc.fontSize(17).fillColor('#0f766e').text(data.clinic.name, textStartX, headerTop, {
      width: 280,
    });
    doc.fontSize(9).fillColor('#475569');
    if (data.clinic.address) doc.text(data.clinic.address, textStartX, doc.y, { width: 280 });
    const clinicMeta = [
      data.clinic.phone ? `Phone: ${data.clinic.phone}` : '',
      data.clinic.registrationNo ? `Reg: ${data.clinic.registrationNo}` : '',
      data.clinic.gstin ? `GSTIN: ${data.clinic.gstin}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    if (clinicMeta) doc.text(clinicMeta, textStartX, doc.y, { width: 280 });

    const leftBottomY = Math.max(doc.y, headerTop + (logoPng ? 54 : 0));

    doc.fontSize(13).fillColor('#0f172a').text(docTitle, 380, headerTop, {
      width: 173,
      align: 'right',
    });
    doc
      .fontSize(11)
      .fillColor('#0f766e')
      .text(data.invoiceNo, 380, doc.y + 2, {
        width: 173,
        align: 'right',
      });
    doc
      .fontSize(9)
      .fillColor('#475569')
      .text(`Date: ${issuedDate}`, 380, doc.y + 2, {
        width: 173,
        align: 'right',
      });
    if (!isCreditNote && data.hasCreditNote) {
      doc
        .fontSize(10)
        .fillColor('#9a3412')
        .text('Status: CREDITED / VOID', 380, doc.y + 3, {
          width: 173,
          align: 'right',
        });
    } else if (!isCreditNote) {
      const statusColor =
        data.paymentStatus === 'PAID'
          ? '#065f46'
          : data.paymentStatus === 'PARTLY PAID'
            ? '#92400e'
            : '#991b1b';
      doc
        .fontSize(10)
        .fillColor(statusColor)
        .text(`Payment: ${data.paymentStatus}`, 380, doc.y + 3, {
          width: 173,
          align: 'right',
        });
    }
    if (data.isDuplicate) {
      doc
        .fontSize(9)
        .fillColor('#334155')
        .text('DUPLICATE COPY', 380, doc.y + 2, {
          width: 173,
          align: 'right',
        });
    }

    const dividerY = Math.max(leftBottomY, doc.y) + 10;
    doc.moveTo(42, dividerY).lineTo(553, dividerY).strokeColor('#0f766e').lineWidth(1.5).stroke();
    doc.y = dividerY + 10;

    if (isCreditNote) {
      doc
        .fontSize(10)
        .fillColor('#9a3412')
        .text(
          `Credit Note against ${data.creditNoteForInvoiceNo ?? ''}${data.creditNoteReason ? ` — Reason: ${data.creditNoteReason}` : ''}`,
        );
      doc.moveDown(0.5);
    } else if (data.hasCreditNote) {
      doc
        .fontSize(10)
        .fillColor('#9a3412')
        .text(`Voided by Credit Note: ${data.creditNoteNo ?? ''}`);
      doc.moveDown(0.5);
    }

    // Patient & Doctor info
    const infoY = doc.y;
    const ageSex = [
      data.patient.ageYears !== undefined && data.patient.ageYears !== null
        ? `${data.patient.ageYears} yrs`
        : null,
      data.patient.gender ? formatGenderLabel(data.patient.gender) : null,
    ]
      .filter(Boolean)
      .join(' / ');

    doc.fontSize(9).fillColor('#64748b').text('PATIENT DETAILS', 42, infoY);
    doc
      .fontSize(11)
      .fillColor('#0f172a')
      .text(data.patient.name, 42, doc.y + 1, { width: 250 });
    doc
      .fontSize(9)
      .fillColor('#475569')
      .text(`Patient ID: ${data.patient.uhid}${ageSex ? ` | ${ageSex}` : ''}`, 42, doc.y + 1, {
        width: 250,
      })
      .text(`Mobile: ${data.patient.mobile}`, 42, doc.y + 1, { width: 250 });
    const patBottomY = doc.y;

    doc.fontSize(9).fillColor('#64748b').text('CONSULTING DOCTOR', 310, infoY);
    if (data.doctor) {
      doc
        .fontSize(11)
        .fillColor('#0f172a')
        .text(data.doctor.name, 310, doc.y + 1, { width: 243 });
      doc.fontSize(9).fillColor('#475569');
      if (data.doctor.speciality) {
        doc.text(data.doctor.speciality, 310, doc.y + 1, { width: 243 });
      }
      if (data.doctor.registrationNo) {
        doc.text(`Reg. No: ${data.doctor.registrationNo}`, 310, doc.y + 1, { width: 243 });
      }
    } else {
      doc
        .fontSize(10)
        .fillColor('#0f172a')
        .text('Outpatient Clinic Billing', 310, doc.y + 1);
    }

    doc.y = Math.max(patBottomY, doc.y) + 12;

    // Items table header
    const drawItemsHeader = (yPos: number) => {
      doc.rect(42, yPos, 511, 20).fill('#f1f5f9');
      doc.fontSize(9).fillColor('#334155');
      doc.text('#', 48, yPos + 5, { width: 22 });
      doc.text('Description', 72, yPos + 5, { width: 195 });
      doc.text('Qty', 270, yPos + 5, { width: 32, align: 'right' });
      doc.text('Rate', 306, yPos + 5, { width: 68, align: 'right' });
      doc.text('Disc', 378, yPos + 5, { width: 58, align: 'right' });
      if (hasAnyTax) {
        doc.text('Tax', 438, yPos + 5, { width: 48, align: 'right' });
      }
      doc.text('Amount', 488, yPos + 5, { width: 60, align: 'right' });
    };

    drawItemsHeader(doc.y);
    let rowY = doc.y + 22;

    const nextPageWithWatermark = () => {
      doc.addPage();
      drawWatermark();
    };

    data.items.forEach((item, idx) => {
      if (rowY > 680) {
        nextPageWithWatermark();
        drawItemsHeader(42);
        rowY = 64;
      }
      doc.fontSize(9).fillColor('#0f172a');
      doc.text(String(idx + 1), 48, rowY, { width: 22 });
      doc.text(item.description, 72, rowY, { width: 195 });
      const descBottom = doc.y;
      doc.text(String(item.quantity), 270, rowY, { width: 32, align: 'right' });
      doc.text(formatINR(item.ratePaise, { asciiPrefix: true }), 306, rowY, {
        width: 68,
        align: 'right',
      });
      doc.text(
        item.discountPaise > 0 ? formatINR(item.discountPaise, { asciiPrefix: true }) : '-',
        378,
        rowY,
        { width: 58, align: 'right' },
      );
      if (hasAnyTax) {
        doc.text(
          item.taxPaise > 0 ? formatINR(item.taxPaise, { asciiPrefix: true }) : '-',
          438,
          rowY,
          { width: 48, align: 'right' },
        );
      }
      doc.text(formatINR(item.amountPaise, { asciiPrefix: true }), 488, rowY, {
        width: 60,
        align: 'right',
      });
      rowY = Math.max(descBottom, rowY + 14) + 4;
      doc
        .moveTo(42, rowY - 2)
        .lineTo(553, rowY - 2)
        .strokeColor('#e2e8f0')
        .lineWidth(0.5)
        .stroke();
    });

    doc.y = rowY + 8;

    if (doc.y > 650) {
      nextPageWithWatermark();
    }

    // Totals & words
    const totalsY = doc.y;
    doc
      .fontSize(9)
      .fillColor('#0f172a')
      .text(`Amount in words: ${paiseToIndianWords(data.totalPaise)}`, 42, totalsY, { width: 290 });
    if (data.notes) {
      doc
        .fontSize(8.5)
        .fillColor('#475569')
        .text(`Note: ${data.notes}`, 42, doc.y + 4, {
          width: 290,
        });
    }
    const wordsBottom = doc.y;

    let sumY = totalsY;
    const printSumLine = (label: string, val: string, bold = false) => {
      doc.fontSize(bold ? 10 : 9).fillColor(bold ? '#0f766e' : '#334155');
      doc.text(label, 355, sumY, { width: 105 });
      doc.text(val, 460, sumY, { width: 93, align: 'right' });
      sumY += bold ? 16 : 14;
    };

    printSumLine('Subtotal', formatINR(data.subtotalPaise, { asciiPrefix: true }));
    if (data.discountPaise > 0) {
      printSumLine('Discount', `-${formatINR(data.discountPaise, { asciiPrefix: true })}`);
    }
    if (hasAnyTax) {
      printSumLine('Tax', formatINR(data.taxPaise, { asciiPrefix: true }));
    }
    printSumLine(
      isCreditNote ? 'Credit Total' : 'Invoice Total',
      formatINR(data.totalPaise, { asciiPrefix: true }),
      true,
    );
    if (!isCreditNote) {
      printSumLine('Paid to Date', formatINR(data.paidPaise, { asciiPrefix: true }));
      printSumLine('Balance Due', formatINR(data.balancePaise, { asciiPrefix: true }), true);
    }

    doc.y = Math.max(wordsBottom, sumY) + 10;

    // Payments list
    if (!isCreditNote && data.payments.length > 0) {
      if (doc.y > 660) nextPageWithWatermark();
      doc.fontSize(9.5).fillColor('#334155').text('PAYMENTS RECORDED', 42, doc.y);
      doc.y += 4;
      for (const p of data.payments) {
        if (doc.y > 660) nextPageWithWatermark();
        const py = doc.y;
        const modeLabel = MODE_LABELS[p.mode] ?? p.mode;
        doc
          .fontSize(8.5)
          .fillColor('#0f172a')
          .text(
            `${p.receiptNo}  |  ${formatDateDDMMYYYY(p.paidAt)}  |  ${modeLabel}${p.reference ? ` (${p.reference})` : ''}`,
            42,
            py,
            { width: 390 },
          );
        const payBottom = doc.y;
        doc.text(formatINR(p.amountPaise, { asciiPrefix: true }), 440, py, {
          width: 113,
          align: 'right',
        });
        doc.y = Math.max(payBottom, py + 13);
      }
      doc.y += 8;
    }

    // Ensure enough room for footer (QR + Stamp/Signature)
    if (doc.y > 640) {
      nextPageWithWatermark();
    }

    const footerY = Math.max(doc.y + 8, 650);
    doc
      .moveTo(42, footerY - 8)
      .lineTo(553, footerY - 8)
      .strokeColor('#cbd5e1')
      .lineWidth(0.75)
      .stroke();

    // Left: QR code
    if (data.qrBuffer) {
      try {
        doc.image(data.qrBuffer, 42, footerY, { width: 64, height: 64 });
        doc
          .fontSize(8.5)
          .fillColor('#0f172a')
          .text('Verify Invoice', 114, footerY + 10, { width: 180 });
        doc
          .fontSize(7.5)
          .fillColor('#475569')
          .text('Scan QR to verify invoice number, date, and amount.', 114, footerY + 23, {
            width: 180,
          });
      } catch {
        // Ignore QR image failure
      }
    } else {
      doc
        .fontSize(8)
        .fillColor('#64748b')
        .text(
          'Draft preview — finalize to issue invoice number & QR verification.',
          42,
          footerY + 10,
          {
            width: 220,
          },
        );
    }

    // Right: Doctor signature slightly overlapped by Clinic Stamp + Doctor Name & Reg No below
    if (sigPng) {
      try {
        doc.image(sigPng, 355, footerY + 12, { fit: [120, 44] });
      } catch {
        // Ignore invalid signature image
      }
    }
    if (stampPng) {
      try {
        doc.save();
        doc.opacity(0.88);
        doc.image(stampPng, 452, footerY, { fit: [72, 72] });
        doc.restore();
      } catch {
        // Ignore invalid stamp image
      }
    }

    const sigLineY = footerY + 72;
    doc.moveTo(355, sigLineY).lineTo(553, sigLineY).strokeColor('#cbd5e1').lineWidth(0.75).stroke();
    if (data.doctor) {
      doc
        .fontSize(9.5)
        .fillColor('#0f172a')
        .text(data.doctor.name, 355, sigLineY + 4, {
          width: 198,
          align: 'right',
        });
      if (data.doctor.registrationNo) {
        doc
          .fontSize(8)
          .fillColor('#475569')
          .text(`Reg. No: ${data.doctor.registrationNo}`, 355, sigLineY + 16, {
            width: 198,
            align: 'right',
          });
      }
    } else {
      doc
        .fontSize(9)
        .fillColor('#0f172a')
        .text(data.clinic.name, 355, sigLineY + 4, {
          width: 198,
          align: 'right',
        });
      doc
        .fontSize(8)
        .fillColor('#475569')
        .text('Authorized Signatory', 355, sigLineY + 16, {
          width: 198,
          align: 'right',
        });
    }

    doc
      .fontSize(8)
      .fillColor('#64748b')
      .text('Computer-generated outpatient clinic bill (Asia/Kolkata)', 42, 775, {
        width: 511,
        align: 'center',
      });

    doc.end();
  });
}

export async function generateInvoicePdf(data: InvoicePdfInput): Promise<{
  buffer: Buffer;
  engine: 'puppeteer' | 'pdfkit';
}> {
  const preferPdfKit =
    process.env.PDF_ENGINE === 'pdfkit' ||
    process.env.NODE_ENV === 'test' ||
    Boolean(process.env.VERCEL);
  if (!preferPdfKit) {
    try {
      const html = renderInvoiceHtml(data);
      const buffer = await generateInvoicePdfWithPuppeteer(html);
      return { buffer, engine: 'puppeteer' };
    } catch (err) {
      logger.warn('Puppeteer invoice PDF generation unavailable, falling back to PDFKit', {
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  }
  const buffer = await generateInvoicePdfWithPdfKit(data);
  return { buffer, engine: 'pdfkit' };
}
