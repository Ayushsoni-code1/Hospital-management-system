import { describe, expect, it } from 'vitest';
import { formatDateIST, formatINR, rupeesToPaise } from '../src/lib/format';

describe('Locale formatting utilities', () => {
  it('formats paise into INR with Indian digit grouping', () => {
    expect(formatINR(12345600)).toBe('₹1,23,456');
    expect(formatINR(1200000)).toBe('₹12,000');
    expect(formatINR(12345)).toBe('₹123.45');
    expect(formatINR(0)).toBe('₹0');
    expect(formatINR(-50000)).toBe('-₹500');
  });

  it('formats dates as DD/MM/YYYY in Asia/Kolkata timezone', () => {
    // 2026-03-31 19:00 UTC is 2026-04-01 00:30 IST
    expect(formatDateIST('2026-03-31T19:00:00.000Z')).toBe('01/04/2026');
  });

  it('parses rupee inputs into integer paise and rejects empty or invalid strings', () => {
    expect(rupeesToPaise('')).toBeNull();
    expect(rupeesToPaise('   ')).toBeNull();
    expect(rupeesToPaise('0')).toBe(0);
    expect(rupeesToPaise('123.45')).toBe(12345);
    expect(rupeesToPaise('123.456')).toBeNull();
  });
});
