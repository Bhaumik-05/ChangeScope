import type { Weight } from './weights.ts';

/**
 * The points of a measured value in whole hundredths, halves up. The value has at most two decimals,
 * so it is made whole first and only whole numbers are divided (NFR-04).
 */
export function hundredthsOf(value: number, { divisor, maximum }: Weight): number {
  const whole = Math.round(value * 100);
  const full = divisor * 100;
  const capped = Math.min(Math.max(whole, 0), full);
  // floor(x + 1/2) of x = capped * maximum * 100 / full, over the denominator 2 * full.
  return Math.floor((2 * capped * maximum * 100 + full) / (2 * full));
}
