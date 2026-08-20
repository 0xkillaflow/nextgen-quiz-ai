import { describe, expect, it } from 'vitest';
import { createRegistry } from '../src/questions';
import { parseQuiz, type QuizDefaults } from '../src/parser/parse-quiz';
import { QuizSession } from '../src/state/session';
import type { Question } from '../src/core/model';

const registry = createRegistry();
const defaults: QuizDefaults = {
  checkMode: 'end',
  partialCredit: true,
  shuffleQuestions: true,
  shuffleOptions: true,
};

const QUESTIONS = [
  { id: 'q1', type: 'single', text: 'One?', options: ['a', 'b', 'c'], answer: 1 },
  { id: 'q2', type: 'multi', text: 'Two?', options: ['a', 'b', 'c', 'd'], answer: [0, 2] },
  { id: 'q3', type: 'text', text: 'Three?', answer: ['interface'] },
  { id: 'q4', type: 'match', text: 'Four?', pairs: [['a', '1'], ['b', '2']] },
];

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

/** Parses a single question of the given type out of the fixture set. */
function question(id: string): Question {
  const { quiz } = parse({ questions: QUESTIONS });
  const found = quiz?.questions.find((q) => q.id === id);
  if (!found) throw new Error(`missing fixture ${id}`);
  return found;
}

const parseAnswer = (id: string, raw: unknown) => {
  const q = question(id);
  return registry.require(q.type).parseAnswer(raw, q);
};

describe('readonly quizzes', () => {
  it('marks the quiz as locked', () => {
    expect(parse({ readonly: true, questions: QUESTIONS }).quiz?.locked).toBe(true);
    expect(parse({ questions: QUESTIONS }).quiz?.locked).toBe(false);
  });

  it('forces shuffling off, whatever the archived source asked for', () => {
    const { quiz } = parse({ readonly: true, shuffle: true, questions: QUESTIONS });
    expect(quiz?.shuffleQuestions).toBe(false);
    expect(quiz?.shuffleOptions).toBe(false);
  });

  it('ignores a malformed given block rather than failing to parse', () => {
    expect(parse({ readonly: true, given: 'nonsense', questions: QUESTIONS }).quiz?.given).toBeUndefined();
  });
});

describe('a session built from an archived attempt', () => {
  const { quiz } = parse({
    readonly: true,
    given: { q1: 1, q2: [0, 2], q3: 'interface', q4: { 0: 0, 1: 1 } },
    questions: QUESTIONS,
  });
  const session = new QuizSession(quiz!, registry, 'test');

  it('opens fully revealed', () => {
    expect(session.status).toBe('finished');
    expect(session.questions.every((q) => session.isRevealed(q))).toBe(true);
  });

  it('restores every answer', () => {
    const result = session.result();
    expect(result.correctCount).toBe(4);
    expect(result.ratio).toBe(1);
  });

  it('keeps the authored question order', () => {
    expect(session.questions.map((q) => q.id)).toEqual(['q1', 'q2', 'q3', 'q4']);
  });

  it('round-trips through answerSnapshot', () => {
    const restored = new QuizSession(
      { ...quiz!, given: session.answerSnapshot() },
      registry,
      'test',
    );
    expect(restored.result().ratio).toBe(1);
  });
});

describe('parseAnswer', () => {
  it('accepts a valid single choice and rejects an out-of-range one', () => {
    expect(parseAnswer('q1', 2)).toBe(2);
    expect(parseAnswer('q1', 9)).toBeNull();
    expect(parseAnswer('q1', 'b')).toBeNull();
  });

  it('filters, dedupes and sorts multiple choice indices', () => {
    expect(parseAnswer('q2', [2, 0, 2, 99, 'x'])).toEqual([0, 2]);
    expect(parseAnswer('q2', 'not a list')).toEqual([]);
  });

  it('coerces a numeric text answer instead of discarding it', () => {
    expect(parseAnswer('q3', 42)).toBe('42');
    expect(parseAnswer('q3', { a: 1 })).toBe('');
  });

  it('reads matching links written with string keys', () => {
    expect(parseAnswer('q4', { '0': 1, '1': 0 })).toEqual({ 0: 1, 1: 0 });
  });

  it('drops matching links that point outside the question', () => {
    expect(parseAnswer('q4', { 0: 0, 5: 1, 1: 9 })).toEqual({ 0: 0 });
    expect(parseAnswer('q4', [1, 2])).toEqual({});
  });
});
