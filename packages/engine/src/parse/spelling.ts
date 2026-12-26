/*
 * One spelling for the numbers and hex colours that formatters rewrite, so that a formatter does
 * not change a hash (FR-10, FR-18).
 */

/** Digits after a point, without the zeros that add nothing. */
function trimmed(digits: string): string {
  // Not a pattern: `/0+$/` takes the square of the time for a long run of zeros.
  let end = digits.length;
  while (end > 0 && (digits[end - 1] === '0' || digits[end - 1] === '_')) end -= 1;
  return digits.slice(0, end);
}

/**
 * A number as JavaScript or CSS writes it, without its unit. The value is never computed, so
 * numbers too large to hold stay apart.
 */
export function numberSpelling(text: string): string {
  const lower = text.toLowerCase();
  const parts = /^([+-]?)([\d_]*)(?:\.([\d_]*))?(?:e([+-]?)([\d_]+))?$/.exec(lower);
  // Hexadecimal, binary, octal and BigInt numbers differ only in the case of their letters.
  if (!parts) return lower;
  const [, sign = '', whole = '', fraction = '', power, exponent] = parts;
  const after = trimmed(fraction);
  const scale =
    exponent === undefined
      ? ''
      : `e${power === '-' ? '-' : ''}${exponent.replace(/^[0_]+(?=\d)/, '')}`;
  return `${sign}${whole || '0'}${after && `.${after}`}${scale}`;
}

/** A CSS number with its unit, whose letters have no case. */
export function dimensionSpelling(text: string): string {
  // The grammar lets a comment stand between a number and its unit.
  const written = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const [, number = '', unit = ''] =
    /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(.*)$/is.exec(written) ?? [];
  return number === '' ? written : `${numberSpelling(number)}${unit.toLowerCase()}`;
}

const hexColour = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;

export const isHexColour = (text: string) => hexColour.test(text);

/** CSS functions whose `#name` is the ID of an element, which has a case. */
export const takesAnId = (name: string) => /(?:^|-)(?:url|src|element)$/i.test(name);
