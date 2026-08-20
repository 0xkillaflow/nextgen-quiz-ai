import { describe, expect, it } from 'vitest';
import { load as loadYaml } from 'js-yaml';

import { createRegistry } from '../src/questions';
import { parseQuiz, type QuizDefaults } from '../src/parser/parse-quiz';
import { toYaml } from '../src/parser/serialize-quiz';
import { fingerprintQuestions } from '../src/history/fingerprint';
import {
  appendAttempt,
  parseJournal,
  serializeJournal,
  setAttemptChats,
  type Journal,
  type JournalAttempt,
} from '../src/history/journal';

const registry = createRegistry();
const defaults: QuizDefaults = {
  checkMode: 'end',
  partialCredit: true,
  shuffleQuestions: true,
  shuffleOptions: true,
};

/**
 * Fixtures are about questions, not identity, so every block gets the two
 * required header fields unless it names its own. `id:` and `title:` are
 * exercised on their own in `parse-quiz.test.ts`.
 */
function withIdentity(data: unknown): unknown {
  if (Array.isArray(data)) return { id: 'fixture', title: 'Fixture', questions: data };
  if (typeof data === 'object' && data !== null) return { id: 'fixture', title: 'Fixture', ...data };
  return data;
}

const parse = (data: unknown) => parseQuiz(withIdentity(data), registry, defaults);

const QUESTION = { type: 'single', text: 'Q?', options: ['a', 'b', 'c'], answer: 1 };

