/**
 * Amount chips on the Edit budget screen (mockup: 700 · 800 · 900 · 1,000 around a usual 840).
 * Whole cedis. Centred on what the user usually spends, rounded to 100; generic steps otherwise.
 */
export function budgetPresets(usualPesewas: number | null): number[] {
  if (usualPesewas == null || usualPesewas <= 0) return [200, 500, 1000, 2000];
  const cedis = usualPesewas / 100;
  const step = cedis < 300 ? 50 : 100;
  const base = Math.max(step, Math.round(cedis / step) * step);
  return [base - step, base, base + step, base + 2 * step].filter((n) => n > 0);
}
