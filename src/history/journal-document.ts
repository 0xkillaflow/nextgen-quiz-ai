import { serializeJournal, summaryTable, SUMMARY_HEADER, type Journal } from './journal';

/** The fence language the journal block is written under. */
export const HISTORY_BLOCK = 'quiz-history';

/**
 * The journal block, whatever fence length it was written with.
 *
 * Length is captured and back-referenced rather than fixed at three, because
 * an archived AI answer can itself contain a fenced code sample — see
 * {@link fenceFor}.
 */
const BLOCK_PATTERN = /(`{3,})quiz-history\r?\n([\s\S]*?)\1/;

/**
 * The summary table, found by its own header row.
 *
 * The header, then every line under it that starts with a pipe: that is the
 * separator and the attempt rows, and it stops at the first line that is not
 * part of the table. The final newline is deliberately left out of the match,
 * so replacing the table cannot swallow the blank line under it.
 */
const SUMMARY_PATTERN = new RegExp(
  `^${SUMMARY_HEADER.replace(/[|]/g, '\\|')}[^\n]*(?:\n\\|[^\n]*)*`,
  'm',
);

/**
 * The HTML comments earlier releases wrapped the table in.
 *
 * They made the region trivial to find again, and cost the thing they were
 * guarding: Obsidian's Live Preview renders an HTML comment as raw source and
 * gives up on the table beneath it, so the half of the journal meant to be
 * read at a glance was the half that looked like markup. Journals written with
 * them lose them the next time an attempt is filed; the table itself stays
 * exactly where it is.
 */
const LEGACY_MARKERS = /[\t ]*<!-- ngq:summary -->\n?|\n?[\t ]*<!-- \/ngq:summary -->/g;

/**
 * The YAML inside the journal block, or null when the note has none.
 *
 * Decoding is left to the caller so that this module stays free of Obsidian's
 * YAML parser, and with it of `obsidian` altogether — everything here is
 * string surgery on a note, and it is worth being able to test as such.
 */
export function blockBody(document: string): string | null {
  return BLOCK_PATTERN.exec(document)?.[2] ?? null;
}

/**
 * A fence long enough to survive its own contents.
 *
 * Three backticks are the norm and what every existing journal uses, but an
 * archived discussion can quote fenced code — an AI answer about a quiz on
 * TypeScript very often does — and a nested ``` would end the block early,
 * truncating the archive on the next write. The fence grows only when it has
 * to, so ordinary journals stay byte-for-byte what they were.
 */
function fenceFor(body: string): string {
  const runs = [...body.matchAll(/`{3,}/g)].map((match) => match[0].length);
  return '`'.repeat(Math.max(3, ...runs.map((length) => length + 1)));
}

/**
 * Rewrites only the managed regions, leaving the rest of the note untouched.
 *
 * The summary table is updated where it stands and never re-inserted: a reader
 * who deleted it wanted it gone, and a journal that grew its table back after
 * every attempt would be arguing with them. It is written once, when the
 * journal is created — at which point the note is otherwise empty, since the
 * title and provenance live in the frontmatter.
 */
export function renderDocument(document: string, journal: Journal): string {
  const body = serializeJournal(journal);
  const fence = fenceFor(body);
  const block = [fence + HISTORY_BLOCK, body, fence].join('\n');
  const summary = summaryTable(journal);
  const hasBlock = BLOCK_PATTERN.test(document);

  let next = document.replace(LEGACY_MARKERS, '');
  if (SUMMARY_PATTERN.test(next)) next = next.replace(SUMMARY_PATTERN, () => summary);
  else if (!hasBlock) next = next.trim() === '' ? summary : `${next.trimEnd()}\n\n${summary}`;

  return hasBlock ? next.replace(BLOCK_PATTERN, () => block) : `${next.trimEnd()}\n\n${block}\n`;
}
