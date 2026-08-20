import { describe, expect, it } from 'vitest';
import { load as loadYaml } from 'js-yaml';
import { blockBody, renderDocument } from '../src/history/journal-document';
import { appendAttempt, parseJournal, type Journal, type JournalAttempt } from '../src/history/journal';

/** What `HistoryStore` does with the block, minus Obsidian's YAML parser. */
function readJournal(document: string): Journal {
  const body = blockBody(document);
  return body === null ? EMPTY : parseJournal(loadYaml(body));
}

const SOURCE = `id: ts-basics
title: TypeScript basics
questions:
  - type: single
    text: What is \`never\`?
    options: [A type, A value]
    answer: 0`;

function attempt(overrides: Partial<JournalAttempt> = {}): JournalAttempt {
  return {
    id: 'a1',
    at: '2026-08-19T11:42',
    version: 'v1',
    score: 0.75,
    correct: 3,
    total: 4,
    given: { q1: 0 },
    ...overrides,
  };
}

const EMPTY: Journal = { versions: [], attempts: [] };
const one = appendAttempt(EMPTY, { attempt: attempt(), source: SOURCE }, 0);
const two = appendAttempt(
  one,
  { attempt: attempt({ id: 'a2', at: '2026-08-20T09:05', score: 1, correct: 4 }), source: SOURCE },
  0,
);

describe('renderDocument', () => {
  it('writes a table and a block into a brand-new journal', () => {
    const document = renderDocument('', one);

    expect(document).toContain('| Date | Score | Correct |');
    expect(document).toContain('| 2026-08-19 11:42 | 75% | 3/4 |');
    expect(document).toContain('```quiz-history');
    // The table is what the reader sees first, above the machine-readable half.
    expect(document.indexOf('| Date')).toBeLessThan(document.indexOf('```quiz-history'));
  });

  it('marks the table with nothing at all, so Live Preview renders it', () => {
    expect(renderDocument('', one)).not.toContain('<!--');
  });

  it('updates the table in place, leaving the reader’s own notes alone', () => {
    const first = renderDocument('', one);
    const annotated = `${first}\n## What I keep getting wrong\n\nVariance, every time.\n`;

    const second = renderDocument(annotated, two);

    // Newest first, which is the order a reader wants.
    expect(second.indexOf('2026-08-20 09:05')).toBeLessThan(second.indexOf('2026-08-19 11:42'));
    expect(second).toContain('| 2026-08-20 09:05 | 100% | 4/4 |');
    expect(second).toContain('| 2026-08-19 11:42 | 75% | 3/4 |');
    expect(second).toContain('## What I keep getting wrong');
    expect(second).toContain('Variance, every time.');
    // One table and one block, not two of each.
    expect(second.match(/\| Date \| Score \| Correct \|/g)).toHaveLength(1);
    expect(second.match(/```quiz-history/g)).toHaveLength(1);
  });

  it('drops the HTML comments an older release wrapped the table in', () => {
    const legacy = [
      '<!-- ngq:summary -->',
      '| Date | Score | Correct |',
      '| --- | --- | --- |',
      '| 2026-08-19 11:42 | 75% | 3/4 |',
      '<!-- /ngq:summary -->',
      '',
      '```quiz-history',
      'versions: []',
      'attempts: []',
      '```',
      '',
    ].join('\n');

    const document = renderDocument(legacy, two);

    expect(document).not.toContain('ngq:summary');
    expect(document).not.toContain('<!--');
    expect(document).toContain('| 2026-08-20 09:05 | 100% | 4/4 |');
    expect(document.startsWith('| Date | Score | Correct |')).toBe(true);
  });

  it('does not grow the table back once the reader has deleted it', () => {
    const withoutTable = ['# My notes', '', '```quiz-history', 'versions: []', 'attempts: []', '```', ''].join(
      '\n',
    );

    const document = renderDocument(withoutTable, two);

    expect(document).not.toContain('| Date | Score | Correct |');
    expect(document).toContain('# My notes');
    expect(document).toContain('version: v1');
  });

  it('grows the fence when an archived answer quotes fenced code', () => {
    const journal = appendAttempt(
      EMPTY,
      {
        attempt: attempt({
          chats: { q1: [{ role: 'assistant', content: '```ts\nconst x = 1;\n```' }] },
        }),
        source: SOURCE,
      },
      0,
    );

    const document = renderDocument('', journal);

    expect(document).toContain('````quiz-history');
    expect(readJournal(document).attempts[0]?.chats?.q1).toHaveLength(1);
  });
});

describe('blockBody', () => {
  it('round-trips what renderDocument wrote', () => {
    const journal = readJournal(renderDocument('', two));

    expect(journal.attempts.map((entry) => entry.id)).toEqual(['a1', 'a2']);
    expect(journal.versions[0]?.source).toBe(SOURCE);
  });

  it('finds nothing in a note with no block', () => {
    expect(blockBody('# Nothing here')).toBeNull();
  });
});
