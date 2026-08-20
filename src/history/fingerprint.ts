import type { Question } from '../core/model';
import { hashString } from '../core/rng';

/**
 * Serialises a value with object keys in sorted order.
 *
 * Two YAML blocks that differ only in the order they list `answer:` and
 * `options:` describe the same quiz, and must therefore hash the same.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`);
  return `{${entries.join(',')}}`;
}

/**
 * A short, stable identity for a set of questions.
 *
 * Computed over the *parsed* questions rather than the raw YAML, so reindenting
 * a block, reordering its keys or adding a comment leaves the fingerprint
 * alone — only a real change to what is being asked produces a new one. That is
 * what lets a history journal keep one copy of the questions across many
 * attempts and still notice, honestly, when the quiz has been edited.
 */
export function fingerprintQuestions(questions: readonly Question[]): string {
  return hashString(stableStringify(questions)).toString(36);
}
