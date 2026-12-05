/**
 * The Add screen's number pad works on the typed text ("86.5"), never on a float, so what the
 * user sees is exactly what gets saved (parseCedis turns it into pesewas).
 */

export type PadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back';

/** Up to GH₵99,999,999.99: plenty, and far from integer limits. */
const MAX_WHOLE_DIGITS = 8;

export function pressKey(text: string, key: PadKey): string {
  if (key === 'back') return text.slice(0, -1);
  const [whole, fraction] = text.split('.');
  if (key === '.') {
    if (fraction !== undefined) return text; // one dot only
    return (whole || '0') + '.';
  }
  if (fraction !== undefined) return fraction.length >= 2 ? text : text + key;
  if (whole === '0') return key; // "0" then "5" → "5", not "05"
  if (whole.length >= MAX_WHOLE_DIGITS) return text;
  return whole + key;
}

/** For the big amount: "1234.5" → "1,234.5"; empty → "0". */
export function displayTyped(text: string): string {
  if (!text) return '0';
  const [whole, fraction] = text.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

/** Stored pesewas back to keypad text for editing: 8600 → "86", 8650 → "86.50". */
export function typedFromPesewas(pesewas: number): string {
  const whole = Math.floor(pesewas / 100);
  const cents = pesewas % 100;
  return cents === 0 ? String(whole) : `${whole}.${String(cents).padStart(2, '0')}`;
}
