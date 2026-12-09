import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import puppeteer from 'puppeteer-core';
import { logger } from '../utils/logger.js';
import { formatINR, paiseToIndianWords } from '../utils/money.js';
import { formatDateTimeDDMMYYYYIST } from '../utils/time.js';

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
          ${data.clinicPhone ? `Phone: ${escapeHtml(data.clinicPhone)}` : ''}
          ${data.clinicRegistrationNo ? ` · Reg: ${escapeHtml(data.clinicRegistrationNo)}` : ''}
          ${data.clinicGstin ? ` · GSTIN: ${escapeHtml(data.clinicGstin)}` : ''}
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
  const preferPdfKit = process.env.PDF_ENGINE === 'pdfkit' || process.env.NODE_ENV === 'test';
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
