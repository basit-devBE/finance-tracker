/**
 * Money helpers. All amounts are integer **pesewas** (GH₵1.00 = 100), spec §1.
 */

export const PESEWAS_PER_CEDI = 100;

/**
 * Parse what the user typed into pesewas.
 * Accepts "86", "86.5", "86.50", "1,234.50", " 12 ". Rejects negatives, more than two
 * decimals, empty input and anything non-numeric. Returns null when invalid.
 */
export function parseCedis(input: string): number | null {
  const trimmed = input.trim();
  // Commas only as proper thousands separators: "1,234.50" yes, "1,2,3" no.
  if (trimmed.includes(',') && !/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(trimmed)) return null;
  const cleaned = trimmed.replace(/,/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ''] = cleaned.split('.');
  const pesewas = Number(whole) * PESEWAS_PER_CEDI + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(pesewas) ? pesewas : null;
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

type FormatOptions = {
  /** Prefix "GH₵". Default true. */
  symbol?: boolean;
  /** Show "+" for positive and "−" for negative amounts. Default false (negatives still get "−"). */
  signed?: boolean;
};

/** 218640 → "GH₵2,186.40". Uses the true minus sign "−" for negatives. */
export function formatCedis(pesewas: number, { symbol = true, signed = false }: FormatOptions = {}) {
  if (!Number.isInteger(pesewas)) throw new Error(`formatCedis expects integer pesewas, got ${pesewas}`);
  const abs = Math.abs(pesewas);
  const whole = groupThousands(String(Math.floor(abs / PESEWAS_PER_CEDI)));
  const fraction = String(abs % PESEWAS_PER_CEDI).padStart(2, '0');
  const sign = pesewas < 0 ? '−' : signed && pesewas > 0 ? '+' : '';
  return `${sign}${symbol ? 'GH₵' : ''}${whole}.${fraction}`;
}

/** Like formatCedis, but drops a ".00": 90000 → "GH₵900", 61200 → "GH₵612". For plans and limits. */
export function formatCedisShort(pesewas: number, options: FormatOptions = {}) {
  return formatCedis(pesewas, options).replace(/\.00$/, '');
}

/** Whole cedis, rounded down: 4720 → "GH₵47". For "about GH₵47 a day" figures (spec §3.13). */
export function formatWholeCedis(pesewas: number, { symbol = true } = {}) {
  const cedis = Math.floor(Math.abs(pesewas) / PESEWAS_PER_CEDI);
  const sign = pesewas < 0 ? '−' : '';
  return `${sign}${symbol ? 'GH₵' : ''}${groupThousands(String(cedis))}`;
}
