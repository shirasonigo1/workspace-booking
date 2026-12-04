/** Minor units per major unit for a currency, e.g. 100 for EUR, 1 for JPY. */
export function minorFactor(currency: string): number {
  const digits =
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  return 10 ** digits;
}

export function formatMoney(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(
    amountMinor / minorFactor(currency),
  );
}

/**
 * "12.50" → 1250 for EUR. String arithmetic, no floats. Returns null for anything that is not a
 * non-negative amount with at most the currency's number of decimals (so "1.005" EUR is refused, not rounded).
 */
export function parseMajorToMinor(text: string, currency: string): number | null {
  const digits = Math.round(Math.log10(minorFactor(currency)));
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m) return null;
  const [, whole, frac = ''] = m;
  if (frac.length > digits) return null;
  const minor = Number(whole + frac.padEnd(digits, '0'));
  return Number.isSafeInteger(minor) ? minor : null;
}
