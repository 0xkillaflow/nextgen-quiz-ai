import { describe, expect, it } from 'vitest';
import { createRegistry } from '../src/questions';
import { parseQuiz, type QuizDefaults } from '../src/parser/parse-quiz';
import type { AiVerdict, Question } from '../src/core/model';

const registry = createRegistry();
const defaults: QuizDefaults = {
  checkMode: 'end',
  partialCredit: true,
  shuffleQuestions: false,
  shuffleOptions: false,
};

/** Parses a single raw question and returns it, failing loudly if invalid. */
function question(raw: Record<string, unknown>): Question {
  const { quiz, issues } = parseQuiz(
    { id: 'test', title: 'Test', questions: [raw] },
    registry,
    defaults,
  );
  if (!quiz?.questions[0]) throw new Error(`invalid fixture: ${JSON.stringify(issues)}`);
  return quiz.questions[0];
}

const grade = (q: Question, answer: unknown, partial = true, review?: AiVerdict) =>
  registry.require(q.type).grade(q, answer, { partialCredit: partial, review });

describe('single choice', () => {
  const q = question({ type: 'single', text: 'Q', options: ['a', 'b', 'c'], answer: 1 });

  it('scores the right option', () => expect(grade(q, 1)).toEqual({ score: 1, correct: true }));
  it('scores a wrong option', () => expect(grade(q, 0)).toEqual({ score: 0, correct: false }));
  it('scores no answer', () => expect(grade(q, null)).toEqual({ score: 0, correct: false }));
});

describe('multiple choice', () => {
  const q = question({ type: 'multi', text: 'Q', options: ['a', 'b', 'c', 'd'], answer: [0, 2] });

  it('scores an exact match', () => expect(grade(q, [0, 2])).toEqual({ score: 1, correct: true }));

  it('gives half credit for one of two', () => {
    expect(grade(q, [0])).toEqual({ score: 0.5, correct: false });
  });

  it('subtracts wrong picks', () => {
    // one hit, one miss => (1 - 1) / 2 = 0
    expect(grade(q, [0, 1]).score).toBe(0);
  });

  it('pays nothing for selecting everything', () => {
    expect(grade(q, [0, 1, 2, 3]).score).toBe(0);
  });

  it('is all-or-nothing when partial credit is off', () => {
    expect(grade(q, [0], false)).toEqual({ score: 0, correct: false });
    expect(grade(q, [0, 2], false)).toEqual({ score: 1, correct: true });
  });
});

describe('text input', () => {
  it('ignores case and surrounding whitespace by default', () => {
    const q = question({ type: 'text', text: 'Q', answer: ['interface'] });
    expect(grade(q, '  Interface ').correct).toBe(true);
  });

  it('respects case when asked to', () => {
    const q = question({ type: 'text', text: 'Q', answer: ['NaN'], ignoreCase: false });
    expect(grade(q, 'nan').correct).toBe(false);
    expect(grade(q, 'NaN').correct).toBe(true);
  });

  it('collapses internal whitespace', () => {
    const q = question({ type: 'text', text: 'Q', answer: ['event loop'] });
    expect(grade(q, 'event    loop').correct).toBe(true);
  });

  it('accepts any of several spellings', () => {
    const q = question({ type: 'text', text: 'Q', answer: ['JS', 'JavaScript'] });
    expect(grade(q, 'javascript').correct).toBe(true);
  });

  it('accepts a bare string answer', () => {
    const q = question({ type: 'text', text: 'Q', answer: 'const' });
    expect(grade(q, 'const').correct).toBe(true);
  });

  it('applies a numeric tolerance', () => {
    const q = question({ type: 'text', text: 'Q', answer: ['3.14159'], tolerance: 0.01 });
    expect(grade(q, '3.14').correct).toBe(true);
    expect(grade(q, '3,14').correct).toBe(true);
    expect(grade(q, '3.2').correct).toBe(false);
    expect(grade(q, 'pi').correct).toBe(false);
  });

  it('matches a pattern when given one', () => {
    const q = question({ type: 'text', text: 'Q', answer: ['a hex colour'], pattern: '^#[0-9a-f]{6}$' });
    expect(grade(q, '#A1B2C3').correct).toBe(true);
    expect(grade(q, 'A1B2C3').correct).toBe(false);
  });

  it('rejects an empty answer', () => {
    const q = question({ type: 'text', text: 'Q', answer: ['x'] });
    expect(grade(q, '   ').correct).toBe(false);
  });
});

describe('matching', () => {
  const q = question({
    type: 'match',
    text: 'Q',
    pairs: [['a', '1'], ['b', '2'], ['c', '3'], ['d', '4']],
  });

  it('scores every pair correct', () => {
    expect(grade(q, { 0: 0, 1: 1, 2: 2, 3: 3 })).toEqual({ score: 1, correct: true });
  });

  it('scores the fraction of correct pairs', () => {
    expect(grade(q, { 0: 0, 1: 1, 2: 3, 3: 2 }).score).toBe(0.5);
  });

  it('scores an empty answer', () => expect(grade(q, {}).score).toBe(0));

  it('is all-or-nothing when partial credit is off', () => {
    expect(grade(q, { 0: 0, 1: 1, 2: 2, 3: 0 }, false)).toEqual({ score: 0, correct: false });
  });
});

describe('matching', () => {
  const q = question({
    type: 'match',
    text: 'Q',
    pairs: [['a', '1'], ['b', '2'], ['c', '3'], ['d', '4']],
  });

  it('scores the fraction of pairs linked correctly', () => {
    expect(grade(q, { 0: 0, 1: 1, 2: 2, 3: 3 })).toEqual({ score: 1, correct: true });
    expect(grade(q, { 0: 0, 1: 1, 2: 3, 3: 2 })).toEqual({ score: 0.5, correct: false });
  });

  it('is all or nothing without partial credit', () => {
    expect(grade(q, { 0: 0, 1: 1, 2: 2 }, false)).toEqual({ score: 0, correct: false });
  });

  it('labels a partial answer as pairs, not a percentage', () => {
    const label = registry.require('match').partialLabel?.(q, { 0: 0, 1: 1, 2: 3, 3: 2 });
    expect(label).toBe('2/4');
  });
});

describe('written answers', () => {
  const q = question({ type: 'written', text: 'Rewrite it.', criteria: 'Passive voice.' });
  const verdict = (score: number): AiVerdict => ({ score, feedback: 'Because.' });

  it('takes its grade from the AI verdict', () => {
    expect(grade(q, 'The fish was eaten.', true, verdict(1))).toEqual({ score: 1, correct: true });
    expect(grade(q, 'The cat ate it.', true, verdict(0.5))).toEqual({ score: 0.5, correct: false });
  });

  it('scores zero when there is no verdict to read', () => {
    expect(grade(q, 'The fish was eaten.')).toEqual({ score: 0, correct: false });
  });

  it('scores zero for an empty answer, verdict or not', () => {
    expect(grade(q, '   ', true, verdict(1))).toEqual({ score: 0, correct: false });
  });

  it('demands a perfect verdict without partial credit', () => {
    expect(grade(q, 'Close enough.', false, verdict(0.9))).toEqual({ score: 0, correct: false });
    expect(grade(q, 'Exactly right.', false, verdict(1))).toEqual({ score: 1, correct: true });
  });

  it('describes the criteria and the answer for the reviewer', () => {
    const described = registry.require('written').describe?.(q, 'The fish was eaten.');
    expect(described).toEqual({ expected: 'Passive voice.', given: 'The fish was eaten.' });
  });
});
