import { parseYaml } from 'obsidian';

/**
 * The one place YAML text meets the Obsidian API.
 *
 * Keeping the import isolated here lets `parse-quiz.ts` stay a pure function
 * over already-decoded data, which is what makes the parser unit-testable
 * without stubbing the whole Obsidian module.
 */
export function decodeYaml(source: string): { data: unknown } | { error: string } {
  try {
    return { data: parseYaml(source) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
