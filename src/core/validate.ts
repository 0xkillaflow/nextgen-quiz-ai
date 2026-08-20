/**
 * Hand-rolled validation helpers for turning untrusted YAML into domain
 * objects.
 *
 * A schema library (zod/valibot) would do the same job, but every question
 * type needs only a handful of checks, and doing it by hand keeps the bundle
 * free of a runtime dependency while producing error messages that point at
 * the exact YAML field the author got wrong.
 */

/** Thrown when a `quiz` block contains structurally invalid data. */
export class QuizParseError extends Error {
  constructor(
    message: string,
    /** Dotted path to the offending field, e.g. `questions[2].options`. */
    readonly path: string,
  ) {
    super(message);
    this.name = 'QuizParseError';
  }
}

function fail(path: string, message: string): never {
  throw new QuizParseError(message, path);
}

/** Narrows an unknown value to a plain object, or fails. */
export function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(path, 'expected a mapping');
  }
  return value as Record<string, unknown>;
}

/** Reads a required, non-empty string. */
export function reqString(obj: Record<string, unknown>, key: string, path: string): string {
  const value = obj[key];
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value !== 'string' || value.trim() === '') {
    fail(`${path}.${key}`, 'expected a non-empty string');
  }
  return value;
}

/** Reads an optional string, returning `undefined` when absent. */
export function optString(obj: Record<string, unknown>, key: string, path: string): string | undefined {
  const value = obj[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value !== 'string') fail(`${path}.${key}`, 'expected a string');
  return value;
}

/** Reads an optional boolean, falling back to `fallback`. */
export function optBoolean(obj: Record<string, unknown>, key: string, path: string, fallback: boolean): boolean {
  const value = obj[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') fail(`${path}.${key}`, 'expected true or false');
  return value;
}

/** Reads an optional finite number, falling back to `fallback`. */
export function optNumber(obj: Record<string, unknown>, key: string, path: string, fallback: number): number {
  const value = obj[key];
  if (value === undefined || value === null) return fallback;
  const num = typeof value === 'string' ? Number(value) : value;
  if (typeof num !== 'number' || !Number.isFinite(num)) {
    fail(`${path}.${key}`, 'expected a number');
  }
  return num;
}

/** Reads a required array of strings with at least `min` entries. */
export function reqStringArray(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  min = 1,
): string[] {
  const value = obj[key];
  if (!Array.isArray(value)) fail(`${path}.${key}`, 'expected a list');
  const items = value.map((item, i) => {
    if (typeof item === 'number' || typeof item === 'boolean') return String(item);
    if (typeof item !== 'string' || item.trim() === '') {
      fail(`${path}.${key}[${i}]`, 'expected a non-empty string');
    }
    return item;
  });
  if (items.length < min) fail(`${path}.${key}`, `expected at least ${min} item(s)`);
  return items;
}

/**
 * Reads an answer reference that may be either an option index (`2`) or the
 * option's literal text (`"symbol"`), and resolves it to an index.
 *
 * Authors reach for both spellings, and an index-only format silently breaks
 * whenever someone reorders the options, so both are supported everywhere.
 */
export function resolveOptionRef(value: unknown, options: readonly string[], path: string): number {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0 || value >= options.length) {
      fail(path, `option index out of range (0..${options.length - 1})`);
    }
    return value;
  }
  if (typeof value === 'string') {
    const index = options.findIndex((option) => option === value);
    if (index === -1) fail(path, `answer "${value}" does not match any option`);
    return index;
  }
  fail(path, 'expected an option index or the option text');
}

/** Ensures a list has no duplicate entries, which is almost always a typo. */
export function assertUnique(values: readonly number[], path: string): void {
  if (new Set(values).size !== values.length) fail(path, 'contains duplicate entries');
}
