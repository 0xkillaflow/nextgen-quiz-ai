/**
 * Text answer comparison helpers, shared by any question type that accepts
 * free text.
 */

/**
 * Collapses the differences a learner should never be punished for: leading
 * and trailing whitespace, runs of internal whitespace, and (optionally) case.
 * Unicode is normalised to NFC so that composed and decomposed accents compare
 * equal.
 */
export function normalizeText(value: string, ignoreCase: boolean): string {
  const collapsed = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  return ignoreCase ? collapsed.toLocaleLowerCase() : collapsed;
}

/** Parses a decimal number, tolerating a comma decimal separator. */
export function parseNumber(value: string): number | null {
  const cleaned = value.trim().replace(',', '.');
  if (cleaned === '') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}