const SOURCE = `title: TypeScript basics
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

describe('fingerprintQuestions', () => {
  it('ignores key order, indentation and comments', () => {
    const a = parse([{ type: 'single', text: 'Q?', options: ['a', 'b'], answer: 0 }]);
    const b = parse([{ answer: 0, options: ['a', 'b'], text: 'Q?', type: 'single' }]);
    expect(fingerprintQuestions(a.quiz!.questions)).toBe(fingerprintQuestions(b.quiz!.questions));
  });

  it('changes when a question actually changes', () => {
    const before = parse([QUESTION]);
    const after = parse([{ ...QUESTION, options: ['a', 'b', 'd'] }]);
    expect(fingerprintQuestions(before.quiz!.questions)).not.toBe(
      fingerprintQuestions(after.quiz!.questions),
    );
  });

  it('changes when a question is added', () => {
    const one = parse([QUESTION]);
    const two = parse([QUESTION, { ...QUESTION, text: 'Another?' }]);
    expect(fingerprintQuestions(one.quiz!.questions)).not.toBe(
      fingerprintQuestions(two.quiz!.questions),
    );
  });
});

describe('journal serialisation', () => {
  it('round-trips a quiz source verbatim through a block scalar', () => {
    const journal: Journal = {
      versions: [{ hash: 'v1', since: '2026-08-19T11:42', source: SOURCE }],
      attempts: [attempt()],
    };

    const yaml = serializeJournal(journal);
    expect(yaml).toContain('source: |-');

    // The emitted text must survive a real YAML parser, not just look right.
    const reparsed = parseJournal(loadYaml(yaml));
    expect(reparsed.versions[0]?.source).toBe(SOURCE);
    expect(reparsed.attempts[0]).toEqual(attempt());
  });

  it('keeps a matching answer map intact', () => {
    const given = { q1: 0, q2: [0, 2], q3: 'interface', q4: { 0: 0, 1: 1 } };
    const journal: Journal = {
      versions: [{ hash: 'v1', since: '2026-08-19T11:42', source: SOURCE }],
      attempts: [attempt({ given })],
    };
    const reparsed = parseJournal(loadYaml(serializeJournal(journal)));
    expect(reparsed.attempts[0]?.given).toEqual(given);
  });

  it('round-trips an archived discussion, and omits the key when there is none', () => {
    const chats = {
      q1: [
        { role: 'user', content: 'Why is `b` wrong?' },
        { role: 'assistant', content: 'Because:\n\n- it is a value, not a type' },
      ],
    } as const;
    const journal: Journal = {
      versions: [{ hash: 'v1', since: '2026-08-19T11:42', source: SOURCE }],
      attempts: [attempt({ chats }), attempt({ id: 'a2', at: '2026-08-20T09:00' })],
    };

    const reparsed = parseJournal(loadYaml(serializeJournal(journal)));
    expect(reparsed.attempts[0]?.chats).toEqual(chats);
    expect(reparsed.attempts[1]).not.toHaveProperty('chats');
  });

  it('drops discussion turns it cannot make sense of', () => {
    const journal = parseJournal({
      versions: [{ hash: 'v1', source: 'x' }],
      attempts: [
        {
          id: 'a1',
          at: '2026-08-19T11:42',
          version: 'v1',
          chats: {
            q1: [{ role: 'user', content: 'ok' }, { role: 'system', content: 'no' }, 'nonsense'],
            q2: [{ role: 'assistant' }],
          },
        },
      ],
    });
    expect(journal.attempts[0]?.chats).toEqual({ q1: [{ role: 'user', content: 'ok' }] });
  });

  it('falls back to the timestamp for attempts written before ids existed', () => {
    const journal = parseJournal({
      versions: [{ hash: 'v1', source: 'x' }],
      attempts: [{ at: '2026-08-19T11:42', version: 'v1', score: 1, correct: 2, total: 2, given: {} }],
    });
    expect(journal.attempts[0]?.id).toBe('2026-08-19T11:42');
  });

  it('drops entries it cannot make sense of instead of failing', () => {
    const journal = parseJournal({
      versions: [{ hash: 'v1', source: 'x' }, { hash: 'broken' }, 'nonsense'],
      attempts: [
        { id: 'a1', at: '2026-08-19T11:42', version: 'v1', score: 0.5, correct: 1, total: 2, given: {} },
        { id: 'a2', at: '2026-08-18T09:10', version: 'gone', score: 1, correct: 2, total: 2, given: {} },
        null,
      ],
    });
    expect(journal.versions).toHaveLength(1);
    expect(journal.attempts).toHaveLength(1);
  });

  it('returns an empty journal for junk', () => {
    expect(parseJournal(null)).toEqual({ versions: [], attempts: [] });
    expect(parseJournal('nope')).toEqual({ versions: [], attempts: [] });
  });
});

describe('appendAttempt', () => {
  const empty: Journal = { versions: [], attempts: [] };

  it('registers the revision on the first attempt', () => {
    const journal = appendAttempt(empty, { attempt: attempt(), source: SOURCE }, 20);
    expect(journal.versions).toEqual([{ hash: 'v1', since: '2026-08-19T11:42', source: SOURCE }]);
    expect(journal.attempts).toHaveLength(1);
  });

  it('reuses an existing revision instead of duplicating the source', () => {
    let journal = appendAttempt(empty, { attempt: attempt(), source: SOURCE }, 20);
    journal = appendAttempt(journal, { attempt: attempt({ at: '2026-08-20T10:00' }), source: SOURCE }, 20);
    expect(journal.versions).toHaveLength(1);
    expect(journal.attempts).toHaveLength(2);
  });

  it('adds a revision when the questions change', () => {
    let journal = appendAttempt(empty, { attempt: attempt(), source: SOURCE }, 20);
    journal = appendAttempt(
      journal,
      { attempt: attempt({ at: '2026-08-20T10:00', version: 'v2' }), source: 'edited' },
      20,
    );
    expect(journal.versions.map((v) => v.hash)).toEqual(['v1', 'v2']);
  });

  it('trims to the retention limit, keeping the newest', () => {
    let journal = empty;
    for (let i = 0; i < 5; i++) {
      journal = appendAttempt(journal, { attempt: attempt({ at: `2026-08-2${i}T10:00` }), source: SOURCE }, 3);
    }
    expect(journal.attempts.map((a) => a.at)).toEqual([
      '2026-08-22T10:00',
      '2026-08-23T10:00',
      '2026-08-24T10:00',
    ]);
  });

  it('drops a revision once no surviving attempt references it', () => {
    let journal = appendAttempt(empty, { attempt: attempt(), source: SOURCE }, 2);
    journal = appendAttempt(journal, { attempt: attempt({ at: 'b', version: 'v2' }), source: 'two' }, 2);
    journal = appendAttempt(journal, { attempt: attempt({ at: 'c', version: 'v2' }), source: 'two' }, 2);
    expect(journal.versions.map((v) => v.hash)).toEqual(['v2']);
  });

  it('keeps everything when the limit is zero', () => {
    let journal = empty;
    for (let i = 0; i < 30; i++) {
      journal = appendAttempt(journal, { attempt: attempt({ at: `x${i}` }), source: SOURCE }, 0);
    }
    expect(journal.attempts).toHaveLength(30);
  });
});

describe('setAttemptChats', () => {
  const journal = appendAttempt({ versions: [], attempts: [] }, { attempt: attempt(), source: SOURCE }, 0);
  const chats = { q1: [{ role: 'user', content: 'why?' } as const] };

  it('attaches a discussion held after the attempt was graded', () => {
    const updated = setAttemptChats(journal, 'a1', chats);
    expect(updated.attempts[0]?.chats).toEqual(chats);
  });

  it('leaves the key off again once the discussion is empty', () => {
    const updated = setAttemptChats(setAttemptChats(journal, 'a1', chats), 'a1', { q1: [] });
    expect(updated.attempts[0]).not.toHaveProperty('chats');
  });

  it('leaves a journal alone when the attempt has been trimmed away', () => {
    expect(setAttemptChats(journal, 'gone', chats)).toBe(journal);
  });
});

describe('toYaml block scalars', () => {
  it('falls back to a quoted scalar when the first line is indented', () => {
    const yaml = toYaml({ source: '  indented\nsecond' });
    expect(yaml).not.toContain('|-');
    expect(loadYaml(yaml)).toEqual({ source: '  indented\nsecond' });
  });

  it('nests correctly inside a list of mappings', () => {
    const yaml = toYaml({ versions: [{ hash: 'v1', source: 'a: 1\nb: 2' }] });
    expect(loadYaml(yaml)).toEqual({ versions: [{ hash: 'v1', source: 'a: 1\nb: 2' }] });
  });
});
