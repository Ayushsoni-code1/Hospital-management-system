import { BadRequestError } from './errors.js';

export interface InvoiceItemInput {
  serviceId?: string;
  medicineId?: string;
  description: string;
  quantity: number;
  ratePaise: number;
  discountPaise?: number;
  taxPct?: number;
}

export interface ComputedInvoiceItem {
  serviceId?: string;
  medicineId?: string;
  description: string;
  quantity: number;
  ratePaise: number;
  discountPaise: number;
  taxPct: number;
  taxPaise: number;
  amountPaise: number;
}

export interface ComputedInvoiceTotals {
  items: ComputedInvoiceItem[];
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
}

export function assertIntegerPaise(value: number, label = 'Amount'): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new BadRequestError(`${label} must be a non-negative integer in paise`);
  }
  return value;
}

export function computeInvoiceItem(input: InvoiceItemInput): ComputedInvoiceItem {
  const description = input.description.trim();
  if (!description) {
    throw new BadRequestError('Invoice line item description is required');
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 1) {
    throw new BadRequestError('Line item quantity must be a positive integer');
  }
  assertIntegerPaise(input.ratePaise, 'Line item rate');
  const discountPaise = input.discountPaise ?? 0;
  assertIntegerPaise(discountPaise, 'Line item discount');

  const taxPct = input.taxPct ?? 0;
  if (!Number.isFinite(taxPct) || taxPct < 0 || taxPct > 100) {
    throw new BadRequestError('Tax percentage must be between 0 and 100');
  }

  const grossPaise = input.quantity * input.ratePaise;
  if (discountPaise > grossPaise) {
    throw new BadRequestError(`Discount cannot exceed line amount for "${description}"`);
  }

  const taxablePaise = grossPaise - discountPaise;
  const taxBps = Math.round(taxPct * 100);
  const taxPaise = Math.round((taxablePaise * taxBps) / 10000);
  const amountPaise = taxablePaise + taxPaise;

  return {
    ...(input.serviceId ? { serviceId: input.serviceId } : {}),
    ...(input.medicineId ? { medicineId: input.medicineId } : {}),
    description,
    quantity: input.quantity,
    ratePaise: input.ratePaise,
    discountPaise,
    taxPct: taxBps / 100,
    taxPaise,
    amountPaise,
  };
}

export function computeInvoiceTotals(
  rawItems: InvoiceItemInput[],
  invoiceDiscountPaise = 0,
): ComputedInvoiceTotals {
  if (rawItems.length === 0) {
    throw new BadRequestError('Invoice must include at least one line item');
  }
  assertIntegerPaise(invoiceDiscountPaise, 'Invoice discount');

  const items = rawItems.map(computeInvoiceItem);
  let subtotalPaise = 0;
  let lineDiscountSum = 0;
  let taxPaise = 0;

  for (const item of items) {
    subtotalPaise += item.quantity * item.ratePaise;
    lineDiscountSum += item.discountPaise;
    taxPaise += item.taxPaise;
  }

  const netAfterLineDiscounts = subtotalPaise - lineDiscountSum;
  if (invoiceDiscountPaise > netAfterLineDiscounts) {
    throw new BadRequestError('Invoice discount cannot exceed subtotal after line discounts');
  }

  const discountPaise = lineDiscountSum + invoiceDiscountPaise;
  const totalPaise = subtotalPaise - discountPaise + taxPaise;

  return {
    items,
    subtotalPaise,
    discountPaise,
    taxPaise,
    totalPaise,
  };
}

export function formatINR(paise: number, options?: { asciiPrefix?: boolean }): string {
  const safePaise = Number.isFinite(paise) ? Math.trunc(paise) : 0;
  const sign = safePaise < 0 ? '-' : '';
  const absPaise = Math.abs(safePaise);
  const rupees = absPaise / 100;
  const hasFractional = absPaise % 100 !== 0;

  const formattedNumber = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: hasFractional ? 2 : 0,
    maximumFractionDigits: hasFractional ? 2 : 0,
  }).format(rupees);

  const prefix = options?.asciiPrefix ? 'INR ' : '₹';
  return `${sign}${prefix}${formattedNumber}`;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  const ten = Math.floor(n / 10);
  const one = n % 10;
  return one === 0 ? (TENS[ten] ?? '') : `${TENS[ten]} ${ONES[one]}`;
}

function integerToIndianWords(num: number): string {
  if (num === 0) return 'Zero';

  const parts: string[] = [];
  const crore = Math.floor(num / 10_000_000);
  let rem = num % 10_000_000;
  const lakh = Math.floor(rem / 100_000);
  rem %= 100_000;
  const thousand = Math.floor(rem / 1000);
  rem %= 1000;
  const hundred = Math.floor(rem / 100);
  const tail = rem % 100;

  if (crore > 0) parts.push(`${integerToIndianWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundred > 0) parts.push(`${ONES[hundred]} Hundred`);
  if (tail > 0) parts.push(twoDigitsToWords(tail));

  return parts.join(' ').trim();
}

export function paiseToIndianWords(paise: number): string {
  const safe = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(safe / 100);
  const remPaise = safe % 100;
  const prefix = paise < 0 ? 'Minus ' : '';
  if (remPaise === 0) {
    return `${prefix}Rupees ${integerToIndianWords(rupees)} Only`;
  }
  return `${prefix}Rupees ${integerToIndianWords(rupees)} and ${twoDigitsToWords(remPaise)} Paise Only`;
}
