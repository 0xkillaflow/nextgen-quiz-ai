/**
 * Emits the YAML that goes inside a `quiz` code block.
 *
 * Deliberately generic: it serialises plain data, with no knowledge of any
 * particular question type. Because the AI returns objects that already match
 * the authoring schema, a new question type becomes writable here for free.
 *
 * `stringifyYaml` from the Obsidian API would also work, but hand-emitting
 * gives short scalar lists the inline `[a, b, c]` form, which is how the docs
 * and hand-written blocks look — generated blocks should be indistinguishable
 * from ones a person wrote.
 */

/** Characters that force a scalar to be quoted. */
const NEEDS_QUOTES = /^[\s>|@`&*!%#{}[\],"'?:-]|[:#]\s|[\n"']|^$|^(?:true|false|null|yes|no|on|off|~)$/i;

function scalar(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  const text = String(value);
  if (NEEDS_QUOTES.test(text) || /^\d/.test(text)) {
    return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
  }
  return text;
}

/** True for a list short enough and plain enough to sit on one line. */
function isInlineList(value: unknown[]): boolean {
  return (
    value.every((item) => item === null || ['string', 'number', 'boolean'].includes(typeof item)) &&
    value.reduce<number>((width, item) => width + String(item).length + 2, 0) <= 70
  );
}

function emit(value: unknown, indent: string, lines: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        const entries = Object.entries(item as Record<string, unknown>).filter(
          ([, v]) => v !== undefined,
        );
        entries.forEach(([key, child], i) => {
          const prefix = i === 0 ? `${indent}- ` : `${indent}  `;
          emitEntry(prefix, `${indent}  `, key, child, lines);
        });
      } else if (Array.isArray(item) && isInlineList(item)) {
        lines.push(`${indent}- [${item.map(scalar).join(', ')}]`);
      } else {
        lines.push(`${indent}- ${scalar(item)}`);
      }
    }
    return;
  }

  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (child === undefined) continue;
    emitEntry(indent, indent, key, child, lines);
  }
}

function emitEntry(
  prefix: string,
  childIndent: string,
  key: string,
  child: unknown,
  lines: string[],
): void {
  if (typeof child === 'string' && child.includes('\n') && emitBlockScalar(prefix, childIndent, key, child, lines)) {
    return;
  }
  if (Array.isArray(child)) {
    if (child.length === 0) {
      lines.push(`${prefix}${key}: []`);
    } else if (isInlineList(child)) {
      lines.push(`${prefix}${key}: [${child.map(scalar).join(', ')}]`);
    } else {
      lines.push(`${prefix}${key}:`);
      emit(child, `${childIndent}  `, lines);
    }
    return;
  }
  if (child !== null && typeof child === 'object') {
    lines.push(`${prefix}${key}:`);
    emit(child, `${childIndent}  `, lines);
    return;
  }
  lines.push(`${prefix}${key}: ${scalar(child)}`);
}

/**
 * Emits a multi-line string as a literal block scalar (`key: |-`).
 *
 * History journals embed a quiz's source verbatim, and a JSON-escaped one-liner
 * full of `\n` would defeat the point of keeping the archive readable. The
 * `-` chomping indicator drops the trailing newline so the round trip is exact.
 *
 * @returns false when the value cannot be expressed this way, leaving the
 * caller to fall back to a quoted scalar. That happens when the first line is
 * indented, which YAML can only express with an explicit indentation indicator
 * — not worth supporting for a case that does not arise in practice.
 */
function emitBlockScalar(
  prefix: string,
  childIndent: string,
  key: string,
  value: string,
  lines: string[],
): boolean {
  const body = value.replace(/^\n+/, '').replace(/\s+$/, '');
  const rows = body.split('\n');
  if (rows.length < 2 || /^\s/.test(rows[0] ?? '')) return false;

  lines.push(`${prefix}${key}: |-`);
  for (const row of rows) lines.push(row === '' ? '' : `${childIndent}  ${row}`);
  return true;
}

/** Serialises a value to YAML. */
export function toYaml(value: unknown): string {
  const lines: string[] = [];
  emit(value, '', lines);
  return lines.join('\n');
}

/** Wraps serialised YAML in a fenced `quiz` block, ready to insert into a note. */
export function toQuizBlock(quiz: unknown): string {
  return ['```quiz', toYaml(quiz), '```', ''].join('\n');
}
