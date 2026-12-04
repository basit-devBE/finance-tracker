/**
 * Normalise a Ghanaian phone number to local 10-digit form "0XXXXXXXXX" (spec §2.1),
 * so numbers typed by the user and numbers found in SMS compare equal.
 * "+233 24 000 0000", "233240000000", "024-000-0000" → "0240000000". Returns null if invalid.
 */
export function normalizeGhanaPhone(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  if (/^233\d{9}$/.test(digits)) return `0${digits.slice(3)}`;
  if (/^0\d{9}$/.test(digits)) return digits;
  if (/^\d{9}$/.test(digits)) return `0${digits}`;
  return null;
}
