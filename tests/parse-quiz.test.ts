import { describe, expect, it } from 'vitest';
import { createRegistry } from '../src/questions';
import { parseQuiz, type QuizDefaults } from '../src/parser/parse-quiz';
import type { SingleChoiceQuestion } from '../src/questions/single-choice';
import type { MatchingQuestion } from '../src/questions/matching';

const registry = createRegistry();
const defaults: QuizDefaults = {
  checkMode: 'end',
  partialCredit: true,
  shuffleQuestions: false,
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

describe('parseQuiz', () => {
  it('reads a mapping with quiz-level settings', () => {
    const { quiz, issues } = parse({
      title: 'Basics',
      checkMode: 'immediate',
      shuffle: true,
      questions: [{ type: 'single', text: 'Q?', options: ['a', 'b'], answer: 1 }],
    });

    expect(issues).toEqual([]);
    expect(quiz?.title).toBe('Basics');
    expect(quiz?.checkMode).toBe('immediate');
    expect(quiz?.shuffleQuestions).toBe(true);
    expect(quiz?.shuffleOptions).toBe(true);
    expect(quiz?.id).toBe('fixture');
  });

  it('reads a list of questions under a header', () => {
    const { quiz } = parse([{ type: 'single', text: 'Q?', options: ['a', 'b'], answer: 0 }]);
    expect(quiz?.questions).toHaveLength(1);
    expect(quiz?.checkMode).toBe('end');
  });

  it('resolves answers given as option text', () => {
    const { quiz } = parse([{ type: 'single', text: 'Q?', options: ['a', 'b'], answer: 'b' }]);
    expect((quiz?.questions[0] as SingleChoiceQuestion).answer).toBe(1);
  });

  it('drops an invalid question but keeps the rest', () => {
    const { quiz, issues } = parse([
      { type: 'single', text: 'Good', options: ['a', 'b'], answer: 0 },
      { type: 'single', text: 'Bad', options: ['a', 'b'], answer: 9 },
      { type: 'single', text: 'Also good', options: ['a', 'b'], answer: 1 },
    ]);

    expect(quiz?.questions.map((q) => q.text)).toEqual(['Good', 'Also good']);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path).toBe('questions[1].answer');
  });

  it('reports an unknown question type with the list of known ones', () => {
    const { quiz, issues } = parse([{ type: 'ordering', text: 'Q?' }]);
    expect(quiz).toBeNull();
    expect(issues[0]?.message).toContain('unknown question type');
    expect(issues[0]?.message).toContain('single');
  });

  it('rejects duplicate question ids', () => {
    const { issues } = parse([
      { id: 'a', type: 'single', text: 'One', options: ['x', 'y'], answer: 0 },
      { id: 'a', type: 'single', text: 'Two', options: ['x', 'y'], answer: 0 },
    ]);
    expect(issues[0]?.message).toContain('duplicate question id');
  });

  it('accepts every shape of matching pairs', () => {
    const mapping = parse([{ type: 'match', text: 'M', pairs: { a: '1', b: '2' } }]);
    const tuples = parse([{ type: 'match', text: 'M', pairs: [['a', '1'], ['b', '2']] }]);
    const objects = parse([
      { type: 'match', text: 'M', pairs: [{ left: 'a', right: '1' }, { left: 'b', right: '2' }] },
    ]);

    for (const outcome of [mapping, tuples, objects]) {
      const question = outcome.quiz?.questions[0] as MatchingQuestion;
      expect(question.pairs).toEqual([
        { left: 'a', right: '1' },
        { left: 'b', right: '2' },
      ]);
      expect(question.rights).toEqual(['1', '2']);
    }
  });

  it('appends distractors to the right-hand column', () => {
    const { quiz } = parse([
      { type: 'match', text: 'M', pairs: [['a', '1'], ['b', '2']], distractors: ['3'] },
    ]);
    expect((quiz?.questions[0] as MatchingQuestion).rights).toEqual(['1', '2', '3']);
  });

  it('reports an empty block instead of throwing', () => {
    expect(parse(null).issues[0]?.message).toContain('empty');
    expect(parse({ title: 'x' }).issues[0]?.path).toBe('questions');
  });
});

describe('matching pair errors', () => {
  it('blames the comma when an inline pair splits into three', () => {
    const { issues } = parse([
      { type: 'match', text: 'M', pairs: [['a', '1'], ['Record<K', 'V>', 'builds a type']] },
    ]);
    expect(issues[0]?.path).toBe('questions[0].pairs[1]');
    expect(issues[0]?.message).toContain('found 3');
    expect(issues[0]?.message).toContain('quote that item');
  });

  it('still reports a one-item pair plainly', () => {
    const { issues } = parse([{ type: 'match', text: 'M', pairs: [['a', '1'], ['lonely']] }]);
    expect(issues[0]?.message).toContain('found 1');
  });
});

describe('quiz identity', () => {
  const bare = { questions: [{ type: 'single', text: 'Q?', options: ['a', 'b'], answer: 0 }] };
  const raw = (data: unknown) => parseQuiz(data, registry, defaults);

  it('refuses a block with no id', () => {
    const { quiz, issues } = raw({ ...bare, title: 'Named' });
    expect(quiz).toBeNull();
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path).toBe('id');
  });

  it('refuses a block with no title', () => {
    const { quiz, issues } = raw({ ...bare, id: 'named' });
    expect(quiz).toBeNull();
    expect(issues[0]?.path).toBe('title');
  });

  it('reports both missing fields at once', () => {
    expect(raw(bare).issues.map((issue) => issue.path)).toEqual(['id', 'title']);
  });

  it('refuses a bare list, which cannot carry an identity', () => {
    const { quiz, issues } = raw(bare.questions);
    expect(quiz).toBeNull();
    expect(issues[0]?.message).toContain('mapping');
  });

  it('trims the identity it accepts', () => {
    const { quiz } = raw({ ...bare, id: '  ts-basics  ', title: '  Basics  ' });
    expect(quiz?.id).toBe('ts-basics');
    expect(quiz?.title).toBe('Basics');
  });
});

describe('AI review', () => {
  it('is off unless asked for', () => {
    const { quiz } = parse([{ type: 'single', text: 'Q?', options: ['a', 'b'], answer: 0 }]);
    expect(quiz?.aiReview).toBe(false);
  });

  it('is read from the header', () => {
    const { quiz } = parse({
      aiReview: true,
      questions: [{ type: 'single', text: 'Q?', options: ['a', 'b'], answer: 0 }],
    });
    expect(quiz?.aiReview).toBe(true);
  });

  it('is forced on by a question that cannot be graded without it', () => {
    const { quiz } = parse({
      aiReview: false,
      questions: [{ type: 'written', text: 'Rewrite it.', criteria: 'Passive voice.' }],
    });
    expect(quiz?.aiReview).toBe(true);
  });

  it('rejects a written question with no criteria to mark against', () => {
    const { issues } = parse([{ type: 'written', text: 'Rewrite it.' }]);
    expect(issues[0]?.path).toBe('questions[0].criteria');
  });
});
