/** A slice of a note, small enough to send in one request. */
export interface SourceChunk {
  /** Where it came from, used in error messages. */
  readonly path: string;
  readonly text: string;
}

/**
 * Strips the parts of a note that would only confuse the model: frontmatter,
 * existing quiz blocks (so it does not simply copy them back), and HTML
 * comments.
 */
export function stripNoise(markdown: string): string {
  return markdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
    .replace(/```quiz[\s\S]*?```/g, '')
    .replace(/%%[\s\S]*?%%/g, '')
    .trim();
}

/**
 * Splits a note into request-sized chunks along heading boundaries.
 *
 * Cutting at headings rather than at a character count keeps each request
 * semantically whole, which matters: a chunk that starts mid-argument produces
 * questions about a premise whose conclusion the model never saw. Sections
 * larger than the budget on their own are split at paragraph breaks as a
 * fallback.
 */
export function chunkMarkdown(path: string, markdown: string, budget: number): SourceChunk[] {
  const text = stripNoise(markdown);
  if (text === '') return [];
  if (text.length <= budget) return [{ path, text }];

  const sections = splitAtHeadings(text);
  const chunks: SourceChunk[] = [];
  let current = '';

  const flush = () => {
    if (current.trim() !== '') chunks.push({ path, text: current.trim() });
    current = '';
  };

  for (const section of sections) {
    for (const piece of section.length > budget ? splitLongSection(section, budget) : [section]) {
      if (current.length + piece.length > budget) flush();
      current += (current === '' ? '' : '\n\n') + piece;
    }
  }
  flush();

  return chunks;
}

/** Splits on ATX headings, keeping each heading with the body beneath it. */
function splitAtHeadings(text: string): string[] {
  const sections: string[] = [];
  let current: string[] = [];

  for (const line of text.split('\n')) {
    if (/^#{1,6}\s/.test(line) && current.length > 0) {
      sections.push(current.join('\n'));
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) sections.push(current.join('\n'));
  return sections;
}

/** Last-resort split for a single oversized section. */
function splitLongSection(section: string, budget: number): string[] {
  const pieces: string[] = [];
  let current = '';
  for (const paragraph of section.split(/\n{2,}/)) {
    if (current.length + paragraph.length > budget && current !== '') {
      pieces.push(current);
      current = '';
    }
    current += (current === '' ? '' : '\n\n') + paragraph;
  }
  if (current !== '') pieces.push(current);
  return pieces;
}

/**
 * Packs chunks from different notes together until the budget is full.
 *
 * {@link chunkMarkdown} works one note at a time, so a folder of forty short
 * notes would otherwise become forty requests — and, because every chunk is
 * guaranteed at least one question, forty questions when ten were asked for.
 * Nothing is dropped: the same text goes out, in fewer envelopes.
 *
 * Each note keeps a header inside a shared chunk, so the model can still tell
 * where one piece of material ends and the next begins; a chunk that holds a
 * single note is passed through untouched.
 */
export function packChunks(chunks: readonly SourceChunk[], budget: number): SourceChunk[] {
  const packed: SourceChunk[] = [];
  let group: SourceChunk[] = [];
  let length = 0;

  const flush = () => {
    if (group.length > 0) packed.push(mergeChunks(group));
    group = [];
    length = 0;
  };

  for (const chunk of chunks) {
    // Every chunk is charged for its header, including the first: whether the
    // group ends up sharing a request is not known until it is closed, and a
    // budget that turns out to have been overshot is worse than one that
    // reserved a line too many.
    const cost = chunk.text.length + headerFor(chunk.path).length + 2;
    if (group.length > 0 && length + cost > budget) flush();
    group.push(chunk);
    length += cost;
  }
  flush();

  return packed;
}

/** `--- path ---`, the boundary between two notes sharing one request. */
function headerFor(path: string): string {
  return `--- ${path} ---`;
}

function mergeChunks(group: readonly SourceChunk[]): SourceChunk {
  const first = group[0] as SourceChunk;
  if (group.length === 1) return first;
  return {
    path: group.map((chunk) => chunk.path).join(', '),
    text: group.map((chunk) => `${headerFor(chunk.path)}\n\n${chunk.text}`).join('\n\n'),
  };
}

/**
 * Spreads a question quota across chunks in proportion to their length, with
 * at least one question per chunk so no section is silently skipped.
 */
export function allocateQuota(chunks: readonly SourceChunk[], total: number): number[] {
  if (chunks.length === 0) return [];
  if (chunks.length === 1) return [total];

  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.text.length, 0);
  const quota = chunks.map((chunk) => Math.max(1, Math.round((chunk.text.length / totalLength) * total)));

  // Rounding drifts; trim or pad from the largest chunk until it adds up.
  let drift = quota.reduce((sum, n) => sum + n, 0) - total;
  while (drift !== 0) {
    const index = drift > 0 ? indexOfMax(quota) : indexOfMax(chunks.map((c) => c.text.length));
    const next = (quota[index] ?? 1) + (drift > 0 ? -1 : 1);
    if (drift > 0 && next < 1) break;
    quota[index] = next;
    drift += drift > 0 ? -1 : 1;
  }
  return quota;
}

function indexOfMax(values: readonly number[]): number {
  return values.reduce((best, value, i) => (value > (values[best] ?? -Infinity) ? i : best), 0);
}
